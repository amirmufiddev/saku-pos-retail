/**
 * SSO Authentication & OAuth 2.0 PKCE Manager for EAL-POS Desktop
 * Implements BFF (Backend-For-Frontend) Pattern in Electron Main Process
 */

import { app, BrowserWindow, safeStorage } from "electron";
import http from "http";
import url from "url";
import crypto from "crypto";
import fs from "fs";
import path from "path";

export class SsoManager {
  constructor() {
    this.tokenFilePath = path.join(
      app.getPath("userData"),
      ".secure-sso-token",
    );
    this.callbackServer = null;
  }

  /**
   * Resolve environment configuration with fallback values
   */
  getConfig() {
    const ssoBaseUrl = (
      process.env.VITE_API_URL_SSO ||
      process.env.SSO_BASE_URL ||
      ""
    ).replace(/\/$/, "");
    const erpApiUrl = (
      process.env.VITE_ERP_API_URL ||
      process.env.ERP_API_URL ||
      ""
    ).replace(/\/$/, "");
    const erpExchangePath =
      process.env.VITE_ERP_SSO_EXCHANGE_PATH ||
      process.env.ERP_SSO_EXCHANGE_PATH ||
      "/api/auth/sso/exchange";

    return {
      clientId:
        process.env.VITE_OAUTH_CLIENT_ID ||
        process.env.OAUTH_CLIENT_ID ||
        "lcBJzhWscSFYAJgezFehNBzWeuSklVLD",
      clientSecret:
        process.env.VITE_OAUTH_CLIENT_SECRET ||
        process.env.OAUTH_CLIENT_SECRET ||
        "xHcPeJFImnTWKMNoYKnVgCGKQapyDrjg",
      redirectUri:
        process.env.OAUTH_REDIRECT_URI ||
        "http://127.0.0.1:48921/auth/callback",
      callbackPort: parseInt(process.env.OAUTH_CALLBACK_PORT || "48921", 10),
      ssoBaseUrl: ssoBaseUrl,
      authorizeUrl:
        process.env.OAUTH_AUTHORIZE_URL ||
        `${ssoBaseUrl}/api/auth/oauth2/authorize`,
      tokenUrl:
        process.env.OAUTH_TOKEN_URL || `${ssoBaseUrl}/api/auth/oauth2/token`,
      appMenusUrl:
        process.env.IDP_APP_MENUS_URL ||
        `${ssoBaseUrl}/api/auth/oauth2/app-menus`,
      erpApiUrl: erpApiUrl,
      erpExchangePath: erpExchangePath,
    };
  }

  // ==========================================
  // 1. SECURE TOKEN STORAGE (safeStorage)
  // ==========================================

  saveSecureToken(token) {
    try {
      if (!token) return false;
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        const encrypted = safeStorage.encryptString(token);
        fs.writeFileSync(this.tokenFilePath, encrypted);
      } else {
        // Fallback Base64 buffer jika keychain OS tidak aktif
        const buffer = Buffer.from(token, "utf-8");
        fs.writeFileSync(this.tokenFilePath, buffer);
      }
      return true;
    } catch (err) {
      console.error("[SSO Manager] Failed to save secure token:", err);
      return false;
    }
  }

  getStoredToken() {
    try {
      if (!fs.existsSync(this.tokenFilePath)) return null;
      const data = fs.readFileSync(this.tokenFilePath);
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(data);
      }
      return data.toString("utf-8");
    } catch (err) {
      console.error("[SSO Manager] Failed to read stored token:", err);
      return null;
    }
  }

  clearStoredToken() {
    try {
      if (fs.existsSync(this.tokenFilePath)) {
        fs.unlinkSync(this.tokenFilePath);
      }
      return true;
    } catch (err) {
      console.error("[SSO Manager] Failed to clear stored token:", err);
      return false;
    }
  }

  // ==========================================
  // 2. SSO DIRECT AUTH (PIN LOGIN)
  // ==========================================

  async loginWithPin(pin) {
    if (!pin || pin.length < 4) {
      throw new Error("PIN kasir tidak valid.");
    }

    const config = this.getConfig();
    const pinUrl = `${config.ssoBaseUrl}/api/direct-auth/sign-in/pin`;

    console.log("====================================================");
    console.log("[SSO Manager] >>> START DIRECT PIN AUTH <<<");
    console.log("[SSO Manager] Target Endpoint:", pinUrl);
    console.log("[SSO Manager] Client ID:", config.clientId);
    console.log("[SSO Manager] PIN Length:", pin.length);

    let response;
    try {
      response = await fetch(pinUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-id": config.clientId,
          "x-client-secret": config.clientSecret,
        },
        body: JSON.stringify({ pin }),
      });
    } catch (netErr) {
      console.error("[SSO Manager] Network fetch failed for PIN Auth:", netErr);
      console.log("====================================================");
      throw new Error(`Koneksi ke SSO gagal: ${netErr.message}`);
    }

    const rawResponseText = await response.text();
    let responseData = null;
    try {
      responseData = JSON.parse(rawResponseText);
    } catch (_) {
      responseData = rawResponseText;
    }

    console.log(
      `[SSO Manager] PIN Auth Status: ${response.status} ${response.statusText}`,
    );
    console.log(
      "[SSO Manager] PIN Auth Response Payload:\n",
      typeof responseData === "object"
        ? JSON.stringify(responseData, null, 2)
        : responseData,
    );

    if (!response.ok) {
      let errorMsg = `PIN Login gagal (Status ${response.status})`;
      if (responseData && typeof responseData === "object") {
        errorMsg = responseData.message || responseData.error || errorMsg;
      }
      console.error("[SSO Manager] Direct PIN Auth Rejected:", errorMsg);
      console.log("====================================================");
      throw new Error(errorMsg);
    }

    const tokenData = responseData;
    const ssoAccessToken = tokenData.access_token;
    if (!ssoAccessToken) {
      console.error(
        "[SSO Manager] access_token missing in responseData:",
        responseData,
      );
      console.log("====================================================");
      throw new Error("Token SSO tidak ditemukan dalam respon server.");
    }

    // Simpan token terenkripsi
    this.saveSecureToken(ssoAccessToken);
    console.log(
      "[SSO Manager] SSO Access Token saved to secure storage successfully.",
    );

    // Lakukan enrichment data paralel (User context, ERP exchange, App menus)
    return await this.enrichLoginSession(ssoAccessToken, config);
  }

  // ==========================================
  // 3. SSO OAUTH 2.0 PKCE FLOW (WEB POPUP)
  // ==========================================

  base64UrlEncode(buffer) {
    return buffer
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
  }

  generatePkce() {
    const verifier = this.base64UrlEncode(crypto.randomBytes(32));
    const challenge = this.base64UrlEncode(
      crypto.createHash("sha256").update(verifier).digest(),
    );
    const state = crypto.randomBytes(16).toString("hex");
    return { verifier, challenge, state };
  }

  async loginWithWeb(parentWindow = null) {
    const config = this.getConfig();
    const { verifier, challenge, state } = this.generatePkce();

    return new Promise((resolve, reject) => {
      let isCompleted = false;
      let popupWindow = null;

      const cleanup = () => {
        if (this.callbackServer) {
          try {
            this.callbackServer.close();
          } catch (_) {}
          this.callbackServer = null;
        }
        if (popupWindow && !popupWindow.isDestroyed()) {
          popupWindow.close();
        }
      };

      // Jalankan HTTP Callback Server lokal
      this.callbackServer = http.createServer(async (req, res) => {
        try {
          const reqUrl = url.parse(req.url, true);
          if (reqUrl.pathname === "/auth/callback") {
            const { code, state: returnedState, error } = reqUrl.query;

            if (error) {
              res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
              });
              res.end(`<html><body style="font-family:sans-serif;text-align:center;padding:50px;">
                <h2 style="color:#e11d48;">Otorisasi Gagal</h2>
                <p>${error}</p>
                <p>Silakan tutup jendela ini dan ulangi login.</p>
              </body></html>`);
              isCompleted = true;
              cleanup();
              reject(new Error(`Otorisasi SSO dibatalkan: ${error}`));
              return;
            }

            if (returnedState !== state) {
              res.writeHead(400, {
                "Content-Type": "text/html; charset=utf-8",
              });
              res.end(`<h3>State mismatch / CSRF invalid.</h3>`);
              isCompleted = true;
              cleanup();
              reject(
                new Error(
                  "Validasi keamanan state OAuth gagal (CSRF mismatch).",
                ),
              );
              return;
            }

            if (!code) {
              res.writeHead(400, {
                "Content-Type": "text/html; charset=utf-8",
              });
              res.end(`<h3>Authorization code tidak ditemukan.</h3>`);
              isCompleted = true;
              cleanup();
              reject(new Error("Authorization code tidak diterima dari SSO."));
              return;
            }

            // Respon sukses ke browser popup
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(`<html><body style="font-family:sans-serif;text-align:center;padding:50px;">
              <h2 style="color:#059669;">Autentikasi Berhasil!</h2>
              <p>Sedang menghubungkan ke sistem POS...</p>
              <script>window.close();</script>
            </body></html>`);

            isCompleted = true;
            cleanup();

            try {
              // Tukar Code dengan SSO Access Token
              const tokenData = await this.exchangeCodeForToken(
                code,
                verifier,
                config,
              );
              const ssoAccessToken = tokenData.access_token;

              // Simpan token terenkripsi
              this.saveSecureToken(ssoAccessToken);

              // Ambil Context & Tukar ke ERP JWT
              const session = await this.enrichLoginSession(
                ssoAccessToken,
                config,
              );
              resolve(session);
            } catch (exchangeErr) {
              reject(exchangeErr);
            }
          }
        } catch (err) {
          isCompleted = true;
          cleanup();
          reject(err);
        }
      });

      this.callbackServer.listen(config.callbackPort, "127.0.0.1", () => {
        console.log(
          `[SSO Manager] OAuth Callback server listening on port ${config.callbackPort}`,
        );

        const authParams = new URLSearchParams({
          client_id: config.clientId,
          redirect_uri: config.redirectUri,
          response_type: "code",
          scope: "openid profile email offline_access",
          state: state,
          code_challenge: challenge,
          code_challenge_method: "S256",
          prompt: "login",
        });

        const authUrl = `${config.authorizeUrl}?${authParams.toString()}`;

        popupWindow = new BrowserWindow({
          width: 520,
          height: 720,
          parent: parentWindow || undefined,
          modal: !!parentWindow,
          resizable: true,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
          },
        });

        popupWindow.setMenu(null);
        popupWindow.loadURL(authUrl);

        popupWindow.on("closed", () => {
          if (!isCompleted) {
            cleanup();
            reject(
              new Error(
                "Login SSO dibatalkan oleh pengguna (jendela ditutup).",
              ),
            );
          }
        });
      });

      this.callbackServer.on("error", (err) => {
        cleanup();
        reject(
          new Error(
            `Gagal membuka callback port ${config.callbackPort}: ${err.message}`,
          ),
        );
      });
    });
  }

  async exchangeCodeForToken(code, codeVerifier, config) {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: code,
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code_verifier: codeVerifier,
    });

    console.log("[SSO Manager] Exchanging OAuth Code at:", config.tokenUrl);

    const response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });

    const rawText = await response.text();
    let tokenData = null;
    try {
      tokenData = JSON.parse(rawText);
    } catch (_) {
      tokenData = rawText;
    }

    console.log(`[SSO Manager] OAuth Code Exchange Status: ${response.status}`);
    console.log(
      "[SSO Manager] OAuth Code Exchange Response Payload:\n",
      typeof tokenData === "object"
        ? JSON.stringify(tokenData, null, 2)
        : tokenData,
    );

    if (!response.ok) {
      let errText = `Status ${response.status}`;
      if (tokenData && typeof tokenData === "object") {
        errText = tokenData.error_description || tokenData.message || errText;
      }
      throw new Error(`Gagal menukar authorization code SSO: ${errText}`);
    }

    return tokenData;
  }

  // ==========================================
  // 4. PARALLEL ENRICHMENT (User Context, ERP Exchange, App Menus)
  // ==========================================

  async enrichLoginSession(ssoAccessToken, config) {
    console.log(
      "[SSO Manager] Enriching login session in parallel (User Context, ERP Exchange, App Menus)...",
    );

    const [userContextResult, erpExchangeResult, appMenusResult] =
      await Promise.allSettled([
        this.fetchUserContext(ssoAccessToken, config),
        this.exchangeSsoTokenForErp(ssoAccessToken, config),
        this.fetchAppMenus(ssoAccessToken, config),
      ]);

    const userContext =
      userContextResult.status === "fulfilled" ? userContextResult.value : null;
    const erpSession =
      erpExchangeResult.status === "fulfilled" ? erpExchangeResult.value : null;
    const appMenus =
      appMenusResult.status === "fulfilled"
        ? appMenusResult.value
        : { menus: [] };

    if (!erpSession && !userContext) {
      const err =
        erpExchangeResult.status === "rejected"
          ? erpExchangeResult.reason
          : new Error("Login enrichment failed");
      throw err;
    }

    // Resolusi Outlet: Jika 1 outlet, jadikan primary default
    let selectedOutlet = null;
    const outlets = userContext?.outlets || [];
    if (outlets.length > 0) {
      selectedOutlet = outlets[0];
    }

    const session = {
      success: true,
      sso_access_token: ssoAccessToken,
      erp_access_token:
        erpSession?.access_token ||
        erpSession?.data?.access_token ||
        erpSession?.token ||
        null,
      user: erpSession?.user || userContext?.user || null,
      roles: userContext?.roles || erpSession?.user?.roles || [],
      permissions: userContext?.permissions || [],
      outlets: outlets,
      selectedOutlet: selectedOutlet,
      company_id: userContext?.company_id || null,
      department_id: userContext?.department_id || null,
      menus: appMenus?.menus || [],
    };

    console.log("====================================================");
    console.log("[SSO Manager] >>> FULL AUTH LOGIN SESSION RESPONSE <<<");
    console.log(JSON.stringify(session, null, 2));
    console.log("====================================================");

    return session;
  }

  async fetchUserContext(ssoAccessToken, config) {
    // Kontrak A4: GET /api/auth/oauth2/user-context (fallback ke /auth/oauth2/user-context)
    const candidateUrls = [
      `${config.ssoBaseUrl}/api/auth/oauth2/user-context`,
      `${config.ssoBaseUrl}/auth/oauth2/user-context`,
    ];

    for (const url of candidateUrls) {
      try {
        console.log("[SSO Manager] Requesting User Context from:", url);
        const res = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${ssoAccessToken}`,
          },
        });

        const rawText = await res.text();
        let data = null;
        try {
          data = JSON.parse(rawText);
        } catch (_) {
          data = rawText;
        }

        console.log(
          `[SSO Manager] User Context Response from ${url} (Status ${res.status}):\n`,
          typeof data === "object" ? JSON.stringify(data, null, 2) : data,
        );

        if (res.ok) {
          return data;
        }
      } catch (err) {
        console.warn(`[SSO Manager] Attempt failed for ${url}:`, err.message);
      }
    }

    console.warn(
      "[SSO Manager] Failed to fetch user context from all candidate endpoints",
    );
    return null;
  }

  async exchangeSsoTokenForErp(ssoAccessToken, config) {
    // Kontrak A3: POST /api/auth/sso/exchange?client_id={oauth_client_id} (fallback ke /auth/sso/exchange)
    const candidateUrls = [
      `${config.erpApiUrl}/api/auth/sso/exchange?client_id=${encodeURIComponent(config.clientId)}`,
      `${config.erpApiUrl}/auth/sso/exchange?client_id=${encodeURIComponent(config.clientId)}`,
    ];

    let lastError = null;
    for (const exchangeUrl of candidateUrls) {
      try {
        console.log(
          "[SSO Manager] Exchanging SSO token for ERP at:",
          exchangeUrl,
        );

        const res = await fetch(exchangeUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ssoAccessToken}`,
          },
        });

        const rawText = await res.text();
        let data = null;
        try {
          data = JSON.parse(rawText);
        } catch (_) {
          data = rawText;
        }

        console.log(
          `[SSO Manager] ERP Token Exchange Response from ${exchangeUrl} (Status ${res.status}):\n`,
          typeof data === "object" ? JSON.stringify(data, null, 2) : data,
        );

        if (res.ok) {
          return data;
        }

        let errMsg = `Gagal menukar token ke ERP (Status ${res.status})`;
        if (data && typeof data === "object") {
          errMsg = data.message || errMsg;
        }
        lastError = new Error(errMsg);
      } catch (err) {
        console.warn(
          `[SSO Manager] Attempt failed for ${exchangeUrl}:`,
          err.message,
        );
        lastError = err;
      }
    }

    throw (
      lastError ||
      new Error("Gagal menukar token ke ERP pada semua endpoint kandidat.")
    );
  }

  async fetchAppMenus(ssoAccessToken, config) {
    const menusUrl = `${config.appMenusUrl}?client_id=${encodeURIComponent(config.clientId)}`;
    console.log("[SSO Manager] Requesting App Menus from:", menusUrl);
    const res = await fetch(menusUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${ssoAccessToken}`,
      },
    });

    const rawText = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch (_) {
      data = rawText;
    }

    console.log(
      `[SSO Manager] App Menus Response (Status ${res.status}):\n`,
      typeof data === "object" ? JSON.stringify(data, null, 2) : data,
    );

    if (!res.ok) {
      console.warn(`[SSO Manager] Failed to fetch app menus (${res.status})`);
      return { menus: [] };
    }

    return data;
  }

  async refreshAppMenus() {
    const token = this.getStoredToken();
    if (!token) {
      throw new Error("Tidak ada token SSO yang tersimpan.");
    }
    const config = this.getConfig();
    return await this.fetchAppMenus(token, config);
  }
}

export const ssoManager = new SsoManager();
