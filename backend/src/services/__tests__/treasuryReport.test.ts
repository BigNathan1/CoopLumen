import { generateTreasuryReport } from '../treasuryReport';

describe('generateTreasuryReport', () => {
  const base = {
    communityId: '550e8400-e29b-41d4-a716-446655440000',
    communityName: 'Community One',
    account: 'GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR',
    generatedAt: new Date('2026-01-01T00:00:00Z'),
  };

  it('renders a PDF document for an account with balances', async () => {
    const pdf = await generateTreasuryReport({
      ...base,
      balances: [
        { asset_type: 'native', balance: '100.0000000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'COOP',
          asset_issuer: base.account,
          balance: '2500.5000000',
        },
      ],
    });

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.subarray(-6).toString('latin1')).toContain('%%EOF');
  });

  it('renders a PDF document when the account holds no assets', async () => {
    const pdf = await generateTreasuryReport({ ...base, balances: [] });

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
