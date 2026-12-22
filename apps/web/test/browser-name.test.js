import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserName } from '../lib/browser-name.js';

test('a browser is named from its identification, and an unknown one still gets a name', () => {
  const chromeWin = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
  assert.equal(browserName(chromeWin), 'Chrome on Windows');
  assert.equal(browserName(`${chromeWin} Edg/130.0`), 'Edge on Windows');
  assert.equal(
    browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15'),
    'Safari on macOS',
  );
  assert.equal(browserName('Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0'), 'Firefox on Android');
  assert.equal(browserName(undefined), 'Browser');
});
