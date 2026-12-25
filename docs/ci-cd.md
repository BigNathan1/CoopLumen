# CI/CD

CoopLumen's automated quality gate lives in `.github/workflows/`.

## `ci.yml` — the required check on every PR

Triggers on every push to any branch, on every pull request targeting `main`,
and manually from the Actions tab (`workflow_dispatch`, which always runs every
job).

### Path filters

The first job, `changes`, classifies the files a pull request touches and the
expensive jobs run only for the areas that changed:

| Area output | Paths                                                                                                                                 | Jobs it enables                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `backend`   | `backend/**`                                                                                                                          | `test-backend`, `build`                        |
| `frontend`  | `frontend/**`                                                                                                                         | `test-frontend`, `build`                       |
| `contracts` | `contracts/**`, `Cargo.toml`, `Cargo.lock`, `backend/src/contracts/generated/**`, `scripts/contracts/generate-governance-bindings.sh` | `test-contracts`                               |
| `e2e`       | backend or frontend                                                                                                                   | `e2e`                                          |
| `docker`    | backend or frontend                                                                                                                   | `docker-build`, then `trivy-scan`              |
| `scripts`   | `scripts/**`, `deploy/**`, `.github/**`                                                                                               | `deploy-scripts` (shell and Node script tests) |

`lint`, `openapi-routes`, `typecheck`, `security-audit`, `commitlint` and `dependency-review`
always run. Every job runs regardless of paths on pushes (including `main`), on
manual runs, and when a pull request changes `.github/workflows/`, a root
`package.json`/`package-lock.json`, a `docker-compose*.yml` file or the
`Makefile` — a change to the pipeline must prove the whole pipeline. A skipped
job counts as passing in `quality-gate`; a failed or cancelled one does not.
`sonarcloud` analyses whichever test jobs ran.

### Concurrency

A `concurrency` group (`ci-${{ github.ref }}`) cancels any in-progress run on
the same ref the moment a newer commit is pushed. This saves CI minutes on
fast-moving branches and ensures the result you see is always from the latest
commit.

### Node version

All jobs pin Node.js at `20` via a shared `NODE_VERSION` env var so upgrading
the runtime is a one-line change.

### Jobs

| Job              | What it checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Timeout |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `lint`           | ESLint + Prettier `--check` for `backend/`, `frontend/`, and the repo root (root covers `scripts/`, `docs/`, and config files that per-workspace runs left unexamined)                                                                                                                                                                                                                                                                                                                                                            | 20 min  |
| `openapi-routes` | Imports the Express app, walks its router stack (`scripts/ci/check-openapi-routes.js`), and compares every registered route against `docs/openapi.yaml` (honouring `scripts/ci/openapi-route-allowlist.json`)                                                                                                                                                                                                                                                                                                                     | 10 min  |
| `typecheck`      | `tsc --noEmit` for both packages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 20 min  |
| `test-backend`   | Jest against real Postgres 16 and Redis 7 service containers; migrations run first; tests run serially (`--runInBand --coverage`) to avoid race conditions on a shared DB. Coverage goes to SonarCloud and, when `CODECOV_TOKEN` is set, Codecov                                                                                                                                                                                                                                                                                  | 20 min  |
| `test-frontend`  | Jest (jsdom) for components and hooks (`--runInBand --coverage`), with coverage uploaded to Codecov when `CODECOV_TOKEN` is set                                                                                                                                                                                                                                                                                                                                                                                                   | 20 min  |
| `changes`        | Classifies changed paths for the path filters above                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 5 min   |
| `test-contracts` | `cargo fmt --check`, `cargo clippy --all-targets -D warnings`, then `cargo llvm-cov --workspace` for the Soroban governance contract crate, and a release `wasm32v1-none` build optimized with Binaryen; the optimized WASM must fit the committed governance size budget and its byte size is written to the job summary. The lcov report is uploaded to Codecov with a `contracts` flag (when `CODECOV_TOKEN` is set) and as an artifact, and a per-file coverage summary is written to the job summary. Part of `quality-gate` | 20 min  |
| `e2e`            | Boots the full Docker Compose stack (`docker-compose.yml` + `docker-compose.e2e.yml`), runs migrations, executes the Playwright suite (`npm run test:e2e`) and uploads the `playwright-report` artifact                                                                                                                                                                                                                                                                                                                           | 30 min  |
| `build`          | `npm run build` for both packages — catches build-only breakage that `tsc --noEmit` alone misses (e.g. Next.js server/client boundary errors)                                                                                                                                                                                                                                                                                                                                                                                     | —       |
| `docker-build`   | `docker build` for both `Dockerfile`s (the production image path); also checks the backend image ships the migration runner and its `.sql` files                                                                                                                                                                                                                                                                                                                                                                                  | —       |
| `trivy-scan`     | Trivy scan of the backend and frontend images, failing on high or critical vulnerabilities that have a fix                                                                                                                                                                                                                                                                                                                                                                                                                        | —       |
| `security-audit` | `npm audit --omit=dev --audit-level=high` for both packages fails the job on a high-severity advisory in a production dependency. A full audit including dev tooling is reported but does not fail the job                                                                                                                                                                                                                                                                                                                        | —       |
| `commitlint`     | Every commit in the PR against `commitlint.config.js` (Conventional Commits). PR-only (skipped on direct pushes). Requires `fetch-depth: 0` so the full commit range is available                                                                                                                                                                                                                                                                                                                                                 | —       |
| `deploy-scripts` | ShellCheck on `scripts/deploy/*.sh`; tests for health polling, blue/green deploy (migrations, failure, rollback), smoke tests and chat notifications; validates the prod compose and nginx config                                                                                                                                                                                                                                                                                                                                 | 15 min  |
| `sonarcloud`     | SonarCloud analysis and quality gate on the backend and frontend, using the lcov reports from the test jobs. Skipped with a warning when `SONAR_TOKEN` is unavailable (see below)                                                                                                                                                                                                                                                                                                                                                 | 20 min  |
| `quality-gate`   | Aggregates `changes`, `lint`, `openapi-routes`, `typecheck`, `test-backend`, `test-frontend`, `test-contracts`, `e2e`, `build`, `docker-build`, `trivy-scan`, `deploy-scripts`, `sonarcloud` and `commitlint` into one pass/fail. Point branch protection at this single job                                                                                                                                                                                                                                                      | —       |

#### `openapi-routes` — Express router vs OpenAPI spec coverage

`scripts/ci/check-openapi-routes.js` imports `backend/src/app.ts` via `ts-node`,
walks Express's router stack recursively (no source-file regexes), normalizes
`:param` segments to OpenAPI `{param}` placeholders, and compares every
registered HTTP method + path against `docs/openapi.yaml`.

- **Undocumented routes** (present in Express, absent from `docs/openapi.yaml`)
  and **unimplemented operations** (present in `docs/openapi.yaml`, absent from
  Express) both fail the script by default (`exit 1`).
- Intentional exceptions (such as the unversioned `/health` and `/api/health`
  probes) live in `scripts/ci/openapi-route-allowlist.json`. Every exception
  must specify `method`, `path`, `kind` (`undocumented` or `unimplemented`), and
  a non-empty `reason`; malformed or stale allowlist entries fail validation.
- The CI job is wired into `quality-gate` and currently passes `--warn` while
  the open OpenAPI documentation backlog issues (`#1111`–`#1113`) land on
  `main`. Once those paths are documented, drop `--warn` in `.github/workflows/ci.yml`
  so route drift blocks merges.

The optimized governance artifact is capped by `contracts/governance/wasm-size-budget.json`.
`scripts/contracts/check-governance-wasm-size.mjs` prints the size and budget and adds both to the Actions job
summary. Its Node tests include an over-budget measurement to prove a size regression fails the
check without needing to commit a deliberately bloated contract.

> **Why `security-audit` is not in `quality-gate`:** A new upstream CVE would
> immediately block every open PR without giving the team time to triage or
> update the dependency. The job goes red so the finding is visible, but merging
> is not blocked. Dev tooling is only reported, because some of its advisories
> have no patched release (`braces`, via `ts-node-dev` and `eslint-config-next`)
> and that code never ships.

#### `test-governance-e2e` — browser E2E

Runs on pull requests only. It builds the Docker Compose stack
(`docker-compose.yml` + `docker-compose.e2e.yml`), migrates the database, and
runs `npm run test:e2e` in `frontend/`, which executes **every** `*.spec.ts` in
`frontend/e2e/` against the real frontend and backend containers (no mocked
API). A new spec dropped into that folder therefore runs on every PR with no
workflow change. Current specs:

| Spec              | What it proves                                                                                                                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `governance.spec` | A member creates a proposal and casts a vote through the real stack                                                                                                                                                                                  |
| `dark-mode.spec`  | The theme toggle's choice (stored in `localStorage` as `cooplumen-theme`) survives client-side navigation, browser history, a reload and a new tab; an explicit light choice wins over a dark OS preference; and it is applied before React hydrates |

To run one locally: start the stack as the job does, then
`cd frontend && npx playwright test dark-mode`. To see a spec fail for the right
reason, break the behaviour it guards (for example, comment out the
`localStorage.setItem` call in `storeTheme` in `frontend/src/lib/theme.ts`) and
re-run it.

#### `notify-failure` — chat alert when main goes red

Runs after `quality-gate` and posts to the configured Slack or Discord webhook
when `quality-gate` fails on a push to `main`. It is deliberately not part of
`quality-gate`'s `needs`, and its step is `continue-on-error`, so a chat outage
can never block a merge. See [Notifications](#notifications).

#### `test-backend` service containers

The backend test job spins up two Docker services before running tests:

| Service    | Image                | Port | Health check                             |
| ---------- | -------------------- | ---- | ---------------------------------------- |
| `postgres` | `postgres:19-alpine` | 5432 | `pg_isready -U cooplumen` (5 s interval) |
| `redis`    | `redis:7-alpine`     | 6379 | `redis-cli ping` (5 s interval)          |

Both services must be healthy before the job's steps begin. The job injects
`DATABASE_URL`, `REDIS_URL`, `STELLAR_NETWORK`, and `STELLAR_HORIZON_URL` as
environment variables so the test suite connects without any secrets.

#### `e2e` stack

The end-to-end job boots the whole product instead of a database: it starts
`docker-compose.yml` together with `docker-compose.e2e.yml`, applies the
migrations, and runs the Playwright suite in `frontend/e2e/` against the
running frontend and backend.

`docker-compose.e2e.yml` overrides the stack for the run: it builds the
development images, pins the session secret the suite signs its tokens with,
and points the app at the origin the suite's gateway serves, so the page and
the API answer under one origin. The suite uploads its HTML report and the
traces of any failed spec as the `playwright-report` artifact.

See [Testing](testing.md) for how the suite reaches the app and how to write a
spec.

#### `build` dummy environment variables

`next build` requires the public env vars to be present at build time even
though their real values are injected at deploy time. The `build` job supplies:

```
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_STELLAR_NETWORK=TESTNET
```

These are placeholder values — they let the build job run without secrets and
are overwritten by the real deployment environment at runtime.

**Branch protection**: `main` requires the `quality-gate` status check and at
least one approving review before merge. This rule enforces:

- Required status checks: `strict: true` (branch must be up-to-date) and contexts: `["Quality gate"]`.
- Required pull request reviews: `required_approving_review_count: 1`, `dismiss_stale_reviews: true`.
- Protection can be configured via GitHub Settings or automated via:
  ```bash
  npm run ci:branch-protection
  # Or verify compliance without mutating:
  npm run ci:branch-protection -- --verify
  ```

---

## `pr-quality.yml` — contributor hygiene check

A second required check, `PR quality`, looks at what lint, type-check and the
test suites cannot see. It runs `scripts/ci/pr-quality.js` on every pull request
and re-runs when the title, description or labels change. Findings appear in
the run summary (with how to fix each one) and as inline annotations.

| Rule                  | Default | Override label            | Checks                                                                                                                                                                                                                           |
| --------------------- | ------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conventional-title`  | error   | —                         | Title follows Conventional Commits, max 100 characters                                                                                                                                                                           |
| `linked-issue`        | error   | `no-issue-needed`         | Description contains `Closes/Fixes/Resolves #N` (owners, members and collaborators exempt)                                                                                                                                       |
| `description`         | warn    | —                         | At least 40 characters of real content beyond the template                                                                                                                                                                       |
| `pr-size`             | error   | `size-exception`          | Warn above 600 changed lines, fail above 1,500 (lockfiles, OpenAPI, snapshots, catalogs and CHANGELOG not counted)                                                                                                               |
| `tests-with-source`   | error   | `no-tests-needed`         | Changes to `backend/src`, `frontend/src`, contract `src` or `scripts` come with test changes (an inline `#[test]` counts)                                                                                                        |
| `migration-pairs`     | error   | —                         | New migrations are named `NNN_snake_case.sql` and ship a `.down.sql`                                                                                                                                                             |
| `migration-immutable` | error   | `migration-edit-approved` | Existing migrations are not modified, deleted or renamed (the runner checksums them)                                                                                                                                             |
| `lockfile-sync`       | error   | —                         | Dependency changes include the lockfile; a lockfile-only change warns                                                                                                                                                            |
| `forbidden-patterns`  | error   | —                         | Added lines: `.only`, `debugger`, `@ts-ignore`, `console.log` in app code, conflict markers, Stellar secret seeds, private keys, `dbg!`/`todo!` in contracts. Warnings for `.skip`, unexplained `eslint-disable`, seeds in tests |
| `large-files`         | error   | `large-file-approved`     | No file over 1 MB                                                                                                                                                                                                                |
| `env-files`           | error   | —                         | No `.env` files other than `*.example`                                                                                                                                                                                           |

Everything is configured in `.github/pr-quality.json`: set a rule's `level` to
`error`, `warn` or `off`, change thresholds, globs and patterns, or add an
override label. An override label downgrades that rule's errors to warnings;
only maintainers can add labels to fork PRs. Bot authors (Dependabot) skip the
metadata rules but not `lockfile-sync` or `env-files`.

**Why it runs the base branch's copy.** The workflow uses `pull_request`, so
fork PRs get a read-only token and no secrets. It still checks out the PR's
code, so it reads the checker and its config from the base commit: a PR cannot
relax the rules it is judged by. A rule change takes effect once merged. The
workflow falls back to the PR's copy only when the base does not have the
checker yet.

Run it locally:

```bash
node scripts/ci/pr-quality.js --base origin/main --head HEAD
```

Its tests (`scripts/ci/__tests__/pr-quality.test.js`) run in the
`deploy-scripts` job.

`npm run ci:branch-protection` sets `Quality gate`, `Malware indicator scan` and
`PR quality` as the required status checks.

---

## `release.yml` — automated semantic releases

Automatically triggered on merge to `main` (and callable via `workflow_dispatch`).
Uses `semantic-release` (configured in `release.config.js`) to:

1. Analyze conventional commit history since the last release tag.
2. Determine next semver increment (`feat` -> minor, `fix` -> patch, `BREAKING CHANGE` -> major).
3. Generate structured release notes.
4. Publish a GitHub release and push the corresponding git tag.

Runs with `contents: write`, `issues: write`, and `pull-requests: write` permissions.

---

## `publish-docker.yml` — publishing container images to GHCR

Triggered on push to `main` (and callable via `workflow_dispatch`).
Builds and pushes production multi-stage Docker images to GitHub Container Registry (`ghcr.io`):

- `ghcr.io/<owner>/cooplumen/backend`
- `ghcr.io/<owner>/cooplumen/frontend`

Tagged with `latest`, short commit SHA (`sha-<short-sha>`), branch ref, and semver tag when applicable.

### SonarCloud quality gate

The `sonarcloud` job runs after `test-backend` and `test-frontend`, which now
run Jest with `--coverage` and upload `lcov.info` as artifacts. The scanner is
configured by `sonar-project.properties` and called with
`sonar.qualitygate.wait=true`, so it blocks until SonarCloud has evaluated the
gate and fails the job if the gate fails. `quality-gate` includes the job, so a
failing gate blocks the PR.

One-time setup (maintainer):

1. Import the repository at [sonarcloud.io](https://sonarcloud.io) and confirm
   `sonar.organization` and `sonar.projectKey` in `sonar-project.properties`
   match the project it creates.
2. Add the project token as the `SONAR_TOKEN` repository secret.
3. Choose the gate in SonarCloud (the default "Sonar way" requires 80% coverage
   on new code, no new bugs or vulnerabilities, and under 3% duplication).
4. In SonarCloud, switch off Automatic Analysis for the project, which conflicts
   with CI-based analysis.

Pull requests from forks cannot read repository secrets. For those the job
emits a warning and is skipped, which `quality-gate` treats as passing. The gate
is enforced on pushes to this repository and on same-repository PRs; a
maintainer should treat a fork PR's skipped SonarCloud job as "not yet analysed".

---

## `deploy-staging.yml` — auto-deploy `main` to staging

Runs automatically after `CI` succeeds on a push to `main`, or on manual
`workflow_dispatch`. The repository variable `STAGING_PLATFORM` picks the host:

- unset or `ssh`: builds and pushes the backend `production` image, then runs
  `RUN_MIGRATIONS=true scripts/deploy/deploy.sh` on the staging host over SSH
  (see [the SSH path](#staging-over-ssh) below);
- `fly`: deploys with `fly.staging.toml` to Fly.io (see [staging.md](staging.md)).

Either path is followed by the smoke tests below and a chat notification.
Deploys are serialized by `concurrency: deploy-staging`.

**Disabled until configured.** The workflow is skipped unless the repository
variable `STAGING_ENABLED` is `true`. See [staging.md](staging.md) for full setup
instructions, required Fly.io app secrets, and GitHub environment configuration.

### Post-staging deployment smoke tests

Immediately following staging deployment, the `smoke-tests` job runs
`scripts/deploy/smoke-test.sh` against the deployed staging URL (`STAGING_URL`).
The suite validates:

1. Health endpoint (`/health`) returns HTTP 200 with JSON payload `{"status":"ok"}`
   confirming database and Stellar connectivity.
2. Core API endpoints (`/api/communities`) respond with HTTP 200.
3. Unmatched routes respond cleanly with HTTP 404 without internal server errors.

---

## `deploy-production.yml` — production deploys with manual approval

Triggered by manual approval via `workflow_dispatch` (with an optional `ref`).
The deployment job targets the `production` GitHub Environment, allowing
the repository maintainer to enforce Environment Protection Rules (required
reviewers) before any rollout begins.

It builds the backend `production` image, pushes it to GHCR tagged `sha-<12 chars>`,
then runs `scripts/deploy/deploy.sh` on the deploy host over SSH (blue/green behind
nginx with zero downtime and automatic rollback). After deployment, post-deploy
smoke tests run to verify the live production service. Deploys are serialized by
`concurrency: deploy-production` and never cancelled mid-flight.

**Disabled until configured.** Both jobs are skipped unless the repository
variable `DEPLOY_ENABLED` (or `PRODUCTION_DEPLOY_ENABLED`) is `true`. Configure
the `production` environment with these secrets:

| Secret               | Purpose                                                                 |
| -------------------- | ----------------------------------------------------------------------- |
| `DEPLOY_HOST`        | Hostname or IP of the Docker host                                       |
| `DEPLOY_USER`        | SSH user, which must be able to run `docker`                            |
| `DEPLOY_PATH`        | Directory on the host that holds the compose file and `.env.production` |
| `DEPLOY_SSH_KEY`     | Private key for `DEPLOY_USER`                                           |
| `DEPLOY_KNOWN_HOSTS` | Pinned host key line(s) from `ssh-keyscan`, so the host is verified     |

The host also needs Docker with the Compose plugin and a `.env.production` file
in `DEPLOY_PATH` (use `backend/.env.example` as the template; set
`TRUST_PROXY=1`, since the API now sits behind the nginx proxy).

### How the switch works

`docker-compose.prod.yml` runs an nginx `proxy` and two interchangeable API
slots, `backend-blue` and `backend-green`. Only one receives traffic.

1. Start the idle slot on the new image. The live slot is not touched.
2. Poll the idle slot's `/health` (`scripts/deploy/wait-for-health.sh`). It needs
   three consecutive `200`s within `HEALTH_TIMEOUT` (default 90s). `/health`
   returns `503` while the database is unreachable, so a container that has
   started but cannot serve is not promoted.
3. Rewrite the proxy upstream and `nginx -s reload`. Reload is graceful: new
   workers use the new slot while old workers finish in-flight requests.
4. Poll `/health` through the proxy to confirm the switch end to end.
5. Stop the previous slot. The API handles `SIGTERM` by refusing new connections
   and finishing in-flight ones (up to the 30s `stop_grace_period`).

### Failure handling

| Failure                                          | Result                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| New slot fails to start or never becomes healthy | The slot is stopped and removed, the job fails, the live slot never stopped serving |
| `nginx -t` or reload fails                       | Upstream file restored to the live slot, new slot removed, job fails                |
| Proxy health fails after the switch              | Upstream restored to the previous slot and reloaded, new slot removed, job fails    |

The first deploy has no previous slot, so there is nothing to roll back to; it
fails closed (nothing is promoted) and can be retried.

### What is verified, and what is not

`deploy-scripts` in `ci.yml` runs the real `deploy.sh` and `wait-for-health.sh`
against a fake `docker` and local fake servers, covering the pass path and each
failure row above. It does not start Docker or nginx; the compose file and nginx
config are validated with `docker compose config` and `nginx -t`. The first
rollout to a real host should be watched, and a deliberately unhealthy image
(for example one with a bad `DATABASE_URL`) deployed once to see the rollback
happen on real infrastructure.

Only the backend is covered. The frontend image is not deployed by this
workflow.

### Post-deploy verification and rollback

`deploy.sh` rolls back on its own while it is switching: a new slot that never
becomes healthy, a failed proxy reload, or an unhealthy proxy after the switch
all leave the previous version serving. Two further steps in `deploy-production.yml` cover
a release that passes all of that and then misbehaves:

1. **Verify deployment** polls `/health` through the proxy on the host
   (`wait-for-health.sh`, five consecutive `200`s within 60s). Set the
   repository variable `DEPLOY_PROXY_PORT` if the proxy does not listen on 80.
2. **Roll back** runs only when the Deploy step succeeded and Verify failed. It
   runs `scripts/deploy/rollback.sh`, which redeploys the image that was live
   before this release. The job still ends red, so the failure is visible even
   though production is back on the previous version.

After every successful deploy `deploy.sh` writes the image it retired to
`<STATE_DIR>/previous_image` (default `.deploy/previous_image` in `DEPLOY_PATH`).
`rollback.sh` reads that file and deploys the image through `deploy.sh`, so a
rollback gets the same blue/green switch and health gating as a normal deploy:
if the previous image is no longer healthy it is refused and the live version
keeps serving. `RUN_MIGRATIONS` is forced off for a rollback.

| Situation                                     | Result                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| Verify passes                                 | Nothing further runs; the release stays live                                     |
| Verify fails                                  | Previous image is redeployed, job fails                                          |
| Previous image is unhealthy or never recorded | Rollback refuses, the live version is untouched, job fails                       |
| Deploy step itself fails                      | `deploy.sh` has already restored the previous version; no second rollback is run |
| First ever deploy fails Verify                | Nothing to roll back to; job fails, retry the deploy                             |

To roll back by hand, run `bash scripts/deploy/rollback.sh` in `DEPLOY_PATH` on
the host. Running it again swaps back, because each rollback records the release
it replaced. Rollback moves the application, not the database: migrations only go
forward, so every migration must stay compatible with the release before it (add
columns and tables first, remove them in a later release).

---

## Staging over SSH

The default path of `deploy-staging.yml` builds and pushes the same backend
`production` image as `deploy-production.yml`, then runs
`RUN_MIGRATIONS=true scripts/deploy/deploy.sh` on the staging host over SSH. It
is independent of production: staging follows every green `main`, while
production waits for a manual dispatch and approval.

**Disabled until configured.** Every job is skipped unless the repository
variable `STAGING_ENABLED` is `true`. Configure the `staging` environment with:

| Secret                | Purpose                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| `STAGING_HOST`        | Hostname or IP of the staging Docker host                               |
| `STAGING_USER`        | SSH user, which must be able to run `docker`                            |
| `STAGING_PATH`        | Directory on the host that holds the compose file and `.env.production` |
| `STAGING_SSH_KEY`     | Private key for `STAGING_USER`                                          |
| `STAGING_KNOWN_HOSTS` | Pinned host key line(s) from `ssh-keyscan`                              |

The host needs the same setup as production (Docker with the Compose plugin and
a `.env.production` in `STAGING_PATH`), with `DATABASE_URL` pointing at the
staging database.

### How the migration step works

With `RUN_MIGRATIONS=true`, `deploy.sh` runs `node dist/db/migrate.js` in a
one-off container of the **new** image (`docker compose run --rm`) before the
idle slot is started:

- Migrations apply while the previous version is still serving, so they must be
  backward compatible with it. Add before you remove.
- If the migration fails, the deploy aborts right there: the new slot is never
  started, the proxy is not touched, the job fails, and the migration runner's
  output is in the job log. Each migration runs in its own transaction, so a
  failing file leaves no partial change behind.
- The runner takes a Postgres advisory lock, so two overlapping runs cannot
  apply the same file twice.
- The backend `production` image now includes `dist/db/migrations`: `tsc` does
  not emit `.sql` files, so the `Dockerfile` copies them in, and the
  `docker-build` job fails if the runner or the SQL is missing from the image.

Production (`deploy-production.yml`) does not run migrations yet; opt in later by setting
`RUN_MIGRATIONS=true` in its Deploy step once staging has proven the flow.

---

## Notifications

`scripts/deploy/notify.sh <success|failure> <message> [link]` posts to a Slack or
Discord incoming webhook. It is used for:

| Event                           | Where                                   |
| ------------------------------- | --------------------------------------- |
| `main` fails CI                 | `notify-failure` job in `ci.yml`        |
| Production deployed and healthy | `notify` job in `deploy-production.yml` |
| Staging deployed and migrated   | `notify` job in `deploy-staging.yml`    |

Setup: create an incoming webhook in Slack (Apps, Incoming Webhooks) or Discord
(Channel settings, Integrations, Webhooks) and store its URL as the repository
secret `NOTIFY_WEBHOOK_URL`. The provider is detected from the URL
(`hooks.slack.com`, `discord.com/api/webhooks`); set `NOTIFY_PROVIDER` to
`slack` or `discord` for anything else, such as a proxy.

Behaviour worth knowing:

- No secret, no message: with `NOTIFY_WEBHOOK_URL` unset (forks, or before setup)
  the script warns and exits 0, so it never fails a pipeline that has not opted
  in.
- A webhook that rejects the message or cannot be reached makes the script exit
  1 without printing the URL. The workflow steps are `continue-on-error`, so a
  chat outage shows as a warning annotation and never turns a deploy or a merge
  red.
- Messages are sent as JSON built by `node`, never interpolated into a shell
  command. Slack control characters (`&`, `<`, `>`) are escaped, Discord mentions
  are disabled, and text is cut to 1900 characters.
- Deployment failures are not announced; the failed run is the signal, and a
  verify-and-rollback shows as a red `deploy` job.

`scripts/deploy/test-notify.sh` runs in the `deploy-scripts` job against a local
fake webhook, covering both payloads, the skip when unconfigured, a rejected
message, an unreachable webhook and bad usage.

---

## `claude-review.yml` — automated first-pass PR review

Runs Anthropic's official Claude Code GitHub Action against every PR, scoped
to the same thing a maintainer would check with `/code-review` locally:
correctness bugs and reuse/simplification/efficiency opportunities, plus
adherence to `CONTRIBUTING.md` conventions.

**Disabled until `ANTHROPIC_API_KEY` is added as a repo secret** (Settings →
Secrets and variables → Actions). Until then the job is skipped (not failed),
so its absence never blocks a PR. Verify the action's exact inputs against
[anthropics/claude-code-action](https://github.com/anthropics/claude-code-action)
before enabling — action interfaces change across major versions and the
workflow comment flags this.

This is a complement to human review, not a replacement for it.

---

## Dependabot

`.github/dependabot.yml` opens weekly PRs for npm (backend + frontend, grouped
into one minor/patch PR per ecosystem to cut noise), Docker base images, and
GitHub Actions versions.

---

## What's intentionally not here yet

Every stage in the backlog's CI/CD category now has a workflow: staging and
production deploys with smoke tests, semantic-release, Trivy container scanning,
SonarCloud and coverage thresholds. The deploy, release-publishing and analysis
steps stay inert until their secrets and variables are configured, so none of
them can deploy or fail on a repository that has not set them up.
