// Reads the plain-text messages this application sends, for tests only: From, To, Bcc, Subject and the body, with encoded
// subjects (RFC 2047) and quoted-printable or base64 bodies decoded. It is not a general mail parser.
const bytes = (binary) => Buffer.from(binary, 'latin1').toString('utf8');
const quotedPrintable = (s) =>
  bytes(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_all, hex) => String.fromCharCode(parseInt(hex, 16))));
const base64 = (s) => Buffer.from(s, 'base64').toString('utf8');
const words = (value) =>
  value
    .replace(/(\?=)\s+(?==\?)/g, '$1') // neighbouring encoded words join with nothing between them
    .replace(/=\?utf-8\?([bq])\?(.*?)\?=/gi, (_all, kind, data) =>
      kind.toLowerCase() === 'b' ? base64(data) : quotedPrintable(data.replace(/_/g, ' ')),
    );

export function readMail(raw) {
  const at = raw.indexOf('\r\n\r\n');
  const unfolded = raw.slice(0, at).replace(/\r\n(?=[ \t])/g, '');
  const headers = unfolded
    .split('\r\n')
    .map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]);
  const all = (name) => headers.filter(([n]) => n === name).map(([, v]) => v);
  const addresses = (name) =>
    all(name)
      .join(',')
      .split(',')
      .filter(Boolean)
      .map((a) => a.match(/<([^>]*)>/)?.[1] ?? a.trim());
  const encoding = (all('content-transfer-encoding')[0] ?? '7bit').toLowerCase();
  const body = raw.slice(at + 4);
  const text = encoding === 'quoted-printable' ? quotedPrintable(body) : encoding === 'base64' ? base64(body) : body;
  return {
    from: addresses('from'),
    to: addresses('to'),
    bcc: addresses('bcc'),
    subjects: all('subject').map(words),
    text: text.replace(/\r\n/g, '\n'),
  };
}
