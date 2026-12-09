// The five public account routes (see services/public-account-service.js). The answer body is the same for every outcome.
import { publicRoutes, uniquenessKeys } from '@kpf/shared';

const emailSubject = (req) =>
  uniquenessKeys.emailKey(req.body?.email) ??
  String(req.body?.email ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 254) ??
  'none';

export function createPublicHandlers({ accounts }) {
  const ack = (operationId, req, status) => ({ status, data: publicRoutes.publicAcknowledgement(operationId, req.id) });
  return {
    post_auth_customer_register: {
      rateLimit: (req, { ip }) => ({ ip, email: emailSubject(req) }),
      handle: async ({ req }) => {
        await accounts.register(req.body);
        return ack('post_auth_customer_register', req, 202);
      },
    },
    post_auth_email_verify: {
      rateLimit: (_req, { ip }) => ({ ip }),
      handle: async ({ req, ip }) => {
        await accounts.verifyEmail(req.body, 'post_auth_email_verify', { requestId: req.id, ip });
        return ack('post_auth_email_verify', req, 200);
      },
    },
    post_auth_email_resend: {
      rateLimit: (req, { ip }) => ({ ip, email: emailSubject(req) }),
      handle: async ({ req }) => {
        await accounts.resend(req.body);
        return ack('post_auth_email_resend', req, 200);
      },
    },
    post_auth_password_forgot: {
      rateLimit: (req, { ip }) => ({ ip, email: emailSubject(req) }),
      handle: async ({ req }) => {
        await accounts.forgot(req.body);
        return ack('post_auth_password_forgot', req, 200);
      },
    },
    post_auth_password_reset: {
      rateLimit: (_req, { ip }) => ({ ip }),
      handle: async ({ req }) => {
        await accounts.reset(req.body, 'post_auth_password_reset');
        return ack('post_auth_password_reset', req, 200);
      },
    },
  };
}
