import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import { initDatabase } from './electron/db/database.js';
import { handleLocalDoc } from './electron/db/local-documents.js';

/**
 * Vite mengekspansi `$VAR` di .env. API key bcrypt berisi `$`, jadi sisa hash terpotong
 * dan AccessGuard membalas 403 Invalid access. Nilai VITE_* diambil mentah dari file.
 *
 * Penting: baca `.env` + `.env.[mode]` + `.env.local` (sama seperti Vite loadEnv),
 * agar `vite build --mode development` / `electron:dev` tidak tetap pakai URL prod di `.env`.
 */
function rawViteDefine(mode: string): Record<string, string> {
  const root = __dirname;
  const merged: Record<string, string> = {};

  for (const file of [
    path.join(root, '.env'),
    path.join(root, `.env.${mode}`),
    path.join(root, '.env.local'),
  ]) {
    if (!fs.existsSync(file)) continue;
    const parsed = dotenv.parse(fs.readFileSync(file, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (key.startsWith('VITE_')) merged[key] = value;
    }
  }

  const define: Record<string, string> = {
    'import.meta.env.MODE': JSON.stringify(mode),
    'import.meta.env.DEV': JSON.stringify(mode !== 'production'),
    'import.meta.env.PROD': JSON.stringify(mode === 'production'),
  };
  for (const [key, value] of Object.entries(merged)) {
    define[`import.meta.env.${key}`] = JSON.stringify(value);
  }
  return define;
}

function posDevDbPlugin() {
  const dbPath = path.resolve(__dirname, 'data/pos.dev.sqlite');
  let db: ReturnType<typeof initDatabase> | null = null;
  return {
    name: 'pos-dev-sqlite',
    apply: 'serve' as const,
    configureServer(server) {
      server.middlewares.use('/__pos-dev/db', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('method');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          try {
            if (!db) db = initDatabase(dbPath);
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
            const result = handleLocalDoc(db, payload);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(result));
          } catch (err) {
            res.statusCode = 500;
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const envMode = mode || process.env.APP_ENV || 'production';
  return {
    base: './',
    define: rawViteDefine(envMode),
    plugins: [react(), tailwindcss(), ...(command === 'serve' ? [posDevDbPlugin()] : [])],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
