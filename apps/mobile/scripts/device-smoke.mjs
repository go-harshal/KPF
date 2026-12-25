// Installs a release APK on the Android device or emulator that adb sees, opens the first screens, and fails if the app crashes or a
// screen does not appear. Saves a screenshot of each screen. The server address built into the APK need not exist: the screens tried
// here are the ones before signing in. Use: node scripts/device-smoke.mjs <apk> <folder for screenshots>
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const APP = 'com.kunalpoultryfarms.customer';
const FRESH_STARTS = 15;
const [apk, out] = process.argv.slice(2);
if (!apk || !out) throw new Error('usage: device-smoke.mjs <apk> <screenshot folder>');
mkdirSync(out, { recursive: true });

// a command that hangs (a start that never finishes) has to end as a failure that prints the device log, not as the CI step's time limit
const adb = (...args) => {
  try {
    return execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
  } catch (error) {
    throw new Error(`adb ${args.join(' ')}: ${error.message}`, { cause: error });
  }
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const alive = () => {
  try {
    return adb('shell', 'pidof', APP).toString().trim() !== '';
  } catch {
    return false; // pidof ends with 1 when there is no such process
  }
};

/** The screen as the device describes it to a screen reader. */
function screen() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  return adb('exec-out', 'cat', '/sdcard/ui.xml').toString();
}

/** Waits for a part of the screen whose identifier, text or description contains `wanted`, and returns where its middle is. */
async function find(wanted) {
  for (let tries = 0; tries < 20; tries += 1) {
    for (const [node] of screen().matchAll(/<node [^>]*>/g)) {
      const attribute = (name) => new RegExp(`${name}="([^"]*)"`).exec(node)?.[1] ?? '';
      if (![attribute('resource-id'), attribute('text'), attribute('content-desc')].some((v) => v.includes(wanted))) continue;
      const [x1, y1, x2, y2] = attribute('bounds')
        .match(/\d+/g)
        .map(Number);
      return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)];
    }
    await sleep(1000);
  }
  throw new Error(`not on the screen: ${wanted}`);
}

/** Keeps a picture of the screen, and prints its words so that the build log says what was there. */
function shot(name) {
  writeFileSync(`${out}/${name}.png`, adb('exec-out', 'screencap', '-p'));
  const words = [...screen().matchAll(/ text="([^"]+)"/g)].map((m) => m[1]);
  console.log(`${name}: ${words.join(' | ')}`);
}
async function tap(wanted) {
  const [x, y] = await find(wanted);
  adb('shell', 'input', 'tap', String(x), String(y));
  await sleep(2000);
}
async function back() {
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await sleep(2000);
}

// Not `am start -W`: on the emulator it has hung with the screen already up (run 51318935015). `find` waits for the screen itself.
const open = () => adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`);

/**
 * Back to a first start. Clearing the data is the emulator's own work, not the app's, and it has been seen to hang there
 * (run 51309701157): it gets a second try, and the log says so.
 */
function clearData() {
  adb('shell', 'am', 'force-stop', APP);
  try {
    adb('shell', 'pm', 'clear', APP);
  } catch (error) {
    console.log(`clearing the app's data did not finish, trying once more: ${error.message}`);
    adb('shell', 'pm', 'clear', APP);
  }
}

async function journey() {
  adb('install', '-r', apk);
  adb('logcat', '-G', '16M'); // room for the whole run, so that a crash report is not pushed out
  adb('logcat', '-c');
  open();
  await find('welcome-sign-in');
  shot('1-welcome');
  // Android starts the screen again when the font size changes, and when it brings back an app it closed to free memory.
  // Both once crashed this app.
  adb('shell', 'settings', 'put', 'system', 'font_scale', '1.15');
  await sleep(5000);
  await find('welcome-sign-in');
  adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0');
  await sleep(5000);
  await find('welcome-sign-in');
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
  await sleep(3000);
  adb('shell', 'am', 'kill', APP);
  await sleep(2000);
  open();
  await find('welcome-sign-in');
  console.log('came back after a font size change and after being closed in the background');
  await tap('welcome-create');
  await find('profile-name');
  shot('2-create-account');
  await back();
  await tap('welcome-sign-in');
  await find('login-identifier');
  shot('3-sign-in');
  // signing in cannot succeed (there is no server): the app has to say so and stay up
  await tap('login-identifier');
  adb('shell', 'input', 'text', 'someone@kpf.test');
  await tap('login-password');
  adb('shell', 'input', 'text', 'not-a-real-password');
  await back(); // closes the keyboard
  await tap('login-submit');
  await find('login-error');
  shot('4-sign-in-no-server');
  await back();
  await tap('हिन्दी');
  await find('welcome-sign-in');
  shot('5-welcome-hindi');
  adb('shell', 'cmd', 'uimode', 'night', 'yes');
  await sleep(3000);
  await find('welcome-sign-in');
  shot('6-welcome-hindi-dark');
  // closed and opened again: the chosen language is still there
  adb('shell', 'am', 'force-stop', APP);
  open();
  await find('साइन');
  shot('7-reopened');
  // A first start is where an app most often dies, and one that dies only now and then would pass a single try.
  for (let start = 1; start <= FRESH_STARTS; start += 1) {
    const began = Date.now();
    clearData();
    open();
    await find('welcome-sign-in');
    console.log(`start ${start} of ${FRESH_STARTS}: ${Math.round((Date.now() - began) / 1000)} s`);
  }
  console.log(`started ${FRESH_STARTS} more times with its data cleared`);
}

let failure = null;
try {
  await journey();
  if (!alive()) failure = new Error('the app is no longer running');
} catch (error) {
  failure = error;
  try {
    shot('failed');
  } catch {
    // the device itself is gone
  }
}
const log = adb('logcat', '-d').toString();
writeFileSync(`${out}/logcat.txt`, log);
// Only this app's processes count: the emulator's own apps crash now and then. Their ids are in the system's "Start proc" lines; a
// log line carries its process id third. If none is found, every crash counts.
const ours = new Set([...log.matchAll(new RegExp(`Start proc (\\d+):${APP.replaceAll('.', '\\.')}/`, 'g'))].map((m) => m[1]));
const isOurs = (line) => ours.size === 0 || ours.has(line.trim().split(/\s+/)[2]);
const crashes = log.split('\n').filter((line) => /FATAL EXCEPTION|Fatal signal|E ReactNativeJS/.test(line) && isOurs(line));
if (crashes.length) console.log(crashes.slice(0, 40).join('\n'));
// the lines of the crash report that say what failed and where, printed here because the log file cannot always be fetched
const report = log.split('\n').filter((line) => / E (AndroidRuntime|libc|DEBUG|ReactNativeJS|ReactNative|SoLoader)\s*:/.test(line) && isOurs(line));
if (failure || crashes.length) console.log(report.slice(0, 80).join('\n'));
// what the system itself said about the app: not answering, died, or restarted
const system = log.split('\n').filter((line) => /ANR in|am_anr|am_crash|has died|Force finishing|Timeout executing|Slow (dispatch|delivery)/.test(line) && line.includes(APP));
if (failure || crashes.length) console.log(system.slice(-40).join('\n'));
// A screen that never appeared can leave no crash at all (run 51773496656: the fourth fresh start showed the home screen), so
// what the system did with the app last is printed too.
if (failure) console.log(log.split('\n').filter((line) => line.includes(APP)).slice(-60).join('\n'));
if (failure) console.log(String(failure));
if (failure || crashes.some((line) => /FATAL EXCEPTION|Fatal signal/.test(line))) process.exit(1);
console.log('the app installed, opened and showed every screen tried');
