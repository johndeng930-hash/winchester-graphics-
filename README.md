# Winchester Graphics

The storefront and backend are maintained separately in this repository. Vercel
serves the static frontend and runs the Express API.

## Project layout

- `frontend/` — HTML, CSS, JavaScript, and storefront assets.
- `backend/` — Express API, PostgreSQL schema, migrations, and seed catalog.
- `api/index.js` — Vercel function entry point for `/api/*`.
- `frontend/admin.html` — product and order administration.

The API stores products, customer accounts, and orders in PostgreSQL. Passwords
are hashed with bcrypt. Customer login uses signed tokens; tokens, not passwords,
are stored in the browser. WhatsApp remains the customer checkout channel.

## Database setup

Create a PostgreSQL database and set these environment variables in Vercel:

- `DATABASE_URL` — PostgreSQL connection string.
- `JWT_SECRET` — long, random signing key.
- `ADMIN_EMAIL` — email address for the initial administrator.
- `ADMIN_BOOTSTRAP_TOKEN` — separate long, random one-time setup token.
- `DATABASE_SSL=false` only when connecting to a trusted local database.

Set the same values in your local shell, then run:

```bash
npm install
npm run db:setup
```

This creates the tables and seeds the 21 existing products. Existing product
records are preserved. Deploy with:

```bash
npm run deploy
```

Create an account using `ADMIN_EMAIL`, then send a POST request to
`/api/admin/bootstrap` with JSON containing that email and the configured
`bootstrapToken`. Sign in again at `/admin.html` to manage products and orders.
The API health check is `/api/health`.

For local development, set the environment variables and run `npm run dev`.
