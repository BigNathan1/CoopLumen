import request from 'supertest';
import app from '../../../app';
import { resetMetrics } from '../../../observability/metrics';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
    end: jest.fn().mockResolvedValue(undefined),
  },
}));

describe('GET /metrics', () => {
  beforeEach(() => resetMetrics());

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

  it('keeps cumulative histogram buckets consistent with the request count', async () => {
    for (let i = 0; i < 3; i += 1) {
      await request(app).get('/health');
    }

    const { text } = await request(app).get('/metrics');
    const series = '{method="GET",route="/health",status="200"}';

    expect(text).toContain(`cooplumen_http_requests_total${series} 3`);
    expect(text).toContain(`cooplumen_http_request_duration_seconds_count${series} 3`);
    expect(text).toContain(
      'cooplumen_http_request_duration_seconds_bucket{method="GET",route="/health",status="200",le="+Inf"} 3'
    );

    // Buckets are cumulative: each one counts at least as many as the one before.
    const bucketCounts = [
      ...text.matchAll(
        /duration_seconds_bucket\{method="GET",route="\/health",status="200",le="[^"]+"\} (\d+)/g
      ),
    ].map((match) => Number(match[1]));
    expect(bucketCounts.length).toBeGreaterThan(1);
    for (let i = 1; i < bucketCounts.length; i += 1) {
      expect(bucketCounts[i]).toBeGreaterThanOrEqual(bucketCounts[i - 1]);
    }
  });
});
