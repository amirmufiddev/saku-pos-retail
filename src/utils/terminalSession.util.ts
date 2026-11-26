import { sqliteDB } from '../db/sqliteStorage';

const UNLOCK_AT_KEY = 'eal_terminal_unlocked_at';
const UNLOCK_TTL_MS = 12 * 60 * 60 * 1000;

export function markTerminalUnlocked(): void {
  localStorage.setItem(UNLOCK_AT_KEY, String(Date.now()));
}

export function clearTerminalUnlock(): void {
  localStorage.removeItem(UNLOCK_AT_KEY);
}

export function isTerminalSessionUnlocked(): boolean {
  const raw = localStorage.getItem(UNLOCK_AT_KEY);
  if (!raw) return false;
  const at = Number(raw);
  if (!Number.isFinite(at) || Date.now() - at > UNLOCK_TTL_MS) {
    localStorage.removeItem(UNLOCK_AT_KEY);
    return false;
  }
  return Boolean(sqliteDB.getCurrentUser());
}
