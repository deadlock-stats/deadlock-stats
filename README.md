<div align="center">

<img src="docs/images/logo.png" alt="Deadlock Stats logo" width="128" height="128">

# Deadlock Stats

**Get better at Deadlock. No ads, no account, no tracking.**

See who you are up against, get a build made for this match, and find out what to work on next.<br>
A free, open source companion app for Windows and Linux.

[![CI](https://github.com/deadlock-stats/deadlock-stats/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/deadlock-stats/deadlock-stats/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-d9c58c)](LICENSE)
![Platforms: Windows and Linux](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-d9c58c)

[Website](https://deadlockstats.app) · [Download](https://github.com/deadlock-stats/deadlock-stats/releases) · [Changelog](CHANGELOG.md) · [Report a bug](https://github.com/deadlock-stats/deadlock-stats/issues/new) · [Discord](https://discord.gg/Wf2VBpGdZR) · [Contribute](CONTRIBUTING.md)

<img src="docs/images/builds.webp" alt="Build explorer: a build for Rat King against six enemy heroes, split into Lane, Mid game, Late game, Counter and If ahead" width="900">

</div>

> **No Overwolf. No ads. No account. No tracking.**
> Deadlock Stats is built around your privacy. It has no server of its own, sends no usage data and stays out of the game's process during a match. [How that works](#privacy)

## Features

- **Live match:** both teams with rank, win rate and KDA on their hero, the most dangerous enemies first.
- **A build for this match:** items for lane, mid game and late game, counters against the enemy team, and the skill order.
- **Straight into the game:** the in-game mod loads the build in the shop for you, or any published build with one click. Or copy it and paste it yourself.
- **Overlay:** both teams, your build, everyone's souls, and how you are doing against your rank, on top of the game. It opens when a match starts and hides when you leave Deadlock.
- **Performance:** a grade from S+ to D, what you are good at and what to work on, against players of your rank, on each hero and in each phase of a match.
- **Player tags:** see at a glance who is on a losing streak, dies early, plays one hero only or queued as a duo or trio, in your match and on every profile.
- **Profiles:** rank progress, form, match history with a ranking of all 12 players and a map replay of each regular match, heroes, teammates, a map of where you die, and the numbers that separate you from the next rank.
- **Heroes:** a tier list, the best picks against the enemies you choose, and a page for every hero with its build, skills, items and matchups, plus the published builds that win most.
- **Recordings (optional):** record your matches, watch them side by side with the map, jump to every kill, death and objective, and save clips. Videos from other programs work too.
- **Items:** a tier list that compares each item with others of the same price.
- **Leaderboard:** the best ranked players, worldwide or by region and hero, and where you stand among everyone.
- **Search:** find any hero, item or player from every page with `Ctrl+K`.

Most pages filter by rank and time range, and show how many matches a number rests on.

| Hero tier list | Item tier list | Matchups |
| --- | --- | --- |
| <img src="docs/images/heroes.webp" alt="Hero tier list from S to F by win rate"> | <img src="docs/images/items.webp" alt="Item tier list with win rates against items of the same price"> | <img src="docs/images/matchups.webp" alt="Heroes ranked by expected win rate against a picked enemy team"> |

## Install

Download the file for your system from the [releases page](https://github.com/deadlock-stats/deadlock-stats/releases):

| System | File |
| --- | --- |
| Windows 10 and 11 | `.exe` setup |
| Debian, Ubuntu (not yet tested in a match) | `.deb` |
| Fedora, openSUSE (untested) | `.rpm` |
| Other Linux (untested) | `.AppImage` |

On Ubuntu, profiles, builds and meta work. Live, overlay, in-game mod and recording have not been tested with the game on Linux. If you try them, [tell us how it went](https://github.com/deadlock-stats/deadlock-stats/issues/new).

The Windows setup is not code-signed, so SmartScreen may warn you the first time you run it. Updates install from inside the app when you click the button, or by themselves at the start if you turn that on. Either way only if they are signed by this project.

## First start

The setup is one page and one click. You can run it again from Settings.

- **Live matches.** Deadlock only writes the log that Deadlock Stats reads when the launch option `-condebug` is set. The setup adds it; Steam closes briefly for that. By hand: Steam → Library → right-click Deadlock → Properties → Launch Options.
- **In-game mod.** Brings most of the live part: it loads your build in the shop, reads both teams with souls and K/D/A from the game's HUD, and shows the result right after the match. Restart Deadlock once after installing it.
- **Fast match details (optional).** Without it, details of a match often take hours. After a match, the app sends its match ID to deadlock-api.com. On Windows it also reads the match's download key from Deadlock's memory and sends that along. Never during a match.

The game folder is found through Steam. If it isn't, the setup asks for it. The app starts with your computer and, on Windows, keeps running next to the clock when you close it; right-click the icon to quit. You can turn both off in Settings. Recording matches is there too, off at first. On Linux, recording needs [gpu-screen-recorder](https://git.dec05eba.com/gpu-screen-recorder/about/).

For the overlay, set Deadlock to borderless window mode. On Windows, `Ctrl+Shift+O` folds the overlay in and out and `Ctrl+Shift+X` closes it. You can change both in Settings.

## Privacy

- **No account and no server.** There is nothing to sign up for, and no Deadlock Stats server that could collect anything.
- **No telemetry.** No usage data, no crash reports.
- **Your data stays with you.** Settings, matches found in the game's log, cached results and the app's own log live in one folder on your computer.
- **Recordings only on your computer.** Recording is off until you turn it on and runs only while Deadlock is in front. Recordings and clips are saved on your computer and never uploaded.
- **Few connections.** Match data and game images come from [deadlock-api.com](https://deadlock-api.com), profile pictures from Steam, updates and the team page from GitHub.
- **What it sends, and you can turn it off.** After a match, the app gives deadlock-api.com the match ID, and on Windows also the match's server number and download key, so the match and its details show up sooner. The switch "Fast match details" is in Settings.
- **Open source.** You can check all of this in the code.

## Fair play

Deadlock Stats does **not** read game memory during a match, and it never injects code or simulates input. In a match it knows only what files, public data and your own HUD show.

After a match, on Windows, it reads one thing from Deadlock's memory: the download key of the match you just played. Nothing is changed there, and "Fast match details" in Settings turns it off.

It only changes game or Steam files when you ask it to:

- The in-game mod is one file in `game/citadel/addons`. It presses the shop's own buttons. Remove it any time in Settings. When you update the app, an installed mod is updated too.
- If a game update switches mods off, "Turn mods back on" restores one line in `gameinfo.gi`, after a backup.
- Adding `-condebug` for you edits Deadlock's launch options in Steam, after a backup.

Deadlock Stats is a fan project. It is not affiliated with or endorsed by Valve.

## FAQ

Anything missing here? Ask on [Discord](https://discord.gg/Wf2VBpGdZR).

<details>
<summary><strong>The Live page stays empty during a match.</strong></summary>

Check in Settings, under Game, that "Live matches" is on and the game folder is found, then restart Deadlock.
</details>

<details>
<summary><strong>The players show up late, or not at all.</strong></summary>

Install the in-game mod. With it, the app reads both teams from the game's HUD. Without it, the app has to wait for the match's live broadcast, which starts later and is sometimes missing.
</details>

<details>
<summary><strong>How do I use a build without the in-game mod?</strong></summary>

Click "Copy build", then in the game: shop → Browse builds → Create new build → Paste → Save.
</details>

<details>
<summary><strong>What does the in-game mod do with my clipboard?</strong></summary>

Deadlock only accepts builds from the clipboard, so the app borrows it for a moment and then puts back what you had copied. While the shop is open, the mod checks the clipboard for the app's signal; anything else it finds there is ignored. On Linux it can only restore text, so it loads no build while an image or files are on the clipboard.
</details>

<details>
<summary><strong>I can't see the overlay.</strong></summary>

It only shows while Deadlock is in front, and not in full screen: use borderless window mode. On Linux with Wayland, your desktop decides whether it may stay on top.
</details>

<details>
<summary><strong>The game stutters while the overlay is open.</strong></summary>

On some Windows PCs, a Windows feature called MPO causes this. Turn on "Fix stutter while the overlay is open" in Settings and restart your PC. It applies to all programs, and you can switch it back at any time.
</details>

<details>
<summary><strong>Does recording cost FPS?</strong></summary>

About 3 % in our test on an RX 6600 XT with the graphics card at its limit, and nothing with an FPS cap. That was measured with a test program, not in Deadlock yet. A match takes about 3 GB. By default the app keeps the newest 10 GB and deletes older recordings; you can change that in Settings.
</details>

<details>
<summary><strong>A match is missing from my profile.</strong></summary>

deadlock-api.com can take up to a day to pick up a match. "Fast match details" in Settings brings that down to minutes on Windows. Until then, the app shows what it found in the game's log. With the in-game mod that is both teams with K/D/A and souls, and a first grade.
</details>

<details>
<summary><strong>How good are the recommended builds?</strong></summary>

They are statistics, not coaching. Items are compared with other purchases from the same phase of the game, which reduces the bias toward expensive late items but does not remove it.
</details>

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to report a bug, build the app and run the tests.

## Credits

- [deadlock-api.com](https://deadlock-api.com), the community API behind all match data. It is not from Valve, and without it this app would have nothing to show.
- [Deadlock Mod Manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager), where parts of the log parser come from (GPL-3.0).
- [Big Shoulders](https://github.com/xotypeco/big_shoulders), the display font, under the [SIL Open Font License 1.1](src/assets/fonts/OFL-BigShoulders.txt).

## License

[GPL-3.0](LICENSE)

The pictures of heroes, items, ranks and the map in [`demo/public/img`](demo/public/img) and in the screenshots belong to Valve. The license does not cover them.
