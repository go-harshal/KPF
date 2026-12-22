// Files on a support ticket (PRD 18.1; D-0261): pictures or a PDF, up to five. These checks only save a round trip; the server decides.
import { PICTURE_TYPES } from './upload.js';

export const MAX_TICKET_FILES = 5;
export const TICKET_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const TICKET_FILE_ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf';
const TYPES = Object.freeze({ ...PICTURE_TYPES, 'application/pdf': Object.freeze(['pdf']) });

/** { ok: true } or { ok: false, reason } with the codes the server uses. */
export function checkTicketFile({ name, type, size }) {
  const kind = typeof type === 'string' ? type.trim().toLowerCase() : '';
  if (!Object.hasOwn(TYPES, kind)) return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
  const dot = typeof name === 'string' ? name.lastIndexOf('.') : -1;
  if (!TYPES[kind].includes(dot > 0 ? name.slice(dot + 1).toLowerCase() : '')) return { ok: false, reason: 'EXTENSION_MISMATCH' };
  if (!Number.isInteger(size) || size < 1) return { ok: false, reason: 'SIZE_NOT_VALID' };
  if (size > TICKET_FILE_MAX_BYTES) return { ok: false, reason: 'FILE_TOO_LARGE' };
  return { ok: true };
}

export const ticketFileUrl = (assetId) => `/bff/api/assets/${encodeURIComponent(assetId)}/content`;
