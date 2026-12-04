import assert from "node:assert/strict";
import test from "node:test";
import {
  circuitCountryCode,
  constructorAccentColor,
  constructorLogoAsset,
  constructorShortCode,
  contrastRatio,
  driverInitials,
  driverPortraitAsset,
  ringStyleForTeam,
} from "../src/features/ms2/assets.ts";
import { LruCache, MAX_SPRITES, SpriteManager, spriteLod } from "../src/features/ms2/sprites.ts";

test("LruCache respects the 300-sprite hard cap and promotes recently accessed keys", () => {
  const cache = new LruCache<string, number>(3);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("c", 3);
  // Touch "a" so "b" becomes least recently used
  assert.equal(cache.get("a"), 1);
  cache.set("d", 4);
  assert.equal(cache.size, 3);
  assert.equal(cache.has("b"), false);
  assert.equal(cache.has("a"), true);
  assert.equal(cache.has("d"), true);

  const full = new LruCache<string, number>(MAX_SPRITES);
  for (let i = 0; i < 360; i++) full.set(`k${i}`, i);
  assert.equal(full.size, 300);
  assert.equal(full.has("k0"), false);
  assert.equal(full.has("k359"), true);
});

test("spriteLod switches at 14 px and 28 px effective diameter", () => {
  assert.equal(spriteLod(10), "dot");
  assert.equal(spriteLod(13.9), "dot");
  assert.equal(spriteLod(14), "image-min-labels");
  assert.equal(spriteLod(27.9), "image-min-labels");
  assert.equal(spriteLod(28), "image-full-labels");
  assert.equal(spriteLod(48), "image-full-labels");
});

test("ringStyleForTeam guarantees >= 3:1 ring contrast and moves low-contrast colors to the lower-right dot", () => {
  const darkNavy = "#162038";
  assert.ok(contrastRatio(darkNavy, "#0b0c10") < 3.0);
  const low = ringStyleForTeam(darkNavy);
  assert.equal(low.ringColor, "#f2f2f0");
  assert.equal(low.accentDotColor, darkNavy);

  const brightPapaya = "#FF8000";
  assert.ok(contrastRatio(brightPapaya, "#0b0c10") >= 3.0);
  const hi = ringStyleForTeam(brightPapaya);
  assert.equal(hi.ringColor, brightPapaya);
  assert.equal(hi.accentDotColor, null);
});

test("asset helpers reuse bundled portraits, team logos, and deterministic fallbacks", () => {
  const ham = driverPortraitAsset(1);
  assert.ok(ham);
  assert.equal(ham.ref, "hamilton");
  assert.ok(ham.url.includes("portraits/hamilton"));
  const kimi = driverPortraitAsset(8);
  assert.ok(kimi);
  assert.equal(kimi.ref, "raikkonen");
  assert.ok(kimi.url.includes("portraits/raikkonen"));
  assert.equal(driverPortraitAsset(845), null); // Sergey Sirotkin has no CC/PD Wikimedia photo

  const fer = constructorLogoAsset(6, "Ferrari");
  assert.ok(fer);
  assert.equal(fer.ref, "ferrari");
  assert.ok(fer.url.includes("teams/ferrari.svg"));
  const ren = constructorLogoAsset(4, "Renault");
  assert.ok(ren);
  assert.equal(ren.ref, "renault");
  assert.ok(ren.url.includes("teams/renault.svg"));
  assert.equal(constructorLogoAsset(213, "AlphaTauri"), null);

  assert.equal(driverInitials("Kimi", "Räikkönen"), "KR");
  assert.equal(driverInitials("Carlos", "Sainz"), "CS");
  assert.equal(constructorShortCode(213, "AlphaTauri"), "ATR");
  assert.equal(constructorShortCode(4, "Renault"), "REN");
  assert.equal(constructorShortCode(211, "Racing Point"), "RPT");
  assert.equal(circuitCountryCode("Monaco"), "MCO");
  assert.ok(constructorAccentColor(131, "Mercedes", 2021).startsWith("#"));
});

test("SpriteManager forced-failure IDs always fall back cleanly without throwing", () => {
  const mgr = new SpriteManager(["Driver:1", "Constructor:6"]);
  assert.equal(mgr.isForcedFail("Driver:1"), true);
  assert.equal(mgr.isForcedFail("Constructor:6"), true);
  assert.equal(mgr.isForcedFail("Driver:832"), false);

  mgr.setForcedFailures(["Driver:832"]);
  assert.equal(mgr.isForcedFail("Driver:1"), false);
  assert.equal(mgr.isForcedFail("Driver:832"), true);
});
