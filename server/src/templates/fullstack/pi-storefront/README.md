# Pi Storefront

Full-stack Pi store: catalog, cart, D1 orders, App Studio auth, and U2A checkout.

## Run locally

1. Replace `database_id` in `wrangler.jsonc` after `npx wrangler d1 create pi-storefront`.
2. `npx wrangler d1 execute pi-storefront --local --file=./schema.sql`
3. Put `PI_API_KEY` in `.dev.vars` (never commit it).
4. `npx wrangler dev`

Sign in with Pi. Checkout uses `Pi.createPayment` and server approve/complete.
