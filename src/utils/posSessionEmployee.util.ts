import type { Employee } from '../types';
import { mapSsoRolesToEmployeeRole, extractRoleName } from './mapSsoRole.util';

const SESSION_EMPLOYEE_KEY = 'eal_pos_session_employee';
const SSO_USER_KEY = 'eal_auth_user';
const SSO_ROLES_KEY = 'eal_auth_roles';
const ERP_TOKEN_KEY = 'eal_erp_token';
const OUTLET_KEY = 'eal_selected_outlet';

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function persistPosSessionEmployee(employee: Employee): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(
      SESSION_EMPLOYEE_KEY,
      JSON.stringify({
        id: employee.id,
        name: employee.name,
        phone: employee.phone,
        address: employee.address,
        joiningDate: employee.joiningDate,
        role: employee.role,
        pin: employee.pin,
        status: employee.status,
        branchId: employee.branchId,
        jabatan: employee.jabatan,
      }),
    );
  } catch {
    /* ignore quota errors */
  }
}

export function clearPosSessionEmployee(): void {
  safeLocalStorage()?.removeItem(SESSION_EMPLOYEE_KEY);
}

export function loadPosSessionEmployee(): Employee | null {
  const raw = safeLocalStorage()?.getItem(SESSION_EMPLOYEE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Employee;
    if (!parsed?.id || !parsed?.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Fallback: bangun profil kasir dari token SSO/ERP yang masih ada setelah refresh. */
export function restoreEmployeeFromSsoAuthStorage(): Employee | null {
  const storage = safeLocalStorage();
  if (!storage) return null;
  try {
    const erpToken = storage.getItem(ERP_TOKEN_KEY);
    const userRaw = storage.getItem(SSO_USER_KEY);
    if (!erpToken?.trim() || !userRaw) return null;

    const user = JSON.parse(userRaw) as { id?: string; name?: string; phone?: string };
    if (!user?.id) return null;

    let roles: unknown[] = [];
    const rolesRaw = storage.getItem(SSO_ROLES_KEY);
    if (rolesRaw) {
      const parsed = JSON.parse(rolesRaw);
      if (Array.isArray(parsed)) roles = parsed;
    }

    const role = mapSsoRolesToEmployeeRole(roles);
    const firstRole =
      roles.length > 0 ? extractRoleName(roles[0]) || role : role;

    let branchId: string | undefined;
    let outletName = 'Outlet Utama';
    const outletRaw = storage.getItem(OUTLET_KEY);
    if (outletRaw) {
      const outlet = JSON.parse(outletRaw) as { id?: string; name?: string };
      branchId = outlet?.id;
      if (outlet?.name) outletName = outlet.name;
    }

    return {
      id: user.id,
      name: user.name || 'Kasir SSO',
      phone: user.phone || '',
      address: outletName,
      joiningDate: new Date().toISOString().split('T')[0],
      role,
      pin: '0000',
      status: 'Active',
      branchId,
      jabatan: firstRole,
    };
  } catch {
    return null;
  }
}

/** Profil kasir aktif untuk dipulihkan saat app/Electron reload. */
export function resolvePersistedPosSessionEmployee(): Employee | null {
  return loadPosSessionEmployee() || restoreEmployeeFromSsoAuthStorage();
}
