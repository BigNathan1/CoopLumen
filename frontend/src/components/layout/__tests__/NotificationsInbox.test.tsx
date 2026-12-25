import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LocaleProvider } from '@/hooks/useLocale';
import { useWallet } from '@/hooks/useWallet';
import { useNotifications, type Notification } from '@/hooks/useNotifications';
import { NotificationsInbox } from '../NotificationsInbox';

jest.mock('@/hooks/useWallet');
jest.mock('@/hooks/useNotifications', () => ({
  ...jest.requireActual('@/hooks/useNotifications'),
  useNotifications: jest.fn(),
}));

const mockUseWallet = useWallet as jest.MockedFunction<typeof useWallet>;
const mockUseNotifications = useNotifications as jest.MockedFunction<typeof useNotifications>;

const markRead = jest.fn();
const markAllRead = jest.fn();
const refresh = jest.fn();

function makeNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'n1',
    stellar_address: 'GABC',
    community_id: 'c1',
    type: 'loan_funded',
    title: 'Loan funded',
    body: 'Your loan has been funded',
    metadata: { loan_id: 'l1' },
    read_at: null,
    created_at: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

function setHook(overrides: Partial<ReturnType<typeof useNotifications>> = {}) {
  const notifications = overrides.notifications ?? [];
  mockUseNotifications.mockReturnValue({
    notifications,
    unreadCount: notifications.filter((n) => n.read_at === null).length,
    available: true,
    isLoading: false,
    isValidating: false,
    error: undefined,
    actionError: null,
    markingAll: false,
    markRead,
    markAllRead,
    refresh,
    ...overrides,
  });
}

function setWallet(connected: boolean) {
  mockUseWallet.mockReturnValue({ connected } as unknown as ReturnType<typeof useWallet>);
}

function renderInbox() {
  return render(
    <LocaleProvider>
      <NotificationsInbox />
    </LocaleProvider>
  );
}

describe('NotificationsInbox', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setWallet(true);
    setHook();
  });

  it('renders nothing when no wallet is connected', () => {
    setWallet(false);
    const { container } = renderInbox();
    expect(container).toBeEmptyDOMElement();
    expect(mockUseNotifications).not.toHaveBeenCalled();
  });

  it('shows an unread badge and labels the bell for screen readers', () => {
    setHook({ notifications: [makeNotification(), makeNotification({ id: 'n2' })] });
    renderInbox();

    expect(
      screen.getByRole('button', { name: 'Open notifications, 2 unread' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('2');
  });

  it('caps the badge at 99+', () => {
    const many = Array.from({ length: 120 }, (_, i) => makeNotification({ id: `n${i}` }));
    setHook({ notifications: many });
    renderInbox();
    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('99+');
  });

  it('omits the badge when everything is read', () => {
    setHook({ notifications: [makeNotification({ read_at: '2026-01-02T00:00:00Z' })] });
    renderInbox();
    expect(screen.queryByTestId('notifications-badge')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open notifications' })).toBeInTheDocument();
  });

  it('lists notifications with links to their loan, proposal and community', async () => {
    setHook({
      notifications: [
        makeNotification(),
        makeNotification({
          id: 'n2',
          type: 'proposal_created',
          title: 'New proposal',
          metadata: { proposalId: 'p9' },
        }),
        makeNotification({ id: 'n3', type: 'member_added', title: 'Welcome', metadata: null }),
      ],
    });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));

    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Loan funded/ })).toHaveAttribute(
      'href',
      '/communities/c1/loans?loan=l1'
    );
    expect(screen.getByRole('link', { name: /New proposal/ })).toHaveAttribute(
      'href',
      '/communities/c1/governance?proposal=p9'
    );
    expect(screen.getByRole('link', { name: /Welcome/ })).toHaveAttribute(
      'href',
      '/communities/c1/members'
    );
  });

  it('marks an unread item read when opened and closes the panel', async () => {
    setHook({ notifications: [makeNotification()] });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));
    await userEvent.click(screen.getByRole('link', { name: /Loan funded/ }));

    expect(markRead).toHaveBeenCalledWith('n1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not re-mark an already read item', async () => {
    setHook({ notifications: [makeNotification({ read_at: '2026-01-02T00:00:00Z' })] });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));
    await userEvent.click(screen.getByRole('link', { name: /Loan funded/ }));
    expect(markRead).not.toHaveBeenCalled();
  });

  it('marks all read, and disables the action when nothing is unread', async () => {
    setHook({ notifications: [makeNotification()] });
    const { unmount } = renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(markAllRead).toHaveBeenCalledTimes(1);
    unmount();

    setHook({ notifications: [makeNotification({ read_at: '2026-01-02T00:00:00Z' })] });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  });

  it('shows a loading state while the first fetch is in flight', async () => {
    setHook({ isLoading: true });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));

    expect(screen.getByRole('status')).toHaveTextContent('Loading notifications');
    expect(screen.queryByText('You have no notifications')).not.toBeInTheDocument();
  });

  it('shows an error with a retry action when loading fails', async () => {
    setHook({ error: new Error('boom') });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load notifications.');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed mark-read action', async () => {
    setHook({ notifications: [makeNotification()], actionError: 'nope' });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not update notifications');
  });

  it('shows an empty state', async () => {
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(screen.getByText('You have no notifications')).toBeInTheDocument();
  });

  it('closes on Escape and returns focus to the bell', async () => {
    setHook({ notifications: [makeNotification()] });
    renderInbox();
    const bell = screen.getByRole('button', { name: /open notifications/i });
    await userEvent.click(bell);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(bell).toHaveFocus();
  });

  it('closes on an outside click', async () => {
    setHook({ notifications: [makeNotification()] });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('traps Tab focus inside the panel', async () => {
    setHook({ notifications: [makeNotification()] });
    renderInbox();
    await userEvent.click(screen.getByRole('button', { name: /open notifications/i }));

    const markAll = screen.getByRole('button', { name: 'Mark all read' });
    const link = screen.getByRole('link', { name: /Loan funded/ });
    expect(markAll).toHaveFocus();

    link.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(markAll).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(link).toHaveFocus();
  });

  it('renders nothing when the notifications API is not available', () => {
    setHook({ available: false });
    const { container } = renderInbox();
    expect(container).toBeEmptyDOMElement();
  });
});
