# Pi Gateway Checkout

Merchant checkout page, webhook/order status API, D1 checkout sessions and payments, Pi Auth, and verified server-side completion.

## Run locally

1. `npx wrangler d1 create pi-gateway-checkout` and paste the id into `wrangler.jsonc`.
2. `npx wrangler d1 execute pi-gateway-checkout --local --file=./schema.sql`
3. Set `PI_API_KEY` in `.dev.vars`.
4. `npx wrangler dev`

Poll `GET /api/checkout/sessions/:id` for order status. `POST /api/webhooks/pi` records Pi payment updates after server-side verification.
