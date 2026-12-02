import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const texSrc = fs.readFileSync(path.join(__dirname, "textures.js"), "utf8");

function makeMockDocument() {
  return {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const c = {
        width: 0,
        height: 0,
        _lastImg: null,
        getContext() {
          return {
            fillStyle: "",
            strokeStyle: "",
            lineWidth: 1,
            clearRect() {},
            fillRect() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            quadraticCurveTo() {},
            arc() {},
            closePath() {},
            fill() {},
            stroke() {},
            createLinearGradient() { return { addColorStop() {} }; },
            createRadialGradient() { return { addColorStop() {} }; },
            createImageData(w, h) {
              return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
            getImageData(x, y, w, h) {
              return c._lastImg || { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            },
            putImageData(img) {
              c._lastImg = img;
            },
          };
        },
      };
      return c;
    },
  };
}

const MockTHREE = {
  SRGBColorSpace: "srgb",
  NoColorSpace: "",
  RepeatWrapping: 1000,
  ClampToEdgeWrapping: 1001,
  CanvasTexture: class CanvasTexture {
    constructor(image) {
      this.image = image;
      this.wrapS = 1001;
      this.wrapT = 1001;
      this.colorSpace = "";
      this.anisotropy = 1;
      this.repeat = { x: 1, y: 1, set(x, y) { this.x = x; this.y = y; } };
      this.needsUpdate = false;
    }
  },
};

test("Procedural PBR textures enforce SRGBColorSpace for albedo/emissive and NoColorSpace for normal/roughness/metalness", () => {
  const sandbox = {
    window: {},
    document: makeMockDocument(),
    Math,
    Float32Array,
    Uint8ClampedArray,
  };
  vm.runInNewContext(texSrc, sandbox);
  const { createPbrTextures, TEXTURE_COLORSPACE_SPEC } = sandbox.window.ApexTextures;
  const pbr = createPbrTextures(MockTHREE, 8);

  for (const key of TEXTURE_COLORSPACE_SPEC.srgb) {
    assert.ok(pbr[key], `Missing sRGB texture: ${key}`);
    assert.equal(pbr[key].colorSpace, MockTHREE.SRGBColorSpace, `${key} must use SRGBColorSpace`);
    assert.ok(pbr[key].image.width >= 128 && pbr[key].image.height >= 128, `${key} must be high-res`);
  }

  for (const key of TEXTURE_COLORSPACE_SPEC.linear) {
    assert.ok(pbr[key], `Missing linear data texture: ${key}`);
    assert.equal(pbr[key].colorSpace, MockTHREE.NoColorSpace, `${key} must remain in linear NoColorSpace`);
    assert.ok(pbr[key].image.width >= 128 && pbr[key].image.height >= 128, `${key} must be high-res`);
  }

  // Verify tangent-space normal maps have non-flat organic variation and positive Z (> 180)
  for (const nKey of [
    "asphaltNormal", "terrainNormal", "rockNormal", "facadeNormal", "carbonNormal",
    "barkNormal", "foliageNormal", "foliageBranchNormal", "palmFrondNormal",
    "shrubNormal", "cactusNormal", "grassNormal",
  ]) {
    const img = pbr[nKey].image._lastImg;
    assert.ok(img && img.data.length > 0, `${nKey} must contain pixel data`);
    let minR = 255, maxR = 0, sumB = 0, samples = 0;
    for (let i = 0; i < img.data.length; i += 64) {
      const r = img.data[i];
      const b = img.data[i + 2];
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      sumB += b;
      samples++;
    }
    assert.ok(maxR - minR > 12, `${nKey} must contain genuine multi-octave normal variation (got range ${maxR - minR})`);
    assert.ok(sumB / samples > 185, `${nKey} must be a valid tangent-space normal map with +Z blue channel`);
  }
});
