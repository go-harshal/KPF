// Super Admin only (authorisation engine, critical step-up). All rules are in services/mfa-reset-service.js.
export function createMfaResetHandlers({ mfaReset }) {
  return {
    post_admin_users_id_mfa_reset: {
      handle: async ({ req, user, ip }) =>
        mfaReset.reset({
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
