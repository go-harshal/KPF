import { loadEnv } from './config/env.js';
import { createApp } from './app.js';

const env = loadEnv();
const log = (level, o) => process.stderr.write(JSON.stringify({ level, time: new Date().toISOString(), ...o }) + '\n');
const server = createApp({ log }).listen(env.port, () => log('info', { message: 'listening', port: env.port }));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
