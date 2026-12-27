import type { ReactNode } from "react";
import type { Hero, MatchHistoryEntry } from "../lib/api";
import { duration } from "../lib/format";
import { pictureSrc, useCourse } from "../lib/recordingData";
import { fileSize, type Recording } from "../lib/recordings";
import { MiniStrip } from "./MomentStrip";
import { HeroIcon, HeroPortrait, Icon } from "./ui";

const DAY_MS = 24 * 3600 * 1000;
/** From here on the card says when automatic deletion takes the recording. */
const WARN_DAYS = 3;

/** One video in the library: picture, course of the match, result. */
export function RecordingCard({
  video,
  hero,
  match,
  accountId,
  question,
  onOpen,
  onKeep,
  onDelete,
}: {
  video: Recording;
  hero: Hero | undefined;
  match: MatchHistoryEntry | undefined;
  /** The player whose kills and deaths the strip shows. */
  accountId: number | null;
  /** Stands in for the last line while a deletion waits for a yes. */
  question: ReactNode;
  onOpen: () => void;
  onKeep: () => void;
  onDelete: () => void;
}) {
  const ready = video.durationS != null;
  const end = video.durationS ?? 0;
  const course = useCourse(video, accountId, ready && match != null);
  const won = match ? match.match_result === match.player_team : null;
  const daysLeft = video.deletesAt != null ? Math.ceil((video.deletesAt - Date.now()) / DAY_MS) : null;
  const name = hero?.name ?? "Unknown hero";
  return (
    <article className="video-card">
      <button type="button" className="video-open" disabled={!ready} onClick={onOpen}>
        <span className="video-picture">
          {video.picture ? <img src={pictureSrc(video)} alt="" loading="lazy" decoding="async" /> : <HeroPortrait hero={hero} height={96} />}
          {!ready ? <span className="badge rec">Recording</span> : video.missing ? <span className="tag missing">File missing</span> : null}
          {ready && <span className="video-length num">{duration(end)}</span>}
        </span>
        {ready && <MiniStrip moments={course} end={end} />}
        <span className="video-title">
          <HeroIcon hero={hero} size={24} title="" />
          <span className="video-name">{name}</span>
          {won != null && <span className={won ? "good" : "bad"}>{won ? "Win" : "Loss"}</span>}
          {match && <span className="num">{`${match.player_kills}/${match.player_deaths}/${match.player_assists}`}</span>}
        </span>
      </button>
      <div className="video-foot small">
        {question || (
          <>
            <span className="muted num">
              {new Date(video.startedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
              {!video.missing && ready && ` · ${fileSize(video.sizeBytes)}`}
            </span>
            {daysLeft != null && daysLeft <= WARN_DAYS && (
              <span className="video-goes" title="Automatic deletion. Keep it to stop that.">
                {daysLeft <= 0 ? "goes next" : `goes in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`}
              </span>
            )}
            {ready && (
              <span className="video-actions">
                {video.kind === "recording" && (
                  <button type="button" className={`icon-btn${video.keep ? " on" : ""}`} aria-pressed={video.keep} aria-label="Keep" title="Keep: automatic deletion leaves it alone" onClick={onKeep}>
                    <Icon name="pin" size={14} />
                  </button>
                )}
                <button type="button" className="icon-btn" aria-label={video.kind === "added" ? "Remove from the list" : "Delete"} title={video.kind === "added" ? "Remove from the list" : "Delete"} onClick={onDelete}>
                  <Icon name={video.kind === "added" ? "close" : "trash"} size={14} />
                </button>
              </span>
            )}
          </>
        )}
      </div>
    </article>
  );
}
