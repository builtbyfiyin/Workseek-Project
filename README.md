# Workseek

Workseek is a job and services platform for Employees and Employers, with an Admin area.

## Technology
- Frontend: React and Vite
- Backend: Node.js and Express
- Database: PostgreSQL
- Realtime messaging: Socket.IO
- Premium checkout: Paystack-hosted checkout (one-time ₦7,000 flow in this source version)

## Project structure
- `src/` — React application, pages, dashboards, components and styles
- `server/` — Express API and PostgreSQL schema
- `public/` — public images and static assets
- `docs/` — setup, database, API, architecture, user and payment documentation
- `.env.example` — environment-variable template; copy it to `.env` locally

## Run locally
1. Install Node.js LTS and PostgreSQL.
2. Create a PostgreSQL database for Workseek.
3. Copy `.env.example` to `.env` and fill in the required values.
4. Install packages: `npm install`
5. Start the frontend and backend: `npm run dev`
6. Open the local Vite address printed in the terminal.

The server runs additive database setup at startup. Back up an existing database before updating. Do not drop or recreate a production database as part of setup.

## Important configuration
- Set `DATABASE_URL` to the PostgreSQL connection string.
- Set a long, random `SESSION_SECRET` and unique admin credentials.
- Configure `APP_BASE_URL` and `CLIENT_ORIGIN` for the actual deployment origins.
- Keep `PAYSTACK_SECRET_KEY` on the server only. Never put it in a `VITE_` variable or commit `.env`.
- SMTP settings are required for email features. Keep all credentials private.

## Documentation
- [Local setup and deployment checklist](docs/SETUP_AND_DEPLOYMENT.md)
- [Database documentation](docs/DATABASE_DOCUMENTATION.md)
- [API documentation](docs/API_DOCUMENTATION.md)
- [System architecture](docs/SYSTEM_ARCHITECTURE.md)
- [User guide](docs/USER_GUIDE.md)
- [Paystack integration](docs/PAYSTACK_INTEGRATION.md)
- [Acronyms and useful sites](docs/ACRONYMS_AND_RESOURCES.md)

## Verification status
This package is based on the latest supplied Workseek source ZIP and retains its application code. The packaging step does not prove that external services are configured or that every workflow works in production. Install dependencies, run `npm run build`, and test with a separate development PostgreSQL database and Paystack test credentials before deployment. See the setup checklist.

## Responsive layout update

The interface includes additional responsive styling for phone, tablet and compact laptop widths. The update preserves the existing Workseek visual identity and adjusts the landing page, account screens, dashboard navigation, forms, cards, tables, messaging and support layouts for narrower screens. Test at 320px, 375px, 390px, 600px, 768px, 900px and 1024px viewport widths before production release. Browser device emulation is useful for layout checks, but also test on physical devices where possible.
