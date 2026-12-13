import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CAREER_SERIES, DAILY_CHALLENGES, renderCareerBannerSvg } from "./carCatalog.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Local racing fonts (Chakra Petch + Plus Jakarta Sans) are bundled in /assets/fonts with zero external CDNs", () => {
  const fontFiles = [
    "ChakraPetch-SemiBold.ttf",
    "ChakraPetch-Bold.ttf",
    "ChakraPetch-BoldItalic.ttf",
    "PlusJakartaSans-Variable.ttf",
  ];
  for (const file of fontFiles) {
    const full = path.join(ROOT, "assets", "fonts", file);
    assert.ok(fs.existsSync(full), `Missing bundled font: ${file}`);
    assert.ok(fs.statSync(full).size > 20000, `Font file too small: ${file}`);
  }

  const hudCss = fs.readFileSync(path.join(ROOT, "css", "hud.css"), "utf8");
  assert.match(hudCss, /url\("\/assets\/fonts\/ChakraPetch-Bold\.ttf"\)/);
  assert.match(hudCss, /url\("\/assets\/fonts\/ChakraPetch-BoldItalic\.ttf"\)/);
  assert.match(hudCss, /url\("\/assets\/fonts\/PlusJakartaSans-Variable\.ttf"\)/);
  assert.match(hudCss, /--font-display:\s*"Chakra Petch"/);
  assert.match(hudCss, /--font-ui:\s*"Plus Jakarta Sans"/);
  assert.doesNotMatch(hudCss, /fonts\.googleapis\.com|fonts\.gstatic\.com|https?:\/\//i);
});

test("Clean boxless stats, smooth rounded corners (12px / 9px / 999px), and compact 250-270px side panels", () => {
  const css = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");
  assert.ok(css.includes(".ah-spec-card,\n.ah-gc-left,\n.ah-sr-card {\n  background: transparent !important;"));
  assert.ok(css.includes("1px solid rgba(255, 255, 255, 0.14)"));
  assert.ok(css.includes("border-radius: 12px !important;"));
  assert.ok(css.includes("border-radius: 9px !important;"));
  assert.ok(css.includes("border-radius: 999px !important;"));
  assert.match(css, /\.ah-hub-left\s*\{\s*width:\s*258px;/);
  assert.match(css, /\.ah-hub-right\s*\{\s*width:\s*266px;/);
  assert.match(css, /\.ah-gc-left\s*\{\s*width:\s*268px;/);
  assert.match(css, /\.ah-gc-right\s*\{\s*width:\s*256px;/);
  assert.match(css, /\.ah-set-sidebar\s*\{[^}]*width:\s*252px;/);
});

test("Profile LVL 0 with editable topbar name pill, selectable PFP, dual currencies, and zero main.py download buttons", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="topbar-callsign-input"'));
  assert.ok(html.includes('id="btn-open-profile-modal"'));
  assert.ok(html.includes('id="a9-level-label"'));
  assert.ok(html.includes("LVL 0"));
  assert.ok(html.includes('id="a9-credits-val"'));
  assert.ok(html.includes('id="a9-tokens-val"'));
  assert.doesNotMatch(html, /main\.py/i, "No main.py download button or modal should exist in UI");
  assert.doesNotMatch(html, /Fusion Coin|Fuel Tank|Blueprint/i);
});

test("Session 5 Settings screen includes 6 tabs, 5-tier DODO quality selector, sliders, toggles, and footer actions", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="settings-screen"'));
  assert.ok(html.includes('data-set-qual="dodo"'));
  assert.ok(html.includes('data-set-qual="low"'));
  assert.ok(html.includes('data-set-qual="medium"'));
  assert.ok(html.includes('data-set-qual="high"'));
  assert.ok(html.includes('data-set-qual="ultra"'));
  assert.ok(html.includes('id="btn-set-defaults"'));
  assert.ok(html.includes('id="btn-set-save"'));
  assert.ok(html.includes('id="set-steer-sens"'));
  assert.ok(html.includes('id="set-music-vol"'));
  assert.ok(html.includes('id="set-sfx-vol"'));
});

test("Session 5 Career & Season Events includes the 4-map lineup (Iceland, Neon Canyon & City, Tokyo Expressway, Nevada Hydro-Dam)", () => {
  assert.equal(CAREER_SERIES.length, 4);
  const names = CAREER_SERIES.map((c) => c.name);
  assert.deepEqual(names, ["ICELAND", "NEON CANYON & CITY", "TOKYO EXPRESSWAY", "NEVADA HYDRO-DAM"]);
  for (const item of CAREER_SERIES) {
    assert.ok(item.rewardCredits > 0);
    assert.ok(item.rewardTokens > 0);
    const svg = renderCareerBannerSvg(item);
    assert.ok(svg.startsWith("<svg"));
    assert.doesNotMatch(svg, /https?:\/\//i);
  }
  assert.equal(DAILY_CHALLENGES.length, 4);
  for (const ch of DAILY_CHALLENGES) {
    assert.ok(ch.rewardCredits > 0);
    assert.ok(ch.rewardTokens > 0);
  }

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="career-screen"'));
  assert.ok(html.includes('id="career-series-grid"'));
  assert.ok(html.includes('id="career-events-grid"'));
  assert.ok(html.includes('id="btn-career-launch"'));
});
