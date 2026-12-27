# Data and API rules

Deadlock Stats depends entirely on [deadlock-api.com](https://api.deadlock-api.com/openapi.json), a community API that is not from Valve and changes without notice. The endpoint table with limits and cache times is in ARCHITECTURE.md ("Genutzte Endpunkte").

## Requests

- Every request goes through `api_get` → `ApiClient` in `src-tauri/src/api.rs`. It caches by path with a TTL from `ttl_for`, runs at most a few uncached requests at a time, and on 503/504 blocks that request until `Retry-After` has passed, on 429 the whole endpoint. The frontend does not repeat such a request at once; `refetchInterval: retryLater` (`src/lib/retry.ts`) asks again when the wait is over.
- A new path needs a TTL that fits how fast its data changes (assets a day, analytics an hour, match history minutes, active matches seconds) and a row in the ARCHITECTURE.md table.
- Query keys and paths contain every parameter, so the cache and TanStack Query agree.
- Prefer bulk endpoints (`account_ids=1,2,3`, `match_ids=…`) over one request per player.

## Budgets

Some calls are scarce for everyone on the user's IP:

| Call | Limit | Rule |
| --- | --- | --- |
| Live broadcast (`/v1/matches/demo/live/query` …) | 6 per hour without a key | Only the roster service calls it, once per match, with backoff |
| `match-history?force_refetch=true` | 1 per hour | Only behind the profile's "Refresh" button (`refresh_profile` in `lib.rs`), which falls back to a plain reload inside the hour |
| `players/steam?refresh=true` | 3 per minute, 15 per hour | Same button, at most every 5 minutes |
| Match metadata Steam fallback | shared, small | Always send `disable_steam=true` when a user opens a match |

## Statistics

- Rank by the Wilson lower bound (`wilsonLower` in `wilson.ts`), not by raw win rate, so a small sample does not top a list.
- Compare like with like: items against purchases in the same game phase, ability orders against orders of the same length. Write down the bias a comparison still has.
- Show the sample (matches, purchases, players) next to every rate, and say "not enough data" instead of showing a number from a handful of games.
- Deltas are in percentage points with a sign (`+2.4`), never colour alone.

## Privacy

- Requests carry only what the endpoint needs: account IDs of players in the user's match, hero and item IDs, match IDs.
- No personal data in URLs beyond those IDs, no logging of player names to disk, no upload of the user's files.
- "Fast match details" sends a finished match's ID, on Windows also its server number and download key, with `deadlock-stats` as the username, never the player's account. One switch in Settings turns all of it off (`report_matches`).

## When the API changes

A zod parse error shows as "Unexpected response from …". Fix the schema to the new shape after checking `openapi.json`; never make a required field optional just to silence it. The [api-endpoints](../skills/api-endpoints/SKILL.md) skill has the full procedure.
