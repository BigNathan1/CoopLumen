export const DEFAULT_SEP12_TIMEOUT_MS = 5_000;
const MAX_ERROR_MESSAGE_LENGTH = 500;

export interface DeleteSep12CustomerParams {
  publicKey: string;
  provider?: string | null;
  providerReference?: string | null;
}

export interface DeleteSep12CustomerResult {
  deleted: true;
  alreadyAbsent: boolean;
  status: number;
}

export class Sep12DeletionError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
    public readonly httpStatus?: number
  ) {
    super(message);
    this.name = 'Sep12DeletionError';
  }
}

/**
 * Produces a bounded, secret-free error string suitable for persistence in
 * `kyc_deletion_jobs.last_error` and structured logs.
 */
export function sanitizeProviderError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = raw
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [REDACTED]')
    .replace(/S[A-Z2-7]{55}/g, '[STELLAR_SECRET_REDACTED]');
  return redacted.slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function resolveTimeoutMs(): number {
  const parsed = Number(process.env.SEP12_TIMEOUT_MS);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_SEP12_TIMEOUT_MS;
}

function buildCustomerDeleteUrl(publicKey: string, provider: string): string {
  const rawBaseUrl = process.env.SEP12_KYC_SERVER_URL?.trim();
  if (!rawBaseUrl) {
    throw new Sep12DeletionError('SEP-12 KYC server URL is not configured', provider);
  }

  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Sep12DeletionError('SEP-12 KYC server URL is invalid', provider);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Sep12DeletionError('SEP-12 KYC server URL must use http or https', provider);
  }

  const normalizedBase = rawBaseUrl.replace(/\/+$/, '');
  return `${normalizedBase}/customer/${encodeURIComponent(publicKey)}`;
}

/**
 * Calls the SEP-12 `DELETE /customer/:account` endpoint at the configured KYC
 * provider to remove a member's externally stored KYC record.
 *
 * HTTP 200, 204, and 404 (customer already absent) are treated as successful
 * deletion. Any other status, timeout, network error, or missing configuration
 * throws `Sep12DeletionError` so the caller can enqueue a retryable job.
 */
export async function deleteSep12Customer(
  params: DeleteSep12CustomerParams
): Promise<DeleteSep12CustomerResult> {
  const trimmedProvider = params.provider?.trim();
  const provider = trimmedProvider && trimmedProvider.length > 0 ? trimmedProvider : 'sep12';
  const url = buildCustomerDeleteUrl(params.publicKey, provider);
  const timeoutMs = resolveTimeoutMs();

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const authToken = process.env.SEP12_AUTH_TOKEN?.trim();
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let response: globalThis.Response;
  try {
    response = await fetch(url, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Sep12DeletionError(
      `Failed to reach SEP-12 provider: ${sanitizeProviderError(error)}`,
      provider
    );
  }

  if (response.status === 200 || response.status === 204) {
    return { deleted: true, alreadyAbsent: false, status: response.status };
  }

  if (response.status === 404) {
    return { deleted: true, alreadyAbsent: true, status: 404 };
  }

  throw new Sep12DeletionError(
    `SEP-12 provider responded with HTTP ${response.status}`,
    provider,
    response.status
  );
}
