// Upload operations. All rules are in services/asset-service.js; the authorisation step has already decided who may call.
// The upload address is built from API_PUBLIC_URL, which staging and production must set. Only in development and test, where it
// may be empty, is it taken from the request, so a forged Host header can only ever redirect a client to itself.
import { ApiError } from '@kpf/shared';

export function createAssetHandlers({ assetService, assetRead, config }) {
  const baseUrl = (req) => config.apiPublicUrl || `${req.protocol}://${req.get('host')}`;
  const byUser = (req, { principal }) => ({ user: principal.id });
  const intent = {
    // The authorisation step reads the purpose from the body to decide what the caller may upload.
    purpose: (req) => req.body?.purpose,
    rateLimit: byUser,
    handle: ({ req, user, ip }) => assetService.createIntent({ user, body: req.body, baseUrl: baseUrl(req), requestId: req.id, ip }),
  };
  // Authorisation compares the upload's owner with the caller; anything but the caller's own upload becomes a 404.
  const owned = async (req) => ({ resource: await assetService.resourceFor(req.params.id) });
  return {
    // The picture itself, not JSON. Who may read it is decided in services/asset-read-service.js; a refusal is always 404.
    get_assets_id_content: {
      // The authorisation step needs the file's purpose to know which permission applies (D-0261).
      load: owned,
      rateLimit: byUser,
      handle: async ({ req, res, principal, user }) => {
        const found = await assetRead.read({ id: req.params.id, principal, user });
        if (!found) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        res
          .status(200)
          .set({
            'Content-Type': found.type,
            'Content-Length': String(found.buffer.length),
            'Cache-Control': 'private, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'",
            ...(found.type === 'application/pdf' ? { 'Content-Disposition': 'attachment; filename="attachment.pdf"' } : {}),
            ETag: `"${found.checksum}"`,
          })
          .end(found.buffer);
      },
    },
    post_assets_upload_intents: intent,
    post_admin_assets_upload_intents: intent,
    put_assets_id_content: {
      load: owned,
      rateLimit: byUser,
      handle: ({ req }) => {
        const length = req.headers['content-length'];
        return assetService.receive({
          id: req.params.id,
          token: req.get('X-Upload-Token'),
          stream: req,
          contentType: req.headers['content-type'],
          contentLength: length !== undefined && /^\d+$/.test(length) ? Number(length) : undefined,
          baseUrl: baseUrl(req),
        });
      },
    },
    post_assets_id_complete: {
      load: owned,
      rateLimit: byUser,
      handle: ({ req }) => assetService.complete({ id: req.params.id, body: req.body, baseUrl: baseUrl(req) }),
    },
  };
}
