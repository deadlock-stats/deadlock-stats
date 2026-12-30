import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { call, type SettingsView } from "../lib/api";
import { useCurrentHero, useHeroById } from "../lib/assets";
import { buildCode, publishedGameBuild, type PublishedBuild } from "../lib/buildCode";
import type { Filters } from "../lib/filters";
import { errorText } from "../lib/format";
import { ownBuildId, useGameBuildCode } from "../lib/gameBuild";
import { isMatchPhase, settingsViewKey, useBuildLoad, useGameState, useSettingsView } from "../lib/live";
import { copyText, Icon } from "./ui";

/** Whether the in-game mod can put a build for this hero into the shop: only while the player plays it. */
function useCanLoad(heroId: number): boolean {
  const game = useGameState();
  const playing = useCurrentHero(game);
  const settings = useSettingsView();
  return isMatchPhase(game) && playing?.id === heroId && settings?.buildMod.state === "installed";
}

const LOAD_TEXT = { idle: "Load in game", waiting: "Open the shop (B)", loading: "Loading…", loaded: "In the shop", failed: "Try again" } as const;

/** Puts a build into the game's shop through the in-game mod and says how far it is. */
function LoadButton({ id, code, className = "btn primary copy-main", iconOnly = false }: { id: string; code: string | null; className?: string; iconOnly?: boolean }) {
  const load = useBuildLoad();
  const [error, setError] = useState<string | null>(null);
  const phase = error ? "failed" : load?.id === id ? load.phase : "idle";
  const start = () => {
    if (!code) return;
    setError(null);
    call("load_build", { id, text: code }).catch((e) => setError(errorText(e)));
  };
  const icon = phase === "loaded" ? "check" : phase === "failed" ? "alert" : "load";
  const hint = phase === "failed" ? (error ?? "The build did not arrive in the shop.") : phase === "loaded" ? "Load it again" : "The in-game mod puts the build into the shop";
  return (
    <button
      className={iconOnly ? "icon-btn" : `${className}${phase === "loaded" ? " done" : ""}`}
      type="button"
      disabled={!code || phase === "loading"}
      onClick={start}
      title={iconOnly ? LOAD_TEXT[phase] : hint}
      aria-label={iconOnly ? LOAD_TEXT[phase] : undefined}
    >
      <Icon name={icon} size={iconOnly || className.includes("tiny") ? 14 : 16} />
      {!iconOnly && LOAD_TEXT[phase]}
    </button>
  );
}

/** Whether the mod loads the live build by itself. The same setting as in Settings. */
function AutoLoadSwitch({ on }: { on: boolean }) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (enabled: boolean) => call<SettingsView>("set_auto_load", { enabled }),
    onSuccess: (view) => client.setQueryData(settingsViewKey, view),
  });
  return (
    <label className="switch" title={change.error ? errorText(change.error) : "Loads the build when you open the shop"}>
      <input type="checkbox" role="switch" checked={change.isPending ? change.variables : on} disabled={change.isPending} onChange={(e) => change.mutate(e.target.checked)} />
      Auto-load build
    </label>
  );
}

/** Copies `text`; `copied` stays true until there is another one, for what to do with it in the game. */
function useCopy(text: string | null) {
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copy = async () => {
    if (!text) return;
    const failed = await copyText(text);
    setError(failed);
    setDone(failed ? null : text);
  };
  const copied = text != null && done === text;
  return { copy, copied, error, icon: copied ? "check" : error ? "alert" : "copy" } as const;
}

/**
 * The way of our build into the game: one click with the in-game mod while the hero is played,
 * else the game's own "paste build" button. `auto`: the build the mod can load by itself, with the switch for it.
 */
export function BuildActions({ heroId, enemyIds, filters, auto = false }: { heroId: number; enemyIds: number[]; filters: Filters; auto?: boolean }) {
  const { code, countersPending } = useGameBuildCode(heroId, enemyIds, filters);
  const canLoad = useCanLoad(heroId);
  const settings = useSettingsView();
  const load = useBuildLoad();
  const { copy, copied, error, icon } = useCopy(code);
  const byItself = auto && settings?.autoLoad === true && (load?.phase ?? "idle") === "idle";
  const hint = error ?? (countersPending ? "Counter items are still loading" : "Copies the build for the Paste button in Deadlock's build editor");
  return (
    <span className="build-actions">
      <span className="row nowrap">
        {canLoad && auto && settings && <AutoLoadSwitch on={settings.autoLoad} />}
        {canLoad && !byItself && <LoadButton id={ownBuildId(heroId, enemyIds, filters)} code={code} />}
        {canLoad ? (
          <button className="btn" type="button" disabled={!code} onClick={copy} title={hint} aria-label="Copy build">
            <Icon name={icon} size={16} />
          </button>
        ) : (
          <button className={`btn primary copy-main${copied ? " done" : ""}`} type="button" disabled={!code} onClick={copy} title={hint}>
            <Icon name={icon} size={16} />
            {copied ? "Copied" : error ? "Copy failed" : "Copy build"}
          </button>
        )}
      </span>
      {copied && (
        <span className="small" role="status">
          Shop (B) › <strong>Browse builds</strong> › <strong>Create new build</strong> › <strong>Paste</strong>
        </span>
      )}
      {error && <span className="small bad">{error}</span>}
    </span>
  );
}

/** The same for the overlay's title bar, as one icon. */
export function BuildIconAction({ heroId, enemyIds, filters }: { heroId: number; enemyIds: number[]; filters: Filters }) {
  const { code } = useGameBuildCode(heroId, enemyIds, filters);
  const canLoad = useCanLoad(heroId);
  const settings = useSettingsView();
  const { copy, error, icon } = useCopy(code);
  if (canLoad && !settings?.autoLoad) return <LoadButton id={ownBuildId(heroId, enemyIds, filters)} code={code} iconOnly />;
  return (
    <button className="icon-btn" type="button" disabled={!code} onClick={copy} title={error ?? "Copy build"} aria-label="Copy build">
      <Icon name={icon} size={14} />
    </button>
  );
}

/** A published build into the game: by its ID, or one click with the in-game mod. */
export function PublishedBuildActions({ heroId, build }: { heroId: number; build: PublishedBuild }) {
  const canLoad = useCanLoad(heroId);
  const hero = useHeroById().get(heroId);
  const { copy, copied, error, icon } = useCopy(String(build.id));
  const code = useMemo(() => {
    const game = canLoad && hero ? publishedGameBuild(hero, build) : null;
    return game && buildCode(game);
  }, [canLoad, hero, build]);
  return (
    <span className="build-actions">
      <span className="row nowrap">
        {code && <LoadButton id={`published ${build.id}`} code={code} className="btn tiny" />}
        <button className="btn tiny" type="button" onClick={copy} title={error ?? `Copies ${build.id}`}>
          <Icon name={icon} size={13} />
          {copied ? "Copied" : error ? "Copy failed" : "Copy ID"}
        </button>
      </span>
      {copied && (
        <span className="small" role="status">
          Shop (B) › <strong>Browse builds</strong> › search the ID
        </span>
      )}
    </span>
  );
}
