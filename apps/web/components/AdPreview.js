'use client';
// How a banner will read on a customer's home page, in both languages, before or after it is published (PRD 17.1: preview).
import { useState } from 'react';
import { adPictureUrl } from '../lib/ad-display.js';
import { messages } from '../lib/i18n.js';
import { textIn } from './ProductsList.js';

export default function AdPreview({ lang, ad }) {
  const t = messages[lang];
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="actions">
        <button type="button" className="button--secondary" aria-expanded={open} aria-controls="ad-preview" onClick={() => setOpen(!open)}>
          {open ? t.prdd_preview_hide : t.prdd_preview}
        </button>
      </div>
      <div id="ad-preview" hidden={!open}>
        {open &&
          ['en', 'hi'].map((language) => {
            const title = textIn(ad.title, language);
            const description = ad.description?.en || ad.description?.hi ? textIn(ad.description, language) : '';
            const label = ad.cta?.label ? textIn(ad.cta.label, language) : '';
            return (
              <section key={language} className="panel" aria-label={t[`prdd_preview_${language}`]}>
                <h3>{t[`prdd_preview_${language}`]}</h3>
                <div lang={language}>
                  {/* served by the API through the portal; not a build-time image */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="banner-preview" src={adPictureUrl(ad.imageAssetId)} alt={title} />
                  <p>
                    <strong>{title}</strong>
                  </p>
                  {description && <p className="pre-text">{description}</p>}
                  {label && <p className="table-note">[ {label} ]</p>}
                </div>
              </section>
            );
          })}
      </div>
    </>
  );
}
