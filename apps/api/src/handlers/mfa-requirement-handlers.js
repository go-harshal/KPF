// Super Admin only (authorisation engine, critical step-up). All rules are in services/mfa-requirement-service.js.
export function createMfaRequirementHandlers({ mfaRequirement }) {
  return {
    post_admin_users_id_mfa_requirement: {
      handle: async ({ req, user, ip }) =>
        mfaRequirement.change({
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
