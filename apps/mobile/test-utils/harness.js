/* eslint-env jest */
// Test helpers: a fake server that answers by route, an in-memory secure store, and a way to render the whole app against them.
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import { createServices } from '../src/app/services.js';
import { a11yProblems } from './a11y.js';

// Every screen a test opens is checked for accessibility after each step; the test fails at its end if anything was found.
const live = new Set();
const found = new Set();
export function checkScreens() {
  for (const renderer of live) for (const problem of a11yProblems(renderer.toJSON())) found.add(problem);
}
beforeEach(() => {
  live.clear();
  found.clear();
});
afterEach(() => {
  checkScreens();
  const list = [...found];
  found.clear();
  live.clear();
  if (process.env.A11Y_SOFT) list.forEach(x => process.stdout.write(`A11Y ${x}\n`));
  else expect(list).toEqual([]);
});

export const BASE = 'https://api.example.test/api/v1';

export const jsonResponse = (status, body = {}, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: k => headers[k.toLowerCase()] ?? null },
  json: async () => body,
});

export function memoryStore(initial = null) {
  let token = initial;
  return {
    getRefreshToken: async () => token,
    setRefreshToken: async t => {
      token = t;
    },
    clear: async () => {
      token = null;
    },
    peek: () => token,
  };
}

/** routes: { 'GET /geo/states': (req) => response | body }. Every call is recorded in `calls` with its parsed body. */
export function fakeServer(routes) {
  const calls = [];
  const fetchImpl = jest.fn(async (url, init = {}) => {
    const path = String(url).replace(BASE, '').split('?')[0];
    const query = String(url).includes('?') ? String(url).split('?')[1] : '';
    const key = `${init.method ?? 'GET'} ${path}`;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ key, body, query, headers: init.headers });
    const handler = routes[key];
    if (!handler) return jsonResponse(404, { code: 'NOT_FOUND' });
    const out = typeof handler === 'function' ? handler({ body, query }) : handler;
    return out && typeof out.status === 'number' && out.json ? out : jsonResponse(200, out);
  });
  return { fetchImpl, calls };
}

export async function renderApp({ routes = {}, baseUrl = BASE, store = memoryStore(), enterCatalogue = true } = {}) {
  const server = fakeServer(routes);
  const services = createServices({ baseUrl, store, fetchImpl: server.fetchImpl });
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App services={services} />);
  });
  live.add(renderer);
  await flush();
  // An approved customer lands on Home; most tests are about the catalogue and what follows, so they step in unless a test asks to stay.
  if (enterCatalogue) {
    const button = renderer.root.findAll(n => n.props.testID === 'home-catalogue' && typeof n.props.onPress === 'function');
    if (button.length) {
      await ReactTestRenderer.act(async () => {
        button[button.length - 1].props.onPress();
      });
      await flush();
    }
  }
  return { renderer, server, store, services };
}

export const flush = async () => {
  await ReactTestRenderer.act(async () => {
    await new Promise(r => setTimeout(r, 0));
  });
  checkScreens();
};

export const byTestId = (renderer, id) => renderer.root.findAll(n => n.props.testID === id && typeof n.type === 'string');

/** All the words on screen, joined by spaces (the big JSON of the whole tree is not needed to read what a person would read). */
export function textOf(renderer) {
  const out = [];
  const walk = node => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else walk(node.children);
  };
  walk(renderer.toJSON());
  return out.join(' ');
}

const find = (renderer, id, prop) => {
  const node = renderer.root.find(n => n.props.testID === id && typeof n.props[prop] === 'function');
  return node;
};

export async function press(renderer, id) {
  const node = find(renderer, id, 'onPress');
  await ReactTestRenderer.act(async () => {
    node.props.onPress();
  });
  await flush();
}

export async function type(renderer, id, text) {
  const node = find(renderer, id, 'onChangeText');
  await ReactTestRenderer.act(async () => {
    node.props.onChangeText(text);
  });
}

/** Everything that is announced as a button, by its label (for controls that have no testID). */
export async function pressLabel(renderer, label) {
  const node = renderer.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  await ReactTestRenderer.act(async () => {
    node.props.onPress();
  });
  await flush();
}
