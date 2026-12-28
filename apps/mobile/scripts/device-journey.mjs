// The signed-in app on an Android device or emulator against a running server with test data (tools/e2e/ci.sh): sign in, open the
// catalogue, price a product, put it in the cart and place the order; later, see that the farm's approval reached the phone.
// The APK must be built for that server. Use: node scripts/device-journey.mjs <order|approved> <apk> <folder for screenshots>
// Test data only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { APP, device, open, sleep } from './device-lib.mjs';

const EMAIL = process.env.E2E_EMAIL ?? 'buyer@kpf.test';
const PASSWORD = process.env.E2E_PASSWORD ?? 'copper meadow window 2026 kettle';
const [phase, apk, out] = process.argv.slice(2);
if (!['order', 'approved'].includes(phase) || !apk || !out) throw new Error('usage: device-journey.mjs <order|approved> <apk> <folder>');
mkdirSync(out, { recursive: true });
const { adb, alive, find, shot, tap, type } = device(out);

const phases = {
  async order() {
    adb('install', '-r', apk);
    adb('logcat', '-G', '16M');
    adb('logcat', '-c');
    open();
    await tap('welcome-sign-in');
    await type('login-identifier', EMAIL);
    await type('login-password', PASSWORD);
    await tap('login-submit');
    await find('home-catalogue', { tries: 40 });
    shot('11-home');
    await tap('home-catalogue');
    await find('Egg tray', { tries: 40, scroll: true });
    shot('12-catalogue');
    await tap('Egg tray', { scroll: true });
    await type('product-quantity', '2');
    await tap('product-check-price', { scroll: true });
    await find('product-quote', { tries: 40, scroll: true });
    await find('₹360.00', { scroll: true }); // two units at the test price: what was typed replaced the number already there
    shot('13-price');
    await tap('product-add', { scroll: true });
    await tap('product-view-cart', { scroll: true });
    await find('cart-total', { tries: 40, scroll: true });
    shot('14-cart');
    await tap('cart-checkout', { scroll: true });
    // the day to collect: three days ahead in India, as the server offers it
    const wanted = new Date(Date.now() + 330 * 60_000 + 3 * 86_400_000).toISOString().slice(0, 10);
    await tap('checkout-date', { tries: 40, scroll: true });
    await tap(wanted.split('-').reverse().join('-'), { scroll: true });
    await tap('checkout-confirm', { scroll: true });
    await tap('checkout-place', { scroll: true });
    await find('placed-number', { tries: 40 });
    shot('15-placed');
  },

  async approved() {
    adb('shell', 'am', 'force-stop', APP);
    open(); // still signed in: the session was kept on the phone
    await tap('home-catalogue', { tries: 40 });
    await tap('catalogue-orders', { scroll: true });
    await tap('orders-row-', { tries: 40, scroll: true });
    await find('order-status', { tries: 40, scroll: true });
    await sleep(2000);
    await find('Your order is approved', { scroll: true });
    shot('16-order-approved');
  },
};

let failure = null;
try {
  await phases[phase]();
  if (!alive()) failure = new Error('the app is no longer running');
} catch (error) {
  failure = error;
  try {
    shot(`failed-${phase}`);
  } catch {
    // the device itself is gone
  }
}
const log = adb('logcat', '-d').toString();
writeFileSync(`${out}/logcat-${phase}.txt`, log);
const ours = log
  .split('\n')
  .filter((line) =>
    / E (AndroidRuntime|ReactNativeJS|ReactNative)\s*:|FATAL EXCEPTION|Fatal signal|SSLHandshake|Trust anchor|ConnectException/.test(line),
  );
if (failure) {
  console.log(ours.slice(0, 80).join('\n'));
  console.log(log.split('\n').filter((line) => line.includes(APP)).slice(-40).join('\n'));
  console.log(String(failure));
  process.exit(1);
}
console.log(`${phase}: done`);
