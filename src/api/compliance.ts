import type { Express } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, permitAny } from '../guards.js';
import * as service from '../services/compliance.js';

export function complianceRoutes(app: Express) {
  app.get('/api/compliance/status', auth, endpoint(service.getComplianceStatus));
  app.get(
    '/api/admin/compliance',
    permitAny('compliance.review', 'compliance.approve'),
    endpoint(service.getAdminCompliance)
  );
  app.get(
    '/api/admin/compliance/:id',
    permitAny('compliance.review', 'compliance.approve'),
    endpoint(service.getAdminComplianceById)
  );
  app.post(
    '/api/admin/compliance/:id/submit',
    permit('compliance.review'),
    endpoint(service.postAdminComplianceByIdSubmit, 201)
  );
  app.post(
    '/api/admin/compliance/cases/:id/decide',
    permit('compliance.approve'),
    endpoint(service.postAdminComplianceCasesByIdDecide)
  );
  app.get(
    '/api/admin/compliance-config',
    permit('configuration.manage'),
    endpoint(service.getAdminComplianceConfig)
  );
  app.post(
    '/api/admin/compliance-config/checks',
    permit('configuration.manage'),
    endpoint(service.postAdminComplianceConfigChecks)
  );
  app.post(
    '/api/admin/compliance-config/risks',
    permit('configuration.manage'),
    endpoint(service.postAdminComplianceConfigRisks)
  );
}
