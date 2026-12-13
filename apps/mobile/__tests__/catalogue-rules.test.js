import { catalogueFailure, cleanQuantity, filterProducts, formatPaise, pickText, priceQuery, shoppingType } from '../src/catalogue/rules.js';

test('text comes in the chosen language, falling back to the other one', () => {
  expect(pickText({ en: 'Eggs', hi: 'अंडे' }, 'hi')).toBe('अंडे');
  expect(pickText({ en: 'Eggs', hi: '' }, 'hi')).toBe('Eggs');
  expect(pickText(undefined, 'en')).toBe('');
});

test('money is whole paise shown with Indian grouping; anything else is a dash', () => {
  expect(formatPaise(0)).toBe('₹0.00');
  expect(formatPaise(5)).toBe('₹0.05');
  expect(formatPaise(99900)).toBe('₹999.00');
  expect(formatPaise(123456)).toBe('₹1,234.56');
  expect(formatPaise(12345678)).toBe('₹1,23,456.78');
  expect(formatPaise(1234567890)).toBe('₹1,23,45,678.90');
  for (const bad of [-1, 1.5, '100', null, undefined, NaN]) expect(formatPaise(bad)).toBe('—');
});

test('search needs every typed word, in name, SKU or description, either language', () => {
  const items = [
    { id: 1, sku: 'EGG-30', name: { en: 'Farm eggs', hi: 'फार्म अंडे' }, description: { en: 'Tray of thirty', hi: '' } },
    { id: 2, sku: 'BRD-1', name: { en: 'Live bird', hi: 'जीवित मुर्गा' } },
  ];
  expect(filterProducts(items, '').map(p => p.id)).toEqual([1, 2]);
  expect(filterProducts(items, ' EGGS ').map(p => p.id)).toEqual([1]);
  expect(filterProducts(items, 'tray thirty').map(p => p.id)).toEqual([1]);
  expect(filterProducts(items, 'अंडे').map(p => p.id)).toEqual([1]);
  expect(filterProducts(items, 'brd-1').map(p => p.id)).toEqual([2]);
  expect(filterProducts(items, 'eggs bird')).toEqual([]);
});

test('quantity is positive decimal text with up to six places; a comma counts as a point', () => {
  expect(cleanQuantity(' 12 ')).toBe('12');
  expect(cleanQuantity('2,5')).toBe('2.5');
  expect(cleanQuantity('0.000001')).toBe('0.000001');
  for (const bad of ['', '0', '0.0', '-1', '1.1234567', 'abc', '1e3', '1.', '.5', '1234567890']) expect(cleanQuantity(bad)).toBeNull();
});

test('the shopping type is the only approved one, or the chosen approved one', () => {
  expect(shoppingType(['TRADER'], undefined)).toBe('TRADER');
  expect(shoppingType(['TRADER'], 'CUSTOMER')).toBe('TRADER');
  expect(shoppingType(['TRADER', 'CUSTOMER'], 'CUSTOMER')).toBe('CUSTOMER');
  expect(shoppingType(['TRADER', 'CUSTOMER'], 'SHOP_OWNER')).toBeNull();
  expect(shoppingType(['TRADER', 'CUSTOMER'], undefined)).toBeNull();
  expect(shoppingType(undefined, 'TRADER')).toBeNull();
});

test('the price query carries only what the person chose', () => {
  expect(priceQuery({ variantId: 'v', quantity: '2', unitCode: 'KG', customerType: 'TRADER' })).toEqual({ variantId: 'v', quantity: '2', unitCode: 'KG', customerType: 'TRADER' });
});

test('failures map to a text key', () => {
  expect(catalogueFailure(0)).toBe('network');
  expect(catalogueFailure(409, 'PRICE_NOT_AVAILABLE')).toBe('noPrice');
  expect(catalogueFailure(404)).toBe('gone');
  expect(catalogueFailure(403)).toBe('notAllowed');
  expect(catalogueFailure(422, 'VALIDATION_ERROR', [{ path: 'customerType', message: 'CUSTOMER_TYPE_REQUIRED' }])).toBe('chooseType');
  expect(catalogueFailure(422, 'VALIDATION_ERROR', [{ path: 'addressId', message: 'ADDRESS_REQUIRED' }])).toBe('noAddress');
  expect(catalogueFailure(422, 'VALIDATION_ERROR', [{ path: 'x', message: 'Y' }])).toBe('invalid');
  expect(catalogueFailure(500)).toBe('failed');
});
