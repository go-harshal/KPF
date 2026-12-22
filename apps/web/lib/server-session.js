import { cookies } from 'next/headers';
import { cache } from 'react';
import { bff } from './bff-instance.js';
import { ADMIN_COOKIE } from './bff.js';

// Once per request, however many parts of a page ask.
const signedIn = cache(async () => {
  const jar = await cookies();
  const { status, user } = await bff.me(jar.get(ADMIN_COOKIE)?.value);
  return status === 200 ? (user ?? null) : null;
});

/** The signed-in person's management role, for deciding which controls to show. The API still checks every action. */
export async function currentRole() {
  return (await signedIn())?.managementRole ?? null;
}

/** The role together with any restrictions placed on this person (D-0268), for `canOpen`. */
export async function currentAccess() {
  const user = await signedIn();
  return { role: user?.managementRole ?? null, restrictions: user?.restrictions ?? [] };
}
