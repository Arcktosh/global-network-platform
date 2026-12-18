import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, memberOnly } from '../guards.js';
import * as service from '../services/internal.js';

export function internalRoutes(app: Express, limit: RequestHandler, transferLimit: RequestHandler) {
  app.get('/api/payments', auth, memberOnly, endpoint(service.getPayments));
  app.post('/api/payments/accounts', auth, memberOnly, limit, endpoint(service.postPaymentsAccounts, 201));
  app.post(
    '/api/payments/accounts/:id/archive',
    auth,
    memberOnly,
    limit,
    endpoint(service.postPaymentsAccountsByIdArchive)
  );
  app.post(
    '/api/payments/beneficiaries',
    auth,
    memberOnly,
    limit,
    endpoint(service.postPaymentsBeneficiaries, 201)
  );
  app.post(
    '/api/payments/beneficiaries/:id',
    auth,
    memberOnly,
    limit,
    endpoint(service.postPaymentsBeneficiariesById)
  );
  app.post('/api/payments/transfer', auth, memberOnly, transferLimit, endpoint(service.postPaymentsTransfer));
  app.get('/api/admin/internal-report', permit('finance.read'), endpoint(service.getAdminInternalReport));
}
