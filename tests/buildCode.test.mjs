// Run with: pnpm test:web (Node's own test runner, no extra dependency).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCode, encodeHeroBuild, publishedGameBuild, zstdStoredFrame } from "../src/lib/buildCode.ts";

const sample = {
  heroId: 25,
  name: "Warden vs this team (Companion)",
  description: "Counters vs Haze, Lash. ÄÖÜ ✓",
  categories: [
    { name: "#Citadel_HeroBuilds_Lane", width: 340, height: 284, mods: [{ abilityId: 3077079169, annotation: "~8 min · 56.5% WR" }, { abilityId: 3331811235 }] },
    { name: "Counter", width: 520, height: 164, mods: [{ abilityId: 2152872419, annotation: "+9.1 vs Haze" }] },
    { name: "Optional", width: 520, height: 164, optional: true, mods: [{ abilityId: 3862866912 }] },
  ],
};

// Checked with Python's zstd decoder and protoc against CMsgHeroBuild
// (SteamDatabase/GameTracking-Deadlock, citadel_gcmessages_common.proto).
const GOLDEN = "KLUv/aDpAAAASQcACAEQGSCQ4YbZBiofV2FyZGVuIHZzIHRoaXMgdGVhbSAoQ29tcGFuaW9uKTIiQ291bnRlcnMgdnMgSGF6ZSwgTGFzaC4gw4TDlsOcIOKckzgAUpUBCkgKGgiBgaK7CxISfjggbWluIMK3IDU2LjUlIFdSCgYIo8/dtAwSGCNDaXRhZGVsX0hlcm9CdWlsZHNfTGFuZSUAAKpDLQAAjkMKKQoUCOPzyIIIEgwrOS4xIHZzIEhhemUSB0NvdW50ZXIlAAACRC0AACRDCh4KBgjg1/qxDhIIT3B0aW9uYWwlAAACRC0AACRDMAE=";

test("matches the code verified with zstd and protoc", () => {
  assert.equal(buildCode(sample, 1797370000), GOLDEN);
});

test("zstd frame: magic, content size, one raw last block", () => {
  const payload = Uint8Array.from([1, 2, 3, 250]);
  const frame = zstdStoredFrame(payload);
  assert.deepEqual([...frame.slice(0, 4)], [0x28, 0xb5, 0x2f, 0xfd]);
  assert.equal(frame[4], 0xa0);
  assert.deepEqual([...frame.slice(5, 9)], [4, 0, 0, 0]);
  const header = frame[9] | (frame[10] << 8) | (frame[11] << 16);
  assert.equal(header & 1, 1, "last block");
  assert.equal((header >> 1) & 3, 0, "raw block");
  assert.equal(header >> 3, 4, "block size");
  assert.deepEqual([...frame.slice(12)], [...payload]);
});

test("hero_build_id is set, the game rejects 0", () => {
  const bytes = encodeHeroBuild(sample, 1);
  assert.deepEqual([...bytes.slice(0, 2)], [0x08, 0x01]);
});

test("item ids above 2^31 encode as unsigned varints", () => {
  const bytes = encodeHeroBuild({ heroId: 1, name: "x", categories: [{ name: "c", width: 1, height: 1, mods: [{ abilityId: 4294967295 }] }] }, 1);
  const hex = Buffer.from(bytes).toString("hex");
  assert.ok(hex.includes("08ffffffff0f"), hex);
});

test("ability order: unlock and upgrades with negative deltas, verified with protoc", () => {
  const code = buildCode(
    {
      heroId: 25,
      name: "Warden skills",
      categories: [{ name: "#Citadel_HeroBuilds_Lane", width: 340, height: 284, mods: [{ abilityId: 3077079169 }] }],
      abilityOrder: [
        { abilityId: 2656490109, currencyType: 2, delta: -1, annotation: "~1 min" },
        { abilityId: 2656490109, currencyType: 1, delta: -1 },
        { abilityId: 2656490109, currencyType: 1, delta: -2 },
        { abilityId: 2656490109, currencyType: 1, delta: -5, annotation: "~10 min" },
      ],
    },
    1797400000,
  );
  assert.equal(code, "KLUv/aCzAAAAmQUACAEQGSDAy4jZBioNV2FyZGVuIHNraWxsczgAUpUBCiwKBgiBgaK7CxIYI0NpdGFkZWxfSGVyb0J1aWxkc19MYW5lJQAAqkMtAACOQxJlChsI/aTb8gkQAhj///////////8BIgZ+MSBtaW4KEwj9pNvyCRABGP///////////wEKEwj9pNvyCRABGP7//////////wEKHAj9pNvyCRABGPv//////////wEiB34xMCBtaW4=");
});

test("imbue target is written as field 5 of the build mod", () => {
  const build = { heroId: 31, name: "t", categories: [{ name: "c", width: 1, height: 1, mods: [{ abilityId: 84321454, imbueAbilityId: 519124136 }] }] };
  const bytes = encodeHeroBuild(build, 1);
  // mod entry: field 1 = 84321454, field 5 = 519124136, as varints
  const varint = (n) => {
    const out = [];
    while (n >= 0x80) {
      out.push((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    out.push(n);
    return out;
  };
  const mod = [0x08, ...varint(84321454), 0x28, ...varint(519124136)];
  const hex = (a) => Buffer.from(a).toString("hex");
  assert.ok(hex(bytes).includes(hex(mod)), "mod with imbue target");
});

test("a published build goes into the slot the in-game mod overwrites", () => {
  const mods = [{ itemId: 84321454, annotation: "", imbueId: 519124136 }];
  const published = { id: 77, name: "Gun build", categories: [{ name: "", optional: false, mods }, { name: "Notes only", optional: true, mods: [] }], abilityChanges: [] };
  const build = publishedGameBuild({ id: 31, name: "Lash" }, published);
  // `load_build.js` finds its build by this ending.
  assert.equal(build.name, "Lash (Deadlock Stats)");
  assert.deepEqual(build.categories.map((c) => [c.name, c.mods]), [["Items", [{ abilityId: 84321454, annotation: undefined, imbueAbilityId: 519124136 }]]]);
  assert.equal(publishedGameBuild({ id: 31, name: "Lash" }, { ...published, categories: [] }), null);
});
