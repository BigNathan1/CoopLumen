'use client';

import { useState } from 'react';
import { useWallet } from '@/hooks/useWallet';
import { Button } from '@/components/ui/Button';
import { useBalances } from '@/hooks/useBalances';
import { NetworkWarning } from './NetworkWarning';
import { WalletPicker } from './WalletPicker';
import styles from './WalletConnect.module.css';

function formatXlm(balances: ReturnType<typeof useBalances>['data']): string | null {
  const native = balances?.find((b) => b.asset_type === 'native');
  if (!native) return null;
  return parseFloat(native.balance).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 7,
  });
}

export function WalletConnect() {
  const {
    publicKey,
    connected,
    connecting,
    error,
    network,
    expectedNetwork,
    networkMismatch,
    selectedWalletId,
    connect,
    connectWithWallet,
    disconnect,
  } = useWallet();
  const [showPicker, setShowPicker] = useState(false);
  const { data: balances, isLoading: balancesLoading } = useBalances(connected ? publicKey : null);

  const shortKey = publicKey ? `${publicKey.slice(0, 6)}…${publicKey.slice(-4)}` : null;
  const xlmBalance = formatXlm(balances);

  return (
    <div className={styles.container}>
      {connected && publicKey ? (
        <div className={styles.connected}>
          <div className={styles.row}>
            <span className={styles.badge}>Connected</span>
            <span className={styles.key} title={publicKey}>
              {shortKey}
            </span>
            {network && <span className={styles.network}>{network}</span>}
            <span className={styles.balance}>
              {balancesLoading ? 'Loading XLM…' : xlmBalance !== null ? `${xlmBalance} XLM` : '—'}
            </span>
            <Button variant="secondary" size="sm" onClick={disconnect}>
              Disconnect
            </Button>
          </div>
          {networkMismatch && network && (
            <NetworkWarning currentNetwork={network} expectedNetwork={expectedNetwork} />
          )}
        </div>
      ) : (
        <div className={styles.row}>
          <Button
            size="sm"
            onClick={() => void connect()}
            isLoading={connecting}
            loadingLabel="Connecting to Freighter"
          >
            Connect Freighter
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showPicker}
            onClick={() => setShowPicker((prev) => !prev)}
          >
            Other wallets
          </Button>
        </div>
      )}
      {!connected && showPicker && (
        <WalletPicker
          selectedWalletId={selectedWalletId}
          disabled={connecting}
          onSelect={(walletId) => {
            setShowPicker(false);
            void connectWithWallet(walletId);
          }}
        />
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
