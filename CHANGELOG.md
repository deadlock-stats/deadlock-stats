# Changelog

## 0.3.10 (2027-01-01)

- **Load in game, new:** one click puts a build into the shop during your match, ours or a published one. Open the shop and it is there. Needs the in-game mod.
- **Auto-load build:** now a switch on Live too, and it works at once. A build you loaded yourself stays.
- **Profile** in the sidebar leads back to the player and tab you had open. Click it again for your own profile.
- **Live matches:** if they are off, Live says so and turns them on with one click. Before, an old log file could make them look on.
- **Recording:** turn it on right on the Recordings page. If you have no recordings yet, the app keeps the newest 10 GB; you can change that in Settings.
- **Setup:** choose the game folder in a window instead of typing its path. Before it closes Deadlock, the app warns you that this leaves a running match.
- **Smaller fixes:** loading a build could crash the app. A match found while testing a hero is recorded like any other, and no longer starts with the test's souls.

## 0.3.9 (2026-12-30)

- **Assists during a match:** they count on while the scoreboard is closed, like kills and deaths. Before, they stood still until you pressed Tab.
- **Who left:** the match details show which player left and when.

## 0.3.8 (2026-12-29)

- **Back on profiles and heroes:** leads to where you opened them, such as the player before, a match or Live. Before, it always led to your own profile or the hero list.
- **Side buttons of the mouse:** a worn button that sends one press twice no longer goes two steps back.

## 0.3.7 (2026-12-29)

- **In-game mod:** now part of the setup, already ticked. It brings both teams, live values, the result and builds in the shop. If it is missing, Live offers it with one click. You can still untick it or remove it in Settings.
- **Kills, deaths and assists during a match:** they count on between two looks at the scoreboard. Before, they stood still until you pressed Tab.
- **Grade right after a match:** closer to the final one. The souls and the clock stop when the match ends, and the list shows the final result as soon as it is there.
- **Back and forward:** the side buttons of your mouse work like in a browser, across pages, tabs, matches and videos.
- **Overlay:** player names stay for the whole match. Before, only hero names were left after three minutes. Alt+Tab no longer lists the overlay.
- **Builds:** an item for lane or mid game makes way for one of the same price that clearly helps more.
- **Replay:** marks, kills, deaths and objectives have their own tracks below the video and the map. Click a track's name to switch it off.
- **Search:** without a matching hero or item, it looks for players on its own.
- **Faster statistics:** they load in about half the time, and the last ones are there at once while new ones load.
- **Smaller fixes:** matches that ended while the app was closed are all in the list now. When sending a match's download key fails, the app tries again. If an update cannot be installed, the button stays and says why.

## 0.3.6 (2026-12-28)

- **Fast match details, new (Windows):** items, places and the map replay are usually there within minutes of a match. Before, it often took hours, because deadlock-api.com lacked the match's download key. After a match, never during one, the app reads that key from Deadlock's memory and sends it there. On by default, unless you had turned match reports off. One switch for both, in Settings and in the setup.
- **Highlights, new:** up to three of the best scenes of a recorded match, below the video and in the Clips tab: several kills in a row and team fights you won. One click plays a scene, one saves it as a clip.
- **Recording:** the game's sound no longer crackles when you record sound from the game only. Older recordings stay as they are.
- **Kills and deaths in recordings:** at the right moment, once the match is on deadlock-api.com. Before, they could be minutes late. Assists have no exact time there, so they are gone.
- **Less memory:** closed to the tray, the app needs about 20 MB instead of 210 MB. The window comes back when you open it or start Deadlock. An open window needs less as well.
- **Faster leaderboard:** the last list is there at once, with its time, while the new one loads. Only the very first load can still take up to 20 seconds. The list shows players with a ranked match in the last 30 days, because the whole season often took deadlock-api.com too long.
- **Performance:** Summary opens with the answer: better, worse or steady, with your grade and your rank over your last matches. The Trend tab is gone.
- **Overlay:** the pin button is gone. One click on it put the overlay behind the game, out of reach.
- **Uninstall:** Settings has a button that removes the app and the in-game mod, after asking. Your videos stay, and your settings unless you tick the box.
- **Two monitors:** if Deadlock moves to the other one, the recording goes on there as a second video. Before, it kept filming the old monitor.
- **Counters in the in-game build:** if they could not be loaded, the app asks again and adds them, as long as the game has not loaded the build yet.
- **Smaller fixes:** a video that breaks loads again and goes on from the same moment. When a refresh fails, the page keeps the numbers it has. Escape in the search or a menu no longer closes the match behind it. Errors say what went wrong.

## 0.3.5 (2026-12-27)

- **Setup:** one page and one click instead of five steps. Recording is in Settings.
- **Starts with your computer:** on by default for new players, and so is "Keep running when closed" on Windows. If you use the app already, your settings stay as they are.
- **Your profile right away:** the app takes your account from Steam, before Deadlock has run once.
- **In-game mod:** the new name of the build loader, since it also reads live values and the result right after a match.

## 0.3.4 (2026-12-26)

- **Recordings, new:** your matches by day, with a picture, the result and a strip of your kills, deaths and marks. Clips and added videos have their own tabs.
- **Video and map in sync:** the match runs on the map right beside your video. Click a kill and both jump there. Swap them, hide the map, or watch both in full screen.
- **Everyone's numbers, live:** souls, level and K/D/A of all 12 players on Live and in the overlay, the souls of both teams, and the richest enemy in gold. Needs the build loader.
- **Live grade:** how your match is going, compared with your hero in your rank. From minute 5.
- **Match details on one page:** both teams on the left; your review, the souls lead and the lanes beside them.
- **Places 1 to 12:** every player is ranked by how they played, compared with others on the same hero.
- **Matches right after the end:** hero, K/D/A, souls and a first grade are in your match list at once, no longer hours later. Open the match for both teams and the souls lead; items, places and the map replay follow. Needs the build loader.
- **Map replay, new:** both teams with K/D and souls at every moment, one timeline with kills, deaths, objectives and fights, and controls like the recordings player. Click a player to follow them.
- **Grades for heroes without a gun:** their matches had none.
- **Profile** in the sidebar leads back to your profile when a match is open.
- **Keep running when closed:** new in the setup and in Settings, off at first. The app stays next to the clock. Windows only.
- **Live when a match starts:** the app shows the Live page on your second screen. With one screen it stays behind Deadlock.
- **Close the overlay** with `Ctrl+Shift+X`, press it again to open it. You can change the keys in Settings.
- **Loading into a match:** the overlay and the recording start only once the match has loaded.
- **Team:** GitHub and Ko-fi of each team member, in "Team & contributors".
- **Match list:** a match that was called off before it began no longer stays on "Processing".
- **Without internet:** recordings and settings still open, and the other pages say what is wrong instead of loading forever.
- **Overlay closed by you** stays closed, also after a reconnect in the same match.
- **Heroes with a renamed skin:** the build counts them as enemies too, such as Holliday as "Spike Spiegel".
- **Build:** when item data cannot be loaded, the app says so and no longer copies an empty build.
- **Build loader:** uses the shop layout from the game update of December 24. An installed loader is updated by itself once Deadlock is closed.

## 0.3.3 (2026-12-25)

- **Updates show right away:** the app looks for a new version as soon as it starts, no longer after ten seconds, and tries again when the network is not ready yet.
- **Update automatically:** new in the setup and in Settings, off at first. A new version installs when the app starts, never while Deadlock runs.
- **Trend answers one question:** are you getting better? Next to your rank, a line shows your grade over your last matches, up to 100, and says whether the change is clear or can be luck. The session bars are gone.
- **Full screen warning:** Live and Settings say again when Deadlock runs in full screen, which hides the overlay. The app was looking at an old settings file.
- **API key:** the field in Settings is gone for now. A saved key keeps working.
- **Player tags:** the hero pictures in them are bigger.
- **Missing matches:** the notes say how long it really takes, a few hours instead of a few minutes.

## 0.3.2 (2026-12-25)

- **New layout:** seven entries on the left instead of folded sub-pages. Everything else is a tab on its page.
- **Heroes:** the tier list, the matchup finder and the build pages are one place now. Pick enemies to see who does best against them, click a hero for its build, skills, items, player builds, matchups and your own matches.
- **Profile:** name, tags, grade and rank stay on top while you switch tabs. The overview has your last 30 matches in one row, below them the match list, your performance chart, strengths and teammates. Rank history and sessions are under Performance › Trend.
- **Leaderboard:** the best ranked players of the season, worldwide or by region and hero, with win rate, KDA, souls and heroes. Click a player for their profile. Above the list you see your own place.
- **Your place in the world:** ranked profiles show "Top 10.3%" and the place next to the rank.
- **Violet and Baba** were missing in the whole app. They are in now.
- **Statistics load faster:** items, heroes and builds are there at once when you open them again, also after a restart. The first time a day can still take a few seconds.
- **Items:** the details on the right no longer have a scrollbar of their own.
- **Team & contributors:** the "About" button says what it opens now.
- **All your matches:** the match list folds out to your whole history.
- **Search on every page:** heroes, items and players in one field, `Ctrl+K`.
- **Player search finds more:** players were missing even when you typed their exact name. The exact name now comes first.
- **Duo, Trio and more:** Live and the overlay show who plays together: three or more matches on the same team in the last two days.
- **Players still loading** keep their place in the overlay and on Live as "Loading …", so a team no longer looks one player short.
- **Matches that ended too soon** no longer count: under 15 minutes, or under 5 in Street Brawl, someone almost always left or never connected. They stay in the list, marked "Early", and are out of win rates, KDA, form, streaks, deaths, heroes and teammates.
- **Cancelled matches** no longer show up in your match list: when a player never connects, the game calls it off after two minutes.
- **Grade:** no more `\u2026` while it loads.

## 0.3.1 (2026-12-24)

- **GitHub button:** opens the organization page with all our projects.
- **Team:** PharellJay and zenbiscuitslol are both shown as founders.
- **Videos that do not play in the app** open in your own video player with one click.
- **Setup:** a skipped step no longer turns green.
- **Live:** says so when Deadlock itself was not found, instead of asking for the launch option.
- **Copy build:** a failed copy says why.

### Linux

- Copying a build no longer freezes the app when `xclip` does it.
- Adding the launch option should no longer stop with "Steam did not close": programs the app started stayed in the process list after they had ended.
- The packages recommend `wl-clipboard` and `zenity`, and the app sits under Utilities in the menu.
- Drop-down lists match the app, and hotkey buttons are off, since hotkeys only work on Windows for now.

## 0.3.0 (2026-12-24)

### Renamed

- **Statlock is now Deadlock Stats.** The old name was too close to Statlocker and the "Statlocked Overlay". Settings, matches and the build loader carry over. The update removes the old Statlock install, keeps the autostart setting, and the build loader keeps loading into builds you made under the old name. The project now lives at github.com/deadlock-stats/deadlock-stats; old links lead there.
- **New icon:** a round cream badge with a watching eye and a bar chart in its iris.

### New

- **Match recording (optional):** the app records your matches by itself and keeps them on your PC. Off until you turn it on in the setup or in Settings. The new Recordings page plays them with kills, deaths, assists and objectives on the timeline and in a list, `Ctrl+Shift+M` marks a moment while you play, and clips are saved at once. Old recordings can be deleted by number, by age or by space; clips and recordings you keep always stay. Videos from other programs can be added. On Linux it needs gpu-screen-recorder.
- **Players straight from the game:** the build loader (v16) reads the account ids and heroes of both teams from the game's own HUD as the match starts, so the player list no longer depends on Valve starting the live broadcast (it failed for about one match in four in our measurement). The broadcast is only asked when something is missing. Player names are compared inside the game to match heroes to accounts, and never logged.
- **Overlay hotkey in view:** the overlay shows its hotkey in the title bar next to the fold button, folded or not.
- **Less data over the network:** answers from deadlock-api.com now arrive compressed. The heaviest one, a hero's ability order loaded at every match start, shrinks from about 4 MB to 0.6 MB.
- **Lower overlay:** both teams now stand side by side with one line per player, and the build sits below them in three rows. It covers less than half of the area it used to. Rank, hero and win rate stay visible; KDA and "met before" are in the tooltip, and the build is copied with the button in the title bar.
- **Map replay:** a match in your history plays back on the minimap, with every player's way, deaths and objectives. Jump to a team fight, a kill, an objective or one player's moments from the list beside it, at up to 30 times the speed. It works for regular matches on the current map that deadlock-api.com has positions for, and costs the game nothing: it runs only when you press play in the app.
- **Performance:** the profile shows what you are good at and what to work on, as a chart with six corners: Fighting, Aim, Objectives, Farming, Laning and Survival. Each score says how many of 100 players of your rank you beat, compared match by match on the same heroes. Pick the last 10, 20 or 50 matches, and a second outline shows the same number of matches before them. A change is only called better or worse when it is more than luck. You can also measure yourself against any other rank.
- **Grade:** every profile shows a grade from S+ to D for the last 50 matches, against players of the same rank. S+ is the best 2 of 100. Needs 8 matches.
- **What to work on:** the Performance page opens with your two best numbers and the two that hold you back most, two more tabs compare your matches and show the phases of a match. Your strengths per hero are on the Heroes page.
- **Match review:** your matches open with what went well and what went badly. "Watch" jumps to your death in the map replay.
- **Your souls against your rank, live:** in a match the overlay's title bar and the Live page show your souls and how far you are ahead (green, +) or behind (red, −) the average player of your rank at the same minute. It stays visible when the overlay is folded. The number comes from the game's own HUD through the build loader (v21). Without a rank of your own it compares with the average rank of the match.
- **Heroes without scrolling:** the hero stats on the profile fit the window at every size, with your heroes and the last matches on the picked one side by side.
- **Next rank:** the Performance summary shows a bar for each number that separates you most from the next rank up: how far you are and what is missing.
- **Deaths:** a new page on the profile puts every death of your last 20 matches on the map, with your base always at the bottom. Filter by lane, mid and late game, point at a death to see who and when, and click it to open the map replay there. Beside it: deaths per match and by 9:00 against all ranks or any rank you pick, the time spent dead, and the heroes that kill you most.
- **Wins and losses:** the Performance chart can lay your wins over your losses, with the widest gap on top.
- **Souls over the match:** a curve of your average souls at 3, 9, 15, 25 and 35 minutes against the usual of the rank, with the difference below each point.
- **Website, Discord and GitHub:** all three are one click away, at the bottom of the sidebar.
- **Player tags:** short tags say what stands out about a player: a win or losing streak, High KDA, One-trick, Dies early, Split pusher, Jungler and more. They show on every profile, for all players of the match on the Live page, and streaks in the overlay too ("4W", "3L"). Point at a tag to see the numbers behind it.
- **API key in Settings:** paste a deadlock-api.com key in the app instead of setting an environment variable. The app checks it before saving and uses it right away. It stays on your PC.
- **Did you follow the build?** After a match with the app open, its details show the build that was recommended, what you bought of it and when. It starts with matches played from this version on.
- **Fix for stutter while the overlay is open:** on some PCs the game stutters as long as a window lies on top of it. A switch in Settings turns off the Windows feature behind it (MPO), for all programs. Windows asks for permission, and the PC needs a restart. Windows only.
- **Long frames in the log file:** when Deadlock reports a frame that took far too long, the app notes it with whether the overlay was visible, and sums it up after the match.
- **A log file with times:** the app writes what it does (for example every attempt to load the player list) with the time to `logs/deadlock-stats.log` in its own folder, so a failure in a match can be looked at afterwards. The build loader's own notes (its version, failed loads) go there too, because Deadlock empties its console.log every time it starts. It never leaves your computer.
- **Overall, Ranked, Normal or Street Brawl:** the profile filters matches, tiles, form, heroes and teammates by game mode with one click. Overall puts everything together.
- **Rank points:** under your rank the profile shows the points to the next subrank, about how many wins that is, and how many placement matches and protected losses are left. Eternus has no points; its subranks go by percentile.
- **Sessions:** the profile shows how the current play session stands and your win rate in the 1st, 2nd, 3rd … match of a session, so you see when it is time to stop for the day.
- **Notes on the profile:** short notes on a losing run, form clearly above or below your usual, the hero you win most with, and the one you play often but lose with.
- **Damage by source:** a match's player view lists damage to heroes by weapon, ability and item, with the share of crits.
- **Mods switched off by a game update:** when an update resets `gameinfo.gi` so Deadlock ignores mods, Settings and Live say so, and "Turn mods back on" adds the one line again, after a backup.
- **Why a match is missing:** matches from your log that deadlock-api.com does not have yet say how long they have been waiting and what happens next, and a match without details explains why.
- **Whose fault an error is:** when the API does not answer, the app asks deadlock-api.com how it is and says whether the problem is on its side or your connection.

- **Enemies first in a match:** the Live page now opens a match with the enemy team as one ruled column per player, most dangerous first: their win rate on the hero they play, weighted by how many games it rests on, with rank, main hero and a "Strong on hero" or "New on hero" mark. The build follows below; "Both teams" shows everyone in full.
- **A look of its own:** headings and headline numbers use Big Shoulders, a condensed face after 1920s city signs, shipped with the app (27 KB, no download at runtime). Headings that open numbers sit on a double "ledger" rule, and tiers run from polished brass (S) down to rust (D) and red (F) instead of borrowing the team colours.
- **Hero search in the pickers:** type a few letters above the hero grid in Builds and Matchups; Enter picks the first match.

- **Updates inside the app:** Deadlock Stats looks for a new version shortly after it starts and every six hours. When there is one, a button at the bottom of the sidebar installs it and restarts Deadlock Stats; Settings → Updates shows the state and checks on demand. Updates are signed, so only releases of this project are installed. This works from the first version that has it on, so 0.2.0 still needs the next installer by hand.
- **Matchups:** a new page under Meta picks counters. Click the enemy team (and your teammates, if you know them) and every other hero is ranked by its expected win rate against exactly this team, with a cell per enemy and teammate that shows how much that matchup moves it. Matchups with few matches count less, so a lucky handful of games does not top the list. A click opens the hero's build against the team.
- **Match details:** opening a match on the profile now shows how the souls lead moved over the match, how each lane stood at 9:00 (stomp, won, even, lost), and one player's numbers, every purchase with its time and every death with the killer and how fast it went. Click a hero portrait in the scoreboard to see that player's match instead. It all comes from the one request the scoreboard already made.
- **Rank history on the profile:** a chart shows the rank after each of the last 40 ranked matches, with the change over that time. Hover or arrow keys show the match behind each step.
- **One hero in focus on the profile:** click a hero under Most played heroes and the match list shows only that hero, with the player's numbers on it: win rate, KDA, souls and damage per minute, last hits, accuracy, crit shots and deaths per match.
- **`-condebug` with one click:** Settings and the setup can add the launch option in Steam. Steam only keeps the change while it is closed, so Deadlock Stats closes Steam (and Deadlock, after you agree), keeps a copy of Steam's `localconfig.vdf` in its own folder, adds `-condebug` to Deadlock's launch options and starts Steam again. Before, the log only existed when the game was started through the Deadlock Mod Manager or the option was set by hand.

- **Overlay hotkey:** `Ctrl+Shift+O` folds the overlay down to its title bar and out again. Settings has a field to change it or turn it off. The overlay also has a fold button.
- **Overlay at the top left:** the overlay first opens at the top left, below the game's top bar, and from then on where you last left it.
- **Build loader updates itself:** when Deadlock Stats brings a new version of the build loader, it replaces the installed mod by itself as soon as Deadlock is closed. Before, the mod stayed on the old version until you clicked Update in Settings. Deadlock Stats never installs the mod on its own and leaves it out once you remove it.
- **Builds menu:** Builds folds out in the sidebar into Build explorer, Best builds and High elo builds. The hero you pick carries over between the three.
- **Items under Meta:** Meta folds out into Heroes (the tier list) and Items. Items lists every shop item with win rate, win rate against items of the same price, how often it is bought and when, filtered by slot, price and name. A click shows which heroes buy it most and on which heroes it wins most and least. Both pages share the period and rank filters.
- **Overlay opens with the match:** when a match starts, the overlay opens by itself and closes again after the match. If you opened it yourself, it stays. You can turn this off in Settings.
- **Overlay only over the game:** in a match the overlay is only visible while Deadlock is the window in front. Tab out and it is gone, tab back and it is there again.
- **If ahead:** builds have a new optional group of items that win more than others of their price when bought before 10 minutes, like Trophy Collector on Drifter. Buy them when you have souls to spare. The copied in-game build has them as an optional category.
- **Lane items are the real starting items:** the Lane part of a build now lists the items most players buy first, in the order they buy them, instead of early items that only win because whoever can afford them early is already ahead. All phases now compare an item with items of the same price.
- **Tier lists as tiers:** Heroes and Items show rows S to F with the heroes or items as icons, so a whole list fits on about one screen. Heroes are tiered by their win rate, items by their win rate against items of the same price. The sortable table is one click away under List.
- **Published builds in detail:** Best builds and High elo builds open with Details into the whole build: the author's description and notes, every category with its items, notes and imbue targets, and the skill order the build sets.

### Changed

- **Live between matches:** the page rests until your next match, instead of repeating your last matches and the strongest heroes from Profile and Meta.
- **Back to your profile:** a second click on the open profile page in the sidebar leads from another player back to you.
- **A grade for every match:** S+ to D in the match list, against matches of your rank, so a good match shows even when it was lost. Wins and losses are a small coloured bar.
- **You against yourself:** win rate, KDA and souls per minute show the change against your matches before. Grey means it could be luck.
- **Less scrolling, less text:** Profile now has the pages Overview (with a small strengths chart and the players you play with most), Performance, Heroes and Deaths, Settings has General and Game. The build card has tabs for the build, counters, skill order, all items and published builds, and an opened match has tabs for the match, the map replay and a player. Explanations are gone or in tooltips.
- **Load button only when you need it:** the "Load Deadlock Stats build" button in the shop shows only while automatic loading is off. Changing the setting updates the build loader; the game shows it from its next start.
- **Matches load once:** a finished match's details are kept on disk (the newest 60, about 400 KB each), so opening it again, even after a restart, needs no request.
- **Privacy up front:** the README opens with what Deadlock Stats does not do: no Overwolf, no ads, no account, no tracking.
- **Builds opens on your hero:** the build explorer starts on the hero you are playing, or the one you played last, and shows the same build that Copy build puts in the game, with the filters at the top like on the Meta pages. The detailed tables follow below it, with the same phase names (Lane, Mid game, Late game).
- **Colour only where it decides:** win rates within a point of 50% stay uncoloured, and where the points above the usual win rate carry the decision (build items, Matchups, tier lists, enemies) only those points are coloured.
- **Less to read:** explanations moved behind "How to read this" and "Details", Settings shows one line per option, and Live says whether it is ready instead of always asking for `-condebug`. With the build loader installed, "Use it in game" says the build loads by itself instead of listing the paste steps.
- **Match details:** opening a match scrolls it into view, Esc closes it and puts you back on its row, and the scoreboard shows each player's six most expensive items at a readable size.
- **Profile:** the tiles say which period they cover (last 29 matches, all time), the form strip has a win/loss count, and Unranked says there is no ranked match yet.
- **Keyboard:** every clickable row (matches, heroes, best picks, player search) has a real button, so Tab reaches it.
- **Faster on weak PCs:** the Live header uses the 46 KB hero card instead of a 4096 × 2312 background image (about 38 MB less memory per hero), images load lazily and decode off the main thread, long tier lists skip rendering rows out of view, and loading placeholders pulse briefly instead of repainting forever.
- **Readability:** small text is at least 11 px and the faintest text colour passes the 4.5:1 contrast minimum.

- **Less scrolling in a normal window:** at the default 1200 × 780 the page headers are lower, the build explorer folds its hero grid away once your hero is picked, the profile keeps most played heroes and teammates beside the matches, and Settings shows the Deadlock and Deadlock Stats groups side by side.
- **Smaller windows:** below 1000 pixels the two-column pages stack into one column and the sidebar gets slimmer. On Meta the chosen hero stays in view while the tier list scrolls and the Matches column steps aside, the five profile tiles stay in one row, and Settings is split into Deadlock and Deadlock Stats.
- **Build pipeline:** the GitHub Actions run on Node 24 (checkout v7, setup-node v7, pnpm/action-setup v6, tauri-action v1).

### Fixed

- **Souls before the first troopers:** the comparison with your rank starts at 0:45, when souls can be earned. Before, it showed a minus right from the start.
- **"Unknown player" on the Live page:** names and ranks no longer wait behind slow statistics, and a name that is still loading shows as "…".
- **One hint instead of two:** pointing at a player opened a second, empty hint next to the right one.
- **Rank history:** the scale ends at Eternus 6 instead of naming a rank that does not exist.
- **Overlay while the match loads:** it no longer shows the souls from the hideout, and a missing rank or hero leaves no hole in the row.
- **Full screen:** Live and Settings now say when Deadlock runs in full screen, where no overlay can show.
- **Lists and hover hints were invisible on Windows:** clicking a filter such as "All ranks" seemed to do nothing. Both are now drawn inside the app window.
- **"No match running" after a reconnect:** when connecting failed or the connection dropped, Deadlock came back to the same match without naming it again, and the app lost the match, its players and the build. It now keeps the match until its lobby closes.
- **Normal matches shown as Street Brawl or bot matches:** the app guessed the mode from how many players had connected when you did. It now goes by the players in the game's HUD, which needs the build loader; without it the mode stays open until deadlock-api.com has the match, unless the log already counts more than eight players.
- **The player list from the game is used at once:** while the app waited for Valve's live broadcast (up to 80 seconds), it did not look at the list the build loader had already read. It now takes that list right away and then drops the request for the broadcast. A list that arrives before the app knows the match or your account is kept instead of lost, a rematch with the same players is recognised, and an error of one source no longer stops the next one.
- **Players whose hero is not known yet** were marked "New on hero", counted as known enemies and used for counter items. They now simply show without a hero until it is known.
- **Steam in another folder:** Deadlock Stats asks Windows where Steam is installed, so Deadlock is found outside of Program Files too.
- **Settings could be lost** when two changes were saved at the same moment, for example the overlay's position and a hotkey. Settings and matches are now written one at a time and never halfway.
- **Smaller fixes:** the overlay shows a changed hotkey right away; a failed installation of an update no longer reads "Could not check for updates"; the build loader's state follows a new game folder; refreshing the profile while offline no longer uses up the waiting time; player and hero names in other scripts stay whole.
- **"vs any team" on a build that was made against the enemy team:** when the build loader overwrites a build, the game takes the new items but keeps the old name. Builds are now named after the hero only, and the build loader (v25) renames those with an old name.
- **One app at a time (Windows):** starting Deadlock Stats while it already runs, for example minimized after sign-in, brings its window to the front. Before, a second app opened with its own overlay and its own recording.
- **Found in a full review:** the average rank of a team is counted right (it could be a rank too low); a name with digits in it can be searched for; a recording keeps its hero and mode when the match ends early; the overlay hotkey opens the overlay again after a match; the souls chart of a match shows each team's own numbers when you played for the second team; leaving a recording in full screen brings the window back; mute remembers the volume; a full player list replaces a half one; an offered update no longer disappears when a later check fails; new items without a name are readable; long item names fit in small windows.
- **Stutter while the overlay is open:** in our test the overlay could freeze a full-screen picture for 100 to 200 ms at a time, folded or not, because its window made Windows switch how it shows the game. It is now drawn differently. On some PCs it can still happen.
- **Heroes in the player list during the loading screen:** the players were there at once, but their heroes only about a minute later. The build loader now matches them as soon as the match intro shows.
- **A dropped frame every 30 seconds:** the build loader searched the game's whole HUD again and again, and each search held the game for 12 to 21 ms. Once both teams are known and the match is three minutes old, it no longer searches at all (v20).
- **The build loader costs the game far less:** it searched the whole HUD many times per second for the entire match. It now keeps what it found and leaves the shop alone once the build is loaded (v17; about 80 times fewer panels visited in a simulated HUD).
- **Restarting Deadlock during a match:** the enemy team was taken for the last match's and ignored, so the build could come minutes late. The app now recognises the same match.
- **Live player list stayed empty for whole matches:** Deadlock Stats asked for the match's broadcast as soon as the lobby was created, before the game had started. The API keeps that first broadcast address for an hour, and one taken that early never started. Deadlock Stats now waits until the game runs (30 seconds after it starts), and Live says so when Valve's broadcast is not ready yet.
- **Live player list stayed empty:** when the API's live broadcast was busy it reported "too many live queries" inside the stream, and Deadlock Stats read that as a match without players. It now shows the reason, waits a minute before the next try, and says when it has stopped trying. Load now tries again at any time.
- **Live player list stopped at 8 players:** while players load into a match, the log can count few enough of them to look like Street Brawl, and the roster counted as complete at 8. It is now checked again once the match shows its real size, and Deadlock Stats loads the missing players.
- **Target dummies as enemy team:** the top bar of the hideout or practice range showed target dummies, and Deadlock Stats briefly took them for the enemy team. They are now ignored.
- **Counters against the wrong team:** at the start of a match the game's top bar can still show the hideout's bot or the previous match, and Deadlock Stats took that as the enemy team. Teams seen there are now ignored for the new match.

- **Counters with the game in any language:** the game shows hero names in the language of the client, and Deadlock Stats only knew the English ones, so the enemy team stayed unknown until the live broadcast. Deadlock Stats now maps the names with the game's own translation files, and the build loader (version 12) also passes names in Cyrillic, Chinese, Japanese, Korean and Thai. Update the mod in Settings.

## 0.2.0 (2026-12-16)

The first release with installers: a setup for Windows, and .deb, .rpm and AppImage for Linux.

### New

- **Build loader (optional):** a small mod, installed and removed from Settings, adds a "Load Deadlock Stats build" button to the shop. In every match it loads the build for your hero into one Deadlock Stats build per hero as soon as you open the shop; older Deadlock Stats builds of that hero are deleted.
- **Counters before the first purchase:** the mod reads the enemy heroes from the game's top bar a few seconds after the match starts, so the build already counters the enemy team when you first open the shop. Without the mod, the enemy team still comes from the live broadcast.
- **Your clipboard stays yours:** the game only takes builds from the clipboard, so Deadlock Stats borrows it for about a second and then puts back what was on it. On Windows that includes images and files.
- **Setup on the first start:** game folder, the `-condebug` launch option, the build loader, and the start options, one step at a time. It can be run again from Settings.
- **Start with your computer:** Deadlock Stats can start minimized when you sign in.
- **High elo builds:** community builds from matches at Phantom and above, in their own tab.
- **Team dialog:** the Deadlock Stats team and contributors with their GitHub profile pictures.

### Fixed

- Seven heroes whose model folder differs from their name (Lady Geist, Abrams, McGinnis, Grey Talon, Mo & Krill, Ivy, Pocket) were not detected from the game log.
- Old build requests from before the app started are no longer answered.
