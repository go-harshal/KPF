// What the two device scripts share: talking to the Android device or emulator that adb sees, and reading its screen the way a
// screen reader would (testID shows up as the resource id).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export const APP = 'com.kunalpoultryfarms.customer';
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// a command that hangs (a start that never finishes) has to end as a failure that prints the device log, not as the CI step's time limit
export const adb = (...args) => {
  try {
    return execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
  } catch (error) {
    throw new Error(`adb ${args.join(' ')}: ${error.message}`, { cause: error });
  }
};

// Not `am start -W`: on the emulator it has hung with the screen already up (run 51318935015). `find` waits for the screen itself.
export const open = () => adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`);

/** The helpers that look at the screen; pictures are saved in `out`. */
export function device(out) {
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

  /** The middle of the first part of the screen whose identifier, text or description contains `wanted`, or null. */
  function locate(wanted) {
    for (const [node] of screen().matchAll(/<node [^>]*>/g)) {
      const attribute = (name) => new RegExp(`${name}="([^"]*)"`).exec(node)?.[1] ?? '';
      if (![attribute('resource-id'), attribute('text'), attribute('content-desc')].some((v) => v.includes(wanted))) continue;
      const [x1, y1, x2, y2] = attribute('bounds')
        .match(/\d+/g)
        .map(Number);
      return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)];
    }
    return null;
  }

  /** Waits for `wanted` to be on the screen. With `scroll`, moves down the page while looking. */
  async function find(wanted, { tries = 20, scroll = false } = {}) {
    for (let i = 0; i < tries; i += 1) {
      const at = locate(wanted);
      if (at) return at;
      // a short swipe, so that nothing is jumped over
      if (scroll && i > 1) adb('shell', 'input', 'swipe', '540', '1500', '540', '900', '400');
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
  async function tap(wanted, options) {
    const [x, y] = await find(wanted, options);
    adb('shell', 'input', 'tap', String(x), String(y));
    await sleep(2000);
  }
  async function back() {
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await sleep(2000);
  }
  /** Back closes the keyboard only when one is up; without this check it would leave the screen instead. */
  async function closeKeyboard() {
    if (adb('shell', 'dumpsys', 'input_method').toString().includes('mInputShown=true')) await back();
  }
  /** Types into the field with this identifier (plain letters, digits, spaces and @ . only). */
  async function type(field, text) {
    await tap(field, { scroll: true });
    adb('shell', 'input', 'text', text.replaceAll(' ', '%s'));
    await sleep(1000);
    await closeKeyboard();
  }

  return { adb, alive, locate, find, shot, tap, back, type };
}
