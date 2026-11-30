// Which environment this bundle was built for. vite.config.js refuses to build
// unless VITE_APP_ENV and the Firebase project ID agree (config/envGuard.js).
export const APP_ENV = import.meta.env.VITE_APP_ENV;
export const IS_DEMO = APP_ENV === 'demo';
export const IS_PROD = APP_ENV === 'production';
