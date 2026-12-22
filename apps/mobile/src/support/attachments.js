/* global globalThis */
// Photos on a help request (PRD 18.1; D-0261). The person picks from the phone's own photo picker, which needs no storage
// permission; each photo is made smaller, then sent in the server's three steps (D-0102): intent, bytes, complete.
// The server decides what is accepted. PDF files cannot be chosen from the app; the portal accepts them.
import { launchImageLibrary } from 'react-native-image-picker';
import { sha256Hex } from './sha256.js';

export const MAX_FILES = 5;
const MAX_EDGE = 1600; // pixels: enough to read a bill, small enough for a slow connection
const TYPES = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const BYTES_TIMEOUT_MS = 90000;

/** { cancelled } | { error } | { photos: [picker assets] }. Never more than `room` photos. */
export async function pickPhotos(room) {
  let res;
  try {
    res = await launchImageLibrary({
      mediaType: 'photo',
      selectionLimit: room,
      includeBase64: true,
      maxWidth: MAX_EDGE,
      maxHeight: MAX_EDGE,
      quality: 0.8,
    });
  } catch {
    return { error: 'sup_up_failed' };
  }
  if (res?.didCancel) return { cancelled: true };
  if (res?.errorCode || !res?.assets?.length) return { error: 'sup_up_failed' };
  return { photos: res.assets.slice(0, room) };
}

export function bytesFromBase64(text) {
  const raw = globalThis.atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const failureKey = res => {
  if (res.status === 0) return 'cart_err_network';
  if (res.status === 429) return 'sup_up_busy';
  if (res.errors?.some(e => e.message === 'FILE_TOO_LARGE') || res.code === 'FILE_TOO_LARGE') return 'sup_up_tooLarge';
  return 'sup_up_failed';
};

/** Sends one picked photo. `name` is what staff see the file as. Resolves to { ok: true, assetId } or { ok: false, key }. */
export async function uploadPhoto(api, photo, name, purpose = 'TICKET_ATTACHMENT') {
  const declared = String(photo.type ?? '').toLowerCase();
  const ext = TYPES[declared];
  if (!ext) return { ok: false, key: 'sup_up_type' };
  if (!photo.base64) return { ok: false, key: 'sup_up_failed' };
  const contentType = declared === 'image/jpg' ? 'image/jpeg' : declared;
  const bytes = bytesFromBase64(photo.base64);
  const intent = await api.post(
    '/assets/upload-intents',
    { fileName: `${name}.${ext}`, contentType, sizeBytes: bytes.length, purpose },
    { auth: 'required' },
  );
  if (!intent.ok) return { ok: false, key: failureKey(intent) };
  const assetId = intent.data?.id;
  const token = intent.data?.requiredHeaders?.['X-Upload-Token'];
  if (!assetId || !token) return { ok: false, key: 'sup_up_failed' };
  const sent = await api.putBytes(`/assets/${encodeURIComponent(assetId)}/content`, bytes, {
    auth: 'required',
    headers: { 'content-type': contentType, 'x-upload-token': token },
    timeoutMs: BYTES_TIMEOUT_MS,
  });
  if (!sent.ok) return { ok: false, key: failureKey(sent) };
  const done = await api.post(
    `/assets/${encodeURIComponent(assetId)}/complete`,
    { uploadToken: token, checksumSha256: sha256Hex(bytes) },
    { auth: 'required' },
  );
  if (!done.ok) return { ok: false, key: failureKey(done) };
  return done.data?.status === 'AVAILABLE' ? { ok: true, assetId } : { ok: false, key: 'sup_up_failed' };
}
