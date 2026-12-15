// Apex Horizon — 6-DOF Rigid-Body Vehicle Physics Engine (Fixed 120Hz, 4-Wheel Raycast Suspension, Pacejka Friction Circle, 7-Speed Sequential Gearbox)
(function () {
  "use strict";

  const FIXED_DT = 1 / 120;
  const MAX_FRAME_DT = 0.05;
  const DEFAULT_CHASSIS_MASS_KG = 1380;
  const CG_HEIGHT_M = 0.46;
  const WHEELBASE_M = 2.68;
  const TRACK_WIDTH_M = 1.64;
  const WHEEL_RADIUS_M = 0.34;
  const AIR_GRAVITY_MPS2 = 14.5;
  const AIR_DENSITY_RHO = 1.225;
  const NITRO_FLAT_BOOST_KMH = 30.0;
  const NITRO_FLAT_BOOST_MPS = NITRO_FLAT_BOOST_KMH / 3.6;
  const MAX_NORMAL_TOP_KMH = 400.0;
  const MAX_NORMAL_TOP_MPS = MAX_NORMAL_TOP_KMH / 3.6;
  const MAX_NITRO_TOP_KMH = 430.0;
  const MAX_NITRO_TOP_MPS = MAX_NITRO_TOP_KMH / 3.6;
  const TARGET_SHOCKWAVE_TOP_KMH = 430.0;
  const TARGET_SHOCKWAVE_TOP_MPS = TARGET_SHOCKWAVE_TOP_KMH / 3.6;
  const GEARBOX_SPEED_SCALE = 384.0 / 246.0;

  const ROSTER_SPEED_LADDER = {
    "dodge-dart-gt": { baseKmh: 205, maxKmh: 245 },
    "audi-r8-v10": { baseKmh: 250, maxKmh: 295 },
    "corvette-c7-z06": { baseKmh: 275, maxKmh: 318 },
    "porsche-911-gt3rs": { baseKmh: 282, maxKmh: 325 },
    "nissan-gtr-r35": { baseKmh: 298, maxKmh: 342 },
    "mclaren-p1": { baseKmh: 322, maxKmh: 366 },
    "ferrari-laferrari": { baseKmh: 330, maxKmh: 374 },
    "lamborghini-veneno": { baseKmh: 338, maxKmh: 382 },
    "fenyr-supersport": { baseKmh: 346, maxKmh: 391 },
    "bugatti-bolide": { baseKmh: 355, maxKmh: 400 },
    "touge-rx": { baseKmh: 205, maxKmh: 245 },
    "raiden-rally": { baseKmh: 275, maxKmh: 318 },
    "porsche-911": { baseKmh: 282, maxKmh: 325 },
    "apex-v10": { baseKmh: 298, maxKmh: 342 },
    "valkyrie-gt": { baseKmh: 322, maxKmh: 366 },
    "solaris-ev": { baseKmh: 338, maxKmh: 382 },
    "titan-v12": { baseKmh: 355, maxKmh: 400 },
  };

  // 7-Speed Sequential Gearbox & Piecewise Torque Curve Constants
  const GEAR_RATIOS = [3.60, 2.45, 1.82, 1.42, 1.15, 0.96, 0.82];
  const FINAL_DRIVE = 3.45;
  const RPM_IDLE = 1100;
  const RPM_REDLINE = 8800;
  const RPM_UPSHIFT = 8450;
  const RPM_DOWNSHIFT = 4200;

  // Nitro Torque Multipliers (Normal, Standard Nitro, Full Shockwave Nitro)
  const NITRO_MULT = {
    NONE: 1.0,
    STANDARD: 1.28,
    SHOCKWAVE: 1.55,
  };

  // Surface Tire Peak Grip Multipliers
  const SURFACE_MU = {
    DRY_ASPHALT: 1.35,
    WET_ASPHALT: 1.08,
    OFF_ROAD: 0.78,
  };

  // Pre-allocated wheel geometry layout [FL, FR, RL, RR] (W = 1.64m, L = 2.68m)
  const WHEEL_OFFSETS_X = [-0.82, 0.82, -0.82, 0.82];
  const WHEEL_OFFSETS_Z = [1.34, 1.34, -1.34, -1.34];

  // Lightweight zero-allocation vector/quaternion/matrix fallbacks (upgraded to real THREE.* via bindThree)
  function makeVec3(x, y, z) {
    return {
      x: x || 0,
      y: y || 0,
      z: z || 0,
      set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    };
  }
  function makeQuat() {
    return {
      x: 0, y: 0, z: 0, w: 1,
      set(nx, ny, nz, nw) { this.x = nx; this.y = ny; this.z = nz; this.w = nw; return this; },
    };
  }
  function makeMat3() {
    return { elements: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]) };
  }

  // Pre-allocated scratch pool outside stepPlayerVehicle (ZERO allocations inside hot step loop)
  const SCRATCH = {
    threeBound: false,
    vOrigin: makeVec3(0, 0, 0),
    vDir: makeVec3(0, -1, 0),
    vRight: makeVec3(1, 0, 0),
    vUp: makeVec3(0, 1, 0),
    vFwd: makeVec3(0, 0, 1),
    vForce: makeVec3(0, 0, 0),
    qPrev: makeQuat(),
    qCurr: makeQuat(),
    mInertia: makeMat3(),
    raycaster: null,
    rayHits: [],
    rampEval: { onRamp: false, heightOffset: 0, surfaceY: 0, slope: 0, rampId: null, isFlatRamp: true, roll: 0, progress: 0 },
    wtOut: { dfzLong: 0, dfzLat: 0, frontN: 0, rearN: 0, leftN: 0, rightN: 0 },
    aeroOut: { dragN: 0, downforceN: 0 },
    tireOut: { fLong: 0, fLat: 0, mu: 1.35, slip: 0, clamped: false },
    torqueOut: { torqueNm: 0, revLimited: false },
    longState: {
      vf: 0, rpm: 1100, gear: 1, shiftCutTimer: 0, airborne: false, launchArmed: false,
      launchBoostTimer: 0, driftExitBoost: 0, draftFactor: 0, nitroSpool: 0,
      nitroTier: 0, transmission: "auto", manualGear: 1, surfaceMu: 1.35, downforceN: 0,
    },
    longCtrl: { throttle: 0, brake: 0, nitro: false, nitroShockwave: false },
    longEnv: {
      dt: FIXED_DT, isRain: false, slopeSin: 0, engScale: 1, effGearRatio: 1,
      aeroTopScale: 1, aeroDragScale: 1, tireTractionBonus: 1, brakeScale: 1,
      nitroUpgScale: 1, nitroPower: 1, effectiveMaxMps: 298 / 3.6, accelNorm: 0,
    },
    longOut: { vf: 0, driveAcc: 0, brakeAcc: 0, dragAcc: 0, downforceN: 0, maxSpeedMps: 0 },
  };

  let _raycastSurfaces = [];

  function bindThree(THREE) {
    if (!THREE) return false;
    SCRATCH.vOrigin = new THREE.Vector3();
    SCRATCH.vDir = new THREE.Vector3(0, -1, 0);
    SCRATCH.vRight = new THREE.Vector3(1, 0, 0);
    SCRATCH.vUp = new THREE.Vector3(0, 1, 0);
    SCRATCH.vFwd = new THREE.Vector3(0, 0, 1);
    SCRATCH.vForce = new THREE.Vector3();
    SCRATCH.qPrev = new THREE.Quaternion();
    SCRATCH.qCurr = new THREE.Quaternion();
    SCRATCH.mInertia = new THREE.Matrix3();
    SCRATCH.raycaster = new THREE.Raycaster();
    SCRATCH.raycaster.near = 0.0;
    SCRATCH.raycaster.far = 2.4;
    SCRATCH.threeBound = true;
    return true;
  }

  function setRaycastSurfaces(meshes) {
    _raycastSurfaces = Array.isArray(meshes) ? meshes : [];
    return _raycastSurfaces.length;
  }

  function getRaycastSurfaceCount() {
    return _raycastSurfaces.length;
  }

  function pacejkaLateral(slipRad, peakForce) {
    return peakForce * Math.sin(1.42 * Math.atan(7.2 * slipRad));
  }

  // Pacejka Magic Formula (B = stiffness, C = shape, D = peak force, E = curvature)
  function pacejkaMagic(slip, B, C, D, E) {
    const bx = B * slip;
    return D * Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
  }

  // Dynamic Weight Transfer: dFz_long = (m * a_long * h_cg) / L, dFz_lat = (m * a_lat * h_cg) / W
  function computeWeightTransfer(massKg, aLongMps2, aLatMps2, hCg, wheelbase, trackWidth, out) {
    const m = massKg || DEFAULT_CHASSIS_MASS_KG;
    const h = hCg || CG_HEIGHT_M;
    const L = wheelbase || WHEELBASE_M;
    const W = trackWidth || TRACK_WIDTH_M;
    const dfzLong = (m * aLongMps2 * h) / L;
    const dfzLat = (m * aLatMps2 * h) / W;
    const totalN = m * 9.81;
    const frontN = Math.max(totalN * 0.18, Math.min(totalN * 0.82, totalN * 0.48 - dfzLong));
    const rearN = Math.max(totalN * 0.18, totalN - frontN);
    const rightN = Math.max(totalN * 0.18, Math.min(totalN * 0.82, totalN * 0.50 + dfzLat));
    const leftN = Math.max(totalN * 0.18, totalN - rightN);
    const dst = out || { dfzLong: 0, dfzLat: 0, frontN: 0, rearN: 0, leftN: 0, rightN: 0 };
    dst.dfzLong = dfzLong;
    dst.dfzLat = dfzLat;
    dst.frontN = frontN;
    dst.rearN = rearN;
    dst.leftN = leftN;
    dst.rightN = rightN;
    return dst;
  }

  // Aerodynamic Drag (-0.5 * rho * CdA * |v| * v) & Downforce (0.5 * rho * ClA * |v|^2)
  function computeAeroForces(speedMps, cdA, clA, rho, out) {
    const v = Number(speedMps) || 0;
    const airRho = rho || AIR_DENSITY_RHO;
    const dragCoeff = cdA !== undefined ? cdA : 0.62;
    const liftCoeff = clA !== undefined ? clA : 0.92;
    const dragN = -0.5 * airRho * dragCoeff * Math.abs(v) * v;
    const downforceN = 0.5 * airRho * liftCoeff * v * v;
    const dst = out || { dragN: 0, downforceN: 0 };
    dst.dragN = dragN;
    dst.downforceN = downforceN;
    return dst;
  }

  // Pacejka-Inspired Tire Grip & Friction Circle Clamp: sqrt(F_long^2 + F_lat^2) <= mu * F_z
  function computePacejkaFrictionCircle(fLongReq, fLatReq, fz, muPeak, slipAngleRad, slipRatio, out) {
    const peak = muPeak || SURFACE_MU.DRY_ASPHALT;
    const slip = Math.hypot(slipAngleRad || 0, slipRatio || 0);
    const muEff = peak * Math.sin(1.42 * Math.atan(7.4 * Math.max(0.08, slip)));
    const fMax = Math.max(0, peak * Math.max(0, fz || 0));
    const mag = Math.hypot(fLongReq || 0, fLatReq || 0);
    let fLong = fLongReq || 0;
    let fLat = fLatReq || 0;
    let clamped = false;
    if (mag > fMax && mag > 1e-6) {
      const s = fMax / mag;
      fLong *= s;
      fLat *= s;
      clamped = true;
    }
    const dst = out || { fLong: 0, fLat: 0, mu: peak, slip: 0, clamped: false };
    dst.fLong = fLong;
    dst.fLat = fLat;
    dst.mu = Math.min(peak, Math.max(peak * 0.25, Math.abs(muEff)));
    dst.slip = slip;
    dst.clamped = clamped;
    return dst;
  }

  // Piecewise Engine Torque Curve (1,100 to 8,800 RPM) + Rev Limiter (zero-allocation Into variant)
  function sampleEngineTorqueNmInto(spec, rpm, out) {
    const isEv = spec && spec.audioProfile === "ev";
    const peakKw = (spec && spec.powerKw) || 440;
    const redline = (spec && spec.redlineRpm) || (isEv ? 14000 : RPM_REDLINE);
    const clampedRpm = Math.max(RPM_IDLE, Number(rpm) || RPM_IDLE);
    if (isEv) {
      const baseNm = (peakKw * 9550) / 5200;
      const hiTaper = clampedRpm > 5400 ? Math.max(0.42, 1.0 - ((clampedRpm - 5400) / 8600) * 0.56) : 1.0;
      const revLimited = clampedRpm >= redline;
      out.torqueNm = baseNm * hiTaper * (revLimited ? 0.14 : 1.0);
      out.revLimited = revLimited;
      return out;
    }
    const peakNm = (peakKw * 9550) / 6200;
    const x = Math.max(0, Math.min(1.12, (clampedRpm - RPM_IDLE) / Math.max(1000, redline - RPM_IDLE)));
    let curve;
    if (x < 0.28) {
      curve = 0.64 + (x / 0.28) * 0.26; // 1100 -> 3250 RPM strong low-end rise
    } else if (x < 0.68) {
      const mid = (x - 0.28) / 0.40;
      curve = 0.90 + Math.sin(mid * Math.PI) * 0.12; // 3250 -> 6350 RPM peak torque plateau
    } else if (x <= 1.0) {
      const hi = (x - 0.68) / 0.32;
      curve = 0.96 - hi * 0.16; // 6350 -> 8800 RPM high-rev horsepower pull
    } else {
      curve = 0.12;
    }
    const revLimited = clampedRpm >= redline * 0.992;
    out.torqueNm = peakNm * curve * (revLimited ? 0.15 : 1.0);
    out.revLimited = revLimited;
    return out;
  }

  function sampleEngineTorqueNm(spec, rpm) {
    return sampleEngineTorqueNmInto(spec, rpm, { torqueNm: 0, revLimited: false });
  }

  // 7-Speed Sequential Gearbox RPM Calculator (dynamically geared to each car's Vmax + 30 km/h Nitro envelope)
  function computeEngineRpmForGear(speedMps, gearIndex1To7, effGearRatio, refTopMps) {
    const gIdx = Math.max(0, Math.min(GEAR_RATIOS.length - 1, (gearIndex1To7 || 1) - 1));
    const ratio = GEAR_RATIOS[gIdx] * FINAL_DRIVE * (effGearRatio || 1.0);
    const scale = refTopMps && refTopMps > 30
      ? (106.6666667 / refTopMps)
      : GEARBOX_SPEED_SCALE;
    const wheelRpm = ((Math.abs(speedMps || 0) * scale) / (2 * Math.PI * WHEEL_RADIUS_M)) * 60.0;
    return Math.max(RPM_IDLE, Math.min(RPM_REDLINE, wheelRpm * ratio));
  }

  // Speed-Sensitive Steering Lock: 34 deg (0.5934 rad) below 60 km/h -> 9 deg (0.1571 rad) at 350+ km/h
  function computeSpeedSensitiveSteerLock(speedKmh) {
    const v = Math.max(0, Number(speedKmh) || 0);
    const DEG2RAD = Math.PI / 180;
    if (v <= 60.0) return 34.0 * DEG2RAD;
    if (v >= 350.0) return 9.0 * DEG2RAD;
    const t = (v - 60.0) / 290.0;
    const deg = 34.0 - 25.0 * Math.pow(t, 0.72);
    return deg * DEG2RAD;
  }

  // Zero-allocation scratch event object returned by stepPlayerVehicle
  const _stepEvents = {
    speedTrapKmh: 0,
    speedZoneAvgKmh: 0,
    speedZoneStars: 0,
    driftZonePts: 0,
    lapCompletedSec: 0,
    raceFinished: false,
    heavyImpact: false,
    slipstreamPass: false,
    jumpLaunched: false,
    jumpLandedM: 0,
    boardSmashed: null,
    barnFindFound: null,
    launchFired: false,
    boostPadHit: false,
    arenaTargetHit: null,
    megaRampLaunch: false,
    playerWrecked: false,
    wreckRecovered: false,
    npcWrecked: null,
    impactX: 0,
    impactY: 0,
    impactZ: 0,
    impactKmh: 0,
  };

  function writeEulerToQuat(yaw, pitch, roll, out) {
    const cy = Math.cos((yaw || 0) * 0.5);
    const sy = Math.sin((yaw || 0) * 0.5);
    const cp = Math.cos((pitch || 0) * 0.5);
    const sp = Math.sin((pitch || 0) * 0.5);
    const cr = Math.cos((roll || 0) * 0.5);
    const sr = Math.sin((roll || 0) * 0.5);
    out[0] = cy * sp * cr + sy * cp * sr;
    out[1] = sy * cp * cr - cy * sp * sr;
    out[2] = cy * cp * sr - sy * sp * cr;
    out[3] = cy * cp * cr + sy * sp * sr;
  }

  // Exact Y-axis hull clearance under YXZ Euler pitch/roll so rolling or inverted cars rest on doors/roof without sinking into asphalt
  function computeWreckChassisLift(roll, pitch) {
    const cr = Math.cos(roll || 0);
    const srAbs = Math.abs(Math.sin(roll || 0));
    const cp = Math.cos(pitch || 0);
    const spAbs = Math.abs(Math.sin(pitch || 0));
    const crCp = cr * cp;
    const srCpAbs = srAbs * cp;
    const wheelMin = -0.84 * srCpAbs - 1.35 * spAbs;
    const bodyMin = 0.34 * crCp - 0.96 * srCpAbs - 2.05 * spAbs;
    const roofMin = 1.24 * crCp - 0.62 * srCpAbs - 0.98 * spAbs;
    const minLocalY = Math.min(wheelMin, bodyMin, roofMin);
    return minLocalY < 0 ? -minLocalY : 0;
  }

  function resolveSpec(carModels, vehicleKey) {
    return (carModels.vehicles && carModels.vehicles[vehicleKey]) || carModels.vehicles[carModels.defaultVehicle || "porsche-911"] || carModels.vehicles["apex-v10"];
  }

  function resolveTuning(tuningModels, tuningKey) {
    if (!tuningModels || !tuningModels.presets) {
      return { key: "balanced", label: "Balanced", gripScale: 1, driftBias: 1, gearRatio: 1, nitroPower: 1 };
    }
    const key = tuningKey || tuningModels.defaultPreset || "balanced";
    const found = tuningModels.presets[key] || tuningModels.presets.balanced;
    return { key, ...found };
  }

  function createPlayerVehicle(track, carModels, vehicleKey, tuningModels, tuningKey) {
    const start = track.sampleAtProgress(0.0);
    const heading = Math.atan2(start.tx, start.tz);
    const key = vehicleKey || carModels.defaultVehicle || "porsche-911";
    const spec = resolveSpec(carModels, key);
    const tuning = resolveTuning(tuningModels, tuningKey);
    const ladder = ROSTER_SPEED_LADDER[key] || { baseKmh: 282, maxKmh: 325 };
    return {
      vehicleKey: key,
      rosterCarId: null,
      rosterBaseTopKmh: ladder.baseKmh,
      rosterMaxTopKmh: ladder.maxKmh,
      spec,
      massKg: spec.massKg || DEFAULT_CHASSIS_MASS_KG,
      cgHeightM: CG_HEIGHT_M,
      wheelbaseM: WHEELBASE_M,
      trackWidthM: TRACK_WIDTH_M,
      momentumKgMps: 0,
      lastCollision: null,
      tuningKey: tuning.key,
      tuning,
      upgrades: { engine: 0, tires: 0, brakes: 0, nitro: 0 },
      proTune: { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 },
      masteryPerks: {},
      skillShieldReady: false,
      rideHeightOffset: 0,
      skillSongTimer: 0,
      x: start.x,
      y: start.y,
      z: start.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: heading,
      pitch: 0,
      roll: 0,
      yawRate: 0,
      pitchVel: 0,
      rollVel: 0,
      steer: 0,
      rpm: RPM_IDLE,
      gear: 1,
      shiftCutTimer: 0,
      shiftCooldown: 0,
      transmission: "auto", // "auto" or "manual"
      manualGear: 1,
      launchArmed: false,
      launchBoostTimer: 0,
      launchFlash: 0,
      hornFlash: 0,
      speedKmh: 0,
      topSpeedKmh: 0,
      nitro: 100,
      nitroActive: false,
      nitroTier: 0,
      nitroShockwaveActive: false,
      wasNitroActive: false,
      nitroSpool: 0,
      nitroShockwave: 0,
      shiftFlameTimer: 0,
      // Vehicle Damage, Wrecks & Render Interpolation State
      damage: 0,
      wrecked: false,
      wreckTimer: 0,
      wreckSpinVel: 0,
      wreckRollVel: 0,
      wreckPitchVel: 0,
      wreckCount: 0,
      wallDamageCooldown: 0,
      prevX: start.x,
      prevY: start.y,
      prevZ: start.z,
      prevYaw: heading,
      prevPitch: 0,
      prevRoll: 0,
      prevQuat: [0, Math.sin(heading * 0.5), 0, Math.cos(heading * 0.5)],
      driftActive: false,
      driftExitBoost: 0,
      driftAngleDeg: 0,
      signedDriftAngleDeg: 0,
      // Airtime & Flat Launch Ramp State
      airborne: false,
      onRamp: false,
      groundedWheels: 4,
      surfaceType: "dry_asphalt",
      surfaceMu: SURFACE_MU.DRY_ASPHALT,
      airTime: 0,
      altitudeAboveGround: 0,
      jumpStartX: start.x,
      jumpStartZ: start.z,
      jumpDistM: 0,
      bestJumpM: 0,
      jumpResultM: 0,
      jumpResultStars: 0,
      jumpFlash: 0,
      // Collectible XP Bonus Boards
      boardsSmashed: 0,
      boardBannerText: "",
      boardFlash: 0,
      // Live Engineering Telemetry & 4-Wheel Raycast Suspension State (pre-allocated, zero GC)
      gLat: 0,
      gLong: 0,
      prevVf: 0,
      prevVl: 0,
      weightTransferLongN: 0,
      weightTransferLatN: 0,
      aeroDragN: 0,
      aeroDownforceN: 0,
      downforceKg: 0,
      engineTorqueNm: 0,
      revLimiterActive: false,
      diffSlip: 0,
      frontSlipDeg: 0,
      rearSlipDeg: 0,
      bankAngleRad: 0,
      tireSlip: [0, 0, 0, 0],
      suspension: {
        restLength: 0.38,
        maxTravel: 0.18,
        springK: 42000,
        damperC: 4600,
        arbK: 14500,
        compression: [0.072, 0.072, 0.072, 0.072],
        prevCompression: [0.072, 0.072, 0.072, 0.072],
        compressionVel: [0, 0, 0, 0],
        springForceN: [3800, 3800, 3800, 3800],
        damperForceN: [0, 0, 0, 0],
        arbForceN: [0, 0, 0, 0],
        normalLoadN: [3800, 3800, 3800, 3800],
        wheelGrounded: [1, 1, 1, 1],
        wheelOffsetY: [0, 0, 0, 0],
        prevWheelOffsetY: [0, 0, 0, 0],
        slipRatio: [0, 0, 0, 0],
        slipAngleDeg: [0, 0, 0, 0],
        heave: 0,
        pitch: 0,
        roll: 0,
        bankAngle: 0,
      },
      // Slipstream drafting
      draftFactor: 0,
      draftTime: 0,
      // Skill chain & drift system
      skillScore: 0,
      activeSkillPoints: 0,
      skillMultiplier: 1.0,
      skillTimer: 0,
      skillLabel: "",
      skillBrokenFlash: 0,
      // Drift Zone tracking
      inDriftZone: false,
      driftZonePoints: 0,
      bestDriftZone: 0,
      driftZoneResultPts: 0,
      driftZoneResultStars: 0,
      driftZoneFlash: 0,
      // Speed Zone average-speed tracking (Session 8)
      inSpeedZone: false,
      speedZoneSum: 0,
      speedZoneTime: 0,
      speedZoneAvgKmh: 0,
      bestSpeedZoneKmh: 0,
      speedZoneResultKmh: 0,
      speedZoneResultStars: 0,
      speedZoneFlash: 0,
      // Odometer & surface tracking
      distanceKm: 0,
      rainDistanceKm: 0,
      lateralOffset: 0,
      steerAngle: 0,
      // Sector splits (S1 at 0.33, S2 at 0.66)
      sectorBest: [0, 0],
      sectorDeltaFlash: 0,
      sectorDeltaText: "",
      sectorDeltaGood: true,
      // Lap, race & speed trap metrics
      lap: 1,
      maxLaps: 3,
      trackU: 0,
      raceProgress: 0,
      raceTime: 0,
      lapStartTime: 0,
      bestLapSec: 0,
      finished: false,
      bestSpeedTrapKmh: 0,
      speedTrapBannerKmh: 0,
      speedTrapStars: 0,
      speedTrapFlash: 0,
      speedTrapCooldown: 0,
      // Camera trauma, impact & guardrail rubbing feedback
      impactStrength: 0,
      cameraTrauma: 0,
      railRubbing: false,
      railRubSide: 0,
      // Session 11 — Active split-shortcut branch, enclosed tunnel & suspension bridge state
      activeBranchId: null,
      inTunnel: false,
      onBridge: false,
      // Best-lap ghost recording
      currentLapFrames: [],
      bestLapFrames: null,
      ghostSampleAccum: 0,
      // Instant Rewind ring buffer (last ~6s @ 20Hz)
      rewindBuffer: [],
      rewindAccum: 0,
      rewindingFlash: 0,
      // Multiplayer sync, 3s ghost spawn protection & Arena/Drift Trial fields
      spawnGhostTimer: 0,
      spawnIndex: 0,
      wheelSpinAngle: 0,
      brakeLights: false,
      quat: [0, Math.sin(heading * 0.5), 0, Math.cos(heading * 0.5)],
      boostPadCooldown: 0,
      boostFlash: 0,
      inCrownZone: false,
      arenaScore: 0,
      arenaTargetsHit: 0,
      arenaRampId: null,
      driftTrialScore: 0,
      driftTrialActivePts: 0,
      driftTrialCombo: 1,
      driftTrialHoldSec: 0,
      driftTrialStraightSec: 0,
      driftTrialBrokenFlash: 0,
    };
  }

  function placeCarAtSpawnPad(car, pad, track, ghostSec) {
    if (!car || !pad) return false;
    const x = Number(pad.x) || 0;
    const z = Number(pad.z) || 0;
    const y = typeof pad.y === "number" ? pad.y : (track && track.surfaceHeightAt ? track.surfaceHeightAt(x, z) : 0);
    const yaw = Number(pad.yaw) || 0;
    car.x = x;
    car.y = y;
    car.z = z;
    car.vx = 0;
    car.vy = 0;
    car.vz = 0;
    car.yaw = yaw;
    car.pitch = 0;
    car.roll = 0;
    car.steer = 0;
    car.speedKmh = 0;
    car.gear = 1;
    car.rpm = 1150;
    car.airborne = false;
    car.onRamp = false;
    car.airTime = 0;
    car.altitudeAboveGround = 0;
    car.spawnIndex = Number(pad.index) || 0;
    car.spawnGhostTimer = typeof ghostSec === "number" ? ghostSec : 3.0;
    car.brakeLights = false;
    if (track && track.projectPoint) {
      const pr = track.projectPoint(x, z);
      car.trackU = pr.u;
      car.lateralOffset = pr.lateral;
    }
    car._passedMidLap = false;
    if (car.quat) writeEulerToQuat(car.yaw, car.pitch, car.roll, car.quat);
    return true;
  }

  function resetCarToSafeNode(car, track, activeVehicles, ghostSec) {
    if (!car || !track) return null;
    let rx = car.x;
    let rz = car.z;
    let ryaw = car.yaw;
    if (track.isArena) {
      // Snap upright inside safe drivable radius and clear of container colliders
      const r = Math.hypot(car.x, car.z);
      if (r > (track.arenaRadius || 400) - 24) {
        const s = ((track.arenaRadius || 400) - 28) / Math.max(1, r);
        rx = car.x * s;
        rz = car.z * s;
      }
      const cols = track.arenaColliders || [];
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (Math.abs(rx - c.x) < c.hx + 3.5 && Math.abs(rz - c.z) < c.hz + 3.5) {
          rx = c.x + (rx >= c.x ? c.hx + 5.0 : -(c.hx + 5.0));
        }
      }
      ryaw = Math.atan2(-rx, -rz);
    } else {
      const proj = track.projectPoint(car.x, car.z);
      const s = proj.sample;
      rx = s.x;
      rz = s.z;
      ryaw = Math.atan2(s.tx, s.tz);
    }
    // Radial < 6m overlap avoidance against other active vehicles
    const others = Array.isArray(activeVehicles) ? activeVehicles : [];
    for (let attempt = 0; attempt < 6; attempt++) {
      let clash = false;
      for (let i = 0; i < others.length; i++) {
        const o = others[i];
        if (!o || o === car) continue;
        if (Math.hypot(rx - (o.x || 0), rz - (o.z || 0)) < 6.0) {
          clash = true;
          rx += Math.cos(ryaw) * 6.5;
          rz -= Math.sin(ryaw) * 6.5;
          break;
        }
      }
      if (!clash) break;
    }
    const ry = track.surfaceHeightAt ? track.surfaceHeightAt(rx, rz) : 0;
    placeCarAtSpawnPad(car, { index: car.spawnIndex || 0, x: rx, y: ry, z: rz, yaw: ryaw }, track, typeof ghostSec === "number" ? ghostSec : 3.0);
    return { x: rx, y: ry, z: rz, yaw: ryaw };
  }

  function teleportToPoint(car, track, x, z, yaw, activeVehicles) {
    if (!car || !track) return false;
    const ry = track.surfaceHeightAt ? track.surfaceHeightAt(x, z) : 0;
    let tx = x;
    let tz = z;
    const others = Array.isArray(activeVehicles) ? activeVehicles : [];
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (!o || o === car) continue;
      if (Math.hypot(tx - (o.x || 0), tz - (o.z || 0)) < 6.0) {
        tx += 7.0;
      }
    }
    const finalY = track.surfaceHeightAt ? track.surfaceHeightAt(tx, tz) : ry;
    return placeCarAtSpawnPad(car, { index: car.spawnIndex || 0, x: tx, y: finalY, z: tz, yaw: yaw || 0 }, track, 3.0);
  }

  function setVehicleSpec(car, carModels, vehicleKey, tuningModels, tuningKey) {
    if (vehicleKey) {
      car.vehicleKey = vehicleKey;
      car.spec = resolveSpec(carModels, vehicleKey);
      car.massKg = (car.spec && car.spec.massKg) || 1565;
      const ladder = ROSTER_SPEED_LADDER[vehicleKey];
      if (ladder && !car.rosterCarId) {
        car.rosterBaseTopKmh = ladder.baseKmh;
        car.rosterMaxTopKmh = ladder.maxKmh;
      }
    }
    if (tuningModels) {
      const t = resolveTuning(tuningModels, tuningKey || car.tuningKey);
      car.tuningKey = t.key;
      car.tuning = t;
    }
  }

  function setRosterCarStats(car, rosterCar) {
    if (!car || !rosterCar) return;
    car.rosterCarId = rosterCar.id || null;
    if (typeof rosterCar.baseSpeedKmh === "number" && typeof rosterCar.maxSpeedKmh === "number") {
      car.rosterBaseTopKmh = rosterCar.baseSpeedKmh;
      car.rosterMaxTopKmh = rosterCar.maxSpeedKmh;
    } else if (rosterCar.id && ROSTER_SPEED_LADDER[rosterCar.id]) {
      car.rosterBaseTopKmh = ROSTER_SPEED_LADDER[rosterCar.id].baseKmh;
      car.rosterMaxTopKmh = ROSTER_SPEED_LADDER[rosterCar.id].maxKmh;
    }
  }

  function resolveCarSpeedLadder(car) {
    if (
      car &&
      typeof car.rosterBaseTopKmh === "number" &&
      typeof car.rosterMaxTopKmh === "number" &&
      car.rosterMaxTopKmh >= car.rosterBaseTopKmh
    ) {
      return { baseKmh: car.rosterBaseTopKmh, maxKmh: car.rosterMaxTopKmh };
    }
    if (car && car.rosterCarId && ROSTER_SPEED_LADDER[car.rosterCarId]) {
      return ROSTER_SPEED_LADDER[car.rosterCarId];
    }
    if (car && car.vehicleKey && ROSTER_SPEED_LADDER[car.vehicleKey]) {
      return ROSTER_SPEED_LADDER[car.vehicleKey];
    }
    const spec = (car && car.spec) || car || {};
    if (spec.id && ROSTER_SPEED_LADDER[spec.id]) return ROSTER_SPEED_LADDER[spec.id];
    const fallbackBase = Math.max(205, Math.round((spec.maxSpeedMps || 62) * 3.6));
    return { baseKmh: fallbackBase, maxKmh: fallbackBase + 42 };
  }

  function computeEffectiveMaxSpeedKmh(car) {
    const ladder = resolveCarSpeedLadder(car);
    const upg = (car && car.upgrades) || { engine: 0, tires: 0, brakes: 0, nitro: 0 };
    const denom = getUpgradeNormFactor(upg);
    const topSpeedNorm = Math.max(0, Math.min(1, (Number(upg.engine) || 0) / denom));
    const engineNorm = Math.max(0, Math.min(1, (Number(upg.brakes) || 0) / denom));
    const speedBonus = Math.max(0, ladder.maxKmh - ladder.baseKmh);
    const boosterBonus = (car && car.boosterTuningKit) ? 4.0 : 0.0;
    return ladder.baseKmh + 0.70 * speedBonus * topSpeedNorm + 0.30 * speedBonus * engineNorm + boosterBonus;
  }

  function triggerPlayerWreck(car, deflectX, deflectZ, impactKmh) {
    if (!car || car.wrecked) return false;
    const spdKmh = Math.max(60, Number(impactKmh) || car.speedKmh || 120);
    car.wrecked = true;
    car.wreckTimer = 1.85;
    car.damage = 1.0;
    car.wreckCount = (car.wreckCount || 0) + 1;
    car.nitroActive = false;
    car.nitroSpool = 0;
    car.nitroShockwave = 0;
    car.shiftFlameTimer = 0;
    car.driftActive = false;
    car.railRubbing = false;
    car.railRubSide = 0;
    car.airborne = true;
    car.onRamp = false;
    car.wreckScraping = false;

    const dx = Number(deflectX) || -Math.sin(car.yaw || 0);
    const dz = Number(deflectZ) || -Math.cos(car.yaw || 0);
    const dLen = Math.hypot(dx, dz) || 1;
    const ndx = dx / dLen;
    const ndz = dz / dLen;

    const curSpd = Math.hypot(car.vx || 0, car.vz || 0);
    const slideSpd = Math.min(25, Math.max(9.5, curSpd * 0.45));
    car.vx = (car.vx || 0) * 0.34 + ndx * slideSpd * 0.58;
    car.vz = (car.vz || 0) * 0.34 + ndz * slideSpd * 0.58;
    car.vy = Math.min(8.4, 3.6 + spdKmh * 0.024);

    const spinSign = (car.steer || 0) >= 0 ? 1 : -1;
    car.wreckCamOrbitDir = spinSign;
    car.wreckSpinVel = spinSign * Math.min(6.8, 3.2 + spdKmh * 0.017);
    car.wreckRollVel = -spinSign * Math.min(8.6, 4.4 + spdKmh * 0.022);
    car.wreckPitchVel = (Math.sin(car.yaw || 0) * ndx + Math.cos(car.yaw || 0) * ndz >= 0 ? -1 : 1) * (2.8 + Math.min(2.8, spdKmh * 0.014));
    car.cameraTrauma = 0.92;
    breakSkillChain(car);
    return true;
  }

  function resolveVehicleCollision(player, npc, minSep) {
    if (!player || !npc) return null;
    if ((player.spawnGhostTimer || 0) > 0 || (npc.spawnGhostTimer || 0) > 0 || (player.ghostMs || 0) > 0 || (npc.ghostMs || 0) > 0) {
      return null;
    }
    const sepDist = minSep || 2.35;
    const dx = npc.x - player.x;
    const dz = npc.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist >= sepDist || dist < 1e-5) return null;

    // 1. Explicit vehicle masses (kg)
    const mPlayer = Number(player.massKg || (player.spec && player.spec.massKg)) || 1565;
    const mNpc = Number(npc.massKg || (npc.spec && npc.spec.massKg)) || 1520;
    player.massKg = mPlayer;
    npc.massKg = mNpc;

    // Collision unit normal pointing from player -> NPC
    const nx = dx / dist;
    const nz = dz / dist;

    // Smooth inverse-mass weighted positional separation (with slop to stop sticky jitter)
    const overlap = (sepDist - dist) + 0.05;
    const invSum = (1 / mPlayer) + (1 / mNpc);
    const playerShare = (1 / mPlayer) / invSum;
    const npcShare = (1 / mNpc) / invSum;
    player.x -= nx * overlap * playerShare;
    player.z -= nz * overlap * playerShare;
    npc.x += nx * overlap * npcShare;
    npc.z += nz * overlap * npcShare;

    // 2. Pre-collision velocities (m/s), Kinetic Energies (J), and Linear Momenta (kg*m/s)
    const v1x = Number(player.vx) || 0;
    const v1z = Number(player.vz) || 0;
    const v1 = Math.hypot(v1x, v1z);
    const v1Kmh = v1 * 3.6;

    let v2x;
    let v2z;
    if (typeof npc.vx === "number" && typeof npc.vz === "number" && Number.isFinite(npc.vx) && Number.isFinite(npc.vz)) {
      v2x = npc.vx;
      v2z = npc.vz;
    } else {
      const npcSpd = Number(npc.speedMps) || 0;
      const npcYaw = Number(npc.yaw) || 0;
      v2x = Math.sin(npcYaw) * npcSpd;
      v2z = Math.cos(npcYaw) * npcSpd;
    }
    const v2 = Math.hypot(v2x, v2z);

    // Direct closing speed along the collision normal (determines impact severity & wrecks)
    const closingSpeedMps = Math.max(0, (v1x - v2x) * nx + (v1z - v2z) * nz);
    const closingSpeedKmh = closingSpeedMps * 3.6;

    const pPlayerBefore = { x: mPlayer * v1x, z: mPlayer * v1z, mag: mPlayer * v1 };
    const pNpcBefore = { x: mNpc * v2x, z: mNpc * v2z, mag: mNpc * v2 };
    const kePlayerBefore = 0.5 * mPlayer * v1 * v1;
    const keNpcBefore = 0.5 * mNpc * v2 * v2;

    let newV1x = v1x;
    let newV1z = v1z;
    let newV2x = v2x;
    let newV2z = v2z;
    let keTransferred = 0;
    let highSpeedKeTransfer = false;

    if (v1Kmh > 100.0) {
      // High-speed impact (> 100 km/h): transfer 50% of player's Kinetic Energy to launch NPC cleanly
      highSpeedKeTransfer = true;
      keTransferred = 0.5 * kePlayerBefore;
      const kePlayerAfter = kePlayerBefore - keTransferred;
      const newV1Mag = Math.sqrt((2 * kePlayerAfter) / mPlayer); // v1 / sqrt(2)

      const f1x = v1 > 1e-4 ? v1x / v1 : Math.sin(player.yaw || 0);
      const f1z = v1 > 1e-4 ? v1z / v1 : Math.cos(player.yaw || 0);

      // Push direction blends separation normal and player travel vector so NPC launches away cleanly
      let pushX = nx * 0.72 + f1x * 0.28;
      let pushZ = nz * 0.72 + f1z * 0.28;
      const pushLen = Math.hypot(pushX, pushZ) || 1;
      pushX /= pushLen;
      pushZ /= pushLen;

      // Keep player carrying forward with gentle glancing deflection (never jitter-snapping)
      let pDirX = f1x - nx * 0.10;
      let pDirZ = f1z - nz * 0.10;
      const pDirLen = Math.hypot(pDirX, pDirZ) || 1;
      pDirX /= pDirLen;
      pDirZ /= pDirLen;
      newV1x = pDirX * newV1Mag;
      newV1z = pDirZ * newV1Mag;

      // Exact kinetic energy transfer to NPC: 0.5 * mNpc * |v2 + s * push|^2 = keNpcBefore + keTransferred
      const v2DotPush = v2x * pushX + v2z * pushZ;
      const deltaV2Sq = (2 * keTransferred) / mNpc;
      const s = -v2DotPush + Math.sqrt(Math.max(0, v2DotPush * v2DotPush + deltaV2Sq));
      newV2x = v2x + pushX * s;
      newV2z = v2z + pushZ * s;
    } else {
      // Normal-speed impact (<= 100 km/h): damped 2D impulse + smooth tangential scrape friction
      const relVx = v2x - v1x;
      const relVz = v2z - v1z;
      const relVn = relVx * nx + relVz * nz;
      if (relVn < 0) {
        const restitution = 0.24;
        const impulseJ = (-(1 + restitution) * relVn) / invSum;
        newV1x = v1x - (impulseJ / mPlayer) * nx;
        newV1z = v1z - (impulseJ / mPlayer) * nz;
        newV2x = v2x + (impulseJ / mNpc) * nx;
        newV2z = v2z + (impulseJ / mNpc) * nz;

        // Tangential scrape friction prevents side-by-side bounce jitter
        const tx = -nz;
        const tz = nx;
        const relVt = relVx * tx + relVz * tz;
        const scrapeJ = Math.max(-impulseJ * 0.22, Math.min(impulseJ * 0.22, -relVt * 0.12 / invSum));
        newV1x -= (scrapeJ / mPlayer) * tx;
        newV1z -= (scrapeJ / mPlayer) * tz;
        newV2x += (scrapeJ / mNpc) * tx;
        newV2z += (scrapeJ / mNpc) * tz;

        const keAfterP = 0.5 * mPlayer * (newV1x * newV1x + newV1z * newV1z);
        keTransferred = Math.max(0, kePlayerBefore - keAfterP);
      }
    }

    // Apply post-collision velocities and linear momenta
    player.vx = newV1x;
    player.vz = newV1z;
    const newV1 = Math.hypot(newV1x, newV1z);
    player.speedKmh = newV1 * 3.6;
    player.momentumKgMps = mPlayer * newV1;

    npc.vx = newV2x;
    npc.vz = newV2z;
    const newV2 = Math.hypot(newV2x, newV2z);
    npc.speedMps = newV2;
    npc.momentumKgMps = mNpc * newV2;

    // Trigger free-body knockback skid, spin, and dramatic NPC Wreck on heavy impacts
    let npcWrecked = false;
    let playerWrecked = false;
    const cross = v1x * nz - v1z * nx;
    const spinSign = Math.sign(cross || 1);
    const knockDur = highSpeedKeTransfer
      ? Math.min(3.2, 1.5 + v1 / 44)
      : Math.min(1.4, 0.55 + Math.abs(newV2 - v2) / 18);

    if (typeof npc.knockTimer === "number") {
      npc.knockTimer = Math.max(npc.knockTimer, knockDur);
      npc.yawVel = Math.max(-6.4, Math.min(6.4, spinSign * (highSpeedKeTransfer ? 2.8 + Math.min(3.2, v1 / 22) : 1.25)));
    }
    const npcWreckThresh = player.nitroActive ? 65.0 : 82.0;
    if (!npc.wrecked && closingSpeedKmh >= npcWreckThresh && typeof npc.knockTimer === "number") {
      npc.wrecked = true;
      npc.wreckTimer = 4.2;
      npc.knockTimer = Math.max(npc.knockTimer || 0, 4.2);
      npc.vy = Math.min(9.2, 4.2 + closingSpeedKmh * 0.028);
      npc.rollVel = spinSign * Math.min(9.2, 4.8 + closingSpeedKmh * 0.024);
      npc.pitchVel = 3.1 + Math.min(3.0, closingSpeedKmh * 0.014);
      npcWrecked = true;
    } else if (!npc.wrecked && typeof npc.knockTimer === "number") {
      npc.roll = Math.max(-0.28, Math.min(0.28, (npc.roll || 0) + spinSign * Math.min(0.20, closingSpeedKmh * 0.0024)));
      npc.pitch = Math.max(-0.18, Math.min(0.18, (npc.pitch || 0) + 0.06));
    }
    if (typeof npc.hitCooldown === "number") {
      npc.hitCooldown = 0.42;
    }

    // Tactile chassis jolt + suspension compression on player car for non-wreck impacts
    if (!player.wrecked) {
      const pFwdX = Math.sin(player.yaw || 0);
      const pFwdZ = Math.cos(player.yaw || 0);
      const pRightX = -pFwdZ;
      const pRightZ = pFwdX;
      const latHit = nx * pRightX + nz * pRightZ;
      const fwdHit = nx * pFwdX + nz * pFwdZ;
      const joltFrac = Math.min(1.0, Math.max(0.15, closingSpeedKmh / 110.0));
      player.roll = Math.max(-0.26, Math.min(0.26, (player.roll || 0) - latHit * joltFrac * 0.14));
      player.pitch = Math.max(-0.18, Math.min(0.18, (player.pitch || 0) - fwdHit * joltFrac * 0.08));
      player.yawRate = (player.yawRate || 0) + spinSign * joltFrac * 1.15;
      if (player.suspension && player.suspension.compression) {
        const compKick = joltFrac * 0.055;
        const maxT = player.suspension.maxTravel || 0.18;
        for (let w = 0; w < 4; w++) {
          player.suspension.compression[w] = Math.min(maxT, (player.suspension.compression[w] || 0.05) + compKick);
        }
      }
    }

    // Player structural damage & catastrophic head-on wreck
    if (closingSpeedKmh >= 92.0 && !player.wrecked) {
      const dmgAdd = Math.min(0.85, (closingSpeedKmh - 76.0) / 100.0);
      player.damage = Math.min(1.0, (player.damage || 0) + dmgAdd);
      if (closingSpeedKmh >= 142.0 || player.damage >= 1.0) {
        playerWrecked = triggerPlayerWreck(player, -nx, -nz, closingSpeedKmh);
      }
    }

    const pPlayerAfter = { x: mPlayer * newV1x, z: mPlayer * newV1z, mag: mPlayer * newV1 };
    const pNpcAfter = { x: mNpc * newV2x, z: mNpc * newV2z, mag: mNpc * newV2 };
    const kePlayerAfter = 0.5 * mPlayer * newV1 * newV1;
    const keNpcAfter = 0.5 * mNpc * newV2 * newV2;

    const result = {
      highSpeedKeTransfer,
      closingSpeedKmh,
      npcWrecked,
      playerWrecked,
      impactX: (player.x + npc.x) * 0.5,
      impactY: (player.y || 0) + 0.7,
      impactZ: (player.z + npc.z) * 0.5,
      playerMassKg: mPlayer,
      npcMassKg: mNpc,
      kePlayerBefore,
      kePlayerAfter,
      keNpcBefore,
      keNpcAfter,
      keTransferred,
      playerMomentumBefore: pPlayerBefore,
      playerMomentumAfter: pPlayerAfter,
      npcMomentumBefore: pNpcBefore,
      npcMomentumAfter: pNpcAfter,
      playerSpeedBeforeKmh: v1Kmh,
      playerSpeedAfterKmh: newV1 * 3.6,
      npcSpeedBeforeKmh: v2 * 3.6,
      npcSpeedAfterKmh: newV2 * 3.6,
    };
    player.lastCollision = result;
    return result;
  }

  function getUpgradeNormFactor(upg) {
    if (!upg) return 3;
    if (
      Number(upg.stageVersion) === 5 ||
      (Number(upg.engine) || 0) > 3 ||
      (Number(upg.tires) || 0) > 3 ||
      (Number(upg.brakes) || 0) > 3 ||
      (Number(upg.nitro) || 0) > 3
    ) {
      return 5;
    }
    return 3;
  }

  function setUpgrades(car, upgrades) {
    if (!car || !upgrades) return;
    const isFive = getUpgradeNormFactor(upgrades) === 5;
    const cap = isFive ? 5 : 3;
    car.upgrades = {
      engine: Math.max(0, Math.min(cap, Number(upgrades.engine) || 0)),
      tires: Math.max(0, Math.min(cap, Number(upgrades.tires) || 0)),
      brakes: Math.max(0, Math.min(cap, Number(upgrades.brakes) || 0)),
      nitro: Math.max(0, Math.min(cap, Number(upgrades.nitro) || 0)),
      stageVersion: isFive ? 5 : 3,
    };
  }

  function setProTune(car, pt) {
    if (!car) return;
    const raw = pt || {};
    car.proTune = {
      finalDrive: Math.max(0.82, Math.min(1.18, Number(raw.finalDrive) || 1.0)),
      aeroDownforce: Math.max(0.0, Math.min(1.0, raw.aeroDownforce !== undefined ? Number(raw.aeroDownforce) : 0.5)),
      tireGripBias: Math.max(-0.30, Math.min(0.30, Number(raw.tireGripBias) || 0.0)),
      rideHeight: Math.max(-0.08, Math.min(0.08, Number(raw.rideHeight) || 0.0)),
      brakeBias: Math.max(0.80, Math.min(1.30, Number(raw.brakeBias) || 1.0)),
    };
    car.rideHeightOffset = car.proTune.rideHeight;
  }

  // Session 13 — Car Mastery Skill Tree Perks Catalog & Attachment
  const CAR_MASTERY_PERKS = [
    { id: "extraLife", title: "EXTRA LIFE", cost: 1, tag: "SKILL SHIELD", desc: "Absorbs the 1st wall or traffic impact during an active Skill Chain without breaking it." },
    { id: "driftKing", title: "DRIFT KING", cost: 1, tag: "+25% DRIFT", desc: "Boosts Drift & E-Drift Skill Chain point generation by +25%." },
    { id: "nitroSurge", title: "NITRO SURGE", cost: 2, tag: "+35% NITRO", desc: "+35% faster Nitro recharge and +8% stronger Nitro thrust." },
    { id: "creditMagnet", title: "CREDIT MAGNET", cost: 2, tag: "+25% CR", desc: "Earn +25% bonus Credits (CR) on all Races, Arcade, Duels, Eliminator & Stunts." },
    { id: "speedDemon", title: "SPEED DEMON", cost: 2, tag: "+20% PACE", desc: "+20% Skill & Arcade progress at 180+ km/h plus +20% Speed Trap/Zone payouts." },
    { id: "airborneAce", title: "AIRBORNE ACE", cost: 2, tag: "+40% JUMP", desc: "+40% Danger Sign jump Skill Score and -50% heavy landing camera shake." },
    { id: "doubleFever", title: "DOUBLE FEVER", cost: 3, tag: "90S FEVER", desc: "Extends Skill Song x2 Fever to 90s and starts Skill Song chains at 3.0x multiplier." },
    { id: "horizonLegend", title: "HORIZON LEGEND", cost: 4, tag: "+30% XP + SPIN", desc: "Grants an instant +1 Wheelspin and permanent +30% Driver XP across all events." },
  ];

  function setMasteryPerks(car, perksMap) {
    if (!car) return;
    const norm = {};
    const src = perksMap || {};
    for (let i = 0; i < CAR_MASTERY_PERKS.length; i++) {
      const id = CAR_MASTERY_PERKS[i].id;
      norm[id] = Boolean(src[id]);
    }
    car.masteryPerks = norm;
    if (!car.activeSkillPoints) {
      car.skillShieldReady = Boolean(norm.extraLife);
    }
  }

  function estimateCarMetrics(car) {
    const spec = (car && car.spec) || { maxSpeedMps: 56, driveForce: 37, gripPeak: 25 };
    const upg = (car && car.upgrades) || { engine: 0, tires: 0, brakes: 0, nitro: 0 };
    const pt = (car && car.proTune) || { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 };
    const tuning = (car && car.tuning) || { gearRatio: 1.0, gripScale: 1.0 };
    const denom = getUpgradeNormFactor(upg);
    const engNorm = Math.max(0, Math.min(1, (upg.engine || 0) / denom));
    const tireNorm = Math.max(0, Math.min(1, (upg.tires || 0) / denom));
    const accelNorm = Math.max(0, Math.min(1, (upg.brakes || 0) / denom));
    const engScale = 1.0 + engNorm * 0.135;
    const effGear = (tuning.gearRatio || 1.0) * pt.finalDrive;
    const topSpeedKmh = Math.round(computeEffectiveMaxSpeedKmh(car));
    const massKg = (spec.massKg || 1480) * 1.08;
    const isEv = spec.audioProfile === "ev";
    const powerW = (spec.powerKw || 380) * 1000 * (isEv ? 0.90 : 0.83) * engScale * (1.0 + accelNorm * 0.14);
    const tractionAcc = (spec.peakTractionG || 1.15) * 9.81 * (1.0 + accelNorm * 0.10) * (1.0 / Math.pow(effGear, 0.35));
    const avgPowerAcc = powerW / (massKg * 19.2);
    const eff0to100Acc = Math.min(tractionAcc * 0.88, avgPowerAcc * 0.94);
    const shiftPenalty = isEv ? 0.08 : 0.28;
    const zeroTo100Sec = Math.max(1.8, Math.min(8.5, Number((27.78 / Math.max(3.6, eff0to100Acc) + shiftPenalty).toFixed(2))));
    const aeroKgAt250 = Math.round(0.058 * (250 / 3.6) * (250 / 3.6) * (spec.gripPeak / 26.0) * (0.72 + pt.aeroDownforce * 0.68));
    const latGripG = Number(((spec.gripPeak * (1 + tireNorm * 0.18) * (tuning.gripScale || 1) * (1 + pt.tireGripBias)) / 18.2).toFixed(2));
    return { topSpeedKmh, zeroTo100Sec, aeroKgAt250, latGripG };
  }

  function computeRealWorldLongitudinal(spec, state, controls, env, out) {
    const dt = Math.max(0.0001, (env && env.dt) || FIXED_DT);
    const isRain = Boolean(env && env.isRain);
    const vf = Number(state && state.vf) || 0;
    const throttle = Math.max(0, Math.min(1, Number(controls && controls.throttle) || 0));
    const brake = Math.max(0, Math.min(1, Number(controls && controls.brake) || 0));
    const nitro = Boolean(controls && controls.nitro) && throttle > 0.05;
    const nitroShockwave = Boolean((controls && controls.nitroShockwave) || (state && state.nitroTier === 2));
    const airborne = Boolean(state && state.airborne);
    const launchArmed = Boolean(state && state.launchArmed);
    const launchBoost = (state && state.launchBoostTimer > 0) ? 1.18 : 1.0;
    const draftFactor = Math.max(0, Math.min(1, Number(state && state.draftFactor) || 0));
    const shiftCutScale = (state && state.shiftCutTimer > 0) ? 0.18 : 1.0;

    const engScale = (env && env.engScale) || 1.0;
    const accelNorm = (env && typeof env.accelNorm === "number") ? env.accelNorm : 0;
    const effGearRatio = (env && env.effGearRatio) || 1.0;
    const aeroDragScale = (env && env.aeroDragScale) || 1.0;
    const tireTractionBonus = (env && env.tireTractionBonus) || 1.0;
    const brakeScale = (env && env.brakeScale) || 1.0;
    const nitroUpgScale = (env && env.nitroUpgScale) || 1.0;
    const nitroPower = (env && env.nitroPower) || 1.0;
    const slopeSin = Math.max(-0.22, Math.min(0.22, Number(env && env.slopeSin) || 0));
    const surfaceMu = (state && typeof state.surfaceMu === "number")
      ? state.surfaceMu
      : (isRain ? SURFACE_MU.WET_ASPHALT : SURFACE_MU.DRY_ASPHALT);
    const surfaceGripScale = Math.max(0.55, Math.min(1.12, surfaceMu / SURFACE_MU.DRY_ASPHALT));

    const fallbackMaxMps = resolveCarSpeedLadder(spec).baseKmh / 3.6;
    const effectiveMaxMps = (env && typeof env.effectiveMaxMps === "number" && env.effectiveMaxMps > 20)
      ? env.effectiveMaxMps
      : fallbackMaxMps;

    const isEv = spec.audioProfile === "ev";
    const massKg = spec.massKg || DEFAULT_CHASSIS_MASS_KG;
    const rotInertiaFactor = isEv ? 1.03 : (1.02 + 0.07 * Math.max(0, 1.0 - Math.abs(vf) / 55.0));
    const effMassKg = massKg * rotInertiaFactor;
    const basePowerKw = spec.powerKw || ((spec.driveForce || 34) * 10.5);
    const drivetrainEff = isEv ? 0.90 : 0.86;

    const rpmFracBand = Math.max(0, Math.min(1, (((state && state.rpm) || 2200) - RPM_IDLE) / (RPM_REDLINE - RPM_IDLE)));
    const powerBand = isEv
      ? (1.02 - Math.min(0.14, (Math.max(0, vf) / Math.max(60, effectiveMaxMps)) * 0.14))
      : (0.84 + 0.18 * Math.sin(Math.min(1, rpmFracBand) * Math.PI * 0.82));

    const spoolScale = isEv ? 1.0 : (0.82 + 0.18 * Math.min(1.0, Math.max(0, vf) / 6.5));

    // Progressive Nitrous spool: 0 = Off, 1 = Full +30 km/h on gas
    const nitroSpool = typeof (state && state.nitroSpool) === "number"
      ? Math.max(0, Math.min(1, state.nitroSpool))
      : (nitro ? 1.0 : 0.0);

    let manualGearScale = 1.0;
    if (state && state.transmission === "manual" && vf >= -0.25) {
      const mg = Math.max(1, Math.min(7, state.manualGear || 1));
      const gRpm = computeEngineRpmForGear(vf, mg, effGearRatio, effectiveMaxMps + NITRO_FLAT_BOOST_MPS);
      if (gRpm >= RPM_REDLINE * 0.995) {
        manualGearScale = 0.08;
      } else if (gRpm < 2400 && mg > 1) {
        manualGearScale = 0.62;
      } else {
        manualGearScale = 1.05;
      }
    }

    const accelScale = 1.0 / Math.pow(effGearRatio, 0.45);
    const draftBoost = 1.0 + draftFactor * 0.16;
    const driftExitMult = (state && state.driftExitBoost > 0) ? 1.16 : 1.0;

    const targetNitroTorqueMult = nitroShockwave ? NITRO_MULT.SHOCKWAVE : NITRO_MULT.STANDARD;
    const nitroTorqueBoost = (targetNitroTorqueMult - 1.0) * Math.pow(nitroUpgScale, 0.45) * nitroPower;
    const nitroPowerMult = 1.0 + nitroTorqueBoost * nitroSpool;

    // Aerodynamic Drag (-0.5 * rho * CdA * |v| * v) & Downforce (0.5 * rho * ClA * |v|^2)
    const dragAreaBase = (spec.dragArea || 0.62) * aeroDragScale;
    const dragArea = dragAreaBase * (1.0 - (nitroShockwave ? 0.18 : 0.06) * nitroSpool) * (1.0 - draftFactor * 0.30);
    const clA = 0.88 * ((spec.gripPeak || 25) / 26.0);
    const aero = computeAeroForces(vf, dragArea, clA, AIR_DENSITY_RHO, SCRATCH.aeroOut);
    const downforceN = Math.max(0, aero.downforceN);

    const activeTargetMps = effectiveMaxMps + NITRO_FLAT_BOOST_MPS * nitroSpool;
    const dragAtTopN = 0.5 * AIR_DENSITY_RHO * dragArea * activeTargetMps * activeTargetMps + massKg * 0.013 * 9.81;
    const minVmaxWheelPowerW = dragAtTopN * activeTargetMps * (nitroSpool > 0.05 ? 1.32 : 1.24);
    const baseWheelPowerW = basePowerKw * 1000 * drivetrainEff * engScale * (1.0 + accelNorm * 0.14);
    const highSpeedBlend = Math.max(0, Math.min(1, (vf - 32.0) / Math.max(24.0, activeTargetMps - 32.0)));
    const blendedBasePowerW = baseWheelPowerW + Math.max(0, minVmaxWheelPowerW - baseWheelPowerW) * highSpeedBlend * highSpeedBlend;

    const wheelPowerW = blendedBasePowerW * powerBand * nitroPowerMult * draftBoost * driftExitMult * manualGearScale;
    const totalNormalN = massKg * 9.81 + downforceN * 0.45;
    const peakTractionForceN = totalNormalN * (spec.peakTractionG || 1.15) * surfaceGripScale * tireTractionBonus * launchBoost * driftExitMult * (1.0 + (nitroShockwave ? 0.24 : 0.14) * nitroSpool) * accelScale;
    const powerLimitedForceN = wheelPowerW / Math.max(9.6, Math.abs(vf));
    const nitroThrustN = (!airborne && !launchArmed && nitro && nitroSpool > 0.02)
      ? throttle * (massKg * (nitroShockwave ? 4.4 : 2.9)) * nitroSpool
      : 0;
    const driveForceN = (airborne || launchArmed)
      ? 0
      : throttle * (Math.min(peakTractionForceN, powerLimitedForceN) * spoolScale * shiftCutScale + nitroThrustN);

    const realBrakeBase = (spec.brakeForce || 13.2) > 25 ? (spec.brakeForce * 0.25) : (spec.brakeForce || 13.2);
    const brakeForceN = (airborne || launchArmed)
      ? 0
      : (brake > 0 ? totalNormalN * brake * (vf > 0.8 ? (realBrakeBase / 9.81) * 1.18 * brakeScale * surfaceGripScale : 0.94) : 0.0);

    const aeroDragMagN = Math.abs(aero.dragN);
    const rollDragN = airborne ? (0.025 * massKg) : (massKg * (0.013 * 9.81 + (throttle < 0.05 && vf > 2 ? 0.34 : 0)));
    const dragForceN = Math.sign(vf) * (aeroDragMagN + rollDragN);
    const gradeForceN = airborne ? 0 : (massKg * 9.81 * slopeSin * 0.82);

    const driveAcc = driveForceN / effMassKg;
    const brakeAcc = brakeForceN / effMassKg;
    const dragAcc = dragForceN / effMassKg;
    const gradeAcc = gradeForceN / effMassKg;

    const maxSpeedMps = effectiveMaxMps + NITRO_FLAT_BOOST_MPS * nitroSpool;

    const nextVf = Math.max(-20.0, Math.min(maxSpeedMps, vf + (driveAcc - brakeAcc - dragAcc - gradeAcc) * dt));
    const dst = out || { vf: 0, driveAcc: 0, brakeAcc: 0, dragAcc: 0, downforceN: 0, maxSpeedMps: 0 };
    dst.vf = nextVf;
    dst.driveAcc = driveAcc;
    dst.brakeAcc = brakeAcc;
    dst.dragAcc = dragAcc;
    dst.downforceN = downforceN;
    dst.maxSpeedMps = maxSpeedMps;
    return dst;
  }

  function computePerformanceIndex(car) {
    const baseByKey = {
      "touge-rx": 865,
      "raiden-rally": 892,
      "porsche-911": 896,
      "valkyrie-gt": 918,
      "apex-v10": 926,
      "solaris-ev": 948,
      "titan-v12": 968,
    };
    const base = baseByKey[car && car.vehicleKey] || 910;
    const u = (car && car.upgrades) || { engine: 0, tires: 0, brakes: 0, nitro: 0 };
    const pt = (car && car.proTune) || { aeroDownforce: 0.5, tireGripBias: 0.0, finalDrive: 1.0 };
    const tuneBonus = Math.round((pt.aeroDownforce - 0.5) * 6 + pt.tireGripBias * 14 + Math.abs(pt.finalDrive - 1.0) * 8);
    const bonus = (u.engine || 0) * 14 + (u.tires || 0) * 11 + (u.brakes || 0) * 9 + (u.nitro || 0) * 10 + tuneBonus;
    const pi = Math.max(700, Math.min(999, base + bonus));
    const cls = pi >= 975 ? "X" : pi >= 901 ? "S2" : "S1";
    return { pi, classLetter: cls, label: `${cls} ${pi}` };
  }

  function setTransmissionMode(car, mode) {
    if (!car) return "auto";
    const next = mode === "manual" ? "manual" : "auto";
    car.transmission = next;
    car.manualGear = Math.max(1, Math.min(7, car.gear > 0 ? car.gear : 1));
    return next;
  }

  function shiftManualGear(car, delta) {
    if (!car || car.transmission !== "manual") return false;
    const prev = car.manualGear;
    const next = Math.max(1, Math.min(7, prev + (delta >= 0 ? 1 : -1)));
    if (next === prev) return false;
    car.manualGear = next;
    car.gear = next;
    return true;
  }

  function addSkillPoints(car, points, label) {
    if (points <= 0) return;
    const perks = car.masteryPerks || {};
    if (car.activeSkillPoints <= 0 && perks.extraLife) {
      car.skillShieldReady = true;
    }
    const songActive = (car.skillSongTimer || 0) > 0;
    const speedBonus = perks.speedDemon && (car.speedKmh || 0) >= 180 ? 1.2 : 1.0;
    const gain = (songActive ? points * 2 : points) * speedBonus;
    const maxMult = songActive ? 10.0 : 5.0;
    const baseMult = songActive ? (perks.doubleFever ? 3.0 : 2.0) : 1.0;
    car.activeSkillPoints += gain;
    car.skillTimer = 2.8;
    car.skillMultiplier = Math.min(maxMult, baseMult + Math.floor(car.activeSkillPoints / 450) * (songActive ? 1.0 : 0.5));
    if (label) car.skillLabel = songActive ? `★ ${label}` : label;
  }

  function bankSkillChain(car) {
    if (car.activeSkillPoints > 0) {
      car.skillScore += Math.round(car.activeSkillPoints * car.skillMultiplier);
      car.activeSkillPoints = 0;
      car.skillMultiplier = 1.0;
      car.skillLabel = "";
      car.skillTimer = 0;
    }
    car.skillShieldReady = Boolean(car.masteryPerks && car.masteryPerks.extraLife);
  }

  function breakSkillChain(car) {
    if (car.activeSkillPoints > 60) {
      if (car.masteryPerks && car.masteryPerks.extraLife && car.skillShieldReady) {
        car.skillShieldReady = false;
        car.skillLabel = "EXTRA LIFE SAVED!";
        car.skillTimer = Math.max(car.skillTimer || 0, 2.6);
        return "shielded";
      }
      car.activeSkillPoints = 0;
      car.skillMultiplier = 1.0;
      car.skillLabel = "CHAIN BROKEN";
      car.skillTimer = 0;
      car.skillBrokenFlash = 1.3;
      car.skillShieldReady = Boolean(car.masteryPerks && car.masteryPerks.extraLife);
      return "broken";
    }
    return "none";
  }

  function triggerRewind(car) {
    const buf = car.rewindBuffer;
    if (!buf || buf.length < 4) return false;
    const stepsBack = Math.min(buf.length - 1, 45);
    const snap = buf[buf.length - 1 - stepsBack];
    buf.length = Math.max(1, buf.length - stepsBack);
    car.x = snap.x;
    car.y = snap.y;
    car.z = snap.z;
    car.vx = snap.vx * 0.72;
    car.vy = 0;
    car.vz = snap.vz * 0.72;
    car.airborne = false;
    car.onRamp = false;
    car.airTime = 0;
    car.altitudeAboveGround = 0;
    car.yaw = snap.yaw;
    car.pitch = snap.pitch;
    car.roll = 0;
    car.steer = 0;
    car.trackU = snap.trackU;
    car.nitro = Math.max(car.nitro, snap.nitro);
    car.activeSkillPoints = 0;
    car.skillMultiplier = 1.0;
    car.inDriftZone = false;
    car.driftZonePoints = 0;
    car.rewindingFlash = 0.85;
    car.cameraTrauma = 0.25;
    return true;
  }

  function teleportToTrackU(car, track, u) {
    if (!car || !track) return false;
    const normU = ((Number(u) % 1) + 1) % 1;
    const s = track.sampleAtProgress(normU);
    car.x = s.x;
    car.y = s.y;
    car.z = s.z;
    car.vx = 0;
    car.vy = 0;
    car.vz = 0;
    car.yaw = Math.atan2(s.tx, s.tz);
    car.pitch = -s.ty * 0.65;
    car.roll = 0;
    car.steer = 0;
    car.speedKmh = 0;
    car.gear = 1;
    car.rpm = 1200;
    car.airborne = false;
    car.onRamp = false;
    car.airTime = 0;
    car.altitudeAboveGround = 0;
    car.trackU = normU;
    car._passedMidLap = normU >= 0.35 && normU <= 0.70;
    car.inDriftZone = false;
    car.driftZonePoints = 0;
    car.inSpeedZone = false;
    car.speedZoneSum = 0;
    car.speedZoneTime = 0;
    car.nitro = 100;
    car.cameraTrauma = 0.12;
    return true;
  }

  function applyRaceBoosters(car, boostersList) {
    if (!car) return false;
    const valid = [];
    const seen = new Set();
    const raw = Array.isArray(boostersList) ? boostersList : [];
    for (let i = 0; i < raw.length; i++) {
      const id = String(raw[i] || "").trim().toLowerCase();
      if ((id === "nitro_starter" || id === "tuning_kit" || id === "extra_tank") && !seen.has(id)) {
        seen.add(id);
        valid.push(id);
      }
    }
    car.activeBoosters = valid;
    car.boosterNitroStarter = seen.has("nitro_starter");
    car.boosterTuningKit = seen.has("tuning_kit");
    car.nitroExtraTank = seen.has("extra_tank");
    if (car.boosterNitroStarter) {
      car.nitro = 100;
    }
    return true;
  }

  function stepPlayerVehicle(car, input, track, dt, weather, locked, otherCars) {
    const spec = car.spec;
    const tuning = car.tuning || { gripScale: 1, driftBias: 1, gearRatio: 1, nitroPower: 1 };
    const isRain = weather === "rain";
    const events = _stepEvents;
    events.speedTrapKmh = 0;
    events.speedZoneAvgKmh = 0;
    events.speedZoneStars = 0;
    events.driftZonePts = 0;
    events.lapCompletedSec = 0;
    events.raceFinished = false;
    events.heavyImpact = false;
    events.slipstreamPass = false;
    events.jumpLaunched = false;
    events.jumpLandedM = 0;
    events.boardSmashed = null;
    events.barnFindFound = null;
    events.launchFired = false;
    events.boostPadHit = false;
    events.arenaTargetHit = null;
    events.megaRampLaunch = false;
    events.playerWrecked = false;
    events.wreckRecovered = false;
    events.npcWrecked = null;
    events.impactX = 0;
    events.impactY = 0;
    events.impactZ = 0;
    events.impactKmh = 0;

    // Snapshot pose, quaternion & wheel articulation for smooth fixed-timestep interpolation
    car.prevX = car.x;
    car.prevY = car.y;
    car.prevZ = car.z;
    car.prevYaw = car.yaw;
    car.prevPitch = car.pitch;
    car.prevRoll = car.roll;
    if (car.prevQuat && car.quat) {
      car.prevQuat[0] = car.quat[0];
      car.prevQuat[1] = car.quat[1];
      car.prevQuat[2] = car.quat[2];
      car.prevQuat[3] = car.quat[3];
    }
    if (car.suspension && car.suspension.prevWheelOffsetY && car.suspension.wheelOffsetY) {
      const pw = car.suspension.prevWheelOffsetY;
      const cw = car.suspension.wheelOffsetY;
      pw[0] = cw[0]; pw[1] = cw[1]; pw[2] = cw[2]; pw[3] = cw[3];
    }

    if (car.spawnGhostTimer > 0) car.spawnGhostTimer = Math.max(0, car.spawnGhostTimer - dt);
    if (car.wallDamageCooldown > 0) car.wallDamageCooldown = Math.max(0, car.wallDamageCooldown - dt);
    if (car.boostPadCooldown > 0) car.boostPadCooldown = Math.max(0, car.boostPadCooldown - dt);
    if (car.boostFlash > 0) car.boostFlash = Math.max(0, car.boostFlash - dt);
    if (car.driftTrialBrokenFlash > 0) car.driftTrialBrokenFlash = Math.max(0, car.driftTrialBrokenFlash - dt);
    if (car.speedTrapFlash > 0) car.speedTrapFlash = Math.max(0, car.speedTrapFlash - dt);
    if (car.speedTrapCooldown > 0) car.speedTrapCooldown = Math.max(0, car.speedTrapCooldown - dt);
    if (car.skillBrokenFlash > 0) car.skillBrokenFlash = Math.max(0, car.skillBrokenFlash - dt);
    if (car.driftZoneFlash > 0) car.driftZoneFlash = Math.max(0, car.driftZoneFlash - dt);
    if (car.speedZoneFlash > 0) car.speedZoneFlash = Math.max(0, car.speedZoneFlash - dt);
    if (car.sectorDeltaFlash > 0) car.sectorDeltaFlash = Math.max(0, car.sectorDeltaFlash - dt);
    if (car.rewindingFlash > 0) car.rewindingFlash = Math.max(0, car.rewindingFlash - dt);
    if (car.jumpFlash > 0) car.jumpFlash = Math.max(0, car.jumpFlash - dt);
    if (car.boardFlash > 0) car.boardFlash = Math.max(0, car.boardFlash - dt);
    if (car.launchBoostTimer > 0) car.launchBoostTimer = Math.max(0, car.launchBoostTimer - dt);
    if (car.launchFlash > 0) car.launchFlash = Math.max(0, car.launchFlash - dt);
    if (car.hornFlash > 0) car.hornFlash = Math.max(0, car.hornFlash - dt);
    if (car.skillSongTimer > 0) car.skillSongTimer = Math.max(0, car.skillSongTimer - dt);
    if (car.shiftCutTimer > 0) car.shiftCutTimer = Math.max(0, car.shiftCutTimer - dt);
    if (car.shiftCooldown > 0) car.shiftCooldown = Math.max(0, car.shiftCooldown - dt);
    if (car.nitroShockwave > 0) car.nitroShockwave = Math.max(0, car.nitroShockwave - dt * 1.55);
    if (car.shiftFlameTimer > 0) car.shiftFlameTimer = Math.max(0, car.shiftFlameTimer - dt);
    if (car.driftExitBoost > 0) car.driftExitBoost = Math.max(0, car.driftExitBoost - dt);
    car.cameraTrauma = Math.max(0, car.cameraTrauma - 2.4 * dt);

    if (locked) {
      const targetRpm = input.throttle ? 6400 + Math.sin(performance.now() * 0.03) * 420 : 1200;
      car.rpm += (targetRpm - car.rpm) * (1 - Math.exp(-9 * dt));
      car.speedKmh = 0;
      car.vx = 0;
      car.vy = 0;
      car.vz = 0;
      car.nitroActive = false;
      car.nitroSpool = 0;
      car.brakeLights = Boolean(input && (input.brake || input.handbrake));
      car.draftFactor = 0;
      car.gLat = 0;
      car.gLong = 0;
      car.downforceKg = 0;
      car.tireSlip[0] = 0;
      car.tireSlip[1] = 0;
      car.tireSlip[2] = 0;
      car.tireSlip[3] = 0;
      car.railRubbing = false;
      car.railRubSide = 0;
      if (car.quat) writeEulerToQuat(car.yaw, car.pitch, car.roll, car.quat);
      return events;
    }

    // Active Wreck Tumble Physics & Auto-Recovery (full 360-degree barrel roll/flip with rigid-hull ground clearance)
    if (car.wrecked) {
      car.wreckTimer = Math.max(0, (car.wreckTimer || 0) - dt);
      car.nitroActive = false;
      car.nitroSpool = 0;
      car.driftActive = false;
      car.brakeLights = false;
      car.wreckScraping = false;
      car.rpm += (950 - car.rpm) * (1 - Math.exp(-5 * dt));

      const skidDrag = Math.exp(-1.55 * dt);
      car.vx *= skidDrag;
      car.vz *= skidDrag;
      car.x += car.vx * dt;
      car.z += car.vz * dt;
      car.vy -= 21.0 * dt;
      car.y += car.vy * dt;

      car.yaw += (car.wreckSpinVel || 0) * dt;
      car.wreckSpinVel = (car.wreckSpinVel || 0) * Math.exp(-1.25 * dt);
      car.roll = (car.roll || 0) + (car.wreckRollVel || 0) * dt;
      car.pitch = (car.pitch || 0) + (car.wreckPitchVel || 0) * dt;

      const projW = track.projectPoint(car.x, car.z);
      const groundYW = track.surfaceHeightAt ? track.surfaceHeightAt(car.x, car.z, projW) : projW.sample.y;
      const hullLift = computeWreckChassisLift(car.roll, car.pitch);
      const minFloorY = groundYW + hullLift;

      if (car.y <= minFloorY) {
        car.y = minFloorY;
        const hitDownSpd = -car.vy;
        if (hitDownSpd > 2.0) {
          car.vy = hitDownSpd * 0.36;
          car.vx *= 0.88;
          car.vz *= 0.88;
          car.wreckRollVel = (car.wreckRollVel || 0) * 0.78;
          car.wreckPitchVel = (car.wreckPitchVel || 0) * 0.72;
          car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.32, hitDownSpd * 0.032));
          events.heavyImpact = true;
          events.impactX = car.x;
          events.impactY = groundYW + 0.25;
          events.impactZ = car.z;
          events.impactKmh = Math.max(45, hitDownSpd * 9.0);
        } else {
          car.vy = 0;
          car.wreckRollVel = (car.wreckRollVel || 0) * Math.exp(-3.6 * dt);
          car.wreckPitchVel = (car.wreckPitchVel || 0) * Math.exp(-4.2 * dt);
          // Gently settle onto nearest flat orientation (roof or upright) once spin slows down
          const wrappedRoll = Math.atan2(Math.sin(car.roll), Math.cos(car.roll));
          const targetFlatRoll = Math.abs(wrappedRoll) > Math.PI * 0.5 ? (wrappedRoll >= 0 ? Math.PI : -Math.PI) : 0;
          const nearestRestRoll = car.roll + (targetFlatRoll - wrappedRoll);
          if (Math.abs(car.wreckRollVel) < 2.2) {
            car.wreckRollVel += (nearestRestRoll - car.roll) * 14.0 * dt;
          }
          car.pitch += (0 - Math.atan2(Math.sin(car.pitch), Math.cos(car.pitch))) * (1 - Math.exp(-5.0 * dt));
        }
        if (Math.hypot(car.vx, car.vz) > 3.2) {
          car.wreckScraping = true;
        }
      }

      // Keep wrecked vehicle inside arena perimeter or highway guardrails
      if (track.isArena) {
        const rW = Math.hypot(car.x, car.z);
        const wLim = (track.arenaRadius || 400) - 5.5;
        if (rW > wLim && rW > 1e-4) {
          const wnx = car.x / rW;
          const wnz = car.z / rW;
          car.x = wnx * wLim;
          car.z = wnz * wLim;
          const vOut = car.vx * wnx + car.vz * wnz;
          if (vOut > 0) {
            car.vx -= 1.25 * vOut * wnx;
            car.vz -= 1.25 * vOut * wnz;
            car.wreckSpinVel = -car.wreckSpinVel * 0.75;
          }
        }
      } else {
        const railLimW = typeof track.RAIL_LIMIT === "number" ? track.RAIL_LIMIT : (track.ROAD_HALF_WIDTH + 1.17);
        if (Math.abs(projW.lateral) > railLimW) {
          const sgn = Math.sign(projW.lateral);
          const exc = Math.abs(projW.lateral) - railLimW;
          car.x -= projW.sample.rx * sgn * exc;
          car.z -= projW.sample.rz * sgn * exc;
          const rnx = projW.sample.rx * sgn;
          const rnz = projW.sample.rz * sgn;
          const vIn = car.vx * rnx + car.vz * rnz;
          if (vIn > 0) {
            car.vx -= 1.25 * vIn * rnx;
            car.vz -= 1.25 * vIn * rnz;
            car.wreckSpinVel = -car.wreckSpinVel * 0.75;
          }
        }
      }

      car.speedKmh = Math.hypot(car.vx, car.vz) * 3.6;
      car.trackU = projW.u;
      if (car.quat) writeEulerToQuat(car.yaw, car.pitch, car.roll, car.quat);

      if (car.wreckTimer <= 0) {
        resetCarToSafeNode(car, track, otherCars, 3.0);
        car.wrecked = false;
        car.wreckScraping = false;
        car.damage = 0;
        car.wreckSpinVel = 0;
        car.wreckRollVel = 0;
        car.wreckPitchVel = 0;
        car.prevX = car.x;
        car.prevY = car.y;
        car.prevZ = car.z;
        car.prevYaw = car.yaw;
        car.prevPitch = car.pitch;
        car.prevRoll = car.roll;
        if (car.prevQuat && car.quat) {
          car.prevQuat[0] = car.quat[0];
          car.prevQuat[1] = car.quat[1];
          car.prevQuat[2] = car.quat[2];
          car.prevQuat[3] = car.quat[3];
        }
        events.wreckRecovered = true;
      }
      return events;
    }

    const preStepSpeedMps = Math.hypot(car.vx, car.vz);

    const throttle = Math.max(0, Math.min(1, typeof input.throttle === "number" ? input.throttle : (input.throttle ? 1 : 0)));
    const brake = Math.max(0, Math.min(1, typeof input.brake === "number" ? input.brake : (input.brake ? 1 : 0)));
    const digitalSteer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const analogSteer = typeof input.steerAxis === "number" && Math.abs(input.steerAxis) > 0.005
      ? Math.max(-1, Math.min(1, -input.steerAxis))
      : 0;
    const steerIn = Math.max(-1, Math.min(1, digitalSteer + analogSteer));
    const handbrake = !!input.handbrake;
    const nitro = !!input.nitro && car.nitro > 2 && throttle > 0.05;
    const nitroJustFired = nitro && !car.wasNitroActive;
    car.wasNitroActive = nitro;
    car.nitroActive = nitro;
    // Nitro Tiers: 0 = Normal, 1 = Standard Nitro (+30 km/h), 2 = Shockwave Nitro (+30 km/h + faster spool)
    if (!nitro) {
      car.nitroShockwaveActive = false;
      car.nitroTier = 0;
    } else {
      if (input.nitroShockwave || (nitroJustFired && car.nitro >= 92)) {
        car.nitroShockwaveActive = true;
      }
      car.nitroTier = car.nitroShockwaveActive ? 2 : 1;
    }
    // Smooth progressive Nitrous spool (+ smooth coast-down when releasing throttle or Nitro)
    if (nitro) {
      car.nitroSpool = Math.min(1.0, (car.nitroSpool || 0) + dt / (car.nitroShockwaveActive ? 0.55 : 0.65));
    } else {
      car.nitroSpool = Math.max(0.0, (car.nitroSpool || 0) - dt / 1.35);
    }
    if (nitroJustFired) {
      car.nitroShockwave = car.nitroShockwaveActive ? 1.0 : 0.55;
      car.shiftFlameTimer = Math.max(car.shiftFlameTimer || 0, 0.30);
    }
    car.brakeLights = brake > 0.1 || handbrake;

    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const rx = -fz;
    const rz = fx;

    // Aerodynamic Slipstream Drafting & Mass/Momentum/KE Car-to-Car Collision (disabled while ghost spawn protection is active)
    let draftingNow = false;
    const playerGhosted = (car.spawnGhostTimer || 0) > 0;
    if (otherCars && otherCars.length) {
      for (let i = 0; i < otherCars.length; i++) {
        const o = otherCars[i];
        const dx = o.x - car.x;
        const dz = o.z - car.z;
        const dist = Math.hypot(dx, dz);
        const otherGhosted = (o.ghostMs || 0) > 0 || (o.spawnGhostTimer || 0) > 0;
        if (!playerGhosted && !otherGhosted && dist < 2.35 && dist > 0.01 && Math.abs((o.y || 0) - car.y) < 2.6) {
          if ((o.hitCooldown || 0) <= 0) {
            const col = resolveVehicleCollision(car, o, 2.35);
            if (col) {
              car.cameraTrauma = Math.min(1, car.cameraTrauma + (col.highSpeedKeTransfer ? 0.45 : 0.24));
              events.heavyImpact = true;
              events.impactX = col.impactX;
              events.impactY = col.impactY;
              events.impactZ = col.impactZ;
              events.impactKmh = col.closingSpeedKmh;
              if (col.npcWrecked) {
                events.npcWrecked = { x: o.x, y: (o.y || 0) + 0.7, z: o.z, vx: o.vx || 0, vz: o.vz || 0, color: o.livery || "#ef4444" };
              }
              if (col.playerWrecked) {
                events.playerWrecked = true;
              }
            }
          }
        } else if (car.speedKmh > 85 && dist > 4.0 && dist < 29.0) {
          const forwardDot = (dx * fx + dz * fz) / dist;
          const lateralDist = Math.abs(dx * rx + dz * rz);
          if (forwardDot > 0.93 && lateralDist < 2.6) {
            draftingNow = true;
          }
        }
      }
    }

    if (draftingNow && throttle > 0) {
      car.draftFactor = Math.min(1, car.draftFactor + dt * 1.45);
      car.draftTime += dt;
    } else {
      if (car.draftTime > 1.1 && car.speedKmh > 120) {
        addSkillPoints(car, 350, "SLIPSTREAM PASS");
        events.slipstreamPass = true;
      }
      car.draftTime = 0;
      car.draftFactor = Math.max(0, car.draftFactor - dt * 2.2);
    }

    const upg = car.upgrades || { engine: 0, tires: 0, brakes: 0, nitro: 0 };
    const perks = car.masteryPerks || {};
    const upgDenom = getUpgradeNormFactor(upg);
    const engNorm = Math.max(0, Math.min(1, (upg.engine || 0) / upgDenom));
    const tireNorm = Math.max(0, Math.min(1, (upg.tires || 0) / upgDenom));
    const brakeNorm = Math.max(0, Math.min(1, (upg.brakes || 0) / upgDenom));
    const nitroNorm = Math.max(0, Math.min(1, (upg.nitro || 0) / upgDenom));
    const engScale = (1.0 + engNorm * 0.135) * (car.boosterTuningKit ? 1.055 : 1.0);
    const tireScale = 1.0 + tireNorm * 0.18;
    const brakeScale = 1.0 + brakeNorm * 0.24;
    const nitroUpgScale = (1.0 + nitroNorm * 0.42) * (perks.nitroSurge ? 1.08 : 1.0);
    const nitroRefillScale = perks.nitroSurge ? 1.35 : 1.0;
    const nitroDrainScale = car.nitroExtraTank ? (1 / 1.35) : 1.0;

    if (nitro) {
      car.nitro = Math.max(0, car.nitro - (20.0 / (1 + nitroNorm * 0.42)) * nitroDrainScale * dt);
    } else {
      // Drift-only Nitro refill (zero passive/auto regen when driving straight or coasting)
      const isActivelyDrifting = Boolean(car.driftActive) || (!car.airborne && car.speedKmh > 35 && (car.driftAngleDeg || 0) > 11);
      if (isActivelyDrifting) {
        car.driftDuration = (car.driftDuration || 0) + dt;
        const angleBonus = Math.min(18.0, (car.driftAngleDeg || 0) * 0.48);
        const driftRate = (26.0 + angleBonus) * (1 + nitroNorm * 0.54) * nitroRefillScale;
        car.nitro = Math.min(100, car.nitro + driftRate * dt);
      }
    }

    let vf = car.vx * fx + car.vz * fz;
    let vl = car.vx * rx + car.vz * rz;

    // Smoothly straighten out of a drift when Nitro engages (no artificial velocity teleport!)
    if (nitro && car.driftActive) {
      car.driftActive = false;
    }

    const isSteering = Math.abs(steerIn) > 0.05;
    // Speed-sensitive front wheel steering lock + calibrated drift countersteer lock + caster self-centering
    const steerRateHz = isSteering ? 15.0 : 18.0;
    const steerSmooth = 1 - Math.exp(-steerRateHz * dt);
    const baseSteerLock = computeSpeedSensitiveSteerLock(Math.abs(vf) * 3.6);
    const absCurSlip = Math.abs(Math.atan2(vl, Math.max(3.0, Math.abs(vf))));
    const isCounterSteerInput = car.driftActive && Math.abs(vl) > 1.2 && (steerIn * Math.sign(vl) < -0.1);
    const maxSteerLock = isCounterSteerInput
      ? Math.min(0.66, Math.max(baseSteerLock, absCurSlip * 0.85))
      : (car.driftActive ? Math.min(0.62, baseSteerLock + 0.08) : baseSteerLock);
    let casterSelfCenter = 0;
    if (!isSteering && !car.airborne && Math.abs(vf) > 5.5 && Math.abs(vl) > 0.6) {
      // Real pneumatic trail caster torque aligns front wheels smoothly toward velocity vector
      const slipCenter = -Math.atan2(vl, Math.abs(vf)) * 0.72;
      casterSelfCenter = Math.max(-0.55, Math.min(0.55, slipCenter));
    }
    const targetSteer = isSteering ? steerIn * maxSteerLock : casterSelfCenter;
    car.steer += (targetSteer - car.steer) * steerSmooth;

    // Launch Control (hold Brake + Throttle at standstill -> release Brake to blast off!)
    const standingStill = Math.abs(vf) < 1.8 && !car.airborne;
    if (standingStill && throttle > 0.25 && brake > 0.25) {
      car.launchArmed = true;
      vf *= Math.exp(-12 * dt);
      vl *= Math.exp(-12 * dt);
    } else if (car.launchArmed) {
      car.launchArmed = false;
      if (throttle > 0.2 && brake < 0.15) {
        car.launchBoostTimer = 1.65;
        car.launchFlash = 2.0;
        car.cameraTrauma = Math.min(1, car.cameraTrauma + 0.24);
        events.launchFired = true;
      }
    }

    const pt = car.proTune || { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 };
    car.rideHeightOffset = pt.rideHeight || 0;
    const effGearRatio = (tuning.gearRatio || 1.0) * (pt.finalDrive || 1.0);
    const aeroTopScale = 1.0 + (0.5 - (pt.aeroDownforce !== undefined ? pt.aeroDownforce : 0.5)) * 0.06;
    const aeroGripBoost = 1.0 + Math.min(1.0, Math.abs(vf) / 72.0) * ((pt.aeroDownforce !== undefined ? pt.aeroDownforce : 0.5) * 0.16);
    const tireBiasScale = 1.0 + (pt.tireGripBias || 0);
    const brakeBiasScale = pt.brakeBias || 1.0;

    const aeroDragScale = 1.0 + ((pt.aeroDownforce !== undefined ? pt.aeroDownforce : 0.5) - 0.5) * 0.14;
    const tireTractionBonus = (1.0 + tireNorm * 0.135 + brakeNorm * 0.08 + Math.max(0, pt.tireGripBias || 0) * 0.22) * (car.boosterTuningKit ? 1.055 : 1.0);
    const curTrackSample = track && track.sampleAtProgress ? track.sampleAtProgress(car.trackU || 0) : null;
    const slopeSin = curTrackSample ? (curTrackSample.ty || 0) * Math.sign(Math.cos(car.yaw - Math.atan2(curTrackSample.tx, curTrackSample.tz)) || 1) : 0;

    // Surface Tire Friction Detection: Dry Asphalt (1.35), Wet Rain Asphalt (1.08), Off-Road (0.78)
    const isOffRoad = !track.isArena && Math.abs(car.lateralOffset || 0) > ((track.ROAD_HALF_WIDTH || 7.2) + 0.65);
    const surfaceMu = isOffRoad
      ? SURFACE_MU.OFF_ROAD
      : (isRain ? SURFACE_MU.WET_ASPHALT : SURFACE_MU.DRY_ASPHALT);
    car.surfaceType = isOffRoad ? "off_road" : (isRain ? "wet_asphalt" : "dry_asphalt");
    car.surfaceMu = surfaceMu;

    // Sample live Engine Torque Curve (1100..8800 RPM) + Rev Limiter (zero-allocation)
    const torqueSample = sampleEngineTorqueNmInto(spec, car.rpm, SCRATCH.torqueOut);
    const activeNitroMult = car.nitroTier === 2
      ? NITRO_MULT.SHOCKWAVE
      : (car.nitroTier === 1 ? NITRO_MULT.STANDARD : NITRO_MULT.NONE);
    car.engineTorqueNm = Math.round(torqueSample.torqueNm * (0.18 + throttle * 0.82) * engScale * (1 + (activeNitroMult - 1) * (car.nitroSpool || 0)));
    car.revLimiterActive = torqueSample.revLimited && throttle > 0.25;

    // Zero-allocation scratch inputs for longitudinal rigid-body solver
    const ls = SCRATCH.longState;
    ls.vf = vf;
    ls.rpm = car.rpm;
    ls.gear = car.gear;
    ls.shiftCutTimer = car.shiftCutTimer;
    ls.airborne = car.airborne;
    ls.launchArmed = car.launchArmed;
    ls.launchBoostTimer = car.launchBoostTimer;
    ls.driftExitBoost = car.driftExitBoost;
    ls.draftFactor = car.draftFactor;
    ls.nitroSpool = car.nitroSpool || 0;
    ls.nitroTier = car.nitroTier || 0;
    ls.transmission = car.transmission;
    ls.manualGear = car.manualGear;
    ls.surfaceMu = surfaceMu;

    const effectiveMaxMps = computeEffectiveMaxSpeedKmh(car) / 3.6;

    const lc = SCRATCH.longCtrl;
    lc.throttle = throttle;
    // When handbraking into a steering drift, apply light trail-braking so weight shifts forward without stalling
    lc.brake = handbrake ? (isSteering ? Math.min(brake, 0.22) : Math.max(brake, 0.55)) : brake;
    lc.nitro = nitro;
    lc.nitroShockwave = Boolean(car.nitroShockwaveActive);

    const le = SCRATCH.longEnv;
    le.dt = dt;
    le.isRain = isRain;
    le.slopeSin = slopeSin;
    le.engScale = engScale;
    le.effGearRatio = effGearRatio;
    le.aeroTopScale = aeroTopScale;
    le.aeroDragScale = aeroDragScale;
    le.tireTractionBonus = tireTractionBonus;
    le.brakeScale = brakeScale * brakeBiasScale;
    le.nitroUpgScale = nitroUpgScale;
    le.nitroPower = tuning.nitroPower || 1.0;
    le.effectiveMaxMps = effectiveMaxMps;
    le.accelNorm = brakeNorm;

    const longRes = computeRealWorldLongitudinal(spec, ls, lc, le, SCRATCH.longOut);
    const longNetAcc = (longRes.vf - vf) / Math.max(1e-4, dt);
    car.aeroDragN = SCRATCH.aeroOut.dragN;
    car.aeroDownforceN = longRes.downforceN;

    // Dynamic Weight Transfer: dFz_long = (m * a_long * h_cg) / L, dFz_lat = (m * a_lat * h_cg) / W
    const chassisMass = car.massKg || (spec && spec.massKg) || DEFAULT_CHASSIS_MASS_KG;
    const wt = computeWeightTransfer(
      chassisMass,
      (car.gLong || 0) * 9.81,
      (car.gLat || 0) * 9.81,
      CG_HEIGHT_M,
      WHEELBASE_M,
      TRACK_WIDTH_M,
      SCRATCH.wtOut
    );
    car.weightTransferLongN = wt.dfzLong;
    car.weightTransferLatN = wt.dfzLat;
    const frontWeightFrac = Math.max(0.34, Math.min(0.66, wt.frontN / Math.max(1, chassisMass * 9.81)));
    const rearWeightFrac = 1.0 - frontWeightFrac;

    // -------------------------------------------------------------------------
    // TRUE 2-AXLE RIGID-BODY LATERAL TIRE, YAW MOMENT & POWER DRIFT SOLVER
    // Coordinate convention:
    //   f = (sin yaw, cos yaw) forward, r = (-cos yaw, sin yaw) RIGHT
    //   +yawRate = turning LEFT (nose moves toward -r, tail swings toward +r)
    //   +car.steer = front wheels steered LEFT (toward -r)
    //   +vl = sliding toward RIGHT (+r), so a LEFT drift produces +vl & +slip!
    // -------------------------------------------------------------------------
    const curSpeedMps = Math.hypot(vf, vl);
    const curSlipRad = Math.atan2(vl, Math.max(3.0, Math.abs(vf)));
    const curAbsSlip = Math.abs(curSlipRad);

    // Drift initiation: Handbrake + Steer (> 42 km/h) OR Brake + Steer above 80 km/h (22.22 m/s)
    // Pulling handbrake while dead straight does NOT artificially kick the car sideways.
    const wantsDrift = !car.airborne && !nitro && (
      (handbrake && vf > 11.7 && (Math.abs(steerIn) > 0.08 || car.driftActive || curAbsSlip > 0.14)) ||
      (brake > 0.25 && Math.abs(steerIn) > 0.28 && vf > 22.22)
    );
    const wasDrifting = Boolean(car.driftActive);
    if (wantsDrift) {
      car.driftActive = true;
      car.driftHoldTimer = 0.36;
      if (Math.abs(steerIn) > 0.12) car.driftDir = Math.sign(steerIn);
    } else if (car.driftActive) {
      car.driftHoldTimer = Math.max(0, (car.driftHoldTimer || 0) - dt);
      if (Math.abs(vl) > 1.8) car.driftDir = Math.sign(vl);
      if (nitro || vf < 9.0 || (car.driftHoldTimer <= 0 && curAbsSlip < 0.15 && !handbrake)) {
        car.driftActive = false;
        car.driftHoldTimer = 0;
        if (wasDrifting && (car.driftDuration || 0) >= 0.25) {
          // Award clean drift-completion Nitro bonus burst right after drifting
          const driftCompletionBonus = Math.min(18.0, (car.driftDuration || 0) * 10.0) * (1 + (upg.nitro || 0) * 0.18) * nitroRefillScale;
          car.nitro = Math.min(100, car.nitro + driftCompletionBonus);
        }
        car.driftDuration = 0;
        if (wasDrifting && vf > 18.0 && throttle > 0.35) {
          car.driftExitBoost = 0.55;
          car.shiftFlameTimer = Math.max(car.shiftFlameTimer || 0, 0.25);
        }
      }
    }

    // Smooth rear-axle traction breakaway factor (0 = full grip, 1 = rear tires broken loose in drift)
    const slideSign = Math.abs(vl) > 1.2 ? Math.sign(vl) : (car.driftDir || 0);
    const isCountersteering = car.driftActive && !handbrake && slideSign !== 0 && (steerIn * slideSign < -0.15);
    const isSteeringIntoDrift = car.driftActive && slideSign !== 0 && (steerIn * slideSign > 0.15);
    const targetRearBreak = car.driftActive
      ? (handbrake
        ? 1.0
        : (brake > 0.25
          ? 0.92
          : (isCountersteering
            ? 0.05
            : (isSteeringIntoDrift && throttle > 0.2 ? 0.78 : 0.12))))
      : 0.0;
    const rearBreakRate = targetRearBreak > (car.rearDriftSlipFactor || 0) ? 14.0 : 16.0;
    car.rearDriftSlipFactor = (car.rearDriftSlipFactor || 0) + (targetRearBreak - (car.rearDriftSlipFactor || 0)) * (1 - Math.exp(-rearBreakRate * dt));
    const rearBreak = car.rearDriftSlipFactor;

    const aAxle = WHEELBASE_M * (1.0 - frontWeightFrac);
    const bAxle = WHEELBASE_M * frontWeightFrac;
    const Iz = chassisMass * (WHEELBASE_M * WHEELBASE_M + TRACK_WIDTH_M * TRACK_WIDTH_M) * 0.21;
    const dirSign = vf >= -0.25 ? 1 : -1;
    const absVfSafe = Math.max(3.2, Math.abs(vf));

    // True contact-patch lateral velocities: front swings LEFT (-r) for +yawRate, rear swings RIGHT (+r)
    const vLatFront = vl - aAxle * (car.yawRate || 0);
    const vLatRear = vl + bAxle * (car.yawRate || 0);
    const frontSlipRad = Math.atan2(vLatFront, absVfSafe) + car.steer * dirSign;
    const rearSlipRad = Math.atan2(vLatRear, absVfSafe);
    car.frontSlipDeg = frontSlipRad * 57.2958;
    car.rearSlipDeg = rearSlipRad * 57.2958;

    let axWorld = 0;
    let azWorld = 0;

    if (!car.airborne) {
      const totalFzN = chassisMass * 9.81 + Math.max(0, car.aeroDownforceN || 0);
      // Forward weight pitch on trail-brake / handbrake entry gives front axle extra bite & unloads rear
      const entryFrontShift = rearBreak * (handbrake || brake > 0.2 ? 0.07 : 0.03);
      const effFrontFrac = Math.min(0.68, frontWeightFrac + entryFrontShift);
      const FzFront = totalFzN * effFrontFrac;
      const FzRear = totalFzN * (1.0 - effFrontFrac);

      const specGripNorm = Math.max(0.88, Math.min(1.22, (spec.gripPeak || 16.5) / 16.5));
      const gripScaleAll = specGripNorm * tireScale * tuning.gripScale * tireBiasScale * aeroGripBoost;

      // Front axle keeps crisp cornering & countersteer bite
      const muFront = surfaceMu * gripScaleAll * (1.08 + rearBreak * 0.14);
      // Rear axle breaks traction realistically under handbrake / power-oversteer & recovers smoothly on exit
      const driftRearGripTarget = Math.max(0.38, Math.min(0.68, 0.56 / Math.max(0.85, tuning.driftBias)));
      const rearGripFactor = (1.14 * (1.0 - rearBreak)) + (driftRearGripTarget * rearBreak);
      // Friction-circle power oversteer: applying throttle in a drift consumes rear lateral grip
      const throttleSlipPenalty = rearBreak > 0.15 ? (1.0 - throttle * 0.18 * rearBreak) : 1.0;
      let muRear = surfaceMu * gripScaleAll * rearGripFactor * throttleSlipPenalty;

      // Progressive rear bump-stop grip past 35 deg slip prevents uncontrollable 180 deg spinouts
      const overLimitSlip = Math.max(0, curAbsSlip - 0.58);
      if (overLimitSlip > 0) {
        muRear += surfaceMu * Math.min(0.95, overLimitSlip * 3.8);
      }

      // Pacejka Magic Formula lateral forces (normalized D=1 -> peak = mu * Fz, negative opposes slip)
      const frontStiffB = 9.2 + (car.driftActive ? 1.2 : 0);
      const rearStiffB = 8.4 * (1.0 - rearBreak * 0.42);
      const rawFyf = -pacejkaMagic(frontSlipRad, frontStiffB, 1.38, muFront * FzFront, -0.14);
      const rawFyr = -pacejkaMagic(rearSlipRad, rearStiffB, 1.40, muRear * FzRear, -0.22);

      // Constrain combined longitudinal & lateral tire forces within Pacejka friction circle
      const fc = computePacejkaFrictionCircle(
        longRes.driveAcc * chassisMass,
        rawFyf + rawFyr,
        totalFzN,
        Math.max(surfaceMu, muFront),
        curSlipRad,
        Math.min(1, Math.abs(longRes.driveAcc - longRes.brakeAcc) / 14.0),
        SCRATCH.tireOut
      );
      const latScale = Math.abs(rawFyf + rawFyr) > 1e-3 ? Math.min(1.0, Math.abs(fc.fLat) / Math.abs(rawFyf + rawFyr)) : 1.0;
      const Fyf = rawFyf * latScale;
      const Fyr = rawFyr * latScale;

      // Yaw moment: front force in -r turns nose LEFT (+yaw), rear force in -r turns nose RIGHT (-yaw)
      const tauFront = -aAxle * Fyf * Math.cos(car.steer);
      const tauRear = bAxle * Fyr;
      // Game-type responsive steering yaw torque when gripping corners + crisp release damping
      const lowMidTurnBoost = 1.0 + 0.55 * Math.max(0, 1.0 - curSpeedMps / 45.0);
      const gripTurnAssistTau = (!car.driftActive && vf > 2.5 && isSteering)
        ? (car.steer * totalFzN * 0.76 * lowMidTurnBoost * Math.min(1.15, curSpeedMps / 16.0))
        : 0;
      const dampScale = isCountersteering ? 1.85 : (!isSteering ? (car.driftActive ? 1.55 : 2.35) : (car.driftActive ? 1.0 : 0.62));
      const yawDamp = -(chassisMass * 2.05 + Math.abs(vf) * 38.0) * dampScale * (car.yawRate || 0);
      let spinGuardTau = 0;
      if (curAbsSlip > 0.60) {
        const excess = curAbsSlip - 0.60;
        spinGuardTau = -Math.sign(curSlipRad) * excess * totalFzN * 2.6;
      }
      const dynYawAcc = (tauFront + tauRear + gripTurnAssistTau + yawDamp + spinGuardTau) / Math.max(100, Iz);

      // Reverse steering uses crisp controllable Ackermann kinematics; forward blends smoothly into responsive racing-game yaw
      const ackermannYawRate = (vf / WHEELBASE_M) * Math.tan(car.steer) * (vf < -0.25 ? 0.72 : 1.0);
      if (vf < -0.25) {
        car.yawRate = Math.max(-1.25, Math.min(1.25, ackermannYawRate));
        car.yaw += car.yawRate * dt;
      } else {
        const dynBlend = Math.max(0, Math.min(1, (curSpeedMps - 2.0) / 4.5));
        const nextDynYawRate = (car.yawRate || 0) + dynYawAcc * dt;
        const blendedYawRate = ackermannYawRate * (1.0 - dynBlend) + nextDynYawRate * dynBlend;
        const maxYawCap = Math.max(1.35, 2.35 - Math.min(0.75, curSpeedMps * 0.007));
        car.yawRate = Math.max(-maxYawCap, Math.min(maxYawCap, blendedYawRate));
        car.yaw += car.yawRate * dt;
      }

      // Game-type planted grip alignment during normal turning (keeps nose carving along arc without mushy understeer)
      if (!car.driftActive && vf > 6.0 && Math.abs(vl) > 0.05) {
        const alignHz = isSteering ? 6.8 : 9.2;
        const nfxG = Math.sin(car.yaw);
        const nfzG = Math.cos(car.yaw);
        const nrxG = -nfzG;
        const nrzG = nfxG;
        const curSpdG = Math.hypot(car.vx, car.vz);
        // Apply Pacejka cornering lateral acceleration first, then cleanly blend excess lateral scrub into forward grip
        const cornerFLat = Fyf * Math.cos(car.steer) + Fyr;
        const gLatAcc = cornerFLat / chassisMass;
        const gLongAcc = longNetAcc;
        car.vx += (fx * gLongAcc + rx * gLatAcc) * dt;
        car.vz += (fz * gLongAcc + rz * gLatAcc) * dt;
        const vfG = car.vx * nfxG + car.vz * nfzG;
        const vlG = (car.vx * nrxG + car.vz * nrzG) * Math.exp(-alignHz * dt);
        const newSpdG = Math.hypot(vfG, vlG);
        const targetForwardSpd = curSpdG + gLongAcc * dt;
        const vfAligned = Math.abs(vlG) < 0.01 ? vfG : Math.sign(vfG || 1) * Math.max(Math.abs(vfG), Math.min(Math.abs(targetForwardSpd), Math.hypot(vfG, vlG)));
        car.vx = nfxG * vfAligned + nrxG * vlG;
        car.vz = nfzG * vfAligned + nrzG * vlG;
      } else {
        // Longitudinal force: engine drive/brake + real lateral tire scrub drag (kept punchy on throttle!)
        const scrubDragN = Math.abs(Fyr) * Math.sin(Math.min(0.75, curAbsSlip)) * (car.driftActive ? 0.14 : 0.22);
        const driftDrivePushN = (car.driftActive && throttle > 0.25 && vf > 12.0) ? (chassisMass * 2.2 * throttle) : 0;
        const totalFLong = longNetAcc * chassisMass + driftDrivePushN - Math.sign(vf || 1) * scrubDragN;

        // Lateral force: front + rear Pacejka forces + road banking gravity component
        const bankForceR = Math.sin(car.bankAngleRad || 0) * chassisMass * 9.81 * 0.85;
        const totalFLat = Fyf * Math.cos(car.steer) + Fyr + bankForceR;

        // Integrate WORLD-SPACE momentum directly (zero artificial velocity-vector teleportation!)
        axWorld = (fx * totalFLong + rx * totalFLat) / chassisMass;
        azWorld = (fz * totalFLong + rz * totalFLat) / chassisMass;

        car.vx += axWorld * dt;
        car.vz += azWorld * dt;
      }

      // Low-speed parking / standstill lateral stiction so stopped cars never creep sideways
      if (curSpeedMps < 2.2 && !isSteering) {
        const nfx0 = Math.sin(car.yaw);
        const nfz0 = Math.cos(car.yaw);
        const nrx0 = -nfz0;
        const nrz0 = nfx0;
        const vl0 = (car.vx * nrx0 + car.vz * nrz0) * Math.exp(-16.0 * dt);
        const vf0 = car.vx * nfx0 + car.vz * nfz0;
        car.vx = nfx0 * vf0 + nrx0 * vl0;
        car.vz = nfz0 * vf0 + nrz0 * vl0;
      }

      // Hard physical anti-spinout safety envelope at 44 deg (tan 44 deg = 0.965) so drift stays controllable
      const nfxS = Math.sin(car.yaw);
      const nfzS = Math.cos(car.yaw);
      const nrxS = -nfzS;
      const nrzS = nfxS;
      const vfPost = car.vx * nfxS + car.vz * nfzS;
      const vlPost = car.vx * nrxS + car.vz * nrzS;
      const maxSafeVl = Math.max(2.5, Math.abs(vfPost) * 0.94);
      if (car.driftActive && Math.abs(vlPost) > maxSafeVl) {
        const clampedVl = Math.sign(vlPost) * maxSafeVl;
        car.vx = nfxS * vfPost + nrxS * clampedVl;
        car.vz = nfzS * vfPost + nrzS * clampedVl;
        car.yawRate *= 0.88;
      }
    } else {
      // Airborne: preserve horizontal inertial momentum cleanly with subtle yaw damping
      car.yawRate = (car.yawRate || 0) * Math.exp(-3.5 * dt);
      car.yaw += car.yawRate * dt;
    }

    // Re-project true post-step velocity onto new chassis frame for accurate slip/speed/telemetry
    const nfx = Math.sin(car.yaw);
    const nfz = Math.cos(car.yaw);
    const nrx = -nfz;
    const nrz = nfx;
    vf = car.vx * nfx + car.vz * nfz;
    vl = car.vx * nrx + car.vz * nrz;

    car.x += car.vx * dt;
    car.z += car.vz * dt;

    const proj = track.projectPoint(car.x, car.z, car.y);
    car.lateralOffset = proj.lateral;
    car.steerAngle = car.steer;
    car.activeBranchId = proj.branchId || null;
    car.inTunnel = Boolean(proj.inTunnel);
    car.onBridge = Boolean(proj.onBridge);

    // Zero ramps on all circuits — keep grounded traction across shortcuts, tunnels & multi-elevation bridges
    const rampInfo = SCRATCH.rampEval;
    rampInfo.onRamp = false;
    rampInfo.heightOffset = 0;
    rampInfo.surfaceY = 0;
    rampInfo.slope = 0;
    rampInfo.rampId = null;
    rampInfo.isFlatRamp = true;
    rampInfo.roll = 0;
    rampInfo.progress = 0;

    let nowOnFlatRamp = false;
    if (track.isArena && track.getArenaRampAt) {
      const ar = track.getArenaRampAt(car.x, car.z, rampInfo);
      nowOnFlatRamp = Boolean(ar && ar.onRamp);
    }

    const roadBankRad = nowOnFlatRamp
      ? 0
      : (track.isArena
          ? (Math.hypot(car.x, car.z) > 322 ? 0.12 : 0)
          : ((proj.sample && typeof proj.sample.bankAngle === "number") ? proj.sample.bankAngle : 0));
    car.bankAngleRad = roadBankRad;
    const groundY = track.surfaceHeightAt ? track.surfaceHeightAt(car.x, car.z, proj, car.y) : proj.sample.y;
    const wasOnRamp = car.onRamp;
    const prevRampSlope = car.arenaRampSlope || 0.22;
    car.onRamp = nowOnFlatRamp && !car.airborne;
    if (nowOnFlatRamp) {
      car.arenaRampSlope = rampInfo.slope;
      car.arenaRampId = rampInfo.rampId;
    }

    // Clean Symmetrical Flat Ramp Launch (roll = 0, rollVel = 0, forward + upward parabolic trajectory)
    if (wasOnRamp && !car.onRamp && !car.airborne && vf > 12.0 && car.y > groundY + 0.35) {
      car.airborne = true;
      car.groundedWheels = 0;
      car.vy = Math.max(6.8, Math.min(18.5, vf * prevRampSlope * 1.24));
      car.roll = 0;
      car.rollVel = 0;
      car.pitchVel = 0;
      car.jumpStartX = car.x;
      car.jumpStartZ = car.z;
      car.jumpDistM = 0;
      car.airTime = 0;
      events.jumpLaunched = true;
      if (track.isArena) events.megaRampLaunch = true;
    }

    if (car.airborne) {
      // Airborne Physics: g = 14.5 m/s^2 + Active Gyroscopic Pitch & Roll Leveling Damping
      car.vy -= AIR_GRAVITY_MPS2 * dt;
      car.y += car.vy * dt;
      car.airTime += dt;
      car.groundedWheels = 0;
      car.jumpDistM = Math.hypot(car.x - car.jumpStartX, car.z - car.jumpStartZ);
      car.altitudeAboveGround = Math.max(0, car.y - groundY);

      // Gyroscopic roll leveling: actively forces roll -> 0 so car stays strictly upright
      const rollAccel = -22.0 * car.roll - 9.0 * (car.rollVel || 0);
      car.rollVel = (car.rollVel || 0) + rollAccel * dt;
      car.roll = Math.max(-0.22, Math.min(0.22, car.roll + car.rollVel * dt));

      // Gentle nose-down pitch alignment for smooth 4-wheel touchdown
      const targetAirPitch = Math.max(-0.32, Math.min(0.24, -Math.atan2(car.vy, Math.max(16, Math.abs(vf))) * 0.62 + 0.03));
      const pitchAccel = 16.0 * (targetAirPitch - car.pitch) - 7.5 * (car.pitchVel || 0);
      car.pitchVel = (car.pitchVel || 0) + pitchAccel * dt;
      car.pitch = Math.max(-0.38, Math.min(0.32, car.pitch + car.pitchVel * dt));

      if (car.y <= groundY) {
        const landingVy = Math.abs(car.vy);
        car.y = groundY;
        car.vy = 0; // Zero bounce! Energy absorbed into 4-wheel suspension compression below
        car.airborne = false;
        car.groundedWheels = 4;
        car.altitudeAboveGround = 0;
        car.rollVel = 0;
        car.pitchVel = 0;
        // Compress all 4 springs smoothly on touchdown without bouncing or flipping
        if (car.suspension && car.suspension.compression) {
          const impactComp = Math.min(0.085, landingVy * 0.0085);
          const maxT = car.suspension.maxTravel || 0.18;
          for (let w = 0; w < 4; w++) {
            car.suspension.compression[w] = Math.min(maxT, (car.suspension.compression[w] || 0.05) + impactComp);
          }
        }
        const traumaMult = perks.airborneAce ? 0.5 : 1.0;
        car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.45, 0.16 + car.airTime * 0.14) * traumaMult);
        if (car.jumpDistM >= 14.0) {
          const distRound = Math.round(car.jumpDistM * 10) / 10;
          const t = [35, 70, 110];
          const stars = distRound >= t[2] ? 3 : distRound >= t[1] ? 2 : distRound >= t[0] ? 1 : 0;
          car.jumpResultM = distRound;
          car.jumpResultStars = stars;
          car.jumpFlash = 3.6;
          if (distRound > car.bestJumpM) car.bestJumpM = distRound;
          const jumpMult = perks.airborneAce ? 1.4 : 1.0;
          addSkillPoints(car, Math.round(distRound * 12 * jumpMult), "MEGA JUMP");
          events.jumpLandedM = distRound;
        }
        car.airTime = 0;
      }
    } else {
      const yDiff = groundY - car.y;
      if (Math.abs(yDiff) < 0.45 && !nowOnFlatRamp) {
        car.y += yDiff * (1 - Math.exp(-26 * dt));
      } else {
        car.y = groundY;
      }
      car.vy = 0;
      car.altitudeAboveGround = 0;
      const roadSlopePitch = nowOnFlatRamp
        ? -Math.atan(rampInfo.slope) * 0.88
        : (track.isArena ? 0 : -proj.sample.ty * 0.65);
      const targetPitch = roadSlopePitch + (car.suspension ? car.suspension.pitch : 0);
      car.pitch += (targetPitch - car.pitch) * (1 - Math.exp(-11 * dt));
    }

    // Collectible XP Bonus Board Smash Detection
    const boards = track.bonusBoards || [];
    for (let i = 0; i < boards.length; i++) {
      const b = boards[i];
      if (b.smashed) continue;
      if (Math.hypot(car.x - b.x, car.z - b.z) < 2.85 && Math.abs(car.y - b.y) < 3.6) {
        b.smashed = true;
        car.boardsSmashed += 1;
        addSkillPoints(car, b.xp, "BONUS BOARD");
        car.boardBannerText = `BONUS BOARD ${car.boardsSmashed}/${boards.length} · +${b.xp} XP`;
        car.boardFlash = 3.0;
        car.cameraTrauma = Math.min(1, car.cameraTrauma + 0.28);
        events.boardSmashed = { x: b.x, y: b.y + 1.4, z: b.z, xp: b.xp };
      }
    }

    // Horizon Barn Find Proximity Discovery
    const bf = track.barnFind;
    if (bf && !bf.discovered) {
      if (Math.hypot(car.x - bf.x, car.z - bf.z) < 18.5) {
        bf.discovered = true;
        addSkillPoints(car, 2500, "BARN FIND");
        car.cameraTrauma = Math.min(1, car.cameraTrauma + 0.20);
        events.barnFindFound = bf;
      }
    }

    // Boundary & Obstacle Physics: Heavy Railing Friction Speed Loss + High-Speed Head-On Wrecks
    const railLimit = typeof track.RAIL_LIMIT === "number" ? track.RAIL_LIMIT : (track.ROAD_HALF_WIDTH + 1.17);
    // Guardrail scraping bleeds massive speed per second (~48 km/h/s baseline + speed-proportional wall friction)
    const RAIL_RUB_DECEL_MPS2 = 48.0 / 3.6;
    car.impactStrength = 0;
    car.railRubbing = false;
    car.railRubSide = 0;

    if (track.isArena) {
      // 1. Circular 800m Stadium Perimeter Wall (Massive Railing Speed Loss + Head-On Wrecks)
      const rPos = Math.hypot(car.x, car.z);
      const wallLimit = (track.arenaRadius || 400) - 5.5;
      if (rPos > wallLimit && rPos > 1e-4) {
        const nx = car.x / rPos;
        const nz = car.z / rPos;
        car.x = nx * wallLimit;
        car.z = nz * wallLimit;
        const vOut = car.vx * nx + car.vz * nz;
        if (vOut > 0) {
          const vOutKmh = vOut * 3.6;
          car.vx -= 1.12 * vOut * nx;
          car.vz -= 1.12 * vOut * nz;
          const postWallSpd = Math.hypot(car.vx, car.vz);
          if (postWallSpd > 0.2) {
            const rubNextSpd = Math.max(0, postWallSpd * (1 - Math.min(0.35, 0.22 * dt)) - RAIL_RUB_DECEL_MPS2 * dt);
            const scaleW = rubNextSpd / postWallSpd;
            car.vx *= scaleW;
            car.vz *= scaleW;
          }
          car.railRubbing = true;
          const slam = Math.max(0, (vOut - 3.5) / 18.0);
          car.impactStrength = Math.min(1, slam);
          if (vOut > 12.0) {
            car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.42, slam * 0.42));
            events.heavyImpact = true;
            events.impactX = car.x;
            events.impactY = car.y + 0.6;
            events.impactZ = car.z;
            events.impactKmh = vOutKmh;
            breakSkillChain(car);
          }
          if (!playerGhosted && (car.wallDamageCooldown || 0) <= 0 && vOutKmh >= 85.0 && !car.wrecked) {
            car.wallDamageCooldown = 0.55;
            car.damage = Math.min(1.0, (car.damage || 0) + (vOutKmh - 70.0) / 95.0);
            if (vOutKmh >= 135.0 || car.damage >= 1.0) {
              if (triggerPlayerWreck(car, -nx, -nz, vOutKmh)) {
                events.playerWrecked = true;
              }
            }
          }
        }
      }

      // 2. Shipping Container, Warehouse & Parking Column AABB Colliders (damped non-jittering response + head-on wrecks)
      const cols = track.arenaColliders || [];
      const carPad = 1.15;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (car.y > c.h - 0.35) continue;
        const dx = car.x - c.x;
        const dz = car.z - c.z;
        const ox = (c.hx + carPad) - Math.abs(dx);
        const oz = (c.hz + carPad) - Math.abs(dz);
        if (ox > 0 && oz > 0) {
          let nx = 0;
          let nz = 0;
          if (ox < oz) {
            nx = dx >= 0 ? 1 : -1;
            car.x += nx * (ox + 0.02);
          } else {
            nz = dz >= 0 ? 1 : -1;
            car.z += nz * (oz + 0.02);
          }
          const vInto = -(car.vx * nx + car.vz * nz);
          if (vInto > 0) {
            const vIntoKmh = vInto * 3.6;
            car.vx += 1.18 * vInto * nx;
            car.vz += 1.18 * vInto * nz;
            car.vx *= 0.90;
            car.vz *= 0.90;
            const slam = Math.max(0, (vInto - 2.5) / 16.0);
            car.impactStrength = Math.max(car.impactStrength, Math.min(1, slam));
            if (vInto > 8.5) {
              car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.42, slam * 0.45));
              events.heavyImpact = true;
              events.impactX = car.x;
              events.impactY = car.y + 0.6;
              events.impactZ = car.z;
              events.impactKmh = vIntoKmh;
              breakSkillChain(car);
            }
            if (!playerGhosted && (car.wallDamageCooldown || 0) <= 0 && vIntoKmh >= 85.0 && !car.wrecked) {
              car.wallDamageCooldown = 0.55;
              car.damage = Math.min(1.0, (car.damage || 0) + (vIntoKmh - 70.0) / 95.0);
              if (vIntoKmh >= 135.0 || car.damage >= 1.0) {
                if (triggerPlayerWreck(car, nx, nz, vIntoKmh)) {
                  events.playerWrecked = true;
                }
              }
            }
          }
        }
      }

      // 3. Glowing Arena Boost Pads (+18 m/s surge & nitro top-up)
      const pads = track.arenaBoostPads || [];
      if (car.boostPadCooldown <= 0 && !car.airborne) {
        for (let i = 0; i < pads.length; i++) {
          const bp = pads[i];
          const dx = car.x - bp.x;
          const dz = car.z - bp.z;
          if (Math.hypot(dx, dz) < Math.max(bp.width, bp.length) * 0.55) {
            const bfx = Math.sin(car.yaw);
            const bfz = Math.cos(car.yaw);
            const boostAdd = bp.impulseMps || 16;
            car.vx += bfx * boostAdd;
            car.vz += bfz * boostAdd;
            const padBaseMps = computeEffectiveMaxSpeedKmh(car) / 3.6;
            const padCapMps = car.nitroActive ? (padBaseMps + NITRO_FLAT_BOOST_MPS) : padBaseMps;
            const padSpd = Math.hypot(car.vx, car.vz);
            if (padSpd > padCapMps && padSpd > 1e-4) {
              car.vx *= padCapMps / padSpd;
              car.vz *= padCapMps / padSpd;
            }
            car.nitro = Math.min(100, car.nitro + 35);
            car.boostPadCooldown = 1.35;
            car.boostFlash = 1.4;
            car.cameraTrauma = Math.min(1, car.cameraTrauma + 0.18);
            addSkillPoints(car, 200, "BOOST PAD");
            events.boostPadHit = true;
            break;
          }
        }
      }

      // 4. Smashable Score Targets & Mid-Air Stunt Rings (with 12s auto-respawn)
      const targets = track.arenaTargets || [];
      for (let i = 0; i < targets.length; i++) {
        const tg = targets[i];
        if (!tg.active) {
          tg.respawnTimer = Math.max(0, (tg.respawnTimer || 0) - dt);
          if (tg.respawnTimer <= 0) tg.active = true;
          continue;
        }
        const dHoriz = Math.hypot(car.x - tg.x, car.z - tg.z);
        const dVert = Math.abs((car.y + 0.8) - tg.y);
        if (dHoriz < tg.radius && dVert < (tg.kind === "ring" ? 4.8 : 3.2)) {
          tg.active = false;
          tg.respawnTimer = 12.0;
          car.arenaScore = (car.arenaScore || 0) + tg.points;
          car.arenaTargetsHit = (car.arenaTargetsHit || 0) + 1;
          addSkillPoints(car, tg.points, tg.kind === "ring" ? "MID-AIR RING" : "TARGET SMASH");
          car.cameraTrauma = Math.min(1, car.cameraTrauma + 0.22);
          events.arenaTargetHit = { id: tg.id, kind: tg.kind, points: tg.points, x: tg.x, y: tg.y, z: tg.z };
        }
      }

      // 5. Central Elevated KOTH Crown Zone Check
      const cz = track.crownZone;
      car.inCrownZone = Boolean(
        cz &&
        Math.hypot(car.x - cz.x, car.z - cz.z) <= cz.radius &&
        car.y >= cz.y - 1.5
      );
    } else {
      const activeRailLimit = typeof proj.railLimit === "number" ? proj.railLimit : railLimit;
      const sign = Math.sign(proj.lateral);
      const throatOpen = (sign < 0 && Boolean(proj.railOpenLeft)) || (sign > 0 && Boolean(proj.railOpenRight));
      if (!throatOpen && Math.abs(proj.lateral) > activeRailLimit) {
        const excess = Math.abs(proj.lateral) - activeRailLimit;
        car.x -= proj.sample.rx * sign * excess;
        car.z -= proj.sample.rz * sign * excess;
        car.lateralOffset = sign * activeRailLimit;

        const tx = proj.sample.tx;
        const tz = proj.sample.tz;
        const nx = proj.sample.rx * sign;
        const nz = proj.sample.rz * sign;
        const vAlong = car.vx * tx + car.vz * tz;
        const vInto = car.vx * nx + car.vz * nz;
        const noseIntoRail = Math.sin(car.yaw) * nx + Math.cos(car.yaw) * nz;
        const dirAlong = Math.abs(vAlong) > 0.15
          ? Math.sign(vAlong)
          : Math.sign(Math.sin(car.yaw) * tx + Math.cos(car.yaw) * tz || 1);

        if (vInto > -0.05 || noseIntoRail > 0.01) {
          car.railRubbing = true;
          car.railRubSide = sign;

          if (noseIntoRail > 0) {
            const railYaw = Math.atan2(tx * dirAlong, tz * dirAlong);
            let yawDiff = railYaw - car.yaw;
            while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
            while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
            car.yaw += yawDiff * (1 - Math.exp(-16.0 * dt));
          }

          const postStepSpeedMps = Math.hypot(car.vx, car.vz);
          const baseRailSpd = Math.min(preStepSpeedMps, postStepSpeedMps);
          const wallFrictionScale = 1.0 - Math.min(0.32, 0.22 * dt);
          let rubSpeedMps;
          if (brake > 0.05) {
            rubSpeedMps = Math.max(0, postStepSpeedMps * wallFrictionScale - RAIL_RUB_DECEL_MPS2 * dt);
          } else if (baseRailSpd > 0.5) {
            rubSpeedMps = Math.max(0, baseRailSpd * wallFrictionScale - RAIL_RUB_DECEL_MPS2 * dt);
          } else {
            rubSpeedMps = Math.min(postStepSpeedMps, 2.5);
          }

          car.vx = tx * dirAlong * rubSpeedMps;
          car.vz = tz * dirAlong * rubSpeedMps;

          const slamStrength = Math.max(0, (vInto - 3.5) / 18.0);
          const vIntoKmh = vInto * 3.6;
          car.impactStrength = Math.min(1, slamStrength);
          if (vInto > 11.5) {
            car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.42, slamStrength * 0.45));
            events.heavyImpact = true;
            events.impactX = car.x;
            events.impactY = car.y + 0.6;
            events.impactZ = car.z;
            events.impactKmh = vIntoKmh;
          }
          if (vInto > 18.0) {
            breakSkillChain(car);
          }
          if (!playerGhosted && (car.wallDamageCooldown || 0) <= 0 && noseIntoRail > 0.48 && vIntoKmh >= 98.0 && !car.wrecked) {
            car.wallDamageCooldown = 0.6;
            car.damage = Math.min(1.0, (car.damage || 0) + (vIntoKmh - 88.0) / 92.0);
            if (vIntoKmh >= 135.0 || car.damage >= 1.0) {
              if (triggerPlayerWreck(car, -nx, -nz, vIntoKmh)) {
                events.playerWrecked = true;
              }
            }
          }
        }
      }
    }

    // Live Engineering Telemetry (G-Forces, Aero Downforce, 4-Wheel Raycast Suspension + Anti-Roll Bar)
    const rawGLong = Math.max(-2.4, Math.min(2.4, (vf - car.prevVf) / Math.max(0.005, dt * 9.81)));
    const rawGLat = Math.max(-2.4, Math.min(2.4, (((car.yawRate || 0) * vf) - ((vl - car.prevVl) / Math.max(0.005, dt))) / 9.81));
    const gSmooth = 1 - Math.exp(-10 * dt);
    car.gLong += (rawGLong - car.gLong) * gSmooth;
    car.gLat += (rawGLat - car.gLat) * gSmooth;
    car.prevVf = vf;
    car.prevVl = vl;
    const speedMag = Math.hypot(car.vx, car.vz);
    const liveDownforceN = Math.max(0, 0.5 * AIR_DENSITY_RHO * (0.88 * (spec.gripPeak / 26.0) * (0.72 + (pt.aeroDownforce !== undefined ? pt.aeroDownforce : 0.5) * 0.68)) * speedMag * speedMag);
    car.aeroDownforceN = liveDownforceN;
    car.downforceKg = Math.round(liveDownforceN / 9.81);

    // 4-Wheel Independent Raycast Spring-Damper Suspension along -y_car + Anti-Roll Bar
    const susp = car.suspension;
    if (susp) {
      const massKg = car.massKg || (spec && spec.massKg) || DEFAULT_CHASSIS_MASS_KG;
      const staticCornerN = (massKg * 9.81) * 0.25;
      const aeroCornerN = liveDownforceN * 0.25;
      const kSpring = susp.springK || 42000;
      const cDamper = susp.damperC || 4600;
      const kArb = susp.arbK || 14500;
      const maxTravel = susp.maxTravel || 0.18;
      const staticComp = Math.min(maxTravel * 0.65, staticCornerN / kSpring);

      // Weight Transfer deltas distributed per axle corner (dFz_long / 2, dFz_lat / 2)
      const wtSusp = computeWeightTransfer(
        massKg,
        car.gLong * 9.81,
        car.gLat * 9.81,
        CG_HEIGHT_M,
        WHEELBASE_M,
        TRACK_WIDTH_M,
        SCRATCH.wtOut
      );
      const pitchCornerDeltaN = -wtSusp.dfzLong * 0.5; // +front under braking (gLong < 0), +rear under accel
      const rollCornerDeltaN = wtSusp.dfzLat * 0.5;    // shifts load toward outside wheels
      const safeDt = Math.max(0.004, dt);

      const diffSlipRaw = car.airborne ? 0 : Math.min(1.0, Math.abs(car.gLat) * 0.22 * throttle + (handbrake ? 0.55 : 0) + (curAbsSlip > 0.14 ? curAbsSlip * 0.45 : 0));
      car.diffSlip += (diffSlipRaw - car.diffSlip) * (1 - Math.exp(-12 * dt));

      const useMeshRay = !car.airborne && SCRATCH.threeBound && SCRATCH.raycaster && _raycastSurfaces.length > 0 && (car.onRamp || nowOnFlatRamp);
      let groundedCount = 0;

      for (let w = 0; w < 4; w++) {
        const ox = WHEEL_OFFSETS_X[w];
        const oz = WHEEL_OFFSETS_Z[w];
        const isFront = w < 2;
        const isRight = (w & 1) === 1;

        susp.prevCompression[w] = susp.compression[w];
        if (car.airborne) {
          susp.compression[w] += (0 - susp.compression[w]) * (1 - Math.exp(-14 * dt));
          susp.compressionVel[w] = (susp.compression[w] - susp.prevCompression[w]) / safeDt;
          susp.springForceN[w] = 0;
          susp.damperForceN[w] = 0;
          susp.arbForceN[w] = 0;
          susp.normalLoadN[w] = 0;
          susp.wheelGrounded[w] = 0;
          susp.wheelOffsetY[w] = -0.075;
          susp.slipRatio[w] = 0;
          susp.slipAngleDeg[w] = 0;
          car.tireSlip[w] = 0;
        } else {
          const wx = car.x + nrx * ox + nfx * oz;
          const wz = car.z + nrz * ox + nfz * oz;
          let wheelGroundY = track.surfaceHeightAt ? track.surfaceHeightAt(wx, wz, proj, car.y) : groundY;
          if (useMeshRay) {
            // Cast suspension ray along chassis -y_car against registered flat ramp decks (zero allocation!)
            SCRATCH.vOrigin.set(wx, car.y + 0.95, wz);
            SCRATCH.vDir.set(0, -1, 0);
            SCRATCH.raycaster.set(SCRATCH.vOrigin, SCRATCH.vDir);
            SCRATCH.rayHits.length = 0;
            SCRATCH.raycaster.intersectObjects(_raycastSurfaces, false, SCRATCH.rayHits);
            if (SCRATCH.rayHits.length > 0) {
              const hitY = SCRATCH.rayHits[0].point.y;
              if (hitY > wheelGroundY - 0.15 && hitY < car.y + 0.65) {
                wheelGroundY = hitY;
              }
            }
          }
          const surfaceBump = Math.max(-0.07, Math.min(0.09, wheelGroundY - groundY));
          const dynamicLoadN = staticCornerN + aeroCornerN + (isFront ? pitchCornerDeltaN : -pitchCornerDeltaN) + (isRight ? rollCornerDeltaN : -rollCornerDeltaN);
          const targetComp = Math.max(0.0, Math.min(maxTravel, (dynamicLoadN / kSpring) + surfaceBump));

          const compDelta = targetComp - susp.compression[w];
          const compRate = Math.max(-1.8, Math.min(1.8, compDelta * 18.0));
          const nextComp = Math.max(0.0, Math.min(maxTravel, susp.compression[w] + compRate * dt));
          const compVel = (nextComp - susp.compression[w]) / safeDt;

          susp.compression[w] = nextComp;
          susp.compressionVel[w] = compVel;
          const fSpring = kSpring * nextComp;
          const fDamper = cDamper * compVel;
          susp.springForceN[w] = fSpring;
          susp.damperForceN[w] = fDamper;
          susp.wheelGrounded[w] = nextComp > 0.002 ? 1 : 0;
          if (susp.wheelGrounded[w]) groundedCount += 1;
          susp.wheelOffsetY[w] = Math.max(-0.075, Math.min(0.085, (nextComp - staticComp) * 1.15));

          const driveSlip = !isFront ? (throttle * (isRain ? 0.24 : 0.14) * (nitro ? 1.55 : 1.0) + (handbrake ? 0.85 : 0) + (isRight ? car.diffSlip * 0.12 : -car.diffSlip * 0.06)) : 0;
          const brakeSlip = brake * (isFront ? 0.34 : 0.22) * (isRain ? 1.35 : 1.0);
          const wheelSlipR = Math.max(0, Math.min(1.0, Math.abs(driveSlip - brakeSlip)));
          const wheelLatDeg = isFront
            ? (car.frontSlipDeg + (isRight ? 0.8 : -0.8) * Math.sign(car.steer || 0))
            : (car.rearSlipDeg + (handbrake ? Math.sign(vl || 1) * 10.0 : 0));

          susp.slipRatio[w] = wheelSlipR;
          susp.slipAngleDeg[w] = wheelLatDeg;
          car.tireSlip[w] = Math.min(1.0, Math.hypot(wheelSlipR, Math.min(1.0, Math.abs(wheelLatDeg) / 26.0)));
        }
      }

      // Anti-Roll Bar (ARB): F_arb = k_arb * (x_left - x_right) resisting chassis body roll
      if (!car.airborne) {
        const arbFront = kArb * (susp.compression[0] - susp.compression[1]);
        const arbRear = kArb * (susp.compression[2] - susp.compression[3]);
        susp.arbForceN[0] = arbFront;
        susp.arbForceN[1] = -arbFront;
        susp.arbForceN[2] = arbRear;
        susp.arbForceN[3] = -arbRear;
        for (let w = 0; w < 4; w++) {
          susp.normalLoadN[w] = Math.max(0, susp.springForceN[w] + susp.damperForceN[w] + susp.arbForceN[w] + aeroCornerN);
        }
      }
      car.groundedWheels = car.airborne ? 0 : groundedCount;

      const frontAvg = (susp.compression[0] + susp.compression[1]) * 0.5;
      const rearAvg = (susp.compression[2] + susp.compression[3]) * 0.5;
      const leftAvg = (susp.compression[0] + susp.compression[2]) * 0.5;
      const rightAvg = (susp.compression[1] + susp.compression[3]) * 0.5;
      const targetHeave = Math.max(-0.06, Math.min(0.06, staticComp - (frontAvg + rearAvg) * 0.5));
      const targetSuspPitch = Math.max(-0.065, Math.min(0.065, (frontAvg - rearAvg) * 0.58 - car.gLong * 0.022));
      const targetSuspRoll = nowOnFlatRamp
        ? 0
        : Math.max(-0.14, Math.min(0.14, (leftAvg - rightAvg) * 0.72 + roadBankRad * 0.85));

      const bodySmooth = 1 - Math.exp(-10.5 * dt);
      susp.heave += (targetHeave - susp.heave) * bodySmooth;
      susp.pitch += (targetSuspPitch - susp.pitch) * bodySmooth;
      susp.roll += (targetSuspRoll - susp.roll) * bodySmooth;
      susp.bankAngle = roadBankRad;
    } else if (car.airborne) {
      car.groundedWheels = 0;
      car.tireSlip[0] = 0; car.tireSlip[1] = 0; car.tireSlip[2] = 0; car.tireSlip[3] = 0;
    }

    const prevU = car.trackU;
    car.trackU = proj.u;
    car.raceTime += dt;

    // Sector Splits (S1 = 0.33, S2 = 0.66)
    const lapElapsed = car.raceTime - car.lapStartTime;
    const sectorMarks = [0.33, 0.66];
    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const m = sectorMarks[sIdx];
      if (prevU < m && car.trackU >= m && (car.trackU - prevU) < 0.2) {
        const prevBest = car.sectorBest[sIdx];
        if (prevBest > 0) {
          const delta = lapElapsed - prevBest;
          car.sectorDeltaGood = delta <= 0;
          car.sectorDeltaText = `S${sIdx + 1} ${delta <= 0 ? "" : "+"}${delta.toFixed(2)}s`;
          if (delta < 0) car.sectorBest[sIdx] = lapElapsed;
        } else {
          car.sectorBest[sIdx] = lapElapsed;
          car.sectorDeltaGood = true;
          car.sectorDeltaText = `S${sIdx + 1} ${lapElapsed.toFixed(2)}s`;
        }
        car.sectorDeltaFlash = 2.6;
      }
    }

    // Speed trap detection
    const trapU = track.speedTrapU;
    const crossedTrap = prevU < trapU && car.trackU >= trapU && (car.trackU - prevU) < 0.25;
    if (crossedTrap && car.speedTrapCooldown <= 0 && car.speedKmh > 65) {
      car.speedTrapCooldown = 8.0;
      const trapKmh = Math.round(car.speedKmh);
      car.speedTrapBannerKmh = trapKmh;
      car.speedTrapStars = trapKmh >= 225 ? 3 : trapKmh >= 180 ? 2 : 1;
      car.speedTrapFlash = 3.2;
      if (trapKmh > car.bestSpeedTrapKmh) car.bestSpeedTrapKmh = trapKmh;
      addSkillPoints(car, trapKmh * 2.5, "SPEED TRAP");
      events.speedTrapKmh = trapKmh;
    }

    // Drift Zone tracking
    const dz = track.driftZone;
    if (dz) {
      const inside = car.trackU >= dz.startU && car.trackU <= dz.endU;
      if (inside && !car.inDriftZone) {
        car.inDriftZone = true;
        car.driftZonePoints = 0;
      } else if (!inside && car.inDriftZone) {
        car.inDriftZone = false;
        const pts = Math.round(car.driftZonePoints);
        if (pts >= 150) {
          const t = dz.targets || [900, 2200, 4000];
          const stars = pts >= t[2] ? 3 : pts >= t[1] ? 2 : pts >= t[0] ? 1 : 0;
          car.driftZoneResultPts = pts;
          car.driftZoneResultStars = stars;
          car.driftZoneFlash = 3.4;
          if (pts > car.bestDriftZone) car.bestDriftZone = pts;
          addSkillPoints(car, pts * 0.5, "DRIFT ZONE");
          events.driftZonePts = pts;
        }
        car.driftZonePoints = 0;
      }
    }

    // Speed Zone average-speed tracking (Session 8)
    const sz = track.speedZone;
    if (sz) {
      const inSz = car.trackU >= sz.startU && car.trackU <= sz.endU;
      if (inSz && !car.inSpeedZone) {
        car.inSpeedZone = true;
        car.speedZoneSum = 0;
        car.speedZoneTime = 0;
        car.speedZoneAvgKmh = Math.round(car.speedKmh);
      } else if (inSz && car.inSpeedZone) {
        const offRoadPenalty = Math.abs(proj.lateral) > (track.ROAD_HALF_WIDTH + 0.5) ? 0.72 : 1.0;
        car.speedZoneSum += car.speedKmh * offRoadPenalty * dt;
        car.speedZoneTime += dt;
        car.speedZoneAvgKmh = Math.round(car.speedZoneSum / Math.max(0.05, car.speedZoneTime));
      } else if (!inSz && car.inSpeedZone) {
        car.inSpeedZone = false;
        if (car.speedZoneTime >= 1.2 && car.trackU > sz.endU) {
          const avgKmh = Math.round(car.speedZoneSum / Math.max(0.1, car.speedZoneTime));
          const t = sz.targets || [145, 190, 235];
          const stars = avgKmh >= t[2] ? 3 : avgKmh >= t[1] ? 2 : avgKmh >= t[0] ? 1 : 0;
          car.speedZoneResultKmh = avgKmh;
          car.speedZoneResultStars = stars;
          car.speedZoneFlash = 3.6;
          if (avgKmh > car.bestSpeedZoneKmh) car.bestSpeedZoneKmh = avgKmh;
          addSkillPoints(car, Math.round(avgKmh * 3.5), "SPEED ZONE");
          events.speedZoneAvgKmh = avgKmh;
          events.speedZoneStars = stars;
        }
        car.speedZoneSum = 0;
        car.speedZoneTime = 0;
      }
    }

    if (car.trackU >= 0.35 && car.trackU <= 0.70) {
      car._passedMidLap = true;
    }

    // Lap completion & Ghost snapshot promotion (guard against start-grid spawn wrap from u~0.996 -> 0.001)
    if (prevU > 0.82 && car.trackU < 0.18) {
      const lapDur = car.raceTime - car.lapStartTime;
      const isValidLapCross = Boolean(car._passedMidLap) || lapDur > 8.0;
      if (isValidLapCross) {
        car._passedMidLap = false;
        car.lapStartTime = car.raceTime;
        if (lapDur > 8.0) {
          events.lapCompletedSec = lapDur;
          if (car.bestLapSec <= 0 || lapDur < car.bestLapSec) {
            car.bestLapSec = lapDur;
            car.bestLapFrames = car.currentLapFrames.slice();
          }
        }
        car.currentLapFrames = [];
        if (car.unlimitedLaps) {
          car.lap += 1;
        } else if (car.lap >= car.maxLaps && !car.finished) {
          car.finished = true;
          bankSkillChain(car);
          events.raceFinished = true;
        } else {
          car.lap = Math.min(car.maxLaps, car.lap + 1);
        }
      } else {
        // First crossing of start/finish line off the launch grid: begin Lap 1 cleanly
        car.lapStartTime = car.raceTime;
      }
    }
    const signedTrackU = (car.lap <= 1 && !car._passedMidLap && car.trackU > 0.82)
      ? (car.trackU - 1.0)
      : car.trackU;
    car.raceProgress = (car.lap - 1) + signedTrackU;

    // Record best-lap ghost keyframes at 10Hz
    car.ghostSampleAccum += dt;
    if (car.ghostSampleAccum >= 0.1) {
      car.ghostSampleAccum = 0;
      car.currentLapFrames.push({
        t: car.raceTime - car.lapStartTime,
        x: car.x,
        y: car.y,
        z: car.z,
        yaw: car.yaw,
        pitch: car.pitch,
        roll: car.roll,
      });
      if (car.currentLapFrames.length > 1800) car.currentLapFrames.shift();
    }

    // Record Instant Rewind buffer at 20Hz (~6 seconds capacity)
    car.rewindAccum += dt;
    if (car.rewindAccum >= 0.05) {
      car.rewindAccum = 0;
      car.rewindBuffer.push({
        x: car.x,
        y: car.y,
        z: car.z,
        vx: car.vx,
        vz: car.vz,
        yaw: car.yaw,
        pitch: car.pitch,
        trackU: car.trackU,
        nitro: car.nitro,
      });
      if (car.rewindBuffer.length > 120) car.rewindBuffer.shift();
    }

    const activeTopLimitMps = effectiveMaxMps + NITRO_FLAT_BOOST_MPS * (car.nitroSpool || 0);
    const hardLimitMps = activeTopLimitMps;
    let speedMps = Math.hypot(car.vx, car.vz);
    if (speedMps > hardLimitMps && speedMps > 1e-4) {
      const capScale = hardLimitMps / speedMps;
      car.vx *= capScale;
      car.vz *= capScale;
      speedMps = hardLimitMps;
    }
    car.speedKmh = speedMps * 3.6;
    car.momentumKgMps = (car.massKg || (spec && spec.massKg) || 1565) * speedMps;
    const stepKm = (speedMps * dt) / 1000;
    car.distanceKm += stepKm;
    if (isRain) car.rainDistanceKm += stepKm;
    if (car.speedKmh > car.topSpeedKmh) {
      car.topSpeedKmh = car.speedKmh;
    }

    // 7-Speed Sequential Gearbox: ratios [3.60, 2.45, 1.82, 1.42, 1.15, 0.96, 0.82], final drive 3.45
    // Auto upshift at 8,450 RPM, auto downshift at 4,200 RPM (geared per car's Vmax + 30 km/h Nitro)
    const prevGear = car.gear;
    const gearboxRefTopMps = effectiveMaxMps + NITRO_FLAT_BOOST_MPS;
    if (car.launchArmed) {
      car.gear = 1;
      const nowPulse = typeof performance !== "undefined" ? performance.now() : Date.now();
      car.rpm = 5800 + Math.sin(nowPulse * 0.045) * 420;
    } else if (vf < -0.5) {
      car.gear = -1;
      car.rpm = RPM_IDLE + Math.min(4800, Math.abs(vf) * 180);
    } else if (car.transmission === "manual") {
      const g = Math.max(1, Math.min(7, car.manualGear || 1));
      car.gear = g;
      car.rpm = computeEngineRpmForGear(speedMps, g, effGearRatio, gearboxRefTopMps);
    } else {
      let g = Math.max(1, Math.min(7, prevGear > 0 ? prevGear : 1));
      let curRpm = computeEngineRpmForGear(speedMps, g, effGearRatio, gearboxRefTopMps);
      if (car.shiftCooldown <= 0) {
        while (g < 7 && curRpm >= RPM_UPSHIFT) {
          g += 1;
          curRpm = computeEngineRpmForGear(speedMps, g, effGearRatio, gearboxRefTopMps);
        }
        while (g > 1 && curRpm <= RPM_DOWNSHIFT) {
          g -= 1;
          curRpm = computeEngineRpmForGear(speedMps, g, effGearRatio, gearboxRefTopMps);
        }
      }
      car.gear = g;
      car.manualGear = g;
      car.rpm = curRpm;
    }
    // Brief authentic DCT/PDK torque interrupt + exhaust backfire flame pop on ICE upshifts/downshifts
    if (car.gear > prevGear && prevGear >= 1 && throttle > 0.25 && spec.audioProfile !== "ev" && car.shiftCooldown <= 0) {
      car.shiftCutTimer = 0.055;
      car.shiftCooldown = 0.22;
      car.shiftFlameTimer = 0.26;
    } else if (car.gear < prevGear && prevGear >= 2 && car.speedKmh > 60 && spec.audioProfile !== "ev") {
      car.shiftFlameTimer = Math.max(car.shiftFlameTimer || 0, 0.20);
    }

    if (!car.airborne) {
      const suspRoll = car.suspension ? car.suspension.roll : 0;
      const targetRoll = nowOnFlatRamp
        ? 0
        : (-car.steer * Math.min(1, car.speedKmh / 110) * 0.085 + suspRoll);
      car.roll += (targetRoll - car.roll) * (1 - Math.exp(-9 * dt));
    }

    car.wheelSpinAngle = ((car.wheelSpinAngle || 0) + (vf / WHEEL_RADIUS_M) * dt) % (Math.PI * 200);
    if (car.quat) writeEulerToQuat(car.yaw, car.pitch, car.roll, car.quat);

    const signedSlipDeg = Math.atan2(vl, Math.max(4.0, Math.abs(vf))) * 57.2958;
    car.signedDriftAngleDeg = signedSlipDeg;
    car.driftAngleDeg = Math.abs(signedSlipDeg);
    if (car.speedKmh > 38 && car.driftAngleDeg > 11) {
      const driftPerk = perks.driftKing ? 1.25 : 1.0;
      const gain = (car.driftAngleDeg * 6.5 + car.speedKmh * 1.1) * driftPerk * dt;
      addSkillPoints(car, gain, "DRIFT");
      if (car.inDriftZone) {
        car.driftZonePoints += gain * 1.25;
      }
    } else if (car.activeSkillPoints > 0) {
      car.skillTimer -= dt;
      if (car.skillTimer <= 0) {
        bankSkillChain(car);
      }
    }

    return events;
  }

  function sampleGhostPose(car) {
    const frames = car.bestLapFrames;
    if (!frames || frames.length < 2) return null;
    const t = car.raceTime - car.lapStartTime;
    if (t <= frames[0].t) return frames[0];
    const last = frames[frames.length - 1];
    if (t >= last.t) return last;
    let lo = 0;
    let hi = frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = frames[lo];
    const b = frames[hi];
    const f = (t - a.t) / Math.max(0.001, b.t - a.t);
    let dy = ((b.yaw - a.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (dy < -Math.PI) dy += Math.PI * 2;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      z: a.z + (b.z - a.z) * f,
      yaw: a.yaw + dy * f,
      pitch: a.pitch + (b.pitch - a.pitch) * f,
      roll: a.roll + (b.roll - a.roll) * f,
    };
  }

  function createAiRivals(track, carModels) {
    const configs = carModels.aiRivals || [];
    return configs.map((c) => {
      const s = track.sampleAtProgress(c.u);
      const spec = resolveSpec(carModels, c.vehicle);
      const initSpeed = c.baseSpeed * 0.35;
      const massKg = (spec && spec.massKg) || 1450;
      return {
        ...c,
        spec,
        massKg,
        homeLane: c.lane,
        lap: 1,
        progress: c.u,
        speedMps: initSpeed,
        vx: s.tx * initSpeed,
        vz: s.tz * initSpeed,
        momentumKgMps: massKg * initSpeed,
        knockTimer: 0,
        yawVel: 0,
        hitCooldown: 0,
        rpm: 1600,
        gear: 1,
        shiftCutTimer: 0,
        x: s.x + s.rx * c.lane,
        y: s.y,
        z: s.z + s.rz * c.lane,
        yaw: Math.atan2(s.tx, s.tz),
        pitch: -s.ty * 0.65,
        roll: 0,
        activeShortcutId: null,
        shortcutFrac: 0,
      };
    });
  }

  function stepAiRivals(rivals, player, track, dt, locked, weather) {
    if (locked) return;
    const isRain = weather === "rain";
    const railLimit = typeof track.RAIL_LIMIT === "number" ? track.RAIL_LIMIT : (track.ROAD_HALF_WIDTH + 1.17);
    for (let i = 0; i < rivals.length; i++) {
      const bot = rivals[i];
      const spec = bot.spec || {
        massKg: 1450,
        powerKw: 420,
        peakTractionG: 1.15,
        dragArea: 0.62,
        brakeForce: 13.5,
        maxSpeedMps: 86,
        nitroMaxSpeedMps: 98,
        audioProfile: "turbo",
        gearThresholdsKmh: [0, 62, 114, 168, 224, 286, 330],
      };
      const massKg = bot.massKg || spec.massKg || 1450;
      bot.massKg = massKg;
      if (bot.shiftCutTimer > 0) bot.shiftCutTimer = Math.max(0, bot.shiftCutTimer - dt);
      if (bot.shiftCooldown > 0) bot.shiftCooldown = Math.max(0, bot.shiftCooldown - dt);
      if (bot.hitCooldown > 0) bot.hitCooldown = Math.max(0, bot.hitCooldown - dt);
      if (bot.spawnGhostTimer > 0) bot.spawnGhostTimer = Math.max(0, bot.spawnGhostTimer - dt);

      // Free-body knockback skid & dramatic 360-degree 3D tumble when wrecked by a heavy collision
      if (bot.wrecked || bot.knockTimer > 0) {
        bot.knockTimer = Math.max(0, (bot.knockTimer || 0) - dt);
        bot.wreckScraping = false;
        const skidDrag = Math.exp((bot.wrecked ? -1.42 : -1.55) * dt);
        bot.vx *= skidDrag;
        bot.vz *= skidDrag;
        bot.x += bot.vx * dt;
        bot.z += bot.vz * dt;
        bot.yaw += (bot.yawVel || 0) * dt;
        bot.yawVel = (bot.yawVel || 0) * Math.exp((bot.wrecked ? -1.25 : -2.8) * dt);

        const proj = track.projectPoint(bot.x, bot.z, bot.y);
        const botRailLimit = typeof proj.railLimit === "number" ? proj.railLimit : railLimit;
        if (Math.abs(proj.lateral) > botRailLimit) {
          const sign = Math.sign(proj.lateral);
          const excess = Math.abs(proj.lateral) - botRailLimit;
          bot.x -= proj.sample.rx * sign * excess;
          bot.z -= proj.sample.rz * sign * excess;
          const nx = proj.sample.rx * sign;
          const nz = proj.sample.rz * sign;
          const vInto = bot.vx * nx + bot.vz * nz;
          if (vInto > 0) {
            bot.vx -= 1.25 * vInto * nx;
            bot.vz -= 1.25 * vInto * nz;
            bot.yawVel = -(bot.yawVel || 0) * 0.72;
          }
        }

        const prevU = bot.u;
        bot.u = proj.u;
        if (prevU > 0.85 && bot.u < 0.15) bot.lap += 1;
        bot.progress = (bot.lap - 1) + bot.u;
        const groundYBot = proj.sample.y;

        if (bot.wrecked) {
          bot.wreckTimer = Math.max(0, (bot.wreckTimer || 0) - dt);
          bot.vy = (bot.vy || 0) - 20.5 * dt;
          bot.y = (bot.y !== undefined ? bot.y : groundYBot) + bot.vy * dt;
          bot.roll = (bot.roll || 0) + (bot.rollVel || 0) * dt;
          bot.pitch = (bot.pitch || 0) + (bot.pitchVel || 0) * dt;

          const botLift = computeWreckChassisLift(bot.roll, bot.pitch);
          const botFloorY = groundYBot + botLift;
          if (bot.y <= botFloorY) {
            bot.y = botFloorY;
            const hitSpd = -(bot.vy || 0);
            if (hitSpd > 2.0) {
              bot.vy = hitSpd * 0.36;
              bot.vx *= 0.88;
              bot.vz *= 0.88;
              bot.rollVel = (bot.rollVel || 0) * 0.78;
              bot.pitchVel = (bot.pitchVel || 0) * 0.72;
            } else {
              bot.vy = 0;
              bot.rollVel = (bot.rollVel || 0) * Math.exp(-3.4 * dt);
              bot.pitchVel = (bot.pitchVel || 0) * Math.exp(-4.0 * dt);
              const wr = Math.atan2(Math.sin(bot.roll), Math.cos(bot.roll));
              const tgt = Math.abs(wr) > Math.PI * 0.5 ? (wr >= 0 ? Math.PI : -Math.PI) : 0;
              if (Math.abs(bot.rollVel) < 2.2) {
                bot.rollVel += ((bot.roll + (tgt - wr)) - bot.roll) * 14.0 * dt;
              }
              bot.pitch += (0 - Math.atan2(Math.sin(bot.pitch), Math.cos(bot.pitch))) * (1 - Math.exp(-5.0 * dt));
            }
            if (Math.hypot(bot.vx, bot.vz) > 3.2) {
              bot.wreckScraping = true;
            }
          }
          // Smoothly blend upright in the final 0.45s so AI rival never snaps 90 degrees in 1 frame
          if (bot.wreckTimer > 0 && bot.wreckTimer < 0.45) {
            const wr = Math.atan2(Math.sin(bot.roll), Math.cos(bot.roll));
            const wp = Math.atan2(Math.sin(bot.pitch), Math.cos(bot.pitch));
            const blend = 1 - Math.exp(-10.0 * dt);
            bot.roll = wr * (1 - blend);
            bot.pitch = wp + (-proj.sample.ty * 0.65 - wp) * blend;
            bot.rollVel = 0;
            bot.pitchVel = 0;
            bot.y = Math.max(groundYBot, bot.y + (groundYBot - bot.y) * blend);
          }
          if (bot.wreckTimer <= 0) {
            bot.wrecked = false;
            bot.wreckScraping = false;
            bot.knockTimer = 0;
            bot.vy = 0;
            bot.roll = 0;
            bot.pitch = -proj.sample.ty * 0.65;
            bot.rollVel = 0;
            bot.pitchVel = 0;
            bot.yawVel = 0;
            bot.y = groundYBot;
            bot.spawnGhostTimer = 2.0;
          }
        } else {
          bot.roll = Math.max(-0.22, Math.min(0.22, (bot.yawVel || 0) * 0.04));
          bot.y = groundYBot;
          bot.pitch = -proj.sample.ty * 0.65;
        }

        bot.speedMps = Math.hypot(bot.vx, bot.vz);
        bot.momentumKgMps = massKg * bot.speedMps;
        bot.lane = Math.max(-(track.ROAD_HALF_WIDTH - 1.5), Math.min(track.ROAD_HALF_WIDTH - 1.5, proj.lateral));
        continue;
      }

      const sNow = track.sampleAtProgress(bot.u);
      const sAhead = track.sampleAtProgress((bot.u + 0.018) % 1);
      const turnDot = Math.max(-1, Math.min(1, sNow.tx * sAhead.tx + sNow.tz * sAhead.tz));
      const cornerSeverity = Math.max(0, Math.min(1, (1.0 - turnDot) * 9.5));

      const gap = player.raceProgress - bot.progress;
      const botSpecMaxMps = Math.max(spec.maxSpeedMps || 64, resolveCarSpeedLadder(spec).baseKmh / 3.6);
      const rubberBand = Math.max(-10, Math.min(22, gap * 115));
      const botPaceBase = Math.max(bot.baseSpeed, Math.min(botSpecMaxMps * 0.82, bot.baseSpeed * 1.15));
      const cornerCap = Math.min(MAX_NORMAL_TOP_MPS, botSpecMaxMps) * (1.0 - cornerSeverity * 0.38);
      const targetSpeed = Math.max(26, Math.min(cornerCap, botPaceBase + rubberBand));

      const speedDelta = targetSpeed - bot.speedMps;
      const aiThrottle = speedDelta > 0.3 ? Math.min(1.0, 0.32 + speedDelta * 0.22) : 0;
      const aiBrake = speedDelta < -1.8 ? Math.min(1.0, (-speedDelta - 1.2) * 0.14) : 0;

      const longRes = computeRealWorldLongitudinal(
        spec,
        {
          vf: bot.speedMps,
          rpm: bot.rpm || 2600,
          shiftCutTimer: bot.shiftCutTimer || 0,
          airborne: false,
          launchArmed: false,
          launchBoostTimer: 0,
          draftFactor: 0,
        },
        { throttle: aiThrottle, brake: aiBrake, nitro: false },
        {
          dt,
          isRain,
          slopeSin: sNow.ty || 0,
          engScale: 1.0,
          effGearRatio: 1.0,
          effectiveMaxMps: botSpecMaxMps,
          aeroTopScale: 1.0,
          aeroDragScale: 1.0,
          tireTractionBonus: 1.0,
          brakeScale: 1.0,
          nitroUpgScale: 1.0,
          nitroPower: 1.0,
        }
      );
      bot.speedMps = Math.max(0, longRes.vf);

      // Track AI rival gear & RPM for realistic powerband + shift cuts with hysteresis
      const kmh = bot.speedMps * 3.6;
      const gears = spec.gearThresholdsKmh || [0, 62, 114, 168, 224, 286, 330];
      const prevGear = bot.gear || 1;
      let g = Math.max(1, Math.min(6, prevGear));
      while (g < 6 && kmh >= (gears[g] || 360)) g += 1;
      while (g > 1 && kmh < (gears[g - 1] || 0) - 6.0) g -= 1;
      bot.gear = g;
      const gLo = gears[g - 1] || 0;
      const gHi = gears[g] || 320;
      const frac = Math.max(0, Math.min(1, (kmh - gLo) / Math.max(1, gHi - gLo)));
      bot.rpm = 1350 + frac * 7650;
      if (g > prevGear && aiThrottle > 0.3 && spec.audioProfile !== "ev" && (bot.shiftCooldown || 0) <= 0) {
        bot.shiftCutTimer = 0.075;
        bot.shiftCooldown = 0.65;
      }

      // Session 11 — AI Rival Split-Shortcut Branch Selection & Smooth Pathing
      const scList = track.shortcuts || [];
      let activeSc = (bot.activeShortcutId && track.shortcutMap) ? track.shortcutMap[bot.activeShortcutId] : null;
      const prevU = bot.u;

      if (activeSc) {
        const dFrac = (bot.speedMps * dt) / Math.max(20, activeSc.totalLength || 200);
        bot.shortcutFrac = (bot.shortcutFrac || 0) + dFrac;
        if (bot.shortcutFrac >= 1.0) {
          bot.u = activeSc.endU;
          bot.activeShortcutId = null;
          bot.shortcutFrac = 0;
          activeSc = null;
        }
      } else {
        const du = (bot.speedMps * dt) / track.totalLength;
        bot.u = (bot.u + du) % 1;
        if (scList.length > 0) {
          for (let si = 0; si < scList.length; si++) {
            const sc = scList[si];
            const crossedEntry = prevU <= sc.startU && bot.u >= sc.startU && (bot.u - prevU) < 0.15;
            if (crossedEntry && ((bot.lap + i + si) % 2 === 0)) {
              bot.activeShortcutId = sc.id;
              bot.shortcutFrac = 0.02;
              activeSc = sc;
              break;
            }
          }
        }
      }

      let s;
      let laneClamp = Math.max(2.0, track.ROAD_HALF_WIDTH - 1.8);
      if (activeSc && track.sampleBranchAtFrac) {
        s = track.sampleBranchAtFrac(activeSc, bot.shortcutFrac);
        bot.u = s.uMain;
        laneClamp = Math.max(1.8, activeSc.ROAD_HALF_WIDTH - 1.6);
      } else {
        s = track.sampleAtProgress(bot.u);
      }
      if (prevU > 0.85 && bot.u < 0.15) bot.lap += 1;
      bot.progress = (bot.lap - 1) + bot.u;

      const homeLane = typeof bot.homeLane === "number" ? bot.homeLane : bot.lane;
      bot.lane += (homeLane - bot.lane) * (1 - Math.exp(-1.8 * dt));
      const waveLane = Math.max(-laneClamp, Math.min(laneClamp, bot.lane + Math.sin(bot.progress * Math.PI * 8 + i * 2) * 1.1));
      bot.x = s.x + s.rx * waveLane;
      bot.y = s.y;
      bot.z = s.z + s.rz * waveLane;
      bot.vx = s.tx * bot.speedMps;
      bot.vz = s.tz * bot.speedMps;
      bot.momentumKgMps = massKg * bot.speedMps;
      bot.yaw = Math.atan2(s.tx, s.tz);
      bot.pitch = -s.ty * 0.65;
      bot.roll *= Math.exp(-6 * dt);
    }
  }

  function computeRacePosition(player, rivals) {
    let rank = 1;
    for (let i = 0; i < rivals.length; i++) {
      if (rivals[i].progress > player.raceProgress) rank += 1;
    }
    return rank;
  }

  function startHeadToHeadDuel(player, rivals, track) {
    if (!rivals || !rivals.length) return null;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < rivals.length; i++) {
      const d = Math.hypot(rivals[i].x - player.x, rivals[i].z - player.z);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const targetSpanU = 0.26;
    const targetProgress = player.raceProgress + targetSpanU;
    const finishU = ((targetProgress % 1) + 1) % 1;
    const finishSample = track.sampleAtProgress(finishU);

    // Position challenged rival right alongside the player for a fair open-world rolling showdown
    const rival = rivals[bestIdx];
    const startU = (player.trackU + 0.008) % 1;
    const rs = track.sampleAtProgress(startU);
    rival.u = startU;
    rival.lap = player.lap + (player.trackU + 0.008 >= 1 ? 1 : 0);
    rival.progress = player.raceProgress + 0.008;
    rival.x = rs.x + rs.rx * (rival.lane || 3.0);
    rival.y = rs.y;
    rival.z = rs.z + rs.rz * (rival.lane || 3.0);
    rival.speedMps = Math.max(rival.baseSpeed * 0.85, (player.speedKmh / 3.6) * 0.96);

    return {
      active: true,
      rivalIndex: bestIdx,
      rivalName: rival.name,
      targetProgress,
      finishU,
      finishX: finishSample.x,
      finishY: finishSample.y,
      finishZ: finishSample.z,
      remainingM: Math.round(targetSpanU * track.totalLength),
      gapM: 0,
      result: null,
      flashTimer: 0,
    };
  }

  function stepHeadToHeadDuel(duel, player, rivals, track, dt) {
    if (!duel) return null;
    if (!duel.active) {
      if (duel.flashTimer > 0) duel.flashTimer = Math.max(0, duel.flashTimer - dt);
      return null;
    }
    const rival = rivals[duel.rivalIndex];
    if (!rival) {
      duel.active = false;
      return null;
    }
    const remPlayer = Math.max(0, (duel.targetProgress - player.raceProgress) * track.totalLength);
    duel.remainingM = Math.round(remPlayer);
    duel.gapM = Math.round((player.raceProgress - rival.progress) * track.totalLength);

    if (player.raceProgress >= duel.targetProgress) {
      duel.active = false;
      duel.result = "win";
      duel.flashTimer = 4.0;
      return { finished: true, won: true, rivalName: duel.rivalName };
    }
    if (rival.progress >= duel.targetProgress) {
      duel.active = false;
      duel.result = "loss";
      duel.flashTimer = 4.0;
      return { finished: true, won: false, rivalName: duel.rivalName };
    }
    return null;
  }

  // Session 12 — Horizon Arcade / Forzathon Live 3-Round Stunt Blitz
  const ARCADE_ROUNDS = [
    { round: 1, title: "SPEED BLITZ", desc: "Hold 140+ km/h & hit Speed Traps", target: 1200, unit: "PTS", duration: 48 },
    { round: 2, title: "DRIFT SHOWCASE", desc: "Throw drifts & chain sideways angles", target: 2600, unit: "PTS", duration: 48 },
    { round: 3, title: "STUNT FINALE", desc: "Score Nitro, Drift, High-Speed & Near-Miss PTS", target: 2200, unit: "PTS", duration: 52 },
  ];

  function createArcadeSession(track) {
    const r0 = ARCADE_ROUNDS[0];
    const startU = 0.08;
    const s = track && track.sampleAtProgress ? track.sampleAtProgress(startU) : { x: 0, y: 0, z: 0 };
    return {
      active: true,
      roundIndex: 0,
      round: r0.round,
      title: r0.title,
      desc: r0.desc,
      target: r0.target,
      unit: r0.unit,
      progress: 0,
      timeLeft: r0.duration,
      blimpU: startU,
      blimpX: s.x,
      blimpY: s.y + 34,
      blimpZ: s.z,
      totalScore: 0,
      completed: false,
      failed: false,
      flashTimer: 0,
      rewardCr: 8000,
      rewardXp: 2500,
      rewardFp: 60,
    };
  }

  function stepArcadeSession(arcade, player, track, dt, extraDelta) {
    if (!arcade || !arcade.active) return null;
    arcade.timeLeft = Math.max(0, arcade.timeLeft - dt);

    // Move floating Festival Blimp smoothly ahead of the circuit
    arcade.blimpU = (arcade.blimpU + dt * 0.014) % 1;
    if (track && track.sampleAtProgress) {
      const bs = track.sampleAtProgress(arcade.blimpU);
      arcade.blimpX = bs.x;
      arcade.blimpY = bs.y + 34;
      arcade.blimpZ = bs.z;
    }

    let gain = Math.max(0, Number(extraDelta) || 0);
    if (player) {
      if (arcade.roundIndex === 0) {
        if (player.speedKmh >= 135) {
          gain += (player.speedKmh - 105) * dt * 1.45;
        }
      } else if (arcade.roundIndex === 1) {
        if (player.driftAngleDeg >= 10 && player.speedKmh >= 45) {
          gain += player.driftAngleDeg * (player.speedKmh / 48) * dt * 4.2;
        }
      } else {
        if (player.airborne) gain += 420 * dt;
        if (player.nitroActive && player.speedKmh >= 120) gain += 210 * dt;
        if (player.driftAngleDeg >= 12 && player.speedKmh >= 50) gain += 165 * dt;
        if (player.speedKmh >= 190) gain += 110 * dt;
      }
    }

    if (gain > 0) {
      const speedDemonMult = (player && player.masteryPerks && player.masteryPerks.speedDemon && (player.speedKmh || 0) >= 180) ? 1.2 : 1.0;
      const effGain = gain * speedDemonMult;
      arcade.progress = Math.min(arcade.target, arcade.progress + effGain);
      arcade.totalScore += effGain;
    }

    if (arcade.progress >= arcade.target) {
      if (arcade.roundIndex < ARCADE_ROUNDS.length - 1) {
        arcade.roundIndex += 1;
        const nxt = ARCADE_ROUNDS[arcade.roundIndex];
        arcade.round = nxt.round;
        arcade.title = nxt.title;
        arcade.desc = nxt.desc;
        arcade.target = nxt.target;
        arcade.unit = nxt.unit;
        arcade.progress = 0;
        arcade.timeLeft = nxt.duration;
        return { roundCleared: nxt.round - 1, nextRound: nxt.round, nextTitle: nxt.title };
      }
      arcade.active = false;
      arcade.completed = true;
      arcade.flashTimer = 4.6;
      return { finished: true, won: true, rewardCr: arcade.rewardCr, rewardXp: arcade.rewardXp, rewardFp: arcade.rewardFp };
    }

    if (arcade.timeLeft <= 0) {
      arcade.active = false;
      arcade.failed = true;
      arcade.flashTimer = 4.0;
      return { finished: true, won: false, rewardCr: 1200, rewardXp: 400, rewardFp: 15 };
    }
    return null;
  }

  // Session 13 — The Eliminator: 3-Round Open-World Knockout Survival Showdown
  const ELIMINATOR_ROUNDS = [
    { round: 1, title: "PACE SURVIVAL", desc: "Hold 155+ km/h to survive the 1st knockout drop", target: 16, unit: "SEC", duration: 36 },
    { round: 2, title: "HUNTER PURSUIT", desc: "Hold the lead over the Chaser Rival to eliminate them", target: 14, unit: "SEC", duration: 40 },
    { round: 3, title: "FINAL SHOWDOWN", desc: "Beat the Finalist to the Crimson Eliminator Gate!", target: 100, unit: "%", duration: 48 },
  ];

  function createEliminatorSession(track, player, rivals) {
    const r0 = ELIMINATOR_ROUNDS[0];
    const startProg = player ? (player.raceProgress || 0) : 0;
    const finishU = ((startProg + 0.22) % 1 + 1) % 1;
    const fs = track && track.sampleAtProgress ? track.sampleAtProgress(finishU) : { x: 0, y: 0, z: 0 };
    const totalRivals = Math.max(3, (rivals && rivals.length) || 3);
    return {
      active: true,
      roundIndex: 0,
      round: r0.round,
      title: r0.title,
      desc: r0.desc,
      target: r0.target,
      unit: r0.unit,
      progress: 0,
      timeLeft: r0.duration,
      driversLeft: totalRivals + 1,
      eliminatedCount: 0,
      chaserIndex: 0,
      chaserName: (rivals && rivals[0] && rivals[0].name) || "APEX CHASER",
      showdownStartProgress: startProg,
      showdownTargetProgress: startProg + 0.22,
      finishU,
      finishX: fs.x,
      finishY: fs.y,
      finishZ: fs.z,
      remainingM: Math.round(0.22 * ((track && track.totalLength) || 1800)),
      gapM: 0,
      completed: false,
      failed: false,
      flashTimer: 0,
      rewardCr: 10000,
      rewardXp: 3000,
      rewardSp: 2,
      rewardSpins: 1,
    };
  }

  function stepEliminatorSession(elim, player, rivals, track, dt) {
    if (!elim) return null;
    if (!elim.active) {
      if (elim.flashTimer > 0) elim.flashTimer = Math.max(0, elim.flashTimer - dt);
      return null;
    }
    elim.timeLeft = Math.max(0, elim.timeLeft - dt);
    const totalLen = (track && track.totalLength) || 1800;
    const chaser = (rivals && rivals[elim.chaserIndex]) || null;

    if (elim.roundIndex === 0) {
      // Round 1: Pace Survival — hold 155+ km/h
      if (player && (player.speedKmh || 0) >= 155) {
        const paceBoost = player.speedKmh >= 220 ? 1.25 : 1.0;
        elim.progress = Math.min(elim.target, elim.progress + dt * paceBoost);
      }
      if (elim.progress >= elim.target) {
        elim.roundIndex = 1;
        const r1 = ELIMINATOR_ROUNDS[1];
        elim.round = r1.round;
        elim.title = r1.title;
        elim.desc = r1.desc;
        elim.target = r1.target;
        elim.unit = r1.unit;
        elim.progress = 0;
        elim.timeLeft = r1.duration;
        elim.eliminatedCount += 1;
        elim.driversLeft = Math.max(2, elim.driversLeft - 1);
        // Position Chaser Rival just behind player to start the intense Hunter Pursuit
        if (rivals && rivals.length && player && track && track.sampleAtProgress) {
          elim.chaserIndex = Math.min(1, rivals.length - 1);
          const chaseBot = rivals[elim.chaserIndex];
          elim.chaserName = chaseBot.name || "APEX CHASER";
          const behindU = (((player.trackU || 0) - 0.014) % 1 + 1) % 1;
          const bs = track.sampleAtProgress(behindU);
          chaseBot.u = behindU;
          chaseBot.lap = Math.max(1, (player.lap || 1) - ((player.trackU || 0) < 0.014 ? 1 : 0));
          chaseBot.progress = Math.max(0, (player.raceProgress || 0) - 0.014);
          chaseBot.x = bs.x + bs.rx * (chaseBot.lane || 2.8);
          chaseBot.y = bs.y;
          chaseBot.z = bs.z + bs.rz * (chaseBot.lane || 2.8);
          chaseBot.speedMps = Math.max(46, (player.speedKmh || 140) / 3.6 * 0.94);
        }
        return { roundCleared: 1, nextRound: 2, nextTitle: r1.title, eliminatedName: "RIVAL KNOCKED OUT" };
      }
    } else if (elim.roundIndex === 1) {
      // Round 2: Hunter Pursuit — stay ahead of Chaser Rival at 120+ km/h
      const gapM = chaser && player ? Math.round(((player.raceProgress || 0) - (chaser.progress || 0)) * totalLen) : 25;
      elim.gapM = gapM;
      if (player && (player.speedKmh || 0) >= 120 && gapM >= -6) {
        const leadMult = gapM >= 25 ? 1.2 : 1.0;
        elim.progress = Math.min(elim.target, elim.progress + dt * leadMult);
      }
      if (elim.progress >= elim.target) {
        elim.roundIndex = 2;
        const r2 = ELIMINATOR_ROUNDS[2];
        elim.round = r2.round;
        elim.title = r2.title;
        elim.desc = r2.desc;
        elim.target = r2.target;
        elim.unit = r2.unit;
        elim.progress = 0;
        elim.timeLeft = r2.duration;
        elim.eliminatedCount += 1;
        elim.driversLeft = 2; // Final 1v1 Showdown!

        const curProg = player ? (player.raceProgress || 0) : 0;
        const spanU = 0.22;
        elim.showdownStartProgress = curProg;
        elim.showdownTargetProgress = curProg + spanU;
        elim.finishU = ((elim.showdownTargetProgress % 1) + 1) % 1;
        if (track && track.sampleAtProgress) {
          const fs = track.sampleAtProgress(elim.finishU);
          elim.finishX = fs.x;
          elim.finishY = fs.y;
          elim.finishZ = fs.z;
        }
        elim.remainingM = Math.round(spanU * totalLen);

        // Line up Finalist right beside the player for the Final Showdown
        if (rivals && rivals.length && player && track && track.sampleAtProgress) {
          elim.chaserIndex = Math.min(2, rivals.length - 1);
          const boss = rivals[elim.chaserIndex];
          elim.chaserName = boss.name || "FINALIST";
          const startU = ((player.trackU || 0) + 0.006) % 1;
          const bs = track.sampleAtProgress(startU);
          boss.u = startU;
          boss.lap = (player.lap || 1) + ((player.trackU || 0) + 0.006 >= 1 ? 1 : 0);
          boss.progress = curProg + 0.006;
          boss.x = bs.x + bs.rx * (boss.lane || -2.8);
          boss.y = bs.y;
          boss.z = bs.z + bs.rz * (boss.lane || -2.8);
          boss.speedMps = Math.max(50, (player.speedKmh || 150) / 3.6 * 0.96);
        }
        return { roundCleared: 2, nextRound: 3, nextTitle: r2.title, eliminatedName: "FINAL 1V1 SHOWDOWN!" };
      }
    } else {
      // Round 3: Final Showdown — first to Crimson Eliminator Finish Gate wins!
      const span = Math.max(0.01, elim.showdownTargetProgress - elim.showdownStartProgress);
      const pProg = player ? (player.raceProgress || 0) : 0;
      const pct = Math.max(0, Math.min(100, ((pProg - elim.showdownStartProgress) / span) * 100));
      elim.progress = pct;
      elim.remainingM = Math.max(0, Math.round((elim.showdownTargetProgress - pProg) * totalLen));
      elim.gapM = chaser ? Math.round((pProg - (chaser.progress || 0)) * totalLen) : 0;

      if (pProg >= elim.showdownTargetProgress) {
        elim.active = false;
        elim.completed = true;
        elim.driversLeft = 1;
        elim.eliminatedCount += 1;
        elim.flashTimer = 5.0;
        return {
          finished: true,
          won: true,
          rewardCr: elim.rewardCr,
          rewardXp: elim.rewardXp,
          rewardSp: elim.rewardSp,
          rewardSpins: elim.rewardSpins,
        };
      }
      if (chaser && (chaser.progress || 0) >= elim.showdownTargetProgress) {
        elim.active = false;
        elim.failed = true;
        elim.flashTimer = 4.2;
        return { finished: true, won: false, rewardCr: 2000, rewardXp: 650, rewardSp: 0, rewardSpins: 0 };
      }
    }

    if (elim.timeLeft <= 0) {
      elim.active = false;
      elim.failed = true;
      elim.flashTimer = 4.2;
      return { finished: true, won: false, rewardCr: 1500, rewardXp: 500, rewardSp: 0, rewardSpins: 0 };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // REVISED CORE GAME MODE CONTROLLERS (Circuit/Sprint, Drift Trial 1x-5x, Arena Showdown)
  // ---------------------------------------------------------------------------

  function createRaceSession(mode, track, maxLaps, rivals) {
    const isSprint = mode === "sprint";
    const cps = (track && track.checkpoints) || [];
    const totalCheckpoints = isSprint ? Math.max(4, Math.min(cps.length, 6)) : cps.length;
    const totalLaps = isSprint ? 1 : Math.max(1, Number(maxLaps) || 3);
    const totalLen = (track && track.totalLength) || 1800;
    const sprintTargetU = isSprint ? (cps[totalCheckpoints - 1] ? cps[totalCheckpoints - 1].u : 0.78) : totalLaps;
    const refLapSec = Math.max(24, totalLen / 64);
    const refSplitSec = [];
    for (let i = 0; i < totalCheckpoints; i++) {
      refSplitSec.push(((i + 1) / Math.max(1, cps.length)) * refLapSec);
    }
    const totalRacers = Array.isArray(rivals) ? 1 + rivals.length : Math.max(1, Number(rivals) || 4);
    return {
      active: true,
      mode: isSprint ? "sprint" : "circuit",
      kind: isSprint ? "sprint" : "circuit",
      checkpoints: cps,
      totalLaps,
      lap: 1,
      nextCpIndex: 0,
      checkpointsPassed: 0,
      totalCheckpoints,
      sprintTargetU,
      elapsedSec: 0,
      finishTimeSec: 0,
      lapStartSec: 0,
      bestLapSec: 0,
      lastSplitDeltaSec: 0,
      splitFlashTimer: 0,
      splitFlash: 0,
      refSplitSec,
      missedRecoveryFlash: 0,
      position: 1,
      totalDrivers: totalRacers,
      totalRacers,
      finished: false,
      podium: [],
    };
  }

  function stepRaceSession(session, car, rivals, track, dt, remotePeers) {
    if (!session || !session.active || !car || !track) return null;
    session.elapsedSec += dt;
    if (session.splitFlashTimer > 0) session.splitFlashTimer = Math.max(0, session.splitFlashTimer - dt);
    session.splitFlash = session.splitFlashTimer;
    if (session.missedRecoveryFlash > 0) session.missedRecoveryFlash = Math.max(0, session.missedRecoveryFlash - dt);

    const cps = track.checkpoints || [];
    session.checkpoints = cps;
    const curCp = cps[session.nextCpIndex] || null;
    let recovered = false;
    let checkpointHit = false;

    if (curCp) {
      const distToCp = Math.hypot(car.x - curCp.x, car.z - curCp.z);
      const cpRadius = curCp.radius || (track.ROAD_HALF_WIDTH + 6);
      const passedGate = distToCp <= cpRadius + 5.5;
      if (passedGate) {
        checkpointHit = true;
        const lapElapsed = session.elapsedSec - session.lapStartSec;
        const ref = session.refSplitSec[session.nextCpIndex] || lapElapsed;
        session.lastSplitDeltaSec = lapElapsed - ref;
        session.splitFlashTimer = 2.6;
        session.splitFlash = 2.6;
        session.checkpointsPassed += 1;
        session.nextCpIndex += 1;

        if (session.mode === "sprint" && session.nextCpIndex >= session.totalCheckpoints) {
          session.finished = true;
          session.active = false;
          session.finishTimeSec = session.elapsedSec;
        } else if (session.mode === "circuit" && session.nextCpIndex >= cps.length) {
          const lapDur = session.elapsedSec - session.lapStartSec;
          if (lapDur > 6 && (session.bestLapSec <= 0 || lapDur < session.bestLapSec)) {
            session.bestLapSec = lapDur;
          }
          session.lapStartSec = session.elapsedSec;
          session.nextCpIndex = 0;
          if (session.lap >= session.totalLaps) {
            session.finished = true;
            session.active = false;
            session.finishTimeSec = session.elapsedSec;
          } else {
            session.lap += 1;
          }
        }
      } else if (!track.isArena) {
        // Missed-checkpoint auto-recovery: if player drives > 0.14 track fraction past missed gate, recover smoothly
        const cpU = curCp.wrappedU;
        let ahead = car.trackU - cpU;
        if (ahead < -0.5) ahead += 1;
        if (ahead > 0.5) ahead -= 1;
        if (ahead > 0.14 && ahead < 0.42) {
          const prevIdx = (session.nextCpIndex - 1 + cps.length) % cps.length;
          const recCp = cps[prevIdx] || curCp;
          placeCarAtSpawnPad(car, { index: car.spawnIndex || 0, x: recCp.x, y: recCp.y, z: recCp.z, yaw: recCp.yaw }, track, 3.0);
          session.missedRecoveryFlash = 2.6;
          recovered = true;
        }
      }
    }

    // Real-time race position across human LAN racers + AI fill-in racers using lap, checkpoint progress & longitudinal spline distance
    const totalLen = Math.max(500, Number(track && track.totalLength) || 3200);
    const totalCps = Math.max(1, session.totalCheckpoints || 8);
    const signedGridU = (lapNum, cpNum, uVal) => (lapNum <= 1 && cpNum === 0 && uVal > 0.82 ? (uVal - 1.0) : uVal);
    const racers = [];
    const pLap = Math.max(1, Math.floor(car.lap || 1));
    const pU = typeof car.trackU === "number" ? (((car.trackU % 1) + 1) % 1) : 0;
    const pCp = Math.max(0, Math.floor(session.checkpointsPassed || car.checkpointIndex || 0));
    const pSignedU = signedGridU(pLap, pCp, pU);
    const playerProg = session.mode === "sprint"
      ? (session.checkpointsPassed / totalCps) + (Math.max(0, pSignedU) * 0.08)
      : (typeof car.raceProgress === "number" ? car.raceProgress : ((pLap - 1) + pSignedU));
    const playerLongM = session.mode === "sprint"
      ? playerProg * totalLen
      : ((pLap - 1) + pSignedU) * totalLen;
    const playerScore = (pLap - 1) * (totalLen * 10) + (pCp / totalCps) * (totalLen * 0.45) + playerLongM;
    racers.push({
      id: car.id || "local-player",
      name: car.callsign || "YOU",
      isPlayer: true,
      isRemote: false,
      isAi: false,
      pfpId: car.pfpId || "apex_driver",
      driverLevel: Math.max(0, Number(car.driverLevel || 0)),
      carClass: car.carClass || "A",
      lap: pLap,
      cp: pCp,
      progress: playerProg,
      longitudinalM: playerLongM,
      splineScore: playerScore,
      vehicle: car.spec ? car.spec.name : "GT",
      bestLapSec: Number(car.bestLapSec || 0),
      pingMs: Math.max(1, Number(car.pingMs || 12)),
    });

    const peers = remotePeers || [];
    for (let i = 0; i < peers.length; i++) {
      const rp = peers[i];
      if (!rp || rp.eliminated) continue;
      const rLap = Math.max(1, Math.floor(rp.lap || 1));
      let rU = 0;
      if (track && typeof track.projectPoint === "function" && Number.isFinite(rp.x) && Number.isFinite(rp.z)) {
        const proj = track.projectPoint(rp.x, rp.z, rp.y || 0);
        rU = proj && typeof proj.u === "number" ? (((proj.u % 1) + 1) % 1) : 0;
      } else if (typeof rp.progress === "number") {
        rU = Math.max(0, Math.min(0.9999, rp.progress - Math.floor(rp.progress)));
      }
      const rCp = typeof rp.cp === "number"
        ? Math.max(0, Math.floor(rp.cp))
        : (rLap <= 1 && rU > 0.82 && (Number(rp.progress) || 0) <= 0.05 ? 0 : Math.floor(((rLap - 1) + rU) * totalCps));
      const rSignedU = signedGridU(rLap, rCp, rU);
      const rProg = typeof rp.progress === "number" && rp.progress > 0 ? rp.progress : ((rLap - 1) + rSignedU);
      const rLongM = ((rLap - 1) + rSignedU) * totalLen;
      const rScore = (rLap - 1) * (totalLen * 10) + (rCp / totalCps) * (totalLen * 0.45) + rLongM;
      racers.push({
        id: rp.id || `peer-${i}`,
        name: rp.callsign || "PEER",
        isPlayer: false,
        isRemote: true,
        isAi: false,
        pfpId: rp.pfpId || rp.pfp_id || "apex_helmet_cyan",
        driverLevel: Math.max(0, Number(rp.driverLevel ?? rp.driver_level ?? 0)),
        carClass: rp.carClass || "S",
        lap: rLap,
        cp: rCp,
        progress: rProg,
        longitudinalM: rLongM,
        splineScore: rScore,
        vehicle: rp.vehicle || "Online",
        bestLapSec: Number(rp.bestLapSec || rp.best_lap || 0),
        finishTimeSec: Number(rp.finishTimeSec || rp.finish_time || 0),
        pingMs: Math.max(1, Number(rp.pingMs || rp.ping_ms || 14)),
      });
    }

    const aiList = rivals || [];
    const maxAiFill = peers.length > 0 ? Math.max(0, 8 - racers.length) : aiList.length;
    for (let i = 0; i < Math.min(aiList.length, maxAiFill); i++) {
      const r = aiList[i];
      if (!r || r.eliminated) continue;
      const rProg = session.mode === "sprint"
        ? Math.min(1.15, (r.progress || 0) / Math.max(0.2, session.sprintTargetU))
        : (r.progress || 0);
      const rLap = Math.max(1, Math.floor(r.lap || (Math.floor(Math.max(0, rProg)) + 1)));
      const rU = ((rProg % 1) + 1) % 1;
      const rCp = rProg < 0 ? 0 : Math.floor(rProg * totalCps);
      const rSignedU = rProg < 0 ? rProg : signedGridU(rLap, rCp, rU);
      const rLongM = ((rLap - 1) + rSignedU) * totalLen;
      const rScore = (rLap - 1) * (totalLen * 10) + (rCp / totalCps) * (totalLen * 0.45) + rLongM;
      racers.push({
        id: r.id || `ai-${i + 1}`,
        name: r.name || `RIVAL ${i + 1}`,
        isPlayer: false,
        isRemote: false,
        isAi: true,
        pfpId: r.pfpId || "apex_helmet_cyan",
        driverLevel: Math.max(0, Number(r.driverLevel ?? (i + 2))),
        carClass: r.carClass || "A",
        lap: rLap,
        cp: rCp,
        progress: rProg,
        longitudinalM: rLongM,
        splineScore: rScore,
        vehicle: r.spec ? r.spec.name : (r.vehicle || "Rival"),
        bestLapSec: Number(r.bestLapSec || 0),
        pingMs: 0,
      });
    }

    racers.sort((a, b) => b.splineScore - a.splineScore);
    session.totalDrivers = racers.length;
    session.totalRacers = racers.length;
    session.position = Math.max(1, racers.findIndex((r) => r.isPlayer) + 1);

    if (session.finished) {
      session.finishTimeSec = session.elapsedSec;
      const estLapSec = Math.max(12, session.elapsedSec / Math.max(1, session.totalLaps || 1));
      session.podium = racers.map((r, idx) => {
        const finSec = r.isPlayer
          ? session.elapsedSec
          : (r.finishTimeSec > 0
            ? r.finishTimeSec
            : Math.max(5, session.elapsedSec + (playerProg - r.progress) * 28 + (idx - (session.position - 1)) * 0.65));
        const bLapSec = r.bestLapSec > 1
          ? r.bestLapSec
          : Math.max(8, finSec / Math.max(1, session.totalLaps || 1) - 0.4);
        return {
          rank: idx + 1,
          id: r.id,
          name: r.name,
          isPlayer: r.isPlayer,
          isRemote: r.isRemote,
          isAi: r.isAi,
          pfpId: r.pfpId,
          driverLevel: r.driverLevel,
          carClass: r.carClass,
          vehicle: r.vehicle,
          lap: r.lap,
          cp: r.cp,
          bestLapSec: bLapSec,
          finishTimeSec: finSec,
          pingMs: r.pingMs,
          estLapSec,
        };
      });
      return { finished: true, podium: session.podium, position: session.position, recovered, recoveredMissedCp: recovered, checkpointHit };
    }
    return {
      finished: false,
      recovered,
      recoveredMissedCp: recovered,
      checkpointHit,
      nextCheckpoint: cps[session.nextCpIndex] || null,
      distToNextM: curCp ? Math.round(Math.hypot(car.x - curCp.x, car.z - curCp.z)) : 0,
    };
  }

  function createDriftTrialSession(durationSec) {
    return {
      active: true,
      durationSec: Number(durationSec) || 75,
      timeLeft: Number(durationSec) || 75,
      bankedScore: 0,
      liveDriftPts: 0,
      activePts: 0,
      multiplier: 1,
      combo: 1,
      bestCombo: 1,
      driftHoldSec: 0,
      straightSec: 0,
      bestComboPts: 0,
      brokenFlash: 0,
      bankedFlash: 0,
      lastBankedAmount: 0,
      finished: false,
      targets: [4000, 10000, 18000],
      podium: [],
    };
  }

  function stepDriftTrialSession(dtSession, car, stepEvents, dt, rivals) {
    if (!dtSession || !dtSession.active || !car) return null;
    dtSession.timeLeft = Math.max(0, dtSession.timeLeft - dt);
    if (dtSession.brokenFlash > 0) dtSession.brokenFlash = Math.max(0, dtSession.brokenFlash - dt);
    if (dtSession.bankedFlash > 0) dtSession.bankedFlash = Math.max(0, dtSession.bankedFlash - dt);

    const slipDeg = Math.abs(car.driftAngleDeg || 0);
    const speedKmh = car.speedKmh || 0;
    const wallHit = Boolean((stepEvents && stepEvents.heavyImpact) || (car.impactStrength || 0) > 0.35);
    const spunOut = slipDeg > 108 || (dtSession.liveDriftPts > 80 && speedKmh < 14);
    let bankedDelta = 0;
    let comboBroken = false;

    if (wallHit || spunOut) {
      if (dtSession.liveDriftPts > 20) {
        dtSession.liveDriftPts = 0;
        dtSession.multiplier = 1;
        dtSession.driftHoldSec = 0;
        dtSession.straightSec = 0;
        dtSession.brokenFlash = 1.6;
        comboBroken = true;
      }
    } else if (slipDeg >= 10 && speedKmh >= 34 && !car.airborne) {
      dtSession.straightSec = 0;
      dtSession.driftHoldSec += dt;
      dtSession.multiplier = Math.min(5, 1 + Math.floor(dtSession.driftHoldSec / 2.4));
      if (dtSession.multiplier > (dtSession.bestCombo || 1)) dtSession.bestCombo = dtSession.multiplier;
      const angleFactor = Math.min(65, slipDeg) * 5.8;
      const speedFactor = Math.min(220, speedKmh) * 1.45;
      dtSession.liveDriftPts += (angleFactor + speedFactor) * dt;
    } else if (dtSession.liveDriftPts > 0) {
      dtSession.straightSec += dt;
      if (dtSession.straightSec >= 0.65) {
        const gained = Math.round(dtSession.liveDriftPts * dtSession.multiplier);
        dtSession.bankedScore += gained;
        dtSession.lastBankedAmount = gained;
        bankedDelta = gained;
        if (gained > dtSession.bestComboPts) dtSession.bestComboPts = gained;
        dtSession.liveDriftPts = 0;
        dtSession.multiplier = 1;
        dtSession.driftHoldSec = 0;
        dtSession.straightSec = 0;
        dtSession.bankedFlash = 1.6;
      }
    }

    dtSession.combo = dtSession.multiplier;
    dtSession.activePts = Math.round(dtSession.liveDriftPts);
    car.driftTrialScore = dtSession.bankedScore;
    car.driftTrialActivePts = dtSession.activePts;
    car.driftTrialCombo = dtSession.multiplier;
    car.driftTrialBrokenFlash = dtSession.brokenFlash;

    if (dtSession.timeLeft <= 0) {
      if (dtSession.liveDriftPts > 0) {
        const gained = Math.round(dtSession.liveDriftPts * dtSession.multiplier);
        dtSession.bankedScore += gained;
        bankedDelta += gained;
        dtSession.liveDriftPts = 0;
        dtSession.activePts = 0;
      }
      dtSession.active = false;
      dtSession.finished = true;
      const aiBench = (rivals || []).slice(0, 3).map((r, i) => ({
        name: r.name || `DRIFTER ${i + 1}`,
        isPlayer: false,
        score: Math.round(6200 + i * 3800),
      }));
      const all = [{ name: "YOU", isPlayer: true, score: dtSession.bankedScore }, ...aiBench];
      all.sort((a, b) => b.score - a.score);
      dtSession.podium = all.map((entry, idx) => ({ rank: idx + 1, ...entry }));
      return { finished: true, score: dtSession.bankedScore, podium: dtSession.podium, bankedDelta, comboBroken };
    }
    return { finished: false, bankedScore: dtSession.bankedScore, liveDriftPts: dtSession.activePts, multiplier: dtSession.multiplier, bankedDelta, comboBroken };
  }

  function createArenaSession(durationSec, rivals) {
    const srcRivals = (rivals && rivals.length > 0)
      ? rivals
      : [
          { name: "NOVA [AI]" },
          { name: "KENJI [AI]" },
          { name: "VORTEX [AI]" },
        ];
    const aiContenders = srcRivals.map((r, i) => ({
      id: `ai-${i}`,
      name: r.name || `ARENA ${i + 1}`,
      score: 0,
      hasCrown: false,
      rate: 28 + (i % 3) * 14,
      burstTimer: 4 + i * 2.5,
    }));
    const initialBoard = [
      { rank: 1, id: "player", name: "YOU", isPlayer: true, score: 0, hasCrown: false },
      ...aiContenders.map((b, i) => ({ rank: i + 2, id: b.id, name: b.name, isPlayer: false, score: 0, hasCrown: false })),
    ];
    return {
      active: true,
      durationSec: Number(durationSec) || 120,
      timeLeft: Number(durationSec) || 120,
      playerScore: 0,
      crownHoldSec: 0,
      targetsSmashed: 0,
      inCrownZone: false,
      aiContenders,
      leaderboard: initialBoard,
      finished: false,
      podium: [],
    };
  }

  function stepArenaSession(arena, car, track, stepEvents, dt, remotePeers, playerName) {
    if (!arena || !arena.active || !car) return null;
    arena.timeLeft = Math.max(0, arena.timeLeft - dt);

    if (stepEvents && stepEvents.arenaTargetHit) {
      arena.playerScore += stepEvents.arenaTargetHit.points || 250;
      arena.targetsSmashed += 1;
    }

    const cz = track && track.crownZone;
    const inCrown = Boolean(car.inCrownZone);
    arena.inCrownZone = inCrown;
    if (inCrown && cz) {
      arena.crownHoldSec += dt;
      arena.playerScore += (cz.pointsPerSec || 120) * dt;
    }
    car.arenaScore = Math.round(arena.playerScore);
    car.arenaTargetsHit = arena.targetsSmashed;

    for (let i = 0; i < arena.aiContenders.length; i++) {
      const bot = arena.aiContenders[i];
      bot.burstTimer -= dt;
      bot.hasCrown = !inCrown && i === 0 && (Math.floor(arena.timeLeft / 12) % 2 === 0);
      bot.score += (bot.rate + (bot.hasCrown ? 65 : 0)) * dt;
      if (bot.burstTimer <= 0) {
        bot.score += 250;
        bot.burstTimer = 7.5 + (i % 3) * 2.2;
      }
    }

    const board = [
      { id: "player", name: playerName || "YOU", isPlayer: true, score: Math.round(arena.playerScore), hasCrown: inCrown },
      ...arena.aiContenders.map((b) => ({ id: b.id, name: b.name, isPlayer: false, score: Math.round(b.score), hasCrown: b.hasCrown })),
      ...(remotePeers || []).map((rp) => ({ id: rp.id, name: rp.callsign || "PEER", isPlayer: false, score: Math.round(rp.arenaScore || 0), hasCrown: Boolean(rp.hasCrown) })),
    ];
    board.sort((a, b) => b.score - a.score);
    arena.leaderboard = board.map((row, idx) => ({ rank: idx + 1, ...row }));

    if (arena.timeLeft <= 0) {
      arena.active = false;
      arena.finished = true;
      arena.podium = arena.leaderboard.slice(0, 6);
      return { finished: true, podium: arena.podium, score: Math.round(arena.playerScore) };
    }
    return { finished: false, leaderboard: arena.leaderboard, inCrownZone: inCrown };
  }

  const api = {
    FIXED_DT,
    MAX_FRAME_DT,
    DEFAULT_CHASSIS_MASS_KG,
    CG_HEIGHT_M,
    WHEELBASE_M,
    TRACK_WIDTH_M,
    WHEEL_RADIUS_M,
    WHEEL_OFFSETS_X,
    WHEEL_OFFSETS_Z,
    AIR_GRAVITY_MPS2,
    GEAR_RATIOS,
    FINAL_DRIVE,
    RPM_IDLE,
    RPM_REDLINE,
    RPM_UPSHIFT,
    RPM_DOWNSHIFT,
    NITRO_MULT,
    SURFACE_MU,
    NITRO_FLAT_BOOST_KMH,
    NITRO_FLAT_BOOST_MPS,
    ROSTER_SPEED_LADDER,
    MAX_NORMAL_TOP_KMH,
    MAX_NORMAL_TOP_MPS,
    MAX_NITRO_TOP_KMH,
    MAX_NITRO_TOP_MPS,
    TARGET_SHOCKWAVE_TOP_KMH,
    TARGET_SHOCKWAVE_TOP_MPS,
    bindThree,
    setRaycastSurfaces,
    getRaycastSurfaceCount,
    computeWeightTransfer,
    computeAeroForces,
    computePacejkaFrictionCircle,
    computeEngineRpmForGear,
    computeEffectiveMaxSpeedKmh,
    pacejkaLateral,
    pacejkaMagic,
    sampleEngineTorqueNm,
    computeSpeedSensitiveSteerLock,
    computeRealWorldLongitudinal,
    createPlayerVehicle,
    setVehicleSpec,
    setRosterCarStats,
    placeCarAtSpawnPad,
    resetCarToSafeNode,
    teleportToPoint,
    computeWreckChassisLift,
    triggerPlayerWreck,
    resolveVehicleCollision,
    setUpgrades,
    setProTune,
    setMasteryPerks,
    applyRaceBoosters,
    estimateCarMetrics,
    computePerformanceIndex,
    setTransmissionMode,
    shiftManualGear,
    addSkillPoints,
    bankSkillChain,
    breakSkillChain,
    triggerRewind,
    teleportToTrackU,
    stepPlayerVehicle,
    sampleGhostPose,
    createAiRivals,
    stepAiRivals,
    computeRacePosition,
    startHeadToHeadDuel,
    stepHeadToHeadDuel,
    createArcadeSession,
    stepArcadeSession,
    createEliminatorSession,
    stepEliminatorSession,
    createRaceSession,
    stepRaceSession,
    createDriftTrialSession,
    stepDriftTrialSession,
    createArenaSession,
    stepArenaSession,
    ARCADE_ROUNDS,
    ELIMINATOR_ROUNDS,
    CAR_MASTERY_PERKS,
  };

  if (typeof window !== "undefined") {
    window.ApexPhysics = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
