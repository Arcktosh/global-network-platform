import type { Express } from 'express';
import { publicEndpoint, readinessEndpoint } from '../http.js';
import * as service from '../services/health.js';

export function healthRoutes(app: Express) {
  app.get('/healthz', publicEndpoint(service.health));
  app.get('/readyz', readinessEndpoint(service.readiness));
}
