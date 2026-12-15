// Picture upload from the management portal, in the three steps the API's private pipeline defines (D-0102):
//   1. intent   POST /admin/assets/upload-intents  -> an asset id and a one-time token (nothing is accepted yet)
//   2. content  PUT  /assets/{id}/content          -> the raw bytes, through the portal relay (never straight to the API)
//   3. complete POST /assets/{id}/complete         -> the checksum is compared; the server decodes and re-encodes the picture
// The checks here only save a round trip; the server decides. A refusal carries a fixed reason code (for example FILE_TOO_LARGE)
// that the screen turns into words. The bytes and the token are never logged or kept.
import { apiSend } from './api-client.js';

export const PICTURE_TYPES = Object.freeze({
  'image/jpeg': Object.freeze(['jpg', 'jpeg']),
  'image/png': Object.freeze(['png']),
  'image/webp': Object.freeze(['webp']),
});
// The server's default cap for a banner or product picture. A deployment may set another; the server's answer is the final one.
export const PICTURE_DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

/** Quick check of a chosen file. Returns { ok: true } or { ok: false, reason } with the same codes the server uses. */
export function checkPicture({ name, type, size }, maxBytes = PICTURE_DEFAULT_MAX_BYTES) {
  const kind = typeof type === 'string' ? type.trim().toLowerCase() : '';
  if (!Object.hasOwn(PICTURE_TYPES, kind)) return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
  const dot = typeof name === 'string' ? name.lastIndexOf('.') : -1;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!PICTURE_TYPES[kind].includes(ext)) return { ok: false, reason: 'EXTENSION_MISMATCH' };
  if (!Number.isInteger(size) || size < 1) return { ok: false, reason: 'SIZE_NOT_VALID' };
  if (size > maxBytes) return { ok: false, reason: 'FILE_TOO_LARGE' };
  return { ok: true };
}

/** SHA-256 of the bytes as 64 lower-case hex characters. Needs a secure page (https or localhost), as the portal is. */
export async function sha256Hex(bytes, subtle = globalThis.crypto?.subtle) {
  if (!subtle) throw new Error('NO_CRYPTO');
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

const HEX24 = /^[a-f0-9]{24}$/;
const fail = (step, res, reason) => ({
  ok: false,
  step,
  status: res?.status ?? 0,
  code: res?.code ?? null,
  reason: reason ?? res?.reason ?? null,
});

/**
 * Sends one picture. `file` is a browser File (name, type, size, arrayBuffer()). Returns { ok: true, assetId } or
 * { ok: false, step: 'check'|'intent'|'bytes'|'complete', status, code, reason }.
 */
export async function uploadPicture(
  file,
  purpose,
  {
    send = apiSend,
    fetchImpl = fetch,
    cookieText = typeof document === 'undefined' ? '' : document.cookie,
    subtle = globalThis.crypto?.subtle,
    intentPath = '/admin/assets/upload-intents',
    check = checkPicture,
    contentType = file.type,
  } = {},
) {
  const verdict = check(file);
  if (!verdict.ok) return fail('check', null, verdict.reason);

  const intent = await send('POST', intentPath, { fileName: file.name, contentType, sizeBytes: file.size, purpose });
  if (!intent.ok) return fail('intent', intent);
  const assetId = intent.data?.id;
  const token = intent.data?.requiredHeaders?.['X-Upload-Token'];
  const declaredType = intent.data?.requiredHeaders?.['Content-Type'];
  if (typeof assetId !== 'string' || !HEX24.test(assetId) || typeof token !== 'string' || typeof declaredType !== 'string')
    return fail('intent', { status: 502 }, 'INTENT_NOT_USABLE');

  let bytes;
  let checksum;
  try {
    bytes = await file.arrayBuffer();
    checksum = await sha256Hex(bytes, subtle);
  } catch {
    return fail('bytes', null, 'FILE_NOT_READABLE');
  }

  const csrf = /(?:^|;\s*)__Host-kpf_csrf=([^;]*)/.exec(cookieText)?.[1];
  const headers = { accept: 'application/json', 'content-type': declaredType, 'x-upload-token': token };
  if (csrf) headers['x-csrf-token'] = decodeURIComponent(csrf);
  let res;
  try {
    res = await fetchImpl(`/bff/api/assets/${assetId}/content`, { method: 'PUT', headers, body: bytes, credentials: 'same-origin' });
  } catch {
    return fail('bytes', { status: 0, code: 'NETWORK' });
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    return fail(
      'bytes',
      { status: res.status, code: body?.code ?? null },
      typeof body?.meta?.reason === 'string' ? body.meta.reason : null,
    );
  }

  const done = await send('POST', `/assets/${assetId}/complete`, { uploadToken: token, checksumSha256: checksum });
  if (!done.ok) return fail('complete', done);
  if (done.data?.status !== 'AVAILABLE') return fail('complete', { status: 502 }, 'NOT_AVAILABLE');
  return { ok: true, assetId };
}

// The reason codes the screen has words for (up_r_<code> in lib/i18n.js).
export const UPLOAD_REASONS = Object.freeze([
  'TYPE_NOT_ALLOWED',
  'EXTENSION_MISMATCH',
  'SIZE_NOT_VALID',
  'FILE_TOO_LARGE',
  'FILE_NAME_NOT_USABLE',
  'SIZE_MISMATCH',
  'CHECKSUM_MISMATCH',
  'TYPE_MISMATCH',
  'NOT_A_VALID_FILE',
  'IMAGE_TOO_LARGE',
  'ACTIVE_CONTENT',
  'MALWARE_FOUND',
  'EXPIRED',
  'PURPOSE_NOT_SUPPORTED',
  'INTENT_NOT_USABLE',
  'FILE_NOT_READABLE',
  'NOT_AVAILABLE',
]);

/** The i18n key for a failed upload answer ({ status, code, reason }): the fixed reason first, then what the status says. */
export function uploadProblemKey(r) {
  if (r?.reason && UPLOAD_REASONS.includes(r.reason)) return `up_r_${r.reason}`;
  if (r?.status === 0 || r?.code === 'NETWORK') return 'up_network';
  if (r?.status === 403) return 'up_denied';
  if (r?.status === 410) return 'up_r_EXPIRED';
  if (r?.status === 429) return 'up_busy';
  if (r?.code === 'SCANNER_UNAVAILABLE') return 'up_scanner';
  return 'up_failed';
}
