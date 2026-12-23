import http from 'node:http';
// Product ids are 24 hex characters like the real ones: 'b0' + 22 digits (the number of the product).
// Customer ids are 24 hex characters too: 'c0' + 22 digits.
const CID = (n) => 'c0' + String(n).padStart(22, '0');
const P = (n) => 'b0' + String(n).padStart(22, '0');
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];
const STATUS = ['ACTIVE', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'];
const USERS = Array.from({ length: 30 }, (_, i) => ({
  id: 'u' + i,
  fullName: i % 7 === 0 ? 'प्रिया शर्मा ' + i : 'Staff Person ' + i,
  email: `staff${i}@example.test`,
  mobileMasked: '+91 ******' + String(1000 + i),
  managementRole: ROLES[i % 4],
  status: STATUS[i % 4],
  createdAt: new Date(Date.UTC(2026, 10, 1 + (i % 28), 5, 30)).toISOString(),
}));
USERS[10].status = 'ACTIVE'; // an active Assistant Manager to deactivate (the list tests do not depend on its status)
USERS[10].reportsToUserId = 'u1';
const userVersions = new Map(); // id -> version; every staff change bumps it
// Staff invitations (D-0188). A link lasts 24 hours; the stand-in "e-mails" nothing and keeps the last invited address for the claim.
const invites = new Map(); // Idempotency-Key -> the 201 body, so a replay answers the same
const neverActivated = new Set(); // ids invited but never activated: reactivating one returns it to PENDING_ACTIVATION
const linkEnds = new Map(); // id -> ISO time the current link ends
const claimable = { email: '', role: '', used: false }; // the person the good link below belongs to
// Staff password recovery (D-0189). The stand-in "e-mails" nothing; the page is tried with the tokens named in the route below.
const recovery = { resetUsed: false, asked: [] };
const oneDay = () => new Date(Date.now() + 24 * 3600 * 1000).toISOString();
const mfaReset = new Set(); // ids whose authenticator was reset in this run
// Two-step verification rule (D-0190). Super Admin and General Manager always use it and (in this stand-in) have an authenticator; the
// others start without. Only a Super Admin viewer is shown the two fields, as the real API does.
const mfaRules = new Map(); // id -> { required, enrolled }
const ruleOf = (u) =>
  mfaRules.get(u.id) ??
  (['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(u.managementRole)
    ? { required: true, enrolled: true }
    : { required: false, enrolled: false });
const withRule = (u, viewerRole) =>
  viewerRole === 'SUPER_ADMIN' ? { ...u, mfaRequired: ruleOf(u).required, mfaEnrolled: ruleOf(u).enrolled } : u;
const userBody = (u, viewerRole) => ({
  ...withRule(u, viewerRole),
  version: userVersions.get(u.id) ?? 1,
  updatedAt: '2026-12-10T06:00:00.000Z',
  ...(u.status === 'PENDING_ACTIVATION' && linkEnds.has(u.id) ? { activationExpiresAt: linkEnds.get(u.id) } : {}),
});
// CMS content (made-up): terms does not exist yet (the first save creates it); privacy has an earlier and a live version.
const cmsDocs = new Map([
  [
    'privacy',
    {
      version: 5,
      publishedCount: 2,
      draft: null,
      versions: [
        {
          number: 1,
          id: 'cv1',
          content: { en: 'Privacy notice, first text.', hi: '' },
          effectiveAt: '2026-11-01T05:00:00.000Z',
          publishedAt: '2026-11-01T05:00:00.000Z',
        },
        {
          number: 2,
          id: 'cv2',
          content: { en: 'Privacy notice, second text.\nSecond line.', hi: 'गोपनीयता सूचना, दूसरा पाठ।' },
          effectiveAt: '2026-12-01T05:00:00.000Z',
          publishedAt: '2026-12-01T05:00:00.000Z',
        },
      ],
    },
  ],
]);
const cmsResource = (key, content, version, status, extra = {}) => ({
  key,
  content,
  version,
  status,
  ...(content.hi.trim() === '' ? { missingTranslation: true } : {}),
  ...extra,
});
// Grievances and data-rights requests for the rights screens: g1 is open and overdue, g2 acknowledged, g3 resolved.
const rightsGr = new Map(
  [
    {
      id: 'g1',
      referenceNumber: 'GRV-2026-0001',
      title: 'Wrong weight on my order',
      description: 'I was charged for 12 kg but received less.',
      status: 'OPEN',
      dueAt: '2026-12-01T10:00:00.000Z',
      createdAt: '2026-11-28T09:00:00.000Z',
      escalationLevel: 1,
      version: 1,
      category: 'ORDER',
      priority: 'HIGH',
    },
    {
      id: 'g2',
      referenceNumber: 'GRV-2026-0002',
      title: 'Late reply to my ticket',
      description: 'Nobody answered for a week.',
      status: 'ACKNOWLEDGED',
      acknowledgedAt: '2026-12-05T10:00:00.000Z',
      complaintCopyIssuedAt: '2026-12-05T10:00:05.000Z',
      dueAt: '2027-01-04T10:00:00.000Z',
      createdAt: '2026-12-04T09:00:00.000Z',
      escalationLevel: 1,
      version: 2,
      category: 'SERVICE',
      priority: 'NORMAL',
    },
    {
      id: 'g3',
      referenceNumber: 'GRV-2026-0003',
      title: 'Price differed',
      description: 'Shown price was lower.',
      status: 'RESOLVED',
      resolution: 'Explained the pin-wise price; credit given on next order.',
      resolvedAt: '2026-12-02T10:00:00.000Z',
      createdAt: '2026-11-25T09:00:00.000Z',
      escalationLevel: 2,
      version: 4,
      category: 'PRICE',
      priority: 'LOW',
    },
  ].map((x) => [x.id, x]),
);
const rightsPriv = new Map(
  [
    {
      id: 'aa00000000000000000000p1',
      requestType: 'ERASURE',
      status: 'RECEIVED',
      receivedAt: '2026-12-10T09:00:00.000Z',
      dueAt: '2026-12-01T00:00:00.000Z',
      customerId: CID(1),
      legalHoldApplied: false,
      version: 1,
    },
    {
      id: 'aa00000000000000000000p2',
      requestType: 'ACCESS',
      status: 'IN_PROGRESS',
      receivedAt: '2026-12-08T09:00:00.000Z',
      customerId: CID(2),
      legalHoldApplied: false,
      version: 3,
    },
    {
      id: 'aa00000000000000000000p3',
      requestType: 'CORRECTION',
      status: 'FULFILLED',
      receivedAt: '2026-11-20T09:00:00.000Z',
      completedAt: '2026-11-22T09:00:00.000Z',
      outcomeSummary: 'Name corrected.',
      customerId: CID(3),
      legalHoldApplied: false,
      version: 4,
    },
  ].map((x) => [x.id, x]),
);
// Export jobs for the data centre screen: asking makes a QUEUED job, the next read PROCESSING, the one after READY.
const exportJobs = new Map();
const viewJob = (job) => {
  const j = { ...job };
  delete j.reads;
  return {
    ...j,
    ...(j.status === 'READY' ? { expiresAt: '2026-12-13T10:15:00.000Z', downloadUrl: 'http://stand-in/x' } : {}),
  };
};
const orderBoxes = new Map(); // one little state per order id, so each can be decided once
const boxOf = (id) => {
  // o10 starts approved and unpaid, o11 in processing, o12 on hold: the further order actions are tried on these.
  const seeded = { o10: 'PAYMENT_PENDING', o11: 'PROCESSING', o12: 'ON_HOLD', o13: 'PAYMENT_PENDING', o14: 'PAYMENT_PENDING' }[id];
  if (!orderBoxes.has(id))
    orderBoxes.set(id, {
      status: seeded ?? 'PENDING_APPROVAL',
      version: 3,
      reason: null,
      keys: new Set(),
      quantities: {},
      paid: id === 'o13',
    });
  return orderBoxes.get(id);
};
const orderBody = (id) => {
  const orderBox = boxOf(id);
  return {
    data: {
      id,
      orderNumber: `KPF-ORD-${String(id.replace(/\D/g, '')).padStart(12, '0')}`,
      status: orderBox.status,
      customerId: CID(1),
      customerName: 'Ravi Patel',
      customerBusinessName: 'Patel Chicken',
      pinCode: '455001',
      selectedCustomerType: 'TRADER',
      paymentStatus: orderBox.paid ? 'CAPTURED' : 'PENDING',
      lines: [
        {
          productId: P(1),
          productName: { en: 'Broiler chicken', hi: 'ब्रॉयलर चिकन' },
          quantity: orderBox.quantities[P(1)] ?? '12.5',
          unitCode: 'KG',
          unitPricePaise: 15000,
          discountPaise: 5000,
          gstRateBps: 500,
          lineTotalPaise: 182500,
        },
        {
          productId: P(2),
          productName: { en: 'Eggs tray', hi: 'अंडे की ट्रे' },
          quantity: orderBox.quantities[P(2)] ?? '3',
          unitCode: 'TRAY',
          unitPricePaise: 21000,
          discountPaise: 0,
          gstRateBps: 0,
          lineTotalPaise: 63000,
        },
      ],
      subtotalPaise: 250500,
      discountPaise: 5000,
      gstIncludedPaise: 8690,
      totalPaise: 245500,
      currency: 'INR',
      couponCodes: ['WELCOME5'],
      ...(['PENDING_APPROVAL', 'REJECTED'].includes(orderBox.status)
        ? {}
        : { approvedAt: '2026-12-10T11:30:00.000Z', approvedBy: { id: 'u1', displayName: 'Asha Verma' } }),
      ...(orderBox.reason ? { statusReason: orderBox.reason } : {}),
      createdAt: '2026-12-10T10:30:00.000Z',
      updatedAt: '2026-12-10T11:30:00.000Z',
      version: orderBox.version,
    },
    requestId: 'r',
  };
};
const regBoxes = new Map(); // one little state per registration id, so each can be decided once
const regOf = (id) => {
  if (!regBoxes.has(id)) regBoxes.set(id, { status: 'PENDING_APPROVAL', version: 2, reason: null, approved: [], keys: new Set() });
  return regBoxes.get(id);
};
const regBody = (id) => {
  const box = regOf(id);
  return {
    id,
    status: box.status,
    version: box.version,
    createdAt: '2026-12-09T08:15:00.000Z',
    updatedAt: '2026-12-10T08:15:00.000Z',
    marketingOwner: { id: 'u9', displayName: 'Meena Joshi', role: 'MARKETING' },
    customer: {
      id: 'c' + id,
      fullName: id === 'r1' ? 'सुनील वर्मा' : 'Ravi Patel',
      email: `customer-${id}@example.test`,
      mobileMasked: '+91 ******4821',
      businessName: 'Patel Chicken Centre',
      requestedCustomerTypes: ['TRADER', 'SHOP_OWNER'],
      approvedCustomerTypes: box.status === 'ACTIVE' ? box.approved : [],
      status: box.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING_APPROVAL',
      ...(box.reason ? { rejectionReason: box.reason } : {}),
      addresses: [
        {
          id: 'a1',
          addressLine1: '12 Market Road',
          villageCity: 'Dewas',
          district: 'Dewas',
          state: 'Madhya Pradesh',
          pinCode: '455001',
          contactPerson: 'Ravi Patel',
          contactMobileMasked: '+91 ******4821',
          isActive: true,
        },
      ],
      createdAt: '2026-12-09T08:15:00.000Z',
    },
    approvalHistory:
      box.status === 'PENDING_APPROVAL'
        ? []
        : [
            {
              decision: box.status === 'ACTIVE' ? 'APPROVED' : 'REJECTED',
              actor: { id: 'u1', displayName: 'Asha Verma', role: 'GENERAL_MANAGER' },
              at: '2026-12-10T09:00:00.000Z',
              ...(box.reason ? { reason: box.reason } : {}),
            },
          ],
  };
};
const AUDIT = Array.from({ length: 40 }, (_, i) => ({
  id: 'ae' + i,
  actor:
    i % 5 === 0
      ? { id: 'system', displayName: 'SYSTEM' }
      : { id: 'u1', displayName: 'Asha Verma', role: i % 2 ? 'GENERAL_MANAGER' : 'SUPER_ADMIN' },
  action: i % 3 === 0 ? 'orders.approve' : i % 3 === 1 ? 'SETTING_CHANGED' : 'onboarding.reject',
  module: i % 3 === 0 ? 'orders' : i % 3 === 1 ? 'settings' : 'onboarding',
  recordId: 'rec' + i,
  ...(i % 4 === 0 ? {} : { oldValueHash: 'a'.repeat(63) + String(i % 10) }),
  ...(i % 4 === 3 ? {} : { newValueHash: i % 6 === 0 ? 'a'.repeat(63) + String(i % 10) : 'b'.repeat(63) + String(i % 10) }),
  ...(i % 2 ? { ipAddressMasked: '203.0.113.x' } : {}),
  ...(i % 2 ? { deviceIdHash: 'c'.repeat(64) } : {}),
  ...(i % 3 === 2 ? { reason: 'Address could not be confirmed.' } : {}),
  occurredAt: new Date(Date.UTC(2026, 11, 10, 10, 0) - i * 3600 * 1000 * 5).toISOString(), // newest first, five hours apart
  requestId: 'req-' + i,
}));
const ticketBoxes = new Map(); // one little state per ticket id, so the actions change what the next read shows
const tBox = (id) => {
  if (!ticketBoxes.has(id))
    ticketBoxes.set(id, {
      status: 'ASSIGNED',
      level: 1,
      assignee: { id: 'u1', displayName: 'Asha Verma' },
      messages: [
        { id: 'm1', authorType: 'CUSTOMER', body: 'Any update?', createdAt: '2026-12-10T10:40:00.000Z' },
        { id: 'm2', authorType: 'STAFF', body: 'We are checking the weighing record.', createdAt: '2026-12-10T11:00:00.000Z' },
      ],
    });
  return ticketBoxes.get(id);
};
const ticketOf = (id, box) => ({
  id,
  title: 'Ticket about order 1',
  description: 'My order was short by two kilograms.\nPlease check <b>this</b>.',
  category: 'ORDER',
  status: box.status,
  priority: 'HIGH',
  customerId: CID(1),
  customerName: 'Ravi Patel',
  customerBusinessName: 'Patel Chicken',
  orderId: 'o4',
  ...(box.assignee ? { assignee: box.assignee } : {}),
  escalationLevel: box.level,
  createdAt: '2026-12-10T10:30:00.000Z',
  updatedAt: '2026-12-10T10:30:00.000Z',
});
const CATEGORIES = [
  { id: '0c0000000000000000000001', code: 'BROILER', name: { en: 'Broiler', hi: 'ब्रॉयलर' }, sortOrder: 0, status: 'PUBLISHED', version: 1 },
  { id: '0c0000000000000000000002', code: 'EGGS', name: { en: 'Eggs', hi: 'अंडे' }, sortOrder: 1, status: 'DRAFT', version: 1 },
];
// Units and the "recent authenticator check" for the catalogue editing screens (made-up state; the real API checks all of it).
const UNITS = [
  { id: '0e0000000000000000000001', code: 'KG', name: { en: 'Kilogram', hi: 'किलोग्राम' }, precision: 3, isActive: true, version: 1 },
  { id: '0e0000000000000000000002', code: 'BIRD', name: { en: 'Bird', hi: 'पक्षी' }, precision: 0, isActive: true, version: 1 },
];
const stepUp = { fresh: false }; // set by a good re-authentication, used up by one critical action
const stepUpNeeded = (res) => send(res, 403, { code: 'STEP_UP_REQUIRED', status: 403, meta: { stepUpTier: 'critical' } });
const prodEdits = new Map(); // what a staff edit stored over the made-up product
let createdCount = 0;
const prodBoxes = new Map(); // state per product id: p0..p29; p4 can never be published (the stand-in lists what is missing)
const prodBox = (id) => {
  if (!prodBoxes.has(id)) prodBoxes.set(id, { status: Number(id.slice(2)) % 3 === 0 ? 'PUBLISHED' : 'DRAFT', version: 4 });
  return prodBoxes.get(id);
};
// Stock (made-up data). Balances for p0..p27 (p5 and p9 are empty), 30 movements, three exceptions.
const BALANCES = Array.from({ length: 28 }, (_, i) => ({
  locationCode: 'CENTRAL',
  productId: P(i),
  ...(i === 3 ? { variantId: '0f0000000000000000000001' } : {}),
  unitCode: 'KG',
  onHandQuantity: i === 5 || i === 9 ? '0' : i === 2 ? '1234567.500' : String(20 + i) + '.250',
  availableQuantity: i === 5 || i === 9 ? '0' : i === 2 ? '1234567.500' : String(20 + i) + '.250',
  unavailable: i === 5 || i === 9,
  updatedAt: '2026-12-09T10:00:00.000Z',
  version: 1,
}));
const LOC = { name: '', address: '', validated: false, version: 0 };
const OPENED = new Set(BALANCES.map((x) => `${x.productId}:${x.variantId ?? ''}`)); // these products already have opening stock
const adjBody = (a) => ({ ...a, unitCode: 'KG' });
const ADJ = [
  {
    id: 'ad1',
    productId: P(1),
    quantityDelta: '-3.5',
    reason: 'Spoiled in the cold room',
    status: 'PENDING_APPROVAL',
    createdBy: { id: 'u5', displayName: 'Meena Joshi', role: 'GENERAL_MANAGER' },
    version: 1,
  },
  {
    id: 'ad2',
    productId: P(4),
    quantityDelta: '2',
    reason: 'Counted two extra',
    status: 'PENDING_APPROVAL',
    createdBy: { id: 'u1', displayName: 'Asha Verma', role: 'SUPER_ADMIN' },
    version: 1,
  },
  {
    id: 'ad3',
    productId: P(6),
    quantityDelta: '-9999999',
    reason: 'Wrote off by mistake',
    status: 'PENDING_APPROVAL',
    createdBy: { id: 'u5', displayName: 'Meena Joshi', role: 'GENERAL_MANAGER' },
    version: 1,
  },
  {
    id: 'ad0',
    productId: P(2),
    quantityDelta: '1.5',
    reason: 'Earlier correction',
    status: 'POSTED',
    createdBy: { id: 'u5', displayName: 'Meena Joshi', role: 'GENERAL_MANAGER' },
    approvedBy: { id: 'u1', displayName: 'Asha Verma', role: 'SUPER_ADMIN' },
    postedAt: '2026-12-08T10:00:00.000Z',
    version: 3,
  },
];
const ADJ_KEYS = new Map();
const U5 = { id: 'u5', displayName: 'Meena Joshi', role: 'GENERAL_MANAGER' };
const U1 = { id: 'u1', displayName: 'Asha Verma', role: 'SUPER_ADMIN' };
const COUNTS = [
  {
    id: 'sc1',
    status: 'SUBMITTED',
    countedAt: '2026-12-11T06:30:00.000Z',
    lines: [
      { productId: P(0), unitCode: 'KG', countedQuantity: '10' },
      { productId: P(1), unitCode: 'KG', countedQuantity: '3.2' },
    ],
    createdBy: U5,
    version: 2,
  },
  {
    id: 'sc2',
    status: 'SUBMITTED',
    countedAt: '2026-12-11T07:30:00.000Z',
    lines: [{ productId: P(2), unitCode: 'KG', countedQuantity: '5' }],
    createdBy: U1,
    version: 2,
  },
  {
    id: 'sc5',
    status: 'SUBMITTED',
    countedAt: '2026-12-11T08:30:00.000Z',
    lines: [{ productId: P(5), unitCode: 'KG', countedQuantity: '0' }],
    createdBy: U5,
    version: 2,
    tooMuch: true,
  },
  {
    id: 'sc3',
    status: 'DRAFT',
    countedAt: '2026-12-10T06:30:00.000Z',
    lines: [{ productId: P(3), unitCode: 'KG', countedQuantity: '0' }],
    createdBy: U1,
    version: 1,
  },
  {
    id: 'sc4',
    status: 'RECONCILED',
    countedAt: '2026-12-09T06:30:00.000Z',
    lines: [{ productId: P(4), unitCode: 'KG', countedQuantity: '8', expectedQuantity: '9.5', varianceQuantity: '-1.5' }],
    createdBy: U5,
    approvedBy: U1,
    reconciledAt: '2026-12-09T09:00:00.000Z',
    version: 3,
  },
];
const COUNT_KEYS = new Map();

const RECEIPT_KEYS = new Map();
const RECEIPT_LOST = new Set();
const MOVE_TYPES = ['OPENING_BALANCE', 'RECEIPT', 'SALE_ISSUE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'COUNT_VARIANCE'];
const MOVEMENTS = Array.from({ length: 30 }, (_, i) => {
  const type = MOVE_TYPES[i % 6];
  const negative = type === 'SALE_ISSUE' || type === 'ADJUSTMENT_OUT';
  return {
    id: 'm' + String(i).padStart(2, '0'),
    productId: P(i % 4),
    ...(i % 4 === 3 ? { variantId: '0f0000000000000000000001' } : {}),
    movementType: type,
    quantity: (negative ? '-' : '') + (5 + i) + '.000',
    unitCode: 'KG',
    ...(type === 'SALE_ISSUE' ? { referenceType: 'ORDER', referenceId: 'o' + i } : {}),
    ...(type.startsWith('ADJUSTMENT')
      ? {
          reason: 'Damaged in storage',
          createdBy: { id: 'u1', displayName: 'Asha Verma', role: 'GENERAL_MANAGER' },
          approvedBy: { id: 'u2', displayName: 'Ravi Kumar', role: 'SUPER_ADMIN' },
        }
      : {}),
    postedAt: new Date(Date.UTC(2026, 11, 9, 12, 0) - i * 3600 * 1000 * 5).toISOString(),
  };
});
const EXCEPTIONS = [
  {
    id: 'x1',
    orderId: 'o1',
    orderLineId: 'ol1',
    productId: P(1),
    requiredQuantity: '12.000',
    availableQuantity: '4.500',
    unitCode: 'KG',
    status: 'OPEN',
    createdAt: '2026-12-09T09:00:00.000Z',
    version: 1,
  },
  {
    id: 'x2',
    orderId: 'o2',
    orderLineId: 'ol2',
    productId: P(3),
    variantId: '0f0000000000000000000001',
    requiredQuantity: '3',
    availableQuantity: '0',
    unitCode: 'KG',
    status: 'OPEN',
    createdAt: '2026-12-08T09:00:00.000Z',
    version: 1,
  },
  {
    id: 'x3',
    orderId: 'o3',
    productId: P(2),
    requiredQuantity: '8.000',
    availableQuantity: '2.000',
    unitCode: 'KG',
    status: 'RESOLVED',
    resolution: 'ADJUST_AND_FULFIL',
    createdAt: '2026-12-07T09:00:00.000Z',
    resolvedAt: '2026-12-07T15:00:00.000Z',
    version: 2,
  },
];

// Customers (made-up data). c0 is active with two addresses; c1 waits for approval; c2 was rejected; c3 is suspended.
const CUSTOMERS = Array.from({ length: 30 }, (_, i) => ({
  id: CID(i),
  fullName: i === 0 ? 'Ramesh Patel' : 'Customer ' + i,
  email: 'customer' + i + '@example.test',
  mobileMasked: '98XXXXXX' + String(10 + i),
  businessName: i % 3 === 0 ? 'Patel Poultry Mart ' + i : undefined,
  requestedCustomerTypes: i % 2 ? ['RESTAURANT'] : ['TRADER', 'SHOP_OWNER'],
  ...(i === 0
    ? {
        approvedCustomerTypes: ['TRADER'],
        pricingClassId: 'pc1',
        approvedAt: '2026-12-02T09:00:00.000Z',
        approvedBy: { id: 'u2', displayName: 'Ravi Kumar', role: 'SUPER_ADMIN' },
      }
    : {}),
  status: i === 0 ? 'ACTIVE' : i === 2 ? 'REJECTED' : i === 3 ? 'SUSPENDED' : i < 8 ? 'PENDING_APPROVAL' : 'ACTIVE',
  ...(i === 2 ? { rejectionReason: 'The business address could not be confirmed.' } : {}),
  ...(i > 7 ? { approvedCustomerTypes: i % 2 ? ['RESTAURANT'] : ['SHOP_OWNER'] } : {}),
  addresses:
    i === 0
      ? [
          {
            id: 'a1',
            addressLine1: 'Shop 4, Main Market',
            villageCity: 'Dewas',
            district: 'Dewas',
            state: 'Madhya Pradesh',
            pinCode: '455001',
            businessName: 'Patel Poultry Mart 0',
            contactPerson: 'Ramesh Patel',
            contactMobileMasked: '98XXXXXX10',
            isDefault: true,
            isActive: true,
          },
          {
            id: 'a2',
            addressLine1: 'Old godown road',
            landmark: 'Near the water tank',
            villageCity: 'Dewas',
            district: 'Dewas',
            state: 'Madhya Pradesh',
            pinCode: '455001',
            isDefault: false,
            isActive: false,
          },
        ]
      : [],
  createdAt: new Date(Date.UTC(2026, 10, 1 + i, 6, 0)).toISOString(),
  version: 1,
}));
const CUSTOMER_HIDDEN = new Map(); // what a staff edit stored but the API does not return

const prodBody = (id) => {
  const n = Number(id.slice(2));
  const box = prodBox(id);
  return {
    id,
    sku: 'SKU-' + String(n).padStart(4, '0'),
    name: { en: 'Broiler chicken ' + n, hi: n === 1 ? 'ब्रॉयलर चिकन' : 'ब्रॉयलर चिकन ' + n },
    description: { en: 'Fresh dressed chicken.', hi: 'ताज़ा साफ़ किया हुआ चिकन।' },
    categoryId: n % 2 ? '0c0000000000000000000002' : '0c0000000000000000000001',
    unitId: '0e0000000000000000000001',
    unitCode: 'KG',
    variants:
      n % 2
        ? [
            {
              id: '0f0000000000000000000001',
              code: 'WHOLE',
              name: { en: 'Whole', hi: 'पूरा' },
              attributes: { cut: 'whole' },
              unitCode: 'KG',
              isActive: true,
            },
            { id: '0f0000000000000000000002', code: 'CURRY', name: { en: 'Curry cut', hi: 'करी कट' }, unitCode: 'KG', isActive: true },
          ]
        : [],
    visibility: 'VISIBLE',
    status: box.status,
    serviceability: {
      pinCodeIds: n === 4 ? [] : ['0a0000000000000000000001', '0a0000000000000000000002'],
      customerTypes: n === 4 ? [] : ['TRADER', 'SHOP_OWNER'],
    },
    imageAssetIds: [],
    ...(n === 4 ? {} : { taxCode: '0207', gstRateBps: 500 }),
    ...(box.status === 'PUBLISHED' ? { publishedAt: '2026-12-09T09:00:00.000Z' } : {}),
    ...(prodEdits.get(id) ?? {}),
    version: box.version,
  };
};
const GEO = [
  { id: 'g1', level: 'STATE', code: 'MP', name: { en: 'Madhya Pradesh', hi: 'मध्य प्रदेश' }, status: 'ACTIVE', sortOrder: 0, version: 1 },
  { id: 'g2', level: 'STATE', code: 'MH', name: { en: 'Maharashtra', hi: 'महाराष्ट्र' }, status: 'ACTIVE', sortOrder: 0, version: 1 },
  {
    id: 'g3',
    level: 'DISTRICT',
    parentId: 'g1',
    code: 'DEWAS',
    name: { en: 'Dewas', hi: 'देवास' },
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
  },
  {
    id: 'g4',
    level: 'DISTRICT',
    parentId: 'g1',
    code: 'INDORE',
    name: { en: 'Indore', hi: 'इंदौर' },
    status: 'ACTIVE',
    sortOrder: 1,
    version: 1,
  },
  {
    id: 'g5',
    level: 'TALUKA',
    parentId: 'g3',
    code: 'DEWAS-T',
    name: { en: 'Dewas', hi: 'देवास' },
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
  },
  {
    id: 'g6',
    level: 'VILLAGE_CITY',
    parentId: 'g5',
    code: 'DEWAS-C',
    name: { en: 'Dewas city', hi: 'देवास शहर' },
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
  },
  {
    id: '0a0000000000000000000001',
    level: 'PIN_CODE',
    parentId: 'g6',
    code: '455001',
    name: { en: '455001', hi: '४५५००१' },
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
  },
  {
    id: '0a0000000000000000000002',
    level: 'PIN_CODE',
    parentId: 'g6',
    code: '455003',
    name: { en: '455003', hi: '४५५००३' },
    status: 'ACTIVE',
    sortOrder: 1,
    version: 1,
  },
];
// Pricing (made-up data). Classes and rules; the rule status is worked out from the clock, as the real API does.
// Offers (coupons), made-up data. Offer 1 is live (new customers, 10%), offer 2 is an incomplete draft, offer 3 ended in 2025.
const KID = (n) => '1c' + String(n).padStart(22, '0');
const AID = (n) => '1a' + String(n).padStart(22, '0');
const COUPONS = [
  {
    id: KID(1),
    name: { en: 'Welcome offer', hi: 'स्वागत ऑफ़र' },
    code: 'WELCOME10',
    discountType: 'PERCENTAGE',
    discountValue: 1000,
    targeting: { customerTypes: [], customerIds: [], pinCodeIds: [], newUsersOnly: true },
    validFrom: '2020-01-01T00:00:00.000Z',
    validUntil: '2099-12-31T00:00:00.000Z',
    status: 'PUBLISHED',
    usageLimit: 100,
    perCustomerLimit: 1,
    maxDiscountPaise: 20000,
    productIds: [],
    stackingPolicy: 'STACKABLE',
    redeemedCount: 3,
    createdByRole: 'SUPER_ADMIN',
    version: 2,
  },
  {
    id: KID(2),
    name: { en: 'Festive 50', hi: 'त्योहार 50' },
    discountType: 'FIXED_AMOUNT',
    discountValue: 5000,
    targeting: { customerTypes: ['TRADER'], customerIds: [], pinCodeIds: [], newUsersOnly: false },
    status: 'DRAFT',
    productIds: [],
    redeemedCount: 0,
    createdByRole: 'GENERAL_MANAGER',
    version: 1,
  },
  {
    id: KID(3),
    name: { en: 'Old Diwali offer', hi: 'पुराना दीवाली ऑफ़र' },
    code: 'DIWALI25',
    discountType: 'PRODUCT_SPECIFIC',
    discountValue: 500,
    targeting: { customerTypes: ['SHOP_OWNER'], customerIds: [], pinCodeIds: [], newUsersOnly: false },
    validFrom: '2025-10-01T00:00:00.000Z',
    validUntil: '2025-11-01T00:00:00.000Z',
    status: 'PUBLISHED',
    usageLimit: 50,
    perCustomerLimit: 2,
    maxDiscountPaise: 10000,
    productIds: [P(1)],
    stackingPolicy: 'EXCLUSIVE',
    redeemedCount: 12,
    createdByRole: 'SUPER_ADMIN',
    version: 3,
  },
];
// Pictures and advertisements, made-up data. The real API holds a file in three steps (intent, bytes, complete); the stand-in keeps only
// the status of each. Every picture it serves is the same small green PNG.
const ASSET = (n) => '5a' + String(n).padStart(22, '0');
const ADID = (n) => 'ad' + String(n).padStart(22, '0');
const BANNER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAUAAAABkCAIAAAB4uH5pAAAA7klEQVR42u3TQQkAAAwDsTqZpEmZ/990FAJRcHCZW6BUJAADAwYGDAwGBgwMGBgwMBgYMDBgYDAwYGDAwICBwcCAgQEDAwYGAwMGBgwMBgYMDBgYMDAYGDAwYGDAwGBgwMCAgcHAgIEBAwMGBgMDBgYMDAZWAQwMGBgwMBgYMDBgYMDAYGDAwICBwcCAgQEDAwYGAwMGBgwMGBgMDBgYMDAYGDAwYGDAwGBgwMCAgQEDg4EBAwMGBgMDBgYMDBgYDAwYGDAwGBgwMGBgwMBgYMDAgIEBA4OBAQMDBgYDAwYGDAwYGAwMGBgwMGBg6PcTHO9GSDV20QAAAABJRU5ErkJggg==',
  'base64',
);
const ASSETS = new Map([
  [ASSET(1), { status: 'AVAILABLE' }],
  [ASSET(2), { status: 'AVAILABLE' }],
]);
let assetCount = 10;
const ADS = [
  {
    id: ADID(1),
    title: { en: 'Welcome campaign', hi: 'स्वागत अभियान' },
    description: { en: 'New here? Take 10% off your first order.', hi: 'नए हैं? पहले ऑर्डर पर 10% की छूट।' },
    imageAssetId: ASSET(1),
    targeting: { customerTypes: [], customerIds: [], pinCodeIds: [] },
    startsAt: '2026-12-01T04:00:00.000Z',
    endsAt: '2099-12-31T00:00:00.000Z',
    cta: { label: { en: 'See the offer', hi: 'ऑफ़र देखें' }, destinationType: 'OFFER', destinationId: KID(1) },
    state: 'PUBLISHED',
    version: 4,
  },
  {
    id: ADID(2),
    title: { en: 'Seasonal offer', hi: 'मौसमी ऑफ़र' },
    imageAssetId: ASSET(2),
    targeting: { customerTypes: ['RESTAURANT'], customerIds: [], pinCodeIds: [] },
    cta: { label: { en: 'Open the app page', hi: 'ऐप का पन्ना खोलें' }, destinationType: 'INTERNAL_PAGE' },
    state: 'DRAFT',
    version: 1,
  },
  {
    id: ADID(3),
    title: { en: 'Old Diwali banner', hi: 'पुराना दीवाली बैनर' },
    imageAssetId: ASSET(1),
    targeting: { customerTypes: ['SHOP_OWNER'], customerIds: [], pinCodeIds: [] },
    startsAt: '2025-10-01T00:00:00.000Z',
    endsAt: '2025-11-01T00:00:00.000Z',
    cta: { label: { en: 'See the product', hi: 'उत्पाद देखें' }, destinationType: 'PRODUCT', destinationId: P(3) },
    state: 'PUBLISHED',
    version: 3,
  },
  {
    id: ADID(4),
    title: { en: 'Paused winter banner', hi: 'रुका हुआ सर्दी बैनर' },
    imageAssetId: ASSET(2),
    targeting: { customerTypes: ['TRADER'], customerIds: [], pinCodeIds: [] },
    startsAt: '2026-12-05T04:00:00.000Z',
    endsAt: '2099-06-30T00:00:00.000Z',
    cta: { label: { en: 'See the offer', hi: 'ऑफ़र देखें' }, destinationType: 'OFFER', destinationId: KID(1) },
    state: 'PAUSED',
    version: 5,
  },
  {
    id: ADID(5),
    title: { en: 'Ready banner', hi: 'तैयार बैनर' },
    imageAssetId: ASSET(1),
    targeting: { customerTypes: ['CUSTOMER'], customerIds: [], pinCodeIds: [] },
    startsAt: '2098-01-01T04:00:00.000Z',
    endsAt: '2098-02-01T04:00:00.000Z',
    cta: { label: { en: 'See the offer', hi: 'ऑफ़र देखें' }, destinationType: 'OFFER', destinationId: KID(1) },
    state: 'DRAFT',
    version: 2,
  },
];
let adCount = 10;
const adStatus = (a) => {
  if (a.state !== 'PUBLISHED') return a.state;
  const now = Date.now();
  if (a.endsAt && Date.parse(a.endsAt) <= now) return 'EXPIRED';
  if (a.startsAt && Date.parse(a.startsAt) > now) return 'SCHEDULED';
  return 'ACTIVE';
};
const adBody = (a) => {
  const { state, ...rest } = a;
  void state;
  return { ...rest, status: adStatus(a) };
};
// What the real API lists when a banner cannot be published yet (apps/api/src/services/ad-service.js, publishBlockers).
function adBlockers(a) {
  const e = [];
  if (!a.startsAt) e.push({ path: 'startsAt', message: 'START_REQUIRED' });
  if (!a.endsAt) e.push({ path: 'endsAt', message: 'END_REQUIRED' });
  else if (Date.parse(a.endsAt) <= Date.now()) e.push({ path: 'endsAt', message: 'END_IN_PAST' });
  if (ASSETS.get(a.imageAssetId)?.status !== 'AVAILABLE') e.push({ path: 'imageAssetId', message: 'IMAGE_NOT_AVAILABLE' });
  if (!a.cta.destinationId) e.push({ path: 'cta.destinationId', message: 'DESTINATION_REQUIRED' });
  return e;
}
const ASSIGNMENTS = [
  {
    id: AID(1),
    couponId: KID(1),
    customerId: CID(0),
    status: 'ACTIVE',
    assignedBy: { id: 'u2', displayName: 'Ravi Kumar', role: 'SUPER_ADMIN' },
    assignedAt: '2026-12-05T10:00:00.000Z',
  },
  {
    id: AID(2),
    couponId: KID(1),
    customerId: CID(9),
    status: 'REVOKED',
    assignedBy: { id: 'u2', displayName: 'Ravi Kumar', role: 'SUPER_ADMIN' },
    assignedAt: '2026-12-04T10:00:00.000Z',
    revokedAt: '2026-12-06T10:00:00.000Z',
    revokedBy: { id: 'u2', displayName: 'Ravi Kumar', role: 'SUPER_ADMIN' },
    revokeReason: 'Given by mistake',
  },
];
let couponCount = 10;
const couponBody = (c) => ({
  ...c,
  status: c.status === 'PUBLISHED' && c.validUntil && Date.parse(c.validUntil) <= Date.now() ? 'EXPIRED' : c.status,
});
// What the real API lists when a draft cannot be published yet (apps/api/src/services/coupon-rules.js, publishBlockers).
function couponBlockers(c) {
  const e = [];
  if (!['PERCENTAGE', 'FIXED_AMOUNT', 'PRODUCT_SPECIFIC'].includes(c.discountType)) e.push('TYPE_NOT_SUPPORTED_YET');
  else if (!Number.isInteger(c.discountValue)) e.push('VALUE_REQUIRED');
  if (c.discountType === 'PRODUCT_SPECIFIC' && c.productIds.length === 0) e.push('PRODUCTS_REQUIRED');
  if (!c.validFrom) e.push('START_REQUIRED');
  if (!c.validUntil) e.push('END_REQUIRED');
  else if (Date.parse(c.validUntil) <= Date.now()) e.push('ALREADY_ENDED');
  if (!Number.isInteger(c.usageLimit)) e.push('TOTAL_CAP_REQUIRED');
  if (!Number.isInteger(c.perCustomerLimit)) e.push('PER_CUSTOMER_CAP_REQUIRED');
  if (!Number.isInteger(c.maxDiscountPaise)) e.push('MAX_DISCOUNT_REQUIRED');
  if (!c.code) e.push('CODE_REQUIRED');
  if (!c.stackingPolicy) e.push('STACKING_POLICY_REQUIRED');
  const g = c.targeting;
  if (g.customerTypes.length + g.customerIds.length + g.pinCodeIds.length === 0 && !g.newUsersOnly) e.push('TARGETING_REQUIRED');
  return e;
}

const PRICING_CLASSES = [
  { id: '0b0000000000000000000001', code: 'WHOLESALE', name: { en: 'Wholesale', hi: 'थोक' }, status: 'ACTIVE', version: 1 },
  { id: '0b0000000000000000000002', code: 'RETAIL', name: { en: 'Retail', hi: 'खुदरा' }, status: 'INACTIVE', version: 1 },
];
const CLASS_DEFAULTS = [
  {
    pinCodeId: '0a0000000000000000000001',
    customerType: 'TRADER',
    pricingClassId: '0b0000000000000000000001',
    updatedAt: '2026-12-02T05:00:00.000Z',
  },
];
const RULES = [
  {
    id: '0d0000000000000000000001',
    productId: P(1),
    customerType: 'TRADER',
    pinCodeId: '0a0000000000000000000001',
    pricingClassId: '0b0000000000000000000001',
    unitCode: 'KG',
    unitPricePaise: 25050,
    effectiveFrom: '2020-01-01T00:00:00.000Z',
    state: 'PUBLISHED',
    version: 2,
  },
  {
    id: '0d0000000000000000000002',
    productId: P(1),
    customerType: 'SHOP_OWNER',
    pinCodeId: '0a0000000000000000000001',
    unitCode: 'KG',
    quantitySlabs: [
      { minimumQuantity: '1', maximumQuantity: '10', unitPricePaise: 26000 },
      { minimumQuantity: '10', unitPricePaise: 25500 },
    ],
    effectiveFrom: '2099-01-01T00:00:00.000Z',
    state: 'PUBLISHED',
    version: 2,
  },
  {
    id: '0d0000000000000000000003',
    productId: P(3),
    customerType: 'TRADER',
    pinCodeId: '0a0000000000000000000002',
    unitCode: 'KG',
    unitPricePaise: 19900,
    effectiveFrom: '2099-06-01T00:00:00.000Z',
    effectiveTo: '2099-12-01T00:00:00.000Z',
    state: 'DRAFT',
    version: 1,
  },
  {
    // a draft whose start time has already passed: it cannot be published as it is
    id: '0d0000000000000000000004',
    productId: P(1),
    customerType: 'TRADER',
    pinCodeId: '0a0000000000000000000002',
    unitCode: 'KG',
    unitPricePaise: 24000,
    effectiveFrom: '2020-02-01T00:00:00.000Z',
    state: 'DRAFT',
    version: 1,
  },
];
const ruleStatus = (r) => {
  if (r.state !== 'PUBLISHED') return r.state;
  const now = Date.now();
  if (r.effectiveTo && now >= Date.parse(r.effectiveTo)) return 'EXPIRED';
  return now < Date.parse(r.effectiveFrom) ? 'SCHEDULED' : 'ACTIVE';
};
const ruleBody = (r) => {
  const { state, ...rest } = r;
  void state;
  return { ...rest, status: ruleStatus(r) };
};
const geoErrors = (b, isPatch) => {
  const out = [];
  if (!b.name || !b.name.en || !b.name.hi) out.push('NAME_NOT_VALID');
  if (b.level === 'PIN_CODE' ? !/^[1-9]\d{5}$/.test(b.code ?? '') : !/^[A-Za-z0-9_-]{1,20}$/.test(b.code ?? ''))
    out.push(b.level === 'PIN_CODE' ? 'PIN_CODE_NOT_VALID' : 'CODE_NOT_VALID');
  if (!isPatch && b.level !== 'STATE' && !GEO.find((g) => g.id === b.parentId)) out.push('PARENT_NOT_FOUND');
  return out;
};
const settingBox = { value: null, version: 0 };
const settingBody = () => ({
  data: {
    key: 'LOW_STOCK_THRESHOLD',
    value: { quantity: settingBox.value },
    version: settingBox.version,
    updatedAt: '2026-12-10T10:30:00.000Z',
  },
  requestId: 'r',
});
// Saved notification set-up (stand-in): templates by 'EVENT|CHANNEL|lang', the routing table and the provider rows.
const notify = {
  templates: new Map(),
  routing: null,
  routingVersion: 1,
  providers: { PUSH: { enabled: false, version: 0 }, EMAIL: { enabled: false, version: 0 } },
};
const NOTIFY_EVENTS = {
  ACCOUNT_APPROVED: ['customerName'],
  ORDER_PLACED: ['customerName', 'orderNumber'],
  ORDER_APPROVED: ['customerName', 'orderNumber', 'amount'],
  LOW_STOCK_ALERT: ['productName', 'quantity'],
};
const IMPORT_JOBS = new Map();
const IMPORT_POSTED = new Set();
// The farm location gate for opening stock: the first commit is refused until a test turns this on (GET /__test/location).
const IMPORT_LOCATION = { validated: false };
const kpiPrefs = { ids: null, version: 0 }; // this person's saved dashboard cards (stand-in)
const session = (role) => ({ user: { id: 'u1' }, accessToken: 'SECRETTOKEN_ROLE_' + role, expiresInSeconds: 3600 });
http
  .createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      console.log(req.method, req.url);
      const role = req.headers.cookie?.match(/ROLE_(\w+)/)?.[1];
      if (url.pathname === '/__test/expire-step-up') {
        // test helper only (the real API has no such route): makes the next critical action ask for the authenticator code again
        stepUp.fresh = false;
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/__test/enroll') {
        // test helper only: the person has set up an authenticator (as the real flow would after their next sign-in)
        const id = url.searchParams.get('id');
        const u = USERS.find((x) => x.id === id);
        if (!u) return send(res, 404, {});
        mfaRules.set(id, { ...ruleOf(u), enrolled: true });
        mfaReset.delete(id); // a new authenticator can be reset again
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/__test/location') {
        // test helper only: the farm location becomes validated, so opening stock can be posted
        IMPORT_LOCATION.validated = true;
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/v1/auth/admin/login') {
        const { password } = JSON.parse(b);
        if (password === 'bad') return send(res, 401, { code: 'INVALID_CREDENTIALS', status: 401 });
        if (password === 'mfa')
          return send(res, 200, {
            data: { resultType: 'MFA_CHALLENGE', challenge: { challengeId: 'c1', methods: ['TOTP'], expiresAt: 'x' } },
          });
        if (password === 'setup')
          return send(
            res,
            200,
            { data: { resultType: 'AUTHENTICATED', session: { ...session('SUPER_ADMIN'), activationOnly: true } } },
            { 'x-csrf-token': 'csrf-value-0123456789' },
          );
        return send(
          res,
          200,
          { data: { resultType: 'AUTHENTICATED', session: session('SUPER_ADMIN') } },
          { 'x-csrf-token': 'csrf-value-0123456789' },
        );
      }
      if (url.pathname.startsWith('/api/v1/admin/imports')) {
        if (!role) return send(res, 401, {});
        if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const parts = url.pathname.split('/').slice(4); // imports, id, action
        const asRes = (j, token) => ({
          id: j.id,
          type: 'OPENING_STOCK',
          importType: 'OPENING_STOCK',
          fileAssetId: j.fileAssetId,
          status: j.status,
          createdAt: j.createdAt,
          ...(j.rowCount === undefined ? {} : { rowCount: j.rowCount, validRows: j.validRows, rejectedRows: j.rejectedRows }),
          ...(j.committedRows === undefined ? {} : { committedRows: j.committedRows }),
          ...(j.errors?.length ? { errors: j.errors } : {}),
          ...(token ? { validationToken: token } : {}),
        });
        if (parts.length === 1 && req.method === 'GET')
          return send(res, 200, { items: [...IMPORT_JOBS.values()].reverse().map((j) => asRes(j)), nextCursor: null, requestId: 'r' });
        if (parts.length === 1 && req.method === 'POST') {
          const sent = JSON.parse(b || '{}');
          if (sent.importType !== 'OPENING_STOCK') return send(res, 422, { code: 'IMPORT_TYPE_NOT_AVAILABLE', status: 422 });
          if (!ASSETS.get(sent.fileAssetId)?.csv) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          const j = {
            id: 'ab' + String(IMPORT_JOBS.size + 1).padStart(22, '0'),
            fileAssetId: sent.fileAssetId,
            status: 'UPLOADED',
            createdAt: new Date().toISOString(),
          };
          IMPORT_JOBS.set(j.id, j);
          return send(res, 202, { data: asRes(j), requestId: 'r' });
        }
        const j = IMPORT_JOBS.get(parts[1]);
        if (!j) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (parts.length === 2) return send(res, 200, { data: asRes(j), requestId: 'r' });
        const sent = JSON.parse(b || '{}');
        if (parts[2] === 'validate') {
          const lines = (ASSETS.get(j.fileAssetId).text ?? '').split(/\r?\n/).filter((l) => l.trim() !== '');
          const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
          const col = (f) => (sent.mapping?.[f] ? head.indexOf(sent.mapping[f].toLowerCase()) : -1);
          if (col('sku') < 0 || col('quantity') < 0)
            return send(res, 422, {
              code: 'VALIDATION_ERROR',
              status: 422,
              meta: { errors: [{ path: 'mapping.sku', message: 'COLUMN_NOT_IN_FILE' }] },
            });
          const errors = [];
          const rows = [];
          const seen = new Set();
          lines.slice(1).forEach((l, i) => {
            const c = l.split(',');
            const sku = (c[col('sku')] ?? '').trim().toUpperCase();
            const variant = col('variantCode') >= 0 ? (c[col('variantCode')] ?? '').trim().toUpperCase() : '';
            const qty = (c[col('quantity')] ?? '').trim();
            const line = i + 2;
            const bad = (field, code) => errors.push({ line, field, code });
            if (!['EGG-TRAY', 'CHICKEN', 'FEED-BAG'].includes(sku)) return bad('sku', 'PRODUCT_NOT_FOUND');
            if (sku === 'CHICKEN' && variant === '') return bad('variantCode', 'VARIANT_REQUIRED');
            if (!/^\d+(\.\d{1,3})?$/.test(qty) || Number(qty) <= 0) return bad('quantity', 'QUANTITY_NOT_VALID');
            if (seen.has(sku + variant)) return bad('sku', 'DUPLICATE_IN_FILE');
            seen.add(sku + variant);
            if (IMPORT_POSTED.has(sku + variant)) return bad('sku', 'OPENING_BALANCE_ALREADY_POSTED');
            rows.push(sku + variant);
          });
          Object.assign(j, {
            status: 'VALIDATED',
            rowCount: lines.length - 1,
            validRows: rows.length,
            rejectedRows: errors.length,
            errors,
            rows,
            token: 'standin-validation-' + Math.random().toString(16).slice(2) + '-token',
          });
          console.log('IMPORT validated', j.id, j.validRows, 'ok', j.rejectedRows, 'refused');
          return send(res, 200, { data: asRes(j, j.token), requestId: 'r' });
        }
        if (parts[2] === 'commit') {
          if (j.status === 'COMMITTED') return send(res, 200, { data: asRes(j), requestId: 'r' });
          if (!stepUp.fresh) return stepUpNeeded(res);
          stepUp.fresh = false;
          if (sent.validationToken !== j.token) return send(res, 409, { code: 'VALIDATION_TOKEN_INVALID', status: 409 });
          if (IMPORT_LOCATION.validated !== true) return send(res, 409, { code: 'LOCATION_NOT_VALIDATED', status: 409 });
          for (const r of j.rows) IMPORT_POSTED.add(r);
          Object.assign(j, { status: 'COMMITTED', committedRows: j.rows.length, completedAt: new Date().toISOString(), token: null });
          console.log('IMPORT committed', j.id, j.committedRows);
          return send(res, 200, { data: asRes(j), requestId: 'r' });
        }
      }
      if (url.pathname.startsWith('/api/v1/admin/notification-')) {
        if (!role) return send(res, 401, {});
        if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const parts = url.pathname.split('/').slice(4); // notification-templates, key, channel, language[, publish]
        const asRow = (r) => ({ ...r, placeholders: NOTIFY_EVENTS[r.key] ?? [], updatedAt: '2026-12-15T10:00:00.000Z' });
        if (parts[0] === 'notification-templates' && req.method === 'GET')
          return send(res, 200, { items: [...notify.templates.values()].map(asRow), nextCursor: null, requestId: 'r' });
        if (parts[0] === 'notification-templates') {
          const id = parts.slice(1, 4).join('|');
          const cur = notify.templates.get(id);
          const body = JSON.parse(b || '{}');
          if ((cur?.version ?? 0) !== body.expectedVersion) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (parts[4] === 'publish') {
            const row = { ...cur, status: 'PUBLISHED', version: cur.version + 1, published: true };
            notify.templates.set(id, row);
            return send(res, 200, { data: asRow(row), requestId: 'r' });
          }
          const bad = [...(body.body.match(/\{\{([^{}]*)\}\}/g) ?? [])]
            .map((x) => x.slice(2, -2))
            .find((n) => !(NOTIFY_EVENTS[parts[1]] ?? []).includes(n));
          if (bad)
            return send(res, 422, {
              code: 'VALIDATION_ERROR',
              status: 422,
              meta: { errors: [{ path: 'body', message: 'PLACEHOLDER_NOT_ALLOWED:' + bad }] },
            });
          const row = {
            key: parts[1],
            channel: parts[2],
            language: parts[3],
            ...(body.subject ? { subject: body.subject } : {}),
            body: body.body,
            status: 'DRAFT',
            version: (cur?.version ?? 0) + 1,
            published: cur?.published ?? false,
          };
          notify.templates.set(id, row);
          console.log('TEMPLATE ' + id + ' v' + row.version);
          return send(res, 200, { data: asRow(row), requestId: 'r' });
        }
        if (parts[0] === 'notification-routing') {
          const all = Object.keys(NOTIFY_EVENTS).map((event) => ({ event, channels: [], enabled: false }));
          if (req.method === 'GET')
            return send(res, 200, { data: { routes: notify.routing ?? all, version: notify.routingVersion }, requestId: 'r' });
          const body = JSON.parse(b || '{}');
          if (body.expectedVersion !== notify.routingVersion) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          for (const r of body.routes.filter((x) => x.enabled))
            for (const c of r.channels)
              for (const l of ['en', 'hi'])
                if (!notify.templates.get([r.event, c, l].join('|'))?.published)
                  return send(res, 409, {
                    code: 'TEMPLATE_NOT_PUBLISHED',
                    status: 409,
                    meta: { errors: [{ path: 'routes', message: 'TEMPLATE_NOT_PUBLISHED:' + c + ':' + l }] },
                  });
          notify.routing = body.routes;
          notify.routingVersion += 1;
          console.log('ROUTING v' + notify.routingVersion);
          return send(res, 200, { data: { routes: notify.routing, version: notify.routingVersion }, requestId: 'r' });
        }
        if (parts[0] === 'notification-providers' && req.method === 'GET')
          return send(res, 200, {
            items: Object.entries(notify.providers).map(([channel, p]) => ({
              channel,
              enabled: p.enabled,
              ...(p.senderIdRef ? { senderIdRef: p.senderIdRef } : {}),
              ...(p.version ? { version: p.version } : {}),
            })),
            nextCursor: null,
            requestId: 'r',
          });
        if (parts[0] === 'notification-providers') {
          if (!stepUp.fresh) return stepUpNeeded(res);
          stepUp.fresh = false;
          const body = JSON.parse(b || '{}');
          const p = notify.providers[parts[1]];
          if (p.version !== body.expectedVersion) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (body.enabled) return send(res, 409, { code: 'PROVIDER_CREDENTIALS_NOT_CONFIGURED', status: 409 });
          notify.providers[parts[1]] = { enabled: false, senderIdRef: body.senderIdRef, version: p.version + 1 };
          console.log('PROVIDER ' + parts[1] + ' sender=' + body.senderIdRef);
          return send(res, 200, {
            data: { channel: parts[1], enabled: false, senderIdRef: body.senderIdRef, version: p.version + 1 },
            requestId: 'r',
          });
        }
      }
      if (url.pathname === '/api/v1/auth/admin/activation/claim') {
        // Stand-in for the staff activation claim. Tokens are 43 characters: 'A' x 43 is the good link (for the last person invited), 'W' x 43
        // stands for a password the server refuses, anything else is an unusable link. A wrong e-mail address never uses the link up.
        const c = JSON.parse(b);
        console.log(
          'ACTIVATE email=' +
            c.email +
            ' passwordLength=' +
            String(c.newPassword).length +
            ' cookie=' +
            (req.headers.cookie ? 'SENT' : 'none'),
        );
        const good = c.activationToken === 'A'.repeat(43) && !claimable.used && claimable.email === String(c.email).toLowerCase();
        if (c.activationToken === 'W'.repeat(43) && claimable.email === String(c.email).toLowerCase())
          return send(res, 422, { code: 'PASSWORD_REJECTED', status: 422 });
        if (!good) return send(res, 400, { code: 'ACTIVATION_LINK_INVALID', status: 400 });
        if (String(c.newPassword).length < 14) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
        claimable.used = true;
        return send(res, 200, {
          data: { activated: true, mfaSetupRequired: ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(claimable.role) },
          requestId: 'r',
        });
      }
      if (url.pathname === '/api/v1/auth/admin/password/forgot') {
        // Stand-in for "ask for a staff reset link". Every address gets the same 200, whether or not an account uses it. Two addresses make the
        // stand-in refuse: slow@b.test (a pause of 42 seconds) and many@b.test (about half an hour); down@b.test fails with a 500.
        const c = JSON.parse(b);
        const email = String(c.email).trim().toLowerCase();
        recovery.asked.push(email);
        console.log('FORGOT email=' + email + ' cookie=' + (req.headers.cookie ? 'SENT' : 'none'));
        if (email === 'slow@b.test') return send(res, 429, { code: 'TOO_MANY_REQUESTS', status: 429 }, { 'retry-after': '42' });
        if (email === 'many@b.test') return send(res, 429, { code: 'TOO_MANY_REQUESTS', status: 429 }, { 'retry-after': '1800' });
        if (email === 'down@b.test') return send(res, 500, { code: 'INTERNAL_ERROR', status: 500 });
        return send(res, 200, {
          data: { requestId: 'r', message: 'If a staff account uses that address, we have sent a password reset email to it.' },
          requestId: 'r',
        });
      }
      if (url.pathname === '/api/v1/auth/admin/password/reset') {
        // Stand-in for "choose a new staff password". 'A' x 43 is the good link (works once), 'W' x 43 stands for a password the server refuses
        // (the link is not used up), 'S' x 43 is a pause (429), 'N' x 43 is a server fault; any other token is an unusable link.
        const c = JSON.parse(b);
        console.log(
          'RESET tokenLength=' +
            String(c.resetToken).length +
            ' passwordLength=' +
            String(c.newPassword).length +
            ' cookie=' +
            (req.headers.cookie ? 'SENT' : 'none'),
        );
        if (c.resetToken === 'S'.repeat(43)) return send(res, 429, { code: 'TOO_MANY_REQUESTS', status: 429 }, { 'retry-after': '30' });
        if (c.resetToken === 'N'.repeat(43)) return send(res, 500, { code: 'INTERNAL_ERROR', status: 500 });
        if (c.resetToken === 'W'.repeat(43)) return send(res, 422, { code: 'PASSWORD_REJECTED', status: 422 });
        if (c.resetToken !== 'A'.repeat(43) || recovery.resetUsed) return send(res, 400, { code: 'LINK_INVALID_OR_EXPIRED', status: 400 });
        if (String(c.newPassword).length < 14) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
        recovery.resetUsed = true;
        return send(res, 200, { data: { reset: true }, requestId: 'r' });
      }
      if (url.pathname === '/api/v1/auth/admin/bootstrap/claim') {
        // Stand-in for the one-time claim: the token 'X' x 40 is the good one, 'W' x 40 stands for a password the server refuses.
        const c = JSON.parse(b);
        if (c.setupToken === 'W'.repeat(40)) return send(res, 422, { code: 'PASSWORD_REJECTED', status: 422 });
        if (c.setupToken !== 'X'.repeat(40) || c.newPassword.length < 14)
          return send(res, 401, { code: 'BOOTSTRAP_CLAIM_INVALID', status: 401 });
        console.log('CLAIM device=' + c.deviceName);
        return send(
          res,
          201,
          { data: { ...session('SUPER_ADMIN'), activationOnly: true, mfaRequired: true }, requestId: 'r' },
          { 'x-csrf-token': 'csrf-value-0123456789' },
        );
      }
      if (url.pathname === '/api/v1/auth/admin/mfa/enrol') {
        if (!role) return send(res, 401, { code: 'UNAUTHENTICATED', status: 401 });
        console.log('ENROL csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'));
        return send(res, 200, {
          data: {
            challengeId: 'enrol1',
            methods: ['TOTP'],
            expiresAt: '2026-12-13T12:00:00.000Z',
            provisioning: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/KPF:owner?secret=JBSWY3DPEHPK3PXP&issuer=KPF' },
          },
          requestId: 'r',
        });
      }
      if (url.pathname === '/api/v1/auth/admin/mfa/confirm') {
        if (!role) return send(res, 401, { code: 'UNAUTHENTICATED', status: 401 });
        const { code } = JSON.parse(b);
        if (code !== '123456') return send(res, 401, { code: 'MFA_CODE_INVALID', status: 401 });
        return send(res, 200, {
          data: {
            challengeId: 'enrol1',
            methods: ['TOTP'],
            expiresAt: '2026-12-13T12:00:00.000Z',
            recoveryCodes: Array.from({ length: 10 }, (_, i) => `rc${i + 1}aa-demo${i + 1}bb`),
          },
          requestId: 'r',
        });
      }
      if (url.pathname === '/api/v1/auth/admin/mfa/challenge') {
        const { code, challengeId } = JSON.parse(b);
        if (challengeId === 'reauth') {
          if (!role) return send(res, 401, { code: 'UNAUTHENTICATED', status: 401 });
          console.log('REAUTH code-sent=' + (code ? 'yes' : 'no'), 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'));
          if (code !== '123456') return send(res, 401, { code: 'MFA_CODE_INVALID', status: 401 });
          stepUp.fresh = true;
          return send(res, 200, { data: { challengeId: 's1', methods: ['TOTP'], expiresAt: '2026-12-11T10:00:00.000Z' }, requestId: 'r' });
        }
        return code === '123456'
          ? send(
              res,
              200,
              { data: { resultType: 'AUTHENTICATED', session: session('GENERAL_MANAGER') } },
              { 'x-csrf-token': 'csrf-value-0123456789' },
            )
          : send(res, 401, { code: 'MFA_CODE_INVALID', status: 401 });
      }
      if (url.pathname === '/api/v1/me')
        return role
          ? send(res, 200, { data: { id: 'u1', fullName: 'Asha Verma', email: 'a@b.test', managementRole: role } })
          : send(res, 401, {});
      if (url.pathname === '/api/v1/admin/settings/LOW_STOCK_THRESHOLD') {
        if (!role) return send(res, 401, {});
        if (req.method === 'GET') {
          if (settingBox.value === null) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          return send(res, 200, settingBody(), { etag: `"${settingBox.version}"` });
        }
        if (req.method === 'PATCH') {
          const q = JSON.parse(b || '{}')?.value?.quantity;
          if (!Number.isInteger(q) || q < 0 || q > 1000000) return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
          if (settingBox.value !== null && req.headers['if-match'] !== `"${settingBox.version}"`)
            return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          settingBox.value = q;
          settingBox.version += 1;
          return send(res, 200, settingBody(), { etag: `"${settingBox.version}"` });
        }
      }
      if (url.pathname.startsWith('/api/v1/admin/tickets/')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/');
        const action = ['messages', 'resolve', 'reopen', 'escalate', 'assign'].includes(parts[parts.length - 1])
          ? parts[parts.length - 1]
          : null;
        const id = action ? parts[parts.length - 2] : parts[parts.length - 1];
        if (id === 't404') return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        const box = tBox(id);
        if (!action) return send(res, 200, { data: { ticket: ticketOf(id, box), messages: box.messages }, requestId: 'r' });
        const sent = JSON.parse(b || '{}');
        console.log(
          'TACT',
          action,
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          'idem=' + (req.headers['idempotency-key'] ? 'yes' : 'no'),
          b,
        );
        const conflict = (code) => send(res, 409, { code, status: 409 });
        const say = (authorType, body) =>
          box.messages.push({ id: 'm' + (box.messages.length + 1), authorType, body, createdAt: new Date().toISOString() });
        if (id === 'tc409') return conflict('TICKET_RESOLVED'); // a stand-in race: someone else resolved it a moment ago
        if (action === 'messages') {
          if (box.status === 'RESOLVED') return conflict('TICKET_RESOLVED');
          if (typeof sent.message !== 'string' || sent.message.trim().length < 1)
            return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          say('STAFF', sent.message);
        } else if (action === 'resolve') {
          if (box.status === 'RESOLVED') return conflict('TICKET_RESOLVED');
          if (typeof sent.resolution !== 'string' || sent.resolution.trim().length < 3)
            return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          box.status = 'RESOLVED';
          say('STAFF', sent.resolution);
        } else if (action === 'reopen') {
          if (box.status !== 'RESOLVED') return conflict('TICKET_NOT_RESOLVED');
          if (typeof sent.reason !== 'string' || sent.reason.trim().length < 3)
            return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          box.status = 'REOPENED';
        } else if (action === 'escalate') {
          if (box.status === 'RESOLVED') return conflict('TICKET_RESOLVED');
          if (sent.toLevel <= box.level) return conflict('LEVEL_NOT_HIGHER');
          box.level = sent.toLevel;
          box.status = 'ESCALATED';
          box.assignee = null;
        } else {
          if (box.status === 'RESOLVED') return conflict('TICKET_RESOLVED');
          const who = USERS.find((u) => u.id === sent.assigneeUserId);
          if (!who) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          box.assignee = { id: who.id, displayName: who.fullName };
          box.status = 'ASSIGNED';
        }
        return send(res, 200, { data: ticketOf(id, box), requestId: 'r' });
      }
      if (url.pathname === '/api/v1/admin/tickets') {
        if (!role) return send(res, 401, {});
        const statuses = ['NEW', 'ASSIGNED', 'ESCALATED', 'RESOLVED'];
        const all = Array.from({ length: 30 }, (_, i) => ({
          id: `t${i}`,
          title: `Ticket about order ${i}`,
          category: 'ORDER',
          customerName: 'Ravi Patel',
          customerBusinessName: 'Patel Chicken',
          status: statuses[i % 4],
          priority: ['LOW', 'NORMAL', 'HIGH', 'URGENT'][i % 4],
          ...(i % 2 ? { assignee: { id: 'u1', displayName: 'Asha Verma' } } : {}),
          escalationLevel: 1,
          createdAt: '2026-12-10T10:30:00.000Z',
        }));
        const st = url.searchParams.get('status');
        const pr = url.searchParams.get('priority');
        const rows = all.filter((t) => (!st || t.status === st) && (!pr || t.priority === pr));
        const limit = Number(url.searchParams.get('limit') ?? 25);
        const start = Number(url.searchParams.get('cursor') ?? 0);
        const nextCursor = start + limit < rows.length ? String(start + limit) : null;
        return send(res, 200, { items: rows.slice(start, start + limit), nextCursor, requestId: 'r' });
      }
      if (url.pathname === '/api/v1/admin/dashboard/trend') {
        if (!role) return send(res, 401, {});
        if (
          url.searchParams.get('range') === 'CUSTOM' &&
          (Date.parse(url.searchParams.get('to')) - Date.parse(url.searchParams.get('from'))) / 86400000 > 400
        )
          return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
        const points = Array.from({ length: 10 }, (_, i) => ({
          date: `2026-12-${String(i + 1).padStart(2, '0')}`,
          orders: i % 3 === 0 ? 0 : 10 + i,
          netSalesPaise: i % 3 === 0 ? 0 : 2400000 + i * 100000,
        }));
        return send(res, 200, {
          data: {
            dateRange: { range: 'MONTH', from: '2026-12-01', to: '2026-12-10', timeZone: 'Asia/Kolkata' },
            basis: 'ORDER_DATE',
            currency: 'INR',
            points,
          },
          requestId: 'r',
        });
      }
      if (url.pathname === '/api/v1/admin/dashboard/action-queue') {
        if (!role) return send(res, 401, {});
        return send(res, 200, {
          data: {
            items: [
              { id: 'ORDERS_AWAITING_APPROVAL', count: 12 },
              { id: 'CUSTOMERS_AWAITING_APPROVAL', count: 4 },
              { id: 'OPEN_TICKETS', count: 8 },
              { id: 'PAYMENTS_NEEDING_REVIEW', count: 3 },
              { id: 'LOW_STOCK_ITEMS', count: 5 },
            ],
            generatedAt: new Date().toISOString(),
          },
          requestId: 'r',
        });
      }
      if (url.pathname.startsWith('/api/v1/admin/audit-events/')) {
        if (!role) return send(res, 401, {});
        if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const found = AUDIT.find((e) => e.id === url.pathname.split('/').pop());
        return found ? send(res, 200, { data: found, requestId: 'r' }) : send(res, 404, { code: 'NOT_FOUND', status: 404 });
      }
      if (url.pathname === '/api/v1/admin/audit-events') {
        if (!role) return send(res, 401, {});
        if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        console.log('AUDITQ', url.search);
        const q = url.searchParams;
        let rows = AUDIT;
        if (q.get('module')) rows = rows.filter((e) => e.module === q.get('module'));
        if (q.get('action')) rows = rows.filter((e) => e.action === q.get('action'));
        if (q.get('from')) rows = rows.filter((e) => e.occurredAt >= new Date(q.get('from')).toISOString());
        if (q.get('to')) rows = rows.filter((e) => e.occurredAt <= new Date(q.get('to')).toISOString());
        const limit = Number(q.get('limit') ?? 25);
        const start = Number(q.get('cursor') ?? 0);
        const items = rows.slice(start, start + limit);
        const nextCursor = start + limit < rows.length ? String(start + limit) : null;
        return send(res, 200, { items, nextCursor, requestId: 'r' });
      }
      if (url.pathname.startsWith('/api/v1/admin/cms/')) {
        if (!role) return send(res, 401, {});
        const [, , , , , key, action] = url.pathname.split('/');
        const writer = role === 'SUPER_ADMIN' || role === 'GENERAL_MANAGER';
        const stale = () => send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        const invalid = (path, message) => send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors: [{ path, message }] } });
        const doc = cmsDocs.get(key);
        if (req.method === 'GET' && action === 'versions') {
          if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!doc) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          const items = [...doc.versions]
            .reverse()
            .map((v) =>
              cmsResource(key, v.content, v.number, 'PUBLISHED', { publishedAt: v.effectiveAt, updatedAt: v.publishedAt, versionId: v.id }),
            );
          if (doc.draft) items.unshift(cmsResource(key, doc.draft.content, doc.version, 'DRAFT', { updatedAt: doc.draft.updatedAt }));
          return send(res, 200, { items, nextCursor: null, requestId: 'r' }, { etag: `"${doc.version}"` });
        }
        if (req.method !== 'POST' || !writer) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const sent = JSON.parse(b || '{}');
        console.log('CMSACT', action, 'if-match=' + req.headers['if-match'], 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
        const now = new Date().toISOString();
        if (action === 'draft') {
          const c = sent.content;
          if (!c || typeof c.en !== 'string' || typeof c.hi !== 'string') return invalid('content', 'BOTH_LANGUAGES_REQUIRED');
          if (c.en.trim() === '') return invalid('content.en', 'ENGLISH_REQUIRED');
          if (!doc) {
            if (sent.expectedVersion !== undefined) return stale();
            const fresh = { version: 1, publishedCount: 0, draft: { content: c, updatedAt: now }, versions: [] };
            cmsDocs.set(key, fresh);
            return send(res, 200, { data: cmsResource(key, c, 1, 'DRAFT', { updatedAt: now }), requestId: 'r' }, { etag: '"1"' });
          }
          if (sent.expectedVersion === undefined) return invalid('expectedVersion', 'REQUIRED_FOR_EXISTING_KEY');
          // Someone else saving first is simulated by text that contains RACE.
          if (c.en.includes('RACE')) doc.version += 1;
          if (sent.expectedVersion !== doc.version) return stale();
          doc.draft = { content: c, updatedAt: now };
          doc.version += 1;
          return send(
            res,
            200,
            { data: cmsResource(key, c, doc.version, 'DRAFT', { updatedAt: now }), requestId: 'r' },
            { etag: `"${doc.version}"` },
          );
        }
        if (!doc) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (action === 'publish') {
          if (req.headers['if-match'] !== `"${doc.version}"`) return stale();
          if (!doc.draft) return send(res, 409, { code: 'CMS_NO_DRAFT', status: 409 });
          let at = now;
          if (sent.publishAt !== undefined) {
            const d = new Date(sent.publishAt);
            if (Number.isNaN(d.getTime()) || d <= new Date()) return invalid('publishAt', 'MUST_BE_IN_THE_NEXT_YEAR');
            at = d.toISOString();
          }
          const number = doc.publishedCount + 1;
          const row = { number, id: 'cv' + number + key, content: doc.draft.content, effectiveAt: at, publishedAt: now };
          doc.versions.push(row);
          doc.publishedCount = number;
          doc.draft = null;
          doc.version += 1;
          return send(
            res,
            200,
            {
              data: cmsResource(key, row.content, doc.version, 'PUBLISHED', { publishedAt: at, updatedAt: now, versionId: row.id }),
              requestId: 'r',
            },
            { etag: `"${doc.version}"` },
          );
        }
        if (action === 'restore') {
          if (sent.expectedVersion !== doc.version) return stale();
          const old = doc.versions.find((v) => v.id === sent.versionId);
          if (!old) return invalid('versionId', 'VERSION_NOT_FOUND');
          const live = [...doc.versions].filter((v) => new Date(v.effectiveAt) <= new Date()).sort((x, y) => y.number - x.number)[0];
          if (live && live.id === old.id) return send(res, 409, { code: 'NOTHING_TO_CHANGE', status: 409 });
          const number = doc.publishedCount + 1;
          const row = { number, id: 'cv' + number + key, content: old.content, effectiveAt: now, publishedAt: now };
          doc.versions.push(row);
          doc.publishedCount = number;
          doc.version += 1;
          return send(
            res,
            200,
            {
              data: cmsResource(key, row.content, doc.version, 'PUBLISHED', { publishedAt: now, updatedAt: now, versionId: row.id }),
              requestId: 'r',
            },
            { etag: `"${doc.version}"` },
          );
        }
        return send(res, 404, { code: 'NOT_FOUND', status: 404 });
      }
      if (url.pathname.startsWith('/api/v1/admin/customers')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/');
        if (parts.length === 5) {
          const q = url.searchParams;
          console.log('CUSTQ', url.search);
          const limit = Number(q.get('limit') ?? 25);
          const start = Number(q.get('cursor') ?? 0);
          const nextCursor = start + limit < CUSTOMERS.length ? String(start + limit) : null;
          return send(res, 200, { items: CUSTOMERS.slice(start, start + limit), nextCursor, requestId: 'r' });
        }
        const found = CUSTOMERS.find((x) => x.id === parts[5]);
        if (!found) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (req.method === 'GET') return send(res, 200, { data: found, requestId: 'r' }, { etag: `"${found.version}"` });
        console.log('PCUST', req.method, 'if-match=' + req.headers['if-match'], 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
        if (role !== 'SUPER_ADMIN' && role !== 'GENERAL_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        if (req.headers['if-match'] !== `"${found.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        const sent = JSON.parse(b || '{}');
        if (sent.fullName !== undefined && sent.fullName.trim().length < 2)
          return send(res, 422, {
            code: 'VALIDATION_ERROR',
            status: 422,
            meta: { errors: [{ path: 'fullName', message: 'NAME_TOO_SHORT' }] },
          });
        if (sent.alternateMobile === '9999999999') return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
        if (sent.fullName !== undefined) found.fullName = sent.fullName.trim();
        const hidden = { ...sent };
        delete hidden.fullName;
        if (Object.keys(hidden).length) CUSTOMER_HIDDEN.set(found.id, { ...(CUSTOMER_HIDDEN.get(found.id) ?? {}), ...hidden });
        found.version += 1;
        return send(res, 200, { data: found, requestId: 'r' }, { etag: `"${found.version}"` });
      }
      if (url.pathname.startsWith('/api/v1/admin/inventory/')) {
        if (!role) return send(res, 401, {});
        if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        console.log('INVQ', url.pathname, url.search);
        const q = url.searchParams;
        const limit = Number(q.get('limit') ?? 25);
        const start = Number(q.get('cursor') ?? 0);
        const pageOf = (rows) => {
          const nextCursor = start + limit < rows.length ? String(start + limit) : null;
          return send(res, 200, { items: rows.slice(start, start + limit), nextCursor, requestId: 'r' });
        };
        const tail = url.pathname.slice('/api/v1/admin/inventory/'.length);
        if (tail === 'stock-counts' && req.method === 'GET') {
          let rows = COUNTS;
          if (q.get('status')) rows = rows.filter((x) => x.status === q.get('status'));
          return pageOf(rows);
        }
        if (tail === 'stock-counts' && req.method === 'POST') {
          if (role === 'ASSISTANT_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const key = req.headers['idempotency-key'];
          if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          const sent = JSON.parse(b || '{}');
          console.log('COUNTPOST', 'key=' + (key ? 'yes' : 'NO'), 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (COUNT_KEYS.has(key)) return send(res, 201, { data: COUNT_KEYS.get(key), requestId: 'r' });
          const count = {
            id: 'sc' + (COUNTS.length + 10),
            status: 'DRAFT',
            countedAt: new Date(sent.countedAt).toISOString(),
            lines: sent.lines.map((l) => ({ ...l })),
            createdBy: U1,
            version: 1,
          };
          COUNTS.unshift(count);
          COUNT_KEYS.set(key, count);
          return send(res, 201, { data: count, requestId: 'r' }, { etag: '"1"' });
        }
        if (/^stock-counts\/[^/]+\/(submit|reconcile)$/.test(tail) && req.method === 'POST') {
          if (role === 'ASSISTANT_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const key = req.headers['idempotency-key'];
          if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          const [, id, kind] = tail.split('/');
          const c = COUNTS.find((x) => x.id === id);
          if (!c) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          const sent = JSON.parse(b || '{}');
          console.log('COUNTACT', kind, id, 'key=' + (key ? 'yes' : 'NO'), 'if-match=' + req.headers['if-match'], b);
          if (kind === 'submit') {
            if (c.status !== 'DRAFT') return send(res, 409, { code: 'STOCK_COUNT_NOT_DRAFT', status: 409 });
            if (sent.expectedVersion !== c.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
            Object.assign(c, { status: 'SUBMITTED', version: c.version + 1 });
          } else {
            if (c.createdBy.id === 'u1') return send(res, 403, { code: 'SELF_APPROVAL', status: 403 });
            if (c.status !== 'SUBMITTED') return send(res, 409, { code: 'STOCK_COUNT_NOT_SUBMITTED', status: 409 });
            if (sent.expectedVersion !== c.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
            if (c.tooMuch) return send(res, 409, { code: 'INSUFFICIENT_STOCK', status: 409 });
            c.lines = c.lines.map((l) => ({
              ...l,
              expectedQuantity: '4',
              varianceQuantity: String(Number((Number(l.countedQuantity) - 4).toFixed(3))),
            }));
            Object.assign(c, { status: 'RECONCILED', approvedBy: U1, reconciledAt: new Date().toISOString(), version: c.version + 1 });
          }
          return send(res, 200, { data: c, requestId: 'r' }, { etag: `"${c.version}"` });
        }
        if (tail === 'location') {
          if (req.method === 'GET')
            return send(res, 200, {
              data: {
                locationCode: 'CENTRAL',
                ...LOC,
                ...(LOC.validated ? { validatedBy: { id: 'u1', displayName: 'Asha Verma', role: 'SUPER_ADMIN' } } : {}),
              },
              requestId: 'r',
            });
          if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!stepUp.fresh) return stepUpNeeded(res);
          stepUp.fresh = false;
          const sent = JSON.parse(b || '{}');
          console.log('LOCPUT', b);
          if (sent.expectedVersion !== LOC.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          Object.assign(LOC, { name: sent.name, address: sent.address, validated: Boolean(sent.validated), version: LOC.version + 1 });
          return send(res, 200, {
            data: {
              locationCode: 'CENTRAL',
              ...LOC,
              ...(LOC.validated ? { validatedBy: { id: 'u1', displayName: 'Asha Verma', role: 'SUPER_ADMIN' } } : {}),
            },
            requestId: 'r',
          });
        }
        if (tail === 'opening-balance' && req.method === 'POST') {
          if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const key = req.headers['idempotency-key'];
          if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          if (!stepUp.fresh) return stepUpNeeded(res);
          stepUp.fresh = false;
          const sent = JSON.parse(b || '{}');
          console.log('OPENPOST', 'key=' + (key ? 'yes' : 'NO'), 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (!LOC.validated) return send(res, 409, { code: 'LOCATION_NOT_VALIDATED', status: 409 });
          if (sent.source !== 'OPENING_BALANCE')
            return send(res, 422, {
              code: 'VALIDATION_ERROR',
              status: 422,
              meta: { errors: [{ path: 'source', message: 'SOURCE_MUST_BE_OPENING_BALANCE' }] },
            });
          const slot = `${sent.productId}:${sent.variantId ?? ''}`;
          if (OPENED.has(slot)) return send(res, 409, { code: 'OPENING_BALANCE_ALREADY_POSTED', status: 409 });
          OPENED.add(slot);
          const movement = {
            id: 'mo' + OPENED.size,
            productId: sent.productId,
            ...(sent.variantId ? { variantId: sent.variantId } : {}),
            movementType: 'OPENING_BALANCE',
            quantity: sent.quantity,
            unitCode: sent.unitCode,
            reason: sent.reason,
            createdBy: { id: 'u1', displayName: 'Asha Verma', role },
            postedAt: new Date().toISOString(),
          };
          MOVEMENTS.unshift(movement);
          return send(res, 200, { data: movement, requestId: 'r' });
        }
        if (tail === 'adjustments' && req.method === 'GET') {
          let rows = ADJ;
          if (q.get('status')) rows = rows.filter((x) => x.status === q.get('status'));
          return pageOf(rows.map(adjBody));
        }
        if (tail === 'adjustments' && req.method === 'POST') {
          if (role === 'ASSISTANT_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const key = req.headers['idempotency-key'];
          if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          const sent = JSON.parse(b || '{}');
          console.log('ADJPOST', 'key=' + (key ? 'yes' : 'NO'), 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (ADJ_KEYS.has(key)) return send(res, 201, { data: adjBody(ADJ_KEYS.get(key)), requestId: 'r' });
          const adj = {
            id: 'ad' + (ADJ.length + 10),
            productId: sent.productId,
            ...(sent.variantId ? { variantId: sent.variantId } : {}),
            quantityDelta: sent.quantityDelta,
            reason: sent.reason,
            status: 'PENDING_APPROVAL',
            createdBy: { id: 'u1', displayName: 'Asha Verma', role },
            version: 1,
          };
          ADJ.unshift(adj);
          ADJ_KEYS.set(key, adj);
          return send(res, 201, { data: adjBody(adj), requestId: 'r' }, { etag: '"1"' });
        }
        if (tail.startsWith('adjustments/') && tail.endsWith('/approve') && req.method === 'POST') {
          if (role === 'ASSISTANT_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const key = req.headers['idempotency-key'];
          if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          const adj = ADJ.find((x) => x.id === tail.split('/')[1]);
          if (!adj) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          const sent = JSON.parse(b || '{}');
          console.log('ADJAPPROVE', adj.id, 'key=' + (key ? 'yes' : 'NO'), 'if-match=' + req.headers['if-match'], b);
          if (adj.createdBy.id === 'u1') return send(res, 403, { code: 'SELF_APPROVAL', status: 403 });
          if (adj.status !== 'PENDING_APPROVAL') return send(res, 409, { code: 'ADJUSTMENT_NOT_PENDING', status: 409 });
          if (sent.expectedVersion !== adj.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (adj.quantityDelta.startsWith('-') && Number(adj.quantityDelta) < -1000000)
            return send(res, 409, { code: 'INSUFFICIENT_STOCK', status: 409 });
          Object.assign(adj, {
            status: 'POSTED',
            approvedBy: { id: 'u1', displayName: 'Asha Verma', role },
            postedAt: new Date().toISOString(),
            version: adj.version + 1,
          });
          return send(res, 200, { data: adjBody(adj), requestId: 'r' }, { etag: `"${adj.version}"` });
        }
        if (tail === 'receipts' && req.method === 'POST') {
          if (role === 'ASSISTANT_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const key = req.headers['idempotency-key'];
          console.log('RCPT', 'key=' + (key ? 'yes' : 'NO'), 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          const sent = JSON.parse(b || '{}');
          const known = RECEIPT_KEYS.get(key);
          if (known) {
            if (known.body !== b) return send(res, 422, { code: 'IDEMPOTENCY_KEY_REUSED', status: 422 });
            console.log('RCPT replay of key, not posted again');
            return send(res, 200, { data: known.movement, requestId: 'r' });
          }
          const errs = [];
          const product = BALANCES.find((x) => x.productId === sent.productId && (x.variantId ?? undefined) === sent.variantId);
          if (!product) errs.push('PRODUCT_NOT_FOUND');
          if (!/^\d{1,12}(\.\d{1,3})?$/.test(String(sent.quantity))) errs.push('QUANTITY_PRECISION');
          if (errs.length)
            return send(res, 422, {
              code: 'VALIDATION_ERROR',
              status: 422,
              meta: { errors: errs.map((m) => ({ path: 'body', message: m })) },
            });
          const [whole, frac = ''] = product.onHandQuantity.split('.');
          const total =
            BigInt(whole) * 1000n +
            BigInt(frac.padEnd(3, '0')) +
            BigInt(sent.quantity.split('.')[0]) * 1000n +
            BigInt((sent.quantity.split('.')[1] ?? '').padEnd(3, '0'));
          const text = String(total / 1000n) + '.' + String(total % 1000n).padStart(3, '0');
          product.onHandQuantity = text;
          product.availableQuantity = text;
          product.unavailable = false;
          product.updatedAt = new Date().toISOString();
          const movement = {
            id: 'mr' + RECEIPT_KEYS.size,
            productId: sent.productId,
            ...(sent.variantId ? { variantId: sent.variantId } : {}),
            movementType: 'RECEIPT',
            quantity: sent.quantity,
            unitCode: sent.unitCode,
            referenceType: sent.source,
            ...(sent.reference ? { referenceId: sent.reference } : {}),
            reason: sent.reason,
            createdBy: { id: 'u1', displayName: 'Asha Verma', role: role },
            postedAt: new Date().toISOString(),
          };
          MOVEMENTS.unshift(movement);
          RECEIPT_KEYS.set(key, { body: b, movement });
          if (String(sent.reason).includes('LOSE') && !RECEIPT_LOST.has(key)) {
            RECEIPT_LOST.add(key);
            console.log('RCPT answer withheld on purpose (simulated lost answer)');
            return req.socket.destroy();
          }
          return send(res, 200, { data: movement, requestId: 'r' });
        }
        if (tail === 'balances') {
          let rows = BALANCES;
          if (q.get('productId')) rows = rows.filter((x) => x.productId === q.get('productId'));
          if (q.get('availability') === 'AVAILABLE') rows = rows.filter((x) => !x.unavailable);
          if (q.get('availability') === 'UNAVAILABLE') rows = rows.filter((x) => x.unavailable);
          return pageOf(rows);
        }
        if (tail === 'movements') {
          let rows = MOVEMENTS;
          if (q.get('productId')) rows = rows.filter((x) => x.productId === q.get('productId'));
          if (q.get('from')) rows = rows.filter((x) => x.postedAt >= new Date(q.get('from')).toISOString());
          if (q.get('to')) rows = rows.filter((x) => x.postedAt < new Date(q.get('to')).toISOString());
          return pageOf(rows);
        }
        if (tail === 'exceptions') {
          let rows = EXCEPTIONS;
          if (q.get('status')) rows = rows.filter((x) => x.status === q.get('status'));
          return pageOf(rows);
        }
        if (tail.startsWith('exceptions/')) {
          const found = EXCEPTIONS.find((x) => x.id === tail.slice('exceptions/'.length));
          return found ? send(res, 200, { data: found, requestId: 'r' }) : send(res, 404, { code: 'NOT_FOUND', status: 404 });
        }
        return send(res, 404, { code: 'NOT_FOUND', status: 404 });
      }
      if (url.pathname.startsWith('/api/v1/admin/catalogue/categories')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/'); // '', api, v1, admin, catalogue, categories, [id], [action]
        const [, , , , , , id, action] = parts;
        const sent = b ? JSON.parse(b) : {};
        const row = id ? CATEGORIES.find((c) => c.id === id) : null;
        if (req.method === 'GET') {
          if (!id) return send(res, 200, { items: CATEGORIES, nextCursor: null, requestId: 'r' });
          return row ? send(res, 200, { data: row, requestId: 'r' }) : send(res, 404, { code: 'NOT_FOUND', status: 404 });
        }
        console.log(
          'CATACT',
          req.method,
          action ?? '-',
          'if-match=' + req.headers['if-match'],
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          b,
        );
        if (role !== 'SUPER_ADMIN' && role !== 'GENERAL_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const refuse = (errors) => send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
        const bad = () => {
          const errors = [];
          if (typeof sent.code !== 'string' || !/^[A-Z0-9_-]{2,40}$/.test(sent.code)) errors.push({ path: 'code', message: 'CODE_FORMAT' });
          if (!sent.name?.en?.trim() || !sent.name?.hi?.trim()) errors.push({ path: 'name', message: 'NAME_BOTH_LANGUAGES' });
          return errors;
        };
        if (!id) {
          const errors = bad();
          if (errors.length) return refuse(errors);
          if (CATEGORIES.some((c) => c.code === sent.code)) return send(res, 409, { code: 'CODE_IN_USE', status: 409 });
          const made = {
            id: '0c' + String(CATEGORIES.length + 1).padStart(22, '0'),
            code: sent.code,
            name: sent.name,
            ...(sent.description ? { description: sent.description } : {}),
            ...(sent.parentId ? { parentId: sent.parentId } : {}),
            sortOrder: sent.sortOrder ?? 0,
            status: 'DRAFT',
            version: 1,
          };
          CATEGORIES.push(made);
          return send(res, 201, { data: made, requestId: 'r' }, { etag: '"1"' });
        }
        if (!row) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (action === 'archive') {
          if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!stepUp.fresh) return stepUpNeeded(res);
          if (sent.expectedVersion !== row.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (typeof sent.reason !== 'string' || sent.reason.trim().length < 3) return refuse([{ path: 'reason', message: 'REASON' }]);
          if (row.status === 'INACTIVE') return send(res, 409, { code: 'ALREADY_INACTIVE', status: 409 });
          if (CATEGORIES.some((c) => c.parentId === row.id && c.status !== 'INACTIVE'))
            return send(res, 409, { code: 'HAS_ACTIVE_CHILDREN', status: 409 });
          if (row.id === '0c0000000000000000000001' || row.id === '0c0000000000000000000002')
            return send(res, 409, { code: 'CATEGORY_IN_USE', status: 409 });
          stepUp.fresh = false;
          row.status = 'INACTIVE';
          row.version += 1;
          return send(res, 200, { data: row, requestId: 'r' }, { etag: `"${row.version}"` });
        }
        if (req.headers['if-match'] !== `"${row.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        if (action === 'publish') {
          if (row.status === 'PUBLISHED') return send(res, 409, { code: 'ALREADY_PUBLISHED', status: 409 });
          const parent = row.parentId ? CATEGORIES.find((c) => c.id === row.parentId) : null;
          if (parent && parent.status !== 'PUBLISHED') return send(res, 409, { code: 'PARENT_NOT_PUBLISHED', status: 409 });
          row.status = 'PUBLISHED';
        } else {
          const errors = bad();
          if (sent.code !== row.code) errors.push({ path: 'code', message: 'CODE_IS_FIXED' });
          if (errors.length) return refuse(errors);
          Object.assign(row, { name: sent.name, sortOrder: sent.sortOrder ?? 0 });
          if (sent.description) row.description = sent.description;
          else delete row.description;
          if (sent.parentId) row.parentId = sent.parentId;
          else delete row.parentId;
        }
        row.version += 1;
        return send(res, 200, { data: row, requestId: 'r' }, { etag: `"${row.version}"` });
      }
      if (url.pathname.startsWith('/api/v1/admin/catalogue/units')) {
        if (!role) return send(res, 401, {});
        const [, , , , , , id] = url.pathname.split('/');
        const sent = b ? JSON.parse(b) : {};
        if (req.method === 'GET') return send(res, 200, { items: UNITS, nextCursor: null, requestId: 'r' });
        console.log(
          'UNITACT',
          req.method,
          'if-match=' + req.headers['if-match'],
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          b,
        );
        if (role !== 'SUPER_ADMIN' && role !== 'GENERAL_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const errors = [];
        if (typeof sent.code !== 'string' || !/^[A-Z0-9_]{1,20}$/.test(sent.code)) errors.push({ path: 'code', message: 'CODE_FORMAT' });
        if (!sent.name?.en?.trim() || !sent.name?.hi?.trim()) errors.push({ path: 'name', message: 'NAME_BOTH_LANGUAGES' });
        if (sent.baseUnitCode && !UNITS.some((u) => u.code === sent.baseUnitCode && !u.baseUnitCode))
          errors.push({ path: 'baseUnitCode', message: 'BASE_UNIT_NOT_FOUND' });
        if (!id) {
          if (errors.length) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
          if (UNITS.some((u) => u.code === sent.code)) return send(res, 409, { code: 'CODE_IN_USE', status: 409 });
          const made = {
            id: '0e' + String(UNITS.length + 1).padStart(22, '0'),
            code: sent.code,
            name: sent.name,
            ...(sent.baseUnitCode ? { baseUnitCode: sent.baseUnitCode, conversionFactor: sent.conversionFactor } : {}),
            precision: sent.precision,
            isActive: sent.isActive !== false,
            version: 1,
          };
          UNITS.push(made);
          return send(res, 200, { data: made, requestId: 'r' }, { etag: '"1"' });
        }
        const row = UNITS.find((u) => u.id === id);
        if (!row) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (req.headers['if-match'] !== `"${row.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        if (sent.code !== row.code) errors.push({ path: 'code', message: 'CODE_IS_FIXED' });
        if (
          (sent.baseUnitCode ?? null) !== (row.baseUnitCode ?? null) ||
          (sent.conversionFactor ?? null) !== (row.conversionFactor ?? null)
        )
          errors.push({ path: 'code', message: 'CONVERSION_IS_FIXED' });
        if (errors.length) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
        Object.assign(row, { name: sent.name, precision: sent.precision, isActive: sent.isActive !== false });
        row.version += 1;
        return send(res, 200, { data: row, requestId: 'r' }, { etag: `"${row.version}"` });
      }
      if (url.pathname.startsWith('/api/v1/admin/catalogue/products/')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/');
        const action = ['publish', 'unpublish', 'variants', 'archive'].includes(parts[parts.length - 1]) ? parts[parts.length - 1] : null;
        const id = action ? parts[parts.length - 2] : parts[parts.length - 1];
        if (id === P(404)) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        const box = prodBox(id);
        if (!action && req.method === 'GET') return send(res, 200, { data: prodBody(id), requestId: 'r' }, { etag: `"${box.version}"` });
        console.log(
          'PEDIT',
          req.method,
          action ?? '-',
          'if-match=' + req.headers['if-match'],
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          b,
        );
        if (role !== 'SUPER_ADMIN' && role !== 'GENERAL_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const sentBody = b ? JSON.parse(b) : {};
        const refuse = (errors) => send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
        if (!action) {
          // PATCH: the whole product is replaced by what is sent (as the real API does), so a missing gstRateBps erases the rate
          if (req.headers['if-match'] !== `"${box.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          const cur = prodBody(id);
          if (sentBody.sku !== cur.sku) return refuse([{ path: 'sku', message: 'SKU_IS_FIXED' }]);
          const unit = UNITS.find((u) => u.id === sentBody.unitId);
          if (!unit) return refuse([{ path: 'unitId', message: 'UNIT_NOT_FOUND' }]);
          if (!CATEGORIES.some((c) => c.id === sentBody.categoryId && c.status !== 'INACTIVE'))
            return refuse([{ path: 'categoryId', message: 'CATEGORY_NOT_FOUND' }]);
          const next = {
            name: sentBody.name,
            description: sentBody.description,
            storageInstructions: sentBody.storageInstructions,
            qualityInformation: sentBody.qualityInformation,
            categoryId: sentBody.categoryId,
            unitId: unit.id,
            unitCode: unit.code,
            visibility: sentBody.visibility,
            serviceability: sentBody.serviceability,
            imageAssetIds: sentBody.imageAssetIds ?? [],
            taxCode: sentBody.taxCode,
            gstRateBps: sentBody.gstRateBps,
          };
          if (cur.status === 'PUBLISHED') {
            const missing = [];
            if (!next.taxCode) missing.push('TAX_CODE_MISSING');
            if (next.gstRateBps === undefined) missing.push('GST_RATE_MISSING');
            if (next.serviceability.customerTypes.length === 0) missing.push('NO_CUSTOMER_TYPE');
            if (next.serviceability.pinCodeIds.length === 0) missing.push('NO_PIN_CODE');
            if (missing.length)
              return send(res, 409, {
                code: 'PUBLISH_BLOCKED',
                status: 409,
                meta: { errors: missing.map((m) => ({ path: 'product', message: m })) },
              });
          }
          prodEdits.set(id, { ...(prodEdits.get(id) ?? {}), ...next });
          box.version += 1;
          return send(res, 200, { data: prodBody(id), requestId: 'r' }, { etag: `"${box.version}"` });
        }
        if (action === 'variants') {
          if (sentBody.expectedVersion !== box.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          const cur = prodBody(id).variants;
          const merged = cur.map((v) => ({ ...v }));
          for (const v of sentBody.variants ?? []) {
            const at = merged.findIndex((x) => x.code === v.code);
            if (at >= 0)
              merged[at] = { ...merged[at], name: v.name, isActive: v.isActive, ...(v.attributes ? { attributes: v.attributes } : {}) };
            else
              merged.push({
                id: 'nv' + merged.length,
                code: v.code,
                name: v.name,
                isActive: v.isActive,
                unitCode: prodBody(id).unitCode,
                ...(v.attributes ? { attributes: v.attributes } : {}),
              });
          }
          if (prodBody(id).status === 'PUBLISHED' && merged.length > 0 && !merged.some((v) => v.isActive))
            return send(res, 409, {
              code: 'PUBLISH_BLOCKED',
              status: 409,
              meta: { errors: [{ path: 'variants', message: 'NO_ACTIVE_VARIANT' }] },
            });
          prodEdits.set(id, { ...(prodEdits.get(id) ?? {}), variants: merged });
          box.version += 1;
          return send(res, 200, { data: prodBody(id), requestId: 'r' }, { etag: `"${box.version}"` });
        }
        if (action === 'archive') {
          if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!stepUp.fresh) return stepUpNeeded(res);
          if (sentBody.expectedVersion !== box.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (typeof sentBody.reason !== 'string' || sentBody.reason.trim().length < 3)
            return refuse([{ path: 'reason', message: 'REASON' }]);
          stepUp.fresh = false;
          box.status = 'ARCHIVED';
          box.version += 1;
          return send(res, 200, { data: prodBody(id), requestId: 'r' }, { etag: `"${box.version}"` });
        }
        console.log('PACT', action, 'if-match=' + req.headers['if-match'], 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
        const sent = JSON.parse(b || '{}');
        if (action === 'publish') {
          if (req.headers['if-match'] !== `"${box.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (box.status !== 'DRAFT') return send(res, 409, { code: 'STATUS_NOT_ALLOWED', status: 409 });
          if (sent.publishNow !== true) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          if (id === P(4))
            return send(res, 409, {
              code: 'PUBLISH_BLOCKED',
              status: 409,
              meta: {
                errors: ['CATEGORY_NOT_PUBLISHED', 'TAX_CODE_MISSING', 'GST_RATE_MISSING', 'NO_CUSTOMER_TYPE', 'NO_PIN_CODE'].map((m) => ({
                  path: 'product',
                  message: m,
                })),
              },
            });
          box.status = 'PUBLISHED';
        } else {
          if (sent.expectedVersion !== box.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (box.status !== 'PUBLISHED') return send(res, 409, { code: 'STATUS_NOT_ALLOWED', status: 409 });
          if (typeof sent.reason !== 'string' || sent.reason.trim().length < 3)
            return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          box.status = 'DRAFT';
        }
        box.version += 1;
        return send(res, 200, { data: prodBody(id), requestId: 'r' }, { etag: `"${box.version}"` });
      }
      if (url.pathname === '/api/v1/admin/catalogue/products' && req.method === 'POST') {
        if (!role) return send(res, 401, {});
        console.log('PCREATE', 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
        if (role !== 'SUPER_ADMIN' && role !== 'GENERAL_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const sent = JSON.parse(b || '{}');
        const unit = UNITS.find((u) => u.id === sent.unitId);
        if (!unit)
          return send(res, 422, {
            code: 'VALIDATION_ERROR',
            status: 422,
            meta: { errors: [{ path: 'unitId', message: 'UNIT_NOT_FOUND' }] },
          });
        if (!CATEGORIES.some((c) => c.id === sent.categoryId && c.status !== 'INACTIVE'))
          return send(res, 422, {
            code: 'VALIDATION_ERROR',
            status: 422,
            meta: { errors: [{ path: 'categoryId', message: 'CATEGORY_NOT_FOUND' }] },
          });
        const skus = [...Array(30).keys()].map((n) => 'SKU-' + String(n).padStart(4, '0'));
        for (const e of prodEdits.values()) if (e.sku) skus.push(e.sku);
        if (skus.includes(sent.sku)) return send(res, 409, { code: 'SKU_IN_USE', status: 409 });
        const id = P(100 + createdCount++);
        prodBoxes.set(id, { status: 'DRAFT', version: 1 });
        prodEdits.set(id, {
          sku: sent.sku,
          name: sent.name,
          description: sent.description,
          storageInstructions: sent.storageInstructions,
          qualityInformation: sent.qualityInformation,
          categoryId: sent.categoryId,
          unitId: unit.id,
          unitCode: unit.code,
          variants: [],
          visibility: sent.visibility,
          serviceability: sent.serviceability,
          imageAssetIds: sent.imageAssetIds ?? [],
          taxCode: sent.taxCode,
          gstRateBps: sent.gstRateBps,
        });
        return send(res, 201, { data: prodBody(id), requestId: 'r' }, { etag: '"1"' });
      }
      if (url.pathname === '/api/v1/admin/catalogue/products') {
        if (!role) return send(res, 401, {});
        const q = url.searchParams;
        let rows = Array.from({ length: 30 }, (_, i) => prodBody(P(i)));
        if (q.get('status')) rows = rows.filter((x) => x.status === q.get('status'));
        if (q.get('categoryId')) rows = rows.filter((x) => x.categoryId === q.get('categoryId'));
        const limit = Number(q.get('limit') ?? 25);
        const start = Number(q.get('cursor') ?? 0);
        const items = rows.slice(start, start + limit);
        const nextCursor = start + limit < rows.length ? String(start + limit) : null;
        return send(res, 200, { items, nextCursor, requestId: 'r' });
      }
      if (url.pathname === '/api/v1/admin/assets/upload-intents' && req.method === 'POST') {
        if (!role) return send(res, 401, {});
        if (role !== 'SUPER_ADMIN' && role !== 'GENERAL_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const sent = JSON.parse(b || '{}');
        const refuse = (reason, status = 422) => send(res, status, { code: 'UPLOAD_REJECTED', status, meta: { reason } });
        console.log('UPLOAD intent', 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
        if (sent.purpose === 'IMPORT_FILE') {
          if (sent.contentType !== 'text/csv') return refuse('TYPE_NOT_ALLOWED');
          if (!Number.isInteger(sent.sizeBytes) || sent.sizeBytes < 1) return refuse('SIZE_NOT_VALID');
          const csvId = ASSET(assetCount++);
          const csvToken = 'standin-token-' + csvId;
          ASSETS.set(csvId, {
            status: 'PENDING_UPLOAD',
            token: csvToken,
            type: 'text/csv',
            size: sent.sizeBytes,
            name: String(sent.fileName),
            csv: true,
          });
          return send(res, 200, {
            data: {
              id: csvId,
              uploadUrl: `http://127.0.0.1:3999/api/v1/assets/${csvId}/content`,
              requiredHeaders: { 'Content-Type': 'text/csv', 'X-Upload-Token': csvToken },
              expiresAt: new Date(Date.now() + 900000).toISOString(),
              maxBytes: 10 * 1024 * 1024,
              checksumRequired: true,
              status: 'PENDING_UPLOAD',
            },
            requestId: 'r',
          });
        }
        if (sent.purpose !== 'AD_BANNER') return refuse('PURPOSE_NOT_SUPPORTED');
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(sent.contentType)) return refuse('TYPE_NOT_ALLOWED');
        if (!Number.isInteger(sent.sizeBytes) || sent.sizeBytes < 1) return refuse('SIZE_NOT_VALID');
        if (sent.sizeBytes > 5 * 1024 * 1024) return refuse('FILE_TOO_LARGE');
        const id = ASSET(assetCount++);
        const token = 'standin-token-' + id;
        ASSETS.set(id, { status: 'PENDING_UPLOAD', token, type: sent.contentType, size: sent.sizeBytes, name: String(sent.fileName) });
        return send(res, 200, {
          data: {
            id,
            uploadUrl: `http://127.0.0.1:3999/api/v1/assets/${id}/content`,
            requiredHeaders: { 'Content-Type': sent.contentType, 'X-Upload-Token': token },
            expiresAt: new Date(Date.now() + 900000).toISOString(),
            maxBytes: 5 * 1024 * 1024,
            checksumRequired: true,
            status: 'PENDING_UPLOAD',
          },
          requestId: 'r',
        });
      }
      if (url.pathname.startsWith('/api/v1/assets/')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/'); // '', api, v1, assets, id, 'content' | 'complete'
        const asset = ASSETS.get(parts[4]);
        if (!asset) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        const refuse = (reason, status = 422) => send(res, status, { code: 'UPLOAD_REJECTED', status, meta: { reason } });
        if (parts[5] === 'content' && req.method === 'GET') {
          if (asset.status !== 'AVAILABLE') return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          res.writeHead(200, {
            'content-type': 'image/png',
            'content-length': BANNER_PNG.length,
            'cache-control': 'private, max-age=3600',
          });
          return res.end(BANNER_PNG);
        }
        console.log(
          'UPLOAD',
          req.method,
          parts[5],
          'token=' + (req.headers['x-upload-token'] ? 'yes' : 'NO'),
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          'type=' + req.headers['content-type'],
          'length=' + req.headers['content-length'],
        );
        if (parts[5] === 'content' && req.method === 'PUT') {
          if (req.headers['x-upload-token'] !== asset.token) return send(res, 403, { code: 'UPLOAD_TOKEN_INVALID', status: 403 });
          if (req.headers['content-type'] !== asset.type) return refuse('TYPE_MISMATCH');
          if (Number(req.headers['content-length']) !== asset.size) return refuse('SIZE_MISMATCH');
          asset.status = 'UPLOADED';
          if (asset.csv) asset.text = b;
          return send(res, 200, { data: { id: parts[4], status: 'UPLOADED' }, requestId: 'r' });
        }
        if (parts[5] === 'complete' && req.method === 'POST') {
          const sent = JSON.parse(b || '{}');
          if (sent.uploadToken !== asset.token) return send(res, 403, { code: 'UPLOAD_TOKEN_INVALID', status: 403 });
          if (!/^[a-f0-9]{64}$/i.test(sent.checksumSha256 ?? '')) return refuse('CHECKSUM_MISMATCH');
          if (asset.status !== 'UPLOADED') return send(res, 409, { code: 'UPLOAD_NOT_RECEIVED', status: 409 });
          if (asset.name.startsWith('corrupt')) {
            asset.status = 'REJECTED';
            return refuse('NOT_A_VALID_FILE');
          }
          asset.status = 'AVAILABLE';
          return send(res, 200, { data: { id: parts[4], status: 'AVAILABLE' }, requestId: 'r' });
        }
        return send(res, 405, { code: 'METHOD_NOT_ALLOWED', status: 405 });
      }
      if (url.pathname.startsWith('/api/v1/admin/ads')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/'); // '', api, v1, admin, ads, id, action
        const id = parts[5];
        const action = parts[6];
        const sent = b ? JSON.parse(b) : {};
        const refuse = (errors) => send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
        const manager = role === 'SUPER_ADMIN' || role === 'GENERAL_MANAGER';
        const okAd = (a, status = 200) => send(res, status, { data: adBody(a), requestId: 'r' }, { etag: `"${a.version}"` });
        // The whole banner the contract sends: the same checks as the real API's checkAd, in the same order.
        const checkAd = (x) => {
          if (!x.title?.en?.trim() || !x.title?.hi?.trim()) return { path: 'title', message: 'BOTH_LANGUAGES_REQUIRED' };
          if (!/^[0-9a-f]{24}$/.test(x.imageAssetId ?? '')) return { path: 'imageAssetId', message: 'ID_NOT_VALID' };
          if (!x.targeting) return { path: 'targeting', message: 'TARGETING_NOT_VALID' };
          if (x.startsAt && x.endsAt && Date.parse(x.endsAt) <= Date.parse(x.startsAt))
            return { path: 'endsAt', message: 'END_BEFORE_START' };
          if (!x.cta?.label?.en?.trim() || !x.cta?.label?.hi?.trim()) return { path: 'cta.label', message: 'BOTH_LANGUAGES_REQUIRED' };
          if (!['OFFER', 'PRODUCT', 'INTERNAL_PAGE'].includes(x.cta?.destinationType))
            return { path: 'cta.destinationType', message: 'DESTINATION_TYPE_NOT_VALID' };
          return null;
        };
        if (!id) {
          if (req.method === 'GET') {
            const q = url.searchParams;
            let rows = ADS.map(adBody);
            if (q.get('status')) rows = rows.filter((r) => r.status === q.get('status'));
            return send(res, 200, { items: rows, nextCursor: null, requestId: 'r' });
          }
          console.log('ADACT POST ads', 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (!manager) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const bad = checkAd(sent);
          if (bad) return refuse([bad]);
          if (ASSETS.get(sent.imageAssetId)?.status !== 'AVAILABLE')
            return refuse([{ path: 'imageAssetId', message: 'IMAGE_NOT_AVAILABLE' }]);
          const made = { id: ADID(adCount++), ...sent, state: 'DRAFT', version: 1 };
          ADS.push(made);
          return okAd(made, 201);
        }
        const row = ADS.find((a) => a.id === id);
        if (!row) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        console.log(
          'ADACT',
          req.method,
          'ads' + (action ? '/' + action : ''),
          'if-match=' + req.headers['if-match'],
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          b,
        );
        if (!manager) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const version = Number(String(req.headers['if-match'] ?? '').replace(/"/g, ''));
        const stale = () => send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        const conflict = (code, errors) => send(res, 409, { code, status: 409, ...(errors ? { meta: { errors } } : {}) });
        if (req.method === 'PATCH') {
          if (!version) return send(res, 428, { code: 'PRECONDITION_REQUIRED', status: 428 });
          if (version !== row.version) return stale();
          const bad = checkAd(sent);
          if (bad) return refuse([bad]);
          if (row.state === 'ARCHIVED') return conflict('AD_NOT_EDITABLE');
          if (row.state === 'DRAFT') {
            if (ASSETS.get(sent.imageAssetId)?.status !== 'AVAILABLE')
              return refuse([{ path: 'imageAssetId', message: 'IMAGE_NOT_AVAILABLE' }]);
            Object.assign(row, {
              title: sent.title,
              description: sent.description,
              imageAssetId: sent.imageAssetId,
              targeting: sent.targeting,
              startsAt: sent.startsAt,
              endsAt: sent.endsAt,
              cta: sent.cta,
            });
          } else {
            const same =
              JSON.stringify([sent.title, sent.description ?? null, sent.imageAssetId, sent.targeting, sent.startsAt ?? null, sent.cta]) ===
              JSON.stringify([row.title, row.description ?? null, row.imageAssetId, row.targeting, row.startsAt ?? null, row.cta]);
            if (!same) return conflict('AD_FIELDS_LOCKED');
            if (!sent.endsAt) return refuse([{ path: 'endsAt', message: 'REQUIRED' }]);
            if (Date.parse(sent.endsAt) <= Date.now()) return refuse([{ path: 'endsAt', message: 'END_IN_PAST' }]);
            row.endsAt = sent.endsAt;
          }
          row.version += 1;
          return okAd(row);
        }
        if (req.method === 'POST' && action === 'publish') {
          if (!version) return send(res, 428, { code: 'PRECONDITION_REQUIRED', status: 428 });
          if (version !== row.version) return stale();
          if (!['DRAFT', 'PAUSED'].includes(row.state)) return conflict('AD_NOT_PUBLISHABLE');
          const blockers = adBlockers(row);
          if (blockers.length) return conflict('AD_NOT_READY', blockers);
          row.state = 'PUBLISHED';
          row.version += 1;
          return okAd(row);
        }
        if (req.method === 'POST' && (action === 'pause' || action === 'archive')) {
          if (!Number.isInteger(sent.expectedVersion)) return refuse([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
          if (sent.expectedVersion !== row.version) return stale();
          if (action === 'archive') {
            if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
            if (!stepUp.fresh) return stepUpNeeded(res);
            if (row.state === 'ARCHIVED') return conflict('AD_ALREADY_ARCHIVED');
            stepUp.fresh = false;
            row.state = 'ARCHIVED';
          } else {
            if (row.state !== 'PUBLISHED' || adStatus(row) === 'EXPIRED') return conflict('AD_NOT_RUNNING');
            row.state = 'PAUSED';
          }
          row.version += 1;
          return okAd(row);
        }
        return send(res, 405, { code: 'METHOD_NOT_ALLOWED', status: 405 });
      }
      if (url.pathname.startsWith('/api/v1/admin/coupons')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/'); // '', api, v1, admin, coupons, id, action, assignmentId, 'revoke'
        const id = parts[5];
        const action = parts[6];
        const sent = b ? JSON.parse(b) : {};
        const refuse = (errors) => send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
        const manager = role === 'SUPER_ADMIN' || role === 'GENERAL_MANAGER';
        if (!id) {
          if (req.method === 'GET') {
            const q = url.searchParams;
            let rows = COUPONS.map(couponBody);
            if (role === 'MARKETING') rows = rows.filter((r) => ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(r.createdByRole));
            if (q.get('type')) rows = rows.filter((r) => r.discountType === q.get('type'));
            if (q.get('status')) rows = rows.filter((r) => r.status === q.get('status'));
            return send(res, 200, { items: rows, nextCursor: null, requestId: 'r' });
          }
          console.log('OFFACT POST coupons', 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (!manager) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!sent.name?.en?.trim() || !sent.name?.hi?.trim()) return refuse([{ path: 'name', message: 'NAME_BOTH_LANGUAGES' }]);
          if (!sent.discountType) return refuse([{ path: 'discountType', message: 'REQUIRED' }]);
          if (!sent.targeting) return refuse([{ path: 'targeting', message: 'REQUIRED' }]);
          if (sent.minimumQuantity !== undefined || sent.minimumOrderPaise !== undefined)
            return refuse([{ path: 'minimumQuantity', message: 'MINIMUMS_NOT_USED' }]);
          const code = sent.code ? String(sent.code).trim().toUpperCase() : undefined;
          if (code && COUPONS.some((c) => c.code === code)) return send(res, 409, { code: 'COUPON_CODE_TAKEN', status: 409 });
          const made = {
            id: KID(couponCount++),
            ...sent,
            ...(code ? { code } : {}),
            productIds: sent.productIds ?? [],
            status: 'DRAFT',
            redeemedCount: 0,
            createdByRole: role,
            version: 1,
          };
          COUPONS.push(made);
          return send(res, 201, { data: couponBody(made), requestId: 'r' }, { etag: '"1"' });
        }
        const row = COUPONS.find((c) => c.id === id);
        if (!row) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (action === 'assignments' && !parts[7]) {
          const mine = ASSIGNMENTS.filter((a) => a.couponId === id);
          return send(res, 200, { items: mine, nextCursor: null, requestId: 'r' });
        }
        console.log(
          'OFFACT',
          req.method,
          'coupons' + (action ? '/' + action : ''),
          'if-match=' + req.headers['if-match'],
          'idem=' + (req.headers['idempotency-key'] ? 'yes' : 'NO'),
          'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
          b,
        );
        if (action === 'assign') {
          if (!manager && role !== 'MARKETING') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!req.headers['idempotency-key']) return refuse([{ path: 'Idempotency-Key', message: 'REQUIRED' }]);
          if (sent.couponId !== id) return refuse([{ path: 'couponId', message: 'DIFFERS_FROM_PATH' }]);
          if (!Array.isArray(sent.customerIds) || sent.customerIds.length < 1)
            return refuse([{ path: 'customerIds', message: 'LIST_NOT_VALID' }]);
          if (role === 'MARKETING' && sent.customerIds.length !== 1)
            return refuse([{ path: 'customerIds', message: 'MARKETING_ONE_CUSTOMER' }]);
          const live = couponBody(row);
          if (live.status !== 'PUBLISHED') return send(res, 409, { code: 'COUPON_NOT_ASSIGNABLE', status: 409 });
          const notActive = sent.customerIds.flatMap((cid, n) =>
            CUSTOMERS.find((c) => c.id === cid && c.status === 'ACTIVE')
              ? []
              : [{ path: `customerIds[${n}]`, message: 'CUSTOMER_NOT_ACTIVE' }],
          );
          if (notActive.length) return refuse(notActive);
          for (const cid of sent.customerIds)
            if (!ASSIGNMENTS.some((a) => a.couponId === id && a.customerId === cid && a.status === 'ACTIVE'))
              ASSIGNMENTS.push({
                id: AID(10 + ASSIGNMENTS.length),
                couponId: id,
                customerId: cid,
                status: 'ACTIVE',
                assignedBy: { id: 'u2', displayName: role === 'MARKETING' ? 'Meena Joshi' : 'Ravi Kumar', role },
                assignedAt: new Date().toISOString(),
              });
          return send(res, 200, { data: couponBody(row), requestId: 'r' }, { etag: `"${row.version}"` });
        }
        if (parts[7] && parts[8] === 'revoke') {
          if (!manager) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (!req.headers['idempotency-key']) return refuse([{ path: 'Idempotency-Key', message: 'REQUIRED' }]);
          const a = ASSIGNMENTS.find((x) => x.id === parts[7] && x.couponId === id);
          if (!a) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          const reason = typeof sent.reason === 'string' ? sent.reason.trim() : '';
          if (reason.length < 3 || reason.length > 500) return refuse([{ path: 'reason', message: 'REASON_LENGTH' }]);
          if (a.status !== 'ACTIVE') return send(res, 409, { code: 'ASSIGNMENT_NOT_ACTIVE', status: 409 });
          Object.assign(a, {
            status: 'REVOKED',
            revokedAt: new Date().toISOString(),
            revokedBy: { id: 'u2', displayName: 'Ravi Kumar', role },
            revokeReason: reason,
          });
          return send(res, 200, { data: a, requestId: 'r' });
        }
        if (!manager) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        if (req.headers['if-match'] !== `"${row.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        if (action === 'publish') {
          if (row.status !== 'DRAFT') return send(res, 409, { code: 'COUPON_NOT_DRAFT', status: 409 });
          const problems = couponBlockers(row);
          if (problems.length)
            return send(res, 409, {
              code: 'COUPON_NOT_READY',
              status: 409,
              meta: { errors: problems.map((m) => ({ path: 'coupon', message: m })) },
            });
          row.status = 'PUBLISHED';
          row.version += 1;
          return send(res, 200, { data: couponBody(row), requestId: 'r' }, { etag: `"${row.version}"` });
        }
        if (req.method === 'PATCH') {
          const code = sent.code ? String(sent.code).trim().toUpperCase() : undefined;
          if (code && COUPONS.some((c) => c.id !== id && c.code === code))
            return send(res, 409, { code: 'COUPON_CODE_TAKEN', status: 409 });
          if (row.status !== 'DRAFT') {
            const same =
              ['name', 'discountType', 'discountValue', 'targeting', 'productIds'].every(
                (f) => JSON.stringify(sent[f] ?? row[f]) === JSON.stringify(row[f]),
              ) &&
              ['code', 'validFrom', 'usageLimit', 'perCustomerLimit', 'maxDiscountPaise', 'stackingPolicy'].every(
                (f) => (sent[f] ?? row[f]) === row[f],
              );
            if (!same) return send(res, 409, { code: 'COUPON_FIELDS_LOCKED', status: 409 });
            if (!sent.validUntil) return refuse([{ path: 'validUntil', message: 'REQUIRED' }]);
            if (row.validFrom && Date.parse(sent.validUntil) <= Date.parse(row.validFrom))
              return refuse([{ path: 'validUntil', message: 'END_BEFORE_START' }]);
            row.validUntil = new Date(sent.validUntil).toISOString();
          } else {
            Object.assign(row, sent, code ? { code } : {});
          }
          row.version += 1;
          return send(res, 200, { data: couponBody(row), requestId: 'r' }, { etag: `"${row.version}"` });
        }
        return send(res, 404, { code: 'NOT_FOUND', status: 404 });
      }
      if (url.pathname.startsWith('/api/v1/admin/pricing/')) {
        if (!role) return send(res, 401, {});
        if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const parts = url.pathname.split('/'); // '', api, v1, admin, pricing, kind, id, action
        const kind = parts[5];
        const id = parts[6];
        const action = parts[7];
        const sent = b ? JSON.parse(b) : {};
        const refuse = (errors) => send(res, 422, { code: 'VALIDATION_ERROR', status: 422, meta: { errors } });
        const canWrite = role === 'SUPER_ADMIN' || role === 'GENERAL_MANAGER';
        if (kind === 'history') {
          if (req.method !== 'GET') return send(res, 405, { code: 'METHOD_NOT_ALLOWED', status: 405 });
          const q = url.searchParams;
          const day = (n) => new Date(Date.UTC(2026, 11, n, 5, 0)).toISOString();
          const entries = RULES.flatMap((r, i) => [
            {
              ...ruleBody(r),
              changedAt: day(2 + i),
              changeAction: 'PUBLISH',
              changedByUserId: 'u0',
              changeReason: i === 0 ? 'Winter price' : undefined,
            },
            { ...ruleBody(r), changedAt: day(1 + i), changeAction: 'CREATE', changedByUserId: 'u1' },
          ]);
          let rows = entries.sort((a, b) => b.changedAt.localeCompare(a.changedAt));
          if (q.get('productId')) rows = rows.filter((r) => r.productId === q.get('productId'));
          if (q.get('from')) rows = rows.filter((r) => r.changedAt >= q.get('from'));
          if (q.get('to')) rows = rows.filter((r) => r.changedAt < q.get('to'));
          return send(res, 200, { items: rows, nextCursor: null, requestId: 'r' });
        }
        if (kind === 'class-defaults') {
          if (req.method === 'GET') {
            const q = url.searchParams;
            const rows = CLASS_DEFAULTS.filter(
              (d) =>
                (!q.get('pinCodeId') || d.pinCodeId === q.get('pinCodeId')) &&
                (!q.get('customerType') || d.customerType === q.get('customerType')),
            );
            return send(res, 200, { items: rows, nextCursor: null, requestId: 'r' });
          }
          console.log('PRCACT', req.method, 'class-defaults', 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
          if (!canWrite) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          if (req.method !== 'PUT') return send(res, 405, { code: 'METHOD_NOT_ALLOWED', status: 405 });
          const errors = [];
          if (!/^[0-9a-f]{24}$/.test(sent.pinCodeId ?? '')) errors.push({ path: 'pinCodeId', message: 'ID_NOT_VALID' });
          if (!['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'].includes(sent.customerType))
            errors.push({ path: 'customerType', message: 'CUSTOMER_TYPE_NOT_VALID' });
          if (sent.pricingClassId !== undefined && PRICING_CLASSES.find((c) => c.id === sent.pricingClassId)?.status !== 'ACTIVE')
            errors.push({ path: 'pricingClassId', message: 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE' });
          if (errors.length) return refuse(errors);
          const at = CLASS_DEFAULTS.findIndex((d) => d.pinCodeId === sent.pinCodeId && d.customerType === sent.customerType);
          if (sent.pricingClassId === undefined) {
            if (at >= 0) CLASS_DEFAULTS.splice(at, 1);
            return send(res, 200, { data: { pinCodeId: sent.pinCodeId, customerType: sent.customerType }, requestId: 'r' });
          }
          const row = {
            pinCodeId: sent.pinCodeId,
            customerType: sent.customerType,
            pricingClassId: sent.pricingClassId,
            updatedAt: new Date().toISOString(),
          };
          if (at >= 0) CLASS_DEFAULTS[at] = row;
          else CLASS_DEFAULTS.push(row);
          return send(res, 200, { data: row, requestId: 'r' });
        }
        if (kind === 'classes') {
          if (req.method === 'GET') return send(res, 200, { items: PRICING_CLASSES, nextCursor: null, requestId: 'r' });
          console.log(
            'PRCACT',
            req.method,
            'classes',
            'if-match=' + req.headers['if-match'],
            'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
            b,
          );
          if (!canWrite) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          const errors = [];
          if (typeof sent.code !== 'string' || !/^[A-Z0-9_-]{2,40}$/.test(sent.code)) errors.push({ path: 'code', message: 'CODE_FORMAT' });
          if (!sent.name?.en?.trim() || !sent.name?.hi?.trim()) errors.push({ path: 'name', message: 'NAME_BOTH_LANGUAGES' });
          if (!['ACTIVE', 'INACTIVE'].includes(sent.status)) errors.push({ path: 'status', message: 'STATUS_NOT_VALID' });
          if (!id) {
            if (errors.length) return refuse(errors);
            if (PRICING_CLASSES.some((c) => c.code === sent.code)) return send(res, 409, { code: 'CODE_IN_USE', status: 409 });
            const made = {
              id: '0b' + String(PRICING_CLASSES.length + 1).padStart(22, '0'),
              code: sent.code,
              name: sent.name,
              ...(sent.description ? { description: sent.description } : {}),
              status: sent.status,
              version: 1,
            };
            PRICING_CLASSES.push(made);
            return send(res, 200, { data: made, requestId: 'r' }, { etag: '"1"' });
          }
          const row = PRICING_CLASSES.find((c) => c.id === id);
          if (!row) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          if (req.headers['if-match'] !== `"${row.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (sent.code !== row.code) errors.push({ path: 'code', message: 'CODE_IS_FIXED' });
          if (errors.length) return refuse(errors);
          Object.assign(row, { name: sent.name, status: sent.status });
          if (sent.description) row.description = sent.description;
          else delete row.description;
          row.version += 1;
          return send(res, 200, { data: row, requestId: 'r' }, { etag: `"${row.version}"` });
        }
        if (kind === 'rules') {
          if (req.method === 'GET') {
            const q = url.searchParams;
            let rows = RULES;
            for (const f of ['productId', 'pinCodeId', 'pricingClassId', 'customerType'])
              if (q.get(f)) rows = rows.filter((r) => r[f] === q.get(f));
            return send(res, 200, { items: rows.map(ruleBody), nextCursor: null, requestId: 'r' });
          }
          console.log(
            'PRCACT',
            req.method,
            'rules' + (action ? '/' + action : ''),
            'if-match=' + req.headers['if-match'],
            'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
            b,
          );
          if (!canWrite) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
          // the product, unit, variant, PIN code, customer type and class a rule names must fit together
          const links = (v) => {
            const errors = [];
            const pb = /^b0\d{22}$/.test(v.productId ?? '') ? prodBody(v.productId) : null;
            if (!pb) return [{ path: 'productId', message: 'PRODUCT_NOT_FOUND' }];
            if (v.unitCode !== pb.unitCode) errors.push({ path: 'unitCode', message: 'UNIT_DIFFERS_FROM_PRODUCT' });
            if (v.variantId && !pb.variants.some((x) => x.id === v.variantId && x.isActive))
              errors.push({ path: 'variantId', message: 'VARIANT_NOT_FOUND_OR_INACTIVE' });
            if (!pb.serviceability.pinCodeIds.includes(v.pinCodeId))
              errors.push({ path: 'pinCodeId', message: 'PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE' });
            if (!pb.serviceability.customerTypes.includes(v.customerType))
              errors.push({ path: 'customerType', message: 'PRODUCT_DOES_NOT_SERVE_THIS_CUSTOMER_TYPE' });
            if (v.pricingClassId && PRICING_CLASSES.find((c) => c.id === v.pricingClassId)?.status !== 'ACTIVE')
              errors.push({ path: 'pricingClassId', message: 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE' });
            return errors;
          };
          const pick = (v) => ({
            productId: v.productId,
            ...(v.variantId ? { variantId: v.variantId } : {}),
            customerType: v.customerType,
            pinCodeId: v.pinCodeId,
            ...(v.pricingClassId ? { pricingClassId: v.pricingClassId } : {}),
            unitCode: v.unitCode,
            ...(v.unitPricePaise !== undefined ? { unitPricePaise: v.unitPricePaise } : {}),
            ...(v.quantitySlabs ? { quantitySlabs: v.quantitySlabs } : {}),
            effectiveFrom: new Date(v.effectiveFrom).toISOString(),
            ...(v.effectiveTo ? { effectiveTo: new Date(v.effectiveTo).toISOString() } : {}),
          });
          if (!id) {
            const errors = links(sent);
            if (errors.length) return refuse(errors);
            const made = { id: '0d' + String(RULES.length + 1).padStart(22, '0'), ...pick(sent), state: 'DRAFT', version: 1 };
            RULES.push(made);
            return send(res, 200, { data: ruleBody(made), requestId: 'r' }, { etag: '"1"' });
          }
          const row = RULES.find((r) => r.id === id);
          if (!row) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          if (req.headers['if-match'] !== `"${row.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (action === 'publish') {
            if (role === 'ASSISTANT_MANAGER') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
            if (!stepUp.fresh) return stepUpNeeded(res);
            if (row.state !== 'DRAFT') return send(res, 409, { code: 'STATUS_NOT_ALLOWED', status: 409 });
            const problems = [];
            if (prodBody(row.productId).gstRateBps === undefined) problems.push('GST_RATE_MISSING');
            if (Date.parse(row.effectiveFrom) < Date.now()) problems.push('EFFECTIVE_FROM_IN_PAST');
            if (problems.length)
              return send(res, 409, {
                code: 'PUBLISH_BLOCKED',
                status: 409,
                meta: { errors: problems.map((m) => ({ path: 'rule', message: m })) },
              });
            const clash = RULES.find(
              (o) =>
                o.id !== row.id &&
                o.state === 'PUBLISHED' &&
                o.productId === row.productId &&
                o.customerType === row.customerType &&
                o.pinCodeId === row.pinCodeId &&
                (o.pricingClassId ?? '') === (row.pricingClassId ?? '') &&
                (o.variantId ?? '') === (row.variantId ?? '') &&
                (!o.effectiveTo || Date.parse(o.effectiveTo) > Date.parse(row.effectiveFrom)) &&
                (!row.effectiveTo || Date.parse(row.effectiveTo) > Date.parse(o.effectiveFrom)),
            );
            if (clash) return send(res, 409, { code: 'PRICE_WINDOW_OVERLAP', status: 409 });
            stepUp.fresh = false;
            row.state = 'PUBLISHED';
            row.version += 1;
            return send(res, 200, { data: ruleBody(row), requestId: 'r' }, { etag: `"${row.version}"` });
          }
          if (row.state === 'PUBLISHED') {
            // a published rule keeps its price: only the end time may change
            const next = pick(sent);
            const same = (k) => JSON.stringify(next[k]) === JSON.stringify(row[k]);
            const fixed = [
              'productId',
              'variantId',
              'customerType',
              'pinCodeId',
              'pricingClassId',
              'unitCode',
              'unitPricePaise',
              'quantitySlabs',
              'effectiveFrom',
            ];
            if (!fixed.every(same)) return send(res, 409, { code: 'PRICE_CHANGE_NEEDS_NEW_RULE', status: 409 });
            if (next.effectiveTo && Date.parse(next.effectiveTo) <= Date.now())
              return refuse([{ path: 'effectiveTo', message: 'END_IN_THE_PAST' }]);
            if (next.effectiveTo) row.effectiveTo = next.effectiveTo;
            else delete row.effectiveTo;
          } else {
            const errors = links(sent);
            if (errors.length) return refuse(errors);
            const next = pick(sent);
            for (const k of ['variantId', 'pricingClassId', 'unitPricePaise', 'quantitySlabs', 'effectiveTo']) delete row[k];
            Object.assign(row, next);
          }
          row.version += 1;
          return send(res, 200, { data: ruleBody(row), requestId: 'r' }, { etag: `"${row.version}"` });
        }
        return send(res, 404, { code: 'NOT_FOUND', status: 404 });
      }
      if (url.pathname.startsWith('/api/v1/admin/geo/nodes')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/');
        const one = parts.length > 6 ? GEO.find((g) => g.id === parts[parts.length - 1]) : null;
        if (req.method === 'GET') {
          const q = url.searchParams;
          let rows = GEO;
          if (q.get('level')) rows = rows.filter((g) => g.level === q.get('level'));
          if (q.get('parentId')) rows = rows.filter((g) => g.parentId === q.get('parentId'));
          if (q.get('status')) rows = rows.filter((g) => g.status === q.get('status'));
          const limit = Number(q.get('limit') ?? 50);
          const start = Number(q.get('cursor') ?? 0);
          const nextCursor = start + limit < rows.length ? String(start + limit) : null;
          return send(res, 200, { items: rows.slice(start, start + limit), nextCursor, requestId: 'r' });
        }
        const sent = JSON.parse(b || '{}');
        console.log('GACT', req.method, 'if-match=' + req.headers['if-match'], 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'), b);
        if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        if (req.method === 'POST') {
          const errs = geoErrors(sent, false);
          if (errs.length)
            return send(res, 422, {
              code: 'VALIDATION_ERROR',
              status: 422,
              meta: { errors: errs.map((m) => ({ path: 'body', message: m })) },
            });
          const code = sent.code.toUpperCase();
          if (GEO.some((g) => g.level === sent.level && g.code === code)) return send(res, 409, { code: 'GEO_NODE_EXISTS', status: 409 });
          const node = {
            id: 'g' + (GEO.length + 1),
            level: sent.level,
            ...(sent.parentId ? { parentId: sent.parentId } : {}),
            code,
            name: sent.name,
            status: sent.status,
            sortOrder: sent.sortOrder ?? 0,
            version: 1,
          };
          GEO.push(node);
          return send(res, 201, { data: node, requestId: 'r' });
        }
        if (!one) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (req.headers['if-match'] !== `"${one.version}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        if (sent.level !== one.level)
          return send(res, 422, {
            code: 'VALIDATION_ERROR',
            status: 422,
            meta: { errors: [{ path: 'level', message: 'LEVEL_CANNOT_CHANGE' }] },
          });
        if (sent.code.toUpperCase() !== one.code)
          return send(res, 422, {
            code: 'VALIDATION_ERROR',
            status: 422,
            meta: { errors: [{ path: 'code', message: 'CODE_CANNOT_CHANGE' }] },
          });
        if ((sent.parentId ?? null) !== (one.parentId ?? null))
          return send(res, 422, {
            code: 'VALIDATION_ERROR',
            status: 422,
            meta: { errors: [{ path: 'parentId', message: 'PARENT_CANNOT_CHANGE' }] },
          });
        if (sent.status === 'INACTIVE' && one.code === 'DEWAS-C')
          return send(res, 409, { code: 'GEO_AREA_HAS_PENDING_ORDERS', status: 409 });
        Object.assign(one, { name: sent.name, status: sent.status, sortOrder: sent.sortOrder ?? one.sortOrder, version: one.version + 1 });
        return send(res, 200, { data: one, requestId: 'r' });
      }
      if (url.pathname.startsWith('/api/v1/admin/onboarding/')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/');
        const isDecision = ['approve', 'reject'].includes(parts[parts.length - 1]);
        const id = isDecision ? parts[parts.length - 2] : parts[parts.length - 1];
        if (id === 'r404') return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (!isDecision) return send(res, 200, { data: regBody(id), requestId: 'r' });
        const box = regOf(id);
        const key = req.headers['idempotency-key'];
        if (!key || key.length < 16) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
        console.log('DECISION', parts[parts.length - 1], key.length, b);
        if (box.keys.has(key)) return send(res, 200, { data: regBody(id), requestId: 'r' });
        const sent = JSON.parse(b || '{}');
        if (sent.expectedVersion !== box.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        if (box.status !== 'PENDING_APPROVAL') return send(res, 409, { code: 'ONBOARDING_STATE_INVALID', status: 409 });
        const approve = parts[parts.length - 1] === 'approve';
        if (!approve && (typeof sent.reason !== 'string' || sent.reason.trim().length < 5))
          return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
        if (approve && (!Array.isArray(sent.approvedCustomerTypes) || sent.approvedCustomerTypes.length === 0))
          return send(res, 422, { code: 'TYPES_NOT_VALID', status: 422 });
        box.keys.add(key);
        box.status = approve ? 'ACTIVE' : 'REJECTED';
        box.approved = approve ? sent.approvedCustomerTypes : [];
        box.reason = approve ? null : sent.reason;
        box.version += 1;
        return send(res, 200, { data: regBody(id), requestId: 'r' });
      }
      if (url.pathname === '/api/v1/admin/onboarding') {
        if (!role) return send(res, 401, {});
        const wanted = url.searchParams.get('status') ?? 'PENDING_APPROVAL';
        const all = Array.from({ length: 30 }, (_, i) => `r${i}`);
        const rows = all.filter((id) => (regOf(id), regOf(id).status === wanted));
        const limit = Number(url.searchParams.get('limit') ?? 25);
        const start = Number(url.searchParams.get('cursor') ?? 0);
        const items = rows.slice(start, start + limit).map(regBody);
        const nextCursor = start + limit < rows.length ? String(start + limit) : null;
        return send(res, 200, { items, nextCursor, requestId: 'r' });
      }
      if (url.pathname === '/api/v1/admin/reports/sales/monthly' || url.pathname === '/api/v1/admin/reports/sales/yearly') {
        if (!role) return send(res, 401, {});
        if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const monthly = url.pathname.endsWith('monthly');
        const q = url.searchParams;
        console.log('REPORT', monthly ? 'monthly' : 'yearly', q.toString());
        if (monthly ? !q.get('year') || !q.get('month') : !/^\d{4}-\d{2}$/.test(q.get('financialYear') ?? ''))
          return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
        const only = q.get('customerType');
        const types = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'].filter((c) => !only || c === only);
        const breakdown = [
          ...types.map((c, i) => ({
            dimension: 'CUSTOMER_TYPE',
            key: c,
            orders: 10 * (i + 1),
            grossSalesPaise: 1000000 * (i + 1),
            discountPaise: 50000 * (i + 1),
            netSalesPaise: 950000 * (i + 1),
          })),
          { dimension: 'PIN_CODE', key: '455001', orders: 12, grossSalesPaise: 1500000, discountPaise: 70000, netSalesPaise: 1430000 },
        ];
        const sum = (k) => breakdown.filter((r) => r.dimension === 'CUSTOMER_TYPE').reduce((a, r) => a + r[k], 0);
        return send(res, 200, {
          data: {
            period: monthly ? `${q.get('year')}-${String(q.get('month')).padStart(2, '0')}` : q.get('financialYear'),
            basis: 'ORDER_DATE',
            totalOrders: sum('orders'),
            grossSalesPaise: sum('grossSalesPaise'),
            discountPaise: sum('discountPaise'),
            refundPaise: 0,
            invoicedPaise: 0,
            collectedPaise: 0,
            netSalesPaise: sum('netSalesPaise'),
            currency: 'INR',
            breakdown,
            generatedAt: '2026-12-13T10:00:00.000Z',
          },
          requestId: 'r',
        });
      }
      if (url.pathname.startsWith('/api/v1/admin/exports')) {
        if (!role) return send(res, 401, {});
        if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const parts = url.pathname.split('/').slice(5); // [] | [id] | [id, 'download']
        if (req.method === 'POST' && parts.length === 0) {
          if (!stepUp.fresh) return stepUpNeeded(res);
          stepUp.fresh = false;
          if (!req.headers['idempotency-key']) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          const sent = JSON.parse(b || '{}');
          console.log('EXPORT', b);
          if (!['SALES_MONTHLY', 'SALES_YEARLY'].includes(sent.exportType) || sent.watermark !== true)
            return send(res, 422, {
              code: 'VALIDATION_ERROR',
              status: 422,
              meta: { errors: [{ path: 'exportType', message: 'EXPORT_TYPE_NOT_AVAILABLE' }] },
            });
          const id = 'e0' + String(exportJobs.size + 1).padStart(22, '0');
          exportJobs.set(id, {
            id,
            exportType: sent.exportType,
            status: 'QUEUED',
            createdAt: '2026-12-13T10:00:00.000Z',
            watermarked: true,
            reads: 0,
          });
          return send(res, 202, { data: viewJob(exportJobs.get(id)), requestId: 'r' });
        }
        const job = exportJobs.get(parts[0]);
        if (!job) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (parts.length === 1) {
          job.reads += 1;
          if (job.reads === 1) job.status = 'PROCESSING';
          if (job.reads >= 2 && job.status !== 'EXPIRED') job.status = 'READY';
          return send(res, 200, { data: viewJob(job), requestId: 'r' });
        }
        if (job.status !== 'READY') return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (!stepUp.fresh) return stepUpNeeded(res);
        stepUp.fresh = false;
        console.log('EXPORT_DOWNLOAD', job.id);
        res.writeHead(200, {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'content-disposition': 'attachment; filename="x.xlsx"',
        });
        return res.end(Buffer.from('PK-stand-in-not-a-real-workbook'));
      }
      if (url.pathname.startsWith('/api/v1/admin/grievances') || url.pathname.startsWith('/api/v1/admin/privacy-requests')) {
        if (!role) return send(res, 401, {});
        const priv = url.pathname.startsWith('/api/v1/admin/privacy-requests');
        const store = priv ? rightsPriv : rightsGr;
        const parts = url.pathname.split('/').slice(5); // [] | [id] | [id, step]
        if (parts.length === 0) {
          let items = [...store.values()];
          const wanted = url.searchParams.get('status');
          if (wanted) items = items.filter((x) => x.status === wanted);
          return send(res, 200, { items, nextCursor: null, requestId: 'r' });
        }
        const rec = store.get(parts[0]);
        if (!rec) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        if (parts.length === 1) return send(res, 200, { data: rec, requestId: 'r' });
        const sent = JSON.parse(b || '{}');
        console.log('RIGHTS', parts[1], b);
        if (sent.expectedVersion !== rec.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        const bump = (patch) => {
          Object.assign(rec, patch, { version: rec.version + 1 });
          return send(res, 200, { data: rec, requestId: 'r' });
        };
        if (!priv) {
          if (parts[1] === 'acknowledge') {
            if (rec.status !== 'OPEN') return send(res, 409, { code: 'GRIEVANCE_NOT_OPEN', status: 409 });
            return bump({
              status: 'ACKNOWLEDGED',
              acknowledgedAt: '2026-12-13T10:00:00.000Z',
              complaintCopyIssuedAt: '2026-12-13T10:00:01.000Z',
              dueAt: '2027-01-12T10:00:00.000Z',
            });
          }
          if (parts[1] === 'escalate') {
            if (rec.status === 'RESOLVED') return send(res, 409, { code: 'GRIEVANCE_CLOSED', status: 409 });
            return bump({ escalationLevel: rec.escalationLevel + 1 });
          }
          if (parts[1] === 'resolve') {
            if (rec.status !== 'ACKNOWLEDGED') return send(res, 409, { code: 'GRIEVANCE_NOT_ACKNOWLEDGED', status: 409 });
            if (!sent.resolution || sent.resolution.length < 3) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
            const { dueAt, ...rest } = rec;
            void dueAt;
            store.set(parts[0], {
              ...rest,
              status: 'RESOLVED',
              resolution: sent.resolution,
              resolvedAt: '2026-12-13T10:05:00.000Z',
              version: rec.version + 1,
            });
            return send(res, 200, { data: store.get(parts[0]), requestId: 'r' });
          }
        } else if (parts[1] === 'process') {
          const MAP = {
            VERIFY_IDENTITY: ['RECEIVED', 'IDENTITY_VERIFICATION'],
            START: ['IDENTITY_VERIFICATION', 'IN_PROGRESS'],
            FULFIL: ['IN_PROGRESS', 'FULFILLED'],
            PARTIALLY_FULFIL: ['IN_PROGRESS', 'PARTIALLY_FULFILLED'],
            REJECT: ['RECEIVED,IDENTITY_VERIFICATION,IN_PROGRESS', 'REJECTED'],
          };
          const m = MAP[sent.action];
          if (!m) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
          if (!m[0].split(',').includes(rec.status))
            return send(res, 409, {
              code: sent.action === 'START' && rec.status === 'RECEIVED' ? 'IDENTITY_NOT_VERIFIED' : 'PRIVACY_REQUEST_STATE',
              status: 409,
            });
          if (!req.headers['idempotency-key']) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          return bump({
            status: m[1],
            ...(sent.reason ? { reason: sent.reason } : {}),
            ...(sent.outcomeSummary ? { outcomeSummary: sent.outcomeSummary } : {}),
            ...(sent.legalHoldReason ? { legalHoldApplied: true } : {}),
          });
        }
        return send(res, 404, { code: 'NOT_FOUND', status: 404 });
      }
      if (url.pathname.startsWith('/api/v1/admin/orders/')) {
        if (!role) return send(res, 401, {});
        const parts = url.pathname.split('/');
        const isDecision = ['approve', 'reject'].includes(parts[parts.length - 1]);
        const id = isDecision ? parts[parts.length - 2] : parts[parts.length - 1];
        if (id === 'o404') return send(res, 404, { code: 'NOT_FOUND', status: 404 });
        const STEPS = {
          'ready-for-pickup': ['PROCESSING', 'READY_FOR_PICKUP'],
          collected: ['READY_FOR_PICKUP', 'COLLECTED'],
          complete: ['COLLECTED', 'COMPLETED'],
          hold: ['PROCESSING,READY_FOR_PICKUP', 'ON_HOLD'],
          processing: ['ON_HOLD,STOCK_EXCEPTION', 'PROCESSING'],
          cancel: ['PENDING_APPROVAL,CONFIRMED,PAYMENT_PENDING', 'CANCELLED'],
          reprice: ['CONFIRMED,PAYMENT_PENDING', 'CONFIRMED'],
        };
        const last = parts[parts.length - 1];
        if (req.method === 'POST' && STEPS[last]) {
          const box = boxOf(parts[parts.length - 2]);
          const key = req.headers['idempotency-key'];
          if (!key || key.length < 16) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          console.log('STEP', last, b);
          if (box.keys.has(key)) return send(res, 200, orderBody(parts[parts.length - 2]));
          const sent = JSON.parse(b || '{}');
          if (sent.expectedVersion !== box.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (['hold', 'cancel', 'reprice'].includes(last) && (typeof sent.reason !== 'string' || sent.reason.trim().length < 3))
            return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
          if (!STEPS[last][0].split(',').includes(box.status)) return send(res, 409, { code: 'ORDER_STATUS_NOT_ALLOWED', status: 409 });
          if (last === 'cancel' && box.paid) return send(res, 409, { code: 'PAID_ORDER_NEEDS_REFUND', status: 409 });
          if (last === 'hold') box.heldFrom = box.status;
          box.keys.add(key);
          box.status = last === 'processing' && box.heldFrom ? box.heldFrom : STEPS[last][1];
          box.reason = last === 'cancel' ? sent.reason : box.reason;
          box.version += 1;
          return send(res, 200, orderBody(parts[parts.length - 2]));
        }
        if (req.method === 'POST' && ['set-actual-quantity', 'partial-fulfilment'].includes(last)) {
          const oid = parts[parts.length - 2];
          const box = boxOf(oid);
          const key = req.headers['idempotency-key'];
          if (!key || key.length < 16) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          console.log('QTY', last, b);
          const sent = JSON.parse(b || '{}');
          if (!['CONFIRMED', 'PAYMENT_PENDING'].includes(box.status) || box.paid)
            return send(res, 409, { code: 'ORDER_STATUS_NOT_ALLOWED', status: 409 });
          if (last === 'set-actual-quantity') {
            const id1 = { KG: P(1), TRAY: P(2) }[sent.unitCode];
            if (!id1)
              return send(res, 422, {
                code: 'VALIDATION_FAILED',
                status: 422,
                errors: [{ path: 'unitCode', message: 'NO_LINE_WITH_THIS_UNIT' }],
              });
            box.quantities[id1] = sent.measuredQuantity;
          } else {
            const bad = (sent.lines ?? []).flatMap((l, i) =>
              Number(l.fulfilledQuantity) >= 12.5 && l.orderLineId === P(1)
                ? [{ path: `lines[${i}].fulfilledQuantity`, message: 'MUST_BE_LOWER_AND_ABOVE_ZERO' }]
                : [],
            );
            if (bad.length) return send(res, 422, { code: 'VALIDATION_FAILED', status: 422, errors: bad });
            for (const l of sent.lines ?? []) box.quantities[l.orderLineId] = l.fulfilledQuantity;
          }
          box.status = 'CONFIRMED';
          box.version += 1;
          return send(res, 200, orderBody(oid));
        }
        if (req.method === 'PATCH') {
          const box = boxOf(id);
          const key = req.headers['idempotency-key'];
          if (!key || key.length < 16) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
          console.log('EDIT', b);
          const sent = JSON.parse(b || '{}');
          if (sent.expectedVersion !== box.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (!['CONFIRMED', 'PAYMENT_PENDING'].includes(box.status) || box.paid)
            return send(res, 409, { code: 'ORDER_STATUS_NOT_ALLOWED', status: 409 });
          const bad = (sent.lines ?? []).flatMap((l, i) =>
            Number(l.quantity) > 1000 ? [{ path: `lines[${i}].quantity`, message: 'QUANTITY_NOT_VALID' }] : [],
          );
          if (bad.length) return send(res, 422, { code: 'VALIDATION_FAILED', status: 422, errors: bad });
          for (const l of sent.lines ?? []) box.quantities[l.orderLineId] = l.quantity;
          box.status = 'CONFIRMED';
          box.version += 1;
          return send(res, 200, orderBody(id));
        }
        if (!isDecision) return send(res, 200, orderBody(id));
        const orderBox = boxOf(id);
        const key = req.headers['idempotency-key'];
        if (!key || key.length < 16) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
        console.log('DECISION', parts[parts.length - 1], key.length, b);
        if (orderBox.keys.has(key)) return send(res, 200, orderBody(id)); // the same attempt again: same answer, nothing decided twice
        const sent = JSON.parse(b || '{}');
        if (sent.expectedVersion !== orderBox.version) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        if (orderBox.status !== 'PENDING_APPROVAL') return send(res, 409, { code: 'ORDER_NOT_PENDING', status: 409 });
        if (parts[parts.length - 1] === 'reject' && (typeof sent.reason !== 'string' || sent.reason.trim().length < 5))
          return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
        orderBox.keys.add(key);
        orderBox.status = parts[parts.length - 1] === 'approve' ? 'PAYMENT_PENDING' : 'REJECTED';
        orderBox.reason = sent.reason ?? null;
        orderBox.version += 1;
        return send(res, 200, orderBody(id));
      }
      if (url.pathname === '/api/v1/admin/orders') {
        if (!role) return send(res, 401, {});
        const statuses = ['PENDING_APPROVAL', 'CONFIRMED', 'COMPLETED'];
        const all = Array.from({ length: 30 }, (_, i) => ({
          id: `o${i}`,
          orderNumber: `KPF-ORD-${String(i).padStart(12, '0')}`,
          status: statuses[i % 3],
          customerName: 'Ravi Patel',
          customerBusinessName: 'Patel Chicken',
          selectedCustomerType: 'TRADER',
          paymentStatus: i % 3 === 2 ? 'CAPTURED' : 'PENDING',
          pinCode: '455001',
          totalPaise: 123456 + i,
          createdAt: '2026-12-10T10:30:00.000Z',
        }));
        const wanted = url.searchParams.get('status');
        const rows = wanted ? all.filter((o) => o.status === wanted) : all;
        const limit = Number(url.searchParams.get('limit') ?? 25);
        const start = Number(url.searchParams.get('cursor') ?? 0);
        const items = rows.slice(start, start + limit);
        const nextCursor = start + limit < rows.length ? String(start + limit) : null;
        return send(res, 200, { items, nextCursor, requestId: 'r' });
      }
      if (url.pathname === '/api/v1/admin/reports/kpi-catalogue') {
        if (!role) return send(res, 401, {});
        return send(res, 200, {
          items: [
            {
              id: 'orders_placed',
              label: { en: 'Orders placed', hi: 'दिए गए ऑर्डर' },
              format: 'NUMBER',
              permissionKey: 'orders',
              roles: [],
            },
            {
              id: 'net_order_value',
              label: { en: 'Net order value', hi: 'शुद्ध ऑर्डर मूल्य' },
              format: 'CURRENCY',
              permissionKey: 'orders',
              roles: [],
              description: 'Orders after discount, GST included.',
            },
            {
              id: 'orders_pending_approval',
              label: { en: 'Orders waiting for approval', hi: 'अनुमोदन की प्रतीक्षा में ऑर्डर' },
              format: 'NUMBER',
              permissionKey: 'orders',
              roles: [],
            },
            { id: 'tickets_open', label: { en: 'Open tickets', hi: 'खुले टिकट' }, format: 'NUMBER', permissionKey: 'tickets', roles: [] },
          ],
          nextCursor: null,
          requestId: 'r',
        });
      }
      if (url.pathname === '/api/v1/admin/dashboard/preferences' && req.method === 'PUT') {
        if (!role) return send(res, 401, {});
        const body = JSON.parse(b);
        const known = ['orders_placed', 'net_order_value', 'orders_pending_approval', 'tickets_open'];
        console.log(
          'PREFS if-match=' +
            (req.headers['if-match'] ?? 'none') +
            ' ids=' +
            body.selectedKpiIds.join(',') +
            ' pos=' +
            body.layout.map((l) => l.position).join(','),
        );
        if (body.selectedKpiIds.some((id) => !known.includes(id))) return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
        if (kpiPrefs.version && req.headers['if-match'] !== '"' + kpiPrefs.version + '"')
          return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
        kpiPrefs.ids = body.selectedKpiIds;
        kpiPrefs.version += 1;
        const cards = { orders_placed: 128, net_order_value: 24000050, orders_pending_approval: 12, tickets_open: 4 };
        return send(
          res,
          200,
          {
            data: {
              role,
              generatedAt: new Date().toISOString(),
              widgets: kpiPrefs.ids.map((id) => ({ id, label: { en: id }, format: 'NUMBER', value: cards[id] })),
            },
            requestId: 'r',
          },
          { etag: '"' + kpiPrefs.version + '"' },
        );
      }
      if (url.pathname === '/api/v1/admin/dashboard') {
        if (!role) return send(res, 401, {});
        const range = url.searchParams.get('range') ?? 'MONTH';
        const from = url.searchParams.get('from') ?? '2026-12-01';
        const to = url.searchParams.get('to') ?? '2026-12-10';
        if (range === 'CUSTOM' && (Date.parse(to) - Date.parse(from)) / 86400000 > 400)
          return send(res, 422, { code: 'VALIDATION_FAILED', status: 422 });
        const everyCard = [
          { id: 'orders_placed', label: { en: 'Orders placed', hi: 'दिए गए ऑर्डर' }, format: 'NUMBER', value: 128 },
          {
            id: 'net_order_value',
            label: { en: 'Net order value', hi: 'शुद्ध ऑर्डर मूल्य' },
            format: 'CURRENCY',
            value: range === 'TODAY' ? 0 : 24000050,
          },
          {
            id: 'orders_pending_approval',
            label: { en: 'Orders waiting for approval', hi: 'अनुमोदन की प्रतीक्षा में ऑर्डर' },
            format: 'NUMBER',
            value: 12,
          },
          { id: 'tickets_open', label: { en: 'Open tickets', hi: 'खुले टिकट' }, format: 'NUMBER', value: 4 },
        ];
        const widgets = kpiPrefs.ids ? kpiPrefs.ids.map((id) => everyCard.find((c) => c.id === id)) : everyCard;
        return send(
          res,
          200,
          {
            data: { dateRange: { range, from, to, timeZone: 'Asia/Kolkata' }, role, generatedAt: new Date().toISOString(), widgets },
            requestId: 'r',
          },
          kpiPrefs.version ? { etag: '"' + kpiPrefs.version + '"' } : {},
        );
      }
      {
        const m = url.pathname.match(
          /^\/api\/v1\/admin\/users\/(u\d+)(?:\/(deactivate|reactivate|mfa\/reset|mfa\/requirement|activation\/resend))?$/,
        );
        if (m) {
          if (!role) return send(res, 401, {});
          if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN' });
          const u = USERS.find((x) => x.id === m[1]);
          if (!u) return send(res, 404, { code: 'NOT_FOUND', status: 404 });
          const ver = userVersions.get(u.id) ?? 1;
          const out = () => send(res, 200, { data: userBody(u, role), requestId: 'r' }, { etag: `"${userVersions.get(u.id) ?? 1}"` });
          if (req.method === 'GET') return out();
          const sent = JSON.parse(b || '{}');
          console.log(
            'USRACT',
            req.method,
            m[2] ?? 'patch',
            u.id,
            'if-match=' + req.headers['if-match'],
            'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'),
            JSON.stringify(sent),
          );
          if (m[2] === 'activation/resend') {
            if (!['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role)) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
            if (!req.headers['idempotency-key']) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
            if (!stepUp.fresh) return stepUpNeeded(res);
            stepUp.fresh = false;
            if (u.status !== 'PENDING_ACTIVATION') return send(res, 409, { code: 'NOT_PENDING_ACTIVATION', status: 409 });
            linkEnds.set(u.id, oneDay());
            claimable.email = u.email.toLowerCase();
            claimable.role = u.managementRole;
            claimable.used = false;
            console.log('RESEND ' + u.id + ' key=yes');
            return out();
          }
          if (m[2] === 'mfa/reset') {
            if (!stepUp.fresh) return stepUpNeeded(res);
            stepUp.fresh = false;
            if (u.id === 'u0') return send(res, 403, { code: 'SELF_MFA_RESET_REFUSED', status: 403 });
            if (mfaReset.has(u.id)) return send(res, 409, { code: 'MFA_NOT_ENROLLED', status: 409 });
            mfaReset.add(u.id);
            mfaRules.set(u.id, { ...ruleOf(u), enrolled: false });
            // The real reset answers with a smaller record: no version and no two-step verification fields. The page must read the account again.
            return send(res, 200, { data: { ...u, updatedAt: '2026-12-10T06:00:00.000Z' }, requestId: 'r' });
          }
          if (m[2] === 'mfa/requirement') {
            if (role !== 'SUPER_ADMIN') return send(res, 403, { code: 'FORBIDDEN', status: 403 });
            if (!req.headers['idempotency-key']) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
            if (!stepUp.fresh) return stepUpNeeded(res);
            stepUp.fresh = false;
            const rule = ruleOf(u);
            if (['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(u.managementRole))
              return send(res, 409, { code: 'MFA_ALWAYS_REQUIRED', status: 409 });
            if (!['ACTIVE', 'PENDING_ACTIVATION'].includes(u.status)) return send(res, 409, { code: 'ACCOUNT_NOT_IN_USE', status: 409 });
            console.log('MFARULE', u.id, 'required=' + sent.required, 'idem=' + (req.headers['idempotency-key'] ? 'yes' : 'NO'));
            if (typeof sent.required !== 'boolean' || String(sent.reason ?? '').trim().length < 3)
              return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
            if (sent.required !== rule.required) {
              if (!sent.required && rule.enrolled) return send(res, 409, { code: 'MFA_ENROLLED', status: 409 });
              mfaRules.set(u.id, { ...rule, required: sent.required });
              userVersions.set(u.id, ver + 1);
            }
            // The real answer carries the new version in the body but no ETag header.
            return send(res, 200, { data: userBody(u, role), requestId: 'r' });
          }
          if (req.headers['if-match'] !== `"${ver}"`) return send(res, 412, { code: 'VERSION_MISMATCH', status: 412 });
          if (m[2] === 'reactivate') {
            if (!stepUp.fresh) return stepUpNeeded(res);
            stepUp.fresh = false;
          }
          if (m[2]) {
            if (u.id === 'u0') return send(res, 409, { code: 'SELF_ACTION_REFUSED', status: 409 });
            if (m[2] === 'deactivate' ? !['ACTIVE', 'PENDING_ACTIVATION'].includes(u.status) : u.status !== 'DEACTIVATED')
              return send(res, 409, { code: 'STATUS_NOT_ALLOWED', status: 409 });
            if (m[2] === 'deactivate') {
              u.status = 'DEACTIVATED';
              linkEnds.delete(u.id); // the link ends with the account
            } else if (neverActivated.has(u.id)) {
              u.status = 'PENDING_ACTIVATION'; // nobody ever set a password: back to waiting, with a new link
              linkEnds.set(u.id, oneDay());
            } else u.status = 'ACTIVE';
          } else {
            if (sent.mobile && sent.mobile.endsWith('000000000')) return send(res, 409, { code: 'USER_DETAILS_IN_USE', status: 409 });
            if (sent.fullName) u.fullName = sent.fullName;
            if (sent.mobile) u.mobileMasked = '+91 ******' + sent.mobile.slice(-4);
            if (sent.role) u.managementRole = sent.role;
            if (sent.reportsToUserId !== undefined) u.reportsToUserId = sent.reportsToUserId || undefined;
          }
          userVersions.set(u.id, ver + 1);
          return out();
        }
      }
      if (url.pathname === '/api/v1/admin/users' && req.method === 'POST') {
        if (!role) return send(res, 401, {});
        if (!['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role)) return send(res, 403, { code: 'FORBIDDEN', status: 403 });
        const key = req.headers['idempotency-key'];
        if (!key) return send(res, 400, { code: 'IDEMPOTENCY_KEY_REQUIRED', status: 400 });
        if (!stepUp.fresh && !invites.has(key)) return stepUpNeeded(res);
        const sent = JSON.parse(b || '{}');
        console.log('INVITE', JSON.stringify(sent), 'key=yes', 'csrf=' + (req.headers['x-csrf-token'] ? 'yes' : 'NO'));
        if (invites.has(key)) return send(res, 201, invites.get(key), { etag: '"1"' }); // a replay: the same answer, nothing new made
        if (sent.role === 'SUPER_ADMIN' || (role === 'GENERAL_MANAGER' && sent.role === 'GENERAL_MANAGER'))
          return send(res, 403, { code: 'ROLE_NOT_PERMITTED', status: 403 });
        if (sent.password !== undefined || sent.permissions !== undefined) return send(res, 422, { code: 'VALIDATION_ERROR', status: 422 });
        stepUp.fresh = false;
        if (USERS.some((x) => x.email.toLowerCase() === String(sent.email).toLowerCase()) || String(sent.mobile).endsWith('000000000'))
          return send(res, 409, { code: 'USER_DETAILS_IN_USE', status: 409 });
        const u = {
          id: 'u' + USERS.length,
          fullName: sent.fullName,
          email: sent.email,
          mobileMasked: '+91 ******' + String(sent.mobile).slice(-4),
          managementRole: sent.role,
          status: 'PENDING_ACTIVATION',
          createdAt: new Date().toISOString(),
        };
        if (sent.reportsToUserId) u.reportsToUserId = sent.reportsToUserId;
        USERS.push(u);
        neverActivated.add(u.id);
        linkEnds.set(u.id, oneDay());
        claimable.email = u.email.toLowerCase();
        claimable.role = u.managementRole;
        claimable.used = false;
        const body = { data: userBody(u), requestId: 'r' };
        invites.set(key, body);
        return send(res, 201, body, { etag: '"1"' });
      }
      if (url.pathname === '/api/v1/admin/users') {
        if (!role) return send(res, 401, {});
        if (role === 'MARKETING') return send(res, 403, { code: 'FORBIDDEN' });
        const list = USERS.filter(
          (u) =>
            (!url.searchParams.get('role') || u.managementRole === url.searchParams.get('role')) &&
            (!url.searchParams.get('status') || u.status === url.searchParams.get('status')),
        );
        const limit = Number(url.searchParams.get('limit') ?? 25);
        const start = Number(url.searchParams.get('cursor') ?? 0);
        // Waiting rows carry the time their link ends, as the real list does.
        const items = list
          .slice(start, start + limit)
          .map((u) =>
            withRule(u.status === 'PENDING_ACTIVATION' && linkEnds.has(u.id) ? { ...u, activationExpiresAt: linkEnds.get(u.id) } : u, role),
          );
        const nextCursor = start + limit < list.length ? String(start + limit) : null;
        return send(res, 200, { data: null, items, nextCursor, requestId: 'r' });
      }
      if (url.pathname === '/api/v1/auth/logout') {
        res.writeHead(204);
        return res.end();
      }
      send(res, 404, {});
    });
  })
  .listen(3999, '127.0.0.1');
