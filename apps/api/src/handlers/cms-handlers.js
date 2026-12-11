// CMS content (services/cms-service.js). The published text is public; everything else is Super Admin and General Manager, and the
// version list is also read by Assistant Manager. The engine has decided who may call.
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createCmsHandlers({ cms }) {
  const reply = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const args = ({ req, user, ip }) => ({ key: req.params.key, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  return {
    get_cms_key: {
      rateLimit: (_req, { ip }) => ({ ip }),
      handle: async ({ req }) => {
        const r = await cms.getPublished({ key: req.params.key });
        return { ...reply(r), headers: { ETag: etagFor(r.version), 'Cache-Control': 'public, max-age=60' } };
      },
    },
    post_admin_cms_key_draft: { handle: async (ctx) => reply(await cms.saveDraft(args(ctx))) },
    post_admin_cms_key_publish: {
      handle: async (ctx) => reply(await cms.publish({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
    get_admin_cms_key_versions: {
      handle: async ({ req }) => {
        const { version, ...page } = await cms.listVersions({ key: req.params.key, query: req.query });
        return { status: 200, page, headers: { ETag: etagFor(version) } };
      },
    },
    post_admin_cms_key_restore: { handle: async (ctx) => reply(await cms.restore(args(ctx))) },
  };
}
