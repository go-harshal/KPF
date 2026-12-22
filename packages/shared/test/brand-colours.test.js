import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { brandPalette, colourOf } from '../src/design/brand-colours.js';
import { REQUIRED_PAIRS, contrast, dark, light } from '../src/design/tokens.js';

describe('brand colours chosen in the portal (PRD 17.2; D-0319)', () => {
  test('only a six-digit colour is read', () => {
    assert.equal(colourOf(' #1e3a8a '), '#1E3A8A');
    for (const bad of ['#FFF', 'red', '#12345G', '#1234567', null, 12, '#1E3A8A;}']) assert.equal(colourOf(bad), null, String(bad));
  });

  test('every palette that is accepted meets every required contrast pair, light and dark', () => {
    let accepted = 0;
    const steps = ['00', '40', '80', 'C0', 'FF'];
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const made = brandPalette({ primary: `#${r}${g}${b}`, accent: `#${b}${r}${g}` });
          if (!made.ok) continue;
          accepted += 1;
          for (const [name, base] of [
            ['light', light],
            ['dark', dark],
          ]) {
            const theme = { ...base, ...made.value[name] };
            for (const [fg, bg, ratio] of REQUIRED_PAIRS)
              assert.ok(contrast(theme[fg], theme[bg]) >= ratio, `${r}${g}${b} ${name} ${fg} on ${bg}`);
          }
        }
    assert.ok(accepted > 10, `only ${accepted} accepted`);
  });

  test('a colour too light for white text is refused, and the field is named', () => {
    assert.deepEqual(brandPalette({ primary: '#FFEE88', accent: '#C27A35' }), {
      ok: false,
      field: 'primary',
      code: 'COLOUR_TOO_LIGHT',
    });
    assert.equal(brandPalette({ primary: '#1F4D40', accent: 'x' }).field, 'accent');
  });
});
