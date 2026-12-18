import { compareDecimalStrings, formatStroopsAsXlm, multiplyDecimalByInt } from '@/lib/format';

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
