import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';

jest.mock('../../../db', () => ({
  db: { query: jest.fn(), ping: jest.fn().mockResolvedValue(true) },
}));

jest.mock('../../../utils/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

import app from '../../../app';
import { db } from '../../../db';
import { createSessionToken } from '../../utils/sessionToken';

const query = db.query as jest.Mock;
const owner = Keypair.random().publicKey();
const authorization = `Bearer ${createSessionToken(owner).token}`;
const url = 'https://example.com/hooks/stellar';

const registrationQueries = (): unknown[][] =>
  query.mock.calls.filter(([sql]) => String(sql).includes('webhook_registrations'));

describe('POST /api/v1/webhooks', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue([]);
  });

  it('registers an endpoint for both confirmation events by default', async () => {
    const eventTypes = ['transaction.succeeded', 'transaction.failed'];
    query.mockResolvedValueOnce([
      { id: 'hook-1', url, event_types: eventTypes, created_at: '2026-01-01T00:00:00.000Z' },
    ]);

    const response = await request(app)
      .post('/api/v1/webhooks')
      .set('Authorization', authorization)
      .send({ url });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      data: { id: 'hook-1', url, eventTypes, createdAt: '2026-01-01T00:00:00.000Z' },
    });
    expect(registrationQueries()[0][1]).toEqual([owner, url, eventTypes]);
  });

  it('returns 409 when the account already registered the URL', async () => {
    const response = await request(app)
      .post('/api/v1/webhooks')
      .set('Authorization', authorization)
      .send({ url });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ data: null, error: 'This URL is already registered' });
  });

  it('requires authentication', async () => {
    const response = await request(app).post('/api/v1/webhooks').send({ url });

    expect(response.status).toBe(401);
    expect(registrationQueries()).toEqual([]);
  });

  it.each([
    ['a missing url', {}, 'url'],
    ['a plain http url', { url: 'http://example.com/hook' }, 'url'],
    ['a url with credentials', { url: 'https://user:pass@example.com/hook' }, 'url'],
    ['an empty event list', { url, eventTypes: [] }, 'eventTypes'],
    ['an unsupported event', { url, eventTypes: ['account.created'] }, 'eventTypes.0'],
  ])('rejects %s', async (_case, body, path) => {
    const response = await request(app)
      .post('/api/v1/webhooks')
      .set('Authorization', authorization)
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Validation failed');
    expect(response.body.meta.errors).toEqual([expect.objectContaining({ path })]);
    expect(registrationQueries()).toEqual([]);
  });
});
