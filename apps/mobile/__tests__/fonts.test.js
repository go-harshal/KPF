import fs from 'fs';
import path from 'path';

const dir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'fonts');

test('Hindi uses the Devanagari family, every other language the Latin one, by the name each platform looks up', () => {
  const on = os => {
    let pick;
    jest.isolateModules(() => {
      require('react-native').Platform.OS = os;
      pick = require('../src/theme/useTheme.js').fontFamilyFor;
    });
    return [pick('hi'), pick('en')];
  };
  expect(on('android')).toEqual(['NotoSansDevanagari', 'NotoSans']);
  expect(on('ios')).toEqual(['Noto Sans Devanagari', 'Noto Sans']);
});

test('the font files Android looks up by name are in the app, each with its licence', () => {
  for (const f of ['NotoSans.ttf', 'NotoSans_bold.ttf', 'NotoSansDevanagari.ttf', 'NotoSansDevanagari_bold.ttf']) {
    expect(fs.statSync(path.join(dir, f)).size).toBeGreaterThan(100000);
  }
  for (const f of ['NotoSans-LICENSE-OFL.txt', 'NotoSansDevanagari-LICENSE-OFL.txt']) {
    expect(fs.readFileSync(path.join(dir, f), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  }
});

test('P1-793 the iPhone app carries the same four font files and lists them', () => {
  const ios = path.join(__dirname, '..', 'ios');
  const plist = fs.readFileSync(path.join(ios, 'KpfMobile', 'Info.plist'), 'utf8');
  const project = fs.readFileSync(path.join(ios, 'KpfMobile.xcodeproj', 'project.pbxproj'), 'utf8');
  for (const f of ['NotoSans.ttf', 'NotoSans_bold.ttf', 'NotoSansDevanagari.ttf', 'NotoSansDevanagari_bold.ttf']) {
    expect(plist).toContain(`<string>${f}</string>`);
    expect(project).toContain(`${f} in Resources */,`);
    expect(project).toContain(`path = ../android/app/src/main/assets/fonts/${f};`);
  }
});
