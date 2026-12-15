// Apex Horizon — 30 Hz Zero-Lag RFC 6455 WebSocket Client with Cubic Hermite + Quaternion Slerp Interpolation
(function () {
  "use strict";

  const MAX_SNAPSHOT_BUFFER = 6;
  const RENDER_DELAY_MS = 50;
  const MAX_EXTRAPOLATION_S = 0.10;
  const EMIT_INTERVAL_MS = 1000 / 30;
  const PING_INTERVAL_MS = 2000;
  const STATIONARY_KEEPALIVE_MS = 500;

  function lerpAngle(a, b, t) {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  function eulerToQuat(yaw, pitch, roll) {
    const cy = Math.cos((yaw || 0) * 0.5);
    const sy = Math.sin((yaw || 0) * 0.5);
    const cp = Math.cos((pitch || 0) * 0.5);
    const sp = Math.sin((pitch || 0) * 0.5);
    const cr = Math.cos((roll || 0) * 0.5);
    const sr = Math.sin((roll || 0) * 0.5);
    return [
      cy * sp * cr + sy * cp * sr,
      sy * cp * cr - cy * sp * sr,
      cy * cp * sr - sy * sp * cr,
      cy * cp * cr + sy * sp * sr,
    ];
  }

  function slerpQuat(qa, qb, t) {
    const a = Array.isArray(qa) && qa.length === 4 ? qa : [0, 0, 0, 1];
    const b = Array.isArray(qb) && qb.length === 4 ? qb : [0, 0, 0, 1];
    let ax = a[0], ay = a[1], az = a[2], aw = a[3];
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    let dot = ax * bx + ay * by + az * bz + aw * bw;
    if (dot < 0) {
      dot = -dot;
      bx = -bx; by = -by; bz = -bz; bw = -bw;
    }
    if (dot > 0.9995) {
      const rx = ax + (bx - ax) * t;
      const ry = ay + (by - ay) * t;
      const rz = az + (bz - az) * t;
      const rw = aw + (bw - aw) * t;
      const len = Math.hypot(rx, ry, rz, rw) || 1;
      return [rx / len, ry / len, rz / len, rw / len];
    }
    const theta0 = Math.acos(Math.max(-1, Math.min(1, dot)));
    const theta = theta0 * t;
    const sinTheta = Math.sin(theta);
    const sinTheta0 = Math.sin(theta0) || 1;
    const s0 = Math.cos(theta) - dot * (sinTheta / sinTheta0);
    const s1 = sinTheta / sinTheta0;
    return [
      s0 * ax + s1 * bx,
      s0 * ay + s1 * by,
      s0 * az + s1 * bz,
      s0 * aw + s1 * bw,
    ];
  }

  function hermiteInterpolatePos(p0, v0, p1, v1, dtSec, uRaw) {
    const u = Math.max(0, Math.min(1, Number(uRaw) || 0));
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    const aP = Array.isArray(p0) && p0.length === 3 ? p0 : [0, 0, 0];
    const bP = Array.isArray(p1) && p1.length === 3 ? p1 : aP;
    const aV = Array.isArray(v0) && v0.length === 3 ? v0 : [0, 0, 0];
    const bV = Array.isArray(v1) && v1.length === 3 ? v1 : aV;
    const dt = Math.max(0.001, Number(dtSec) || 0.0333);
    return [
      h00 * aP[0] + h10 * (aV[0] * dt) + h01 * bP[0] + h11 * (bV[0] * dt),
      h00 * aP[1] + h10 * (aV[1] * dt) + h01 * bP[1] + h11 * (bV[1] * dt),
      h00 * aP[2] + h10 * (aV[2] * dt) + h01 * bP[2] + h11 * (bV[2] * dt),
    ];
  }

  function interpolateRemoteBuffer(arr, renderTs) {
    if (!arr || !arr.length) return null;
    if (renderTs <= arr[0].ts) return arr[0].state;
    const last = arr[arr.length - 1];
    if (renderTs >= last.ts) {
      const ex = Math.min(MAX_EXTRAPOLATION_S, Math.max(0, (renderTs - last.ts) / 1000));
      const v = last.state.v || [0, 0, 0];
      const p = last.state.p || [0, 0, 0];
      const wheelSpin = (last.state.ws || 0) + Math.hypot(v[0], v[2]) * ex * 2.8;
      return {
        ...last.state,
        p: [p[0] + v[0] * ex, p[1] + (v[1] || 0) * ex, p[2] + v[2] * ex],
        ws: wheelSpin,
      };
    }
    for (let i = arr.length - 2; i >= 0; i--) {
      if (renderTs >= arr[i].ts && renderTs <= arr[i + 1].ts) {
        const dtMs = Math.max(1, arr[i + 1].ts - arr[i].ts);
        const t = (renderTs - arr[i].ts) / dtMs;
        const a = arr[i].state;
        const b = arr[i + 1].state;
        const qa = a.q || eulerToQuat(a.y, a.pt, a.rl);
        const qb = b.q || eulerToQuat(b.y, b.pt, b.rl);
        const av = a.v || [0, 0, 0];
        const bv = b.v || av;
        return {
          ...b,
          p: hermiteInterpolatePos(a.p, av, b.p, bv, dtMs / 1000, t),
          v: [
            av[0] + (bv[0] - av[0]) * t,
            av[1] + (bv[1] - av[1]) * t,
            av[2] + (bv[2] - av[2]) * t,
          ],
          q: slerpQuat(qa, qb, t),
          y: lerpAngle(a.y || 0, b.y || 0, t),
          pt: (a.pt || 0) + ((b.pt || 0) - (a.pt || 0)) * t,
          rl: (a.rl || 0) + ((b.rl || 0) - (a.rl || 0)) * t,
          st: (a.st || 0) + ((b.st || 0) - (a.st || 0)) * t,
          ws: (a.ws || 0) + ((b.ws || 0) - (a.ws || 0)) * t,
          _extrapolated: false,
          _latestSnapTs: arr[arr.length - 1].ts,
        };
      }
    }
    return last.state;
  }

  function applyErrorCorrectionBlend(corrState, rawSample, nowMs, latestSnapTs) {
    if (!rawSample || !Array.isArray(rawSample.p)) return rawSample;
    const st = corrState || {
      ox: 0,
      oy: 0,
      oz: 0,
      blendQ: null,
      blendT: 0,
      lastRenderP: null,
      lastRenderQ: null,
      lastSnapTs: 0,
      lastFrameMs: 0,
    };
    const curFrameMs = typeof nowMs === "number" ? nowMs : Date.now();
    const dtSec = st.lastFrameMs > 0
      ? Math.max(0.001, Math.min(0.1, (curFrameMs - st.lastFrameMs) / 1000))
      : (1 / 60);
    st.lastFrameMs = curFrameMs;

    const snapTs = Number(latestSnapTs || rawSample._latestSnapTs || rawSample.t || 0);
    const targetP = rawSample.p;
    const targetQ = Array.isArray(rawSample.q) && rawSample.q.length === 4
      ? rawSample.q
      : eulerToQuat(rawSample.y, rawSample.pt, rawSample.rl);

    // When a new packet arrives after prior render frames, capture any residual discrepancy into decaying offset
    if (st.lastRenderP && snapTs > st.lastSnapTs && st.lastSnapTs > 0) {
      const expectedStepM = Math.hypot(
        (rawSample.v && rawSample.v[0]) || 0,
        (rawSample.v && rawSample.v[1]) || 0,
        (rawSample.v && rawSample.v[2]) || 0
      ) * dtSec;
      const jumpDx = st.lastRenderP[0] - targetP[0];
      const jumpDy = st.lastRenderP[1] - targetP[1];
      const jumpDz = st.lastRenderP[2] - targetP[2];
      const jumpDist = Math.hypot(jumpDx, jumpDy, jumpDz);
      if (jumpDist > 14.0) {
        // Large teleport/respawn: snap cleanly without rubber-banding across the track
        st.ox = 0;
        st.oy = 0;
        st.oz = 0;
        st.blendQ = null;
        st.blendT = 0;
      } else if (jumpDist > Math.max(0.04, expectedStepM * 1.35)) {
        st.ox = jumpDx;
        st.oy = jumpDy;
        st.oz = jumpDz;
        st.blendQ = st.lastRenderQ || targetQ;
        st.blendT = 1.0;
      }
    }
    if (snapTs > 0) st.lastSnapTs = snapTs;

    const decay = Math.exp(-15.0 * dtSec);
    st.ox *= decay;
    st.oy *= decay;
    st.oz *= decay;
    if (Math.hypot(st.ox, st.oy, st.oz) < 0.002) {
      st.ox = 0;
      st.oy = 0;
      st.oz = 0;
    }

    const blendedP = [
      targetP[0] + st.ox,
      targetP[1] + st.oy,
      targetP[2] + st.oz,
    ];
    let blendedQ = targetQ;
    if (st.blendQ && st.blendT > 0.01) {
      st.blendT *= decay;
      blendedQ = slerpQuat(targetQ, st.blendQ, st.blendT);
    } else {
      st.blendQ = null;
      st.blendT = 0;
    }

    st.lastRenderP = blendedP;
    st.lastRenderQ = blendedQ;
    return {
      ...rawSample,
      p: blendedP,
      q: blendedQ,
      _errorOffsetM: Math.hypot(st.ox, st.oy, st.oz),
    };
  }

  function buildTelemetryPayload(car, input, meta) {
    const m = meta || {};
    const curLap = Math.max(1, Math.floor(car.lap || 1));
    const curCp = Math.max(0, Math.floor(car.checkpointIndex ?? car.nextCpIndex ?? 0));
    const nitroOn = Boolean(car.nitroActive);
    const driftingOn = Boolean(car.driftActive || Math.abs(car.driftAngleDeg || 0) > 10);
    const q = Array.isArray(car.quat) && car.quat.length === 4 ? car.quat : eulerToQuat(car.yaw, car.pitch, car.roll);
    return {
      t: typeof m.nowMs === "number" ? Math.round(m.nowMs) : Date.now(),
      id: m.id || "",
      p: [
        Math.round((car.x || 0) * 1000) / 1000,
        Math.round((car.y || 0) * 1000) / 1000,
        Math.round((car.z || 0) * 1000) / 1000,
      ],
      q: [
        Math.round(q[0] * 10000) / 10000,
        Math.round(q[1] * 10000) / 10000,
        Math.round(q[2] * 10000) / 10000,
        Math.round(q[3] * 10000) / 10000,
      ],
      v: [
        Math.round((car.vx || 0) * 1000) / 1000,
        Math.round((car.vy || 0) * 1000) / 1000,
        Math.round((car.vz || 0) * 1000) / 1000,
      ],
      y: Math.round((car.yaw || 0) * 10000) / 10000,
      pt: Math.round((car.pitch || 0) * 10000) / 10000,
      rl: Math.round((car.roll || 0) * 10000) / 10000,
      st: Math.round((car.steer || 0) * 1000) / 1000,
      dr: driftingOn ? 1 : 0,
      ni: nitroOn ? 1 : 0,
      lap: curLap,
      cp: curCp,
      ws: Math.round((car.wheelSpinAngle || 0) * 100) / 100,
      bl: Boolean(car.brakeLights || (input && (input.brake || input.handbrake))) ? 1 : 0,
      th: input && input.throttle ? 1 : 0,
      br: input && input.brake ? 1 : 0,
      hb: Boolean(input && input.handbrake),
      rpm: Math.round(car.rpm || 950),
      g: car.gear || 1,
      da: Math.round((car.driftAngleDeg || 0) * 0.01745 * 1000) / 1000,
      pr: Math.round(Number(car.raceProgress || 0) * 10000) / 10000,
      as: Math.round(car.arenaScore || 0),
      cr: Boolean(car.inCrownZone),
      ds: Math.round(car.driftTrialScore || 0),
      bl_sec: Math.round(Number(car.bestLapSec || 0) * 1000) / 1000,
      ft_sec: Math.round(Number(car.finishTimeSec || 0) * 1000) / 1000,
      pm: Math.max(1, Math.round(Number(m.pingMs) || 12)),
    };
  }

  function resolveCarClassLetter(vehicleKey, piRating, explicitClass) {
    if (explicitClass && /^[SABCD]$/.test(String(explicitClass).toUpperCase())) {
      return String(explicitClass).toUpperCase();
    }
    const v = String(vehicleKey || "").toLowerCase();
    if (v.includes("titan") || v.includes("solaris") || v.includes("valkyrie")) return "S";
    if (v.includes("apex-v10") || v.includes("porsche") || v.includes("touge")) return "A";
    if (v.includes("raiden")) return "B";
    const pi = Number(piRating) || 0;
    if (pi >= 920) return "S";
    if (pi >= 820) return "A";
    if (pi >= 720) return "B";
    if (pi >= 620) return "C";
    return "D";
  }

  function computeRaceLadder(player, remotes, rivals, track, opts) {
    const o = opts || {};
    const totalLen = Math.max(500, Number(track && track.totalLength) || 3200);
    const totalCps = Math.max(1, Number(o.totalCheckpoints) || 8);
    const maxGrid = Math.max(1, Number(o.maxGrid) || 8);

    function evalRacerMetrics(r, isLocal, kind) {
      const lap = Math.max(1, Math.floor(Number(r.lap) || 1));
      let uFrac = 0;
      if (typeof r.trackU === "number" && Number.isFinite(r.trackU)) {
        uFrac = ((r.trackU % 1) + 1) % 1;
      } else if (track && typeof track.projectPoint === "function" && Number.isFinite(r.x) && Number.isFinite(r.z)) {
        const proj = track.projectPoint(r.x, r.z, r.y || 0);
        uFrac = proj && typeof proj.u === "number" ? (((proj.u % 1) + 1) % 1) : 0;
      } else if (typeof r.progress === "number" && Number.isFinite(r.progress)) {
        uFrac = Math.max(0, Math.min(0.9999, r.progress - Math.floor(r.progress)));
      }
      const rawProg = typeof r.raceProgress === "number"
        ? r.raceProgress
        : (typeof r.progress === "number" ? r.progress : ((lap - 1) + uFrac));
      const cp = typeof r.cp === "number"
        ? Math.max(0, Math.floor(r.cp))
        : (typeof r.checkpointIndex === "number"
          ? Math.max(0, Math.floor(r.checkpointIndex))
          : (lap === 1 && uFrac > 0.82 && rawProg <= 0.05 ? 0 : Math.floor(((lap - 1) + uFrac) * totalCps)));
      const signedU = (lap === 1 && cp === 0 && uFrac > 0.82) ? (uFrac - 1.0) : uFrac;
      const longitudinalM = ((lap - 1) + signedU) * totalLen;
      const splineScore = (lap - 1) * (totalLen * 10) + (cp / totalCps) * (totalLen * 0.45) + signedU * totalLen;
      const speedMps = typeof r.speedMps === "number"
        ? r.speedMps
        : (typeof r.speedKmh === "number"
          ? r.speedKmh / 3.6
          : (Array.isArray(r.v) ? Math.hypot(r.v[0] || 0, r.v[2] || 0) : Math.hypot(r.vx || 0, r.vz || 0)));
      return {
        id: r.id || (isLocal ? "local-player" : `racer-${Math.random()}`),
        name: r.callsign || r.name || (isLocal ? "YOU" : "RACER"),
        isPlayer: Boolean(isLocal),
        isRemote: kind === "remote",
        isAi: kind === "ai",
        pfpId: r.pfpId || r.pfp_id || "apex_driver",
        driverLevel: Math.max(0, Math.floor(Number(r.driverLevel ?? r.driver_level ?? 0))),
        carClass: resolveCarClassLetter(r.vehicle, r.piRating || r.pi_rating, r.carClass),
        vehicle: r.vehicleName || (r.spec && r.spec.name) || r.vehicle || "Apex GT",
        lap,
        cp,
        trackU: uFrac,
        progress: rawProg,
        longitudinalM,
        splineScore,
        speedMps: Math.max(0, speedMps || 0),
        bestLapSec: Number(r.bestLapSec || r.best_lap || r.bl_sec || 0),
        finishTimeSec: Number(r.finishTimeSec || r.finish_time || r.ft_sec || 0),
        pingMs: kind === "ai" ? 0 : Math.max(1, Math.round(Number(r.pingMs || r.ping_ms || o.localPingMs || 12))),
        eliminated: Boolean(r.eliminated),
        x: Number(r.x) || 0,
        y: Number(r.y) || 0,
        z: Number(r.z) || 0,
      };
    }

    const entries = [];
    if (player) {
      entries.push(evalRacerMetrics(player, true, "local"));
    }
    const remList = Array.isArray(remotes) ? remotes : [];
    for (let i = 0; i < remList.length; i++) {
      const rm = remList[i];
      if (!rm || rm.eliminated) continue;
      entries.push(evalRacerMetrics(rm, false, "remote"));
    }
    const aiList = Array.isArray(rivals) ? rivals : [];
    const remainingSlots = Math.max(0, maxGrid - entries.length);
    const aiCap = remList.length > 0 ? Math.min(aiList.length, remainingSlots) : aiList.length;
    for (let i = 0; i < aiCap; i++) {
      const ai = aiList[i];
      if (!ai || ai.eliminated) continue;
      entries.push(evalRacerMetrics(ai, false, "ai"));
    }

    entries.sort((a, b) => b.splineScore - a.splineScore);
    const leaderDist = entries.length ? entries[0].longitudinalM : 0;
    const playerEntry = entries.find((e) => e.isPlayer) || entries[0] || null;
    const playerDist = playerEntry ? playerEntry.longitudinalM : 0;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      e.rank = i + 1;
      const refSpd = Math.max(22, e.speedMps || (playerEntry && playerEntry.speedMps) || 46);
      e.gapToLeaderM = Math.max(0, Math.round(leaderDist - e.longitudinalM));
      e.gapToLeaderSec = Number((e.gapToLeaderM / refSpd).toFixed(1));
      const deltaFromPlayerM = e.longitudinalM - playerDist;
      e.gapToPlayerM = Math.round(deltaFromPlayerM);
      e.gapToPlayerSec = Number((deltaFromPlayerM / refSpd).toFixed(1));
    }

    const myRank = playerEntry ? playerEntry.rank : 1;
    return {
      position: myRank,
      total: Math.max(1, entries.length),
      entries,
      leader: entries[0] || null,
      playerEntry,
    };
  }

  function calculatePodiumRewards(opts) {
    const o = opts || {};
    const rank = Math.max(1, Math.floor(Number(o.rank) || 1));
    const isMp = Boolean(o.isMultiplayer);
    const driftScore = Math.max(0, Math.floor(Number(o.driftScore) || 0));
    const startLevel = Math.max(0, Math.floor(Number(o.currentLevel) || 0));
    const startXp = Math.max(0, Math.floor(Number(o.currentXp) || 0));
    const laps = Math.max(1, Math.floor(Number(o.laps) || 3));

    const placementCreditsTable = [4500, 3200, 2400, 1750, 1350, 1100, 950, 800];
    const placementXpTable = [650, 480, 360, 260, 200, 170, 150, 130];
    const placementCredits = placementCreditsTable[Math.min(rank - 1, placementCreditsTable.length - 1)];
    const driftCredits = Math.min(4000, Math.round(driftScore * 0.35));
    const mpBonusCredits = isMp ? 750 : 0;
    const totalCredits = placementCredits + driftCredits + mpBonusCredits;

    const placementXp = placementXpTable[Math.min(rank - 1, placementXpTable.length - 1)] + Math.max(0, (laps - 1) * 45);
    const driftXp = Math.min(450, Math.round(driftScore * 0.08));
    const totalXp = placementXp + driftXp;

    // Rare Tokens (T) strictly awarded for Multiplayer podium finishes (1st / 2nd / 3rd)
    let rareTokens = 0;
    if (isMp) {
      if (rank === 1) rareTokens = 25;
      else if (rank === 2) rareTokens = 15;
      else if (rank === 3) rareTokens = 10;
    }

    const xpPerLevel = 1000;
    const combinedXp = startXp + totalXp;
    const levelsGained = Math.floor(combinedXp / xpPerLevel);
    const endLevel = startLevel + levelsGained;
    const endXp = combinedXp % xpPerLevel;
    const startXpPct = Math.max(0, Math.min(100, Math.round((startXp / xpPerLevel) * 100)));
    const endXpPct = Math.max(0, Math.min(100, Math.round((endXp / xpPerLevel) * 100)));

    return {
      rank,
      isMultiplayer: isMp,
      placementCredits,
      driftCredits,
      mpBonusCredits,
      totalCredits,
      placementXp,
      driftXp,
      totalXp,
      rareTokens,
      startLevel,
      endLevel,
      levelsGained,
      startXp,
      endXp,
      xpPerLevel,
      startXpPct,
      endXpPct,
    };
  }

  function createNetClient(callbacks) {
    const buffers = new Map();
    const corrections = new Map();
    const cb = callbacks || {};
    let ws = null;
    let seq = 0;
    let myId = null;
    let mySpawnIndex = 0;
    let rttMs = 0;
    let clockOffsetMs = 0;
    let roster = [];
    let roomCode = "";
    let hostId = "";
    let includeBots = true;
    let roomLocked = false;
    let desiredJoin = null;
    let desiredHost = null;
    let connected = false;
    let roomsCache = [];
    let reconnectTimer = null;
    let pingTimer = null;
    let reconnectDelayMs = 1800;
    let lastEmitAtMs = 0;
    let lastSentPose = null;

    function sendPacket(type, data) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      seq += 1;
      ws.send(JSON.stringify({ v: 1, t: type, seq, d: data || {} }));
      return true;
    }

    function pushSnapshot(snap) {
      const ts = snap.ts || snap.t || Date.now();
      const seen = new Set();
      const list = snap.players || [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        seen.add(p.id);
        if (!buffers.has(p.id)) buffers.set(p.id, []);
        const arr = buffers.get(p.id);
        if (arr.length > 0) {
          const prevTs = arr[arr.length - 1].ts;
          if (ts < prevTs) continue;
          if (ts === prevTs) {
            arr[arr.length - 1].state = p;
            continue;
          }
        }
        arr.push({ ts, state: p });
        while (arr.length > MAX_SNAPSHOT_BUFFER) arr.shift();
      }
      for (const id of Array.from(buffers.keys())) {
        if (!seen.has(id)) {
          buffers.delete(id);
          corrections.delete(id);
          if (cb.onPeerLeft) cb.onPeerLeft(id);
        }
      }
    }

    function sampleRemote(id, serverNow) {
      const arr = buffers.get(id);
      if (!arr || !arr.length) return null;
      const raw = interpolateRemoteBuffer(arr, serverNow - RENDER_DELAY_MS);
      if (!raw) return null;
      if (!corrections.has(id)) {
        corrections.set(id, {
          ox: 0,
          oy: 0,
          oz: 0,
          blendQ: null,
          blendT: 0,
          lastRenderP: null,
          lastRenderQ: null,
          lastSnapTs: 0,
          lastFrameMs: 0,
        });
      }
      const latestSnapTs = arr[arr.length - 1].ts;
      return applyErrorCorrectionBlend(corrections.get(id), raw, serverNow, latestSnapTs);
    }

    function connect() {
      if (typeof WebSocket === "undefined" || typeof location === "undefined") return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/ws`);

      ws.addEventListener("open", () => {
        connected = true;
        reconnectDelayMs = 1800;
        if (cb.onStatus) cb.onStatus("CONNECTED");
        sendPacket("ping", { client_ts: Date.now() });
        sendPacket("list_rooms", {});
        if (desiredHost) {
          sendPacket("host_room", desiredHost);
          desiredHost = null;
        } else if (desiredJoin) {
          sendPacket("join_room", desiredJoin);
        }
      });

      ws.addEventListener("error", () => {
        // Handled cleanly on subsequent close event with exponential backoff
      });

      ws.addEventListener("message", (ev) => {
        let pkt;
        try {
          pkt = JSON.parse(ev.data);
        } catch {
          return;
        }
        const { t, d } = pkt;
        if (t === "welcome") {
          myId = d.player_id;
          clockOffsetMs = d.server_ts - Date.now();
        } else if (t === "pong") {
          rttMs = Math.max(0, Date.now() - (d.client_ts || Date.now()));
          if (typeof d.server_ts === "number") {
            clockOffsetMs = d.server_ts - Date.now() + Math.round(rttMs * 0.5);
          }
          if (cb.onPing) cb.onPing(rttMs);
        } else if (t === "rooms_list") {
          roomsCache = d.rooms || [];
          if (cb.onRoomsList) cb.onRoomsList(roomsCache, Number(d.online) || 0);
        } else if (t === "error") {
          if (cb.onError) cb.onError(d && d.message ? String(d.message) : "Connection error");
        } else if (t === "room_state") {
          roomCode = d.room || "";
          includeBots = d.include_bots !== false;
          roomLocked = Boolean(d.room_locked);
          const prevIds = new Set(roster.map((r) => r.id));
          roster = d.players || [];
          const hostEntry = roster.find((r) => r.is_host);
          hostId = d.host_id || (hostEntry ? hostEntry.id : "");
          const currIds = new Set(roster.map((r) => r.id));
          for (const oldId of prevIds) {
            if (!currIds.has(oldId)) {
              buffers.delete(oldId);
              if (cb.onPeerLeft) cb.onPeerLeft(oldId);
            }
          }
          const mine = roster.find((r) => r.id === myId);
          if (mine) {
            mySpawnIndex = Number(mine.spawn_index ?? mine.slot ?? 0);
            if (roomCode) {
              desiredJoin = {
                room: roomCode,
                callsign: mine.callsign || "DRIVER",
                vehicle: mine.vehicle || "apex-v10",
                livery: mine.livery || "",
                tuning: mine.tuning || "balanced",
                pfp_id: mine.pfp_id || "apex-cyan",
                driver_level: Number(mine.driver_level) || 0,
                pi_rating: Number(mine.pi_rating) || 980,
                boosters: Array.isArray(mine.boosters) ? mine.boosters : [],
                customization: mine.customization || {},
              };
            }
          }
          const rawLobbyCd = Number(d.lobby_countdown_ts) || 0;
          const localLobbyCountdownMs = rawLobbyCd > 0 ? rawLobbyCd - clockOffsetMs : 0;
          if (cb.onRoomState) {
            cb.onRoomState({
              room: roomCode,
              hostId,
              includeBots,
              roomLocked,
              players: roster,
              maxPlayers: Number(d.max_players) || 8,
              todPreset: d.tod_preset,
              weather: d.weather,
              circuit: d.circuit,
              trackVotes: d.track_votes || {},
              phase: d.phase,
              mpMode: d.mp_mode || "free_roam",
              customLaps: Number(d.custom_laps) || 3,
              elimIntervalMs: Number(d.elim_interval_ms) || 30000,
              nextElimTs: Number(d.next_elim_ts) || 0,
              elimRound: Number(d.elim_round) || 0,
              elimWinnerId: d.elim_winner_id || "",
              lobbyCountdownMs: localLobbyCountdownMs,
              chat: Array.isArray(d.chat) ? d.chat : [],
              loadedPlayers: Array.isArray(d.loaded_players) ? d.loaded_players : [],
              loadDeadlineMs: Number(d.load_deadline_ms) || 0,
              loadToken: Number(d.load_token) || 0,
              myId,
              mySpawnIndex,
            });
          }
        } else if (t === "world_snapshot") {
          pushSnapshot(d);
          if (cb.onWorldMeta) {
            cb.onWorldMeta({
              mpMode: d.mp_mode || "free_roam",
              customLaps: Number(d.custom_laps) || 3,
              nextElimTs: Number(d.next_elim_ts) || 0,
              elimRound: Number(d.elim_round) || 0,
              clockOffsetMs,
            });
          }
        } else if (t === "race_event") {
          if (d.event === "peer_left" && d.player_id) {
            buffers.delete(d.player_id);
            if (cb.onPeerLeft) cb.onPeerLeft(d.player_id);
          } else if (d.event === "lobby_chat") {
            if (cb.onLobbyChat) cb.onLobbyChat(d);
          } else if (d.event === "player_reset") {
            if (d.player_id && d.player_id !== myId && Array.isArray(d.pos) && d.pos.length === 3) {
              const yaw = Number(d.yaw) || 0;
              const nowTs = Date.now() + clockOffsetMs;
              buffers.set(d.player_id, [{
                ts: nowTs,
                state: {
                  p: d.pos,
                  v: [0, 0, 0],
                  q: eulerToQuat(yaw, 0, 0),
                  y: yaw,
                  pt: 0,
                  rl: 0,
                  st: 0,
                  ws: 0,
                  bl: 0,
                  dr: 0,
                  ni: 0,
                  lap: 1,
                  cp: 0,
                  gh: 3000,
                },
              }]);
            }
            if (cb.onPlayerReset) cb.onPlayerReset(d);
          } else if (d.event === "position_correction" && Array.isArray(d.pos)) {
            if (cb.onCorrection) cb.onCorrection(d.pos);
          } else if (d.event === "bots_toggled") {
            includeBots = (d.includeBots ?? d.include_bots) !== false;
            if (cb.onBotsToggled) cb.onBotsToggled(includeBots);
          } else if (d.event === "host_migrated" && d.host_id) {
            hostId = d.host_id;
            if (cb.onHostMigrated) cb.onHostMigrated(d.host_id);
          } else if (d.event === "map_loading" || d.event === "map_load_progress" || d.type === "LOAD_MAP" || d.type === "LOAD_MAP_PROGRESS") {
            const localDeadlineMs = d.deadline_ms ? d.deadline_ms - clockOffsetMs : Date.now() + 15000;
            if (typeof d.includeBots === "boolean" || typeof d.include_bots === "boolean") {
              includeBots = (d.includeBots ?? d.include_bots) !== false;
            }
            if (cb.onMapLoading) {
              cb.onMapLoading({
                isStart: d.event === "map_loading" || d.type === "LOAD_MAP",
                circuit: d.mapId || d.circuit || "",
                mpMode: d.mp_mode || "custom_race",
                includeBots,
                laps: Number(d.laps) || 3,
                elimIntervalMs: Number(d.elim_interval_ms) || 30000,
                localDeadlineMs,
                loadToken: Number(d.load_token) || 0,
                loadedIds: Array.isArray(d.loaded_ids) ? d.loaded_ids : [],
                loadedCount: Number(d.loaded_count) || 0,
                totalPlayers: Number(d.total_players) || Math.max(1, roster.length),
                players: Array.isArray(d.players) ? d.players : [],
              });
            }
          } else if ((d.event === "race_countdown" || d.type === "START_COUNTDOWN") && (d.startAtServerTime || d.start_ts)) {
            const nowMs = Date.now();
            const srvStart = Number(d.startAtServerTime || d.start_ts);
            const rawStart = srvStart - clockOffsetMs;
            const localStartTs = Math.max(nowMs + 400, Math.min(nowMs + 4000, rawStart));
            const localNextElimTs = d.next_elim_ts ? d.next_elim_ts - clockOffsetMs : 0;
            if (typeof d.includeBots === "boolean" || typeof d.include_bots === "boolean") {
              includeBots = (d.includeBots ?? d.include_bots) !== false;
            }
            if (cb.onRaceCountdown) {
              cb.onRaceCountdown(localStartTs, d.mapId || d.circuit, {
                mpMode: d.mp_mode || "custom_race",
                includeBots,
                laps: Number(d.laps) || 3,
                elimIntervalMs: Number(d.elim_interval_ms) || 30000,
                nextElimTs: localNextElimTs,
                startAtServerTime: srvStart,
              });
            }
          } else if (d.event === "mp_mode_start") {
            if (typeof d.includeBots === "boolean" || typeof d.include_bots === "boolean") {
              includeBots = (d.includeBots ?? d.include_bots) !== false;
            }
            if (cb.onMpModeStart) {
              cb.onMpModeStart({
                mpMode: d.mp_mode || "free_roam",
                circuit: d.mapId || d.circuit,
                includeBots,
              });
            }
          } else if (d.event === "elimination_knockout" || d.event === "elimination_winner") {
            if (cb.onMpEliminationEvent) {
              cb.onMpEliminationEvent({
                ...d,
                localNextElimTs: d.next_elim_ts ? d.next_elim_ts - clockOffsetMs : 0,
              });
            }
          } else if (d.event === "chat_emote" && d.text) {
            if (cb.onEmote) cb.onEmote(d.callsign || "RACER", d.text);
          } else if (d.event === "arcade_start" || d.event === "arcade_progress") {
            if (cb.onArcadeEvent) cb.onArcadeEvent(d);
          } else if (d.event === "eliminator_start" || d.event === "eliminator_win") {
            if (cb.onEliminatorEvent) cb.onEliminatorEvent(d);
          }
        }
      });

      ws.addEventListener("close", () => {
        connected = false;
        ws = null;
        if (cb.onStatus) cb.onStatus("OFFLINE · RETRYING");
        if (!reconnectTimer) {
          const delay = reconnectDelayMs;
          reconnectDelayMs = Math.min(30000, Math.round(reconnectDelayMs * 1.8));
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, delay);
        }
      });
    }

    function hostRoom(callsign, vehicle, livery, tuning, circuit, mpMode, profileMeta) {
      const meta = profileMeta || {};
      const payload = {
        callsign: callsign || "DRIVER",
        vehicle: vehicle || "apex-v10",
        livery: livery || "",
        tuning: tuning || "balanced",
        circuit: circuit || "iceland",
        mp_mode: mpMode || "custom_race",
      };
      if (meta.pfpId) payload.pfp_id = meta.pfpId;
      if (typeof meta.driverLevel === "number") payload.driver_level = Math.max(0, Math.round(meta.driverLevel));
      if (typeof meta.piRating === "number") payload.pi_rating = Math.round(meta.piRating);
      if (Array.isArray(meta.boosters)) payload.boosters = meta.boosters;
      if (meta.customization) payload.customization = meta.customization;
      if (meta.trackVote) payload.track_vote = meta.trackVote;
      if (typeof meta.includeBots === "boolean") payload.include_bots = meta.includeBots;

      desiredJoin = null;
      lastSentPose = null;
      if (connected) {
        desiredHost = null;
        sendPacket("host_room", payload);
      } else {
        desiredHost = payload;
      }
    }

    function joinRoom(room, callsign, vehicle, livery, tuning, profileMeta) {
      const cleanRoom = String(room || "").trim().toUpperCase();
      if (!cleanRoom) return;
      const meta = profileMeta || {};
      desiredHost = null;
      lastSentPose = null;
      desiredJoin = {
        room: cleanRoom,
        callsign,
        vehicle,
        livery,
        tuning: tuning || "balanced",
      };
      if (meta.pfpId) desiredJoin.pfp_id = meta.pfpId;
      if (typeof meta.driverLevel === "number") desiredJoin.driver_level = Math.max(0, Math.round(meta.driverLevel));
      if (typeof meta.piRating === "number") desiredJoin.pi_rating = Math.round(meta.piRating);
      if (Array.isArray(meta.boosters)) desiredJoin.boosters = meta.boosters;
      if (meta.customization) desiredJoin.customization = meta.customization;
      if (meta.trackVote) desiredJoin.track_vote = meta.trackVote;
      sendPacket("join_room", desiredJoin);
    }

    function leaveRoom() {
      desiredJoin = null;
      desiredHost = null;
      roomCode = "";
      hostId = "";
      includeBots = true;
      roomLocked = false;
      roster = [];
      lastSentPose = null;
      buffers.clear();
      if (connected) sendPacket("leave_room", {});
    }

    function updateLobbyProfile(meta) {
      if (!connected || (!roomCode && !desiredJoin) || !meta) return;
      const patch = {};
      if (meta.callsign) patch.callsign = meta.callsign;
      if (meta.vehicle) patch.vehicle = meta.vehicle;
      if (meta.livery) patch.livery = meta.livery;
      if (meta.tuning) patch.tuning = meta.tuning;
      if (meta.pfpId) patch.pfp_id = meta.pfpId;
      if (typeof meta.driverLevel === "number") patch.driver_level = Math.max(0, Math.round(meta.driverLevel));
      if (typeof meta.piRating === "number") patch.pi_rating = Math.round(meta.piRating);
      if (Array.isArray(meta.boosters)) patch.boosters = meta.boosters;
      if (meta.customization) patch.customization = meta.customization;
      if (desiredJoin) Object.assign(desiredJoin, patch);
      sendPacket("update_profile", patch);
    }

    function setBoosters(boosters) {
      if (!connected || (!roomCode && !desiredJoin)) return;
      const list = Array.isArray(boosters) ? boosters : [];
      if (desiredJoin) desiredJoin.boosters = list;
      sendPacket("set_boosters", { boosters: list });
    }

    function setReady(ready) {
      if (!connected || (!roomCode && !desiredJoin)) return;
      const payload = typeof ready === "boolean" ? { ready } : {};
      sendPacket("set_ready", payload);
    }

    function voteTrack(circuit) {
      if (!connected || (!roomCode && !desiredJoin) || !circuit) return;
      sendPacket("vote_track", { circuit });
    }

    function sendLobbyChat(text) {
      if (!connected || (!roomCode && !desiredJoin)) return false;
      const clean = String(text || "").trim().slice(0, 140);
      if (!clean) return false;
      return sendPacket("lobby_chat", { text: clean });
    }

    function requestRoomList() {
      sendPacket("list_rooms", {});
    }

    function syncEnvironment(todPreset, weather, circuit) {
      sendPacket("set_env", { tod_preset: todPreset, weather, circuit });
    }

    function setIncludeBots(nextIncludeBots) {
      includeBots = Boolean(nextIncludeBots);
      if (!connected || (!roomCode && !desiredJoin)) return false;
      return sendPacket("set_bots", { include_bots: includeBots, includeBots });
    }

    function setRoomMode(mpMode, customLaps, elimIntervalSec, nextIncludeBots) {
      const payload = {
        mp_mode: mpMode || "free_roam",
        custom_laps: Number(customLaps) || 3,
        elim_interval_s: Number(elimIntervalSec) || 30,
      };
      if (typeof nextIncludeBots === "boolean") {
        payload.include_bots = nextIncludeBots;
        payload.includeBots = nextIncludeBots;
      }
      sendPacket("set_mode", payload);
    }

    function startRace(options) {
      const opts = options || {};
      const payload = {
        mp_mode: opts.mpMode || "custom_race",
        custom_laps: Number(opts.customLaps) || 3,
        elim_interval_s: Number(opts.elimIntervalSec) || 30,
      };
      if (typeof opts.includeBots === "boolean") {
        payload.include_bots = opts.includeBots;
        payload.includeBots = opts.includeBots;
      }
      sendPacket("start_race", payload);
    }

    function sendMapLoaded(circuit, loadToken) {
      if (!connected) return;
      sendPacket("map_loaded", {
        circuit: circuit || "",
        mapId: circuit || "",
        load_token: Number(loadToken) || 0,
      });
    }

    function sendVehicleReset(car) {
      if (!connected || !desiredJoin || !car) return;
      lastSentPose = null;
      sendPacket("reset_vehicle", {
        pos: [car.x, car.y, car.z],
        yaw: car.yaw,
      });
    }

    function submitResult(payload) {
      sendPacket("submit_result", payload || {});
    }

    function sendEmote(key) {
      sendPacket("chat_emote", { key });
    }

    function startArcade() {
      sendPacket("arcade_start", {});
    }

    function sendArcadeProgress(delta, roundIndex) {
      if (!connected || !desiredJoin || delta <= 0) return;
      sendPacket("arcade_progress", { delta: Math.round(delta), round_index: roundIndex || 0 });
    }

    function startEliminator() {
      sendPacket("eliminator_start", {});
    }

    function sendEliminatorWin() {
      sendPacket("eliminator_win", {});
    }

    function emitVehicleState(car, input, opts) {
      if (!connected || !desiredJoin || !car) return false;
      const force = Boolean(opts && opts.force);
      const nowMs = opts && typeof opts.nowMs === "number" ? opts.nowMs : Date.now();
      if (!force && lastEmitAtMs > 0 && (nowMs - lastEmitAtMs) < EMIT_INTERVAL_MS - 1.5) {
        return false;
      }

      const curLap = Math.max(1, Math.floor(car.lap || 1));
      const curCp = Math.max(0, Math.floor(car.checkpointIndex ?? car.nextCpIndex ?? 0));
      const nitroOn = Boolean(car.nitroActive);
      const driftingOn = Boolean(car.driftActive || Math.abs(car.driftAngleDeg || 0) > 10);
      const speedSq = (car.vx || 0) * (car.vx || 0) + (car.vy || 0) * (car.vy || 0) + (car.vz || 0) * (car.vz || 0);
      const hasInput = Boolean(
        input && (
          input.throttle ||
          input.brake ||
          input.handbrake ||
          input.nitro ||
          Math.abs(input.steer || 0) > 0.02 ||
          Math.abs(input.steerAxis || 0) > 0.02
        )
      );
      const changed = !lastSentPose ||
        Math.abs((car.x || 0) - lastSentPose.x) > 0.015 ||
        Math.abs((car.y || 0) - lastSentPose.y) > 0.015 ||
        Math.abs((car.z || 0) - lastSentPose.z) > 0.015 ||
        Math.abs((car.yaw || 0) - lastSentPose.yaw) > 0.01 ||
        lastSentPose.lap !== curLap ||
        lastSentPose.cp !== curCp ||
        lastSentPose.nitro !== nitroOn ||
        lastSentPose.drift !== driftingOn;

      if (!force && speedSq < 0.0064 && !hasInput && !changed && lastEmitAtMs > 0 && (nowMs - lastEmitAtMs) < STATIONARY_KEEPALIVE_MS) {
        return false;
      }

      const pkt = buildTelemetryPayload(car, input, {
        nowMs,
        id: myId || "",
        pingMs: rttMs || 12,
      });
      const sent = sendPacket("vehicle_state", pkt);
      if (sent) {
        lastEmitAtMs = nowMs;
        lastSentPose = {
          x: car.x || 0,
          y: car.y || 0,
          z: car.z || 0,
          yaw: car.yaw || 0,
          lap: curLap,
          cp: curCp,
          nitro: nitroOn,
          drift: driftingOn,
        };
      }
      return sent;
    }

    function getInterpolatedRemotes(overrideNowMs) {
      const serverNow = (typeof overrideNowMs === "number" ? overrideNowMs : Date.now()) + clockOffsetMs;
      const list = [];
      for (let i = 0; i < roster.length; i++) {
        const info = roster[i];
        if (info.id === myId) continue;
        const sample = sampleRemote(info.id, serverNow);
        if (!sample) continue;
        const vArr = Array.isArray(sample.v) && sample.v.length === 3 ? sample.v : [0, 0, 0];
        const speedMps = Math.hypot(vArr[0], vArr[2]);
        list.push({
          id: info.id,
          callsign: info.callsign || "RACER",
          pfpId: info.pfp_id || "apex-cyan",
          driverLevel: Math.max(0, Number(info.driver_level ?? 0)),
          piRating: Math.max(100, Number(info.pi_rating ?? 900)),
          carClass: resolveCarClassLetter(info.vehicle, info.pi_rating, info.car_class),
          x: sample.p[0],
          y: sample.p[1],
          z: sample.p[2],
          v: vArr,
          vx: vArr[0],
          vy: vArr[1],
          vz: vArr[2],
          speedMps,
          speedKmh: speedMps * 3.6,
          q: sample.q || eulerToQuat(sample.y, sample.pt, sample.rl),
          yaw: sample.y,
          pitch: sample.pt || 0,
          roll: sample.rl || 0,
          steer: sample.st || 0,
          wheelSpin: sample.ws || 0,
          brakeLights: Boolean(sample.bl),
          drifting: Boolean(sample.dr),
          nitroActive: Boolean(sample.ni),
          ghostMs: Number(sample.gh) || 0,
          spawnIndex: Number(sample.si ?? info.spawn_index ?? info.slot ?? 0),
          livery: info.livery || "#06b6d4",
          vehicle: info.vehicle || "apex-v10",
          rosterCarId: (info.customization && info.customization.carId) || "",
          lap: Number(sample.lap ?? sample.lp ?? info.lap ?? 1),
          cp: Number(sample.cp ?? info.cp ?? 0),
          progress: typeof sample.pr === "number" ? sample.pr : Number(info.progress || 0),
          bestLapSec: Number(sample.bl_sec || info.best_lap || 0),
          finishTimeSec: Number(sample.ft_sec || info.finish_time || 0),
          pingMs: Math.max(1, Number(sample.pm || info.ping_ms || rttMs || 12)),
          eliminated: Boolean(sample.el || info.eliminated),
          arenaScore: Number(sample.as ?? info.arena_score ?? 0),
          hasCrown: Boolean(sample.cr || info.has_crown),
          driftScore: Number(sample.ds ?? info.drift_score ?? 0),
        });
      }
      return list;
    }

    function destroy() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (ws) {
        try { ws.close(); } catch {}
        ws = null;
      }
    }

    connect();
    if (typeof setInterval !== "undefined") {
      pingTimer = setInterval(() => sendPacket("ping", { client_ts: Date.now(), rtt_ms: rttMs }), PING_INTERVAL_MS);
    }

    return {
      hostRoom,
      joinRoom,
      leaveRoom,
      updateLobbyProfile,
      setBoosters,
      setReady,
      voteTrack,
      sendLobbyChat,
      requestRoomList,
      syncEnvironment,
      setIncludeBots,
      setRoomMode,
      startRace,
      sendMapLoaded,
      sendVehicleReset,
      submitResult,
      sendEmote,
      startArcade,
      sendArcadeProgress,
      startEliminator,
      sendEliminatorWin,
      emitVehicleState,
      getInterpolatedRemotes,
      getBufferSize: (id) => (buffers.get(id) || []).length,
      pushSnapshotForTest: pushSnapshot,
      sampleRemoteForTest: sampleRemote,
      getRoomsCache: () => roomsCache,
      getRoomCode: () => roomCode,
      getHostId: () => hostId,
      getIncludeBots: () => includeBots,
      isRoomLocked: () => roomLocked,
      getRoster: () => roster,
      isInRoom: () => Boolean(roomCode || desiredJoin),
      getIsHost: () => Boolean(roster.find((r) => r.id === myId && r.is_host)),
      getPingMs: () => rttMs,
      getMyId: () => myId,
      getMySpawnIndex: () => mySpawnIndex,
      getClockOffsetMs: () => clockOffsetMs,
      isConnected: () => connected,
      destroy,
    };
  }

  const api = {
    MAX_SNAPSHOT_BUFFER,
    RENDER_DELAY_MS,
    MAX_EXTRAPOLATION_S,
    EMIT_INTERVAL_MS,
    PING_INTERVAL_MS,
    createNetClient,
    lerpAngle,
    eulerToQuat,
    slerpQuat,
    hermiteInterpolatePos,
    interpolateRemoteBuffer,
    applyErrorCorrectionBlend,
    buildTelemetryPayload,
    resolveCarClassLetter,
    computeRaceLadder,
    calculatePodiumRewards,
  };

  if (typeof window !== "undefined") {
    window.ApexNet = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
