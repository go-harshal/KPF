// The location master rules and the import planner. Every place name, code and PIN code below is SYNTHETIC test data: nothing here
// says anything about where the farm sells (the owner has supplied no PIN coverage).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { geographyRules as g } from '../src/index.js';

const ZWJ = String.fromCharCode(0x200d);
const ZWSP = String.fromCharCode(0x200b);
const RLO = String.fromCharCode(0x202e);
const node = (over = {}) => ({ level: 'STATE', code: 'ts', name: { en: 'Teststate', hi: 'टेस्टस्टेट' }, status: 'ACTIVE', ...over });

test('a node is checked: level, code, both names, status and sort order; the result is normalised', () => {
  const ok = g.checkNode(node({ name: { en: '  Test   state ', hi: 'टेस्ट  स्टेट' }, sortOrder: 7 }));
  assert.deepEqual(ok, {
    ok: true,
    value: { level: 'STATE', code: 'TS', nameEn: 'Test state', nameHi: 'टेस्ट स्टेट', active: true, sortOrder: 7 },
  });
  assert.equal(g.checkNode(node({ status: 'INACTIVE' })).value.active, false);
  assert.equal(g.checkNode(node()).value.sortOrder, 0, 'no sort order means 0');
  const bad = (over, reason) => assert.equal(g.checkNode(node(over)).reason, reason, JSON.stringify(over));
  bad({ level: 'PINCODE' }, 'LEVEL_NOT_VALID');
  bad({ level: 'state' }, 'LEVEL_NOT_VALID');
  bad({ level: undefined }, 'LEVEL_NOT_VALID');
  bad({ code: '' }, 'CODE_NOT_VALID');
  bad({ code: '-ab' }, 'CODE_NOT_VALID');
  bad({ code: 'a'.repeat(21) }, 'CODE_NOT_VALID');
  bad({ code: 'a b' }, 'CODE_NOT_VALID');
  bad({ code: 'अब' }, 'CODE_NOT_VALID');
  bad({ code: { $ne: 1 } }, 'CODE_NOT_VALID');
  assert.equal(g.checkNode(node({ code: 'a'.repeat(20) })).ok, true);
  bad({ name: { en: '', hi: 'क' } }, 'NAME_NOT_VALID');
  bad({ name: { en: 'x', hi: '   ' } }, 'NAME_NOT_VALID');
  bad({ name: { en: 'x'.repeat(151), hi: 'क' } }, 'NAME_NOT_VALID');
  bad({ name: { en: 'x', hi: 'क' }, status: 'active' }, 'STATUS_NOT_VALID');
  bad({ status: undefined }, 'STATUS_NOT_VALID');
  bad({ sortOrder: -1 }, 'SORT_ORDER_NOT_VALID');
  bad({ sortOrder: 100000 }, 'SORT_ORDER_NOT_VALID');
  bad({ sortOrder: 1.5 }, 'SORT_ORDER_NOT_VALID');
  bad({ sortOrder: '3' }, 'SORT_ORDER_NOT_VALID');
  assert.equal(g.checkNode(node({ sortOrder: 99999 })).ok, true);
  assert.equal(g.checkNode(node({ name: { en: 'x'.repeat(150), hi: 'क'.repeat(150) } })).ok, true, '150 characters is allowed');
});

test('names: joiners that Hindi spelling needs are kept; hidden and reordering characters are refused; line breaks are flattened', () => {
  assert.equal(g.checkNode(node({ name: { en: 'x', hi: `क्${ZWJ}ष` } })).ok, true, 'zero-width joiner');
  const refused = {
    'zero-width space': ZWSP,
    'right-to-left override': RLO,
    'left-to-right mark': String.fromCharCode(0x200e),
    'right-to-left mark': String.fromCharCode(0x200f),
    'bidi isolate': String.fromCharCode(0x2066),
    'word joiner': String.fromCharCode(0x2060),
    'arabic letter mark': String.fromCharCode(0x061c),
    NUL: String.fromCharCode(0),
    'unit separator': String.fromCharCode(0x1f),
    'next line (C1 control)': String.fromCharCode(0x85),
    'private use': String.fromCharCode(0xe000),
    'unassigned code point': String.fromCharCode(0x378),
    'lone surrogate': String.fromCharCode(0xd800),
  };
  for (const [label, c] of Object.entries(refused))
    assert.equal(g.checkNode(node({ name: { en: `a${c}b`, hi: 'क' } })).reason, 'NAME_NOT_VALID', label);
  // Line breaks, tabs, no-break spaces and a byte order mark are white space: a name is always ONE line, so they become one space
  // (a spreadsheet cell with a line break inside is common and harmless).
  const flattened = ['\n', '\r\n', '\t', String.fromCharCode(0xa0), String.fromCharCode(0x2028), String.fromCharCode(0xfeff)];
  for (const c of flattened) assert.equal(g.normaliseName(`a${c}b`), 'a b', JSON.stringify(c));
  assert.equal(g.normaliseName(`${String.fromCharCode(0xfeff)}a`), 'a');
  // composed and decomposed spellings are the same name once stored
  const decomposed = `e${String.fromCharCode(0x301)}`;
  assert.equal(decomposed.length, 2, 'the input really is the two-character form');
  assert.equal(g.normaliseName(decomposed), String.fromCharCode(0xe9));
  assert.equal(g.normaliseName(decomposed).length, 1);
  assert.equal(g.normaliseName(42), null);
  assert.equal(g.normaliseName(undefined), null);
  assert.equal(g.normaliseName('   '), null);
});

test('a name is counted in characters, not in UTF-16 units: 150 characters outside the basic plane are allowed, 151 are not', () => {
  const symbol = String.fromCodePoint(0x1f414);
  assert.equal(g.checkNode(node({ name: { en: symbol.repeat(150), hi: 'क' } })).ok, true);
  assert.equal(g.checkNode(node({ name: { en: symbol.repeat(151), hi: 'क' } })).reason, 'NAME_NOT_VALID');
});

test('a PIN code is six digits and does not start with 0; other codes are short letters, digits, dash and underscore', () => {
  const pin = (code) => g.checkNode(node({ level: 'PIN_CODE', code }));
  assert.equal(pin('123456').ok, true);
  assert.equal(pin(' 123456 ').value.code, '123456');
  for (const bad of ['012345', '12345', '1234567', '12345a', '12 3456', '١٢٣٤٥٦', ''])
    assert.equal(pin(bad).reason, 'PIN_CODE_NOT_VALID', bad);
  assert.equal(g.checkNode(node({ level: 'DISTRICT', code: 'ts-d_1' })).value.code, 'TS-D_1', 'upper-cased');
  assert.equal(g.checkNode(node({ level: 'DISTRICT', code: '123456' })).ok, true, 'only the PIN level needs the PIN format');
});

test('the levels run State, District, Taluka, Village/City, PIN code and each has one parent level', () => {
  assert.deepEqual(g.GEO_LEVELS, ['STATE', 'DISTRICT', 'TALUKA', 'VILLAGE_CITY', 'PIN_CODE']);
  assert.deepEqual(
    g.GEO_LEVELS.map((l) => g.PARENT_LEVEL[l]),
    [null, 'STATE', 'DISTRICT', 'TALUKA', 'VILLAGE_CITY'],
  );
});

// ---------------------------------------------------------------- CSV
test('csv: quotes, doubled quotes, commas and line breaks inside quotes, CRLF, LF, a byte order mark, no final line break', () => {
  assert.deepEqual(
    g.parseCsv('a,b\r\n"x, y","say ""hi"""\n"two\nlines",z').map((r) => r.cells),
    [
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', 'z'],
    ],
  );
  assert.deepEqual(
    g
      .parseCsv(
        `${String.fromCharCode(0xfeff)}a,b
`,
      )
      .map((r) => r.cells),
    [['a', 'b']],
  );
  assert.deepEqual(
    g.parseCsv('a,,c\n').map((r) => r.cells),
    [['a', '', 'c']],
  );
  assert.deepEqual(
    g.parseCsv('a\n,\n').map((r) => r.cells),
    [['a'], ['', '']],
  );
  assert.deepEqual(
    g.parseCsv('"a"\n').map((r) => r.cells),
    [['a']],
  );
  assert.deepEqual(
    g.parseCsv('a,"b"').map((r) => r.cells),
    [['a', 'b']],
  );
  assert.deepEqual(
    g.parseCsv('x\r"y"').map((r) => r.cells),
    [['x'], ['y']],
    'a lone carriage return ends a line',
  );
});

test('csv: line numbers are the line where the record starts, even after a quoted line break', () => {
  const rows = g.parseCsv('h\n"a\nb"\nc');
  assert.deepEqual(
    rows.map((r) => r.line),
    [1, 2, 4],
  );
});

test('csv: a quote in the middle of a cell, junk after a closing quote, or a quote never closed is an error with the line', () => {
  for (const [text, code] of [
    ['a"b,c\n', 'BAD_QUOTE'],
    ['"a"b,c\n', 'BAD_QUOTE'],
    ['a,"b\nc', 'UNTERMINATED_QUOTE'],
    ['x\n"ab"c', 'BAD_QUOTE'],
  ])
    assert.throws(
      () => g.parseCsv(text),
      (e) => e instanceof g.CsvError && e.code === code && Number.isInteger(e.line),
      text,
    );
});

test('csv: a cell that looks like a formula is written with an apostrophe in front, and quotes are doubled', () => {
  assert.equal(g.csvCell('=1+1'), "'=1+1");
  assert.equal(g.csvCell('+x'), "'+x");
  assert.equal(g.csvCell('-x'), "'-x");
  assert.equal(g.csvCell('@x'), "'@x");
  assert.equal(g.csvCell('a,b'), '"a,b"');
  assert.equal(g.csvCell('say "x"'), '"say ""x"""');
  assert.equal(g.csvCell(5), '5');
  assert.equal(g.csvCell(null), '');
});

// ---------------------------------------------------------------- list files
const HEADER = 'level,code,parent_code,name_en,name_hi,status,sort_order';

test('the list shipped with the project holds exactly the one place the owner serves: PIN 455001, Dewas (owner, 2026-12-23)', () => {
  const text = fs.readFileSync(new URL('../../../data/geography/geo-master.csv', import.meta.url), 'utf8');
  const parsed = g.parseGeoCsv(text);
  assert.equal(parsed.fileError, undefined);
  assert.deepEqual(parsed.rejected, []);
  const plan = g.planImport(parsed.rows, []);
  assert.deepEqual(plan.rejected, []);
  assert.deepEqual(plan.warnings, []);
  assert.deepEqual(
    parsed.rows.map((r) => [r.by.level, r.by.code]),
    [
      ['STATE', 'MP'],
      ['DISTRICT', 'MP-DEWAS'],
      ['TALUKA', 'MP-DEWAS-T'],
      ['VILLAGE_CITY', 'MP-DEWAS-C'],
      ['PIN_CODE', '455001'],
    ],
  );
  assert.equal(plan.creates.length, 5);
});

test('a list file: a header-only file is valid; columns may be in any order and in any case; blank lines are skipped', () => {
  assert.deepEqual(g.parseGeoCsv(`${HEADER}\n`).rows, []);
  const p = g.parseGeoCsv('STATUS,Name_HI,name_en,parent_code,code,LEVEL\n\n , , , , ,\nACTIVE,क,Kay,,TS,state\n');
  assert.equal(p.rows.length, 1);
  assert.deepEqual(p.rows[0].by, { status: 'ACTIVE', name_hi: 'क', name_en: 'Kay', parent_code: '', code: 'TS', level: 'state' });
  assert.equal(p.rows[0].line, 4);
});

test('a list file the tool cannot use at all: empty, no columns, unknown, repeated or missing columns, too many rows, bad quotes', () => {
  const code = (text) => g.parseGeoCsv(text).fileError?.code;
  assert.equal(code(''), 'FILE_EMPTY');
  assert.equal(code('   \n\n'), 'FILE_EMPTY');
  assert.equal(code(',,,\n'), 'FILE_EMPTY');
  assert.equal(code(undefined), 'FILE_EMPTY');
  assert.equal(code(`${HEADER},extra\n`), 'UNKNOWN_COLUMN');
  assert.equal(code(`${HEADER},code\n`), 'DUPLICATE_COLUMN');
  assert.equal(code('level,code,name_en,name_hi,status\n'), 'MISSING_COLUMN');
  assert.equal(code(`${HEADER}\n"x`), 'UNTERMINATED_QUOTE');
  assert.equal(code(`${HEADER}\nx"y`), 'BAD_QUOTE');
  const many = `${HEADER}\n${'STATE,A,,a,क,ACTIVE,0\n'.repeat(g.IMPORT_MAX_ROWS + 1)}`;
  assert.equal(code(many), 'TOO_MANY_ROWS');
  assert.equal(
    g.parseGeoCsv(`${HEADER}\n${'STATE,A,,a,क,ACTIVE,0\n'.repeat(g.IMPORT_MAX_ROWS)}`).fileError,
    undefined,
    'exactly the limit is fine',
  );
});

test('a line with the wrong number of cells is a rejected row, not a broken file', () => {
  const p = g.parseGeoCsv(`${HEADER}\nSTATE,A,,a,क,ACTIVE,0\nSTATE,B,,b\nSTATE,C,,c,क,ACTIVE,0,9\n`);
  assert.equal(p.rows.length, 1);
  assert.deepEqual(
    p.rejected.map((r) => [r.line, r.reason]),
    [
      [3, 'WRONG_COLUMN_COUNT'],
      [4, 'WRONG_COLUMN_COUNT'],
    ],
  );
});

// ---------------------------------------------------------------- the plan
const row = (line, level, code, parent, status = 'ACTIVE', extra = {}) => ({
  line,
  raw: [level, code, parent, `en-${code}`, `हि-${code}`, status, ''],
  by: { level, code, parent_code: parent, name_en: `en-${code}`, name_hi: `हि-${code}`, status, sort_order: '', ...extra },
});
const db = (type, code, parentId, over = {}) => ({
  id: `${type}-${code}`,
  type,
  code,
  parentId,
  nameEn: `en-${code}`,
  nameHi: `हि-${code}`,
  active: true,
  sortOrder: 0,
  version: 1,
  ...over,
});

test('plan: a new chain is created parents first even when the file lists it backwards; the file status is used for new nodes', () => {
  const plan = g.planImport([
    row(2, 'PIN_CODE', '123456', 'V1', 'INACTIVE'),
    row(3, 'VILLAGE_CITY', 'V1', 'T1'),
    row(4, 'TALUKA', 'T1', 'D1'),
    row(5, 'DISTRICT', 'D1', 'S1'),
    row(6, 'STATE', 's1', ''),
  ]);
  assert.deepEqual(
    plan.creates.map((c) => [c.level, c.code, c.active, c.parent]),
    [
      ['STATE', 'S1', true, null],
      ['DISTRICT', 'D1', true, { key: 'STATE:S1' }],
      ['TALUKA', 'T1', true, { key: 'DISTRICT:D1' }],
      ['VILLAGE_CITY', 'V1', true, { key: 'TALUKA:T1' }],
      ['PIN_CODE', '123456', false, { key: 'VILLAGE_CITY:V1' }],
    ],
  );
  assert.deepEqual([plan.updates, plan.rejected, plan.statusNotApplied, plan.unchanged], [[], [], [], 0]);
});

test('plan: a row under a node that is already stored uses its id; a second run of the same file changes nothing', () => {
  const stored = [db('STATE', 'S1', null), db('DISTRICT', 'D1', 'STATE-S1')];
  const plan = g.planImport([row(2, 'STATE', 'S1', ''), row(3, 'DISTRICT', 'D1', 'S1'), row(4, 'TALUKA', 'T1', 'D1')], stored);
  assert.deepEqual(
    plan.creates.map((c) => [c.code, c.parent]),
    [['T1', { dbId: 'DISTRICT-D1' }]],
  );
  assert.equal(plan.unchanged, 2);
  const again = g.planImport([row(2, 'STATE', 'S1', ''), row(3, 'DISTRICT', 'D1', 'S1')], stored);
  assert.deepEqual([again.creates, again.updates, again.rejected, again.unchanged], [[], [], [], 2]);
});

test('plan: names and sort order of a stored node are updated; its status is NEVER changed by an import, only reported', () => {
  const stored = [db('STATE', 'S1', null, { version: 4 })];
  const r = row(2, 'STATE', 'S1', '', 'INACTIVE', { name_en: 'New name', sort_order: '5' });
  const plan = g.planImport([r], stored);
  assert.deepEqual(plan.updates, [
    { line: 2, id: 'STATE-S1', version: 4, level: 'STATE', code: 'S1', changes: { nameEn: 'New name', sortOrder: 5 } },
  ]);
  assert.deepEqual(plan.statusNotApplied, [{ line: 2, level: 'STATE', code: 'S1', fileStatus: 'INACTIVE', currentStatus: 'ACTIVE' }]);
  assert.equal(plan.unchanged, 0);
  const onlyStatus = g.planImport([row(2, 'STATE', 'S1', '', 'INACTIVE')], stored);
  assert.deepEqual([onlyStatus.updates, onlyStatus.unchanged, onlyStatus.statusNotApplied.length], [[], 1, 1]);
});

test('plan: a node never moves, and a state never has a parent', () => {
  const stored = [
    db('STATE', 'S1', null),
    db('DISTRICT', 'D1', 'STATE-S1'),
    db('DISTRICT', 'D2', 'STATE-S1'),
    db('TALUKA', 'T1', 'DISTRICT-D1'),
  ];
  const plan = g.planImport([row(2, 'TALUKA', 'T1', 'D2'), row(3, 'STATE', 'S1', 'X')], stored);
  assert.deepEqual(
    plan.rejected.map((r) => [r.line, r.reason]),
    [
      [2, 'MOVE_NOT_ALLOWED'],
      [3, 'PARENT_NOT_ALLOWED'],
    ],
  );
  // a stored node that is listed under a parent created by this very file is also a move
  const moved = g.planImport([row(2, 'DISTRICT', 'D9', 'S1'), row(3, 'TALUKA', 'T1', 'D9')], stored);
  assert.deepEqual(
    moved.rejected.map((r) => [r.line, r.reason]),
    [[3, 'MOVE_NOT_ALLOWED']],
  );
});

test('plan: a repeated level and code refuses every copy; rows below a refused row are refused with their own reason', () => {
  const plan = g.planImport([
    row(2, 'STATE', 'S1', ''),
    row(3, 'DISTRICT', 'D1', 'S1'),
    row(4, 'DISTRICT', 'd1', 'S1'),
    row(5, 'TALUKA', 'T1', 'D1'),
    row(6, 'VILLAGE_CITY', 'V1', 'T1'),
    row(7, 'TALUKA', 'T2', 'NOPE'),
  ]);
  assert.deepEqual(
    plan.rejected.map((r) => [r.line, r.reason]),
    [
      [3, 'DUPLICATE_IN_FILE'],
      [4, 'DUPLICATE_IN_FILE'],
      [5, 'PARENT_REJECTED'],
      [6, 'PARENT_REJECTED'],
      [7, 'PARENT_NOT_FOUND'],
    ],
  );
  assert.deepEqual(
    plan.creates.map((c) => c.code),
    ['S1'],
  );
});

test('plan: the same code at two different levels is two different nodes', () => {
  const plan = g.planImport([row(2, 'STATE', 'X1', ''), row(3, 'DISTRICT', 'X1', 'X1')]);
  assert.deepEqual([plan.creates.length, plan.rejected.length], [2, 0]);
});

test('plan: each kind of bad row is refused with a fixed code, and the report echoes at most 40 characters', () => {
  const bad = (over, reason) => {
    const plan = g.planImport([{ line: 9, raw: ['x'], by: { ...row(9, 'STATE', 'S1', '').by, ...over } }]);
    assert.deepEqual(
      plan.rejected.map((r) => r.reason),
      [reason],
      JSON.stringify(over),
    );
    return plan.rejected[0];
  };
  bad({ level: 'PINCODE' }, 'LEVEL_NOT_VALID');
  bad({ code: '' }, 'CODE_NOT_VALID');
  bad({ name_en: '' }, 'NAME_NOT_VALID');
  bad({ name_hi: '' }, 'NAME_NOT_VALID');
  bad({ status: '' }, 'STATUS_NOT_VALID');
  bad({ status: 'ON' }, 'STATUS_NOT_VALID');
  bad({ sort_order: 'x' }, 'SORT_ORDER_NOT_VALID');
  bad({ sort_order: '-1' }, 'SORT_ORDER_NOT_VALID');
  bad({ sort_order: '100000' }, 'SORT_ORDER_NOT_VALID');
  bad({ level: 'PIN_CODE', code: '12345', parent_code: 'V1' }, 'PIN_CODE_NOT_VALID');
  bad({ level: 'DISTRICT', parent_code: '' }, 'PARENT_REQUIRED');
  bad({ level: 'DISTRICT', parent_code: '!!' }, 'PARENT_CODE_NOT_VALID');
  bad({ level: 'PIN_CODE', code: '123456', parent_code: 'a b' }, 'PARENT_CODE_NOT_VALID');
  bad({ level: 'PIN_CODE', code: '123456', parent_code: '12' }, 'PARENT_NOT_FOUND');
  assert.equal(bad({ code: 'x'.repeat(500) }, 'CODE_NOT_VALID').code.length, 40);
});

test('plan: a Hindi name with no Devanagari letter is a warning, not a refusal; a missing sort order is 0', () => {
  const plan = g.planImport([row(2, 'STATE', 'S1', '', 'ACTIVE', { name_hi: 'Only latin' })]);
  assert.equal(plan.creates.length, 1);
  assert.deepEqual(plan.warnings, [{ line: 2, level: 'STATE', code: 'S1', reason: 'HINDI_NAME_HAS_NO_DEVANAGARI' }]);
  assert.equal(plan.creates[0].sortOrder, 0);
  assert.equal(g.hasDevanagari('देवास'), true);
  assert.equal(g.hasDevanagari('Dewas'), false);
});

test('the reject file keeps the original cells, adds the reason and the line, and cannot run a formula', () => {
  const plan = g.planImport([row(2, 'STATE', '=cmd', '')]);
  const header = ['level', 'code', 'parent_code', 'name_en', 'name_hi', 'status', 'sort_order'];
  const text = g.rejectsToCsv(header, plan.rejected);
  assert.equal(
    text,
    "level,code,parent_code,name_en,name_hi,status,sort_order,reject_reason,source_line\r\nSTATE,'=cmd,,en-=cmd,हि-=cmd,ACTIVE,,CODE_NOT_VALID,2\r\n",
  );
  assert.equal(g.rejectsToCsv(header, []), 'level,code,parent_code,name_en,name_hi,status,sort_order,reject_reason,source_line\r\n');
});
