import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express augments Request through its global namespace
  namespace Express {
    interface Request {
      /** Correlation id for this request, echoed in the `x-request-id` response header. */
      id?: string;
    }
  }
}

// A caller-supplied id is only reused when it is short and plain, so it cannot
// be used to smuggle control characters or oversized values into logs and the
// audit trail.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Assigns every request an id and exposes it as the `x-request-id` header. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const supplied = req.headers['x-request-id'];
  const candidate = Array.isArray(supplied) ? supplied[0] : supplied;
  req.id = candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
}
