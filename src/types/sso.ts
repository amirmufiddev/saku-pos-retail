/**
 * SSO & OAuth 2.0 PKCE Type Definitions (EAL-POS)
 */

export interface SsoUser {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  phone?: string;
}

export interface SsoOutlet {
  id: string;
  name: string;
  code?: string;
  address?: string;
  isPrimary?: boolean;
}

export interface SsoAppMenu {
  id: string;
  code: string;
  name: string;
  route: string;
  icon?: string;
  order: number;
}

export interface SsoUserContext {
  user: SsoUser;
  roles: Array<string | Record<string, any>>;
  permissions: string[];
  outlets: SsoOutlet[];
  company_id?: string;
  department_id?: string;
}

export interface SsoLoginResult {
  success: boolean;
  sso_access_token: string;
  erp_access_token?: string | null;
  user?: SsoUser | null;
  roles: Array<string | Record<string, any>>;
  permissions: string[];
  outlets: SsoOutlet[];
  selectedOutlet?: SsoOutlet | null;
  company_id?: string | null;
  department_id?: string | null;
  menus: SsoAppMenu[];
}
