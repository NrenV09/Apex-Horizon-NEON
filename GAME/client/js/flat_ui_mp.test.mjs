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

test("Flat UI CSS — zero box-shadow, text-shadow, backdrop-filter, clip-path, skewX, or gradients", () => {
  const forbidden = [
    /box-shadow\s*:/i,
    /text-shadow\s*:/i,
    /backdrop-filter\s*:/i,
    /clip-path\s*:/i,
    /skewX\s*\(/i,
    /linear-gradient\s*\(/i,
    /radial-gradient\s*\(/i,
  ];
  for (const rx of forbidden) {
    assert.equal(rx.test(cssText), false, `Forbidden CSS pattern found: ${rx}`);
  }
  assert.match(cssText, /#111318/i, "Uses solid dark #111318 background");
  assert.match(cssText, /#2a2e39/i, "Uses crisp 1px #2A2E39 border");
  assert.match(cssText, /#ffe600/i, "Uses solid #FFE600 RACE accent");
  assert.match(cssText, /@font-face[\s\S]*Rajdhani-Bold\.ttf/i, "Loads bundled Rajdhani .ttf game font");
  assert.match(cssText, /@font-face[\s\S]*Exo2-Variable\.ttf/i, "Loads bundled Exo 2 .ttf game font");
  assert.equal(/ui-monospace|SFMono-Regular|monospace/i.test(cssText), false, "No fallback monospace font in UI CSS");
  assert.match(cssText, /--radius-card:\s*14px/i, "Uses 14px rounded corners on cards/panels/modals");
  assert.match(cssText, /--radius-control:\s*10px/i, "Uses 10px rounded corners on buttons/inputs");
  assert.match(cssText, /--radius-pill:\s*999px/i, "Uses 999px pill radius on status badges/tags");
});

test("Flat UI HTML — top bar editable name, bottom tabs + RACE button, car info, multiplayer table, and no main.py download UI", () => {
  assert.match(htmlText, /id="input-callsign"/);
  assert.match(htmlText, /id="a9-level-label"/);
  assert.match(htmlText, /id="a9-credits-val"/);
  assert.match(htmlText, /id="a9-tokens-val"/);
  assert.match(htmlText, /id="btn-a9-settings"/);
  assert.match(htmlText, /id="a9-blade-play"[^>]*>PLAY</);
  assert.match(htmlText, /id="a9-blade-multiplayer"[^>]*>MULTIPLAYER</);
  assert.match(htmlText, /id="a9-blade-garage"[^>]*>GARAGE</);
  assert.match(htmlText, /id="a9-blade-arena"[^>]*>ARENA</);
  assert.match(htmlText, /id="btn-launch-play"[^>]*>RACE</);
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
