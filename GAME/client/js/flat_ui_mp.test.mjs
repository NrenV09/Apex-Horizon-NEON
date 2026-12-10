import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require("./track.js");

const clientDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const modelsDir = path.resolve(clientDir, "../models");
const cssText = fs.readFileSync(path.join(clientDir, "css/hud.css"), "utf8");
const htmlText = fs.readFileSync(path.join(clientDir, "index.html"), "utf8");
const worldModel = JSON.parse(fs.readFileSync(path.join(modelsDir, "world.json"), "utf8"));

test("Apex Horizon UI CSS — loads offline bundled ChakraPetch/PlusJakartaSans/Rajdhani fonts and Cobalt-Blue / Electric-Cyan glass tokens", () => {
  const themeCss = fs.readFileSync(path.join(clientDir, "css/apex-theme.css"), "utf8");
  assert.match(cssText, /@font-face[\s\S]*ChakraPetch-Bold\.ttf/i, "Loads bundled ChakraPetch .ttf game font");
  assert.match(cssText, /@font-face[\s\S]*PlusJakartaSans-Variable\.ttf/i, "Loads bundled PlusJakartaSans .ttf game font");
  assert.match(cssText, /@font-face[\s\S]*Rajdhani-Bold\.ttf/i, "Loads bundled Rajdhani .ttf game font");
  assert.equal(/ui-monospace|SFMono-Regular|monospace/i.test(cssText), false, "No fallback monospace font in UI CSS");
  assert.match(themeCss, /--ah-accent-cyan:\s*#00e5ff/i, "Uses Electric-Cyan accent");
  assert.match(themeCss, /--ah-accent-cobalt:\s*#1ea8ff/i, "Uses Cobalt-Blue accent");
  assert.match(themeCss, /--ah-bg-canvas:\s*#07142c/i, "Uses Deep Cobalt-Navy canvas");
  assert.match(themeCss, /--ah-skew:\s*-12deg/i, "Uses 12deg skewed parallelogram geometry");
});

test("Apex Horizon UI HTML — Cobalt-Blue Main Hub (PFP/LVL 0/Credits/Tokens, Spec Card, 2x2 Mode Tiles, 10-Car Selector, RACE >> CTA, MP table)", () => {
  assert.match(htmlText, /id="input-callsign"/);
  assert.match(htmlText, /id="a9-level-label"/);
  assert.match(htmlText, /id="a9-credits-val"/);
  assert.match(htmlText, /id="a9-tokens-val"/);
  assert.match(htmlText, /id="btn-a9-settings"/);
  assert.match(htmlText, /id="btn-open-profile-modal"/);
  assert.match(htmlText, /id="profile-pfp-modal"/);
  assert.match(htmlText, /id="a9-blade-play"[\s\S]*CAREER/);
  assert.match(htmlText, /id="a9-blade-multiplayer"[\s\S]*MULTIPLAYER/);
  assert.match(htmlText, /id="a9-blade-garage"[\s\S]*CUSTOMIZE LIVERY/);
  assert.match(htmlText, /id="a9-blade-arena"[\s\S]*TIME-LIMITED/);
  assert.match(htmlText, /id="ah-car-carousel"/);
  assert.match(htmlText, /id="btn-launch-play"[\s\S]*id="ah-race-btn-label">RACE</);
  assert.match(htmlText, /id="btn-mp-host"[^>]*>HOST ROOM</);
  assert.match(htmlText, /id="btn-join-lobby"[^>]*>JOIN</);
  assert.match(htmlText, /<th>Player Name<\/th>/);
  assert.match(htmlText, /<th>Car<\/th>/);
  assert.match(htmlText, /<th>Status<\/th>/);
  assert.equal(/main\.py|btn-script|btn-title-script|btn-pause-script|btn-download-script|script-modal/i.test(htmlText), false, "No main.py download/view UI remains in index.html");
});

test("Starting grid spawns connected peers cleanly side-by-side without overlapping", () => {
  const coastal = globalThis.window.ApexTrack.createCircuitTrack(worldModel, "coastal");
  const pads = globalThis.window.ApexTrack.buildSpawnGrid(coastal, "circuit");
  assert.ok(pads.length >= 8);
  // Row 0 pairs (slot 0 left, slot 1 right) sit at identical progress u and >= 6m lateral separation
  assert.ok(Math.abs(pads[0].u - pads[1].u) < 1e-6, "P1 and P2 share the exact same front-row line");
  const frontRowDist = Math.hypot(pads[1].x - pads[0].x, pads[1].z - pads[0].z);
  assert.ok(frontRowDist >= 6.4 && frontRowDist <= 7.2, `Expected ~6.8m side-by-side spacing, got ${frontRowDist.toFixed(2)}m`);
  // Verify zero overlap across all 12 pads
  for (let i = 0; i < pads.length; i++) {
    for (let j = i + 1; j < pads.length; j++) {
      const d = Math.hypot(pads[i].x - pads[j].x, pads[i].z - pads[j].z);
      assert.ok(d >= 6.0, `Pads ${i} and ${j} overlap (${d.toFixed(2)}m)`);
    }
  }
});
