import { bff } from '../../../../lib/bff-instance.js';

export const dynamic = 'force-dynamic';
export const POST = (request) => bff.customerReset(request);
