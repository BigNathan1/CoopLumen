import express, { NextFunction, Request, Response, Application } from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import { docsRouter } from './api/routes/docs';
import { apiRouter } from './api/routes';
import { errorHandler } from './api/middleware/errorHandler';
import { notFound } from './api/middleware/notFound';
import { requestId } from './api/middleware/requestId';
import { requestLogger } from './api/middleware/requestLogger';
import { communityWriteLimiter } from './api/middleware/rateLimit';
import { csrfProtection } from './api/middleware/csrf';
import { db } from './db';
import { StellarService } from './contracts/stellar';
import { auditStateChange } from './api/middleware/auditLog';
import { redisCache } from './cache/redis';
import { metricsHandler, metricsMiddleware } from './observability/metrics';
import { buildStellarToml } from './api/utils/sep10';

const app: Application = express();

app.use((_req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), accelerometer=(), gyroscope=(), magnetometer=(), browsing-topics=()'
  );
  next();
});

// Behind a load balancer every request otherwise appears to come from the proxy,
// so per-IP rate limits would throttle all clients as one. Opt in with the
// number of trusted proxy hops, e.g. TRUST_PROXY=1.
if (process.env.TRUST_PROXY) {
  const hops = Number(process.env.TRUST_PROXY);
  app.set('trust proxy', Number.isInteger(hops) ? hops : process.env.TRUST_PROXY);
}

app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    res.redirect(308, `https://${req.get('host')}${req.originalUrl}`);
    return;
  }
  next();
});
app.use(
  helmet({
    hsts: { maxAge: 63_072_000, includeSubDomains: true, preload: true },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: [
          "'self'",
          process.env.STELLAR_HORIZON_URL ?? 'https://horizon-testnet.stellar.org',
        ],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
  })
);
app.use(cors({ origin: process.env.FRONTEND_URL ?? 'http://localhost:3000' }));

// Compress eligible responses using the client's supported encoding (Brotli,
// gzip or deflate). Small responses and event streams are left alone: SSE must
// flush each event immediately.
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      const contentType = res.getHeader('Content-Type');
      if (typeof contentType === 'string' && contentType.includes('text/event-stream')) {
        return false;
      }
      return compression.filter(req, res);
    },
  })
);
// Captures the exact bytes received so webhook signature verification can
// HMAC over the same payload the client signed, before JSON parsing/
// re-serialization has a chance to change its byte representation.
const captureRawBody = (req: Request & { rawBody?: Buffer }, _res: Response, buf: Buffer): void => {
  req.rawBody = Buffer.from(buf);
};

// Bodies over the limit are rejected with 413 before they are fully buffered,
// so an oversized payload cannot exhaust memory in the parser.
const defaultJsonParser = express.json({ limit: '10kb', verify: captureRawBody });

// POST /tokens/transfer, POST /fees/sponsor and POST /transactions/decode carry
// base64 XDR envelopes of up to 100,000 characters, which exceed the default
// 10kb JSON limit.
const transferJsonParser = express.json({ limit: '100kb', verify: captureRawBody });
const transferPath = /^\/api\/v1\/(?:tokens\/transfer|fees\/sponsor|transactions\/decode)\/?$/i;

app.use((req, res, next) => {
  const parser =
    req.method === 'POST' && transferPath.test(req.path) ? transferJsonParser : defaultJsonParser;
  parser(req, res, next);
});
app.use(requestId);
app.use(requestLogger);
app.use(auditStateChange);
app.use(metricsMiddleware);

type HealthDependency = 'ok' | 'error' | 'not-configured';

/** Liveness probe: the process is up, no dependencies are checked. */
const liveHandler = (_req: Request, res: Response): void => {
  res.status(200).json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    version: '0.1.0',
  });
};

/**
 * Readiness probe: the database is required; Redis and Horizon are reported
 * but never fail readiness on their own (they are optional dependencies).
 */
const readyHandler = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const [dbResult, stellarResult] = await Promise.allSettled([db.ping(), StellarService.ping()]);
    const dbOk = dbResult.status === 'fulfilled' && dbResult.value === true;
    const stellarOk = stellarResult.status === 'fulfilled' && stellarResult.value === true;

    // Redis is optional: reported, but never fails readiness on its own.
    let redisStatus: HealthDependency = 'not-configured';
    if (redisCache.isConfigured()) {
      try {
        await redisCache.sendCommand(['PING']);
        redisStatus = 'ok';
      } catch {
        redisStatus = 'error';
      }
    }

    const ready = dbOk;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'degraded',
      db: dbOk ? 'ok' : 'error',
      stellar: stellarOk ? 'ok' : 'error',
      redis: redisStatus,
      uptime: Math.floor(process.uptime()),
      version: '0.1.0',
    });
  } catch (err) {
    next(err);
  }
};

// Health checks stay unversioned so infra probes have a stable path.
// /health is an alias of /health/ready, which is what deploy scripts and the
// container HEALTHCHECK should wait on. /health/live is dependency-free.
app.get('/health/live', liveHandler);
app.get('/health/ready', readyHandler);
app.get('/health', readyHandler);
app.get('/api/health', readyHandler);

// Prometheus scrape endpoint (unversioned, like the health probes).
app.get('/metrics', metricsHandler);

// SEP-1 / SEP-10 discovery document publishing WEB_AUTH_ENDPOINT and SIGNING_KEY.
app.get('/.well-known/stellar.toml', (req: Request, res: Response): void => {
  const configuredOrigin = process.env.API_PUBLIC_URL?.trim();
  const origin =
    configuredOrigin && configuredOrigin.length > 0
      ? configuredOrigin
      : `${req.protocol}://${req.get('host')}`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).send(buildStellarToml(origin));
});

// Apply the community write limit to every nested community resource endpoint.
// The limiter itself skips GET, HEAD, and OPTIONS requests.
app.use('/api/v1/communities', communityWriteLimiter);

// All resource routes live under the /api/v1 version prefix.
// Public API documentation. Kept outside /api/v1 so the documentation URL
// stays stable across API versions.
app.use('/api/docs', docsRouter);

app.use('/api/v1', csrfProtection, apiRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
