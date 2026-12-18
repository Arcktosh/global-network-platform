import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, memberOnly } from '../guards.js';
import * as service from '../services/assurance.js';

export function assuranceRoutes(app: Express, limiter: RequestHandler) {
  app.get('/api/admin/assurance/policy', permit('assurance.policy'), endpoint(service.getAdminAssurancePolicy));
  app.post(
    '/api/admin/assurance/policy',
    permit('assurance.policy'),
    limiter,
    endpoint(service.postAdminAssurancePolicy, 201)
  );
  app.post(
    '/api/admin/assurance/policy/:id/decide',
    permit('assurance.policy'),
    limiter,
    endpoint(service.postAdminAssurancePolicyByIdDecide)
  );
  app.get('/api/privacy', auth, memberOnly, endpoint(service.getPrivacy));
  app.post('/api/privacy', auth, memberOnly, limiter, endpoint(service.postPrivacy, 201));
  app.get('/api/admin/privacy', permit('privacy.manage'), endpoint(service.getAdminPrivacy));
  app.post(
    '/api/admin/privacy/:id/propose',
    permit('privacy.manage'),
    limiter,
    endpoint(service.postAdminPrivacyByIdPropose)
  );
  app.post(
    '/api/admin/privacy/decisions/:id',
    permit('privacy.manage'),
    limiter,
    endpoint(service.postAdminPrivacyDecisionsById)
  );
  app.post(
    '/api/admin/privacy/holds',
    permit('privacy.manage'),
    limiter,
    endpoint(service.postAdminPrivacyHolds, 201)
  );
  app.post(
    '/api/admin/privacy/holds/:id/release',
    permit('privacy.manage'),
    limiter,
    endpoint(service.postAdminPrivacyHoldsByIdRelease)
  );
  app.post(
    '/api/admin/privacy/purges',
    permit('privacy.manage'),
    limiter,
    endpoint(service.postAdminPrivacyPurges, 201)
  );
  app.post(
    '/api/admin/privacy/purges/:id/decide',
    permit('privacy.manage'),
    limiter,
    endpoint(service.postAdminPrivacyPurgesByIdDecide)
  );
  app.get('/api/admin/incidents', permit('security.incidents'), endpoint(service.getAdminIncidents));
  app.get('/api/admin/incidents/:id', permit('security.incidents'), endpoint(service.getAdminIncidentsById));
  app.post(
    '/api/admin/incidents',
    permit('security.incidents'),
    limiter,
    endpoint(service.postAdminIncidents, 201)
  );
  app.post(
    '/api/admin/incidents/:id/events',
    permit('security.incidents'),
    limiter,
    endpoint(service.postAdminIncidentsByIdEvents)
  );
}
