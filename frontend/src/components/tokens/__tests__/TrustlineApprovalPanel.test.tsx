import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { requestRaw } from '@/lib/api';
import { TrustlineApprovalPanel } from '../TrustlineApprovalPanel';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, requestRaw: jest.fn() };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;
const ISSUER = `G${'A'.repeat(55)}`;
const MEMBER = `G${'B'.repeat(55)}`;

describe('TrustlineApprovalPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading skeleton while trustline status loads', () => {
    render(
      <TrustlineApprovalPanel assetCode="COOP" issuerPublicKey={ISSUER} isAdmin={false} isLoading />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading trustline status');
  });

  it('shows a pending approval state to a member whose trustline is unauthorized', () => {
    render(
      <TrustlineApprovalPanel
        assetCode="COOP"
        issuerPublicKey={ISSUER}
        isAdmin={false}
        memberTrustlineAuthorized={false}
      />
    );
    expect(screen.getByText('Pending approval')).toBeInTheDocument();
    expect(screen.getByText('Trustline pending approval')).toBeInTheDocument();
  });

  it('lets an admin approve a pending trustline and invokes onBuiltXdr', async () => {
    const onBuiltXdr = jest.fn().mockResolvedValue(undefined);
    mockRequestRaw.mockResolvedValue({ data: { xdr: 'unsigned-flags-xdr' } });

    render(
      <TrustlineApprovalPanel
        communityId="comm-1"
        assetCode="COOP"
        issuerPublicKey={ISSUER}
        isAdmin
        pendingTrustlines={[{ trustorPublicKey: MEMBER, isAuthorized: false }]}
        onBuiltXdr={onBuiltXdr}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve trustline' }));

    await waitFor(() => {
      expect(screen.getByText(`Approval prepared for ${MEMBER}.`)).toBeInTheDocument();
    });
    expect(onBuiltXdr).toHaveBeenCalledWith('unsigned-flags-xdr', MEMBER);
    expect(mockRequestRaw).toHaveBeenCalledWith('POST', '/api/v1/trustlines/build-flags', {
      auth: true,
      body: {
        communityId: 'comm-1',
        issuerPublicKey: ISSUER,
        trustorPublicKey: MEMBER,
        assetCode: 'COOP',
        authorized: true,
      },
    });
  });

  it('shows an error alert when building the approval transaction fails', async () => {
    mockRequestRaw.mockRejectedValue(new Error('Horizon unavailable'));

    render(
      <TrustlineApprovalPanel
        assetCode="COOP"
        issuerPublicKey={ISSUER}
        isAdmin
        pendingTrustlines={[{ trustorPublicKey: MEMBER, isAuthorized: false }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Approve trustline' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Horizon unavailable');
    });
  });
});
