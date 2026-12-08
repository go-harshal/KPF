// SMTP email transport. Works with any provider or relay that speaks SMTP, so the hosting choice stays open (owner 2026-12-08
// 19:08 IST: the server is "not necessarily AWS"; the real host, user and sending domain come at deployment time).
//
// Safety rules kept here, not left to the caller:
//  - certificate checks are never turned off (there is no option for it);
//  - TLS 1.2 or newer whenever TLS is used; "implicit" = TLS from the first byte (port 465 style), "starttls" = upgrade and
//    refuse to send in clear if the server does not offer it, "none" = plain text, for a local test server only (loadEnv refuses
//    it in staging and production);
//  - nothing is read from disk or fetched from a URL on behalf of a message;
//  - an error is reduced to a short code before it leaves this module, so the address, the text and the server's reply are
//    never written to a log or stored on the outbox row.
import nodemailer from 'nodemailer';
import { SMTP_TLS_MODES } from './smtp-modes.js';

export function smtpOptions({ host, port, tls, user, password }) {
  if (!SMTP_TLS_MODES.includes(tls)) throw new Error('SMTP_TLS must be implicit, starttls or none');
  const options = {
    host,
    port,
    secure: tls === 'implicit',
    requireTLS: tls === 'starttls',
    ignoreTLS: tls === 'none',
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    tls: { minVersion: 'TLSv1.2' },
  };
  if (user) options.auth = { user, pass: password };
  return options;
}

export function createSmtpTransport({ host, port, tls, user = '', password = '', from, createTransport = nodemailer.createTransport }) {
  const client = createTransport(smtpOptions({ host, port, tls, user, password }));
  const safe = (err) => {
    const e = new Error('SMTP send failed');
    e.code = String(err?.code ?? err?.name ?? 'SMTP_FAILED').slice(0, 40);
    return e;
  };
  return {
    name: 'smtp',
    async send({ to, subject, text }) {
      try {
        await client.sendMail({ from, to, subject, text });
      } catch (err) {
        throw safe(err);
      }
    },
    // True when the server answers and accepts our login. Never throws; returns the short code on failure.
    async verify() {
      try {
        await client.verify();
        return { ok: true };
      } catch (err) {
        return { ok: false, code: safe(err).code };
      }
    },
    close() {
      client.close?.();
    },
  };
}
