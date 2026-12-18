import type { Express, RequestHandler } from 'express';
import { endpoint, gatewayEndpoint } from '../http.js';
import { auth, permit, gatewayAuth } from '../guards.js';
import * as service from '../services/finance.js';

export function financeRoutes(app: Express, financialLimiter: RequestHandler) {
  app.get('/api/finance', auth, endpoint(service.getFinance));
  app.get('/api/finance/history', auth, endpoint(service.getFinanceHistory));
  app.post('/api/finance/transfer', auth, financialLimiter, endpoint(service.postFinanceTransfer));
  app.get('/api/products', auth, endpoint(service.getProducts));
  app.get('/api/orders', auth, endpoint(service.getOrders));
  app.post('/api/orders', auth, financialLimiter, endpoint(service.postOrders, 202));
  app.get('/api/admin/finance', permit('finance.read'), endpoint(service.getAdminFinance));
  app.post(
    '/api/admin/finance/pause',
    permit('finance.pause'),
    financialLimiter,
    endpoint(service.postAdminFinancePause)
  );
}
export function gatewayRoutes(app: Express, raw: RequestHandler, limiter: RequestHandler) {
  app.get('/gateway/v1/provision', limiter, gatewayAuth, gatewayEndpoint(service.getGatewayV1Provision));
  app.get('/gateway/v1/orders', limiter, gatewayAuth, gatewayEndpoint(service.getGatewayV1Orders));
  app.post('/gateway/v1/events', limiter, raw, gatewayAuth, gatewayEndpoint(service.postGatewayV1Events));
}
