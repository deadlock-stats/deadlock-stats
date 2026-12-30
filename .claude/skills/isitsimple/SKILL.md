---
name: isitsimple
description: Checks whether text says all it has to in as few words as possible, and cuts what is left over. Use before finishing any change that adds or changes text (UI strings, README, docs, release notes) or adds content to a screen, and when the user asks whether something is simple, short or minimal enough, for a part or the whole codebase.
argument-hint: "[area, page or file; empty = whole codebase]"
---

# Is it simple?

Cut to the **core**: the facts a reader would miss, decide wrongly without, or be misled by losing. Everything else goes.

[review-copy](../review-copy/SKILL.md) checks whether text is true and in our voice, [dan](../dan/SKILL.md) whether people understand it. This skill only makes it shorter. Code structure belongs to [simplify](../simplify/SKILL.md).

## Pick the mode

| Started by | Scope | Result |
| --- | --- | --- |
| You, during a task | the text and screen content this task adds or changes | fix it, then name the cuts in one line |
| `/isitsimple <area>` | that page, file, folder or topic | report, change nothing yet |
| `/isitsimple` | the whole codebase | report, change nothing yet |

During a task, skip a change of a few words that adds no sentence: review-copy is enough.

## Check

Read each text where it appears, with the labels, headings and icons around it.

1. **List the core** of the text before touching it.
2. **Delete the whole** if the screen, a heading, a number or an icon already says it.
3. **Delete sentences** that carry no core fact: introductions, repetitions, reasons nobody asks for, how it works inside.
4. **Shorten what is left**: one idea per sentence, the common word, the verb instead of the noun. Labels get one to three words.
5. **Move the rest down**: what only some readers need goes into a tooltip or a closed "How to read this".
6. **Compare with the list.** Every core fact is still there, or the cut is undone.

Look at screens the same way: a column, badge, card or section that repeats another or helps no decision is a finding. Taking an existing one out always needs the user's yes.

Done when no further word can go without losing a core fact.

## Always core

- Warnings, and what cannot be undone
- What the app reads, sends, saves or changes on the PC, and the exceptions
- Sample sizes, units, delays, and "about" or "up to" where a number is not exact
- Conditions: "only while", "after a match", "Windows only"
- The next step in an error or empty state
- Names a player has to find in the app, Windows or the game
- Accessible names, placeholders, links, license and origin notes

Short must stay clear: a word that prevents a wrong guess stays.

## Example

> **Before:** "Please note that this feature allows you to automatically delete your older recordings in order to save disk space. Clips will not be deleted."
>
> **Core:** deletes old recordings, by itself, clips stay.
>
> **After:** "Deletes old recordings automatically. Clips stay."

"Clips stay" looks like an extra, but without it a player fears for their clips.

## Report

For `/isitsimple`, with or without an area. Write in the user's language, quote texts in the original.

1. List the files with text in scope using `git ls-files`: UI strings (tooltips, errors, empty states and accessible names included), README, `docs/` and the Markdown files in the root. Leave out `.claude/`, licenses, tests, recorded data and generated files. Every file is read or named as not checked.
2. For the whole codebase, keep a ledger as described in [code-cleanup](../code-cleanup/SKILL.md#the-ledger), in `.local/isitsimple/ledger.md`. What the user declined stays declined.
3. Give each finding a number, `file:line`, before, after, and what was cut. Largest gain first. Put the same cut in many places into one finding. Leave out texts that are fine, and changes that only swap words.
4. End with the number of texts read and flagged, then ask which findings to apply.

Apply only what the user accepts. Search the old wording first: tests, docs and the website may repeat it.
