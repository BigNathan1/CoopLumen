import { Router } from 'express';

import { authRouter } from './auth';
import { communityRouter } from './communities';
import { communityHealthRouter } from './communityHealth';
import { tokenRouter } from './tokens';
import { balanceRouter } from './balances';
import { loanRouter } from './loans';
import { reputationRouter } from './reputation';
import { transactionRouter } from './transactions';
import { feeRouter } from './fees';
import { webhookRouter } from './webhooks';
import { pricesRouter } from './prices';
import { trustlineRouter } from './trustlines';
import { accountsRouter } from './accounts';
import { multisigRouter } from './multisig';
import { batchRouter } from './batch';
import { streamRouter } from './stream';
import { kycRouter } from './kyc';
import { apiKeysRouter } from './apiKeys';
import { accountRouter } from './account';
import { proposalRouter } from './proposals';
import { analyticsRouter } from './analytics';

import {
  apiLimiter,
  apiSlowDown,
  authLimiter,
  authSlowDown,
  tokenLimiter,
  tokenSlowDown,
} from '../middleware/rateLimit';

/**
 * Combined API router.
 * Mounted under /api/v1 in app.ts.
 */
export const apiRouter: Router = Router();

// Webhooks use their own HMAC authentication.
apiRouter.use('/webhooks', webhookRouter);

// API-wide protection.
apiRouter.use(apiSlowDown, apiLimiter);

// Authentication.
apiRouter.use('/auth', authSlowDown, authLimiter, authRouter);

// Community health must be registered before the
// general community router.
apiRouter.use('/communities', communityHealthRouter);

apiRouter.use('/communities', communityRouter);

// Tokens.
apiRouter.use('/tokens', tokenSlowDown, tokenLimiter, tokenRouter);

// Balances and lending.
apiRouter.use('/balances', balanceRouter);
apiRouter.use('/loans', loanRouter);

// Reputation.
apiRouter.use('/reputation', reputationRouter);

// Transactions.
apiRouter.use('/transactions', transactionRouter);

// Fees and pricing.
apiRouter.use('/fees', feeRouter);
apiRouter.use('/prices', pricesRouter);

// Trustlines and accounts.
apiRouter.use('/trustlines', trustlineRouter);
apiRouter.use('/accounts', accountsRouter);

// Governance and multisig.
apiRouter.use('/multisig', multisigRouter);
apiRouter.use('/batch', batchRouter);
apiRouter.use('/stream', streamRouter);
apiRouter.use('/proposals', proposalRouter);

// Compliance.
apiRouter.use('/kyc', kycRouter);
apiRouter.use('/api-keys', apiKeysRouter);

// Account and analytics.
apiRouter.use('/account', accountRouter);
apiRouter.use('/analytics', analyticsRouter);
