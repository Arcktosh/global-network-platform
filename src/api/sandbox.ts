import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, permit, sandboxEnabled, memberOnly } from '../guards.js';
import * as service from '../services/sandbox.js';

export function sandboxRoutes(app: Express, limiter: RequestHandler) {
  app.get('/api/sandbox/availability', auth, endpoint(service.getSandboxAvailability));
  app.get('/api/sandbox', sandboxEnabled, auth, memberOnly, endpoint(service.getSandbox));
  app.post('/api/sandbox/start', sandboxEnabled, auth, memberOnly, limiter, endpoint(service.postSandboxStart));
  app.post(
    '/api/sandbox/transfer',
    sandboxEnabled,
    auth,
    memberOnly,
    limiter,
    endpoint(service.postSandboxTransfer)
  );
  app.post(
    '/api/sandbox/orders',
    sandboxEnabled,
    auth,
    memberOnly,
    limiter,
    endpoint(service.postSandboxOrders, 201)
  );
  app.post(
    '/api/sandbox/orders/:id/cancel',
    sandboxEnabled,
    auth,
    memberOnly,
    limiter,
    endpoint(service.postSandboxOrdersByIdCancel)
  );
  app.post(
    '/api/sandbox/orders/:id/dispute',
    sandboxEnabled,
    auth,
    memberOnly,
    limiter,
    endpoint(service.postSandboxOrdersByIdDispute, 201)
  );
  app.get('/api/admin/sandbox', sandboxEnabled, permit('sandbox.manage'), endpoint(service.getAdminSandbox));
  app.post(
    '/api/admin/sandbox/merchants',
    sandboxEnabled,
    permit('sandbox.manage'),
    limiter,
    endpoint(service.postAdminSandboxMerchants)
  );
  app.post(
    '/api/admin/sandbox/products',
    sandboxEnabled,
    permit('sandbox.manage'),
    limiter,
    endpoint(service.postAdminSandboxProducts)
  );
  app.post(
    '/api/admin/sandbox/orders/:id/transition',
    sandboxEnabled,
    permit('sandbox.manage'),
    limiter,
    endpoint(service.postAdminSandboxOrdersByIdTransition)
  );
  app.post(
    '/api/admin/sandbox/disputes/:id/decide',
    sandboxEnabled,
    permit('sandbox.manage'),
    limiter,
    endpoint(service.postAdminSandboxDisputesByIdDecide)
  );
}
