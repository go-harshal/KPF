// PRD 19.2: each audit entry carries the application context. The operation router runs a request inside this store, so no caller has to
// pass the browser or app name along; a worker has none.
import { AsyncLocalStorage } from 'node:async_hooks';

export const requestContext = new AsyncLocalStorage();
