// Reads a published document (Terms, Privacy Notice) from the API on the server. A document that is not published gives null: nothing is made up.
import { apiOrigin } from './bff-instance.js';

export async function loadPublished(key) {
  if (!apiOrigin || !/^[a-z0-9_-]{1,40}$/.test(key)) return null;
  try {
    const res = await fetch(`${apiOrigin}/api/v1/cms/${key}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const data = (await res.json())?.data;
    return data?.content && data.version !== undefined ? { version: String(data.version), content: data.content } : null;
  } catch {
    return null;
  }
}

export const inLanguage = (content, lang) =>
  String(content?.[lang] ?? '').trim() || String(content?.[lang === 'hi' ? 'en' : 'hi'] ?? '').trim();
