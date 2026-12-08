// Super Admin only (authorisation engine, step-up required). All rules are in services/bank-number-service.js.
export function createBankNumberHandlers({ bankNumbers }) {
  return {
    post_admin_cash_collections_id_bank_transaction_number: {
      handle: async ({ req, user, ip }) =>
        bankNumbers.record({
          id: req.params.id,
          body: req.body,
          actor: { id: user._id, role: user.managementRole, fullName: user.fullName },
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        }),
    },
  };
}
