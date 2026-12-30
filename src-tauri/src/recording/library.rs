//! What is known about each video: one JSON file per video in the app's settings folder, the videos
//! themselves where the user wants them. Videos the user added from elsewhere are only pointed at.
//!
//! Automatic deletion only ever looks at recordings made by this app. Clips, added videos and
//! recordings marked "Keep" are never touched and do not count towards the limits.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const DAY_MS: u64 = 24 * 3600 * 1000;
/// A video counts as being watched for this long after its last piece was read.
const WATCHED: Duration = Duration::from_secs(600);
/// The page sends pictures of 480 pixels; ten times what those need.
const MAX_PICTURE: usize = 500_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Recording,
    Clip,
    /// The user's own video, for example from OBS.
    Added,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MarkerKind {
    /// Set by the player with the hotkey or on the page.
    Mark,
    /// These three are in recordings up to 0.3.5, at wrong times; the page leaves them out.
    Kill,
    Death,
    Assist,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    /// Seconds in the video.
    pub at: f64,
    pub kind: MarkerKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub id: String,
    pub kind: Kind,
    pub file: PathBuf,
    pub match_id: Option<u64>,
    pub hero_key: Option<String>,
    pub match_mode: Option<String>,
    /// Unix time in milliseconds of the first picture.
    pub started_at: u64,
    /// None while it is being recorded, or when the app was closed the hard way meanwhile.
    pub duration_s: Option<f64>,
    /// Pairs of seconds in the video and seconds on the match clock, from the build loader mod.
    #[serde(default)]
    pub clock: Vec<(f64, f64)>,
    /// Seconds the user moved the match markers by, or None.
    #[serde(default)]
    pub shift_s: Option<f64>,
    #[serde(default)]
    pub markers: Vec<Marker>,
    #[serde(default)]
    pub keep: bool,
    /// Seconds in the video inside the highlights the user hid from the suggested clips.
    #[serde(default)]
    pub hidden: Vec<f64>,
}

/// A video as the page gets it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    #[serde(flatten)]
    pub video: Video,
    pub size_bytes: u64,
    /// The file is not there: moved, deleted, or on a drive that is not connected.
    pub missing: bool,
    /// Unix time in milliseconds from which the age limit deletes it.
    pub deletes_at: Option<u64>,
    /// Whether there is a picture for the list (`set_picture`).
    pub picture: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Limits {
    pub count: Option<u32>,
    pub days: Option<u32>,
    pub gigabytes: Option<u32>,
}

/// The recordings the limits do away with. The newest one stays whatever its size.
fn to_delete(listed: &[Listed], limits: Limits, now_ms: u64) -> Vec<String> {
    let mut own: Vec<&Listed> =
        listed.iter().filter(|l| l.video.kind == Kind::Recording && !l.video.keep && !l.missing && l.video.duration_s.is_some()).collect();
    own.sort_by_key(|l| std::cmp::Reverse(l.video.started_at));
    let mut total = 0;
    let mut out = Vec::new();
    for (i, l) in own.iter().enumerate() {
        total += l.size_bytes;
        let too_many = limits.count.is_some_and(|n| i >= n.max(1) as usize);
        let too_old = limits.days.is_some_and(|d| l.video.started_at + u64::from(d) * DAY_MS < now_ms);
        let too_big = i > 0 && limits.gigabytes.is_some_and(|gb| total > u64::from(gb) * 1_000_000_000);
        if too_many || too_old || too_big {
            out.push(l.video.id.clone());
        }
    }
    out
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Cleanup {
    pub count: usize,
    pub bytes: u64,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

pub struct Library {
    dir: PathBuf,
    /// One change at a time; the recording adds markers while the page may mark it "Keep".
    gate: Mutex<()>,
    watched: Mutex<Option<(String, Instant)>>,
}

impl Library {
    pub fn new(config_dir: &Path) -> Self {
        Self { dir: config_dir.join("recordings"), gate: Mutex::new(()), watched: Mutex::new(None) }
    }

    /// Ids name files, and they also come from the page.
    fn entry(&self, id: &str) -> Result<PathBuf, String> {
        if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err("unknown video".into());
        }
        Ok(self.dir.join(format!("{id}.json")))
    }

    pub fn get(&self, id: &str) -> Result<Video, String> {
        let text = std::fs::read_to_string(self.entry(id)?).map_err(|_| "unknown video")?;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    }

    pub fn picture(&self, id: &str) -> Result<PathBuf, String> {
        Ok(self.entry(id)?.with_extension("jpg"))
    }

    /// Keeps a JPEG picture of the video for the list, taken by the page.
    pub fn set_picture(&self, id: &str, jpeg: &[u8]) -> Result<(), String> {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        self.get(id)?;
        if jpeg.len() > MAX_PICTURE || !jpeg.starts_with(&[0xff, 0xd8, 0xff]) {
            return Err("not a picture".into());
        }
        crate::settings::replace_file(&self.picture(id)?, jpeg).map_err(|e| e.to_string())
    }

    fn write(&self, video: &Video) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let text = serde_json::to_vec(video).map_err(|e| e.to_string())?;
        crate::settings::replace_file(&self.entry(&video.id)?, &text).map_err(|e| e.to_string())
    }

    /// Adds a video under a new id.
    pub fn add(&self, mut video: Video) -> Result<Video, String> {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        let base = now_ms();
        let id = (base..).map(|n| n.to_string()).find(|id| !self.dir.join(format!("{id}.json")).exists());
        video.id = id.unwrap_or_default();
        self.write(&video)?;
        Ok(video)
    }

    pub fn update(&self, id: &str, change: impl FnOnce(&mut Video)) -> Result<Video, String> {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        let mut video = self.get(id)?;
        change(&mut video);
        self.write(&video)?;
        Ok(video)
    }

    pub fn has_recordings(&self) -> bool {
        self.list(Limits::default()).iter().any(|l| l.video.kind == Kind::Recording)
    }

    pub fn list(&self, limits: Limits) -> Vec<Listed> {
        let Ok(entries) = std::fs::read_dir(&self.dir) else { return Vec::new() };
        let mut out: Vec<Listed> = entries
            .flatten()
            .filter_map(|e| Some(e.file_name().to_str()?.strip_suffix(".json")?.to_string()))
            .filter_map(|id| self.get(&id).ok())
            .map(|video| {
                let file = std::fs::metadata(&video.file).ok().filter(|m| m.is_file());
                let ages = video.kind == Kind::Recording && !video.keep;
                Listed {
                    size_bytes: file.as_ref().map_or(0, |m| m.len()),
                    missing: file.is_none(),
                    deletes_at: limits.days.filter(|_| ages).map(|d| video.started_at + u64::from(d) * DAY_MS),
                    picture: self.picture(&video.id).is_ok_and(|p| p.is_file()),
                    video,
                }
            })
            .collect();
        out.sort_by_key(|l| std::cmp::Reverse(l.video.started_at));
        out
    }

    /// Deletes a video for good. Of an added one only the entry goes, the file is the user's.
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        let video = self.get(id)?;
        if video.kind != Kind::Added {
            match std::fs::remove_file(&video.file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("could not delete the video: {e}")),
                _ => {}
            }
        }
        let _ = std::fs::remove_file(self.picture(id)?);
        std::fs::remove_file(self.entry(id)?).map_err(|e| e.to_string())
    }

    /// Called whenever a piece of the video goes to the page.
    pub fn watching(&self, id: &str) {
        *self.watched.lock().unwrap_or_else(|e| e.into_inner()) = Some((id.to_string(), Instant::now()));
    }

    fn is_watched(&self, id: &str) -> bool {
        self.watched.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|(w, at)| w == id && at.elapsed() < WATCHED)
    }

    pub fn preview(&self, limits: Limits) -> Cleanup {
        let listed = self.list(limits);
        let ids = to_delete(&listed, limits, now_ms());
        Cleanup { count: ids.len(), bytes: listed.iter().filter(|l| ids.contains(&l.video.id)).map(|l| l.size_bytes).sum() }
    }

    /// Applies the limits; the video being watched stays until the next time.
    pub fn clean_up(&self, limits: Limits) -> Cleanup {
        let listed = self.list(limits);
        let mut done = Cleanup::default();
        for id in to_delete(&listed, limits, now_ms()) {
            if self.is_watched(&id) {
                continue;
            }
            match self.delete(&id) {
                Ok(()) => {
                    done.count += 1;
                    done.bytes += listed.iter().find(|l| l.video.id == id).map_or(0, |l| l.size_bytes);
                }
                Err(e) => crate::log_line(format_args!("[recording] automatic deletion: {e}")),
            }
        }
        if done.count > 0 {
            crate::log_line(format_args!("[recording] deleted {} old recordings, {} MB", done.count, done.bytes / 1_000_000));
        }
        done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn video(name: &str, days_ago: u64, kind: Kind) -> Video {
        Video {
            id: name.into(),
            kind,
            file: PathBuf::from(name),
            match_id: None,
            hero_key: None,
            match_mode: None,
            started_at: now_ms() - days_ago * DAY_MS - 1000,
            duration_s: Some(60.0),
            clock: Vec::new(),
            shift_s: None,
            markers: Vec::new(),
            keep: false,
            hidden: Vec::new(),
        }
    }

    fn listed(name: &str, days_ago: u64, gigabytes: u64, change: impl FnOnce(&mut Listed)) -> Listed {
        let mut l = Listed { video: video(name, days_ago, Kind::Recording), size_bytes: gigabytes * 1_000_000_000, missing: false, deletes_at: None, picture: false };
        change(&mut l);
        l
    }

    #[test]
    fn limits_only_take_old_recordings_of_the_app() {
        let all = [
            listed("new", 0, 3, |_| {}),
            listed("clip", 90, 3, |l| l.video.kind = Kind::Clip),
            listed("obs", 90, 3, |l| l.video.kind = Kind::Added),
            listed("kept", 90, 3, |l| l.video.keep = true),
            listed("running", 90, 3, |l| l.video.duration_s = None),
            listed("mid", 5, 3, |_| {}),
            listed("old", 20, 3, |_| {}),
        ];
        let gone = |limits| to_delete(&all, limits, now_ms());
        assert!(gone(Limits::default()).is_empty());
        assert_eq!(gone(Limits { count: Some(2), ..Default::default() }), ["old"]);
        assert_eq!(gone(Limits { days: Some(14), ..Default::default() }), ["old"]);
        assert_eq!(gone(Limits { gigabytes: Some(7), ..Default::default() }), ["old"]);
        // The recording just made is not deleted because it alone is too big.
        assert_eq!(gone(Limits { gigabytes: Some(1), ..Default::default() }), ["mid", "old"]);
        assert_eq!(gone(Limits { count: Some(1), days: Some(14), gigabytes: None }), ["mid", "old"]);
    }

    #[test]
    fn deleting_leaves_the_users_own_files_alone() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-library-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let library = Library::new(&dir);
        let make = |name: &str, kind| {
            std::fs::write(dir.join(name), b"video").unwrap();
            library.add(Video { file: dir.join(name), ..video("", 30, kind) }).unwrap().id
        };
        let (own, added) = (make("own.mp4", Kind::Recording), make("obs.mp4", Kind::Added));
        assert_ne!(own, added);
        library.watching(&own);
        library.set_picture(&own, &[0xff, 0xd8, 0xff, 0]).unwrap();
        assert!(library.set_picture(&own, b"text").is_err());
        assert!(library.set_picture("../settings", &[0xff, 0xd8, 0xff]).is_err());
        let limits = Limits { days: Some(7), ..Default::default() };
        assert_eq!(library.list(limits).iter().filter(|l| l.picture).count(), 1);
        assert_eq!(library.preview(limits).count, 1);
        assert_eq!(library.clean_up(limits).count, 0, "it is being watched");
        library.watching(&added);
        assert_eq!(library.clean_up(limits).count, 1);
        assert!(!dir.join("own.mp4").exists());
        assert!(!library.picture(&own).unwrap().exists());
        library.delete(&added).unwrap();
        assert!(dir.join("obs.mp4").exists());
        assert!(library.list(limits).is_empty());
        assert!(library.get("../settings").is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
