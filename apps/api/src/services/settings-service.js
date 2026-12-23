// Business settings (D-0149; PRD 6.2, 6.6 and the settings table). Only the keys defined below can be saved; any other key is 404.
// Each key says who may read and change it, because the engine grants "settings" as one function and a later key must not inherit
// another key's rule. Saving needs the current version (If-Match, 428 without, 412 if stale) once a value exists.
import { ObjectId } from 'mongodb';
import { ApiError, workingTime, brandColours, orderRules, invoiceRules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { FILE_ASSETS } from '../db/assets.js';
import { LOCATION_CODE } from '../db/inventory.js';
import { SETTINGS } from '../db/settings.js';
import { TICKET_PRIORITIES } from '../db/tickets.js';
import { parseIfMatch } from '../db/version.js';
import { MASK_FIELDS } from './masking.js';
import { kpisFor } from '../reports/kpis.js';
import { StorageError } from '../uploads/storage.js';

export const LOW_STOCK_MAX = 1_000_000;
export const CONTACT_READ_POLICY = Object.freeze({
  get_contact: Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max: 600, windowSeconds: 60 })]), cooldownSeconds: 0 }),
  get_brand_logo: Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max: 600, windowSeconds: 60 })]), cooldownSeconds: 0 }),
});
const MANAGERS = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// The roles whose dashboard figures the Super Admin can switch off (PRD 16.1). The Super Admin's own are never hidden from them.
const LIMITABLE_ROLES = Object.freeze(['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);
// PRD 3.1: orders are collected 10:00 to 18:00 India time. The Super Admin can change it (PRD 12.5; D-0252).
export const DEFAULT_PICKUP_HOURS = Object.freeze({ opens: '10:00', closes: '18:00' });
const CLOCK_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const MAX_CLOSURES = 60;
const MAX_ADVANCE_DAYS = orderRules.MAX_ADVANCE_DAYS;
const MAX_CATEGORIES = 12;
const isDay = (v) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
// Today's date in India, as YYYY-MM-DD.
const indiaDay = (at) => new Date(at.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
// One line shown to customers, in English and optionally Hindi. Without `required`, both may be empty.
function cleanLine(m, { required }) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => k !== 'en' && k !== 'hi')) throw 'MESSAGE_NOT_VALID';
  const line = {};
  for (const lang of ['en', 'hi']) {
    const text = m[lang] === undefined ? '' : m[lang];
    // eslint-disable-next-line no-control-regex -- a control character in the line is what is refused
    if (typeof text !== 'string' || text.length > 200 || /[\u0000-\u001F\u007F]/.test(text)) throw 'MESSAGE_NOT_VALID';
    if (text.trim() !== '') line[lang] = text.trim();
  }
  if (!line.en && (required || line.hi)) throw 'MESSAGE_NOT_VALID';
  return line;
}
const usableLogo = (db, assetId) =>
  db.collection(FILE_ASSETS).findOne({ _id: new ObjectId(assetId), purpose: 'BRAND_LOGO', status: 'AVAILABLE' });
// A value check returns the cleaned value or throws a message code. `exists` then checks what the value points at.
const KEYS = Object.freeze({
  // PRD 17.2 (D-0300): the logo the website and the app show. { assetId: null } takes it away.
  BRAND_LOGO: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'assetId') throw 'FIELDS_NOT_ALLOWED';
      const { assetId } = value;
      if (assetId !== null && !(typeof assetId === 'string' && /^[a-f0-9]{24}$/.test(assetId))) throw 'LOGO_NOT_VALID';
      return { assetId };
    },
    async exists({ assetId }, db) {
      if (assetId !== null && !(await usableLogo(db, assetId))) throw 'LOGO_NOT_VALID';
    },
  }),
  LOW_STOCK_THRESHOLD: Object.freeze({
    roles: MANAGERS,
    clean(value) {
      const keys = Object.keys(value);
      if (keys.length !== 1 || keys[0] !== 'quantity') throw 'FIELDS_NOT_ALLOWED';
      const q = value.quantity;
      if (!Number.isInteger(q) || q < 0 || q > LOW_STOCK_MAX) throw 'QUANTITY_NOT_VALID';
      return { quantity: q };
    },
  }),
  // PRD 17.4: the business WhatsApp number the app's button opens, and the first line of the chat.
  WHATSAPP_CONTACT: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).sort().join() !== 'message,number') throw 'FIELDS_NOT_ALLOWED';
      const number = typeof value.number === 'string' ? value.number.replace(/[\s-]/g, '') : '';
      if (!WHATSAPP_NUMBER.test(number)) throw 'NUMBER_NOT_VALID';
      return { number, message: cleanLine(value.message, { required: true }) };
    },
  }),
  // PRD 10.7 (D-0335): the company's own details as they are printed on invoices. Nothing is issued until they are complete and
  // switched on; the application fills none of them in.
  INVOICE_PROFILE: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean: (value) => invoiceRules.cleanInvoiceProfile(value),
  }),
  // PRD 13.3 (D-0281): whether the Super Admin records cash taken at the counter. Off until switched on.
  CONSOLIDATED_STATEMENT: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'enabled' || typeof value.enabled !== 'boolean') throw 'FIELDS_NOT_ALLOWED';
      return { enabled: value.enabled };
    },
  }),
  // PRD 11.4 (D-0313): whether a stock adjustment must carry a photograph. Optional until the Super Admin says otherwise.
  STOCK_EVIDENCE: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'required' || typeof value.required !== 'boolean') throw 'FIELDS_NOT_ALLOWED';
      return { required: value.required };
    },
  }),
  COUNTER_CASH: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'enabled' || typeof value.enabled !== 'boolean') throw 'FIELDS_NOT_ALLOWED';
      return { enabled: value.enabled };
    },
  }),
  // PRD 13.3 (D-0340): how cash receipts are numbered (typed from the farm's receipt book, or given by the system) and who may
  // approve cash that the Marketing team collected.
  CASH_POLICY: Object.freeze({
    roles: MANAGERS,
    clean(value) {
      if (Object.keys(value).sort().join() !== 'approvers,prefix,receiptNumbering') throw 'FIELDS_NOT_ALLOWED';
      const { approvers, receiptNumbering } = value;
      if (!['ANY', 'SUPER_ADMIN', 'GENERAL_MANAGER'].includes(approvers)) throw 'APPROVERS_NOT_VALID';
      if (!['BOOK', 'AUTO'].includes(receiptNumbering)) throw 'NUMBERING_NOT_VALID';
      const prefix = typeof value.prefix === 'string' ? value.prefix.trim().toUpperCase() : '';
      if (!/^([A-Z0-9-]{1,8})?$/.test(prefix) || (receiptNumbering === 'AUTO' && !prefix)) throw 'PREFIX_NOT_VALID';
      return { approvers, receiptNumbering, prefix };
    },
  }),
  // PRD 12.5: when an order can be collected, shown to customers.
  PICKUP_HOURS: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (!['closes,opens', 'closes,opens,sameDayCutoff'].includes(Object.keys(value).sort().join())) throw 'FIELDS_NOT_ALLOWED';
      const { opens, closes, sameDayCutoff = null } = value;
      const time = (v) => typeof v === 'string' && CLOCK_TIME.test(v);
      if (!time(opens) || !time(closes) || opens >= closes) throw 'HOURS_NOT_VALID';
      // PRD 3.2: orders placed after this time are not ready the same day (D-0320). None until the Super Admin gives one.
      if (sameDayCutoff !== null && (!time(sameDayCutoff) || sameDayCutoff >= closes)) throw 'CUTOFF_NOT_VALID';
      return { opens, closes, ...(sameDayCutoff ? { sameDayCutoff } : {}) };
    },
  }),
  // PRD 3.2, 12.5: days the farm is closed, and the message shown with them (D-0256).
  FARM_CLOSURES: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).sort().join() !== 'dates,note') throw 'FIELDS_NOT_ALLOWED';
      const { dates, note: m } = value;
      if (!Array.isArray(dates) || dates.length > MAX_CLOSURES || !dates.every(isDay)) throw 'DATES_NOT_VALID';
      return { dates: [...new Set(dates)].sort(), note: cleanLine(m, { required: false }) };
    },
  }),
  // PRD 3.2, 12.5, 25: whether a customer may ask for a collection date ahead, and how far (D-0326). Off until the Super Admin says so.
  ADVANCE_ORDERS: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).sort().join() !== 'enabled,maxDaysAhead,note') throw 'FIELDS_NOT_ALLOWED';
      const { enabled, maxDaysAhead, note: m } = value;
      if (typeof enabled !== 'boolean') throw 'FIELDS_NOT_ALLOWED';
      if (!Number.isInteger(maxDaysAhead) || maxDaysAhead < 1 || maxDaysAhead > MAX_ADVANCE_DAYS) throw 'DAYS_NOT_VALID';
      return { enabled, maxDaysAhead, note: cleanLine(m, { required: false }) };
    },
  }),
  // PRD 6.3, 6.4, 25: what an Assistant Manager does not see (D-0259).
  AM_MASKING: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'fields') throw 'FIELDS_NOT_ALLOWED';
      const { fields } = value;
      if (!Array.isArray(fields) || !fields.every((f) => MASK_FIELDS.includes(f))) throw 'MASK_FIELDS_NOT_VALID';
      return { fields: MASK_FIELDS.filter((f) => fields.includes(f)) };
    },
  }),
  // PRD 16.1: the dashboard figures a role may not see or choose (D-0276). Only what is listed is switched off, so a new figure shows.
  KPI_ROLE_WIDGETS: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'hidden') throw 'FIELDS_NOT_ALLOWED';
      const { hidden } = value;
      if (!hidden || typeof hidden !== 'object' || Array.isArray(hidden) || Object.keys(hidden).some((r) => !LIMITABLE_ROLES.includes(r)))
        throw 'ROLES_NOT_VALID';
      const out = {};
      for (const role of LIMITABLE_ROLES) {
        const ids = hidden[role] ?? [];
        const known = kpisFor(role).map((k) => k.id);
        if (!Array.isArray(ids) || !ids.every((id) => known.includes(id))) throw 'KPIS_NOT_VALID';
        if (ids.length > 0) out[role] = known.filter((id) => ids.includes(id));
      }
      return { hidden: out };
    },
  }),
  // PRD 18.3 (D-0278): when an unresolved ticket moves up a level by itself, how long a resolved one may be reopened, and which hours
  // count. Nothing is built in: with no policy saved, nothing moves by itself and reopening is as it was (staff only, any time).
  TICKET_POLICY: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).sort().join() !== 'escalateAfterHours,reopen,workingHours') throw 'FIELDS_NOT_ALLOWED';
      const whole = (v, max) => v === null || v === undefined || (Number.isInteger(v) && v >= 1 && v <= max);
      const { escalateAfterHours: after, reopen, workingHours } = value;
      if (!isObject(after) || Object.keys(after).some((k) => !TICKET_PRIORITIES.includes(k))) throw 'PRIORITIES_NOT_VALID';
      const escalateAfterHours = {};
      for (const priority of TICKET_PRIORITIES) {
        const row = after[priority];
        if (row === undefined) continue;
        if (!isObject(row) || Object.keys(row).some((k) => k !== 'L2' && k !== 'L3') || !whole(row.L2, 720) || !whole(row.L3, 720))
          throw 'HOURS_NOT_VALID';
        escalateAfterHours[priority] = { L2: row.L2 ?? null, L3: row.L3 ?? null };
      }
      if (!isObject(reopen) || Object.keys(reopen).some((k) => k !== 'staffDays' && k !== 'customerDays')) throw 'DAYS_NOT_VALID';
      if (!whole(reopen.staffDays, 365) || !whole(reopen.customerDays, 90)) throw 'DAYS_NOT_VALID';
      let hours = null;
      if (workingHours !== null) {
        const { days, from, to, skipClosedDays } = workingHours ?? {};
        if (!isObject(workingHours) || Object.keys(workingHours).some((k) => !['days', 'from', 'to', 'skipClosedDays'].includes(k)))
          throw 'WORKING_HOURS_NOT_VALID';
        if (!Array.isArray(days) || days.length === 0 || days.some((d) => !workingTime.WEEK_DAYS.includes(d)))
          throw 'WORKING_HOURS_NOT_VALID';
        const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
        if (!clock.test(from ?? '') || !clock.test(to ?? '') || from >= to || typeof skipClosedDays !== 'boolean')
          throw 'WORKING_HOURS_NOT_VALID';
        hours = { days: workingTime.WEEK_DAYS.filter((d) => days.includes(d)), from, to, skipClosedDays };
      }
      return {
        escalateAfterHours,
        reopen: { staffDays: reopen.staffDays ?? null, customerDays: reopen.customerDays ?? null },
        workingHours: hours,
      };
    },
    // Automatic moves are counted from the moment they were switched on, so that old open tickets do not all jump at once.
    stamp(value, previous, at) {
      const moves = (v) => Object.values(v?.escalateAfterHours ?? {}).some((row) => row.L2 !== null || row.L3 !== null);
      return { ...value, escalationSince: moves(value) ? (moves(previous) ? previous.escalationSince : at.toISOString()) : null };
    },
  }),
  // PRD 18.3: hours in which a ticket should get its first answer and be resolved, per priority (D-0267). No figure is built in.
  TICKET_TARGETS: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'targets') throw 'FIELDS_NOT_ALLOWED';
      const { targets } = value;
      if (!targets || typeof targets !== 'object' || Object.keys(targets).sort().join() !== [...TICKET_PRIORITIES].sort().join())
        throw 'TARGETS_NOT_VALID';
      const hours = (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= MAX_TARGET_HOURS);
      const out = {};
      for (const priority of TICKET_PRIORITIES) {
        const row = targets[priority];
        if (!row || Object.keys(row).sort().join() !== 'resolveHours,respondHours') throw 'TARGETS_NOT_VALID';
        if (!hours(row.respondHours) || !hours(row.resolveHours)) throw 'TARGETS_NOT_VALID';
        out[priority] = { respondHours: row.respondHours, resolveHours: row.resolveHours };
      }
      return { targets: out };
    },
  }),
  // PRD 17.2: the two brand colours of the website and the app (D-0319). Both null goes back to the built-in palette.
  BRAND_COLOURS: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).sort().join() !== 'accent,primary') throw 'FIELDS_NOT_ALLOWED';
      if (value.primary === null && value.accent === null) return { primary: null, accent: null };
      const made = brandColours.brandPalette(value);
      if (!made.ok) throw `${made.field.toUpperCase()}_${made.code}`;
      return { primary: brandColours.colourOf(value.primary), accent: brandColours.colourOf(value.accent) };
    },
  }),
  // PRD 18.1, 25: the categories offered on a new support request (D-0257). A ticket stores the English name.
  TICKET_CATEGORIES: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'categories') throw 'FIELDS_NOT_ALLOWED';
      const list = value.categories;
      if (!Array.isArray(list) || list.length < 1 || list.length > MAX_CATEGORIES) throw 'CATEGORIES_NOT_VALID';
      const categories = list.map((c) => cleanLine(c, { required: true }));
      if (categories.some((c) => c.en.length > 60 || (c.hi ?? '').length > 60)) throw 'CATEGORIES_NOT_VALID';
      if (new Set(categories.map((c) => c.en.toLowerCase())).size !== categories.length) throw 'CATEGORIES_REPEAT';
      return { categories };
    },
  }),
  // PRD 18.3: the stages staff can give an open ticket (D-0328), such as "In progress". None until the Super Admin saves them.
  // `customerSees` decides whether the customer is shown the stage.
  TICKET_STAGES: Object.freeze({
    roles: Object.freeze(['SUPER_ADMIN']),
    clean(value) {
      if (Object.keys(value).join() !== 'stages') throw 'FIELDS_NOT_ALLOWED';
      const list = value.stages;
      if (!Array.isArray(list) || list.length > MAX_CATEGORIES) throw 'STAGES_NOT_VALID';
      const stages = list.map((item) => {
        if (!item || typeof item !== 'object' || typeof item.customerSees !== 'boolean') throw 'STAGES_NOT_VALID';
        const { customerSees, ...names } = item;
        const line = cleanLine(names, { required: true });
        if (line.en.length > 60 || (line.hi ?? '').length > 60) throw 'STAGES_NOT_VALID';
        return { ...line, customerSees };
      });
      if (new Set(stages.map((c) => c.en.toLowerCase())).size !== stages.length) throw 'STAGES_REPEAT';
      return { stages };
    },
  }),
});
const MAX_TARGET_HOURS = 720; // 30 days; an engineering bound, not a business figure
const WHATSAPP_NUMBER = /^\+[1-9][0-9]{9,14}$/;
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no such setting.');
const stale = () => new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This setting was changed elsewhere. Reload and try again.');
const toResource = (row) => ({
  key: row.key,
  value: row.value,
  version: row.version,
  updatedAt: row.updatedAt.toISOString(),
  ...(row.updatedBy ? { updatedBy: { id: String(row.updatedBy.id), displayName: row.updatedBy.fullName, role: row.updatedBy.role } } : {}),
});

export function createSettingsService({ storage, db, clock = () => new Date() }) {
  const rows = db.collection(SETTINGS);
  const allowed = (key, role) => Object.hasOwn(KEYS, key) && KEYS[key].roles.includes(role);
  return Object.freeze({
    /** The low-stock threshold in whole units, or null while none is set. Used by the dashboard. */
    async lowStockThreshold() {
      const row = await rows.findOne({ key: 'LOW_STOCK_THRESHOLD' });
      return row ? row.value.quantity : null;
    },
    /** The dashboard figures switched off for this role; none until the Super Admin chooses. */
    async hiddenKpis(role) {
      const row = await rows.findOne({ key: 'KPI_ROLE_WIDGETS' });
      return row?.value.hidden?.[role] ?? [];
    },
    /** Response and resolution targets by priority, or null while none are saved. */
    async ticketTargets() {
      const row = await rows.findOne({ key: 'TICKET_TARGETS' });
      return row?.value.targets ?? null;
    },
    /** The saved support policy with the closed days it may skip, or null while none is saved. */
    async ticketPolicy() {
      const row = await rows.findOne({ key: 'TICKET_POLICY' });
      if (!row) return null;
      const closures = row.value.workingHours?.skipClosedDays ? await rows.findOne({ key: 'FARM_CLOSURES' }) : null;
      return { ...row.value, closedDays: closures?.value.dates ?? [] };
    },
    /** The stages staff may give an open ticket, none until saved. */
    async ticketStages() {
      return (await rows.findOne({ key: 'TICKET_STAGES' }))?.value.stages ?? [];
    },
    /** Whether counter cash may be recorded; no until the Super Admin says so. */
    async consolidatedStatementEnabled() {
      const row = await rows.findOne({ key: 'CONSOLIDATED_STATEMENT' });
      return row?.value.enabled === true;
    },
    /** How cash receipts are numbered and who approves; typed numbers and either manager until saved. */
    async cashPolicy() {
      const row = await rows.findOne({ key: 'CASH_POLICY' });
      return row?.value ?? { approvers: 'ANY', receiptNumbering: 'BOOK', prefix: '' };
    },
    async counterCashEnabled() {
      const row = await rows.findOne({ key: 'COUNTER_CASH' });
      return row?.value.enabled === true;
    },
    /** The kinds of detail masked for Assistant Managers; none until the Super Admin chooses. */
    async maskedFields() {
      const row = await rows.findOne({ key: 'AM_MASKING' });
      return row?.value.fields ?? [];
    },
    /** The logo itself: { type, buffer, checksum } or null. */
    async logo() {
      const assetId = (await rows.findOne({ key: 'BRAND_LOGO' }))?.value.assetId;
      const asset = assetId ? await usableLogo(db, assetId) : null;
      if (!asset?.storageKey || !storage) return null;
      try {
        const buffer = await storage.read('assets', asset.storageKey, { maxBytes: Number(asset.bytes) });
        return { type: asset.detectedType, buffer, checksum: asset.checksumSha256 };
      } catch (err) {
        if (err instanceof StorageError) return null;
        throw err;
      }
    },
    /** What the public app may know: the WhatsApp destination, and where and when orders are collected. */
    async publicContact() {
      const [wa, hours, closures, kinds, place, mark, colours, advance] = await Promise.all([
        rows.findOne({ key: 'WHATSAPP_CONTACT' }),
        rows.findOne({ key: 'PICKUP_HOURS' }),
        rows.findOne({ key: 'FARM_CLOSURES' }),
        rows.findOne({ key: 'TICKET_CATEGORIES' }),
        // The farm's address is shown only after the Super Admin has confirmed it.
        db.collection('inventoryLocations').findOne({ code: LOCATION_CODE, validatedAt: { $ne: null } }),
        rows.findOne({ key: 'BRAND_LOGO' }),
        rows.findOne({ key: 'BRAND_COLOURS' }),
        rows.findOne({ key: 'ADVANCE_ORDERS' }),
      ]);
      const palette = colours?.value.primary ? brandColours.brandPalette(colours.value) : null;
      const { opens, closes, sameDayCutoff } = hours?.value ?? DEFAULT_PICKUP_HOURS;
      const today = indiaDay(clock());
      const closedOn = (closures?.value.dates ?? []).filter((d) => d >= today);
      const note = closures?.value.note;
      const ahead = advance?.value.enabled ? advance.value : null;
      const pickup = {
        hours: { opens, closes },
        ...(ahead ? { advance: { maxDaysAhead: ahead.maxDaysAhead, ...(ahead.note.en ? { note: ahead.note } : {}) } } : {}),
        ...(sameDayCutoff ? { sameDayCutoff } : {}),
        ...(place ? { place: { name: place.name, address: place.address } } : {}),
        ...(closedOn.length > 0 ? { closedOn } : {}),
        // the message belongs to the closures: it goes when the last of them has passed
        ...(closedOn.length > 0 && note?.en ? { notice: { en: note.en, ...(note.hi ? { hi: note.hi } : {}) } } : {}),
      };
      // Absent until saved: the apps then offer their built-in list.
      const extra = {
        ...(kinds ? { ticketCategories: kinds.value.categories.map((c) => ({ en: c.en, ...(c.hi ? { hi: c.hi } : {}) })) } : {}),
        // absent without a logo: the apps then show their own mark
        ...(mark?.value.assetId ? { logo: { id: mark.value.assetId } } : {}),
        // absent while the built-in palette is used
        ...(palette?.ok ? { theme: palette.value } : {}),
      };
      if (!wa) return { whatsapp: null, pickup, ...extra };
      const { number, message } = wa.value;
      return { whatsapp: { number, message: { en: message.en, ...(message.hi ? { hi: message.hi } : {}) } }, pickup, ...extra };
    },
    async list({ role }) {
      const mine = Object.keys(KEYS).filter((k) => allowed(k, role));
      const found = await rows
        .find({ key: { $in: mine } })
        .sort({ key: 1 })
        .toArray();
      return { items: found.map(toResource), nextCursor: null };
    },
    async get({ role, key }) {
      if (!allowed(key, role)) throw notFound();
      const row = await rows.findOne({ key });
      if (!row) throw notFound();
      return { status: 200, data: toResource(row), version: row.version };
    },
    async save({ actor, key, body, ifMatch, ip, requestId }) {
      if (!allowed(key, actor.role)) throw notFound();
      let value;
      try {
        value = KEYS[key].clean(body.value);
        await KEYS[key].exists?.(value, db);
      } catch (code) {
        if (typeof code !== 'string') throw code;
        throw validation('value', code);
      }
      const reason = body.reason ?? null;
      if (reason !== null && (typeof reason !== 'string' || reason.length > 500)) throw validation('reason', 'REASON_NOT_VALID');
      const at = clock();
      const who = { id: String(actor.id), role: actor.role, fullName: actor.fullName };
      const before = await rows.findOne({ key });
      if (KEYS[key].stamp) value = KEYS[key].stamp(value, before?.value, at);
      let row;
      if (!before) {
        // The first save has no earlier version to match, so it needs no If-Match; it is a create (D-0149).
        try {
          await rows.insertOne({ key, value, updatedBy: who, version: 1, createdAt: at, updatedAt: at });
        } catch (err) {
          if (err?.code !== 11000) throw err;
          throw stale();
        }
        row = await rows.findOne({ key });
      } else {
        const expected = parseIfMatch(ifMatch);
        if (body.expectedVersion !== undefined && body.expectedVersion !== expected)
          throw validation('expectedVersion', 'DOES_NOT_MATCH_IF_MATCH');
        row = await rows.findOneAndUpdate(
          { key, version: expected },
          { $set: { value, updatedBy: who, updatedAt: at }, $inc: { version: 1 } },
          { returnDocument: 'after' },
        );
        if (!row) throw stale();
      }
      await appendAuditEvent(
        db,
        {
          actorUserId: who.id,
          actorRole: who.role,
          actorName: who.fullName,
          action: 'SETTING_CHANGED',
          module: 'settings',
          targetType: 'setting',
          targetId: key,
          before: before ? { value: before.value, version: before.version } : null,
          after: { value: row.value, version: row.version },
          ip: ip ?? null,
          requestId,
          reason,
        },
        { clock },
      );
      return { status: 200, data: toResource(row), version: row.version };
    },
  });
}
