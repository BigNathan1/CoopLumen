import {
  clearKycDiscoveryCache,
  discoverKycProvider,
  getConfiguredKycProvider,
  KycDiscoveryError,
  warmKycDiscovery,
} from '../kycDiscovery';
import { logger } from '../../utils/logger';

jest.mock('../../utils/logger', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

function textResponse(
  body: string,
  options: {
    ok?: boolean;
    status?: number;
    url?: string;
    headers?: Record<string, string>;
  } = {}
): Response {
  const {
    ok = true,
    status = 200,
    url = 'https://anchor.example.com/.well-known/stellar.toml',
    headers = {},
  } = options;
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok,
    status,
    url,
    headers: {
      get: (name: string): string | null => headerMap.get(name.toLowerCase()) ?? null,
    },
    text: async () => body,
  } as unknown as Response;
}

function streamResponse(
  chunks: string[],
  options: {
    ok?: boolean;
    status?: number;
    url?: string;
    headers?: Record<string, string>;
  } = {}
): { response: Response; cancelSpy: jest.Mock } {
  const {
    ok = true,
    status = 200,
    url = 'https://anchor.example.com/.well-known/stellar.toml',
    headers = {},
  } = options;
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const encoder = new TextEncoder();
  let index = 0;
  const cancelSpy = jest.fn().mockResolvedValue(undefined);

  const response = {
    ok,
    status,
    url,
    headers: {
      get: (name: string): string | null => headerMap.get(name.toLowerCase()) ?? null,
    },
    body: {
      cancel: cancelSpy,
      getReader: () => ({
        read: async () => {
          if (index >= chunks.length) {
            return { done: true, value: undefined };
          }
          const value = encoder.encode(chunks[index]);
          index += 1;
          return { done: false, value };
        },
        cancel: cancelSpy,
      }),
    },
  } as unknown as Response;

  return { response, cancelSpy };
}

const VALID_TOML = `
# Anchor SEP-1 configuration
VERSION = "2.0.0"
NETWORK_PASSPHRASE = "Test SDF Network ; September 2015"
ACCOUNTS = [
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
]
SIGNING_KEY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com/auth/" # trailing comment
KYC_SERVER = "https://kyc.anchor.example.com/sep12/"
TRANSFER_SERVER = "https://transfer.anchor.example.com"

[DOCUMENTATION]
ORG_NAME = "Example Anchor"

[[CURRENCIES]]
code = "USDC"
KYC_SERVER = "http://ignored-section-url.example.com"
`;

describe('kycDiscovery', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearKycDiscoveryCache();
    jest.clearAllMocks();
    delete process.env.KYC_ANCHOR_DOMAIN;
    delete process.env.KYC_DISCOVERY_TTL_MS;
    delete process.env.KYC_DISCOVERY_TIMEOUT_MS;
    delete process.env.KYC_DISCOVERY_MAX_BYTES;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...originalEnv };
    clearKycDiscoveryCache();
  });

  describe('valid stellar.toml', () => {
    it('discovers KYC_SERVER, WEB_AUTH_ENDPOINT, and SIGNING_KEY from a valid stellar.toml', async () => {
      const mockFetch = jest.fn().mockResolvedValueOnce(textResponse(VALID_TOML));
      global.fetch = mockFetch;

      const result = await discoverKycProvider('Anchor.Example.COM', {
        now: () => Date.UTC(2026, 0, 1, 0, 0, 0),
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://anchor.example.com/.well-known/stellar.toml',
        expect.objectContaining({
          method: 'GET',
          signal: expect.any(AbortSignal),
        })
      );
      expect(result).toEqual({
        anchorDomain: 'anchor.example.com',
        kycServer: 'https://kyc.anchor.example.com/sep12',
        kycServerSource: 'KYC_SERVER',
        webAuthEndpoint: 'https://auth.anchor.example.com/auth',
        signingKey: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
        discoveredAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('falls back to TRANSFER_SERVER when KYC_SERVER is absent', async () => {
      const toml = `
        TRANSFER_SERVER = 'https://transfer.anchor.example.com/'
        WEB_AUTH_ENDPOINT = 'https://auth.anchor.example.com'
      `;
      global.fetch = jest.fn().mockResolvedValueOnce(textResponse(toml));

      const result = await discoverKycProvider('anchor.example.com');

      expect(result.kycServer).toBe('https://transfer.anchor.example.com');
      expect(result.kycServerSource).toBe('TRANSFER_SERVER');
      expect(result.webAuthEndpoint).toBe('https://auth.anchor.example.com');
      expect(result.signingKey).toBeUndefined();
    });
  });

  describe('caching with TTL', () => {
    it('serves cached results within TTL and refreshes after expiry', async () => {
      let currentTime = 1_000_000;
      const now = (): number => currentTime;
      const mockFetch = jest
        .fn()
        .mockResolvedValueOnce(textResponse(VALID_TOML))
        .mockResolvedValueOnce(
          textResponse(`
            KYC_SERVER = "https://kyc-v2.anchor.example.com"
            WEB_AUTH_ENDPOINT = "https://auth-v2.anchor.example.com"
          `)
        );
      global.fetch = mockFetch;

      const first = await discoverKycProvider('anchor.example.com', { ttlMs: 60_000, now });
      currentTime += 30_000;
      const second = await discoverKycProvider('anchor.example.com', { ttlMs: 60_000, now });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);

      currentTime += 31_000;
      const third = await discoverKycProvider('anchor.example.com', { ttlMs: 60_000, now });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(third.kycServer).toBe('https://kyc-v2.anchor.example.com');
      expect(third.webAuthEndpoint).toBe('https://auth-v2.anchor.example.com');
    });

    it('bypasses cache when forceRefresh is true and does not cache failures', async () => {
      const mockFetch = jest
        .fn()
        .mockResolvedValueOnce(textResponse('', { ok: false, status: 503 }))
        .mockResolvedValueOnce(textResponse(VALID_TOML))
        .mockResolvedValueOnce(textResponse(VALID_TOML));
      global.fetch = mockFetch;

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'FETCH_FAILED',
      });

      await discoverKycProvider('anchor.example.com');
      await discoverKycProvider('anchor.example.com', { forceRefresh: true });

      expect(mockFetch).toHaveBeenCalledTimes(3);
    });
  });

  describe('missing keys', () => {
    it('fails with MISSING_KEY when both KYC_SERVER and TRANSFER_SERVER are missing', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(
          textResponse(`WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"`)
        );

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        name: 'KycDiscoveryError',
        code: 'MISSING_KEY',
        status: 502,
      });
    });

    it('fails with MISSING_KEY when WEB_AUTH_ENDPOINT is missing', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(textResponse(`KYC_SERVER = "https://kyc.anchor.example.com"`));

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        name: 'KycDiscoveryError',
        code: 'MISSING_KEY',
        status: 502,
      });
    });

    it('ignores keys defined inside sections rather than at the document root', async () => {
      const toml = `
        [DOCUMENTATION]
        KYC_SERVER = "https://kyc.anchor.example.com"
        WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"
      `;
      global.fetch = jest.fn().mockResolvedValueOnce(textResponse(toml));

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'MISSING_KEY',
      });
    });
  });

  describe('non-HTTPS URLs and invalid domains', () => {
    it('rejects non-HTTPS KYC_SERVER URLs', async () => {
      global.fetch = jest.fn().mockResolvedValueOnce(
        textResponse(`
          KYC_SERVER = "http://kyc.anchor.example.com"
          WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"
        `)
      );

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        name: 'KycDiscoveryError',
        code: 'INSECURE_URL',
        status: 502,
      });
    });

    it('rejects non-HTTPS TRANSFER_SERVER fallback URLs', async () => {
      global.fetch = jest.fn().mockResolvedValueOnce(
        textResponse(`
          TRANSFER_SERVER = "http://transfer.anchor.example.com"
          WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"
        `)
      );

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'INSECURE_URL',
      });
    });

    it('rejects non-HTTPS WEB_AUTH_ENDPOINT URLs', async () => {
      global.fetch = jest.fn().mockResolvedValueOnce(
        textResponse(`
          KYC_SERVER = "https://kyc.anchor.example.com"
          WEB_AUTH_ENDPOINT = "http://auth.anchor.example.com"
        `)
      );

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'INSECURE_URL',
      });
    });

    it('rejects an http:// anchor domain before making any request', async () => {
      const mockFetch = jest.fn();
      global.fetch = mockFetch;

      await expect(discoverKycProvider('http://anchor.example.com')).rejects.toMatchObject({
        code: 'INSECURE_URL',
      });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('rejects redirects to non-HTTPS URLs', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(
          textResponse(VALID_TOML, { url: 'http://anchor.example.com/.well-known/stellar.toml' })
        );

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'INSECURE_URL',
      });
    });

    it('rejects malformed anchor domains with paths or credentials', async () => {
      const mockFetch = jest.fn();
      global.fetch = mockFetch;

      await expect(discoverKycProvider('anchor.example.com/evil')).rejects.toMatchObject({
        code: 'INVALID_DOMAIN',
      });
      await expect(discoverKycProvider('user:pass@anchor.example.com')).rejects.toMatchObject({
        code: 'INVALID_DOMAIN',
      });
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('oversize responses', () => {
    it('rejects responses whose Content-Length header exceeds maxBytes', async () => {
      const { response, cancelSpy } = streamResponse(['small'], {
        headers: { 'content-length': '2048' },
      });
      global.fetch = jest.fn().mockResolvedValueOnce(response);

      await expect(
        discoverKycProvider('anchor.example.com', { maxBytes: 1024 })
      ).rejects.toMatchObject({
        name: 'KycDiscoveryError',
        code: 'OVERSIZE',
        status: 502,
      });
      expect(cancelSpy).toHaveBeenCalled();
    });

    it('rejects streamed responses exceeding maxBytes without Content-Length', async () => {
      const chunk = 'a'.repeat(600);
      const { response, cancelSpy } = streamResponse([chunk, chunk]);
      global.fetch = jest.fn().mockResolvedValueOnce(response);

      await expect(
        discoverKycProvider('anchor.example.com', { maxBytes: 1024 })
      ).rejects.toMatchObject({
        name: 'KycDiscoveryError',
        code: 'OVERSIZE',
        status: 502,
      });
      expect(cancelSpy).toHaveBeenCalled();
    });

    it('rejects text responses exceeding maxBytes', async () => {
      const oversizeBody = `# ${'x'.repeat(2048)}\n${VALID_TOML}`;
      global.fetch = jest.fn().mockResolvedValueOnce(textResponse(oversizeBody));

      await expect(
        discoverKycProvider('anchor.example.com', { maxBytes: 512 })
      ).rejects.toMatchObject({
        code: 'OVERSIZE',
        status: 502,
      });
    });
  });

  describe('timeouts and network errors', () => {
    it('fails with TIMEOUT (504) when the fetch exceeds timeoutMs', async () => {
      global.fetch = jest.fn().mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const abortErr = new Error('The operation was aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          })
      );

      await expect(
        discoverKycProvider('anchor.example.com', { timeoutMs: 25 })
      ).rejects.toMatchObject({
        name: 'KycDiscoveryError',
        code: 'TIMEOUT',
        status: 504,
      });
    });

    it('fails with FETCH_FAILED on non-2xx HTTP status', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(textResponse('Not Found', { ok: false, status: 404 }));

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'FETCH_FAILED',
        status: 502,
      });
    });

    it('fails with INVALID_TOML on malformed TOML syntax', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(textResponse(`KYC_SERVER = "https://unterminated.example.com`));

      await expect(discoverKycProvider('anchor.example.com')).rejects.toMatchObject({
        code: 'INVALID_TOML',
        status: 502,
      });
    });
  });

  describe('configuration and startup warmup', () => {
    it('throws NOT_CONFIGURED (503) when KYC_ANCHOR_DOMAIN is unset', async () => {
      await expect(getConfiguredKycProvider()).rejects.toThrow(KycDiscoveryError);
      await expect(getConfiguredKycProvider()).rejects.toMatchObject({
        code: 'NOT_CONFIGURED',
        status: 503,
      });
    });

    it('warmKycDiscovery returns null silently when KYC_ANCHOR_DOMAIN is unset', async () => {
      const result = await warmKycDiscovery();
      expect(result).toBeNull();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('warmKycDiscovery logs clearly and returns null without throwing when discovery fails', async () => {
      process.env.KYC_ANCHOR_DOMAIN = 'anchor.example.com';
      global.fetch = jest.fn().mockRejectedValueOnce(new Error('DNS lookup failed'));

      const result = await warmKycDiscovery();

      expect(result).toBeNull();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('SEP-1 KYC provider discovery failed at startup'),
        expect.objectContaining({
          anchorDomain: 'anchor.example.com',
          code: 'FETCH_FAILED',
        })
      );
    });
  });
});
