import request from 'supertest';
import { Keypair, Networks, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';
import app from '../../../app';
import { StellarService } from '../../../contracts/stellar';
import { resetFailedAuthAttempts } from '../auth';
import { pendingSep10ChallengeCount, resetPendingSep10Challenges } from '../../utils/sep10';

describe('SEP-10 web authentication', () => {
  const serverKeypair = Keypair.random();
  const clientKeypair = Keypair.random();
  const wrongKeypair = Keypair.random();
  const homeDomain = 'cooplumen.test';
  const webAuthDomain = 'auth.cooplumen.test';

  beforeEach(() => {
    process.env.SEP10_SERVER_SECRET = serverKeypair.secret();
    process.env.SEP10_HOME_DOMAIN = homeDomain;
    process.env.SEP10_WEB_AUTH_DOMAIN = webAuthDomain;
    process.env.SEP10_TIMEOUT_SECONDS = '300';
    (StellarService as unknown as { network: string }).network = Networks.TESTNET;
    resetPendingSep10Challenges();
    resetFailedAuthAttempts();
  });

  afterAll(() => {
    delete process.env.SEP10_SERVER_SECRET;
    delete process.env.SEP10_HOME_DOMAIN;
    delete process.env.SEP10_WEB_AUTH_DOMAIN;
    delete process.env.SEP10_TIMEOUT_SECONDS;
  });

  it('publishes WEB_AUTH_ENDPOINT, SIGNING_KEY, and NETWORK_PASSPHRASE in stellar.toml', async () => {
    const res = await request(app).get('/.well-known/stellar.toml');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain(`SIGNING_KEY="${serverKeypair.publicKey()}"`);
    expect(res.text).toContain(`NETWORK_PASSPHRASE="${Networks.TESTNET}"`);
    expect(res.text).toContain('/api/v1/auth/sep10"');
  });

  it('emits deprecation headers on the legacy challenge endpoints', async () => {
    const getRes = await request(app).get(`/api/v1/auth/challenge/${clientKeypair.publicKey()}`);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.deprecation).toBe('true');
    expect(getRes.headers.sunset).toBeDefined();
    expect(getRes.headers.link).toContain('/api/v1/auth/sep10');

    const postRes = await request(app)
      .post('/api/v1/auth/challenge')
      .send({ address: clientKeypair.publicKey() });
    expect(postRes.status).toBe(200);
    expect(postRes.headers.deprecation).toBe('true');
  });

  it('issues and verifies a valid SEP-10 challenge, setting session cookies', async () => {
    const challengeRes = await request(app)
      .get('/api/v1/auth/sep10')
      .query({ account: clientKeypair.publicKey() });

    expect(challengeRes.status).toBe(200);
    expect(challengeRes.body.network_passphrase).toBe(Networks.TESTNET);

    const tx = TransactionBuilder.fromXDR(challengeRes.body.transaction, Networks.TESTNET);
    tx.sign(clientKeypair);

    const verifyRes = await request(app)
      .post('/api/v1/auth/sep10')
      .send({ transaction: tx.toXDR() });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.token).toEqual(expect.any(String));
    expect(verifyRes.body.data.address).toBe(clientKeypair.publicKey());
    const cookies = verifyRes.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((c) => c.startsWith('cooplumen_session='))).toBe(true);
    expect(cookies.some((c) => c.startsWith('cooplumen_refresh='))).toBe(true);
  });

  it('signs in even when the browser still holds a stale CSRF cookie', async () => {
    const challengeRes = await request(app)
      .get('/api/v1/auth/sep10')
      .query({ account: clientKeypair.publicKey() });
    const tx = TransactionBuilder.fromXDR(challengeRes.body.transaction, Networks.TESTNET);
    tx.sign(clientKeypair);

    const verifyRes = await request(app)
      .post('/api/v1/auth/sep10')
      .set('Cookie', 'cooplumen_csrf=stale-token')
      .send({ transaction: tx.toXDR() });

    expect(verifyRes.status).toBe(200);
  });

  it('keeps one outstanding challenge per account and only the latest verifies', async () => {
    const first = await request(app)
      .get('/api/v1/auth/sep10')
      .query({ account: clientKeypair.publicKey() });
    const second = await request(app)
      .get('/api/v1/auth/sep10')
      .query({ account: clientKeypair.publicKey() });
    expect(pendingSep10ChallengeCount()).toBe(1);

    const stale = TransactionBuilder.fromXDR(first.body.transaction, Networks.TESTNET);
    stale.sign(clientKeypair);
    const staleRes = await request(app)
      .post('/api/v1/auth/sep10')
      .send({ transaction: stale.toXDR() });
    expect(staleRes.status).toBe(401);

    const latest = TransactionBuilder.fromXDR(second.body.transaction, Networks.TESTNET);
    latest.sign(clientKeypair);
    const latestRes = await request(app)
      .post('/api/v1/auth/sep10')
      .send({ transaction: latest.toXDR() });
    expect(latestRes.status).toBe(200);
  });

  it('rejects a replayed SEP-10 challenge transaction', async () => {
    const challengeRes = await request(app)
      .get('/api/v1/auth/sep10')
      .query({ account: clientKeypair.publicKey() });

    const tx = TransactionBuilder.fromXDR(challengeRes.body.transaction, Networks.TESTNET);
    tx.sign(clientKeypair);
    const signedXdr = tx.toXDR();

    const first = await request(app).post('/api/v1/auth/sep10').send({ transaction: signedXdr });
    expect(first.status).toBe(200);

    const replay = await request(app).post('/api/v1/auth/sep10').send({ transaction: signedXdr });
    expect(replay.status).toBe(401);
  });

  it('rejects a challenge signed by the wrong keypair', async () => {
    const challengeRes = await request(app)
      .get('/api/v1/auth/sep10')
      .query({ account: clientKeypair.publicKey() });

    const tx = TransactionBuilder.fromXDR(challengeRes.body.transaction, Networks.TESTNET);
    tx.sign(wrongKeypair);

    const res = await request(app).post('/api/v1/auth/sep10').send({ transaction: tx.toXDR() });
    expect(res.status).toBe(401);
  });

  it('rejects a challenge built for the wrong home domain', async () => {
    const forged = WebAuth.buildChallengeTx(
      serverKeypair,
      clientKeypair.publicKey(),
      'evil.example',
      300,
      Networks.TESTNET,
      webAuthDomain
    );
    const tx = TransactionBuilder.fromXDR(forged, Networks.TESTNET);
    tx.sign(clientKeypair);

    const res = await request(app).post('/api/v1/auth/sep10').send({ transaction: tx.toXDR() });
    expect(res.status).toBe(401);
  });

  it('rejects an expired SEP-10 challenge transaction', async () => {
    jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
    try {
      const challengeRes = await request(app)
        .get('/api/v1/auth/sep10')
        .query({ account: clientKeypair.publicKey() });

      const tx = TransactionBuilder.fromXDR(challengeRes.body.transaction, Networks.TESTNET);
      tx.sign(clientKeypair);

      jest.advanceTimersByTime(301_000);

      const res = await request(app).post('/api/v1/auth/sep10').send({ transaction: tx.toXDR() });
      expect(res.status).toBe(401);
    } finally {
      jest.useRealTimers();
    }
  });
});
