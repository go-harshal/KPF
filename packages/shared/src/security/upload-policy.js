// What may be uploaded, for which purpose, how big, and what a file name may look like. One definition, used by the API and by tests.
//
// WHAT IS AND IS NOT FROM THE OWNER (D-0102). The PRD (7, 20.3 and G-31) says only: server-side type and signature checks, a
// CONFIGURABLE size cap, safe file names, image re-encoding, non-public storage, malware scanning where available, and no raw SVG.
// It gives no size, no list of types and no limit on how often someone may upload. Every number and list below is therefore MY
// PROPOSAL and is NOT approved by the owner. The caps are defaults that an environment setting can change (never above the ceiling).
// XLSX is deliberately absent: the PRD names CSV and XLSX for imports, but a workbook is a zip of XML files and needs its own
// inspector (zip-bomb limits, no macros, no external links); until that exists a workbook is refused, not waved through.

export const MIB = 1024 * 1024;
// No setting may raise a cap above this. The PRD asks for "configurable size caps" and secure platform limits.
export const UPLOAD_CEILING_BYTES = 25 * MIB;
// Largest decoded picture accepted (width x height). A small file can decode to a huge bitmap and exhaust memory.
export const MAX_IMAGE_PIXELS = 40_000_000;

export const IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);

// File name extensions that agree with each accepted media type. The name is only a label: it never decides the type and never
// reaches the file system. A name whose extension disagrees with the declared type is refused, because that is how spoofing starts.
export const TYPE_EXTENSIONS = Object.freeze({
  'image/jpeg': Object.freeze(['jpg', 'jpeg']),
  'image/png': Object.freeze(['png']),
  'image/webp': Object.freeze(['webp']),
  'application/pdf': Object.freeze(['pdf']),
  'text/csv': Object.freeze(['csv']),
});

const rule = (types, defaultMaxBytes) => Object.freeze({ types: Object.freeze(types), defaultMaxBytes });

// purpose -> accepted media types and default cap. The purposes are the contract's FileUploadIntentRequest.purpose enum.
export const UPLOAD_PURPOSE_RULES = Object.freeze({
  PRODUCT_IMAGE: rule(IMAGE_TYPES, 5 * MIB),
  AD_BANNER: rule(IMAGE_TYPES, 5 * MIB),
  BRAND_LOGO: rule(IMAGE_TYPES, 1 * MIB), // the business logo shown by the website and the app (PRD 17.2; D-0300)
  PROFILE_IMAGE: rule(IMAGE_TYPES, 5 * MIB),
  STOCK_EVIDENCE: rule(IMAGE_TYPES, 5 * MIB), // a photograph behind a stock adjustment (PRD 11.4; D-0313)
  CASH_EVIDENCE: rule(IMAGE_TYPES, 5 * MIB), // the receipt or proof photograph of a cash collection (PRD 13.3)
  TICKET_ATTACHMENT: rule([...IMAGE_TYPES, 'application/pdf'], 10 * MIB),
  IMPORT_FILE: rule(['text/csv'], 10 * MIB),
  INVOICE: rule(['application/pdf'], 5 * MIB),
});

export const UPLOAD_PURPOSES = Object.freeze(Object.keys(UPLOAD_PURPOSE_RULES));

// Environment variable that overrides the cap of one purpose, for example UPLOAD_MAX_BYTES_PRODUCT_IMAGE.
export const maxBytesEnvName = (purpose) => `UPLOAD_MAX_BYTES_${purpose}`;

// How long an upload address stays valid. Blueprint 10.4 says "short-lived" and gives no number.
export const UPLOAD_URL_TTL_SETTING = Object.freeze({ env: 'UPLOAD_URL_TTL_SECONDS', default: 900, min: 60, max: 3600 });

// A file that was received but never completed is treated as abandoned after this long, and its bytes are deleted.
export const ABANDONED_UPLOAD_HOURS = 24;

// Same shape as the other route policies, so one limiter serves all of them. Counted per signed-in account ("user").
const HOUR = 3600;
const perUser = (max, windowSeconds = HOUR) =>
  Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'user', max, windowSeconds })]), cooldownSeconds: 0 });
export const UPLOAD_ATTEMPT_POLICY = Object.freeze({
  post_assets_upload_intents: perUser(60),
  post_admin_assets_upload_intents: perUser(60),
  put_assets_id_content: perUser(120),
  post_assets_id_complete: perUser(120),
  get_assets_id_content: perUser(600),
});

// Reads the cap for each purpose from the environment. Returns { caps, errors } so the caller can report every problem at once.
export function loadUploadCaps(source = {}) {
  const caps = {};
  const errors = [];
  for (const purpose of UPLOAD_PURPOSES) {
    const name = maxBytesEnvName(purpose);
    const raw = source[name];
    if (raw === undefined || raw === '') {
      caps[purpose] = UPLOAD_PURPOSE_RULES[purpose].defaultMaxBytes;
      continue;
    }
    const n = Number(raw);
    if (!/^\d+$/.test(String(raw)) || n < 1024 || n > UPLOAD_CEILING_BYTES)
      errors.push(`${name} must be a whole number of bytes from 1024 to ${UPLOAD_CEILING_BYTES}`);
    else caps[purpose] = n;
  }
  return { caps, errors };
}

// Turns a name chosen by the uploader into a label that is safe to store and show. Returns null when nothing usable is left.
//   - Unicode normalised (NFC); control, format (for example right-to-left override), private-use and unassigned characters removed;
//   - path separators and characters that matter to shells and file systems become "_"; runs of space become one space;
//   - leading dots removed (no hidden files), at most 100 characters, the extension kept.
// `extension` is the lower-case text after the last dot (1 to 8 letters or digits) or '' when there is none.
export function sanitiseFileName(input) {
  if (typeof input !== 'string') return null;
  let s = input.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '');
  s = s
    .replace(/[\\/:*?"<>|%;`$&'!#{}[\]=^~]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s_]+/, '');
  if (s === '') return null;
  const dot = s.lastIndexOf('.');
  let extension = '';
  let stem = s;
  if (dot > 0 && dot < s.length - 1) {
    const candidate = s.slice(dot + 1).toLowerCase();
    if (/^[a-z0-9]{1,8}$/.test(candidate)) {
      extension = candidate;
      stem = s.slice(0, dot);
    }
  }
  stem = stem.replace(/[\s._]+$/, '');
  const room = 100 - (extension ? extension.length + 1 : 0);
  stem = Array.from(stem)
    .slice(0, room)
    .join('')
    .replace(/[\s._]+$/, '');
  if (stem === '') return null;
  return { display: extension ? `${stem}.${extension}` : stem, extension };
}

// Checks one intent against the rules. Returns { ok: true, name, extension, maxBytes } or { ok: false, reason } where reason is a
// short fixed code (never the submitted text), so it is safe to return to the caller and to log.
export function checkIntent({ fileName, contentType, sizeBytes, purpose }, caps) {
  const rules = Object.hasOwn(UPLOAD_PURPOSE_RULES, purpose) ? UPLOAD_PURPOSE_RULES[purpose] : null;
  if (!rules) return { ok: false, reason: 'PURPOSE_NOT_SUPPORTED' };
  const type = typeof contentType === 'string' ? contentType.trim().toLowerCase() : '';
  if (!rules.types.includes(type)) return { ok: false, reason: 'TYPE_NOT_ALLOWED' };
  const name = sanitiseFileName(fileName);
  if (!name) return { ok: false, reason: 'FILE_NAME_NOT_USABLE' };
  if (!TYPE_EXTENSIONS[type].includes(name.extension)) return { ok: false, reason: 'EXTENSION_MISMATCH' };
  const maxBytes = caps?.[purpose] ?? rules.defaultMaxBytes;
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1) return { ok: false, reason: 'SIZE_NOT_VALID' };
  if (sizeBytes > maxBytes) return { ok: false, reason: 'FILE_TOO_LARGE', maxBytes };
  return { ok: true, name: name.display, extension: name.extension, contentType: type, maxBytes };
}
