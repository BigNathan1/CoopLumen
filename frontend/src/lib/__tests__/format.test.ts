import { formatAmount, truncateAddress, truncateHash } from '../format';

describe('formatAmount', () => {
  it('groups thousands and drops trailing zeros on 7-decimal Stellar amounts', () => {
    expect(formatAmount('1234.5000000')).toBe('1,234.5');
    expect(formatAmount('1000000.0000000')).toBe('1,000,000');
    expect(formatAmount('0.1234567')).toBe('0.1234567');
  });

  it('handles whole numbers, single decimals and values under one', () => {
    expect(formatAmount('42')).toBe('42');
    expect(formatAmount('7.5')).toBe('7.5');
    expect(formatAmount('0.5000000')).toBe('0.5');
    expect(formatAmount('0.0000001')).toBe('0.0000001');
  });

  it('handles zero and very small amounts', () => {
    expect(formatAmount('0')).toBe('0');
    expect(formatAmount('0.0000000')).toBe('0');
    expect(formatAmount('0.0000001')).toBe('0.0000001');
    expect(formatAmount('1000000000000.1234567')).toBe('1,000,000,000,000.1234567');
  });

  it('preserves the sign for negative amounts', () => {
    expect(formatAmount('-25.5000000')).toBe('-25.5');
    expect(formatAmount('-0.0000001')).toBe('-0.0000001');
    expect(formatAmount('-1000')).toBe('-1,000');
  });

  it('ignores surrounding whitespace', () => {
    expect(formatAmount('  1234.5  ')).toBe('1,234.5');
  });

  it('returns malformed input unchanged rather than inventing precision', () => {
    expect(formatAmount('not-an-amount')).toBe('not-an-amount');
    expect(formatAmount('12.34.56')).toBe('12.34.56');
    expect(formatAmount('')).toBe('');
  });
});

describe('truncateAddress', () => {
  it('shows the start and end with an ellipsis in the middle', () => {
    expect(truncateAddress('GABCDEFGHJKLMNOPQRSTUVWXYZ1234567890')).toBe('GABCDE…7890');
  });

  it('uses the configured start and end lengths', () => {
    expect(truncateAddress('GABCDEFGHJKLMNOPQRSTUVWXYZ1234567890', 4, 4)).toBe('GABC…7890');
  });

  it('leaves short addresses unchanged', () => {
    expect(truncateAddress('GABC')).toBe('GABC');
    expect(truncateAddress('GABCDE')).toBe('GABCDE');
  });

  it('leaves an address exactly at the threshold unchanged', () => {
    expect(truncateAddress('GABCDEFG', 6, 4)).toBe('GABCDEFG');
  });
});

describe('truncateHash', () => {
  it('shows the start and end with an ellipsis in the middle', () => {
    const hash = 'a'.repeat(64);
    expect(truncateHash(hash)).toBe('aaaaaaaa…aaaaaa');
  });

  it('uses the configured start and end lengths', () => {
    const hash = 'a'.repeat(64);
    expect(truncateHash(hash, 4, 4)).toBe('aaaa…aaaa');
  });

  it('leaves short hashes unchanged', () => {
    expect(truncateHash('abcdef')).toBe('abcdef');
    expect(truncateHash('abcdefgh', 8, 6)).toBe('abcdefgh');
  });
});
