---
name: feature-resume
description: Continue a feature from its saved state, or list the open ones.
argument-hint: "[FEAT-001]"
disable-model-invocation: true
allowed-tools: Bash(node .claude/skills/feature/feature.mjs *)
---

# Resume a feature

Requested: $ARGUMENTS

Open features:

!`node .claude/skills/feature/feature.mjs list`

1. Without an ID, take the only open feature, or show the list and ask which one.
2. Run `node .claude/skills/feature/feature.mjs open <ID>`. It moves the feature to this session and prints its state, folder and last decisions.
3. Read [the workflow](../feature/SKILL.md) and go on at the stage below. Read only the files named for it.

| State | Go on with | Read |
| --- | --- | --- |
| SUBMITTED | 1. Request, or 2. Design when `request.md` exists | `request.md` |
| ANALYZING, DESIGNING | 2. Design; when `proposal.md` is already done, 3. Review | `request.md`, `proposal.md` |
| IN_REVIEW, REVISION_REQUIRED | 3. Review | `review.md` |
| AWAITING_APPROVAL, CHANGES_REQUESTED, REJECTED | 4. Approval | `proposal.md`, `review.md` |
| APPROVED, IMPLEMENTING | 5. Implementation; compare `git status` and `git diff --stat` with the proposal's steps first | `proposal.md` |
| VERIFYING | 6. Verification | `proposal.md` |
| BLOCKED | Ask whether the reason is gone | |
