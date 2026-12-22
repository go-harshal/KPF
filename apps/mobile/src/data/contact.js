// The business's WhatsApp destination (GET /contact, public). Read once and kept for ten minutes per API client; a failed read is
// not kept, so the next screen tries again.
const KEEP_MS = 10 * 60 * 1000;
const kept = new WeakMap();

/** { number, message } or null. Never throws. */
export function loadContact(api, now = Date.now()) {
  const hit = kept.get(api);
  if (hit && now - hit.at < KEEP_MS) return hit.value;
  const value = api
    .get('/contact')
    .then(res => {
      if (!res.ok) kept.delete(api);
      const c = res.ok ? res.data?.whatsapp : null;
      return c && typeof c.number === 'string' && /^\+[1-9]\d{9,14}$/.test(c.number) ? c : null;
    })
    .catch(() => {
      kept.delete(api);
      return null;
    });
  kept.set(api, { at: now, value });
  return value;
}

/** The click-to-chat address, with the first message in the chosen language (English when there is none in it). */
export function chatLink(contact, language) {
  const text = contact.message?.[language] || contact.message?.en || '';
  return `https://wa.me/${contact.number.slice(1)}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
