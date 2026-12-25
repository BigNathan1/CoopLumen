# CoopLumen Mobile Application Roadmap

## 1. Overview

This document evaluates Expo and React Native as the technology foundation for a future CoopLumen mobile application.

The objective is to provide Android and iOS users with access to CoopLumen's community finance, lending, governance, wallet and transaction features through a native mobile experience.

The mobile application will consume the existing CoopLumen backend API rather than introduce a separate backend.

## 2. Recommended Technology

| Area                   | Recommendation                        |
| ---------------------- | ------------------------------------- |
| Mobile framework       | React Native                          |
| Development framework  | Expo                                  |
| Language               | TypeScript                            |
| Navigation             | Expo Router                           |
| API integration        | Existing CoopLumen REST API           |
| Data fetching          | TanStack Query or SWR Native          |
| Secure credentials     | Expo SecureStore                      |
| Local persistence      | Expo SQLite                           |
| Push notifications     | Expo Notifications                    |
| Build and distribution | Expo Application Services (EAS)       |
| Testing                | Jest and React Native Testing Library |

Expo is recommended because it provides a structured development environment for React Native applications, native device integrations, routing and build automation.

## 3. Why Expo and React Native?

CoopLumen already uses React and TypeScript on its frontend.

React Native allows developers familiar with React and TypeScript to build native mobile interfaces without maintaining entirely separate Swift and Kotlin application codebases.

Expo adds:

- Native Android and iOS application development.
- File-based routing through Expo Router.
- Native device API integrations.
- Development builds.
- Application build and submission workflows.
- Optional over-the-air updates.
- Support for web applications.

The existing Next.js application should remain the primary web application.

The mobile application should be a separate application that communicates with the existing backend.

## 4. Proposed Project Structure

A future implementation could use:

```text
CoopLumen/
├── backend/
│   └── src/
│
├── frontend/
│   └── src/
│
├── mobile/
│   ├── app/
│   │   ├── (auth)/
│   │   ├── (tabs)/
│   │   ├── communities/
│   │   ├── loans/
│   │   ├── wallet/
│   │   └── _layout.tsx
│   │
│   ├── components/
│   ├── hooks/
│   ├── services/
│   ├── constants/
│   ├── assets/
│   ├── app.json
│   ├── eas.json
│   ├── package.json
│   └── tsconfig.json
│
├── docs/
│   └── mobile-roadmap.md
│
└── docker-compose.yml
```

The mobile application should initially be maintained as an independent package.

Shared API contracts and domain types can be extracted into a shared package later, once their compatibility with the existing web and backend applications has been established.

Do not import Next.js server modules, browser-only libraries or CSS Modules directly into the React Native application.

## 5. Proposed Mobile Features

### Phase 1: Authentication and onboarding

- Wallet connection and account onboarding.
- Authentication using the existing backend.
- Secure session management.
- Network selection and account information.
- User profile.

### Phase 2: Community management

- Discover communities.
- View community details.
- Display community health scores.
- View members and membership information.
- Join eligible communities.
- Manage community settings where authorized.

### Phase 3: Wallet and transactions

- Display wallet balances.
- View transaction history.
- Display XLM and supported asset balances.
- Submit supported transactions.
- Display transaction confirmation and error states.

### Phase 4: Lending and repayments

- Browse available loans.
- Submit loan requests.
- View loan details.
- Fund loan requests.
- Make repayments.
- Display repayment history and loan status.

### Phase 5: Governance

- Browse community proposals.
- View proposal details.
- Submit votes.
- View voting results.
- Manage supported governance activities.

### Phase 6: Notifications and mobile polish

- Push notifications.
- Loan repayment reminders.
- Proposal and voting notifications.
- Transaction status notifications.
- Improved offline experiences.
- Accessibility and localization improvements.

## 6. Backend Integration

The mobile application should reuse the existing API version.

Proposed integrations include:

| Feature          | Existing API                     |
| ---------------- | -------------------------------- |
| Authentication   | `/api/v1/auth`                   |
| Communities      | `/api/v1/communities`            |
| Community health | `/api/v1/communities/:id/health` |
| Balances         | `/api/v1/balances`               |
| Loans            | `/api/v1/loans`                  |
| Transactions     | `/api/v1/transactions`           |
| Reputation       | `/api/v1/reputation`             |
| Proposals        | `/api/v1/proposals`              |

The mobile application must respect existing authorization, validation, rate limiting and backend business rules.

Do not duplicate financial calculations or loan settlement logic in the mobile client.

## 7. Security Considerations

Mobile security is particularly important because the application will interact with financial accounts and blockchain transactions.

Requirements:

- Store sensitive session credentials using platform-backed secure storage.
- Never store wallet secret keys in ordinary application storage.
- Never transmit private keys to the CoopLumen backend.
- Validate transaction details before signing.
- Verify transaction network and destination information.
- Use HTTPS for production API communication.
- Apply appropriate session expiration and refresh policies.
- Avoid exposing sensitive information in application logs.
- Require confirmation before submitting financial transactions.

Native wallet integration should be evaluated independently before selecting the final Stellar wallet connection strategy.

## 8. Offline Support

Offline functionality should initially focus on read-only experiences.

Recommended capabilities:

- Cache previously viewed communities.
- Cache non-sensitive community information.
- Preserve selected application preferences.
- Display previously retrieved transaction history.
- Show clear connectivity and synchronization states.

Financial transactions must not be represented as completed while offline.

A transaction should only be considered submitted or confirmed after the appropriate backend and Stellar network responses are received.

## 9. Testing Strategy

The mobile application should include:

- Unit tests for domain utilities.
- Component tests for reusable interfaces.
- Authentication integration tests.
- API integration tests.
- Navigation tests.
- Wallet connection and transaction tests.
- Android device testing.
- iOS device testing.
- Accessibility testing.
- Production build verification.

The mobile CI workflow should be independent of the existing frontend and backend checks initially.

This avoids introducing unnecessary dependencies into the current web application build.

## 10. Build and Distribution

Expo Application Services can be used for:

- Development builds.
- Android application builds.
- iOS application builds.
- Internal testing distributions.
- Store submission.
- Compatible application updates.

Production builds should be tested on physical devices before store submission.

OTA updates must respect native runtime compatibility and application signing requirements.

## 11. Implementation Roadmap

| Phase | Deliverable                           | Priority |
| ----- | ------------------------------------- | -------- |
| 1     | Architecture and technical validation | High     |
| 2     | Expo application bootstrap            | High     |
| 3     | Authentication and onboarding         | High     |
| 4     | Community discovery and details       | High     |
| 5     | Wallet and transactions               | High     |
| 6     | Lending and repayments                | High     |
| 7     | Governance                            | Medium   |
| 8     | Push notifications                    | Medium   |
| 9     | Offline improvements                  | Medium   |
| 10    | Store readiness and release           | High     |

## 12. Risks and Dependencies

| Risk                                | Mitigation                                                              |
| ----------------------------------- | ----------------------------------------------------------------------- |
| Wallet integration differences      | Evaluate supported Stellar mobile wallet adapters before implementation |
| Secure credential handling          | Use platform-backed secure storage                                      |
| API compatibility                   | Reuse versioned REST endpoints                                          |
| Offline transaction inconsistencies | Keep transaction submission online and server-verified                  |
| Web/mobile UI differences           | Build platform-specific components where necessary                      |
| CI complexity                       | Maintain a separate mobile build workflow                               |
| Native dependency compatibility     | Use Expo development builds and validate dependencies                   |

## 13. Final Recommendation

Expo with React Native and TypeScript is the recommended direction for CoopLumen's future mobile application.

The existing Next.js frontend should continue serving web users, while the new mobile application should use the existing backend API.

Development should begin with authentication, community discovery and wallet integration before moving into lending, repayments and governance.

The initial research phase does not require introducing Expo dependencies into the existing frontend or changing the backend architecture.

## 14. Official References

- Expo: https://expo.dev/
- Expo documentation: https://docs.expo.dev/
- Expo Router: https://docs.expo.dev/router/introduction/
- Expo development builds: https://docs.expo.dev/develop/development-builds/introduction/
- Expo Application Services: https://docs.expo.dev/build/
- Expo monorepos: https://docs.expo.dev/guides/monorepos/
- React Native: https://reactnative.dev/
- React Native TypeScript: https://reactnative.dev/docs/typescript
- React Native accessibility: https://reactnative.dev/docs/accessibility
- React Native platform-specific code: https://reactnative.dev/docs/platform-specific-code
