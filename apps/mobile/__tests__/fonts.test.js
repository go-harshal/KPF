import fs from 'fs';
import path from 'path';
import { fontFamilyFor } from '../src/theme/useTheme.js';

const dir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'fonts');

test('Hindi uses the Devanagari family, every other language the Latin one', () => {
  expect(fontFamilyFor('hi')).toBe('NotoSansDevanagari');
  expect(fontFamilyFor('en')).toBe('NotoSans');
});

test('the font files Android looks up by name are in the app, each with its licence', () => {
  for (const f of ['NotoSans.ttf', 'NotoSans_bold.ttf', 'NotoSansDevanagari.ttf', 'NotoSansDevanagari_bold.ttf']) {
    expect(fs.statSync(path.join(dir, f)).size).toBeGreaterThan(100000);
  }
  for (const f of ['NotoSans-LICENSE-OFL.txt', 'NotoSansDevanagari-LICENSE-OFL.txt']) {
    expect(fs.readFileSync(path.join(dir, f), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  }
});
