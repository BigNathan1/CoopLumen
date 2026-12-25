import express, { Request, Response } from 'express';
import request from 'supertest';
import { db } from '../../../db';
import { IN_FLIGHT_TTL_SECONDS, idempotency } from '../idempotency';

jest.mock('../../../db', () => ({ db: { query: jest.fn() } }));
jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mockQuery = db.query as jest.Mock;

interface Row {
  caller: string;
  key: string;
  endpoint: string;
  request_hash: string;
  state: 'in_flight' | 'completed';
  response_body: unknown;
  status_code: number | null;
}

/** In-memory stand-in for idempotency_keys that answers the middleware's SQL. */
function fakeTable() {
  const rows = new Map<string, Row>();
  const id = (caller: string, key: string) => `${caller}\u0000${key}`;
  mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    const [caller, key] = params as [string, string];
    if (sql.includes("VALUES ($1, $2, $3, $4, 'in_flight')")) {
      if (rows.has(id(caller, key))) return [];
      rows.set(id(caller, key), {
        caller,
        key,
        endpoint: params[2] as string,
        request_hash: params[3] as string,
        state: 'in_flight',
        response_body: null,
        status_code: null,
      });
      return [{ key }];
    }
    if (sql.startsWith('SELECT')) {
      const row = rows.get(id(caller, key));
      return row ? [row] : [];
    }
    if (sql.includes("'completed'")) {
      const row = rows.get(id(caller, key))!;
      row.state = 'completed';
      row.response_body = JSON.parse(params[4] as string);
      row.status_code = params[5] as number;
      return [];
    }
    if (sql.includes('DELETE')) {
      const row = rows.get(id(caller, key));
      if (row?.state === 'in_flight') rows.delete(id(caller, key));
      return [];
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });
  return rows;
}

function makeApp(handler: (req: Request, res: Response) => void) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const caller = req.header('x-caller');
    if (caller) (req as Request & { auth?: { address: string } }).auth = { address: caller };
    next();
  });
  app.post('/pay', idempotency(), handler);
  return app;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('idempotency middleware', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('passes requests without the header straight through', async () => {
    const handler = jest.fn((_req: Request, res: Response) => res.status(201).json({ ok: true }));
    const res = await request(makeApp(handler)).post('/pay').set('x-caller', 'GA').send({ a: 1 });

    expect(res.status).toBe(201);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('replays the stored response for a repeat with the same body', async () => {
    fakeTable();
    let calls = 0;
    const app = makeApp((_req, res) => {
      calls += 1;
      res.status(201).json({ data: { id: calls } });
    });

    const first = await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });
    const second = await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(calls).toBe(1);
  });

  it('answers 422 when the key is reused with a different body', async () => {
    fakeTable();
    const app = makeApp((_req, res) => res.status(201).json({ ok: true }));

    await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });
    const res = await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 2 });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REUSE');
  });

  it('answers 409 while the original request is still in flight', async () => {
    const rows = fakeTable();
    rows.set('GA\u0000k1', {
      caller: 'GA',
      key: 'k1',
      endpoint: 'POST /pay',
      request_hash: require('crypto').createHash('sha256').update('{"a":1}').digest('hex'),
      state: 'in_flight',
      response_body: null,
      status_code: null,
    });
    const handler = jest.fn();

    const res = await request(makeApp(handler))
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .set('Content-Type', 'application/json')
      .send('{"a":1}');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('IDEMPOTENT_REQUEST_IN_PROGRESS');
    expect(handler).not.toHaveBeenCalled();
  });

  it('releases the key after a 4xx so a corrected retry can run', async () => {
    const rows = fakeTable();
    let fail = true;
    const app = makeApp((_req, res) => {
      if (fail) res.status(400).json({ error: 'bad' });
      else res.status(201).json({ ok: true });
    });

    await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });
    await flush();
    expect(rows.size).toBe(0);

    fail = false;
    const retry = await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });
    expect(retry.status).toBe(201);
  });

  it('scopes keys to the caller, so two members can use the same key', async () => {
    fakeTable();
    const app = makeApp((req, res) => res.status(201).json({ by: req.header('x-caller') }));

    const a = await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });
    const b = await request(app)
      .post('/pay')
      .set('x-caller', 'GB')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });

    expect(a.body).toEqual({ by: 'GA' });
    expect(b.body).toEqual({ by: 'GB' });
  });

  it('releases the key when the handler ends the response without JSON', async () => {
    const rows = fakeTable();
    const app = makeApp((_req, res) => {
      res.status(204).end();
    });

    await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });
    await flush();

    expect(rows.size).toBe(0);
  });

  it('lets a claim older than the in-flight TTL be taken over', async () => {
    fakeTable();
    const app = makeApp((_req, res) => res.status(201).json({ ok: true }));

    await request(app)
      .post('/pay')
      .set('x-caller', 'GA')
      .set('Idempotency-Key', 'k1')
      .send({ a: 1 });

    const [claimSql, claimParams] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(claimSql).toContain("WHERE idempotency_keys.state = 'in_flight'");
    expect(claimSql).toContain('make_interval(secs => $5)');
    expect(claimParams[4]).toBe(IN_FLIGHT_TTL_SECONDS);
  });
});
