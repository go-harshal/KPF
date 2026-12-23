'use client';
// The company's own details as printed on GST invoices (PRD 10.7; D-0335), typed by the Super Admin. Nothing is filled in for them;
// invoices start only once the required details are saved and switched on.
import { useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { invoiceForm, invoiceFailure } from '../lib/invoice-setting.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/INVOICE_PROFILE';

export default function InvoiceSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, null = never saved, false = could not be read
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ value: res.data.value, etag: res.etag, updatedAt: res.data.updatedAt });
      else setSaved(res.status === 404 ? null : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && note !== 'saved') said.current?.focus();
  }, [note]);

  async function submit(e) {
    e.preventDefault();
    const value = invoiceForm(Object.fromEntries(new FormData(e.currentTarget)));
    setBusy(true);
    setNote('');
    const res = await save(KEY, { value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ value: res.data.value, etag: res.etag, updatedAt: res.data.updatedAt });
      return setNote('saved');
    }
    return setNote(invoiceFailure(res));
  }

  if (saved === undefined)
    return (
      <p role="status" className="card-loading">
        {t.users_loading}
      </p>
    );
  if (saved === false)
    return (
      <p role="alert" className="form-error">
        {t.errDown}
      </p>
    );
  const v = saved?.value ?? {};
  const field = (name, label, { area = false, max, lang: textLang, value = v[name] } = {}) => (
    <label>
      {label}
      {area ? (
        <textarea name={name} rows={3} maxLength={max} lang={textLang} defaultValue={value ?? ''} />
      ) : (
        <input name={name} type="text" maxLength={max} lang={textLang} autoComplete="off" defaultValue={value ?? ''} />
      )}
    </label>
  );
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved?.etag ?? 'new'} aria-labelledby="inv-set-h">
        <h2 id="inv-set-h">{t.ivs_title}</h2>
        <p>{t.ivs_help}</p>
        {field('legalName', t.ivs_legalName, { max: 120 })}
        {field('address', t.ivs_address, { area: true, max: 300 })}
        {field('stateName', t.ivs_stateName, { max: 60 })}
        {field('stateCode', t.ivs_stateCode, { max: 2 })}
        {field('gstin', t.ivs_gstin, { max: 15 })}
        {field('numberPrefix', t.ivs_prefix, { max: 3 })}
        {field('signatoryName', t.ivs_signatory, { max: 80 })}
        {field('terms', t.ivs_terms, { area: true, max: 1000 })}
        {field('paymentText', t.ivs_payment, { area: true, max: 500 })}
        {field('phone', t.ivs_phone, { max: 20 })}
        {field('email', t.ivs_email, { max: 120 })}
        <h3>{t.ivs_hindi}</h3>
        {field('hi_legalName', t.ivs_legalName, { max: 120, lang: 'hi', value: v.hi?.legalName })}
        {field('hi_address', t.ivs_address, { area: true, max: 300, lang: 'hi', value: v.hi?.address })}
        {field('hi_stateName', t.ivs_stateName, { max: 60, lang: 'hi', value: v.hi?.stateName })}
        {field('hi_terms', t.ivs_terms, { area: true, max: 1000, lang: 'hi', value: v.hi?.terms })}
        {field('hi_paymentText', t.ivs_payment, { area: true, max: 500, lang: 'hi', value: v.hi?.paymentText })}
        <label className="check">
          <input type="checkbox" name="enabled" defaultChecked={v.enabled === true} />
          {t.ivs_enabled}
        </label>
        <p className="table-note">{saved ? `${t.set_current}: ${formatWhen(saved.updatedAt, lang)}` : t.ivs_notSet}</p>
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`ivs_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
