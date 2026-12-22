// The Terms, the Privacy Notice and the business contact text come from the server's content store (GET /cms/{key}, public).
// The keys are `terms`, `privacy` and `contact`.
// The text is shown as it is published, and the version number published with it is the version sent as the accepted version.
// If a document is not published (404) nothing is made up: the sign-up cannot go on.
export const DOCUMENT_KEYS = Object.freeze({ terms: 'terms', privacy: 'privacy', contact: 'contact' });

/** { status: 'ok', version, content } | { status: 'missing' } | { status: 'failed', code } */
export async function loadDocument(api, key) {
  const res = await api.get(`/cms/${encodeURIComponent(key)}`);
  if (res.ok && res.data && res.data.content) {
    const version = res.data.version;
    if (version === undefined || version === null) return { status: 'failed', code: 'UNKNOWN_ERROR' };
    return { status: 'ok', version: String(version), content: res.data.content };
  }
  if (res.status === 404) return { status: 'missing' };
  return { status: 'failed', code: res.code ?? 'UNKNOWN_ERROR' };
}

/** The text in the chosen language, falling back to the other one; '' when neither has text. */
export function documentText(content, language) {
  const other = language === 'hi' ? 'en' : 'hi';
  return String(content?.[language] ?? '').trim() || String(content?.[other] ?? '').trim();
}
