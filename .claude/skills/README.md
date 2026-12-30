# Agent skills

Skills for coding agents (Claude Code reads `.claude/skills/<name>/SKILL.md`). They are not part of the app and are not shipped.

## Origin

All skills except `api-endpoints`, `code-cleanup`, `dan`, `isitsimple` and `react-best-practices` come from the `.agents/skills` folder of [deadlock-mod-manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager) (GPL-3.0), copied on 2026-12-16 and adapted to this repository: paths, commands, commit scopes and project rules. `api-endpoints` is new and is modeled on that repo's `stats-dashboard-endpoints` skill. `code-cleanup`, `dan` and `isitsimple` are our own; the website's repository has its own version of each.

Some skills carry their own upstream license, kept in the skill folder:

| Skill | Upstream | License |
| --- | --- | --- |
| babysit | t3dotgg/tstack (Theo Browne) | MIT, `babysit/LICENSE` |
| humanizer | Siqi Chen | MIT, `humanizer/LICENSE` |
| logging-best-practices | boristane | MIT (frontmatter) |
| react-best-practices | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) at 18e8440, copied unchanged on 2026-12-19 | MIT (frontmatter) |
| security-best-practices | not named upstream | Apache-2.0, `security-best-practices/LICENSE.txt` |
| security-threat-model | not named upstream | Apache-2.0, `security-threat-model/LICENSE.txt` |
| security-review | OWASP Cheat Sheet Series | CC BY-SA 4.0, `security-review/LICENSE` |
| skill-creator | Anthropic and OpenAI skill-creator | see the note in `skill-creator/SKILL.md` |

## Not adopted

| Skill | Reason |
| --- | --- |
| add-deadlock-hero, vpk-manifest-hygiene, deadworks-relay | Mod manager features (VPK, relay) that this app does not have |
| better-auth-best-practices, create-auth-skill | No login, no auth |
| linear, implement-ticket, process-discord-suggestions | Mod manager's Linear and Discord workflows |
| changeset, version-bump | Mod manager's monorepo release tooling |
| stats-dashboard-endpoints | Replaced by `api-endpoints` |
| verify-desktop, pixel-diff | Built on the mod manager's E2E and screenshot tooling |
| worktree-management | Needs the `wtx` CLI |
| transcript-search | Needs the mod manager's transcripts MCP server |

Project rules every skill defers to: [AGENTS.md](../../AGENTS.md).
