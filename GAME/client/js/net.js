// Apex Horizon — RFC 6455 WebSocket Client with Quaternion Slerp, Dead-Reckoning, Spawn Protection & Room Browser
(function () {
  "use strict";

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

  function interpolateRemoteBuffer(arr, renderTs) {
    if (!arr || !arr.length) return null;
    if (renderTs <= arr[0].ts) return arr[0].state;
    const last = arr[arr.length - 1];
    if (renderTs >= last.ts) {
      const ex = Math.min(0.24, Math.max(0, (renderTs - last.ts) / 1000));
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
        const t = (renderTs - arr[i].ts) / Math.max(1, arr[i + 1].ts - arr[i].ts);
        const a = arr[i].state;
        const b = arr[i + 1].state;
        const qa = a.q || eulerToQuat(a.y, a.pt, a.rl);
        const qb = b.q || eulerToQuat(b.y, b.pt, b.rl);
        return {
          ...b,
          p: [
            a.p[0] + (b.p[0] - a.p[0]) * t,
            a.p[1] + (b.p[1] - a.p[1]) * t,
            a.p[2] + (b.p[2] - a.p[2]) * t,
          ],
          q: slerpQuat(qa, qb, t),
          y: lerpAngle(a.y || 0, b.y || 0, t),
          pt: (a.pt || 0) + ((b.pt || 0) - (a.pt || 0)) * t,
          rl: (a.rl || 0) + ((b.rl || 0) - (a.rl || 0)) * t,
          st: (a.st || 0) + ((b.st || 0) - (a.st || 0)) * t,
          ws: (a.ws || 0) + ((b.ws || 0) - (a.ws || 0)) * t,
        };
      }
    }
    return last.state;
  }

  function createNetClient(callbacks) {
    const buffers = new Map();
    const cb = callbacks || {};
    let ws = null;
    let seq = 0;
    let myId = null;
    let mySpawnIndex = 0;
    let rttMs = 0;
    let clockOffsetMs = 0;
    let roster = [];
    let roomCode = "";
    let desiredJoin = null;
    let desiredHost = null;
    let connected = false;
    let roomsCache = [];
    let reconnectTimer = null;
    let reconnectDelayMs = 1800;

    function sendPacket(type, data) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      seq += 1;
      ws.send(JSON.stringify({ v: 1, t: type, seq, d: data || {} }));
    }

    function pushSnapshot(snap) {
      const ts = snap.ts || Date.now();
      const seen = new Set();
      const list = snap.players || [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        seen.add(p.id);
        if (!buffers.has(p.id)) buffers.set(p.id, []);
        const arr = buffers.get(p.id);
        arr.push({ ts, state: p });
        if (arr.length > 24) arr.shift();
      }
      for (const id of Array.from(buffers.keys())) {
        if (!seen.has(id)) {
          buffers.delete(id);
          if (cb.onPeerLeft) cb.onPeerLeft(id);
        }
      }
    }

    function sampleRemote(id, serverNow) {
      const arr = buffers.get(id);
      if (!arr || !arr.length) return null;
      return interpolateRemoteBuffer(arr, serverNow - 85);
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
          const prevIds = new Set(roster.map((r) => r.id));
          roster = d.players || [];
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
              };
            }
          }
          if (cb.onRoomState) {
            cb.onRoomState({
              room: roomCode,
              players: roster,
              todPreset: d.tod_preset,
              weather: d.weather,
              circuit: d.circuit,
              phase: d.phase,
              mpMode: d.mp_mode || "free_roam",
              customLaps: Number(d.custom_laps) || 3,
              elimIntervalMs: Number(d.elim_interval_ms) || 30000,
              nextElimTs: Number(d.next_elim_ts) || 0,
              elimRound: Number(d.elim_round) || 0,
              elimWinnerId: d.elim_winner_id || "",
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
                  bl: false,
                  gh: 3000,
                },
              }]);
            }
            if (cb.onPlayerReset) cb.onPlayerReset(d);
          } else if (d.event === "position_correction" && Array.isArray(d.pos)) {
            if (cb.onCorrection) cb.onCorrection(d.pos);
          } else if (d.event === "race_countdown" && d.start_ts) {
            const nowMs = Date.now();
            const rawStart = d.start_ts - clockOffsetMs;
            const localStartTs = Math.max(nowMs + 500, Math.min(nowMs + 3500, rawStart));
            const localNextElimTs = d.next_elim_ts ? d.next_elim_ts - clockOffsetMs : 0;
            if (cb.onRaceCountdown) {
              cb.onRaceCountdown(localStartTs, d.circuit, {
                mpMode: d.mp_mode || "custom_race",
                laps: Number(d.laps) || 3,
                elimIntervalMs: Number(d.elim_interval_ms) || 30000,
                nextElimTs: localNextElimTs,
              });
            }
          } else if (d.event === "mp_mode_start") {
            if (cb.onMpModeStart) {
              cb.onMpModeStart({
                mpMode: d.mp_mode || "free_roam",
                circuit: d.circuit,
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

    function hostRoom(callsign, vehicle, livery, tuning, circuit, mpMode) {
      const payload = {
        callsign: callsign || "DRIVER",
        vehicle: vehicle || "apex-v10",
        livery: livery || "",
        tuning: tuning || "balanced",
        circuit: circuit || "coastal",
        mp_mode: mpMode || "custom_race",
      };
      desiredJoin = null;
      if (connected) {
        desiredHost = null;
        sendPacket("host_room", payload);
      } else {
        desiredHost = payload;
      }
    }

    function joinRoom(room, callsign, vehicle, livery, tuning) {
      const cleanRoom = String(room || "").trim().toUpperCase();
      if (!cleanRoom) return;
      desiredHost = null;
      desiredJoin = { room: cleanRoom, callsign, vehicle, livery, tuning: tuning || "balanced" };
      sendPacket("join_room", desiredJoin);
    }

    function leaveRoom() {
      desiredJoin = null;
      desiredHost = null;
      roomCode = "";
      roster = [];
      buffers.clear();
      if (connected) sendPacket("leave_room", {});
    }

    function requestRoomList() {
      sendPacket("list_rooms", {});
    }

    function syncEnvironment(todPreset, weather, circuit) {
      sendPacket("set_env", { tod_preset: todPreset, weather, circuit });
    }

    function setRoomMode(mpMode, customLaps, elimIntervalSec) {
      sendPacket("set_mode", {
        mp_mode: mpMode || "free_roam",
        custom_laps: Number(customLaps) || 3,
        elim_interval_s: Number(elimIntervalSec) || 30,
      });
    }

    function startRace(options) {
      const opts = options || {};
      sendPacket("start_race", {
        mp_mode: opts.mpMode || "custom_race",
        custom_laps: Number(opts.customLaps) || 3,
        elim_interval_s: Number(opts.elimIntervalSec) || 30,
      });
    }

    function sendVehicleReset(car) {
      if (!connected || !desiredJoin || !car) return;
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

    function emitVehicleState(car, input) {
      if (!connected || !desiredJoin) return;
      const q = Array.isArray(car.quat) && car.quat.length === 4 ? car.quat : eulerToQuat(car.yaw, car.pitch, car.roll);
      sendPacket("vehicle_state", {
        pos: [car.x, car.y, car.z],
        vel: [car.vx, car.vy || 0, car.vz],
        q,
        yaw: car.yaw,
        pitch: car.pitch,
        roll: car.roll,
        steer: car.steer,
        wheel_spin: car.wheelSpinAngle || 0,
        brake_lights: Boolean(car.brakeLights || (input && (input.brake || input.handbrake))),
        throttle: input && input.throttle ? 1 : 0,
        brake: input && input.brake ? 1 : 0,
        handbrake: Boolean(input && input.handbrake),
        nitro: Boolean(car.nitroActive),
        rpm: car.rpm,
        gear: car.gear,
        drift_angle: (car.driftAngleDeg || 0) * 0.01745,
        lap: Math.max(1, Math.floor(car.lap || 1)),
        progress: Number(car.raceProgress || 0),
        arena_score: Math.round(car.arenaScore || 0),
        has_crown: Boolean(car.inCrownZone),
        drift_score: Math.round(car.driftTrialScore || 0),
      });
    }

    function getInterpolatedRemotes() {
      const serverNow = Date.now() + clockOffsetMs;
      const list = [];
      for (let i = 0; i < roster.length; i++) {
        const info = roster[i];
        if (info.id === myId) continue;
        const sample = sampleRemote(info.id, serverNow);
        if (!sample) continue;
        list.push({
          id: info.id,
          callsign: info.callsign || "RACER",
          x: sample.p[0],
          y: sample.p[1],
          z: sample.p[2],
          q: sample.q || eulerToQuat(sample.y, sample.pt, sample.rl),
          yaw: sample.y,
          pitch: sample.pt || 0,
          roll: sample.rl || 0,
          steer: sample.st || 0,
          wheelSpin: sample.ws || 0,
          brakeLights: Boolean(sample.bl),
          ghostMs: Number(sample.gh) || 0,
          spawnIndex: Number(sample.si ?? info.spawn_index ?? info.slot ?? 0),
          livery: info.livery || "#06b6d4",
          vehicle: info.vehicle || "apex-v10",
          lap: sample.lp || info.lap || 1,
          progress: typeof sample.pr === "number" ? sample.pr : Number(info.progress || 0),
          eliminated: Boolean(sample.el || info.eliminated),
          arenaScore: Number(sample.as ?? info.arena_score ?? 0),
          hasCrown: Boolean(sample.cr || info.has_crown),
          driftScore: Number(sample.ds ?? info.drift_score ?? 0),
        });
      }
      return list;
    }

    connect();
    if (typeof setInterval !== "undefined") {
      setInterval(() => sendPacket("ping", { client_ts: Date.now() }), 2500);
    }

    return {
      hostRoom,
      joinRoom,
      leaveRoom,
      requestRoomList,
      syncEnvironment,
      setRoomMode,
      startRace,
      sendVehicleReset,
      submitResult,
      sendEmote,
      startArcade,
      sendArcadeProgress,
      startEliminator,
      sendEliminatorWin,
      emitVehicleState,
      getInterpolatedRemotes,
      getRoomsCache: () => roomsCache,
      getRoomCode: () => roomCode,
      getRoster: () => roster,
      isInRoom: () => Boolean(roomCode && desiredJoin),
      getIsHost: () => Boolean(roster.find((r) => r.id === myId && r.is_host)),
      getPingMs: () => rttMs,
      getMyId: () => myId,
      getMySpawnIndex: () => mySpawnIndex,
      getClockOffsetMs: () => clockOffsetMs,
      isConnected: () => connected,
    };
  }

  const api = {
    createNetClient,
    lerpAngle,
    eulerToQuat,
    slerpQuat,
    interpolateRemoteBuffer,
  };

  if (typeof window !== "undefined") {
    window.ApexNet = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
