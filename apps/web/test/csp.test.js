import test from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy } from '../lib/csp.js';

const directive = (policy, name) => policy.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

test('pages run only scripts and styles that carry the one-time value (D-0271)', () => {
  const policy = contentSecurityPolicy('abc123');
  assert.equal(directive(policy, 'script-src'), "script-src 'self' 'nonce-abc123' 'strict-dynamic'");
  assert.equal(directive(policy, 'style-src'), "style-src 'self' 'nonce-abc123'");
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|https?:|\*/);
  assert.equal(directive(policy, 'frame-ancestors'), "frame-ancestors 'none'");
  assert.equal(directive(policy, 'connect-src'), "connect-src 'self'");
});

test('only the development server gets the looser rules it needs', () => {
  const policy = contentSecurityPolicy('n', { development: true });
  assert.match(directive(policy, 'script-src'), /unsafe-eval/);
  assert.match(directive(policy, 'style-src'), /unsafe-inline/);
});
