'use client';
// One product (screen A08, detail), with publish and unpublish. Publishing sends the version read with the page (If-Match) and is
// refused by the server, with reasons, until the owner's data is in (tax code, GST rate), the category is published, the unit is
// active, a customer type and a served PIN code are chosen. The page lists those reasons in plain words; it never assumes a value.
// Changes waiting to be published, the time set for them and earlier versions are in CatalogueChanges (D-0275).
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import CatalogueChanges from './CatalogueChanges.js';
import ProductPreview from './ProductPreview.js';
import { textIn } from './ProductsList.js';
import useStepUp from './use-step-up.js';

export default function ProductDetail({ lang, id, canWrite = false, canArchive = false, canRestore = false }) {
  const t = messages[lang];
  const [product, setProduct] = useState(null);
  const [etag, setEtag] = useState(null);
  const [category, setCategory] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed
  const [mode, setMode] = useState(null); // null | publish | unpublish
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [reasons, setReasons] = useState([]);
  const note = useRef(null);
  const panel = useRef(null);
  const { guard, panel: stepUp } = useStepUp(lang);

  const read = useCallback(async () => {
    const res = await apiGet(`/admin/catalogue/products/${encodeURIComponent(id)}`);
    if (!res.ok) {
      setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
      return false;
    }
    setProduct(res.data);
    setEtag(res.etag);
    setState('ready');
    if (res.data.categoryId) {
      const c = await apiGet(`/admin/catalogue/categories/${encodeURIComponent(res.data.categoryId)}`);
      setCategory(c.ok ? c.data : null);
    }
    return true;
  }, [id]);

  useEffect(() => {
    // Reading the product when the page opens is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    read();
  }, [read]);
  useEffect(() => {
    if (mode) panel.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  function begin(kind) {
    setText('');
    setReasons([]);
    setResult('');
    setMode(kind);
  }
  function cancel() {
    setMode(null);
    setReasons([]);
    setResult('');
  }

  async function confirm(e) {
    e.preventDefault();
    const reason = text.trim();
    if ((mode === 'unpublish' || mode === 'archive') && (reason.length < 3 || reason.length > 500)) return setResult('reasonInvalid');
    if (mode === 'publish' && reason.length > 500) return setResult('reasonInvalid');
    setBusy(true);
    setReasons([]);
    if (mode === 'archive') {
      // Archiving is Super Admin only and needs a fresh authenticator code: the prompt appears if the API asks for it.
      guard(
        () => apiSend('POST', `/admin/catalogue/products/${encodeURIComponent(id)}/archive`, { expectedVersion: product.version, reason }),
        async (res) => {
          if (res.ok) {
            const fresh = await read();
            setMode(null);
            setResult(fresh ? 'archived' : 'refreshFailed');
          } else if (res.code === 'STEP_UP_CANCELLED') setResult('cancelled');
          else if (res.status === 409) setResult('notAllowed');
          else if (res.status === 412 || res.status === 428) setResult('stale');
          else if (res.status === 403) setResult('denied');
          else if (res.status === 422) setResult('invalid');
          else setResult('failed');
          setBusy(false);
        },
      );
      return;
    }
    const res =
      mode === 'publish'
        ? await apiSend(
            'POST',
            `/admin/catalogue/products/${encodeURIComponent(id)}/publish`,
            { publishNow: true, ...(reason ? { reason } : {}) },
            { ifMatch: etag },
          )
        : await apiSend('POST', `/admin/catalogue/products/${encodeURIComponent(id)}/unpublish`, {
            expectedVersion: product.version,
            reason,
          });
    if (res.ok) {
      const kind = mode;
      const fresh = await read();
      setMode(null);
      setResult(fresh ? (kind === 'publish' ? 'published' : 'unpublished') : 'refreshFailed');
    } else if (res.status === 409 && res.code === 'PUBLISH_BLOCKED') {
      setReasons(res.errors.map((x) => x.message));
      setResult('blocked');
    } else if (res.status === 409) setResult('notAllowed');
    else if (res.status === 412 || res.status === 428) setResult('stale');
    else if (res.status === 403) setResult('denied');
    else if (res.status === 422) setResult('invalid');
    else setResult('failed');
    setBusy(false);
  }

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const p = product;
  const types = p?.serviceability?.customerTypes ?? [];
  const pins = p?.serviceability?.pinCodeIds ?? [];
  const good = result === 'published' || result === 'unpublished' || result === 'archived';

  return (
    <section aria-labelledby="prdd-h">
      <p>
        <Link href="/portal/products">{t.prdd_back}</Link>
      </p>
      <h1 id="prdd-h">{p ? textIn(p.name, lang) : t.prdd_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.prd_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.prdd_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && p && (
        <>
          <dl className="facts">
            {fact(t.ord_status, t[`pstatus_${p.status}`] ?? p.status)}
            {fact(t.prd_visibility, t[`pvis_${p.visibility}`] ?? p.visibility)}
            {fact(t.prd_orderable, p.orderable === false ? t.pord_no : t.pord_yes)}
            {fact(t.prd_sku, p.sku)}
            {fact(t.prd_unit, p.unitCode)}
            {fact(t.prd_category, category ? textIn(category.name, lang) : '-')}
            {fact(t.prdd_taxCode, p.taxCode ?? t.prdd_notSet)}
            {fact(t.prdd_types, types.length ? types.map((c) => t[`ctype_${c}`] ?? c).join(', ') : t.prdd_none)}
            {fact(t.prdd_pins, pins.length)}
            {fact(t.prd_published, p.publishedAt ? formatWhen(p.publishedAt, lang) : '-')}
          </dl>

          <CatalogueChanges lang={lang} kind="products" record={p} canWrite={canWrite} canRestore={canRestore} onChanged={read} />

          <h2>{t.prdd_texts}</h2>
          <dl className="facts">
            {fact(t.prdd_nameEn, p.name?.en || '-')}
            {fact(t.prdd_nameHi, p.name?.hi || '-')}
            {p.description && fact(t.prdd_description, textIn(p.description, lang))}
            {p.storageInstructions && fact(t.prdd_storage, textIn(p.storageInstructions, lang))}
            {p.qualityInformation && fact(t.prdd_quality, textIn(p.qualityInformation, lang))}
          </dl>

          <ProductPreview lang={lang} product={p} />

          <h2>{t.prd_variants}</h2>
          {(p.variants ?? []).length === 0 ? (
            <p>{t.prdd_noVariants}</p>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t.prd_variants}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t.prdd_code}</th>
                    <th scope="col">{t.prd_name}</th>
                    <th scope="col">{t.prdd_attributes}</th>
                  </tr>
                </thead>
                <tbody>
                  {p.variants.map((v) => (
                    <tr key={v.id}>
                      <th scope="row">{v.code}</th>
                      <td>{textIn(v.name, lang)}</td>
                      <td>
                        {Object.entries(v.attributes ?? {})
                          .map(([k, x]) =>
                            lang === 'hi' && v.attributesHi?.[k] ? `${v.attributesHi[k].name}: ${v.attributesHi[k].value}` : `${k}: ${x}`,
                          )
                          .join(', ') || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canWrite && !mode && p.status !== 'ARCHIVED' && (
            <div className="actions">
              <Link href={`/portal/products/${encodeURIComponent(id)}/edit`} className="button--link">
                {t.prdd_edit}
              </Link>
            </div>
          )}
          {canArchive && !mode && p.status !== 'ARCHIVED' && (
            <div className="actions">
              <button type="button" className="button--secondary" onClick={() => begin('archive')}>
                {t.prdd_archive}
              </button>
            </div>
          )}
          {stepUp}
          {canWrite && !mode && p.status === 'DRAFT' && (
            <div className="actions">
              <button type="button" onClick={() => begin('publish')}>
                {t.prdd_publish}
              </button>
            </div>
          )}
          {canWrite && !mode && p.status === 'PUBLISHED' && (
            <div className="actions">
              <button type="button" className="button--secondary" onClick={() => begin('unpublish')}>
                {t.prdd_unpublish}
              </button>
            </div>
          )}
          {mode && (
            <form method="post" className="panel" onSubmit={confirm} noValidate>
              <h2 ref={panel} tabIndex={-1}>
                {t[`prdd_${mode}Title`]}
              </h2>
              <p>{t[`prdd_${mode}Help`]}</p>
              <label>
                {mode === 'publish' ? t.prdd_noteOptional : t.prdd_reasonRequired}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={500} />
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {t[`prdd_${mode}Confirm`]}
                </button>
                <button type="button" className="button--secondary" onClick={cancel} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
            {result && t[`prdd_msg_${result}`]}
          </p>
          {reasons.length > 0 && (
            <ul className="reasons">
              {reasons.map((r) => (
                <li key={r}>{t[`prdd_problem_${r}`] ?? r}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
