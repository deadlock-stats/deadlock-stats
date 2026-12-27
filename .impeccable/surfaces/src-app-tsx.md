---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/styles.css","src/pages/Overlay.tsx"]
---

## Scope

Whole app: main window (Live, Profile, Heroes, Items, Leaderboard, Recordings, Settings) and the overlay window. Mode: Operate. Users glance during a match and read between matches (PRODUCT.md).

## Direction contract

THESIS: Deadlock Stats is the category standard, a dark esports stats dashboard at Blitz.gg's finish inside the Deadlock Mod Manager's warm desktop shell. It refuses nothing of the category's arrangement; it wins on density, numbers that carry their sample, and finish.

OWN-WORLD: Warm near-black ground #0f0d0c, sidebar #0b0a09, raised panels #171412 and #1f1b18, hairlines #2c2723; cream text #f4ede2, muted #a39b90; pale gold #e8cf9a for primary actions, selection and focus; Amber Hand #e8993a and Sapphire Flame #5d8ff0 for teams; win #5ccb8b, loss #ef6b61. 12 px card radius, 8 px controls, soft offset shadows. Segoe UI, tabular numerals. Real hero portraits, item tiles on their shop colours, rank badges.

STORY: The player sees phase and hero at once, reads the build and the dangerous enemies in three seconds, copies the build and pastes it in game. Between matches they compare builds, open profiles and scan the tier list.

FIRST VIEWPORT: Live at 1200 × 780. Left sidebar 220 px: logo mark and Deadlock Stats, icon nav with a live match badge, game status at the bottom. Main: hero header card with portrait, hero name, mode and phase chips, primary "Copy build for Deadlock" and secondary "Open overlay" at the right. Below it the build card: matchup strip, then five columns Lane, Mid game, Late game, Counter, Optional, each item a row with tile, name, win rate and sample. Then skill order beside "Use it in game", then both teams as full-width tables.

FORM: canon (the category standard), chosen by the user on the decision page; quality bar Blitz.gg and Deadlock Mod Manager. seed:5d52552944a98333. Signature interaction: the copy button confirms in place with a check and "Copied, paste it in the build editor". Motion grammar: 160 ms ease-out on state changes, skeleton shimmer while loading in the main window only; the overlay never animates.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
