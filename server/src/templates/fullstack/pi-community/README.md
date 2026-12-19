# Pi Community Hub

Member posts, replies, upvotes, verified @username via App Studio, and an optional Pi tip jar.

## Run locally

1. `npx wrangler d1 create pi-community` and paste the id into `wrangler.jsonc`.
2. `npx wrangler d1 execute pi-community --local --file=./schema.sql`
3. Set `PI_API_KEY` in `.dev.vars`.
4. `npx wrangler dev`
