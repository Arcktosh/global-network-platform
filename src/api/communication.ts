import type { Express } from 'express';
import { endpoint } from '../http.js';
import { auth, permit } from '../guards.js';
import * as service from '../services/communication.js';

export function communicationRoutes(app: Express) {
  app.get('/api/threads', auth, endpoint(service.getThreads));
  app.post('/api/threads', auth, endpoint(service.postThreads, 201));
  app.get('/api/threads/:id', auth, endpoint(service.getThreadsById));
  app.post('/api/threads/:id/messages', auth, endpoint(service.postThreadsByIdMessages));
  app.post(
    '/api/admin/threads/:id/status',
    permit('support.manage'),
    endpoint(service.postAdminThreadsByIdStatus)
  );
  app.get('/api/admin/support/config', permit('support.manage'), endpoint(service.getAdminSupportConfig));
  app.post(
    '/api/admin/support/priorities',
    permit('support.configure'),
    endpoint(service.postAdminSupportPriorities)
  );
  app.post(
    '/api/admin/threads/:id/assign',
    permit('support.manage'),
    endpoint(service.postAdminThreadsByIdAssign)
  );
  app.post('/api/admin/threads/:id/notes', permit('support.manage'), endpoint(service.postAdminThreadsByIdNotes));
  app.get('/api/news', auth, endpoint(service.getNews));
  app.get('/api/admin/news', permit('newsletter.manage'), endpoint(service.getAdminNews));
  app.post('/api/admin/news', permit('newsletter.manage'), endpoint(service.postAdminNews));
  app.post(
    '/api/admin/news/:id/schedule',
    permit('newsletter.manage'),
    endpoint(service.postAdminNewsByIdSchedule)
  );
  app.post('/api/admin/news/:id/publish', permit('newsletter.manage'), endpoint(service.postAdminNewsByIdPublish));
  app.get('/api/alerts', auth, endpoint(service.getAlerts));
  app.post('/api/alerts/read', auth, endpoint(service.postAlertsRead));
  app.get('/api/admin/audit', permit('audit.read'), endpoint(service.getAdminAudit));
}
