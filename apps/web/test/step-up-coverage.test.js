// An action the API treats as sensitive is refused with STEP_UP_REQUIRED once the last authenticator check is too old. A screen that
// sends such an action must therefore be able to ask for the code and send it again. This reads the screens' source and fails when one
// calls a step-up operation without the hook that does that. (Six business-setting panels once did exactly this.)
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { authz } from '@kpf/shared';

const root = new URL('..', import.meta.url);
const sources = ['components', 'app', 'lib'].flatMap((dir) =>
  readdirSync(new URL(`${dir}/`, root), { recursive: true })
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({ file: `${dir}/${name}`, text: readFileSync(new URL(`${dir}/${name}`, root), 'utf8') })),
);
const guarded = Object.values(authz.OPERATIONS)
  .filter((op) => op.stepUp)
  .map((op) => ({ ...op, pattern: new RegExp(`^${op.p.replace(/\{[^}]+\}/g, '[^/]+')}$`) }));
// a settings key or an id written into the path, as the source writes it
const asPath = (literal) => literal.replace(/\$\{[^}]*\}/g, 'x').replace(/\?.*$/, '');

test('every screen that sends a step-up operation can ask for the authenticator code', () => {
  const missing = [];
  let found = 0;
  for (const { file, text } of sources) {
    const constants = Object.fromEntries([...text.matchAll(/const (\w+) = '(\/admin\/[^']*)';/g)].map((m) => [m[1], m[2]]));
    for (const [, method, quoted, templated, name] of text.matchAll(/apiSend\(\s*'(\w+)',\s*(?:'([^']*)'|`([^`]*)`|(\w+))/g)) {
      const literal = quoted ?? templated ?? constants[name];
      if (literal === undefined) continue;
      if (!guarded.some((op) => op.m === method && op.pattern.test(asPath(literal)))) continue;
      found += 1;
      // Setting up the first authenticator: there is no code to ask for yet, so that screen sends the person to sign in again.
      if (file === 'components/FirstSetup.js' && literal.startsWith('/auth/admin/mfa/')) continue;
      if (!/from '\.\/use-(step-up|setting-save)\.js'/.test(text)) missing.push(`${file}: ${method} ${literal}`);
    }
  }
  assert.ok(found > 10, `the scan found only ${found} step-up calls, so it is not reading the screens properly`);
  assert.deepEqual(missing, []);
});

test('business settings are saved only through the hook that handles the code prompt', () => {
  const direct = sources.filter(
    ({ file, text }) =>
      file !== 'components/use-setting-save.js' &&
      /apiSend\(\s*'PATCH',\s*(KEY\b|['`]\/admin\/settings\/)/.test(text) &&
      text.includes('/admin/settings/') &&
      !text.includes("from './use-step-up.js'"),
  );
  assert.deepEqual(
    direct.map((s) => s.file),
    [],
  );
});
