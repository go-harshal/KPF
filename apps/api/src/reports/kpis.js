// The KPI library (D-0137; PRD 16.2). Fixed in code: the PRD lets Super Admin manage the library and the widgets per role, but the
// settings operations are not built, so the list and who may see each card are decided here and recorded in DECISIONS.md.
// Every order KPI counts orders by the day the order was placed (order date), in IST; point-in-time KPIs ignore the date range.
// CURRENCY values are whole paise. Cancelled and rejected orders are left out of every money value.
const ALL = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);
const MANAGERS = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']);
const def = (id, en, hi, format, roles, group, description) =>
  Object.freeze({ id, label: Object.freeze({ en, hi }), format, roles, permissionKey: `dashboard.${group}`, description });

export const KPI_LIBRARY = Object.freeze([
  def('orders_placed', 'Orders placed', 'दिए गए ऑर्डर', 'NUMBER', ALL, 'orders', 'Orders placed in the period (by order date), any status.'),
  def(
    'orders_pending_approval',
    'Orders waiting for approval',
    'अनुमोदन की प्रतीक्षा में ऑर्डर',
    'NUMBER',
    ALL,
    'orders',
    'Orders placed in the period that are still waiting for approval.',
  ),
  def(
    'orders_approved',
    'Orders approved',
    'अनुमोदित ऑर्डर',
    'NUMBER',
    ALL,
    'orders',
    'Orders placed in the period that have been approved at some point.',
  ),
  def('orders_rejected', 'Orders rejected', 'अस्वीकृत ऑर्डर', 'NUMBER', ALL, 'orders', 'Orders placed in the period that are now rejected.'),
  def('orders_cancelled', 'Orders cancelled', 'रद्द ऑर्डर', 'NUMBER', ALL, 'orders', 'Orders placed in the period that are now cancelled.'),
  def('orders_completed', 'Orders completed', 'पूर्ण ऑर्डर', 'NUMBER', ALL, 'orders', 'Orders placed in the period that are now completed.'),
  def(
    'gross_order_value',
    'Gross order value',
    'कुल ऑर्डर मूल्य',
    'CURRENCY',
    ALL,
    'sales',
    'Sum of order subtotals before discounts, in paise, excluding cancelled and rejected orders.',
  ),
  def(
    'discount_given',
    'Discounts given',
    'दी गई छूट',
    'CURRENCY',
    ALL,
    'sales',
    'Sum of coupon discounts, in paise, excluding cancelled and rejected orders.',
  ),
  def(
    'net_order_value',
    'Net order value',
    'शुद्ध ऑर्डर मूल्य',
    'CURRENCY',
    ALL,
    'sales',
    'Sum of order totals after discounts (GST included), in paise, excluding cancelled and rejected orders.',
  ),
  def(
    'average_order_value',
    'Average order value',
    'औसत ऑर्डर मूल्य',
    'CURRENCY',
    ALL,
    'sales',
    'Net order value divided by the number of counted orders, in paise (whole paise, rounded down).',
  ),
  def(
    'new_registrations',
    'New registrations',
    'नए पंजीकरण',
    'NUMBER',
    MANAGERS,
    'customers',
    'Customer registrations submitted in the period (drafts are not counted).',
  ),
  def(
    'pending_customer_approvals',
    'Customers waiting for approval',
    'अनुमोदन की प्रतीक्षा में ग्राहक',
    'NUMBER',
    MANAGERS,
    'customers',
    'Right now, ignoring the period.',
  ),
  def(
    'tickets_open',
    'Open tickets',
    'खुले टिकट',
    'NUMBER',
    MANAGERS,
    'support',
    'Right now, ignoring the period: new, assigned, escalated or reopened.',
  ),
  def('tickets_escalated', 'Escalated tickets', 'बढ़ाए गए टिकट', 'NUMBER', MANAGERS, 'support', 'Right now, ignoring the period.'),
  def('tickets_opened', 'Tickets opened', 'खोले गए टिकट', 'NUMBER', MANAGERS, 'support', 'Tickets created in the period.'),
  def('tickets_resolved', 'Tickets resolved', 'हल किए गए टिकट', 'NUMBER', MANAGERS, 'support', 'Tickets resolved in the period.'),
]);

export const KPI_IDS = Object.freeze(KPI_LIBRARY.map((k) => k.id));
export const kpisFor = (role) => KPI_LIBRARY.filter((k) => k.roles.includes(role));
