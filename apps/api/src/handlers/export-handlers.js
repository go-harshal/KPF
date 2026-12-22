// Excel exports (services/export-service.js). Super Admin only (the engine has decided; both operations need a recent second check).
// The file is sent from here with its own headers, like a stored picture.
import { ApiError } from '@kpf/shared';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createExportHandlers({ exportService, config }) {
  const baseUrl = (req) => `${config.apiPublicUrl || `${req.protocol}://${req.get('host')}`}/api/v1`;
  return {
    post_admin_exports: {
      handle: ({ req, user, ip }) =>
        exportService.create({
          actor: actorOf(user),
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          baseUrl: baseUrl(req),
          ip,
          requestId: req.id,
        }),
    },
    post_admin_audit_events_export: {
      handle: ({ req, user, ip }) =>
        exportService.createAudit({
          actor: actorOf(user),
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          baseUrl: baseUrl(req),
          ip,
          requestId: req.id,
        }),
    },
    get_admin_exports_id: {
      handle: ({ req, user }) => exportService.get({ actor: actorOf(user), id: req.params.id, baseUrl: baseUrl(req) }),
    },
    get_admin_exports_id_download: {
      handle: async ({ req, res, user, ip }) => {
        const file = await exportService.download({ actor: actorOf(user), id: req.params.id, ip, requestId: req.id });
        if (!file) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        res
          .status(200)
          .set({
            'Content-Type': file.type,
            'Content-Length': String(file.buffer.length),
            'Content-Disposition': `attachment; filename="${file.name}"`,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'",
          })
          .end(file.buffer);
      },
    },
  };
}
