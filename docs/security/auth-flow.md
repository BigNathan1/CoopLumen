# Wallet-Based Authentication Flow & Architecture

This document describes CoopLumen's wallet-based authentication architecture, from Freighter wallet connection and cryptographic challenge signing to backend JWT session verification, role-based access control (RBAC), automatic 401 re-authentication, and client-side route protection.

---

## Architecture Overview

CoopLumen employs a **non-custodial, wallet-based challenge-response authentication scheme** powered by the Stellar network and the Freighter browser extension:

1. **Non-Custodial**: The backend never sees, handles, or stores user private keys. Proof of ownership is established purely via Ed25519 cryptographic signatures verified with `@stellar/stellar-sdk`'s `Keypair`.
2. **Short-Lived Challenges**: Nonces and challenge payloads expire in 5 minutes (`CHALLENGE_TTL_MS = 5 * 60 * 1000`) and are consumed upon verification, preventing replay attacks.
3. **Session Tokens**: Upon successful signature verification, the backend mints a short-lived HMAC-signed JWT session token, stored in an `httpOnly`, `SameSite=Strict` cookie (`cooplumen_session`, `Secure` in production) and returned in the JSON envelope for Bearer token authorization (`Authorization: Bearer <token>`).
4. **Token Refresh**: A companion rotated refresh token (`cooplumen_refresh` cookie) enables silent session refresh via `POST /api/v1/auth/refresh`.
5. **Backend RBAC Guarding**: Write endpoints enforce identity via `authenticateJWT` / `requireAuth` and authorization via `requireRole(['admin', 'treasurer', 'member', 'observer'])`, failing closed on unauthorized or out-of-role requests.
6. **401 Interceptor & Re-Authentication**: The frontend API client interceptor (`requestRaw` in `lib/api.ts`) detects HTTP 401 Unauthorized responses and triggers `ReauthModal` through `AuthProvider`, allowing users to re-sign and restore their session without losing form progress or navigating away.
7. **Client-Side Route Protection**: `ProtectedRoute` checks session state from `useAuth()`, displays an accessible skeleton during loading, redirects unauthenticated requests to `/`, and renders children when authenticated.

---

## Detailed Step-by-Step Flow

### 1. Challenge Issuance

- **Trigger**: User connects wallet or initiates login (`useWallet.ts` / `useAuth.tsx`).
- **Endpoint**: `POST /api/v1/auth/challenge` with body `{ address: "<publicKey>" }` (or `GET /api/v1/auth/challenge/:publicKey`).
- **Backend Operation**: Generates a cryptographically random 24-byte hex nonce and records an in-memory `PendingChallenge` mapping the public address to the challenge with a 5-minute expiration timestamp.
- **Challenge Message Format**:
  ```text
  CoopLumen authentication request
  address: <Stellar StrKey>
  nonce: <24-byte hex string>
  ```

### 2. Client-Side Challenge Signing

- **Trigger**: Frontend receives the challenge string.
- **Action**: Calls Freighter's `signMessage(challenge, { address })` from `@stellar/freighter-api`.
- **User Experience**: Freighter displays an approval prompt showing the plaintext message. The user approves using their local private key.
- **Output**: Base64-encoded Ed25519 signature.

### 3. Verification & Session Token Minting

- **Endpoint**: `POST /api/v1/auth/verify`
- **Request Body**:
  ```json
  {
    "address": "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    "challenge": "CoopLumen authentication request\naddress: ...\nnonce: ...",
    "signature": "<base64 signature>"
  }
  ```
- **Backend Verification**:
  1. Validates that the challenge exists in `pendingChallenges` for the address and is unexpired.
  2. Deletes the pending challenge immediately (single-use replay protection).
  3. Uses `Keypair.fromPublicKey(address).verify(Buffer.from(challenge, 'utf8'), Buffer.from(signature, 'base64'))`.
  4. If verification fails, rejects with HTTP 401 `{ data: null, error: "Invalid signature" }`.
  5. If valid, generates an HMAC-signed session token (`createSessionToken`) and refresh token (`issueRefreshToken`).
  6. Sets `cooplumen_session` and `cooplumen_refresh` httpOnly cookies, and returns `{ data: { token, address, expiresAt } }`.

### 4. Client State Storage & Bearer Header Injection

- **Frontend Action**: `useWallet` / `AuthProvider` sets the token via `setAuthToken(token)`.
- **Outgoing Requests**: `api.ts` checks `config.getAuthToken()` and injects `Authorization: Bearer <token>` onto authenticated requests.

### 5. Backend RBAC Verification

- **Middleware**:
  - `authenticateJWT` / `requireAuth`: Reads token from `cooplumen_session` cookie or `Authorization: Bearer` header, verifies HMAC signature, checks expiry, and sets `req.auth = { address }`.
  - `requireRole(roles)`: Queries database for active membership in `:id` community (`SELECT role FROM members WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL`). Rejects with 401 if unauthenticated, 403 if role is not permitted or member is inactive, and proceeds to controller if allowed.

### 6. Session Expiration & 401 Re-Authentication Flow

- **Trigger**: When an authenticated request fails with HTTP 401 (e.g. token expired after inactivity).
- **Interceptor**: In `frontend/src/lib/api.ts`, `requestRaw` invokes `config.onUnauthorized?.()`.
- **Modal Display**: `AuthProvider`'s subscriber sets `isReauthOpen = true`.
- **User Re-Authentication**: `ReauthModal` prompts user to re-sign with Freighter. On clicking "Re-authenticate", `reauthenticate()` requests a new challenge, prompts Freighter signing, verifies with backend, updates `setAuthToken`, and closes the modal without page reload.

---

## Authentication Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Freighter as Freighter Wallet
    participant Frontend as Frontend (Next.js / useAuth)
    participant API as Backend API (Express)
    participant Horizon as Stellar Horizon / Network
    participant DB as PostgreSQL Database

    Note over User, DB: Step 1: Wallet Connection & Challenge
    User->>Frontend: Click "Connect Freighter"
    Frontend->>Freighter: isAllowed() / getAddress()
    Freighter-->>Frontend: publicKey (e.g., GBBD...LA5)
    Frontend->>API: POST /api/v1/auth/challenge { address }
    API->>API: Generate random 24-byte nonce & store pending challenge (TTL 5m)
    API-->>Frontend: { data: { challenge: "CoopLumen auth...\nnonce: ..." } }

    Note over User, DB: Step 2: User Signing & Verification
    Frontend->>Freighter: signMessage(challenge, { address })
    Freighter->>User: Display message signing prompt
    User->>Freighter: Approve signature
    Freighter-->>Frontend: signedMessage (Base64 Ed25519 signature)
    Frontend->>API: POST /api/v1/auth/verify { address, challenge, signature }
    API->>API: Verify Ed25519 signature with Keypair.fromPublicKey()
    API->>API: Delete pending challenge (single-use)
    API->>API: Mint JWT session token & refresh token
    API-->>Frontend: Set-Cookie: cooplumen_session, cooplumen_refresh<br/>{ data: { token, address, expiresAt } }
    Frontend->>Frontend: setAuthToken(token) & set isAuthenticated=true

    Note over User, DB: Step 3: Authenticated Request with RBAC
    User->>Frontend: Submit action (e.g., Create Community Token)
    Frontend->>API: POST /api/v1/tokens/build-issue<br/>Authorization: Bearer <token>
    API->>API: authenticateJWT / requireAuth validates token signature & expiry
    API->>DB: requireRole(['admin', 'treasurer']) checks member role
    DB-->>API: member row with active role
    API-->>Frontend: 200 OK { data: { xdr: "..." } }

    Note over User, DB: Step 4: Session Expiry (401) & Re-authentication
    API-->>Frontend: 401 Unauthorized { data: null, error: "Invalid or expired session token" }
    Frontend->>Frontend: api.ts interceptor catches 401 -> triggers onUnauthorized()
    Frontend->>User: Display ReauthModal ("Session Expired")
    User->>Frontend: Click "Re-authenticate"
    Frontend->>API: POST /api/v1/auth/challenge { address }
    API-->>Frontend: { data: { challenge } }
    Frontend->>Freighter: signMessage(challenge, { address })
    Freighter->>User: Sign prompt
    User->>Freighter: Confirm
    Freighter-->>Frontend: signature
    Frontend->>API: POST /api/v1/auth/verify { address, challenge, signature }
    API-->>Frontend: 200 OK + new session token & cookies
    Frontend->>Frontend: Update setAuthToken & close ReauthModal
    Frontend->>User: Session restored
```

---

## Route Protection & Client Navigation

Client routes requiring authentication are wrapped in the `<ProtectedRoute>` component:

```mermaid
flowchart TD
    A["User navigates to route (e.g. /dashboard)"] --> B{"useAuth(): isLoading?"}
    B -- Yes --> C["Render accessible LoadingSkeleton<br/>(role='status', aria-live='polite')"]
    B -- No --> D{"useAuth(): isAuthenticated?"}
    D -- No --> E["router.replace('/')<br/>(Redirect to home, prevent history clutter)"]
    D -- Yes --> F["Render protected page children"]
```

---

## Security Invariants

| Invariant                       | Implementation Mechanism                                                                                    | Verification / Test                                                    |
| :------------------------------ | :---------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------- |
| **No Private Key Transmission** | Wallet signing happens entirely in Freighter extension via `signMessage`.                                   | Verified: API schemas accept only public address and signature string. |
| **Challenge Replay Protection** | 5-minute TTL; challenges removed from `pendingChallenges` upon first verification attempt.                  | Unit tested in `backend/src/api/routes/__tests__/auth.test.ts`.        |
| **Safe Error Handling**         | No private keys, seed phrases, or JWT secrets are ever logged or included in API error envelopes.           | Unit tested in `ReauthModal.test.tsx` and `ProtectedRoute.test.tsx`.   |
| **Fail-Closed RBAC**            | `requireRole` with an empty or non-matching role list strictly fails with HTTP 403.                         | Unit tested in `backend/src/api/middleware/__tests__/auth.test.ts`.    |
| **HttpOnly Cookie Protection**  | Tokens are stored in `httpOnly`, `SameSite=Strict`, `Secure` (in prod) cookies to prevent XSS exfiltration. | Verified in `authCookie.ts` and `refreshToken.ts`.                     |
| **Accessible Dialogs**          | Focus trap, escape-key closing, ARIA role `dialog`, aria-modal, and aria-describedby on reauth modal.       | Tested in `ReauthModal.test.tsx`.                                      |

---

## SEP-10 Web Authentication

CoopLumen supports standard [SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md) wallet authentication alongside a transition window for the legacy text-challenge endpoints:

1. **Discovery (`GET /.well-known/stellar.toml`)**: Publishes `NETWORK_PASSPHRASE`, `SIGNING_KEY`, and `WEB_AUTH_ENDPOINT` (`<origin>/api/v1/auth/sep10`).
2. **Challenge (`GET /api/v1/auth/sep10?account=G...`)**: Builds a SEP-10 challenge transaction with sequence number `0`, `manage_data` entries for `<homeDomain> auth` and `web_auth_domain`, bounded validity (`SEP10_TIMEOUT_SECONDS`, default `300`), and the server's Ed25519 signature. The challenge hash is recorded server-side for single-use verification.
3. **Verification (`POST /api/v1/auth/sep10`)**: Accepts `{ "transaction": "<signed XDR>" }`, validates the server signature, home domain, `web_auth_domain`, time bounds, single-use replay protection, and client signature, then issues the `cooplumen_session`, `cooplumen_refresh`, and `cooplumen_csrf` cookies plus the session token.

### SEP-10 Environment Variables

| Variable                | Default                                        | Description                                                               |
| :---------------------- | :--------------------------------------------- | :------------------------------------------------------------------------ |
| `SEP10_SERVER_SECRET`   | Ephemeral in dev/test (required in production) | Stellar secret key used to sign and verify SEP-10 challenge transactions. |
| `SEP10_HOME_DOMAIN`     | `cooplumen.org`                                | Home domain embedded in challenge `manage_data` entries.                  |
| `SEP10_WEB_AUTH_DOMAIN` | Same as `SEP10_HOME_DOMAIN`                    | Domain hosting `WEB_AUTH_ENDPOINT`.                                       |
| `SEP10_TIMEOUT_SECONDS` | `300`                                          | Validity window for issued challenge transactions.                        |
| `API_PUBLIC_URL`        | Request origin                                 | Base URL used to publish `WEB_AUTH_ENDPOINT` in `stellar.toml`.           |

### Legacy Challenge Deprecation

`GET /api/v1/auth/challenge/:publicKey` and `POST /api/v1/auth/challenge` remain functional during the transition period and emit standard deprecation headers (`Deprecation: true`, `Sunset: Wed, 01 Jul 2027 00:00:00 GMT`, and `Link: </api/v1/auth/sep10>; rel="successor-version"`). New integrations should migrate to `GET/POST /api/v1/auth/sep10`.
