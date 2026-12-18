import type { Express } from 'express';
import { endpoint, publicEndpoint } from '../http.js';
import { auth, permit, logoUpload } from '../guards.js';
import * as service from '../services/operations.js';

export function operationsRoutes(app: Express) {
  app.get('/api/branding', publicEndpoint(service.getBranding));
  app.get('/api/branding/logo', publicEndpoint(service.getBrandingLogo));
  app.post(
    '/api/admin/branding/logo',
    permit('branding.manage'),
    logoUpload,
    endpoint(service.postAdminBrandingLogo)
  );
  app.post(
    '/api/admin/branding/logo/remove',
    permit('branding.manage'),
    endpoint(service.postAdminBrandingLogoRemove)
  );
  app.post('/api/account/locale', auth, endpoint(service.postAccountLocale));
  app.post('/api/admin/branding', permit('branding.manage'), endpoint(service.postAdminBranding));
  app.get('/api/admin/announcements', permit('newsletter.manage'), endpoint(service.getAdminAnnouncements));
  app.post('/api/admin/announcements', permit('newsletter.manage'), endpoint(service.postAdminAnnouncements, 201));
  app.get('/api/admin/operations', permit('audit.read'), endpoint(service.getAdminOperations));
}
