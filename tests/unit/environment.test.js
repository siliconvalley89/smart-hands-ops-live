import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { LIVE_PROJECTS, DEMO_PROJECT, currentProjectId, isLive, isDemo, appUrl } = require('../../functions/environment.js');

const PROD = LIVE_PROJECTS[0];

describe('currentProjectId', () => {
  it('prefers GCLOUD_PROJECT', () => {
    expect(currentProjectId({ GCLOUD_PROJECT: 'a', FIREBASE_CONFIG: '{"projectId":"b"}' })).toBe('a');
  });

  it('falls back to FIREBASE_CONFIG', () => {
    expect(currentProjectId({ FIREBASE_CONFIG: JSON.stringify({ projectId: 'b' }) })).toBe('b');
  });

  it('returns an empty ID when nothing usable is set', () => {
    expect(currentProjectId({})).toBe('');
    expect(currentProjectId({ FIREBASE_CONFIG: 'not json' })).toBe('');
  });
});

describe('isLive', () => {
  it('is true only for the production project', () => {
    expect(isLive({ GCLOUD_PROJECT: PROD })).toBe(true);
    expect(isLive({ GCLOUD_PROJECT: DEMO_PROJECT })).toBe(false);
    expect(isLive({ GCLOUD_PROJECT: 'demo-smart-hands-ops' })).toBe(false);
    expect(isLive({ GCLOUD_PROJECT: 'some-new-staging-project' })).toBe(false);
    expect(isLive({})).toBe(false);
  });

  it('is never true in the emulator, even against the production project ID', () => {
    expect(isLive({ GCLOUD_PROJECT: PROD, FUNCTIONS_EMULATOR: 'true' })).toBe(false);
  });
});

describe('isDemo', () => {
  it('is true only for the demo project', () => {
    expect(isDemo({ GCLOUD_PROJECT: DEMO_PROJECT })).toBe(true);
    expect(isDemo({ GCLOUD_PROJECT: PROD })).toBe(false);
    expect(isDemo({})).toBe(false);
  });
});

describe('appUrl', () => {
  it('links each project to its own app', () => {
    expect(appUrl({ GCLOUD_PROJECT: PROD })).toBe('https://smart-hands-live.web.app');
    expect(appUrl({ GCLOUD_PROJECT: DEMO_PROJECT })).toBe('https://demo.smarth.tech');
  });

  it('uses localhost in the emulator and the production app otherwise', () => {
    expect(appUrl({ GCLOUD_PROJECT: DEMO_PROJECT, FUNCTIONS_EMULATOR: 'true' })).toBe('http://localhost:5173');
    expect(appUrl({})).toBe('https://smart-hands-live.web.app');
  });
});
