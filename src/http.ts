import type { Request, RequestHandler, Response, CookieOptions } from 'express';
import type { ActionInput, PublicInput } from './contracts.js';
import { config } from './config.js';
import { cookieName } from './guards.js';
import { Content, SessionChange, Statement } from './results.js';
import { statementPdf } from './statement-pdf.js';
import { httpError } from './security.js';
import { signedIn } from './services/auth.js';

const cookie: CookieOptions = { httpOnly: true, secure: config.prod, sameSite: 'strict', path: '/' };
function respond(res: Response, value: unknown, status: number) {
  res.status(status);
  if (value instanceof SessionChange) {
    if (!value.credentials) return res.clearCookie(cookieName, cookie).json({ ok: true });
    const { token, csrf } = value.credentials;
    return res.cookie(cookieName, token, { ...cookie, maxAge: 8 * 3600000 }).json({ csrf, ...value.extras });
  }
  if (value instanceof Content) {
    if (value.filename) res.attachment(value.filename);
    return res.type(value.type).send(value.data);
  }
  if (value instanceof Statement) return statementPdf(res, value.period, value.data, value.member);
  return res.json(value);
}

function fields(req: Request): PublicInput {
  const params: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(req.params)) {
    if (typeof value !== 'string') throw httpError(400, 'Invalid path parameter');
    params[key] = value;
  }
  return {
    session: req.session,
    userAgent: req.headers['user-agent'],
    query: req.query,
    params,
    body: req.body ?? {},
    file: req.file && { buffer: req.file.buffer, size: req.file.size },
  };
}

type Service<I> = (input: I) => Promise<unknown>;
export function endpoint(service: Service<ActionInput>, status = 200): RequestHandler {
  return async (req, res) => {
    // A session cookie by itself is insufficient. auth or a stronger guard must
    // have completed for this exact request, including the MFA checks.
    if (!req.session || res.locals.authenticated !== req.session) throw httpError(401, 'Sign in required');
    return respond(res, await service({ ...fields(req), session: req.session }), status);
  };
}
export function challengeEndpoint(service: Service<ActionInput>): RequestHandler {
  return async (req, res) => {
    signedIn(req);
    return respond(res, await service({ ...fields(req), session: req.session }), 200);
  };
}
export function publicEndpoint(service: Service<PublicInput>, status = 200): RequestHandler {
  return async (req, res) => respond(res, await service(fields(req)), status);
}
export function gatewayEndpoint(service: Service<PublicInput>): RequestHandler {
  return async (req, res) => {
    if (!req.rawGatewayBody) throw httpError(401, 'Invalid gateway authentication');
    return respond(
      res,
      await service({ body: {}, params: {}, query: {}, rawGatewayBody: req.rawGatewayBody }),
      200
    );
  };
}
export function readinessEndpoint(service: () => Promise<{ ready: boolean }>): RequestHandler {
  return async (req, res) => {
    const result = await service();
    return res.status(result.ready ? 200 : 503).json(result);
  };
}
