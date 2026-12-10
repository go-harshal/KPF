import { bff } from '../../../../lib/bff-instance.js';

export const dynamic = 'force-dynamic';

const handle = async (request, { params }) => bff.proxy(request, (await params).path);
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
