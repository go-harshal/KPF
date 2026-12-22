/* eslint-env node */
// Builds the signed Android app bundle (for Google Play) and APK (to hand out directly) from release.env or the environment.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { REQUIRED, parseEnvFile, problems } = require('./release-settings.js');

const root = path.join(__dirname, '..');
const envFile = path.join(root, 'release.env');
const fromFile = fs.existsSync(envFile) ? parseEnvFile(fs.readFileSync(envFile, 'utf8')) : {};
const env = { ...process.env };
for (const key of REQUIRED) if (!env[key] && fromFile[key]) env[key] = fromFile[key];

const bad = problems(env, f => fs.existsSync(path.resolve(root, f)));
if (bad.length) {
  console.error(`Cannot build the release:\n- ${bad.join('\n- ')}`);
  process.exit(2);
}
env.KPF_UPLOAD_STORE_FILE = path.resolve(root, env.KPF_UPLOAD_STORE_FILE);

const config = path.join(root, 'src', 'release-config.json');
const before = fs.readFileSync(config, 'utf8');
let status = 1;
try {
  fs.writeFileSync(config, `${JSON.stringify({ apiBaseUrl: env.KPF_API_BASE_URL, appVersion: env.KPF_APP_VERSION }, null, 2)}\n`);
  const windows = process.platform === 'win32';
  status = spawnSync(windows ? 'gradlew.bat' : './gradlew', ['bundleRelease', 'assembleRelease'], {
    cwd: path.join(root, 'android'),
    env,
    stdio: 'inherit',
    shell: windows,
  }).status;
} finally {
  fs.writeFileSync(config, before);
}
if (status === 0) {
  console.log('\nGoogle Play: android/app/build/outputs/bundle/release/app-release.aab');
  console.log('Direct install: android/app/build/outputs/apk/release/app-release.apk');
}
process.exit(status ?? 1);
