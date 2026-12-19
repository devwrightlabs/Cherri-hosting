# Decisions

## 2026-12-19 — Cloudflare-first hybrid hosting

**Decision:** Cloudflare R2 prefixes plus an edge-router Worker are the default hosting engine for deploys, instant previews, and rollbacks. Pinata IPFS remains fully supported as an opt-in per-project / per-deploy add-on. A single shared Pages project is rejected because it overwrites other tenants.

**Why:** Default deploys should work on Cloudflare's free tier with zero upfront Railway or Pinata spend. Instant preview URLs and one-click rollback are native to Pages/Workers versioning. IPFS pinning is valuable for content-addressed permanence, but requiring Pinata blocked boot, health, and deploys whenever keys were missing.

**What stayed:** Node/Express/Prisma remains the control plane. Pinata pin-shape, auth precedence, and honest error surfacing stay in `services/ipfs.ts`. Worker/D1 files are scaffolding only.

### Rejected alternatives

1. **Keep Pinata as a hard requirement.** Rejected because core deploys must succeed with zero Pinata credentials, and IPFS HTML gateway issues already made Pinata a fragile default.
2. **Replace Express entirely with a Worker in this change.** Rejected because auth, staged builds, billing, and Prisma workflows are not yet portable; a Worker adapter is scaffolded without cutting over production.
3. **Make IPFS and Cloudflare equal default targets.** Rejected because two required providers doubles failure modes. Hybrid mode is Cloudflare first, IPFS only when toggled.
4. **Fake Pages URLs when Cloudflare keys are missing.** Rejected. Local preview URLs are labeled by their real `/hosted/...` origin; live Pages URLs are used only after a real Pages deploy.
5. **Roll back by deleting newer versions.** Rejected. History stays intact; rollback only changes the current pointer (and calls the Pages rollback API when a live deployment id exists).
