// SMTP transport tests. A small SMTP server runs inside this process on a free local port, so nothing leaves the machine.
// Dummy names and passwords only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { text } from 'node:stream/consumers';
import smtpServer from 'smtp-server';
import { createSmtpTransport, smtpOptions } from '../src/email/smtp-transport.js';
import { readMail } from '../../../tools/e2e/read-mail.mjs';

const { SMTPServer } = smtpServer;

function startServer({ password = 'right-pass', offerStarttls = false } = {}) {
  const received = [];
  const logins = [];
  const server = new SMTPServer({
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: offerStarttls ? [] : ['STARTTLS'],
    logger: false,
    onAuth(auth, _session, cb) {
      logins.push({ user: auth.username });
      if (auth.password !== password) return cb(new Error('Invalid login'));
      return cb(null, { user: auth.username });
    },
    onData(stream, _session, cb) {
      text(stream).then((raw) => {
        received.push(readMail(raw));
        cb();
      }, cb);
    },
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: server.server.address().port, received, logins, stop: () => new Promise((r) => server.close(r)) }),
    );
  });
}

test('smtp options: each TLS mode maps to the right switches, certificates are always checked, nothing is read from disk or the network', () => {
  const base = { host: 'smtp.dummy-host.net', port: 587, user: '', password: '' };
  const implicit = smtpOptions({ ...base, tls: 'implicit', port: 465 });
  assert.equal(implicit.secure, true);
  assert.equal(implicit.requireTLS, false);
  assert.equal(implicit.ignoreTLS, false);
  const starttls = smtpOptions({ ...base, tls: 'starttls' });
  assert.equal(starttls.secure, false);
  assert.equal(starttls.requireTLS, true, 'never send in clear when the server does not offer TLS');
  assert.equal(starttls.ignoreTLS, false);
  const none = smtpOptions({ ...base, tls: 'none' });
  assert.equal(none.ignoreTLS, true);
  for (const o of [implicit, starttls, none]) {
    assert.equal(o.tls.minVersion, 'TLSv1.2');
    assert.ok(!('rejectUnauthorized' in o.tls), 'certificate checking is left at its safe default');
    assert.equal(o.disableFileAccess, true);
    assert.equal(o.disableUrlAccess, true);
    assert.ok(o.connectionTimeout > 0 && o.socketTimeout > 0, 'a hung server cannot block the worker for ever');
    assert.equal(o.auth, undefined, 'no login when no user is configured');
  }
  assert.deepEqual(smtpOptions({ ...base, tls: 'starttls', user: 'u', password: 'p' }).auth, { user: 'u', pass: 'p' });
  assert.throws(() => smtpOptions({ ...base, tls: 'anything' }), /SMTP_TLS/);
});

test('smtp: a message reaches the server with the right sender, recipient, subject and text, and the login is used', async () => {
  const srv = await startServer();
  const t = createSmtpTransport({
    host: '127.0.0.1',
    port: srv.port,
    tls: 'none',
    user: 'mailer',
    password: 'right-pass',
    from: 'no-reply@dummy-host.net',
  });
  try {
    assert.deepEqual(await t.verify(), { ok: true });
    await t.send({ to: 'buyer@dummy-mail.net', subject: 'Test subject', text: 'Line one\nLine two' });
    assert.equal(srv.received.length, 1);
    const mail = srv.received[0];
    assert.deepEqual(mail.from, ['no-reply@dummy-host.net']);
    assert.deepEqual(mail.to, ['buyer@dummy-mail.net']);
    assert.deepEqual(mail.subjects, ['Test subject']);
    assert.equal(mail.text.trim(), 'Line one\nLine two');
    assert.ok(srv.logins.some((l) => l.user === 'mailer'));
  } finally {
    t.close();
    await srv.stop();
  }
});

test('smtp: Hindi text and a long link arrive unchanged', async () => {
  const srv = await startServer();
  const t = createSmtpTransport({ host: '127.0.0.1', port: srv.port, tls: 'none', from: 'no-reply@dummy-host.net' });
  const link = `https://portal.dummy-host.net/activate?token=${'a1B2'.repeat(30)}`;
  try {
    for (const body of [`नमस्ते\n${link}`, `Open this link:\n${link}`, 'केवल हिन्दी में लिखा हुआ संदेश। '.repeat(8).trim()]) {
      await t.send({ to: 'buyer@dummy-mail.net', subject: 'खाता चालू करने के लिए अपना ईमेल पक्का करें', text: body });
      const mail = srv.received.at(-1);
      assert.equal(mail.text.trim(), body);
      assert.deepEqual(mail.subjects, ['खाता चालू करने के लिए अपना ईमेल पक्का करें']);
    }
  } finally {
    t.close();
    await srv.stop();
  }
});

test('smtp: a header-injection attempt in the subject does not create a second header or a second recipient', async () => {
  const srv = await startServer();
  const t = createSmtpTransport({ host: '127.0.0.1', port: srv.port, tls: 'none', from: 'no-reply@dummy-host.net' });
  try {
    await t.send({ to: 'buyer@dummy-mail.net', subject: 'Hello\r\nBcc: attacker@dummy-mail.net', text: 'body' });
    const mail = srv.received[0];
    assert.deepEqual(mail.bcc, []);
    assert.deepEqual(mail.to, ['buyer@dummy-mail.net']);
    assert.equal(mail.subjects.length, 1);
  } finally {
    t.close();
    await srv.stop();
  }
});

test('smtp: a wrong password fails with a short code and the error never carries the password, the address or the text', async () => {
  const srv = await startServer();
  const t = createSmtpTransport({
    host: '127.0.0.1',
    port: srv.port,
    tls: 'none',
    user: 'mailer',
    password: 'wrong-pass-123',
    from: 'no-reply@dummy-host.net',
  });
  try {
    await assert.rejects(t.send({ to: 'secret-buyer@dummy-mail.net', subject: 's', text: 'secret body text' }), (e) => {
      assert.match(e.code, /^[A-Z_]{3,40}$/);
      const dump = JSON.stringify({ m: e.message, c: e.code, s: String(e.stack).split('\n')[0] });
      for (const forbidden of ['wrong-pass-123', 'secret-buyer', 'secret body text', 'mailer'])
        assert.ok(!dump.includes(forbidden), forbidden);
      return true;
    });
    assert.equal(srv.received.length, 0);
    const check = await t.verify();
    assert.equal(check.ok, false);
    assert.match(check.code, /^[A-Z_]{3,40}$/);
  } finally {
    t.close();
    await srv.stop();
  }
});

test('smtp: starttls mode refuses to send in clear when the server does not offer TLS', async () => {
  const srv = await startServer({ offerStarttls: false });
  const t = createSmtpTransport({ host: '127.0.0.1', port: srv.port, tls: 'starttls', from: 'no-reply@dummy-host.net' });
  try {
    await assert.rejects(t.send({ to: 'buyer@dummy-mail.net', subject: 's', text: 'must not travel in clear' }));
    assert.equal(srv.received.length, 0, 'nothing was delivered without TLS');
  } finally {
    t.close();
    await srv.stop();
  }
});

test('smtp: an unreachable server fails fast with a short code', async () => {
  const srv = await startServer();
  const { port } = srv;
  await srv.stop(); // the port is now closed
  const t = createSmtpTransport({ host: '127.0.0.1', port, tls: 'none', from: 'no-reply@dummy-host.net' });
  try {
    await assert.rejects(
      t.send({ to: 'buyer@dummy-mail.net', subject: 's', text: 'x' }),
      (e) => /^[A-Z_]{3,40}$/.test(e.code) && e.message === 'SMTP send failed',
    );
    assert.equal((await t.verify()).ok, false);
  } finally {
    t.close();
  }
});
