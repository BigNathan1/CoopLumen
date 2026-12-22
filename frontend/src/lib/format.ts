/**
 * Formats a decimal string for display without going through floating point,
 * so 7-decimal Stellar amounts never lose precision: `1234.5000000` -> `1,234.5`.
 */
export function formatAmount(amount: string): string {
  const trimmed = amount.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return trimmed;

  const [, sign, integer, fraction = ''] = match;
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const decimals = fraction.replace(/0+$/, '');
  return `${sign}${grouped}${decimals ? `.${decimals}` : ''}`;
}

/**
 * Truncates a Stellar address or hash for display.
 * `GABCDEFGH...` -> `GABCDE...EFGH`. Short values pass through unchanged.
 */
export function truncateAddress(address: string, start = 6, end = 4): string {
  if (address.length <= start + end + 3) return address;
  return `${address.slice(0, start)}…${address.slice(-end)}`;
}

/**
 * Truncates a hash for display.
 */
export function truncateHash(hash: string, start = 8, end = 6): string {
  if (hash.length <= start + end + 3) return hash;
  return `${hash.slice(0, start)}...${hash.slice(-end)}`;
}

const STROOP_DECIMALS = 7;
const STROOP_DIVISOR = BigInt(10 ** STROOP_DECIMALS);

/**
 * Parses a non-negative Stellar decimal string (up to 7 decimal places) into
 * integer stroop units using BigInt so arithmetic never touches floating point.
 */
function parseStroops(amount: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount.trim());
  if (!match) return null;
  const [, whole, fraction = ''] = match;
  return BigInt(whole + fraction.padEnd(STROOP_DECIMALS, '0'));
}

/**
 * Formats integer stroop units back into a trimmed decimal string.
 */
function formatStroopUnits(units: bigint): string {
  const whole = units / STROOP_DIVISOR;
  const fraction = (units % STROOP_DIVISOR)
    .toString()
    .padStart(STROOP_DECIMALS, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole.toString()}.${fraction}` : whole.toString();
}

/**
 * Multiplies a positive/non-negative decimal string (up to 7 decimal places)
 * by a non-negative integer using BigInt math instead of floating point.
 */
export function multiplyDecimalByInt(amount: string, count: number): string | null {
  if (!Number.isInteger(count) || count < 0) return null;
  const units = parseStroops(amount);
  if (units === null) return null;
  return formatStroopUnits(units * BigInt(count));
}

/**
 * Compares two non-negative decimal strings accurately using BigInt math.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareDecimalStrings(a: string, b: string): number {
  const unitsA = parseStroops(a) ?? BigInt(0);
  const unitsB = parseStroops(b) ?? BigInt(0);
  if (unitsA === unitsB) return 0;
  return unitsA < unitsB ? -1 : 1;
}

/**
 * Converts a stroop integer string (e.g. `"300"`) into an XLM display string
 * (e.g. `"0.00003 XLM"`) using BigInt math.
 */
export function formatStroopsAsXlm(stroops: string): string {
  const trimmed = stroops.trim();
  if (!/^\d+$/.test(trimmed)) return trimmed;
  return `${formatStroopUnits(BigInt(trimmed))} XLM`;
}
