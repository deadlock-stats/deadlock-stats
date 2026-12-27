import { useState } from "react";
import type { Hero } from "../lib/api";
import { duration, timeAgo } from "../lib/format";
import { isSaved, type Highlight } from "../lib/highlights";
import { pictureSrc, useFrame, type Suggestion } from "../lib/recordingData";
import type { Recording } from "../lib/recordings";
import { HeroIcon, HeroPortrait, Icon } from "./ui";

const length = (h: Highlight) => h.to - h.from;
/** The picture of a scene shows its first kill coming. */
const PICTURE_AFTER_S = 11;

/** The scenes of the open video. */
export function HighlightRow({
  scenes,
  active,
  video,
  clips,
  busy,
  onPlay,
  onSave,
}: {
  scenes: Highlight[];
  /** The one on screen. */
  active: Highlight | undefined;
  video: Recording;
  clips: Recording[];
  busy: boolean;
  onPlay: (h: Highlight) => void;
  onSave: (h: Highlight) => void;
}) {
  return (
    <section className="highlights">
      <h2>Highlights</h2>
      <div className="highlight-row">
        {scenes.map((h) => (
          <article key={h.from} className={`highlight${h === active ? " on" : ""}`}>
            <button type="button" className="highlight-play" onClick={() => onPlay(h)}>
              <span>
                <Icon name="play" size={14} />
              </span>
              <span>
                <strong>{h.label}</strong>
                <span className="num">
                  {duration(h.from)} · {Math.round(length(h))} s
                </span>
              </span>
            </button>
            {isSaved(h, video, clips) ? (
              <span className="small muted">Saved</span>
            ) : (
              <button type="button" className="btn tiny" disabled={busy} onClick={() => onSave(h)}>
                Save clip
              </button>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

/** A scene of any match, as a card like the videos beside it. */
export function SuggestedClip({
  suggestion: { video, highlight },
  hero,
  paused,
  onOpen,
  onSave,
  onHide,
}: {
  suggestion: Suggestion;
  hero: Hero | undefined;
  /** During a match the game needs the decoder more than a picture does. */
  paused: boolean;
  onOpen: () => void;
  onSave: () => Promise<unknown>;
  onHide: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const picture = useFrame(video, Math.min(highlight.from + PICTURE_AFTER_S, highlight.to), paused) ?? (video.picture ? pictureSrc(video) : null);
  return (
    <article className="video-card">
      <button type="button" className="video-open" onClick={onOpen}>
        <span className="video-picture">
          {picture ? <img src={picture} alt="" decoding="async" /> : <HeroPortrait hero={hero} height={96} />}
          <span className="video-length num">{duration(length(highlight))}</span>
        </span>
        <span className="video-title">
          <HeroIcon hero={hero} size={24} title={hero?.name ?? ""} />
          <span className="video-name highlight-name">{highlight.label}</span>
        </span>
      </button>
      <div className="video-foot small">
        <span className="muted">{timeAgo(video.startedAt / 1000)}</span>
        <span className="video-actions">
          <button
            type="button"
            className="btn tiny"
            disabled={saving}
            onClick={() => {
              setSaving(true);
              void onSave().finally(() => setSaving(false));
            }}
          >
            {saving ? "Saving …" : "Save clip"}
          </button>
          <button type="button" className="icon-btn" aria-label="Hide" title="Hide" onClick={onHide}>
            <Icon name="close" size={14} />
          </button>
        </span>
      </div>
    </article>
  );
}
