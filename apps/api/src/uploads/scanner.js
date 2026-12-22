// Malware scanning (Blueprint 10.4 step 4; PRD 20.3 says "where available"). Two modes, chosen in the environment and never silently:
//   none   no scanner. Every file is recorded as NOT_SCANNED. Allowed in development and test; in staging and production the
//          operator must name it on purpose (UPLOAD_SCANNER=none), so the gap is a decision and not an accident.
//   clamd  a ClamAV daemon reached over TCP with the INSTREAM command. The scan result is CLEAN or INFECTED; if the daemon cannot
//          be reached or answers anything unexpected the upload is NOT published (fails closed) and complete answers 503 so the
//          caller can try again later.
// The daemon's own size limit (StreamMaxLength, at least 25 MB by default) is not below the platform ceiling for uploads; a larger
// file would be answered with an error and treated as "unavailable". scripts/check-scanner.js checks a running daemon.
import net from 'node:net';

export class ScannerUnavailableError extends Error {
  constructor(code = 'SCANNER_UNAVAILABLE') {
    super(code);
    this.name = 'ScannerUnavailableError';
    this.code = code;
  }
}

const CHUNK = 64 * 1024;

export function createScanner({ mode = 'none', host = '127.0.0.1', port = 3310, timeoutMs = 30000 } = {}) {
  if (mode === 'none') {
    return { mode, scan: async () => ({ result: 'NOT_SCANNED' }) };
  }
  if (mode !== 'clamd') throw new Error('scanner mode must be none or clamd');
  return {
    mode,
    scan: (buffer) =>
      new Promise((resolve, reject) => {
        const socket = net.connect({ host, port });
        let answer = '';
        let settled = false;
        const done = (fn, value) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          fn(value);
        };
        socket.setTimeout(timeoutMs, () => done(reject, new ScannerUnavailableError('SCANNER_TIMEOUT')));
        socket.on('error', () => done(reject, new ScannerUnavailableError()));
        socket.on('data', (d) => {
          answer += d.toString('latin1');
          if (answer.length > 1024) done(reject, new ScannerUnavailableError('SCANNER_BAD_ANSWER'));
        });
        socket.on('close', () => {
          // "stream: OK", "stream: <name> FOUND" or "... ERROR", each ended by a NUL because the command started with "z".
          const line = answer.replace(/\0+$/, '').trim();
          if (/^stream: OK$/.test(line)) return done(resolve, { result: 'CLEAN' });
          const found = /^stream: (.{1,200}) FOUND$/.exec(line);
          if (found) return done(resolve, { result: 'INFECTED', signature: found[1].slice(0, 100) });
          return done(reject, new ScannerUnavailableError('SCANNER_BAD_ANSWER'));
        });
        socket.on('connect', () => {
          socket.write('zINSTREAM\0');
          for (let i = 0; i < buffer.length; i += CHUNK) {
            const part = buffer.subarray(i, i + CHUNK);
            const len = Buffer.alloc(4);
            len.writeUInt32BE(part.length);
            socket.write(len);
            socket.write(part);
          }
          socket.write(Buffer.alloc(4)); // zero length ends the stream
        });
      }),
  };
}
