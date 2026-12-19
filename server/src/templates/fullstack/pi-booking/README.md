# Pi Booking Page

Service slots, availability calendar, D1 bookings, Pi Auth, and deposit checkout.

## Run locally

1. `npx wrangler d1 create pi-booking` and paste the id into `wrangler.jsonc`.
2. `npx wrangler d1 execute pi-booking --local --file=./schema.sql`
3. Set `PI_API_KEY` in `.dev.vars`.
4. `npx wrangler dev`
