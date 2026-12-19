
import request from 'supertest';
import app from '../../../app';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
  },
}));

describe('GET /metrics', () => {
  it('returns Prometheus text exposition', async () => {
    const response = await request(app).get('/metrics');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.text).toContain('# HELP cooplumen_http_requests_total');
    expect(response.text).toContain('# TYPE cooplumen_http_requests_total counter');
    expect(response.text).toContain('cooplumen_process_uptime_seconds');
    expect(response.text).toContain('cooplumen_process_resident_memory_bytes');
  });

  it('records completed application requests', async () => {
    await request(app).get('/health');

    const response = await request(app).get('/metrics');

    expect(response.status).toBe(200);
    expect(response.text).toContain('cooplumen_http_requests_total');
    expect(response.text).toContain('cooplumen_http_request_duration_seconds');
  });

  it('does not count its own scrape requests', async () => {
    const firstResponse = await request(app).get('/metrics');
    const secondResponse = await request(app).get('/metrics');

    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);

    // The metrics endpoint is excluded from application request counters.
    expect(secondResponse.text).not.toContain('route="/metrics"');
  });
});
