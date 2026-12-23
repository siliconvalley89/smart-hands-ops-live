// Demo only: use the mapped fictional job site, never the browser/device GPS.
// No timestamps, status transitions, role checks, or break rules are simulated.
export function simulatedGps(job) {
  const { lat, lng } = job || {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error('Demo GPS requires mapped fictional job coordinates.');
  }
  return { lat, lng };
}
