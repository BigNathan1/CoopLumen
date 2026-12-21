import { ApiError } from '../api';
import { createTranslator } from '../i18n';
import { resolveStellarError } from '../stellarErrors';

describe('resolveStellarError', () => {
  const en = createTranslator('en');
  const sw = createTranslator('sw');

  it('maps INSUFFICIENT_BALANCE to a localized message and top-up link', () => {
    const err = new ApiError('Server English message', {
      status: 402,
      code: 'INSUFFICIENT_BALANCE',
    });

    const resolvedEn = resolveStellarError(err, en);
    expect(resolvedEn).toEqual({
      code: 'INSUFFICIENT_BALANCE',
      isTranslated: true,
      message: 'Your account does not have enough XLM to cover this transaction and network fees.',
      action: { kind: 'link', label: 'Top up XLM', href: '/profile' },
    });

    const resolvedSw = resolveStellarError(err, sw);
    expect(resolvedSw.isTranslated).toBe(true);
    expect(resolvedSw.message).toContain('XLM za kutosha');
    expect(resolvedSw.action?.label).toBe('Ongeza XLM');
  });

  it('maps trustline errors and builds a community tokens link when communityId is provided', () => {
    const err = new ApiError('Missing trustline', {
      status: 422,
      code: 'op_no_trust',
    });

    const withCommunity = resolveStellarError(err, en, { communityId: 'comm-123' });
    expect(withCommunity.action).toEqual({
      kind: 'link',
      label: 'Add trustline',
      href: '/communities/comm-123/tokens',
    });

    const withoutCommunity = resolveStellarError(err, en);
    expect(withoutCommunity.action).toEqual({
      kind: 'link',
      label: 'Add trustline',
      href: '/profile',
    });
  });

  it('normalizes known code aliases such as tx_insufficient_balance and NO_TRUSTLINE', () => {
    const balance = resolveStellarError({ code: 'tx_insufficient_balance', message: 'raw' }, en);
    expect(balance.code).toBe('INSUFFICIENT_BALANCE');
    expect(balance.isTranslated).toBe(true);

    const trust = resolveStellarError({ code: 'NO_TRUSTLINE', message: 'raw' }, sw);
    expect(trust.code).toBe('op_src_no_trust');
    expect(trust.isTranslated).toBe(true);
    expect(trust.action?.label).toBe('Ongeza trustline');
  });

  it('suggests retry for transient transaction and network errors', () => {
    for (const code of ['tx_bad_seq', 'tx_too_late', 'tx_insufficient_fee', 'TIMEOUT']) {
      const resolved = resolveStellarError({ code, message: 'raw' }, en);
      expect(resolved.isTranslated).toBe(true);
      expect(resolved.action).toEqual({ kind: 'retry', label: 'Retry' });
    }
  });

  it('falls back to the server message for unknown error codes', () => {
    const err = new ApiError('Custom backend explanation', {
      status: 422,
      code: 'SOME_UNKNOWN_CODE',
    });

    const resolved = resolveStellarError(err, sw);
    expect(resolved).toEqual({
      code: 'SOME_UNKNOWN_CODE',
      isTranslated: false,
      message: 'Custom backend explanation',
    });
  });

  it('falls back to the localized generic message when no message is available', () => {
    const resolved = resolveStellarError({}, sw);
    expect(resolved).toEqual({
      code: undefined,
      isTranslated: false,
      message: 'Kuna kitu kimeenda kombo. Tafadhali jaribu tena.',
    });
  });
});
