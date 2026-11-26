/// <reference types="vite/client" />
/// <reference types="react" />
/// <reference types="react-dom" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_EAL_APP_NAME: string;
  readonly VITE_EAL_API_KEY: string;
  readonly VITE_EAL_APP_KEY: string;
  readonly VITE_STORE_COIN_PAYMENT_METHOD_ID?: string;
  readonly VITE_COMPANY_CODE?: string;
}

declare module "*.png" {
  const value: string;
  export default value;
}

declare module "*.jpg" {
  const value: string;
  export default value;
}

declare module "*.svg" {
  const value: string;
  export default value;
}
