import { Keypair } from '@stellar/stellar-sdk';
import { db } from '../../db';
import { deleteSep12Customer, Sep12DeletionError } from '../../services/sep12';
import { logger } from '../../utils/logger';
import {
  computeNextRetryDelayMs,
  DEFAULT_INITIAL_RETRY_DELAY_MS,
  MAX_RETRY_DELAY_MS,
  processPendingKycDeletionJobs,
} from '../kycDeletionRetry';

jest.mock('../../db', () => ({
  db: {
    query: jest.fn(),
  },
}));

jest.mock('../../services/sep12', () => {
  const actual = jest.requireActual('../../services/sep12');
  return {
    ...actual,
    deleteSep12Customer: jest.fn(),
  };
});

jest.mock('../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const dbQuery = db.query as jest.Mock;
const mockDeleteSep12Customer = deleteSep12Customer as jest.Mock;

describe('kycDeletionRetry job', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('computes exponential backoff capped at 24 hours', () => {
    expect(computeNextRetryDelayMs(1)).toBe(DEFAULT_INITIAL_RETRY_DELAY_MS);
    expect(computeNextRetryDelayMs(2)).toBe(DEFAULT_INITIAL_RETRY_DELAY_MS * 2);
    expect(computeNextRetryDelayMs(3)).toBe(DEFAULT_INITIAL_RETRY_DELAY_MS * 4);
    expect(computeNextRetryDelayMs(20)).toBe(MAX_RETRY_DELAY_MS);
  });

  it('returns zero counts when no retry jobs are due', async () => {
    dbQuery.mockResolvedValueOnce([]);

    const result = await processPendingKycDeletionJobs();

    expect(result).toEqual({ completed: 0, retried: 0, failed: 0 });
    expect(mockDeleteSep12Customer).not.toHaveBeenCalled();
  });

  it('marks a due job completed when the provider deletion succeeds', async () => {
    const address = Keypair.random().publicKey();
    dbQuery
      .mockResolvedValueOnce([
        {
          id: 'job-1',
          stellar_address: address,
          provider: 'sep12',
          provider_reference: 'cust_1',
          attempts: 1,
          max_attempts: 5,
        },
      ])
      .mockResolvedValueOnce([]);
    mockDeleteSep12Customer.mockResolvedValueOnce({
      deleted: true,
      alreadyAbsent: false,
      status: 200,
    });

    const result = await processPendingKycDeletionJobs();

    expect(result).toEqual({ completed: 1, retried: 0, failed: 0 });
    expect(dbQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("SET status = 'completed'"),
      ['job-1']
    );
    expect(logger.info).toHaveBeenCalledWith(
      'Completed retried SEP-12 customer deletion',
      expect.objectContaining({ jobId: 'job-1', provider: 'sep12' })
    );
  });

  it('reschedules a job with incremented attempts when retry fails before max_attempts', async () => {
    const address = Keypair.random().publicKey();
    dbQuery
      .mockResolvedValueOnce([
        {
          id: 'job-2',
          stellar_address: address,
          provider: 'sep12',
          provider_reference: null,
          attempts: 2,
          max_attempts: 5,
        },
      ])
      .mockResolvedValueOnce([]);
    mockDeleteSep12Customer.mockRejectedValueOnce(
      new Sep12DeletionError('SEP-12 provider responded with HTTP 502', 'sep12', 502)
    );

    const result = await processPendingKycDeletionJobs();

    expect(result).toEqual({ completed: 0, retried: 1, failed: 0 });
    expect(dbQuery).toHaveBeenNthCalledWith(2, expect.stringContaining('SET attempts = $2'), [
      'job-2',
      3,
      'SEP-12 provider responded with HTTP 502',
      expect.any(String),
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      'SEP-12 customer deletion retry failed; rescheduled',
      expect.objectContaining({ jobId: 'job-2', attempts: 3 })
    );
  });

  it('marks a job failed when retries reach max_attempts', async () => {
    const address = Keypair.random().publicKey();
    dbQuery
      .mockResolvedValueOnce([
        {
          id: 'job-3',
          stellar_address: address,
          provider: 'sep12',
          provider_reference: 'cust_3',
          attempts: 4,
          max_attempts: 5,
        },
      ])
      .mockResolvedValueOnce([]);
    mockDeleteSep12Customer.mockRejectedValueOnce(
      new Sep12DeletionError('SEP-12 provider responded with HTTP 500', 'sep12', 500)
    );

    const result = await processPendingKycDeletionJobs();

    expect(result).toEqual({ completed: 0, retried: 0, failed: 1 });
    expect(dbQuery).toHaveBeenNthCalledWith(2, expect.stringContaining("SET status = 'failed'"), [
      'job-3',
      5,
      'SEP-12 provider responded with HTTP 500',
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      'SEP-12 customer deletion exhausted retries',
      expect.objectContaining({ jobId: 'job-3', attempts: 5 })
    );
  });
});
