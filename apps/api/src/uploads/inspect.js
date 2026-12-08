// Looks inside a received file and decides whether it is what it was declared to be, and makes it safe to keep.
// Returns { ok: true, type, output, width?, height?, reencoded } or { ok: false, reason } with a fixed reason code:
//   TYPE_MISMATCH     the content is a different known type than the one declared
//   NOT_A_VALID_FILE  the content is not a readable file of the declared type
//   IMAGE_TOO_LARGE   the picture decodes to more pixels than allowed
//   ACTIVE_CONTENT    a PDF names a script, a launch action, an embedded file or a form submission
// The file NAME is never looked at here and the declared type is only a claim to be checked.
//
// Pictures are DECODED and RE-ENCODED (Blueprint 10.4): the file that is stored is a new one made by us from the pixels, so hidden
// data (EXIF location, comments, appended bytes, a script after the image end, a polyglot) does not survive. Orientation from EXIF is
// applied first so the picture is not turned on its side by removing it. Animated pictures are refused.
//
// What this does NOT do: a PDF cannot be re-encoded here. It gets a structure check and a keyword check that is a SPEED BUMP and not
// a guarantee (keywords can hide inside compressed object streams). The protection for PDFs is the malware scanner where one is
// configured and a download that always sends the file as an attachment with nosniff. A workbook (XLSX) is refused outright.
import sharp from 'sharp';
import { uploadPolicy } from '@kpf/shared';

sharp.cache(false); // do not keep decoded pictures in memory between requests

const SIGNATURES = Object.freeze({
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  'application/pdf': (b) => b.length > 8 && b.toString('latin1', 0, 5) === '%PDF-',
});
const SHARP_FORMAT = Object.freeze({ 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' });

// The type a file claims to be by its first bytes, or null. CSV has no signature and is judged separately.
export function sniffType(buffer) {
  for (const [type, test] of Object.entries(SIGNATURES)) if (test(buffer)) return type;
  return null;
}

const fail = (reason) => ({ ok: false, reason });

async function inspectImage(type, buffer) {
  const sniffed = sniffType(buffer);
  if (sniffed !== type) return fail(sniffed ? 'TYPE_MISMATCH' : 'NOT_A_VALID_FILE');
  const options = { limitInputPixels: uploadPolicy.MAX_IMAGE_PIXELS, failOn: 'error', sequentialRead: true };
  try {
    const meta = await sharp(buffer, options).metadata();
    if (meta.format !== SHARP_FORMAT[type]) return fail('TYPE_MISMATCH');
    if ((meta.pages ?? 1) > 1) return fail('NOT_A_VALID_FILE'); // animated
    if (!meta.width || !meta.height) return fail('NOT_A_VALID_FILE');
    if (meta.width * meta.height > uploadPolicy.MAX_IMAGE_PIXELS) return fail('IMAGE_TOO_LARGE');
    // No withMetadata(): nothing from the original except the pixels (and orientation, applied by rotate()) is carried over.
    const encoded = sharp(buffer, options).rotate();
    if (type === 'image/jpeg') encoded.jpeg({ quality: 85 });
    else if (type === 'image/png') encoded.png();
    else encoded.webp({ quality: 85 });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    return { ok: true, type, output: data, width: info.width, height: info.height, reencoded: true };
  } catch (err) {
    return fail(/pixel limit/i.test(String(err?.message)) ? 'IMAGE_TOO_LARGE' : 'NOT_A_VALID_FILE');
  }
}

// Names that make a PDF run something. Name escapes (#61 for "a") are decoded first, because /J#61vaScript means /JavaScript.
const PDF_ACTIVE = /\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA|SubmitForm|ImportData)(?![A-Za-z0-9])/;

function inspectPdf(buffer) {
  if (sniffType(buffer) !== 'application/pdf') return fail(sniffType(buffer) ? 'TYPE_MISMATCH' : 'NOT_A_VALID_FILE');
  const tail = buffer.toString('latin1', Math.max(0, buffer.length - 2048));
  if (!tail.includes('%%EOF')) return fail('NOT_A_VALID_FILE');
  const text = buffer.toString('latin1').replace(/#([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  if (PDF_ACTIVE.test(text)) return fail('ACTIVE_CONTENT');
  return { ok: true, type: 'application/pdf', output: buffer, reencoded: false };
}

function inspectCsv(buffer) {
  const other = sniffType(buffer);
  if (other) return fail('TYPE_MISMATCH');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buffer);
  } catch {
    return fail('NOT_A_VALID_FILE');
  }
  // No NUL and no control characters except tab, carriage return and line feed: a text file, not a binary in disguise.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return fail('NOT_A_VALID_FILE');
  if (text.replace(/^\uFEFF/, '').trim() === '') return fail('NOT_A_VALID_FILE');
  return { ok: true, type: 'text/csv', output: buffer, reencoded: false };
}

export async function inspectFile({ declaredType, buffer }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return fail('NOT_A_VALID_FILE');
  if (Object.hasOwn(SHARP_FORMAT, declaredType)) return inspectImage(declaredType, buffer);
  if (declaredType === 'application/pdf') return inspectPdf(buffer);
  if (declaredType === 'text/csv') return inspectCsv(buffer);
  return fail('TYPE_MISMATCH'); // anything else (SVG, HTML, a workbook, an archive) is never accepted
}
