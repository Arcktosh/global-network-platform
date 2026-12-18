import type { Express, RequestHandler } from 'express';
import { endpoint, publicEndpoint } from '../http.js';
import { auth, permit, memberOnly } from '../guards.js';
import * as service from '../services/experience.js';

export function experienceRoutes(app: Express, limit: RequestHandler) {
  app.get('/manifest.webmanifest', publicEndpoint(service.getManifestWebmanifest));
  app.get('/app-icon/:size', publicEndpoint(service.getAppIconBySize));
  app.get('/api/layout', auth, memberOnly, endpoint(service.getLayout));
  app.post('/api/layout', auth, memberOnly, limit, endpoint(service.postLayout));
  app.get('/api/push', auth, endpoint(service.getPush));
  app.post('/api/push', auth, limit, endpoint(service.postPush));
  app.post('/api/push/:id/remove', auth, limit, endpoint(service.postPushByIdRemove));
  app.get('/api/admin/daily-reports', permit('finance.read'), endpoint(service.getAdminDailyReports));
  app.get('/api/transactions', auth, memberOnly, endpoint(service.getTransactions));
}
