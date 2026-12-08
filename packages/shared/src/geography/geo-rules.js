// Rules of the location master: the five levels, what a code and a name may look like, how a list file (CSV) is read, and how a file
// is compared with what is already stored to decide what an import would create, change or refuse. Pure: no database, no file system.
//
// WHERE EACH RULE COMES FROM (D-0103)
//   PRD 8.1, Blueprint 5.3.5: five levels State, District, Taluka, Village/City, PIN code; each has its own Active/Inactive status;
//     a PIN code sits under exactly one Village/City (so under one Taluka and one District); (type, code) is unique.
//   PIN code format: six digits, first digit 1 to 9. That is how Indian PIN codes are written; it is not a business rule of the owner.
//   Everything else in this file (code and name patterns, 150-character names, the CSV layout, the row limit, "a node never moves")
//   is MY CHOICE, written down so the owner can change it. The owner supplied no codes, no names and no list.
//   NO PLACE NAME, CODE OR PIN CODE IS EVER SUPPLIED BY THIS CODE.

export const GEO_LEVELS = Object.freeze(['STATE', 'DISTRICT', 'TALUKA', 'VILLAGE_CITY', 'PIN_CODE']);
export const PARENT_LEVEL = Object.freeze({
  STATE: null,
  DISTRICT: 'STATE',
  TALUKA: 'DISTRICT',
  VILLAGE_CITY: 'TALUKA',
  PIN_CODE: 'VILLAGE_CITY',
});
export const GEO_STATUSES = Object.freeze(['ACTIVE', 'INACTIVE']);
export const NAME_MAX = 150;
export const SORT_ORDER_MAX = 99999;
// A list file larger than this is refused before it is read: the import tool reads the whole file into memory.
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 50_000;

export const GEO_CSV_REQUIRED_COLUMNS = Object.freeze(['level', 'code', 'parent_code', 'name_en', 'name_hi', 'status']);
export const GEO_CSV_OPTIONAL_COLUMNS = Object.freeze(['sort_order']);
export const GEO_CSV_HEADER = [...GEO_CSV_REQUIRED_COLUMNS, ...GEO_CSV_OPTIONAL_COLUMNS].join(',');

const CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const PIN = /^[1-9][0-9]{5}$/;
// Characters that must never be in a name: control, private-use, unassigned and surrogate characters, and the characters that
// reorder or hide text (bidirectional controls, zero-width space, word joiner, Arabic letter mark).
// The zero-width joiner and non-joiner (U+200D, U+200C) are NOT in this list: Hindi spelling needs them.
// Line breaks, tabs, no-break spaces, line/paragraph separators and a byte order mark are white space (\s): normaliseName turns every
// run of them into one space BEFORE this check, so a name is always one line.
const BAD_NAME_CHARS = /[\p{Cc}\p{Co}\p{Cn}\p{Cs}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\u061C]/u;
const DEVANAGARI = /[\u0900-\u097F]/u;

export const normaliseCode = (raw) => (typeof raw === 'string' ? raw.trim().toUpperCase() : null);

export function codeIsValid(level, code) {
  if (typeof code !== 'string') return false;
  return level === 'PIN_CODE' ? PIN.test(code) : CODE.test(code);
}

// A name is stored with inner runs of white space made single, no edge white space, and Unicode composed (NFC).
export function normaliseName(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (s === '' || Array.from(s).length > NAME_MAX || BAD_NAME_CHARS.test(s)) return null;
  return s;
}

export const hasDevanagari = (s) => typeof s === 'string' && DEVANAGARI.test(s);

// Checks one node as the API or a file row describes it. `input` = { level, code, name: { en, hi }, status, sortOrder? } or the
// flat form { level, code, nameEn, nameHi, status, sortOrder }. Returns { ok: true, value } or { ok: false, reason } with a fixed code
// (never the submitted text), so the reason is safe to return to the caller and to log.
export function checkNode(input) {
  const level = input?.level;
  if (typeof level !== 'string' || !GEO_LEVELS.includes(level)) return { ok: false, reason: 'LEVEL_NOT_VALID' };
  const code = normaliseCode(input.code);
  if (!codeIsValid(level, code)) return { ok: false, reason: level === 'PIN_CODE' ? 'PIN_CODE_NOT_VALID' : 'CODE_NOT_VALID' };
  const nameEn = normaliseName(input.name?.en ?? input.nameEn);
  const nameHi = normaliseName(input.name?.hi ?? input.nameHi);
  if (nameEn === null || nameHi === null) return { ok: false, reason: 'NAME_NOT_VALID' };
  if (!GEO_STATUSES.includes(input.status)) return { ok: false, reason: 'STATUS_NOT_VALID' };
  const sortOrder = input.sortOrder === undefined ? 0 : input.sortOrder;
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > SORT_ORDER_MAX) return { ok: false, reason: 'SORT_ORDER_NOT_VALID' };
  return { ok: true, value: { level, code, nameEn, nameHi, active: input.status === 'ACTIVE', sortOrder } };
}

// ---------------------------------------------------------------- CSV reading (RFC 4180: quotes, doubled quotes, commas and line
// breaks inside quotes, CRLF or LF). A byte order mark at the start is ignored. Lines of only commas and white space are skipped.
export class CsvError extends Error {
  constructor(code, line) {
    super(code);
    this.name = 'CsvError';
    this.code = code; // UNTERMINATED_QUOTE | BAD_QUOTE
    this.line = line;
  }
}

export function parseCsv(input) {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let i = 0;
  const endCell = () => {
    cells.push(cell);
    cell = '';
    quoted = false;
  };
  const endRecord = () => {
    endCell();
    records.push({ line: recordLine, cells });
    cells = [];
  };
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        const next = text[i];
        if (!(next === undefined || next === ',' || next === '\n' || next === '\r')) throw new CsvError('BAD_QUOTE', line);
        continue;
      }
      if (ch === '\n') line += 1;
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      if (cell !== '' || quoted) throw new CsvError('BAD_QUOTE', line);
      inQuotes = true;
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      endCell();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      i += 1;
      endRecord();
      line += 1;
      recordLine = line;
      continue;
    }
    cell += ch;
    i += 1;
  }
  if (inQuotes) throw new CsvError('UNTERMINATED_QUOTE', recordLine);
  if (cell !== '' || quoted || cells.length > 0) endRecord();
  return records;
}

// A cell that starts with = + - @ or a tab or carriage return is read as a formula by spreadsheet programs. Writing it back out
// (the reject file) puts an apostrophe in front so opening the file cannot run anything.
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Reads a location list. Returns { fileError: { code, line? } } when the file as a whole cannot be used, otherwise
// { header, rows, rejected }: `rows` are the raw cells by column name, `rejected` the lines with the wrong number of cells.
// A file with only the header row is VALID and has no rows: that is the "empty list".
export function parseGeoCsv(text) {
  if (typeof text !== 'string' || text.trim() === '') return { fileError: { code: 'FILE_EMPTY' } };
  let records;
  try {
    records = parseCsv(text);
  } catch (err) {
    if (err instanceof CsvError) return { fileError: { code: err.code, line: err.line } };
    throw err;
  }
  records = records.filter((r) => !r.cells.every((c) => c.trim() === ''));
  if (records.length === 0) return { fileError: { code: 'FILE_EMPTY' } };
  const header = records[0].cells.map((c) => c.trim().toLowerCase());
  const known = [...GEO_CSV_REQUIRED_COLUMNS, ...GEO_CSV_OPTIONAL_COLUMNS];
  const seen = new Set();
  for (const name of header) {
    if (!known.includes(name)) return { fileError: { code: 'UNKNOWN_COLUMN' } };
    if (seen.has(name)) return { fileError: { code: 'DUPLICATE_COLUMN' } };
    seen.add(name);
  }
  if (GEO_CSV_REQUIRED_COLUMNS.some((name) => !seen.has(name))) return { fileError: { code: 'MISSING_COLUMN' } };
  const body = records.slice(1);
  if (body.length > IMPORT_MAX_ROWS) return { fileError: { code: 'TOO_MANY_ROWS' } };
  const rows = [];
  const rejected = [];
  for (const rec of body) {
    if (rec.cells.length !== header.length) {
      rejected.push({ line: rec.line, level: '', code: '', reason: 'WRONG_COLUMN_COUNT', raw: rec.cells });
      continue;
    }
    const by = Object.fromEntries(header.map((name, i) => [name, rec.cells[i]]));
    rows.push({ line: rec.line, by, raw: rec.cells });
  }
  return { header, rows, rejected };
}

// ---------------------------------------------------------------- the import plan
const LEVEL_ORDER = Object.freeze(Object.fromEntries(GEO_LEVELS.map((l, i) => [l, i])));
const echo = (s) => String(s ?? '').slice(0, 40);

// Decides what importing `rows` (from parseGeoCsv) would do against `dbNodes` (what is stored now):
//   dbNodes: [{ id, type, code, parentId (string or null), nameEn, nameHi, active, sortOrder, version }]
// Rules:
//   - a row is created when no node of that level and code exists; its status in the file is used;
//   - an existing node gets the file's names and sort order when they differ; its STATUS is never changed by an import (listed in
//     statusNotApplied): switching a place on or off is a deliberate act in the admin screens, where the pending-orders guard applies;
//   - a node never moves: a row whose parent differs from the stored parent is refused (MOVE_NOT_ALLOWED);
//   - a repeated level and code in the file refuses every copy (DUPLICATE_IN_FILE): nothing is picked silently;
//   - a row whose parent is not stored and not created by an accepted row of the same file is refused (PARENT_NOT_FOUND), and one
//     whose parent row was refused is refused too (PARENT_REJECTED).
// Returns { creates, updates, unchanged, statusNotApplied, rejected, warnings }. Creates are ordered parents first.
export function planImport(rows, dbNodes = []) {
  const dbByKey = new Map(dbNodes.map((n) => [`${n.type}:${n.code}`, n]));
  const rejected = [];
  const warnings = [];
  const reject = (row, level, code, reason) =>
    rejected.push({ line: row.line, level: echo(level), code: echo(code), reason, raw: row.raw });

  const valid = [];
  const occurrences = new Map();
  for (const row of rows) {
    const by = row.by;
    const level = (by.level ?? '').trim().toUpperCase();
    const status = (by.status ?? '').trim().toUpperCase();
    const sortRaw = (by.sort_order ?? '').trim();
    const sortOrder = sortRaw === '' ? 0 : /^[0-9]{1,5}$/.test(sortRaw) ? Number(sortRaw) : NaN;
    const checked = checkNode({ level, code: by.code, nameEn: by.name_en, nameHi: by.name_hi, status, sortOrder });
    if (!checked.ok) {
      reject(row, level, by.code, checked.reason);
      continue;
    }
    const parentRaw = (by.parent_code ?? '').trim();
    let parentCode = null;
    if (level === 'STATE') {
      if (parentRaw !== '') {
        reject(row, level, by.code, 'PARENT_NOT_ALLOWED');
        continue;
      }
    } else {
      parentCode = normaliseCode(parentRaw);
      if (parentRaw === '') {
        reject(row, level, by.code, 'PARENT_REQUIRED');
        continue;
      }
      if (!codeIsValid(PARENT_LEVEL[level], parentCode)) {
        reject(row, level, by.code, 'PARENT_CODE_NOT_VALID');
        continue;
      }
    }
    const item = { row, ...checked.value, status, parentCode, key: `${level}:${checked.value.code}` };
    valid.push(item);
    occurrences.set(item.key, (occurrences.get(item.key) ?? 0) + 1);
  }

  const kept = [];
  const refusedKeys = new Set();
  for (const item of valid) {
    if (occurrences.get(item.key) > 1) {
      reject(item.row, item.level, item.code, 'DUPLICATE_IN_FILE');
      refusedKeys.add(item.key);
    } else kept.push(item);
  }

  const creates = [];
  const updates = [];
  const statusNotApplied = [];
  let unchanged = 0;
  const accepted = new Map(); // key -> 'create' | 'existing'
  const ordered = [...kept].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.row.line - b.row.line);
  for (const item of ordered) {
    let parentRef = null;
    if (item.level !== 'STATE') {
      const parentKey = `${PARENT_LEVEL[item.level]}:${item.parentCode}`;
      const parentDb = dbByKey.get(parentKey);
      if (refusedKeys.has(parentKey)) {
        reject(item.row, item.level, item.code, 'PARENT_REJECTED');
        refusedKeys.add(item.key);
        continue;
      }
      if (parentDb) parentRef = { dbId: parentDb.id };
      else if (accepted.get(parentKey) === 'create') parentRef = { key: parentKey };
      else {
        reject(item.row, item.level, item.code, 'PARENT_NOT_FOUND');
        refusedKeys.add(item.key);
        continue;
      }
    }
    const existing = dbByKey.get(item.key);
    if (!existing) {
      accepted.set(item.key, 'create');
      creates.push({
        line: item.row.line,
        level: item.level,
        code: item.code,
        nameEn: item.nameEn,
        nameHi: item.nameHi,
        active: item.status === 'ACTIVE',
        sortOrder: item.sortOrder,
        parent: parentRef,
      });
      if (!hasDevanagari(item.nameHi))
        warnings.push({ line: item.row.line, level: item.level, code: item.code, reason: 'HINDI_NAME_HAS_NO_DEVANAGARI' });
      continue;
    }
    const sameParent =
      item.level === 'STATE' ? existing.parentId === null : parentRef?.dbId !== undefined && parentRef.dbId === existing.parentId;
    if (!sameParent) {
      reject(item.row, item.level, item.code, 'MOVE_NOT_ALLOWED');
      refusedKeys.add(item.key);
      continue;
    }
    accepted.set(item.key, 'existing');
    const changes = {};
    if (existing.nameEn !== item.nameEn) changes.nameEn = item.nameEn;
    if (existing.nameHi !== item.nameHi) changes.nameHi = item.nameHi;
    if (existing.sortOrder !== item.sortOrder) changes.sortOrder = item.sortOrder;
    if (Object.keys(changes).length > 0) {
      updates.push({ line: item.row.line, id: existing.id, version: existing.version, level: item.level, code: item.code, changes });
      if (changes.nameHi !== undefined && !hasDevanagari(item.nameHi))
        warnings.push({ line: item.row.line, level: item.level, code: item.code, reason: 'HINDI_NAME_HAS_NO_DEVANAGARI' });
    } else unchanged += 1;
    if (existing.active !== (item.status === 'ACTIVE'))
      statusNotApplied.push({
        line: item.row.line,
        level: item.level,
        code: item.code,
        fileStatus: item.status,
        currentStatus: existing.active ? 'ACTIVE' : 'INACTIVE',
      });
  }
  rejected.sort((a, b) => a.line - b.line);
  return { creates, updates, unchanged, statusNotApplied, rejected, warnings };
}

// The reject file: the original header, the original cells of every refused line, and the reason. Cells are written so that a
// spreadsheet program cannot read them as a formula.
export function rejectsToCsv(header, rejected) {
  const lines = [[...header, 'reject_reason', 'source_line'].map(csvCell).join(',')];
  for (const r of rejected) lines.push([...r.raw, r.reason, r.line].map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- limits on the public pickers
// PROPOSED, NOT FROM THE OWNER (D-0103): 300 requests a minute for each address. A registration walks five pickers in a row, and
// many customers can share one mobile-network address, so the cap is loose; it only has to stop someone downloading the whole master.
const perAddress = (max, windowSeconds = 60) =>
  Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max, windowSeconds })]), cooldownSeconds: 0 });
export const GEO_LOOKUP_POLICY = Object.freeze({
  get_geo_states: perAddress(300),
  get_geo_districts: perAddress(300),
  get_geo_talukas: perAddress(300),
  get_geo_villages: perAddress(300),
  get_geo_pincodes: perAddress(300),
});
