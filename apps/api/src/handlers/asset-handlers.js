// Upload operations. All rules are in services/asset-service.js; the authorisation step has already decided who may call.
// The upload address is built from API_PUBLIC_URL, which staging and production must set. Only in development and test, where it
// may be empty, is it taken from the request, so a forged Host header can only ever redirect a client to itself.
export function createAssetHandlers({ assetService, config }) {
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
