# SupplySphere

**Procurement, Warehouse, Production Planning & Quality Management Platform**

SupplySphere is an enterprise-oriented manufacturing and supply chain management application designed to centralize procurement, inventory operations, production planning, quality management, and dispatch workflows.

The project demonstrates full-stack application development, transactional inventory management, role-based access control, deterministic material planning, analytics, and integration between multiple backend services.

---

## Overview

Manufacturing and supply chain operations involve coordinating suppliers, purchasing, inventory, production, quality inspection, and dispatch.

SupplySphere brings these operational workflows together into a unified application, helping demonstrate how an integrated platform can support:

- Procurement and supplier management
- Warehouse and inventory operations
- Manufacturing and production workflows
- Material Requirements Planning (MRP)
- Quality management
- Dispatch and traceability
- Operational analytics
- Role-based access control

## Key Features

### Procurement & Supplier Management
- Supplier management
- Purchase order workflows
- Procurement approvals
- Goods receipt processing
- Supplier performance reporting

### Warehouse & Inventory
- Inventory balance management
- Transactional inventory ledger
- Warehouse and bin management
- Inventory adjustments
- Stock reconciliation
- Inventory traceability

### Production Management
- Bill of Materials (BOM)
- Production planning
- Work order workflows
- Material consumption
- Production completion
- Downtime tracking

### Material Requirements Planning
- Deterministic material planning
- BOM explosion
- Daily planning buckets
- Safety stock calculations
- Lead-time-based planning
- Shortage identification
- Expedite recommendations

### Quality Management
- Quality inspection workflows
- Quality tracking
- Production quality monitoring

### Dispatch & Traceability
- Dispatch workflows
- Inventory movement tracking
- Operational traceability

### Analytics & Reporting
- Supplier performance
- Inventory aging
- Production yield
- Order fulfillment
- Downtime analytics

### Security & Access Control
- JWT-based authentication
- Role-based access control (RBAC)
- Permission-based authorization
- Plant-level access controls

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Backend API | Node.js, Express |
| Database | PostgreSQL |
| ORM | Prisma |
| Caching & Queues | Redis, BullMQ |
| Planning Service | Python, FastAPI |
| Analytics Service | Python, FastAPI |
| Authentication | JWT |
| Infrastructure | Docker, Docker Compose |
| Testing | API, frontend, and Python test suites |

---

## Architecture

SupplySphere uses a modular architecture with dedicated services for application APIs, planning, and analytics.

```text
                 ┌─────────────────────────┐
                 │      Next.js Web        │
                 │    React + TypeScript   │
                 └────────────┬────────────┘
                              │
                              ▼
                 ┌─────────────────────────┐
                 │      Express API        │
                 │ Authentication & RBAC   │
                 │ Business Transactions   │
                 └────────────┬────────────┘
                              │
              ┌───────────────┼────────────────┐
              ▼               ▼                ▼
       ┌────────────┐  ┌────────────┐   ┌────────────┐
       │ PostgreSQL │  │   Redis    │   │  Prisma    │
       │            │  │ BullMQ     │   │ ORM        │
       └────────────┘  └────────────┘   └────────────┘

              ┌────────────────────────┐
              │ Python Planning Service│
              │       FastAPI          │
              └────────────────────────┘

              ┌────────────────────────┐
              │ Python Analytics       │
              │       FastAPI          │
              └────────────────────────┘
```

The Express API acts as the primary application backend and database-writing layer. Planning and analytics are provided through separate Python services.

---

## Business Workflow

A typical manufacturing workflow can be represented as:

1. Identify production material requirements.
2. Run Material Requirements Planning.
3. Identify material shortages.
4. Create purchase orders through procurement.
5. Receive materials into warehouse inventory.
6. Release production work orders.
7. Consume required materials.
8. Perform quality checks.
9. Complete production.
10. Dispatch finished goods.
11. Track inventory and operational performance.

Inventory changes are intended to be governed by transactional workflows and ledger-based traceability.

---

## Project Structure

The repository is organized as a modular application.

```text
SupplySphere/
├── apps/
│   └── web/
├── services/
│   ├── api/
│   ├── planning/
│   └── analytics/
├── packages/
├── prisma/
├── docker-compose.yml
├── .env.example
├── package.json
└── README.md
```

*Directory structure may vary depending on the current repository organization.*

---

## Prerequisites

Install the following before running the project:

- Node.js
- npm
- Python
- PostgreSQL
- Redis
- Docker and Docker Compose

---

## Getting Started

### 1. Configure Environment Variables

Copy the example environment file:

```bash
cp .env.example .env
```

Configure the required database, Redis, authentication, and service environment variables in `.env`.

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

### 2. Start PostgreSQL and Redis

```bash
docker compose up -d postgres redis
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Generate Prisma Client

```bash
npm run db:generate
```

### 5. Apply Database Migrations

```bash
npm run db:migrate
```

### 6. Seed the Database

```bash
npm run db:seed
```

---

## Running the Application

Start each service in a separate terminal.

### Frontend

```bash
npm run dev -w @supplysphere/web
```

### Backend API

```bash
npm run dev -w @supplysphere/api
```

### Planning Service

```bash
uvicorn app.main:app --app-dir services/planning --port 8001
```

### Analytics Service

```bash
uvicorn app.main:app --app-dir services/analytics --port 8002
```

Ensure the configured environment variables and service URLs match your local setup.

---

## Testing & Code Quality

### API Tests

```bash
npm run test:api
```

### Frontend Tests

```bash
npm run test:web
```

### Python Tests

```bash
npm run test:python
```

### Lint

```bash
npm run lint
```

### Type Checking

```bash
npm run typecheck
```

---

## Configuration

Application configuration is managed through environment variables.

Refer to:

```text
.env.example
```

Do not commit real credentials, access tokens, production secrets, or private environment configuration to version control.

---

## Current Limitations

- CI/CD pipelines are not yet configured.
- End-to-end (E2E) test runs are not yet configured.

These areas are planned for further development and validation.

---

## Future Improvements

Potential enhancements include:

- Automated CI/CD workflows
- Comprehensive browser-based E2E testing
- Expanded authorization regression testing
- Deployment automation
- Observability and operational monitoring
- Additional manufacturing and supply chain integrations

---

## Project Purpose

SupplySphere is a portfolio project developed to demonstrate practical full-stack engineering skills through a manufacturing and supply chain application.

It explores application architecture, REST API development, database transactions, inventory workflows, authentication, authorization, service integration, automated testing, and operational business logic.

---

## License

A license has not yet been specified. Add a LICENSE file before distributing the project publicly.
