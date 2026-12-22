// The chosen brand colours as style rules (D-0319): only known names and real colours are written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { brandPalette } from '@kpf/shared/brand-colours';
import { themeCss } from '../lib/brand-theme.js';

const theme = brandPalette({ primary: '#1E3A8A', accent: '#DC2626' }).value;

test('a chosen palette becomes rules for the light and the dark look', () => {
  const css = themeCss(theme);
  assert.ok(css.startsWith('html:root{--kpf-primary:#1E3A8A;'));
  assert.ok(css.includes(`html:root[data-theme='dark']{--kpf-primary:${theme.dark.primary};`));
  assert.ok(css.includes('@media (prefers-color-scheme: dark)'));
});

test('nothing chosen, or anything that is not a colour, writes nothing harmful', () => {
  for (const nothing of [undefined, null, {}, { light: theme.light }]) assert.equal(themeCss(nothing), '');
  const bad = { light: { ...theme.light, primary: 'red}</style><script>' }, dark: { ...theme.dark, extra: '#000000' } };
  const css = themeCss(bad);
  assert.ok(!css.includes('<') && !css.includes('extra') && !css.includes('red'));
});
