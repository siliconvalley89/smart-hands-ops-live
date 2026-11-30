import { describe, expect, it } from 'vitest';
import { assertAppEnv, PROJECTS, REQUIRED_FIREBASE_VARS } from '../../config/envGuard';

const envFor = (appEnv, projectId) => ({
  ...Object.fromEntries(REQUIRED_FIREBASE_VARS.map((name) => [name, 'value'])),
  VITE_APP_ENV: appEnv,
  VITE_FIREBASE_PROJECT_ID: projectId,
});

describe('assertAppEnv', () => {
  it('allows a production build on the production project', () => {
    expect(assertAppEnv({ mode: 'production', env: envFor('production', PROJECTS.production) })).toBe(PROJECTS.production);
  });

  it('allows a demo build on the demo project', () => {
    expect(assertAppEnv({ mode: 'demo', env: envFor('demo', PROJECTS.demo) })).toBe(PROJECTS.demo);
  });

  it('refuses a demo build pointed at production', () => {
    expect(() => assertAppEnv({ mode: 'demo', env: envFor('demo', PROJECTS.production) })).toThrow(/must use Firebase project/);
  });

  it('refuses a production build pointed at demo', () => {
    expect(() => assertAppEnv({ mode: 'production', env: envFor('production', PROJECTS.demo) })).toThrow(/must use Firebase project/);
  });

  it('refuses a mode whose VITE_APP_ENV belongs to the other environment', () => {
    expect(() => assertAppEnv({ mode: 'demo', env: envFor('production', PROJECTS.production) })).toThrow(/must build with VITE_APP_ENV=demo/);
    expect(() => assertAppEnv({ mode: 'production', env: envFor('demo', PROJECTS.demo) })).toThrow(/must build with VITE_APP_ENV=production/);
  });

  it('refuses a missing or unknown VITE_APP_ENV', () => {
    expect(() => assertAppEnv({ mode: 'development', env: envFor(undefined, PROJECTS.production) })).toThrow(/VITE_APP_ENV must be one of/);
    expect(() => assertAppEnv({ mode: 'development', env: envFor('staging', PROJECTS.production) })).toThrow(/VITE_APP_ENV must be one of/);
    expect(() => assertAppEnv({ mode: 'development', env: envFor('toString', PROJECTS.production) })).toThrow(/VITE_APP_ENV must be one of/);
  });

  it('refuses a build with missing Firebase settings', () => {
    const env = { ...envFor('demo', PROJECTS.demo), VITE_FIREBASE_APP_ID: '  ' };
    expect(() => assertAppEnv({ mode: 'demo', env })).toThrow(/Missing Firebase settings.*VITE_FIREBASE_APP_ID/);
  });

  it('lets the development mode use either environment when the project matches', () => {
    expect(assertAppEnv({ mode: 'development', env: envFor('production', PROJECTS.production) })).toBe(PROJECTS.production);
    expect(assertAppEnv({ mode: 'development', env: envFor('demo', PROJECTS.demo) })).toBe(PROJECTS.demo);
  });
});
