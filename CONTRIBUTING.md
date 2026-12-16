# Contributing to CoopLumen

Thank you for investing your time in CoopLumen. Every contribution — code, docs, bug reports, or discussions — moves us closer to decentralized financial access for everyone.

---

## Table of Contents

1. [Code of Conduct](#1-code-of-conduct)
2. [Getting Started](#2-getting-started)
3. [Project Structure](#3-project-structure)
4. [Development Workflow](#4-development-workflow)
5. [Branch Naming Convention](#5-branch-naming-convention)
6. [Commit Message Convention](#6-commit-message-convention)
7. [Running Tests and Lint](#7-running-tests-and-lint)
8. [Pull Request Process](#8-pull-request-process)
9. [Code Review Checklist](#9-code-review-checklist)
10. [Conflict Resolution Workflow](#10-conflict-resolution-workflow)
11. [Issue Labeling Scheme](#11-issue-labeling-scheme)
12. [Maintainer Responsibilities](#12-maintainer-responsibilities)

---

## 1. Code of Conduct

All participants are expected to uphold our community standards:

- **Be respectful.** Critique code, not people.
- **Be inclusive.** Welcome contributors of all backgrounds and skill levels.
- **Be patient.** The project has a single maintainer, BigNathan1; allow 72 hours for responses.
- **Be constructive.** Explain _why_, not just _what_ when requesting changes.

Violations may be reported to `conduct@cooplumen.org`. Serious violations result in temporary or permanent ban.

---

## 2. Getting Started

### Fork and Clone

```bash
# 1. Fork on GitHub (click "Fork" top-right)
# 2. Clone your fork
git clone https://github.com/YOUR_USERNAME/cooplumen.git
cd cooplumen

# 3. Add upstream remote
git remote add upstream https://github.com/BigNathan1/CoopLumen.git
```

### Set Up the Dev Environment

```bash
# Copy environment files
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local

# Start all services via Docker
docker compose up

# Or run locally (requires PostgreSQL)
cd backend && npm install && npm run dev
cd frontend && npm install && npm run dev

# Run migrations
cd backend && npm run db:migrate
```

### Verify Everything Works

```bash
curl http://localhost:4000/health
# Expected: { "status": "ok", "version": "0.1.0" }
```

Open [http://localhost:3000](http://localhost:3000) and confirm the dashboard loads.

---

## 3. Project Structure

```
cooplumen/
├── backend/
│   ├── scripts/                 # Manual testnet verification scripts
│   └── src/
│       ├── api/routes/          # Express route handlers
│       ├── api/middleware/      # Auth, validation, rate limiting, errors
│       ├── api/schemas/         # Zod request schemas
│       ├── cache/               # Redis and in-process caches
│       ├── contracts/           # Stellar SDK wrappers - core blockchain logic
│       ├── services/            # Non-Stellar integrations (market price feed)
│       ├── db/                  # Pool, migrations
│       └── utils/               # Logger
├── frontend/src/
│   ├── app/                     # Next.js App Router pages
│   ├── components/
│   │   ├── ui/                  # Design-system primitives
│   │   ├── layout/              # Header, footer, sidebar, navigation, theme and locale
│   │   ├── community/           # Community and member forms and lists
│   │   ├── dashboard/           # Dashboard view
│   │   ├── landing/             # Marketing landing page
│   │   ├── loans/               # Lending flow
│   │   ├── multisig/            # Multi-signature proposals
│   │   ├── profile/             # Account profile
│   │   ├── reputation/          # Borrower reputation
│   │   ├── tokens/              # Token issuance, transfer and listing
│   │   ├── transactions/        # Transaction history and live feed
│   │   ├── treasury/            # Treasury balances and signers
│   │   └── wallet/              # Wallet connection and balances
│   ├── hooks/                   # SWR data-fetching hooks
│   └── lib/                     # API client, SWR config, schemas, design tokens
├── docs/                        # Architecture, database, CI/CD, API spec
├── scripts/
│   ├── db/                      # Backup and constraint-validation scripts
│   └── issues/                  # Backlog tooling
└── docker-compose.yml
```

New contributors: start with issues labeled [`good first issue`](#issue-labeling-scheme). `backend/src/contracts/` and `backend/src/api/routes/` are the best places to add features once you understand the flow.

---

## 4. Development Workflow

```
main  ──────────────────────────────────────────► (protected, always deployable)
         │
         ├── feature/token-batch-disburse  ──► PR ──► review ──► squash merge
         ├── fix/trustline-race-condition   ──► PR ──► review ──► squash merge
         └── docs/update-api-reference      ──► PR ──► review ──► squash merge
```

1. **Sync your fork** before starting any work:
   ```bash
   git fetch upstream
   git rebase upstream/main
   ```
2. **Create a branch** from `main` (see [naming convention](#5-branch-naming-convention))
3. **Make focused commits** (see [commit convention](#6-commit-message-convention))
4. **Run tests and lint** before pushing (see [section 7](#7-running-tests-and-lint))
5. **Open a pull request** against `main` on the upstream repo

---

## 5. Branch Naming Convention

```
<type>/<short-description>
```

| Prefix      | When to use                                |
| ----------- | ------------------------------------------ |
| `feature/`  | New functionality                          |
| `fix/`      | Bug fixes                                  |
| `docs/`     | Documentation only                         |
| `refactor/` | Code restructuring without behavior change |
| `test/`     | Adding or fixing tests                     |
| `chore/`    | Dependency bumps, config changes, CI       |
| `perf/`     | Performance improvements                   |

**Examples:**

```
feature/p2p-loan-request-api
fix/balance-panel-undefined-key
docs/add-soroban-integration-guide
refactor/extract-stellar-client-singleton
test/increase-community-routes-coverage
chore/upgrade-stellar-sdk-v13
```

- Use lowercase and hyphens, no underscores or slashes in the description
- Keep it under 50 characters
- Reference the issue number when applicable: `fix/42-trustline-limit-zero`

---

## 6. Commit Message Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).

### Format

```
<type>(<scope>): <short summary>

[optional body]

[optional footer: BREAKING CHANGE / Closes #issue]
```

### Types

| Type       | When to use                                |
| ---------- | ------------------------------------------ |
| `feat`     | A new feature                              |
| `fix`      | A bug fix                                  |
| `docs`     | Documentation changes only                 |
| `style`    | Formatting, whitespace — no logic change   |
| `refactor` | Code restructuring with no behavior change |
| `test`     | Adding or correcting tests                 |
| `chore`    | Build system, CI, dependency updates       |
| `perf`     | Performance improvement                    |
| `revert`   | Reverting a previous commit                |

### Scopes

Use the module name: `contracts`, `api`, `db`, `frontend`, `docker`, `docs`.

### Examples

```
feat(contracts): add batch payment operation for multi-recipient disbursal

fix(api): return 409 instead of 500 when community name already exists

docs(contributing): add conflict resolution section

test(contracts): add hasTrustline unit tests for native-only accounts

chore(docker): upgrade postgres image from 15 to 16-alpine

feat(frontend): add BalancePanel component with 15s SWR refresh

BREAKING CHANGE: establishTrustline now requires assetIssuer instead of Asset object
```

### Rules

- Subject line: imperative mood, lowercase, no period, ≤72 characters
- Body: wrap at 80 characters, explain _why_ not _what_
- One logical change per commit; squash WIP commits before opening a PR

---

## 7. Running Tests and Lint

**Always run these before pushing.**

```bash
# Backend
cd backend
npm run lint          # ESLint
npm run type-check    # TypeScript (no emit)
npm test              # Jest unit + integration
npm run test:coverage # Coverage report

# Frontend
cd frontend
npm run lint          # Next.js ESLint
npm run type-check    # TypeScript
npm test              # Jest + Testing Library
```

### End-to-end tests

The Playwright suite drives a browser against the whole stack, so it needs
Docker:

```bash
# Start the stack and apply the migrations the suite expects
docker compose -f docker-compose.yml -f docker-compose.e2e.yml up -d --build --wait
docker compose -f docker-compose.yml -f docker-compose.e2e.yml \
  exec -T -e DATABASE_URL=postgresql://cooplumen:cooplumen@db:5432/cooplumen \
  backend npm run db:migrate

# Run the suite
cd frontend
npm run test:e2e      # headless
npm run test:e2e:ui   # with the Playwright inspector
```

Specs live in `frontend/e2e/`. See [docs/testing.md](docs/testing.md) for the
fixtures, the conventions and how the suite reaches the app.

### Coverage thresholds

- Backend: minimum **70%** line coverage (enforced in CI)
- Frontend: minimum **60%** component coverage

### Pre-push hook (optional but recommended)

```bash
# Install lefthook
npm install -g lefthook
lefthook install
```

This runs lint + type-check automatically before each push.

---

## 8. Pull Request Process

### Before Opening

- [ ] Branch is up to date with `upstream/main` (rebase, not merge)
- [ ] All tests pass locally
- [ ] Lint and type-check pass
- [ ] New features have accompanying tests
- [ ] Documentation updated if public API changed

### Automated PR checks

Every pull request runs two required checks besides the malware scan. Both
post their findings in the run's summary and inline on the "Files changed" tab.

**`Quality gate`** (`.github/workflows/ci.yml`) runs lint, type-check, the
backend suite against real Postgres and Redis, the frontend suite, the Soroban
contract tests with `cargo fmt` and `clippy -D warnings`, Playwright E2E, the
production builds and Docker image scans. Jobs only run for the areas your PR
touches, so a docs-only change finishes in minutes.

**`PR quality`** (`.github/workflows/pr-quality.yml`) checks what the tools
above cannot:

| Rule                  | What it wants                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `conventional-title`  | The PR title follows Conventional Commits (it becomes the squash commit)                    |
| `linked-issue`        | The description says `Closes #<issue>`; start every contribution from an issue              |
| `description`         | "What does this PR do?" and "How was this tested?" are actually filled in                   |
| `pr-size`             | Under 1,500 changed lines (warning above 600), not counting lockfiles and generated files   |
| `tests-with-source`   | Source changes come with test changes                                                       |
| `migration-pairs`     | New migrations are named `NNN_description.sql` and have a matching `.down.sql`              |
| `migration-immutable` | Existing migrations are never edited, deleted or renamed; add a new one                     |
| `lockfile-sync`       | A dependency change in `package.json` comes with its `package-lock.json`, and vice versa    |
| `forbidden-patterns`  | No `.only`, `debugger`, `console.log`, `@ts-ignore`, conflict markers, secret seeds or keys |
| `large-files`         | No file over 1 MB                                                                           |
| `env-files`           | No `.env` files; add new variables to `.env.example`                                        |

Run it locally before you push:

```bash
node scripts/ci/pr-quality.js --base upstream/main --head HEAD
```

Thresholds and rule levels live in `.github/pr-quality.json`. If a rule does
not fit your change (a refactor that needs no new tests, say), explain why in
the description; the maintainer can accept it with the rule's override label.
Contributors cannot add labels on forks, and the check always uses the rules
from `main`, not from your branch.

### PR Template

When you open a PR, fill in the auto-generated template:

```markdown
## What does this PR do?

<!-- 2-3 sentences. Link to the issue it closes. -->

Closes #<issue_number>

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Tests only

## Testing

<!-- How did you test this? What scenarios did you cover? -->

## Screenshots (if frontend)

<!-- Before/after or just "after" for new UI -->

## Checklist

- [ ] Tests added/updated
- [ ] Docs updated
- [ ] No secrets in diff
- [ ] Rebased on upstream/main
```

### Review SLA

- The maintainer, BigNathan1, aims to review within **72 hours** of opening
- If no response in 5 business days, mention `@BigNathan1` in a PR comment

### Merge Strategy

- **Squash and merge** is the default — keeps `main` history linear
- Multi-commit PRs that tell a meaningful story may be **merge committed** at the maintainer's discretion
- **No force-pushes to `main`** ever

---

## 9. Code Review Checklist

Reviewers use this checklist when approving PRs:

### Scope

- [ ] The PR does what the linked issue asks, meets every acceptance criterion, and nothing unrelated
- [ ] Any deviation from the issue is explained in the description

### Correctness

- [ ] Logic is correct for both happy path and error cases
- [ ] No unhandled promise rejections
- [ ] Stellar operations handle network failures gracefully

### Security

- [ ] No private keys logged or returned in API responses
- [ ] User input validated at API boundary (`express-validator`)
- [ ] No SQL injection vectors (parameterized queries only)
- [ ] No new CORS or CSP weakening

### Code Quality

- [ ] TypeScript `strict` mode — no `any` without justification
- [ ] Functions are small, named clearly, and do one thing
- [ ] No commented-out code or debug `console.log`
- [ ] Comments explain _why_, not _what_

### Testing

- [ ] New feature has at least one unit test
- [ ] Edge cases and error paths are tested
- [ ] Mocks are scoped and cleaned up in `afterEach`

### Documentation

- [ ] Public APIs are described in README.md if new
- [ ] PRD.md updated if feature changes scope or roadmap

---

## 10. Conflict Resolution Workflow

### For Code Conflicts (rebase approach)

```bash
# 1. Fetch latest upstream
git fetch upstream

# 2. Rebase your branch
git rebase upstream/main

# 3. Resolve conflicts in each file
#    - Accept upstream, yours, or combine manually
#    - Never blindly accept all of one side

# 4. Stage resolved files
git add <resolved-file>

# 5. Continue rebase
git rebase --continue

# 6. Force-push your branch (your fork only, never upstream main)
git push --force-with-lease origin <your-branch>
```

### For Design / Opinion Conflicts

1. **Label the PR** with `needs-discussion`
2. **State your position once**, clearly, with reasoning — not repeatedly
3. **Escalate to async discussion** in GitHub Discussions if unresolved after 3 comments
4. **Maintainer decision is final** after 5 business days of open discussion

### For Merge Conflicts in Long-Running PRs

If your PR has been open for more than 2 weeks and conflicts accumulate:

1. Close the PR
2. Rebase onto current `main`
3. Open a fresh PR with a note linking to the old one

This keeps the review diff clean and reviewable.

---

## 11. Issue Labeling Scheme

| Label              | Color     | Description                                 |
| ------------------ | --------- | ------------------------------------------- |
| `good first issue` | `#7057ff` | Beginner-friendly; well-scoped, documented  |
| `help wanted`      | `#008672` | Maintainers welcome community ownership     |
| `bug`              | `#d73a4a` | Confirmed defect in existing functionality  |
| `feature`          | `#a2eeef` | New capability request                      |
| `docs`             | `#0075ca` | Documentation improvement                   |
| `needs-discussion` | `#e4e669` | Design question unresolved                  |
| `blocked`          | `#b60205` | Waiting on external dependency or decision  |
| `duplicate`        | `#cfd3d7` | Issue already tracked elsewhere             |
| `wontfix`          | `#ffffff` | Out of scope or intentionally not addressed |
| `Phase 2`          | `#fbca04` | Planned for Phase 2 milestone               |
| `Phase 3`          | `#f9d0c4` | Planned for Phase 3 milestone               |
| `security`         | `#e11d48` | Security-sensitive — maintainer triage only |

### Reporting a Security Vulnerability

**Do not open a public GitHub issue.** Email `security@cooplumen.org` with:

- Description of the vulnerability
- Steps to reproduce
- Potential impact

We will acknowledge within 24 hours and disclose responsibly after a fix is deployed.

---

## 12. Maintainer Responsibilities

[BigNathan1](https://github.com/BigNathan1) is the sole maintainer of this repository, with the only
write access to `main`. Responsibilities:

- **Triage new issues** within 72 hours (add labels, request clarification, or close as duplicate)
- **Review PRs** within 72 hours of opening or update
- **Enforce** the branch model and commit convention on all merges
- **Maintain** the `main` branch in a deployable state at all times
- **Keep** the roadmap in PRD.md current each quarter
- **Release** tagged versions (`v0.x.y`) monthly during active development phases

Contributors are recognized on the [Contributors leaderboard](CONTRIBUTORS.md) rather than through
maintainer nomination — there is no path to write access via contribution volume.

---

## Thank You

Every contribution matters — whether it's fixing a typo, adding a test, or building a new lending flow. We're building something that can genuinely improve financial access for underserved communities worldwide. We're glad you're here.

Merged PRs earn recognition on the [Contributors leaderboard](CONTRIBUTORS.md).

**Happy building. ◆**
