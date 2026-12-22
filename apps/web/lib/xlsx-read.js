// Reads the first sheet of an Excel workbook (.xlsx) and writes it as CSV text, in the browser (PRD 19.1; D-0280). The server
// keeps receiving CSV only, so every check there is unchanged and no workbook is ever opened on the server.
// Only what an import needs is read: text, numbers, dates, true/false and the last saved result of a formula. Row numbers are kept,
// so "line 7" in the check result is row 7 in Excel.
import { strFromU8, unzipSync } from 'fflate';

export const XLSX_MAX_BYTES = 5 * 1024 * 1024;
export const XLSX_MAX_PART_BYTES = 20 * 1024 * 1024; // one unpacked part; guards against a file that expands enormously
export const XLSX_MAX_ROWS = 5000;
export const XLSX_MAX_COLUMNS = 100;

export class XlsxError extends Error {
  constructor(code) {
    super(code);
    this.name = 'XlsxError';
    this.code = code; // 'NOT_XLSX' | 'TOO_LARGE' | 'TOO_MANY_ROWS' | 'TOO_MANY_COLUMNS' | 'EMPTY'
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) =>
  text.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name];
    const code = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
// Excel writes characters XML cannot hold (and literal underscores before them) as _xHHHH_.
const unescapeCell = (text) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

const attribute = (attrs, name) => {
  const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return found ? decode(found[1]) : null;
};
// Where the tag that starts at `from` ends: the first ">" outside quotes.
function endOfTag(xml, from) {
  let quote = '';
  for (let i = from; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}
// <tag attrs/> or <tag attrs>inner</tag>, with or without a namespace prefix. None of the tags asked for can contain itself.
// One pass over the text: a broken file ends the reading instead of being searched again and again.
function* elements(xml, tag) {
  let at = xml.indexOf('<');
  while (at !== -1) {
    let stop = at + 1;
    while (stop < xml.length && !' \t\r\n/>'.includes(xml[stop])) stop += 1;
    const name = xml.slice(at + 1, stop);
    if (name.slice(name.indexOf(':') + 1) !== tag) {
      at = xml.indexOf('<', at + 1);
      continue;
    }
    const open = endOfTag(xml, stop);
    if (open === -1) return;
    const empty = xml[open - 1] === '/';
    const attrs = xml.slice(stop, empty ? open - 1 : open);
    let end = open;
    let inner = '';
    if (!empty) {
      const close = xml.indexOf(`</${name}>`, open + 1);
      if (close === -1) return;
      inner = xml.slice(open + 1, close);
      end = close + name.length + 2;
    }
    yield { attrs, inner, whole: xml.slice(at, end + 1) };
    at = xml.indexOf('<', end + 1);
  }
}
const first = (xml, tag) => elements(xml, tag).next().value ?? null;
// The text of a shared or inline string: every <t>, leaving out the phonetic guides some languages add.
const richText = (xml) => {
  let plain = xml;
  for (const guide of elements(xml, 'rPh')) plain = plain.replace(guide.whole, '');
  return unescapeCell([...elements(plain, 't')].map((t) => decode(t.inner)).join(''));
};

const BUILT_IN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
// A number format shows a date when a "y" or "d" is left after quoted text, [colours], and escaped or padding characters.
function looksLikeDate(code) {
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '\\' || ch === '_' || ch === '*') i += 1;
    else if (ch === '"' || ch === '[') {
      const close = code.indexOf(ch === '"' ? '"' : ']', i + 1);
      if (close !== -1) i = close;
    } else if ('yYdD'.includes(ch)) return true;
  }
  return false;
}

function dateStyles(xml) {
  if (!xml) return new Set();
  const custom = new Map();
  for (const f of elements(first(xml, 'numFmts')?.inner ?? '', 'numFmt'))
    custom.set(Number(attribute(f.attrs, 'numFmtId')), attribute(f.attrs, 'formatCode') ?? '');
  const dates = new Set();
  let index = 0;
  for (const xf of elements(first(xml, 'cellXfs')?.inner ?? '', 'xf')) {
    const id = Number(attribute(xf.attrs, 'numFmtId') ?? 0);
    if (BUILT_IN_DATE_FORMATS.has(id) || (custom.has(id) && looksLikeDate(custom.get(id)))) dates.add(index);
    index += 1;
  }
  return dates;
}

function dayOf(serial, date1904) {
  const days = Math.floor(serial) + (date1904 ? 1462 : 0);
  return new Date(Date.UTC(1899, 11, 30) + days * 86400000).toISOString().slice(0, 10);
}

const columnOf = (ref) => [...(/^[A-Z]*/.exec(ref)?.[0] ?? '')].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;

function cellText(cell, strings, dates, date1904) {
  const type = attribute(cell.attrs, 't') ?? 'n';
  if (type === 'inlineStr') return richText(cell.inner);
  const stored = first(cell.inner, 'v');
  if (!stored) return '';
  const raw = decode(stored.inner);
  if (type === 's') return strings[Number(raw)] ?? '';
  if (type === 'str' || type === 'e' || type === 'd') return unescapeCell(raw);
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  const number = Number(raw);
  if (!Number.isFinite(number)) return raw;
  if (dates.has(Number(attribute(cell.attrs, 's') ?? 0)) && number >= 1) return dayOf(number, date1904);
  // Excel keeps 15 significant digits; 180.00000000000003 is what 180 looks like after arithmetic.
  return String(Number(number.toPrecision(15)));
}

const field = (value) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** The bytes of an .xlsx file as CSV text of its first sheet. Throws XlsxError. */
export function xlsxToCsv(bytes) {
  if (bytes.length > XLSX_MAX_BYTES) throw new XlsxError('TOO_LARGE');
  let parts;
  try {
    let tooLarge = false;
    parts = unzipSync(bytes, {
      filter: (file) => {
        if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(file.name))
          return false;
        if (file.originalSize > XLSX_MAX_PART_BYTES) tooLarge = true;
        return !tooLarge;
      },
    });
    if (tooLarge) throw new XlsxError('TOO_LARGE');
  } catch (err) {
    if (err instanceof XlsxError) throw err;
    throw new XlsxError('NOT_XLSX');
  }
  const part = (name) => (parts[name] ? strFromU8(parts[name]) : '');
  const workbook = part('xl/workbook.xml');
  const sheet = first(first(workbook, 'sheets')?.inner ?? '', 'sheet');
  if (!sheet) throw new XlsxError('NOT_XLSX');
  const relation = attribute(sheet.attrs, 'r:id');
  const target = [...elements(part('xl/_rels/workbook.xml.rels'), 'Relationship')].find((r) => attribute(r.attrs, 'Id') === relation);
  const path = target ? attribute(target.attrs, 'Target').replace(/^\/?(xl\/)?/, 'xl/') : 'xl/worksheets/sheet1.xml';
  const xml = part(path);
  if (!xml) throw new XlsxError('NOT_XLSX');

  const strings = [...elements(part('xl/sharedStrings.xml'), 'si')].map((si) => richText(si.inner));
  const dates = dateStyles(part('xl/styles.xml'));
  const date1904 = /^(1|true)$/.test(attribute(first(workbook, 'workbookPr')?.attrs ?? '', 'date1904') ?? '');

  const rows = [];
  let next = 0;
  for (const row of elements(first(xml, 'sheetData')?.inner ?? '', 'row')) {
    const at = Number(attribute(row.attrs, 'r') ?? next + 1) - 1;
    next = at + 1;
    const cells = [];
    let column = 0;
    for (const cell of elements(row.inner, 'c')) {
      const ref = attribute(cell.attrs, 'r');
      if (ref) column = columnOf(ref);
      const value = cellText(cell, strings, dates, date1904);
      if (value !== '') {
        if (column >= XLSX_MAX_COLUMNS) throw new XlsxError('TOO_MANY_COLUMNS');
        cells[column] = value;
      }
      column += 1;
    }
    if (cells.length === 0) continue;
    if (at >= XLSX_MAX_ROWS) throw new XlsxError('TOO_MANY_ROWS');
    rows[at] = cells;
  }
  if (rows.length === 0) throw new XlsxError('EMPTY');
  const width = rows.reduce((max, cells) => Math.max(max, cells?.length ?? 0), 0);
  const lines = Array.from(rows, (cells) => (cells ? Array.from({ length: width }, (_, i) => field(cells[i] ?? '')).join(',') : ''));
  return `${lines.join('\r\n')}\r\n`;
}
