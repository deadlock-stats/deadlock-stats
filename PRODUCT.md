# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Desktop app: Tauri 2 with a WebView2 frontend on Windows. Two windows: the main window (min. 900 × 600, default 1200 × 780) and a borderless, always-on-top overlay that is 440 px wide, sizes itself to its content and never takes focus from the game.

## Users

Deadlock players who want to know what they are up against and what to buy, without Overwolf. They use the app in two situations equally often:

- **A glance during a match**, on a second monitor or in the overlay: who is strong on the other team, what to build next, what counters them. A few seconds, no reading.
- **Reading between matches**, alt-tabbed in the queue, the hideout or after a match: comparing builds, checking a profile, looking at the meta, preparing the next game.

## Product Purpose

Deadlock Stats shows public Deadlock statistics where they help a decision: the players in the current match with rank and win rate, a build for the player's hero against this enemy team, the skill order, profiles with match history, and the hero meta. Success means a player makes a better buy or pick within seconds, and can paste the recommended build into the game.

## Positioning

- No Overwolf and no other overlay SDK.
- It stays out of the game process during a match: no memory reading then, and no injection, hooking or input simulation ever. After a match it reads that match's download key from Deadlock's memory, so details arrive sooner; one switch in Settings turns it off (Windows only). It reads the game's `console.log` and Steam's library files and calls `api.deadlock-api.com`. Its only file in the game folder is the in-game mod, installed on the player's click in the setup, on Live or in Settings, and removed in Settings. When a game update switches mods off in `gameinfo.gi`, it says so and puts the one addons line back on the player's click.
- The build is built for this enemy team, not a generic tier build, and it reaches the game through the game's own "paste build" button: pressed by the in-game mod (the build loader), or by the player. The build code is written locally; nothing is published.
- Match recording is optional and off by default. The picture comes from Windows, never from the game process, and recordings and clips are saved only on the user's computer, never uploaded.
- No accounts, no login, no backend, no telemetry.

## Operating Context

- The game is detected from `console.log` (requires the launch option `-condebug`): main menu, queue, match intro, in match, post match.
- The in-game mod is part of the app, not an extra: preselected in the setup, and Live asks for it when it is missing. New live features may build on it. Without it, profiles, heroes, items and the leaderboard still work, because game updates sometimes switch mods off.
- With the in-game mod the roster comes from the game's HUD while the match loads. Without it, it arrives from the live broadcast some time after the match starts; until then the Live page waits.
- The overlay only sits above the game in borderless windowed mode.
- In-game flow for builds: shop (B) → Browse builds → Create new build → paste → save. With the build loader: the shop's "Load Deadlock Stats build" button, or nothing at all, since it loads the build once per match on its own.
- Data comes from deadlock-api.com, a community API that is not from Valve. It has rate limits (6 live lookups per hour per IP without a key) and picks up matches with up to a day of delay.

## Capabilities and Constraints

- Pages: Live, Profile, Heroes, Items, Leaderboard, Recordings, Settings, plus the overlay window.
- Live: game phase, own hero, recommended build (Lane, Mid game, Late game, Counter, If ahead, Optional), matchup win rates, skill order, copy to clipboard, closest published build, both teams with rank, win rate and KDA on hero, main hero, games played with or against the user.
- Search field on every page (Ctrl+K): heroes, items, and players by Steam name, account ID, SteamID64 or profile link.
- Heroes: tier list by Wilson lower bound with rank and period filters, or the best picks against the enemies chosen. Each hero has its own page: recommended build, skill order, items per phase and against the team, player builds, matchups and partners, the user's own matches.
- Profile: own profile opens automatically; name, tags, grade and rank stay on top of every tab. Overview (matches, including local ones not yet on the API, form and teammates), Performance, Heroes, Deaths; per-match scoreboard, Steam link.
- Items: tier list against items of the same price, with the heroes that buy each item.
- Leaderboard: the best ranked players of the season, worldwide or by region and hero, with their stats; above it the user's own place among all ranked players. The profile head shows that place too. Unranked players get no estimate: it missed by up to 39 points when tested against players with a known rank.
- UI language is English. The user speaks German; that does not change the UI.
- Statistics carry sample sizes; small samples and known biases are stated, not hidden.

## Brand Commitments

- Name: **Deadlock Stats**.
- Visual standing preference (chosen 2026-12-18, replaces "category standard" from 2026-12-16): a dark esports stats dashboard with its own signature, **the Lamplit Ledger turned up**. The layout conventions of the category stay (Blitz.gg and the Deadlock Mod Manager are still the craft bar), but Deadlock Stats should be recognisable without its logo: a condensed 1920s display face (Big Shoulders) for headings and headline numbers, the double "ledger rule" under every heading that opens numbers, a brass-to-rust tier ramp, and the enemy ledger on the Live page. The signature may cost nothing at runtime: no blur, glow, decorative motion or large images.
- Self-explanatory over explained: structure, column headers and units carry the meaning; explanations sit behind a "How to read this" or "Details" disclosure instead of paragraphs.
- Performance is a hard constraint: Deadlock Stats has to run on the weakest PCs next to the game. Images load lazily and decode off the main thread, long lists skip off-screen rendering, motion is opacity or colour only.
- Must keep in any redesign: a lot of information on one screen with little scrolling; real game imagery (hero portraits, item icons on their shop-category colours, rank badges, ability icons); numbers visible without hovering (win rates, deltas, sample sizes); a calm overlay (compact, never steals focus, no animation).
- Fair-play stance is part of the identity: the app says plainly what it reads and what it does not touch.

## Evidence on Hand

- Game assets through the API: hero cards and icons, item images, rank badges, ability icons (`assets-bucket.deadlock-api.com`).
- Live statistics from deadlock-api.com; no testimonials, user counts, press or benchmarks exist, and none may be invented.

## Product Principles

1. A glance must be enough. The answer to "what do I buy, who is dangerous" is readable in under three seconds.
2. Numbers are honest. Every rate has its sample nearby; uncertainty is shown, not smoothed over.
3. The game comes first. Nothing in the app may cost frame time, focus or attention during a fight.
4. Say what is happening. Loading, waiting for the broadcast, rate limits and missing data are named in plain words with the next step.
5. Nothing leaves the machine that does not have to.

## Accessibility & Inclusion

- Win/loss and team colours never carry meaning alone; numbers, signs (+/−) and labels go with them.
- Full keyboard use with visible focus; reduced motion respected.
