// Apex Horizon — Multi-Circuit Spline, Proving Grounds 800m Arena & Deterministic Spawn Grid Builder
(function () {
  "use strict";

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      0.5 *
      (2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
    );
  }

  function resolveCircuitDef(worldModel, circuitKey) {
    if (worldModel && worldModel.circuits) {
      const key = circuitKey || worldModel.defaultCircuit || "coastal";
      return worldModel.circuits[key] || worldModel.circuits[worldModel.defaultCircuit] || Object.values(worldModel.circuits)[0];
    }
    return worldModel;
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  // Deterministic staggered spawn grid (>=10m spacing) per map & mode
  function buildSpawnGrid(track, mode) {
    const pads = [];
    if (!track) return pads;
    if (track.isArena) {
      const isArenaMode = mode === "arena";
      const radius = isArenaMode ? 195 : 348;
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const x = Math.cos(ang) * radius;
        const z = Math.sin(ang) * radius;
        const y = track.surfaceHeightAt ? track.surfaceHeightAt(x, z) : 0;
        const yaw = isArenaMode
          ? Math.atan2(-x, -z)
          : Math.atan2(-Math.sin(ang), Math.cos(ang));
        pads.push({ index: i, x, y, z, yaw });
      }
      return pads;
    }
    const totalLen = Math.max(100, track.totalLength || 1800);
    for (let i = 0; i < 12; i++) {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const backM = row * 9.5;
      const u = ((1 - backM / totalLen) % 1 + 1) % 1;
      const s = track.sampleAtProgress(u);
      const lat = col === 0 ? -3.4 : 3.4;
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = track.surfaceHeightAt ? track.surfaceHeightAt(x, z) : s.y;
      pads.push({
        index: i,
        u,
        x,
        y,
        z,
        yaw: Math.atan2(s.tx, s.tz),
      });
    }
    return pads;
  }

  // Check radial proximity (< 6m) against active vehicles and shift to the next free spawn pad
  function resolveSafeSpawn(preferredIndex, spawnPads, activeVehicles, minRadius) {
    const pads = Array.isArray(spawnPads) ? spawnPads : [];
    if (!pads.length) return { index: 0, x: 0, y: 0, z: 0, yaw: 0 };
    const radius = typeof minRadius === "number" && minRadius > 0 ? minRadius : 6.0;
    const vehicles = Array.isArray(activeVehicles) ? activeVehicles : [];
    const n = pads.length;
    const startIdx = ((Math.floor(preferredIndex) || 0) % n + n) % n;

    for (let offset = 0; offset < n; offset++) {
      const idx = (startIdx + offset) % n;
      const pad = pads[idx];
      let blocked = false;
      for (let v = 0; v < vehicles.length; v++) {
        const veh = vehicles[v];
        if (!veh) continue;
        const vx = typeof veh.x === "number" ? veh.x : (Array.isArray(veh.pos) ? veh.pos[0] : 0);
        const vz = typeof veh.z === "number" ? veh.z : (Array.isArray(veh.pos) ? veh.pos[2] : 0);
        if (Math.hypot(pad.x - vx, pad.z - vz) < radius) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return pad;
    }
    // Fallback offset if every single pad is occupied
    const base = pads[startIdx];
    return {
      index: base.index,
      x: base.x + Math.cos(base.yaw) * (radius + 2.5),
      y: base.y,
      z: base.z - Math.sin(base.yaw) * (radius + 2.5),
      yaw: base.yaw,
    };
  }

  // Build Apex Proving Grounds 4-Zone geometry metadata, colliders, boost pads & targets
  function buildArenaFeatures(arenaRadius) {
    // Zone 1: Central Bowl & Central Elevated KOTH Crown Platform (zero ramps on all maps)
    const megaRamps = [];

    const crownZone = {
      x: 0,
      y: 4.2,
      z: 0,
      radius: 25,
      pointsPerSec: 120,
    };

    // Zone 2: Technical Drift Figure-8 (West sector)
    const driftFigure8 = {
      loopA: { x: -205, z: -56, radius: 56 },
      loopB: { x: -205, z: 56, radius: 56 },
      trackWidth: 24,
      clippingZones: [
        { x: -261, z: -56, radius: 14 },
        { x: -149, z: -56, radius: 14 },
        { x: -261, z: 56, radius: 14 },
        { x: -149, z: 56, radius: 14 },
      ],
    };

    // Zone 3: East Industrial Shipping Container Slalom + Multi-Level Concrete Parking Deck
    const parkingDeck = {
      minX: 152,
      maxX: 224,
      minZ: -96,
      maxZ: -26,
      deckY: 5.2,
      northRampZ0: -130,
      northRampZ1: -96,
      southRampZ0: -26,
      southRampZ1: 8,
      rampMinX: 174,
      rampMaxX: 202,
    };

    const containerPalette = ["#dc2626", "#0284c7", "#d97706", "#059669", "#475569", "#7c3aed"];
    const arenaColliders = [
      // Container slalom corridors in East/South-East sector (wide navigable lanes between boxes)
      { id: "c-1", x: 155, z: 48, hx: 3.0, hz: 7.5, h: 3.4, kind: "container", color: containerPalette[0] },
      { id: "c-2", x: 185, z: 62, hx: 7.5, hz: 3.0, h: 3.4, kind: "container", color: containerPalette[1] },
      { id: "c-3", x: 218, z: 44, hx: 3.0, hz: 7.5, h: 3.4, kind: "container", color: containerPalette[2] },
      { id: "c-4", x: 162, z: 96, hx: 7.5, hz: 3.0, h: 3.4, kind: "container", color: containerPalette[3] },
      { id: "c-5", x: 205, z: 104, hx: 3.0, hz: 7.5, h: 3.4, kind: "container", color: containerPalette[4] },
      { id: "c-6", x: 246, z: 78, hx: 3.0, hz: 7.5, h: 3.4, kind: "container", color: containerPalette[5] },
      { id: "c-7", x: 140, z: 138, hx: 7.5, hz: 3.0, h: 3.4, kind: "container", color: containerPalette[0] },
      { id: "c-8", x: 192, z: 146, hx: 7.5, hz: 3.0, h: 3.4, kind: "container", color: containerPalette[1] },
      { id: "c-9", x: 244, z: 126, hx: 3.0, hz: 7.5, h: 3.4, kind: "container", color: containerPalette[2] },
      { id: "c-10", x: 112, z: 175, hx: 3.0, hz: 7.5, h: 3.4, kind: "container", color: containerPalette[3] },
      { id: "c-11", x: 166, z: 188, hx: 7.5, hz: 3.0, h: 3.4, kind: "container", color: containerPalette[4] },
      { id: "c-12", x: 230, z: -158, hx: 8.5, hz: 3.2, h: 3.6, kind: "container", color: containerPalette[2] },
      // Warehouse bay structures flanking the East zone
      { id: "wh-1", x: 266, z: -56, hx: 11.0, hz: 24.0, h: 10.5, kind: "warehouse", color: "#334155" },
      { id: "wh-2", x: 268, z: 18, hx: 10.0, hz: 18.0, h: 9.5, kind: "warehouse", color: "#1e293b" },
      // Parking deck structural side columns (underneath/outer edges; clear of ramps)
      { id: "pd-w1", x: 151, z: -61, hx: 1.6, hz: 34.0, h: 5.0, kind: "pillar", color: "#64748b" },
      { id: "pd-e1", x: 225, z: -61, hx: 1.6, hz: 34.0, h: 5.0, kind: "pillar", color: "#64748b" },
    ];

    // Zone 4: Perimeter High-Speed Oval Boost Strips + Central Approach Boosts
    const arenaBoostPads = [
      { id: "bp-oval-e", x: 355, z: 0, yaw: 0, width: 10, length: 24, impulseMps: 18 },
      { id: "bp-oval-n", x: 0, z: 355, yaw: Math.PI * 0.5, width: 10, length: 24, impulseMps: 18 },
      { id: "bp-oval-w", x: -355, z: 0, yaw: Math.PI, width: 10, length: 24, impulseMps: 18 },
      { id: "bp-oval-s", x: 0, z: -355, yaw: -Math.PI * 0.5, width: 10, length: 24, impulseMps: 18 },
      // Approach boost pads feeding the 4 Mega-Ramps
      { id: "bp-r1", x: 38, z: 38, yaw: Math.PI * 0.25, width: 7, length: 14, impulseMps: 15 },
      { id: "bp-r2", x: -38, z: 38, yaw: -Math.PI * 0.25, width: 7, length: 14, impulseMps: 15 },
      { id: "bp-r3", x: -38, z: -38, yaw: -Math.PI * 0.75, width: 7, length: 14, impulseMps: 15 },
      { id: "bp-r4", x: 38, z: -38, yaw: Math.PI * 0.75, width: 7, length: 14, impulseMps: 15 },
    ];

    // Smashable crates + mid-air stunt rings (respawn cleanly in Arena Showdown)
    const arenaTargets = [
      // 4 Mid-Air Stunt Rings hovering past the 4 Mega-Ramps
      ...megaRamps.map((r, i) => ({
        id: `ring-${i + 1}`,
        kind: "ring",
        x: r.dirX * 124,
        y: 9.8,
        z: r.dirZ * 124,
        yaw: Math.atan2(r.dirX, r.dirZ),
        radius: 6.2,
        points: 500,
        active: true,
        respawnTimer: 0,
      })),
      // 8 Grounded Smashable Score Crates across all 4 zones
      { id: "crate-1", kind: "crate", x: 0, y: 4.9, z: 16, yaw: 0, radius: 3.4, points: 250, active: true, respawnTimer: 0 },
      { id: "crate-2", kind: "crate", x: -205, y: 0.9, z: 0, yaw: 0.4, radius: 3.4, points: 250, active: true, respawnTimer: 0 },
      { id: "crate-3", kind: "crate", x: -260, y: 0.9, z: -56, yaw: 0.2, radius: 3.4, points: 250, active: true, respawnTimer: 0 },
      { id: "crate-4", kind: "crate", x: -260, y: 0.9, z: 56, yaw: 0.8, radius: 3.4, points: 250, active: true, respawnTimer: 0 },
      { id: "crate-5", kind: "crate", x: 186, y: 0.9, z: 82, yaw: 0.5, radius: 3.4, points: 300, active: true, respawnTimer: 0 },
      { id: "crate-6", kind: "crate", x: 170, y: 0.9, z: 124, yaw: 0.1, radius: 3.4, points: 300, active: true, respawnTimer: 0 },
      { id: "crate-7", kind: "crate", x: 188, y: 6.1, z: -61, yaw: 0.0, radius: 3.6, points: 450, active: true, respawnTimer: 0 },
      { id: "crate-8", kind: "crate", x: 0, y: 1.4, z: -348, yaw: 0.0, radius: 3.6, points: 300, active: true, respawnTimer: 0 },
      { id: "crate-9", kind: "crate", x: 0, y: 1.4, z: 348, yaw: 0.0, radius: 3.6, points: 300, active: true, respawnTimer: 0 },
      { id: "crate-10", kind: "crate", x: 215, y: 0.9, z: -145, yaw: 0.3, radius: 3.4, points: 250, active: true, respawnTimer: 0 },
    ];

    function evalArenaHeight(wx, wz) {
      const r = Math.hypot(wx, wz);

      // 1. Central Crown Platform (elevated plateau + 4 sloped N/S/E/W bridges)
      if (r <= 26.5) {
        return crownZone.y;
      }
      if (r < 62) {
        const absX = Math.abs(wx);
        const absZ = Math.abs(wz);
        // 4 Bridges along +-X and +-Z connecting bowl floor up to Crown Platform
        const onXBridge = absZ < 8.5 && absX >= 25 && absX <= 62;
        const onZBridge = absX < 8.5 && absZ >= 25 && absZ <= 62;
        if (onXBridge || onZBridge) {
          const distAlong = onXBridge ? absX : absZ;
          const t = smoothstep(26.0, 60.0, distAlong);
          const bowlAtEdge = -4.2 * (1 - smoothstep(42, 114, distAlong));
          return crownZone.y * (1 - t) + bowlAtEdge * t;
        }
      }

      // 2. Check the 4 Wide Symmetrical Flat Launch Ramps radiating from the central bowl (planar, zero lateral cant)
      for (let i = 0; i < megaRamps.length; i++) {
        const mr = megaRamps[i];
        const projAlong = wx * mr.dirX + wz * mr.dirZ;
        const projPerp = Math.abs(-wx * mr.dirZ + wz * mr.dirX);
        if (projAlong >= mr.rStart && projAlong <= mr.rEnd && projPerp <= mr.halfWidth) {
          const frac = (projAlong - mr.rStart) / mr.length;
          return mr.startY + (mr.endY - mr.startY) * frac;
        }
      }

      // 3. East Multi-Level Concrete Parking Deck + North/South Entry Ramps
      if (wx >= parkingDeck.minX && wx <= parkingDeck.maxX && wz >= parkingDeck.minZ && wz <= parkingDeck.maxZ) {
        return parkingDeck.deckY;
      }
      if (wx >= parkingDeck.rampMinX && wx <= parkingDeck.rampMaxX) {
        if (wz >= parkingDeck.northRampZ0 && wz < parkingDeck.northRampZ1) {
          const t = (wz - parkingDeck.northRampZ0) / (parkingDeck.northRampZ1 - parkingDeck.northRampZ0);
          return parkingDeck.deckY * t;
        }
        if (wz > parkingDeck.southRampZ0 && wz <= parkingDeck.southRampZ1) {
          const t = 1 - (wz - parkingDeck.southRampZ0) / (parkingDeck.southRampZ1 - parkingDeck.southRampZ0);
          return parkingDeck.deckY * t;
        }
      }

      // 4. Sunken Central Bowl depression (r < 118m)
      let y = 0;
      if (r < 118) {
        const bowlT = 1 - smoothstep(26, 118, r);
        y = -5.4 * bowlT;
      }

      // 5. West Drift Figure-8 subtle outer corner banking
      const dA = Math.hypot(wx - driftFigure8.loopA.x, wz - driftFigure8.loopA.z);
      const dB = Math.hypot(wx - driftFigure8.loopB.x, wz - driftFigure8.loopB.z);
      const dMin = Math.min(dA, dB);
      if (dMin > 42 && dMin < 74) {
        y += smoothstep(44, 68, dMin) * 0.75 * (1 - smoothstep(68, 74, dMin));
      }

      // 6. Perimeter High-Speed Banked Oval (r = 320m..394m)
      if (r > 320) {
        const ovalT = smoothstep(320, 390, r);
        y += ovalT * 4.8;
      }

      // Micro concrete texture undulation for responsive suspension
      return y + Math.sin(wx * 0.14 + wz * 0.11) * 0.008;
    }

    const _arenaRampResult = {
      onRamp: false,
      rampId: null,
      slope: 0,
      roll: 0,
      isFlatRamp: true,
      dirX: 0,
      dirZ: 0,
      progress: 0,
      surfaceY: 0,
    };

    function getArenaRampAt(wx, wz, out) {
      const res = out || _arenaRampResult;
      for (let i = 0; i < megaRamps.length; i++) {
        const mr = megaRamps[i];
        const projAlong = wx * mr.dirX + wz * mr.dirZ;
        const projPerp = Math.abs(-wx * mr.dirZ + wz * mr.dirX);
        if (projAlong >= mr.rStart && projAlong <= mr.rEnd && projPerp <= mr.halfWidth) {
          const frac = (projAlong - mr.rStart) / mr.length;
          res.onRamp = true;
          res.rampId = mr.id;
          res.slope = mr.slope;
          res.roll = 0;
          res.isFlatRamp = true;
          res.dirX = mr.dirX;
          res.dirZ = mr.dirZ;
          res.progress = frac;
          res.surfaceY = mr.startY + (mr.endY - mr.startY) * frac;
          return res;
        }
      }
      res.onRamp = false;
      res.rampId = null;
      res.slope = 0;
      res.roll = 0;
      res.isFlatRamp = true;
      res.dirX = 0;
      res.dirZ = 0;
      res.progress = 0;
      res.surfaceY = 0;
      return res;
    }

    return {
      arenaRadius: arenaRadius || 400,
      megaRamps,
      crownZone,
      driftFigure8,
      parkingDeck,
      arenaColliders,
      arenaBoostPads,
      arenaTargets,
      evalArenaHeight,
      getArenaRampAt,
    };
  }

  function createCircuitTrack(worldModel, circuitKey) {
    const def = resolveCircuitDef(worldModel, circuitKey);
    const isArena = Boolean(def && def.isArena);
    const arenaRadius = (def && def.arenaRadius) || 400;
    const ROAD_HALF_WIDTH = def.roadHalfWidth || 9.8;
    const CONTROL_POINTS = def.controlPoints;
    const subdivisions = def.subdivisions || 26;
    const samples = [];
    const nCtrl = CONTROL_POINTS.length;

    for (let i = 0; i < nCtrl; i++) {
      const p0 = CONTROL_POINTS[(i - 1 + nCtrl) % nCtrl];
      const p1 = CONTROL_POINTS[i];
      const p2 = CONTROL_POINTS[(i + 1) % nCtrl];
      const p3 = CONTROL_POINTS[(i + 2) % nCtrl];
      for (let s = 0; s < subdivisions; s++) {
        const t = s / subdivisions;
        samples.push({
          x: catmullRom(p0[0], p1[0], p2[0], p3[0], t),
          y: catmullRom(p0[1], p1[1], p2[1], p3[1], t),
          z: catmullRom(p0[2], p1[2], p2[2], p3[2], t),
          tx: 0,
          ty: 0,
          tz: 1,
          rx: 1,
          rz: 0,
          dist: 0,
          index: samples.length,
        });
      }
    }

    let totalLength = 0;
    const count = samples.length;
    for (let i = 0; i < count; i++) {
      const prev = samples[(i - 1 + count) % count];
      const curr = samples[i];
      const next = samples[(i + 1) % count];

      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const horizLen = Math.hypot(dx, dz) || 1;
      const len3 = Math.hypot(dx, dy, dz) || 1;

      curr.tx = dx / horizLen;
      curr.ty = dy / len3;
      curr.tz = dz / horizLen;
      curr.rx = -curr.tz;
      curr.rz = curr.tx;

      if (i > 0) {
        totalLength += Math.hypot(curr.x - prev.x, curr.z - prev.z);
      }
      curr.dist = totalLength;
    }
    totalLength += Math.hypot(samples[0].x - samples[count - 1].x, samples[0].z - samples[count - 1].z);

    // Compute smoothed per-sample curvature (rad/m) & realistic corner banking (superelevation)
    const rawBank = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = samples[(i - 2 + count) % count];
      const b = samples[(i + 2) % count];
      const dot = Math.max(-1, Math.min(1, a.tx * b.tx + a.tz * b.tz));
      const ang = Math.acos(dot);
      const segLen = Math.max(1, Math.hypot(b.x - a.x, b.z - a.z));
      const curv = ang / segLen;
      samples[i].curv = curv;
      const crossY = a.tz * b.tx - a.tx * b.tz;
      const sign = crossY >= 0 ? 1 : -1;
      rawBank[i] = sign * Math.min(isArena ? 0.14 : 0.10, curv * 9.5);
    }
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let k = -3; k <= 3; k++) {
        sum += rawBank[(i + k + count) % count];
      }
      samples[i].bankAngle = sum / 7;
    }

    let minX = isArena ? -arenaRadius : Infinity;
    let maxX = isArena ? arenaRadius : -Infinity;
    let minZ = isArena ? -arenaRadius : Infinity;
    let maxZ = isArena ? arenaRadius : -Infinity;
    if (!isArena) {
      for (let i = 0; i < count; i++) {
        const s = samples[i];
        if (s.x < minX) minX = s.x;
        if (s.x > maxX) maxX = s.x;
        if (s.z < minZ) minZ = s.z;
        if (s.z > maxZ) maxZ = s.z;
      }
    }

    const arenaFeatures = isArena ? buildArenaFeatures(arenaRadius) : null;

    function sampleAtProgress(u) {
      const wrapped = ((u % 1) + 1) % 1;
      const exact = wrapped * count;
      const idx0 = Math.floor(exact) % count;
      const idx1 = (idx0 + 1) % count;
      const f = exact - Math.floor(exact);
      const a = samples[idx0];
      const b = samples[idx1];
      const tx = a.tx + (b.tx - a.tx) * f;
      const tz = a.tz + (b.tz - a.tz) * f;
      const tl = Math.hypot(tx, tz) || 1;
      const x = a.x + (b.x - a.x) * f;
      const z = a.z + (b.z - a.z) * f;
      return {
        x,
        y: isArena && arenaFeatures ? arenaFeatures.evalArenaHeight(x, z) : (a.y + (b.y - a.y) * f),
        z,
        tx: tx / tl,
        ty: a.ty + (b.ty - a.ty) * f,
        tz: tz / tl,
        rx: -tz / tl,
        rz: tx / tl,
        curv: (a.curv || 0) + ((b.curv || 0) - (a.curv || 0)) * f,
        bankAngle: (a.bankAngle || 0) + ((b.bankAngle || 0) - (a.bankAngle || 0)) * f,
        u: wrapped,
      };
    }

    function projectPoint(x, z) {
      let bestIdx = 0;
      let bestDistSq = Infinity;
      for (let i = 0; i < count; i++) {
        const s = samples[i];
        const dSq = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      const prevIdx = (bestIdx - 1 + count) % count;
      const nextIdx = (bestIdx + 1) % count;
      let bestSegU = bestIdx / count;
      let bestSegDistSq = bestDistSq;
      for (let c = 0; c < 2; c++) {
        const i0 = c === 0 ? prevIdx : bestIdx;
        const i1 = c === 0 ? bestIdx : nextIdx;
        const a = samples[i0];
        const b = samples[i1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lenSq));
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (dSq <= bestSegDistSq) {
          bestSegDistSq = dSq;
          bestSegU = ((i0 + t) / count) % 1;
        }
      }
      if (bestSegU < 0) bestSegU += 1;
      const s = sampleAtProgress(bestSegU);
      const lateral = (x - s.x) * s.rx + (z - s.z) * s.rz;
      return {
        sample: s,
        index: bestIdx,
        u: bestSegU,
        lateral,
        distSq: bestSegDistSq,
      };
    }

    // Zero ramps on all maps (pure ground racing & drifting surface)
    const flatRamps = [];

    const _flatRampHit = {
      onRamp: false,
      rampId: null,
      slope: 0,
      roll: 0,
      isFlatRamp: true,
      dirX: 0,
      dirZ: 0,
      progress: 0,
      surfaceY: 0,
      heightOffset: 0,
    };

    function evalFlatRampAt(wx, wz, out) {
      if (isArena && arenaFeatures) {
        return arenaFeatures.getArenaRampAt(wx, wz, out);
      }
      const res = out || _flatRampHit;
      for (let i = 0; i < flatRamps.length; i++) {
        const rp = flatRamps[i];
        const dx = wx - rp.startX;
        const dz = wz - rp.startZ;
        const along = dx * rp.dirX + dz * rp.dirZ;
        if (along >= 0 && along <= rp.length) {
          const perp = Math.abs(-dx * rp.dirZ + dz * rp.dirX);
          if (perp <= rp.halfWidth) {
            const frac = along / rp.length;
            const sy = rp.startY + rp.height * frac;
            res.onRamp = true;
            res.rampId = rp.id;
            res.slope = rp.slope;
            res.roll = 0;
            res.isFlatRamp = true;
            res.dirX = rp.dirX;
            res.dirZ = rp.dirZ;
            res.progress = frac;
            res.surfaceY = sy;
            res.heightOffset = rp.height * frac;
            return res;
          }
        }
      }
      res.onRamp = false;
      res.rampId = null;
      res.slope = 0;
      res.roll = 0;
      res.isFlatRamp = true;
      res.dirX = 0;
      res.dirZ = 0;
      res.progress = 0;
      res.surfaceY = 0;
      res.heightOffset = 0;
      return res;
    }

    function surfaceHeightAt(wx, wz, projHint) {
      if (isArena && arenaFeatures) {
        return arenaFeatures.evalArenaHeight(wx, wz);
      }
      const rampHit = evalFlatRampAt(wx, wz, _flatRampHit);
      const p = projHint || projectPoint(wx, wz);
      const s = p.sample;
      const lat = (wx - s.x) * s.rx + (wz - s.z) * s.rz;
      const along = (wx - s.x) * s.tx + (wz - s.z) * s.tz;
      const bankLift = Math.sin(s.bankAngle || 0) * lat;
      const slopeLift = (s.ty || 0) * along;
      const absLat = Math.abs(lat);
      let surfaceMicro = 0;
      if (absLat >= ROAD_HALF_WIDTH - 0.14 && absLat <= ROAD_HALF_WIDTH + 1.05) {
        const rib = Math.sin((wx * 0.72 + wz * 0.72) * 3.8) * 0.014;
        surfaceMicro = 0.048 + rib;
      } else if (absLat > ROAD_HALF_WIDTH + 1.05) {
        const shoulderDrop = Math.min(0.18, (absLat - (ROAD_HALF_WIDTH + 1.05)) * 0.065);
        surfaceMicro = -shoulderDrop + Math.sin(wx * 0.85) * Math.cos(wz * 0.85) * 0.022;
      } else {
        surfaceMicro = Math.sin(wx * 0.19 + wz * 0.13) * 0.008 + Math.cos(wx * 0.53 - wz * 0.41) * 0.004;
      }
      const roadY = s.y + slopeLift + bankLift + surfaceMicro;
      // On a flat launch ramp, enforce level symmetrical ramp height (zero lateral cant!)
      if (rampHit.onRamp && rampHit.surfaceY > roadY) {
        return rampHit.surfaceY;
      }
      return roadY;
    }

    function worldToMinimap(x, z, size) {
      const pad = 14;
      const spanX = Math.max(1, maxX - minX);
      const spanZ = Math.max(1, maxZ - minZ);
      const scale = (size - pad * 2) / Math.max(spanX, spanZ);
      const ox = (size - spanX * scale) * 0.5;
      const oz = (size - spanZ * scale) * 0.5;
      return {
        mx: ox + (x - minX) * scale,
        my: size - (oz + (z - minZ) * scale),
      };
    }

    const speedTrapU = typeof def.speedTrapU === "number" ? def.speedTrapU : 0.14;
    const speedTrapSample = sampleAtProgress(speedTrapU);

    const szRaw = def.speedZone || { name: "Speed Zone", startU: 0.72, endU: 0.88, targets: [145, 190, 235] };
    const speedZone = {
      name: szRaw.name || "Speed Zone",
      startU: szRaw.startU,
      endU: szRaw.endU,
      targets: szRaw.targets || [145, 190, 235],
      startSample: sampleAtProgress(szRaw.startU),
      endSample: sampleAtProgress(szRaw.endU),
    };

    const dzRaw = def.driftZone || { name: "Drift Zone", startU: 0.42, endU: 0.62, targets: [900, 2200, 4000] };
    const driftZone = {
      name: dzRaw.name || "Drift Zone",
      startU: dzRaw.startU,
      endU: dzRaw.endU,
      targets: dzRaw.targets || [900, 2200, 4000],
      startSample: sampleAtProgress(dzRaw.startU),
      endSample: sampleAtProgress(dzRaw.endU),
    };

    // 8 Evenly-Spaced Racing Checkpoints for Circuit & Sprint Racing
    const checkpoints = [];
    const cpCount = 8;
    for (let i = 0; i < cpCount; i++) {
      const u = ((i + 1) / cpCount) % 1;
      const s = sampleAtProgress(u);
      checkpoints.push({
        index: i,
        u: (i + 1) / cpCount,
        wrappedU: u,
        x: s.x,
        y: s.y,
        z: s.z,
        tx: s.tx,
        tz: s.tz,
        rx: s.rx,
        rz: s.rz,
        yaw: Math.atan2(s.tx, s.tz),
        radius: isArena ? 26 : ROAD_HALF_WIDTH + 4.5,
      });
    }

    // Zero slanted barrel-roll Danger Sign ramps on any track
    const dangerSign = null;
    const hasSlantedBarrelRollRamps = false;

    const rawBoards = def.bonusBoards || [];
    const bonusBoards = rawBoards.map((b, idx) => {
      const s = sampleAtProgress(b.u);
      const lat = typeof b.lateral === "number" ? b.lateral : 0;
      const bx = s.x + s.rx * lat;
      const bz = s.z + s.rz * lat;
      return {
        id: b.id || `b${idx + 1}`,
        u: b.u,
        lateral: lat,
        xp: b.xp || 1500,
        x: bx,
        y: surfaceHeightAt(bx, bz),
        z: bz,
        yaw: Math.atan2(s.tx, s.tz),
        smashed: false,
      };
    });

    let barnFind = null;
    if (def.barnFind && typeof def.barnFind.u === "number") {
      const bf = def.barnFind;
      const s = sampleAtProgress(bf.u);
      const lat = typeof bf.lateral === "number" ? bf.lateral : (ROAD_HALF_WIDTH + 4.2);
      const bx = s.x + s.rx * lat;
      const bz = s.z + s.rz * lat;
      barnFind = {
        id: bf.id || `bf-${circuitKey}`,
        name: bf.name || "Horizon Barn Find",
        relic: bf.relic || "Classic Motorsport Prototype",
        u: bf.u,
        lateral: lat,
        rewardCr: bf.rewardCr || 4500,
        x: bx,
        y: surfaceHeightAt(bx, bz),
        z: bz,
        yaw: Math.atan2(s.tx, s.tz) + (lat >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
        discovered: false,
      };
    }

    const RAIL_OFFSET = isArena ? arenaRadius - 4 : ROAD_HALF_WIDTH + 2.15;
    const RAIL_CAR_HALF_WIDTH = 0.98;
    const RAIL_LIMIT = isArena ? arenaRadius - 6.0 : RAIL_OFFSET - RAIL_CAR_HALF_WIDTH;

    const trackObj = {
      key: circuitKey || worldModel.defaultCircuit || "coastal",
      def,
      isArena,
      arenaRadius,
      name: def.name || "Circuit",
      subtitle: def.subtitle || "",
      ROAD_HALF_WIDTH,
      RAIL_OFFSET,
      RAIL_CAR_HALF_WIDTH,
      RAIL_LIMIT,
      samples,
      totalLength,
      checkpoints,
      speedTrapU,
      speedTrapSample,
      speedZone,
      driftZone,
      dangerSign,
      hasSlantedBarrelRollRamps,
      flatRamps,
      evalFlatRampAt,
      bonusBoards,
      barnFind,
      bounds: { minX, maxX, minZ, maxZ },
      sampleAtProgress,
      projectPoint,
      surfaceHeightAt,
      worldToMinimap,
      // Arena-specific properties (null on standard circuits)
      megaRamps: arenaFeatures ? arenaFeatures.megaRamps : null,
      crownZone: arenaFeatures ? arenaFeatures.crownZone : null,
      driftFigure8: arenaFeatures ? arenaFeatures.driftFigure8 : null,
      parkingDeck: arenaFeatures ? arenaFeatures.parkingDeck : null,
      arenaColliders: arenaFeatures ? arenaFeatures.arenaColliders : null,
      arenaBoostPads: arenaFeatures ? arenaFeatures.arenaBoostPads : null,
      arenaTargets: arenaFeatures ? arenaFeatures.arenaTargets : null,
      getArenaRampAt: arenaFeatures ? arenaFeatures.getArenaRampAt : null,
    };

    trackObj.spawnPads = buildSpawnGrid(trackObj, isArena ? "arena" : "race");
    return trackObj;
  }

  const api = {
    createCircuitTrack,
    resolveCircuitDef,
    buildSpawnGrid,
    resolveSafeSpawn,
  };

  if (typeof window !== "undefined") {
    window.ApexTrack = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
