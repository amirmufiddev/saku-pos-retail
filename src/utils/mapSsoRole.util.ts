import type { EmployeeRole } from '../types';

export function extractRoleName(role: unknown): string {
  if (!role) return '';
  if (typeof role === 'string') return role;
  if (typeof role === 'object') {
    const obj = role as Record<string, unknown>;
    return (
      (typeof obj.role_name === 'string' && obj.role_name) ||
      (typeof obj.name === 'string' && obj.name) ||
      (typeof obj.code === 'string' && obj.code) ||
      (typeof obj.role === 'string' && obj.role) ||
      (typeof obj.id === 'string' && obj.id) ||
      ''
    );
  }
  return String(role);
}

/** Map SSO role list → POS sidebar role (ROLE_PERMISSIONS). */
export function mapSsoRolesToEmployeeRole(roles: unknown[] = []): EmployeeRole {
  const safeRoles = Array.isArray(roles) ? roles : [];
  const lower = safeRoles.map(r => extractRoleName(r).toLowerCase());
  if (lower.some(r => r.includes('owner') || r.includes('super') || r.includes('admin'))) {
    return 'Owner';
  }
  if (lower.some(r => r.includes('manager') || r.includes('spv') || r.includes('supervisor'))) {
    return 'Manager';
  }
  if (lower.some(r => r.includes('inventory') || r.includes('gudang') || r.includes('stock'))) {
    return 'Inventory Staff';
  }
  if (lower.some(r => r.includes('account') || r.includes('keuangan') || r.includes('finance'))) {
    return 'Accountant';
  }
  return 'Cashier';
}
