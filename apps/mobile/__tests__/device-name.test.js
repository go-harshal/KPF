import { deviceName } from '../src/app/device-name.js';

test('P1-551 the signed-in device name is readable: maker, model and system version, with safe fallbacks', () => {
  expect(deviceName({ OS: 'android', Version: 33, constants: { Brand: 'samsung', Model: 'SM-A515F', Release: '13' } })).toBe('Samsung SM-A515F (Android 13)');
  expect(deviceName({ OS: 'android', Version: 33, constants: { Brand: 'google', Model: 'Google Pixel 7', Release: '14' } })).toBe('Google Pixel 7 (Android 14)');
  expect(deviceName({ OS: 'android', Version: 33, constants: {} })).toBe('Android phone');
  expect(deviceName({ OS: 'ios', Version: '17.2', constants: { osVersion: '17.2', interfaceIdiom: 'phone' } })).toBe('iPhone (iOS 17.2)');
  expect(deviceName({ OS: 'ios', constants: { interfaceIdiom: 'pad', osVersion: '17.0' } })).toBe('iPad (iOS 17.0)');
  expect(deviceName({ OS: 'ios' })).toBe('iPhone');
  expect(deviceName({ OS: 'android', constants: { Brand: '<b>x</b>', Model: 'A'.repeat(200) } }).length).toBeLessThanOrEqual(80);
  expect(deviceName({ OS: 'web', Version: 1 })).toBe('web 1');
});
