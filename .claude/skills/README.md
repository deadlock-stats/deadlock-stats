# Agent skills

Skills for coding agents (Claude Code reads `.claude/skills/<name>/SKILL.md`). They are not part of the app and are not shipped.

## Origin

All skills except `api-endpoints`, `code-cleanup`, `dan`, `feature`, `feature-resume`, `grandjury`, `isitsimple` and `react-best-practices` come from the `.agents/skills` folder of [deadlock-mod-manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager) (GPL-3.0), copied on 2026-12-16 and adapted to this repository: paths, commands, commit scopes and project rules. `api-endpoints` is new and is modeled on that repo's `stats-dashboard-endpoints` skill. `code-cleanup`, `dan` and `isitsimple` are our own; the website's repository has its own version of each. `feature` and `feature-resume` are our own too. `grandjury` is our own too.

Some skills carry their own upstream license, kept in the skill folder:

| Skill | Upstream | License |
| --- | --- | --- |
| humanizer | Siqi Chen | MIT, `humanizer/LICENSE` |
| react-best-practices | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) at 18e8440, copied unchanged on 2026-12-19 | MIT (frontmatter) |
| security-review | OWASP Cheat Sheet Series | CC BY-SA 4.0, `security-review/LICENSE` |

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

## Removed

Taken out on 2026-12-30, as they had no known use here or another skill covers them: `adversarial-review`, `babysit`, `calldiff`, `code-simplifier`, `create-verification-skill`, `fix-pr`, `handoff`, `improve-codebase-architecture`, `logging-best-practices`, `maintain-verification-skill`, `opensrc`, `rebase`, `recomposing-commits`, `security-best-practices`, `security-threat-model`, `show-me`, `skill-creator`, `skill-scanner`, `thermo-nuclear-code-quality-review`, `wait-what`. The Git history still has them.

Project rules every skill defers to: [AGENTS.md](../../AGENTS.md).
