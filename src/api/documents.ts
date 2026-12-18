import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, permitAny, documentUpload } from '../guards.js';
import * as service from '../services/documents.js';

export function documentRoutes(app: Express, uploadLimiter: RequestHandler) {
  app.get('/api/documents', auth, endpoint(service.getDocuments));
  app.get('/api/documents/history', auth, endpoint(service.getDocumentsHistory));
  app.post(
    '/api/documents/:requirement',
    auth,
    uploadLimiter,
    documentUpload,
    endpoint(service.postDocumentsByRequirement, 201)
  );
  app.get('/api/documents/file/:id', auth, endpoint(service.getDocumentsFileById));
  app.get('/api/admin/tickets', permit('tickets.review'), endpoint(service.getAdminTickets));
  app.post(
    '/api/admin/tickets/:id/rescan',
    permit('tickets.review'),
    uploadLimiter,
    endpoint(service.postAdminTicketsByIdRescan)
  );
  app.post(
    '/api/admin/tickets/:id/review',
    permit('tickets.review'),
    endpoint(service.postAdminTicketsByIdReview)
  );
  app.get('/api/admin/requirements', permit('configuration.manage'), endpoint(service.getAdminRequirements));
  app.post('/api/admin/requirements', permit('configuration.manage'), endpoint(service.postAdminRequirements));
  app.get(
    '/api/admin/reasons',
    permitAny('configuration.manage', 'tickets.review'),
    endpoint(service.getAdminReasons)
  );
  app.post('/api/admin/reasons', permit('configuration.manage'), endpoint(service.postAdminReasons));
  app.get('/api/admin/members', permit('members.read'), endpoint(service.getAdminMembers));
  app.post(
    '/api/admin/members/:id/status',
    permit('members.suspend'),
    endpoint(service.postAdminMembersByIdStatus)
  );
}
