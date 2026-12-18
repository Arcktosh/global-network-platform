import type { Express, RequestHandler } from 'express';
import { endpoint, publicEndpoint } from '../http.js';
import { permit } from '../guards.js';
import * as service from '../services/staff.js';

export function staffRoutes(app: Express, limiter: RequestHandler) {
  app.get('/api/admin/staff', permit('staff.manage'), endpoint(service.getAdminStaff));
  app.post(
    '/api/admin/staff/changes',
    permit('staff.manage'),
    limiter,
    endpoint(service.postAdminStaffChanges, 201)
  );
  app.post(
    '/api/admin/staff/changes/:id/decide',
    permit('staff.manage'),
    limiter,
    endpoint(service.postAdminStaffChangesByIdDecide)
  );
  app.post('/api/staff/invite/accept', limiter, publicEndpoint(service.postStaffInviteAccept));
  app.get('/api/admin/delivery', permit('delivery.read'), endpoint(service.getAdminDelivery));
}
