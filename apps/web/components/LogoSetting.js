'use client';
// The business logo (PRD 17.2; D-0300), for the Super Admin: send a picture and save it, or take the logo away. The website shows it
// at once; the app shows it the next time it reads it. The app's icon on the phone is part of the app build and does not change here.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import PictureUpload from './PictureUpload.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/BRAND_LOGO';
export const LOGO_MAX_BYTES = 1024 * 1024; // the server's limit for this purpose

export default function LogoSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | removed | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ assetId: res.data.value.assetId ?? '', etag: res.etag });
      else setSaved(res.status === 404 ? { assetId: '' } : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && note !== 'saved' && note !== 'removed') said.current?.focus();
  }, [note]);

  async function choose(assetId) {
    setBusy(true);
    setNote('');
    const res = await save(KEY, { value: { assetId } }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ assetId: res.data.value.assetId ?? '', etag: res.etag });
      return setNote(assetId ? 'saved' : 'removed');
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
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
  const fine = note === 'saved' || note === 'removed';
  return (
    <>
      <section className="panel" aria-labelledby="logo-h">
        <h2 id="logo-h">{t.logo_title}</h2>
        <p>{t.logo_help}</p>
        <PictureUpload
          lang={lang}
          id="logo-file"
          purpose="BRAND_LOGO"
          maxBytes={LOGO_MAX_BYTES}
          assetId={saved.assetId}
          onUploaded={choose}
          title={t.logo_title}
        />
        {saved.assetId && (
          <button type="button" className="button--quiet" onClick={() => choose(null)} disabled={busy} aria-disabled={busy}>
            {t.logo_remove}
          </button>
        )}
        <p role={fine ? 'status' : 'alert'} ref={said} tabIndex={-1} className={note && !fine ? 'form-error' : 'table-note'}>
          {note && t[`logo_msg_${note}`]}
        </p>
      </section>
      {panel}
    </>
  );
}
