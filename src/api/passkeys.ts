import type { Express, RequestHandler } from 'express';
import { endpoint, challengeEndpoint } from '../http.js';
import { auth } from '../guards.js';
import * as service from '../services/passkeys.js';

export function passkeyRoutes(app: Express, limiter: RequestHandler) {
  app.get('/api/account/passkeys', auth, endpoint(service.getAccountPasskeys));
  app.post(
    '/api/account/passkeys/register/options',
    limiter,
    auth,
    endpoint(service.postAccountPasskeysRegisterOptions)
  );
  app.post(
    '/api/account/passkeys/register/verify',
    limiter,
    auth,
    endpoint(service.postAccountPasskeysRegisterVerify)
  );
  app.post('/api/mfa/passkey/options', limiter, challengeEndpoint(service.postMfaPasskeyOptions));
  app.post('/api/mfa/passkey/verify', limiter, challengeEndpoint(service.postMfaPasskeyVerify));
  app.post('/api/account/passkeys/:id/remove', limiter, auth, endpoint(service.postAccountPasskeysByIdRemove));
}
