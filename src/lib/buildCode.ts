/**
 * Deadlock's build editor has a "paste build from clipboard" button. It reads
 * base64(zstd(CMsgHeroBuild)), the same format the game writes when it copies a build.
 * Message layout: SteamDatabase/GameTracking-Deadlock, Protobufs/citadel_gcmessages_common.proto.
 * The game rejects a pasted build whose hero_build_id is 0 (deadlock-api/deadlock-api#699).
 *
 * Nothing here talks to the game: the player pastes the code in the game's own editor.
 */

export type GameBuildMod = { abilityId: number; annotation?: string; imbueAbilityId?: number };
export type GameBuildCategory = { name: string; mods: GameBuildMod[]; optional?: boolean; width: number; height: number };
/** One ability point: currency 2 = unlock (delta -1), currency 1 = upgrade (delta -1, -2, -5). */
export type GameBuildAbilityStep = { abilityId: number; currencyType: number; delta: number; annotation?: string };
export type GameBuild = {
  heroId: number;
  name: string;
  description?: string;
  categories: GameBuildCategory[];
  abilityOrder?: GameBuildAbilityStep[];
};

/** A published build as the API returns it. */
export type PublishedBuild = {
  id: number;
  name: string;
  categories: { name: string; optional: boolean; mods: { itemId: number; annotation: string; imbueId: number | null }[] }[];
  abilityChanges: { abilityId: number; currencyType: number; delta: number }[];
};

/** The name of the one build per hero that the in-game mod overwrites; it finds it by the ending. */
export const gameBuildName = (hero: { name: string }) => `${hero.name} (Deadlock Stats)`;

/** A published build in the player's own slot. Null while its items are not known. */
export function publishedGameBuild(hero: { id: number; name: string }, build: PublishedBuild): GameBuild | null {
  const categories = build.categories
    .filter((c) => c.mods.length > 0)
    .map((c) => ({
      name: c.name || "Items",
      optional: c.optional,
      width: 520,
      height: 164,
      mods: c.mods.map((m) => ({ abilityId: m.itemId, annotation: m.annotation || undefined, imbueAbilityId: m.imbueId ?? undefined })),
    }));
  if (categories.length === 0) return null;
  return { heroId: hero.id, name: gameBuildName(hero), description: `${build.name} (build ${build.id})`, categories, abilityOrder: build.abilityChanges };
}

const WIRE_VARINT = 0;
const WIRE_LEN = 2;
const WIRE_FIXED32 = 5;

class ProtoWriter {
  private bytes: number[] = [];

  private varint(value: number) {
    let n = Math.floor(value);
    if (n < 0 || !Number.isFinite(n)) throw new Error(`varint out of range: ${value}`);
    while (n >= 0x80) {
      this.bytes.push((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.bytes.push(n);
  }

  /** int32 as protobuf writes it: negative values as 10-byte two's complement. */
  private signedVarint(value: number) {
    if (value >= 0) return this.varint(value);
    let n = (1n << 64n) + BigInt(Math.trunc(value));
    while (n >= 0x80n) {
      this.bytes.push(Number(n & 0x7fn) | 0x80);
      n >>= 7n;
    }
    this.bytes.push(Number(n));
  }

  private key(field: number, wire: number) {
    this.varint(field * 8 + wire);
  }

  uint(field: number, value: number) {
    this.key(field, WIRE_VARINT);
    this.varint(value);
    return this;
  }

  int32(field: number, value: number) {
    this.key(field, WIRE_VARINT);
    this.signedVarint(value);
    return this;
  }

  bool(field: number, value: boolean) {
    return this.uint(field, value ? 1 : 0);
  }

  bytesField(field: number, data: Uint8Array) {
    this.key(field, WIRE_LEN);
    this.varint(data.length);
    for (const b of data) this.bytes.push(b);
    return this;
  }

  string(field: number, value: string) {
    return this.bytesField(field, new TextEncoder().encode(value));
  }

  float(field: number, value: number) {
    this.key(field, WIRE_FIXED32);
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    for (let i = 0; i < 4; i++) this.bytes.push(view.getUint8(i));
    return this;
  }

  finish() {
    return Uint8Array.from(this.bytes);
  }
}

export function encodeHeroBuild(build: GameBuild, now = Math.floor(Date.now() / 1000)): Uint8Array {
  const details = new ProtoWriter();
  for (const category of build.categories) {
    const c = new ProtoWriter();
    for (const mod of category.mods) {
      const m = new ProtoWriter().uint(1, mod.abilityId);
      if (mod.annotation) m.string(2, mod.annotation);
      if (mod.imbueAbilityId) m.uint(5, mod.imbueAbilityId); // imbue_target_ability_id
      c.bytesField(1, m.finish());
    }
    c.string(2, category.name);
    c.float(4, category.width);
    c.float(5, category.height);
    if (category.optional) c.bool(6, true);
    details.bytesField(1, c.finish());
  }
  if (build.abilityOrder?.length) {
    const order = new ProtoWriter();
    for (const step of build.abilityOrder) {
      const change = new ProtoWriter().uint(1, step.abilityId).int32(2, step.currencyType).int32(3, step.delta);
      if (step.annotation) change.string(4, step.annotation);
      order.bytesField(1, change.finish());
    }
    details.bytesField(2, order.finish());
  }

  const msg = new ProtoWriter()
    .uint(1, 1) // hero_build_id: any non-zero value; the game assigns its own when saving
    .uint(2, build.heroId)
    .uint(4, now)
    .string(5, build.name);
  if (build.description) msg.string(6, build.description);
  msg.uint(7, 0); // language: English
  msg.bytesField(10, details.finish());
  return msg.finish();
}

/**
 * A zstd frame made of raw (stored) blocks. Valid zstd that any decoder reads, and it
 * needs no compressor: builds are capped at 16 kB, well below one block (128 KiB).
 */
export function zstdStoredFrame(data: Uint8Array): Uint8Array {
  const MAX_BLOCK = 128 * 1024;
  const out: number[] = [0x28, 0xb5, 0x2f, 0xfd]; // magic
  out.push(0xa0); // frame header: single segment, 4-byte content size, no checksum, no dictionary
  for (let i = 0; i < 4; i++) out.push((data.length >>> (8 * i)) & 0xff);
  let offset = 0;
  do {
    const size = Math.min(MAX_BLOCK, data.length - offset);
    const last = offset + size >= data.length ? 1 : 0;
    const header = (size << 3) | (0 << 1) | last; // block type 0 = raw
    out.push(header & 0xff, (header >>> 8) & 0xff, (header >>> 16) & 0xff);
    for (let i = 0; i < size; i++) out.push(data[offset + i] as number);
    offset += size;
  } while (offset < data.length);
  return Uint8Array.from(out);
}

function toBase64(data: Uint8Array) {
  let s = "";
  for (const b of data) s += String.fromCharCode(b);
  return btoa(s);
}

/** The text the game's "paste build" button accepts. */
export function buildCode(build: GameBuild, now?: number) {
  return toBase64(zstdStoredFrame(encodeHeroBuild(build, now)));
}
