import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SWRConfig } from 'swr';
import { LocaleProvider } from '@/hooks/useLocale';
import { api, ApiError } from '@/lib/api';
import { useOptionalAuth } from '@/hooks/useAuth';
import { useCommunity } from '@/hooks/useCommunities';
import { useCommunityMembers } from '@/hooks/useCommunityMembers';
import { CommunitySettingsForm } from '../CommunitySettingsForm';
import en from '../../../../messages/en.json';
import sw from '../../../../messages/sw.json';

jest.mock('@/hooks/useAuth');
jest.mock('@/hooks/useCommunities');
jest.mock('@/hooks/useCommunityMembers');
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, api: { ...actual.api, put: jest.fn() } };
});

const mockAuth = useOptionalAuth as jest.MockedFunction<typeof useOptionalAuth>;
const mockCommunity = useCommunity as jest.MockedFunction<typeof useCommunity>;
const mockMembers = useCommunityMembers as jest.MockedFunction<typeof useCommunityMembers>;
const mockPut = api.put as jest.MockedFunction<typeof api.put>;

const ADMIN = `G${'A'.repeat(55)}`;
const MEMBER = `G${'B'.repeat(55)}`;
const text = en.communitySettings;

function swr(data: unknown, overrides: Record<string, unknown> = {}) {
  return {
    data,
    error: undefined,
    isLoading: false,
    isValidating: false,
    mutate: jest.fn(),
    ...overrides,
  } as never;
}

function setup({
  address = ADMIN,
  authenticated = true,
  settings = { ltvLimit: 0.5, inviteMode: 'request', votingPeriodDays: 7 } as Record<
    string,
    unknown
  >,
  members = [
    { stellar_address: ADMIN, role: 'admin', joined_at: '2026-01-01T00:00:00Z' },
    { stellar_address: MEMBER, role: 'member', joined_at: '2026-01-02T00:00:00Z' },
  ],
  communityState = {},
  membersState = {},
}: {
  address?: string;
  authenticated?: boolean;
  settings?: Record<string, unknown>;
  members?: unknown[];
  communityState?: Record<string, unknown>;
  membersState?: Record<string, unknown>;
} = {}) {
  mockAuth.mockReturnValue({ isAuthenticated: authenticated, address } as never);
  mockCommunity.mockReturnValue(swr({ id: 'c1', name: 'Eco', settings }, communityState));
  mockMembers.mockReturnValue(swr(members, membersState));
}

function renderForm(locale: 'en' | 'sw' = 'en') {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <LocaleProvider defaultLocale={locale}>
        <CommunitySettingsForm communityId="c1" />
      </LocaleProvider>
    </SWRConfig>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('CommunitySettingsForm', () => {
  describe('loading state', () => {
    it('shows a status while the community is loading and no form yet', () => {
      setup({ communityState: { isLoading: true, data: undefined } });
      renderForm();

      expect(screen.getByRole('status')).toHaveTextContent(text.loading);
      expect(screen.queryByRole('button', { name: text.save })).not.toBeInTheDocument();
    });

    it('shows a status while the member list is loading', () => {
      setup({ membersState: { isLoading: true, data: undefined } });
      renderForm();

      expect(screen.getByRole('status')).toHaveTextContent(text.loading);
    });
  });

  describe('access', () => {
    it('hides the form from a member who is not an admin', () => {
      setup({ address: MEMBER });
      renderForm();

      expect(screen.getByText(text.adminOnly)).toBeInTheDocument();
      expect(screen.queryByLabelText(text.ltvLimit)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: text.save })).not.toBeInTheDocument();
    });

    it('hides the form from a treasurer', () => {
      setup({
        members: [{ stellar_address: ADMIN, role: 'treasurer', joined_at: '2026-01-01T00:00:00Z' }],
      });
      renderForm();

      expect(screen.getByText(text.adminOnly)).toBeInTheDocument();
    });

    it('asks a signed-out visitor to connect a wallet', () => {
      setup({ authenticated: false });
      renderForm();

      expect(screen.getByText(text.connectWallet)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: text.save })).not.toBeInTheDocument();
    });
  });

  describe('load error', () => {
    it('shows the error with a retry that reloads both requests', async () => {
      const user = userEvent.setup();
      const communityMutate = jest.fn();
      const membersMutate = jest.fn();
      setup({
        communityState: {
          error: new Error('Network down'),
          data: undefined,
          mutate: communityMutate,
        },
        membersState: { mutate: membersMutate },
      });
      renderForm();

      expect(screen.getByRole('alert')).toHaveTextContent(text.loadError);
      expect(screen.getByRole('alert')).toHaveTextContent('Network down');

      await user.click(screen.getByRole('button', { name: en.common.retry }));
      expect(communityMutate).toHaveBeenCalled();
      expect(membersMutate).toHaveBeenCalled();
    });
  });

  describe('success path', () => {
    it('shows the current settings and saves only the supported keys that are set', async () => {
      const user = userEvent.setup();
      mockPut.mockResolvedValue({ id: 'c1' });
      setup();
      renderForm();

      expect(screen.getByLabelText(text.ltvLimit)).toHaveValue(0.5);
      expect(screen.getByLabelText(text.inviteMode)).toHaveValue('request');
      expect(screen.getByLabelText(text.votingPeriodDays)).toHaveValue(7);
      expect(screen.getByLabelText(text.quorum)).toHaveValue(null);

      await user.clear(screen.getByLabelText(text.ltvLimit));
      await user.type(screen.getByLabelText(text.ltvLimit), '0.65');
      await user.selectOptions(screen.getByLabelText(text.inviteMode), 'open');
      await user.type(screen.getByLabelText(text.threshold), '3');
      await user.click(screen.getByRole('button', { name: text.save }));

      await waitFor(() =>
        expect(mockPut).toHaveBeenCalledWith('/api/v1/communities/c1', {
          settings: { ltvLimit: 0.65, inviteMode: 'open', threshold: 3, votingPeriodDays: 7 },
        })
      );
      expect(await screen.findByText(text.saved)).toBeInTheDocument();
    });

    it('omits a blank field and an unset invite mode', async () => {
      const user = userEvent.setup();
      mockPut.mockResolvedValue({});
      setup({ settings: {} });
      renderForm();

      await user.type(screen.getByLabelText(text.quorum), '0.6');
      await user.click(screen.getByRole('button', { name: text.save }));

      await waitFor(() =>
        expect(mockPut).toHaveBeenCalledWith('/api/v1/communities/c1', {
          settings: { quorum: 0.6 },
        })
      );
    });

    it('disables the button and shows progress while saving', async () => {
      const user = userEvent.setup();
      let resolve: (value: unknown) => void = () => {};
      mockPut.mockReturnValue(new Promise((r) => (resolve = r)) as never);
      setup();
      renderForm();

      await user.click(screen.getByRole('button', { name: text.save }));

      const busy = await screen.findByRole('button', { name: text.saving });
      expect(busy).toBeDisabled();
      expect(busy).toHaveAttribute('aria-busy', 'true');

      resolve({});
      expect(await screen.findByText(text.saved)).toBeInTheDocument();
    });
  });

  describe('error path', () => {
    it('shows the server message when the save is rejected', async () => {
      const user = userEvent.setup();
      mockPut.mockRejectedValue(
        new ApiError('quorum must be less than or equal to 1', { status: 400, details: [] })
      );
      setup();
      renderForm();

      await user.click(screen.getByRole('button', { name: text.save }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'quorum must be less than or equal to 1'
      );
      expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
    });

    it('falls back to a generic message for an unexpected failure', async () => {
      const user = userEvent.setup();
      mockPut.mockRejectedValue('boom');
      setup();
      renderForm();

      await user.click(screen.getByRole('button', { name: text.save }));

      expect(await screen.findByRole('alert')).toHaveTextContent(text.saveError);
    });

    it('rejects out-of-range and fractional values without calling the API', async () => {
      const user = userEvent.setup();
      setup({ settings: {} });
      renderForm();

      await user.type(screen.getByLabelText(text.ltvLimit), '1.5');
      await user.type(screen.getByLabelText(text.threshold), '2.5');
      await user.type(screen.getByLabelText(text.loanLimit), '-3');
      await user.click(screen.getByRole('button', { name: text.save }));

      expect(await screen.findByText('Enter a value between 0 and 1.')).toBeInTheDocument();
      expect(screen.getByText('Enter a whole number.')).toBeInTheDocument();
      expect(screen.getByText('Enter a value of at least 0.')).toBeInTheDocument();
      expect(mockPut).not.toHaveBeenCalled();
      expect(screen.getByLabelText(text.ltvLimit)).toHaveAttribute('aria-invalid', 'true');
    });
  });

  describe('translations', () => {
    it('renders the Swahili catalog', () => {
      setup();
      renderForm('sw');

      expect(screen.getByLabelText(sw.communitySettings.ltvLimit)).toBeInTheDocument();
      expect(
        within(screen.getByRole('form')).getByRole('button', { name: sw.communitySettings.save })
      ).toBeInTheDocument();
    });
  });
});
