import { describe, expect, it } from 'vitest';
import { billingErrorShowsBanner, isAccessLost } from '../../src/lib/listenerErrors';

describe('listener errors', () => {
  it('treats permission-denied as lost access, not a failure', () => {
    expect(isAccessLost({ code: 'permission-denied' })).toBe(true);
    expect(billingErrorShowsBanner({ code: 'permission-denied' })).toBe(false);
  });

  it('still shows the billing banner for real failures', () => {
    for (const code of ['unavailable', 'failed-precondition', 'internal', 'resource-exhausted']) {
      expect(isAccessLost({ code })).toBe(false);
      expect(billingErrorShowsBanner({ code })).toBe(true);
    }
    expect(billingErrorShowsBanner(undefined)).toBe(true);
  });
});
