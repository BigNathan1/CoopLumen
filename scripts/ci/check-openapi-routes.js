#!/usr/bin/env node
'use strict';

/**
 * Compares every route registered on the Express application (by importing the
 * app and walking its router stack) against the paths and methods documented in
 * docs/openapi.yaml.
 *
 * Fails when:
 *   - an Express route is missing from docs/openapi.yaml ("undocumented"),
 *   - a documented OpenAPI path + method has no matching Express route ("unimplemented"),
 *   - an allowlist entry is malformed, missing a reason, or stale.
 *
 * Pass `--warn` (or set `OPENAPI_ROUTES_MODE=warn`) to report route drift as
 * warnings (exit 0) while documentation backlog issues are still open; YAML
 * parse errors and malformed allowlist entries still exit 1.
 */

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_SPEC_PATH = path.join(REPO_ROOT, 'docs/openapi.yaml');
const DEFAULT_ALLOWLIST_PATH = path.join(__dirname, 'openapi-route-allowlist.json');

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE']);
const VALID_KINDS = new Set(['undocumented', 'unimplemented']);

function loadYaml() {
  return require(require.resolve('yaml', { paths: [process.cwd(), REPO_ROOT] }));
}

function normalizeRoutePath(rawPath) {
  const collapsed = ('/' + String(rawPath || '')).replace(/\/+/g, '/');
  const trimmed = collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
  // Convert Express `:param` (including optional custom regex `:param(...)`) to OpenAPI `{param}`.
  return trimmed.replace(/:([A-Za-z0-9_]+)(?:\([^)]*\))?/g, '{$1}');
}

/**
 * Reconstructs the mount prefix of an Express 4 router layer from its compiled
 * `path-to-regexp` expression and `layer.keys` descriptor array.
 */
function extractLayerMountPath(layer) {
  if (!layer || !layer.regexp || layer.regexp.fast_slash) return '';
  if (typeof layer.path === 'string' && layer.path.length > 0) return layer.path;
  if (layer.regexp.fast_star) return '/*';

  let source = layer.regexp.source;
  source = source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\/\?\$$/, '')
    .replace(/\$$/, '');

  const keys = Array.isArray(layer.keys) ? layer.keys : [];
  let keyIndex = 0;
  source = source.replace(/\(\?:(\\\/|\/)?\(\[\^\\?\/\]\+\?\)\)/g, (_m, slash) => {
    const key = keys[keyIndex++];
    return `${slash ? '/' : ''}:${key && key.name ? key.name : 'param'}`;
  });

  source = source.replace(/\\([/.+-])/g, '$1');
  return source === '/' ? '' : source;
}

function getRouterStack(appOrRouter) {
  if (!appOrRouter) return [];
  if (appOrRouter._router && Array.isArray(appOrRouter._router.stack)) {
    return appOrRouter._router.stack;
  }
  if (Array.isArray(appOrRouter.stack)) {
    return appOrRouter.stack;
  }
  return [];
}

/**
 * Walks an Express Application or Router stack recursively and returns sorted
 * unique `{ method, path }` descriptors in OpenAPI `{param}` notation.
 */
function collectExpressRoutes(appOrRouter) {
  const seen = new Map();

  function walk(stack, prefix) {
    for (const layer of stack) {
      if (!layer) continue;

      if (layer.route) {
        const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        const methods = Object.keys(layer.route.methods || {})
          .filter((m) => layer.route.methods[m])
          .map((m) => m.toUpperCase())
          .filter((m) => HTTP_METHODS.has(m));

        for (const routePath of routePaths) {
          const suffix = routePath === '/' ? '' : String(routePath);
          const fullPath = normalizeRoutePath(`${prefix}${suffix}` || '/');
          for (const method of methods) {
            const key = `${method} ${fullPath}`;
            if (!seen.has(key)) {
              seen.set(key, { method, path: fullPath });
            }
          }
        }
        continue;
      }

      const handle = layer.handle;
      if (handle && Array.isArray(handle.stack)) {
        const mountPrefix = extractLayerMountPath(layer);
        walk(handle.stack, `${prefix}${mountPrefix}`);
      }
    }
  }

  walk(getRouterStack(appOrRouter), '');

  return [...seen.values()].sort((a, b) =>
    a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)
  );
}

function extractServerBasePath(spec) {
  const firstUrl = spec && Array.isArray(spec.servers) && spec.servers[0] && spec.servers[0].url;
  if (typeof firstUrl !== 'string' || !firstUrl.trim()) return '';
  try {
    const parsed = new URL(firstUrl, 'http://localhost');
    return parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Extracts `{ method, path }` operations from an OpenAPI YAML string or parsed object.
 */
function collectOpenApiRoutes(specOrText, YAML = loadYaml()) {
  let spec = specOrText;
  if (typeof specOrText === 'string') {
    const doc = YAML.parseDocument(specOrText, { uniqueKeys: true });
    if (doc.errors.length > 0) {
      throw new Error(`Invalid OpenAPI YAML: ${doc.errors[0].message.split('\n')[0]}`);
    }
    spec = doc.toJS();
  }

  if (!spec || typeof spec !== 'object' || !spec.paths || typeof spec.paths !== 'object') {
    throw new Error('OpenAPI document is missing a valid paths object');
  }

  const basePath = extractServerBasePath(spec);
  const seen = new Map();

  for (const [rawPath, pathItem] of Object.entries(spec.paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    const prefix = basePath && !rawPath.startsWith(basePath) ? basePath : '';
    const normalizedPath = normalizeRoutePath(`${prefix}${rawPath}`);

    for (const key of Object.keys(pathItem)) {
      const method = key.toUpperCase();
      if (!HTTP_METHODS.has(method)) continue;
      const routeKey = `${method} ${normalizedPath}`;
      if (!seen.has(routeKey)) {
        seen.set(routeKey, { method, path: normalizedPath });
      }
    }
  }

  return [...seen.values()].sort((a, b) =>
    a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)
  );
}

function validateAllowlist(allowlist) {
  const errors = [];
  const entries = [];

  if (!allowlist || typeof allowlist !== 'object' || !Array.isArray(allowlist.exceptions)) {
    return {
      errors: ['Allowlist must be a JSON object with an "exceptions" array'],
      entries,
    };
  }

  const seenKeys = new Set();

  allowlist.exceptions.forEach((entry, index) => {
    const label = `exceptions[${index}]`;
    if (!entry || typeof entry !== 'object') {
      errors.push(`${label}: must be an object`);
      return;
    }

    const method = typeof entry.method === 'string' ? entry.method.trim().toUpperCase() : '';
    const rawPath = typeof entry.path === 'string' ? entry.path.trim() : '';
    const kind = typeof entry.kind === 'string' ? entry.kind.trim() : '';
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';

    if (!HTTP_METHODS.has(method)) {
      errors.push(`${label}: invalid HTTP method "${entry.method ?? ''}"`);
    }
    if (!rawPath.startsWith('/')) {
      errors.push(`${label}: path "${entry.path ?? ''}" must start with "/"`);
    }
    if (!VALID_KINDS.has(kind)) {
      errors.push(`${label}: kind "${entry.kind ?? ''}" must be "undocumented" or "unimplemented"`);
    }
    if (!reason) {
      errors.push(`${label}: non-empty "reason" is required for every allowlist exception`);
    }

    if (HTTP_METHODS.has(method) && rawPath.startsWith('/') && VALID_KINDS.has(kind) && reason) {
      const normalizedPath = normalizeRoutePath(rawPath);
      const dedupeKey = `${kind}:${method} ${normalizedPath}`;
      if (seenKeys.has(dedupeKey)) {
        errors.push(
          `${label}: duplicate allowlist entry for ${method} ${normalizedPath} (${kind})`
        );
        return;
      }
      seenKeys.add(dedupeKey);
      entries.push({ method, path: normalizedPath, kind, reason });
    }
  });

  return { errors, entries };
}

/**
 * Compares Express routes against OpenAPI routes with allowlist filtering.
 */
function compareOpenApiRoutes({ app, specText, allowlist = { exceptions: [] }, YAML }) {
  const { errors: allowlistErrors, entries } = validateAllowlist(allowlist);
  const expressRoutes = collectExpressRoutes(app);
  const openApiRoutes = collectOpenApiRoutes(specText, YAML);

  const expressMap = new Map(expressRoutes.map((r) => [`${r.method} ${r.path}`, r]));
  const openApiMap = new Map(openApiRoutes.map((r) => [`${r.method} ${r.path}`, r]));

  const allowUndocumented = new Map();
  const allowUnimplemented = new Map();
  for (const entry of entries) {
    const key = `${entry.method} ${entry.path}`;
    if (entry.kind === 'undocumented') allowUndocumented.set(key, entry);
    else allowUnimplemented.set(key, entry);
  }

  const undocumented = [];
  for (const [key, route] of expressMap) {
    if (!openApiMap.has(key) && !allowUndocumented.has(key)) {
      undocumented.push(route);
    }
  }

  const unimplemented = [];
  for (const [key, route] of openApiMap) {
    if (!expressMap.has(key) && !allowUnimplemented.has(key)) {
      unimplemented.push(route);
    }
  }

  const staleAllowlist = [];
  for (const [key, entry] of allowUndocumented) {
    if (!expressMap.has(key) || openApiMap.has(key)) {
      staleAllowlist.push(entry);
    }
  }
  for (const [key, entry] of allowUnimplemented) {
    if (!openApiMap.has(key) || expressMap.has(key)) {
      staleAllowlist.push(entry);
    }
  }

  return {
    expressCount: expressRoutes.length,
    openApiCount: openApiRoutes.length,
    undocumented,
    unimplemented,
    staleAllowlist,
    allowlistErrors,
  };
}

function loadExpressApp(repoRoot = REPO_ROOT) {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevRedisUrl = process.env.REDIS_URL;
  process.env.NODE_ENV = prevNodeEnv || 'test';
  delete process.env.REDIS_URL;

  try {
    const backendDir = path.join(repoRoot, 'backend');
    const tsNodePath = require.resolve('ts-node', { paths: [backendDir, repoRoot] });
    require(tsNodePath).register({
      project: path.join(backendDir, 'tsconfig.json'),
      transpileOnly: true,
    });
    const mod = require(path.join(backendDir, 'src/app'));
    return mod.default || mod;
  } finally {
    if (prevRedisUrl !== undefined) {
      process.env.REDIS_URL = prevRedisUrl;
    }
  }
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const options = {
    specPath: DEFAULT_SPEC_PATH,
    allowlistPath: DEFAULT_ALLOWLIST_PATH,
    warnOnly: process.env.OPENAPI_ROUTES_MODE === 'warn',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--warn') {
      options.warnOnly = true;
    } else if (arg === '--strict') {
      options.warnOnly = false;
    } else if (arg === '--spec' && argv[i + 1]) {
      options.specPath = path.resolve(argv[++i]);
    } else if (arg === '--allowlist' && argv[i + 1]) {
      options.allowlistPath = path.resolve(argv[++i]);
    }
  }

  return options;
}

function runCli(argv = process.argv.slice(2), deps = {}) {
  const options = parseCliArgs(argv);
  const log = deps.log || console.log;
  const error = deps.error || console.error;

  let specText;
  let allowlist;
  try {
    specText = fs.readFileSync(options.specPath, 'utf8');
    allowlist = JSON.parse(fs.readFileSync(options.allowlistPath, 'utf8'));
  } catch (err) {
    error(`Failed to read input files: ${err.message}`);
    return 1;
  }

  const app = deps.app || loadExpressApp();
  let result;
  try {
    result = compareOpenApiRoutes({ app, specText, allowlist });
  } catch (err) {
    error(err.message);
    return 1;
  }

  if (result.allowlistErrors.length > 0) {
    error('OpenAPI route allowlist has validation errors:');
    for (const msg of result.allowlistErrors) error(`  - ${msg}`);
    return 1;
  }

  const hasDrift =
    result.undocumented.length > 0 ||
    result.unimplemented.length > 0 ||
    result.staleAllowlist.length > 0;

  if (!hasDrift) {
    log(
      `OpenAPI route coverage OK (${result.expressCount} Express routes matched against ${result.openApiCount} documented operations)`
    );
    return 0;
  }

  const writer = options.warnOnly ? log : error;
  const modeLabel = options.warnOnly ? 'WARN' : 'FAIL';

  if (result.undocumented.length > 0) {
    writer(
      `[${modeLabel}] Undocumented Express routes missing from OpenAPI (${result.undocumented.length}):`
    );
    for (const r of result.undocumented) {
      writer(`  - ${r.method} ${r.path}`);
      if (options.warnOnly && process.env.GITHUB_ACTIONS === 'true') {
        log(`::warning file=docs/openapi.yaml::Undocumented Express route: ${r.method} ${r.path}`);
      }
    }
  }

  if (result.unimplemented.length > 0) {
    writer(
      `[${modeLabel}] Documented OpenAPI operations with no matching Express route (${result.unimplemented.length}):`
    );
    for (const r of result.unimplemented) {
      writer(`  - ${r.method} ${r.path}`);
      if (options.warnOnly && process.env.GITHUB_ACTIONS === 'true') {
        log(
          `::warning file=docs/openapi.yaml::Documented path has no Express route: ${r.method} ${r.path}`
        );
      }
    }
  }

  if (result.staleAllowlist.length > 0) {
    writer(
      `[${modeLabel}] Stale allowlist entries that no longer match a discrepancy (${result.staleAllowlist.length}):`
    );
    for (const entry of result.staleAllowlist) {
      writer(`  - ${entry.method} ${entry.path} (${entry.kind})`);
    }
  }

  return options.warnOnly ? 0 : 1;
}

if (require.main === module) {
  process.exit(runCli());
}

module.exports = {
  collectExpressRoutes,
  collectOpenApiRoutes,
  validateAllowlist,
  compareOpenApiRoutes,
  loadExpressApp,
  parseCliArgs,
  runCli,
};
