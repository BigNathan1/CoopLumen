import { Horizon } from '@stellar/stellar-sdk';
import {
  accountSigners,
  creditAlphanum12Balance,
  creditAlphanum4Balance,
  fullHorizonAccount,
  HORIZON_ACCOUNT_ID,
  liquidityPoolBalance,
  nativeBalance,
  newHorizonAccount,
} from '../../../testing/horizonFixtures';
import { formatAccountDetails } from '../stellarAccount';

/** The object the SDK's `loadAccount` returns for a Horizon record. */
function sdkAccount(record: { data: Record<string, string> }): Horizon.AccountResponse {
  // The SDK turns `data` into a link function and keeps its value in `data_attr`.
  return new Horizon.AccountResponse({
    ...record,
    _links: {},
    data: () => Promise.resolve({ value: '' }),
    data_attr: record.data,
  } as unknown as ConstructorParameters<typeof Horizon.AccountResponse>[0]);
}

describe('formatAccountDetails', () => {
  it('returns every field of a full Horizon record', () => {
    expect(formatAccountDetails(fullHorizonAccount)).toEqual(fullHorizonAccount);
  });

  it('gives the same details for the account object the SDK returns', () => {
    const details = formatAccountDetails(sdkAccount(fullHorizonAccount));

    expect(details).toEqual(fullHorizonAccount);
    // The SDK object also carries links and methods, which must not be sent.
    expect(Object.keys(details).sort()).toEqual(Object.keys(fullHorizonAccount).sort());
  });

  it('keeps native, credit and liquidity pool balances as Horizon lists them', () => {
    expect(formatAccountDetails(fullHorizonAccount).balances).toEqual([
      creditAlphanum4Balance,
      creditAlphanum12Balance,
      liquidityPoolBalance,
      nativeBalance,
    ]);
  });

  it('keeps every signer with its weight, and the thresholds', () => {
    const details = formatAccountDetails(fullHorizonAccount);

    expect(details.signers).toEqual(accountSigners);
    expect(details.thresholds).toEqual({ low_threshold: 1, med_threshold: 2, high_threshold: 3 });
  });

  it('leaves out optional fields that Horizon did not return', () => {
    const details = formatAccountDetails(newHorizonAccount);

    // toStrictEqual also fails on keys that are present but undefined.
    expect(details).toStrictEqual(newHorizonAccount);
  });

  it('keeps optional fields that are zero or empty', () => {
    const details = formatAccountDetails({
      ...newHorizonAccount,
      home_domain: '',
      num_sponsoring: 0,
      num_sponsored: 0,
    });

    expect(details).toMatchObject({ home_domain: '', num_sponsoring: 0, num_sponsored: 0 });
  });

  it('fills in safe defaults for an empty record', () => {
    expect(formatAccountDetails({})).toStrictEqual({
      id: '',
      account_id: '',
      sequence: '0',
      subentry_count: 0,
      last_modified_ledger: 0,
      thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
      flags: {
        auth_required: false,
        auth_revocable: false,
        auth_immutable: false,
        auth_clawback_enabled: false,
      },
      balances: [],
      signers: [],
      data: {},
    });
  });

  it.each([
    ['only id', { id: HORIZON_ACCOUNT_ID }],
    ['only account_id', { account_id: HORIZON_ACCOUNT_ID }],
  ])('fills both identifiers when the record has %s', (_label, record) => {
    expect(formatAccountDetails(record)).toMatchObject({
      id: HORIZON_ACCOUNT_ID,
      account_id: HORIZON_ACCOUNT_ID,
    });
  });

  it('reads the sequence from sequenceNumber() when there is no sequence field', () => {
    const account = { sequenceNumber: () => newHorizonAccount.sequence };

    // A string, because the value is larger than a JavaScript number can hold.
    expect(formatAccountDetails(account).sequence).toBe('220052934443925504');
  });

  it.each([
    ['a function', () => Promise.resolve({})],
    ['null', null],
    ['an array', ['charter']],
  ])('returns no data entries when data is %s', (_label, data) => {
    expect(formatAccountDetails({ ...newHorizonAccount, data }).data).toEqual({});
  });
});
