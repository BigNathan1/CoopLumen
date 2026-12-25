const mockKit = {
  init: jest.fn(),
  setNetwork: jest.fn(),
  setWallet: jest.fn(),
  getAddress: jest.fn(),
  getNetwork: jest.fn(),
  signMessage: jest.fn(),
  signTransaction: jest.fn(),
  authModal: jest.fn(),
};

jest.mock('@creit.tech/stellar-wallets-kit/sdk', () => ({
  StellarWalletsKit: mockKit,
}));

jest.mock('@creit.tech/stellar-wallets-kit/modules/utils', () => ({
  defaultModules: jest.fn(() => []),
}));

jest.mock('@creit.tech/stellar-wallets-kit/types', () => ({
  Networks: {
    PUBLIC: 'Public Global Stellar Network ; September 2015',
    TESTNET: 'Test SDF Network ; September 2015',
    FUTURENET: 'Test SDF Future Network ; October 2022',
  },
}));

import {
  DEFAULT_WALLET_ID,
  WALLET_STORAGE_KEY,
  clearStoredWalletId,
  connectWithKit,
  openWalletPickerModal,
  readStoredWalletId,
  resetKitForTests,
  resolveNetworkPassphrase,
  signMessageWithKit,
  signTransactionWithKit,
  storeWalletId,
} from '../wallets';

describe('wallets abstraction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    resetKitForTests();
  });

  it('persists and clears supported wallet IDs and ignores unknown ones', () => {
    expect(readStoredWalletId()).toBe(DEFAULT_WALLET_ID);

    storeWalletId('lobstr');
    expect(window.localStorage.getItem(WALLET_STORAGE_KEY)).toBe('lobstr');
    expect(readStoredWalletId()).toBe('lobstr');

    window.localStorage.setItem(WALLET_STORAGE_KEY, 'unknown-wallet');
    expect(readStoredWalletId()).toBe(DEFAULT_WALLET_ID);

    clearStoredWalletId();
    expect(window.localStorage.getItem(WALLET_STORAGE_KEY)).toBeNull();
  });

  it('connects a selected wallet via Stellar Wallets Kit and remembers it', async () => {
    mockKit.getAddress.mockResolvedValue({ address: `G${'A'.repeat(55)}` });
    mockKit.getNetwork.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: resolveNetworkPassphrase('TESTNET'),
    });

    const result = await connectWithKit('xbull', 'TESTNET');
    expect(mockKit.init).toHaveBeenCalledTimes(1);
    expect(mockKit.setWallet).toHaveBeenCalledWith('xbull');
    expect(result.address).toBe(`G${'A'.repeat(55)}`);
    expect(readStoredWalletId()).toBe('xbull');
  });

  it('maps freighter to the varial module ID in kit v2', async () => {
    mockKit.getAddress.mockResolvedValue({ address: `G${'B'.repeat(55)}` });
    mockKit.getNetwork.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: resolveNetworkPassphrase('TESTNET'),
    });

    await connectWithKit('freighter', 'TESTNET');
    expect(mockKit.setWallet).toHaveBeenCalledWith('varial');
  });

  it('delegates signMessage, signTransaction, and authModal to the kit', async () => {
    mockKit.signMessage.mockResolvedValue({ signedMessage: 'sig-msg' });
    mockKit.signTransaction.mockResolvedValue({ signedTxXdr: 'sig-xdr' });
    mockKit.authModal.mockResolvedValue({ address: `G${'C'.repeat(55)}` });

    await expect(
      signMessageWithKit('challenge', { address: `G${'C'.repeat(55)}`, network: 'PUBLIC' })
    ).resolves.toBe('sig-msg');
    await expect(
      signTransactionWithKit('xdr', { address: `G${'C'.repeat(55)}`, network: 'TESTNET' })
    ).resolves.toBe('sig-xdr');
    expect(mockKit.setNetwork).toHaveBeenCalledWith(resolveNetworkPassphrase('TESTNET'));
    await expect(openWalletPickerModal('TESTNET')).resolves.toEqual({
      address: `G${'C'.repeat(55)}`,
    });
  });
});
