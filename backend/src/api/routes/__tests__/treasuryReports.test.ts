import request from 'supertest';
import app from '../../../app';
import { db } from '../../../db';
import { StellarService } from '../../../contracts/stellar';
import { generateTreasuryReport } from '../../../services/treasuryReport';

jest.mock('../../../db', () => ({
  db: {
    query: jest.fn(),
  },
}));

jest.mock('../../../contracts/stellar', () => ({
  StellarService: {
    getAccountBalance: jest.fn(),
  },
}));

jest.mock('../../../services/treasuryReport', () => ({
  generateTreasuryReport: jest.fn(),
}));

// Role checks are switchable so a test can exercise the 403 path; the roles the
// route asks for are recorded so the admin/treasurer restriction is asserted.
interface RoleState {
  allowed: boolean;
  requested: string[][];
}

jest.mock('../../middleware/auth', () => {
  const roleState: RoleState = { allowed: true, requested: [] };
  return {
    ...jest.requireActual<Record<string, unknown>>('../../middleware/auth'),
    roleState,
    requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
    requireRole: (roles: string[]) => {
      roleState.requested.push([...roles]);
      return (
        _req: unknown,
        res: { status: (code: number) => { json: (body: unknown) => void } },
        next: () => void
      ) => {
        if (roleState.allowed) {
          next();
          return;
        }
        res.status(403).json({ data: null, error: 'Insufficient community role' });
      };
    },
  };
});

const mockRoleState = jest.requireMock<{ roleState: RoleState }>('../../middleware/auth').roleState;

const mockDb = db as jest.Mocked<typeof db>;
const mockStellar = StellarService as jest.Mocked<typeof StellarService>;
const mockGenerateReport = jest.mocked(generateTreasuryReport);

const communityId = '550e8400-e29b-41d4-a716-446655440000';

const community = {
  id: communityId,
  name: 'Community One',
  issuer_public_key: 'GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR',
};

beforeEach(() => {
  jest.resetAllMocks();
  mockRoleState.allowed = true;
});

describe('GET /api/v1/communities/:id/treasury/report', () => {
  it('rejects an invalid community UUID', async () => {
    const response = await request(app).get('/api/v1/communities/invalid-id/treasury/report');

    expect(response.status).toBe(400);
    expect(response.body.data).toBeNull();
    expect(response.body.error).toBe('Validation failed');
    expect(response.body.meta.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'id',
        }),
      ])
    );
  });

  it('returns 404 when the community does not exist', async () => {
    mockDb.query.mockResolvedValueOnce([]);

    const response = await request(app).get(`/api/v1/communities/${communityId}/treasury/report`);

    expect(response.status).toBe(404);
    expect(response.body.data).toBeNull();
    expect(response.body.error).toBe('Community not found');
  });

  it('generates and returns a PDF report', async () => {
    const pdfBuffer = Buffer.from('%PDF-1.4 test document');

    mockDb.query.mockResolvedValueOnce([community]);

    mockStellar.getAccountBalance.mockResolvedValueOnce([
      {
        asset_type: 'native',
        balance: '100.0000000',
      },
    ] as never);

    mockGenerateReport.mockResolvedValueOnce(pdfBuffer);

    const response = await request(app).get(`/api/v1/communities/${communityId}/treasury/report`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.headers['content-disposition']).toContain('attachment');

    expect(mockGenerateReport).toHaveBeenCalledWith(
      expect.objectContaining({
        communityId,
        communityName: community.name,
        account: community.issuer_public_key,
      })
    );
  });

  it('returns the standard error response when report generation fails', async () => {
    mockDb.query.mockResolvedValueOnce([community]);

    mockStellar.getAccountBalance.mockResolvedValueOnce([] as never);

    mockGenerateReport.mockRejectedValueOnce(new Error('PDF generation failed'));

    const response = await request(app).get(`/api/v1/communities/${communityId}/treasury/report`);

    expect(response.status).toBe(500);
    expect(response.body.data).toBeNull();
    expect(response.body.error).toBe('Internal server error');
  });

  it('restricts the report to community admins and treasurers', async () => {
    expect(mockRoleState.requested).toContainEqual(['admin', 'treasurer']);

    mockRoleState.allowed = false;

    const response = await request(app).get(`/api/v1/communities/${communityId}/treasury/report`);

    expect(response.status).toBe(403);
    expect(response.body.data).toBeNull();
    expect(mockGenerateReport).not.toHaveBeenCalled();
  });
});
