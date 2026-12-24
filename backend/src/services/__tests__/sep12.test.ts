import { Keypair } from '@stellar/stellar-sdk';
import { deleteSep12Customer, sanitizeProviderError, Sep12DeletionError } from '../sep12';

const publicKey = Keypair.random().publicKey();

describe('SEP-12 customer deletion service', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      SEP12_KYC_SERVER_URL: 'https://anchor.example.com/kyc/',
      SEP12_AUTH_TOKEN: 'sep10-jwt-token',
    };
    global.fetch = jest.fn();
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('calls DELETE /customer/:account with bearer auth and returns deleted on 200', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({ status: 200 });

    const result = await deleteSep12Customer({ publicKey, provider: 'sep12' });

    expect(result).toEqual({ deleted: true, alreadyAbsent: false, status: 200 });
    expect(global.fetch).toHaveBeenCalledWith(
      `https://anchor.example.com/kyc/customer/${publicKey}`,
      expect.objectContaining({
        method: 'DELETE',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer sep10-jwt-token',
        },
      })
    );
  });

  it('treats 204 No Content as successful deletion', async () => {
    delete process.env.SEP12_AUTH_TOKEN;
    (global.fetch as jest.Mock).mockResolvedValueOnce({ status: 204 });

    const result = await deleteSep12Customer({ publicKey });

    expect(result).toEqual({ deleted: true, alreadyAbsent: false, status: 204 });
    expect(global.fetch).toHaveBeenCalledWith(
      `https://anchor.example.com/kyc/customer/${publicKey}`,
      expect.objectContaining({
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      })
    );
  });

  it('treats 404 Not Found as idempotent deletion when customer is already absent', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({ status: 404 });

    const result = await deleteSep12Customer({ publicKey });

    expect(result).toEqual({ deleted: true, alreadyAbsent: true, status: 404 });
  });

  it('throws Sep12DeletionError on non-2xx/404 provider responses', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({ status: 503 });

    await expect(deleteSep12Customer({ publicKey, provider: 'anchor-a' })).rejects.toMatchObject({
      name: 'Sep12DeletionError',
      message: 'SEP-12 provider responded with HTTP 503',
      provider: 'anchor-a',
      httpStatus: 503,
    });
  });

  it('throws Sep12DeletionError when the network request fails', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await expect(deleteSep12Customer({ publicKey })).rejects.toThrow(Sep12DeletionError);
  });

  it('throws Sep12DeletionError when SEP12_KYC_SERVER_URL is not configured', async () => {
    delete process.env.SEP12_KYC_SERVER_URL;

    await expect(deleteSep12Customer({ publicKey })).rejects.toThrow(
      'SEP-12 KYC server URL is not configured'
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('throws Sep12DeletionError when SEP12_KYC_SERVER_URL is invalid', async () => {
    process.env.SEP12_KYC_SERVER_URL = 'not-a-valid-url';

    await expect(deleteSep12Customer({ publicKey })).rejects.toThrow(
      'SEP-12 KYC server URL is invalid'
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('sanitizes bearer tokens, Stellar secrets, and overly long error messages', () => {
    const secret = Keypair.random().secret();
    const raw = `Auth failed Bearer super.secret.jwt for ${secret} ${'x'.repeat(600)}`;
    const sanitized = sanitizeProviderError(new Error(raw));

    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('[STELLAR_SECRET_REDACTED]');
    expect(sanitized).not.toContain('super.secret.jwt');
    expect(sanitized).not.toContain(secret);
    expect(sanitized.length).toBeLessThanOrEqual(500);
  });
});
