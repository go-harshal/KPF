// Progressive lockout after repeated failed logins (PRD 7.2: "progressive account lockout/risk control").
// The PRD gives no numbers. These are my proposal, approved by the owner on 2026-12-08 18:25 IST ("Do the recommended"), and
// they are settings, not constants of the business: 5 failures in a row lock the account for 15 minutes; every further 5
// failures double the lock, up to 24 hours. A successful login resets the counter.
export const LOCKOUT = Object.freeze({ threshold: 5, baseSeconds: 15 * 60, maxSeconds: 24 * 60 * 60 });

export function lockSeconds(failedCount, policy = LOCKOUT) {
  if (!Number.isInteger(failedCount) || failedCount < 0) throw new TypeError('failedCount must be a non-negative integer');
  if (failedCount < policy.threshold) return 0;
  const doublings = Math.floor((failedCount - policy.threshold) / policy.threshold);
  return Math.min(policy.baseSeconds * 2 ** Math.min(doublings, 30), policy.maxSeconds);
}
