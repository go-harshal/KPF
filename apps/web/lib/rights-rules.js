// Rules for the two legal-remedy screens: customer grievances (A26) and data-rights (privacy) requests (A27). They only decide which
// buttons make sense and check typed text before sending; the API decides each step again.

const len = (s) => String(s ?? '').trim().length;

/** Grievance steps: acknowledge (OPEN), resolve (ACKNOWLEDGED, after the complaint copy), escalate (until resolved, up to level 3). */
export function grievanceActions(g, { canWrite }) {
  if (!canWrite || !g) return [];
  if (g.status === 'OPEN') return g.escalationLevel >= 3 ? ['acknowledge'] : ['acknowledge', 'escalate'];
  if (g.status === 'ACKNOWLEDGED') return g.escalationLevel >= 3 ? ['resolve'] : ['resolve', 'escalate'];
  return [];
}

/** { body, problem } for a grievance step. `text` is the note (acknowledge, optional), the resolution or the escalation reason. */
export function grievanceBody(kind, g, text) {
  const t = String(text ?? '').trim();
  if (kind === 'acknowledge')
    return t.length > 500
      ? { body: null, problem: 'NOTE_LENGTH' }
      : { body: { expectedVersion: g.version, ...(t ? { note: t } : {}) }, problem: null };
  if (kind === 'resolve')
    return t.length < 3 || t.length > 2000
      ? { body: null, problem: 'RESOLUTION_LENGTH' }
      : { body: { expectedVersion: g.version, resolution: t }, problem: null };
  return t.length < 3 || t.length > 500
    ? { body: null, problem: 'REASON_LENGTH' }
    : { body: { expectedVersion: g.version, reason: t }, problem: null };
}

/** Is a grievance past its due time? `now` is given so this stays a plain function. */
export const isOverdue = (g, now) => Boolean(g?.dueAt) && g.status !== 'RESOLVED' && Date.parse(g.dueAt) < now;

const NEXT = {
  RECEIVED: ['VERIFY_IDENTITY', 'REJECT'],
  IDENTITY_VERIFICATION: ['START', 'REJECT'],
  IN_PROGRESS: ['FULFIL', 'PARTIALLY_FULFIL', 'REJECT'],
};
/** Privacy request steps; only Super Admin (decide) may take them. */
export const privacyActions = (r, { canDecide }) => (canDecide && r ? (NEXT[r.status] ?? []) : []);
const NEEDS_REASON = ['REJECT', 'PARTIALLY_FULFIL'];
export const privacyNeedsReason = (action) => NEEDS_REASON.includes(action);
export const privacyTakesOutcome = (action) => ['FULFIL', 'PARTIALLY_FULFIL', 'REJECT'].includes(action);

/** { body, problems } for a privacy request step. reason: 3-500 (needed for reject and partly fulfil); hold 0-500; outcome 0-1000. */
export function privacyBody(action, r, { reason = '', legalHold = '', outcome = '' }) {
  const problems = [];
  const body = { action, expectedVersion: r.version };
  if (privacyNeedsReason(action)) {
    if (len(reason) < 3 || len(reason) > 500) problems.push('REASON_LENGTH');
    else body.reason = String(reason).trim();
    if (len(legalHold) > 500) problems.push('HOLD_LENGTH');
    else if (len(legalHold)) body.legalHoldReason = String(legalHold).trim();
  }
  if (privacyTakesOutcome(action)) {
    if (len(outcome) > 1000) problems.push('OUTCOME_LENGTH');
    else if (len(outcome)) body.outcomeSummary = String(outcome).trim();
  }
  return problems.length ? { body: null, problems } : { body, problems: [] };
}

/** The text key for a failed step. */
export function rightsFailure(status, code) {
  if (status === 412) return 'stale';
  if (status === 404) return 'gone';
  if (status === 403) return 'denied';
  if (status === 409) return code ?? 'conflict';
  if (status === 422) return 'invalid';
  return 'failed';
}
