'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { StellarAddress } from '@/components/ui/StellarAddress';
import { api } from '@/lib/api';
import { useLocale } from '@/hooks/useLocale';
import styles from './TransactionConfirmDialog.module.css';

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const PUBLIC_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

const KNOWN_OP_TYPES = new Set([
  'payment',
  'createAccount',
  'changeTrust',
  'pathPaymentStrictSend',
  'pathPaymentStrictReceive',
  'accountMerge',
  'manageData',
  'setOptions',
  'bumpSequence',
]);

export interface XdrMemoDetails {
  type: 'none' | 'text' | 'id' | 'hash' | 'return';
  value: string | null;
}

export interface XdrOperationDetails {
  index: number;
  type: string;
  sourceAccount: string | null;
  summary: string;
  destination?: string;
  asset?: string;
  amount?: string;
  limit?: string;
  startingBalance?: string;
  name?: string;
}

export interface XdrFeeBumpDetails {
  feeSource: string;
  fee: string;
  feeXlm: string;
  hash: string;
}

export interface XdrTransactionDetails {
  envelopeType: 'transaction' | 'feeBumpTransaction';
  hash: string;
  networkPassphrase: string;
  sourceAccount: string;
  sequence: string;
  fee: string;
  feeXlm: string;
  memo: XdrMemoDetails;
  timeBounds: {
    minTime: string;
    maxTime: string;
    minTimeIso: string | null;
    maxTimeIso: string | null;
  } | null;
  operationCount: number;
  operations: XdrOperationDetails[];
  signatureCount: number;
  signatureHints: string[];
  summary: string;
  feeBump?: XdrFeeBumpDetails;
}

export interface TransactionConfirmDialogProps {
  isOpen: boolean;
  xdr: string | null;
  expectedNetwork?: string;
  isSigning?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function resolveNetworkPassphrase(network: string): string {
  const normalized = network.trim().toUpperCase();
  if (normalized === 'TESTNET') return TESTNET_PASSPHRASE;
  if (normalized === 'PUBLIC' || normalized === 'MAINNET') return PUBLIC_PASSPHRASE;
  return network;
}

function formatNetworkLabel(passphrase: string, t: (key: string) => string): string {
  if (passphrase === TESTNET_PASSPHRASE) return t('signing.networks.testnet');
  if (passphrase === PUBLIC_PASSPHRASE) return t('signing.networks.mainnet');
  return t('signing.networks.unknown');
}

export function TransactionConfirmDialog({
  isOpen,
  xdr,
  expectedNetwork = process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'TESTNET',
  isSigning = false,
  onConfirm,
  onCancel,
}: TransactionConfirmDialogProps) {
  const { t } = useLocale();
  const [details, setDetails] = useState<XdrTransactionDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const retryDecode = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!isOpen || !xdr) {
      setDetails(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetails(null);

    api
      .post<XdrTransactionDetails>('/api/v1/transactions/decode', { xdr }, { auth: false })
      .then((decoded) => {
        if (cancelled) return;
        setDetails(decoded);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : t('signing.decodeError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, xdr, attempt, t]);

  const expectedPassphrase = resolveNetworkPassphrase(expectedNetwork);
  const hasNetworkMismatch = Boolean(details && details.networkPassphrase !== expectedPassphrase);

  const memoText =
    details && details.memo.type !== 'none' && details.memo.value
      ? t('signing.memoWithType', { type: details.memo.type, value: details.memo.value })
      : t('signing.noMemo');

  return (
    <Modal isOpen={isOpen} onClose={onCancel} title={t('signing.title')} closeOnBackdrop={false}>
      <div className={styles.content}>
        <p className={styles.subtitle}>{t('signing.subtitle')}</p>

        {loading && (
          <div className={styles.loading} role="status">
            <Spinner size="sm" />
            <span>{t('signing.loading')}</span>
          </div>
        )}

        {!loading && error && (
          <div className={styles.errorBlock}>
            <Alert variant="error" title={t('signing.decodeError')}>
              {error}
            </Alert>
            <Button type="button" variant="secondary" size="sm" onClick={retryDecode}>
              {t('common.retry')}
            </Button>
          </div>
        )}

        {!loading && !error && details && (
          <>
            {hasNetworkMismatch && (
              <Alert variant="warning" title={t('signing.networkMismatchTitle')}>
                {t('signing.networkMismatchBody', {
                  txNetwork: formatNetworkLabel(details.networkPassphrase, t),
                  appNetwork: formatNetworkLabel(expectedPassphrase, t),
                })}
              </Alert>
            )}

            {details.feeBump && (
              <Alert variant="info">
                {t('signing.feeBumpNotice', {
                  feeSource: details.feeBump.feeSource,
                  feeXlm: details.feeBump.feeXlm,
                })}
              </Alert>
            )}

            <p className={styles.summary}>{details.summary}</p>

            <div className={styles.metaGrid}>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('signing.sourceLabel')}</span>
                <span className={styles.metaValue}>
                  <StellarAddress address={details.sourceAccount} />
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('signing.networkLabel')}</span>
                <span className={styles.metaValue}>
                  <Badge variant={hasNetworkMismatch ? 'warning' : 'info'} size="sm">
                    {formatNetworkLabel(details.networkPassphrase, t)}
                  </Badge>
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('signing.feeLabel')}</span>
                <span className={styles.metaValue}>
                  {t('signing.feeValue', { xlm: details.feeXlm, stroops: details.fee })}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('signing.memoLabel')}</span>
                <span className={styles.metaValue}>{memoText}</span>
              </div>
            </div>

            <section
              aria-label={t('signing.operationsTitle', { count: details.operations.length })}
            >
              <h3 className={styles.sectionTitle}>
                {t('signing.operationsTitle', { count: details.operations.length })}
              </h3>
              {details.operations.length === 0 ? (
                <p className={styles.subtitle}>{t('signing.noOperations')}</p>
              ) : (
                <ol className={styles.operationsList}>
                  {details.operations.map((op) => {
                    const opLabel = KNOWN_OP_TYPES.has(op.type)
                      ? t(`signing.opTypes.${op.type}`)
                      : `${t('signing.opTypes.unknown')} (${op.type})`;

                    return (
                      <li key={op.index} className={styles.operationCard}>
                        <div className={styles.operationHeader}>
                          <Badge
                            variant={KNOWN_OP_TYPES.has(op.type) ? 'neutral' : 'warning'}
                            size="sm"
                          >
                            {opLabel}
                          </Badge>
                        </div>
                        <p className={styles.operationSummary}>{op.summary}</p>
                        <dl className={styles.operationFields}>
                          {op.asset && (
                            <div className={styles.operationField}>
                              <dt>{t('signing.opAssetLabel')}</dt>
                              <dd>{op.asset}</dd>
                            </div>
                          )}
                          {(op.amount ?? op.startingBalance ?? op.limit) && (
                            <div className={styles.operationField}>
                              <dt>{t('signing.opAmountLabel')}</dt>
                              <dd>{op.amount ?? op.startingBalance ?? op.limit}</dd>
                            </div>
                          )}
                          {op.destination && (
                            <div className={styles.operationField}>
                              <dt>{t('signing.opDestinationLabel')}</dt>
                              <dd>
                                <StellarAddress address={op.destination} />
                              </dd>
                            </div>
                          )}
                          {op.sourceAccount && (
                            <div className={styles.operationField}>
                              <dt>{t('signing.opSourceLabel')}</dt>
                              <dd>
                                <StellarAddress address={op.sourceAccount} />
                              </dd>
                            </div>
                          )}
                        </dl>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </>
        )}

        <div className={styles.actions}>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={isSigning}>
            {t('signing.cancelButton')}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={onConfirm}
            disabled={loading || Boolean(error) || !details || isSigning}
            isLoading={isSigning}
          >
            {isSigning ? t('signing.signingButton') : t('signing.confirmButton')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
