import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';

/**
 * Horizon records and Stellar transactions for unit tests.
 *
 * Accounts have the shape of Horizon's `GET /accounts/:id` response.
 * Transactions are built with the SDK and read back from XDR, which is how a
 * signed transaction reaches the API.
 */

/** A valid address that is the same on every run. It never holds funds. */
function testAddress(seedByte: number): string {
  return Keypair.fromRawEd25519Seed(Buffer.alloc(32, seedByte)).publicKey();
}

export const HORIZON_ACCOUNT_ID = testAddress(1);
export const HORIZON_COSIGNER_ID = testAddress(2);
export const HORIZON_ISSUER_ID = testAddress(3);
export const HORIZON_DESTINATION_ID = testAddress(4);
export const HORIZON_SPONSOR_ID = testAddress(5);

export const COMMUNITY_ASSET = new Asset('COOP', HORIZON_ISSUER_ID);

export const nativeBalance = {
  asset_type: 'native',
  balance: '250.5000000',
  buying_liabilities: '0.0000000',
  selling_liabilities: '10.0000000',
};

export const creditAlphanum4Balance = {
  asset_type: 'credit_alphanum4',
  asset_code: 'COOP',
  asset_issuer: HORIZON_ISSUER_ID,
  balance: '1200.0000000',
  limit: '922337203685.4775807',
  buying_liabilities: '0.0000000',
  selling_liabilities: '0.0000000',
  last_modified_ledger: 51234567,
  is_authorized: true,
  is_authorized_to_maintain_liabilities: true,
};

export const creditAlphanum12Balance = {
  ...creditAlphanum4Balance,
  asset_type: 'credit_alphanum12',
  asset_code: 'HARVESTCOOP',
  balance: '75.2500000',
  sponsor: HORIZON_SPONSOR_ID,
};

/** Pool shares name a pool instead of an asset code and issuer. */
export const liquidityPoolBalance = {
  asset_type: 'liquidity_pool_shares',
  liquidity_pool_id: 'dd7b1ab831c273310ddbec6f97870aa83c2fbd78ce22aded37ecbf4f3380fac7',
  balance: '42.0000000',
  limit: '922337203685.4775807',
  last_modified_ledger: 51234568,
  is_authorized: false,
  is_authorized_to_maintain_liabilities: false,
};

export const accountSigners = [
  { key: HORIZON_ACCOUNT_ID, weight: 1, type: 'ed25519_public_key' },
  { key: HORIZON_COSIGNER_ID, weight: 2, type: 'ed25519_public_key' },
];

/** An account that uses every field Horizon can return. */
export const fullHorizonAccount = {
  id: HORIZON_ACCOUNT_ID,
  account_id: HORIZON_ACCOUNT_ID,
  sequence: '220052934443925510',
  sequence_ledger: 51234569,
  sequence_time: '1734350000',
  subentry_count: 5,
  inflation_destination: HORIZON_DESTINATION_ID,
  home_domain: 'coop.example',
  last_modified_ledger: 51234569,
  last_modified_time: '2025-12-16T11:53:20Z',
  thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 3 },
  flags: {
    auth_required: true,
    auth_revocable: true,
    auth_immutable: false,
    auth_clawback_enabled: true,
  },
  balances: [
    creditAlphanum4Balance,
    creditAlphanum12Balance,
    liquidityPoolBalance,
    // Horizon lists the native balance last.
    nativeBalance,
  ],
  signers: accountSigners,
  data: { charter: 'aXBmczovL2NoYXJ0ZXI=' },
  num_sponsoring: 1,
  num_sponsored: 2,
  sponsor: HORIZON_SPONSOR_ID,
  paging_token: HORIZON_ACCOUNT_ID,
};

/** A newly funded account, without the fields Horizon omits when unset. */
export const newHorizonAccount = {
  id: HORIZON_ACCOUNT_ID,
  account_id: HORIZON_ACCOUNT_ID,
  sequence: '220052934443925504',
  subentry_count: 0,
  last_modified_ledger: 51234000,
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
  flags: {
    auth_required: false,
    auth_revocable: false,
    auth_immutable: false,
    auth_clawback_enabled: false,
  },
  balances: [nativeBalance],
  signers: [accountSigners[0]],
  data: {},
};

/** A payment operation; native unless an asset is given. */
export function paymentOperation(
  overrides: { amount?: string; asset?: Asset; source?: string } = {}
): xdr.Operation {
  return Operation.payment({
    destination: HORIZON_DESTINATION_ID,
    asset: overrides.asset ?? Asset.native(),
    amount: overrides.amount ?? '25',
    source: overrides.source,
  });
}

/** A transaction from {@link HORIZON_ACCOUNT_ID}, as parsed from its XDR. */
export function buildTransaction(
  operations: xdr.Operation[] = [paymentOperation()],
  memo: Memo = Memo.none()
): Transaction {
  const builder = new TransactionBuilder(
    new Account(HORIZON_ACCOUNT_ID, newHorizonAccount.sequence),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET, memo }
  ).setTimeout(0);
  operations.forEach((operation) => builder.addOperation(operation));

  return TransactionBuilder.fromXDR(builder.build().toXDR(), Networks.TESTNET) as Transaction;
}
