// Composition root: builds the database connection, services, handlers, authorisation and the HTTP app. Nothing else in the API
// reads the environment or creates a service.
import { authz, authRouteLimits, publicRoutes, uploadPolicy } from '@kpf/shared';
import { createApp } from './app.js';
import { connect } from './db/client.js';
import { createOutbox } from './email/outbox.js';
import { createAssetHandlers } from './handlers/asset-handlers.js';
import { createAuthHandlers } from './handlers/auth-handlers.js';
import { createBankNumberHandlers } from './handlers/bank-number-handlers.js';
import { createMfaResetHandlers } from './handlers/mfa-reset-handlers.js';
import { createPublicHandlers } from './handlers/public-handlers.js';
import { createSessionHandlers } from './handlers/session-handlers.js';
import { createPrincipalResolver } from './http/principal.js';
import { createMongoRateLimiter } from './http/rate-limiter.js';
import { createBodyValidators } from './http/validators.js';
import { createAssetService } from './services/asset-service.js';
import { createAuthService } from './services/auth-service.js';
import { createBankNumberService } from './services/bank-number-service.js';
import { createBootstrapService } from './services/bootstrap-service.js';
import { createFailClosedGeography } from './services/geography.js';
import { createMfaResetService } from './services/mfa-reset-service.js';
import { createMfaService } from './services/mfa-service.js';
import { createPublicAccountService } from './services/public-account-service.js';
import { createSessionService } from './services/session-service.js';
import { createScanner } from './uploads/scanner.js';
import { createFileStorage } from './uploads/storage.js';

export function buildApp({
  env,
  db,
  client,
  log = () => {},
  clock = () => new Date(),
  geography = createFailClosedGeography(),
  storage = createFileStorage({ rootDir: env.assetStorageDir }),
  scanner = createScanner(env.uploadScanner),
  version,
  responseCheck,
}) {
  const auth = createAuthService({ db, config: env, clock, log });
  const mfa = createMfaService({ db, config: env, clock, auth });
  const bootstrap = createBootstrapService({ db, config: env, clock, auth });
  const outbox = createOutbox({ db, clock });
  const accounts = createPublicAccountService({ db, config: env, clock, outbox, auth, geography });
  const bankNumbers = createBankNumberService({ client, db, clock });
  const mfaReset = createMfaResetService({ client, db, clock, outbox, log });
  const sessionsService = createSessionService({ db, clock, auditAuth: auth.auditAuth });
  const assetService = createAssetService({ client, db, config: env, clock, storage, scanner, log });
  const handlers = {
    ...createAuthHandlers({ auth, mfa, bootstrap, config: env }),
    ...createPublicHandlers({ accounts }),
    ...createBankNumberHandlers({ bankNumbers }),
    ...createSessionHandlers({ sessionsService }),
    ...createMfaResetHandlers({ mfaReset }),
    ...createAssetHandlers({ assetService, config: env }),
  };
  const authorizer = authz.createAuthorizer({
    stepUpMaxAgeSeconds: env.stepUpMaxAgeSeconds,
    criticalStepUpMaxAgeSeconds: env.stepUpCriticalMaxAgeSeconds,
  });
  const limiter = createMongoRateLimiter({
    db,
    policy: { ...publicRoutes.PUBLIC_ROUTE_POLICY, ...authRouteLimits.AUTH_ATTEMPT_POLICY, ...uploadPolicy.UPLOAD_ATTEMPT_POLICY },
    secret: env.sessionHmacSecret,
  });
  return createApp({
    version,
    log,
    trustProxyHops: env.trustProxyHops,
    responseCheck,
    operations: {
      handlers,
      authorizer,
      resolvePrincipal: createPrincipalResolver({ auth, config: env }),
      validators: createBodyValidators(),
      limiter,
    },
  });
}

export async function startApi({ env, log }) {
  const { client, db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb });
  return { app: buildApp({ env, db, client, log }), close };
}
