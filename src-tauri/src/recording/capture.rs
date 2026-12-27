//! Recording on Windows: the picture of the monitor comes from Windows (DXGI desktop duplication),
//! the graphics card scales it, turns it into video and encodes it (Media Foundation), and the
//! sound comes from the Windows mixer (`sound`). The game process is never opened or touched; the
//! only things known about it are its window handle and process id, which Windows hands to anyone.
//!
//! Everything runs on one thread. While Deadlock is not in front nothing is captured: the last
//! picture stays and the sound is silent, so the clock of the video keeps going.

use super::{Options, Sound, Summary};
use super::sound::Mixer;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_RATIONAL;
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::Graphics::Gdi::{ClientToScreen, HMONITOR, MONITOR_DEFAULTTONEAREST, MonitorFromWindow};
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::Media::{timeBeginPeriod, timeEndPeriod};
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_ABOVE_NORMAL};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, GetForegroundWindow, IsWindow};
use windows::core::{GUID, HSTRING, Interface, Result};

/// 100 ns units, as Media Foundation counts.
const SECOND: i64 = 10_000_000;
/// While the picture stands still it is repeated this often, so the file keeps growing evenly.
const REPEAT: Duration = Duration::from_millis(500);
/// How long a look waits for a new picture, less than one frame of the video.
const WAIT_MS: u32 = 5;
/// How long to wait before asking for the monitor's picture again after Windows took it away.
const RETRY: Duration = Duration::from_millis(250);
/// Pictures on their way to the encoder. When all are in use, one is dropped instead of waiting.
const PICTURES: u32 = 12;
/// A full picture this often: the precision of clips and of jumping in the video.
const KEY_EVERY_S: u32 = 2;

fn pack(a: u32, b: u32) -> u64 {
    u64::from(a) << 32 | u64::from(b)
}

/// The part of the monitor that belongs to the game, in the monitor's pixels.
fn game_area(window: HWND, monitor: RECT) -> Option<RECT> {
    let mut client = RECT::default();
    let mut corner = POINT::default();
    // SAFETY: the handle may be stale, then the calls fail; both write to locals.
    unsafe {
        GetClientRect(window, &mut client).ok()?;
        ClientToScreen(window, &mut corner).ok().ok()?;
    }
    let (w, h) = (monitor.right - monitor.left, monitor.bottom - monitor.top);
    let left = (corner.x - monitor.left).clamp(0, w);
    let top = (corner.y - monitor.top).clamp(0, h);
    let area = RECT { left, top, right: (left + client.right).min(w), bottom: (top + client.bottom).min(h) };
    (area.right - area.left >= 64 && area.bottom - area.top >= 64).then_some(area)
}

/// The size of the video: the game's shape, never larger than the game, both sides even.
pub fn video_size(width: u32, height: u32, max_height: Option<u32>) -> (u32, u32) {
    let h = max_height.map_or(height, |m| m.min(height)).max(2);
    let w = (u64::from(width) * u64::from(h) / u64::from(height.max(1))) as u32;
    // H.264 hardware ends at 4096 pixels.
    if w > 4096 {
        return (4096, ((u64::from(height) * 4096 / u64::from(width)) as u32) & !1);
    }
    (w.max(2) & !1, h & !1)
}

/// Where `area` lands in the video without being stretched.
fn letterbox(area: RECT, (w, h): (u32, u32)) -> RECT {
    let (aw, ah) = (i64::from(area.right - area.left), i64::from(area.bottom - area.top));
    let (w, h) = (i64::from(w), i64::from(h));
    let (dw, dh) = if aw * h > ah * w { (w, ah * w / aw) } else { (aw * h / ah, h) };
    let (x, y) = ((w - dw) / 2, (h - dh) / 2);
    RECT { left: x as i32, top: y as i32, right: (x + dw) as i32, bottom: (y + dh) as i32 }
}

/// Scales a picture and turns it into the encoder's color format, on the graphics card.
struct Scaler {
    device: ID3D11VideoDevice,
    context: ID3D11VideoContext,
    processor: ID3D11VideoProcessor,
    list: ID3D11VideoProcessorEnumerator,
}

impl Scaler {
    fn new(device: &ID3D11Device, context: &ID3D11DeviceContext, input: (u32, u32), output: (u32, u32), fps: u32) -> Result<Self> {
        let device: ID3D11VideoDevice = device.cast()?;
        let context: ID3D11VideoContext = context.cast()?;
        let rate = DXGI_RATIONAL { Numerator: fps, Denominator: 1 };
        let content = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
            InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            InputFrameRate: rate,
            InputWidth: input.0,
            InputHeight: input.1,
            OutputFrameRate: rate,
            OutputWidth: output.0,
            OutputHeight: output.1,
            Usage: D3D11_VIDEO_USAGE_OPTIMAL_SPEED,
        };
        // SAFETY: plain calls on objects this function owns; the color structs live on the stack.
        unsafe {
            let list = device.CreateVideoProcessorEnumerator(&content)?;
            let processor = device.CreateVideoProcessor(&list, 0)?;
            // In: full range RGB. Out: BT.709 with the usual video range, as the file says.
            context.VideoProcessorSetStreamColorSpace(&processor, 0, &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 0 });
            context.VideoProcessorSetOutputColorSpace(&processor, &D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 1 << 2 | 1 << 4 });
            context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            Ok(Self { device, context, processor, list })
        }
    }

    fn set_areas(&self, from: RECT, to: RECT) {
        // SAFETY: the rectangles are read during the call.
        unsafe {
            self.context.VideoProcessorSetStreamSourceRect(&self.processor, 0, true, Some(&from));
            self.context.VideoProcessorSetStreamDestRect(&self.processor, 0, true, Some(&to));
        }
    }

    fn run(&self, from: &ID3D11Texture2D, to: &ID3D11Texture2D, slice: u32) -> Result<()> {
        let input_view = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC { ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D, ..Default::default() };
        let mut output_view = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC { ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D, ..Default::default() };
        if slice > 0 {
            output_view.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2DARRAY;
            output_view.Anonymous.Texture2DArray = D3D11_TEX2D_ARRAY_VPOV { MipSlice: 0, FirstArraySlice: slice, ArraySize: 1 };
        }
        let (mut input, mut output) = (None, None);
        // SAFETY: the views and the stream description outlive the call; the reference inside the
        // description is given back by hand, because the struct does not do it.
        unsafe {
            self.device.CreateVideoProcessorInputView(from, &self.list, &input_view, Some(&mut input))?;
            self.device.CreateVideoProcessorOutputView(to, &self.list, &output_view, Some(&mut output))?;
            let Some(output) = output else { return Ok(()) };
            let mut stream =
                [D3D11_VIDEO_PROCESSOR_STREAM { Enable: true.into(), pInputSurface: std::mem::ManuallyDrop::new(input), ..Default::default() }];
            let result = self.context.VideoProcessorBlt(&self.processor, &output, 0, &stream);
            std::mem::ManuallyDrop::drop(&mut stream[0].pInputSurface);
            result
        }
    }
}

/// The monitor the game is on: its graphics card, output and place on the desktop.
fn find_output(monitor: HMONITOR) -> Result<Option<(IDXGIAdapter1, IDXGIOutput1, RECT)>> {
    // SAFETY: plain enumeration; it ends with an error behind the last entry.
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut a = 0;
        while let Ok(adapter) = factory.EnumAdapters1(a) {
            let mut o = 0;
            while let Ok(output) = adapter.EnumOutputs(o) {
                let desc = output.GetDesc()?;
                if desc.Monitor == monitor {
                    return Ok(Some((adapter, output.cast()?, desc.DesktopCoordinates)));
                }
                o += 1;
            }
            a += 1;
        }
    }
    Ok(None)
}

/// The monitor's picture, given back to Windows when dropped.
struct Picture {
    texture: ID3D11Texture2D,
    from: IDXGIOutputDuplication,
}

impl Drop for Picture {
    fn drop(&mut self) {
        // SAFETY: a picture is held as long as this exists. If Windows took it away already, the
        // next look says so.
        let _ = unsafe { self.from.ReleaseFrame() };
    }
}

/// The newest picture, if there is one since the last look. Mouse movement alone does not count.
fn grab(from: &IDXGIOutputDuplication, first: bool) -> Result<Option<Picture>> {
    let mut about = DXGI_OUTDUPL_FRAME_INFO::default();
    let mut resource = None;
    // SAFETY: both results are locals.
    match unsafe { from.AcquireNextFrame(WAIT_MS, &mut about, &mut resource) } {
        Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(None),
        result => result?,
    }
    let picture = Picture { texture: resource.ok_or(windows::core::Error::empty())?.cast()?, from: from.clone() };
    Ok((first || about.LastPresentTime != 0).then_some(picture))
}

/// The file being written: one video stream, and one for sound if wanted.
pub struct Writer {
    sink: IMFSinkWriter,
    video: u32,
    sound: Option<u32>,
    encoder: Option<ICodecAPI>,
    /// Pictures since the last full one, when that was, and after how many the next one comes.
    pictures: u32,
    key_at: i64,
    key_every: u32,
}

impl Writer {
    fn new(path: &Path, manager: &IMFDXGIDeviceManager, (w, h): (u32, u32), options: &Options) -> std::result::Result<Self, String> {
        let make = || -> Result<(Self, bool)> {
            // SAFETY: Media Foundation calls on objects created here.
            unsafe {
                let mut attributes = None;
                MFCreateAttributes(&mut attributes, 6)?;
                let attributes = attributes.ok_or(windows::core::Error::empty())?;
                attributes.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1)?;
                attributes.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1)?;
                attributes.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_FMPEG4)?;
                attributes.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, manager)?;
                let sink = MFCreateSinkWriterFromURL(&HSTRING::from(path), None, &attributes)?;

                let out = MFCreateMediaType()?;
                let input = video_type((w, h), options.fps)?;
                input.CopyAllItems(&out)?;
                out.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
                out.SetUINT32(&MF_MT_AVG_BITRATE, options.mbit * 1_000_000)?;
                out.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
                let video = sink.AddStream(&out)?;

                let mut encoder = None;
                MFCreateAttributes(&mut encoder, 6)?;
                let encoder = encoder.ok_or(windows::core::Error::empty())?;
                let rate = options.mbit * 1_000_000;
                for (key, value) in [
                    (&CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_PeakConstrainedVBR.0 as u32),
                    (&CODECAPI_AVEncCommonMeanBitRate, rate),
                    (&CODECAPI_AVEncCommonMaxBitRate, rate / 2 * 3),
                    (&CODECAPI_AVEncMPVGOPSize, options.fps * KEY_EVERY_S),
                    (&CODECAPI_AVEncMPVDefaultBPictureCount, 0),
                ] {
                    encoder.SetUINT32(key, value)?;
                }
                sink.SetInputMediaType(video, &input, &encoder)?;

                let sound = if options.sound == Sound::Off && !options.microphone { None } else { Some(add_sound(&sink)?) };
                sink.BeginWriting()?;
                let encoder = hardware_encoder(&sink, video);
                let hardware = encoder.is_some();
                let encoder = encoder.and_then(|e| e.cast().ok());
                Ok((Self { sink, video, sound, encoder, pictures: 0, key_at: 0, key_every: options.fps * KEY_EVERY_S }, hardware))
            }
        };
        match make() {
            Ok((writer, true)) => Ok(writer),
            // The software encoder would take several percent of the processor from the game.
            Ok((_, false)) => Err("Windows offers no H.264 encoder of the graphics card".into()),
            Err(e) => Err(format!("the encoder did not start: {e}")),
        }
    }

    fn video(&mut self, sample: &IMFSample, at: i64, duration: i64) -> Result<()> {
        // The encoder counts pictures. When there are fewer than usual, it is asked for a full one.
        if self.pictures >= self.key_every || at - self.key_at >= KEY_EVERY_S as i64 * SECOND {
            if self.pictures < self.key_every && let Some(encoder) = &self.encoder {
                // SAFETY: the value is read during the call. Not every encoder knows the request;
                // then full pictures come a little later.
                let _ = unsafe { encoder.SetValue(&CODECAPI_AVEncVideoForceKeyFrame, &VARIANT::from(1u32)) };
            }
            (self.pictures, self.key_at) = (0, at);
        }
        self.pictures += 1;
        // SAFETY: the picture in the sample is complete and not written to again.
        unsafe {
            sample.SetSampleDuration(duration)?;
            self.sink.WriteSample(self.video, sample)
        }
    }

    /// 16-bit stereo at 48 kHz, starting at `frame`.
    pub fn sound(&self, frame: u64, pcm: &[i16]) -> Result<()> {
        let Some(stream) = self.sound else { return Ok(()) };
        let bytes = std::mem::size_of_val(pcm) as u32;
        // SAFETY: the buffer is locked for exactly the bytes copied into it.
        unsafe {
            let buffer = MFCreateMemoryBuffer(bytes)?;
            let mut to = std::ptr::null_mut();
            buffer.Lock(&mut to, None, None)?;
            std::ptr::copy_nonoverlapping(pcm.as_ptr().cast::<u8>(), to, bytes as usize);
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime((frame * SECOND as u64 / 48_000) as i64)?;
            sample.SetSampleDuration(pcm.len() as i64 / 2 * SECOND / 48_000)?;
            self.sink.WriteSample(stream, &sample)
        }
    }
}

unsafe fn video_type((w, h): (u32, u32), fps: u32) -> Result<IMFMediaType> {
    // SAFETY: attributes of an object created here.
    unsafe {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        t.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
        t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        t.SetUINT64(&MF_MT_FRAME_SIZE, pack(w, h))?;
        t.SetUINT64(&MF_MT_FRAME_RATE, pack(fps, 1))?;
        t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack(1, 1))?;
        t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
        t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
        t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
        t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
        Ok(t)
    }
}

unsafe fn add_sound(sink: &IMFSinkWriter) -> Result<u32> {
    // SAFETY: attributes of objects created here.
    unsafe {
        let make = |format: &GUID, bytes_per_second: u32, block: u32| -> Result<IMFMediaType> {
            let t = MFCreateMediaType()?;
            t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
            t.SetGUID(&MF_MT_SUBTYPE, format)?;
            t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
            t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, 48_000)?;
            t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bytes_per_second)?;
            t.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, block)?;
            Ok(t)
        };
        let stream = sink.AddStream(&make(&MFAudioFormat_AAC, 24_000, 1)?)?;
        sink.SetInputMediaType(stream, &make(&MFAudioFormat_PCM, 192_000, 4)?, None)?;
        Ok(stream)
    }
}

/// The encoder in use, if it runs on the graphics card.
unsafe fn hardware_encoder(sink: &IMFSinkWriter, stream: u32) -> Option<IMFTransform> {
    let sink = sink.cast::<IMFSinkWriterEx>().ok()?;
    for i in 0..8 {
        let mut kind = GUID::zeroed();
        let mut transform = None;
        // SAFETY: both results are locals; the call fails behind the last transform.
        unsafe { sink.GetTransformForStream(stream, i, Some(&mut kind), &mut transform) }.ok()?;
        if kind == MFT_CATEGORY_VIDEO_ENCODER {
            // SAFETY: reads one attribute.
            return transform.filter(|t| unsafe { t.GetAttributes().and_then(|a| a.GetStringLength(&MFT_ENUM_HARDWARE_URL_Attribute)) }.is_ok());
        }
    }
    None
}

/// Records until `stop` is set or the game's window is gone. `started` gets the moment the video
/// starts. The file is a fragmented MP4 when this returns; `mp4::finalize` completes it.
pub fn record(path: &Path, options: &Options, window: isize, process_id: u32, stop: &AtomicBool, started: impl FnOnce(Instant)) -> std::result::Result<Summary, String> {
    // SAFETY: balanced by the calls below on this same thread.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().map_err(|e| e.to_string())?;
        let result = match MFStartup(MF_VERSION, MFSTARTUP_FULL) {
            Ok(()) => {
                // Without it a sleep can last until the next tick, 15 ms later.
                timeBeginPeriod(1);
                let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
                let result = run(path, options, HWND(window as *mut _), process_id, stop, started);
                timeEndPeriod(1);
                let _ = MFShutdown();
                result
            }
            Err(e) => Err(e.to_string()),
        };
        CoUninitialize();
        result
    }
}

fn run(path: &Path, options: &Options, window: HWND, process_id: u32, stop: &AtomicBool, started: impl FnOnce(Instant)) -> std::result::Result<Summary, String> {
    let failed = |what: &str| { let what = what.to_string(); move |e: windows::core::Error| format!("{what}: {e}") };
    // SAFETY: the window handle may be stale; Windows then answers with the nearest monitor.
    let monitor = unsafe { MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST) };
    let (adapter, output, place) = find_output(monitor).map_err(failed("no monitor"))?.ok_or("the game's monitor was not found")?;
    let monitor_size = ((place.right - place.left) as u32, (place.bottom - place.top) as u32);

    let (mut device, mut context) = (None, None);
    let mut token = 0;
    let mut manager = None;
    // SAFETY: creates the objects everything below uses; results are checked.
    unsafe {
        D3D11CreateDevice(
            &adapter,
            D3D_DRIVER_TYPE_UNKNOWN,
            Default::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
        .map_err(failed("the graphics card did not answer"))?;
        MFCreateDXGIDeviceManager(&mut token, &mut manager).map_err(failed("the encoder did not start"))?;
    }
    let (Some(device), Some(context), Some(manager)) = (device, context, manager) else { return Err("the graphics card did not answer".into()) };
    // The encoder works on threads of its own with the same device.
    if let Ok(shared) = device.cast::<ID3D11Multithread>() {
        // SAFETY: turns on the device's own locking.
        let _ = unsafe { shared.SetMultithreadProtected(true) };
    }
    // SAFETY: `token` belongs to this manager.
    unsafe { manager.ResetDevice(&device, token) }.map_err(failed("the encoder did not start"))?;

    let area = game_area(window, place).ok_or("the game's window was not found")?;
    let size = video_size((area.right - area.left) as u32, (area.bottom - area.top) as u32, options.max_height);
    let mut writer = Writer::new(path, &manager, size, options)?;
    let pictures = picture_pool(&manager, size, options.fps).map_err(failed("no memory for pictures"))?;
    let scaler = Scaler::new(&device, &context, monitor_size, size, options.fps).map_err(failed("the graphics card cannot scale the picture"))?;
    scaler.set_areas(area, letterbox(area, size));

    // SAFETY: a new duplication of the output on the same card's device.
    let duplicate = || unsafe { output.DuplicateOutput(&device) };
    let mut source = Some(duplicate().map_err(failed("Windows does not give out the monitor's picture"))?);
    let mut retry_at = Instant::now();

    let start = Instant::now();
    let mut mixer = Mixer::new(options, process_id, start);
    started(start);
    let step = SECOND / i64::from(options.fps);
    let ticks = |d: Duration| (d.as_nanos() / 100) as i64;
    let mut summary = Summary::default();
    let mut last: Option<(IMFSample, i64)> = None;
    let mut next = 0i64;
    let mut checked = start;

    let result = loop {
        let now = ticks(start.elapsed());
        if now < next * step {
            std::thread::sleep(Duration::from_nanos((next * step - now) as u64 * 100));
        }
        if stop.load(Ordering::Relaxed) {
            break Ok(());
        }
        let now = ticks(start.elapsed());
        let slot = now / step;
        if slot > next {
            summary.late += (slot - next) as u64;
        }
        // SAFETY: no arguments, no result to free.
        let in_front = unsafe { GetForegroundWindow() } == window;
        // While paused ten looks a second are plenty.
        next = slot + if in_front { 1 } else { i64::from(options.fps / 10) };
        if !in_front {
            summary.paused_s += (next - slot) as f64 / f64::from(options.fps);
        }
        // The game went to another monitor: this one shows the desktop now. The next recording starts over there.
        // SAFETY: works for any value.
        if in_front && unsafe { MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST) } != monitor && game_area(window, place).is_none() {
            break Ok(());
        }
        if checked.elapsed() > Duration::from_secs(1) {
            checked = Instant::now();
            // SAFETY: works for any value.
            if !unsafe { IsWindow(Some(window)) }.as_bool() {
                break Ok(());
            }
            if in_front && let Some(now) = game_area(window, place) {
                scaler.set_areas(now, letterbox(now, size));
            }
        }
        if let Err(e) = mixer.pump(&writer, in_front) {
            break Err(format!("the sound could not be written: {e}"));
        }

        if source.is_none() && Instant::now() >= retry_at {
            source = duplicate().ok();
            retry_at = Instant::now() + RETRY;
        }
        let mut fresh = None;
        if in_front && let Some(duplication) = &source {
            match grab(duplication, last.is_none()) {
                Ok(picture) => fresh = picture,
                // The screen was locked, its mode changed or the like: Windows wants to be asked anew.
                Err(_) => {
                    source = None;
                    retry_at = Instant::now() + RETRY;
                }
            }
        }
        // The window in front may have changed since the look above; that picture is not the game.
        // SAFETY: as above.
        if fresh.is_some() && unsafe { GetForegroundWindow() } != window {
            fresh = None;
        }

        let time = slot * step;
        let due = last.as_ref().is_none_or(|(_, at)| time - at >= ticks(REPEAT));
        if fresh.is_none() && (!due || last.is_none()) {
            continue;
        }
        // SAFETY: takes a free picture from the pool, or fails when the encoder still has all.
        let Ok(sample) = (unsafe { pictures.AllocateSample() }) else {
            summary.dropped += 1;
            continue;
        };
        let written = (|| -> Result<()> {
            let (texture, slice) = texture_of(&sample)?;
            match (&fresh, &last) {
                (Some(picture), _) => scaler.run(&picture.texture, &texture, slice)?,
                (None, Some((old, _))) => {
                    let (from, from_slice) = texture_of(old)?;
                    // SAFETY: same size and format, both from the pool.
                    unsafe { context.CopySubresourceRegion(&texture, slice, 0, 0, 0, &from, from_slice, None) };
                }
                (None, None) => {}
            }
            // SAFETY: the sample is ours until it is written.
            unsafe {
                // The pool hands out buffers that claim to be empty.
                let buffer = sample.GetBufferByIndex(0)?;
                buffer.SetCurrentLength(buffer.cast::<IMF2DBuffer>()?.GetContiguousLength()?)?;
                sample.SetSampleTime(time)?;
            }
            // A picture is written once the next one is there: only then is it known how long it
            // stood, and the file keeps that length, not the time.
            if let Some((old, at)) = &last {
                writer.video(old, *at, time - at)?;
            }
            Ok(())
        })();
        if let Err(e) = written {
            break Err(format!("the picture could not be written: {e}"));
        }
        summary.pictures += 1;
        last = Some((sample, time));
    };
    summary.seconds = start.elapsed().as_secs_f64();
    summary.sound = mixer.describe();
    if result.is_ok() && let Some((sample, at)) = last.take() {
        let _ = writer.video(&sample, at, (ticks(start.elapsed()) - at).max(step));
    }
    // SAFETY: nothing is written after this.
    let finished = unsafe { writer.sink.Finalize() }.map_err(failed("the file could not be finished"));
    result.and(finished).map(|()| summary)
}

/// Pictures in the encoder's format on the graphics card, reused once the encoder is done with them.
fn picture_pool(manager: &IMFDXGIDeviceManager, size: (u32, u32), fps: u32) -> Result<IMFVideoSampleAllocatorEx> {
    let mut raw = std::ptr::null_mut();
    // SAFETY: `raw` receives a reference of the interface asked for, which `from_raw` takes over.
    unsafe {
        MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, &mut raw)?;
        let pool = IMFVideoSampleAllocatorEx::from_raw(raw);
        pool.SetDirectXManager(manager)?;
        let mut attributes = None;
        MFCreateAttributes(&mut attributes, 2)?;
        let attributes = attributes.ok_or(windows::core::Error::empty())?;
        attributes.SetUINT32(&MF_SA_D3D11_BINDFLAGS, D3D11_BIND_RENDER_TARGET.0 as u32)?;
        attributes.SetUINT32(&MF_SA_D3D11_USAGE, D3D11_USAGE_DEFAULT.0 as u32)?;
        pool.InitializeSampleAllocatorEx(PICTURES / 2, PICTURES, &attributes, &video_type(size, fps)?)?;
        Ok(pool)
    }
}

fn texture_of(sample: &IMFSample) -> Result<(ID3D11Texture2D, u32)> {
    let mut raw = std::ptr::null_mut();
    // SAFETY: `raw` receives a reference of the interface asked for, which `from_raw` takes over.
    unsafe {
        let buffer: IMFDXGIBuffer = sample.GetBufferByIndex(0)?.cast()?;
        buffer.GetResource(&ID3D11Texture2D::IID, &mut raw)?;
        Ok((ID3D11Texture2D::from_raw(raw), buffer.GetSubresourceIndex()?))
    }
}
