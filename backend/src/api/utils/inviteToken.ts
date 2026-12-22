import { createHash, randomBytes } from 'crypto';

/** Generates a URL-safe cryptographically random invite token. */
export function generateInviteToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Hashes a raw invite token with SHA-256 so raw secrets are never persisted. */
export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface InviteLifecycleFields {
  revoked_at: string | Date | null;
  expires_at: string | Date | null;
  max_uses: number | null;
  uses_count: number;
}

export type InviteStatusReason = 'ok' | 'revoked' | 'expired' | 'exhausted';

/** Evaluates whether an invite can still be redeemed at `now`. */
export function checkInviteUsability(
  invite: InviteLifecycleFields,
  now: Date = new Date()
): InviteStatusReason {
  if (invite.revoked_at) return 'revoked';
  if (invite.expires_at && new Date(invite.expires_at).getTime() <= now.getTime()) {
    return 'expired';
  }
  if (invite.max_uses !== null && invite.uses_count >= invite.max_uses) {
    return 'exhausted';
  }
  return 'ok';
}
