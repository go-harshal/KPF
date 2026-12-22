import { headers } from 'next/headers';
import { themeCss } from '../lib/brand-theme.js';
import { publicContact } from '../lib/public-contact.js';

/** The chosen brand colours, when there are any (PRD 17.2; D-0319). Carries the page's one-time value, or the browser ignores it. */
export default async function BrandTheme() {
  const css = themeCss((await publicContact())?.theme);
  if (!css) return null;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />;
}
