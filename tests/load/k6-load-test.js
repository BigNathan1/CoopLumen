
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

export const options = {
  stages: [
    { duration: '2m', target: 50 },
    { duration: '3m', target: 100 },
    { duration: '3m', target: 250 },
    { duration: '3m', target: 500 },
    { duration: '5m', target: 500 },
    { duration: '2m', target: 0 },
  ],

  thresholds: {
    http_req_duration: ['p(95)<2000', 'p(99)<5000'],
    http_req_failed: ['rate<0.05'],
    checks: ['rate>0.95'],
  },

  userAgent: 'CoopLumen-k6-load-test/1.0',
};

export default function () {
  // Health endpoint: checks application and dependency readiness.
  const healthResponse = http.get(`${BASE_URL}/health`, {
    tags: { endpoint: 'health' },
  });

  check(healthResponse, {
    'health endpoint returns 200': (response) => response.status === 200,
  });

  // Public community listing endpoint.
  const communitiesResponse = http.get(
    `${BASE_URL}/api/v1/communities?page=1&limit=20`,
    {
      tags: { endpoint: 'communities_list' },
    }
  );

  check(communitiesResponse, {
    'community listing returns 200': (response) => response.status === 200,
    'community response is JSON': (response) =>
      (response.headers['Content-Type'] || '').includes('application/json'),
  });

  sleep(1);
}

export function handleSummary(data) {
  return {
    stdout: textSummary(data),
    'load-test-summary.json': JSON.stringify(data, null, 2),
  };
}

function textSummary(data) {
  const metrics = data.metrics || {};
  const duration = metrics.http_req_duration || {};
  const failed = metrics.http_req_failed || {};
  const requests = metrics.http_reqs || {};
  const checks = metrics.checks || {};

  return [
    'CoopLumen k6 load test summary',
    '================================',
    `Total requests: ${requests.count ?? 'N/A'}`,
    `Requests per second: ${requests.rate ?? 'N/A'}`,
    `Average response time (ms): ${duration.avg ?? 'N/A'}`,
    `Median response time (ms): ${duration.med ?? 'N/A'}`,
    `p95 response time (ms): ${duration['p(95)'] ?? 'N/A'}`,
    `p99 response time (ms): ${duration['p(99)'] ?? 'N/A'}`,
    `Failed request rate: ${failed.rate ?? 'N/A'}`,
    `Check pass rate: ${checks.rate ?? 'N/A'}`,
    '',
  ].join('\n');
}
