/**
 * Typed fetch wrapper for the CoopLumen backend API.
 *
 * Every backend route replies with the same envelope:
 *
 * ```json
 * { "data": <payload>, "error": <string | { code, message } | null>, "meta": { ... } }
 * ```
 *
 * This module centralises the three things every caller would otherwise repeat:
 *
 * - **Base URL** - resolved once from `NEXT_PUBLIC_API_URL` (defaults to
 *   `http://localhost:4000`) so callers pass paths such as `/api/v1/communities`.
 * - **Auth header injection** - a pluggable token provider means components and
 *   hooks never touch storage or wallet state to build an `Authorization` header.
 * - **Error handling** - non-2xx responses, malformed bodies, network failures
 *   and timeouts all surface as a single {@link ApiError} with a stable `code`,
 *   so UI code has exactly one error shape to render.
 */

/** Default backend origin used when `NEXT_PUBLIC_API_URL` is not configured. */
export const DEFAULT_BASE_URL = 'http://localhost:4000';

/** Default per-request timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 15_000;

/** Field-level validation failure, as returned in `meta.errors` by the backend. */
export interface ApiFieldError {
  path: string;
  message: string;
}

/** The envelope every CoopLumen API route responds with. */
export interface ApiEnvelope<T> {
  data: T;
  error?: string | { code?: string; message?: string } | null;
  meta?: Record<string, unknown>;
}

/** Stable error codes produced by this client for failures without an HTTP status. */
export const ApiErrorCode = {
  NETWORK: 'NETWORK_ERROR',
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  MALFORMED_RESPONSE: 'MALFORMED_RESPONSE',
  HTTP_ERROR: 'HTTP_ERROR',
} as const;

interface ApiErrorOptions {
  status?: number;
  code?: string;
  details?: ApiFieldError[];
  meta?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * The single error type thrown by every request helper in this module.
 *
 * `status` is the HTTP status code, or `0` when the request never produced a
 * response (network failure, timeout, caller abort).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ApiFieldError[];
  readonly meta?: Record<string, unknown>;
  readonly cause?: unknown;

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? ApiErrorCode.HTTP_ERROR;
    this.details = options.details ?? [];
    this.meta = options.meta;
    this.cause = options.cause;
    // Keeps `instanceof ApiError` working when compiled down to ES5 classes.
    Object.setPrototypeOf(this, ApiError.prototype);
  }

  /** True when the failure is a 4xx the caller could fix by changing its input. */
  get isClientError(): boolean {
    return this.status >= 400 && this.status < 500;
  }

  /** True when the server failed or was unreachable, so a retry may succeed. */
  get isServerError(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

/** Narrows an unknown caught value to {@link ApiError}. */
export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/** Supplies the bearer token for outgoing requests. May be async. */
export type AuthTokenProvider = () =>
  | string
  | null
  | undefined
  | Promise<string | null | undefined>;

/** Callback invoked when an API request returns HTTP 401 Unauthorized. */
export type UnauthorizedHandler = () => void;

interface ApiConfig {
  baseUrl?: string;
  timeoutMs?: number;
  getAuthToken?: AuthTokenProvider;
  onUnauthorized?: UnauthorizedHandler;
}

const config: ApiConfig = {};

/**
 * Overrides client defaults. Call once during app bootstrap; every field is
 * optional and only the provided fields are replaced.
 */
export function configureApi(next: ApiConfig): void {
  Object.assign(config, next);
}

/** Resets every override applied by {@link configureApi}. Intended for tests. */
export function resetApiConfig(): void {
  delete config.baseUrl;
  delete config.timeoutMs;
  delete config.getAuthToken;
  delete config.onUnauthorized;
  csrfToken = null;
}

/**
 * Registers the source of the `Authorization` bearer token. Pass a function so
 * the token is read at request time rather than captured once at startup.
 */
export function setAuthTokenProvider(provider: AuthTokenProvider | null): void {
  config.getAuthToken = provider ?? undefined;
}

/** Convenience wrapper over {@link setAuthTokenProvider} for a static token. */
export function setAuthToken(token: string | null): void {
  setAuthTokenProvider(token === null ? null : () => token);
}

/**
 * Registers a global callback invoked when any API request receives an HTTP 401
 * Unauthorized response. Used by AuthProvider to trigger the re-authentication modal.
 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  config.onUnauthorized = handler ?? undefined;
}

/** Name of the httpOnly cookie carrying the authenticated session token. */
export const AUTH_COOKIE_NAME = 'cooplumen_session';

/** Cookie the backend sets for the double-submit CSRF check. */
export const CSRF_COOKIE_NAME = 'cooplumen_csrf';

/** Header the backend compares against {@link CSRF_COOKIE_NAME}. */
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The CSRF token issued with the current session, held in memory. */
let csrfToken: string | null = null;

/**
 * Stores the CSRF token `POST /api/v1/auth/verify` returns alongside the
 * session. Once the session cookie is set, the backend rejects every
 * state-changing request that does not echo this token in
 * {@link CSRF_HEADER_NAME}. Keeping it in memory covers deployments where the
 * API's cookie is not readable from the app's origin.
 */
export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

/**
 * Extracts a cookie value by name from a cookie string or the browser's `document.cookie`.
 */
export function readCookie(name: string, cookieString?: string | null): string | null {
  const source =
    cookieString !== undefined
      ? cookieString
      : typeof document !== 'undefined'
        ? document.cookie
        : null;

  if (!source) return null;

  for (const part of source.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(value) || null;
    } catch {
      return value || null;
    }
  }
  return null;
}

/** The origin every relative path is resolved against. */
export function getBaseUrl(): string {
  const raw = config.baseUrl ?? process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_BASE_URL;
  return raw.replace(/\/+$/, '');
}

/** Values accepted as query-string parameters. Nullish entries are dropped. */
export type QueryValue = string | number | boolean | null | undefined | Array<string | number>;

export interface RequestOptions extends Omit<RequestInit, 'body' | 'method'> {
  /** Query parameters appended to the path. Nullish values are omitted. */
  query?: Record<string, QueryValue>;
  /** Request payload. Plain objects are JSON-encoded automatically. */
  body?: unknown;
  /** Abort the request after this many milliseconds. `0` disables the timeout. */
  timeoutMs?: number;
  /** Set to `false` to send the request without an `Authorization` header. */
  auth?: boolean;
  /**
   * Replay-protection key for money-moving writes (#1086). Generate one with
   * {@link createIdempotencyKey} when the user action starts and send the same
   * value on every retry of that action; the backend then replays the first
   * response instead of repeating the funding, repayment or transfer.
   */
  idempotencyKey?: string;
}

/** Header the backend reads for replay protection on money-moving writes. */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/**
 * Generates a fresh `Idempotency-Key` for one user action (#1086).
 *
 * Call it when the action begins and keep the value for every retry of that
 * same action, so a network failure cannot fund, repay or transfer twice.
 * Drop it once the action succeeds so the next action gets a new key.
 */
export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Older browsers and non-secure contexts have no randomUUID.
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random()
    .toString(36)
    .slice(2, 12)}`;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const isAbsolute = /^https?:\/\//i.test(path);
  const base = isAbsolute ? path : `${getBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;

  if (!query) return base;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((entry) => params.append(key, String(entry)));
    } else {
      params.append(key, String(value));
    }
  }

  const search = params.toString();
  if (!search) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${search}`;
}

/** True for payloads that should be JSON-encoded rather than passed through. */
function isJsonSerialisable(body: unknown): boolean {
  if (body === null || body === undefined) return false;
  if (typeof body === 'string') return false;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return false;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return false;
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return false;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return false;
  return true;
}

async function buildHeaders(
  init: HeadersInit | undefined,
  jsonBody: boolean,
  auth: boolean,
  method: HttpMethod
): Promise<Headers> {
  const headers = new Headers(init);
  headers.set('Accept', 'application/json');
  if (jsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (!SAFE_METHODS.has(method.toUpperCase()) && !headers.has(CSRF_HEADER_NAME)) {
    const token = csrfToken ?? readCookie(CSRF_COOKIE_NAME);
    if (token) {
      headers.set(CSRF_HEADER_NAME, token);
    }
  }

  if (auth && !headers.has('Authorization')) {
    let token: string | null | undefined = null;
    if (config.getAuthToken) {
      token = await config.getAuthToken();
    }
    // Fall back to the session token in the cookie when one is readable.
    if (!token) {
      token = readCookie(AUTH_COOKIE_NAME);
    }
    if (token) {
      // A caller-supplied scheme ("Bearer x", "Basic y") is passed through as-is.
      headers.set('Authorization', /^\S+\s/.test(token) ? token : `Bearer ${token}`);
    }
  }

  return headers;
}

/** Extracts `meta.errors` when the backend reports field-level validation issues. */
function readFieldErrors(meta: unknown): ApiFieldError[] {
  if (typeof meta !== 'object' || meta === null) return [];
  const errors = (meta as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) return [];

  return errors.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const candidate = entry as Partial<ApiFieldError>;
    if (typeof candidate.message !== 'string') return [];
    return [{ path: String(candidate.path ?? ''), message: candidate.message }];
  });
}

function readErrorMessage(error: ApiEnvelope<unknown>['error'], fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'object' && error !== null && typeof error.message === 'string') {
    return error.message;
  }
  return fallback;
}

function readErrorCode(error: ApiEnvelope<unknown>['error'], status: number): string {
  if (typeof error === 'object' && error !== null && typeof error.code === 'string') {
    return error.code;
  }
  return `HTTP_${status}`;
}

function statusFallbackMessage(response: Response): string {
  const suffix = response.statusText ? ` ${response.statusText}` : '';
  return `Request failed with status ${response.status}${suffix}`;
}

/** Reads and parses the response body, tolerating empty and 204/205 responses. */
async function readEnvelope(response: Response): Promise<ApiEnvelope<unknown> | null> {
  if (response.status === 204 || response.status === 205) return null;

  const text = await response.text();
  if (!text.trim()) return null;

  try {
    return JSON.parse(text) as ApiEnvelope<unknown>;
  } catch {
    throw new ApiError(
      response.ok
        ? 'The server returned a response that was not valid JSON.'
        : statusFallbackMessage(response),
      { status: response.status, code: ApiErrorCode.MALFORMED_RESPONSE }
    );
  }
}

/**
 * Performs a request and returns the full response envelope, so callers that
 * need pagination `meta` do not have to make a second request.
 *
 * @throws {ApiError} for non-2xx responses, malformed bodies, network failures,
 *   caller aborts and timeouts.
 */
export async function requestRaw<T>(
  method: HttpMethod,
  path: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<T>> {
  const { query, body, timeoutMs, auth = true, headers: headerInit, signal, idempotencyKey, ...rest } =
    options;

  const jsonBody = isJsonSerialisable(body);
  const headers = await buildHeaders(headerInit, jsonBody, auth, method);
  if (idempotencyKey) {
    headers.set(IDEMPOTENCY_KEY_HEADER, idempotencyKey);
  }
  const timeout = timeoutMs ?? config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  if (signal) {
    if (signal.aborted) {
      throw new ApiError('The request was cancelled.', { code: ApiErrorCode.ABORTED });
    }
    signal.addEventListener('abort', abortFromCaller, { once: true });
  }

  if (timeout > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      credentials: rest.credentials ?? 'include',
      ...rest,
      method,
      headers,
      body: jsonBody ? JSON.stringify(body) : (body as BodyInit | null | undefined),
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(`The request timed out after ${timeout}ms.`, {
        code: ApiErrorCode.TIMEOUT,
        cause: err,
      });
    }
    if (controller.signal.aborted) {
      throw new ApiError('The request was cancelled.', { code: ApiErrorCode.ABORTED, cause: err });
    }
    throw new ApiError('Unable to reach the CoopLumen API. Check your connection and try again.', {
      code: ApiErrorCode.NETWORK,
      cause: err,
    });
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromCaller);
  }

  const envelope = await readEnvelope(response);

  if (!response.ok) {
    if (response.status === 401) {
      try {
        config.onUnauthorized?.();
      } catch {
        // Prevent subscriber callback errors from suppressing the ApiError
      }
    }
    throw new ApiError(readErrorMessage(envelope?.error, statusFallbackMessage(response)), {
      status: response.status,
      code: readErrorCode(envelope?.error, response.status),
      details: readFieldErrors(envelope?.meta),
      meta: envelope?.meta,
    });
  }

  return (envelope ?? { data: undefined as T }) as ApiEnvelope<T>;
}

/** Performs a request and unwraps `data` from the response envelope. */
export async function request<T>(
  method: HttpMethod,
  path: string,
  options?: RequestOptions
): Promise<T> {
  const envelope = await requestRaw<T>(method, path, options);
  return envelope.data;
}

/** Typed helpers for the verbs the backend exposes. */
export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>('POST', path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>('PUT', path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>('PATCH', path, { ...options, body }),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
  raw: requestRaw,
  request,
};

/** Verification state of an account's World ID proof. */
export type WorldIdVerificationStatus = 'unverified' | 'pending' | 'verified' | 'failed';

/** World ID proof payload produced by IDKit and submitted to the backend. */
export interface WorldIdProofPayload {
  /** Merkle root of the World ID identity set the proof was generated against. */
  merkle_root: string;
  /** Nullifier hash, unique per (app, action) pair — the Sybil-resistance anchor. */
  nullifier_hash: string;
  /** ABI-encoded Semaphore proof. */
  proof: string;
  /** Verification level the proof was generated for (e.g. `orb`, `device`). */
  verification_level: string;
  /** World ID action the proof was generated for. */
  action?: string;
  /** World ID app identifier the proof was generated for. */
  app_id?: string;
  /** Signal bound into the proof, if any. */
  signal?: string;
}

/** Result of submitting a World ID proof for verification. */
export interface WorldIdVerificationResult {
  status: WorldIdVerificationStatus;
  /** True once the account is confirmed as a unique person. */
  verified: boolean;
  /** Verification level accepted by the backend, when verified. */
  verification_level?: string | null;
  /** ISO-8601 timestamp of when verification completed, when verified. */
  verified_at?: string | null;
  /** Human-readable reason the proof was rejected, when `status` is `failed`. */
  reason?: string | null;
}

/** Current World ID verification state for an account. */
export interface WorldIdStatus {
  address: string;
  status: WorldIdVerificationStatus;
  verified: boolean;
  verification_level?: string | null;
  verified_at?: string | null;
  /** True when the account has already consumed its one-person-one-account slot. */
  already_verified?: boolean;
}

/** Submits a World ID proof to verify the account is a unique person. */
export function verifyWorldId(payload: WorldIdProofPayload): Promise<WorldIdVerificationResult> {
  return api.post<WorldIdVerificationResult>('/api/v1/world-id/verify', payload);
}

/** Fetches the World ID verification status for an account address. */
export function getWorldIdStatus(address: string): Promise<WorldIdStatus> {
  return api.get<WorldIdStatus>('/api/v1/world-id/status', { query: { address } });
}

/**
 * SWR-compatible fetcher that unwraps the envelope and throws {@link ApiError}.
 *
 * ```ts
 * useSWR<Community[]>('/api/v1/communities', swrFetcher);
 * ```
 */
export function swrFetcher<T>(path: string): Promise<T> {
  return api.get<T>(path);
}

/** A single vote tally bucket (e.g. `for`, `against`, `abstain`). */
export interface ProposalTally {
  /** Machine-readable choice identifier, e.g. `for`. */
  choice: string;
  /** Human-readable label for the choice, e.g. `For`. */
  label?: string;
  /** Token weight accumulated for this choice, as a decimal string. */
  weight: string;
}

/** A governance proposal as returned by `GET /api/v1/proposals/:id`. */
export interface Proposal {
  id: string;
  title: string;
  description?: string;
  status: string;
  /** Voting window opening time, ISO-8601. */
  startsAt?: string;
  /** Voting window closing time, ISO-8601. */
  endsAt?: string;
  /** Per-choice token-weight tallies used to render the vote bar chart. */
  tally?: ProposalTally[];
  /** Total token weight eligible to vote, as a decimal string. */
  totalWeight?: string;
  /** Whether the authenticated user has already cast a vote. */
  hasVoted?: boolean;
  /** The choice the authenticated user voted for, when known. */
  userChoice?: string | null;
  [key: string]: unknown;
}

/** Payload accepted by `POST /api/v1/proposals/:id/vote`. */
export interface SubmitVoteInput {
  /** Base64-encoded, wallet-signed Soroban transaction envelope. */
  signedXdr: string;
}

/** Result of `POST /api/v1/proposals/:id/vote`. */
export interface SubmitVoteResult {
  /** Transaction hash of the submitted vote, when the backend returns one. */
  txHash?: string;
  /** Updated proposal state after the vote was recorded. */
  proposal?: Proposal;
  [key: string]: unknown;
}

/** Fetches a single governance proposal, including its vote tallies. */
export function getProposal(id: string, options?: RequestOptions): Promise<Proposal> {
  return api.get<Proposal>(`/api/v1/proposals/${encodeURIComponent(id)}`, options);
}

/** Submits a wallet-signed vote transaction for the given proposal. */
export function submitVote(
  id: string,
  input: SubmitVoteInput,
  options?: RequestOptions
): Promise<SubmitVoteResult> {
  return api.post<SubmitVoteResult>(
    `/api/v1/proposals/${encodeURIComponent(id)}/vote`,
    input,
    options
  );
}
