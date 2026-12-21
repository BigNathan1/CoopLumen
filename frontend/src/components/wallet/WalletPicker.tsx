'use client';

import { SUPPORTED_WALLETS } from '@/lib/wallets';
import styles from './WalletPicker.module.css';

export interface WalletPickerProps {
  selectedWalletId: string;
  onSelect: (walletId: string) => void;
  disabled?: boolean;
}

/** Accessible selector for choosing among Freighter, LOBSTR, xBull, Albedo, Rabet, and WalletConnect. */
export function WalletPicker({ selectedWalletId, onSelect, disabled = false }: WalletPickerProps) {
  return (
    <div className={styles.picker} role="region" aria-label="Choose a Stellar wallet">
      <p className={styles.heading}>Choose a wallet</p>
      <ul className={styles.list}>
        {SUPPORTED_WALLETS.map((wallet) => {
          const isSelected = wallet.id === selectedWalletId;
          return (
            <li key={wallet.id}>
              <button
                type="button"
                className={[styles.option, isSelected ? styles.selected : '']
                  .filter(Boolean)
                  .join(' ')}
                aria-pressed={isSelected}
                disabled={disabled}
                onClick={() => onSelect(wallet.id)}
              >
                <span>{wallet.name}</span>
                {wallet.isMobileFriendly && <span className={styles.mobileTag}>Mobile</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
