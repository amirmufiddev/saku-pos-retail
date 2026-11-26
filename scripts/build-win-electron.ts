/**
 * Windows installer build. Uses release/artifacts so a locked release/win-unpacked
 * (app still running, Explorer, IDE) does not block electron-builder.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const outputDir = "release/artifacts";
const unpackedDir = path.join(projectRoot, outputDir, "win-unpacked");

function resolveOutputDir(): string {
  if (!fs.existsSync(unpackedDir)) return outputDir;
  try {
    fs.rmSync(unpackedDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 400,
    });
    console.log("[build:win] Folder win-unpacked lama dihapus.");
    return outputDir;
  } catch {
    /* fall through */
  }
  const staleName = `win-unpacked-locked-${Date.now()}`;
  const stalePath = path.join(projectRoot, outputDir, staleName);
  try {
    fs.renameSync(unpackedDir, stalePath);
    console.warn("[build:win] win-unpacked terkunci — dipindah ke", staleName);
    return outputDir;
  } catch {
    const alt = `release/artifacts-build-${Date.now()}`;
    console.warn(
      "[build:win] win-unpacked tidak bisa dihapus/dipindah (app.asar masih terkunci).",
      "Build memakai folder output alternatif:",
      alt,
      "\n  Tip: tutup App POS yang masih jalan & jendela Explorer di release\\artifacts.",
    );
    return alt;
  }
}

const effectiveOutputDir = resolveOutputDir();

const legacyUnpacked = path.join(projectRoot, "release", "win-unpacked");
if (fs.existsSync(legacyUnpacked)) {
  try {
    fs.rmSync(legacyUnpacked, { recursive: true, force: true });
    console.log("[build:win] Folder lama release/win-unpacked dihapus.");
  } catch {
    console.warn(
      "[build:win] release/win-unpacked masih terkunci — build memakai",
      outputDir,
      "(installer tidak menimpa folder lama).",
    );
  }
}

const electronBuilderCli = path.join(
  projectRoot,
  "node_modules",
  "electron-builder",
  "cli.js",
);

const targetEnv = (process.env.APP_ENV || "").trim().toLowerCase();
const envSource = targetEnv ? `.env.${targetEnv}` : "";
let envBackupPath: string | null = null;
const envPath = path.join(projectRoot, ".env");

if (envSource) {
  const sourcePath = path.join(projectRoot, envSource);
  if (fs.existsSync(sourcePath)) {
    envBackupPath = path.join(projectRoot, ".env.prebuild-bak");
    if (fs.existsSync(envPath)) {
      fs.copyFileSync(envPath, envBackupPath);
    }
    fs.copyFileSync(sourcePath, envPath);
    console.log(
      `[build:win] Memakai konfigurasi ${envSource} untuk paket installer.`,
    );
  }
}

try {
  const result = spawnSync(
    process.execPath,
    [
      electronBuilderCli,
      "--win",
      "nsis",
      "--x64",
      `--config.directories.output=${effectiveOutputDir}`,
    ],
    { cwd: projectRoot, stdio: "inherit", env: process.env },
  );
  process.exitCode = result.status ?? 1;
} finally {
  if (envBackupPath && fs.existsSync(envBackupPath)) {
    fs.copyFileSync(envBackupPath, envPath);
    fs.unlinkSync(envBackupPath);
    console.log("[build:win] Konfigurasi .env asli dipulihkan.");
  }
}
