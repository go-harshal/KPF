import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { buildXlsx } from '../src/reports/xlsx.js';

const open = (buf) => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(buf))).map(([k, v]) => [k, strFromU8(v)]));

test('a workbook is a zip with the parts Excel needs, and text is escaped and never a formula', () => {
  const files = open(
    buildXlsx(
      [
        { name: 'Sales', widths: [20], rows: [[{ v: 'A & B <c> "d"', bold: true }], ['=SUM(A1)', 12.5], ['tab\u0001gone']] },
        { name: 'Two', rows: [['x']] },
      ],
      {
        title: 'T',
        header: 'KPF & Co',
        footer: 'Page',
      },
    ),
  );
  for (const part of [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml',
    'xl/worksheets/sheet2.xml',
  ])
    assert.ok(files[part], part);
  const sheet = files['xl/worksheets/sheet1.xml'];
  assert.match(sheet, /A &amp; B &lt;c&gt; &quot;d&quot;/);
  assert.match(sheet, /t="inlineStr"><is><t xml:space="preserve">=SUM\(A1\)<\/t>/, 'a leading = is plain text');
  assert.match(sheet, /<c r="B2"><v>12.5<\/v><\/c>/);
  assert.equal(sheet.includes('\u0001'), false, 'control characters are removed');
  assert.match(sheet, /<oddHeader>&amp;CKPF &amp;&amp; Co<\/oddHeader>/);
  assert.match(files['xl/workbook.xml'], /<sheet name="Sales" sheetId="1"/);
  assert.equal(files['xl/worksheets/sheet1.xml'].includes('<f>'), false, 'no formulas are ever written');
});

test('between 1 and 10 sheets', () => {
  assert.throws(() => buildXlsx([]), RangeError);
  assert.throws(() => buildXlsx(Array.from({ length: 11 }, (_, i) => ({ name: `s${i}`, rows: [] }))), RangeError);
});
