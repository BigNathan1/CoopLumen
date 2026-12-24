import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { PoolClient } from 'pg';
import { db } from '../../../db';
import { deleteSep12Customer, Sep12DeletionError } from '../../../services/sep12';
import { logger } from '../../../utils/logger';
import { createSessionToken } from '../../utils/sessionToken';
import { revokeRefreshTokensForAddress } from '../../utils/refreshToken';

jest.mock('../../../db', () => ({
  db: {
    query: jest.fn(),
    transaction: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
  },
}));

jest.mock('../../../services/sep12', () => {
  const actual = jest.requireActual('../../../services/sep12');
  return {
    ...actual,
    deleteSep12Customer: jest.fn(),
  };
});

jest.mock('../../utils/refreshToken', () => ({
  revokeRefreshTokensForAddress: jest.fn(),
}));

jest.mock('../../../utils/logger', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

import app from '../../../app';

const dbQuery = db.query as jest.Mock;
const dbTransaction = db.transaction as jest.Mock;
const mockDeleteSep12Customer = deleteSep12Customer as jest.Mock;
const mockRevokeRefreshTokens = revokeRefreshTokensForAddress as jest.Mock;

const publicKey = Keypair.random().publicKey();
const otherPublicKey = Keypair.random().publicKey();

function authHeader(address = publicKey): string {
  return `Bearer ${createSessionToken(address).token}`;
}

function mockDeleteTransaction(
  options: { kycRowCount?: number; retryJobId?: string } = {}
): jest.Mock {
  const clientQuery = jest.fn().mockImplementation((sql: string) => {
    if (sql.includes('DELETE FROM kyc_records')) {
      return Promise.resolve({ rowCount: options.kycRowCount ?? 0, rows: [] });
    }
    if (sql.includes('INSERT INTO kyc_deletion_jobs')) {
      return Promise.resolve({
        rowCount: 1,
        rows: [{ id: options.retryJobId ?? '99999999-9999-4999-8999-999999999999' }],
      });
    }
    if (sql.startsWith('DELETE FROM')) {
      return Promise.resolve({ rowCount: 1, rows: [] });
    }
    return Promise.resolve({ rowCount: 0, rows: [] });
  });

  dbTransaction.mockImplementation((callback) =>
    callback({ query: clientQuery } as unknown as PoolClient)
  );
  return clientQuery;
}

describe('DELETE /api/v1/account/:publicKey', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires authentication', async () => {
    const response = await request(app).delete(`/api/v1/account/${publicKey}`);

    expect(response.status).toBe(401);
    expect(dbQuery).not.toHaveBeenCalled();
    expect(mockDeleteSep12Customer).not.toHaveBeenCalled();
  });

  it('rejects deleting another member account', async () => {
    const response = await request(app)
      .delete(`/api/v1/account/${publicKey}`)
      .set('Authorization', authHeader(otherPublicKey));

    expect(response.status).toBe(403);
    expect(response.body.error).toContain('only delete their own data');
    expect(dbQuery).not.toHaveBeenCalled();
    expect(mockDeleteSep12Customer).not.toHaveBeenCalled();
  });

  it('completes local deletion without calling provider when member has no KYC record', async () => {
    dbQuery.mockResolvedValueOnce([]);
    const clientQuery = mockDeleteTransaction({ kycRowCount: 0 });

    const response = await request(app)
      .delete(`/api/v1/account/${publicKey}`)
      .set('Authorization', authHeader());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        deleted: true,
        publicKey,
        recordsRemoved: expect.objectContaining({
          kyc_records: 0,
          members: 1,
        }),
        kycDeletion: { status: 'not_applicable' },
      },
    });
    expect(mockDeleteSep12Customer).not.toHaveBeenCalled();
    expect(
      clientQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO kyc_deletion_jobs'))
    ).toBe(false);
    expect(mockRevokeRefreshTokens).toHaveBeenCalledWith(publicKey);
  });

  it('deletes the SEP-12 customer at the provider and removes local KYC records on success', async () => {
    dbQuery.mockResolvedValueOnce([{ provider: 'sep12', provider_reference: 'cust_123' }]);
    mockDeleteSep12Customer.mockResolvedValueOnce({
      deleted: true,
      alreadyAbsent: false,
      status: 200,
    });
    const clientQuery = mockDeleteTransaction({ kycRowCount: 1 });

    const response = await request(app)
      .delete(`/api/v1/account/${publicKey}`)
      .set('Authorization', authHeader());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        deleted: true,
        publicKey,
        recordsRemoved: expect.objectContaining({
          kyc_records: 1,
          members: 1,
        }),
        kycDeletion: { status: 'deleted' },
      },
    });
    expect(mockDeleteSep12Customer).toHaveBeenCalledTimes(1);
    expect(mockDeleteSep12Customer).toHaveBeenCalledWith({
      publicKey,
      provider: 'sep12',
      providerReference: 'cust_123',
    });
    expect(
      clientQuery.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM kyc_records'))
    ).toBe(true);
    expect(
      clientQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO kyc_deletion_jobs'))
    ).toBe(false);
    expect(logger.info).toHaveBeenCalledWith(
      'Deleted SEP-12 customer at provider during account deletion',
      { provider: 'sep12', alreadyAbsent: false }
    );
    expect(mockRevokeRefreshTokens).toHaveBeenCalledWith(publicKey);
  });

  it('deduplicates provider deletion calls across multiple communities using the same provider', async () => {
    dbQuery.mockResolvedValueOnce([
      { provider: 'sep12', provider_reference: null },
      { provider: 'sep12', provider_reference: 'cust_shared' },
    ]);
    mockDeleteSep12Customer.mockResolvedValueOnce({
      deleted: true,
      alreadyAbsent: false,
      status: 200,
    });
    mockDeleteTransaction({ kycRowCount: 2 });

    const response = await request(app)
      .delete(`/api/v1/account/${publicKey}`)
      .set('Authorization', authHeader());

    expect(response.status).toBe(200);
    expect(mockDeleteSep12Customer).toHaveBeenCalledTimes(1);
    expect(mockDeleteSep12Customer).toHaveBeenCalledWith({
      publicKey,
      provider: 'sep12',
      providerReference: 'cust_shared',
    });
  });

  it('completes local deletion and records a retryable job when the provider call fails', async () => {
    const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    dbQuery.mockResolvedValueOnce([{ provider: 'sep12', provider_reference: 'cust_456' }]);
    mockDeleteSep12Customer.mockRejectedValueOnce(
      new Sep12DeletionError('SEP-12 provider responded with HTTP 503', 'sep12', 503)
    );
    const clientQuery = mockDeleteTransaction({ kycRowCount: 1, retryJobId: jobId });

    const response = await request(app)
      .delete(`/api/v1/account/${publicKey}`)
      .set('Authorization', authHeader());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        deleted: true,
        publicKey,
        recordsRemoved: expect.objectContaining({
          kyc_records: 1,
          members: 1,
        }),
        kycDeletion: {
          status: 'queued_for_retry',
          retryJobIds: [jobId],
        },
      },
    });

    const insertJobCall = clientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO kyc_deletion_jobs')
    );
    expect(insertJobCall).toBeDefined();
    expect(insertJobCall?.[1]).toEqual([
      publicKey,
      'sep12',
      'cust_456',
      'SEP-12 provider responded with HTTP 503',
      expect.any(String),
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to delete SEP-12 customer at provider; queueing retry job',
      {
        provider: 'sep12',
        error: 'SEP-12 provider responded with HTTP 503',
      }
    );
    expect(mockRevokeRefreshTokens).toHaveBeenCalledWith(publicKey);
  });
});
