import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IErrorState, ISuccessResult, WidgetProps } from '@worldcoin/idkit';
import { WorldIdVerification } from '@/components/profile/WorldIdVerification';
import { ApiError, verifyWorldId } from '@/lib/api';

const MOCK_PROOF: ISuccessResult = {
  proof: '0x1234abcd',
  merkle_root: '0x5678ef01',
  nullifier_hash: '0x9abc2345',
  verification_level: 'orb' as ISuccessResult['verification_level'],
};

let lastWidgetProps: WidgetProps | null = null;
let widgetBehavior: 'verify' | 'error' | 'error-no-message' = 'verify';

jest.mock('@worldcoin/idkit', () => ({
  VerificationLevel: {
    Orb: 'orb',
    Device: 'device',
  },
  IDKitWidget: (props: WidgetProps) => {
    lastWidgetProps = props;
    const open = () => {
      if (widgetBehavior === 'error') {
        void props.onError?.({
          code: 'verification_rejected' as IErrorState['code'],
          message: 'Verification was cancelled in World App.',
        });
        return;
      }
      if (widgetBehavior === 'error-no-message') {
        void props.onError?.({
          code: 'generic_error' as IErrorState['code'],
        });
        return;
      }
      void Promise.resolve(props.handleVerify?.(MOCK_PROOF))
        .then(() => {
          void props.onSuccess(MOCK_PROOF);
        })
        .catch(() => {
          // Real IDKitWidget catches errors thrown by handleVerify and displays
          // them inside the modal instead of calling onSuccess.
        });
    };

    return props.children ? props.children({ open }) : null;
  },
}));

jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  verifyWorldId: jest.fn(),
}));

const mockVerifyWorldId = verifyWorldId as jest.Mock;

const PUBLIC_KEY = `G${'A'.repeat(55)}`;
const APP_ID = 'app_staging_1234567890abcdef';
const ACTION = 'verify-personhood';

const ORIGINAL_ENV = process.env;

beforeEach(() => {
  jest.resetAllMocks();
  lastWidgetProps = null;
  widgetBehavior = 'verify';
  process.env = {
    ...ORIGINAL_ENV,
    NEXT_PUBLIC_WORLD_ID_APP_ID: APP_ID,
    NEXT_PUBLIC_WORLD_ID_ACTION: ACTION,
  };
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe('WorldIdVerification', () => {
  describe('feature flag', () => {
    it('renders nothing when World ID env vars are not set', () => {
      delete process.env.NEXT_PUBLIC_WORLD_ID_APP_ID;
      delete process.env.NEXT_PUBLIC_WORLD_ID_ACTION;

      const { container } = render(<WorldIdVerification address={PUBLIC_KEY} worldId={null} />);
      expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when only app id is set', () => {
      delete process.env.NEXT_PUBLIC_WORLD_ID_ACTION;

      const { container } = render(<WorldIdVerification address={PUBLIC_KEY} worldId={null} />);
      expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when app id does not start with app_', () => {
      process.env.NEXT_PUBLIC_WORLD_ID_APP_ID = 'invalid_id';

      const { container } = render(<WorldIdVerification address={PUBLIC_KEY} worldId={null} />);
      expect(container).toBeEmptyDOMElement();
    });
  });

  describe('status display', () => {
    it('shows a loading skeleton while initial status is loading', () => {
      render(<WorldIdVerification address={PUBLIC_KEY} worldId={undefined} isStatusLoading />);

      expect(screen.getByRole('heading', { level: 2, name: 'World ID' })).toBeInTheDocument();
      expect(screen.getByText('Loading World ID status')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Verify with World ID' })
      ).not.toBeInTheDocument();
    });

    it('shows verified status and verification level when already verified', () => {
      render(
        <WorldIdVerification
          address={PUBLIC_KEY}
          worldId={{
            verified: true,
            verifiedAt: '2026-03-01T12:00:00.000Z',
            verificationLevel: 'device',
          }}
        />
      );

      expect(screen.getByText('World ID verified')).toBeInTheDocument();
      expect(screen.getByText('Verification level')).toBeInTheDocument();
      expect(screen.getByText('Device')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Verify with World ID' })
      ).not.toBeInTheDocument();
    });
  });

  describe('verification flow', () => {
    it('configures IDKitWidget from env and submits the proof to the backend on success', async () => {
      const onVerified = jest.fn();
      mockVerifyWorldId.mockResolvedValueOnce({
        address: PUBLIC_KEY,
        verified: true,
        verifiedAt: '2026-03-10T09:00:00.000Z',
        verificationLevel: 'orb',
      });

      render(
        <WorldIdVerification
          address={PUBLIC_KEY}
          worldId={{ verified: false, verifiedAt: null, verificationLevel: null }}
          onVerified={onVerified}
        />
      );

      expect(lastWidgetProps).toMatchObject({
        app_id: APP_ID,
        action: ACTION,
        signal: PUBLIC_KEY,
        verification_level: 'device',
      });

      await userEvent.click(screen.getByRole('button', { name: 'Verify with World ID' }));

      await waitFor(() => {
        expect(screen.getByText('World ID verified')).toBeInTheDocument();
      });

      expect(mockVerifyWorldId).toHaveBeenCalledWith({
        app_id: APP_ID,
        action: ACTION,
        signal: PUBLIC_KEY,
        proof: MOCK_PROOF.proof,
        merkle_root: MOCK_PROOF.merkle_root,
        nullifier_hash: MOCK_PROOF.nullifier_hash,
        verification_level: MOCK_PROOF.verification_level,
      });
      expect(screen.getByText('Orb')).toBeInTheDocument();
      expect(onVerified).toHaveBeenCalledWith({
        address: PUBLIC_KEY,
        verified: true,
        verifiedAt: '2026-03-10T09:00:00.000Z',
        verificationLevel: 'orb',
      });
    });

    it('shows a loading state while the proof is being verified by the backend', async () => {
      let resolveVerify!: (value: {
        address: string;
        verified: boolean;
        verifiedAt: string;
        verificationLevel: string;
      }) => void;

      mockVerifyWorldId.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveVerify = resolve;
        })
      );

      render(
        <WorldIdVerification
          address={PUBLIC_KEY}
          worldId={{ verified: false, verifiedAt: null, verificationLevel: null }}
        />
      );

      await userEvent.click(screen.getByRole('button', { name: 'Verify with World ID' }));

      const button = screen.getByRole('button', { name: /Verifying/ });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByText('Verifying World ID proof')).toBeInTheDocument();

      resolveVerify({
        address: PUBLIC_KEY,
        verified: true,
        verifiedAt: '2026-03-10T09:00:00.000Z',
        verificationLevel: 'orb',
      });

      await waitFor(() => {
        expect(screen.getByText('World ID verified')).toBeInTheDocument();
      });
      expect(screen.getByText('Orb')).toBeInTheDocument();
    });

    it('shows an error alert when backend verification fails', async () => {
      const onVerified = jest.fn();
      mockVerifyWorldId.mockRejectedValueOnce(
        new ApiError('This World ID has already been used to verify another account', {
          status: 409,
        })
      );

      render(
        <WorldIdVerification
          address={PUBLIC_KEY}
          worldId={{ verified: false, verifiedAt: null, verificationLevel: null }}
          onVerified={onVerified}
        />
      );

      await userEvent.click(screen.getByRole('button', { name: 'Verify with World ID' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'This World ID has already been used to verify another account'
      );
      expect(onVerified).not.toHaveBeenCalled();

      // Button is re-enabled after failure so the user can retry.
      expect(screen.getByRole('button', { name: 'Verify with World ID' })).toBeEnabled();
    });

    it('shows an error alert when the widget reports an error', async () => {
      widgetBehavior = 'error';

      render(
        <WorldIdVerification
          address={PUBLIC_KEY}
          worldId={{ verified: false, verifiedAt: null, verificationLevel: null }}
        />
      );

      await userEvent.click(screen.getByRole('button', { name: 'Verify with World ID' }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Verification was cancelled in World App.'
      );
      expect(mockVerifyWorldId).not.toHaveBeenCalled();
    });

    it('uses a fallback message when the widget reports an error without a message', async () => {
      widgetBehavior = 'error-no-message';

      render(
        <WorldIdVerification
          address={PUBLIC_KEY}
          worldId={{ verified: false, verifiedAt: null, verificationLevel: null }}
        />
      );

      await userEvent.click(screen.getByRole('button', { name: 'Verify with World ID' }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        'World ID verification could not be completed.'
      );
    });
  });
});
