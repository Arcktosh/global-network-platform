import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { permit } from '../guards.js';
import * as service from '../services/management.js';

export function managementRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/admin/markets', permit('finance.policy'), endpoint(service.getAdminMarkets));
  app.post('/api/admin/assets', permit('finance.policy'), limit, endpoint(service.postAdminAssets));
  app.post('/api/admin/rates', permit('finance.policy'), limit, endpoint(service.postAdminRates));
  app.get('/api/admin/analytics', permit('finance.read'), endpoint(service.getAdminAnalytics));
  app.get('/api/admin/holds', permit('members.suspend'), endpoint(service.getAdminHolds));
  app.post('/api/admin/holds', permit('members.suspend'), limit, endpoint(service.postAdminHolds));
  app.post('/api/admin/holds/release', permit('members.suspend'), limit, endpoint(service.postAdminHoldsRelease));
  app.post('/api/admin/roles', permit('staff.manage'), limit, endpoint(service.postAdminRoles));
  app.get('/api/admin/identity', permit('branding.manage'), endpoint(service.getAdminIdentity));
  app.post('/api/admin/organizations', permit('branding.manage'), limit, endpoint(service.postAdminOrganizations));
  app.post(
    '/api/admin/organizations/activate',
    permit('branding.manage'),
    limit,
    endpoint(service.postAdminOrganizationsActivate)
  );
  app.post('/api/admin/templates', permit('branding.manage'), limit, endpoint(service.postAdminTemplates));
}
