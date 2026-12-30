# Instructions for AI Agents

Guidance for AI coding agents (Claude Code, Cursor, Codex, Copilot) working on this repository. `CLAUDE.md` imports this file.

## Before You Begin

This file holds everything every task needs, the Hard Rules included. Everything else is read only when the task touches its subject.

1. Find the affected code with Grep or Glob, then read the files the change needs, and in large files only the part around the symbol you change. Do not read whole directories or the whole repository.
2. Read a document only when the task is about its subject, and then only the section you need:

   | Read | When the task |
   | --- | --- |
   | [PRODUCT.md](PRODUCT.md) | decides scope, a user flow or user-facing text |
   | [DESIGN.md](DESIGN.md) | changes how something looks: layout, colors, type, a new UI pattern |
   | [ARCHITECTURE.md](ARCHITECTURE.md) (German) | crosses modules, adds an endpoint or event, changes a data flow, or touches the build-import route |
   | [CONTRIBUTING.md](CONTRIBUTING.md) | is about building, releasing, bug reports, or what the app reads, writes and contacts |
   | [CODING.md](.claude/context/CODING.md) | writes TypeScript or Rust beyond a few lines |
   | [DATA.md](.claude/context/DATA.md) | adds or changes an API request or schema |
   | [TESTING.md](.claude/context/TESTING.md) | adds or changes tests |
   | [TAURI.md](.claude/context/TAURI.md) | changes commands, windows, capabilities or the CSP |

3. `package.json` scripts and `src-tauri/Cargo.toml` are authoritative for commands and dependencies.
4. Keep tool output small: search for the lines you need instead of printing files, logs or full test runs. Report failing tests, not passing ones. To check the UI, read the page text and take a screenshot only for layout.
5. For a broad search across many files, use a read-only Explore subagent and ask for paths, symbols and findings, not file contents. Do not use subagents for small changes.
6. One task per session. When the user starts unrelated work, suggest a fresh session.

When the conversation is compacted, keep: the task and its requirements, decisions and constraints, changed files and their purpose, API and data contracts in play, test results, and what is left. Drop search results, file contents already understood, abandoned approaches and passing test output.

## Project Context

Deadlock Stats is a Deadlock companion app without Overwolf: live roster with rank and win rate, a build against the current enemy team that pastes into the game, skill order, profiles, hero meta. Tauri 2 desktop app, single package (no monorepo), Windows first.

Key directories:

- `src/` — React frontend. `pages/` one file per page (Live, Profile, Heroes, Hero, Items, Leaderboard, Recordings, Settings, Overlay, RosterView), `components/` shared UI, `lib/` data hooks, schemas and pure logic.
- `src-tauri/src/` — Rust backend. `api.rs` HTTP client with cache and rate limiting, `log/` console.log watcher, parser and game state, `roster.rs` live roster from the broadcast, `matches.rs` local matches and match reporting, `steam.rs` game folder detection, `settings.rs`, `buildmod.rs` the in-game build loader mod (packed from `src-tauri/buildmod/`), `gameinfo.rs` the addons line in gameinfo.gi, `logfile.rs` the app's own log file with times, `matchcache.rs` finished matches' metadata on disk, `clipboard.rs`, `recording/` match recording, clips and automatic deletion, `autoload.rs` copying the live build and putting the player's clipboard back, `lib.rs` commands, events and windows.
- `src-tauri/tests/` — fixture tests against a recorded `console.log`.
- `tests/` — Node tests for the pure logic in `src/lib/` and for the website demo.
- `src/lib/team.ts` and `src/data/contributors.json` — the team and contributors in the sidebar's credit dialog. New team members go into `CORE_TEAM`; `pnpm contributors` rewrites the JSON through the GitHub CLI. The app calls GitHub only for its updates and, when the team dialog opens, for the team's public profiles.

## Hard Rules

These hold for every change. When one fights the task, stop and ask the user before breaking it.

- No Overwolf, and no other overlay SDK.
- Never touch the game process: no injection, hooking, input simulation or memory reading, with the one exception below. This is final, also as a fallback: an own event feed like Overwolf's would need memory reading during a match. Allowed: reading `console.log`, reading Steam files, HTTP to `api.deadlock-api.com`.
- The one exception for memory reading (decided by the user on 2026-12-27): `salts.rs` reads the download key of the player's own finished match, so deadlock-api.com gets its details sooner. Read only, never during a match (a match that begins ends the reading), nothing but that key. Only match ID, server number and key are sent, only to `api.deadlock-api.com`. "Fast match details" in Settings turns it off; it is on by default. Reading anything else needs the user's yes.
- Recording matches is allowed only as an optional feature (decided by the user on 2026-12-22): off until the user turns it on, only while Deadlock is in the foreground, the picture taken from Windows and never from the game process. Recordings, clips and markers are saved only on the user's computer and never uploaded. How it works: [docs/recording.md](docs/recording.md).
- Write into the game folder only through the build loader (`src-tauri/src/buildmod.rs`): one VPK in `game/citadel/addons`, installed by the user's click in the setup, on Live or in Settings, and removed in Settings. In the setup it is preselected and not called optional (decided by the user on 2026-12-29). The one exception: when a game update took `Game citadel/addons` out of `game/citadel/gameinfo.gi`, `gameinfo.rs` puts that single line back inside `SearchPaths` on the user's click, after a backup (decided by the user on 2026-12-19). Nothing else in game or Steam files. Builds reach the game through the clipboard and the game's own paste button, pressed by the player or by the build loader (see "Build ins Spiel bringen" in ARCHITECTURE.md).
- The one Windows setting the app may change: `mpo.rs` sets or removes `OverlayTestMode` under `HKLM\SOFTWARE\Microsoft\Windows\Dwm`, only on the user's click in Settings and through Windows' own permission question (decided by the user on 2026-12-24).
- No accounts, no login, no backend, no telemetry, no analytics, no crash upload. Nothing about the user leaves the machine except requests to deadlock-api.com, and, when "Fast match details" is on, the IDs of finished matches with their server number and download key. The update check only downloads `latest.json` from the GitHub releases of deadlock-stats/deadlock-stats.
- No API keys, tokens or secrets in code. The user's optional deadlock-api.com key comes from the `DEADLOCK_API_KEY` environment variable or a key saved earlier; the field in Settings is removed for now (decided by the user on 2026-12-25). `apikey.rs` keeps it in its own file on this PC; it is never logged, never handed to the UI and sent only to `api.deadlock-api.com`.
- Every API request goes through the Rust client in `api.rs`: cached, rate limited, `Retry-After` respected. Read [data and API rules](.claude/context/DATA.md) before adding or changing a request.
- Code ported from [deadlock-mod-manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager) keeps an origin note in its file header. The project is GPL-3.0.
- Never add Claude attribution: no `Co-Authored-By: Claude`, no "Generated with Claude Code", in commits, PRs, issues, comments or code.

## Rules for AI Agents

### DO

- Follow existing patterns. A new page looks like the other pages, a new request like the other `apiGet` calls, a new command like the other `#[tauri::command]` functions.
- Validate every API response with a zod schema in `src/lib/api.ts` (objects use `.loose()`); trust typed internal data after that. Follow [coding conventions](.claude/context/CODING.md).
- Respect TypeScript strict mode with `noUncheckedIndexedAccess`. No `any`. Avoid `as` casts; narrow with type guards or filter with a typed predicate instead.
- Keep pure logic (build selection, ability order, build code) in `src/lib/` modules without React, so Node tests can import them.
- Use TanStack Query for remote data and for async actions; derive values during render instead of syncing them with `useEffect`.
- Keep every screen easy to take in. One view answers one question; more goes into tabs or sub-pages instead of further down the page. Show it with a number, a colour or a picture first, and use as few words as possible: labels of one to three words, no intro sentences, explanations in a tooltip or a closed "How to read this". Before finishing a screen, take out every word and element it works without.
- Write UI text in English, in the [product voice](PRODUCT.md#product-principles): short, concrete, game names, honest numbers. Run [review-copy](.claude/skills/review-copy/SKILL.md) and then [isitsimple](.claude/skills/isitsimple/SKILL.md) before finishing a change that adds or changes user-facing text.
- Show sample sizes next to rates, and say when data is loading, missing, rate limited or delayed.
- Keep the overlay cheap: no animation, no polling of its own, no focus. It reuses the main window's data through events.
- Log in the backend with `log_line` (`[area] what -> result (ms)`); the frontend does not log. See [logging-best-practices](.claude/skills/logging-best-practices/SKILL.md).
- Use Rust edition 2024. Verify Rust changes with `pnpm test:rust` and `pnpm check:rust`.
- Build Rust into `src-tauri/target`; each further target folder takes several GB. When a build needs its own (`--target-dir`, `CARGO_TARGET_DIR`), put it in your scratchpad and delete that folder before you finish.
- Write tests that catch a regression nothing else does; follow [testing](.claude/context/TESTING.md).
- Commit on the current branch with `type(scope): description`, see [git-conventions](.claude/skills/git-conventions/SKILL.md). Commit and push only when the user says so.

### DON'T

- Add a dependency without asking. The stack is Tauri 2, React, TypeScript, Vite, TanStack Query, zod, pnpm; in Rust serde, serde_json, regex, reqwest, tokio, plus Tauri plugins for fs, http, window, updater and process. Anything else needs the user's yes.
- Write or delete outside this repository without asking.
- Add an endpoint that is Patreon-only, needs a login, or would exceed its rate limit at the app's polling rate. `/v1/sql` is off limits.
- Spend scarce budgets as a side effect: the live broadcast (6 per hour without a key), `force_refetch` (1 per hour) and the Steam fallback of match metadata (`disable_steam=true` when opening a match).
- Stop processes by name. Stop only processes you started, by the PID captured at spawn: the user often runs their own app instance and the game on the same machine.
- Introduce a new pattern (state library, CSS framework, router, i18n library) without discussing it first.
- Create documentation or wrap-up markdown files nobody asked for.

Keep replies concise and plain. The user writes in German; answer in German unless they switch. Code, comments, commit messages and UI stay English.

### Code Quality Checklist

Before handing work back:

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test:web` and `pnpm test:rust` pass
- [ ] UI changes were looked at in the running app at 1200 × 780 and at the 900 × 600 minimum, and the overlay at 440 px wide
- [ ] Added comments, guards and tests pass a [deslop](.claude/skills/deslop/SKILL.md) check
- [ ] No new request bypasses the cache, and no secret or personal data is in the diff
- [ ] ARCHITECTURE.md is updated when an endpoint, module or data flow changed

When a task reveals a missing convention, suggest an update to this file or to `.claude/context/`.

## Tech Stack Quick Reference

| Layer | Technology |
| --- | --- |
| Desktop framework | Tauri 2 (WebView2 on Windows) |
| Frontend | React 19 + TypeScript (strict) + Vite 8 |
| Styling | Plain CSS with custom properties, one file: `src/styles.css` |
| Remote data | TanStack Query 5 over Tauri commands; zod 4 schemas |
| Backend | Rust 2024: tokio, reqwest, serde, regex |
| Data source | api.deadlock-api.com (community API, not Valve) |
| Package manager | pnpm |
| Tests | `cargo test`; Node's built-in test runner for `src/lib` modules |

## Commands

Run from the repository root.

- `pnpm app:dev` — app in development mode (Vite on port 1430, then the Tauri window).
- `pnpm typecheck` — TypeScript, no emit.
- `pnpm test:web` — Node tests (`tests/*.test.mjs`). Node 24 runs `.ts` imports directly; import with a relative path and the `.ts` extension.
- `pnpm test:rust` — unit tests plus the `console.log` fixture test.
- `pnpm check:rust` — `cargo check`.
- `pnpm build` — typecheck and frontend build. `pnpm app:build` — NSIS installer.
- `cargo run --manifest-path src-tauri/Cargo.toml --example roster_spike -- auto` — roster against a real live match. Costs one of the 6 live lookups per hour; ask first.

## Architecture

Read [Tauri conventions](.claude/context/TAURI.md) before changing commands, windows, capabilities or the CSP.

- **Rust owns the outside world.** The log watcher, Steam detection, settings, the HTTP client and the roster service live in `src-tauri/src/`. Commands are registered in `generate_handler!` in `lib.rs`. The frontend never calls the network itself: `apiGet(path, schema)` in `src/lib/api.ts` goes through the `api_get` command.
- **Events, not polling.** The backend pushes what changes, such as `game-state`, `live-roster`, `live-board` and `local-matches`; `src/lib/live.ts` subscribes and seeds from the matching `get_*` command. Both windows listen to the same events.
- **Game state comes from `console.log`.** Patterns in `log/patterns.rs`, parsing in `log/parser.rs`, the state machine in `log/state.rs`. A new pattern needs a fixture line and a test.
- **Builds are computed in the frontend** from analytics endpoints (`src/lib/builds.ts`, `abilityOrder.ts`) and encoded to the game's paste format in `buildCode.ts` (protobuf, zstd stored frame, base64). Changing the encoder needs a golden test checked with protoc.
- **Settings** are a small JSON file in the app config dir (`settings.rs`).
- For a change that crosses layers, trace the command, the event, the schema and the UI together, and check both windows.
- **Hit every surface.** A change to the build, the roster or the game state shows up on Live, the hero page and the overlay; check each one.

## Agent Workflows

- Before finishing a change to a feature, flow, setting or screen that users notice, run [dan](.claude/skills/dan/SKILL.md).
- For UI design, redesign, critique or polish, use [impeccable](.claude/skills/impeccable/SKILL.md) with PRODUCT.md and DESIGN.md.
- For React performance (re-renders, bundle size, data fetching), use [react-best-practices](.claude/skills/react-best-practices/SKILL.md). Its Next.js, server and RSC rules do not apply here, and libraries it suggests (SWR, better-all, lru-cache) still need the user's yes.
- For API drift ("Unexpected response from …", a dead endpoint), use [api-endpoints](.claude/skills/api-endpoints/SKILL.md).
- For security questions on commands, file access or rendering of player names, use [security-review](.claude/skills/security-review/SKILL.md).
- For commits use [commit](.claude/skills/commit/SKILL.md); for history clean-up [recomposing-commits](.claude/skills/recomposing-commits/SKILL.md) or [rebase](.claude/skills/rebase/SKILL.md).
- On request, use [simplify](.claude/skills/simplify/SKILL.md) for a scoped clean-up, [handoff](.claude/skills/handoff/SKILL.md) to continue elsewhere, and [writing-for-agents](.claude/skills/writing-for-agents/SKILL.md) when editing this file, the context docs or a skill.
- Testing the app in place: the user often has their own instance open, and a second instance collides over WebView2. Ask before starting `pnpm app:dev`, or run the frontend alone with `pnpm dev` where Tauri calls are not needed.
- [README.md](README.md) is for players: what the app does, privacy, install, first start, FAQ. It names no comparable apps and no former name. Technical detail goes into CONTRIBUTING.md.
- Keep each rule in one place: shared rules here, detail in `.claude/context/`, procedures in `.claude/skills/`. When a decision changes, rewrite the old text instead of adding the new rule beside it.
