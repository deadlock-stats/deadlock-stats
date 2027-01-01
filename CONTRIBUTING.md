# Contributing

Bug reports, ideas and pull requests are welcome. This file covers building, testing and releasing Deadlock Stats, and the technical behavior behind the short version in the [README](README.md).

Questions and ideas are easiest on [Discord](https://discord.gg/Wf2VBpGdZR). The [Code of Conduct](CODE_OF_CONDUCT.md) applies everywhere.

## Reporting a bug

Fill in the [bug form](https://github.com/deadlock-stats/deadlock-stats/issues/new?template=bug-report.yml), one problem per report. Report only what you saw yourself, and search the open issues first.

The app's own log helps most: `logs/deadlock-stats.log` in `%APPDATA%\io.github.deadlock-stats` on Windows or `~/.config/io.github.deadlock-stats` on Linux. It can contain match IDs and account IDs, so read it before you attach it to a public issue.

Report a security problem privately instead, as described in [SECURITY.md](SECURITY.md).

## Building from source

You need:

- Node.js 24 (what CI uses; the web tests import TypeScript directly) and pnpm 10
- Rust, stable toolchain
- **Windows:** WebView2, included in Windows 10 and 11
- **Linux:** the WebKitGTK libraries. On Debian and Ubuntu:

  ```sh
  sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev patchelf
  ```

```sh
pnpm install
pnpm app:dev            # the app in development mode
pnpm app:build          # Windows installer
pnpm app:build:linux    # .deb, .rpm and AppImage, on Linux
```

Installers land under `src-tauri/target/release/bundle`.

### API key

Without a key, deadlock-api.com allows 6 live lookups per hour and IP. A key is optional. Set it in the environment variable `DEADLOCK_API_KEY`. The field in Settings is gone for now; a key saved there before still counts first and lies unencrypted in `api-key.txt` in the app's config directory. Delete the file to remove it. In PowerShell:

```powershell
$env:DEADLOCK_API_KEY = "<your key>"; pnpm app:dev
```

## Tests

GitHub Actions runs these on Windows and Linux for every push to `main` and every pull request. Run them before you open one:

```sh
pnpm typecheck
pnpm test:web
pnpm lint:rust     # Clippy; a warning fails the check
pnpm test:rust     # parser, roster, API and fixture tests
```

This one loads the player list of a real match in progress. It spends one of the 6 live lookups per hour:

```sh
cargo run --manifest-path src-tauri/Cargo.toml --example roster_spike -- auto
```

## The demo on the website

[deadlockstats.app](https://deadlockstats.app) shows this app in the browser. `demo/` holds what stands in for the Rust side: made-up players and matches, and recorded numbers about heroes and items.

```sh
pnpm demo          # with live reload, on http://127.0.0.1:1431
pnpm demo:build    # into dist-demo/
pnpm demo:record   # records the numbers and pictures again, after a larger game update
```

A page that calls a new command or endpoint needs an answer in `demo/main.ts` or `demo/api.ts`.

## Pull requests

- **Small fixes** can come straight as a pull request.
- **Anything larger**, a new dependency or a new API request starts with an [issue](https://github.com/deadlock-stats/deadlock-stats/issues/new?template=change.yml). Build it once a maintainer has given it the `Planned` label, so your work is not for nothing.
- The hard rules in [AGENTS.md](AGENTS.md#hard-rules) apply to everyone: no access to the game process beyond the one exception there, no Overwolf, no telemetry, no account, no secrets in the code.
- Keep one topic per pull request. The title follows `type(scope): description`, for example `fix(overlay): keep its place after a restart`.
- Say how you checked the change and what you saw. "Tests pass" alone is not enough. UI changes need a before and after screenshot, without other players' names.
- CI has to be green. CodeRabbit comments on pull requests; its comments are hints, and a maintainer decides.
- Conventions for code, API requests, tests and Tauri are in [.claude/context](.claude/context); structure, endpoints and data flow in [ARCHITECTURE.md](ARCHITECTURE.md) (German).

### AI help

AI tools are welcome. [AGENTS.md](AGENTS.md) has the instructions for them. For contributions from outside the team:

- Understand every line you send in, and try the change yourself.
- If AI did a good part of the work, name the tool and what it did in the pull request. Autocomplete does not count.
- We close pull requests and bug reports that nobody has read or tested.

## What the app touches

Reads:

- `console.log` in the game folder, `gameinfo.gi`, and the game's hero name translations
- Steam's `libraryfolders.vdf`, `loginusers.vdf`, and Deadlock's launch options in `localconfig.vdf`
- Deadlock's display settings, `video.txt` in Steam's `userdata` folder, to warn when full screen hides the overlay
- Deadlock's memory, on Windows, after a match and never during one, for that match's download key (`salts.rs`); off with "Fast match details" in Settings

Writes outside its own folder, each on the user's click and the two edits after a backup:

- `game/citadel/addons/pakNN_dir.vpk`, the build loader. An installed but outdated copy is replaced without a click while Deadlock is closed.
- the line `Game citadel/addons` in `game/citadel/gameinfo.gi`, when a game update removed it
- `-condebug` in Steam's `localconfig.vdf`, while Steam is closed

Changes in Windows:

- the autostart entry under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, only while "Start minimized when you sign in" is on (on Linux a file in `~/.config/autostart`)
- `OverlayTestMode` under `HKLM\SOFTWARE\Microsoft\Windows\Dwm`, on the user's click on the overlay stutter fix and through Windows' own permission question
- the clipboard, when the user copies something or the build loader asks for a build; then the old content is put back

Without a click each time, once recording is turned on: recordings and clips, in `Deadlock Stats` in the user's videos folder or the folder picked in Settings. Automatic deletion removes only recordings made by the app.

Contacts:

- `api.deadlock-api.com` for all match data, match reports and download keys, and `assets-bucket.deadlock-api.com` for game images
- Steam's avatar servers for profile pictures
- this repository's GitHub releases for updates; `api.github.com` and `avatars.githubusercontent.com` when the team dialog opens

## How it behaves

- **Player list.** With the build loader installed, the list comes from the game's HUD through `console.log` and needs no request. Without it, or when something is missing, the app asks for the live broadcast, which only starts some time after the match does.
- **Launch option.** Steam overwrites `localconfig.vdf` while it runs, so the app closes Steam (and Deadlock, if the user agrees), makes the edit and starts Steam again. The Deadlock Mod Manager adds `-condebug` only when it starts the game and never changes this file, so the two get along.
- **Build loader.** Panorama has no network access, and the game's Paste button is the only way to import a build. The mod asks for a build through `console.log`, and the app answers through the clipboard. "Load in game" goes the other way: the app puts a short signal on the clipboard while the shop is open, and the mod, which looks for it once a second, then asks. On Windows, everything that was on the clipboard is put back. On Linux only text can be restored, so with an image or files on the clipboard no build is loaded.
- **Copying on Linux** needs `wl-clipboard` (Wayland) or `xclip` or `xsel` (X11).
- **Steam on Linux** is found in the native, Debian, Flatpak and Snap locations. Deadlock runs through Proton and writes `console.log` to the same place in the game folder.
- **Overlay.** It never takes focus from the game. It needs borderless or windowed mode; under Wayland the compositor decides whether it stays on top.
- **Recording.** The picture comes from Windows (desktop duplication), never from the game process. Details, measurements and limits are in [docs/recording.md](docs/recording.md).
- **Match history.** deadlock-api.com can take up to a day to pick up a match. Until then the app shows matches from `console.log`, with the build loader including everyone's last values and account ids (kept in `local_matches.json` on this PC until the API has the match), and, unless turned off, reports their IDs so they arrive sooner. Refresh syncs with Steam at most once per hour.

## Releasing

1. Set the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, and give it a section in [CHANGELOG.md](CHANGELOG.md).
2. Push to `main` and start the Release workflow: `gh workflow run release.yml --ref main`. GitHub Actions builds the Windows setup, `.deb`, `.rpm` and AppImage, signs the update files and creates a draft release. It also adds `web-demo.tar.gz`, the demo the website shows from its next build on.
3. Check the draft and publish it, which creates the `v*` tag. Installed apps see the update only once it is published.

Signing uses the repository secret `TAURI_SIGNING_PRIVATE_KEY`. Local builds do not need it.

**Goal for later:** sign the Windows setup and the app through [SignPath Foundation](https://signpath.org/), which is free for open source projects, so SmartScreen stops warning. They ask for a project people already use and trust, so we apply once there are more stars and downloads.
