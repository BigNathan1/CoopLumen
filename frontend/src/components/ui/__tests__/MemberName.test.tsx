import { render, screen } from '@testing-library/react';
import { MemberName } from '../MemberName';

const address = 'G' + 'A'.repeat(54) + 'Z';

describe('MemberName', () => {
  it('shows the display name with the full address on hover', () => {
    render(<MemberName address={address} name="Amina" />);

    expect(screen.getByText('Amina')).toHaveAttribute('title', address);
  });

  it('keeps the full address available to screen readers', () => {
    const { container } = render(<MemberName address={address} name="Amina" />);

    expect(container.querySelector('.sr-only')).toHaveTextContent(address);
  });

  it('falls back to a shortened address when there is no name', () => {
    render(<MemberName address={address} />);

    const code = screen.getByText('GAAA…AAAZ');
    expect(code.tagName).toBe('CODE');
    expect(code).toHaveAttribute('title', address);
  });

  it.each([null, '', '   '])('treats %p as no name', (name) => {
    render(<MemberName address={address} name={name} />);
    expect(screen.getByText('GAAA…AAAZ')).toBeInTheDocument();
  });

  it('honours custom truncation lengths', () => {
    render(<MemberName address={address} startLength={6} endLength={4} />);
    expect(screen.getByText('GAAAAA…AAAZ')).toBeInTheDocument();
  });

  it('escapes markup in a name instead of rendering it', () => {
    const { container } = render(
      <MemberName address={address} name={'<img src=x onerror=alert(1)><b>hi</b>'} />
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container).toHaveTextContent('<img src=x onerror=alert(1)><b>hi</b>');
  });

  it('offers a copy button only when asked', () => {
    const { rerender } = render(<MemberName address={address} name="Amina" />);
    expect(screen.queryByRole('button', { name: /copy address/i })).toBeNull();

    rerender(<MemberName address={address} name="Amina" copyable />);
    expect(screen.getByRole('button', { name: /copy address/i })).toBeInTheDocument();
  });
});
