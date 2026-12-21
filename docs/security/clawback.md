# Clawback & Lost-Wallet Recovery

CoopLumen supports **opt-in** Stellar asset clawback so savings groups and cooperatives can recover tokens from a member's lost phone or compromised wallet and reissue them to a replacement wallet.

## The Trust Trade-Off (Read Before Enabling)

Enabling `AUTH_CLAWBACK_ENABLED` is a fundamental custody and trust decision:

- **What you gain:** A member who loses their private key does not permanently lose their community tokens. After community approval, the issuer can recover the exact balance from the old address and pay it to the member's new address in one atomic transaction.
- **What you give up (the trade-off):** **Clawback means the community issuer can take tokens back from any holder wallet at any time**, without the holder's signature. Even if recovery is gated in the CoopLumen API, the on-chain Stellar issuer key (or multisig quorum) still holds technical authority to execute `Operation.clawback`.
- **Who should enable it:** Communities that explicitly want custodial recovery rights (for example, local savings groups whose members accept governance-controlled key recovery).
- **Who should leave it off:** Communities that want bearer-asset finality where no one—not even the issuer—can remove tokens from a member's wallet.

Because `AUTH_CLAWBACK_ENABLED` must be set **at issuance** (before tokens are distributed to trustlines that should be clawbackable), CoopLumen treats it as strictly **opt-in** and defaults to disabled (`clawbackEnabled: false`).

## How Opt-In Issuance Works

Pass `clawbackEnabled: true` to `POST /api/v1/tokens/build-issue` (or `issueAsset` / `buildUnsignedIssueAsset`):

- Stellar requires `AUTH_REVOCABLE` (`0x2`) to be set alongside `AUTH_CLAWBACK_ENABLED` (`0x8`).
- CoopLumen prepends `Operation.setOptions({ setFlags: AuthRevocableFlag | AuthClawbackEnabledFlag })` before the initial `Operation.payment` in the same transaction, ensuring the flags are active before any tokens leave the issuer.
- When `clawbackEnabled` is omitted or `false`, no issuer flag operation is added.

## Lost-Wallet Recovery Flow

`POST /api/v1/tokens/clawback/build-recovery` builds an unsigned XDR envelope for client-side signing by the issuer wallet (or multisig signers):

1. **Role check:** Caller must be an authenticated `admin` or `treasurer` of `communityId`.
2. **Community token match:** `assetCode` and `issuerPublicKey` must match the community record.
3. **Approval gate:** Request must include either:
   - `proposalId` pointing to a `passed` or `executed` governance proposal for `communityId`, **or**
   - `multisigRequestId` pointing to an `approved` or `executed` multisig request for `communityId`.
     Missing approval references are rejected with `400`; unapproved or wrong-status references are rejected with `403`; unknown IDs are rejected with `404`.
4. **On-chain flag check:** Loads the issuer account from Horizon and rejects with `409` if `flags.auth_clawback_enabled` is not enabled.
5. **Atomic operations:** Builds a single transaction with:
   - `Operation.clawback({ asset, from: fromPublicKey, amount })`
   - `Operation.payment({ destination: toPublicKey, asset, amount })`
     Both operations succeed or fail together. The destination wallet must already have a trustline for the asset.
6. **Audit trail:** Writes a `token_clawback_recovery` record to `audit_log` capturing `actor_address`, `ip_address`, `communityId`, `assetCode`, `issuerPublicKey`, `fromPublicKey`, `toPublicKey`, `amount`, and `approvedBy` (`type`, `id`, `status`).

## Mitigating Issuer Risk

If your community enables clawback:

- Put the issuer account behind **multisig** (see [docs/multisig.md](../multisig.md)) so no single person can sign a clawback alone.
- Require on-chain/off-chain **governance proposals** before building recovery transactions.
- Communicate clearly to members before they opt into a trustline that the asset is clawback-enabled.
- Review `audit_log` entries for `action = 'token_clawback_recovery'` periodically.
