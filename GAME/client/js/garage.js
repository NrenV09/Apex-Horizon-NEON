// Apex Horizon — 3D Main Menu Industrial High-Tech Garage Showroom
// Dedicated showroom environment rendered exclusively in MENU ('title') state:
// 1. Dark wet reflective concrete floor (MeshPhysicalMaterial, roughness 0.15, metalness 0.4, oil/water puddle roughness maps)
//    + rotating 4.5m circular metallic turntable platform with glowing cyan LED perimeter ring.
// 2. Matte-black steel ceiling trusses, reinforced concrete pillars, industrial ventilation ducts,
//    and huge suspended horizontal overhead LED light-panel arrays (#E0F7FF, emissiveIntensity 2.5)
//    mirrored into a dedicated studio PMREM environment map for long crisp clearcoat & windshield streaks.
// 3. Floor-to-ceiling rear architectural glass windows overlooking a misty midnight city skyline with neon lights + FogExp2.
// 4. High-contrast three-point automotive studio lighting (cool cyan-white overhead key/strips, warm amber/magenta rim backlight,
//    subtle chassis neon underglow) + interactive 360° turntable camera (y = 1.35, drag inertia, 3s idle auto-orbit resume).

export const GARAGE_CAMERA_DEFAULTS = {
  baseHeight: 1.35,
  minHeight: 1.05,
  maxHeight: 2.05,
  radius: 7.55,
  lookY: 0.92,
  fov: 46,
  initialAzimuth: 0.66, // Aggressive front three-quarter hero angle showing car, wet floor, cyan ring, trusses & midnight skyline
  autoOrbitSpeed: 0.13, // Smooth radians/sec auto-orbit
  idleResumeSec: 3.0,   // Resume auto-orbit after 3 seconds of idle time
  inertiaDamping: 4.6,  // Exponential angular velocity damping after release
  turntableSpeed: 0.11, // Slow majestic turntable rotation (rad/sec)
};

export function createTurntableCameraState() {
  return {
    azimuth: GARAGE_CAMERA_DEFAULTS.initialAzimuth,
    height: GARAGE_CAMERA_DEFAULTS.baseHeight,
    targetHeight: GARAGE_CAMERA_DEFAULTS.baseHeight,
    radius: GARAGE_CAMERA_DEFAULTS.radius,
    velAzimuth: 0,
    isDragging: false,
    idleSec: GARAGE_CAMERA_DEFAULTS.idleResumeSec, // Auto-orbit active immediately on menu load
    autoBlend: 1.0,
    turntableAngle: -0.32, // Front-right angled toward camera for aggressive stance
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
  // Track instantaneous spin velocity for silky post-release inertia
  state.velAzimuth = state.velAzimuth * 0.45 + (deltaRad * 42.0) * 0.55;
  // Subtle clamped vertical parallax while keeping hero height anchored near 1.35m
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
  // Clamp extreme flick speed so damping stays cinematic
  state.velAzimuth = Math.max(-4.5, Math.min(4.5, state.velAzimuth));
  state.idleSec = 0;
}

export function stepTurntableCamera(state, dt) {
  const safeDt = Math.max(0, Math.min(0.1, dt || 0));
  state.turntableAngle += safeDt * GARAGE_CAMERA_DEFAULTS.turntableSpeed;

  if (!state.isDragging) {
    // Apply smooth exponential inertia damping to manual spin velocity
    if (Math.abs(state.velAzimuth) > 0.0004) {
      state.azimuth += state.velAzimuth * safeDt;
      state.velAzimuth *= Math.exp(-GARAGE_CAMERA_DEFAULTS.inertiaDamping * safeDt);
    } else {
      state.velAzimuth = 0;
    }

    state.idleSec += safeDt;
    if (state.idleSec >= GARAGE_CAMERA_DEFAULTS.idleResumeSec) {
      // Smoothly ramp auto-orbit back in and ease height back to aggressive 1.35m hero level
      state.autoBlend += (1.0 - state.autoBlend) * (1 - Math.exp(-2.2 * safeDt));
      state.azimuth += GARAGE_CAMERA_DEFAULTS.autoOrbitSpeed * state.autoBlend * safeDt;
      state.targetHeight += (GARAGE_CAMERA_DEFAULTS.baseHeight - state.targetHeight) * (1 - Math.exp(-2.4 * safeDt));
    } else {
      state.autoBlend = 0;
    }
  }

  // Frame-rate independent vertical smoothing
  state.height += (state.targetHeight - state.height) * (1 - Math.exp(-8.5 * safeDt));

  return {
    camX: Math.sin(state.azimuth) * state.radius,
    camY: state.height,
    camZ: Math.cos(state.azimuth) * state.radius,
    lookX: 0,
    lookY: GARAGE_CAMERA_DEFAULTS.lookY,
    lookZ: 0,
    turntableAngle: state.turntableAngle,
  };
}

function makeRadialGlowTexture(THREE, innerHex, midHex) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 18, 128, 128, 126);
  g.addColorStop(0.0, "rgba(0,0,0,0)");
  g.addColorStop(0.68, innerHex);
  g.addColorStop(0.84, midHex);
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFloorStreakTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext("2d");
  const gx = ctx.createLinearGradient(0, 0, 128, 0);
  gx.addColorStop(0.0, "rgba(224,247,255,0)");
  gx.addColorStop(0.28, "rgba(224,247,255,0.22)");
  gx.addColorStop(0.50, "rgba(224,247,255,0.65)");
  gx.addColorStop(0.72, "rgba(224,247,255,0.22)");
  gx.addColorStop(1.0, "rgba(224,247,255,0)");
  ctx.fillStyle = gx;
  ctx.fillRect(0, 0, 128, 512);

  ctx.globalCompositeOperation = "destination-in";
  const gy = ctx.createLinearGradient(0, 0, 0, 512);
  gy.addColorStop(0.0, "rgba(255,255,255,0)");
  gy.addColorStop(0.18, "rgba(255,255,255,1)");
  gy.addColorStop(0.82, "rgba(255,255,255,1)");
  gy.addColorStop(1.0, "rgba(255,255,255,0)");
  ctx.fillStyle = gy;
  ctx.fillRect(0, 0, 128, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeNightSkyBackdropTexture(THREE) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, "#02050d");
  g.addColorStop(0.45, "#071022");
  g.addColorStop(0.76, "#10213d");
  g.addColorStop(0.91, "#1b2848");
  g.addColorStop(1.0, "#080d18");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle misty midnight urban glow bands along horizon
  const cyanGlow = ctx.createRadialGradient(170, 210, 10, 170, 210, 150);
  cyanGlow.addColorStop(0, "rgba(0, 229, 255, 0.24)");
  cyanGlow.addColorStop(1, "rgba(0, 229, 255, 0)");
  ctx.fillStyle = cyanGlow;
  ctx.fillRect(0, 0, 512, 256);

  const magGlow = ctx.createRadialGradient(365, 206, 8, 365, 206, 130);
  magGlow.addColorStop(0, "rgba(255, 45, 117, 0.22)");
  magGlow.addColorStop(1, "rgba(255, 45, 117, 0)");
  ctx.fillStyle = magGlow;
  ctx.fillRect(0, 0, 512, 256);

  // Faint high-altitude stars
  for (let i = 0; i < 65; i++) {
    const sx = ((i * 97) % 508) + 2;
    const sy = ((i * 53) % 108) + 4;
    ctx.fillStyle = i % 3 === 0 ? "rgba(186,230,253,0.45)" : "rgba(255,255,255,0.3)";
    ctx.fillRect(sx, sy, 1.5, 1.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildGarageStudioEnv(THREE, pmremGenerator) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x04070f);

  // Dark studio room enclosure so dark glossy car surfaces retain dramatic contrast
  const roomGeo = new THREE.BoxGeometry(36, 18, 36);
  const roomMat = new THREE.MeshBasicMaterial({ color: 0x070b14, side: THREE.BackSide });
  const roomMesh = new THREE.Mesh(roomGeo, roomMat);
  roomMesh.position.y = 6;
  envScene.add(roomMesh);

  // Overhead horizontal LED softbox strip arrays (#E0F7FF HDR intensity)
  // Positioned so long, razor-sharp crisp white/cyan specular ribbons streak across the hood, roof, fenders & windshield!
  const ledStripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(4.4, 5.1, 5.6),
    side: THREE.DoubleSide,
  });
  const ledSpecs = [
    [0, 8.6, 0, 2.3, 18.0, Math.PI * 0.5, 0],
    [-4.8, 7.6, 0, 1.7, 16.5, Math.PI * 0.5, 0.28],
    [4.8, 7.6, 0, 1.7, 16.5, Math.PI * 0.5, -0.28],
    [0, 6.2, 8.5, 14.0, 1.1, 0.35, 0],
  ];
  for (let i = 0; i < ledSpecs.length; i++) {
    const [x, y, z, w, h, rx, rz] = ledSpecs[i];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), ledStripMat);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, rz);
    envScene.add(m);
  }

  // Side horizontal cyan accent ribbons for clean flank reflection lines
  const sideCyanMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.55, 2.8, 3.4),
    side: THREE.DoubleSide,
  });
  const sideLeft = new THREE.Mesh(new THREE.PlaneGeometry(18, 0.75), sideCyanMat);
  sideLeft.position.set(-13.5, 2.8, 0);
  sideLeft.rotation.y = Math.PI * 0.5;
  envScene.add(sideLeft);
  const sideRight = new THREE.Mesh(new THREE.PlaneGeometry(18, 0.75), sideCyanMat);
  sideRight.position.set(13.5, 2.8, 0);
  sideRight.rotation.y = -Math.PI * 0.5;
  envScene.add(sideRight);

  // Warm amber / magenta rim reflector card behind the car
  const rimAmberMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.6, 1.55, 0.75),
    side: THREE.DoubleSide,
  });
  const rimAmber = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.4), rimAmberMat);
  rimAmber.position.set(-5.5, 3.8, -12.5);
  rimAmber.lookAt(0, 0.8, 0);
  envScene.add(rimAmber);

  const rimMagMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.4, 0.45, 1.85),
    side: THREE.DoubleSide,
  });
  const rimMag = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 2.2), rimMagMat);
  rimMag.position.set(6.0, 3.2, -12.2);
  rimMag.lookAt(0, 0.8, 0);
  envScene.add(rimMag);

  // Subtle floor bounce strip matching cyan turntable perimeter ring
  const floorRing = new THREE.Mesh(
    new THREE.RingGeometry(4.2, 5.0, 48),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 1.9, 2.3), side: THREE.DoubleSide })
  );
  floorRing.rotation.x = -Math.PI * 0.5;
  floorRing.position.y = -0.2;
  envScene.add(floorRing);

  const rt = pmremGenerator.fromScene(envScene, 0.025);
  roomGeo.dispose();
  roomMat.dispose();
  return rt;
}

export function createGarageShowroom(THREE, pbr, renderer, pmremGenerator, isSoftwareGl) {
  const root = new THREE.Group();
  root.name = "ApexGarageShowroom";
  root.visible = false;

  const envRT = buildGarageStudioEnv(THREE, pmremGenerator);
  const envTexture = envRT.texture;
  const turntableY = 0.16;

  // =========================================================================
  // 1. DARK WET REFLECTIVE CONCRETE FLOOR + ROTATING 4.5m METALLIC TURNTABLE
  // =========================================================================
  const floorMat = new THREE.MeshPhysicalMaterial({
    color: 0xa4b0be,
    map: pbr.garageFloorAlbedo,
    normalMap: pbr.garageFloorNormal,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughnessMap: pbr.garageFloorRoughness,
    roughness: 0.28,
    metalness: 0.36,
    clearcoat: 0.38,
    clearcoatRoughness: 0.24,
    clearcoatRoughnessMap: pbr.garageFloorRoughness,
    envMapIntensity: 0.95,
  });
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), floorMat);
  floorMesh.rotation.x = -Math.PI * 0.5;
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = true;
  root.add(floorMesh);

  // Elongated specular shimmer streaks on wet concrete directly below the overhead LED panels
  const streakTex = makeFloorStreakTexture(THREE);
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTex,
    color: 0xe0f7ff,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const streakXs = [-5.2, 0, 5.2];
  for (let i = 0; i < streakXs.length; i++) {
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 17.5), streakMat);
    sm.rotation.x = -Math.PI * 0.5;
    sm.position.set(streakXs[i], 0.008, 0.5);
    root.add(sm);
  }

  // Outer stationary beveled turntable pit curb ring
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x11151d,
    roughness: 0.56,
    metalness: 0.80,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    envMapIntensity: 1.35,
  });
  const matteBlackSteelMat = new THREE.MeshStandardMaterial({
    color: 0x0d1016,
    roughness: 0.68,
    metalness: 0.72,
    envMapIntensity: 1.1,
  });
  const concretePillarMat = new THREE.MeshStandardMaterial({
    color: 0x353c48,
    map: pbr.shoulderAlbedo,
    normalMap: pbr.shoulderNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: pbr.shoulderRoughness,
    roughness: 0.86,
    metalness: 0.08,
    envMapIntensity: 0.7,
  });
  const ductSteelMat = new THREE.MeshStandardMaterial({
    color: 0x262d39,
    roughness: 0.42,
    metalness: 0.78,
    normalMap: pbr.brushedMetalNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    envMapIntensity: 1.4,
  });

  const outerBezel = new THREE.Mesh(new THREE.CylinderGeometry(4.68, 4.98, 0.13, 64), darkSteelMat);
  outerBezel.position.y = 0.065;
  outerBezel.receiveShadow = true;
  root.add(outerBezel);

  // Rotating circular metallic turntable platform (radius: 4.5m)
  const turntableGroup = new THREE.Group();
  turntableGroup.position.y = 0;
  root.add(turntableGroup);

  const turntableMat = new THREE.MeshPhysicalMaterial({
    color: 0x6f7a8a,
    map: pbr.turntableAlbedo,
    normalMap: pbr.turntableNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughnessMap: pbr.turntableRoughness,
    roughness: 0.42,
    metalness: 0.74,
    clearcoat: 0.18,
    clearcoatRoughness: 0.34,
    envMapIntensity: 0.95,
  });
  const turntableDeck = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.58, turntableY, 64), turntableMat);
  turntableDeck.position.y = turntableY * 0.5;
  turntableDeck.receiveShadow = true;
  turntableGroup.add(turntableDeck);

  // Recessed machined inner trim ring & center hub plate (offset >= 0.015 to avoid Z-fighting)
  const innerTrimRing = new THREE.Mesh(new THREE.RingGeometry(3.52, 3.66, 64), darkSteelMat);
  innerTrimRing.rotation.x = -Math.PI * 0.5;
  innerTrimRing.position.y = turntableY + 0.008;
  turntableGroup.add(innerTrimRing);

  // Instanced mechanical perimeter clamp lugs (24 around bezel)
  const lugGeo = new THREE.BoxGeometry(0.16, 0.055, 0.28);
  const lugInst = new THREE.InstancedMesh(lugGeo, ductSteelMat, 24);
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);
  const _yAxis = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    _p.set(Math.sin(a) * 4.76, 0.125, Math.cos(a) * 4.76);
    _q.setFromAxisAngle(_yAxis, a);
    _m.compose(_p, _q, _s);
    lugInst.setMatrixAt(i, _m);
  }
  lugInst.instanceMatrix.needsUpdate = true;
  lugInst.computeBoundingSphere();
  root.add(lugInst);

  // Glowing Electric Cyan LED Perimeter Ring under the car (radius 4.52m)
  const cyanLedMat = new THREE.MeshStandardMaterial({
    color: 0x05222c,
    emissive: 0x00e5ff,
    emissiveIntensity: 1.05,
    roughness: 0.24,
    metalness: 0.05,
  });
  const ledPerimeterRing = new THREE.Mesh(new THREE.TorusGeometry(4.53, 0.062, 16, 96), cyanLedMat);
  ledPerimeterRing.rotation.x = Math.PI * 0.5;
  ledPerimeterRing.position.y = turntableY + 0.004;
  root.add(ledPerimeterRing);

  // Soft additive cyan floor spill ring radiating onto the wet concrete floor
  const cyanSpillTex = makeRadialGlowTexture(THREE, "rgba(0, 240, 255, 0.78)", "rgba(0, 190, 255, 0.26)");
  const cyanSpillMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(12.4, 12.4),
    new THREE.MeshBasicMaterial({
      map: cyanSpillTex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  cyanSpillMesh.rotation.x = -Math.PI * 0.5;
  cyanSpillMesh.position.y = 0.014;
  root.add(cyanSpillMesh);

  // Grounded contact shadow right under the hero car on the turntable deck
  const carContactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 5.6),
    new THREE.MeshBasicMaterial({
      map: pbr.contactShadow,
      color: 0x000000,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    })
  );
  carContactShadow.rotation.x = -Math.PI * 0.5;
  carContactShadow.position.y = turntableY + 0.012;
  turntableGroup.add(carContactShadow);

  // =========================================================================
  // 2. CEILING & WALLS: MATTE-BLACK STEEL TRUSSES, PILLARS, DUCTS & LED ARRAYS
  // =========================================================================
  // Ceiling dark deck slab
  const ceilingSlab = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), matteBlackSteelMat);
  ceilingSlab.rotation.x = Math.PI * 0.5;
  ceilingSlab.position.set(0, 9.2, 0.5);
  root.add(ceilingSlab);

  // Left, right, and front dark industrial walls (rear is floor-to-ceiling panoramic glass!)
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x131720,
    roughness: 0.78,
    metalness: 0.25,
    normalMap: pbr.metalDeckNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    envMapIntensity: 0.9,
  });
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(32, 9.4), wallMat);
  leftWall.rotation.y = Math.PI * 0.5;
  leftWall.position.set(-15.5, 4.7, 1.0);
  root.add(leftWall);

  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(32, 9.4), wallMat);
  rightWall.rotation.y = -Math.PI * 0.5;
  rightWall.position.set(15.5, 4.7, 1.0);
  root.add(rightWall);

  const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(32, 9.4), wallMat);
  frontWall.rotation.y = Math.PI;
  frontWall.position.set(0, 4.7, 16.5);
  root.add(frontWall);

  // Horizontal side-wall subtle cyan architectural LED accent strips
  const sideBarGeo = new THREE.BoxGeometry(0.08, 0.14, 24.0);
  const sideBarMat = new THREE.MeshStandardMaterial({
    color: 0x0b222d,
    emissive: 0x00d9ff,
    emissiveIntensity: 0.95,
    roughness: 0.24,
  });
  for (const sx of [-15.3, 15.3]) {
    const bar = new THREE.Mesh(sideBarGeo, sideBarMat);
    bar.position.set(sx, 2.75, 0.5);
    root.add(bar);
  }

  // 5 Full-Span Industrial Matte-Black Steel Roof Trusses (Warren web bracing via InstancedMesh)
  const trussZs = [-11.5, -5.75, 0, 5.75, 11.5];
  const chordGeo = new THREE.BoxGeometry(31.0, 0.24, 0.28);
  const purlinGeo = new THREE.BoxGeometry(0.18, 0.20, 30.0);
  const strutGeo = new THREE.BoxGeometry(0.11, 1.65, 0.11);

  for (let i = 0; i < trussZs.length; i++) {
    const tz = trussZs[i];
    const topChord = new THREE.Mesh(chordGeo, matteBlackSteelMat);
    topChord.position.set(0, 8.75, tz);
    root.add(topChord);
    const botChord = new THREE.Mesh(chordGeo, matteBlackSteelMat);
    botChord.position.set(0, 7.45, tz);
    root.add(botChord);
  }
  for (const px of [-10.5, -5.25, 0, 5.25, 10.5]) {
    const purlin = new THREE.Mesh(purlinGeo, matteBlackSteelMat);
    purlin.position.set(px, 8.95, 0.5);
    root.add(purlin);
  }

  // Diagonal truss web struts (14 bays x 5 trusses = 70 struts in a single InstancedMesh)
  const strutsPerTruss = 14;
  const strutInst = new THREE.InstancedMesh(strutGeo, matteBlackSteelMat, trussZs.length * strutsPerTruss);
  const _zAxis = new THREE.Vector3(0, 0, 1);
  let sIdx = 0;
  for (let ti = 0; ti < trussZs.length; ti++) {
    const tz = trussZs[ti];
    for (let bi = 0; bi < strutsPerTruss; bi++) {
      const bx = -13.0 + bi * 2.0;
      const tilt = (bi % 2 === 0 ? 1 : -1) * 0.58;
      _p.set(bx, 8.10, tz);
      _q.setFromAxisAngle(_zAxis, tilt);
      _m.compose(_p, _q, _s);
      strutInst.setMatrixAt(sIdx++, _m);
    }
  }
  strutInst.instanceMatrix.needsUpdate = true;
  strutInst.computeBoundingSphere();
  root.add(strutInst);

  // 8 Composite Reinforced Concrete Pillars along left & right walls (steel plinth + concrete shaft + steel capital + vertical strip)
  const pillarBaseGeo = new THREE.BoxGeometry(1.18, 0.48, 1.18);
  const pillarShaftGeo = new THREE.BoxGeometry(0.92, 8.2, 0.92);
  const pillarCapGeo = new THREE.BoxGeometry(1.24, 0.42, 1.24);
  const pillarStripGeo = new THREE.BoxGeometry(0.05, 5.2, 0.08);
  const pillarStripMat = new THREE.MeshStandardMaterial({
    color: 0x0b222d,
    emissive: 0x00d4ff,
    emissiveIntensity: 0.9,
    roughness: 0.24,
  });

  const pillarZs = [-11.5, -4.0, 3.8, 11.5];
  for (const px of [-14.6, 14.6]) {
    const inward = px < 0 ? 0.47 : -0.47;
    for (let i = 0; i < pillarZs.length; i++) {
      const pz = pillarZs[i];
      const col = new THREE.Group();
      col.position.set(px, 0, pz);

      const base = new THREE.Mesh(pillarBaseGeo, darkSteelMat);
      base.position.y = 0.24;
      col.add(base);

      const shaft = new THREE.Mesh(pillarShaftGeo, concretePillarMat);
      shaft.position.y = 4.58;
      col.add(shaft);

      const cap = new THREE.Mesh(pillarCapGeo, darkSteelMat);
      cap.position.y = 8.85;
      col.add(cap);

      const strip = new THREE.Mesh(pillarStripGeo, pillarStripMat);
      strip.position.set(inward, 3.6, 0);
      col.add(strip);

      root.add(col);
    }
  }

  // Industrial Ventilation Ducts (twin overhead cylindrical spiral HVAC ducts + collar flanges + hanger straps)
  const mainDuctGeo = new THREE.CylinderGeometry(0.46, 0.46, 28.5, 18);
  const collarGeo = new THREE.TorusGeometry(0.49, 0.045, 8, 20);
  const hangerGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.9, 6);
  const rectDuctGeo = new THREE.BoxGeometry(0.95, 0.62, 26.0);

  for (const dx of [-9.4, 9.4]) {
    const duct = new THREE.Mesh(mainDuctGeo, ductSteelMat);
    duct.rotation.x = Math.PI * 0.5;
    duct.position.set(dx, 6.85, 0.5);
    root.add(duct);

    for (let z = -11.0; z <= 12.0; z += 4.6) {
      const collar = new THREE.Mesh(collarGeo, matteBlackSteelMat);
      collar.position.set(dx, 6.85, z);
      root.add(collar);

      const rod = new THREE.Mesh(hangerGeo, matteBlackSteelMat);
      rod.position.set(dx, 8.0, z);
      root.add(rod);
    }
  }
  for (const rx of [-13.6, 13.6]) {
    const rDuct = new THREE.Mesh(rectDuctGeo, ductSteelMat);
    rDuct.position.set(rx, 6.45, 0.5);
    root.add(rDuct);
  }

  // Huge Glowing Horizontal LED Light-Panel Arrays Suspended Overhead (emissive: #E0F7FF, bloom-safe HDR)
  const ledPanelMat = new THREE.MeshStandardMaterial({
    color: 0x0f1a24,
    emissive: 0xE0F7FF,
    emissiveIntensity: 0.92,
    roughness: 0.22,
    metalness: 0.04,
  });
  const cableGeo = new THREE.CylinderGeometry(0.018, 0.018, 3.6, 6);

  function buildSuspendedLedBank(x, y, z, width, length, tiltZ) {
    const bank = new THREE.Group();
    bank.position.set(x, y, z);
    bank.rotation.z = tiltZ;

    // Anodized matte-black housing frame
    const frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.24, 0.14, length + 0.24), matteBlackSteelMat);
    frame.position.y = 0.04;
    bank.add(frame);

    // Side edge chamfer rail
    const railL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.18, length + 0.26), darkSteelMat);
    railL.position.set(-(width * 0.5 + 0.08), 0.02, 0);
    bank.add(railL);
    const railR = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.18, length + 0.26), darkSteelMat);
    railR.position.set(width * 0.5 + 0.08, 0.02, 0);
    bank.add(railR);

    // Glowing horizontal diffuser panel facing down toward the supercar
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, length), ledPanelMat);
    panel.rotation.x = Math.PI * 0.5;
    panel.position.y = -0.036;
    bank.add(panel);

    // Subtle dark louver crossbars breaking up the softbox like real automotive photography light rigs
    const louverGeo = new THREE.BoxGeometry(width + 0.04, 0.04, 0.07);
    for (let lz = -length * 0.36; lz <= length * 0.38; lz += length * 0.18) {
      const lv = new THREE.Mesh(louverGeo, matteBlackSteelMat);
      lv.position.set(0, -0.048, lz);
      bank.add(lv);
    }

    // 4 steel suspension cables up to the ceiling trusses
    for (const cx of [-width * 0.42, width * 0.42]) {
      for (const cz of [-length * 0.40, length * 0.40]) {
        const cable = new THREE.Mesh(cableGeo, darkSteelMat);
        cable.position.set(cx, 1.85, cz);
        bank.add(cable);
      }
    }
    root.add(bank);
  }

  // Center main overhead softbox + two angled flanking LED light-panel arrays (framed prominently above the car)
  buildSuspendedLedBank(0, 4.72, 0, 2.35, 11.8, 0);
  buildSuspendedLedBank(-4.55, 4.35, 0, 1.65, 10.6, 0.24);
  buildSuspendedLedBank(4.55, 4.35, 0, 1.65, 10.6, -0.24);

  // Grounded Industrial Garage Bay Props (far side bays, flush at y = 0, never obstructing camera)
  const toolChestRedMat = new THREE.MeshStandardMaterial({ color: 0x8f182c, roughness: 0.34, metalness: 0.65 });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x161920,
    map: pbr.tireAlbedo,
    normalMap: pbr.tireNormal,
    roughness: 0.85,
    metalness: 0.05,
  });

  // Left bay rolling diagnostic cabinet + tool chest
  const leftBay = new THREE.Group();
  leftBay.position.set(-12.6, 0, -4.5);
  leftBay.rotation.y = Math.PI * 0.5;
  const chestBody = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.15, 0.78), toolChestRedMat);
  chestBody.position.y = 0.65;
  leftBay.add(chestBody);
  const chestTop = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.08, 0.84), ductSteelMat);
  chestTop.position.y = 1.25;
  leftBay.add(chestTop);
  for (let d = 0; d < 4; d++) {
    const pull = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.05), ductSteelMat);
    pull.position.set(0, 0.34 + d * 0.24, 0.40);
    leftBay.add(pull);
  }
  root.add(leftBay);

  // Right bay spare racing wheel rack (grounded flush at y = 0)
  const rightBay = new THREE.Group();
  rightBay.position.set(12.8, 0, -3.5);
  rightBay.rotation.y = -Math.PI * 0.5;
  const rackPostGeo = new THREE.BoxGeometry(0.08, 2.1, 0.08);
  for (const rx of [-1.25, 1.25]) {
    for (const rz of [-0.35, 0.35]) {
      const post = new THREE.Mesh(rackPostGeo, matteBlackSteelMat);
      post.position.set(rx, 1.05, rz);
      rightBay.add(post);
    }
  }
  const rackBar = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.08, 0.76), darkSteelMat);
  rackBar.position.y = 0.55;
  rightBay.add(rackBar);
  const rackBar2 = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.08, 0.76), darkSteelMat);
  rackBar2.position.y = 1.45;
  rightBay.add(rackBar2);
  const spareWheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 18);
  for (let wi = 0; wi < 4; wi++) {
    const wh = new THREE.Mesh(spareWheelGeo, tireMat);
    wh.rotation.z = Math.PI * 0.5;
    wh.position.set(-0.78 + wi * 0.52, 0.94, 0);
    rightBay.add(wh);
  }
  root.add(rightBay);

  // =========================================================================
  // 3. FLOOR-TO-CEILING PANORAMIC GLASS WINDOWS & MISTY MIDNIGHT CITY SKYLINE
  // =========================================================================
  const windowZ = -14.2;
  const windowWidth = 30.8;
  const windowHeight = 8.6;

  // Heavy architectural steel window mullions & transoms
  const mullionGeo = new THREE.BoxGeometry(0.24, windowHeight + 0.4, 0.32);
  for (let mx = -15.0; mx <= 15.1; mx += 3.75) {
    const mul = new THREE.Mesh(mullionGeo, matteBlackSteelMat);
    mul.position.set(mx, windowHeight * 0.5, windowZ);
    root.add(mul);
  }
  const transomGeo = new THREE.BoxGeometry(windowWidth, 0.20, 0.30);
  for (const ty of [0.15, 3.05, 6.0, 8.65]) {
    const tr = new THREE.Mesh(transomGeo, matteBlackSteelMat);
    tr.position.set(0, ty, windowZ);
    root.add(tr);
  }

  // Floor-to-ceiling tinted architectural glass wall
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0c1b30,
    roughness: 0.06,
    metalness: 0.14,
    transparent: true,
    opacity: 0.20,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.9,
    depthWrite: false,
  });
  const glassPane = new THREE.Mesh(new THREE.PlaneGeometry(windowWidth - 0.3, windowHeight - 0.3), glassMat);
  glassPane.position.set(0, windowHeight * 0.5, windowZ + 0.04);
  glassPane.renderOrder = 3;
  root.add(glassPane);

  // Midnight sky dome backdrop outside the glass windows
  const backdropTex = makeNightSkyBackdropTexture(THREE);
  const backdropMat = new THREE.MeshBasicMaterial({
    map: backdropTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const backdropCyl = new THREE.Mesh(new THREE.CylinderGeometry(165, 165, 115, 32, 1, true), backdropMat);
  backdropCyl.position.set(0, 32, -14);
  backdropCyl.renderOrder = -20;
  root.add(backdropCyl);

  // Distant midnight wet urban terrace / river reflection deck outside the glass
  const outsideDeck = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 160),
    new THREE.MeshStandardMaterial({
      color: 0x060a14,
      roughness: 0.25,
      metalness: 0.5,
      envMapIntensity: 0.8,
    })
  );
  outsideDeck.rotation.x = -Math.PI * 0.5;
  outsideDeck.position.set(0, -14.0, -88);
  root.add(outsideDeck);

  // Multi-Tier Misty Midnight City Skyline (40 skyscrapers with emissive neon window facades + rooftop neon beacons)
  const skylineGroup = new THREE.Group();
  root.add(skylineGroup);

  const towerMat = new THREE.MeshStandardMaterial({
    color: 0x0a101d,
    emissive: 0xffffff,
    emissiveMap: pbr.garageCityEmissive,
    emissiveIntensity: 1.15,
    roughness: 0.35,
    metalness: 0.65,
  });
  const neonCrownCyan = new THREE.MeshBasicMaterial({ color: 0x00f0ff, fog: true });
  const neonCrownMagenta = new THREE.MeshBasicMaterial({ color: 0xff247a, fog: true });
  const neonCrownAmber = new THREE.MeshBasicMaterial({ color: 0xff9b38, fog: true });
  const crownMats = [neonCrownCyan, neonCrownMagenta, neonCrownAmber];

  // Deterministic architectural skyline layout spanning wide across the panoramic windows
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  const spireGeo = new THREE.CylinderGeometry(0.06, 0.14, 1, 6);

  for (let i = 0; i < 40; i++) {
    const t = i / 39;
    const angle = (t - 0.5) * Math.PI * 0.92;
    const row = i % 3;
    const dist = 36 + row * 22 + ((i * 19) % 14);
    const tx = Math.sin(angle) * dist * 1.15;
    const tz = -15 - Math.cos(angle) * dist;
    const tw = 5.0 + ((i * 31) % 7);
    const td = 5.0 + ((i * 23) % 7);
    const th = 22 + ((i * 47) % 44) + (row === 1 ? 12 : 0);

    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.scale.set(tw, th, td);
    tower.position.set(tx, -14 + th * 0.5, tz);
    skylineGroup.add(tower);

    // Neon rooftop crown band & beacon spire on prominent towers
    if (i % 2 === 0) {
      const cMat = crownMats[i % crownMats.length];
      const crown = new THREE.Mesh(towerGeo, cMat);
      crown.scale.set(tw + 0.18, 0.42, td + 0.18);
      crown.position.set(tx, -14 + th - 0.5, tz);
      skylineGroup.add(crown);
    }
    if (i % 4 === 1) {
      const spire = new THREE.Mesh(spireGeo, darkSteelMat);
      spire.scale.set(1, 8 + (i % 6), 1);
      spire.position.set(tx, -14 + th + 4.0, tz);
      skylineGroup.add(spire);
    }
  }

  // Subtle volumetric mist haze plane just outside the panoramic glass windows
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0x0e2240,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mistPlane = new THREE.Mesh(new THREE.PlaneGeometry(110, 26), mistMat);
  mistPlane.position.set(0, 4.5, -24.5);
  mistPlane.renderOrder = 1;
  root.add(mistPlane);

  // =========================================================================
  // 4. HIGH-CONTRAST THREE-POINT AUTOMOTIVE STUDIO LIGHTING + NEON UNDERGLOW
  // =========================================================================
  const lightsGroup = new THREE.Group();
  root.add(lightsGroup);

  // Key Light: Cool cyan-white overhead studio softbox directional key (calibrated per preset)
  const keyLight = new THREE.DirectionalLight(0xe0f7ff, 1.8);
  keyLight.position.set(3.4, 9.2, 5.2);
  keyLight.target.position.set(0, 0.5, 0);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 1.0;
  keyLight.shadow.camera.far = 26.0;
  keyLight.shadow.camera.left = -8.5;
  keyLight.shadow.camera.right = 8.5;
  keyLight.shadow.camera.top = 8.5;
  keyLight.shadow.camera.bottom = -8.5;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.022;
  keyLight.shadow.radius = 2.0;
  lightsGroup.add(keyLight, keyLight.target);

  // Secondary Rim Backlight: Warm amber directional rim (MID subtle, HIGH full, LOW disabled)
  const rimAmberLight = new THREE.DirectionalLight(0xff7b3a, 0.0);
  rimAmberLight.position.set(-7.5, 2.8, -8.5);
  rimAmberLight.target.position.set(0, 0.85, 0);
  lightsGroup.add(rimAmberLight, rimAmberLight.target);

  // HIGH-only Secondary Accent PointLights: Overhead LED strip pools, Magenta Rim, Cyan Quarter Fill & Chassis Underglow
  const overheadStripLightA = new THREE.PointLight(0xe0f7ff, 0, 15.0, 2.0);
  overheadStripLightA.position.set(-3.2, 4.1, 1.5);
  const overheadStripLightB = new THREE.PointLight(0xe0f7ff, 0, 15.0, 2.0);
  overheadStripLightB.position.set(3.2, 4.1, -1.5);

  const rimMagentaLight = new THREE.PointLight(0xff1474, 0, 16.0, 2.0);
  rimMagentaLight.position.set(5.4, 2.15, -5.4);

  const cyanFillLight = new THREE.PointLight(0x00e5ff, 0, 16.0, 2.0);
  cyanFillLight.position.set(-5.8, 1.65, 5.0);

  const chassisUnderglowLight = new THREE.PointLight(0x00f0ff, 0, 6.0, 2.0);
  chassisUnderglowLight.position.set(0, 0.26, 0);

  const accentPointLights = [
    overheadStripLightA,
    overheadStripLightB,
    rimMagentaLight,
    cyanFillLight,
    chassisUnderglowLight,
  ];
  lightsGroup.add(...accentPointLights);

  let activePresetId = isSoftwareGl ? "low" : "medium";
  let emissiveScale = 1.0;
  let accentLightsEnabled = false;

  function applyGraphicsPreset(config) {
    if (!config) return;
    activePresetId = config.id;
    emissiveScale = config.emissiveScale || 1.0;
    accentLightsEnabled = Boolean(config.accentPointLights);

    // Primary DirectionalLight calibrated per preset (1.6 LOW / 1.8 MID / 2.0 HIGH)
    keyLight.intensity = config.directionalIntensity;
    keyLight.castShadow = Boolean(config.shadowsEnabled);
    if (config.shadowsEnabled && config.shadowMapSize > 0) {
      if (keyLight.shadow.mapSize.x !== config.shadowMapSize) {
        keyLight.shadow.mapSize.set(config.shadowMapSize, config.shadowMapSize);
        if (keyLight.shadow.map) {
          keyLight.shadow.map.dispose();
          keyLight.shadow.map = null;
        }
      }
      keyLight.shadow.bias = config.shadowBias;
      keyLight.shadow.radius = config.shadowRadius;
      keyLight.shadow.camera.updateProjectionMatrix();
    }

    // Keep LOW strictly at 1 primary DirectionalLight; add gentle rim on MID & richer rim on HIGH
    rimAmberLight.visible = config.id !== "low";
    rimAmberLight.intensity = config.id === "high" ? 0.7 : config.id === "medium" ? 0.35 : 0;

    // Secondary rim/accent PointLights strictly enabled on HIGH only (calibrated for HDR + UnrealBloomPass)
    overheadStripLightA.visible = accentLightsEnabled;
    overheadStripLightB.visible = accentLightsEnabled;
    rimMagentaLight.visible = accentLightsEnabled;
    cyanFillLight.visible = accentLightsEnabled;
    chassisUnderglowLight.visible = accentLightsEnabled;

    overheadStripLightA.intensity = accentLightsEnabled ? 2.2 : 0;
    overheadStripLightB.intensity = accentLightsEnabled ? 2.2 : 0;
    rimMagentaLight.intensity = accentLightsEnabled ? 3.8 : 0;
    cyanFillLight.intensity = accentLightsEnabled ? 3.0 : 0;
    if (!accentLightsEnabled) {
      chassisUnderglowLight.intensity = 0;
    }

    // Compensate emissive neon/LED strips on LOW when bloom is disabled
    ledPanelMat.emissiveIntensity = 0.92 * emissiveScale;
    sideBarMat.emissiveIntensity = 0.95 * emissiveScale;
    pillarStripMat.emissiveIntensity = 0.9 * emissiveScale;
    cyanLedMat.emissiveIntensity = 1.05 * emissiveScale;
  }

  // =========================================================================
  // 5. INTERACTIVE TURNTABLE CAMERA STATE & UPDATE
  // =========================================================================
  const camState = createTurntableCameraState();
  const fogColor = new THREE.Color(0x060b16);

  function setVisible(visible) {
    root.visible = visible;
    lightsGroup.visible = visible;
  }

  function update(dt, elapsedSec, underglowHex) {
    const pose = stepTurntableCamera(camState, dt);
    turntableGroup.rotation.y = pose.turntableAngle;

    // Subtle organic breathing on the cyan perimeter ring & floor spill
    const pulse = 1.0 + Math.sin(elapsedSec * 2.2) * 0.06;
    cyanLedMat.emissiveIntensity = 1.05 * emissiveScale * pulse;
    cyanSpillMesh.material.opacity = 0.36 + Math.sin(elapsedSec * 2.2) * 0.04;

    if (!accentLightsEnabled || underglowHex === "off") {
      chassisUnderglowLight.intensity = 0;
    } else {
      chassisUnderglowLight.color.set(underglowHex || "#00f0ff");
      chassisUnderglowLight.intensity = 1.8 + Math.sin(elapsedSec * 3.0) * 0.25;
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
    fogDensity: 0.0112,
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
