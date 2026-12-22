# CoopLumen Load Testing

## Purpose

This document describes how to run repeatable load tests against the
CoopLumen backend using k6.

The target scenario ramps to 500 concurrent virtual users (VUs), maintains
that load, and then ramps down.

The test script is:

`tests/load/k6-load-test.js`

## Prerequisites

Install k6:

https://grafana.com/docs/k6/latest/set-up/install-k6/

Run the test against a dedicated test or staging deployment.

The target environment should have:

- A running CoopLumen backend.
- A reachable PostgreSQL database.
- The intended Redis configuration.
- A known Stellar network configuration.
- Representative test data.
- Monitoring enabled for CPU, memory, database connections and request errors.

Do not run a 500-VU test against production without approval and capacity
planning.

## Run the test

From the repository root:

```bash
k6 run tests/load/k6-load-test.js
```

To test a remote environment:

```bash
k6 run -e BASE_URL=https://YOUR_STAGING_API tests/load/k6-load-test.js
```

The test writes a machine-readable result file:

`load-test-summary.json`

## Test workload

The script uses the following stages:

| Stage          |  Duration | Target VUs |
| -------------- | --------: | ---------: |
| Ramp up        | 2 minutes |         50 |
| Ramp up        | 3 minutes |        100 |
| Ramp up        | 3 minutes |        250 |
| Ramp up        | 3 minutes |        500 |
| Sustained load | 5 minutes |        500 |
| Ramp down      | 2 minutes |          0 |

The test sends read-only requests to:

- `GET /health`
- `GET /api/v1/communities?page=1&limit=20`

A one-second pause is included between iterations.

## Proposed acceptance thresholds

The script currently defines these targets:

| Metric               | Proposed threshold |
| -------------------- | ------------------ |
| p95 request duration | Below 2,000 ms     |
| p99 request duration | Below 5,000 ms     |
| Failed request rate  | Below 5%           |
| Check pass rate      | Above 95%          |

These are initial test targets, not confirmed production service-level
objectives. Review and adjust them based on the deployment environment and
product requirements.

## Results

Do not enter estimated or fabricated measurements in this section.
Populate the table using the output of an actual k6 execution.

| Metric                |         Baseline |        Optimised |
| --------------------- | ---------------: | ---------------: |
| Peak virtual users    | Not yet measured | Not yet measured |
| Total requests        | Not yet measured | Not yet measured |
| Requests per second   | Not yet measured | Not yet measured |
| Average response time | Not yet measured | Not yet measured |
| p50 response time     | Not yet measured | Not yet measured |
| p95 response time     | Not yet measured | Not yet measured |
| p99 response time     | Not yet measured | Not yet measured |
| Failed request rate   | Not yet measured | Not yet measured |
| Check pass rate       | Not yet measured | Not yet measured |

### Test environment

Record the following for each run:

- Test date and time:
- Git commit:
- Backend instance type and CPU:
- Backend memory:
- PostgreSQL version and instance size:
- Redis configuration:
- Database dataset size:
- Network region:
- k6 version:

### Observations

Record:

- Whether the test reached 500 VUs.
- Whether any requests returned HTTP 429.
- Whether any requests returned HTTP 5xx.
- Whether database connections reached the configured pool limit.
- Whether CPU or memory approached capacity.
- Whether latency increased during the sustained-load stage.

## Identifying performance bottlenecks

Use measurements rather than assumptions to select optimisations.

### API layer

Inspect:

- Request duration by endpoint.
- Error rate by endpoint.
- Rate-limit responses.
- CPU and memory utilisation.
- Event-loop saturation.

### PostgreSQL

Inspect:

- Slow query logs.
- Query execution plans using `EXPLAIN (ANALYZE, BUFFERS)`.
- Sequential scans on frequently queried large tables.
- Database connection utilisation.
- Lock waits and query contention.

### Redis

Inspect:

- Cache hit and miss rates.
- Redis response latency.
- Connection errors.
- Memory utilisation.

### Before-and-after procedure

1. Run the baseline test against the unchanged application.
2. Save the complete k6 output and JSON summary.
3. Identify the three largest measured bottlenecks.
4. Apply one targeted optimisation at a time.
5. Run the same test with the same environment and dataset.
6. Compare p50, p95, p99, throughput and failure rate.
7. Record the code changes and evidence supporting each optimisation.

Do not attribute improvements to a code change unless the before-and-after
runs use comparable environments and workloads.

## Limitations

The included test exercises the health endpoint and public community listing.
It does not represent every CoopLumen workflow, authenticated user journey,
Stellar transaction, or write-heavy operation.

Additional scenarios should be introduced separately for authenticated
operations and transaction workflows, using dedicated test accounts and
controlled test data.
