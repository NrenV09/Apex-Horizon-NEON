import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  HIGH_TIER_LIGHTING_CONFIG,
  GRAPHICS_PRESET_CONFIGS,
  computeFogDensity,
} from "./graphicsPresets.js";
import { CAREER_SEASONS, CAREER_SERIES, DAILY_CHALLENGES } from "./carCatalog.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..", "..");
const CLIENT_DIR = path.resolve(__dirname, "..");

const worldJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "models/world.json"), "utf8"));
const carsJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "models/cars.json"), "utf8"));
const tuningJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "models/tuning.json"), "utf8"));

function loadApexModules() {
  const trackSrc = fs.readFileSync(path.join(__dirname, "track.js"), "utf8");
  const physSrc = fs.readFileSync(path.join(__dirname, "physics.js"), "utf8");
  const sandbox = { window: {}, Math, console };
  vm.runInNewContext(trackSrc, sandbox);
  vm.runInNewContext(physSrc, sandbox);
  return {
    ApexTrack: sandbox.window.ApexTrack,
    ApexPhysics: sandbox.window.ApexPhysics,
  };
}

test("Session 15: Tokyo 5.0 km circuit geometry, banking, zero self-intersection, strictly zero ramps & guardrail rub speed loss", () => {
  const { ApexTrack, ApexPhysics } = loadApexModules();
  const track = ApexTrack.createCircuitTrack(worldJson, "tokyo");
  assert.ok(track, "tokyo track should build cleanly");
  assert.equal(track.key, "tokyo");
  assert.equal(track.isArena, false);

  // 5.0 km length (~4750m - 5250m)
  assert.ok(
    track.totalLength >= 4750 && track.totalLength <= 5250,
    `Tokyo circuit length should be ~5.0 km (got ${track.totalLength.toFixed(1)}m)`
  );

  // Strictly zero ramps / jumps / barrel-roll slants anywhere
  assert.equal(track.def.hasSlantedBarrelRollRamps, false);
  assert.equal(track.def.hasAnyRamps, false);
  assert.equal(track.flatRamps.length, 0);
  assert.equal(track.dangerSign, null);

  // Smooth C1 banking present and bounded
  const maxBankDeg = Math.max(...track.samples.map((s) => Math.abs(s.bankAngle || 0) * (180 / Math.PI)));
  assert.ok(maxBankDeg >= 2.0 && maxBankDeg <= 14.0, `Expected smooth expressway banking, got ${maxBankDeg.toFixed(2)} deg`);

  // Zero self-intersection across non-adjacent spline points
  const samples = track.samples;
  const n = samples.length;
  let minNonAdjDist = Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 30; j < n; j++) {
      if (n - (j - i) < 30) continue;
      const d = Math.hypot(samples[i].x - samples[j].x, samples[i].z - samples[j].z);
      if (d < minNonAdjDist) minNonAdjDist = d;
    }
  }
  assert.ok(minNonAdjDist >= 85, `Expected zero self-intersection (>=85m min separation), got ${minNonAdjDist.toFixed(1)}m`);

  // Guardrail rub speed-loss physics verification
  const player = ApexPhysics.createPlayerVehicle(track, carsJson, "porsche-911", tuningJson, "balanced");
  const pt = track.sampleAtProgress(0.04);
  player.x = pt.x + pt.rx * (track.RAIL_LIMIT + 0.5);
  player.y = pt.y;
  player.z = pt.z + pt.rz * (track.RAIL_LIMIT + 0.5);
  player.yaw = Math.atan2(pt.tx, pt.tz);
  player.vx = pt.tx * 52 + pt.rx * 4.5;
  player.vz = pt.tz * 52 + pt.rz * 4.5;
  player.speedKmh = Math.hypot(player.vx, player.vz) * 3.6;
  const beforeSpd = player.speedKmh;
  for (let i = 0; i < 40; i++) {
    ApexPhysics.stepPlayerVehicle(
      player,
      { throttle: 1, brake: 0, left: false, right: true, handbrake: false, nitro: false },
      track,
      1 / 120,
      "rain",
      false
    );
  }
  assert.ok(Math.abs(player.lateralOffset) <= track.RAIL_LIMIT + 0.08, "Guardrail must contain car on Tokyo expressway");
  assert.ok(player.speedKmh < beforeSpd - 1.5, `Scraping Tokyo sound-barrier guardrail must apply speed-loss rub physics (${beforeSpd.toFixed(1)} -> ${player.speedKmh.toFixed(1)})`);
});

test("Session 15: Split-route (Upper Shuto Viaduct vs Lower Yamate Underground Tunnel), Rainbow Bay Bridge, Covered Deck & AI branching", () => {
  const { ApexTrack, ApexPhysics } = loadApexModules();
  const track = ApexTrack.createCircuitTrack(worldJson, "tokyo");

  // 1. Mid-lap branching shortcut (Lower Yamate Underground Tunnel)
  assert.equal(track.shortcuts.length, 1);
  const sc = track.shortcuts[0];
  assert.equal(sc.id, "tokyo-yamate-bypass");
  const divergeMain = track.sampleAtProgress(sc.startU);
  const mergeMain = track.sampleAtProgress(sc.endU);
  const divGap = Math.hypot(sc.samples[0].x - divergeMain.x, sc.samples[0].z - divergeMain.z);
  const mrgGap = Math.hypot(sc.samples[sc.samples.length - 1].x - mergeMain.x, sc.samples[sc.samples.length - 1].z - mergeMain.z);
  assert.ok(divGap < 1.0, `Yamate diverge should align cleanly (<1m, got ${divGap.toFixed(2)}m)`);
  assert.ok(mrgGap < 1.0, `Yamate merge should align cleanly (<1m, got ${mrgGap.toFixed(2)}m)`);

  // Rail openings exist at diverge & merge on right (+1) side
  assert.equal(track.isRailOpenAt(sc.startU, 1), true, "Guardrail must open at Yamate diverge junction");
  assert.equal(track.isRailOpenAt(sc.endU, 1), true, "Guardrail must open at Yamate merge junction");

  // 2. Tunnels: Lower Yamate Underground Tunnel + Shuto Ginza Covered Deck (both material: "acoustic")
  assert.equal(track.tunnels.length, 2);
  const yamateTun = track.tunnels.find((t) => t.id === "tokyo-yamate-tunnel");
  const coveredDeck = track.tunnels.find((t) => t.id === "tokyo-shuto-covered-deck");
  assert.ok(yamateTun && yamateTun.branchId === "tokyo-yamate-bypass" && yamateTun.material === "acoustic");
  assert.ok(coveredDeck && coveredDeck.material === "acoustic");

  // Verify projectPoint detects inTunnel = true inside both Yamate Tunnel and Shuto Covered Deck
  const yMid = sc.samples[Math.floor(sc.samples.length * 0.5)];
  const prYamate = track.projectPoint(yMid.x, yMid.z, 0, sc.id);
  assert.equal(prYamate.branchId, sc.id);
  assert.equal(prYamate.inTunnel, true, "Car inside Lower Yamate Underground Tunnel must report inTunnel: true");

  const cdMid = track.sampleAtProgress(0.59);
  const prCovered = track.projectPoint(cdMid.x, cdMid.z, 0, null);
  assert.equal(prCovered.inTunnel, true, "Car inside Shuto Ginza Covered Deck must report inTunnel: true");

  // 3. Bridges: Rainbow Bay Suspension Bridge + Upper Shuto Bayshore Viaduct (double-deck)
  assert.equal(track.bridges.length, 2);
  const rbBridge = track.bridges.find((b) => b.id === "tokyo-rainbow-bridge");
  const viaduct = track.bridges.find((b) => b.id === "tokyo-shuto-viaduct");
  assert.ok(rbBridge && rbBridge.style === "suspension" && rbBridge.towerColor === "#f1f5f9");
  assert.ok(viaduct && viaduct.style === "double-deck");

  const rbMid = track.sampleAtProgress(0.185);
  assert.equal(track.projectPoint(rbMid.x, rbMid.z, 0, null).onBridge, true, "Rainbow Bay Suspension Bridge must set onBridge: true");
  const viMid = track.sampleAtProgress(0.365);
  assert.equal(track.projectPoint(viMid.x, viMid.z, 0, null).onBridge, true, "Upper Shuto Bayshore Viaduct must set onBridge: true");

  // 4. Independent AI rival branching & clean merge through Lower Yamate Underground Tunnel
  const player = ApexPhysics.createPlayerVehicle(track, carsJson, "porsche-911", tuningJson, "balanced");
  const rivals = ApexPhysics.createAiRivals(track, carsJson);
  assert.ok(rivals.length >= 6, "AI rivals must spawn cleanly on tokyo");
  const bot = rivals[0];
  bot.lap = 2;
  bot.u = sc.startU - 0.004;
  bot.progress = (bot.lap - 1) + bot.u;
  bot.speedMps = 48;

  let enteredBranch = false;
  let mergedBack = false;
  for (let step = 0; step < 1800; step++) {
    ApexPhysics.stepAiRivals(rivals, player, track, 1 / 60, false, "rain");
    if (bot.activeShortcutId === sc.id) {
      enteredBranch = true;
    } else if (enteredBranch && bot.activeShortcutId === null) {
      mergedBack = true;
      break;
    }
  }
  assert.equal(enteredBranch, true, "AI rival targeting Yamate bypass must enter the branch cleanly");
  assert.equal(mergedBack, true, "AI rival exiting Yamate bypass must merge cleanly back onto the main Shuto expressway");
});

test("Session 15: Preserves calibrated lighting, selective bloom, wet-asphalt bounds, tunnel fog (0.0004) & DODO scaling", () => {
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.toneMapping, "ACESFilmicToneMapping");
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.toneMappingExposure, 0.95);
  assert.equal(GRAPHICS_PRESET_CONFIGS.high.bloom.threshold, 0.92);
  assert.ok(GRAPHICS_PRESET_CONFIGS.high.bloom.strength >= 0.35 && GRAPHICS_PRESET_CONFIGS.high.bloom.strength <= 0.45);
  assert.equal(GRAPHICS_PRESET_CONFIGS.high.bloom.radius, 0.25);
  assert.equal(GRAPHICS_PRESET_CONFIGS.ultra.bloom.threshold, 0.92);
  assert.ok(GRAPHICS_PRESET_CONFIGS.ultra.bloom.strength >= 0.35 && GRAPHICS_PRESET_CONFIGS.ultra.bloom.strength <= 0.45);
  assert.equal(GRAPHICS_PRESET_CONFIGS.ultra.bloom.radius, 0.25);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadBaseColor, 0x181c24);
  assert.ok(HIGH_TIER_LIGHTING_CONFIG.roadMaxEnvMapIntensity <= 0.65);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.fogColor, 0x0b1324);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.tunnelFogDensity, 0.0004);

  // Automatic tunnel fog reduction
  assert.equal(computeFogDensity("ultra", 1.0, true), 0.0004);
  assert.equal(computeFogDensity("high", 1.0, true), 0.0004);
  assert.equal(computeFogDensity("medium", 1.0, true), 0.0004);

  // DODO mode strips fog, shadows, particles & reflections cleanly
  assert.equal(GRAPHICS_PRESET_CONFIGS.dodo.fogEnabled, false);
  assert.equal(GRAPHICS_PRESET_CONFIGS.dodo.particlesEnabled, false);
  assert.equal(GRAPHICS_PRESET_CONFIGS.dodo.shadowsEnabled, false);
  assert.equal(GRAPHICS_PRESET_CONFIGS.dodo.wetReflections, 0.0);
});

test("Session 15: Procedural 512x512 Tokyo PBR textures (rain asphalt, acoustic tunnel walls, Tokyo facades) & Japanese expressway signage", () => {
  const texSrc = fs.readFileSync(path.join(__dirname, "textures.js"), "utf8");
  function makeMockDoc() {
    return {
      createElement() {
        const c = {
          width: 0,
          height: 0,
          _lastImg: null,
          getContext() {
            return {
              fillStyle: "",
              strokeStyle: "",
              lineWidth: 1,
              font: "",
              textAlign: "",
              textBaseline: "",
              clearRect() {},
              fillRect() {},
              strokeRect() {},
              fillText() {},
              beginPath() {},
              moveTo() {},
              lineTo() {},
              quadraticCurveTo() {},
              arc() {},
              closePath() {},
              fill() {},
              stroke() {},
              createLinearGradient() { return { addColorStop() {} }; },
              createRadialGradient() { return { addColorStop() {} }; },
              createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
              getImageData(x, y, w, h) { return c._lastImg || { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
              putImageData(img) { c._lastImg = img; },
            };
          },
        };
        return c;
      },
    };
  }
  const MockTHREE = {
    SRGBColorSpace: "srgb",
    NoColorSpace: "",
    RepeatWrapping: 1000,
    ClampToEdgeWrapping: 1001,
    CanvasTexture: class CanvasTexture {
      constructor(image) {
        this.image = image;
        this.colorSpace = "";
        this.repeat = { set() {} };
      }
    },
  };
  const sandbox = { window: {}, document: makeMockDoc(), Math, Float32Array, Uint8ClampedArray };
  vm.runInNewContext(texSrc, sandbox);
  const { createPbrTextures, buildJapaneseExpresswaySignCanvas, TEXTURE_COLORSPACE_SPEC } = sandbox.window.ApexTextures;
  const pbr = createPbrTextures(MockTHREE, 8);

  const srgbKeys = ["tokyoAsphaltAlbedo", "tokyoAcousticAlbedo", "tokyoFacadeAlbedo", "tokyoFacadeEmissive"];
  const linKeys = ["tokyoAsphaltNormal", "tokyoAsphaltWetRoughness", "tokyoAcousticNormal", "tokyoAcousticRoughness", "tokyoFacadeNormal", "tokyoFacadeRoughness"];

  for (const k of srgbKeys) {
    assert.ok(TEXTURE_COLORSPACE_SPEC.srgb.includes(k), `${k} must be registered in TEXTURE_COLORSPACE_SPEC.srgb`);
    assert.equal(pbr[k].image.width, 512, `${k} must be 512x512`);
    assert.equal(pbr[k].image.height, 512, `${k} must be 512x512`);
    assert.equal(pbr[k].colorSpace, MockTHREE.SRGBColorSpace);
  }
  for (const k of linKeys) {
    assert.ok(TEXTURE_COLORSPACE_SPEC.linear.includes(k), `${k} must be registered in TEXTURE_COLORSPACE_SPEC.linear`);
    assert.equal(pbr[k].image.width, 512, `${k} must be 512x512`);
    assert.equal(pbr[k].image.height, 512, `${k} must be 512x512`);
    assert.equal(pbr[k].colorSpace, MockTHREE.NoColorSpace);
  }

  // Verify high-contrast puddle roughness variation on tokyoAsphaltWetRoughness
  const roughImg = pbr.tokyoAsphaltWetRoughness.image._lastImg;
  let minR = 255, maxR = 0;
  for (let i = 0; i < roughImg.data.length; i += 32) {
    const v = roughImg.data[i];
    if (v < minR) minR = v;
    if (v > maxR) maxR = v;
  }
  assert.ok(maxR - minR >= 80, `tokyoAsphaltWetRoughness must have high-contrast puddle roughness variation (got range ${maxR - minR})`);

  // Verify Japanese Shuto Expressway green-and-white sign builder
  const jpSign = buildJapaneseExpresswaySignCanvas("C1", "銀座・東京タワー", "GINZA · TOKYO TOWER", "ETC EXPRESSWAY", "#0b5d3b");
  assert.equal(jpSign.width, 512);
  assert.equal(jpSign.height, 192);
});

test("Session 15: tokyo wired into Track Select, Career Season 3, MP Track Voting, Server VALID_CIRCUITS, WebAudio Reverb & Engine Set-Pieces", () => {
  // Career Season 3 wired to tokyo
  const s3 = CAREER_SEASONS.find((s) => s.seasonNum === 3);
  assert.ok(s3, "Season 3 must exist");
  const s3TokyoEvents = s3.events.filter((e) => e.circuitKey === "tokyo");
  assert.ok(s3TokyoEvents.length >= 4, `Career Season 3 should headline tokyo across >=4 events (got ${s3TokyoEvents.length})`);

  // Career Chapter 3 & TLE wired to tokyo
  const ch3 = CAREER_SERIES.find((c) => c.id === "tokyo-streets");
  assert.equal(ch3.circuitKey, "tokyo");
  const tleTokyo = DAILY_CHALLENGES.find((d) => d.id === "tle-tokyo-midnight");
  assert.equal(tleTokyo.circuitKey, "tokyo");

  // Track Select & Multiplayer Track Voting in main.js
  const mainSrc = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
  assert.ok(mainSrc.includes('tokyo: "Tokyo Expressway"'), "Track Select CIRCUIT_SHORT must include tokyo");
  assert.ok(
    mainSrc.includes('{ key: "tokyo", title: "Tokyo Rain-Slicked Expressway", env: "TOKYO RAIN" }'),
    "Multiplayer MP_LOBBY_TRACKS must include tokyo"
  );

  // Server VALID_CIRCUITS in GAME/main.py
  const pySrc = fs.readFileSync(path.join(ROOT_DIR, "main.py"), "utf8");
  assert.match(pySrc, /VALID_CIRCUITS\s*=\s*\([^)]*"tokyo"/, "GAME/main.py VALID_CIRCUITS must include tokyo");

  // Engine Tokyo set-pieces, pooled THREE.Points rain streaks, acoustic tunnel, double-deck viaduct & WebAudio tunnel reverb hook
  const engineSrc = fs.readFileSync(path.join(__dirname, "engine.js"), "utf8");
  const audioSrc = fs.readFileSync(path.join(__dirname, "audio.js"), "utf8");
  assert.match(engineSrc, /function buildTokyoSetPieces\(/);
  assert.match(engineSrc, /tokyoMidnightRain/);
  assert.match(engineSrc, /tokyoRainSystem/);
  assert.match(engineSrc, /new THREE\.Points\(rainGeo,\s*rainMat\)/);
  assert.match(engineSrc, /inTunnelRainOff\s*=\s*cameraInTunnelOrBridge \|\| Boolean\(player && player\.inTunnel\)/);
  assert.match(engineSrc, /matType === "acoustic"/);
  assert.match(engineSrc, /br\.style === "double-deck"/);
  assert.match(engineSrc, /tokyoTowerRedMat/);
  assert.match(engineSrc, /ETC専用/);
  assert.match(audioSrc, /createConvolver|ConvolverNode/);
});
