import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, memberOnly } from '../guards.js';
import * as service from '../services/commerce.js';

export function commerceRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/portfolio', auth, memberOnly, endpoint(service.getPortfolio));
  app.get('/api/store', auth, memberOnly, endpoint(service.getStore));
  app.post('/api/store', auth, memberOnly, limit, endpoint(service.postStore, 201));
  app.post('/api/store/:id/retire', auth, memberOnly, limit, endpoint(service.postStoreByIdRetire));
  app.post('/api/store/:id/order', auth, memberOnly, limit, endpoint(service.postStoreByIdOrder, 201));
  app.get('/api/payroll', auth, memberOnly, endpoint(service.getPayroll));
  app.post('/api/payroll', auth, memberOnly, limit, endpoint(service.postPayroll));
}
