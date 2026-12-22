import { assertWalletNetwork, resolveNetworkPassphrase } from '../walletNetwork';

const TESTNET = 'Test SDF Network ; September 2015';
const PUBLIC = 'Public Global Stellar Network ; September 2015';

describe('walletNetwork', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_STELLAR_NETWORK;
  });

  it('maps TESTNET, PUBLIC and MAINNET to their passphrases', () => {
    expect(resolveNetworkPassphrase('TESTNET')).toBe(TESTNET);
    expect(resolveNetworkPassphrase('PUBLIC')).toBe(PUBLIC);
    expect(resolveNetworkPassphrase('MAINNET')).toBe(PUBLIC);
    expect(resolveNetworkPassphrase('mainnet')).toBe(PUBLIC);
  });

  it('defaults to the configured network', () => {
    expect(resolveNetworkPassphrase()).toBe(TESTNET);
    process.env.NEXT_PUBLIC_STELLAR_NETWORK = 'MAINNET';
    expect(resolveNetworkPassphrase()).toBe(PUBLIC);
  });

  it('allows signing when the wallet is on the configured mainnet', async () => {
    process.env.NEXT_PUBLIC_STELLAR_NETWORK = 'MAINNET';
    const details = jest.fn().mockResolvedValue({ network: 'PUBLIC', networkPassphrase: PUBLIC });
    await expect(assertWalletNetwork(details)).resolves.toBe(PUBLIC);
  });

  it('throws a clear error when the wallet network differs', async () => {
    const details = jest.fn().mockResolvedValue({ network: 'PUBLIC', networkPassphrase: PUBLIC });
    await expect(assertWalletNetwork(details, 'TESTNET')).rejects.toThrow(
      'Wrong network: Freighter is connected to PUBLIC, but this app expects TESTNET.'
    );
  });

  it('surfaces a wallet error', async () => {
    const details = jest.fn().mockResolvedValue({ error: { message: 'Wallet locked' } });
    await expect(assertWalletNetwork(details, 'TESTNET')).rejects.toThrow('Wallet locked');
  });

  it('skips the check when the wallet API cannot report its network', async () => {
    await expect(assertWalletNetwork(undefined, 'TESTNET')).resolves.toBe(TESTNET);
  });
});
