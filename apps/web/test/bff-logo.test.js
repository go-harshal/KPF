// The public logo routes of the web server (D-0300).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBff } from '../lib/bff.js';

const calls = [];
const answer = (res) =>
  createBff({
    apiOrigin: 'http://api.test',
    fetchImpl: async (url, init) => {
      calls.push({ url, cookie: init.headers.get('cookie') });
      return res();
    },
  });
const request = new Request('https://portal.test/bff/brand/logo', { headers: { cookie: '__Host-kpf_admin=secret' } });

test('the logo is passed on as a picture, and no cookie goes to the API', async () => {
  const bff = answer(() => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png', 'set-cookie': 'x=1' } }));
  const res = await bff.logo(request);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal((await res.arrayBuffer()).byteLength, 3);
  assert.equal(calls.at(-1).cookie, null);
});

test('anything that is not a picture is not passed on, and a page reads the public facts or nothing', async () => {
  const bff = answer(() => new Response('<script></script>', { headers: { 'content-type': 'text/html' } }));
  assert.equal((await bff.logo(request)).status, 404);
  assert.equal(await bff.publicContact(), null);
  const data = { logo: { id: 'a'.repeat(24) } };
  assert.deepEqual(await answer(() => Response.json({ data })).publicContact(), data);
  assert.equal(calls.at(-1).cookie, null);
  assert.equal(await answer(() => new Response('no', { status: 500 })).publicContact(), null);
});
