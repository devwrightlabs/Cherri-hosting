# Cherri Hosting design

Subject: a phone-native hosting console for shipping static sites. The visual language is teal `#0FB5AE` on deep slate `#0F1117`.

## Color tokens

| Token | Value | Use |
| --- | --- | --- |
| `--bg` / `surface-950` | `#0F1117` | App canvas |
| `surface-900` | `#171A22` | Primary panels |
| `surface-800` | `#1E2330` | Nested wells, inputs |
| `surface-700` | `#2A3142` | Hairline-adjacent fills |
| `hairline` | `#2A3142` | Borders |
| `ink` | `#F4F7F8` | Primary text |
| `ink-mut` | `#A8B3C2` | Secondary text, WCAG AA on slate |
| `cherry-400` / teal | `#0FB5AE` | Primary action, focus |
| `cherry-500` | `#0C9A94` | Pressed / hover |
| `live` | `#3DDC97` | Published / success |

Contrast: body text `#F4F7F8` on `#0F1117` exceeds 12:1. Muted text `#A8B3C2` on `#171A22` meets WCAG AA. Primary buttons use `#0F1117` label text on `#0FB5AE`.

## Typography

- Display: Space Grotesk, 700, titles 28–32px
- Body: Inter, 400/500, 14–16px
- Meta: JetBrains Mono, 12px, versions and URLs

## Spacing and radius

- Page gutter: 16px (`px-4`), 24px from `sm`
- Stack gap: 16–24px
- Touch targets: ≥44px
- Radius hierarchy: 12px buttons, 16px cards, 22px focal strips

## Focal element

Dashboard opens on a **Resume / Latest Deploy** strip: project name, version, Cloudflare Edge badge, and **Open live preview**.

## Interface copy

Use concrete verbs:

- Deploy to Cloudflare
- Roll back to v2
- Open live preview
- Send 10 Pi
- Try again

Do not use: unlock, unleash, elevate, seamless, supercharge, next-level, effortless, Get started, Submit, Oops.

## States

Every data-backed screen has:

- Loading: skeleton blocks matching the final layout
- Empty: one action, no decorative illustration grid
- Error: message, reassurance that data is safe, and **Try again**
- Success: confirmation using the same verb as the action

## Checkout

Plan upgrades show an itemized sheet: plan, period, plan price, network/service fee, and total. One primary button names the exact Pi amount. Cancel is a quiet text link above that button.

## Motion

Press scales to 0.98. Respect `prefers-reduced-motion`.
