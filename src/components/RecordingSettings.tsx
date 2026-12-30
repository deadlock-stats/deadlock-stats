import { useState } from "react";
import { call } from "../lib/api";
import { errorText } from "../lib/format";
import { LINUX } from "../lib/platform";
import { useRecorderState } from "../lib/recordingData";
import { FIRST_LIMIT_GB, fileSize, recordingBytes, type Cleanup, type Limits, type RecordingSettings } from "../lib/recordings";
import { HotkeyRow, useRun, type PanelProps } from "./settingsParts";
import { Note, Panel } from "./ui";

/** Length of a usual match, for the size next to the quality. */
const MATCH_MIN = 35;

function useRecordingSettings(props: PanelProps) {
  const { busy, run } = useRun(props);
  const settings = props.view?.recording;
  const save = (patch: Partial<RecordingSettings>) => run("set_recording_settings", { settings: { ...settings, ...patch } });
  return { settings, save, off: busy || !settings };
}

/** One choice out of a few, as a row of buttons. */
function Choice<T extends string | number | null>({
  label,
  options,
  value,
  disabled,
  onPick,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T | undefined;
  disabled: boolean;
  onPick: (value: T) => void;
}) {
  return (
    <div className="setting-row">
      <span>{label}</span>
      <div className="tabs" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.value)} type="button" className="tab" aria-pressed={value === o.value} disabled={disabled} onClick={() => onPick(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function RecordingSwitchPanel(props: PanelProps) {
  const { settings, save, off } = useRecordingSettings(props);
  const recorder = useRecorderState();
  const pick = async () => {
    props.onError(null);
    try {
      const folder = await call<string | null>("pick_folder");
      if (folder) await save({ folder });
    } catch (e) {
      props.onError(errorText(e));
    }
  };
  return (
    <Panel
      title="Match recording"
      aside={settings && <span className={`tag${settings.enabled ? " ok" : ""}`}>{recorder?.phase === "recording" ? "recording" : settings.enabled ? "on" : "off"}</span>}
    >
      <div className="stack">
        <label className="check">
          <input type="checkbox" checked={settings?.enabled ?? false} disabled={off} onChange={(e) => save({ enabled: e.target.checked })} />
          <span>
            Record my matches
            <span className="muted small" style={{ display: "block" }}>
              Starts and ends with the match. Videos stay on this PC.
            </span>
          </span>
        </label>
        {recorder?.problem && <Note tone="warn">{recorder.problem}</Note>}
        {LINUX && <Note>Needs gpu-screen-recorder from your distribution. Not tested on Linux yet.</Note>}
        <div className="setting-row">
          <span className="folder-path small" title={props.view?.recordingFolder}>
            {props.view?.recordingFolder}
          </span>
          <button type="button" className="btn tiny" disabled={off} onClick={pick}>
            Change folder
          </button>
        </div>
        <details className="why">
          <summary>What is in the video</summary>
          <p>
            Your screen where Deadlock is, only while Deadlock is in front. While you are in another window, the video stands still and is
            silent. Notifications on top of the game are visible, the mouse pointer is not.
          </p>
          <p>The picture comes from Windows. Deadlock Stats does not touch the game&apos;s process.</p>
        </details>
      </div>
    </Panel>
  );
}

function PicturePanel(props: PanelProps) {
  const { settings, save, off } = useRecordingSettings(props);
  return (
    <Panel title="Picture and sound" aside={settings && <span className="num">about {fileSize(recordingBytes(settings.mbit, MATCH_MIN))} per match</span>}>
      <div className="stack tight">
        <Choice
          label="Resolution"
          value={settings?.maxHeight}
          disabled={off}
          onPick={(maxHeight) => save({ maxHeight })}
          options={[
            { value: null, label: "As in game" },
            { value: 1080, label: "1080p" },
            { value: 720, label: "720p" },
          ]}
        />
        <Choice
          label="Pictures per second"
          value={settings?.fps}
          disabled={off}
          onPick={(fps) => save({ fps })}
          options={[
            { value: 30, label: "30" },
            { value: 60, label: "60" },
          ]}
        />
        <Choice
          label="Quality"
          value={settings?.mbit}
          disabled={off}
          onPick={(mbit) => save({ mbit })}
          options={[
            { value: 8, label: "Small files" },
            { value: 12, label: "Good" },
            { value: 20, label: "High" },
          ]}
        />
        <Choice
          label="Sound"
          value={settings?.sound}
          disabled={off}
          onPick={(sound) => save({ sound })}
          options={[
            { value: "game", label: "Deadlock" },
            { value: "everything", label: "All programs" },
            { value: "off", label: "Off" },
          ]}
        />
        <label className="check">
          <input type="checkbox" checked={settings?.microphone ?? false} disabled={off} onChange={(e) => save({ microphone: e.target.checked })} />
          <span>Record my microphone</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={settings?.overlayInVideo ?? true} disabled={off} onChange={(e) => save({ overlayInVideo: e.target.checked })} />
          <span>Show our overlay in the video</span>
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          Changes count from the next recording.
        </p>
      </div>
    </Panel>
  );
}

function MarkerPanel(props: PanelProps) {
  const { settings, save, off } = useRecordingSettings(props);
  return (
    <Panel title="Marker hotkey">
      <HotkeyRow
        label="Mark this moment"
        hint="Kills, deaths and objectives are marked for you."
        combo={settings?.hotkeyMark ?? ""}
        error={props.view?.hotkeys.find((h) => h.id === 2)?.error}
        busy={off}
        disabled={off}
        onSet={(hotkeyMark) => save({ hotkeyMark })}
      />
    </Panel>
  );
}

const RULES = [
  { key: "count", before: "Keep the last", after: "recordings", start: 20 },
  { key: "days", before: "Delete after", after: "days", start: 14 },
  { key: "gigabytes", before: "Use at most", after: "GB", start: FIRST_LIMIT_GB },
] as const;

/** One limit: a switch and its number, which counts once the field is left. */
function LimitRow({ rule, value, disabled, onSet }: { rule: (typeof RULES)[number]; value: number | null; disabled: boolean; onSet: (value: number | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const next = Math.round(Number(text));
    if (text != null && next >= 1 && next <= 100_000 && next !== value) onSet(next);
    setText(null);
  };
  return (
    <div className="limit-row">
      <label className="check">
        <input type="checkbox" checked={value != null} disabled={disabled} onChange={(e) => onSet(e.target.checked ? rule.start : null)} />
        <span>{rule.before}</span>
      </label>
      <input
        className="input count num"
        type="number"
        min={1}
        aria-label={`${rule.before} … ${rule.after}`}
        value={text ?? value ?? rule.start}
        disabled={disabled || value == null}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
      <span>{rule.after}</span>
    </div>
  );
}

function DeletionPanel(props: PanelProps) {
  const { settings, save, off } = useRecordingSettings(props);
  /** Limits that would delete something and wait for a yes. */
  const [asking, setAsking] = useState<{ limits: Limits; cleanup: Cleanup } | null>(null);
  const apply = async (limits: Limits) => {
    props.onError(null);
    try {
      const cleanup = await call<Cleanup>("recording_cleanup", { limits });
      if (cleanup.count > 0) setAsking({ limits, cleanup });
      else {
        setAsking(null);
        await save({ limits });
      }
    } catch (e) {
      props.onError(errorText(e));
    }
  };
  const shown = asking?.limits ?? settings?.limits;
  return (
    <Panel title="Delete old recordings">
      <div className="stack tight">
        {RULES.map((rule) => (
          <LimitRow key={rule.key} rule={rule} value={shown?.[rule.key] ?? null} disabled={off || !shown} onSet={(value) => shown && apply({ ...shown, [rule.key]: value })} />
        ))}
        {asking ? (
          <Note tone="warn">
            <p style={{ margin: "0 0 8px" }}>
              This deletes{" "}
              <strong>
                {asking.cleanup.count} {asking.cleanup.count === 1 ? "recording" : "recordings"} ({fileSize(asking.cleanup.bytes)})
              </strong>{" "}
              right away, for good.
            </p>
            <div className="row">
              <button
                type="button"
                className="btn primary"
                disabled={off}
                onClick={async () => {
                  if (await save({ limits: asking.limits })) setAsking(null);
                }}
              >
                Delete {asking.cleanup.count === 1 ? "it" : "them"}
              </button>
              <button type="button" className="btn" onClick={() => setAsking(null)}>
                Cancel
              </button>
            </div>
          </Note>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            Deleted for good. Clips, kept recordings and your own videos always stay.
          </p>
        )}
      </div>
    </Panel>
  );
}

export function RecordingSettingsPanels(props: PanelProps) {
  return (
    <>
      <div className="settings-group">
        <RecordingSwitchPanel {...props} />
        <DeletionPanel {...props} />
      </div>
      <div className="settings-group">
        <PicturePanel {...props} />
        <MarkerPanel {...props} />
      </div>
    </>
  );
}
