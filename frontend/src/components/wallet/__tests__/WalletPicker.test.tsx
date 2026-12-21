import { fireEvent, render, screen } from '@testing-library/react';
import { WalletPicker } from '../WalletPicker';

describe('WalletPicker', () => {
  it('renders supported Stellar wallets and marks the active wallet as pressed', () => {
    const onSelect = jest.fn();
    render(<WalletPicker selectedWalletId="lobstr" onSelect={onSelect} />);

    expect(screen.getByRole('button', { name: /LOBSTR/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Freighter/ })).toHaveAttribute(
      'aria-pressed',
      'false'
    );

    fireEvent.click(screen.getByRole('button', { name: /xBull/ }));
    expect(onSelect).toHaveBeenCalledWith('xbull');
  });
});
