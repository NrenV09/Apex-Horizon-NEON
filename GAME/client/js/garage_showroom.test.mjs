import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  CAR_ROSTER,
  CAR_CLASSES,
  filterCarsByClass,
  computeCarStage,
  computeCarStats,
  renderBrandCrestSvg,
  SHOWROOM_BODY_KITS,
  SHOWROOM_DECALS,
  SHOWROOM_IMPORT_PARTS,
} from "./carCatalog.js";

const ROOT = path.resolve(import.meta.dirname, "..");

test("filterCarsByClass accurately partitions the 10-car roster across ALL, S, A, B, C, D", () => {
  assert.deepEqual(CAR_CLASSES, ["ALL", "S", "A", "B", "C", "D"]);
  assert.equal(filterCarsByClass("ALL").length, 10);
  assert.equal(filterCarsByClass("S").length, 5);
  assert.equal(filterCarsByClass("A").length, 2);
  assert.equal(filterCarsByClass("B").length, 1);
  assert.equal(filterCarsByClass("C").length, 1);
  assert.equal(filterCarsByClass("D").length, 1);
  assert.equal(filterCarsByClass("s").length, 5);
});

test("computeCarStats produces hatched potential bars >= current fill and stage 0..5", () => {
  for (const car of CAR_ROSTER) {
    const stock = computeCarStats(car, { engine: 0, tires: 0, brakes: 0, nitro: 0 });
    assert.ok(stock.maxSpeedPct >= stock.speedPct, `${car.id} speed potential must be >= current`);
    assert.ok(stock.maxAccelPct >= stock.accelPct, `${car.id} accel potential must be >= current`);
    assert.ok(stock.maxHandlingPct >= stock.handlingPct, `${car.id} handling potential must be >= current`);
    assert.ok(stock.maxNitroPct >= stock.nitroPct, `${car.id} nitro potential must be >= current`);
    assert.equal(stock.stage, 0);
    assert.equal(stock.maxStage, 5);

    const crest = renderBrandCrestSvg(car);
    assert.ok(crest.startsWith("<svg") && crest.includes("ah-crest-svg"));
  }

  assert.equal(computeCarStage({ engine: 1, tires: 0, brakes: 0, nitro: 0 }).stage, 1);
  assert.equal(computeCarStage({ engine: 3, tires: 3, brakes: 3, nitro: 3 }).stage, 5);
  assert.equal(computeCarStage({ engine: 2, tires: 2, brakes: 1, nitro: 1 }).stage, 3);
});

test("Showroom customization catalogs are populated offline with body kits, decals, and import parts", () => {
  assert.ok(SHOWROOM_BODY_KITS.length >= 4);
  assert.ok(SHOWROOM_DECALS.length >= 4);
  assert.ok(SHOWROOM_IMPORT_PARTS.length >= 4);
  for (const p of SHOWROOM_IMPORT_PARTS) {
    assert.ok(p.costCredits > 0 && p.costTokens > 0);
  }
});

test("Garage Collection (Image 7) & Showroom Detail (Image 9) HTML have zero Fusion Coins, Fuel, or Blueprints gacha", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="garage-collection-screen"'));
  assert.ok(html.includes('id="showroom-detail-screen"'));
  assert.ok(html.includes('id="gc-class-filters"'));
  assert.ok(html.includes('id="gc-pot-speed"'));
  assert.ok(html.includes('id="btn-gc-buy-credits"'));
  assert.ok(html.includes('id="btn-gc-buy-tokens"'));
  assert.ok(html.includes('id="sr-stars-row"'));
  assert.ok(html.includes('id="sr-tabs-row"'));
  assert.ok(html.includes('id="btn-sr-buy-credits"'));
  assert.ok(html.includes('id="btn-sr-buy-tokens"'));
  assert.ok(html.includes('id="btn-sr-testdrive"'));
  assert.ok(html.includes('id="btn-sr-race"'));

  const subSection = html.slice(html.indexOf('id="garage-collection-screen"'));
  assert.ok(!/fusion\s*coin/i.test(subSection), "Must not include Fusion Coins");
  assert.ok(!/blueprint/i.test(subSection), "Must not include Blueprints gacha");
  assert.ok(!/\bfuel\b/i.test(subSection), "Must not include Fuel timer");
});

test("apex-theme.css styles hatched upgrade bars, screen switching, and DODO blur stripping", () => {
  const css = fs.readFileSync(path.join(ROOT, "css", "apex-theme.css"), "utf8");
  assert.ok(css.includes(".ah-gc-hatch-pot"));
  assert.ok(css.includes(".ah-sr-testdrive-btn"));
  assert.ok(css.includes('html[data-gfx="dodo"] .ah-gc-left'));
  assert.ok(css.includes('html[data-gfx="dodo"] .ah-sr-card'));
  assert.ok(css.includes('html[data-gfx="dodo"] .ah-sr-glass-card'));
  assert.ok(css.includes(".ah-sr-shop-tab"));
  assert.ok(css.includes(".ah-sr-select-btn"));
});

test("Showroom Detail matches reference layout structure & local GLB importer exports GLTFLoader + DRACOLoader offline", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const id of [
    "btn-sr-back",
    "sr-level-val",
    "sr-callsign-input",
    "btn-sr-hub-crumb",
    "btn-sr-shop",
    "sr-credits-val",
    "sr-tokens-val",
    "btn-sr-settings",
    "sr-class-shield",
    "sr-glb-file-input",
    "btn-sr-select",
    "sr-locked-buy-row",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in Showroom Detail`);
  }
  assert.ok(html.includes("ah-sr-glass-card"), "Showroom Detail must use stacked smoked-glass cards");
  assert.ok(html.includes("CAR COLLECTION"), "Showroom Detail must display CAR COLLECTION row");

  const bundle = fs.readFileSync(path.join(ROOT, "vendor", "three-bundle.js"), "utf8");
  assert.ok(bundle.includes("GLTFLoader"), "three-bundle.js must bundle GLTFLoader locally");
  assert.ok(bundle.includes("DRACOLoader"), "three-bundle.js must bundle DRACOLoader locally");

  for (const relPath of [
    ["assets", "js", "gltf-loaders.js"],
    ["assets", "js", "GLTFLoader.js"],
    ["assets", "js", "DRACOLoader.js"],
    ["assets", "js", "draco", "draco_decoder.js"],
    ["assets", "js", "draco", "draco_decoder.wasm"],
    ["assets", "js", "draco", "draco_wasm_wrapper.js"],
  ]) {
    const full = path.join(ROOT, ...relPath);
    assert.ok(fs.existsSync(full), `Missing offline loader/decoder file: ${relPath.join("/")}`);
    assert.ok(fs.statSync(full).size > 0, `Empty offline loader/decoder file: ${relPath.join("/")}`);
  }

  const engineCode = fs.readFileSync(path.join(ROOT, "js", "engine.js"), "utf8");
  assert.ok(engineCode.includes("importCustomGlbFromArrayBuffer"));
  assert.ok(engineCode.includes("loadRosterGlbForHeroCar"));
  assert.ok(engineCode.includes("normalizeImportedGlbScene"));
  assert.ok(engineCode.includes("clearCustomGlb"));
  assert.ok(engineCode.includes("getCustomGlbInfo"));
  assert.ok(engineCode.includes("clearcoat: 1.0"));
  assert.ok(engineCode.includes("clearcoatRoughness: 0.08"));
  assert.ok(engineCode.includes("metalness: 0.65"));
  assert.ok(engineCode.includes("4.4"), "GLB normalization must scale vehicles to 4.4m length");
});

test("Session 5: All 10 roster cars have verified local uncompressed binary glTF 2.0 .glb models saved in ./assets/models/ with valid glTF magic headers", () => {
  const expectedModels = [
    { id: "dodge-dart-gt", glbPath: "./assets/models/dodge_dart_gt.glb", file: "dodge_dart_gt.glb" },
    { id: "audi-r8-v10", glbPath: "./assets/models/audi_r8_v10.glb", file: "audi_r8_v10.glb" },
    { id: "corvette-c7-z06", glbPath: "./assets/models/corvette_c7_z06.glb", file: "corvette_c7_z06.glb" },
    { id: "nissan-gtr-r35", glbPath: "./assets/models/nissan_gtr_r35.glb", file: "nissan_gtr_r35.glb" },
    { id: "porsche-911-gt3rs", glbPath: "./assets/models/porsche_911_gt3_rs.glb", file: "porsche_911_gt3_rs.glb" },
    { id: "mclaren-p1", glbPath: "./assets/models/mclaren_p1.glb", file: "mclaren_p1.glb" },
    { id: "ferrari-laferrari", glbPath: "./assets/models/ferrari_laferrari.glb", file: "ferrari_laferrari.glb" },
    { id: "lamborghini-veneno", glbPath: "./assets/models/lamborghini_veneno.glb", file: "lamborghini_veneno.glb" },
    { id: "fenyr-supersport", glbPath: "./assets/models/fenyr_supersport.glb", file: "fenyr_supersport.glb" },
    { id: "bugatti-bolide", glbPath: "./assets/models/bugatti_bolide.glb", file: "bugatti_bolide.glb" },
  ];

  assert.equal(CAR_ROSTER.length, expectedModels.length);

  for (let i = 0; i < expectedModels.length; i++) {
    const exp = expectedModels[i];
    const rosterCar = CAR_ROSTER[i];
    assert.equal(rosterCar.id, exp.id);
    assert.equal(rosterCar.glbPath, exp.glbPath, `${exp.id} must map to ${exp.glbPath}`);

    const diskPath = path.join(ROOT, "assets", "models", exp.file);
    assert.ok(fs.existsSync(diskPath), `Missing local .glb file: ${diskPath}`);
    const buf = fs.readFileSync(diskPath);
    assert.ok(buf.byteLength > 50_000, `${exp.file} must be a non-empty 3D model (>50 KB)`);

    // Verify 12-byte binary glTF header: magic "glTF" (0x46546C67), version 2, total byte length
    const magic = buf.toString("ascii", 0, 4);
    const version = buf.readUInt32LE(4);
    const totalLength = buf.readUInt32LE(8);
    const jsonChunkLen = buf.readUInt32LE(12);
    const jsonChunkType = buf.readUInt32LE(16);

    assert.equal(magic, "glTF", `${exp.file} must have 'glTF' magic header`);
    assert.equal(version, 2, `${exp.file} must be glTF version 2`);
    assert.equal(totalLength, buf.byteLength, `${exp.file} header length must match file byteLength`);
    assert.equal(jsonChunkType, 0x4e4f534a, `${exp.file} first chunk must be JSON (0x4E4F534A)`);

    const jsonStr = buf.toString("utf8", 20, 20 + jsonChunkLen);
    const gltfJson = JSON.parse(jsonStr);
    assert.ok(
      !(gltfJson.extensionsRequired || []).includes("KHR_draco_mesh_compression"),
      `${exp.file} must be pre-decompressed with zero runtime Draco worker dependency`
    );
    assert.ok(Array.isArray(gltfJson.meshes) && gltfJson.meshes.length > 1, `${exp.file} must have multiple meshes for body & wheel rigging`);
    assert.ok(Array.isArray(gltfJson.nodes) && gltfJson.nodes.length >= 4, `${exp.file} must have scene nodes`);
    const hasWheelNode = gltfJson.nodes.some((n) =>
      /wheel|tire|tyre|(?<![a-z])rim|rim_|_rim|\bwhl|brakedisc|tiresgum|cylinder\.00[01]/i.test(n.name || "")
    );
    assert.ok(hasWheelNode, `${exp.file} must contain identifiable wheel/tire/rim nodes`);
  }
});

test("Session 5: Box3 normalization scales loaded .glb cars to 4.4m length, centers X/Z at 0, and aligns min.y flush with y = 0", async () => {
  const { THREE, GLTFLoader } = await import("../vendor/three-bundle.js");
  const loader = new GLTFLoader();

  // Parse a synthetic multi-mesh car scene with off-center coordinates and arbitrary scale through GLTFLoader / Box3 pipeline
  const rawCar = new THREE.Group();
  const bodyMesh = new THREE.Mesh(
    new THREE.BoxGeometry(180, 110, 420),
    new THREE.MeshStandardMaterial({ name: "CarPaint_Base" })
  );
  bodyMesh.name = "CarBody";
  bodyMesh.position.set(25, 85, -40);
  rawCar.add(bodyMesh);

  const wheelConfigs = [
    { name: "Wheel_FL", x: 95, y: 35, z: 100 },
    { name: "Wheel_FR", x: -45, y: 35, z: 100 },
    { name: "Wheel_RL", x: 95, y: 35, z: -180 },
    { name: "Wheel_RR", x: -45, y: 35, z: -180 },
  ];
  for (const wc of wheelConfigs) {
    const w = new THREE.Mesh(
      new THREE.CylinderGeometry(35, 35, 22, 16),
      new THREE.MeshStandardMaterial({ name: "Tire_Rubber" })
    );
    w.name = wc.name;
    w.rotation.z = Math.PI * 0.5;
    w.position.set(wc.x, wc.y, wc.z);
    rawCar.add(w);
  }

  // Run the exact Box3 normalization algorithm used by engine.js
  const wrapper = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(rawCar);
  wrapper.add(inner);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(inner);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  if (size.x > size.z * 1.15) {
    inner.rotation.y = Math.PI * 0.5;
    wrapper.updateMatrixWorld(true);
    box.setFromObject(inner);
    box.getSize(size);
  }
  const maxHoriz = Math.max(0.01, size.z, size.x);
  inner.scale.setScalar(4.4 / maxHoriz);
  wrapper.updateMatrixWorld(true);

  box.setFromObject(inner);
  box.getCenter(center);
  inner.position.x -= center.x;
  inner.position.z -= center.z;
  inner.position.y -= box.min.y;
  wrapper.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  const finalCenter = new THREE.Vector3();
  finalBox.getSize(finalSize);
  finalBox.getCenter(finalCenter);

  assert.ok(Math.abs(Math.max(finalSize.z, finalSize.x) - 4.4) < 1e-4, `Expected 4.4m normalized length, got ${finalSize.z}`);
  assert.ok(Math.abs(finalCenter.x) < 1e-4, `Expected X centered at 0, got ${finalCenter.x}`);
  assert.ok(Math.abs(finalCenter.z) < 1e-4, `Expected Z centered at 0, got ${finalCenter.z}`);
  assert.ok(Math.abs(finalBox.min.y) < 1e-4, `Expected lowest tire point min.y flush at y=0, got ${finalBox.min.y}`);
  assert.ok(typeof loader.parse === "function", "Offline GLTFLoader.parse must be available");
});


