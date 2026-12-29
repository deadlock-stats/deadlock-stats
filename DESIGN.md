---
name: Deadlock Stats
description: A dark Deadlock stats dashboard for Windows. You can read it at a glance during a match, and it is dense enough to study between matches.
colors:
  bg: "#0f0d0c"
  sidebar: "#0b0a09"
  panel: "#171412"
  panel-2: "#1f1b18"
  panel-3: "#282320"
  line: "#2c2723"
  line-strong: "#3d3630"
  line-hover: "#4d453d"
  text: "#f4ede2"
  muted: "#a39b90"
  faint: "#8b8278"
  gold: "#e8cf9a"
  gold-hover: "#f1dcad"
  gold-ink: "#1b150c"
  logo: "#e6d8b8"
  logo-ink: "#1c1a1d"
  gold-soft: "#e8cf9a1f"
  amber: "#e8993a"
  sapphire: "#5d8ff0"
  good: "#5ccb8b"
  good-ink: "#08160e"
  close: "#c42b1c"
  bad: "#ef6b61"
  warn: "#e8b24a"
  tier-a: "#cfae72"
  tier-b: "#a98e6a"
  tier-d: "#c07a52"
  slot-weapon: "#7a4a1c"
  slot-weapon-edge: "#b4712f"
  slot-vitality: "#3a5a22"
  slot-vitality-edge: "#5f8f37"
  slot-spirit: "#4b2f6b"
  slot-spirit-edge: "#7b55a8"
typography:
  display:
    fontFamily: "Big Shoulders, Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 750
    lineHeight: 1.05
    letterSpacing: "0.01em"
  headline:
    fontFamily: "Big Shoulders, Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 750
    lineHeight: 1.1
    letterSpacing: "0.01em"
  title:
    fontFamily: "Big Shoulders, Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    letterSpacing: "0.01em"
  figure:
    fontFamily: "Big Shoulders, Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "36px"
    fontWeight: 750
    lineHeight: 1
  stat:
    fontFamily: "Big Shoulders, Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "27px"
    fontWeight: 700
    lineHeight: 1.1
    fontFeature: "\"tnum\" 1"
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  control:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.45
  body-sm:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.06em"
  mono:
    fontFamily: "Cascadia Mono, Consolas, monospace"
    fontSize: "0.92em"
    fontWeight: 400
rounded:
  card: "12px"
  ctl: "8px"
  sm: "6px"
  chip: "5px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "10px"
  lg: "14px"
  xl: "16px"
  2xl: "24px"
  page-x: "28px"
components:
  button:
    backgroundColor: "{colors.panel-2}"
    textColor: "{colors.text}"
    typography: "{typography.control}"
    rounded: "{rounded.ctl}"
    padding: "0 14px"
    height: "34px"
  button-hover:
    backgroundColor: "{colors.panel-3}"
  button-primary:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.gold-ink}"
    typography: "{typography.control}"
    rounded: "{rounded.ctl}"
    padding: "0 14px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.gold-hover}"
  button-primary-done:
    backgroundColor: "{colors.good}"
    textColor: "{colors.good-ink}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
  button-ghost-hover:
    backgroundColor: "{colors.panel-3}"
    textColor: "{colors.text}"
  button-tiny:
    rounded: "{rounded.sm}"
    padding: "0 9px"
    height: "26px"
  button-lg:
    padding: "0 18px"
    height: "40px"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    width: "26px"
    height: "24px"
  input:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.ctl}"
    padding: "0 11px"
    height: "34px"
  hero-search:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.ctl}"
    padding: "0 11px 0 34px"
    height: "34px"
    width: "320px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.ctl}"
    padding: "9px 10px"
  nav-item-hover:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
  nav-item-active:
    backgroundColor: "{colors.panel-2}"
    textColor: "{colors.text}"
  card:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
    padding: "14px 16px 16px"
  card-head:
    typography: "{typography.title}"
    padding: "13px 0 9px"
  ledger-cell:
    backgroundColor: "transparent"
    typography: "{typography.figure}"
    rounded: "{rounded.ctl}"
    padding: "10px"
  badge:
    backgroundColor: "{colors.panel-3}"
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 8px"
    height: "20px"
  badge-live:
    backgroundColor: "#5ccb8b1f"
    textColor: "{colors.good}"
  tag:
    backgroundColor: "{colors.panel-3}"
    textColor: "{colors.muted}"
    rounded: "{rounded.chip}"
    padding: "0 7px"
    height: "20px"
  tag-accent:
    backgroundColor: "{colors.gold-soft}"
    textColor: "{colors.gold}"
  tag-danger:
    backgroundColor: "#ef6b611f"
    textColor: "{colors.bad}"
  note:
    backgroundColor: "{colors.panel-2}"
    textColor: "{colors.text}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.ctl}"
    padding: "10px 12px"
  note-warn:
    backgroundColor: "#e8b24a14"
  note-error:
    backgroundColor: "#ef6b6114"
  note-plain:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    padding: "0"
  table-header:
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    padding: "8px 10px"
  table-row-selected:
    backgroundColor: "{colors.gold-soft}"
  tier-row:
    backgroundColor: "{colors.bg}"
    rounded: "{rounded.ctl}"
    height: "70px"
  item-tile-weapon:
    backgroundColor: "{colors.slot-weapon}"
    rounded: "{rounded.sm}"
  item-tile-vitality:
    backgroundColor: "{colors.slot-vitality}"
    rounded: "{rounded.sm}"
  item-tile-spirit:
    backgroundColor: "{colors.slot-spirit}"
    rounded: "{rounded.sm}"
---

# Design System: Deadlock Stats

## Overview

**Creative North Star: "The Lamplit Ledger"**

Deadlock Stats is a dark esports stats dashboard with its own signature: the Lamplit Ledger turned up. It keeps the category's layout conventions and its craft bar (Blitz.gg, and the warm desktop shell of the Deadlock Mod Manager), but it should be recognisable without its logo. The ground is a warm near-black, not a cold blue-grey. Cream text and a single pale gold sit on it like lamplight on a ledger page. Four things carry the signature: a condensed 1920s display face (Big Shoulders) on headings and headline numbers, the double ledger rule under every heading that opens numbers, a brass-to-rust tier ramp, and the enemy ledger on the Live page. None of them costs anything at runtime: no blur, no glow, no decorative motion, no large images.

The density is real. A page is meant to fit about one screen; what is second in line sits behind a tab, not further down. Labels are one to three words, and a heading never explains itself. Hierarchy comes from the two type voices, tone steps, hairlines and ruled heads, not from whitespace or decoration. Explanations stay out of the way: structure, column headers and units carry the meaning, and the rest sits behind a "How to read this" or "Details" disclosure. Game imagery is the only illustration: hero portraits and cards, item tiles on their shop-slot colours, rank badges and ability icons, each shown as the game supplies it and loaded lazily.

The app has two windows that follow two motion rules. The main window moves only to confirm a change of state (160 ms on colour, border and shadow) and pulses briefly while it loads. The overlay window sits above a running game and never moves at all.

**Key Characteristics:**
- Warm near-black ground with three raised tones and two hairline strengths.
- One accent, pale gold. It marks the action, the selection, the focus and the player themself.
- Two voices: Big Shoulders (600 to 800) for headings and headline numbers, Segoe UI for everything else, with tabular numerals on every figure.
- A double ledger rule (3px double strong hairline) under every heading that opens a table or column of numbers.
- Every rate sits next to its sample size, win/loss colour always comes with a number, a sign or a word, and results too close to call stay uncoloured.
- Real game imagery is the only illustration.
- Cards at 12 px, controls at 8 px, chips at 5 to 6 px, each with a 1 px hairline.
- Motion is brief, opacity or colour only, in the main window. There is none in the overlay.

## Colors

The palette is a warm charcoal ledger lit by one pale gold. A small set of semantic colours comes from the game (team colours, item-slot colours) or from the data (win and loss, and a metal ramp for tiers).

### Primary
- **Lamplight Gold** (gold): The primary button fill, the active nav icon, focus outlines, the caret and `accent-color`, links, the "You" tag, your own name in rosters, the selected-row tint (as **Gold Wash**, gold-soft) and the selected tier entry's inset ring. It is also the top of the skill-order fill ramp and the S tier. On the primary button it carries **Ledger Ink** (gold-ink) text at 11.9:1.
- **Badge Cream** (logo) and **Badge Ink** (logo-ink): the Logo Mark, nothing else.
- **Bright Lamplight** (gold-hover): The hover fill of the primary button only.

### Secondary
- **Amber Hand** (amber) and **Sapphire Flame** (sapphire): The colours of the game's two teams. The app calls the teams "Your team" and "Enemy team", never by these names. They appear as the 10 px rounded swatch before a team heading and as the faint left-to-right wash across the team head (12% alpha, fading out by 70%).

### Tertiary
- **Win Green** (good): Win rates more than 1 point above 50%, positive deltas beyond half a point, the Win result, the live badge and live status dot, a done line of the setup, and the copied state of the primary button.
- **Loss Red** (bad): Win rates more than 1 point below 50%, negative deltas beyond half a point, the Loss result, error notes, the F tier, the enemy picker state, the Uninstall button, the counter column rule, and the danger state of the enemy ledger (win rate and "Strong on hero" tag).
- **Caution Amber** (warn): Warning notes only (8% fill, 27% border, full-strength icon).
- **Tier ramp**: S is Lamplight Gold, A **Polished Brass** (tier-a), B **Bronze** (tier-b), C Ash (faint), D **Rust** (tier-d), F Loss Red. Tier chips fill with their colour at 16% and print the letter in it; tier rows fill the label column at 14% over Panel.
- **Slot colours** (slot-weapon, slot-vitality, slot-spirit, each with an `-edge` border): Item tiles use their in-game shop category colours, a burnt orange, a moss green and a violet, with a lighter edge. These are game facts, not brand colours.

### Neutral
- **Ledger Black** (bg): The window ground, input fills, skill-grid empty cells, tier rows, the tab strip and the overlay ground.
- **Spine Black** (sidebar): The sidebar and the overlay title bar, one step below the ground.
- **Panel** (panel), **Panel Raised** (panel-2), **Panel High** (panel-3): The three raised tones. Panel is the card surface. Panel Raised is the default button, the active nav item, inset wells, row hover and skeleton bars. Panel High is the button hover, the badge, tag and selected tab fill, and the image placeholder.
- **Hairline** (line) and **Strong Hairline** (line-strong): Card and table borders, and control and tile borders. Strong Hairline doubled is the ledger rule. **Hover Hairline** (line-hover) is the border of a hovered control.
- **Cream** (text): All primary text, 16.7:1 on the ground.
- **Dust** (muted): Secondary text, labels, table headers and sample sizes, 6.7:1 on Panel and 5.7:1 on Panel High.
- **Ash** (faint): The quietest text that still reads: the data credit, empty tier rows, the C tier, plus the idle status dot and the search icon. 4.9:1 on Panel and 5.1:1 on the ground; it drops to 4.1:1 on Panel High, so it stays off that tone as text.

### Named Rules
**The Gold Means You Rule.** Pale gold marks the primary action, the current selection, keyboard focus and the player themself. The S tier and the skill-order fill ramp are its only data uses. It never colours a section, a heading or decoration.

**The Never Alone Rule.** Green and red never carry meaning by themselves. A win rate shows its percentage, a delta shows its + or − sign, a result says Win or Loss, and the enemy ledger's red win rate comes with a "Strong on hero" tag. Team and lane colours always sit next to their name.

**The Too Close To Call Rule.** A win rate within 1 point of 50% and a delta within half a point stay Cream. Where another number already carries the decision (build item rows, the enemy ledger, tier board stats, matchup lists, the "Expected" column in Matchups), the win rate is never coloured at all.

**The Team Colours Stay Home Rule.** Amber Hand and Sapphire Flame appear only in team heads, on the two sides of the souls lead chart and in the map replay (rings, trails, objectives, marks), where each team's players stand under its name and dot beside the map. They are never used for an accent, a tier or a state.

## Typography

**Display Font:** Big Shoulders (self-hosted, Latin subset, weights 600 to 800, SIL OFL), falling back to Segoe UI Variable Display and Segoe UI
**Body Font:** Segoe UI Variable Text (with Segoe UI, system-ui)
**Label/Mono Font:** Cascadia Mono (with Consolas), for inline code only

**Character:** Big Shoulders is a condensed 1920s poster face. It sets headings and the numbers a reader looks for first, the ledger's ruled entries. Segoe UI does everything else, so the app still reads as native to the Windows desktop shell. The font ships in the app (`src/assets/fonts/big-shoulders.woff2`, `font-display: swap`) and makes no network request.

### Hierarchy
- **Display** (Big Shoulders 750, 34px, 1.05, 0.01em): The name in the Live hero header and in a subject head.
- **Headline** (Big Shoulders 750, 32px, 1.1, 0.01em): Page titles and the setup title, with a muted 12.5px subtitle capped at 75ch. Dialog heads use 24px/750.
- **Title** (Big Shoulders 700, 20px, 0.01em): Card heads and team heads. The overlay's team heads use it at 15px.
- **Figure** (Big Shoulders 750, 36px, 1): The win rate in an enemy ledger column. The hero name under it is 21px/700.
- **Stat** (Big Shoulders 700, 27px, 1.1, tabular): The figures in a subject head and in the profile's form card. Roster stat values use 21px/700 at 1.15. Tier letters are 32px/800 in their tier colour.
- **Brand** (Big Shoulders 750, 23px, 0.02em): The "Deadlock Stats" word in the sidebar.
- **Body** (Segoe 400, 14px, 1.45): Default text and table cells. Item names are 600 at 13px; the build column heads are 600 at 14px.
- **Body small** (Segoe 400, 12.5px): Card intros (max 75ch), notes, disclosures, card asides, meta lines and compact rows.
- **Label** (Segoe 600, 11px, 0.06em, uppercase): Table headers (0.05em) and the names of item groups or rows ("Core", "Situational", "Lane", "Form").
- **Sample** (Segoe 400, 11px, muted, tabular): The compact count beside a rate (for example "12.3k"). It shows the full figure on hover.

### Named Rules
**The Number Carries Its Weight Rule.** Every figure uses tabular numerals, numeric table columns are right-aligned, and a rate never appears without its sample nearby. Numbers are readable without hovering. A tooltip only adds the exact count.

**The Two Voices Rule.** Big Shoulders sets headings and headline numbers only: page, card, team, dialog and setup heads, the hero and profile names, tile and roster stat values, ledger figures, tier letters and the brand word. It never sets labels, buttons, body text, notes or table cells. Everything else is Segoe UI, with emphasis from weight 600 to 700, never italics or gradient text. Monospace is for code only.

## Layout

The main window is a two-column grid: a 216px sidebar beside a fluid main column. The main column holds a 46px title bar (the 32px search field, up to 360px wide, on the left and the window controls on the right) above a scrolling `main` padded 8px at the top, 28px at the sides and 24px at the bottom, with 16px between blocks. A page about one hero or one player starts with its subject head, Settings with its page tabs. Elsewhere a page header (headline plus subtitle on the left, actions on the right, aligned to the bottom edge; the title shrinks to 280px before the actions wrap) sits 14px above the first card. The window's minimum size is 900 × 600 and its default is 1200 × 780.

Content composes from a few grids: a weighted two-up (1.35fr / 1fr), an even two-up, the list with a side column (fluid / 312px, 262px below 1100px), the five-column build grid (Lane, Mid game, Late game, Counter, Ahead and Optional) with 14px gaps, three phase columns, auto-filling item grids (minimum 230px), closest-build cards and the enemy ledger (auto-fit columns of at least 148px). The roster uses a seven-column player row (portrait, name, rank, win rate on hero, KDA, total, actions). Tables run full-bleed inside flush cards, with 16px edge padding on the first and last cells. Hero grids are 46px cells with 5px gaps under a 320px type-to-filter field.

Spacing is tight inside groups and wider between them: 2 to 6px inside an item row or between tiles, 8 to 10px between related controls, and 14 to 16px between cards and inside card padding. Breakpoints only reduce density. Below 1100px the match list drops souls and length, the roster drops its total column, the match overview stacks and Settings goes to one column. Below 1080px the build grid goes from five columns to three. Below 1000px the two-ups stack (Items keeps its list beside the detail) and the sidebar narrows to 196px. The match list on the profile shows only as many rows as the window has room for.

Long lists skip off-screen work: tier rows use `content-visibility: auto` (70px intrinsic size), and every game image loads with `loading="lazy"` and `decoding="async"`.

The overlay is a separate 440px-wide window, kept low: it covers as little of the game's height as possible. It sizes its height to its content (capped at 1000px), never scrolls and never takes focus. It has a 1px strong-hairline frame, a draggable spine-black title bar (4px vertical padding) and a 5 to 10px body with 5px gaps.

## Elevation & Depth

Depth is mostly tonal. Each surface is a step lighter than the one beneath it (ground, Panel, Panel Raised, Panel High), and each has a 1px hairline. On top of that sits one quiet ambient shadow, used only by top-level cards and the team dialog. Gradients are used only as faint washes that mark identity or fade art: gold behind your own row, amber or sapphire behind team heads, and a Panel-to-transparent gradient that fades the hero card into the Live hero header.

### Shadow Vocabulary
- **Ambient lift** (`box-shadow: 0 1px 2px #00000066, 0 10px 28px -18px #000000cc`): Cards, tiles and the dialog at rest. It is a contact edge plus a low, soft pool beneath.
- **Focus glow** (`box-shadow: 0 0 0 3px #e8cf9a26`): Inputs and selects on focus, together with a gold border.
- **Live halo** (`box-shadow: 0 0 0 3px #5ccb8b33`): The status dot while a match is live.
- **Unlock ring** (`box-shadow: inset 0 0 0 1px var(--gold)`): The skill cell where an ability is unlocked. The selected tier entry uses the same idea at 1.5px.

### Named Rules
**The Hairline First Rule.** Every surface has a 1px hairline. The shadow is a quiet lift for top-level cards, tiles and the dialog only. Inner groupings (enemy counters, closest builds, build categories) step up one tone, carry no shadow and keep their hairline.

**The Ledger Rule.** Every heading that opens numbers sits on a 3px double Strong Hairline (`--rule`): card heads (inset 16px from the card edge), team heads and build column heads. The counter column tints it red and the Ahead section gold at 45%. The tier label carries the same double line in its tier colour as its right edge. Nothing else is double-ruled.

## Shapes

Corners are softly rounded and get smaller as the element gets smaller: 12px for cards, tiles and the dialog, 8px for controls, nav items, notes, inset wells, ledger cells, tier rows and the hero picker, 6px for tiny buttons, item tiles, hero icons and tier chips, 5px for tags, results, skill cells and the form strip, and full pills for badges and death chips. Circles are kept for ability icons, status dots, lane dots and avatars. Borders are 1px solid hairlines. The exceptions are the double ledger rule, the dashed outline of an empty picker slot, the 2px coloured ring that marks a picked hero (gold for your hero, red for an enemy, green for an ally). Hero portraits keep the game's 0.78 aspect ratio, and item images fill 72% of their tile (100% for shop art, framed by a 1.5px slot edge). The disclosure marker is a CSS triangle that turns 90° when open.

## Components

### Buttons
Buttons feel solid and quiet: medium height, bold labels and an icon on the left.
- **Shape:** gently rounded (8px). The tiny size uses 6px.
- **Default:** Panel Raised fill, strong-hairline border, Cream 600 label at 14px, 34px tall, 14px side padding, 7px icon gap.
- **Primary:** Lamplight Gold fill and border with Ledger Ink text. Only one per view: "Copy build".
- **Hover / Focus:** The default button lifts to Panel High with a hover-hairline border. The primary button brightens to Bright Lamplight. Press nudges the button down 1px. Focus is a 2px gold outline offset by 2px. Disabled is 45% opacity with no press.
- **Ghost:** Transparent and Dust-coloured, filling to Panel High on hover. Used for card-aside actions, Steam and Profile.
- **Sizes:** tiny (26px, 9px padding, 12.5px at weight 500) and large (40px, 18px padding, 14px).
- **Icon button:** 26 × 24, transparent, Dust. Turns gold when its toggle is on (the pin of a kept recording).

### Copy Build (signature)
The primary button, at least 150px wide. When pressed, it confirms in place without moving. The copy icon becomes a check, the label becomes "Copied", and the fill turns Win Green with dark green ink for 3 seconds. On failure the icon becomes an alert and the label reads "Copy failed", with the reason beside it. In the overlay it is an icon button in the title bar.

### Use In Game
Only without the in-game mod: one closed "How to use it in game" disclosure below the build. The way to install the mod stands above, in a warning note with one primary button.

### Enemy Ledger (signature)
The first card on Live during a match: "Enemies"; the order is explained in its tooltip. One ruled column per enemy, divided by vertical hairlines, sorted by the lower Wilson bound of their win rate on the hero they play (a player with no games on it counts as 45%). Each column, 10px padded on an 8px radius, reads top to bottom: the hero portrait (64px) beside the Figure win rate and "N games on hero", then the hero name in 21px display, the player name in Dust, the rank badge with its label, and tags. "Strong on hero" (red tag, at least 30 games and a lower bound of 50% or more) also turns the win rate Loss Red; "New on hero" (fewer than 10 games), "main" with the hero icon and "N× vs you" are plain tags. A column with a profile is a button that fills to Panel Raised on hover and shows an inset gold focus outline. The tab "Both teams" beside it shows the full rows of all players.

### Chips
- **Badge:** a 20px pill, Panel High, Dust, 11px at 600. The live variant is green-tinted with a 6px dot in its own colour. Badges carry phase, mode and party size, and the Live count in the nav.
- **Tag:** 20px tall with a 5px radius, Panel High, Dust, 11px at 500. The accent tag uses Gold Wash and gold text ("You", "% match"). The ok, missing and danger tags are green or red tinted.
- **Result:** 22px tall with a 5px radius. Win and Loss use green or red tints, and the open state is Panel High.
- **Match row bar:** In a match list the result is a 3px rounded bar at the start of the row: Win Green and 20px tall, Loss Red and 10px tall, so it never depends on the colour alone. A match without a result has a Dust bar.
- **Match grade:** The letter in its tier colour, body font at weight 650, without a box, right after the hero.
- **Tier:** a 26 × 24 chip with a 6px radius, its letter (12.5px/700) in the tier colour over a 16% fill of it.

### Tier Board
Rows S to F on Ledger Black with an 8px radius, at least 70px tall and 3px apart. A 56px label column on the left holds the 32px/800 display letter and an 11px Dust hint, over a 14% tint of the tier colour with a double tier-coloured right edge. Entries are hero icons or item tiles with an 11px tabular stat beneath (win rate uncoloured). Hover fills to Panel Raised, the selected entry is Panel High with a 1.5px inset gold ring, and entries with few games drop to 55% opacity. An empty row says so in Ash.

### Cards / Containers
- **Corner Style:** 12px.
- **Background:** Panel, with Hairline border.
- **Shadow Strategy:** Ambient lift (see Elevation & Depth).
- **Head:** inset 16px from each side, 13px top and 9px bottom padding, on the ledger rule. A 20px Title heading and a Dust aside at 12.5px.
- **Body:** 14px 16px 16px. Flush bodies (8px 0 6px) hold full-bleed tables and lists.
- **Inset well:** Panel Raised with an 8px radius. It has a hairline border when it groups content (closest build, whose best match gets a gold-tinted border) and no border for a simple row (enemy counter).
- **Live without a match:** no card. The Logo Mark as an outline with its eye closed (112px, Ash), a 32px display title, one Dust line and one button, centred.
- **Live hero header:** a Panel card, 14px 18px padding, with the 80px portrait, phase and mode badges, the Display hero name and a Dust meta line. The game's hero card fills the right 300px at 45% opacity (positioned 50% 22%), faded in by a Panel-to-transparent gradient over 70% of that width.

### Disclosure ("How to read this")
Explanations live in `<details class="why">` instead of paragraphs: "How to read this", "What it does", "What it changes", "By hand". The summary is Dust 600 at 12.5px with a 5px CSS triangle that turns when open, Cream on hover and a gold focus outline. Content is 12.5px Dust, max 75ch, 6px below.

### Inputs / Fields
- **Style:** Ledger Black fill, strong-hairline border, 8px radius, 34px tall, 11px side padding, Dust placeholder. Search fields put a 15 to 16px Ash icon 11px from the left.
- **Hero search:** the same search field at up to 320px, above every hero grid. Typing narrows the grid, Enter picks the first match, Escape clears it.
- **Hover / Focus:** The border goes to Hover Hairline on hover. On focus the native outline is replaced by a gold border plus the focus glow.
- **Field label:** Dust 12.5px text sits inline before the select ("Period", "Rank from", "to").

### Navigation
- **Performance radar:** Six corners on hairline rings. The player is a Lamplight Gold outline with a 20% fill and 7px dots, the matches before are a dashed Cream outline without fill, the middle of the rank a Dust ring. Every corner carries its name and its score in Big Shoulders, and the table beside it holds the same numbers. A change that may be luck stays Dust, with the reason in its tooltip.
- **Wins and losses:** The same radar with a Win Green outline for wins and a dashed Loss Red one for losses, both filled lightly, and both scores at every corner.
- **Death map:** The minimap with a half-transparent Loss Red dot per death, so clusters read darker. Only the death under the pointer is Lamplight Gold, with a small tooltip.
- **Recording moments:** One track each on the timeline, in one colour: Lamplight Gold for your own marks, Win Green for kills, Loss Red for deaths, Cream (square dot, hollow when lost) for objectives, Muted for fights. The track's name on the left switches it on and off, so colour is never alone.
- **Score line:** One number as a 12px dot on a 6px track from weak to strong, with a Dust tick at the middle of the rank and the score in Big Shoulders at the end. Win Green from 70, Loss Red up to 30, Cream between. Strengths stand left, weaknesses right, under the words "Good at" and "Work on".
- **Gap bar:** A 10px bar per number on the way to the next rank. Lamplight Gold is the player, Loss Red what is missing, or too much where less is better. The whole bar is the larger of the two values; both stand above it as "you / usual".
- **Score cell:** The same score in a table, always with its word: Strong, Average or Weak.
- **Souls curve:** The player is a Lamplight Gold line with dots, the rank a dashed Dust line. The difference stands below each minute in Win Green or Loss Red with its sign.
- **Player grade:** One letter in 36px Big Shoulders in the tier colour, with "vs" and the rank below it in Dust. It stands left of the rank in the subject head and opens Performance. In every grade the letter sits in the centre and its + or − hangs to the right, so letters line up in a column.
- **Player tags:** The Tag component. Win Green marks a strength, Loss Red a weakness, plain a play style. Among enemies red marks a threat, so their strengths turn red and their weaknesses stay plain. "Duo", "Trio" or "4 stack" comes first and carries the hero pictures of the others; the overlay has no room for tags, so a thin Dust bracket joins the rows of a party and the team head names it. A seat without a player yet is a full row with an empty picture and "Loading …".
- **Sidebar:** Spine Black with a hairline right edge. At the top is the Logo Mark (a round badge in Badge Cream and Badge Ink: a ring split in three around a watching eye whose iris holds a bar chart; below 26px a plain coin without the ring) and "Deadlock Stats" in the 23px Brand voice. Below it is a vertical list of 18px stroke icons with 500 labels, one per main page and nothing folded below it. Game status and one row with the version, the project icons and "Team & contributors" sit at the foot.
- **States:** Dust at rest. Hover fills to Panel with Cream text. The current page is Panel Raised with Cream text and a gold icon. Focus is a 2px gold outline with no offset.
- **Status:** an 8px dot that is Ash when idle, gold while the game runs and green with the live halo during a match.
- **Subject head:** the card on top of a hero's or a player's page, the same on every tab: a 60px picture, the name in 34px Big Shoulders, tags or the way back beside it, and up to three marks on the right, each behind a hairline. The marks answer "how good" at a glance; the player's own figure is gold. The page tabs are its last row.
- **Page tabs:** 600 Dust labels 22px apart, the selected one Cream over a 2px gold line. One control for the whole page (filters or game mode) sits at the right end as a quiet button. A page has one row of them.
- **Search field:** heroes, items and players in one list under their group label, opened with Ctrl+K and driven by the arrow keys and Enter.
- **Tabs inside a page:** a Ledger Black strip with a hairline and 8px radius; tabs are 12.5px/600 Dust, the selected one Panel High with Cream text.

### Icons
The icons are one authored set on a 24-unit grid, drawn as 1.8 stroke with round caps and joins in `currentColor`. They are 18px in the nav, 16px in buttons, 13 to 15px in tiny buttons, notes and search fields, and 14px in the overlay bar. There are no icon fonts and no emoji. The Discord and GitHub logos are the exception: filled, 13px, Dust like their labels, without a box around them.

### Tables and Rows
Headers are labels (11px, 600, uppercase, Dust, no wrap) above a hairline. Cells are 7px 10px with hairline separators. Clickable rows fill to Panel Raised on hover, and the selected row takes Gold Wash. Build items are a 32 to 36px item tile beside a 13px/600 name and an 11px stats line (win rate or delta, then sample, then buy time or "vs" hero icons). They fill to Panel Raised on hover. Your own player or scoreboard row carries an 8% gold wash, fading by 60%, and your name in gold. Match scoreboard rows start with the place among all 12 players and its grade, the first three in Cream. They show the player's six most expensive final items at 22px, below 1160px under the name.

### Feedback
- **Note:** an inline row with a 15px leading icon on Panel Raised with a strong hairline, 10px 12px padding and 12.5px text. The info icon is gold. Warn and error variants tint the fill and border and colour the icon. The plain variant, for notices inside a card, drops the box: no fill, no border, no padding, Dust text. Errors use `role="alert"`, and roster waits use `role="status"` with a "Load now" tiny button.
- **Skeleton:** stacked Panel Raised bars with a 6px radius and staggered widths, with `aria-busy`. The group pulses its opacity to 45% (0.9s ease-in-out, six alternating runs, about five seconds) and then holds still. It runs only in the main window and only when the user has not asked for reduced motion.
- **Empty:** Dust paragraph text that says what is missing and how to change it.

**The Few Games Rule.** A single player's win rate over fewer than 10 games is grey, never red or green.

### Overlay
The compact twin of the Live page: the teams stand side by side, team heads become 15px display titles over a single hairline with no wash or card, and every player gets one 25px line (22px hero, 20px rank, name, games on the hero, win rate; the rest is in the tooltip). The build becomes two columns of 22px item tiles behind 42px labels: the phases on the left, counters, spare souls and skills on the right. The title bar carries the own souls and, larger, the signed difference to the rank in Win Green or Loss Red, so it stays when the overlay is folded.

**The Still Overlay Rule.** Nothing in the overlay animates or scrolls. Transitions and animations are forced off for every descendant. It must never cost the game a frame or the player's attention.

## Do's and Don'ts

### Do:
- **Do** put a Sample (11px Dust, compact count, full figure on hover) next to every win rate and delta.
- **Do** use tabular numerals for every figure and right-align numeric table columns.
- **Do** set headings and headline numbers in Big Shoulders (600 to 800) and everything else in Segoe UI.
- **Do** put the ledger rule (3px double Strong Hairline) under every heading that opens numbers.
- **Do** leave a win rate within 1 point of 50% and a delta within half a point uncoloured, and pass `tone={false}` where another number carries the decision.
- **Do** colour tiers from the metal ramp: gold, Polished Brass, Bronze, Ash, Rust, Loss Red.
- **Do** show game imagery as the game supplies it: portraits at 0.78 aspect, item tiles on their slot colours with a lighter edge, rank badges, and ability icons in circles, loaded with `loading="lazy"` and `decoding="async"`.
- **Do** build surfaces from tone steps plus a 1px hairline: cards at 12px with the ambient lift, controls at 8px, chips at 5 to 6px.
- **Do** put explanations behind a "How to read this" or "Details" disclosure and let column heads and units carry the meaning.
- **Do** confirm an action in place: swap the icon, change the label, and for the primary copy turn Win Green for 3 seconds.
- **Do** name loading, waiting, rate limits and errors in plain words with the next step, using Note, ErrorNote or a Skeleton.
- **Do** keep main-window motion to 160ms on background, border, colour and shadow with `cubic-bezier(0.22, 1, 0.36, 1)`, and only under `prefers-reduced-motion: no-preference`.
- **Do** theme the browser surfaces from the palette: gold focus outline, gold caret and accent colour, gold-tinted selection, and strong-hairline scrollbar thumb.

### Don't:
- **Don't** animate, transition or scroll anything in the overlay window.
- **Don't** let green, red, amber or sapphire carry meaning without a number, a sign or a word.
- **Don't** use Amber Hand or Sapphire Flame anywhere but team heads, the souls lead chart and the map replay, and never for tiers.
- **Don't** use gold as decoration or as a section colour. It means action, selection, focus or "you".
- **Don't** set labels, buttons, body text, notes or table cells in Big Shoulders, and don't add a third face. Cascadia Mono is for inline code only.
- **Don't** place an uppercase label above a heading as a kicker. Labels name a group of items or a row, never a heading.
- **Don't** put a shadowed card inside a card, or a boxed Note inside a card. Inner groupings step up one tone with no shadow, and notices inside a card are plain.
- **Don't** hide numbers behind hover. A tooltip may only add the exact count or a name.
- **Don't** spend runtime on the signature: no blur, glow, masks, decorative motion or full-width background images. Loading motion is opacity only and stops on its own.
- **Don't** set Ash text on Panel High; it falls to 4.1:1 there.
