import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { PoolClient } from 'pg';
import { db } from '../../../db';
import { clearKycDiscoveryCache } from '../../../services/kycDiscovery';
import { createSessionToken } from '../../utils/sessionToken';

jest.mock('../../../db', () => ({
  db: {
    query: jest.fn(),
    transaction: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
  },
}));

jest.mock('../../../utils/logger', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

import app from '../../../app';

const transaction = db.transaction as jest.Mock;
const communityId = '11111111-1111-4111-8111-111111111111';
const address = Keypair.random().publicKey();
const recordId = '22222222-2222-4222-8222-222222222222';
const initiatedAt = '2026-10-16T00:00:00.000Z';

function authHeader(): string {
  return `Bearer ${createSessionToken(address).token}`;
}

function tomlResponse(body: string, ok = true, status = 200): Response {
  return {
    ok,
    status,
    url: 'https://anchor.example.com/.well-known/stellar.toml',
    headers: { get: () => null },
    text: async () => body,
  } as unknown as Response;
}

describe('KYC SEP-1 provider discovery routes', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    clearKycDiscoveryCache();
    delete process.env.KYC_ANCHOR_DOMAIN;
    delete process.env.KYC_DISCOVERY_TIMEOUT_MS;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...originalEnv };
    clearKycDiscoveryCache();
  });

  describe('GET /api/v1/kyc/provider', () => {
    it('returns 503 when KYC_ANCHOR_DOMAIN is not configured', async () => {
      const response = await request(app).get('/api/v1/kyc/provider');

      expect(response.status).toBe(503);
      expect(response.body).toEqual({
        data: null,
        error: 'KYC provider is not configured',
      });
    });

    it('returns discovered endpoints from the anchor stellar.toml', async () => {
      process.env.KYC_ANCHOR_DOMAIN = 'anchor.example.com';
      global.fetch = jest.fn().mockResolvedValueOnce(
        tomlResponse(`
          KYC_SERVER = "https://kyc.anchor.example.com"
          WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"
        `)
      );

      const response = await request(app).get('/api/v1/kyc/provider');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        data: {
          anchorDomain: 'anchor.example.com',
          kycServer: 'https://kyc.anchor.example.com',
          kycServerSource: 'KYC_SERVER',
          webAuthEndpoint: 'https://auth.anchor.example.com',
          discoveredAt: expect.any(String),
        },
      });
    });

    it('returns 502 with a user-safe error when discovery fails without crashing the API', async () => {
      process.env.KYC_ANCHOR_DOMAIN = 'anchor.example.com';
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(
          tomlResponse(
            `KYC_SERVER = "http://insecure.anchor.example.com"\nWEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"`
          )
        );

      const response = await request(app).get('/api/v1/kyc/provider');

      expect(response.status).toBe(502);
      expect(response.body).toEqual({
        data: null,
        error: 'Unable to discover KYC provider configuration',
      });
    });

    it('returns 504 when stellar.toml discovery times out', async () => {
      process.env.KYC_ANCHOR_DOMAIN = 'anchor.example.com';
      process.env.KYC_DISCOVERY_TIMEOUT_MS = '20';
      global.fetch = jest.fn().mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          })
      );

      const response = await request(app).get('/api/v1/kyc/provider');

      expect(response.status).toBe(504);
      expect(response.body).toEqual({
        data: null,
        error: 'KYC provider discovery timed out',
      });
    });
  });

  describe('POST /api/v1/kyc/initiate with KYC_ANCHOR_DOMAIN configured', () => {
    it('includes discovered kycServer and webAuthEndpoint when initiation succeeds', async () => {
      process.env.KYC_ANCHOR_DOMAIN = 'anchor.example.com';
      global.fetch = jest.fn().mockResolvedValueOnce(
        tomlResponse(`
          TRANSFER_SERVER = "https://transfer.anchor.example.com"
          WEB_AUTH_ENDPOINT = "https://auth.anchor.example.com"
        `)
      );

      const query = jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: recordId,
              community_id: communityId,
              stellar_address: address,
              status: 'pending',
              provider: 'sep12',
              updated_at: initiatedAt,
            },
          ],
        });
      transaction.mockImplementation((callback) => callback({ query } as unknown as PoolClient));

      const response = await request(app)
        .post('/api/v1/kyc/initiate')
        .set('Authorization', authHeader())
        .send({ communityId, address });

      expect(response.status).toBe(201);
      expect(response.body.data).toEqual({
        id: recordId,
        communityId,
        address,
        status: 'pending',
        provider: 'sep12',
        initiatedAt,
        kycServer: 'https://transfer.anchor.example.com',
        webAuthEndpoint: 'https://auth.anchor.example.com',
      });
    });

    it('fails clearly without writing to the database when discovery fails', async () => {
      process.env.KYC_ANCHOR_DOMAIN = 'anchor.example.com';
      global.fetch = jest.fn().mockResolvedValueOnce(tomlResponse('Not Found', false, 404));

      const response = await request(app)
        .post('/api/v1/kyc/initiate')
        .set('Authorization', authHeader())
        .send({ communityId, address });

      expect(response.status).toBe(502);
      expect(response.body).toEqual({
        data: null,
        error: 'Unable to discover KYC provider configuration',
      });
      expect(transaction).not.toHaveBeenCalled();
    });
  });
});
