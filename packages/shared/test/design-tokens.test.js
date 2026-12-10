import test from 'node:test';
import assert from 'node:assert/strict';
import { design } from '../src/index.js';

const { light, dark, source, contrast, REQUIRED_PAIRS } = design;

for (const [name, palette] of [
  ['light', light],
  ['dark', dark],
]) {
  test(`${name} palette: every allowed colour pair reaches its WCAG 2.2 AA ratio`, () => {
    for (const [fg, bg, min] of REQUIRED_PAIRS) {
      assert.ok(palette[fg] && palette[bg], `${name}: missing ${fg} or ${bg}`);
      const ratio = contrast(palette[fg], palette[bg]);
      assert.ok(ratio >= min, `${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
    }
  });
}

test('the dark palette defines every key the light palette does', () => {
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
});

test('the owner-supplied source colours stay exactly as supplied; the project added only derived tokens', () => {
  assert.equal(source.primary, '#1F4D40');
  assert.equal(source.accent, '#C27A35');
  assert.equal(source.line, '#D9DFD9');
  assert.deepEqual(Object.keys(design.derived).sort(), ['accentStrong', 'controlBorder', 'mutedOnTint']);
});

test('the reason the derived tokens exist: three source pairs miss AA', () => {
  assert.ok(contrast(source.muted, source.surface2) < 4.5);
  assert.ok(contrast(source.accent, source.surface) < 4.5);
  assert.ok(contrast(source.line, source.surface) < 3);
});

test('contrast() matches known values', () => {
  assert.equal(contrast('#000000', '#FFFFFF').toFixed(1), '21.0');
  assert.equal(contrast('#777777', '#777777').toFixed(1), '1.0');
});
