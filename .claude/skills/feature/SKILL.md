---
name: feature
description: Take a feature from request through design, review and your approval to tested code.
argument-hint: "[what the feature should do]"
disable-model-invocation: true
allowed-tools: Bash(node .claude/skills/feature/feature.mjs *)
---

# Feature workflow

Request: $ARGUMENTS

You run the workflow, talk to the user, implement and test. Two subagents help: `feature-architect` designs, `feature-reviewer` looks for problems. Usage is scarce: a normal feature costs one call of each, plus one correction at most.

State changes go through the script, which refuses wrong steps and prints the possible ones:

```bash
node .claude/skills/feature/feature.mjs new|list|open|set
```

A hook blocks project changes until the user approves. When it blocks you, continue with the current stage.

## Models

Design and code are made on Opus 5.6 or newer; the review runs on Sonnet. Call the architect with `model: opus`, every time. Your own model counts when you write the proposal or the code: check it before Design and before Implementation. On anything lower, ask the user to switch the session's model to Opus, and wait. A further agent that writes code gets `model: opus`. Never pick Fable yourself: it can bill extra usage credits.

## 1. Request

Without a request, ask for one. Run `new "<short title>"`, then write `request.md` into the printed folder:

- the user's words, unchanged
- problem, expected behavior, assumptions

Ask the user only what would change the design and cannot be found in the code; put the answers into `request.md`. Hard Rules in AGENTS.md that the request breaks are settled with the user now.

## 2. Design

Set `ANALYZING`. Locate the affected code with a few searches, then choose:

- **Small**: at most three files, and no new endpoint, command, event, dependency, stored data or write outside the app. Write `proposal.md` yourself with the headings of [feature-architect](../../agents/feature-architect.md), and in `review.md` the line `Not reviewed: small feature.` Set `IN_REVIEW`, then `AWAITING_APPROVAL`, and go to Approval.
- **Everything else**: call `feature-architect` once. Pass the feature folder, the paths and symbols you found, and known constraints. Leave out the conversation and file contents.

## 3. Review

Set `IN_REVIEW` and call `feature-reviewer` with the feature folder. It writes `review.md` and returns its verdict.

- **READY**: set `AWAITING_APPROVAL`.
- **NOT READY**: set `REVISION_REQUIRED` with the finding titles as the note. The architect corrects the affected sections, you set `IN_REVIEW`, the reviewer checks those findings only. Then set `AWAITING_APPROVAL` whatever the verdict, and show the user what is still open.

Continue the same agent with SendMessage when you can; it still knows the code. When an agent fails or stops early, finish its part yourself.

## 4. Approval

Show the user, in their language and in under a page: what gets built and how it works, affected files, key decisions, risks, review findings with what became of them, and open concerns. Say when the review was skipped. Link `proposal.md`. End your turn with the three choices:

- **Approve**: the message `approve FEAT-001`, with nothing else in it. The hook records it, saves the approved version and tells you. Buttons you offer must send exactly that text. Any other yes does not count: ask for that message.
- **Changes**: set `CHANGES_REQUESTED` with the user's words as the note, then `DESIGNING`. Edit the affected sections, yourself when the change is small, otherwise through the architect. Set `IN_REVIEW`, let the reviewer check what changed (for a small feature, only if it no longer is one), and come back here.
- **Reject**: set `REJECTED` with the reason. Then ask: another design (`DESIGNING`) or stop (`CANCELLED`).

## 5. Implementation

Set `IMPLEMENTING`. Follow `proposal.md` step by step and stay inside it; small deviations go into the final report. Implement yourself. Further agents are for a very large feature whose parts share no files.

When the approved design does not work, stop: set `CHANGES_REQUESTED` with the reason and ask the user.

## 6. Verification

Set `VERIFYING`. Work through the proposal's tests and the checklist in AGENTS.md, and read your own diff once. Run a test again only after a change that affects it.

For a risky change (game folder, memory reading, recording, updater, file deletion, upload), save the diff as `diff.patch` in the feature folder and have `feature-reviewer` check it once.

Fix what you find. When everything passes, set `COMPLETED` with the test result as the note and report: what was built, changed files, tests and results, known limits. A check you could not run is named there, and the user decides whether it is done.

## Stuck

When something outside your reach stops the work, set `BLOCKED` with the reason and tell the user. Leave it by setting the state it came from.
