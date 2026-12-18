import type { Express, RequestHandler } from 'express';
import { endpoint } from '../http.js';
import { auth, memberOnly } from '../guards.js';
import * as service from '../services/orders.js';

export function orderRoutes(app: Express, limit: RequestHandler) {
  app.get('/api/cart', auth, memberOnly, endpoint(service.getCart));
  app.post('/api/cart/:item/quantity', auth, memberOnly, limit, endpoint(service.postCartByItemQuantity));
  app.post('/api/cart/checkout', auth, memberOnly, limit, endpoint(service.postCartCheckout, 201));
  app.get('/api/store-orders', auth, memberOnly, endpoint(service.getStoreOrders));
  app.post('/api/store-orders/:id', auth, memberOnly, limit, endpoint(service.postStoreOrdersById));
}
