import request from 'supertest';
import app from '../app';

jest.mock('../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    ping: jest.fn().mockResolvedValue(true),
    query: jest.fn().mockResolvedValue([]),
    transaction: jest.fn(),
    end: jest.fn().mockResolvedValue(undefined),
  },
}));

describe('GET /api/docs', () => {
  it('serves an HTML page linking to the OpenAPI specification', async () => {
    const res = await request(app).get('/api/docs');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('docs/openapi.yaml');
  });

  it('keeps the security headers applied to every response', async () => {
    const res = await request(app).get('/api/docs');

    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
