import { EventEmitter } from 'events';
import request from 'supertest';
import type { Request, Response } from 'express';
import type { Horizon } from '@stellar/stellar-sdk';

jest.mock('../../../db', () => ({
  db: { ping: jest.fn().mockResolvedValue(true) },
}));

jest.mock('../../../utils/logger', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

import app from '../../../app';
import { StellarService } from '../../../contracts/stellar';
import { streamConcurrencyManager } from '../streamConcurrency';
import { SSE_EVENTS, SSE_RETRY_MS, streamPaymentsHandler } from '../stream';
import { logger } from '../../../utils/logger';

const PUBLIC_KEY = `G${'A'.repeat(55)}`;

type StreamArgs = {
  onMessage: (payment: Horizon.ServerApi.PaymentOperationRecord) => void;
  onError: (error: Error) => void;
  cursor: string;
};

function mockStream() {
  const cancel = jest.fn();
  const calls: StreamArgs[] = [];

  jest
    .spyOn(StellarService, 'streamPayments')
    .mockImplementation((_publicKey, onMessage, onError, cursor = 'now') => {
      calls.push({ onMessage, onError, cursor });
      return cancel;
    });

  return { cancel, calls };
}

interface FakeResponse {
  headers: Record<string, string>;
  statusCode?: number;
  chunks: string[];
  flushCount: number;
  write: (chunk: string) => boolean;
  setHeader: (name: string, value: string) => void;
  status: (code: number) => FakeResponse;
  flushHeaders: () => void;
  json: (body: unknown) => FakeResponse;
}

function fakeResponse(): FakeResponse {
  const res: FakeResponse = {
    headers: {},
    statusCode: undefined,
    chunks: [],
    flushCount: 0,
    write: (chunk: string) => {
      res.chunks.push(chunk);
      return true;
    },
    setHeader: (name, value) => {
      res.headers[name.toLowerCase()] = value;
    },
    status: (code) => {
      res.statusCode = code;
      return res;
    },
    flushHeaders: () => {
      res.flushCount += 1;
    },
    json: (body) => {
      res.chunks.push(JSON.stringify(body));
      return res;
    },
  };
  return res;
}

function fakeRequest(
  query: Record<string, string>,
  ip = 'unknown'
): EventEmitter & { query: Record<string, string>; ip: string } {
  const req = new EventEmitter() as EventEmitter & { query: Record<string, string>; ip: string };
  req.query = query;
  req.ip = ip;
  return req;
}

const STREAM_ENV_KEYS = [
  'STREAM_MAX_PER_IP',
  'STREAM_MAX_PER_ACCOUNT',
  'STREAM_MAX_GLOBAL',
  'STREAM_RETRY_AFTER_MS',
];

function setStreamEnv(overrides: Record<string, string>): void {
  for (const [key, value] of Object.entries(overrides)) {
    process.env[key] = value;
  }
}

function clearStreamEnv(): void {
  for (const key of STREAM_ENV_KEYS) {
    delete process.env[key];
  }
}

afterEach(() => {
  jest.restoreAllMocks();
  streamConcurrencyManager.reset();
  clearStreamEnv();
});

describe('GET /api/v1/stream/payments', () => {
  it('rejects a missing publicKey with the standard JSON error envelope', async () => {
    const response = await request(app).get('/api/v1/stream/payments');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      data: null,
      error: 'Validation failed',
      meta: {
        errors: expect.arrayContaining([expect.objectContaining({ path: 'publicKey' })]),
      },
    });
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });

  it('rejects a malformed publicKey before opening a stream', async () => {
    const { calls } = mockStream();

    const response = await request(app).get('/api/v1/stream/payments?publicKey=not-a-key');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Validation failed');
    expect(calls).toHaveLength(0);
  });

  it('opens an SSE response with the right headers and a ready frame', () => {
    mockStream();
    const res = fakeResponse();
    const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' });

    streamPaymentsHandler(req as unknown as Request, res as unknown as Response);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.headers['cache-control']).toBe('no-cache, no-transform');
    expect(res.headers.connection).toBe('keep-alive');
    expect(res.flushCount).toBe(1);

    const body = res.chunks.join('');
    expect(body).toContain(`retry: ${SSE_RETRY_MS}`);
    expect(body).toContain(`event: ${SSE_EVENTS.READY}`);
    expect(body).toContain(PUBLIC_KEY);

    req.emit('close');
  });

  it('forwards the publicKey and cursor to StellarService.streamPayments', () => {
    const stream = mockStream();
    const res = fakeResponse();
    const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: '12345' });

    streamPaymentsHandler(req as unknown as Request, res as unknown as Response);

    expect(stream.calls).toHaveLength(1);
    expect(stream.calls[0].cursor).toBe('12345');

    req.emit('close');
  });

  it('streams each Horizon payment as an event-framed envelope', () => {
    const stream = mockStream();
    const res = fakeResponse();
    const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' });

    streamPaymentsHandler(req as unknown as Request, res as unknown as Response);

    const payment = {
      id: 'op-1',
      type: 'payment',
      amount: '10.0000000',
    } as unknown as Horizon.ServerApi.PaymentOperationRecord;
    stream.calls[0].onMessage(payment);

    const chunk = res.chunks.at(-1) as string;
    expect(chunk).toContain(`event: ${SSE_EVENTS.PAYMENT}`);
    expect(chunk).toContain(JSON.stringify({ data: payment }));

    req.emit('close');
  });

  it('reports a stream failure as an error frame rather than a raw exception', () => {
    const stream = mockStream();
    const res = fakeResponse();
    const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' });

    streamPaymentsHandler(req as unknown as Request, res as unknown as Response);
    stream.calls[0].onError(new Error('Horizon unavailable'));

    const chunk = res.chunks.at(-1) as string;
    expect(chunk).toContain(`event: ${SSE_EVENTS.ERROR}`);
    expect(chunk).toContain('Horizon unavailable');

    req.emit('close');
  });

  it('tears down the Horizon subscription when the client disconnects', () => {
    const stream = mockStream();
    const res = fakeResponse();
    const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' });

    streamPaymentsHandler(req as unknown as Request, res as unknown as Response);
    expect(stream.cancel).not.toHaveBeenCalled();

    req.emit('close');
    expect(stream.cancel).toHaveBeenCalledTimes(1);

    const framesAfterClose = res.chunks.length;
    stream.calls[0].onMessage({ id: 'late' } as Horizon.ServerApi.PaymentOperationRecord);
    expect(res.chunks).toHaveLength(framesAfterClose);
  });

  it('returns 429 with Retry-After when the per-IP cap is exceeded', () => {
    setStreamEnv({ STREAM_MAX_PER_IP: '1', STREAM_RETRY_AFTER_MS: '2000' });
    streamConcurrencyManager.reset();
    mockStream();

    const res1 = fakeResponse();
    const req1 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req1 as unknown as Request, res1 as unknown as Response);
    expect(res1.statusCode).toBe(200);

    const res2 = fakeResponse();
    const req2 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req2 as unknown as Request, res2 as unknown as Response);
    expect(res2.statusCode).toBe(429);
    expect(res2.headers['retry-after']).toBe('2');
    expect(res2.headers['content-type']).toMatch(/application\/json/);

    // closing one stream frees a slot
    req1.emit('close');

    const res3 = fakeResponse();
    const req3 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req3 as unknown as Request, res3 as unknown as Response);
    expect(res3.statusCode).toBe(200);

    req3.emit('close');
  });

  it('falls back to the default cap when STREAM_MAX_PER_IP is invalid', () => {
    // NaN would make `count > cap` always false and silently remove the cap.
    setStreamEnv({ STREAM_MAX_PER_IP: 'abc', STREAM_MAX_PER_ACCOUNT: '100' });
    streamConcurrencyManager.reset();
    mockStream();

    const requests = [];
    for (let i = 0; i < 5; i += 1) {
      const res = fakeResponse();
      const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '5.6.7.8');
      streamPaymentsHandler(req as unknown as Request, res as unknown as Response);
      expect(res.statusCode).toBe(200);
      requests.push(req);
    }

    const extra = fakeResponse();
    const extraReq = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '5.6.7.8');
    streamPaymentsHandler(extraReq as unknown as Request, extra as unknown as Response);
    expect(extra.statusCode).toBe(429);

    for (const req of requests) req.emit('close');
  });

  it('caps streams per account across different IPs', () => {
    setStreamEnv({ STREAM_MAX_PER_IP: '100', STREAM_MAX_PER_ACCOUNT: '1' });
    streamConcurrencyManager.reset();
    mockStream();

    const res1 = fakeResponse();
    const req1 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req1 as unknown as Request, res1 as unknown as Response);
    expect(res1.statusCode).toBe(200);

    const res2 = fakeResponse();
    const req2 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '5.6.7.8');
    streamPaymentsHandler(req2 as unknown as Request, res2 as unknown as Response);
    expect(res2.statusCode).toBe(429);

    req1.emit('close');

    const res3 = fakeResponse();
    const req3 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '5.6.7.8');
    streamPaymentsHandler(req3 as unknown as Request, res3 as unknown as Response);
    expect(res3.statusCode).toBe(200);

    req3.emit('close');
  });

  it('logs a warning and returns 429 when the global cap is reached', () => {
    setStreamEnv({
      STREAM_MAX_GLOBAL: '1',
      STREAM_MAX_PER_IP: '100',
      STREAM_MAX_PER_ACCOUNT: '100',
    });
    streamConcurrencyManager.reset();
    mockStream();

    const res1 = fakeResponse();
    const req1 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req1 as unknown as Request, res1 as unknown as Response);
    expect(res1.statusCode).toBe(200);

    const otherKey = `G${'B'.repeat(55)}`;
    const res2 = fakeResponse();
    const req2 = fakeRequest({ publicKey: otherKey, cursor: 'now' }, '5.6.7.8');
    streamPaymentsHandler(req2 as unknown as Request, res2 as unknown as Response);
    expect(res2.statusCode).toBe(429);
    expect(res2.headers['retry-after']).toBeDefined();
    expect(logger.warn).toHaveBeenCalled();
    expect(
      ((logger.warn as unknown as jest.Mock).mock.calls as unknown[][]).some(([message]) =>
        String(message).includes('Global payment-stream concurrency cap reached')
      )
    ).toBe(true);

    req1.emit('close');
  });

  it('shares one Horizon stream for the same account and cursor', () => {
    streamConcurrencyManager.reset();
    const stream = mockStream();

    const res1 = fakeResponse();
    const req1 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req1 as unknown as Request, res1 as unknown as Response);
    expect(res1.statusCode).toBe(200);

    const res2 = fakeResponse();
    const req2 = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '5.6.7.8');
    streamPaymentsHandler(req2 as unknown as Request, res2 as unknown as Response);
    expect(res2.statusCode).toBe(200);

    // one Horizon stream opened for both subscribers
    expect(stream.calls).toHaveLength(1);

    const payment = {
      id: 'op-1',
      type: 'payment',
      amount: '10.0000000',
    } as unknown as Horizon.ServerApi.PaymentOperationRecord;
    stream.calls[0].onMessage(payment);
    expect(res1.chunks.join('')).toContain(`event: ${SSE_EVENTS.PAYMENT}`);
    expect(res2.chunks.join('')).toContain(`event: ${SSE_EVENTS.PAYMENT}`);

    // one subscriber leaving does not cancel the shared stream
    req1.emit('close');
    expect(stream.cancel).not.toHaveBeenCalled();

    // the last subscriber leaving cancels the shared Horizon stream
    req2.emit('close');
    expect(stream.cancel).toHaveBeenCalledTimes(1);
  });

  it('cancels the Horizon stream and releases the slot on client disconnect', () => {
    streamConcurrencyManager.reset();
    const stream = mockStream();

    const res = fakeResponse();
    const req = fakeRequest({ publicKey: PUBLIC_KEY, cursor: 'now' }, '1.2.3.4');
    streamPaymentsHandler(req as unknown as Request, res as unknown as Response);
    expect(res.statusCode).toBe(200);
    expect(stream.cancel).not.toHaveBeenCalled();
    expect(streamConcurrencyManager.activeStreamCount).toBe(1);
    expect(streamConcurrencyManager.openSharedStreamCount).toBe(1);

    req.emit('close');
    expect(stream.cancel).toHaveBeenCalledTimes(1);
    expect(streamConcurrencyManager.activeStreamCount).toBe(0);
    expect(streamConcurrencyManager.openSharedStreamCount).toBe(0);
  });
});
