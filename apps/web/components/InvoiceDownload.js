'use client';
// The order's GST invoice as a PDF, once the order is paid and invoicing is set up (D-0335).
import { useState } from 'react';
import { fetchFile, saveBlob } from '../lib/export-download.js';
import { messages } from '../lib/i18n.js';

export default function InvoiceDownload({ lang, order }) {
  const t = messages[lang];
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  if (!order.invoiceId) return null;

  async function download(language) {
    setBusy(true);
    setProblem(false);
    const res = await fetchFile(`/bff/api/admin/orders/${encodeURIComponent(order.id)}/invoice?language=${language}`);
    setBusy(false);
    if (!res.ok) return setProblem(true);
    return saveBlob(res.blob, `${String(order.invoiceNumber).replaceAll('/', '-')}${language === 'hi' ? '-hi' : ''}.pdf`);
  }

  return (
    <div>
      <h2>{t.invd_title}</h2>
      <p>{order.invoiceNumber}</p>
      <div className="actions">
        <button type="button" className="button--secondary" onClick={() => download('en')} disabled={busy}>
          {t.invd_en}
        </button>
        <button type="button" className="button--secondary" onClick={() => download('hi')} disabled={busy}>
          {t.invd_hi}
        </button>
      </div>
      {problem && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
    </div>
  );
}
