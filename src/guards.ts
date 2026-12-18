import type { RequestHandler } from 'express';
import multer from 'multer';
import { config } from './config.js';
import type { Session } from './contracts.js';
import { sessionByToken, signedIn, hasPermission } from './services/auth.js';
import { equal, gatewaySignature, httpError } from './security.js';

declare global {
  namespace Express {
    interface Request {
      session?: Session;
      rawGatewayBody?: Buffer;
    }
  }
}
export const cookieName = config.prod ? '__Host-gnp' : 'gnp';
export const loadSession: RequestHandler = async (req, res, next) => {
  const token = (req.headers.cookie || '')
    .split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1);
  req.session = await sessionByToken(token);
  next();
};

export const csrf: RequestHandler = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.headers.origin !== config.origin) throw httpError(403, 'Invalid request origin');
  const token = req.headers['x-csrf-token'];
  if (req.session && (typeof token !== 'string' || !equal(token, req.session.csrf)))
    throw httpError(403, 'Invalid request token');
  next();
};

export const auth: RequestHandler = (req, res, next) => {
  signedIn(req);
  const s = req.session;
  if (s.recovery_only || s.mfa_recovery_required) throw httpError(403, 'Complete authenticator recovery');
  if (s.mfa_enabled && (!s.mfa_verified || (s.passkey_enrolled && s.mfa_method !== 'passkey')))
    throw httpError(403, 'Complete two-factor sign-in');
  res.locals.authenticated = s;
  next();
};
export const memberOnly: RequestHandler = (req, res, next) => {
  if (req.session?.role !== 'member') throw httpError(403, 'Member action only');
  next();
};
export const admin: RequestHandler = (req, res, next) =>
  auth(req, res, () => {
    if (req.session?.role !== 'admin' || !req.session.mfa_enabled || !req.session.mfa_verified)
      throw httpError(403, 'Administrator MFA required');
    next();
  });
export const permitAny =
  (...permissions: string[]): RequestHandler =>
  (req, res, next) =>
    admin(req, res, () => {
      if (!permissions.some((permission) => hasPermission(req, permission)))
        throw httpError(403, 'Permission denied');
      next();
    });
export const permit = (permission: string) => permitAny(permission);
export const sandboxEnabled: RequestHandler = (req, res, next) => {
  if (!config.sandbox) throw httpError(404, 'Purchase sandbox disabled');
  next();
};
export const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10485760, files: 1, fields: 2, parts: 3 },
}).single('file');
export const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 262144, files: 1, fields: 0, parts: 2 },
}).single('logo');

export const gatewayAuth: RequestHandler = (req, res, next) => {
  if (!config.gateway) throw httpError(503, 'Gateway disabled');
  const timestamp = req.headers['x-gnp-timestamp'],
    signature = req.headers['x-gnp-signature'];
  if (
    typeof timestamp !== 'string' ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    throw httpError(401, 'Invalid gateway authentication');
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const expected = gatewaySignature(config.secret, timestamp, req.method, req.originalUrl, raw);
  if (!equal(expected, signature)) throw httpError(401, 'Invalid gateway authentication');
  req.rawGatewayBody = raw;
  next();
};
