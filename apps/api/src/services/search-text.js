// Staff search boxes (D-0253). The text is always matched as plain text, never as a pattern or a query operator.
import { ApiError } from '@kpf/shared';

/** The cleaned search text, or null when none was asked. 422 when it is too short, too long or not text. */
export function searchText(value) {
  if (value === undefined) return null;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < 2 || text.length > 60)
    throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
      meta: { errors: [{ path: 'q', message: 'SEARCH_LENGTH' }] },
    });
  return text;
}

export const contains = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
