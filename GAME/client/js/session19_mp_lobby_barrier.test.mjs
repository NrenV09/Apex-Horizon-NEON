import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve("GAME/client");

test("Session 19: Lobby HTML & CSS include HOST badges, bots toggle, waiting message, and skewed countdown", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css", "hud.css"), "utf8");

  assert.ok(html.includes('id="mp-self-host-badge"'));
  assert.ok(html.includes('id="btn-mp-bots-toggle"'));
  assert.ok(html.includes('id="mp-wait-host-msg"'));
  assert.ok(html.includes("Waiting for Host to start..."));
  assert.ok(html.includes('id="btn-mp-ready"'));
  assert.ok(html.includes('id="btn-start"'));
  assert.ok(html.includes('id="mp-loading-banner"'));
  assert.ok(html.includes('id="countdown-banner"'));

  assert.ok(css.includes(".mp-opp-host-badge"));
  assert.ok(css.includes(".mp-bots-toggle-btn"));
  assert.ok(css.includes(".mp-wait-host-msg"));
  assert.match(css, /\.countdown-banner[^\{]*\{[^}]*skewX\(-10deg\)/s);
  assert.ok(!css.includes("backdrop-filter:"), "hud.css must stay free of backdrop-filter");
});

test("Session 19: net.js handles LOAD_MAP, MAP_LOADED, START_COUNTDOWN, bots_toggled, and host_migrated", () => {
  const code = fs.readFileSync(path.join(ROOT, "js", "net.js"), "utf8");
  const sentPackets = [];
  let messageHandler = null;
  let openHandler = null;

  class FakeWS {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() {
      this.readyState = 1;
    }
    addEventListener(evt, fn) {
      if (evt === "open") openHandler = fn;
      if (evt === "message") messageHandler = fn;
    }
    send(raw) {
      sentPackets.push(JSON.parse(raw));
    }
    close() {}
  }

  const sandbox = {
    window: {},
    WebSocket: FakeWS,
    location: { protocol: "http:", host: "127.0.0.1:3000" },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    Date,
    Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  let loadMapEvt = null;
  let countdownEvt = null;
  let botsEvt = null;
  let migratedHost = "";
  const client = sandbox.window.ApexNet.createNetClient({
    onMapLoading: (ev) => { loadMapEvt = ev; },
    onRaceCountdown: (localStartTs, circuitKey, opts) => { countdownEvt = { localStartTs, circuitKey, opts }; },
    onBotsToggled: (v) => { botsEvt = v; },
    onHostMigrated: (h) => { migratedHost = h; },
  });

  openHandler();
  messageHandler({ data: JSON.stringify({ v: 1, t: "welcome", seq: 1, d: { player_id: "p_host", server_ts: Date.now() } }) });
  messageHandler({
    data: JSON.stringify({
      v: 1,
      t: "room_state",
      seq: 2,
      d: {
        room: "ABCD",
        host_id: "p_host",
        include_bots: true,
        room_locked: false,
        phase: "free_roam",
        players: [{ id: "p_host", callsign: "ALPHA", is_host: true, spawn_index: 0 }],
      },
    }),
  });

  assert.equal(client.getHostId(), "p_host");
  assert.equal(client.getIsHost(), true);
  assert.equal(client.getIncludeBots(), true);
  assert.equal(client.isRoomLocked(), false);

  // Toggle bots OFF
  assert.equal(client.setIncludeBots(false), true);
  const botsPkt = sentPackets.find((p) => p.t === "set_bots");
  assert.ok(botsPkt);
  assert.equal(botsPkt.d.include_bots, false);
  assert.equal(botsPkt.d.includeBots, false);

  messageHandler({
    data: JSON.stringify({
      v: 1,
      t: "race_event",
      seq: 3,
      d: { event: "bots_toggled", include_bots: false, includeBots: false },
    }),
  });
  assert.equal(botsEvt, false);
  assert.equal(client.getIncludeBots(), false);

  // Server broadcasts LOAD_MAP
  messageHandler({
    data: JSON.stringify({
      v: 1,
      t: "race_event",
      seq: 4,
      d: {
        type: "LOAD_MAP",
        event: "map_loading",
        mapId: "coastal",
        circuit: "coastal",
        includeBots: false,
        mp_mode: "custom_race",
        laps: 3,
        load_token: 42,
        total_players: 2,
      },
    }),
  });
  assert.ok(loadMapEvt);
  assert.equal(loadMapEvt.isStart, true);
  assert.equal(loadMapEvt.circuit, "coastal");
  assert.equal(loadMapEvt.includeBots, false);
  assert.equal(loadMapEvt.loadToken, 42);

  // Client reports MAP_LOADED
  client.sendMapLoaded("coastal", 42);
  const loadedPkt = sentPackets.find((p) => p.t === "map_loaded");
  assert.ok(loadedPkt);
  assert.equal(loadedPkt.d.mapId, "coastal");
  assert.equal(loadedPkt.d.load_token, 42);

  // Server broadcasts START_COUNTDOWN
  const srvStart = Date.now() + 3100;
  messageHandler({
    data: JSON.stringify({
      v: 1,
      t: "race_event",
      seq: 5,
      d: {
        type: "START_COUNTDOWN",
        event: "race_countdown",
        startAtServerTime: srvStart,
        start_ts: srvStart,
        mapId: "coastal",
        circuit: "coastal",
        mp_mode: "custom_race",
        includeBots: false,
        laps: 3,
      },
    }),
  });
  assert.ok(countdownEvt);
  assert.equal(countdownEvt.circuitKey, "coastal");
  assert.equal(countdownEvt.opts.includeBots, false);
  assert.equal(countdownEvt.opts.startAtServerTime, srvStart);

  // Host migration notification
  messageHandler({
    data: JSON.stringify({
      v: 1,
      t: "race_event",
      seq: 6,
      d: { event: "host_migrated", host_id: "p_guest" },
    }),
  });
  assert.equal(migratedHost, "p_guest");
  assert.equal(client.getHostId(), "p_guest");
});

test("Session 19: main.js enforces host-only start, bots toggle zero-AI ladder, and locked throttle until GO!", () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "js", "main.js"), "utf8");
  assert.ok(mainSrc.includes("Waiting for Host to start..."));
  assert.ok(mainSrc.includes("mp-opp-host-badge"));
  assert.ok(mainSrc.includes("const botsAllowed = !(activeSessionKind === \"mp\" && !activeMpIncludeBots);"));
  assert.ok(mainSrc.includes("if (!activeMpIncludeBots || humanCount >= 8) {"));
  assert.ok(mainSrc.includes("if (mode === \"playing\" && mpLoadState.active) {"));
  assert.ok(mainSrc.includes("} else if (mode === \"playing\" && countdownTargetMs > 0) {"));
  assert.ok(mainSrc.includes("audio.playCountdownBeep(false);"));
  assert.ok(mainSrc.includes("audio.playCountdownBeep(true);"));
  assert.ok(mainSrc.includes("audio.unlockFromGesture()"));
});

test("Session 19: audio.js unlockFromGesture unmutes for countdown tones unless user explicitly muted", () => {
  const code = fs.readFileSync(path.join(ROOT, "js", "audio.js"), "utf8");
  const noop = () => {};
  const fakeNode = () => ({
    type: "",
    frequency: { value: 0, setValueAtTime: noop, exponentialRampToValueAtTime: noop },
    Q: { value: 0 },
    gain: { value: 0, setValueAtTime: noop, exponentialRampToValueAtTime: noop, setTargetAtTime: noop },
    buffer: null,
    loop: false,
    connect: noop,
    start: noop,
    stop: noop,
  });
  class FakeAudioContext {
    constructor() {
      this.sampleRate = 44100;
      this.currentTime = 0;
      this.state = "running";
      this.destination = {};
    }
    createOscillator() { return fakeNode(); }
    createBiquadFilter() { return fakeNode(); }
    createGain() { return fakeNode(); }
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return fakeNode(); }
    resume() { return Promise.resolve(); }
  }
  const sandbox = {
    window: { AudioContext: FakeAudioContext },
    setTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  const eng = sandbox.window.ApexAudio.createAudioEngine();
  assert.equal(eng.isMuted(), true);
  assert.equal(eng.unlockFromGesture(), true);
  assert.equal(eng.isMuted(), false);

  // Explicit mute via toggle() stays muted across subsequent unlockFromGesture() calls
  assert.equal(eng.toggle(), false);
  assert.equal(eng.isMuted(), true);
  assert.equal(eng.unlockFromGesture(), false);
  assert.equal(eng.isMuted(), true);
});
