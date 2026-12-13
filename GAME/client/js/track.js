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
      const key = circuitKey || worldModel.defaultCircuit || "iceland";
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
      curr.u = i / count;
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
      const safeU = Number.isFinite(u) ? u : 0;
      const wrapped = ((safeU % 1) + 1) % 1;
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

    const RAIL_OFFSET = isArena ? arenaRadius - 4 : ROAD_HALF_WIDTH + 2.15;
    const RAIL_CAR_HALF_WIDTH = 0.98;
    const RAIL_LIMIT = isArena ? arenaRadius - 6.0 : RAIL_OFFSET - RAIL_CAR_HALF_WIDTH;

    function isUInSpan(u, startU, endU) {
      if (!Number.isFinite(u) || !Number.isFinite(startU) || !Number.isFinite(endU)) return false;
      const wu = ((u % 1) + 1) % 1;
      const s = ((startU % 1) + 1) % 1;
      const e = ((endU % 1) + 1) % 1;
      if (s <= e) return wu >= s && wu <= e;
      return wu >= s || wu <= e;
    }

    function sliceMainSamples(startU, endU) {
      const spanU = endU >= startU ? (endU - startU) : (1 - startU + endU);
      const steps = Math.max(12, Math.round(spanU * count));
      const out = [];
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const u = (startU + frac * spanU) % 1;
        const s = sampleAtProgress(u);
        s.frac = frac;
        out.push(s);
      }
      return out;
    }

    // Session 11 — Branching Split-Route Shortcuts (C1-tangent diverge/merge, zero ramps)
    const shortcuts = [];
    const shortcutMap = {};
    const railOpenings = [];
    const rawShortcuts = !isArena && Array.isArray(def.shortcuts) ? def.shortcuts : [];

    for (let si = 0; si < rawShortcuts.length; si++) {
      const scDef = rawShortcuts[si];
      const startU = ((Number(scDef.startU) || 0.2) % 1 + 1) % 1;
      const endU = ((Number(scDef.endU) || 0.35) % 1 + 1) % 1;
      const spanU = endU > startU ? (endU - startU) : (1 - startU + endU);
      const lateralPeak = Number(scDef.lateralPeak) || -30.0;
      const yDelta = Number(scDef.yDelta) || 0;
      const scRoadW = Number(scDef.roadHalfWidth) || Math.max(6.8, ROAD_HALF_WIDTH - 2.0);
      const scRailOffset = scRoadW + 1.65;
      const scRailLimit = scRailOffset - RAIL_CAR_HALF_WIDTH;
      const side = lateralPeak >= 0 ? 1 : -1;
      const segs = 56;
      const pts = [];

      let throatYMargin = 0.22;
      const clearWidth = ROAD_HALF_WIDTH + scRoadW + 1.5;
      if (Math.abs(lateralPeak) > clearWidth) {
        const reqBell = clearWidth / Math.abs(lateralPeak);
        const reqSin = Math.sqrt(Math.max(0, Math.min(1, reqBell)));
        throatYMargin = Math.max(0.19, Math.min(0.25, Math.asin(reqSin) / Math.PI));
      }

      for (let i = 0; i <= segs; i++) {
        const frac = i / segs;
        const uMain = (startU + frac * spanU) % 1;
        const base = sampleAtProgress(uMain);
        // C1-smooth bell profile: bell(0)=0, bell'(0)=0, bell(1)=0, bell'(1)=0
        const sinP = Math.sin(Math.PI * frac);
        const bell = sinP * sinP;
        let yBell = 0;
        if (frac > throatYMargin && frac < 1 - throatYMargin) {
          const yT = (frac - throatYMargin) / (1 - 2 * throatYMargin);
          const ySin = Math.sin(Math.PI * yT);
          yBell = ySin * ySin;
        }
        const lat = lateralPeak * bell;
        const bankAngle = (base.bankAngle || 0) * (1 - yBell);
        const throatBankLift = Math.sin(base.bankAngle || 0) * lat * (1 - yBell);
        const px = base.x + base.rx * lat;
        const py = base.y + throatBankLift + yDelta * yBell;
        const pz = base.z + base.rz * lat;
        pts.push({ x: px, y: py, z: pz, uMain, frac, bankAngle });
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }

      const scSamples = [];
      let scLen = 0;
      for (let i = 0; i <= segs; i++) {
        const pPrev = pts[Math.max(0, i - 1)];
        const pCur = pts[i];
        const pNext = pts[Math.min(segs, i + 1)];
        if (i > 0) {
          scLen += Math.hypot(pCur.x - pPrev.x, pCur.y - pPrev.y, pCur.z - pPrev.z);
        }
        const dx = pNext.x - pPrev.x;
        const dy = pNext.y - pPrev.y;
        const dz = pNext.z - pPrev.z;
        const horizLen = Math.hypot(dx, dz) || 1;
        const len3 = Math.hypot(dx, dy, dz) || 1;
        const tx = dx / horizLen;
        const tz = dz / horizLen;
        const ty = dy / len3;
        const rx = -tz;
        const rz = tx;
        scSamples.push({
          x: pCur.x,
          y: pCur.y,
          z: pCur.z,
          tx,
          ty,
          tz,
          rx,
          rz,
          curv: 0,
          bankAngle: pCur.bankAngle || 0,
          u: pCur.uMain,
          uMain: pCur.uMain,
          frac: pCur.frac,
          s: scLen,
        });
      }

      const entrySample = scSamples[0];
      const exitSample = scSamples[scSamples.length - 1];

      // Compute exact geometric intersection spans where the shortcut roadbed & inner rail overlap the main highway corridor.
      // Main highway rail stands at RAIL_OFFSET * side; shortcut inner rail stands at scRailOffset * (-side) around shortcut center.
      const totalRailClearance = RAIL_OFFSET + scRailOffset + 0.65;
      const sampleSteps = 240;
      let goreEntryFrac = 0.22;
      let goreExitFrac = 0.78;
      let foundGoreEntry = false;
      for (let k = 0; k <= sampleSteps; k++) {
        const frac = k / sampleSteps;
        const sinP = Math.sin(Math.PI * frac);
        const bell = sinP * sinP;
        const latMag = Math.abs(lateralPeak * bell);
        const dyMag = Math.abs(yDelta * bell);
        const uMain = (startU + frac * spanU) % 1;
        const ms = sampleAtProgress(uMain);
        const bx = ms.x + ms.rx * (lateralPeak * bell);
        const bz = ms.z + ms.rz * (lateralPeak * bell);
        // Nearest branch inner-rail point relative to main highway centerline
        const pInnerX = bx + ms.rx * (scRailOffset * (-side));
        const pInnerZ = bz + ms.rz * (scRailOffset * (-side));
        const innerLatFromMain = (pInnerX - ms.x) * ms.rx + (pInnerZ - ms.z) * ms.rz;
        const innerClearsMainRail = (innerLatFromMain * side >= RAIL_OFFSET + 0.35) || dyMag >= 4.5;
        const branchCenterClearsMain = (latMag >= totalRailClearance) || dyMag >= 4.5;
        const isClear = innerClearsMainRail && branchCenterClearsMain;
        if (!foundGoreEntry && frac > 0.04 && frac <= 0.49 && isClear) {
          goreEntryFrac = frac;
          foundGoreEntry = true;
        }
        if (frac >= 0.51 && frac < 0.96 && isClear) {
          goreExitFrac = frac;
        }
      }
      // Keep minimum safe opening window & clamp cleanly into split halves
      goreEntryFrac = Number(Math.max(0.16, Math.min(0.46, goreEntryFrac + 0.012)).toFixed(4));
      goreExitFrac = Number(Math.min(0.84, Math.max(0.54, goreExitFrac - 0.012)).toFixed(4));

      let outerEntryFrac = 0.06;
      let outerExitFrac = 0.94;
      let foundOuterEntry = false;
      for (let k = 0; k <= sampleSteps; k++) {
        const frac = k / sampleSteps;
        const sinP = Math.sin(Math.PI * frac);
        const bell = sinP * sinP;
        const uMain = (startU + frac * spanU) % 1;
        const ms = sampleAtProgress(uMain);
        const bx = ms.x + ms.rx * (lateralPeak * bell);
        const bz = ms.z + ms.rz * (lateralPeak * bell);
        const pOuterX = bx + ms.rx * (scRailOffset * side);
        const pOuterZ = bz + ms.rz * (scRailOffset * side);
        const outerLatFromMain = (pOuterX - ms.x) * ms.rx + (pOuterZ - ms.z) * ms.rz;
        const outerClearsMain = outerLatFromMain * side >= RAIL_OFFSET + 1.25;
        if (!foundOuterEntry && frac > 0.01 && frac <= 0.45 && outerClearsMain) {
          outerEntryFrac = frac;
          foundOuterEntry = true;
        }
        if (frac >= 0.55 && frac < 0.99 && outerClearsMain) {
          outerExitFrac = frac;
        }
      }
      outerEntryFrac = Number(Math.max(0.03, Math.min(goreEntryFrac - 0.03, outerEntryFrac)).toFixed(4));
      outerExitFrac = Number(Math.min(0.97, Math.max(goreExitFrac + 0.03, outerExitFrac)).toFixed(4));

      const preLeadU = 0.012;
      const postLeadU = 0.012;
      const entryOpenStartU = ((startU - preLeadU) % 1 + 1) % 1;
      const entryOpenEndU = ((startU + goreEntryFrac * spanU) % 1 + 1) % 1;
      const exitOpenStartU = ((startU + goreExitFrac * spanU) % 1 + 1) % 1;
      const exitOpenEndU = ((endU + postLeadU) % 1 + 1) % 1;

      const branch = {
        id: scDef.id || `shortcut-${si + 1}`,
        label: scDef.label || "SPLIT SHORTCUT",
        style: scDef.style || "asphalt",
        startU,
        endU,
        spanU,
        side,
        lateralPeak,
        yDelta,
        ROAD_HALF_WIDTH: scRoadW,
        RAIL_OFFSET: scRailOffset,
        RAIL_LIMIT: scRailLimit,
        totalLength: scLen,
        samples: scSamples,
        entrySample,
        exitSample,
        innerOpenEntryFrac: goreEntryFrac,
        innerOpenExitFrac: goreExitFrac,
        outerOpenEntryFrac: outerEntryFrac,
        outerOpenExitFrac: outerExitFrac,
        entryOpenStartU,
        entryOpenEndU,
        exitOpenStartU,
        exitOpenEndU,
      };
      shortcuts.push(branch);
      shortcutMap[branch.id] = branch;

      // Open main-track guardrail throats precisely across diverge & merge intersection intervals
      railOpenings.push({
        branchId: branch.id,
        kind: "entry",
        side,
        startU: entryOpenStartU,
        endU: entryOpenEndU,
        throatFrac: goreEntryFrac,
      });
      railOpenings.push({
        branchId: branch.id,
        kind: "exit",
        side,
        startU: exitOpenStartU,
        endU: exitOpenEndU,
        throatFrac: goreExitFrac,
      });
    }

    function isRailOpenAt(u, side) {
      for (let i = 0; i < railOpenings.length; i++) {
        const op = railOpenings[i];
        if (op.side === side && isUInSpan(u, op.startU, op.endU)) {
          return true;
        }
      }
      return false;
    }

    function sampleBranchAtFrac(branch, frac) {
      if (!branch || !branch.samples || !branch.samples.length) return sampleAtProgress(0);
      const list = branch.samples;
      const n = list.length - 1;
      const cf = Math.max(0, Math.min(1, Number(frac) || 0));
      const pos = cf * n;
      const idx = Math.min(n - 1, Math.floor(pos));
      const f = pos - idx;
      const a = list[idx];
      const b = list[idx + 1] || a;
      const tx = a.tx + (b.tx - a.tx) * f;
      const tz = a.tz + (b.tz - a.tz) * f;
      const tl = Math.hypot(tx, tz) || 1;
      return {
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        z: a.z + (b.z - a.z) * f,
        tx: tx / tl,
        ty: a.ty + (b.ty - a.ty) * f,
        tz: tz / tl,
        rx: -tz / tl,
        rz: tx / tl,
        curv: 0,
        bankAngle: (a.bankAngle || 0) + ((b.bankAngle || 0) - (a.bankAngle || 0)) * f,
        u: a.uMain + (b.uMain - a.uMain) * f,
        uMain: a.uMain + (b.uMain - a.uMain) * f,
        frac: cf,
      };
    }

    function sampleBranchAtProgress(branchId, u) {
      const branch = shortcutMap[branchId];
      if (!branch) return sampleAtProgress(u);
      const wu = ((u % 1) + 1) % 1;
      const distFromStart = wu >= branch.startU ? (wu - branch.startU) : (1 - branch.startU + wu);
      const frac = Math.max(0, Math.min(1, distFromStart / Math.max(1e-4, branch.spanU)));
      return sampleBranchAtFrac(branch, frac);
    }

    function sliceBranchSamples(branch, startFrac, endFrac) {
      const sf = Math.max(0, Math.min(1, Number(startFrac) || 0));
      const ef = Math.max(sf + 0.05, Math.min(1, Number(endFrac) || 1));
      const steps = Math.max(10, Math.round((ef - sf) * 44));
      const out = [];
      for (let i = 0; i <= steps; i++) {
        out.push(sampleBranchAtFrac(branch, sf + (i / steps) * (ef - sf)));
      }
      return out;
    }

    // Session 11 — Enclosed 3D Tunnels (rock / ice / concrete)
    const tunnels = [];
    const rawTunnels = !isArena && Array.isArray(def.tunnels) ? def.tunnels : [];
    for (let ti = 0; ti < rawTunnels.length; ti++) {
      const td = rawTunnels[ti];
      const branch = td.branchId ? shortcutMap[td.branchId] : null;
      let startFrac = branch ? (td.startFrac ?? 0.16) : null;
      let endFrac = branch ? (td.endFrac ?? 0.84) : null;
      if (branch) {
        // Guarantee shortcut tunnel walls & portal pillars never intrude onto the main race road
        const tunHalfSpan = (branch.RAIL_OFFSET || (branch.ROAD_HALF_WIDTH + 1.65)) + 0.65;
        const portalOuterHalf = tunHalfSpan + 1.5;
        const minClearFromMain = ROAD_HALF_WIDTH + 1.4;
        let safeStart = startFrac;
        let safeEnd = endFrac;
        const isFracClear = (f) => {
          const pt = sampleBranchAtFrac(branch, f);
          const ms = sampleAtProgress(pt.uMain);
          for (const sSide of [-1, 1]) {
            const px = pt.x + pt.rx * (sSide * portalOuterHalf);
            const pz = pt.z + pt.rz * (sSide * portalOuterHalf);
            const latMain = Math.abs((px - ms.x) * ms.rx + (pz - ms.z) * ms.rz);
            const dyMain = Math.abs(pt.y - ms.y);
            if (latMain < minClearFromMain && dyMain < 5.0) return false;
          }
          return true;
        };
        for (let f = Math.max(0.05, startFrac); f <= 0.45; f += 0.01) {
          if (isFracClear(f)) {
            safeStart = Number(f.toFixed(3));
            break;
          }
        }
        for (let f = Math.min(0.95, endFrac); f >= 0.55; f -= 0.01) {
          if (isFracClear(f)) {
            safeEnd = Number(f.toFixed(3));
            break;
          }
        }
        if (safeEnd > safeStart + 0.12) {
          startFrac = Math.max(startFrac, safeStart);
          endFrac = Math.min(endFrac, safeEnd);
        }
      }
      const tSamples = branch
        ? sliceBranchSamples(branch, startFrac, endFrac)
        : sliceMainSamples(td.startU ?? 0.45, td.endU ?? 0.55);
      tunnels.push({
        id: td.id || `tunnel-${ti + 1}`,
        name: td.name || "TUNNEL",
        branchId: branch ? branch.id : null,
        startU: branch ? null : (td.startU ?? 0.45),
        endU: branch ? null : (td.endU ?? 0.55),
        startFrac,
        endFrac,
        material: td.material || "concrete", // "rock" | "ice" | "concrete"
        archHeight: Number(td.archHeight) || 7.6,
        roadHalfWidth: branch ? branch.ROAD_HALF_WIDTH : ROAD_HALF_WIDTH,
        railOffset: branch ? branch.RAIL_OFFSET : RAIL_OFFSET,
        lightColor: td.lightColor || "#00f0ff",
        samples: tSamples,
      });
    }

    // Session 11 — Multi-Elevation Suspension Bridges & Spiral Overpasses
    const bridges = [];
    const overpasses = [];
    const rawBridges = !isArena && Array.isArray(def.bridges) ? def.bridges : [];
    for (let bi = 0; bi < rawBridges.length; bi++) {
      const bd = rawBridges[bi];
      const branch = bd.branchId ? shortcutMap[bd.branchId] : null;
      const bSamples = branch
        ? sliceBranchSamples(branch, bd.startFrac ?? 0.10, bd.endFrac ?? 0.90)
        : sliceMainSamples(bd.startU ?? 0.08, bd.endU ?? 0.18);
      const bridgeObj = {
        id: bd.id || `bridge-${bi + 1}`,
        name: bd.name || "SUSPENSION BRIDGE",
        style: bd.style || "suspension", // "suspension" | "overpass"
        branchId: branch ? branch.id : null,
        startU: branch ? null : (bd.startU ?? 0.08),
        endU: branch ? null : (bd.endU ?? 0.18),
        startFrac: branch ? (bd.startFrac ?? 0.10) : null,
        endFrac: branch ? (bd.endFrac ?? 0.90) : null,
        towerHeight: Number(bd.towerHeight) || 26,
        towerColor: bd.towerColor || "#e11d48",
        roadHalfWidth: branch ? branch.ROAD_HALF_WIDTH : ROAD_HALF_WIDTH,
        railOffset: branch ? branch.RAIL_OFFSET : RAIL_OFFSET,
        samples: bSamples,
      };
      bridges.push(bridgeObj);
      if (bridgeObj.style === "overpass" || (branch && (branch.yDelta || 0) >= 3.0)) {
        overpasses.push(bridgeObj);
      }
    }

    function isInsideTunnel(branchId, u, branchFrac) {
      for (let i = 0; i < tunnels.length; i++) {
        const tn = tunnels[i];
        if (tn.branchId !== (branchId || null)) continue;
        if (branchId) {
          if (branchFrac >= tn.startFrac && branchFrac <= tn.endFrac) return true;
        } else if (isUInSpan(u, tn.startU, tn.endU)) {
          return true;
        }
      }
      return false;
    }

    function isOnBridge(branchId, u, branchFrac) {
      for (let i = 0; i < bridges.length; i++) {
        const br = bridges[i];
        if (br.branchId !== (branchId || null)) continue;
        if (branchId) {
          if (branchFrac >= br.startFrac && branchFrac <= br.endFrac) return true;
        } else if (isUInSpan(u, br.startU, br.endU)) {
          return true;
        }
      }
      return false;
    }

    function projectPoint(x, z, yHint) {
      const hasYHint = typeof yHint === "number" && Number.isFinite(yHint);
      let bestIdx = 0;
      let bestScore = Infinity;
      let bestDistSq = Infinity;
      for (let i = 0; i < count; i++) {
        const s = samples[i];
        const dSq = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
        const dy = hasYHint ? (yHint - s.y) : 0;
        const score = dSq + dy * dy * 3.5;
        if (score < bestScore) {
          bestScore = score;
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      const prevIdx = (bestIdx - 1 + count) % count;
      const nextIdx = (bestIdx + 1) % count;
      let bestSegU = bestIdx / count;
      let bestSegDistSq = bestDistSq;
      let bestSegScore = bestScore;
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
        const py = a.y + (b.y - a.y) * t;
        const pz = a.z + dz * t;
        const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
        const dy = hasYHint ? (yHint - py) : 0;
        const score = dSq + dy * dy * 3.5;
        if (score <= bestSegScore) {
          bestSegScore = score;
          bestSegDistSq = dSq;
          bestSegU = ((i0 + t) / count) % 1;
        }
      }
      if (bestSegU < 0) bestSegU += 1;
      let s = sampleAtProgress(bestSegU);
      let lateral = (x - s.x) * s.rx + (z - s.z) * s.rz;
      let activeBranchId = null;
      let activeBranchFrac = 0;
      let activeRailLimit = RAIL_LIMIT;
      let activeRoadHalfWidth = ROAD_HALF_WIDTH;
      let railOpenLeft = isRailOpenAt(bestSegU, -1);
      let railOpenRight = isRailOpenAt(bestSegU, 1);

      // Evaluate branching split-shortcut splines with elevation-aware disambiguation
      for (let bi = 0; bi < shortcuts.length; bi++) {
        const br = shortcuts[bi];
        const list = br.samples;
        const nB = list.length;
        let bBest = 0;
        let bBestScore = Infinity;
        for (let i = 0; i < nB; i++) {
          const bs = list[i];
          const dSq = (x - bs.x) * (x - bs.x) + (z - bs.z) * (z - bs.z);
          const dy = hasYHint ? (yHint - bs.y) : 0;
          const score = dSq + dy * dy * 3.5;
          if (score < bBestScore) {
            bBestScore = score;
            bBest = i;
          }
        }
        // Quick reject if far from this shortcut
        if (bBestScore > bestSegScore + 1600) continue;

        let segFrac = bBest / (nB - 1);
        let segDistSq = Infinity;
        let segScore = bBestScore;
        const cStart = Math.max(0, bBest - 1);
        const cEnd = Math.min(nB - 2, bBest);
        for (let i0 = cStart; i0 <= cEnd; i0++) {
          const a = list[i0];
          const b = list[i0 + 1];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const lenSq = dx * dx + dz * dz;
          if (lenSq < 1e-6) continue;
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lenSq));
          const px = a.x + dx * t;
          const py = a.y + (b.y - a.y) * t;
          const pz = a.z + dz * t;
          const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
          const dy = hasYHint ? (yHint - py) : 0;
          const score = dSq + dy * dy * 3.5;
          if (score <= segScore) {
            segScore = score;
            segDistSq = dSq;
            segFrac = (i0 + t) / (nB - 1);
          }
        }
        const bs = sampleBranchAtFrac(br, segFrac);
        const bLat = (x - bs.x) * bs.rx + (z - bs.z) * bs.rz;
        const withinCorridor = Math.abs(bLat) <= br.RAIL_LIMIT + 3.2;
        const insideBranchSpan = segFrac > 0.03 && segFrac < 0.97;
        if (withinCorridor && insideBranchSpan && segScore < bestSegScore) {
          bestSegScore = segScore;
          bestSegDistSq = segDistSq;
          bestSegU = bs.uMain;
          s = bs;
          lateral = bLat;
          activeBranchId = br.id;
          activeBranchFrac = segFrac;
          activeRailLimit = br.RAIL_LIMIT;
          activeRoadHalfWidth = br.ROAD_HALF_WIDTH;
          // Inner side facing main track is open across diverge & merge throats; outer side stays open while inside main shoulder
          const nearInnerThroat = segFrac <= br.innerOpenEntryFrac || segFrac >= br.innerOpenExitFrac;
          const nearOuterThroat = segFrac <= (br.outerOpenEntryFrac || 0) || segFrac >= (br.outerOpenExitFrac || 1);
          const innerSide = -br.side;
          const outerSide = br.side;
          railOpenLeft = (nearInnerThroat && innerSide === -1) || (nearOuterThroat && outerSide === -1);
          railOpenRight = (nearInnerThroat && innerSide === 1) || (nearOuterThroat && outerSide === 1);
        }
      }

      return {
        sample: s,
        index: bestIdx,
        u: bestSegU,
        lateral,
        distSq: bestSegDistSq,
        branchId: activeBranchId,
        branchFrac: activeBranchFrac,
        railLimit: activeRailLimit,
        roadHalfWidth: activeRoadHalfWidth,
        railOpenLeft,
        railOpenRight,
        inTunnel: isInsideTunnel(activeBranchId, bestSegU, activeBranchFrac),
        onBridge: isOnBridge(activeBranchId, bestSegU, activeBranchFrac),
      };
    }

    // Zero ramps on all maps (pure ground racing, split shortcuts, tunnels & multi-elevation bridges)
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

    function surfaceHeightAt(wx, wz, projHint, yHint) {
      if (isArena && arenaFeatures) {
        return arenaFeatures.evalArenaHeight(wx, wz);
      }
      const p = projHint || projectPoint(wx, wz, yHint);
      const s = p.sample;
      const halfW = typeof p.roadHalfWidth === "number" ? p.roadHalfWidth : ROAD_HALF_WIDTH;
      const lat = (wx - s.x) * s.rx + (wz - s.z) * s.rz;
      const along = (wx - s.x) * s.tx + (wz - s.z) * s.tz;
      const bankLift = Math.sin(s.bankAngle || 0) * lat;
      const slopeLift = (s.ty || 0) * along;
      const absLat = Math.abs(lat);
      let surfaceMicro = 0;
      if (absLat >= halfW - 0.14 && absLat <= halfW + 1.05) {
        const rib = Math.sin((wx * 0.72 + wz * 0.72) * 3.8) * 0.014;
        surfaceMicro = 0.048 + rib;
      } else if (absLat > halfW + 1.05) {
        const shoulderDrop = Math.min(0.18, (absLat - (halfW + 1.05)) * 0.065);
        surfaceMicro = -shoulderDrop + Math.sin(wx * 0.85) * Math.cos(wz * 0.85) * 0.022;
      } else {
        surfaceMicro = Math.sin(wx * 0.19 + wz * 0.13) * 0.008 + Math.cos(wx * 0.53 - wz * 0.41) * 0.004;
      }
      return s.y + slopeLift + bankLift + surfaceMicro;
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
    const szDerivedTargets = Array.isArray(szRaw.targets) && szRaw.targets.length
      ? szRaw.targets
      : (typeof szRaw.targetKmh === "number" && szRaw.targetKmh > 0
        ? [Math.round(szRaw.targetKmh * 0.72), Math.round(szRaw.targetKmh * 0.88), Math.round(szRaw.targetKmh)]
        : [145, 190, 235]);
    const speedZone = {
      name: szRaw.name || "Speed Zone",
      startU: szRaw.startU,
      endU: szRaw.endU,
      targets: szDerivedTargets,
      startSample: sampleAtProgress(szRaw.startU),
      endSample: sampleAtProgress(szRaw.endU),
    };

    const dzRaw = def.driftZone || { name: "Drift Zone", startU: 0.42, endU: 0.62, targets: [900, 2200, 4000] };
    const dzDerivedTargets = Array.isArray(dzRaw.targets) && dzRaw.targets.length
      ? dzRaw.targets
      : (typeof dzRaw.targetScore === "number" && dzRaw.targetScore > 0
        ? [Math.round(dzRaw.targetScore * 0.35), Math.round(dzRaw.targetScore * 0.68), Math.round(dzRaw.targetScore)]
        : [900, 2200, 4000]);
    const driftZone = {
      name: dzRaw.name || "Drift Zone",
      startU: dzRaw.startU,
      endU: dzRaw.endU,
      targets: dzDerivedTargets,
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

    // Zero ramps of any kind on any track
    const dangerSign = null;
    const hasSlantedBarrelRollRamps = false;
    const hasAnyRamps = false;

    const rawBoards = def.bonusBoards || [];
    const maxSafeBoardLat = Math.max(2.0, RAIL_LIMIT - 0.85);
    const bonusBoards = rawBoards.map((b, idx) => {
      const s = sampleAtProgress(b.u);
      const rawLat = typeof b.lateral === "number" ? b.lateral : 0;
      const lat = isArena ? rawLat : Math.max(-maxSafeBoardLat, Math.min(maxSafeBoardLat, rawLat));
      const bx = s.x + s.rx * lat;
      const bz = s.z + s.rz * lat;
      return {
        id: b.id || `b${idx + 1}`,
        u: b.u,
        lateral: lat,
        xp: b.xp || b.value || 1500,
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
        rewardCr: bf.rewardCr || bf.rewardCredits || 4500,
        x: bx,
        y: surfaceHeightAt(bx, bz),
        z: bz,
        yaw: Math.atan2(s.tx, s.tz) + (lat >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
        discovered: false,
      };
    }

    const trackObj = {
      key: circuitKey || worldModel.defaultCircuit || "iceland",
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
      shortcuts,
      shortcutMap,
      railOpenings,
      tunnels,
      bridges,
      overpasses,
      isRailOpenAt,
      sampleBranchAtFrac,
      sampleBranchAtProgress,
      checkpoints,
      speedTrapU,
      speedTrapSample,
      speedZone,
      driftZone,
      dangerSign,
      hasSlantedBarrelRollRamps,
      hasAnyRamps,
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
