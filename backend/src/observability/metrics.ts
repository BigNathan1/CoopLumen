
import type { NextFunction, Request, Response } from 'express';

type MetricLabels = {
  method: string;
  route: string;
  status: string;
};

const REQUEST_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

const requestCounts = new Map<string, number>();
const requestDurations = new Map<string, number[]>();

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function labelsToString(labels: MetricLabels): string {
  return `{method="${escapeLabel(labels.method)}",route="${escapeLabel(labels.route)}",status="${escapeLabel(labels.status)}"}`;
}

function getRouteLabel(req: Request): string {
  const routePath = req.route?.path;

  if (typeof routePath === 'string') {
    return `${req.baseUrl}${routePath}` || '/';
  }

  return 'unmatched';
}

/**
 * Records completed HTTP requests.
 *
 * The metrics endpoint is excluded so Prometheus scraping does not inflate
 * application request totals.
 */
export function metricsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (req.path === '/metrics') {
    next();
    return;
  }

  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;

    const labels: MetricLabels = {
      method: req.method,
      route: getRouteLabel(req),
      status: String(res.statusCode),
    };

    const key = labelsToString(labels);

    requestCounts.set(key, (requestCounts.get(key) ?? 0) + 1);

    const durations = requestDurations.get(key) ?? [];
    durations.push(durationSeconds);
    requestDurations.set(key, durations);
  });

  next();
}

/**
 * Returns Prometheus-compatible text exposition.
 */
export function renderMetrics(): string {
  const lines: string[] = [];

  lines.push('# HELP cooplumen_http_requests_total Total completed HTTP requests.');
  lines.push('# TYPE cooplumen_http_requests_total counter');

  for (const [labels, count] of requestCounts.entries()) {
    lines.push(`cooplumen_http_requests_total${labels} ${count}`);
  }

  lines.push('');
  lines.push('# HELP cooplumen_http_request_duration_seconds HTTP request duration in seconds.');
  lines.push('# TYPE cooplumen_http_request_duration_seconds histogram');

  for (const [labels, durations] of requestDurations.entries()) {
    for (const bucket of REQUEST_BUCKETS) {
      const count = durations.filter((duration) => duration <= bucket).length;
      lines.push(
        `cooplumen_http_request_duration_seconds_bucket${labels.replace(
          '}',
          `,le="${bucket}"}`
        )} ${count}`
      );
    }

    lines.push(
      `cooplumen_http_request_duration_seconds_bucket${labels.replace('}', ',le="+Inf"}')} ${durations.length}`
    );

    const sum = durations.reduce((total, duration) => total + duration, 0);

    lines.push(`cooplumen_http_request_duration_seconds_sum${labels} ${sum}`);
    lines.push(`cooplumen_http_request_duration_seconds_count${labels} ${durations.length}`);
  }

  lines.push('');
  lines.push('# HELP cooplumen_process_uptime_seconds Backend process uptime in seconds.');
  lines.push('# TYPE cooplumen_process_uptime_seconds gauge');
  lines.push(`cooplumen_process_uptime_seconds ${process.uptime()}`);

  lines.push('');
  lines.push('# HELP cooplumen_process_resident_memory_bytes Resident memory in bytes.');
  lines.push('# TYPE cooplumen_process_resident_memory_bytes gauge');
  lines.push(`cooplumen_process_resident_memory_bytes ${process.memoryUsage().rss}`);

  return `${lines.join('\n')}\n`;
}

/**
 * Express handler for GET /metrics.
 */
export function metricsHandler(_req: Request, res: Response): void {
  res
    .status(200)
    .set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
    .send(renderMetrics());
}
