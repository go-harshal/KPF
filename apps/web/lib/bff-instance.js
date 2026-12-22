// The one BFF used by the route files. KPF_API_ORIGIN is read on the server only (never sent to the browser) and must be a bare
// origin such as https://api.example.org; in production it must be https (see parseApiOrigin for the private-network case). If it is missing or wrong, the BFF answers 503.
import { createBff, parseApiOrigin } from './bff.js';

export const apiOrigin = parseApiOrigin(process.env.KPF_API_ORIGIN, {
  production: process.env.NODE_ENV === 'production',
  privateHttp: process.env.KPF_API_ORIGIN_PRIVATE_HTTP === 'true',
});
export const bff = createBff({ apiOrigin });
