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

test("Session 16: Nevada 5.0 km circuit geometry, banking, zero self-intersection, strictly zero ramps & guardrail rub speed loss", () => {
  const { ApexTrack, ApexPhysics } = loadApexModules();
  const track = ApexTrack.createCircuitTrack(worldJson, "nevada");
  assert.ok(track, "nevada track should build cleanly");
  assert.equal(track.key, "nevada");
  assert.equal(track.isArena, false);

  // 5.0 km length (~4750m - 5250m)
  assert.ok(
    track.totalLength >= 4750 && track.totalLength <= 5250,
    `Nevada circuit length should be ~5.0 km (got ${track.totalLength.toFixed(1)}m)`
  );

  // Strictly zero ramps / jumps / barrel-roll slants anywhere
  assert.equal(track.def.hasSlantedBarrelRollRamps, false);
  assert.equal(track.def.hasAnyRamps, false);
  assert.equal(track.flatRamps.length, 0);
  assert.equal(track.dangerSign, null);

  // Smooth C1 banking present and bounded
  const maxBankDeg = Math.max(...track.samples.map((s) => Math.abs(s.bankAngle || 0) * (180 / Math.PI)));
  assert.ok(maxBankDeg >= 2.0 && maxBankDeg <= 14.0, `Expected smooth desert sweeper banking, got ${maxBankDeg.toFixed(2)} deg`);

  // Zero self-intersection across non-adjacent spline points
  const samples = track.samples;
  const n = samples.length;
  let minNonAdjDist = Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 30; j < n - 30; j++) {
      const dist = Math.hypot(samples[i].x - samples[j].x, samples[i].z - samples[j].z);
      if (dist < minNonAdjDist) minNonAdjDist = dist;
    }
  }
  assert.ok(minNonAdjDist >= 85, `Expected >= 85m non-adjacent clearance (got ${minNonAdjDist.toFixed(1)}m)`);

  // Guardrail + concrete Jersey barrier rub physics: speed loss & inward containment
  const player = ApexPhysics.createPlayerVehicle(track, carsJson, "porsche-911", tuningJson, "balanced");
  const pt = track.sampleAtProgress(0.05);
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
      "clear",
      false
    );
  }
  assert.ok(Math.abs(player.lateralOffset) <= track.RAIL_LIMIT + 0.08, "Guardrail / Jersey barrier must contain car on Nevada circuit");
  assert.ok(player.speedKmh < beforeSpd - 1.5, `Scraping Nevada guardrail/Jersey barrier must apply speed-loss rub physics (${beforeSpd.toFixed(1)} -> ${player.speedKmh.toFixed(1)})`);
});

test("Session 16: Nevada Split-Route (Hydro-Dam Crest Highway vs Spillway Bedrock Bore Tunnel), Intake Gallery, Steel Gorge Arch Bridge & AI Branching", () => {
  const { ApexTrack, ApexPhysics } = loadApexModules();
  const track = ApexTrack.createCircuitTrack(worldJson, "nevada");

  assert.equal(track.shortcuts.length, 1, "Nevada has 1 mid-lap split-route shortcut");
  const bypass = track.shortcuts[0];
  assert.equal(bypass.id, "nevada-spillway-bypass");
  assert.equal(bypass.style, "rock-tunnel");

  // Clean C1 diverge & merge alignment (< 1.0m seam error)
  const entryMain = track.sampleAtProgress(bypass.startU);
  const exitMain = track.sampleAtProgress(bypass.endU);
  const entryDist = Math.hypot(bypass.entrySample.x - entryMain.x, bypass.entrySample.z - entryMain.z);
  const exitDist = Math.hypot(bypass.exitSample.x - exitMain.x, bypass.exitSample.z - exitMain.z);
  assert.ok(entryDist < 1.0, `Spillway bypass diverge alignment < 1m (got ${entryDist.toFixed(3)}m)`);
  assert.ok(exitDist < 1.0, `Spillway bypass merge alignment < 1m (got ${exitDist.toFixed(3)}m)`);

  // Main guardrails must open cleanly at diverge & merge throats
  assert.equal(track.isRailOpenAt(bypass.startU + 0.01, bypass.side), true);
  assert.equal(track.isRailOpenAt(bypass.endU - 0.01, bypass.side), true);

  // Tunnels: Spillway Bedrock Bore Tunnel (branch) + Hydro-Dam Intake Gallery (main route)
  assert.equal(track.tunnels.length, 2, "Nevada has 2 tunnel sections (Spillway Bore + Dam Intake Gallery)");
  const spillwayTunnel = track.tunnels.find((t) => t.id === "nevada-spillway-tunnel");
  const intakeGallery = track.tunnels.find((t) => t.id === "nevada-intake-gallery");
  assert.ok(spillwayTunnel, "Spillway Bedrock Bore Tunnel present");
  assert.equal(spillwayTunnel.branchId, "nevada-spillway-bypass");
  assert.equal(spillwayTunnel.material, "rock");
  assert.ok(intakeGallery, "Hydro-Dam Intake Gallery present");
  assert.equal(intakeGallery.material, "intake-gallery");

  // Projecting inside Spillway Bore Tunnel triggers inTunnel: true (tunnel fog 0.0004 & WebAudio ConvolverNode reverb)
  const midBypass = bypass.samples[Math.floor(bypass.samples.length * 0.5)];
  const projBypass = track.projectPoint(midBypass.x, midBypass.z, 0, bypass.id);
  assert.equal(projBypass.inTunnel, true, "Spillway Bedrock Bore Tunnel triggers inTunnel=true");

  // Projecting inside Hydro-Dam Intake Gallery triggers inTunnel: true
  const midIntake = track.sampleAtProgress(0.238);
  const projIntake = track.projectPoint(midIntake.x, midIntake.z, 0, null);
  assert.equal(projIntake.inTunnel, true, "Hydro-Dam Intake Gallery triggers inTunnel=true");

  // Bridges: Monumental Hydro-Dam Crest Highway + Colorado Steel Gorge Arch Bridge (zero ramp)
  assert.equal(track.bridges.length, 2, "Nevada has 2 bridge spans (Hydro-Dam Crest + Steel Gorge Arch Bridge)");
  const damCrest = track.bridges.find((b) => b.id === "nevada-dam-crest");
  const archBridge = track.bridges.find((b) => b.id === "nevada-gorge-arch-bridge");
  assert.ok(damCrest && damCrest.style === "dam-crest", "Hydro-Dam Crest bridge defined");
  assert.ok(archBridge && archBridge.style === "steel-arch", "Steel Gorge Arch Bridge defined");

  const midDam = track.sampleAtProgress(0.36);
  const projDam = track.projectPoint(midDam.x, midDam.z, 0, null);
  assert.equal(projDam.onBridge, true, "Hydro-Dam Crest Highway reports onBridge=true");
  assert.equal(projDam.inTunnel, false, "Open Hydro-Dam Crest Highway is outdoors (inTunnel=false)");

  const midBridge = track.sampleAtProgress(0.535);
  const projBridge = track.projectPoint(midBridge.x, midBridge.z, 0, null);
  assert.equal(projBridge.onBridge, true, "Steel Gorge Arch Bridge reports onBridge=true");

  // Independent AI rival branching & clean merge through Spillway Bedrock Bore Tunnel
  const player = ApexPhysics.createPlayerVehicle(track, carsJson, "porsche-911", tuningJson, "balanced");
  const rivals = ApexPhysics.createAiRivals(track, carsJson);
  assert.ok(rivals.length >= 6, "AI rivals must spawn cleanly on nevada");
  const bot = rivals[0];
  bot.lap = 2;
  bot.u = bypass.startU - 0.004;
  bot.progress = (bot.lap - 1) + bot.u;
  bot.speedMps = 48;

  let enteredBranch = false;
  let mergedBack = false;
  for (let step = 0; step < 1800; step++) {
    ApexPhysics.stepAiRivals(rivals, player, track, 1 / 60, false, "clear");
    if (bot.activeShortcutId === bypass.id) {
      enteredBranch = true;
    } else if (enteredBranch && bot.activeShortcutId === null) {
      mergedBack = true;
      break;
    }
  }
  assert.equal(enteredBranch, true, "AI rival targeting Spillway Bore bypass must enter the branch cleanly");
  assert.equal(mergedBack, true, "AI rival exiting Spillway Bore bypass must merge cleanly back onto the main Nevada highway");
});

test("Session 16: Preserved calibrated lighting, selective bloom, asphalt contrast, tunnel fog (0.0004) & DODO scaling", () => {
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.toneMapping, "ACESFilmicToneMapping");
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.toneMappingExposure, 0.95);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.tunnelFogDensity, 0.0004);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.fogDensity, 0.0018);
  assert.equal(HIGH_TIER_LIGHTING_CONFIG.roadBaseColor, 0x181c24);
  assert.ok(HIGH_TIER_LIGHTING_CONFIG.roadMaxEnvMapIntensity <= 0.65);

  for (const tier of ["high", "ultra"]) {
    const cfg = GRAPHICS_PRESET_CONFIGS[tier];
    assert.equal(cfg.bloom.threshold, 0.92, `${tier} bloom.threshold preserved at 0.92`);
    assert.ok(cfg.bloom.strength >= 0.35 && cfg.bloom.strength <= 0.45, `${tier} bloom.strength within 0.35-0.45`);
    assert.equal(cfg.bloom.radius, 0.25, `${tier} bloom.radius preserved at 0.25`);
  }
  for (const tier of ["medium", "high", "ultra"]) {
    assert.equal(computeFogDensity(tier, 0.0, true), 0.0004, `${tier} tunnel fog density drops to 0.0004`);
  }

  const dodo = GRAPHICS_PRESET_CONFIGS.dodo;
  assert.equal(dodo.fogEnabled, false);
  assert.equal(dodo.particlesEnabled, false);
  assert.equal(dodo.shadowsEnabled, false);
  assert.equal(dodo.wetReflections, 0.0);
});

test("Session 16: Procedural 512x512 Nevada PBR textures (Desert Asphalt, Mojave Canyon Rock, Dam Concrete) & Vintage Motel Sign", () => {
  const texSrc = fs.readFileSync(path.join(__dirname, "textures.js"), "utf8");
  const fakeDocument = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const c = {
        width: 0,
        height: 0,
        _imgData: null,
        getContext() {
          return {
            fillStyle: "",
            strokeStyle: "",
            lineWidth: 1,
            font: "",
            textAlign: "",
            textBaseline: "",
            clearRect() {},
            createImageData(w, h) {
              return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
            getImageData(x, y, w, h) {
              return c._imgData || { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
            putImageData(img) {
              c._imgData = img;
            },
            createLinearGradient() {
              return { addColorStop() {} };
            },
            createRadialGradient() {
              return { addColorStop() {} };
            },
            fillRect() {},
            strokeRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            quadraticCurveTo() {},
            closePath() {},
            arc() {},
            ellipse() {},
            fill() {},
            stroke() {},
            fillText() {},
          };
        },
      };
      return c;
    },
  };
  const fakeThree = {
    SRGBColorSpace: "srgb",
    NoColorSpace: "",
    RepeatWrapping: 1000,
    ClampToEdgeWrapping: 1001,
    CanvasTexture: class {
      constructor(image) {
        this.image = image;
        this.colorSpace = "";
        this.repeat = { set(x, y) { this.x = x; this.y = y; } };
      }
    },
  };
  const sandbox = { window: {}, document: fakeDocument, Math, Float32Array, Uint8ClampedArray, console };
  vm.runInNewContext(texSrc, sandbox);
  const api = sandbox.window.ApexTextures;
  assert.ok(api && typeof api.createPbrTextures === "function");
  assert.equal(typeof api.buildDesertMotelSignCanvas, "function");

  const pbr = api.createPbrTextures(fakeThree, 8);
  const srgbKeys = ["nevadaAsphaltAlbedo", "nevadaCanyonRockAlbedo", "nevadaConcreteAlbedo"];
  const linearKeys = [
    "nevadaAsphaltNormal", "nevadaAsphaltRoughness",
    "nevadaCanyonRockNormal", "nevadaCanyonRockRoughness",
    "nevadaConcreteNormal", "nevadaConcreteRoughness",
  ];
  for (const k of srgbKeys) {
    assert.ok(pbr[k], `${k} created`);
    assert.equal(pbr[k].colorSpace, "srgb", `${k} must be SRGBColorSpace`);
    assert.equal(pbr[k].image.width, 512, `${k} width === 512`);
    assert.equal(pbr[k].image.height, 512, `${k} height === 512`);
    assert.ok(api.TEXTURE_COLORSPACE_SPEC.srgb.includes(k), `${k} listed in TEXTURE_COLORSPACE_SPEC.srgb`);
  }
  for (const k of linearKeys) {
    assert.ok(pbr[k], `${k} created`);
    assert.equal(pbr[k].colorSpace, "", `${k} must be NoColorSpace`);
    assert.equal(pbr[k].image.width, 512, `${k} width === 512`);
    assert.equal(pbr[k].image.height, 512, `${k} height === 512`);
    assert.ok(api.TEXTURE_COLORSPACE_SPEC.linear.includes(k), `${k} listed in TEXTURE_COLORSPACE_SPEC.linear`);
  }

  // Verify non-flat pixel variation on procedural Nevada albedo maps
  for (const k of ["nevadaAsphaltAlbedo", "nevadaCanyonRockAlbedo", "nevadaConcreteAlbedo"]) {
    const data = pbr[k].image._imgData.data;
    let minR = 255;
    let maxR = 0;
    for (let i = 0; i < data.length; i += 64) {
      if (data[i] < minR) minR = data[i];
      if (data[i] > maxR) maxR = data[i];
    }
    assert.ok(maxR - minR >= 24, `${k} has rich procedural variation (spread=${maxR - minR})`);
  }

  const motelCanvas = api.buildDesertMotelSignCanvas("STARLIGHT MOTEL", "US-93 · VACANCY", "#f59e0b");
  assert.equal(motelCanvas.width, 512);
  assert.equal(motelCanvas.height, 256);
});

test("Session 16: Track Select, Career Season 4, Multiplayer Voting, Server VALID_CIRCUITS & Engine Landmark Wiring", () => {
  // All 4 maps present in world.json
  assert.deepEqual(Object.keys(worldJson.circuits), ["iceland", "neon_canyon", "tokyo", "nevada"]);

  // Career Chapter 4 & Season 4 wired to nevada
  const ch4 = CAREER_SERIES.find((c) => c.circuitKey === "nevada");
  assert.ok(ch4, "CAREER_SERIES includes Chapter 4 for nevada");
  assert.equal(ch4.name, "NEVADA HYDRO-DAM");

  const s4 = CAREER_SEASONS.find((s) => s.seasonNum === 4);
  assert.ok(s4, "Career Season 4 exists");
  assert.match(s4.name, /NEVADA|HYDRO-DAM/i);
  const s4NevadaEvents = s4.events.filter((e) => e.circuitKey === "nevada");
  assert.ok(s4NevadaEvents.length >= 4, `Career Season 4 headlines nevada (>= 4 events, got ${s4NevadaEvents.length})`);

  const nevadaTle = DAILY_CHALLENGES.find((c) => c.circuitKey === "nevada");
  assert.ok(nevadaTle, "DAILY_CHALLENGES includes a Nevada Hydro-Dam event");

  // Main client Track Select & MP Lobby Voting
  const mainJs = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
  assert.match(mainJs, /nevada:\s*"Nevada Hydro-Dam"/);
  assert.match(mainJs, /key:\s*"nevada"/);

  // Python server VALID_CIRCUITS
  const mainPy = fs.readFileSync(path.join(ROOT_DIR, "main.py"), "utf8");
  assert.match(mainPy, /VALID_CIRCUITS\s*=\s*\("iceland",\s*"neon_canyon",\s*"tokyo",\s*"nevada"\)/);

  // Engine landmarks, golden-dusk atmosphere, warm dusty-slate fog & dust motes
  const engineJs = fs.readFileSync(path.join(__dirname, "engine.js"), "utf8");
  assert.ok(engineJs.includes("function buildNevadaSetPieces("), "buildNevadaSetPieces implemented");
  assert.ok(engineJs.includes('br.style === "steel-arch"'), "Steel Gorge Arch Bridge style implemented");
  assert.ok(engineJs.includes('br.style === "dam-crest"'), "Hydro-Dam Crest bridge style implemented");
  assert.ok(engineJs.includes("nevadaDustSystem"), "Pooled desert dust motes system implemented");
  assert.ok(engineJs.includes("0x181c28"), "Warm dusty-slate distance fog (0x181c28) applied on Nevada");
  assert.ok(engineJs.includes("STARLIGHT MOTEL") && engineJs.includes("CANYON DINER"), "Vintage roadside neon motel/diner signs wired");
});
