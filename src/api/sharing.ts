import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, memberOnly } from '../guards.js';
import * as service from '../services/sharing.js';

export function sharingRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/requests', auth, memberOnly, endpoint(service.getRequests));
  app.post('/api/requests', auth, memberOnly, limit, endpoint(service.postRequests));
  app.post('/api/requests/:id/close', auth, memberOnly, limit, endpoint(service.postRequestsByIdClose));
  app.post('/api/requests/:id/pay', auth, memberOnly, limit, endpoint(service.postRequestsByIdPay));
  app.post('/api/proposals/:id/pay', auth, memberOnly, limit, endpoint(service.postProposalsByIdPay));
  app.get('/api/sharing', auth, memberOnly, endpoint(service.getSharing));
  app.post('/api/sharing', auth, memberOnly, limit, endpoint(service.postSharing));
  app.post('/api/sharing/:id', auth, memberOnly, limit, endpoint(service.postSharingById));
  app.post('/api/proposals', auth, memberOnly, limit, endpoint(service.postProposals));
  app.post('/api/proposals/:id/close', auth, memberOnly, limit, endpoint(service.postProposalsByIdClose));
  app.get('/api/admin/succession', permit('succession.review'), endpoint(service.getAdminSuccession));
  app.post(
    '/api/admin/succession/:id',
    permit('succession.review'),
    limit,
    endpoint(service.postAdminSuccessionById)
  );
}
