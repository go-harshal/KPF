// Attempt limits for the sign-in routes that are not in the public-route policy (they answer with real errors, because the
// caller already knows the password or token it is presenting). Same shape as PUBLIC_ROUTE_POLICY so one limiter serves both.
// The numbers are my proposal, approved by the owner on 2026-12-08 18:25 IST ("Do the recommended"); they are settings to
// revisit after measuring real traffic. Per-account protection is the lockout (lockout.js), not these counters.
const MIN15 = 15 * 60;
const HOUR = 3600;
const rule = (max, windowSeconds) =>
  Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max, windowSeconds })]), cooldownSeconds: 0 });

export const AUTH_ATTEMPT_POLICY = Object.freeze({
  post_auth_login: rule(30, MIN15),
  post_auth_admin_login: rule(20, MIN15),
  post_auth_admin_mfa_challenge: rule(20, MIN15),
  post_auth_refresh: rule(60, MIN15),
  post_auth_admin_bootstrap_claim: rule(10, HOUR),
  post_auth_admin_activation_claim: rule(20, HOUR),
});
