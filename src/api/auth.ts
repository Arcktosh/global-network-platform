import type { Express, RequestHandler } from 'express';
import { endpoint, publicEndpoint, challengeEndpoint } from '../http.js';
import { auth } from '../guards.js';
import { tokenRoutes } from './account-tokens.js';
import * as service from '../services/auth.js';

export function authRoutes(app: Express, limiter: RequestHandler) {
  tokenRoutes(app, limiter, auth);
  app.get('/api/session', publicEndpoint(service.getSession));
  app.post('/api/register', limiter, publicEndpoint(service.postRegister, 202));
  app.post('/api/login', limiter, publicEndpoint(service.postLogin));
  app.post('/api/mfa/login', limiter, challengeEndpoint(service.postMfaLogin));
  app.post('/api/mfa/setup', limiter, auth, endpoint(service.postMfaSetup));
  app.post('/api/mfa/enable', limiter, auth, endpoint(service.postMfaEnable));
  app.post('/api/mfa/recovery/start', limiter, challengeEndpoint(service.postMfaRecoveryStart));
  app.post('/api/mfa/recovery/setup', limiter, challengeEndpoint(service.postMfaRecoverySetup));
  app.post('/api/mfa/recovery/finish', limiter, challengeEndpoint(service.postMfaRecoveryFinish));
  app.post('/api/mfa/recovery-codes', limiter, auth, endpoint(service.postMfaRecoveryCodes));
  app.post('/api/account/password', limiter, auth, endpoint(service.postAccountPassword));
  app.get('/api/account/sessions', auth, endpoint(service.getAccountSessions));
  app.post('/api/account/sessions/revoke', limiter, auth, endpoint(service.postAccountSessionsRevoke));
  app.post('/api/logout', publicEndpoint(service.postLogout));
  app.patch('/api/profile', auth, endpoint(service.updateProfile));
  app.get('/api/account/notifications', auth, endpoint(service.getAccountNotifications));
  app.patch('/api/account/notifications', auth, endpoint(service.updateAccountNotifications));
}
