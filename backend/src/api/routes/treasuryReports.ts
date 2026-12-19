
import { Router } from 'express';
import { db } from '../../db';
import { StellarService } from '../../contracts/stellar';
import { requireAuth, requireRole } from '../middleware/auth';
import { validateParams } from '../middleware/validate';
import { communityIdParamsSchema } from '../schemas/community';
import {
  generateTreasuryReport,
  type TreasuryReportBalance,
} from '../../services/treasuryReport';

interface TreasuryCommunity {
  id: string;
  name: string;
  issuer_public_key: string;
}

export const treasuryReportsRouter: Router = Router();

treasuryReportsRouter.get(
  '/:id/treasury/report',
  requireAuth,
  validateParams(communityIdParamsSchema),
  requireRole(['admin', 'treasurer']),
  async (req, res, next) => {
    try {
      const [community] = await db.query<TreasuryCommunity>(
        `SELECT id, name, issuer_public_key
         FROM communities
         WHERE id = $1 AND deleted_at IS NULL`,
        [req.params.id]
      );

      if (!community) {
        res.status(404).json({
          data: null,
          error: 'Community not found',
        });
        return;
      }

      const balances = await StellarService.getAccountBalance(
        community.issuer_public_key
      ) as TreasuryReportBalance[];

      const pdf = await generateTreasuryReport({
        communityId: community.id,
        communityName: community.name,
        account: community.issuer_public_key,
        balances,
        generatedAt: new Date(),
      });

      const filename = `cooplumen-treasury-${community.id}.pdf`;

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}"`
      );
      res.setHeader('Content-Length', pdf.length);
      res.setHeader('Cache-Control', 'private, no-store');

      res.status(200).send(pdf);
    } catch (error) {
      next(error);
    }
  }
);
