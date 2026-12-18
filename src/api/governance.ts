import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { permit } from '../guards.js';
import * as service from '../services/governance.js';

export function governanceRoutes(app: Express, limiter: RequestHandler) {
  app.get('/api/admin/governance', permit('finance.read'), endpoint(service.getAdminGovernance));
  app.get(
    '/api/admin/governance/policies/history',
    permit('finance.read'),
    endpoint(service.getAdminGovernancePoliciesHistory)
  );
  app.post(
    '/api/admin/governance/policies',
    permit('finance.policy'),
    limiter,
    endpoint(service.postAdminGovernancePolicies, 201)
  );
  app.post(
    '/api/admin/governance/policies/:id/decide',
    permit('finance.policy'),
    limiter,
    endpoint(service.postAdminGovernancePoliciesByIdDecide)
  );
  app.post(
    '/api/admin/governance/orders/:id/review',
    permit('finance.review'),
    limiter,
    endpoint(service.postAdminGovernanceOrdersByIdReview)
  );
  app.get(
    '/api/admin/governance/reconciliation',
    permit('finance.read'),
    endpoint(service.getAdminGovernanceReconciliation)
  );
  app.get(
    '/api/admin/governance/reconciliation/:id',
    permit('finance.read'),
    endpoint(service.getAdminGovernanceReconciliationById)
  );
  app.post(
    '/api/admin/governance/reconciliation',
    permit('finance.reconcile'),
    limiter,
    endpoint(service.postAdminGovernanceReconciliation, 201)
  );
  app.post(
    '/api/admin/governance/findings/:id/acknowledge',
    permit('finance.reconcile'),
    limiter,
    endpoint(service.postAdminGovernanceFindingsByIdAcknowledge)
  );
  app.get('/api/admin/access-reviews', permit('access.review'), endpoint(service.getAdminAccessReviews));
  app.post(
    '/api/admin/access-reviews/:id',
    permit('access.review'),
    limiter,
    endpoint(service.postAdminAccessReviewsById, 201)
  );
}
