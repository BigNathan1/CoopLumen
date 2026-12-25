# Cross-Border Remittance Corridors via SEP-24 and SEP-31

**Status:** design only — no implementation code. This document implements the
Phase 4 roadmap item "Cross-border remittance corridors via Stellar anchor
network" ([PRD §8](../PRD.md#8-roadmap)) and addresses the diaspora remittance
pain point in [PRD §2](../PRD.md#2-problem-statement) (diaspora communities pay
high remittance fees; NGOs and co-ops rely on wire transfers with 3–7% fees and
3–5 day settlement times, per the PRD's Problem Statement).

**Related docs:**

- [docs/kyc.md](kyc.md) — the SEP-12 baseline this design builds on (status
  mapping, callback verification, data-minimization rules).
- [docs/compliance.md](compliance.md) — the non-custodial stance, the
  unverified daily limit, and the stated limitation that mainnet operation with
  fiat-pegged anchors requires licensed anchor partnerships.

**Out of scope:** any implementation code. This document is a design sketch:
tables, endpoints, and file locations are named for planning only.

**Sourcing rule:** every factual claim about a SEP or a regulatory matter below
carries a markdown link to its source. Corridor/anchor entries marked
**candidate — to be verified** have _not_ been confirmed and must not be relied
on until checked against the verification checklist in
[§6](#6-candidate-anchors-for-two-corridors).

---

## 1. User journey

Two personas: the **sender** (a diaspora member, e.g. in the US or UK) and the
**receiver** (family or a community member, e.g. in Nigeria or Ghana). Anchors
are Stellar's on/off-ramps to traditional financial rails, typically operated
by licensed financial institutions or fintechs
([Stellar docs: Anchors](https://developers.stellar.org/docs/learn/fundamentals/anchors)).

### 1.1 Sender journey (SEP-24 interactive path)

1. **Authenticate** — the sender signs in to CoopLumen with their Freighter
   wallet and community membership, as in existing flows.
2. **Pick a corridor** — the UI shows enabled corridors (origin currency,
   destination country/currency, payout method, indicative fee and FX rate
   from the anchor's [`GET /info`](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#info)
   and, where available,
   [SEP-38 quotes](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md)).
3. **KYC if needed** — if the anchor requires customer information, the sender
   completes the SEP-12 flow described in [kyc.md](kyc.md) (fields rendered
   from the provider's `GET /customer` response, submitted via
   `PUT /customer`, status persisted as `provider_reference` + mapped status).
   Under [SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md)
   the anchor may instead collect KYC itself inside its hosted interactive UI,
   in which case CoopLumen only relays the URL.
4. **Start the transfer** — CoopLumen (authenticated with a
   [SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
   token) calls
   `POST /transactions/withdraw/interactive`
   ([SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#withdraw))
   and receives an interactive `url` plus a transaction `id`.
5. **Anchor-hosted step** — the sender completes the anchor's webview (amount,
   payout details, KYC, fees/FX disclosure). The Stellar docs describe this
   hosted UX explicitly: the wallet "must open a webview hosted by a
   third-party anchor"
   ([SEP-24 wallet guide](https://developers.stellar.org/docs/build/apps/wallet/sep24),
   [SEP overview](https://developers.stellar.org/docs/learn/fundamentals/stellar-ecosystem-proposals)).
6. **Sign the on-chain leg** — when the transaction reaches
   `pending_user_transfer_start`
   ([SEP-24 statuses](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#transaction-status)),
   the sender signs the Stellar payment to the anchor's `withdraw_anchor_account`
   with the provided `withdraw_memo` using Freighter — CoopLumen never holds the
   key (non-custodial stance, [compliance.md §5](compliance.md)).
7. **Track to completion** — CoopLumen polls `GET /transaction` and/or receives
   a signed status callback until `completed`, `refunded`, `expired`, or `error`
   ([SEP-24 statuses](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#transaction-status)),
   and shows the payout reference (e.g. a cash-pickup code) to the sender.
8. **Notify** — the transfer appears in community transaction history with the
   on-chain hash linked to the anchor transaction id.

### 1.2 Receiver journey

The receiver experience differs by payout mode:

- **Cash pickup / bank / mobile-money payout** — the receiver never touches
  Stellar. They receive a reference (or bank/mobile-money credit) from the
  anchor. In the SEP-24 MoneyGram-style flow the sender initiates the
  withdrawal and shares the reference number; the anchor's docs describe
  exactly this hand-off
  ([MoneyGram Ramps developer docs](https://developers.stellar.org/docs/tools/ramps/moneygram)).
  Under [SEP-31](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md)
  the receiving anchor collects the receiver's KYC and payout "rails" data
  from the sending side and delivers fiat to the receiver's local financial
  account — the receiver "doesn't need to do anything, or know anything about
  this payment" beyond providing account details
  ([SEP-31 example](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#example)).
- **Receive USDC on Stellar** — the receiver is (or becomes) a CoopLumen
  member with a Freighter wallet; funds arrive on-chain and can fund a
  community treasury disbursement, a loan, or a personal balance. Receiver KYC,
  if required by the anchor, follows the same [SEP-12 flow](kyc.md).

Sender-visible status must never expose receiver PII: the UI shows only
anchor-provided statuses and safe messages, consistent with the message
filtering rules in [kyc.md](kyc.md).

---

## 2. SEP-24 (interactive) vs SEP-31 (cross-border) trade-offs

Both SEPs are Active in the SEP registry
([ecosystem directory](https://github.com/stellar/stellar-protocol/tree/master/ecosystem)).

| Dimension                  | [SEP-24 — Hosted Deposit and Withdrawal](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md)                                                                                                                                                                                                                                            | [SEP-31 — Cross-Border Payments API](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md)                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What it standardizes       | Wallet ⇄ one anchor: interactive on/off-ramp via an anchor-hosted UI (`POST /transactions/{deposit,withdraw}/interactive`, `GET /info`, `GET /transaction(s)`) ([endpoints](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#api-endpoints))                                                                                          | Two anchors (sending ⇄ receiving) moving fiat-to-fiat cross-border, with Stellar as the middle hop (`GET /info`, `POST /transactions`, `GET /transactions/:id`) ([endpoints](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#api-endpoints))                     |
| Who collects KYC           | The anchor, inside its hosted webapp; clients "don't have to collect the anchor's required KYC information" ([Stellar docs: SEP-6 vs SEP-24](https://developers.stellar.org/docs/learn/fundamentals/anchors))                                                                                                                                                      | The sending anchor relays SEP-12 customer data for **both** sender and receiver to the receiving anchor ([SEP-31 prerequisites](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#prerequisites))                                                                  |
| Prerequisites              | `TRANSFER_SERVER_SEP0024` in [stellar.toml](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md); SEP-10 or [SEP-45](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0045.md) auth on all endpoints ([prerequisites](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#prerequisites)) | `DIRECT_PAYMENT_SERVER` in stellar.toml; **bilateral business agreement** between anchors; SEP-10 auth by the sending anchor; SEP-12 `KYC_SERVER` if KYC is required ([prerequisites](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#prerequisites))            |
| Who is the regulated party | The anchor holds licences and customer relationships; the wallet is a client.                                                                                                                                                                                                                                                                                      | Both anchors must "have the necessary licenses in their respective jurisdictions" ([SEP-31 abstract](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#abstract)) — so a CoopLumen SEP-31 integration means CoopLumen (or a partner) acts as a **sending anchor**. |
| Receiver UX                | Receiver usually needs Stellar knowledge or a shared hand-off (pickup code).                                                                                                                                                                                                                                                                                       | Receiver gets local fiat with no Stellar knowledge ([SEP-31 example](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#example))                                                                                                                                   |
| FX / quotes                | Optional [SEP-38](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md) `quote_id` on interactive requests ([asset exchanges](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#asset-exchanges))                                                                                                             | SEP-38 supports firm quotes required for the Receiving Anchor Asset Conversion strategy ([asset conversions](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#asset-conversions-and-liquidity-strategies))                                                        |
| Callbacks / status         | Signed URL callbacks with `Signature` header + `GET /transaction` polling ([callback signature](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#url-callback-signature))                                                                                                                                                             | Signed callbacks via `PUT /transactions/:id/callback` + polling ([callback](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#put-transaction-callback)); both specs require timestamp freshness of 1–2 minutes.                                                   |
| Implementation surface     | Moderate: one anchor, one hosted flow, well-trodden (MoneyGram's legacy integration is SEP-10 + SEP-24 — [MoneyGram legacy Stellar guide](https://xramps.moneygram.com/ops/developer/guides/stellar)); reference anchor server: [django-polaris](https://github.com/stellar/django-polaris); demo wallet: [sep24.stellar.org](https://sep24.stellar.org)           | Larger: bilateral agreements, per-anchor customer types, quote handling, and regulatory footing on both sides.                                                                                                                                                                                 |
| Best fit for CoopLumen     | **Phase 4A (MVP):** fastest credible corridor; CoopLumen acts as wallet/UI only.                                                                                                                                                                                                                                                                                   | **Phase 4B:** once a signed agreement with a licensed receiving anchor exists, for bank/mobile-money payout to non-member receivers.                                                                                                                                                           |

**Recommendation:** ship SEP-24 first for both pilot corridors (it preserves
the non-custodial model in [compliance.md](compliance.md) and reuses the
[kyc.md](kyc.md) SEP-12 work), and treat SEP-31 as the follow-on once an
anchor partner and a licensing stance ([§4](#4-custody-and-compliance-implications),
[§8](#8-risks-and-open-questions)) are confirmed. The two are complementary,
not alternatives: SEP-24 moves value between a member and an anchor; SEP-31
moves value between two anchors ([SEP-31 abstract](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#abstract)).

---

## 3. Required SEPs: 1, 10, 12 (and adjacent standards)

The SEP registry is the canonical list
([ecosystem directory](https://github.com/stellar/stellar-protocol/tree/master/ecosystem);
overview: [Stellar docs: SEPs](https://developers.stellar.org/docs/learn/fundamentals/stellar-ecosystem-proposals)).

### SEP-1 — `stellar.toml` discovery (required)

- Every integration starts by fetching the anchor's `stellar.toml` from its
  home domain ([SEP-1](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md)).
- Fields we must read and **allowlist** before any call:
  `TRANSFER_SERVER_SEP0024` and/or `DIRECT_PAYMENT_SERVER`, `KYC_SERVER`
  (fallback `TRANSFER_SERVER`), `WEB_AUTH_ENDPOINT`, `SIGNING_KEY`, `CURRENCIES`
  ([SEP-24 prerequisites](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#prerequisites),
  [SEP-31 prerequisites](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#prerequisites),
  discovery rule also recorded in [kyc.md](kyc.md)).
- URLs must be configuration-controlled to prevent SSRF — the same rule
  already stated for provider URLs and callbacks in [kyc.md](kyc.md).

### SEP-10 — Web authentication (required)

- All SEP-24 endpoints require a SEP-10 (or SEP-45) JWT as
  `Authorization: Bearer <jwt>`; `/info` is the only unauthenticated endpoint
  ([SEP-24 authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#authentication)).
- SEP-31 requires the sending anchor to authenticate to the receiving anchor
  via SEP-10, on an account the receiving anchor has agreed to accept
  ([SEP-31 authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#authentication)).
- **Known gap:** the current CoopLumen session is an HMAC session after a
  wallet challenge and "has not been verified as a complete SEP-10 or SEP-45
  implementation" ([kyc.md — current implementation](kyc.md)). Closing this gap
  is a prerequisite for remittances and is the first technical follow-up issue
  ([§9](#9-follow-up-issues)).
- SEP-10 `sub` may carry a memo for shared/pooled accounts, and anchors must
  treat memo-authenticated accounts distinctly
  ([SEP-24 shared accounts](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#shared-omnibus-or-pooled-accounts)) —
  relevant if community treasury keys are ever pooled.

### SEP-12 — KYC API (required)

- The full protocol baseline — endpoints, status mapping
  (`NEEDS_INFO`/`PROCESSING`/`ACCEPTED`/`REJECTED`), callbacks, privacy rules —
  is already specified in [kyc.md](kyc.md) against
  [SEP-12](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0012.md).
- Remittance-specific deltas on top of that baseline:
  - **Two customers per transfer** (sender and receiver). SEP-31 `GET /info`
    exposes `sep12.sender.types` and `sep12.receiver.types`, and a `type` is
    required whenever a SEP-12 request is associated with a `transaction_id`
    ([SEP-31 info response](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#get-info),
    [kyc.md — customer identity and type](kyc.md)).
  - Status transitions during a transfer (`pending_customer_info_update`)
    must re-enter the [kyc.md](kyc.md) field-submission loop without creating
    duplicate `kyc_records` rows
    ([SEP-31 pending customer info update](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#pending-customer-info-update)).
  - Customer records are reusable across transfers when already `ACCEPTED`
    ([SEP-31 detailed sending anchor flow](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#detailed-sending-anchor-flow)) —
    store only the opaque `provider_reference`, per [kyc.md](kyc.md).

### Adjacent standards

| SEP                                                                                     | Why it matters here                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [SEP-9](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0009.md)  | Standard KYC field names used by SEP-12 submissions ([kyc.md](kyc.md)).                                                                                                                                                                        |
| [SEP-38](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md) | Anchor RFQ: indicative/firm FX quotes with expiry — needed for honest fee/FX disclosure before the sender confirms ([SEP-24 asset exchanges](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#asset-exchanges)).  |
| [SEP-45](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0045.md) | Web auth for Soroban contract accounts; SEP-24 v3.8.0 added SEP-45 support ([SEP-24 changelog](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#changelog)) — relevant if community accounts later move on-chain. |
| [SEP-6](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0006.md)  | Programmatic (non-hosted) alternative to SEP-24; not selected for MVP because the anchor, not CoopLumen, would have to collect KYC via SEP-12 ([Stellar docs: anchors](https://developers.stellar.org/docs/learn/fundamentals/anchors)).       |

---

## 4. Custody and compliance implications

### 4.1 Custody model

- CoopLumen **stays non-custodial**: no private keys held, all on-chain steps
  signed by the member's Freighter wallet, and identity verification offloaded
  to anchors ([compliance.md §1 and §5](compliance.md)). A remittance must not
  change that: the member's funds sit in the member's own Stellar account (or
  at the anchor, between off-chain legs) at every point.
- **No platform float:** CoopLumen must never hold sender or receiver fiat or
  stablecoins on behalf of users. If a future flow requires CoopLumen to
  pre-fund a receiving anchor, that is a custody change and a new design review
  (see open question Q1 in [§8](#8-risks-and-open-questions)).
- The community treasury (multi-sig distributor accounts) can be a payout
  destination for on-chain receipts, governed by the existing
  `multisig_requests` approvals ([compliance.md §4](compliance.md)).

### 4.2 Who is regulated, where

CoopLumen's design stance for v1: **operate as a wallet/UI over licensed
anchors**, not as a money transmitter. That stance only holds if the anchors
carry the licences; verify per corridor:

| Jurisdiction                  | Requirement (candidate reading — confirm with counsel)                                                                                                                                                                                                                                                                                                                                                          | Source                                                                                                                                                                                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| United States (sending side)  | Money services businesses register federally with FinCEN and are licensed state-by-state (verify via NMLS); funds-transfer recordkeeping and "travel rule" information applies to transmittals of **$3,000 or more**.                                                                                                                                                                                           | [FinCEN](https://www.fincen.gov/), [NMLS Consumer Access](https://www.nmlsconsumeraccess.org/), [31 CFR 1010.410(e)–(f)](https://www.ecfr.gov/current/title-31/part-1010/section-1010.410)                                                                                                          |
| United Kingdom (sending side) | Money transmitters must register with HMRC as a money service business under the Money Laundering, Terrorist Financing and Transfer of Funds (Information on the Payer) Regulations 2017, and be registered/authorised by the FCA under the Payment Services Regulations.                                                                                                                                       | [HMRC: money laundering supervision for MSBs](https://www.gov.uk/guidance/money-laundering-regulations-money-service-business-registration)                                                                                                                                                         |
| Nigeria (receiving side)      | Inbound international money transfers are served by CBN-licensed **International Money Transfer Operators (IMTOs)**; the 2024 reviewed guidelines make IMTO activity **inbound-only** (no outbound), require payout in Naira, set a US$1m minimum share capital for foreign IMTOs, and require 5-year transaction record retention. The CBN publishes the list of licensed IMTOs — use it to verify candidates. | [CBN: Reviewed Guidelines of International Money Transfer Services in Nigeria (Jan 2024, PDF)](https://www.cbn.gov.ng/Out/2024/TED/Revised%20IMTO%20Guidelines%20-%20January,%202024.pdf), [CBN licensed IMTO list](https://www.cbn.gov.ng/PaymentsSystem/InternationalMoneyTransferOperators.html) |
| Ghana (receiving side)        | Payment services are licensed by the Bank of Ghana under the Payment Systems and Services Act, 2019 (Act 987); the **PSP (Enhanced)** category is the one that includes "inward international remittances services".                                                                                                                                                                                            | [BoG: licence requirements](https://www.bog.gov.gh/fintech-innovation/licence-requirements/), [BoG: Act 987](https://www.bog.gov.gh/payment-systems-and-services-act-2019-act-987/)                                                                                                                 |

### 4.3 AML, sanctions, and travel-rule data

- **Travel rule:** FATF Recommendation 16 (Payment Transparency) requires
  originator/beneficiary information to travel with cross-border payments;
  countries may apply a _de minimis_ threshold no higher than USD/EUR 1,000,
  and the revised R.16 agreed in June 2025 must be in effect by end of 2030
  ([FATF Recommendations](https://www.fatf-gafi.org/en/publications/Fatfrecommendations/Fatf-recommendations.html),
  [June 2025 R.16 update](https://www.fatf-gafi.org/en/publications/Fatfrecommendations/update-Recommendation-16-payment-transparency-june-2025.html)).
  In our model this data flows via SEP-12 customer records and SEP-31
  transaction records between anchors — CoopLumen must not strip it, and must
  retain only what its (potential) own obligations require
  ([31 CFR 1010.410(e)–(f)](https://www.ecfr.gov/current/title-31/part-1010/section-1010.410)).
- **Sanctions screening** (e.g. OFAC for US-nexus flows) is the anchors' and
  sending/receiving institutions' duty under their licences
  ([OFAC](https://ofac.treasury.gov/)); SEP-24 exposes an `on_hold` status
  specifically for compliance reviews
  ([SEP-24 statuses](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#transaction-status)).
  CoopLumen surfaces these statuses; it does not adjudicate them.
- **Audit trail:** record consent, provider, customer reference, status
  transitions, and policy version per [kyc.md](kyc.md); reuse the existing
  `audit_log` table (migration `013_create_audit_log.sql`) for transfer state
  changes.

### 4.4 Data protection

- PII stays with the anchor: only status metadata, timestamps, and provider
  references are stored ([kyc.md — fields and files](kyc.md),
  [compliance.md §2](compliance.md)).
- Jurisdictional regimes to confirm with counsel before mainnet: UK GDPR / UK
  data protection ([GOV.UK: data protection](https://www.gov.uk/data-protection));
  Nigeria's Data Protection Act 2023, which regulates cross-border transfers
  of personal data out of Nigeria
  ([NDPC: NDP Act 2023](https://ndpc.gov.ng/ndp-act-2023/)); Ghana's Data
  Protection Act, 2012 (Act 843)
  ([Ghana DPC: Act 843](https://dpc.gov.gh/regulation/instruments/act-843/)).
- Retention/deletion rules and legal-hold exceptions follow the existing
  guidance in [kyc.md — privacy and operational requirements](kyc.md).

### 4.5 Interaction with existing limits

- The unverified daily limit (`UNVERIFIED_DAILY_LIMIT`, enforced through
  `compliance_transfers` reservations — [compliance.md §3](compliance.md)) is
  denominated in community tokens and will conflict with typical remittance
  sizes. Remittances need an explicit rule (e.g. transfers that pass through
  a verified [kyc.md](kyc.md) record are exempt, mirroring the existing
  exemption) — recorded as open question Q5 in
  [§8](#8-risks-and-open-questions).

---

## 5. Corridor selection

Two corridors fit the diaspora-focused audience in [PRD §4](../PRD.md#4-target-users)
and [PRD §2](../PRD.md#2-problem-statement):

- **Corridor A — United States → Nigeria** (matches the diaspora remittance
  pain point in [PRD §2](../PRD.md#2-problem-statement); Nigeria's inbound IMTO
  framework is explicit and publicly verifiable — see
  [§4.2](#42-who-is-regulated-where) and [§6](#6-candidate-anchors-for-two-corridors)).
- **Corridor B — United Kingdom → Ghana** (a second diaspora cluster for the
  target audience; Ghana's PSP licence categories are published and publicly
  verifiable — see [§4.2](#42-who-is-regulated-where) and
  [§6](#6-candidate-anchors-for-two-corridors)).

Cost baseline for pricing claims: the World Bank tracks average remittance
costs at [Remittance Prices Worldwide](https://remittanceprices.worldbank.org/);
the specific 3–7% wire-transfer figure used for scoping is the PRD's own
([PRD §2](../PRD.md#2-problem-statement)).

---

## 6. Candidate anchors for two corridors

> **All entries below are candidates to be verified.** Nothing here is
> confirmed: each must pass the checklist at the end of this section before it
> is enabled in configuration or named in product copy.

### Corridor A — US → Nigeria

| Candidate                                          | What it offers (with source)                                                                                                                                                                                                                                                                                                                                                                                                         | SEP surface                    | Verification status                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MoneyGram Ramps**                                | USDC cash-in/cash-out at MoneyGram locations on Stellar; the legacy partner path is explicitly "SEP-10 authentication, SEP-24 interactive cash-in and cash-out" ([MoneyGram legacy Stellar guide](https://xramps.moneygram.com/ops/developer/guides/stellar)); product overview: [SDF MoneyGram page](https://stellar.org/products-and-tools/moneygram), [SDF case study](https://stellar.org/case-studies/moneygram-international). | SEP-10 + SEP-24                | **Candidate — to be verified.** Nigeria cash-out is evidenced for Stellar wallets ([report on Honeycoin × MoneyGram, covering Nigeria and Ghana](https://www.mariblock.com/stories/honeycoin-taps-moneygram-for-crypto-to-fiat-transactions-amid-increased-push-for-crypto-remittances-in)); confirm NGN payout, fees, limits, sandbox access. |
| **SureRemit** (Nigeria)                            | Nigerian non-cash remittance service using a Stellar asset (RMT) for vouchers/bill payment ([SureRemit whitepaper](https://sureremit.co/WhitePaper.pdf), [TechCrunch](https://techcrunch.com/2017/12/11/africas-sureremit-joins-the-tokenized-race-to-win-the-global-remittance-market/)); issuer account: [StellarExpert](https://stellar.expert/explorer/public/account/GDEGOXPCHXWFYY234D2YZSPEJ24BX42ESJNVHY5H7TWWQSYRN5ZKZE3N). | Asset issuer (not a cash rail) | **Candidate — to be verified.** Complementary (targeted/merchant remittance, not cash-out); confirm current operational status and SEP endpoints.                                                                                                                                                                                              |
| **Any CBN-licensed IMTO with an anchor front-end** | Use the official register to shortlist inbound-only IMTOs ([CBN licensed IMTO list](https://www.cbn.gov.ng/PaymentsSystem/InternationalMoneyTransferOperators.html)).                                                                                                                                                                                                                                                                | TBD during due diligence       | **Candidate — to be verified** (licence class, SEP support, willingness to partner).                                                                                                                                                                                                                                                           |

### Corridor B — UK → Ghana

| Candidate                                                   | What it offers (with source)                                                                                                                                                                                                                                                                               | SEP surface              | Verification status                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MoneyGram Ramps**                                         | Same USD/USDC rail as Corridor A; GBP cash-in at UK locations and Ghana cash-out are plausible but **unconfirmed** — verify country/currency coverage ([MoneyGram developer docs](https://developers.stellar.org/docs/tools/ramps/moneygram)).                                                             | SEP-10 + SEP-24          | **Candidate — to be verified.** Ghana cash-out of USDC is evidenced via Stellar wallets ([report](https://www.mariblock.com/stories/honeycoin-taps-moneygram-for-crypto-to-fiat-transactions-amid-increased-push-for-crypto-remittances-in)); confirm GBP on-ramp and GHS payout. |
| **Seevcash** (Ghana)                                        | Ghana-based fintech on Stellar using USDC for US/UK/Ghana corridors, with a MoneyGram integration and Stellar Community Fund grants ([report, Sept 2026](https://www.africainvestorreview.com/ghanaian-fintech-seevcash-secures-333-000-in-stellar-community-fund-grants-to-expand-diaspora-remittances)). | TBD during due diligence | **Candidate — to be verified** (SEP endpoints, BoG licence class, corporate stability).                                                                                                                                                                                           |
| **A Bank of Ghana–licensed PSP offering inward remittance** | BoG publishes licence categories; only PSP (Enhanced) includes inward international remittances ([BoG licence requirements](https://www.bog.gov.gh/fintech-innovation/licence-requirements/)).                                                                                                             | TBD during due diligence | **Candidate — to be verified** (licencee list, SEP support, partnership terms).                                                                                                                                                                                                   |

### Verification checklist (per candidate)

1. `stellar.toml` served at the home domain with `WEB_AUTH_ENDPOINT`,
   `TRANSFER_SERVER_SEP0024` and/or `DIRECT_PAYMENT_SERVER`, `KYC_SERVER`,
   `SIGNING_KEY` ([SEP-1](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md)).
2. Sandbox/testnet environment reachable; full happy-path run on testnet
   (SEP-10 → SEP-12 → SEP-24/31 → status to `completed`).
3. Licence evidence: CBN IMTO entry ([list](https://www.cbn.gov.ng/PaymentsSystem/InternationalMoneyTransferOperators.html))
   or BoG licencee ([licence requirements](https://www.bog.gov.gh/fintech-innovation/licence-requirements/));
   for the US/UK legs, the anchor's own regulator disclosures.
4. Commercials: fees, min/max, FX spread, payout rails, settlement times from
   `GET /info` and contract.
5. Operational: uptime/SLA, support channel, refund/expiry behaviour
   ([SEP-24 statuses](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#transaction-status)).
6. Compliance posture: sanctions screening owner, data-retention terms, and
   SEP-12 `type` allowlist values for sender and receiver.

---

## 7. Data model and API sketch

> Sketch only — no implementation code. Names below are proposals that follow
> existing repo conventions.

### 7.1 Database (new migration in `backend/src/db/migrations/`)

Next free number after `032_create_multisig_approvals.sql`, e.g.
`033_create_remittance_transfers.sql` (+ `.down.sql`), in the style of
`025_create_compliance_transfers.sql`:

- **`remittance_corridors`** — configuration rows: `origin_country`,
  `destination_country`, `origin_currency`, `destination_currency`,
  `anchor_home_domain`, `protocol` (`sep24` | `sep31`), `asset_code`,
  `asset_issuer`, `payout_methods`, `enabled`, `created_at`/`updated_at` with
  the shared `set_updated_at()` trigger.
- **`remittance_transfers`** — one row per transfer:
  - `id UUID PK`, `community_id` → `communities(id)`,
    `sender_stellar_address` (validated `^G[A-Z2-7]{55}$`, as in
    `025_create_compliance_transfers.sql`), optional `receiver_reference`
    (opaque; **no receiver PII**);
  - `corridor_id` → `remittance_corridors(id)`, `protocol`,
    `anchor_transaction_id` (unique), `stellar_tx_hash` (unique),
    `quote_id`, `amount_in`, `amount_in_asset`, `amount_out`,
    `amount_out_asset`, `amount_fee` (SEP-24/31 amount fields);
  - `status TEXT` with a CHECK constraint covering the mapped states below;
  - `idempotency_key` (linked to `023_create_idempotency_keys.sql`),
    `created_at`/`updated_at` + trigger; status transitions also appended to
    `audit_log` (`013_create_audit_log.sql`).
- **Reuse, don't duplicate:** sender/receiver KYC status stays in
  `kyc_records` (`017_create_kyc_records.sql`); only `provider_reference`s are
  referenced from the transfer row ([kyc.md](kyc.md)).

**Status mapping sketch** (source statuses:
[SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#transaction-status),
[SEP-31](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#transaction-status)):

| CoopLumen status   | SEP-24 status(es)                               | SEP-31 status(es)                      |
| ------------------ | ----------------------------------------------- | -------------------------------------- |
| `initiated`        | `incomplete`                                    | `pending_sender`                       |
| `kyc_required`     | `incomplete` (KYC step) / `pending_user`        | `pending_customer_info_update`         |
| `awaiting_payment` | `pending_user_transfer_start`                   | `pending_sender` → `pending_stellar`   |
| `processing`       | `pending_anchor`, `pending_external`, `on_hold` | `pending_receiver`, `pending_external` |
| `completed`        | `completed`                                     | `completed`                            |
| `refunded`         | `refunded`                                      | `refunded`                             |
| `expired`          | `expired`                                       | `expired`                              |
| `failed`           | `error`, `no_market`, `too_small`, `too_large`  | `error`                                |

### 7.2 Backend API (sketch of `backend/src/api/routes/`)

New router `backend/src/api/routes/remittances.ts`, registered in
`backend/src/api/routes/index.ts` under the `/api/v1` prefix, with request
schemas in `backend/src/api/schemas/remittances.ts` (pattern:
`schemas/kyc.ts`), the `{ data, meta?, error? }` envelope, and the
per-route rate-limit pattern already used for `/auth` and `/tokens`:

| Method + path                            | Purpose (sketch)                                                                                                                                               |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET  /api/v1/remittances/corridors`     | Enabled corridors with indicative fees/FX (from anchor `GET /info` / [SEP-38](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md)). |
| `POST /api/v1/remittances/quotes`        | Obtain indicative/firm quote; returns quote id + expiry.                                                                                                       |
| `POST /api/v1/remittances/transfers`     | Create a transfer (idempotent via `Idempotency-Key`); returns anchor transaction id + interactive URL.                                                         |
| `GET  /api/v1/remittances/transfers/:id` | Status + safe message + payout reference when available.                                                                                                       |
| `GET  /api/v1/remittances/transfers`     | Community-scoped history (list view).                                                                                                                          |
| `POST /api/v1/remittances/callbacks`     | Signed anchor status callback (see below).                                                                                                                     |

Service layer: `backend/src/services/remittance.ts` (pattern:
`services/compliance.ts`) plus an anchor client that performs SEP-1 discovery,
SEP-10 token exchange, and SEP-24/31 calls — with strict timeouts, bounded
retries with jitter, and idempotent behaviour exactly as required for provider
calls in [kyc.md](kyc.md).

Callbacks: verification middleware following the existing
`middleware/webhookSignature.ts` pattern used by `webhooks.ts`, but per the
SEP rules — `Signature: t=<unix>, s=<base64>` over
`<timestamp>.<wallet-host>.<body>` using the anchor's `SIGNING_KEY`, with a
1–2 minute freshness window and replay rejection
([SEP-24 callback signature](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#url-callback-signature),
[SEP-31 callback](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md#put-transaction-callback));
same discipline already documented for SEP-12 callbacks in [kyc.md](kyc.md).

Status updates: poll anchors server-side and push to the browser over the
existing SSE precedent (`backend/src/api/routes/stream.ts`, which already
emits `{ data, meta?, error? }` frames), or fall back to client polling.

### 7.3 Frontend (sketch of `frontend/src/`)

- Page: `frontend/src/app/communities/[id]/remittances/page.tsx` (pattern:
  `communities/[id]/loans/page.tsx`).
- Components: `frontend/src/components/remittance/` — `CorridorPicker`,
  `QuoteSummary` (fee/FX + expiry), `SendRemittanceForm`,
  `TransferStatusTracker` (SEP-24 interactive URL in an iframe/webview per
  [SEP-24 wallet guide](https://developers.stellar.org/docs/build/apps/wallet/sep24)),
  with module CSS and `__tests__` folders following the repo's existing
  component conventions.
- Wallet signing via Freighter as in `frontend/src/components/wallet/`;
  user-safe error surfaces via `ToastDisplay`; locale-aware copy via the
  existing `LocaleSwitcher`.

---

## 8. Risks and open questions

### Risks

| Risk                                                                  | Why it matters                                                                                                                                                                              | Mitigation hint                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Regulatory misclassification** (CoopLumen treated as a transmitter) | The costliest failure mode; licensing is per-jurisdiction ([§4.2](#42-who-is-regulated-where)).                                                                                             | Legal review before mainnet; ship on testnet first; keep the wallet-only stance.            |
| **Anchor dependency / downtime / liquidity**                          | Corridor halts if one anchor fails; anchor holds funds mid-flow.                                                                                                                            | Multi-anchor configuration, circuit breakers, status monitoring (follow-up issue 9).        |
| **SEP-10 not actually implemented**                                   | Everything authenticates on it ([kyc.md current implementation](kyc.md)); today's HMAC session is insufficient.                                                                             | Land follow-up issue 3 before any corridor work.                                            |
| **KYC friction and drop-off**                                         | Two-sided KYC on small amounts kills conversion.                                                                                                                                            | Prefer SEP-24 hosted KYC for MVP; prefill SEP-9 fields where the anchor honours them.       |
| **FX/quote expiry**                                                   | Firm quotes expire; late payments repriced ([SEP-38](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md)).                                                       | Show expiry in UI; block confirmations after expiry; disclose indicative vs firm clearly.   |
| **PII leakage**                                                       | Logs/analytics/storage of fields or documents is prohibited by [kyc.md](kyc.md).                                                                                                            | Redaction tests; store references only.                                                     |
| **Daily-limit conflicts**                                             | `compliance_transfers` 100-unit limit vs remittance sizes ([compliance.md §3](compliance.md)).                                                                                              | Decide exemption rule (Q5) before launch.                                                   |
| **Pooled/shared account ambiguity**                                   | Memo-based SEP-10 subjects and shared accounts ([SEP-24 shared accounts](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md#shared-omnibus-or-pooled-accounts)). | Restrict to one Stellar account per member in MVP; design memo handling explicitly.         |
| **Pickup-reference fraud / misdirected payouts**                      | Sender shares a cash code; social-engineering or wrong receiver data.                                                                                                                       | Confirmation screens, receiver-name confirmation where the anchor supports it, refund UX.   |
| **Corridor concentration**                                            | Single anchor per corridor = single point of failure and pricing leverage.                                                                                                                  | Keep corridor config pluggable; run the verification checklist for ≥2 anchors per corridor. |
| **Cross-border data transfer rules**                                  | Moving member data between UK/US/NG/GH jurisdictions ([§4.4](#44-data-protection)).                                                                                                         | Data-minimisation (references only); counsel review of transfer instruments.                |

### Open questions

| #   | Question                                                                                     | Suggested owner (per [PRD §11](../PRD.md#11-open-questions) style) |
| --- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Q1  | Wallet-only, or does CoopLumen ever act as a licensed sending anchor under SEP-31?           | Legal + Core Team                                                  |
| Q2  | Which protocol ships first — SEP-24 MVP (recommended) or straight to SEP-31?                 | Core Team                                                          |
| Q3  | Which anchor wins per corridor after due diligence? (extends PRD question 3)                 | Partnerships                                                       |
| Q4  | Do remittance payouts land in the community treasury (multi-sig) or member accounts?         | Community                                                          |
| Q5  | Are remittances exempt from the unverified daily limit, or must senders be `verified` first? | Core Team                                                          |
| Q6  | Must the receiver be a CoopLumen member, or can receivers be payout-only contacts?           | Product                                                            |
| Q7  | Settlement asset: USDC everywhere, or locally anchored assets where available?               | Core Team                                                          |
| Q8  | Refund/dispute SLA and UX for `refunded`/`expired` states?                                   | Product                                                            |
| Q9  | Which data-transfer instruments satisfy NDPA 2023 ss. 41–43 and UK rules?                    | Legal                                                              |

---

## 9. Follow-up issues

Each issue below is sized to **one Wave cycle** (one focused build iteration)
and is independently completable. Scope line + acceptance hint:

1. **Anchor due-diligence for both pilot corridors** — run the
   [§6](#6-candidate-anchors-for-two-corridors) checklist for MoneyGram,
   SureRemit, Seevcash and shortlisted licensed IMTOs/PSPs.
   _Acceptance:_ a dated verification record per candidate (endpoints, sandbox
   run, licence evidence, fees) with candidates promoted or rejected.
2. **SEP-1 `stellar.toml` discovery service** — fetch, parse, and allowlist
   anchor TOML; extract transfer/auth/KYC server URLs and `SIGNING_KEY`.
   _Acceptance:_ unit tests over fixture TOMLs (valid, missing fields,
   malicious URLs); only allowlisted hostnames are callable (SSRF-safe).
3. **SEP-10 web authentication client** — challenge/verify JWT for member
   Stellar accounts, closing the gap flagged in [kyc.md](kyc.md).
   _Acceptance:_ end-to-end token exchange against a sandbox anchor, including
   memo/shared-account `sub` cases; the existing HMAC session remains a
   separate, clearly-named mechanism.
4. **Remittance schema migration** — `remittance_corridors` +
   `remittance_transfers` tables with the [§7.1](#71-database-new-migration-in-backendsrcdbmigrations)
   status CHECK constraint and audit/idempotency linkage.
   _Acceptance:_ up/down migrations pass; mapping table documented; zero PII
   columns.
5. **SEP-24 transfer lifecycle API** — `backend/src/api/routes/remittances.ts`
   create/poll/history endpoints + service layer with timeouts/retries.
   _Acceptance:_ integration test completes a deposit or withdrawal against a
   sandbox anchor; responses use the standard envelope; rate limits applied.
6. **Signed anchor callbacks** — verify SEP-24/31 `Signature` headers
   (freshness + replay) and register callback URLs.
   _Acceptance:_ tests for valid, expired, replayed, and malformed signatures;
   callback destinations configuration-controlled; duplicate callbacks
   idempotent.
7. **Frontend send flow** — corridor picker, quote/fee display, SEP-24
   interactive embed, status tracker under
   `frontend/src/app/communities/[id]/remittances/`.
   _Acceptance:_ component tests green; no tokens/PII in logs or
   localStorage; mobile-responsive per [design.md](design.md).
8. **Quotes & FX disclosure (SEP-38)** — indicative/firm quote fetch, expiry
   countdown, fee breakdown before confirmation, fallback to `GET /info`.
   _Acceptance:_ expired quotes blocked with a user-safe error; displayed
   amounts match the anchor's quote/fee objects.
9. **Compliance guardrails & launch runbook** — remittance rules vs
   `compliance_transfers` limits (Q5), audit-trail entries, redaction, and
   monitoring for anchor downtime/refunds.
   _Acceptance:_ limits enforced for unverified senders; alert thresholds and
   an incident runbook documented; redaction tests pass.

---

## 10. References

**SEPs** (registry: [ecosystem directory](https://github.com/stellar/stellar-protocol/tree/master/ecosystem))

- [SEP-1: `stellar.toml`](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md)
- [SEP-6: Programmatic Deposit and Withdrawal](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0006.md)
- [SEP-9: Standard KYC Fields](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0009.md)
- [SEP-10: Web Authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
- [SEP-12: KYC API](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0012.md)
- [SEP-24: Hosted Deposit and Withdrawal](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md)
- [SEP-31: Cross-Border Payments API](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0031.md)
- [SEP-38: Anchor RFQ API](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md)
- [SEP-45: Web Authentication for Contract Accounts](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0045.md)

**Stellar documentation**

- [Anchors: on/off ramps](https://developers.stellar.org/docs/learn/fundamentals/anchors)
- [Stellar Ecosystem Proposals overview](https://developers.stellar.org/docs/learn/fundamentals/stellar-ecosystem-proposals)
- [SEP-24 wallet guide](https://developers.stellar.org/docs/build/apps/wallet/sep24)
- [Anchor Platform SEP-24 guide](https://developers.stellar.org/docs/platforms/anchor-platform/sep-guide/sep24)
- [MoneyGram Ramps developer docs](https://developers.stellar.org/docs/tools/ramps/moneygram)
- [SDF × MoneyGram product page](https://stellar.org/products-and-tools/moneygram) · [case study](https://stellar.org/case-studies/moneygram-international)
- [SEP-24 demo wallet](https://sep24.stellar.org) · [django-polaris reference anchor](https://github.com/stellar/django-polaris)
- [MoneyGram legacy Stellar (SEP-10/SEP-24) guide](https://xramps.moneygram.com/ops/developer/guides/stellar)

**Regulators and standards bodies**

- [FinCEN](https://www.fincen.gov/) · [NMLS Consumer Access](https://www.nmlsconsumeraccess.org/) · [31 CFR 1010.410](https://www.ecfr.gov/current/title-31/part-1010/section-1010.410) · [OFAC](https://ofac.treasury.gov/)
- [HMRC: money service business supervision](https://www.gov.uk/guidance/money-laundering-regulations-money-service-business-registration) · [UK data protection (GOV.UK)](https://www.gov.uk/data-protection)
- [CBN: Reviewed IMTO Guidelines (Jan 2024)](https://www.cbn.gov.ng/Out/2024/TED/Revised%20IMTO%20Guidelines%20-%20January,%202024.pdf) · [CBN licensed IMTO list](https://www.cbn.gov.ng/PaymentsSystem/InternationalMoneyTransferOperators.html)
- [Bank of Ghana: PSP licence requirements](https://www.bog.gov.gh/fintech-innovation/licence-requirements/) · [Payment Systems and Services Act, 2019 (Act 987)](https://www.bog.gov.gh/payment-systems-and-services-act-2019-act-987/)
- [Nigeria Data Protection Act 2023 (NDPC)](https://ndpc.gov.ng/ndp-act-2023/) · [Ghana Data Protection Act, 2012 (Act 843)](https://dpc.gov.gh/regulation/instruments/act-843/)
- [FATF Recommendations (incl. R.16 Payment Transparency)](https://www.fatf-gafi.org/en/publications/Fatfrecommendations/Fatf-recommendations.html) · [June 2025 R.16 update](https://www.fatf-gafi.org/en/publications/Fatfrecommendations/update-Recommendation-16-payment-transparency-june-2025.html)
- [World Bank: Remittance Prices Worldwide](https://remittanceprices.worldbank.org/)

**Anchor/corridor candidates (unverified)**

- [MoneyGram legacy Stellar guide](https://xramps.moneygram.com/ops/developer/guides/stellar) · [Honeycoin × MoneyGram report (NG/GH)](https://www.mariblock.com/stories/honeycoin-taps-moneygram-for-crypto-to-fiat-transactions-amid-increased-push-for-crypto-remittances-in)
- [SureRemit whitepaper](https://sureremit.co/WhitePaper.pdf) · [TechCrunch on SureRemit](https://techcrunch.com/2017/12/11/africas-sureremit-joins-the-tokenized-race-to-win-the-global-remittance-market/) · [SureRemit issuer on StellarExpert](https://stellar.expert/explorer/public/account/GDEGOXPCHXWFYY234D2YZSPEJ24BX42ESJNVHY5H7TWWQSYRN5ZKZE3N)
- [Seevcash SCF grants report](https://www.africainvestorreview.com/ghanaian-fintech-seevcash-secures-333-000-in-stellar-community-fund-grants-to-expand-diaspora-remittances/)

**Internal**

- [PRD §2 Problem Statement](../PRD.md#2-problem-statement) · [PRD §4 Target Users](../PRD.md#4-target-users) · [PRD §8 Roadmap](../PRD.md#8-roadmap) · [PRD §11 Open Questions](../PRD.md#11-open-questions)
- [docs/kyc.md](kyc.md) · [docs/compliance.md](compliance.md) · [docs/design.md](design.md)
