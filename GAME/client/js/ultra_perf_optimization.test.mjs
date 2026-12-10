import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const engineSrc = fs.readFileSync(path.join(ROOT, "engine.js"), "utf8");
const garageSrc = fs.readFileSync(path.join(ROOT, "garage.js"), "utf8");

test("Post-processing runs half-res UnrealBloomPass with no standalone HDR clamp pass and skips Forza post in default garage", () => {
  assert.doesNotMatch(engineSrc, /const HDR_FIREFLY_CLAMP_SHADER\s*=/, "Standalone HDR_FIREFLY_CLAMP_SHADER should be folded into FORZA_POST_SHADER");
  assert.doesNotMatch(engineSrc, /const hdrClampPass\s*=/, "Standalone hdrClampPass should be removed from EffectComposer");
  assert.match(engineSrc, /Math\.floor\(window\.innerWidth \* 0\.5\)/, "UnrealBloomPass should initialize at half resolution");
  assert.match(engineSrc, /bloomPass\.setSize\(\s*Math\.max\(1,\s*Math\.floor\(w \* dpr \* 0\.5\)\)/, "applyPixelRatio must keep bloomPass at half resolution");
  assert.match(engineSrc, /forzaPostPass\.enabled\s*=\s*!isMenuGarage \|\| filterMode !== 0/, "Forza post pass should be bypassed in default garage view");
  assert.match(engineSrc, /new OutputPass\(\)/, "OutputPass must remain at the end of EffectComposer");
});

test("GLB supercar pipeline replaces high-poly shadow casting with 24-tri ApexGlbShadowProxy, consolidates materials, and batches static meshes", () => {
  assert.match(engineSrc, /function buildShadowProxyCarGeometry\(/, "24-triangle car shadow proxy builder must exist");
  assert.match(engineSrc, /shadowProxy\.name\s*=\s*"ApexGlbShadowProxy"/, "ApexGlbShadowProxy mesh must be attached to rigged GLB cars");
  assert.match(engineSrc, /node\.castShadow\s*=\s*false;/, "High-poly GLB sub-meshes must not cast direct shadows");
  assert.match(engineSrc, /function mergeStaticGlbMeshesByMaterial\(/, "Static GLB sub-mesh batcher must exist");
  assert.match(engineSrc, /mergeStaticGlbMeshesByMaterial\(cloneRoot,\s*dynamicSkipSet,\s*rootInv\)/, "rigAndUpgradeClonedGlbInstance must batch static sub-meshes");
  assert.match(engineSrc, /let sharedBodyPaintMat\s*=\s*null;/, "Body paint should share one MeshPhysicalMaterial per rigged car");
  assert.match(engineSrc, /let sharedCaliperMat\s*=\s*null;/, "Brake calipers should share one MeshStandardMaterial per rigged car");
  assert.match(engineSrc, /const rimMatCloneMap\s*=\s*new Map\(\)/, "Rim materials should be deduplicated per rigged car");
  assert.match(engineSrc, /if \(isSteeringOrInteriorNode\(node\) \|\| maxDim < 0\.25\)/, "Tiny and interior sub-meshes should skip shadow map sampling");
});

test("Shadow map updates are manually scheduled (1-shot garage bake, 30Hz race cadence) with adaptive touch-Retina scaling", () => {
  assert.match(engineSrc, /renderer\.shadowMap\.autoUpdate\s*=\s*false/, "Shadow maps must be manually scheduled");
  assert.match(engineSrc, /garageShadowDirty/, "Garage showroom must bake shadows on-demand rather than every frame");
  assert.match(engineSrc, /shadowFrameCounter\s*=\s*\(shadowFrameCounter \+ 1\) & 1/, "Race shadow maps must run on 30Hz cadence");
  assert.match(engineSrc, /isTouchHighDpr/, "High-DPI touch tablet detection must be active");
  assert.match(engineSrc, /adaptiveDprScale/, "Adaptive resolution scaler must protect 60fps on iPadOS ULTRA");
  assert.match(engineSrc, /const _activeRemoteIds\s*=\s*new Set\(\)/, "Remote peer tracking must reuse pre-allocated Set");
});

test("Asphalt and triplanar terrain shaders use zero-trig hashing and single puddle evaluation", () => {
  const asphaltFnMatch = engineSrc.match(/function applyWornAsphaltShader[\s\S]*?function applyTriplanarTerrainShader/);
  assert.ok(asphaltFnMatch, "applyWornAsphaltShader should be present");
  const asphaltBody = asphaltFnMatch[0];
  assert.doesNotMatch(asphaltBody, /float aspHash\(vec2 p\) \{\s*return fract\(sin/, "aspHash must be zero-trig");
  assert.equal((asphaltBody.match(/aspPuddleMask\(/g) || []).length, 2, "aspPuddleMask should only be declared once and called once per fragment");
  assert.match(asphaltBody, /float s12Puddle = 0\.0;/, "Asphalt shader must reuse single s12Puddle across albedo, roughness, and wet reflection");

  const terrainFnMatch = engineSrc.match(/function applyTriplanarTerrainShader[\s\S]*?\/\/ Shared Photorealistic Botanical/);
  assert.ok(terrainFnMatch, "applyTriplanarTerrainShader should be present");
  const terrainBody = terrainFnMatch[0];
  assert.doesNotMatch(terrainBody, /float triHash\(vec2 p\) \{\s*return fract\(sin/, "triHash must be zero-trig");
  assert.equal((terrainBody.match(/triSample\(/g) || []).length, 2, "triSample should only be declared once and called once (macro octave) per terrain fragment");
});

test("Static world & garage showroom matrices are frozen and foliage shadow waste is eliminated", () => {
  assert.match(engineSrc, /const NUM_WORLD_CHUNKS = 16;/, "World chunks should be finer-grained (16) for tighter culling");
  assert.match(engineSrc, /function freezeStaticMatrices\(rootObj\)/, "freezeStaticMatrices helper must exist");
  assert.match(engineSrc, /gm\.receiveShadow\s*=\s*false;/, "Grass blades must not sample shadows");
  assert.match(engineSrc, /sm\.castShadow\s*=\s*false;/, "Shrubs must not cast shadows");
  assert.match(engineSrc, /boulders\.castShadow\s*=\s*false;/, "Boulders must not cast shadows");
  assert.match(garageSrc, /node\.matrixAutoUpdate\s*=\s*false;/, "Static garage showroom meshes must freeze transform matrices");
  assert.match(garageSrc, /const compactTabletLights = Boolean\(isTouchHighDpr\)/, "Garage showroom must streamline redundant accent lights on high-DPI tablets");
  assert.doesNotMatch(garageSrc, /const curtainGlassMat = new THREE\.MeshPhysicalMaterial/, "Large curtain glass wall must use MeshStandardMaterial instead of clearcoat MeshPhysicalMaterial");
});
