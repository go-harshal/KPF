// A throwaway mail server for end-to-end runs: keeps every message in memory and shows them on a local web address. Test use only.
import http from 'node:http';
import { text } from 'node:stream/consumers';
import { SMTPServer } from 'smtp-server';
import { readMail } from './read-mail.mjs';

const mail = [];
new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS', 'AUTH'],
  onData(stream, _session, done) {
    text(stream).then((raw) => {
      const m = readMail(raw);
      mail.push({ to: m.to.join(', '), subject: m.subjects[0] ?? '', text: m.text });
      done();
    }, done);
  },
}).listen(Number(process.env.SMTP_PORT ?? 2525), '127.0.0.1');
http.createServer((_req, res) => res.end(JSON.stringify(mail))).listen(Number(process.env.MAIL_HTTP_PORT ?? 8025), '127.0.0.1');
