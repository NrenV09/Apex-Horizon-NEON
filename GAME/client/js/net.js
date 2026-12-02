// Apex Horizon — Session 5 RFC 6455 WebSocket Client (Circuits, Tuning, Race Countdown & Telemetry Records)
(function () {
  "use strict";

  function lerpAngle(a, b, t) {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  function createNetClient(callbacks) {
    const buffers = new Map();
    let ws = null;
    let seq = 0;
    let myId = null;
    let rttMs = 0;
    let clockOffsetMs = 0;
    let roster = [];
    let roomCode = "HORIZON-1";
    let desiredJoin = null;
    let connected = false;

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
        if (arr.length > 20) arr.shift();
      }
      for (const id of buffers.keys()) {
        if (!seen.has(id)) buffers.delete(id);
      }
    }

    function sampleRemote(id, serverNow) {
      const arr = buffers.get(id);
      if (!arr || !arr.length) return null;
      const renderTs = serverNow - 100;
      if (renderTs <= arr[0].ts) return arr[0].state;
      const last = arr[arr.length - 1];
      if (renderTs >= last.ts) {
        const ex = Math.min(0.22, (renderTs - last.ts) / 1000);
        return {
          ...last.state,
          p: [
            last.state.p[0] + last.state.v[0] * ex,
            last.state.p[1],
            last.state.p[2] + last.state.v[2] * ex,
          ],
        };
      }
      for (let i = arr.length - 2; i >= 0; i--) {
        if (renderTs >= arr[i].ts && renderTs <= arr[i + 1].ts) {
          const t = (renderTs - arr[i].ts) / Math.max(1, arr[i + 1].ts - arr[i].ts);
          const a = arr[i].state;
          const b = arr[i + 1].state;
          return {
            ...b,
            p: [
              a.p[0] + (b.p[0] - a.p[0]) * t,
              a.p[1] + (b.p[1] - a.p[1]) * t,
              a.p[2] + (b.p[2] - a.p[2]) * t,
            ],
            y: lerpAngle(a.y, b.y, t),
          };
        }
      }
      return last.state;
    }

    function connect() {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/ws`);

      ws.addEventListener("open", () => {
        connected = true;
        if (callbacks.onStatus) callbacks.onStatus("LAN Connected");
        sendPacket("ping", { client_ts: Date.now() });
        if (desiredJoin) {
          sendPacket("join_room", desiredJoin);
        }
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
          if (callbacks.onPing) callbacks.onPing(rttMs);
        } else if (t === "room_state") {
          roomCode = d.room || "HORIZON-1";
          roster = d.players || [];
          if (callbacks.onRoomState) {
            callbacks.onRoomState({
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
            });
          }
        } else if (t === "world_snapshot") {
          pushSnapshot(d);
          if (callbacks.onWorldMeta) {
            callbacks.onWorldMeta({
              mpMode: d.mp_mode || "free_roam",
              customLaps: Number(d.custom_laps) || 3,
              nextElimTs: Number(d.next_elim_ts) || 0,
              elimRound: Number(d.elim_round) || 0,
              clockOffsetMs,
            });
          }
        } else if (t === "race_event") {
          if (d.event === "position_correction" && Array.isArray(d.pos)) {
            if (callbacks.onCorrection) callbacks.onCorrection(d.pos);
          } else if (d.event === "race_countdown" && d.start_ts) {
            const localStartTs = d.start_ts - clockOffsetMs;
            const localNextElimTs = d.next_elim_ts ? d.next_elim_ts - clockOffsetMs : 0;
            if (callbacks.onRaceCountdown) {
              callbacks.onRaceCountdown(localStartTs, d.circuit, {
                mpMode: d.mp_mode || "custom_race",
                laps: Number(d.laps) || 3,
                elimIntervalMs: Number(d.elim_interval_ms) || 30000,
                nextElimTs: localNextElimTs,
              });
            }
          } else if (d.event === "mp_mode_start") {
            if (callbacks.onMpModeStart) {
              callbacks.onMpModeStart({
                mpMode: d.mp_mode || "free_roam",
                circuit: d.circuit,
              });
            }
          } else if (d.event === "elimination_knockout" || d.event === "elimination_winner") {
            if (callbacks.onMpEliminationEvent) {
              callbacks.onMpEliminationEvent({
                ...d,
                localNextElimTs: d.next_elim_ts ? d.next_elim_ts - clockOffsetMs : 0,
              });
            }
          } else if (d.event === "chat_emote" && d.text) {
            if (callbacks.onEmote) callbacks.onEmote(d.callsign || "RACER", d.text);
          } else if (d.event === "arcade_start" || d.event === "arcade_progress") {
            if (callbacks.onArcadeEvent) callbacks.onArcadeEvent(d);
          } else if (d.event === "eliminator_start" || d.event === "eliminator_win") {
            if (callbacks.onEliminatorEvent) callbacks.onEliminatorEvent(d);
          }
        }
      });

      ws.addEventListener("close", () => {
        connected = false;
        if (callbacks.onStatus) callbacks.onStatus("Reconnecting...");
        setTimeout(connect, 1800);
      });
    }

    function joinRoom(room, callsign, vehicle, livery, tuning) {
      desiredJoin = { room, callsign, vehicle, livery, tuning: tuning || "balanced" };
      sendPacket("join_room", desiredJoin);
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
      sendPacket("vehicle_state", {
        pos: [car.x, car.y, car.z],
        vel: [car.vx, 0, car.vz],
        yaw: car.yaw,
        pitch: car.pitch,
        roll: car.roll,
        steer: car.steer,
        throttle: input.throttle ? 1 : 0,
        brake: input.brake ? 1 : 0,
        handbrake: !!input.handbrake,
        nitro: !!car.nitroActive,
        rpm: car.rpm,
        gear: car.gear,
        drift_angle: car.driftAngleDeg * 0.01745,
        lap: Math.max(1, Math.floor(car.lap || 1)),
        progress: Number(car.raceProgress || 0),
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
          yaw: sample.y,
          pitch: sample.pt || 0,
          roll: sample.rl || 0,
          livery: info.livery || "#06b6d4",
          vehicle: info.vehicle || "apex-v10",
          lap: sample.lp || info.lap || 1,
          progress: typeof sample.pr === "number" ? sample.pr : Number(info.progress || 0),
          eliminated: Boolean(sample.el || info.eliminated),
        });
      }
      return list;
    }

    connect();
    setInterval(() => sendPacket("ping", { client_ts: Date.now() }), 2500);

    return {
      joinRoom,
      syncEnvironment,
      setRoomMode,
      startRace,
      submitResult,
      sendEmote,
      startArcade,
      sendArcadeProgress,
      startEliminator,
      sendEliminatorWin,
      emitVehicleState,
      getInterpolatedRemotes,
      getMyId: () => myId,
      getClockOffsetMs: () => clockOffsetMs,
      isConnected: () => connected,
    };
  }

  window.ApexNet = { createNetClient };
})();
