import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, memberOnly } from '../guards.js';
import * as service from '../services/plans.js';

export function planRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/plans', auth, memberOnly, endpoint(service.getPlans));
  app.post('/api/plans/controls', auth, memberOnly, limit, endpoint(service.postPlansControls));
  app.post('/api/plans', auth, memberOnly, limit, endpoint(service.postPlans, 201));
  app.post('/api/plans/:id/cancel', auth, memberOnly, limit, endpoint(service.postPlansByIdCancel));
}
