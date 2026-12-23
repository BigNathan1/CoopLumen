import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { PushNotificationToggle } from '../PushNotificationToggle';
import { usePushNotifications, type PushNotificationsState } from '@/hooks/usePushNotifications';

jest.mock('@/hooks/usePushNotifications');

const mocked = jest.mocked(usePushNotifications);

function state(overrides: Partial<PushNotificationsState> = {}): PushNotificationsState {
  return {
    supported: true,
    permission: 'default',
    enabled: false,
    busy: false,
    error: null,
    enable: jest.fn().mockResolvedValue(undefined),
    disable: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('PushNotificationToggle', () => {
  it('renders nothing where push is unsupported', () => {
    mocked.mockReturnValue(state({ supported: false, permission: 'unsupported' }));

    const { container } = render(<PushNotificationToggle />);

    expect(container).toBeEmptyDOMElement();
  });

  it('offers to turn notifications on and announces the off state', async () => {
    const current = state();
    mocked.mockReturnValue(current);

    render(<PushNotificationToggle />);

    expect(screen.getByText('Transaction notifications are off.')).toHaveAttribute(
      'role',
      'status'
    );
    const button = screen.getByRole('button', { name: 'Turn on notifications' });
    expect(button).toHaveAccessibleDescription(/browser notification/);
    await userEvent.click(button);
    expect(current.enable).toHaveBeenCalledTimes(1);
  });

  it('offers to turn notifications off when enabled', async () => {
    const current = state({ enabled: true, permission: 'granted' });
    mocked.mockReturnValue(current);

    render(<PushNotificationToggle />);

    expect(screen.getByText('Transaction notifications are on.')).toHaveAttribute('role', 'status');
    await userEvent.click(screen.getByRole('button', { name: 'Turn off notifications' }));
    expect(current.disable).toHaveBeenCalledTimes(1);
  });

  it('disables the button and explains when the browser blocks notifications', () => {
    mocked.mockReturnValue(state({ permission: 'denied' }));

    render(<PushNotificationToggle />);

    expect(screen.getByRole('button', { name: 'Turn on notifications' })).toBeDisabled();
    expect(screen.getByText(/blocked for this site/)).toBeInTheDocument();
  });

  it('shows an error from a failed attempt', () => {
    mocked.mockReturnValue(state({ error: 'SecurityError' }));

    render(<PushNotificationToggle />);

    expect(screen.getByRole('alert')).toHaveTextContent('SecurityError');
  });
});
