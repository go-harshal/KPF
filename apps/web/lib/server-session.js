import { cookies } from 'next/headers';
import { bff } from './bff-instance.js';
import { ADMIN_COOKIE } from './bff.js';

/** The signed-in person's management role, for deciding which controls to show. The API still checks every action. */
export async function currentRole() {
  const jar = await cookies();
  const { status, user } = await bff.me(jar.get(ADMIN_COOKIE)?.value);
  return status === 200 ? (user?.managementRole ?? null) : null;
}
