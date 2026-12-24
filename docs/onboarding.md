# CoopLumen Contributor Onboarding

Welcome to CoopLumen! This guide walks you through setting up the project, understanding its structure, making your first contribution, and submitting a pull request.

You do not need to understand the entire codebase before contributing. Start with a focused issue, explore the relevant files, and ask questions when something is unclear.

## 1. Prerequisites

Install the following tools before starting:

- Git
- Node.js 20 or later
- npm 10 or later
- Docker Desktop with Docker Compose
- A GitHub account
- A code editor such as VS Code

Check your installed versions:

```bash
node --version
npm --version
git --version
docker --version
docker compose version
```

## 2. Fork and clone the repository

Open the CoopLumen repository:

https://github.com/BigNathan1/CoopLumen

Fork it to your GitHub account.

Clone your fork:

```bash
git clone https://github.com/YOUR_USERNAME/CoopLumen.git
cd CoopLumen
```

Add the original repository as the upstream remote:

```bash
git remote add upstream https://github.com/BigNathan1/CoopLumen.git
```

Verify your remotes:

```bash
git remote -v
```

You should have:

- `origin`: your fork
- `upstream`: the original CoopLumen repository

## 3. Install dependencies

From the repository root:

```bash
npm install
npm install --prefix backend
npm install --prefix frontend
```

Alternatively, use the Makefile:

```bash
make install
```

## 4. Configure environment variables

Copy the example environment files:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
```

Review the variables in both files and configure any required local values.

Do not commit `.env` or `.env.local` files, private keys, wallet secrets, or API credentials.

## 5. Start the development environment

The recommended approach is Docker Compose:

```bash
docker compose up
```

The standard development stack includes:

| Service     | Local address         |
| ----------- | --------------------- |
| Frontend    | http://localhost:3000 |
| Backend API | http://localhost:4000 |
| PostgreSQL  | localhost:5432        |
| PgBouncer   | localhost:6432        |

Apply database migrations:

```bash
docker compose exec backend npm run db:migrate
```

Check backend health:

```bash
curl http://localhost:4000/health
```

Open the frontend:

http://localhost:3000

## 6. Understand the project structure

```text
CoopLumen/
├── backend/
│   └── src/
│       ├── api/
│       │   ├── middleware/
│       │   ├── routes/
│       │   ├── schemas/
│       │   └── utils/
│       ├── cache/
│       ├── contracts/
│       ├── db/
│       ├── services/
│       └── utils/
├── frontend/
│   └── src/
│       ├── app/
│       ├── components/
│       ├── hooks/
│       └── lib/
├── contracts/
├── docs/
├── scripts/
├── docker-compose.yml
└── Makefile
```

### Backend

The backend uses Express and TypeScript.

- `api/routes/`: API endpoints and route handlers.
- `api/middleware/`: authentication, validation, security, and request middleware.
- `api/schemas/`: request validation schemas.
- `contracts/`: Stellar-related functionality.
- `db/`: database connection, migrations, and seed logic.
- `services/`: supporting service integrations.

### Frontend

The frontend uses Next.js, React, and TypeScript.

- `app/`: Next.js App Router pages and layouts.
- `components/`: reusable interface components.
- `hooks/`: reusable React hooks.
- `lib/`: API clients, utilities, and shared application logic.

## 7. Find your first issue

Visit:

https://github.com/BigNathan1/CoopLumen/issues

Look for issues labelled:

- `good first issue`
- `help wanted`
- `bug`
- `documentation`

Before starting:

1. Read the complete issue description.
2. Review its acceptance criteria.
3. Check whether someone is already working on it.
4. Comment on the issue to express your interest.
5. Wait for any required maintainer approval.

Avoid implementing unrelated features in the same pull request.

## 8. Create a feature branch

First, synchronise your local repository:

```bash
git fetch upstream
git checkout main
git rebase upstream/main
```

Create a branch using the project's naming convention:

```bash
git checkout -b feature/short-description
```

Examples:

```bash
git checkout -b feature/api-metrics
git checkout -b docs/contributor-onboarding
git checkout -b fix/wallet-connection
```

Do not make your contribution directly on `main`.

## 9. Make your changes

Before editing a file:

1. Read the existing implementation.
2. Check how similar features are implemented.
3. Follow the project's naming and formatting conventions.
4. Keep changes focused on the issue.
5. Add or update tests where appropriate.

For backend changes, consider whether you need:

- Request validation
- Authentication and authorisation
- Error handling
- Unit or integration tests

For frontend changes, consider:

- Responsive layouts
- Accessibility
- Existing design tokens
- Loading and error states
- Component tests

## 10. Run quality checks

From the repository root, run:

```bash
make lint
make type-check
make format-check
make test
make build
```

You can also run individual test suites:

Backend:

```bash
cd backend
npm test
```

Frontend:

```bash
cd frontend
npm test
```

End-to-end tests:

```bash
docker compose -f docker-compose.yml -f docker-compose.e2e.yml up -d --build --wait
cd frontend
npm run test:e2e
```

If a command fails, investigate the failure before submitting your pull request.

## 11. Follow the commit message convention

Use the conventional commit format:

```text
<type>(<scope>): <description>
```

Examples:

```text
feat(backend): add API request metrics
fix(frontend): resolve wallet connection state
test(frontend): add header component coverage
docs: improve contributor onboarding
```

Keep commit messages short and describe the actual change.

## 12. Push your branch

```bash
git add .
git commit -m "feat(backend): add API request metrics"
git push -u origin feature/short-description
```

Replace the example branch and commit message with the ones relevant to your contribution.

## 13. Open a pull request

Open your fork on GitHub and select **Compare & pull request**.

Submit the pull request against:

- Base repository: `BigNathan1/CoopLumen`
- Base branch: `main`
- Compare branch: your feature branch

Your pull request should contain:

1. A concise title.
2. A summary of the changes.
3. The issue being addressed.
4. How you tested the implementation.
5. Screenshots where relevant.
6. Any known limitations or follow-up work.

Use the appropriate issue reference, for example:

```markdown
Closes #123
```

Only use `Closes` when the pull request fully satisfies the issue.

## 14. Respond to code review

After opening your pull request:

- Monitor maintainer feedback.
- Answer review questions clearly.
- Make requested changes on the same branch.
- Push additional commits to update the pull request.
- Do not force-push unless the maintainer or project workflow requires it.

## 15. Helpful project resources

- Repository: https://github.com/BigNathan1/CoopLumen
- Issues: https://github.com/BigNathan1/CoopLumen/issues
- Pull requests: https://github.com/BigNathan1/CoopLumen/pulls
- Contributing guide: [CONTRIBUTING.md](../CONTRIBUTING.md)
- Testing guide: [docs/testing.md](testing.md)
- Architecture: [docs/architecture.md](architecture.md)
- API specification: [docs/openapi.yaml](openapi.yaml)

Thank you for contributing to CoopLumen. Every focused contribution helps improve the project.
