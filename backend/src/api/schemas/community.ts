import { isIP } from 'node:net';
import { z } from 'zod';
import { isValidStellarPublicKey } from '../utils/stellar';

const stellarPublicKey = z
  .string()
  .trim()
  .refine(isValidStellarPublicKey, { message: 'Invalid Stellar public key' });

const role = z.enum(['admin', 'treasurer', 'member', 'observer']);

export const createCommunitySchema = z.object({
  name: z.string().trim().min(2).max(64),
  description: z.string().trim().max(500).optional(),
  issuerPublicKey: stellarPublicKey,
  assetCode: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[a-zA-Z0-9]+$/, { message: 'Asset code must be alphanumeric' }),
  assetIssuer: stellarPublicKey,
});

// Settings is an open JSON object; only the keys the API acts on are checked,
// and every other key is kept as the caller sent it.
const communitySettingsSchema = z
  .object({
    ltvLimit: z
      .number()
      .min(0, { message: 'ltvLimit must be greater than or equal to 0' })
      .max(1, { message: 'ltvLimit must be less than or equal to 1' })
      .optional(),
  })
  .passthrough();

export const updateCommunitySchema = z
  .object({
    name: z.string().trim().min(2).max(64).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    settings: communitySettingsSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.name === undefined &&
      value.description === undefined &&
      value.settings === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requestBody'],
        message: 'At least one of name, description, or settings must be provided',
      });
    }
  });

export const addMemberSchema = z.object({
  stellarAddress: stellarPublicKey,
  role: role.optional(),
});

export const updateMemberSchema = z.object({
  role,
});

function isRestrictedIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function expandIpv6Groups(host: string): number[] | null {
  let normalized = host.toLowerCase();
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.includes('.')) {
    const v4 = parseIpv4Octets(normalized.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0) return null;

  const full =
    halves.length === 2 ? [...left, ...Array<string>(missing).fill('0'), ...right] : left;
  if (full.length !== 8) return null;

  const groups = full.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.some((g) => Number.isNaN(g)) ? null : groups;
}

function isRestrictedIpv6(host: string): boolean {
  const groups = expandIpv6Groups(host);
  if (!groups) return true;

  const allZeroPrefix = groups.slice(0, 5).every((g) => g === 0);
  if (allZeroPrefix && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }

  if (allZeroPrefix && (groups[5] === 0xffff || groups[5] === 0)) {
    const v4: [number, number, number, number] = [
      (groups[6] >> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >> 8) & 0xff,
      groups[7] & 0xff,
    ];
    if (isRestrictedIpv4(v4)) return true;
  }

  const first = groups[0];
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0;
}

function validatePublicHttpsAvatarUrl(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return 'avatarUrl must be a valid URL';
  }

  if (parsed.protocol !== 'https:') {
    return 'avatarUrl must use https:';
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return 'avatarUrl must not contain embedded credentials';
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!rawHost || rawHost.includes('%')) {
    return 'avatarUrl host is not allowed';
  }

  if (rawHost === 'localhost' || rawHost.endsWith('.localhost')) {
    return 'avatarUrl must not target a private or loopback host';
  }

  const unbracketed =
    rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const ipVersion = isIP(unbracketed);

  if (ipVersion === 4) {
    const octets = parseIpv4Octets(unbracketed);
    if (!octets || isRestrictedIpv4(octets)) {
      return 'avatarUrl must not target a private or loopback host';
    }
  } else if (ipVersion === 6 && isRestrictedIpv6(unbracketed)) {
    return 'avatarUrl must not target a private or loopback host';
  }

  return null;
}

export const setAvatarSchema = z.object({
  avatarUrl: z
    .string()
    .trim()
    .max(2048)
    .superRefine((value, ctx) => {
      const errorMessage = validatePublicHttpsAvatarUrl(value);
      if (errorMessage !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: errorMessage,
        });
      }
    }),
});

/** Validates the `:id` path parameter on treasury and other community routes. */
export const communityIdParamsSchema = z.object({
  id: z.string().uuid({ message: 'Community ID must be a valid UUID' }),
});

export const getCommunitiesQuerySchema = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1, { message: 'Page must be greater than or equal to 1' })
    .default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, { message: 'Limit must be greater than or equal to 1' })
    .max(100, { message: 'Limit must be less than or equal to 100' })
    .default(20),
  offset: z.coerce
    .number()
    .int()
    .min(0, { message: 'Offset must be greater than or equal to 0' })
    .optional(),
  search: z.string().trim().default(''),
  sortBy: z.enum(['created_at', 'name', 'updated_at']).default('created_at'),
  order: z
    .preprocess(
      (val) => (typeof val === 'string' ? val.toUpperCase() : val),
      z.enum(['ASC', 'DESC'])
    )
    .default('DESC'),
});
