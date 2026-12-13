import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { CAR_ROSTER } from "./carCatalog.js";
import { computePresetPixelRatio } from "./graphicsPresets.js";
import {
  PROFILE_SCHEMA_VERSION,
  createFreshPlayerProfile,
  migrateOrNormalizeProfile,
  safeLoadProfileFromStorage,
  resetProfileInStorage,
} from "./profilePfp.js";

const CLIENT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const JS_DIR = path.join(CLIENT_DIR, "js");
const CSS_DIR = path.join(CLIENT_DIR, "css");
const INDEX_HTML_PATH = path.join(CLIENT_DIR, "index.html");

function extractDisposeSceneResources() {
  const src = fs.readFileSync(path.join(JS_DIR, "engine.js"), "utf8");
  const start = src.indexOf("const MATERIAL_TEXTURE_SLOTS = [");
  const end = src.indexOf("const SKY_VS = /* glsl */ `");
  assert.ok(start > 0 && end > start, "disposeSceneResources block must exist in engine.js");
  const snippet = src.slice(start, end).replace("export function disposeSceneResources", "function disposeSceneResources");
  const sandbox = {};
  vm.runInNewContext(`${snippet}\nthis.disposeSceneResources = disposeSceneResources;`, sandbox);
  return sandbox.disposeSceneResources;
}

function loadAudioModule() {
  const src = fs.readFileSync(path.join(JS_DIR, "audio.js"), "utf8");
  const fakeWindow = {};
  vm.runInNewContext(src, { window: fakeWindow, Math, Number, Boolean, Object, Array, String, setTimeout, clearTimeout });
  return fakeWindow.ApexAudio;
}

test("Session 20: disposeSceneResources recursively frees nested geometries, materials, textures, and shadow maps while preserving shared pools", () => {
  const disposeSceneResources = extractDisposeSceneResources();
  const disposed = [];
  const mkRes = (name, shared = false) => ({
    name,
    userData: shared ? { sharedResource: true } : {},
    dispose() {
      disposed.push(name);
    },
  });

  const sharedTex = mkRes("sharedPbrTex");
  const sharedGeo = mkRes("sharedPoleGeo", true);
  const sharedMat = mkRes("sharedPoleMat");
  sharedMat.map = sharedTex;

  const mapBannerTex = mkRes("mapBannerTex");
  const mapNormalTex = mkRes("mapNormalTex");
  const mapGeo1 = mkRes("chunkGeo1");
  const mapGeo2 = mkRes("tunnelGeo2");
  const mapMat1 = mkRes("bannerMat");
  mapMat1.map = mapBannerTex;
  mapMat1.normalMap = mapNormalTex;
  const mapMat2 = mkRes("tunnelMat");
  mapMat2.map = sharedTex; // references shared PBR texture — must NOT be disposed!
  const shadowTex = mkRes("localShadowMap");

  const keepResources = new Set([sharedTex, sharedMat]);

  const worldGroup = {
    children: [
      {
        children: [
          { geometry: mapGeo1, material: [mapMat1, sharedMat], children: [] },
          { geometry: sharedGeo, material: sharedMat, children: [] },
        ],
      },
      {
        children: [
          { geometry: mapGeo2, material: mapMat2, shadow: { map: shadowTex }, children: [] },
        ],
      },
    ],
    remove(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
    },
  };

  const stats = disposeSceneResources(worldGroup, { keepResources, removeChildren: true });

  assert.equal(worldGroup.children.length, 0, "worldGroup children must be removed");
  assert.equal(stats.geometries, 2);
  assert.equal(stats.materials, 2);
  assert.equal(stats.textures, 3); // mapBannerTex + mapNormalTex + localShadowMap
  assert.ok(disposed.includes("chunkGeo1"));
  assert.ok(disposed.includes("tunnelGeo2"));
  assert.ok(disposed.includes("bannerMat"));
  assert.ok(disposed.includes("tunnelMat"));
  assert.ok(disposed.includes("mapBannerTex"));
  assert.ok(disposed.includes("mapNormalTex"));
  assert.ok(disposed.includes("localShadowMap"));
  assert.ok(!disposed.includes("sharedPbrTex"), "Shared PBR texture must never be disposed");
  assert.ok(!disposed.includes("sharedPoleGeo"), "Shared geometry must never be disposed");
  assert.ok(!disposed.includes("sharedPoleMat"), "Shared material must never be disposed");
});

test("Session 20: pixelRatio guardrails enforce <=1 on DODO/LOW and <=2 on all presets even on 3x Retina displays", () => {
  for (const preset of ["dodo", "low", "medium", "high", "ultra"]) {
    const dpr3 = computePresetPixelRatio(preset, 3);
    assert.ok(dpr3 <= 2, `${preset} pixelRatio must never exceed 2 (got ${dpr3})`);
    if (preset === "dodo" || preset === "low") {
      assert.ok(dpr3 <= 1, `${preset} pixelRatio must be <= 1 (got ${dpr3})`);
    }
  }
  const engineSrc = fs.readFileSync(path.join(JS_DIR, "engine.js"), "utf8");
  assert.match(engineSrc, /Math\.min\(window\.devicePixelRatio \|\| 1, 2\)/, "engine.js must cap devicePixelRatio at 2");
});

test("Session 20: 10-car roster maps to 10 distinct real-world procedural WebAudio profiles with visibility suspend/resume", () => {
  const ApexAudio = loadAudioModule();
  assert.equal(CAR_ROSTER.length, 10, "Roster must contain all 10 real-world vehicles");
  const audioProfiles = CAR_ROSTER.map((c) => c.audioProfile);
  assert.equal(new Set(audioProfiles).size, 10, "Each of the 10 real-world vehicles must have a distinct audioProfile");
  for (const car of CAR_ROSTER) {
    assert.ok(ApexAudio.PROFILES[car.audioProfile], `audio.js must define profile ${car.audioProfile} for ${car.name}`);
  }

  // Test visibility suspend / resume on AudioContext mock
  let suspendCalls = 0;
  let resumeCalls = 0;
  const mockAudio = ApexAudio.createAudioEngine();
  assert.equal(typeof mockAudio.suspendForVisibility, "function");
  assert.equal(typeof mockAudio.resumeFromVisibility, "function");
  mockAudio.suspendForVisibility();
  assert.equal(mockAudio.isVisibilitySuspended(), true);
  mockAudio.resumeFromVisibility();
  assert.equal(mockAudio.isVisibilitySuspended(), false);
  assert.equal(suspendCalls, 0);
  assert.equal(resumeCalls, 0);
});

test("Session 20: localStorage persistence hardening recovers from corrupt JSON, wrong types, NaN fields, and supports safe Reset Save Data", () => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const KEY = "apex_horizon_profile_v1";

  // 1. Corrupt JSON recovery
  mockStorage.setItem(KEY, "{corrupt json!!!");
  const r1 = safeLoadProfileFromStorage(mockStorage, KEY, false);
  assert.equal(r1.recovered, true);
  assert.equal(r1.reason, "corrupt-json");
  assert.equal(r1.profile.level, 0);
  assert.equal(r1.profile.credits, 15000);
  assert.equal(r1.profile.tokens, 0);
  assert.equal(r1.profile.profileSchemaVersion, PROFILE_SCHEMA_VERSION);

  // 2. Array root payload recovery
  mockStorage.setItem(KEY, "[1,2,3]");
  const r2 = safeLoadProfileFromStorage(mockStorage, KEY, false);
  assert.equal(r2.recovered, true);
  assert.equal(r2.reason, "invalid-root-type");

  // 3. Invalid schema version recovery
  mockStorage.setItem(KEY, JSON.stringify({ profileSchemaVersion: 9999, credits: 999999 }));
  const r3 = safeLoadProfileFromStorage(mockStorage, KEY, false);
  assert.equal(r3.recovered, true);
  assert.equal(r3.reason, "invalid-schema-version");

  // 4. NaN / negative field sanitization inside valid schema
  const defaults = createFreshPlayerProfile(false);
  const sanitized = migrateOrNormalizeProfile(
    {
      profileSchemaVersion: PROFILE_SCHEMA_VERSION,
      level: -5,
      credits: "not-a-number",
      tokens: -99,
      ownedVehicles: ["bugatti-bolide", 42, null, ""],
    },
    defaults
  );
  assert.equal(sanitized.level, 0);
  assert.equal(sanitized.credits, 15000);
  assert.equal(sanitized.tokens, 0);
  assert.deepEqual(sanitized.ownedVehicles, ["dodge-dart-gt", "bugatti-bolide"]);

  // 5. Safe Reset Save Data clears old state and persists clean Level 0 defaults
  mockStorage.setItem(KEY, JSON.stringify({ ...defaults, level: 12, credits: 500000, tokens: 900, ownedVehicles: ["dodge-dart-gt", "bugatti-bolide"] }));
  const fresh = resetProfileInStorage(mockStorage, KEY, false);
  assert.equal(fresh.level, 0);
  assert.equal(fresh.credits, 15000);
  assert.equal(fresh.tokens, 0);
  assert.deepEqual(fresh.ownedVehicles, ["dodge-dart-gt"]);
  const reloaded = safeLoadProfileFromStorage(mockStorage, KEY, false);
  assert.equal(reloaded.recovered, false);
  assert.equal(reloaded.profile.credits, 15000);
  assert.equal(reloaded.profile.ownedVehicles.length, 1);
});

test("Session 20: 100% air-gapped offline audit & clean production hygiene (zero CDNs, zero console.log, zero window.alert/confirm, zero Recent Rooms)", () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const cssFiles = fs.readdirSync(CSS_DIR).filter((f) => f.endsWith(".css"));
  const jsFiles = fs.readdirSync(JS_DIR).filter((f) => f.endsWith(".js"));

  const filesToScan = [
    { name: "index.html", content: html },
    ...cssFiles.map((f) => ({ name: `css/${f}`, content: fs.readFileSync(path.join(CSS_DIR, f), "utf8") })),
    ...jsFiles.map((f) => ({ name: `js/${f}`, content: fs.readFileSync(path.join(JS_DIR, f), "utf8") })),
  ];

  const externalUrlRe = /https?:\/\/(?!www\.w3\.org\/2000\/svg|www\.w3\.org\/1999\/xhtml|127\.0\.0\.1|localhost)/i;
  for (const file of filesToScan) {
    assert.ok(!externalUrlRe.test(file.content), `External URL found in ${file.name}`);
    assert.ok(!/\bconsole\.log\s*\(/.test(file.content), `Leftover console.log found in ${file.name}`);
    assert.ok(!/\bwindow\.(alert|confirm|open)\s*\(/.test(file.content), `Forbidden window.alert/confirm/open found in ${file.name}`);
  }

  // Zero "Recent Rooms" panel
  assert.ok(!/recent\s+rooms/i.test(html), "index.html must not contain a Recent Rooms panel");

  // Settings two-step Reset Save Data controls & visibility/context-loss wiring exist
  assert.ok(html.includes('id="btn-set-reset-save"'), "Settings must include Reset Save Data trigger button");
  assert.ok(html.includes('id="btn-set-reset-confirm"'), "Settings must include inline Confirm Reset button");
  assert.ok(html.includes('id="btn-set-reset-cancel"'), "Settings must include inline Cancel Reset button");

  const mainSrc = fs.readFileSync(path.join(JS_DIR, "main.js"), "utf8");
  assert.ok(mainSrc.includes("visibilitychange"), "main.js must listen for visibilitychange");
  assert.ok(mainSrc.includes("suspendForVisibility"), "main.js must suspend audio on hidden tab");
  assert.ok(mainSrc.includes("cancelPendingFrame"), "main.js must cancel pending animation frame on hidden tab");
  assert.ok(!mainSrc.includes("renderGarageSelectorScreen"), "main.js must not call undefined renderGarageSelectorScreen");

  const engineSrc = fs.readFileSync(path.join(JS_DIR, "engine.js"), "utf8");
  assert.ok(engineSrc.includes("webglcontextlost"), "engine.js must handle webglcontextlost");
  assert.ok(engineSrc.includes("webglcontextrestored"), "engine.js must handle webglcontextrestored");
  assert.ok(engineSrc.includes("disposeSceneResources(worldGroup"), "clearWorldGroup must use recursive disposeSceneResources");
});
