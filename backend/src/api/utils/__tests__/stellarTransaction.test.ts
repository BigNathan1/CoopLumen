import { Account, Asset, Keypair, Memo, MuxedAccount, Operation } from '@stellar/stellar-sdk';
import {
  buildTransaction,
  COMMUNITY_ASSET,
  creditAlphanum4Balance,
  fullHorizonAccount,
  HORIZON_ACCOUNT_ID,
  HORIZON_COSIGNER_ID,
  HORIZON_DESTINATION_ID,
  liquidityPoolBalance,
  paymentOperation,
} from '../../../testing/horizonFixtures';
import {
  getNativeBalance,
  getRequiredXlmForFee,
  getRequiredXlmForTransaction,
  getTransactionDestination,
  getTransactionSource,
} from '../stellarTransaction';

describe('getNativeBalance', () => {
  it('finds the native balance among credit and liquidity pool balances', () => {
    expect(getNativeBalance(fullHorizonAccount)).toBe('250.5000000');
  });

  it('returns undefined when there is no native balance', () => {
    const balances = [creditAlphanum4Balance, liquidityPoolBalance];

    expect(getNativeBalance({ balances })).toBeUndefined();
    expect(getNativeBalance({ balances: [] })).toBeUndefined();
  });
});

describe('getTransactionSource', () => {
  it("uses the transaction's source when the operation has none", () => {
    expect(getTransactionSource(buildTransaction())).toBe(HORIZON_ACCOUNT_ID);
  });

  it("prefers the first operation's own source", () => {
    const transaction = buildTransaction([
      paymentOperation({ source: HORIZON_COSIGNER_ID }),
      paymentOperation(),
    ]);

    expect(getTransactionSource(transaction)).toBe(HORIZON_COSIGNER_ID);
  });

  it('reads the address from account and keypair objects', () => {
    const account = new Account(HORIZON_ACCOUNT_ID, '1');
    const muxed = new MuxedAccount(account, '7');
    const keypair = Keypair.fromPublicKey(HORIZON_COSIGNER_ID);

    expect(getTransactionSource({ source: account, operations: [] })).toBe(HORIZON_ACCOUNT_ID);
    expect(getTransactionSource({ source: muxed, operations: [] })).toBe(muxed.accountId());
    expect(getTransactionSource({ source: keypair, operations: [] })).toBe(HORIZON_COSIGNER_ID);
  });

  it('returns undefined when no source can be read', () => {
    expect(getTransactionSource({ operations: [] })).toBeUndefined();
    expect(getTransactionSource({ source: {}, operations: [] })).toBeUndefined();
  });
});

describe('getTransactionDestination', () => {
  it('returns the destination of the first operation', () => {
    expect(getTransactionDestination(buildTransaction())).toBe(HORIZON_DESTINATION_ID);
  });

  it('returns undefined without a destination or without operations', () => {
    const bump = buildTransaction([Operation.bumpSequence({ bumpTo: '0' })]);

    expect(getTransactionDestination(bump)).toBeUndefined();
    expect(getTransactionDestination({ operations: [] })).toBeUndefined();
  });
});

describe('getRequiredXlmForTransaction', () => {
  it('adds the fee to every native payment', () => {
    const transaction = buildTransaction([
      paymentOperation({ amount: '25' }),
      paymentOperation({ amount: '0.5' }),
    ]);

    // Two operations at the base fee of 100 stroops each.
    expect(getRequiredXlmForTransaction(transaction)).toBe('25.5000200');
  });

  it('counts only the fee for credit payments and other operations', () => {
    const transaction = buildTransaction([
      paymentOperation({ asset: COMMUNITY_ASSET }),
      Operation.changeTrust({ asset: COMMUNITY_ASSET }),
    ]);

    expect(getRequiredXlmForTransaction(transaction)).toBe('0.0000200');
  });

  it('does not count a credit asset that calls itself XLM', () => {
    const lookalike = new Asset('XLM', COMMUNITY_ASSET.getIssuer());

    expect(
      getRequiredXlmForTransaction(buildTransaction([paymentOperation({ asset: lookalike })]))
    ).toBe('0.0000100');
  });

  it.each([
    ['none', Memo.none()],
    ['text', Memo.text('Harvest payout')],
    ['id', Memo.id('90071992547409931')],
    ['hash', Memo.hash('ab'.repeat(32))],
    ['return', Memo.return('cd'.repeat(32))],
  ])('is not affected by a memo of type %s', (type, memo) => {
    const transaction = buildTransaction([paymentOperation()], memo);

    expect(transaction.memo.type).toBe(type);
    expect(getRequiredXlmForTransaction(transaction)).toBe('25.0000100');
    expect(getTransactionSource(transaction)).toBe(HORIZON_ACCOUNT_ID);
    expect(getTransactionDestination(transaction)).toBe(HORIZON_DESTINATION_ID);
  });

  it.each([
    ['a code of XLM', { code: 'XLM' }, '5.0000000'],
    ['a getCode() of XLM', { getCode: () => 'XLM' }, '5.0000000'],
    ['another code', { code: 'COOP' }, '0.0000000'],
    ['neither a code nor getCode()', {}, '0.0000000'],
    ['a string in place of an asset', 'native', '0.0000000'],
    ['no asset', undefined, '0.0000000'],
  ])('handles a plain operation with %s', (_label, asset, expected) => {
    const operations = [{ type: 'payment', amount: '5', asset }];

    expect(getRequiredXlmForTransaction({ operations })).toBe(expected);
  });

  it('treats a missing amount as zero', () => {
    const operations = [{ type: 'payment', asset: Asset.native() }];

    expect(getRequiredXlmForTransaction({ fee: 100, operations })).toBe('0.0000100');
  });
});

describe('getRequiredXlmForFee', () => {
  it.each([
    [100, '0.0000100'],
    ['250', '0.0000250'],
    [0, '0.0000000'],
    [10_000_000, '1.0000000'],
  ])('converts %s stroops to %s XLM', (stroops, xlm) => {
    expect(getRequiredXlmForFee(stroops)).toBe(xlm);
  });
});
