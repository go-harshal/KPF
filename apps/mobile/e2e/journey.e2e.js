/* eslint-env jest, node */
// The customer app's real screens against a real, running API (see tools/e2e/README.md). Not part of `jest --ci`: run it with
//   E2E_STAGE=register npx jest --ci --testRegex 'e2e/.*\.e2e\.js$'
// Stages: register (sign-up and email check), order (sign-in, catalogue, cart, checkout), track (the order after approval).
// Test data only.
import http from 'node:http';
import ReactTestRenderer from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import App from '../App';
import { createServices } from '../src/app/services.js';
import { memoryStore, byTestId, textOf } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.setTimeout(120000);

const API = process.env.E2E_API ?? 'http://127.0.0.1:3000/api/v1';
const MAIL = process.env.E2E_MAIL ?? 'http://127.0.0.1:8025';
const STAGE = process.env.E2E_STAGE ?? 'register';
const EMAIL = process.env.E2E_EMAIL ?? 'buyer@kpf.test';
const PASSWORD = process.env.E2E_PASSWORD ?? 'copper meadow window 2026 kettle';
const problems = [];

/** `fetch` over node:http, so the real client code talks to the real server. */
const realFetch = (url, init = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(url, { method: init.method ?? 'GET', headers: init.headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) problems.push(`${res.statusCode} ${init.method ?? 'GET'} ${url.replace(API, '')} ${text.slice(0, 300)}`);
        resolve({
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get: k => res.headers[k.toLowerCase()] ?? null },
          json: async () => JSON.parse(text),
        });
      });
    });
    req.on('error', reject);
    req.end(init.body);
  });

const pause = ms => ReactTestRenderer.act(async () => new Promise(r => setTimeout(r, ms)));
const pressable = (renderer, match) => renderer.root.findAll(n => typeof n.props.onPress === 'function' && match(n.props));

/** Waits until `check()` is true; the failure shows what was on screen and every refused request. */
async function until(renderer, what, check) {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await pause(50);
  }
  throw new Error(`timed out waiting for ${what}\nSCREEN: ${textOf(renderer).slice(-1500)}\nREFUSED: ${problems.join('\n')}`);
}
const shown = (renderer, id) => until(renderer, id, () => byTestId(renderer, id).length > 0);

// A button still greyed out ignores the tap, as it would a finger: wait until it can be pressed.
async function press(renderer, id) {
  await until(renderer, `${id} to be pressable`, () => {
    const [box] = pressable(renderer, p => p.testID === id);
    return box && !box.props.disabled;
  });
  const [node] = pressable(renderer, p => p.testID === id);
  await ReactTestRenderer.act(async () => node.props.onPress());
  await pause(50);
}
async function type(renderer, id, text) {
  await shown(renderer, id);
  const node = renderer.root.findAll(n => n.props.testID === id && typeof n.props.onChangeText === 'function')[0];
  await ReactTestRenderer.act(async () => node.props.onChangeText(text));
}
async function choose(renderer, pickerId, name) {
  await until(renderer, `${pickerId} to open`, () => {
    const [box] = pressable(renderer, p => p.testID === pickerId);
    return box && !box.props.disabled;
  });
  await press(renderer, pickerId);
  const match = () => pressable(renderer, p => String(p.accessibilityLabel ?? '').includes(name) && p.testID !== pickerId);
  await until(renderer, `${name} in the list`, () => match().length > 0);
  await ReactTestRenderer.act(async () => match()[0].props.onPress());
  await pause(100);
}

async function start() {
  await AsyncStorage.clear();
  const services = createServices({ baseUrl: API, store: memoryStore(), fetchImpl: realFetch });
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App services={services} />);
  });
  await pause(200);
  return renderer;
}

async function signIn(renderer, password = PASSWORD) {
  await press(renderer, 'welcome-sign-in');
  await type(renderer, 'login-identifier', EMAIL);
  await type(renderer, 'login-password', password);
  await press(renderer, 'login-submit');
}
async function pressLabelled(renderer, label) {
  const match = () => pressable(renderer, p => p.accessibilityLabel === label || p.label === label);
  await until(renderer, label, () => match().length > 0);
  await ReactTestRenderer.act(async () => match()[0].props.onPress());
  await pause(100);
}
async function openEggs(renderer) {
  await press(renderer, 'home-catalogue');
  await until(renderer, 'the product', () => textOf(renderer).includes('Egg tray (30)'));
  const [card] = pressable(renderer, p => String(p.testID ?? '').startsWith('product-') && String(p.accessibilityLabel ?? '').startsWith('Egg tray'));
  await ReactTestRenderer.act(async () => card.props.onPress());
}

const mailTo = async () => {
  const res = await realFetch(MAIL);
  return (await res.json()).filter(m => m.to.includes(EMAIL));
};

async function openFirstOrder(renderer) {
  await press(renderer, 'home-catalogue');
  await press(renderer, 'catalogue-orders');
  await until(renderer, 'the order list', () => pressable(renderer, p => String(p.testID ?? '').startsWith('orders-row-')).length > 0);
  const [row] = pressable(renderer, p => String(p.testID ?? '').startsWith('orders-row-'));
  await ReactTestRenderer.act(async () => row.props.onPress());
}

const stages = {
  async register() {
    const renderer = await start();
    await press(renderer, 'welcome-create');
    await type(renderer, 'profile-name', 'Test Buyer');
    await type(renderer, 'profile-mobile', process.env.E2E_MOBILE ?? '98765 43210');
    await type(renderer, 'profile-email', EMAIL);
    await type(renderer, 'profile-business', 'Test Traders');
    const [trader] = pressable(renderer, p => p.accessibilityRole === 'radio' && p.accessibilityLabel === 'Trader');
    await ReactTestRenderer.act(async () => trader.props.onPress());
    await type(renderer, 'profile-password', PASSWORD);
    await type(renderer, 'profile-password-again', PASSWORD);
    await press(renderer, 'profile-continue');
    await choose(renderer, 'address-stateId', 'Madhya Pradesh');
    await choose(renderer, 'address-districtId', 'Dewas');
    await choose(renderer, 'address-talukaId', 'Dewas Tehsil');
    await choose(renderer, 'address-villageCityId', 'Dewas City');
    await choose(renderer, 'address-pinCodeId', 'Dewas HO');
    await type(renderer, 'address-line1', '12 Test Road');
    await press(renderer, 'address-continue');
    await shown(renderer, 'consent-terms');
    for (const id of ['consent-terms', 'consent-privacy']) {
      const [row] = renderer.root.findAll(n => n.props.testID === id && typeof n.props.onChange === 'function');
      await ReactTestRenderer.act(async () => row.props.onChange(true));
    }
    await press(renderer, 'consent-create');
    await shown(renderer, 'verify-submit');
    let link;
    for (let i = 0; i < 100 && !link; i += 1) {
      link = (await mailTo()).map(m => m.text.match(/https?:\/\/\S+/)?.[0]).find(Boolean);
      if (!link) await pause(200);
    }
    expect(link).toBeTruthy();
    await type(renderer, 'verify-paste', link);
    await press(renderer, 'verify-submit');
    await shown(renderer, 'verify-done');
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  async order() {
    const renderer = await start();
    await signIn(renderer);
    await press(renderer, 'home-catalogue');
    await until(renderer, 'the product', () => textOf(renderer).includes('Egg tray (30)'));
    const [card] = pressable(renderer, p => String(p.testID ?? '').startsWith('product-') && String(p.accessibilityLabel ?? '').startsWith('Egg tray'));
    expect(renderer.root.findAll(n => String(n.props.testID ?? '').startsWith('product-picture-')).length).toBeGreaterThan(0);
    await ReactTestRenderer.act(async () => card.props.onPress());
    await type(renderer, 'product-quantity', '2');
    await press(renderer, 'product-check-price');
    await shown(renderer, 'product-quote');
    expect(textOf(renderer)).toContain('₹360');
    await press(renderer, 'product-add');
    await press(renderer, 'product-view-cart');
    await shown(renderer, 'cart-total');
    await press(renderer, 'cart-checkout');
    await shown(renderer, 'checkout-confirm');
    // ask to collect in three days (India), offered because the portal switched advance orders on
    const wanted = new Date(Date.now() + 330 * 60_000 + 3 * 86_400_000).toISOString().slice(0, 10);
    await choose(renderer, 'checkout-date', wanted.split('-').reverse().join('-'));
    const [row] = renderer.root.findAll(n => n.props.testID === 'checkout-confirm' && typeof n.props.onChange === 'function');
    await ReactTestRenderer.act(async () => row.props.onChange(true));
    await until(renderer, 'place to be allowed', () => pressable(renderer, p => p.testID === 'checkout-place' && !p.disabled).length > 0);
    await press(renderer, 'checkout-place');
    await shown(renderer, 'placed-number');
    console.log('ORDER', textOf(renderer).slice(-400));
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  // A published code and banner, in the cart and on the home screen.
  async offer() {
    const renderer = await start();
    await signIn(renderer);
    await shown(renderer, 'home-banner-image');
    expect(textOf(renderer)).toContain('Test banner');
    await openEggs(renderer);
    await type(renderer, 'product-quantity', '1');
    await press(renderer, 'product-add');
    await press(renderer, 'product-view-cart');
    await shown(renderer, 'cart-total');
    await type(renderer, 'cart-code', process.env.E2E_CODE ?? 'TEST10');
    await press(renderer, 'cart-code-apply');
    await shown(renderer, 'cart-discount');
    // ten percent of the subtotal, as the server priced it
    const rupees = label => Number(textOf(renderer).match(new RegExp(`${label}\\s+−?\\s*₹([\\d,.]+)`))[1].replace(/,/g, ''));
    expect(rupees('Coupon discount')).toBeCloseTo(rupees('Subtotal') / 10, 2);
    expect(rupees('Total')).toBeCloseTo(rupees('Subtotal') * 0.9, 2);
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  async support() {
    const renderer = await start();
    await signIn(renderer);
    await press(renderer, 'home-support');
    await press(renderer, 'support-new');
    await type(renderer, 'supportform-title', 'Question from the end-to-end run');
    await type(renderer, 'supportform-description', 'This is a made-up question, used only for testing.');
    await press(renderer, 'supportform-submit');
    await shown(renderer, 'ticket-title');
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  async 'support-read'() {
    const renderer = await start();
    await signIn(renderer);
    await press(renderer, 'home-support');
    await until(renderer, 'the ticket', () => textOf(renderer).includes('Question from the end-to-end run'));
    const [row] = pressable(renderer, p => String(p.testID ?? '').startsWith('ticket-'));
    await ReactTestRenderer.act(async () => row.props.onPress());
    await until(renderer, 'the reply', () => textOf(renderer).includes('Reply from the end-to-end run.'));
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  // The farm resolved the request and allows reopening; the customer reopens it with a reason (D-0278).
  async 'support-reopen'() {
    const renderer = await start();
    await signIn(renderer);
    await press(renderer, 'home-support');
    await until(renderer, 'the ticket', () => textOf(renderer).includes('Question from the end-to-end run'));
    const [row] = pressable(renderer, p => String(p.testID ?? '').startsWith('ticket-'));
    await ReactTestRenderer.act(async () => row.props.onPress());
    await until(renderer, 'the reopen offer', () => textOf(renderer).includes('you can reopen it until'));
    await type(renderer, 'ticket-reopen-reason', 'Still not sorted in the end-to-end run.');
    await press(renderer, 'ticket-reopen');
    await until(renderer, 'the reopened ticket', () => textOf(renderer).includes('Reopened'));
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  // Asks for a reset link; the link is then opened in a browser (run.py customer-reset).
  async forgot() {
    const renderer = await start();
    await press(renderer, 'welcome-sign-in');
    await pressLabelled(renderer, 'Forgot password?');
    await type(renderer, 'reset-email', EMAIL);
    await press(renderer, 'reset-send');
    let link;
    for (let i = 0; i < 100 && !link; i += 1) {
      link = (await mailTo()).map(m => m.text.match(/https?:\/\/\S+reset-password\S*/)?.[0]).find(Boolean);
      if (!link) await pause(200);
    }
    expect(link).toBeTruthy();
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  async 'signin-new'() {
    const renderer = await start();
    await signIn(renderer, 'silver teapot mountain 2026 ribbon');
    await shown(renderer, 'home-greeting');
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  // The farm recorded cash for the order; the customer says it was paid (D-0281), and the order goes ahead.
  async 'cash-confirm'() {
    const renderer = await start();
    await signIn(renderer);
    await openFirstOrder(renderer);
    await press(renderer, 'order-cash-yes');
    await press(renderer, 'order-cash-send');
    await until(renderer, 'the confirmation', () => textOf(renderer).includes('Your cash payment is confirmed.'));
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  // The order is ready; the customer marks it collected.
  async collect() {
    const renderer = await start();
    await signIn(renderer);
    await openFirstOrder(renderer);
    await press(renderer, 'order-collect');
    await press(renderer, 'order-collect-confirm');
    await until(renderer, 'the collected order', () => textOf(renderer).includes('Your order is marked as collected.'));
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  // The statement of the delivery address shows the money received and the sale, with nothing left due (D-0285).
  async statement() {
    const renderer = await start();
    await signIn(renderer);
    await press(renderer, 'home-catalogue');
    await press(renderer, 'catalogue-account');
    await press(renderer, 'account-statements');
    await until(renderer, 'the statement', () => ['Cash received', 'Sale', 'Nothing due'].every(w => textOf(renderer).includes(w)));
    await ReactTestRenderer.act(async () => renderer.unmount());
  },

  async track() {
    const renderer = await start();
    await signIn(renderer);
    await press(renderer, 'home-catalogue');
    await press(renderer, 'catalogue-orders');
    await until(renderer, 'the order list', () => /KPF|ORD/.test(textOf(renderer)));
    console.log('ORDERS', textOf(renderer).slice(-600));
    await ReactTestRenderer.act(async () => renderer.unmount());
    // D-0296: the notices the Super Admin switched on in one step have reached this customer
    const again = await start();
    await signIn(again);
    await press(again, 'home-notifications');
    await until(again, 'a notice in the list', () => pressable(again, p => String(p.testID ?? '').startsWith('notification-') && !/-(back|heading|all|unread|failed|retry|problem|empty|more)$/.test(p.testID)).length > 0);
    await ReactTestRenderer.act(async () => again.unmount());
  },
};

test(`end to end: ${STAGE}`, async () => {
  await stages[STAGE]();
  if (problems.length) console.log(`refused requests:\n${problems.join('\n')}`);
});
