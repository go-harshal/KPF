// The "new ticket" form for staff (PRD 18.1; D-0247): what is checked before sending, and the request body. The server checks again.
export const TICKET_CATEGORIES = ['Order issue', 'Product question', 'Account help', 'Other']; // the same words the customer app sends
export const TICKET_PRIORITY_CHOICES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

export function ticketBody(form) {
  const title = String(form.title ?? '').trim();
  const description = String(form.description ?? '').trim();
  const problems = [];
  if (title.length < 5 || title.length > 160) problems.push('TITLE');
  if (description.length < 10 || description.length > 5000) problems.push('DESCRIPTION');
  if (problems.length > 0) return { body: null, problems };
  return {
    body: {
      title,
      description,
      category: form.category,
      priority: form.priority,
      ...(form.customerId ? { customerId: form.customerId } : {}),
      ...(form.attachmentAssetIds?.length ? { attachmentAssetIds: form.attachmentAssetIds } : {}),
    },
    problems,
  };
}
