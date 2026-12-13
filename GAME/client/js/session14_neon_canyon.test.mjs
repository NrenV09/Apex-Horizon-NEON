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
const worldModel = JSON.parse(fs.readFileSync(path.join(__dirname, "../../models/world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(__dirname, "../../models/cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(__dirname, "../../models/tuning.json"), "utf8"));

function loadIifeModule(relPath, globalKey) {
  const code = fs.readFileSync(path.join(__dirname, relPath), "utf8");
  const sandbox = { window: {}, console, Math, Date, Float32Array, Uint8ClampedArray };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  return sandbox.window[globalKey];
}

const trackMod = loadIifeModule("./track.js", "ApexTrack");
const physicsMod = loadIifeModule("./physics.js", "ApexPhysics");

test("Session 14: neon_canyon circuit is ~5.0 km, banked, non-intersecting, strictly zero ramps, with guardrail rub speed loss", () => {
  assert.ok(worldModel.circuits.neon_canyon, "world.json must define neon_canyon circuit");

  const track = trackMod.createCircuitTrack(worldModel, "neon_canyon");
  assert.equal(track.key, "neon_canyon");
  assert.ok(
    track.totalLength >= 4750 && track.totalLength <= 5250,
    `neon_canyon circuit length should be ~5.0 km (got ${track.totalLength.toFixed(1)}m)`
  );

  // Strictly zero ramps or barrel-roll slants anywhere
  assert.equal(track.flatRamps.length, 0, "neon_canyon must have zero ramps");
  assert.equal(track.dangerSign, null, "neon_canyon must have no danger-sign jump");
  assert.equal(track.hasSlantedBarrelRollRamps, false, "neon_canyon must have zero barrel-roll ramps");
  assert.equal(track.hasAnyRamps, false, "neon_canyon hasAnyRamps must be false");

  // Smooth corner banking
  const maxBank = Math.max(...track.samples.map((s) => Math.abs(s.bankAngle || 0)));
  assert.ok(maxBank >= 0.025, `neon_canyon must have smooth corner banking (maxBank=${maxBank})`);

  // Zero self-intersection across non-adjacent spline segments
  let minSep = Infinity;
  const n = track.samples.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 25; j < n; j++) {
      if (n - (j - i) < 25) continue;
      const d = Math.hypot(track.samples[i].x - track.samples[j].x, track.samples[i].z - track.samples[j].z);
      if (d < minSep) minSep = d;
    }
  }
  assert.ok(minSep >= 80, `neon_canyon must not self-intersect (minSep=${minSep.toFixed(1)}m)`);

  // Guardrail rub physics: scraping against outer concrete/steel barrier causes tangible speed loss
  const player = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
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
    physicsMod.stepPlayerVehicle(
      player,
      { throttle: 1, brake: 0, left: false, right: true, handbrake: false, nitro: false },
      track,
      1 / 120,
      "clear",
      false
    );
  }
  assert.ok(Math.abs(player.lateralOffset) <= track.RAIL_LIMIT + 0.08, "guardrail must contain car");
  assert.ok(player.speedKmh < beforeSpd - 1.5, `Guardrail rub must cause speed loss (${beforeSpd.toFixed(1)} -> ${player.speedKmh.toFixed(1)})`);
});

test("Session 14: neon_canyon split-route (Canyon Cliffside Viaduct + Downtown Neon Subway Tunnel), Bay Bridge & AI pathing", () => {
  const track = trackMod.createCircuitTrack(worldModel, "neon_canyon");

  assert.equal(track.shortcuts.length, 1, "neon_canyon must define 1 mid-lap split-route shortcut");
  const sc = track.shortcutMap["neon-canyon-subway-bypass"];
  assert.ok(sc, "neon-canyon-subway-bypass shortcut must exist");
  assert.equal(sc.style, "subway-tunnel");
  assert.ok(sc.samples.length >= 20, "Subway bypass must have smooth resampled spline points");

  // Clean diverge/merge continuity with main spline
  const divergeMain = track.sampleAtProgress(sc.startU);
  const mergeMain = track.sampleAtProgress(sc.endU);
  const divergeGap = Math.hypot(sc.samples[0].x - divergeMain.x, sc.samples[0].z - divergeMain.z);
  const mergeGap = Math.hypot(
    sc.samples[sc.samples.length - 1].x - mergeMain.x,
    sc.samples[sc.samples.length - 1].z - mergeMain.z
  );
  assert.ok(divergeGap < 4.5, `Subway diverge throat should align cleanly (gap=${divergeGap.toFixed(2)}m)`);
  assert.ok(mergeGap < 4.5, `Subway merge throat should align cleanly (gap=${mergeGap.toFixed(2)}m)`);
  assert.ok(track.isRailOpenAt(sc.startU, 1), "Main guardrail must open on inner side at subway diverge throat");
  assert.ok(track.isRailOpenAt(sc.endU, 1), "Main guardrail must open on inner side at subway merge throat");

  // Two tunnels: Downtown Neon Subway Tunnel (on bypass) + Red-Rock Canyon Tunnel (on main route)
  assert.equal(track.tunnels.length, 2, "neon_canyon must define Downtown Neon Subway Tunnel + Red-Rock Canyon Tunnel");
  const subwayTunnel = track.tunnels.find((t) => t.id === "neon-canyon-subway-tunnel");
  const rockTunnel = track.tunnels.find((t) => t.id === "neon-canyon-rock-tunnel");
  assert.ok(subwayTunnel && subwayTunnel.material === "subway", "Downtown Neon Subway Tunnel must use subway material");
  assert.ok(rockTunnel && rockTunnel.material === "rock", "Red-Rock Canyon Tunnel must use rock material");

  const subMid = subwayTunnel.samples[Math.floor(subwayTunnel.samples.length * 0.5)];
  const subProj = track.projectPoint(subMid.x, subMid.z);
  assert.equal(subProj.inTunnel, true, "Downtown Neon Subway Tunnel must trigger inTunnel = true");
  assert.equal(subProj.branchId, "neon-canyon-subway-bypass");

  const rockMid = rockTunnel.samples[Math.floor(rockTunnel.samples.length * 0.5)];
  const rockProj = track.projectPoint(rockMid.x, rockMid.z);
  assert.equal(rockProj.inTunnel, true, "Red-Rock Canyon Tunnel must trigger inTunnel = true");

  // Two bridges: Cable-Stayed Bay Suspension Bridge + Neon Expressway Interchange
  assert.equal(track.bridges.length, 2, "neon_canyon must define Bay Cable-Stayed Bridge + Neon Expressway Interchange");
  const bayBridge = track.bridges.find((b) => b.id === "neon-canyon-bay-bridge");
  const expresswayBridge = track.bridges.find((b) => b.id === "neon-canyon-expressway-interchange");
  assert.ok(bayBridge && bayBridge.style === "cable-stayed", "Bay Suspension Bridge must use cable-stayed style");
  assert.ok(expresswayBridge && expresswayBridge.style === "overpass", "Neon Expressway Interchange must use overpass style");

  const bridgeMid = bayBridge.samples[Math.floor(bayBridge.samples.length * 0.5)];
  const bridgeProj = track.projectPoint(bridgeMid.x, bridgeMid.z);
  assert.equal(bridgeProj.onBridge, true, "Bay Cable-Stayed Bridge must set onBridge = true");

  // Independent AI rival spline integration & dynamic shortcut branching
  const player = physicsMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const rivals = physicsMod.createAiRivals(track, carModels);
  assert.ok(rivals.length >= 6, "AI rivals must spawn cleanly on neon_canyon");
  const bot = rivals[0];
  bot.lap = 2;
  bot.u = sc.startU - 0.004;
  bot.progress = (bot.lap - 1) + bot.u;
  bot.speedMps = 48;

  let enteredSubway = false;
  let mergedBack = false;
  for (let step = 0; step < 1400; step++) {
    physicsMod.stepAiRivals(rivals, player, track, 1 / 60, false, "clear");
    if (bot.activeShortcutId === sc.id) {
      enteredSubway = true;
    } else if (enteredSubway && bot.activeShortcutId === null) {
      mergedBack = true;
      break;
    }
  }
  assert.equal(enteredSubway, true, "AI rival must dynamically enter Downtown Neon Subway Tunnel bypass");
  assert.equal(mergedBack, true, "AI rival must cleanly merge back onto main circuit after bypass");
});

test("Session 14: calibrated lighting, bloom, wet-asphalt & tunnel fog reduction preserved; DODO mode scales cleanly", () => {
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.toneMapping, "ACESFilmicToneMapping");
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.toneMappingExposure, 0.95);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.fogColor, 0x0b1324);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.tunnelFogDensity, 0.0004);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadBaseColor, 0x181c24);
  assert.ok(HIGH_TIER_LIGHTING_CONFIG.roadMaxEnvMapIntensity <= 0.65);

  for (const tier of ["medium", "high", "ultra"]) {
    const cfg = GRAPHICS_PRESET_CONFIGS[tier];
    assert.equal(cfg.toneMappingExposure, 0.95);
    assert.equal(cfg.bloom.threshold, 0.92);
    assert.ok(cfg.bloom.strength >= 0.35 && cfg.bloom.strength <= 0.45);
    assert.equal(cfg.bloom.radius, 0.25);
    assert.equal(computeFogDensity(tier, 0, true), 0.0004, `${tier} must drop fog to 0.0004 inside tunnels`);
  }

  const dodo = GRAPHICS_PRESET_CONFIGS.dodo;
  assert.equal(dodo.fogEnabled, false, "DODO mode must disable fog");
  assert.equal(dodo.particlesEnabled, false, "DODO mode must disable particles");
  assert.equal(dodo.shadowsEnabled, false, "DODO mode must disable shadows");
  assert.equal(dodo.reflectionsEnabled, false, "DODO mode must disable reflections");
  assert.equal(dodo.wetReflections, 0.0, "DODO mode must disable wet reflections");
});

test("Session 14: procedural 512x512 PBR textures (subway tile, asphalt, sandstone, facade) + hologram/neon sign canvases", () => {
  function makeMockCanvas(w, h) {
    const c = {
      width: w,
      height: h,
      _lastImg: null,
      getContext() {
        return {
          createImageData(cw, ch) {
            return { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) };
          },
          getImageData(_x, _y, cw, ch) {
            return c._lastImg || { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) };
          },
          putImageData(img) {
            c._lastImg = img;
          },
          clearRect() {},
          fillRect() {},
          strokeRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          arc() {},
          fill() {},
          stroke() {},
          closePath() {},
          fillText() {},
          save() {},
          restore() {},
          translate() {},
          rotate() {},
          scale() {},
          quadraticCurveTo() {},
          bezierCurveTo() {},
          createLinearGradient() {
            return { addColorStop() {} };
          },
          createRadialGradient() {
            return { addColorStop() {} };
          },
        };
      },
    };
    return c;
  }

  class MockCanvasTexture {
    constructor(canvas) {
      this.image = canvas;
      this.colorSpace = "";
      this.wrapS = 0;
      this.wrapT = 0;
      this.anisotropy = 1;
      this.repeat = { x: 1, y: 1, set(x, y) { this.x = x; this.y = y; } };
    }
  }
  const MockTHREE = {
    CanvasTexture: MockCanvasTexture,
    RepeatWrapping: 1000,
    ClampToEdgeWrapping: 1001,
    SRGBColorSpace: "srgb",
    NoColorSpace: "",
    LinearMipmapLinearFilter: 1008,
    LinearFilter: 1006,
  };

  const texCode = fs.readFileSync(path.join(__dirname, "./textures.js"), "utf8");
  const texSandbox = {
    window: {},
    document: { createElement: () => makeMockCanvas(512, 512) },
    Math,
    Float32Array,
    Uint8ClampedArray,
    console,
  };
  texSandbox.globalThis = texSandbox;
  vm.runInNewContext(texCode, texSandbox);
  const api = texSandbox.window.ApexTextures;

  const pbr = api.createPbrTextures(MockTHREE, 8);
  for (const key of [
    "asphaltAlbedo", "asphaltNormal", "asphaltWetRoughness", "asphaltDryRoughness",
    "sandstoneAlbedo", "rockNormal", "rockRoughness",
    "facadeAlbedo", "facadeEmissive", "facadeNormal",
    "subwayTileAlbedo", "subwayTileNormal", "subwayTileRoughness",
  ]) {
    assert.ok(pbr[key], `PBR texture ${key} must be generated`);
    assert.equal(pbr[key].image.width, 512, `${key} must be 512px wide`);
    assert.equal(pbr[key].image.height, 512, `${key} must be 512px tall`);
  }
  assert.equal(pbr.subwayTileAlbedo.colorSpace, "srgb");
  assert.equal(pbr.subwayTileNormal.colorSpace, "");
  assert.equal(pbr.subwayTileRoughness.colorSpace, "");

  assert.equal(typeof api.buildHologramBillboardCanvas, "function");
  assert.equal(typeof api.buildNeonSignCanvas, "function");
  const holo = api.buildHologramBillboardCanvas("APEX HORIZON", "NEON CANYON", "#00f0ff");
  assert.equal(holo.width, 512);
  assert.equal(holo.height, 256);
  const sign = api.buildNeonSignCanvas("高速湾岸", "NEON BAY", "#ff0055");
  assert.equal(sign.width, 256);
  assert.equal(sign.height, 512);
});

test("Session 14: WebAudio ConvolverNode tunnel reverb hooks directly to neon_canyon tunnel sections", () => {
  const track = trackMod.createCircuitTrack(worldModel, "neon_canyon");
  const player = physicsMod.createPlayerVehicle(track, carModels, "apex-v10", tuningModels, "balanced");
  const subTunnel = track.tunnels.find((t) => t.id === "neon-canyon-subway-tunnel");
  const subMid = subTunnel.samples[Math.floor(subTunnel.samples.length * 0.5)];

  // Drive car inside Downtown Neon Subway Tunnel and verify physics sets car.inTunnel = true
  player.x = subMid.x;
  player.y = subMid.y;
  player.z = subMid.z;
  player.yaw = Math.atan2(subMid.tx, subMid.tz);
  player.vx = subMid.tx * 35;
  player.vz = subMid.tz * 35;
  player.speedKmh = 35 * 3.6;
  physicsMod.stepPlayerVehicle(
    player,
    { throttle: 0.5, brake: 0, left: false, right: false, handbrake: false, nitro: false },
    track,
    1 / 120,
    "clear",
    false
  );
  assert.equal(player.inTunnel, true, "Physics must set player.inTunnel = true inside Downtown Neon Subway Tunnel");

  // Verify audio.js reads car.inTunnel to control ConvolverNode wet gain
  const audioSrc = fs.readFileSync(path.join(__dirname, "./audio.js"), "utf8");
  assert.ok(audioSrc.includes("createConvolver"), "audio.js must construct a WebAudio ConvolverNode");
  assert.ok(audioSrc.includes("Boolean(car && car.inTunnel)"), "audio.js must trigger tunnel reverb from car.inTunnel");
});

test("Session 14: neon_canyon is wired into Track Select, Career Season 2, MP Track Voting, Server VALID_CIRCUITS & Engine Set-Pieces", () => {
  // Career Season 2
  const season2 = CAREER_SEASONS.find((s) => s.seasonNum === 2);
  assert.ok(season2, "Career Season 2 must exist");
  const s2NeonEvents = season2.events.filter((e) => e.circuitKey === "neon_canyon");
  assert.ok(s2NeonEvents.length >= 4, `Career Season 2 should feature neon_canyon events (found ${s2NeonEvents.length})`);

  // Career Series Chapter 2 & Daily Challenge
  const ch2 = CAREER_SERIES.find((c) => c.id === "neon-canyon");
  assert.ok(ch2 && ch2.circuitKey === "neon_canyon", "Career Chapter 2 must target neon_canyon");
  const driftDaily = DAILY_CHALLENGES.find((d) => d.id === "daily-drift-chain");
  assert.ok(driftDaily && driftDaily.circuitKey === "neon_canyon", "Daily drift challenge must target neon_canyon");

  // Track Select & Multiplayer Voting in main.js
  const mainSrc = fs.readFileSync(path.join(__dirname, "./main.js"), "utf8");
  assert.ok(mainSrc.includes('neon_canyon: "Neon Canyon & City"'), "Track Select CIRCUIT_SHORT must include neon_canyon");
  assert.ok(
    mainSrc.includes('{ key: "neon_canyon", title: "Neon Canyon & Coastal City", env: "NEON CITY" }'),
    "Multiplayer MP_LOBBY_TRACKS must include neon_canyon"
  );

  // Python server VALID_CIRCUITS
  const pySrc = fs.readFileSync(path.join(__dirname, "../../main.py"), "utf8");
  assert.ok(pySrc.includes('"neon_canyon"'), "GAME/main.py VALID_CIRCUITS must accept neon_canyon");

  // Engine set pieces, cable-stayed bridge, subway tunnel & twilight sky dome
  const engineSrc = fs.readFileSync(path.join(__dirname, "./engine.js"), "utf8");
  assert.ok(engineSrc.includes("function buildNeonCanyonSetPieces"), "engine.js must define buildNeonCanyonSetPieces");
  assert.ok(engineSrc.includes('br.style === "cable-stayed"'), "engine.js must render cable-stayed bay bridge");
  assert.ok(engineSrc.includes('matType === "subway"'), "engine.js must render Downtown Neon Subway Tunnel");
  assert.ok(engineSrc.includes("neonCanyonTwilight"), "engine.js must configure twilight-indigo city sky dome & PMREM");
});
