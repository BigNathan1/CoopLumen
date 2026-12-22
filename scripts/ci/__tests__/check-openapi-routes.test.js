'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  collectExpressRoutes,
  collectOpenApiRoutes,
  validateAllowlist,
  compareOpenApiRoutes,
  loadExpressApp,
  runCli,
} = require('../check-openapi-routes.js');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const express = require(
  require.resolve('express', { paths: [path.join(REPO_ROOT, 'backend'), REPO_ROOT] })
);

function createFixtureApp() {
  const app = express();
  app.get('/health', (_req, res) => res.json({ ok: true }));

  const v1 = express.Router();
  const communities = express.Router();
  communities.get('/', (_req, res) => res.json([]));
  communities.post('/', (_req, res) => res.status(201).json({}));
  communities
    .route('/:id')
    .get((_req, res) => res.json({}))
    .delete((_req, res) => res.status(204).end());

  const memberNotes = express.Router({ mergeParams: true });
  memberNotes.post('/notes/:noteId', (_req, res) => res.status(201).json({}));
  communities.use('/:id/members/:address', memberNotes);

  v1.use('/communities', communities);
  app.use('/api/v1', v1);
  return app;
}

const matchingSpec = `openapi: 3.0.3
info:
  title: Fixture API
  version: '1.0.0'
paths:
  /api/v1/communities:
    get:
      responses:
        '200':
          description: ok
    post:
      responses:
        '201':
          description: created
  /api/v1/communities/{id}:
    get:
      responses:
        '200':
          description: ok
    delete:
      responses:
        '204':
          description: deleted
  /api/v1/communities/{id}/members/{address}/notes/{noteId}:
    post:
      responses:
        '201':
          description: created
`;

const healthAllowlist = {
  exceptions: [
    {
      method: 'GET',
      path: '/health',
      kind: 'undocumented',
      reason: 'Unversioned probe endpoint intentionally omitted from OpenAPI.',
    },
  ],
};

test('collectExpressRoutes walks nested routers, route() chains, and parameterized mounts', () => {
  const routes = collectExpressRoutes(createFixtureApp());
  assert.deepEqual(routes, [
    { method: 'GET', path: '/api/v1/communities' },
    { method: 'POST', path: '/api/v1/communities' },
    { method: 'DELETE', path: '/api/v1/communities/{id}' },
    { method: 'GET', path: '/api/v1/communities/{id}' },
    { method: 'POST', path: '/api/v1/communities/{id}/members/{address}/notes/{noteId}' },
    { method: 'GET', path: '/health' },
  ]);
});

test('compareOpenApiRoutes passes when Express routes and OpenAPI spec match (with allowlist)', () => {
  const result = compareOpenApiRoutes({
    app: createFixtureApp(),
    specText: matchingSpec,
    allowlist: healthAllowlist,
  });

  assert.deepEqual(result.allowlistErrors, []);
  assert.deepEqual(result.undocumented, []);
  assert.deepEqual(result.unimplemented, []);
  assert.deepEqual(result.staleAllowlist, []);
});

test('compareOpenApiRoutes reports undocumented Express routes', () => {
  const app = createFixtureApp();
  app.post('/api/v1/secret-route', (_req, res) => res.json({}));

  const result = compareOpenApiRoutes({
    app,
    specText: matchingSpec,
    allowlist: healthAllowlist,
  });

  assert.deepEqual(result.undocumented, [{ method: 'POST', path: '/api/v1/secret-route' }]);
  assert.deepEqual(result.unimplemented, []);
});

test('compareOpenApiRoutes reports documented OpenAPI paths that have no Express route', () => {
  const specWithGhost = `${matchingSpec}  /api/v1/ghost/{id}:
    put:
      responses:
        '200':
          description: ghost
`;

  const result = compareOpenApiRoutes({
    app: createFixtureApp(),
    specText: specWithGhost,
    allowlist: healthAllowlist,
  });

  assert.deepEqual(result.undocumented, []);
  assert.deepEqual(result.unimplemented, [{ method: 'PUT', path: '/api/v1/ghost/{id}' }]);
});

test('compareOpenApiRoutes flags stale allowlist entries once an exception is resolved', () => {
  const result = compareOpenApiRoutes({
    app: createFixtureApp(),
    specText: matchingSpec,
    allowlist: {
      exceptions: [
        ...healthAllowlist.exceptions,
        {
          method: 'GET',
          path: '/api/v1/communities',
          kind: 'undocumented',
          reason: 'Previously undocumented in an older spec.',
        },
      ],
    },
  });

  assert.equal(result.staleAllowlist.length, 1);
  assert.equal(result.staleAllowlist[0].path, '/api/v1/communities');
});

test('validateAllowlist rejects entries missing a reason or using an invalid kind', () => {
  const { errors } = validateAllowlist({
    exceptions: [
      { method: 'GET', path: '/health', kind: 'undocumented', reason: '   ' },
      { method: 'NOPE', path: 'bad', kind: 'other', reason: 'bad fields' },
    ],
  });

  assert.ok(errors.some((e) => e.includes('non-empty "reason" is required')));
  assert.ok(errors.some((e) => e.includes('invalid HTTP method')));
  assert.ok(errors.some((e) => e.includes('must start with "/"')));
  assert.ok(errors.some((e) => e.includes('must be "undocumented" or "unimplemented"')));
});

test('collectOpenApiRoutes prepends a server base path when present', () => {
  const specWithServerBase = `openapi: 3.0.3
info:
  title: Prefixed
  version: '1.0.0'
servers:
  - url: https://api.example.com/api/v1
paths:
  /items/{id}:
    get:
      responses:
        '200':
          description: ok
`;
  assert.deepEqual(collectOpenApiRoutes(specWithServerBase), [
    { method: 'GET', path: '/api/v1/items/{id}' },
  ]);
});

test('runCli exits 1 on drift in strict mode, exits 0 in --warn mode, and always exits 1 on invalid allowlist', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-routes-test-'));
  try {
    const specFile = path.join(tmpDir, 'openapi.yaml');
    const emptyAllowlistFile = path.join(tmpDir, 'empty-allowlist.json');
    const invalidAllowlistFile = path.join(tmpDir, 'invalid-allowlist.json');

    fs.writeFileSync(specFile, matchingSpec, 'utf8');
    fs.writeFileSync(emptyAllowlistFile, JSON.stringify({ exceptions: [] }), 'utf8');
    fs.writeFileSync(
      invalidAllowlistFile,
      JSON.stringify({
        exceptions: [{ method: 'GET', path: '/health', kind: 'undocumented', reason: '' }],
      }),
      'utf8'
    );

    const app = createFixtureApp();
    const logs = [];
    const errors = [];
    const deps = {
      app,
      log: (m) => logs.push(m),
      error: (m) => errors.push(m),
    };

    // Strict mode fails because GET /health is undocumented when allowlist is empty.
    assert.equal(runCli(['--spec', specFile, '--allowlist', emptyAllowlistFile], deps), 1);
    assert.ok(errors.some((line) => line.includes('GET /health')));

    // Warn mode reports the same drift and exits 0.
    logs.length = 0;
    errors.length = 0;
    assert.equal(
      runCli(['--spec', specFile, '--allowlist', emptyAllowlistFile, '--warn'], deps),
      0
    );
    assert.ok(logs.some((line) => line.includes('GET /health')));

    // Invalid allowlist still fails even in --warn mode.
    assert.equal(
      runCli(['--spec', specFile, '--allowlist', invalidAllowlistFile, '--warn'], deps),
      1
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('real Express app loads cleanly and passes in --warn mode with health probes allowlisted', () => {
  const app = loadExpressApp(REPO_ROOT);
  const routes = collectExpressRoutes(app);
  assert.ok(routes.length >= 80, `expected >= 80 registered routes, found ${routes.length}`);

  const logs = [];
  const errors = [];
  const code = runCli(['--warn'], {
    app,
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  });

  assert.equal(code, 0);
  assert.deepEqual(errors, []);
  // Health probes are allowlisted with reasons, so they must not appear in drift output.
  assert.ok(!logs.some((line) => line.includes('GET /health\n') || line.endsWith('GET /health')));
  assert.ok(!logs.some((line) => line.endsWith('GET /api/health')));
});
