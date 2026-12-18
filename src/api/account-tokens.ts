import type { Express, RequestHandler } from 'express';
import { endpoint, publicEndpoint } from '../http.js';
import * as service from '../services/account-tokens.js';

export function tokenRoutes(app: Express, limiter: RequestHandler, auth: RequestHandler) {
  app.post(
    '/api/account/verify-email/request',
    limiter,
    auth,
    endpoint(service.postAccountVerifyEmailRequest, 202)
  );
  app.post('/api/account/verify-email', limiter, publicEndpoint(service.postAccountVerifyEmail));
  app.post(
    '/api/account/password-reset/request',
    limiter,
    publicEndpoint(service.postAccountPasswordResetRequest, 202)
  );
  app.post('/api/account/password-reset', limiter, publicEndpoint(service.postAccountPasswordReset));
}
