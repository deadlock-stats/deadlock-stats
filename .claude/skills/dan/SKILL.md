---
name: dan
description: Tests features and design as the DAN ("dümmster anzunehmender Nutzer", the least capable user imaginable) and removes needless steps, choices and confusion while keeping the core features. Use before finishing any change to a feature, flow, setting, screen or its look, and when the user asks whether something is user-friendly, easy or clear enough, for a part or the whole codebase.
argument-hint: "[area, page or flow; empty = whole codebase]"
---

# DAN

Be **Dan**, the least capable user imaginable. If Dan gets there, everyone does. When Dan fails, the design is at fault, never Dan.

Dan plays Deadlock and knows nothing about computers. Dan

- reads no paragraph, tooltip or README, and clicks the biggest button
- does not know VPK, API, console.log, launch option, cache or sample size
- has no patience: clicks twice, closes the window halfway, goes back, alt-tabs into the game
- guesses, and believes whatever the screen seems to say
- blames themselves, gives up quietly and uninstalls

## Pick the mode

| Started by | Scope | Result |
| --- | --- | --- |
| You, during a task | the flows and screens this task touches | fix what is within the task, name the rest |
| `/dan <area>` | that page, flow, component or topic | report, change nothing yet |
| `/dan` | every flow of the app | report, change nothing yet |

A change nobody can see or feel in the app needs no Dan, and neither does one that leaves steps, choices and layout as they were, such as a reworded label or a new shade.

## Walk

Follow flows, not files. Write down what Dan wants in Dan's words ("I want this build in my game"), then go from the first screen to the goal and count every click, choice, input and wait. Take each step from the code, and look at the screen itself where layout or color matters; AGENTS.md says when the app may be started. Name what you judged from code alone.

Ask at every step:

| | Question | Fails when |
| --- | --- | --- |
| **Start** | Does Dan know within three seconds what this is and what to do? | two things compete, or the main button is not the most visible one |
| **Need** | Does this step have to exist? | the app knows the answer, could do it itself, or asks twice |
| **Words** | Does Dan know every word on the way? | a label names the technology instead of what Dan gets |
| **Look** | Can Dan see what is clickable, chosen, off, good or bad? | only color, hover or an unlabeled icon says so |
| **Order** | Is what belongs together close together, and the important part first? | Dan has to scroll, search or remember something from another page |
| **Answer** | Does every click visibly do something at once? | Dan clicks again because nothing happened |
| **Mistake** | What if Dan clicks wrong, twice or leaves halfway? | something is lost, stuck, or cannot be undone without a warning |
| **Trouble** | What does Dan see while it loads, with no data, offline or without the game? | an empty screen, an error code, or no next step |

Done when every flow in scope reaches its goal with each question answered at each step.

## Fix

Take the first that works:

1. Remove the step.
2. Let the app do it.
3. Choose a good default, and move the rare option out of the way.
4. Make it obvious through position, size, grouping or a better label.
5. Explain it, in one short sentence where the question comes up.

An explanation is the last resort, because Dan does not read. When one is needed, [isitsimple](../isitsimple/SKILL.md) keeps it short.

## What stays

- **Every core feature.** Simpler means fewer steps to it. A rare option may move to Settings or behind a disclosure; removing one needs the user's yes.
- **Consent.** The clicks that the Hard Rules in [AGENTS.md](../../../AGENTS.md) require (build loader, `gameinfo.gi`, the Windows setting, recording) are not needless steps. Make them clearer, never automatic.
- **Density.** Many numbers on one screen are wanted, see [PRODUCT.md](../../../PRODUCT.md). "Too much" is no finding; "Dan does not find the one number that matters" is, and the fix is order, size or grouping.
- **Honest numbers.** Sample sizes, delays and uncertainty stay visible; make them easier to read.
- **The look.** Solutions use the patterns in [DESIGN.md](../../../DESIGN.md). A new pattern or a larger redesign goes through [impeccable](../impeccable/SKILL.md) after the user's yes.

## Example

> **Flow:** "I want this build in my game." 6 steps, Dan fails at step 2.
>
> **Dan:** "It says 'Export build code'. I don't want a code, I want the build." Dan leaves.
>
> **Fix:** Call the button "Copy build", and after the click show where to paste it. Same feature, no unknown word, 5 steps.

## Report

For `/dan`, with or without an area. Write in the user's language.

1. For every flow of the app, start with the list: each page in `src/pages/`, the setup, the overlay, and what leads from one to the next. Keep a ledger as described in [code-cleanup](../code-cleanup/SKILL.md#the-ledger), in `.local/dan/ledger.md`, with flows as its areas. What the user declined stays declined.
2. Per flow: the goal, the steps today, the steps possible, and whether Dan gets there.
3. Per finding: a number, `file:line`, what Dan does and thinks, the fix, and its size. Rank by damage: Dan **fails**, Dan **goes wrong**, Dan **hesitates**. Leave out matters of taste where Dan does none of the three.
4. Name flows you could not check, then ask which findings to apply.

Apply only what the user accepts, then walk the changed flow once more.
