import { cookies } from 'next/headers';
import { LANG_COOKIE, pickLanguage } from './i18n.js';

export async function currentLanguage() {
  return pickLanguage((await cookies()).get(LANG_COOKIE)?.value);
}
