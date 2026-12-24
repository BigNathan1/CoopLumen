import request from 'supertest';
import app from '../app';
import { db } from '../db';
import { StellarService } from '../contracts/stellar';
import { redisCache } from '../cache/redis';

jest.mock('../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    ping: jest.fn(),
    query: jest.fn().mockResolvedValue([]),
    transaction: jest.fn(),
  },
}));

jest.mock('../contracts/stellar', () => ({
  StellarService: {
    ping: jest.fn(),
    getAccountBalance: jest.fn(),
  },
}));

jest.mock('../cache/redis', () => ({
  redisCache: {
    isConfigured: jest.fn(),
    sendCommand: jest.fn(),
  },
}));

const mockedDbPing = db.ping as jest.Mock;
const mockedStellarPing = StellarService.ping as jest.Mock;
const mockedRedisIsConfigured = redisCache.isConfigured as jest.Mock;
const mockedRedisSendCommand = redisCache.sendCommand as jest.Mock;

afterEach(() => {
  jest.clearAllMocks();
  mockedRedisIsConfigured.mockReturnValue(false);
});

describe('GET /health/live (liveness)', () => {
  it('returns 200 without checking any dependencies', async () => {
    mockedDbPing.mockResolvedValue(false);
    mockedStellarPing.mockResolvedValue(false);

    const res = await request(app).get('/health/live');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.uptime).toBe('number');
  });
});

describe('GET /health/ready (readiness)', () => {
  it('returns 200 when the database is healthy', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(true);

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok', stellar: 'ok' });
  });

  it('returns 503 when the database is unreachable', async () => {
    mockedDbPing.mockResolvedValue(false);
    mockedStellarPing.mockResolvedValue(true);

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.db).toBe('error');
    expect(res.body.stellar).toBe('ok');
  });

  it('reports stellar: error without failing readiness when only Horizon is unreachable', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(false);

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('ok');
    expect(res.body.stellar).toBe('error');
  });

  it('reports redis as not-configured when REDIS_URL is unset', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(true);
    mockedRedisIsConfigured.mockReturnValue(false);

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.redis).toBe('not-configured');
  });

  it('reports redis: ok when Redis answers PING', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(true);
    mockedRedisIsConfigured.mockReturnValue(true);
    mockedRedisSendCommand.mockResolvedValue('PONG');

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.redis).toBe('ok');
    expect(mockedRedisSendCommand).toHaveBeenCalledWith(['PING']);
  });

  it('reports redis: error but still returns 200 when Redis is unreachable', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(true);
    mockedRedisIsConfigured.mockReturnValue(true);
    mockedRedisSendCommand.mockRejectedValue(new Error('connection refused'));

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('ok');
    expect(res.body.redis).toBe('error');
  });

  it('treats a rejected database ping as unready', async () => {
    mockedDbPing.mockRejectedValue(new Error('connection refused'));
    mockedStellarPing.mockResolvedValue(true);

    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.db).toBe('error');
  });
});

describe('GET /health and GET /api/health (aliases of ready)', () => {
  it('serves the ready payload at the /health alias', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(true);

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok', stellar: 'ok' });
  });

  it('serves the ready payload at the /api/health alias', async () => {
    mockedDbPing.mockResolvedValue(true);
    mockedStellarPing.mockResolvedValue(true);

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok', stellar: 'ok' });
  });
});
