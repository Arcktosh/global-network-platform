import type { Express, RequestHandler } from 'express';
import { endpoint, publicEndpoint } from '../http.js';
import { auth, admin, permit, memberOnly } from '../guards.js';
import * as service from '../services/membership.js';

export function membershipRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/admin/overview', admin, endpoint(service.getAdminOverview));
  app.get('/api/enrolment', publicEndpoint(service.getEnrolment));
  app.get('/api/membership', auth, memberOnly, endpoint(service.getMembership));
  app.post('/api/membership/profile', auth, memberOnly, endpoint(service.postMembershipProfile));
  app.post('/api/membership/accept', auth, memberOnly, endpoint(service.postMembershipAccept));
  app.get('/api/admin/membership', permit('membership.configure'), endpoint(service.getAdminMembership));
  app.get(
    '/api/admin/member-details/:number',
    permit('membership.private'),
    endpoint(service.getAdminMemberDetailsByNumber)
  );
  app.post('/api/admin/membership', permit('membership.configure'), limit, endpoint(service.postAdminMembership));
  app.get('/api/vendor', auth, memberOnly, endpoint(service.getVendor));
  app.post('/api/vendor', auth, memberOnly, limit, endpoint(service.postVendor, 201));
  app.get('/api/admin/vendors', permit('vendors.review'), endpoint(service.getAdminVendors));
  app.post('/api/admin/vendors/:id', permit('vendors.review'), limit, endpoint(service.postAdminVendorsById));
  app.get('/api/admin/member-report', permit('membership.report'), endpoint(service.getAdminMemberReport));
}
