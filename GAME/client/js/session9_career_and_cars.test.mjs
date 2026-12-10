import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CAREER_TOTAL_STARS,
  CAREER_MODES,
  CAREER_SEASONS,
  getAllCareerEvents,
  getCareerTotalStars,
  getCareerSeasonStars,
  isCareerSeasonUnlocked,
  isCareerEventUnlocked,
  evaluateCareerEventStars,
  renderCareerEventArtSvg,
} from "./carCatalog.js";
import {
  createFreshPlayerProfile,
  migrateOrNormalizeProfile,
} from "./profilePfp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(__dirname, "..");

test("Dodge Dart GT spoiler removal & clean stock aero silhouettes", () => {
  const engineSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/engine.js"), "utf8");
  const mainSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/main.js"), "utf8");

  assert.match(engineSrc, /const isDodgeDart\s*=\s*\/dodge\[_-\]\?dart\/i\.test/);
  assert.match(engineSrc, /const showCustomWing\s*=\s*!isDodgeDart && rearWingOn && activeAeroKit !== "stock"/);
  assert.match(engineSrc, /aeroSplitterGroup\.visible\s*=\s*!isDodgeDart && activeAeroKit !== "stock"/);
  assert.match(mainSrc, /const defaultRearWing\s*=\s*car\.id !== "dodge-dart-gt"/);
  assert.match(mainSrc, /if \(car\.id === "dodge-dart-gt"\)\s*\{\s*existing\.rearWing = false;/);
});

test("Fast GLB menu preloading, rigged instance caching, and zero outdated procedural box car fallback", () => {
  const engineSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/engine.js"), "utf8");
  const mainSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/main.js"), "utf8");

  assert.match(engineSrc, /THREE\.Cache\.enabled\s*=\s*true/);
  assert.match(engineSrc, /const rosterRiggedCache\s*=\s*new Map\(\)/);
  assert.match(engineSrc, /function getOrBuildRiggedRosterEntry\(/);
  assert.match(engineSrc, /function preloadRosterGlbs\(/);
  assert.match(engineSrc, /const expectingGlb\s*=\s*Boolean\(customGlbState\.activeGlbPath\);\s*syncHeroProceduralVisibility\(heroCar,\s*expectingGlb\)/);
  assert.match(mainSrc, /engine\.preloadRosterGlbs\(/);
  assert.match(mainSrc, /pointerenter/);
});

test("Session 9 — 6-Season Career catalog (36 events, 180 stars, all 6 playable modes, Level 0 unlock)", () => {
  assert.equal(CAREER_TOTAL_STARS, 180);
  assert.equal(CAREER_SEASONS.length, 6);

  const allEvents = getAllCareerEvents();
  assert.equal(allEvents.length, 36);
  assert.equal(allEvents.length * 5, 180);

  const expectedModes = ["classic", "elimination", "knockout", "gate-drift", "infected", "versus"];
  assert.deepEqual(Object.keys(CAREER_MODES).sort(), [...expectedModes].sort());

  // Season 1 starts unlocked at 0 stars (Level 0); Seasons 2-6 require progressive stars
  const emptyProgress = { eventStars: {}, claimedSweeps: {}, claimedSeasonRewards: {} };
  assert.equal(isCareerSeasonUnlocked(CAREER_SEASONS[0], emptyProgress), true);
  assert.equal(isCareerEventUnlocked(CAREER_SEASONS[0], 0, emptyProgress), true);
  for (let i = 1; i < CAREER_SEASONS.length; i++) {
    assert.equal(isCareerSeasonUnlocked(CAREER_SEASONS[i], emptyProgress), false);
    assert.ok(CAREER_SEASONS[i].requiredStars > CAREER_SEASONS[i - 1].requiredStars);
  }

  // Every season contains all 6 event modes, steady Credits, rare 5-star sweep Tokens, and Season milestone Tokens
  for (const season of CAREER_SEASONS) {
    assert.equal(season.events.length, 6);
    assert.ok(season.milestoneCredits > 0);
    assert.ok(season.milestoneTokens > 0);
    const seasonModes = season.events.map((e) => e.mode).sort();
    assert.deepEqual(seasonModes, [...expectedModes].sort(), `Season ${season.seasonNum} should cover all 6 modes`);

    for (const ev of season.events) {
      assert.equal(ev.objectives.length, 5);
      assert.ok(ev.rewardCredits > 0);
      assert.ok(ev.sweepTokens > 0);
      const artSvg = renderCareerEventArtSvg(ev);
      assert.ok(artSvg.startsWith("<svg"));
      assert.doesNotMatch(artSvg, /https?:\/\//i);
    }
  }
});

test("Session 9 — 5-star objective evaluator across all 6 modes & profile persistence", () => {
  const s1 = CAREER_SEASONS[0];
  const byMode = Object.fromEntries(s1.events.map((e) => [e.mode, e]));

  // Classic 5-star sweep
  const classic5 = evaluateCareerEventStars(byMode.classic, {
    finished: true,
    position: 1,
    driftMeters: 250,
    wrecks: 0,
  });
  assert.equal(classic5.stars, 5);

  // Gate Drift 5-star sweep
  const drift5 = evaluateCareerEventStars(byMode["gate-drift"], {
    finished: true,
    driftScore: 9500,
    peakSpeedKmh: 205,
    wrecks: 0,
  });
  assert.equal(drift5.stars, 5);

  // Knockout 5-star sweep
  const ko5 = evaluateCareerEventStars(byMode.knockout, {
    finished: true,
    position: 1,
    knockouts: 3,
    nitroBursts: 3,
  });
  assert.equal(ko5.stars, 5);

  // Elimination 5-star sweep
  const elim5 = evaluateCareerEventStars(byMode.elimination, {
    finished: true,
    timedOut: false,
    position: 1,
    peakSpeedKmh: 220,
    wrecks: 0,
  });
  assert.equal(elim5.stars, 5);

  // Infected 5-star sweep
  const inf5 = evaluateCareerEventStars(byMode.infected, {
    finished: true,
    timedOut: false,
    position: 1,
    infectedTags: 4,
    peakSpeedKmh: 225,
  });
  assert.equal(inf5.stars, 5);

  // Versus 1v1 5-star sweep
  const vs5 = evaluateCareerEventStars(byMode.versus, {
    finished: true,
    position: 1,
    peakSpeedKmh: 215,
    wrecks: 0,
  });
  assert.equal(vs5.stars, 5);

  // Persistence round-trip through profilePfp.js
  const fresh = createFreshPlayerProfile();
  assert.equal(fresh.level, 0);
  assert.equal(fresh.careerStars, 0);
  assert.deepEqual(fresh.careerProgress, { eventStars: {}, claimedSweeps: {}, claimedSeasonRewards: {} });

  fresh.careerProgress.eventStars[s1.events[0].id] = 5;
  fresh.careerProgress.eventStars[s1.events[1].id] = 4;
  fresh.careerProgress.eventStars[s1.events[2].id] = 3;
  fresh.careerProgress.claimedSweeps[s1.events[0].id] = true;

  const restored = migrateOrNormalizeProfile(JSON.parse(JSON.stringify(fresh)), createFreshPlayerProfile());
  assert.equal(getCareerTotalStars(restored.careerProgress), 12);
  assert.equal(getCareerSeasonStars(1, restored.careerProgress), 12);
  assert.equal(restored.careerStars, 12);
  assert.equal(isCareerSeasonUnlocked(CAREER_SEASONS[1], restored.careerProgress), true);
  assert.equal(restored.careerProgress.claimedSweeps[s1.events[0].id], true);
});

test("Session 9 — Career screen UI controls & 100% offline compliance", () => {
  const html = fs.readFileSync(path.join(CLIENT_DIR, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(CLIENT_DIR, "css/apex-theme.css"), "utf8");
  const mainSrc = fs.readFileSync(path.join(CLIENT_DIR, "js/main.js"), "utf8");

  assert.ok(html.includes('id="career-stars-total"'));
  assert.ok(html.includes("STARS: 0 / 180"));
  assert.ok(html.includes('id="career-season-tabs"'));
  assert.ok(html.includes('id="btn-claim-season-milestone"'));
  assert.ok(html.includes('id="btn-career-prev"'));
  assert.ok(html.includes('id="btn-career-select-vehicle"'));
  assert.ok(html.includes('id="btn-career-next"'));
  assert.ok(html.includes('id="btn-career-launch"'));
  assert.ok(html.includes('id="hud-career-pill"'));

  assert.match(css, /\.ah-career-season-tabs/);
  assert.match(css, /\.ah-career-stars-pill/);
  assert.match(css, /grid-template-columns:\s*repeat\(3,\s*1fr\)/);

  assert.doesNotMatch(html, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/);
  assert.doesNotMatch(css, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/);
  assert.doesNotMatch(mainSrc, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/);
});
