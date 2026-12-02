// Apex Horizon — Session 5 Multi-Circuit Spline & Speed-Trap Builder (GAME/models/world.json)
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
    if (worldModel.circuits) {
      const key = circuitKey || worldModel.defaultCircuit || "coastal";
      return worldModel.circuits[key] || worldModel.circuits[worldModel.defaultCircuit] || Object.values(worldModel.circuits)[0];
    }
    return worldModel;
  }

  function createCircuitTrack(worldModel, circuitKey) {
    const def = resolveCircuitDef(worldModel, circuitKey);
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

    // Compute smoothed per-sample curvature (rad/m) for Dynamic Braking / Racing Line
    for (let i = 0; i < count; i++) {
      const a = samples[(i - 2 + count) % count];
      const b = samples[(i + 2) % count];
      const dot = Math.max(-1, Math.min(1, a.tx * b.tx + a.tz * b.tz));
      const ang = Math.acos(dot);
      const segLen = Math.max(1, Math.hypot(b.x - a.x, b.z - a.z));
      samples[i].curv = ang / segLen;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const s = samples[i];
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.z < minZ) minZ = s.z;
      if (s.z > maxZ) maxZ = s.z;
    }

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
      return {
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        z: a.z + (b.z - a.z) * f,
        tx: tx / tl,
        ty: a.ty + (b.ty - a.ty) * f,
        tz: tz / tl,
        rx: -tz / tl,
        rz: tx / tl,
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
      // Sub-segment continuous projection across adjacent segments (eliminates high-speed elevation stair-stepping)
      const prevIdx = (bestIdx - 1 + count) % count;
      const nextIdx = (bestIdx + 1) % count;
      const candidates = [
        [prevIdx, bestIdx],
        [bestIdx, nextIdx],
      ];
      let bestSegU = bestIdx / count;
      let bestSegDistSq = bestDistSq;
      for (let c = 0; c < 2; c++) {
        const i0 = candidates[c][0];
        const i1 = candidates[c][1];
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

    function worldToMinimap(x, z, size) {
      const pad = 16;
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

    const dangerSign = null;

    const rawBoards = def.bonusBoards || [];
    const bonusBoards = rawBoards.map((b, idx) => {
      const s = sampleAtProgress(b.u);
      const lat = typeof b.lateral === "number" ? b.lateral : 0;
      return {
        id: b.id || `b${idx + 1}`,
        u: b.u,
        lateral: lat,
        xp: b.xp || 1500,
        x: s.x + s.rx * lat,
        y: s.y,
        z: s.z + s.rz * lat,
        yaw: Math.atan2(s.tx, s.tz),
        smashed: false,
      };
    });

    let barnFind = null;
    if (def.barnFind && typeof def.barnFind.u === "number") {
      const bf = def.barnFind;
      const s = sampleAtProgress(bf.u);
      const lat = typeof bf.lateral === "number" ? bf.lateral : (ROAD_HALF_WIDTH + 4.2);
      barnFind = {
        id: bf.id || `bf-${circuitKey}`,
        name: bf.name || "Horizon Barn Find",
        relic: bf.relic || "Classic Motorsport Prototype",
        u: bf.u,
        lateral: lat,
        rewardCr: bf.rewardCr || 4500,
        x: s.x + s.rx * lat,
        y: s.y,
        z: s.z + s.rz * lat,
        yaw: Math.atan2(s.tx, s.tz) + (lat >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
        discovered: false,
      };
    }

    const RAIL_OFFSET = ROAD_HALF_WIDTH + 2.15;
    const RAIL_CAR_HALF_WIDTH = 0.98;
    const RAIL_LIMIT = RAIL_OFFSET - RAIL_CAR_HALF_WIDTH;

    return {
      key: circuitKey || worldModel.defaultCircuit || "coastal",
      def,
      name: def.name || "Circuit",
      subtitle: def.subtitle || "",
      ROAD_HALF_WIDTH,
      RAIL_OFFSET,
      RAIL_CAR_HALF_WIDTH,
      RAIL_LIMIT,
      samples,
      totalLength,
      speedTrapU,
      speedTrapSample,
      speedZone,
      driftZone,
      dangerSign,
      bonusBoards,
      barnFind,
      bounds: { minX, maxX, minZ, maxZ },
      sampleAtProgress,
      projectPoint,
      worldToMinimap,
    };
  }

  window.ApexTrack = { createCircuitTrack, resolveCircuitDef };
})();
