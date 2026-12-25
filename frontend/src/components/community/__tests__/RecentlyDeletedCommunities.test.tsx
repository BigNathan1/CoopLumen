import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecentlyDeletedCommunities } from '../RecentlyDeletedCommunities';
import * as deletedHook from '@/hooks/useDeletedCommunities';
import * as authHook from '@/hooks/useAuth';

jest.mock('@/hooks/useDeletedCommunities');
jest.mock('@/hooks/useAuth');

const useDeleted = deletedHook.useDeletedCommunities as jest.Mock;
const useRestore = deletedHook.useRestoreCommunity as jest.Mock;
const useOptionalAuth = authHook.useOptionalAuth as jest.Mock;

const community = {
  id: 'c1',
  name: 'Savers Circle',
  deleted_at: '2026-12-01T00:00:00.000Z',
  deleted_by: 'G' + 'A'.repeat(55),
  restorable_until: '2026-12-31T00:00:00.000Z',
};

function setup({
  signedIn = true,
  deleted = { data: [community], error: undefined, isLoading: false },
  restore = jest.fn().mockResolvedValue(true),
  restoreState = { restoringId: null, error: null },
}: Record<string, unknown> = {}) {
  useOptionalAuth.mockReturnValue({ isAuthenticated: signedIn });
  useDeleted.mockReturnValue(deleted);
  useRestore.mockReturnValue({ restore, ...(restoreState as object) });
  return { restore: restore as jest.Mock };
}

describe('RecentlyDeletedCommunities', () => {
  it('asks signed-out visitors to connect and does not request the list', () => {
    setup({ signedIn: false });
    render(<RecentlyDeletedCommunities />);

    expect(screen.getByText(/connect your wallet/i)).toBeInTheDocument();
    expect(useDeleted).toHaveBeenCalledWith(false);
  });

  it('lists deleted communities with a restore button', () => {
    setup();
    render(<RecentlyDeletedCommunities />);

    expect(screen.getByText('Savers Circle')).toBeInTheDocument();
    expect(screen.getByText(/Restorable until/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore Savers Circle' })).toBeEnabled();
  });

  it('restores the chosen community', async () => {
    const { restore } = setup();
    render(<RecentlyDeletedCommunities />);

    await userEvent.click(screen.getByRole('button', { name: 'Restore Savers Circle' }));

    expect(restore).toHaveBeenCalledWith('c1');
  });

  it('shows an empty state when nothing can be restored', () => {
    setup({ deleted: { data: [], error: undefined, isLoading: false } });
    render(<RecentlyDeletedCommunities />);

    expect(screen.getByText('Nothing to restore')).toBeInTheDocument();
  });

  it('shows a load error', () => {
    setup({ deleted: { data: undefined, error: new Error('boom'), isLoading: false } });
    render(<RecentlyDeletedCommunities />);

    expect(screen.getByRole('alert')).toHaveTextContent('boom');
  });

  it('shows a restore failure such as an elapsed grace period', () => {
    setup({ restoreState: { restoringId: null, error: 'Restore period of 30 days has elapsed' } });
    render(<RecentlyDeletedCommunities />);

    expect(screen.getByRole('alert')).toHaveTextContent('Restore period of 30 days has elapsed');
  });

  it('disables restore buttons while one restore is in flight', () => {
    setup({ restoreState: { restoringId: 'c1', error: null } });
    render(<RecentlyDeletedCommunities />);

    expect(screen.getByRole('button', { name: 'Restore Savers Circle' })).toBeDisabled();
  });
});
