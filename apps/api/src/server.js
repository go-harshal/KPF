import { loadEnv } from './config/env.js';
import { createApp } from './app.js';
import { startApi } from './compose.js';

const env = loadEnv();
const log = (level, o) => process.stderr.write(JSON.stringify({ level, time: new Date().toISOString(), ...o }) + '\n');

// With a database configured the full API is served. Without one, only the health route is (useful for a first smoke test);
// every other route then answers 404, never a fake success.
let app;
let close = async () => {};
if (env.mongodbUri) ({ app, close } = await startApi({ env, log }));
else {
  log('warn', { message: 'MONGODB_URI is not set: serving /api/v1/health only' });
  app = createApp({ log, trustProxyHops: env.trustProxyHops });
}
const server = app.listen(env.port, () => log('info', { message: 'listening', port: env.port }));
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, () =>
    server.close(async () => {
      await close();
      process.exit(0);
    }),
  );
