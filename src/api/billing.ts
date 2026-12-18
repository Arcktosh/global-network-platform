import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, memberOnly } from '../guards.js';
import * as service from '../services/billing.js';

export function billingRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/billing', auth, memberOnly, endpoint(service.getBilling));
  app.get('/api/billing/:id/qr', auth, memberOnly, limit, endpoint(service.getBillingByIdQr));
  app.post('/api/billing', auth, memberOnly, limit, endpoint(service.postBilling, 201));
  app.post('/api/billing/:id/cancel', auth, memberOnly, limit, endpoint(service.postBillingByIdCancel));
  app.post('/api/billing/:id/pay', auth, memberOnly, limit, endpoint(service.postBillingByIdPay));
  app.post('/api/billing/:id/dispute', auth, memberOnly, limit, endpoint(service.postBillingByIdDispute, 201));
  app.post('/api/billing/:id/refund', auth, memberOnly, limit, endpoint(service.postBillingByIdRefund));
  app.get('/api/admin/payment-review', permit('finance.review'), endpoint(service.getAdminPaymentReview));
  app.post(
    '/api/admin/payment-review/:id',
    permit('finance.review'),
    limit,
    endpoint(service.postAdminPaymentReviewById)
  );
}
