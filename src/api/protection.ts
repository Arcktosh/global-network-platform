import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, memberOnly } from '../guards.js';
import * as service from '../services/protection.js';

export function protectionRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/account/protection', auth, endpoint(service.getAccountProtection));
  app.post('/api/account/freeze', auth, memberOnly, limit, endpoint(service.postAccountFreeze));
  app.post(
    '/api/account/freeze/:id/request',
    auth,
    memberOnly,
    limit,
    endpoint(service.postAccountFreezeByIdRequest)
  );
  app.post(
    '/api/account/release/:id/withdraw',
    auth,
    memberOnly,
    limit,
    endpoint(service.postAccountReleaseByIdWithdraw)
  );
  app.get('/api/admin/freezes', permit('members.suspend'), endpoint(service.getAdminFreezes));
  app.post('/api/admin/release/:id', permit('members.suspend'), limit, endpoint(service.postAdminReleaseById));
}
