// Invoices (services/invoice-service.js): the customer's own, and the same PDF for staff who may see the order.
import { ApiError } from '@kpf/shared';

const notFoundRecord = (id) => ({ resource: { id: String(id) }, scopeRecord: { onboardedBy: '', pins: [] } });

function sendPdf(res, file) {
  res
    .status(200)
    .set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(file.buffer.length),
      'Content-Disposition': `attachment; filename="${file.name}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    })
    .end(file.buffer);
}

// A PDF is not a JSON response, so the masking applied to those has to be asked for here (D-0259, D-0346).
export function createInvoiceHandlers({ invoices, orders, hiddenFrom }) {
  const owned = {
    load: async (req, principal) => {
      if (principal.kind !== 'customer') return {};
      const resource = await invoices.ownerOf(req.params.id);
      if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
      return { resource };
    },
  };
  return {
    get_invoices_id: {
      ...owned,
      handle: async ({ req, user }) => invoices.get({ user, id: req.params.id, language: req.query.language }),
    },
    get_invoices_id_download: {
      ...owned,
      handle: async ({ req, res, user }) =>
        sendPdf(res, await invoices.download({ user, id: req.params.id, language: req.query.language })),
    },
    post_admin_refunds_id_credit_note: {
      handle: ({ req, user, ip }) =>
        invoices.issueCreditNote({
          refundId: req.params.id,
          actor: { id: user._id, role: user.managementRole, fullName: user.fullName },
          requestId: req.id,
          ip,
        }),
    },
    get_admin_credit_notes_id_download: {
      handle: async ({ req, res, user }) =>
        sendPdf(
          res,
          await invoices.downloadCreditNoteForStaff({
            id: req.params.id,
            language: req.query.language,
            hidden: await hiddenFrom({ role: user.managementRole }),
          }),
        ),
    },
    get_credit_notes_id_download: {
      load: async (req, principal) => {
        if (principal.kind !== 'customer') return {};
        const resource = await invoices.creditNoteOwnerOf(req.params.id);
        if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        return { resource };
      },
      handle: async ({ req, res, user }) =>
        sendPdf(res, await invoices.downloadCreditNote({ user, id: req.params.id, language: req.query.language })),
    },
    post_admin_orders_id_invoice: {
      load: async (req) => (await orders.scopeRecordOf(req.params.id)) ?? notFoundRecord(req.params.id),
      handle: ({ req, user, decision }) =>
        invoices.issueForCash({
          orderId: req.params.id,
          actor: { id: user._id, role: user.managementRole, fullName: user.fullName },
          scope: decision.filter ?? null,
          requestId: req.id,
        }),
    },
    get_admin_orders_id_invoice: {
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        return (await orders.scopeRecordOf(req.params.id)) ?? notFoundRecord(req.params.id);
      },
      handle: async ({ req, res, user, decision }) =>
        sendPdf(
          res,
          await invoices.downloadForOrder({
            orderId: req.params.id,
            language: req.query.language,
            scope: decision.filter ?? null,
            hidden: await hiddenFrom({ role: user.managementRole }),
          }),
        ),
    },
  };
}
