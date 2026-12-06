# SupplySphere

Procurement, warehouse, production planning & quality management platform.

## Setup

Copy `.env.example` to `.env`. Start Postgres/Redis via `docker compose up -d postgres redis`. Run `npm install`. Generate Prisma client: `npm run db:generate`. Migrate: `npm run db:migrate`. Seed: `npm run db:seed`.

## Run

- API: `npm run dev -w @supplysphere/api`
- Web: `npm run dev -w @supplysphere/web`
- Planning: `uvicorn app.main:app --app-dir services/planning --port 8001`
- Analytics: `uvicorn app.main:app --app-dir services/analytics --port 8002`

## Tests

- API: `npm run test:api`
- Web: `npm run test:web`
- Python: `npm run test:python`
- Lint: `npm run lint`
- Typecheck: `npm run typecheck`

## Env vars

See `.env.example`.

## Known limitations

CI/CD pipelines and E2E runs not yet configured.
