import { fireEvent, render, screen } from '@testing-library/react';
import ErrorBoundary from '../error';

describe('community error boundary', () => {
  it('shows the error and retries through reset', () => {
    const reset = jest.fn();
    render(<ErrorBoundary error={new Error('Boom')} reset={reset} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Boom');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
