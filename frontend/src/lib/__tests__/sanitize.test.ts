import { sanitizeUserText } from '../sanitize';

describe('sanitizeUserText', () => {
  it('returns an empty string for null, undefined and empty input', () => {
    expect(sanitizeUserText(null)).toBe('');
    expect(sanitizeUserText(undefined)).toBe('');
    expect(sanitizeUserText('')).toBe('');
  });

  it('leaves safe plain text unchanged', () => {
    expect(sanitizeUserText('Hello, community!')).toBe('Hello, community!');
    expect(sanitizeUserText('100 XLM transfer confirmed')).toBe('100 XLM transfer confirmed');
  });

  it('removes script tags', () => {
    expect(sanitizeUserText('<script>alert(1)</script>')).not.toContain('<script');
    expect(sanitizeUserText('<script>alert(1)</script>')).not.toContain('</script>');
  });

  it('removes script tags regardless of case and attributes', () => {
    expect(sanitizeUserText('<SCRIPT>alert(1)</SCRIPT>')).not.toContain('<script');
    expect(sanitizeUserText('<script type="text/javascript">alert(1)</script>')).not.toContain(
      '<script'
    );
  });

  it('strips event handler attributes', () => {
    expect(sanitizeUserText('<img onerror="alert(1)" src="x">')).not.toContain('onerror');
    expect(sanitizeUserText('<div onclick="alert(1)">hi</div>')).not.toContain('onclick');
    expect(sanitizeUserText('<body onload="alert(1)">hi</body>')).not.toContain('onload');
  });

  it('removes javascript: URLs', () => {
    expect(sanitizeUserText('<a href="javascript:alert(1)">click</a>')).not.toContain(
      'javascript:'
    );
    expect(sanitizeUserText('<a href="JAVA SCRIPT:alert(1)">click</a>')).not.toContain(
      'javascript'
    );
  });

  it('neutralizes nested payloads', () => {
    expect(sanitizeUserText('<div><script>alert(1)</script><p>safe</p></div>')).toContain('safe');
    expect(sanitizeUserText('<div><script>alert(1)</script><p>safe</p></div>')).not.toContain(
      '<script'
    );
  });

  it('neutralizes encoded and obfuscated payloads', () => {
    expect(sanitizeUserText('&lt;script&gt;alert(1)&lt;/script&gt;')).not.toContain('<script');
    expect(sanitizeUserText('<img src=x onerror=alert(1)>')).not.toContain('onerror');
    expect(sanitizeUserText('<<script>alert(1)</script>')).not.toContain('<script');
  });

  it('leaves plain text with comparison characters intact', () => {
    expect(sanitizeUserText('a & b')).toBe('a & b');
  });

  it('still leaves surrounding safe markup content intact', () => {
    // Content is kept (KEEP_CONTENT), only dangerous elements/attributes go.
    expect(sanitizeUserText('<p>Hello <strong>world</strong></p>')).toContain('Hello');
  });
});
