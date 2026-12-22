import AsyncStorage from '@react-native-async-storage/async-storage';
import { balanceText, indiaDay } from '../src/account/statements.js';
import { byTestId, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const page = (items, nextCursor = null) => ({ items, nextCursor, requestId: 'r' });
const account = (id, over = {}) => ({ id, accountType: 'CUSTOMER_ADDRESS', customerId: 'u1', addressId: `a-${id}`, addressLabel: `Shop ${id}`, pinCode: '455001', balancePaise: 0, currency: 'INR', status: 'ACTIVE', ...over });
const entry = (id, over = {}) => ({ id, ledgerAccountId: 'L1', entryType: 'SALE', side: 'DEBIT', amountPaise: 6000, description: 'KPF-ORD-7', postedAt: '2026-12-21T20:00:00Z', ...over });
const statement = (a, entries, extra = {}) => ({ data: { account: a, entries, openingBalancePaise: 0, closingBalancePaise: a.balancePaise, ...extra } });
const open = async routes => {
  const app = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': session,
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
      'GET /catalogue/categories': page([]),
      'GET /catalogue/products': page([]),
      ...routes,
    },
  });
  await press(app.renderer, 'catalogue-account');
  await press(app.renderer, 'account-statements');
  return app;
};

test('a balance reads as due, advance or nothing; the day is the day in India', () => {
  const t = key => ({ st_nil: 'none', st_due: '{amount} due', st_advance: '{amount} advance' })[key];
  expect(balanceText(t, 0)).toBe('none');
  expect(balanceText(t, 15000)).toBe('₹150.00 due');
  expect(balanceText(t, -15000)).toBe('₹150.00 advance');
  expect(balanceText(t, undefined)).toBe('—');
  expect(indiaDay('2026-12-21T20:00:00Z')).toBe('2026-12-22');
});

test('the statement shows what is due and the entries, newest first, and says it is not an invoice', async () => {
  const a = account('L1', { balancePaise: 6000 });
  const { renderer } = await open({
    'GET /customers/me/ledgers': page([a]),
    'GET /customers/me/ledgers/L1/statement': statement(a, [entry('e1', { entryType: 'PAYMENT_CASH', side: 'CREDIT', amountPaise: 500 }), entry('e2')]),
  });
  const text = textOf(renderer);
  expect(text).toContain('₹60.00 due');
  expect(text).toContain('Charged ₹60.00');
  expect(text).toContain('Paid or credited ₹5.00');
  expect(text.indexOf('Sale')).toBeLessThan(text.indexOf('Cash received'));
  expect(text).toContain('It is not a tax invoice.');
  expect(byTestId(renderer, 'statement-pick-L1')).toHaveLength(0);
});

test('with two addresses the customer picks one; a removed address with nothing due is left out; older entries are added below', async () => {
  const one = account('L1');
  const two = account('L2', { balancePaise: -2500 });
  const gone = account('L3', { status: 'INACTIVE' });
  const { renderer, server } = await open({
    'GET /customers/me/ledgers': page([one, two, gone]),
    'GET /customers/me/ledgers/L1/statement': statement(one, []),
    'GET /customers/me/ledgers/L2/statement': ({ query }) =>
      statement(two, [entry(query.includes('cursor') ? 'older' : 'newer')], query.includes('cursor') ? {} : { nextCursor: 'C1' }),
  });
  expect(textOf(renderer)).toContain('No transactions yet.');
  expect(byTestId(renderer, 'statement-pick-L3')).toHaveLength(0);
  await press(renderer, 'statement-pick-L2');
  expect(textOf(renderer)).toContain('₹25.00 advance with us');
  await press(renderer, 'statement-older');
  expect(server.calls.filter(c => c.key === 'GET /customers/me/ledgers/L2/statement')).toHaveLength(2);
});

test('all addresses together is offered only when the server gives it, and each line names its address (D-0293)', async () => {
  const one = account('L1', { balancePaise: 6000 });
  const two = account('L2', { balancePaise: -2500 });
  const routes = {
    'GET /customers/me/ledgers': page([one, two]),
    'GET /customers/me/ledgers/L1/statement': statement(one, [entry('e1')]),
  };
  const off = await open(routes);
  expect(byTestId(off.renderer, 'statement-pick-all')).toHaveLength(0);

  await AsyncStorage.clear();
  const { renderer } = await open({
    ...routes,
    'GET /customers/me/statement': {
      data: {
        accounts: [one, two],
        entries: [entry('e1'), entry('e2', { ledgerAccountId: 'L2', entryType: 'PAYMENT_CASH', side: 'CREDIT', amountPaise: 2500 })],
        openingBalancePaise: 0,
        closingBalancePaise: 3500,
        nextCursor: null,
      },
    },
  });
  await press(renderer, 'statement-pick-all');
  const text = textOf(renderer);
  expect(text).toContain('All addresses together');
  expect(text).toContain('₹35.00 due');
  expect(text).toContain('Shop L1 · 455001');
  expect(text).toContain('Shop L2 · 455001');
});
