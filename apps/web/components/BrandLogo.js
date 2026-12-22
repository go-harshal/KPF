import { publicContact } from '../lib/public-contact.js';

/** The business logo beside the business name, when the Super Admin has set one (PRD 17.2; D-0300). The name is always in words. */
export default async function BrandLogo() {
  const id = (await publicContact())?.logo?.id;
  if (!/^[a-f0-9]{24}$/.test(id ?? '')) return null;
  // The picture changes when the Super Admin changes it, so it is not a build-time image.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="brand-logo" src={`/bff/brand/logo?v=${id}`} alt="" />;
}
