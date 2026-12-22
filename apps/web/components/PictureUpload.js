'use client';
// Choose a picture, send it (lib/upload.js: intent, bytes, complete) and show it. Used for the banner of an advertisement (and later for
// product pictures). The file is checked quickly here and again by the server, which decodes and re-encodes every picture; the person
// is told the fixed reason in words. Nothing is sent until a file is chosen, and the chosen file is never kept.
import { useId, useRef, useState } from 'react';
import { adPictureUrl } from '../lib/ad-display.js';
import { fill } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { PICTURE_DEFAULT_MAX_BYTES, uploadPicture, uploadProblemKey } from '../lib/upload.js';

/**
 * `assetId`: the picture now in use, or ''. `onUploaded(assetId)` is called once the server has accepted a new one.
 * `purpose` is the contract's upload purpose (AD_BANNER). `id` ties the label to the file box. `maxBytes` is what the hint says.
 */
export default function PictureUpload({
  lang,
  id = 'picture',
  purpose = 'AD_BANNER',
  assetId,
  onUploaded,
  title = '',
  invalid = false,
  maxBytes = PICTURE_DEFAULT_MAX_BYTES,
}) {
  const t = messages[lang];
  const [state, setState] = useState({ phase: 'idle', name: '', problem: '' }); // idle | sending | done | failed
  const input = useRef(null);
  const statusId = useId();
  const [shown, setShown] = useState(true);

  async function choose(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setState({ phase: 'sending', name: file.name, problem: '' });
    const r = await uploadPicture(file, purpose);
    if (input.current) input.current.value = '';
    if (!r.ok) {
      setState({ phase: 'failed', name: file.name, problem: t[uploadProblemKey(r)] });
      return;
    }
    setShown(true);
    setState({ phase: 'done', name: file.name, problem: '' });
    onUploaded(r.assetId);
  }

  return (
    <div className="field">
      <label htmlFor={id}>{t.up_label}</label>
      <p id={`${id}-hint`} className="hint">
        {fill(t.up_hint, { mb: maxBytes / (1024 * 1024) })}
      </p>
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-describedby={`${id}-hint ${statusId}`}
        aria-invalid={invalid || state.phase === 'failed' ? 'true' : undefined}
        disabled={state.phase === 'sending'}
        onChange={choose}
      />
      <div id={statusId} role="status" aria-live="polite">
        {state.phase === 'sending' && <p>{fill(t.up_sending, { name: state.name })}</p>}
        {state.phase === 'done' && <p>{fill(t.up_done, { name: state.name })}</p>}
        {state.phase === 'failed' && (
          <p role="alert" className="form-error">
            {state.problem}
          </p>
        )}
      </div>
      {assetId &&
        (shown ? (
          // The picture is served by the API through the portal; a plain img is right here (not a build-time image).
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="banner-preview"
            src={adPictureUrl(assetId)}
            alt={title ? fill(t.up_preview_alt, { title }) : t.up_preview_alt_plain}
            onError={() => setShown(false)}
          />
        ) : (
          <p className="hint">{t.up_preview_failed}</p>
        ))}
    </div>
  );
}
