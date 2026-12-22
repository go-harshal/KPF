// Rules for the notification set-up screen (D-0184). The server checks every save; these helpers keep the screen tidy and tell the
// person early which details a message may use.
import { NOTIFY_EVENTS } from './notify-events.js';
import { SUGGESTIONS } from './notify-suggestions.js';

export const eventByKey = (key) => NOTIFY_EVENTS.find((e) => e.key === key) ?? null;

/** The names written as {{name}} in a text, in order of first use. */
export function usedPlaceholders(text) {
  const found = [];
  for (const m of String(text ?? '').matchAll(/\{\{([^{}]*)\}\}/g)) if (!found.includes(m[1])) found.push(m[1]);
  return found;
}

/** Problems with the text before it is sent: codes the screen turns into sentences. Empty means it may be saved. */
export function checkTemplate(eventKey, channel, { subject, body }) {
  const e = eventByKey(eventKey);
  const problems = [];
  if (!e) return ['EVENT'];
  if (!String(body ?? '').trim()) problems.push('BODY');
  if (channel === 'EMAIL' && !String(subject ?? '').trim()) problems.push('SUBJECT');
  for (const text of [subject, body]) {
    const bad = usedPlaceholders(text).filter((n) => !e.placeholders.includes(n));
    for (const n of bad) problems.push(`PLACEHOLDER:${n}`);
    if (/[{}]/.test(String(text ?? '').replace(/\{\{[^{}]*\}\}/g, ''))) problems.push('BRACES');
  }
  return [...new Set(problems)];
}

/** What the stored template for a slot is called on screen: NONE, DRAFT or PUBLISHED. */
export const slotState = (row) => (row ? row.status : 'NONE');

export const suggestionFor = (eventKey, language) => SUGGESTIONS[eventKey]?.[language] ?? null;

export const templateKey = (event, channel, language) => `${event}|${channel}|${language}`;

/** The saved templates as a lookup by event, channel and language. */
export const indexTemplates = (items) => new Map((items ?? []).map((t) => [templateKey(t.key, t.channel, t.language), t]));

/** A routing row with one channel turned on or off (channels stay in the fixed order). */
export function toggleChannel(route, channel) {
  const has = route.channels.includes(channel);
  const channels = ['IN_APP', 'PUSH', 'EMAIL'].filter((c) => (c === channel ? !has : route.channels.includes(c)));
  return { ...route, channels, enabled: channels.length === 0 ? false : route.enabled };
}

/** A route is on only with at least one channel; turning it on without one is not possible. */
export const canSwitchOn = (route) => route.channels.length > 0;

export const sameRoutes = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The body for saving the routing table. */
export const routingBody = (routes, expectedVersion) => ({ routes, expectedVersion });

/** Splits a "TEMPLATE_NOT_PUBLISHED:EMAIL:hi" reason into its parts, or null for any other text. */
export function unpublishedReason(message) {
  const m = /^TEMPLATE_NOT_PUBLISHED:(IN_APP|PUSH|EMAIL):(en|hi)$/.exec(String(message ?? ''));
  return m ? { channel: m[1], language: m[2] } : null;
}

/** The text key for a failed save, publish or provider change. */
export function notifyFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 412) return 'stale';
  if (status === 409)
    return code === 'PROVIDER_CREDENTIALS_NOT_CONFIGURED'
      ? 'noCredentials'
      : code === 'TEMPLATE_NOT_PUBLISHED'
        ? 'unpublished'
        : 'conflict';
  if (status === 403) return code === 'STEP_UP_CANCELLED' ? 'cancelled' : 'denied';
  if (status === 404) return 'gone';
  if (status === 422) return 'invalid';
  return 'failed';
}

/**
 * Switching in-app notices on with the suggested wording (D-0296). `writes`: the texts to save and publish, only where nothing is
 * saved yet, so nobody's own words or draft are touched. `routes`: the routing table with IN_APP switched on for events that were
 * never set up and will have published text in both languages. `switchedOn`: how many events that turns on.
 */
export function starterPlan(templates, routes) {
  const writes = [];
  const ready = new Set();
  for (const e of NOTIFY_EVENTS) {
    let complete = true;
    for (const language of ['en', 'hi']) {
      const row = templates.get(templateKey(e.key, 'IN_APP', language));
      if (row) {
        if (row.status !== 'PUBLISHED') complete = false;
        continue;
      }
      const text = suggestionFor(e.key, language);
      if (text) writes.push({ event: e.key, language, subject: text.subject, body: text.body });
      else complete = false;
    }
    if (complete) ready.add(e.key);
  }
  let switchedOn = 0;
  const next = routes.map((x) => {
    if (x.enabled || x.channels.length > 0 || !ready.has(x.event)) return x;
    switchedOn += 1;
    return { ...x, channels: ['IN_APP'], enabled: true };
  });
  return { writes, routes: next, switchedOn };
}
