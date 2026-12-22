// The reject file of an import (D-0299). Synthetic rows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rejectFile } from '../lib/reject-file.js';

const why = (er) => er.code;

test('keeps only the refused rows, as written, with their line and reasons', () => {
  const csv = 'sku,quantity\r\nA-1,5\r\n"B,2",x\r\n\r\n"C\nsplit",y\r\nD-4,7\r\n';
  const out = rejectFile(
    csv,
    [
      { line: 3, code: 'NOT_A_NUMBER' },
      { line: 5, code: 'UNKNOWN' },
      { line: 5, code: 'ALSO' },
    ],
    why,
  );
  assert.equal(out, '\ufeffsku,quantity,line,problem\r\n"B,2",x,3,NOT_A_NUMBER\r\n"C\nsplit",y,5,UNKNOWN; ALSO\r\n');
});

test('a cell that a spreadsheet would run is written as text', () => {
  const out = rejectFile('name,note\n=1+1,@x\n', [{ line: 2, code: 'NO' }], why);
  assert.ok(out.includes("'=1+1,'@x,2,NO"));
});

test('there is no reject file when no row can be picked out', () => {
  assert.equal(rejectFile('a\n1\n', [{ line: 0, code: 'FILE_EMPTY' }], why), null);
  assert.equal(rejectFile('a\n1\n', [{ line: 9, code: 'X' }], why), null);
  assert.equal(rejectFile('a\n"1\n', [{ line: 2, code: 'X' }], why), null);
});
