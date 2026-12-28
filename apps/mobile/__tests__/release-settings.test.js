const fs = require('fs');
const path = require('path');
const { REQUIRED, parseEnvFile, problems } = require('../scripts/release-settings.js');

const good = {
  KPF_API_BASE_URL: 'https://shop.example.in/api/v1',
  KPF_APP_VERSION: '1.0.0',
  KPF_VERSION_CODE: '1',
  KPF_UPLOAD_STORE_FILE: '/keys/upload.jks',
  KPF_UPLOAD_STORE_PASSWORD: 'p1',
  KPF_UPLOAD_KEY_ALIAS: 'upload',
  KPF_UPLOAD_KEY_PASSWORD: 'p2',
};

test('P1-571 a release is refused while a setting is missing or wrong, and no value is repeated back', () => {
  expect(problems(good, () => true)).toEqual([]);
  const template = parseEnvFile(fs.readFileSync(path.join(__dirname, '..', 'release.env.example'), 'utf8'));
  expect(Object.keys(template).sort()).toEqual([...REQUIRED].sort());
  // The template names the owner's server; the upload key and its two passwords are still to be filled in.
  expect(template.KPF_API_BASE_URL).toBe('https://kunalpoultryfarms.in/api/v1');
  expect(problems(template, () => true)).toHaveLength(3);
  const bad = problems(
    { ...good, KPF_API_BASE_URL: 'http://secret-host/api/v1', KPF_VERSION_CODE: '0', KPF_APP_VERSION: 'v1' },
    () => false,
  );
  expect(bad).toHaveLength(4);
  expect(bad.join(' ')).not.toContain('secret-host');
});

test('P1-572 the committed build settings name no server', () => {
  expect(require('../src/release-config.json').apiBaseUrl).toBeNull();
});

test('P1-811 a release always rebuilds the bundle that carries the server address and version', () => {
  const { GRADLE_TASKS } = require('../scripts/release-settings.js');
  const at = GRADLE_TASKS.indexOf(':app:createBundleReleaseJsAndAssets');
  expect(GRADLE_TASKS[at + 1]).toBe('--rerun');
  expect(GRADLE_TASKS).toEqual(
    expect.arrayContaining(['bundleRelease', 'assembleRelease']),
  );
});
