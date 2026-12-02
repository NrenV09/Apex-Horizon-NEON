// Apex Horizon — Session 5 Ambient AI Traffic, Collision Rebound & Near-Miss Skill Detector
(function () {
  "use strict";

  const TRAFFIC_COLORS = ["#cbd5e1", "#475569", "#94a3b8", "#334155", "#64748b", "#e2e8f0"];

  const TRAFFIC_SPEC = {
    massKg: 1520,
    powerKw: 145,
    peakTractionG: 0.78,
    dragArea: 0.68,
    brakeForce: 9.2,
    maxSpeedMps: 56,
    nitroMaxSpeedMps: 56,
    audioProfile: "turbo",
    gearThresholdsKmh: [0, 44, 82, 122, 165, 200, 220],
  };

  function createTraffic(track, count) {
    const cars = [];
    const total = count || 6;
    for (let i = 0; i < total; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const lane = dir === 1 ? track.ROAD_HALF_WIDTH * 0.56 : -track.ROAD_HALF_WIDTH * 0.56;
      const u = (0.12 + (i / total) * 0.84) % 1;
      const s = track.sampleAtProgress(u);
      const cruiseSpeedMps = 19 + (i % 3) * 4.5;
      const massKg = TRAFFIC_SPEC.massKg;
      cars.push({
        id: `tr-${i}`,
        u,
        dir,
        lane,
        homeLane: lane,
        spec: TRAFFIC_SPEC,
        massKg,
        cruiseSpeedMps,
        speedMps: cruiseSpeedMps,
        vx: s.tx * dir * cruiseSpeedMps,
        vz: s.tz * dir * cruiseSpeedMps,
        momentumKgMps: massKg * cruiseSpeedMps,
        knockTimer: 0,
        yawVel: 0,
        hitCooldown: 0,
        rpm: 2400,
        gear: 3,
        livery: TRAFFIC_COLORS[i % TRAFFIC_COLORS.length],
        x: s.x + s.rx * lane,
        y: s.y,
        z: s.z + s.rz * lane,
        yaw: Math.atan2(s.tx * dir, s.tz * dir),
        pitch: -s.ty * 0.5 * dir,
        roll: 0,
        nearMissCooldown: 0,
      });
    }
    return cars;
  }

  function stepTraffic(traffic, player, track, dt, weather) {
    let nearMissEarned = 0;
    let collided = false;
    let lastCollision = null;
    const isRain = weather === "rain";
    const physics = typeof window !== "undefined" ? window.ApexPhysics : null;
    const railLimit = typeof track.RAIL_LIMIT === "number" ? track.RAIL_LIMIT : (track.ROAD_HALF_WIDTH + 1.17);

    for (let i = 0; i < traffic.length; i++) {
      const c = traffic[i];
      const massKg = c.massKg || (c.spec && c.spec.massKg) || TRAFFIC_SPEC.massKg;
      c.massKg = massKg;

      if (c.nearMissCooldown > 0) c.nearMissCooldown = Math.max(0, c.nearMissCooldown - dt);
      if (c.hitCooldown > 0) c.hitCooldown = Math.max(0, c.hitCooldown - dt);

      if (c.knockTimer > 0) {
        // Free-body knockback skid after being pushed away by a collision
        c.knockTimer = Math.max(0, c.knockTimer - dt);
        const skidDrag = Math.exp(-1.55 * dt);
        c.vx *= skidDrag;
        c.vz *= skidDrag;
        c.x += c.vx * dt;
        c.z += c.vz * dt;
        c.yaw += (c.yawVel || 0) * dt;
        c.yawVel = (c.yawVel || 0) * Math.exp(-2.8 * dt);
        c.roll = Math.max(-0.24, Math.min(0.24, (c.yawVel || 0) * 0.045));

        const proj = track.projectPoint(c.x, c.z);
        if (Math.abs(proj.lateral) > railLimit) {
          const sign = Math.sign(proj.lateral);
          const excess = Math.abs(proj.lateral) - railLimit;
          c.x -= proj.sample.rx * sign * excess;
          c.z -= proj.sample.rz * sign * excess;
          const nx = proj.sample.rx * sign;
          const nz = proj.sample.rz * sign;
          const vInto = c.vx * nx + c.vz * nz;
          if (vInto > 0) {
            c.vx -= 1.35 * vInto * nx;
            c.vz -= 1.35 * vInto * nz;
          }
        }
        c.u = proj.u;
        c.y = proj.sample.y;
        c.pitch = -proj.sample.ty * 0.5 * c.dir;
        c.speedMps = Math.hypot(c.vx, c.vz);
        c.momentumKgMps = massKg * c.speedMps;
        c.lane = Math.max(-(track.ROAD_HALF_WIDTH - 1.5), Math.min(track.ROAD_HALF_WIDTH - 1.5, proj.lateral));
      } else {
        const sNow = track.sampleAtProgress(c.u);
        const aheadU = ((c.u + 0.014 * c.dir) % 1 + 1) % 1;
        const sAhead = track.sampleAtProgress(aheadU);
        const turnDot = Math.max(-1, Math.min(1, sNow.tx * sAhead.tx + sNow.tz * sAhead.tz));
        const cornerSlow = Math.max(0, Math.min(0.42, (1.0 - turnDot) * 5.0));
        const targetMps = (c.cruiseSpeedMps || 21) * (1.0 - cornerSlow);

        if (physics && typeof physics.computeRealWorldLongitudinal === "function") {
          const delta = targetMps - c.speedMps;
          const throttle = delta > 0.25 ? Math.min(0.85, 0.2 + delta * 0.16) : 0;
          const brake = delta < -1.0 ? Math.min(0.85, (-delta - 0.5) * 0.16) : 0;
          const res = physics.computeRealWorldLongitudinal(
            c.spec || TRAFFIC_SPEC,
            { vf: c.speedMps, rpm: c.rpm || 2400, shiftCutTimer: 0, airborne: false, launchArmed: false, launchBoostTimer: 0, draftFactor: 0 },
            { throttle, brake, nitro: false },
            { dt, isRain, slopeSin: (sNow.ty || 0) * c.dir }
          );
          c.speedMps = Math.max(0, res.vf);
        } else {
          c.speedMps += (targetMps - c.speedMps) * Math.min(1, dt * 1.4);
        }

        const homeLane = typeof c.homeLane === "number" ? c.homeLane : c.lane;
        c.lane += (homeLane - c.lane) * (1 - Math.exp(-1.6 * dt));

        const du = (c.speedMps * dt * c.dir) / track.totalLength;
        c.u = ((c.u + du) % 1 + 1) % 1;
        const s = track.sampleAtProgress(c.u);
        c.x = s.x + s.rx * c.lane;
        c.y = s.y;
        c.z = s.z + s.rz * c.lane;
        c.vx = s.tx * c.dir * c.speedMps;
        c.vz = s.tz * c.dir * c.speedMps;
        c.momentumKgMps = massKg * c.speedMps;
        c.yaw = Math.atan2(s.tx * c.dir, s.tz * c.dir);
        c.pitch = -s.ty * 0.5 * c.dir;
        c.roll *= Math.exp(-6 * dt);
      }

      if (!player) continue;
      const dx = player.x - c.x;
      const dz = player.z - c.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 2.35 && dist > 0.01) {
        if (c.hitCooldown <= 0) {
          let col = null;
          if (physics && typeof physics.resolveVehicleCollision === "function") {
            col = physics.resolveVehicleCollision(player, c, 2.35);
          } else {
            const push = (2.35 - dist) * 0.85;
            player.x += (dx / dist) * push;
            player.z += (dz / dist) * push;
            player.vx *= 0.707;
            player.vz *= 0.707;
            c.hitCooldown = 0.35;
          }
          if (col) {
            lastCollision = col;
            player.impactStrength = Math.max(player.impactStrength || 0, col.highSpeedKeTransfer ? 0.82 : 0.45);
            collided = true;
            c.nearMissCooldown = 2.0;
          }
        }
      } else if (dist < 4.4 && player.speedKmh > 115 && c.nearMissCooldown <= 0) {
        c.nearMissCooldown = 3.0;
        nearMissEarned += Math.round(200 + player.speedKmh * 1.4);
      }
    }

    return { nearMissEarned, collided, lastCollision };
  }

  window.ApexTraffic = { createTraffic, stepTraffic, TRAFFIC_SPEC };
})();
