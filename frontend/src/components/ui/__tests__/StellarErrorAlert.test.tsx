import { fireEvent, render, screen } from '@testing-library/react';
import { LocaleProvider } from '@/hooks/useLocale';
import { ApiError } from '@/lib/api';
import { StellarErrorAlert } from '../StellarErrorAlert';

function renderAlert(
  props: React.ComponentProps<typeof StellarErrorAlert>,
  defaultLocale: 'en' | 'sw' = 'en'
) {
  return render(
    <LocaleProvider defaultLocale={defaultLocale}>
      <StellarErrorAlert {...props} />
    </LocaleProvider>
  );
}

describe('StellarErrorAlert', () => {
  it('renders nothing on the success path when there is no error', () => {
    const { container } = renderAlert({ error: null, isLoading: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('renders a localized loading status while a request is in flight', () => {
    renderAlert({ error: null, isLoading: true }, 'sw');
    expect(screen.getByRole('status')).toHaveTextContent('Inapakia…');
  });

  it('renders a translated error and trustline link action for op_no_trust', () => {
    const err = new ApiError('Destination lacks trustline', { status: 422, code: 'op_no_trust' });
    renderAlert({ error: err, communityId: 'comm-1' }, 'sw');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Akaunti lengwa haina trustline kwa mali hii.'
    );
    const link = screen.getByRole('link', { name: 'Ongeza trustline' });
    expect(link).toHaveAttribute('href', '/communities/comm-1/tokens');
  });

  it('renders a retry button and calls onRetry for retryable errors', () => {
    const onRetry = jest.fn();
    const err = new ApiError('Stale sequence', { status: 422, code: 'tx_bad_seq' });
    renderAlert({ error: err, onRetry }, 'en');

    const retryButton = screen.getByRole('button', { name: 'Retry' });
    fireEvent.click(retryButton);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('falls back to the raw server message for unknown error codes', () => {
    const err = new ApiError('Specific upstream message', { status: 422, code: 'UNKNOWN_X' });
    renderAlert({ error: err }, 'sw');

    expect(screen.getByRole('alert')).toHaveTextContent('Specific upstream message');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
