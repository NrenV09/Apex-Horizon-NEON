// Apex Horizon — 3D Main Menu Industrial Waterfront Night Garage Showroom
// Dedicated showroom environment rendered exclusively in MENU ('title') state:
// 1. Polished satin-wet dark charcoal concrete floor with painted rectangular parking bay lines,
//    recessed linear steel floor drainage grate trench, subtle overhead & skyline floor reflections,
//    and deep grounded vehicle contact shadow (flush at y = 0).
// 2. Floor-to-ceiling dark-framed industrial glass curtain windows wrapping the left & rear-left walls
//    with diagonal structural steel cross-bracing I-beams overlooking a rainy midnight waterfront city skyline
//    (multi-tier glass skyscrapers, cool-blue & warm-gold window grids, pink/cyan neon trim accents, harbor water).
// 3. Exposed matte-dark steel I-beam roof trusses, cylindrical galvanized HVAC ducts, recessed roof skylights,
//    and dual-temperature linear suspended LED tube fixtures (cool daylight-white over bay/window side +
//    warm amber-gold shop tubes along the right concrete workshop wall), mirrored in PMREM environment map.
// 4. Authentic workshop bay props: 3 two-post hydraulic car lifts (grey posts + yellow arms),
//    rolling dark-grey mechanic tool cabinets, wall pegboards with metallic wrench racks, stacked racing tires
//    & rolling tire racks, red fire extinguishers, hanging hose reels, and right-wall diagnostic desk.

export const GARAGE_CAMERA_DEFAULTS = {
  baseHeight: 1.35,
  minHeight: 0.92,
  maxHeight: 2.15,
  radius: 5.55,
  lookY: 0.68,
  fov: 40,
  initialAzimuth: 0.60, // Front three-quarter hero angle: car nose front-left, skyline windows left, workshop/lifts right
  autoOrbitSpeed: 0.085, // Slow, cinematic smooth orbit
  idleResumeSec: 3.0,    // Resume auto-orbit after 3 seconds of idle time
  inertiaDamping: 4.6,   // Exponential angular velocity damping after release
  turntableSpeed: 0.11,  // Tracked continuously for camera/turntable state parity
};

export function createTurntableCameraState() {
  return {
    azimuth: GARAGE_CAMERA_DEFAULTS.initialAzimuth,
    height: GARAGE_CAMERA_DEFAULTS.baseHeight,
    targetHeight: GARAGE_CAMERA_DEFAULTS.baseHeight,
    radius: GARAGE_CAMERA_DEFAULTS.radius,
    velAzimuth: 0,
    isDragging: false,
    idleSec: GARAGE_CAMERA_DEFAULTS.idleResumeSec,
    autoBlend: 1.0,
    turntableAngle: 0.0,
    lastPointerX: 0,
    lastPointerY: 0,
    pointerId: null,
  };
}

export function pointerDownTurntable(state, x, y, pointerId) {
  state.isDragging = true;
  state.pointerId = pointerId != null ? pointerId : null;
  state.lastPointerX = x;
  state.lastPointerY = y;
  state.velAzimuth = 0;
  state.idleSec = 0;
  state.autoBlend = 0;
}

export function pointerMoveTurntable(state, x, y, viewportWidth) {
  if (!state.isDragging) return false;
  const dx = x - state.lastPointerX;
  const dy = y - state.lastPointerY;
  state.lastPointerX = x;
  state.lastPointerY = y;
  const scale = Math.max(360, viewportWidth || 1000);
  const deltaRad = -(dx / scale) * Math.PI * 2.15;
  state.azimuth += deltaRad;
  state.velAzimuth = state.velAzimuth * 0.45 + (deltaRad * 42.0) * 0.55;
  state.targetHeight = Math.max(
    GARAGE_CAMERA_DEFAULTS.minHeight,
    Math.min(GARAGE_CAMERA_DEFAULTS.maxHeight, state.targetHeight + dy * 0.0022)
  );
  state.idleSec = 0;
  state.autoBlend = 0;
  return true;
}

export function pointerUpTurntable(state) {
  if (!state.isDragging) return;
  state.isDragging = false;
  state.pointerId = null;
  state.velAzimuth = Math.max(-4.5, Math.min(4.5, state.velAzimuth));
  state.idleSec = 0;
}

export function stepTurntableCamera(state, dt) {
  const safeDt = Math.max(0, Math.min(0.1, dt || 0));
  state.turntableAngle += safeDt * GARAGE_CAMERA_DEFAULTS.turntableSpeed;

  if (!state.isDragging) {
    if (Math.abs(state.velAzimuth) > 0.0004) {
      state.azimuth += state.velAzimuth * safeDt;
      state.velAzimuth *= Math.exp(-GARAGE_CAMERA_DEFAULTS.inertiaDamping * safeDt);
    } else {
      state.velAzimuth = 0;
    }

    state.idleSec += safeDt;
    if (state.idleSec >= GARAGE_CAMERA_DEFAULTS.idleResumeSec) {
      state.autoBlend += (1.0 - state.autoBlend) * (1 - Math.exp(-2.2 * safeDt));
      state.azimuth += GARAGE_CAMERA_DEFAULTS.autoOrbitSpeed * state.autoBlend * safeDt;
      state.targetHeight += (GARAGE_CAMERA_DEFAULTS.baseHeight - state.targetHeight) * (1 - Math.exp(-2.4 * safeDt));
    } else {
      state.autoBlend = 0;
    }
  }

  state.height += (state.targetHeight - state.height) * (1 - Math.exp(-8.5 * safeDt));

  return {
    camX: Math.sin(state.azimuth) * state.radius,
    camY: state.height,
    camZ: Math.cos(state.azimuth) * state.radius,
    lookX: 0,
    lookY: GARAGE_CAMERA_DEFAULTS.lookY,
    lookZ: -0.08,
    turntableAngle: state.turntableAngle,
  };
}

// =========================================================================
// PROCEDURAL SHOWROOM TEXTURES (100% OFFLINE CANVAS PBR)
// =========================================================================

function makeFloorReflectionStreakTexture(THREE, rgbaCore, rgbaMid) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext("2d");
  const gx = ctx.createLinearGradient(0, 0, 128, 0);
  gx.addColorStop(0.0, "rgba(0,0,0,0)");
  gx.addColorStop(0.26, rgbaMid);
  gx.addColorStop(0.50, rgbaCore);
  gx.addColorStop(0.74, rgbaMid);
  gx.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = gx;
  ctx.fillRect(0, 0, 128, 512);

  ctx.globalCompositeOperation = "destination-in";
  const gy = ctx.createLinearGradient(0, 0, 0, 512);
  gy.addColorStop(0.0, "rgba(255,255,255,0)");
  gy.addColorStop(0.16, "rgba(255,255,255,1)");
  gy.addColorStop(0.84, "rgba(255,255,255,1)");
  gy.addColorStop(1.0, "rgba(255,255,255,0)");
  ctx.fillStyle = gy;
  ctx.fillRect(0, 0, 128, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeConcreteWallTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#363c46";
  ctx.fillRect(0, 0, 512, 512);

  // Subtle poured concrete mottling & architectural panel joints
  for (let i = 0; i < 640; i++) {
    const x = (i * 173) % 512;
    const y = (i * 97) % 512;
    const r = 10 + (i % 34);
    const v = 46 + (i % 24);
    ctx.fillStyle = `rgba(${v},${v + 4},${v + 10},0.12)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Horizontal & vertical form seams
  ctx.strokeStyle = "rgba(18, 22, 28, 0.55)";
  ctx.lineWidth = 2;
  for (let y = 128; y < 512; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  for (let x = 256; x < 512; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  // Concrete form-tie dots
  ctx.fillStyle = "rgba(20, 24, 30, 0.65)";
  for (let y = 64; y < 512; y += 128) {
    for (let x = 64; x < 512; x += 128) {
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1.5);
  tex.needsUpdate = true;
  return tex;
}

function makeDrainGrateTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#090b0f";
  ctx.fillRect(0, 0, 128, 256);

  // Outer galvanized steel rails
  ctx.fillStyle = "#525b68";
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(114, 0, 14, 256);
  // Center spine
  ctx.fillStyle = "#3f4754";
  ctx.fillRect(60, 0, 8, 256);
  // Transverse slotted bars
  for (let y = 0; y < 256; y += 14) {
    ctx.fillStyle = "#485260";
    ctx.fillRect(14, y, 100, 6);
    ctx.fillStyle = "#6c7788";
    ctx.fillRect(14, y, 100, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 24);
  tex.needsUpdate = true;
  return tex;
}

function makePegboardTexture(THREE, variant) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d");

  // Dark steel pegboard background
  ctx.fillStyle = "#1f252e";
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = "#38414e";
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 250);

  // Pegboard hole grid
  ctx.fillStyle = "#0d1015";
  for (let y = 18; y < 242; y += 16) {
    for (let x = 18; x < 498; x += 16) {
      ctx.fillRect(x, y, 3, 3);
    }
  }

  // Row of graduated chrome wrenches
  const wrenchCount = 8;
  for (let i = 0; i < wrenchCount; i++) {
    const x = 44 + i * 28;
    const len = 115 - i * 8;
    const y0 = 36;
    ctx.fillStyle = "#adb8c7";
    ctx.fillRect(x - 4, y0 + 10, 8, len);
    // Open jaw head top
    ctx.beginPath();
    ctx.arc(x, y0 + 8, 10, 0.25 * Math.PI, 1.75 * Math.PI);
    ctx.fill();
    // Box end bottom
    ctx.beginPath();
    ctx.arc(x, y0 + 10 + len, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1f252e";
    ctx.beginPath();
    ctx.arc(x, y0 + 10 + len, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Right side: screwdrivers with red/orange handles + pliers + torque wrench
  const handleColor = variant === 1 ? "#d9322c" : "#d97724";
  for (let i = 0; i < 6; i++) {
    const x = 296 + i * 26;
    ctx.fillStyle = handleColor;
    ctx.fillRect(x - 5, 36, 10, 38);
    ctx.fillStyle = "#c5cfd9";
    ctx.fillRect(x - 2, 74, 4, 62 - i * 4);
  }

  // Horizontal socket rail & impact gun silhouette along bottom
  ctx.fillStyle = "#8a97a8";
  ctx.fillRect(42, 198, 220, 8);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 === 0 ? "#c8d2de" : "#9aa6b8";
    ctx.fillRect(50 + i * 21, 180, 12, 20);
  }
  // Red torque wrench / mallet
  ctx.fillStyle = "#c82828";
  ctx.fillRect(302, 184, 58, 16);
  ctx.fillStyle = "#b8c3d0";
  ctx.fillRect(360, 188, 105, 8);
  ctx.fillRect(455, 178, 18, 28);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeWaterfrontSkyBackdropTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext("2d");

  // Cool midnight cobalt gradient sky
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, "#040c1d");
  g.addColorStop(0.32, "#081830");
  g.addColorStop(0.58, "#0e2850");
  g.addColorStop(0.76, "#15386e");
  g.addColorStop(0.84, "#0a1e3e");
  g.addColorStop(1.0, "#050f22");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 512);

  // Soft rainy low clouds catching cool steel-blue & ice-cyan city bounce
  for (let i = 0; i < 24; i++) {
    const cx = (i * 137) % 1024;
    const cy = 95 + ((i * 53) % 170);
    const rx = 120 + (i % 5) * 35;
    const cg = ctx.createRadialGradient(cx, cy, 8, cx, cy, rx);
    cg.addColorStop(0, i % 4 === 0 ? "rgba(56, 189, 248, 0.16)" : "rgba(42, 92, 165, 0.20)");
    cg.addColorStop(1, "rgba(8, 24, 48, 0)");
    ctx.fillStyle = cg;
    ctx.fillRect(cx - rx, cy - rx * 0.4, rx * 2, rx * 0.8);
  }

  // Horizon city atmospheric glow (cool steel-blue + crisp ice-cyan haze)
  const glows = [
    [220, 382, 240, "rgba(56, 189, 248, 0.26)"],
    [512, 376, 280, "rgba(0, 229, 255, 0.20)"],
    [780, 384, 240, "rgba(74, 144, 226, 0.24)"],
    [360, 392, 200, "rgba(125, 211, 252, 0.16)"],
  ];
  for (const [gx, gy, gr, col] of glows) {
    const rg = ctx.createRadialGradient(gx, gy, 10, gx, gy, gr);
    rg.addColorStop(0, col);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, 1024, 512);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeSkyscraperFacadeTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#061124";
  ctx.fillRect(0, 0, 256, 512);

  // Subtle architectural glass floor bands
  for (let y = 0; y < 512; y += 14) {
    ctx.fillStyle = "#0b1d3a";
    ctx.fillRect(0, y, 256, 9);
  }

  // Crisp realistic lit office windows (cool ice-blue, crisp white, steel-cyan)
  const palette = ["#e0f7ff", "#7dd3fc", "#38bdf8", "#bae6fd", "#ffffff", "#60a5fa"];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let row = 0; row < 36; row++) {
    const floorLitProb = 0.22 + rand() * 0.55;
    const floorTint = palette[Math.floor(rand() * palette.length)];
    for (let col = 0; col < 16; col++) {
      if (rand() < floorLitProb) {
        const wCol = rand() < 0.72 ? floorTint : palette[Math.floor(rand() * palette.length)];
        const alpha = 0.45 + rand() * 0.55;
        ctx.fillStyle = wCol;
        ctx.globalAlpha = alpha;
        ctx.fillRect(4 + col * 15.8, 3 + row * 14, 11, 7.5);
      }
    }
  }
  ctx.globalAlpha = 1.0;

  // Vertical glass curtain-wall mullions
  ctx.fillStyle = "rgba(5, 13, 28, 0.78)";
  for (let x = 0; x < 256; x += 32) {
    ctx.fillRect(x, 0, 2, 512);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 2);
  tex.needsUpdate = true;
  return tex;
}

function makeHarborWaterReflectionTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#061226";
  ctx.fillRect(0, 0, 512, 256);

  // Horizontal shimmering waterfront ripples reflecting cool blue & cyan skyscraper lights
  const colors = [
    "rgba(56, 189, 248, 0.34)",
    "rgba(125, 211, 252, 0.28)",
    "rgba(0, 229, 255, 0.26)",
    "rgba(74, 144, 226, 0.28)",
    "rgba(224, 247, 255, 0.24)",
  ];
  for (let i = 0; i < 65; i++) {
    const x = (i * 39) % 490;
    const w = 14 + (i % 5) * 8;
    const col = colors[i % colors.length];
    for (let y = 10; y < 245; y += 6) {
      const wobble = Math.sin(y * 0.14 + i) * 7;
      ctx.fillStyle = col;
      ctx.fillRect(x + wobble, y, w * (0.5 + ((i + y) % 7) * 0.09), 2.5);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.needsUpdate = true;
  return tex;
}

function makeRainGlassNormalLikeTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(18, 34, 58, 0.16)";
  ctx.fillRect(0, 0, 256, 512);

  // Faint diagonal raindrop streaks on the exterior glass curtain wall
  ctx.strokeStyle = "rgba(180, 215, 255, 0.18)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 95; i++) {
    const x = (i * 59) % 250;
    const y = (i * 113) % 480;
    const len = 18 + (i % 4) * 14;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 2, y + len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 2);
  tex.needsUpdate = true;
  return tex;
}

function makeGarageRollupDoorTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#1d222b";
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = "#262d38";
    ctx.fillRect(0, y + 2, 256, 11);
    ctx.fillStyle = "#101319";
    ctx.fillRect(0, y, 256, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// PMREM ENVIRONMENT MAP MATCHING THE WATERFRONT INDUSTRIAL GARAGE
// =========================================================================

function buildGarageStudioEnv(THREE, pmremGenerator) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x081830);

  // Cool midnight cobalt industrial studio enclosure so metallic paint gets a crisp blue sheen
  const roomGeo = new THREE.BoxGeometry(32, 14, 32);
  const roomMat = new THREE.MeshBasicMaterial({ color: 0x0c1e3a, side: THREE.BackSide });
  const roomMesh = new THREE.Mesh(roomGeo, roomMat);
  roomMesh.position.y = 5.0;
  envScene.add(roomMesh);

  // Crisp ice-white / ice-cyan overhead linear LED tube strips (calibrated so HIGH/ULTRA envMapIntensity never clips floor or paint)
  const coolTubeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 2.7, 3.2),
    side: THREE.DoubleSide,
  });
  const coolTubeSpecs = [
    [-4.5, 6.4, -3.5, 0.42, 7.2],
    [-4.5, 6.4,  4.5, 0.42, 7.2],
    [ 0.2, 6.4, -4.0, 0.46, 8.0],
    [ 0.2, 6.4,  4.2, 0.46, 8.0],
    [-1.8, 6.5,  0.0, 0.36, 9.5],
  ];
  for (const [x, y, z, w, l] of coolTubeSpecs) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), coolTubeMat);
    m.position.set(x, y, z);
    m.rotation.x = Math.PI * 0.5;
    envScene.add(m);
  }

  // Cool electric-cyan shop linear tubes along the right workshop wall (+X)
  const warmTubeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.2, 2.5, 3.2),
    side: THREE.DoubleSide,
  });
  const warmTubeSpecs = [
    [ 5.6, 5.8, -4.0, 0.42, 6.8],
    [ 5.6, 5.8,  4.2, 0.42, 6.8],
    [10.2, 4.4, -3.2, 0.45, 7.5],
    [10.2, 4.4,  4.0, 0.45, 7.5],
  ];
  for (const [x, y, z, w, l] of warmTubeSpecs) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), warmTubeMat);
    m.position.set(x, y, z);
    m.rotation.x = Math.PI * 0.5;
    envScene.add(m);
  }

  // Cool cobalt-blue skyline window glow on left (-X) and rear-left (-Z)
  const windowGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.35, 0.72, 1.35),
    side: THREE.DoubleSide,
  });
  const winLeft = new THREE.Mesh(new THREE.PlaneGeometry(24, 6.5), windowGlowMat);
  winLeft.position.set(-14.5, 3.3, -1.0);
  winLeft.rotation.y = Math.PI * 0.5;
  envScene.add(winLeft);

  const winRear = new THREE.Mesh(new THREE.PlaneGeometry(18, 6.5), windowGlowMat);
  winRear.position.set(-4.0, 3.3, -14.5);
  envScene.add(winRear);

  // Cool ice-blue & electric-cyan architectural reflections in side body panels
  const bokehMats = [
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.38, 1.15, 1.75), side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.20, 1.35, 1.85), side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 1.30, 1.65), side: THREE.DoubleSide }),
  ];
  for (let i = 0; i < 6; i++) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 3.2), bokehMats[i % bokehMats.length]);
    b.position.set(-13.8, 2.2 + (i % 2) * 1.1, -9.0 + i * 3.4);
    b.rotation.y = Math.PI * 0.5;
    envScene.add(b);
  }

  // Cool steel-blue concrete workshop wall bounce on +X
  const shopWallBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 6.2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.32, 0.56, 0.92), side: THREE.DoubleSide })
  );
  shopWallBounce.position.set(14.5, 3.0, 0);
  shopWallBounce.rotation.y = -Math.PI * 0.5;
  envScene.add(shopWallBounce);

  // Subtle soft cool fill behind front-right camera so the front bumper/hood never crushes to pure black
  const frontSoftFill = new THREE.Mesh(
    new THREE.PlaneGeometry(12, 3.2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.78, 1.05), side: THREE.DoubleSide })
  );
  frontSoftFill.position.set(6.0, 2.8, 13.8);
  frontSoftFill.lookAt(0, 0.8, 0);
  envScene.add(frontSoftFill);

  const rt = pmremGenerator.fromScene(envScene, 0.022);
  roomGeo.dispose();
  roomMat.dispose();
  return rt;
}

// =========================================================================
// MAIN GARAGE SHOWROOM BUILDER
// =========================================================================

export function createGarageShowroom(THREE, pbr, renderer, pmremGenerator, isSoftwareGl, isTouchHighDpr = false) {
  const root = new THREE.Group();
  root.name = "ApexGarageShowroom";
  root.visible = false;

  const envRT = buildGarageStudioEnv(THREE, pmremGenerator);
  const envTexture = envRT.texture;
  const turntableY = 0.0; // Flush on the polished industrial garage bay floor!

  // Shared industrial materials
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x1a202a,
    roughness: 0.48,
    metalness: 0.82,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    envMapIntensity: 1.25,
  });
  const matteBeamMat = new THREE.MeshStandardMaterial({
    color: 0x141922,
    roughness: 0.62,
    metalness: 0.72,
    envMapIntensity: 1.0,
  });
  const ductSteelMat = new THREE.MeshStandardMaterial({
    color: 0x525c6a,
    roughness: 0.36,
    metalness: 0.84,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.30, 0.30),
    envMapIntensity: 1.35,
  });
  const concreteWallTex = makeConcreteWallTexture(THREE);
  const concreteWallMat = new THREE.MeshStandardMaterial({
    color: 0x7c8ea8,
    map: concreteWallTex,
    normalMap: pbr.shoulderNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    emissive: 0x081830,
    emissiveIntensity: 0.45,
    roughness: 0.78,
    metalness: 0.12,
    envMapIntensity: 0.95,
  });
  const concretePillarMat = new THREE.MeshStandardMaterial({
    color: 0x454d58,
    map: concreteWallTex,
    normalMap: pbr.shoulderNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: 0.84,
    metalness: 0.10,
    envMapIntensity: 0.65,
  });
  const cabinetSlateMat = new THREE.MeshStandardMaterial({
    color: 0x2a313c,
    roughness: 0.42,
    metalness: 0.62,
    envMapIntensity: 1.15,
  });
  const chromeHandleMat = new THREE.MeshStandardMaterial({
    color: 0xbec8d6,
    roughness: 0.24,
    metalness: 0.94,
    envMapIntensity: 1.5,
  });
  const liftGreyMat = new THREE.MeshStandardMaterial({
    color: 0x525d6e,
    roughness: 0.44,
    metalness: 0.62,
    envMapIntensity: 1.15,
  });
  const liftYellowMat = new THREE.MeshStandardMaterial({
    color: 0xd9a11e,
    roughness: 0.38,
    metalness: 0.35,
    envMapIntensity: 0.95,
  });
  const extinguisherRedMat = new THREE.MeshStandardMaterial({
    color: 0xc81e24,
    roughness: 0.25,
    metalness: 0.42,
    envMapIntensity: 1.25,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x171a20,
    map: pbr.tireAlbedo,
    normalMap: pbr.tireNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.86,
    metalness: 0.04,
  });

  // =========================================================================
  // 1. POLISHED WET CONCRETE GARAGE FLOOR + PAINTED BAY LINES + FLOOR DRAIN
  // =========================================================================
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x09111f,
    map: pbr.garageFloorAlbedo,
    normalMap: pbr.garageFloorNormal,
    normalScale: new THREE.Vector2(0.09, 0.09),
    roughnessMap: pbr.garageFloorRoughness,
    roughness: 0.58,
    metalness: 0.12,
    envMapIntensity: 0.22,
  });
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), floorMat);
  floorMesh.rotation.x = -Math.PI * 0.5;
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = true;
  root.add(floorMesh);

  // Subtle painted rectangular industrial parking bay outline directly on the concrete floor
  const bayLineMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.44,
    metalness: 0.15,
    transparent: true,
    opacity: 0.48,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const bayHalfW = 2.05;
  const bayHalfL = 3.25;
  const lineW = 0.085;
  const bayGroup = new THREE.Group();
  bayGroup.position.y = 0.005;
  const bayLineN = new THREE.Mesh(new THREE.PlaneGeometry(bayHalfW * 2 + lineW, lineW), bayLineMat);
  bayLineN.rotation.x = -Math.PI * 0.5;
  bayLineN.position.z = -bayHalfL;
  const bayLineS = bayLineN.clone();
  bayLineS.position.z = bayHalfL;
  const bayLineW = new THREE.Mesh(new THREE.PlaneGeometry(lineW, bayHalfL * 2 - lineW), bayLineMat);
  bayLineW.rotation.x = -Math.PI * 0.5;
  bayLineW.position.x = -bayHalfW;
  const bayLineE = bayLineW.clone();
  bayLineE.position.x = bayHalfW;
  bayGroup.add(bayLineN, bayLineS, bayLineW, bayLineE);
  root.add(bayGroup);

  // Recessed Linear Steel Floor Drainage Grate Trench running parallel to the left window wall
  const drainTex = makeDrainGrateTexture(THREE);
  const drainMat = new THREE.MeshStandardMaterial({
    map: drainTex,
    roughness: 0.42,
    metalness: 0.78,
    envMapIntensity: 1.15,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const drainLeft = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 24.5), drainMat);
  drainLeft.rotation.x = -Math.PI * 0.5;
  drainLeft.position.set(-5.35, 0.006, -0.5);
  root.add(drainLeft);

  const drainRear = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 17.0), drainMat);
  drainRear.rotation.x = -Math.PI * 0.5;
  drainRear.rotation.z = Math.PI * 0.5;
  drainRear.position.set(3.2, 0.006, -6.2);
  root.add(drainRear);

  // Cool wet-floor light reflection pools (ice-cyan overhead strips + cobalt skyline glow)
  const coolStreakTex = makeFloorReflectionStreakTexture(THREE, "rgba(125, 211, 252, 0.42)", "rgba(56, 189, 248, 0.16)");
  const warmStreakTex = makeFloorReflectionStreakTexture(THREE, "rgba(0, 229, 255, 0.36)", "rgba(56, 189, 248, 0.14)");
  const cityReflTex = makeFloorReflectionStreakTexture(THREE, "rgba(56, 189, 248, 0.30)", "rgba(74, 144, 226, 0.14)");

  const coolStreakMat = new THREE.MeshBasicMaterial({
    map: coolStreakTex,
    transparent: true,
    opacity: 0.055,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const warmStreakMat = new THREE.MeshBasicMaterial({
    map: warmStreakTex,
    transparent: true,
    opacity: 0.055,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const cityReflMat = new THREE.MeshBasicMaterial({
    map: cityReflTex,
    transparent: true,
    opacity: 0.065,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const reflectionStreaksGroup = new THREE.Group();
  for (const [sx, sz, sw, sl, mat] of [
    [-3.4, -0.4, 2.2, 11.5, coolStreakMat],
    [ 0.4,  0.2, 2.5, 12.0, coolStreakMat],
    [ 4.6, -0.8, 2.4, 11.5, warmStreakMat],
    [ 8.2, -1.2, 2.8, 13.0, warmStreakMat],
    [-6.8, -1.2, 3.8, 13.5, cityReflMat],
    [-1.4,  2.2, 3.4,  5.2, cityReflMat],
  ]) {
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(sw, sl), mat);
    sm.rotation.x = -Math.PI * 0.5;
    sm.position.set(sx, 0.019, sz);
    reflectionStreaksGroup.add(sm);
  }
  root.add(reflectionStreaksGroup);

  // TurntableGroup anchored flush at y = 0 with crisp glowing ice-cyan / white circular floor ring + contact shadow
  const turntableGroup = new THREE.Group();
  turntableGroup.position.y = 0;
  root.add(turntableGroup);

  const outerRingMat = new THREE.MeshStandardMaterial({
    color: 0xe0f7ff,
    emissive: 0x00e5ff,
    emissiveIntensity: 1.65,
    roughness: 0.15,
    metalness: 0.1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const outerTurntableRing = new THREE.Mesh(new THREE.RingGeometry(2.84, 2.94, 72), outerRingMat);
  outerTurntableRing.name = "TurntableOuterRing";
  outerTurntableRing.rotation.x = -Math.PI * 0.5;
  outerTurntableRing.position.y = 0.022;
  turntableGroup.add(outerTurntableRing);

  const innerRingMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x7dd3fc,
    emissiveIntensity: 1.35,
    roughness: 0.18,
    metalness: 0.1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const innerTurntableRing = new THREE.Mesh(new THREE.RingGeometry(2.56, 2.61, 72), innerRingMat);
  innerTurntableRing.name = "TurntableInnerRing";
  innerTurntableRing.rotation.x = -Math.PI * 0.5;
  innerTurntableRing.position.y = 0.020;
  turntableGroup.add(innerTurntableRing);

  const turntableRingHalo = new THREE.Mesh(
    new THREE.RingGeometry(2.68, 3.12, 72),
    new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  turntableRingHalo.rotation.x = -Math.PI * 0.5;
  turntableRingHalo.position.y = 0.018;
  turntableGroup.add(turntableRingHalo);

  const carContactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.95, 5.45),
    new THREE.MeshBasicMaterial({
      map: pbr.contactShadow,
      color: 0x000000,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    })
  );
  carContactShadow.rotation.x = -Math.PI * 0.5;
  carContactShadow.position.y = 0.012;
  turntableGroup.add(carContactShadow);

  // =========================================================================
  // 2. EXPOSED STEEL I-BEAM CEILING TRUSSES, HVAC DUCTS, SKYLIGHTS & LINEAR TUBES
  // =========================================================================
  const ceilingY = 6.95;
  const ceilingSlab = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), matteBeamMat);
  ceilingSlab.rotation.x = Math.PI * 0.5;
  ceilingSlab.position.set(0, ceilingY + 0.35, 0);
  root.add(ceilingSlab);

  // Recessed ceiling skylights letting cool cobalt twilight into the upper trusses
  const skylightMat = new THREE.MeshBasicMaterial({
    color: 0x163868,
    side: THREE.DoubleSide,
  });
  for (const [skx, skz] of [[-4.2, -4.5], [1.4, -4.5], [-4.2, 2.5], [1.4, 2.5]]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.32, 3.8), matteBeamMat);
    frame.position.set(skx, ceilingY + 0.18, skz);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 3.4), skylightMat);
    pane.rotation.x = Math.PI * 0.5;
    pane.position.set(skx, ceilingY + 0.01, skz);
    root.add(frame, pane);
  }

  // Main transverse steel I-beam roof trusses (spanning X = -12.4 to +12.4)
  const trussZs = [-11.5, -6.5, -1.5, 3.5, 8.5, 13.0];
  const flangeGeo = new THREE.BoxGeometry(25.2, 0.09, 0.34);
  const webGeo = new THREE.BoxGeometry(25.2, 0.58, 0.08);
  const purlinGeo = new THREE.BoxGeometry(0.18, 0.24, 26.2);

  for (const tz of trussZs) {
    const topF = new THREE.Mesh(flangeGeo, matteBeamMat);
    topF.position.set(0, ceilingY - 0.06, tz);
    const botF = new THREE.Mesh(flangeGeo, matteBeamMat);
    botF.position.set(0, ceilingY - 0.68, tz);
    const web = new THREE.Mesh(webGeo, darkSteelMat);
    web.position.set(0, ceilingY - 0.37, tz);
    root.add(topF, botF, web);
  }
  for (const px of [-9.0, -4.5, 0.0, 4.5, 9.0]) {
    const purlin = new THREE.Mesh(purlinGeo, matteBeamMat);
    purlin.position.set(px, ceilingY - 0.02, 0.6);
    root.add(purlin);
  }

  // Galvanized cylindrical spiral HVAC ventilation ducts with collar bands & hanger rods
  const mainDuctGeo = new THREE.CylinderGeometry(0.38, 0.38, 25.0, 18);
  const collarGeo = new THREE.TorusGeometry(0.405, 0.032, 8, 20);
  const hangerGeo = new THREE.CylinderGeometry(0.018, 0.018, 1.35, 6);

  for (const dx of [-8.4, 7.6]) {
    const duct = new THREE.Mesh(mainDuctGeo, ductSteelMat);
    duct.rotation.x = Math.PI * 0.5;
    duct.position.set(dx, 5.78, 0.5);
    root.add(duct);

    for (let z = -10.5; z <= 11.0; z += 4.2) {
      const collar = new THREE.Mesh(collarGeo, matteBeamMat);
      collar.position.set(dx, 5.78, z);
      const rod = new THREE.Mesh(hangerGeo, matteBeamMat);
      rod.position.set(dx, 6.45, z);
      root.add(collar, rod);
    }
  }
  // Transverse branch duct near rear bay
  const rearDuct = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 23.0, 16), ductSteelMat);
  rearDuct.rotation.z = Math.PI * 0.5;
  rearDuct.position.set(0, 5.72, -10.8);
  root.add(rearDuct);

  // Crisp ice-cyan / white suspended linear shop LED tube fixtures
  const ledPanelMat = new THREE.MeshStandardMaterial({
    color: 0xf4fbff,
    emissive: 0x7dd3fc,
    emissiveIntensity: 1.55,
    roughness: 0.16,
    metalness: 0.05,
  });
  const warmTubeMat = new THREE.MeshStandardMaterial({
    color: 0xe6fbff,
    emissive: 0x00e5ff,
    emissiveIntensity: 1.45,
    roughness: 0.18,
    metalness: 0.05,
  });
  // Retained for lighting-state telemetry compatibility
  const cyanLedMat = outerRingMat;
  const sideBarMat = warmTubeMat;
  const pillarStripMat = warmTubeMat;

  const tubeRodGeo = new THREE.CylinderGeometry(0.014, 0.014, 1.05, 6);
  function addLinearTubeFixture(x, y, z, length, rotY, mat) {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = rotY;

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.075, length + 0.14), matteBeamMat);
    housing.position.y = 0.032;
    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, length), mat);
    diffuser.position.y = -0.012;
    grp.add(housing, diffuser);

    for (const cz of [-length * 0.38, length * 0.38]) {
      const rod = new THREE.Mesh(tubeRodGeo, darkSteelMat);
      rod.position.set(0, 0.56, cz);
      grp.add(rod);
    }
    root.add(grp);
  }

  // Row 1 (Window side — cool daylight-white tubes)
  for (const lz of [-8.8, -3.4, 2.2, 7.6]) {
    addLinearTubeFixture(-6.4, 5.45, lz, 3.2, 0, ledPanelMat);
  }
  // Row 2 (Center main bay above the hero car — cool daylight-white tubes)
  for (const lz of [-8.8, -3.4, 2.2, 7.6]) {
    addLinearTubeFixture(-1.2, 5.45, lz, 3.4, 0, ledPanelMat);
  }
  // Row 3 (Mid-right — crisp cool tubes transitioning toward workshop)
  for (const lz of [-8.8, -3.4, 2.2, 7.6]) {
    addLinearTubeFixture(3.6, 5.45, lz, 3.2, 0, ledPanelMat);
  }
  // Row 4 (Right workshop wall — warm amber-gold shop tubes matching Image 1 & 2!)
  for (const lz of [-8.8, -3.4, 2.2, 7.6]) {
    addLinearTubeFixture(8.8, 5.38, lz, 3.0, 0, warmTubeMat);
  }
  // Dedicated warm task lights over the right workshop wall pegboards & desk
  addLinearTubeFixture(11.65, 3.28, -5.6, 2.6, 0, warmTubeMat);
  addLinearTubeFixture(11.65, 3.28,  0.4, 2.6, 0, warmTubeMat);
  addLinearTubeFixture(11.65, 3.28,  6.0, 2.4, 0, warmTubeMat);

  // =========================================================================
  // 3. ARCHITECTURAL ENCLOSURE:
  //    - LEFT WALL (x = -11.8) & REAR-LEFT WALL (z = -12.6, x < 0.8):
  //      Floor-to-ceiling industrial glass curtain windows + DIAGONAL STEEL CROSS-BRACING!
  //    - RIGHT WALL (x = +12.2) & REAR-RIGHT WALL (z = -12.6, x >= 0.8):
  //      Poured concrete workshop walls + steel H-columns
  //    - FRONT WALL (z = +13.2): Concrete + industrial roll-up bay door
  // =========================================================================
  const wallH = 7.0;
  const winLeftX = -11.8;
  const winRearZ = -12.6;
  const rightWallX = 12.2;
  const frontWallZ = 13.2;

  // Concrete workshop walls (Right wall, Rear-right half, Front wall)
  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(26.0, wallH), concreteWallMat);
  rightWall.rotation.y = -Math.PI * 0.5;
  rightWall.position.set(rightWallX, wallH * 0.5, 0.3);
  rightWall.receiveShadow = true;
  root.add(rightWall);

  const rearRightWall = new THREE.Mesh(new THREE.PlaneGeometry(11.6, wallH), concreteWallMat);
  rearRightWall.position.set(6.4, wallH * 0.5, winRearZ);
  rearRightWall.receiveShadow = true;
  root.add(rearRightWall);

  const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(24.4, wallH), concreteWallMat);
  frontWall.rotation.y = Math.PI;
  frontWall.position.set(0.2, wallH * 0.5, frontWallZ);
  root.add(frontWall);

  // Large industrial slatted roll-up garage door on the front wall (visible when orbiting behind car)
  const rollupMat = new THREE.MeshStandardMaterial({
    map: makeGarageRollupDoorTexture(THREE),
    roughness: 0.52,
    metalness: 0.62,
  });
  const rollupDoor = new THREE.Mesh(new THREE.BoxGeometry(9.6, 4.4, 0.18), rollupMat);
  rollupDoor.position.set(0, 2.2, frontWallZ - 0.10);
  root.add(rollupDoor);
  const doorFrameTop = new THREE.Mesh(new THREE.BoxGeometry(10.1, 0.28, 0.34), darkSteelMat);
  doorFrameTop.position.set(0, 4.48, frontWallZ - 0.12);
  root.add(doorFrameTop);

  // Structural steel H-columns along right concrete wall & rear wall
  const colGeo = new THREE.BoxGeometry(0.46, wallH, 0.46);
  for (const cz of [-12.3, -6.5, -1.5, 3.5, 8.5, 12.9]) {
    const rCol = new THREE.Mesh(colGeo, darkSteelMat);
    rCol.position.set(rightWallX - 0.16, wallH * 0.5, cz);
    root.add(rCol);
  }
  for (const cx of [0.8, 6.4]) {
    const bCol = new THREE.Mesh(colGeo, concretePillarMat);
    bCol.position.set(cx, wallH * 0.5, winRearZ + 0.18);
    root.add(bCol);
  }

  // Left & Rear-Left Floor-to-Ceiling Curtain Window Frames + DIAGONAL STRUCTURAL STEEL CROSS-BRACING
  const rainGlassTex = makeRainGlassNormalLikeTexture(THREE);
  const curtainGlassMat = new THREE.MeshStandardMaterial({
    color: 0x102036,
    map: rainGlassTex,
    roughness: 0.10,
    metalness: 0.15,
    transparent: true,
    opacity: 0.22,
    envMapIntensity: 1.35,
    depthWrite: false,
  });

  // Left curtain wall glass & mullions (x = -11.8, z from -12.6 to +13.2)
  const leftGlass = new THREE.Mesh(new THREE.PlaneGeometry(25.6, wallH - 0.4), curtainGlassMat);
  leftGlass.rotation.y = Math.PI * 0.5;
  leftGlass.position.set(winLeftX + 0.05, wallH * 0.5, 0.3);
  leftGlass.renderOrder = 3;
  root.add(leftGlass);

  // Heavy structural piers & mullions on Left Window Wall
  const winPierGeo = new THREE.BoxGeometry(0.54, wallH, 0.54);
  const winMulGeo = new THREE.BoxGeometry(0.18, wallH, 0.22);
  const leftPierZs = [-12.5, -6.5, -0.5, 5.5, 11.5];
  for (const pz of leftPierZs) {
    const pier = new THREE.Mesh(winPierGeo, darkSteelMat);
    pier.position.set(winLeftX, wallH * 0.5, pz);
    root.add(pier);
  }
  for (let mz = -9.5; mz <= 12.5; mz += 3.0) {
    const mul = new THREE.Mesh(winMulGeo, matteBeamMat);
    mul.position.set(winLeftX, wallH * 0.5, mz);
    root.add(mul);
  }
  // Horizontal steel transoms on Left Window Wall
  const leftTransomGeo = new THREE.BoxGeometry(0.24, 0.18, 25.8);
  for (const ty of [0.16, 2.35, 4.75, 6.82]) {
    const tr = new THREE.Mesh(leftTransomGeo, matteBeamMat);
    tr.position.set(winLeftX, ty, 0.3);
    root.add(tr);
  }

  // Signature DIAGONAL STRUCTURAL STEEL CROSS-BRACING I-BEAMS across the Left Curtain Window Bays!
  // (V-brace chevron visible prominently behind the car in both Image 1 and Image 2!)
  function addDiagonalBrace(x1, y1, z1, x2, y2, z2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dy, dz);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.26, len, 0.26), darkSteelMat);
    beam.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, (z1 + z2) * 0.5);
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    root.add(beam);
  }
  // Prominent V-chevron diagonal bracing across the two main left window bays visible behind the car
  addDiagonalBrace(winLeftX + 0.22, 6.65, -6.35, winLeftX + 0.22, 0.20, -0.65);
  addDiagonalBrace(winLeftX + 0.22, 0.20, -0.35, winLeftX + 0.22, 6.65,  5.35);
  // Matching diagonal cross-brace on the rear-left corner window bay
  addDiagonalBrace(-11.4, 0.20, winRearZ + 0.22, -5.8, 6.65, winRearZ + 0.22);

  // Rear-left curtain window wall (z = -12.6, x from -11.8 to +0.8)
  const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(12.6, wallH - 0.4), curtainGlassMat);
  rearGlass.position.set(-5.5, wallH * 0.5, winRearZ + 0.05);
  rearGlass.renderOrder = 3;
  root.add(rearGlass);

  for (const rx of [-8.8, -5.8, -2.6]) {
    const rmul = new THREE.Mesh(new THREE.BoxGeometry(0.22, wallH, 0.22), matteBeamMat);
    rmul.position.set(rx, wallH * 0.5, winRearZ);
    root.add(rmul);
  }
  const rearTransomGeo = new THREE.BoxGeometry(12.8, 0.18, 0.24);
  for (const ty of [0.16, 2.35, 4.75, 6.82]) {
    const tr = new THREE.Mesh(rearTransomGeo, matteBeamMat);
    tr.position.set(-5.5, ty, winRearZ);
    root.add(tr);
  }

  // =========================================================================
  // 4. RAINY MIDNIGHT WATERFRONT CITY SKYLINE OUTSIDE THE CURTAIN WINDOWS
  // =========================================================================
  const skyBackdropTex = makeWaterfrontSkyBackdropTexture(THREE);
  const skyBackdropMat = new THREE.MeshBasicMaterial({
    map: skyBackdropTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const skyCyl = new THREE.Mesh(new THREE.CylinderGeometry(160, 160, 110, 36, 1, true), skyBackdropMat);
  skyCyl.position.set(-12, 26, -12);
  skyCyl.renderOrder = -20;
  root.add(skyCyl);

  // Dark harbor waterfront plane with shimmering skyscraper reflections
  const harborTex = makeHarborWaterReflectionTexture(THREE);
  const harborMat = new THREE.MeshStandardMaterial({
    color: 0x182840,
    map: harborTex,
    emissive: 0x305080,
    emissiveMap: harborTex,
    emissiveIntensity: 0.85,
    roughness: 0.18,
    metalness: 0.65,
  });
  const harborWater = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), harborMat);
  harborWater.rotation.x = -Math.PI * 0.5;
  harborWater.position.set(-55, -2.2, -55);
  root.add(harborWater);

  // Multi-tier waterfront night skyscraper skyline wrapping both -X and -Z exterior views
  const facadeTex = makeSkyscraperFacadeTexture(THREE);
  const towerMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220,
    emissive: 0xffffff,
    emissiveMap: facadeTex,
    emissiveIntensity: 0.78,
    roughness: 0.28,
    metalness: 0.68,
  });
  const iceCyanEdgeMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, fog: true });
  const cyanNeonEdgeMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, fog: true });
  const steelBlueCrownMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, fog: true });
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);

  // Subtle rainy midnight cobalt atmospheric mist planes just outside the left & rear-left curtain windows
  const rainMistMat = new THREE.MeshBasicMaterial({
    color: 0x081830,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const leftMist = new THREE.Mesh(new THREE.PlaneGeometry(54, 24), rainMistMat);
  leftMist.rotation.y = Math.PI * 0.5;
  leftMist.position.set(-15.5, 6.0, -4.0);
  leftMist.renderOrder = 2;
  root.add(leftMist);

  const rearMist = new THREE.Mesh(new THREE.PlaneGeometry(46, 24), rainMistMat);
  rearMist.position.set(-8.0, 6.0, -16.5);
  rearMist.renderOrder = 2;
  root.add(rearMist);

  const skylineGroup = new THREE.Group();
  root.add(skylineGroup);

  // Place 30 well-spaced waterfront towers with open rainy midnight cobalt sky gaps between them
  for (let i = 0; i < 30; i++) {
    const t = i / 29;
    const angle = -Math.PI * 0.92 + t * Math.PI * 1.18;
    const row = i % 3;
    const dist = 56 + row * 24 + ((i * 19) % 14);
    const tx = -8 + Math.cos(angle) * dist;
    const tz = -8 + Math.sin(angle) * dist;
    if (tx > -18 && tx < 18 && tz > -18 && tz < 18) continue;

    const tw = 5.4 + ((i * 29) % 6);
    const td = 5.4 + ((i * 23) % 6);
    const th = 12 + ((i * 37) % 24) + (row === 1 ? 8 : 0);

    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.scale.set(tw, th, td);
    tower.position.set(tx, -2.5 + th * 0.5, tz);
    skylineGroup.add(tower);

    // Architectural ice-cyan & electric-cyan outline trim on select hero skyscrapers
    if (i % 4 === 1) {
      const edgeMat = i % 8 === 1 ? iceCyanEdgeMat : cyanNeonEdgeMat;
      const topBar = new THREE.Mesh(towerGeo, edgeMat);
      topBar.scale.set(tw + 0.28, 0.36, td + 0.28);
      topBar.position.set(tx, -2.5 + th - 0.3, tz);
      skylineGroup.add(topBar);

      for (const sx of [-0.5, 0.5]) {
        const rib = new THREE.Mesh(towerGeo, edgeMat);
        rib.scale.set(0.28, th * 0.84, 0.28);
        rib.position.set(tx + sx * tw, -2.5 + th * 0.48, tz + td * 0.5);
        skylineGroup.add(rib);
      }
    } else if (i % 3 === 0) {
      const crown = new THREE.Mesh(towerGeo, steelBlueCrownMat);
      crown.scale.set(tw * 0.72, 0.36, td * 0.72);
      crown.position.set(tx, -2.5 + th + 0.2, tz);
      skylineGroup.add(crown);
    }
  }

  // =========================================================================
  // 5. GROUNDED INDUSTRIAL WORKSHOP PROPS (ALL FLUSH AT y = 0)
  // =========================================================================

  // Helper: Two-Post Hydraulic Car Lift (grey twin columns + yellow lifting arms)
  function buildTwoPostCarLift(x, z, rotY) {
    const lift = new THREE.Group();
    lift.position.set(x, 0, z);
    lift.rotation.y = rotY;

    const postGeo = new THREE.BoxGeometry(0.32, 3.65, 0.36);
    const footGeo = new THREE.BoxGeometry(0.56, 0.08, 0.62);
    const armGeo = new THREE.BoxGeometry(0.14, 0.11, 1.22);
    const padGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.08, 12);

    for (const sx of [-1.42, 1.42]) {
      const foot = new THREE.Mesh(footGeo, darkSteelMat);
      foot.position.set(sx, 0.04, 0);
      const post = new THREE.Mesh(postGeo, liftGreyMat);
      post.position.set(sx, 1.86, 0);
      post.castShadow = !isSoftwareGl;
      lift.add(foot, post);

      // Hydraulic carriage + twin yellow swing arms flush near floor
      const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.68, 0.42), liftYellowMat);
      carriage.position.set(sx * 0.92, 0.46, 0);
      lift.add(carriage);

      for (const az of [-0.54, 0.54]) {
        const arm = new THREE.Mesh(armGeo, liftYellowMat);
        arm.position.set(sx * 0.60, 0.15, az);
        arm.rotation.y = (sx < 0 ? 1 : -1) * (az < 0 ? 0.45 : -0.45);
        const pad = new THREE.Mesh(padGeo, matteBeamMat);
        pad.position.set(sx * 0.34, 0.21, az * 1.38);
        lift.add(arm, pad);
      }
    }
    // Overhead equalizer beam connecting the twin posts
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(3.18, 0.22, 0.24), liftGreyMat);
    topBar.position.set(0, 3.68, 0);
    // Hydraulic pump box on right column
    const pumpBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.56, 0.26), darkSteelMat);
    pumpBox.position.set(1.66, 1.62, 0.06);
    lift.add(topBar, pumpBox);

    root.add(lift);
  }

  // 3 Two-Post Hydraulic Car Lifts along the rear-right bay (exact match to Image 1 & 2!)
  buildTwoPostCarLift(1.6, -9.8, 0.0);
  buildTwoPostCarLift(5.4, -9.8, 0.0);
  buildTwoPostCarLift(9.2, -9.8, 0.0);

  // Helper: Rolling Dark-Grey Mechanic Tool Cabinet with brushed chrome drawer pulls
  function buildToolCabinet(x, z, rotY, width = 1.65) {
    const cab = new THREE.Group();
    cab.position.set(x, 0, z);
    cab.rotation.y = rotY;

    // 4 caster wheels flush on floor
    const casterGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.05, 10);
    casterGeo.rotateZ(Math.PI * 0.5);
    for (const cx of [-width * 0.42, width * 0.42]) {
      for (const cz of [-0.26, 0.26]) {
        const cw = new THREE.Mesh(casterGeo, matteBeamMat);
        cw.position.set(cx, 0.06, cz);
        cab.add(cw);
      }
    }
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, 0.96, 0.68), cabinetSlateMat);
    body.position.y = 0.60;
    body.castShadow = !isSoftwareGl;
    const topMat = new THREE.Mesh(new THREE.BoxGeometry(width + 0.06, 0.05, 0.72), darkSteelMat);
    topMat.position.y = 1.10;
    cab.add(body, topMat);

    // 5 metallic horizontal drawer pull bars
    for (let d = 0; d < 5; d++) {
      const pull = new THREE.Mesh(new THREE.BoxGeometry(width * 0.84, 0.028, 0.032), chromeHandleMat);
      pull.position.set(0, 0.24 + d * 0.17, 0.35);
      cab.add(pull);
    }
    root.add(cab);
  }

  // Cabinets along left window bay & right workshop wall
  buildToolCabinet(-10.4, -7.8, Math.PI * 0.5, 1.75);
  buildToolCabinet(11.4, -5.6, -Math.PI * 0.5, 1.85);
  buildToolCabinet(11.4,  0.4, -Math.PI * 0.5, 1.85);
  buildToolCabinet(11.4, -9.2, -Math.PI * 0.5, 1.35);

  // Wall-Mounted Mechanic Pegboards with metallic wrench racks on Right & Rear-Right Concrete Walls!
  const pegTexA = makePegboardTexture(THREE, 0);
  const pegTexB = makePegboardTexture(THREE, 1);
  for (const [pz, tex] of [[-5.6, pegTexA], [0.4, pegTexB]]) {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 1.18, 2.35),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.48, metalness: 0.45 })
    );
    board.position.set(rightWallX - 0.08, 2.28, pz);
    root.add(board);
  }
  // Rear-right workshop wall pegboard + warm overhead task tube + rolling tool cabinet (visible right behind GT-R wing in hero view!)
  const rearPeg = new THREE.Mesh(
    new THREE.BoxGeometry(2.45, 1.18, 0.06),
    new THREE.MeshStandardMaterial({ map: pegTexA, roughness: 0.48, metalness: 0.45 })
  );
  rearPeg.position.set(4.2, 2.28, winRearZ + 0.08);
  root.add(rearPeg);
  buildToolCabinet(4.2, winRearZ + 0.65, 0, 1.85);
  addLinearTubeFixture(4.2, 3.25, winRearZ + 0.45, 2.5, Math.PI * 0.5, warmTubeMat);
  addLinearTubeFixture(8.4, 3.25, winRearZ + 0.45, 2.5, Math.PI * 0.5, warmTubeMat);

  // Helper: Stacked Racing Tires (flush at y = 0)
  const stackTireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 20);
  function buildTireStack(x, z, count) {
    for (let i = 0; i < count; i++) {
      const t = new THREE.Mesh(stackTireGeo, tireMat);
      t.position.set(x + (i % 2) * 0.015, 0.13 + i * 0.262, z);
      root.add(t);
    }
  }
  buildTireStack(-10.5, -1.6, 4);
  buildTireStack(-10.5, -0.78, 4);
  buildTireStack(-10.6,  6.2, 3);
  buildTireStack( 11.2, -2.5, 3);

  // Rolling Multi-Tier Tire Rack on Right Workshop Wall (near pegboards, matching Image 1 & 2!)
  function buildTireRack(x, z, rotY) {
    const rack = new THREE.Group();
    rack.position.set(x, 0, z);
    rack.rotation.y = rotY;
    const pGeo = new THREE.BoxGeometry(0.06, 1.95, 0.06);
    for (const rx of [-0.95, 0.95]) {
      for (const rz of [-0.30, 0.30]) {
        const post = new THREE.Mesh(pGeo, matteBeamMat);
        post.position.set(rx, 0.975, rz);
        rack.add(post);
      }
    }
    for (const sy of [0.22, 1.04, 1.82]) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.06, 0.66), darkSteelMat);
      shelf.position.y = sy;
      rack.add(shelf);
    }
    const rTireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16);
    rTireGeo.rotateZ(Math.PI * 0.5);
    for (const sy of [0.58, 1.40]) {
      for (let ti = 0; ti < 5; ti++) {
        const tw = new THREE.Mesh(rTireGeo, tireMat);
        tw.position.set(-0.62 + ti * 0.31, sy, 0);
        rack.add(tw);
      }
    }
    root.add(rack);
  }
  buildTireRack(11.35, 3.2, -Math.PI * 0.5);
  buildTireRack(8.4, winRearZ + 0.65, 0);

  // Helper: Red Industrial Fire Extinguisher (flush at y = 0)
  function buildFireExtinguisher(x, z) {
    const fe = new THREE.Group();
    fe.position.set(x, 0, z);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.66, 14), extinguisherRedMat);
    cyl.position.y = 0.33;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), extinguisherRedMat);
    dome.position.y = 0.66;
    const valve = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 0.06), matteBeamMat);
    valve.position.y = 0.78;
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.028, 0.36, 8), matteBeamMat);
    nozzle.position.set(0.12, 0.54, 0);
    nozzle.rotation.z = -0.18;
    fe.add(cyl, dome, valve, nozzle);
    root.add(fe);
  }
  buildFireExtinguisher(-10.8, -5.8);
  buildFireExtinguisher(-10.8,  0.4);
  buildFireExtinguisher( 11.4, -3.5);
  buildFireExtinguisher( 11.4,  1.9);

  // Far-Right Workshop Desk & Telemetry Monitor Station (visible at far right edge of Image 2)
  const desk = new THREE.Group();
  desk.position.set(11.3, 0, 6.2);
  desk.rotation.y = -Math.PI * 0.5;
  const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.07, 0.82), darkSteelMat);
  deskTop.position.y = 0.78;
  desk.add(deskTop);
  for (const lx of [-0.95, 0.95]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.78, 0.74), matteBeamMat);
    leg.position.set(lx, 0.39, 0);
    desk.add(leg);
  }
  const monStand = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.12), matteBeamMat);
  monStand.position.set(0, 0.92, -0.18);
  const monScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.44, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x0b1624, emissive: 0x226699, emissiveIntensity: 0.75, roughness: 0.2 })
  );
  monScreen.position.set(0, 1.12, -0.16);
  desk.add(monStand, monScreen);
  root.add(desk);

  // Overhead Hanging Air Hose Reels suspended from the right ceiling trusses
  const reelDrumGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.18, 16);
  reelDrumGeo.rotateZ(Math.PI * 0.5);
  for (const rz of [-6.5, 3.5]) {
    const reel = new THREE.Group();
    reel.position.set(6.2, 5.18, rz);
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.95, 0.14), matteBeamMat);
    bracket.position.y = 0.55;
    const drum = new THREE.Mesh(reelDrumGeo, darkSteelMat);
    const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.65, 6), extinguisherRedMat);
    hose.position.set(0, -0.92, 0.12);
    reel.add(bracket, drum, hose);
    root.add(reel);
  }

  // =========================================================================
  // 6. CALIBRATED COOL COBALT-BLUE & ICE-CYAN SHOWROOM LIGHTING RIG
  // =========================================================================
  const lightsGroup = new THREE.Group();
  root.add(lightsGroup);

  // Primary Overhead Cool Studio Key Light (casts crisp soft contact shadows onto concrete floor)
  const keyLight = new THREE.DirectionalLight(0xe8f4ff, 1.8);
  keyLight.position.set(2.8, 8.2, 4.8);
  keyLight.target.position.set(0, 0.55, 0);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 1.0;
  keyLight.shadow.camera.far = 26.0;
  keyLight.shadow.camera.left = -8.0;
  keyLight.shadow.camera.right = 8.0;
  keyLight.shadow.camera.top = 8.0;
  keyLight.shadow.camera.bottom = -8.0;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.radius = 2.5;
  lightsGroup.add(keyLight, keyLight.target);

  // Secondary Cool Ice-Blue Rim/Fill Directional Light (crisp metallic edge sheen from right bay)
  const rimAmberLight = new THREE.DirectionalLight(0x38bdf8, 0.92);
  rimAmberLight.position.set(9.5, 4.2, -3.5);
  rimAmberLight.target.position.set(0, 0.7, 0);
  lightsGroup.add(rimAmberLight, rimAmberLight.target);

  // Cool Steel-Blue Workshop Wall Bounce Light (illuminates rear-right & right concrete walls, pegboards & lifts)
  const workshopWallLight = new THREE.DirectionalLight(0x4a90e2, 0.85);
  workshopWallLight.position.set(-4.0, 5.0, 6.0);
  workshopWallLight.target.position.set(8.5, 2.0, -10.0);
  lightsGroup.add(workshopWallLight, workshopWallLight.target);

  // Cool Ice-Blue Window Fill Light (illuminates left/front-left bodywork with crisp metallic sheen)
  const windowFillLight = new THREE.DirectionalLight(0x7dd3fc, 0.82);
  windowFillLight.position.set(-9.0, 3.6, 2.5);
  windowFillLight.target.position.set(0, 0.65, 0);
  lightsGroup.add(windowFillLight, windowFillLight.target);

  // HIGH-only Secondary Accent PointLights (overhead ice-cyan pools + right/left cool ice-blue rims + underglow)
  const overheadStripLightA = new THREE.PointLight(0x7dd3fc, 0, 16.0, 2.0);
  overheadStripLightA.position.set(-2.2, 4.6, 2.0);
  const overheadStripLightB = new THREE.PointLight(0x7dd3fc, 0, 16.0, 2.0);
  overheadStripLightB.position.set(1.6, 4.6, -2.0);
  const rimMagentaLight = new THREE.PointLight(0x38bdf8, 0, 18.0, 2.0);
  rimMagentaLight.position.set(8.6, 3.6, -2.5);
  const cyanFillLight = new THREE.PointLight(0x00e5ff, 0, 18.0, 2.0);
  cyanFillLight.position.set(-7.5, 2.8, 1.5);
  const chassisUnderglowLight = new THREE.PointLight(0x00e5ff, 0, 6.0, 2.0);
  chassisUnderglowLight.position.set(0, 0.24, 0);

  const accentPointLights = [
    overheadStripLightA,
    overheadStripLightB,
    rimMagentaLight,
    cyanFillLight,
    chassisUnderglowLight,
  ];
  lightsGroup.add(...accentPointLights);

  let activePresetId = isSoftwareGl ? "low" : "medium";
  let lastShadowType = "";
  let emissiveScale = 1.0;
  let accentLightsEnabled = false;

  function applyGraphicsPreset(config) {
    if (!config) return;
    activePresetId = config.id;
    emissiveScale = config.emissiveScale || 1.0;
    accentLightsEnabled = Boolean(config.accentPointLights);
    reflectionStreaksGroup.visible = config.reflectionsEnabled !== false;
    turntableRingHalo.visible = config.id !== "dodo";

    keyLight.intensity = config.directionalIntensity;
    keyLight.castShadow = Boolean(config.shadowsEnabled);
    const effectiveGarageShadowSize = (isTouchHighDpr && config.shadowMapSize > 1024) ? 1024 : config.shadowMapSize;
    const effectiveGarageShadowRadius = isTouchHighDpr ? Math.min(2.2, config.shadowRadius) : config.shadowRadius;
    const needShadowReset =
      !config.shadowsEnabled ||
      keyLight.shadow.mapSize.x !== effectiveGarageShadowSize ||
      lastShadowType !== config.shadowType;
    lastShadowType = config.shadowType || "none";
    if (needShadowReset && keyLight.shadow.map) {
      keyLight.shadow.map.dispose();
      keyLight.shadow.map = null;
    }
    if (config.shadowsEnabled && effectiveGarageShadowSize > 0) {
      keyLight.shadow.mapSize.set(effectiveGarageShadowSize, effectiveGarageShadowSize);
      keyLight.shadow.bias = typeof config.shadowBias === "number" ? config.shadowBias : -0.0004;
      keyLight.shadow.normalBias = typeof config.shadowNormalBias === "number" ? config.shadowNormalBias : 0.025;
      keyLight.shadow.radius = effectiveGarageShadowRadius;
      keyLight.shadow.camera.updateProjectionMatrix();
    }

    const isUltra = config.id === "ultra";
    const isHigh = config.id === "high";
    const isMed = config.id === "medium";
    keyLight.intensity = isUltra ? 1.25 : isHigh ? 1.20 : isMed ? 1.15 : config.directionalIntensity;
    rimAmberLight.visible = true;
    rimAmberLight.intensity = isUltra ? 0.68 : isHigh ? 0.62 : isMed ? 0.56 : config.id === "dodo" ? 0.62 : 0.66;
    windowFillLight.visible = true;
    windowFillLight.intensity = isUltra ? 0.62 : isHigh ? 0.56 : isMed ? 0.52 : config.id === "dodo" ? 0.58 : 0.64;
    // On high-DPI touch tablets, omit redundant directional + overhead point lights (PMREM already reflects overhead LED strips)
    const compactTabletLights = Boolean(isTouchHighDpr);
    workshopWallLight.visible = config.id !== "dodo" && !compactTabletLights;
    workshopWallLight.intensity = isUltra ? 0.58 : isHigh ? 0.52 : 0.48;

    overheadStripLightA.visible = accentLightsEnabled && !compactTabletLights;
    overheadStripLightB.visible = accentLightsEnabled && !compactTabletLights;
    rimMagentaLight.visible = accentLightsEnabled;
    cyanFillLight.visible = accentLightsEnabled && !compactTabletLights;
    chassisUnderglowLight.visible = config.id !== "dodo";

    // Calibrated studio PointLight fill on HIGH/ULTRA — cool ice-blue/cyan metallic rim accents without floor blowout
    const ptScale = isUltra ? 1.08 : 1.0;
    overheadStripLightA.intensity = (accentLightsEnabled && !compactTabletLights) ? 0.52 * ptScale : 0;
    overheadStripLightB.intensity = (accentLightsEnabled && !compactTabletLights) ? 0.48 * ptScale : 0;
    rimMagentaLight.intensity = accentLightsEnabled ? (compactTabletLights ? 0.95 : 0.72) * ptScale : 0;
    cyanFillLight.intensity = (accentLightsEnabled && !compactTabletLights) ? 0.58 * ptScale : 0;
    if (!accentLightsEnabled) {
      chassisUnderglowLight.intensity = 0;
    }

    ledPanelMat.emissiveIntensity = 1.32 * emissiveScale;
    warmTubeMat.emissiveIntensity = 1.25 * emissiveScale;
    outerRingMat.emissiveIntensity = 1.25 * emissiveScale;
    innerRingMat.emissiveIntensity = 1.05 * emissiveScale;
  }

  // Freeze static transform matrices across all ~120 static workshop/truss/skyline meshes
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    if (node === root || node === lightsGroup || node === turntableGroup) return;
    if (node.isLight) return;
    node.matrixAutoUpdate = false;
    node.updateMatrix();
  });

  // =========================================================================
  // 7. INTERACTIVE 360° CAMERA STATE & UPDATE
  // =========================================================================
  const camState = createTurntableCameraState();
  const fogColor = new THREE.Color(0x081830);

  function setVisible(visible) {
    root.visible = visible;
    lightsGroup.visible = visible;
  }

  function update(dt, elapsedSec, underglowHex) {
    const pose = stepTurntableCamera(camState, dt);
    // Keep parked vehicle & floor contact shadow realistically planted inside the rectangular concrete bay
    // while the 360° camera orbits smoothly around the showroom.
    turntableGroup.rotation.y = 0;

    if (activePresetId === "dodo" || !underglowHex || underglowHex === "off") {
      chassisUnderglowLight.intensity = 0;
    } else {
      chassisUnderglowLight.color.set(underglowHex);
      chassisUnderglowLight.intensity = (accentLightsEnabled ? 2.2 : 1.55) + Math.sin(elapsedSec * 3.0) * 0.25;
    }
    return pose;
  }

  function getLightingState() {
    return {
      preset: activePresetId,
      keyLightIntensity: keyLight.intensity,
      keyLightCastShadow: keyLight.castShadow,
      keyLightShadowMapSize: keyLight.shadow.mapSize.x,
      keyLightShadowBias: keyLight.shadow.bias,
      rimAmberIntensity: rimAmberLight.intensity,
      accentPointLightsEnabled: accentLightsEnabled,
      activePointLightCount: accentPointLights.filter((l) => l.visible && l.intensity > 0).length,
      emissiveScale,
      ledPanelEmissive: ledPanelMat.emissiveIntensity,
      cyanRingEmissive: cyanLedMat.emissiveIntensity,
    };
  }

  return {
    root,
    turntableGroup,
    turntableY,
    envTexture,
    fogColor,
    fogDensity: 0.0068,
    camState,
    setVisible,
    applyGraphicsPreset,
    getLightingState,
    update,
    pointerDown: (x, y, id) => pointerDownTurntable(camState, x, y, id),
    pointerMove: (x, y, vw) => pointerMoveTurntable(camState, x, y, vw),
    pointerUp: () => pointerUpTurntable(camState),
  };
}
