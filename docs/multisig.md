# Multi-Signature Treasury Controls & Batch Operations

## 1. Overview

CoopLumen provides cooperative communities, NGOs, and shared treasuries with decentralized fund management on the Stellar blockchain. When a community outgrows a single trusted administrator, **Multi-Signature (Multi-Sig)** controls allow $N$-of-$M$ signers to co-govern treasury funds without intermediaries.

Key capabilities:

- **$N$-of-$M$ Threshold Governance**: Transactions require a configurable threshold of signer weights before they can be submitted to the Stellar network.
- **Off-Chain Proposal & Signature Aggregation**: The backend coordinates multi-sig proposals, notifies co-signers, aggregates signed transaction XDR envelopes, and tracks execution status.
- **Atomic Batch Disbursements**: Multiple payment operations are packaged into a single Stellar transaction envelope, saving transaction fees and ensuring atomic settlement.

---

## 2. Stellar Multi-Signature Model

Stellar natively supports multi-signature accounts at the protocol layer without requiring custom smart contracts for standard account operations.

### Thresholds and Weights

Every Stellar account defines three operation thresholds:

1. **Low Threshold**: Used for `allow_trust` and bump sequence operations.
2. **Medium Threshold**: Used for standard operations, including payments (`payment`, `path_payment_strict_send`, `create_account`).
3. **High Threshold**: Used for administrative operations (`set_options` to modify signers or thresholds, `account_merge`).

Each signer on the account is assigned an integer **weight**. When a transaction is submitted:
$$\sum_{\text{signers with valid signatures}} \text{weight} \ge \text{Operation Threshold}$$

### Example 2-of-3 Setup

| Signer             | Role                  | Weight |
| ------------------ | --------------------- | ------ |
| Signer 1 (`GA...`) | President / Treasurer | 1      |
| Signer 2 (`GB...`) | Co-founder            | 1      |
| Signer 3 (`GC...`) | Auditor / Member      | 1      |

- **Medium Threshold**: `2`
- **Behavior**: Any 2 of the 3 signers must sign a payment transaction for it to be accepted on-chain.

---

## 3. Multi-Sig Proposal Lifecycle

```
┌─────────────┐       ┌─────────────┐       ┌─────────────┐       ┌─────────────┐
│ 1. PROPOSE  ├──────►│ 2. CO-SIGN  ├──────►│ 3. APPROVED ├──────►│ 4. EXECUTE  │
│  (Pending)  │       │ (Collecting)│       │  (Ready)    │       │ (Executed)  │
└──────┬──────┘       └──────┬──────┘       └─────────────┘       └─────────────┘
       │                     │
       ▼                     ▼
┌───────────────────────────────────┐
│           REJECTED                │
│     (Rejected by Co-Signer)       │
└───────────────────────────────────┘
```

1. **Proposal (`pending`)**: A community member or officer initiates a multi-sig action (such as a batch treasury payout). The backend creates an unsigned Stellar transaction envelope with appropriate `timeBounds` and registers the request.
2. **Co-Signing**: Co-signers review the proposal details, verify the destination addresses and amounts, and sign the transaction XDR using their Stellar wallet (e.g. Freighter).
3. **Threshold Attainment (`approved`)**: Once `current_signatures >= required_signatures`, the proposal automatically transitions to `approved`. The aggregated transaction envelope is ready for on-chain submission.
4. **Execution (`executed`)**: Any signer or automated executor submits the fully signed transaction envelope to the Stellar network (Horizon / RPC). The resulting on-chain transaction hash (`stellar_tx_hash`) is recorded, and the request is marked `executed`.
5. **Rejection (`rejected`)**: If a co-signer rejects the proposal, it transitions to `rejected` with a recorded `rejection_reason`.

---

## 4. Atomic Batch Operations

Batch operations combine multiple disbursements into a single transaction envelope.

### Advantages:

- **Atomic Execution**: All payments succeed together or the entire batch fails; no partial payouts or inconsistent ledger states.
- **Fee Efficiency**: A single base transaction fee covers all operations.
- **Single Sequence Number**: Prevents sequence number race conditions across concurrent disbursements.

### Builder Details (`backend/src/contracts/transactions.ts`):

```typescript
import { buildMultiSigPayment } from './contracts/transactions';

const { xdr, requiredWeight, availableWeight, minimumSignatures } = await buildMultiSigPayment({
  sourcePublicKey: treasuryAddress,
  destinationPublicKey: recipientAddress,
  assetCode: 'ECO',
  assetIssuer: issuerAddress,
  amount: '500.0000000',
  memo: 'Disbursement #1',
  timeoutSeconds: 86400, // 24-hour signature collection window
});
```

---

## 5. REST API Reference

### Authorization

Reads are public. Every write needs a signed-in session (`Authorization: Bearer` or the session cookie), and the caller must be an active **admin or treasurer** of the request's community — the community's co-signers. Otherwise the API returns `401` (not signed in) or `403` (not a co-signer).

| Action  | Who may call it                                 | Main checks                                                                                                                                                                                            |
| ------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Create  | Co-signers                                      | The caller is the proposer. `required_signatures` defaults to the community threshold (`settings.multisig.threshold`, default 2) and can only raise it. `transaction_xdr` must parse for this network. |
| Approve | Co-signers, once each                           | `signed_xdr` is required when the request has a transaction: same transaction hash, with a valid signature by the caller. Only that signature is merged into the stored envelope.                      |
| Reject  | Co-signers; the proposer may withdraw their own | Pending or approved requests only. A withdrawal sets `cancelled`; `rejected_by` records who acted.                                                                                                     |
| Execute | Co-signers                                      | Approved requests only. A `stellar_tx_hash` must equal the request's transaction hash and be successful on Horizon; a `signed_xdr` must be the same transaction.                                       |

Approvals are stored one row per signer in `multisig_approvals`; `current_signatures` is derived from them. Requests past `expires_at` become `expired` instead of being approved.

### 1. Create a Multi-Sig Request

- **Endpoint**: `POST /api/v1/multisig/community/:communityId`
- **Request Body** (the proposer is the signed-in account; `proposer_address` is optional and must match it if sent):
  ```json
  {
    "action": "payment",
    "title": "Community Water Well Grant",
    "description": "Disburse 500 ECO tokens to contractor",
    "payload": {
      "recipient": "GCATS5YOVB6ROX2WUNKGNQ2MP3GMXDMKSG2O4N5CLX3A6W4PZGZZI55U",
      "amount": "500.0000000"
    },
    "transaction_xdr": "AAAAAgAAAA...",
    "required_signatures": 2,
    "expires_at": "2026-12-31T23:59:59Z"
  }
  ```
- **Response**: `201 Created` with the newly created `MultiSigRow`.

### 2. List Community Requests

- **Endpoint**: `GET /api/v1/multisig/community/:communityId?status=pending&page=1&limit=20`
- **Response**: `200 OK` with paginated `data` array and pagination `meta`.

### 3. Get Request Details

- **Endpoint**: `GET /api/v1/multisig/requests/:id`
- **Response**: `200 OK` with the request row plus `approvals` (`signer_address`, `approved_at`).

### 4. Approve / Co-Sign Request

- **Endpoint**: `POST /api/v1/multisig/requests/:id/approve`
- **Request Body**:
  ```json
  {
    "signed_xdr": "AAAAAgAAAA...<the request's transaction_xdr, signed by you>"
  }
  ```
- **Response**: `200 OK` with updated status and signature count. `409` if you already approved or the request is not pending; `422` if the signature or transaction does not match.

### 5. Reject Request

- **Endpoint**: `POST /api/v1/multisig/requests/:id/reject`
- **Request Body**:
  ```json
  {
    "reason": "Amount exceeds approved budget for Q3"
  }
  ```
- **Response**: `200 OK` with status `rejected` (or `cancelled` when the proposer withdraws).

### 6. Execute Request

- **Endpoint**: `POST /api/v1/multisig/requests/:id/execute`
- **Request Body**:
  ```json
  {
    "stellar_tx_hash": "3389e9f0f73b654dd0c09b3e933a29566e3716e0885b937657f6829496386fd2"
  }
  ```
- Alternatively send `signed_xdr` (the same transaction) or an empty body to submit the stored, co-signed envelope.
- **Response**: `200 OK` with status `executed`. `409` unless the request is `approved`; `422` if the hash or envelope is not this request's transaction or the transaction did not succeed.

---

## 6. Frontend Integration

The treasury page (`/communities/[id]/treasury`) has a **Treasury approvals** section (`frontend/src/components/multisig/TreasuryApprovals.tsx`):

- Requests are listed with status and signature progress, filtered by "Awaiting signatures", "Ready to execute", "Executed" or "All". Selecting one opens `MultiSigProposalDetail`, loaded through `useMultiSigRequest(id)` so it always has the latest stored transaction and the approvals list.
- **Approve & Sign** asks Freighter (`useFreighterSign`) to sign the request's stored `transaction_xdr` and sends the signed envelope to the approve endpoint. Each co-signer signs the latest stored envelope, which already carries earlier signatures. Requests without a transaction are approved without opening the wallet.
- **Execute Proposal** asks the API to submit the co-signed transaction. **Record Submitted Transaction** records a hash for a transaction submitted outside CoopLumen; the API checks it is the request's transaction and that it succeeded.
- The proposer sees **Withdraw** instead of **Reject**.
- Action buttons appear only for admins and treasurers whose wallet is on the app's network. Other visitors see the requests read-only, with a note explaining why; a wallet on the wrong network gets a "Switch Freighter to …" warning instead of a signature the API would reject.

Other pieces:

- **`MultiSigProposalList`**: an older list component with a different data shape; not used by the treasury page.
- **`BatchDisbursementForm`**: form for multi-destination batch disbursements with CSV upload or manual rows. Creating requests from the UI is not wired up yet.
- **`useMultiSig` hook**: SWR-powered list with create, approve, reject and execute actions; `executeRequest(id)` without a hash submits the co-signed transaction.

---

## 7. Security & Operational Guarantees

1. **Transaction Time Bounds**: All multi-sig envelopes enforce strict `minTime` and `maxTime` bounds. If co-signers do not meet threshold before `maxTime`, the envelope expires safely without risk of late execution.
2. **Deterministic Sequence Numbers**: Envelopes are built against the current sequence number of the source treasury account.
3. **Co-signer authorization**: Only signed-in admins and treasurers of the community can create, approve, reject or execute requests (see the Authorization table above).
4. **No transaction swapping**: Approvals must sign the request's exact transaction, and only the approver's own verified signature is stored. The transaction cannot be replaced after creation; a change needs a new request.
5. **One approval per signer**: Approvals are unique per signer and request, so the count cannot be inflated.
6. **Network remains the authority**: The off-chain threshold coordinates signers; the treasury account's on-chain signer weights and thresholds decide whether the transaction is valid. The backend does not yet compare the two (see the issue on managing treasury signers from the UI).
