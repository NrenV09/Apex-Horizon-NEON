// Apex Horizon — Photorealistic Three.js PBR Engine (Phases 1–7: ACES/PMREM, Clearcoat Cars, Wet Asphalt, Instanced Foliage, Post-FX & Quality Presets)
import {
  THREE,
  EffectComposer,
  RenderPass,
  UnrealBloomPass,
  ShaderPass,
  OutputPass,
} from "../vendor/three-bundle.js";
import { createGarageShowroom, GARAGE_CAMERA_DEFAULTS } from "./garage.js";
import {
  GLOBAL_LIGHTING_CONFIG,
  normalizeGraphicsPreset,
  getGraphicsPresetConfig,
  computePresetPixelRatio,
  computeDirectionalLightIntensity,
  clampToneMappingExposure,
} from "./graphicsPresets.js";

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
    col = mix(col, uHorizon * 1.06 + uSunColor * 0.09, horizonBand * 0.54);

    // Subtle high-altitude cirrus cloud wisps lit by sun warmth
    float cloudWave = sin(dir.x * 7.5 + dir.z * 4.2) * cos(dir.z * 6.0 - dir.x * 3.1)
                    + 0.45 * sin(dir.x * 15.2 - dir.z * 11.4);
    float cloudMask = smoothstep(0.10, 0.44, h) * smoothstep(0.78, 0.24, h) * smoothstep(0.22, 0.92, cloudWave);
    col += mix(uHorizon, uSunColor, 0.52) * cloudMask * 0.09 * (1.0 - uRain * 0.85);

    // Subtle pinpoint night starfield when zenith is truly dark (Night) and clear
    float nightMask = smoothstep(0.062, 0.024, dot(uZenith, vec3(0.299, 0.587, 0.114))) * (1.0 - uRain * 0.9);
    if (nightMask > 0.01 && dir.y > 0.08) {
      vec3 starGrid = dir * 240.0;
      vec3 starCell = floor(starGrid);
      float starDist = length(fract(starGrid) - 0.5);
      float sRand = hash31(starCell);
      float star = smoothstep(0.9962, 0.9997, sRand) * smoothstep(0.32, 0.05, starDist) * smoothstep(0.08, 0.35, dir.y);
      col += vec3(0.86, 0.92, 1.0) * star * nightMask * 1.45;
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
    float disc = smoothstep(0.9986, 0.9995, sunCos) * 1.15;
    col += uSunColor * halo * sunVis;
    col += mix(uSunColor, vec3(1.0), 0.45) * disc * sunVis;

    // Overcast storm veil during rain
    vec3 stormCol = mix(uHorizon * 0.32, vec3(0.10, 0.13, 0.19), 0.65);
    col = mix(col, stormCol, uRain * 0.52);

    // Keep sky dome radiance cleanly bounded so HDR bloom adds warm rim glow without washing out skyline
    col = min(col, vec3(1.12));

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Chromaticity-preserving HDR specular firefly limiter (runs before UnrealBloomPass on MID/HIGH)
// Keeps linear values <= 1.05 untouched while softly compressing extreme GGX microfacet spikes (>10.0)
// so neon emissives bloom crisply without road/turntable specular fireflies turning into whiteout haze.
const HDR_FIREFLY_CLAMP_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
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
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 c = max(texel.rgb, vec3(0.0));
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      if (lum > 1.05) {
        float excess = lum - 1.05;
        float compressed = 1.05 + 0.42 * (excess / (excess + 0.85));
        c *= compressed / lum;
      }
      gl_FragColor = vec4(c, texel.a);
    }
  `,
};

const FORZA_POST_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uRadialBlur: { value: 0.0 },
    uVignette: { value: 0.22 },
    uChromatic: { value: 0.0016 },
    uBoostPulse: { value: 0.0 },
    uGrain: { value: 0.012 },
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
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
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

      // Asphalt Nitro Radial Motion Blur (keeps car & apex crisp while streaking outer edges)
      vec3 col = vec3(0.0);
      float totalBlur = uRadialBlur + uBoostPulse * 0.85;
      if (totalBlur > 0.001) {
        float blurAmt = totalBlur * smoothstep(0.24, 0.84, dist);
        vec2 stepVec = toCenter * blurAmt * 0.019;
        col += texture2D(tDiffuse, vUv).rgb * 0.38;
        col += texture2D(tDiffuse, vUv - stepVec * 0.5).rgb * 0.22;
        col += texture2D(tDiffuse, vUv - stepVec * 1.0).rgb * 0.16;
        col += texture2D(tDiffuse, vUv - stepVec * 1.6).rgb * 0.14;
        col += texture2D(tDiffuse, vUv - stepVec * 2.3).rgb * 0.10;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Edge-only Chromatic Aberration (spikes violently on Nitro Shockwave)
      float ca = (uChromatic + uRadialBlur * 0.0022 + uBoostPulse * 0.0095) * smoothstep(0.20, 0.82, dist);
      if (ca > 0.0001) {
        vec2 dir = normalize(toCenter + vec2(1e-5));
        col.r = mix(col.r, texture2D(tDiffuse, vUv + dir * ca).r, 0.78);
        col.b = mix(col.b, texture2D(tDiffuse, vUv - dir * ca).b, 0.78);
      }

      // Cinematic vignette & micro film grain
      float vig = 1.0 - smoothstep(0.40, 1.06, dist) * (uVignette + uBoostPulse * 0.14);
      col *= vig;
      float grain = (rand(vUv * 512.0 + vec2(uTime * 17.0, uTime * 31.0)) - 0.5) * uGrain;
      col += grain;

      col = applyPhotoGrade(max(col, vec3(0.0)), uFilterMode);
      gl_FragColor = vec4(col, 1.0);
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

function detectSoftwareGl() {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
    return /SwiftShader|llvmpipe|Software|Mesa OffScreen/i.test(rendererStr);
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

function createPorsche911ChassisGeometry() {
  const halfL = 2.26; // 4.52m authentic 992 length
  const shape = new THREE.Shape();
  // Smooth lower floorpan -> rounded Porsche nose -> low frunk -> curved beltline -> iconic sloping 911 rump
  shape.moveTo(-halfL + 0.06, 0.18);
  shape.lineTo(halfL - 0.20, 0.15);
  shape.quadraticCurveTo(halfL + 0.06, 0.18, halfL + 0.02, 0.34);
  shape.quadraticCurveTo(halfL - 0.06, 0.54, halfL - 0.36, 0.62); // Rounded Porsche nose
  shape.quadraticCurveTo(halfL * 0.58, 0.69, halfL * 0.22, 0.72); // Sloped frunk hood
  shape.quadraticCurveTo(-halfL * 0.20, 0.78, -halfL * 0.62, 0.80); // Beltline & rear haunch rise
  shape.quadraticCurveTo(-halfL * 0.92, 0.74, -halfL, 0.54); // Curved 911 tail drop
  shape.quadraticCurveTo(-halfL - 0.02, 0.28, -halfL + 0.06, 0.18);

  const depth = 1.66;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.10,
    bevelSegments: 5,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  assignWorldBoxUVs(geo, 0.45);
  return geo;
}

function createPorsche911CanopyGeometry() {
  // Iconic 911 continuous teardrop fastback flyline sweeping into the rear deck
  const shape = new THREE.Shape();
  shape.moveTo(-1.46, 0.0);
  shape.lineTo(0.92, 0.0);
  shape.quadraticCurveTo(0.56, 0.44, 0.16, 0.54); // Raked windshield -> roof crown
  shape.quadraticCurveTo(-0.34, 0.56, -0.82, 0.36); // Fastback roofline arc
  shape.quadraticCurveTo(-1.22, 0.18, -1.46, 0.02); // Smooth blend into engine deck

  const depth = 1.24;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.075,
    bevelSegments: 5,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  assignWorldBoxUVs(geo, 0.55);
  return geo;
}

function createPorsche911HaunchGeometry(length, height, depth) {
  const halfL = length * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0.0);
  shape.lineTo(halfL, 0.0);
  shape.quadraticCurveTo(halfL * 0.78, height * 0.95, 0.0, height);
  shape.quadraticCurveTo(-halfL * 0.82, height * 0.88, -halfL, 0.06);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.055,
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
  for (let i = 0; i < samples.length; i += step) {
    checkPts.push(samples[i]);
  }
  return checkPts;
}

function sampleTerrainHeight(wx, wz, baseTopY, checkPts, roadHalfW) {
  const safeClearSq = Math.pow(roadHalfW + 15, 2);
  const rampEndSq = Math.pow(roadHalfW + 78, 2);
  let minDistSq = Infinity;
  for (let k = 0; k < checkPts.length; k++) {
    const dx = wx - checkPts[k].x;
    const dz = wz - checkPts[k].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDistSq) minDistSq = d2;
  }
  const blend = Math.max(0, Math.min(1, (minDistSq - safeClearSq) / Math.max(1, rampEndSq - safeClearSq)));
  const smooth = blend * blend * (3 - 2 * blend);
  const baseFbm = (fbm2(wx * 0.0055, wz * 0.0055, 4) - 0.42) * 28.0;
  const crags = Math.pow(ridgedFbm2(wx * 0.0038 + 4.1, wz * 0.0038 - 2.7, 4), 1.65) * 34.0;
  const gullies = (fbm2(wx * 0.019, wz * 0.019, 3) - 0.5) * 4.2;
  const mountainBoost = smooth * smooth;
  const hill = (baseFbm + crags * mountainBoost + gullies) * smooth;
  return baseTopY + Math.max(-1.4, hill);
}

function createSculptedTerrainGeometry(width, depth, centerX, centerZ, baseTopY, samples, roadHalfW, checkPts) {
  const segX = 96;
  const segZ = 96;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position;
  const pts = checkPts || buildTerrainCheckPts(samples);

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + centerX;
    const wz = pos.getZ(i) + centerZ;
    pos.setY(i, sampleTerrainHeight(wx, wz, baseTopY, pts, roadHalfW));
  }
  geo.setAttribute("uv2", geo.attributes.uv.clone());
  geo.computeVertexNormals();
  return geo;
}

function buildShoulderEmbankmentGeometry(samples, roadHalfW, side, checkPts, mlTopY, mlDef) {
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
      wy2 = sampleTerrainHeight(wx2, wz2, mlTopY, checkPts, roadHalfW) - 0.18;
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

  // Phase 1 — WebGLRenderer & ACES Filmic Color Pipeline (Active on ALL Presets)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isSoftwareGl,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = GLOBAL_LIGHTING_CONFIG.toneMappingExposure;
  renderer.shadowMap.enabled = activePresetConfig.shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(computePresetPixelRatio(quality, window.devicePixelRatio || 1));

  const maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4;
  const pbr = window.ApexTextures.createPbrTextures(THREE, maxAniso);

  const scene = new THREE.Scene();
  scene.environmentIntensity = GLOBAL_LIGHTING_CONFIG.environmentIntensity;
  const fog = new THREE.FogExp2(0x3a2e3e, 0.00165);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / Math.max(1, window.innerHeight), 0.25, 1300);

  // Phase 3 — Procedural Sky Dome (sun position strictly synchronized with DirectionalLight)
  const skyUniforms = {
    uSunDir: { value: new THREE.Vector3(0.52, 0.36, 0.77).normalize() },
    uZenith: { value: new THREE.Color(0.05, 0.08, 0.18) },
    uMidSky: { value: new THREE.Color(0.19, 0.17, 0.32) },
    uHorizon: { value: new THREE.Color(0.88, 0.45, 0.24) },
    uSunColor: { value: new THREE.Color(1.0, 0.76, 0.52) },
    uRain: { value: 0.0 },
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

  // Phase 1 — PMREMGenerator Procedural Environment Reflections (cached per time-of-day + weather, active on ALL presets)
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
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
    },
    side: THREE.BackSide,
    depthWrite: false,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(40, 24, 16), envSkyMat));
  // Subtle overhead softbox strip cards in the PMREM studio scene to accentuate clearcoat body curves
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.3, 1.25), side: THREE.DoubleSide });
  const stripA = new THREE.Mesh(new THREE.PlaneGeometry(24, 3.2), stripMat);
  stripA.position.set(0, 16, 10);
  stripA.lookAt(0, 0, 0);
  envScene.add(stripA);
  const stripB = new THREE.Mesh(new THREE.PlaneGeometry(18, 2.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 1.05, 1.35), side: THREE.DoubleSide }));
  stripB.position.set(-14, 11, -8);
  stripB.lookAt(0, 0, 0);
  envScene.add(stripB);

  function ensureEnvironment(todPreset, weather, preset) {
    const key = `${todPreset}:${weather}`;
    if (key === activeEnvKey && scene.environment) return;
    activeEnvKey = key;

    if (!envCache.has(key)) {
      const isRain = weather === "rain" ? 1.0 : 0.0;
      envSkyMat.uniforms.uSunDir.value.set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2]).normalize();
      envSkyMat.uniforms.uZenith.value.setRGB(preset.zenith[0], preset.zenith[1], preset.zenith[2]);
      envSkyMat.uniforms.uMidSky.value.setRGB(preset.midSky[0], preset.midSky[1], preset.midSky[2]);
      envSkyMat.uniforms.uHorizon.value.setRGB(preset.horizon[0], preset.horizon[1], preset.horizon[2]);
      envSkyMat.uniforms.uSunColor.value.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
      envSkyMat.uniforms.uRain.value = isRain;
      const stripBoost = todPreset === "night" ? 0.55 : isRain > 0.5 ? 0.85 : 1.15;
      stripMat.color.setRGB(
        preset.sunColor[0] * stripBoost,
        preset.sunColor[1] * stripBoost,
        preset.sunColor[2] * stripBoost
      );
      const rt = pmremGenerator.fromScene(envScene, 0.04);
      envCache.set(key, rt);
    }
    scene.environment = envCache.get(key).texture;
    scene.environmentIntensity = GLOBAL_LIGHTING_CONFIG.environmentIntensity;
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
  const SHADOW_FRUSTUM = GLOBAL_LIGHTING_CONFIG.shadowFrustumTrack;
  sunLight.shadow.camera.left = -SHADOW_FRUSTUM;
  sunLight.shadow.camera.right = SHADOW_FRUSTUM;
  sunLight.shadow.camera.top = SHADOW_FRUSTUM;
  sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.024;
  sunLight.shadow.radius = activePresetConfig.shadowRadius;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Global Hemisphere Base Fill — active on ALL presets (Garage Showroom & Race/Arena)
  const hemiLight = new THREE.HemisphereLight(
    GLOBAL_LIGHTING_CONFIG.hemiSkyColor,
    GLOBAL_LIGHTING_CONFIG.hemiGroundColor,
    GLOBAL_LIGHTING_CONFIG.hemiIntensity
  );
  scene.add(hemiLight);

  // Phase 6 — HDR EffectComposer Pipeline (MID & HIGH: RenderPass -> UnrealBloomPass -> ForzaPostPass -> OutputPass)
  let composer = null;
  let renderPass = null;
  let bloomPass = null;
  let forzaPostPass = null;
  let outputPass = null;
  let composerUsesHalfFloat = false;

  try {
    const glCaps = renderer.capabilities || {};
    const supportsHalfFloat = Boolean(
      glCaps.isWebGL2 || (renderer.extensions && renderer.extensions.has("OES_texture_half_float"))
    );
    composerUsesHalfFloat = supportsHalfFloat;
    const composerTarget = new THREE.WebGLRenderTarget(
      Math.max(1, window.innerWidth),
      Math.max(1, window.innerHeight),
      {
        type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
        samples: glCaps.isWebGL2 && !isSoftwareGl ? 2 : 0,
      }
    );
    composer = new EffectComposer(renderer, composerTarget);
    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    const hdrClampPass = new ShaderPass(HDR_FIREFLY_CLAMP_SHADER);
    composer.addPass(hdrClampPass);

    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight)),
      0.45,
      0.4,
      0.85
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
  const garageShowroom = createGarageShowroom(THREE, pbr, renderer, pmremGenerator, isSoftwareGl);
  scene.add(garageShowroom.root);
  let lastRenderedMode = "";
  let lastSceneViewAttr = "";
  let garageLaunchDive = 0;

  // Interactive 360° Turntable Drag Listeners (Mouse & Touch) — active ONLY in MENU ('title') state
  function isUiControlTarget(target) {
    if (!target || typeof target.closest !== "function") return false;
    return Boolean(
      target.closest(
        "button, input, select, textarea, a, label, [role='button'], [role='tab'], .a9-skew-panel, .a9-blade, .a9-drawer-shell, .a9-race-btn, .a9-spec-card, .hub-card, .hub-dock, .hub-header, .hub-topbar, .hub-panel, .modal-card, .modal-panel"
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

  const NUM_WORLD_CHUNKS = 8;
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

  // Secondary Accent PointLights (HIGH preset only: streetlamp pools, hero neon underglow & dynamic brake-light ground glow)
  const lampPointLights = [];
  for (let i = 0; i < 2; i++) {
    const pl = new THREE.PointLight(0xffcb80, 0, 38, 1.65);
    pl.castShadow = false;
    pl.visible = false;
    scene.add(pl);
    lampPointLights.push(pl);
  }
  const titleRimCyan = new THREE.PointLight(0x00f0ff, 0, 24, 1.5);
  const titleRimMagenta = new THREE.PointLight(0xff0055, 0, 24, 1.5);
  const heroUnderglowLight = new THREE.PointLight(0xff0055, 0, 11, 1.7);
  const heroBrakeGlowLight = new THREE.PointLight(0xff1624, 0, 9.5, 1.7);
  titleRimCyan.visible = false;
  titleRimMagenta.visible = false;
  heroUnderglowLight.visible = false;
  heroBrakeGlowLight.visible = false;
  scene.add(titleRimCyan, titleRimMagenta, heroUnderglowLight, heroBrakeGlowLight);

  // Shared GPU Uniforms (zero per-frame allocations)
  const windUniform = { value: 0 };
  const roadRainUniform = { value: 0 };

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
    mat.customProgramCacheKey = () => "apex_worn_asphalt_v1";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoadRain = roadRainUniform;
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
           varying vec3 vAsphaltWP;
           varying vec2 vAsphaltUv;
           float aspHash(vec2 p) {
             return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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
           }`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
           float grainFine = aspHash(floor(vAsphaltWP.xz * 22.0));
           float grainCoarse = aspNoise(vAsphaltWP.xz * 1.45);
           float trackL = exp(-pow((vAsphaltUv.x - 0.27) / 0.085, 2.0));
           float trackR = exp(-pow((vAsphaltUv.x - 0.73) / 0.085, 2.0));
           float wheelScuff = clamp(trackL + trackR, 0.0, 1.0);
           float tarSeam = smoothstep(0.96, 0.995, sin(vAsphaltWP.x * 0.42 + grainCoarse * 4.5));
           float edgeDust = smoothstep(0.085, 0.0, vAsphaltUv.x) + smoothstep(0.915, 1.0, vAsphaltUv.x);
           edgeDust = clamp(edgeDust, 0.0, 1.0);
           // Aggregate variation, worn tire track darkening, hairline cracks & dusty road verge fade
           diffuseColor.rgb *= (0.91 + grainFine * 0.12 + (grainCoarse - 0.5) * 0.08);
           diffuseColor.rgb *= mix(1.0, 0.87, wheelScuff * 0.65);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.055, 0.065), tarSeam * 0.35);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.29, 0.25), edgeDust * 0.34);`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
           float rGrain = aspHash(floor(vAsphaltWP.xz * 18.0));
           float rNoise = aspNoise(vAsphaltWP.xz * 0.9);
           float rTrackL = exp(-pow((vAsphaltUv.x - 0.27) / 0.085, 2.0));
           float rTrackR = exp(-pow((vAsphaltUv.x - 0.73) / 0.085, 2.0));
           float rTracks = clamp(rTrackL + rTrackR, 0.0, 1.0);
           float rEdge = clamp(smoothstep(0.085, 0.0, vAsphaltUv.x) + smoothstep(0.915, 1.0, vAsphaltUv.x), 0.0, 1.0);
           roughnessFactor = clamp(roughnessFactor + (rGrain - 0.5) * 0.11 + (rNoise - 0.5) * 0.08 - rTracks * (0.11 + uRoadRain * 0.14) + rEdge * 0.10, 0.12, 0.98);`
        );
    };
  }

  function applyTriplanarTerrainShader(mat, opts) {
    const biomeMode = (opts && opts.biomeMode) || 0; // 0: alpine/coastal grass+rock, 1: canyon sandstone
    const snowAlt = (opts && opts.snowAlt) || 34.0;
    const isCap = (opts && opts.isCap) ? 1 : 0;
    mat.customProgramCacheKey = () => `apex_triplanar_v1_${biomeMode}_${isCap}`;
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
             return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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
           vec3 triW = pow(abs(triN), vec3(4.0));
           triW /= max(0.001, triW.x + triW.y + triW.z);
           float macroDet = triSample(vTriWP, triW, 0.045);
           float microDet = triSample(vTriWP, triW, 0.32);
           float rockGrain = triSample(vTriWP, triW, 1.15);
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
           vec3 rTriN = normalize(vTriWN);
           float rSlope = 1.0 - clamp(abs(rTriN.y), 0.0, 1.0);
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
    emissiveIntensity: 2.2,
    roughness: 0.2,
    toneMapped: false,
  });

  function clearWorldGroup() {
    while (worldGroup.children.length > 0) {
      const child = worldGroup.children[worldGroup.children.length - 1];
      worldGroup.remove(child);
      if (child.userData && child.userData.disposeGeo && child.geometry) {
        child.geometry.dispose();
      }
      if (child.userData && child.userData.disposeMat && child.material) {
        child.material.dispose();
      }
    }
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
    raycastSurfaces.length = 0;
  }

  let arenaCrownRingMesh = null;
  let arenaCrownBeaconMat = null;
  let arenaTargetMeshes = [];
  let arenaBoostMat = null;
  const raycastSurfaces = [];

  function buildRibbonGeometry(samples, halfW, yOffset, uvStep, isCurbSide) {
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

  function buildGuardrailGeometry(samples, railOffset, side, profile, uvStep) {
    const nS = samples.length;
    const nP = profile.length;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    // Precompute outward face normals for each segment in the closed 2D (dOut, y) profile
    const faceNormals = [];
    let perimeter = 0;
    const vCoords = [0];
    for (let k = 0; k < nP; k++) {
      const p0 = profile[k];
      const p1 = profile[(k + 1) % nP];
      const dd = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segL = Math.hypot(dd, dy) || 1;
      faceNormals.push([-dy / segL, dd / segL]);
      perimeter += segL;
      vCoords.push(perimeter);
    }

    let vertBase = 0;
    for (let k = 0; k < nP; k++) {
      const p0 = profile[k];
      const p1 = profile[(k + 1) % nP];
      const [nOut, nY] = faceNormals[k];
      const v0 = vCoords[k] / (perimeter || 1);
      const v1 = vCoords[k + 1] / (perimeter || 1);

      for (let i = 0; i <= nS; i++) {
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

      for (let i = 0; i < nS; i++) {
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
      vertBase += (nS + 1) * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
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
      emissiveIntensity: 2.3,
      roughness: 0.25,
      toneMapped: false,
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

  function addHighwayGantry(sample, roadW, routeCode, dest, subline, accentHex) {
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
    const signCanvas = window.ApexTextures.buildHighwaySignCanvas(routeCode, dest, subline, accentHex);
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

  function buildProvingGroundsArena(track) {
    const arenaR = track.arenaRadius || 400;

    // 1. Sculpted Continuous 800m Proving Grounds Concrete & Asphalt Floor Mesh
    const segs = isSoftwareGl ? 72 : 108;
    const floorSize = arenaR * 2 + 30;
    const floorGeo = new THREE.PlaneGeometry(floorSize, floorSize, segs, segs);
    floorGeo.rotateX(-Math.PI * 0.5);
    const posAttr = floorGeo.attributes.position;
    const uvAttr = floorGeo.attributes.uv;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) * 44, uvAttr.getY(i) * 44);
    }
    const colors = new Float32Array(posAttr.count * 3);
    const f8 = track.driftFigure8 || {
      loopA: { x: -205, z: -56, radius: 56 },
      loopB: { x: -205, z: 56, radius: 56 },
      trackWidth: 24,
      clippingZones: [],
    };
    const f8A = f8.loopA || { x: -205, z: -56, radius: 56 };
    const f8B = f8.loopB || { x: -205, z: 56, radius: 56 };
    const f8HalfW = (f8.trackWidth || 24) * 0.5;

    for (let i = 0; i < posAttr.count; i++) {
      const wx = posAttr.getX(i);
      const wz = posAttr.getZ(i);
      const wy = track.surfaceHeightAt ? track.surfaceHeightAt(wx, wz) : 0;
      posAttr.setY(i, wy);

      const r = Math.hypot(wx, wz);
      let cr = 0.42, cg = 0.45, cb = 0.50;
      if (r < 27.5) {
        // Central KOTH Crown Concrete Deck
        cr = 0.56; cg = 0.52; cb = 0.42;
      } else if (r < 118) {
        // Sunken Concrete Bowl
        cr = 0.46; cg = 0.49; cb = 0.55;
      } else if (r >= 316 && r <= 394) {
        // Outer High-Speed Banked Oval Dark Asphalt
        cr = 0.28; cg = 0.31; cb = 0.36;
      } else {
        const d1 = Math.abs(Math.hypot(wx - f8A.x, wz - f8A.z) - f8A.radius);
        const d2 = Math.abs(Math.hypot(wx - f8B.x, wz - f8B.z) - f8B.radius);
        if (Math.min(d1, d2) <= f8HalfW + 2.5) {
          cr = 0.24; cg = 0.27; cb = 0.32;
        } else if (wx > 105 && wx < 295) {
          // East Logistics & Parking Apron Concrete
          cr = 0.48; cg = 0.50; cb = 0.54;
        }
      }
      colors[i * 3] = cr;
      colors[i * 3 + 1] = cg;
      colors[i * 3 + 2] = cb;
    }
    floorGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    floorGeo.computeVertexNormals();

    roadMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: pbr.asphaltAlbedo,
      normalMap: pbr.asphaltNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: pbr.asphaltWetRoughness,
      roughness: 0.14,
      metalness: 0.35,
      envMapIntensity: 2.35,
    });
    const floorMesh = new THREE.Mesh(floorGeo, roadMat);
    floorMesh.receiveShadow = true;
    floorMesh.userData.disposeGeo = true;
    floorMesh.userData.disposeMat = true;
    worldGroup.add(floorMesh);

    // 2. Central KOTH Crown Platform Trim, Neon Pillars & Pulsing Acid-Yellow/Cyan Crown Beacon
    const cz = track.crownZone || { x: 0, z: 0, y: 4.2, radius: 26.5 };
    const crownDeckMat = new THREE.MeshStandardMaterial({
      color: 0x161b26,
      map: pbr.metalDeckAlbedo,
      metalness: 0.68,
      roughness: 0.28,
      envMapIntensity: 1.55,
    });
    const crownPlat = new THREE.Mesh(new THREE.CylinderGeometry(cz.radius, cz.radius + 2.4, 1.4, 32), crownDeckMat);
    crownPlat.position.set(cz.x, cz.y - 0.68, cz.z);
    crownPlat.receiveShadow = true;
    crownPlat.userData.disposeGeo = true;
    crownPlat.userData.disposeMat = true;
    worldGroup.add(crownPlat);

    const crownRingMat = new THREE.MeshStandardMaterial({
      color: 0xe6ff00,
      emissive: 0xe6ff00,
      emissiveIntensity: 2.8,
      roughness: 0.18,
      metalness: 0.4,
      toneMapped: false,
    });
    glowMaterials.push(crownRingMat);
    arenaCrownRingMesh = new THREE.Mesh(new THREE.TorusGeometry(cz.radius - 1.2, 0.46, 10, 48), crownRingMat);
    arenaCrownRingMesh.rotation.x = Math.PI * 0.5;
    arenaCrownRingMesh.position.set(cz.x, cz.y + 0.34, cz.z);
    arenaCrownRingMesh.userData.disposeGeo = true;
    arenaCrownRingMesh.userData.disposeMat = true;
    worldGroup.add(arenaCrownRingMesh);

    arenaCrownBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xe6ff00,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const crownBeacon = new THREE.Mesh(new THREE.CylinderGeometry(cz.radius - 2.0, cz.radius - 2.0, 26, 28, 1, true), arenaCrownBeaconMat);
    crownBeacon.position.set(cz.x, cz.y + 13.0, cz.z);
    crownBeacon.userData.disposeGeo = true;
    crownBeacon.userData.disposeMat = true;
    worldGroup.add(crownBeacon);

    // 4 Glowing Neon Light-Pillars framing the Crown Zone
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 3.0,
      toneMapped: false,
    });
    glowMaterials.push(pillarMat);
    const pillarGeo = new THREE.BoxGeometry(0.65, 16, 0.65);
    for (let pi = 0; pi < 4; pi++) {
      const a = (pi * Math.PI) * 0.5 + Math.PI * 0.25;
      const pm = new THREE.Mesh(pillarGeo, pillarMat);
      pm.position.set(cz.x + Math.cos(a) * (cz.radius - 0.6), cz.y + 8.0, cz.z + Math.sin(a) * (cz.radius - 0.6));
      pm.userData.disposeGeo = true;
      if (pi === 0) pm.userData.disposeMat = true;
      worldGroup.add(pm);
    }

    // 3. Four Wide Symmetrical Flat Launch Ramps (Zero Roll / Zero Barrel-Roll Cant)
    const rampBodyMat = new THREE.MeshStandardMaterial({
      color: 0x1a2030,
      map: pbr.metalDeckAlbedo,
      roughness: 0.42,
      metalness: 0.58,
      envMapIntensity: 1.4,
    });
    const rampStripMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 3.1,
      toneMapped: false,
    });
    const rampChevMat = new THREE.MeshStandardMaterial({
      color: 0xffe600,
      emissive: 0xffe600,
      emissiveIntensity: 2.2,
      toneMapped: false,
    });
    glowMaterials.push(rampStripMat, rampChevMat);
    const ramps = track.megaRamps || [];
    for (let i = 0; i < ramps.length; i++) {
      const rp = ramps[i];
      const rampGrp = new THREE.Group();
      const rpWidth = (rp.halfWidth || 9.5) * 2;
      const rpLen = rp.length || 40;
      const rpStartY = typeof rp.startY === "number" ? rp.startY : -3.2;
      const rpEndY = typeof rp.endY === "number" ? rp.endY : 7.2;
      const rpHeight = Math.max(2.0, rpEndY - rpStartY);
      const rpMidY = (rpStartY + rpEndY) * 0.5;
      const rpYaw = Math.atan2(rp.dirX || 0, rp.dirZ || 1);

      const slopeLen = Math.hypot(rpLen, rpHeight);
      const slopeAng = Math.atan2(rpHeight, rpLen);
      const deckThick = 0.72;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(rpWidth, deckThick, slopeLen), rampBodyMat);
      // Offset perpendicular to slope so the top plane matches exact startY -> endY elevation
      deck.position.set(0, -(deckThick * 0.5) * Math.cos(slopeAng), (deckThick * 0.5) * Math.sin(slopeAng));
      deck.rotation.set(-slopeAng, 0, 0);
      deck.receiveShadow = true;
      deck.castShadow = !isSoftwareGl;
      deck.userData.disposeGeo = true;
      deck.userData.isFlatLaunchRamp = true;
      deck.userData.rampId = rp.id || `arena-ramp-${i}`;

      for (const sSide of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, slopeLen), rampStripMat);
        rail.position.set(sSide * (rpWidth * 0.5 - 0.22), 0.16, 0);
        rail.rotation.set(-slopeAng, 0, 0);
        rail.userData.disposeGeo = true;
        rampGrp.add(rail);
      }
      // Symmetrical level launch guidance strips across the ramp deck
      for (let ci = 0; ci < 3; ci++) {
        const frac = (ci + 1) / 4 - 0.5;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(rpWidth * 0.58, 0.08, 0.7), rampChevMat);
        bar.position.set(0, frac * rpHeight + 0.05, frac * rpLen);
        bar.rotation.set(-slopeAng, 0, 0);
        bar.userData.disposeGeo = true;
        rampGrp.add(bar);
      }
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(rpWidth - 1.2, rpHeight + 2.2, 2.6), rampBodyMat);
      pillar.position.set(0, -rpHeight * 0.5 - 0.7, rpLen * 0.44);
      pillar.userData.disposeGeo = true;

      rampGrp.add(deck, pillar);
      rampGrp.position.set(rp.cx || 0, rpMidY, rp.cz || 0);
      rampGrp.rotation.set(0, rpYaw, 0);
      if (i === 0) {
        deck.userData.disposeMat = true;
      }
      worldGroup.add(rampGrp);
      rampGrp.updateMatrixWorld(true);
      raycastSurfaces.push(deck);
    }

    // 4. West Technical Drift Figure-8 Painted Rings & Glowing Apex Clipping Zones
    const f8MarkMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      toneMapped: false,
    });
    for (const lp of [f8A, f8B]) {
      const innerR = Math.max(4, lp.radius - f8HalfW);
      const outerR = lp.radius + f8HalfW;
      const innerRing = new THREE.Mesh(new THREE.RingGeometry(innerR, innerR + 1.0, 48), f8MarkMat);
      innerRing.rotation.x = -Math.PI * 0.5;
      innerRing.position.set(lp.x, 0.12, lp.z);
      innerRing.userData.disposeGeo = true;
      const outerRing = new THREE.Mesh(new THREE.RingGeometry(outerR - 1.0, outerR, 48), f8MarkMat);
      outerRing.rotation.x = -Math.PI * 0.5;
      outerRing.position.set(lp.x, 0.12, lp.z);
      outerRing.userData.disposeGeo = true;
      worldGroup.add(innerRing, outerRing);
    }
    const clipMat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 2.1,
      toneMapped: false,
    });
    glowMaterials.push(clipMat);
    const clipZones = f8.clippingZones && f8.clippingZones.length
      ? f8.clippingZones
      : [
          { x: f8A.x, z: f8A.z - f8A.radius },
          { x: f8B.x, z: f8B.z + f8B.radius },
          { x: f8A.x - f8A.radius, z: f8A.z },
          { x: f8B.x - f8B.radius, z: f8B.z },
        ];
    for (let ci = 0; ci < clipZones.length; ci++) {
      const marker = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.65, 1.2), clipMat);
      marker.position.set(clipZones[ci].x, 0.35, clipZones[ci].z);
      marker.userData.disposeGeo = true;
      if (ci === 0) marker.userData.disposeMat = true;
      worldGroup.add(marker);
    }

    // 5. East 2-Level Concrete Parking Deck + North/South Entry Ramps
    const pd = track.parkingDeck;
    if (pd) {
      const deckMat = new THREE.MeshStandardMaterial({
        color: 0x74859b,
        map: pbr.asphaltAlbedo,
        roughness: 0.76,
        metalness: 0.14,
      });
      const pdCx = (pd.minX + pd.maxX) * 0.5;
      const pdCz = (pd.minZ + pd.maxZ) * 0.5;
      const upperW = Math.max(8, pd.maxX - pd.minX);
      const upperL = Math.max(8, pd.maxZ - pd.minZ);
      const deckY = pd.deckY || 5.2;
      const upperSlab = new THREE.Mesh(new THREE.BoxGeometry(upperW, 0.85, upperL), deckMat);
      upperSlab.position.set(pdCx, deckY - 0.42, pdCz);
      upperSlab.receiveShadow = true;
      upperSlab.castShadow = !isSoftwareGl;
      upperSlab.userData.disposeGeo = true;
      upperSlab.userData.disposeMat = true;
      worldGroup.add(upperSlab);

      const parapetMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.52, metalness: 0.22 });
      for (const side of [-1, 1]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.1, upperL), parapetMat);
        wall.position.set(pdCx + side * (upperW * 0.5 - 0.38), deckY + 0.55, pdCz);
        wall.userData.disposeGeo = true;
        if (side === -1) wall.userData.disposeMat = true;
        worldGroup.add(wall);
      }

      const rampCx = (pd.rampMinX + pd.rampMaxX) * 0.5;
      const rampW = Math.max(8, pd.rampMaxX - pd.rampMinX);
      const northLen = Math.max(8, pd.northRampZ1 - pd.northRampZ0);
      const southLen = Math.max(8, pd.southRampZ1 - pd.southRampZ0);
      const northHyp = Math.hypot(northLen, deckY);
      const southHyp = Math.hypot(southLen, deckY);
      const northAng = Math.atan2(deckY, northLen);
      const southAng = Math.atan2(deckY, southLen);

      const nRamp = new THREE.Mesh(new THREE.BoxGeometry(rampW, 0.72, northHyp), deckMat);
      nRamp.position.set(rampCx, deckY * 0.5 - 0.36, (pd.northRampZ0 + pd.northRampZ1) * 0.5);
      nRamp.rotation.x = -northAng;
      nRamp.receiveShadow = true;
      nRamp.userData.disposeGeo = true;

      const sRamp = new THREE.Mesh(new THREE.BoxGeometry(rampW, 0.72, southHyp), deckMat);
      sRamp.position.set(rampCx, deckY * 0.5 - 0.36, (pd.southRampZ0 + pd.southRampZ1) * 0.5);
      sRamp.rotation.x = southAng;
      sRamp.receiveShadow = true;
      sRamp.userData.disposeGeo = true;
      worldGroup.add(nRamp, sRamp);
    }

    // 6. Instanced Shipping Containers, Warehouses & Parking Deck Columns (track.arenaColliders)
    const colliders = track.arenaColliders || [];
    if (colliders.length > 0) {
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const boxMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: pbr.metalDeckAlbedo,
        roughness: 0.52,
        metalness: 0.44,
        envMapIntensity: 1.05,
      });
      const inst = new THREE.InstancedMesh(boxGeo, boxMat, colliders.length);
      const containerPalette = [0x1b2234, 0x261529, 0x112a36, 0x2a1820, 0x1e293b, 0x172030];
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const sx = (c.hx || c.hw || 3.0) * 2;
        const sy = c.h || 3.4;
        const sz = (c.hz || c.hl || 7.5) * 2;
        _v1.set(c.x || 0, sy * 0.5, c.z || 0);
        _q1.identity();
        _v2.set(sx, sy, sz);
        _m1.compose(_v1, _q1, _v2);
        inst.setMatrixAt(i, _m1);
        const hex = c.kind === "pillar" ? 0x2b3447 : c.kind === "warehouse" ? 0x141a26 : containerPalette[i % containerPalette.length];
        _c1.setHex(hex);
        inst.setColorAt(i, _c1);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = true;
      inst.userData.disposeGeo = true;
      inst.userData.disposeMat = true;
      worldGroup.add(inst);
    }

    // 7. Outer Stadium Perimeter Retaining Wall & Twin Neon Rim Stripes
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x10141f,
      map: pbr.metalDeckAlbedo,
      roughness: 0.45,
      metalness: 0.52,
    });
    const wallGeo = new THREE.CylinderGeometry(arenaR + 1.5, arenaR + 1.5, 11, 64, 1, true);
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.material.side = THREE.DoubleSide;
    wallMesh.position.set(0, 5.2, 0);
    wallMesh.userData.disposeGeo = true;
    wallMesh.userData.disposeMat = true;
    worldGroup.add(wallMesh);

    const wallStripeMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 2.6,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const wallStripeMagMat = new THREE.MeshStandardMaterial({
      color: 0xff0055,
      emissive: 0xff0055,
      emissiveIntensity: 2.6,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    glowMaterials.push(wallStripeMat, wallStripeMagMat);
    const wallStripe = new THREE.Mesh(new THREE.CylinderGeometry(arenaR + 0.8, arenaR + 0.8, 0.72, 64, 1, true), wallStripeMat);
    wallStripe.position.set(0, 8.8, 0);
    wallStripe.userData.disposeGeo = true;
    wallStripe.userData.disposeMat = true;
    const wallStripeLow = new THREE.Mesh(new THREE.CylinderGeometry(arenaR + 0.75, arenaR + 0.75, 0.45, 64, 1, true), wallStripeMagMat);
    wallStripeLow.position.set(0, 2.2, 0);
    wallStripeLow.userData.disposeGeo = true;
    wallStripeLow.userData.disposeMat = true;
    worldGroup.add(wallStripe, wallStripeLow);

    const towerCount = 12;
    const mastGeo = new THREE.BoxGeometry(1.4, 34, 1.4);
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.72, roughness: 0.35 });
    const headGeo = new THREE.BoxGeometry(6.8, 2.2, 1.6);
    const masts = new THREE.InstancedMesh(mastGeo, mastMat, towerCount);
    const heads = new THREE.InstancedMesh(headGeo, lampGlowMat, towerCount);
    for (let i = 0; i < towerCount; i++) {
      const ang = (i / towerCount) * Math.PI * 2;
      const tx = Math.cos(ang) * (arenaR + 4.0);
      const tz = Math.sin(ang) * (arenaR + 4.0);
      _v1.set(tx, 17, tz);
      _q1.setFromAxisAngle(_up, -ang + Math.PI * 0.5);
      _v2.set(1, 1, 1);
      _m1.compose(_v1, _q1, _v2);
      masts.setMatrixAt(i, _m1);

      const hx = Math.cos(ang) * (arenaR - 1.5);
      const hz = Math.sin(ang) * (arenaR - 1.5);
      _v1.set(hx, 33.5, hz);
      _m1.compose(_v1, _q1, _v2);
      heads.setMatrixAt(i, _m1);
      streetLampPositions.push({ x: hx, y: 26, z: hz });
    }
    masts.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    masts.computeBoundingSphere();
    heads.computeBoundingSphere();
    masts.userData.disposeGeo = true;
    masts.userData.disposeMat = true;
    heads.userData.disposeGeo = true;
    worldGroup.add(masts, heads);
    glowMaterials.push(lampGlowMat);

    // 8. Eight Glowing Boost Pad Strips
    const boostPads = track.arenaBoostPads || [];
    if (boostPads.length > 0) {
      arenaBoostMat = new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x06b6d4,
        emissiveIntensity: 2.6,
        roughness: 0.2,
        metalness: 0.3,
        toneMapped: false,
      });
      glowMaterials.push(arenaBoostMat);
      for (let i = 0; i < boostPads.length; i++) {
        const bp = boostPads[i];
        const by = (track.surfaceHeightAt ? track.surfaceHeightAt(bp.x, bp.z) : 0) + 0.12;
        const pad = new THREE.Mesh(new THREE.BoxGeometry(bp.width || 6.5, 0.16, bp.length || 14), arenaBoostMat);
        pad.position.set(bp.x, by, bp.z);
        pad.rotation.y = bp.yaw || 0;
        pad.userData.disposeGeo = true;
        if (i === 0) pad.userData.disposeMat = true;
        worldGroup.add(pad);
      }
    }

    // 9. Dynamic Arena Score Targets (Mid-Air Stunt Rings & Smashable Score Crates)
    const targets = track.arenaTargets || [];
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.6,
      toneMapped: false,
    });
    const crateMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 2.1,
      roughness: 0.28,
      metalness: 0.35,
      toneMapped: false,
    });
    glowMaterials.push(ringMat, crateMat);
    for (let i = 0; i < targets.length; i++) {
      const tg = targets[i];
      let mesh;
      if (tg.kind === "ring") {
        mesh = new THREE.Mesh(new THREE.TorusGeometry(tg.radius || 5.2, 0.38, 10, 28), ringMat);
        mesh.position.set(tg.x, tg.y, tg.z);
      } else {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, 2.4), crateMat);
        const gy = (track.surfaceHeightAt ? track.surfaceHeightAt(tg.x, tg.z) : 0) + 1.3;
        mesh.position.set(tg.x, gy, tg.z);
      }
      mesh.userData.disposeGeo = true;
      mesh.userData.targetIdx = i;
      mesh.userData.baseY = mesh.position.y;
      mesh.userData.kind = tg.kind;
      worldGroup.add(mesh);
      arenaTargetMeshes.push(mesh);
    }

    // 10. Distant Stadium Backdrop Mountains
    const peaks = track.def.mountainPeaks || [];
    if (peaks.length > 0) {
      const rockMat = new THREE.MeshStandardMaterial({
        color: 0x64748b,
        map: pbr.rockAlbedo,
        roughness: 0.92,
        metalness: 0.05,
      });
      for (let m = 0; m < peaks.length; m++) {
        const pk = peaks[m];
        const peakMesh = new THREE.Mesh(createOrganicMountainGeometry(pk.w * 0.45, pk.h, m + 2.3, false), rockMat);
        peakMesh.position.set(pk.x, pk.h * 0.42 - 6, pk.z);
        peakMesh.userData.disposeGeo = true;
        if (m === 0) peakMesh.userData.disposeMat = true;
        worldGroup.add(peakMesh);
      }
    }
  }

  function loadTrack(track) {
    clearWorldGroup();
    if (track && track.isArena) {
      buildProvingGroundsArena(track);
      return;
    }
    const samples = track.samples;
    const nS = samples.length;
    const roadW = track.ROAD_HALF_WIDTH;

    // 1. Wet Mirror-Like Street-Racing Asphalt Ribbon (Puddle Roughness Map + Metallic Reflections)
    const roadGeo = buildRibbonGeometry(samples, roadW, 0.0, 0.42, 0);
    roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.asphaltAlbedo,
      normalMap: pbr.asphaltNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: pbr.asphaltWetRoughness,
      aoMap: pbr.asphaltAo,
      aoMapIntensity: 0.65,
      roughness: 0.14,
      metalness: 0.35,
      envMapIntensity: 2.35,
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
    const isCanyonBiome = track.key === "canyon";
    const isAlpineBiome = track.key === "alpine";
    const hasCoastalPalms = track.key === "coastal" || track.key === "neonbay";

    const shoulderMat = new THREE.MeshStandardMaterial({
      color: isCanyonBiome ? 0xc28a62 : 0x9aa4b4,
      map: pbr.shoulderAlbedo,
      normalMap: pbr.shoulderNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: pbr.shoulderRoughness,
      roughness: 0.95,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });
    const shoulderGeoL = buildShoulderEmbankmentGeometry(samples, roadW, -1, terrainCheckPts, mlTopY, mlDef);
    const shoulderGeoR = buildShoulderEmbankmentGeometry(samples, roadW, 1, terrainCheckPts, mlTopY, mlDef);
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
    const curbL = new THREE.Mesh(buildRibbonGeometry(samples, roadW, 0.0, 0.42, -1), curbMat);
    const curbR = new THREE.Mesh(buildRibbonGeometry(samples, roadW, 0.0, 0.42, 1), curbMat);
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
        color: 0xd4dde8,
        map: pbr.metalDeckAlbedo,
        normalMap: pbr.metalDeckNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.78,
        roughness: 0.36,
        envMapIntensity: 1.38,
      });
      const railPostMat = new THREE.MeshStandardMaterial({
        color: 0x4b5563,
        map: pbr.metalDeckAlbedo,
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.68,
        roughness: 0.54,
        envMapIntensity: 1.05,
      });

      const railBeamL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, -1, wBeamProfile, 0.45), railBeamMat);
      const railBeamR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, 1, wBeamProfile, 0.45), railBeamMat);
      const topBarL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, -1, topBarProfile, 0.45), railPostMat);
      const topBarR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset, 1, topBarProfile, 0.45), railPostMat);
      for (const m of [railBeamL, railBeamR, topBarL, topBarR]) {
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        m.userData.disposeGeo = true;
      }
      railBeamL.userData.disposeMat = true;
      topBarL.userData.disposeMat = true;
      worldGroup.add(railBeamL, railBeamR, topBarL, topBarR);

      // 2c. Glowing Electric Cyan (#00F0FF) & Razor Magenta (#FF0055) Neon Road-Edge Light Strips
      const neonStripProfile = [
        [-0.02, 0.62],
        [-0.02, 0.74],
        [0.04, 0.74],
        [0.04, 0.62],
      ];
      const neonCyanStripMat = new THREE.MeshStandardMaterial({
        color: 0x00f0ff,
        emissive: 0x00f0ff,
        emissiveIntensity: 2.9,
        roughness: 0.15,
        toneMapped: false,
      });
      const neonMagStripMat = new THREE.MeshStandardMaterial({
        color: 0xff0055,
        emissive: 0xff0055,
        emissiveIntensity: 2.9,
        roughness: 0.15,
        toneMapped: false,
      });
      glowMaterials.push(neonCyanStripMat, neonMagStripMat);
      const neonStripL = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset - 0.03, -1, neonStripProfile, 0.5), neonCyanStripMat);
      const neonStripR = new THREE.Mesh(buildGuardrailGeometry(samples, railOffset - 0.03, 1, neonStripProfile, 0.5), neonMagStripMat);
      neonStripL.userData.disposeGeo = true;
      neonStripL.userData.disposeMat = true;
      neonStripR.userData.disposeGeo = true;
      neonStripR.userData.disposeMat = true;
      worldGroup.add(neonStripL, neonStripR);

      // 2d. Illuminated Acid-Yellow Directional Chevron Barriers on Sharp Corners
      const chevronMatrices = [];
      for (let i = 0; i < nS; i += 2) {
        const sPrev = samples[(i - 2 + nS) % nS];
        const sCur = samples[i];
        const sNext = samples[(i + 2) % nS];
        const crossY = sPrev.tx * sNext.tz - sPrev.tz * sNext.tx;
        if (Math.abs(crossY) > 0.085) {
          const outSide = crossY > 0 ? -1 : 1;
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
          emissiveIntensity: 2.6,
          roughness: 0.22,
          toneMapped: false,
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
          emissiveIntensity: 1.55,
          roughness: 0.22,
          metalness: 0.2,
          toneMapped: false,
        });
        const refRMat = new THREE.MeshStandardMaterial({
          color: 0xfde68a,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.65,
          roughness: 0.22,
          metalness: 0.2,
          toneMapped: false,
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
      const tY = sampleTerrainHeight(wx, wz, mlTopY, terrainCheckPts, roadW);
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
      toneMapped: false,
    });
    const catEyeWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xe2f2ff,
      emissive: 0xbae6fd,
      emissiveIntensity: 1.35,
      roughness: 0.18,
      metalness: 0.25,
      toneMapped: false,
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

      for (const side of [-1, 1]) {
        const clumpsPerSide = isCanyonBiome ? 2 : 4;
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
          if (isCanyonBiome) {
            cb.grassColors.push(new THREE.Color(tint * 1.14, tint * 0.92, tint * 0.56));
          } else if (isAlpineBiome) {
            cb.grassColors.push(new THREE.Color(tint * 0.86, tint * 0.98, tint * 0.86));
          } else {
            cb.grassColors.push(new THREE.Color(tint * 0.94, tint * 1.06, tint * 0.88));
          }
        }

        if (i % 3 === 1) {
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
            if (isCanyonBiome) {
              cb.shrubColors.push(new THREE.Color(st * 0.86, st * 0.92, st * 0.64));
            } else if (isAlpineBiome) {
              cb.shrubColors.push(new THREE.Color(st * 0.82, st * 0.95, st * 0.88));
            } else {
              cb.shrubColors.push(new THREE.Color(st * 0.92, st * 1.05, st * 0.86));
            }
          }
        }
      }

      if (i % 5 === 2) {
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

          if (isCanyonBiome) {
            cb.cactusMatrices.push(_m1.clone());
          } else if (hasCoastalPalms && ((i + (side > 0 ? 1 : 0)) % 3 !== 0)) {
            cb.palmMatrices.push(_m1.clone());
          } else {
            cb.coniferMatrices.push(_m1.clone());
          }

          // Roadside & cliff-base rock boulders scattered naturally across ALL biomes
          if ((i + (side > 0 ? 1 : 0)) % 2 === 0) {
            const bOff = offset + (isCanyonBiome ? 3.6 : 2.8);
            const bx = s.x + s.rx * bOff * side + s.tx * (side > 0 ? 2.4 : -2.1);
            const bz = s.z + s.rz * bOff * side + s.tz * (side > 0 ? 2.4 : -2.1);
            if (insideMainland(bx, bz)) {
              const by = resolveGroundY(bx, bz, s.y - 0.3, bOff) - 0.26;
              const bsc = 0.72 + ((i * 19 + (side > 0 ? 7 : 3)) % 10) * 0.09;
              _v1.set(bx, by, bz);
              _q1.setFromAxisAngle(_up, (i * 2.3 + side) % (Math.PI * 2));
              _v2.set(bsc * 1.15, bsc * 0.80, bsc);
              _m1.compose(_v1, _q1, _v2);
              cb.boulderMatrices.push(_m1.clone());
            }
          }
        }
      }

      if (i % 44 === 0) {
        addGateArch(s, roadW, 9.2, i === 0 ? 0xf59e0b : 0x06b6d4, 0);
      }
    }

    // Build Chunked InstancedMeshes for Frustum Culling + Distance LOD Recycling
    const activeBoulderMat = isCanyonBiome ? canyonBoulderMat : graniteBoulderMat;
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
        gm.receiveShadow = true;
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
        sm.castShadow = !isSoftwareGl;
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
          if (isAlpineBiome) _c1.setRGB(tint * 0.88, tint * 0.99, tint * 0.98);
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
          if (isCanyonBiome) _c1.setRGB(tint * 1.06, tint * 0.95, tint * 0.88);
          else _c1.setRGB(tint * 0.94, tint * 0.97, tint * 1.02);
          boulders.setColorAt(i, _c1);
        }
        boulders.instanceMatrix.needsUpdate = true;
        if (boulders.instanceColor) boulders.instanceColor.needsUpdate = true;
        boulders.computeBoundingSphere();
        boulders.castShadow = !isSoftwareGl;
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
      addGateArch(track.speedTrapSample, roadW, 10.4, 0xf43f5e, 6.2);
    }
    if (track.driftZone) {
      if (track.driftZone.startSample) addGateArch(track.driftZone.startSample, roadW, 9.6, 0xf59e0b, 5.4);
      if (track.driftZone.endSample) addGateArch(track.driftZone.endSample, roadW, 9.6, 0xa855f7, 5.4);
    }
    if (track.speedZone) {
      if (track.speedZone.startSample) addGateArch(track.speedZone.startSample, roadW, 9.8, 0x10b981, 5.8);
      if (track.speedZone.endSample) addGateArch(track.speedZone.endSample, roadW, 9.8, 0x34d399, 5.8);
    }

    // 5a. Overhead Highway Gantry Road Signs (Procedural Reflective Signage per Biome)
    {
      const gantrySpecsByTrack = {
        coastal: [
          ["HWY 1", "PACIFIC RIDGE", "COASTAL OVERLOOK  2 KM", "#14532d"],
          ["EXIT 14", "LIGHTHOUSE COVE", "BANKED SWEEPER AHEAD", "#14532d"],
          ["HWY 1", "HORIZON BAY", "EXPRESS LANES  NEXT 3 KM", "#1e3a8a"],
          ["EXIT 22", "FESTIVAL HARBOR", "START / FINISH STRAIGHT", "#14532d"],
        ],
        alpine: [
          ["PASS 48", "GLACIER SUMMIT", "ELEV 2,140M  HAIRPINS", "#1e3a8a"],
          ["EXIT 09", "TIMBERLINE", "HIGH-SPEED CHICANE", "#14532d"],
          ["PASS 48", "ALPINE OVERLOOK", "SCENIC RIDGEWAY", "#1e3a8a"],
          ["EXIT 18", "VALLEY DESCENT", "START / FINISH STRAIGHT", "#14532d"],
        ],
        canyon: [
          ["US 89", "RED ROCK MESA", "SCENIC BYWAY  4 KM", "#7c2d12"],
          ["EXIT 07", "SANDSTONE ARCH", "FAST SWEEPERS AHEAD", "#14532d"],
          ["US 89", "COPPER GORGE", "OPEN STRAIGHT  2 KM", "#7c2d12"],
          ["EXIT 19", "CANYON FESTIVAL", "START / FINISH STRAIGHT", "#14532d"],
        ],
        neonbay: [
          ["EXP 101", "NEON BAY", "WATERFRONT EXPRESSWAY", "#1e3a8a"],
          ["EXIT 11", "SKYLINE PIER", "BANKED TUNNEL LOOP", "#1e3a8a"],
          ["EXP 101", "METRO HARBOR", "FAST LANES  NEXT 2 KM", "#14532d"],
          ["EXIT 24", "APEX GRANDSTAND", "START / FINISH STRAIGHT", "#1e3a8a"],
        ],
      };
      const gantryList = gantrySpecsByTrack[track.key] || gantrySpecsByTrack.coastal;
      const gantryFracs = [0.14, 0.39, 0.64, 0.87];
      for (let gi = 0; gi < gantryFracs.length; gi++) {
        const idx = Math.floor(gantryFracs[gi] * nS) % nS;
        const spec = gantryList[gi % gantryList.length];
        addHighwayGantry(samples[idx], roadW, spec[0], spec[1], spec[2], spec[3]);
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
        emissiveIntensity: 2.6,
        toneMapped: false,
      });
      const cRampChevMat = new THREE.MeshStandardMaterial({
        color: 0xffe600,
        emissive: 0xffe600,
        emissiveIntensity: 2.1,
        toneMapped: false,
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
    if (ground && ground.ocean) {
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
        map: pbr.terrainAlbedo,
        normalMap: pbr.terrainNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: pbr.terrainRoughness,
        aoMap: pbr.terrainAo,
        aoMapIntensity: 0.65,
        roughness: 0.94,
        metalness: 0.02,
      });
      applyTriplanarTerrainShader(landMat, {
        biomeMode: isCanyonBiome ? 1 : 0,
        snowAlt: isAlpineBiome ? 26.0 : 42.0,
        isCap: false,
      });
      const landGeo = createSculptedTerrainGeometry(ml.size[0], ml.size[2], ml.center[0], ml.center[2], topY, samples, roadW, terrainCheckPts);
      const landMesh = new THREE.Mesh(landGeo, landMat);
      landMesh.position.set(ml.center[0], 0, ml.center[2]);
      landMesh.receiveShadow = true;
      landMesh.userData.disposeGeo = true;
      landMesh.userData.disposeMat = true;
      worldGroup.add(landMesh);
    }

    const peaks = track.def.mountainPeaks || [];
    if (peaks.length > 0) {
      if (track.key === "canyon") {
        // Layered Striated Red-Rock Sandstone Mesas & Monument Valley Buttes (Triplanar Shader + Full PBR)
        const mesaBaseMat = new THREE.MeshStandardMaterial({
          color: 0xd99268,
          map: pbr.sandstoneAlbedo,
          normalMap: pbr.rockNormal,
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughnessMap: pbr.rockRoughness,
          roughness: 0.92,
          metalness: 0.03,
        });
        applyTriplanarTerrainShader(mesaBaseMat, { biomeMode: 1, snowAlt: 95.0, isCap: false });
        const mesaCapMat = new THREE.MeshStandardMaterial({
          color: 0xf4b686,
          map: pbr.sandstoneAlbedo,
          normalMap: pbr.rockNormal,
          normalScale: new THREE.Vector2(1.0, 1.0),
          roughnessMap: pbr.rockRoughness,
          roughness: 0.88,
          metalness: 0.03,
        });
        applyTriplanarTerrainShader(mesaCapMat, { biomeMode: 1, snowAlt: 60.0, isCap: true });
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
          color: 0xa4b2c4,
          map: pbr.rockAlbedo,
          normalMap: pbr.rockNormal,
          normalScale: new THREE.Vector2(1.25, 1.25),
          roughnessMap: pbr.rockRoughness,
          roughness: 0.90,
          metalness: 0.05,
        });
        applyTriplanarTerrainShader(rockMat, { biomeMode: 0, snowAlt: isAlpineBiome ? 24.0 : 40.0, isCap: false });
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

    // 8. Towering Cyberpunk / Metro Skyline Silhouettes with Emissive Window Grids & Neon Crowns
    const rawTowers = track.def.skylineTowers || [];
    const towers = rawTowers.length > 0 ? rawTowers : [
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
    ];
    if (towers.length > 0) {
      facadeMat = new THREE.MeshStandardMaterial({
        color: 0xcbd8f0,
        map: pbr.facadeAlbedo,
        normalMap: pbr.facadeNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.facadeRoughness,
        metalnessMap: pbr.facadeMetalness,
        emissive: 0xffffff,
        emissiveMap: pbr.facadeEmissive,
        emissiveIntensity: 1.25,
        metalness: 0.88,
        roughness: 0.56,
        envMapIntensity: 1.75,
      });
      const podiumMat = new THREE.MeshStandardMaterial({
        color: 0x1c2436,
        map: pbr.metalDeckAlbedo,
        normalMap: pbr.metalDeckNormal,
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.65,
        roughness: 0.45,
        envMapIntensity: 1.35,
      });
      const magCrown = new THREE.MeshStandardMaterial({ color: 0xff0055, emissive: 0xff0055, emissiveIntensity: 3.1, toneMapped: false });
      const cyanCrown = new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00f0ff, emissiveIntensity: 3.1, toneMapped: false });
      const acidCrown = new THREE.MeshStandardMaterial({ color: 0xe6ff00, emissive: 0xe6ff00, emissiveIntensity: 2.8, toneMapped: false });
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
        emissiveIntensity: 2.6,
        roughness: 0.25,
        toneMapped: false,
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

    applyQualitySettings();
  }

  // Phase 2 — Shared Composite Car Geometries & PBR Material Builder
  const wheelTireGeo = new THREE.CylinderGeometry(0.355, 0.355, 0.30, 20);
  wheelTireGeo.rotateZ(Math.PI * 0.5);
  const wheelRimGeo = new THREE.CylinderGeometry(0.245, 0.245, 0.315, 16);
  wheelRimGeo.rotateZ(Math.PI * 0.5);
  const wheelSpokeGeo = new THREE.BoxGeometry(0.325, 0.052, 0.44);
  const wheelDiscGeo = new THREE.CylinderGeometry(0.20, 0.20, 0.06, 14);
  wheelDiscGeo.rotateZ(Math.PI * 0.5);
  const caliperGeo = new THREE.BoxGeometry(0.09, 0.14, 0.11);
  const contactShadowGeo = new THREE.PlaneGeometry(2.65, 5.25);
  contactShadowGeo.rotateX(-Math.PI * 0.5);
  const reflectionQuadGeo = new THREE.PlaneGeometry(2.3, 4.6);
  reflectionQuadGeo.rotateX(-Math.PI * 0.5);

  const sharedTireMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pbr.tireAlbedo,
    normalMap: pbr.tireNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: pbr.tireRoughness,
    roughness: 0.92,
    metalness: 0.03,
  });
  const sharedRimMat = new THREE.MeshStandardMaterial({
    color: 0xdce4ee,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: pbr.brushedMetalRoughness,
    metalness: 1.0,
    roughness: 0.24,
    envMapIntensity: 1.9,
  });
  const sharedCaliperMat = new THREE.MeshPhysicalMaterial({
    color: 0xdc1d28,
    metalness: 0.55,
    roughness: 0.28,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    normalMap: pbr.paintFlakeNormal,
    normalScale: new THREE.Vector2(0.06, 0.06),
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

  const chassisGeoCache = new Map();
  function getSculptedGeos(vehicleKey) {
    if (chassisGeoCache.has(vehicleKey)) return chassisGeoCache.get(vehicleKey);
    if (vehicleKey === "porsche-911") {
      const specs = {
        len: 4.52,
        w: 1.98,
        lowH: 0.74,
        noseH: 0.54,
        rearH: 0.74,
        cabL: 2.38,
        cabW: 1.44,
        cabH: 0.54,
        cabY: 0.72,
        cabZ: -0.18,
        wing: false,
        wingY: 0.90,
        wingZ: -2.06,
        isPorsche911: true,
      };
      const entry = {
        specs,
        chassis: createPorsche911ChassisGeometry(),
        canopy: createPorsche911CanopyGeometry(),
        frontFender: createPorsche911HaunchGeometry(1.38, 0.34, 0.24),
        rearHaunch: createPorsche911HaunchGeometry(1.76, 0.44, 0.28),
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
      chassis: createSculptedChassisGeometry(specs.len, specs.w, specs.lowH, specs.noseH, specs.rearH),
      canopy: createSculptedCanopyGeometry(specs.cabL, specs.cabW, specs.cabH),
    };
    chassisGeoCache.set(vehicleKey, entry);
    return entry;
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
      color: new THREE.Color(liveryHex || "#e11d48"),
      metalness: vehicleKey === "traffic-sedan" ? 0.52 : 0.84,
      roughness: vehicleKey === "traffic-sedan" ? 0.38 : 0.28,
      roughnessMap: pbr.paintFlakeRoughness,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: isHero ? 1.60 : 1.30,
      normalMap: pbr.paintFlakeNormal,
      normalScale: new THREE.Vector2(0.11, 0.11),
    });

    // Session 12 — Sprung Chassis Group (enables live Pro-Tuning Ride Height without lifting tires off asphalt)
    const sprungGroup = new THREE.Group();
    root.add(sprungGroup);

    const bodyMesh = new THREE.Mesh(geos.chassis, paintMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    sprungGroup.add(bodyMesh);

    // Sculpted Porsche 911 Carrera 4S Wide-Body Fenders, Fastback Roof Shell, Deck Louvers & Active Lip Spoiler
    if (sp.isPorsche911) {
      for (const side of [-1, 1]) {
        // Raised teardrop front fender crown (iconic Porsche frog-eye contour)
        const ff = new THREE.Mesh(geos.frontFender, paintMat);
        ff.position.set(side * 0.78, 0.39, 1.32);
        ff.castShadow = true;
        ff.receiveShadow = true;
        // Wide-body Carrera 4S flared rear haunch
        const rh = new THREE.Mesh(geos.rearHaunch, paintMat);
        rh.position.set(side * 0.84, 0.44, -1.16);
        rh.castShadow = true;
        rh.receiveShadow = true;
        sprungGroup.add(ff, rh);
      }
      // Body-colored roof arch strip + C-pillar flyline blending into rear deck
      const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.08, 1.08), paintMat);
      roofCap.position.set(0, sp.cabY + sp.cabH - 0.01, sp.cabZ - 0.04);
      sprungGroup.add(roofCap);

      // Vertical matte-black 992 rear engine decklid intake louvers
      for (let li = -4; li <= 4; li++) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.03, 0.56), sharedCarbonMat);
        louver.position.set(li * 0.095, 0.86, -1.56);
        louver.rotation.x = 0.28;
        sprungGroup.add(louver);
      }

      // Integrated Carrera 4S deployable rear ducktail/lip spoiler (clean 911 silhouette)
      const lipSpoiler = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.055, 0.24), paintMat);
      lipSpoiler.position.set(0, 0.85, -2.06);
      lipSpoiler.rotation.x = 0.16;
      lipSpoiler.castShadow = true;
      sprungGroup.add(lipSpoiler);

      // Wide 992 front air-intake splitter with twin horizontal cooling slats
      const pSplitter = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.06, 0.42), sharedCarbonMat);
      pSplitter.position.set(0, 0.15, 2.18);
      const pIntake = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.18, 0.08), sharedCarbonMat);
      pIntake.position.set(0, 0.28, 2.34);
      const pDiffuser = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.22, 0.28), sharedCarbonMat);
      pDiffuser.position.set(0, 0.24, -2.26);
      const pRearRecess = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.16, 0.07), sharedCarbonMat);
      pRearRecess.position.set(0, 0.65, -2.31);
      const pSkirtL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 2.26), sharedCarbonMat);
      pSkirtL.position.set(-0.96, 0.17, 0.02);
      const pSkirtR = pSkirtL.clone();
      pSkirtR.position.x = 0.96;
      const pMirrorL = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.09, 0.15), paintMat);
      pMirrorL.position.set(-0.88, 0.86, 0.42);
      const pMirrorR = pMirrorL.clone();
      pMirrorR.position.x = 0.88;
      sprungGroup.add(pSplitter, pIntake, pDiffuser, pRearRecess, pSkirtL, pSkirtR, pMirrorL, pMirrorR);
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

    // Chrome Quad Exhaust Tips + Animated 3D Nitro / Shift Backfire Flame Cones
    const exhaustFlames = [];
    let flameOuterMat = null;
    let flameCoreMat = null;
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
        flameOuterMat = new THREE.MeshBasicMaterial({
          color: 0xff2266,
          transparent: true,
          opacity: 0.88,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });
        flameCoreMat = new THREE.MeshBasicMaterial({
          color: 0x00f0ff,
          transparent: true,
          opacity: 0.96,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });
        const outerConeGeo = new THREE.ConeGeometry(0.13, 1.35, 10, 1, true);
        outerConeGeo.rotateX(-Math.PI * 0.5);
        outerConeGeo.translate(0, 0, -0.68);
        const coreConeGeo = new THREE.ConeGeometry(0.07, 0.88, 8, 1, true);
        coreConeGeo.rotateX(-Math.PI * 0.5);
        coreConeGeo.translate(0, 0, -0.44);
        for (const fxTip of [-0.44, 0.44]) {
          const fGrp = new THREE.Group();
          fGrp.position.set(fxTip, 0.25, -sp.len * 0.5 - 0.18);
          const outer = new THREE.Mesh(outerConeGeo, flameOuterMat);
          const core = new THREE.Mesh(coreConeGeo, flameCoreMat);
          fGrp.add(outer, core);
          fGrp.visible = false;
          sprungGroup.add(fGrp);
          exhaustFlames.push(fGrp);
        }
      }
    }

    // Dark Interior Cabin Tub (visible through transmissive windshield!)
    const interior = new THREE.Mesh(new THREE.BoxGeometry(sp.cabW * 0.82, sp.cabH * 0.75, sp.cabL * 0.72), sharedInteriorMat);
    interior.position.set(0, sp.cabY + sp.cabH * 0.34, sp.cabZ);
    sprungGroup.add(interior);

    // Phase 2 — Tinted Automotive Glass Canopy
    const canopy = new THREE.Mesh(geos.canopy, sharedGlassMat);
    canopy.position.set(0, sp.cabY, sp.cabZ);
    canopy.castShadow = true;
    sprungGroup.add(canopy);

    // Aggressive Carbon-Fiber GT Rear Wing with Sculpted Endplates (GT3-RS style on Porsche + all supercars)
    if (sp.wing || sp.isPorsche911) {
      const wY = sp.wing ? sp.wingY : 1.07;
      const wZ = sp.wing ? sp.wingZ : -2.08;
      const wSpan = sp.wing ? sp.w * 1.02 : 1.88;
      const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(wSpan, 0.055, 0.36), sharedCarbonMat);
      wingBlade.position.set(0, wY, wZ);
      wingBlade.rotation.x = 0.09;
      wingBlade.castShadow = true;
      const strutH = Math.max(0.24, wY - (sp.isPorsche911 ? 0.80 : sp.rearH) + 0.06);
      const strutGeo = new THREE.BoxGeometry(0.055, strutH, 0.22);
      const strutL = new THREE.Mesh(strutGeo, sharedCarbonMat);
      strutL.position.set(-0.54, wY - strutH * 0.5, wZ + 0.02);
      const strutR = strutL.clone();
      strutR.position.x = 0.54;
      const endGeo = new THREE.BoxGeometry(0.05, 0.24, 0.44);
      const endL = new THREE.Mesh(endGeo, paintMat);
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
          color: 0xe6ecf5,
          normalMap: pbr.brushedMetalNormal,
          normalScale: new THREE.Vector2(0.28, 0.28),
          roughnessMap: pbr.brushedMetalRoughness,
          metalness: 0.96,
          roughness: 0.24,
          envMapIntensity: 1.85,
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
      const deckY = sp.rearH + 0.145;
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
      const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.145, 0.024), plateMat);
      plateMesh.position.set(0, 0.40, -sp.len * 0.5 - 0.115);
      sprungGroup.add(plateMesh);
    }

    // Phase 2 — 4x Cylindrical Tires + Brushed Forged Multi-Spoke Rims + Glowing Cross-Drilled Brake Discs
    const brakeDiscMat = new THREE.MeshStandardMaterial({
      color: 0x9aa2ad,
      normalMap: pbr.brushedMetalNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.brushedMetalRoughness,
      metalness: 0.92,
      roughness: 0.42,
      emissive: new THREE.Color(0xff3808),
      emissiveIntensity: 0.0,
      toneMapped: false,
    });

    const wheelCoords = (carModels.vehicles && carModels.vehicles[vehicleKey] && carModels.vehicles[vehicleKey].parts && carModels.vehicles[vehicleKey].parts.wheels) || [
      [-0.96, 0.355, 1.38], [0.96, 0.355, 1.38], [-0.96, 0.355, -1.36], [0.96, 0.355, -1.36],
    ];
    const wheels = [];
    const wheelPivots = [];
    const wheelBaseY = [];
    const frontPivots = [];

    for (let i = 0; i < wheelCoords.length; i++) {
      const [wx, wy, wz] = wheelCoords[i];
      const baseY = Math.max(0.355, wy);
      const pivot = new THREE.Group();
      pivot.position.set(wx, baseY, wz);

      const spinGroup = new THREE.Group();
      const tire = new THREE.Mesh(wheelTireGeo, sharedTireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(wheelRimGeo, carRimMat);
      spinGroup.add(tire, rim);

      for (let s = 0; s < 3; s++) {
        const spoke = new THREE.Mesh(wheelSpokeGeo, carRimMat);
        spoke.rotation.x = (s * Math.PI) / 3;
        spinGroup.add(spoke);
      }

      const disc = new THREE.Mesh(wheelDiscGeo, brakeDiscMat);
      disc.position.x = wx > 0 ? -0.04 : 0.04;
      spinGroup.add(disc);
      pivot.add(spinGroup);

      // Fixed red caliper (does not spin with wheel)
      const cal = new THREE.Mesh(caliperGeo, sharedCaliperMat);
      cal.position.set(wx > 0 ? 0.06 : -0.06, 0.04, -0.14);
      pivot.add(cal);

      root.add(pivot);
      wheels.push(spinGroup);
      wheelPivots.push(pivot);
      wheelBaseY.push(baseY);
      if (wz > 0) frontPivots.push(pivot);
    }

    // Phase 2 — ACES-Safe Emissive Headlights, Dynamic Brake Taillights & Hero SpotLights
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xf4fbff,
      emissive: 0xdcf0ff,
      emissiveIntensity: 1.65 * activePresetConfig.emissiveScale,
      roughness: 0.15,
    });
    headMat.userData.baseEmissiveIntensity = 1.65;
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0xff2233,
      emissive: 0xff1624,
      emissiveIntensity: 1.35 * activePresetConfig.emissiveScale,
      roughness: 0.2,
    });
    tailMat.userData.baseEmissiveIntensity = 1.35;
    let ringMat = null;

    if (sp.isPorsche911) {
      // Signature Porsche 992 Flush-Mounted Sloped Oval LED Headlights (sleek aerodynamic contour)
      const bezelGeo = new THREE.TorusGeometry(0.155, 0.018, 10, 24);
      const lensGeo = new THREE.CylinderGeometry(0.148, 0.148, 0.036, 22);
      lensGeo.rotateX(Math.PI * 0.5);
      const housingMat = new THREE.MeshStandardMaterial({
        color: 0x181f2c,
        metalness: 0.72,
        roughness: 0.22,
      });
      ringMat = new THREE.MeshStandardMaterial({
        color: 0xf8fbff,
        emissive: 0xdbeafe,
        emissiveIntensity: 1.45 * activePresetConfig.emissiveScale,
        roughness: 0.15,
      });
      ringMat.userData.baseEmissiveIntensity = 1.45;
      for (const side of [-1, 1]) {
        const pod = new THREE.Group();
        pod.position.set(side * 0.72, 0.615, 1.96);
        pod.rotation.set(-1.12, side * 0.18, side * 0.12);
        pod.scale.set(0.88, 1.38, 1.0);
        const housing = new THREE.Mesh(lensGeo, housingMat);
        housing.position.z = -0.012;
        const bezel = new THREE.Mesh(bezelGeo, ringMat);
        bezel.position.z = 0.008;
        // Porsche 4-point PDLS LED signature dots
        const dotGeo = new THREE.BoxGeometry(0.034, 0.034, 0.022);
        for (const [dx, dy] of [[-0.06, 0.055], [0.06, 0.055], [-0.06, -0.055], [0.06, -0.055]]) {
          const dot = new THREE.Mesh(dotGeo, ringMat);
          dot.position.set(dx, dy, 0.014);
          pod.add(dot);
        }
        pod.add(housing, bezel);
        sprungGroup.add(pod);

        // Lower 992 bumper LED DRL blade
        const drl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.042, 0.06), headMat);
        drl.position.set(side * 0.62, 0.36, 2.31);
        sprungGroup.add(drl);
      }
      // Subtle metallic Porsche hood crest badge
      const crest = new THREE.Mesh(
        new THREE.BoxGeometry(0.075, 0.018, 0.10),
        new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.85, roughness: 0.25 })
      );
      crest.position.set(0, 0.612, 2.02);
      crest.rotation.x = 0.26;
      sprungGroup.add(crest);

      // Signature 992 Carrera 4S Full-Width Seamless Crimson LED Lightbar + 3rd Brake Light
      const pLightbar = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.068, 0.07), tailMat);
      pLightbar.position.set(0, 0.67, -2.33);
      const pTailWingL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.105, 0.075), tailMat);
      pTailWingL.position.set(-0.72, 0.67, -2.32);
      const pTailWingR = pTailWingL.clone();
      pTailWingR.position.x = 0.72;
      const pThirdBrake = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.035, 0.05), tailMat);
      pThirdBrake.position.set(0, 1.02, -1.26);
      sprungGroup.add(pLightbar, pTailWingL, pTailWingR, pThirdBrake);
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
        const spot = new THREE.SpotLight(0xeef6ff, 14, 78, 0.44, 0.68, 1.5);
        spot.castShadow = false;
        spot.position.set(side * 0.68, 0.56, sp.len * 0.5 + 0.05);
        const target = new THREE.Object3D();
        target.position.set(side * 1.1, 0.0, sp.len * 0.5 + 24.0);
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

      // Default Intense Razor-Magenta Neon Underglow Kit (casts glowing aura onto wet asphalt!)
      underglowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#ff0055"),
        map: pbr.particleSprite,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        toneMapped: false,
      });
      underglowQuad = new THREE.Mesh(reflectionQuadGeo, underglowMat);
      underglowQuad.scale.set(1.44, 1.0, 1.24);
      underglowQuad.position.set(0, 0.044, 0.0);
      underglowQuad.visible = true;
      root.add(underglowQuad);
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
      exhaustFlames,
      flameOuterMat,
      flameCoreMat,
      reflectMat,
      underglowMat,
      underglowQuad,
      paintMat,
      rimMat: carRimMat,
      stripeMat,
      stripes,
      plateCtx,
      plateTex,
      lastPlateText,
      lastFinish: "metallic",
      lastRimFinish: "silver",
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

  function ensureVehicleEntry(pool, key, vehicleKey, liveryHex, isHero) {
    let entry = pool.get(key);
    if (!entry || entry.vehicleKey !== vehicleKey) {
      if (entry) scene.remove(entry.root);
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
    if (car.reflectMat) {
      car.reflectMat.visible = !want;
    }
  }

  function removeRemoteCar(id) {
    const entry = remotePool.get(id);
    if (!entry) return;
    scene.remove(entry.root);
    remotePool.delete(id);
  }

  // Reusable 3D Active Racing Checkpoint Arch (Circuit & Sprint)
  const checkpointGateGroup = new THREE.Group();
  const cpPillarMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 2.5,
    toneMapped: false,
  });
  const cpBeamMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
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
  const boardPinkMat = new THREE.MeshStandardMaterial({ color: 0xf43f96, emissive: 0xec2e8a, emissiveIntensity: 2.2, toneMapped: false });
  const boardGoldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 2.2, toneMapped: false });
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

  function spawnParticle(x, y, z, vx, vy, vz, life, sx, sy, sz, rgb, kind = 0) {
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
    return computePresetPixelRatio(quality, window.devicePixelRatio || 1);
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
    }
    if (bloomPass && typeof bloomPass.setSize === "function") {
      bloomPass.setSize(Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(h * dpr)));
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
    if (car.headMat) {
      const base = car.headMat.userData.baseEmissiveIntensity || 1.65;
      car.headMat.emissiveIntensity = base * scale;
    }
    if (car.ringMat) {
      const base = car.ringMat.userData.baseEmissiveIntensity || 1.45;
      car.ringMat.emissiveIntensity = base * scale;
    }
    if (car.tailMat) {
      const base = car.tailMat.userData.baseEmissiveIntensity || 1.35;
      car.tailMat.emissiveIntensity = base * scale;
    }
  }

  function applyEmissiveCompensation(scale) {
    for (let i = 0; i < glowMaterials.length; i++) {
      const mat = glowMaterials[i];
      if (!mat) continue;
      if (typeof mat.userData.baseEmissiveIntensity !== "number") {
        // Normalize legacy over-bright neon strips into an ACES + UnrealBloomPass-safe HDR range
        const rawBase = typeof mat.emissiveIntensity === "number" ? mat.emissiveIntensity : 1.15;
        mat.userData.baseEmissiveIntensity = Math.min(rawBase, 1.2);
      }
      mat.toneMapped = true;
      mat.emissiveIntensity = mat.userData.baseEmissiveIntensity * scale;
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

  // Calibrated Graphics Preset Controller (LOW / MID / HIGH across Garage Showroom & Race/Arena maps)
  function applyGraphicsPreset(nextPreset) {
    quality = normalizeGraphicsPreset(nextPreset || quality);
    const cfg = getGraphicsPresetConfig(quality);
    activePresetConfig = cfg;

    // 1. Core Tone Mapping & Global IBL (Active on ALL presets including LOW)
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = GLOBAL_LIGHTING_CONFIG.toneMappingExposure;
    tuning.toneMappingExposure = GLOBAL_LIGHTING_CONFIG.toneMappingExposure;
    scene.environmentIntensity = GLOBAL_LIGHTING_CONFIG.environmentIntensity;

    // Global Hemisphere Base Fill — active on ALL presets
    hemiLight.color.setHex(GLOBAL_LIGHTING_CONFIG.hemiSkyColor);
    hemiLight.groundColor.setHex(GLOBAL_LIGHTING_CONFIG.hemiGroundColor);
    hemiLight.intensity = GLOBAL_LIGHTING_CONFIG.hemiIntensity;
    hemiLight.visible = true;

    // 2. Shadow Map & Primary DirectionalLight Calibration
    const prevShadowsEnabled = renderer.shadowMap.enabled;
    const prevShadowType = renderer.shadowMap.type;
    renderer.shadowMap.enabled = cfg.shadowsEnabled;
    if (cfg.shadowsEnabled) {
      renderer.shadowMap.type = cfg.shadowType === "PCFSoftShadowMap"
        ? THREE.PCFSoftShadowMap
        : THREE.PCFShadowMap;
      sunLight.castShadow = true;
      if (sunLight.shadow.mapSize.x !== cfg.shadowMapSize) {
        sunLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
        if (sunLight.shadow.map) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
      }
      sunLight.shadow.bias = cfg.shadowBias;
      sunLight.shadow.radius = cfg.shadowRadius;
      sunLight.shadow.camera.updateProjectionMatrix();
    } else {
      sunLight.castShadow = false;
    }
    sunLight.intensity = cfg.directionalIntensity;
    tuning.shadowSoftness = cfg.shadowRadius;

    if (prevShadowsEnabled !== renderer.shadowMap.enabled || prevShadowType !== renderer.shadowMap.type) {
      markShadowMaterialsDirty();
    }

    // 3. Post-Processing Pipeline (Disabled on LOW; HDR UnrealBloomPass + OutputPass on MID & HIGH)
    if (bloomPass) {
      bloomPass.enabled = Boolean(cfg.composerEnabled && cfg.bloom.enabled);
      bloomPass.threshold = cfg.bloom.threshold;
      bloomPass.strength = cfg.bloom.strength;
      bloomPass.radius = cfg.bloom.radius;
    }
    if (outputPass) {
      outputPass.enabled = true;
    }
    tuning.bloomStrength = cfg.bloom.strength;

    // 4. Secondary Rim/Accent PointLights (HIGH only)
    if (!cfg.accentPointLights) {
      heroUnderglowLight.visible = false;
      heroUnderglowLight.intensity = 0;
      heroBrakeGlowLight.visible = false;
      heroBrakeGlowLight.intensity = 0;
      for (let i = 0; i < lampPointLights.length; i++) {
        lampPointLights[i].visible = false;
        lampPointLights[i].intensity = 0;
      }
    }

    // 5. Sync 3D Garage Showroom & Emissive Compensation (LOW 1.4x boost)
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
    if (raw !== "low" && raw !== "mid" && raw !== "medium" && raw !== "high") return quality;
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

  // Load initial circuit
  let activeTrack = initialTrack;
  loadTrack(initialTrack);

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

    // Collision spark burst when camera trauma spikes
    const trauma = player.cameraTrauma || 0;
    if (mode === "playing" && trauma - prevTrauma > 0.22) {
      spawnBurst(player.x, player.y + 0.55, player.z, _burstOrangeRgb, 14);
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

      // Continuous metallic sparks spraying off the car side while rubbing against a guardrail
      if (player.railRubbing && player.speedKmh > 12 && !player.airborne) {
        const rubSide = player.railRubSide || 1;
        const sparkCount = player.speedKmh > 90 ? 3 : 2;
        for (let s = 0; s < sparkCount; s++) {
          const alongOff = (Math.random() - 0.35) * 2.2;
          spawnParticle(
            player.x + fx * alongOff + rx * rubSide * 0.98,
            player.y + 0.54 + (Math.random() - 0.5) * 0.22,
            player.z + fz * alongOff + rz * rubSide * 0.98,
            -fx * (6 + Math.random() * 10) - rx * rubSide * (1.2 + Math.random() * 2.4),
            1.2 + Math.random() * 2.8,
            -fz * (6 + Math.random() * 10) - rz * rubSide * (1.2 + Math.random() * 2.4),
            0.22 + Math.random() * 0.16,
            0.20, 0.20, 0.20,
            _sparkBrightRgb,
            2
          );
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

      // Glowing Orange Drift Sparks spraying from rear wheels during high-angle drifts (Asphalt 9 style)
      if (!player.airborne && player.speedKmh > 42 && (player.driftAngleDeg > 13 || player.driftActive)) {
        for (const side of [-0.96, 0.96]) {
          for (let ds = 0; ds < 2; ds++) {
            spawnParticle(
              player.x - fx * 1.46 + rx * side,
              player.y + 0.16,
              player.z - fz * 1.46 + rz * side,
              -fx * (7 + Math.random() * 9) + rx * side * (1.2 + Math.random() * 2.5),
              1.1 + Math.random() * 2.2,
              -fz * (7 + Math.random() * 9) + rz * side * (1.2 + Math.random() * 2.5),
              0.24 + Math.random() * 0.14,
              0.22, 0.22, 0.22,
              _sparkBrightRgb,
              2
            );
          }
        }
      }

      // Wet rain tire spray plumes proportional to speed and wheel slip
      if (weather === "rain" && player.speedKmh > 26 && !player.airborne) {
        const speedFrac = Math.min(1.0, (player.speedKmh - 26) / 180);
        const sprayScale = 0.55 + speedFrac * 0.85 + maxSlip * 0.45;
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

      // Twin Plasma Nitro Exhaust Jets + Gear-Shift Backfire Pops
      if (player.nitroActive || (player.shiftFlameTimer || 0) > 0) {
        const isNitroJet = Boolean(player.nitroActive);
        for (const side of [-0.44, 0.44]) {
          spawnParticle(
            player.x - fx * 2.42 + rx * side,
            player.y + 0.30,
            player.z - fz * 2.42 + rz * side,
            -fx * (isNitroJet ? 14 : 9) + (Math.random() - 0.5) * 0.8,
            0.14 + Math.random() * 0.2,
            -fz * (isNitroJet ? 14 : 9) + (Math.random() - 0.5) * 0.8,
            isNitroJet ? 0.18 : 0.12,
            isNitroJet ? 0.42 : 0.28, isNitroJet ? 0.62 : 0.36, isNitroJet ? 0.42 : 0.28,
            isNitroJet ? _nitroRgb : _exhaustFlameRgb,
            1
          );
        }
      }
    }

    if (weather === "rain") {
      const drops = quality === "low" ? 3 : quality === "high" ? (isSoftwareGl ? 5 : 9) : (isSoftwareGl ? 4 : 6);
      for (let k = 0; k < drops; k++) {
        spawnParticle(
          camPos[0] + (Math.random() - 0.5) * 34,
          camPos[1] + 9 + Math.random() * 6,
          camPos[2] + (Math.random() - 0.5) * 34,
          0.6, -24.0, 0.4,
          0.55,
          0.06, 1.35, 0.06,
          _rainRgb,
          3
        );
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
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const frac = Math.max(0, p.life / p.maxLife);
      const scale = p.kind === 3 ? 1.0 : p.kind === 1 ? (0.45 + frac * 0.75) : (0.65 + (1 - frac) * 1.15);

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
  }

  function updateSunShadowFrustum(px, py, pz, sunDir) {
    const dist = 68;
    _v1.set(sunDir[0], sunDir[1], sunDir[2]).normalize();

    // Snap shadow target to shadow-map texel grid to prevent near-shadow shimmer
    const mapSize = sunLight.shadow.mapSize.x || 1024;
    const texelSize = (SHADOW_FRUSTUM * 2) / mapSize;
    const sx = Math.round(px / texelSize) * texelSize;
    const sy = Math.round(py / texelSize) * texelSize;
    const sz = Math.round(pz / texelSize) * texelSize;

    sunLight.target.position.set(sx, sy, sz);
    sunLight.position.set(sx + _v1.x * dist, sy + _v1.y * dist, sz + _v1.z * dist);
    sunLight.target.updateMatrixWorld();
  }

  function render(state, dt) {
    const { player, rivals, traffic, remotes, ghost, bonusBoards, myLivery, myVehicle, mode, camMode, todPreset, weather, photoCam, braking, showRacingLine, duel, underglowColor, paintStudio, arcade, eliminator, lookBack } = state;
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
      if (document && document.body && document.body.dataset) {
        document.body.dataset.sceneView = nextSceneView;
      }
      if (!isMenuGarage && garageShowroom.camState.isDragging) {
        garageShowroom.pointerUp();
      }
    }

    // Toggle dedicated 3D Garage Showroom vs Outdoor Race Track world
    const cfg = activePresetConfig;
    garageShowroom.setVisible(isMenuGarage);
    worldGroup.visible = !isMenuGarage;
    skyDome.visible = !isMenuGarage;
    sunLight.visible = !isMenuGarage;
    // Keep Hemisphere Base Fill active on ALL presets in BOTH Garage & Race/Arena
    hemiLight.visible = true;
    hemiLight.color.setHex(GLOBAL_LIGHTING_CONFIG.hemiSkyColor);
    hemiLight.groundColor.setHex(GLOBAL_LIGHTING_CONFIG.hemiGroundColor);
    hemiLight.intensity = GLOBAL_LIGHTING_CONFIG.hemiIntensity;
    skidInstanced.visible = !isMenuGarage;
    particleInstanced.visible = !isMenuGarage;
    debrisMesh.visible = !isMenuGarage;

    // Enforce ACES Filmic exposure clamp (1.05 max) and global IBL intensity (0.75) on ALL presets
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = clampToneMappingExposure(tuning.toneMappingExposure);
    scene.environmentIntensity = GLOBAL_LIGHTING_CONFIG.environmentIntensity;
    sunLight.shadow.radius = cfg.shadowRadius;

    if (isMenuGarage) {
      // Dedicated Automotive Studio PMREM Reflections & Midnight Volumetric FogExp2
      scene.environment = garageShowroom.envTexture;
      activeEnvKey = "__garage__";
      fog.color.copy(garageShowroom.fogColor);
      fog.density = garageShowroom.fogDensity;
      titleRimCyan.intensity = 0;
      titleRimMagenta.intensity = 0;
    } else {
      // Update sky, PMREM reflections, FogExp2 & calibrated time-of-day primary DirectionalLight
      ensureEnvironment(todPreset, weather, preset);

      skyUniforms.uSunDir.value.set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2]).normalize();
      skyUniforms.uZenith.value.setRGB(preset.zenith[0], preset.zenith[1], preset.zenith[2]);
      skyUniforms.uMidSky.value.setRGB(preset.midSky[0], preset.midSky[1], preset.midSky[2]);
      skyUniforms.uHorizon.value.setRGB(preset.horizon[0], preset.horizon[1], preset.horizon[2]);
      skyUniforms.uSunColor.value.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
      skyUniforms.uRain.value = isRain;

      if (isRain > 0.5) {
        fog.color.setRGB(0.14, 0.18, 0.25);
        fog.density = 0.00245;
      } else {
        fog.color.setRGB(
          preset.fogColor[0] * 0.62 + preset.horizon[0] * 0.38,
          preset.fogColor[1] * 0.62 + preset.horizon[1] * 0.38,
          preset.fogColor[2] * 0.62 + preset.horizon[2] * 0.38
        );
        fog.density = 0.00148;
      }

      sunLight.color.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
      sunLight.intensity = computeDirectionalLightIntensity(quality, todPreset, isRain);
    }

    // Calibrated Wet Asphalt Reflections (crisp damp tarmac sheen without GGX whiteout glare)
    if (roadMat) {
      const wantWet = isRain > 0.5;
      if (roadMat.roughnessMap !== pbr.asphaltWetRoughness) {
        roadMat.roughnessMap = pbr.asphaltWetRoughness;
        roadMat.needsUpdate = true;
      }
      roadMat.roughness = wantWet ? 0.28 : 0.42;
      roadMat.metalness = wantWet ? 0.22 : 0.14;
      roadMat.envMapIntensity = wantWet ? 1.15 : 0.95;
    }
    if (facadeMat) {
      facadeMat.emissiveIntensity = Math.max(0.45, preset.nightGlow * 0.85) * cfg.emissiveScale;
    }
    // Automatic Dusk/Night Streetlamp Illumination + Dynamic Warm PointLight Pools (HIGH preset only)
    const lampActive = todPreset === "night" ? 1.0 : (todPreset === "dusk" || todPreset === "dawn") ? 0.65 : 0.0;
    lampGlowMat.emissiveIntensity = (todPreset === "night" ? 1.35 : (todPreset === "dusk" || todPreset === "dawn") ? 1.05 : 0.05) * cfg.emissiveScale;
    if (lampPointLights.length > 0) {
      if (!isMenuGarage && lampActive > 0.05 && streetLampPositions.length > 0 && cfg.accentPointLights) {
        let bestIdx0 = -1, bestD0 = Infinity;
        let bestIdx1 = -1, bestD1 = Infinity;
        for (let li = 0; li < streetLampPositions.length; li++) {
          const lp = streetLampPositions[li];
          const dx = lp.x - player.x;
          const dz = lp.z - player.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD0) {
            bestD1 = bestD0; bestIdx1 = bestIdx0;
            bestD0 = d2; bestIdx0 = li;
          } else if (d2 < bestD1) {
            bestD1 = d2; bestIdx1 = li;
          }
        }
        const lampPow = (todPreset === "night" ? 9 : 5.5) * (1 + isRain * 0.15);
        const picks = [bestIdx0, bestIdx1];
        for (let pi = 0; pi < lampPointLights.length; pi++) {
          const idx = picks[pi];
          if (idx >= 0) {
            const lp = streetLampPositions[idx];
            lampPointLights[pi].visible = true;
            lampPointLights[pi].position.set(lp.x, lp.y, lp.z);
            lampPointLights[pi].intensity = lampPow;
          } else {
            lampPointLights[pi].visible = false;
            lampPointLights[pi].intensity = 0;
          }
        }
      } else {
        for (let pi = 0; pi < lampPointLights.length; pi++) {
          lampPointLights[pi].visible = false;
          lampPointLights[pi].intensity = 0;
        }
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
      const showroomUnderglow = underglowColor === "off" ? "off" : (underglowColor || "#00f0ff");
      garagePose = garageShowroom.update(dt, elapsedSec, showroomUnderglow);
      const diveEase = garageLaunchDive > 0 ? (garageLaunchDive * garageLaunchDive * (3 - 2 * garageLaunchDive)) : 0;
      const diveScale = 1.0 - diveEase * 0.56;
      camPos[0] = garagePose.camX * diveScale;
      camPos[1] = garagePose.camY + (0.96 - garagePose.camY) * diveEase;
      camPos[2] = garagePose.camZ * diveScale;
      lookTargetX = garagePose.lookX;
      lookTargetY = garagePose.lookY - diveEase * 0.08;
      lookTargetZ = garagePose.lookZ;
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
      const baseDist = camMode === 0 ? 8.6 : camMode === 1 ? 6.1 : camMode === 2 ? -0.25 : -2.05;
      const height = camMode === 0 ? 3.15 : camMode === 1 ? 2.25 : camMode === 2 ? 1.44 : 0.86;
      const lookAhead = camMode >= 2 ? 22.0 : 12.0;
      const lookY = camMode === 3 ? 0.75 : camMode === 2 ? 1.05 : 1.25;

      // Gently orbit & widen chase rig when wrecked so the camera always frames the full 3D barrel-roll tumble cleanly
      if (camYaw === null || engineLookBackWasActive || camMode >= 2) {
        camYaw = pYaw;
        camDriftOrbit = 0;
      } else if (player.wrecked) {
        camYaw += (player.wreckCamOrbitDir || 1) * 0.45 * dt;
        camDriftOrbit *= Math.exp(-4.0 * dt);
      } else {
        let dYaw = pYaw - camYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        const yawRate = camMode === 0 ? 7.2 : 9.5;
        camYaw += dYaw * (1 - Math.exp(-yawRate * dt));

        const slipRad = (player.signedDriftAngleDeg || 0) * 0.0174533;
        const driftWeight = Math.max(0, Math.min(1, (speedKmh - 35) / 65));
        const targetOrbit = Math.max(-0.20, Math.min(0.20, slipRad * 0.30)) * driftWeight;
        camDriftOrbit += (targetOrbit - camDriftOrbit) * (1 - Math.exp(-6.0 * dt));
      }

      const nitroSpool = player.nitroSpool || 0;
      const targetPull = camMode < 2
        ? (Math.min(1, speedKmh / 330) * 0.85 + nitroSpool * 0.35 + (player.wrecked ? 3.1 : 0))
        : (player.wrecked ? 9.5 : 0);
      camSpeedPull += (targetPull - camSpeedPull) * (1 - Math.exp(-5.0 * dt));
      const dist = baseDist + camSpeedPull;

      const targetHeightY = py + height + (player.wrecked ? (camMode >= 2 ? 2.4 : 1.15) : 0);
      if (camHeightSmooth === null || engineLookBackWasActive || (camMode >= 2 && !player.wrecked)) {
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

      if (!camWorldInit || engineLookBackWasActive || (camMode >= 2 && !player.wrecked)) {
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
      if (titleRimCyan && titleRimMagenta) {
        titleRimCyan.intensity = 0;
        titleRimMagenta.intensity = 0;
      }
    }

    camera.position.set(camPos[0], camPos[1], camPos[2]);
    camera.lookAt(lookTargetX, lookTargetY, lookTargetZ);
    if (!isMenuGarage) {
      updateWorldChunks(camPos[0], camPos[2]);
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
    const heroLivery = myLivery || "#e11d48";
    if (!heroCar || heroCar.vehicleKey !== heroKey) {
      if (heroCar) scene.remove(heroCar.root);
      heroCar = createCompositeCar(heroKey, heroLivery, true);
      scene.add(heroCar.root);
    } else if (heroCar.paintMat && heroCar.livery !== heroLivery) {
      heroCar.paintMat.color.set(heroLivery);
      if (heroCar.reflectMat) heroCar.reflectMat.color.set(heroLivery);
      heroCar.livery = heroLivery;
    }
    if (heroCar.paintMat) {
      heroCar.paintMat.envMapIntensity = isMenuGarage ? 2.25 : 1.60;
    }

    const showHero = isMenuGarage || mode === "photo" || lookBack || camMode !== 3 || player.wrecked;
    heroCar.root.visible = showHero;
    if (isMenuGarage && garagePose) {
      heroCar.root.position.set(0, garageShowroom.turntableY, 0);
      heroCar.root.rotation.set(0, garagePose.turntableAngle, 0);
      setCarGhostVisual(heroCar, false);
      if (heroCar.sprungGroup) {
        heroCar.sprungGroup.position.y = player.rideHeightOffset || 0;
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
      if (heroCar.sprungGroup) {
        const suspHeave = player.suspension ? (player.suspension.heave || 0) : 0;
        heroCar.sprungGroup.position.y = (player.rideHeightOffset || 0) + suspHeave;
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
        heroCar.paintMat.envMapIntensity = 1.95;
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
          heroCar.paintMat.envMapIntensity = 1.50;
          heroCar.paintMat.normalScale.set(0.75, 0.75);
        } else if (fin === "matte") {
          heroCar.paintMat.color.set(heroLivery);
          heroCar.paintMat.metalness = 0.16;
          heroCar.paintMat.roughness = 0.82;
          heroCar.paintMat.clearcoat = 0.0;
          heroCar.paintMat.envMapIntensity = 0.55;
          heroCar.paintMat.normalScale.set(0.06, 0.06);
        } else if (fin === "chrome") {
          heroCar.paintMat.color.set(heroLivery).lerp(_c2.set("#ffffff"), 0.45);
          heroCar.paintMat.metalness = 1.0;
          heroCar.paintMat.roughness = 0.08;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.02;
          heroCar.paintMat.envMapIntensity = 2.3;
          heroCar.paintMat.normalScale.set(0.03, 0.03);
        } else {
          heroCar.paintMat.color.set(heroLivery);
          heroCar.paintMat.metalness = 0.84;
          heroCar.paintMat.roughness = 0.28;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.08;
          heroCar.paintMat.envMapIntensity = 1.60;
          heroCar.paintMat.normalScale.set(0.11, 0.11);
        }
      }

      if (heroCar.stripes && heroCar.stripeMat) {
        const st = paintStudio.stripeStyle || "none";
        heroCar.stripes.twin.visible = st === "twin";
        heroCar.stripes.center.visible = st === "center";
        heroCar.stripes.side.visible = st === "side";
        heroCar.stripeMat.color.set(paintStudio.stripeColor || "#f8fafc");
      }

      if (heroCar.rimMat && heroCar.lastRimFinish !== (paintStudio.rimFinish || "silver")) {
        const rf = paintStudio.rimFinish || "silver";
        heroCar.lastRimFinish = rf;
        const rimMap = {
          silver: { c: 0xe6ecf5, m: 0.96, r: 0.18 },
          black: { c: 0x161922, m: 0.55, r: 0.34 },
          gold: { c: 0xf5b932, m: 0.95, r: 0.20 },
          bronze: { c: 0xb87333, m: 0.88, r: 0.26 },
          cyan: { c: 0x06d6f0, m: 0.85, r: 0.20 },
        };
        const cfg = rimMap[rf] || rimMap.silver;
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
    const steerVis = isMenuGarage ? 0.22 : Math.max(-0.42, Math.min(0.42, (player.steerAngle || 0) * 0.72));
    for (let i = 0; i < heroCar.wheels.length; i++) {
      heroCar.wheels[i].rotation.x = wheelSpinAngle;
    }
    for (let i = 0; i < heroCar.frontPivots.length; i++) {
      heroCar.frontPivots[i].rotation.y = steerVis;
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

    // Dynamic Brake Disc Glow + Taillight Intensification
    const isBraking = !isMenuGarage && (Boolean(braking) || (player.driftAngleDeg > 14 && speedKmh > 55));
    if (isBraking && speedKmh > 25) {
      brakeHeat = Math.min(1.0, brakeHeat + dt * 2.4);
    } else {
      brakeHeat = Math.max(0.0, brakeHeat - dt * 1.15);
    }
    if (heroCar.brakeDiscMat) {
      heroCar.brakeDiscMat.emissiveIntensity = brakeHeat * 2.6 * cfg.emissiveScale;
    }
    if (heroCar.headMat) {
      heroCar.headMat.emissiveIntensity = (isMenuGarage ? 1.55 : 1.65) * cfg.emissiveScale;
    }
    if (heroCar.ringMat) {
      heroCar.ringMat.emissiveIntensity = 1.45 * cfg.emissiveScale;
    }
    if (heroCar.tailMat) {
      heroCar.tailMat.emissiveIntensity = (isMenuGarage ? 1.45 : (isBraking ? 2.8 : 1.35)) * cfg.emissiveScale;
    }
    const hornPulse = (player.hornFlash || 0) > 0 ? 1.55 : 1.0;
    const spotIntensity = isMenuGarage
      ? 6
      : (todPreset === "night" ? 20 : todPreset === "dusk" || todPreset === "dawn" ? 12 : 4) * (1 + isRain * 0.35) * hornPulse;
    for (let i = 0; i < heroCar.headSpots.length; i++) {
      heroCar.headSpots[i].intensity = cfg.accentPointLights ? spotIntensity : (quality === "medium" ? spotIntensity * 0.65 : 0);
    }
    if (heroCar.reflectMat) {
      heroCar.reflectMat.opacity = isMenuGarage ? 0.32 : (isRain > 0.5 ? 0.44 : 0.24);
    }
    // Subtle Colored Neon Underglow Beneath Chassis (cool cyan default in Garage Showroom, user kit respected)
    const effectiveUnderglow = underglowColor === "off"
      ? null
      : (underglowColor || (isMenuGarage ? "#00f0ff" : "#ff0055"));
    if (heroCar.underglowQuad && heroCar.underglowMat) {
      if (effectiveUnderglow) {
        heroCar.underglowQuad.visible = true;
        heroCar.underglowMat.color.set(effectiveUnderglow);
        const boostGlow = !isMenuGarage && player.nitroActive ? 0.14 : 0;
        const baseGlow = isMenuGarage ? 0.52 : (todPreset === "night" ? 0.78 : 0.62);
        heroCar.underglowMat.opacity = Math.min(0.92, baseGlow + boostGlow + Math.sin(elapsedSec * 4.0) * 0.05);
      } else {
        heroCar.underglowQuad.visible = false;
      }
    }
    // Secondary Accent PointLights in Race/Arena — HIGH preset only (Underglow + Dynamic Brake-Light Ground Glow)
    if (cfg.accentPointLights && !isMenuGarage && effectiveUnderglow) {
      heroUnderglowLight.visible = true;
      heroUnderglowLight.color.set(effectiveUnderglow);
      heroUnderglowLight.position.set(px, py + 0.32, pz);
      heroUnderglowLight.intensity = 2.0 + (player.nitroActive ? 1.2 : 0);
    } else {
      heroUnderglowLight.visible = false;
      heroUnderglowLight.intensity = 0;
    }
    if (cfg.accentPointLights && !isMenuGarage && isBraking) {
      heroBrakeGlowLight.visible = true;
      heroBrakeGlowLight.position.set(px - Math.sin(pYaw) * 2.55, py + 0.42, pz - Math.cos(pYaw) * 2.55);
      heroBrakeGlowLight.intensity = 3.2;
    } else {
      heroBrakeGlowLight.visible = false;
      heroBrakeGlowLight.intensity = 0;
    }
    // Animated 3D Dual Exhaust Plasma & Gear-Shift Backfire Flames
    if (heroCar.exhaustFlames && heroCar.exhaustFlames.length > 0) {
      const nitroOn = !player.wrecked && Boolean(player.nitroActive) && mode === "playing";
      const shiftPop = !player.wrecked && (player.shiftFlameTimer || 0) > 0 && mode === "playing";
      const showFlames = nitroOn || shiftPop;
      for (let fi = 0; fi < heroCar.exhaustFlames.length; fi++) {
        const fl = heroCar.exhaustFlames[fi];
        fl.visible = showFlames;
        if (showFlames) {
          const flicker = 0.78 + Math.sin(elapsedSec * 72.0 + fi * 2.1) * 0.26;
          const lenScale = nitroOn ? (1.15 + (player.nitroShockwave || 0) * 0.75) * flicker : 0.72 * flicker;
          const radScale = nitroOn ? (0.95 + (player.nitroShockwave || 0) * 0.35) : 0.78;
          fl.scale.set(radScale, radScale, lenScale);
        }
      }
      if (heroCar.flameOuterMat && heroCar.flameCoreMat) {
        if (nitroOn) {
          heroCar.flameOuterMat.color.setHex(0xff0055);
          heroCar.flameCoreMat.color.setHex(0x00f0ff);
        } else {
          heroCar.flameOuterMat.color.setHex(0xff6b00);
          heroCar.flameCoreMat.color.setHex(0xe6ff00);
        }
      }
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
        arenaBoostMat.emissiveIntensity = 2.1 + Math.sin(elapsedSec * 6.5) * 0.65;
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

    // Clean Remote Peer Render + Immediate Pruning of Disconnected IDs
    const activeRemoteIds = new Set();
    if (!isMenuGarage) {
      for (let i = 0; i < remotes.length; i++) {
        const rm = remotes[i];
        const rId = rm.id || `rm_${i}`;
        activeRemoteIds.add(rId);
        const car = ensureVehicleEntry(remotePool, rId, rm.vehicle || "apex-v10", rm.livery || "#38bdf8", false);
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
        if (car.tailMat) car.tailMat.emissiveIntensity = rm.brakeLights ? 4.4 : 1.5;
        setCarGhostVisual(car, (rm.ghostMs || 0) > 0);
      }
    } else {
      for (const entry of remotePool.values()) entry.root.visible = false;
    }
    if (!isMenuGarage) {
      for (const [id] of remotePool.entries()) {
        if (!activeRemoteIds.has(id)) {
          removeRemoteCar(id);
        }
      }
    }

    // Phase 6 — Render Frame (Direct renderer.render on LOW; HDR EffectComposer + UnrealBloomPass + OutputPass on MID/HIGH)
    const useComposer = Boolean(composer && cfg.composerEnabled);
    if (useComposer) {
      canvas.style.filter = "";
      const boostPulse = mode === "playing"
        ? Math.min(0.65, (player.nitroSpool || 0) * 0.55)
        : 0.0;
      if (bloomPass) {
        bloomPass.enabled = Boolean(cfg.bloom.enabled);
        bloomPass.threshold = cfg.bloom.threshold;
        bloomPass.radius = cfg.bloom.radius;
        bloomPass.strength = cfg.bloom.strength + (mode === "playing" ? boostPulse * 0.08 : 0);
      }
      if (outputPass) outputPass.enabled = true;
      forzaPostPass.uniforms.uRadialBlur.value = mode === "playing" ? speedNorm * (0.45 + (player.nitroSpool || 0) * 0.35) : 0.0;
      forzaPostPass.uniforms.uBoostPulse.value = boostPulse;
      forzaPostPass.uniforms.uTime.value = elapsedSec;
      forzaPostPass.uniforms.uFilterMode.value = filterMode;
      composer.render();
    } else {
      // Zero post-FX overhead direct render on LOW (ACESFilmicToneMapping + sRGB handled directly by WebGLRenderer)
      canvas.style.filter = CSS_FILTERS[filterMode] || "";
      renderer.render(scene, camera);
    }
  }

  // Software WebGL GPU-sync frame pacing helper (prevents SwiftShader backlog stalls)
  function afterDraw(cb) {
    if (!isSoftwareGl) {
      requestAnimationFrame(cb);
      return;
    }
    const gl = renderer.getContext();
    if (!gl || typeof gl.fenceSync !== "function") {
      setTimeout(() => requestAnimationFrame(cb), 64);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) {
        setTimeout(poll, 16);
      } else {
        gl.deleteSync(sync);
        setTimeout(() => requestAnimationFrame(cb), 64);
      }
    };
    setTimeout(poll, 16);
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
    const dist = camMode === 0 ? 8.6 : camMode === 1 ? 6.1 : camMode === 2 ? -0.25 : -2.05;
    const height = camMode === 0 ? 3.15 : camMode === 1 ? 2.25 : camMode === 2 ? 1.44 : 0.86;
    const lookAhead = camMode >= 2 ? 22.0 : 12.0;
    const lookY = camMode === 3 ? 0.75 : camMode === 2 ? 1.05 : 1.25;
    camYaw = player.yaw;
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
  }

  function spawnExhaustFlame(player) {
    const fx = Math.sin(player.yaw);
    const fz = Math.cos(player.yaw);
    const rx = -fz;
    const rz = fx;
    for (const side of [-0.42, 0.42]) {
      spawnParticle(
        player.x - fx * 2.42 + rx * side,
        player.y + 0.34,
        player.z - fz * 2.42 + rz * side,
        -fx * 9 + (Math.random() - 0.5) * 0.8,
        0.18,
        -fz * 9 + (Math.random() - 0.5) * 0.8,
        0.13,
        0.38, 0.44, 0.38,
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
      : renderer.shadowMap.type === THREE.PCFSoftShadowMap
        ? "PCFSoftShadowMap"
        : renderer.shadowMap.type === THREE.PCFShadowMap
          ? "PCFShadowMap"
          : String(renderer.shadowMap.type);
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
      sunShadowFrustum: Math.abs(sunLight.shadow.camera.right),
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

  const engineApi = {
    isSoftwareGl,
    tuning,
    getQuality,
    setQuality,
    applyGraphicsPreset,
    getGraphicsState,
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
    THREE,
    getRaycastSurfaces: () => raycastSurfaces,
    loadTrack: (t) => {
      activeTrack = t;
      clearSkids();
      loadTrack(t);
      if (typeof window !== "undefined" && window.ApexPhysics && typeof window.ApexPhysics.setRaycastSurfaces === "function") {
        window.ApexPhysics.setRaycastSurfaces(raycastSurfaces);
      }
    },
    clearSkids,
    removeRemoteCar,
    spawnBurst,
    spawnCollisionSparks,
    spawnWreckExplosion,
    spawnExhaustFlame,
    capturePhoto,
    snapCamera,
    afterDraw,
    resize,
    render,
  };
  window.__APEX_ENGINE__ = engineApi;
  return engineApi;
}

window.ApexEngine = { createEngine };
