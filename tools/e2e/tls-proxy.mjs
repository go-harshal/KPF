// An HTTPS front for the website during the browser journey: Safari's engine keeps the portal's "Secure" cookies only over https,
// also on localhost. Test tool only, with a certificate made for the run.
//   node tools/e2e/tls-proxy.mjs <key.pem> <cert.pem> <listen port> <website port>
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';

const [keyFile, certFile, listen, target] = process.argv.slice(2);

createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (incoming, outgoing) => {
  const options = { host: 'localhost', port: Number(target), method: incoming.method, path: incoming.url, headers: incoming.headers };
  const upstream = request(options, (answer) => {
    outgoing.writeHead(answer.statusCode, answer.headers);
    answer.pipe(outgoing);
  });
  upstream.on('error', () => {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  });
  incoming.pipe(upstream);
}).listen(Number(listen), 'localhost');
