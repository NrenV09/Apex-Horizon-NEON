import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  CAR_ROSTER,
  DEFAULT_STARTER_CAR_ID,
  getCarById,
  resolvePhysicsVehicleKey,
  computeCarStats,
  formatCompactPrice,
  renderCarThumbnailSvg,
} from "./carCatalog.js";

const ROOT = path.resolve(import.meta.dirname, "..");

test("10-car real-world roster satisfies speed band (205..355 stock -> <=400 max) and dual pricing", () => {
  assert.equal(CAR_ROSTER.length, 10);
  const starter = getCarById(DEFAULT_STARTER_CAR_ID);
  assert.equal(starter.id, "dodge-dart-gt");
  assert.equal(starter.baseSpeedKmh, 205);
  assert.equal(starter.maxSpeedKmh, 245);
  assert.equal(starter.starter, true);

  const topCar = CAR_ROSTER[CAR_ROSTER.length - 1];
  assert.equal(topCar.id, "bugatti-bolide");
  assert.equal(topCar.baseSpeedKmh, 355);
  assert.equal(topCar.maxSpeedKmh, 400);

  for (const car of CAR_ROSTER) {
    assert.ok(car.baseSpeedKmh >= 205 && car.baseSpeedKmh <= 355, `${car.id} baseSpeed out of range`);
    assert.ok(car.maxSpeedKmh <= 400 && car.maxSpeedKmh > car.baseSpeedKmh, `${car.id} maxSpeed out of range`);
    if (!car.starter) {
      assert.ok(car.priceCredits > 0, `${car.id} must have Credit price`);
      assert.ok(car.priceTokens > 0, `${car.id} must have Rare Token price`);
      assert.ok(car.priceTokens < car.priceCredits, `${car.id} Tokens must be rarer than Credits`);
    }
    const svg = renderCarThumbnailSvg(car);
    assert.ok(svg.startsWith("<svg") && svg.includes("ah-car-thumb-svg"));
  }
});

test("computeCarStats scales smoothly from stock to max upgrades up to 400 km/h with 70/30 TopSpeed+Engine blend", () => {
  const stock = computeCarStats("bugatti-bolide", { engine: 0, tires: 0, brakes: 0, nitro: 0, stageVersion: 5 });
  const onlyTopSpeed = computeCarStats("bugatti-bolide", { engine: 5, tires: 0, brakes: 0, nitro: 0, stageVersion: 5 });
  const onlyEngine = computeCarStats("bugatti-bolide", { engine: 0, tires: 0, brakes: 5, nitro: 0, stageVersion: 5 });
  const maxed = computeCarStats("bugatti-bolide", { engine: 5, tires: 5, brakes: 5, nitro: 5, stageVersion: 5 });
  assert.equal(stock.topSpeedKmh, 355);
  assert.ok(onlyTopSpeed.topSpeedKmh > stock.topSpeedKmh && onlyTopSpeed.topSpeedKmh < 400);
  assert.ok(onlyEngine.topSpeedKmh > stock.topSpeedKmh && onlyEngine.topSpeedKmh < onlyTopSpeed.topSpeedKmh);
  assert.equal(maxed.topSpeedKmh, 400);
  assert.equal(maxed.nitroBonusKmh, 30);
  assert.ok(maxed.currentRank > stock.currentRank);
  assert.equal(maxed.currentRank, maxed.maxRank);
  assert.ok(maxed.accelSec < stock.accelSec);
  assert.ok(maxed.handlingG > stock.handlingG);
});

test("resolvePhysicsVehicleKey maps roster cars onto legacy cars.json keys cleanly", () => {
  const carsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "models", "cars.json"), "utf8"));
  for (const car of CAR_ROSTER) {
    const key = resolvePhysicsVehicleKey(car.id, carsJson);
    assert.ok(carsJson.vehicles[key], `Resolved key ${key} missing for ${car.id}`);
  }
  assert.equal(formatCompactPrice(1250000), "1.25M");
  assert.equal(formatCompactPrice(45000), "45K");
});

test("Main Hub HTML includes Neon Rush branding, 4-stat spec card, 2x2 tiles, dual buy, and hides car selector until Garage opens", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");

  assert.ok(html.includes("ah-neon-hub"));
  assert.ok(html.includes("ah-brand-neon"));
  assert.ok(html.includes("ah-spec-card"));
  assert.ok(html.includes("ah-hub-unlock-bar"));
  assert.ok(html.includes("btn-hub-buy-credits"));
  assert.ok(html.includes("btn-hub-buy-tokens"));
  assert.ok(html.includes("ah-car-carousel"));
  assert.ok(html.includes("ah-race-cta"));
  assert.ok(!/asphalt/i.test(html), "Must not contain Asphalt branding");

  // Verify car spec card (#a9-spec-card) is hidden on the Main Menu and car selector only pops up when Garage is opened
  assert.ok(html.includes('id="a9-spec-card" class="ah-spec-card ah-sr-stack hidden"'));
  assert.ok(css.includes("#a9-spec-card,\n.ah-spec-card.hidden,\n#ah-hub-unlock-bar.hidden {\n  display: none !important;\n}"));
  assert.ok(html.includes('id="ah-bottom-dock" class="flat-bottombar ah-bottom-dock is-selector-hidden"'));
  assert.ok(html.includes('id="ah-selector-tab" class="ah-selector-tab hidden"'));
  assert.ok(html.includes('id="ah-carousel-shell" class="ah-carousel-shell hidden"'));
  assert.ok(mainJs.includes('const isGarageOpen = next === "garage"'));
  assert.ok(mainJs.includes('bottomDock.classList.toggle("is-selector-hidden", !isGarageOpen)'));
  assert.ok(mainJs.includes('selectorTab.classList.toggle("hidden", !isGarageOpen)'));
  assert.ok(mainJs.includes('carouselShell.classList.toggle("hidden", !isGarageOpen)'));
  assert.ok(css.includes(".flat-bottombar.ah-bottom-dock.is-selector-hidden"));
});
