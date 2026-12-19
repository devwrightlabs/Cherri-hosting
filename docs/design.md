# Cherri Hosting design

Subject: a hosting console for shipping static sites. The visual language is a dark fruit-and-ember workshop — obsidian plum surfaces, cherry-crimson actions, amber-gold highlights — not a generic teal SaaS grid.

## Color tokens

| Token | Value | Use |
| --- | --- | --- |
| `--bg` / `surface-950` | `#0C070A` | App canvas, deep obsidian with a plum undertone |
| `surface-900` | `#1A1016` | Primary panels |
| `surface-800` | `#261820` | Nested wells, inputs |
| `surface-700` | `#3A2430` | Hairline-adjacent fills |
| `hairline` | `#4A3040` | Borders |
| `ink` | `#FFF6F4` | Primary text (warm white) |
| `ink-mut` | `#C4A8B0` | Secondary text, WCAG AA on surface-900 |
| `cherry-400` | `#E23B4A` | Primary action, focus |
| `cherry-500` | `#C42738` | Pressed / hover |
| `gold` | `#E8B15A` | Amber-gold accent, live-adjacent highlights |
| `live` | `#3DDC97` | Published / success |

Contrast: body text `#FFF6F4` on `#1A1016` exceeds 12:1. Muted text `#C4A8B0` on `#1A1016` is above 7:1. Cherry buttons use `#0C070A` label text on `#E23B4A`.

## Typography

- Display: Space Grotesk, 700, titles 28–32px
- Body: Inter, 400/500, 14–16px
- Meta: JetBrains Mono, 12px, versions and URLs
- Scale: 11 eyebrow / 12 meta / 14 body / 16 lead / 20 section / 28 page title

## Spacing and radius

- Page gutter: 20px
- Stack gap: 16–28px
- Touch targets: ≥44px
- Radius hierarchy: 10px chips, 16px cards, 22px focal strips, 999px pills

## Focal element

Dashboard opens on a **Resume / Latest Deploy** strip: project name, version, Cloudflare Edge badge, and **Open live preview**. Project rows sit under it as a single status list, not a tile grid.

## Interface copy

Use concrete verbs:

- Deploy to Cloudflare
- Roll back to v2
- Open live preview
- Enable IPFS add-on

Do not use: unlock, unleash, elevate, seamless, supercharge, next-level, effortless.

## States

Every updated screen (Dashboard, Deploy, Project Detail) has:

- Loading: skeleton blocks matching the final layout
- Empty: one action, no decorative illustration grid
- Error: message + retry, 44px target
- Success: live preview link and version label

## Motion

Hover lifts 1px, press scales to 0.98, 200ms ease. Respect `prefers-reduced-motion`.
