// Dashboard, KPI list and sales reports (services/dashboard-service.js). The engine has decided who may call and, for Marketing, which
// records count (decision.filter). Saving preferences is a self operation, so Marketing's scope is built here from the signed-in user.
import { etagFor } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createDashboardHandlers({ dashboard }) {
  const withEtag = (r) => ({ status: r.status, data: r.data, headers: r.version ? { ETag: etagFor(r.version) } : undefined });
  const ownScope = (principal) =>
    principal.role === 'MARKETING'
      ? { kind: 'marketingScope', onboardedBy: principal.id, pins: [...(principal.assignedPins ?? [])] }
      : null;
  return {
    get_admin_dashboard: {
      handle: async ({ req, user, principal, decision }) =>
        withEtag(
          await dashboard.dashboard({
            user,
            role: principal.role,
            scope: decision.filter ?? null,
            denies: principal.denies,
            query: req.query,
          }),
        ),
    },
    get_admin_dashboard_trend: {
      handle: async ({ req, principal, decision }) =>
        dashboard.trend({ scope: decision.filter ?? null, denies: principal.denies, query: req.query }),
    },
    get_admin_dashboard_action_queue: {
      handle: async ({ principal, decision }) =>
        dashboard.actionQueue({ role: principal.role, scope: decision.filter ?? null, denies: principal.denies }),
    },
    put_admin_dashboard_preferences: {
      handle: async ({ req, user, principal }) =>
        withEtag(
          await dashboard.savePreferences({
            user,
            role: principal.role,
            scope: ownScope(principal),
            denies: principal.denies,
            body: req.body,
            ifMatch: req.get('If-Match'),
          }),
        ),
    },
    get_admin_reports_kpi_catalogue: {
      handle: async ({ principal }) => ({
        status: 200,
        page: await dashboard.catalogue({ role: principal.role, denies: principal.denies }),
      }),
    },
    get_admin_reports_tickets: {
      handle: async (ctx) => dashboard.ticketReport({ query: ctx.req.query, actor: actorOf(ctx.user), ip: ctx.ip, requestId: ctx.req.id }),
    },
    get_admin_reports_sales_monthly: {
      handle: async (ctx) =>
        dashboard.salesReport({
          kind: 'MONTHLY',
          query: ctx.req.query,
          scope: ctx.decision.filter ?? null,
          actor: actorOf(ctx.user),
          ip: ctx.ip,
          requestId: ctx.req.id,
        }),
    },
    get_admin_reports_sales_yearly: {
      handle: async (ctx) =>
        dashboard.salesReport({
          kind: 'YEARLY',
          query: ctx.req.query,
          scope: ctx.decision.filter ?? null,
          actor: actorOf(ctx.user),
          ip: ctx.ip,
          requestId: ctx.req.id,
        }),
    },
  };
}
