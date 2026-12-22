'use client';
// How a product will read to a customer, in both languages, before it is published (PRD 9.4: draft, preview, publish). It follows the
// app's product page and shows the waiting change when there is one.
import { useState } from 'react';
import { adPictureUrl } from '../lib/ad-display.js';
import { productPreview } from '../lib/catalogue-changes.js';
import { messages } from '../lib/i18n.js';

export default function ProductPreview({ lang, product }) {
  const t = messages[lang];
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="actions">
        <button type="button" className="button--secondary" aria-expanded={open} aria-controls="prd-preview" onClick={() => setOpen(!open)}>
          {open ? t.prdd_preview_hide : t.prdd_preview}
        </button>
      </div>
      <div id="prd-preview" hidden={!open}>
        {open && (
          <>
            <p className="table-note">{t.prdd_preview_help}</p>
            {['en', 'hi'].map((language) => {
              const shown = productPreview(product, language);
              return (
                <section key={language} className="panel" aria-label={t[`prdd_preview_${language}`]}>
                  <h3>{t[`prdd_preview_${language}`]}</h3>
                  <div lang={language}>
                    {shown.pictures.map((assetId, i) => (
                      // served by the API through the portal; not a build-time image
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={assetId} className="banner-preview" src={adPictureUrl(assetId)} alt={`${shown.name} ${i + 1}`} />
                    ))}
                    <p>
                      <strong>{shown.name}</strong>
                    </p>
                    <p className="table-note">{`${shown.sku} · ${shown.unitCode}`}</p>
                    {shown.description && <p className="pre-text">{shown.description}</p>}
                    {shown.storage && <p className="pre-text">{shown.storage}</p>}
                    {shown.quality && <p className="pre-text">{shown.quality}</p>}
                    {shown.variants.length > 0 && <p>{shown.variants.join(' · ')}</p>}
                  </div>
                </section>
              );
            })}
            <p className="table-note">{t.prdd_preview_price}</p>
          </>
        )}
      </div>
    </>
  );
}
