import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const engineSrc = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");
const netSrc = fs.readFileSync(path.join(ROOT, "js", "net.js"), "utf8");
const mainSrc = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");
const htmlSrc = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const cssSrc = fs.readFileSync(path.join(ROOT, "css", "hud.css"), "utf8");

test("engine.js accelerates terrain height lookups with spatial hash, early-out FBM skip, and baked bilinear heightfield", () => {
  assert.match(engineSrc, /checkPts\._spatial\s*=\s*\{\s*minX,\s*maxX,\s*minZ,\s*maxZ,\s*cellSize,\s*cells\s*\}/);
  assert.match(engineSrc, /if\s*\(\s*minDistSq\s*<=\s*safeClearSq\s*\)\s*\{\s*return baseTopY;/);
  assert.match(engineSrc, /function sampleBakedTerrainHeight\(hf,\s*wx,\s*wz\)/);
  assert.match(engineSrc, /const prebuiltLandGeo\s*=\s*mlDef/);
  assert.match(engineSrc, /const terrainHeightfield\s*=\s*prebuiltLandGeo/);
});

test("engine.js caches loaded track key to skip redundant rebuilds and pre-warms WebGL2 track shaders", () => {
  assert.match(engineSrc, /let loadedTrackKey\s*=/);
  assert.match(engineSrc, /function warmTrackShaders\(todKey,\s*weatherKey\)/);
  assert.match(engineSrc, /renderer\.compile\(scene,\s*camera\)/);
  assert.match(engineSrc, /scheduleIdleTrackWarmup\(\)/);
  assert.match(engineSrc, /getLoadedTrackKey:\s*\(\)\s*=>\s*loadedTrackKey/);
  assert.match(engineSrc, /if\s*\(!forceReload\s*&&\s*nextKey\s*&&\s*nextKey\s*===\s*loadedTrackKey/);
});

test("net.js supports map_loading / map_load_progress events and sendMapLoaded packet", () => {
  assert.match(netSrc, /d\.event\s*===\s*"map_loading"\s*\|\|\s*d\.event\s*===\s*"map_load_progress"/);
  assert.match(netSrc, /cb\.onMapLoading\(/);
  assert.match(netSrc, /function sendMapLoaded\(circuit,\s*loadToken\)/);
  assert.match(netSrc, /sendPacket\("map_loaded"/);
  assert.match(netSrc, /loadedPlayers:\s*Array\.isArray\(d\.loaded_players\)/);
  assert.match(netSrc, /sendMapLoaded,/);
});

test("main.js, index.html, and hud.css implement translucent waiting overlay, grid lock during sync, and fast circuit caching", () => {
  assert.match(htmlSrc, /id="mp-loading-banner"/);
  assert.match(htmlSrc, /WAITING FOR PLAYERS TO LOAD MAP/);
  assert.match(cssSrc, /\.mp-loading-banner\s*\{/);
  assert.match(cssSrc, /\.mp-load-chip\.ready\s*\{/);
  assert.match(mainSrc, /const alreadyLoaded\s*=/);
  assert.match(mainSrc, /function handleMpMapLoading\(info\)/);
  assert.match(mainSrc, /engine\.warmTrackShaders\(todPreset,\s*weather\)/);
  assert.match(mainSrc, /net\.sendMapLoaded\(targetCircuit,\s*activeToken\)/);
  assert.match(mainSrc, /if\s*\(mode\s*===\s*"playing"\s*&&\s*mpLoadState\.active\)\s*\{\s*gridLocked\s*=\s*true;/);
});
