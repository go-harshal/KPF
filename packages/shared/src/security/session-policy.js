// Session and challenge lifetimes. Source: Blueprint 4.3 "recommended session baseline"; the Blueprint calls them engineering
// recommendations, and the owner approved "all the suggestions" on 2026-12-08 18:25 IST. All are settings with bounds.
export const SESSION_SETTINGS = Object.freeze({
  accessTokenSeconds: Object.freeze({ env: 'ACCESS_TOKEN_TTL_SECONDS', default: 600, min: 60, max: 3600 }),
  managementIdleSeconds: Object.freeze({ env: 'MANAGEMENT_SESSION_IDLE_SECONDS', default: 12 * 3600, min: 600, max: 7 * 86400 }),
  managementAbsoluteSeconds: Object.freeze({ env: 'MANAGEMENT_SESSION_ABSOLUTE_SECONDS', default: 7 * 86400, min: 3600, max: 30 * 86400 }),
  customerIdleSeconds: Object.freeze({ env: 'CUSTOMER_SESSION_IDLE_SECONDS', default: 30 * 86400, min: 3600, max: 180 * 86400 }),
  customerAbsoluteSeconds: Object.freeze({ env: 'CUSTOMER_SESSION_ABSOLUTE_SECONDS', default: 90 * 86400, min: 86400, max: 365 * 86400 }),
  mfaChallengeSeconds: Object.freeze({ env: 'MFA_CHALLENGE_TTL_SECONDS', default: 300, min: 60, max: 900 }),
  // The setup token for the one Super Admin claim. My proposal (the Blueprint says "short-lived, one-use"); a setting.
  bootstrapClaimSeconds: Object.freeze({ env: 'BOOTSTRAP_CLAIM_TTL_SECONDS', default: 3600, min: 300, max: 86400 }),
});

export function loadSessionSettings(source, errors) {
  const out = {};
  for (const [key, spec] of Object.entries(SESSION_SETTINGS)) {
    const raw = source[spec.env] ?? String(spec.default);
    const n = Number(raw);
    if (!/^\d+$/.test(String(raw)) || n < spec.min || n > spec.max)
      errors.push(`${spec.env} must be an integer from ${spec.min} to ${spec.max}`);
    out[key] = n;
  }
  return out;
}
