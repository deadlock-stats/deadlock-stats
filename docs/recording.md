# Match recording

Built on 2026-12-23, after the research from 2026-12-22. It works without Overwolf, OBS or ffmpeg, with what Windows ships. Tested in Deadlock matches on 2026-12-24: picture and sound, the timeline, marks, clips, and joining a match again. The Linux path compiles and has not run on a Linux machine.

## Fixed conditions

- **Local only.** Recordings, clips and markers are saved on the user's computer and nowhere else. The app never uploads them.
- **Off by default.** The user turns it on in Settings.
- **Only Deadlock.** It records only while Deadlock is in the foreground.
- **Recording leaves the game process alone.** No memory reading, injection or hooking, also not for detecting events. The app knows the game's window handle and process id, which Windows hands to anyone, and opens no handle to the process (checked by listing the recorder's own handles).

## How it works

| Part | Choice | Notes |
| --- | --- | --- |
| Start and end | Log state plus foreground window | Starts when a match has loaded and Deadlock is in front, ends 5 s after the match. If the game moves to another monitor, a second recording starts there. Needs 5 GB of free space, and stops below 1 GB. |
| Picture | DXGI desktop duplication | The monitor's image from Windows, cut to the game's window. While another window is in front, the last picture stays and the sound is silent. |
| Video | Media Foundation, hardware H.264 | Scaled and encoded on the graphics card. No software fallback: it would cost the game too much. |
| File | Fragmented MP4 while recording, finished in place afterwards | If the app or PC dies, the next start repairs the file. |
| Sound | WASAPI process loopback, or everything the PC plays, plus the microphone | One mixed track. Of the game alone Windows keeps only the last 30 ms, whatever buffer is asked for, so a thread of its own fetches it every 5 ms. |
| Overlay | `WDA_EXCLUDEFROMCAPTURE` | Only set while recording, and only when the user wants the overlay left out. |
| Clips | Cut at keyframes, no re-encoding | Almost instant. A clip can start up to about 2 s early. |
| Playback | Own `recording` protocol | Hands the page parts of at most 2 MB, and only files the app has in its list. |
| Pictures in the list | One JPEG per video, 480 px wide, made by the page | Made when the list opens, one after the other, never while recording. Kept beside the recording's JSON and deleted with the video. |
| Map beside the video | Match metadata and the match clock | The video sets the time, the map follows. Missing until deadlock-api.com has the match, and for Street Brawl and old maps. |
| Linux | `gpu-screen-recorder`, installed by the user | X11: the game's window. Wayland: the desktop asks once which window to share. |

## Performance

Test PC: RX 6600 XT, i5-11400F, 32 GB RAM, Windows 10 (19045), 1920 × 1080 at 144 Hz. The load was a program of our own that keeps the graphics card busy, not Deadlock.

| Capture and encoder | Average FPS | 1 % low | CPU | Memory |
| --- | --- | --- | --- | --- |
| Desktop duplication, hardware H.264, 1080p60 | −2.6 to −3.7 % | −5 to −7 % | 0.5 % | 72 MB |
| Same, 1080p30 | −2.9 to −3.4 % | −4 to −5 % | 0.3 % | 71 MB |
| Same, 720p60 | −3.4 to −3.7 % | −5 to −6 % | 0.5 % | 71 MB |
| Same, 1080p60, load capped at 120 FPS | 0 % | 0 % | 0.5 % | 71 MB |
| Desktop duplication, software H.264, 1080p60 | −4.7 to −4.9 % | −8 to −9 % | 6 % | 395 MB |
| Windows.Graphics.Capture, hardware H.264, 1080p60 | −24 to −53 % | 4 to 8 FPS | 1 % | 115 MB |

- Lower resolution or 30 FPS saves disk space, not frame rate.
- The last two rows are why software encoding and Windows.Graphics.Capture are not used.
- A match of 35 minutes takes about 3 GB at 12 Mbit/s, the default.
- Picture and sound match to about 0.05 s, in clips too.

## Moments

| Moment | Source | Available |
| --- | --- | --- |
| Marks | Hotkey during the match (`Ctrl+Shift+M`), or M while watching | At once |
| Kills and deaths with names, objectives, mid boss | Match metadata | After deadlock-api.com has the match |

The HUD is no source for kills, deaths and assists: the game renews the K/D/A the mod reads when the player presses Tab, up to minutes after the kill. Recordings up to 0.3.5 still hold such markers, and the app leaves them out. Assists have no times in the metadata, so there are none. Street Brawl shows no objectives, because its buildings return every round.

Match time and video time are tied together by the match clock the mod logs. Without the mod, the app counts from the match's `start_time`: the clock shows 0:00 about 44 s later (44 to 46 s in 6 of 6 logs, all bot matches). Pauses are taken from `match_pauses`. The player can shift the moments by hand.

Videos from other programs can be added. The app finds the match by the file's date, or the player picks one of the 20 closest.

## Highlights

`src/lib/highlights.ts` picks up to three scenes per video. Nothing is cut until the player presses "Save clip".

- **Kills in a row:** at least two kills of the player, each within 20 s of the last.
- **Team fights won:** the fights of the map replay (three or more kills close together), with more kills for the player's team, in which the player killed or died.
- The times come from deadlock-api.com, so there are none before it has the match.
- A streak inside a fight is one scene. A scene starts 12 s before its first kill and ends 5 s after its last.

The Clips tab suggests the newest three from the last five recordings. A scene goes away once a clip shows more than half of it, or when the player hides it (`hidden` in the video's JSON file). In 15 of one player's matches the rules found 33 scenes in 13 matches.

## Automatic deletion

Decided on 2026-12-23. Three rules, each turned on by itself: keep the last X recordings, delete after X days, use at most X GB. With several on, a recording goes as soon as one applies.

- Turning recording on for the first time sets "at most 10 GB" (decided on 2026-12-30), about three matches at the usual quality; the button says so. Whoever has recordings already gets no rule unasked. If a rule would delete something right away, the app says how many recordings and how much space, and asks.
- Clips, recordings marked "Keep" and added videos are never deleted automatically. Kept recordings do not count towards X.
- It runs when the app starts and after a recording, never during a match, and skips a recording watched in the last 10 minutes.
- Files are deleted for good, not moved to the recycle bin, where they would still take up the space.

## Known limits

- The mouse pointer is not in the video. Notifications on top of the game are.
- Game, other programs and microphone share one track.
- It needs a graphics card with an H.264 encoder.
- Sound of the game alone is documented from Windows build 20348. It worked on the updated Windows 10 above.

## Still to measure

- The cost in Deadlock itself, and on NVIDIA, Intel and weaker graphics cards.
- The 44 s in regular matches.
- Recording on Linux.
- Valve's position. We found no statement on screen capture. This way does not touch the game process, but that is not a guarantee.

## What already exists

- **Steam Game Recording** records Deadlock, and the game sets markers there for kills, deaths and more. It has no link to match statistics.
- **LeagueRecord** does the same idea for League of Legends with Tauri, Rust and libobs, without Overwolf. Segra and RePlays are other open source recorders.

## Sources

- [Steam Game Recording](https://help.steampowered.com/en/faqs/view/23B7-49AD-4A28-9590) and [Steam timeline API](https://partner.steamgames.com/doc/features/timeline)
- [Deadlock's markers in Steam](https://www.gamingonlinux.com/2024/11/valves-deadlock-adds-proper-steam-input-support-with-steam-deck-improvements-and-a-new-hero)
- [H.264 encoder in Media Foundation](https://learn.microsoft.com/en-us/windows/win32/medfound/h-264-video-encoder)
- [Process loopback audio](https://learn.microsoft.com/en-us/windows/win32/api/audioclientactivationparams/ns-audioclientactivationparams-audioclient_process_loopback_params) and [win-capture-audio](https://github.com/bozbez/win-capture-audio)
- [Border of Windows.Graphics.Capture](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession.isborderrequired)
- [Hiding a window from capture](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)
- [gpu-screen-recorder](https://man.archlinux.org/man/gpu-screen-recorder.1.en)
- [LeagueRecord](https://github.com/FFFFFFFXXXXXXX/league_record), [Segra](https://github.com/Segergren/Segra), [RePlays](https://github.com/lulzsun/RePlays)
