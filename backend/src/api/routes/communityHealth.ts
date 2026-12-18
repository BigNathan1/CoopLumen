import { Router } from 'express';
import { z } from 'zod';
import { getCommunityHealth } from '../../services/communityHealth';

export const communityHealthRouter: Router = Router();

const paramsSchema = z.object({
  communityId: z.string().uuid(),
});

/**
 * GET /api/v1/communities/:communityId/health
 *
 * Returns the calculated community health score and its
 * underlying activity, repayment and participation metrics.
 */
communityHealthRouter.get('/:communityId/health', async (req, res, next) => {
  const parsed = paramsSchema.safeParse(req.params);

  if (!parsed.success) {
    res.status(400).json({
      data: null,
      error: 'Invalid community ID',
      meta: {
        errors: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });

    return;
  }

  try {
    const health = await getCommunityHealth(parsed.data.communityId);

    if (!health) {
      res.status(404).json({
        data: null,
        error: 'Community not found',
      });

      return;
    }

    res.json({
      data: health,
    });
  } catch (error) {
    next(error);
  }
});
