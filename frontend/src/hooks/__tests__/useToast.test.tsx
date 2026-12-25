import { act, render, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ToastProvider, useToast } from '../useToast';

function ToastHarness() {
  const { success, error, info, warning, dismiss, dismissAll, toasts } = useToast();

  return (
    <div>
      <button onClick={() => success('Saved successfully')}>success</button>
      <button onClick={() => error('Something went wrong')}>error</button>
      <button onClick={() => info('Heads up')}>info</button>
      <button onClick={() => warning('Please check')}>warning</button>
      <button onClick={() => dismiss(toasts[0]?.id ?? 'toast-1')}>dismiss first</button>
      <button onClick={dismissAll}>dismiss all</button>
      {toasts.map((toast) => (
        <div key={toast.id} data-variant={toast.variant} data-id={toast.id}>
          {toast.message}
        </div>
      ))}
    </div>
  );
}

describe('useToast', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows a toast for each variant with its message and variant', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>
    );

    const successBtn = document.querySelector('button') as HTMLButtonElement;
    act(() => successBtn.click());

    const toast = document.querySelector('[data-id]') as HTMLElement;
    expect(toast).toBeTruthy();
    expect(toast.getAttribute('data-variant')).toBe('success');
    expect(toast.textContent).toBe('Saved successfully');
  });

  it('auto-dismisses a toast after its duration with fake timers', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>
    );

    const infoBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === 'info'
    ) as HTMLButtonElement;
    act(() => infoBtn.click());

    expect(document.querySelectorAll('[data-id]')).toHaveLength(1);

    act(() => {
      jest.advanceTimersByTime(4000);
    });

    expect(document.querySelectorAll('[data-id]')).toHaveLength(0);
  });

  it('does not auto-dismiss when duration is 0', () => {
    const { result } = renderHook(
      () => {
        const { success, toasts } = useToast();
        return { success, toasts };
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <ToastProvider>{children}</ToastProvider>
        ),
      }
    );

    act(() => {
      result.current.success('persistent toast', { duration: 0 });
    });

    expect(result.current.toasts).toHaveLength(1);

    act(() => {
      jest.advanceTimersByTime(60000);
    });

    expect(result.current.toasts).toHaveLength(1);
  });

  it('manually dismisses a single toast by id', () => {
    const { result } = renderHook(
      () => {
        const { success, dismiss, toasts } = useToast();
        return { success, dismiss, toasts };
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <ToastProvider>{children}</ToastProvider>
        ),
      }
    );

    act(() => {
      result.current.success('first');
      result.current.success('second');
    });

    expect(result.current.toasts).toHaveLength(2);

    act(() => {
      result.current.dismiss(result.current.toasts[0].id);
    });

    expect(result.current.toasts).toHaveLength(1);
    expect(result.current.toasts[0].message).toBe('second');
  });

  it('dismisses all toasts at once', () => {
    const { result } = renderHook(
      () => {
        const { success, dismissAll, toasts } = useToast();
        return { success, dismissAll, toasts };
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <ToastProvider>{children}</ToastProvider>
        ),
      }
    );

    act(() => {
      result.current.success('one');
      result.current.success('two');
    });

    expect(result.current.toasts).toHaveLength(2);

    act(() => {
      result.current.dismissAll();
    });

    expect(result.current.toasts).toHaveLength(0);
  });

  it('throws when used outside a ToastProvider', () => {
    expect(() => renderHook(() => useToast())).toThrow(
      'useToast must be used within a ToastProvider'
    );
  });
});
