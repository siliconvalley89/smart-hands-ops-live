import { describe, expect, it } from 'vitest';
import { simulatedGps } from '../../src/demo/simulatedGps';

describe('demo GPS', () => {
  it('returns the mapped fictional site, not a device location', () => {
    const job = { lat: 37.3879, lng: -121.9638 };
    expect(simulatedGps(job)).toEqual({ lat: 37.3879, lng: -121.9638 });
    expect(simulatedGps({ lat: 0, lng: 0 })).toEqual({ lat: 0, lng: 0 });
    expect(simulatedGps(job)).toEqual(simulatedGps(job));
  });

  it('fails closed on missing, nonnumeric, or out-of-range coordinates', () => {
    for (const job of [null, {}, { lat: null, lng: 0 }, { lat: '37', lng: 0 },
      { lat: NaN, lng: 0 }, { lat: 91, lng: 0 }, { lat: 0, lng: -181 },
      { lat: 0, lng: Infinity }]) {
      expect(() => simulatedGps(job)).toThrow('Demo GPS requires mapped fictional job coordinates.');
    }
  });

  it('uses each fictional site independently', () => {
    expect(simulatedGps({ lat: 37, lng: -122 })).not.toEqual(simulatedGps({ lat: 38, lng: -121 }));
  });
});
