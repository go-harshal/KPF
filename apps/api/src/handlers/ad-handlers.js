// Advertisements (services/ad-service.js). The engine has decided who may call; the service never trusts a body it was not given.
import { ApiError } from '@kpf/shared';
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createAdHandlers({ adService }) {
  const reply = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const args = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  return {
    get_ads_active: {
      handle: async ({ user }) => {
        const ad = await adService.activeFor({ user });
        if (!ad) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'There is no advertisement to show.');
        return { status: 200, data: ad };
      },
    },
    get_admin_ads: { handle: async ({ req }) => ({ status: 200, page: await adService.list({ query: req.query }) }) },
    post_admin_ads: { handle: async (ctx) => reply(await adService.create(args(ctx))) },
    patch_admin_ads_id: {
      handle: async (ctx) => reply(await adService.update({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
    post_admin_ads_id_publish: {
      handle: async (ctx) => reply(await adService.publish({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
    post_admin_ads_id_pause: { handle: async (ctx) => reply(await adService.pause(args(ctx))) },
    post_admin_ads_id_archive: { handle: async (ctx) => reply(await adService.archive(args(ctx))) },
  };
}
