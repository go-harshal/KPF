// Handlers for sign-in, refresh, sign-out, management MFA and the Super Admin claim. Thin: all rules live in the services.
import { ApiError, uniquenessKeys, userAdminRules } from '@kpf/shared';
import { csrfTokenFor } from '../security/tokens.js';

// The address a "forgot password" request is counted against: the normalised key, else the trimmed lower-case text, so bad input still counts.
const emailSubject = (req) =>
  uniquenessKeys.emailKey(req.body?.email) ??
  (String(req.body?.email ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 254) ||
    'none');

export function createAuthHandlers({ auth, mfa, bootstrap, staffInvites, staffRecovery, config, devices }) {
  const ipSubject = (_req, { ip }) => ({ ip });
  const csrfHeader = (sessionId) => (sessionId ? { 'X-CSRF-Token': csrfTokenFor(config.sessionHmacSecret, sessionId) } : undefined);
  const meta = (ctx) => ({ ip: ctx.ip, requestId: ctx.req.id });

  return {
    post_auth_login: {
      rateLimit: ipSubject,
      handle: async ({ req }) => ({ status: 200, data: await auth.loginCustomer(req.body) }),
    },
    post_auth_refresh: {
      rateLimit: ipSubject,
      handle: async ({ req }) => ({ status: 200, data: await auth.refresh(req.body) }),
    },
    post_auth_logout: {
      handle: async ({ session }) => {
        await auth.revoke(session._id, 'LOGOUT');
        await devices?.dropForSession(session._id);
        return { status: 204 };
      },
    },
    post_auth_logout_all: {
      handle: async ({ session }) => {
        await auth.revokeAll(session.userId, 'LOGOUT_ALL');
        await devices?.dropForCustomer(session.userId);
        return { status: 204 };
      },
    },
    post_auth_admin_login: {
      rateLimit: ipSubject,
      handle: async (ctx) => {
        const { sessionId, ...result } = await mfa.loginAdmin(ctx.req.body, meta(ctx));
        return { status: 200, data: result, headers: csrfHeader(sessionId) };
      },
    },
    post_auth_admin_mfa_enrol: {
      handle: async ({ req, user }) => {
        if (req.body?.factor === 'WEBAUTHN')
          throw new ApiError(
            422,
            'MFA_METHOD_UNSUPPORTED',
            'Method not available',
            'Only authenticator-app (TOTP) enrolment is available.',
          );
        return { status: 200, data: await mfa.enrol(user) };
      },
    },
    post_auth_admin_mfa_confirm: {
      handle: async ({ req, user, session }) => ({ status: 200, data: await mfa.confirm(user, session, req.body) }),
    },
    // Without a session: finishes a sign-in that stopped at MFA_CHALLENGE. With a management session and challengeId "reauth":
    // re-authentication (step-up), which refreshes the session's recent-authentication time.
    post_auth_admin_mfa_challenge: {
      rateLimit: ipSubject,
      handle: async (ctx) => {
        const { req, principal, user, session } = ctx;
        if (principal.kind === 'management' && req.body.challengeId === 'reauth')
          return { status: 200, data: await mfa.stepUp(user, session, { code: req.body.code }, meta(ctx)) };
        const { sessionId, ...result } = await mfa.completeChallenge(req.body, meta(ctx));
        return { status: 200, data: result, headers: csrfHeader(sessionId) };
      },
    },
    // A staff member sets the first password with the e-mailed link (D-0188). No session is created: the person signs in next.
    post_auth_admin_activation_claim: {
      rateLimit: ipSubject,
      handle: async (ctx) => ({ status: 200, data: await staffInvites.claim(ctx.req.body, meta(ctx)) }),
    },
    // Staff password recovery (D-0189): ask for a link (the same answer for every address), then choose a new password with it.
    post_auth_admin_password_forgot: {
      rateLimit: (req, { ip }) => ({ ip, email: emailSubject(req) }),
      handle: async (ctx) => {
        await staffRecovery.forgot(ctx.req.body, meta(ctx));
        return { status: 200, data: userAdminRules.adminForgotAcknowledgement(ctx.req.id) };
      },
    },
    post_auth_admin_password_reset: {
      rateLimit: ipSubject,
      handle: async (ctx) => ({ status: 200, data: await staffRecovery.reset(ctx.req.body, meta(ctx)) }),
    },
    post_auth_admin_bootstrap_claim: {
      rateLimit: ipSubject,
      handle: async ({ req }) => {
        const { session, sessionId } = await bootstrap.claim(req.body);
        return { status: 201, data: session, headers: csrfHeader(sessionId) };
      },
    },
  };
}
