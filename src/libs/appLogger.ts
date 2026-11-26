/**
 * Logger ringan en-retail-pos — hindari console.log di production (PR eal-pull-request).
 * debug/info hanya aktif saat Vite DEV.
 */

const isDev = Boolean(typeof import.meta !== 'undefined' && import.meta.env?.DEV);

function formatScope(scope: string, message: string): string {
  return `[${scope}] ${message}`;
}

export const appLogger = {
  debug(scope: string, message: string, ...meta: unknown[]): void {
    if (!isDev) return;
    if (meta.length > 0) {
      console.debug(formatScope(scope, message), ...meta);
    } else {
      console.debug(formatScope(scope, message));
    }
  },

  warn(scope: string, message: string, ...meta: unknown[]): void {
    if (meta.length > 0) {
      console.warn(formatScope(scope, message), ...meta);
    } else {
      console.warn(formatScope(scope, message));
    }
  },

  error(scope: string, message: string, ...meta: unknown[]): void {
    if (meta.length > 0) {
      console.error(formatScope(scope, message), ...meta);
    } else {
      console.error(formatScope(scope, message));
    }
  },
};
