# Construction Workforce System

Welcome! This repository contains the shared operational prototype for the Construction Workforce System. 

## Get started locally

### Prerequisites

- Node.js **20.19 or later** (or **22.12 or later**)
- PostgreSQL

You can use the optional Docker Compose setup to start the project's supporting services, if preferred.

### Configure the backend

From the `backend` directory, copy `.env.example` to `.env` and set `DATABASE_URL` and `JWT_SECRET` to values for your local environment.

Then install dependencies, prepare the database, and start the API:

```powershell
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run db:seed
npm run db:admin
npm test
npm start
```

The API health check is available at [http://localhost:5000/api/health](http://localhost:5000/api/health).

### Start the frontend

Keep the backend running, open a second terminal, and run:

```powershell
cd frontend
npm ci
npm run dev
```

To create a production build instead, run `npm run build` from the `frontend` directory.

## Demo data

The seed command creates fictional accounts from the shared fixture for local testing. Use each account's `example.test` email address as its login label; the local seed password is `DemoPass123!` (use unique credentials in any hosted environment).

To use the setup screen, set `CWS_ADMIN_EMAIL` to a separate fictional `@example.test` email and `CWS_ADMIN_INITIAL_PASSWORD` to a unique password of at least 12 characters, then run `npm run db:admin`. The command creates the administrator once and does not reset its password on later runs. After signing in, open **Setup** to create projects, skills, worker profiles, and user accounts, and to assign project roles. The same account signs in across its projects; its project role can differ by project.

The fixture's first baseline provides the initial working task dates. The base `npm run db:seed` command does not create approved baselines or later workflow records, so automated tests can exercise those workflows from a clean starting state. For live presentations and richer exploratory testing, run `npm run db:seed:demo` from `backend` to populate 4 projects (`P001` to `P004`), 12 multi-skilled workers (`W001` to `W012`), multi-week availability calendars, approved baselines, sample worker allocations, and pending and approved site updates.

For local account creation and password recovery, configure `TEST_MAILBOX_DIR` and `RECOVERY_BASE_URL` as shown in `backend/.env.example`. Invitations and reset links are captured as local test mail. New local demonstration accounts must use `@example.test` addresses. In production, configure `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM`, and, where required, `SMTP_USER` and `SMTP_PASS`; production accounts may then use normal email addresses. The application refuses production mail operations when SMTP is incomplete. If the frontend runs on a different port, set `RECOVERY_BASE_URL` to that frontend address. If the API runs on a different port, set `VITE_API_URL` for the frontend to its `/api` address.

Set `CORS_ORIGINS` to the comma-separated frontend origins allowed to call the API. Localhost origins are allowed automatically outside production. Authentication endpoints are rate limited; `AUTH_RATE_LIMIT_WINDOW_MS` and `AUTH_RATE_LIMIT_MAX` can be adjusted for the deployment.

## Tests

- **Backend unit and API tests:** Run `npm test` from the `backend` directory.
- **Isolated fresh-database integration tests:** Run `npm run test:db` from the `backend` directory (creates, migrates, and seeds a fresh PostgreSQL database per suite, including `ml.test.js` and `safeguards.test.js`).
- **Complete backend CI suite:** Run `npm run test:ci` from the `backend` directory. This command includes the isolated database tests and requires PostgreSQL with permission to create temporary databases.
- **Frontend helper tests and build:** Run `npm test` and `npm run build` from the `frontend` directory.
- **Browser end-to-end tests:** After preparing the seeded database, run `npx playwright install chromium` once and `npm run test:e2e` from the `frontend` directory. The test runner starts the API and frontend automatically.

The GitHub Actions workflow under `.github/workflows/ci.yml` runs the backend database suite, frontend checks, production build, and Playwright browser tests on every push and pull request.

Independent expected results for the tests are maintained under `backend/test`.
