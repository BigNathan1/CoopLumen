import {
  compareDecimalStrings,
  formatAmount,
  formatStroopsAsXlm,
  multiplyDecimalByInt,
  truncateAddress,
  truncateHash,
} from '@/lib/format';

describe('decimal-safe formatting helpers', () => {
  describe('multiplyDecimalByInt', () => {
    it('multiplies without floating-point drift', () => {
      expect(multiplyDecimalByInt('0.1', 3)).toBe('0.3');
      expect(multiplyDecimalByInt('0.0000001', 3)).toBe('0.0000003');
      expect(multiplyDecimalByInt('999999999999.1234567', 10)).toBe('9999999999991.234567');
      expect(multiplyDecimalByInt('12.50', 4)).toBe('50');
      expect(multiplyDecimalByInt('5', 0)).toBe('0');
    });

    it('returns null for invalid inputs', () => {
      expect(multiplyDecimalByInt('abc', 3)).toBeNull();
      expect(multiplyDecimalByInt('1.12345678', 2)).toBeNull();
      expect(multiplyDecimalByInt('10', -1)).toBeNull();
      expect(multiplyDecimalByInt('10', 1.5)).toBeNull();
    });
  });

  describe('compareDecimalStrings', () => {
    it('compares large and fractional decimal strings accurately', () => {
      expect(compareDecimalStrings('100.0000001', '100.0000000')).toBe(1);
      expect(compareDecimalStrings('9.9999999', '10')).toBe(-1);
      expect(compareDecimalStrings('42.50', '42.5')).toBe(0);
    });
  });

  describe('formatStroopsAsXlm', () => {
    it('converts stroops to XLM without float drift', () => {
      expect(formatStroopsAsXlm('100')).toBe('0.00001 XLM');
      expect(formatStroopsAsXlm('300')).toBe('0.00003 XLM');
      expect(formatStroopsAsXlm('10000000')).toBe('1 XLM');
      expect(formatStroopsAsXlm('not-a-number')).toBe('not-a-number');
    });
  });
});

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

  it('does not lose precision beyond what floating point can hold', () => {
    expect(formatAmount('9007199254740993.1234567')).toBe('9,007,199,254,740,993.1234567');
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
    expect(truncateHash(hash)).toBe('aaaaaaaa...aaaaaa');
  });

  it('uses the configured start and end lengths', () => {
    const hash = 'a'.repeat(64);
    expect(truncateHash(hash, 4, 4)).toBe('aaaa...aaaa');
  });

  it('leaves short hashes unchanged', () => {
    expect(truncateHash('abcdef')).toBe('abcdef');
    expect(truncateHash('abcdefgh', 8, 6)).toBe('abcdefgh');
  });
});
