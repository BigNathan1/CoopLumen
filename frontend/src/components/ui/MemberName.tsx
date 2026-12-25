'use client';

import { CopyToClipboard } from './CopyToClipboard';

export interface MemberNameProps {
  /** Full Stellar address; always reachable on hover and through screen readers. */
  address: string;
  /** Per-community display name. Blank or missing falls back to the address. */
  name?: string | null;
  /** Adds a copy button for the full address. */
  copyable?: boolean;
  /** Characters kept from the start and end of an address shown without a name. */
  startLength?: number;
  endLength?: number;
  className?: string;
}

function shortAddress(address: string, start: number, end: number): string {
  return address.length > start + end + 1
    ? `${address.slice(0, start)}…${address.slice(-end)}`
    : address;
}

/**
 * Shows a member by display name, or by shortened address when they have none.
 *
 * The name is rendered as a React text child, so it is escaped like any other
 * string; never switch this to `dangerouslySetInnerHTML`. The full address
 * stays available on hover (`title`), to screen readers (visually hidden
 * text) and, with `copyable`, on the clipboard.
 */
export function MemberName({
  address,
  name,
  copyable = false,
  startLength = 4,
  endLength = 4,
  className,
}: MemberNameProps) {
  const label = name?.trim();

  return (
    <span className={className}>
      {label ? (
        <span title={address}>
          {label}
          <span className="sr-only"> (address {address})</span>
        </span>
      ) : (
        <code title={address}>{shortAddress(address, startLength, endLength)}</code>
      )}
      {copyable && (
        <CopyToClipboard value={address} label="Copy address" copiedLabel="Address copied" />
      )}
    </span>
  );
}
