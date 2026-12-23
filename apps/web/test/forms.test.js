// A form sent by the browser itself, before the page's script has loaded, must not put what was typed into the address
// (a password would stay in the history and in server logs). Every form therefore says method="post" (PRD 21.2; D-0331).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const sources = ['app', 'components'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true })
    .filter((f) => f.endsWith('.js'))
    .map((f) => join(dir, f)),
);

test('P1-762 every form is sent as a POST when the browser sends it by itself', () => {
  let forms = 0;
  for (const file of sources) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const opening of text.matchAll(/<form(?=[\s>])/g)) {
      forms += 1;
      assert.match(text.slice(opening.index, opening.index + 40), /^<form\s+method="post"/, `${file}: a form without method="post"`);
    }
  }
  assert.ok(forms > 50, 'the forms were found');
});
