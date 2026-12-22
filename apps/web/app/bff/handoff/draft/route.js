import { bff } from '../../../../lib/bff-instance.js';

export const dynamic = 'force-dynamic';
export const GET = (request) => bff.handoffDraft(request);
export const PATCH = (request) => bff.handoffDraft(request);
