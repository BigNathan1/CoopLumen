import { logger } from '../utils/logger';

/** Default TTL for cached stellar.toml discovery results (5 minutes). */
export const DEFAULT_KYC_DISCOVERY_TTL_MS = 5 * 60 * 1000;

/** Default HTTP timeout for fetching stellar.toml (5 seconds). */
export const DEFAULT_KYC_DISCOVERY_TIMEOUT_MS = 5_000;

/** Default maximum stellar.toml payload size (100 KB, matching SEP-1). */
export const DEFAULT_KYC_DISCOVERY_MAX_BYTES = 100 * 1024;

export type KycDiscoveryErrorCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_DOMAIN'
  | 'INSECURE_URL'
  | 'TIMEOUT'
  | 'OVERSIZE'
  | 'FETCH_FAILED'
  | 'INVALID_TOML'
  | 'MISSING_KEY';

export class KycDiscoveryError extends Error {
  constructor(
    message: string,
    public readonly code: KycDiscoveryErrorCode,
    public readonly status: number = 502
  ) {
    super(message);
    this.name = 'KycDiscoveryError';
  }
}

export interface KycProviderConfig {
  anchorDomain: string;
  kycServer: string;
  kycServerSource: 'KYC_SERVER' | 'TRANSFER_SERVER';
  webAuthEndpoint: string;
  signingKey?: string;
  discoveredAt: string;
}

export interface DiscoverKycOptions {
  ttlMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface CacheEntry {
  config: KycProviderConfig;
  expiresAt: number;
}

const discoveryCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<KycProviderConfig>>();

/** Clears all cached KYC discovery entries. Primarily used in tests. */
export function clearKycDiscoveryCache(): void {
  discoveryCache.clear();
  inflightRequests.clear();
}

/**
 * Validates and normalizes an anchor home domain (e.g. `anchor.example.com`).
 * Rejects non-HTTPS schemes, paths, credentials, and malformed hostnames.
 */
export function normalizeAnchorDomain(rawDomain: string): string {
  const trimmed = rawDomain.trim();
  if (!trimmed) {
    throw new KycDiscoveryError('Anchor home domain must not be empty', 'INVALID_DOMAIN', 502);
  }

  if (/^http:\/\//i.test(trimmed)) {
    throw new KycDiscoveryError('Anchor home domain must use HTTPS', 'INSECURE_URL', 502);
  }

  if (trimmed.includes('://')) {
    throw new KycDiscoveryError(
      'Anchor home domain must be a hostname without a URL scheme',
      'INVALID_DOMAIN',
      502
    );
  }

  if (/[\s/?#@\\]/.test(trimmed)) {
    throw new KycDiscoveryError(`Invalid anchor home domain: "${trimmed}"`, 'INVALID_DOMAIN', 502);
  }

  let parsed: URL;
  try {
    parsed = new URL(`https://${trimmed}/.well-known/stellar.toml`);
  } catch {
    throw new KycDiscoveryError(`Invalid anchor home domain: "${trimmed}"`, 'INVALID_DOMAIN', 502);
  }

  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/.well-known/stellar.toml'
  ) {
    throw new KycDiscoveryError(`Invalid anchor home domain: "${trimmed}"`, 'INVALID_DOMAIN', 502);
  }

  return parsed.host.toLowerCase();
}

/**
 * Validates that a discovered endpoint URL is a well-formed HTTPS URL without
 * embedded credentials, and strips trailing slashes for consistent path joining.
 */
export function validateHttpsUrl(rawUrl: string, fieldName: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new KycDiscoveryError(`stellar.toml ${fieldName} must not be empty`, 'MISSING_KEY', 502);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new KycDiscoveryError(
      `stellar.toml ${fieldName} is not a valid URL`,
      'INVALID_TOML',
      502
    );
  }

  if (parsed.protocol !== 'https:') {
    throw new KycDiscoveryError(`stellar.toml ${fieldName} must use HTTPS`, 'INSECURE_URL', 502);
  }

  if (parsed.username || parsed.password) {
    throw new KycDiscoveryError(
      `stellar.toml ${fieldName} must not contain credentials`,
      'INVALID_TOML',
      502
    );
  }

  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Parses root-level key-value pairs from a SEP-1 stellar.toml document.
 * Stops at the first `[table]` or `[[array_of_tables]]` header since all SEP-1
 * service URLs (`KYC_SERVER`, `TRANSFER_SERVER`, `WEB_AUTH_ENDPOINT`, `SIGNING_KEY`)
 * are defined at the document root.
 */
export function parseStellarTomlRoot(input: string): Record<string, string | null> {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const result: Record<string, string | null> = {};
  const len = text.length;
  let i = 0;

  const skipHorizontalWhitespace = (): void => {
    while (i < len && (text[i] === ' ' || text[i] === '\t')) {
      i += 1;
    }
  };

  const skipComment = (): void => {
    if (i < len && text[i] === '#') {
      while (i < len && text[i] !== '\n') {
        i += 1;
      }
    }
  };

  const skipWhitespaceAndComments = (): void => {
    while (i < len) {
      const ch = text[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i += 1;
      } else if (ch === '#') {
        skipComment();
      } else {
        break;
      }
    }
  };

  const parseBasicString = (multiline: boolean): string => {
    let out = '';
    if (multiline) {
      // Skip opening """
      i += 3;
      // TOML trims an immediate newline after the opening delimiter
      if (text[i] === '\r' && text[i + 1] === '\n') {
        i += 2;
      } else if (text[i] === '\n') {
        i += 1;
      }
    } else {
      i += 1; // opening "
    }

    while (i < len) {
      if (multiline && text.startsWith('"""', i)) {
        i += 3;
        return out;
      }
      const ch = text[i];
      if (!multiline && (ch === '\n' || ch === '\r')) {
        throw new KycDiscoveryError(
          'Failed to parse stellar.toml: unterminated basic string',
          'INVALID_TOML',
          502
        );
      }
      if (!multiline && ch === '"') {
        i += 1;
        return out;
      }
      if (ch === '\\') {
        i += 1;
        if (i >= len) {
          throw new KycDiscoveryError(
            'Failed to parse stellar.toml: trailing backslash in string',
            'INVALID_TOML',
            502
          );
        }
        const esc = text[i];
        i += 1;
        switch (esc) {
          case '"':
            out += '"';
            break;
          case '\\':
            out += '\\';
            break;
          case 'n':
            out += '\n';
            break;
          case 'r':
            out += '\r';
            break;
          case 't':
            out += '\t';
            break;
          case 'b':
            out += '\b';
            break;
          case 'f':
            out += '\f';
            break;
          case 'u': {
            const hex = text.slice(i, i + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              throw new KycDiscoveryError(
                'Failed to parse stellar.toml: invalid unicode escape',
                'INVALID_TOML',
                502
              );
            }
            out += String.fromCodePoint(parseInt(hex, 16));
            i += 4;
            break;
          }
          case 'U': {
            const hex = text.slice(i, i + 8);
            if (!/^[0-9a-fA-F]{8}$/.test(hex)) {
              throw new KycDiscoveryError(
                'Failed to parse stellar.toml: invalid unicode escape',
                'INVALID_TOML',
                502
              );
            }
            out += String.fromCodePoint(parseInt(hex, 16));
            i += 8;
            break;
          }
          default:
            if (multiline && (esc === '\n' || esc === '\r' || esc === ' ' || esc === '\t')) {
              while (
                i < len &&
                (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')
              ) {
                i += 1;
              }
            } else {
              throw new KycDiscoveryError(
                `Failed to parse stellar.toml: unsupported escape sequence \\${esc}`,
                'INVALID_TOML',
                502
              );
            }
        }
      } else {
        out += ch;
        i += 1;
      }
    }

    throw new KycDiscoveryError(
      'Failed to parse stellar.toml: unterminated string',
      'INVALID_TOML',
      502
    );
  };

  const parseLiteralString = (multiline: boolean): string => {
    const start = multiline ? i + 3 : i + 1;
    i = start;
    if (multiline) {
      if (text[i] === '\r' && text[i + 1] === '\n') {
        i += 2;
      } else if (text[i] === '\n') {
        i += 1;
      }
      const endIdx = text.indexOf("'''", i);
      if (endIdx === -1) {
        throw new KycDiscoveryError(
          'Failed to parse stellar.toml: unterminated multiline literal string',
          'INVALID_TOML',
          502
        );
      }
      const value = text.slice(i, endIdx);
      i = endIdx + 3;
      return value;
    }

    let out = '';
    while (i < len) {
      const ch = text[i];
      if (ch === '\n' || ch === '\r') {
        throw new KycDiscoveryError(
          'Failed to parse stellar.toml: unterminated literal string',
          'INVALID_TOML',
          502
        );
      }
      if (ch === "'") {
        i += 1;
        return out;
      }
      out += ch;
      i += 1;
    }

    throw new KycDiscoveryError(
      'Failed to parse stellar.toml: unterminated literal string',
      'INVALID_TOML',
      502
    );
  };

  const skipBracketed = (openChar: string, closeChar: string): void => {
    let depth = 0;
    while (i < len) {
      const ch = text[i];
      if (ch === '"') {
        parseBasicString(text.startsWith('"""', i));
        continue;
      }
      if (ch === "'") {
        parseLiteralString(text.startsWith("'''", i));
        continue;
      }
      if (ch === '#') {
        skipComment();
        continue;
      }
      if (ch === openChar) {
        depth += 1;
      } else if (ch === closeChar) {
        depth -= 1;
        if (depth === 0) {
          i += 1;
          return;
        }
      }
      i += 1;
    }

    throw new KycDiscoveryError(
      `Failed to parse stellar.toml: unterminated ${openChar}...${closeChar} block`,
      'INVALID_TOML',
      502
    );
  };

  const parseKey = (): string => {
    if (text[i] === '"') {
      return parseBasicString(false);
    }
    if (text[i] === "'") {
      return parseLiteralString(false);
    }
    const start = i;
    while (i < len && /[A-Za-z0-9_-]/.test(text[i])) {
      i += 1;
    }
    if (i === start) {
      throw new KycDiscoveryError(
        'Failed to parse stellar.toml: expected key name',
        'INVALID_TOML',
        502
      );
    }
    return text.slice(start, i);
  };

  while (i < len) {
    skipWhitespaceAndComments();
    if (i >= len) break;

    // Stop at the first table or array-of-tables header; root-level keys are done.
    if (text[i] === '[') {
      break;
    }

    const key = parseKey();
    skipHorizontalWhitespace();

    if (i >= len || text[i] !== '=') {
      throw new KycDiscoveryError(
        `Failed to parse stellar.toml: expected "=" after key "${key}"`,
        'INVALID_TOML',
        502
      );
    }
    i += 1; // skip '='
    skipHorizontalWhitespace();

    if (i >= len || text[i] === '\n' || text[i] === '\r' || text[i] === '#') {
      throw new KycDiscoveryError(
        `Failed to parse stellar.toml: missing value for key "${key}"`,
        'INVALID_TOML',
        502
      );
    }

    let value: string | null = null;
    if (text.startsWith('"""', i)) {
      value = parseBasicString(true);
    } else if (text[i] === '"') {
      value = parseBasicString(false);
    } else if (text.startsWith("'''", i)) {
      value = parseLiteralString(true);
    } else if (text[i] === "'") {
      value = parseLiteralString(false);
    } else if (text[i] === '[') {
      skipBracketed('[', ']');
    } else if (text[i] === '{') {
      skipBracketed('{', '}');
    } else {
      // Unquoted scalar (boolean, number, date) — not a string value.
      while (i < len && text[i] !== '\n' && text[i] !== '\r' && text[i] !== '#') {
        i += 1;
      }
    }

    skipHorizontalWhitespace();
    skipComment();

    if (i < len && text[i] !== '\n' && text[i] !== '\r') {
      throw new KycDiscoveryError(
        `Failed to parse stellar.toml: unexpected trailing content after "${key}"`,
        'INVALID_TOML',
        502
      );
    }

    result[key] = value;
  }

  return result;
}

async function cancelBodySafely(response: Response): Promise<void> {
  try {
    if (response.body && typeof response.body.cancel === 'function') {
      await response.body.cancel();
    }
  } catch {
    // Ignore cleanup errors when aborting or rejecting a response.
  }
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  domain: string,
  timeoutMs: number
): Promise<string> {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await cancelBodySafely(response);
      throw new KycDiscoveryError(
        `stellar.toml from ${domain} exceeds maximum size of ${maxBytes} bytes`,
        'OVERSIZE',
        502
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      for (let result = await reader.read(); !result.done; result = await reader.read()) {
        const value = result.value;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new KycDiscoveryError(
              `stellar.toml from ${domain} exceeds maximum size of ${maxBytes} bytes`,
              'OVERSIZE',
              502
            );
          }
          chunks.push(value);
        }
      }
    } catch (error) {
      if (error instanceof KycDiscoveryError) {
        throw error;
      }
      if (signal.aborted || isAbortError(error)) {
        throw new KycDiscoveryError(
          `Timed out fetching stellar.toml from ${domain} after ${timeoutMs}ms`,
          'TIMEOUT',
          504
        );
      }
      throw new KycDiscoveryError(
        `Failed to read stellar.toml from ${domain}: ${error instanceof Error ? error.message : String(error)}`,
        'FETCH_FAILED',
        502
      );
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8').decode(merged);
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (signal.aborted || isAbortError(error)) {
      throw new KycDiscoveryError(
        `Timed out fetching stellar.toml from ${domain} after ${timeoutMs}ms`,
        'TIMEOUT',
        504
      );
    }
    throw new KycDiscoveryError(
      `Failed to read stellar.toml from ${domain}: ${error instanceof Error ? error.message : String(error)}`,
      'FETCH_FAILED',
      502
    );
  }

  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new KycDiscoveryError(
      `stellar.toml from ${domain} exceeds maximum size of ${maxBytes} bytes`,
      'OVERSIZE',
      502
    );
  }

  return text;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

async function fetchAndParseProvider(
  normalizedDomain: string,
  timeoutMs: number,
  maxBytes: number,
  fetchImpl: typeof fetch,
  now: () => number
): Promise<KycProviderConfig> {
  const tomlUrl = `https://${normalizedDomain}/.well-known/stellar.toml`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    try {
      response = await fetchImpl(tomlUrl, {
        method: 'GET',
        headers: {
          Accept: 'text/plain, application/toml;q=0.9, */*;q=0.1',
        },
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        throw new KycDiscoveryError(
          `Timed out fetching stellar.toml from ${normalizedDomain} after ${timeoutMs}ms`,
          'TIMEOUT',
          504
        );
      }
      throw new KycDiscoveryError(
        `Failed to fetch stellar.toml from ${normalizedDomain}: ${error instanceof Error ? error.message : String(error)}`,
        'FETCH_FAILED',
        502
      );
    }

    if (response.url && !/^https:\/\//i.test(response.url)) {
      await cancelBodySafely(response);
      throw new KycDiscoveryError(
        `stellar.toml from ${normalizedDomain} redirected to a non-HTTPS URL`,
        'INSECURE_URL',
        502
      );
    }

    if (!response.ok) {
      await cancelBodySafely(response);
      throw new KycDiscoveryError(
        `Failed to fetch stellar.toml from ${normalizedDomain}: HTTP ${response.status}`,
        'FETCH_FAILED',
        502
      );
    }

    const body = await readBodyWithLimit(
      response,
      maxBytes,
      controller.signal,
      normalizedDomain,
      timeoutMs
    );

    const parsed = parseStellarTomlRoot(body);

    const rawKycServer = parsed.KYC_SERVER;
    const rawTransferServer = parsed.TRANSFER_SERVER;
    const rawWebAuthEndpoint = parsed.WEB_AUTH_ENDPOINT;
    const rawSigningKey = parsed.SIGNING_KEY;

    let kycServerSource: 'KYC_SERVER' | 'TRANSFER_SERVER';
    let rawSelectedKycServer: string;

    if (typeof rawKycServer === 'string' && rawKycServer.trim().length > 0) {
      kycServerSource = 'KYC_SERVER';
      rawSelectedKycServer = rawKycServer;
    } else if (typeof rawTransferServer === 'string' && rawTransferServer.trim().length > 0) {
      kycServerSource = 'TRANSFER_SERVER';
      rawSelectedKycServer = rawTransferServer;
    } else {
      throw new KycDiscoveryError(
        `stellar.toml for ${normalizedDomain} is missing KYC_SERVER (and fallback TRANSFER_SERVER)`,
        'MISSING_KEY',
        502
      );
    }

    if (typeof rawWebAuthEndpoint !== 'string' || rawWebAuthEndpoint.trim().length === 0) {
      throw new KycDiscoveryError(
        `stellar.toml for ${normalizedDomain} is missing WEB_AUTH_ENDPOINT`,
        'MISSING_KEY',
        502
      );
    }

    const kycServer = validateHttpsUrl(rawSelectedKycServer, kycServerSource);
    const webAuthEndpoint = validateHttpsUrl(rawWebAuthEndpoint, 'WEB_AUTH_ENDPOINT');

    const config: KycProviderConfig = {
      anchorDomain: normalizedDomain,
      kycServer,
      kycServerSource,
      webAuthEndpoint,
      discoveredAt: new Date(now()).toISOString(),
    };

    if (typeof rawSigningKey === 'string' && rawSigningKey.trim().length > 0) {
      config.signingKey = rawSigningKey.trim();
    }

    return config;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers the SEP-12 KYC server and SEP-10/SEP-45 web auth endpoint from an
 * anchor's `https://<domain>/.well-known/stellar.toml`, with TTL caching,
 * HTTPS enforcement, payload size limits, and request timeouts.
 */
export async function discoverKycProvider(
  anchorDomain: string,
  options: DiscoverKycOptions = {}
): Promise<KycProviderConfig> {
  const normalizedDomain = normalizeAnchorDomain(anchorDomain);
  const ttlMs = options.ttlMs ?? DEFAULT_KYC_DISCOVERY_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_KYC_DISCOVERY_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_KYC_DISCOVERY_MAX_BYTES;
  const fetchImpl = options.fetchImpl ?? global.fetch;
  const now = options.now ?? Date.now;

  if (!options.forceRefresh) {
    const cached = discoveryCache.get(normalizedDomain);
    if (cached && now() < cached.expiresAt) {
      return cached.config;
    }
    if (cached) {
      discoveryCache.delete(normalizedDomain);
    }
  }

  const useInflight = !options.forceRefresh && !options.fetchImpl;
  if (useInflight) {
    const existing = inflightRequests.get(normalizedDomain);
    if (existing) {
      return existing;
    }
  }

  const requestPromise = fetchAndParseProvider(
    normalizedDomain,
    timeoutMs,
    maxBytes,
    fetchImpl,
    now
  ).then((config) => {
    if (ttlMs > 0) {
      discoveryCache.set(normalizedDomain, {
        config,
        expiresAt: now() + ttlMs,
      });
    }
    return config;
  });

  if (useInflight) {
    inflightRequests.set(normalizedDomain, requestPromise);
  }

  try {
    return await requestPromise;
  } finally {
    if (useInflight) {
      inflightRequests.delete(normalizedDomain);
    }
  }
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    logger.warn(`Ignoring invalid ${name} value; using default`, {
      envVar: name,
      defaultValue: fallback,
    });
    return fallback;
  }
  return parsed;
}

/**
 * Discovers the KYC provider configured via `KYC_ANCHOR_DOMAIN`.
 * Throws `KycDiscoveryError` with code `NOT_CONFIGURED` (503) when unset.
 */
export async function getConfiguredKycProvider(
  options: Omit<DiscoverKycOptions, 'ttlMs' | 'timeoutMs' | 'maxBytes'> = {}
): Promise<KycProviderConfig> {
  const domain = process.env.KYC_ANCHOR_DOMAIN?.trim();
  if (!domain) {
    throw new KycDiscoveryError(
      'KYC anchor domain is not configured (set KYC_ANCHOR_DOMAIN)',
      'NOT_CONFIGURED',
      503
    );
  }

  return discoverKycProvider(domain, {
    ...options,
    ttlMs: parsePositiveIntEnv('KYC_DISCOVERY_TTL_MS', DEFAULT_KYC_DISCOVERY_TTL_MS),
    timeoutMs: parsePositiveIntEnv('KYC_DISCOVERY_TIMEOUT_MS', DEFAULT_KYC_DISCOVERY_TIMEOUT_MS),
    maxBytes: parsePositiveIntEnv('KYC_DISCOVERY_MAX_BYTES', DEFAULT_KYC_DISCOVERY_MAX_BYTES),
  });
}

/**
 * Attempts SEP-1 discovery at server startup when `KYC_ANCHOR_DOMAIN` is set.
 * Logs a clear error and returns `null` if discovery fails, without crashing the API.
 */
export async function warmKycDiscovery(): Promise<KycProviderConfig | null> {
  const domain = process.env.KYC_ANCHOR_DOMAIN?.trim();
  if (!domain) {
    return null;
  }

  try {
    const config = await getConfiguredKycProvider();
    logger.info('SEP-1 KYC provider discovered', {
      anchorDomain: config.anchorDomain,
      kycServer: config.kycServer,
      kycServerSource: config.kycServerSource,
      webAuthEndpoint: config.webAuthEndpoint,
    });
    return config;
  } catch (error) {
    logger.error('SEP-1 KYC provider discovery failed at startup; API continuing', {
      anchorDomain: domain,
      code: error instanceof KycDiscoveryError ? error.code : 'UNKNOWN',
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
