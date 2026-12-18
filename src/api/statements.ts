import type { Express } from 'express';
import { endpoint } from '../http.js';
import { auth, permit } from '../guards.js';
import * as service from '../services/statements.js';

export function statementRoutes(app: Express) {
  app.get('/api/finance/statement', auth, endpoint(service.getFinanceStatement));
  app.get(
    '/api/admin/finance/reconciliation',
    permit('finance.read'),
    endpoint(service.getAdminFinanceReconciliation)
  );
}
