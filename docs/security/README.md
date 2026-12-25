# Security

| Document                                                                 | Covers                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| [Security model](model.md)                                               | Trust boundaries, principal threats and required controls          |
| [Wallet authentication](auth-flow.md)                                    | Challenge and verify, session tokens, RBAC and 401 handling        |
| [Authentication security review](auth-security-review.md)                | Review of the sign-in, session and refresh-token implementation    |
| [Stellar transaction signing review](stellar-signing-security-review.md) | Review of how transactions are built, signed and submitted         |
| [Rate limiting](rate-limiting.md)                                        | Per-route limits and graduated slowdown                            |
| [Content Security Policy](content-security-policy.md)                    | Nonce-based CSP and page security headers                          |
| [Clawback & recovery](clawback.md)                                       | Opt-in `AUTH_CLAWBACK_ENABLED`, recovery gate and trust trade-offs |

Reporting a vulnerability and the pull-request malware scan are covered in [SECURITY.md](../../SECURITY.md).
