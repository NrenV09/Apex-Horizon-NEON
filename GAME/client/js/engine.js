// Apex Horizon — Photorealistic Three.js PBR Engine (Phases 1–7: ACES/PMREM, Clearcoat Cars, Wet Asphalt, Instanced Foliage, Post-FX & Quality Presets)
import {
  THREE,
  EffectComposer,
  RenderPass,
  UnrealBloomPass,
  SSAOPass,
  ShaderPass,
  OutputPass,
} from "../vendor/three-bundle.js";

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

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);

    // Horizon-to-zenith atmospheric gradient matching time-of-day preset
    vec3 col = mix(uHorizon, uMidSky, smoothstep(0.01, 0.30, h));
    col = mix(col, uZenith, smoothstep(0.24, 0.88, h));

    // Subtle below-horizon ground reflection bounce for seamless PMREM & horizon
    if (dir.y < 0.0) {
      col = mix(uHorizon * 0.65, uZenith * 0.25, clamp(-dir.y * 2.5, 0.0, 1.0));
    }

    // Physically coherent Mie sun halo & crisp solar disc aligned with DirectionalLight
    vec3 sunDir = normalize(uSunDir);
    float sunCos = max(dot(dir, sunDir), 0.0);
    float sunVis = 1.0 - uRain * 0.78;
    float halo = pow(sunCos, 10.0) * 0.42 + pow(sunCos, 96.0) * 0.85;
    float disc = smoothstep(0.9986, 0.9995, sunCos) * 2.8;
    col += uSunColor * halo * sunVis;
    col += mix(uSunColor, vec3(1.0), 0.55) * disc * sunVis;

    // Overcast storm veil during rain
    vec3 stormCol = mix(uHorizon * 0.32, vec3(0.10, 0.13, 0.19), 0.65);
    col = mix(col, stormCol, uRain * 0.52);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const FORZA_POST_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uRadialBlur: { value: 0.0 },
    uVignette: { value: 0.18 },
    uChromatic: { value: 0.0014 },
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

      // Subtle outer-edge radial speed sense (keeps track & car razor sharp with zero ghosting)
      vec3 col = vec3(0.0);
      if (uRadialBlur > 0.001) {
        float blurAmt = uRadialBlur * smoothstep(0.28, 0.85, dist);
        vec2 stepVec = toCenter * blurAmt * 0.014;
        col += texture2D(tDiffuse, vUv).rgb * 0.42;
        col += texture2D(tDiffuse, vUv - stepVec * 0.5).rgb * 0.22;
        col += texture2D(tDiffuse, vUv - stepVec * 1.0).rgb * 0.16;
        col += texture2D(tDiffuse, vUv - stepVec * 1.6).rgb * 0.12;
        col += texture2D(tDiffuse, vUv - stepVec * 2.2).rgb * 0.08;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Very subtle edge-only chromatic aberration
      float ca = (uChromatic + uRadialBlur * 0.0016) * smoothstep(0.25, 0.85, dist);
      if (ca > 0.0001) {
        vec2 dir = normalize(toCenter + vec2(1e-5));
        col.r = mix(col.r, texture2D(tDiffuse, vUv + dir * ca).r, 0.65);
        col.b = mix(col.b, texture2D(tDiffuse, vUv - dir * ca).b, 0.65);
      }

      // Restrained cinematic vignette & micro film grain
      float vig = 1.0 - smoothstep(0.42, 1.08, dist) * uVignette;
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

function createOrganicMountainGeometry(radius, height, seed, isMesa) {
  const segR = 20;
  const segH = 10;
  const geo = isMesa
    ? new THREE.CylinderGeometry(radius * 0.46, radius, height, segR, segH, false)
    : new THREE.ConeGeometry(radius, height, segR, segH, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hNorm = (y + height * 0.5) / Math.max(0.01, height);
    const ang = Math.atan2(z, x);
    const ridge1 = Math.sin(ang * 3.0 + seed * 1.7 + hNorm * 2.4) * 0.16;
    const ridge2 = Math.cos(ang * 5.0 - seed * 2.3 + hNorm * 5.0) * 0.09;
    const stepShelf = isMesa ? Math.sin(hNorm * Math.PI * 6.0) * 0.055 : 0;
    const radialScale = 1.0 + (ridge1 + ridge2 + stepShelf) * (1.0 - hNorm * (isMesa ? 0.25 : 0.72));
    pos.setXYZ(i, x * radialScale, y, z * radialScale);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildTerrainCheckPts(samples) {
  const step = Math.max(1, Math.floor(samples.length / 72));
  const checkPts = [];
  for (let i = 0; i < samples.length; i += step) {
    checkPts.push(samples[i]);
  }
  return checkPts;
}

function sampleTerrainHeight(wx, wz, baseTopY, checkPts, roadHalfW) {
  const safeClearSq = Math.pow(roadHalfW + 18, 2);
  const rampEndSq = Math.pow(roadHalfW + 64, 2);
  let minDistSq = Infinity;
  for (let k = 0; k < checkPts.length; k++) {
    const dx = wx - checkPts[k].x;
    const dz = wz - checkPts[k].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDistSq) minDistSq = d2;
  }
  const blend = Math.max(0, Math.min(1, (minDistSq - safeClearSq) / Math.max(1, rampEndSq - safeClearSq)));
  const smooth = blend * blend * (3 - 2 * blend);
  const hill =
    (Math.sin(wx * 0.011 + wz * 0.008) * 3.8 +
      Math.cos(wx * 0.023 - wz * 0.019) * 2.1 +
      Math.sin(wx * 0.047 + wz * 0.041) * 0.85) *
    smooth;
  return baseTopY + Math.max(-0.8, hill);
}

function createSculptedTerrainGeometry(width, depth, centerX, centerZ, baseTopY, samples, roadHalfW, checkPts) {
  const segX = 56;
  const segZ = 56;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position;
  const pts = checkPts || buildTerrainCheckPts(samples);

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + centerX;
    const wz = pos.getZ(i) + centerZ;
    pos.setY(i, sampleTerrainHeight(wx, wz, baseTopY, pts, roadHalfW));
  }
  geo.computeVertexNormals();
  return geo;
}

export function createEngine(canvas, initialTrack, worldModel, carModels) {
  const isSoftwareGl = detectSoftwareGl();

  // Phase 7 — Exposed live tuning knobs (accessible via engine.tuning and window.__APEX_TUNING__)
  const tuning = {
    toneMappingExposure: 1.04,
    bloomStrength: 0.38,
    shadowSoftness: 2.8,
    wetRoadRoughness: 0.34,
  };
  window.__APEX_TUNING__ = tuning;

  let quality = isSoftwareGl ? "low" : "medium";

  // Phase 1 — WebGLRenderer & ACES Filmic Color Pipeline
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isSoftwareGl,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = tuning.toneMappingExposure;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));

  const maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4;
  const pbr = window.ApexTextures.createPbrTextures(THREE, maxAniso);

  const scene = new THREE.Scene();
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

  // Phase 1 — PMREMGenerator Procedural Environment Reflections (cached per time-of-day + weather)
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
  // Subtle overhead softbox strip cards in the PMREM studio scene to accentuate Forza clearcoat body curves
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.45), side: THREE.DoubleSide });
  const stripA = new THREE.Mesh(new THREE.PlaneGeometry(24, 3.2), stripMat);
  stripA.position.set(0, 16, 10);
  stripA.lookAt(0, 0, 0);
  envScene.add(stripA);
  const stripB = new THREE.Mesh(new THREE.PlaneGeometry(18, 2.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.8, 1.15, 1.5), side: THREE.DoubleSide }));
  stripB.position.set(-14, 11, -8);
  stripB.lookAt(0, 0, 0);
  envScene.add(stripB);

  function ensureEnvironment(todPreset, weather, preset) {
    const key = `${todPreset}:${weather}`;
    if (key === activeEnvKey) return;
    activeEnvKey = key;

    if (!envCache.has(key)) {
      const isRain = weather === "rain" ? 1.0 : 0.0;
      envSkyMat.uniforms.uSunDir.value.set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2]).normalize();
      envSkyMat.uniforms.uZenith.value.setRGB(preset.zenith[0], preset.zenith[1], preset.zenith[2]);
      envSkyMat.uniforms.uMidSky.value.setRGB(preset.midSky[0], preset.midSky[1], preset.midSky[2]);
      envSkyMat.uniforms.uHorizon.value.setRGB(preset.horizon[0], preset.horizon[1], preset.horizon[2]);
      envSkyMat.uniforms.uSunColor.value.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
      envSkyMat.uniforms.uRain.value = isRain;
      const stripBoost = todPreset === "night" ? 0.55 : isRain > 0.5 ? 0.85 : 1.35;
      stripMat.color.setRGB(
        preset.sunColor[0] * stripBoost,
        preset.sunColor[1] * stripBoost,
        preset.sunColor[2] * stripBoost
      );
      const rt = pmremGenerator.fromScene(envScene, 0.04);
      envCache.set(key, rt);
    }
    scene.environment = envCache.get(key).texture;
  }

  // Phase 4 — Unified Time-of-Day Lighting (Car-Following Soft Sun + Hemisphere Fill)
  const sunLight = new THREE.DirectionalLight(0xffcf9a, 2.8);
  sunLight.castShadow = !isSoftwareGl;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 165;
  const SHADOW_FRUSTUM = 38;
  sunLight.shadow.camera.left = -SHADOW_FRUSTUM;
  sunLight.shadow.camera.right = SHADOW_FRUSTUM;
  sunLight.shadow.camera.top = SHADOW_FRUSTUM;
  sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.035;
  sunLight.shadow.radius = tuning.shadowSoftness;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x6e84b8, 0x1d2330, 0.95);
  scene.add(hemiLight);

  // Phase 6 — Restrained Forza EffectComposer Pipeline (GPU Medium / High)
  let composer = null;
  let renderPass = null;
  let ssaoPass = null;
  let bloomPass = null;
  let forzaPostPass = null;
  let outputPass = null;

  if (!isSoftwareGl) {
    try {
      composer = new EffectComposer(renderer);
      renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      ssaoPass = new SSAOPass(scene, camera, window.innerWidth, window.innerHeight);
      ssaoPass.kernelRadius = 9;
      ssaoPass.minDistance = 0.004;
      ssaoPass.maxDistance = 0.085;
      ssaoPass.enabled = false;
      composer.addPass(ssaoPass);

      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        tuning.bloomStrength,
        0.42,
        0.85
      );
      composer.addPass(bloomPass);

      forzaPostPass = new ShaderPass(FORZA_POST_SHADER);
      composer.addPass(forzaPostPass);

      outputPass = new OutputPass();
      composer.addPass(outputPass);
    } catch (_err) {
      composer = null;
      renderPass = null;
      ssaoPass = null;
      bloomPass = null;
      forzaPostPass = null;
      outputPass = null;
    }
  }

  // Shared Track & World Containers
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  let roadMat = null;
  let oceanMat = null;
  let facadeMat = null;
  let glowMaterials = [];
  let grassInstanced = null;
  let grassMaxCount = 0;
  let shrubInstanced = null;
  let shrubMaxCount = 0;
  let racingLineMesh = null;

  // Shared GPU Wind-Sway Uniform (zero per-frame CPU overhead)
  const windUniform = { value: 0 };
  function applyWindSway(mat, amp, heightPivot) {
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
    glowMaterials = [];
    racingLineMesh = null;
    roadMat = null;
    oceanMat = null;
    facadeMat = null;
    grassInstanced = null;
    grassMaxCount = 0;
    shrubInstanced = null;
    shrubMaxCount = 0;
  }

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

      // Smooth terrain-following surface normal: cross(right, tangent3D)
      _v1.set(next.x - prev.x, next.y - prev.y, next.z - prev.z).normalize();
      _v2.set(s.rx, 0, s.rz).normalize();
      _v3.crossVectors(_v2, _v1).normalize();
      if (_v3.y < 0) _v3.negate();

      let lOff, rOff, lY, rY;
      if (isCurbSide === -1) {
        lOff = -(halfW + 1.05);
        rOff = -(halfW - 0.12);
        lY = yOffset + 0.08;
        rY = yOffset + 0.04;
      } else if (isCurbSide === 1) {
        lOff = halfW - 0.12;
        rOff = halfW + 1.05;
        lY = yOffset + 0.04;
        rY = yOffset + 0.08;
      } else {
        lOff = -halfW;
        rOff = halfW;
        lY = yOffset;
        rY = yOffset;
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
        const lat0 = (railOffset + p0[0]) * side;
        const lat1 = (railOffset + p1[0]) * side;
        const wx0 = s.x + s.rx * lat0;
        const wy0 = s.y + p0[1];
        const wz0 = s.z + s.rz * lat0;
        const wx1 = s.x + s.rx * lat1;
        const wy1 = s.y + p1[1];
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

  function loadTrack(track) {
    clearWorldGroup();
    const samples = track.samples;
    const nS = samples.length;
    const roadW = track.ROAD_HALF_WIDTH;

    // 1. High-Detail PBR Asphalt Road Ribbon (Normal + Dry/Wet Puddle Roughness Maps)
    const roadGeo = buildRibbonGeometry(samples, roadW, 0.0, 0.42, 0);
    roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.asphaltAlbedo,
      normalMap: pbr.asphaltNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: pbr.asphaltDryRoughness,
      roughness: 0.90,
      metalness: 0.04,
      envMapIntensity: 0.72,
      side: THREE.DoubleSide,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    roadMesh.userData.disposeGeo = true;
    roadMesh.userData.disposeMat = true;
    worldGroup.add(roadMesh);

    // 2. Textured Aggregate Concrete Shoulders & Ribbed PBR Motorsport Rumble Curbs
    const shoulderGeo = buildRibbonGeometry(samples, roadW + 2.8, -0.14, 0.42, 0);
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4b4,
      map: pbr.shoulderAlbedo,
      normalMap: pbr.shoulderNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: pbr.shoulderRoughness,
      roughness: 0.94,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
    shoulderMesh.receiveShadow = true;
    shoulderMesh.userData.disposeGeo = true;
    shoulderMesh.userData.disposeMat = true;
    worldGroup.add(shoulderMesh);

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

      const postStep = nS > 320 ? 2 : 1;
      const postMatrices = [];
      const refLMatrices = [];
      const refRMatrices = [];
      for (let i = 0; i < nS; i += postStep) {
        const s = samples[i];
        const yaw = Math.atan2(s.tx, s.tz);
        _q1.setFromAxisAngle(_up, yaw);
        _v2.set(1, 1, 1);
        for (const side of [-1, 1]) {
          const postLat = (railOffset + 0.18) * side;
          _v1.set(s.x + s.rx * postLat, s.y + 0.46, s.z + s.rz * postLat);
          _m1.compose(_v1, _q1, _v2);
          postMatrices.push(_m1.clone());

          if (i % (postStep * 3) === 0) {
            const refLat = (railOffset + 0.03) * side;
            _v1.set(s.x + s.rx * refLat, s.y + 0.66, s.z + s.rz * refLat);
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

    // Precompute shared terrain sampler so EVERY grass tuft, shrub, tree, palm, cactus & boulder is grounded flush!
    const groundDef = track.def.ground || worldModel.environment;
    const mlDef = groundDef && groundDef.mainland ? groundDef.mainland : null;
    const terrainCheckPts = buildTerrainCheckPts(samples);
    const mlTopY = mlDef ? mlDef.center[1] + mlDef.size[1] * 0.5 : -0.45;
    const isCanyonBiome = track.key === "canyon";
    const isAlpineBiome = track.key === "alpine";
    const hasCoastalPalms = track.key === "coastal" || track.key === "neonbay";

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

    // 3. Dense Grounded Instanced Wild Meadow Grass & Leafy Roadside Shrubs
    const grassMatrices = [];
    const grassColors = [];
    const shrubMatrices = [];
    const shrubColors = [];

    for (let i = 0; i < nS; i++) {
      const s = samples[i];
      for (const side of [-1, 1]) {
        // 4 layered meadow grass clumps per side per track segment (2x denser, grounded flush)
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
          grassMatrices.push(_m1.clone());

          const tint = 0.84 + ((i * 17 + k * 29) % 100) * 0.0032;
          if (isCanyonBiome) {
            grassColors.push(new THREE.Color(tint * 1.14, tint * 0.92, tint * 0.56));
          } else if (isAlpineBiome) {
            grassColors.push(new THREE.Color(tint * 0.86, tint * 0.98, tint * 0.86));
          } else {
            grassColors.push(new THREE.Color(tint * 0.94, tint * 1.06, tint * 0.88));
          }
        }

        // Leafy roadside shrubs clustered near shoulders and tree bases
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
            shrubMatrices.push(_m1.clone());

            const st = 0.82 + ((i * 23 + (side > 0 ? 11 : 3)) % 100) * 0.0034;
            if (isCanyonBiome) {
              shrubColors.push(new THREE.Color(st * 0.86, st * 0.92, st * 0.64)); // Desert sagebrush
            } else if (isAlpineBiome) {
              shrubColors.push(new THREE.Color(st * 0.82, st * 0.95, st * 0.88));
            } else {
              shrubColors.push(new THREE.Color(st * 0.92, st * 1.05, st * 0.86));
            }
          }
        }
      }
    }

    grassMaxCount = grassMatrices.length;
    if (grassMaxCount > 0) {
      grassInstanced = new THREE.InstancedMesh(grassGeo, grassMat, grassMaxCount);
      for (let i = 0; i < grassMaxCount; i++) {
        grassInstanced.setMatrixAt(i, grassMatrices[i]);
        grassInstanced.setColorAt(i, grassColors[i]);
      }
      grassInstanced.instanceMatrix.needsUpdate = true;
      if (grassInstanced.instanceColor) grassInstanced.instanceColor.needsUpdate = true;
      grassInstanced.receiveShadow = true;
      worldGroup.add(grassInstanced);
    }

    shrubMaxCount = shrubMatrices.length;
    if (shrubMaxCount > 0) {
      shrubInstanced = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubMaxCount);
      for (let i = 0; i < shrubMaxCount; i++) {
        shrubInstanced.setMatrixAt(i, shrubMatrices[i]);
        shrubInstanced.setColorAt(i, shrubColors[i]);
      }
      shrubInstanced.instanceMatrix.needsUpdate = true;
      if (shrubInstanced.instanceColor) shrubInstanced.instanceColor.needsUpdate = true;
      shrubInstanced.receiveShadow = true;
      shrubInstanced.castShadow = !isSoftwareGl;
      worldGroup.add(shrubInstanced);
    }

    // 4. Instanced Biome-Specific Photorealistic Trees (Branching Conifers, Coastal Palms, Saguaro Cacti, Sandstone Boulders) & Streetlamps
    const coniferMatrices = [];
    const palmMatrices = [];
    const cactusMatrices = [];
    const boulderMatrices = [];
    const poleMatrices = [];
    const headMatrices = [];

    for (let i = 0; i < nS; i++) {
      const s = samples[i];
      if (i % 8 === 0) {
        const side = i % 16 === 0 ? 1 : -1;
        const px = s.x + s.rx * (roadW + 2.7) * side;
        const pz = s.z + s.rz * (roadW + 2.7) * side;
        const yaw = Math.atan2(s.rx * side, s.rz * side);
        _v1.set(px, s.y - 0.1, pz);
        _q1.setFromAxisAngle(_up, yaw);
        _v2.set(1, 1, 1);
        _m1.compose(_v1, _q1, _v2);
        poleMatrices.push(_m1.clone());

        _v1.set(px - s.rx * side * 1.05, s.y + 7.65, pz - s.rz * side * 1.05);
        _q1.setFromAxisAngle(_up, Math.atan2(s.tx, s.tz));
        _m1.compose(_v1, _q1, _v2);
        headMatrices.push(_m1.clone());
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
            cactusMatrices.push(_m1.clone());
            // Paired weathered rounded sandstone boulder offset naturally beside cactus clusters
            if ((i + (side > 0 ? 1 : 0)) % 2 === 0) {
              const bOff = offset + 3.6;
              const bx = s.x + s.rx * bOff * side + s.tx * 2.4;
              const bz = s.z + s.rz * bOff * side + s.tz * 2.4;
              if (insideMainland(bx, bz)) {
                const by = resolveGroundY(bx, bz, s.y - 0.3, bOff) - 0.24;
                const bsc = 0.78 + ((i * 19) % 10) * 0.085;
                _v1.set(bx, by, bz);
                _q1.setFromAxisAngle(_up, (i * 2.3) % (Math.PI * 2));
                _v2.set(bsc * 1.15, bsc * 0.82, bsc);
                _m1.compose(_v1, _q1, _v2);
                boulderMatrices.push(_m1.clone());
              }
            }
          } else if (hasCoastalPalms && ((i + (side > 0 ? 1 : 0)) % 3 !== 0)) {
            palmMatrices.push(_m1.clone());
          } else {
            coniferMatrices.push(_m1.clone());
          }
        }
      }

      if (i % 44 === 0) {
        addGateArch(s, roadW, 9.2, i === 0 ? 0xf59e0b : 0x06b6d4, 0);
      }
    }

    // Instanced Branching Organic Conifers (Curved bark trunk + alpha-tested multi-bough needle canopy)
    if (coniferMatrices.length > 0) {
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, coniferMatrices.length);
      const canopies = new THREE.InstancedMesh(pineCanopyGeo, pineCanopyMat, coniferMatrices.length);
      for (let i = 0; i < coniferMatrices.length; i++) {
        trunks.setMatrixAt(i, coniferMatrices[i]);
        canopies.setMatrixAt(i, coniferMatrices[i]);
        const tint = 0.84 + ((i * 29) % 100) * 0.0030;
        if (isAlpineBiome) {
          // Cool alpine spruce with subtle frosty-blue conifer sheen
          _c1.setRGB(tint * 0.88, tint * 0.99, tint * 0.98);
        } else {
          _c1.setRGB(tint * 0.94, tint * 1.05, tint * 0.90);
        }
        canopies.setColorAt(i, _c1);
      }
      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
      trunks.castShadow = !isSoftwareGl;
      canopies.castShadow = !isSoftwareGl;
      canopies.receiveShadow = true;
      worldGroup.add(trunks, canopies);
    }

    // Instanced Graceful Arched Coastal Palms (Coastal Loop & Neon Bay)
    if (palmMatrices.length > 0) {
      const pTrunks = new THREE.InstancedMesh(palmTrunkGeo, trunkMat, palmMatrices.length);
      const pCrowns = new THREE.InstancedMesh(palmCrownGeo, palmCrownMat, palmMatrices.length);
      for (let i = 0; i < palmMatrices.length; i++) {
        pTrunks.setMatrixAt(i, palmMatrices[i]);
        pCrowns.setMatrixAt(i, palmMatrices[i]);
        const tint = 0.86 + ((i * 31) % 100) * 0.0028;
        _c1.setRGB(tint * 0.98, tint * 1.04, tint * 0.88);
        pCrowns.setColorAt(i, _c1);
      }
      pTrunks.instanceMatrix.needsUpdate = true;
      pCrowns.instanceMatrix.needsUpdate = true;
      if (pCrowns.instanceColor) pCrowns.instanceColor.needsUpdate = true;
      pTrunks.castShadow = !isSoftwareGl;
      pCrowns.castShadow = !isSoftwareGl;
      pCrowns.receiveShadow = true;
      worldGroup.add(pTrunks, pCrowns);
    }

    // Instanced Sculpted Fluted Saguaro Cacti & Rounded Stratified Sandstone Boulders (Red-Rock Canyon)
    if (cactusMatrices.length > 0) {
      const cacti = new THREE.InstancedMesh(saguaroGeo, saguaroMat, cactusMatrices.length);
      for (let i = 0; i < cactusMatrices.length; i++) {
        cacti.setMatrixAt(i, cactusMatrices[i]);
        const tint = 0.86 + ((i * 37) % 100) * 0.0028;
        _c1.setRGB(tint * 0.95, tint * 1.04, tint * 0.92);
        cacti.setColorAt(i, _c1);
      }
      cacti.instanceMatrix.needsUpdate = true;
      if (cacti.instanceColor) cacti.instanceColor.needsUpdate = true;
      cacti.castShadow = !isSoftwareGl;
      cacti.receiveShadow = true;
      worldGroup.add(cacti);
    }

    if (boulderMatrices.length > 0) {
      const boulders = new THREE.InstancedMesh(canyonBoulderGeo, canyonBoulderMat, boulderMatrices.length);
      for (let i = 0; i < boulderMatrices.length; i++) {
        boulders.setMatrixAt(i, boulderMatrices[i]);
        const tint = 0.84 + ((i * 43) % 100) * 0.0032;
        _c1.setRGB(tint * 1.06, tint * 0.95, tint * 0.88);
        boulders.setColorAt(i, _c1);
      }
      boulders.instanceMatrix.needsUpdate = true;
      if (boulders.instanceColor) boulders.instanceColor.needsUpdate = true;
      boulders.castShadow = !isSoftwareGl;
      boulders.receiveShadow = true;
      worldGroup.add(boulders);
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

    // 6. Track surface remains clean and continuous across all maps (ramps removed)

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
        roughness: 0.94,
        metalness: 0.02,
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
        // Layered Striated Red-Rock Sandstone Mesas & Monument Valley Buttes (Full PBR)
        const mesaBaseMat = new THREE.MeshStandardMaterial({
          color: 0xd99268,
          map: pbr.sandstoneAlbedo,
          normalMap: pbr.rockNormal,
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughnessMap: pbr.rockRoughness,
          roughness: 0.92,
          metalness: 0.03,
        });
        const mesaCapMat = new THREE.MeshStandardMaterial({
          color: 0xf4b686,
          map: pbr.sandstoneAlbedo,
          normalMap: pbr.rockNormal,
          normalScale: new THREE.Vector2(1.0, 1.0),
          roughnessMap: pbr.rockRoughness,
          roughness: 0.88,
          metalness: 0.03,
        });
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

    // 8. Sculpted Multi-Tier Glass Curtain-Wall Skyline Megatowers (5-Map PBR + Architectural Setbacks & Spires)
    const towers = track.def.skylineTowers || [];
    if (towers.length > 0) {
      facadeMat = new THREE.MeshStandardMaterial({
        color: 0xdbe6f8,
        map: pbr.facadeAlbedo,
        normalMap: pbr.facadeNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.facadeRoughness,
        metalnessMap: pbr.facadeMetalness,
        emissive: 0xffffff,
        emissiveMap: pbr.facadeEmissive,
        emissiveIntensity: 0.88,
        metalness: 0.85,
        roughness: 0.72,
        envMapIntensity: 1.55,
      });
      const podiumMat = new THREE.MeshStandardMaterial({
        color: 0x62708a,
        map: pbr.metalDeckAlbedo,
        normalMap: pbr.metalDeckNormal,
        roughnessMap: pbr.metalDeckRoughness,
        metalness: 0.55,
        roughness: 0.58,
        envMapIntensity: 1.25,
      });
      const amberCrown = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 2.4, toneMapped: false });
      const cyanCrown = new THREE.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x06b6d4, emissiveIntensity: 2.4, toneMapped: false });
      glowMaterials.push(amberCrown, cyanCrown);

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

        // Illuminated crown parapet + mechanical penthouse spire
        const topY = podiumH + mainH + upperH - 3.5;
        const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.80, 1.8, w * 0.80), t % 2 === 0 ? amberCrown : cyanCrown);
        crown.position.set(tx, topY + 0.9, tz);
        crown.userData.disposeGeo = true;

        const spireH = 6.0 + (t % 3) * 4.5;
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.65, spireH, 8), podiumMat);
        spire.position.set(tx, topY + 1.8 + spireH * 0.5, tz);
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
      return { root, wheels: [], frontPivots: [], brakeDiscMat: null, tailMat: null, headSpots: [], reflectMat: null, paintMat: null, livery: liveryHex, vehicleKey };
    }

    const geos = getSculptedGeos(vehicleKey);
    const sp = geos.specs;

    // Phase 2 — Hero Car Clearcoat Metallic Paint (MeshPhysicalMaterial + Micro-Flake Normal & Roughness Maps)
    const paintMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(liveryHex || "#e11d48"),
      metalness: vehicleKey === "traffic-sedan" ? 0.52 : 0.82,
      roughness: vehicleKey === "traffic-sedan" ? 0.38 : 0.30,
      roughnessMap: pbr.paintFlakeRoughness,
      clearcoat: 1.0,
      clearcoatRoughness: vehicleKey === "traffic-sedan" ? 0.08 : 0.03,
      envMapIntensity: isHero ? 1.55 : 1.30,
      normalMap: pbr.paintFlakeNormal,
      normalScale: new THREE.Vector2(0.11, 0.11),
    });

    // Session 12 — Sprung Chassis Group (enables live Pro-Tuning Ride Height without lifting tires off asphalt)
    const sprungGroup = new THREE.Group();
    root.add(sprungGroup);

    const bodyMesh = new THREE.Mesh(geos.chassis, paintMat);
    bodyMesh.castShadow = !isSoftwareGl;
    bodyMesh.receiveShadow = true;
    sprungGroup.add(bodyMesh);

    // Sculpted Porsche 911 Carrera 4S Wide-Body Fenders, Fastback Roof Shell, Deck Louvers & Active Lip Spoiler
    if (sp.isPorsche911) {
      for (const side of [-1, 1]) {
        // Raised teardrop front fender crown (iconic Porsche frog-eye contour)
        const ff = new THREE.Mesh(geos.frontFender, paintMat);
        ff.position.set(side * 0.78, 0.39, 1.32);
        ff.castShadow = !isSoftwareGl;
        ff.receiveShadow = true;
        // Wide-body Carrera 4S flared rear haunch
        const rh = new THREE.Mesh(geos.rearHaunch, paintMat);
        rh.position.set(side * 0.84, 0.44, -1.16);
        rh.castShadow = !isSoftwareGl;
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
      lipSpoiler.castShadow = !isSoftwareGl;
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

    // Chrome Quad Exhaust Tips
    if (vehicleKey !== "solaris-ev" && vehicleKey !== "traffic-sedan") {
      const exhaustGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.16, 10);
      exhaustGeo.rotateX(Math.PI * 0.5);
      for (const ex of [-0.52, -0.36, 0.36, 0.52]) {
        const pipe = new THREE.Mesh(exhaustGeo, sharedRimMat);
        pipe.position.set(ex, 0.25, -sp.len * 0.5 - 0.13);
        sprungGroup.add(pipe);
      }
    }

    // Dark Interior Cabin Tub (visible through transmissive windshield!)
    const interior = new THREE.Mesh(new THREE.BoxGeometry(sp.cabW * 0.82, sp.cabH * 0.75, sp.cabL * 0.72), sharedInteriorMat);
    interior.position.set(0, sp.cabY + sp.cabH * 0.34, sp.cabZ);
    sprungGroup.add(interior);

    // Phase 2 — Tinted Automotive Glass Canopy
    const canopy = new THREE.Mesh(geos.canopy, sharedGlassMat);
    canopy.position.set(0, sp.cabY, sp.cabZ);
    canopy.castShadow = !isSoftwareGl;
    sprungGroup.add(canopy);

    // Sculpted GT Rear Wing (when vehicle has aero wing)
    if (sp.wing) {
      const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 0.98, 0.06, 0.34), sharedCarbonMat);
      wingBlade.position.set(0, sp.wingY, sp.wingZ);
      wingBlade.rotation.x = 0.08;
      wingBlade.castShadow = !isSoftwareGl;
      const strutGeo = new THREE.BoxGeometry(0.06, sp.wingY - sp.rearH + 0.08, 0.24);
      const strutL = new THREE.Mesh(strutGeo, sharedCarbonMat);
      strutL.position.set(-0.56, (sp.wingY + sp.rearH) * 0.5 - 0.02, sp.wingZ);
      const strutR = strutL.clone();
      strutR.position.x = 0.56;
      const endGeo = new THREE.BoxGeometry(0.05, 0.22, 0.42);
      const endL = new THREE.Mesh(endGeo, paintMat);
      endL.position.set(-sp.w * 0.49, sp.wingY, sp.wingZ);
      const endR = endL.clone();
      endR.position.x = sp.w * 0.49;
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
    const frontPivots = [];

    for (let i = 0; i < wheelCoords.length; i++) {
      const [wx, wy, wz] = wheelCoords[i];
      const pivot = new THREE.Group();
      pivot.position.set(wx, Math.max(0.355, wy), wz);

      const spinGroup = new THREE.Group();
      const tire = new THREE.Mesh(wheelTireGeo, sharedTireMat);
      tire.castShadow = !isSoftwareGl;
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
      if (wz > 0) frontPivots.push(pivot);
    }

    // Phase 2 — Emissive Headlights, Dynamic Brake Taillights & Hero SpotLights
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xf4fbff,
      emissive: 0xdcf0ff,
      emissiveIntensity: 2.8,
      roughness: 0.15,
      toneMapped: false,
    });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0xff2233,
      emissive: 0xff1624,
      emissiveIntensity: 1.65,
      roughness: 0.2,
      toneMapped: false,
    });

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
      const ringMat = new THREE.MeshStandardMaterial({
        color: 0xf8fbff,
        emissive: 0xdbeafe,
        emissiveIntensity: 1.9,
        roughness: 0.15,
        toneMapped: false,
      });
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

    // Phase 2 — Cheap Convincing Road-Surface Reflection Sheen under Hero Car (amplified on wet asphalt)
    let reflectMat = null;
    let underglowMat = null;
    let underglowQuad = null;
    if (isHero) {
      reflectMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(liveryHex || "#e11d48"),
        map: pbr.particleSprite,
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const reflQuad = new THREE.Mesh(reflectionQuadGeo, reflectMat);
      reflQuad.position.set(0, 0.034, -0.1);
      root.add(reflQuad);

      // Session 9 — Festival Neon Underglow Kit
      underglowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color("#06b6d4"),
        map: pbr.particleSprite,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        toneMapped: false,
      });
      underglowQuad = new THREE.Mesh(reflectionQuadGeo, underglowMat);
      underglowQuad.scale.set(1.32, 1.0, 1.18);
      underglowQuad.position.set(0, 0.042, 0.0);
      underglowQuad.visible = false;
      root.add(underglowQuad);
    }

    return {
      root,
      sprungGroup,
      wheels,
      frontPivots,
      brakeDiscMat,
      tailMat,
      headSpots,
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
    const nativeDpr = window.devicePixelRatio || 1;
    if (isSoftwareGl) {
      if (quality === "low") return 0.85;
      if (quality === "high") return 1.25;
      return 1.0;
    }
    if (quality === "low") return Math.min(nativeDpr, 1.0);
    if (quality === "medium") return Math.min(nativeDpr, 1.5);
    return Math.min(nativeDpr, 2.0);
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
    if (ssaoPass) {
      ssaoPass.setSize(w, h);
    }
  }

  // Quality Preset Controller (Overall Graphics Preset: Low / Mid / High)
  function applyQualitySettings() {
    if (quality === "low") {
      renderer.shadowMap.enabled = false;
      sunLight.castShadow = false;
      if (ssaoPass) ssaoPass.enabled = false;
      if (bloomPass) bloomPass.enabled = false;
      camera.far = 720;
      if (grassInstanced) grassInstanced.count = Math.floor(grassMaxCount * 0.35);
      if (shrubInstanced) shrubInstanced.count = Math.floor(shrubMaxCount * 0.45);
    } else if (quality === "medium") {
      renderer.shadowMap.enabled = !isSoftwareGl;
      sunLight.castShadow = !isSoftwareGl;
      if (!isSoftwareGl && sunLight.shadow.mapSize.x !== 1024) {
        sunLight.shadow.mapSize.set(1024, 1024);
        if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      }
      if (ssaoPass) ssaoPass.enabled = false;
      if (bloomPass) {
        bloomPass.enabled = !isSoftwareGl;
        bloomPass.strength = tuning.bloomStrength * 0.85;
      }
      camera.far = 1050;
      if (grassInstanced) grassInstanced.count = Math.floor(grassMaxCount * 0.72);
      if (shrubInstanced) shrubInstanced.count = Math.floor(shrubMaxCount * 0.78);
    } else {
      renderer.shadowMap.enabled = !isSoftwareGl;
      sunLight.castShadow = !isSoftwareGl;
      if (!isSoftwareGl && sunLight.shadow.mapSize.x !== 2048) {
        sunLight.shadow.mapSize.set(2048, 2048);
        if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      }
      if (ssaoPass) ssaoPass.enabled = !isSoftwareGl;
      if (bloomPass) {
        bloomPass.enabled = !isSoftwareGl;
        bloomPass.strength = tuning.bloomStrength;
      }
      camera.far = 1400;
      if (grassInstanced) grassInstanced.count = grassMaxCount;
      if (shrubInstanced) shrubInstanced.count = shrubMaxCount;
    }
    camera.updateProjectionMatrix();
    applyPixelRatio();
  }

  function setQuality(nextQ) {
    const normalized = nextQ === "mid" ? "medium" : nextQ;
    if (normalized !== "low" && normalized !== "medium" && normalized !== "high") return quality;
    quality = normalized;
    applyQualitySettings();
    return quality;
  }

  function getQuality() {
    return quality;
  }

  // Load initial circuit
  let activeTrack = initialTrack;
  loadTrack(initialTrack);

  // Camera & Runtime Visual State (Player-anchored silky chase rig — zero high-speed rubber-banding)
  const camPos = [0, 4.2, -10];
  let camYaw = null;
  let camSpeedPull = 0;
  let camHeightSmooth = null;
  let orbitAngle = 0.55;
  let engineLookBackWasActive = false;
  let particleEmitAccum = 0;
  let wheelSpinAngle = 0;
  let brakeHeat = 0;
  let prevTrauma = 0;
  let elapsedSec = 0;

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

    // Collision spark burst when camera trauma spikes
    const trauma = player.cameraTrauma || 0;
    if (mode === "playing" && trauma - prevTrauma > 0.22) {
      spawnBurst(player.x, player.y + 0.55, player.z, [1.0, 0.72, 0.22], 14);
    }
    prevTrauma = trauma;

    if (mode === "playing" && particleEmitAccum >= 0.025) {
      particleEmitAccum = 0;
      const offRoad = activeTrack && Math.abs(player.lateralOffset || 0) > (activeTrack.ROAD_HALF_WIDTH - 0.35);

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
            [1.0, 0.68 + Math.random() * 0.22, 0.16],
            2
          );
        }
      }

      // Drift tire smoke & persistent rubber skid decals
      if (player.speedKmh > 35 && player.driftAngleDeg > 11 && !player.airborne) {
        for (const side of [-0.95, 0.95]) {
          spawnParticle(
            player.x - fx * 1.45 + rx * side,
            player.y + 0.30,
            player.z - fz * 1.45 + rz * side,
            (Math.random() - 0.5) * 1.6,
            1.15 + Math.random() * 0.9,
            (Math.random() - 0.5) * 1.6,
            0.58,
            0.95, 0.95, 0.95,
            [0.84, 0.87, 0.92],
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
            [0.64, 0.56, 0.44],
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
            [0.88, 0.96, 1.0],
            1
          );
        }
      }

      // Twin cyan nitro exhaust jets
      if (player.nitroActive) {
        for (const side of [-0.42, 0.42]) {
          spawnParticle(
            player.x - fx * 2.38 + rx * side,
            player.y + 0.34,
            player.z - fz * 2.38 + rz * side,
            -fx * 10 + (Math.random() - 0.5) * 0.6,
            0.12,
            -fz * 10 + (Math.random() - 0.5) * 0.6,
            0.15,
            0.34, 0.48, 0.34,
            [0.24, 0.92, 1.0],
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
          [0.72, 0.84, 0.98],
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

    // Sync live tuning knobs
    renderer.toneMappingExposure = tuning.toneMappingExposure;
    sunLight.shadow.radius = tuning.shadowSoftness;
    if (bloomPass) bloomPass.strength = tuning.bloomStrength;

    // Update sky, PMREM reflections, FogExp2 & unified time-of-day lighting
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
      fog.color.setRGB(preset.fogColor[0], preset.fogColor[1], preset.fogColor[2]);
      fog.density = 0.00145;
    }

    sunLight.color.setRGB(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
    sunLight.intensity = (todPreset === "night" ? 1.05 : todPreset === "noon" ? 3.2 : 2.65) * (1 - isRain * 0.48);
    hemiLight.color.setRGB(preset.ambientHigh[0], preset.ambientHigh[1], preset.ambientHigh[2]);
    hemiLight.groundColor.setRGB(preset.ambientLow[0], preset.ambientLow[1], preset.ambientLow[2]);
    hemiLight.intensity = todPreset === "night" ? 0.85 : 1.15;

    // Phase 3 — Dynamic Dry vs Wet Puddle Asphalt Roughness & Sky Reflections
    if (roadMat) {
      const wantWet = isRain > 0.5;
      const targetRoughMap = wantWet ? pbr.asphaltWetRoughness : pbr.asphaltDryRoughness;
      if (roadMat.roughnessMap !== targetRoughMap) {
        roadMat.roughnessMap = targetRoughMap;
        roadMat.needsUpdate = true;
      }
      roadMat.roughness = wantWet ? tuning.wetRoadRoughness : 0.90;
      roadMat.metalness = wantWet ? 0.24 : 0.04;
      roadMat.envMapIntensity = wantWet ? 2.25 : 0.72;
    }
    if (facadeMat) {
      facadeMat.emissiveIntensity = preset.nightGlow * 0.88;
    }
    if (oceanMat && pbr.waterNormal) {
      pbr.waterNormal.offset.set(elapsedSec * 0.012, elapsedSec * 0.008);
    }

    // Camera Positioning — Player-anchored Forza chase rig (zero high-speed jitter or frame-delta rubber-banding)
    const nfx = Math.sin(player.yaw);
    const nfz = Math.cos(player.yaw);
    const speedKmh = player.speedKmh || 0;
    const speedNorm = Math.max(0, Math.min(1, (speedKmh - 160) / 200));

    let lookTargetX, lookTargetY, lookTargetZ;
    if (mode === "photo" && photoCam) {
      const dist = photoCam.dist || 8.4;
      const elev = photoCam.pitch || 0.28;
      const horiz = Math.cos(elev) * dist;
      camPos[0] = player.x + Math.sin(photoCam.yaw) * horiz;
      camPos[1] = player.y + 1.15 + Math.sin(elev) * dist;
      camPos[2] = player.z + Math.cos(photoCam.yaw) * horiz;
      lookTargetX = player.x;
      lookTargetY = player.y + 0.95;
      lookTargetZ = player.z;
    } else if (mode === "title") {
      orbitAngle += dt * 0.22;
      const r = 9.4;
      camPos[0] = player.x + Math.sin(orbitAngle) * r;
      camPos[1] = player.y + 2.85;
      camPos[2] = player.z + Math.cos(orbitAngle) * r;
      lookTargetX = player.x + nfx * 1.4;
      lookTargetY = player.y + 0.95;
      lookTargetZ = player.z + nfz * 1.4;
    } else if (lookBack) {
      // Session 12 — Rear-View Look-Back Mirror Camera (hold Backquote)
      camPos[0] = player.x + nfx * 7.8;
      camPos[1] = player.y + 2.45;
      camPos[2] = player.z + nfz * 7.8;
      lookTargetX = player.x - nfx * 14.0;
      lookTargetY = player.y + 1.0;
      lookTargetZ = player.z - nfz * 14.0;
      engineLookBackWasActive = true;
    } else {
      // Session 10 — 4 Forza Horizon Camera Angles: 0 Chase Far, 1 Chase Close, 2 Hood Cam, 3 Bumper Cam
      const baseDist = camMode === 0 ? 8.6 : camMode === 1 ? 6.1 : camMode === 2 ? -0.25 : -2.05;
      const height = camMode === 0 ? 3.15 : camMode === 1 ? 2.25 : camMode === 2 ? 1.44 : 0.86;
      const lookAhead = camMode >= 2 ? 22.0 : 12.0;
      const lookY = camMode === 3 ? 0.75 : camMode === 2 ? 1.05 : 1.25;

      // Smooth angular chase follow + subtle speed pullback (anchored directly to player XYZ so 0 longitudinal jitter!)
      if (camYaw === null || engineLookBackWasActive || camMode >= 2) {
        camYaw = player.yaw;
      } else {
        let dYaw = player.yaw - camYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        const yawRate = camMode === 0 ? 8.0 : 10.5;
        camYaw += dYaw * (1 - Math.exp(-yawRate * dt));
      }

      const targetPull = camMode < 2 ? (Math.min(1, speedKmh / 320) * 0.95 + (player.nitroActive ? 0.35 : 0)) : 0;
      camSpeedPull += (targetPull - camSpeedPull) * (1 - Math.exp(-5.0 * dt));
      const dist = baseDist + camSpeedPull;

      const targetHeightY = player.y + height;
      if (camHeightSmooth === null || engineLookBackWasActive || camMode >= 2) {
        camHeightSmooth = targetHeightY;
      } else {
        camHeightSmooth += (targetHeightY - camHeightSmooth) * (1 - Math.exp(-14.0 * dt));
      }
      engineLookBackWasActive = false;

      // Gentle low-frequency collision impact thump ONLY (zero high-speed vibration)
      const trauma = Math.max(0, (player.cameraTrauma || 0) - 0.08);
      const impactAmt = trauma * trauma * 0.24;
      const sx = impactAmt > 0.002 ? Math.sin(elapsedSec * 19.0) * impactAmt : 0;
      const sy = impactAmt > 0.002 ? Math.cos(elapsedSec * 15.0) * impactAmt * 0.6 : 0;

      const cfx = Math.sin(camYaw);
      const cfz = Math.cos(camYaw);
      camPos[0] = player.x - cfx * dist + sx;
      camPos[1] = camHeightSmooth + sy;
      camPos[2] = player.z - cfz * dist;
      lookTargetX = player.x + cfx * lookAhead;
      lookTargetY = player.y + lookY;
      lookTargetZ = player.z + cfz * lookAhead;
    }

    camera.position.set(camPos[0], camPos[1], camPos[2]);
    camera.lookAt(lookTargetX, lookTargetY, lookTargetZ);

    // Smoothly damped Speed FOV (60 -> 70 + gentle nitro punch; zero frame-to-frame snapping)
    const targetFov = mode === "photo" && photoCam
      ? (photoCam.fov || 50)
      : mode === "title"
        ? 52
        : (60 + Math.min(10, (speedKmh / 320) * 10) + (player.nitroActive ? 2.5 : 0));
    const fovDiff = targetFov - camera.fov;
    if (Math.abs(fovDiff) > 0.02) {
      camera.fov += fovDiff * (1 - Math.exp(-6.5 * dt));
      camera.updateProjectionMatrix();
    }

    skyDome.position.copy(camera.position);
    updateSunShadowFrustum(player.x, player.y, player.z, preset.sunDir);

    if (mode !== "photo") {
      stepParticles(state, dt);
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

    const showHero = mode === "title" || mode === "photo" || lookBack || camMode !== 3;
    heroCar.root.visible = showHero;
    heroCar.root.position.set(player.x, player.y, player.z);
    heroCar.root.rotation.set(player.pitch || 0, player.yaw || 0, player.roll || 0);
    if (heroCar.sprungGroup) {
      heroCar.sprungGroup.position.y = player.rideHeightOffset || 0;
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
          heroCar.paintMat.metalness = 0.82;
          heroCar.paintMat.roughness = 0.30;
          heroCar.paintMat.clearcoat = 1.0;
          heroCar.paintMat.clearcoatRoughness = 0.03;
          heroCar.paintMat.envMapIntensity = 1.55;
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

    // Wheel rotation & front wheel steering visual polish
    wheelSpinAngle += (speedKmh / 3.6) * dt * 2.6;
    const steerVis = Math.max(-0.42, Math.min(0.42, (player.steerAngle || 0) * 0.72));
    for (let i = 0; i < heroCar.wheels.length; i++) {
      heroCar.wheels[i].rotation.x = wheelSpinAngle;
    }
    for (let i = 0; i < heroCar.frontPivots.length; i++) {
      heroCar.frontPivots[i].rotation.y = steerVis;
    }

    // Dynamic Brake Disc Glow + Taillight Intensification
    const isBraking = Boolean(braking) || (player.driftAngleDeg > 14 && speedKmh > 55);
    if (isBraking && speedKmh > 25) {
      brakeHeat = Math.min(1.0, brakeHeat + dt * 2.4);
    } else {
      brakeHeat = Math.max(0.0, brakeHeat - dt * 1.15);
    }
    if (heroCar.brakeDiscMat) {
      heroCar.brakeDiscMat.emissiveIntensity = brakeHeat * 3.4;
    }
    if (heroCar.tailMat) {
      heroCar.tailMat.emissiveIntensity = isBraking ? 4.8 : 1.7;
    }
    const hornPulse = (player.hornFlash || 0) > 0 ? 1.85 : 1.0;
    const spotIntensity = (todPreset === "night" ? 30 : todPreset === "dusk" || todPreset === "dawn" ? 18 : 6) * (1 + isRain * 0.45) * hornPulse;
    for (let i = 0; i < heroCar.headSpots.length; i++) {
      heroCar.headSpots[i].intensity = quality === "low" && !isSoftwareGl ? spotIntensity * 0.7 : spotIntensity;
    }
    if (heroCar.reflectMat) {
      heroCar.reflectMat.opacity = isRain > 0.5 ? 0.46 : (quality === "low" ? 0.08 : 0.17);
    }
    if (heroCar.underglowQuad && heroCar.underglowMat) {
      if (underglowColor) {
        heroCar.underglowQuad.visible = true;
        heroCar.underglowMat.color.set(underglowColor);
        heroCar.underglowMat.opacity = (todPreset === "night" ? 0.82 : 0.56) + Math.sin(elapsedSec * 4.0) * 0.08;
      } else {
        heroCar.underglowQuad.visible = false;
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

    // Collectible 3D XP Bonus Boards
    const totalBoards = bonusBoards ? bonusBoards.length : 0;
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
    if (duel && duel.active) {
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
    } else if (eliminator && eliminator.active && eliminator.round === 3) {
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
    if (arcade && arcade.active) {
      arcadeBlimpGroup.visible = true;
      arcadeBlimpGroup.position.set(arcade.blimpX, arcade.blimpY + Math.sin(elapsedSec * 1.6) * 1.4, arcade.blimpZ);
      arcadeBlimpGroup.rotation.y = elapsedSec * 0.25;
      blimpConeMat.opacity = 0.14 + Math.sin(elapsedSec * 4.0) * 0.05;
    } else {
      arcadeBlimpGroup.visible = false;
    }

    // AI Rivals, Traffic & LAN Remotes
    for (const entry of rivalPool.values()) entry.root.visible = false;
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      const car = ensureVehicleEntry(rivalPool, `r_${i}`, r.vehicle || "valkyrie-gt", r.livery || "#06b6d4", false);
      car.root.position.set(r.x, r.y, r.z);
      car.root.rotation.set(r.pitch || 0, r.yaw || 0, r.roll || 0);
      for (let w = 0; w < car.wheels.length; w++) car.wheels[w].rotation.x = wheelSpinAngle * 0.9;
    }

    for (const entry of trafficPool.values()) entry.root.visible = false;
    if (traffic) {
      for (let i = 0; i < traffic.length; i++) {
        const t = traffic[i];
        const car = ensureVehicleEntry(trafficPool, `t_${i}`, "traffic-sedan", t.livery || "#94a3b8", false);
        car.root.position.set(t.x, t.y, t.z);
        car.root.rotation.set(t.pitch || 0, t.yaw || 0, t.roll || 0);
        for (let w = 0; w < car.wheels.length; w++) car.wheels[w].rotation.x = wheelSpinAngle * 0.4;
      }
    }

    for (const entry of remotePool.values()) entry.root.visible = false;
    for (let i = 0; i < remotes.length; i++) {
      const rm = remotes[i];
      const car = ensureVehicleEntry(remotePool, rm.id || `rm_${i}`, rm.vehicle || "apex-v10", rm.livery || "#38bdf8", false);
      car.root.position.set(rm.x, rm.y, rm.z);
      car.root.rotation.set(rm.pitch || 0, rm.yaw || 0, rm.roll || 0);
    }

    // Phase 6 — Render Frame (Composer on GPU Medium/High; Fast Direct Render on Low / Software WebGL)
    const useComposer = composer && !isSoftwareGl && (quality !== "low" || filterMode !== 0);
    if (useComposer) {
      canvas.style.filter = "";
      forzaPostPass.uniforms.uRadialBlur.value = mode === "playing" ? speedNorm * (player.nitroActive ? 1.15 : 0.78) : 0.0;
      forzaPostPass.uniforms.uTime.value = elapsedSec;
      forzaPostPass.uniforms.uFilterMode.value = filterMode;
      composer.render();
    } else {
      // Lightweight CSS Photo Mode grade fallback on Low / Software WebGL
      const cssFilters = [
        "",
        "contrast(1.1) saturate(1.12)",
        "hue-rotate(-14deg) saturate(1.45) contrast(1.12)",
        "sepia(0.28) saturate(1.32) contrast(1.06)",
        "grayscale(1) contrast(1.22)",
      ];
      canvas.style.filter = cssFilters[filterMode] || "";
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
    camYaw = player.yaw;
    camSpeedPull = 0;
    camHeightSmooth = player.y + height;
    camPos[0] = player.x - nfx * dist;
    camPos[1] = player.y + height;
    camPos[2] = player.z - nfz * dist;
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
        [1.0, 0.52, 0.14],
        1
      );
    }
  }

  return {
    isSoftwareGl,
    tuning,
    getQuality,
    setQuality,
    loadTrack: (t) => { activeTrack = t; clearSkids(); loadTrack(t); },
    clearSkids,
    spawnBurst,
    spawnExhaustFlame,
    capturePhoto,
    snapCamera,
    afterDraw,
    resize,
    render,
  };
}

window.ApexEngine = { createEngine };
