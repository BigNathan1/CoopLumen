# CoopLumen Deployment Guide

This guide covers deploying CoopLumen with Docker Compose, running the
application directly on a server, and deploying the backend to Fly.io.

## 1. Architecture and prerequisites

CoopLumen consists of:

- **Frontend:** Next.js application, normally exposed on port `3000`.
- **Backend:** Express API, normally exposed on port `4000`.
- **Database:** PostgreSQL.
- **Connection pooling:** PgBouncer in the Docker Compose development stack.
- **Optional cache:** Redis, used for price and balance caching and shared
  rate-limit state.
- **Blockchain integration:** Stellar Horizon.

Before deploying, prepare:

- A domain name and HTTPS-capable reverse proxy or hosting platform.
- A PostgreSQL database.
- A Redis instance for multi-instance production deployments.
- Stellar network configuration.
- Production secrets and environment variables.

Never commit production credentials, database passwords, Stellar secret keys,
or session secrets to Git.

## 2. Docker deployment

### 2.1 Install Docker

Install Docker Engine and the Docker Compose plugin:

https://docs.docker.com/engine/install/

Verify the installation:

```bash
docker --version
docker compose version
```

### 2.2 Clone the repository

```bash
git clone https://github.com/BigNathan1/CoopLumen.git
cd CoopLumen
```

### 2.3 Configure environment variables

Create the backend environment file:

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` and configure at least:

```env
NODE_ENV=production
PORT=4000
LOG_LEVEL=info

DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE

STELLAR_NETWORK=testnet
STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org

FRONTEND_URL=https://your-frontend-domain.example

AUTH_SESSION_SECRET=REPLACE_WITH_A_SECURE_RANDOM_SECRET
ADMIN_ADDRESSES=YOUR_STELLAR_PUBLIC_ADDRESS

REDIS_URL=redis://YOUR_REDIS_HOST:6379
```

Generate a session secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

For mainnet, use the mainnet Horizon endpoint and configure the required
mainnet contract and issuer settings documented in `backend/.env.example`.

Do not use the development credentials from `docker-compose.yml` in
production.

### 2.4 Start the development Compose stack

For local development:

```bash
docker compose up --build
```

The Compose stack starts PostgreSQL, PgBouncer, the backend and frontend.

Apply database migrations:

```bash
docker compose exec backend npm run db:migrate
```

Check service health:

```bash
docker compose ps
```

The backend health endpoint is:

```text
http://localhost:4000/health
```

The frontend is available at:

```text
http://localhost:3000
```

The root `docker-compose.yml` is intended for local development. It publishes
development ports and uses development configuration. Do not expose this
configuration directly to the public internet as a production deployment.

## 3. Production Docker deployment

The repository includes `docker-compose.prod.yml` for a blue/green backend
deployment behind Nginx.

This configuration expects:

- A production environment file named `.env.production` beside
  `docker-compose.prod.yml`.
- Backend images supplied through `BLUE_IMAGE` and `GREEN_IMAGE`.
- Deployment state managed through `STATE_DIR`.
- The deployment scripts and Nginx configuration in the repository.

Build the backend image from the backend directory:

```bash
docker build -t cooplumen-backend:release ./backend
```

Create `.env.production` using `backend/.env.example` as the reference.
Configure production database, Stellar, session, admin and Redis settings.

The production Compose file is controlled by the repository deployment
scripts. Use the deployment procedure in `scripts/deploy/` rather than
starting the production Compose file directly.

Before deploying:

1. Back up the production database.
2. Build and tag the backend image.
3. Verify that the production environment file is available to the deployment
   process.
4. Run the deployment script and wait for the health check to succeed.
5. Verify the public API and frontend.
6. Keep the previous backend image available for rollback.

Consult `docs/ci-cd.md` and the scripts in `scripts/deploy/` for the
repository's deployment and rollback workflow.

## 4. Bare-metal deployment

Bare-metal deployment runs the frontend and backend directly on a Linux
server, while PostgreSQL and Redis may be hosted locally or externally.

### 4.1 Install prerequisites

Install:

- Node.js 20 or later.
- npm 10 or later.
- PostgreSQL.
- Redis, if using Redis-backed caching and shared rate limits.
- A process manager such as systemd or an approved Node.js process manager.
- Nginx or another HTTPS reverse proxy.

### 4.2 Prepare the application

```bash
git clone https://github.com/BigNathan1/CoopLumen.git
cd CoopLumen
```

Install backend dependencies:

```bash
cd backend
npm ci
```

Configure the backend environment:

```bash
cp .env.example .env
```

Edit `.env` with the production values. Ensure `DATABASE_URL` points to the
production PostgreSQL instance and that the Stellar network matches the
intended deployment.

Build and migrate:

```bash
npm run build
npm run db:migrate
```

Start the backend:

```bash
npm start
```

For a production service, configure the process manager to restart the
backend after failures and on server reboot. Do not rely on an interactive
terminal session to keep the service running.

### 4.3 Deploy the frontend

In another terminal:

```bash
cd frontend
npm ci
```

Configure the frontend environment using the frontend environment example.
Set `NEXT_PUBLIC_API_URL` to the public backend API URL.

Build and start:

```bash
npm run build
npm start
```

Configure the reverse proxy to serve the frontend and forward API requests
to the backend. Terminate HTTPS at the reverse proxy and configure the
backend's trusted proxy setting appropriately.

### 4.4 Verify the deployment

Check:

```bash
curl -i https://YOUR_API_DOMAIN/health
```

Then open the frontend and verify:

- The application loads.
- Wallet connection works.
- API requests reach the backend.
- Database-backed features respond correctly.
- Stellar network operations use the intended network.

## 5. Fly.io deployment

Fly.io can host the backend as a containerised application. The frontend
and database can be deployed separately or connected as external services.

Official documentation:

https://fly.io/docs/

### 5.1 Install and authenticate the Fly CLI

Follow the official installation instructions:

https://fly.io/docs/flyctl/install/

Authenticate:

```bash
fly auth login
```

### 5.2 Prepare the backend application

From the repository root:

```bash
cd backend
```

Create a Fly application:

```bash
fly launch --no-deploy
```

Use the existing `Dockerfile` in the backend directory when configuring
the application. Review the generated `fly.toml` before deployment.

Configure the application to listen on port `4000`, matching the backend
container configuration.

### 5.3 Configure secrets

Set production secrets through Fly.io rather than committing them to
`fly.toml`:

```bash
fly secrets set NODE_ENV=production
fly secrets set PORT=4000
fly secrets set DATABASE_URL="YOUR_DATABASE_URL"
fly secrets set STELLAR_NETWORK="testnet"
fly secrets set STELLAR_HORIZON_URL="https://horizon-testnet.stellar.org"
fly secrets set FRONTEND_URL="https://YOUR_FRONTEND_DOMAIN"
fly secrets set AUTH_SESSION_SECRET="YOUR_GENERATED_SECRET"
fly secrets set ADMIN_ADDRESSES="YOUR_STELLAR_PUBLIC_ADDRESS"
```

If Redis is used:

```bash
fly secrets set REDIS_URL="YOUR_REDIS_URL"
```

Use mainnet values only when intentionally deploying to Stellar Mainnet.
Do not expose secret values in logs or source control.

### 5.4 Configure health checks and networking

Configure the Fly service to expose the backend on port `4000`.

Use the backend health endpoint:

```text
/health
```

The health endpoint checks database and Stellar connectivity. A deployment
should not be considered ready until the health check succeeds.

### 5.5 Deploy

```bash
fly deploy
```

Inspect application status and logs:

```bash
fly status
fly logs
```

Apply database migrations using the project's supported migration command
against the configured production database:

```bash
npm run db:migrate
```

Run migrations as a controlled release step, after taking a database backup.

## 6. Database operations

The production database should be managed independently of the application
container. Configure automated backups and test restoration procedures.

The repository's database operations guide covers:

- PostgreSQL connection pooling.
- PgBouncer configuration.
- Foreign-key validation.
- Database backups.
- PostgreSQL upgrades.
- Connection pool sizing.

See [Database Operations](database-operations.md).

## 7. Security checklist

Before exposing a production deployment:

- Use HTTPS for all public application traffic.
- Set a strong `AUTH_SESSION_SECRET`.
- Configure `ADMIN_ADDRESSES` correctly.
- Use unique production database credentials.
- Keep database ports private.
- Restrict access to Redis and PostgreSQL.
- Configure `FRONTEND_URL` to the actual frontend origin.
- Configure `TRUST_PROXY` only for the real number of trusted proxy hops.
- Keep Stellar secret keys out of source control.
- Use the intended Stellar network and Horizon endpoint.
- Enable database backups and verify restoration.
- Keep dependencies and container images updated.
- Monitor application logs, health checks, database connections and error rates.

## 8. Troubleshooting

| Problem                                            | Checks                                                                        |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| Backend does not start                             | Check required environment variables and application logs.                    |
| Database connection fails                          | Verify `DATABASE_URL`, credentials, network access and database availability. |
| Health check fails                                 | Inspect database and Stellar connectivity.                                    |
| Browser requests are blocked                       | Verify `FRONTEND_URL` and HTTPS configuration.                                |
| Session authentication fails                       | Verify `AUTH_SESSION_SECRET` and cookie/HTTPS settings.                       |
| Rate limits behave inconsistently across instances | Configure a shared Redis instance.                                            |
| Migrations fail                                    | Back up the database and inspect migration status before retrying.            |
| Stellar requests fail                              | Verify `STELLAR_NETWORK` and `STELLAR_HORIZON_URL`.                           |

For additional operational guidance, see:

- [Database Operations](database-operations.md)
- [CI/CD](ci-cd.md)
- [OpenAPI Specification](openapi.yaml)
