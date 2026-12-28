import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceRules as r } from '../src/index.js';

const profile = {
  enabled: true,
  legalName: 'Test (not real)',
  address: 'A\nB',
  stateName: 'Madhya Pradesh',
  stateCode: '23',
  numberPrefix: 'kpf',
  gstin: '23abcde1234f1z5',
};

test('company details are cleaned, and invoices cannot be switched on while any required one is missing', () => {
  const ok = r.cleanInvoiceProfile(profile);
  assert.equal(ok.numberPrefix, 'KPF');
  assert.equal(ok.gstin, '23ABCDE1234F1Z5');
  assert.equal(ok.address, 'A\nB');
  assert.throws(
    () => r.cleanInvoiceProfile({ ...profile, address: '' }),
    (e) => e === 'DETAILS_MISSING',
  );
  assert.equal(r.cleanInvoiceProfile({ enabled: false }).enabled, false);
  for (const [value, why] of [
    [{ ...profile, gstin: '27ABCDE1234F1Z5' }, 'GSTIN_STATE_MISMATCH'],
    [{ ...profile, gstin: 'ABC' }, 'GSTIN_NOT_VALID'],
    [{ ...profile, stateCode: '00' }, 'STATE_CODE_NOT_VALID'],
    [{ ...profile, numberPrefix: 'KPFA' }, 'PREFIX_NOT_VALID'],
    [{ ...profile, legalName: 'a\u0007b' }, 'TEXT_NOT_VALID'],
    [{ ...profile, extra: 1 }, 'FIELDS_NOT_ALLOWED'],
  ])
    assert.throws(
      () => r.cleanInvoiceProfile(value),
      (e) => e === why,
      why,
    );
});

test('the financial year turns on 1 April, Indian time, and the number stays within 16 characters', () => {
  assert.equal(r.financialYear(new Date('2027-03-31T18:29:59Z')), '26-27');
  assert.equal(r.financialYear(new Date('2027-03-31T18:30:00Z')), '27-28');
  assert.equal(r.invoiceNumberOf('KPF', '26-27', 999999).length, 16);
  assert.throws(() => r.invoiceNumberOf('KPF', '26-27', 1000000), RangeError);
});

test('tax is split out of the inclusive price and the parts add up; odd paise go to SGST', () => {
  const lines = r.invoiceLines([
    {
      productName: { en: 'x' },
      quantity: '1',
      unitCode: 'KG',
      unitPricePaise: 1001,
      lineTotalPaise: 1001,
      discountPaise: 0,
      gstIncludedPaise: 49,
      gstRateBps: 500,
      taxCode: '0207',
    },
  ]);
  assert.deepEqual([lines[0].cgstPaise, lines[0].sgstPaise, lines[0].taxablePaise], [24, 25, 952]);
  assert.equal(r.invoiceTotals(lines).totalPaise, 1001);
});

test('what the document is called, and what stops it', () => {
  const on = r.cleanInvoiceProfile(profile);
  const taxed = { gstRateBps: 500, hsn: '0207' };
  const exempt = { gstRateBps: 0, hsn: '0407' };
  assert.deepEqual(r.invoiceReadiness(on, [taxed, exempt]), { problems: [], kind: 'TAX_INVOICE' });
  assert.equal(r.invoiceReadiness(on, [exempt]).kind, 'BILL_OF_SUPPLY');
  assert.deepEqual(r.invoiceReadiness(on, [{ ...taxed, hsn: null }]).problems, ['HSN_MISSING']);
  assert.deepEqual(r.invoiceReadiness({ ...on, gstin: '' }, [taxed]).problems, ['GSTIN_MISSING']);
  assert.equal(r.invoiceReadiness({ ...on, gstin: '' }, [{ gstRateBps: 0, hsn: null }]).kind, 'INVOICE');
  assert.deepEqual(r.invoiceReadiness(null, [taxed]).problems, ['COMPANY_DETAILS_MISSING']);
});

test('P1-796 the buyer State is printed, with a code only for the supplier own State', () => {
  const supplier = { stateName: 'Madhya Pradesh', stateCode: '23', hi: { stateName: 'मध्य प्रदेश' } };
  assert.deepEqual(r.recipientState('  madhya  pradesh ', supplier), { stateName: 'madhya  pradesh', stateCode: '23' });
  assert.deepEqual(r.recipientState('मध्य प्रदेश', supplier), { stateName: 'मध्य प्रदेश', stateCode: '23' });
  assert.deepEqual(r.recipientState('Gujarat', supplier), { stateName: 'Gujarat' });
  assert.deepEqual(r.recipientState(undefined, supplier), {});
});

test('P1-799 credit notes spread a refund over the invoice lines and add up to it to the paisa', () => {
  const line = (total, rate) => {
    const tax = Math.round((total * rate) / (10000 + rate));
    return {
      name: { en: 'x' },
      hsn: '1',
      gstRateBps: rate,
      totalPaise: total,
      cgstPaise: Math.floor(tax / 2),
      sgstPaise: tax - Math.floor(tax / 2),
    };
  };
  const invoice = { lines: [line(10001, 500), line(333, 0), line(79999, 1800)] };
  const all = 10001 + 333 + 79999;
  const notes = [];
  for (const amount of [100, 1, 33333, 7]) notes.push({ lines: r.creditNoteLines(invoice, notes, amount) });
  notes.push({ lines: r.creditNoteLines(invoice, notes, all - 33441) });
  notes.forEach((n, i) => {
    assert.equal(
      n.lines.reduce((t, l) => t + l.totalPaise, 0),
      [100, 1, 33333, 7, all - 33441][i],
    );
    for (const l of n.lines) {
      assert.ok(l.totalPaise >= 0 && l.taxablePaise >= 0 && l.cgstPaise >= 0 && l.sgstPaise >= 0);
      assert.equal(l.taxablePaise + l.cgstPaise + l.sgstPaise, l.totalPaise);
    }
  });
  invoice.lines.forEach((l, i) => {
    for (const key of ['totalPaise', 'cgstPaise', 'sgstPaise'])
      assert.equal(
        notes.reduce((t, n) => t + n.lines[i][key], 0),
        l[key],
        `${key} of line ${i}`,
      );
  });
  assert.throws(
    () => r.creditNoteLines(invoice, notes, 1),
    (e) => e === 'AMOUNT_NOT_COVERED',
  );
  assert.throws(
    () => r.creditNoteLines(invoice, [], all + 1),
    (e) => e === 'AMOUNT_NOT_COVERED',
  );
  // large amounts stay exact
  const big = { lines: [line(900_000_000_00, 1800), line(1, 0)] };
  assert.equal(
    r.creditNoteLines(big, [], 899_999_999_99).reduce((t, l) => t + l.totalPaise, 0),
    899_999_999_99,
  );
  assert.equal(r.creditNoteNumberOf('KPF', '26-27', 1), 'KPF/26-27/C00001');
  assert.throws(() => r.creditNoteNumberOf('KPF', '26-27', 100000), RangeError);
});
