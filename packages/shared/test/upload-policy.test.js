import test from 'node:test';
import assert from 'node:assert/strict';
import { uploadPolicy as u } from '../src/index.js';

test('every purpose in the contract has a rule, a default cap under the ceiling, and only types that have an extension list', () => {
  assert.deepEqual([...u.UPLOAD_PURPOSES].sort(), [
    'AD_BANNER',
    'BRAND_LOGO',
    'CASH_EVIDENCE',
    'IMPORT_FILE',
    'INVOICE',
    'PRODUCT_IMAGE',
    'PROFILE_IMAGE',
    'STOCK_EVIDENCE',
    'TICKET_ATTACHMENT',
  ]);
  for (const p of u.UPLOAD_PURPOSES) {
    const r = u.UPLOAD_PURPOSE_RULES[p];
    assert.ok(r.defaultMaxBytes > 0 && r.defaultMaxBytes <= u.UPLOAD_CEILING_BYTES, p);
    for (const t of r.types) assert.ok(u.TYPE_EXTENSIONS[t]?.length, `${p} ${t}`);
  }
});

test('nothing that can run in a browser or hold a macro is accepted for any purpose (SVG, HTML, GIF, workbooks)', () => {
  const all = new Set(u.UPLOAD_PURPOSES.flatMap((p) => u.UPLOAD_PURPOSE_RULES[p].types));
  for (const bad of ['image/svg+xml', 'text/html', 'image/gif', 'application/javascript', 'application/zip']) assert.ok(!all.has(bad), bad);
  assert.ok(!all.has('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'XLSX stays refused until it has an inspector');
});

test('a file name is cleaned: no path, no control or direction characters, no hidden file, length capped, extension kept', () => {
  assert.deepEqual(u.sanitiseFileName('photo.JPG'), { display: 'photo.jpg', extension: 'jpg' });
  assert.equal(u.sanitiseFileName('../../etc/passwd.png').extension, 'png');
  assert.equal(u.sanitiseFileName('../../etc/passwd.png').display.includes('/'), false);
  assert.equal(u.sanitiseFileName('..\\..\\win.ini.png').display.includes('\\'), false);
  assert.equal(u.sanitiseFileName('.hidden.png').display, 'hidden.png');
  assert.equal(u.sanitiseFileName('a\u0000b‮gpj.exe').display.includes('‮'), false, 'right-to-left override removed');
  assert.equal(u.sanitiseFileName('a\u0000b.png').display, 'ab.png', 'NUL removed');
  assert.equal(u.sanitiseFileName('   '), null);
  assert.equal(u.sanitiseFileName('...'), null);
  assert.deepEqual(
    u.sanitiseFileName('.png'),
    { display: 'png', extension: '' },
    'a bare extension becomes a name with no extension, which an intent then refuses',
  );
  assert.equal(u.sanitiseFileName(42), null);
  const long = u.sanitiseFileName('x'.repeat(300) + '.pdf');
  assert.ok(long.display.length <= 100);
  assert.ok(long.display.endsWith('.pdf'));
  assert.equal(u.sanitiseFileName('report final.pdf').display, 'report final.pdf', 'inner spaces survive');
  assert.equal(u.sanitiseFileName('मुर्गी का फोटो.jpeg').display, 'मुर्गी का फोटो.jpeg', 'Hindi names are kept');
  assert.equal(u.sanitiseFileName('noextension').extension, '');
});

test('an intent is refused with a fixed reason code and never with the submitted text', () => {
  const caps = { PRODUCT_IMAGE: 1000 * 1024 };
  const base = { fileName: 'hen.jpg', contentType: 'image/jpeg', sizeBytes: 5000, purpose: 'PRODUCT_IMAGE' };
  const ok = u.checkIntent(base, caps);
  assert.equal(ok.ok, true);
  assert.equal(ok.maxBytes, 1000 * 1024);
  assert.equal(ok.name, 'hen.jpg');
  const reasons = (over) => u.checkIntent({ ...base, ...over }, caps).reason;
  assert.equal(reasons({ purpose: 'NOPE' }), 'PURPOSE_NOT_SUPPORTED');
  assert.equal(reasons({ purpose: '__proto__' }), 'PURPOSE_NOT_SUPPORTED');
  assert.equal(reasons({ contentType: 'image/svg+xml', fileName: 'x.svg' }), 'TYPE_NOT_ALLOWED');
  assert.equal(reasons({ contentType: 'application/pdf', fileName: 'x.pdf' }), 'TYPE_NOT_ALLOWED', 'a PDF is not a product image');
  assert.equal(reasons({ fileName: 'hen.png' }), 'EXTENSION_MISMATCH');
  assert.equal(reasons({ fileName: 'hen' }), 'EXTENSION_MISMATCH');
  assert.equal(reasons({ fileName: '....' }), 'FILE_NAME_NOT_USABLE');
  assert.equal(reasons({ sizeBytes: 0 }), 'SIZE_NOT_VALID');
  assert.equal(reasons({ sizeBytes: 1.5 }), 'SIZE_NOT_VALID');
  assert.equal(reasons({ sizeBytes: 1000 * 1024 + 1 }), 'FILE_TOO_LARGE');
  assert.equal(u.checkIntent({ ...base, contentType: ' IMAGE/JPEG ' }, caps).ok, true, 'media type compared case-insensitively');
  assert.equal(
    u.checkIntent({ fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10, purpose: 'TICKET_ATTACHMENT' }).ok,
    true,
    'a PDF may be attached to a ticket',
  );
  assert.equal(u.checkIntent({ fileName: 'a.csv', contentType: 'text/csv', sizeBytes: 10, purpose: 'IMPORT_FILE' }).ok, true);
});

test('size caps come from the environment, are whole numbers, and never pass the ceiling', () => {
  assert.deepEqual(u.loadUploadCaps({}).errors, []);
  assert.equal(u.loadUploadCaps({}).caps.PRODUCT_IMAGE, 5 * u.MIB);
  assert.equal(u.loadUploadCaps({ UPLOAD_MAX_BYTES_PRODUCT_IMAGE: '2097152' }).caps.PRODUCT_IMAGE, 2097152);
  const messages = new Set();
  for (const bad of ['0', '1023', String(u.UPLOAD_CEILING_BYTES + 1), '5MB', '-1', '1.5', ' 5', 'secret-looking-value']) {
    const r = u.loadUploadCaps({ UPLOAD_MAX_BYTES_INVOICE: bad });
    assert.equal(r.errors.length, 1, bad);
    messages.add(r.errors[0]);
  }
  assert.equal(messages.size, 1, 'the message is the same whatever was submitted, so the value is never echoed');
});

test('the attempt policy covers exactly the upload routes, the admin intent and the picture read', () => {
  assert.deepEqual(Object.keys(u.UPLOAD_ATTEMPT_POLICY).sort(), [
    'get_assets_id_content',
    'post_admin_assets_upload_intents',
    'post_assets_id_complete',
    'post_assets_upload_intents',
    'put_assets_id_content',
  ]);
  for (const r of Object.values(u.UPLOAD_ATTEMPT_POLICY)) assert.equal(r.limits[0].key, 'user');
});
