// The invoice as a PDF, in English or Hindi (PRD 10.7). Everything printed comes from the stored invoice; nothing is worked out again.
// Fonts are the Noto files shipped with the API (SIL Open Font License), which shape Devanagari correctly.
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const font = (name) => fileURLToPath(new URL(`../../assets/fonts/${name}.ttf`, import.meta.url));
const FONTS = {
  latin: font('NotoSans'),
  latinBold: font('NotoSans_bold'),
  deva: font('NotoSansDevanagari'),
  devaBold: font('NotoSansDevanagari_bold'),
};
const DEVANAGARI = /[\u0900-\u097f]/;

const WORDS = {
  en: {
    TAX_INVOICE: 'Tax Invoice',
    CREDIT_NOTE: 'Credit Note',
    creditNumber: 'Credit note number',
    against: 'Against invoice',
    creditGrand: 'Credit note total (₹)',
    BILL_OF_SUPPLY: 'Bill of Supply',
    cancelled: 'CANCELLED',
    INVOICE: 'Invoice',
    number: 'Invoice number',
    date: 'Date of issue',
    order: 'Order',
    gstin: 'GSTIN',
    state: 'State',
    billTo: 'Billed to',
    supply: 'Place of supply',
    handover: 'Goods are collected at the farm',
    reverse: 'Tax payable on reverse charge: No',
    sno: '#',
    item: 'Description',
    hsn: 'HSN',
    qty: 'Quantity',
    rate: 'Rate (incl. GST)',
    value: 'Value',
    discount: 'Discount',
    taxable: 'Taxable value',
    gst: 'GST %',
    cgst: 'CGST',
    sgst: 'SGST',
    total: 'Total',
    grand: 'Invoice total (₹)',
    amounts: 'Amounts in Indian rupees. Prices include GST.',
    terms: 'Terms',
    payment: 'Payment details',
    for: 'For {name}',
    signatory: 'Authorised signatory',
    page: 'Page {n}',
  },
  hi: {
    TAX_INVOICE: 'कर बीजक (टैक्स इनवॉइस)',
    CREDIT_NOTE: 'क्रेडिट नोट',
    creditNumber: 'क्रेडिट नोट संख्या',
    against: 'मूल बीजक',
    creditGrand: 'क्रेडिट नोट का कुल (₹)',
    BILL_OF_SUPPLY: 'आपूर्ति बिल (बिल ऑफ़ सप्लाई)',
    cancelled: 'रद्द',
    INVOICE: 'बीजक (इनवॉइस)',
    number: 'बीजक संख्या',
    date: 'जारी करने की तारीख',
    order: 'ऑर्डर',
    gstin: 'जीएसटीआईएन',
    state: 'राज्य',
    billTo: 'ग्राहक',
    supply: 'आपूर्ति का स्थान',
    handover: 'माल फार्म से लिया जाता है',
    reverse: 'रिवर्स चार्ज पर कर देय: नहीं',
    sno: '#',
    item: 'विवरण',
    hsn: 'HSN',
    qty: 'मात्रा',
    rate: 'दर (GST सहित)',
    value: 'मूल्य',
    discount: 'छूट',
    taxable: 'कर योग्य मूल्य',
    gst: 'GST %',
    cgst: 'CGST',
    sgst: 'SGST',
    total: 'कुल',
    grand: 'बीजक का कुल (₹)',
    amounts: 'राशि भारतीय रुपये में। मूल्यों में GST शामिल है।',
    terms: 'शर्तें',
    payment: 'भुगतान विवरण',
    for: '{name} की ओर से',
    signatory: 'अधिकृत हस्ताक्षरकर्ता',
    page: 'पन्ना {n}',
  },
};

const COLUMNS = [
  ['sno', 22, 'left'],
  ['item', 156, 'left'],
  ['hsn', 54, 'left'],
  ['qty', 66, 'right'],
  ['rate', 62, 'right'],
  ['value', 62, 'right'],
  ['discount', 52, 'right'],
  ['taxable', 66, 'right'],
  ['gst', 38, 'right'],
  ['cgst', 52, 'right'],
  ['sgst', 52, 'right'],
  ['total', 68, 'right'],
];
// A credit note states the value and tax given back, not quantities: there are no returns of goods.
const CREDIT_COLUMNS = [
  ['sno', 22, 'left'],
  ['item', 330, 'left'],
  ['hsn', 70, 'left'],
  ['taxable', 100, 'right'],
  ['gst', 50, 'right'],
  ['cgst', 60, 'right'],
  ['sgst', 60, 'right'],
  ['total', 58, 'right'],
];
const LEFT = 36;
const WIDTH = COLUMNS.reduce((n, c) => n + c[1], 0);
const BOTTOM = 540;

const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupees = (paise) => money.format(paise / 100);
const day = (date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);

// The central and State rates are each half of the product's GST rate, and Rule 46(l) asks for them as well as the amounts.
export const halfTax = (paise, gstRateBps) => (gstRateBps > 0 ? `${rupees(paise)}\n@ ${gstRateBps / 200}%` : rupees(paise));

/** A PDF (Buffer) of one stored invoice. `language` is 'en' or 'hi'. */
export function renderInvoicePdf(invoice, language = 'en') {
  const t = WORDS[language] ?? WORDS.en;
  const hi = language === 'hi';
  const s = invoice.supplier;
  const r = invoice.recipient;
  const own = (key) => (hi ? (s.hi?.[key] ?? s[key]) : s[key]);
  const named = (names) => (names ? (hi ? names.hi || names.en : names.en || names.hi) : '');
  const credit = invoice.creditNoteNumber !== undefined;
  const columns = credit ? CREDIT_COLUMNS : COLUMNS;
  const title = credit ? t.CREDIT_NOTE : t[invoice.kind];
  const numberLine = credit ? `${t.creditNumber}: ${invoice.creditNoteNumber}` : `${t.number}: ${invoice.invoiceNumber}`;

  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: LEFT,
    info: { Title: `${title} ${invoice.creditNoteNumber ?? invoice.invoiceNumber}`, CreationDate: invoice.issuedAt },
  });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const write = (text, x, y, { width, size = 9, bold = false, align = 'left' } = {}) => {
    const value = String(text);
    const deva = DEVANAGARI.test(value);
    doc.font(deva ? (bold ? FONTS.devaBold : FONTS.deva) : bold ? FONTS.latinBold : FONTS.latin).fontSize(size);
    doc.text(value, x, y, { width, align, lineBreak: true });
    return doc.y;
  };
  const rule = (y) =>
    doc
      .moveTo(LEFT, y)
      .lineTo(LEFT + WIDTH, y)
      .lineWidth(0.5)
      .stroke();

  let y = write(title, LEFT, LEFT, { width: WIDTH, size: 16, bold: true });
  if (invoice.cancelledAt)
    write(`${t.cancelled} · ${day(invoice.cancelledAt)}`, LEFT, LEFT, { width: WIDTH, size: 16, bold: true, align: 'right' });
  const top = y + 6;
  let left = write(own('legalName'), LEFT, top, { width: 440, size: 12, bold: true });
  left = write(own('address'), LEFT, left, { width: 440 });
  left = write(`${t.state}: ${own('stateName')} (${s.stateCode})`, LEFT, left, { width: 440 });
  if (s.gstin) left = write(`${t.gstin}: ${s.gstin}`, LEFT, left, { width: 440, bold: true });
  const contact = [s.phone, s.email].filter(Boolean).join('  ·  ');
  if (contact) left = write(contact, LEFT, left, { width: 440 });
  const rx = LEFT + 470;
  let right = write(numberLine, rx, top, { width: WIDTH - 470, size: 11, bold: true });
  right = write(`${t.date}: ${day(invoice.issuedAt)}`, rx, right, { width: WIDTH - 470 });
  if (credit)
    right = write(`${t.against}: ${invoice.invoiceNumber}, ${day(invoice.invoiceIssuedAt)}`, rx, right, {
      width: WIDTH - 470,
      bold: true,
    });
  right = write(`${t.order}: ${invoice.orderNumber}`, rx, right, { width: WIDTH - 470 });
  right = write(`${t.supply}: ${own('stateName')} (${s.stateCode})`, rx, right, { width: WIDTH - 470 });
  if (!credit) {
    right = write(t.handover, rx, right, { width: WIDTH - 470 });
    right = write(t.reverse, rx, right, { width: WIDTH - 470 });
  }

  y = Math.max(left, right) + 10;
  y = write(t.billTo, LEFT, y, { width: 440, bold: true });
  y = write([r.name, r.businessName].filter(Boolean).join(' · '), LEFT, y, { width: 440 });
  if (r.address) y = write(r.address, LEFT, y, { width: 440 });
  if (r.stateName) y = write(`${t.state}: ${r.stateName}${r.stateCode ? ` (${r.stateCode})` : ''}`, LEFT, y, { width: 440 });
  if (r.gstin) y = write(`${t.gstin}: ${r.gstin}`, LEFT, y, { width: 440, bold: true });
  y += 10;

  let pages = 1;
  const header = (at) => {
    let x = LEFT;
    let end = at;
    for (const [key, width, align] of columns) {
      end = Math.max(end, write(t[key], x + 2, at + 3, { width: width - 4, size: 8, bold: true, align }));
      x += width;
    }
    rule(at);
    rule(end + 3);
    return end + 6;
  };
  const nextPage = () => {
    write(t.page.replace('{n}', String(pages)), LEFT, BOTTOM + 4, { width: WIDTH, size: 8, align: 'right' });
    doc.addPage();
    pages += 1;
    return write(numberLine, LEFT, LEFT, { width: WIDTH, size: 9, bold: true }) + 8;
  };
  y = header(y);
  // a credit note carries every line of its invoice, so that they add up; the ones it gives nothing back for are not printed
  invoice.lines
    .filter((l) => l.totalPaise > 0 || !credit)
    .forEach((l, i) => {
      if (y > BOTTOM - 36) y = header(nextPage());
      const sold = credit
        ? {}
        : {
            qty: `${l.quantity} ${l.unitCode}`,
            rate: rupees(l.unitPricePaise),
            value: rupees(l.valuePaise),
            discount: rupees(l.discountPaise),
          };
      const cells = {
        sno: i + 1,
        item: [named(l.name), named(l.variantName)].filter(Boolean).join(' – '),
        hsn: l.hsn ?? '-',
        ...sold,
        taxable: rupees(l.taxablePaise),
        gst: `${l.gstRateBps / 100}`,
        cgst: halfTax(l.cgstPaise, l.gstRateBps),
        sgst: halfTax(l.sgstPaise, l.gstRateBps),
        total: rupees(l.totalPaise),
      };
      let x = LEFT;
      let end = y;
      for (const [key, width, align] of columns) {
        end = Math.max(end, write(cells[key], x + 2, y, { width: width - 4, size: 8.5, align }));
        x += width;
      }
      y = end + 4;
    });
  rule(y);
  const totals = invoice.totals;
  const sums = {
    item: t.total,
    ...(credit ? {} : { value: rupees(totals.subtotalPaise), discount: rupees(totals.discountPaise) }),
    taxable: rupees(totals.taxablePaise),
    cgst: rupees(totals.cgstPaise),
    sgst: rupees(totals.sgstPaise),
    total: rupees(totals.totalPaise),
  };
  let x = LEFT;
  let end = y + 4;
  for (const [key, width, align] of columns) {
    if (sums[key] !== undefined) end = Math.max(end, write(sums[key], x + 2, y + 4, { width: width - 4, size: 8.5, bold: true, align }));
    x += width;
  }
  rule(end + 3);
  y = end + 10;

  if (y > BOTTOM - 110) y = nextPage();
  y = write(`${credit ? t.creditGrand : t.grand}: ${rupees(totals.totalPaise)}`, LEFT, y, {
    width: WIDTH,
    size: 12,
    bold: true,
    align: 'right',
  });
  y = write(t.amounts, LEFT, y, { width: WIDTH, size: 8, align: 'right' }) + 8;
  let bottomLeft = y;
  if (!credit && own('paymentText')) {
    bottomLeft = write(t.payment, LEFT, bottomLeft, { width: 440, bold: true });
    bottomLeft = write(own('paymentText'), LEFT, bottomLeft, { width: 440, size: 8.5 }) + 4;
  }
  if (!credit && own('terms')) {
    bottomLeft = write(t.terms, LEFT, bottomLeft, { width: 440, bold: true });
    write(own('terms'), LEFT, bottomLeft, { width: 440, size: 8.5 });
  }
  // Room left above the signatory's name for a physical or digital signature.
  const sx = LEFT + 500;
  write(t.for.replace('{name}', own('legalName')), sx, y, { width: WIDTH - 500, bold: true, align: 'right' });
  const sign = write(s.signatoryName || ' ', sx, y + 52, { width: WIDTH - 500, align: 'right' });
  write(t.signatory, sx, sign, { width: WIDTH - 500, align: 'right' });
  if (pages > 1) write(t.page.replace('{n}', String(pages)), LEFT, BOTTOM + 4, { width: WIDTH, size: 8, align: 'right' });

  doc.end();
  return done;
}
