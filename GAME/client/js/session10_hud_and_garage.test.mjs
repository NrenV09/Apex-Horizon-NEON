import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Unified GARAGE menu merges Showroom + Garage Collection cleanly under GARAGE", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");

  // Main Hub button is labeled GARAGE instead of CAR SHOWROOM
  assert.match(html, /id="btn-hub-showroom"[\s\S]*?<span class="ah-act-label">GARAGE<\/span>/);
  assert.doesNotMatch(html, /CAR SHOWROOM/);
  assert.doesNotMatch(html, /id="btn-gc-to-showroom"/);

  // Unified GARAGE screen contains class filters, 10-car strip, hex class shield, 5-star tier, stage ticks, 5 workshop tabs, tab drawer, dual buy, test drive, and race
  const gcStart = html.indexOf('id="garage-collection-screen"');
  const srStart = html.indexOf('id="showroom-detail-screen"');
  assert.ok(gcStart > 0 && srStart > gcStart, "Unified garage section precedes hidden legacy compat section");
  const unifiedHtml = html.slice(gcStart, srStart);

  for (const token of [
    "ah-unified-garage",
    'aria-label="Garage"',
    "sr-class-shield",
    "sr-stars-row",
    "sr-stage-pill",
    "sr-stage-hatched",
    "sr-tabs-row",
    "sr-tab-tray",
    'data-sr-tab="upgrade"',
    'data-sr-tab="customize"',
    'data-sr-tab="bodykits"',
    'data-sr-tab="decals"',
    'data-sr-tab="parts"',
    "sr-glb-file-input",
    "gc-class-filters",
    "gc-car-strip",
    "btn-gc-buy-credits",
    "btn-gc-buy-tokens",
    "btn-sr-testdrive",
    "btn-gc-drive",
  ]) {
    assert.ok(unifiedHtml.includes(token), `Unified GARAGE screen must contain ${token}`);
  }

  // setMenuScreen routes legacy showroom calls directly to garage-collection and keeps srScreenEl hidden
  assert.match(mainJs, /nextScreen === "showroom-detail"[\s\S]*?"garage-collection"/);
  assert.match(mainJs, /if \(srScreenEl\) srScreenEl\.classList\.add\("hidden"\)/);

  // Right-docked drawer styles exist so center 3D car stays unobstructed
  assert.ok(css.includes(".ah-ug-right-wrap"));
  assert.ok(css.includes(".ah-ug-tab-tray"));
});

test("Session 10 HUD delivers translucent frosted glass plates, single curved glass Nitro sheet, circular cyan radar, LAN signal bars, floating rival tags & symbol-only driving buttons without drift/nitro popups", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");
  const engineJs = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");

  // Skewed HUD plates & circular glowing cyan radar minimap
  assert.ok(html.includes('class="a9-pos-plate ah-hud-skew"'));
  assert.ok(html.includes('class="a9-timer-plate ah-hud-skew"'));
  assert.ok(html.includes('class="a9-lap-plate ah-hud-skew"'));
  assert.ok(html.includes('class="a9-speedo-panel ah-hud-skew"'));
  assert.ok(html.includes('id="mm-circle-clip"'));
  assert.ok(html.includes("ah-radar-circle"));

  // Single sheet of curved glass with translucent blue nitro fill (no 28 segmented ticks)
  assert.ok(html.includes("ah-curved-nitro-svg"));
  assert.ok(html.includes('viewBox="0 0 460 56"'));
  assert.ok(html.includes('id="ah-nitro-glass-clip"'));
  assert.ok(html.includes('id="a9-nitro-glass-fill"'));
  assert.ok(html.includes('id="a9-nitro-glass-core"'));
  assert.doesNotMatch(html, /id="a9-nitro-ticks"/);
  assert.doesNotMatch(html, /id="hud-drift-meters"/);
  assert.doesNotMatch(html, /id="a9-nitro-callout"/);
  assert.doesNotMatch(html, /id="a9-stunt-alerts"/);
  assert.match(mainJs, /a9NitroGlassFill/);

  // Translucent frosted glass HUD CSS rules
  assert.match(css, /\.hud-layer \.a9-speedo-panel\.ah-hud-skew[\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /\.hud-layer \.a9-pos-plate\.ah-hud-skew[\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /\.hud-layer \.a9-brake-rev-btn\.ah-brake-symbol-btn[\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /\.hud-layer \.a9-brake-drift-pad\.ah-drift-symbol-btn[\s\S]*?backdrop-filter:\s*blur\(/);

  // Symbol-only HUD buttons with zero embedded text labels
  const symbolButtonIds = [
    "btn-pause-quick",
    "btn-cam-quick",
    "btn-reset-car",
    "t-left",
    "t-right",
    "t-brake",
    "t-gas",
    "t-drift-pad",
    "t-nitro",
  ];
  for (const id of symbolButtonIds) {
    const match = html.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?<\\/button>`));
    assert.ok(match, `HUD symbol button #${id} must exist`);
    assert.ok(match[0].includes("<svg"), `HUD button #${id} must render a vector symbol`);
    const stripped = match[0]
      .replace(/<svg[\s\S]*?<\/svg>/g, "")
      .replace(/<[^>]+>/g, "")
      .trim();
    assert.equal(stripped, "", `HUD button #${id} must contain zero embedded text, got "${stripped}"`);
  }
  const wheelZoneMatch = html.match(/<div id="touch-wheel-zone"[\s\S]*?<\/div>/);
  assert.ok(wheelZoneMatch && wheelZoneMatch[0].includes("<svg"));
  assert.doesNotMatch(wheelZoneMatch[0], /STEER/);
  assert.doesNotMatch(mainJs, /CAM · \$\{info\.name\}/);

  // LAN 4-bar signal meter
  assert.ok(html.includes('class="a9-sig-bars"'));
  assert.match(mainJs, /a9HudConn\.dataset\.bars\s*=/);

  // 3D world-projected floating rival tags (zero per-frame DOM creation via pool + engine.projectWorldToScreen)
  assert.ok(html.includes('id="hud-rival-tags"'));
  assert.match(engineJs, /function projectWorldToScreen\(/);
  assert.match(mainJs, /const rivalTagPool = \[\]/);
  assert.match(mainJs, /engine\.projectWorldToScreen\(/);

  // Circular translucent blue Nitro touch orb & DODO filter stripping
  assert.ok(html.includes("ah-nitro-orb-btn"));
  assert.ok(css.includes(".hud-layer .a9-nitro-btn.ah-nitro-orb-btn"));
  assert.ok(css.includes('body[data-quality="dodo"] .hud-layer .ah-curved-nitro-svg'));

  // Strict 100% offline compliance (zero external CDNs)
  assert.doesNotMatch(html, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/i);
  assert.doesNotMatch(css, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net/i);
});

test("Upgraded volumetric GLSL Nitro afterburners mount on heroCar.root with per-car exhaust ports, sparks, shock rings & cyan bounce light", () => {
  const engineJs = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");

  // Volumetric LatheGeometry GLSL shader plumes + Mach shock diamonds (not old ConeGeometry inside hidden sprungGroup)
  assert.match(engineJs, /const NITRO_PLUME_VS =/);
  assert.match(engineJs, /const NITRO_PLUME_FS =/);
  assert.match(engineJs, /machDiamonds/);
  assert.match(engineJs, /new THREE\.LatheGeometry\(outerPts/);
  assert.match(engineJs, /nitroFxGroup\.name = "HeroNitroAfterburners"/);
  assert.match(engineJs, /root\.add\(nitroFxGroup\)/);

  // Per-car exhaust alignment across all 10 GLBs + runtime GLB sync
  assert.match(engineJs, /function getExhaustPortsForCar\(/);
  assert.match(engineJs, /function syncHeroExhaustLayout\(/);
  for (const carPattern of ["mclaren", "nissan|gtr|r35", "porsche|gt3", "corvette|c7", "veneno|lamborghini", "bolide|bugatti", "ferrari|laferrari", "audi|r8", "fenyr", "dodge|dart"]) {
    assert.ok(engineJs.includes(carPattern), `getExhaustPortsForCar must map ${carPattern}`);
  }

  // Additive ionized plasma sparks, supersonic ignition shock rings & dynamic cyan asphalt PointLight
  assert.match(engineJs, /nitroSparkInstanced = new THREE\.InstancedMesh\(/);
  assert.match(engineJs, /function spawnNitroSpark\(/);
  assert.match(engineJs, /function spawnNitroShockRing\(/);
  assert.match(engineJs, /const heroNitroLight = new THREE\.PointLight\(/);
});
