import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { CAREER_SEASONS, CAREER_SERIES, DAILY_CHALLENGES } from "./carCatalog.js";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");

require("./track.js");
require("./physics.js");
const trackMod = globalThis.window.ApexTrack;
const physMod = globalThis.window.ApexPhysics;

const worldModel = JSON.parse(fs.readFileSync(path.join(rootDir, "models/world.json"), "utf8"));
const carModels = JSON.parse(fs.readFileSync(path.join(rootDir, "models/cars.json"), "utf8"));
const tuningModels = JSON.parse(fs.readFileSync(path.join(rootDir, "models/tuning.json"), "utf8"));
const texturesCode = fs.readFileSync(path.join(rootDir, "client/js/textures.js"), "utf8");
const audioCode = fs.readFileSync(path.join(rootDir, "client/js/audio.js"), "utf8");
const engineCode = fs.readFileSync(path.join(rootDir, "client/js/engine.js"), "utf8");
const mainJsCode = fs.readFileSync(path.join(rootDir, "client/js/main.js"), "utf8");
const mainPyCode = fs.readFileSync(path.join(rootDir, "main.py"), "utf8");

test("Session 13: iceland circuit is ~5.0 km, banked, strictly zero ramps, with guardrail rub speed loss", () => {
  assert.ok(worldModel.circuits.iceland, "world.json must define iceland circuit");

  const track = trackMod.createCircuitTrack(worldModel, "iceland");
  assert.equal(track.key, "iceland");
  assert.ok(
    track.totalLength >= 4750 && track.totalLength <= 5250,
    `iceland circuit length should be ~5.0 km (got ${track.totalLength.toFixed(1)}m)`
  );

  // Strictly zero ramps or danger signs anywhere on Map 1
  assert.equal(track.flatRamps.length, 0, "iceland must have zero ramps");
  assert.equal(track.dangerSign, null, "iceland must have no danger-sign jump");
  assert.equal(track.hasSlantedBarrelRollRamps, false, "iceland must have zero barrel-roll ramps");
  assert.equal(track.hasAnyRamps, false, "iceland hasAnyRamps must be false");

  // Verify smooth corner banking exists on sweeping turns
  const maxBank = track.samples.reduce((m, s) => Math.max(m, Math.abs(s.bankAngle || 0)), 0);
  assert.ok(maxBank >= 0.025, `iceland must have smooth corner banking (maxBank=${maxBank})`);

  // Verify guardrail rub speed-loss physics works cleanly
  const car = physMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const pt = track.sampleAtProgress(0.04);
  car.x = pt.x + pt.rx * (track.RAIL_LIMIT + 0.5);
  car.y = pt.y;
  car.z = pt.z + pt.rz * (track.RAIL_LIMIT + 0.5);
  car.yaw = Math.atan2(pt.tx, pt.tz);
  car.vx = pt.tx * 52 + pt.rx * 4.5;
  car.vz = pt.tz * 52 + pt.rz * 4.5;
  car.speedKmh = Math.hypot(car.vx, car.vz) * 3.6;

  const beforeSpd = car.speedKmh;
  for (let i = 0; i < 40; i++) {
    physMod.stepPlayerVehicle(
      car,
      { throttle: 1, brake: 0, left: false, right: true, handbrake: false, nitro: false },
      track,
      1 / 120,
      "clear",
      false
    );
  }
  assert.ok(Math.abs(car.lateralOffset) <= track.RAIL_LIMIT + 0.08, "guardrail must contain car");
  assert.ok(car.speedKmh < beforeSpd - 1.5, `guardrail contact must scrub speed (${beforeSpd.toFixed(1)} -> ${car.speedKmh.toFixed(1)})`);
});

test("Session 13: iceland split-route (Basalt Tunnel + Glacier Ice Cavern) has clean diverge/merge, tunnel flags & AI pathing", () => {
  const track = trackMod.createCircuitTrack(worldModel, "iceland");

  assert.equal(track.shortcuts.length, 1, "iceland must define 1 mid-lap split-route shortcut");
  const sc = track.shortcutMap["iceland-glacier-bypass"];
  assert.ok(sc, "iceland-glacier-bypass shortcut must exist");
  assert.ok(sc.samples.length >= 24, "shortcut branch must have smooth spline samples");

  // C0 continuity at diverge & merge endpoints
  const mainStart = track.sampleAtProgress(sc.startU);
  const mainEnd = track.sampleAtProgress(sc.endU);
  const firstSc = sc.samples[0];
  const lastSc = sc.samples[sc.samples.length - 1];
  assert.ok(Math.hypot(firstSc.x - mainStart.x, firstSc.z - mainStart.z) < 0.8, "shortcut entry must attach cleanly");
  assert.ok(Math.hypot(lastSc.x - mainEnd.x, lastSc.z - mainEnd.z) < 0.8, "shortcut merge must attach cleanly");

  // Guardrails open at diverge & merge mouths
  assert.equal(track.isRailOpenAt(sc.startU + 0.004, sc.side), true, "main guardrail must open at diverge mouth");
  assert.equal(track.isRailOpenAt(sc.endU - 0.004, sc.side), true, "main guardrail must open at merge mouth");

  // Both main basalt tunnel and bypass glacier ice cavern flag inTunnel = true
  assert.equal(track.tunnels.length, 2, "iceland must define Basalt Tunnel + Glacier Ice Cavern");
  const basaltMid = track.sampleAtProgress(0.425);
  const basaltProj = track.projectPoint(basaltMid.x, basaltMid.z, basaltMid.y);
  assert.equal(basaltProj.inTunnel, true, "Basalt Tunnel main route must flag inTunnel = true");

  const iceMid = track.sampleBranchAtFrac(sc, 0.5);
  const iceProj = track.projectPoint(iceMid.x, iceMid.z, iceMid.y);
  assert.equal(iceProj.branchId, "iceland-glacier-bypass");
  assert.equal(iceProj.inTunnel, true, "Glacier Ice Cavern bypass must flag inTunnel = true");

  // Both Volcanic Lava Chasm Steel Bridge & Fjord Suspension Bridge flag onBridge = true
  assert.equal(track.bridges.length, 2, "iceland must define Lava Chasm Bridge + Fjord Suspension Bridge");
  assert.equal(track.bridges[0].style, "lava-truss");
  assert.equal(track.bridges[1].style, "suspension");
  const lavaBridgeMid = track.sampleAtProgress(0.27);
  const fjordBridgeMid = track.sampleAtProgress(0.59);
  assert.equal(track.projectPoint(lavaBridgeMid.x, lavaBridgeMid.z, lavaBridgeMid.y).onBridge, true);
  assert.equal(track.projectPoint(fjordBridgeMid.x, fjordBridgeMid.z, fjordBridgeMid.y).onBridge, true);

  // Independent AI rival spline pathing takes & cleanly merges out of Glacier Ice Cavern bypass
  const player = physMod.createPlayerVehicle(track, carModels, "porsche-911", tuningModels, "balanced");
  const rivals = physMod.createAiRivals(track, carModels);
  const bot = rivals[0];
  bot.lap = 2;
  bot.u = sc.startU - 0.004;
  bot.progress = (bot.lap - 1) + bot.u;
  bot.speedMps = 48;

  let enteredIceCavern = false;
  let mergedBackToMain = false;
  for (let step = 0; step < 1200; step++) {
    physMod.stepAiRivals(rivals, player, track, 1 / 60, false, "clear");
    if (bot.activeShortcutId === sc.id) {
      enteredIceCavern = true;
    } else if (enteredIceCavern && bot.activeShortcutId === null) {
      mergedBackToMain = true;
      break;
    }
  }
  assert.equal(enteredIceCavern, true, "AI rival must dynamically enter Glacier Ice Cavern bypass");
  assert.equal(mergedBackToMain, true, "AI rival must cleanly merge back onto main circuit after bypass");
});

test("Session 13: 512x512 basalt & glacial ice PBR textures and APEX HORIZON banner generate cleanly", () => {
  function makeMockCanvas() {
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
          fillText() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          quadraticCurveTo() {},
          arc() {},
          closePath() {},
          fill() {},
          stroke() {},
          save() {},
          restore() {},
          createLinearGradient() { return { addColorStop() {} }; },
          createRadialGradient() { return { addColorStop() {} }; },
          createImageData(w, h) {
            return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
          },
          getImageData(_x, _y, w, h) {
            return c._lastImg || { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
          },
          putImageData(img) {
            c._lastImg = img;
          },
        };
      },
    };
    return c;
  }

  class MockCanvasTexture {
    constructor(canvas) {
      this.image = canvas;
      this.wrapS = 1001;
      this.wrapT = 1001;
      this.colorSpace = "";
      this.anisotropy = 1;
      this.repeat = { x: 1, y: 1, set(x, y) { this.x = x; this.y = y; } };
    }
  }

  const sandbox = {
    window: {},
    document: { createElement: (tag) => (tag === "canvas" ? makeMockCanvas() : {}) },
    THREE: {
      CanvasTexture: MockCanvasTexture,
      RepeatWrapping: 1000,
      ClampToEdgeWrapping: 1001,
      SRGBColorSpace: "srgb",
      NoColorSpace: "",
    },
    Math,
    Uint8ClampedArray,
    Float32Array,
  };
  vm.createContext(sandbox);
  vm.runInContext(texturesCode, sandbox);

  const pbr = sandbox.window.ApexTextures.createPbrTextures(sandbox.THREE, 16);
  for (const key of ["basaltAlbedo", "basaltNormal", "basaltRoughness", "glacialIceAlbedo", "glacialIceNormal", "glacialIceRoughness"]) {
    assert.ok(pbr[key], `Missing texture ${key}`);
    assert.equal(pbr[key].image.width, 512, `${key} must be 512px wide`);
    assert.equal(pbr[key].image.height, 512, `${key} must be 512px tall`);
  }
  assert.equal(pbr.basaltAlbedo.colorSpace, "srgb");
  assert.equal(pbr.glacialIceAlbedo.colorSpace, "srgb");
  assert.equal(pbr.basaltNormal.colorSpace, "");
  assert.equal(pbr.glacialIceRoughness.colorSpace, "");

  const banner = sandbox.window.ApexTextures.buildApexBannerCanvas("APEX HORIZON", "ICELAND");
  assert.equal(banner.width, 512);
  assert.equal(banner.height, 128);
});

test("Session 13: WebAudio ConvolverNode tunnel reverb activates when car.inTunnel is true and clears outdoors", () => {
  let convolverCreated = false;
  let lastReverbWetTarget = null;

  class MockAudioContext {
    constructor() {
      this.sampleRate = 44100;
      this.currentTime = 1.0;
      this.state = "running";
      this.destination = {};
    }
    resume() { return Promise.resolve(); }
    createOscillator() {
      return { type: "sine", frequency: { value: 0, setTargetAtTime() {} }, connect() {}, start() {} };
    }
    createBiquadFilter() {
      return { type: "lowpass", frequency: { value: 0, setTargetAtTime() {} }, Q: { value: 1 }, connect() {} };
    }
    createGain() {
      const node = {
        gain: {
          value: 0,
          setTargetAtTime(v) {
            node._lastTarget = v;
            if (node._isReverbWet) lastReverbWetTarget = v;
          },
        },
        connect(dest) {
          if (dest && dest._isConvolver) node._isReverbSend = true;
          if (node._fromConvolver) node._isReverbWet = true;
        },
      };
      return node;
    }
    createBuffer(ch, len) {
      const chans = Array.from({ length: ch }, () => new Float32Array(len));
      return { getChannelData: (i) => chans[i] };
    }
    createBufferSource() {
      return { buffer: null, loop: false, connect() {}, start() {} };
    }
    createConvolver() {
      convolverCreated = true;
      return {
        _isConvolver: true,
        buffer: null,
        connect(dest) {
          dest._fromConvolver = true;
          dest._isReverbWet = true;
        },
      };
    }
  }

  const sandbox = { window: { AudioContext: MockAudioContext }, Math, Float32Array, setTimeout };
  vm.createContext(sandbox);
  vm.runInContext(audioCode, sandbox);

  const audio = sandbox.window.ApexAudio.createAudioEngine();
  audio.unlockFromGesture();
  assert.equal(convolverCreated, true, "Audio engine must create a ConvolverNode for tunnel reverb");

  audio.update({ rpm: 5200, speedKmh: 210, inTunnel: true, tireSlip: [0, 0, 0, 0] }, true, "clear");
  assert.equal(audio.isTunnelReverbActive(), true);
  assert.ok(lastReverbWetTarget > 0.2, `tunnel reverb wet gain must rise inside tunnel (got ${lastReverbWetTarget})`);

  audio.update({ rpm: 5200, speedKmh: 210, inTunnel: false, tireSlip: [0, 0, 0, 0] }, true, "clear");
  assert.equal(audio.isTunnelReverbActive(), false);
  assert.equal(lastReverbWetTarget, 0, "tunnel reverb wet gain must drop to 0 outdoors");
});

test("Session 13: iceland is wired into Track Select, Career Season 1, MP Voting, Server VALID_CIRCUITS & Aurora/Lava Engine Set-Pieces", () => {
  // Server VALID_CIRCUITS
  assert.match(mainPyCode, /VALID_CIRCUITS\s*=\s*\([^)]*"iceland"/, "GAME/main.py VALID_CIRCUITS must include iceland");

  // Career Season 1, Career Series Chapter 1 & Daily Challenges
  const season1 = CAREER_SEASONS[0];
  assert.equal(season1.events[0].circuitKey, "iceland", "Career Season 1 Event 1 must run on iceland");
  assert.equal(season1.events[5].circuitKey, "iceland", "Career Season 1 Boss Duel must run on iceland");
  assert.equal(CAREER_SERIES[0].circuitKey, "iceland", "Career Series Chapter 1 must point to iceland");
  assert.equal(DAILY_CHALLENGES.find((d) => d.id === "tle-iceland-cup").circuitKey, "iceland");

  // Track Select & Multiplayer Track Voting
  assert.match(mainJsCode, /iceland:\s*"Icelandic Glacier"/, "CIRCUIT_SHORT must include iceland");
  assert.match(mainJsCode, /\{\s*key:\s*"iceland",\s*title:\s*"Icelandic Volcanic Glacier"/, "MP_LOBBY_TRACKS must wire iceland into Multiplayer Track Voting");

  // Engine signature set-pieces, Aurora Borealis, Lava Chasm shader & Geothermal steam scaling
  assert.match(engineCode, /uniform float uAurora;/, "SKY_FS must include uAurora uniform");
  assert.match(engineCode, /LAVA_CHASM_FS/, "engine.js must define molten magma river shader");
  assert.match(engineCode, /br\.style === "lava-truss"/, "buildTrackBridges must render lava-truss steel bridge");
  assert.match(engineCode, /function buildIcelandSetPieces/, "engine.js must implement Icelandic Harbor/Geothermal/Fjord set-pieces");
  assert.match(engineCode, /wantGeothermalSteam\s*=\s*!isMenuGarage && cfg\.particlesEnabled !== false && highTier/, "Geothermal steam plumes must scale to MEDIUM-ULTRA only");
});
