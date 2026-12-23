'use client';
// Cash the Marketing team collects for one order (PRD 13.3; D-0336): issue the invoice, then record the exact amount against it. The
// order is paid only after the customer confirms and someone else approves. The API checks whose customer this is.
import { useRef, useState } from 'react';
import { adPictureUrl } from '../lib/ad-display.js';
import { apiGet, apiSend, newKey } from '../lib/api-client.js';
import { canRecordCash, cashFailure, collectBody } from '../lib/cash-rules.js';
import { fill, formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import PictureUpload from './PictureUpload.js';
import useStepUp from './use-step-up.js';

export default function OrderCollect({ lang, order, onChanged }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState([]);
  const [location, setLocation] = useState(null);
  const key = useRef({ sig: '', key: '', body: null });
  const offered = canRecordCash(order, { canCash: true });
  if (!offered && !note) return null;

  async function reload() {
    const res = await apiGet(`/admin/orders/${encodeURIComponent(order.id)}`);
    if (res.ok) onChanged({ cashConfirmation: undefined, ...res.data });
  }
  function send(path, body, options, done) {
    setBusy(true);
    setNote('');
    return guard(
      () => apiSend('POST', path, body, options),
      async (res) => {
        setBusy(false);
        if (res.ok) {
          key.current = { sig: '', key: '', body: null };
          await reload();
          return setNote(done);
        }
        const why = cashFailure(res);
        if (why === 'changed') await reload();
        return setNote(why);
      },
    );
  }
  const issue = () => send(`/admin/orders/${encodeURIComponent(order.id)}/invoice`, {}, {}, '');
  function record(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const checked = collectBody(order, { receipt: form.get('receipt'), note: form.get('note'), evidence, location });
    if (checked.problem) return setNote(checked.problem);
    // the same details sent again are the same request, with the same key and the same collection time
    const sig = JSON.stringify({ ...checked.body, collectedAt: undefined });
    if (key.current.sig !== sig) key.current = { sig, key: newKey(), body: checked.body };
    return send('/admin/cash-collections', key.current.body, { idempotencyKey: key.current.key }, 'recorded');
  }
  function locate() {
    setNote('');
    if (!navigator.geolocation) return setNote('noLocation');
    return navigator.geolocation.getCurrentPosition(
      (p) => setLocation({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => setNote('noLocation'),
      { timeout: 10_000 },
    );
  }

  const message = note === 'recorded' ? t.col_recorded : note === 'noLocation' ? t.col_noLocation : note && t[`cash_msg_${note}`];
  return (
    <section className="panel" aria-labelledby="col-h">
      <h2 id="col-h">{t.col_title}</h2>
      {offered && !order.invoiceId && (
        <>
          <p>{t.col_invoiceFirst}</p>
          <button type="button" onClick={issue} disabled={busy} aria-disabled={busy}>
            {t.col_issue}
          </button>
        </>
      )}
      {offered && order.invoiceId && (
        <form method="post" onSubmit={record} noValidate>
          <p>
            {t.col_help} <strong>{formatPaise(order.totalPaise, lang)}</strong> ({order.invoiceNumber})
          </p>
          <label>
            {t.cash_receipt}
            <input name="receipt" maxLength={60} autoComplete="off" />
            <span className="table-note">{t.cash_receiptHint}</span>
          </label>
          <label>
            {t.cash_note}
            <input name="note" maxLength={500} autoComplete="off" />
          </label>
          <fieldset className="field">
            <legend>{t.col_photo}</legend>
            {evidence.length < 2 && (
              <PictureUpload
                lang={lang}
                id="col-photo"
                purpose="CASH_EVIDENCE"
                assetId=""
                onUploaded={(id) => setEvidence((ids) => [...ids, id])}
              />
            )}
            {evidence.map((id, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={id} className="ad-thumb" src={adPictureUrl(id)} alt={fill(t.sa_evidenceAlt, { n: i + 1 })} />
            ))}
          </fieldset>
          {location ? (
            <p className="table-note">{t.col_located}</p>
          ) : (
            <button type="button" className="button--secondary" onClick={locate}>
              {t.col_location}
            </button>
          )}
          <button type="submit" disabled={busy} aria-disabled={busy}>
            {t.col_record}
          </button>
        </form>
      )}
      <p role={note === 'recorded' ? 'status' : 'alert'} className={note && note !== 'recorded' ? 'form-error' : 'table-note'}>
        {message}
      </p>
      {panel}
    </section>
  );
}
