// Apex Horizon — Photorealistic Three.js PBR Engine (Phases 1–7: ACES/PMREM, Clearcoat Cars, Wet Asphalt, Instanced Foliage, Post-FX & Quality Presets)
import {
  THREE,
  EffectComposer,
  RenderPass,
  UnrealBloomPass,
  ShaderPass,
  OutputPass,
  GLTFLoader,
  DRACOLoader,
} from "../vendor/three-bundle.js";
import { createGarageShowroom, GARAGE_CAMERA_DEFAULTS } from "./garage.js";
import {
  GLOBAL_LIGHTING_CONFIG,
  HIGH_TIER_LIGHTING_CONFIG,
  normalizeGraphicsPreset,
  isHighTierPreset,
  getGraphicsPresetConfig,
  computePresetPixelRatio,
  computeFogDensity,
  computeDirectionalLightIntensity,
  clampToneMappingExposure,
} from "./graphicsPresets.js";

const MATERIAL_TEXTURE_SLOTS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "emissiveMap",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "lightMap",
  "specularMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "transmissionMap",
  "thicknessMap",
  "envMap",
];

/**
 * Recursively disposes GPU geometries, materials, material texture maps, and
 * light shadow render targets under `root`, skipping any shared resources
 * listed in `options.keepResources` or flagged with `userData.sharedResource`.
 */
export function disposeSceneResources(root, options = {}) {
  const stats = { geometries: 0, materials: 0, textures: 0, nodes: 0 };
  if (!root) return stats;
  const keepResources = options && options.keepResources ? options.keepResources : null;
  const removeChildren = Boolean(options && options.removeChildren);
  const removeSelf = Boolean(options && options.removeSelf);
  const seenGeo = new Set();
  const seenMat = new Set();
  const seenTex = new Set();

  const isKept = (res) => {
    if (!res) return true;
    if (res.userData && res.userData.sharedResource) return true;
    if (keepResources && typeof keepResources.has === "function" && keepResources.has(res)) return true;
    return false;
  };

  const disposeMaterial = (mat) => {
    if (!mat || seenMat.has(mat) || isKept(mat)) return;
    seenMat.add(mat);
    for (let i = 0; i < MATERIAL_TEXTURE_SLOTS.length; i++) {
      const slot = MATERIAL_TEXTURE_SLOTS[i];
      const tex = mat[slot];
      if (tex && !seenTex.has(tex) && !isKept(tex) && typeof tex.dispose === "function") {
        seenTex.add(tex);
        try { tex.dispose(); } catch (_) {}
        stats.textures += 1;
      }
    }
    if (typeof mat.dispose === "function") {
      try { mat.dispose(); } catch (_) {}
      stats.materials += 1;
    }
  };

  const visit = (node) => {
    if (!node) return;
    stats.nodes += 1;
    if (Array.isArray(node.children) && node.children.length > 0) {
      const kids = node.children.slice();
      for (let i = 0; i < kids.length; i++) {
        visit(kids[i]);
      }
    }
    if (node.geometry && !seenGeo.has(node.geometry) && !isKept(node.geometry) && typeof node.geometry.dispose === "function") {
      seenGeo.add(node.geometry);
      try { node.geometry.dispose(); } catch (_) {}
      stats.geometries += 1;
    }
    if (node.material) {
      if (Array.isArray(node.material)) {
        for (let i = 0; i < node.material.length; i++) {
          disposeMaterial(node.material[i]);
        }
      } else {
        disposeMaterial(node.material);
      }
    }
    if (node.shadow && node.shadow.map && !isKept(node.shadow.map) && typeof node.shadow.map.dispose === "function") {
      try { node.shadow.map.dispose(); } catch (_) {}
      node.shadow.map = null;
      stats.textures += 1;
    }
  };

  if (removeChildren && Array.isArray(root.children)) {
    while (root.children.length > 0) {
      const child = root.children[root.children.length - 1];
      if (typeof root.remove === "function") {
        root.remove(child);
      } else {
        root.children.pop();
      }
      visit(child);
    }
  } else {
    visit(root);
    if (removeSelf && root.parent && typeof root.parent.remove === "function") {
      root.parent.remove(root);
    }
  }
  return stats;
}

const SKY_VS = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FS = /* glsl */ `
  varying vec3 vWorldDir;
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uMidSky;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform float uRain;
  uniform float uHighTier;
  uniform float uAurora;
  uniform float uSkyTime;

  float hash31(vec3 p) {
    p = fract(p * vec3(443.8975, 397.2973, 491.1871));
    p += dot(p, p.yxz + 19.19);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sunDir = normalize(uSunDir);
    float h = clamp(dir.y, 0.0, 1.0);
    float cosTheta = dot(dir, sunDir);
    float sunCos = max(cosTheta, 0.0);

    // Physically inspired Rayleigh optical-depth scattering blended with TOD sky anchors
    float opticalDepth = 1.0 / (h + 0.14);
    vec3 rayleighBeta = vec3(0.24, 0.52, 1.0);
    vec3 rayleighScatter = exp(-rayleighBeta * clamp(opticalDepth * 0.14, 0.0, 2.2));
    float rayleighPhase = 0.75 * (1.0 + cosTheta * cosTheta);

    vec3 col = mix(uHorizon, uMidSky, smoothstep(0.01, 0.30, h));
    col = mix(col, uZenith, smoothstep(0.22, 0.86, h));
    col = mix(col, col * (0.78 + 0.36 * rayleighScatter) * (0.85 + 0.15 * rayleighPhase), 0.45);

    // Horizon atmospheric scattering band (warm at dawn/dusk, crisp at noon)
    float horizonBand = exp(-abs(dir.y) * 10.5);
    col = mix(col, uHorizon * 1.06 + uSunColor * 0.09, horizonBand * mix(0.54, 0.32, uHighTier));

    // Subtle high-altitude cirrus cloud wisps lit by sun warmth
    float cloudWave = sin(dir.x * 7.5 + dir.z * 4.2) * cos(dir.z * 6.0 - dir.x * 3.1)
                    + 0.45 * sin(dir.x * 15.2 - dir.z * 11.4);
    float cloudMask = smoothstep(0.10, 0.44, h) * smoothstep(0.78, 0.24, h) * smoothstep(0.22, 0.92, cloudWave);
    col += mix(uHorizon, uSunColor, 0.52) * cloudMask * mix(0.09, 0.055, uHighTier) * (1.0 - uRain * 0.85);

    // Subtle pinpoint night starfield when zenith is truly dark (Night/Twilight) and clear
    float nightMask = smoothstep(0.085, 0.024, dot(uZenith, vec3(0.299, 0.587, 0.114))) * (1.0 - uRain * 0.9);
    if (nightMask > 0.01 && dir.y > 0.08) {
      vec3 starGrid = dir * 240.0;
      vec3 starCell = floor(starGrid);
      float starDist = length(fract(starGrid) - 0.5);
      float sRand = hash31(starCell);
      float star = smoothstep(0.9962, 0.9997, sRand) * smoothstep(0.32, 0.05, starDist) * smoothstep(0.08, 0.35, dir.y);
      col += vec3(0.82, 0.90, 1.0) * star * nightMask * mix(1.45, 0.72, uHighTier);
    }

    // Subtle below-horizon ground reflection bounce for seamless PMREM & horizon
    if (dir.y < 0.0) {
      col = mix(uHorizon * 0.68, uZenith * 0.25, clamp(-dir.y * 2.5, 0.0, 1.0));
    }

    // Henyey-Greenstein Mie forward scattering aureole & crisp solar disc synced with DirectionalLight
    float g = 0.78;
    float g2 = g * g;
    float mieHG = (1.0 - g2) / (4.0 * 3.14159 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
    float sunVis = (1.0 - uRain * 0.78) * smoothstep(-0.12, 0.06, sunDir.y);
    float halo = min(mieHG * 0.08, 0.42) + pow(sunCos, 16.0) * 0.16 + pow(sunCos, 96.0) * 0.34;
    float disc = smoothstep(0.9986, 0.9995, sunCos) * mix(1.15, 0.55, uHighTier);
    col += uSunColor * halo * sunVis * mix(1.0, 0.42, uHighTier);
    col += mix(uSunColor, vec3(1.0), 0.45) * disc * sunVis;

    // Overcast storm veil during rain
    vec3 stormCol = mix(uHorizon * 0.32, vec3(0.10, 0.13, 0.19), 0.65);
    col = mix(col, stormCol, uRain * 0.52);

    // Session 13 — Arctic Aurora Borealis Ribbons (strictly below 0.92 bloom threshold)
    if (uAurora > 0.01 && dir.y > 0.05) {
      float az = atan(dir.x, dir.z);
      float band1 = sin(az * 2.5 + dir.y * 4.8 + uSkyTime * 0.18) * 0.5 + 0.5;
      float band2 = sin(az * 4.2 - dir.y * 6.2 - uSkyTime * 0.14 + band1 * 1.9) * 0.5 + 0.5;
      float curtain = pow(band1 * band2, 1.55) * smoothstep(0.05, 0.18, dir.y) * smoothstep(0.84, 0.22, dir.y);
      float shimmer = 0.76 + 0.24 * sin(az * 12.0 + uSkyTime * 0.45);
      vec3 auroraEmerald = vec3(0.08, 0.92, 0.68);
      vec3 auroraCyan = vec3(0.14, 0.76, 0.96);
      vec3 auroraViolet = vec3(0.32, 0.26, 0.78);
      vec3 auroraCol = mix(auroraEmerald, auroraCyan, smoothstep(0.14, 0.42, dir.y));
      auroraCol = mix(auroraCol, auroraViolet, smoothstep(0.46, 0.72, dir.y) * 0.40);
      col += auroraCol * curtain * shimmer * uAurora * (1.0 - uRain * 0.65) * mix(0.64, 0.54, uHighTier);
    }

    // High tiers (MEDIUM/HIGH/ULTRA): rich deep twilight sky strictly below 0.92 bloom threshold so sky/clouds never bloom
    if (uHighTier > 0.5) {
      vec3 twilightNavy = vec3(0.014, 0.028, 0.068);
      vec3 twilightHorizon = vec3(0.08, 0.11, 0.20);
      vec3 twilightBlend = mix(twilightHorizon, twilightNavy, smoothstep(0.0, 0.52, h));
      col = mix(col * 0.68, twilightBlend, 0.42);
      col = min(col, vec3(0.84));
    } else {
      col = min(col, vec3(1.12));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

// HDR specular firefly limiting is folded directly into FORZA_POST_SHADER below to save a full-res FBO pass.


const FORZA_POST_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uRadialBlur: { value: 0.0 },
    uVignette: { value: 0.22 },
    uChromatic: { value: 0.0016 },
    uBoostPulse: { value: 0.0 },
    uGrain: { value: 0.0025 },
    uTime: { value: 0.0 },
    uFilterMode: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uRadialBlur;
    uniform float uVignette;
    uniform float uChromatic;
    uniform float uBoostPulse;
    uniform float uGrain;
    uniform float uTime;
    uniform int uFilterMode;
    varying vec2 vUv;

    float rand(vec2 co) {
      vec3 p3 = fract(vec3(co.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec2 safeUv(vec2 p) {
      return clamp(p, vec2(0.002), vec2(0.998));
    }

    vec3 applyPhotoGrade(vec3 c, int mode) {
      if (mode == 1) {
        c = pow(max(c, vec3(0.0)), vec3(1.07, 1.02, 0.96)) * vec3(1.05, 1.02, 1.08);
      } else if (mode == 2) {
        c = vec3(c.r * 1.16 + 0.025, c.g * 0.88, c.b * 1.24 + 0.035);
      } else if (mode == 3) {
        c = vec3(c.r * 1.15 + 0.02, c.g * 1.02 + 0.008, c.b * 0.78);
      } else if (mode == 4) {
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = vec3(smoothstep(0.03, 0.96, l));
      }
      return c;
    }

    void main() {
      vec2 toCenter = vUv - vec2(0.5, 0.48);
      float dist = length(toCenter);

      // Fast 3-tap Asphalt Nitro Radial Motion Blur (wide crisp center around car, zero extra taps when slow)
      vec3 col;
      float totalBlur = uRadialBlur + uBoostPulse * 0.78;
      float blurAmt = totalBlur * smoothstep(0.40, 0.94, dist);
      if (blurAmt > 0.008) {
        vec2 stepVec = toCenter * blurAmt * 0.020;
        col = texture2D(tDiffuse, safeUv(vUv)).rgb * 0.48
            + texture2D(tDiffuse, safeUv(vUv - stepVec * 0.85)).rgb * 0.30
            + texture2D(tDiffuse, safeUv(vUv - stepVec * 1.85)).rgb * 0.22;
      } else {
        col = texture2D(tDiffuse, safeUv(vUv)).rgb;
      }

      // Edge-only Chromatic Aberration (only when high-speed / nitro shockwave pushes CA above threshold)
      float ca = (uChromatic + uRadialBlur * 0.0018 + uBoostPulse * 0.0082) * smoothstep(0.36, 0.92, dist);
      if (ca > 0.0012) {
        vec2 dir = toCenter / max(0.0001, dist);
        col.r = mix(col.r, texture2D(tDiffuse, safeUv(vUv + dir * ca)).r, 0.68);
        col.b = mix(col.b, texture2D(tDiffuse, safeUv(vUv - dir * ca)).b, 0.68);
      }

      // Merged chromaticity-preserving HDR firefly soft clamp (eliminates standalone full-screen clamp pass)
      col = max(col, vec3(0.0));
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      if (lum > 1.35) {
        float excess = lum - 1.35;
        float compressed = 1.35 + 0.55 * (excess / (excess + 0.95));
        col *= compressed / lum;
      }

      // Subtle vignette & micro film grain
      float vig = 1.0 - smoothstep(0.46, 1.12, dist) * (uVignette + uBoostPulse * 0.12);
      col *= vig;
      if (uGrain > 0.0005 && lum > 0.04) {
        float grain = (rand(vUv * 512.0 + vec2(uTime * 17.0, uTime * 31.0)) - 0.5) * uGrain;
        col += grain * smoothstep(0.04, 0.25, lum);
      }

      if (uFilterMode != 0) {
        col = applyPhotoGrade(max(col, vec3(0.0)), uFilterMode);
      }
      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

// Reusable scratch math instances (Phase 7: zero per-frame allocations)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e1 = new THREE.Euler(0, 0, 0, "YXZ");
const _m1 = new THREE.Matrix4();
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
const _c3 = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _fwdZ = new THREE.Vector3(0, 0, 1);

function detectSoftwareGl() {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const rendererStr = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Mesa OffScreen|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function createCrossedGrassGeometry() {
  const w = 1.15;
  const h = 0.86;
  const pos = [];
  const nrm = [];
  const uvs = [];
  const idx = [];
  for (let p = 0; p < 3; p++) {
    const ang = (p * Math.PI) / 3;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const hw = w * 0.5;
    const base = p * 4;
    // Slight outward bow at top for organic meadow fullness
    const leanX = -sa * 0.14;
    const leanZ = ca * 0.14;
    pos.push(
      -ca * hw, 0, -sa * hw,
       ca * hw, 0,  sa * hw,
       ca * hw + leanX, h, sa * hw + leanZ,
      -ca * hw + leanX, h, -sa * hw + leanZ
    );
    const nx = -sa * 0.35;
    const nz = ca * 0.35;
    for (let k = 0; k < 4; k++) nrm.push(nx, 0.93, nz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

function createShrubClusterGeometry() {
  const w = 1.95;
  const h = 1.42;
  const pos = [];
  const nrm = [];
  const uvs = [];
  const idx = [];
  let vBase = 0;
  for (let p = 0; p < 3; p++) {
    const ang = (p * Math.PI) / 3 + 0.18;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const hw = w * 0.5;
    const leanX = -sa * 0.24;
    const leanZ = ca * 0.24;
    pos.push(
      -ca * hw, 0, -sa * hw,
       ca * hw, 0,  sa * hw,
       ca * hw * 1.08 + leanX, h, sa * hw * 1.08 + leanZ,
      -ca * hw * 1.08 + leanX, h, -sa * hw * 1.08 + leanZ
    );
    const nx = -sa * 0.42;
    const nz = ca * 0.42;
    for (let k = 0; k < 4; k++) nrm.push(nx, 0.90, nz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }
  // Angled upper foliage crown card to fill silhouette from elevated chase camera
  pos.push(
    -0.82, h * 0.62, -0.78,
     0.82, h * 0.62, -0.78,
     0.78, h * 0.84,  0.82,
    -0.78, h * 0.84,  0.82
  );
  for (let k = 0; k < 4; k++) nrm.push(0, 1, 0);
  uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
  idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

function mergeSimpleBufferGeos(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const idx = new Uint32Array(totalIdx);
  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const pAttr = g.attributes.position;
    const nAttr = g.attributes.normal;
    const uAttr = g.attributes.uv;
    for (let i = 0; i < pAttr.count; i++) {
      const o3 = (vOff + i) * 3;
      pos[o3] = pAttr.getX(i);
      pos[o3 + 1] = pAttr.getY(i);
      pos[o3 + 2] = pAttr.getZ(i);
      nrm[o3] = nAttr ? nAttr.getX(i) : 0;
      nrm[o3 + 1] = nAttr ? nAttr.getY(i) : 1;
      nrm[o3 + 2] = nAttr ? nAttr.getZ(i) : 0;
      const o2 = (vOff + i) * 2;
      uvs[o2] = uAttr ? uAttr.getX(i) : 0;
      uvs[o2 + 1] = uAttr ? uAttr.getY(i) : 0;
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) {
        idx[iOff + i] = g.index.getX(i) + vOff;
      }
      iOff += g.index.count;
    } else {
      for (let i = 0; i < pAttr.count; i++) {
        idx[iOff + i] = vOff + i;
      }
      iOff += pAttr.count;
    }
    vOff += pAttr.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

function createTaperedTrunkGeometry() {
  const geo = new THREE.CylinderGeometry(0.14, 0.46, 7.9, 10, 8, true);
  geo.translate(0, 3.65, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (y + 0.3) / 7.9));
    const rootFlare = t < 0.16 ? 1.0 + Math.pow((0.16 - t) / 0.16, 2) * 0.48 : 1.0;
    const bendX = Math.sin(t * Math.PI * 0.9) * 0.24;
    const bendZ = Math.sin(t * Math.PI * 1.4) * 0.14;
    pos.setXYZ(i, x * rootFlare + bendX, y, z * rootFlare + bendZ);
  }
  geo.computeVertexNormals();
  return geo;
}

// Organic alpha-tested multi-bough conifer canopy (24 lush branching boughs — ZERO ConeGeometry!)
function createOrganicConiferCanopyGeometry() {
  const pos = [];
  const nrm = [];
  const uvs = [];
  const idx = [];
  let vBase = 0;

  function addBoughCard(yCenter, yaw, tiltOut, roll, width, length, radiusOut) {
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);
    const rx = ca;
    const rz = sa;
    const tx = -sa;
    const tz = ca;

    const baseX = rx * radiusOut;
    const baseZ = rz * radiusOut;
    const tipDist = Math.cos(tiltOut) * length;
    const tipY = yCenter + Math.sin(tiltOut) * length;
    const midY = (yCenter + tipY) * 0.5 + 0.30;
    const hw = width * 0.5;
    const rollY = Math.sin(roll) * hw * 0.42;
    const hwCos = Math.cos(roll) * hw;

    const p0x = baseX - tx * hwCos * 0.72, p0y = yCenter - rollY * 0.72, p0z = baseZ - tz * hwCos * 0.72;
    const p1x = baseX + tx * hwCos * 0.72, p1y = yCenter + rollY * 0.72, p1z = baseZ + tz * hwCos * 0.72;
    const mX = baseX + rx * tipDist * 0.52;
    const mZ = baseZ + rz * tipDist * 0.52;
    const p2x = mX - tx * hwCos, p2y = midY - rollY, p2z = mZ - tz * hwCos;
    const p3x = mX + tx * hwCos, p3y = midY + rollY, p3z = mZ + tz * hwCos;
    const eX = baseX + rx * tipDist;
    const eZ = baseZ + rz * tipDist;
    const p4x = eX - tx * hwCos * 0.88, p4y = tipY - 0.18 - rollY * 0.7, p4z = eZ - tz * hwCos * 0.88;
    const p5x = eX + tx * hwCos * 0.88, p5y = tipY - 0.18 + rollY * 0.7, p5z = eZ + tz * hwCos * 0.88;

    pos.push(
      p0x, p0y, p0z,  p1x, p1y, p1z,
      p2x, p2y, p2z,  p3x, p3y, p3z,
      p4x, p4y, p4z,  p5x, p5y, p5z
    );
    const nx = rx * 0.42;
    const nz = rz * 0.42;
    for (let k = 0; k < 6; k++) nrm.push(nx, 0.90, nz);
    uvs.push(0, 0, 1, 0, 0, 0.52, 1, 0.52, 0, 1, 1, 1);
    idx.push(
      vBase, vBase + 1, vBase + 3, vBase, vBase + 3, vBase + 2,
      vBase + 2, vBase + 3, vBase + 5, vBase + 2, vBase + 5, vBase + 4
    );
    vBase += 6;
  }

  // Tier 1: Wide sweeping lower boughs (6 radiating irregular branches)
  for (let i = 0; i < 6; i++) {
    const yaw = (i / 6) * Math.PI * 2 + (i % 2) * 0.20;
    addBoughCard(2.75 + (i % 3) * 0.28, yaw, -0.20 + (i % 2) * 0.12, (i % 2 ? 0.34 : -0.34), 3.85, 4.05, 0.14);
  }
  // Tier 1.5: Dense lower-mid filler boughs (3 angled interior sprays for fullness)
  for (let i = 0; i < 3; i++) {
    const yaw = ((i + 0.33) / 3) * Math.PI * 2;
    addBoughCard(4.05 + i * 0.18, yaw, -0.10, (i % 2 ? -0.28 : 0.28), 3.55, 3.60, 0.12);
  }
  // Tier 2: Full mid-crown boughs (6 staggered branches)
  for (let i = 0; i < 6; i++) {
    const yaw = ((i + 0.5) / 6) * Math.PI * 2 + (i % 2) * 0.16;
    addBoughCard(5.15 + (i % 3) * 0.26, yaw, -0.05 + (i % 2) * 0.14, (i % 2 ? -0.38 : 0.38), 3.35, 3.45, 0.12);
  }
  // Tier 3: Upper feathery branches (6 ascending sprays)
  for (let i = 0; i < 6; i++) {
    const yaw = ((i + 0.25) / 6) * Math.PI * 2;
    addBoughCard(6.95 + (i % 2) * 0.32, yaw, 0.30 + (i % 2) * 0.14, (i % 2 ? 0.30 : -0.30), 2.75, 2.85, 0.08);
  }
  // Crown apex: 3 intersecting vertical feathery spire sprays (soft organic top, never a sharp cone!)
  for (let i = 0; i < 3; i++) {
    const yaw = (i * Math.PI) / 3 + 0.35;
    addBoughCard(7.90, yaw, 1.15, 0.0, 2.40, 2.75, 0.02);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

// Coastal Palm Trunk (gracefully arching segmented fibrous trunk — clamped t prevents NaN!)
function createPalmTrunkGeometry() {
  const geo = new THREE.CylinderGeometry(0.16, 0.36, 9.2, 10, 12, true);
  geo.translate(0, 4.2, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (y + 0.4) / 9.2));
    // Slight organic ring bulges + sweeping coastal curve
    const ring = 1.0 + Math.sin(t * Math.PI * 18) * 0.06;
    const baseSwell = t < 0.14 ? 1.0 + Math.pow((0.14 - t) / 0.14, 2) * 0.38 : 1.0;
    const archX = Math.pow(t, 1.65) * 1.75;
    const archZ = Math.sin(t * Math.PI) * 0.35;
    pos.setXYZ(i, x * ring * baseSwell + archX, y, z * ring * baseSwell + archZ);
  }
  geo.computeVertexNormals();
  return geo;
}

// Coastal Palm Crown (11 arched curving multi-segment palm frond blades radiating from apex)
function createPalmCrownGeometry() {
  const pos = [];
  const nrm = [];
  const uvs = [];
  const idx = [];
  let vBase = 0;
  const apexX = 1.75;
  const apexY = 8.65;
  const apexZ = 0.0;

  const frondCount = 11;
  const segs = 4;
  for (let f = 0; f < frondCount; f++) {
    const yaw = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.16;
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);
    const tx = -sa;
    const tz = ca;
    const upperTier = f % 3 === 0;
    const length = upperTier ? 3.55 : 4.35;
    const width = upperTier ? 1.55 : 1.85;
    const lift = upperTier ? 1.55 : 0.92;
    const droop = upperTier ? 1.45 : 2.35;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = t * length;
      const y = apexY + Math.sin(t * Math.PI * 0.72) * lift - t * t * droop;
      const cx = apexX + ca * dist;
      const cz = apexZ + sa * dist;
      const wScale = 0.45 + Math.sin(Math.pow(t, 0.75) * Math.PI) * 0.65;
      const hw = width * 0.5 * wScale;
      const cupDrop = hw * 0.22; // Slight natural V-fold along palm leaflet edges

      pos.push(
        cx - tx * hw, y - cupDrop, cz - tz * hw,
        cx + tx * hw, y - cupDrop, cz + tz * hw
      );
      const ny = Math.max(0.45, 0.95 - t * 0.35);
      nrm.push(ca * 0.35, ny, sa * 0.35, ca * 0.35, ny, sa * 0.35);
      uvs.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = vBase + s * 2;
      idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    vBase += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

// Sculpted Red-Rock Canyon Saguaro Cactus (dome-capped pleated trunk + 2 curved elbow arms)
function createSaguaroCactusGeometry() {
  const parts = [];
  // Main stem (pleated cylinder + rounded dome top)
  const mainStem = new THREE.CylinderGeometry(0.40, 0.48, 5.1, 14, 6, false);
  mainStem.translate(0, 2.55, 0);
  parts.push(mainStem);

  const mainCap = new THREE.SphereGeometry(0.40, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  mainCap.translate(0, 5.1, 0);
  parts.push(mainCap);

  // Right curved elbow arm (smooth TubeGeometry + rounded tip cap)
  const armCurveR = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.30, 2.15, 0),
    new THREE.Vector3(1.12, 2.28, 0.06),
    new THREE.Vector3(1.36, 3.05, 0.08),
    new THREE.Vector3(1.34, 4.35, 0.06),
  ]);
  parts.push(new THREE.TubeGeometry(armCurveR, 10, 0.28, 10, false));
  const capR = new THREE.SphereGeometry(0.28, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.5);
  capR.translate(1.34, 4.35, 0.06);
  parts.push(capR);

  // Left higher elbow arm (asymmetric natural silhouette)
  const armCurveL = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.30, 2.80, -0.04),
    new THREE.Vector3(-0.98, 2.94, -0.10),
    new THREE.Vector3(-1.16, 3.65, -0.10),
    new THREE.Vector3(-1.14, 4.65, -0.08),
  ]);
  parts.push(new THREE.TubeGeometry(armCurveL, 10, 0.24, 10, false));
  const capL = new THREE.SphereGeometry(0.24, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.5);
  capL.translate(-1.14, 4.65, -0.08);
  parts.push(capL);

  const merged = mergeSimpleBufferGeos(parts);
  merged.computeVertexNormals();
  return merged;
}

// Organic Rounded Stratified Canyon Sandstone Boulder (replaces pointed cones!)
function createCanyonBoulderGeometry() {
  const geo = new THREE.IcosahedronGeometry(1.55, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const strata = Math.sin(y * 3.8 + ang * 2.0) * 0.11;
    const lump = Math.cos(x * 1.4 - z * 1.2) * 0.14;
    const sc = 1.0 + strata + lump;
    // Slightly flatten bottom so boulder nests firmly into red desert soil
    const yFlat = y < 0 ? y * 0.44 : y * 0.68;
    pos.setXYZ(i, x * sc * 1.12, yFlat * sc + 0.58, z * sc * 0.96);
  }
  geo.computeVertexNormals();
  assignWorldBoxUVs(geo, 0.42);
  return geo;
}

function assignWorldBoxUVs(geo, scale = 0.5) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i)), nz = Math.abs(nrm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x * scale;
      uvs[i * 2 + 1] = z * scale;
    } else if (nx >= nz) {
      uvs[i * 2] = z * scale;
      uvs[i * 2 + 1] = y * scale;
    } else {
      uvs[i * 2] = x * scale;
      uvs[i * 2 + 1] = y * scale;
    }
  }
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
}

function createSculptedChassisGeometry(length, width, lowH, noseH, rearH) {
  const halfL = length * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0.16);
  shape.lineTo(halfL - 0.18, 0.14);
  shape.quadraticCurveTo(halfL + 0.05, 0.17, halfL, 0.28);
  shape.quadraticCurveTo(halfL - 0.04, noseH + 0.04, halfL - 0.24, noseH + 0.03);
  shape.quadraticCurveTo(halfL * 0.62, lowH - 0.01, halfL * 0.26, lowH + 0.02);
  shape.quadraticCurveTo(-halfL * 0.22, lowH + 0.07, -halfL * 0.68, lowH + 0.05);
  shape.quadraticCurveTo(-halfL * 0.94, rearH + 0.04, -halfL, rearH - 0.02);
  shape.lineTo(-halfL, 0.16);

  const depth = Math.max(0.4, width - 0.22);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.085,
    bevelSegments: 4,
    curveSegments: 8,
  });
  // Extrude is in XY (X = length, Y = height, Z = width); rotate so +Z is car front, +X is right/left
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  assignWorldBoxUVs(geo, 0.45);
  return geo;
}

function createSculptedCanopyGeometry(length, width, height) {
  const halfL = length * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0.0);
  shape.lineTo(halfL, 0.0);
  shape.quadraticCurveTo(halfL * 0.72, height * 0.72, halfL * 0.34, height);
  shape.quadraticCurveTo(-halfL * 0.10, height * 1.04, -halfL * 0.54, height * 0.96);
  shape.quadraticCurveTo(-halfL * 0.88, height * 0.45, -halfL, 0.04);

  const depth = Math.max(0.3, width - 0.20);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.06,
    bevelSegments: 4,
    curveSegments: 8,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  assignWorldBoxUVs(geo, 0.55);
  return geo;
}

function createLoftedBodyGeometry(stations, profileFn) {
  // Smooth closed-manifold multi-station automotive lofted BufferGeometry
  // stations: array of z-station descriptors; profileFn(st) returns array of [x, y] points
  // for the RIGHT half (+x >= 0) from bottom centerline (x=0) up around the flank to top centerline (x=0).
  const ringProfiles = stations.map((st) => {
    const rightPts = profileFn(st);
    const ring = [];
    // Bottom centerline -> right flank -> top centerline
    for (let i = 0; i < rightPts.length; i++) {
      ring.push([rightPts[i][0], rightPts[i][1], st.z]);
    }
    // Top centerline -> left flank -> back to bottom centerline (mirrored)
    for (let i = rightPts.length - 2; i >= 0; i--) {
      ring.push([-rightPts[i][0], rightPts[i][1], st.z]);
    }
    return ring;
  });

  const numRings = ringProfiles.length;
  const ringLen = ringProfiles[0].length;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let r = 0; r < numRings; r++) {
    const ring = ringProfiles[r];
    const vCoord = r / (numRings - 1);
    for (let p = 0; p < ringLen; p++) {
      positions.push(ring[p][0], ring[p][1], ring[p][2]);
      uvs.push(p / (ringLen - 1), vCoord * 3.0);
    }
  }

  for (let r = 0; r < numRings - 1; r++) {
    const baseA = r * ringLen;
    const baseB = (r + 1) * ringLen;
    for (let p = 0; p < ringLen - 1; p++) {
      const a0 = baseA + p;
      const a1 = baseA + p + 1;
      const b0 = baseB + p;
      const b1 = baseB + p + 1;
      // Outward CCW winding (stations ordered rear -Z -> front +Z, ring goes bottom -> +X -> top -> -X -> bottom)
      indices.push(a0, a1, b0);
      indices.push(a1, b1, b0);
    }
  }

  // Cap rear end (ring 0, normal facing -Z) and front end (ring numRings - 1, normal facing +Z)
  const rearCenterIdx = positions.length / 3;
  const r0 = ringProfiles[0];
  let rcY = 0;
  for (let p = 0; p < ringLen; p++) rcY += r0[p][1];
  positions.push(0, rcY / ringLen, r0[0][2]);
  uvs.push(0.5, 0);
  for (let p = 0; p < ringLen - 1; p++) {
    indices.push(rearCenterIdx, p + 1, p);
  }

  const frontCenterIdx = positions.length / 3;
  const rLast = ringProfiles[numRings - 1];
  const lastBase = (numRings - 1) * ringLen;
  let fcY = 0;
  for (let p = 0; p < ringLen; p++) fcY += rLast[p][1];
  positions.push(0, fcY / ringLen, rLast[0][2]);
  uvs.push(0.5, 3.0);
  for (let p = 0; p < ringLen - 1; p++) {
    indices.push(frontCenterIdx, lastBase + p, lastBase + p + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createPorsche911ChassisGeometry() {
  // Sculpted Widebody Nissan GT-R (R35) Nismo Lower Bodywork (smooth continuous lofted surface)
  // Ordered from rear bumper (-2.30) to aggressive V-motion front nose (+2.34)
  const stations = [
    { z: -2.30, yBot: 0.27, ySill: 0.34, yMid: 0.60, yBelt: 0.80, yTop: 0.82, wBot: 0.72, wMid: 0.86, wBelt: 0.76, wCrown: 0.50 },
    { z: -2.18, yBot: 0.22, ySill: 0.31, yMid: 0.62, yBelt: 0.86, yTop: 0.89, wBot: 0.84, wMid: 0.96, wBelt: 0.87, wCrown: 0.56 },
    { z: -1.92, yBot: 0.19, ySill: 0.29, yMid: 0.63, yBelt: 0.89, yTop: 0.91, wBot: 0.91, wMid: 1.01, wBelt: 0.91, wCrown: 0.60 },
    { z: -1.62, yBot: 0.19, ySill: 0.30, yMid: 0.64, yBelt: 0.91, yTop: 0.92, wBot: 0.93, wMid: 1.035, wBelt: 0.93, wCrown: 0.62 },
    // Rear wheel arch flare peak (z = -1.32)
    { z: -1.32, yBot: 0.22, ySill: 0.34, yMid: 0.66, yBelt: 0.92, yTop: 0.92, wBot: 0.94, wMid: 1.055, wBelt: 0.94, wCrown: 0.64 },
    { z: -0.96, yBot: 0.18, ySill: 0.28, yMid: 0.62, yBelt: 0.89, yTop: 0.89, wBot: 0.92, wMid: 1.01, wBelt: 0.90, wCrown: 0.64 },
    // Sculpted waist / door crease
    { z: -0.52, yBot: 0.17, ySill: 0.27, yMid: 0.58, yBelt: 0.86, yTop: 0.85, wBot: 0.91, wMid: 0.975, wBelt: 0.87, wCrown: 0.64 },
    { z:  0.00, yBot: 0.17, ySill: 0.26, yMid: 0.57, yBelt: 0.84, yTop: 0.83, wBot: 0.91, wMid: 0.970, wBelt: 0.87, wCrown: 0.65 },
    { z:  0.54, yBot: 0.17, ySill: 0.26, yMid: 0.57, yBelt: 0.83, yTop: 0.82, wBot: 0.91, wMid: 0.985, wBelt: 0.88, wCrown: 0.64 },
    // Front fender haunch & power-bulge hood transition
    { z:  0.96, yBot: 0.17, ySill: 0.27, yMid: 0.58, yBelt: 0.83, yTop: 0.83, wBot: 0.92, wMid: 1.015, wBelt: 0.90, wCrown: 0.60 },
    // Front wheel arch flare peak (z = +1.38)
    { z:  1.38, yBot: 0.21, ySill: 0.32, yMid: 0.58, yBelt: 0.81, yTop: 0.80, wBot: 0.93, wMid: 1.035, wBelt: 0.90, wCrown: 0.58 },
    { z:  1.74, yBot: 0.18, ySill: 0.27, yMid: 0.53, yBelt: 0.74, yTop: 0.74, wBot: 0.91, wMid: 0.995, wBelt: 0.86, wCrown: 0.54 },
    { z:  2.04, yBot: 0.17, ySill: 0.25, yMid: 0.48, yBelt: 0.65, yTop: 0.66, wBot: 0.88, wMid: 0.955, wBelt: 0.81, wCrown: 0.48 },
    { z:  2.24, yBot: 0.17, ySill: 0.24, yMid: 0.44, yBelt: 0.57, yTop: 0.58, wBot: 0.82, wMid: 0.885, wBelt: 0.74, wCrown: 0.42 },
    { z:  2.34, yBot: 0.19, ySill: 0.24, yMid: 0.40, yBelt: 0.50, yTop: 0.52, wBot: 0.66, wMid: 0.72, wBelt: 0.60, wCrown: 0.34 },
  ];

  return createLoftedBodyGeometry(stations, (s) => [
    [0.0, s.yBot],
    [s.wBot * 0.88, s.yBot],
    [s.wBot, s.ySill],
    [s.wMid, s.yMid],
    [s.wMid * 0.985, (s.yMid + s.yBelt) * 0.52],
    [s.wBelt, s.yBelt],
    [s.wCrown, s.yTop - 0.012],
    [0.0, s.yTop],
  ]);
}

function createPorsche911CanopyGeometry() {
  // Sculpted GT-R (R35) Tapered Fastback Coupe Glass Greenhouse (local Y = 0 sits at beltline ~0.78)
  const stations = [
    { z: -1.32, yBase: 0.02, yMid: 0.07, yTop: 0.11, wBase: 0.70, wMid: 0.62, wTop: 0.46 },
    { z: -0.96, yBase: 0.02, yMid: 0.19, yTop: 0.31, wBase: 0.75, wMid: 0.67, wTop: 0.54 },
    { z: -0.58, yBase: 0.01, yMid: 0.29, yTop: 0.46, wBase: 0.78, wMid: 0.69, wTop: 0.57 },
    { z: -0.18, yBase: 0.00, yMid: 0.31, yTop: 0.50, wBase: 0.79, wMid: 0.70, wTop: 0.58 },
    { z:  0.22, yBase: 0.00, yMid: 0.29, yTop: 0.47, wBase: 0.78, wMid: 0.69, wTop: 0.56 },
    { z:  0.60, yBase: 0.00, yMid: 0.17, yTop: 0.26, wBase: 0.77, wMid: 0.69, wTop: 0.54 },
    { z:  0.94, yBase: 0.00, yMid: 0.04, yTop: 0.06, wBase: 0.74, wMid: 0.68, wTop: 0.52 },
  ];

  return createLoftedBodyGeometry(stations, (s) => [
    [0.0, s.yBase],
    [s.wBase, s.yBase],
    [s.wMid, s.yMid],
    [s.wTop, s.yTop - 0.018],
    [0.0, s.yTop],
  ]);
}

function createPorsche911HaunchGeometry(length, height, depth) {
  // Muscular sculpted wheel-arch fender brow molding
  const halfL = length * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0.0);
  shape.lineTo(halfL, 0.0);
  shape.quadraticCurveTo(halfL * 0.76, height * 0.96, 0.0, height);
  shape.quadraticCurveTo(-halfL * 0.78, height * 0.90, -halfL, 0.05);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.075,
    bevelSize: 0.05,
    bevelSegments: 4,
    curveSegments: 12,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  assignWorldBoxUVs(geo, 0.45);
  return geo;
}

// Deterministic 2D gradient noise, fractional Brownian motion (fBm) & ridged multifractal
// for continuous non-faceted mountain passes, jagged ridgelines, and erosion gullies
function hash2d(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2d(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2d(ix, iz);
  const b = hash2d(ix + 1, iz);
  const c = hash2d(ix, iz + 1);
  const d = hash2d(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x, z, octaves = 4) {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    val += valueNoise2d(x * freq + o * 17.3, z * freq - o * 11.7) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return val / norm;
}

function ridgedFbm2(x, z, octaves = 4) {
  let val = 0;
  let amp = 0.55;
  let freq = 1.0;
  let weight = 1.0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = valueNoise2d(x * freq - o * 23.1, z * freq + o * 19.4);
    let signal = 1.0 - Math.abs(n * 2.0 - 1.0);
    signal = signal * signal * weight;
    weight = Math.max(0.15, Math.min(1.0, signal * 1.4));
    val += signal * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.12;
  }
  return val / norm;
}

function createOrganicMountainGeometry(radius, height, seed, isMesa) {
  const segR = 36;
  const segH = 18;
  const geo = isMesa
    ? new THREE.CylinderGeometry(radius * 0.44, radius, height, segR, segH, false)
    : new THREE.ConeGeometry(radius, height, segR, segH, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hNorm = (y + height * 0.5) / Math.max(0.01, height);
    const ang = Math.atan2(z, x);
    const nx = Math.cos(ang) * (1.2 + hNorm * 1.1) + seed * 3.7;
    const nz = Math.sin(ang) * (1.2 + hNorm * 1.1) - seed * 2.9;
    const ridgeNoise = (ridgedFbm2(nx, nz, 3) - 0.35) * 0.34;
    const gully = -Math.pow(Math.max(0, 0.5 - Math.abs(Math.sin(ang * 4.0 + seed * 1.9 + hNorm * 1.2))), 1.5) * 0.24;
    const stepShelf = isMesa ? Math.sin(hNorm * Math.PI * 7.0) * 0.065 : (fbm2(nx * 2.2, nz * 2.2, 2) - 0.5) * 0.14;
    const radialScale = Math.max(0.55, 1.0 + (ridgeNoise + gully + stepShelf) * (1.0 - hNorm * (isMesa ? 0.22 : 0.65)));
    pos.setXYZ(i, x * radialScale, y, z * radialScale);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildTerrainCheckPts(samples) {
  const step = Math.max(1, Math.floor(samples.length / 84));
  const checkPts = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const cellSize = 48;
  const cells = new Map();

  for (let i = 0; i < samples.length; i += step) {
    const pt = samples[i];
    const idx = checkPts.length;
    checkPts.push(pt);
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.z < minZ) minZ = pt.z;
    if (pt.z > maxZ) maxZ = pt.z;
    const cx = Math.floor(pt.x / cellSize);
    const cz = Math.floor(pt.z / cellSize);
    const key = ((cx + 1024) << 12) | (cz + 1024);
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(idx);
  }
  checkPts._spatial = { minX, maxX, minZ, maxZ, cellSize, cells };
  return checkPts;
}

function sampleTerrainHeight(wx, wz, baseTopY, checkPts, roadHalfW) {
  const safeClear = roadHalfW + 15;
  const rampEnd = roadHalfW + 78;
  const safeClearSq = safeClear * safeClear;
  const rampEndSq = rampEnd * rampEnd;
  let minDistSq = Infinity;

  const spatial = checkPts && checkPts._spatial;
  if (spatial) {
    // O(1) AABB fast-out: far outside track footprint -> full blend = 1.0
    if (
      wx < spatial.minX - rampEnd ||
      wx > spatial.maxX + rampEnd ||
      wz < spatial.minZ - rampEnd ||
      wz > spatial.maxZ + rampEnd
    ) {
      minDistSq = rampEndSq;
    } else {
      const invCell = 1 / spatial.cellSize;
      const ccx = Math.floor(wx * invCell);
      const ccz = Math.floor(wz * invCell);
      const rad = Math.ceil(rampEnd * invCell);
      const cells = spatial.cells;
      for (let gx = ccx - rad; gx <= ccx + rad; gx++) {
        const rowShift = (gx + 1024) << 12;
        for (let gz = ccz - rad; gz <= ccz + rad; gz++) {
          const bucket = cells.get(rowShift | (gz + 1024));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const pt = checkPts[bucket[b]];
            const dx = wx - pt.x;
            const dz = wz - pt.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < minDistSq) minDistSq = d2;
          }
        }
      }
      if (minDistSq > rampEndSq) minDistSq = rampEndSq;
    }
  } else {
    for (let k = 0; k < checkPts.length; k++) {
      const dx = wx - checkPts[k].x;
      const dz = wz - checkPts[k].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minDistSq) minDistSq = d2;
    }
  }

  // Fast skip: right next to the road (blend === 0), skip all 11 octaves of FBM noise
  if (minDistSq <= safeClearSq) {
    return baseTopY;
  }
  const blend = minDistSq >= rampEndSq ? 1.0 : (minDistSq - safeClearSq) / Math.max(1, rampEndSq - safeClearSq);
  const smooth = blend * blend * (3 - 2 * blend);
  const baseFbm = (fbm2(wx * 0.0055, wz * 0.0055, 4) - 0.42) * 28.0;
  const crags = Math.pow(ridgedFbm2(wx * 0.0038 + 4.1, wz * 0.0038 - 2.7, 4), 1.65) * 34.0;
  const gullies = (fbm2(wx * 0.019, wz * 0.019, 3) - 0.5) * 4.2;
  const mountainBoost = smooth * smooth;
  const hill = (baseFbm + crags * mountainBoost + gullies) * smooth;
  return baseTopY + Math.max(-1.4, hill);
}

function sampleBakedTerrainHeight(hf, wx, wz) {
  if (!hf) return 0;
  const u = (wx - hf.minX) * hf.invW;
  const v = (wz - hf.minZ) * hf.invD;
  if (u <= 0 || u >= 1 || v <= 0 || v >= 1) {
    const cu = Math.max(0, Math.min(1, u));
    const cv = Math.max(0, Math.min(1, v));
    const ix = Math.min(hf.segX, Math.round(cu * hf.segX));
    const iz = Math.min(hf.segZ, Math.round(cv * hf.segZ));
    return hf.heights[iz * hf.cols + ix];
  }
  const fx = u * hf.segX;
  const fz = v * hf.segZ;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const ix1 = ix < hf.segX ? ix + 1 : ix;
  const iz1 = iz < hf.segZ ? iz + 1 : iz;
  const tx = fx - ix;
  const tz = fz - iz;
  const cols = hf.cols;
  const h = hf.heights;
  const h00 = h[iz * cols + ix];
  const h10 = h[iz * cols + ix1];
  const h01 = h[iz1 * cols + ix];
  const h11 = h[iz1 * cols + ix1];
  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz;
}

function createSculptedTerrainGeometry(width, depth, centerX, centerZ, baseTopY, samples, roadHalfW, checkPts, isIceland, isNeonCanyon, isTokyo, isNevada) {
  const segX = 64;
  const segZ = 64;
  const cols = segX + 1;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position;
  const pts = checkPts || buildTerrainCheckPts(samples);
  const heights = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + centerX;
    const wz = pos.getZ(i) + centerZ;
    let wy = sampleTerrainHeight(wx, wz, baseTopY, pts, roadHalfW);
    // Carve open Arctic Harbor Ocean Bay along the -X waterfront of Map 1 (Iceland)
    if (isIceland && wx < -18 && wz > -115 && wz < 520) {
      const xFade = Math.min(1, (-18 - wx) / 28);
      const zFadeA = Math.min(1, (wz - -115) / 36);
      const zFadeB = Math.min(1, (520 - wz) / 48);
      const bayMask = xFade * zFadeA * zFadeB;
      wy = wy * (1 - bayMask) + (-7.8) * bayMask;
    }
    // Carve open Twilight Harbor Bay basin along the -X Start/Finish waterfront & beneath the Cable-Stayed Bay Bridge of Map 2 (Neon Canyon)
    if (isNeonCanyon && wx < -19 && wx > -425 && wz > -220 && wz < 1015) {
      const xFadeEast = Math.min(1, (-19 - wx) / 24);
      const xFadeWest = Math.min(1, (wx - -425) / 56);
      const zFadeSouth = Math.min(1, (wz - -220) / 52);
      const zFadeNorth = Math.min(1, (1015 - wz) / 56);
      const bayMask = xFadeEast * xFadeWest * zFadeSouth * zFadeNorth;
      wy = wy * (1 - bayMask) + (-8.6) * bayMask;
    }
    // Session 15 — Carve Tokyo Bay basin beneath Rainbow Bay Suspension Bridge, Upper Shuto Bayshore Viaduct & Daikoku Harbor water
    if (isTokyo) {
      if (wx < -120 && wx > -980 && wz > 60 && wz < 1060) {
        const xFadeE = Math.min(1, (-120 - wx) / 52);
        const xFadeW = Math.min(1, (wx - -980) / 64);
        const zFadeS = Math.min(1, (wz - 60) / 58);
        const zFadeN = Math.min(1, (1060 - wz) / 60);
        const bayMask = xFadeE * xFadeW * zFadeS * zFadeN;
        wy = wy * (1 - bayMask) + (-8.8) * bayMask;
      }
      if (wx > 530 && wz > -320 && wz < 360) {
        const xFadeH = Math.min(1, (wx - 530) / 38);
        const zFadeHS = Math.min(1, (wz - -320) / 48);
        const zFadeHN = Math.min(1, (360 - wz) / 48);
        const harborMask = xFadeH * zFadeHS * zFadeHN;
        wy = wy * (1 - harborMask) + (-8.2) * harborMask;
      }
    }
    // Session 16 — Carve deep Colorado-style hydro-dam gorge, upstream reservoir basin & downstream canyon river beneath Steel Gorge Arch Bridge
    if (isNevada) {
      // Upstream turquoise-navy reservoir basin west of the curved concrete arch dam (wx < -815)
      if (wx < -810 && wz > -160 && wz < 860) {
        const xFadeR = Math.min(1, (-810 - wx) / 55);
        const zFadeRS = Math.min(1, (wz - -160) / 70);
        const zFadeRN = Math.min(1, (860 - wz) / 70);
        const resMask = xFadeR * zFadeRS * zFadeRN;
        wy = wy * (1 - resMask) + (-18.5) * resMask;
      }
      // Deep downstream spillway gorge & Colorado river canyon winding underneath the Steel Gorge Arch Bridge
      if (wx > -815 && wx < 95 && wz > -560 && wz < 600) {
        const canyonAxisX = -685 + Math.max(0, (340 - wz) / 780) * 520;
        const distAxis = Math.abs(wx - canyonAxisX);
        const halfCanyonW = wz > -120 ? 155 : 210;
        if (distAxis < halfCanyonW) {
          const wallT = Math.min(1, (halfCanyonW - distAxis) / 68);
          const zFadeGS = Math.min(1, (wz - -560) / 72);
          const zFadeGN = Math.min(1, (600 - wz) / 84);
          const gorgeMask = wallT * zFadeGS * zFadeGN;
          wy = wy * (1 - gorgeMask) + (-19.2) * gorgeMask;
        }
      }
    }
    pos.setY(i, wy);
    heights[i] = wy;
  }
  geo.setAttribute("uv2", geo.attributes.uv.clone());
  geo.computeVertexNormals();
  geo.userData.heightfield = {
    heights,
    segX,
    segZ,
    cols,
    minX: centerX - width * 0.5,
    minZ: centerZ - depth * 0.5,
    invW: 1 / Math.max(1e-3, width),
    invD: 1 / Math.max(1e-3, depth),
  };
  return geo;
}

function buildShoulderEmbankmentGeometry(samples, roadHalfW, side, checkPts, mlTopY, mlDef, heightfield, skipSegmentFn = null) {
  const nS = samples.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= nS; i++) {
    const s = samples[i % nS];
    const bankSin = Math.sin(s.bankAngle || 0);
    const lat0 = (roadHalfW + 0.95) * side;
    const lat1 = (roadHalfW + 3.10) * side;
    const lat2 = (roadHalfW + 9.20) * side;

    const wx0 = s.x + s.rx * lat0;
    const wz0 = s.z + s.rz * lat0;
    const wy0 = s.y + bankSin * lat0 - 0.03;

    const wx1 = s.x + s.rx * lat1;
    const wz1 = s.z + s.rz * lat1;
    const wy1 = s.y + bankSin * lat1 - 0.16;

    const wx2 = s.x + s.rx * lat2;
    const wz2 = s.z + s.rz * lat2;
    let wy2 = s.y - 1.15;
    if (mlDef &&
      Math.abs(wx2 - mlDef.center[0]) <= mlDef.size[0] * 0.49 &&
      Math.abs(wz2 - mlDef.center[2]) <= mlDef.size[2] * 0.49) {
      const tY = heightfield
        ? sampleBakedTerrainHeight(heightfield, wx2, wz2)
        : sampleTerrainHeight(wx2, wz2, mlTopY, checkPts, roadHalfW);
      wy2 = tY - 0.18;
    }

    if (side > 0) {
      positions.push(wx0, wy0, wz0, wx1, wy1, wz1, wx2, wy2, wz2);
    } else {
      positions.push(wx2, wy2, wz2, wx1, wy1, wz1, wx0, wy0, wz0);
    }
    const v = i * 0.45;
    uvs.push(0, v, 0.45, v, 1.0, v);
  }

  for (let i = 0; i < nS; i++) {
    if (skipSegmentFn && (skipSegmentFn(samples[i % nS], i) || skipSegmentFn(samples[(i + 1) % nS], (i + 1) % nS))) continue;
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createEngine(canvas, initialTrack, worldModel, carModels) {
  const isSoftwareGl = detectSoftwareGl();

  // Phase 7 — Exposed live tuning knobs (accessible via engine.tuning and window.__APEX_TUNING__)
  const tuning = {
    toneMappingExposure: GLOBAL_LIGHTING_CONFIG.toneMappingExposure,
    bloomStrength: 0.45,
    shadowSoftness: 2.0,
    wetRoadRoughness: 0.34,
  };
  window.__APEX_TUNING__ = tuning;

  let quality = isSoftwareGl ? "low" : "medium";
  let activePresetConfig = getGraphicsPresetConfig(quality);

  // Detect high-DPR touch/tablet devices (iPad Air M3 / iPadOS WebKit) to apply smart Retina fillrate & shadow budgets
  const isTouchHighDpr = Boolean(
    typeof navigator !== "undefined" &&
    typeof window !== "undefined" &&
    ((navigator.maxTouchPoints || 0) > 0 || /iPad|iPhone|iPod/i.test(navigator.userAgent || "")) &&
    (window.devicePixelRatio || 1) >= 1.5
  );

  // Phase 1 — WebGLRenderer & ACES Filmic Color Pipeline (Active on ALL Presets, stencil disabled for TBDR savings)
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isSoftwareGl && !isTouchHighDpr,
      stencil: false,
      powerPreference: "high-performance",
    });
  } catch (_glErr) {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      stencil: false,
      powerPreference: "default",
    });
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const initialExposure = typeof activePresetConfig.toneMappingExposure === "number"
    ? activePresetConfig.toneMappingExposure
    : GLOBAL_LIGHTING_CONFIG.toneMappingExposure;
  renderer.toneMappingExposure = clampToneMappingExposure(initialExposure, initialExposure);
  renderer.shadowMap.enabled = activePresetConfig.shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.setPixelRatio(isSoftwareGl ? Math.min(0.58, computePresetPixelRatio(quality, 1)) : computePresetPixelRatio(quality, window.devicePixelRatio || 1));

  // Graceful iPad Safari / mobile WebGL context loss & restore recovery
  let webglContextLost = false;
  canvas.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    webglContextLost = true;
    cancelPendingFrame();
  }, false);
  canvas.addEventListener("webglcontextrestored", () => {
    webglContextLost = false;
    disposeEnvCache();
    activeEnvKey = "";
    trackShadersWarmedKey = "";
    renderer.shadowMap.needsUpdate = true;
    applyGraphicsPreset(quality);
    applyPixelRatio();
    if (activeTrack) {
      scheduleIdleTrackWarmup();
    }
  }, false);

  // Cap anisotropy at 4x (visually identical to 16x on road/terrain while cutting Apple Silicon texture bandwidth by 4x)
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
  const pbr = window.ApexTextures.createPbrTextures(THREE, maxAniso);

  // Centralized shared GPU resource registry preserved across map switches & vehicle swaps
  const sharedEngineResources = new Set();
  function registerSharedResource(res) {
    if (!res) return res;
    sharedEngineResources.add(res);
    if (res.userData && typeof res.userData === "object") {
      res.userData.sharedResource = true;
    }
    return res;
  }
  function registerSharedSubtree(rootObj) {
    if (!rootObj || typeof rootObj.traverse !== "function") return;
    rootObj.traverse((node) => {
      if (node.geometry) registerSharedResource(node.geometry);
      if (node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (let i = 0; i < mats.length; i++) {
          const m = mats[i];
          if (!m) continue;
          registerSharedResource(m);
          for (let j = 0; j < MATERIAL_TEXTURE_SLOTS.length; j++) {
            const t = m[MATERIAL_TEXTURE_SLOTS[j]];
            if (t) registerSharedResource(t);
          }
        }
      }
    });
  }
  if (pbr && typeof pbr === "object") {
    for (const tex of Object.values(pbr)) {
      registerSharedResource(tex);
    }
  }

  const scene = new THREE.Scene();
  scene.environmentIntensity = GLOBAL_LIGHTING_CONFIG.environmentIntensity;
  const fog = new THREE.FogExp2(HIGH_TIER_LIGHTING_CONFIG.fogColor, HIGH_TIER_LIGHTING_CONFIG.fogDensity);
  scene.fog = fog;
  let cameraInTunnelOrBridge = false;

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 1300);

  // Phase 3 — Procedural Sky Dome (sun position strictly synchronized with DirectionalLight)
  const skyUniforms = {
    uSunDir: { value: new THREE.Vector3(0.52, 0.36, 0.77).normalize() },
    uZenith: { value: new THREE.Color(0.05, 0.08, 0.18) },
    uMidSky: { value: new THREE.Color(0.19, 0.17, 0.32) },
    uHorizon: { value: new THREE.Color(0.88, 0.45, 0.24) },
    uSunColor: { value: new THREE.Color(1.0, 0.76, 0.52) },
    uRain: { value: 0.0 },
    uHighTier: { value: isHighTierPreset(quality) ? 1.0 : 0.0 },
    uAurora: { value: 0.0 },
    uSkyTime: { value: 0.0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VS,
    fragmentShader: SKY_FS,
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(480, 32, 20), skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -100;
  scene.add(skyDome);

  // Phase 1 — PMREMGenerator Procedural Environment Reflections (cached per time-of-day + weather + tier)
  let pmremGenerator = null;
  try {
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
  } catch (_pmremErr) {
    pmremGenerator = null;
  }
  const envCache = new Map();
  let activeEnvKey = "";

  const envScene = new THREE.Scene();
  const envSkyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VS,
    fragmentShader: SKY_FS,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.52, 0.36, 0.77).normalize() },
      uZenith: { value: new THREE.Color() },
      uMidSky: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() },
      uRain: { value: 0.0 },
      uHighTier: { value: isHighTierPreset(quality) ? 1.0 : 0.0 },
      uAurora: { value: 0.0 },
      uSkyTime: { value: 1.5 },
    },
    side: THREE.BackSide,
    depthWrite: false,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(40, 24, 16), envSkyMat));
  // Subtle overhead softbox strip cards in the PMREM studio scene to accentuate clearcoat body curves
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.92, 0.90), side: THREE.DoubleSide });
  const stripA = new THREE.Mesh(new THREE.PlaneGeometry(24, 3.2), stripMat);
  stripA.position.set(0, 16, 10);
  stripA.lookAt(0, 0, 0);
  envScene.add(stripA);
  const stripBMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.78, 1.05), side: THREE.DoubleSide });
  const stripB = new THREE.Mesh(new THREE.PlaneGeometry(18, 2.5), stripBMat);
  stripB.position.set(-14, 11, -8);
  stripB.lookAt(0, 0, 0);
  envScene.add(stripB);

  function ensureEnvironment(todPreset, weather, preset, biomeKey) {
    if (!pmremGenerator) return;
    if (quality === "dodo") {
      scene.environment = null;
      activeEnvKey = "";
      return;
    }
    const highTier = isHighTierPreset(quality);
    const isIceland = biomeKey === "iceland";
    const isNeonCanyon = biomeKey === "neon_canyon";
    const isTokyo = biomeKey === "tokyo";
    const isNevada = biomeKey === "nevada";
    const key = `${todPreset}:${weather}:${highTier ? "hi" : "lo"}:${isIceland ? "iceland" : isNeonCanyon ? "neon_canyon" : isTokyo ? "tokyo" : isNevada ? "nevada" : "std"}`;
    if (key === activeEnvKey && scene.environment) return;
    activeEnvKey = key;

    try {
      if (!envCache.has(key)) {
        const isRain = weather === "rain" ? 1.0 : 0.0;
        const icelandTwilight = isIceland && todPreset === "dusk";
        const neonCanyonTwilight = isNeonCanyon && (todPreset === "dusk" || todPreset === "night");
        const tokyoMidnightRain = isTokyo && (todPreset === "night" || todPreset === "dusk");
        const nevadaGoldenDusk = isNevada && (todPreset === "dusk" || todPreset === "dawn");
        envSkyMat.uniforms.uSunDir.value.set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2]).normalize();
        if (icelandTwilight) {
          envSkyMat.uniforms.uZenith.value.setRGB(0.018, 0.045, 0.115);
          envSkyMat.uniforms.uMidSky.value.setRGB(0.055, 0.115, 0.225);
          envSkyMat.uniforms.uHorizon.value.setRGB(0.16, 0.24, 0.36);
          envSkyMat.uniforms.uSunColor.value.setRGB(0.66, 0.80, 0.96);
        } else if (neonCanyonTwilight) {
          envSkyMat.uniforms.uZenith.value.setRGB(0.022, 0.034, 0.112);
          envSkyMat.uniforms.uMidSky.value.setRGB(0.068, 0.068, 0.210);
          envSkyMat.uniforms.uHorizon.value.setRGB(0.215, 0.145, 0.335);
          envSkyMat.uniforms.uSunColor.value.setRGB(0.84, 0.72, 0.96);
        } else if (tokyoMidnightRain) {
          // Session 15 — Deep Tokyo Midnight-Rain Sky Dome baked through PMREMGenerator
          envSkyMat.uniforms.uZenith.value.setRGB(0.016, 0.030, 0.078);
          envSkyMat.uniforms.uMidSky.value.setRGB(0.042, 0.072, 0.145);
          envSkyMat.uniforms.uHorizon.value.setRGB(0.115, 0.150, 0.245);
          envSkyMat.uniforms.uSunColor.value.setRGB(0.62, 0.76, 0.94);
        } else if (nevadaGoldenDusk) {
          // Session 16 — Warm Golden-Hour / Desert-Dusk Sky Dome (deep cobalt zenith -> burnt-amber horizon glow)
          envSkyMat.uniforms.uZenith.value.setRGB(0.024, 0.050, 0.142);
          envSkyMat.uniforms.uMidSky.value.setRGB(0.115, 0.098, 0.205);
          envSkyMat.uniforms.uHorizon.value.setRGB(0.495, 0.235, 0.112);
          envSkyMat.uniforms.uSunColor.value.setRGB(0.95, 0.66, 0.36);
        } else {
          envSkyMat.uniforms.uZenith.value.setRGB(preset.zenith[0], preset.zenith[1], preset.zenith[2]);
          envSkyMat.uniforms.uMidSky.value.setRGB(preset.midSky[0], preset.midSky[1], preset.midSky[2]);
          envSkyMat.uniforms.uHorizon.value.setRGB(preset.horizon[0], preset.horizon[1], preset.horizon[2]);
          envSkyMat.uniforms.uSunColor.value.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
        }
        envSkyMat.uniforms.uRain.value = isTokyo ? Math.max(0.75, isRain) : isRain;
        envSkyMat.uniforms.uHighTier.value = highTier ? 1.0 : 0.0;
        envSkyMat.uniforms.uAurora.value = isIceland ? 1.0 : 0.0;
        envSkyMat.uniforms.uSkyTime.value = 1.5;
        const stripBoost = highTier
          ? (todPreset === "night" ? 0.42 : isRain > 0.5 ? 0.55 : 0.72)
          : (todPreset === "night" ? 0.55 : isRain > 0.5 ? 0.85 : 1.15);
        if (isNeonCanyon) {
          // Subtle cyan & magenta city-skyline PMREM reflection cards for wet urban asphalt & clearcoat bodywork
          stripMat.color.setRGB(0.12 * stripBoost, 0.86 * stripBoost, 1.0 * stripBoost);
          stripBMat.color.setRGB(0.95 * stripBoost, 0.14 * stripBoost, 0.48 * stripBoost);
        } else if (isTokyo) {
          // Tokyo Shuto cyan & crimson/gold skyline PMREM reflection cards for rain-slicked tarmac & clearcoat
          stripMat.color.setRGB(0.14 * stripBoost, 0.84 * stripBoost, 0.98 * stripBoost);
          stripBMat.color.setRGB(0.96 * stripBoost, 0.24 * stripBoost, 0.36 * stripBoost);
        } else if (isNevada) {
          // Warm Mojave burnt-amber & turquoise-cyan hydro-dam PMREM reflection cards (controlled, bloom-safe)
          stripMat.color.setRGB(0.96 * stripBoost, 0.56 * stripBoost, 0.18 * stripBoost);
          stripBMat.color.setRGB(0.16 * stripBoost, 0.74 * stripBoost, 0.86 * stripBoost);
        } else {
          stripMat.color.setRGB(
            (icelandTwilight ? 0.66 : preset.sunColor[0]) * stripBoost,
            (icelandTwilight ? 0.80 : preset.sunColor[1]) * stripBoost,
            (icelandTwilight ? 0.96 : preset.sunColor[2]) * stripBoost
          );
          if (isIceland) {
            stripBMat.color.setRGB(0.18 * stripBoost, 0.86 * stripBoost, 0.76 * stripBoost);
          } else {
            stripBMat.color.setRGB(0.55, 0.78, 1.05);
          }
        }
        const rt = pmremGenerator.fromScene(envScene, 0.04);
        envCache.set(key, rt);
      }
      scene.environment = envCache.get(key).texture;
      scene.environmentIntensity = typeof activePresetConfig.envMapIntensity === "number"
        ? activePresetConfig.envMapIntensity
        : (typeof activePresetConfig.environmentIntensity === "number"
          ? activePresetConfig.environmentIntensity
          : GLOBAL_LIGHTING_CONFIG.environmentIntensity);
    } catch (_envErr) {
      scene.environment = null;
    }
  }

  function disposeEnvCache() {
    for (const [_k, rt] of envCache.entries()) {
      if (rt && typeof rt.dispose === "function") {
        try { rt.dispose(); } catch (_) {}
      }
    }
    envCache.clear();
    activeEnvKey = "";
  }

  // Generate default procedural PMREM environment immediately on initialization (active on ALL presets incl. LOW)
  const initialTodPreset = (worldModel.timePresets && worldModel.timePresets.dusk) || {
    sunDir: [0.52, 0.36, 0.77],
    zenith: [0.05, 0.08, 0.18],
    midSky: [0.19, 0.17, 0.32],
    horizon: [0.88, 0.45, 0.24],
    sunColor: [1.0, 0.76, 0.52],
  };
  ensureEnvironment("dusk", "clear", initialTodPreset);

  // Phase 4 — Unified Time-of-Day Primary DirectionalLight + Global Hemisphere Base Fill
  const sunLight = new THREE.DirectionalLight(0xffcf9a, activePresetConfig.directionalIntensity);
  sunLight.castShadow = activePresetConfig.shadowsEnabled;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 145;
  const SHADOW_FRUSTUM = typeof activePresetConfig.shadowFrustumTrack === "number"
    ? activePresetConfig.shadowFrustumTrack
    : GLOBAL_LIGHTING_CONFIG.shadowFrustumTrack;
  sunLight.shadow.camera.left = -SHADOW_FRUSTUM;
  sunLight.shadow.camera.right = SHADOW_FRUSTUM;
  sunLight.shadow.camera.top = SHADOW_FRUSTUM;
  sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = activePresetConfig.shadowRadius;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Global Hemisphere Base Fill — active on ALL presets (Garage Showroom & Race/Arena)
  const hemiLight = new THREE.HemisphereLight(
    typeof activePresetConfig.hemiSkyColor === "number" ? activePresetConfig.hemiSkyColor : GLOBAL_LIGHTING_CONFIG.hemiSkyColor,
    typeof activePresetConfig.hemiGroundColor === "number" ? activePresetConfig.hemiGroundColor : GLOBAL_LIGHTING_CONFIG.hemiGroundColor,
    typeof activePresetConfig.hemiIntensity === "number" ? activePresetConfig.hemiIntensity : GLOBAL_LIGHTING_CONFIG.hemiIntensity
  );
  scene.add(hemiLight);

  // Phase 6 — HDR EffectComposer Pipeline (MID & HIGH: RenderPass -> UnrealBloomPass -> ForzaPostPass -> OutputPass)
  let composer = null;
  let renderPass = null;
  let bloomPass = null;
  let forzaPostPass = null;
  let outputPass = null;
  let composerUsesHalfFloat = false;

  let composerFailed = false;

  try {
    const glCaps = renderer.capabilities || {};
    const exts = renderer.extensions;
    // Verify genuine float/half-float render-target attachment support (prevents WebKit/iPadOS FBO incomplete black frames)
    const supportsHalfFloatRender = Boolean(
      exts && (
        (glCaps.isWebGL2 && (exts.has("EXT_color_buffer_float") || exts.has("EXT_color_buffer_half_float"))) ||
        (!glCaps.isWebGL2 && exts.has("OES_texture_half_float") && exts.has("EXT_color_buffer_half_float"))
      )
    );
    composerUsesHalfFloat = supportsHalfFloatRender;
    // Keep samples: 0 on HalfFloat render targets to eliminate iPad Safari WebGL2 MSAA+HalfFloat stripe/shimmer corruption
    const composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, window.innerWidth),
      Math.max(1, window.innerHeight),
      {
        type: supportsHalfFloatRender ? THREE.HalfFloatType : THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        samples: 0,
      }
    );
    composer = new EffectComposer(renderer, composerTarget);
    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    // Run UnrealBloomPass at half resolution with strict selective luminance threshold (0.92)
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(window.innerWidth * 0.5)), Math.max(1, Math.floor(window.innerHeight * 0.5))),
      0.35,
      0.25,
      0.92
    );
    composer.addPass(bloomPass);

    forzaPostPass = new ShaderPass(FORZA_POST_SHADER);
    composer.addPass(forzaPostPass);

    // OutputPass MUST be the final pass so ACESFilmicToneMapping + sRGB encoding run cleanly in HDR
    outputPass = new OutputPass();
    outputPass.enabled = true;
    composer.addPass(outputPass);
  } catch (_err) {
    composer = null;
    renderPass = null;
    bloomPass = null;
    forzaPostPass = null;
    outputPass = null;
    composerUsesHalfFloat = false;
  }

  // Shared Track & World Containers
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  if (typeof window !== "undefined" && window.ApexPhysics && typeof window.ApexPhysics.bindThree === "function") {
    window.ApexPhysics.bindThree(THREE);
  }

  // Dedicated 3D Main Menu Industrial Garage Showroom (rendered exclusively when mode === "title")
  const garageShowroom = createGarageShowroom(THREE, pbr, renderer, pmremGenerator, isSoftwareGl, isTouchHighDpr);
  scene.add(garageShowroom.root);
  let lastRenderedMode = "";
  let lastSceneViewAttr = "";
  let garageLaunchDive = 0;
  let lobbyPreviewActive = false;
  let lobbyPreviewBlend = 0;
  let garageShadowDirty = true;
  let shadowFrameCounter = 0;
  let adaptiveDprScale = 1.0;
  let emaFrameMs = 16.67;
  let slowFrameStreak = 0;
  let fastFrameStreak = 0;
  const _activeRemoteIds = new Set();

  // Interactive 360° Turntable Drag Listeners (Mouse & Touch) — active ONLY in MENU ('title') state
  function isUiControlTarget(target) {
    if (!target || typeof target.closest !== "function") return false;
    return Boolean(
      target.closest(
        "button, input, select, textarea, a, label, [role='button'], [role='tab'], .a9-skew-panel, .a9-blade, .a9-drawer-shell, .a9-race-btn, .a9-spec-card, .hub-card, .hub-dock, .hub-header, .hub-topbar, .hub-panel, .modal-card, .modal-panel, .mp-lobby-right, .mp-lobby-left-head, .mp-boosters-section"
      )
    );
  }

  window.addEventListener("pointerdown", (e) => {
    if (lastRenderedMode !== "title") return;
    if (e.button != null && e.button !== 0 && e.pointerType === "mouse") return;
    if (isUiControlTarget(e.target)) return;
    garageShowroom.pointerDown(e.clientX, e.clientY, e.pointerId);
  });

  window.addEventListener("pointermove", (e) => {
    if (lastRenderedMode !== "title") return;
    if (!garageShowroom.camState.isDragging) return;
    if (garageShowroom.camState.pointerId !== null && e.pointerId !== garageShowroom.camState.pointerId) return;
    garageShowroom.pointerMove(e.clientX, e.clientY, window.innerWidth);
  });

  const endGarageDrag = (e) => {
    if (!garageShowroom.camState.isDragging) return;
    if (e && garageShowroom.camState.pointerId !== null && e.pointerId !== garageShowroom.camState.pointerId) return;
    garageShowroom.pointerUp();
  };
  window.addEventListener("pointerup", endGarageDrag);
  window.addEventListener("pointercancel", endGarageDrag);

  const NUM_WORLD_CHUNKS = 16;
  let worldChunks = [];
  let streetLampPositions = [];
  let roadMat = null;
  let oceanMat = null;
  let facadeMat = null;
  let glowMaterials = [];
  let grassInstanced = null;
  let grassMaxCount = 0;
  let shrubInstanced = null;
  let shrubMaxCount = 0;
  let racingLineMesh = null;

  function freezeStaticMatrices(rootObj) {
    if (!rootObj) return;
    rootObj.updateMatrixWorld(true);
    rootObj.traverse((node) => {
      if (node === rootObj) return;
      if (node.userData && node.userData.dynamicTransform) return;
      node.matrixAutoUpdate = false;
      node.updateMatrix();
    });
  }

  // Secondary Accent PointLights (controlled ground-projected pools: distance <= 18, decay = 2, intensity <= 1.5)
  const lampPointLights = [];
  const lampLight0 = new THREE.PointLight(0xffcb80, 0, 18, 2);
  lampLight0.castShadow = false;
  lampLight0.visible = false;
  scene.add(lampLight0);
  lampPointLights.push(lampLight0);

  const titleRimCyan = new THREE.PointLight(0x00f0ff, 0, 18, 2);
  const titleRimMagenta = new THREE.PointLight(0xff0055, 0, 18, 2);
  const heroUnderglowLight = new THREE.PointLight(0xff0055, 0, 10, 2);
  const heroBrakeGlowLight = new THREE.PointLight(0xff1624, 0, 9, 2);
  const heroNitroLight = new THREE.PointLight(0x00e5ff, 0, 14, 2);
  titleRimCyan.visible = false;
  titleRimMagenta.visible = false;
  heroUnderglowLight.visible = false;
  heroBrakeGlowLight.visible = false;
  heroNitroLight.visible = false;
  // Add only active race PointLights to scene (titleRimCyan/Magenta & redundant brake PointLight are merged/unused)
  scene.add(heroUnderglowLight, heroNitroLight);

  // Shared GPU Uniforms (zero per-frame allocations)
  const windUniform = { value: 0 };
  const roadRainUniform = { value: 0 };
  const roadWetReflectUniform = { value: 0.68 };
  const roadNeonReflectUniform = { value: 0.55 };
  const roadHighTierUniform = { value: isHighTierPreset(quality) ? 1.0 : 0.0 };
  const roadReflectColorAUniform = { value: new THREE.Color(0x00e5ff) };
  const roadReflectColorBUniform = { value: new THREE.Color(0xff0055) };

  function applyWindSway(mat, amp, heightPivot) {
    mat.customProgramCacheKey = () => `apex_wind_${amp.toFixed(2)}_${heightPivot.toFixed(2)}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windUniform;
      shader.vertexShader = `uniform float uWindTime;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         float wMask = clamp((position.y - ${heightPivot.toFixed(2)}) * 0.45, 0.0, 1.0);
         float wPhase = uWindTime * 1.85 + instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.13;
         transformed.x += sin(wPhase) * ${amp.toFixed(3)} * wMask * wMask;
         transformed.z += cos(wPhase * 0.82) * ${(amp * 0.65).toFixed(3)} * wMask * wMask;`
      );
    };
  }

  function applyWornAsphaltShader(mat) {
    mat.customProgramCacheKey = () => "apex_worn_asphalt_v4_dark_wet_neon";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoadRain = roadRainUniform;
      shader.uniforms.uWetReflect = roadWetReflectUniform;
      shader.uniforms.uNeonReflect = roadNeonReflectUniform;
      shader.uniforms.uRoadHighTier = roadHighTierUniform;
      shader.uniforms.uRoadTime = windUniform;
      shader.uniforms.uRoadReflectColorA = roadReflectColorAUniform;
      shader.uniforms.uRoadReflectColorB = roadReflectColorBUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
           varying vec3 vAsphaltWP;
           varying vec2 vAsphaltUv;`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           vAsphaltUv = uv;
           vAsphaltWP = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
           uniform float uRoadRain;
           uniform float uWetReflect;
           uniform float uNeonReflect;
           uniform float uRoadHighTier;
           uniform float uRoadTime;
           uniform vec3 uRoadReflectColorA;
           uniform vec3 uRoadReflectColorB;
           varying vec3 vAsphaltWP;
           varying vec2 vAsphaltUv;
           float aspHash(vec2 p) {
             vec2 q = fract(p * vec2(123.34, 456.21));
             q += dot(q, q + 45.32);
             return fract(q.x * q.y);
           }
           float aspNoise(vec2 p) {
             vec2 i = floor(p);
             vec2 f = fract(p);
             f = f * f * (3.0 - 2.0 * f);
             return mix(
               mix(aspHash(i), aspHash(i + vec2(1.0, 0.0)), f.x),
               mix(aspHash(i + vec2(0.0, 1.0)), aspHash(i + vec2(1.0, 1.0)), f.x),
               f.y
             );
           }
           float aspPuddleMask(vec2 wp, float uCoord, float rainAmt) {
             float n0 = aspNoise(wp * 0.14);
             float n1 = aspHash(floor(wp * 0.65)) * 0.18;
             float pField = n0 * 0.82 + n1;
             float dL = (uCoord - 0.27) * 8.33;
             float dR = (uCoord - 0.73) * 8.33;
             float wheelBias = clamp(exp(-dL * dL) + exp(-dR * dR), 0.0, 1.0) * 0.16;
             float thresh = mix(0.64, 0.34, rainAmt);
             return smoothstep(thresh, thresh + 0.22, pField + wheelBias);
           }`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
           float s12GrainFine = aspHash(floor(vAsphaltWP.xz * 20.0));
           float s12GrainCoarse = aspNoise(vAsphaltWP.xz * 1.25);
           float s12TrL = (vAsphaltUv.x - 0.27) * 11.76;
           float s12TrR = (vAsphaltUv.x - 0.73) * 11.76;
           float s12TrackScuff = clamp(exp(-s12TrL * s12TrL) + exp(-s12TrR * s12TrR), 0.0, 1.0);
           float tarSeam = smoothstep(0.96, 0.995, sin(vAsphaltWP.x * 0.42 + s12GrainCoarse * 4.5));
           float s12EdgeDust = clamp(smoothstep(0.085, 0.0, vAsphaltUv.x) + smoothstep(0.915, 1.0, vAsphaltUv.x), 0.0, 1.0);
           float s12Puddle = 0.0;
           // Aggregate variation, worn tire track darkening, hairline cracks & road verge tone
           diffuseColor.rgb *= (0.91 + s12GrainFine * 0.12 + (s12GrainCoarse - 0.5) * 0.08);
           diffuseColor.rgb *= mix(1.0, 0.87, s12TrackScuff * 0.65);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.055, 0.065), tarSeam * 0.35);
           if (uRoadHighTier > 0.5) {
             // High tiers: anchor dark tarmac cleanly toward #181c24 (linear ~0.009, 0.012, 0.018) while keeping lane paint crisp and non-blooming
             float paintLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
             float lanePaintMask = smoothstep(0.055, 0.14, paintLum);
             vec3 darkTarmac = vec3(0.009, 0.012, 0.018) * (0.88 + s12GrainFine * 0.18 + (s12GrainCoarse - 0.5) * 0.12);
             diffuseColor.rgb = mix(mix(diffuseColor.rgb, darkTarmac, 0.72), min(diffuseColor.rgb * 0.76, vec3(0.52)), lanePaintMask);
             diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.025, 0.028, 0.036), s12EdgeDust * 0.25);
           } else {
             diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.29, 0.25), s12EdgeDust * 0.34);
           }
           if (uWetReflect > 0.01) {
             s12Puddle = aspPuddleMask(vAsphaltWP.xz, vAsphaltUv.x, uRoadRain);
             // Damp asphalt deepens albedo so specular & neon reflections pop without whiteout
             diffuseColor.rgb *= mix(1.0, 0.68, s12Puddle * (0.38 + uRoadRain * 0.45) * uWetReflect);
           }`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
           float baseRough = roughnessFactor + (s12GrainFine - 0.5) * 0.11 + (s12GrainCoarse - 0.5) * 0.08 - s12TrackScuff * (0.11 + uRoadRain * 0.14) + s12EdgeDust * 0.10;
             if (uRoadHighTier > 0.5) {
               // High tiers: clamp wet tarmac roughness strictly into [0.22, 0.55] so road never turns into a white mirror
               float dryTarget = mix(0.55, 0.45, s12TrackScuff) + (s12GrainFine - 0.5) * 0.06 + (s12GrainCoarse - 0.5) * 0.04;
               float wetTarget = mix(0.32, 0.24, uRoadRain);
               float puddleBlend = s12Puddle * uWetReflect * (0.45 + uRoadRain * 0.45);
               roughnessFactor = clamp(mix(dryTarget, wetTarget, puddleBlend), 0.22, 0.55);
             } else {
               if (uWetReflect > 0.01) {
                 float mirrorRough = mix(0.16, 0.055, uRoadRain);
                 baseRough = mix(baseRough, mirrorRough, s12Puddle * uWetReflect * (0.55 + uRoadRain * 0.45));
               }
               roughnessFactor = clamp(baseRough, 0.05, 0.98);
             }`
        )
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
           if (uRoadHighTier > 0.5) {
             // Compress grazing-angle directional sun glare on tarmac so wet asphalt stays deep #181c24 with crisp colored reflections
             reflectedLight.directSpecular *= 0.22;
             reflectedLight.indirectSpecular *= 0.60;
           }`
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
           // Session 12: High-End Wet-Asphalt Specular Fresnel & Neon Guardrail Reflections (stripped when uWetReflect <= 0.01)
           if (uWetReflect > 0.01) {
             vec3 toCam = normalize(cameraPosition - vAsphaltWP);
             float oneMinusNdv = 1.0 - clamp(abs(toCam.y), 0.0, 1.0);
             float fresnel = oneMinusNdv * oneMinusNdv * oneMinusNdv;
             float wetFilm = clamp(s12Puddle * 0.85 + uRoadRain * 0.35, 0.0, 1.0) * uWetReflect;

             // Anisotropic stretched roadside neon & streetlamp specular bands (reusing single s12Puddle & s12GrainCoarse)
             float eL = vAsphaltUv.x * 4.545;
             float eR = (1.0 - vAsphaltUv.x) * 4.545;
             float eC = (vAsphaltUv.x - 0.5) * 6.25;
             float leftEdge = exp(-eL * eL);
             float rightEdge = exp(-eR * eR);
             float centerLane = exp(-eC * eC);
             float dashWave = 0.58 + 0.42 * sin(vAsphaltUv.y * 14.0 + s12GrainCoarse * 3.0);
             float shimmer = 0.82 + 0.18 * sin((vAsphaltWP.x + vAsphaltWP.z) * 2.4 + uRoadTime * 2.2);

             vec3 neonBand = (uRoadReflectColorA * leftEdge + uRoadReflectColorB * rightEdge) * dashWave;
             vec3 skySheen = mix(uRoadReflectColorA, uRoadReflectColorB, 0.5) * centerLane * mix(0.32, 0.14, uRoadHighTier);

             // Subtle animated raindrop concentric ripple glints on puddles at MID/HIGH/ULTRA
             float rippleGlint = 0.0;
             if (uRoadRain > 0.45 && uWetReflect > 0.50 && s12Puddle > 0.15) {
               vec2 rUv = vAsphaltWP.xz * 2.6;
               vec2 rCell = floor(rUv);
               vec2 rLocal = fract(rUv) - 0.5;
               float rPhase = fract(uRoadTime * 1.45 + aspHash(rCell) * 6.283);
               float rDist = length(rLocal);
               float ring = smoothstep(0.055, 0.0, abs(rDist - rPhase * 0.45)) * (1.0 - rPhase);
               rippleGlint = ring * s12Puddle * uRoadRain * mix(0.28, 0.14, uRoadHighTier);
             }

             float reflStrength = fresnel * wetFilm * (0.20 + uNeonReflect * mix(0.52, 0.34, uRoadHighTier)) * shimmer;
             vec3 roadReflAdd = (neonBand * 0.85 + skySheen) * reflStrength + vec3(0.72, 0.88, 1.0) * rippleGlint * fresnel * uWetReflect;
             if (uRoadHighTier > 0.5) {
               roadReflAdd = min(roadReflAdd, vec3(0.36));
             }
             totalEmissiveRadiance += roadReflAdd;
           }`
        );
    };
  }

  function applyTriplanarTerrainShader(mat, opts) {
    const biomeMode = (opts && opts.biomeMode) || 0; // 0: alpine/coastal grass+rock, 1: canyon sandstone
    const snowAlt = (opts && opts.snowAlt) || 34.0;
    const isCap = (opts && opts.isCap) ? 1 : 0;
    mat.customProgramCacheKey = () => `apex_triplanar_v2_fast_${biomeMode}_${isCap}`;
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
           varying vec3 vTriWP;
           varying vec3 vTriWN;`
        )
        .replace(
          "#include <beginnormal_vertex>",
          `#include <beginnormal_vertex>
           vTriWN = normalize(mat3(modelMatrix) * objectNormal);`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           vTriWP = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
           varying vec3 vTriWP;
           varying vec3 vTriWN;
           float triHash(vec2 p) {
             vec2 q = fract(p * vec2(123.34, 456.21));
             q += dot(q, q + 45.32);
             return fract(q.x * q.y);
           }
           float triNoise(vec2 p) {
             vec2 i = floor(p);
             vec2 f = fract(p);
             f = f * f * (3.0 - 2.0 * f);
             return mix(
               mix(triHash(i), triHash(i + vec2(1.0, 0.0)), f.x),
               mix(triHash(i + vec2(0.0, 1.0)), triHash(i + vec2(1.0, 1.0)), f.x),
               f.y
             );
           }
           float triSample(vec3 wp, vec3 w, float sc) {
             return triNoise(wp.zy * sc) * w.x + triNoise(wp.xz * sc) * w.y + triNoise(wp.xy * sc) * w.z;
           }`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
           vec3 triN = normalize(vTriWN);
           vec3 triW = abs(triN);
           triW *= triW;
           triW /= max(0.001, triW.x + triW.y + triW.z);
           // Single triplanar macro octave + cheap 2D micro detail & grain hash (70% less GPU ALU)
           float macroDet = triSample(vTriWP, triW, 0.045);
           float microDet = triNoise(vTriWP.xz * 0.30 + vec2(vTriWP.y * 0.14));
           float rockGrain = triHash(floor(vTriWP.xz * 1.1 + vec2(vTriWP.y * 0.85)));
           float slope = 1.0 - clamp(abs(triN.y), 0.0, 1.0);
           float cliffBlend = smoothstep(0.24, 0.56, slope + (macroDet - 0.5) * 0.14);
           float midScreeBlend = smoothstep(0.10, 0.34, slope) * (1.0 - cliffBlend * 0.6);
           float strata = 0.5 + 0.5 * sin(vTriWP.y * 0.72 + macroDet * 3.8 + microDet * 1.4);
           vec3 cliffCol = ${biomeMode === 1
             ? "mix(vec3(0.46, 0.21, 0.12), vec3(0.66, 0.34, 0.19), strata * 0.75 + rockGrain * 0.25)"
             : "mix(vec3(0.14, 0.16, 0.19), vec3(0.30, 0.32, 0.36), strata * 0.55 + rockGrain * 0.45)"};
           vec3 screeCol = ${biomeMode === 1
             ? "vec3(0.54, 0.33, 0.20)"
             : "vec3(0.26, 0.24, 0.20)"};
           diffuseColor.rgb *= (0.82 + macroDet * 0.28 + microDet * 0.12);
           diffuseColor.rgb = mix(diffuseColor.rgb, screeCol * (0.85 + rockGrain * 0.3), midScreeBlend * 0.58);
           diffuseColor.rgb = mix(diffuseColor.rgb, cliffCol, cliffBlend * 0.88);
           float snowZone = smoothstep(${snowAlt.toFixed(1)}, ${(snowAlt + 18.0).toFixed(1)}, vTriWP.y + (macroDet - 0.5) * 10.0) * smoothstep(0.68, 0.26, slope);
           ${isCap ? "snowZone = max(snowZone, smoothstep(0.66, 0.22, slope) * 0.92);" : ""}
           vec3 highCol = ${biomeMode === 1
             ? "vec3(0.76, 0.47, 0.29)"
             : "vec3(0.84, 0.89, 0.95)"};
           diffuseColor.rgb = mix(diffuseColor.rgb, highCol * (0.90 + microDet * 0.16), snowZone * 0.88);`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
           float rSlope = 1.0 - clamp(abs(triN.y), 0.0, 1.0);
           float rHigh = smoothstep(${snowAlt.toFixed(1)}, ${(snowAlt + 18.0).toFixed(1)}, vTriWP.y) * smoothstep(0.68, 0.26, rSlope);
           ${isCap ? "rHigh = max(rHigh, smoothstep(0.66, 0.22, rSlope) * 0.92);" : ""}
           roughnessFactor = clamp(mix(roughnessFactor, ${biomeMode === 1 ? "0.86" : "0.48"}, rHigh * 0.82) + rSlope * 0.05, 0.38, 0.98);`
        );
    };
  }

  // Shared Photorealistic Botanical Geometries & Full-PBR Materials (ZERO Cones / ZERO Flat Primitives)
  const grassGeo = createCrossedGrassGeometry();
  const grassMat = new THREE.MeshStandardMaterial({
    map: pbr.grassAlpha,
    normalMap: pbr.grassNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    alphaTest: 0.36,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applyWindSway(grassMat, 0.11, 0.05);

  const shrubGeo = createShrubClusterGeometry();
  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0xe6f2e2,
    map: pbr.shrubAlbedo,
    normalMap: pbr.shrubNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: pbr.shrubRoughness,
    alphaTest: 0.38,
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applyWindSway(shrubMat, 0.08, 0.12);

  const trunkGeo = createTaperedTrunkGeometry();
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pbr.barkAlbedo,
    normalMap: pbr.barkNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: pbr.barkRoughness,
    roughness: 0.94,
    metalness: 0.0,
  });

  const pineCanopyGeo = createOrganicConiferCanopyGeometry();
  const pineCanopyMat = new THREE.MeshStandardMaterial({
    color: 0xecf6ea,
    map: pbr.foliageBranchAlbedo,
    normalMap: pbr.foliageBranchNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: pbr.foliageBranchRoughness,
    alphaTest: 0.38,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  applyWindSway(pineCanopyMat, 0.16, 2.2);

  const palmTrunkGeo = createPalmTrunkGeometry();
  const palmCrownGeo = createPalmCrownGeometry();
  const palmCrownMat = new THREE.MeshStandardMaterial({
    color: 0xf4fae8,
    map: pbr.palmFrondAlbedo,
    normalMap: pbr.palmFrondNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: pbr.palmFrondRoughness,
    alphaTest: 0.36,
    roughness: 0.66,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  applyWindSway(palmCrownMat, 0.24, 7.2);

  const saguaroGeo = createSaguaroCactusGeometry();
  const saguaroMat = new THREE.MeshStandardMaterial({
    color: 0xeaf4e2,
    map: pbr.cactusAlbedo,
    normalMap: pbr.cactusNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: pbr.cactusRoughness,
    roughness: 0.78,
    metalness: 0.0,
  });

  const canyonBoulderGeo = createCanyonBoulderGeometry();
  const canyonBoulderMat = new THREE.MeshStandardMaterial({
    color: 0xdfa07a,
    map: pbr.sandstoneAlbedo,
    normalMap: pbr.rockNormal,
    normalScale: new THREE.Vector2(1.10, 1.10),
    roughnessMap: pbr.rockRoughness,
    roughness: 0.92,
    metalness: 0.02,
  });
  const graniteBoulderMat = new THREE.MeshStandardMaterial({
    color: 0x848d9b,
    map: pbr.rockAlbedo,
    normalMap: pbr.rockNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: pbr.rockRoughness,
    roughness: 0.91,
    metalness: 0.04,
  });
  const basaltBoulderMat = new THREE.MeshStandardMaterial({
    color: 0x626b7a,
    map: pbr.basaltAlbedo || pbr.rockAlbedo,
    normalMap: pbr.basaltNormal || pbr.rockNormal,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: pbr.basaltRoughness || pbr.rockRoughness,
    roughness: 0.90,
    metalness: 0.05,
  });

  const catEyeBodyGeo = new THREE.BoxGeometry(0.15, 0.038, 0.19);
  const catEyeLensGeo = new THREE.BoxGeometry(0.11, 0.028, 0.21);
  const catEyeBodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e242c,
    roughness: 0.55,
    metalness: 0.72,
  });

  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.8, 10);
  poleGeo.translate(0, 3.9, 0);
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x525d72,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: pbr.brushedMetalRoughness,
    metalness: 0.82,
    roughness: 0.34,
    envMapIntensity: 1.25,
  });
  const lampHeadGeo = new THREE.BoxGeometry(1.55, 0.18, 0.34);
  const lampGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffd796,
    emissive: 0xffc66d,
    emissiveIntensity: 1.35,
    roughness: 0.2,
    toneMapped: true,
  });

  [
    grassGeo, grassMat,
    shrubGeo, shrubMat,
    trunkGeo, trunkMat,
    pineCanopyGeo, pineCanopyMat,
    palmTrunkGeo, palmCrownGeo, palmCrownMat,
    saguaroGeo, saguaroMat,
    canyonBoulderGeo, canyonBoulderMat, graniteBoulderMat, basaltBoulderMat,
    catEyeBodyGeo, catEyeLensGeo, catEyeBodyMat,
    poleGeo, poleMat, lampHeadGeo, lampGlowMat,
  ].forEach(registerSharedResource);

  function clearWorldGroup() {
    disposeSceneResources(worldGroup, {
      keepResources: sharedEngineResources,
      removeChildren: true,
    });
    worldChunks = [];
    streetLampPositions = [];
    glowMaterials = [];
    racingLineMesh = null;
    roadMat = null;
    oceanMat = null;
    facadeMat = null;
    grassInstanced = null;
    grassMaxCount = 0;
    shrubInstanced = null;
    shrubMaxCount = 0;
    arenaCrownRingMesh = null;
    arenaCrownBeaconMat = null;
    arenaTargetMeshes = [];
    arenaBoostMat = null;
    for (let i = 0; i < icelandLavaMats.length; i++) {
      if (icelandLavaMats[i] && typeof icelandLavaMats[i].dispose === "function") icelandLavaMats[i].dispose();
    }
    icelandLavaMats = [];
    icelandSteamPlumes = [];
    icelandLavaLights = [];
    if (tokyoRainSystem && tokyoRainSystem.points) {
      if (tokyoRainSystem.points.parent) tokyoRainSystem.points.parent.remove(tokyoRainSystem.points);
      if (tokyoRainSystem.geo) tokyoRainSystem.geo.dispose();
      if (tokyoRainSystem.mat) tokyoRainSystem.mat.dispose();
    }
    tokyoRainSystem = null;
    if (nevadaDustSystem && nevadaDustSystem.points) {
      if (nevadaDustSystem.points.parent) nevadaDustSystem.points.parent.remove(nevadaDustSystem.points);
      if (nevadaDustSystem.geo) nevadaDustSystem.geo.dispose();
      if (nevadaDustSystem.mat) nevadaDustSystem.mat.dispose();
    }
    nevadaDustSystem = null;
    raycastSurfaces.length = 0;
  }

  let arenaCrownRingMesh = null;
  let arenaCrownBeaconMat = null;
  let arenaTargetMeshes = [];
  let arenaBoostMat = null;
  let icelandLavaMats = [];
  let icelandSteamPlumes = [];
  let icelandLavaLights = [];
  let tokyoRainSystem = null;
  let nevadaDustSystem = null;
  const raycastSurfaces = [];

  function buildRibbonGeometry(samples, halfW, yOffset, uvStep, isCurbSide, skipSegmentFn = null) {
    const nS = samples.length;
    const positions = [];
    const normals = [];
    const uvs = [];
    const colors = [];
    const indices = [];

    for (let i = 0; i <= nS; i++) {
      const s = samples[i % nS];
      const next = samples[(i + 1) % nS];
      const prev = samples[(i - 1 + nS) % nS];

      const bankSin = Math.sin(s.bankAngle || 0);
      // Smooth banked terrain-following surface normal: cross(bankedRight, tangent3D)
      _v1.set(next.x - prev.x, next.y - prev.y, next.z - prev.z).normalize();
      _v2.set(s.rx, bankSin, s.rz).normalize();
      _v3.crossVectors(_v2, _v1).normalize();
      if (_v3.y < 0) _v3.negate();

      let lOff, rOff, lY, rY;
      if (isCurbSide === -1) {
        lOff = -(halfW + 1.05);
        rOff = -(halfW - 0.12);
        lY = yOffset + 0.08 + bankSin * lOff;
        rY = yOffset + 0.04 + bankSin * rOff;
      } else if (isCurbSide === 1) {
        lOff = halfW - 0.12;
        rOff = halfW + 1.05;
        lY = yOffset + 0.04 + bankSin * lOff;
        rY = yOffset + 0.08 + bankSin * rOff;
      } else {
        lOff = -halfW;
        rOff = halfW;
        lY = yOffset + bankSin * lOff;
        rY = yOffset + bankSin * rOff;
      }

      positions.push(
        s.x + s.rx * lOff, s.y + lY, s.z + s.rz * lOff,
        s.x + s.rx * rOff, s.y + rY, s.z + s.rz * rOff
      );
      normals.push(_v3.x, _v3.y, _v3.z, _v3.x, _v3.y, _v3.z);
      uvs.push(0, i * uvStep, 1, i * uvStep);

      if (isCurbSide !== 0) {
        const isRed = i % 2 === 0;
        const r = isRed ? 0.86 : 0.94;
        const g = isRed ? 0.16 : 0.95;
        const b = isRed ? 0.16 : 0.97;
        colors.push(r, g, b, r, g, b);
      }
    }

    for (let i = 0; i < nS; i++) {
      if (skipSegmentFn && (skipSegmentFn(samples[i % nS], i) || skipSegmentFn(samples[(i + 1) % nS], (i + 1) % nS))) continue;
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute("uv2", new THREE.Float32BufferAttribute(uvs, 2));
    if (colors.length) {
      geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    }
    geo.setIndex(indices);
    return geo;
  }

  function buildOpenRibbonGeometry(samples, halfW, yOffset, uvStep, isCurbSide, skipSegmentFn = null) {
    const nS = samples.length;
    if (nS < 2) return new THREE.BufferGeometry();
    const positions = [];
    const normals = [];
    const uvs = [];
    const colors = [];
    const indices = [];

    for (let i = 0; i < nS; i++) {
      const s = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(nS - 1, i + 1)];
      const bankSin = Math.sin(s.bankAngle || 0);
      _v1.set(next.x - prev.x, next.y - prev.y, next.z - prev.z).normalize();
      _v2.set(s.rx, bankSin, s.rz).normalize();
      _v3.crossVectors(_v2, _v1).normalize();
      if (_v3.y < 0) _v3.negate();

      let lOff, rOff, lY, rY;
      if (isCurbSide === -1) {
        lOff = -(halfW + 0.92);
        rOff = -(halfW - 0.12);
        lY = yOffset + 0.08 + bankSin * lOff;
        rY = yOffset + 0.04 + bankSin * rOff;
      } else if (isCurbSide === 1) {
        lOff = halfW - 0.12;
        rOff = halfW + 0.92;
        lY = yOffset + 0.04 + bankSin * lOff;
        rY = yOffset + 0.08 + bankSin * rOff;
      } else {
        lOff = -halfW;
        rOff = halfW;
        lY = yOffset + bankSin * lOff;
        rY = yOffset + bankSin * rOff;
      }

      positions.push(
        s.x + s.rx * lOff, s.y + lY, s.z + s.rz * lOff,
        s.x + s.rx * rOff, s.y + rY, s.z + s.rz * rOff
      );
      normals.push(_v3.x, _v3.y, _v3.z, _v3.x, _v3.y, _v3.z);
      uvs.push(0, i * uvStep, 1, i * uvStep);

      if (isCurbSide !== 0) {
        const isRed = i % 2 === 0;
        const r = isRed ? 0.86 : 0.94;
        const g = isRed ? 0.16 : 0.95;
        const b = isRed ? 0.16 : 0.97;
        colors.push(r, g, b, r, g, b);
      }
    }

    for (let i = 0; i < nS - 1; i++) {
      if (skipSegmentFn && (skipSegmentFn(samples[i], i) || skipSegmentFn(samples[i + 1], i + 1))) continue;
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute("uv2", new THREE.Float32BufferAttribute(uvs, 2));
    if (colors.length) {
      geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    }
    geo.setIndex(indices);
    return geo;
  }

  function buildGuardrailGeometry(samples, railOffset, side, profile, uvStep, closed = true, skipSegmentFn = null) {
    const nS = samples.length;
    const segCount = closed ? nS : Math.max(0, nS - 1);
    const vertCountPerFace = closed ? (nS + 1) : nS;
    const nP = profile.length;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    // Precompute outward face normals for each segment in the closed 2D (dOut, y) profile
    const faceNormals = [];
    let perimeter = 0;
    const vCoords = [0];
    let profCenterD = 0;
    let profCenterY = 0;
    let profMinY = Infinity;
    for (let k = 0; k < nP; k++) {
      const p0 = profile[k];
      const p1 = profile[(k + 1) % nP];
      profCenterD += p0[0];
      profCenterY += p0[1];
      if (p0[1] < profMinY) profMinY = p0[1];
      const dd = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segL = Math.hypot(dd, dy) || 1;
      faceNormals.push([-dy / segL, dd / segL]);
      perimeter += segL;
      vCoords.push(perimeter);
    }
    profCenterD /= nP || 1;
    profCenterY /= nP || 1;

    const segKept = new Array(segCount);
    for (let i = 0; i < segCount; i++) {
      const sA = samples[i % nS];
      const sB = samples[(i + 1) % nS];
      segKept[i] = !(skipSegmentFn && (skipSegmentFn(sA, i) || skipSegmentFn(sB, (i + 1) % nS)));
    }

    let vertBase = 0;
    for (let k = 0; k < nP; k++) {
      const p0 = profile[k];
      const p1 = profile[(k + 1) % nP];
      const [nOut, nY] = faceNormals[k];
      const v0 = vCoords[k] / (perimeter || 1);
      const v1 = vCoords[k + 1] / (perimeter || 1);

      for (let i = 0; i < vertCountPerFace; i++) {
        const s = samples[i % nS];
        const bankSin = Math.sin(s.bankAngle || 0);
        const lat0 = (railOffset + p0[0]) * side;
        const lat1 = (railOffset + p1[0]) * side;
        const wx0 = s.x + s.rx * lat0;
        const wy0 = s.y + bankSin * lat0 + p0[1];
        const wz0 = s.z + s.rz * lat0;
        const wx1 = s.x + s.rx * lat1;
        const wy1 = s.y + bankSin * lat1 + p1[1];
        const wz1 = s.z + s.rz * lat1;

        const wnx = s.rx * side * nOut;
        const wny = nY;
        const wnz = s.rz * side * nOut;

        positions.push(wx0, wy0, wz0, wx1, wy1, wz1);
        normals.push(wnx, wny, wnz, wnx, wny, wnz);
        uvs.push(i * uvStep, v0, i * uvStep, v1);
      }

      for (let i = 0; i < segCount; i++) {
        if (!segKept[i]) continue;
        const a = vertBase + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (side > 0) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
      vertBase += vertCountPerFace * 2;
    }

    // Add smooth tapered, flared crash-cushion end-caps at every open rail boundary
    if (nP >= 3 && segCount > 1) {
      const hasAnySkip = segKept.some((kept) => !kept) || !closed;
      if (hasAnySkip) {
        const appendTaperCap = (edgeSample, dir) => {
          const bankSin = Math.sin(edgeSample.bankAngle || 0);
          const capLen = 1.15;
          const flareOut = 0.42;
          const ty = edgeSample.ty || 0;
          const baseV = positions.length / 3;
          const ringSteps = [
            { t: 0.0, scale: 1.0, yDrop: 0.0 },
            { t: 0.55, scale: 0.58, yDrop: profCenterY > 0.35 ? 0.10 : 0.0 },
            { t: 1.0, scale: 0.16, yDrop: profCenterY > 0.35 ? 0.22 : 0.0 },
          ];
          // Emit 3 cross-section rings of nP vertices
          for (let ri = 0; ri < ringSteps.length; ri++) {
            const st = ringSteps[ri];
            const distAlong = dir * st.t * capLen;
            const flareD = st.t * flareOut;
            const cx = edgeSample.x + edgeSample.tx * distAlong;
            const cy = edgeSample.y + ty * distAlong;
            const cz = edgeSample.z + edgeSample.tz * distAlong;
            for (let k = 0; k < nP; k++) {
              const p = profile[k];
              const dLocal = profCenterD + (p[0] - profCenterD) * st.scale + flareD;
              const yLocal = Math.max(profMinY, (profCenterY - st.yDrop) + (p[1] - profCenterY) * st.scale);
              const lat = (railOffset + dLocal) * side;
              const wx = cx + edgeSample.rx * lat;
              const wy = cy + bankSin * lat + yLocal;
              const wz = cz + edgeSample.rz * lat;
              const [nOut, nY] = faceNormals[k];
              const nx = edgeSample.rx * side * nOut;
              const nz = edgeSample.rz * side * nOut;
              positions.push(wx, wy, wz);
              normals.push(nx, nY, nz);
              uvs.push(st.t * 0.5, vCoords[k] / (perimeter || 1));
            }
          }
          // Tip closure center vertex
          const tipLat = (railOffset + profCenterD + flareOut) * side;
          const tipCx = edgeSample.x + edgeSample.tx * (dir * (capLen + 0.12));
          const tipCy = edgeSample.y + ty * (dir * (capLen + 0.12));
          const tipCz = edgeSample.z + edgeSample.tz * (dir * (capLen + 0.12));
          const tipIdx = positions.length / 3;
          positions.push(
            tipCx + edgeSample.rx * tipLat,
            tipCy + bankSin * tipLat + Math.max(profMinY, profCenterY - (profCenterY > 0.35 ? 0.22 : 0.0)),
            tipCz + edgeSample.rz * tipLat
          );
          normals.push(edgeSample.tx * dir, ty * dir, edgeSample.tz * dir);
          uvs.push(0.5, 0.5);

          // Connect rings 0->1 and 1->2
          for (let ri = 0; ri < ringSteps.length - 1; ri++) {
            const rA = baseV + ri * nP;
            const rB = baseV + (ri + 1) * nP;
            for (let k = 0; k < nP; k++) {
              const kNext = (k + 1) % nP;
              const a = dir > 0 ? (rA + k) : (rB + k);
              const b = dir > 0 ? (rA + kNext) : (rB + kNext);
              const c = dir > 0 ? (rB + k) : (rA + k);
              const d = dir > 0 ? (rB + kNext) : (rA + kNext);
              if (side > 0) {
                indices.push(a, b, c, b, d, c);
              } else {
                indices.push(a, c, b, b, c, d);
              }
            }
          }
          // Seal final ring to tip vertex
          const lastRing = baseV + (ringSteps.length - 1) * nP;
          for (let k = 0; k < nP; k++) {
            const kNext = (k + 1) % nP;
            const pA = lastRing + k;
            const pB = lastRing + kNext;
            if (dir > 0) {
              if (side > 0) indices.push(pA, pB, tipIdx);
              else indices.push(pA, tipIdx, pB);
            } else {
              if (side > 0) indices.push(tipIdx, pB, pA);
              else indices.push(tipIdx, pA, pB);
            }
          }
        };

        for (let i = 0; i < segCount; i++) {
          if (!segKept[i]) continue;
          const hasPrev = i > 0 ? segKept[i - 1] : (closed ? segKept[segCount - 1] : false);
          const hasNext = i < segCount - 1 ? segKept[i + 1] : (closed ? segKept[0] : false);
          if (!hasPrev) {
            appendTaperCap(samples[i % nS], -1);
          }
          if (!hasNext) {
            appendTaperCap(samples[(i + 1) % nS], 1);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  // Session 11 — Swept 3D Arched Tunnel Shell (Rock / Ice / Concrete) + Sealed End-Cap Portals
  function buildTunnelShellGeometry(samples, halfSpan, archHeight, wallThickness, materialType) {
    const nS = samples.length;
    if (nS < 2) return new THREE.BufferGeometry();
    const archSegs = 12;
    const ringCols = archSegs + 1;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    const evalArchPt = (s, i, k, isOuter) => {
      const radOffset = isOuter ? wallThickness : 0;
      const theta = (k / archSegs) * Math.PI; // 0 (right) -> PI (left)
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      let crag = 0;
      if (materialType === "rock") {
        crag = (Math.sin(i * 1.7 + k * 2.3) * 0.42 + Math.cos(i * 0.9 - k * 1.4) * 0.28) * (isOuter ? 1.8 : 0.65);
      } else if (materialType === "ice") {
        crag = Math.sin(i * 1.2 + k * 1.9) * (isOuter ? 0.95 : 0.32);
      }
      const lat = cosT * (halfSpan + radOffset + crag);
      // Extend tunnel foot down to -1.65m so walls never float above banked curves or shoulders
      const elev = (sinT <= 0.001 ? -1.65 : -0.35) + sinT * (archHeight + radOffset + crag * 0.6);
      return {
        x: s.x + s.rx * lat,
        y: s.y + elev,
        z: s.z + s.rz * lat,
        cosT,
        sinT,
      };
    };

    const buildSurface = (isOuter) => {
      const baseVert = positions.length / 3;
      for (let i = 0; i < nS; i++) {
        const s = samples[i];
        const vCoord = i * 0.55;
        for (let k = 0; k <= archSegs; k++) {
          const p = evalArchPt(s, i, k, isOuter);
          const nSign = isOuter ? 1 : -1;
          positions.push(p.x, p.y, p.z);
          normals.push(s.rx * p.cosT * nSign, p.sinT * nSign, s.rz * p.cosT * nSign);
          uvs.push(k / archSegs, vCoord);
        }
      }
      for (let i = 0; i < nS - 1; i++) {
        for (let k = 0; k < archSegs; k++) {
          const a = baseVert + i * ringCols + k;
          const b = a + 1;
          const c = a + ringCols;
          const d = c + 1;
          if (isOuter) {
            indices.push(a, c, b, b, c, d);
          } else {
            indices.push(a, b, c, b, d, c);
          }
        }
      }
    };

    const buildEndCap = (sampleIdx, normalSign) => {
      const s = samples[sampleIdx];
      const baseVert = positions.length / 3;
      const nx = s.tx * normalSign;
      const nz = s.tz * normalSign;
      for (let k = 0; k <= archSegs; k++) {
        const pIn = evalArchPt(s, sampleIdx, k, false);
        const pOut = evalArchPt(s, sampleIdx, k, true);
        positions.push(pIn.x, pIn.y, pIn.z, pOut.x, pOut.y, pOut.z);
        normals.push(nx, 0, nz, nx, 0, nz);
        uvs.push(k / archSegs, 0, k / archSegs, 1);
      }
      for (let k = 0; k < archSegs; k++) {
        const a = baseVert + k * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (normalSign > 0) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    };

    buildSurface(false);
    buildSurface(true);
    // Seal entry & exit arch cross-sections so hollow double-wall gaps never appear at tunnel portals
    buildEndCap(0, -1);
    buildEndCap(nS - 1, 1);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  function buildTrackTunnels(track) {
    const tunnels = track.tunnels || [];
    if (!tunnels.length) return;
    const isIceland = track.key === "iceland";
    const isNeonCanyon = track.key === "neon_canyon";
    const isNevada = track.key === "nevada";

    for (let ti = 0; ti < tunnels.length; ti++) {
      const tn = tunnels[ti];
      const tSamples = tn.samples || [];
      if (tSamples.length < 3) continue;

      const matType = tn.material || "concrete";
      const halfSpan = (tn.railOffset || (track.ROAD_HALF_WIDTH + 2.15)) + 0.65;
      const archH = tn.archHeight || 7.6;
      const wallThick = matType === "rock" ? 2.4 : matType === "ice" ? 1.8 : 1.15;

      let shellMat;
      if (matType === "ice") {
        shellMat = new THREE.MeshStandardMaterial({
          color: isIceland ? 0x99e2ff : 0x7cb3d8,
          emissive: isIceland ? 0x0e4f78 : 0x0c3452,
          emissiveIntensity: isIceland ? 0.36 : 0.32,
          map: pbr.glacialIceAlbedo || null,
          normalMap: pbr.glacialIceNormal || null,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: pbr.glacialIceRoughness || null,
          roughness: isIceland ? 0.22 : 0.28,
          metalness: 0.12,
          envMapIntensity: 0.65,
          transparent: isIceland,
          opacity: isIceland ? 0.92 : 1.0,
          side: THREE.DoubleSide,
        });
      } else if (matType === "subway") {
        // Session 14 — Downtown Neon Subway Tunnel (Tiled Concrete Arches PBR)
        shellMat = new THREE.MeshStandardMaterial({
          color: 0xb8c8dc,
          emissive: 0x081326,
          emissiveIntensity: 0.22,
          map: pbr.subwayTileAlbedo || pbr.metalDeckAlbedo,
          normalMap: pbr.subwayTileNormal || pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.95, 0.95),
          roughnessMap: pbr.subwayTileRoughness || pbr.metalDeckRoughness,
          roughness: 0.46,
          metalness: 0.14,
          envMapIntensity: 0.55,
          side: THREE.DoubleSide,
        });
      } else if (matType === "acoustic") {
        // Session 15 — Lower Yamate Underground Tunnel & Shuto Covered Deck (Curved Concrete Acoustic Panels PBR)
        shellMat = new THREE.MeshStandardMaterial({
          color: 0xc2d0e2,
          emissive: 0x09162b,
          emissiveIntensity: 0.24,
          map: pbr.tokyoAcousticAlbedo || pbr.subwayTileAlbedo || pbr.metalDeckAlbedo,
          normalMap: pbr.tokyoAcousticNormal || pbr.subwayTileNormal || pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.95, 0.95),
          roughnessMap: pbr.tokyoAcousticRoughness || pbr.subwayTileRoughness || pbr.metalDeckRoughness,
          roughness: 0.52,
          metalness: 0.12,
          envMapIntensity: 0.55,
          side: THREE.DoubleSide,
        });
      } else if (matType === "intake-gallery") {
        // Session 16 — Hydro-Dam Concrete Intake Gallery (Brushed Architectural Concrete PBR)
        shellMat = new THREE.MeshStandardMaterial({
          color: 0xb8b0a2,
          emissive: 0x101826,
          emissiveIntensity: 0.22,
          map: pbr.nevadaConcreteAlbedo || pbr.metalDeckAlbedo,
          normalMap: pbr.nevadaConcreteNormal || pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.95, 0.95),
          roughnessMap: pbr.nevadaConcreteRoughness || pbr.metalDeckRoughness,
          roughness: 0.74,
          metalness: 0.08,
          envMapIntensity: 0.48,
          side: THREE.DoubleSide,
        });
      } else if (matType === "rock") {
        const isRedRock = isNeonCanyon || isNevada;
        shellMat = new THREE.MeshStandardMaterial({
          color: isNevada ? 0x9c5538 : isNeonCanyon ? 0x9e5436 : isIceland ? 0x3b4250 : 0x262b33,
          emissive: isRedRock ? 0x1a0b05 : 0x0a0d14,
          emissiveIntensity: 0.20,
          map: isNevada ? (pbr.nevadaCanyonRockAlbedo || pbr.sandstoneAlbedo || null) : isNeonCanyon ? (pbr.sandstoneAlbedo || null) : (pbr.basaltAlbedo || null),
          normalMap: isNevada ? (pbr.nevadaCanyonRockNormal || pbr.rockNormal || null) : isNeonCanyon ? (pbr.rockNormal || null) : (pbr.basaltNormal || null),
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughnessMap: isNevada ? (pbr.nevadaCanyonRockRoughness || pbr.rockRoughness || null) : isNeonCanyon ? (pbr.rockRoughness || null) : (pbr.basaltRoughness || null),
          roughness: 0.90,
          metalness: 0.05,
          envMapIntensity: 0.45,
          flatShading: !isIceland && !isNeonCanyon && !isNevada,
          side: THREE.DoubleSide,
        });
      } else {
        shellMat = new THREE.MeshStandardMaterial({
          color: 0x263042,
          emissive: 0x090f1d,
          emissiveIntensity: 0.18,
          map: pbr.metalDeckAlbedo,
          roughness: 0.76,
          metalness: 0.18,
          envMapIntensity: 0.45,
          side: THREE.DoubleSide,
        });
      }

      const shellGeo = buildTunnelShellGeometry(tSamples, halfSpan, archH, wallThick, matType);
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      shellMesh.receiveShadow = true;
      shellMesh.userData.disposeGeo = true;
      shellMesh.userData.disposeMat = true;
      worldGroup.add(shellMesh);

      // Continuous glowing overhead ceiling strip lights inside the tunnel (crisp 1.25 emissive, toneMapped: true)
      const lightColorHex = new THREE.Color(tn.lightColor || "#00f0ff");
      const stripMat = new THREE.MeshStandardMaterial({
        color: 0x0b1324,
        emissive: lightColorHex,
        emissiveIntensity: 1.25,
        roughness: 0.35,
        toneMapped: true,
      });
      glowMaterials.push(stripMat);

      const lightPositions = [];
      const lightNormals = [];
      const lightUvs = [];
      const lightIndices = [];
      const stripHalfW = 0.20;
      const stripYOff = archH - 0.55;
      for (let i = 0; i < tSamples.length; i++) {
        const s = tSamples[i];
        lightPositions.push(
          s.x - s.rx * stripHalfW, s.y + stripYOff, s.z - s.rz * stripHalfW,
          s.x + s.rx * stripHalfW, s.y + stripYOff, s.z + s.rz * stripHalfW
        );
        lightNormals.push(0, -1, 0, 0, -1, 0);
        lightUvs.push(0, i * 0.4, 1, i * 0.4);
      }
      for (let i = 0; i < tSamples.length - 1; i++) {
        const a = i * 2;
        lightIndices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const stripGeo = new THREE.BufferGeometry();
      stripGeo.setAttribute("position", new THREE.Float32BufferAttribute(lightPositions, 3));
      stripGeo.setAttribute("normal", new THREE.Float32BufferAttribute(lightNormals, 3));
      stripGeo.setAttribute("uv", new THREE.Float32BufferAttribute(lightUvs, 2));
      stripGeo.setIndex(lightIndices);
      const stripMesh = new THREE.Mesh(stripGeo, stripMat);
      stripMesh.userData.disposeGeo = true;
      stripMesh.userData.disposeMat = true;
      worldGroup.add(stripMesh);

      // Session 13, 14 & 16 — Basalt / Red-Rock Canyon / Nevada Spillway Bore Tunnel Industrial Amber Cage Lamps, Steel Support Ribs & Reflective Studs
      if ((isIceland || isNeonCanyon || isNevada) && matType === "rock") {
        const housingMatrices = [];
        const lampMatrices = [];
        const studMatrices = [];
        const ribMatrices = [];
        const studOff = Math.max(4.5, halfSpan - 1.55);
        for (let i = 1; i < tSamples.length - 1; i++) {
          const s = tSamples[i];
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);
          // Batched steel arch support ribs for Nevada Spillway Bedrock Bore Tunnel
          if (isNevada && i % 3 === 0) {
            const ribSegs = 7;
            for (let rs = 0; rs < ribSegs; rs++) {
              const a0 = (rs / ribSegs) * Math.PI;
              const a1 = ((rs + 1) / ribSegs) * Math.PI;
              const am = 0.5 * (a0 + a1);
              const rLat = Math.cos(am) * (halfSpan - 0.35);
              const rY = s.y + Math.sin(am) * (archH - 0.25);
              const segLen = Math.hypot(
                (Math.cos(a1) - Math.cos(a0)) * (halfSpan - 0.35),
                (Math.sin(a1) - Math.sin(a0)) * (archH - 0.25)
              );
              const dxA = (Math.cos(a1) - Math.cos(a0)) * (halfSpan - 0.35);
              const dyA = (Math.sin(a1) - Math.sin(a0)) * (archH - 0.25);
              const tilt = Math.atan2(dyA, dxA);
              _e1.set(0, yaw, tilt, "YXZ");
              _q2.setFromEuler(_e1);
              _v1.set(s.x + s.rx * rLat, rY, s.z + s.rz * rLat);
              _v2.set(segLen + 0.12, 0.34, 0.42);
              _m1.compose(_v1, _q2, _v2);
              ribMatrices.push(_m1.clone());
            }
          }
          for (const side of [-1, 1]) {
            if (i % 2 === 0) {
              const wallX = s.x + s.rx * ((halfSpan - 0.48) * side);
              const wallZ = s.z + s.rz * ((halfSpan - 0.48) * side);
              const lampY = s.y + archH * 0.56;
              _v1.set(wallX, lampY, wallZ);
              _v2.set(1, 1, 1);
              _m1.compose(_v1, _q1, _v2);
              housingMatrices.push(_m1.clone());

              _v1.set(
                s.x + s.rx * ((halfSpan - 0.62) * side),
                lampY - 0.06,
                s.z + s.rz * ((halfSpan - 0.62) * side)
              );
              _m1.compose(_v1, _q1, _v2);
              lampMatrices.push(_m1.clone());
            }
            _v1.set(s.x + s.rx * (studOff * side), s.y + 0.04, s.z + s.rz * (studOff * side));
            _v2.set(1, 1, 1);
            _m1.compose(_v1, _q1, _v2);
            studMatrices.push(_m1.clone());
          }
        }
        if (ribMatrices.length > 0) {
          const ribGeo = new THREE.BoxGeometry(1, 1, 1);
          const ribMat = new THREE.MeshStandardMaterial({
            color: 0x3f4754,
            map: pbr.metalDeckAlbedo,
            roughness: 0.56,
            metalness: 0.76,
            envMapIntensity: 0.55,
          });
          const ribMesh = new THREE.InstancedMesh(ribGeo, ribMat, ribMatrices.length);
          for (let k = 0; k < ribMatrices.length; k++) ribMesh.setMatrixAt(k, ribMatrices[k]);
          ribMesh.instanceMatrix.needsUpdate = true;
          ribMesh.computeBoundingSphere();
          ribMesh.userData.disposeGeo = true;
          ribMesh.userData.disposeMat = true;
          worldGroup.add(ribMesh);
        }
        if (housingMatrices.length > 0) {
          const hGeo = new THREE.BoxGeometry(0.32, 0.36, 1.55);
          const hMat = new THREE.MeshStandardMaterial({ color: 0x1e2532, roughness: 0.52, metalness: 0.72 });
          const hMesh = new THREE.InstancedMesh(hGeo, hMat, housingMatrices.length);
          for (let k = 0; k < housingMatrices.length; k++) hMesh.setMatrixAt(k, housingMatrices[k]);
          hMesh.instanceMatrix.needsUpdate = true;
          hMesh.computeBoundingSphere();
          hMesh.userData.disposeGeo = true;
          hMesh.userData.disposeMat = true;
          worldGroup.add(hMesh);
        }
        if (lampMatrices.length > 0) {
          const lGeo = new THREE.BoxGeometry(0.16, 0.22, 1.32);
          const sodiumMat = new THREE.MeshStandardMaterial({
            color: 0xfde68a,
            emissive: 0xf59e0b,
            emissiveIntensity: 1.48,
            roughness: 0.18,
            toneMapped: true,
          });
          glowMaterials.push(sodiumMat);
          const lMesh = new THREE.InstancedMesh(lGeo, sodiumMat, lampMatrices.length);
          for (let k = 0; k < lampMatrices.length; k++) lMesh.setMatrixAt(k, lampMatrices[k]);
          lMesh.instanceMatrix.needsUpdate = true;
          lMesh.computeBoundingSphere();
          lMesh.userData.disposeGeo = true;
          lMesh.userData.disposeMat = true;
          worldGroup.add(lMesh);
        }
        if (studMatrices.length > 0) {
          const stGeo = new THREE.BoxGeometry(0.18, 0.06, 0.34);
          const stMat = new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: 0xf59e0b,
            emissiveIntensity: 1.40,
            roughness: 0.20,
            toneMapped: true,
          });
          glowMaterials.push(stMat);
          const stMesh = new THREE.InstancedMesh(stGeo, stMat, studMatrices.length);
          for (let k = 0; k < studMatrices.length; k++) stMesh.setMatrixAt(k, studMatrices[k]);
          stMesh.instanceMatrix.needsUpdate = true;
          stMesh.computeBoundingSphere();
          stMesh.userData.disposeGeo = true;
          stMesh.userData.disposeMat = true;
          worldGroup.add(stMesh);
        }
      }

      // Session 13 — Glacier Ice Cavern Crystalline Icicles & Glowing Cyan Frost Veins (InstancedMesh)
      if (isIceland && matType === "ice") {
        const icicleMatrices = [];
        const veinMatrices = [];
        const _flipQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
        for (let i = 1; i < tSamples.length - 1; i++) {
          const s = tSamples[i];
          const yaw = Math.atan2(s.tx, s.tz);
          // Hanging crystalline icicles along the upper glacial vault (clear of car headroom)
          const icicleAngles = [0.22, 0.35, 0.65, 0.78];
          for (let ai = 0; ai < icicleAngles.length; ai++) {
            const ang = icicleAngles[ai] * Math.PI;
            const lat = Math.cos(ang) * (halfSpan - 0.55);
            const hTop = Math.sin(ang) * (archH - 0.35);
            if (hTop < 4.8) continue;
            const hRand = Math.sin(i * 19.3 + ai * 7.7) * 0.5 + 0.5;
            const icLen = 0.85 + hRand * 1.35;
            const icRad = 0.14 + hRand * 0.14;
            _v1.set(s.x + s.rx * lat, s.y + hTop - icLen * 0.45, s.z + s.rz * lat);
            _q1.setFromAxisAngle(_up, yaw + ai * 0.9).multiply(_flipQ);
            _v2.set(icRad, icLen, icRad);
            _m1.compose(_v1, _q1, _v2);
            icicleMatrices.push(_m1.clone());
          }
          // Luminous frost vein ribs along both inner cavern walls
          if (i % 2 === 0) {
            for (const side of [-1, 1]) {
              const vLat = (halfSpan - 0.32) * side;
              _v1.set(s.x + s.rx * vLat, s.y + archH * 0.42, s.z + s.rz * vLat);
              _q1.setFromAxisAngle(_up, yaw);
              _v2.set(1, 1, 1);
              _m1.compose(_v1, _q1, _v2);
              veinMatrices.push(_m1.clone());
            }
          }
        }
        if (icicleMatrices.length > 0) {
          const icGeo = new THREE.ConeGeometry(1.0, 1.0, 5);
          const icMat = new THREE.MeshStandardMaterial({
            color: 0xcffafe,
            emissive: 0x22d3ee,
            emissiveIntensity: 0.52,
            roughness: 0.16,
            metalness: 0.12,
            transparent: true,
            opacity: 0.84,
            toneMapped: true,
          });
          const icMesh = new THREE.InstancedMesh(icGeo, icMat, icicleMatrices.length);
          for (let k = 0; k < icicleMatrices.length; k++) icMesh.setMatrixAt(k, icicleMatrices[k]);
          icMesh.instanceMatrix.needsUpdate = true;
          icMesh.computeBoundingSphere();
          icMesh.userData.disposeGeo = true;
          icMesh.userData.disposeMat = true;
          worldGroup.add(icMesh);
        }
        if (veinMatrices.length > 0) {
          const vGeo = new THREE.BoxGeometry(0.14, archH * 0.62, 0.24);
          const vMat = new THREE.MeshStandardMaterial({
            color: 0xbae6fd,
            emissive: 0x38bdf8,
            emissiveIntensity: 1.38,
            roughness: 0.18,
            toneMapped: true,
          });
          glowMaterials.push(vMat);
          const vMesh = new THREE.InstancedMesh(vGeo, vMat, veinMatrices.length);
          for (let k = 0; k < veinMatrices.length; k++) vMesh.setMatrixAt(k, veinMatrices[k]);
          vMesh.instanceMatrix.needsUpdate = true;
          vMesh.computeBoundingSphere();
          vMesh.userData.disposeGeo = true;
          vMesh.userData.disposeMat = true;
          worldGroup.add(vMesh);
        }
      }

      // Session 14 — Downtown Neon Subway Tunnel (Instanced Support Columns, Cyan/Magenta Transit Light Strips & Reflective Road Studs)
      if (matType === "subway") {
        const colMatrices = [];
        const cyanStripMatrices = [];
        const magStripMatrices = [];
        const studMatrices = [];
        const studOff = Math.max(4.4, halfSpan - 1.45);
        for (let i = 1; i < tSamples.length - 1; i++) {
          const s = tSamples[i];
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);
          for (const side of [-1, 1]) {
            if (i % 2 === 0) {
              // Ribbed concrete subway support columns hugging inner tunnel walls
              const colLat = (halfSpan - 0.52) * side;
              _v1.set(s.x + s.rx * colLat, s.y + archH * 0.40, s.z + s.rz * colLat);
              _v2.set(0.62, archH * 0.80, 0.72);
              _m1.compose(_v1, _q1, _v2);
              colMatrices.push(_m1.clone());

              // Glowing cyan (left) & magenta (right) horizontal metro transit light strips (controlled 1.42 emissive)
              const stripLat = (halfSpan - 0.86) * side;
              _v1.set(s.x + s.rx * stripLat, s.y + archH * 0.56, s.z + s.rz * stripLat);
              _v2.set(0.14, 0.22, 6.2);
              _m1.compose(_v1, _q1, _v2);
              if (side < 0) cyanStripMatrices.push(_m1.clone());
              else magStripMatrices.push(_m1.clone());
            }
            // Reflective subway road studs lining both lane margins
            _v1.set(s.x + s.rx * (studOff * side), s.y + 0.04, s.z + s.rz * (studOff * side));
            _v2.set(1, 1, 1);
            _m1.compose(_v1, _q1, _v2);
            studMatrices.push(_m1.clone());
          }
        }
        if (colMatrices.length > 0) {
          const colGeo = new THREE.BoxGeometry(1, 1, 1);
          const colMat = new THREE.MeshStandardMaterial({
            color: 0x334155,
            map: pbr.metalDeckAlbedo,
            roughness: 0.62,
            metalness: 0.28,
            envMapIntensity: 0.55,
          });
          const colMesh = new THREE.InstancedMesh(colGeo, colMat, colMatrices.length);
          for (let k = 0; k < colMatrices.length; k++) colMesh.setMatrixAt(k, colMatrices[k]);
          colMesh.instanceMatrix.needsUpdate = true;
          colMesh.computeBoundingSphere();
          colMesh.userData.disposeGeo = true;
          colMesh.userData.disposeMat = true;
          worldGroup.add(colMesh);
        }
        if (cyanStripMatrices.length > 0) {
          const sGeo = new THREE.BoxGeometry(1, 1, 1);
          const sMat = new THREE.MeshStandardMaterial({
            color: 0x00f0ff,
            emissive: 0x00f0ff,
            emissiveIntensity: 1.42,
            roughness: 0.20,
            toneMapped: true,
          });
          glowMaterials.push(sMat);
          const sMesh = new THREE.InstancedMesh(sGeo, sMat, cyanStripMatrices.length);
          for (let k = 0; k < cyanStripMatrices.length; k++) sMesh.setMatrixAt(k, cyanStripMatrices[k]);
          sMesh.instanceMatrix.needsUpdate = true;
          sMesh.computeBoundingSphere();
          sMesh.userData.disposeGeo = true;
          sMesh.userData.disposeMat = true;
          worldGroup.add(sMesh);
        }
        if (magStripMatrices.length > 0) {
          const mGeo = new THREE.BoxGeometry(1, 1, 1);
          const mMat = new THREE.MeshStandardMaterial({
            color: 0xff0055,
            emissive: 0xff0055,
            emissiveIntensity: 1.42,
            roughness: 0.20,
            toneMapped: true,
          });
          glowMaterials.push(mMat);
          const mMesh = new THREE.InstancedMesh(mGeo, mMat, magStripMatrices.length);
          for (let k = 0; k < magStripMatrices.length; k++) mMesh.setMatrixAt(k, magStripMatrices[k]);
          mMesh.instanceMatrix.needsUpdate = true;
          mMesh.computeBoundingSphere();
          mMesh.userData.disposeGeo = true;
          mMesh.userData.disposeMat = true;
          worldGroup.add(mMesh);
        }
        if (studMatrices.length > 0) {
          const stGeo = new THREE.BoxGeometry(0.18, 0.06, 0.36);
          const stMat = new THREE.MeshStandardMaterial({
            color: 0xe0f2fe,
            emissive: 0x00f0ff,
            emissiveIntensity: 1.38,
            roughness: 0.18,
            toneMapped: true,
          });
          glowMaterials.push(stMat);
          const stMesh = new THREE.InstancedMesh(stGeo, stMat, studMatrices.length);
          for (let k = 0; k < studMatrices.length; k++) stMesh.setMatrixAt(k, studMatrices[k]);
          stMesh.instanceMatrix.needsUpdate = true;
          stMesh.computeBoundingSphere();
          stMesh.userData.disposeGeo = true;
          stMesh.userData.disposeMat = true;
          worldGroup.add(stMesh);
        }
      }

      // Session 15 — Lower Yamate Underground Tunnel & Shuto Covered Deck (Curved Concrete Acoustic Ribs, Blue/White Emergency Exit Markers, Ceiling Jet-Fan Pods & Reflective Road Studs)
      if (matType === "acoustic") {
        const ribMatrices = [];
        const exitBlueMatrices = [];
        const exitWhiteMatrices = [];
        const fanPodMatrices = [];
        const studMatrices = [];
        const studOff = Math.max(4.4, halfSpan - 1.45);
        const _fanRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.5);

        for (let i = 1; i < tSamples.length - 1; i++) {
          const s = tSamples[i];
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);

          for (const side of [-1, 1]) {
            // Curved acoustic wall structural ribs
            if (i % 2 === 0) {
              const rLat = (halfSpan - 0.44) * side;
              _v1.set(s.x + s.rx * rLat, s.y + archH * 0.42, s.z + s.rz * rLat);
              _v2.set(0.48, archH * 0.78, 0.58);
              _m1.compose(_v1, _q1, _v2);
              ribMatrices.push(_m1.clone());
            }
            // Glowing blue/white Japanese tunnel emergency exit markers spaced cleanly along inner walls
            if (i % 4 === 2) {
              const eLat = (halfSpan - 0.82) * side;
              _v1.set(s.x + s.rx * eLat, s.y + 2.55, s.z + s.rz * eLat);
              _v2.set(0.14, 0.92, 1.85);
              _m1.compose(_v1, _q1, _v2);
              exitBlueMatrices.push(_m1.clone());

              _v1.set(s.x + s.rx * (eLat - side * 0.05), s.y + 2.55, s.z + s.rz * (eLat - side * 0.05));
              _v2.set(0.08, 0.52, 1.15);
              _m1.compose(_v1, _q1, _v2);
              exitWhiteMatrices.push(_m1.clone());
            }
            // Reflective expressway tunnel road studs along both lane edges
            _v1.set(s.x + s.rx * (studOff * side), s.y + 0.04, s.z + s.rz * (studOff * side));
            _v2.set(1, 1, 1);
            _m1.compose(_v1, _q1, _v2);
            studMatrices.push(_m1.clone());
          }

          // Twin overhead Yamate jet-fan ventilation ceiling pods mounted beneath the arch crown
          if (i % 5 === 2) {
            _q2.copy(_q1).multiply(_fanRot);
            for (const fSide of [-1, 1]) {
              const fLat = 2.65 * fSide;
              _v1.set(s.x + s.rx * fLat, s.y + archH - 1.38, s.z + s.rz * fLat);
              _v2.set(0.68, 3.2, 0.68);
              _m1.compose(_v1, _q2, _v2);
              fanPodMatrices.push(_m1.clone());
            }
          }
        }

        if (ribMatrices.length > 0) {
          const rGeo = new THREE.BoxGeometry(1, 1, 1);
          const rMat = new THREE.MeshStandardMaterial({
            color: 0x3b485c,
            map: pbr.tokyoAcousticAlbedo || pbr.metalDeckAlbedo,
            roughness: 0.64,
            metalness: 0.22,
            envMapIntensity: 0.52,
          });
          const rMesh = new THREE.InstancedMesh(rGeo, rMat, ribMatrices.length);
          for (let k = 0; k < ribMatrices.length; k++) rMesh.setMatrixAt(k, ribMatrices[k]);
          rMesh.instanceMatrix.needsUpdate = true;
          rMesh.computeBoundingSphere();
          rMesh.userData.disposeGeo = true;
          rMesh.userData.disposeMat = true;
          worldGroup.add(rMesh);
        }
        if (exitBlueMatrices.length > 0) {
          const ebGeo = new THREE.BoxGeometry(1, 1, 1);
          const ebMat = new THREE.MeshStandardMaterial({
            color: 0x0ea5e9,
            emissive: 0x38bdf8,
            emissiveIntensity: 1.48,
            roughness: 0.22,
            toneMapped: true,
          });
          glowMaterials.push(ebMat);
          const ebMesh = new THREE.InstancedMesh(ebGeo, ebMat, exitBlueMatrices.length);
          for (let k = 0; k < exitBlueMatrices.length; k++) ebMesh.setMatrixAt(k, exitBlueMatrices[k]);
          ebMesh.instanceMatrix.needsUpdate = true;
          ebMesh.computeBoundingSphere();
          ebMesh.userData.disposeGeo = true;
          ebMesh.userData.disposeMat = true;
          worldGroup.add(ebMesh);

          const ewGeo = new THREE.BoxGeometry(1, 1, 1);
          const ewMat = new THREE.MeshStandardMaterial({
            color: 0xf8fafc,
            emissive: 0xe0f2fe,
            emissiveIntensity: 1.38,
            roughness: 0.22,
            toneMapped: true,
          });
          glowMaterials.push(ewMat);
          const ewMesh = new THREE.InstancedMesh(ewGeo, ewMat, exitWhiteMatrices.length);
          for (let k = 0; k < exitWhiteMatrices.length; k++) ewMesh.setMatrixAt(k, exitWhiteMatrices[k]);
          ewMesh.instanceMatrix.needsUpdate = true;
          ewMesh.computeBoundingSphere();
          ewMesh.userData.disposeGeo = true;
          ewMesh.userData.disposeMat = true;
          worldGroup.add(ewMesh);
        }
        if (fanPodMatrices.length > 0) {
          const fpGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
          const fpMat = new THREE.MeshStandardMaterial({
            color: 0x263244,
            map: pbr.metalDeckAlbedo,
            roughness: 0.48,
            metalness: 0.68,
            envMapIntensity: 0.58,
          });
          const fpMesh = new THREE.InstancedMesh(fpGeo, fpMat, fanPodMatrices.length);
          for (let k = 0; k < fanPodMatrices.length; k++) fpMesh.setMatrixAt(k, fanPodMatrices[k]);
          fpMesh.instanceMatrix.needsUpdate = true;
          fpMesh.computeBoundingSphere();
          fpMesh.userData.disposeGeo = true;
          fpMesh.userData.disposeMat = true;
          worldGroup.add(fpMesh);
        }
        if (studMatrices.length > 0) {
          const stGeo = new THREE.BoxGeometry(0.18, 0.06, 0.36);
          const stMat = new THREE.MeshStandardMaterial({
            color: 0xe0f2fe,
            emissive: lightColorHex,
            emissiveIntensity: 1.40,
            roughness: 0.18,
            toneMapped: true,
          });
          glowMaterials.push(stMat);
          const stMesh = new THREE.InstancedMesh(stGeo, stMat, studMatrices.length);
          for (let k = 0; k < studMatrices.length; k++) stMesh.setMatrixAt(k, studMatrices[k]);
          stMesh.instanceMatrix.needsUpdate = true;
          stMesh.computeBoundingSphere();
          stMesh.userData.disposeGeo = true;
          stMesh.userData.disposeMat = true;
          worldGroup.add(stMesh);
        }
      }

      // Architectural Entry & Exit Portal Frames
      const portalMat = new THREE.MeshStandardMaterial({
        color: matType === "ice" ? 0x93c5fd : (matType === "subway" || matType === "acoustic") ? 0x1e293b : matType === "rock" ? (isIceland ? 0x2b323d : 0x6b3a26) : 0x334155,
        roughness: 0.58,
        metalness: 0.25,
      });
      for (let endIdx = 0; endIdx < 2; endIdx++) {
        const ps = endIdx === 0 ? tSamples[0] : tSamples[tSamples.length - 1];
        const yaw = Math.atan2(ps.tx, ps.tz);
        const portalGrp = new THREE.Group();
        const pillarH = archH + 1.4;
        const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(1.7, pillarH, 1.9), portalMat);
        leftPillar.position.set(-(halfSpan + 0.55), pillarH * 0.5 - 0.5, 0);
        const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(1.7, pillarH, 1.9), portalMat);
        rightPillar.position.set(halfSpan + 0.55, pillarH * 0.5 - 0.5, 0);
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 2.8, 1.65, 2.0), portalMat);
        lintel.position.set(0, archH + 0.35, 0);
        const glowTrim = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 1.92, 0.26, 2.08), stripMat);
        glowTrim.position.set(0, archH - 0.42, 0);
        for (const m of [leftPillar, rightPillar, lintel, glowTrim]) {
          m.userData.disposeGeo = true;
        }
        if (endIdx === 0) leftPillar.userData.disposeMat = true;
        portalGrp.add(leftPillar, rightPillar, lintel, glowTrim);
        portalGrp.position.set(ps.x, ps.y, ps.z);
        portalGrp.rotation.y = yaw;
        worldGroup.add(portalGrp);
      }
    }
  }

  // Session 13 — Animated Molten Magma River Shader (Controlled Emissive Output <= 1.48, Zero Glare)
  const LAVA_CHASM_VS = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const LAVA_CHASM_FS = /* glsl */ `
    uniform float uTime;
    varying vec2 vUv;
    float lHash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float lNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(lHash(i + vec2(0.0, 0.0)), lHash(i + vec2(1.0, 0.0)), u.x),
        mix(lHash(i + vec2(0.0, 1.0)), lHash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }
    void main() {
      vec2 flowUv = vec2(vUv.x * 5.0, vUv.y * 16.0 - uTime * 0.28);
      float n1 = lNoise(flowUv);
      float n2 = lNoise(flowUv * 2.3 + vec2(n1 * 1.4, -uTime * 0.16));
      float n3 = lNoise(flowUv * 4.8 - vec2(0.0, uTime * 0.22));
      float crack = smoothstep(0.46, 0.72, n1 * 0.5 + n2 * 0.35 + n3 * 0.15);
      float coreVein = smoothstep(0.66, 0.88, n2 * 0.65 + n3 * 0.35);
      float bankFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
      vec3 crustCol = vec3(0.05, 0.04, 0.045);
      vec3 magmaRed = vec3(0.82, 0.18, 0.03);
      vec3 magmaOrange = vec3(1.38, 0.56, 0.09);
      vec3 magmaHot = vec3(1.48, 0.96, 0.32);
      vec3 col = mix(crustCol, magmaRed, crack * bankFade);
      col = mix(col, magmaOrange, smoothstep(0.56, 0.80, crack) * bankFade);
      col = mix(col, magmaHot, coreVein * bankFade * 0.85);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  // Session 11 & 13 — Multi-Elevation Suspension Bridges, Lava Chasm Steel Truss Bridges & Spiral Overpasses
  function buildTrackBridges(track) {
    const bridges = track.bridges || [];
    if (!bridges.length) return;

    const girderMat = new THREE.MeshStandardMaterial({
      color: 0x263142,
      roughness: 0.64,
      metalness: 0.45,
      side: THREE.DoubleSide,
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.78,
      metalness: 0.16,
    });
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      roughness: 0.28,
      metalness: 0.82,
    });
    let disposedShared = false;

    for (let bi = 0; bi < bridges.length; bi++) {
      const br = bridges[bi];
      const bSamples = br.samples || [];
      if (bSamples.length < 4) continue;
      const halfW = (br.roadHalfWidth || track.ROAD_HALF_WIDTH) + 1.35;
      const towerH = br.towerHeight || 26;
      const towerCol = new THREE.Color(br.towerColor || "#e11d48");
      const skipBridgeL = (!br.branchId && track.isRailOpenAt) ? (s) => track.isRailOpenAt(s.u, -1) : null;
      const skipBridgeR = (!br.branchId && track.isRailOpenAt) ? (s) => track.isRailOpenAt(s.u, 1) : null;

      // Structural underside box-girder deck so elevated bridges & spiral overpasses look solid from below
      const deckUnderGeo = buildOpenRibbonGeometry(bSamples, halfW, -0.58, 0.35, 0);
      const deckUnder = new THREE.Mesh(deckUnderGeo, girderMat);
      deckUnder.userData.disposeGeo = true;
      if (!disposedShared) {
        deckUnder.userData.disposeMat = true;
        disposedShared = true;
      }
      worldGroup.add(deckUnder);

      // Spaced concrete/steel viaduct support piers extending down to terrain
      const pierStep = Math.max(3, Math.floor(bSamples.length / 6));
      for (let i = 1; i < bSamples.length - 1; i += pierStep) {
        const s = bSamples[i];
        const pierH = Math.max(10, s.y + 16);
        const yaw = Math.atan2(s.tx, s.tz);
        for (const side of [-1, 1]) {
          const colMesh = new THREE.Mesh(new THREE.BoxGeometry(1.35, pierH, 1.55), pierMat);
          const lat = (halfW - 1.1) * side;
          colMesh.position.set(s.x + s.rx * lat, s.y - 0.58 - pierH * 0.5, s.z + s.rz * lat);
          colMesh.rotation.y = yaw;
          colMesh.userData.disposeGeo = true;
          if (bi === 0 && i === 1 && side === -1) colMesh.userData.disposeMat = true;
          worldGroup.add(colMesh);
        }
        // Horizontal cross-cap beam tying the twin piers under the deck
        const capMesh = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2.0, 1.15, 1.65), girderMat);
        capMesh.position.set(s.x, s.y - 1.15, s.z);
        capMesh.rotation.y = yaw;
        capMesh.userData.disposeGeo = true;
        worldGroup.add(capMesh);
      }

      // Glowing bridge deck accent strips
      const accentMat = new THREE.MeshStandardMaterial({
        color: towerCol,
        emissive: towerCol,
        emissiveIntensity: 1.35,
        roughness: 0.2,
        toneMapped: true,
      });
      glowMaterials.push(accentMat);

      if (br.style === "suspension") {
        const towerMat = new THREE.MeshStandardMaterial({
          color: towerCol,
          roughness: 0.36,
          metalness: 0.62,
          envMapIntensity: 1.4,
        });
        const idxA = Math.max(2, Math.floor((bSamples.length - 1) * 0.28));
        const idxB = Math.min(bSamples.length - 3, Math.floor((bSamples.length - 1) * 0.72));
        const towerIndices = [idxA, idxB];

        // Build monumental Twin H-Frame Suspension Towers
        for (let tIdx = 0; tIdx < towerIndices.length; tIdx++) {
          const ts = bSamples[towerIndices[tIdx]];
          const yaw = Math.atan2(ts.tx, ts.tz);
          const tGrp = new THREE.Group();
          const legSpan = halfW + 1.15;
          const totalLegH = towerH + 14;
          for (const side of [-1, 1]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(1.75, totalLegH, 2.1), towerMat);
            leg.position.set(side * legSpan, (towerH - 14) * 0.5, 0);
            leg.userData.disposeGeo = true;
            if (tIdx === 0 && side === -1) leg.userData.disposeMat = true;
            tGrp.add(leg);

            const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), accentMat);
            beacon.position.set(side * legSpan, towerH + 0.55, 0);
            beacon.userData.disposeGeo = true;
            if (tIdx === 0 && side === -1) beacon.userData.disposeMat = true;
            tGrp.add(beacon);
          }
          // Upper & mid cross-bracing struts well above traffic clearance
          const crossTop = new THREE.Mesh(new THREE.BoxGeometry(legSpan * 2 + 1.6, 1.5, 1.5), towerMat);
          crossTop.position.set(0, towerH - 2.2, 0);
          const crossMid = new THREE.Mesh(new THREE.BoxGeometry(legSpan * 2 + 1.2, 1.2, 1.3), towerMat);
          crossMid.position.set(0, Math.max(9.5, towerH * 0.56), 0);
          crossTop.userData.disposeGeo = true;
          crossMid.userData.disposeGeo = true;
          tGrp.add(crossTop, crossMid);
          tGrp.position.set(ts.x, ts.y, ts.z);
          tGrp.rotation.y = yaw;
          worldGroup.add(tGrp);
        }

        // Sweeping Main Suspension Cables + Vertical Suspender Cables on both left & right sides
        const cableSideSpan = halfW + 1.15;
        const suspenderMatrices = [];
        for (const side of [-1, 1]) {
          const curvePts = [];
          for (let i = 0; i < bSamples.length; i++) {
            const s = bSamples[i];
            const frac = i / (bSamples.length - 1);
            let hOff;
            if (frac <= 0.28) {
              const p = frac / 0.28;
              hOff = 1.6 + (towerH - 1.6) * (p * p);
            } else if (frac >= 0.72) {
              const p = (1 - frac) / 0.28;
              hOff = 1.6 + (towerH - 1.6) * (p * p);
            } else {
              const mid = (frac - 0.50) / 0.22; // -1 .. +1 between towers
              hOff = 5.4 + (towerH - 5.4) * (mid * mid);
            }
            const cx = s.x + s.rx * (cableSideSpan * side);
            const cy = s.y + hOff;
            const cz = s.z + s.rz * (cableSideSpan * side);
            curvePts.push(new THREE.Vector3(cx, cy, cz));

            // Vertical suspender cable every 2 samples
            if (i > 0 && i < bSamples.length - 1 && i % 2 === 0 && hOff > 2.2) {
              const suspH = Math.max(0.8, hOff - 1.0);
              _v1.set(cx, s.y + 1.0 + suspH * 0.5, cz);
              _q1.identity();
              _v2.set(1, suspH, 1);
              _m1.compose(_v1, _q1, _v2);
              suspenderMatrices.push(_m1.clone());
            }
          }
          const cableCurve = new THREE.CatmullRomCurve3(curvePts);
          const cableGeo = new THREE.TubeGeometry(cableCurve, Math.max(24, bSamples.length), 0.26, 6, false);
          const cableMesh = new THREE.Mesh(cableGeo, cableMat);
          cableMesh.userData.disposeGeo = true;
          if (bi === 0 && side === -1) cableMesh.userData.disposeMat = true;
          worldGroup.add(cableMesh);
        }

        if (suspenderMatrices.length > 0) {
          const suspGeo = new THREE.CylinderGeometry(0.065, 0.065, 1.0, 5);
          const suspMesh = new THREE.InstancedMesh(suspGeo, cableMat, suspenderMatrices.length);
          for (let si = 0; si < suspenderMatrices.length; si++) {
            suspMesh.setMatrixAt(si, suspenderMatrices[si]);
          }
          suspMesh.instanceMatrix.needsUpdate = true;
          suspMesh.computeBoundingSphere();
          suspMesh.userData.disposeGeo = true;
          worldGroup.add(suspMesh);
        }

        // Session 15 — Rainbow Bay Suspension Bridge Illuminated Truss Deck, Bridge Lamps & Tokyo Bay Container Ships
        if (track.key === "tokyo" || br.id === "tokyo-rainbow-bridge") {
          const trussChordMat = new THREE.MeshStandardMaterial({
            color: 0xdbeafe,
            map: pbr.metalDeckAlbedo,
            roughness: 0.42,
            metalness: 0.58,
            envMapIntensity: 0.62,
          });
          const rbCyanMat = new THREE.MeshStandardMaterial({
            color: 0x38bdf8,
            emissive: 0x00f0ff,
            emissiveIntensity: 1.42,
            roughness: 0.22,
            toneMapped: true,
          });
          const rbGoldMat = new THREE.MeshStandardMaterial({
            color: 0xfde68a,
            emissive: 0xf59e0b,
            emissiveIntensity: 1.40,
            roughness: 0.22,
            toneMapped: true,
          });
          glowMaterials.push(rbCyanMat, rbGoldMat);

          // Lower illuminated steel truss deck flanking both edges beneath the roadway
          const lowerDeckGeo = buildOpenRibbonGeometry(bSamples, halfW + 0.65, -3.45, 0.35, 0);
          const lowerDeckMesh = new THREE.Mesh(lowerDeckGeo, trussChordMat);
          lowerDeckMesh.userData.disposeGeo = true;
          lowerDeckMesh.userData.disposeMat = true;
          worldGroup.add(lowerDeckMesh);

          const rbEdgeProfile = [
            [-0.10, -0.58],
            [-0.10, -0.22],
            [0.10, -0.22],
            [0.10, -0.58],
          ];
          const rbEdgeL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW + 0.25, -1, rbEdgeProfile, 0.4, false, skipBridgeL), rbCyanMat);
          const rbEdgeR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW + 0.25, 1, rbEdgeProfile, 0.4, false, skipBridgeR), rbGoldMat);
          rbEdgeL.userData.disposeGeo = true;
          rbEdgeL.userData.disposeMat = true;
          rbEdgeR.userData.disposeGeo = true;
          rbEdgeR.userData.disposeMat = true;
          worldGroup.add(rbEdgeL, rbEdgeR);

          // Batched truss side verticals + rhythmic overhead Rainbow Bridge lamps
          const rbTrussMatrices = [];
          const rbPoleMatrices = [];
          const rbHeadMatrices = [];
          for (let i = 1; i < bSamples.length - 1; i += 2) {
            const s = bSamples[i];
            const yaw = Math.atan2(s.tx, s.tz);
            _q1.setFromAxisAngle(_up, yaw);
            for (const side of [-1, 1]) {
              const tLat = (halfW + 0.35) * side;
              _v1.set(s.x + s.rx * tLat, s.y - 1.85, s.z + s.rz * tLat);
              _v2.set(0.32, 3.2, 0.32);
              _m1.compose(_v1, _q1, _v2);
              rbTrussMatrices.push(_m1.clone());

              if (i % 4 === 1 && !(!br.branchId && track.isRailOpenAt && track.isRailOpenAt(s.u, side))) {
                const pLat = (halfW - 0.15) * side;
                const px = s.x + s.rx * pLat;
                const pz = s.z + s.rz * pLat;
                _v1.set(px, s.y + 4.2, pz);
                _v2.set(0.22, 8.4, 0.22);
                _m1.compose(_v1, _q1, _v2);
                rbPoleMatrices.push(_m1.clone());

                _v1.set(px - s.rx * side * 1.0, s.y + 8.35, pz - s.rz * side * 1.0);
                _v2.set(1.45, 0.20, 0.55);
                _m1.compose(_v1, _q1, _v2);
                rbHeadMatrices.push(_m1.clone());
              }
            }
          }
          if (rbTrussMatrices.length > 0) {
            const tGeo = new THREE.BoxGeometry(1, 1, 1);
            const tMesh = new THREE.InstancedMesh(tGeo, trussChordMat, rbTrussMatrices.length);
            for (let k = 0; k < rbTrussMatrices.length; k++) tMesh.setMatrixAt(k, rbTrussMatrices[k]);
            tMesh.instanceMatrix.needsUpdate = true;
            tMesh.computeBoundingSphere();
            tMesh.userData.disposeGeo = true;
            worldGroup.add(tMesh);
          }
          if (rbPoleMatrices.length > 0) {
            const pGeo = new THREE.BoxGeometry(1, 1, 1);
            const pMesh = new THREE.InstancedMesh(pGeo, girderMat, rbPoleMatrices.length);
            for (let k = 0; k < rbPoleMatrices.length; k++) pMesh.setMatrixAt(k, rbPoleMatrices[k]);
            pMesh.instanceMatrix.needsUpdate = true;
            pMesh.computeBoundingSphere();
            pMesh.userData.disposeGeo = true;
            worldGroup.add(pMesh);

            const hGeo = new THREE.BoxGeometry(1, 1, 1);
            const hMesh = new THREE.InstancedMesh(hGeo, rbGoldMat, rbHeadMatrices.length);
            for (let k = 0; k < rbHeadMatrices.length; k++) hMesh.setMatrixAt(k, rbHeadMatrices[k]);
            hMesh.instanceMatrix.needsUpdate = true;
            hMesh.computeBoundingSphere();
            hMesh.userData.disposeGeo = true;
            worldGroup.add(hMesh);
          }

          // Illuminated Container Ships anchored on dark Tokyo Bay water below Rainbow Bridge
          const midB = bSamples[Math.floor(bSamples.length * 0.5)];
          const hullMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.62, metalness: 0.35 });
          const cabinMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.52, metalness: 0.24 });
          const cargoRedMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.72, metalness: 0.16 });
          const cargoBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.72, metalness: 0.16 });
          const cargoTealMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.72, metalness: 0.16 });
          const bayShips = [
            { x: midB.x - 95, z: midB.z - 165, yaw: 0.32 },
            { x: midB.x + 125, z: midB.z - 210, yaw: -0.45 },
            { x: midB.x - 215, z: midB.z - 295, yaw: 0.68 },
          ];
          for (let si = 0; si < bayShips.length; si++) {
            const sp = bayShips[si];
            const sg = new THREE.Group();
            const hull = new THREE.Mesh(new THREE.BoxGeometry(15.0, 4.8, 62), hullMat);
            hull.position.set(0, 1.8, 0);
            const deckHouse = new THREE.Mesh(new THREE.BoxGeometry(13.2, 10.5, 10.5), cabinMat);
            deckHouse.position.set(0, 8.8, -21.0);
            const winBar = new THREE.Mesh(new THREE.BoxGeometry(11.6, 1.3, 10.8), rbGoldMat);
            winBar.position.set(0, 11.4, -21.0);
            const cA = new THREE.Mesh(new THREE.BoxGeometry(11.0, 5.2, 14.5), cargoRedMat);
            cA.position.set(0, 6.6, -2.5);
            const cB = new THREE.Mesh(new THREE.BoxGeometry(11.0, 4.4, 14.5), cargoBlueMat);
            cB.position.set(0, 6.2, 13.5);
            const cC = new THREE.Mesh(new THREE.BoxGeometry(10.8, 3.8, 11.0), cargoTealMat);
            cC.position.set(0, 5.9, 27.0);
            const navL = new THREE.Mesh(new THREE.SphereGeometry(0.75, 6, 6), rbCyanMat);
            navL.position.set(0, 15.2, -21.0);
            for (const m of [hull, deckHouse, winBar, cA, cB, cC, navL]) m.userData.disposeGeo = true;
            if (si === 0) {
              hull.userData.disposeMat = true;
              deckHouse.userData.disposeMat = true;
              cA.userData.disposeMat = true;
              cB.userData.disposeMat = true;
              cC.userData.disposeMat = true;
            }
            sg.add(hull, deckHouse, winBar, cA, cB, cC, navL);
            sg.position.set(sp.x, -0.35, sp.z);
            sg.rotation.y = sp.yaw;
            worldGroup.add(sg);
          }
        }
      } else if (br.style === "lava-truss") {
        // Session 13 — Heavy Reinforced Steel Truss Bridge Spanning Volcanic Lava Chasm (Zero Ramp)
        const trussH = Math.max(9.5, Math.min(13.5, towerH * 0.85));
        const trussSpan = halfW + 1.05;
        const steelTrussMat = new THREE.MeshStandardMaterial({
          color: 0x333c4a,
          map: pbr.metalDeckAlbedo,
          normalMap: pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.55, 0.55),
          roughnessMap: pbr.metalDeckRoughness,
          metalness: 0.72,
          roughness: 0.42,
          envMapIntensity: 0.65,
        });
        const lavaGlowEdgeMat = new THREE.MeshStandardMaterial({
          color: 0xfb923c,
          emissive: 0xf97316,
          emissiveIntensity: 1.38,
          roughness: 0.25,
          toneMapped: true,
        });
        glowMaterials.push(lavaGlowEdgeMat);

        // Top & bottom longitudinal heavy steel chords on both sides
        for (const side of [-1, 1]) {
          const topPts = [];
          const botPts = [];
          for (let i = 0; i < bSamples.length; i++) {
            const s = bSamples[i];
            const sx = s.x + s.rx * (trussSpan * side);
            const sz = s.z + s.rz * (trussSpan * side);
            topPts.push(new THREE.Vector3(sx, s.y + trussH, sz));
            botPts.push(new THREE.Vector3(sx, s.y + 0.35, sz));
          }
          const topGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(topPts), Math.max(20, bSamples.length), 0.34, 6, false);
          const botGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(botPts), Math.max(20, bSamples.length), 0.36, 6, false);
          const topMesh = new THREE.Mesh(topGeo, steelTrussMat);
          const botMesh = new THREE.Mesh(botGeo, steelTrussMat);
          topMesh.userData.disposeGeo = true;
          botMesh.userData.disposeGeo = true;
          if (side === -1) topMesh.userData.disposeMat = true;
          worldGroup.add(topMesh, botMesh);
        }

        // Batched vertical truss posts, diagonal Warren bracing struts & overhead portal cross-beams
        const strutMatrices = [];
        const _pA = new THREE.Vector3();
        const _pB = new THREE.Vector3();
        const _mid = new THREE.Vector3();
        const _dir = new THREE.Vector3();
        const _yAxis = new THREE.Vector3(0, 1, 0);
        const pushStrut = (ax, ay, az, bx, by, bz, radiusScale) => {
          _pA.set(ax, ay, az);
          _pB.set(bx, by, bz);
          const len = _pA.distanceTo(_pB);
          if (len < 0.2) return;
          _mid.copy(_pA).add(_pB).multiplyScalar(0.5);
          _dir.copy(_pB).sub(_pA).normalize();
          _q1.setFromUnitVectors(_yAxis, _dir);
          _v2.set(radiusScale, len, radiusScale);
          _m1.compose(_mid, _q1, _v2);
          strutMatrices.push(_m1.clone());
        };

        const step = Math.max(1, Math.floor(bSamples.length / 18));
        for (let i = 0; i < bSamples.length; i += step) {
          const s = bSamples[i];
          const sNext = bSamples[Math.min(bSamples.length - 1, i + step)];
          for (const side of [-1, 1]) {
            const x0 = s.x + s.rx * (trussSpan * side);
            const z0 = s.z + s.rz * (trussSpan * side);
            // Vertical truss column
            pushStrut(x0, s.y + 0.35, z0, x0, s.y + trussH, z0, 0.34);
            // Diagonal Warren bracing struts
            if (i + step < bSamples.length) {
              const x1 = sNext.x + sNext.rx * (trussSpan * side);
              const z1 = sNext.z + sNext.rz * (trussSpan * side);
              pushStrut(x0, s.y + 0.35, z0, x1, sNext.y + trussH, z1, 0.24);
              pushStrut(x0, s.y + trussH, z0, x1, sNext.y + 0.35, z1, 0.20);
            }
          }
          // Overhead steel cross-beam linking left & right top chords
          if ((i / step) % 2 === 0) {
            pushStrut(
              s.x - s.rx * trussSpan, s.y + trussH, s.z - s.rz * trussSpan,
              s.x + s.rx * trussSpan, s.y + trussH, s.z + s.rz * trussSpan,
              0.30
            );
          }
        }
        if (strutMatrices.length > 0) {
          const strutGeo = new THREE.BoxGeometry(1, 1, 1);
          const strutMesh = new THREE.InstancedMesh(strutGeo, steelTrussMat, strutMatrices.length);
          for (let k = 0; k < strutMatrices.length; k++) strutMesh.setMatrixAt(k, strutMatrices[k]);
          strutMesh.instanceMatrix.needsUpdate = true;
          strutMesh.computeBoundingSphere();
          strutMesh.userData.disposeGeo = true;
          worldGroup.add(strutMesh);
        }

        // Warm molten under-glow strips along underside girders & lower guardrail lips
        const underEdgeProfile = [
          [-0.12, -0.62],
          [-0.12, -0.18],
          [0.12, -0.18],
          [0.12, -0.62],
        ];
        const edgeL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, -1, underEdgeProfile, 0.4, false, skipBridgeL), lavaGlowEdgeMat);
        const edgeR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, 1, underEdgeProfile, 0.4, false, skipBridgeR), lavaGlowEdgeMat);
        edgeL.userData.disposeGeo = true;
        edgeL.userData.disposeMat = true;
        edgeR.userData.disposeGeo = true;
        worldGroup.add(edgeL, edgeR);

        // Deep Volcanic Basalt Chasm Walls & Animated Molten Magma River Beneath Bridge
        const midSample = bSamples[Math.floor(bSamples.length * 0.5)];
        const bridgeSpanLen = bSamples[0] && bSamples[bSamples.length - 1]
          ? Math.hypot(
            bSamples[bSamples.length - 1].x - bSamples[0].x,
            bSamples[bSamples.length - 1].z - bSamples[0].z
          )
          : 260;
        const canyonYaw = Math.atan2(midSample.tx, midSample.tz);
        const chasmY = midSample.y - 14.5;

        const lavaMat = new THREE.ShaderMaterial({
          vertexShader: LAVA_CHASM_VS,
          fragmentShader: LAVA_CHASM_FS,
          uniforms: { uTime: { value: 0.0 } },
          side: THREE.DoubleSide,
        });
        icelandLavaMats.push(lavaMat);

        // Molten magma river flows roughly perpendicular underneath the bridge span
        const lavaGeo = new THREE.PlaneGeometry(Math.max(95, bridgeSpanLen * 0.72), 420, 1, 1);
        const lavaMesh = new THREE.Mesh(lavaGeo, lavaMat);
        lavaMesh.rotation.order = "YXZ";
        lavaMesh.rotation.y = canyonYaw + Math.PI * 0.5;
        lavaMesh.rotation.x = -Math.PI * 0.5;
        lavaMesh.position.set(midSample.x, chasmY, midSample.z);
        lavaMesh.userData.disposeGeo = true;
        worldGroup.add(lavaMesh);

        // Flanking jagged black basalt canyon walls framing the magma river gorge
        const chasmWallMat = new THREE.MeshStandardMaterial({
          color: 0x2a2f3a,
          map: pbr.basaltAlbedo || pbr.rockAlbedo,
          normalMap: pbr.basaltNormal || pbr.rockNormal,
          normalScale: new THREE.Vector2(1.3, 1.3),
          roughnessMap: pbr.basaltRoughness || pbr.rockRoughness,
          roughness: 0.94,
          metalness: 0.04,
        });
        const wallMatrices = [];
        for (const gorgeSide of [-1, 1]) {
          for (let seg = -3; seg <= 3; seg++) {
            const along = seg * 46;
            const bankOff = (Math.max(46, bridgeSpanLen * 0.36) + 12) * gorgeSide;
            const wx = midSample.x + midSample.tx * bankOff + midSample.rx * along;
            const wz = midSample.z + midSample.tz * bankOff + midSample.rz * along;
            const cliffH = 26 + ((Math.abs(seg) * 7 + (gorgeSide > 0 ? 5 : 2)) % 14);
            _v1.set(wx, chasmY + cliffH * 0.42, wz);
            _q1.setFromAxisAngle(_up, canyonYaw + seg * 0.25);
            _v2.set(22, cliffH, 48);
            _m1.compose(_v1, _q1, _v2);
            wallMatrices.push(_m1.clone());
          }
        }
        if (wallMatrices.length > 0) {
          const cwGeo = new THREE.BoxGeometry(1, 1, 1);
          const cwMesh = new THREE.InstancedMesh(cwGeo, chasmWallMat, wallMatrices.length);
          for (let k = 0; k < wallMatrices.length; k++) cwMesh.setMatrixAt(k, wallMatrices[k]);
          cwMesh.instanceMatrix.needsUpdate = true;
          cwMesh.computeBoundingSphere();
          cwMesh.userData.disposeGeo = true;
          cwMesh.userData.disposeMat = true;
          worldGroup.add(cwMesh);
        }

        // Controlled warm molten under-glow PointLight (strictly capped <= 1.45 intensity, 18m range, decay 2)
        const lavaUnderLight = new THREE.PointLight(0xff6b1a, 1.4, 18, 2);
        lavaUnderLight.position.set(midSample.x, midSample.y - 3.2, midSample.z);
        worldGroup.add(lavaUnderLight);
        icelandLavaLights.push(lavaUnderLight);
      } else if (br.style === "cable-stayed") {
        // Session 14 — Twin-Pylon Illuminated Cable-Stayed Bay Suspension Bridge (Zero Ramp)
        // Taut glowing cyan stay cables, rhythmic overhead streetlamps (InstancedMesh) & harbor yachts/container ships below
        const pylonMat = new THREE.MeshStandardMaterial({
          color: 0xdbeafe,
          map: pbr.metalDeckAlbedo,
          roughness: 0.44,
          metalness: 0.48,
          envMapIntensity: 0.65,
        });
        const stayCableMat = new THREE.MeshStandardMaterial({
          color: 0x7dd3fc,
          emissive: 0x00f0ff,
          emissiveIntensity: 1.38,
          roughness: 0.22,
          metalness: 0.55,
          toneMapped: true,
        });
        const bridgeLampMat = new THREE.MeshStandardMaterial({
          color: 0xe0f2fe,
          emissive: 0x38bdf8,
          emissiveIntensity: 1.40,
          roughness: 0.18,
          toneMapped: true,
        });
        glowMaterials.push(stayCableMat, bridgeLampMat);

        const idxA = Math.max(3, Math.floor((bSamples.length - 1) * 0.29));
        const idxB = Math.min(bSamples.length - 4, Math.floor((bSamples.length - 1) * 0.71));
        const pylonIndices = [idxA, idxB];
        const legSpan = halfW + 1.25;
        const stayMatrices = [];
        const _pA = new THREE.Vector3();
        const _pB = new THREE.Vector3();
        const _mid = new THREE.Vector3();
        const _dir = new THREE.Vector3();
        const _yAxis = new THREE.Vector3(0, 1, 0);

        for (let pIdx = 0; pIdx < pylonIndices.length; pIdx++) {
          const pSampleIdx = pylonIndices[pIdx];
          const ts = bSamples[pSampleIdx];
          const yaw = Math.atan2(ts.tx, ts.tz);
          const pGrp = new THREE.Group();
          const totalLegH = towerH + 16;

          // Twin tapered architectural pylon legs with vertical illuminated cyan channels
          for (const side of [-1, 1]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(1.9, totalLegH, 2.4), pylonMat);
            leg.position.set(side * legSpan, (towerH - 16) * 0.5, 0);
            leg.userData.disposeGeo = true;
            if (pIdx === 0 && side === -1) leg.userData.disposeMat = true;
            pGrp.add(leg);

            const glowChannel = new THREE.Mesh(new THREE.BoxGeometry(0.28, towerH - 2.0, 2.52), stayCableMat);
            glowChannel.position.set(side * (legSpan - 0.88), towerH * 0.5 + 0.6, 0);
            glowChannel.userData.disposeGeo = true;
            if (pIdx === 0 && side === -1) glowChannel.userData.disposeMat = true;
            pGrp.add(glowChannel);

            const spire = new THREE.Mesh(new THREE.ConeGeometry(0.9, 5.5, 6), pylonMat);
            spire.position.set(side * legSpan, towerH + 2.75, 0);
            spire.userData.disposeGeo = true;
            pGrp.add(spire);

            const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), accentMat);
            beacon.position.set(side * legSpan, towerH + 5.75, 0);
            beacon.userData.disposeGeo = true;
            if (pIdx === 0 && side === -1) beacon.userData.disposeMat = true;
            pGrp.add(beacon);
          }

          // Upper diamond cross-struts clearing roadway headroom comfortably
          const crossTop = new THREE.Mesh(new THREE.BoxGeometry(legSpan * 2 + 2.0, 1.85, 1.8), pylonMat);
          crossTop.position.set(0, towerH - 2.0, 0);
          const crossMid = new THREE.Mesh(new THREE.BoxGeometry(legSpan * 2 + 1.6, 1.35, 1.5), pylonMat);
          crossMid.position.set(0, Math.max(10.5, towerH * 0.55), 0);
          const crossGlow = new THREE.Mesh(new THREE.BoxGeometry(legSpan * 2 - 1.2, 0.28, 1.92), stayCableMat);
          crossGlow.position.set(0, towerH - 2.0, 0);
          crossTop.userData.disposeGeo = true;
          crossMid.userData.disposeGeo = true;
          crossGlow.userData.disposeGeo = true;
          pGrp.add(crossTop, crossMid, crossGlow);

          pGrp.position.set(ts.x, ts.y, ts.z);
          pGrp.rotation.y = yaw;
          worldGroup.add(pGrp);

          // Fan of taut glowing cyan stay cables anchoring upper pylon saddles to deck edges
          const fanStep = 2;
          const maxOffset = Math.max(6, Math.floor((bSamples.length - 1) * 0.22));
          for (let dIdx = fanStep; dIdx <= maxOffset; dIdx += fanStep) {
            const frac = dIdx / maxOffset;
            const saddleH = towerH * (0.94 - frac * 0.28);
            for (const dirSign of [-1, 1]) {
              const targetIdx = pSampleIdx + dIdx * dirSign;
              if (targetIdx < 1 || targetIdx >= bSamples.length - 1) continue;
              const ds = bSamples[targetIdx];
              for (const side of [-1, 1]) {
                _pA.set(ts.x + ts.rx * (legSpan * side), ts.y + saddleH, ts.z + ts.rz * (legSpan * side));
                _pB.set(ds.x + ds.rx * ((halfW + 0.2) * side), ds.y + 0.85, ds.z + ds.rz * ((halfW + 0.2) * side));
                const len = _pA.distanceTo(_pB);
                if (len < 1.5) continue;
                _mid.copy(_pA).add(_pB).multiplyScalar(0.5);
                _dir.copy(_pB).sub(_pA).normalize();
                _q1.setFromUnitVectors(_yAxis, _dir);
                _v2.set(0.16, len, 0.16);
                _m1.compose(_mid, _q1, _v2);
                stayMatrices.push(_m1.clone());
              }
            }
          }
        }

        if (stayMatrices.length > 0) {
          const stayGeo = new THREE.CylinderGeometry(1, 1, 1, 5);
          const stayMesh = new THREE.InstancedMesh(stayGeo, stayCableMat, stayMatrices.length);
          for (let si = 0; si < stayMatrices.length; si++) stayMesh.setMatrixAt(si, stayMatrices[si]);
          stayMesh.instanceMatrix.needsUpdate = true;
          stayMesh.computeBoundingSphere();
          stayMesh.userData.disposeGeo = true;
          worldGroup.add(stayMesh);
        }

        // Rhythmic overhead bridge streetlamps batched with InstancedMesh along both bridge edges
        const bPoleMatrices = [];
        const bHeadMatrices = [];
        for (let i = 2; i < bSamples.length - 2; i += 3) {
          const s = bSamples[i];
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);
          for (const side of [-1, 1]) {
            if (!br.branchId && track.isRailOpenAt && track.isRailOpenAt(s.u, side)) continue;
            const lat = (halfW - 0.15) * side;
            const px = s.x + s.rx * lat;
            const pz = s.z + s.rz * lat;
            _v1.set(px, s.y + 4.1, pz);
            _v2.set(0.22, 8.2, 0.22);
            _m1.compose(_v1, _q1, _v2);
            bPoleMatrices.push(_m1.clone());

            const hx = px - s.rx * side * 0.95;
            const hz = pz - s.rz * side * 0.95;
            _v1.set(hx, s.y + 8.15, hz);
            _v2.set(1.35, 0.20, 0.55);
            _m1.compose(_v1, _q1, _v2);
            bHeadMatrices.push(_m1.clone());
          }
        }
        if (bPoleMatrices.length > 0) {
          const bpGeo = new THREE.BoxGeometry(1, 1, 1);
          const bpMesh = new THREE.InstancedMesh(bpGeo, girderMat, bPoleMatrices.length);
          for (let k = 0; k < bPoleMatrices.length; k++) bpMesh.setMatrixAt(k, bPoleMatrices[k]);
          bpMesh.instanceMatrix.needsUpdate = true;
          bpMesh.computeBoundingSphere();
          bpMesh.userData.disposeGeo = true;
          worldGroup.add(bpMesh);

          const bhGeo = new THREE.BoxGeometry(1, 1, 1);
          const bhMesh = new THREE.InstancedMesh(bhGeo, bridgeLampMat, bHeadMatrices.length);
          for (let k = 0; k < bHeadMatrices.length; k++) bhMesh.setMatrixAt(k, bHeadMatrices[k]);
          bhMesh.instanceMatrix.needsUpdate = true;
          bhMesh.computeBoundingSphere();
          bhMesh.userData.disposeGeo = true;
          bhMesh.userData.disposeMat = true;
          worldGroup.add(bhMesh);
        }

        // Sleek glowing cyan deck-edge strips along bridge sides
        const deckEdgeProfile = [
          [-0.08, -0.52],
          [-0.08, -0.18],
          [0.08, -0.18],
          [0.08, -0.52],
        ];
        const edgeL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, -1, deckEdgeProfile, 0.4, false, skipBridgeL), stayCableMat);
        const edgeR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, 1, deckEdgeProfile, 0.4, false, skipBridgeR), stayCableMat);
        edgeL.userData.disposeGeo = true;
        edgeR.userData.disposeGeo = true;
        worldGroup.add(edgeL, edgeR);

        // Silhouetted Harbor Yachts & Container Ships anchored on the dark bay water flanking the suspension bridge
        const midBridge = bSamples[Math.floor(bSamples.length * 0.5)];
        const hullMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.35 });
        const deckHouseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.3 });
        const shipWinMat = new THREE.MeshStandardMaterial({
          color: 0xfef3c7,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.25,
          roughness: 0.25,
          toneMapped: true,
        });
        const cargoRedMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.78, metalness: 0.15 });
        const cargoCyanMat = new THREE.MeshStandardMaterial({ color: 0x164e63, roughness: 0.78, metalness: 0.15 });
        glowMaterials.push(shipWinMat);

        const waterY = 0.62;
        const ships = [
          { lat: 95, along: -40, yaw: 0.45, type: "container" },
          { lat: -115, along: 55, yaw: -0.62, type: "container" },
          { lat: 68, along: 82, yaw: 0.92, type: "yacht" },
          { lat: -72, along: -88, yaw: 0.28, type: "yacht" },
          { lat: 145, along: 22, yaw: -0.35, type: "yacht" },
        ];
        for (let si = 0; si < ships.length; si++) {
          const sp = ships[si];
          const sx = midBridge.x + midBridge.rx * sp.lat + midBridge.tx * sp.along;
          const sz = midBridge.z + midBridge.rz * sp.lat + midBridge.tz * sp.along;
          const shipGrp = new THREE.Group();
          if (sp.type === "container") {
            const hull = new THREE.Mesh(new THREE.BoxGeometry(13.5, 4.4, 54), hullMat);
            hull.position.set(0, 1.8, 0);
            const bridge = new THREE.Mesh(new THREE.BoxGeometry(11.8, 9.5, 9.5), deckHouseMat);
            bridge.position.set(0, 8.2, -18.5);
            const bridgeWin = new THREE.Mesh(new THREE.BoxGeometry(10.2, 1.2, 9.8), shipWinMat);
            bridgeWin.position.set(0, 10.6, -18.5);
            const stackA = new THREE.Mesh(new THREE.BoxGeometry(9.8, 4.6, 15.0), cargoRedMat);
            stackA.position.set(0, 6.2, 2.0);
            const stackB = new THREE.Mesh(new THREE.BoxGeometry(9.8, 3.8, 12.0), cargoCyanMat);
            stackB.position.set(0, 5.8, 17.5);
            for (const m of [hull, bridge, bridgeWin, stackA, stackB]) m.userData.disposeGeo = true;
            if (si === 0) {
              hull.userData.disposeMat = true;
              bridge.userData.disposeMat = true;
              bridgeWin.userData.disposeMat = true;
              stackA.userData.disposeMat = true;
              stackB.userData.disposeMat = true;
            }
            shipGrp.add(hull, bridge, bridgeWin, stackA, stackB);
          } else {
            const hull = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.2, 22), hullMat);
            hull.position.set(0, 1.0, 0);
            const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.6, 10.5), deckHouseMat);
            cabin.position.set(0, 3.1, -1.5);
            const winStrip = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.55, 8.5), shipWinMat);
            winStrip.position.set(0, 3.3, -1.5);
            const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 9.5, 5), deckHouseMat);
            mast.position.set(0, 7.5, -2.5);
            for (const m of [hull, cabin, winStrip, mast]) m.userData.disposeGeo = true;
            shipGrp.add(hull, cabin, winStrip, mast);
          }
          shipGrp.position.set(sx, waterY, sz);
          shipGrp.rotation.y = sp.yaw;
          worldGroup.add(shipGrp);
        }
      } else if (br.style === "double-deck") {
        // Session 15 — Upper Shuto Bayshore Viaduct (Elevated Double-Deck Steel Highway with Sodium-Amber & Cool-LED Overhead Lamps)
        const lowerDeckMat = new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          map: pbr.metalDeckAlbedo,
          roughness: 0.56,
          metalness: 0.62,
          envMapIntensity: 0.58,
          side: THREE.DoubleSide,
        });
        const sodiumLampMat = new THREE.MeshStandardMaterial({
          color: 0xfde68a,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.45,
          roughness: 0.22,
          toneMapped: true,
        });
        const coolLedMat = new THREE.MeshStandardMaterial({
          color: 0xe0f2fe,
          emissive: 0x38bdf8,
          emissiveIntensity: 1.42,
          roughness: 0.22,
          toneMapped: true,
        });
        glowMaterials.push(sodiumLampMat, coolLedMat);

        // Lower steel viaduct deck suspended 5.2m beneath the upper racing carriageway
        const lowerDeckGeo = buildOpenRibbonGeometry(bSamples, halfW - 0.35, -5.2, 0.35, 0);
        const lowerDeckMesh = new THREE.Mesh(lowerDeckGeo, lowerDeckMat);
        lowerDeckMesh.userData.disposeGeo = true;
        lowerDeckMesh.userData.disposeMat = true;
        worldGroup.add(lowerDeckMesh);

        // Batched inter-deck steel trusses + rhythmic alternating sodium-amber & cool-LED expressway lamp poles
        const strutMats = [];
        const poleMats = [];
        const sodiumHeadMats = [];
        const ledHeadMats = [];
        for (let i = 1; i < bSamples.length - 1; i += 2) {
          const s = bSamples[i];
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);
          for (const side of [-1, 1]) {
            const sLat = (halfW - 0.5) * side;
            _v1.set(s.x + s.rx * sLat, s.y - 2.9, s.z + s.rz * sLat);
            _v2.set(0.55, 4.6, 0.65);
            _m1.compose(_v1, _q1, _v2);
            strutMats.push(_m1.clone());

            if (i % 4 === 1 && !(!br.branchId && track.isRailOpenAt && track.isRailOpenAt(s.u, side))) {
              const pLat = (halfW - 0.15) * side;
              const px = s.x + s.rx * pLat;
              const pz = s.z + s.rz * pLat;
              _v1.set(px, s.y + 4.3, pz);
              _v2.set(0.22, 8.6, 0.22);
              _m1.compose(_v1, _q1, _v2);
              poleMats.push(_m1.clone());

              _v1.set(px - s.rx * side * 1.15, s.y + 8.5, pz - s.rz * side * 1.15);
              _v2.set(1.55, 0.22, 0.58);
              _m1.compose(_v1, _q1, _v2);
              if (((i >> 2) + (side > 0 ? 1 : 0)) % 2 === 0) sodiumHeadMats.push(_m1.clone());
              else ledHeadMats.push(_m1.clone());
            }
          }
        }
        if (strutMats.length > 0) {
          const stGeo = new THREE.BoxGeometry(1, 1, 1);
          const stMesh = new THREE.InstancedMesh(stGeo, girderMat, strutMats.length);
          for (let k = 0; k < strutMats.length; k++) stMesh.setMatrixAt(k, strutMats[k]);
          stMesh.instanceMatrix.needsUpdate = true;
          stMesh.computeBoundingSphere();
          stMesh.userData.disposeGeo = true;
          worldGroup.add(stMesh);
        }
        if (poleMats.length > 0) {
          const vpGeo = new THREE.BoxGeometry(1, 1, 1);
          const vpMesh = new THREE.InstancedMesh(vpGeo, girderMat, poleMats.length);
          for (let k = 0; k < poleMats.length; k++) vpMesh.setMatrixAt(k, poleMats[k]);
          vpMesh.instanceMatrix.needsUpdate = true;
          vpMesh.computeBoundingSphere();
          vpMesh.userData.disposeGeo = true;
          worldGroup.add(vpMesh);
        }
        if (sodiumHeadMats.length > 0) {
          const shGeo = new THREE.BoxGeometry(1, 1, 1);
          const shMesh = new THREE.InstancedMesh(shGeo, sodiumLampMat, sodiumHeadMats.length);
          for (let k = 0; k < sodiumHeadMats.length; k++) shMesh.setMatrixAt(k, sodiumHeadMats[k]);
          shMesh.instanceMatrix.needsUpdate = true;
          shMesh.computeBoundingSphere();
          shMesh.userData.disposeGeo = true;
          shMesh.userData.disposeMat = true;
          worldGroup.add(shMesh);
        }
        if (ledHeadMats.length > 0) {
          const lhGeo = new THREE.BoxGeometry(1, 1, 1);
          const lhMesh = new THREE.InstancedMesh(lhGeo, coolLedMat, ledHeadMats.length);
          for (let k = 0; k < ledHeadMats.length; k++) lhMesh.setMatrixAt(k, ledHeadMats[k]);
          lhMesh.instanceMatrix.needsUpdate = true;
          lhMesh.computeBoundingSphere();
          lhMesh.userData.disposeGeo = true;
          lhMesh.userData.disposeMat = true;
          worldGroup.add(lhMesh);
        }

        // Sleek deck-edge guide light strips
        const ddEdgeProfile = [
          [-0.08, -0.56],
          [-0.08, -0.22],
          [0.08, -0.22],
          [0.08, -0.56],
        ];
        const ddL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, -1, ddEdgeProfile, 0.4, false, skipBridgeL), coolLedMat);
        const ddR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, 1, ddEdgeProfile, 0.4, false, skipBridgeR), sodiumLampMat);
        ddL.userData.disposeGeo = true;
        ddR.userData.disposeGeo = true;
        worldGroup.add(ddL, ddR);
      } else if (br.style === "steel-arch") {
        // Session 16 — Colorado Steel Gorge Arch Bridge (Zero Ramp): parabolic twin steel arch ribs, cross-bracing, spandrel columns & canyon abutments
        const archSteelMat = new THREE.MeshStandardMaterial({
          color: 0x627082,
          map: pbr.metalDeckAlbedo,
          normalMap: pbr.metalDeckNormal,
          roughnessMap: pbr.metalDeckRoughness,
          roughness: 0.48,
          metalness: 0.76,
          envMapIntensity: 0.60,
        });
        const abutConcreteMat = new THREE.MeshStandardMaterial({
          color: 0xa69f92,
          map: pbr.nevadaConcreteAlbedo || pbr.metalDeckAlbedo,
          normalMap: pbr.nevadaConcreteNormal || pbr.metalDeckNormal,
          roughnessMap: pbr.nevadaConcreteRoughness || pbr.metalDeckRoughness,
          roughness: 0.78,
          metalness: 0.08,
          envMapIntensity: 0.45,
        });
        const bridgeBeaconMat = new THREE.MeshStandardMaterial({
          color: 0xfde68a,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.42,
          roughness: 0.22,
          toneMapped: true,
        });
        glowMaterials.push(bridgeBeaconMat);

        const archPeakAbove = Math.max(22, br.towerHeight || 28);
        const archDropBelow = 24;
        const ribOff = halfW + 1.35;
        const ribMatrices = [];
        const spandrelMatrices = [];
        const braceMatrices = [];
        const lampMatrices = [];

        const prevArchPos = { "-1": null, "1": null };
        const nB = bSamples.length;
        for (let i = 0; i < nB; i++) {
          const s = bSamples[i];
          const frac = i / Math.max(1, nB - 1);
          // Classic parabolic through-arch curve spanning deep below canyon abutments to soaring high above deck
          const parabola = 4.0 * frac * (1.0 - frac);
          const archY = s.y - archDropBelow + parabola * (archDropBelow + archPeakAbove);
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);

          for (const side of [-1, 1]) {
            const ax = s.x + s.rx * (ribOff * side);
            const az = s.z + s.rz * (ribOff * side);
            const curP = new THREE.Vector3(ax, archY, az);
            const prevP = prevArchPos[String(side)];
            if (prevP) {
              const segDir = _v3.subVectors(curP, prevP);
              const segLen = segDir.length();
              if (segLen > 0.1) {
                const mid = _v1.addVectors(prevP, curP).multiplyScalar(0.5);
                _q2.setFromUnitVectors(_up, segDir.normalize());
                _v2.set(1.35, segLen + 0.35, 1.55);
                _m1.compose(mid, _q2, _v2);
                ribMatrices.push(_m1.clone());
              }
            }
            prevArchPos[String(side)] = curP;

            // Vertical steel hanger / spandrel column connecting deck beam to parabolic arch rib
            if (i % 2 === 0 && i > 0 && i < nB - 1) {
              const deckY = s.y - 0.55;
              const colH = Math.abs(archY - deckY);
              if (colH > 1.0) {
                _v1.set(ax, 0.5 * (archY + deckY), az);
                _v2.set(0.52, colH, 0.52);
                _m1.compose(_v1, _q1, _v2);
                spandrelMatrices.push(_m1.clone());
              }
            }
          }

          // Overhead lateral portal bracing whenever parabolic arch rises clearly above vehicle clearance (deck + 7.2 m)
          if (i % 3 === 0 && archY > s.y + 7.2) {
            _v1.set(s.x, archY, s.z);
            _v2.set(ribOff * 2.04, 0.72, 0.72);
            _m1.compose(_v1, _q1, _v2);
            braceMatrices.push(_m1.clone());

            // Warm amber navigation beacon centered on arch crown struts
            _v1.set(s.x, archY + 0.62, s.z);
            _v2.set(1.1, 0.24, 0.32);
            _m1.compose(_v1, _q1, _v2);
            lampMatrices.push(_m1.clone());
          }
        }

        const unitBox = new THREE.BoxGeometry(1, 1, 1);
        if (ribMatrices.length > 0) {
          const rm = new THREE.InstancedMesh(unitBox, archSteelMat, ribMatrices.length);
          for (let k = 0; k < ribMatrices.length; k++) rm.setMatrixAt(k, ribMatrices[k]);
          rm.instanceMatrix.needsUpdate = true;
          rm.computeBoundingSphere();
          rm.userData.disposeGeo = true;
          rm.userData.disposeMat = true;
          worldGroup.add(rm);
        }
        if (spandrelMatrices.length > 0) {
          const sm = new THREE.InstancedMesh(unitBox, archSteelMat, spandrelMatrices.length);
          for (let k = 0; k < spandrelMatrices.length; k++) sm.setMatrixAt(k, spandrelMatrices[k]);
          sm.instanceMatrix.needsUpdate = true;
          sm.computeBoundingSphere();
          worldGroup.add(sm);
        }
        if (braceMatrices.length > 0) {
          const bm = new THREE.InstancedMesh(unitBox, archSteelMat, braceMatrices.length);
          for (let k = 0; k < braceMatrices.length; k++) bm.setMatrixAt(k, braceMatrices[k]);
          bm.instanceMatrix.needsUpdate = true;
          bm.computeBoundingSphere();
          worldGroup.add(bm);
        }
        if (lampMatrices.length > 0) {
          const lm = new THREE.InstancedMesh(unitBox, bridgeBeaconMat, lampMatrices.length);
          for (let k = 0; k < lampMatrices.length; k++) lm.setMatrixAt(k, lampMatrices[k]);
          lm.instanceMatrix.needsUpdate = true;
          lm.computeBoundingSphere();
          lm.userData.disposeMat = true;
          worldGroup.add(lm);
        }

        // Monumental concrete canyon abutments anchoring both ends of the parabolic arch bridge
        for (const endIdx of [0, nB - 1]) {
          const es = bSamples[endIdx];
          const abut = new THREE.Mesh(new THREE.BoxGeometry(ribOff * 2.45, 34, 14), abutConcreteMat);
          abut.position.set(es.x, es.y - 17.6, es.z);
          abut.rotation.y = Math.atan2(es.tx, es.tz);
          abut.userData.disposeGeo = true;
          if (endIdx === 0) abut.userData.disposeMat = true;
          worldGroup.add(abut);
        }

        // Warm amber deck edge strip along both flanks
        const archEdgeProfile = [
          [-0.08, -0.56],
          [-0.08, -0.22],
          [0.08, -0.22],
          [0.08, -0.56],
        ];
        const aeL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, -1, archEdgeProfile, 0.4, false, skipBridgeL), bridgeBeaconMat);
        const aeR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, 1, archEdgeProfile, 0.4, false, skipBridgeR), bridgeBeaconMat);
        aeL.userData.disposeGeo = true;
        aeR.userData.disposeGeo = true;
        worldGroup.add(aeL, aeR);
      } else if (br.style === "dam-crest") {
        // Session 16 — Hydro-Dam Crest Highway Parapet Fascia & Art-Deco Crest Luminaires (integrates with gravity-arch dam wall)
        const damLampMat = new THREE.MeshStandardMaterial({
          color: 0xfde68a,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.38,
          roughness: 0.24,
          toneMapped: true,
        });
        const damCyanMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x38bdf8,
          emissiveIntensity: 1.30,
          roughness: 0.22,
          toneMapped: true,
        });
        glowMaterials.push(damLampMat, damCyanMat);

        const crestEdgeProfile = [
          [-0.12, -0.62],
          [-0.12, -0.18],
          [0.12, -0.18],
          [0.12, -0.62],
        ];
        const ceL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, -1, crestEdgeProfile, 0.4, false, skipBridgeL), damCyanMat);
        const ceR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, 1, crestEdgeProfile, 0.4, false, skipBridgeR), damLampMat);
        ceL.userData.disposeGeo = true;
        ceL.userData.disposeMat = true;
        ceR.userData.disposeGeo = true;
        ceR.userData.disposeMat = true;
        worldGroup.add(ceL, ceR);
      } else {
        // Elevated Spiral Overpass — sleek underside glowing neon guide edge
        const edgeProfile = [
          [-0.08, -0.58],
          [-0.08, -0.22],
          [0.08, -0.22],
          [0.08, -0.58],
        ];
        const edgeL = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, -1, edgeProfile, 0.4, false, skipBridgeL), accentMat);
        const edgeR = new THREE.Mesh(buildGuardrailGeometry(bSamples, halfW, 1, edgeProfile, 0.4, false, skipBridgeR), accentMat);
        edgeL.userData.disposeGeo = true;
        edgeL.userData.disposeMat = true;
        edgeR.userData.disposeGeo = true;
        worldGroup.add(edgeL, edgeR);
      }
    }
  }

  // Session 11 & 13 — 3D Split-Shortcut Branch Road Ribbons, Curbs, Guardrails & Illuminated Cyan/Amber Diverge/Merge Chevrons
  function buildShortcutBranches(track, sharedRoadMat, sharedCurbMat, railBeamMat, railPostMat, neonCyanStripMat, neonMagStripMat, wBeamProfile, topBarProfile, neonStripProfile) {
    const shortcuts = track.shortcuts || [];
    if (!shortcuts.length) return;

    const splitChevCyanMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.45,
      roughness: 0.14,
      toneMapped: true,
    });
    const splitChevAmberMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.45,
      roughness: 0.14,
      toneMapped: true,
    });
    glowMaterials.push(splitChevCyanMat, splitChevAmberMat);

    const scRoadMat = sharedRoadMat.clone();
    scRoadMat.polygonOffset = true;
    scRoadMat.polygonOffsetFactor = -1;
    scRoadMat.polygonOffsetUnits = -1;

    const throatPostGeo = new THREE.BoxGeometry(0.24, 1.75, 0.24);
    const throatCapGeo = new THREE.BoxGeometry(0.32, 0.28, 0.32);
    const throatChevGeo = new THREE.ConeGeometry(0.28, 0.56, 3);
    let throatGeoTagged = false;

    const addThroatChevronPost = (sample, latOffset, isEntry, yawSpin = 0) => {
      if (!sample) return;
      const bankSin = Math.sin(sample.bankAngle || 0);
      const px = sample.x + sample.rx * latOffset;
      const py = sample.y + bankSin * latOffset;
      const pz = sample.z + sample.rz * latOffset;
      const yaw = Math.atan2(sample.tx, sample.tz) + yawSpin;
      const matGlow = isEntry ? splitChevCyanMat : splitChevAmberMat;

      const postGrp = new THREE.Group();
      const post = new THREE.Mesh(throatPostGeo, railPostMat);
      post.position.set(0, 0.875, 0);
      const cap = new THREE.Mesh(throatCapGeo, matGlow);
      cap.position.set(0, 1.82, 0);
      const chevLow = new THREE.Mesh(throatChevGeo, matGlow);
      chevLow.position.set(0, 1.05, 0);
      chevLow.rotation.set(Math.PI * 0.5, 0, 0);
      const chevHigh = new THREE.Mesh(throatChevGeo, matGlow);
      chevHigh.position.set(0, 1.46, 0);
      chevHigh.rotation.set(Math.PI * 0.5, 0, 0);
      if (!throatGeoTagged) {
        post.userData.disposeGeo = true;
        cap.userData.disposeGeo = true;
        chevLow.userData.disposeGeo = true;
        throatGeoTagged = true;
      }
      postGrp.add(post, cap, chevLow, chevHigh);
      postGrp.position.set(px, py, pz);
      postGrp.rotation.y = yaw;
      worldGroup.add(postGrp);
    };

    const mainRailOff = typeof track.RAIL_OFFSET === "number" ? track.RAIL_OFFSET : ((track.ROAD_HALF_WIDTH || 10.0) + 2.15);

    let disposedScRoadMat = false;
    for (let si = 0; si < shortcuts.length; si++) {
      const sc = shortcuts[si];
      const scSamples = sc.samples || [];
      if (scSamples.length < 4) continue;
      const scRoadW = sc.ROAD_HALF_WIDTH || 7.4;
      const scRailOffset = sc.RAIL_OFFSET || (scRoadW + 1.65);
      const innerSide = -sc.side;
      const outerSide = sc.side;
      const skipInnerThroat = (s) => (s.frac <= sc.innerOpenEntryFrac || s.frac >= sc.innerOpenExitFrac);
      const skipOuterThroat = (s) => (
        s.frac <= (sc.outerOpenEntryFrac || 0) ||
        s.frac >= (sc.outerOpenExitFrac || 1)
      );

      // 1. Shortcut Asphalt Ribbon & Curbs (polygonOffset prevents road seam z-fighting; inner & outer curbs open cleanly at throats)
      const scRoadMesh = new THREE.Mesh(buildOpenRibbonGeometry(scSamples, scRoadW, 0.018, 0.42, 0), scRoadMat);
      scRoadMesh.receiveShadow = true;
      scRoadMesh.userData.disposeGeo = true;
      if (!disposedScRoadMat) {
        scRoadMesh.userData.disposeMat = true;
        disposedScRoadMat = true;
      }
      worldGroup.add(scRoadMesh);

      const scCurbL = new THREE.Mesh(
        buildOpenRibbonGeometry(
          scSamples,
          scRoadW,
          0.024,
          0.42,
          -1,
          innerSide === -1 ? skipInnerThroat : skipOuterThroat
        ),
        sharedCurbMat
      );
      const scCurbR = new THREE.Mesh(
        buildOpenRibbonGeometry(
          scSamples,
          scRoadW,
          0.024,
          0.42,
          1,
          innerSide === 1 ? skipInnerThroat : skipOuterThroat
        ),
        sharedCurbMat
      );
      scCurbL.userData.disposeGeo = true;
      scCurbR.userData.disposeGeo = true;
      worldGroup.add(scCurbL, scCurbR);

      // 2. Shortcut Guardrails & Neon Strips (open on inner & overlapping outer shoulders at diverge/merge throats!)
      for (const side of [-1, 1]) {
        const skipFn = (side === innerSide) ? skipInnerThroat : skipOuterThroat;
        const beam = new THREE.Mesh(buildGuardrailGeometry(scSamples, scRailOffset, side, wBeamProfile, 0.45, false, skipFn), railBeamMat);
        const topBar = new THREE.Mesh(buildGuardrailGeometry(scSamples, scRailOffset, side, topBarProfile, 0.45, false, skipFn), railPostMat);
        const strip = new THREE.Mesh(
          buildGuardrailGeometry(scSamples, scRailOffset - 0.03, side, neonStripProfile, 0.5, false, skipFn),
          side < 0 ? neonCyanStripMat : neonMagStripMat
        );
        beam.userData.disposeGeo = true;
        topBar.userData.disposeGeo = true;
        strip.userData.disposeGeo = true;
        worldGroup.add(beam, topBar, strip);
      }

      // 2b. Illuminated Cyan (Diverge Entry) & Amber (Merge Exit) Chevron Posts framing every guardrail opening throat
      if (typeof sc.entryOpenStartU === "number") {
        addThroatChevronPost(track.sampleAtProgress(sc.entryOpenStartU), (mainRailOff + 0.35) * outerSide, true, 0);
        addThroatChevronPost(track.sampleAtProgress(sc.entryOpenEndU), (mainRailOff + 0.35) * outerSide, true, 0);
      }
      if (typeof sc.exitOpenStartU === "number") {
        addThroatChevronPost(track.sampleAtProgress(sc.exitOpenStartU), (mainRailOff + 0.35) * outerSide, false, Math.PI);
        addThroatChevronPost(track.sampleAtProgress(sc.exitOpenEndU), (mainRailOff + 0.35) * outerSide, false, Math.PI);
      }
      const scEntryInnerPt = track.sampleBranchAtFrac ? track.sampleBranchAtFrac(sc, sc.innerOpenEntryFrac) : null;
      const scExitInnerPt = track.sampleBranchAtFrac ? track.sampleBranchAtFrac(sc, sc.innerOpenExitFrac) : null;
      const scEntryOuterPt = track.sampleBranchAtFrac && sc.outerOpenEntryFrac ? track.sampleBranchAtFrac(sc, sc.outerOpenEntryFrac) : null;
      const scExitOuterPt = track.sampleBranchAtFrac && sc.outerOpenExitFrac ? track.sampleBranchAtFrac(sc, sc.outerOpenExitFrac) : null;
      if (scEntryInnerPt) addThroatChevronPost(scEntryInnerPt, (scRailOffset + 0.35) * innerSide, true, 0);
      if (scEntryOuterPt) addThroatChevronPost(scEntryOuterPt, (scRailOffset + 0.35) * outerSide, true, 0);
      if (scExitInnerPt) addThroatChevronPost(scExitInnerPt, (scRailOffset + 0.35) * innerSide, false, Math.PI);
      if (scExitOuterPt) addThroatChevronPost(scExitOuterPt, (scRailOffset + 0.35) * outerSide, false, Math.PI);

      // 3. Illuminated Cyan/Amber Directional Split-Chevron Gateways placed ONLY once both poles clear the main highway
      const spanW = scRoadW + 1.2;
      const minMainClear = (track.ROAD_HALF_WIDTH || 10.0) + 1.6;
      const isGateClearOfMain = (es) => {
        const ms = track.sampleAtProgress(es.uMain ?? es.u ?? 0);
        if (!ms) return true;
        for (const sSide of [-1, 1]) {
          const px = es.x + es.rx * (sSide * spanW);
          const pz = es.z + es.rz * (sSide * spanW);
          const latMain = Math.abs((px - ms.x) * ms.rx + (pz - ms.z) * ms.rz);
          const dyMain = Math.abs(es.y - ms.y);
          if (latMain < minMainClear && dyMain < 5.0) return false;
        }
        return true;
      };
      let entryGateIdx = Math.min(scSamples.length - 1, Math.max(6, Math.floor(scSamples.length * 0.24)));
      let exitGateIdx = Math.max(0, Math.min(scSamples.length - 7, Math.ceil(scSamples.length * 0.76)));
      for (let i = 6; i < Math.floor(scSamples.length * 0.48); i++) {
        if (isGateClearOfMain(scSamples[i])) {
          entryGateIdx = i;
          break;
        }
      }
      for (let i = scSamples.length - 7; i > Math.ceil(scSamples.length * 0.52); i--) {
        if (isGateClearOfMain(scSamples[i])) {
          exitGateIdx = i;
          break;
        }
      }
      const gateIndices = [entryGateIdx, exitGateIdx];
      for (let gi = 0; gi < gateIndices.length; gi++) {
        const es = scSamples[gateIndices[gi]];
        const yaw = Math.atan2(es.tx, es.tz);
        const gateGrp = new THREE.Group();
        for (const sSide of [-1, 1]) {
          const pole = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.4, 0.45), railPostMat);
          pole.position.set(sSide * spanW, 3.2, 0);
          pole.userData.disposeGeo = true;
          gateGrp.add(pole);
        }
        const headerBar = new THREE.Mesh(new THREE.BoxGeometry(spanW * 2 + 0.8, 0.58, 0.58), railPostMat);
        headerBar.position.set(0, 6.25, 0);
        headerBar.userData.disposeGeo = true;
        gateGrp.add(headerBar);

        for (let c = -1; c <= 1; c++) {
          const useAmber = (gi === 1 && c === 0) || (gi === 0 && c !== 0);
          const chevMat = useAmber ? splitChevAmberMat : splitChevCyanMat;
          const chev = new THREE.Mesh(new THREE.ConeGeometry(0.60, 1.38, 3), chevMat);
          chev.position.set(c * 2.5, 5.25, 0.25);
          chev.rotation.set(Math.PI * 0.5, 0, 0);
          chev.userData.disposeGeo = true;
          if (si === 0 && gi === 0 && c === 0) chev.userData.disposeMat = true;
          if (si === 0 && gi === 0 && c === -1) chev.userData.disposeMat = true;
          gateGrp.add(chev);
        }
        gateGrp.position.set(es.x, es.y, es.z);
        gateGrp.rotation.y = yaw;
        worldGroup.add(gateGrp);
      }
    }
  }

  // Session 13 — Signature Icelandic Landmarks & Set-Pieces (Harbor Start/Finish, Geothermal Station, Fjord Cliffs)
  function buildIcelandSetPieces(track, roadW, samples, resolveGroundY) {
    const nS = samples.length;
    if (nS < 20) return;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b475a,
      map: pbr.metalDeckAlbedo,
      normalMap: pbr.metalDeckNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.metalDeckRoughness,
      metalness: 0.72,
      roughness: 0.42,
      envMapIntensity: 0.65,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x566070,
      map: pbr.shoulderAlbedo,
      normalMap: pbr.shoulderNormal,
      roughnessMap: pbr.shoulderRoughness,
      roughness: 0.88,
      metalness: 0.06,
    });
    const pipeSilverMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      normalMap: pbr.brushedMetalNormal,
      roughnessMap: pbr.brushedMetalRoughness,
      metalness: 0.84,
      roughness: 0.28,
      envMapIntensity: 0.65,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.42,
      roughness: 0.2,
      toneMapped: true,
    });
    const amberGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.42,
      roughness: 0.2,
      toneMapped: true,
    });
    glowMaterials.push(cyanGlowMat, amberGlowMat);

    // 1. HARBOR START / FINISH LINE — Overhead Steel Truss Gantry, APEX HORIZON Banner, Grounded Grandstands, Arctic Bay & Shipping Containers
    {
      // Place primary APEX HORIZON Harbor Start/Finish steel truss gantry 45m ahead of grid spawn (u = 0.009) so it frames the starting straight cleanly
      const sf = samples[Math.floor(0.009 * nS) % nS];
      const sfYaw = Math.atan2(sf.tx, sf.tz);
      const gantryGrp = new THREE.Group();
      const span = roadW + 3.4;
      const gH = 10.2;

      // Twin steel truss towers & overhead horizontal box-truss beam
      for (const side of [-1, 1]) {
        const legFront = new THREE.Mesh(new THREE.BoxGeometry(0.95, gH, 0.95), steelMat);
        legFront.position.set(side * span, gH * 0.5, 0.8);
        const legBack = new THREE.Mesh(new THREE.BoxGeometry(0.95, gH, 0.95), steelMat);
        legBack.position.set(side * span, gH * 0.5, -0.8);
        const basePad = new THREE.Mesh(new THREE.BoxGeometry(2.4, 6.0, 3.2), concreteMat);
        basePad.position.set(side * span, -2.0, 0);
        for (const m of [legFront, legBack, basePad]) m.userData.disposeGeo = true;
        if (side === -1) {
          legFront.userData.disposeMat = true;
          basePad.userData.disposeMat = true;
        }
        gantryGrp.add(legFront, legBack, basePad);
      }
      const trussBeam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 2.4, 2.55, 2.1), steelMat);
      trussBeam.position.set(0, gH - 0.95, 0);
      trussBeam.userData.disposeGeo = true;
      gantryGrp.add(trussBeam);

      // Procedural APEX HORIZON banner on both front & rear faces of the overhead gantry
      const bannerCanvas = window.ApexTextures && typeof window.ApexTextures.buildApexBannerCanvas === "function"
        ? window.ApexTextures.buildApexBannerCanvas("APEX HORIZON", "ICELANDIC VOLCANIC GLACIER · 5.0 KM")
        : null;
      if (bannerCanvas) {
        const bannerTex = new THREE.CanvasTexture(bannerCanvas);
        if (THREE.SRGBColorSpace) bannerTex.colorSpace = THREE.SRGBColorSpace;
        const bannerMat = new THREE.MeshStandardMaterial({
          map: bannerTex,
          emissive: 0xffffff,
          emissiveMap: bannerTex,
          emissiveIntensity: 0.78,
          roughness: 0.35,
          metalness: 0.12,
          toneMapped: true,
        });
        const bannerFront = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.92, 2.35), bannerMat);
        bannerFront.position.set(0, gH - 0.95, 1.12);
        const bannerBack = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.92, 2.35), bannerMat);
        bannerBack.position.set(0, gH - 0.95, -1.12);
        bannerBack.rotation.y = Math.PI;
        bannerFront.userData.disposeGeo = true;
        bannerFront.userData.disposeMat = true;
        bannerBack.userData.disposeGeo = true;
        gantryGrp.add(bannerFront, bannerBack);
      }

      // Crisp cyan/amber start gantry light strips
      const stripTop = new THREE.Mesh(new THREE.BoxGeometry(span * 1.94, 0.24, 2.25), cyanGlowMat);
      stripTop.position.set(0, gH + 0.42, 0);
      const stripBot = new THREE.Mesh(new THREE.BoxGeometry(span * 1.94, 0.24, 2.25), amberGlowMat);
      stripBot.position.set(0, gH - 2.28, 0);
      stripTop.userData.disposeGeo = true;
      stripBot.userData.disposeGeo = true;
      gantryGrp.add(stripTop, stripBot);

      gantryGrp.position.set(sf.x, sf.y, sf.z);
      gantryGrp.rotation.y = sfYaw;
      worldGroup.add(gantryGrp);

      // Multi-Tier Spectator Grandstands on Inland Side (+rx) flanking Start/Finish Straight (with deep concrete piers so never floating)
      for (let gIdx = 0; gIdx < 3; gIdx++) {
        const gsU = ((0.005 + gIdx * 0.015) + 1.0) % 1.0;
        const gs = samples[Math.floor(gsU * nS) % nS];
        const gYaw = Math.atan2(gs.tx, gs.tz);
        const stand = new THREE.Group();
        const standLat = roadW + 17.5;
        // Solid concrete foundation plinth extending 16m into terrain embankment
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(10.8, 16.0, 29.0), concreteMat);
        plinth.position.set(3.2, -7.8, 0);
        plinth.userData.disposeGeo = true;
        stand.add(plinth);
        for (let tier = 0; tier < 4; tier++) {
          const deck = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.15, 28), concreteMat);
          deck.position.set(tier * 2.1, tier * 1.25 + 0.6, 0);
          deck.userData.disposeGeo = true;
          stand.add(deck);
        }
        // Vertical steel roof columns supporting canopy
        for (const cz of [-12.5, 0, 12.5]) {
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, 8.0, 0.55), steelMat);
          col.position.set(7.2, 4.0, cz);
          col.userData.disposeGeo = true;
          stand.add(col);
        }
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.45, 29.5), steelMat);
        canopy.position.set(3.4, 7.8, 0);
        canopy.rotation.z = -0.12;
        canopy.userData.disposeGeo = true;
        const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.44, 29.0), gIdx === 0 ? cyanGlowMat : amberGlowMat);
        fascia.position.set(-1.55, 8.2, 0);
        fascia.userData.disposeGeo = true;
        stand.add(canopy, fascia);

        const sx = gs.x + gs.rx * standLat;
        const sz = gs.z + gs.rz * standLat;
        stand.position.set(sx, gs.y - 0.15, sz);
        stand.rotation.y = gYaw;
        worldGroup.add(stand);
      }

      // Dedicated Arctic Harbor Ocean Water Basin right beside the -X Waterfront Quay Wall (subtle shoreline wave shimmer)
      const harborWaterMat = new THREE.MeshStandardMaterial({
        color: 0x071a2d,
        normalMap: pbr.waterNormal,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughness: 0.18,
        metalness: 0.28,
        envMapIntensity: 1.15,
      });
      const harborWater = new THREE.Mesh(new THREE.PlaneGeometry(780, 620), harborWaterMat);
      harborWater.rotation.x = -Math.PI * 0.5;
      harborWater.position.set(-412, -0.35, 195);
      harborWater.userData.disposeGeo = true;
      harborWater.userData.disposeMat = true;
      worldGroup.add(harborWater);

      // Subtle shoreline whitewater shimmer edge along the concrete harbor dock bulkhead
      const foamMat = new THREE.MeshStandardMaterial({
        color: 0x94b8d0,
        emissive: 0x224a66,
        emissiveIntensity: 0.35,
        roughness: 0.55,
        metalness: 0.05,
        transparent: true,
        opacity: 0.55,
        toneMapped: true,
      });
      const shorelineFoam = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 340), foamMat);
      shorelineFoam.rotation.x = -Math.PI * 0.5;
      shorelineFoam.position.set(-34.2, -0.28, 105);
      shorelineFoam.userData.disposeGeo = true;
      shorelineFoam.userData.disposeMat = true;
      worldGroup.add(shorelineFoam);

      // Waterfront Concrete Dock Quay Wall, Nordic Harbor Gantry Crane & Stacked Shipping Containers (InstancedMesh)
      const quaySide = -1;
      const quayMatList = [];
      const containerMatrices = [];
      const containerColors = [];
      const containerPalette = [0x1e3a5f, 0x8f2424, 0x0f6b64, 0xb45309, 0x334155, 0x254b6e];

      const quaySamples = [0.955, 0.975, 0.995, 0.015, 0.035, 0.055];
      for (let qi = 0; qi < quaySamples.length; qi++) {
        const qs = samples[Math.floor(quaySamples[qi] * nS) % nS];
        const qYaw = Math.atan2(qs.tx, qs.tz);
        const qLat = roadW + 15.0;
        const qx = qs.x + qs.rx * (qLat * quaySide);
        const qz = qs.z + qs.rz * (qLat * quaySide);
        const dockMesh = new THREE.Mesh(new THREE.BoxGeometry(16, 4.2, 42), concreteMat);
        dockMesh.position.set(qx, qs.y - 1.9, qz);
        dockMesh.rotation.y = qYaw;
        dockMesh.userData.disposeGeo = true;
        worldGroup.add(dockMesh);
        quayMatList.push(dockMesh);

        // Stack 2-3 tiers of Nordic shipping containers per dock bay
        for (let row = 0; row < 2; row++) {
          const stackH = (qi + row) % 2 === 0 ? 3 : 2;
          for (let h = 0; h < stackH; h++) {
            const cLat = qLat + 2.5 + row * 3.2;
            const cx = qs.x + qs.rx * (cLat * quaySide) + qs.tx * ((row - 0.5) * 14);
            const cz = qs.z + qs.rz * (cLat * quaySide) + qs.tz * ((row - 0.5) * 14);
            const cy = qs.y + 0.25 + 1.35 + h * 2.75;
            _v1.set(cx, cy, cz);
            _q1.setFromAxisAngle(_up, qYaw + (row === 1 ? 0.04 : -0.03));
            _v2.set(2.6, 2.7, 11.8);
            _m1.compose(_v1, _q1, _v2);
            containerMatrices.push(_m1.clone());
            containerColors.push(new THREE.Color(containerPalette[(qi * 3 + row * 2 + h) % containerPalette.length]));
          }
        }
      }

      if (containerMatrices.length > 0) {
        const contGeo = new THREE.BoxGeometry(1, 1, 1);
        const contMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: pbr.metalDeckAlbedo,
          normalMap: pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughnessMap: pbr.metalDeckRoughness,
          roughness: 0.62,
          metalness: 0.42,
        });
        const contMesh = new THREE.InstancedMesh(contGeo, contMat, containerMatrices.length);
        for (let k = 0; k < containerMatrices.length; k++) {
          contMesh.setMatrixAt(k, containerMatrices[k]);
          contMesh.setColorAt(k, containerColors[k]);
        }
        contMesh.instanceMatrix.needsUpdate = true;
        if (contMesh.instanceColor) contMesh.instanceColor.needsUpdate = true;
        contMesh.computeBoundingSphere();
        contMesh.userData.disposeGeo = true;
        contMesh.userData.disposeMat = true;
        worldGroup.add(contMesh);
      }

      // Tall Nordic Waterfront Container Crane Silhouette
      const craneS = samples[Math.floor(0.028 * nS) % nS];
      const craneYaw = Math.atan2(craneS.tx, craneS.tz);
      const craneGrp = new THREE.Group();
      const craneYellowMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.48, metalness: 0.55 });
      for (const lz of [-5.5, 5.5]) {
        for (const lx of [-3.2, 3.2]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.9, 26, 0.9), craneYellowMat);
          leg.position.set(lx, 13, lz);
          leg.userData.disposeGeo = true;
          if (lz === -5.5 && lx === -3.2) leg.userData.disposeMat = true;
          craneGrp.add(leg);
        }
      }
      const boom = new THREE.Mesh(new THREE.BoxGeometry(32, 1.5, 2.2), craneYellowMat);
      boom.position.set(-6, 25.5, 0);
      boom.userData.disposeGeo = true;
      const craneBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), amberGlowMat);
      craneBeacon.position.set(0, 27.2, 0);
      craneBeacon.userData.disposeGeo = true;
      craneGrp.add(boom, craneBeacon);
      const cLat = roadW + 25.0;
      craneGrp.position.set(
        craneS.x + craneS.rx * (cLat * quaySide),
        craneS.y,
        craneS.z + craneS.rz * (cLat * quaySide)
      );
      craneGrp.rotation.y = craneYaw;
      worldGroup.add(craneGrp);
    }

    // 2. GEOTHERMAL POWER STATION — Corrugated Metallic Turbine Halls, Silver Steam-Pipe Manifolds & Rising Steam Plumes (MEDIUM-ULTRA)
    {
      const geoSample = samples[Math.floor(0.155 * nS) % nS];
      const geoYaw = Math.atan2(geoSample.tx, geoSample.tz);
      const geoLat = roadW + 32.0;
      const gx = geoSample.x + geoSample.rx * geoLat;
      const gz = geoSample.z + geoSample.rz * geoLat;
      const gy = resolveGroundY(gx, gz, geoSample.y, geoLat);

      const stationGrp = new THREE.Group();
      // Main corrugated metallic turbine hall
      const hallMain = new THREE.Mesh(new THREE.BoxGeometry(26, 13, 46), steelMat);
      hallMain.position.set(0, 6.5, 0);
      hallMain.userData.disposeGeo = true;
      const hallAnnex = new THREE.Mesh(new THREE.BoxGeometry(16, 9, 24), steelMat);
      hallAnnex.position.set(17, 4.5, -6);
      hallAnnex.userData.disposeGeo = true;
      const hallStrip = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.55, 44), amberGlowMat);
      hallStrip.position.set(-13.2, 10.6, 0);
      hallStrip.userData.disposeGeo = true;
      stationGrp.add(hallMain, hallAnnex, hallStrip);

      // Silver Steam-Pipe Manifolds with Expansion Rings
      for (let p = 0; p < 3; p++) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 54, 10), pipeSilverMat);
        pipe.rotation.x = Math.PI * 0.5;
        pipe.position.set(-16.5 - p * 1.9, 4.4 + p * 0.7, 0);
        pipe.userData.disposeGeo = true;
        if (p === 0) pipe.userData.disposeMat = true;
        stationGrp.add(pipe);
      }

      // 3 Geothermal Cooling/Steam Vent Stacks + Rising Steam Plumes (THREE.Points)
      const stackOffsets = [
        [2, 0, -28],
        [8, 0, 26],
        [18, 0, 14],
      ];
      for (let si = 0; si < stackOffsets.length; si++) {
        const [ox, _oy, oz] = stackOffsets[si];
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4.2, 18.5, 12), concreteMat);
        stack.position.set(ox, 9.25, oz);
        stack.userData.disposeGeo = true;
        const rim = new THREE.Mesh(new THREE.TorusGeometry(2.65, 0.28, 6, 14), pipeSilverMat);
        rim.rotation.x = Math.PI * 0.5;
        rim.position.set(ox, 18.5, oz);
        rim.userData.disposeGeo = true;
        stationGrp.add(stack, rim);

        // Rising Procedural Steam Plume (THREE.Points — active ONLY in MEDIUM-ULTRA)
        const pCount = 34;
        const pPositions = new Float32Array(pCount * 3);
        const pPhases = new Float32Array(pCount);
        for (let k = 0; k < pCount; k++) {
          const ph = k / pCount;
          pPhases[k] = ph;
          pPositions[k * 3] = (Math.sin(k * 3.7 + si) * 1.4) * (0.4 + ph * 2.2);
          pPositions[k * 3 + 1] = ph * 26.0;
          pPositions[k * 3 + 2] = (Math.cos(k * 2.9 + si) * 1.4) * (0.4 + ph * 2.2);
        }
        const plumeGeo = new THREE.BufferGeometry();
        plumeGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
        const plumeMat = new THREE.PointsMaterial({
          color: 0xdbeafe,
          map: pbr.particleSprite || null,
          size: 7.5,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
          sizeAttenuation: true,
        });
        const plumePts = new THREE.Points(plumeGeo, plumeMat);
        plumePts.position.set(ox, 18.8, oz);
        plumePts.userData.disposeGeo = true;
        plumePts.userData.disposeMat = true;
        stationGrp.add(plumePts);
        icelandSteamPlumes.push({
          points: plumePts,
          geo: plumeGeo,
          phases: pPhases,
          seed: si * 1.7 + 0.5,
        });
      }

      stationGrp.position.set(gx, gy, gz);
      stationGrp.rotation.y = geoYaw;
      worldGroup.add(stationGrp);
    }

    // 3. FJORD SUSPENSION BRIDGE BASALT CLIFF OUTCROPS — Framing the Sweeping Nordic Fjord Crossing
    {
      const fjordUList = [0.542, 0.642];
      const fjordCliffMat = new THREE.MeshStandardMaterial({
        color: 0x3b4454,
        map: pbr.basaltAlbedo || pbr.rockAlbedo,
        normalMap: pbr.basaltNormal || pbr.rockNormal,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: pbr.basaltRoughness || pbr.rockRoughness,
        roughness: 0.90,
        metalness: 0.04,
      });
      const cliffMatrices = [];
      for (let fi = 0; fi < fjordUList.length; fi++) {
        const fs = samples[Math.floor(fjordUList[fi] * nS) % nS];
        const fYaw = Math.atan2(fs.tx, fs.tz);
        for (const side of [-1, 1]) {
          for (let k = 0; k < 2; k++) {
            const cLat = (roadW + 26 + k * 24) * side;
            const cx = fs.x + fs.rx * cLat + fs.tx * ((fi === 0 ? -12 : 12) + k * 14);
            const cz = fs.z + fs.rz * cLat + fs.tz * ((fi === 0 ? -12 : 12) + k * 14);
            const h = 38 + k * 18 + fi * 6;
            _v1.set(cx, fs.y + h * 0.25 - 10, cz);
            _q1.setFromAxisAngle(_up, fYaw + k * 0.7 + side * 0.4);
            _v2.set(28 + k * 10, h, 30 + k * 8);
            _m1.compose(_v1, _q1, _v2);
            cliffMatrices.push(_m1.clone());
          }
        }
      }
      if (cliffMatrices.length > 0) {
        const fcGeo = new THREE.ConeGeometry(0.68, 1.0, 6);
        const fcMesh = new THREE.InstancedMesh(fcGeo, fjordCliffMat, cliffMatrices.length);
        for (let k = 0; k < cliffMatrices.length; k++) fcMesh.setMatrixAt(k, cliffMatrices[k]);
        fcMesh.instanceMatrix.needsUpdate = true;
        fcMesh.computeBoundingSphere();
        fcMesh.userData.disposeGeo = true;
        fcMesh.userData.disposeMat = true;
        worldGroup.add(fcMesh);
      }
    }
  }

  // Session 14 — Map 2: Neon Canyon & Coastal City Signature Procedural 3D Landmarks
  // Harborfront Skyline Start/Finish, Canyon Cliffside Viaduct, Red-Rock Canyon Switchbacks & Neon Entertainment Expressway
  function buildNeonCanyonSetPieces(track, roadW, samples, resolveGroundY) {
    if (!track || track.key !== "neon_canyon") return;
    const nS = samples.length;
    if (nS < 20) return;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b475a,
      map: pbr.metalDeckAlbedo,
      normalMap: pbr.metalDeckNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.metalDeckRoughness,
      metalness: 0.72,
      roughness: 0.38,
      envMapIntensity: 0.65,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      map: pbr.shoulderAlbedo,
      normalMap: pbr.shoulderNormal,
      roughnessMap: pbr.shoulderRoughness,
      roughness: 0.86,
      metalness: 0.08,
    });
    const sandstoneMat = new THREE.MeshStandardMaterial({
      color: 0xd98a62,
      map: pbr.sandstoneAlbedo || pbr.rockAlbedo,
      normalMap: pbr.rockNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: pbr.rockRoughness,
      roughness: 0.90,
      metalness: 0.03,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.42,
      roughness: 0.2,
      toneMapped: true,
    });
    const magentaGlowMat = new THREE.MeshStandardMaterial({
      color: 0xff0055,
      emissive: 0xff0055,
      emissiveIntensity: 1.42,
      roughness: 0.2,
      toneMapped: true,
    });
    const amberGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.45,
      roughness: 0.2,
      toneMapped: true,
    });
    glowMaterials.push(cyanGlowMat, magentaGlowMat, amberGlowMat);

    // 1. HARBORFRONT SKYLINE START / FINISH STRAIGHT — Truss Gantry, Grounded Grandstands, Dark Bay Water & Holographic Rooftop Billboards
    {
      const sf = samples[Math.floor(0.009 * nS) % nS];
      const sfYaw = Math.atan2(sf.tx, sf.tz);
      const gantryGrp = new THREE.Group();
      const span = roadW + 3.4;
      const gH = 10.6;

      for (const side of [-1, 1]) {
        const legF = new THREE.Mesh(new THREE.BoxGeometry(0.95, gH, 0.95), steelMat);
        legF.position.set(side * span, gH * 0.5, 0.85);
        const legB = new THREE.Mesh(new THREE.BoxGeometry(0.95, gH, 0.95), steelMat);
        legB.position.set(side * span, gH * 0.5, -0.85);
        const pad = new THREE.Mesh(new THREE.BoxGeometry(2.4, 6.0, 3.2), concreteMat);
        pad.position.set(side * span, -2.0, 0);
        for (const m of [legF, legB, pad]) m.userData.disposeGeo = true;
        if (side === -1) {
          legF.userData.disposeMat = true;
          pad.userData.disposeMat = true;
        }
        gantryGrp.add(legF, legB, pad);
      }
      const trussBeam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 2.4, 2.6, 2.15), steelMat);
      trussBeam.position.set(0, gH - 0.95, 0);
      trussBeam.userData.disposeGeo = true;
      gantryGrp.add(trussBeam);

      const bannerCanvas = window.ApexTextures && typeof window.ApexTextures.buildApexBannerCanvas === "function"
        ? window.ApexTextures.buildApexBannerCanvas("APEX HORIZON", "NEON CANYON & COASTAL CITY · 5.0 KM")
        : null;
      if (bannerCanvas) {
        const bannerTex = new THREE.CanvasTexture(bannerCanvas);
        if (THREE.SRGBColorSpace) bannerTex.colorSpace = THREE.SRGBColorSpace;
        const bannerMat = new THREE.MeshStandardMaterial({
          map: bannerTex,
          emissive: 0xffffff,
          emissiveMap: bannerTex,
          emissiveIntensity: 0.88,
          roughness: 0.32,
          metalness: 0.12,
          toneMapped: true,
        });
        const bannerFront = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.92, 2.38), bannerMat);
        bannerFront.position.set(0, gH - 0.95, 1.14);
        const bannerBack = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.92, 2.38), bannerMat);
        bannerBack.position.set(0, gH - 0.95, -1.14);
        bannerBack.rotation.y = Math.PI;
        bannerFront.userData.disposeGeo = true;
        bannerFront.userData.disposeMat = true;
        bannerBack.userData.disposeGeo = true;
        gantryGrp.add(bannerFront, bannerBack);
      }

      const stripTop = new THREE.Mesh(new THREE.BoxGeometry(span * 1.96, 0.24, 2.28), cyanGlowMat);
      stripTop.position.set(0, gH + 0.44, 0);
      const stripBot = new THREE.Mesh(new THREE.BoxGeometry(span * 1.96, 0.24, 2.28), magentaGlowMat);
      stripBot.position.set(0, gH - 2.32, 0);
      stripTop.userData.disposeGeo = true;
      stripBot.userData.disposeGeo = true;
      stripTop.userData.disposeMat = true;
      stripBot.userData.disposeMat = true;
      gantryGrp.add(stripTop, stripBot);

      gantryGrp.position.set(sf.x, sf.y, sf.z);
      gantryGrp.rotation.y = sfYaw;
      worldGroup.add(gantryGrp);

      // Multi-Tier Spectator Grandstands on East Skyline Side (-rx -> +X) flanking Start/Finish Straight
      for (let gIdx = 0; gIdx < 3; gIdx++) {
        const gsU = (0.004 + gIdx * 0.015) % 1.0;
        const gs = samples[Math.floor(gsU * nS) % nS];
        const gYaw = Math.atan2(gs.tx, gs.tz);
        const stand = new THREE.Group();
        const standLat = -(roadW + 17.5);
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(11.0, 14.0, 29.0), concreteMat);
        plinth.position.set(-3.2, -6.8, 0);
        plinth.userData.disposeGeo = true;
        stand.add(plinth);
        for (let tier = 0; tier < 4; tier++) {
          const deck = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.15, 28), concreteMat);
          deck.position.set(-tier * 2.1, tier * 1.25 + 0.6, 0);
          deck.userData.disposeGeo = true;
          stand.add(deck);
        }
        for (const cz of [-12.5, 0, 12.5]) {
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, 8.0, 0.55), steelMat);
          col.position.set(-7.2, 4.0, cz);
          col.userData.disposeGeo = true;
          stand.add(col);
        }
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.45, 29.5), steelMat);
        canopy.position.set(-3.4, 7.8, 0);
        canopy.rotation.z = 0.12;
        canopy.userData.disposeGeo = true;
        const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.44, 29.0), gIdx % 2 === 0 ? cyanGlowMat : magentaGlowMat);
        fascia.position.set(1.55, 8.2, 0);
        fascia.userData.disposeGeo = true;
        stand.add(canopy, fascia);

        const sx = gs.x + gs.rx * standLat;
        const sz = gs.z + gs.rz * standLat;
        stand.position.set(sx, gs.y - 0.15, sz);
        stand.rotation.y = gYaw;
        worldGroup.add(stand);
      }

      // Dedicated Dark Reflective Harbor Bay Water Basin right beside the West (-X) Coastal Boulevard & underneath Bay Bridge
      const bayWaterMat = new THREE.MeshStandardMaterial({
        color: 0x051022,
        normalMap: pbr.waterNormal,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughness: 0.13,
        metalness: 0.42,
        envMapIntensity: 1.35,
      });
      const bayWater = new THREE.Mesh(new THREE.PlaneGeometry(450, 1290), bayWaterMat);
      bayWater.rotation.x = -Math.PI * 0.5;
      bayWater.position.set(-240, 0.62, 405);
      bayWater.userData.disposeGeo = true;
      bayWater.userData.disposeMat = true;
      worldGroup.add(bayWater);

      // Concrete Harborfront Seawall Bulkhead & Glowing Cyan Promenade Trim along x = -16.8
      const seawall = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.8, 620), concreteMat);
      seawall.position.set(-16.8, 0.1, 130);
      seawall.userData.disposeGeo = true;
      const seawallTrim = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 618), cyanGlowMat);
      seawallTrim.position.set(-18.9, 2.25, 130);
      seawallTrim.userData.disposeGeo = true;
      worldGroup.add(seawall, seawallTrim);

      // Holographic Rooftop & Waterfront Billboards ("APEX HORIZON") framed cleanly in the Harborfront Skyline sightline
      const holoBuilder = window.ApexTextures && window.ApexTextures.buildHologramBillboardCanvas;
      if (typeof holoBuilder === "function") {
        const holoSpecs = [
          { x: 52, y: 24, z: 75, w: 32, h: 15, ry: -Math.PI * 0.36, title: "APEX HORIZON", sub: "HARBORFRONT GRAND PRIX", col: "#00f0ff" },
          { x: 54, y: 28, z: 205, w: 34, h: 16, ry: -Math.PI * 0.38, title: "APEX HORIZON", sub: "NEON CANYON · 5.0 KM", col: "#ff0055" },
          { x: 50, y: 26, z: 335, w: 32, h: 15, ry: -Math.PI * 0.34, title: "APEX HORIZON", sub: "BAY SUSPENSION EXPRESS", col: "#00f0ff" },
          { x: 86, y: 112, z: 145, w: 48, h: 23, ry: -Math.PI * 0.44, title: "APEX HORIZON", sub: "TWILIGHT METROPOLIS", col: "#00f0ff" },
        ];
        for (let hi = 0; hi < holoSpecs.length; hi++) {
          const hs = holoSpecs[hi];
          const c = holoBuilder(hs.title, hs.sub, hs.col);
          const tex = new THREE.CanvasTexture(c);
          if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
          const hMat = new THREE.MeshStandardMaterial({
            map: tex,
            emissive: 0xffffff,
            emissiveMap: tex,
            emissiveIntensity: 1.28,
            roughness: 0.25,
            transparent: true,
            opacity: 0.94,
            side: THREE.DoubleSide,
            toneMapped: true,
          });
          glowMaterials.push(hMat);
          const board = new THREE.Mesh(new THREE.PlaneGeometry(hs.w, hs.h), hMat);
          board.position.set(hs.x, hs.y + hs.h * 0.5, hs.z);
          board.rotation.y = hs.ry;
          board.userData.disposeGeo = true;
          board.userData.disposeMat = true;
          worldGroup.add(board);
        }
      }
    }

    // 2. CANYON CLIFFSIDE VIADUCT (Main Route u = 0.275 .. 0.425) + Illuminated Split-Route Chevron Gates
    {
      const cliffMatrices = [];
      const bracketMatrices = [];
      const beaconMatrices = [];
      const uStart = Math.floor(0.275 * nS);
      const uEnd = Math.floor(0.425 * nS);

      for (let i = uStart; i <= uEnd; i += 2) {
        const s = samples[i % nS];
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);

        // Outer terraced red-sandstone cliff wall (-rx) carved dramatically beside the viaduct
        if (i % 4 === 0) {
          const cliffLat = -(roadW + 24);
          const hCliff = 34 + ((i * 7) % 18);
          _v1.set(s.x + s.rx * cliffLat, s.y + hCliff * 0.22 - 8, s.z + s.rz * cliffLat);
          _v2.set(26, hCliff, 36);
          _m1.compose(_v1, _q1, _v2);
          cliffMatrices.push(_m1.clone());

          // Upper stepped sandstone terrace
          const upperLat = -(roadW + 44);
          _v1.set(s.x + s.rx * upperLat, s.y + hCliff * 0.58 - 6, s.z + s.rz * upperLat);
          _v2.set(28, hCliff * 0.72, 34);
          _m1.compose(_v1, _q1, _v2);
          cliffMatrices.push(_m1.clone());
        }

        // Cantilevered concrete viaduct brackets & glowing amber hazard beacons overlooking the harbor (+rx)
        if (!(track.isRailOpenAt && track.isRailOpenAt(s.u, 1))) {
          const harborLat = roadW + 2.2;
          _v1.set(s.x + s.rx * harborLat, s.y - 4.2, s.z + s.rz * harborLat);
          _v2.set(2.4, 8.8, 1.35);
          _m1.compose(_v1, _q1, _v2);
          bracketMatrices.push(_m1.clone());

          _v1.set(s.x + s.rx * (roadW + 2.45), s.y + 1.42, s.z + s.rz * (roadW + 2.45));
          _v2.set(0.42, 0.42, 0.42);
          _m1.compose(_v1, _q1, _v2);
          beaconMatrices.push(_m1.clone());
        }
      }

      // Sculpted tapered & stratified sandstone mesa buttress geometry (reused across cliff viaduct & switchbacks)
      const createMesaCliffGeo = () => {
        const g = new THREE.CylinderGeometry(0.46, 0.72, 1.0, 7, 3);
        const pos = g.attributes.position;
        for (let vi = 0; vi < pos.count; vi++) {
          const vx = pos.getX(vi);
          const vy = pos.getY(vi);
          const vz = pos.getZ(vi);
          const strataStep = 1.0 + Math.sin((vy + 0.5) * Math.PI * 3.0) * 0.11;
          const facetJitter = 1.0 + Math.sin(Math.atan2(vz, vx) * 3.0 + vy * 4.2) * 0.12;
          pos.setXYZ(vi, vx * strataStep * facetJitter, vy, vz * strataStep * facetJitter);
        }
        g.computeVertexNormals();
        return g;
      };

      if (cliffMatrices.length > 0) {
        const cGeo = createMesaCliffGeo();
        const cMesh = new THREE.InstancedMesh(cGeo, sandstoneMat, cliffMatrices.length);
        for (let k = 0; k < cliffMatrices.length; k++) cMesh.setMatrixAt(k, cliffMatrices[k]);
        cMesh.instanceMatrix.needsUpdate = true;
        cMesh.computeBoundingSphere();
        cMesh.userData.disposeGeo = true;
        cMesh.userData.disposeMat = true;
        worldGroup.add(cMesh);
      }
      if (bracketMatrices.length > 0) {
        const bGeo = new THREE.BoxGeometry(1, 1, 1);
        const bMesh = new THREE.InstancedMesh(bGeo, concreteMat, bracketMatrices.length);
        for (let k = 0; k < bracketMatrices.length; k++) bMesh.setMatrixAt(k, bracketMatrices[k]);
        bMesh.instanceMatrix.needsUpdate = true;
        bMesh.computeBoundingSphere();
        bMesh.userData.disposeGeo = true;
        worldGroup.add(bMesh);
      }
      if (beaconMatrices.length > 0) {
        const hGeo = new THREE.OctahedronGeometry(0.65, 0);
        const hMesh = new THREE.InstancedMesh(hGeo, amberGlowMat, beaconMatrices.length);
        for (let k = 0; k < beaconMatrices.length; k++) hMesh.setMatrixAt(k, beaconMatrices[k]);
        hMesh.instanceMatrix.needsUpdate = true;
        hMesh.computeBoundingSphere();
        hMesh.userData.disposeGeo = true;
        hMesh.userData.disposeMat = true;
        worldGroup.add(hMesh);
      }

      // Illuminated Cyan & Amber Split-Route Chevron Gates framing Diverge (u=0.270) and Merge (u=0.429)
      const splitGateFracs = [0.270, 0.429];
      const chevGateMatricesCyan = [];
      const chevGateMatricesAmber = [];
      for (let gi = 0; gi < splitGateFracs.length; gi++) {
        const gs = samples[Math.floor(splitGateFracs[gi] * nS) % nS];
        const yaw = Math.atan2(gs.tx, gs.tz);
        _q1.setFromAxisAngle(_up, yaw);
        // Overhead dual-color chevron indicator slats
        for (let si = -3; si <= 3; si++) {
          const lat = si * 2.8;
          _v1.set(gs.x + gs.rx * lat, gs.y + 8.6, gs.z + gs.rz * lat);
          _v2.set(1.65, 0.65, 0.35);
          _m1.compose(_v1, _q1, _v2);
          if (si >= 0) chevGateMatricesCyan.push(_m1.clone());
          else chevGateMatricesAmber.push(_m1.clone());
        }
        addGateArch(gs, roadW, 9.6, gi === 0 ? 0x00f0ff : 0xf59e0b, 4.6);
      }
      if (chevGateMatricesCyan.length > 0) {
        const cgGeo = new THREE.BoxGeometry(1, 1, 1);
        const cgC = new THREE.InstancedMesh(cgGeo, cyanGlowMat, chevGateMatricesCyan.length);
        for (let k = 0; k < chevGateMatricesCyan.length; k++) cgC.setMatrixAt(k, chevGateMatricesCyan[k]);
        cgC.instanceMatrix.needsUpdate = true;
        cgC.computeBoundingSphere();
        cgC.userData.disposeGeo = true;
        worldGroup.add(cgC);
      }
      if (chevGateMatricesAmber.length > 0) {
        const cgGeo2 = new THREE.BoxGeometry(1, 1, 1);
        const cgA = new THREE.InstancedMesh(cgGeo2, amberGlowMat, chevGateMatricesAmber.length);
        for (let k = 0; k < chevGateMatricesAmber.length; k++) cgA.setMatrixAt(k, chevGateMatricesAmber[k]);
        cgA.instanceMatrix.needsUpdate = true;
        cgA.computeBoundingSphere();
        cgA.userData.disposeGeo = true;
        worldGroup.add(cgA);
      }
    }

    // 3. RED-ROCK CANYON SWITCHBACKS (u = 0.44 .. 0.68) — Layered Red-Orange Sandstone Walls, Steel Rockfall Netting & Reflector Chevrons
    {
      const wallMatrices = [];
      const netMatrices = [];
      const reflMatrices = [];
      const uStart = Math.floor(0.44 * nS);
      const uEnd = Math.floor(0.68 * nS);

      for (let i = uStart; i <= uEnd; i += 3) {
        const s = samples[i % nS];
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);

        for (const side of [-1, 1]) {
          // Layered red-orange sandstone canyon walls framing both flanks of the switchbacks
          const latWall = (roadW + 22 + ((i * 5 + (side > 0 ? 3 : 1)) % 10)) * side;
          const hWall = 26 + ((i * 11 + (side > 0 ? 7 : 2)) % 22);
          _v1.set(s.x + s.rx * latWall, s.y + hWall * 0.34 - 5.5, s.z + s.rz * latWall);
          _v2.set(22, hWall, 32);
          _m1.compose(_v1, _q1, _v2);
          wallMatrices.push(_m1.clone());

          // Steel rockfall netting panels anchored against steep lower canyon walls
          if (i % 6 === 0) {
            const netLat = (roadW + 11.2) * side;
            _v1.set(s.x + s.rx * netLat, s.y + 4.8, s.z + s.rz * netLat);
            _q2.setFromAxisAngle(_up, yaw);
            _v2.set(0.35, 8.6, 16.0);
            _m1.compose(_v1, _q2, _v2);
            netMatrices.push(_m1.clone());
          }

          // Crisp amber reflector chevron posts lining tight switchback edges
          if (i % 3 === 0) {
            const rLat = (roadW + 2.55) * side;
            _v1.set(s.x + s.rx * rLat, s.y + 1.55, s.z + s.rz * rLat);
            _v2.set(0.18, 0.95, 1.55);
            _m1.compose(_v1, _q1, _v2);
            reflMatrices.push(_m1.clone());
          }
        }
      }

      if (wallMatrices.length > 0) {
        const wGeo = new THREE.CylinderGeometry(0.48, 0.78, 1.0, 7, 3);
        const wPos = wGeo.attributes.position;
        for (let vi = 0; vi < wPos.count; vi++) {
          const vx = wPos.getX(vi);
          const vy = wPos.getY(vi);
          const vz = wPos.getZ(vi);
          const strata = 1.0 + Math.sin((vy + 0.5) * Math.PI * 3.5) * 0.12;
          const crag = 1.0 + Math.cos(Math.atan2(vz, vx) * 3.0 - vy * 3.6) * 0.13;
          wPos.setXYZ(vi, vx * strata * crag, vy, vz * strata * crag);
        }
        wGeo.computeVertexNormals();
        const wMesh = new THREE.InstancedMesh(wGeo, sandstoneMat, wallMatrices.length);
        for (let k = 0; k < wallMatrices.length; k++) wMesh.setMatrixAt(k, wallMatrices[k]);
        wMesh.instanceMatrix.needsUpdate = true;
        wMesh.computeBoundingSphere();
        wMesh.userData.disposeGeo = true;
        worldGroup.add(wMesh);
      }
      if (netMatrices.length > 0) {
        const netMat = new THREE.MeshStandardMaterial({
          color: 0x475569,
          map: pbr.metalDeckAlbedo,
          roughness: 0.65,
          metalness: 0.78,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
        });
        const nGeo = new THREE.BoxGeometry(1, 1, 1);
        const nMesh = new THREE.InstancedMesh(nGeo, netMat, netMatrices.length);
        for (let k = 0; k < netMatrices.length; k++) nMesh.setMatrixAt(k, netMatrices[k]);
        nMesh.instanceMatrix.needsUpdate = true;
        nMesh.computeBoundingSphere();
        nMesh.userData.disposeGeo = true;
        nMesh.userData.disposeMat = true;
        worldGroup.add(nMesh);
      }
      if (reflMatrices.length > 0) {
        const rGeo = new THREE.BoxGeometry(1, 1, 1);
        const rMesh = new THREE.InstancedMesh(rGeo, amberGlowMat, reflMatrices.length);
        for (let k = 0; k < reflMatrices.length; k++) rMesh.setMatrixAt(k, reflMatrices[k]);
        rMesh.instanceMatrix.needsUpdate = true;
        rMesh.computeBoundingSphere();
        rMesh.userData.disposeGeo = true;
        worldGroup.add(rMesh);
      }
    }

    // 4. NEON ENTERTAINMENT & EXPRESSWAY INTERCHANGE (u = 0.70 .. 0.90) — Storefront Awnings, Vertical Neon Kanji/Synthwave Signs & Instanced Directional Gantries
    {
      const awningCyanMatrices = [];
      const awningMagMatrices = [];
      const storefrontBodyMatrices = [];
      const dirGantryPillarMatrices = [];
      const dirGantryBeamMatrices = [];
      const uStart = Math.floor(0.70 * nS);
      const uEnd = Math.floor(0.90 * nS);

      // Build 4 distinct procedural vertical neon kanji / synthwave sign materials
      const neonSignBuilder = window.ApexTextures && window.ApexTextures.buildNeonSignCanvas;
      const signMats = [];
      if (typeof neonSignBuilder === "function") {
        const signDefs = [
          ["高速湾岸", "NEON BAY", "#ff0055"],
          ["電脳峡谷", "CANYON", "#00f0ff"],
          ["夜間特急", "EXPRESS", "#f59e0b"],
          ["地平線極", "APEX GP", "#ff0055"],
        ];
        for (let si = 0; si < signDefs.length; si++) {
          const [gl, lbl, col] = signDefs[si];
          const tex = new THREE.CanvasTexture(neonSignBuilder(gl, lbl, col));
          if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
          const sm = new THREE.MeshStandardMaterial({
            map: tex,
            emissive: 0xffffff,
            emissiveMap: tex,
            emissiveIntensity: 1.32,
            roughness: 0.25,
            side: THREE.DoubleSide,
            toneMapped: true,
          });
          glowMaterials.push(sm);
          signMats.push(sm);
        }
      }
      const signMatricesByVariant = signMats.map(() => []);

      for (let i = uStart; i <= uEnd; i += 4) {
        const s = samples[i % nS];
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);

        for (const side of [-1, 1]) {
          // Entertainment corridor urban storefront blocks flanking the elevated expressway
          const bLat = (roadW + 17.5) * side;
          const bH = 22 + ((i * 7 + (side > 0 ? 5 : 2)) % 14);
          _v1.set(s.x + s.rx * bLat, s.y - 6.0 + bH * 0.5, s.z + s.rz * bLat);
          _v2.set(14.0, bH, 24.0);
          _m1.compose(_v1, _q1, _v2);
          storefrontBodyMatrices.push(_m1.clone());

          // Glowing cyan & magenta storefront awnings facing the expressway deck
          const awLat = (roadW + 10.2) * side;
          _v1.set(s.x + s.rx * awLat, s.y + 3.6, s.z + s.rz * awLat);
          _v2.set(1.6, 0.55, 16.5);
          _m1.compose(_v1, _q1, _v2);
          if ((i + (side > 0 ? 1 : 0)) % 2 === 0) awningCyanMatrices.push(_m1.clone());
          else awningMagMatrices.push(_m1.clone());

          // Vertical neon kanji / synthwave blade signage projecting out toward oncoming expressway drivers
          if (i % 8 === 0 && signMats.length > 0) {
            const vIdx = ((i >> 3) + (side > 0 ? 1 : 0)) % signMats.length;
            const signLat = (roadW + 7.6) * side;
            _v1.set(s.x + s.rx * signLat, s.y + 9.2, s.z + s.rz * signLat);
            _q2.setFromAxisAngle(_up, yaw + (side > 0 ? 0.16 : -0.16));
            _v2.set(3.9, 9.6, 0.42);
            _m1.compose(_v1, _q2, _v2);
            signMatricesByVariant[vIdx].push(_m1.clone());
          }
        }

        // Batched overhead directional highway gantry frames along the expressway interchange
        if (i % 16 === 0) {
          for (const side of [-1, 1]) {
            const pLat = (roadW + 2.4) * side;
            _v1.set(s.x + s.rx * pLat, s.y + 4.8, s.z + s.rz * pLat);
            _v2.set(0.68, 9.8, 0.68);
            _m1.compose(_v1, _q1, _v2);
            dirGantryPillarMatrices.push(_m1.clone());
          }
          _v1.set(s.x, s.y + 9.6, s.z);
          _v2.set((roadW + 2.8) * 2, 1.15, 0.92);
          _m1.compose(_v1, _q1, _v2);
          dirGantryBeamMatrices.push(_m1.clone());
        }
      }

      if (storefrontBodyMatrices.length > 0) {
        const sfGeo = new THREE.BoxGeometry(1, 1, 1);
        const sfMat = new THREE.MeshStandardMaterial({
          color: 0x1a2234,
          map: pbr.facadeAlbedo,
          emissive: 0x94a3b8,
          emissiveMap: pbr.facadeEmissive,
          emissiveIntensity: 0.75,
          roughness: 0.68,
          metalness: 0.32,
          envMapIntensity: 0.55,
        });
        const sfMesh = new THREE.InstancedMesh(sfGeo, sfMat, storefrontBodyMatrices.length);
        for (let k = 0; k < storefrontBodyMatrices.length; k++) sfMesh.setMatrixAt(k, storefrontBodyMatrices[k]);
        sfMesh.instanceMatrix.needsUpdate = true;
        sfMesh.computeBoundingSphere();
        sfMesh.userData.disposeGeo = true;
        sfMesh.userData.disposeMat = true;
        worldGroup.add(sfMesh);
      }
      if (awningCyanMatrices.length > 0) {
        const awGeo = new THREE.BoxGeometry(1, 1, 1);
        const awC = new THREE.InstancedMesh(awGeo, cyanGlowMat, awningCyanMatrices.length);
        for (let k = 0; k < awningCyanMatrices.length; k++) awC.setMatrixAt(k, awningCyanMatrices[k]);
        awC.instanceMatrix.needsUpdate = true;
        awC.computeBoundingSphere();
        awC.userData.disposeGeo = true;
        worldGroup.add(awC);
      }
      if (awningMagMatrices.length > 0) {
        const awGeo2 = new THREE.BoxGeometry(1, 1, 1);
        const awM = new THREE.InstancedMesh(awGeo2, magentaGlowMat, awningMagMatrices.length);
        for (let k = 0; k < awningMagMatrices.length; k++) awM.setMatrixAt(k, awningMagMatrices[k]);
        awM.instanceMatrix.needsUpdate = true;
        awM.computeBoundingSphere();
        awM.userData.disposeGeo = true;
        worldGroup.add(awM);
      }
      for (let vIdx = 0; vIdx < signMats.length; vIdx++) {
        const mats = signMatricesByVariant[vIdx];
        if (!mats.length) continue;
        const sGeo = new THREE.BoxGeometry(1, 1, 1);
        const sMesh = new THREE.InstancedMesh(sGeo, signMats[vIdx], mats.length);
        for (let k = 0; k < mats.length; k++) sMesh.setMatrixAt(k, mats[k]);
        sMesh.instanceMatrix.needsUpdate = true;
        sMesh.computeBoundingSphere();
        sMesh.userData.disposeGeo = true;
        sMesh.userData.disposeMat = true;
        worldGroup.add(sMesh);
      }
      if (dirGantryPillarMatrices.length > 0) {
        const gpGeo = new THREE.BoxGeometry(1, 1, 1);
        const gpMesh = new THREE.InstancedMesh(gpGeo, steelMat, dirGantryPillarMatrices.length);
        for (let k = 0; k < dirGantryPillarMatrices.length; k++) gpMesh.setMatrixAt(k, dirGantryPillarMatrices[k]);
        gpMesh.instanceMatrix.needsUpdate = true;
        gpMesh.computeBoundingSphere();
        gpMesh.userData.disposeGeo = true;
        worldGroup.add(gpMesh);
      }
      if (dirGantryBeamMatrices.length > 0) {
        const gbGeo = new THREE.BoxGeometry(1, 1, 1);
        const gbMesh = new THREE.InstancedMesh(gbGeo, steelMat, dirGantryBeamMatrices.length);
        for (let k = 0; k < dirGantryBeamMatrices.length; k++) gbMesh.setMatrixAt(k, dirGantryBeamMatrices[k]);
        gbMesh.instanceMatrix.needsUpdate = true;
        gbMesh.computeBoundingSphere();
        gbMesh.userData.disposeGeo = true;
        worldGroup.add(gbMesh);
      }
    }
  }

  // Session 15 — Map 3: Tokyo Rain-Slicked Expressway & Shibuya Loop Signature Landmarks & Batched Instanced Set-Pieces
  function buildTokyoSetPieces(track, roadW, samples, resolveGroundY) {
    const nS = samples.length;
    const sampleAtU = (u) => {
      const idx = (((Math.round(((u % 1) + 1) % 1 * nS)) % nS) + nS) % nS;
      return samples[idx];
    };

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b485c,
      map: pbr.metalDeckAlbedo,
      normalMap: pbr.metalDeckNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.metalDeckRoughness,
      metalness: 0.72,
      roughness: 0.44,
      envMapIntensity: 0.62,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      map: pbr.tokyoAcousticAlbedo || pbr.metalDeckAlbedo,
      roughness: 0.76,
      metalness: 0.14,
      envMapIntensity: 0.48,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.48,
      roughness: 0.22,
      toneMapped: true,
    });
    const crimsonGlowMat = new THREE.MeshStandardMaterial({
      color: 0xff2a5f,
      emissive: 0xff2a5f,
      emissiveIntensity: 1.46,
      roughness: 0.22,
      toneMapped: true,
    });
    const goldGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.44,
      roughness: 0.22,
      toneMapped: true,
    });
    const etcPurpleMat = new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0xa855f7,
      emissiveIntensity: 1.42,
      roughness: 0.22,
      toneMapped: true,
    });
    const tokyoTowerRedMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0x991b1b,
      emissiveIntensity: 0.35,
      roughness: 0.46,
      metalness: 0.52,
      envMapIntensity: 0.55,
      toneMapped: true,
    });
    const tokyoTowerWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      emissive: 0x475569,
      emissiveIntensity: 0.22,
      roughness: 0.42,
      metalness: 0.45,
      envMapIntensity: 0.58,
      toneMapped: true,
    });
    const tokyoBuildingMat = new THREE.MeshStandardMaterial({
      color: 0x8ea2be,
      map: pbr.tokyoFacadeAlbedo || pbr.facadeAlbedo,
      normalMap: pbr.tokyoFacadeNormal || pbr.facadeNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.tokyoFacadeRoughness || pbr.facadeRoughness,
      emissive: 0xffffff,
      emissiveMap: pbr.tokyoFacadeEmissive || pbr.facadeEmissive,
      emissiveIntensity: 1.12,
      roughness: 0.46,
      metalness: 0.48,
      envMapIntensity: 0.62,
      toneMapped: true,
    });
    glowMaterials.push(cyanGlowMat, crimsonGlowMat, goldGlowMat, etcPurpleMat);

    // 1. SHIBUYA CROSSING & NEON CANYON START / FINISH STRAIGHT (u = 0.96..1.00 & 0.00..0.105)
    {
      const s0 = sampleAtU(0.0);
      const yaw0 = Math.atan2(s0.tx, s0.tz);

      // Overhead Illuminated Start / Finish Steel Truss Gantry ("APEX HORIZON")
      const gantryGrp = new THREE.Group();
      const span = (roadW + 3.4) * 2;
      const gH = 10.6;
      for (const side of [-1, 1]) {
        const tower = new THREE.Mesh(new THREE.BoxGeometry(1.45, gH, 1.85), steelMat);
        tower.position.set(side * (roadW + 3.4), gH * 0.5, 0);
        tower.userData.disposeGeo = true;
        if (side === -1) tower.userData.disposeMat = true;
        const accentStrip = new THREE.Mesh(new THREE.BoxGeometry(0.26, gH - 1.4, 1.98), side < 0 ? cyanGlowMat : crimsonGlowMat);
        accentStrip.position.set(side * (roadW + 2.75), gH * 0.5, 0);
        accentStrip.userData.disposeGeo = true;
        if (side === -1) accentStrip.userData.disposeMat = true;
        else accentStrip.userData.disposeMat = true;
        gantryGrp.add(tower, accentStrip);
      }
      const trussTop = new THREE.Mesh(new THREE.BoxGeometry(span + 1.8, 0.78, 1.75), steelMat);
      trussTop.position.set(0, gH + 0.2, 0);
      const trussBot = new THREE.Mesh(new THREE.BoxGeometry(span + 1.2, 0.48, 1.45), steelMat);
      trussBot.position.set(0, gH - 2.35, 0);
      trussTop.userData.disposeGeo = true;
      trussBot.userData.disposeGeo = true;
      gantryGrp.add(trussTop, trussBot);

      const bannerBuilder = window.ApexTextures && window.ApexTextures.buildApexBannerCanvas;
      if (typeof bannerBuilder === "function") {
        const bTex = new THREE.CanvasTexture(bannerBuilder("APEX HORIZON", "SHIBUYA SHUTO EXPRESSWAY · 5.0 KM"));
        if (THREE.SRGBColorSpace) bTex.colorSpace = THREE.SRGBColorSpace;
        const bMat = new THREE.MeshStandardMaterial({
          map: bTex,
          emissive: 0xffffff,
          emissiveMap: bTex,
          emissiveIntensity: 1.38,
          roughness: 0.25,
          side: THREE.DoubleSide,
          toneMapped: true,
        });
        glowMaterials.push(bMat);
        const board = new THREE.Mesh(new THREE.BoxGeometry(span - 2.4, 2.25, 0.28), bMat);
        board.position.set(0, gH - 1.15, 0);
        board.userData.disposeGeo = true;
        board.userData.disposeMat = true;
        gantryGrp.add(board);
      }
      gantryGrp.position.set(s0.x, s0.y, s0.z);
      gantryGrp.rotation.y = yaw0;
      worldGroup.add(gantryGrp);

      // Shibuya Scramble Zebra & Diagonal Pedestrian Crosswalk Markings flush on the rain-slicked avenue
      const crosswalkMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.36,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const cwMatrices = [];
      const cwUList = [0.008, 0.042, 0.078];
      for (let ci = 0; ci < cwUList.length; ci++) {
        const cs = sampleAtU(cwUList[ci]);
        const cYaw = Math.atan2(cs.tx, cs.tz);
        _q1.setFromAxisAngle(_up, cYaw);
        for (let st = -5; st <= 5; st++) {
          const lat = st * 1.68;
          _v1.set(cs.x + cs.rx * lat, cs.y + 0.032, cs.z + cs.rz * lat);
          _v2.set(0.88, 0.02, 5.2);
          _m1.compose(_v1, _q1, _v2);
          cwMatrices.push(_m1.clone());
        }
        // Signature Shibuya diagonal scramble stripes at primary crossing (u = 0.042)
        if (ci === 1) {
          _q2.setFromAxisAngle(_up, cYaw + Math.PI * 0.24);
          for (let ds = -4; ds <= 4; ds++) {
            const along = ds * 2.1;
            _v1.set(cs.x + cs.tx * along + cs.rx * (ds * 1.15), cs.y + 0.034, cs.z + cs.tz * along + cs.rz * (ds * 1.15));
            _v2.set(0.76, 0.02, 4.4);
            _m1.compose(_v1, _q2, _v2);
            cwMatrices.push(_m1.clone());
          }
        }
      }
      if (cwMatrices.length > 0) {
        const cwGeo = new THREE.BoxGeometry(1, 1, 1);
        const cwMesh = new THREE.InstancedMesh(cwGeo, crosswalkMat, cwMatrices.length);
        for (let k = 0; k < cwMatrices.length; k++) cwMesh.setMatrixAt(k, cwMatrices[k]);
        cwMesh.instanceMatrix.needsUpdate = true;
        cwMesh.computeBoundingSphere();
        cwMesh.userData.disposeGeo = true;
        cwMesh.userData.disposeMat = true;
        worldGroup.add(cwMesh);
      }

      // Shibuya Spectator Grandstands flanking the Start/Finish straight
      const standMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        map: pbr.metalDeckAlbedo,
        roughness: 0.62,
        metalness: 0.35,
      });
      const standU = [0.012, 0.032, 0.056];
      for (let gi = 0; gi < standU.length; gi++) {
        const gs = sampleAtU(standU[gi]);
        const gYaw = Math.atan2(gs.tx, gs.tz);
        for (const side of [-1, 1]) {
          const stGrp = new THREE.Group();
          for (let tier = 0; tier < 3; tier++) {
            const bench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.0, 26.0), standMat);
            bench.position.set(side * (tier * 2.1), 0.7 + tier * 1.15, 0);
            bench.userData.disposeGeo = true;
            if (gi === 0 && side === -1 && tier === 0) bench.userData.disposeMat = true;
            stGrp.add(bench);
          }
          const canopy = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.38, 27.0), steelMat);
          canopy.position.set(side * 2.2, 6.2, 0);
          canopy.userData.disposeGeo = true;
          const rim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 27.0), side < 0 ? cyanGlowMat : goldGlowMat);
          rim.position.set(-side * 1.4, 6.0, 0);
          rim.userData.disposeGeo = true;
          stGrp.add(canopy, rim);
          const sLat = (roadW + 8.6) * side;
          stGrp.position.set(gs.x + gs.rx * sLat, gs.y - 0.1, gs.z + gs.rz * sLat);
          stGrp.rotation.y = gYaw;
          worldGroup.add(stGrp);
        }
      }

      // Towering Shibuya Commercial Buildings, Glowing Storefront Windows & Vertical Neon Kanji Signs (InstancedMesh)
      const shibuyaBuildingMats = [];
      const storefrontCyanMats = [];
      const storefrontCrimMats = [];
      const storefrontGoldMats = [];
      const neonSignBuilder = window.ApexTextures && window.ApexTextures.buildNeonSignCanvas;
      const tokyoSignMats = [];
      if (typeof neonSignBuilder === "function") {
        const kanjiDefs = [
          ["渋谷横断", "SHIBUYA", "#00f0ff"],
          ["首都高速", "SHUTO C1", "#ff2a5f"],
          ["東京湾岸", "BAYSHORE", "#f59e0b"],
          ["銀座特急", "GINZA EX", "#00f0ff"],
          ["大黒埠頭", "DAIKOKU", "#ff2a5f"],
          ["夜間疾走", "MIDNIGHT", "#f59e0b"],
        ];
        for (let si = 0; si < kanjiDefs.length; si++) {
          const [gl, lbl, col] = kanjiDefs[si];
          const tex = new THREE.CanvasTexture(neonSignBuilder(gl, lbl, col));
          if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
          const sm = new THREE.MeshStandardMaterial({
            map: tex,
            emissive: 0xffffff,
            emissiveMap: tex,
            emissiveIntensity: 1.46,
            roughness: 0.24,
            side: THREE.DoubleSide,
            toneMapped: true,
          });
          glowMaterials.push(sm);
          tokyoSignMats.push(sm);
        }
      }
      const signMatricesByVariant = tokyoSignMats.map(() => []);

      const neonCorridorSlices = [
        [0.00, 0.105, 3],
        [0.48, 0.56, 4],
        [0.625, 0.68, 4],
        [0.915, 0.995, 4],
      ];
      const storefrontCanopyMats = [];
      for (let rIdx = 0; rIdx < neonCorridorSlices.length; rIdx++) {
        const [uA, uB, stepIdx] = neonCorridorSlices[rIdx];
        const iStart = Math.floor(uA * nS);
        const iEnd = Math.floor(uB * nS);
        for (let i = iStart; i <= iEnd; i += stepIdx) {
          const s = samples[i % nS];
          const yaw = Math.atan2(s.tx, s.tz);
          _q1.setFromAxisAngle(_up, yaw);

          for (const side of [-1, 1]) {
            const bLat = (roadW + 25.5) * side;
            const bH = 38 + ((i * 11 + (side > 0 ? 7 : 3)) % 46);
            const bW = 18 + ((i * 5) % 8);
            const bD = 22 + ((i * 3) % 8);
            _v1.set(s.x + s.rx * bLat, s.y - 4.0 + bH * 0.5, s.z + s.rz * bLat);
            _v2.set(bW, bH, bD);
            _m1.compose(_v1, _q1, _v2);
            shibuyaBuildingMats.push(_m1.clone());

            // Sleek architectural storefront steel canopy + slim neon awning strip (zero blocky neon rectangles)
            const sfLat = (roadW + 15.2) * side;
            _v1.set(s.x + s.rx * sfLat, s.y + 4.8, s.z + s.rz * sfLat);
            _v2.set(2.2, 0.42, 16.5);
            _m1.compose(_v1, _q1, _v2);
            storefrontCanopyMats.push(_m1.clone());

            const trimLat = (roadW + 14.05) * side;
            _v1.set(s.x + s.rx * trimLat, s.y + 4.85, s.z + s.rz * trimLat);
            _v2.set(0.24, 0.28, 16.4);
            _m1.compose(_v1, _q1, _v2);
            const pick = (i + (side > 0 ? 1 : 0)) % 3;
            if (pick === 0) storefrontCyanMats.push(_m1.clone());
            else if (pick === 1) storefrontCrimMats.push(_m1.clone());
            else storefrontGoldMats.push(_m1.clone());

            // Tall glowing vertical neon kanji signs projecting cleanly above the Shibuya & Ginza avenue
            if (i % (stepIdx * 2) === 0 && tokyoSignMats.length > 0) {
              const vIdx = ((i >> 2) + (side > 0 ? 2 : 0)) % tokyoSignMats.length;
              const signLat = (roadW + 11.4) * side;
              _v1.set(s.x + s.rx * signLat, s.y + 12.2 + ((i * 3) % 7), s.z + s.rz * signLat);
              _q2.setFromAxisAngle(_up, yaw + (side > 0 ? 0.14 : -0.14));
              _v2.set(4.1, 11.8, 0.44);
              _m1.compose(_v1, _q2, _v2);
              signMatricesByVariant[vIdx].push(_m1.clone());
            }
          }
        }
      }

      if (shibuyaBuildingMats.length > 0) {
        const sbGeo = new THREE.BoxGeometry(1, 1, 1);
        const uvAttr = sbGeo.attributes.uv;
        for (let ui = 0; ui < uvAttr.count; ui++) {
          uvAttr.setXY(ui, uvAttr.getX(ui) * 1.0, uvAttr.getY(ui) * 2.2);
        }
        const sbMesh = new THREE.InstancedMesh(sbGeo, tokyoBuildingMat, shibuyaBuildingMats.length);
        for (let k = 0; k < shibuyaBuildingMats.length; k++) sbMesh.setMatrixAt(k, shibuyaBuildingMats[k]);
        sbMesh.instanceMatrix.needsUpdate = true;
        sbMesh.computeBoundingSphere();
        sbMesh.userData.disposeGeo = true;
        sbMesh.userData.disposeMat = true;
        worldGroup.add(sbMesh);
      }
      const addGlowInst = (mats, matRef) => {
        if (!mats.length) return;
        const geo = new THREE.BoxGeometry(1, 1, 1);
        const mesh = new THREE.InstancedMesh(geo, matRef, mats.length);
        for (let k = 0; k < mats.length; k++) mesh.setMatrixAt(k, mats[k]);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.userData.disposeGeo = true;
        worldGroup.add(mesh);
      };
      addGlowInst(storefrontCanopyMats, steelMat);
      addGlowInst(storefrontCyanMats, cyanGlowMat);
      addGlowInst(storefrontCrimMats, crimsonGlowMat);
      addGlowInst(storefrontGoldMats, goldGlowMat);

      for (let vIdx = 0; vIdx < tokyoSignMats.length; vIdx++) {
        const mats = signMatricesByVariant[vIdx];
        if (!mats.length) continue;
        const sGeo = new THREE.BoxGeometry(1, 1, 1);
        const sMesh = new THREE.InstancedMesh(sGeo, tokyoSignMats[vIdx], mats.length);
        for (let k = 0; k < mats.length; k++) sMesh.setMatrixAt(k, mats[k]);
        sMesh.instanceMatrix.needsUpdate = true;
        sMesh.computeBoundingSphere();
        sMesh.userData.disposeGeo = true;
        sMesh.userData.disposeMat = true;
        worldGroup.add(sMesh);
      }
    }

    // 2. SPLIT-ROUTE DIVERGE & MERGE ILLUMINATED CYAN / AMBER CHEVRON GATES (u = 0.285 & u = 0.445)
    {
      const chevCyanMats = [];
      const chevAmberMats = [];
      const splitPostMats = [];
      const splitU = [0.278, 0.284, 0.290, 0.438, 0.445, 0.451];
      for (let si = 0; si < splitU.length; si++) {
        const s = sampleAtU(splitU[si]);
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);

        // Right (+rx) side leads into Lower Yamate Underground Tunnel (Cyan), Left (-rx) stays on Upper Shuto Viaduct (Amber)
        const rightOpen = Boolean(track.isRailOpenAt && track.isRailOpenAt(s.u, 1));
        if (!rightOpen) {
          const latCyan = roadW + 1.85;
          _v1.set(s.x + s.rx * latCyan, s.y + 2.4, s.z + s.rz * latCyan);
          _v2.set(0.22, 1.35, 2.2);
          _m1.compose(_v1, _q1, _v2);
          chevCyanMats.push(_m1.clone());
        }

        const latAmber = -(roadW + 1.85);
        _v1.set(s.x + s.rx * latAmber, s.y + 2.4, s.z + s.rz * latAmber);
        _v2.set(0.22, 1.35, 2.2);
        _m1.compose(_v1, _q1, _v2);
        chevAmberMats.push(_m1.clone());

        for (const side of [-1, 1]) {
          if (side === 1 && rightOpen) continue;
          const pLat = (roadW + 2.1) * side;
          _v1.set(s.x + s.rx * pLat, s.y + 1.4, s.z + s.rz * pLat);
          _v2.set(0.28, 2.8, 0.28);
          _m1.compose(_v1, _q1, _v2);
          splitPostMats.push(_m1.clone());
        }
      }
      if (splitPostMats.length > 0) {
        const spGeo = new THREE.BoxGeometry(1, 1, 1);
        const spMesh = new THREE.InstancedMesh(spGeo, steelMat, splitPostMats.length);
        for (let k = 0; k < splitPostMats.length; k++) spMesh.setMatrixAt(k, splitPostMats[k]);
        spMesh.instanceMatrix.needsUpdate = true;
        spMesh.computeBoundingSphere();
        spMesh.userData.disposeGeo = true;
        worldGroup.add(spMesh);
      }
      if (chevCyanMats.length > 0) {
        const ccGeo = new THREE.BoxGeometry(1, 1, 1);
        const ccMesh = new THREE.InstancedMesh(ccGeo, cyanGlowMat, chevCyanMats.length);
        for (let k = 0; k < chevCyanMats.length; k++) ccMesh.setMatrixAt(k, chevCyanMats[k]);
        ccMesh.instanceMatrix.needsUpdate = true;
        ccMesh.computeBoundingSphere();
        ccMesh.userData.disposeGeo = true;
        worldGroup.add(ccMesh);
      }
      if (chevAmberMats.length > 0) {
        const caGeo = new THREE.BoxGeometry(1, 1, 1);
        const caMesh = new THREE.InstancedMesh(caGeo, goldGlowMat, chevAmberMats.length);
        for (let k = 0; k < chevAmberMats.length; k++) caMesh.setMatrixAt(k, chevAmberMats[k]);
        caMesh.instanceMatrix.needsUpdate = true;
        caMesh.computeBoundingSphere();
        caMesh.userData.disposeGeo = true;
        worldGroup.add(caMesh);
      }
    }

    // 3. TOKYO TOWER & GINZA ELEVATED INTERCHANGE (Crimson-and-White Lattice Tower, Elevated Flyover Arches & ETC Toll-Gate Arches)
    {
      // Landmark Crimson-and-White Lattice Tokyo Tower centered heroically along the Ginza Elevated Interchange sightline
      const towerPos = new THREE.Vector3(-105, -0.5, -545);
      const towerGrp = new THREE.Group();
      towerGrp.position.copy(towerPos);

      const redStruts = [];
      const whiteStruts = [];
      const _pA = new THREE.Vector3();
      const _pB = new THREE.Vector3();
      const _mid = new THREE.Vector3();
      const _dir = new THREE.Vector3();
      const _yAxis = new THREE.Vector3(0, 1, 0);
      const pushLattice = (arr, ax, ay, az, bx, by, bz, thick) => {
        _pA.set(ax, ay, az);
        _pB.set(bx, by, bz);
        const len = _pA.distanceTo(_pB);
        if (len < 0.2) return;
        _mid.copy(_pA).add(_pB).multiplyScalar(0.5);
        _dir.copy(_pB).sub(_pA).normalize();
        _q1.setFromUnitVectors(_yAxis, _dir);
        _v2.set(thick, len, thick);
        _m1.compose(_mid, _q1, _v2);
        arr.push(_m1.clone());
      };

      // Tapered 4-leg Eiffel-style crimson-and-white banded lattice tower (7 structural bands up to 132m + spire to 168m)
      const bandHeights = [0, 22, 46, 68, 90, 112, 132];
      const bandRadii = [28, 19.5, 13.0, 9.6, 7.0, 4.8, 2.8];
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let b = 0; b < bandHeights.length - 1; b++) {
        const y0 = bandHeights[b];
        const y1 = bandHeights[b + 1];
        const r0 = bandRadii[b];
        const r1 = bandRadii[b + 1];
        const bucket = b % 2 === 0 ? redStruts : whiteStruts;
        const legThick = Math.max(0.72, 1.85 - b * 0.18);
        const braceThick = Math.max(0.38, 0.85 - b * 0.08);
        for (let ci = 0; ci < 4; ci++) {
          const c0 = corners[ci];
          const c1 = corners[(ci + 1) % 4];
          // Corner leg
          pushLattice(bucket, c0[0] * r0, y0, c0[1] * r0, c0[0] * r1, y1, c0[1] * r1, legThick);
          // Horizontal ring beam
          pushLattice(bucket, c0[0] * r1, y1, c0[1] * r1, c1[0] * r1, y1, c1[1] * r1, braceThick * 1.15);
          // X-bracing diagonals on each face
          pushLattice(bucket, c0[0] * r0, y0, c0[1] * r0, c1[0] * r1, y1, c1[1] * r1, braceThick);
          pushLattice(bucket, c1[0] * r0, y0, c1[1] * r0, c0[0] * r1, y1, c0[1] * r1, braceThick);
        }
      }
      if (redStruts.length > 0) {
        const rsGeo = new THREE.BoxGeometry(1, 1, 1);
        const rsMesh = new THREE.InstancedMesh(rsGeo, tokyoTowerRedMat, redStruts.length);
        for (let k = 0; k < redStruts.length; k++) rsMesh.setMatrixAt(k, redStruts[k]);
        rsMesh.instanceMatrix.needsUpdate = true;
        rsMesh.computeBoundingSphere();
        rsMesh.userData.disposeGeo = true;
        rsMesh.userData.disposeMat = true;
        towerGrp.add(rsMesh);
      }
      if (whiteStruts.length > 0) {
        const wsGeo = new THREE.BoxGeometry(1, 1, 1);
        const wsMesh = new THREE.InstancedMesh(wsGeo, tokyoTowerWhiteMat, whiteStruts.length);
        for (let k = 0; k < whiteStruts.length; k++) wsMesh.setMatrixAt(k, whiteStruts[k]);
        wsMesh.instanceMatrix.needsUpdate = true;
        wsMesh.computeBoundingSphere();
        wsMesh.userData.disposeGeo = true;
        wsMesh.userData.disposeMat = true;
        towerGrp.add(wsMesh);
      }

      // Main Observation Deck (68m), Top Observatory (112m) & Illuminated Spire Antenna (132m..170m)
      const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(23.5, 6.2, 23.5), tokyoTowerWhiteMat);
      mainDeck.position.set(0, 68, 0);
      const mainGlow = new THREE.Mesh(new THREE.BoxGeometry(24.2, 2.2, 24.2), goldGlowMat);
      mainGlow.position.set(0, 68.5, 0);
      const topDeck = new THREE.Mesh(new THREE.BoxGeometry(12.2, 4.6, 12.2), tokyoTowerWhiteMat);
      topDeck.position.set(0, 112, 0);
      const topGlow = new THREE.Mesh(new THREE.BoxGeometry(12.8, 1.65, 12.8), crimsonGlowMat);
      topGlow.position.set(0, 112.4, 0);
      const spireLower = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 2.2, 20, 8), tokyoTowerRedMat);
      spireLower.position.set(0, 142, 0);
      const spireUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 1.1, 18, 8), tokyoTowerWhiteMat);
      spireUpper.position.set(0, 161, 0);
      const spireBeacon = new THREE.Mesh(new THREE.SphereGeometry(1.35, 8, 8), crimsonGlowMat);
      spireBeacon.position.set(0, 171, 0);
      // Warm Landmark Uplight Bands framing the tower shaft (controlled emissive 1.44, toneMapped: true)
      const warmRingA = new THREE.Mesh(new THREE.BoxGeometry(28.5, 0.85, 28.5), goldGlowMat);
      warmRingA.position.set(0, 46, 0);
      const warmRingB = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.72, 15.2), goldGlowMat);
      warmRingB.position.set(0, 90, 0);
      for (const m of [mainDeck, mainGlow, topDeck, topGlow, spireLower, spireUpper, spireBeacon, warmRingA, warmRingB]) {
        m.userData.disposeGeo = true;
      }
      towerGrp.add(mainDeck, mainGlow, topDeck, topGlow, spireLower, spireUpper, spireBeacon, warmRingA, warmRingB);
      worldGroup.add(towerGrp);

      // Sweeping Elevated Ginza Highway Flyover Overpasses crossing cleanly overhead (y + 13.5m)
      const flyoverUs = [0.495, 0.545, 0.645];
      for (let fi = 0; fi < flyoverUs.length; fi++) {
        const fs = sampleAtU(flyoverUs[fi]);
        const fYaw = Math.atan2(fs.tx, fs.tz);
        const fGrp = new THREE.Group();
        const deckW = 78;
        const deckY = 13.8;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(deckW, 1.35, 11.5), concreteMat);
        deck.position.set(0, deckY, 0);
        const railF = new THREE.Mesh(new THREE.BoxGeometry(deckW, 1.15, 0.55), steelMat);
        railF.position.set(0, deckY + 1.1, 5.5);
        const railB = railF.clone();
        railB.position.z = -5.5;
        const glowF = new THREE.Mesh(new THREE.BoxGeometry(deckW - 4, 0.24, 0.28), fi % 2 === 0 ? cyanGlowMat : goldGlowMat);
        glowF.position.set(0, deckY - 0.65, 5.75);
        const pierL = new THREE.Mesh(new THREE.BoxGeometry(2.4, deckY + 14, 3.2), concreteMat);
        pierL.position.set(-(roadW + 13.5), (deckY - 14) * 0.5, 0);
        const pierR = pierL.clone();
        pierR.position.x = roadW + 13.5;
        for (const m of [deck, railF, railB, glowF, pierL, pierR]) m.userData.disposeGeo = true;
        if (fi === 0) deck.userData.disposeMat = true;
        fGrp.add(deck, railF, railB, glowF, pierL, pierR);
        fGrp.position.set(fs.x, fs.y, fs.z);
        fGrp.rotation.y = fYaw + (fi % 2 === 0 ? 0.26 : -0.24);
        worldGroup.add(fGrp);
      }

      // Authentic Japanese ETC Toll-Gate Arches with Purple/Cyan ETC Lane Beacons (u = 0.52 & u = 0.665)
      const jpSignBuilder = window.ApexTextures && window.ApexTextures.buildJapaneseExpresswaySignCanvas;
      const etcUs = [0.52, 0.665];
      for (let ei = 0; ei < etcUs.length; ei++) {
        const es = sampleAtU(etcUs[ei]);
        const eYaw = Math.atan2(es.tx, es.tz);
        const etcGrp = new THREE.Group();
        const span = (roadW + 3.2) * 2;
        const canopyH = 9.2;

        for (const side of [-1, 1]) {
          const booth = new THREE.Mesh(new THREE.BoxGeometry(1.6, canopyH, 4.4), concreteMat);
          booth.position.set(side * (roadW + 2.8), canopyH * 0.5, 0);
          booth.userData.disposeGeo = true;
          const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.6, 0.45), etcPurpleMat);
          beacon.position.set(side * (roadW + 1.95), 3.6, 2.22);
          beacon.userData.disposeGeo = true;
          if (ei === 0 && side === -1) beacon.userData.disposeMat = true;
          etcGrp.add(booth, beacon);
        }
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(span + 1.6, 1.35, 5.2), steelMat);
        canopy.position.set(0, canopyH + 0.55, 0);
        canopy.userData.disposeGeo = true;
        const etcStrip = new THREE.Mesh(new THREE.BoxGeometry(span - 0.8, 0.28, 5.38), etcPurpleMat);
        etcStrip.position.set(0, canopyH - 0.12, 0);
        etcStrip.userData.disposeGeo = true;
        etcGrp.add(canopy, etcStrip);

        if (typeof jpSignBuilder === "function") {
          const eTex = new THREE.CanvasTexture(
            jpSignBuilder("ETC", "料金所 · ETC専用", "GINZA TOLL PLAZA", "NON-STOP EXPRESS LANE", "#312e81")
          );
          if (THREE.SRGBColorSpace) eTex.colorSpace = THREE.SRGBColorSpace;
          const eMat = new THREE.MeshStandardMaterial({
            map: eTex,
            emissive: 0xffffff,
            emissiveMap: eTex,
            emissiveIntensity: 1.32,
            roughness: 0.26,
            side: THREE.DoubleSide,
            toneMapped: true,
          });
          glowMaterials.push(eMat);
          const signBoard = new THREE.Mesh(new THREE.BoxGeometry(Math.min(13.5, span - 4.0), 2.55, 0.25), eMat);
          signBoard.position.set(0, canopyH + 1.85, 2.45);
          signBoard.userData.disposeGeo = true;
          signBoard.userData.disposeMat = true;
          etcGrp.add(signBoard);
        }
        etcGrp.position.set(es.x, es.y, es.z);
        etcGrp.rotation.y = eYaw;
        worldGroup.add(etcGrp);
      }
    }

    // 4. DAIKOKU SPIRAL & HARBOR DOCKLANDS STRETCH (u = 0.68..0.90) — Illuminated Harbor Gantry Cranes, Stacked Shipping Containers & Wet Puddle Zones
    {
      // Tall Illuminated Dockside Gantry Cranes overlooking Daikoku Harbor
      const craneRedMat = new THREE.MeshStandardMaterial({
        color: 0xb91c1c,
        roughness: 0.56,
        metalness: 0.45,
        envMapIntensity: 0.52,
      });
      const craneUs = [0.715, 0.758, 0.802, 0.845];
      for (let ci = 0; ci < craneUs.length; ci++) {
        const cs = sampleAtU(craneUs[ci]);
        const cYaw = Math.atan2(cs.tx, cs.tz);
        const side = ci % 2 === 0 ? -1 : 1;
        const cLat = (roadW + 34) * side;
        const craneGrp = new THREE.Group();
        const craneH = 38 + (ci % 2) * 6;
        for (const lx of [-4.5, 4.5]) {
          for (const lz of [-4.5, 4.5]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(1.15, craneH, 1.15), craneRedMat);
            leg.position.set(lx, craneH * 0.5, lz);
            leg.userData.disposeGeo = true;
            if (ci === 0 && lx < 0 && lz < 0) leg.userData.disposeMat = true;
            craneGrp.add(leg);
          }
        }
        const boom = new THREE.Mesh(new THREE.BoxGeometry(36, 2.1, 3.2), craneRedMat);
        boom.position.set(side * 6.5, craneH - 2.5, 0);
        const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 4.0), steelMat);
        cab.position.set(side * 2.0, craneH - 5.5, 0);
        const boomLight = new THREE.Mesh(new THREE.BoxGeometry(32, 0.32, 0.42), goldGlowMat);
        boomLight.position.set(side * 6.5, craneH - 3.65, 0);
        const avBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.75, 6, 6), crimsonGlowMat);
        avBeacon.position.set(side * 24, craneH - 1.1, 0);
        for (const m of [boom, cab, boomLight, avBeacon]) m.userData.disposeGeo = true;
        craneGrp.add(boom, cab, boomLight, avBeacon);
        craneGrp.position.set(cs.x + cs.rx * cLat, cs.y - 2.2, cs.z + cs.rz * cLat);
        craneGrp.rotation.y = cYaw;
        worldGroup.add(craneGrp);
      }

      // Instanced Stacked Shipping Containers lining the Daikoku Docklands yard
      const containerMatrices = [];
      const containerColors = [];
      const paletteHex = [0x991b1b, 0x1e3a8a, 0x0f766e, 0x9a3412, 0x334155, 0x166534];
      const uStart = Math.floor(0.69 * nS);
      const uEnd = Math.floor(0.885 * nS);
      const puddleMatrices = [];
      for (let i = uStart; i <= uEnd; i += 4) {
        const s = samples[i % nS];
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);

        for (const side of [-1, 1]) {
          if ((i + (side > 0 ? 2 : 0)) % 8 === 0) {
            const cLat = (roadW + 17.5 + ((i * 3) % 7)) * side;
            const tiers = 1 + ((i + (side > 0 ? 1 : 0)) % 3);
            for (let t = 0; t < tiers; t++) {
              _v1.set(s.x + s.rx * cLat, s.y - 0.5 + 1.45 + t * 2.92, s.z + s.rz * cLat);
              _v2.set(2.75, 2.85, 11.8);
              _m1.compose(_v1, _q1, _v2);
              containerMatrices.push(_m1.clone());
              containerColors.push(new THREE.Color(paletteHex[(i + t * 3 + (side > 0 ? 1 : 0)) % paletteHex.length]));
            }
          }
        }

        // Glossy wet asphalt puddle zones shimmering along Daikoku dockside curves
        if (i % 8 === 0) {
          const pLat = ((i % 16 === 0) ? -1 : 1) * (roadW * 0.34);
          _v1.set(s.x + s.rx * pLat, s.y + 0.025, s.z + s.rz * pLat);
          _v2.set(5.4, 0.015, 11.5);
          _m1.compose(_v1, _q1, _v2);
          puddleMatrices.push(_m1.clone());
        }
      }

      if (containerMatrices.length > 0) {
        const cGeo = new THREE.BoxGeometry(1, 1, 1);
        const cMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: pbr.metalDeckAlbedo,
          normalMap: pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.55, 0.55),
          roughness: 0.64,
          metalness: 0.36,
          envMapIntensity: 0.52,
        });
        const cMesh = new THREE.InstancedMesh(cGeo, cMat, containerMatrices.length);
        for (let k = 0; k < containerMatrices.length; k++) {
          cMesh.setMatrixAt(k, containerMatrices[k]);
          cMesh.setColorAt(k, containerColors[k]);
        }
        cMesh.instanceMatrix.needsUpdate = true;
        if (cMesh.instanceColor) cMesh.instanceColor.needsUpdate = true;
        cMesh.computeBoundingSphere();
        cMesh.userData.disposeGeo = true;
        cMesh.userData.disposeMat = true;
        worldGroup.add(cMesh);
      }

      if (puddleMatrices.length > 0) {
        const pudGeo = new THREE.BoxGeometry(1, 1, 1);
        const pudMat = new THREE.MeshStandardMaterial({
          color: 0x0f1a2d,
          roughness: 0.08,
          metalness: 0.22,
          envMapIntensity: 0.62,
          transparent: true,
          opacity: 0.42,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const pudMesh = new THREE.InstancedMesh(pudGeo, pudMat, puddleMatrices.length);
        for (let k = 0; k < puddleMatrices.length; k++) pudMesh.setMatrixAt(k, puddleMatrices[k]);
        pudMesh.instanceMatrix.needsUpdate = true;
        pudMesh.computeBoundingSphere();
        pudMesh.userData.disposeGeo = true;
        pudMesh.userData.disposeMat = true;
        worldGroup.add(pudMesh);
      }
    }
  }

  // Session 16 — Pure Procedural Nevada Desert Hydro-Dam & Solar Gorge Landmarks & Set-Pieces
  // 1. Desert Highway Outpost Start/Finish Straight (Overhead Steel Truss Gantry, Grandstands, Neon Motel/Diner Signs & Fuel Canopy)
  // 2. Monumental Concrete Arch Hydro-Dam (Curved Gravity-Arch Wall, 4 Art-Deco Intake Towers, Floodlit Spillways, Reservoir & HV Pylons)
  // 3. Concentrated Solar Power Plant & Red-Rock Switchbacks (Glowing Solar Receiver Tower + Hundreds of Batched Heliostat Mirrors)
  function buildNevadaSetPieces(track, roadW, samples, resolveGroundY) {
    const steelTrussMat = new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      map: pbr.metalDeckAlbedo,
      normalMap: pbr.metalDeckNormal,
      roughnessMap: pbr.metalDeckRoughness,
      roughness: 0.46,
      metalness: 0.78,
      envMapIntensity: 0.58,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0xb2aa9d,
      map: pbr.nevadaConcreteAlbedo || pbr.metalDeckAlbedo,
      normalMap: pbr.nevadaConcreteNormal || pbr.metalDeckNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: pbr.nevadaConcreteRoughness || pbr.metalDeckRoughness,
      roughness: 0.78,
      metalness: 0.08,
      envMapIntensity: 0.48,
    });
    const canyonRockMat = new THREE.MeshStandardMaterial({
      color: 0xc26e48,
      map: pbr.nevadaCanyonRockAlbedo || pbr.sandstoneAlbedo || pbr.rockAlbedo,
      normalMap: pbr.nevadaCanyonRockNormal || pbr.rockNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: pbr.nevadaCanyonRockRoughness || pbr.rockRoughness,
      roughness: 0.90,
      metalness: 0.04,
      envMapIntensity: 0.38,
    });
    const amberGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.48,
      roughness: 0.20,
      toneMapped: true,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.40,
      roughness: 0.20,
      toneMapped: true,
    });
    const strobeRedMat = new THREE.MeshStandardMaterial({
      color: 0xfb7185,
      emissive: 0xf43f5e,
      emissiveIntensity: 1.55,
      roughness: 0.18,
      toneMapped: true,
    });
    glowMaterials.push(amberGlowMat, cyanGlowMat, strobeRedMat);

    // 1. Desert Highway Outpost Start / Finish Straight
    {
      const sf = samples[0];
      const sfYaw = Math.atan2(sf.tx, sf.tz);
      const sfGroup = new THREE.Group();
      sfGroup.position.set(sf.x, sf.y, sf.z);
      sfGroup.rotation.y = sfYaw;

      const gantrySpan = roadW * 2 + 7.2;
      const gantryH = 10.2;
      for (const side of [-1, 1]) {
        const legX = side * (roadW + 3.4);
        const towerA = new THREE.Mesh(new THREE.BoxGeometry(0.95, gantryH, 0.95), steelTrussMat);
        towerA.position.set(legX, gantryH * 0.5, -1.1);
        const towerB = towerA.clone();
        towerB.position.z = 1.1;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.55, 2.8), steelTrussMat);
        cap.position.set(legX, gantryH + 0.1, 0);
        const footing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.35, 3.6), concreteMat);
        footing.position.set(legX, 0.65, 0);
        sfGroup.add(towerA, towerB, cap, footing);
      }

      // Overhead steel truss box-beam gantry
      const topChord = new THREE.Mesh(new THREE.BoxGeometry(gantrySpan, 0.45, 2.3), steelTrussMat);
      topChord.position.set(0, gantryH + 0.85, 0);
      const botChord = new THREE.Mesh(new THREE.BoxGeometry(gantrySpan, 0.45, 2.3), steelTrussMat);
      botChord.position.set(0, gantryH - 1.25, 0);
      sfGroup.add(topChord, botChord);

      if (window.ApexTextures && typeof window.ApexTextures.buildApexBannerCanvas === "function") {
        const bannerCanvas = window.ApexTextures.buildApexBannerCanvas("APEX HORIZON", "NEVADA HYDRO-DAM · SOLAR GORGE");
        const bannerTex = new THREE.CanvasTexture(bannerCanvas);
        bannerTex.colorSpace = THREE.SRGBColorSpace;
        const bannerMat = new THREE.MeshStandardMaterial({
          map: bannerTex,
          emissiveMap: bannerTex,
          emissive: new THREE.Color(0xfef3c7),
          emissiveIntensity: 1.28,
          roughness: 0.34,
          toneMapped: true,
        });
        glowMaterials.push(bannerMat);
        const board = new THREE.Mesh(new THREE.BoxGeometry(gantrySpan - 3.0, 2.15, 0.35), bannerMat);
        board.position.set(0, gantryH - 0.20, 1.22);
        const boardBack = board.clone();
        boardBack.position.z = -1.22;
        sfGroup.add(board, boardBack);
      }

      // Gantry warm amber + cyan timing beacons (toneMapped: true, emissive 1.40-1.48)
      const lightBar = new THREE.Mesh(new THREE.BoxGeometry(gantrySpan - 3.6, 0.24, 0.28), amberGlowMat);
      lightBar.position.set(0, gantryH - 1.50, 1.25);
      const cyanTrim = new THREE.Mesh(new THREE.BoxGeometry(gantrySpan - 3.6, 0.16, 0.24), cyanGlowMat);
      cyanTrim.position.set(0, gantryH + 1.16, 1.25);
      sfGroup.add(lightBar, cyanTrim);

      // Spectator Grandstands on both flanks of the Start/Finish Outpost
      const canopyMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        map: pbr.metalDeckAlbedo,
        roughness: 0.52,
        metalness: 0.65,
      });
      for (const side of [-1, 1]) {
        const gx = side * (roadW + 13.5);
        for (const gz of [-18, 42]) {
          const stand = new THREE.Group();
          stand.position.set(gx, 0, gz);
          for (let tier = 0; tier < 4; tier++) {
            const bench = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.85, 34), concreteMat);
            bench.position.set(side * (tier * 1.45), 0.75 + tier * 0.95, 0);
            stand.add(bench);
          }
          const roof = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.32, 36), canopyMat);
          roof.position.set(side * 2.2, 6.8, 0);
          roof.rotation.z = -side * 0.14;
          const rimGlow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 35.6), side < 0 ? amberGlowMat : cyanGlowMat);
          rimGlow.position.set(-side * 1.8, 6.2, 0);
          stand.add(roof, rimGlow);
          for (const pz of [-15, 0, 15]) {
            const col = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.6, 0.45), steelTrussMat);
            col.position.set(side * 4.8, 3.3, pz);
            stand.add(col);
          }
          sfGroup.add(stand);
        }
      }

      // Vintage Route-93 Roadside Neon Motel & Diner Signs + Fuel Station Canopy
      if (window.ApexTextures && typeof window.ApexTextures.buildDesertMotelSignCanvas === "function") {
        const signSpecs = [
          { x: -(roadW + 14.5), z: 105, rotY: 0.26, title: "STARLIGHT MOTEL", sub: "US-93 · NEON VACANCY · ICE", accent: "#f59e0b" },
          { x: roadW + 15.0, z: 158, rotY: -0.24, title: "CANYON DINER", sub: "OPEN 24H · BOULDER DAM", accent: "#38bdf8" },
        ];
        for (let si = 0; si < signSpecs.length; si++) {
          const sp = signSpecs[si];
          const tex = new THREE.CanvasTexture(window.ApexTextures.buildDesertMotelSignCanvas(sp.title, sp.sub, sp.accent));
          tex.colorSpace = THREE.SRGBColorSpace;
          const signMat = new THREE.MeshStandardMaterial({
            map: tex,
            emissiveMap: tex,
            emissive: new THREE.Color(0xffffff),
            emissiveIntensity: 1.35,
            roughness: 0.30,
            toneMapped: true,
          });
          glowMaterials.push(signMat);
          const sg = new THREE.Group();
          sg.position.set(sp.x, 0, sp.z);
          sg.rotation.y = sp.rotY;
          for (const px of [-3.4, 3.4]) {
            const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 11.5, 8), steelTrussMat);
            pylon.position.set(px, 5.75, 0);
            sg.add(pylon);
          }
          const marquee = new THREE.Mesh(new THREE.BoxGeometry(9.6, 4.8, 0.55), signMat);
          marquee.position.set(0, 9.6, 0);
          sg.add(marquee);
          sfGroup.add(sg);
        }
      }

      // Desert Outpost Fuel Station Canopy (right beside Start/Finish straight at x = -(roadW + 17), z = 126)
      const fuelGroup = new THREE.Group();
      fuelGroup.position.set(-(roadW + 19.5), 0, 126);
      const fuelRoof = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.85, 22.0), concreteMat);
      fuelRoof.position.set(0, 6.2, 0);
      const fuelTrim = new THREE.Mesh(new THREE.BoxGeometry(14.8, 0.32, 22.3), amberGlowMat);
      fuelTrim.position.set(0, 6.35, 0);
      fuelGroup.add(fuelRoof, fuelTrim);
      for (const fx of [-5.2, 5.2]) {
        for (const fz of [-7.8, 7.8]) {
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.65, 6.2, 0.65), steelTrussMat);
          col.position.set(fx, 3.1, fz);
          fuelGroup.add(col);
        }
      }
      for (const fz of [-5.2, 0, 5.2]) {
        const pump = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 0.85), canopyMat);
        pump.position.set(0, 1.1, fz);
        const pumpScreen = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.45, 0.55), cyanGlowMat);
        pumpScreen.position.set(0, 1.55, fz);
        fuelGroup.add(pump, pumpScreen);
      }
      sfGroup.add(fuelGroup);
      worldGroup.add(sfGroup);
    }

    // 2. Monumental Concrete Arch Hydro-Dam, 4 Art-Deco Intake Towers, Floodlit Spillways, Reservoir & HV Transmission Pylons
    {
      const damSamples = [];
      const damSteps = 44;
      const damStartU = 0.280;
      const damEndU = 0.444;
      for (let i = 0; i <= damSteps; i++) {
        const u = damStartU + (i / damSteps) * (damEndU - damStartU);
        damSamples.push(track.sampleAtProgress(u));
      }

      // Build monumental curved tapered concrete gravity-arch dam wall descending from road crest (y=23) to canyon base (y=-18)
      const damPositions = [];
      const damUvs = [];
      const damIndices = [];
      const damBaseY = -18.5;
      const upOff = -(roadW + 2.4);
      const dnCrestOff = roadW + 2.4;
      const dnBaseOff = roadW + 31.0; // authentic curved gravity-arch downstream batter slope!

      for (let i = 0; i <= damSteps; i++) {
        const s = damSamples[i];
        const crestY = s.y - 0.35;
        const uCoord = i * 0.65;
        // 4 ring vertices per station: 0=upstream crest, 1=downstream crest, 2=downstream toe, 3=upstream toe
        damPositions.push(
          s.x + s.rx * upOff, crestY, s.z + s.rz * upOff,
          s.x + s.rx * dnCrestOff, crestY, s.z + s.rz * dnCrestOff,
          s.x + s.rx * dnBaseOff, damBaseY, s.z + s.rz * dnBaseOff,
          s.x + s.rx * (upOff - 5.0), damBaseY, s.z + s.rz * (upOff - 5.0)
        );
        damUvs.push(
          uCoord, 0,
          uCoord, 0.4,
          uCoord, 2.4,
          uCoord, 2.4
        );
      }
      for (let i = 0; i < damSteps; i++) {
        const a = i * 4;
        const b = (i + 1) * 4;
        // Downstream battered dam face (visible from gorge & Steel Arch Bridge!)
        damIndices.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
        // Upstream reservoir dam face
        damIndices.push(a, b, a + 3, b, b + 3, a + 3);
        // Crest cap underneath roadway
        damIndices.push(a, a + 1, b, b, a + 1, b + 1);
      }
      const damGeo = new THREE.BufferGeometry();
      damGeo.setAttribute("position", new THREE.Float32BufferAttribute(damPositions, 3));
      damGeo.setAttribute("uv", new THREE.Float32BufferAttribute(damUvs, 2));
      damGeo.setIndex(damIndices);
      damGeo.computeVertexNormals();
      const damMesh = new THREE.Mesh(damGeo, concreteMat);
      damMesh.receiveShadow = true;
      damMesh.userData.disposeGeo = true;
      worldGroup.add(damMesh);

      // Four Art-Deco Fluted Concrete Intake Towers rising from the upstream reservoir (-lateral)
      const intakeUs = [0.310, 0.343, 0.376, 0.409];
      for (let ti = 0; ti < intakeUs.length; ti++) {
        const s = track.sampleAtProgress(intakeUs[ti]);
        const yaw = Math.atan2(s.tx, s.tz);
        const towerOffset = -(roadW + 17.5);
        const tg = new THREE.Group();
        tg.position.set(s.x + s.rx * towerOffset, s.y, s.z + s.rz * towerOffset);
        tg.rotation.y = yaw;

        const shaftH = 44;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.4, shaftH, 12), concreteMat);
        shaft.position.y = -shaftH * 0.5 + 8.5;
        tg.add(shaft);

        // Art-Deco stepped fluted fins & lantern crown
        for (let fi = 0; fi < 6; fi++) {
          const ang = (fi / 6) * Math.PI * 2;
          const fin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 36, 1.8), concreteMat);
          fin.position.set(Math.cos(ang) * 4.4, -7.5, Math.sin(ang) * 4.4);
          fin.rotation.y = -ang;
          tg.add(fin);
        }
        const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.4, 2.4, 12), concreteMat);
        crownBase.position.y = 9.8;
        const crownLantern = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 2.8, 12), ti % 2 === 0 ? amberGlowMat : cyanGlowMat);
        crownLantern.position.y = 12.2;
        const crownCap = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 3.9, 2.6, 12), concreteMat);
        crownCap.position.y = 14.8;
        // Connecting pedestrian catwalk bridge to dam crest
        const catwalk = new THREE.Mesh(new THREE.BoxGeometry(15.5, 0.9, 3.2), concreteMat);
        catwalk.position.set(7.6, -0.35, 0);
        tg.add(crownBase, crownLantern, crownCap, catwalk);
        worldGroup.add(tg);
      }

      // Downstream Powerhouse Generator Hall & Floodlit Spillway Chutes at the toe of the arch dam
      const midDam = track.sampleAtProgress(0.362);
      const phGroup = new THREE.Group();
      phGroup.position.set(midDam.x + midDam.rx * (dnBaseOff + 14), damBaseY + 9.0, midDam.z + midDam.rz * (dnBaseOff + 14));
      phGroup.rotation.y = Math.atan2(midDam.tx, midDam.tz);
      const phBody = new THREE.Mesh(new THREE.BoxGeometry(22, 18, 92), concreteMat);
      const phFloodStripA = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.2, 86), amberGlowMat);
      phFloodStripA.position.set(11.1, 4.5, 0);
      const phFloodStripB = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.4, 86), cyanGlowMat);
      phFloodStripB.position.set(11.1, -2.5, 0);
      phGroup.add(phBody, phFloodStripA, phFloodStripB);
      worldGroup.add(phGroup);

      // Spillway floodlight banks along the downstream dam face (batched InstancedMesh, controlled emissive 1.48)
      const floodMatrices = [];
      for (let i = 4; i <= damSteps - 4; i += 4) {
        const s = damSamples[i];
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);
        _v1.set(s.x + s.rx * (dnCrestOff + 4.8), s.y - 5.2, s.z + s.rz * (dnCrestOff + 4.8));
        _v2.set(0.65, 1.15, 4.4);
        _m1.compose(_v1, _q1, _v2);
        floodMatrices.push(_m1.clone());
      }
      if (floodMatrices.length > 0) {
        const flMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), amberGlowMat, floodMatrices.length);
        for (let k = 0; k < floodMatrices.length; k++) flMesh.setMatrixAt(k, floodMatrices[k]);
        flMesh.instanceMatrix.needsUpdate = true;
        flMesh.computeBoundingSphere();
        flMesh.userData.disposeGeo = true;
        worldGroup.add(flMesh);
      }

      // Deep Turquoise-Navy Upstream Reservoir Water Plane (strictly west of the curved dam)
      const resWaterNorm = pbr.waterNormal ? pbr.waterNormal.clone() : null;
      if (resWaterNorm) {
        resWaterNorm.wrapS = resWaterNorm.wrapT = THREE.RepeatWrapping;
        resWaterNorm.repeat.set(16, 22);
        resWaterNorm.needsUpdate = true;
      }
      const reservoirMat = new THREE.MeshStandardMaterial({
        color: 0x0b4b61,
        emissive: 0x041d29,
        emissiveIntensity: 0.18,
        normalMap: resWaterNorm,
        normalScale: new THREE.Vector2(0.18, 0.18),
        roughness: 0.26,
        metalness: 0.18,
        envMapIntensity: 0.55,
      });
      const reservoirGeo = new THREE.PlaneGeometry(840, 1020);
      reservoirGeo.rotateX(-Math.PI * 0.5);
      const reservoirMesh = new THREE.Mesh(reservoirGeo, reservoirMat);
      reservoirMesh.position.set(-1265, 11.4, 355);
      reservoirMesh.receiveShadow = true;
      reservoirMesh.userData.disposeGeo = true;
      reservoirMesh.userData.disposeMat = true;
      worldGroup.add(reservoirMesh);

      // Downstream Colorado Canyon River Ribbon strictly inside carved gorge beneath Steel Gorge Arch Bridge
      const rivWaterNorm = pbr.waterNormal ? pbr.waterNormal.clone() : null;
      if (rivWaterNorm) {
        rivWaterNorm.wrapS = rivWaterNorm.wrapT = THREE.RepeatWrapping;
        rivWaterNorm.repeat.set(10, 24);
        rivWaterNorm.needsUpdate = true;
      }
      const riverMat = new THREE.MeshStandardMaterial({
        color: 0x0a4257,
        emissive: 0x031824,
        emissiveIntensity: 0.16,
        normalMap: rivWaterNorm,
        normalScale: new THREE.Vector2(0.20, 0.20),
        roughness: 0.28,
        metalness: 0.16,
        envMapIntensity: 0.50,
      });
      const riverGeo = new THREE.PlaneGeometry(290, 1040);
      riverGeo.rotateX(-Math.PI * 0.5);
      const riverMesh = new THREE.Mesh(riverGeo, riverMat);
      riverMesh.position.set(-465, -13.6, -35);
      riverMesh.rotation.y = 0.52;
      riverMesh.userData.disposeGeo = true;
      riverMesh.userData.disposeMat = true;
      worldGroup.add(riverMesh);

      // High-Voltage Steel Lattice Transmission Pylons (InstancedMesh) grounded firmly along canyon rims
      const pylonSites = [
        [-610, 625], [-555, 455], [-515, 255], [-505, 55],
        [-455, -135], [-365, -235], [-210, -265], [-65, -295],
        [-725, 835], [-540, 915], [-340, 925], [-140, 845],
      ];
      const pylonBodyMats = [];
      const pylonBaseMats = [];
      const pylonArmMats = [];
      const pylonBeaconMats = [];
      for (let pi = 0; pi < pylonSites.length; pi++) {
        const [px, pz] = pylonSites[pi];
        const groundY = resolveGroundY(px, pz, 0, 150);
        // Never place a pylon floating over the deep river channel
        if (groundY < -11.0) continue;
        const py = groundY - 2.4;
        const yaw = pi * 0.35 + 0.4;
        _q1.setFromAxisAngle(_up, yaw);
        // Concrete foundation pier anchored deep into canyon rock so zero legs ever hover
        _v1.set(px, py - 2.5, pz);
        _v2.set(6.4, 9.0, 6.4);
        _m1.compose(_v1, _q1, _v2);
        pylonBaseMats.push(_m1.clone());
        // Tapered steel lattice shaft
        _v1.set(px, py + 17, pz);
        _v2.set(3.2, 34, 3.2);
        _m1.compose(_v1, _q1, _v2);
        pylonBodyMats.push(_m1.clone());
        // Upper & lower HV insulator cross-arms
        for (const armH of [24, 31]) {
          _v1.set(px, py + armH, pz);
          _v2.set(16.5, 0.85, 1.25);
          _m1.compose(_v1, _q1, _v2);
          pylonArmMats.push(_m1.clone());
        }
        // Aviation warning beacon atop each HV pylon
        _v1.set(px, py + 34.8, pz);
        _v2.set(0.85, 0.85, 0.85);
        _m1.compose(_v1, _q1, _v2);
        pylonBeaconMats.push(_m1.clone());
      }
      const pylonUnit = new THREE.BoxGeometry(1, 1, 1);
      if (pylonBodyMats.length > 0) {
        const pylonBaseMesh = new THREE.InstancedMesh(pylonUnit, concreteMat, pylonBaseMats.length);
        for (let k = 0; k < pylonBaseMats.length; k++) pylonBaseMesh.setMatrixAt(k, pylonBaseMats[k]);
        pylonBaseMesh.instanceMatrix.needsUpdate = true;
        pylonBaseMesh.computeBoundingSphere();

        const pylonMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 1.35, 1, 4), steelTrussMat, pylonBodyMats.length);
        for (let k = 0; k < pylonBodyMats.length; k++) pylonMesh.setMatrixAt(k, pylonBodyMats[k]);
        pylonMesh.instanceMatrix.needsUpdate = true;
        pylonMesh.computeBoundingSphere();
        pylonMesh.userData.disposeGeo = true;

        const armMesh = new THREE.InstancedMesh(pylonUnit, steelTrussMat, pylonArmMats.length);
        for (let k = 0; k < pylonArmMats.length; k++) armMesh.setMatrixAt(k, pylonArmMats[k]);
        armMesh.instanceMatrix.needsUpdate = true;
        armMesh.computeBoundingSphere();
        armMesh.userData.disposeGeo = true;

        const beaconMesh = new THREE.InstancedMesh(pylonUnit, strobeRedMat, pylonBeaconMats.length);
        for (let k = 0; k < pylonBeaconMats.length; k++) beaconMesh.setMatrixAt(k, pylonBeaconMats[k]);
        beaconMesh.instanceMatrix.needsUpdate = true;
        beaconMesh.computeBoundingSphere();
        worldGroup.add(pylonBaseMesh, pylonMesh, armMesh, beaconMesh);
      }
    }

    // 3. Concentrated Solar Power Plant & Red-Rock Canyon Switchback Outcrops (Solar Gorge Basin at (325, -80))
    {
      const solarX = 325;
      const solarZ = -80;
      const solarGroundY = resolveGroundY(solarX, solarZ, 1.5, 120);
      const towerH = 82;

      // Central Solar Receiver Tower (fluted concrete shaft + radiant molten-salt amber collector receiver)
      const solarTowerGroup = new THREE.Group();
      solarTowerGroup.position.set(solarX, solarGroundY, solarZ);
      const towerShaft = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 7.6, towerH - 14, 12), concreteMat);
      towerShaft.position.y = (towerH - 14) * 0.5;
      const receiverCollar = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 4.8, 2.2, 12), steelTrussMat);
      receiverCollar.position.y = towerH - 14;
      const solarReceiverMat = new THREE.MeshStandardMaterial({
        color: 0xffedd5,
        emissive: 0xffa733,
        emissiveIntensity: 1.68,
        roughness: 0.16,
        metalness: 0.15,
        toneMapped: true,
      });
      glowMaterials.push(solarReceiverMat);
      const receiverDrum = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 13.5, 16), solarReceiverMat);
      receiverDrum.position.y = towerH - 6.2;
      const receiverCap = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.6, 3.0, 12), steelTrussMat);
      receiverCap.position.y = towerH + 1.8;
      const receiverStrobe = new THREE.Mesh(new THREE.SphereGeometry(1.05, 8, 8), strobeRedMat);
      receiverStrobe.position.y = towerH + 4.4;
      solarTowerGroup.add(towerShaft, receiverCollar, receiverDrum, receiverCap, receiverStrobe);
      worldGroup.add(solarTowerGroup);

      // Hundreds of Angled Heliostat Mirror Panels surrounding the Solar Receiver Tower (batched in 2 InstancedMeshes!)
      const mirrorMatrices = [];
      const pedestalMatrices = [];
      const mirrorTarget = new THREE.Vector3(solarX, solarGroundY + towerH - 6.2, solarZ);
      const rings = [
        { r: 28, count: 20 },
        { r: 42, count: 30 },
        { r: 56, count: 38 },
        { r: 70, count: 46 },
        { r: 84, count: 52 },
        { r: 98, count: 58 },
        { r: 112, count: 64 },
      ];
      const lookObj = new THREE.Object3D();
      for (let ri = 0; ri < rings.length; ri++) {
        const ring = rings[ri];
        for (let hi = 0; hi < ring.count; hi++) {
          const ang = (hi / ring.count) * Math.PI * 2 + ri * 0.21;
          const hx = solarX + Math.cos(ang) * ring.r;
          const hz = solarZ + Math.sin(ang) * ring.r;
          const hy = resolveGroundY(hx, hz, solarGroundY, 90);

          // Steel tracker pedestal
          _v1.set(hx, hy + 1.35, hz);
          _q1.identity();
          _v2.set(0.45, 2.7, 0.45);
          _m1.compose(_v1, _q1, _v2);
          pedestalMatrices.push(_m1.clone());

          // Angled heliostat mirror oriented toward central glowing solar receiver drum
          lookObj.position.set(hx, hy + 2.85, hz);
          lookObj.lookAt(mirrorTarget);
          lookObj.scale.set(5.4, 3.2, 0.16);
          lookObj.updateMatrix();
          mirrorMatrices.push(lookObj.matrix.clone());
        }
      }

      const heliostatMirrorMat = new THREE.MeshStandardMaterial({
        color: 0xdbeafe,
        emissive: 0x3b2612,
        emissiveIntensity: 0.28,
        roughness: 0.16,
        metalness: 0.86,
        envMapIntensity: 0.65,
      });
      const mirrorGeo = new THREE.BoxGeometry(1, 1, 1);
      const mirrorMesh = new THREE.InstancedMesh(mirrorGeo, heliostatMirrorMat, mirrorMatrices.length);
      for (let k = 0; k < mirrorMatrices.length; k++) mirrorMesh.setMatrixAt(k, mirrorMatrices[k]);
      mirrorMesh.instanceMatrix.needsUpdate = true;
      mirrorMesh.computeBoundingSphere();
      mirrorMesh.userData.disposeGeo = true;
      mirrorMesh.userData.disposeMat = true;

      const pedMesh = new THREE.InstancedMesh(mirrorGeo, steelTrussMat, pedestalMatrices.length);
      for (let k = 0; k < pedestalMatrices.length; k++) pedMesh.setMatrixAt(k, pedestalMatrices[k]);
      pedMesh.instanceMatrix.needsUpdate = true;
      pedMesh.computeBoundingSphere();
      worldGroup.add(mirrorMesh, pedMesh);

      // Stratified Red-Rock Switchback Outcrops & Highway Chevron Beacons along Red-Rock Switchbacks (u = 0.72..0.88)
      const rockOutcropMats = [];
      const chevPostMats = [];
      const chevGlowMats = [];
      for (let i = 0; i < samples.length; i += 6) {
        const s = samples[i];
        if (s.u >= 0.71 && s.u <= 0.89) {
          const side = (i % 12 === 0) ? -1 : 1;
          const off = roadW + 20.5 + (i % 7) * 2.4;
          const rx = s.x + s.rx * off * side;
          const rz = s.z + s.rz * off * side;
          const ry = resolveGroundY(rx, rz, s.y - 0.5, off);
          _v1.set(rx, ry + 5.2, rz);
          _q1.setFromAxisAngle(_up, (i * 0.9) % (Math.PI * 2));
          _v2.set(11.5 + (i % 5) * 2.2, 11.5 + (i % 4) * 3.5, 9.5 + (i % 3) * 2.4);
          _m1.compose(_v1, _q1, _v2);
          rockOutcropMats.push(_m1.clone());

          // Curve chevron beacon along outside of red-rock switchback bends
          if (Math.abs(s.curv || 0) > 0.0032) {
            const cSide = (s.curv || 0) >= 0 ? -1 : 1;
            const cOff = roadW + 3.4;
            const cx = s.x + s.rx * cOff * cSide;
            const cz = s.z + s.rz * cOff * cSide;
            const cy = s.y;
            _q1.setFromAxisAngle(_up, Math.atan2(s.tx, s.tz));
            _v1.set(cx, cy + 1.25, cz);
            _v2.set(0.24, 2.5, 0.24);
            _m1.compose(_v1, _q1, _v2);
            chevPostMats.push(_m1.clone());

            _v1.set(cx, cy + 2.15, cz);
            _v2.set(1.25, 0.95, 0.18);
            _m1.compose(_v1, _q1, _v2);
            chevGlowMats.push(_m1.clone());
          }
        }
      }
      if (rockOutcropMats.length > 0) {
        const rockGeo = new THREE.DodecahedronGeometry(1.0, 1);
        const rockMesh = new THREE.InstancedMesh(rockGeo, canyonRockMat, rockOutcropMats.length);
        for (let k = 0; k < rockOutcropMats.length; k++) rockMesh.setMatrixAt(k, rockOutcropMats[k]);
        rockMesh.instanceMatrix.needsUpdate = true;
        rockMesh.computeBoundingSphere();
        rockMesh.userData.disposeGeo = true;
        rockMesh.userData.disposeMat = true;
        worldGroup.add(rockMesh);
      }
      if (chevPostMats.length > 0) {
        const cpMesh = new THREE.InstancedMesh(mirrorGeo, steelTrussMat, chevPostMats.length);
        for (let k = 0; k < chevPostMats.length; k++) cpMesh.setMatrixAt(k, chevPostMats[k]);
        cpMesh.instanceMatrix.needsUpdate = true;
        cpMesh.computeBoundingSphere();

        const cgMesh = new THREE.InstancedMesh(mirrorGeo, amberGlowMat, chevGlowMats.length);
        for (let k = 0; k < chevGlowMats.length; k++) cgMesh.setMatrixAt(k, chevGlowMats[k]);
        cgMesh.instanceMatrix.needsUpdate = true;
        cgMesh.computeBoundingSphere();
        worldGroup.add(cpMesh, cgMesh);
      }
    }
  }

  function addGateArch(sample, roadW, height, colorHex, glowHeight) {
    const col = new THREE.Color(colorHex);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x5c667a,
      map: pbr.metalDeckAlbedo,
      normalMap: pbr.metalDeckNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.metalDeckRoughness,
      metalness: 0.72,
      roughness: 0.42,
      envMapIntensity: 1.2,
    });
    const glowMat = new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      toneMapped: true,
    });
    glowMaterials.push(glowMat);

    const g = new THREE.Group();
    g.position.set(sample.x, sample.y, sample.z);
    g.rotation.y = Math.atan2(sample.tx, sample.tz);

    const pillarOffset = roadW + 2.65;
    const span = pillarOffset * 2;
    const pillarGeo = new THREE.BoxGeometry(1.15, height, 1.15);
    const pL = new THREE.Mesh(pillarGeo, pillarMat);
    pL.position.set(-pillarOffset, height * 0.5, 0);
    pL.castShadow = !isSoftwareGl;
    pL.receiveShadow = true;
    const pR = pL.clone();
    pR.position.x = pillarOffset;
    g.add(pL, pR);

    const bannerGeo = new THREE.BoxGeometry(span + 0.8, 1.15, 0.55);
    const banner = new THREE.Mesh(bannerGeo, glowMat);
    banner.position.set(0, height - 0.55, 0);
    g.add(banner);

    if (glowHeight > 0) {
      const stripGeo = new THREE.BoxGeometry(0.32, glowHeight, 1.28);
      const sL = new THREE.Mesh(stripGeo, glowMat);
      sL.position.set(-pillarOffset, glowHeight * 0.5 + 0.6, 0);
      const sR = sL.clone();
      sR.position.x = pillarOffset;
      g.add(sL, sR);
    }

    g.userData.disposeGeo = false;
    worldGroup.add(g);
  }

  function addHighwayGantry(sample, roadW, routeCode, dest, subline, accentHex, kanjiDest) {
    if (!window.ApexTextures || typeof window.ApexTextures.buildHighwaySignCanvas !== "function") return;
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x7b8798,
      map: pbr.metalDeckAlbedo,
      normalMap: pbr.metalDeckNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.metalDeckRoughness,
      metalness: 0.78,
      roughness: 0.40,
      envMapIntensity: 1.25,
    });
    const signCanvas = (kanjiDest && typeof window.ApexTextures.buildJapaneseExpresswaySignCanvas === "function")
      ? window.ApexTextures.buildJapaneseExpresswaySignCanvas(routeCode, kanjiDest, dest, subline, accentHex)
      : window.ApexTextures.buildHighwaySignCanvas(routeCode, dest, subline, accentHex);
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    signTex.anisotropy = Math.min(4, maxAniso);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color(0xdbeafe),
      emissiveIntensity: 0.42,
      roughness: 0.32,
      metalness: 0.14,
      envMapIntensity: 0.9,
    });
    const backingMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.65,
      roughness: 0.52,
    });

    const g = new THREE.Group();
    const bankSin = Math.sin(sample.bankAngle || 0);
    g.position.set(sample.x, sample.y, sample.z);
    g.rotation.y = Math.atan2(sample.tx, sample.tz);

    const pillarOffset = roadW + 3.05;
    const gantryH = 8.4;
    const span = pillarOffset * 2;

    const pillarGeo = new THREE.CylinderGeometry(0.24, 0.30, gantryH + 1.2, 8);
    const pL = new THREE.Mesh(pillarGeo, steelMat);
    pL.position.set(-pillarOffset, gantryH * 0.5 + bankSin * (-pillarOffset) - 0.3, 0);
    pL.castShadow = !isSoftwareGl;
    const pR = pL.clone();
    pR.position.set(pillarOffset, gantryH * 0.5 + bankSin * pillarOffset - 0.3, 0);
    g.add(pL, pR);

    // Overhead horizontal truss chords
    const chordGeo = new THREE.BoxGeometry(span + 0.9, 0.24, 0.28);
    const topChord = new THREE.Mesh(chordGeo, steelMat);
    topChord.position.set(0, gantryH + 0.35, 0);
    const botChord = new THREE.Mesh(chordGeo, steelMat);
    botChord.position.set(0, gantryH - 0.72, 0);
    g.add(topChord, botChord);

    // Main double-sided reflective highway overhead sign board
    const signW = Math.min(11.6, roadW * 1.12);
    const signH = 2.65;
    const board = new THREE.Mesh(new THREE.BoxGeometry(signW, signH, 0.18), [
      backingMat, backingMat, backingMat, backingMat, signMat, signMat,
    ]);
    board.position.set(0, gantryH - 0.18, 0.26);
    board.castShadow = !isSoftwareGl;
    g.add(board);

    // Overhead sign-wash luminaire strip (lights up automatically via lampGlowMat at dusk/night)
    const washBar = new THREE.Mesh(new THREE.BoxGeometry(signW * 0.78, 0.12, 0.22), lampGlowMat);
    washBar.position.set(0, gantryH - signH * 0.5 - 0.42, 0.85);
    g.add(washBar);

    worldGroup.add(g);
  }

  function loadTrack(track) {
    clearWorldGroup();
    const samples = track.samples;
    const nS = samples.length;
    const roadW = track.ROAD_HALF_WIDTH;

    // 1. Wet Mirror-Like Street-Racing Asphalt Ribbon (Puddle Roughness Map + Metallic Reflections)
    const isTokyoBiome = track.key === "tokyo";
    const isNevadaBiome = track.key === "nevada";
    const roadGeo = buildRibbonGeometry(samples, roadW, 0.0, 0.42, 0);
    roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: isTokyoBiome && pbr.tokyoAsphaltAlbedo
        ? pbr.tokyoAsphaltAlbedo
        : (isNevadaBiome && pbr.nevadaAsphaltAlbedo ? pbr.nevadaAsphaltAlbedo : pbr.asphaltAlbedo),
      normalMap: isTokyoBiome && pbr.tokyoAsphaltNormal
        ? pbr.tokyoAsphaltNormal
        : (isNevadaBiome && pbr.nevadaAsphaltNormal ? pbr.nevadaAsphaltNormal : pbr.asphaltNormal),
      normalScale: isNevadaBiome ? new THREE.Vector2(0.24, 0.24) : new THREE.Vector2(0.42, 0.42),
      roughnessMap: isTokyoBiome && pbr.tokyoAsphaltWetRoughness
        ? pbr.tokyoAsphaltWetRoughness
        : (isNevadaBiome && pbr.nevadaAsphaltRoughness ? pbr.nevadaAsphaltRoughness : pbr.asphaltWetRoughness),
      aoMap: pbr.asphaltAo,
      aoMapIntensity: 0.65,
      roughness: isTokyoBiome ? 0.30 : isNevadaBiome ? 0.72 : 0.40,
      metalness: isNevadaBiome ? 0.04 : 0.10,
      envMapIntensity: isNevadaBiome ? 0.45 : 0.65,
      side: THREE.DoubleSide,
    });
    applyWornAsphaltShader(roadMat);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    roadMesh.userData.disposeGeo = true;
    roadMesh.userData.disposeMat = true;
    worldGroup.add(roadMesh);

    // 2. Gravel/Dirt Tapered Embankment Shoulders (blend seamlessly into terrain heightfield) & Motorsport Curbs
    const groundDef = track.def.ground || worldModel.environment;
    const mlDef = groundDef && groundDef.mainland ? groundDef.mainland : null;
    const terrainCheckPts = buildTerrainCheckPts(samples);
    const mlTopY = mlDef ? mlDef.center[1] + mlDef.size[1] * 0.5 : -0.45;
    const isIcelandBiome = track.key === "iceland";
    const isNeonCanyonBiome = track.key === "neon_canyon";
    // Pre-build sculpted terrain geometry & O(1) bilinear heightfield once so shoulders, grass, trees & boulders skip repeated FBM scans
    const prebuiltLandGeo = mlDef
      ? createSculptedTerrainGeometry(mlDef.size[0], mlDef.size[2], mlDef.center[0], mlDef.center[2], mlTopY, samples, roadW, terrainCheckPts, isIcelandBiome, isNeonCanyonBiome, isTokyoBiome, isNevadaBiome)
      : null;
    const terrainHeightfield = prebuiltLandGeo ? prebuiltLandGeo.userData.heightfield : null;
    const hasCoastalPalms = isNeonCanyonBiome;

    const shoulderMat = new THREE.MeshStandardMaterial({
      color: (isIcelandBiome || isTokyoBiome) ? 0x3b4554 : isNevadaBiome ? 0x8f5d42 : 0x9aa4b4,
      map: pbr.shoulderAlbedo,
      normalMap: pbr.shoulderNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: pbr.shoulderRoughness,
      roughness: 0.95,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });
    const skipCurbL = track.isRailOpenAt ? (s) => track.isRailOpenAt(s.u, -1) : null;
    const skipCurbR = track.isRailOpenAt ? (s) => track.isRailOpenAt(s.u, 1) : null;
    const shoulderGeoL = buildShoulderEmbankmentGeometry(samples, roadW, -1, terrainCheckPts, mlTopY, mlDef, terrainHeightfield, skipCurbL);
    const shoulderGeoR = buildShoulderEmbankmentGeometry(samples, roadW, 1, terrainCheckPts, mlTopY, mlDef, terrainHeightfield, skipCurbR);
    const shoulderL = new THREE.Mesh(shoulderGeoL, shoulderMat);
    const shoulderR = new THREE.Mesh(shoulderGeoR, shoulderMat);
    shoulderL.receiveShadow = true;
    shoulderR.receiveShadow = true;
    shoulderL.userData.disposeGeo = true;
    shoulderR.userData.disposeGeo = true;
    shoulderL.userData.disposeMat = true;
    worldGroup.add(shoulderL, shoulderR);

    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.curbAlbedo,
      normalMap: pbr.curbNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: pbr.curbRoughness,
      roughness: 0.82,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    const curbL = new THREE.Mesh(buildRibbonGeometry(samples, roadW, 0.0, 0.42, -1, skipCurbL), curbMat);
    const curbR = new THREE.Mesh(buildRibbonGeometry(samples, roadW, 0.0, 0.42, 1, skipCurbR), curbMat);
    curbL.receiveShadow = true;
    curbR.receiveShadow = true;
    curbL.userData.disposeGeo = true;
    curbR.userData.disposeGeo = true;
    curbL.userData.disposeMat = true;
    worldGroup.add(curbL, curbR);

    // 2b. Physical 3D Corrugated Armco W-Beam Highway Guardrails, Upper Catch Rail, Steel Posts & Reflectors
    {
      const railOffset = typeof track.RAIL_OFFSET === "number" ? track.RAIL_OFFSET : (roadW + 2.15);
      const wBeamProfile = [
        [0.08, 0.44],
        [0.00, 0.48],
        [0.00, 0.59],
        [0.06, 0.66],
        [0.00, 0.73],
        [0.00, 0.84],
        [0.08, 0.88],
        [0.14, 0.84],
        [0.14, 0.48],
      ];
      const topBarProfile = [
        [0.05, 0.99],
        [0.05, 1.07],
        [0.15, 1.07],
        [0.15, 0.99],
      ];

      const railBeamMat = new THREE.MeshStandardMaterial({
        color: isNevadaBiome ? 0x8e867a : 0x9aa6b8,
        map: pbr.metalDeckAlbedo,
        normalMap: pbr.metalDeckNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.68,
        roughness: isNevadaBiome ? 0.54 : 0.44,
        envMapIntensity: 0.65,
      });
      const railPostMat = new THREE.MeshStandardMaterial({
        color: 0x4b5563,
        map: pbr.metalDeckAlbedo,
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.62,
        roughness: 0.56,
        envMapIntensity: 0.65,
      });

      const skipRailL = track.isRailOpenAt ? (s) => track.isRailOpenAt(s.u, -1) : null;
      const skipRailR = track.isRailOpenAt ? (s) => track.isRailOpenAt(s.u, 1) : null;

      const railBeamL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, -1, wBeamProfile, 0.45, true, skipRailL), railBeamMat);
      const railBeamR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, 1, wBeamProfile, 0.45, true, skipRailR), railBeamMat);
      const topBarL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, -1, topBarProfile, 0.45, true, skipRailL), railPostMat);
      const topBarR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, 1, topBarProfile, 0.45, true, skipRailR), railPostMat);
      for (const m of [railBeamL, railBeamR, topBarL, topBarR]) {
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        m.userData.disposeGeo = true;
      }
      railBeamL.userData.disposeMat = true;
      topBarL.userData.disposeMat = true;
      worldGroup.add(railBeamL, railBeamR, topBarL, topBarR);

      // Session 15 — Shuto Expressway Concrete Sound-Barrier Walls backing the steel guardrails
      if (isTokyoBiome) {
        const soundWallProfile = [
          [0.18, 0.0],
          [0.18, 1.55],
          [0.44, 1.55],
          [0.44, 0.0],
        ];
        const soundWallMat = new THREE.MeshStandardMaterial({
          color: 0x64748b,
          map: pbr.tokyoAcousticAlbedo || pbr.metalDeckAlbedo,
          normalMap: pbr.tokyoAcousticNormal || pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.55, 0.55),
          roughness: 0.78,
          metalness: 0.12,
          envMapIntensity: 0.45,
        });
        const wallL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset + 0.14, -1, soundWallProfile, 0.45, true, skipRailL), soundWallMat);
        const wallR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset + 0.14, 1, soundWallProfile, 0.45, true, skipRailR), soundWallMat);
        wallL.receiveShadow = true;
        wallR.receiveShadow = true;
        wallL.userData.disposeGeo = true;
        wallL.userData.disposeMat = true;
        wallR.userData.disposeGeo = true;
        worldGroup.add(wallL, wallR);
      }

      // Session 16 — Nevada Concrete Jersey Barriers backing weathered steel W-beam guardrails along canyon & dam edges
      if (isNevadaBiome) {
        const jerseyProfile = [
          [0.14, 0.0],
          [0.24, 0.32],
          [0.30, 1.08],
          [0.54, 1.08],
          [0.62, 0.32],
          [0.72, 0.0],
        ];
        const jerseyMat = new THREE.MeshStandardMaterial({
          color: 0xa49c8e,
          map: pbr.nevadaConcreteAlbedo || pbr.metalDeckAlbedo,
          normalMap: pbr.nevadaConcreteNormal || pbr.metalDeckNormal,
          normalScale: new THREE.Vector2(0.65, 0.65),
          roughnessMap: pbr.nevadaConcreteRoughness || pbr.metalDeckRoughness,
          roughness: 0.80,
          metalness: 0.06,
          envMapIntensity: 0.42,
        });
        const jbL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset + 0.16, -1, jerseyProfile, 0.45, true, skipRailL), jerseyMat);
        const jbR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset + 0.16, 1, jerseyProfile, 0.45, true, skipRailR), jerseyMat);
        jbL.receiveShadow = true;
        jbR.receiveShadow = true;
        jbL.userData.disposeGeo = true;
        jbL.userData.disposeMat = true;
        jbR.userData.disposeGeo = true;
        worldGroup.add(jbL, jbR);
      }

      // 2c. Glowing Electric Cyan (#00F0FF) & Razor Magenta (#FF0055) Neon Road-Edge Light Strips (crisp 1.4 emissive, toneMapped: true)
      const neonStripProfile = [
        [-0.02, 0.62],
        [-0.02, 0.74],
        [0.04, 0.74],
        [0.04, 0.62],
      ];
      const neonCyanStripMat = new THREE.MeshStandardMaterial({
        color: 0x00f0ff,
        emissive: 0x00f0ff,
        emissiveIntensity: 1.4,
        roughness: 0.15,
        toneMapped: true,
      });
      const neonMagStripMat = new THREE.MeshStandardMaterial({
        color: 0xff0055,
        emissive: 0xff0055,
        emissiveIntensity: 1.4,
        roughness: 0.15,
        toneMapped: true,
      });
      glowMaterials.push(neonCyanStripMat, neonMagStripMat);
      const neonStripL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset - 0.03, -1, neonStripProfile, 0.5, true, skipRailL), neonCyanStripMat);
      const neonStripR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset - 0.03, 1, neonStripProfile, 0.5, true, skipRailR), neonMagStripMat);
      neonStripL.userData.disposeGeo = true;
      neonStripL.userData.disposeMat = true;
      neonStripR.userData.disposeGeo = true;
      neonStripR.userData.disposeMat = true;
      worldGroup.add(neonStripL, neonStripR);

      // Session 11 — Build 3D Split-Shortcut Branches, Enclosed Tunnels & Multi-Elevation Suspension Bridges
      buildShortcutBranches(
        track,
        roadMat,
        curbMat,
        railBeamMat,
        railPostMat,
        neonCyanStripMat,
        neonMagStripMat,
        wBeamProfile,
        topBarProfile,
        neonStripProfile
      );
      buildTrackTunnels(track);
      buildTrackBridges(track);

      // 2d. Illuminated Acid-Yellow Directional Chevron Barriers on Sharp Corners
      const chevronMatrices = [];
      for (let i = 0; i < nS; i += 2) {
        const sPrev = samples[(i - 2 + nS) % nS];
        const sCur = samples[i];
        const sNext = samples[(i + 2) % nS];
        const crossY = sPrev.tx * sNext.tz - sPrev.tz * sNext.tx;
        if (Math.abs(crossY) > 0.085) {
          const outSide = crossY > 0 ? -1 : 1;
          if (track.isRailOpenAt && track.isRailOpenAt(sCur.u, outSide)) continue;
          const bankSin = Math.sin(sCur.bankAngle || 0);
          const lat = (railOffset + 0.35) * outSide;
          const yaw = Math.atan2(sCur.tx, sCur.tz) + (outSide < 0 ? 0.22 : -0.22);
          _v1.set(sCur.x + sCur.rx * lat, sCur.y + bankSin * lat + 1.55, sCur.z + sCur.rz * lat);
          _q1.setFromAxisAngle(_up, yaw);
          _v2.set(1, 1, 1);
          _m1.compose(_v1, _q1, _v2);
          chevronMatrices.push(_m1.clone());
        }
      }
      if (chevronMatrices.length > 0) {
        const chevGeo = new THREE.BoxGeometry(0.14, 0.92, 1.85);
        const chevMat = new THREE.MeshStandardMaterial({
          color: 0xe6ff00,
          emissive: 0xe6ff00,
          emissiveIntensity: 1.45,
          roughness: 0.22,
          toneMapped: true,
        });
        glowMaterials.push(chevMat);
        const chevMesh = new THREE.InstancedMesh(chevGeo, chevMat, chevronMatrices.length);
        for (let ci = 0; ci < chevronMatrices.length; ci++) {
          chevMesh.setMatrixAt(ci, chevronMatrices[ci]);
        }
        chevMesh.instanceMatrix.needsUpdate = true;
        chevMesh.computeBoundingSphere();
        chevMesh.userData.disposeGeo = true;
        chevMesh.userData.disposeMat = true;
        worldGroup.add(chevMesh);
      }

      const postStep = nS > 320 ? 2 : 1;
      const postMatrices = [];
      const refLMatrices = [];
      const refRMatrices = [];
      for (let i = 0; i < nS; i += postStep) {
        const s = samples[i];
        const bankSin = Math.sin(s.bankAngle || 0);
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);
        _v2.set(1, 1, 1);
        for (const side of [-1, 1]) {
          if (track.isRailOpenAt && track.isRailOpenAt(s.u, side)) continue;
          const postLat = (railOffset + 0.18) * side;
          _v1.set(s.x + s.rx * postLat, s.y + bankSin * postLat + 0.46, s.z + s.rz * postLat);
          _m1.compose(_v1, _q1, _v2);
          postMatrices.push(_m1.clone());

          if (i % (postStep * 3) === 0) {
            const refLat = (railOffset + 0.03) * side;
            _v1.set(s.x + s.rx * refLat, s.y + bankSin * refLat + 0.66, s.z + s.rz * refLat);
            _m1.compose(_v1, _q1, _v2);
            if (side < 0) refLMatrices.push(_m1.clone());
            else refRMatrices.push(_m1.clone());
          }
        }
      }

      if (postMatrices.length > 0) {
        const postGeo = new THREE.BoxGeometry(0.14, 1.24, 0.14);
        const postsMesh = new THREE.InstancedMesh(postGeo, railPostMat, postMatrices.length);
        for (let i = 0; i < postMatrices.length; i++) {
          postsMesh.setMatrixAt(i, postMatrices[i]);
        }
        postsMesh.instanceMatrix.needsUpdate = true;
        postsMesh.computeBoundingSphere();
        postsMesh.castShadow = !isSoftwareGl;
        postsMesh.receiveShadow = true;
        postsMesh.userData.disposeGeo = true;
        worldGroup.add(postsMesh);
      }

      if (refLMatrices.length > 0 && refRMatrices.length > 0) {
        const refGeo = new THREE.BoxGeometry(0.05, 0.13, 0.24);
        const refLMat = new THREE.MeshStandardMaterial({
          color: 0xe2f2ff,
          emissive: 0xbae6fd,
          emissiveIntensity: 1.4,
          roughness: 0.22,
          metalness: 0.2,
          toneMapped: true,
        });
        const refRMat = new THREE.MeshStandardMaterial({
          color: 0xfde68a,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.45,
          roughness: 0.22,
          metalness: 0.2,
          toneMapped: true,
        });
        glowMaterials.push(refLMat, refRMat);

        const refLMesh = new THREE.InstancedMesh(refGeo, refLMat, refLMatrices.length);
        for (let i = 0; i < refLMatrices.length; i++) refLMesh.setMatrixAt(i, refLMatrices[i]);
        refLMesh.instanceMatrix.needsUpdate = true;
        refLMesh.computeBoundingSphere();
        refLMesh.userData.disposeGeo = true;
        refLMesh.userData.disposeMat = true;

        const refRMesh = new THREE.InstancedMesh(refGeo, refRMat, refRMatrices.length);
        for (let i = 0; i < refRMatrices.length; i++) refRMesh.setMatrixAt(i, refRMatrices[i]);
        refRMesh.instanceMatrix.needsUpdate = true;
        refRMesh.computeBoundingSphere();
        refRMesh.userData.disposeMat = true;

        worldGroup.add(refLMesh, refRMesh);
      }
    }

    // Shared terrain helpers using precomputed groundDef/mlDef/terrainCheckPts above so foliage & boulders sit flush!

    function resolveGroundY(wx, wz, sampleY, offsetDist) {
      if (!mlDef) return sampleY - 0.18;
      const inMl =
        Math.abs(wx - mlDef.center[0]) <= mlDef.size[0] * 0.49 &&
        Math.abs(wz - mlDef.center[2]) <= mlDef.size[2] * 0.49;
      if (!inMl) return sampleY - 0.18;
      const tY = terrainHeightfield
        ? sampleBakedTerrainHeight(terrainHeightfield, wx, wz)
        : sampleTerrainHeight(wx, wz, mlTopY, terrainCheckPts, roadW);
      // Smoothly transition from road shoulder level (near road) to sculpted hill elevation (further out)
      const roadBlend = Math.max(0, Math.min(1, (offsetDist - (roadW + 3.2)) / 10.0));
      return sampleY * (1 - roadBlend) + tY * roadBlend;
    }

    function insideMainland(wx, wz) {
      if (!mlDef) return true;
      return (
        Math.abs(wx - mlDef.center[0]) <= mlDef.size[0] * 0.48 &&
        Math.abs(wz - mlDef.center[2]) <= mlDef.size[2] * 0.48
      );
    }

    // 2c. Retroreflective Cat's Eyes / Road Studs & Spatial Chunked Instanced Foliage / Boulders (Frustum + Distance LOD)
    const catEyeAmberMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.45,
      roughness: 0.18,
      metalness: 0.25,
      toneMapped: true,
    });
    const catEyeWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xe2f2ff,
      emissive: 0xbae6fd,
      emissiveIntensity: 1.35,
      roughness: 0.18,
      metalness: 0.25,
      toneMapped: true,
    });
    glowMaterials.push(catEyeAmberMat, catEyeWhiteMat);

    const chunkBuckets = [];
    for (let c = 0; c < NUM_WORLD_CHUNKS; c++) {
      const midIdx = Math.min(nS - 1, Math.floor(((c + 0.5) / NUM_WORLD_CHUNKS) * nS));
      const ms = samples[midIdx];
      chunkBuckets.push({
        cx: ms.x,
        cz: ms.z,
        grassMatrices: [],
        grassColors: [],
        shrubMatrices: [],
        shrubColors: [],
        coniferMatrices: [],
        palmMatrices: [],
        cactusMatrices: [],
        boulderMatrices: [],
        catBodyMatrices: [],
        catAmberMatrices: [],
        catWhiteMatrices: [],
      });
    }

    const poleMatrices = [];
    const headMatrices = [];

    for (let i = 0; i < nS; i++) {
      const s = samples[i];
      const cIdx = Math.min(NUM_WORLD_CHUNKS - 1, Math.floor((i / nS) * NUM_WORLD_CHUNKS));
      const cb = chunkBuckets[cIdx];

      const bankSin = Math.sin(s.bankAngle || 0);
      // Centerline Amber Cat's Eyes & Outer Lane Divider White Cat's Eyes
      if (i % 2 === 0) {
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);
        _v2.set(1, 1, 1);

        _v1.set(s.x, s.y + 0.022, s.z);
        _m1.compose(_v1, _q1, _v2);
        cb.catBodyMatrices.push(_m1.clone());
        _v1.set(s.x, s.y + 0.028, s.z);
        _m1.compose(_v1, _q1, _v2);
        cb.catAmberMatrices.push(_m1.clone());

        if (i % 4 === 0) {
          for (const laneSide of [-1, 1]) {
            const laneLat = roadW * 0.48 * laneSide;
            const laneY = s.y + bankSin * laneLat;
            _v1.set(s.x + s.rx * laneLat, laneY + 0.022, s.z + s.rz * laneLat);
            _m1.compose(_v1, _q1, _v2);
            cb.catBodyMatrices.push(_m1.clone());
            _v1.set(s.x + s.rx * laneLat, laneY + 0.028, s.z + s.rz * laneLat);
            _m1.compose(_v1, _q1, _v2);
            cb.catWhiteMatrices.push(_m1.clone());
          }
        }
      }

      if (i % 8 === 0) {
        const side = i % 16 === 0 ? 1 : -1;
        if (!(track.isRailOpenAt && track.isRailOpenAt(s.u, side))) {
          const poleLat = (roadW + 2.7) * side;
          const poleBaseY = s.y + bankSin * poleLat;
          const px = s.x + s.rx * poleLat;
          const pz = s.z + s.rz * poleLat;
          const yaw = Math.atan2(s.rx * side, s.rz * side);
          _v1.set(px, poleBaseY - 0.1, pz);
          _q1.setFromAxisAngle(_up, yaw);
          _v2.set(1, 1, 1);
          _m1.compose(_v1, _q1, _v2);
          poleMatrices.push(_m1.clone());

          const hx = px - s.rx * side * 1.05;
          const hy = poleBaseY + 7.65;
          const hz = pz - s.rz * side * 1.05;
          _v1.set(hx, hy, hz);
          _q1.setFromAxisAngle(_up, Math.atan2(s.tx, s.tz));
          _m1.compose(_v1, _q1, _v2);
          headMatrices.push(_m1.clone());
          streetLampPositions.push({ x: hx, y: hy - 0.4, z: hz });
        }
      }

      if (!isTokyoBiome) {
        const onNevadaDamOrBridge = isNevadaBiome && ((s.u >= 0.27 && s.u <= 0.455) || (s.u >= 0.475 && s.u <= 0.595));
        for (const side of [-1, 1]) {
          if (!isNevadaBiome) {
            const clumpsPerSide = 4;
            for (let k = 0; k < clumpsPerSide; k++) {
              const hash = Math.sin(i * 12.9898 + side * 78.233 + k * 37.719) * 43758.5453;
              const frac = hash - Math.floor(hash);
              const off = roadW + 2.8 + frac * 11.5;
              const gx = s.x + s.rx * off * side;
              const gz = s.z + s.rz * off * side;
              if (!insideMainland(gx, gz)) continue;
              const gy = resolveGroundY(gx, gz, s.y - 0.14, off) - 0.08;
              const sc = 0.85 + ((frac * 7.3) % 1) * 0.85;
              _v1.set(gx, gy, gz);
              _q1.setFromAxisAngle(_up, frac * Math.PI * 2);
              _v2.set(sc, sc * (0.85 + frac * 0.42), sc);
              _m1.compose(_v1, _q1, _v2);
              cb.grassMatrices.push(_m1.clone());

              const tint = 0.84 + ((i * 17 + k * 29) % 100) * 0.0032;
              cb.grassColors.push(new THREE.Color(tint * 0.94, tint * 1.06, tint * 0.88));
            }
          }

          if (!onNevadaDamOrBridge && i % 3 === 1) {
            const h2 = Math.sin(i * 41.23 + side * 19.7) * 43758.5453;
            const f2 = h2 - Math.floor(h2);
            const sOff = roadW + 5.2 + f2 * 12.0;
            const sx = s.x + s.rx * sOff * side;
            const sz = s.z + s.rz * sOff * side;
            if (insideMainland(sx, sz)) {
              const sy = resolveGroundY(sx, sz, s.y - 0.16, sOff) - 0.10;
              const sc = 0.82 + ((f2 * 13.7) % 1) * 0.78;
              _v1.set(sx, sy, sz);
              _q1.setFromAxisAngle(_up, f2 * Math.PI * 2);
              _v2.set(sc, sc * (0.86 + f2 * 0.34), sc);
              _m1.compose(_v1, _q1, _v2);
              cb.shrubMatrices.push(_m1.clone());

              const st = 0.82 + ((i * 23 + (side > 0 ? 11 : 3)) % 100) * 0.0034;
              if (isNevadaBiome) cb.shrubColors.push(new THREE.Color(st * 0.88, st * 0.82, st * 0.56));
              else cb.shrubColors.push(new THREE.Color(st * 0.92, st * 1.05, st * 0.86));
            }
          }
        }

        if (!onNevadaDamOrBridge && i % 5 === 2) {
          for (const side of [-1, 1]) {
            const offset = roadW + 10.0 + ((i * 7 + (side > 0 ? 5 : 1)) % 18);
            const tx = s.x + s.rx * offset * side;
            const tz = s.z + s.rz * offset * side;
            if (!insideMainland(tx, tz)) continue;
            const ty = resolveGroundY(tx, tz, s.y - 0.25, offset) - 0.28;
            const sc = 0.88 + ((i * 13 + (side > 0 ? 5 : 2)) % 10) * 0.052;
            _v1.set(tx, ty, tz);
            _q1.setFromAxisAngle(_up, (i * 1.73 + (side > 0 ? 1.1 : 0)) % (Math.PI * 2));
            _v2.set(sc, sc * (0.96 + ((i * 3) % 5) * 0.05), sc);
            _m1.compose(_v1, _q1, _v2);

            if (isNevadaBiome || (isNeonCanyonBiome && s.u >= 0.30 && s.u <= 0.68)) {
              cb.cactusMatrices.push(_m1.clone());
            } else if (hasCoastalPalms && ((i + (side > 0 ? 1 : 0)) % 3 !== 0)) {
              cb.palmMatrices.push(_m1.clone());
            } else {
              cb.coniferMatrices.push(_m1.clone());
            }

            // Roadside & cliff-base rock boulders scattered naturally across non-Tokyo biomes
            if (isNevadaBiome || (i + (side > 0 ? 1 : 0)) % 2 === 0) {
              const bOff = offset + (isNeonCanyonBiome || isNevadaBiome ? 3.6 : 2.8);
              const bx = s.x + s.rx * bOff * side + s.tx * (side > 0 ? 2.4 : -2.1);
              const bz = s.z + s.rz * bOff * side + s.tz * (side > 0 ? 2.4 : -2.1);
              if (insideMainland(bx, bz)) {
                const by = resolveGroundY(bx, bz, s.y - 0.3, bOff) - 0.26;
                const bsc = (isNevadaBiome ? 0.95 : 0.72) + ((i * 19 + (side > 0 ? 7 : 3)) % 10) * 0.09;
                _v1.set(bx, by, bz);
                _q1.setFromAxisAngle(_up, (i * 2.3 + side) % (Math.PI * 2));
                _v2.set(bsc * 1.15, bsc * 0.80, bsc);
                _m1.compose(_v1, _q1, _v2);
                cb.boulderMatrices.push(_m1.clone());
              }
            }
          }
        }
      }

      if (i % 44 === 0 && !((isIcelandBiome || isNeonCanyonBiome || isTokyoBiome || isNevadaBiome) && i === 0)) {
        addGateArch(s, roadW, 11.2, i === 0 ? 0xf59e0b : 0x06b6d4, 0);
      }
    }

    // Build Chunked InstancedMeshes for Frustum Culling + Distance LOD Recycling
    const nevadaBoulderMat = isNevadaBiome
      ? new THREE.MeshStandardMaterial({
          color: 0xc2704a,
          map: pbr.nevadaCanyonRockAlbedo || pbr.sandstoneAlbedo || pbr.rockAlbedo,
          normalMap: pbr.nevadaCanyonRockNormal || pbr.rockNormal,
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughnessMap: pbr.nevadaCanyonRockRoughness || pbr.rockRoughness,
          roughness: 0.92,
          metalness: 0.04,
        })
      : null;
    const activeBoulderMat = isIcelandBiome ? basaltBoulderMat : isNevadaBiome ? nevadaBoulderMat : graniteBoulderMat;
    for (let c = 0; c < chunkBuckets.length; c++) {
      const cb = chunkBuckets[c];
      const chunkEntry = {
        cx: cb.cx,
        cz: cb.cz,
        grassMesh: null,
        grassMax: cb.grassMatrices.length,
        shrubMesh: null,
        shrubMax: cb.shrubMatrices.length,
        midMeshes: [],
        nearMeshes: [],
      };

      if (cb.grassMatrices.length > 0) {
        const gm = new THREE.InstancedMesh(grassGeo, grassMat, cb.grassMatrices.length);
        for (let i = 0; i < cb.grassMatrices.length; i++) {
          gm.setMatrixAt(i, cb.grassMatrices[i]);
          gm.setColorAt(i, cb.grassColors[i]);
        }
        gm.instanceMatrix.needsUpdate = true;
        if (gm.instanceColor) gm.instanceColor.needsUpdate = true;
        gm.computeBoundingSphere();
        gm.receiveShadow = false;
        worldGroup.add(gm);
        chunkEntry.grassMesh = gm;
        grassMaxCount += cb.grassMatrices.length;
      }

      if (cb.shrubMatrices.length > 0) {
        const sm = new THREE.InstancedMesh(shrubGeo, shrubMat, cb.shrubMatrices.length);
        for (let i = 0; i < cb.shrubMatrices.length; i++) {
          sm.setMatrixAt(i, cb.shrubMatrices[i]);
          sm.setColorAt(i, cb.shrubColors[i]);
        }
        sm.instanceMatrix.needsUpdate = true;
        if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
        sm.computeBoundingSphere();
        sm.receiveShadow = true;
        sm.castShadow = false;
        worldGroup.add(sm);
        chunkEntry.shrubMesh = sm;
        shrubMaxCount += cb.shrubMatrices.length;
      }

      if (cb.coniferMatrices.length > 0) {
        const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, cb.coniferMatrices.length);
        const canopies = new THREE.InstancedMesh(pineCanopyGeo, pineCanopyMat, cb.coniferMatrices.length);
        for (let i = 0; i < cb.coniferMatrices.length; i++) {
          trunks.setMatrixAt(i, cb.coniferMatrices[i]);
          canopies.setMatrixAt(i, cb.coniferMatrices[i]);
          const tint = 0.84 + ((i * 29) % 100) * 0.0030;
          if (isIcelandBiome) _c1.setRGB(tint * 0.86, tint * 0.99, tint * 1.04);
          else _c1.setRGB(tint * 0.94, tint * 1.05, tint * 0.90);
          canopies.setColorAt(i, _c1);
        }
        trunks.instanceMatrix.needsUpdate = true;
        canopies.instanceMatrix.needsUpdate = true;
        if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
        trunks.computeBoundingSphere();
        canopies.computeBoundingSphere();
        trunks.castShadow = !isSoftwareGl;
        canopies.castShadow = !isSoftwareGl;
        canopies.receiveShadow = true;
        worldGroup.add(trunks, canopies);
        chunkEntry.midMeshes.push(trunks, canopies);
      }

      if (cb.palmMatrices.length > 0) {
        const pTrunks = new THREE.InstancedMesh(palmTrunkGeo, trunkMat, cb.palmMatrices.length);
        const pCrowns = new THREE.InstancedMesh(palmCrownGeo, palmCrownMat, cb.palmMatrices.length);
        for (let i = 0; i < cb.palmMatrices.length; i++) {
          pTrunks.setMatrixAt(i, cb.palmMatrices[i]);
          pCrowns.setMatrixAt(i, cb.palmMatrices[i]);
          const tint = 0.86 + ((i * 31) % 100) * 0.0028;
          _c1.setRGB(tint * 0.98, tint * 1.04, tint * 0.88);
          pCrowns.setColorAt(i, _c1);
        }
        pTrunks.instanceMatrix.needsUpdate = true;
        pCrowns.instanceMatrix.needsUpdate = true;
        if (pCrowns.instanceColor) pCrowns.instanceColor.needsUpdate = true;
        pTrunks.computeBoundingSphere();
        pCrowns.computeBoundingSphere();
        pTrunks.castShadow = !isSoftwareGl;
        pCrowns.castShadow = !isSoftwareGl;
        pCrowns.receiveShadow = true;
        worldGroup.add(pTrunks, pCrowns);
        chunkEntry.midMeshes.push(pTrunks, pCrowns);
      }

      if (cb.cactusMatrices.length > 0) {
        const cacti = new THREE.InstancedMesh(saguaroGeo, saguaroMat, cb.cactusMatrices.length);
        for (let i = 0; i < cb.cactusMatrices.length; i++) {
          cacti.setMatrixAt(i, cb.cactusMatrices[i]);
          const tint = 0.86 + ((i * 37) % 100) * 0.0028;
          _c1.setRGB(tint * 0.95, tint * 1.04, tint * 0.92);
          cacti.setColorAt(i, _c1);
        }
        cacti.instanceMatrix.needsUpdate = true;
        if (cacti.instanceColor) cacti.instanceColor.needsUpdate = true;
        cacti.computeBoundingSphere();
        cacti.castShadow = !isSoftwareGl;
        cacti.receiveShadow = true;
        worldGroup.add(cacti);
        chunkEntry.midMeshes.push(cacti);
      }

      if (cb.boulderMatrices.length > 0) {
        const boulders = new THREE.InstancedMesh(canyonBoulderGeo, activeBoulderMat, cb.boulderMatrices.length);
        for (let i = 0; i < cb.boulderMatrices.length; i++) {
          boulders.setMatrixAt(i, cb.boulderMatrices[i]);
          const tint = 0.84 + ((i * 43) % 100) * 0.0032;
          if (isIcelandBiome) _c1.setRGB(tint * 0.78, tint * 0.86, tint * 0.96);
          else _c1.setRGB(tint * 0.94, tint * 0.97, tint * 1.02);
          boulders.setColorAt(i, _c1);
        }
        boulders.instanceMatrix.needsUpdate = true;
        if (boulders.instanceColor) boulders.instanceColor.needsUpdate = true;
        boulders.computeBoundingSphere();
        boulders.castShadow = false;
        boulders.receiveShadow = true;
        worldGroup.add(boulders);
        chunkEntry.midMeshes.push(boulders);
      }

      if (cb.catBodyMatrices.length > 0) {
        const catBody = new THREE.InstancedMesh(catEyeBodyGeo, catEyeBodyMat, cb.catBodyMatrices.length);
        for (let i = 0; i < cb.catBodyMatrices.length; i++) catBody.setMatrixAt(i, cb.catBodyMatrices[i]);
        catBody.instanceMatrix.needsUpdate = true;
        catBody.computeBoundingSphere();
        worldGroup.add(catBody);
        chunkEntry.nearMeshes.push(catBody);
      }
      if (cb.catAmberMatrices.length > 0) {
        const catAmb = new THREE.InstancedMesh(catEyeLensGeo, catEyeAmberMat, cb.catAmberMatrices.length);
        for (let i = 0; i < cb.catAmberMatrices.length; i++) catAmb.setMatrixAt(i, cb.catAmberMatrices[i]);
        catAmb.instanceMatrix.needsUpdate = true;
        catAmb.computeBoundingSphere();
        worldGroup.add(catAmb);
        chunkEntry.nearMeshes.push(catAmb);
      }
      if (cb.catWhiteMatrices.length > 0) {
        const catWh = new THREE.InstancedMesh(catEyeLensGeo, catEyeWhiteMat, cb.catWhiteMatrices.length);
        for (let i = 0; i < cb.catWhiteMatrices.length; i++) catWh.setMatrixAt(i, cb.catWhiteMatrices[i]);
        catWh.instanceMatrix.needsUpdate = true;
        catWh.computeBoundingSphere();
        worldGroup.add(catWh);
        chunkEntry.nearMeshes.push(catWh);
      }

      worldChunks.push(chunkEntry);
    }

    if (poleMatrices.length > 0) {
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, poleMatrices.length);
      const heads = new THREE.InstancedMesh(lampHeadGeo, lampGlowMat, headMatrices.length);
      for (let i = 0; i < poleMatrices.length; i++) {
        poles.setMatrixAt(i, poleMatrices[i]);
        heads.setMatrixAt(i, headMatrices[i]);
      }
      poles.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      poles.computeBoundingSphere();
      heads.computeBoundingSphere();
      poles.castShadow = !isSoftwareGl;
      worldGroup.add(poles, heads);
      glowMaterials.push(lampGlowMat);
    }

    // 5. Speed Trap Radar Gate & Drift Zone Arches
    if (track.speedTrapSample) {
      addGateArch(track.speedTrapSample, roadW, 11.8, 0xf43f5e, 6.2);
    }
    if (track.driftZone) {
      if (track.driftZone.startSample) addGateArch(track.driftZone.startSample, roadW, 11.4, 0xf59e0b, 5.4);
      if (track.driftZone.endSample) addGateArch(track.driftZone.endSample, roadW, 11.4, 0xa855f7, 5.4);
    }
    if (track.speedZone) {
      if (track.speedZone.startSample) addGateArch(track.speedZone.startSample, roadW, 11.4, 0x10b981, 5.8);
      if (track.speedZone.endSample) addGateArch(track.speedZone.endSample, roadW, 11.4, 0x34d399, 5.8);
    }

    // 5a. Overhead Highway Gantry Road Signs (Procedural Reflective Signage per Biome)
    {
      const gantrySpecsByTrack = {
        iceland: [
          ["RT 1", "GEOTHERMAL STATION", "LAVA CHASM BRIDGE  1 KM", "#0f3d5e"],
          ["SPLIT", "BASALT / ICE CAVERN", "CHOOSE SHORTCUT ROUTE", "#0f4c5c"],
          ["RT 1", "FJORD SUSPENSION", "SNOWY HAIRPINS AHEAD", "#1e3a8a"],
          ["HARBOR", "REYKJANES QUAY", "COASTAL NITRO · FINISH", "#0f3d5e"],
        ],
        neon_canyon: [
          ["BAY 1", "CABLE-STAYED BRIDGE", "HARBOR SUSPENSION SPAN", "#1e3a8a"],
          ["SPLIT", "SUBWAY / VIADUCT", "CHOOSE SHORTCUT ROUTE", "#0f4c5c"],
          ["US 89", "RED-ROCK CANYON", "SWITCHBACKS & TUNNEL", "#7c2d12"],
          ["EXP 7", "NEON ENTERTAINMENT", "HARBORFRONT FINISH", "#4c1d95"],
        ],
        tokyo: [
          ["C1", "RAINBOW BAY BRIDGE", "TOKYO BAY SUSPENSION SPAN", "#0b5d3b", "レインボーブリッジ"],
          ["B", "SHUTO VIADUCT / YAMATE", "LEFT VIADUCT · RIGHT TUNNEL", "#0b5d3b", "首都高湾岸線・山手"],
          ["C1", "GINZA · TOKYO TOWER", "ETC EXPRESS INTERCHANGE", "#0b5d3b", "銀座・東京タワー"],
          ["K5", "DAIKOKU HARBOR · SHIBUYA", "DOCKLANDS · FINISH STRAIGHT", "#0b5d3b", "大黒ふ頭・渋谷"],
        ],
        nevada: [
          ["US 93", "HYDRO-DAM INTAKE", "BOULDER GORGE · 1 KM", "#7c2d12"],
          ["SPLIT", "DAM CREST / SPILLWAY", "LEFT CREST · RIGHT BORE TUNNEL", "#0f4c5c"],
          ["US 93", "STEEL GORGE BRIDGE", "SOLAR POWER PLANT AHEAD", "#9a3412"],
          ["NV 93", "RED-ROCK SWITCHBACKS", "MOJAVE OUTPOST · FINISH", "#7c2d12"],
        ],
      };
      const gantryList = gantrySpecsByTrack[track.key] || gantrySpecsByTrack.iceland;
      const gantryFracs = isIcelandBiome
        ? [0.11, 0.345, 0.525, 0.885]
        : isNeonCanyonBiome
          ? [0.085, 0.262, 0.455, 0.895]
          : isTokyoBiome
            ? [0.095, 0.268, 0.485, 0.895]
            : isNevadaBiome
              ? [0.115, 0.268, 0.468, 0.885]
              : [0.14, 0.39, 0.64, 0.87];
      for (let gi = 0; gi < gantryFracs.length; gi++) {
        const idx = Math.floor(gantryFracs[gi] * nS) % nS;
        const spec = gantryList[gi % gantryList.length];
        addHighwayGantry(samples[idx], roadW, spec[0], spec[1], spec[2], spec[3], spec[4]);
      }
      if (isIcelandBiome) {
        buildIcelandSetPieces(track, roadW, samples, resolveGroundY);
      }
      if (isNeonCanyonBiome) {
        buildNeonCanyonSetPieces(track, roadW, samples, resolveGroundY);
      }
      if (isTokyoBiome) {
        buildTokyoSetPieces(track, roadW, samples, resolveGroundY);

        // Session 15 — Lightweight Pooled THREE.Points Midnight Rain Streaks (MEDIUM-ULTRA only, auto-hidden inside tunnels & DODO/LOW)
        const rainCount = isSoftwareGl ? 320 : 860;
        const rainPos = new Float32Array(rainCount * 3);
        const rainVel = new Float32Array(rainCount);
        const rainOffsets = new Float32Array(rainCount * 3);
        for (let ri = 0; ri < rainCount; ri++) {
          const ox = (Math.random() - 0.5) * 68;
          const oy = Math.random() * 26;
          const oz = (Math.random() - 0.5) * 68;
          rainOffsets[ri * 3] = ox;
          rainOffsets[ri * 3 + 1] = oy;
          rainOffsets[ri * 3 + 2] = oz;
          rainPos[ri * 3] = ox;
          rainPos[ri * 3 + 1] = oy;
          rainPos[ri * 3 + 2] = oz;
          rainVel[ri] = 28 + Math.random() * 14;
        }
        const rainGeo = new THREE.BufferGeometry();
        rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
        const rainMat = new THREE.PointsMaterial({
          color: 0xbae6fd,
          size: 0.24,
          transparent: true,
          opacity: 0.44,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: true,
        });
        const rainPoints = new THREE.Points(rainGeo, rainMat);
        rainPoints.frustumCulled = false;
        rainPoints.visible = false;
        worldGroup.add(rainPoints);
        tokyoRainSystem = {
          points: rainPoints,
          geo: rainGeo,
          mat: rainMat,
          offsets: rainOffsets,
          vel: rainVel,
          count: rainCount,
        };
      }
      if (isNevadaBiome) {
        buildNevadaSetPieces(track, roadW, samples, resolveGroundY);

        // Session 16 — Lightweight Pooled THREE.Points Golden-Dusk Desert Dust Motes (MEDIUM-ULTRA only, auto-hidden inside tunnels & DODO/LOW)
        const dustCount = isSoftwareGl ? 180 : 420;
        const dustPos = new Float32Array(dustCount * 3);
        const dustOffsets = new Float32Array(dustCount * 3);
        const dustDrift = new Float32Array(dustCount);
        for (let di = 0; di < dustCount; di++) {
          const ox = (Math.random() - 0.5) * 78;
          const oy = 0.6 + Math.random() * 14;
          const oz = (Math.random() - 0.5) * 78;
          dustOffsets[di * 3] = ox;
          dustOffsets[di * 3 + 1] = oy;
          dustOffsets[di * 3 + 2] = oz;
          dustPos[di * 3] = ox;
          dustPos[di * 3 + 1] = oy;
          dustPos[di * 3 + 2] = oz;
          dustDrift[di] = 1.8 + Math.random() * 2.6;
        }
        const dustGeo = new THREE.BufferGeometry();
        dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
        const dustMat = new THREE.PointsMaterial({
          color: 0xf6c28b,
          size: 0.34,
          transparent: true,
          opacity: 0.36,
          depthWrite: false,
          toneMapped: true,
        });
        const dustPoints = new THREE.Points(dustGeo, dustMat);
        dustPoints.frustumCulled = false;
        dustPoints.visible = false;
        worldGroup.add(dustPoints);
        nevadaDustSystem = {
          points: dustPoints,
          geo: dustGeo,
          mat: dustMat,
          offsets: dustOffsets,
          drift: dustDrift,
          count: dustCount,
        };
      }
    }

    // 5b. Session 8 — Dynamic Curvature-Reactive Racing / Braking Line Ribbon
    {
      const lineHalfW = 0.34;
      const linePos = [];
      const lineCol = [];
      const lineIdx = [];
      const nS = samples.length;
      for (let i = 0; i <= nS; i++) {
        const s = samples[i % nS];
        // Look ahead 4 samples so braking cues warn the driver before apex entry
        const c0 = s.curv || 0;
        const cAhead1 = (samples[(i + 2) % nS].curv || 0);
        const cAhead2 = (samples[(i + 5) % nS].curv || 0);
        const curv = Math.max(c0, cAhead1 * 0.96, cAhead2 * 0.88);

        let r = 0.08, g = 0.88, b = 0.62;
        if (curv > 0.011) {
          r = 0.98; g = 0.20; b = 0.22; // Hard braking crimson
        } else if (curv > 0.0052) {
          const t = (curv - 0.0052) / (0.011 - 0.0052);
          r = 0.96 + t * 0.02;
          g = 0.68 - t * 0.48;
          b = 0.12 + t * 0.10; // Sweeper amber -> crimson
        } else if (curv > 0.0028) {
          const t = (curv - 0.0028) / (0.0052 - 0.0028);
          r = 0.08 + t * 0.88;
          g = 0.88 - t * 0.20;
          b = 0.62 - t * 0.50; // Straight emerald -> amber
        }

        const ly = s.y + 0.052;
        linePos.push(
          s.x - s.rx * lineHalfW, ly, s.z - s.rz * lineHalfW,
          s.x + s.rx * lineHalfW, ly, s.z + s.rz * lineHalfW
        );
        lineCol.push(r, g, b, r, g, b);
        if (i < nS) {
          const a = i * 2;
          const b2 = a + 1;
          const c = a + 2;
          const d = a + 3;
          lineIdx.push(a, b2, c, b2, d, c);
        }
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(linePos, 3));
      lineGeo.setAttribute("color", new THREE.Float32BufferAttribute(lineCol, 3));
      lineGeo.setIndex(lineIdx);
      const lineMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        toneMapped: false,
      });
      racingLineMesh = new THREE.Mesh(lineGeo, lineMat);
      racingLineMesh.renderOrder = 3;
      racingLineMesh.visible = false;
      racingLineMesh.userData.disposeGeo = true;
      racingLineMesh.userData.disposeMat = true;
      worldGroup.add(racingLineMesh);
    }

    // 6. Wide Symmetrical Flat Launch Ramps (Zero Roll / Zero Barrel-Roll Slant)
    const circuitFlatRamps = track.flatRamps || [];
    if (circuitFlatRamps.length > 0) {
      const cRampBodyMat = new THREE.MeshStandardMaterial({
        color: 0x1b2232,
        map: pbr.metalDeckAlbedo,
        roughness: 0.38,
        metalness: 0.62,
        envMapIntensity: 1.45,
      });
      const cRampRailMat = new THREE.MeshStandardMaterial({
        color: 0x00f0ff,
        emissive: 0x00f0ff,
        emissiveIntensity: 1.4,
        toneMapped: true,
      });
      const cRampChevMat = new THREE.MeshStandardMaterial({
        color: 0xffe600,
        emissive: 0xffe600,
        emissiveIntensity: 1.3,
        toneMapped: true,
      });
      glowMaterials.push(cRampRailMat, cRampChevMat);

      for (let i = 0; i < circuitFlatRamps.length; i++) {
        const rp = circuitFlatRamps[i];
        const rampGrp = new THREE.Group();
        const rpWidth = (rp.halfWidth || 5.4) * 2;
        const rpLen = rp.length || 22.0;
        const rpStartY = typeof rp.startY === "number" ? rp.startY : 0;
        const rpEndY = typeof rp.endY === "number" ? rp.endY : (rpStartY + (rp.height || 3.8));
        const rpHeight = Math.max(1.2, rpEndY - rpStartY);
        const rpMidY = (rpStartY + rpEndY) * 0.5;
        const rpYaw = Math.atan2(rp.dirX || 0, rp.dirZ || 1);

        const slopeLen = Math.hypot(rpLen, rpHeight);
        const slopeAng = Math.atan2(rpHeight, rpLen);
        const deckThick = 0.54;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(rpWidth, deckThick, slopeLen), cRampBodyMat);
        deck.position.set(0, -(deckThick * 0.5) * Math.cos(slopeAng), (deckThick * 0.5) * Math.sin(slopeAng));
        deck.rotation.set(-slopeAng, 0, 0);
        deck.receiveShadow = true;
        deck.castShadow = !isSoftwareGl;
        deck.userData.disposeGeo = true;
        deck.userData.isFlatLaunchRamp = true;
        deck.userData.rampId = rp.id || `flat-ramp-${i}`;

        for (const sSide of [-1, 1]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, slopeLen), cRampRailMat);
          rail.position.set(sSide * (rpWidth * 0.5 - 0.16), 0.14, 0);
          rail.rotation.set(-slopeAng, 0, 0);
          rail.userData.disposeGeo = true;
          rampGrp.add(rail);
        }
        for (let ci = 0; ci < 3; ci++) {
          const frac = (ci + 1) / 4 - 0.5;
          const bar = new THREE.Mesh(new THREE.BoxGeometry(rpWidth * 0.62, 0.06, 0.55), cRampChevMat);
          bar.position.set(0, frac * rpHeight + 0.04, frac * rpLen);
          bar.rotation.set(-slopeAng, 0, 0);
          bar.userData.disposeGeo = true;
          rampGrp.add(bar);
        }
        const pier = new THREE.Mesh(new THREE.BoxGeometry(rpWidth - 0.8, rpHeight + 1.2, 1.8), cRampBodyMat);
        pier.position.set(0, -rpHeight * 0.5 - 0.4, rpLen * 0.44);
        pier.userData.disposeGeo = true;

        rampGrp.add(deck, pier);
        rampGrp.position.set(rp.cx || 0, rpMidY, rp.cz || 0);
        rampGrp.rotation.set(0, rpYaw, 0);
        if (i === 0) {
          deck.userData.disposeMat = true;
        }
        worldGroup.add(rampGrp);
        rampGrp.updateMatrixWorld(true);
        raycastSurfaces.push(deck);
      }
    }

    // 7. Ocean Water, Mainland Terrain & Faceted Alpine Mountains
    const ground = track.def.ground || worldModel.environment;
    if (ground && ground.ocean && !isNevadaBiome) {
      const oc = ground.ocean;
      oceanMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(oc.color[0], oc.color[1], oc.color[2]).multiplyScalar(1.35),
        normalMap: pbr.waterNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.16,
        metalness: 0.25,
        envMapIntensity: 1.55,
      });
      const oceanMesh = new THREE.Mesh(new THREE.BoxGeometry(oc.size[0], oc.size[1], oc.size[2]), oceanMat);
      oceanMesh.position.set(oc.center[0], oc.center[1], oc.center[2]);
      oceanMesh.userData.disposeGeo = true;
      oceanMesh.userData.disposeMat = true;
      worldGroup.add(oceanMesh);
    }
    if (ground && ground.mainland) {
      const ml = ground.mainland;
      const topY = ml.center[1] + ml.size[1] * 0.5;
      const landTint = new THREE.Color(ml.color[0], ml.color[1], ml.color[2]).multiplyScalar(1.65);
      const landMat = new THREE.MeshStandardMaterial({
        color: landTint,
        map: isNevadaBiome && pbr.nevadaCanyonRockAlbedo ? pbr.nevadaCanyonRockAlbedo : pbr.terrainAlbedo,
        normalMap: isNevadaBiome && pbr.nevadaCanyonRockNormal ? pbr.nevadaCanyonRockNormal : pbr.terrainNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: isNevadaBiome && pbr.nevadaCanyonRockRoughness ? pbr.nevadaCanyonRockRoughness : pbr.terrainRoughness,
        aoMap: pbr.terrainAo,
        aoMapIntensity: 0.65,
        roughness: 0.94,
        metalness: 0.02,
      });
      applyTriplanarTerrainShader(landMat, {
        biomeMode: (isNeonCanyonBiome || isNevadaBiome) ? 1 : 0,
        snowAlt: isIcelandBiome ? 18.0 : isNevadaBiome ? 420.0 : 42.0,
        isCap: false,
      });
      const landGeo = prebuiltLandGeo || createSculptedTerrainGeometry(ml.size[0], ml.size[2], ml.center[0], ml.center[2], topY, samples, roadW, terrainCheckPts);
      const landMesh = new THREE.Mesh(landGeo, landMat);
      landMesh.position.set(ml.center[0], 0, ml.center[2]);
      landMesh.receiveShadow = true;
      landMesh.userData.disposeGeo = true;
      landMesh.userData.disposeMat = true;
      worldGroup.add(landMesh);
    }

    const peaks = track.def.mountainPeaks || [];
    if (peaks.length > 0) {
      if (isNeonCanyonBiome || isNevadaBiome) {
        // Layered Striated Red-Rock Sandstone Mesas & Mojave Buttes (Triplanar Shader + Full PBR)
        const mesaBaseMat = new THREE.MeshStandardMaterial({
          color: isNevadaBiome ? 0xb45a36 : 0xd99268,
          map: isNevadaBiome && pbr.nevadaCanyonRockAlbedo ? pbr.nevadaCanyonRockAlbedo : pbr.sandstoneAlbedo,
          normalMap: isNevadaBiome && pbr.nevadaCanyonRockNormal ? pbr.nevadaCanyonRockNormal : pbr.rockNormal,
          normalScale: new THREE.Vector2(1.05, 1.05),
          roughnessMap: isNevadaBiome && pbr.nevadaCanyonRockRoughness ? pbr.nevadaCanyonRockRoughness : pbr.rockRoughness,
          roughness: 0.94,
          metalness: 0.02,
        });
        applyTriplanarTerrainShader(mesaBaseMat, { biomeMode: 1, snowAlt: isNevadaBiome ? 420.0 : 95.0, isCap: false });
        const mesaCapMat = new THREE.MeshStandardMaterial({
          color: isNevadaBiome ? 0xc96b42 : 0xf4b686,
          map: isNevadaBiome && pbr.nevadaCanyonRockAlbedo ? pbr.nevadaCanyonRockAlbedo : pbr.sandstoneAlbedo,
          normalMap: isNevadaBiome && pbr.nevadaCanyonRockNormal ? pbr.nevadaCanyonRockNormal : pbr.rockNormal,
          normalScale: new THREE.Vector2(0.95, 0.95),
          roughnessMap: isNevadaBiome && pbr.nevadaCanyonRockRoughness ? pbr.nevadaCanyonRockRoughness : pbr.rockRoughness,
          roughness: 0.92,
          metalness: 0.02,
        });
        applyTriplanarTerrainShader(mesaCapMat, { biomeMode: 1, snowAlt: isNevadaBiome ? 420.0 : 60.0, isCap: !isNevadaBiome });
        for (let m = 0; m < peaks.length; m++) {
          const pk = peaks[m];
          const baseH = pk.h * 0.48;
          const capH = pk.h * 0.22;
          const base = new THREE.Mesh(createOrganicMountainGeometry(pk.w * 0.44, baseH, m + 1.1, true), mesaBaseMat);
          base.position.set(pk.x, baseH * 0.5 - 4.5, pk.z);
          base.rotation.y = m * 0.7;
          base.userData.disposeGeo = true;
          const cap = new THREE.Mesh(createOrganicMountainGeometry(pk.w * 0.24, capH, m + 3.4, true), mesaCapMat);
          cap.position.set(pk.x, baseH + capH * 0.45 - 4.5, pk.z);
          cap.rotation.y = m * 0.9;
          cap.userData.disposeGeo = true;
          if (m === 0) {
            base.userData.disposeMat = true;
            cap.userData.disposeMat = true;
          }
          worldGroup.add(base, cap);
        }
      } else {
        const rockMat = new THREE.MeshStandardMaterial({
          color: isIcelandBiome ? 0x4b5565 : 0xa4b2c4,
          map: isIcelandBiome && pbr.basaltAlbedo ? pbr.basaltAlbedo : pbr.rockAlbedo,
          normalMap: isIcelandBiome && pbr.basaltNormal ? pbr.basaltNormal : pbr.rockNormal,
          normalScale: new THREE.Vector2(1.25, 1.25),
          roughnessMap: isIcelandBiome && pbr.basaltRoughness ? pbr.basaltRoughness : pbr.rockRoughness,
          roughness: 0.90,
          metalness: 0.05,
        });
        applyTriplanarTerrainShader(rockMat, { biomeMode: 0, snowAlt: isIcelandBiome ? 18.0 : 40.0, isCap: false });
        const snowMat = new THREE.MeshStandardMaterial({
          color: 0xe6eef8,
          map: pbr.rockAlbedo,
          normalMap: pbr.rockNormal,
          normalScale: new THREE.Vector2(0.55, 0.55),
          roughnessMap: pbr.rockRoughness,
          roughness: 0.62,
          metalness: 0.04,
          envMapIntensity: 1.1,
        });
        applyTriplanarTerrainShader(snowMat, { biomeMode: 0, snowAlt: 20.0, isCap: true });
        for (let m = 0; m < peaks.length; m++) {
          const pk = peaks[m];
          const base = new THREE.Mesh(createOrganicMountainGeometry(pk.w * 0.62, pk.h * 0.88, m * 1.3 + 0.7, false), rockMat);
          base.position.set(pk.x, pk.h * 0.42 - 4.5, pk.z);
          base.userData.disposeGeo = true;
          const cap = new THREE.Mesh(createOrganicMountainGeometry(pk.w * 0.24, pk.h * 0.34, m * 1.3 + 0.7, false), snowMat);
          cap.position.set(pk.x, pk.h * 0.80 - 4.5, pk.z);
          cap.userData.disposeGeo = true;
          if (m === 0) {
            base.userData.disposeMat = true;
            cap.userData.disposeMat = true;
          }
          worldGroup.add(base, cap);
        }
      }
    }

    // 8. Towering Cyberpunk / Metro Skyline Silhouettes with Emissive Window Grids & Neon Crowns (omitted on natural Iceland & Nevada circuits)
    const rawTowers = track.def.skylineTowers || [];
    const towers = (isIcelandBiome || isNevadaBiome) ? rawTowers : (rawTowers.length > 0 ? rawTowers : [
      { x: -340, z: -260, w: 38, h: 145 },
      { x: -250, z: -310, w: 46, h: 195 },
      { x: -140, z: -340, w: 42, h: 168 },
      { x: 20, z: -355, w: 50, h: 215 },
      { x: 165, z: -330, w: 40, h: 172 },
      { x: 295, z: -270, w: 44, h: 158 },
      { x: 350, z: -120, w: 38, h: 142 },
      { x: -365, z: 180, w: 44, h: 164 },
      { x: -240, z: 325, w: 48, h: 188 },
      { x: 245, z: 315, w: 46, h: 176 },
    ]);
    if (towers.length > 0) {
      facadeMat = new THREE.MeshStandardMaterial({
        color: 0x9aa9c4,
        map: isTokyoBiome && pbr.tokyoFacadeAlbedo ? pbr.tokyoFacadeAlbedo : pbr.facadeAlbedo,
        normalMap: isTokyoBiome && pbr.tokyoFacadeNormal ? pbr.tokyoFacadeNormal : pbr.facadeNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: isTokyoBiome && pbr.tokyoFacadeRoughness ? pbr.tokyoFacadeRoughness : pbr.facadeRoughness,
        metalnessMap: isTokyoBiome ? null : pbr.facadeMetalness,
        emissive: 0xffffff,
        emissiveMap: isTokyoBiome && pbr.tokyoFacadeEmissive ? pbr.tokyoFacadeEmissive : pbr.facadeEmissive,
        emissiveIntensity: 1.15,
        metalness: 0.42,
        roughness: isTokyoBiome ? 0.48 : 0.70,
        envMapIntensity: 0.65,
      });
      const podiumMat = new THREE.MeshStandardMaterial({
        color: 0x1c2436,
        map: pbr.metalDeckAlbedo,
        normalMap: pbr.metalDeckNormal,
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.55,
        roughness: 0.52,
        envMapIntensity: 0.65,
      });
      const magCrown = new THREE.MeshStandardMaterial({ color: 0xff0055, emissive: 0xff0055, emissiveIntensity: 1.45, toneMapped: true });
      const cyanCrown = new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00f0ff, emissiveIntensity: 1.45, toneMapped: true });
      const acidCrown = new THREE.MeshStandardMaterial({ color: 0xe6ff00, emissive: 0xe6ff00, emissiveIntensity: 1.35, toneMapped: true });
      glowMaterials.push(magCrown, cyanCrown, acidCrown);

      const scaleBoxUVs = (geo, uMul, vMul) => {
        const uvAttr = geo.attributes.uv;
        for (let u = 0; u < uvAttr.count; u++) {
          uvAttr.setXY(u, uvAttr.getX(u) * uMul, uvAttr.getY(u) * vMul);
        }
      };

      for (let t = 0; t < towers.length; t++) {
        const { x: tx, z: tz, w, h } = towers[t];
        const podiumH = Math.min(12, h * 0.16);
        const mainH = h * 0.74;
        const upperH = h * 0.24;

        // Ground-level architectural podium base
        const pGeo = new THREE.BoxGeometry(w * 1.16, podiumH, w * 1.16);
        const pMesh = new THREE.Mesh(pGeo, podiumMat);
        pMesh.position.set(tx, podiumH * 0.5 - 3.5, tz);
        pMesh.userData.disposeGeo = true;
        if (t === 0) pMesh.userData.disposeMat = true;

        // Main glass curtain-wall shaft
        const bGeo = new THREE.BoxGeometry(w, mainH, w);
        scaleBoxUVs(bGeo, 1.5, Math.max(2, mainH / 28));
        const bMesh = new THREE.Mesh(bGeo, facadeMat);
        bMesh.position.set(tx, podiumH + mainH * 0.5 - 3.5, tz);
        bMesh.userData.disposeGeo = true;

        // Sculpted upper architectural setback tier
        const uGeo = new THREE.BoxGeometry(w * 0.76, upperH, w * 0.76);
        scaleBoxUVs(uGeo, 1.2, Math.max(1, upperH / 26));
        const uMesh = new THREE.Mesh(uGeo, facadeMat);
        uMesh.position.set(tx, podiumH + mainH + upperH * 0.5 - 3.5, tz);
        uMesh.userData.disposeGeo = true;

        // Illuminated neon crown parapet + mechanical penthouse spire
        const topY = podiumH + mainH + upperH - 3.5;
        const cMat = t % 3 === 0 ? magCrown : t % 3 === 1 ? cyanCrown : acidCrown;
        const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.80, 2.0, w * 0.80), cMat);
        crown.position.set(tx, topY + 1.0, tz);
        crown.userData.disposeGeo = true;

        const spireH = 8.0 + (t % 3) * 5.5;
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.65, spireH, 8), podiumMat);
        spire.position.set(tx, topY + 2.0 + spireH * 0.5, tz);
        spire.userData.disposeGeo = true;

        worldGroup.add(pMesh, bMesh, uMesh, crown, spire);
      }
    }

    // 9. Session 11 — 3D Horizon Barn Find Garage (Weathered Timber & Corrugated Steel Roof PBR)
    if (track.barnFind) {
      const bf = track.barnFind;
      const barnGroup = new THREE.Group();
      barnGroup.position.set(bf.x, bf.y, bf.z);
      barnGroup.rotation.y = bf.yaw;

      const barnWallMat = new THREE.MeshStandardMaterial({
        color: 0xd49a7a,
        map: pbr.woodAlbedo,
        normalMap: pbr.woodNormal,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: pbr.woodRoughness,
        roughness: 0.92,
        metalness: 0.04,
      });
      const barnRoofMat = new THREE.MeshStandardMaterial({
        color: 0x8a9ab0,
        map: pbr.metalDeckAlbedo,
        normalMap: pbr.metalDeckNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: pbr.metalDeckRoughness,
        roughness: 0.62,
        metalness: 0.58,
        envMapIntensity: 1.3,
      });
      const barnGlowMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.4,
        roughness: 0.25,
        toneMapped: true,
      });
      const beaconMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      glowMaterials.push(barnGlowMat);

      const walls = new THREE.Mesh(new THREE.BoxGeometry(8.2, 4.4, 10.6), barnWallMat);
      walls.position.set(0, 2.2, 0);
      walls.castShadow = !isSoftwareGl;
      walls.receiveShadow = true;
      walls.userData.disposeGeo = true;
      walls.userData.disposeMat = true;

      const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 6.6, 2.4, 4), barnRoofMat);
      roof.position.set(0, 5.6, 0);
      roof.rotation.y = Math.PI * 0.25;
      roof.scale.set(1.0, 1.0, 1.24);
      roof.userData.disposeGeo = true;
      roof.userData.disposeMat = true;

      const doorGlow = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 0.24), barnGlowMat);
      doorGlow.position.set(0, 1.65, 5.32);
      doorGlow.userData.disposeGeo = true;

      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 2.6, 46, 12, 1, true), beaconMat);
      beacon.position.set(0, 23, 0);
      beacon.userData.disposeGeo = true;
      beacon.userData.disposeMat = true;

      const padRing = new THREE.Mesh(new THREE.RingGeometry(4.8, 5.9, 24), barnGlowMat);
      padRing.rotation.x = -Math.PI * 0.5;
      padRing.position.set(0, 0.08, 6.2);
      padRing.userData.disposeGeo = true;

      barnGroup.add(walls, roof, doorGlow, beacon, padRing);
      worldGroup.add(barnGroup);
    }

    freezeStaticMatrices(worldGroup);
    applyQualitySettings();
  }

  // Phase 2 — High-Detail Hollow Profiled Tire, Concave 6-Spoke TE37 Alloy Rim, Cross-Drilled Brake Rotor & Red Brembo Caliper
  const tireProfilePts = [
    new THREE.Vector2(0.242, -0.138),
    new THREE.Vector2(0.320, -0.148),
    new THREE.Vector2(0.352, -0.128),
    new THREE.Vector2(0.358, -0.075),
    new THREE.Vector2(0.358,  0.075),
    new THREE.Vector2(0.352,  0.128),
    new THREE.Vector2(0.320,  0.148),
    new THREE.Vector2(0.242,  0.138),
  ];
  const wheelTireGeo = new THREE.LatheGeometry(tireProfilePts, 28);
  wheelTireGeo.rotateZ(Math.PI * 0.5);

  const wheelBarrelGeo = new THREE.CylinderGeometry(0.244, 0.244, 0.265, 28, 1, true);
  wheelBarrelGeo.rotateZ(Math.PI * 0.5);
  const wheelLipGeo = new THREE.TorusGeometry(0.244, 0.015, 10, 28);
  wheelLipGeo.rotateY(Math.PI * 0.5);
  const wheelHubGeo = new THREE.CylinderGeometry(0.068, 0.074, 0.09, 18);
  wheelHubGeo.rotateZ(Math.PI * 0.5);
  const wheelLugGeo = new THREE.CylinderGeometry(0.010, 0.010, 0.025, 8);
  wheelLugGeo.rotateZ(Math.PI * 0.5);
  const wheelSpokeGeo = new THREE.BoxGeometry(0.028, 0.185, 0.056);
  const wheelDiscGeo = new THREE.CylinderGeometry(0.198, 0.198, 0.024, 24);
  wheelDiscGeo.rotateZ(Math.PI * 0.5);
  const caliperGeo = new THREE.BoxGeometry(0.068, 0.158, 0.092);
  const contactShadowGeo = new THREE.PlaneGeometry(2.65, 5.25);
  contactShadowGeo.rotateX(-Math.PI * 0.5);
  const reflectionQuadGeo = new THREE.PlaneGeometry(2.3, 4.6);
  reflectionQuadGeo.rotateX(-Math.PI * 0.5);

  // Procedural Cross-Drilled Metallic Brake Rotor Texture (radial brushed steel + cooling holes!)
  const rotorCanvas = document.createElement("canvas");
  rotorCanvas.width = 256;
  rotorCanvas.height = 256;
  const rctx = rotorCanvas.getContext("2d");
  rctx.fillStyle = "#5c6470";
  rctx.fillRect(0, 0, 256, 256);
  const rg = rctx.createRadialGradient(128, 128, 36, 128, 128, 124);
  rg.addColorStop(0.0, "#1d2229");
  rg.addColorStop(0.32, "#242932");
  rg.addColorStop(0.38, "#aeb7c4");
  rg.addColorStop(0.65, "#ced6e2");
  rg.addColorStop(0.88, "#9ea8b6");
  rg.addColorStop(1.0, "#505864");
  rctx.fillStyle = rg;
  rctx.beginPath();
  rctx.arc(128, 128, 124, 0, Math.PI * 2);
  rctx.fill();
  // Concentric lathe brake pad grooves
  rctx.strokeStyle = "rgba(45, 52, 62, 0.34)";
  rctx.lineWidth = 1.2;
  for (let rad = 52; rad <= 118; rad += 6) {
    rctx.beginPath();
    rctx.arc(128, 128, rad, 0, Math.PI * 2);
    rctx.stroke();
  }
  // Cross-drilled ventilation holes (12 curved rows of 4 holes)
  rctx.fillStyle = "#141820";
  for (let i = 0; i < 12; i++) {
    const baseA = (i / 12) * Math.PI * 2;
    for (let h = 0; h < 4; h++) {
      const hr = 62 + h * 15.5;
      const ha = baseA + h * 0.085;
      rctx.beginPath();
      rctx.arc(128 + Math.cos(ha) * hr, 128 + Math.sin(ha) * hr, 3.1, 0, Math.PI * 2);
      rctx.fill();
    }
  }
  const brakeRotorTex = new THREE.CanvasTexture(rotorCanvas);
  brakeRotorTex.colorSpace = THREE.SRGBColorSpace;
  brakeRotorTex.needsUpdate = true;

  // Crisp GT-R + NISMO Front Grille Emblem CanvasTexture
  const badgeCanvas = document.createElement("canvas");
  badgeCanvas.width = 256;
  badgeCanvas.height = 64;
  const bctx = badgeCanvas.getContext("2d");
  bctx.fillStyle = "#0b0e14";
  bctx.fillRect(0, 0, 256, 64);
  // GT-R emblem block
  bctx.fillStyle = "#cbd5e1";
  bctx.fillRect(72, 12, 54, 40);
  bctx.fillStyle = "#111827";
  bctx.fillRect(75, 15, 48, 34);
  bctx.fillStyle = "#e2e8f0";
  bctx.font = "900 17px sans-serif";
  bctx.textAlign = "center";
  bctx.fillText("GT", 99, 31);
  bctx.fillStyle = "#dc1c26";
  bctx.font = "900 18px sans-serif";
  bctx.fillText("R", 99, 46);
  // Subtle NISMO tag on right
  bctx.fillStyle = "#e2e8f0";
  bctx.font = "700 13px sans-serif";
  bctx.textAlign = "left";
  bctx.fillText("nism", 148, 37);
  bctx.fillStyle = "#dc1c26";
  bctx.fillText("o", 181, 37);
  const gtrGrilleBadgeTex = new THREE.CanvasTexture(badgeCanvas);
  gtrGrilleBadgeTex.colorSpace = THREE.SRGBColorSpace;
  gtrGrilleBadgeTex.needsUpdate = true;

  const sharedTireMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pbr.tireAlbedo,
    normalMap: pbr.tireNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: pbr.tireRoughness,
    roughness: 0.90,
    metalness: 0.04,
  });
  const sharedRimMat = new THREE.MeshStandardMaterial({
    color: 0x1b2029,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: pbr.brushedMetalRoughness,
    metalness: 0.72,
    roughness: 0.30,
    envMapIntensity: 1.45,
  });
  const sharedChromeLugMat = new THREE.MeshStandardMaterial({
    color: 0xdbe3ee,
    metalness: 0.96,
    roughness: 0.18,
    envMapIntensity: 1.8,
  });
  const sharedRedAccentMat = new THREE.MeshPhysicalMaterial({
    color: 0xe01b24,
    emissive: 0x260204,
    emissiveIntensity: 0.55,
    metalness: 0.32,
    roughness: 0.24,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
  });
  const sharedCaliperMat = new THREE.MeshPhysicalMaterial({
    color: 0xe31c24,
    emissive: 0x220204,
    emissiveIntensity: 0.45,
    metalness: 0.42,
    roughness: 0.24,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    normalMap: pbr.paintFlakeNormal,
    normalScale: new THREE.Vector2(0.05, 0.05),
  });
  const sharedCarbonMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: pbr.carbonAlbedo,
    normalMap: pbr.carbonNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: pbr.carbonRoughness,
    metalness: 0.35,
    roughness: 0.42,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.35,
  });
  const sharedInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x161922,
    normalMap: pbr.carbonNormal,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughness: 0.92,
    metalness: 0.05,
  });
  const sharedGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1522,
    transmission: isSoftwareGl ? 0.0 : 0.88,
    ior: 1.5,
    thickness: 0.02,
    roughness: 0.05,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: isSoftwareGl ? 0.76 : 1.0,
    side: THREE.DoubleSide,
  });
  const sharedContactMat = new THREE.MeshBasicMaterial({
    map: pbr.contactShadow,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  [
    wheelTireGeo, wheelBarrelGeo, wheelLipGeo, wheelHubGeo, wheelLugGeo,
    wheelSpokeGeo, wheelDiscGeo, caliperGeo, contactShadowGeo, reflectionQuadGeo,
    brakeRotorTex, gtrGrilleBadgeTex,
    sharedTireMat, sharedRimMat, sharedChromeLugMat, sharedRedAccentMat,
    sharedCaliperMat, sharedCarbonMat, sharedInteriorMat, sharedGlassMat, sharedContactMat,
  ].forEach(registerSharedResource);

  const chassisGeoCache = new Map();
  function getSculptedGeos(vehicleKey) {
    if (chassisGeoCache.has(vehicleKey)) return chassisGeoCache.get(vehicleKey);
    if (vehicleKey === "porsche-911") {
      const specs = {
        len: 4.64,
        w: 2.02,
        lowH: 0.84,
        noseH: 0.54,
        rearH: 0.88,
        cabL: 2.26,
        cabW: 1.56,
        cabH: 0.50,
        cabY: 0.82,
        cabZ: -0.14,
        wing: true,
        wingY: 1.12,
        wingZ: -2.06,
        isPorsche911: true,
      };
      const entry = {
        specs,
        chassis: registerSharedResource(createPorsche911ChassisGeometry()),
        canopy: registerSharedResource(createPorsche911CanopyGeometry()),
        frontFender: registerSharedResource(createPorsche911HaunchGeometry(1.12, 0.20, 0.12)),
        rearHaunch: registerSharedResource(createPorsche911HaunchGeometry(1.24, 0.24, 0.14)),
      };
      chassisGeoCache.set(vehicleKey, entry);
      return entry;
    }
    let specs;
    if (vehicleKey === "valkyrie-gt") {
      specs = { len: 4.55, w: 2.08, lowH: 0.68, noseH: 0.48, rearH: 0.66, cabL: 2.05, cabW: 1.44, cabH: 0.42, cabY: 0.66, cabZ: -0.18, wing: true, wingY: 1.12, wingZ: -2.10 };
    } else if (vehicleKey === "touge-rx") {
      specs = { len: 4.38, w: 1.94, lowH: 0.70, noseH: 0.50, rearH: 0.68, cabL: 2.15, cabW: 1.48, cabH: 0.46, cabY: 0.68, cabZ: -0.16, wing: true, wingY: 1.14, wingZ: -1.98 };
    } else if (vehicleKey === "solaris-ev") {
      specs = { len: 4.52, w: 2.02, lowH: 0.64, noseH: 0.44, rearH: 0.62, cabL: 2.25, cabW: 1.52, cabH: 0.40, cabY: 0.62, cabZ: -0.12, wing: false, wingY: 0.95, wingZ: -2.05 };
    } else if (vehicleKey === "traffic-sedan") {
      specs = { len: 4.24, w: 1.88, lowH: 0.74, noseH: 0.56, rearH: 0.72, cabL: 2.25, cabW: 1.54, cabH: 0.50, cabY: 0.72, cabZ: -0.14, wing: false, wingY: 0, wingZ: 0 };
    } else {
      specs = { len: 4.62, w: 2.04, lowH: 0.66, noseH: 0.46, rearH: 0.64, cabL: 2.12, cabW: 1.46, cabH: 0.42, cabY: 0.64, cabZ: -0.18, wing: true, wingY: 1.16, wingZ: -2.08 };
    }
    const entry = {
      specs,
      chassis: registerSharedResource(createSculptedChassisGeometry(specs.len, specs.w, specs.lowH, specs.noseH, specs.rearH)),
      canopy: registerSharedResource(createSculptedCanopyGeometry(specs.cabL, specs.cabW, specs.cabH)),
    };
    chassisGeoCache.set(vehicleKey, entry);
    return entry;
  }

  const NITRO_PLUME_VS = /* glsl */ `
    uniform float uTime;
    uniform float uIntensity;
    uniform float uShockwave;
    uniform float uPlumeLen;
    varying vec2 vUv;
    varying vec3 vNormalDir;
    varying vec3 vViewDir;
    varying float vAxial;

    void main() {
      vUv = uv;
      vec3 pos = position;
      float axial = clamp(-pos.z / max(0.25, uPlumeLen), 0.0, 1.0);
      vAxial = axial;

      // Supersonic traveling shock swell + ionized tail whip
      float machWave = sin(axial * 20.0 - uTime * 56.0) * 0.014 * sin(axial * 3.14159);
      float tipFlutter = sin(axial * 11.0 - uTime * 39.0 + pos.x * 16.0) * 0.022 * axial * axial;
      float swell = 1.0 + machWave * (2.2 + uShockwave * 1.8) + uShockwave * 0.14 * sin(axial * 3.14159);
      pos.x *= swell;
      pos.y *= swell;
      pos.x += tipFlutter * (0.65 + uIntensity * 0.45);
      pos.y += cos(axial * 13.0 - uTime * 42.0) * 0.015 * axial * axial;

      vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
      vNormalDir = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPos.xyz);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  const NITRO_PLUME_FS = /* glsl */ `
    uniform float uTime;
    uniform float uIntensity;
    uniform float uShockwave;
    uniform float uMode;
    uniform float uIsFin;
    varying vec2 vUv;
    varying vec3 vNormalDir;
    varying vec3 vViewDir;
    varying float vAxial;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float noise2(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    void main() {
      float t = clamp(vAxial, 0.0, 1.0);
      float fadeTail = smoothstep(1.0, 0.20, t);
      float throatFade = smoothstep(0.0, 0.06, t);

      float flowU = vUv.x * 4.0;
      float flowV = t * 5.2 - uTime * 12.0;
      float n1 = noise2(vec2(flowU, flowV));
      float n2 = noise2(vec2(flowU * 2.3 + 3.1, flowV * 1.9 - uTime * 6.4));
      float streak = mix(0.68, 1.36, n1 * 0.65 + n2 * 0.35);

      // Standing supersonic Mach shock diamonds pulsing along the plasma core
      float diamondPhase = t * 15.5 - uTime * 2.8;
      float machDiamonds = pow(max(0.0, cos(diamondPhase * 3.14159)), 6.0) * (1.0 - t * 0.85) * smoothstep(0.03, 0.16, t);

      // Smooth Fresnel feather on volumetric sheath, sharp core gradient on crossed radial fins
      float centerDist = abs(vUv.x - 0.5) * 2.0;
      float finMask = pow(max(0.0, 1.0 - centerDist), 2.1);
      float ndotv = abs(dot(normalize(vViewDir), normalize(vNormalDir)));
      float sheathMask = mix(0.30, 1.0, pow(clamp(ndotv, 0.0, 1.0), 1.15));
      float radialAlpha = mix(sheathMask, finMask, uIsFin);

      vec3 nitroThroat = vec3(0.95, 1.0, 1.0);
      vec3 nitroMid = vec3(0.02, 0.88, 1.0);
      vec3 nitroTail = mix(vec3(0.14, 0.36, 1.0), vec3(0.88, 0.18, 0.96), clamp(uShockwave + t * 0.45, 0.0, 1.0));

      vec3 backfireThroat = vec3(1.0, 0.96, 0.78);
      vec3 backfireMid = vec3(1.0, 0.46, 0.05);
      vec3 backfireTail = vec3(0.95, 0.10, 0.02);

      vec3 c0 = mix(nitroThroat, backfireThroat, uMode);
      vec3 c1 = mix(nitroMid, backfireMid, uMode);
      vec3 c2 = mix(nitroTail, backfireTail, uMode);

      vec3 col = mix(c0, c1, smoothstep(0.04, 0.32, t));
      col = mix(col, c2, smoothstep(0.34, 0.92, t));
      col += c0 * machDiamonds * (1.25 + uShockwave * 0.75);

      float alpha = fadeTail * throatFade * radialAlpha * streak * (0.72 + machDiamonds * 0.48) * uIntensity;
      if (alpha < 0.01) discard;

      float hdrBoost = (1.38 + uShockwave * 0.58) * (1.0 + machDiamonds * 0.52);
      gl_FragColor = vec4(col * hdrBoost, clamp(alpha, 0.0, 1.0));
    }
  `;

  let sharedNitroGeos = null;
  function getNitroPlumeGeometries() {
    if (sharedNitroGeos) return sharedNitroGeos;
    const outerPts = [
      new THREE.Vector2(0.062, 0.00),
      new THREE.Vector2(0.125, 0.14),
      new THREE.Vector2(0.152, 0.34),
      new THREE.Vector2(0.128, 0.68),
      new THREE.Vector2(0.084, 1.14),
      new THREE.Vector2(0.036, 1.56),
      new THREE.Vector2(0.004, 1.95),
    ];
    const outerGeo = new THREE.LatheGeometry(outerPts, 18);
    outerGeo.rotateX(-Math.PI * 0.5);

    const corePts = [
      new THREE.Vector2(0.036, 0.00),
      new THREE.Vector2(0.082, 0.12),
      new THREE.Vector2(0.090, 0.28),
      new THREE.Vector2(0.064, 0.62),
      new THREE.Vector2(0.028, 0.98),
      new THREE.Vector2(0.004, 1.32),
    ];
    const coreGeo = new THREE.LatheGeometry(corePts, 14);
    coreGeo.rotateX(-Math.PI * 0.5);

    const finGeoH = new THREE.PlaneGeometry(0.32, 1.65, 1, 8);
    finGeoH.translate(0, 0.825, 0);
    finGeoH.rotateX(-Math.PI * 0.5);
    const finGeoV = finGeoH.clone();
    finGeoV.rotateZ(Math.PI * 0.5);

    const throatGeo = new THREE.PlaneGeometry(0.28, 0.28);
    [outerGeo, coreGeo, finGeoH, finGeoV, throatGeo].forEach(registerSharedResource);
    sharedNitroGeos = { outerGeo, coreGeo, finGeoH, finGeoV, throatGeo };
    return sharedNitroGeos;
  }

  function getExhaustPortsForCar(glbPath, vehicleKey, customPorts) {
    if (Array.isArray(customPorts) && customPorts.length > 0) {
      return customPorts;
    }
    const tag = `${glbPath || ""} ${vehicleKey || ""}`.toLowerCase();
    if (/mclaren/.test(tag)) {
      return [
        [-0.085, 0.56, -2.01, 0.88],
        [0.085, 0.56, -2.01, 0.88],
        [0.0, 0.585, -2.04, 1.02],
      ];
    }
    if (/nissan|gtr|r35/.test(tag)) {
      return [
        [-0.56, 0.28, -2.08, 0.94],
        [-0.41, 0.28, -2.08, 0.84],
        [0.41, 0.28, -2.08, 0.84],
        [0.56, 0.28, -2.08, 0.94],
      ];
    }
    if (/porsche|gt3/.test(tag)) {
      return [
        [-0.115, 0.27, -2.14, 0.98],
        [0.115, 0.27, -2.14, 0.98],
      ];
    }
    if (/corvette|c7/.test(tag)) {
      return [
        [-0.165, 0.29, -2.14, 0.82],
        [-0.055, 0.29, -2.14, 0.82],
        [0.055, 0.29, -2.14, 0.82],
        [0.165, 0.29, -2.14, 0.82],
      ];
    }
    if (/veneno|lamborghini/.test(tag)) {
      return [
        [-0.155, 0.34, -2.14, 0.94],
        [0.155, 0.34, -2.14, 0.94],
        [-0.065, 0.29, -2.14, 0.82],
        [0.065, 0.29, -2.14, 0.82],
      ];
    }
    if (/bolide|bugatti/.test(tag)) {
      return [
        [-0.105, 0.39, -2.14, 0.88],
        [0.105, 0.39, -2.14, 0.88],
        [-0.105, 0.29, -2.14, 0.88],
        [0.105, 0.29, -2.14, 0.88],
      ];
    }
    if (/ferrari|laferrari/.test(tag)) {
      return [
        [-0.56, 0.29, -2.14, 0.92],
        [-0.42, 0.29, -2.14, 0.82],
        [0.42, 0.29, -2.14, 0.82],
        [0.56, 0.29, -2.14, 0.92],
      ];
    }
    if (/audi|r8/.test(tag)) {
      return [
        [-0.52, 0.29, -2.14, 1.04],
        [0.52, 0.29, -2.14, 1.04],
      ];
    }
    if (/fenyr/.test(tag)) {
      return [
        [-0.48, 0.31, -2.14, 1.00],
        [0.48, 0.31, -2.14, 1.00],
      ];
    }
    if (/dodge|dart/.test(tag)) {
      return [
        [-0.52, 0.27, -2.14, 0.96],
        [0.52, 0.27, -2.14, 0.96],
      ];
    }
    return [
      [-0.44, 0.27, -2.18, 1.0],
      [0.44, 0.27, -2.18, 1.0],
    ];
  }

  function syncHeroExhaustLayout(car, glbPath, customPorts) {
    if (!car || !car.exhaustFlames || car.exhaustFlames.length === 0) return;
    const ports = getExhaustPortsForCar(glbPath, car.vehicleKey, customPorts);
    car.activeExhaustPorts = ports;
    car.activeExhaustCount = Math.min(car.exhaustFlames.length, ports.length);
    for (let i = 0; i < car.exhaustFlames.length; i++) {
      const fl = car.exhaustFlames[i];
      if (i < car.activeExhaustCount) {
        const p = ports[i];
        fl.position.set(p[0], p[1], p[2]);
        fl.userData.baseScale = p[3] || 1.0;
      } else {
        fl.visible = false;
      }
    }
  }

  function createCompositeCar(vehicleKey, liveryHex, isHero) {
    const root = new THREE.Group();
    root.rotation.order = "YXZ";

    if (vehicleKey === "ghost-holo") {
      const geos = getSculptedGeos("porsche-911");
      const holoMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.36,
        wireframe: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const body = new THREE.Mesh(geos.chassis, holoMat);
      const cab = new THREE.Mesh(geos.canopy, holoMat);
      cab.position.set(0, geos.specs.cabY, geos.specs.cabZ);
      root.add(body, cab);
      return { root, wheels: [], wheelPivots: [], wheelBaseY: [], frontPivots: [], brakeDiscMat: null, headMat: null, ringMat: null, tailMat: null, headSpots: [], reflectMat: null, paintMat: null, livery: liveryHex, vehicleKey };
    }

    const geos = getSculptedGeos(vehicleKey);
    const sp = geos.specs;

    // Phase 2 — Hero Car Clearcoat Metallic Paint (MeshPhysicalMaterial + Micro-Flake Normal & Roughness Maps)
    const paintMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(liveryHex || "#1b3d7a"),
      metalness: vehicleKey === "traffic-sedan" ? 0.45 : 0.62,
      roughness: vehicleKey === "traffic-sedan" ? 0.36 : 0.22,
      roughnessMap: pbr.paintFlakeRoughness,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: isHero ? 2.10 : 1.30,
      normalMap: pbr.paintFlakeNormal,
      normalScale: new THREE.Vector2(0.06, 0.06),
    });

    // Session 12 — Sprung Chassis Group (enables live Pro-Tuning Ride Height without lifting tires off asphalt)
    const sprungGroup = new THREE.Group();
    root.add(sprungGroup);

    const bodyMesh = new THREE.Mesh(geos.chassis, paintMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    sprungGroup.add(bodyMesh);

    // Sculpted Nissan GT-R (R35) Nismo Aero Kit, Carbon V-Motion Grille, Red Nismo Pinstripes, Hood Vents & Coupe Pillars
    if (sp.isPorsche911) {
      const darkTrimMat = new THREE.MeshStandardMaterial({
        color: 0x0c0f15,
        roughness: 0.32,
        metalness: 0.42,
        envMapIntensity: 1.15,
      });
      const grilleMeshMat = new THREE.MeshStandardMaterial({
        color: 0x080b10,
        roughness: 0.68,
        metalness: 0.30,
      });

      // Dark subtle wheel-arch trim eyebrows flush with the widebody fenders
      const archRingGeo = new THREE.TorusGeometry(0.39, 0.018, 8, 22, Math.PI);
      archRingGeo.rotateY(Math.PI * 0.5);
      for (const [wx, wz] of [[-0.96, 1.38], [0.96, 1.38], [-0.99, -1.32], [0.99, -1.32]]) {
        const ar = new THREE.Mesh(archRingGeo, darkTrimMat);
        ar.position.set(wx, 0.355, wz);
        sprungGroup.add(ar);
      }

      // Seamless contoured body-colored coupe roof skin hugging the exact lofted canopy curvature
      const roofSkinGeo = createLoftedBodyGeometry(
        [
          { z: -0.92, yEdge: 1.115, yTop: 1.135, w: 0.52 },
          { z: -0.60, yEdge: 1.242, yTop: 1.268, w: 0.575 },
          { z: -0.18, yEdge: 1.275, yTop: 1.298, w: 0.585 },
          { z:  0.22, yEdge: 1.246, yTop: 1.270, w: 0.565 },
          { z:  0.40, yEdge: 1.185, yTop: 1.205, w: 0.545 },
        ],
        (s) => [
          [0.0, s.yEdge - 0.014],
          [s.w, s.yEdge - 0.008],
          [s.w * 0.96, s.yEdge + 0.006],
          [s.w * 0.55, s.yTop],
          [0.0, s.yTop + 0.006],
        ]
      );
      const roofPanel = new THREE.Mesh(roofSkinGeo, paintMat);
      roofPanel.position.set(0, 0, sp.cabZ);
      roofPanel.castShadow = true;
      sprungGroup.add(roofPanel);

      for (const side of [-1, 1]) {
        // Sleek signature R35 gloss-black A-pillars hugging the windshield contour cleanly
        const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.036, 0.72), darkTrimMat);
        aPillar.position.set(side * 0.625, sp.cabY + 0.245, sp.cabZ + 0.54);
        aPillar.rotation.set(0.56, side * -0.15, side * 0.22);
        sprungGroup.add(aPillar);

        // Flush sculpted body-colored C-pillar sail panels tapering smoothly into rear quarter haunches
        const cPillar = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.11, 0.72), paintMat);
        cPillar.position.set(side * 0.615, sp.cabY + 0.23, sp.cabZ - 0.72);
        cPillar.rotation.set(-0.46, side * 0.11, side * -0.22);
        sprungGroup.add(cPillar);

        // Dual recessed carbon-fiber hood heat-extractor vents flush on hood surface
        const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.020, 0.38), sharedCarbonMat);
        hoodVent.position.set(side * 0.36, 0.802, 1.24);
        hoodVent.rotation.set(0.14, side * 0.06, 0);
        sprungGroup.add(hoodVent);

        // Front fender aero vent + brushed metallic GT-R fender badge behind front wheel arch
        const fenderVent = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.20, 0.13), darkTrimMat);
        fenderVent.position.set(side * 0.985, 0.58, 0.78);
        const fenderBadge = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.048, 0.10), sharedChromeLugMat);
        fenderBadge.position.set(side * 0.988, 0.66, 0.76);
        sprungGroup.add(fenderVent, fenderBadge);

        // Carbon-fiber side skirt + vivid crimson Nismo lower trim pinstripe hugging sill
        const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.080, 1.98), sharedCarbonMat);
        skirt.position.set(side * 0.925, 0.168, 0.04);
        const skirtRed = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.024, 2.00), sharedRedAccentMat);
        skirtRed.position.set(side * 0.932, 0.138, 0.04);
        sprungGroup.add(skirt, skirtRed);

        // Sculpted aero side mirror (gloss-black/carbon shell + Nismo red pinstripe!)
        const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.032, 0.060), darkTrimMat);
        mirrorArm.position.set(side * 0.86, 0.86, 0.46);
        const mirrorCap = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.082, 0.130), darkTrimMat);
        mirrorCap.position.set(side * 0.93, 0.89, 0.44);
        const mirrorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.178, 0.020, 0.136), sharedRedAccentMat);
        mirrorStripe.position.set(side * 0.93, 0.882, 0.44);
        sprungGroup.add(mirrorArm, mirrorCap, mirrorStripe);

        // Front splitter outer carbon winglet canard + prominent vertical red brake-duct accent fin
        const canard = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.125, 0.30), sharedCarbonMat);
        canard.position.set(side * 0.91, 0.20, 2.08);
        const ductRedFin = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.175, 0.095), sharedRedAccentMat);
        ductRedFin.position.set(side * 0.435, 0.275, 2.345);
        ductRedFin.rotation.z = side * 0.15;
        sprungGroup.add(canard, ductRedFin);

        // Lower cheek intake dark louvered housing flush on the tapered front bumper cheek
        const cheekIntake = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.175, 0.08), grilleMeshMat);
        cheekIntake.position.set(side * 0.655, 0.305, 2.285);
        cheekIntake.rotation.y = side * 0.36;
        sprungGroup.add(cheekIntake);
        // Horizontal carbon aero louver slats inside each cheek intake
        for (const sy of [-0.045, 0.0, 0.045]) {
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.014, 0.095), sharedCarbonMat);
          slat.position.set(side * 0.655, 0.285 + sy, 2.292);
          slat.rotation.y = side * 0.36;
          sprungGroup.add(slat);
        }
      }

      // Signature Carbon-Fiber V-Motion Front Grille + Bumper Bridge + GT-R / NISMO Badge (flush on front nose)
      const upperGrille = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.135, 0.085), grilleMeshMat);
      upperGrille.position.set(0, 0.475, 2.345);
      const bumperBeam = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.095, 0.11), sharedCarbonMat);
      bumperBeam.position.set(0, 0.382, 2.362);
      const lowerGrille = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.175, 0.095), grilleMeshMat);
      lowerGrille.position.set(0, 0.252, 2.342);
      // Matte-chrome V-motion side surround arms + bottom V-bar framing the upper grille
      for (const side of [-1, 1]) {
        const vArm = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.155, 0.065), sharedChromeLugMat);
        vArm.position.set(side * 0.385, 0.475, 2.375);
        vArm.rotation.z = side * -0.26;
        sprungGroup.add(vArm);
      }
      const vBarBot = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.024, 0.065), sharedChromeLugMat);
      vBarBot.position.set(0, 0.412, 2.378);
      sprungGroup.add(vBarBot);
      // Crisp GT-R + Nismo front grille emblem plate cleanly visible in front center
      const badgePlate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.46, 0.115),
        new THREE.MeshStandardMaterial({ map: gtrGrilleBadgeTex, roughness: 0.22, metalness: 0.35 })
      );
      badgePlate.position.set(0, 0.482, 2.392);
      sprungGroup.add(upperGrille, bumperBeam, lowerGrille, badgePlate);

      // Wide Carbon-Fiber Front Splitter + Vivid Red Nismo Lower Lip Trim (protruding cleanly at front chin)
      const pSplitter = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.048, 0.46), sharedCarbonMat);
      pSplitter.position.set(0, 0.152, 2.18);
      const pSplitterRed = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.024, 0.48), sharedRedAccentMat);
      pSplitterRed.position.set(0, 0.134, 2.19);
      sprungGroup.add(pSplitter, pSplitterRed);

      // Sculpted Carbon-Fiber Rear Diffuser with 4 Vertical Aero Strakes + Red Lower Accent + Rear Fascia Recess
      const pDiffuser = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.18, 0.22), sharedCarbonMat);
      pDiffuser.position.set(0, 0.24, -2.23);
      const pDiffRed = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.022, 0.23), sharedRedAccentMat);
      pDiffRed.position.set(0, 0.155, -2.23);
      const pRearRecess = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.22, 0.06), darkTrimMat);
      pRearRecess.position.set(0, 0.67, -2.285);
      sprungGroup.add(pDiffuser, pDiffRed, pRearRecess);
      for (const fx of [-0.28, -0.095, 0.095, 0.28]) {
        const strake = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.14, 0.22), sharedCarbonMat);
        strake.position.set(fx, 0.22, -2.26);
        sprungGroup.add(strake);
      }
    } else {
      // Sculpted Carbon Splitter, Front Intake Grille, Side Skirts, Mirrors & Rear Diffuser
      const splitter = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 1.01, 0.07, 0.56), sharedCarbonMat);
      splitter.position.set(0, 0.14, sp.len * 0.5 - 0.10);
      const frontGrille = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 0.68, 0.16, 0.08), sharedCarbonMat);
      frontGrille.position.set(0, 0.28, sp.len * 0.5 + 0.06);
      const diffuser = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 0.94, 0.24, 0.32), sharedCarbonMat);
      diffuser.position.set(0, 0.24, -sp.len * 0.5 - 0.02);
      const rearPanel = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 0.88, 0.20, 0.06), sharedCarbonMat);
      rearPanel.position.set(0, sp.rearH - 0.11, -sp.len * 0.5 - 0.07);
      const skirtL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.11, sp.len * 0.56), sharedCarbonMat);
      skirtL.position.set(-sp.w * 0.50, 0.17, 0);
      const skirtR = skirtL.clone();
      skirtR.position.x = sp.w * 0.50;
      const mirrorGeo = new THREE.BoxGeometry(0.22, 0.09, 0.16);
      const mirrorL = new THREE.Mesh(mirrorGeo, paintMat);
      mirrorL.position.set(-sp.cabW * 0.62, sp.cabY + 0.14, sp.cabZ + sp.cabL * 0.22);
      const mirrorR = mirrorL.clone();
      mirrorR.position.x = sp.cabW * 0.62;
      sprungGroup.add(splitter, frontGrille, diffuser, rearPanel, skirtL, skirtR, mirrorL, mirrorR);
    }

    // Chrome Quad Exhaust Tips (sprungGroup) + Root-Mounted Volumetric GLSL Afterburner Plumes (always visible on .GLB cars!)
    const exhaustFlames = [];
    let nitroFxGroup = null;
    let flameShaderMat = null;
    let flameFinShaderMat = null;
    let throatGlowMat = null;
    if (vehicleKey !== "traffic-sedan") {
      const exhaustGeo = new THREE.CylinderGeometry(0.058, 0.058, 0.18, 10);
      exhaustGeo.rotateX(Math.PI * 0.5);
      const tips = vehicleKey === "solaris-ev" ? [-0.46, 0.46] : [-0.52, -0.36, 0.36, 0.52];
      for (const ex of tips) {
        const pipe = new THREE.Mesh(exhaustGeo, sharedRimMat);
        pipe.position.set(ex, 0.25, -sp.len * 0.5 - 0.13);
        sprungGroup.add(pipe);
      }
      if (isHero) {
        nitroFxGroup = new THREE.Group();
        nitroFxGroup.name = "HeroNitroAfterburners";
        root.add(nitroFxGroup);

        flameShaderMat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uIntensity: { value: 1.0 },
            uShockwave: { value: 0.0 },
            uMode: { value: 0.0 },
            uIsFin: { value: 0.0 },
            uPlumeLen: { value: 1.95 },
          },
          vertexShader: NITRO_PLUME_VS,
          fragmentShader: NITRO_PLUME_FS,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });

        flameFinShaderMat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uIntensity: { value: 1.0 },
            uShockwave: { value: 0.0 },
            uMode: { value: 0.0 },
            uIsFin: { value: 1.0 },
            uPlumeLen: { value: 1.65 },
          },
          vertexShader: NITRO_PLUME_VS,
          fragmentShader: NITRO_PLUME_FS,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });

        throatGlowMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(0x7df9ff),
          map: pbr.particleSprite,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });

        const plumeGeos = getNitroPlumeGeometries();
        const defaultPorts = getExhaustPortsForCar("", vehicleKey);
        for (let pi = 0; pi < 4; pi++) {
          const fGrp = new THREE.Group();
          const pt = defaultPorts[pi] || [pi < 2 ? -0.44 : 0.44, 0.27, -sp.len * 0.5 - 0.04, 1.0];
          fGrp.position.set(pt[0], pt[1], pt[2]);
          fGrp.userData.baseScale = pt[3] || 1.0;

          const outerPlume = new THREE.Mesh(plumeGeos.outerGeo, flameShaderMat);
          const innerCore = new THREE.Mesh(plumeGeos.coreGeo, flameShaderMat);
          innerCore.scale.set(0.72, 0.72, 0.88);
          const finH = new THREE.Mesh(plumeGeos.finGeoH, flameFinShaderMat);
          const finV = new THREE.Mesh(plumeGeos.finGeoV, flameFinShaderMat);
          const throat = new THREE.Mesh(plumeGeos.throatGeo, throatGlowMat);
          throat.position.set(0, 0, -0.02);

          fGrp.add(outerPlume, innerCore, finH, finV, throat);
          fGrp.visible = false;
          nitroFxGroup.add(fGrp);
          exhaustFlames.push(fGrp);
        }
      }
    }

    // Dark Interior Cabin Tub + Twin Racing Bucket Seats & Steering Wheel (visible through tinted windshield!)
    const interior = new THREE.Mesh(new THREE.BoxGeometry(sp.cabW * 0.78, sp.cabH * 0.46, sp.cabL * 0.66), sharedInteriorMat);
    interior.position.set(0, sp.cabY + sp.cabH * 0.20, sp.cabZ);
    sprungGroup.add(interior);
    if (isHero) {
      for (const sx of [-0.30, 0.30]) {
        const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.40, 0.10), sharedInteriorMat);
        seatBack.position.set(sx, sp.cabY + 0.24, sp.cabZ - 0.16);
        seatBack.rotation.x = -0.22;
        const seatBolster = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.045, 0.11), sharedRedAccentMat);
        seatBolster.position.set(sx, sp.cabY + 0.36, sp.cabZ - 0.19);
        sprungGroup.add(seatBack, seatBolster);
      }
      const dashCowl = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.16, 0.38), sharedInteriorMat);
      dashCowl.position.set(0, sp.cabY + 0.12, sp.cabZ + 0.56);
      const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.018, 8, 18), sharedInteriorMat);
      steerWheel.position.set(0.30, sp.cabY + 0.18, sp.cabZ + 0.36);
      steerWheel.rotation.x = -0.32;
      sprungGroup.add(dashCowl, steerWheel);
    }

    // Phase 2 — Tinted Automotive Glass Canopy
    const canopy = new THREE.Mesh(geos.canopy, sharedGlassMat);
    canopy.position.set(0, sp.cabY, sp.cabZ);
    canopy.castShadow = true;
    sprungGroup.add(canopy);

    // Aggressive Carbon-Fiber GT Rear Wing with Sculpted Endplates
    if (sp.wing || sp.isPorsche911) {
      const wY = sp.wing ? sp.wingY : 1.12;
      const wZ = sp.wing ? sp.wingZ : -2.06;
      const wSpan = sp.isPorsche911 ? 1.84 : sp.w * 1.02;
      const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(wSpan, 0.048, 0.34), sharedCarbonMat);
      wingBlade.position.set(0, wY, wZ);
      wingBlade.rotation.x = 0.09;
      wingBlade.castShadow = true;
      const strutH = Math.max(0.22, wY - (sp.isPorsche911 ? 0.87 : sp.rearH) + 0.05);
      const strutGeo = new THREE.BoxGeometry(0.048, strutH, 0.22);
      const strutL = new THREE.Mesh(strutGeo, sharedCarbonMat);
      strutL.position.set(-0.54, wY - strutH * 0.5, wZ + 0.03);
      const strutR = strutL.clone();
      strutR.position.x = 0.54;
      const endGeo = new THREE.BoxGeometry(0.042, 0.22, 0.42);
      const endL = new THREE.Mesh(endGeo, sharedCarbonMat);
      endL.position.set(-wSpan * 0.5, wY - 0.01, wZ);
      const endR = endL.clone();
      endR.position.x = wSpan * 0.5;
      sprungGroup.add(wingBlade, strutL, strutR, endL, endR);
    }

    // Session 12 — Hero Paint Studio 3D Racing Stripes & Custom Rear License Plate
    let stripeMat = null;
    let stripes = null;
    let plateCanvas = null;
    let plateCtx = null;
    let plateTex = null;
    let lastPlateText = "";
    const carRimMat = isHero
      ? new THREE.MeshStandardMaterial({
          color: 0x161a22,
          normalMap: pbr.brushedMetalNormal,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughnessMap: pbr.brushedMetalRoughness,
          metalness: 0.62,
          roughness: 0.32,
          envMapIntensity: 1.55,
        })
      : sharedRimMat;

    if (isHero) {
      stripeMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#f8fafc"),
        metalness: 0.35,
        roughness: 0.24,
        clearcoat: 0.9,
        clearcoatRoughness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });

      const hoodY = (sp.noseH + sp.lowH) * 0.5 + 0.13;
      const hoodLen = sp.len * 0.34;
      const hoodZ = sp.len * 0.26;
      const hoodTilt = Math.atan2(sp.lowH - sp.noseH, sp.len * 0.34);
      const deckY = sp.rearH + 0.06;
      const deckZ = -sp.len * 0.33;

      const twinGroup = new THREE.Group();
      for (const sx of [-0.22, 0.22]) {
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, hoodLen), stripeMat);
        hBar.position.set(sx, hoodY, hoodZ);
        hBar.rotation.x = hoodTilt;
        const rBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, sp.cabL * 0.52), stripeMat);
        rBar.position.set(sx, sp.cabY + sp.cabH + 0.032, sp.cabZ - 0.05);
        const dBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, sp.len * 0.24), stripeMat);
        dBar.position.set(sx, deckY, deckZ);
        twinGroup.add(hBar, rBar, dBar);
      }
      twinGroup.visible = false;

      const centerGroup = new THREE.Group();
      const chBar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.025, hoodLen), stripeMat);
      chBar.position.set(0, hoodY, hoodZ);
      chBar.rotation.x = hoodTilt;
      const crBar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.025, sp.cabL * 0.52), stripeMat);
      crBar.position.set(0, sp.cabY + sp.cabH + 0.032, sp.cabZ - 0.05);
      const cdBar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.025, sp.len * 0.24), stripeMat);
      cdBar.position.set(0, deckY, deckZ);
      centerGroup.add(chBar, crBar, cdBar);
      centerGroup.visible = false;

      const sideGroup = new THREE.Group();
      for (const side of [-1, 1]) {
        const sBar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.12, sp.len * 0.62), stripeMat);
        sBar.position.set(side * (sp.w * 0.505), 0.35, 0.02);
        sideGroup.add(sBar);
      }
      sideGroup.visible = false;

      sprungGroup.add(twinGroup, centerGroup, sideGroup);
      stripes = { twin: twinGroup, center: centerGroup, side: sideGroup };

      // Procedural Custom Rear License Plate
      plateCanvas = document.createElement("canvas");
      plateCanvas.width = 256;
      plateCanvas.height = 64;
      plateCtx = plateCanvas.getContext("2d");
      plateTex = new THREE.CanvasTexture(plateCanvas);
      plateTex.colorSpace = THREE.SRGBColorSpace;
      const plateMat = new THREE.MeshStandardMaterial({
        map: plateTex,
        roughness: 0.32,
        metalness: 0.15,
        emissive: new THREE.Color(0x222630),
        emissiveIntensity: 0.35,
      });
      const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.135, 0.024), plateMat);
      plateMesh.position.set(0, 0.44, -sp.len * 0.5 + 0.01);
      sprungGroup.add(plateMesh);
    }

    // Phase 2 — 4x Hollow Profiled Tires + Concave 6-Spoke TE37 Alloy Rims + Cross-Drilled Brake Rotors + Red Brembo Calipers
    const brakeDiscMat = new THREE.MeshStandardMaterial({
      color: 0xeaf0f8,
      map: brakeRotorTex,
      normalMap: pbr.brushedMetalNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: pbr.brushedMetalRoughness,
      metalness: 0.72,
      roughness: 0.28,
      emissive: new THREE.Color(0x283240),
      emissiveIntensity: 0.35,
      envMapIntensity: 1.8,
      toneMapped: false,
    });

    const wheelCoords = (carModels.vehicles && carModels.vehicles[vehicleKey] && carModels.vehicles[vehicleKey].parts && carModels.vehicles[vehicleKey].parts.wheels) || [
      [-0.95, 0.355, 1.38], [0.95, 0.355, 1.38], [-0.97, 0.365, -1.32], [0.97, 0.365, -1.32],
    ];
    const wheels = [];
    const wheelPivots = [];
    const wheelBaseY = [];
    const frontPivots = [];

    for (let i = 0; i < wheelCoords.length; i++) {
      const [wx, wy, wz] = wheelCoords[i];
      const baseY = Math.max(0.355, wy);
      const sideSign = wx >= 0 ? 1 : -1;
      const pivot = new THREE.Group();
      pivot.position.set(wx, baseY, wz);

      const spinGroup = new THREE.Group();
      // Hollow sculpted performance tire
      const tire = new THREE.Mesh(wheelTireGeo, sharedTireMat);
      tire.castShadow = true;
      // Open metallic rim barrel + outer lip ring + recessed concave hub
      const barrel = new THREE.Mesh(wheelBarrelGeo, carRimMat);
      const outerLip = new THREE.Mesh(wheelLipGeo, carRimMat);
      outerLip.position.x = sideSign * 0.128;
      const hub = new THREE.Mesh(wheelHubGeo, carRimMat);
      hub.position.x = sideSign * 0.048;
      spinGroup.add(tire, barrel, outerLip, hub);

      // 6 Concave TE37 Racing Spokes angling inward from outer lip to recessed hub
      for (let s = 0; s < 6; s++) {
        const ang = (s * Math.PI) / 3;
        const spHolder = new THREE.Group();
        spHolder.rotation.x = ang;
        const spoke = new THREE.Mesh(wheelSpokeGeo, carRimMat);
        spoke.position.set(sideSign * 0.092, 0.145, 0);
        // Concave inward dish angle toward the center hub
        spoke.rotation.z = sideSign * -0.25;
        spHolder.add(spoke);
        // Signature tiny red Nismo spoke stripe on one spoke
        if (s === 0 && isHero) {
          const decal = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.062, 0.022), sharedRedAccentMat);
          decal.position.set(sideSign * 0.099, 0.152, 0);
          decal.rotation.z = sideSign * -0.25;
          spHolder.add(decal);
        }
        spinGroup.add(spHolder);
      }

      // 5 Chrome Lug Nuts around the center hub
      for (let l = 0; l < 5; l++) {
        const la = (l / 5) * Math.PI * 2;
        const lug = new THREE.Mesh(wheelLugGeo, sharedChromeLugMat);
        lug.position.set(sideSign * 0.090, Math.cos(la) * 0.044, Math.sin(la) * 0.044);
        spinGroup.add(lug);
      }

      // Cross-Drilled Metallic Brake Rotor clearly gleaming behind the 6 matte-black spokes
      const disc = new THREE.Mesh(wheelDiscGeo, brakeDiscMat);
      disc.position.x = sideSign * 0.034;
      spinGroup.add(disc);
      pivot.add(spinGroup);

      // Fixed Glossy Red Brembo Multi-Piston Caliper (visible right behind the front/upper-front spokes!)
      const cal = new THREE.Mesh(caliperGeo, sharedCaliperMat);
      cal.position.set(sideSign * 0.056, 0.025, wz > 0 ? 0.136 : -0.136);
      cal.rotation.x = wz > 0 ? -0.18 : 0.18;
      pivot.add(cal);

      root.add(pivot);
      wheels.push(spinGroup);
      wheelPivots.push(pivot);
      wheelBaseY.push(baseY);
      if (wz > 0) frontPivots.push(pivot);
    }

    // Phase 2 — ACES-Safe Emissive Headlights (1.4–1.8, toneMapped: true), Dynamic Brake Taillights & Controlled SpotLights
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xf4fbff,
      emissive: 0xe6f4ff,
      emissiveIntensity: 1.6,
      roughness: 0.12,
      toneMapped: true,
    });
    headMat.userData.baseEmissiveIntensity = 1.6;
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0xff2233,
      emissive: 0xff1624,
      emissiveIntensity: 1.45,
      roughness: 0.2,
      toneMapped: true,
    });
    tailMat.userData.baseEmissiveIntensity = 1.45;
    let ringMat = null;

    if (sp.isPorsche911) {
      // Signature Nissan GT-R (R35) Swept-Back Crystal Projector Headlights + 5-Dot Lower LED DRLs + Quad Ring Taillights!
      const housingMat = new THREE.MeshStandardMaterial({
        color: 0x263244,
        metalness: 0.88,
        roughness: 0.18,
        envMapIntensity: 1.9,
      });
      const reflectorMat = new THREE.MeshStandardMaterial({
        color: 0xd4e2f2,
        metalness: 0.94,
        roughness: 0.12,
        emissive: 0x446080,
        emissiveIntensity: 0.35,
        toneMapped: true,
      });
      ringMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xeaf6ff,
        emissiveIntensity: 1.55,
        roughness: 0.10,
        toneMapped: true,
      });
      ringMat.userData.baseEmissiveIntensity = 1.55;

      const projGeo = new THREE.SphereGeometry(0.048, 12, 10);
      const drlDotGeo = new THREE.SphereGeometry(0.017, 8, 8);
      for (const side of [-1, 1]) {
        // Sleek low-profile swept-back GT-R crystal headlight cluster nestled flush into the front fender slope
        const pod = new THREE.Group();
        pod.position.set(side * 0.675, 0.635, 1.98);
        pod.rotation.set(0.31, side * 0.26, side * -0.18);

        const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.042, 0.50), housingMat);
        const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.032, 0.44), reflectorMat);
        reflector.position.y = 0.014;
        // Dual jewel projector LED lenses inside the silver crystal reflector
        const projA = new THREE.Mesh(projGeo, headMat);
        projA.scale.set(1.0, 0.62, 1.0);
        projA.position.set(side * -0.015, 0.022, 0.11);
        const projB = new THREE.Mesh(projGeo, headMat);
        projB.scale.set(0.84, 0.58, 0.84);
        projB.position.set(side * 0.035, 0.024, -0.04);
        // Swept lightning-bolt crisp white LED DRL signature ribbon along outer/inner headlight rim
        const drlRibbon = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.022, 0.46), ringMat);
        drlRibbon.position.set(side * -0.088, 0.028, 0.0);
        const drlTip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.022, 0.028), ringMat);
        drlTip.position.set(side * -0.02, 0.026, 0.22);
        pod.add(bezel, reflector, projA, projB, drlRibbon, drlTip);
        sprungGroup.add(pod);

        // Signature 5-Dot Horizontal White LED DRL Strip cleanly visible on the front face of the lower cheek intake!
        const drlBar = new THREE.Group();
        drlBar.position.set(side * 0.665, 0.352, 2.318);
        drlBar.rotation.y = side * 0.36;
        for (let di = 0; di < 5; di++) {
          const dot = new THREE.Mesh(drlDotGeo, ringMat);
          dot.position.set(-0.112 + di * 0.056, 0, 0.022);
          drlBar.add(dot);
        }
        sprungGroup.add(drlBar);
      }

      // Iconic Nissan GT-R Quad Concentric Crimson LED Ring Taillights (2 per side!)
      const outerRingGeo = new THREE.TorusGeometry(0.095, 0.022, 10, 22);
      const innerRingGeo = new THREE.TorusGeometry(0.076, 0.020, 10, 20);
      for (const side of [-1, 1]) {
        const tOut = new THREE.Mesh(outerRingGeo, tailMat);
        tOut.position.set(side * 0.69, 0.69, -2.31);
        const tIn = new THREE.Mesh(innerRingGeo, tailMat);
        tIn.position.set(side * 0.44, 0.69, -2.31);
        sprungGroup.add(tOut, tIn);
      }
      const pThirdBrake = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.028, 0.04), tailMat);
      pThirdBrake.position.set(0, 1.18, -1.04);
      sprungGroup.add(pThirdBrake);
    } else {
      const hlGeo = new THREE.BoxGeometry(0.46, 0.10, 0.10);
      const hlL = new THREE.Mesh(hlGeo, headMat);
      hlL.position.set(-sp.w * 0.34, sp.noseH - 0.02, sp.len * 0.5 + 0.04);
      const hlR = hlL.clone();
      hlR.position.x = sp.w * 0.34;
      sprungGroup.add(hlL, hlR);

      const tlBar = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 0.86, 0.085, 0.08), tailMat);
      tlBar.position.set(0, sp.rearH - 0.08, -sp.len * 0.5 - 0.09);
      const tlPodGeo = new THREE.BoxGeometry(0.32, 0.13, 0.09);
      const tlL = new THREE.Mesh(tlPodGeo, tailMat);
      tlL.position.set(-sp.w * 0.34, sp.rearH - 0.08, -sp.len * 0.5 - 0.095);
      const tlR = tlL.clone();
      tlR.position.x = sp.w * 0.34;
      sprungGroup.add(tlBar, tlL, tlR);
    }

    const headSpots = [];
    if (isHero) {
      for (const side of [-1, 1]) {
        // Controlled ground-projected headlight pool (intensity <= 1.5, distance <= 18, decay = 2)
        const spot = new THREE.SpotLight(
          0xeef6ff,
          HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity,
          HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxDistance,
          0.36,
          0.72,
          HIGH_TIER_LIGHTING_CONFIG.headlightSpotDecay
        );
        spot.castShadow = false;
        spot.position.set(side * 0.68, 0.54, sp.len * 0.5 + 0.18);
        const target = new THREE.Object3D();
        target.position.set(side * 0.95, 0.0, sp.len * 0.5 + 13.5);
        root.add(spot, target);
        spot.target = target;
        headSpots.push(spot);
      }
    }

    // Ground Contact Shadow Quad
    const contactQuad = new THREE.Mesh(contactShadowGeo, sharedContactMat);
    contactQuad.position.set(0, 0.028, 0);
    root.add(contactQuad);

    // Road-Surface Reflection Sheen & Intense Razor-Magenta/Cyan Street Neon Underglow
    let reflectMat = null;
    let underglowMat = null;
    let underglowQuad = null;
    if (isHero) {
      reflectMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(liveryHex || "#ff0055"),
        map: pbr.particleSprite,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const reflQuad = new THREE.Mesh(reflectionQuadGeo, reflectMat);
      reflQuad.position.set(0, 0.034, -0.1);
      root.add(reflQuad);

      // Soft Neon Underglow Diffuse Aura + Glowing Ground Ring Beneath Chassis (Showroom & Race)
      underglowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#00f0ff"),
        map: pbr.particleSprite,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        toneMapped: false,
      });
      underglowQuad = new THREE.Mesh(reflectionQuadGeo, underglowMat);
      underglowQuad.scale.set(1.48, 1.0, 1.28);
      underglowQuad.position.set(0, 0.042, 0.0);
      underglowQuad.visible = false;
      root.add(underglowQuad);

      const underglowRingMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#00f0ff"),
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        toneMapped: false,
      });
      const underglowRingGeo = new THREE.RingGeometry(1.05, 1.48, 48);
      underglowRingGeo.rotateX(-Math.PI * 0.5);
      const underglowRing = new THREE.Mesh(underglowRingGeo, underglowRingMat);
      underglowRing.scale.set(1.02, 1.0, 1.72);
      underglowRing.position.set(0, 0.038, 0.0);
      underglowRing.visible = false;
      root.add(underglowRing);
      underglowQuad.userData.ringMesh = underglowRing;
      underglowQuad.userData.ringMat = underglowRingMat;
    } else if (vehicleKey !== "traffic-sedan") {
      // Subtle electric cyan underglow on rival / multiplayer supercars
      const rivalGlowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#00f0ff"),
        map: pbr.particleSprite,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        toneMapped: false,
      });
      const rQuad = new THREE.Mesh(reflectionQuadGeo, rivalGlowMat);
      rQuad.scale.set(1.30, 1.0, 1.14);
      rQuad.position.set(0, 0.040, 0.0);
      root.add(rQuad);
    }

    return {
      root,
      sprungGroup,
      wheels,
      wheelPivots,
      wheelBaseY,
      frontPivots,
      brakeDiscMat,
      headMat,
      ringMat,
      tailMat,
      headSpots,
      nitroFxGroup,
      exhaustFlames,
      flameShaderMat,
      flameFinShaderMat,
      throatGlowMat,
      activeExhaustPorts: getExhaustPortsForCar("", vehicleKey),
      activeExhaustCount: Math.min(4, getExhaustPortsForCar("", vehicleKey).length),
      reflectMat,
      underglowMat,
      underglowQuad,
      underglowRing: underglowQuad ? underglowQuad.userData.ringMesh : null,
      underglowRingMat: underglowQuad ? underglowQuad.userData.ringMat : null,
      paintMat,
      rimMat: carRimMat,
      stripeMat,
      stripes,
      plateCtx,
      plateTex,
      lastPlateText,
      lastFinish: "metallic",
      lastRimFinish: "black",
      livery: liveryHex,
      vehicleKey,
    };
  }

  // Reusable Vehicle Pools (Hero, Ghost, Rivals, Traffic, Remotes)
  let heroCar = null;
  let ghostCar = null;
  const rivalPool = new Map();
  const trafficPool = new Map();
  const remotePool = new Map();
  THREE.Cache.enabled = true;
  const gltfLoader = new GLTFLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath("./assets/js/draco/");
  if (typeof dracoLoader.preload === "function") dracoLoader.preload();
  gltfLoader.setDRACOLoader(dracoLoader);

  const rosterGlbCache = new Map();
  const rosterRiggedCache = new Map();
  const rosterGlbPending = new Map();
  let rosterPreloadStarted = false;

  const customGlbState = {
    template: null,
    fileName: "",
    sourceType: "none", // "none" | "roster" | "custom"
    activeGlbPath: "",
    loadingGlbPath: "",
    meshCount: 0,
    wheelCount: 0,
    activeGroup: null,
    boundWheels: [],
    frontSteerPivots: [],
    paintMats: [],
    caliperMats: [],
    rimMats: [],
    stockSpoilers: [],
    aeroWingGroup: null,
    aeroSplitterGroup: null,
    aeroTrimMats: [],
    brakeRotorMeshes: [],
    brakeRotorMat: null,
    exhaustPorts: null,
    lastLivery: "",
    lastFinish: "",
    lastCaliperColor: "",
    lastRimFinish: "",
    lastAeroSignature: "",
  };

  function isSteeringOrInteriorNode(node) {
    let cur = node;
    while (cur) {
      const nm = cur.name || "";
      if (/steering|interior|dashboard|cockpit|pedal|wiper|seat/i.test(nm)) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  function isWheelHouseOrBodyNode(node) {
    let cur = node;
    while (cur) {
      const nm = cur.name || "";
      if (/wheelhouse|wheel_house|wheelwell|wheel_well|wheelarch|wheel_arch|fender|bumper|sideskirt|door|hood|trunk|roof|chassis|subframe|spoiler|wing|flank/i.test(nm)) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  function hasWheelTokenInAncestry(node) {
    if (isSteeringOrInteriorNode(node) || isWheelHouseOrBodyNode(node)) return false;
    let cur = node;
    while (cur) {
      const nm = cur.name || "";
      if (/wheel|tire|tyre|(?<![a-z])rim|rim_|_rim|\bwhl|brakedisc|tiresgum|cylinder\.00[01]/i.test(nm)) {
        return true;
      }
      cur = cur.parent;
    }
    if (node && node.isMesh) {
      const m = Array.isArray(node.material) ? node.material[0] : node.material;
      const matName = (m && m.name) || "";
      if (/^(tiresgum|tyre_rubber|tires|wheel_disc|endurance_discdark|r35_wheel_05a|universal_wheel|rimschrome|breakdiscs|scene_-_root\.002)$/i.test(matName)) {
        return true;
      }
    }
    return false;
  }

  function isBrakeCaliperMesh(node, matName) {
    if (isSteeringOrInteriorNode(node) || isWheelHouseOrBodyNode(node)) return false;
    const nodeName = (node && node.name) || "";
    const mName = String(matName || "");
    if (/caliper|breaksredpaint|brembo/i.test(nodeName) || /caliper|breaksredpaint|brembo/i.test(mName)) {
      return true;
    }
    let cur = node;
    while (cur) {
      const nm = cur.name || "";
      if (/caliper|brembo|brake_pad/i.test(nm)) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  function isBodyPaintMaterial(matName, meshName) {
    const m = String(matName || "");
    const n = String(meshName || "");
    if (/glass|window|windshield|tire|tyre|rubber|brake|caliper|disc|rotor|light|lamp|emissive|interior|leather|seat|grill|chrome|mirror|exhaust|carbon|trim|plastic|underbody|chassis|shadow|plate|badge|logo|blackpaint|frameblack/i.test(m)) {
      return false;
    }
    if (/carpaint|paint|body_color|bodycolor|wedge_paint|carbody|coat|livery|exterior_paint|r35_paint|sennapaint|whitecar|ferrari_yellow|_0098_dodgerblue|streamliner_liquidgraphite/i.test(m)) {
      return true;
    }
    if (/^(body|carbody|shell|chassis_paint|exterior)$/i.test(n) && !/trim|plastic|glass|window|grill|under/i.test(m)) {
      return true;
    }
    return false;
  }

  function isRimMaterial(matName, meshName, node) {
    const m = String(matName || "");
    const n = String(meshName || "");
    if (/tire|tyre|rubber|brake|caliper|scene_-_root\.002|tiresgum|badge|glass|light/i.test(m)) return false;
    if (/(?<![a-z])rim|alloy|spoke|wheel_metal|wheel_ring|wheel_cover|wheel_lip|r35_wheel|universal_wheel|wheel_disc|endurance_discdark|3dwheel/i.test(m)) {
      return true;
    }
    if (/(?<![a-z])rim|spoke/i.test(n)) return true;
    // Detect rim spoke/alloy meshes inside wheel groups across all bundled supercars (McLaren, Corvette, Porsche)
    if (node && hasWheelTokenInAncestry(node) && /raceparts|metal_brushed|metal|silver|chrome|alloy/i.test(m)) {
      return true;
    }
    return false;
  }

  function ensureMeshGeometryHasUv(geometry) {
    if (!geometry || !geometry.attributes || !geometry.attributes.position) return;
    if (geometry.attributes.uv) return;
    const pos = geometry.attributes.position;
    const count = pos.count;
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      uvs[i * 2] = (x + z) * 0.5;
      uvs[i * 2 + 1] = (y + z) * 0.5;
    }
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  }

  function syncHeroProceduralVisibility(car, hideProcedural) {
    if (!car) return;
    if (car.sprungGroup) car.sprungGroup.visible = !hideProcedural;
    if (car.wheelPivots) {
      for (let i = 0; i < car.wheelPivots.length; i++) {
        car.wheelPivots[i].visible = !hideProcedural;
      }
    }
  }

  // Compute the baked steering yaw angle of a wheel assembly in cloneRoot space via 2D XZ vertex covariance.
  // Fixes models exported with pre-turned front wheels (e.g., Nissan GT-R R35 baked at -30 deg) so wheels
  // point straight ahead and spin around their true X-axle with zero wobble/clipping while driving.
  function computeWheelQuadrantBakedYaw(meshes, pivotCenter, rootInv) {
    if (!meshes || meshes.length === 0) return 0;
    const localMat = new THREE.Matrix4();
    const tmpV = new THREE.Vector3();
    let sumX = 0;
    let sumZ = 0;
    const ptsX = [];
    const ptsZ = [];

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      const posAttr = mesh && mesh.geometry && mesh.geometry.attributes && mesh.geometry.attributes.position;
      if (!posAttr || posAttr.count === 0) continue;
      localMat.multiplyMatrices(rootInv, mesh.matrixWorld);
      const step = Math.max(1, Math.floor(posAttr.count / 240));
      for (let k = 0; k < posAttr.count; k += step) {
        tmpV.fromBufferAttribute(posAttr, k).applyMatrix4(localMat);
        const dx = tmpV.x - pivotCenter.x;
        const dz = tmpV.z - pivotCenter.z;
        ptsX.push(dx);
        ptsZ.push(dz);
        sumX += dx;
        sumZ += dz;
      }
    }
    const n = ptsX.length;
    if (n < 16) return 0;
    const mx = sumX / n;
    const mz = sumZ / n;
    let cxx = 0;
    let czz = 0;
    let cxz = 0;
    for (let i = 0; i < n; i++) {
      const dx = ptsX[i] - mx;
      const dz = ptsZ[i] - mz;
      cxx += dx * dx;
      czz += dz * dz;
      cxz += dx * dz;
    }
    cxx /= n;
    czz /= n;
    cxz /= n;

    // Eigen-decomposition of 2x2 symmetric covariance matrix [[cxx, cxz], [cxz, czz]]
    // The minor eigenvector (smallest variance) points along the wheel's true horizontal axle.
    const ang = 0.5 * Math.atan2(2 * cxz, cxx - czz);
    const c1 = Math.cos(ang);
    const s1 = Math.sin(ang);
    const v1 = cxx * c1 * c1 + 2 * cxz * c1 * s1 + czz * s1 * s1;
    const c2 = -s1;
    const s2 = c1;
    const v2 = cxx * c2 * c2 + 2 * cxz * c2 * s2 + czz * s2 * s2;

    const minVar = Math.min(v1, v2);
    const maxVar = Math.max(v1, v2);
    // Require clear wheel anisotropy (width noticeably thinner than rolling diameter)
    if (maxVar < 1e-5 || minVar / maxVar > 0.72) return 0;

    let ax = v1 <= v2 ? c1 : c2;
    let az = v1 <= v2 ? s1 : s2;
    if (ax < 0) {
      ax = -ax;
      az = -az;
    }
    // Under Three.js makeRotationY(alpha):
    //   x' =  ax * cos(alpha) + az * sin(alpha)
    //   z' = -ax * sin(alpha) + az * cos(alpha)
    // Setting z' = 0 aligns the wheel's axle vector (ax, 0, az) directly onto (+1, 0, 0):
    //   alpha = atan2(az, ax)
    const alignYaw = Math.atan2(az, ax);
    if (Math.abs(alignYaw) < 0.06 || Math.abs(alignYaw) > 0.95) return 0;
    return alignYaw;
  }

  function buildShadowProxyCarGeometry(carW, carH, carL) {
    // 24-triangle supercar silhouette proxy (lower chassis + upper cabin) for ultra-fast shadow pass
    const lowerW = carW * 0.90;
    const lowerH = carH * 0.48;
    const lowerL = carL * 0.94;
    const lowerY = 0.16 + lowerH * 0.5;
    const cabinW = carW * 0.72;
    const cabinH = carH * 0.36;
    const cabinL = carL * 0.46;
    const cabinY = 0.16 + lowerH + cabinH * 0.44;
    const cabinZ = -carL * 0.05;

    const b1 = new THREE.BoxGeometry(lowerW, lowerH, lowerL);
    b1.translate(0, lowerY, 0);
    const b2 = new THREE.BoxGeometry(cabinW, cabinH, cabinL);
    b2.translate(0, cabinY, cabinZ);

    const p1 = b1.attributes.position.array;
    const p2 = b2.attributes.position.array;
    const i1 = b1.index.array;
    const i2 = b2.index.array;
    const vCount1 = p1.length / 3;
    const mergedPos = new Float32Array(p1.length + p2.length);
    mergedPos.set(p1, 0);
    mergedPos.set(p2, p1.length);
    const mergedIdx = new Uint16Array(i1.length + i2.length);
    mergedIdx.set(i1, 0);
    for (let k = 0; k < i2.length; k++) mergedIdx[i1.length + k] = i2[k] + vCount1;

    b1.dispose();
    b2.dispose();
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.BufferAttribute(mergedPos, 3));
    out.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
    out.computeVertexNormals();
    out.computeBoundingSphere();
    return out;
  }

  function mergeStaticGlbMeshesByMaterial(cloneRoot, dynamicSkipSet, rootInv) {
    cloneRoot.updateMatrixWorld(true);
    const byMaterial = new Map();
    cloneRoot.traverse((node) => {
      if (!node.isMesh || node.isSkinnedMesh || node.morphTargetInfluences) return;
      if (dynamicSkipSet && dynamicSkipSet.has(node)) return;
      if (!node.geometry || !node.geometry.attributes || !node.geometry.attributes.position) return;
      if (!node.material || Array.isArray(node.material)) return;
      if (node.material.transparent) return;
      // Skip meshes with non-standard vertex colors or skin attributes so visuals stay 100% faithful
      if (node.geometry.attributes.color) return;
      // Check if any ancestor is in dynamicSkipSet (e.g. ApexWheelSteer_*, aeroWingGroup)
      let anc = node.parent;
      while (anc && anc !== cloneRoot) {
        if (dynamicSkipSet && dynamicSkipSet.has(anc)) return;
        anc = anc.parent;
      }
      let list = byMaterial.get(node.material);
      if (!list) {
        list = [];
        byMaterial.set(node.material, list);
      }
      list.push(node);
    });

    const relMat = new THREE.Matrix4();
    const normMat = new THREE.Matrix3();
    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();

    for (const [mat, meshes] of byMaterial.entries()) {
      if (meshes.length < 2) continue;

      let totalVerts = 0;
      let totalIndices = 0;
      let anyHasUv = false;
      let anyReceivesShadow = false;

      for (let i = 0; i < meshes.length; i++) {
        const g = meshes[i].geometry;
        const pAttr = g.attributes.position;
        if (!pAttr || pAttr.count === 0) continue;
        totalVerts += pAttr.count;
        totalIndices += g.index ? g.index.count : pAttr.count;
        if (g.attributes.uv) anyHasUv = true;
        if (meshes[i].receiveShadow) anyReceivesShadow = true;
      }
      if (totalVerts === 0 || totalIndices === 0) continue;

      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = anyHasUv ? new Float32Array(totalVerts * 2) : null;
      const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

      let vOffset = 0;
      let iOffset = 0;

      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const g = mesh.geometry;
        const pAttr = g.attributes.position;
        if (!pAttr || pAttr.count === 0) continue;
        if (!g.attributes.normal) g.computeVertexNormals();
        const nAttr = g.attributes.normal;
        const uvAttr = g.attributes.uv;

        relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
        normMat.getNormalMatrix(relMat);
        const flipWinding = relMat.determinant() < 0;

        for (let k = 0; k < pAttr.count; k++) {
          vPos.fromBufferAttribute(pAttr, k).applyMatrix4(relMat);
          const pIdx = (vOffset + k) * 3;
          positions[pIdx] = vPos.x;
          positions[pIdx + 1] = vPos.y;
          positions[pIdx + 2] = vPos.z;

          if (nAttr) {
            vNorm.fromBufferAttribute(nAttr, k).applyMatrix3(normMat).normalize();
            normals[pIdx] = vNorm.x;
            normals[pIdx + 1] = vNorm.y;
            normals[pIdx + 2] = vNorm.z;
          } else {
            normals[pIdx] = 0;
            normals[pIdx + 1] = 1;
            normals[pIdx + 2] = 0;
          }

          if (uvs) {
            const uIdx = (vOffset + k) * 2;
            if (uvAttr) {
              uvs[uIdx] = uvAttr.getX(k);
              uvs[uIdx + 1] = uvAttr.getY(k);
            } else {
              uvs[uIdx] = 0;
              uvs[uIdx + 1] = 0;
            }
          }
        }

        if (g.index) {
          const idxArr = g.index.array;
          const cnt = idxArr.length;
          if (flipWinding) {
            for (let k = 0; k + 2 < cnt; k += 3) {
              indices[iOffset + k] = idxArr[k] + vOffset;
              indices[iOffset + k + 1] = idxArr[k + 2] + vOffset;
              indices[iOffset + k + 2] = idxArr[k + 1] + vOffset;
            }
          } else {
            for (let k = 0; k < cnt; k++) {
              indices[iOffset + k] = idxArr[k] + vOffset;
            }
          }
          iOffset += cnt;
        } else {
          const cnt = pAttr.count;
          if (flipWinding) {
            for (let k = 0; k + 2 < cnt; k += 3) {
              indices[iOffset + k] = vOffset + k;
              indices[iOffset + k + 1] = vOffset + k + 2;
              indices[iOffset + k + 2] = vOffset + k + 1;
            }
          } else {
            for (let k = 0; k < cnt; k++) {
              indices[iOffset + k] = vOffset + k;
            }
          }
          iOffset += cnt;
        }

        vOffset += pAttr.count;
      }

      const mergedGeo = new THREE.BufferGeometry();
      mergedGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      mergedGeo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      if (uvs) mergedGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      mergedGeo.setIndex(new THREE.BufferAttribute(indices, 1));
      mergedGeo.computeBoundingSphere();

      const mergedMesh = new THREE.Mesh(mergedGeo, mat);
      mergedMesh.name = `ApexMergedStatic_${mat.name || "mat"}`;
      mergedMesh.castShadow = false;
      mergedMesh.receiveShadow = anyReceivesShadow;
      mergedMesh.matrixAutoUpdate = false;
      mergedMesh.updateMatrix();
      mergedMesh.userData.disposeGeo = true;

      for (let i = 0; i < meshes.length; i++) {
        if (meshes[i].parent) meshes[i].parent.remove(meshes[i]);
      }
      cloneRoot.add(mergedMesh);
    }
  }

  function rigAndUpgradeClonedGlbInstance(cloneRoot, initialLiveryHex, initialCaliperHex) {
    cloneRoot.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(cloneRoot.matrixWorld).invert();
    const overallBox = new THREE.Box3().setFromObject(cloneRoot);
    overallBox.applyMatrix4(rootInv);
    const overallSize = new THREE.Vector3();
    overallBox.getSize(overallSize);

    const paintMats = [];
    const caliperMats = [];
    const rimMats = [];
    const rimMatCloneMap = new Map();
    let sharedBodyPaintMat = null;
    let sharedCaliperMat = null;
    const stockSpoilers = [];
    const stockSpoilerSet = new Set();

    const wheelMeshes = [];
    const caliperMeshes = [];
    const candidateExtraMeshes = [];
    const meshBoxMap = new Map();
    const wSizeTmp = new THREE.Vector3();

    cloneRoot.traverse((node) => {
      if (!node.isMesh) return;
      ensureMeshGeometryHasUv(node.geometry);
      // High-poly GLB sub-meshes never cast direct shadows (replaced by 24-tri ApexGlbShadowProxy hull!)
      node.castShadow = false;
      node.receiveShadow = true;

      // Track any built-in rear spoiler / wing nodes for live Visual Aero toggle
      let spCur = node;
      while (spCur && spCur !== cloneRoot) {
        if (/spoiler|rear_wing|hypercar_wing/i.test(spCur.name || "")) {
          if (!stockSpoilerSet.has(node)) {
            stockSpoilerSet.add(node);
            stockSpoilers.push(node);
          }
          break;
        }
        spCur = spCur.parent;
      }

      const origMats = Array.isArray(node.material) ? node.material : [node.material];
      const nextMats = origMats.map((mat) => {
        if (!mat) return mat;
        const mName = mat.name || "";
        const nName = node.name || "";

        if (isBrakeCaliperMesh(node, mName)) {
          if (!sharedCaliperMat) {
            sharedCaliperMat = new THREE.MeshStandardMaterial({
              name: "ApexCaliperShared",
              color: new THREE.Color(initialCaliperHex || "#e11d48"),
              metalness: 0.65,
              roughness: 0.22,
              envMapIntensity: 1.4,
            });
            caliperMats.push(sharedCaliperMat);
          }
          return sharedCaliperMat;
        }

        if (isBodyPaintMaterial(mName, nName)) {
          if (!sharedBodyPaintMat) {
            sharedBodyPaintMat = new THREE.MeshPhysicalMaterial({
              name: "ApexBodyPaintPhysical",
              color: new THREE.Color(initialLiveryHex || "#1b3d7a"),
              metalness: 0.65,
              roughness: 0.20,
              clearcoat: 1.0,
              clearcoatRoughness: 0.08,
              envMapIntensity: 1.85,
              normalMap: pbr.paintFlakeNormal || null,
              roughnessMap: pbr.paintFlakeRoughness || null,
              normalScale: new THREE.Vector2(0.06, 0.06),
            });
            paintMats.push(sharedBodyPaintMat);
          }
          return sharedBodyPaintMat;
        }

        if (isRimMaterial(mName, nName, node)) {
          let clonedRim = rimMatCloneMap.get(mat);
          if (!clonedRim) {
            clonedRim = mat.clone();
            rimMatCloneMap.set(mat, clonedRim);
            rimMats.push(clonedRim);
          }
          return clonedRim;
        }

        // Sleek smoked automotive glass so GLB windshields/roofs/windows remain clearly visible from chase camera
        const isGlassNamed = /glass|window|windshield|windscreen|canopy|visor|glazing/i.test(`${mName} ${nName}`);
        const isLightNamed = /light|lamp|head|tail|brake|signal|beacon|glow|emiss|(?:^|[^a-z])(?:led|drl)(?:$|[^a-z])/i.test(`${mName} ${nName}`);
        const isNonGlassOverlay = /badge|logo|symbol|decal|plate|shadow|carpet|leather|trim/i.test(`${mName} ${nName}`);
        const isTransparentGlass = !isNonGlassOverlay && (
          (mat.transparent && typeof mat.opacity === "number" && mat.opacity < 0.65 && !mat.map) ||
          (typeof mat.transmission === "number" && mat.transmission > 0.1)
        );
        if ((isGlassNamed || isTransparentGlass) && !isLightNamed) {
          let clonedGlass = rimMatCloneMap.get(mat);
          if (!clonedGlass) {
            clonedGlass = new THREE.MeshPhysicalMaterial({
              name: mName || "ApexSmokedGlass",
              color: new THREE.Color(0x060b16),
              roughness: 0.06,
              metalness: 0.28,
              clearcoat: 1.0,
              clearcoatRoughness: 0.05,
              transparent: true,
              opacity: 0.88,
              side: THREE.DoubleSide,
              envMapIntensity: 1.65,
              depthWrite: false,
            });
            rimMatCloneMap.set(mat, clonedGlass);
          }
          return clonedGlass;
        }

        // Clamp GLB car headlight/taillight emissives strictly into 1.4-1.8 (toneMapped: true) so they stay crisp
        const hasEmissive = Boolean(
          (mat.emissive && (mat.emissive.r > 0.02 || mat.emissive.g > 0.02 || mat.emissive.b > 0.02)) ||
          mat.emissiveMap
        );
        if (hasEmissive || isLightNamed || mat.toneMapped === false) {
          let clonedLight = rimMatCloneMap.get(mat);
          if (!clonedLight) {
            clonedLight = mat.clone();
            clonedLight.toneMapped = true;
            if (typeof clonedLight.emissiveIntensity === "number" && clonedLight.emissiveIntensity > HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax) {
              clonedLight.emissiveIntensity = 1.65;
            }
            rimMatCloneMap.set(mat, clonedLight);
          }
          return clonedLight;
        }

        return mat;
      });

      node.material = Array.isArray(node.material) ? nextMats : nextMats[0];

      const matName0 = (Array.isArray(node.material) ? node.material[0]?.name : node.material?.name) || "";
      const isCaliper = isBrakeCaliperMesh(node, matName0);
      const isWheel = !isCaliper && hasWheelTokenInAncestry(node);

      const wBox = new THREE.Box3().setFromObject(node);
      wBox.applyMatrix4(rootInv);
      const wCenter = new THREE.Vector3();
      wBox.getCenter(wCenter);
      wBox.getSize(wSizeTmp);
      const maxDim = Math.max(wSizeTmp.x, wSizeTmp.y, wSizeTmp.z);
      // Skip shadow-map sampling on occluded interior meshes and tiny bolts/badges
      if (isSteeringOrInteriorNode(node) || maxDim < 0.25) {
        node.receiveShadow = false;
      }

      if ((isCaliper || isWheel) && Math.abs(wCenter.x) >= 0.25 && wCenter.y <= 0.85 && maxDim <= 1.05) {
        meshBoxMap.set(node, { box: wBox, center: wCenter, maxDim });
        if (isCaliper) {
          caliperMeshes.push(node);
        } else {
          wheelMeshes.push(node);
        }
      } else if (
        !isCaliper &&
        !isWheel &&
        !isSteeringOrInteriorNode(node) &&
        !isWheelHouseOrBodyNode(node) &&
        Math.abs(wCenter.x) >= 0.35 &&
        wCenter.y <= 0.65 &&
        maxDim <= 0.92 &&
        !/glass|window|light|lamp|mirror|paint/i.test(matName0)
      ) {
        candidateExtraMeshes.push({ node, box: wBox, center: wCenter, maxDim });
      }
    });

    // Fallback: if no material matched explicit body paint names, pick the largest exterior opaque non-tire/non-glass material
    if (paintMats.length === 0) {
      let bestMesh = null;
      let bestVol = 0;
      cloneRoot.traverse((node) => {
        if (!node.isMesh || hasWheelTokenInAncestry(node) || isSteeringOrInteriorNode(node)) return;
        const m = Array.isArray(node.material) ? node.material[0] : node.material;
        if (!m || m.transparent || /glass|window|tire|tyre|rubber|shadow|light/i.test(m.name || "")) return;
        const b = new THREE.Box3().setFromObject(node);
        const s = new THREE.Vector3();
        b.getSize(s);
        const vol = s.x * s.y * s.z;
        if (vol > bestVol) {
          bestVol = vol;
          bestMesh = node;
        }
      });
      if (bestMesh) {
        const physMat = new THREE.MeshPhysicalMaterial({
          name: "ApexBodyPaintPhysicalFallback",
          color: new THREE.Color(initialLiveryHex || "#1b3d7a"),
          metalness: 0.65,
          roughness: 0.20,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          envMapIntensity: 1.85,
        });
        bestMesh.material = physMat;
        paintMats.push(physMat);
      }
    }

    // Group wheel meshes into 4 quadrant wheel assemblies (FL, FR, RL, RR) so wheels spin around their true axle center
    // and front wheels pivot smoothly around their vertical steering axis.
    const quadrants = {
      FL: { isFront: true, meshes: [], calipers: [], box: new THREE.Box3() },
      FR: { isFront: true, meshes: [], calipers: [], box: new THREE.Box3() },
      RL: { isFront: false, meshes: [], calipers: [], box: new THREE.Box3() },
      RR: { isFront: false, meshes: [], calipers: [], box: new THREE.Box3() },
    };

    for (let i = 0; i < wheelMeshes.length; i++) {
      const m = wheelMeshes[i];
      const info = meshBoxMap.get(m);
      if (!info) continue;
      const isFront = info.center.z >= 0;
      const isLeft = info.center.x >= 0;
      const key = isFront ? (isLeft ? "FL" : "FR") : (isLeft ? "RL" : "RR");
      quadrants[key].meshes.push(m);
      quadrants[key].box.union(info.box);
    }

    // Capture any unnamed wheel/tire sub-meshes sitting tightly centered on a detected wheel quadrant (e.g. generic Object_4 rubber tires)
    const tmpCenter = new THREE.Vector3();
    for (let i = 0; i < candidateExtraMeshes.length; i++) {
      const cand = candidateExtraMeshes[i];
      const isFront = cand.center.z >= 0;
      const isLeft = cand.center.x >= 0;
      const key = isFront ? (isLeft ? "FL" : "FR") : (isLeft ? "RL" : "RR");
      const q = quadrants[key];
      if (q.meshes.length === 0) continue;
      q.box.getCenter(tmpCenter);
      if (tmpCenter.distanceTo(cand.center) <= 0.18) {
        q.meshes.push(cand.node);
        q.box.union(cand.box);
        meshBoxMap.set(cand.node, cand);
      }
    }

    for (let i = 0; i < caliperMeshes.length; i++) {
      const m = caliperMeshes[i];
      const info = meshBoxMap.get(m);
      if (!info) continue;
      const isFront = info.center.z >= 0;
      const isLeft = info.center.x >= 0;
      const key = isFront ? (isLeft ? "FL" : "FR") : (isLeft ? "RL" : "RR");
      quadrants[key].calipers.push(m);
    }

    const boundWheels = [];
    const frontSteerPivots = [];
    const brakeRotorMeshes = [];
    // Session 12: Incandescent Ventilated Brake-Rotor Heat Glow Material (visible through GLB alloy spokes on hard braking)
    const glbBrakeRotorMat = new THREE.MeshStandardMaterial({
      name: "ApexGlbBrakeRotorHeat",
      color: new THREE.Color(0x3a1812),
      emissive: new THREE.Color(0xff2e00),
      emissiveIntensity: 0.0,
      metalness: 0.35,
      roughness: 0.42,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    let synthCaliperMat = null;
    const needSyntheticCalipers = caliperMats.length === 0;
    if (needSyntheticCalipers) {
      synthCaliperMat = new THREE.MeshStandardMaterial({
        name: "ApexSyntheticCaliperShared",
        color: new THREE.Color(initialCaliperHex || "#e11d48"),
        metalness: 0.65,
        roughness: 0.22,
        envMapIntensity: 1.4,
      });
      caliperMats.push(synthCaliperMat);
    }
    const synthCalGeo = needSyntheticCalipers ? new THREE.BoxGeometry(0.11, 0.22, 0.14) : null;

    for (const key of ["FL", "FR", "RL", "RR"]) {
      const q = quadrants[key];
      if (q.meshes.length === 0) continue;
      const pivotCenter = new THREE.Vector3();
      q.box.getCenter(pivotCenter);

      // Detect and un-steer baked front/rear wheel steering angles (e.g. GT-R R35 -30 deg parked pose)
      const bakedYaw = computeWheelQuadrantBakedYaw(q.meshes, pivotCenter, rootInv);

      const steerGroup = new THREE.Group();
      steerGroup.name = `ApexWheelSteer_${key}`;
      steerGroup.position.copy(pivotCenter);

      const spinGroup = new THREE.Group();
      spinGroup.name = `ApexWheelSpin_${key}`;
      steerGroup.add(spinGroup);

      const wheelAlignGroup = new THREE.Group();
      wheelAlignGroup.name = `ApexWheelAlign_${key}`;
      spinGroup.add(wheelAlignGroup);

      const caliperAlignGroup = new THREE.Group();
      caliperAlignGroup.name = `ApexCaliperAlign_${key}`;
      steerGroup.add(caliperAlignGroup);

      cloneRoot.add(steerGroup);
      cloneRoot.updateMatrixWorld(true);

      for (let i = 0; i < q.meshes.length; i++) {
        wheelAlignGroup.attach(q.meshes[i]);
      }
      // Calipers steer with the wheel assembly on front wheels, but do NOT spin with the tire/rim
      for (let i = 0; i < q.calipers.length; i++) {
        caliperAlignGroup.attach(q.calipers[i]);
      }

      // Straighten any genuinely pre-steered wheel + caliper assembly (e.g. Nissan GT-R R35 baked at -30 deg)
      // Self-verifies sign (+/-) using true vertex X-span (not AABB-of-AABB) and only commits if X-width shrinks >15%.
      if (Math.abs(bakedYaw) > 0.14) {
        const tmpMat = new THREE.Matrix4();
        const tmpPt = new THREE.Vector3();
        const measureVertexWidthX = () => {
          steerGroup.updateMatrixWorld(true);
          let minX = Infinity;
          let maxX = -Infinity;
          for (let i = 0; i < q.meshes.length; i++) {
            const mesh = q.meshes[i];
            const posAttr = mesh && mesh.geometry && mesh.geometry.attributes && mesh.geometry.attributes.position;
            if (!posAttr || posAttr.count === 0) continue;
            tmpMat.multiplyMatrices(rootInv, mesh.matrixWorld);
            const step = Math.max(1, Math.floor(posAttr.count / 160));
            for (let k = 0; k < posAttr.count; k += step) {
              tmpPt.fromBufferAttribute(posAttr, k).applyMatrix4(tmpMat);
              if (tmpPt.x < minX) minX = tmpPt.x;
              if (tmpPt.x > maxX) maxX = tmpPt.x;
            }
          }
          return maxX > minX ? (maxX - minX) : Infinity;
        };
        const origW = measureVertexWidthX();
        wheelAlignGroup.rotation.y = bakedYaw;
        const posW = measureVertexWidthX();
        wheelAlignGroup.rotation.y = -bakedYaw;
        const negW = measureVertexWidthX();
        const bestYaw = negW <= posW ? -bakedYaw : bakedYaw;
        const bestW = Math.min(posW, negW);
        if (bestW < origW * 0.85) {
          wheelAlignGroup.rotation.y = bestYaw;
          caliperAlignGroup.rotation.y = bestYaw;
        } else {
          wheelAlignGroup.rotation.y = 0;
          caliperAlignGroup.rotation.y = 0;
        }
        steerGroup.updateMatrixWorld(true);
      }

      if (needSyntheticCalipers && synthCaliperMat && synthCalGeo) {
        const calMesh = new THREE.Mesh(synthCalGeo, synthCaliperMat);
        calMesh.name = `ApexSynthCaliper_${key}`;
        const sideSign = key.endsWith("L") ? 1 : -1;
        calMesh.position.set(-sideSign * 0.05, 0.04, q.isFront ? -0.14 : 0.14);
        caliperAlignGroup.add(calMesh);
      }

      // Mount glowing incandescent brake-rotor disc inside wheel hub (rotates with spinGroup, steers with steerGroup)
      const sideSign = key.endsWith("L") ? 1 : -1;
      const wheelHeight = Math.max(0.48, Math.min(0.86, q.box.max.y - q.box.min.y));
      const wheelHalfW = Math.max(0.08, Math.min(0.24, (q.box.max.x - q.box.min.x) * 0.5));
      const rotorOuterR = wheelHeight * 0.31;
      const rotorInnerR = rotorOuterR * 0.50;
      const rotorGeo = new THREE.RingGeometry(rotorInnerR, rotorOuterR, 24);
      rotorGeo.rotateY(Math.PI * 0.5);
      const rotorMesh = new THREE.Mesh(rotorGeo, glbBrakeRotorMat);
      rotorMesh.name = `HeroBrakeRotor_${key}`;
      rotorMesh.position.set(sideSign * Math.min(0.075, wheelHalfW * 0.34), 0, 0);
      rotorMesh.visible = false;
      rotorMesh.userData.disposeGeo = true;
      spinGroup.add(rotorMesh);
      brakeRotorMeshes.push(rotorMesh);

      boundWheels.push(spinGroup);
      if (q.isFront) {
        frontSteerPivots.push(steerGroup);
      }
    }

    // Build sleek carbon-fiber GT3 Rear Wing + Front Aero Splitter Trim group scaled to the normalized car Box3
    const aeroTrimMats = [];
    const aeroTrimMat = new THREE.MeshPhysicalMaterial({
      name: "ApexAeroTrimAccent",
      color: new THREE.Color(initialCaliperHex || "#00f0ff"),
      metalness: 0.62,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.7,
    });
    aeroTrimMats.push(aeroTrimMat);

    const carW = Math.max(1.65, Math.min(2.2, overallSize.x || 1.96));
    const carH = Math.max(1.0, Math.min(1.55, overallSize.y || 1.2));
    const rearZ = overallBox.min.z + 0.28;
    const frontZ = overallBox.max.z - 0.14;
    const wingY = Math.min(1.24, carH * 0.94);

    const aeroWingGroup = new THREE.Group();
    aeroWingGroup.name = "ApexCustomAeroWing";
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.96, 0.045, 0.30), sharedCarbonMat);
    wingBlade.position.set(0, wingY, rearZ);
    wingBlade.rotation.x = 0.08;
    wingBlade.castShadow = false;
    const strutGeo = new THREE.BoxGeometry(0.042, 0.34, 0.18);
    const strutL = new THREE.Mesh(strutGeo, sharedCarbonMat);
    strutL.position.set(carW * 0.27, wingY - 0.17, rearZ + 0.04);
    const strutR = new THREE.Mesh(strutGeo, sharedCarbonMat);
    strutR.position.set(-carW * 0.27, wingY - 0.17, rearZ + 0.04);
    const endGeo = new THREE.BoxGeometry(0.032, 0.21, 0.38);
    const endL = new THREE.Mesh(endGeo, aeroTrimMat);
    endL.position.set(carW * 0.48, wingY - 0.01, rearZ);
    const endR = new THREE.Mesh(endGeo, aeroTrimMat);
    endR.position.set(-carW * 0.48, wingY - 0.01, rearZ);
    const gurneyFlap = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.96, 0.022, 0.035), aeroTrimMat);
    gurneyFlap.position.set(0, wingY + 0.024, rearZ - 0.145);
    aeroWingGroup.add(wingBlade, strutL, strutR, endL, endR, gurneyFlap);
    aeroWingGroup.visible = false;
    cloneRoot.add(aeroWingGroup);

    const aeroSplitterGroup = new THREE.Group();
    aeroSplitterGroup.name = "ApexCustomAeroSplitter";
    const splitterLip = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.96, 0.032, 0.26), sharedCarbonMat);
    splitterLip.position.set(0, 0.14, frontZ);
    const splitterTrim = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.97, 0.018, 0.035), aeroTrimMat);
    splitterTrim.position.set(0, 0.142, frontZ + 0.13);
    const sideBladeGeo = new THREE.BoxGeometry(0.06, 0.03, 1.95);
    const skirtL = new THREE.Mesh(sideBladeGeo, aeroTrimMat);
    skirtL.position.set(carW * 0.49, 0.145, 0.0);
    const skirtR = new THREE.Mesh(sideBladeGeo, aeroTrimMat);
    skirtR.position.set(-carW * 0.49, 0.145, 0.0);
    aeroSplitterGroup.add(splitterLip, splitterTrim, skirtL, skirtR);
    aeroSplitterGroup.visible = false;
    cloneRoot.add(aeroSplitterGroup);

    // Extract custom GLB rear exhaust ports BEFORE merging static sub-meshes
    const detectedExhaustPorts = [];
    if (overallBox && !overallBox.isEmpty()) {
      cloneRoot.traverse((nd) => {
        if (!nd.isMesh) return;
        if (/exhaust_tip|tailpipe|muffler/i.test(nd.name || "")) {
          const eb = new THREE.Box3().setFromObject(nd);
          eb.applyMatrix4(rootInv);
          const ec = new THREE.Vector3();
          eb.getCenter(ec);
          const esz = new THREE.Vector3();
          eb.getSize(esz);
          if (ec.z < -0.9 && esz.x < 0.75) {
            detectedExhaustPorts.push([
              Number(ec.x.toFixed(3)),
              Math.max(0.22, Math.min(0.75, Number(ec.y.toFixed(3)))),
              Number(Math.min(eb.min.z, ec.z).toFixed(3)),
              0.92,
            ]);
          }
        }
      });
    }

    // Batch static opaque GLB sub-meshes by shared material (collapses McLaren P1 276 -> ~20 & GT-R 243 -> ~25 draw calls!)
    const dynamicSkipSet = new Set([aeroWingGroup, aeroSplitterGroup]);
    for (let i = 0; i < stockSpoilers.length; i++) dynamicSkipSet.add(stockSpoilers[i]);
    cloneRoot.children.forEach((child) => {
      if (child && /^ApexWheelSteer_/.test(child.name || "")) dynamicSkipSet.add(child);
    });
    mergeStaticGlbMeshesByMaterial(cloneRoot, dynamicSkipSet, rootInv);

    // Attach 24-triangle invisible ApexGlbShadowProxy hull so shadows render in 1 tiny draw call (instead of 650k tris!)
    const carL = Math.max(3.6, Math.min(4.8, overallSize.z || 4.4));
    const shadowProxyGeo = buildShadowProxyCarGeometry(carW, carH, carL);
    const shadowProxyMat = new THREE.MeshBasicMaterial({
      name: "ApexGlbShadowProxyMat",
      colorWrite: false,
      depthWrite: false,
    });
    const shadowProxy = new THREE.Mesh(shadowProxyGeo, shadowProxyMat);
    shadowProxy.name = "ApexGlbShadowProxy";
    shadowProxy.castShadow = true;
    shadowProxy.receiveShadow = false;
    shadowProxy.renderOrder = -1;
    shadowProxy.matrixAutoUpdate = false;
    shadowProxy.updateMatrix();
    shadowProxy.userData.disposeGeo = true;
    shadowProxy.userData.disposeMat = true;
    cloneRoot.add(shadowProxy);

    return {
      boundWheels,
      frontSteerPivots,
      paintMats,
      caliperMats,
      rimMats,
      stockSpoilers,
      aeroWingGroup,
      aeroSplitterGroup,
      aeroTrimMats,
      brakeRotorMeshes,
      brakeRotorMat: glbBrakeRotorMat,
      exhaustPorts: detectedExhaustPorts.length > 0 ? detectedExhaustPorts.slice(0, 4) : null,
    };
  }

  function getOrBuildRiggedRosterEntry(glbPath, wrapper, defaultLivery) {
    if (rosterRiggedCache.has(glbPath)) {
      return rosterRiggedCache.get(glbPath);
    }
    const rigged = rigAndUpgradeClonedGlbInstance(
      wrapper,
      defaultLivery || "#1b3d7a",
      "#e11d48"
    );
    const ready = {
      group: wrapper,
      boundWheels: rigged.boundWheels,
      frontSteerPivots: rigged.frontSteerPivots,
      paintMats: rigged.paintMats,
      caliperMats: rigged.caliperMats,
      rimMats: rigged.rimMats,
      stockSpoilers: rigged.stockSpoilers,
      aeroWingGroup: rigged.aeroWingGroup,
      aeroSplitterGroup: rigged.aeroSplitterGroup,
      aeroTrimMats: rigged.aeroTrimMats,
      brakeRotorMeshes: rigged.brakeRotorMeshes,
      brakeRotorMat: rigged.brakeRotorMat,
      exhaustPorts: rigged.exhaustPorts,
    };
    rosterRiggedCache.set(glbPath, ready);
    return ready;
  }

  function applyCustomGlbToHeroCar() {
    if (!heroCar) return;
    if (customGlbState.activeGroup && customGlbState.activeGroup.parent) {
      const prevGroup = customGlbState.activeGroup;
      prevGroup.parent.remove(prevGroup);
      // Dispose ad-hoc custom uploaded GLB instances while preserving cached roster templates
      if (prevGroup.userData && prevGroup.userData.isCustomUploadInstance) {
        disposeSceneResources(prevGroup, { keepResources: sharedEngineResources });
      }
    }
    customGlbState.activeGroup = null;
    customGlbState.boundWheels = [];
    customGlbState.frontSteerPivots = [];
    customGlbState.paintMats = [];
    customGlbState.caliperMats = [];
    customGlbState.rimMats = [];
    customGlbState.stockSpoilers = [];
    customGlbState.aeroWingGroup = null;
    customGlbState.aeroSplitterGroup = null;
    customGlbState.aeroTrimMats = [];
    customGlbState.brakeRotorMeshes = [];
    customGlbState.brakeRotorMat = null;
    customGlbState.exhaustPorts = null;
    customGlbState.lastLivery = "";
    customGlbState.lastFinish = "";
    customGlbState.lastCaliperColor = "";
    customGlbState.lastRimFinish = "";
    customGlbState.lastAeroSignature = "";

    if (!customGlbState.template) {
      // Never flash the outdated procedural box car whenever a real .glb roster vehicle is targeted/loading
      const expectingGlb = Boolean(customGlbState.activeGlbPath);
      syncHeroProceduralVisibility(heroCar, expectingGlb);
      syncHeroExhaustLayout(heroCar, customGlbState.activeGlbPath, null);
      return;
    }

    let riggedEntry = null;
    if (customGlbState.sourceType === "roster" && customGlbState.activeGlbPath) {
      riggedEntry = getOrBuildRiggedRosterEntry(
        customGlbState.activeGlbPath,
        customGlbState.template,
        heroCar.livery || "#1b3d7a"
      );
    } else {
      const cloneRoot = customGlbState.template.clone(true);
      cloneRoot.userData.isCustomUploadInstance = true;
      const rigged = rigAndUpgradeClonedGlbInstance(
        cloneRoot,
        heroCar.livery || "#1b3d7a",
        "#e11d48"
      );
      riggedEntry = { group: cloneRoot, ...rigged };
    }

    customGlbState.activeGroup = riggedEntry.group;
    customGlbState.boundWheels = riggedEntry.boundWheels;
    customGlbState.frontSteerPivots = riggedEntry.frontSteerPivots;
    customGlbState.paintMats = riggedEntry.paintMats;
    customGlbState.caliperMats = riggedEntry.caliperMats;
    customGlbState.rimMats = riggedEntry.rimMats;
    customGlbState.stockSpoilers = riggedEntry.stockSpoilers;
    customGlbState.aeroWingGroup = riggedEntry.aeroWingGroup;
    customGlbState.aeroSplitterGroup = riggedEntry.aeroSplitterGroup;
    customGlbState.aeroTrimMats = riggedEntry.aeroTrimMats;
    customGlbState.brakeRotorMeshes = riggedEntry.brakeRotorMeshes || [];
    customGlbState.brakeRotorMat = riggedEntry.brakeRotorMat || null;
    customGlbState.exhaustPorts = riggedEntry.exhaustPorts || null;

    heroCar.root.add(riggedEntry.group);
    syncHeroProceduralVisibility(heroCar, true);
    // Use tailored roster exhaust layout for known roster .glbs, detected ports for custom .glbs
    const exhaustOverride = customGlbState.sourceType === "custom" ? customGlbState.exhaustPorts : null;
    syncHeroExhaustLayout(heroCar, customGlbState.activeGlbPath, exhaustOverride);
    garageShadowDirty = true;
    renderer.shadowMap.needsUpdate = true;
  }

  function normalizeImportedGlbScene(rawScene) {
    const wrapper = new THREE.Group();
    const inner = new THREE.Group();
    inner.add(rawScene);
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

    // Check front-vs-rear wheel/headlight orientation so vehicle front always faces +Z
    box.getCenter(center);
    let frontHintZ = 0;
    let frontHintCount = 0;
    inner.traverse((node) => {
      const nm = node.name || "";
      if (/wheel_f|wheelfront|3dwheel.*front|_fl\b|_fr\b|headlight|front_bumper/i.test(nm)) {
        const nb = new THREE.Box3().setFromObject(node);
        if (!nb.isEmpty()) {
          const nc = new THREE.Vector3();
          nb.getCenter(nc);
          frontHintZ += (nc.z - center.z);
          frontHintCount++;
        }
      }
    });
    if (frontHintCount > 0 && (frontHintZ / frontHintCount) < -0.05) {
      inner.rotation.y += Math.PI;
      wrapper.updateMatrixWorld(true);
      box.setFromObject(inner);
      box.getSize(size);
    }

    const maxHoriz = Math.max(0.01, size.z, size.x);
    const targetLen = 4.4;
    const uniformScale = targetLen / maxHoriz;
    inner.scale.setScalar(uniformScale);
    wrapper.updateMatrixWorld(true);

    // Recompute bounding box after uniform scale so X/Z are centered at 0 and lowest tire point (min.y) is flush at y = 0
    box.setFromObject(inner);
    box.getCenter(center);
    inner.position.x -= center.x;
    inner.position.z -= center.z;
    inner.position.y -= box.min.y;
    wrapper.updateMatrixWorld(true);

    const normBox = new THREE.Box3().setFromObject(wrapper);
    const normSize = new THREE.Vector3();
    const normCenter = new THREE.Vector3();
    normBox.getSize(normSize);
    normBox.getCenter(normCenter);

    let meshCount = 0;
    let wheelMeshCount = 0;
    const wheelQuadrants = new Set();
    wrapper.traverse((node) => {
      if (node.isMesh) {
        ensureMeshGeometryHasUv(node.geometry);
        meshCount++;
        if (hasWheelTokenInAncestry(node)) {
          wheelMeshCount++;
          const wb = new THREE.Box3().setFromObject(node);
          const wc = new THREE.Vector3();
          wb.getCenter(wc);
          if (Math.abs(wc.x) >= 0.25 && wc.y <= 0.85) {
            wheelQuadrants.add(`${wc.z >= 0 ? "F" : "R"}${wc.x >= 0 ? "L" : "R"}`);
          }
        }
      }
    });
    const wheelCount = wheelQuadrants.size > 0 ? wheelQuadrants.size : wheelMeshCount;
    return {
      wrapper,
      meshCount,
      wheelCount,
      wheelMeshCount,
      boundingBox: {
        min: [normBox.min.x, normBox.min.y, normBox.min.z],
        max: [normBox.max.x, normBox.max.y, normBox.max.z],
        size: [normSize.x, normSize.y, normSize.z],
        center: [normCenter.x, normCenter.y, normCenter.z],
      },
    };
  }

  function loadRosterGlbForHeroCar(glbPath, opts = {}) {
    const isBackground = Boolean(opts && opts.background);
    if (!glbPath || typeof glbPath !== "string") {
      if (!isBackground && customGlbState.sourceType === "roster") {
        customGlbState.template = null;
        customGlbState.fileName = "";
        customGlbState.sourceType = "none";
        customGlbState.activeGlbPath = "";
        customGlbState.loadingGlbPath = "";
        customGlbState.meshCount = 0;
        customGlbState.wheelCount = 0;
        applyCustomGlbToHeroCar();
      }
      return Promise.resolve(null);
    }

    // Do not override a user-imported custom .GLB file until they click RESET
    if (!isBackground && customGlbState.sourceType === "custom" && customGlbState.template) {
      return Promise.resolve(getCustomGlbInfo());
    }

    if (!isBackground) {
      customGlbState.activeGlbPath = glbPath;
    }

    if (rosterGlbCache.has(glbPath)) {
      const cached = rosterGlbCache.get(glbPath);
      if (!isBackground) {
        customGlbState.template = cached.wrapper;
        customGlbState.fileName = cached.fileName;
        customGlbState.sourceType = "roster";
        customGlbState.loadingGlbPath = "";
        customGlbState.meshCount = cached.meshCount;
        customGlbState.wheelCount = cached.wheelCount;
        applyCustomGlbToHeroCar();
      }
      return Promise.resolve(cached);
    }

    if (!isBackground) {
      customGlbState.loadingGlbPath = glbPath;
      // Keep outdated procedural car hidden while the requested .glb finishes loading
      if (heroCar) {
        syncHeroProceduralVisibility(heroCar, true);
      }
    }

    if (rosterGlbPending.has(glbPath)) {
      const existingPromise = rosterGlbPending.get(glbPath);
      if (!isBackground) {
        return existingPromise.then((entry) => {
          if (entry && customGlbState.activeGlbPath === glbPath && customGlbState.sourceType !== "custom") {
            customGlbState.template = entry.wrapper;
            customGlbState.fileName = entry.fileName;
            customGlbState.sourceType = "roster";
            customGlbState.loadingGlbPath = "";
            customGlbState.meshCount = entry.meshCount;
            customGlbState.wheelCount = entry.wheelCount;
            applyCustomGlbToHeroCar();
          }
          return entry;
        });
      }
      return existingPromise;
    }

    const fileName = glbPath.split("/").pop() || glbPath;
    const promise = new Promise((resolve) => {
      gltfLoader.load(
        glbPath,
        (gltf) => {
          rosterGlbPending.delete(glbPath);
          try {
            const rootScene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
            if (!rootScene) {
              resolve(null);
              return;
            }
            const normalized = normalizeImportedGlbScene(rootScene);
            const entry = {
              wrapper: normalized.wrapper,
              fileName,
              glbPath,
              meshCount: normalized.meshCount,
              wheelCount: normalized.wheelCount,
              boundingBox: normalized.boundingBox,
            };
            rosterGlbCache.set(glbPath, entry);
            registerSharedSubtree(entry.wrapper);
            // Pre-rig immediately so future switches in the menu take <1ms
            getOrBuildRiggedRosterEntry(glbPath, entry.wrapper, heroCar ? heroCar.livery : "#1b3d7a");

            if (customGlbState.activeGlbPath === glbPath && customGlbState.sourceType !== "custom") {
              customGlbState.template = entry.wrapper;
              customGlbState.fileName = entry.fileName;
              customGlbState.sourceType = "roster";
              customGlbState.loadingGlbPath = "";
              customGlbState.meshCount = entry.meshCount;
              customGlbState.wheelCount = entry.wheelCount;
              applyCustomGlbToHeroCar();
            }
            resolve(entry);
          } catch (_err) {
            if (customGlbState.loadingGlbPath === glbPath) customGlbState.loadingGlbPath = "";
            resolve(null);
          }
        },
        undefined,
        (_err) => {
          rosterGlbPending.delete(glbPath);
          if (customGlbState.loadingGlbPath === glbPath) customGlbState.loadingGlbPath = "";
          resolve(null);
        }
      );
    });
    rosterGlbPending.set(glbPath, promise);
    return promise;
  }

  function preloadRosterGlbs(glbPaths, priorityPath = "") {
    if (!Array.isArray(glbPaths) || glbPaths.length === 0) return Promise.resolve();
    const unique = [];
    const seen = new Set();
    if (priorityPath && typeof priorityPath === "string") {
      seen.add(priorityPath);
      unique.push(priorityPath);
    }
    for (let i = 0; i < glbPaths.length; i++) {
      const p = glbPaths[i];
      if (p && typeof p === "string" && !seen.has(p)) {
        seen.add(p);
        unique.push(p);
      }
    }
    if (unique.length === 0) return Promise.resolve();

    // Load active car first with top priority, then warm-cache remaining roster cars with bounded concurrency
    const first = unique[0];
    const rest = unique.slice(1);
    const firstPromise = loadRosterGlbForHeroCar(first, { background: first !== priorityPath && Boolean(customGlbState.activeGlbPath) });

    if (rosterPreloadStarted) return firstPromise;
    rosterPreloadStarted = true;

    const yieldFrame = (ms) => new Promise((r) => setTimeout(r, ms));
    firstPromise.then(async () => {
      if (isSoftwareGl) await yieldFrame(6000);
      let cursor = 0;
      const concurrency = isSoftwareGl ? 1 : 2;
      const worker = async () => {
        while (cursor < rest.length) {
          const nextPath = rest[cursor++];
          if (!nextPath || rosterGlbCache.has(nextPath)) continue;
          await yieldFrame(isSoftwareGl ? 250 : 45);
          await loadRosterGlbForHeroCar(nextPath, { background: true });
        }
      };
      for (let w = 0; w < concurrency; w++) {
        worker();
      }
    });

    return firstPromise;
  }

  function importCustomGlbFromArrayBuffer(arrayBuffer, fileName = "custom-car.glb") {
    return new Promise((resolve, reject) => {
      if (!arrayBuffer || !(arrayBuffer instanceof ArrayBuffer)) {
        reject(new Error("Invalid GLB buffer"));
        return;
      }
      gltfLoader.parse(
        arrayBuffer,
        "",
        (gltf) => {
          try {
            const rootScene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
            if (!rootScene) {
              reject(new Error("GLB contains no scene geometry"));
              return;
            }
            const { wrapper, meshCount, wheelCount, boundingBox } = normalizeImportedGlbScene(rootScene);
            customGlbState.template = wrapper;
            customGlbState.fileName = String(fileName || "custom-car.glb");
            customGlbState.sourceType = "custom";
            customGlbState.meshCount = meshCount;
            customGlbState.wheelCount = wheelCount;
            applyCustomGlbToHeroCar();
            resolve({ fileName: customGlbState.fileName, meshCount, wheelCount, boundingBox });
          } catch (err) {
            reject(err);
          }
        },
        (err) => reject(err instanceof Error ? err : new Error("Failed to parse GLB file"))
      );
    });
  }

  function clearCustomGlb() {
    const fallbackPath = customGlbState.activeGlbPath;
    customGlbState.template = null;
    customGlbState.fileName = "";
    customGlbState.sourceType = "none";
    customGlbState.meshCount = 0;
    customGlbState.wheelCount = 0;
    applyCustomGlbToHeroCar();
    if (fallbackPath) {
      loadRosterGlbForHeroCar(fallbackPath);
    }
  }

  function getCustomGlbInfo() {
    return {
      active: Boolean(customGlbState.template),
      sourceType: customGlbState.sourceType,
      isCustomUpload: customGlbState.sourceType === "custom",
      glbPath: customGlbState.activeGlbPath,
      fileName: customGlbState.fileName,
      meshCount: customGlbState.meshCount,
      wheelCount: customGlbState.wheelCount,
      boundWheelCount: customGlbState.boundWheels.length,
      frontSteerCount: customGlbState.frontSteerPivots.length,
      paintMatCount: customGlbState.paintMats.length,
      caliperMatCount: customGlbState.caliperMats.length,
    };
  }

  const PHYSICS_KEY_FALLBACK_GLB = {
    "touge-rx": "./assets/models/dodge_dart_gt.glb",
    "porsche-911": "./assets/models/porsche_911_gt3_rs.glb",
    "raiden-rally": "./assets/models/corvette_c7_z06.glb",
    "apex-v10": "./assets/models/nissan_gtr_r35.glb",
    "valkyrie-gt": "./assets/models/mclaren_p1.glb",
    "solaris-ev": "./assets/models/lamborghini_veneno.glb",
    "titan-v12": "./assets/models/bugatti_bolide.glb",
  };

  function resolvePoolGlbPath(vehicleKey, rosterCarId) {
    const cat = typeof window !== "undefined" ? window.ApexCarCatalog : null;
    if (cat && typeof cat.getCarById === "function" && rosterCarId) {
      const found = cat.getCarById(rosterCarId);
      if (found && found.glbPath) return found.glbPath;
    }
    if (cat && Array.isArray(cat.CAR_ROSTER) && vehicleKey) {
      const byId = cat.CAR_ROSTER.find((c) => c.id === vehicleKey);
      if (byId && byId.glbPath) return byId.glbPath;
    }
    return PHYSICS_KEY_FALLBACK_GLB[vehicleKey] || "./assets/models/dodge_dart_gt.glb";
  }

  function syncPoolCarGlb(entry, vehicleKey, rosterCarId, liveryHex) {
    if (!entry || !entry.root) return;
    const glbPath = resolvePoolGlbPath(vehicleKey, rosterCarId);
    if (!glbPath) return;

    if (entry.glbAttachedPath === glbPath && entry.glbGroup) {
      if (entry.glbPaintMats && entry.glbLivery !== liveryHex) {
        for (let i = 0; i < entry.glbPaintMats.length; i++) {
          entry.glbPaintMats[i].color.set(liveryHex || "#38bdf8");
        }
        entry.glbLivery = liveryHex;
      }
      return;
    }

    const cached = rosterGlbCache.get(glbPath);
    if (!cached || !cached.wrapper) {
      if (!rosterGlbPending.has(glbPath)) {
        loadRosterGlbForHeroCar(glbPath, { background: true });
      }
      return;
    }

    if (entry.glbGroup && entry.glbGroup.parent === entry.root) {
      entry.root.remove(entry.glbGroup);
    }
    const cloneRoot = cached.wrapper.clone(true);
    cloneRoot.userData.isCustomUploadInstance = true;
    const rigged = rigAndUpgradeClonedGlbInstance(cloneRoot, liveryHex || "#38bdf8", "#e11d48");
    entry.glbGroup = cloneRoot;
    entry.glbAttachedPath = glbPath;
    entry.glbLivery = liveryHex;
    entry.glbPaintMats = rigged.paintMats || [];
    entry.glbBoundWheels = rigged.boundWheels || [];
    entry.glbFrontSteerPivots = rigged.frontSteerPivots || [];
    entry.root.add(cloneRoot);
    syncHeroProceduralVisibility(entry, true);
  }

  function ensureVehicleEntry(pool, key, vehicleKey, liveryHex, isHero) {
    let entry = pool.get(key);
    if (!entry || entry.vehicleKey !== vehicleKey) {
      if (entry) {
        disposeSceneResources(entry.root, { keepResources: sharedEngineResources, removeSelf: true });
      }
      entry = createCompositeCar(vehicleKey, liveryHex, isHero);
      scene.add(entry.root);
      pool.set(key, entry);
    } else if (entry.paintMat && entry.livery !== liveryHex) {
      entry.paintMat.color.set(liveryHex);
      if (entry.reflectMat) entry.reflectMat.color.set(liveryHex);
      entry.livery = liveryHex;
    }
    entry.root.visible = true;
    return entry;
  }

  function setCarGhostVisual(car, isGhosted) {
    if (!car || !car.paintMat) return;
    const want = Boolean(isGhosted);
    if (car._ghostState === want) return;
    car._ghostState = want;
    car.paintMat.transparent = want;
    car.paintMat.opacity = want ? 0.6 : 1.0;
    car.paintMat.needsUpdate = true;
    if (car.glbPaintMats && car.glbPaintMats.length) {
      for (let i = 0; i < car.glbPaintMats.length; i++) {
        car.glbPaintMats[i].transparent = want;
        car.glbPaintMats[i].opacity = want ? 0.62 : 1.0;
        car.glbPaintMats[i].needsUpdate = true;
      }
    }
    if (car.reflectMat) {
      car.reflectMat.visible = !want;
    }
  }

  function removeRemoteCar(id) {
    const entry = remotePool.get(id);
    if (!entry) return;
    disposeSceneResources(entry.root, { keepResources: sharedEngineResources, removeSelf: true });
    remotePool.delete(id);
  }

  // Reusable 3D Active Racing Checkpoint Arch (Circuit & Sprint)
  const checkpointGateGroup = new THREE.Group();
  const cpPillarMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.45,
    toneMapped: true,
  });
  const cpBeamMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: true,
  });
  const cpLeft = new THREE.Mesh(new THREE.BoxGeometry(0.65, 8.2, 0.65), cpPillarMat);
  cpLeft.position.set(-9.5, 4.1, 0);
  const cpRight = new THREE.Mesh(new THREE.BoxGeometry(0.65, 8.2, 0.65), cpPillarMat);
  cpRight.position.set(9.5, 4.1, 0);
  const cpTop = new THREE.Mesh(new THREE.BoxGeometry(19.6, 0.72, 0.72), cpPillarMat);
  cpTop.position.set(0, 8.2, 0);
  const cpCurtain = new THREE.Mesh(new THREE.PlaneGeometry(18.6, 7.6), cpBeamMat);
  cpCurtain.position.set(0, 4.1, 0);
  checkpointGateGroup.add(cpLeft, cpRight, cpTop, cpCurtain);
  checkpointGateGroup.visible = false;
  scene.add(checkpointGateGroup);

  // Reusable 3D XP Bonus Boards Pool
  const bonusBoardPool = [];
  const boardPostGeo = new THREE.BoxGeometry(0.28, 1.5, 0.28);
  const boardFrameGeo = new THREE.BoxGeometry(2.32, 1.28, 0.22);
  const boardFaceGeo = new THREE.BoxGeometry(2.04, 0.98, 0.28);
  const boardCapGeo = new THREE.BoxGeometry(2.40, 0.14, 0.28);
  const boardBodyMat = new THREE.MeshStandardMaterial({ color: 0x222638, metalness: 0.6, roughness: 0.35 });
  const boardPinkMat = new THREE.MeshStandardMaterial({ color: 0xf43f96, emissive: 0xec2e8a, emissiveIntensity: 1.4, toneMapped: true });
  const boardGoldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.4, toneMapped: true });
  glowMaterials.push(boardPinkMat, boardGoldMat);

  function getBonusBoardMesh(index) {
    while (bonusBoardPool.length <= index) {
      const g = new THREE.Group();
      const post = new THREE.Mesh(boardPostGeo, boardBodyMat);
      post.position.y = 0.75;
      const frame = new THREE.Mesh(boardFrameGeo, boardBodyMat);
      frame.position.y = 1.85;
      const face = new THREE.Mesh(boardFaceGeo, boardPinkMat);
      face.position.y = 1.85;
      const cap = new THREE.Mesh(boardCapGeo, boardGoldMat);
      cap.position.y = 2.52;
      g.add(post, frame, face, cap);
      scene.add(g);
      bonusBoardPool.push(g);
    }
    return bonusBoardPool[index];
  }

  // Session 8 — Reusable 3D Golden Head-to-Head Finish Beacon
  const duelBeaconGroup = new THREE.Group();
  const duelBeamMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const duelBeamMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.85, 42, 16, 1, true), duelBeamMat);
  duelBeamMesh.position.y = 21;
  const duelRingMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    toneMapped: false,
  });
  const duelRingMesh = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.16, 8, 28), duelRingMat);
  duelRingMesh.rotation.x = Math.PI * 0.5;
  duelRingMesh.position.y = 0.35;
  const duelDiamondMesh = new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), duelRingMat);
  duelDiamondMesh.position.y = 7.5;
  duelBeaconGroup.add(duelBeamMesh, duelRingMesh, duelDiamondMesh);
  duelBeaconGroup.visible = false;
  scene.add(duelBeaconGroup);

  // Session 12 — Reusable 3D Hovering Horizon Arcade Festival Blimp
  const arcadeBlimpGroup = new THREE.Group();
  const blimpHullMat = new THREE.MeshStandardMaterial({ color: 0x161b2e, metalness: 0.45, roughness: 0.34 });
  const blimpNeonMat = new THREE.MeshBasicMaterial({ color: 0xec4899, toneMapped: false });
  const blimpHull = new THREE.Mesh(new THREE.SphereGeometry(5.6, 20, 14), blimpHullMat);
  blimpHull.scale.set(1.0, 0.85, 2.55);
  const blimpBand = new THREE.Mesh(new THREE.TorusGeometry(5.55, 0.36, 8, 28), blimpNeonMat);
  blimpBand.scale.set(1.0, 0.86, 1.0);
  const blimpFinV = new THREE.Mesh(new THREE.BoxGeometry(0.42, 7.2, 5.2), blimpNeonMat);
  blimpFinV.position.set(0, 0, -11.5);
  const blimpFinH = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.42, 4.6), blimpHullMat);
  blimpFinH.position.set(0, 0, -11.5);
  const blimpGondola = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.8, 5.6), sharedCarbonMat);
  blimpGondola.position.set(0, -5.2, 0.8);
  const blimpConeMat = new THREE.MeshBasicMaterial({
    color: 0xec4899,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const blimpCone = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 11.5, 34, 18, 1, true), blimpConeMat);
  blimpCone.position.set(0, -22, 0);
  arcadeBlimpGroup.add(blimpHull, blimpBand, blimpFinV, blimpFinH, blimpGondola, blimpCone);
  arcadeBlimpGroup.visible = false;
  scene.add(arcadeBlimpGroup);

  // Phase 3 — Instanced Rubber Skid-Mark Decals on Asphalt (zero allocation ring buffer)
  const MAX_SKIDS = 140;
  const skidGeo = new THREE.PlaneGeometry(0.42, 1.15);
  skidGeo.rotateX(-Math.PI * 0.5);
  const skidMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d11,
    roughness: 0.96,
    metalness: 0.0,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const skidInstanced = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKIDS);
  skidInstanced.count = 0;
  skidInstanced.frustumCulled = false;
  scene.add(skidInstanced);

  let skidCursor = 0;
  let skidCount = 0;
  let skidEmitAccum = 0;

  function clearSkids() {
    skidCursor = 0;
    skidCount = 0;
    skidInstanced.count = 0;
  }

  function pushSkidDecal(x, y, z, yaw) {
    _v1.set(x, y + 0.032, z);
    _q1.setFromAxisAngle(_up, yaw);
    _v2.set(1, 1, 1);
    _m1.compose(_v1, _q1, _v2);
    skidInstanced.setMatrixAt(skidCursor, _m1);
    skidCursor = (skidCursor + 1) % MAX_SKIDS;
    if (skidCount < MAX_SKIDS) skidCount++;
    skidInstanced.count = skidCount;
    skidInstanced.instanceMatrix.needsUpdate = true;
  }

  // Phase 5 — Instanced Soft Particle Pool (Tire Smoke, Off-Road Dust, Collision Sparks, Nitro Flames, Rain)
  const MAX_PARTICLES = 240;
  const particles = [];
  for (let i = 0; i < MAX_PARTICLES; i++) {
    particles.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, sx: 0.4, sy: 0.4, sz: 0.4, r: 1, g: 1, b: 1, kind: 0 });
  }
  let pCursor = 0;
  const particleGeo = new THREE.PlaneGeometry(1, 1);
  const particleMat = new THREE.MeshBasicMaterial({
    map: pbr.particleSprite,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const particleInstanced = new THREE.InstancedMesh(particleGeo, particleMat, MAX_PARTICLES);
  particleInstanced.count = 0;
  particleInstanced.frustumCulled = false;
  scene.add(particleInstanced);

  // Additive Ionized Nitro Plasma Sparks + Supersonic Ignition Shock Rings (Zero-GC Pools)
  const MAX_NITRO_SPARKS = 96;
  const nitroSparks = [];
  for (let i = 0; i < MAX_NITRO_SPARKS; i++) {
    nitroSparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, sx: 0.16, sy: 0.24, r: 0.2, g: 0.92, b: 1.0 });
  }
  let nsCursor = 0;
  const nitroSparkMat = new THREE.MeshBasicMaterial({
    map: pbr.particleSprite,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const nitroSparkInstanced = new THREE.InstancedMesh(particleGeo, nitroSparkMat, MAX_NITRO_SPARKS);
  nitroSparkInstanced.count = 0;
  nitroSparkInstanced.frustumCulled = false;
  scene.add(nitroSparkInstanced);

  function spawnNitroSpark(x, y, z, vx, vy, vz, life, sx, sy, rgb) {
    if (!activePresetConfig.particlesEnabled || (activePresetConfig.nitroFxLevel || 0) < 1) return;
    const s = nitroSparks[nsCursor];
    nsCursor = (nsCursor + 1) % MAX_NITRO_SPARKS;
    s.active = true;
    s.x = x; s.y = y; s.z = z;
    s.vx = vx; s.vy = vy; s.vz = vz;
    s.life = life; s.maxLife = life;
    s.sx = sx; s.sy = sy;
    s.r = rgb[0]; s.g = rgb[1]; s.b = rgb[2];
  }

  // Session 12 — Zero-GC Velocity-Aligned Metallic Spark Streak Pool (Guardrail Rubbing, Hard Drifts & Impacts with Asphalt Bounce)
  const MAX_SPARK_STREAKS = 160;
  const sparkStreaks = [];
  for (let i = 0; i < MAX_SPARK_STREAKS; i++) {
    sparkStreaks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4, floorY: 0.04, scaleLen: 1.0, cyan: false });
  }
  let sparkStreakCursor = 0;
  const sparkStreakGeo = new THREE.BoxGeometry(0.032, 0.032, 0.56);
  const sparkStreakMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sparkStreakInstanced = new THREE.InstancedMesh(sparkStreakGeo, sparkStreakMat, MAX_SPARK_STREAKS);
  sparkStreakInstanced.count = 0;
  sparkStreakInstanced.frustumCulled = false;
  scene.add(sparkStreakInstanced);

  function spawnSparkStreak(x, y, z, vx, vy, vz, life, floorY = 0.04, scaleLen = 1.0, cyan = false) {
    if (!activePresetConfig.particlesEnabled || (activePresetConfig.sparkBudget || 0) <= 0) return;
    const sp = sparkStreaks[sparkStreakCursor];
    sparkStreakCursor = (sparkStreakCursor + 1) % MAX_SPARK_STREAKS;
    sp.active = true;
    sp.x = x; sp.y = y; sp.z = z;
    sp.vx = vx; sp.vy = vy; sp.vz = vz;
    sp.life = life; sp.maxLife = life;
    sp.floorY = floorY;
    sp.scaleLen = scaleLen;
    sp.cyan = Boolean(cyan);
  }

  const MAX_SHOCK_RINGS = 6;
  const shockRingGeo = new THREE.RingGeometry(0.14, 0.20, 24);
  const shockRingPool = [];
  for (let i = 0; i < MAX_SHOCK_RINGS; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(shockRingGeo, mat);
    mesh.visible = false;
    scene.add(mesh);
    shockRingPool.push({ mesh, mat, active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, age: 0, maxAge: 0.28, startScale: 0.9, endScale: 4.8 });
  }
  let shockRingCursor = 0;
  let wasHeroNitroActive = false;
  let shockRingPulseTimer = 0;

  function spawnNitroShockRing(x, y, z, yaw, vx, vz, isShockwave) {
    if (!activePresetConfig.particlesEnabled || (activePresetConfig.nitroFxLevel || 0) < 2) return;
    const r = shockRingPool[shockRingCursor];
    shockRingCursor = (shockRingCursor + 1) % MAX_SHOCK_RINGS;
    r.active = true;
    r.x = x; r.y = y; r.z = z;
    r.vx = vx; r.vy = 0.08; r.vz = vz;
    r.yaw = yaw;
    r.age = 0;
    r.maxAge = isShockwave ? 0.30 : 0.24;
    r.startScale = isShockwave ? 1.15 : 0.85;
    r.endScale = isShockwave ? 5.6 : 4.1;
    r.mat.color.setHex(isShockwave ? 0xe879f9 : 0x38bdf8);
    r.mesh.visible = true;
  }

  function spawnParticle(x, y, z, vx, vy, vz, life, sx, sy, sz, rgb, kind = 0) {
    if (!activePresetConfig.particlesEnabled) return;
    const p = particles[pCursor];
    pCursor = (pCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = life; p.maxLife = life;
    p.sx = sx; p.sy = sy; p.sz = sz;
    p.r = rgb[0]; p.g = rgb[1]; p.b = rgb[2];
    p.kind = kind;
  }

  function spawnBurst(x, y, z, rgb, count = 18) {
    if (!activePresetConfig.particlesEnabled) return;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.45;
      const spd = 5.0 + Math.random() * 9.5;
      spawnParticle(
        x, y, z,
        Math.cos(ang) * spd,
        2.6 + Math.random() * 6.2,
        Math.sin(ang) * spd,
        0.55 + Math.random() * 0.35,
        0.48, 0.48, 0.48,
        rgb,
        2
      );
    }
  }

  function getQualityDpr() {
    const cappedDeviceDpr = Math.min(window.devicePixelRatio || 1, 2);
    const baseDpr = computePresetPixelRatio(quality, cappedDeviceDpr);
    const tierCap = (quality === "dodo" || quality === "low") ? 1 : 2;
    const clampedDpr = Math.min(baseDpr, tierCap);
    if (isSoftwareGl) {
      return Math.min(clampedDpr, 0.55);
    }
    if (isTouchHighDpr) {
      // Cap high-DPI tablet Retina fillrate cleanly (1.35x max * adaptive scaler) for locked 60fps on iPad
      return Math.max(0.75, Math.min(clampedDpr, 1.35) * adaptiveDprScale);
    }
    return clampedDpr;
  }

  function applyPixelRatio() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = getQualityDpr();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    if (composer) {
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
      if (bloomPass) {
        // Keep UnrealBloomPass at half resolution (4x less Gaussian blur fillrate, creamier glow!)
        bloomPass.setSize(
          Math.max(1, Math.floor(w * dpr * 0.5)),
          Math.max(1, Math.floor(h * dpr * 0.5))
        );
      }
    }
  }

  // Pre-allocated RGB/filter tuples for zero GC inside requestAnimationFrame
  const _burstOrangeRgb = [1.0, 0.72, 0.22];
  const _sparkBrightRgb = [1.0, 0.74, 0.18];
  const _smokeRgb = [0.84, 0.87, 0.92];
  const _dustRgb = [0.64, 0.56, 0.44];
  const _draftRgb = [0.88, 0.96, 1.0];
  const _nitroRgb = [0.24, 0.92, 1.0];
  const _rainRgb = [0.72, 0.84, 0.98];
  const _sprayRgb = [0.76, 0.86, 0.96];
  const _exhaustFlameRgb = [1.0, 0.52, 0.14];
  const _snowRgb = [0.92, 0.97, 1.0];
  const _neonCyanEmberRgb = [0.22, 0.92, 1.0];
  const _neonPinkEmberRgb = [1.0, 0.28, 0.62];
  const CSS_FILTERS = [
    "",
    "contrast(1.1) saturate(1.12)",
    "hue-rotate(-14deg) saturate(1.45) contrast(1.12)",
    "sepia(0.28) saturate(1.32) contrast(1.06)",
    "grayscale(1) contrast(1.22)",
  ];

  let qualityDensityScale = activePresetConfig.densityScale;
  let chunkNearDistSq = 180 * 180;
  let chunkMidDistSq = activePresetConfig.chunkMidDist * activePresetConfig.chunkMidDist;
  let chunkCullDistSq = activePresetConfig.chunkCullDist * activePresetConfig.chunkCullDist;

  function updateWorldChunks(camX, camZ) {
    for (let i = 0; i < worldChunks.length; i++) {
      const c = worldChunks[i];
      const dx = c.cx - camX;
      const dz = c.cz - camZ;
      const d2 = dx * dx + dz * dz;
      const visible = d2 <= chunkCullDistSq;
      const midVisible = d2 <= chunkMidDistSq;
      const nearVisible = d2 <= chunkNearDistSq;

      let grassScale = 0;
      let shrubScale = 0;
      if (visible) {
        if (nearVisible) {
          grassScale = qualityDensityScale;
          shrubScale = qualityDensityScale;
        } else if (midVisible) {
          grassScale = qualityDensityScale * 0.48;
          shrubScale = qualityDensityScale * 0.65;
        } else {
          grassScale = qualityDensityScale * 0.14;
          shrubScale = qualityDensityScale * 0.28;
        }
      }

      if (c.grassMesh) {
        c.grassMesh.visible = grassScale > 0.01;
        c.grassMesh.count = Math.floor(c.grassMax * grassScale);
      }
      if (c.shrubMesh) {
        c.shrubMesh.visible = shrubScale > 0.01;
        c.shrubMesh.count = Math.floor(c.shrubMax * shrubScale);
      }
      for (let m = 0; m < c.midMeshes.length; m++) {
        c.midMeshes[m].visible = visible;
      }
      for (let m = 0; m < c.nearMeshes.length; m++) {
        c.nearMeshes[m].visible = midVisible;
      }
    }
  }

  function applyCarEmissiveScale(car, scale) {
    if (!car) return;
    const highTier = isHighTierPreset(quality);
    if (car.headMat) {
      car.headMat.toneMapped = true;
      const base = car.headMat.userData.baseEmissiveIntensity || 1.6;
      car.headMat.emissiveIntensity = highTier ? Math.min(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax, Math.max(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMin, base)) : (base * scale);
    }
    if (car.ringMat) {
      car.ringMat.toneMapped = true;
      const base = car.ringMat.userData.baseEmissiveIntensity || 1.55;
      car.ringMat.emissiveIntensity = highTier ? Math.min(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax, Math.max(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMin, base)) : (base * scale);
    }
    if (car.tailMat) {
      car.tailMat.toneMapped = true;
      const base = car.tailMat.userData.baseEmissiveIntensity || 1.45;
      car.tailMat.emissiveIntensity = highTier ? Math.min(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax, Math.max(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMin, base)) : (base * scale);
    }
  }

  function applyEmissiveCompensation(scale) {
    const highTier = isHighTierPreset(quality);
    for (let i = 0; i < glowMaterials.length; i++) {
      const mat = glowMaterials[i];
      if (!mat) continue;
      if (typeof mat.userData.baseEmissiveIntensity !== "number") {
        // Normalize gantry/trackside neon strips into ACES + selective-bloom safe 1.2-1.5 HDR range
        const rawBase = typeof mat.emissiveIntensity === "number" ? mat.emissiveIntensity : 1.35;
        mat.userData.baseEmissiveIntensity = Math.max(
          HIGH_TIER_LIGHTING_CONFIG.gantryEmissiveMin,
          Math.min(rawBase, HIGH_TIER_LIGHTING_CONFIG.gantryEmissiveMax)
        );
      }
      mat.toneMapped = true;
      if (highTier) {
        mat.emissiveIntensity = Math.max(
          HIGH_TIER_LIGHTING_CONFIG.gantryEmissiveMin,
          Math.min(HIGH_TIER_LIGHTING_CONFIG.gantryEmissiveMax, mat.userData.baseEmissiveIntensity)
        );
      } else {
        mat.emissiveIntensity = Math.min(mat.userData.baseEmissiveIntensity, 1.2) * scale;
      }
    }
    applyCarEmissiveScale(heroCar, scale);
    for (const c of rivalPool.values()) applyCarEmissiveScale(c, scale);
    for (const c of trafficPool.values()) applyCarEmissiveScale(c, scale);
    for (const c of remotePool.values()) applyCarEmissiveScale(c, scale);
  }

  function markShadowMaterialsDirty() {
    renderer.shadowMap.needsUpdate = true;
    scene.traverse((obj) => {
      if (!obj || !obj.isMesh || !obj.material) return;
      if (Array.isArray(obj.material)) {
        for (let i = 0; i < obj.material.length; i++) {
          if (obj.material[i]) obj.material[i].needsUpdate = true;
        }
      } else {
        obj.material.needsUpdate = true;
      }
    });
  }

  // Calibrated 5-Tier Graphics Preset Controller (DODO / LOW / MID / HIGH / ULTRA)
  function applyGraphicsPreset(nextPreset) {
    quality = normalizeGraphicsPreset(nextPreset || quality);
    const cfg = getGraphicsPresetConfig(quality);
    activePresetConfig = cfg;

    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.dataset.gfx = quality;
    }

    // 1. Core Tone Mapping & Global IBL
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const targetExposure = typeof cfg.toneMappingExposure === "number"
      ? cfg.toneMappingExposure
      : GLOBAL_LIGHTING_CONFIG.toneMappingExposure;
    renderer.toneMappingExposure = clampToneMappingExposure(targetExposure, targetExposure);
    tuning.toneMappingExposure = targetExposure;
    scene.environmentIntensity = typeof cfg.envMapIntensity === "number"
      ? cfg.envMapIntensity
      : (typeof cfg.environmentIntensity === "number"
        ? cfg.environmentIntensity
        : GLOBAL_LIGHTING_CONFIG.environmentIntensity);
    scene.fog = cfg.fogEnabled === false ? null : fog;

    const highTier = isHighTierPreset(quality);
    skyUniforms.uHighTier.value = highTier ? 1.0 : 0.0;
    if (envSkyMat && envSkyMat.uniforms && envSkyMat.uniforms.uHighTier) {
      envSkyMat.uniforms.uHighTier.value = highTier ? 1.0 : 0.0;
    }
    roadHighTierUniform.value = highTier ? 1.0 : 0.0;

    if (quality === "dodo") {
      scene.environment = null;
      activeEnvKey = "";
      disposeEnvCache();
    }

    // Global Hemisphere Base Fill — calibrated twilight contrast on MID/HIGH/ULTRA; DODO/LOW untouched
    if (lastRenderedMode === "title") {
      hemiLight.color.setHex(0x4a90e2);
      hemiLight.groundColor.setHex(0x0a192f);
      hemiLight.intensity = highTier ? 0.48 : 0.78;
    } else if (highTier) {
      hemiLight.color.setHex(HIGH_TIER_LIGHTING_CONFIG.hemiSkyColor);
      hemiLight.groundColor.setHex(HIGH_TIER_LIGHTING_CONFIG.hemiGroundColor);
      hemiLight.intensity = HIGH_TIER_LIGHTING_CONFIG.hemiIntensity;
      fog.color.setHex(HIGH_TIER_LIGHTING_CONFIG.fogColor);
      fog.density = computeFogDensity(quality, 0, cameraInTunnelOrBridge);
    } else {
      hemiLight.color.setHex(GLOBAL_LIGHTING_CONFIG.hemiSkyColor);
      hemiLight.groundColor.setHex(GLOBAL_LIGHTING_CONFIG.hemiGroundColor);
      hemiLight.intensity = GLOBAL_LIGHTING_CONFIG.hemiIntensity;
    }
    hemiLight.visible = true;

    // 2. Shadow Map & Primary DirectionalLight Calibration (always dispose stale shadow FBO on type/size/enable change)
    const prevShadowsEnabled = renderer.shadowMap.enabled;
    const prevShadowSize = sunLight.shadow.mapSize.x;
    const prevShadowType = renderer.shadowMap.type;
    const nextShadowType = THREE.PCFSoftShadowMap;
    const effectiveShadowMapSize = (isTouchHighDpr && cfg.shadowMapSize > 1024) ? 1024 : cfg.shadowMapSize;
    const effectiveShadowRadius = isTouchHighDpr ? Math.min(2.2, cfg.shadowRadius) : cfg.shadowRadius;
    renderer.shadowMap.enabled = cfg.shadowsEnabled;

    const shadowChanged =
      prevShadowsEnabled !== cfg.shadowsEnabled ||
      (cfg.shadowsEnabled && (prevShadowSize !== effectiveShadowMapSize || prevShadowType !== nextShadowType));

    if (shadowChanged && sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }

    if (cfg.shadowsEnabled) {
      renderer.shadowMap.type = nextShadowType;
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(effectiveShadowMapSize, effectiveShadowMapSize);
      sunLight.shadow.bias = typeof cfg.shadowBias === "number" ? cfg.shadowBias : -0.0004;
      sunLight.shadow.normalBias = typeof cfg.shadowNormalBias === "number" ? cfg.shadowNormalBias : 0.025;
      sunLight.shadow.radius = effectiveShadowRadius;
      const SHADOW_FRUSTUM = typeof cfg.shadowFrustumTrack === "number"
        ? cfg.shadowFrustumTrack
        : GLOBAL_LIGHTING_CONFIG.shadowFrustumTrack;
      sunLight.shadow.camera.left = -SHADOW_FRUSTUM;
      sunLight.shadow.camera.right = SHADOW_FRUSTUM;
      sunLight.shadow.camera.top = SHADOW_FRUSTUM;
      sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM;
      sunLight.shadow.camera.updateProjectionMatrix();
    } else {
      sunLight.castShadow = false;
    }
    sunLight.intensity = cfg.directionalIntensity;
    tuning.shadowSoftness = effectiveShadowRadius;
    garageShadowDirty = true;
    renderer.shadowMap.needsUpdate = true;

    if (shadowChanged) {
      markShadowMaterialsDirty();
    }

    // 3. Post-Processing Pipeline (Disabled on DODO/LOW; HDR UnrealBloomPass + OutputPass on MID/HIGH/ULTRA)
    renderer.setRenderTarget(null);
    if (cfg.composerEnabled) {
      composerFailed = false;
      if (bloomPass) {
        bloomPass.enabled = Boolean(cfg.bloom.enabled);
        bloomPass.threshold = cfg.bloom.threshold;
        bloomPass.strength = cfg.bloom.strength;
        bloomPass.radius = cfg.bloom.radius;
      }
      if (outputPass) {
        outputPass.enabled = true;
      }
    } else {
      if (bloomPass) {
        bloomPass.enabled = false;
      }
      if (outputPass) {
        outputPass.enabled = false;
      }
    }
    tuning.bloomStrength = cfg.bloom.strength;

    // 4. Secondary Rim/Accent PointLights (visibility set once per preset/mode — intensity modulated per-frame to avoid shader stalls!)
    heroBrakeGlowLight.visible = false;
    heroBrakeGlowLight.intensity = 0;
    if (!cfg.accentPointLights) {
      heroUnderglowLight.visible = quality !== "dodo" && lastRenderedMode !== "title";
      heroUnderglowLight.intensity = 0;
      if (quality === "dodo" || quality === "low") {
        heroNitroLight.visible = false;
        heroNitroLight.intensity = 0;
      } else {
        heroNitroLight.visible = lastRenderedMode !== "title" && (cfg.nitroFxLevel || 0) >= 2;
        heroNitroLight.intensity = 0;
      }
      for (let i = 0; i < lampPointLights.length; i++) {
        lampPointLights[i].visible = false;
        lampPointLights[i].intensity = 0;
      }
    } else {
      heroUnderglowLight.visible = lastRenderedMode !== "title";
      heroNitroLight.visible = lastRenderedMode !== "title";
      for (let i = 0; i < lampPointLights.length; i++) {
        lampPointLights[i].visible = lastRenderedMode !== "title";
      }
    }
    if (!cfg.particlesEnabled) {
      for (let i = 0; i < MAX_PARTICLES; i++) particles[i].active = false;
      particleInstanced.count = 0;
      for (let i = 0; i < MAX_NITRO_SPARKS; i++) nitroSparks[i].active = false;
      nitroSparkInstanced.count = 0;
      for (let i = 0; i < MAX_SPARK_STREAKS; i++) sparkStreaks[i].active = false;
      sparkStreakInstanced.count = 0;
      sparkStreakInstanced.visible = false;
      for (let i = 0; i < MAX_SHOCK_RINGS; i++) {
        shockRingPool[i].active = false;
        shockRingPool[i].mesh.visible = false;
      }
    }
    if (!cfg.brakeRotorGlow && customGlbState.brakeRotorMeshes.length > 0) {
      for (let i = 0; i < customGlbState.brakeRotorMeshes.length; i++) {
        customGlbState.brakeRotorMeshes[i].visible = false;
      }
    }
    roadWetReflectUniform.value = typeof cfg.wetReflections === "number" ? cfg.wetReflections : 0.0;

    // 5. Sync 3D Garage Showroom & Emissive Compensation
    garageShowroom.applyGraphicsPreset(cfg);
    applyEmissiveCompensation(cfg.emissiveScale);

    // 6. Camera Draw Distance, Chunk Density & Pixel Ratio
    camera.far = cfg.cameraFar;
    qualityDensityScale = cfg.densityScale;
    chunkCullDistSq = cfg.chunkCullDist * cfg.chunkCullDist;
    chunkMidDistSq = cfg.chunkMidDist * cfg.chunkMidDist;
    updateWorldChunks(camPos[0], camPos[2]);
    camera.updateProjectionMatrix();
    applyPixelRatio();
    return quality;
  }

  function applyQualitySettings() {
    return applyGraphicsPreset(quality);
  }

  function setQuality(nextQ) {
    const raw = String(nextQ || "").trim().toLowerCase();
    if (raw !== "dodo" && raw !== "low" && raw !== "mid" && raw !== "medium" && raw !== "high" && raw !== "ultra") {
      return quality;
    }
    return applyGraphicsPreset(raw);
  }

  function getQuality() {
    return quality;
  }

  // Camera & Runtime Visual State (Silky damped chase rig — zero high-frequency jitter)
  const camPos = [0, 4.2, -10];
  const camWorldSmooth = [0, 4.2, -10];
  const camLookSmooth = [0, 1.2, 10];
  let camWorldInit = false;
  let camYaw = null;
  let camDriftOrbit = 0;
  let camRollSmooth = 0;
  let camSpeedPull = 0;
  let camHeightSmooth = null;
  let orbitAngle = 0.55;
  let engineLookBackWasActive = false;
  let particleEmitAccum = 0;
  let wheelSpinAngle = 0;
  let brakeHeat = 0;
  let prevTrauma = 0;
  let elapsedSec = 0;

  // Zero-allocation 3D Wreck Debris Shard Pool (InstancedMesh)
  const DEBRIS_MAX = 72;
  const debrisGeo = new THREE.BoxGeometry(0.46, 0.11, 0.36);
  const debrisMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0.72,
    roughness: 0.34,
  });
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, DEBRIS_MAX);
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  debrisMesh.frustumCulled = false;
  scene.add(debrisMesh);

  const debrisPos = new Float32Array(DEBRIS_MAX * 3);
  const debrisVel = new Float32Array(DEBRIS_MAX * 3);
  const debrisRot = new Float32Array(DEBRIS_MAX * 3);
  const debrisSpin = new Float32Array(DEBRIS_MAX * 3);
  const debrisScale = new Float32Array(DEBRIS_MAX);
  const debrisLife = new Float32Array(DEBRIS_MAX);
  const debrisMaxLife = new Float32Array(DEBRIS_MAX);
  const debrisFloorY = new Float32Array(DEBRIS_MAX);
  let debrisCursor = 0;
  const _debrisEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const _debrisM4 = new THREE.Matrix4();
  const _debrisV1 = new THREE.Vector3();
  const _debrisV2 = new THREE.Vector3();
  const _debrisQ1 = new THREE.Quaternion();
  const _debrisC1 = new THREE.Color();
  const _wreckSmokeRgb = [0.14, 0.15, 0.17];
  const _wreckFireRgb = [1.0, 0.42, 0.10];

  for (let i = 0; i < DEBRIS_MAX; i++) {
    _debrisM4.makeScale(0, 0, 0);
    debrisMesh.setMatrixAt(i, _debrisM4);
    debrisMesh.setColorAt(i, _debrisC1.setHex(0x64748b));
  }
  debrisMesh.instanceMatrix.needsUpdate = true;
  if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;

  function spawnDebrisShards(x, y, z, baseVx, baseVz, colorHex, count, spdMin, spdMax) {
    if (!activePresetConfig.particlesEnabled) return;
    const floorY = (Number(y) || 0.7) - 0.68;
    const total = count || 12;
    for (let i = 0; i < total; i++) {
      const idx = debrisCursor;
      debrisCursor = (debrisCursor + 1) % DEBRIS_MAX;
      const i3 = idx * 3;
      const ang = (i / total) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const spd = spdMin + Math.random() * (spdMax - spdMin);
      debrisPos[i3] = x + (Math.random() - 0.5) * 1.4;
      debrisPos[i3 + 1] = y + 0.18 + Math.random() * 0.78;
      debrisPos[i3 + 2] = z + (Math.random() - 0.5) * 1.4;
      debrisVel[i3] = baseVx * 0.48 + Math.cos(ang) * spd;
      debrisVel[i3 + 1] = 3.6 + Math.random() * 6.8;
      debrisVel[i3 + 2] = baseVz * 0.48 + Math.sin(ang) * spd;
      debrisRot[i3] = Math.random() * 6.28;
      debrisRot[i3 + 1] = Math.random() * 6.28;
      debrisRot[i3 + 2] = Math.random() * 6.28;
      debrisSpin[i3] = (Math.random() - 0.5) * 15;
      debrisSpin[i3 + 1] = (Math.random() - 0.5) * 15;
      debrisSpin[i3 + 2] = (Math.random() - 0.5) * 15;
      debrisScale[idx] = 0.48 + Math.random() * 1.05;
      debrisMaxLife[idx] = 1.5 + Math.random() * 1.25;
      debrisLife[idx] = debrisMaxLife[idx];
      debrisFloorY[idx] = floorY;
      if (i % 3 === 0) {
        _debrisC1.setHex(0x1e293b);
      } else if (i % 4 === 0) {
        _debrisC1.setHex(0x94a3b8);
      } else if (i % 7 === 0) {
        _debrisC1.setHex(0xf97316);
      } else {
        _debrisC1.set(colorHex || "#ef4444");
      }
      debrisMesh.setColorAt(idx, _debrisC1);
    }
    if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
  }

  function spawnCollisionSparks(x, y, z, vx, vz, intensity, colorHex) {
    const sev = Math.max(0.25, Math.min(1.5, Number(intensity) || 0.7));
    const baseVx = Number(vx) || 0;
    const baseVz = Number(vz) || 0;
    const sparkCount = Math.round(10 + sev * 16);
    for (let s = 0; s < sparkCount; s++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * (9.0 + sev * 5.0);
      spawnParticle(
        x + (Math.random() - 0.5) * 0.9,
        y + (Math.random() - 0.3) * 0.45,
        z + (Math.random() - 0.5) * 0.9,
        baseVx * 0.25 + Math.cos(ang) * spd,
        1.8 + Math.random() * 4.2 * sev,
        baseVz * 0.25 + Math.sin(ang) * spd,
        0.24 + Math.random() * 0.20,
        0.22, 0.22, 0.22,
        s % 3 === 0 ? _wreckFireRgb : _sparkBrightRgb,
        2
      );
    }
    if (sev >= 0.55) {
      spawnDebrisShards(x, y, z, baseVx, baseVz, colorHex, Math.round(3 + sev * 4), 3.5, 8.5);
    }
  }

  function spawnWreckExplosion(x, y, z, vx, vz, colorHex) {
    const baseVx = Number(vx) || 0;
    const baseVz = Number(vz) || 0;
    spawnDebrisShards(x, y, z, baseVx, baseVz, colorHex, 20, 5.2, 15.0);

    // Fiery impact sparks + bright spark spray + dark debris smoke burst
    spawnBurst(x, y + 0.3, z, _wreckFireRgb, 22);
    spawnCollisionSparks(x, y + 0.25, z, baseVx, baseVz, 1.35, colorHex);
    for (let s = 0; s < 10; s++) {
      spawnParticle(
        x + (Math.random() - 0.5) * 1.8,
        y + 0.4 + Math.random() * 0.7,
        z + (Math.random() - 0.5) * 1.8,
        baseVx * 0.25 + (Math.random() - 0.5) * 3.4,
        1.8 + Math.random() * 2.8,
        baseVz * 0.25 + (Math.random() - 0.5) * 3.4,
        1.05 + Math.random() * 0.75,
        0.92, 0.92, 0.92,
        _wreckSmokeRgb,
        0
      );
    }
  }

  function stepDebris(dt) {
    let anyActive = false;
    for (let i = 0; i < DEBRIS_MAX; i++) {
      if (debrisLife[i] <= 0) continue;
      anyActive = true;
      debrisLife[i] -= dt;
      if (debrisLife[i] <= 0) {
        _debrisM4.makeScale(0, 0, 0);
        debrisMesh.setMatrixAt(i, _debrisM4);
        continue;
      }
      const i3 = i * 3;
      debrisVel[i3 + 1] -= 19.5 * dt;
      debrisPos[i3] += debrisVel[i3] * dt;
      debrisPos[i3 + 1] += debrisVel[i3 + 1] * dt;
      debrisPos[i3 + 2] += debrisVel[i3 + 2] * dt;

      const fy = debrisFloorY[i];
      if (debrisPos[i3 + 1] < fy + 0.08) {
        debrisPos[i3 + 1] = fy + 0.08;
        debrisVel[i3 + 1] = Math.abs(debrisVel[i3 + 1]) > 1.8 ? -debrisVel[i3 + 1] * 0.36 : 0;
        debrisVel[i3] *= 0.84;
        debrisVel[i3 + 2] *= 0.84;
        debrisSpin[i3] *= 0.78;
        debrisSpin[i3 + 1] *= 0.78;
        debrisSpin[i3 + 2] *= 0.78;
      }

      debrisRot[i3] += debrisSpin[i3] * dt;
      debrisRot[i3 + 1] += debrisSpin[i3 + 1] * dt;
      debrisRot[i3 + 2] += debrisSpin[i3 + 2] * dt;

      const fade = Math.min(1, debrisLife[i] / Math.max(0.25, debrisMaxLife[i] * 0.35));
      const sc = debrisScale[i] * fade;
      const sx = sc * (0.75 + (i % 3) * 0.35);
      const sy = sc * (0.45 + ((i + 1) % 2) * 0.35);
      const sz = sc * (0.8 + ((i + 2) % 3) * 0.25);
      _debrisV1.set(debrisPos[i3], debrisPos[i3 + 1], debrisPos[i3 + 2]);
      _debrisEuler.set(debrisRot[i3], debrisRot[i3 + 1], debrisRot[i3 + 2]);
      _debrisQ1.setFromEuler(_debrisEuler);
      _debrisV2.set(sx, sy, sz);
      _debrisM4.compose(_debrisV1, _debrisQ1, _debrisV2);
      debrisMesh.setMatrixAt(i, _debrisM4);
    }
    if (anyActive) {
      debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // Load initial circuit & track key cache + background WebGL2 shader pre-warmer
  let activeTrack = initialTrack;
  let loadedTrackKey = (initialTrack && initialTrack.key) || "";
  let trackShadersWarmedKey = "";
  let pendingWarmTimer = null;
  loadTrack(initialTrack);

  function warmTrackShaders(todKey, weatherKey) {
    if (isSoftwareGl) return false;
    const warmSig = `${loadedTrackKey}:${quality}:${todKey || "dusk"}:${weatherKey || "clear"}`;
    if (trackShadersWarmedKey === warmSig) return false;
    try {
      const prevWorldVis = worldGroup.visible;
      const prevSkyVis = skyDome.visible;
      const prevSunVis = sunLight.visible;
      const prevGarageVis = garageShowroom.root.visible;
      const prevEnv = scene.environment;
      const prevBg = scene.background;
      const prevEnvKey = activeEnvKey;

      const tKey = todKey && worldModel.timePresets && worldModel.timePresets[todKey] ? todKey : "dusk";
      const wKey = weatherKey === "rain" ? "rain" : "clear";
      const todObj = (worldModel.timePresets && worldModel.timePresets[tKey]) || initialTodPreset;
      ensureEnvironment(tKey, wKey, todObj);

      garageShowroom.setVisible(false);
      worldGroup.visible = true;
      skyDome.visible = true;
      sunLight.visible = true;
      renderer.compile(scene, camera);

      garageShowroom.setVisible(prevGarageVis);
      worldGroup.visible = prevWorldVis;
      skyDome.visible = prevSkyVis;
      sunLight.visible = prevSunVis;
      scene.environment = prevEnv;
      scene.background = prevBg;
      activeEnvKey = prevEnvKey;
      trackShadersWarmedKey = warmSig;
      return true;
    } catch (_warmErr) {
      return false;
    }
  }

  function scheduleIdleTrackWarmup() {
    if (pendingWarmTimer) {
      clearTimeout(pendingWarmTimer);
      pendingWarmTimer = null;
    }
    const runWarm = () => {
      pendingWarmTimer = null;
      warmTrackShaders("dusk", "clear");
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      pendingWarmTimer = setTimeout(() => {
        window.requestIdleCallback(runWarm, { timeout: 1200 });
      }, 420);
    } else {
      pendingWarmTimer = setTimeout(runWarm, 480);
    }
  }
  scheduleIdleTrackWarmup();

  function resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    applyPixelRatio();
  }
  window.addEventListener("resize", resize);
  resize();

  function stepParticles(state, dt) {
    const { player, mode, weather } = state;
    const fx = Math.sin(player.yaw);
    const fz = Math.cos(player.yaw);
    const rx = -fz;
    const rz = fx;
    particleEmitAccum += dt;

    // Step 3D tumbling wreck debris shards
    stepDebris(dt);

    // Collision spark burst when camera trauma spikes (scaled by preset sparkBudget)
    const sparkBudget = activePresetConfig.sparkBudget || 0;
    const trauma = player.cameraTrauma || 0;
    if (mode === "playing" && trauma - prevTrauma > 0.22 && sparkBudget > 0) {
      const burstCnt = Math.max(4, Math.round(14 * sparkBudget));
      spawnBurst(player.x, player.y + 0.55, player.z, _burstOrangeRgb, burstCnt);
      const streakCnt = Math.max(4, Math.round(16 * sparkBudget));
      for (let s = 0; s < streakCnt; s++) {
        const ang = (s / streakCnt) * Math.PI * 2 + Math.random() * 0.4;
        const spd = 7.5 + Math.random() * 12.0;
        spawnSparkStreak(
          player.x + (Math.random() - 0.5) * 0.9,
          player.y + 0.45 + Math.random() * 0.35,
          player.z + (Math.random() - 0.5) * 0.9,
          Math.cos(ang) * spd - fx * 3.5,
          2.6 + Math.random() * 5.8,
          Math.sin(ang) * spd - fz * 3.5,
          0.32 + Math.random() * 0.24,
          player.y + 0.03,
          0.9 + Math.random() * 0.7,
          false
        );
      }
    }
    prevTrauma = trauma;

    if (mode === "playing" && particleEmitAccum >= 0.025) {
      particleEmitAccum = 0;
      const offRoad = activeTrack && Math.abs(player.lateralOffset || 0) > (activeTrack.ROAD_HALF_WIDTH - 0.35);

      // Engine smoke & sparks rising from damaged or wrecked player, AI rival, and traffic cars
      if (player.wrecked || (player.damage || 0) > 0.55) {
        spawnParticle(
          player.x + fx * 1.15 + (Math.random() - 0.5) * 0.5,
          player.y + 0.75,
          player.z + fz * 1.15 + (Math.random() - 0.5) * 0.5,
          (Math.random() - 0.5) * 1.2,
          1.8 + Math.random() * 1.6,
          (Math.random() - 0.5) * 1.2,
          player.wrecked ? 0.85 : 0.55,
          0.58, 0.58, 0.58,
          _wreckSmokeRgb,
          0
        );
        if (player.wrecked && Math.random() < 0.55) {
          spawnParticle(
            player.x + (Math.random() - 0.5) * 1.1,
            player.y + 0.45,
            player.z + (Math.random() - 0.5) * 1.1,
            (Math.random() - 0.5) * 4.5,
            2.4 + Math.random() * 3.0,
            (Math.random() - 0.5) * 4.5,
            0.28,
            0.22, 0.22, 0.22,
            _wreckFireRgb,
            2
          );
        }
        if (player.wrecked && player.wreckScraping) {
          for (let s = 0; s < 3; s++) {
            spawnParticle(
              player.x + (Math.random() - 0.5) * 1.3,
              player.y + 0.14,
              player.z + (Math.random() - 0.5) * 1.3,
              -player.vx * 0.35 + (Math.random() - 0.5) * 5.2,
              1.4 + Math.random() * 3.2,
              -player.vz * 0.35 + (Math.random() - 0.5) * 5.2,
              0.22 + Math.random() * 0.14,
              0.20, 0.20, 0.20,
              _sparkBrightRgb,
              2
            );
          }
        }
      }
      const wRivals = state.rivals;
      if (wRivals) {
        for (let ri = 0; ri < wRivals.length; ri++) {
          const wr = wRivals[ri];
          if (wr.wrecked && Math.random() < 0.72) {
            spawnParticle(
              wr.x + (Math.random() - 0.5) * 0.7,
              wr.y + 0.55,
              wr.z + (Math.random() - 0.5) * 0.7,
              (Math.random() - 0.5) * 1.4,
              2.0 + Math.random() * 1.6,
              (Math.random() - 0.5) * 1.4,
              0.78,
              0.56, 0.56, 0.56,
              _wreckSmokeRgb,
              0
            );
            if (wr.wreckScraping) {
              spawnParticle(
                wr.x + (Math.random() - 0.5) * 1.1,
                wr.y + 0.16,
                wr.z + (Math.random() - 0.5) * 1.1,
                -(wr.vx || 0) * 0.3 + (Math.random() - 0.5) * 4.5,
                1.4 + Math.random() * 2.8,
                -(wr.vz || 0) * 0.3 + (Math.random() - 0.5) * 4.5,
                0.24,
                0.20, 0.20, 0.20,
                _sparkBrightRgb,
                2
              );
            }
          }
        }
      }
      const wTraffic = state.traffic;
      if (wTraffic) {
        for (let ti = 0; ti < wTraffic.length; ti++) {
          const wt = wTraffic[ti];
          if (wt.wrecked && Math.random() < 0.72) {
            spawnParticle(
              wt.x + (Math.random() - 0.5) * 0.7,
              wt.y + 0.55,
              wt.z + (Math.random() - 0.5) * 0.7,
              (Math.random() - 0.5) * 1.4,
              2.0 + Math.random() * 1.6,
              (Math.random() - 0.5) * 1.4,
              0.78,
              0.56, 0.56, 0.56,
              _wreckSmokeRgb,
              0
            );
            if (wt.wreckScraping) {
              spawnParticle(
                wt.x + (Math.random() - 0.5) * 1.1,
                wt.y + 0.16,
                wt.z + (Math.random() - 0.5) * 1.1,
                -(wt.vx || 0) * 0.3 + (Math.random() - 0.5) * 4.5,
                1.4 + Math.random() * 2.8,
                -(wt.vz || 0) * 0.3 + (Math.random() - 0.5) * 4.5,
                0.24,
                0.20, 0.20, 0.20,
                _sparkBrightRgb,
                2
              );
            }
          }
        }
      }

      // Continuous velocity-aligned metallic sparks spraying & bouncing off the car side while rubbing a guardrail
      if (player.railRubbing && player.speedKmh > 12 && !player.airborne && sparkBudget > 0) {
        const rubSide = player.railRubSide || 1;
        const speedMult = Math.min(1.6, 0.55 + player.speedKmh / 140);
        const streakCount = Math.max(1, Math.round((player.speedKmh > 90 ? 5 : 3) * sparkBudget));
        for (let s = 0; s < streakCount; s++) {
          const alongOff = (Math.random() - 0.32) * 2.3;
          const sx = player.x + fx * alongOff + rx * rubSide * 0.99;
          const sy = player.y + 0.52 + (Math.random() - 0.5) * 0.26;
          const sz = player.z + fz * alongOff + rz * rubSide * 0.99;
          const backSpd = (8.5 + Math.random() * 14.5) * speedMult;
          const outSpd = (1.6 + Math.random() * 4.2);
          spawnSparkStreak(
            sx, sy, sz,
            -fx * backSpd - rx * rubSide * outSpd + (Math.random() - 0.5) * 1.8,
            1.4 + Math.random() * 4.2,
            -fz * backSpd - rz * rubSide * outSpd + (Math.random() - 0.5) * 1.8,
            0.28 + Math.random() * 0.26,
            player.y + 0.03,
            0.95 + Math.random() * 0.85,
            false
          );
          if (s < 2) {
            spawnParticle(
              sx, sy, sz,
              -fx * (6 + Math.random() * 8) - rx * rubSide * (1.0 + Math.random() * 2.0),
              1.1 + Math.random() * 2.2,
              -fz * (6 + Math.random() * 8) - rz * rubSide * (1.0 + Math.random() * 2.0),
              0.18 + Math.random() * 0.14,
              0.20, 0.20, 0.20,
              _sparkBrightRgb,
              2
            );
          }
        }
      }

      // Drift & wheel-slip tire smoke + persistent rubber skid decals (dry) OR wet tire spray plumes (rain)
      const maxSlip = player.tireSlip ? Math.max(player.tireSlip[0], player.tireSlip[1], player.tireSlip[2], player.tireSlip[3]) : 0;
      const slipSmokeActive = !player.airborne && (
        (player.speedKmh > 30 && player.driftAngleDeg > 11) ||
        (player.speedKmh > 12 && maxSlip > 0.24)
      );
      if (slipSmokeActive && weather !== "rain") {
        const smokeScale = 0.85 + Math.min(0.75, maxSlip * 0.80);
        for (const side of [-0.95, 0.95]) {
          spawnParticle(
            player.x - fx * 1.45 + rx * side,
            player.y + 0.30,
            player.z - fz * 1.45 + rz * side,
            (Math.random() - 0.5) * 1.8,
            1.25 + Math.random() * 0.95,
            (Math.random() - 0.5) * 1.8,
            0.62,
            smokeScale, smokeScale, smokeScale,
            _smokeRgb,
            0
          );
        }
        skidEmitAccum += 0.025;
        if (skidEmitAccum >= 0.05) {
          skidEmitAccum = 0;
          for (const side of [-0.95, 0.95]) {
            pushSkidDecal(player.x - fx * 1.42 + rx * side, player.y, player.z - fz * 1.42 + rz * side, player.yaw);
          }
        }
      }

      // Glowing Velocity-Aligned Drift Sparks spraying & bouncing from rear wheels/underbody during high-angle drifts
      if (!player.airborne && player.speedKmh > 42 && (player.driftAngleDeg > 13 || player.driftActive) && sparkBudget > 0) {
        const driftStreaks = Math.max(1, Math.round(2.4 * sparkBudget));
        const isNitroDrift = Boolean(player.nitroActive);
        for (const side of [-0.96, 0.96]) {
          for (let ds = 0; ds < driftStreaks; ds++) {
            const sx = player.x - fx * 1.46 + rx * side;
            const sy = player.y + 0.14;
            const sz = player.z - fz * 1.46 + rz * side;
            spawnSparkStreak(
              sx, sy, sz,
              -fx * (8 + Math.random() * 11) + rx * side * (1.2 + Math.random() * 2.8),
              1.3 + Math.random() * 3.1,
              -fz * (8 + Math.random() * 11) + rz * side * (1.2 + Math.random() * 2.8),
              0.24 + Math.random() * 0.20,
              player.y + 0.03,
              0.78 + Math.random() * 0.65,
              isNitroDrift && ds === 0
            );
          }
        }
      }

      // Wet rain tire spray plumes + high-speed diffuser rooster-tail mist scaled by weatherParticleBudget
      const weatherBudget = activePresetConfig.weatherParticleBudget || 0;
      if (weather === "rain" && weatherBudget > 0 && player.speedKmh > 26 && !player.airborne) {
        const speedFrac = Math.min(1.0, (player.speedKmh - 26) / 180);
        const sprayScale = (0.55 + speedFrac * 0.85 + maxSlip * 0.45) * (0.75 + weatherBudget * 0.28);
        for (const side of [-0.95, 0.95]) {
          spawnParticle(
            player.x - fx * 1.52 + rx * side,
            player.y + 0.28,
            player.z - fz * 1.52 + rz * side,
            -fx * (3.5 + speedFrac * 7.5) + (Math.random() - 0.5) * 1.8,
            1.1 + speedFrac * 1.6 + Math.random() * 0.7,
            -fz * (3.5 + speedFrac * 7.5) + (Math.random() - 0.5) * 1.8,
            0.42 + speedFrac * 0.22,
            sprayScale, sprayScale, sprayScale,
            _sprayRgb,
            0
          );
        }
        // High-speed central diffuser water rooster tail on HIGH / ULTRA
        if (weatherBudget >= 0.9 && player.speedKmh > 110) {
          spawnParticle(
            player.x - fx * 2.25 + (Math.random() - 0.5) * 0.55,
            player.y + 0.34,
            player.z - fz * 2.25 + (Math.random() - 0.5) * 0.55,
            -fx * (5.5 + speedFrac * 8.0) + (Math.random() - 0.5) * 1.4,
            1.4 + speedFrac * 1.8,
            -fz * (5.5 + speedFrac * 8.0) + (Math.random() - 0.5) * 1.4,
            0.36 + speedFrac * 0.18,
            sprayScale * 1.15, sprayScale * 1.05, sprayScale * 1.15,
            _sprayRgb,
            0
          );
        }
      }

      // Phase 5 — Off-road earthy dust puffs from rear wheels
      if (offRoad && player.speedKmh > 25 && !player.airborne) {
        for (const side of [-0.92, 0.92]) {
          spawnParticle(
            player.x - fx * 1.55 + rx * side,
            player.y + 0.24,
            player.z - fz * 1.55 + rz * side,
            (Math.random() - 0.5) * 2.1,
            0.85 + Math.random() * 1.1,
            (Math.random() - 0.5) * 2.1,
            0.62,
            1.15, 1.15, 1.15,
            _dustRgb,
            0
          );
        }
      }

      // Slipstream aero streaks
      if (player.draftFactor > 0.25 && player.speedKmh > 90) {
        for (const side of [-1.12, 1.12]) {
          spawnParticle(
            player.x + fx * 1.2 + rx * side,
            player.y + 0.88,
            player.z + fz * 1.2 + rz * side,
            -fx * 18,
            0.05,
            -fz * 18,
            0.14,
            0.18, 0.72, 0.18,
            _draftRgb,
            1
          );
        }
      }

      // Volumetric Ionized Nitro Exhaust Sparks & Gear-Shift Backfire Embers from Active Car Exhaust Ports
      if (player.nitroActive || (player.shiftFlameTimer || 0) > 0) {
        const isNitroJet = Boolean(player.nitroActive);
        const isShock = isNitroJet && (player.nitroShockwave || 0) > 0.15;
        const ports = (heroCar && heroCar.activeExhaustPorts && heroCar.activeExhaustPorts.length > 0)
          ? heroCar.activeExhaustPorts
          : [[-0.44, 0.27, -2.14, 1.0], [0.44, 0.27, -2.14, 1.0]];
        const count = Math.min(4, ports.length);
        for (let pi = 0; pi < count; pi++) {
          const pt = ports[pi];
          const wx = player.x + pt[0] * fz + pt[2] * fx;
          const wy = player.y + pt[1];
          const wz = player.z - pt[0] * fx + pt[2] * fz;
          const jetSpd = isNitroJet ? (isShock ? 24 : 18) : 10;
          const spreadX = (Math.random() - 0.5) * (isNitroJet ? 2.1 : 1.4);
          const spreadZ = (Math.random() - 0.5) * (isNitroJet ? 2.1 : 1.4);
          spawnNitroSpark(
            wx,
            wy,
            wz,
            -fx * jetSpd + spreadX,
            0.22 + Math.random() * 0.45,
            -fz * jetSpd + spreadZ,
            isNitroJet ? (0.16 + Math.random() * 0.08) : 0.12,
            isNitroJet ? 0.22 : 0.18,
            isNitroJet ? 0.44 : 0.26,
            isNitroJet ? (isShock ? _burstOrangeRgb : _nitroRgb) : _exhaustFlameRgb
          );
          if (isNitroJet && Math.random() < 0.72) {
            spawnNitroSpark(
              wx - fx * 0.35,
              wy + (Math.random() - 0.5) * 0.08,
              wz - fz * 0.35,
              -fx * (jetSpd * 0.65) + (Math.random() - 0.5) * 1.4,
              0.15 + Math.random() * 0.35,
              -fz * (jetSpd * 0.65) + (Math.random() - 0.5) * 1.4,
              0.22 + Math.random() * 0.08,
              0.11,
              0.11,
              _draftRgb
            );
          }
          spawnParticle(
            wx - fx * 0.22,
            wy,
            wz - fz * 0.22,
            -fx * (isNitroJet ? 12 : 8) + (Math.random() - 0.5) * 0.9,
            0.14 + Math.random() * 0.22,
            -fz * (isNitroJet ? 12 : 8) + (Math.random() - 0.5) * 0.9,
            isNitroJet ? 0.15 : 0.11,
            isNitroJet ? 0.30 : 0.22, isNitroJet ? 0.42 : 0.28, isNitroJet ? 0.30 : 0.22,
            isNitroJet ? _nitroRgb : _exhaustFlameRgb,
            1
          );
        }
      }
    }

    // Session 12 & 15 — Preset-Scaled Biome Weather & Atmospheric Particles (0 on DODO, disabled outdoors inside tunnels)
    const weatherBudgetFrame = activePresetConfig.weatherParticleBudget || 0;
    const playerInTunnelNow = Boolean(player && player.inTunnel);
    if (weatherBudgetFrame > 0 && mode !== "title" && !playerInTunnelNow) {
      const biomeKey = activeTrack ? activeTrack.key : "iceland";
      if (weather === "rain") {
        const baseDrops = isSoftwareGl ? 4.5 : 8.5;
        const drops = Math.max(1, Math.round(baseDrops * weatherBudgetFrame));
        const forwardBiasX = fx * Math.min(14, (player.speedKmh || 0) * 0.08);
        const forwardBiasZ = fz * Math.min(14, (player.speedKmh || 0) * 0.08);
        for (let k = 0; k < drops; k++) {
          spawnParticle(
            camPos[0] + forwardBiasX + (Math.random() - 0.5) * 34,
            camPos[1] + 8.5 + Math.random() * 6.5,
            camPos[2] + forwardBiasZ + (Math.random() - 0.5) * 34,
            0.7 - fx * 2.2, -25.0, 0.5 - fz * 2.2,
            0.52,
            0.055, 1.45, 0.055,
            _rainRgb,
            3
          );
        }
      } else if (biomeKey === "iceland") {
        // Swirling glacial snow flurries / ice crystals
        const flakes = Math.max(1, Math.round((isSoftwareGl ? 2.5 : 4.8) * weatherBudgetFrame));
        for (let k = 0; k < flakes; k++) {
          spawnParticle(
            camPos[0] + fx * 12 + (Math.random() - 0.5) * 36,
            camPos[1] + 5.5 + Math.random() * 7.5,
            camPos[2] + fz * 12 + (Math.random() - 0.5) * 36,
            (Math.random() - 0.5) * 2.2, -2.6 - Math.random() * 1.8, (Math.random() - 0.5) * 2.2,
            1.65 + Math.random() * 0.8,
            0.14, 0.14, 0.14,
            _snowRgb,
            4
          );
        }
      } else if (biomeKey === "neon_canyon") {
        // Subtle floating neon city bokeh embers (alternating cyan / magenta)
        const embers = Math.max(1, Math.round((isSoftwareGl ? 1.5 : 2.8) * weatherBudgetFrame));
        for (let k = 0; k < embers; k++) {
          spawnParticle(
            camPos[0] + fx * 12 + (Math.random() - 0.5) * 36,
            camPos[1] + 1.0 + Math.random() * 7.0,
            camPos[2] + fz * 12 + (Math.random() - 0.5) * 36,
            (Math.random() - 0.5) * 1.4, 0.45 + Math.random() * 0.9, (Math.random() - 0.5) * 1.4,
            1.4 + Math.random() * 0.7,
            0.16, 0.16, 0.16,
            (k & 1) === 0 ? _neonCyanEmberRgb : _neonPinkEmberRgb,
            4
          );
        }
      }
    }

    let activeCount = 0;
    const camQ = camera.quaternion;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      if (p.kind === 2) p.vy -= 14.0 * dt; // Gravity on sparks
      if (p.kind === 4) {
        // Gentle biome atmospheric swirl for snow, sand, petals, and bokeh embers
        p.x += (p.vx + Math.sin(elapsedSec * 2.1 + i * 1.37) * 0.9) * dt;
        p.y += p.vy * dt;
        p.z += (p.vz + Math.cos(elapsedSec * 1.8 + i * 0.91) * 0.9) * dt;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
      const frac = Math.max(0, p.life / p.maxLife);
      const scale = p.kind === 3 ? 1.0 : p.kind === 4 ? Math.sin(frac * Math.PI) : p.kind === 1 ? (0.45 + frac * 0.75) : (0.65 + (1 - frac) * 1.15);

      _v1.set(p.x, p.y, p.z);
      _v2.set(p.sx * scale, p.sy * scale, 1);
      _m1.compose(_v1, camQ, _v2);
      particleInstanced.setMatrixAt(activeCount, _m1);
      _c1.setRGB(p.r * (0.45 + frac * 0.55), p.g * (0.45 + frac * 0.55), p.b * (0.45 + frac * 0.55));
      particleInstanced.setColorAt(activeCount, _c1);
      activeCount++;
    }
    particleInstanced.count = activeCount;
    if (activeCount > 0) {
      particleInstanced.instanceMatrix.needsUpdate = true;
      if (particleInstanced.instanceColor) particleInstanced.instanceColor.needsUpdate = true;
    }

    // Step Velocity-Aligned Metallic Spark Streaks (with Gravity & Asphalt Bounce)
    let activeStreaks = 0;
    for (let i = 0; i < MAX_SPARK_STREAKS; i++) {
      const sp = sparkStreaks[i];
      if (!sp.active) continue;
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.active = false;
        continue;
      }
      sp.vy -= 18.5 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      if (sp.y <= sp.floorY && sp.vy < 0) {
        sp.y = sp.floorY;
        sp.vy = -sp.vy * 0.44;
        sp.vx *= 0.80;
        sp.vz *= 0.80;
      }
      const frac = Math.max(0, sp.life / sp.maxLife);
      const spdSq = sp.vx * sp.vx + sp.vy * sp.vy + sp.vz * sp.vz;
      const spd = spdSq > 0.0001 ? Math.sqrt(spdSq) : 1.0;
      _v3.set(sp.vx / spd, sp.vy / spd, sp.vz / spd);
      _q1.setFromUnitVectors(_fwdZ, _v3);
      const lenScale = sp.scaleLen * (0.45 + Math.min(1.6, spd * 0.09)) * (0.35 + frac * 0.65);
      const radScale = 0.55 + frac * 0.65;
      _v1.set(sp.x, sp.y, sp.z);
      _v2.set(radScale, radScale, lenScale);
      _m1.compose(_v1, _q1, _v2);
      sparkStreakInstanced.setMatrixAt(activeStreaks, _m1);
      if (sp.cyan) {
        _c1.setRGB(0.45 + frac * 0.55, 0.90 + frac * 0.10, 1.0);
      } else {
        // White-hot core → blazing gold → deep ember orange cooling curve
        _c1.setRGB(1.0, 0.25 + frac * 0.72, frac * frac * 0.76);
      }
      sparkStreakInstanced.setColorAt(activeStreaks, _c1);
      activeStreaks++;
    }
    sparkStreakInstanced.count = activeStreaks;
    if (activeStreaks > 0) {
      sparkStreakInstanced.instanceMatrix.needsUpdate = true;
      if (sparkStreakInstanced.instanceColor) sparkStreakInstanced.instanceColor.needsUpdate = true;
    }

    // Step Additive Nitro Plasma Sparks
    let activeSparks = 0;
    for (let i = 0; i < MAX_NITRO_SPARKS; i++) {
      const s = nitroSparks[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        continue;
      }
      s.vx *= Math.max(0.75, 1.0 - dt * 2.8);
      s.vz *= Math.max(0.75, 1.0 - dt * 2.8);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      const frac = Math.max(0, s.life / s.maxLife);
      _v1.set(s.x, s.y, s.z);
      _v2.set(s.sx * (0.45 + frac * 0.85), s.sy * (0.55 + frac * 1.05), 1);
      _m1.compose(_v1, camQ, _v2);
      nitroSparkInstanced.setMatrixAt(activeSparks, _m1);
      _c1.setRGB(s.r * (0.65 + frac * 0.9), s.g * (0.65 + frac * 0.9), s.b * (0.65 + frac * 0.9));
      nitroSparkInstanced.setColorAt(activeSparks, _c1);
      activeSparks++;
    }
    nitroSparkInstanced.count = activeSparks;
    if (activeSparks > 0) {
      nitroSparkInstanced.instanceMatrix.needsUpdate = true;
      if (nitroSparkInstanced.instanceColor) nitroSparkInstanced.instanceColor.needsUpdate = true;
    }

    // Step Supersonic Exhaust Ignition Shock Rings
    for (let i = 0; i < MAX_SHOCK_RINGS; i++) {
      const r = shockRingPool[i];
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const prog = r.age / r.maxAge;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.z += r.vz * dt;
      const sc = r.startScale + (r.endScale - r.startScale) * (1.0 - Math.pow(1.0 - prog, 2.2));
      r.mesh.position.set(r.x, r.y, r.z);
      r.mesh.rotation.set(0, r.yaw, 0);
      r.mesh.scale.set(sc, sc, 1);
      r.mat.opacity = Math.max(0, (1.0 - prog) * (1.0 - prog) * 0.88);
    }
  }

  function isCameraInTunnelOrCoveredBridge(track, cx, cy, cz, player) {
    if (!track || track.isArena) return false;
    if (player && player.inTunnel) return true;
    const tunnels = track.tunnels;
    if (tunnels && tunnels.length > 0) {
      for (let ti = 0; ti < tunnels.length; ti++) {
        const t = tunnels[ti];
        const tSamples = t && t.samples;
        if (!tSamples || tSamples.length === 0) continue;
        const halfW = (t.railOffset || ((track.ROAD_HALF_WIDTH || 9.0) + 2.15)) + 2.0;
        const archH = (t.archHeight || 7.6) + 1.5;
        const maxDistSq = (halfW + 10) * (halfW + 10);
        const step = tSamples.length > 48 ? 2 : 1;
        const maxLong = step > 1 ? 11.5 : 7.5;
        for (let i = 0; i < tSamples.length; i += step) {
          const s = tSamples[i];
          const dx = cx - s.x;
          const dz = cz - s.z;
          if (dx * dx + dz * dz > maxDistSq) continue;
          const longDist = Math.abs(dx * s.tx + dz * s.tz);
          if (longDist > maxLong) continue;
          const lat = Math.abs(dx * s.rx + dz * s.rz);
          const dy = cy - s.y;
          if (lat <= halfW && dy >= -1.5 && dy <= archH) {
            return true;
          }
        }
      }
    }
    const bridges = track.bridges;
    if (bridges && bridges.length > 0) {
      for (let bi = 0; bi < bridges.length; bi++) {
        const b = bridges[bi];
        const bSamples = b && b.samples;
        if (!bSamples || bSamples.length === 0) continue;
        const halfW = (b.roadHalfWidth || track.ROAD_HALF_WIDTH || 9.0) + 3.0;
        const maxDistSq = (halfW + 10) * (halfW + 10);
        const step = bSamples.length > 48 ? 2 : 1;
        const maxLong = step > 1 ? 11.5 : 7.5;
        for (let i = 0; i < bSamples.length; i += step) {
          const s = bSamples[i];
          const dx = cx - s.x;
          const dz = cz - s.z;
          if (dx * dx + dz * dz > maxDistSq) continue;
          const longDist = Math.abs(dx * s.tx + dz * s.tz);
          if (longDist > maxLong) continue;
          const lat = Math.abs(dx * s.rx + dz * s.rz);
          const dy = s.y - cy;
          if (lat <= halfW && dy >= 0.5 && dy <= 16.0) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function updateSunShadowFrustum(px, py, pz, sunDir) {
    const dist = 68;
    _v1.set(sunDir[0], sunDir[1], sunDir[2]).normalize();

    // Lock directional shadow camera frustum tightly (30m radius on MID/HIGH/ULTRA; 32m on LOW) and snap shadow target
    // to shadow-map texel grid to eliminate near-shadow shimmer and clipping mid-corner
    const SHADOW_FRUSTUM = typeof activePresetConfig.shadowFrustumTrack === "number"
      ? activePresetConfig.shadowFrustumTrack
      : GLOBAL_LIGHTING_CONFIG.shadowFrustumTrack;
    const mapSize = sunLight.shadow.mapSize.x || 1024;
    const texelSize = (SHADOW_FRUSTUM * 2) / mapSize;
    const sx = Math.round(px / texelSize) * texelSize;
    const sy = Math.round(py / texelSize) * texelSize;
    const sz = Math.round(pz / texelSize) * texelSize;

    sunLight.target.position.set(sx, sy, sz);
    sunLight.position.set(sx + _v1.x * dist, sy + _v1.y * dist, sz + _v1.z * dist);
    sunLight.target.updateMatrixWorld();
    sunLight.updateMatrixWorld();
  }

  function render(state, dt) {
    if (webglContextLost) return;
    const { player, rivals, traffic, remotes, ghost, bonusBoards, myLivery, myVehicle, myGlbPath, mode, camMode, todPreset, weather, photoCam, braking, showRacingLine, duel, underglowColor, paintStudio, arcade, eliminator, lookBack } = state;
    const preset = (worldModel.timePresets && worldModel.timePresets[todPreset]) || worldModel.timePresets.dusk;
    const isRain = weather === "rain" ? 1.0 : 0.0;
    const filterMode = mode === "photo" && photoCam ? (photoCam.filterMode || 0) : 0;
    elapsedSec += dt;
    windUniform.value = elapsedSec;
    roadRainUniform.value = isRain;

    const isMenuGarage = mode === "title";
    lastRenderedMode = mode;
    const nextSceneView = isMenuGarage ? "garage-showroom" : "track";
    if (lastSceneViewAttr !== nextSceneView) {
      lastSceneViewAttr = nextSceneView;
      garageShadowDirty = true;
      renderer.shadowMap.needsUpdate = true;
      if (document && document.body && document.body.dataset) {
        document.body.dataset.sceneView = nextSceneView;
      }
      if (!isMenuGarage && garageShowroom.camState.isDragging) {
        garageShowroom.pointerUp();
      }
    }

    // Lightweight adaptive resolution scaler on high-DPI touch tablets (holds silky 60fps on iPad Air M3 ULTRA)
    if (isTouchHighDpr && !isSoftwareGl && dt > 0.002 && dt < 0.25) {
      const frameMs = dt * 1000;
      emaFrameMs = emaFrameMs * 0.92 + frameMs * 0.08;
      if (emaFrameMs > 19.5 && adaptiveDprScale > 0.78) {
        slowFrameStreak += 1;
        fastFrameStreak = 0;
        if (slowFrameStreak >= 45) {
          slowFrameStreak = 0;
          adaptiveDprScale = Math.max(0.78, Number((adaptiveDprScale - 0.08).toFixed(2)));
          applyPixelRatio();
        }
      } else if (emaFrameMs < 13.5 && adaptiveDprScale < 1.0) {
        fastFrameStreak += 1;
        slowFrameStreak = 0;
        if (fastFrameStreak >= 100) {
          fastFrameStreak = 0;
          adaptiveDprScale = Math.min(1.0, Number((adaptiveDprScale + 0.05).toFixed(2)));
          applyPixelRatio();
        }
      } else {
        slowFrameStreak = 0;
        fastFrameStreak = 0;
      }
    }

    // Toggle dedicated 3D Garage Showroom vs Outdoor Race Track world
    const cfg = activePresetConfig;
    garageShowroom.setVisible(isMenuGarage);
    worldGroup.visible = !isMenuGarage;
    skyDome.visible = !isMenuGarage;
    sunLight.visible = !isMenuGarage;
    // Schedule shadow-map renders: 1-shot bake in static Garage Showroom, 30Hz cadence during racing
    if (cfg.shadowsEnabled) {
      if (isMenuGarage) {
        if (garageShadowDirty) {
          renderer.shadowMap.needsUpdate = true;
          garageShadowDirty = false;
        }
      } else {
        shadowFrameCounter = (shadowFrameCounter + 1) & 1;
        if (shadowFrameCounter === 0) {
          renderer.shadowMap.needsUpdate = true;
        }
      }
    }
    // Keep Hemisphere Base Fill active on ALL presets in BOTH Garage & Race/Arena (DODO/LOW untouched)
    const highTier = isHighTierPreset(quality);
    skyUniforms.uHighTier.value = highTier ? 1.0 : 0.0;
    if (envSkyMat && envSkyMat.uniforms && envSkyMat.uniforms.uHighTier) {
      envSkyMat.uniforms.uHighTier.value = highTier ? 1.0 : 0.0;
    }
    roadHighTierUniform.value = highTier ? 1.0 : 0.0;
    hemiLight.visible = true;
    if (isMenuGarage) {
      hemiLight.color.setHex(0x4a90e2);
      hemiLight.groundColor.setHex(0x0a192f);
      hemiLight.intensity = highTier ? 0.48 : 0.78;
    } else if (highTier) {
      hemiLight.color.setHex(HIGH_TIER_LIGHTING_CONFIG.hemiSkyColor);
      hemiLight.groundColor.setHex(HIGH_TIER_LIGHTING_CONFIG.hemiGroundColor);
      hemiLight.intensity = HIGH_TIER_LIGHTING_CONFIG.hemiIntensity;
    } else if (todPreset === "night") {
      hemiLight.color.setHex(0x3b5278);
      hemiLight.groundColor.setHex(0x1e2430);
      hemiLight.intensity = 1.15;
    } else {
      hemiLight.color.setHex(GLOBAL_LIGHTING_CONFIG.hemiSkyColor);
      hemiLight.groundColor.setHex(GLOBAL_LIGHTING_CONFIG.hemiGroundColor);
      hemiLight.intensity = GLOBAL_LIGHTING_CONFIG.hemiIntensity;
    }
    skidInstanced.visible = !isMenuGarage && cfg.particlesEnabled !== false;
    particleInstanced.visible = !isMenuGarage && cfg.particlesEnabled !== false;
    sparkStreakInstanced.visible = !isMenuGarage && cfg.particlesEnabled !== false && (cfg.sparkBudget || 0) > 0;
    nitroSparkInstanced.visible = !isMenuGarage && cfg.particlesEnabled !== false && (cfg.nitroFxLevel || 0) >= 1;
    debrisMesh.visible = !isMenuGarage && cfg.particlesEnabled !== false;

    // Enforce ACES Filmic exposure clamp (0.95 on MID/HIGH/ULTRA; 1.05 on DODO/LOW) and preset-calibrated IBL intensity
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = clampToneMappingExposure(tuning.toneMappingExposure, cfg.toneMappingExposure);
    scene.environmentIntensity = typeof cfg.envMapIntensity === "number"
      ? cfg.envMapIntensity
      : (typeof cfg.environmentIntensity === "number"
        ? cfg.environmentIntensity
        : GLOBAL_LIGHTING_CONFIG.environmentIntensity);
    scene.fog = cfg.fogEnabled === false ? null : fog;
    sunLight.shadow.radius = isTouchHighDpr ? Math.min(2.2, cfg.shadowRadius) : cfg.shadowRadius;

    if (isMenuGarage) {
      // Dedicated Cobalt-Blue Automotive Studio PMREM Reflections & Midnight Cobalt FogExp2
      scene.environment = quality === "dodo" ? null : garageShowroom.envTexture;
      scene.background = garageShowroom.fogColor;
      activeEnvKey = "__garage__";
      fog.color.copy(garageShowroom.fogColor);
      fog.density = garageShowroom.fogDensity;
      titleRimCyan.intensity = 0;
      titleRimMagenta.intensity = 0;
    } else {
      scene.background = null;
      const activeBiomeKey = activeTrack ? activeTrack.key : "iceland";
      const isIcelandActive = activeBiomeKey === "iceland";
      const isNeonCanyonActive = activeBiomeKey === "neon_canyon";
      const isTokyoActive = activeBiomeKey === "tokyo";
      const isNevadaActive = activeBiomeKey === "nevada";
      // Update sky, PMREM reflections, FogExp2 & calibrated time-of-day primary DirectionalLight
      if (quality === "dodo") {
        scene.environment = null;
        activeEnvKey = "";
      } else {
        ensureEnvironment(todPreset, weather, preset, activeBiomeKey);
      }

      const icelandTwilight = isIcelandActive && todPreset === "dusk";
      const neonCanyonTwilight = isNeonCanyonActive && (todPreset === "dusk" || todPreset === "night");
      const tokyoMidnightRain = isTokyoActive && (todPreset === "night" || todPreset === "dusk");
      const nevadaGoldenDusk = isNevadaActive && (todPreset === "dusk" || todPreset === "dawn");
      skyUniforms.uSunDir.value.set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2]).normalize();
      if (icelandTwilight) {
        skyUniforms.uZenith.value.setRGB(0.018, 0.045, 0.115);
        skyUniforms.uMidSky.value.setRGB(0.055, 0.115, 0.225);
        skyUniforms.uHorizon.value.setRGB(0.16, 0.24, 0.36);
        skyUniforms.uSunColor.value.setRGB(0.66, 0.80, 0.96);
      } else if (neonCanyonTwilight) {
        // Session 14 — Deep Twilight-Indigo City Sky Dome paired with 0x0b1324 navy-violet fog
        skyUniforms.uZenith.value.setRGB(0.022, 0.034, 0.112);
        skyUniforms.uMidSky.value.setRGB(0.068, 0.068, 0.210);
        skyUniforms.uHorizon.value.setRGB(0.215, 0.145, 0.335);
        skyUniforms.uSunColor.value.setRGB(0.84, 0.72, 0.96);
      } else if (tokyoMidnightRain) {
        // Session 15 — Deep Tokyo Midnight-Rain Sky Dome paired with 0x0b1324 slate-navy distance fog
        skyUniforms.uZenith.value.setRGB(0.016, 0.030, 0.078);
        skyUniforms.uMidSky.value.setRGB(0.042, 0.072, 0.145);
        skyUniforms.uHorizon.value.setRGB(0.115, 0.150, 0.245);
        skyUniforms.uSunColor.value.setRGB(0.62, 0.76, 0.94);
      } else if (nevadaGoldenDusk) {
        // Session 16 — Warm Golden-Hour / Desert-Dusk Sky Dome paired with 0x181c28 warm dusty-slate distance fog
        skyUniforms.uZenith.value.setRGB(0.024, 0.050, 0.142);
        skyUniforms.uMidSky.value.setRGB(0.115, 0.098, 0.205);
        skyUniforms.uHorizon.value.setRGB(0.495, 0.235, 0.112);
        skyUniforms.uSunColor.value.setRGB(0.95, 0.66, 0.36);
      } else {
        skyUniforms.uZenith.value.setRGB(preset.zenith[0], preset.zenith[1], preset.zenith[2]);
        skyUniforms.uMidSky.value.setRGB(preset.midSky[0], preset.midSky[1], preset.midSky[2]);
        skyUniforms.uHorizon.value.setRGB(preset.horizon[0], preset.horizon[1], preset.horizon[2]);
        skyUniforms.uSunColor.value.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
      }
      skyUniforms.uRain.value = isTokyoActive ? Math.max(0.75, isRain) : isRain;
      skyUniforms.uAurora.value = isIcelandActive ? 1.0 : 0.0;
      skyUniforms.uSkyTime.value = elapsedSec;

      if (highTier) {
        // Deep twilight-navy FogExp2 outdoors (0.0018) with 75% tunnel/covered-bridge reduction (0.0004)
        fog.color.setHex(HIGH_TIER_LIGHTING_CONFIG.fogColor);
        if (isNevadaActive) fog.color.setHex(0x181c28);
        fog.density = computeFogDensity(quality, isRain, cameraInTunnelOrBridge);
      } else if (isRain > 0.5) {
        fog.color.setRGB(0.14, 0.18, 0.25);
        fog.density = computeFogDensity(quality, isRain, cameraInTunnelOrBridge);
      } else {
        fog.color.setRGB(
          preset.fogColor[0] * 0.62 + preset.horizon[0] * 0.38,
          preset.fogColor[1] * 0.62 + preset.horizon[1] * 0.38,
          preset.fogColor[2] * 0.62 + preset.horizon[2] * 0.38
        );
        fog.density = computeFogDensity(quality, isRain, cameraInTunnelOrBridge);
      }

      sunLight.color.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
      const baseDirIntensity = computeDirectionalLightIntensity(quality, todPreset, isRain);
      sunLight.intensity = highTier
        ? baseDirIntensity
        : (todPreset === "night" ? Math.max(1.35, baseDirIntensity) : baseDirIntensity);
    }

    // Session 13 — Animate Icelandic Volcanic Magma River Shader, Under-Glow & Geothermal Steam Plumes (MEDIUM-ULTRA)
    for (let li = 0; li < icelandLavaMats.length; li++) {
      const lm = icelandLavaMats[li];
      if (lm && lm.uniforms && lm.uniforms.uTime) lm.uniforms.uTime.value = elapsedSec;
    }
    const wantLavaLight = !isMenuGarage && Boolean(cfg.accentPointLights);
    for (let li = 0; li < icelandLavaLights.length; li++) {
      icelandLavaLights[li].visible = wantLavaLight;
    }
    const wantGeothermalSteam = !isMenuGarage && cfg.particlesEnabled !== false && highTier;
    for (let pi = 0; pi < icelandSteamPlumes.length; pi++) {
      const sp = icelandSteamPlumes[pi];
      if (!sp || !sp.points) continue;
      sp.points.visible = wantGeothermalSteam;
      if (wantGeothermalSteam && sp.geo && sp.geo.attributes && sp.geo.attributes.position) {
        const posArr = sp.geo.attributes.position.array;
        const phases = sp.phases;
        const seed = sp.seed;
        for (let k = 0; k < phases.length; k++) {
          const ph = (phases[k] + elapsedSec * 0.14) % 1.0;
          const spread = 0.45 + ph * 2.8;
          posArr[k * 3] = Math.sin(k * 3.7 + seed + elapsedSec * 0.45) * 1.6 * spread + ph * 4.5;
          posArr[k * 3 + 1] = ph * 28.0;
          posArr[k * 3 + 2] = Math.cos(k * 2.9 + seed + elapsedSec * 0.38) * 1.6 * spread;
        }
        sp.geo.attributes.position.needsUpdate = true;
      }
    }

    // Session 15 — Lightweight Pooled THREE.Points Midnight Rain Streaks (active in MEDIUM-ULTRA, auto-disabled inside tunnels & DODO/LOW)
    if (tokyoRainSystem && tokyoRainSystem.points) {
      const inTunnelRainOff = cameraInTunnelOrBridge || Boolean(player && player.inTunnel);
      const wantTokyoRain = !isMenuGarage && highTier && cfg.particlesEnabled !== false && !inTunnelRainOff;
      tokyoRainSystem.points.visible = wantTokyoRain;
      if (wantTokyoRain) {
        const posArr = tokyoRainSystem.geo.attributes.position.array;
        const offsets = tokyoRainSystem.offsets;
        const vel = tokyoRainSystem.vel;
        const cnt = tokyoRainSystem.count;
        const pYaw = player ? (player.yaw || 0) : 0;
        const rainFx = Math.sin(pYaw);
        const rainFz = Math.cos(pYaw);
        const cx = camera.position.x + rainFx * 16;
        const cy = camera.position.y - 2.0;
        const cz = camera.position.z + rainFz * 16;
        const windX = -rainFx * 5.2;
        const windZ = -rainFz * 5.2;
        for (let ri = 0; ri < cnt; ri++) {
          const i3 = ri * 3;
          let oy = offsets[i3 + 1] - vel[ri] * dt;
          if (oy < 0) oy += 26.0;
          offsets[i3 + 1] = oy;
          posArr[i3] = cx + offsets[i3] + windX * (1.0 - oy * 0.038);
          posArr[i3 + 1] = cy + oy;
          posArr[i3 + 2] = cz + offsets[i3 + 2] + windZ * (1.0 - oy * 0.038);
        }
        tokyoRainSystem.geo.attributes.position.needsUpdate = true;
      }
    }

    // Session 16 — Lightweight Pooled THREE.Points Desert Dust Motes (active in MEDIUM-ULTRA, auto-disabled inside tunnels & DODO/LOW)
    if (nevadaDustSystem && nevadaDustSystem.points) {
      const inTunnelDustOff = cameraInTunnelOrBridge || Boolean(player && player.inTunnel);
      const wantNevadaDust = !isMenuGarage && highTier && cfg.particlesEnabled !== false && !inTunnelDustOff;
      nevadaDustSystem.points.visible = wantNevadaDust;
      if (wantNevadaDust) {
        const posArr = nevadaDustSystem.geo.attributes.position.array;
        const offsets = nevadaDustSystem.offsets;
        const drift = nevadaDustSystem.drift;
        const cnt = nevadaDustSystem.count;
        const cx = camera.position.x;
        const cy = camera.position.y - 2.5;
        const cz = camera.position.z;
        for (let di = 0; di < cnt; di++) {
          const i3 = di * 3;
          let ox = offsets[i3] + drift[di] * dt;
          if (ox > 39) ox -= 78;
          offsets[i3] = ox;
          posArr[i3] = cx + ox;
          posArr[i3 + 1] = cy + offsets[i3 + 1] + Math.sin(elapsedSec * 0.8 + di) * 0.35;
          posArr[i3 + 2] = cz + offsets[i3 + 2];
        }
        nevadaDustSystem.geo.attributes.position.needsUpdate = true;
      }
    }

    // Session 12, 14, 15 & 16: Calibrated Asphalt Specular & Landmark Reflections (cleanly stripped on DODO, dark high-contrast tarmac on MID/HIGH/ULTRA)
    const wetReflStrength = isMenuGarage ? 0.0 : (typeof cfg.wetReflections === "number" ? cfg.wetReflections : 0.0);
    roadWetReflectUniform.value = wetReflStrength;
    const biomeKeyRoad = activeTrack ? activeTrack.key : "iceland";
    const playerU = player && typeof player.progress === "number" ? ((player.progress % 1) + 1) % 1 : 0;
    const inNeonCanyonDryGorge = biomeKeyRoad === "neon_canyon" && playerU >= 0.44 && playerU <= 0.68 && !(player && player.inTunnel);
    const todNeonFactor = todPreset === "night" ? 1.0 : (todPreset === "dusk" || todPreset === "dawn") ? 0.72 : 0.28;
    const biomeNeonBoost = (biomeKeyRoad === "neon_canyon" || biomeKeyRoad === "tokyo")
      ? (inNeonCanyonDryGorge ? 0.68 : 1.18)
      : biomeKeyRoad === "iceland" ? 0.95 : biomeKeyRoad === "nevada" ? 0.88 : 0.80;
    roadNeonReflectUniform.value = wetReflStrength > 0.01 ? Math.min(1.25, todNeonFactor * biomeNeonBoost * (0.75 + isRain * 0.45)) : 0.0;
    if (biomeKeyRoad === "tokyo") {
      if (player && player.inTunnel && player.activeBranchId === "tokyo-yamate-bypass") {
        // Cool blue/white Yamate underground tunnel LED reflections on wet tarmac
        roadReflectColorAUniform.value.setHex(0x38bdf8);
        roadReflectColorBUniform.value.setHex(0xe0f2fe);
      } else if (player && player.inTunnel) {
        // Warm sodium-amber Shuto covered deck reflections
        roadReflectColorAUniform.value.setHex(0xf59e0b);
        roadReflectColorBUniform.value.setHex(0x38bdf8);
      } else if (playerU >= 0.46 && playerU <= 0.68) {
        // Warm crimson & gold Tokyo Tower / Ginza interchange rain reflections
        roadReflectColorAUniform.value.setHex(0xff2a5f);
        roadReflectColorBUniform.value.setHex(0xf59e0b);
      } else {
        // Crisp cyan & crimson Shibuya / Rainbow Bay / Daikoku rain-slicked reflections
        roadReflectColorAUniform.value.setHex(0x00f0ff);
        roadReflectColorBUniform.value.setHex(0xff2a5f);
      }
    } else if (biomeKeyRoad === "nevada") {
      if (player && player.inTunnel && player.activeBranchId === "nevada-spillway-bypass") {
        // Industrial amber cage-lamp reflections inside the Spillway Bedrock Bore Tunnel
        roadReflectColorAUniform.value.setHex(0xf59e0b);
        roadReflectColorBUniform.value.setHex(0xfb923c);
      } else if (player && player.inTunnel) {
        // Crisp cyan & amber industrial reflections inside the Hydro-Dam Intake Gallery
        roadReflectColorAUniform.value.setHex(0x38bdf8);
        roadReflectColorBUniform.value.setHex(0xf59e0b);
      } else if (playerU >= 0.28 && playerU <= 0.45) {
        // Warm floodlight amber & turquoise reservoir reflections on the Hydro-Dam Crest Highway
        roadReflectColorAUniform.value.setHex(0xf59e0b);
        roadReflectColorBUniform.value.setHex(0x38bdf8);
      } else {
        // Warm golden-dusk solar-tower amber & highway cyan reflections on sun-weathered desert asphalt
        roadReflectColorAUniform.value.setHex(0xf59e0b);
        roadReflectColorBUniform.value.setHex(0x22d3ee);
      }
    } else if (biomeKeyRoad === "neon_canyon") {
      if (player && player.inTunnel && player.activeBranchId === "neon-canyon-subway-bypass") {
        // Vivid cyan & magenta metro transit streaks inside the Downtown Neon Subway Tunnel
        roadReflectColorAUniform.value.setHex(0x00f0ff);
        roadReflectColorBUniform.value.setHex(0xff0055);
      } else if (inNeonCanyonDryGorge || (player && player.inTunnel)) {
        // Warm amber canyon beacon & sandstone reflection in the Red-Rock Canyon Switchbacks
        roadReflectColorAUniform.value.setHex(0xf59e0b);
        roadReflectColorBUniform.value.setHex(0x22d3ee);
      } else {
        // Rain-slicked wet coastal urban asphalt reflecting cyan & magenta city signage
        roadReflectColorAUniform.value.setHex(0x00f0ff);
        roadReflectColorBUniform.value.setHex(0xff0055);
      }
    } else if (biomeKeyRoad === "iceland") {
      if (player && player.inTunnel && player.activeBranchId === "iceland-glacier-bypass") {
        // Crisp glacial cyan-blue specular reflection inside the Glacier Ice Cavern
        roadReflectColorAUniform.value.setHex(0x38bdf8);
        roadReflectColorBUniform.value.setHex(0x7dd3fc);
      } else if (player && player.inTunnel) {
        // Warm amber sodium reflection inside the Basalt Tunnel Shortcut
        roadReflectColorAUniform.value.setHex(0xf59e0b);
        roadReflectColorBUniform.value.setHex(0xfb923c);
      } else {
        // Subtle Arctic emerald-cyan Aurora Borealis shimmer on damp volcanic asphalt
        roadReflectColorAUniform.value.setHex(0x2dd4bf);
        roadReflectColorBUniform.value.setHex(0x38bdf8);
      }
    } else {
      roadReflectColorAUniform.value.setHex(0x38bdf8);
      roadReflectColorBUniform.value.setHex(0xfb7185);
    }

    if (roadMat) {
      const wantWet = isRain > 0.5 || biomeKeyRoad === "tokyo";
      const targetRoughMap = biomeKeyRoad === "tokyo" && pbr.tokyoAsphaltWetRoughness
        ? pbr.tokyoAsphaltWetRoughness
        : biomeKeyRoad === "nevada" && pbr.nevadaAsphaltRoughness
          ? pbr.nevadaAsphaltRoughness
          : (!wantWet && pbr.asphaltDryRoughness ? pbr.asphaltDryRoughness : pbr.asphaltWetRoughness);
      if (roadMat.roughnessMap !== targetRoughMap) {
        roadMat.roughnessMap = targetRoughMap;
        roadMat.needsUpdate = true;
      }
      if (wetReflStrength <= 0.01) {
        // DODO: clean, readable, zero-glare matte tarmac
        roadMat.roughness = 0.78;
        roadMat.metalness = 0.04;
        roadMat.envMapIntensity = 0.28;
      } else if (highTier) {
        // MID/HIGH/ULTRA: dark high-contrast asphalt (#181c24 tarmac in shader, roughness 0.28-0.55, envMapIntensity <= 0.65)
        roadMat.roughness = wantWet ? 0.28 : (inNeonCanyonDryGorge ? 0.54 : biomeKeyRoad === "nevada" ? 0.52 : (biomeKeyRoad === "neon_canyon" ? 0.42 : 0.52));
        roadMat.metalness = wantWet ? 0.08 : (biomeKeyRoad === "neon_canyon" && !inNeonCanyonDryGorge ? 0.06 : 0.04);
        if (roadMat.normalScale) {
          const ns = wantWet ? 0.16 : 0.13;
          roadMat.normalScale.set(ns, ns);
        }
        const maxEnv = HIGH_TIER_LIGHTING_CONFIG.roadMaxEnvMapIntensity;
        roadMat.envMapIntensity = Math.min(maxEnv, Number((maxEnv / Math.max(1.0, scene.environmentIntensity)).toFixed(3)));
      } else {
        // LOW: smooth road normal scale
        roadMat.roughness = wantWet ? (0.30 - wetReflStrength * 0.14) : (0.50 - wetReflStrength * 0.08);
        roadMat.metalness = wantWet ? (0.14 + wetReflStrength * 0.18) : (0.08 + wetReflStrength * 0.06);
        if (roadMat.normalScale) {
          const nsLow = wantWet ? 0.20 : 0.16;
          roadMat.normalScale.set(nsLow, nsLow);
        }
        roadMat.envMapIntensity = (wantWet ? 0.90 : 0.62) + wetReflStrength * (wantWet ? 0.55 : 0.28);
      }
    }
    if (facadeMat) {
      facadeMat.emissiveIntensity = highTier
        ? Math.min(1.2, Math.max(0.42, preset.nightGlow * 0.75))
        : (Math.max(0.45, preset.nightGlow * 0.85) * cfg.emissiveScale);
    }
    // Automatic Dusk/Night Streetlamp Illumination + Dynamic Warm PointLight Pool (intensity-only modulation avoids shader recompiles)
    const lampActive = todPreset === "night" ? 1.0 : (todPreset === "dusk" || todPreset === "dawn") ? 0.65 : 0.0;
    lampGlowMat.toneMapped = true;
    lampGlowMat.emissiveIntensity = highTier
      ? (todPreset === "night" ? 1.45 : (todPreset === "dusk" || todPreset === "dawn") ? 1.25 : 0.08)
      : ((todPreset === "night" ? 1.35 : (todPreset === "dusk" || todPreset === "dawn") ? 1.05 : 0.05) * cfg.emissiveScale);
    if (lampPointLights.length > 0) {
      const wantLampVisible = !isMenuGarage && Boolean(cfg.accentPointLights);
      const lamp0 = lampPointLights[0];
      if (lamp0.visible !== wantLampVisible) lamp0.visible = wantLampVisible;
      if (wantLampVisible && lampActive > 0.05 && streetLampPositions.length > 0) {
        let bestIdx0 = -1, bestD0 = Infinity;
        for (let li = 0; li < streetLampPositions.length; li++) {
          const lp = streetLampPositions[li];
          const dx = lp.x - player.x;
          const dz = lp.z - player.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD0) {
            bestD0 = d2;
            bestIdx0 = li;
          }
        }
        if (bestIdx0 >= 0) {
          const lp = streetLampPositions[bestIdx0];
          lamp0.position.set(lp.x, lp.y, lp.z);
          if (highTier) {
            lamp0.distance = HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxDistance;
            lamp0.decay = HIGH_TIER_LIGHTING_CONFIG.headlightSpotDecay;
            lamp0.intensity = Math.min(
              HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity,
              (todPreset === "night" ? 1.45 : 1.15) * (1 + isRain * 0.06)
            );
          } else {
            lamp0.intensity = (todPreset === "night" ? 9.5 : 5.8) * (1 + isRain * 0.15);
          }
        } else {
          lamp0.intensity = 0;
        }
      } else {
        lamp0.intensity = 0;
      }
    }
    if (oceanMat && pbr.waterNormal) {
      pbr.waterNormal.offset.set(elapsedSec * 0.012, elapsedSec * 0.008);
    }

    // Interpolate player render pose between fixed physics steps (eliminates visual micro-jitter!)
    const alpha = mode === "playing" && typeof state.interpAlpha === "number"
      ? Math.max(0, Math.min(1, state.interpAlpha))
      : 1.0;
    const hasPrev = typeof player.prevX === "number" && mode === "playing";
    const px = hasPrev ? (player.prevX + (player.x - player.prevX) * alpha) : player.x;
    const py = hasPrev ? (player.prevY + (player.y - player.prevY) * alpha) : player.y;
    const pz = hasPrev ? (player.prevZ + (player.z - player.prevZ) * alpha) : player.z;
    let pYaw = player.yaw || 0;
    if (hasPrev && typeof player.prevYaw === "number") {
      let dy = pYaw - player.prevYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      pYaw = player.prevYaw + dy * alpha;
    }
    const pPitch = hasPrev && typeof player.prevPitch === "number"
      ? (player.prevPitch + ((player.pitch || 0) - player.prevPitch) * alpha)
      : (player.pitch || 0);
    const pRoll = hasPrev && typeof player.prevRoll === "number"
      ? (player.prevRoll + ((player.roll || 0) - player.prevRoll) * alpha)
      : (player.roll || 0);

    // Camera Positioning — Silky damped chase rig (zero high-frequency vibration or collision snaps)
    const nfx = Math.sin(pYaw);
    const nfz = Math.cos(pYaw);
    const speedKmh = player.speedKmh || 0;
    const speedNorm = Math.max(0, Math.min(1, (speedKmh - 160) / 200));

    let lookTargetX, lookTargetY, lookTargetZ;
    let garagePose = null;
    if (mode === "photo" && photoCam) {
      const dist = photoCam.dist || 8.4;
      const elev = photoCam.pitch || 0.28;
      const horiz = Math.cos(elev) * dist;
      camPos[0] = px + Math.sin(photoCam.yaw) * horiz;
      camPos[1] = py + 1.15 + Math.sin(elev) * dist;
      camPos[2] = pz + Math.cos(photoCam.yaw) * horiz;
      lookTargetX = px;
      lookTargetY = py + 0.95;
      lookTargetZ = pz;
      camWorldInit = false;
    } else if (isMenuGarage) {
      const showroomUnderglow = (!underglowColor || underglowColor === "off") ? "off" : underglowColor;
      garagePose = garageShowroom.update(dt, elapsedSec, showroomUnderglow);
      const diveEase = garageLaunchDive > 0 ? (garageLaunchDive * garageLaunchDive * (3 - 2 * garageLaunchDive)) : 0;
      const diveScale = 1.0 - diveEase * 0.56;
      const wideLobby = lobbyPreviewActive && (typeof window === "undefined" || window.innerWidth > 860);
      const targetBlend = wideLobby ? 1.0 : 0.0;
      lobbyPreviewBlend += (targetBlend - lobbyPreviewBlend) * (1 - Math.exp(-9.0 * Math.max(0.001, dt || 0.016)));
      const distScale = 1.0 + 0.28 * lobbyPreviewBlend;
      const rightShift = lobbyPreviewBlend > 0.001
        ? lobbyPreviewBlend * 0.39 * (GARAGE_CAMERA_DEFAULTS.radius * distScale * Math.tan((GARAGE_CAMERA_DEFAULTS.fov * Math.PI) / 360) * camera.aspect)
        : 0;
      const az = garageShowroom.camState.azimuth;
      const rxCam = Math.cos(az);
      const rzCam = -Math.sin(az);
      camPos[0] = garagePose.camX * distScale * diveScale + rxCam * rightShift;
      camPos[1] = (garagePose.camY + 0.08 * lobbyPreviewBlend) + (0.96 - garagePose.camY) * diveEase;
      camPos[2] = garagePose.camZ * distScale * diveScale + rzCam * rightShift;
      lookTargetX = garagePose.lookX + rxCam * rightShift;
      lookTargetY = garagePose.lookY - diveEase * 0.08 + 0.02 * lobbyPreviewBlend;
      lookTargetZ = garagePose.lookZ + rzCam * rightShift;
      camWorldInit = false;
    } else if (lookBack) {
      camPos[0] = px + nfx * 7.8;
      camPos[1] = py + 2.45;
      camPos[2] = pz + nfz * 7.8;
      lookTargetX = px - nfx * 14.0;
      lookTargetY = py + 1.0;
      lookTargetZ = pz - nfz * 14.0;
      engineLookBackWasActive = true;
      camWorldInit = false;
    } else {
      // Session 8 — 4 Calibrated Camera Views: 0=Action, 1=Close, 2=Far, 3=Immersive (hood/cockpit-edge)
      const baseDist = camMode === 0 ? 7.6 : camMode === 1 ? 5.6 : camMode === 2 ? 10.2 : -0.35;
      const height = camMode === 0 ? 2.75 : camMode === 1 ? 2.10 : camMode === 2 ? 3.65 : 1.38;
      const lookAhead = camMode === 3 ? 22.0 : camMode === 2 ? 14.5 : 12.8;
      const lookY = camMode === 3 ? 1.02 : camMode === 2 ? 1.32 : camMode === 1 ? 1.18 : 1.25;
      const isRigidCam = camMode === 3;

      // Gently orbit & widen chase rig when wrecked so the camera always frames the full 3D tumble cleanly
      if (camYaw === null || engineLookBackWasActive || isRigidCam) {
        camYaw = pYaw;
        camDriftOrbit = 0;
      } else if (player.wrecked) {
        camYaw += (player.wreckCamOrbitDir || 1) * 0.45 * dt;
        camDriftOrbit *= Math.exp(-4.0 * dt);
      } else {
        let dYaw = pYaw - camYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        const yawRate = camMode === 2 ? 6.4 : camMode === 1 ? 9.6 : 8.0;
        camYaw += dYaw * (1 - Math.exp(-yawRate * dt));

        const slipRad = (player.signedDriftAngleDeg || 0) * 0.0174533;
        const driftWeight = Math.max(0, Math.min(1, (speedKmh - 35) / 65));
        const targetOrbit = Math.max(-0.20, Math.min(0.20, slipRad * 0.30)) * driftWeight;
        camDriftOrbit += (targetOrbit - camDriftOrbit) * (1 - Math.exp(-6.0 * dt));
      }

      const nitroSpool = player.nitroSpool || 0;
      const targetPull = !isRigidCam
        ? (Math.min(1, speedKmh / 330) * (camMode === 2 ? 0.65 : 0.85) + nitroSpool * 0.35 + (player.wrecked ? 3.1 : 0))
        : (player.wrecked ? 9.5 : 0);
      camSpeedPull += (targetPull - camSpeedPull) * (1 - Math.exp(-5.0 * dt));
      const dist = baseDist + camSpeedPull;

      const targetHeightY = py + height + (player.wrecked ? (isRigidCam ? 2.4 : 1.15) : 0);
      if (camHeightSmooth === null || engineLookBackWasActive || (isRigidCam && !player.wrecked)) {
        camHeightSmooth = targetHeightY;
      } else {
        camHeightSmooth += (targetHeightY - camHeightSmooth) * (1 - Math.exp(-10.5 * dt));
      }

      // Clean damped collision thud + subtle high-speed Nitro boost micro-shake
      const trauma = Math.max(0, (player.cameraTrauma || 0) - 0.10);
      const impactAmt = Math.min(0.11, trauma * trauma * 0.12);
      const nitroShake = nitroSpool > 0.08 ? Math.min(0.032, nitroSpool * 0.028) : 0;
      const sx = (impactAmt > 0.002 ? Math.sin(elapsedSec * 9.5) * impactAmt : 0)
        + (nitroShake > 0 ? (Math.sin(elapsedSec * 29.0) * 0.65 + Math.cos(elapsedSec * 43.0) * 0.35) * nitroShake : 0);
      const sy = (impactAmt > 0.002 ? Math.cos(elapsedSec * 8.2) * impactAmt * 0.6 : 0)
        + (nitroShake > 0 ? (Math.cos(elapsedSec * 33.0) * 0.6 + Math.sin(elapsedSec * 51.0) * 0.4) * nitroShake * 0.65 : 0);

      const renderYaw = camYaw - camDriftOrbit;
      const cfx = Math.sin(renderYaw);
      const cfz = Math.cos(renderYaw);
      const lYaw = camYaw - camDriftOrbit * 0.42;
      const lfx = Math.sin(lYaw);
      const lfz = Math.cos(lYaw);
      let rawCamX = px - cfx * dist;
      const rawCamY = camHeightSmooth;
      let rawCamZ = pz - cfz * dist;
      // Keep chase camera inside stadium wall if player wrecks right against the perimeter
      if (activeTrack && activeTrack.isArena) {
        const camR = Math.hypot(rawCamX, rawCamZ);
        const camLim = (activeTrack.arenaRadius || 400) - 2.2;
        if (camR > camLim && camR > 1e-4) {
          rawCamX *= camLim / camR;
          rawCamZ *= camLim / camR;
        }
      }
      const rawLookX = player.wrecked ? px : (px + lfx * lookAhead);
      const rawLookY = py + (player.wrecked ? 0.65 : lookY);
      const rawLookZ = player.wrecked ? pz : (pz + lfz * lookAhead);

      if (!camWorldInit || engineLookBackWasActive || (isRigidCam && !player.wrecked)) {
        camWorldSmooth[0] = rawCamX;
        camWorldSmooth[1] = rawCamY;
        camWorldSmooth[2] = rawCamZ;
        camLookSmooth[0] = rawLookX;
        camLookSmooth[1] = rawLookY;
        camLookSmooth[2] = rawLookZ;
        camWorldInit = true;
      } else {
        const posAlpha = 1 - Math.exp(-16.0 * dt);
        const lookAlpha = 1 - Math.exp(-18.0 * dt);
        camWorldSmooth[0] += (rawCamX - camWorldSmooth[0]) * posAlpha;
        camWorldSmooth[1] += (rawCamY - camWorldSmooth[1]) * posAlpha;
        camWorldSmooth[2] += (rawCamZ - camWorldSmooth[2]) * posAlpha;
        camLookSmooth[0] += (rawLookX - camLookSmooth[0]) * lookAlpha;
        camLookSmooth[1] += (rawLookY - camLookSmooth[1]) * lookAlpha;
        camLookSmooth[2] += (rawLookZ - camLookSmooth[2]) * lookAlpha;
      }
      engineLookBackWasActive = false;

      camPos[0] = camWorldSmooth[0] + sx;
      camPos[1] = camWorldSmooth[1] + sy;
      camPos[2] = camWorldSmooth[2];
      lookTargetX = camLookSmooth[0];
      lookTargetY = camLookSmooth[1];
      lookTargetZ = camLookSmooth[2];
      if (mode === "gameover") {
        const podAngle = pYaw + Math.PI * 0.78 + Math.sin(elapsedSec * 0.35) * 0.32;
        const podDist = 7.2;
        camPos[0] = px + Math.sin(podAngle) * podDist;
        camPos[1] = py + 2.05;
        camPos[2] = pz + Math.cos(podAngle) * podDist;
        lookTargetX = px;
        lookTargetY = py + 0.88;
        lookTargetZ = pz;
      }
      if (titleRimCyan && titleRimMagenta) {
        titleRimCyan.intensity = mode === "gameover" ? 1.35 : 0;
        titleRimMagenta.intensity = mode === "gameover" ? 0.95 : 0;
      }
    }

    // Session 8 — Horizon Tilt dynamic camera bank when cornering/drifting (zero allocations)
    const horizonTiltEnabled = state.horizonTilt !== false;
    let targetRoll = 0;
    if (horizonTiltEnabled && mode === "playing" && !isMenuGarage && !lookBack && !player.wrecked) {
      const steerFactor = (player.steerAngle || 0) * 1.45;
      const slipFactor = ((player.signedDriftAngleDeg || 0) / 34) * 0.45;
      const speedFactor = Math.min(1, speedKmh / 145);
      const rawTilt = (steerFactor + slipFactor) * speedFactor * (camMode === 3 ? 0.048 : 0.068);
      targetRoll = Math.max(-0.075, Math.min(0.075, rawTilt));
    }
    camRollSmooth += (targetRoll - camRollSmooth) * (1 - Math.exp(-8.5 * dt));
    if (Math.abs(camRollSmooth) > 0.0005) {
      const rollSin = Math.sin(camRollSmooth);
      const rollCos = Math.cos(camRollSmooth);
      const fxLook = lookTargetX - camPos[0];
      const fzLook = lookTargetZ - camPos[2];
      const fLen = Math.hypot(fxLook, fzLook) || 1;
      const rightX = -fzLook / fLen;
      const rightZ = fxLook / fLen;
      camera.up.set(rightX * rollSin, rollCos, rightZ * rollSin);
    } else {
      camera.up.set(0, 1, 0);
    }

    camera.position.set(camPos[0], camPos[1], camPos[2]);
    camera.lookAt(lookTargetX, lookTargetY, lookTargetZ);
    if (!isMenuGarage) {
      cameraInTunnelOrBridge = isCameraInTunnelOrCoveredBridge(activeTrack, camPos[0], camPos[1], camPos[2], player);
      if (highTier) {
        fog.color.setHex(HIGH_TIER_LIGHTING_CONFIG.fogColor);
        if (activeTrack && activeTrack.key === "nevada") fog.color.setHex(0x181c28);
      }
      if (cfg.fogEnabled !== false) {
        fog.density = computeFogDensity(quality, isRain, cameraInTunnelOrBridge);
      }
      updateWorldChunks(camPos[0], camPos[2]);
    } else {
      cameraInTunnelOrBridge = false;
    }

    // Smooth Realistic Speed + Progressive Nitro FOV (44 deg cinematic lens in Garage Showroom)
    const speedFovGain = Math.min(15.5, (speedKmh / 320) * 15.5);
    const nitroFovGain = (player.nitroSpool || 0) * 6.5;
    const targetFov = mode === "photo" && photoCam
      ? (photoCam.fov || 50)
      : isMenuGarage
        ? GARAGE_CAMERA_DEFAULTS.fov + garageLaunchDive * 22.0
        : Math.min(86, 62 + speedFovGain + nitroFovGain);
    const fovDiff = targetFov - camera.fov;
    if (Math.abs(fovDiff) > 0.02) {
      const fovSpeed = garageLaunchDive > 0 ? 14.0 : 5.8;
      camera.fov += fovDiff * (1 - Math.exp(-fovSpeed * dt));
      camera.updateProjectionMatrix();
    }

    if (!isMenuGarage) {
      skyDome.position.copy(camera.position);
      updateSunShadowFrustum(px, py, pz, preset.sunDir);
      if (mode !== "photo") {
        stepParticles(state, dt);
      }
    }

    // Update Hero Car (Clearcoat, Wheel Spin, Front Steering, Brake Disc Glow, Headlights & Wet Reflection)
    const heroKey = myVehicle || "porsche-911";
    const heroLivery = myLivery || "#1b3d7a";
    const targetGlbPath = typeof myGlbPath === "string" ? myGlbPath : "";
    if (!heroCar || heroCar.vehicleKey !== heroKey) {
      if (heroCar) scene.remove(heroCar.root);
      heroCar = createCompositeCar(heroKey, heroLivery, true);
      scene.add(heroCar.root);
      // Immediately hide outdated procedural mesh if a real .glb path is targeted
      if (targetGlbPath) {
        if (!customGlbState.activeGlbPath) customGlbState.activeGlbPath = targetGlbPath;
        syncHeroProceduralVisibility(heroCar, true);
      }
      applyCustomGlbToHeroCar();
    } else if (heroCar.paintMat && heroCar.livery !== heroLivery) {
      heroCar.paintMat.color.set(heroLivery);
      if (heroCar.reflectMat) heroCar.reflectMat.color.set(heroLivery);
      heroCar.livery = heroLivery;
    }
    if (customGlbState.sourceType !== "custom" && targetGlbPath !== customGlbState.activeGlbPath) {
      loadRosterGlbForHeroCar(targetGlbPath);
    }
    if (heroCar.paintMat) {
      heroCar.paintMat.envMapIntensity = isMenuGarage ? 1.40 : 1.15;
    }

    const showHero = isMenuGarage || mode === "photo" || lookBack || camMode !== 3 || player.wrecked;
    heroCar.root.visible = showHero;
    if (isMenuGarage && garagePose) {
      heroCar.root.position.set(0, garageShowroom.turntableY, 0);
      heroCar.root.rotation.set(0, 0, 0);
      setCarGhostVisual(heroCar, false);
      const rideY = player.rideHeightOffset || 0;
      if (heroCar.sprungGroup) {
        heroCar.sprungGroup.position.y = rideY;
      }
      if (customGlbState.activeGroup) {
        customGlbState.activeGroup.position.y = rideY;
      }
    } else {
      heroCar.root.position.set(px, py, pz);
      if (hasPrev && player.prevQuat && player.quat) {
        _q1.set(player.prevQuat[0], player.prevQuat[1], player.prevQuat[2], player.prevQuat[3]);
        _q2.set(player.quat[0], player.quat[1], player.quat[2], player.quat[3]);
        heroCar.root.quaternion.slerpQuaternions(_q1, _q2, alpha);
      } else {
        heroCar.root.rotation.set(pPitch, pYaw, pRoll);
      }
      setCarGhostVisual(heroCar, (player.spawnGhostTimer || 0) > 0);
      const suspHeave = player.suspension ? (player.suspension.heave || 0) : 0;
      const bodyY = (player.rideHeightOffset || 0) + suspHeave;
      if (heroCar.sprungGroup) {
        heroCar.sprungGroup.position.y = bodyY;
      }
      if (customGlbState.activeGroup) {
        customGlbState.activeGroup.position.y = bodyY;
      }
      if (heroCar.nitroFxGroup) {
        heroCar.nitroFxGroup.position.y = bodyY;
      }
    }

    // Live PBR Clearcoat Material Customization (Procedural + Loaded .GLB Body Paint, Finishes, Brake Calipers & Rims)
    const activeFinish = (paintStudio && paintStudio.finish) || "metallic";
    const activeCaliperHex = (paintStudio && paintStudio.caliperColor) || "#e11d48";
    const activeRimFinish = (paintStudio && paintStudio.rimFinish) || "black";

    if (sharedCaliperMat && customGlbState.lastCaliperColor !== activeCaliperHex) {
      sharedCaliperMat.color.set(activeCaliperHex);
    }
    if (customGlbState.caliperMats.length > 0 && customGlbState.lastCaliperColor !== activeCaliperHex) {
      for (let i = 0; i < customGlbState.caliperMats.length; i++) {
        customGlbState.caliperMats[i].color.set(activeCaliperHex);
      }
    }
    customGlbState.lastCaliperColor = activeCaliperHex;

    if (customGlbState.paintMats.length > 0) {
      if (activeFinish === "chameleon") {
        const hue = (elapsedSec * 0.09) % 1.0;
        _c1.setHSL(hue, 0.88, 0.52);
        for (let i = 0; i < customGlbState.paintMats.length; i++) {
          const pm = customGlbState.paintMats[i];
          if (pm.map) {
            pm.map = null;
            pm.normalMap = pbr.paintFlakeNormal;
            pm.roughnessMap = pbr.paintFlakeRoughness;
            pm.needsUpdate = true;
          }
          pm.color.copy(_c1);
          pm.metalness = 0.88;
          pm.roughness = 0.18;
          pm.clearcoat = 1.0;
          pm.clearcoatRoughness = 0.04;
          pm.envMapIntensity = isMenuGarage ? 1.40 : 1.20;
        }
        customGlbState.lastFinish = activeFinish;
        customGlbState.lastLivery = heroLivery;
      } else if (customGlbState.lastFinish !== activeFinish || customGlbState.lastLivery !== heroLivery) {
        customGlbState.lastFinish = activeFinish;
        customGlbState.lastLivery = heroLivery;
        const wantCarbonMap = activeFinish === "carbon";
        for (let i = 0; i < customGlbState.paintMats.length; i++) {
          const pm = customGlbState.paintMats[i];
          const hasCarbonMap = pm.map === pbr.carbonAlbedo;
          if (wantCarbonMap !== hasCarbonMap) {
            pm.map = wantCarbonMap ? pbr.carbonAlbedo : null;
            pm.normalMap = wantCarbonMap ? pbr.carbonNormal : pbr.paintFlakeNormal;
            pm.roughnessMap = wantCarbonMap ? pbr.carbonRoughness : pbr.paintFlakeRoughness;
            pm.needsUpdate = true;
          }
          if (activeFinish === "carbon") {
            pm.color.set("#ffffff");
            pm.metalness = 0.35;
            pm.roughness = 0.38;
            pm.clearcoat = 1.0;
            pm.clearcoatRoughness = 0.08;
            pm.envMapIntensity = 1.15;
          } else if (activeFinish === "matte") {
            pm.color.set(heroLivery);
            pm.metalness = 0.14;
            pm.roughness = 0.84;
            pm.clearcoat = 0.0;
            pm.clearcoatRoughness = 0.65;
            pm.envMapIntensity = 0.45;
          } else if (activeFinish === "gloss") {
            // Gloss Clearcoat: deep wet mirror clearcoat with low metalness
            pm.color.set(heroLivery);
            pm.metalness = 0.16;
            pm.roughness = 0.11;
            pm.clearcoat = 1.0;
            pm.clearcoatRoughness = 0.03;
            pm.envMapIntensity = isMenuGarage ? 1.35 : 1.15;
          } else if (activeFinish === "chrome") {
            pm.color.set(heroLivery).lerp(_c2.set("#ffffff"), 0.45);
            pm.metalness = 1.0;
            pm.roughness = 0.08;
            pm.clearcoat = 1.0;
            pm.clearcoatRoughness = 0.04;
            pm.envMapIntensity = isMenuGarage ? 1.50 : 1.35;
          } else {
            // Metallic: MeshPhysicalMaterial (clearcoat: 1.0, clearcoatRoughness: 0.08, metalness: 0.68)
            pm.color.set(heroLivery);
            pm.metalness = 0.68;
            pm.roughness = 0.20;
            pm.clearcoat = 1.0;
            pm.clearcoatRoughness = 0.08;
            pm.envMapIntensity = isMenuGarage ? 1.35 : 1.15;
          }
        }
      }
    }

    if (customGlbState.rimMats.length > 0 && customGlbState.lastRimFinish !== activeRimFinish) {
      customGlbState.lastRimFinish = activeRimFinish;
      const rimMap = {
        chrome: { c: 0xf1f5f9, m: 0.98, r: 0.09 },
        silver: { c: 0xe6ecf5, m: 0.96, r: 0.18 },
        black: { c: 0x161a22, m: 0.52, r: 0.36 },
        gold: { c: 0xf5b932, m: 0.95, r: 0.20 },
        bronze: { c: 0xb87333, m: 0.88, r: 0.24 },
        cyan: { c: 0x06d6f0, m: 0.85, r: 0.20 },
      };
      const rCfg = rimMap[activeRimFinish] || rimMap.chrome;
      for (let i = 0; i < customGlbState.rimMats.length; i++) {
        const rm = customGlbState.rimMats[i];
        if (rm.color) rm.color.setHex(rCfg.c);
        if (typeof rm.metalness === "number") rm.metalness = rCfg.m;
        if (typeof rm.roughness === "number") rm.roughness = rCfg.r;
      }
    }

    // Live Visual Aero Kit / Rear Wing & Trim Accent Toggle on Loaded .GLB Supercars
    const activeAeroKit = (paintStudio && paintStudio.aeroKit) || "stock";
    const isDodgeDart = /dodge[_-]?dart/i.test(customGlbState.activeGlbPath || "") || heroKey === "dodge-dart-gt";
    const rearWingOn = isDodgeDart
      ? false
      : (paintStudio && typeof paintStudio.rearWing === "boolean" ? paintStudio.rearWing : true);
    const aeroTrimHex = (paintStudio && (paintStudio.aeroTrimColor || paintStudio.accent || paintStudio.caliperColor)) || "#00f0ff";
    const aeroSig = `${activeAeroKit}|${rearWingOn}|${aeroTrimHex}|${isDodgeDart ? "dart" : "std"}`;
    if (customGlbState.activeGroup && customGlbState.lastAeroSignature !== aeroSig) {
      customGlbState.lastAeroSignature = aeroSig;
      // Dodge Dart GT never mounts a rear spoiler; stock cars stay faithful to their authentic .glb silhouette
      const showCustomWing = !isDodgeDart && rearWingOn && activeAeroKit !== "stock";
      for (let i = 0; i < customGlbState.stockSpoilers.length; i++) {
        customGlbState.stockSpoilers[i].visible = !isDodgeDart && rearWingOn && activeAeroKit === "stock";
      }
      if (customGlbState.aeroWingGroup) {
        customGlbState.aeroWingGroup.visible = showCustomWing;
        const isWide = activeAeroKit === "street-wide" || activeAeroKit === "widebody-aero";
        const isLongtail = activeAeroKit === "vmax-tail" || activeAeroKit === "vmax-longtail";
        const isGtTrack = activeAeroKit === "gt-track";
        const wingScaleX = isWide ? 1.10 : isLongtail ? 0.92 : isGtTrack ? 1.05 : 1.0;
        const wingScaleY = isGtTrack ? 1.08 : 1.0;
        const wingScaleZ = isLongtail ? 1.24 : 1.0;
        customGlbState.aeroWingGroup.scale.set(wingScaleX, wingScaleY, wingScaleZ);
      }
      if (customGlbState.aeroSplitterGroup) {
        customGlbState.aeroSplitterGroup.visible = !isDodgeDart && activeAeroKit !== "stock";
      }
      for (let i = 0; i < customGlbState.aeroTrimMats.length; i++) {
        customGlbState.aeroTrimMats[i].color.set(aeroTrimHex);
      }
    }

    // Session 12 — Live Paint Studio PBR Finishes, Racing Stripes, Rim Finishes & 3D License Plate
    if (paintStudio && heroCar.paintMat) {
      const fin = paintStudio.finish || "metallic";
      if (fin === "chameleon") {
        if (heroCar.paintMat.map) {
          heroCar.paintMat.map = null;
          heroCar.paintMat.normalMap = pbr.paintFlakeNormal;
          heroCar.paintMat.roughnessMap = pbr.paintFlakeRoughness;
          heroCar.paintMat.needsUpdate = true;
        }
        const hue = (elapsedSec * 0.09) % 1.0;
        _c1.setHSL(hue, 0.88, 0.52);
        heroCar.paintMat.color.copy(_c1);
        if (heroCar.reflectMat) heroCar.reflectMat.color.copy(_c1);
        heroCar.paintMat.metalness = 0.92;
        heroCar.paintMat.roughness = 0.20;
        heroCar.paintMat.clearcoat = 1.0;
        heroCar.paintMat.clearcoatRoughness = 0.02;
        heroCar.paintMat.envMapIntensity = 1.40;
        heroCar.paintMat.normalScale.set(0.11, 0.11);
        heroCar.lastFinish = fin;
      } else if (heroCar.lastFinish !== fin || heroCar.lastAppliedLivery !== heroLivery) {
        heroCar.lastFinish = fin;
        heroCar.lastAppliedLivery = heroLivery;
        const wantCarbonMap = fin === "carbon";
        const hasCarbonMap = heroCar.paintMat.map === pbr.carbonAlbedo;
        if (wantCarbonMap !== hasCarbonMap) {
          heroCar.paintMat.map = wantCarbonMap ? pbr.carbonAlbedo : null;
          heroCar.paintMat.normalMap = wantCarbonMap ? pbr.carbonNormal : pbr.paintFlakeNormal;
          heroCar.paintMat.roughnessMap = wantCarbonMap ? pbr.carbonRoughness : pbr.paintFlakeRoughness;
          heroCar.paintMat.needsUpdate = true;
        }
        if (fin === "carbon") {
          heroCar.paintMat.color.set("#ffffff");
          heroCar.paintMat.metalness = 0.35;
          heroCar.paintMat.roughness = 0.38;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.04;
          heroCar.paintMat.envMapIntensity = 1.15;
          heroCar.paintMat.normalScale.set(0.75, 0.75);
        } else if (fin === "matte") {
          heroCar.paintMat.color.set(heroLivery);
          heroCar.paintMat.metalness = 0.14;
          heroCar.paintMat.roughness = 0.84;
          heroCar.paintMat.clearcoat = 0.0;
          heroCar.paintMat.envMapIntensity = 0.45;
          heroCar.paintMat.normalScale.set(0.06, 0.06);
        } else if (fin === "gloss") {
          heroCar.paintMat.color.set(heroLivery);
          heroCar.paintMat.metalness = 0.16;
          heroCar.paintMat.roughness = 0.11;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.03;
          heroCar.paintMat.envMapIntensity = isMenuGarage ? 1.35 : 1.15;
          heroCar.paintMat.normalScale.set(0.04, 0.04);
        } else if (fin === "chrome") {
          heroCar.paintMat.color.set(heroLivery).lerp(_c2.set("#ffffff"), 0.45);
          heroCar.paintMat.metalness = 1.0;
          heroCar.paintMat.roughness = 0.08;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.02;
          heroCar.paintMat.envMapIntensity = isMenuGarage ? 1.50 : 1.35;
          heroCar.paintMat.normalScale.set(0.03, 0.03);
        } else {
          heroCar.paintMat.color.set(heroLivery);
          heroCar.paintMat.metalness = 0.68;
          heroCar.paintMat.roughness = 0.20;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.08;
          heroCar.paintMat.envMapIntensity = isMenuGarage ? 1.35 : 1.15;
          heroCar.paintMat.normalScale.set(0.06, 0.06);
        }
      }

      if (heroCar.stripes && heroCar.stripeMat) {
        const st = paintStudio.stripeStyle || "none";
        heroCar.stripes.twin.visible = st === "twin";
        heroCar.stripes.center.visible = st === "center";
        heroCar.stripes.side.visible = st === "side";
        heroCar.stripeMat.color.set(paintStudio.stripeColor || "#f8fafc");
      }

      if (heroCar.rimMat && heroCar.lastRimFinish !== (paintStudio.rimFinish || "chrome")) {
        const rf = paintStudio.rimFinish || "chrome";
        heroCar.lastRimFinish = rf;
        const rimMap = {
          chrome: { c: 0xf1f5f9, m: 0.98, r: 0.09 },
          silver: { c: 0xe6ecf5, m: 0.96, r: 0.18 },
          black: { c: 0x161a22, m: 0.52, r: 0.36 },
          gold: { c: 0xf5b932, m: 0.95, r: 0.20 },
          bronze: { c: 0xb87333, m: 0.88, r: 0.24 },
          cyan: { c: 0x06d6f0, m: 0.85, r: 0.20 },
        };
        const cfg = rimMap[rf] || rimMap.chrome;
        heroCar.rimMat.color.setHex(cfg.c);
        heroCar.rimMat.metalness = cfg.m;
        heroCar.rimMat.roughness = cfg.r;
      }

      const nextPlate = String(paintStudio.plateText || "HORIZON").toUpperCase().slice(0, 8);
      if (heroCar.plateCtx && heroCar.plateTex && heroCar.lastPlateText !== nextPlate) {
        heroCar.lastPlateText = nextPlate;
        const ctx = heroCar.plateCtx;
        ctx.fillStyle = "#0b0f1a";
        ctx.fillRect(0, 0, 256, 64);
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 6;
        ctx.strokeRect(4, 4, 248, 56);
        ctx.fillStyle = "#f59e0b";
        ctx.fillRect(10, 10, 236, 12);
        ctx.fillStyle = "#090b10";
        ctx.font = "900 9px monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("APEX HORIZON FESTIVAL", 128, 16);
        ctx.fillStyle = "#f8fafc";
        ctx.font = "900 32px monospace";
        ctx.fillText(nextPlate || "HORIZON", 128, 43);
        heroCar.plateTex.needsUpdate = true;
      }
    }

    // Wheel rotation, front wheel steering & independent 4-wheel raycast suspension travel
    wheelSpinAngle += isMenuGarage ? 0 : (speedKmh / 3.6) * dt * 2.6;
    const steerVis = isMenuGarage ? -0.14 : Math.max(-0.42, Math.min(0.42, (player.steerAngle || 0) * 0.72));
    for (let i = 0; i < heroCar.wheels.length; i++) {
      heroCar.wheels[i].rotation.x = wheelSpinAngle;
    }
    for (let i = 0; i < customGlbState.boundWheels.length; i++) {
      customGlbState.boundWheels[i].rotation.x = wheelSpinAngle;
    }
    for (let i = 0; i < heroCar.frontPivots.length; i++) {
      heroCar.frontPivots[i].rotation.y = steerVis;
    }
    for (let i = 0; i < customGlbState.frontSteerPivots.length; i++) {
      customGlbState.frontSteerPivots[i].rotation.y = steerVis;
    }
    if (heroCar.wheelPivots && heroCar.wheelBaseY && player.suspension && player.suspension.wheelOffsetY) {
      const offsets = player.suspension.wheelOffsetY;
      const prevOffsets = player.suspension.prevWheelOffsetY;
      for (let i = 0; i < heroCar.wheelPivots.length && i < offsets.length; i++) {
        const interpOff = (!isMenuGarage && hasPrev && prevOffsets)
          ? (prevOffsets[i] + (offsets[i] - prevOffsets[i]) * alpha)
          : (isMenuGarage ? 0 : offsets[i]);
        heroCar.wheelPivots[i].position.y = heroCar.wheelBaseY[i] + interpOff;
      }
    }

    // Session 12: Dynamic Incandescent Brake-Rotor Heat Glow (GLB Wheel Hubs + Procedural Fallback) + Taillight Intensification
    const isBraking = !isMenuGarage && (Boolean(braking) || Boolean(player.brakeLights) || (player.driftAngleDeg > 14 && speedKmh > 55));
    if (isBraking && speedKmh > 24) {
      const heatRate = 1.65 + Math.min(1.6, speedKmh / 120);
      brakeHeat = Math.min(1.0, brakeHeat + dt * heatRate);
    } else {
      const coolRate = isRain > 0.5 ? 1.15 : 0.68;
      brakeHeat = Math.max(0.0, brakeHeat - dt * coolRate);
    }
    const rotorGlowActive = Boolean(cfg.brakeRotorGlow) && !isMenuGarage && brakeHeat > 0.03;
    if (customGlbState.brakeRotorMat && customGlbState.brakeRotorMeshes.length > 0) {
      for (let ri = 0; ri < customGlbState.brakeRotorMeshes.length; ri++) {
        customGlbState.brakeRotorMeshes[ri].visible = rotorGlowActive;
      }
      if (rotorGlowActive) {
        // Cherry red → crimson-orange → incandescent amber-yellow thermal ramp
        const tHot = Math.max(0, Math.min(1, (brakeHeat - 0.15) / 0.85));
        customGlbState.brakeRotorMat.toneMapped = true;
        customGlbState.brakeRotorMat.emissive.setRGB(
          0.75 + tHot * 0.25,
          0.06 + tHot * tHot * 0.54,
          tHot * tHot * tHot * 0.14
        );
        customGlbState.brakeRotorMat.emissiveIntensity = highTier
          ? Math.min(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax, 0.65 + brakeHeat * 1.15)
          : ((0.65 + brakeHeat * 3.1) * cfg.emissiveScale);
        customGlbState.brakeRotorMat.opacity = Math.min(0.92, brakeHeat * 0.95);
      } else {
        customGlbState.brakeRotorMat.emissiveIntensity = 0.0;
        customGlbState.brakeRotorMat.opacity = 0.0;
      }
    }
    if (heroCar.brakeDiscMat) {
      heroCar.brakeDiscMat.toneMapped = true;
      if (rotorGlowActive) {
        heroCar.brakeDiscMat.emissive.setHex(brakeHeat > 0.72 ? 0xff7a12 : 0xff3008);
        heroCar.brakeDiscMat.emissiveIntensity = highTier
          ? Math.min(HIGH_TIER_LIGHTING_CONFIG.carLightEmissiveMax, brakeHeat * 1.7)
          : (brakeHeat * 2.8 * cfg.emissiveScale);
      } else {
        heroCar.brakeDiscMat.emissive.setHex(0x283240);
        heroCar.brakeDiscMat.emissiveIntensity = isMenuGarage ? 0.35 : 0.0;
      }
    }
    if (heroCar.headMat) {
      heroCar.headMat.toneMapped = true;
      heroCar.headMat.emissiveIntensity = highTier
        ? (isMenuGarage ? 1.65 : 1.60)
        : ((isMenuGarage ? 1.85 : 1.65) * cfg.emissiveScale);
    }
    if (heroCar.ringMat) {
      heroCar.ringMat.toneMapped = true;
      heroCar.ringMat.emissiveIntensity = highTier
        ? (isMenuGarage ? 1.65 : 1.55)
        : ((isMenuGarage ? 1.85 : 1.45) * cfg.emissiveScale);
    }
    if (heroCar.tailMat) {
      heroCar.tailMat.toneMapped = true;
      heroCar.tailMat.emissiveIntensity = highTier
        ? (isMenuGarage ? 1.45 : (isBraking ? 1.80 : 1.45))
        : ((isMenuGarage ? 1.35 : (isBraking ? 2.8 : 1.35)) * cfg.emissiveScale);
    }
    const hornPulse = (player.hornFlash || 0) > 0 ? 1.55 : 1.0;
    const headlightsNeedSpot = !isMenuGarage && (todPreset === "night" || todPreset === "dusk" || todPreset === "dawn" || (player.hornFlash || 0) > 0);
    const spotIntensity = headlightsNeedSpot
      ? (highTier
        ? Math.min(
            HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity,
            (todPreset === "night" ? 1.45 : (todPreset === "dusk" || todPreset === "dawn") ? 1.25 : 0.85) * (1 + isRain * 0.06) * (hornPulse > 1 ? 1.05 : 1.0)
          )
        : (todPreset === "night" ? 22 : todPreset === "dusk" || todPreset === "dawn" ? 11 : 6) * (1 + isRain * 0.32) * hornPulse)
      : 0;
    for (let i = 0; i < heroCar.headSpots.length; i++) {
      // On high-DPI tablets, combine twin SpotLights into 1 strong ground-projected beam to halve per-fragment SpotLight ALU
      const useThisSpot = headlightsNeedSpot && (!isTouchHighDpr || i === 0);
      const wantVis = useThisSpot && (cfg.accentPointLights || quality === "medium");
      if (heroCar.headSpots[i].visible !== wantVis) heroCar.headSpots[i].visible = wantVis;
      if (highTier) {
        heroCar.headSpots[i].distance = HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxDistance;
        heroCar.headSpots[i].decay = HIGH_TIER_LIGHTING_CONFIG.headlightSpotDecay;
        heroCar.headSpots[i].intensity = wantVis
          ? Math.min(HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity, cfg.accentPointLights ? spotIntensity : spotIntensity * 0.85)
          : 0;
      } else {
        const mobileBoost = isTouchHighDpr ? 1.42 : 1.0;
        heroCar.headSpots[i].intensity = wantVis
          ? (cfg.accentPointLights ? spotIntensity * mobileBoost : spotIntensity * 0.65 * mobileBoost)
          : 0;
      }
    }
    if (heroCar.reflectMat) {
      heroCar.reflectMat.opacity = isMenuGarage ? 0.10 : (isRain > 0.5 ? 0.44 : 0.24);
    }
    // Toggleable Colored Neon Underglow Beneath Chassis (Soft Ground Glow Ring + PointLight in BOTH Showroom & Races)
    const effectiveUnderglow = (!underglowColor || underglowColor === "off")
      ? null
      : underglowColor;
    if (heroCar.underglowQuad && heroCar.underglowMat) {
      if (effectiveUnderglow) {
        heroCar.underglowQuad.visible = true;
        heroCar.underglowMat.color.set(effectiveUnderglow);
        const boostGlow = !isMenuGarage && player.nitroActive ? 0.16 : 0;
        const baseGlow = isMenuGarage ? 0.56 : (todPreset === "night" ? 0.80 : 0.64);
        heroCar.underglowMat.opacity = Math.min(0.92, baseGlow + boostGlow + Math.sin(elapsedSec * 4.0) * 0.05);
        if (heroCar.underglowRing && heroCar.underglowRingMat) {
          heroCar.underglowRing.visible = true;
          heroCar.underglowRingMat.color.set(effectiveUnderglow);
          heroCar.underglowRingMat.opacity = Math.min(0.75, (isMenuGarage ? 0.42 : 0.56) + boostGlow * 0.6 + Math.sin(elapsedSec * 3.6) * 0.05);
        }
      } else {
        heroCar.underglowQuad.visible = false;
        if (heroCar.underglowRing) heroCar.underglowRing.visible = false;
      }
    }
    // Underglow PointLight — visibility stable per mode/preset, modulated via intensity only (zero mid-race shader recompiles!)
    const wantUnderglowVis = quality !== "dodo" && !isMenuGarage;
    if (heroUnderglowLight.visible !== wantUnderglowVis) heroUnderglowLight.visible = wantUnderglowVis;
    if (wantUnderglowVis && effectiveUnderglow) {
      heroUnderglowLight.color.set(effectiveUnderglow);
      heroUnderglowLight.position.set(px, py + 0.30, pz);
      heroUnderglowLight.intensity = highTier
        ? Math.min(HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity, (cfg.accentPointLights ? 1.25 : 0.95) + (player.nitroActive ? 0.25 : 0))
        : ((cfg.accentPointLights ? 2.4 : 1.6) + (player.nitroActive ? 1.2 : 0));
    } else {
      heroUnderglowLight.intensity = 0;
    }
    // Track brake glow intensity for telemetry; physical rear bounce light shares heroNitroLight slot (saves 1 dynamic PointLight!)
    const brakeBounceActive = Boolean(cfg.accentPointLights && !isMenuGarage && isBraking);
    heroBrakeGlowLight.intensity = brakeBounceActive ? (highTier ? 1.2 : 3.2) : 0;

    // Volumetric GLSL Afterburner Plumes, Mach Shock Diamonds, Ignition Shock Rings & Unified Rear Bounce Light
    const nitroOn = !isMenuGarage && !player.wrecked && Boolean(player.nitroActive) && mode === "playing";
    const shiftPop = !nitroOn && !isMenuGarage && !player.wrecked && (player.shiftFlameTimer || 0) > 0 && mode === "playing";
    const shock = nitroOn ? Math.max(0, Math.min(1, player.nitroShockwave || 0)) : 0;
    const spool = nitroOn ? Math.max(0.55, Math.min(1.15, player.nitroSpool || 0.9)) : 0;
    const showFlames = nitroOn || shiftPop;

    if (nitroOn && !wasHeroNitroActive) {
      shockRingPulseTimer = 0.16;
      const ports = heroCar.activeExhaustPorts || [[0, 0.32, -2.14, 1.0]];
      const p0 = ports[0];
      const ry = p0 ? p0[1] : 0.32;
      const rz = p0 ? p0[2] : -2.14;
      const nfx = Math.sin(pYaw);
      const nfz = Math.cos(pYaw);
      spawnNitroShockRing(px + nfx * (rz - 0.12), py + ry, pz + nfz * (rz - 0.12), pYaw, -nfx * 4.5, -nfz * 4.5, shock > 0.15);
    } else if (nitroOn && shock > 0.25) {
      shockRingPulseTimer -= dt;
      if (shockRingPulseTimer <= 0) {
        shockRingPulseTimer = 0.22;
        const ports = heroCar.activeExhaustPorts || [[0, 0.32, -2.14, 1.0]];
        const p0 = ports[0];
        const ry = p0 ? p0[1] : 0.32;
        const rz = p0 ? p0[2] : -2.14;
        const nfx = Math.sin(pYaw);
        const nfz = Math.cos(pYaw);
        spawnNitroShockRing(px + nfx * (rz - 0.14), py + ry, pz + nfz * (rz - 0.14), pYaw, -nfx * 5.2, -nfz * 5.2, true);
      }
    }
    wasHeroNitroActive = nitroOn;

    if (heroCar.exhaustFlames && heroCar.exhaustFlames.length > 0) {
      const activeCount = heroCar.activeExhaustCount || heroCar.exhaustFlames.length;
      for (let fi = 0; fi < heroCar.exhaustFlames.length; fi++) {
        const fl = heroCar.exhaustFlames[fi];
        const visible = showFlames && fi < activeCount;
        fl.visible = visible;
        if (visible) {
          const baseSc = fl.userData.baseScale || 1.0;
          const flicker = 0.86 + Math.sin(elapsedSec * 74.0 + fi * 2.15) * 0.16 + Math.cos(elapsedSec * 49.0 + fi) * 0.08;
          const lenScale = nitroOn
            ? baseSc * (0.94 + spool * 0.38 + shock * 0.55) * flicker
            : baseSc * 0.58 * flicker;
          const radScale = nitroOn
            ? baseSc * (0.92 + shock * 0.24 + Math.sin(elapsedSec * 62.0 + fi) * 0.05)
            : baseSc * 0.78;
          fl.scale.set(radScale, radScale, lenScale);
        }
      }

      if (heroCar.flameShaderMat && heroCar.flameFinShaderMat) {
        const modeVal = nitroOn ? 0.0 : 1.0;
        const intensityVal = nitroOn ? (0.95 + shock * 0.35) : 0.88;
        heroCar.flameShaderMat.uniforms.uTime.value = elapsedSec;
        heroCar.flameShaderMat.uniforms.uIntensity.value = intensityVal;
        heroCar.flameShaderMat.uniforms.uShockwave.value = shock;
        heroCar.flameShaderMat.uniforms.uMode.value = modeVal;

        heroCar.flameFinShaderMat.uniforms.uTime.value = elapsedSec;
        heroCar.flameFinShaderMat.uniforms.uIntensity.value = intensityVal * 0.92;
        heroCar.flameFinShaderMat.uniforms.uShockwave.value = shock;
        heroCar.flameFinShaderMat.uniforms.uMode.value = modeVal;
      }

      if (heroCar.throatGlowMat) {
        if (nitroOn) {
          heroCar.throatGlowMat.color.setHex(shock > 0.2 ? 0xe879f9 : 0x7df9ff);
          heroCar.throatGlowMat.opacity = 0.88 + Math.sin(elapsedSec * 58.0) * 0.1;
        } else {
          heroCar.throatGlowMat.color.setHex(0xff9b21);
          heroCar.throatGlowMat.opacity = 0.82;
        }
      }
    }

    const wantRearLightVis = !isMenuGarage && ((cfg.nitroFxLevel || 0) >= 2 || Boolean(cfg.accentPointLights));
    if (heroNitroLight.visible !== wantRearLightVis) heroNitroLight.visible = wantRearLightVis;
    if (wantRearLightVis && (cfg.nitroFxLevel || 0) >= 2 && showFlames) {
      heroNitroLight.position.set(px - Math.sin(pYaw) * 2.65, py + 0.44, pz - Math.cos(pYaw) * 2.65);
      if (nitroOn) {
        heroNitroLight.color.setHex(shock > 0.22 ? 0xa855f7 : 0x00e5ff);
        const levelMult = (cfg.nitroFxLevel || 0) >= 3 ? 1.0 : 0.75;
        heroNitroLight.intensity = highTier
          ? Math.min(HIGH_TIER_LIGHTING_CONFIG.headlightSpotMaxIntensity, (1.15 + shock * 0.35 + Math.sin(elapsedSec * 46.0) * 0.08) * levelMult)
          : ((4.6 + shock * 2.8 + Math.sin(elapsedSec * 46.0) * 0.55) * levelMult);
      } else {
        heroNitroLight.color.setHex(0xff7b1a);
        heroNitroLight.intensity = highTier ? 1.1 : 2.6;
      }
    } else if (wantRearLightVis && brakeBounceActive) {
      heroNitroLight.position.set(px - Math.sin(pYaw) * 2.55, py + 0.42, pz - Math.cos(pYaw) * 2.55);
      heroNitroLight.color.setHex(0xff1624);
      heroNitroLight.intensity = highTier ? 1.2 : 3.2;
    } else {
      heroNitroLight.intensity = 0;
    }

    // Ghost Hologram
    if (ghost && (mode === "playing" || mode === "photo")) {
      if (!ghostCar) {
        ghostCar = createCompositeCar("ghost-holo", "#38bdf8", false);
        scene.add(ghostCar.root);
      }
      ghostCar.root.visible = true;
      ghostCar.root.position.set(ghost.x, ghost.y + 0.04, ghost.z);
      ghostCar.root.rotation.set(ghost.pitch || 0, ghost.yaw || 0, ghost.roll || 0);
    } else if (ghostCar) {
      ghostCar.root.visible = false;
    }

    // Collectible 3D XP Bonus Boards (hidden in Garage Showroom)
    const totalBoards = !isMenuGarage && bonusBoards ? bonusBoards.length : 0;
    const spin = elapsedSec * 1.4;
    for (let i = 0; i < totalBoards; i++) {
      const b = bonusBoards[i];
      const mesh = getBonusBoardMesh(i);
      if (b.smashed) {
        mesh.visible = false;
      } else {
        mesh.visible = true;
        mesh.position.set(b.x, b.y + Math.sin(spin * 1.8 + i) * 0.16, b.z);
        mesh.rotation.y = b.yaw + Math.sin(spin + i) * 0.35;
      }
    }
    for (let i = totalBoards; i < bonusBoardPool.length; i++) {
      bonusBoardPool[i].visible = false;
    }

    // Session 8 — Dynamic Racing Line & Head-to-Head Golden Finish Beacon
    if (racingLineMesh) {
      racingLineMesh.visible = Boolean(showRacingLine) && mode === "playing";
    }
    if (!isMenuGarage && duel && duel.active) {
      duelBeaconGroup.visible = true;
      duelBeaconGroup.position.set(duel.finishX, duel.finishY, duel.finishZ);
      duelBeamMat.color.setHex(0xfbbf24);
      duelRingMat.color.setHex(0xfef08a);
      const pulse = 0.88 + Math.sin(elapsedSec * 5.2) * 0.14;
      duelBeamMat.opacity = 0.28 + Math.sin(elapsedSec * 4.5) * 0.10;
      duelRingMesh.scale.set(pulse, pulse, 1);
      duelRingMesh.rotation.z = elapsedSec * 1.8;
      duelDiamondMesh.rotation.y = elapsedSec * 2.4;
      duelDiamondMesh.position.y = 7.4 + Math.sin(elapsedSec * 3.5) * 0.85;
    } else if (!isMenuGarage && eliminator && eliminator.active && eliminator.round === 3) {
      duelBeaconGroup.visible = true;
      duelBeaconGroup.position.set(eliminator.finishX, eliminator.finishY, eliminator.finishZ);
      duelBeamMat.color.setHex(0xf43f5e);
      duelRingMat.color.setHex(0xfbbf24);
      const pulse = 0.92 + Math.sin(elapsedSec * 6.5) * 0.18;
      duelBeamMat.opacity = 0.34 + Math.sin(elapsedSec * 5.5) * 0.12;
      duelRingMesh.scale.set(pulse, pulse, 1);
      duelRingMesh.rotation.z = elapsedSec * 2.4;
      duelDiamondMesh.rotation.y = elapsedSec * 3.0;
      duelDiamondMesh.position.y = 8.0 + Math.sin(elapsedSec * 4.2) * 0.95;
    } else {
      duelBeaconGroup.visible = false;
    }

    // Session 12 — Hovering 3D Horizon Arcade Festival Blimp
    if (!isMenuGarage && arcade && arcade.active) {
      arcadeBlimpGroup.visible = true;
      arcadeBlimpGroup.position.set(arcade.blimpX, arcade.blimpY + Math.sin(elapsedSec * 1.6) * 1.4, arcade.blimpZ);
      arcadeBlimpGroup.rotation.y = elapsedSec * 0.25;
      blimpConeMat.opacity = 0.14 + Math.sin(elapsedSec * 4.0) * 0.05;
    } else {
      arcadeBlimpGroup.visible = false;
    }

    // Proving Grounds Arena Dynamic Visuals (Crown Zone Pulse, Boost Strips & Respawning Score Targets)
    if (!isMenuGarage && activeTrack && activeTrack.isArena) {
      if (arenaCrownRingMesh && arenaCrownBeaconMat) {
        const holding = Boolean(player.inCrownZone);
        const pulse = 0.96 + Math.sin(elapsedSec * (holding ? 7.5 : 3.2)) * 0.04;
        arenaCrownRingMesh.scale.set(pulse, pulse, 1);
        arenaCrownBeaconMat.color.setHex(holding ? 0x10b981 : 0xfbbf24);
        arenaCrownBeaconMat.opacity = holding ? 0.28 + Math.sin(elapsedSec * 6.0) * 0.08 : 0.14 + Math.sin(elapsedSec * 2.8) * 0.05;
      }
      if (arenaBoostMat) {
        arenaBoostMat.toneMapped = true;
        arenaBoostMat.emissiveIntensity = highTier
          ? (1.34 + Math.sin(elapsedSec * 6.5) * 0.14)
          : (2.1 + Math.sin(elapsedSec * 6.5) * 0.65);
      }
      const tList = activeTrack.arenaTargets || [];
      for (let i = 0; i < arenaTargetMeshes.length && i < tList.length; i++) {
        const mesh = arenaTargetMeshes[i];
        const tg = tList[i];
        mesh.visible = Boolean(tg.active);
        if (tg.active) {
          if (mesh.userData.kind === "ring") {
            mesh.rotation.y = elapsedSec * 1.4 + i;
          } else {
            mesh.rotation.y = elapsedSec * 1.9 + i;
            mesh.position.y = mesh.userData.baseY + Math.sin(elapsedSec * 3.1 + i) * 0.22;
          }
        }
      }
    }

    // Active Racing Checkpoint Gate (Circuit & Sprint)
    if (!isMenuGarage && state.activeCheckpoint && mode === "playing") {
      const cp = state.activeCheckpoint;
      checkpointGateGroup.visible = true;
      checkpointGateGroup.position.set(cp.x, cp.y || 0, cp.z);
      checkpointGateGroup.rotation.y = cp.yaw || 0;
      cpBeamMat.opacity = 0.2 + Math.sin(elapsedSec * 5.2) * 0.08;
    } else {
      checkpointGateGroup.visible = false;
    }

    // AI Rivals, Traffic & LAN Remotes (hidden while showcasing hero car in Garage Showroom)
    for (const entry of rivalPool.values()) entry.root.visible = false;
    if (!isMenuGarage) {
      for (let i = 0; i < rivals.length; i++) {
        const r = rivals[i];
        const car = ensureVehicleEntry(rivalPool, `r_${i}`, r.vehicle || "valkyrie-gt", r.livery || "#06b6d4", false);
        car.root.position.set(r.x, r.y, r.z);
        car.root.rotation.set(r.pitch || 0, r.yaw || 0, r.roll || 0);
        setCarGhostVisual(car, (r.spawnGhostTimer || 0) > 0);
        for (let w = 0; w < car.wheels.length; w++) car.wheels[w].rotation.x = r.wrecked ? 0 : wheelSpinAngle * 0.9;
      }
    }

    for (const entry of trafficPool.values()) entry.root.visible = false;
    if (!isMenuGarage && traffic) {
      for (let i = 0; i < traffic.length; i++) {
        const t = traffic[i];
        const car = ensureVehicleEntry(trafficPool, `t_${i}`, "traffic-sedan", t.livery || "#94a3b8", false);
        car.root.position.set(t.x, t.y, t.z);
        car.root.rotation.set(t.pitch || 0, t.yaw || 0, t.roll || 0);
        setCarGhostVisual(car, (t.spawnGhostTimer || 0) > 0);
        for (let w = 0; w < car.wheels.length; w++) car.wheels[w].rotation.x = t.wrecked ? 0 : wheelSpinAngle * 0.4;
      }
    }

    // Clean Remote Peer Render + Immediate Pruning of Disconnected IDs (zero per-frame Set allocation)
    _activeRemoteIds.clear();
    if (!isMenuGarage) {
      for (let i = 0; i < remotes.length; i++) {
        const rm = remotes[i];
        const rId = rm.id || `rm_${i}`;
        _activeRemoteIds.add(rId);
        const car = ensureVehicleEntry(remotePool, rId, rm.vehicle || "apex-v10", rm.livery || "#38bdf8", false);
        syncPoolCarGlb(car, rm.vehicle || "apex-v10", rm.rosterCarId || "", rm.livery || "#38bdf8");
        car.root.position.set(rm.x, rm.y, rm.z);
        if (Array.isArray(rm.q) && rm.q.length === 4) {
          car.root.quaternion.set(rm.q[0], rm.q[1], rm.q[2], rm.q[3]);
        } else {
          car.root.rotation.set(rm.pitch || 0, rm.yaw || 0, rm.roll || 0);
        }
        const rSpin = typeof rm.wheelSpin === "number" ? rm.wheelSpin : wheelSpinAngle;
        for (let w = 0; w < car.wheels.length; w++) car.wheels[w].rotation.x = rSpin;
        const rSteer = Math.max(-0.42, Math.min(0.42, (rm.steer || 0) * 0.72));
        for (let p = 0; p < car.frontPivots.length; p++) car.frontPivots[p].rotation.y = rSteer;
        if (car.glbBoundWheels && car.glbBoundWheels.length) {
          for (let w = 0; w < car.glbBoundWheels.length; w++) car.glbBoundWheels[w].rotation.x = rSpin;
        }
        if (car.glbFrontSteerPivots && car.glbFrontSteerPivots.length) {
          for (let p = 0; p < car.glbFrontSteerPivots.length; p++) car.glbFrontSteerPivots[p].rotation.y = rSteer;
        }
        if (car.tailMat) {
          car.tailMat.toneMapped = true;
          car.tailMat.emissiveIntensity = highTier
            ? (rm.brakeLights ? 1.8 : 1.45)
            : (rm.brakeLights ? 4.4 : 1.5);
        }
        setCarGhostVisual(car, (rm.ghostMs || 0) > 0);

        // Sync remote car cyan nitro flames & drift sparks at 60 FPS with zero visual stutter
        const rmNitroOn = Boolean(rm.nitroActive && mode === "playing");
        if (car.exhaustFlames) {
          for (let f = 0; f < car.exhaustFlames.length; f++) {
            const fl = car.exhaustFlames[f];
            fl.visible = rmNitroOn;
            if (rmNitroOn) {
              const pulse = 0.85 + Math.sin(elapsedSec * 44 + f * 1.9 + i) * 0.25;
              fl.scale.set(0.95, 0.95, pulse * 1.35);
            }
          }
        }
        const rmYaw = typeof rm.yaw === "number" ? rm.yaw : 0;
        const rfx = Math.sin(rmYaw);
        const rfz = Math.cos(rmYaw);
        const rrx = rfz;
        const rrz = -rfx;
        const rvx = typeof rm.vx === "number" ? rm.vx : rfx * (rm.speedMps || 32);
        const rvz = typeof rm.vz === "number" ? rm.vz : rfz * (rm.speedMps || 32);
        if (rmNitroOn && (cfg.nitroFxLevel || 0) >= 1) {
          const ports = car.activeExhaustPorts && car.activeExhaustPorts.length ? car.activeExhaustPorts : [[0, 0.34, -2.30]];
          for (let ep = 0; ep < ports.length; ep++) {
            const pt = ports[ep];
            const ex = rm.x + rrx * pt[0] + rfx * pt[2];
            const ey = rm.y + pt[1];
            const ez = rm.z + rrz * pt[0] + rfz * pt[2];
            _nitroRgb[0] = 0.12;
            _nitroRgb[1] = 0.88;
            _nitroRgb[2] = 1.0;
            spawnParticle(
              ex,
              ey,
              ez,
              rvx * 0.2 - rfx * (14 + Math.random() * 6),
              0.35 + Math.random() * 0.5,
              rvz * 0.2 - rfz * (14 + Math.random() * 6),
              _nitroRgb,
              0.24,
              0.12
            );
            if ((cfg.nitroFxLevel || 0) >= 2 && Math.random() < 0.65) {
              spawnNitroSpark(
                ex,
                ey,
                ez,
                rvx * 0.3 - rfx * (18 + Math.random() * 8),
                0.7 + Math.random() * 1.4,
                rvz * 0.3 - rfz * (18 + Math.random() * 8),
                0.22,
                true
              );
            }
          }
        }
        if (mode === "playing" && rm.drifting && (cfg.sparkStreakBudget || 0) > 0 && Math.random() < 0.75) {
          const side = Math.random() < 0.5 ? -0.95 : 0.95;
          const sxPos = rm.x - rfx * 1.42 + rrx * side;
          const syPos = rm.y + 0.10;
          const szPos = rm.z - rfz * 1.42 + rrz * side;
          spawnSparkStreak(
            sxPos,
            syPos,
            szPos,
            rvx * 0.35 - rfx * (7 + Math.random() * 5) + (Math.random() - 0.5) * 4,
            1.4 + Math.random() * 2.2,
            rvz * 0.35 - rfz * (7 + Math.random() * 5) + (Math.random() - 0.5) * 4,
            0.22,
            rmNitroOn
          );
        }
      }
    } else {
      for (const entry of remotePool.values()) entry.root.visible = false;
    }
    if (!isMenuGarage) {
      for (const [id] of remotePool.entries()) {
        if (!_activeRemoteIds.has(id)) {
          removeRemoteCar(id);
        }
      }
    }

    // Phase 6 — Render Frame (Direct renderer.render on DODO/LOW; HDR EffectComposer + Half-Res UnrealBloomPass + OutputPass on MID/HIGH/ULTRA)
    const useComposer = Boolean(composer && !composerFailed && cfg.composerEnabled);
    if (useComposer) {
      canvas.style.filter = "";
      const boostPulse = mode === "playing"
        ? Math.min(0.65, (player.nitroSpool || 0) * 0.55)
        : 0.0;
      if (bloomPass) {
        bloomPass.enabled = Boolean(cfg.bloom.enabled);
        if (isMenuGarage) {
          // Showroom bloom guard: raise threshold above metallic clearcoat specular so ONLY true emissives glow softly
          bloomPass.threshold = Math.max(cfg.bloom.threshold, 1.38);
          bloomPass.radius = Math.min(cfg.bloom.radius, 0.22);
          bloomPass.strength = cfg.bloom.strength * 0.18;
        } else {
          // Strict selective bloom on MID/HIGH/ULTRA: threshold 0.92, strength 0.35 (MID/HIGH) / 0.45 (ULTRA), radius 0.25
          bloomPass.threshold = cfg.bloom.threshold;
          bloomPass.radius = cfg.bloom.radius;
          bloomPass.strength = cfg.bloom.strength;
        }
      }
      if (outputPass) outputPass.enabled = true;
      const motionBlurEnabled = state.motionBlur !== false;
      // Skip full-screen Forza post shader in default Garage view when no radial blur/photo filter is active
      forzaPostPass.enabled = !isMenuGarage || filterMode !== 0;
      if (forzaPostPass.enabled) {
        forzaPostPass.uniforms.uRadialBlur.value = (mode === "playing" && motionBlurEnabled)
          ? speedNorm * (0.45 + (player.nitroSpool || 0) * 0.35)
          : 0.0;
        forzaPostPass.uniforms.uBoostPulse.value = motionBlurEnabled ? boostPulse : boostPulse * 0.35;
        forzaPostPass.uniforms.uTime.value = elapsedSec;
        forzaPostPass.uniforms.uFilterMode.value = filterMode;
      }
      try {
        composer.render();
      } catch (_renderErr) {
        composerFailed = true;
        renderer.render(scene, camera);
      }
    } else {
      // Zero post-FX overhead direct render on DODO/LOW (ACESFilmicToneMapping + sRGB handled directly by WebGLRenderer)
      canvas.style.filter = CSS_FILTERS[filterMode] || "";
      renderer.render(scene, camera);
    }
  }

  // Software WebGL GPU-sync frame pacing helper with clean cancellation for visibilitychange
  let pendingRafId = 0;
  let pendingTimerId = 0;

  function cancelPendingFrame() {
    if (pendingRafId) {
      try { cancelAnimationFrame(pendingRafId); } catch (_) {}
      pendingRafId = 0;
    }
    if (pendingTimerId) {
      try { clearTimeout(pendingTimerId); } catch (_) {}
      pendingTimerId = 0;
    }
  }

  function afterDraw(cb) {
    cancelPendingFrame();
    if (!isSoftwareGl) {
      pendingRafId = requestAnimationFrame((ts) => {
        pendingRafId = 0;
        cb(ts);
      });
      return;
    }
    const gl = renderer.getContext();
    const cooldownMs = 320;
    if (!gl || typeof gl.fenceSync !== "function") {
      pendingTimerId = setTimeout(() => {
        pendingTimerId = 0;
        cb(performance.now());
      }, cooldownMs);
      return;
    }
    let sync = null;
    try {
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    } catch (_syncErr) {
      pendingTimerId = setTimeout(() => {
        pendingTimerId = 0;
        cb(performance.now());
      }, cooldownMs);
      return;
    }
    let polls = 0;
    const poll = () => {
      pendingTimerId = 0;
      polls += 1;
      let status = gl.SIGNALED;
      try {
        status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      } catch (_waitErr) {
        status = gl.SIGNALED;
      }
      if (status === gl.UNSIGNALED && polls < 60) {
        pendingTimerId = setTimeout(poll, 24);
      } else {
        try {
          if (sync) gl.deleteSync(sync);
        } catch (_delErr) {
          // ignore cleanup failure
        }
        pendingTimerId = setTimeout(() => {
          pendingTimerId = 0;
          cb(performance.now());
        }, cooldownMs);
      }
    };
    pendingTimerId = setTimeout(poll, 24);
  }

  function capturePhoto(state) {
    render(state, 0.001);
    const gl = renderer.getContext();
    if (gl) gl.finish();
    return canvas.toDataURL("image/png");
  }

  function snapCamera(player, camMode) {
    const nfx = Math.sin(player.yaw);
    const nfz = Math.cos(player.yaw);
    const dist = camMode === 0 ? 7.6 : camMode === 1 ? 5.6 : camMode === 2 ? 10.2 : -0.35;
    const height = camMode === 0 ? 2.75 : camMode === 1 ? 2.10 : camMode === 2 ? 3.65 : 1.38;
    const lookAhead = camMode === 3 ? 22.0 : camMode === 2 ? 14.5 : 12.8;
    const lookY = camMode === 3 ? 1.02 : camMode === 2 ? 1.32 : camMode === 1 ? 1.18 : 1.25;
    camYaw = player.yaw;
    camDriftOrbit = 0;
    camRollSmooth = 0;
    camSpeedPull = 0;
    camHeightSmooth = player.y + height;
    camPos[0] = player.x - nfx * dist;
    camPos[1] = player.y + height;
    camPos[2] = player.z - nfz * dist;
    camWorldSmooth[0] = camPos[0];
    camWorldSmooth[1] = camPos[1];
    camWorldSmooth[2] = camPos[2];
    camLookSmooth[0] = player.x + nfx * lookAhead;
    camLookSmooth[1] = player.y + lookY;
    camLookSmooth[2] = player.z + nfz * lookAhead;
    camWorldInit = true;
    camera.up.set(0, 1, 0);
  }

  const _defaultExhaustPorts = [[-0.42, 0.28, -2.14, 1.0], [0.42, 0.28, -2.14, 1.0]];
  function spawnExhaustFlame(player) {
    const fx = Math.sin(player.yaw);
    const fz = Math.cos(player.yaw);
    const ports = (heroCar && heroCar.activeExhaustPorts && heroCar.activeExhaustPorts.length > 0)
      ? heroCar.activeExhaustPorts
      : _defaultExhaustPorts;
    const count = Math.min(4, ports.length);
    for (let pi = 0; pi < count; pi++) {
      const pt = ports[pi];
      const wx = player.x + pt[0] * fz + pt[2] * fx;
      const wy = player.y + pt[1];
      const wz = player.z - pt[0] * fx + pt[2] * fz;
      spawnNitroSpark(
        wx,
        wy,
        wz,
        -fx * 11 + (Math.random() - 0.5) * 1.1,
        0.22 + Math.random() * 0.25,
        -fz * 11 + (Math.random() - 0.5) * 1.1,
        0.13,
        0.20, 0.32,
        _exhaustFlameRgb
      );
      spawnParticle(
        wx - fx * 0.15,
        wy,
        wz - fz * 0.15,
        -fx * 8.5 + (Math.random() - 0.5) * 0.8,
        0.16,
        -fz * 8.5 + (Math.random() - 0.5) * 0.8,
        0.12,
        0.28, 0.34, 0.28,
        _exhaustFlameRgb,
        1
      );
    }
  }

  function getGraphicsState() {
    const passes = composer && Array.isArray(composer.passes) ? composer.passes : [];
    const lastPass = passes.length > 0 ? passes[passes.length - 1] : null;
    const shadowTypeName = !renderer.shadowMap.enabled
      ? "none"
      : activePresetConfig.shadowType || "PCFShadowMap";
    return {
      preset: quality,
      pixelRatio: renderer.getPixelRatio(),
      toneMapping: renderer.toneMapping === THREE.ACESFilmicToneMapping ? "ACESFilmicToneMapping" : String(renderer.toneMapping),
      toneMappingExposure: renderer.toneMappingExposure,
      outputColorSpace: renderer.outputColorSpace,
      environmentActive: Boolean(scene.environment),
      environmentIntensity: scene.environmentIntensity,
      hemiLight: {
        visible: hemiLight.visible,
        skyColor: hemiLight.color.getHex(),
        groundColor: hemiLight.groundColor.getHex(),
        intensity: hemiLight.intensity,
      },
      shadowsEnabled: renderer.shadowMap.enabled,
      shadowType: shadowTypeName,
      sunLightCastShadow: sunLight.castShadow,
      sunLightIntensity: sunLight.intensity,
      sunShadowMapSize: sunLight.shadow.mapSize.x,
      sunShadowBias: sunLight.shadow.bias,
      sunShadowNormalBias: sunLight.shadow.normalBias,
      sunShadowFrustum: Math.abs(sunLight.shadow.camera.right),
      fog: {
        enabled: Boolean(scene.fog),
        color: fog.color.getHex(),
        density: fog.density,
        inTunnelOrBridge: cameraInTunnelOrBridge,
      },
      road: roadMat
        ? {
            roughness: roadMat.roughness,
            metalness: roadMat.metalness,
            envMapIntensity: roadMat.envMapIntensity,
            effectiveEnvIntensity: Number((roadMat.envMapIntensity * scene.environmentIntensity).toFixed(3)),
          }
        : null,
      headlightSpot: heroCar && heroCar.headSpots && heroCar.headSpots[0]
        ? {
            intensity: heroCar.headSpots[0].intensity,
            distance: heroCar.headSpots[0].distance,
            decay: heroCar.headSpots[0].decay,
          }
        : null,
      composerEnabled: Boolean(composer && activePresetConfig.composerEnabled),
      composerHalfFloat: composerUsesHalfFloat,
      outputPassLast: Boolean(outputPass && lastPass === outputPass),
      outputPassEnabled: Boolean(outputPass && outputPass.enabled),
      bloom: bloomPass
        ? {
            enabled: bloomPass.enabled,
            threshold: bloomPass.threshold,
            strength: bloomPass.strength,
            radius: bloomPass.radius,
          }
        : null,
      accentPointLights: activePresetConfig.accentPointLights,
      emissiveScale: activePresetConfig.emissiveScale,
      brakeGlowIntensity: heroBrakeGlowLight.intensity,
      underglowLightIntensity: heroUnderglowLight.intensity,
      garageLighting: garageShowroom.getLightingState(),
    };
  }

  const _projVec = new THREE.Vector3();
  function projectWorldToScreen(x, y, z, out) {
    const target = out || { x: 0, y: 0, visible: false, dist: 0 };
    if (!camera || !renderer || !renderer.domElement) {
      target.visible = false;
      return target;
    }
    const dx = x - camera.position.x;
    const dy = y - camera.position.y;
    const dz = z - camera.position.z;
    const dist = Math.hypot(dx, dy, dz);
    target.dist = dist;
    _projVec.set(x, y, z);
    _projVec.project(camera);
    if (_projVec.z < -1 || _projVec.z > 1) {
      target.visible = false;
      return target;
    }
    const w = renderer.domElement.clientWidth || window.innerWidth || 1280;
    const h = renderer.domElement.clientHeight || window.innerHeight || 720;
    const sx = (_projVec.x * 0.5 + 0.5) * w;
    const sy = (-_projVec.y * 0.5 + 0.5) * h;
    target.x = sx;
    target.y = sy;
    target.visible = sx >= -40 && sx <= w + 40 && sy >= 24 && sy <= h - 48;
    return target;
  }

  const engineApi = {
    isSoftwareGl,
    tuning,
    getQuality,
    setQuality,
    applyGraphicsPreset,
    getGraphicsState,
    getRenderStats: () => ({
      calls: renderer && renderer.info && renderer.info.render ? renderer.info.render.calls : 0,
      triangles: renderer && renderer.info && renderer.info.render ? renderer.info.render.triangles : 0,
    }),
    getMemoryInfo: () => ({
      geometries: renderer && renderer.info && renderer.info.memory ? renderer.info.memory.geometries : 0,
      textures: renderer && renderer.info && renderer.info.memory ? renderer.info.memory.textures : 0,
      programs: renderer && renderer.info && Array.isArray(renderer.info.programs) ? renderer.info.programs.length : 0,
    }),
    isContextLost: () => webglContextLost,
    disposeSceneResources: (root, opts) => disposeSceneResources(root, opts || { keepResources: sharedEngineResources }),
    cancelPendingFrame,
    getGarageCameraState: () => ({
      azimuth: garageShowroom.camState.azimuth,
      height: garageShowroom.camState.height,
      velAzimuth: garageShowroom.camState.velAzimuth,
      isDragging: garageShowroom.camState.isDragging,
      idleSec: garageShowroom.camState.idleSec,
      autoBlend: garageShowroom.camState.autoBlend,
      turntableAngle: garageShowroom.camState.turntableAngle,
      cameraX: camera.position.x,
      cameraY: camera.position.y,
      cameraZ: camera.position.z,
      garageVisible: garageShowroom.root.visible,
      worldVisible: worldGroup.visible,
      launchDive: garageLaunchDive,
    }),
    setGarageLaunchDive: (p) => {
      garageLaunchDive = Math.max(0, Math.min(1, Number(p) || 0));
    },
    setLobbyPreviewFraming: (active) => {
      lobbyPreviewActive = Boolean(active);
    },
    THREE,
    getRaycastSurfaces: () => raycastSurfaces,
    loadTrack: (t, opts) => {
      const nextKey = (t && t.key) || "";
      const forceReload = Boolean(opts && opts.force);
      activeTrack = t;
      clearSkids();
      if (!forceReload && nextKey && nextKey === loadedTrackKey && worldGroup.children.length > 0) {
        if (typeof window !== "undefined" && window.ApexPhysics && typeof window.ApexPhysics.setRaycastSurfaces === "function") {
          window.ApexPhysics.setRaycastSurfaces(raycastSurfaces);
        }
        return false;
      }
      loadedTrackKey = nextKey;
      trackShadersWarmedKey = "";
      loadTrack(t);
      if (typeof window !== "undefined" && window.ApexPhysics && typeof window.ApexPhysics.setRaycastSurfaces === "function") {
        window.ApexPhysics.setRaycastSurfaces(raycastSurfaces);
      }
      scheduleIdleTrackWarmup();
      return true;
    },
    getLoadedTrackKey: () => loadedTrackKey,
    getActiveTrack: () => activeTrack,
    warmTrackShaders,
    clearSkids,
    removeRemoteCar,
    spawnBurst,
    spawnCollisionSparks,
    spawnWreckExplosion,
    spawnExhaustFlame,
    capturePhoto,
    snapCamera,
    projectWorldToScreen,
    importCustomGlbFromArrayBuffer,
    loadRosterGlbForHeroCar,
    preloadRosterGlbs,
    isRosterGlbReady: (p) => Boolean(p && rosterGlbCache.has(p)),
    getRosterGlbPreloadStats: () => ({
      loadedCount: rosterGlbCache.size,
      riggedCount: rosterRiggedCache.size,
      pendingCount: rosterGlbPending.size,
      loadingGlbPath: customGlbState.loadingGlbPath,
      activeGlbPath: customGlbState.activeGlbPath,
    }),
    normalizeImportedGlbScene,
    rigAndUpgradeClonedGlbInstance,
    clearCustomGlb,
    getCustomGlbInfo,
    afterDraw,
    resize,
    render,
    dispose: () => {
      cancelPendingFrame();
      clearWorldGroup();
      for (const id of Array.from(remotePool.keys())) {
        removeRemoteCar(id);
      }
      for (const [_k, entry] of aiPool.entries()) {
        if (entry && entry.root) disposeSceneResources(entry.root, { keepResources: sharedEngineResources, removeSelf: true });
      }
      aiPool.clear();
      for (const [_k, entry] of trafficPool.entries()) {
        if (entry && entry.root) disposeSceneResources(entry.root, { keepResources: sharedEngineResources, removeSelf: true });
      }
      trafficPool.clear();
      if (garageShowroom && garageShowroom.root) {
        disposeSceneResources(garageShowroom.root, { keepResources: sharedEngineResources, removeSelf: true });
      }
      if (heroCar && heroCar.root) {
        disposeSceneResources(heroCar.root, { keepResources: sharedEngineResources, removeSelf: true });
      }
      for (const res of sharedEngineResources) {
        if (res && typeof res.dispose === "function") {
          try { res.dispose(); } catch (_) {}
        }
      }
      sharedEngineResources.clear();
      disposeEnvCache();
      if (pmremGenerator && typeof pmremGenerator.dispose === "function") {
        try { pmremGenerator.dispose(); } catch (_) {}
      }
      if (sunLight.shadow.map) {
        try { sunLight.shadow.map.dispose(); } catch (_) {}
        sunLight.shadow.map = null;
      }
      if (bloomPass && typeof bloomPass.dispose === "function") {
        try { bloomPass.dispose(); } catch (_) {}
      }
      if (composer && typeof composer.dispose === "function") {
        try { composer.dispose(); } catch (_) {}
      }
      if (renderer && typeof renderer.dispose === "function") {
        try { renderer.dispose(); } catch (_) {}
      }
    },
  };
  window.__APEX_ENGINE__ = engineApi;
  return engineApi;
}

window.ApexEngine = { createEngine, disposeSceneResources };
