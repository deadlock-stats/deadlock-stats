import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet, call, matchMetadataSchema, query } from "./api";
import { highlights, isSaved, MAX_HIGHLIGHTS, type Highlight } from "./highlights";
import { useBackendValue, useTauriEvent } from "./live";
import { moments, type Marker, type Moment, type RecorderState, type Recording } from "./recordings";

const KEY = ["recordings"];

/** Whether a match is being recorded right now, and why the last one was not. */
export function useRecorderState(): RecorderState | null {
  return useBackendValue<RecorderState>("get_recorder_state", "recorder-state");
}

/** All videos, newest first. Read again whenever the recorder reports a change. */
export function useRecordings() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: KEY });
  useTauriEvent("recorder-state", () => void refresh());
  const list = useQuery({ queryKey: KEY, queryFn: () => call<Recording[]>("list_recordings"), staleTime: 0 });
  return { list, refresh };
}

export type RecordingChange = { keep?: boolean; matchId?: number; shiftS?: number; markers?: Marker[]; hidden?: number[] };

export const changeRecording = (id: string, change: RecordingChange) => call("change_recording", { id, change });

// Without the Steam fallback: opening a video must not use the API's scarce Steam budget.
const fetchMatch = (matchId: number | null) => apiGet(`/v1/matches/${matchId}/metadata${query({ disable_steam: "true" })}`, matchMetadataSchema);

/** What happened in the match of a video. */
export const matchQuery = (matchId: number | null) =>
  queryOptions({
    queryKey: ["match-metadata", matchId],
    enabled: matchId != null,
    queryFn: () => fetchMatch(matchId),
    staleTime: Infinity,
  });

/** Marks, kills and deaths for the card of a video. `onApi`: whether the match is on deadlock-api.com. */
export function useCourse(video: Recording, accountId: number | null, onApi: boolean): Moment[] {
  const match = useQuery({
    queryKey: ["recording-course", video.matchId],
    enabled: onApi && video.matchId != null,
    staleTime: Infinity,
    gcTime: Infinity,
    // Keeps only the deaths: a whole match is half a megabyte, and the list has many.
    queryFn: async () => {
      const { start_time, match_pauses, players } = (await fetchMatch(video.matchId)).match_info;
      return {
        start_time,
        match_pauses,
        players: players.map((p) => ({ account_id: p.account_id, player_slot: p.player_slot, team: p.team, hero_id: p.hero_id, death_details: p.death_details })),
      };
    },
  });
  return useMemo(() => moments(video, match.data ?? null, [], accountId), [video, match.data, accountId]);
}

/** Suggested clips come from this many of the newest recordings. */
const SUGGEST_FROM = 5;
export type Suggestion = { video: Recording; highlight: Highlight };

/** The newest highlights that are neither saved nor hidden. `onApi`: whether the match is on deadlock-api.com. */
export function useSuggestions(videos: Recording[], accountId: number | null, onApi: (matchId: number) => boolean, enabled: boolean): Suggestion[] {
  const newest = enabled ? videos.filter((v) => v.kind === "recording" && !v.missing && v.durationS != null).slice(0, SUGGEST_FROM) : [];
  const matches = useQueries({ queries: newest.map((v) => ({ ...matchQuery(v.matchId), enabled: v.matchId != null && onApi(v.matchId) })) });
  return newest
    .flatMap((video, i) =>
      highlights(video, matches[i]?.data?.match_info ?? null, accountId)
        .filter((h) => !isSaved(h, video, videos) && !video.hidden.some((at) => at >= h.from && at <= h.to))
        .map((highlight) => ({ video, highlight })),
    )
    .slice(0, MAX_HIGHLIGHTS);
}

export const videoSrc = (v: Recording) => convertFileSrc(v.id, "recording");
export const pictureSrc = (v: Recording) => convertFileSrc(`${v.id}.jpg`, "recording");

const PICTURE_WIDTH = 480;
/** Asked for a picture this session; one that gave none is not tried again. */
const noPicture = new Set<string>();

function happens(el: HTMLVideoElement, event: string, start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const over = window.setTimeout(() => reject(new Error(`no ${event}`)), 15000);
    const done = (then: () => void) => () => {
      window.clearTimeout(over);
      then();
    };
    el.addEventListener(event, done(resolve), { once: true });
    el.addEventListener("error", done(() => reject(new Error("not playable"))), { once: true });
    start();
  });
}

/** One frame as a JPEG. */
async function frame(v: Recording, at: number): Promise<Blob> {
  const el = document.createElement("video");
  el.muted = true;
  el.crossOrigin = "anonymous";
  try {
    await happens(el, "loadeddata", () => (el.src = videoSrc(v)));
    await happens(el, "seeked", () => (el.currentTime = at));
    const canvas = document.createElement("canvas");
    canvas.width = PICTURE_WIDTH;
    canvas.height = Math.round((PICTURE_WIDTH * el.videoHeight) / Math.max(1, el.videoWidth));
    canvas.getContext("2d")?.drawImage(el, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    if (!blob) throw new Error("no picture");
    return blob;
  } finally {
    // Lets go of the decoder right away.
    el.removeAttribute("src");
    el.load();
  }
}

async function takePicture(v: Recording) {
  const blob = await frame(v, (v.durationS ?? 0) / 2);
  await call("save_recording_picture", { id: v.id, jpeg: [...new Uint8Array(await blob.arrayBuffer())] });
}

/** Frames are taken one after the other: each one needs the decoder and the disk. */
let lastFrame: Promise<unknown> = Promise.resolve();

/** The picture at a moment of a video, kept while the app runs. */
export function useFrame(video: Recording, at: number, paused: boolean): string | undefined {
  const picture = useQuery({
    queryKey: ["recording-frame", video.id, Math.round(at)],
    enabled: !paused,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async () => {
      const taken = lastFrame.then(() => frame(video, at));
      lastFrame = taken.catch(() => {});
      const blob = await taken;
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    },
  });
  return picture.data;
}

/** Takes the pictures the list still misses, one video after the other, while the list is open. */
export function usePictures(videos: Recording[], paused: boolean, onTaken: () => void) {
  const busy = useRef(false);
  const [, again] = useState(0);
  // On every render: a picture that is done, or a list that changed, leads to the next one.
  useEffect(() => {
    const next = paused || busy.current ? undefined : videos.find((v) => !v.picture && !v.missing && v.durationS != null && !noPicture.has(v.id));
    if (!next) return;
    busy.current = true;
    noPicture.add(next.id);
    void takePicture(next)
      .then(onTaken, () => {})
      .finally(() => {
        busy.current = false;
        again((n) => n + 1);
      });
  });
}
