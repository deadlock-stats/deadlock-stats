import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { SuggestedClip } from "../components/Highlights";
import { RecordingCard } from "../components/RecordingCard";
import { RecordingPlayer, type MatchChoice } from "../components/RecordingPlayer";
import { PageTabs } from "../components/SubjectHead";
import { Empty, ErrorNote, Icon, Note, PageHeader, Skeleton } from "../components/ui";
import { call, type Hero, type SettingsView } from "../lib/api";
import { heroByCodename, useHeroById, useHeroes } from "../lib/assets";
import { errorText, timeAgo } from "../lib/format";
import { settingsViewKey, useMatchHistory, useSettingsView } from "../lib/live";
import { changeRecording, usePictures, useRecorderState, useRecordings, useSuggestions } from "../lib/recordingData";
import { dayLabel, FIRST_LIMIT_GB, fileSize, matchOf, shiftFor, type Recording } from "../lib/recordings";

const KINDS: Record<Recording["kind"], string> = { recording: "Match", clip: "Clip", added: "Added" };
const TABS = [
  { id: "recording", label: "Matches" },
  { id: "clip", label: "Clips" },
  { id: "added", label: "Added" },
] as const;

/** The video on screen instead of the list, and where it begins to play; without `at` at its start. */
export type OpenVideo = { id: string; at?: number };

type Props = { ownAccountId: number | null; open: OpenVideo | null; onOpen: (video: OpenVideo | null) => void; onSettings: () => void };

export function RecordingsPage({ ownAccountId, open, onOpen, onSettings }: Props) {
  const { list, refresh } = useRecordings();
  const recorder = useRecorderState();
  const settings = useSettingsView();
  const client = useQueryClient();
  const heroes = useHeroes();
  const heroById = useHeroById();
  const history = useMatchHistory(ownAccountId);
  const matchById = useMemo(() => new Map((history.data ?? []).map((m) => [m.match_id, m])), [history.data]);
  const [kind, setKind] = useState<Recording["kind"]>("recording");
  /** The video whose deletion waits for a yes. */
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const all = list.data ?? [];
  const video = all.find((v) => v.id === open?.id) ?? null;
  // Not during a match: the game needs the decoder and the disk more.
  const busy = recorder?.phase === "recording";
  const suggestions = useSuggestions(all, ownAccountId, (id) => matchById.has(id), kind === "clip" && !video);
  usePictures(all, video != null || busy, () => void refresh());
  const heroOf = (v: Recording): Hero | undefined => {
    const played = v.matchId != null ? matchById.get(v.matchId) : undefined;
    return played ? heroById.get(played.hero_id) : heroByCodename(heroes.data, v.heroKey);
  };
  const attempt = async (what: () => Promise<unknown>) => {
    setError(null);
    try {
      await what();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const add = () =>
    attempt(async () => {
      const added = await call<Recording | null>("add_recording");
      if (!added) return;
      const found = added.matchId == null ? matchOf(added, history.data ?? []) : null;
      if (found) await changeRecording(added.id, { matchId: found.match_id });
      onOpen({ id: added.id });
    });
  const recording = settings?.recording;
  const limits = recording?.limits;
  // Before the first recording the backend adds a limit; later ones are the player's own.
  const limitGb = limits?.gigabytes ?? (limits && !limits.count && !limits.days && !all.some((v) => v.kind === "recording") ? FIRST_LIMIT_GB : null);
  const turnOn = () =>
    attempt(async () => {
      client.setQueryData(settingsViewKey, await call<SettingsView>("set_recording_settings", { settings: { ...recording, enabled: true } }));
    });
  const remove = (v: Recording) =>
    attempt(async () => {
      await call("delete_recording", { id: v.id });
      setDeleting(null);
      onOpen(null);
    });

  const question = (v: Recording) => (v.kind === "added" ? "Take it off the list? The file stays." : `Delete ${fileSize(v.sizeBytes)} for good?`);
  const answers = (v: Recording) => (
    <span className="row nowrap">
      <button type="button" className="btn tiny primary" onClick={() => remove(v)}>
        {v.kind === "added" ? "Remove" : "Delete"}
      </button>
      <button type="button" className="btn tiny" onClick={() => setDeleting(null)}>
        Cancel
      </button>
    </span>
  );
  const confirm = (v: Recording) => (
    <Note tone="warn">
      <div className="row between">
        <span>{question(v)}</span>
        {answers(v)}
      </div>
    </Note>
  );
  const show = (next: OpenVideo | null) => {
    setDeleting(null);
    onOpen(next);
  };

  /** The matches closest in time, newest first, with the one already picked. */
  const choices = (v: Recording): MatchChoice[] =>
    v.kind !== "added" && v.matchId != null
      ? []
      : (history.data ?? [])
          .map((m) => ({ m, away: v.matchId === m.match_id ? -1 : Math.abs(m.start_time - v.startedAt / 1000) }))
          .sort((a, b) => a.away - b.away)
          .slice(0, 20)
          .sort((a, b) => b.m.start_time - a.m.start_time)
          .map(({ m }) => ({
            matchId: m.match_id,
            shiftS: shiftFor(v, m),
            label: `${heroById.get(m.hero_id)?.name ?? "?"}, ${m.match_result === m.player_team ? "win" : "loss"} ${m.player_kills}/${m.player_deaths}/${m.player_assists}, ${timeAgo(m.start_time)}`,
          }));

  if (video) {
    const hero = heroOf(video);
    const played = video.matchId != null ? matchById.get(video.matchId) : undefined;
    return (
      <>
        <PageHeader
          title={hero?.name ?? KINDS[video.kind]}
          subtitle={
            <>
              {video.kind !== "recording" && `${KINDS[video.kind]} · `}
              {played && `${played.match_result === played.player_team ? "Win" : "Loss"} · ${played.player_kills}/${played.player_deaths}/${played.player_assists} · `}
              {timeAgo(video.startedAt / 1000)}
            </>
          }
          actions={
            <>
              {video.kind === "recording" && (
                <button
                  type="button"
                  className={`icon-btn${video.keep ? " on" : ""}`}
                  aria-pressed={video.keep}
                  aria-label="Keep"
                  title="Keep: automatic deletion leaves it alone"
                  onClick={() => attempt(() => changeRecording(video.id, { keep: !video.keep }))}
                >
                  <Icon name="pin" />
                </button>
              )}
              <button type="button" className="icon-btn" aria-label="Show in folder" title="Show in folder" onClick={() => attempt(() => call("show_recording", { id: video.id }))}>
                <Icon name="folder" />
              </button>
              <button type="button" className="icon-btn" aria-label={video.kind === "added" ? "Remove from the list" : "Delete"} title={video.kind === "added" ? "Remove from the list" : "Delete"} onClick={() => setDeleting(video.id)}>
                <Icon name={video.kind === "added" ? "close" : "trash"} />
              </button>
              <button type="button" className="btn" onClick={() => show(null)}>
                <Icon name="back" size={14} />
                All videos
              </button>
            </>
          }
        />
        {error && <ErrorNote error={error} />}
        {deleting === video.id && confirm(video)}
        <RecordingPlayer key={video.id} video={video} accountId={ownAccountId} heroById={heroById} matches={choices(video)} clips={all} startAt={open?.at ?? null} onChanged={() => void refresh()} onOpen={(id) => show({ id })} />
      </>
    );
  }

  const rows = all.filter((v) => v.kind === kind);
  const days = new Map<string, Recording[]>();
  for (const v of rows) {
    const day = dayLabel(v.startedAt, Date.now());
    days.set(day, [...(days.get(day) ?? []), v]);
  }
  const on = settings?.recording.enabled ?? false;
  return (
    <>
      <PageHeader
        title="Recordings"
        subtitle={recorder?.phase === "recording" ? "Recording this match" : settings ? (on ? "The next match is recorded" : `Recording is off${limitGb ? ` · keeps the newest ${limitGb} GB` : ""}`) : undefined}
        actions={
          <>
            <button type="button" className="btn" onClick={add}>
              Add a video
            </button>
            <button type="button" className="btn" onClick={onSettings}>
              Settings
            </button>
            {settings && !on && (
              <button type="button" className="btn primary" onClick={turnOn}>
                Record my matches
              </button>
            )}
          </>
        }
      />
      <PageTabs
        tabs={TABS.map(({ id, label }) => {
          const n = all.filter((v) => v.kind === id).length;
          return { id, label: n > 0 ? `${label} ${n}` : label };
        })}
        value={kind}
        onChange={(id) => {
          setKind(id);
          setDeleting(null);
        }}
        label="Videos"
        aside={<Storage videos={all} limitGb={settings?.recording.limits.gigabytes ?? null} />}
      />
      {error && <ErrorNote error={error} />}
      {recorder?.problem && <Note tone="warn">{recorder.problem}</Note>}
      {suggestions.length > 0 && (
        <section className="video-day">
          <h2>Highlights</h2>
          <div className="video-grid">
            {suggestions.map((s) => (
              <SuggestedClip
                key={`${s.video.id} ${Math.round(s.highlight.from)}`}
                suggestion={s}
                hero={heroOf(s.video)}
                paused={busy}
                onOpen={() => show({ id: s.video.id, at: s.highlight.from })}
                onSave={() => attempt(() => call("cut_clip", { id: s.video.id, from: s.highlight.from, to: s.highlight.to }))}
                onHide={() => attempt(() => changeRecording(s.video.id, { hidden: [...s.video.hidden, (s.highlight.from + s.highlight.to) / 2] }))}
              />
            ))}
          </div>
        </section>
      )}
      {list.isPending ? (
        <Skeleton />
      ) : list.isLoadingError ? (
        <ErrorNote error={list.error} />
      ) : rows.length === 0 ? (
        suggestions.length === 0 && (
        <Empty>
          {kind === "clip"
            ? "Open a video and press Clip."
            : kind === "added"
              ? "Add a video from OBS, ShadowPlay or another program."
              : on
                ? "Your next match shows up here."
                : "Record your matches to watch them again with the map beside them."}
        </Empty>
        )
      ) : (
        [...days].map(([day, videos]) => (
          <section key={day} className="video-day">
            <h2>{day}</h2>
            <div className="video-grid">
              {videos.map((v) => (
                <RecordingCard
                  key={v.id}
                  video={v}
                  hero={heroOf(v)}
                  match={v.matchId != null ? matchById.get(v.matchId) : undefined}
                  accountId={ownAccountId}
                  question={
                    deleting === v.id && (
                      <>
                        <span>{question(v)}</span>
                        {answers(v)}
                      </>
                    )
                  }
                  onOpen={() => show({ id: v.id })}
                  onKeep={() => attempt(() => changeRecording(v.id, { keep: !v.keep }))}
                  onDelete={() => setDeleting(v.id)}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}

/** How much the recordings take, against the limit of automatic deletion if there is one. */
function Storage({ videos, limitGb }: { videos: Recording[]; limitGb: number | null }) {
  const sum = (list: Recording[]) => list.reduce((bytes, v) => bytes + v.sizeBytes, 0);
  const own = videos.filter((v) => v.kind !== "added");
  // Clips and kept recordings do not count towards the limit.
  const counted = sum(own.filter((v) => v.kind === "recording" && !v.keep));
  const rest = sum(own) - counted;
  if (own.length === 0) return null;
  if (limitGb == null) return <span className="num small muted">{fileSize(counted + rest)}</span>;
  return (
    <span className="storage num small" title={`Automatic deletion starts at ${limitGb} GB.${rest > 0 ? ` Clips and kept recordings take ${fileSize(rest)} on top.` : ""}`}>
      <span className="storage-bar">
        <span style={{ width: `${Math.min(100, counted / (limitGb * 1e7))}%` }} />
      </span>
      {counted >= 1e9 ? fileSize(counted).replace(" GB", "") : fileSize(counted)} of {limitGb} GB
    </span>
  );
}
