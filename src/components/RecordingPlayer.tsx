import { useQuery } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiCallError, call, type Hero } from "../lib/api";
import { duration, errorText } from "../lib/format";
import { highlights } from "../lib/highlights";
import { changeRecording, matchQuery, videoSrc } from "../lib/recordingData";
import { gameTime, moments, type Moment, type MomentKind, type Recording } from "../lib/recordings";
import { killEvents, objectiveEvents, REGULAR_MODE } from "../lib/replay";
import { HighlightRow } from "./Highlights";
import { MomentLanes } from "./MomentStrip";
import { ReplayMap, useReplayMap } from "./ReplayMap";
import { ErrorNote, Icon, Note } from "./ui";

const SPEEDS = [0.5, 1, 2];
/** A click on a moment starts this long before it. */
const LEAD_IN_S = 8;
/** What a new clip takes in around the current moment. */
const CLIP_BEFORE_S = 15;
const CLIP_AFTER_S = 5;
/** A video that breaks again this soon after loading it anew cannot be played. */
const GIVE_UP_WITHIN_MS = 5000;
const NOT_THERE_YET = "Map and objectives follow once the match is on deadlock-api.com.";
const KINDS: { kind: MomentKind; label: string }[] = [
  { kind: "mark", label: "Marks" },
  { kind: "kill", label: "Kills" },
  { kind: "death", label: "Deaths" },
  { kind: "assist", label: "Assists" },
  { kind: "objective", label: "Objectives" },
];
/** Kept for the next video of this session: the volume, the one to go back to after muting, and the map. */
let lastVolume = 1;
let lastAudible = 1;
let lastMap = { on: true, large: false };

export type MatchChoice = { matchId: number; label: string; shiftS: number };

/** One video and the match's map at the same moment, with one timeline for both, and cutting clips. */
export function RecordingPlayer({
  video,
  accountId,
  heroById,
  matches,
  clips,
  startAt,
  onChanged,
  onOpen,
}: {
  video: Recording;
  accountId: number | null;
  heroById: Map<number, Hero>;
  /** The matches it could be, for a video whose match is not known for sure. */
  matches: MatchChoice[];
  /** All videos, to know which highlights are saved already. */
  clips: Recording[];
  /** Plays from here, in seconds. */
  startAt: number | null;
  onChanged: () => void;
  onOpen: (id: string) => void;
}) {
  const end = video.durationS ?? 0;
  const el = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(lastVolume);
  const [failed, setFailed] = useState(false);
  const [mapView, setMapView] = useState(lastMap);
  const [hidden, setHidden] = useState<ReadonlySet<MomentKind>>(new Set());
  const [clip, setClip] = useState<{ from: number; to: number } | null>(null);
  const [saved, setSaved] = useState<Recording | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meta = useQuery(matchQuery(video.matchId));
  const match = meta.data?.match_info ?? null;
  const notThereYet = meta.error instanceof ApiCallError && meta.error.status === 404;
  const all = useMemo(() => {
    // Street Brawl sets its buildings anew every round; the times say nothing there.
    const objectives = match?.game_mode === REGULAR_MODE ? objectiveEvents(match.objectives ?? [], match.mid_boss ?? []) : [];
    return moments(video, match, objectives, accountId);
  }, [video, match, accountId]);
  const scenes = useMemo(() => (video.kind === "clip" ? [] : highlights(video, match, accountId)), [video, match, accountId]);
  const scene = scenes.find((h) => now >= h.from && now < h.to);
  const range = clip ?? scene;
  const shown = useMemo(() => all.filter((m) => !hidden.has(m.kind)), [all, hidden]);

  const { map, missing } = useReplayMap(match);
  const players = match?.players;
  const kills = useMemo(() => killEvents(players ?? [], match?.replay?.radius ?? 1), [players, match]);
  const mapTime = useRef(0);
  const drawMap = useRef<() => void>(() => {});
  const mapLoads = video.matchId != null && (meta.isPending || (match != null && !missing && !map));
  const withMap = mapView.on && map != null;
  /** Moves the map to the picture on screen. */
  const follow = useCallback(() => {
    if (!match || !el.current) return;
    mapTime.current = Math.min(match.duration_s, Math.max(0, gameTime(video, match, el.current.currentTime)));
    drawMap.current();
  }, [video, match]);
  useEffect(() => {
    if (!withMap) return;
    follow();
    if (!playing) return;
    let frame = 0;
    const step = () => {
      follow();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [withMap, playing, follow]);
  const changeMap = (next: typeof mapView) => {
    lastMap = next;
    setMapView(next);
  };

  const seek = useCallback(
    (at: number) => {
      const time = Math.min(end, Math.max(0, at));
      if (el.current) el.current.currentTime = time;
      setNow(time);
    },
    [end],
  );
  const toggle = useCallback(() => {
    const v = el.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);
  const playFrom = useCallback(
    (at: number) => {
      seek(at);
      el.current?.play().catch(() => {});
    },
    [seek],
  );
  const open = useCallback((m: Moment) => playFrom(m.at - LEAD_IN_S), [playFrom]);
  const started = useRef(false);
  // A little room, so pressing again while it plays leads on and not to the same moment.
  const next = shown.find((m) => m.at - LEAD_IN_S > now + 1);
  const previous = shown.filter((m) => m.at - LEAD_IN_S < now - 3).at(-1);
  const change = async (update: Parameters<typeof changeRecording>[1]) => {
    setError(null);
    try {
      await changeRecording(video.id, update);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const mark = () => change({ markers: [...video.markers, { at: el.current?.currentTime ?? now, kind: "mark" }] });
  const removeMark = (index: number) => change({ markers: video.markers.filter((_, i) => i !== index) });
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else box.current?.requestFullscreen().catch(() => {});
  };

  useEffect(() => {
    if (el.current) el.current.playbackRate = speed;
  }, [speed]);
  useEffect(() => {
    lastVolume = volume;
    if (volume > 0) lastAudible = volume;
    if (el.current) el.current.volume = volume;
  }, [volume]);
  // The element fills the app's window; the window has to fill the screen as well.
  useEffect(() => {
    let full = false;
    const fill = () => {
      full = document.fullscreenElement != null;
      void getCurrentWindow().setFullscreen(full).catch(() => {});
    };
    document.addEventListener("fullscreenchange", fill);
    return () => {
      document.removeEventListener("fullscreenchange", fill);
      // Taking the element off the page ends its full screen, but by now nobody listens any more.
      if (document.fullscreenElement) void document.exitFullscreen();
      if (full) void getCurrentWindow().setFullscreen(false).catch(() => {});
    };
  }, []);
  // Set here and not in the markup, so that leaving lets go of the decoder and what is buffered right
  // away, not when the browser gets to it.
  useEffect(() => {
    const v = el.current;
    if (!v) return;
    v.src = videoSrc(video);
    return () => {
      v.removeAttribute("src");
      v.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the id alone names the file
  }, [video.id]);

  // The browser can lose the graphics card's decoder, for example when leaving full screen. That breaks
  // the element, not the video: loaded anew, it goes on from the same moment.
  const reloadedAt = useRef(-Infinity);
  const reload = () => {
    const v = el.current;
    if (!v) return;
    if (performance.now() - reloadedAt.current < GIVE_UP_WITHIN_MS) {
      setFailed(true);
      return;
    }
    reloadedAt.current = performance.now();
    const at = v.currentTime;
    v.src = videoSrc(video);
    v.currentTime = at;
    if (playing) v.play().catch(() => {});
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const on = e.target;
    if (e.ctrlKey || e.altKey || e.metaKey || (on instanceof HTMLInputElement && on.type !== "range") || on instanceof HTMLSelectElement) return;
    const slider = on instanceof HTMLInputElement;
    const at = el.current?.currentTime ?? now;
    // A focused button keeps the space bar for itself.
    if (e.key === " " && !(on instanceof HTMLButtonElement)) toggle();
    else if (e.key === "ArrowLeft" && !slider) seek(at - 5);
    else if (e.key === "ArrowRight" && !slider) seek(at + 5);
    else if (e.key === "m") void mark();
    else if (e.key === "f") fullscreen();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  const saveClip = async ({ from, to }: { from: number; to: number }) => {
    setBusy(true);
    setError(null);
    try {
      setSaved(await call<Recording>("cut_clip", { id: video.id, from, to }));
      setClip(null);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (video.missing || failed) {
    return (
      <Note tone="warn">
        <p style={{ margin: "0 0 8px" }}>{video.missing ? "The file is not there any more." : "This video cannot be played here."}</p>
        {!video.missing && (
          <button type="button" className="btn" style={{ marginBottom: 8 }} onClick={() => call("open_recording", { id: video.id }).catch((e) => setError(errorText(e)))}>
            <Icon name="external" />
            Open in video player
          </button>
        )}
        {error && <ErrorNote error={error} />}
        <p className="small muted folder-path" style={{ margin: 0 }}>
          {video.file}
        </p>
      </Note>
    );
  }
  const marks = shown.filter((m) => m.marker != null);
  const picker = matches.length > 0 && (
    <select
      className="select tiny"
      aria-label="Match in this video"
      value={video.matchId ?? ""}
      onChange={(e) => {
        const picked = matches.find((m) => m.matchId === Number(e.target.value));
        if (picked) void change({ matchId: picked.matchId, shiftS: picked.shiftS });
      }}
    >
      {video.matchId == null && <option value="">Which match is this?</option>}
      {matches.map((m) => (
        <option key={m.matchId} value={m.matchId}>
          {m.label}
        </option>
      ))}
    </select>
  );
  return (
    <div className="recording" ref={box}>
      <div className={`recording-stage${mapView.on && (map || mapLoads) ? " with-map" : ""}${mapView.large ? " map-large" : ""}`}>
        <video
          ref={el}
          className="recording-video"
          preload="metadata"
          onClick={toggle}
          onDoubleClick={fullscreen}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onSeeked={follow}
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            e.currentTarget.playbackRate = speed;
            e.currentTarget.volume = volume;
            if (startAt != null && !started.current) playFrom(startAt);
            started.current = true;
          }}
          onError={reload}
        />
        {mapView.on &&
          (map && match ? (
            <ReplayMap
              map={map}
              match={match}
              players={match.players}
              kills={kills}
              heroById={heroById}
              focusSlot={match.players.find((p) => p.account_id != null && p.account_id === accountId)?.player_slot ?? null}
              now={mapTime}
              draw={drawMap}
              label="Positions of all players at this moment"
            />
          ) : (
            mapLoads && <div className="replay-map" aria-hidden="true" />
          ))}
      </div>
      <div className="recording-controls">
        <div className="moment-strip">
          {range && <span className="moment-clip" style={{ left: `${(100 * range.from) / Math.max(1, end)}%`, width: `${(100 * (range.to - range.from)) / Math.max(1, end)}%` }} />}
          <MomentLanes moments={shown} end={end} heroById={heroById} onOpen={open} />
          <input type="range" min={0} max={end} step={0.1} value={now} aria-label="Position in the video" aria-valuetext={duration(now)} onChange={(e) => seek(Number(e.target.value))} />
        </div>
        <div className="recording-bar">
          <button type="button" className="icon-btn" aria-label="Previous moment" title="Previous moment" disabled={!previous} onClick={() => previous && open(previous)}>
            <Icon name="previous" />
          </button>
          <button type="button" className="btn replay-play" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <button type="button" className="icon-btn" aria-label="Next moment" title="Next moment" disabled={!next} onClick={() => next && open(next)}>
            <Icon name="next" />
          </button>
          <span className="num small replay-clock">
            {duration(now)} <span className="muted">/ {duration(end)}</span>
          </span>
          <button type="button" className="icon-btn" aria-label={volume > 0 ? "Mute" : "Sound on"} onClick={() => setVolume(volume > 0 ? 0 : lastAudible)}>
            <Icon name={volume > 0 ? "sound" : "muted"} />
          </button>
          <input className="recording-volume" type="range" min={0} max={1} step={0.05} value={volume} aria-label="Volume" onChange={(e) => setVolume(Number(e.target.value))} />
          <div className="tabs" role="group" aria-label="Speed">
            {SPEEDS.map((s) => (
              <button key={s} type="button" className="tab num" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
                {s}×
              </button>
            ))}
          </div>
          <span className="recording-tools">
            <button type="button" className="btn tiny" title="M" onClick={mark}>
              Mark
            </button>
            <button
              type="button"
              className="btn tiny"
              aria-pressed={clip != null}
              onClick={() => {
                setSaved(null);
                setClip(clip ? null : { from: Math.max(0, now - CLIP_BEFORE_S), to: Math.min(end, now + CLIP_AFTER_S) });
              }}
            >
              Clip
            </button>
            {/* The reason sits on the wrapper: a disabled button shows no tooltip. */}
            <span title={map ? undefined : (missing ?? (notThereYet ? NOT_THERE_YET : video.matchId == null ? "Pick the match first." : undefined))}>
              <button type="button" className={`icon-btn${withMap ? " on" : ""}`} aria-label="Map" title={map ? "Map" : undefined} aria-pressed={withMap} disabled={!map} onClick={() => changeMap({ ...mapView, on: !mapView.on })}>
                <Icon name="map" />
              </button>
            </span>
            {withMap && (
              <button type="button" className="icon-btn" aria-label="Swap video and map" title="Swap video and map" aria-pressed={mapView.large} onClick={() => changeMap({ ...mapView, large: !mapView.large })}>
                <Icon name="swap" />
              </button>
            )}
            <button type="button" className="icon-btn" aria-label="Full screen" title="Full screen (F)" onClick={fullscreen}>
              <Icon name="fullscreen" />
            </button>
          </span>
        </div>
        {clip && (
          <div className="recording-clip small">
            <button type="button" className="btn tiny" onClick={() => setClip({ from: now, to: Math.max(clip.to, Math.min(end, now + 1)) })}>
              Start here
            </button>
            <button type="button" className="btn tiny" onClick={() => setClip({ from: Math.min(clip.from, Math.max(0, now - 1)), to: now })}>
              End here
            </button>
            <span className="num" title="A clip starts up to two seconds earlier">
              {duration(clip.from)} – {duration(clip.to)} <span className="muted">({Math.round(clip.to - clip.from)} s)</span>
            </span>
            <span className="recording-tools">
              <button type="button" className="btn tiny ghost" onClick={() => setClip(null)}>
                Cancel
              </button>
              <button type="button" className="btn tiny primary" disabled={busy || clip.to - clip.from < 1} onClick={() => saveClip(clip)}>
                {busy ? "Saving …" : "Save clip"}
              </button>
            </span>
          </div>
        )}
        {saved && (
          <div className="recording-clip small" role="status">
            <span>
              Clip saved, {duration(saved.durationS ?? 0)}.
            </span>
            <span className="recording-tools">
              <button type="button" className="btn tiny ghost" onClick={() => call("show_recording", { id: saved.id }).catch((e) => setError(errorText(e)))}>
                Show in folder
              </button>
              <button type="button" className="btn tiny" onClick={() => onOpen(saved.id)}>
                Watch
              </button>
            </span>
          </div>
        )}
        {error && <ErrorNote error={error} />}
        <div className="recording-kinds" role="group" aria-label="Shown moments">
          {KINDS.map(({ kind, label }) => {
            const n = all.filter((m) => m.kind === kind).length;
            return (
              <button
                key={kind}
                type="button"
                className="chip"
                aria-pressed={!hidden.has(kind)}
                disabled={n === 0}
                onClick={() => {
                  const next = new Set(hidden);
                  if (!next.delete(kind)) next.add(kind);
                  setHidden(next);
                }}
              >
                <i className={`moment-dot ${kind}`} />
                {label} <span className="num">{n}</span>
              </button>
            );
          })}
          {match && (
            <details className="recording-fit">
              <summary>Moments off?</summary>
              <div className="recording-shift small">
                {[-30, -5, -1, 1, 5, 30].map((by) => (
                  <button key={by} type="button" className="btn tiny num" title={`${Math.abs(by)} s ${by < 0 ? "earlier" : "later"} in the video`} onClick={() => change({ shiftS: (video.shiftS ?? 0) + by })}>
                    {by > 0 ? `+${by}` : `−${-by}`}
                  </button>
                ))}
                {picker}
              </div>
            </details>
          )}
        </div>
        {marks.length > 0 && (
          <div className="recording-kinds" role="group" aria-label="Your marks">
            {marks.map((m) => (
              <span key={m.marker} className="mark-chip num">
                <button type="button" onClick={() => open(m)}>
                  {duration(m.at)}
                </button>
                <button type="button" aria-label={`Remove the mark at ${duration(m.at)}`} onClick={() => m.marker != null && removeMark(m.marker)}>
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {notThereYet ? <p className="small muted">{NOT_THERE_YET}</p> : meta.error ? <ErrorNote error={meta.error} /> : null}
        {all.length === 0 && !meta.isFetching && !notThereYet && <p className="small muted">Nothing marked. Press M while watching.</p>}
        {video.matchId == null && picker}
      </div>
      {scenes.length > 0 && <HighlightRow scenes={scenes} active={scene} video={video} clips={clips} busy={busy} onPlay={(h) => playFrom(h.from)} onSave={saveClip} />}
    </div>
  );
}
