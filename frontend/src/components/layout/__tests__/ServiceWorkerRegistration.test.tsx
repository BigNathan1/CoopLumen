import { render } from '@testing-library/react';
import { ServiceWorkerRegistration } from '../ServiceWorkerRegistration';

const originalEnv = process.env.NODE_ENV;
const setEnv = (value: string) => {
  (process.env as Record<string, string>).NODE_ENV = value;
};

describe('ServiceWorkerRegistration', () => {
  let register: jest.Mock;

  beforeEach(() => {
    register = jest.fn().mockResolvedValue({});
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register },
    });
  });

  afterEach(() => {
    setEnv(originalEnv as string);
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('registers /sw.js in production', () => {
    setEnv('production');
    render(<ServiceWorkerRegistration />);

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('does nothing outside production so dev never serves stale assets', () => {
    setEnv('development');
    render(<ServiceWorkerRegistration />);

    expect(register).not.toHaveBeenCalled();
  });

  it('does nothing in a browser without service worker support', () => {
    setEnv('production');
    Reflect.deleteProperty(navigator, 'serviceWorker');

    expect(() => render(<ServiceWorkerRegistration />)).not.toThrow();
  });

  it('swallows a registration failure', async () => {
    setEnv('production');
    register.mockRejectedValue(new Error('SecurityError'));

    expect(() => render(<ServiceWorkerRegistration />)).not.toThrow();
    await Promise.resolve();
  });

  it('renders no markup', () => {
    setEnv('production');
    const { container } = render(<ServiceWorkerRegistration />);
    expect(container).toBeEmptyDOMElement();
  });
});
