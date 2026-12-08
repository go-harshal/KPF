import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Static consistency checks for the mobile application id (D-0046). They do NOT prove that Gradle or Xcode builds (P1-027, P1-028).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mobile = path.join(root, 'apps/mobile');
const read = (p) => fs.readFileSync(path.join(mobile, p), 'utf8');
const JAVA_KOTLIN_RESERVED = new Set([
  'abstract',
  'as',
  'assert',
  'boolean',
  'break',
  'byte',
  'case',
  'catch',
  'char',
  'class',
  'const',
  'continue',
  'default',
  'do',
  'double',
  'else',
  'enum',
  'extends',
  'false',
  'final',
  'finally',
  'float',
  'for',
  'fun',
  'goto',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'int',
  'interface',
  'is',
  'long',
  'native',
  'new',
  'null',
  'object',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'short',
  'static',
  'strictfp',
  'super',
  'switch',
  'synchronized',
  'this',
  'throw',
  'throws',
  'transient',
  'true',
  'try',
  'typealias',
  'typeof',
  'val',
  'var',
  'void',
  'volatile',
  'when',
  'while',
]);

const gradle = read('android/app/build.gradle');
const namespace = /namespace\s+"([^"]+)"/.exec(gradle)?.[1];
const applicationId = /applicationId\s+"([^"]+)"/.exec(gradle)?.[1];
const iosIds = [...read('ios/KpfMobile.xcodeproj/project.pbxproj').matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)].map((m) => m[1]);

test('app id: Android namespace, applicationId and every iOS bundle id are the same value', () => {
  assert.ok(applicationId, 'applicationId found');
  assert.equal(namespace, applicationId);
  assert.ok(iosIds.length >= 1);
  for (const id of iosIds) assert.equal(id, applicationId);
});

test('app id: valid shape, no reserved word segment, not the placeholder', () => {
  assert.match(applicationId, /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
  for (const seg of applicationId.split('.')) assert.ok(!JAVA_KOTLIN_RESERVED.has(seg), `reserved segment: ${seg}`);
  assert.ok(!applicationId.startsWith('invalid.'), 'placeholder id must not ship');
});

test('app id: Kotlin sources sit in a directory matching their package and declare the same package', () => {
  const dir = path.join(mobile, 'android/app/src/main/java', ...applicationId.split('.'));
  for (const f of ['MainActivity.kt', 'MainApplication.kt']) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.match(src, new RegExp(`^package ${applicationId.replaceAll('.', '\\.')}\\s*$`, 'm'));
  }
  const java = path.join(mobile, 'android/app/src/main/java');
  const leftovers = fs.readdirSync(java).filter((d) => d !== applicationId.split('.')[0]);
  assert.deepEqual(leftovers, [], 'no stale package roots left behind');
});
