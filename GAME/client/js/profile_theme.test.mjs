import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  PROFILE_SCHEMA_VERSION,
  MOTORSPORT_PFPS,
  getPfpById,
  renderPfpSvg,
  sanitizeCallsign,
  xpForLevel,
  createFreshPlayerProfile,
  migrateOrNormalizeProfile,
  applyCurrencyAndXp,
} from "./profilePfp.js";

const clientDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const themeCss = fs.readFileSync(path.join(clientDir, "css/apex-theme.css"), "utf8");
const htmlText = fs.readFileSync(path.join(clientDir, "index.html"), "utf8");

test("Fresh player profile starts cleanly at Level 0, 0 XP, 15,000 Credits, 0 Rare Tokens, and default motorsport helmet PFP", () => {
  const p = createFreshPlayerProfile(false);
  assert.equal(p.profileSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(p.level, 0);
  assert.equal(p.xp, 0);
  assert.equal(p.credits, 15000);
  assert.equal(p.tokens, 0);
  assert.equal(p.pfpId, "apex-cyan");
  assert.equal(p.callsign, "APEX_RACER");
  assert.equal("fusionCoins" in p, false);
  assert.equal("fuel" in p, false);
  assert.equal("forzathonPts" in p, false);
});

test("Legacy pre-overhaul saves migrate cleanly to Level 0 while preserving custom callsign and graphics preset", () => {
  const defaults = createFreshPlayerProfile(false);
  const legacy = {
    level: 28,
    xp: 9850,
    credits: 248500,
    tokens: 1250,
    callsign: "DRIFT_KING",
    graphicsQuality: "ultra",
  };
  const migrated = migrateOrNormalizeProfile(legacy, defaults);
  assert.equal(migrated.profileSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(migrated.level, 0);
  assert.equal(migrated.xp, 0);
  assert.equal(migrated.credits, 15000);
  assert.equal(migrated.tokens, 0);
  assert.equal(migrated.callsign, "DRIFT_KING");
  assert.equal(migrated.graphicsQuality, "ultra");
});

test("XP progression advances cleanly from Level 0 to Level 1+ and tracks Credits & Rare Tokens", () => {
  const p = createFreshPlayerProfile(false);
  assert.equal(xpForLevel(0), 500);
  assert.equal(xpForLevel(1), 850);

  const r1 = applyCurrencyAndXp(p, { xp: 250, credits: 1200, tokens: 0 });
  assert.equal(r1.leveledUp, false);
  assert.equal(p.level, 0);
  assert.equal(p.xp, 250);
  assert.equal(p.credits, 16200);
  assert.equal(p.tokens, 0);

  const r2 = applyCurrencyAndXp(p, { xp: 300, credits: 800, tokens: 15 });
  assert.equal(r2.leveledUp, true);
  assert.equal(r2.levelsGained, 1);
  assert.equal(p.level, 1);
  assert.equal(p.xp, 50);
  assert.equal(p.credits, 16200 + 800 + 2500);
  assert.equal(p.tokens, 15);
});

test("8 offline motorsport helmet PFPs render valid inline SVGs with zero external links or 3D human avatars", () => {
  assert.equal(MOTORSPORT_PFPS.length, 8);
  for (const pfp of MOTORSPORT_PFPS) {
    assert.equal(getPfpById(pfp.id).id, pfp.id);
    const svg = renderPfpSvg(pfp.id, 48);
    assert.match(svg, /<svg[\s\S]*<\/svg>/);
    assert.equal(/https?:\/\//i.test(svg), false);
  }
  assert.equal(sanitizeCallsign("  nitro!@#_99  "), "NITRO_99");
  assert.equal(sanitizeCallsign(""), "APEX_RACER");
});

test("Apex Horizon skewed-glass theme & HTML enforce Cobalt-Blue + Electric-Cyan tokens, Credits + Tokens only, and DODO blur strip", () => {
  assert.match(themeCss, /--ah-accent-cyan:\s*#00e5ff/i);
  assert.match(themeCss, /--ah-accent-cobalt:\s*#1ea8ff/i);
  assert.match(themeCss, /--ah-bg-canvas:\s*#07142c/i);
  assert.match(themeCss, /--ah-accent-gold:\s*#f59e0b/i);
  assert.equal(/--ah-accent-magenta|#ec36bd/i.test(themeCss), false, "No purple/magenta accent tokens remain");
  assert.match(themeCss, /skewX\(var\(--ah-skew\)\)/);
  assert.match(themeCss, /html\[data-gfx="dodo"\][\s\S]*backdrop-filter:\s*none\s*!important/i);

  assert.match(htmlText, /href="\/css\/apex-theme\.css"/);
  assert.match(htmlText, /id="btn-open-profile-modal"/);
  assert.match(htmlText, /id="ah-topbar-pfp"/);
  assert.match(htmlText, /id="a9-level-label"[^>]*>LVL 0</);
  assert.match(htmlText, /id="profile-pfp-modal"/);
  assert.match(htmlText, /id="ah-pfp-grid"/);
  assert.equal(/fusion\s*coins?|forzathon\s*<strong id="acc-fp"/i.test(htmlText), false, "No Fusion Coins or Forzathon currency in UI");
});
