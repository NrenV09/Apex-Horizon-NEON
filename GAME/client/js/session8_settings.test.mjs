import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_UI_SETTINGS,
  sanitizeUiSettings,
  createFreshPlayerProfile,
  migrateOrNormalizeProfile,
} from "./profilePfp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Session 8: Settings Hub DOM includes all 6 tabs, 5 Visual Quality tiers, 4 Camera Views, Control Schemes, Audio sliders, and footer actions", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

  // 6 Sidebar tabs
  for (const tab of ["all", "audio", "graphics", "gameplay", "account", "credits"]) {
    assert.ok(html.includes(`data-set-tab="${tab}"`), `Missing Settings tab: ${tab}`);
  }

  // 3 Control Schemes (Tilt / Tap / Virtual Wheel)
  assert.ok(html.includes('data-scheme="tilt"'));
  assert.ok(html.includes('data-scheme="tap"'));
  assert.ok(html.includes('data-scheme="wheel"'));
  assert.ok(html.includes("TILT TO STEER"));
  assert.ok(html.includes("TAP TO STEER"));
  assert.ok(html.includes("VIRTUAL WHEEL"));

  // 5 Visual Quality presets (DODO - ULTRA)
  for (const tier of ["dodo", "low", "medium", "high", "ultra"]) {
    assert.ok(html.includes(`data-set-qual="${tier}"`), `Missing quality tier: ${tier}`);
  }

  // Speedometer Units (KM/H & MPH) + live HUD unit label
  assert.ok(html.includes('data-set-unit="kmh"'));
  assert.ok(html.includes('data-set-unit="mph"'));
  assert.ok(html.includes('id="hud-speed-unit"'));

  // 4 Camera Views (Action / Close / Far / Immersive)
  assert.ok(html.includes('data-set-cam="0">ACTION<'));
  assert.ok(html.includes('data-set-cam="1">CLOSE<'));
  assert.ok(html.includes('data-set-cam="2">FAR<'));
  assert.ok(html.includes('data-set-cam="3">IMMERSIVE<'));

  // Audio sliders + Controls toggles + Footer buttons
  assert.ok(html.includes('id="set-steer-sens"'));
  assert.ok(html.includes('id="btn-set-autoaccel"'));
  assert.ok(html.includes('id="btn-set-horizontilt"'));
  assert.ok(html.includes('id="btn-set-motionblur"'));
  assert.ok(html.includes('id="set-music-vol"'));
  assert.ok(html.includes('id="set-sfx-vol"'));
  assert.ok(html.includes('id="btn-set-defaults"'));
  assert.ok(html.includes('id="btn-set-save"'));

  // Live Virtual Steering Wheel, Tilt indicator, and manual Gas pedal exist without duplicate IDs
  assert.equal((html.match(/id="touch-wheel-zone"/g) || []).length, 1);
  assert.equal((html.match(/id="t-gas"/g) || []).length, 1);
  assert.equal((html.match(/id="touch-tilt-badge"/g) || []).length, 1);
  assert.equal((html.match(/id="touch-steer-needle"/g) || []).length, 1);
});

test("Session 8: profilePfp uiSettings defaults, clamping, and persistence round-trip", () => {
  const fresh = createFreshPlayerProfile(false);
  assert.equal(fresh.level, 0);
  assert.deepEqual(fresh.uiSettings, { ...DEFAULT_UI_SETTINGS });
  assert.equal(fresh.touchAutoGas, true);

  const sanitized = sanitizeUiSettings({
    controlScheme: "wheel",
    steerSensitivity: 120,
    autoAccel: false,
    horizonTilt: false,
    units: "mph",
    motionBlur: false,
    cameraView: 2,
    musicVolume: 40,
    sfxVolume: 65,
    voiceChat: true,
  });
  assert.equal(sanitized.controlScheme, "wheel");
  assert.equal(sanitized.steerSensitivity, 100);
  assert.equal(sanitized.autoAccel, false);
  assert.equal(sanitized.horizonTilt, false);
  assert.equal(sanitized.units, "mph");
  assert.equal(sanitized.motionBlur, false);
  assert.equal(sanitized.cameraView, 2);
  assert.equal(sanitized.musicVolume, 40);
  assert.equal(sanitized.sfxVolume, 65);
  assert.equal(sanitized.voiceChat, true);

  const restored = migrateOrNormalizeProfile(
    {
      ...fresh,
      graphicsQuality: "dodo",
      uiSettings: sanitized,
      touchAutoGas: false,
    },
    fresh
  );
  assert.equal(restored.graphicsQuality, "dodo");
  assert.equal(restored.uiSettings.controlScheme, "wheel");
  assert.equal(restored.uiSettings.units, "mph");
  assert.equal(restored.uiSettings.cameraView, 2);
  assert.equal(restored.uiSettings.musicVolume, 40);
  assert.equal(restored.uiSettings.sfxVolume, 65);
  assert.equal(restored.touchAutoGas, false);
});

test("Session 8: audio.js exposes independent Music & Engine/SFX volume controls and setMuted()", () => {
  const code = fs.readFileSync(path.join(ROOT, "js", "audio.js"), "utf8");
  const sandbox = { window: {}, setTimeout };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  const eng = sandbox.window.ApexAudio.createAudioEngine();
  assert.equal(typeof eng.setMusicVolume, "function");
  assert.equal(typeof eng.setSfxVolume, "function");
  assert.equal(typeof eng.setMuted, "function");
  assert.equal(typeof eng.getVolumes, "function");

  assert.equal(eng.setMusicVolume(45), 45);
  assert.equal(eng.setSfxVolume(0), 0);
  assert.deepEqual({ ...eng.getVolumes() }, { musicVolume: 45, sfxVolume: 0, muted: true });

  eng.setMuted(false);
  assert.equal(eng.isMuted(), false);
  eng.setMusicVolume(150);
  eng.setSfxVolume(-20);
  assert.deepEqual({ ...eng.getVolumes() }, { musicVolume: 100, sfxVolume: 0, muted: false });
});

test("Session 8: engine.js wires 4 Camera Views, Horizon Tilt roll, and Motion Blur toggle", () => {
  const engineSrc = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");
  assert.ok(engineSrc.includes("camRollSmooth"), "Missing damped Horizon Tilt roll state");
  assert.ok(engineSrc.includes("state.horizonTilt !== false"), "Missing state.horizonTilt gate");
  assert.ok(engineSrc.includes("state.motionBlur !== false"), "Missing state.motionBlur gate");
  assert.ok(engineSrc.includes("camMode === 0 ? 7.6 : camMode === 1 ? 5.6 : camMode === 2 ? 10.2 : -0.35"));
  assert.ok(engineSrc.includes("camera.up.set("));
});

test("Session 8: iPadOS / mobile anti-zoom lock, pointer capture, and 100% offline compliance", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");
  const inputJs = fs.readFileSync(path.join(ROOT, "js", "input.js"), "utf8");

  assert.match(html, /user-scalable=no/);
  assert.match(html, /maximum-scale=1\.0/);
  assert.ok(css.includes("backdrop-filter: blur(8px);"));
  assert.ok(css.includes("body.gfx-dodo .ah-set-screen"));
  assert.ok(css.includes("touch-action: none;"));
  assert.ok(css.includes("-webkit-touch-callout: none;"));
  assert.ok(css.includes("min-height: 44px;"));
  assert.ok(css.includes('#touch-pad[data-control-scheme="wheel"] .a9-virtual-wheel'));
  assert.ok(css.includes('#touch-pad[data-auto-accel="false"] .a9-gas-pedal-btn'));
  assert.ok(inputJs.includes("setPointerCapture"));
  assert.ok(inputJs.includes("gesturestart"));

  // Strict 100% offline rule & zero main.py download buttons
  assert.doesNotMatch(html, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net|main\.py/i);
  assert.doesNotMatch(css, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/i);
});
