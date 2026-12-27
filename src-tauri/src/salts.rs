//! The download key ("salts") of the player's own finished matches.
//!
//! deadlock-api.com needs a match's server number and salts to download it from Valve. After a
//! match Deadlock asks Valve for them itself and keeps the answer on its heap. This module looks
//! for that one 48-byte answer and hands it to deadlock-api.com, which otherwise gets to the
//! match hours later.
//!
//! The limits (see the Hard Rules in AGENTS.md): Deadlock is only ever read, never during a
//! match, only for a match that just ended, and nothing but its answer is kept or sent.
//!
//! The layout of the answer and the way to read it are ported from deadlock-api-ingest
//! (<https://github.com/deadlock-api/deadlock-api-ingest>, `src/game_memory`), MIT License,
//! Copyright (c) 2025 Deadlock API. That tool reads every five minutes and finds the match in
//! the game's history; here console.log already names the match and its times.

use serde::Serialize;

/// Twelve 32-bit words: a vtable pointer (2), internal metadata (2), has-bits, cached size, then
/// the fields: result, replay salt, metadata salt, valid through, server, processing through.
const REPLY_SIZE: usize = 48;
/// The heap aligns the answer to 16 bytes.
const REPLY_ALIGN: usize = 16;
/// Valve keeps a replay for three weeks from the match's start.
const VALID_AFTER_START_S: u64 = 21 * 24 * 3600;
const PROCESSED_AFTER_END_S: u64 = 20 * 60;
/// The log's start is 0 to 3 s off the real one (23 matches, 2026-12-27).
const START_TOLERANCE_S: u64 = 10;
/// The lobby closes 49 to 148 s after the match ended (same matches).
const LOBBY_OPEN_S: u64 = 10 * 60;

/// A finished match of the player, with its times from console.log.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Wanted {
    pub match_id: u64,
    pub started_at: u64,
    pub ended_at: u64,
}

/// What deadlock-api.com's salts endpoint takes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Salts {
    pub match_id: u64,
    cluster_id: u32,
    metadata_salt: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    replay_salt: Option<u32>,
    /// Names the app, not the player.
    username: &'static str,
}

/// The answers for `wanted` in `bytes`, which were read at an address aligned like the heap.
#[cfg_attr(not(windows), allow(dead_code))]
fn find(bytes: &[u8], wanted: &[Wanted]) -> Vec<Salts> {
    (0..bytes.len().saturating_sub(REPLY_SIZE - 1))
        .step_by(REPLY_ALIGN)
        .filter_map(|at| salts_at(bytes[at..].first_chunk()?, wanted))
        .collect()
}

fn salts_at(reply: &[u8; REPLY_SIZE], wanted: &[Wanted]) -> Option<Salts> {
    let word = |i: usize| u32::from_le_bytes(reply.as_chunks().0[i]);
    // Internal metadata and cached size are zero, the result is 1 (success).
    if word(6) != 1 || word(2) != 0 || word(3) != 0 || word(5) != 0 {
        return None;
    }
    // All fields are set, or all but the replay salt, which Valve leaves out for some matches.
    let (replay_salt, metadata_salt, cluster_id) = (word(7), word(8), word(10));
    let has_replay_salt = match word(4) {
        0b11_1111 => true,
        0b11_1101 if replay_salt == 0 => false,
        _ => return None,
    };
    if !(1..=0x7fff).contains(&word(1)) || metadata_salt == 0 || !(1..=4000).contains(&cluster_id) {
        return None;
    }
    let start = u64::from(word(9)).checked_sub(VALID_AFTER_START_S)?;
    let end = u64::from(word(11)).checked_sub(PROCESSED_AFTER_END_S)?;
    let of = wanted.iter().find(|m| {
        m.started_at.abs_diff(start) <= START_TOLERANCE_S && end > start && (end..=end + LOBBY_OPEN_S).contains(&m.ended_at)
    })?;
    Some(Salts {
        match_id: of.match_id,
        cluster_id,
        metadata_salt,
        replay_salt: has_replay_salt.then_some(replay_salt),
        username: "deadlock-stats",
    })
}

/// Reads the running Deadlock once for the answers to `wanted`, unless they ended before it was
/// started: the answers go when it closes. `may_read` is asked before every piece; as soon as it
/// says no, for example because a match begins, the reading ends with None.
#[cfg(windows)]
pub fn read_game(wanted: &[Wanted], may_read: impl Fn() -> bool) -> Result<Option<Vec<Salts>>, String> {
    game::read(game::process_id().ok_or("Deadlock has no window")?, wanted, may_read)
}

#[cfg(not(windows))]
pub fn read_game(_wanted: &[Wanted], _may_read: impl Fn() -> bool) -> Result<Option<Vec<Salts>>, String> {
    Err("only on Windows".into())
}

#[cfg(windows)]
mod game {
    use super::{REPLY_SIZE, Salts, Wanted, find};
    use std::ffi::c_void;
    use std::time::Duration;
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
    use windows::Win32::System::Diagnostics::Debug::ReadProcessMemory;
    use windows::Win32::System::Memory::{MEM_COMMIT, MEM_PRIVATE, MEMORY_BASIC_INFORMATION, PAGE_READWRITE, VirtualQueryEx};
    use windows::Win32::System::ProcessStatus::{K32QueryWorkingSetEx, PSAPI_WORKING_SET_EX_INFORMATION};
    use windows::Win32::System::Threading::{
        GetCurrentThread, GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ,
        QueryFullProcessImageNameW, SetThreadPriority, THREAD_PRIORITY_LOWEST, THREAD_PRIORITY_NORMAL,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    use windows::core::PWSTR;

    /// Larger private regions hold textures and meshes.
    const MAX_REGION: usize = 1 << 30;
    const PAGE: usize = 4096;
    /// Small pieces, each with a pause after it, so the game never waits for the reading.
    const PIECE: usize = 1 << 20;
    const PAUSE: Duration = Duration::from_millis(1);
    /// Pieces overlap by a page, so an answer is never cut in two.
    const OVERLAP: usize = PAGE;
    const _: () = assert!(OVERLAP > REPLY_SIZE);
    /// 1 January 1970 in Windows' time, which counts 100 ns from 1601.
    const UNIX_EPOCH: u64 = 116_444_736_000_000_000;

    /// Deadlock's process, from its window: no other program is started to find it.
    pub fn process_id() -> Option<u32> {
        let window = crate::background::game_window()?;
        let mut process_id = 0;
        // SAFETY: a window that is gone leaves the id at 0.
        unsafe { GetWindowThreadProcessId(window, Some(&mut process_id)) };
        // Another program's window may have the same title; that one is never read.
        Process::open(process_id).ok()?.is_deadlock().then_some(process_id)
    }

    /// Lets every other thread go first while it lives.
    struct Humble;

    impl Humble {
        fn new() -> Self {
            // SAFETY: the pseudo handle always means the calling thread.
            let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_LOWEST) };
            Self
        }
    }

    impl Drop for Humble {
        fn drop(&mut self) {
            // SAFETY: as above; the thread goes back to a pool.
            let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_NORMAL) };
        }
    }

    #[derive(Clone, Copy)]
    struct Region {
        base: usize,
        size: usize,
    }

    /// Deadlock, opened with the rights to ask and to read, and no others.
    struct Process(HANDLE);

    impl Drop for Process {
        fn drop(&mut self) {
            // SAFETY: the handle came from OpenProcess and is closed only here.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }

    impl Process {
        fn open(process_id: u32) -> Result<Self, String> {
            // SAFETY: plain values in, a handle this struct owns out.
            unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, process_id) }
                .map(Self)
                .map_err(|e| format!("opening Deadlock: {}", e.message()))
        }

        fn is_deadlock(&self) -> bool {
            let mut path = [0_u16; 1024];
            let mut len = path.len() as u32;
            // SAFETY: the buffer is writable for `len` units; the call sets `len` to what it wrote.
            let asked = unsafe { QueryFullProcessImageNameW(self.0, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut len) };
            asked.is_ok() && String::from_utf16_lossy(&path[..len as usize]).to_lowercase().ends_with("\\deadlock.exe")
        }

        /// When it was started, in Unix seconds.
        fn started_at(&self) -> Option<u64> {
            let (mut created, mut other) = (FILETIME::default(), [FILETIME::default(); 3]);
            let [exit, kernel, user] = &mut other;
            // SAFETY: all four are writable.
            unsafe { GetProcessTimes(self.0, &mut created, exit, kernel, user) }.ok()?;
            let ticks = u64::from(created.dwHighDateTime) << 32 | u64::from(created.dwLowDateTime);
            Some(ticks.checked_sub(UNIX_EPOCH)? / 10_000_000)
        }

        /// The writable private memory, where the heap is.
        fn heap(&self) -> Vec<Region> {
            let mut out = Vec::new();
            let mut address = 0_usize;
            loop {
                let mut info = MEMORY_BASIC_INFORMATION::default();
                // SAFETY: `info` is writable and of the size passed; the address is only looked up.
                let written = unsafe { VirtualQueryEx(self.0, Some(address as *const c_void), &mut info, size_of::<MEMORY_BASIC_INFORMATION>()) };
                if written == 0 {
                    return out;
                }
                let (base, size) = (info.BaseAddress as usize, info.RegionSize);
                if info.State == MEM_COMMIT && info.Type == MEM_PRIVATE && info.Protect == PAGE_READWRITE && size <= MAX_REGION {
                    out.push(Region { base, size });
                }
                match base.checked_add(size) {
                    Some(next) if next > address => address = next,
                    _ => return out,
                }
            }
        }

        /// The parts of `region` that are in RAM: reading the others would fetch them from disk.
        fn in_ram(&self, region: Region) -> Vec<Region> {
            let mut pages: Vec<_> = (region.base..region.base + region.size)
                .step_by(PAGE)
                .map(|page| PSAPI_WORKING_SET_EX_INFORMATION { VirtualAddress: page as *mut c_void, ..Default::default() })
                .collect();
            // SAFETY: `pages` is writable and of the size passed; Windows fills in the attributes.
            let asked = unsafe { K32QueryWorkingSetEx(self.0, pages.as_mut_ptr().cast(), size_of_val(pages.as_slice()) as u32) };
            if !asked.as_bool() {
                return vec![region];
            }
            let mut out: Vec<Region> = Vec::new();
            for page in &pages {
                // SAFETY: both sides of the union are plain bits. The lowest one means "in RAM".
                if unsafe { page.VirtualAttributes.Flags } & 1 == 0 {
                    continue;
                }
                let base = page.VirtualAddress as usize;
                match out.last_mut() {
                    Some(last) if last.base + last.size == base => last.size += PAGE,
                    _ => out.push(Region { base, size: PAGE }),
                }
            }
            out
        }

        /// Reads at `address`; 0 when the memory is gone.
        fn read(&self, address: usize, into: &mut [u8]) -> usize {
            let mut read = 0;
            // SAFETY: `into` is writable for its length. A partial copy is an error that still sets `read`.
            let _ = unsafe { ReadProcessMemory(self.0, address as *const c_void, into.as_mut_ptr().cast(), into.len(), Some(&mut read)) };
            read.min(into.len())
        }
    }

    pub fn read(process_id: u32, wanted: &[Wanted], may_read: impl Fn() -> bool) -> Result<Option<Vec<Salts>>, String> {
        if !may_read() {
            return Ok(None);
        }
        let game = Process::open(process_id)?;
        let since = game.started_at().unwrap_or(0);
        let wanted: Vec<Wanted> = wanted.iter().filter(|m| m.ended_at > since).copied().collect();
        if wanted.is_empty() {
            return Ok(Some(Vec::new()));
        }
        let _humble = Humble::new();
        let mut found: Vec<Salts> = Vec::new();
        let mut buffer = vec![0; PIECE + OVERLAP];
        for region in game.heap() {
            for offset in (0..region.size).step_by(PIECE) {
                if !may_read() {
                    return Ok(None);
                }
                let piece = Region { base: region.base + offset, size: (PIECE + OVERLAP).min(region.size - offset) };
                for part in game.in_ram(piece) {
                    let read = game.read(part.base, &mut buffer[..part.size]);
                    for salts in find(&buffer[..read], &wanted) {
                        if !found.iter().any(|known| known.match_id == salts.match_id) {
                            found.push(salts);
                        }
                    }
                }
                if found.len() == wanted.len() {
                    return Ok(Some(found));
                }
                std::thread::sleep(PAUSE);
            }
        }
        Ok(Some(found))
    }

    #[cfg(test)]
    mod tests {
        use super::super::tests::{WANTED, reply_for};
        use super::*;
        use std::cell::Cell;

        #[repr(align(16))]
        struct Aligned([u8; REPLY_SIZE]);

        #[test]
        fn finds_the_answer_in_a_running_process_and_stops_when_told() {
            // A match that ends after this process began.
            let now = crate::matches::now_s();
            let wanted = Wanted { match_id: 7, started_at: now, ended_at: now + 1660 };
            let answer = reply_for(now, 1596);
            let kept = Box::new(Aligned(answer));
            let own = std::process::id();
            assert!(!Process::open(own).unwrap().is_deadlock());
            let found = read(own, &[wanted, WANTED], || true).unwrap().unwrap();
            assert_eq!(found.iter().map(|s| s.match_id).collect::<Vec<_>>(), [7], "WANTED is over since long before");
            assert_eq!(std::hint::black_box(&kept).0, answer);

            let asked = Cell::new(0);
            let stopped = read(own, &[Wanted { match_id: 1, started_at: now + 9000, ended_at: now + 9999 }], || {
                asked.set(asked.get() + 1);
                asked.get() < 3
            });
            assert_eq!(stopped, Ok(None));
            assert_eq!(asked.get(), 3, "nothing is read after the no");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Match 117936520, which started at 1792150476 and ran 1596 s; its lobby closes a minute later.
    pub const WANTED: Wanted = Wanted { match_id: 117_936_520, started_at: 1_792_150_478, ended_at: 1_792_150_476 + 1596 + 60 };

    fn bytes(words: [u32; 12]) -> [u8; REPLY_SIZE] {
        let mut out = [0; REPLY_SIZE];
        for (to, word) in out.as_chunks_mut::<4>().0.iter_mut().zip(words) {
            *to = word.to_le_bytes();
        }
        out
    }

    /// The answer for that match as deadlock-api-ingest read it from the live game.
    const LIVE: [u32; 12] = [603_464_808, 32763, 0, 0, 0b11_1111, 0, 1, 1_330_069_048, 1_285_305_573, 1_793_964_876, 118, 1_792_153_272];

    fn live_reply() -> [u8; REPLY_SIZE] {
        bytes(LIVE)
    }

    /// The same answer for a match with this start and length.
    #[cfg(windows)]
    pub fn reply_for(start: u64, duration: u64) -> [u8; REPLY_SIZE] {
        let mut words = LIVE;
        words[9] = (start + VALID_AFTER_START_S) as u32;
        words[11] = (start + duration + PROCESSED_AFTER_END_S) as u32;
        bytes(words)
    }

    #[test]
    fn reads_the_answer_of_the_wanted_match() {
        let mut memory = vec![0xAB; 32];
        memory.extend(live_reply());
        memory.extend([0; 7]);
        let found = find(&memory, &[WANTED]);
        assert_eq!(
            serde_json::to_value(&found).unwrap(),
            serde_json::json!([{ "match_id": 117_936_520, "cluster_id": 118, "metadata_salt": 1_285_305_573, "replay_salt": 1_330_069_048, "username": "deadlock-stats" }])
        );
        assert!(find(&memory[..32 + REPLY_SIZE - 1], &[WANTED]).is_empty(), "cut off");
    }

    #[test]
    fn a_missing_replay_salt_is_left_out() {
        let mut words = LIVE;
        (words[4], words[7]) = (0b11_1101, 0);
        let sent = serde_json::to_value(find(&bytes(words), &[WANTED])).unwrap();
        assert_eq!(sent[0]["metadata_salt"], 1_285_305_573);
        assert!(sent[0].get("replay_salt").is_none());
    }

    #[test]
    fn answers_of_other_matches_and_failed_ones_are_not_taken() {
        let other = |change: fn(&mut Wanted)| {
            let mut wanted = WANTED;
            change(&mut wanted);
            find(&live_reply(), &[wanted]).len()
        };
        assert_eq!(other(|m| m.started_at += 60), 0);
        assert_eq!(other(|m| m.ended_at -= 120), 0);
        assert_eq!(other(|m| m.ended_at += 3600), 0);
        // No pointer, no success, no metadata salt, no server.
        for (word, value) in [(1, 0), (6, 7), (8, 0), (10, 0), (4, 0b11_1011)] {
            let mut words = LIVE;
            words[word] = value;
            assert!(find(&bytes(words), &[WANTED]).is_empty(), "word {word}");
        }
    }
}
