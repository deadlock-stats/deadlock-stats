//! The sound of a recording: what the game plays (or everything the PC plays) and, if wanted, the
//! microphone, mixed into one track. Windows hands the sound out through its mixer. For the game
//! alone it takes the game's process id; Windows does the rest, nothing here opens the process.
//!
//! Each source says when a piece of sound was heard, so it lands at the right place in the video
//! even after silence, for which Windows hands out nothing.
//!
//! Of a single program's sound Windows keeps only the last 30 ms, however much is asked for, and drops
//! the rest. So a thread of its own fetches it, whatever the pictures are doing.

use super::capture::Writer;
use super::{Options, Sound};
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{E_NOINTERFACE, E_POINTER, S_OK};
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{BLOB, CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_HIGHEST};
use windows::Win32::System::Variant::VT_BLOB;
use windows::core::{GUID, HRESULT, IUnknown, Interface, Result};

const RATE: u64 = 48_000;
/// Sound is written this long after it was heard, so every source has delivered by then.
const DELAY: u64 = RATE / 5;
/// Smaller gaps are jitter of the time stamps, larger ones silence.
const JITTER: u64 = RATE / 50;
/// Pieces shorter than this wait for the next round.
const SMALLEST: u64 = RATE / 25;
const REOPEN: Duration = Duration::from_secs(3);
/// Well below the 30 ms after which a program's sound is lost.
const FETCH_EVERY: Duration = Duration::from_millis(5);

/// Time in 100 ns units of the clock Windows stamps sound with.
fn clock() -> u64 {
    let (mut now, mut frequency) = (0i64, 1i64);
    // SAFETY: both write to locals and cannot fail since Windows XP.
    unsafe {
        let _ = QueryPerformanceCounter(&mut now);
        let _ = QueryPerformanceFrequency(&mut frequency);
    }
    (i128::from(now) * 10_000_000 / i128::from(frequency)) as u64
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum What {
    Game(u32),
    Everything,
    Microphone,
}

/// What a source has delivered.
struct Track {
    what: What,
    error: Option<String>,
    /// Stereo frames from `Heard::written` on.
    waiting: Vec<[f32; 2]>,
    heard: bool,
}

struct Heard {
    tracks: Vec<Track>,
    /// The first frame that is not in the file yet.
    written: u64,
}

fn lock(heard: &Mutex<Heard>) -> MutexGuard<'_, Heard> {
    heard.lock().unwrap_or_else(|e| e.into_inner())
}

impl Track {
    /// Takes what Windows has and places it by its time stamp.
    fn collect(&mut self, capture: &IAudioCaptureClient, start: u64, written: u64) -> Result<()> {
        loop {
            let (mut data, mut frames, mut flags, mut stamp) = (std::ptr::null_mut(), 0, 0, 0);
            // SAFETY: the buffer is read within its length and then given back.
            unsafe {
                if capture.GetNextPacketSize()? == 0 {
                    return Ok(());
                }
                capture.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut stamp))?;
                let at = (stamp.saturating_sub(start) as u128 * u128::from(RATE) / 10_000_000) as u64;
                let mut end = written + self.waiting.len() as u64;
                // Without a usable stamp it simply follows.
                if stamp > start && at > end + JITTER && at < end + RATE * 60 {
                    self.waiting.resize((at - written) as usize, [0.0; 2]);
                    end = at;
                }
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                let from_before = stamp != 0 && stamp + 10_000_000 / 100 < start && end == 0;
                if silent || data.is_null() {
                    self.waiting.resize(self.waiting.len() + frames as usize, [0.0; 2]);
                } else if !from_before {
                    self.heard = true;
                    self.waiting.extend_from_slice(std::slice::from_raw_parts(data.cast::<[f32; 2]>(), frames as usize));
                }
                capture.ReleaseBuffer(frames)?;
            }
        }
    }
}

/// Fetches the sound of all sources until `stop`; the thread of the mixer.
fn fetch(sources: &[What], heard: &Mutex<Heard>, start: u64, stop: &AtomicBool) {
    let reopen = |i: usize| match open(sources[i]) {
        Ok(client) => {
            lock(heard).tracks[i].error = None;
            Some(client)
        }
        Err(e) => {
            lock(heard).tracks[i].error = Some(e.to_string());
            None
        }
    };
    let mut clients: Vec<_> = (0..sources.len()).map(|i| (reopen(i), Instant::now())).collect();
    while !stop.load(Ordering::Relaxed) {
        for (i, (client, tried)) in clients.iter_mut().enumerate() {
            if let Some((_, capture)) = client {
                let mut heard = lock(heard);
                let written = heard.written;
                if let Err(e) = heard.tracks[i].collect(capture, start, written) {
                    // The device is gone, for example the headset was unplugged.
                    heard.tracks[i].error = Some(e.to_string());
                    (*client, *tried) = (None, Instant::now());
                }
            } else if tried.elapsed() > REOPEN {
                (*client, *tried) = (reopen(i), Instant::now());
            }
        }
        std::thread::sleep(FETCH_EVERY);
    }
}

pub struct Mixer {
    heard: Arc<Mutex<Heard>>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    began: Instant,
}

impl Drop for Mixer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Mixer {
    pub fn new(options: &Options, process_id: u32, began: Instant) -> Self {
        let mut sources = Vec::new();
        match options.sound {
            Sound::Game => sources.push(What::Game(process_id)),
            Sound::Everything => sources.push(What::Everything),
            Sound::Off => {}
        }
        if options.microphone {
            sources.push(What::Microphone);
        }
        let start = clock() - (began.elapsed().as_nanos() / 100) as u64;
        let tracks = sources.iter().map(|what| Track { what: *what, error: None, waiting: Vec::new(), heard: false }).collect();
        let heard = Arc::new(Mutex::new(Heard { tracks, written: 0 }));
        let stop = Arc::new(AtomicBool::new(false));
        let thread = (!sources.is_empty()).then(|| {
            let (heard, stop) = (heard.clone(), stop.clone());
            std::thread::spawn(move || {
                // SAFETY: paired with the call below, after everything opened here is gone.
                let ready = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
                // SAFETY: the handle of this thread is always valid.
                let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST) };
                fetch(&sources, &heard, start, &stop);
                if ready {
                    // SAFETY: see above.
                    unsafe { CoUninitialize() };
                }
            })
        });
        Self { heard, stop, thread, began }
    }

    /// Moves what was heard into the file. While the game is not in front it stays silent.
    pub fn pump(&mut self, writer: &Writer, in_front: bool) -> Result<()> {
        if self.thread.is_none() {
            return Ok(());
        }
        let now = (self.began.elapsed().as_nanos() * u128::from(RATE) / 1_000_000_000) as u64;
        let until = now.saturating_sub(DELAY);
        let mut heard = lock(&self.heard);
        let written = heard.written;
        if until < written + SMALLEST {
            return Ok(());
        }
        let frames = (until - written) as usize;
        let mut mix = vec![[0f32; 2]; frames];
        for track in &mut heard.tracks {
            let ready = track.waiting.len().min(frames);
            if in_front {
                for (to, from) in mix.iter_mut().zip(&track.waiting[..ready]) {
                    to[0] += from[0];
                    to[1] += from[1];
                }
            }
            track.waiting.drain(..ready);
        }
        heard.written = until;
        // The encoder may take its time; the sound goes on meanwhile.
        drop(heard);
        let pcm: Vec<i16> = mix.iter().flatten().map(|v| (v.clamp(-1.0, 1.0) * 32767.0) as i16).collect();
        writer.sound(written, &pcm)
    }

    /// How the sources went, for the log.
    pub fn describe(&self) -> String {
        if self.thread.is_none() {
            return "off".into();
        }
        let one = |s: &Track| match (&s.error, s.heard) {
            (Some(e), _) => format!("{:?} failed ({e})", s.what),
            (None, true) => format!("{:?} ok", s.what),
            (None, false) => format!("{:?} silent", s.what),
        };
        lock(&self.heard).tracks.iter().map(one).collect::<Vec<_>>().join(", ")
    }
}

fn open(what: What) -> Result<(IAudioClient, IAudioCaptureClient)> {
    let block = 8;
    // `WAVE_FORMAT_IEEE_FLOAT`
    let format = WAVEFORMATEX { wFormatTag: 3, nChannels: 2, nSamplesPerSec: RATE as u32, nAvgBytesPerSec: RATE as u32 * 8, nBlockAlign: block, wBitsPerSample: 32, cbSize: 0 };
    let convert = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    // SAFETY: calls on objects created here; `format` is read during the call.
    unsafe {
        let (client, flags) = match what {
            What::Game(process_id) => (game_client(process_id)?, AUDCLNT_STREAMFLAGS_LOOPBACK | convert),
            _ => {
                let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let microphone = what == What::Microphone;
                let device = devices.GetDefaultAudioEndpoint(if microphone { eCapture } else { eRender }, eConsole)?;
                (device.Activate(CLSCTX_ALL, None)?, if microphone { convert } else { AUDCLNT_STREAMFLAGS_LOOPBACK | convert })
            }
        };
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 10_000_000, 0, &format, None)?;
        let capture = client.GetService()?;
        client.Start()?;
        Ok((client, capture))
    }
}

/// The mixer's output of one process and what it started. Windows finds the process by its id.
fn game_client(process_id: u32) -> Result<IAudioClient> {
    let mut parameters = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: process_id,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };
    let mut variant = PROPVARIANT::default();
    let (done, answer) = mpsc::channel();
    // SAFETY: the variant points at `parameters`, which outlives the wait below, and is not cleared
    // because the memory is not the variant's. The handler keeps itself alive by its count.
    unsafe {
        let inner = &mut *variant.Anonymous.Anonymous;
        inner.vt = VT_BLOB;
        inner.Anonymous.blob = BLOB { cbSize: size_of_val(&parameters) as u32, pBlobData: (&raw mut parameters).cast() };
        let handler = Handler::create(done);
        let started = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, &IAudioClient::IID, Some(&variant), &handler);
        std::mem::forget(variant);
        let operation = started?;
        // The parameters must not go while Windows may still read them.
        let _ = answer.recv();
        let (mut result, mut client) = (HRESULT(0), None);
        operation.GetActivateResult(&mut result, &mut client)?;
        result.ok()?;
        client.ok_or(windows::core::Error::empty())?.cast()
    }
}

/// Told by Windows when the mixer's output is ready. Written out by hand: the macro for it needs one
/// more package.
#[repr(C)]
struct Handler {
    functions: &'static IActivateAudioInterfaceCompletionHandler_Vtbl,
    count: AtomicU32,
    done: mpsc::Sender<()>,
}

/// `IAgileObject`: may be called from any thread. Windows insists on it here.
const AGILE: GUID = GUID::from_u128(0x94ea2b94_e9cc_49e0_c0ff_ee64ca8f5b90);

impl Handler {
    const FUNCTIONS: IActivateAudioInterfaceCompletionHandler_Vtbl = IActivateAudioInterfaceCompletionHandler_Vtbl {
        base__: windows::core::IUnknown_Vtbl { QueryInterface: Self::query, AddRef: Self::add, Release: Self::release },
        ActivateCompleted: Self::completed,
    };

    fn create(done: mpsc::Sender<()>) -> IActivateAudioInterfaceCompletionHandler {
        let handler = Box::new(Self { functions: &Self::FUNCTIONS, count: AtomicU32::new(1), done });
        // SAFETY: the box starts with the function table, as COM expects, and is freed by `release`.
        unsafe { IActivateAudioInterfaceCompletionHandler::from_raw(Box::into_raw(handler).cast()) }
    }

    unsafe extern "system" fn query(this: *mut c_void, iid: *const GUID, out: *mut *mut c_void) -> HRESULT {
        // SAFETY: COM passes this object and valid pointers.
        unsafe {
            if iid.is_null() || out.is_null() {
                return E_POINTER;
            }
            if ![IUnknown::IID, IActivateAudioInterfaceCompletionHandler::IID, AGILE].contains(&*iid) {
                *out = std::ptr::null_mut();
                return E_NOINTERFACE;
            }
            Self::add(this);
            *out = this;
            S_OK
        }
    }

    unsafe extern "system" fn add(this: *mut c_void) -> u32 {
        // SAFETY: COM passes this object.
        unsafe { (*this.cast::<Self>()).count.fetch_add(1, Ordering::Relaxed) + 1 }
    }

    unsafe extern "system" fn release(this: *mut c_void) -> u32 {
        // SAFETY: COM passes this object; the last reference frees it.
        unsafe {
            let left = (*this.cast::<Self>()).count.fetch_sub(1, Ordering::AcqRel) - 1;
            if left == 0 {
                drop(Box::from_raw(this.cast::<Self>()));
            }
            left
        }
    }

    unsafe extern "system" fn completed(this: *mut c_void, _operation: *mut c_void) -> HRESULT {
        // SAFETY: COM passes this object.
        let _ = unsafe { (*this.cast::<Self>()).done.send(()) };
        S_OK
    }
}
