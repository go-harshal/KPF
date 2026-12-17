// Attempt limits for the sign-in routes that are not in the public-route policy (they answer with real errors, because the
// caller already knows the password or token it is presenting). Same shape as PUBLIC_ROUTE_POLICY so one limiter serves both.
// The numbers are my proposal, approved by the owner on 2026-12-08 18:25 IST ("Do the recommended"); they are settings to
// revisit after measuring real traffic. Per-account protection is the lockout (lockout.js), not these counters.
const MIN15 = 15 * 60;
const HOUR = 3600;
const rule = (max, windowSeconds) =>
  Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max, windowSeconds })]), cooldownSeconds: 0 });

// Staff password recovery asks for a link by e-mail, so it also counts per address and keeps a pause between two requests: the same numbers the
// owner accepted for the customer "forgot password" route (2026-12-08 17:46 IST, D-0082). The answer is the same for every address.
const forgotRule = Object.freeze({
  limits: Object.freeze([
    Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR }),
    Object.freeze({ key: 'email', max: 3, windowSeconds: HOUR }),
  ]),
  cooldownSeconds: 60,
});

export const AUTH_ATTEMPT_POLICY = Object.freeze({
  post_auth_login: rule(30, MIN15),
  post_auth_admin_login: rule(20, MIN15),
  post_auth_admin_mfa_challenge: rule(20, MIN15),
  post_auth_refresh: rule(60, MIN15),
  post_auth_admin_bootstrap_claim: rule(10, HOUR),
  post_auth_admin_activation_claim: rule(20, HOUR),
  post_auth_admin_password_forgot: forgotRule,
  post_auth_admin_password_reset: rule(10, HOUR),
});
