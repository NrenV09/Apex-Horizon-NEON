// Apex Horizon — Session 7 Pacejka Dynamics, Danger Sign Airtime, Bonus Boards, Slipstream, Drift Zones & Live Telemetry
(function () {
  "use strict";

  function pacejkaLateral(slipRad, peakForce) {
    return peakForce * Math.sin(1.42 * Math.atan(7.2 * slipRad));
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
    return {
      vehicleKey: key,
      spec,
      massKg: spec.massKg || 1565,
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
      steer: 0,
      rpm: 1050,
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
      driftAngleDeg: 0,
      // Airtime & Danger Sign Jump Stunts
      airborne: false,
      onRamp: false,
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
      // Live Engineering Telemetry
      gLat: 0,
      gLong: 0,
      prevVf: 0,
      prevVl: 0,
      downforceKg: 0,
      tireSlip: [0, 0, 0, 0],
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
      // Best-lap ghost recording
      currentLapFrames: [],
      bestLapFrames: null,
      ghostSampleAccum: 0,
      // Instant Rewind ring buffer (last ~6s @ 20Hz)
      rewindBuffer: [],
      rewindAccum: 0,
      rewindingFlash: 0,
    };
  }

  function setVehicleSpec(car, carModels, vehicleKey, tuningModels, tuningKey) {
    if (vehicleKey) {
      car.vehicleKey = vehicleKey;
      car.spec = resolveSpec(carModels, vehicleKey);
      car.massKg = (car.spec && car.spec.massKg) || 1565;
    }
    if (tuningModels) {
      const t = resolveTuning(tuningModels, tuningKey || car.tuningKey);
      car.tuningKey = t.key;
      car.tuning = t;
    }
  }

  function resolveVehicleCollision(player, npc, minSep) {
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

    // Inverse-mass weighted positional separation so bodies don't remain overlapped
    const overlap = (sepDist - dist) + 0.08;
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
      // High-speed impact (> 100 km/h): transfer 50% of player's Kinetic Energy to push NPC away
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

      // Keep player carrying forward with gentle glancing deflection (never slamming to 0 km/h)
      let pDirX = f1x - nx * 0.12;
      let pDirZ = f1z - nz * 0.12;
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
      // Normal-speed impact (<= 100 km/h): 2D conservation of linear momentum (e = 0.35)
      const relVx = v2x - v1x;
      const relVz = v2z - v1z;
      const relVn = relVx * nx + relVz * nz;
      if (relVn < 0) {
        const restitution = 0.35;
        const impulseJ = (-(1 + restitution) * relVn) / invSum;
        newV1x = v1x - (impulseJ / mPlayer) * nx;
        newV1z = v1z - (impulseJ / mPlayer) * nz;
        newV2x = v2x + (impulseJ / mNpc) * nx;
        newV2z = v2z + (impulseJ / mNpc) * nz;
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

    // Trigger free-body knockback skid & spin on local NPC vehicles
    const knockDur = highSpeedKeTransfer
      ? Math.min(2.8, 1.35 + v1 / 48)
      : Math.min(1.4, 0.55 + Math.abs(newV2 - v2) / 18);
    if (typeof npc.knockTimer === "number") {
      npc.knockTimer = Math.max(npc.knockTimer, knockDur);
      const cross = v1x * nz - v1z * nx;
      npc.yawVel = Math.max(-5.2, Math.min(5.2, Math.sign(cross || 1) * (highSpeedKeTransfer ? 2.4 + Math.min(2.5, v1 / 25) : 1.1)));
    }
    if (typeof npc.hitCooldown === "number") {
      npc.hitCooldown = 0.35;
    }

    const pPlayerAfter = { x: mPlayer * newV1x, z: mPlayer * newV1z, mag: mPlayer * newV1 };
    const pNpcAfter = { x: mNpc * newV2x, z: mNpc * newV2z, mag: mNpc * newV2 };
    const kePlayerAfter = 0.5 * mPlayer * newV1 * newV1;
    const keNpcAfter = 0.5 * mNpc * newV2 * newV2;

    const result = {
      highSpeedKeTransfer,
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

  function setUpgrades(car, upgrades) {
    if (!car || !upgrades) return;
    car.upgrades = {
      engine: Math.max(0, Math.min(3, Number(upgrades.engine) || 0)),
      tires: Math.max(0, Math.min(3, Number(upgrades.tires) || 0)),
      brakes: Math.max(0, Math.min(3, Number(upgrades.brakes) || 0)),
      nitro: Math.max(0, Math.min(3, Number(upgrades.nitro) || 0)),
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
    const spec = (car && car.spec) || { maxSpeedMps: 90, driveForce: 37, gripPeak: 25 };
    const upg = (car && car.upgrades) || { engine: 0, tires: 0, brakes: 0, nitro: 0 };
    const pt = (car && car.proTune) || { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 };
    const tuning = (car && car.tuning) || { gearRatio: 1.0, gripScale: 1.0 };
    const engScale = 1.0 + (upg.engine || 0) * 0.045;
    const effGear = (tuning.gearRatio || 1.0) * pt.finalDrive;
    const aeroTopPenalty = 1.0 + (0.5 - pt.aeroDownforce) * 0.06;
    const topSpeedKmh = Math.round(spec.maxSpeedMps * Math.pow(engScale, 0.85) * effGear * aeroTopPenalty * 3.6);
    const massKg = (spec.massKg || 1480) * 1.08;
    const isEv = spec.audioProfile === "ev";
    const powerW = (spec.powerKw || 380) * 1000 * (isEv ? 0.90 : 0.83) * engScale;
    const tractionAcc = (spec.peakTractionG || 1.15) * 9.81 * (1.0 / Math.pow(effGear, 0.35));
    const avgPowerAcc = powerW / (massKg * 19.2);
    const eff0to100Acc = Math.min(tractionAcc * 0.88, avgPowerAcc * 0.94);
    const shiftPenalty = isEv ? 0.08 : 0.28;
    const zeroTo100Sec = Math.max(1.8, Math.min(8.5, Number((27.78 / Math.max(3.6, eff0to100Acc) + shiftPenalty).toFixed(2))));
    const aeroKgAt250 = Math.round(0.058 * (250 / 3.6) * (250 / 3.6) * (spec.gripPeak / 26.0) * (0.72 + pt.aeroDownforce * 0.68));
    const latGripG = Number(((spec.gripPeak * (1 + (upg.tires || 0) * 0.06) * (tuning.gripScale || 1) * (1 + pt.tireGripBias)) / 18.2).toFixed(2));
    return { topSpeedKmh, zeroTo100Sec, aeroKgAt250, latGripG };
  }

  function computeRealWorldLongitudinal(spec, state, controls, env) {
    const dt = Math.max(0.0001, (env && env.dt) || (1 / 60));
    const isRain = Boolean(env && env.isRain);
    const vf = Number(state && state.vf) || 0;
    const throttle = Math.max(0, Math.min(1, Number(controls && controls.throttle) || 0));
    const brake = Math.max(0, Math.min(1, Number(controls && controls.brake) || 0));
    const nitro = Boolean(controls && controls.nitro);
    const airborne = Boolean(state && state.airborne);
    const launchArmed = Boolean(state && state.launchArmed);
    const launchBoost = (state && state.launchBoostTimer > 0) ? 1.18 : 1.0;
    const draftFactor = Math.max(0, Math.min(1, Number(state && state.draftFactor) || 0));
    const shiftCutScale = (state && state.shiftCutTimer > 0) ? 0.18 : 1.0;

    const engScale = (env && env.engScale) || 1.0;
    const effGearRatio = (env && env.effGearRatio) || 1.0;
    const aeroTopScale = (env && env.aeroTopScale) || 1.0;
    const aeroDragScale = (env && env.aeroDragScale) || 1.0;
    const tireTractionBonus = (env && env.tireTractionBonus) || 1.0;
    const brakeScale = (env && env.brakeScale) || 1.0;
    const nitroUpgScale = (env && env.nitroUpgScale) || 1.0;
    const nitroPower = (env && env.nitroPower) || 1.0;
    const slopeSin = Math.max(-0.22, Math.min(0.22, Number(env && env.slopeSin) || 0));

    const isEv = spec.audioProfile === "ev";
    const massKg = spec.massKg || 1480;
    // Gear-dependent rotational inertia: ~9% in 1st gear tapering to ~2% in top gears (exact textbook automotive dynamics)
    const rotInertiaFactor = isEv ? 1.03 : (1.02 + 0.07 * Math.max(0, 1.0 - Math.abs(vf) / 55.0));
    const effMassKg = massKg * rotInertiaFactor;
    const basePowerKw = spec.powerKw || ((spec.driveForce || 34) * 10.5);
    const drivetrainEff = isEv ? 0.90 : 0.86;

    const curKmh = Math.max(0, vf) * 3.6;
    const rpmFracBand = Math.max(0, Math.min(1, (((state && state.rpm) || 2200) - 1200) / 7200));
    const powerBand = isEv
      ? (1.02 - Math.min(0.16, (curKmh / 350) * 0.16))
      : (0.82 + 0.20 * Math.sin(Math.min(1, rpmFracBand) * Math.PI * 0.82));

    // Smooth clutch engagement & turbo spool from standstill (instant torque for EV)
    const spoolScale = isEv ? 1.0 : (0.72 + 0.28 * Math.min(1.0, Math.max(0, vf) / 9.0));

    let manualGearScale = 1.0;
    if (state && state.transmission === "manual" && vf >= -0.25 && Array.isArray(spec.gearThresholdsKmh)) {
      const gears = spec.gearThresholdsKmh;
      const mg = Math.max(1, Math.min(6, state.manualGear || 1));
      const gLo = (gears[mg - 1] || 0) * effGearRatio;
      const gHi = (gears[mg] || 320) * effGearRatio;
      if (curKmh > gHi * 1.04) {
        manualGearScale = 0.08;
      } else if (curKmh < gLo * 0.55 && mg > 1) {
        manualGearScale = 0.62;
      } else {
        manualGearScale = 1.05;
      }
    }

    const accelScale = 1.0 / Math.pow(effGearRatio, 0.45);
    const draftBoost = 1.0 + draftFactor * 0.14;
    const nitroPowerMult = nitro ? (1.48 * Math.pow(nitroUpgScale, 0.6) * nitroPower) : 1.0;

    const wheelPowerW = basePowerKw * 1000 * drivetrainEff * engScale * powerBand * nitroPowerMult * draftBoost * manualGearScale;
    const wetTractionScale = isRain ? 0.86 : 1.0;
    const peakTractionForceN = massKg * (spec.peakTractionG || 1.15) * 9.81 * wetTractionScale * tireTractionBonus * launchBoost * (nitro ? 1.18 : 1.0) * accelScale;
    const powerLimitedForceN = wheelPowerW / Math.max(9.8, Math.abs(vf));
    const driveForceN = (airborne || launchArmed) ? 0 : throttle * Math.min(peakTractionForceN, powerLimitedForceN) * spoolScale * shiftCutScale;

    const realBrakeBase = (spec.brakeForce || 13.2) > 25 ? (spec.brakeForce * 0.25) : (spec.brakeForce || 13.2);
    const brakeForceN = (airborne || launchArmed)
      ? 0
      : (brake > 0 ? massKg * brake * (vf > 0.8 ? realBrakeBase * brakeScale * (isRain ? 0.84 : 1.0) : 7.8) : 0.0);

    // Real-World Aerodynamic Drag (0.5 * rho * CdA * v^2), Rolling Resistance (Crr * m * g) & Hill Grade Gravity
    const dragArea = (spec.dragArea || 0.62) * aeroDragScale;
    const aeroDragN = 0.5 * 1.225 * dragArea * (1.0 - draftFactor * 0.28) * vf * vf;
    const rollDragN = airborne ? (0.03 * massKg) : (massKg * (0.014 * 9.81 + (throttle < 0.05 && vf > 2 ? 0.42 : 0)));
    const dragForceN = Math.sign(vf) * (aeroDragN + rollDragN);
    const gradeForceN = airborne ? 0 : (massKg * 9.81 * slopeSin);

    const driveAcc = driveForceN / effMassKg;
    const brakeAcc = brakeForceN / effMassKg;
    const dragAcc = dragForceN / effMassKg;
    const gradeAcc = gradeForceN / effMassKg;

    const baseMaxMps = nitro
      ? (spec.nitroMaxSpeedMps || (spec.maxSpeedMps || 85) * 1.15) * Math.pow(nitroUpgScale, 0.35) * Math.pow(nitroPower, 0.45)
      : (spec.maxSpeedMps || 85);
    const maxSpeedMps = baseMaxMps * Math.pow(engScale, 0.85) * effGearRatio * aeroTopScale * (1.0 + draftFactor * 0.08);

    const nextVf = Math.max(-18.0, Math.min(maxSpeedMps, vf + (driveAcc - brakeAcc - dragAcc - gradeAcc) * dt));
    return { vf: nextVf, driveAcc, brakeAcc, dragAcc, maxSpeedMps };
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
    car.manualGear = Math.max(1, Math.min(6, car.gear > 0 ? car.gear : 1));
    return next;
  }

  function shiftManualGear(car, delta) {
    if (!car || car.transmission !== "manual") return false;
    const prev = car.manualGear;
    const next = Math.max(1, Math.min(6, prev + (delta >= 0 ? 1 : -1)));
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
    car.inDriftZone = false;
    car.driftZonePoints = 0;
    car.inSpeedZone = false;
    car.speedZoneSum = 0;
    car.speedZoneTime = 0;
    car.nitro = 100;
    car.cameraTrauma = 0.12;
    return true;
  }

  function stepPlayerVehicle(car, input, track, dt, weather, locked, otherCars) {
    const spec = car.spec;
    const tuning = car.tuning || { gripScale: 1, driftBias: 1, gearRatio: 1, nitroPower: 1 };
    const isRain = weather === "rain";
    const events = {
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
    };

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
    car.cameraTrauma = Math.max(0, car.cameraTrauma - 1.8 * dt);

    if (locked) {
      const targetRpm = input.throttle ? 6400 + Math.sin(performance.now() * 0.03) * 420 : 1200;
      car.rpm += (targetRpm - car.rpm) * (1 - Math.exp(-9 * dt));
      car.speedKmh = 0;
      car.vx = 0;
      car.vy = 0;
      car.vz = 0;
      car.nitroActive = false;
      car.draftFactor = 0;
      car.gLat = 0;
      car.gLong = 0;
      car.downforceKg = 0;
      car.tireSlip = [0, 0, 0, 0];
      car.railRubbing = false;
      car.railRubSide = 0;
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
    const nitro = !!input.nitro && throttle > 0 && car.nitro > 2;
    car.nitroActive = nitro;

    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const rx = -fz;
    const rz = fx;

    // Aerodynamic Slipstream Drafting & Mass/Momentum/KE Car-to-Car Collision
    let draftingNow = false;
    if (otherCars && otherCars.length) {
      for (let i = 0; i < otherCars.length; i++) {
        const o = otherCars[i];
        const dx = o.x - car.x;
        const dz = o.z - car.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 2.35 && dist > 0.01) {
          if ((o.hitCooldown || 0) <= 0) {
            const col = resolveVehicleCollision(car, o, 2.35);
            if (col) {
              car.cameraTrauma = Math.min(1, car.cameraTrauma + (col.highSpeedKeTransfer ? 0.55 : 0.32));
              events.heavyImpact = true;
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
    const engScale = 1.0 + (upg.engine || 0) * 0.045;
    const tireScale = 1.0 + (upg.tires || 0) * 0.06;
    const brakeScale = 1.0 + (upg.brakes || 0) * 0.08;
    const nitroUpgScale = (1.0 + (upg.nitro || 0) * 0.14) * (perks.nitroSurge ? 1.08 : 1.0);
    const nitroRefillScale = perks.nitroSurge ? 1.35 : 1.0;

    if (nitro) {
      car.nitro = Math.max(0, car.nitro - (23 / (1 + (upg.nitro || 0) * 0.14)) * dt);
    } else {
      car.nitro = Math.min(100, car.nitro + (8.0 * (1 + (upg.nitro || 0) * 0.18) * nitroRefillScale + car.draftFactor * 9.5) * dt);
    }

    let vf = car.vx * fx + car.vz * fz;
    let vl = car.vx * rx + car.vz * rz;

    const steerRateHz = Math.abs(steerIn) > 0.05 ? 11.5 : 14.5;
    const steerSmooth = 1 - Math.exp(-steerRateHz * dt);
    car.steer += (steerIn * 0.56 - car.steer) * steerSmooth;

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
    const tireTractionBonus = 1.0 + (upg.tires || 0) * 0.045 + Math.max(0, pt.tireGripBias || 0) * 0.22;
    const curTrackSample = track && track.sampleAtProgress ? track.sampleAtProgress(car.trackU || 0) : null;
    const slopeSin = curTrackSample ? (curTrackSample.ty || 0) * Math.sign(Math.cos(car.yaw - Math.atan2(curTrackSample.tx, curTrackSample.tz)) || 1) : 0;

    const longRes = computeRealWorldLongitudinal(
      spec,
      {
        vf,
        rpm: car.rpm,
        shiftCutTimer: car.shiftCutTimer,
        airborne: car.airborne,
        launchArmed: car.launchArmed,
        launchBoostTimer: car.launchBoostTimer,
        draftFactor: car.draftFactor,
        transmission: car.transmission,
        manualGear: car.manualGear,
      },
      { throttle, brake, nitro },
      {
        dt,
        isRain,
        slopeSin,
        engScale,
        effGearRatio,
        aeroTopScale,
        aeroDragScale,
        tireTractionBonus,
        brakeScale: brakeScale * brakeBiasScale,
        nitroUpgScale,
        nitroPower: tuning.nitroPower || 1.0,
      }
    );
    vf = longRes.vf;

    const speedFactor = Math.min(1.0, Math.abs(vf) / 7.5);
    const dirSign = vf >= -0.25 ? 1 : -1;
    const baseYawGain = (spec.steerRate || 3.05) * (1 + (upg.brakes || 0) * 0.03) * (0.92 + tuning.driftBias * 0.08);
    const airSteerScale = car.airborne ? 0.12 : 1.0;
    const yawRate = car.steer * baseYawGain * speedFactor * dirSign * (handbrake ? 1.48 * tuning.driftBias : 1.0) * airSteerScale;
    car.yaw += yawRate * dt;

    const slipAngle = Math.atan2(vl, Math.max(3.2, Math.abs(vf)));
    if (!car.airborne) {
      const wetScale = isRain ? 0.78 : 1.0;
      const gripPeak = (handbrake ? (spec.driftGripPeak / tuning.driftBias) * Math.max(0.7, tireBiasScale) : spec.gripPeak * tireScale * tuning.gripScale * tireBiasScale * aeroGripBoost) * wetScale;
      vl -= pacejkaLateral(slipAngle, gripPeak) * dt;
      if (handbrake && Math.abs(steerIn) > 0.1 && vf > 11.0) {
        vl -= steerIn * 14.2 * tuning.driftBias * dt;
      }
    }

    const nfx = Math.sin(car.yaw);
    const nfz = Math.cos(car.yaw);
    const nrx = -nfz;
    const nrz = nfx;

    car.vx = nfx * vf + nrx * vl;
    car.vz = nfz * vf + nrz * vl;
    car.x += car.vx * dt;
    car.z += car.vz * dt;

    const proj = track.projectPoint(car.x, car.z);
    car.lateralOffset = proj.lateral;
    car.steerAngle = car.steer;

    // Danger Sign Ramp Elevation & Vertical Airtime Physics
    const ds = track.dangerSign;
    const ramp = ds ? ds.evalRamp(proj.u, proj.lateral) : { onRamp: false, heightOffset: 0, progress: 0 };
    const groundY = proj.sample.y + ramp.heightOffset;
    const wasOnRamp = car.onRamp;
    car.onRamp = ramp.onRamp && !car.airborne;

    if (wasOnRamp && !ramp.onRamp && !car.airborne && vf > 14.0) {
      car.airborne = true;
      car.vy = Math.max(6.8, vf * (ds ? ds.slope : 0.2) * 1.42);
      car.jumpStartX = car.x;
      car.jumpStartZ = car.z;
      car.jumpDistM = 0;
      car.airTime = 0;
      events.jumpLaunched = true;
    }

    if (car.airborne) {
      car.vy -= 21.0 * dt;
      car.y += car.vy * dt;
      car.airTime += dt;
      car.jumpDistM = Math.hypot(car.x - car.jumpStartX, car.z - car.jumpStartZ);
      car.altitudeAboveGround = Math.max(0, car.y - groundY);
      const airPitch = Math.max(-0.42, Math.min(0.36, -Math.atan2(car.vy, Math.max(12, Math.abs(vf)))));
      car.pitch += (airPitch - car.pitch) * (1 - Math.exp(-7 * dt));
      if (car.y <= groundY) {
        car.y = groundY;
        car.vy = 0;
        car.airborne = false;
        car.altitudeAboveGround = 0;
        const traumaMult = perks.airborneAce ? 0.5 : 1.0;
        car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.65, 0.25 + car.airTime * 0.25) * traumaMult);
        if (car.jumpDistM >= 14.0) {
          const distRound = Math.round(car.jumpDistM * 10) / 10;
          const t = (ds && ds.targets) || [35, 70, 110];
          const stars = distRound >= t[2] ? 3 : distRound >= t[1] ? 2 : distRound >= t[0] ? 1 : 0;
          car.jumpResultM = distRound;
          car.jumpResultStars = stars;
          car.jumpFlash = 3.6;
          if (distRound > car.bestJumpM) car.bestJumpM = distRound;
          const jumpMult = perks.airborneAce ? 1.4 : 1.0;
          addSkillPoints(car, Math.round(distRound * 12 * jumpMult), "DANGER SIGN");
          events.jumpLandedM = distRound;
        }
        car.airTime = 0;
      }
    } else {
      car.y = groundY;
      car.vy = 0;
      car.altitudeAboveGround = 0;
      const targetPitch = ramp.onRamp && ds ? -Math.atan(ds.slope) : -proj.sample.ty * 0.65;
      car.pitch += (targetPitch - car.pitch) * (1 - Math.exp(-10 * dt));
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

    // Physical Trackside Guardrail Contact & Side-Rubbing Physics (3 km/h per second speed loss, never snapping to 0)
    const railLimit = typeof track.RAIL_LIMIT === "number" ? track.RAIL_LIMIT : (track.ROAD_HALF_WIDTH + 1.17);
    const RAIL_RUB_DECEL_MPS2 = 3.0 / 3.6; // Exact 3 km/h speed reduction per second while rubbing
    car.impactStrength = 0;
    car.railRubbing = false;
    car.railRubSide = 0;

    if (Math.abs(proj.lateral) > railLimit) {
      const sign = Math.sign(proj.lateral);
      const excess = Math.abs(proj.lateral) - railLimit;
      car.x -= proj.sample.rx * sign * excess;
      car.z -= proj.sample.rz * sign * excess;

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

        // Smoothly deflect the car's nose parallel to the guardrail so its side rubs along the steel beam
        if (noseIntoRail > 0) {
          const railYaw = Math.atan2(tx * dirAlong, tz * dirAlong);
          let yawDiff = railYaw - car.yaw;
          while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
          while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
          car.yaw += yawDiff * (1 - Math.exp(-11.0 * dt));
        }

        // Preserve momentum along the railing and decrease speed smoothly by 3 km/h per second
        const postStepSpeedMps = Math.hypot(car.vx, car.vz);
        let rubSpeedMps;
        if (brake > 0.05) {
          rubSpeedMps = Math.max(0, postStepSpeedMps - RAIL_RUB_DECEL_MPS2 * dt);
        } else if (preStepSpeedMps > 0.5) {
          rubSpeedMps = Math.max(0, preStepSpeedMps - RAIL_RUB_DECEL_MPS2 * dt);
        } else {
          rubSpeedMps = Math.min(postStepSpeedMps, 4.0);
        }

        car.vx = tx * dirAlong * rubSpeedMps;
        car.vz = tz * dirAlong * rubSpeedMps;

        // Only heavy perpendicular impacts trigger thud / skill chain break; smooth side-rubbing just scrapes
        const slamStrength = Math.max(0, (vInto - 3.5) / 18.0);
        car.impactStrength = Math.min(1, slamStrength);
        if (vInto > 11.5) {
          car.cameraTrauma = Math.min(1, car.cameraTrauma + Math.min(0.42, slamStrength * 0.45));
          events.heavyImpact = true;
        }
        if (vInto > 18.0) {
          breakSkillChain(car);
        }
      }
    }

    // Live Engineering Telemetry (G-Forces, Aero Downforce, 4-Wheel Slip)
    const rawGLong = Math.max(-2.4, Math.min(2.4, (vf - car.prevVf) / Math.max(0.01, dt * 9.81)));
    const rawGLat = Math.max(-2.4, Math.min(2.4, ((vl - car.prevVl) / Math.max(0.01, dt * 9.81)) + (yawRate * vf) / 9.81));
    const gSmooth = 1 - Math.exp(-10 * dt);
    car.gLong += (rawGLong - car.gLong) * gSmooth;
    car.gLat += (rawGLat - car.gLat) * gSmooth;
    car.prevVf = vf;
    car.prevVl = vl;
    const speedMag = Math.hypot(car.vx, car.vz);
    car.downforceKg = Math.round(0.058 * speedMag * speedMag * (spec.gripPeak / 26.0) * (0.72 + (pt.aeroDownforce !== undefined ? pt.aeroDownforce : 0.5) * 0.68));
    if (car.airborne) {
      car.tireSlip = [0, 0, 0, 0];
    } else {
      const driftFrac = Math.min(1, Math.abs(slipAngle) / 0.55);
      const frontLoad = Math.min(1, Math.abs(car.steer) * 0.65 + (brake ? 0.55 : 0) + driftFrac * 0.35);
      const rearLoad = Math.min(1, driftFrac * 0.95 + (handbrake ? 0.72 : 0) + (nitro ? 0.42 : throttle * 0.22));
      car.tireSlip = [
        Math.min(1, frontLoad + (car.steer < 0 ? 0.14 : 0)),
        Math.min(1, frontLoad + (car.steer > 0 ? 0.14 : 0)),
        Math.min(1, rearLoad + (car.steer < 0 ? 0.12 : 0)),
        Math.min(1, rearLoad + (car.steer > 0 ? 0.12 : 0)),
      ];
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
      car.speedTrapStars = trapKmh >= 260 ? 3 : trapKmh >= 200 ? 2 : 1;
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

    // Lap completion & Ghost snapshot promotion
    if (prevU > 0.82 && car.trackU < 0.18) {
      const lapDur = car.raceTime - car.lapStartTime;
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
    }
    car.raceProgress = (car.lap - 1) + car.trackU;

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

    const speedMps = Math.hypot(car.vx, car.vz);
    car.speedKmh = speedMps * 3.6;
    car.momentumKgMps = (car.massKg || (spec && spec.massKg) || 1565) * speedMps;
    const stepKm = (speedMps * dt) / 1000;
    car.distanceKm += stepKm;
    if (isRain) car.rainDistanceKm += stepKm;
    if (car.speedKmh > car.topSpeedKmh) {
      car.topSpeedKmh = car.speedKmh;
    }

    const prevGear = car.gear;
    const gears = spec.gearThresholdsKmh;
    if (car.launchArmed) {
      car.gear = 1;
      const nowPulse = typeof performance !== "undefined" ? performance.now() : Date.now();
      car.rpm = 5800 + Math.sin(nowPulse * 0.045) * 420;
    } else if (vf < -0.5) {
      car.gear = -1;
      car.rpm = 1400 + Math.min(4800, Math.abs(vf) * 180);
    } else if (car.transmission === "manual") {
      const g = Math.max(1, Math.min(6, car.manualGear || 1));
      car.gear = g;
      const gLo = gears[g - 1] * tuning.gearRatio;
      const gHi = gears[g] * tuning.gearRatio;
      const frac = Math.max(0, Math.min(1.06, (car.speedKmh - gLo * 0.4) / Math.max(1, gHi - gLo * 0.4)));
      car.rpm = Math.min(9150, 1250 + frac * 7850);
    } else {
      let g = Math.max(1, Math.min(6, prevGear > 0 ? prevGear : 1));
      while (g < 6 && car.speedKmh >= (gears[g] || 360) * tuning.gearRatio) g += 1;
      while (g > 1 && car.speedKmh < (gears[g - 1] || 0) * tuning.gearRatio - 6.0) g -= 1;
      car.gear = g;
      car.manualGear = g;
      const gLo = gears[g - 1] * tuning.gearRatio;
      const gHi = gears[g] * tuning.gearRatio;
      const frac = Math.max(0, Math.min(1, (car.speedKmh - gLo) / Math.max(1, gHi - gLo)));
      car.rpm = 1350 + frac * 7650;
    }
    // Brief authentic DCT/PDK torque interrupt on ICE upshifts with hysteresis cooldown (EVs stay seamless)
    if (car.gear > prevGear && prevGear >= 1 && throttle > 0.25 && spec.audioProfile !== "ev" && car.shiftCooldown <= 0) {
      car.shiftCutTimer = 0.075;
      car.shiftCooldown = 0.65;
    }

    const targetRoll = -car.steer * Math.min(1, car.speedKmh / 110) * 0.13;
    car.roll += (targetRoll - car.roll) * (1 - Math.exp(-8 * dt));

    car.driftAngleDeg = Math.abs(Math.atan2(vl, Math.max(4.0, Math.abs(vf))) * 57.2958);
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

      // Free-body knockback skid when pushed away by a collision
      if (bot.knockTimer > 0) {
        bot.knockTimer = Math.max(0, bot.knockTimer - dt);
        const skidDrag = Math.exp(-1.55 * dt);
        bot.vx *= skidDrag;
        bot.vz *= skidDrag;
        bot.x += bot.vx * dt;
        bot.z += bot.vz * dt;
        bot.yaw += (bot.yawVel || 0) * dt;
        bot.yawVel = (bot.yawVel || 0) * Math.exp(-2.8 * dt);
        bot.roll = Math.max(-0.22, Math.min(0.22, (bot.yawVel || 0) * 0.04));

        const proj = track.projectPoint(bot.x, bot.z);
        if (Math.abs(proj.lateral) > railLimit) {
          const sign = Math.sign(proj.lateral);
          const excess = Math.abs(proj.lateral) - railLimit;
          bot.x -= proj.sample.rx * sign * excess;
          bot.z -= proj.sample.rz * sign * excess;
          const nx = proj.sample.rx * sign;
          const nz = proj.sample.rz * sign;
          const vInto = bot.vx * nx + bot.vz * nz;
          if (vInto > 0) {
            bot.vx -= 1.35 * vInto * nx;
            bot.vz -= 1.35 * vInto * nz;
          }
        }

        const prevU = bot.u;
        bot.u = proj.u;
        if (prevU > 0.85 && bot.u < 0.15) bot.lap += 1;
        bot.progress = (bot.lap - 1) + bot.u;
        bot.y = proj.sample.y;
        bot.pitch = -proj.sample.ty * 0.65;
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
      const rubberBand = Math.max(-9, Math.min(13, gap * 95));
      const cornerCap = (spec.maxSpeedMps || 85) * (1.0 - cornerSeverity * 0.42);
      const targetSpeed = Math.max(26, Math.min(cornerCap, bot.baseSpeed + rubberBand));

      const speedDelta = targetSpeed - bot.speedMps;
      const aiThrottle = speedDelta > 0.3 ? Math.min(1.0, 0.25 + speedDelta * 0.18) : 0;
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

      const du = (bot.speedMps * dt) / track.totalLength;
      const prevU = bot.u;
      bot.u = (bot.u + du) % 1;
      if (prevU > 0.85 && bot.u < 0.15) bot.lap += 1;
      bot.progress = (bot.lap - 1) + bot.u;

      const homeLane = typeof bot.homeLane === "number" ? bot.homeLane : bot.lane;
      bot.lane += (homeLane - bot.lane) * (1 - Math.exp(-1.8 * dt));
      const s = track.sampleAtProgress(bot.u);
      const waveLane = bot.lane + Math.sin(bot.progress * Math.PI * 8 + i * 2) * 1.1;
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

  const api = {
    pacejkaLateral,
    computeRealWorldLongitudinal,
    createPlayerVehicle,
    setVehicleSpec,
    resolveVehicleCollision,
    setUpgrades,
    setProTune,
    setMasteryPerks,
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
