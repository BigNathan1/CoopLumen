import { Request, Response, Router } from 'express';
import { buildUnsignedSetTrustlineFlags, buildUnsignedTrustline } from '../../contracts/trustlines';
import { buildTrustlineFlagsSchema, buildTrustlineSchema } from '../schemas/trustline';
import { requireAuth, requireRole } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { mapHorizonError } from '../utils/horizonError';

export const trustlineRouter = Router();

/** Build a changeTrust transaction for signing by the account's wallet. */
trustlineRouter.post('/build', async (req: Request, res: Response): Promise<void> => {
  const parsed = buildTrustlineSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      data: null,
      meta: {
        errors: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      error: 'Validation failed',
    });
    return;
  }

  try {
    const xdr = await buildUnsignedTrustline(parsed.data);
    res.status(200).json({ data: { xdr } });
  } catch (error) {
    const mapped = mapHorizonError(error);
    res.status(mapped.status).json({ data: null, error: mapped.message });
  }
});

/**
 * POST /api/v1/trustlines/build-flags
 * Builds an unsigned `setTrustLineFlags` transaction so a community admin or
 * treasurer can approve or revoke a member's trustline on an AUTH_REQUIRED asset.
 */
trustlineRouter.post(
  '/build-flags',
  requireAuth,
  validateBody(buildTrustlineFlagsSchema),
  requireRole(['admin', 'treasurer']),
  async (req: Request, res: Response): Promise<void> => {
    const {
      issuerPublicKey,
      trustorPublicKey,
      assetCode,
      authorized,
      authorizedToMaintainLiabilities,
      clawbackEnabled,
    } = req.body as {
      issuerPublicKey: string;
      trustorPublicKey: string;
      assetCode: string;
      authorized?: boolean;
      authorizedToMaintainLiabilities?: boolean;
      clawbackEnabled?: boolean;
    };

    try {
      const xdr = await buildUnsignedSetTrustlineFlags({
        issuerPublicKey,
        trustorPublicKey,
        assetCode,
        flags: {
          ...(authorized !== undefined && { authorized }),
          ...(authorizedToMaintainLiabilities !== undefined && {
            authorizedToMaintainLiabilities,
          }),
          ...(clawbackEnabled !== undefined && { clawbackEnabled }),
        },
      });
      res.status(200).json({ data: { xdr } });
    } catch (error) {
      const mapped = mapHorizonError(error);
      res.status(mapped.status).json({ data: null, error: mapped.message });
    }
  }
);
