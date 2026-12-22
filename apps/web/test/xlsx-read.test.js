import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { messages } from '../lib/i18n.js';
import { asCsvFile } from '../lib/import-rules.js';
import { XLSX_MAX_PART_BYTES, xlsxToCsv } from '../lib/xlsx-read.js';

// A workbook laid out the way Excel saves one: shared strings, styles for dates, cells left out when empty.
function workbook({ sheet, strings = '', styles = '', props = '', extra = {} }) {
  const parts = {
    'xl/workbook.xml': `<?xml version="1.0"?><workbook xmlns:r="r">${props}<sheets><sheet name="Prices" sheetId="1" r:id="rId7"/><sheet name="Notes" sheetId="2" r:id="rId8"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId8" Target="worksheets/sheet1.xml"/><Relationship Id="rId7" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>wrong sheet</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst>${strings}</sst>`,
    'xl/styles.xml': `<styleSheet>${styles}</styleSheet>`,
    ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, text]) => [name, strToU8(text)])));
}
const code = (bytes) => {
  try {
    xlsxToCsv(bytes);
    return 'ok';
  } catch (err) {
    return err.code;
  }
};

test('the first sheet becomes CSV: texts, numbers, dates, gaps and quoting; row numbers are kept', () => {
  const bytes = workbook({
    strings:
      '<si><t>sku</t></si><si><t>price</t></si><si><t>from</t></si><si><r><t xml:space="preserve">EGG, </t></r><r><t>"A" &amp; B</t></r><rPh><t>x</t></rPh></si>',
    styles:
      '<numFmts><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yy"/><numFmt numFmtId="165" formatCode="[Red]0.00&quot;days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>',
    sheet: [
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>',
      '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="3"><v>180.00000000000003</v></c><c r="C2" s="1"><v>46388</v></c></row>',
      '<row r="3"><c r="B3" s="1"/></row>',
      '<row r="4"><c r="C4" s="2"><v>46388.75</v></c></row>',
      '<row r="5"><c r="A5" t="str"><f>A2</f><v>made by formula</v></c><c r="B5" t="b"><v>1</v></c></row>',
    ].join(''),
  });
  assert.equal(
    xlsxToCsv(bytes),
    ['sku,price,from', '"EGG, ""A"" & B",180,2027-01-01', '', ',,2027-01-01', 'made by formula,TRUE,', ''].join('\r\n'),
  );
});

test('the older 1904 date system, namespace prefixes and inline text are read', () => {
  const bytes = workbook({
    props: '<workbookPr date1904="1"/>',
    styles: '<x:cellXfs><x:xf numFmtId="14"/></x:cellXfs>',
    sheet: '<x:row r="1"><x:c r="A1" s="0"><x:v>44926</x:v></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>अंडा</x:t></x:is></x:c></x:row>',
  });
  assert.equal(xlsxToCsv(bytes), '2027-01-01,अंडा\r\n');
});

test('what is not a usable workbook is refused with a reason', () => {
  assert.equal(code(strToU8('sku,quantity\n')), 'NOT_XLSX');
  assert.equal(code(zipSync({ 'a.txt': strToU8('x') })), 'NOT_XLSX');
  assert.equal(code(workbook({ sheet: '' })), 'EMPTY');
  assert.equal(code(workbook({ sheet: '<row r="6000"><c r="A6000"><v>1</v></c></row>' })), 'TOO_MANY_ROWS');
  assert.equal(code(workbook({ sheet: '<row r="1"><c r="ZZ1"><v>1</v></c></row>' })), 'TOO_MANY_COLUMNS');
  const huge = ' '.repeat(XLSX_MAX_PART_BYTES + 1);
  assert.equal(code(workbook({ sheet: '', extra: { 'xl/sharedStrings.xml': huge } })), 'TOO_LARGE');
});

test('the import page takes a .csv as it is and turns an .xlsx into a .csv, with a message for each refusal', async () => {
  const csv = { name: 'stock.csv', size: 10 };
  assert.deepEqual(await asCsvFile(csv), { ok: true, file: csv });
  assert.equal((await asCsvFile({ name: 'stock.xls', size: 10 })).key, 'im_msg_ext');
  const bytes = workbook({
    sheet: '<row r="1"><c r="A1" t="inlineStr"><is><t>sku</t></is></c></row><row r="2"><c r="A2"><v>7</v></c></row>',
  });
  const good = await asCsvFile(new File([bytes], 'Stock.XLSX'));
  assert.equal(good.file.name, 'Stock.csv');
  assert.equal(await good.file.text(), 'sku\r\n7\r\n');
  assert.equal((await asCsvFile(new File(['not a zip'], 'a.xlsx'))).key, 'im_msg_xlsx_NOT_XLSX');
  for (const key of ['NOT_XLSX', 'TOO_LARGE', 'TOO_MANY_ROWS', 'TOO_MANY_COLUMNS', 'EMPTY'])
    for (const lang of ['en', 'hi']) assert.ok(messages[lang][`im_msg_xlsx_${key}`], `${lang} ${key}`);
});
