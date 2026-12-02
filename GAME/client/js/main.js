// Apex Horizon — Session 13 Orchestrator (Car Mastery Skill Tree, The Eliminator Showdown & PBR Photorealistic Flora)
import { createEngine } from "/js/engine.js";

(async function () {
  "use strict";

  const [worldRes, carsRes, tuningRes] = await Promise.all([
    fetch("/models/world.json"),
    fetch("/models/cars.json"),
    fetch("/models/tuning.json"),
  ]);
  const worldModel = await worldRes.json();
  const carModels = await carsRes.json();
  const tuningModels = await tuningRes.json();

  let selectedCircuit = worldModel.defaultCircuit || "coastal";
  let selectedVehicle = carModels.defaultVehicle || "porsche-911";
  let selectedTuning = tuningModels.defaultPreset || "balanced";
  let selectedLivery = (carModels.liveryPalette && carModels.liveryPalette[0]) || "#e11d48";
  let todPreset = "dusk";
  let weather = "clear";

  let track = window.ApexTrack.createCircuitTrack(worldModel, selectedCircuit);
  const canvas = document.getElementById("gl-canvas");
  const engine = createEngine(canvas, track, worldModel, carModels);
  const audio = window.ApexAudio.createAudioEngine();

  let player = window.ApexPhysics.createPlayerVehicle(track, carModels, selectedVehicle, tuningModels, selectedTuning);
  let rivals = window.ApexPhysics.createAiRivals(track, carModels);
  let traffic = window.ApexTraffic.createTraffic(track, 6);

  let mode = "title";
  let camMode = 0;
  let telemetryOpen = false;
  let showRacingLine = true;
  let duel = null;
  let duelResultFlash = 0;
  let duelResultText = "";
  let duelResultWon = false;
  let arcade = null;
  let eliminator = null;
  let driftTrial = null;
  let activeSingleMode = "freeroam";
  let selectedMpMode = "free_roam";
  let selectedCustomLaps = 3;
  let selectedElimIntervalSec = 30;
  let activeSessionKind = "sp";
  let activeMpMode = "free_roam";
  let mpElim = null;
  let customFinishSubtitle = "";
  let lastTrackedSkillScore = 0;
  let arcadeNetAccum = 0;
  let arcadeNetDelta = 0;
  let levelToastTimer = 0;
  let radioToastTimer = 0;
  let wheelspinRunning = false;
  let wheelspinHighlightIdx = -1;
  let wheelspinWonIdx = -1;
  let lastUnderglowColor = "#06b6d4";
  let lastGear = 1;
  let activeShopTab = "upgrades";
  let scriptLoaded = false;
  let scriptText = "";
  let countdownTargetMs = 0;
  let lastCountdownStep = 0;
  let latestRoster = [];
  let emoteFlashTimer = 0;
  let lastOdoKm = 0;
  let lastRainKm = 0;
  const photoCam = { yaw: 0.7, pitch: 0.22, dist: 8.2, fov: 50, filterMode: 0, dragging: false, lastX: 0, lastY: 0 };

  const keys = new Set();
  const touch = {
    steerAxis: 0,
    throttle: 0,
    brake: 0,
    drift: false,
    nitro: false,
  };

  const hudLayer = document.getElementById("hud-layer");
  const photoOverlay = document.getElementById("photo-overlay");
  const shutterFlash = document.getElementById("shutter-flash");
  const photoPreviewWrap = document.getElementById("photo-preview-wrap");
  const photoPreviewImg = document.getElementById("photo-preview-img");
  const photoDownloadLink = document.getElementById("photo-download-link");
  const titleOverlay = document.getElementById("title-overlay");
  const pauseModal = document.getElementById("pause-modal");
  const finishModal = document.getElementById("finish-modal");
  const boardModal = document.getElementById("board-modal");
  const accoladesModal = document.getElementById("accolades-modal");
  const shopModal = document.getElementById("shop-modal");
  const mapModal = document.getElementById("map-modal");
  const playlistModal = document.getElementById("playlist-modal");
  const scriptModal = document.getElementById("script-modal");
  const telPanel = document.getElementById("tel-panel");
  const countdownBanner = document.getElementById("countdown-banner");
  const rewindBanner = document.getElementById("rewind-banner");
  const radioToast = document.getElementById("radio-toast");
  const radioToastStation = document.getElementById("radio-toast-station");
  const trapBanner = document.getElementById("trap-banner");
  const trapSpeedEl = document.getElementById("trap-speed");
  const trapStarsEl = document.getElementById("trap-stars");
  const dzBanner = document.getElementById("dz-banner");
  const dzKickerEl = document.getElementById("dz-kicker");
  const dzPointsEl = document.getElementById("dz-points");
  const dzStarsEl = document.getElementById("dz-stars");
  const jumpBanner = document.getElementById("jump-banner");
  const jumpKickerEl = document.getElementById("jump-kicker");
  const jumpDistEl = document.getElementById("jump-dist");
  const jumpStarsEl = document.getElementById("jump-stars");
  const szBanner = document.getElementById("sz-banner");
  const szKickerEl = document.getElementById("sz-kicker");
  const szAvgEl = document.getElementById("sz-avg");
  const szStarsEl = document.getElementById("sz-stars");
  const duelBanner = document.getElementById("duel-banner");
  const duelKickerEl = document.getElementById("duel-kicker");
  const duelTargetEl = document.getElementById("duel-target");
  const duelDistEl = document.getElementById("duel-dist");
  const duelGapEl = document.getElementById("duel-gap");
  const levelToast = document.getElementById("level-toast");
  const levelToastKicker = document.getElementById("level-toast-kicker");
  const levelToastText = document.getElementById("level-toast-text");
  const boardBanner = document.getElementById("board-banner");
  const boardBannerText = document.getElementById("board-banner-text");
  const arcadeBanner = document.getElementById("arcade-banner");
  const arcadeKickerEl = document.getElementById("arcade-kicker");
  const arcadeTimerEl = document.getElementById("arcade-timer");
  const arcadeTitleEl = document.getElementById("arcade-title");
  const arcadeDescEl = document.getElementById("arcade-desc");
  const arcadeBarFillEl = document.getElementById("arcade-bar-fill");
  const arcadePtsEl = document.getElementById("arcade-pts");
  const eliminatorBanner = document.getElementById("eliminator-banner");
  const elimKickerEl = document.getElementById("elim-kicker");
  const elimTimerEl = document.getElementById("elim-timer");
  const elimTitleEl = document.getElementById("elim-title");
  const elimDescEl = document.getElementById("elim-desc");
  const elimBarFillEl = document.getElementById("elim-bar-fill");
  const elimMetaEl = document.getElementById("elim-meta");
  const skillSongBanner = document.getElementById("skillsong-banner");
  const skillSongTextEl = document.getElementById("skillsong-text");

  const driftTrialBanner = document.getElementById("drift-trial-banner");
  const dtTimerEl = document.getElementById("dt-timer");
  const dtPtsEl = document.getElementById("dt-pts");
  const dtStarsEl = document.getElementById("dt-stars");
  const dtBarFill = document.getElementById("dt-bar-fill");

  const hudPos = document.getElementById("hud-pos");
  const hudPosTotal = document.getElementById("hud-pos-total");
  const hudLap = document.getElementById("hud-lap");
  const hudSector = document.getElementById("hud-sector");
  const hudTimer = document.getElementById("hud-timer");
  const hudCircuit = document.getElementById("hud-circuit");
  const hudRoom = document.getElementById("hud-room");
  const hudPlayers = document.getElementById("hud-players");
  const hudEnvTag = document.getElementById("hud-env-tag");
  const hudPing = document.getElementById("hud-ping");
  const hudProfile = document.getElementById("hud-profile");
  const titleProfile = document.getElementById("title-profile");
  const hudSkill = document.getElementById("hud-skill");
  const hudSkillLabel = document.getElementById("hud-skill-label");
  const hudSkillPts = document.getElementById("hud-skill-pts");
  const hudSkillStars = document.getElementById("hud-skill-stars");
  const hudEmote = document.getElementById("hud-emote");
  const hudDraft = document.getElementById("hud-draft");
  const hudLaunch = document.getElementById("hud-launch");
  const btnTrans = document.getElementById("btn-trans");
  const hudShiftHint = document.getElementById("hud-shift-hint");
  const tachGearBox = document.getElementById("tach-gear-box");
  const hudSkillBank = document.getElementById("hud-skill-bank");
  const hudCarName = document.getElementById("hud-car-name");
  const hudSpeed = document.getElementById("hud-speed");
  const hudGear = document.getElementById("hud-gear");
  const tachArc = document.getElementById("tach-arc");
  const hudNitro = document.getElementById("hud-nitro");
  const minimapPlayer = document.getElementById("minimap-player");
  const minimapGhost = document.getElementById("minimap-ghost");
  const minimapDuel = document.getElementById("minimap-duel");
  const minimapRivals = document.getElementById("minimap-rivals");
  const minimapTraffic = document.getElementById("minimap-traffic");
  const minimapTrap = document.getElementById("minimap-trap");
  const minimapBoards = document.getElementById("minimap-boards");
  const minimapDriftArc = document.getElementById("minimap-drift-arc");
  const minimapSpeedArc = document.getElementById("minimap-speed-arc");
  const telGdot = document.getElementById("tel-gdot");
  const telGval = document.getElementById("tel-gval");
  const telTires = [
    document.getElementById("tel-fl"),
    document.getElementById("tel-fr"),
    document.getElementById("tel-rl"),
    document.getElementById("tel-rr"),
  ];
  const telDf = document.getElementById("tel-df");
  const telAlt = document.getElementById("tel-alt");
  const telBoards = document.getElementById("tel-boards");
  const selectTod = document.getElementById("select-tod");
  const btnWeather = document.getElementById("btn-weather");
  const selectQual = document.getElementById("select-qual");
  const btnQual = document.getElementById("btn-qual");
  const qualPresetGroup = document.getElementById("qual-preset-group");
  const qualSummaryTag = document.getElementById("qual-summary-tag");
  const qualSpecLine = document.getElementById("qual-spec-line");
  const todSegmented = document.getElementById("tod-segmented");
  const weatherSegmented = document.getElementById("weather-segmented");
  const touchModeSegmented = document.getElementById("touch-mode-segmented");
  const transModeSegmented = document.getElementById("trans-mode-segmented");
  const btnLine = document.getElementById("btn-line");
  const btnDuel = document.getElementById("btn-duel");
  const btnRadio = document.getElementById("btn-radio");
  const btnShop = document.getElementById("btn-shop");
  const btnMap = document.getElementById("btn-map");
  const btnPlaylist = document.getElementById("btn-playlist");
  const btnCam = document.getElementById("btn-cam");
  const btnTouch = document.getElementById("btn-touch");
  const btnMenu = document.getElementById("btn-menu");
  const btnCloseMenu = document.getElementById("btn-close-menu");
  const horizonMenuDrawer = document.getElementById("horizon-menu-drawer");
  const horizonMenuBackdrop = document.getElementById("horizon-menu-backdrop");
  const singleplayerModal = document.getElementById("singleplayer-modal");
  const btnCloseSingle = document.getElementById("btn-close-single");
  const spCircuitStrip = document.getElementById("sp-circuit-strip");
  const btnModes = document.getElementById("btn-modes");
  const multiplayerModal = document.getElementById("multiplayer-modal");
  const mpCircuitStrip = document.getElementById("mp-circuit-strip");
  const mpModeGrid = document.getElementById("mp-mode-grid");
  const mpLapsPanel = document.getElementById("mp-laps-panel");
  const mpElimPanel = document.getElementById("mp-elim-panel");
  const mpLapsNum = document.getElementById("mp-laps-num");
  const mpLapsReadout = document.getElementById("mp-laps-readout");
  const btnLapsDec = document.getElementById("btn-laps-dec");
  const btnLapsInc = document.getElementById("btn-laps-inc");
  const mpLapsPresets = document.getElementById("mp-laps-presets");
  const mpElimPresets = document.getElementById("mp-elim-presets");
  const mpElimReadout = document.getElementById("mp-elim-readout");
  const btnJoinLobby = document.getElementById("btn-join-lobby");
  const btnStart = document.getElementById("btn-start");
  const mpElimBanner = document.getElementById("mp-elim-banner");
  const mpElimAliveEl = document.getElementById("mp-elim-alive");
  const mpElimStatusEl = document.getElementById("mp-elim-status");
  const mpElimCountdownEl = document.getElementById("mp-elim-countdown");
  const mpElimBarEl = document.getElementById("mp-elim-bar");
  const mpElimLastEl = document.getElementById("mp-elim-last");
  const settingsModal = document.getElementById("settings-modal");
  const exitModal = document.getElementById("exit-modal");
  const btnSettingsTouch = document.getElementById("btn-settings-touch");

  // Session 8 — Persistent Horizon Driver Profile, XP/CR & 8 Unlockable Accolades
  const PROFILE_KEY = "apex_horizon_profile_v8";
  const ACCOLADE_DEFS = [
    {
      id: "speed-demon",
      name: "SPEED DEMON",
      desc: "Hit 260 km/h through any Speed Trap",
      target: 260,
      unit: "km/h",
      cr: 1500,
      xp: 600,
      value: (p) => Math.round(p.bestTrap),
    },
    {
      id: "apex-avg",
      name: "APEX AVERAGE",
      desc: "Average 185 km/h through a Horizon Speed Zone",
      target: 185,
      unit: "km/h",
      cr: 2000,
      xp: 800,
      value: (p) => Math.round(p.bestSpeedZone),
    },
    {
      id: "drift-king",
      name: "DRIFT KING",
      desc: "Score 2,200+ pts inside a Drift Zone",
      target: 2200,
      unit: "pts",
      cr: 1800,
      xp: 700,
      value: (p) => Math.round(p.bestDriftZone),
    },
    {
      id: "skywalker",
      name: "FESTIVAL SKYWALKER",
      desc: "Launch 75+ m off a Danger Sign ramp",
      target: 75,
      unit: "m",
      cr: 2000,
      xp: 800,
      value: (p) => Math.round(p.bestJump),
    },
    {
      id: "board-hunter",
      name: "BOARD HUNTER",
      desc: "Smash 3 XP Bonus Boards across circuits",
      target: 3,
      unit: "boards",
      cr: 1500,
      xp: 600,
      value: (p) => Math.round(p.boardsSmashed),
    },
    {
      id: "duel-champ",
      name: "HEAD-TO-HEAD ACE",
      desc: "Defeat a rival in an Open-World Head-to-Head Duel",
      target: 1,
      unit: "wins",
      cr: 2500,
      xp: 1000,
      value: (p) => Math.round(p.duelsWon),
    },
    {
      id: "rain-runner",
      name: "STORM CHASER",
      desc: "Drive 2.0 km on rain-slicked asphalt",
      target: 2.0,
      unit: "km",
      cr: 1500,
      xp: 650,
      value: (p) => Math.round(p.rainKm * 10) / 10,
    },
    {
      id: "grand-tourer",
      name: "HORIZON GRAND TOURER",
      desc: "Log 5.0 km on the open-world odometer",
      target: 5.0,
      unit: "km",
      cr: 2000,
      xp: 800,
      value: (p) => Math.round(p.totalKm * 10) / 10,
    },
  ];

  function loadProfile() {
    const defaults = {
      level: 1,
      xp: 0,
      credits: 3000,
      duelsWon: 0,
      totalKm: 0,
      rainKm: 0,
      bestTrap: 0,
      bestSpeedZone: 0,
      bestDriftZone: 0,
      bestJump: 0,
      boardsSmashed: 0,
      racesFinished: 0,
      unlockedAccolades: {},
      upgrades: { engine: 0, tires: 0, brakes: 0, nitro: 0 },
      underglowUnlocked: false,
      underglowColor: "",
      wheelspins: 1,
      freeVouchers: 0,
      rareLiveries: [],
      prStuntsCompleted: 0,
      peakSpeedKmh: 0,
      bestSkillBank: 0,
      fastTravels: 0,
      playlistClaimed: {},
      playlistTier1: false,
      playlistTier2: false,
      ownedVehicles: ["porsche-911", "apex-v10", "valkyrie-gt", "touge-rx", "solaris-ev"],
      barnFindsFound: {},
      transmission: "auto",
      forzathonPts: 0,
      arcadesWon: 0,
      skillPoints: 2,
      masteryPerks: {},
      eliminatorWins: 0,
      skillBankedForSp: 0,
      touchMode: "auto",
      touchSteerStyle: "arrows",
      touchAutoGas: false,
      graphicsQuality: engine.isSoftwareGl ? "low" : "medium",
      proTune: { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 },
      paintStudio: { finish: "metallic", stripeStyle: "none", stripeColor: "#f8fafc", rimFinish: "silver", plateText: "HORIZON" },
    };
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const parsedOwned = Array.isArray(parsed && parsed.ownedVehicles) ? parsed.ownedVehicles : [];
      const mergedOwned = Array.from(new Set([...defaults.ownedVehicles, ...parsedOwned]));
      const rawQual = parsed && parsed.graphicsQuality;
      const validQual = rawQual === "low" || rawQual === "medium" || rawQual === "high" ? rawQual : defaults.graphicsQuality;
      return {
        ...defaults,
        ...parsed,
        unlockedAccolades: { ...(parsed && parsed.unlockedAccolades ? parsed.unlockedAccolades : {}) },
        upgrades: {
          ...defaults.upgrades,
          ...(parsed && parsed.upgrades ? parsed.upgrades : {}),
        },
        rareLiveries: Array.isArray(parsed && parsed.rareLiveries) ? parsed.rareLiveries : [],
        playlistClaimed: { ...(parsed && parsed.playlistClaimed ? parsed.playlistClaimed : {}) },
        ownedVehicles: mergedOwned,
        barnFindsFound: { ...(parsed && parsed.barnFindsFound ? parsed.barnFindsFound : {}) },
        masteryPerks: { ...(parsed && parsed.masteryPerks ? parsed.masteryPerks : {}) },
        transmission: parsed && parsed.transmission === "manual" ? "manual" : "auto",
        graphicsQuality: validQual,
        proTune: {
          ...defaults.proTune,
          ...(parsed && parsed.proTune ? parsed.proTune : {}),
        },
        paintStudio: {
          ...defaults.paintStudio,
          ...(parsed && parsed.paintStudio ? parsed.paintStudio : {}),
        },
      };
    } catch {
      return defaults;
    }
  }

  const profile = loadProfile();
  if (profile.graphicsQuality) engine.setQuality(profile.graphicsQuality);
  if (profile.underglowColor) lastUnderglowColor = profile.underglowColor;
  window.ApexPhysics.setUpgrades(player, profile.upgrades);
  window.ApexPhysics.setProTune(player, profile.proTune);
  window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
  window.ApexPhysics.setTransmissionMode(player, profile.transmission);
  if (track.barnFind && profile.barnFindsFound[track.barnFind.id]) {
    track.barnFind.discovered = true;
  }

  const UPGRADE_COSTS = [1500, 3500, 7000];
  const UPGRADE_DEFS = [
    {
      key: "engine",
      name: "TWIN-TURBO ENGINE",
      desc: "Forged internals & titanium boost manifolds (+4.5% power & top speed / Lv)",
      stat: (lv) => `+${(lv * 4.5).toFixed(1)}% POWER`,
    },
    {
      key: "tires",
      name: "RACE SLICKS & AERO",
      desc: "Semi-slick horizon compound & active rear wing (+6% corner grip / Lv)",
      stat: (lv) => `+${lv * 6}% GRIP`,
    },
    {
      key: "brakes",
      name: "CARBON-CERAMIC BRAKES",
      desc: "6-piston rotors & stiffer sway bars (+8% braking & +3% turn-in / Lv)",
      stat: (lv) => `+${lv * 8}% BRAKE`,
    },
    {
      key: "nitro",
      name: "DUAL-STAGE NITROUS",
      desc: "High-flow N2O injectors & rapid turbine refill (+14% thrust & +18% refill / Lv)",
      stat: (lv) => `+${lv * 14}% N2O`,
    },
  ];

  const UNDERGLOW_COST = 1200;
  const UNDERGLOW_PRESETS = [
    { label: "Off", hex: "" },
    { label: "Cyan", hex: "#06b6d4" },
    { label: "Gold", hex: "#f59e0b" },
    { label: "Crimson", hex: "#ef4444" },
    { label: "Neon Pink", hex: "#ec4899" },
    { label: "Emerald", hex: "#10b981" },
  ];

  const WHEELSPIN_REWARDS = [
    { id: "cr-2500", tier: "COMMON", cls: "", label: "+2,500 CR", type: "cr", amount: 2500 },
    { id: "cr-5000", tier: "RARE", cls: "", label: "+5,000 CR", type: "cr", amount: 5000 },
    { id: "voucher", tier: "EPIC", cls: "epic", label: "FREE UPGRADE VOUCHER", type: "voucher", amount: 1 },
    { id: "paint-violet", tier: "EPIC", cls: "epic", label: "CHAMELEON VIOLET", type: "paint", hex: "#9333ea" },
    { id: "cr-12000", tier: "EPIC", cls: "epic", label: "+12,000 CR", type: "cr", amount: 12000 },
    { id: "paint-gold", tier: "LEGENDARY", cls: "legendary", label: "SOLAR GOLD PAINT", type: "paint", hex: "#eab308" },
    { id: "paint-emerald", tier: "EPIC", cls: "epic", label: "LIQUID EMERALD", type: "paint", hex: "#14b8a6" },
    { id: "cr-25000", tier: "LEGENDARY", cls: "legendary", label: "+25,000 CR JACKPOT", type: "cr", amount: 25000 },
  ];

  function xpForLevel(lvl) {
    return 1000 + Math.max(0, lvl - 1) * 450;
  }

  function saveProfile() {
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }

  function formatCredits(cr) {
    return `${Math.round(cr).toLocaleString()} CR`;
  }

  function getPlayerPi() {
    return window.ApexPhysics.computePerformanceIndex(player);
  }

  function refreshProfileBadges() {
    const pi = getPlayerPi();
    const compactLabel = `LVL ${profile.level} · ${formatCredits(profile.credits)}`;
    const fullLabel = `LVL ${profile.level} · ${pi.label} · ${formatCredits(profile.credits)}`;
    if (hudProfile) hudProfile.textContent = compactLabel;
    if (titleProfile) titleProfile.textContent = fullLabel;
    const activeDef = carModels.vehicles && carModels.vehicles[selectedVehicle];
    const tagEl = document.getElementById("garage-class-tag");
    if (tagEl && activeDef) {
      const cat = (activeDef.classTag || "HYPER").split("·").pop().trim();
      tagEl.textContent = `${pi.label} · ${cat}`;
    }
    if (btnShop) {
      btnShop.textContent = profile.wheelspins > 0 ? `Shop (${profile.wheelspins})` : "Shop";
    }
  }

  function showProfileToast(kicker, text) {
    if (!levelToast) return;
    levelToastKicker.textContent = kicker;
    levelToastText.textContent = text;
    levelToast.classList.remove("hidden");
    levelToastTimer = 3.8;
  }

  function awardProgress(xpDelta, crDelta, toastOverride) {
    let leveledUp = false;
    let spinsEarned = 0;
    const perks = profile.masteryPerks || {};
    const effXp = xpDelta > 0 && perks.horizonLegend ? Math.round(xpDelta * 1.3) : Math.round(xpDelta);
    const effCr = crDelta > 0 && perks.creditMagnet ? Math.round(crDelta * 1.25) : Math.round(crDelta);
    profile.xp = Math.max(0, profile.xp + effXp);
    profile.credits = Math.max(0, profile.credits + effCr);
    while (profile.xp >= xpForLevel(profile.level)) {
      profile.xp -= xpForLevel(profile.level);
      profile.level += 1;
      profile.credits += 2500;
      profile.wheelspins = (profile.wheelspins || 0) + 1;
      profile.skillPoints = (profile.skillPoints || 0) + 1;
      spinsEarned += 1;
      leveledUp = true;
    }
    saveProfile();
    refreshProfileBadges();
    if (leveledUp) {
      audio.playLevelUpFanfare();
      showProfileToast("HORIZON LEVEL UP", `DRIVER LEVEL ${profile.level} · +2,500 CR · +${spinsEarned} WHEELSPIN · +${spinsEarned} SP`);
    } else if (toastOverride) {
      showProfileToast(toastOverride[0], toastOverride[1]);
    }
    if (!accoladesModal.classList.contains("hidden")) renderAccoladesModal();
    if (shopModal && !shopModal.classList.contains("hidden")) renderShopModal();
  }

  function checkAccolades() {
    for (let i = 0; i < ACCOLADE_DEFS.length; i++) {
      const def = ACCOLADE_DEFS[i];
      if (profile.unlockedAccolades[def.id]) continue;
      if (def.value(profile) >= def.target) {
        profile.unlockedAccolades[def.id] = true;
        audio.playLevelUpFanfare();
        awardProgress(def.xp, def.cr, [
          "ACCOLADE UNLOCKED",
          `${def.name} · +${def.cr.toLocaleString()} CR · +${def.xp} XP`,
        ]);
      }
    }
  }

  function renderAccoladesModal() {
    const need = xpForLevel(profile.level);
    const unlockedCount = Object.keys(profile.unlockedAccolades).length;
    document.getElementById("acc-level").textContent = `LVL ${profile.level}`;
    document.getElementById("acc-credits").textContent = formatCredits(profile.credits);
    document.getElementById("acc-xp-text").textContent = `${profile.xp.toLocaleString()} / ${need.toLocaleString()} XP`;
    document.getElementById("acc-unlocked-count").textContent = `${unlockedCount} / ${ACCOLADE_DEFS.length} ACCOLADES`;
    document.getElementById("acc-xp-bar").style.width = `${Math.min(100, Math.round((profile.xp / need) * 100))}%`;
    document.getElementById("acc-km").textContent = `${profile.totalKm.toFixed(1)} km`;
    document.getElementById("acc-duels").textContent = String(profile.duelsWon);
    const accElim = document.getElementById("acc-elim");
    if (accElim) accElim.textContent = String(profile.eliminatorWins || 0);
    const accSp = document.getElementById("acc-sp");
    if (accSp) accSp.textContent = `${Math.round(profile.skillPoints || 0)} SP`;
    const accBarns = document.getElementById("acc-barns");
    if (accBarns) accBarns.textContent = `${Object.keys(profile.barnFindsFound || {}).length} / 5`;
    const accFp = document.getElementById("acc-fp");
    if (accFp) accFp.textContent = `${Math.round(profile.forzathonPts || 0)} FP`;
    document.getElementById("acc-best-trap").textContent = profile.bestTrap > 0 ? `${Math.round(profile.bestTrap)} km/h` : "--";

    const grid = document.getElementById("accolade-grid");
    grid.innerHTML = "";
    for (let i = 0; i < ACCOLADE_DEFS.length; i++) {
      const def = ACCOLADE_DEFS[i];
      const unlocked = Boolean(profile.unlockedAccolades[def.id]);
      const cur = Math.min(def.target, def.value(profile));
      const pct = Math.min(100, Math.round((cur / def.target) * 100));
      const card = document.createElement("div");
      card.className = "accolade-item" + (unlocked ? " unlocked" : "");
      card.innerHTML = `
        <div class="accolade-top">
          <span class="accolade-name">${def.name}</span>
          <span class="accolade-status">${unlocked ? "UNLOCKED ★" : `${cur} / ${def.target} ${def.unit}`}</span>
        </div>
        <div class="accolade-desc">${def.desc}</div>
        <div class="accolade-prog-track"><div class="accolade-prog-fill" style="width:${unlocked ? 100 : pct}%"></div></div>
        <div class="accolade-foot">
          <span>${unlocked ? "COMPLETED" : `${pct}% PROGRESS`}</span>
          <span class="accolade-reward">+${def.cr.toLocaleString()} CR · +${def.xp} XP</span>
        </div>
      `;
      grid.appendChild(card);
    }
  }

  function toggleAccoladesModal(forceOpen) {
    const isHidden = accoladesModal.classList.contains("hidden");
    const open = typeof forceOpen === "boolean" ? forceOpen : isHidden;
    if (open) {
      boardModal.classList.add("hidden");
      if (shopModal) shopModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      renderAccoladesModal();
      accoladesModal.classList.remove("hidden");
    } else {
      accoladesModal.classList.add("hidden");
    }
  }

  function installUpgrade(key) {
    const curLv = Math.max(0, Math.min(3, Number(profile.upgrades[key]) || 0));
    if (curLv >= 3) return;
    const cost = UPGRADE_COSTS[curLv];
    const useVoucher = (profile.freeVouchers || 0) > 0;
    if (!useVoucher && profile.credits < cost) return;
    if (useVoucher) {
      profile.freeVouchers -= 1;
    } else {
      profile.credits -= cost;
    }
    profile.upgrades[key] = curLv + 1;
    window.ApexPhysics.setUpgrades(player, profile.upgrades);
    saveProfile();
    audio.playUpgradeInstall();
    refreshProfileBadges();
    renderShopModal();
    const pi = getPlayerPi();
    net.submitResult({
      driver_level: profile.level,
      credits: profile.credits,
      pi_rating: pi.pi,
    });
    showProfileToast("UPGRADE INSTALLED", `${key.toUpperCase()} LV ${curLv + 1} · NOW ${pi.label}`);
  }

  function selectUnderglow(hex) {
    if (!profile.underglowUnlocked) {
      if (profile.credits < UNDERGLOW_COST) return;
      profile.credits -= UNDERGLOW_COST;
      profile.underglowUnlocked = true;
      profile.underglowColor = hex || "#06b6d4";
      lastUnderglowColor = profile.underglowColor;
      saveProfile();
      audio.playUpgradeInstall();
      refreshProfileBadges();
      renderShopModal();
      net.submitResult({ driver_level: profile.level, credits: profile.credits, pi_rating: getPlayerPi().pi });
      showProfileToast("NEON KIT UNLOCKED", "FESTIVAL UNDERGLOW INSTALLED (N TO TOGGLE)");
      return;
    }
    profile.underglowColor = hex;
    if (hex) lastUnderglowColor = hex;
    saveProfile();
    renderShopModal();
  }

  function toggleUnderglowQuick() {
    if (!profile.underglowUnlocked) {
      showProfileToast("NEON UNDERGLOW LOCKED", "UNLOCK IN UPGRADE SHOP (U) FOR 1,200 CR");
      return;
    }
    profile.underglowColor = profile.underglowColor ? "" : (lastUnderglowColor || "#06b6d4");
    saveProfile();
    showProfileToast("NEON UNDERGLOW", profile.underglowColor ? "UNDERGLOW ON" : "UNDERGLOW OFF");
    if (shopModal && !shopModal.classList.contains("hidden")) renderShopModal();
  }

  function renderWheelspinReel() {
    const reel = document.getElementById("wheelspin-reel");
    if (!reel) return;
    reel.innerHTML = "";
    for (let i = 0; i < WHEELSPIN_REWARDS.length; i++) {
      const r = WHEELSPIN_REWARDS[i];
      const slot = document.createElement("div");
      let cls = "wheelspin-slot";
      if (i === wheelspinWonIdx) cls += " won";
      else if (i === wheelspinHighlightIdx) cls += " active";
      slot.className = cls;
      slot.innerHTML = `
        <span class="slot-tier ${r.cls}">${r.tier}</span>
        <span class="slot-label">${r.label}</span>
      `;
      reel.appendChild(slot);
    }
  }

  function renderShopModal() {
    if (!shopModal) return;
    const pi = getPlayerPi();
    const piEl = document.getElementById("shop-pi");
    if (piEl) {
      piEl.textContent = pi.label;
      piEl.className = `pi-badge pi-${pi.classLetter.toLowerCase()}`;
    }
    const crEl = document.getElementById("shop-credits");
    if (crEl) crEl.textContent = formatCredits(profile.credits);
    const spEl = document.getElementById("shop-sp");
    if (spEl) spEl.textContent = `${Math.round(profile.skillPoints || 0)} SP`;
    const vEl = document.getElementById("shop-vouchers");
    if (vEl) {
      if ((profile.freeVouchers || 0) > 0) {
        vEl.textContent = `${profile.freeVouchers} FREE VOUCHER${profile.freeVouchers > 1 ? "S" : ""}`;
        vEl.classList.remove("hidden");
      } else {
        vEl.classList.add("hidden");
      }
    }

    const uGrid = document.getElementById("upgrade-grid");
    if (uGrid) {
      uGrid.innerHTML = "";
      for (let i = 0; i < UPGRADE_DEFS.length; i++) {
        const def = UPGRADE_DEFS[i];
        const lv = Math.max(0, Math.min(3, Number(profile.upgrades[def.key]) || 0));
        const maxed = lv >= 3;
        const cost = maxed ? 0 : UPGRADE_COSTS[lv];
        const hasVoucher = (profile.freeVouchers || 0) > 0;
        const canAfford = !maxed && (hasVoucher || profile.credits >= cost);
        const card = document.createElement("div");
        card.className = "upgrade-item" + (maxed ? " maxed" : "");
        const pips = [0, 1, 2].map((p) => `<span class="upgrade-pip${p < lv ? " filled" : ""}"></span>`).join("");
        const btnLabel = maxed ? "MAXED ★" : hasVoucher ? "USE VOUCHER" : `INSTALL · ${cost.toLocaleString()} CR`;
        card.innerHTML = `
          <div class="upgrade-top">
            <span class="upgrade-name">${def.name}</span>
            <span class="upgrade-lvl">LV ${lv} / 3</span>
          </div>
          <div class="upgrade-desc">${def.desc}</div>
          <div class="upgrade-pips">${pips}</div>
          <div class="upgrade-foot">
            <span class="upgrade-stat">${def.stat(lv)}</span>
            <button type="button" class="upgrade-buy-btn${!maxed && hasVoucher ? " voucher" : ""}" data-upg="${def.key}" ${canAfford ? "" : "disabled"}>${btnLabel}</button>
          </div>
        `;
        const btn = card.querySelector("button");
        if (btn && canAfford) {
          btn.addEventListener("click", () => installUpgrade(def.key));
        }
        uGrid.appendChild(card);
      }
    }

    const ugStatus = document.getElementById("underglow-status");
    if (ugStatus) {
      ugStatus.textContent = profile.underglowUnlocked
        ? (profile.underglowColor ? "ACTIVE · INSTALLED" : "UNLOCKED · OFF")
        : `LOCKED · ${UNDERGLOW_COST.toLocaleString()} CR`;
    }
    const ugRow = document.getElementById("underglow-row");
    if (ugRow) {
      ugRow.innerHTML = "";
      if (!profile.underglowUnlocked) {
        const unlockBtn = document.createElement("button");
        unlockBtn.type = "button";
        unlockBtn.className = "upgrade-buy-btn";
        unlockBtn.disabled = profile.credits < UNDERGLOW_COST;
        unlockBtn.textContent = `UNLOCK NEON UNDERGLOW KIT · ${UNDERGLOW_COST.toLocaleString()} CR`;
        unlockBtn.addEventListener("click", () => selectUnderglow("#06b6d4"));
        ugRow.appendChild(unlockBtn);
      } else {
        for (let i = 0; i < UNDERGLOW_PRESETS.length; i++) {
          const p = UNDERGLOW_PRESETS[i];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ug-btn" + (profile.underglowColor === p.hex ? " active" : "");
          btn.innerHTML = p.hex
            ? `<span class="ug-dot" style="background:${p.hex};box-shadow:0 0 8px ${p.hex}"></span>${p.label}`
            : p.label;
          btn.addEventListener("click", () => selectUnderglow(p.hex));
          ugRow.appendChild(btn);
        }
      }
    }

    const spinsBadge = document.getElementById("shop-spins-count");
    if (spinsBadge) {
      const s = profile.wheelspins || 0;
      spinsBadge.textContent = `${s} SPIN${s === 1 ? "" : "S"} READY`;
    }
    const spinBtn = document.getElementById("btn-spin-wheel");
    if (spinBtn) {
      spinBtn.disabled = wheelspinRunning || (profile.wheelspins || 0) <= 0;
      spinBtn.textContent = wheelspinRunning ? "Spinning..." : "Spin Wheel (B)";
    }
    renderWheelspinReel();
    renderAutoshowGrid();
    renderProTuningPanel();
    renderPaintStudioPanel();
    renderMasteryPanel();
  }

  // Session 11, 12 & 13 — Horizon Autoshow, Pro Tuning, Paint Studio & Car Mastery Tabs
  function isVehicleOwned(key) {
    const def = carModels.vehicles && carModels.vehicles[key];
    if (!def) return false;
    if (!def.priceCr || def.priceCr <= 0) return true;
    return Array.isArray(profile.ownedVehicles) && profile.ownedVehicles.includes(key);
  }

  function setShopTab(tab) {
    const valid = ["upgrades", "autoshow", "tuning", "paint", "mastery"];
    activeShopTab = valid.includes(tab) ? tab : "upgrades";
    const map = [
      ["upgrades", "tab-shop-upgrades", "shop-panel-upgrades"],
      ["autoshow", "tab-shop-autoshow", "shop-panel-autoshow"],
      ["tuning", "tab-shop-tuning", "shop-panel-tuning"],
      ["paint", "tab-shop-paint", "shop-panel-paint"],
      ["mastery", "tab-shop-mastery", "shop-panel-mastery"],
    ];
    for (const [key, btnId, panelId] of map) {
      const on = activeShopTab === key;
      const btn = document.getElementById(btnId);
      const panel = document.getElementById(panelId);
      if (btn) {
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-selected", String(on));
      }
      if (panel) panel.classList.toggle("hidden", !on);
    }
    if (activeShopTab === "autoshow") renderAutoshowGrid();
    if (activeShopTab === "tuning") renderProTuningPanel();
    if (activeShopTab === "paint") renderPaintStudioPanel();
    if (activeShopTab === "mastery") renderMasteryPanel();
  }

  function unlockMasteryPerk(perkId) {
    const catalog = window.ApexPhysics.CAR_MASTERY_PERKS || [];
    const perk = catalog.find((p) => p.id === perkId);
    if (!perk) return;
    if (!profile.masteryPerks) profile.masteryPerks = {};
    if (profile.masteryPerks[perkId]) return;
    const sp = Math.round(profile.skillPoints || 0);
    if (sp < perk.cost) return;
    profile.skillPoints = sp - perk.cost;
    profile.masteryPerks[perkId] = true;
    if (perkId === "horizonLegend") {
      profile.wheelspins = (profile.wheelspins || 0) + 1;
    }
    window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
    saveProfile();
    audio.playPerkUnlock();
    refreshProfileBadges();
    renderShopModal();
    showProfileToast("CAR MASTERY UNLOCKED", `${perk.title} (${perk.tag}) ACTIVE!`);
  }

  function renderMasteryPanel() {
    const grid = document.getElementById("mastery-grid");
    if (!grid) return;
    const catalog = window.ApexPhysics.CAR_MASTERY_PERKS || [];
    const perks = profile.masteryPerks || {};
    const sp = Math.round(profile.skillPoints || 0);
    const unlockedCount = catalog.filter((p) => Boolean(perks[p.id])).length;
    const tagEl = document.getElementById("mastery-unlocked-tag");
    if (tagEl) tagEl.textContent = `${unlockedCount} / ${catalog.length} PERKS ACTIVE · ${sp} SP`;
    grid.innerHTML = "";
    for (let i = 0; i < catalog.length; i++) {
      const p = catalog[i];
      const owned = Boolean(perks[p.id]);
      const canBuy = !owned && sp >= p.cost;
      const card = document.createElement("div");
      card.className = "mastery-card" + (owned ? " unlocked" : "");
      card.innerHTML = `
        <div class="mastery-card-top">
          <span class="mastery-tag">${owned ? "ACTIVE ★" : p.tag}</span>
          <span class="mastery-cost">${owned ? "UNLOCKED" : `${p.cost} SP`}</span>
        </div>
        <div class="mastery-title">${p.title}</div>
        <div class="mastery-desc">${p.desc}</div>
        <div class="mastery-foot">
          <button type="button" class="upgrade-buy-btn${owned ? " voucher" : ""}" data-perk="${p.id}" ${owned || !canBuy ? "disabled" : ""}>${owned ? "PERK EQUIPPED" : `UNLOCK · ${p.cost} SP`}</button>
        </div>
      `;
      const btn = card.querySelector("button");
      if (btn && canBuy) {
        btn.addEventListener("click", () => unlockMasteryPerk(p.id));
      }
      grid.appendChild(card);
    }
  }

  const PAINT_FINISHES = [
    { key: "metallic", label: "Metallic Gloss" },
    { key: "matte", label: "Matte Stealth" },
    { key: "chrome", label: "Mirror Chrome" },
    { key: "carbon", label: "Carbon Weave" },
    { key: "chameleon", label: "Chameleon Shift" },
  ];
  const STRIPE_STYLES = [
    { key: "none", label: "No Stripes" },
    { key: "twin", label: "Twin GT Stripes" },
    { key: "center", label: "Wide Center" },
    { key: "side", label: "Side Apex" },
  ];
  const STRIPE_COLORS = [
    { hex: "#f8fafc", label: "White" },
    { hex: "#f59e0b", label: "Gold" },
    { hex: "#06b6d4", label: "Cyan" },
    { hex: "#e11d48", label: "Crimson" },
    { hex: "#0f172a", label: "Stealth" },
  ];
  const RIM_FINISHES = [
    { key: "silver", label: "Alloy Silver", dot: "#e2e8f0" },
    { key: "black", label: "Satin Black", dot: "#1e293b" },
    { key: "gold", label: "Motorsport Gold", dot: "#f5b932" },
    { key: "bronze", label: "Racing Bronze", dot: "#b87333" },
    { key: "cyan", label: "Electric Cyan", dot: "#06d6f0" },
  ];

  function applyProTuneFromProfile() {
    window.ApexPhysics.setProTune(player, profile.proTune);
    saveProfile();
    refreshProfileBadges();
    renderProTuningPanel();
  }

  function renderProTuningPanel() {
    const pt = profile.proTune || { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 };
    const m = window.ApexPhysics.estimateCarMetrics(player);
    const elTop = document.getElementById("pt-top-speed");
    const elZero = document.getElementById("pt-zero-100");
    const elAero = document.getElementById("pt-aero-kg");
    const elLat = document.getElementById("pt-lat-g");
    if (elTop) elTop.textContent = `${m.topSpeedKmh} km/h`;
    if (elZero) elZero.textContent = `${m.zeroTo100Sec.toFixed(2)} s`;
    if (elAero) elAero.textContent = `${m.aeroKgAt250} kg`;
    if (elLat) elLat.textContent = `${m.latGripG.toFixed(2)} G`;

    const slFd = document.getElementById("sl-final-drive");
    const slAero = document.getElementById("sl-aero");
    const slGrip = document.getElementById("sl-grip");
    const slH = document.getElementById("sl-height");
    const slBrk = document.getElementById("sl-brake");
    if (slFd) slFd.value = String(pt.finalDrive.toFixed(2));
    if (slAero) slAero.value = String(Math.round(pt.aeroDownforce * 100));
    if (slGrip) slGrip.value = String(Math.round(pt.tireGripBias * 100));
    if (slH) slH.value = String(Math.round(pt.rideHeight * 100));
    if (slBrk) slBrk.value = String(Math.round(pt.brakeBias * 100));

    const vFd = document.getElementById("val-final-drive");
    const vAero = document.getElementById("val-aero");
    const vGrip = document.getElementById("val-grip");
    const vH = document.getElementById("val-height");
    const vBrk = document.getElementById("val-brake");
    if (vFd) vFd.textContent = `${pt.finalDrive.toFixed(2)}×`;
    if (vAero) vAero.textContent = `${Math.round(pt.aeroDownforce * 100)}%`;
    if (vGrip) vGrip.textContent = `${pt.tireGripBias >= 0 ? "+" : ""}${Math.round(pt.tireGripBias * 100)}%`;
    if (vH) vH.textContent = `${pt.rideHeight >= 0 ? "+" : ""}${Math.round(pt.rideHeight * 100)} cm`;
    if (vBrk) vBrk.textContent = `${Math.round(pt.brakeBias * 100)}%`;
  }

  function renderPaintStudioPanel() {
    const ps = profile.paintStudio || { finish: "metallic", stripeStyle: "none", stripeColor: "#f8fafc", rimFinish: "silver", plateText: "HORIZON" };
    const fRow = document.getElementById("paint-finish-row");
    const fTag = document.getElementById("paint-finish-tag");
    const activeFin = PAINT_FINISHES.find((f) => f.key === ps.finish) || PAINT_FINISHES[0];
    if (fTag) fTag.textContent = activeFin.label.toUpperCase();
    if (fRow) {
      fRow.innerHTML = "";
      for (const f of PAINT_FINISHES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ug-btn" + (ps.finish === f.key ? " active" : "");
        b.textContent = f.label;
        b.addEventListener("click", () => {
          profile.paintStudio.finish = f.key;
          saveProfile();
          audio.playUpgradeInstall();
          renderPaintStudioPanel();
        });
        fRow.appendChild(b);
      }
    }

    const sRow = document.getElementById("paint-stripe-row");
    const sTag = document.getElementById("paint-stripe-tag");
    const activeSt = STRIPE_STYLES.find((s) => s.key === ps.stripeStyle) || STRIPE_STYLES[0];
    if (sTag) sTag.textContent = activeSt.label.toUpperCase();
    if (sRow) {
      sRow.innerHTML = "";
      for (const s of STRIPE_STYLES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ug-btn" + (ps.stripeStyle === s.key ? " active" : "");
        b.textContent = s.label;
        b.addEventListener("click", () => {
          profile.paintStudio.stripeStyle = s.key;
          saveProfile();
          renderPaintStudioPanel();
        });
        sRow.appendChild(b);
      }
    }

    const scRow = document.getElementById("paint-stripe-colors");
    if (scRow) {
      scRow.innerHTML = "";
      for (const c of STRIPE_COLORS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ug-btn" + (ps.stripeColor === c.hex ? " active" : "");
        b.innerHTML = `<span class="ug-dot" style="background:${c.hex}"></span>${c.label}`;
        b.addEventListener("click", () => {
          profile.paintStudio.stripeColor = c.hex;
          if (profile.paintStudio.stripeStyle === "none") profile.paintStudio.stripeStyle = "twin";
          saveProfile();
          renderPaintStudioPanel();
        });
        scRow.appendChild(b);
      }
    }

    const rRow = document.getElementById("paint-rim-row");
    const rTag = document.getElementById("paint-rim-tag");
    const activeRim = RIM_FINISHES.find((r) => r.key === ps.rimFinish) || RIM_FINISHES[0];
    if (rTag) rTag.textContent = activeRim.label.toUpperCase();
    if (rRow) {
      rRow.innerHTML = "";
      for (const r of RIM_FINISHES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ug-btn" + (ps.rimFinish === r.key ? " active" : "");
        b.innerHTML = `<span class="ug-dot" style="background:${r.dot}"></span>${r.label}`;
        b.addEventListener("click", () => {
          profile.paintStudio.rimFinish = r.key;
          saveProfile();
          audio.playUpgradeInstall();
          renderPaintStudioPanel();
        });
        rRow.appendChild(b);
      }
    }

    const inp = document.getElementById("input-plate");
    const prev = document.getElementById("plate-preview-text");
    const plateVal = String(ps.plateText || "HORIZON").toUpperCase().slice(0, 8);
    if (inp && document.activeElement !== inp) inp.value = plateVal;
    if (prev) prev.textContent = plateVal || "HORIZON";
  }

  function startHorizonArcade(broadcast) {
    if (mode !== "playing") {
      startSession(true, false);
    }
    togglePlaylistModal(false);
    toggleMapModal(false);
    toggleShopModal(false);
    eliminator = null;
    arcade = window.ApexPhysics.createArcadeSession(track);
    arcadeNetAccum = 0;
    arcadeNetDelta = 0;
    audio.playDuelStart();
    showProfileToast("HORIZON ARCADE LIVE", "ROUND 1/3 · SPEED BLITZ STARTED!");
    updateHud(net.getInterpolatedRemotes(), null);
    if (broadcast && net.isConnected()) net.startArcade();
  }

  function startEliminator(broadcast) {
    if (mode !== "playing") {
      startSession(true, false);
    }
    togglePlaylistModal(false);
    toggleMapModal(false);
    toggleShopModal(false);
    arcade = null;
    duel = null;
    if (btnDuel) btnDuel.classList.remove("active");
    eliminator = window.ApexPhysics.createEliminatorSession(track, player, rivals);
    audio.playEliminatorStart();
    showProfileToast("THE ELIMINATOR LIVE", "ROUND 1/3 · HOLD 155+ KM/H TO SURVIVE!");
    updateHud(net.getInterpolatedRemotes(), null);
    if (broadcast && net.isConnected()) net.startEliminator();
  }

  function triggerSkillSong() {
    if (mode !== "playing") {
      startSession(true, false);
    }
    togglePlaylistModal(false);
    const dur = profile.masteryPerks && profile.masteryPerks.doubleFever ? 90.0 : 60.0;
    player.skillSongTimer = dur;
    audio.setSkillSong(true);
    audio.playSkillSongStart();
    showProfileToast(
      "SKILL SONG FEVER",
      `ALL SKILL CHAINS ×2 (${dur === 90 ? "3.0× BASE · " : ""}UP TO ×10.0) FOR ${Math.round(dur)} SECONDS!`
    );
  }

  function equipOrBuyVehicle(key) {
    const def = carModels.vehicles && carModels.vehicles[key];
    if (!def) return;
    const owned = isVehicleOwned(key);
    if (!owned) {
      const price = def.priceCr || 0;
      if (profile.credits < price) {
        showProfileToast("NEED MORE CREDITS", `${def.name.toUpperCase()} COSTS ${price.toLocaleString()} CR`);
        return;
      }
      profile.credits -= price;
      if (!profile.ownedVehicles.includes(key)) profile.ownedVehicles.push(key);
      saveProfile();
      audio.playJackpotFanfare();
      showProfileToast("AUTOSHOW PURCHASE", `UNLOCKED & EQUIPPED ${def.name.toUpperCase()}!`);
    } else {
      audio.playUpgradeInstall();
      showProfileToast("GARAGE SWAP", `NOW DRIVING ${def.name.toUpperCase()}`);
    }
    selectedVehicle = key;
    window.ApexPhysics.setVehicleSpec(player, carModels, key, tuningModels, selectedTuning);
    window.ApexPhysics.setUpgrades(player, profile.upgrades);
    window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
    if (hudCarName) hudCarName.textContent = def.name.toUpperCase();
    renderGarageControls();
    refreshProfileBadges();
    renderShopModal();
    net.submitResult({ driver_level: profile.level, credits: profile.credits, pi_rating: getPlayerPi().pi });
  }

  function renderAutoshowGrid() {
    const grid = document.getElementById("autoshow-grid");
    if (!grid) return;
    grid.innerHTML = "";
    for (const [key, def] of Object.entries(carModels.vehicles || {})) {
      const owned = isVehicleOwned(key);
      const equipped = key === selectedVehicle;
      const price = def.priceCr || 0;
      const piInfo = window.ApexPhysics.computePerformanceIndex({ vehicleKey: key, upgrades: profile.upgrades });
      const metrics = window.ApexPhysics.estimateCarMetrics({ vehicleKey: key, spec: def, upgrades: profile.upgrades, proTune: profile.proTune });
      const speedPct = Math.min(100, Math.round((metrics.topSpeedKmh / 380) * 100));
      const accelPct = Math.max(18, Math.min(100, Math.round(((5.2 - metrics.zeroTo100Sec) / 3.2) * 100)));
      const gripPct = Math.min(100, Math.round(((def.gripPeak || 24) / 33) * 100));
      const canBuy = profile.credits >= price;

      const card = document.createElement("div");
      card.className = "auto-card" + (equipped ? " equipped" : "") + (!owned ? " unowned" : "");
      card.innerHTML = `
        <div class="auto-card-head">
          <div>
            <div class="auto-car-name">${def.name}</div>
            <div class="auto-car-tag">${def.tagline || def.classTag || "Horizon Class"}</div>
          </div>
          <span class="pi-badge pi-${piInfo.classLetter.toLowerCase()}">${piInfo.label}</span>
        </div>
        <div class="auto-stats">
          <div class="auto-stat-row"><span>SPEED</span><div class="auto-stat-track"><div class="auto-stat-fill" style="width:${speedPct}%"></div></div><span>${metrics.topSpeedKmh}</span></div>
          <div class="auto-stat-row"><span>0-100</span><div class="auto-stat-track"><div class="auto-stat-fill" style="width:${accelPct}%"></div></div><span>${metrics.zeroTo100Sec.toFixed(1)}s</span></div>
          <div class="auto-stat-row"><span>GRIP</span><div class="auto-stat-track"><div class="auto-stat-fill" style="width:${gripPct}%"></div></div><span>${Math.round(gripPct)}%</span></div>
        </div>
        <div class="auto-card-foot">
          <span class="auto-status-pill ${owned ? "" : "price"}">${equipped ? "ACTIVE ON GRID" : owned ? "OWNED IN GARAGE" : `${price.toLocaleString()} CR`}</span>
          <button class="upgrade-buy-btn" type="button" ${equipped || (!owned && !canBuy) ? "disabled" : ""}>${equipped ? "EQUIPPED" : owned ? "DRIVE NOW" : `BUY · ${price.toLocaleString()} CR`}</button>
        </div>
      `;
      const btn = card.querySelector("button");
      if (btn) btn.addEventListener("click", () => equipOrBuyVehicle(key));
      grid.appendChild(card);
    }
  }

  function triggerWheelspin() {
    if (wheelspinRunning || (profile.wheelspins || 0) <= 0) return;
    if (shopModal && shopModal.classList.contains("hidden")) {
      toggleShopModal(true);
    }
    profile.wheelspins -= 1;
    saveProfile();
    refreshProfileBadges();
    wheelspinRunning = true;
    wheelspinWonIdx = -1;
    const resEl = document.getElementById("wheelspin-result");
    if (resEl) resEl.textContent = "SPINNING HORIZON FESTIVAL WHEEL...";
    renderShopModal();

    const targetIdx = Math.floor(Math.random() * WHEELSPIN_REWARDS.length);
    const totalSteps = 18 + targetIdx;
    let step = 0;

    function tick() {
      wheelspinHighlightIdx = step % WHEELSPIN_REWARDS.length;
      audio.playWheelspinTick();
      renderWheelspinReel();
      if (step < totalSteps) {
        step += 1;
        const progress = step / totalSteps;
        const delayMs = 55 + Math.round(progress * progress * 220);
        setTimeout(tick, delayMs);
      } else {
        wheelspinRunning = false;
        wheelspinHighlightIdx = -1;
        wheelspinWonIdx = targetIdx;
        const prize = WHEELSPIN_REWARDS[targetIdx];
        audio.playJackpotFanfare();
        let msg = "";
        if (prize.type === "cr") {
          profile.credits += prize.amount;
          msg = `WON ${prize.label}!`;
        } else if (prize.type === "voucher") {
          profile.freeVouchers = (profile.freeVouchers || 0) + 1;
          msg = "WON FREE UPGRADE VOUCHER! INSTALL ANY PART FOR 0 CR!";
        } else if (prize.type === "paint") {
          if (!profile.rareLiveries.includes(prize.hex)) {
            profile.rareLiveries.push(prize.hex);
            selectedLivery = prize.hex;
            renderGarageControls();
            msg = `UNLOCKED RARE PAINT: ${prize.label}! EQUIPPED TO GARAGE!`;
          } else {
            profile.credits += 6000;
            msg = `DUPLICATE ${prize.label} · +6,000 CR BONUS!`;
          }
        }
        saveProfile();
        refreshProfileBadges();
        if (resEl) resEl.textContent = msg;
        renderShopModal();
        showProfileToast("WHEELSPIN REWARD", msg);
        net.submitResult({ driver_level: profile.level, credits: profile.credits, pi_rating: getPlayerPi().pi });
      }
    }
    tick();
  }

  function toggleShopModal(forceOpen, tabOverride) {
    if (!shopModal) return;
    const isHidden = shopModal.classList.contains("hidden");
    const open = typeof forceOpen === "boolean" ? forceOpen : isHidden;
    if (open) {
      boardModal.classList.add("hidden");
      accoladesModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      if (tabOverride) setShopTab(tabOverride);
      renderShopModal();
      shopModal.classList.remove("hidden");
    } else {
      shopModal.classList.add("hidden");
    }
  }

  function refreshTransmissionUi() {
    const isManual = player.transmission === "manual";
    if (btnTrans) {
      btnTrans.textContent = isManual ? "MANUAL" : "AUTO";
      btnTrans.classList.toggle("manual", isManual);
    }
    if (hudShiftHint) {
      hudShiftHint.classList.toggle("hidden", !isManual);
    }
    if (transModeSegmented) {
      transModeSegmented.querySelectorAll("[data-trans-mode]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.transMode === (isManual ? "manual" : "auto"));
      });
    }
  }

  function setTransmissionPref(next) {
    const clean = next === "manual" ? "manual" : "auto";
    if (player.transmission === clean) {
      refreshTransmissionUi();
      return;
    }
    window.ApexPhysics.setTransmissionMode(player, clean);
    profile.transmission = clean;
    saveProfile();
    refreshTransmissionUi();
    audio.playShiftClick(true);
    showProfileToast(
      "TRANSMISSION",
      clean === "manual" ? "MANUAL MODE · E UPSHIFT · Z DOWNSHIFT" : "AUTOMATIC TRANSMISSION ENGAGED"
    );
  }

  function toggleTransmission() {
    setTransmissionPref(player.transmission === "manual" ? "auto" : "manual");
  }

  function triggerHorn() {
    if (mode !== "playing") return;
    player.hornFlash = 0.45;
    audio.playHorn();
    const csEl = document.getElementById("input-callsign");
    showEmoteToast((csEl && csEl.value) || "APEX-01", "BEEP BEEP!");
  }

  function cycleHorizonRadio() {
    const station = audio.cycleRadio();
    const stName = typeof station === "string" ? station : (station && station.name) || "RADIO OFF";
    const isOff = !station || (typeof station === "object" && station.id === "off") || stName === "RADIO OFF";
    if (btnRadio) {
      btnRadio.classList.toggle("active", !isOff);
      btnRadio.textContent = isOff ? "Radio" : stName.split(" ")[0];
    }
    if (radioToast && radioToastStation) {
      radioToastStation.textContent = stName;
      radioToast.classList.remove("hidden");
      radioToastTimer = 3.2;
    }
  }

  // Session 10 — 4-Angle Forza Camera Suite
  const CAM_MODES = [
    { btn: "Cam", name: "CHASE FAR" },
    { btn: "Cls", name: "CHASE CLOSE" },
    { btn: "Hood", name: "HOOD CAM" },
    { btn: "Bmpr", name: "BUMPER CAM" },
  ];

  function cycleCamera() {
    camMode = (camMode + 1) % CAM_MODES.length;
    const info = CAM_MODES[camMode];
    if (btnCam) btnCam.textContent = info.btn;
    if (camMode >= 2) engine.snapCamera(player, camMode);
    showProfileToast("CAMERA VIEW", info.name);
  }

  // Session 10 — Interactive Horizon World Map & Instant Fast-Travel
  function mapWorldToSvg(x, z) {
    const m = track.worldToMinimap(x, z, 280);
    return { mx: m.mx + 70, my: m.my + 10 };
  }

  function getFastTravelDestinations() {
    const dests = [
      { id: "hub", label: "FESTIVAL START HUB", sub: "Main Grid & Start/Finish Arch", u: 0.0, color: "#f59e0b" },
    ];
    if (typeof track.speedTrapU === "number") {
      dests.push({
        id: "trap",
        label: "SPEED TRAP APPROACH",
        sub: "High-speed radar launch straight",
        u: (track.speedTrapU - 0.045 + 1) % 1,
        pinU: track.speedTrapU,
        color: "#f43f5e",
      });
    }
    if (track.speedZone) {
      dests.push({
        id: "sz",
        label: (track.speedZone.name || "SPEED ZONE").toUpperCase(),
        sub: `Avg Speed Target ${track.speedZone.targets ? track.speedZone.targets[2] : 220} km/h`,
        u: (track.speedZone.startU - 0.03 + 1) % 1,
        pinU: track.speedZone.startU,
        color: "#10b981",
      });
    }
    if (track.driftZone) {
      dests.push({
        id: "dz",
        label: (track.driftZone.name || "DRIFT ZONE").toUpperCase(),
        sub: `3-Star Target ${track.driftZone.targets ? track.driftZone.targets[2].toLocaleString() : "4,000"} pts`,
        u: (track.driftZone.startU - 0.03 + 1) % 1,
        pinU: track.driftZone.startU,
        color: "#fbbf24",
      });
    }
    if (track.dangerSign) {
      dests.push({
        id: "ramp",
        label: (track.dangerSign.name || "DANGER SIGN").toUpperCase(),
        sub: `3-Star Jump Target ${track.dangerSign.targets ? track.dangerSign.targets[2] : 120} m`,
        u: (track.dangerSign.startU - 0.045 + 1) % 1,
        pinU: track.dangerSign.startU,
        color: "#f97316",
      });
    }
    if (track.barnFind) {
      const bf = track.barnFind;
      const done = Boolean(bf.discovered || (profile.barnFindsFound && profile.barnFindsFound[bf.id]));
      dests.push({
        id: "barn",
        label: `BARN FIND · ${bf.name.toUpperCase()}`,
        sub: done ? `DISCOVERED ★ · ${bf.relic}` : `Hidden Classic · +${bf.rewardCr.toLocaleString()} CR & Free Wheelspin`,
        u: (bf.u - 0.025 + 1) % 1,
        pinU: bf.u,
        color: done ? "#34d399" : "#eab308",
      });
    }
    return dests;
  }

  function fastTravelTo(u, label) {
    window.ApexPhysics.teleportToTrackU(player, track, u);
    lastGear = 1;
    engine.clearSkids();
    engine.snapCamera(player, camMode);
    engine.spawnBurst(player.x, player.y + 0.6, player.z, [0.22, 0.94, 0.68], 20);
    audio.playFastTravel();
    profile.fastTravels = (profile.fastTravels || 0) + 1;
    saveProfile();
    toggleMapModal(false);
    showProfileToast("FAST TRAVEL COMPLETE", `${track.name.toUpperCase()} · ${label}`);
  }

  function renderWorldMap() {
    if (!mapModal) return;
    const sub = document.getElementById("map-sub");
    if (sub) sub.textContent = `${track.name} · Click any pin or destination to Fast-Travel instantly`;

    const tabs = document.getElementById("map-circuit-tabs");
    if (tabs) {
      tabs.innerHTML = "";
      for (const [key, def] of Object.entries(worldModel.circuits || {})) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "map-tab-btn" + (key === selectedCircuit ? " active" : "");
        btn.textContent = CIRCUIT_SHORT[key] || def.name;
        btn.addEventListener("click", () => {
          switchCircuit(key, true);
          renderWorldMap();
        });
        tabs.appendChild(btn);
      }
    }

    const parts = [];
    for (let i = 0; i < track.samples.length; i += 2) {
      const s = track.samples[i];
      const { mx, my } = mapWorldToSvg(s.x, s.z);
      parts.push(`${i === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
    }
    const d = parts.join(" ") + " Z";
    const bgEl = document.getElementById("wm-track-bg");
    const trEl = document.getElementById("wm-track");
    if (bgEl) bgEl.setAttribute("d", d);
    if (trEl) trEl.setAttribute("d", d);

    const n = track.samples.length;
    const dzEl = document.getElementById("wm-drift-arc");
    if (dzEl && track.driftZone) {
      const dzP = [];
      for (let i = Math.floor(track.driftZone.startU * n); i <= Math.floor(track.driftZone.endU * n); i += 2) {
        const s = track.samples[i % n];
        const { mx, my } = mapWorldToSvg(s.x, s.z);
        dzP.push(`${dzP.length === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
      }
      dzEl.setAttribute("d", dzP.join(" "));
    }
    const szEl = document.getElementById("wm-speed-arc");
    if (szEl && track.speedZone) {
      const szP = [];
      for (let i = Math.floor(track.speedZone.startU * n); i <= Math.floor(track.speedZone.endU * n); i += 2) {
        const s = track.samples[i % n];
        const { mx, my } = mapWorldToSvg(s.x, s.z);
        szP.push(`${szP.length === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
      }
      szEl.setAttribute("d", szP.join(" "));
    }

    const boardsG = document.getElementById("wm-boards");
    if (boardsG && track.bonusBoards) {
      let bh = "";
      for (let i = 0; i < track.bonusBoards.length; i++) {
        const b = track.bonusBoards[i];
        if (b.smashed) continue;
        const p = mapWorldToSvg(b.x, b.z);
        bh += `<circle cx="${p.mx.toFixed(1)}" cy="${p.my.toFixed(1)}" r="4" fill="#ec4899" stroke="#fff" stroke-width="1" />`;
      }
      boardsG.innerHTML = bh;
    }

    const rivalsG = document.getElementById("wm-rivals");
    if (rivalsG) {
      let rh = "";
      for (let i = 0; i < rivals.length; i++) {
        const p = mapWorldToSvg(rivals[i].x, rivals[i].z);
        rh += `<circle cx="${p.mx.toFixed(1)}" cy="${p.my.toFixed(1)}" r="4.5" fill="${rivals[i].livery}" stroke="#090b10" stroke-width="1.2" />`;
      }
      rivalsG.innerHTML = rh;
    }

    const pPos = mapWorldToSvg(player.x, player.z);
    const wmPlayer = document.getElementById("wm-player");
    if (wmPlayer) {
      wmPlayer.setAttribute("cx", pPos.mx.toFixed(1));
      wmPlayer.setAttribute("cy", pPos.my.toFixed(1));
    }

    const dests = getFastTravelDestinations();
    const pinsG = document.getElementById("wm-pins");
    const destList = document.getElementById("map-dest-list");
    if (pinsG) pinsG.innerHTML = "";
    if (destList) destList.innerHTML = "";
    const NS = "http://www.w3.org/2000/svg";

    for (let i = 0; i < dests.length; i++) {
      const dest = dests[i];
      const s = track.sampleAtProgress(typeof dest.pinU === "number" ? dest.pinU : dest.u);
      const pt = mapWorldToSvg(s.x, s.z);

      if (pinsG) {
        const g = document.createElementNS(NS, "g");
        g.setAttribute("class", "wm-pin");
        g.setAttribute("transform", `translate(${pt.mx.toFixed(1)},${pt.my.toFixed(1)})`);
        const c = document.createElementNS(NS, "circle");
        c.setAttribute("r", "7");
        c.setAttribute("fill", dest.color);
        c.setAttribute("stroke", "#ffffff");
        c.setAttribute("stroke-width", "2");
        const t = document.createElementNS(NS, "text");
        t.setAttribute("class", "wm-pin-label");
        t.setAttribute("x", "10");
        t.setAttribute("y", "3");
        t.textContent = dest.id.toUpperCase();
        g.appendChild(c);
        g.appendChild(t);
        g.addEventListener("click", () => fastTravelTo(dest.u, dest.label));
        pinsG.appendChild(g);
      }

      if (destList) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "map-dest-btn";
        btn.dataset.dest = dest.id;
        btn.innerHTML = `
          <div>
            <div class="map-dest-title" style="color:${dest.color}">${dest.label}</div>
            <div class="map-dest-sub">${dest.sub}</div>
          </div>
          <span class="map-dest-go">TRAVEL »</span>
        `;
        btn.addEventListener("click", () => fastTravelTo(dest.u, dest.label));
        destList.appendChild(btn);
      }
    }
  }

  function toggleMapModal(forceOpen) {
    if (!mapModal) return;
    const isHidden = mapModal.classList.contains("hidden");
    const open = typeof forceOpen === "boolean" ? forceOpen : isHidden;
    if (open) {
      boardModal.classList.add("hidden");
      accoladesModal.classList.add("hidden");
      if (shopModal) shopModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      renderWorldMap();
      mapModal.classList.remove("hidden");
    } else {
      mapModal.classList.add("hidden");
    }
  }

  // Session 10 — Horizon Festival Playlist (Daily Challenges & Milestone Rewards)
  const PLAYLIST_DEFS = [
    {
      id: "explorer",
      name: "OPEN-WORLD EXPLORER",
      desc: "Drive 1.5 km across any Horizon circuits (try Red-Rock Canyon or Alpine Pass)",
      target: 1.5,
      unit: "km",
      pts: 10,
      cr: 2000,
      value: (p) => Math.round((p.totalKm || 0) * 10) / 10,
    },
    {
      id: "speedster",
      name: "RED-ROCK VELOCITY",
      desc: "Reach 220 km/h top speed in any vehicle",
      target: 220,
      unit: "km/h",
      pts: 10,
      cr: 2000,
      value: (p) => Math.round(Math.max(p.peakSpeedKmh || 0, player.topSpeedKmh || 0)),
    },
    {
      id: "stunt-ace",
      name: "PR STUNT SPECIALIST",
      desc: "Complete 1 Speed Trap, Speed Zone, Drift Zone, or Danger Sign",
      target: 1,
      unit: "stunt",
      pts: 15,
      cr: 3000,
      value: (p) => Math.round(p.prStuntsCompleted || 0),
    },
    {
      id: "drift-hero",
      name: "FESTIVAL SKILL MASTER",
      desc: "Score 1,500+ Skill Points in a single driving session",
      target: 1500,
      unit: "pts",
      pts: 15,
      cr: 2500,
      value: (p) => Math.round(Math.max(p.bestSkillBank || 0, player.skillScore || 0)),
    },
  ];

  function getFestivalPoints() {
    let total = 0;
    for (let i = 0; i < PLAYLIST_DEFS.length; i++) {
      if (profile.playlistClaimed && profile.playlistClaimed[PLAYLIST_DEFS[i].id]) {
        total += PLAYLIST_DEFS[i].pts;
      }
    }
    return total;
  }

  function claimPlaylistChallenge(id) {
    const def = PLAYLIST_DEFS.find((d) => d.id === id);
    if (!def || profile.playlistClaimed[id]) return;
    if (def.value(profile) < def.target) return;
    profile.playlistClaimed[id] = true;
    audio.playPlaylistClaim();
    awardProgress(500, def.cr, ["PLAYLIST COMPLETED", `${def.name} · +${def.pts} PTS · +${def.cr.toLocaleString()} CR`]);
    renderPlaylistModal();
  }

  function claimPlaylistMilestone(tier) {
    const pts = getFestivalPoints();
    if (tier === 1 && !profile.playlistTier1 && pts >= 20) {
      profile.playlistTier1 = true;
      profile.wheelspins = (profile.wheelspins || 0) + 1;
      saveProfile();
      refreshProfileBadges();
      audio.playJackpotFanfare();
      showProfileToast("PLAYLIST REWARD", "20 PTS MILESTONE · +1 FREE WHEELSPIN!");
      renderPlaylistModal();
    } else if (tier === 2 && !profile.playlistTier2 && pts >= 40) {
      profile.playlistTier2 = true;
      profile.credits += 10000;
      if (!profile.rareLiveries.includes("#0ea5e9")) {
        profile.rareLiveries.push("#0ea5e9");
        selectedLivery = "#0ea5e9";
        renderGarageControls();
      }
      saveProfile();
      refreshProfileBadges();
      audio.playJackpotFanfare();
      showProfileToast("GRAND PRIZE UNLOCKED", "HYPER PRISM LIVERY + 10,000 CR!");
      renderPlaylistModal();
    }
  }

  function renderPlaylistModal() {
    if (!playlistModal) return;
    const pts = getFestivalPoints();
    const ptsBadge = document.getElementById("pl-pts-badge");
    if (ptsBadge) ptsBadge.textContent = `${pts} / 50 PTS`;
    const ptsBar = document.getElementById("pl-pts-bar");
    if (ptsBar) ptsBar.style.width = `${Math.min(100, Math.round((pts / 50) * 100))}%`;

    const t1 = document.getElementById("btn-pl-tier1");
    if (t1) {
      t1.disabled = profile.playlistTier1 || pts < 20;
      t1.textContent = profile.playlistTier1 ? "20 PTS · WHEELSPIN CLAIMED ★" : "20 PTS · CLAIM FREE WHEELSPIN";
    }
    const t2 = document.getElementById("btn-pl-tier2");
    if (t2) {
      t2.disabled = profile.playlistTier2 || pts < 40;
      t2.textContent = profile.playlistTier2 ? "40 PTS · GRAND PRIZE CLAIMED ★" : "40 PTS · CLAIM PRISM LIVERY + 10,000 CR";
    }

    const grid = document.getElementById("playlist-grid");
    if (!grid) return;
    grid.innerHTML = "";
    for (let i = 0; i < PLAYLIST_DEFS.length; i++) {
      const def = PLAYLIST_DEFS[i];
      const claimed = Boolean(profile.playlistClaimed && profile.playlistClaimed[def.id]);
      const cur = Math.min(def.target, def.value(profile));
      const ready = !claimed && cur >= def.target;
      const pct = Math.min(100, Math.round((cur / def.target) * 100));
      const card = document.createElement("div");
      card.className = "accolade-item" + (claimed ? " unlocked" : "");
      card.innerHTML = `
        <div class="accolade-top">
          <span class="accolade-name">${def.name}</span>
          <span class="accolade-status">${claimed ? "CLAIMED ★" : `${cur} / ${def.target} ${def.unit}`}</span>
        </div>
        <div class="accolade-desc">${def.desc}</div>
        <div class="accolade-prog-track"><div class="accolade-prog-fill" style="width:${claimed ? 100 : pct}%"></div></div>
        <div class="accolade-foot">
          <span class="accolade-reward">+${def.pts} PTS · +${def.cr.toLocaleString()} CR</span>
          ${ready ? `<button type="button" class="upgrade-buy-btn voucher" data-pl="${def.id}">CLAIM REWARD</button>` : `<span>${claimed ? "COMPLETE" : `${pct}%`}</span>`}
        </div>
      `;
      const btn = card.querySelector("button");
      if (btn) btn.addEventListener("click", () => claimPlaylistChallenge(def.id));
      grid.appendChild(card);
    }
  }

  function togglePlaylistModal(forceOpen) {
    if (!playlistModal) return;
    const isHidden = playlistModal.classList.contains("hidden");
    const open = typeof forceOpen === "boolean" ? forceOpen : isHidden;
    if (open) {
      boardModal.classList.add("hidden");
      accoladesModal.classList.add("hidden");
      if (shopModal) shopModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      renderPlaylistModal();
      playlistModal.classList.remove("hidden");
    } else {
      playlistModal.classList.add("hidden");
    }
  }

  function toggleRacingLine() {
    showRacingLine = !showRacingLine;
    if (btnLine) btnLine.classList.toggle("active", showRacingLine);
  }

  function triggerHeadToHeadDuel() {
    if (mode !== "playing") return;
    if (duel && duel.active) return;
    const started = window.ApexPhysics.startHeadToHeadDuel(player, rivals, track);
    if (!started) return;
    duel = started;
    duelResultFlash = 0;
    audio.playDuelStart();
    if (btnDuel) btnDuel.classList.add("active");
    showEmoteToast("HORIZON", `DUEL VS ${duel.rivalName} · SPRINT TO BEACON!`);
  }

  refreshProfileBadges();

  const QUALITY_PRESETS = {
    low: {
      short: "Low",
      tag: "LOW · PERFORMANCE",
      spec: "1.0× Scale · Shadows Off · Post-FX Off · 35% Foliage · 720m View",
    },
    medium: {
      short: "Mid",
      tag: "MID · BALANCED",
      spec: "1.5× Scale · 1024px Shadows · Bloom · 72% Foliage · 1050m View",
    },
    high: {
      short: "High",
      tag: "HIGH · ULTRA DETAIL",
      spec: "2.0× Scale · 2048px Soft Shadows · SSAO + Bloom · 100% Foliage · 1400m View",
    },
  };

  function syncQualityUi() {
    const q = engine.getQuality();
    const meta = QUALITY_PRESETS[q] || QUALITY_PRESETS.medium;
    if (btnQual) btnQual.textContent = meta.short;
    if (selectQual) selectQual.value = q;
    if (qualSummaryTag) qualSummaryTag.textContent = meta.tag;
    if (qualSpecLine) qualSpecLine.textContent = meta.spec;
    if (qualPresetGroup) {
      qualPresetGroup.querySelectorAll("[data-qual]").forEach((btn) => {
        const active = btn.dataset.qual === q;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-checked", String(active));
      });
    }
  }

  function setGraphicsPreset(nextQ) {
    const applied = engine.setQuality(nextQ);
    profile.graphicsQuality = applied;
    saveProfile();
    syncQualityUi();
  }

  function cycleQuality() {
    const order = ["low", "medium", "high"];
    const next = order[(order.indexOf(engine.getQuality()) + 1) % order.length];
    setGraphicsPreset(next);
  }

  function setSettingsTab(tab) {
    const valid = ["graphics", "garage", "controls"];
    const activeTab = valid.includes(tab) ? tab : "graphics";
    const pairs = [
      ["graphics", "tab-settings-graphics", "settings-panel-graphics"],
      ["garage", "tab-settings-garage", "settings-panel-garage"],
      ["controls", "tab-settings-controls", "settings-panel-controls"],
    ];
    for (const [key, btnId, panelId] of pairs) {
      const on = activeTab === key;
      const btn = document.getElementById(btnId);
      const panel = document.getElementById(panelId);
      if (btn) {
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-selected", String(on));
      }
      if (panel) panel.classList.toggle("hidden", !on);
    }
  }
  syncQualityUi();

  const CIRCUIT_SHORT = {
    coastal: "Coastal Loop",
    touge: "Mountain Touge",
    "neon-city": "Neon Bay Hwy",
    alpine: "Alpine Pass",
    canyon: "Red-Rock Canyon",
  };

  const EMOTE_KEYS = {
    Digit1: ["nice", "Nice Driving!"],
    Digit2: ["watch", "Watch Out!"],
    Digit3: ["drift", "Let's Drift!"],
    Digit4: ["gg", "Good Race!"],
  };

  function showEmoteToast(callsign, text) {
    hudEmote.textContent = `${callsign.toUpperCase()}: ${text.toUpperCase()}`;
    hudEmote.classList.remove("hidden");
    emoteFlashTimer = 3.0;
  }

  function buildMinimap() {
    const parts = [];
    for (let i = 0; i < track.samples.length; i += 2) {
      const s = track.samples[i];
      const { mx, my } = track.worldToMinimap(s.x, s.z, 156);
      parts.push(`${i === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
    }
    const d = parts.join(" ") + " Z";
    document.getElementById("minimap-track-bg").setAttribute("d", d);
    document.getElementById("minimap-track").setAttribute("d", d);

    if (track.driftZone && minimapDriftArc) {
      const dzParts = [];
      const n = track.samples.length;
      const iStart = Math.floor(track.driftZone.startU * n);
      const iEnd = Math.floor(track.driftZone.endU * n);
      for (let i = iStart; i <= iEnd; i += 2) {
        const s = track.samples[i % n];
        const { mx, my } = track.worldToMinimap(s.x, s.z, 156);
        dzParts.push(`${dzParts.length === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
      }
      minimapDriftArc.setAttribute("d", dzParts.join(" "));
    }

    if (track.speedZone && minimapSpeedArc) {
      const szParts = [];
      const n = track.samples.length;
      const iStart = Math.floor(track.speedZone.startU * n);
      const iEnd = Math.floor(track.speedZone.endU * n);
      for (let i = iStart; i <= iEnd; i += 2) {
        const s = track.samples[i % n];
        const { mx, my } = track.worldToMinimap(s.x, s.z, 156);
        szParts.push(`${szParts.length === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
      }
      minimapSpeedArc.setAttribute("d", szParts.join(" "));
    }

    if (track.speedTrapSample && minimapTrap) {
      const tp = track.worldToMinimap(track.speedTrapSample.x, track.speedTrapSample.z, 156);
      minimapTrap.setAttribute("transform", `translate(${tp.mx.toFixed(1)},${tp.my.toFixed(1)})`);
    }
  }

  function refreshEnvUi() {
    if (selectTod) selectTod.value = todPreset;
    if (btnWeather) {
      btnWeather.textContent = weather === "rain" ? "Rain" : "Clear";
      btnWeather.classList.toggle("rain", weather === "rain");
    }
    if (todSegmented) {
      todSegmented.querySelectorAll("[data-tod]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tod === todPreset);
      });
    }
    if (weatherSegmented) {
      weatherSegmented.querySelectorAll("[data-weather]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.weather === weather);
      });
    }
    hudEnvTag.textContent = `${todPreset.toUpperCase()} · ${weather.toUpperCase()}`;
    hudCircuit.textContent = (CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase();
  }

  function switchCircuit(circuitKey, syncNet) {
    if (!worldModel.circuits || !worldModel.circuits[circuitKey]) return;
    selectedCircuit = circuitKey;
    track = window.ApexTrack.createCircuitTrack(worldModel, selectedCircuit);
    if (track.barnFind && profile.barnFindsFound[track.barnFind.id]) {
      track.barnFind.discovered = true;
    }
    engine.loadTrack(track);
    player = window.ApexPhysics.createPlayerVehicle(track, carModels, selectedVehicle, tuningModels, selectedTuning);
    window.ApexPhysics.setUpgrades(player, profile.upgrades);
    window.ApexPhysics.setProTune(player, profile.proTune);
    window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
    window.ApexPhysics.setTransmissionMode(player, profile.transmission);
    rivals = window.ApexPhysics.createAiRivals(track, carModels);
    traffic = window.ApexTraffic.createTraffic(track, 6);
    duel = null;
    arcade = null;
    eliminator = null;
    lastTrackedSkillScore = 0;
    lastOdoKm = 0;
    lastRainKm = 0;
    if (btnDuel) btnDuel.classList.remove("active");
    engine.snapCamera(player, camMode);
    buildMinimap();
    renderGarageControls();
    refreshProfileBadges();
    refreshTransmissionUi();
    refreshEnvUi();
    if (syncNet) net.syncEnvironment(todPreset, weather, selectedCircuit);
  }

  function renderGarageControls() {
    const cGrid = document.getElementById("circuit-grid");
    cGrid.innerHTML = "";
    for (const [key, def] of Object.entries(worldModel.circuits || {})) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "circuit-btn" + (key === selectedCircuit ? " active" : "");
      btn.textContent = CIRCUIT_SHORT[key] || def.name;
      btn.dataset.circuit = key;
      btn.addEventListener("click", () => switchCircuit(key, true));
      cGrid.appendChild(btn);
    }
    const activeCircuitDef = worldModel.circuits && worldModel.circuits[selectedCircuit];
    if (activeCircuitDef) {
      document.getElementById("circuit-sub-tag").textContent = (activeCircuitDef.subtitle || activeCircuitDef.name).toUpperCase();
    }

    const vGrid = document.getElementById("vehicle-grid");
    vGrid.innerHTML = "";
    for (const [key, def] of Object.entries(carModels.vehicles)) {
      const owned = isVehicleOwned(key);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "veh-btn" + (key === selectedVehicle ? " active" : "") + (!owned ? " locked" : "");
      btn.dataset.vehicle = key;
      if (owned) {
        btn.textContent = def.name;
      } else {
        btn.innerHTML = `<span>${def.name}</span><span class="veh-price-tag">${(def.priceCr || 0).toLocaleString()} CR</span>`;
      }
      btn.addEventListener("click", () => {
        if (!isVehicleOwned(key)) {
          toggleShopModal(true, "autoshow");
          return;
        }
        selectedVehicle = key;
        window.ApexPhysics.setVehicleSpec(player, carModels, key, tuningModels, selectedTuning);
        window.ApexPhysics.setUpgrades(player, profile.upgrades);
        renderGarageControls();
        refreshProfileBadges();
      });
      vGrid.appendChild(btn);
    }

    const tGrid = document.getElementById("tuning-grid");
    tGrid.innerHTML = "";
    for (const [key, def] of Object.entries(tuningModels.presets || {})) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tune-btn" + (key === selectedTuning ? " active" : "");
      btn.textContent = def.label;
      btn.dataset.tuning = key;
      btn.addEventListener("click", () => {
        selectedTuning = key;
        window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, selectedTuning);
        renderGarageControls();
      });
      tGrid.appendChild(btn);
    }
    const activeTune = tuningModels.presets && tuningModels.presets[selectedTuning];
    if (activeTune) {
      document.getElementById("tuning-summary-tag").textContent = `GRIP ${Math.round(activeTune.gripScale * 100)}% · GEAR ${Math.round(activeTune.gearRatio * 100)}%`;
    }

    const swatches = document.getElementById("livery-swatches");
    swatches.innerHTML = "";
    const basePalette = carModels.liveryPalette || [];
    const rarePalette = profile.rareLiveries || [];
    const combinedPalette = basePalette.concat(rarePalette.filter((hex) => !basePalette.includes(hex)));
    for (const hex of combinedPalette) {
      const isRare = rarePalette.includes(hex) && !basePalette.includes(hex);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-btn" + (hex === selectedLivery ? " active" : "") + (isRare ? " rare" : "");
      btn.style.background = hex;
      btn.title = isRare ? "Horizon Edition Rare Paint" : hex;
      btn.setAttribute("aria-label", `Select paint ${hex}`);
      btn.addEventListener("click", () => {
        selectedLivery = hex;
        renderGarageControls();
      });
      swatches.appendChild(btn);
    }

    const activeDef = carModels.vehicles[selectedVehicle];
    if (activeDef) {
      const pi = getPlayerPi();
      hudCarName.textContent = activeDef.name.toUpperCase();
      const cat = (activeDef.classTag || "HYPER").split("·").pop().trim();
      document.getElementById("garage-class-tag").textContent = `${pi.label} · ${cat}`;
    }
  }

  function renderLeaderboard() {
    const tbody = document.getElementById("board-rows");
    const sub = document.getElementById("board-sub");
    if (!tbody) return;
    if (sub) sub.textContent = `${track.name} · ${hudRoom.textContent}`;

    const myCallsign = (document.getElementById("input-callsign").value || "APEX-01").trim();
    const myPi = getPlayerPi();
    const entries = [
      {
        name: `${myCallsign} (YOU)`,
        car: `${player.spec.name} [${myPi.label}]`,
        progress: player.raceProgress,
        trap: Math.round(player.bestSpeedTrapKmh),
        sz: Math.round(player.bestSpeedZoneKmh),
        dz: Math.round(player.bestDriftZone),
        jump: Math.round(player.bestJumpM * 10) / 10,
        skill: Math.round(player.skillScore + player.activeSkillPoints * player.skillMultiplier),
        me: true,
      },
    ];

    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      const vDef = carModels.vehicles[r.vehicle];
      entries.push({
        name: `${r.name} [AI]`,
        car: vDef ? vDef.name : r.vehicle,
        progress: r.progress,
        trap: Math.round(r.baseSpeed * 3.85),
        sz: Math.round(r.baseSpeed * 3.15),
        dz: Math.round(1400 + i * 520),
        jump: Math.round((52 + i * 16.5) * 10) / 10,
        skill: Math.round(r.progress * 2400),
        me: false,
      });
    }

    for (let i = 0; i < latestRoster.length; i++) {
      const p = latestRoster[i];
      if (p.callsign.toUpperCase() === myCallsign.toUpperCase()) continue;
      entries.push({
        name: `${p.callsign} [LAN]`,
        car: p.vehicle,
        progress: 0.05,
        trap: Math.round(p.best_trap || 0),
        sz: Math.round(p.best_speed_zone_kmh || 0),
        dz: Math.round(p.best_drift_zone || 0),
        jump: Math.round((p.best_jump_m || 0) * 10) / 10,
        skill: Math.round(p.skill_score || 0),
        me: false,
      });
    }

    entries.sort((a, b) => b.progress - a.progress);
    tbody.innerHTML = "";
    entries.forEach((row, idx) => {
      const tr = document.createElement("tr");
      if (row.me) tr.className = "me-row";
      const vals = [
        `P${idx + 1}`,
        row.name,
        row.car,
        row.trap > 0 ? `${row.trap} km/h` : "--",
        row.sz > 0 ? `${row.sz} km/h` : "--",
        row.dz > 0 ? `${row.dz} pts` : "--",
        row.jump > 0 ? `${row.jump} m` : "--",
        `${row.skill}`,
      ];
      for (const val of vals) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    });
  }

  function toggleBoardModal(forceOpen) {
    const isHidden = boardModal.classList.contains("hidden");
    const open = typeof forceOpen === "boolean" ? forceOpen : isHidden;
    if (open) {
      accoladesModal.classList.add("hidden");
      if (shopModal) shopModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      renderLeaderboard();
      boardModal.classList.remove("hidden");
    } else {
      boardModal.classList.add("hidden");
    }
  }

  buildMinimap();
  renderGarageControls();
  refreshEnvUi();

  const net = window.ApexNet.createNetClient({
    onStatus: (label) => {
      const el = document.getElementById("title-ws-status");
      if (el) el.textContent = label;
    },
    onPing: (ms) => {
      hudPing.textContent = `${ms} ms`;
    },
    onRoomState: (st) => {
      latestRoster = st.players || [];
      hudRoom.textContent = st.room;
      hudPlayers.textContent = `${latestRoster.length} ${latestRoster.length === 1 ? "RACER" : "RACERS"}`;
      if (st.todPreset && worldModel.timePresets[st.todPreset]) todPreset = st.todPreset;
      if (st.weather === "clear" || st.weather === "rain") weather = st.weather;
      if (st.mpMode && (st.mpMode === "free_roam" || st.mpMode === "custom_race" || st.mpMode === "elimination")) {
        selectedMpMode = st.mpMode;
      }
      if (st.customLaps >= 1 && st.customLaps <= 10) {
        selectedCustomLaps = st.customLaps;
      }
      if (st.elimIntervalMs >= 15000 && st.elimIntervalMs <= 60000) {
        selectedElimIntervalSec = Math.round(st.elimIntervalMs / 1000);
      }
      if (st.circuit && st.circuit !== selectedCircuit && worldModel.circuits[st.circuit]) {
        switchCircuit(st.circuit, false);
      } else {
        refreshEnvUi();
      }
      if (typeof syncMpLobbyUi === "function") syncMpLobbyUi();

      const rosterEl = document.getElementById("lobby-roster");
      if (rosterEl) {
        rosterEl.innerHTML = "";
        if (!latestRoster.length) {
          rosterEl.textContent = "Join the room to see connected LAN racers...";
        } else {
          for (let i = 0; i < latestRoster.length; i++) {
            const p = latestRoster[i];
            const row = document.createElement("div");
            const trapTxt = p.best_trap > 0 ? ` · ${Math.round(p.best_trap)} km/h` : "";
            const elimTxt = p.eliminated ? " · OUT" : "";
            row.textContent = `${p.is_host ? "[HOST] " : ""}${p.callsign} · ${p.vehicle} (${p.tuning || "balanced"})${trapTxt}${elimTxt}`;
            rosterEl.appendChild(row);
          }
        }
      }
      if (!boardModal.classList.contains("hidden")) renderLeaderboard();
    },
    onWorldMeta: (meta) => {
      if (mpElim && mpElim.active && mpElim.serverAuthoritative && meta.nextElimTs > 0) {
        mpElim.nextElimMs = meta.nextElimTs - (meta.clockOffsetMs || 0);
        if (meta.elimRound > 0) mpElim.round = meta.elimRound;
      }
    },
    onMpModeStart: (ev) => {
      if (ev.circuit && ev.circuit !== selectedCircuit && worldModel.circuits[ev.circuit]) {
        switchCircuit(ev.circuit, false);
      }
      launchMpModeLocally(ev.mpMode || "free_roam", {});
    },
    onRaceCountdown: (localStartTs, circuitKey, opts) => {
      if (circuitKey && circuitKey !== selectedCircuit && worldModel.circuits[circuitKey]) {
        switchCircuit(circuitKey, false);
      }
      const modeName = (opts && opts.mpMode) || "custom_race";
      launchMpModeLocally(modeName, {
        localStartTs,
        laps: (opts && opts.laps) || selectedCustomLaps,
        elimIntervalMs: (opts && opts.elimIntervalMs) || selectedElimIntervalSec * 1000,
        localNextElimTs: (opts && opts.nextElimTs) || 0,
      });
    },
    onMpEliminationEvent: (ev) => {
      if (!mpElim) return;
      if (ev.event === "elimination_knockout") {
        const myId = net.getMyId();
        mpElim.aliveCount = Math.max(1, Number(ev.remaining_count) || 1);
        mpElim.round = Number(ev.elim_round) || mpElim.round + 1;
        if (ev.localNextElimTs > 0) mpElim.nextElimMs = ev.localNextElimTs;
        mpElim.lastBeepSec = 99;
        audio.playEliminatorKnockout();
        if (ev.eliminated_id && ev.eliminated_id === myId) {
          mpElim.playerEliminated = true;
          mpElim.eliminatedPlace = Number(ev.place) || 2;
          mpElim.active = false;
          customFinishSubtitle = `Eliminated in P${mpElim.eliminatedPlace} · ${track.name}`;
          setMode("gameover");
        } else {
          showProfileToast(
            "KNOCKED OUT!",
            `${(ev.eliminated_callsign || "RACER").toUpperCase()} ELIMINATED (P${ev.place || "?"}) · ${mpElim.aliveCount} LEFT`
          );
        }
      } else if (ev.event === "elimination_winner") {
        const myId = net.getMyId();
        mpElim.active = false;
        mpElim.winnerCallsign = ev.winner_callsign || "CHAMPION";
        if (ev.winner_id && ev.winner_id === myId) {
          audio.playEliminatorVictory();
          engine.spawnBurst(player.x, player.y + 1.0, player.z, [0.66, 0.78, 0.98], 40);
          customFinishSubtitle = `Elimination Champion · Last Racer Standing · ${track.name}`;
          setMode("gameover");
        } else if (!mpElim.playerEliminated) {
          showProfileToast("ELIMINATION WINNER", `${mpElim.winnerCallsign.toUpperCase()} WON THE ELIMINATION RACE!`);
        }
      }
    },
    onEmote: (callsign, text) => {
      showEmoteToast(callsign, text);
    },
    onArcadeEvent: (ev) => {
      if (ev.event === "arcade_start") {
        if (!arcade || !arcade.active) {
          eliminator = null;
          arcade = window.ApexPhysics.createArcadeSession(track);
          showProfileToast("LAN ARCADE LIVE", `${(ev.callsign || "HOST").toUpperCase()} LAUNCHED HORIZON ARCADE!`);
        }
      } else if (ev.event === "arcade_progress" && arcade && arcade.active && ev.round_index === arcade.roundIndex) {
        arcade.progress = Math.min(arcade.target, arcade.progress + (Number(ev.delta) || 0));
      }
    },
    onEliminatorEvent: (ev) => {
      if (ev.event === "eliminator_start") {
        if (!eliminator || !eliminator.active) {
          arcade = null;
          eliminator = window.ApexPhysics.createEliminatorSession(track, player, rivals);
          audio.playEliminatorStart();
          showProfileToast("LAN ELIMINATOR LIVE", `${(ev.callsign || "HOST").toUpperCase()} LAUNCHED THE ELIMINATOR!`);
        }
      } else if (ev.event === "eliminator_win") {
        showProfileToast("ELIMINATOR CHAMPION", `${(ev.callsign || "RIVAL").toUpperCase()} WON THE ELIMINATOR SHOWDOWN!`);
      }
    },
    onCorrection: (pos) => {
      player.x = pos[0];
      player.y = pos[1];
      player.z = pos[2];
      player.vx *= 0.4;
      player.vz *= 0.4;
    },
  });

  function formatRaceTime(sec) {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    const whole = Math.floor(rem);
    const hundredths = Math.floor((rem - whole) * 100);
    return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
  }

  function isHorizonMenuOpen() {
    return Boolean(horizonMenuDrawer && !horizonMenuDrawer.classList.contains("hidden"));
  }

  function setHorizonMenuOpen(open) {
    if (!horizonMenuDrawer) return;
    const next = Boolean(open);
    horizonMenuDrawer.classList.toggle("hidden", !next);
    if (horizonMenuBackdrop) horizonMenuBackdrop.classList.toggle("hidden", !next);
    if (btnMenu) {
      btnMenu.classList.toggle("active", next);
      btnMenu.setAttribute("aria-expanded", String(next));
    }
  }

  function closeTitleSubModals() {
    if (singleplayerModal) singleplayerModal.classList.add("hidden");
    if (multiplayerModal) multiplayerModal.classList.add("hidden");
    if (settingsModal) settingsModal.classList.add("hidden");
    if (exitModal) exitModal.classList.add("hidden");
  }

  function renderSpCircuitStrip() {
    if (!spCircuitStrip) return;
    spCircuitStrip.innerHTML = "";
    for (const [key, def] of Object.entries(worldModel.circuits || {})) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sp-circuit-pill" + (key === selectedCircuit ? " active" : "");
      btn.textContent = CIRCUIT_SHORT[key] || def.name;
      btn.addEventListener("click", () => {
        switchCircuit(key, false);
        renderSpCircuitStrip();
      });
      spCircuitStrip.appendChild(btn);
    }
  }

  function renderMpCircuitStrip() {
    if (!mpCircuitStrip) return;
    mpCircuitStrip.innerHTML = "";
    for (const [key, def] of Object.entries(worldModel.circuits || {})) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sp-circuit-pill" + (key === selectedCircuit ? " active" : "");
      btn.textContent = CIRCUIT_SHORT[key] || def.name;
      btn.addEventListener("click", () => {
        switchCircuit(key, true);
        renderMpCircuitStrip();
      });
      mpCircuitStrip.appendChild(btn);
    }
  }

  function syncMpLobbyUi() {
    if (mpModeGrid) {
      mpModeGrid.querySelectorAll("[data-mp-mode]").forEach((btn) => {
        const active = btn.dataset.mpMode === selectedMpMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-checked", String(active));
      });
    }
    if (mpLapsPanel) mpLapsPanel.classList.toggle("hidden", selectedMpMode !== "custom_race");
    if (mpElimPanel) mpElimPanel.classList.toggle("hidden", selectedMpMode !== "elimination");
    if (mpLapsNum) mpLapsNum.textContent = String(selectedCustomLaps);
    if (mpLapsReadout) mpLapsReadout.textContent = `${selectedCustomLaps} ${selectedCustomLaps === 1 ? "Lap" : "Laps"}`;
    if (mpLapsPresets) {
      mpLapsPresets.querySelectorAll("[data-laps]").forEach((btn) => {
        btn.classList.toggle("active", Number(btn.dataset.laps) === selectedCustomLaps);
      });
    }
    if (mpElimReadout) mpElimReadout.textContent = `Every ${selectedElimIntervalSec}s`;
    if (mpElimPresets) {
      mpElimPresets.querySelectorAll("[data-elim-sec]").forEach((btn) => {
        btn.classList.toggle("active", Number(btn.dataset.elimSec) === selectedElimIntervalSec);
      });
    }
    if (btnStart) {
      if (selectedMpMode === "free_roam") {
        btnStart.textContent = "Enter Free Roam";
      } else if (selectedMpMode === "custom_race") {
        btnStart.textContent = `Start ${selectedCustomLaps}-Lap Race`;
      } else {
        btnStart.textContent = "Start Elimination Race";
      }
    }
    renderMpCircuitStrip();
  }

  function applyMyGridSlotOffset() {
    const myId = net.getMyId();
    if (!myId || latestRoster.length < 2) return;
    const me = latestRoster.find((p) => p.id === myId);
    if (!me || typeof me.slot !== "number" || me.slot <= 0) return;
    const backDist = Math.floor(me.slot / 2) * 9.5;
    const lat = me.slot % 2 === 0 ? -3.4 : 3.4;
    const startU = (1 - (backDist / Math.max(100, track.totalLength))) % 1;
    const s = track.sampleAtU(startU < 0 ? startU + 1 : startU);
    player.x = s.x + s.rx * lat;
    player.y = s.y;
    player.z = s.z + s.rz * lat;
    player.yaw = Math.atan2(s.tx, s.tz);
    player.trackU = startU < 0 ? startU + 1 : startU;
  }

  function computeLiveStanding(remotes) {
    const entries = [];
    const myCallsign = (document.getElementById("input-callsign")?.value || "YOU").trim() || "YOU";
    if (!mpElim || !mpElim.playerEliminated) {
      entries.push({ id: "__player__", kind: "player", name: myCallsign, progress: Number(player.raceProgress || 0) });
    }
    for (let i = 0; i < rivals.length; i++) {
      const bot = rivals[i];
      if (!bot.eliminated) {
        entries.push({ id: `ai_${i}`, kind: "ai", index: i, name: bot.name || `Rival ${i + 1}`, progress: Number(bot.progress || 0) });
      }
    }
    const remList = Array.isArray(remotes) ? remotes : [];
    for (let i = 0; i < remList.length; i++) {
      const r = remList[i];
      if (!r.eliminated) {
        entries.push({ id: r.id, kind: "remote", name: r.callsign || "RACER", progress: Number(r.progress || 0) });
      }
    }
    entries.sort((a, b) => b.progress - a.progress);
    const myIdx = entries.findIndex((e) => e.id === "__player__");
    const total = Math.max(1, entries.length);
    const pos = myIdx >= 0 ? myIdx + 1 : total;
    const lastEntry = entries.length > 0 ? entries[entries.length - 1] : null;
    return {
      pos,
      total,
      isLast: total >= 2 && myIdx === entries.length - 1,
      lastEntry,
      sorted: entries,
    };
  }

  function launchMpModeLocally(mpMode, opts) {
    closeTitleSubModals();
    const o = opts || {};
    activeSessionKind = "mp";
    activeMpMode = mpMode || "free_roam";
    arcade = null;
    eliminator = null;
    duel = null;
    driftTrial = null;
    mpElim = null;
    customFinishSubtitle = "";
    if (btnDuel) btnDuel.classList.remove("active");

    if (activeMpMode === "free_roam") {
      restartGrid();
      rivals = [];
      player.unlimitedLaps = true;
      player.maxLaps = 999;
      traffic = window.ApexTraffic.createTraffic(track, 6);
      applyMyGridSlotOffset();
      engine.snapCamera(player, camMode);
      showProfileToast("ACTUAL FREE ROAM", `OPEN WORLD · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()} · UNLIMITED`);
    } else if (activeMpMode === "custom_race") {
      const laps = Math.max(1, Math.min(10, Number(o.laps) || selectedCustomLaps || 3));
      selectedCustomLaps = laps;
      beginCountdown(o.localStartTs || Date.now() + 3100);
      player.unlimitedLaps = false;
      player.maxLaps = laps;
      const humanCount = Math.max(1, latestRoster.length);
      if (humanCount >= 4) {
        rivals = [];
      } else if (humanCount > 1) {
        rivals = rivals.slice(0, Math.max(0, 4 - humanCount));
      }
      applyMyGridSlotOffset();
      engine.snapCamera(player, camMode);
      showProfileToast("CUSTOM LAP RACE", `${laps} ${laps === 1 ? "LAP" : "LAPS"} · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
    } else if (activeMpMode === "elimination") {
      const intervalMs = Math.max(15000, Math.min(60000, Number(o.elimIntervalMs) || selectedElimIntervalSec * 1000));
      const startTs = o.localStartTs || Date.now() + 3100;
      beginCountdown(startTs);
      player.unlimitedLaps = true;
      player.maxLaps = 999;
      const humanCount = Math.max(1, latestRoster.length);
      const serverAuth = humanCount >= 2;
      if (serverAuth) {
        rivals = [];
      }
      applyMyGridSlotOffset();
      engine.snapCamera(player, camMode);
      const totalRacers = serverAuth ? humanCount : 1 + rivals.length;
      mpElim = {
        active: true,
        serverAuthoritative: serverAuth,
        intervalMs,
        nextElimMs: o.localNextElimTs && o.localNextElimTs > startTs ? o.localNextElimTs : startTs + intervalMs,
        totalRacers,
        aliveCount: totalRacers,
        round: 1,
        playerEliminated: false,
        eliminatedPlace: 0,
        winnerCallsign: "",
        lastBeepSec: 99,
      };
      audio.playEliminatorStart();
      showProfileToast("ELIMINATION RACE", `ASPHALT KNOCKOUT · LAST PLACE OUT EVERY ${Math.round(intervalMs / 1000)}S`);
    }
    updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
  }

  function openSinglePlayerModal() {
    setHorizonMenuOpen(false);
    closeTitleSubModals();
    renderSpCircuitStrip();
    if (singleplayerModal) singleplayerModal.classList.remove("hidden");
  }

  function launchSinglePlayerMode(spMode) {
    closeTitleSubModals();
    activeSessionKind = "sp";
    activeSingleMode = spMode || "freeroam";
    arcade = null;
    eliminator = null;
    mpElim = null;
    duel = null;
    driftTrial = null;
    customFinishSubtitle = "";
    if (btnDuel) btnDuel.classList.remove("active");

    if (spMode === "race") {
      beginCountdown(Date.now() + 3100);
      player.unlimitedLaps = false;
      player.maxLaps = 3;
      showProfileToast("CIRCUIT RACE", `3 LAPS · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
      return;
    }

    restartGrid();

    if (spMode === "timeattack") {
      rivals = [];
      traffic = [];
      player.unlimitedLaps = true;
      showRacingLine = true;
      if (btnLine) btnLine.classList.toggle("active", true);
      showProfileToast("TIME ATTACK", "CLEAR CIRCUIT · BEAT YOUR BEST LAP & GHOST");
    } else if (spMode === "drift") {
      rivals = [];
      traffic = [];
      player.unlimitedLaps = true;
      window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, "drift");
      window.ApexPhysics.setUpgrades(player, profile.upgrades);
      window.ApexPhysics.setProTune(player, profile.proTune);
      window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
      driftTrial = {
        active: true,
        timeLeft: 60.0,
        score: 0,
        target: 6000,
        targets: [2000, 4000, 6000],
      };
      audio.playDuelStart();
      showProfileToast("DRIFT CHALLENGE · 60S", "DRIFT SPEC ACTIVE · SCORE 6,000 PTS FOR 3 STARS");
    } else if (spMode === "arcade") {
      player.unlimitedLaps = true;
      startHorizonArcade(false);
    } else if (spMode === "eliminator") {
      player.unlimitedLaps = true;
      startEliminator(false);
    } else {
      player.unlimitedLaps = true;
      showProfileToast("FREE ROAM", `OPEN FESTIVAL · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
    }
    updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
  }

  function setMode(nextMode) {
    setHorizonMenuOpen(false);
    closeTitleSubModals();
    mode = nextMode;
    document.body.dataset.state = nextMode;
    titleOverlay.classList.toggle("hidden", nextMode !== "title");
    hudLayer.classList.toggle("hidden", nextMode === "title" || nextMode === "photo");
    photoOverlay.classList.toggle("hidden", nextMode !== "photo");
    pauseModal.classList.toggle("hidden", nextMode !== "paused");
    finishModal.classList.toggle("hidden", nextMode !== "gameover");
    if (nextMode !== "playing") {
      boardModal.classList.add("hidden");
      accoladesModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      if (nextMode !== "title" && shopModal) shopModal.classList.add("hidden");
    }
    if (nextMode !== "photo") photoPreviewWrap.classList.add("hidden");

    if (nextMode === "playing") {
      keys.clear();
      if (typeof activeTouchPointers !== "undefined") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    } else if (nextMode === "photo") {
      keys.clear();
      if (typeof activeTouchPointers !== "undefined") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      audio.silenceLoops();
      photoCam.yaw = player.yaw + 2.45;
      photoCam.pitch = 0.22;
      photoCam.dist = 8.0;
    } else {
      if (typeof activeTouchPointers !== "undefined") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      audio.silenceLoops();
    }
    if (nextMode === "paused") {
      document.getElementById("stat-top-speed").textContent = `${Math.round(player.topSpeedKmh)} km/h`;
      document.getElementById("stat-trap").textContent = `${Math.round(player.bestSpeedTrapKmh)} km/h`;
      document.getElementById("stat-skill").textContent = String(Math.round(player.skillScore + player.activeSkillPoints * player.skillMultiplier));
    } else if (nextMode === "gameover") {
      const standing = computeLiveStanding(net.getInterpolatedRemotes());
      const pos = mpElim && mpElim.eliminatedPlace > 0 ? mpElim.eliminatedPlace : standing.pos;
      const totalRacers = mpElim ? mpElim.totalRacers : standing.total;
      const isElimWinner = Boolean(customFinishSubtitle && customFinishSubtitle.includes("Champion"));
      const raceCr = isElimWinner ? 8500 : pos === 1 ? 6500 : pos === 2 ? 4200 : 2500;
      const raceXp = isElimWinner ? 2000 : pos === 1 ? 1500 : pos === 2 ? 1050 : 750;
      profile.racesFinished += 1;
      awardProgress(raceXp, raceCr);
      checkAccolades();
      const baseSub = customFinishSubtitle || `Finished P${pos} / ${totalRacers} · ${track.name}`;
      document.getElementById("finish-sub").textContent = `${baseSub} · +${raceCr.toLocaleString()} CR`;
      customFinishSubtitle = "";
      document.getElementById("fin-time").textContent = formatRaceTime(player.raceTime);
      document.getElementById("fin-lap").textContent = player.bestLapSec > 0 ? formatRaceTime(player.bestLapSec) : "--:--.--";
      document.getElementById("fin-skill").textContent = String(Math.round(player.skillScore));
      net.submitResult({
        best_trap_kmh: player.bestSpeedTrapKmh,
        best_speed_zone_kmh: player.bestSpeedZoneKmh,
        best_lap_sec: player.bestLapSec,
        skill_score: Math.round(player.skillScore),
        best_drift_zone: Math.round(player.bestDriftZone),
        best_jump_m: player.bestJumpM,
        boards_smashed: player.boardsSmashed,
        driver_level: profile.level,
        credits: profile.credits,
        pi_rating: getPlayerPi().pi,
      });
    }
  }

  function toggleTelemetry() {
    telemetryOpen = !telemetryOpen;
    telPanel.classList.toggle("hidden", !telemetryOpen);
  }

  function snapPhoto() {
    if (mode !== "photo") return;
    audio.playCameraShutter();
    shutterFlash.classList.remove("hidden");
    setTimeout(() => shutterFlash.classList.add("hidden"), 150);
    const dataUrl = engine.capturePhoto({
      player,
      rivals,
      traffic,
      remotes: net.getInterpolatedRemotes(),
      ghost: window.ApexPhysics.sampleGhostPose(player),
      bonusBoards: track.bonusBoards,
      myLivery: selectedLivery,
      myVehicle: selectedVehicle,
      mode: "photo",
      camMode,
      todPreset,
      weather,
      photoCam,
      showRacingLine: false,
      duel,
      underglowColor: profile.underglowUnlocked ? profile.underglowColor : "",
    });
    photoPreviewImg.src = dataUrl;
    photoDownloadLink.href = dataUrl;
    photoDownloadLink.download = `apex-horizon-${selectedCircuit}-${Date.now()}.png`;
    photoPreviewWrap.classList.remove("hidden");
  }

  function beginCountdown(targetMs) {
    const prevBestFrames = player.bestLapFrames;
    const prevBestLap = player.bestLapSec;
    const prevBestTrap = player.bestSpeedTrapKmh;
    const prevBestSz = player.bestSpeedZoneKmh;
    const prevBestDz = player.bestDriftZone;
    const prevBestJump = player.bestJumpM;
    const prevBoards = player.boardsSmashed;
    player = window.ApexPhysics.createPlayerVehicle(track, carModels, selectedVehicle, tuningModels, selectedTuning);
    window.ApexPhysics.setUpgrades(player, profile.upgrades);
    window.ApexPhysics.setProTune(player, profile.proTune);
    window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
    window.ApexPhysics.setTransmissionMode(player, profile.transmission);
    player.bestLapFrames = prevBestFrames;
    player.bestLapSec = prevBestLap;
    player.bestSpeedTrapKmh = prevBestTrap;
    player.bestSpeedZoneKmh = prevBestSz;
    player.bestDriftZone = prevBestDz;
    player.bestJumpM = prevBestJump;
    player.boardsSmashed = prevBoards;
    rivals = window.ApexPhysics.createAiRivals(track, carModels);
    if (targetMs > 0) {
      for (let i = 0; i < rivals.length; i++) rivals[i].speedMps = 0;
    }
    traffic = window.ApexTraffic.createTraffic(track, 6);
    duel = null;
    eliminator = null;
    driftTrial = null;
    lastTrackedSkillScore = 0;
    lastOdoKm = 0;
    lastRainKm = 0;
    if (btnDuel) btnDuel.classList.remove("active");
    engine.clearSkids();
    engine.snapCamera(player, camMode);
    refreshProfileBadges();
    countdownTargetMs = targetMs || Date.now() + 3100;
    lastCountdownStep = 4;
    setMode("playing");
  }

  function syncJoinToLobbyOnly() {
    const callsign = document.getElementById("input-callsign").value.trim() || "APEX-01";
    const room = document.getElementById("input-room").value.trim() || "HORIZON-1";
    net.joinRoom(room, callsign, selectedVehicle, selectedLivery, selectedTuning);
    net.syncEnvironment(todPreset, weather, selectedCircuit);
    net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec);
  }

  function startSession(joinNow, withCountdown, explicitMode) {
    const modeToRun = explicitMode || (withCountdown ? "custom_race" : selectedMpMode || "free_roam");
    selectedMpMode = modeToRun;
    if (joinNow) {
      syncJoinToLobbyOnly();
    }
    if (net.isConnected()) {
      net.startRace({
        mpMode: modeToRun,
        customLaps: selectedCustomLaps,
        elimIntervalSec: selectedElimIntervalSec,
      });
    }
    launchMpModeLocally(modeToRun, {
      localStartTs: modeToRun === "free_roam" ? 0 : Date.now() + 3100,
      laps: selectedCustomLaps,
      elimIntervalMs: selectedElimIntervalSec * 1000,
    });
  }

  function restartGrid() {
    beginCountdown(0);
    countdownTargetMs = 0;
    countdownBanner.classList.add("hidden");
  }

  function doRewind() {
    if (mode !== "playing") return;
    if (window.ApexPhysics.triggerRewind(player)) {
      engine.snapCamera(player, camMode);
      audio.playRewindSweep();
    }
  }

  function cycleEnvironment() {
    const order = [
      ["dusk", "clear"],
      ["night", "clear"],
      ["night", "rain"],
      ["dawn", "clear"],
      ["noon", "clear"],
      ["dusk", "rain"],
    ];
    const idx = order.findIndex(([t, w]) => t === todPreset && w === weather);
    const [nextT, nextW] = order[(idx + 1) % order.length];
    todPreset = nextT;
    weather = nextW;
    refreshEnvUi();
    net.syncEnvironment(todPreset, weather, selectedCircuit);
  }

  async function openScriptModal() {
    scriptModal.classList.remove("hidden");
    if (!scriptLoaded) {
      try {
        const res = await fetch("/source/main.py");
        scriptText = await res.text();
        document.getElementById("script-code").textContent = scriptText;
        scriptLoaded = true;
      } catch {
        document.getElementById("script-code").textContent = "Unable to fetch /source/main.py.";
      }
    }
  }

  function closeScriptModal() {
    scriptModal.classList.add("hidden");
  }

  if (selectTod) {
    selectTod.addEventListener("change", () => {
      todPreset = selectTod.value;
      refreshEnvUi();
      net.syncEnvironment(todPreset, weather, selectedCircuit);
    });
  }

  if (btnWeather) {
    btnWeather.addEventListener("click", () => {
      weather = weather === "clear" ? "rain" : "clear";
      refreshEnvUi();
      net.syncEnvironment(todPreset, weather, selectedCircuit);
    });
  }

  if (todSegmented) {
    todSegmented.querySelectorAll("[data-tod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTod = btn.dataset.tod;
        if (!nextTod) return;
        todPreset = nextTod;
        refreshEnvUi();
        net.syncEnvironment(todPreset, weather, selectedCircuit);
      });
    });
  }

  if (weatherSegmented) {
    weatherSegmented.querySelectorAll("[data-weather]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextWeather = btn.dataset.weather;
        if (nextWeather !== "clear" && nextWeather !== "rain") return;
        weather = nextWeather;
        refreshEnvUi();
        net.syncEnvironment(todPreset, weather, selectedCircuit);
      });
    });
  }

  if (qualPresetGroup) {
    qualPresetGroup.querySelectorAll("[data-qual]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextQ = btn.dataset.qual;
        if (nextQ) setGraphicsPreset(nextQ);
      });
    });
  }

  document.querySelectorAll(".settings-tab-btn[data-settings-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setSettingsTab(btn.dataset.settingsTab || "graphics");
    });
  });

  if (touchModeSegmented) {
    touchModeSegmented.querySelectorAll("[data-touch-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.touchMode;
        if (next !== "auto" && next !== "on" && next !== "off") return;
        profile.touchMode = next;
        if (next === "off") {
          activeTouchPointers.clear();
          clearTouchInputs();
        }
        saveProfile();
        syncTouchUi();
      });
    });
  }

  if (transModeSegmented) {
    transModeSegmented.querySelectorAll("[data-trans-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setTransmissionPref(btn.dataset.transMode || "auto");
      });
    });
  }

  document.getElementById("join-form").addEventListener("submit", (e) => {
    e.preventDefault();
    startSession(true, selectedMpMode !== "free_roam", selectedMpMode);
  });

  if (btnJoinLobby) {
    btnJoinLobby.addEventListener("click", () => {
      syncJoinToLobbyOnly();
      const wsStatus = document.getElementById("title-ws-status");
      if (wsStatus && net.isConnected()) wsStatus.textContent = "Synced to LAN Room";
    });
  }

  if (mpModeGrid) {
    mpModeGrid.querySelectorAll("[data-mp-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedMpMode = btn.dataset.mpMode || "free_roam";
        syncMpLobbyUi();
        if (net.isConnected()) net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec);
      });
    });
  }

  function setCustomLaps(val) {
    selectedCustomLaps = Math.max(1, Math.min(10, Math.round(Number(val) || 3)));
    syncMpLobbyUi();
    if (net.isConnected()) net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec);
  }

  if (btnLapsDec) btnLapsDec.addEventListener("click", () => setCustomLaps(selectedCustomLaps - 1));
  if (btnLapsInc) btnLapsInc.addEventListener("click", () => setCustomLaps(selectedCustomLaps + 1));
  if (mpLapsPresets) {
    mpLapsPresets.querySelectorAll("[data-laps]").forEach((btn) => {
      btn.addEventListener("click", () => setCustomLaps(Number(btn.dataset.laps) || 3));
    });
  }
  if (mpElimPresets) {
    mpElimPresets.querySelectorAll("[data-elim-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedElimIntervalSec = Math.max(15, Math.min(60, Number(btn.dataset.elimSec) || 30));
        syncMpLobbyUi();
        if (net.isConnected()) net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec);
      });
    });
  }

  const btnMenuSingle = document.getElementById("btn-menu-single");
  if (btnMenuSingle) {
    btnMenuSingle.addEventListener("click", () => openSinglePlayerModal());
  }
  if (btnCloseSingle) {
    btnCloseSingle.addEventListener("click", () => {
      if (singleplayerModal) singleplayerModal.classList.add("hidden");
    });
  }
  if (btnModes) {
    btnModes.addEventListener("click", (e) => {
      e.currentTarget.blur();
      openSinglePlayerModal();
    });
  }
  document.querySelectorAll("#sp-modes-grid [data-sp-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      launchSinglePlayerMode(btn.dataset.spMode || "freeroam");
    });
  });
  const btnMenuMulti = document.getElementById("btn-menu-multi");
  if (btnMenuMulti) {
    btnMenuMulti.addEventListener("click", () => {
      closeTitleSubModals();
      syncMpLobbyUi();
      if (multiplayerModal) multiplayerModal.classList.remove("hidden");
    });
  }
  const btnCloseMulti = document.getElementById("btn-close-multi");
  if (btnCloseMulti) {
    btnCloseMulti.addEventListener("click", () => {
      if (multiplayerModal) multiplayerModal.classList.add("hidden");
    });
  }
  const btnMenuSettings = document.getElementById("btn-menu-settings");
  if (btnMenuSettings) {
    btnMenuSettings.addEventListener("click", () => {
      closeTitleSubModals();
      setSettingsTab("graphics");
      syncQualityUi();
      refreshEnvUi();
      syncTouchUi();
      refreshTransmissionUi();
      if (settingsModal) settingsModal.classList.remove("hidden");
    });
  }
  const closeSettingsModal = () => {
    if (settingsModal) settingsModal.classList.add("hidden");
  };
  const btnCloseSettings = document.getElementById("btn-close-settings");
  if (btnCloseSettings) btnCloseSettings.addEventListener("click", closeSettingsModal);
  const btnSettingsDone = document.getElementById("btn-settings-done");
  if (btnSettingsDone) btnSettingsDone.addEventListener("click", closeSettingsModal);
  if (btnSettingsTouch) {
    btnSettingsTouch.addEventListener("click", () => {
      const next = isTouchHudActive() ? "off" : "on";
      profile.touchMode = next;
      if (next === "off") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      saveProfile();
      syncTouchUi();
    });
  }
  const btnMenuExit = document.getElementById("btn-menu-exit");
  if (btnMenuExit) {
    btnMenuExit.addEventListener("click", () => {
      closeTitleSubModals();
      const exitSub = document.getElementById("exit-sub");
      if (exitSub) exitSub.textContent = "Are you sure you want to leave the Horizon Festival?";
      if (exitModal) exitModal.classList.remove("hidden");
    });
  }
  const btnExitCancel = document.getElementById("btn-exit-cancel");
  if (btnExitCancel) {
    btnExitCancel.addEventListener("click", () => {
      if (exitModal) exitModal.classList.add("hidden");
    });
  }
  const btnExitConfirm = document.getElementById("btn-exit-confirm");
  if (btnExitConfirm) {
    btnExitConfirm.addEventListener("click", () => {
      audio.silenceLoops();
      const exitSub = document.getElementById("exit-sub");
      if (exitSub) exitSub.textContent = "Session ended. You can close this tab or click Return to Menu to resume.";
      try { window.close(); } catch {}
    });
  }

  const btnStartRaceLegacy = document.getElementById("btn-start-race");
  if (btnStartRaceLegacy) {
    btnStartRaceLegacy.addEventListener("click", () => startSession(true, true, "custom_race"));
  }
  document.getElementById("btn-race").addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (net.isConnected()) {
      net.startRace({ mpMode: "custom_race", customLaps: selectedCustomLaps, elimIntervalSec: selectedElimIntervalSec });
    }
    launchMpModeLocally("custom_race", { localStartTs: Date.now() + 3100, laps: selectedCustomLaps });
  });
  if (btnDuel) {
    btnDuel.addEventListener("click", (e) => {
      e.currentTarget.blur();
      triggerHeadToHeadDuel();
    });
  }
  if (btnLine) {
    btnLine.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleRacingLine();
    });
  }
  document.getElementById("btn-accolades").addEventListener("click", (e) => {
    e.currentTarget.blur();
    toggleAccoladesModal();
  });
  document.getElementById("btn-close-accolades").addEventListener("click", () => toggleAccoladesModal(false));
  if (btnShop) {
    btnShop.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleShopModal();
    });
  }
  const btnTitleShop = document.getElementById("btn-title-shop");
  if (btnTitleShop) {
    btnTitleShop.addEventListener("click", () => toggleShopModal(true));
  }
  const btnCloseShop = document.getElementById("btn-close-shop");
  if (btnCloseShop) {
    btnCloseShop.addEventListener("click", () => toggleShopModal(false));
  }
  const tabShopUpgrades = document.getElementById("tab-shop-upgrades");
  if (tabShopUpgrades) tabShopUpgrades.addEventListener("click", () => setShopTab("upgrades"));
  const tabShopAutoshow = document.getElementById("tab-shop-autoshow");
  if (tabShopAutoshow) tabShopAutoshow.addEventListener("click", () => setShopTab("autoshow"));
  const tabShopTuning = document.getElementById("tab-shop-tuning");
  if (tabShopTuning) tabShopTuning.addEventListener("click", () => setShopTab("tuning"));
  const tabShopPaint = document.getElementById("tab-shop-paint");
  if (tabShopPaint) tabShopPaint.addEventListener("click", () => setShopTab("paint"));
  const tabShopMastery = document.getElementById("tab-shop-mastery");
  if (tabShopMastery) tabShopMastery.addEventListener("click", () => setShopTab("mastery"));

  const bindRange = (id, applyFn) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", () => {
      applyFn(Number(el.value));
      applyProTuneFromProfile();
    });
  };
  bindRange("sl-final-drive", (v) => { profile.proTune.finalDrive = v; });
  bindRange("sl-aero", (v) => { profile.proTune.aeroDownforce = v / 100; });
  bindRange("sl-grip", (v) => { profile.proTune.tireGripBias = v / 100; });
  bindRange("sl-height", (v) => { profile.proTune.rideHeight = v / 100; });
  bindRange("sl-brake", (v) => { profile.proTune.brakeBias = v / 100; });

  const setProPreset = (preset, label) => {
    profile.proTune = { ...preset };
    audio.playUpgradeInstall();
    applyProTuneFromProfile();
    showProfileToast("PRO TUNE APPLIED", label);
  };
  const btnPtDrift = document.getElementById("btn-pt-drift");
  if (btnPtDrift) btnPtDrift.addEventListener("click", () => setProPreset({ finalDrive: 0.90, aeroDownforce: 0.25, tireGripBias: -0.25, rideHeight: -0.05, brakeBias: 1.10 }, "DRIFT KING SPEC LOADED"));
  const btnPtSpeed = document.getElementById("btn-pt-speed");
  if (btnPtSpeed) btnPtSpeed.addEventListener("click", () => setProPreset({ finalDrive: 1.18, aeroDownforce: 0.05, tireGripBias: 0.10, rideHeight: -0.06, brakeBias: 1.15 }, "TOP SPEED 400+ SPEC LOADED"));
  const btnPtAttack = document.getElementById("btn-pt-attack");
  if (btnPtAttack) btnPtAttack.addEventListener("click", () => setProPreset({ finalDrive: 0.98, aeroDownforce: 1.0, tireGripBias: 0.30, rideHeight: -0.04, brakeBias: 1.25 }, "APEX TIME ATTACK SPEC LOADED"));
  const btnPtReset = document.getElementById("btn-pt-reset");
  if (btnPtReset) btnPtReset.addEventListener("click", () => setProPreset({ finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 }, "STOCK FACTORY TUNE RESTORED"));

  const inputPlate = document.getElementById("input-plate");
  if (inputPlate) {
    inputPlate.addEventListener("input", () => {
      const clean = inputPlate.value.toUpperCase().replace(/[^A-Z0-9 \-]/g, "").slice(0, 8);
      profile.paintStudio.plateText = clean || "HORIZON";
      const prev = document.getElementById("plate-preview-text");
      if (prev) prev.textContent = profile.paintStudio.plateText;
      saveProfile();
    });
  }

  if (btnTrans) {
    btnTrans.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleTransmission();
    });
  }
  refreshTransmissionUi();
  const btnSpinWheel = document.getElementById("btn-spin-wheel");
  if (btnSpinWheel) {
    btnSpinWheel.addEventListener("click", () => triggerWheelspin());
  }
  if (btnRadio) {
    btnRadio.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cycleHorizonRadio();
    });
  }
  if (btnMap) {
    btnMap.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleMapModal();
    });
  }
  const btnCloseMap = document.getElementById("btn-close-map");
  if (btnCloseMap) btnCloseMap.addEventListener("click", () => toggleMapModal(false));
  if (btnPlaylist) {
    btnPlaylist.addEventListener("click", (e) => {
      e.currentTarget.blur();
      togglePlaylistModal();
    });
  }
  const btnClosePlaylist = document.getElementById("btn-close-playlist");
  if (btnClosePlaylist) btnClosePlaylist.addEventListener("click", () => togglePlaylistModal(false));
  const btnPlT1 = document.getElementById("btn-pl-tier1");
  if (btnPlT1) btnPlT1.addEventListener("click", () => claimPlaylistMilestone(1));
  const btnPlT2 = document.getElementById("btn-pl-tier2");
  if (btnPlT2) btnPlT2.addEventListener("click", () => claimPlaylistMilestone(2));
  const btnLaunchArcade = document.getElementById("btn-launch-arcade");
  if (btnLaunchArcade) btnLaunchArcade.addEventListener("click", () => startHorizonArcade(true));
  const btnLaunchElim = document.getElementById("btn-launch-eliminator");
  if (btnLaunchElim) btnLaunchElim.addEventListener("click", () => startEliminator(true));
  const btnTriggerSkillSong = document.getElementById("btn-trigger-skillsong");
  if (btnTriggerSkillSong) btnTriggerSkillSong.addEventListener("click", () => triggerSkillSong());
  document.getElementById("btn-rewind").addEventListener("click", (e) => {
    e.currentTarget.blur();
    doRewind();
  });
  document.getElementById("btn-photo").addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (mode === "playing") setMode("photo");
  });
  document.getElementById("btn-tel").addEventListener("click", (e) => {
    e.currentTarget.blur();
    toggleTelemetry();
  });
  document.getElementById("btn-board").addEventListener("click", (e) => {
    e.currentTarget.blur();
    toggleBoardModal();
  });
  document.getElementById("btn-close-board").addEventListener("click", () => toggleBoardModal(false));
  document.getElementById("btn-photo-snap").addEventListener("click", snapPhoto);
  document.getElementById("btn-photo-exit").addEventListener("click", () => setMode("playing"));

  document.querySelectorAll("#photo-filters .filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      photoCam.filterMode = Number(btn.dataset.filter || 0);
      document.querySelectorAll("#photo-filters .filter-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (mode !== "photo") return;
    photoCam.dragging = true;
    photoCam.lastX = e.clientX;
    photoCam.lastY = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (mode !== "photo" || !photoCam.dragging) return;
    const dx = e.clientX - photoCam.lastX;
    const dy = e.clientY - photoCam.lastY;
    photoCam.lastX = e.clientX;
    photoCam.lastY = e.clientY;
    photoCam.yaw -= dx * 0.008;
    photoCam.pitch = Math.max(0.05, Math.min(1.1, photoCam.pitch + dy * 0.006));
  });
  window.addEventListener("pointerup", () => { photoCam.dragging = false; });
  canvas.addEventListener("wheel", (e) => {
    if (mode !== "photo") return;
    photoCam.dist = Math.max(4.5, Math.min(18.0, photoCam.dist + e.deltaY * 0.01));
  }, { passive: true });

  document.getElementById("btn-env").addEventListener("click", (e) => {
    cycleEnvironment();
    e.currentTarget.blur();
  });
  if (btnQual) {
    btnQual.addEventListener("click", (e) => {
      cycleQuality();
      e.currentTarget.blur();
    });
  }
  if (selectQual) {
    selectQual.addEventListener("change", () => {
      setGraphicsPreset(selectQual.value);
    });
  }
  document.getElementById("btn-cam").addEventListener("click", (e) => {
    cycleCamera();
    e.currentTarget.blur();
  });
  document.getElementById("btn-audio").addEventListener("click", (e) => {
    const active = audio.toggle();
    e.currentTarget.textContent = active ? "Mute" : "Audio";
    e.currentTarget.blur();
  });
  document.getElementById("btn-pause").addEventListener("click", (e) => {
    setMode(mode === "paused" ? "playing" : "paused");
    e.currentTarget.blur();
  });

  document.getElementById("btn-resume").addEventListener("click", () => setMode("playing"));
  document.getElementById("btn-restart").addEventListener("click", restartGrid);
  document.getElementById("btn-to-title").addEventListener("click", () => setMode("title"));
  document.getElementById("btn-race-again").addEventListener("click", () => startSession(true, true));
  document.getElementById("btn-fin-title").addEventListener("click", () => setMode("title"));

  document.getElementById("btn-script").addEventListener("click", openScriptModal);
  document.getElementById("btn-title-script").addEventListener("click", openScriptModal);
  document.getElementById("btn-pause-script").addEventListener("click", openScriptModal);
  document.getElementById("btn-close-script").addEventListener("click", closeScriptModal);

  if (btnMenu) {
    btnMenu.addEventListener("click", (e) => {
      e.currentTarget.blur();
      setHorizonMenuOpen(!isHorizonMenuOpen());
    });
  }
  if (btnCloseMenu) {
    btnCloseMenu.addEventListener("click", (e) => {
      e.currentTarget.blur();
      setHorizonMenuOpen(false);
    });
  }
  if (horizonMenuBackdrop) {
    horizonMenuBackdrop.addEventListener("click", () => setHorizonMenuOpen(false));
  }
  [
    "btn-race",
    "btn-duel",
    "btn-map",
    "btn-playlist",
    "btn-shop",
    "btn-accolades",
    "btn-board",
    "btn-rewind",
    "btn-photo",
    "btn-script",
    "btn-pause",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("click", () => setHorizonMenuOpen(false));
    }
  });

  document.getElementById("btn-copy-script").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!scriptText) return;
    try {
      await navigator.clipboard.writeText(scriptText);
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = "Copy main.py"; }, 1800);
    } catch {
      btn.textContent = "Select & Copy";
    }
  });

  window.addEventListener("keydown", (e) => {
    if (document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT")) return;
    if (!scriptModal.classList.contains("hidden")) {
      if (e.code === "Escape") closeScriptModal();
      return;
    }
    if (!boardModal.classList.contains("hidden")) {
      if (e.code === "Escape" || e.code === "Tab") {
        e.preventDefault();
        toggleBoardModal(false);
      }
      return;
    }
    if (!accoladesModal.classList.contains("hidden")) {
      if (e.code === "Escape" || e.code === "KeyH") {
        e.preventDefault();
        toggleAccoladesModal(false);
      }
      return;
    }
    if (shopModal && !shopModal.classList.contains("hidden")) {
      if (e.code === "Escape" || e.code === "KeyU") {
        e.preventDefault();
        toggleShopModal(false);
        return;
      }
      if (e.code === "KeyB") {
        e.preventDefault();
        triggerWheelspin();
        return;
      }
      return;
    }
    if (mapModal && !mapModal.classList.contains("hidden")) {
      if (e.code === "Escape" || e.code === "KeyX") {
        e.preventDefault();
        toggleMapModal(false);
      }
      return;
    }
    if (playlistModal && !playlistModal.classList.contains("hidden")) {
      if (e.code === "Escape" || e.code === "KeyF") {
        e.preventDefault();
        togglePlaylistModal(false);
      }
      return;
    }
    if (mode === "photo") {
      if (e.code === "Escape" || e.code === "KeyP") {
        setMode("playing");
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        snapPhoto();
        return;
      }
      keys.add(e.code);
      return;
    }
    if (singleplayerModal && !singleplayerModal.classList.contains("hidden")) {
      if (e.code === "Escape") singleplayerModal.classList.add("hidden");
      return;
    }
    if (multiplayerModal && !multiplayerModal.classList.contains("hidden")) {
      if (e.code === "Escape") multiplayerModal.classList.add("hidden");
      return;
    }
    if (settingsModal && !settingsModal.classList.contains("hidden")) {
      if (e.code === "Escape") settingsModal.classList.add("hidden");
      return;
    }
    if (exitModal && !exitModal.classList.contains("hidden")) {
      if (e.code === "Escape") exitModal.classList.add("hidden");
      return;
    }
    if (e.code === "Escape") {
      if (isHorizonMenuOpen()) { setHorizonMenuOpen(false); return; }
      if (mode === "playing") { setMode("paused"); return; }
      if (mode === "paused") { setMode("playing"); return; }
    }
    if (e.code === "KeyU" && (mode === "playing" || mode === "title")) {
      e.preventDefault();
      toggleShopModal(true);
      return;
    }
    if (e.code === "KeyB" && (mode === "playing" || mode === "title")) {
      e.preventDefault();
      toggleShopModal(true);
      triggerWheelspin();
      return;
    }
    if (e.code === "KeyP" && mode === "playing") {
      setMode("photo");
      return;
    }
    if (mode === "title" && (e.code === "Enter" || e.code === "Space")) {
      e.preventDefault();
      openSinglePlayerModal();
      return;
    }
    if (mode === "playing" && e.code === "Tab") {
      e.preventDefault();
      toggleBoardModal(true);
      return;
    }
    keys.add(e.code);
    if (mode === "playing") {
      if (e.code === "KeyX") toggleMapModal();
      if (e.code === "KeyF") togglePlaylistModal();
      if (e.code === "KeyG") toggleRacingLine();
      if (e.code === "KeyV") triggerHeadToHeadDuel();
      if (e.code === "KeyH") toggleAccoladesModal();
      if (e.code === "KeyK") {
        if (e.shiftKey) triggerSkillSong();
        else cycleHorizonRadio();
      }
      if (e.code === "KeyJ") startHorizonArcade(true);
      if (e.code === "KeyN") toggleUnderglowQuick();
      if (e.code === "KeyI") toggleTelemetry();
      if (e.code === "KeyQ") cycleQuality();
      if (e.code === "KeyC") cycleCamera();
      if (e.code === "KeyT") cycleEnvironment();
      if (e.code === "KeyM") toggleTransmission();
      if (e.code === "KeyL") triggerHorn();
      if (e.code === "KeyE" && e.shiftKey) {
        e.preventDefault();
        startEliminator(true);
        return;
      }
      if (e.code === "KeyE" || e.code === "BracketRight") {
        if (window.ApexPhysics.shiftManualGear(player, 1)) {
          audio.playShiftClick(true);
          if (player.speedKmh > 65 && (!player.spec || player.spec.audioProfile !== "ev")) {
            audio.playExhaustPop();
            engine.spawnExhaustFlame(player);
          }
        }
      }
      if (e.code === "KeyZ" || e.code === "BracketLeft") {
        if (window.ApexPhysics.shiftManualGear(player, -1)) {
          audio.playShiftClick(false);
        }
      }
      if (e.code === "KeyY" || e.code === "Backspace") doRewind();
      if (e.code === "KeyR") {
        if (net.isConnected()) net.startRace();
        beginCountdown(Date.now() + 3100);
      }
      if (e.code === "KeyO") {
        const active = audio.toggle();
        document.getElementById("btn-audio").textContent = active ? "Mute" : "Audio";
      }
      if (EMOTE_KEYS[e.code]) {
        const [key, label] = EMOTE_KEYS[e.code];
        const callsign = document.getElementById("input-callsign").value.trim() || "APEX-01";
        showEmoteToast(callsign, label);
        net.sendEmote(key);
      }
    }
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => {
    keys.clear();
    activeTouchPointers.clear();
    clearTouchInputs();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      keys.clear();
      activeTouchPointers.clear();
      clearTouchInputs();
    }
  });

  function bindTouch(id, prop) {
    // Kept unused legacy helper clean; replaced below by multi-touch cockpit controller
  }

  // Multi-Touch Mobile Racing Cockpit Controller (Slide Paddles / Virtual Steering Wheel + Analog Pedals + Action Pods)
  const touchPadEl = document.getElementById("touch-pad");
  const touchSteerPad = document.getElementById("touch-steer-pad");
  const touchWheelZone = document.getElementById("touch-wheel-zone");
  const touchWheelSvg = document.getElementById("touch-wheel-svg");
  const touchSteerNeedle = document.getElementById("touch-steer-needle");
  const touchLeftPaddle = document.getElementById("t-left");
  const touchRightPaddle = document.getElementById("t-right");
  const touchGasBtn = document.getElementById("t-gas");
  const touchGasFill = document.getElementById("t-gas-fill");
  const touchBrakeBtn = document.getElementById("t-brake");
  const touchDriftBtn = document.getElementById("t-drift");
  const touchNitroBtn = document.getElementById("t-nitro");
  const touchSteerStyleBtn = document.getElementById("t-steer-style");
  const touchAutoGasBtn = document.getElementById("t-autogas");

  let touchAutoDetected = Boolean(
    (typeof window !== "undefined" && window.matchMedia && (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches)) ||
    new URLSearchParams(location.search).get("touch") === "1"
  );

  function isTouchHudActive() {
    if (profile.touchMode === "on") return true;
    if (profile.touchMode === "off") return false;
    return touchAutoDetected;
  }

  function syncTouchUi() {
    const active = isTouchHudActive();
    document.body.classList.toggle("touch-hud-active", active);
    if (btnTouch) {
      btnTouch.classList.toggle("active", active);
      btnTouch.textContent = "TOUCH";
      btnTouch.setAttribute("aria-pressed", String(active));
    }
    if (btnSettingsTouch) {
      btnSettingsTouch.textContent = profile.touchMode === "on"
        ? "Touch Controls: On"
        : profile.touchMode === "off"
          ? "Touch Controls: Off"
          : "Touch Controls: Auto";
    }
    if (touchModeSegmented) {
      const curMode = profile.touchMode === "on" || profile.touchMode === "off" ? profile.touchMode : "auto";
      touchModeSegmented.querySelectorAll("[data-touch-mode]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.touchMode === curMode);
      });
    }
    const isWheel = profile.touchSteerStyle === "wheel";
    if (touchSteerPad) touchSteerPad.classList.toggle("hidden", isWheel);
    if (touchWheelZone) touchWheelZone.classList.toggle("hidden", !isWheel);
    if (touchSteerStyleBtn) touchSteerStyleBtn.textContent = isWheel ? "WHEEL" : "PADDLES";
    if (touchAutoGasBtn) {
      touchAutoGasBtn.textContent = "AUTO-GAS";
      touchAutoGasBtn.classList.toggle("active", Boolean(profile.touchAutoGas));
    }
  }

  function refreshTouchVisuals() {
    const sx = touch.steerAxis;
    if (touchSteerNeedle) {
      touchSteerNeedle.style.left = `${(50 + sx * 42).toFixed(1)}%`;
    }
    if (touchLeftPaddle) touchLeftPaddle.classList.toggle("active", sx < -0.12);
    if (touchRightPaddle) touchRightPaddle.classList.toggle("active", sx > 0.12);
    if (touchWheelSvg) {
      touchWheelSvg.style.transform = `rotate(${(sx * 125).toFixed(1)}deg)`;
    }
    if (touchWheelZone) {
      touchWheelZone.setAttribute("aria-valuenow", String(Math.round(sx * 100)));
    }
    if (touchGasBtn) touchGasBtn.classList.toggle("active", touch.throttle > 0.05);
    if (touchGasFill) touchGasFill.style.height = `${Math.round(touch.throttle * 100)}%`;
    if (touchBrakeBtn) touchBrakeBtn.classList.toggle("active", touch.brake > 0.05);
    if (touchDriftBtn) touchDriftBtn.classList.toggle("active", touch.drift);
    if (touchNitroBtn) touchNitroBtn.classList.toggle("active", touch.nitro);
  }

  function clearTouchInputs() {
    touch.steerAxis = 0;
    touch.throttle = 0;
    touch.brake = 0;
    touch.drift = false;
    touch.nitro = false;
    refreshTouchVisuals();
  }

  const activeTouchPointers = new Map();

  function recomputeTouchFromPointers() {
    let steerSum = 0;
    let steerCount = 0;
    let maxGas = 0;
    let maxBrake = 0;
    let driftOn = false;
    let nitroOn = false;
    for (const p of activeTouchPointers.values()) {
      if (p.role === "steer") {
        steerSum += p.val;
        steerCount += 1;
      } else if (p.role === "gas") {
        maxGas = Math.max(maxGas, p.val);
      } else if (p.role === "brake") {
        maxBrake = Math.max(maxBrake, p.val);
      } else if (p.role === "drift") {
        driftOn = true;
      } else if (p.role === "nitro") {
        nitroOn = true;
      }
    }
    touch.steerAxis = steerCount > 0 ? Math.max(-1, Math.min(1, steerSum / steerCount)) : 0;
    touch.throttle = maxGas;
    touch.brake = maxBrake;
    touch.drift = driftOn;
    touch.nitro = nitroOn;
    refreshTouchVisuals();
  }

  function evalSteerAxisFromEvent(zoneEl, clientX) {
    const rect = zoneEl.getBoundingClientRect();
    const norm = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    // Slight deadzone around exact dead-center (6%) and snappy curve toward edges
    const absN = Math.abs(norm);
    if (absN < 0.06) return 0;
    const mag = Math.min(1, (absN - 0.06) / 0.78);
    return Math.sign(norm) * mag;
  }

  function evalPedalLevelFromEvent(btnEl, clientY) {
    const rect = btnEl.getBoundingClientRect();
    // Bottom edge = 0.45, upper 55% of pedal = instant full 1.0 throttle/brake for crisp response
    const fromBottom = (rect.bottom - clientY) / Math.max(1, rect.height);
    return Math.max(0.45, Math.min(1, fromBottom / 0.55));
  }

  function bindZonePointer(el, role, evalFn) {
    if (!el) return;
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (e.pointerType === "touch" && !touchAutoDetected) {
        touchAutoDetected = true;
        syncTouchUi();
      }
      if (typeof el.setPointerCapture === "function") {
        try { el.setPointerCapture(e.pointerId); } catch {}
      }
      activeTouchPointers.set(e.pointerId, { role, val: evalFn(el, e) });
      recomputeTouchFromPointers();
    });
    el.addEventListener("pointermove", (e) => {
      const entry = activeTouchPointers.get(e.pointerId);
      if (!entry || entry.role !== role) return;
      entry.val = evalFn(el, e);
      recomputeTouchFromPointers();
    });
    const endPointer = (e) => {
      if (activeTouchPointers.delete(e.pointerId)) {
        recomputeTouchFromPointers();
      }
    };
    el.addEventListener("pointerup", endPointer);
    el.addEventListener("pointercancel", endPointer);
    el.addEventListener("lostpointercapture", endPointer);
  }

  bindZonePointer(touchSteerPad, "steer", (el, e) => evalSteerAxisFromEvent(el, e.clientX));
  bindZonePointer(touchWheelZone, "steer", (el, e) => evalSteerAxisFromEvent(el, e.clientX));
  bindZonePointer(touchGasBtn, "gas", (el, e) => evalPedalLevelFromEvent(el, e.clientY));
  bindZonePointer(touchBrakeBtn, "brake", (el, e) => evalPedalLevelFromEvent(el, e.clientY));
  bindZonePointer(touchDriftBtn, "drift", () => 1);
  bindZonePointer(touchNitroBtn, "nitro", () => 1);

  if (touchPadEl) {
    touchPadEl.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  window.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" && !touchAutoDetected) {
      touchAutoDetected = true;
      syncTouchUi();
    }
  }, { passive: true });

  if (btnTouch) {
    btnTouch.addEventListener("click", (e) => {
      e.currentTarget.blur();
      const next = isTouchHudActive() ? "off" : "on";
      profile.touchMode = next;
      if (next === "off") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      saveProfile();
      syncTouchUi();
      showProfileToast("TOUCH CONTROLS", next === "on" ? "MOBILE TOUCH COCKPIT ENABLED" : "MOBILE TOUCH COCKPIT HIDDEN");
    });
  }

  if (touchSteerStyleBtn) {
    touchSteerStyleBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      profile.touchSteerStyle = profile.touchSteerStyle === "wheel" ? "arrows" : "wheel";
      saveProfile();
      syncTouchUi();
    });
  }

  if (touchAutoGasBtn) {
    touchAutoGasBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      profile.touchAutoGas = !profile.touchAutoGas;
      saveProfile();
      syncTouchUi();
    });
  }

  syncTouchUi();

  function updateHud(remotes, ghostPose) {
    const standing = computeLiveStanding(remotes);
    const isFreeRoam = Boolean(player.unlimitedLaps && (!mpElim || !mpElim.active) && (!eliminator || !eliminator.active));
    if (isFreeRoam) {
      hudPos.textContent = "FR";
      if (hudPosTotal) hudPosTotal.textContent = "";
      hudLap.textContent = `LAP ${player.lap}`;
    } else if (mpElim && mpElim.active) {
      hudPos.textContent = String(standing.pos);
      if (hudPosTotal) hudPosTotal.textContent = `/${standing.total}`;
      hudLap.textContent = `LAP ${player.lap}`;
    } else {
      hudPos.textContent = standing.total <= 1 ? "1" : String(standing.pos);
      if (hudPosTotal) hudPosTotal.textContent = standing.total <= 1 ? "SOLO" : `/${standing.total}`;
      hudLap.textContent = `${player.lap}/${player.maxLaps}`;
    }
    hudTimer.textContent = formatRaceTime(player.raceTime);
    hudSpeed.textContent = String(Math.round(player.speedKmh));
    hudGear.textContent = player.gear === -1 ? "R" : String(player.gear);

    if (player.sectorDeltaFlash > 0) {
      hudSector.textContent = player.sectorDeltaText;
      hudSector.classList.remove("hidden");
      hudSector.classList.toggle("slow", !player.sectorDeltaGood);
    } else {
      hudSector.classList.add("hidden");
    }

    const rpmFrac = Math.max(0, Math.min(1, (player.rpm - 900) / 8100));
    tachArc.setAttribute("stroke-dashoffset", String((284 * (1 - rpmFrac)).toFixed(1)));
    tachArc.setAttribute("stroke", rpmFrac > 0.86 ? "#ef4444" : rpmFrac > 0.72 ? "#fbbf24" : "#22d3ee");
    if (tachGearBox) {
      const redlineShift = player.transmission === "manual" && rpmFrac > 0.88 && player.gear < 6;
      tachGearBox.setAttribute("stroke", redlineShift ? "#ef4444" : player.launchArmed ? "#34d399" : "#22d3ee");
      tachGearBox.setAttribute("fill", redlineShift ? "rgba(239,68,68,0.28)" : player.launchArmed ? "rgba(52,211,153,0.22)" : "rgba(34,211,238,0.16)");
    }
    if (hudLaunch) {
      if (player.launchArmed) {
        hudLaunch.textContent = "LAUNCH CONTROL ARMED";
        hudLaunch.classList.remove("hidden", "boost");
      } else if (player.launchFlash > 0) {
        hudLaunch.textContent = "LAUNCH BOOST +28%";
        hudLaunch.classList.remove("hidden");
        hudLaunch.classList.add("boost");
      } else {
        hudLaunch.classList.add("hidden");
      }
    }
    hudNitro.style.width = `${player.nitro.toFixed(1)}%`;
    hudDraft.classList.toggle("hidden", player.draftFactor < 0.25);

    if (hudSkillLabel && hudSkillPts && hudSkillStars) {
      if (player.skillBrokenFlash > 0) {
        hudSkillLabel.textContent = "CHAIN BROKEN";
        hudSkillPts.textContent = "0 PTS";
        hudSkillStars.textContent = "☆☆☆";
        hudSkill.classList.remove("active");
        hudSkill.classList.add("broken");
      } else if (player.inDriftZone && track.driftZone) {
        const dzPts = Math.round(player.driftZonePoints);
        const t = track.driftZone.targets || [900, 2200, 4000];
        const stars = dzPts >= t[2] ? 3 : dzPts >= t[1] ? 2 : dzPts >= t[0] ? 1 : 0;
        hudSkillLabel.textContent = "DRIFT";
        hudSkillPts.textContent = `${dzPts.toLocaleString()} PTS`;
        hudSkillStars.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
        hudSkill.classList.remove("broken");
        hudSkill.classList.add("active");
      } else if (player.activeSkillPoints > 15) {
        const chainTotal = Math.round(player.activeSkillPoints * player.skillMultiplier);
        const stars = chainTotal >= 2500 ? 3 : chainTotal >= 1000 ? 2 : chainTotal >= 250 ? 1 : 0;
        hudSkillLabel.textContent = `${player.skillLabel || "DRIFT"} ×${player.skillMultiplier.toFixed(1)}`;
        hudSkillPts.textContent = `${Math.round(player.activeSkillPoints).toLocaleString()} PTS`;
        hudSkillStars.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
        hudSkill.classList.remove("broken");
        hudSkill.classList.add("active");
      } else {
        hudSkillLabel.textContent = "DRIFT";
        hudSkillPts.textContent = "0 PTS";
        hudSkillStars.textContent = "☆☆☆";
        hudSkill.classList.remove("active", "broken");
      }
    }
    hudSkillBank.textContent = `${Math.round(player.skillScore).toLocaleString()} PTS`;

    rewindBanner.classList.toggle("hidden", player.rewindingFlash <= 0);

    if (player.speedTrapFlash > 0) {
      trapBanner.classList.remove("hidden");
      trapSpeedEl.textContent = `${player.speedTrapBannerKmh} KM/H`;
      trapStarsEl.textContent = "★".repeat(player.speedTrapStars) + "☆".repeat(3 - player.speedTrapStars);
    } else {
      trapBanner.classList.add("hidden");
    }

    if (player.inDriftZone && track.driftZone) {
      const pts = Math.round(player.driftZonePoints);
      const t = track.driftZone.targets || [900, 2200, 4000];
      const stars = pts >= t[2] ? 3 : pts >= t[1] ? 2 : pts >= t[0] ? 1 : 0;
      dzKickerEl.textContent = "DRIFT ZONE ACTIVE";
      dzPointsEl.textContent = `${pts} PTS`;
      dzStarsEl.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
      dzBanner.classList.remove("hidden");
    } else if (player.driftZoneFlash > 0) {
      dzKickerEl.textContent = "DRIFT ZONE COMPLETE";
      dzPointsEl.textContent = `${player.driftZoneResultPts} PTS`;
      dzStarsEl.textContent = "★".repeat(player.driftZoneResultStars) + "☆".repeat(3 - player.driftZoneResultStars);
      dzBanner.classList.remove("hidden");
    } else {
      dzBanner.classList.add("hidden");
    }

    if (player.airborne && player.jumpDistM > 3) {
      jumpKickerEl.textContent = "AIRBORNE";
      jumpDistEl.textContent = `${player.jumpDistM.toFixed(1)} M`;
      jumpStarsEl.textContent = "▲▲▲";
      jumpBanner.classList.remove("hidden");
    } else if (player.jumpFlash > 0) {
      jumpKickerEl.textContent = "DANGER SIGN";
      jumpDistEl.textContent = `${player.jumpResultM.toFixed(1)} M`;
      jumpStarsEl.textContent = "★".repeat(player.jumpResultStars) + "☆".repeat(3 - player.jumpResultStars);
      jumpBanner.classList.remove("hidden");
    } else {
      jumpBanner.classList.add("hidden");
    }

    if (player.boardFlash > 0) {
      boardBannerText.textContent = player.boardBannerText;
      boardBanner.classList.remove("hidden");
    } else {
      boardBanner.classList.add("hidden");
    }

    if (player.inSpeedZone && track.speedZone) {
      const avg = Math.round(player.speedZoneAvgKmh || player.speedKmh);
      const t = track.speedZone.targets || [130, 175, 220];
      const stars = avg >= t[2] ? 3 : avg >= t[1] ? 2 : avg >= t[0] ? 1 : 0;
      szKickerEl.textContent = `${(track.speedZone.name || "SPEED ZONE").toUpperCase()} · AVG`;
      szAvgEl.textContent = `${avg} KM/H`;
      szStarsEl.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
      szBanner.classList.remove("hidden");
    } else if (player.speedZoneFlash > 0) {
      szKickerEl.textContent = "SPEED ZONE COMPLETE";
      szAvgEl.textContent = `${player.speedZoneResultKmh} KM/H AVG`;
      szStarsEl.textContent = "★".repeat(player.speedZoneResultStars) + "☆".repeat(3 - player.speedZoneResultStars);
      szBanner.classList.remove("hidden");
    } else {
      szBanner.classList.add("hidden");
    }

    if (duel && duel.active) {
      duelKickerEl.textContent = "HEAD-TO-HEAD";
      duelTargetEl.textContent = `VS ${duel.rivalName.toUpperCase()}`;
      duelDistEl.textContent = `${Math.round(duel.remainingM)} M`;
      const gap = Math.round(duel.gapM);
      duelGapEl.textContent = gap >= 0 ? `+${gap} M AHEAD` : `${gap} M BEHIND`;
      duelGapEl.classList.toggle("behind", gap < 0);
      duelBanner.classList.remove("hidden");
    } else if (duelResultFlash > 0) {
      duelKickerEl.textContent = duelResultWon ? "DUEL VICTORY" : "DUEL LOST";
      duelTargetEl.textContent = duelResultText;
      duelDistEl.textContent = duelResultWon ? "+5,000 CR" : "+750 CR";
      duelGapEl.textContent = duelResultWon ? "+1,200 XP" : "+250 XP";
      duelGapEl.classList.toggle("behind", !duelResultWon);
      duelBanner.classList.remove("hidden");
    } else {
      duelBanner.classList.add("hidden");
    }

    // Session 12 — Horizon Arcade Live & Skill Song Fever HUD Banners
    if (arcadeBanner) {
      if (arcade && arcade.active) {
        const sec = Math.ceil(arcade.timeLeft);
        const mm = String(Math.floor(sec / 60)).padStart(2, "0");
        const ss = String(sec % 60).padStart(2, "0");
        const pct = Math.min(100, Math.round((arcade.progress / Math.max(1, arcade.target)) * 100));
        if (arcadeKickerEl) arcadeKickerEl.textContent = `HORIZON ARCADE · ROUND ${arcade.round}/3`;
        if (arcadeTimerEl) arcadeTimerEl.textContent = `${mm}:${ss}`;
        if (arcadeTitleEl) arcadeTitleEl.textContent = arcade.title;
        if (arcadeDescEl) arcadeDescEl.textContent = arcade.desc;
        if (arcadeBarFillEl) arcadeBarFillEl.style.width = `${pct}%`;
        if (arcadePtsEl) arcadePtsEl.textContent = `${Math.round(arcade.progress).toLocaleString()} / ${arcade.target.toLocaleString()} ${arcade.unit}`;
        arcadeBanner.classList.remove("hidden");
      } else {
        arcadeBanner.classList.add("hidden");
      }
    }
    // Session 13 — The Eliminator Knockout Showdown Banner
    if (eliminatorBanner) {
      if (eliminator && eliminator.active) {
        const sec = Math.ceil(eliminator.timeLeft);
        const mm = String(Math.floor(sec / 60)).padStart(2, "0");
        const ss = String(sec % 60).padStart(2, "0");
        const pct = Math.min(100, Math.round((eliminator.progress / Math.max(1, eliminator.target)) * 100));
        if (elimKickerEl) elimKickerEl.textContent = `THE ELIMINATOR · ROUND ${eliminator.round}/3`;
        if (elimTimerEl) elimTimerEl.textContent = `${mm}:${ss}`;
        if (elimTitleEl) elimTitleEl.textContent = eliminator.title;
        if (elimDescEl) elimDescEl.textContent = eliminator.desc;
        if (elimBarFillEl) elimBarFillEl.style.width = `${pct}%`;
        if (elimMetaEl) {
          if (eliminator.round === 1) {
            elimMetaEl.textContent = `${eliminator.driversLeft} DRIVERS LEFT · ${eliminator.progress.toFixed(1)} / ${eliminator.target} SEC`;
          } else if (eliminator.round === 2) {
            const gStr = eliminator.gapM >= 0 ? `+${eliminator.gapM}M LEAD` : `${eliminator.gapM}M BEHIND`;
            elimMetaEl.textContent = `${eliminator.driversLeft} LEFT · VS ${eliminator.chaserName.toUpperCase()} (${gStr})`;
          } else {
            const gStr = eliminator.gapM >= 0 ? `+${eliminator.gapM}M` : `${eliminator.gapM}M`;
            elimMetaEl.textContent = `FINAL 1V1 · ${eliminator.remainingM}M TO GATE · GAP ${gStr}`;
          }
        }
        eliminatorBanner.classList.remove("hidden");
      } else {
        eliminatorBanner.classList.add("hidden");
      }
    }

    if (mpElimBanner) {
      if (mpElim && mpElim.active) {
        const remMs = Math.max(0, mpElim.nextElimMs - Date.now());
        const remSec = remMs / 1000;
        const pct = Math.max(0, Math.min(100, (remMs / Math.max(1000, mpElim.intervalMs)) * 100));
        if (mpElimAliveEl) mpElimAliveEl.textContent = `${standing.total}/${mpElim.totalRacers} Active`;
        if (mpElimCountdownEl) mpElimCountdownEl.textContent = `${remSec.toFixed(1)}s`;
        if (mpElimBarEl) mpElimBarEl.style.width = `${pct.toFixed(1)}%`;
        const danger = standing.isLast;
        mpElimBanner.classList.toggle("danger", danger);
        if (mpElimStatusEl) {
          mpElimStatusEl.textContent = danger
            ? `IN DANGER · LAST PLACE (P${standing.pos}/${standing.total})`
            : `SAFE · P${standing.pos} OF ${standing.total}`;
        }
        if (mpElimLastEl) {
          mpElimLastEl.textContent = danger
            ? "Pass a racer before 0.0s or you are eliminated!"
            : standing.lastEntry
              ? `At risk: ${standing.lastEntry.name}`
              : "Last place knocked out at 0.0s";
        }
        mpElimBanner.classList.remove("hidden");
      } else {
        mpElimBanner.classList.add("hidden");
        mpElimBanner.classList.remove("danger");
      }
    }

    if (skillSongBanner) {
      if ((player.skillSongTimer || 0) > 0) {
        if (skillSongTextEl) skillSongTextEl.textContent = `SKILL SONG ×2 FEVER · ${Math.ceil(player.skillSongTimer)}s`;
        skillSongBanner.classList.remove("hidden");
      } else {
        skillSongBanner.classList.add("hidden");
      }
    }

    if (driftTrialBanner) {
      if (driftTrial && driftTrial.active) {
        const sec = Math.max(0, Math.ceil(driftTrial.timeLeft));
        const mm = String(Math.floor(sec / 60)).padStart(2, "0");
        const ss = String(sec % 60).padStart(2, "0");
        const pts = Math.round(driftTrial.score);
        const t = driftTrial.targets || [2000, 4000, 6000];
        const stars = pts >= t[2] ? 3 : pts >= t[1] ? 2 : pts >= t[0] ? 1 : 0;
        const pct = Math.min(100, Math.round((pts / Math.max(1, driftTrial.target)) * 100));
        if (dtTimerEl) dtTimerEl.textContent = `${mm}:${ss}`;
        if (dtPtsEl) dtPtsEl.textContent = `${pts.toLocaleString()} / ${driftTrial.target.toLocaleString()} PTS`;
        if (dtStarsEl) dtStarsEl.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
        if (dtBarFill) dtBarFill.style.width = `${pct}%`;
        driftTrialBanner.classList.remove("hidden");
      } else {
        driftTrialBanner.classList.add("hidden");
      }
    }

    if (telemetryOpen) {
      const gx = Math.max(-22, Math.min(22, player.gLat * 11));
      const gy = Math.max(-22, Math.min(22, -player.gLong * 11));
      telGdot.setAttribute("cx", (30 + gx).toFixed(1));
      telGdot.setAttribute("cy", (30 + gy).toFixed(1));
      telGval.textContent = `${Math.hypot(player.gLat, player.gLong).toFixed(1)}G`;
      for (let i = 0; i < 4; i++) {
        const slip = player.tireSlip[i] || 0;
        const bar = telTires[i];
        if (!bar) continue;
        bar.style.width = `${Math.max(8, Math.round(slip * 100))}%`;
        bar.style.background = slip > 0.72 ? "#ef4444" : slip > 0.42 ? "#f59e0b" : "#34d399";
      }
      telDf.textContent = String(player.downforceKg || 0);
      telAlt.textContent = (player.altitudeAboveGround || 0).toFixed(1);
      const totalBoards = (track.bonusBoards && track.bonusBoards.length) || 5;
      telBoards.textContent = `${player.boardsSmashed}/${totalBoards}`;
    }

    const pm = track.worldToMinimap(player.x, player.z, 156);
    minimapPlayer.setAttribute("cx", pm.mx.toFixed(1));
    minimapPlayer.setAttribute("cy", pm.my.toFixed(1));

    if (minimapDuel) {
      if (duel && duel.active) {
        const dm = track.worldToMinimap(duel.finishX, duel.finishZ, 156);
        minimapDuel.setAttribute("cx", dm.mx.toFixed(1));
        minimapDuel.setAttribute("cy", dm.my.toFixed(1));
      } else if (eliminator && eliminator.active && eliminator.round === 3) {
        const em = track.worldToMinimap(eliminator.finishX, eliminator.finishZ, 156);
        minimapDuel.setAttribute("cx", em.mx.toFixed(1));
        minimapDuel.setAttribute("cy", em.my.toFixed(1));
      } else {
        minimapDuel.setAttribute("cx", "-20");
        minimapDuel.setAttribute("cy", "-20");
      }
    }

    if (minimapBoards && track.bonusBoards) {
      let bHtml = "";
      for (let i = 0; i < track.bonusBoards.length; i++) {
        const b = track.bonusBoards[i];
        if (b.smashed) continue;
        const bm = track.worldToMinimap(b.x, b.z, 156);
        bHtml += `<circle cx="${bm.mx.toFixed(1)}" cy="${bm.my.toFixed(1)}" r="2.6" fill="#ec4899" stroke="#ffffff" stroke-width="0.7" />`;
      }
      minimapBoards.innerHTML = bHtml;
    }

    if (ghostPose) {
      const gm = track.worldToMinimap(ghostPose.x, ghostPose.z, 156);
      minimapGhost.setAttribute("cx", gm.mx.toFixed(1));
      minimapGhost.setAttribute("cy", gm.my.toFixed(1));
    } else {
      minimapGhost.setAttribute("cx", "-20");
      minimapGhost.setAttribute("cy", "-20");
    }

    let trHtml = "";
    for (let i = 0; i < traffic.length; i++) {
      const tm = track.worldToMinimap(traffic[i].x, traffic[i].z, 156);
      trHtml += `<circle cx="${tm.mx.toFixed(1)}" cy="${tm.my.toFixed(1)}" r="2.2" fill="#94a3b8" />`;
    }
    minimapTraffic.innerHTML = trHtml;

    let dotsHtml = "";
    for (let i = 0; i < rivals.length; i++) {
      const rm = track.worldToMinimap(rivals[i].x, rivals[i].z, 156);
      dotsHtml += `<circle cx="${rm.mx.toFixed(1)}" cy="${rm.my.toFixed(1)}" r="3.4" fill="${rivals[i].livery}" />`;
    }
    for (let i = 0; i < remotes.length; i++) {
      const pm2 = track.worldToMinimap(remotes[i].x, remotes[i].z, 156);
      dotsHtml += `<circle cx="${pm2.mx.toFixed(1)}" cy="${pm2.my.toFixed(1)}" r="4" fill="#38bdf8" stroke="#fff" stroke-width="1" />`;
    }
    minimapRivals.innerHTML = dotsHtml;
  }

  if (new URLSearchParams(location.search).get("autostart") === "1") {
    startSession(true, false);
  } else {
    setMode("title");
  }

  let lastTs = performance.now();
  let netAccum = 0;
  let hudAccum = 0;

  function scheduleNext() {
    engine.afterDraw(loop);
  }

  function loop(now) {
    const rawDt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
    const dt = rawDt;
    lastTs = now;

    if (emoteFlashTimer > 0) {
      emoteFlashTimer = Math.max(0, emoteFlashTimer - dt);
      if (emoteFlashTimer <= 0) hudEmote.classList.add("hidden");
    }
    if (levelToastTimer > 0) {
      levelToastTimer = Math.max(0, levelToastTimer - dt);
      if (levelToastTimer <= 0 && levelToast) levelToast.classList.add("hidden");
    }
    if (radioToastTimer > 0) {
      radioToastTimer = Math.max(0, radioToastTimer - dt);
      if (radioToastTimer <= 0 && radioToast) radioToast.classList.add("hidden");
    }
    if (duelResultFlash > 0) {
      duelResultFlash = Math.max(0, duelResultFlash - dt);
    }

    const kbThrottle = (keys.has("KeyW") || keys.has("ArrowUp")) ? 1 : 0;
    const autoThrottle = (isTouchHudActive() && profile.touchAutoGas && touch.brake < 0.1 && !keys.has("KeyS") && !keys.has("ArrowDown")) ? 1 : 0;
    const kbBrake = (keys.has("KeyS") || keys.has("ArrowDown")) ? 1 : 0;
    const input = {
      throttle: Math.max(kbThrottle, touch.throttle, autoThrottle),
      brake: Math.max(kbBrake, touch.brake),
      left: keys.has("KeyA") || keys.has("ArrowLeft"),
      right: keys.has("KeyD") || keys.has("ArrowRight"),
      steerAxis: touch.steerAxis,
      handbrake: keys.has("Space") || touch.drift,
      nitro: keys.has("ShiftLeft") || keys.has("ShiftRight") || touch.nitro,
    };

    let gridLocked = false;
    if (mode === "playing" && countdownTargetMs > 0) {
      const remMs = countdownTargetMs - Date.now();
      if (remMs > 0) {
        gridLocked = true;
        const step = Math.ceil(remMs / 1000);
        if (step !== lastCountdownStep) {
          lastCountdownStep = step;
          audio.playCountdownBeep(false);
        }
        countdownBanner.textContent = String(step);
        countdownBanner.classList.remove("hidden", "go");
      } else if (remMs > -750) {
        if (lastCountdownStep !== 0) {
          lastCountdownStep = 0;
          audio.playCountdownBeep(true);
        }
        countdownBanner.textContent = "GO!";
        countdownBanner.classList.remove("hidden");
        countdownBanner.classList.add("go");
      } else {
        countdownTargetMs = 0;
        countdownBanner.classList.add("hidden");
      }
    } else {
      countdownBanner.classList.add("hidden");
    }

    const remotes = net.getInterpolatedRemotes();
    let ghostPose = null;
    if (mode === "playing") {
      const otherCars = rivals.concat(remotes);
      const substeps = Math.max(1, Math.min(4, Math.ceil(dt / 0.0167)));
      const subDt = dt / substeps;
      let ev = null;
      let trRes = { nearMissEarned: 0, collided: false };
      for (let sIdx = 0; sIdx < substeps; sIdx++) {
        const stepEv = window.ApexPhysics.stepPlayerVehicle(player, input, track, subDt, weather, gridLocked, otherCars);
        if (!ev) {
          ev = stepEv;
        } else {
          if (stepEv.speedTrapKmh > 0) ev.speedTrapKmh = stepEv.speedTrapKmh;
          if (stepEv.speedZoneAvgKmh > 0) {
            ev.speedZoneAvgKmh = stepEv.speedZoneAvgKmh;
            ev.speedZoneStars = stepEv.speedZoneStars;
          }
          if (stepEv.driftZonePts > 0) ev.driftZonePts = stepEv.driftZonePts;
          if (stepEv.lapCompletedSec > 0) ev.lapCompletedSec = stepEv.lapCompletedSec;
          if (stepEv.raceFinished) ev.raceFinished = true;
          if (stepEv.heavyImpact) ev.heavyImpact = true;
          if (stepEv.slipstreamPass) ev.slipstreamPass = true;
          if (stepEv.jumpLaunched) ev.jumpLaunched = true;
          if (stepEv.jumpLandedM > 0) ev.jumpLandedM = stepEv.jumpLandedM;
          if (stepEv.boardSmashed) ev.boardSmashed = stepEv.boardSmashed;
          if (stepEv.barnFindFound) ev.barnFindFound = stepEv.barnFindFound;
          if (stepEv.launchFired) ev.launchFired = true;
        }
        window.ApexPhysics.stepAiRivals(rivals, player, track, subDt, gridLocked, weather);
        const stepTr = window.ApexTraffic.stepTraffic(traffic, gridLocked ? null : player, track, subDt, weather);
        trRes.nearMissEarned += stepTr.nearMissEarned || 0;
        trRes.collided = trRes.collided || Boolean(stepTr.collided);
      }

      // Sync persistent Horizon odometer (total & rain km)
      const dKm = Math.max(0, (player.distanceKm || 0) - lastOdoKm);
      const dRainKm = Math.max(0, (player.rainDistanceKm || 0) - lastRainKm);
      lastOdoKm = player.distanceKm || 0;
      lastRainKm = player.rainDistanceKm || 0;
      if (dKm > 0) {
        profile.totalKm += dKm;
        profile.rainKm += dRainKm;
        if (Math.floor(profile.totalKm * 10) !== Math.floor((profile.totalKm - dKm) * 10)) {
          saveProfile();
          checkAccolades();
        }
      }

      // Step active Head-to-Head Rival Duel
      if (duel && duel.active) {
        const duelEv = window.ApexPhysics.stepHeadToHeadDuel(duel, player, rivals, track, dt);
        if (duelEv && duelEv.finished) {
          if (btnDuel) btnDuel.classList.remove("active");
          duelResultWon = Boolean(duelEv.won);
          duelResultText = duelResultWon ? `BEAT ${duel.rivalName.toUpperCase()}!` : `${duel.rivalName.toUpperCase()} WON`;
          duelResultFlash = 4.2;
          if (duelResultWon) {
            profile.duelsWon += 1;
            audio.playLevelUpFanfare();
            engine.spawnBurst(player.x, player.y + 0.6, player.z, [1.0, 0.84, 0.2], 24);
            awardProgress(1200, 5000);
          } else {
            audio.playSpeedZoneComplete();
            awardProgress(250, 750);
          }
          checkAccolades();
          net.submitResult({
            driver_level: profile.level,
            credits: profile.credits,
            skill_score: Math.round(player.skillScore),
          });
        }
      }

      if (trRes.nearMissEarned > 0) {
        window.ApexPhysics.addSkillPoints(player, trRes.nearMissEarned, "NEAR MISS");
      }
      if (trRes.collided) {
        player.cameraTrauma = Math.min(1, (player.cameraTrauma || 0) + 0.72);
        window.ApexPhysics.breakSkillChain(player);
        audio.playImpactThud();
      }
      if (ev.heavyImpact) audio.playImpactThud();
      if (ev.jumpLaunched) {
        audio.playJumpLaunch();
        engine.spawnBurst(player.x, player.y + 0.3, player.z, [1.0, 0.56, 0.14], 12);
      }
      if (ev.jumpLandedM > 0) {
        audio.playJumpLand();
        engine.spawnBurst(player.x, player.y + 0.25, player.z, [0.95, 0.78, 0.42], 16);
        profile.bestJump = Math.max(profile.bestJump, ev.jumpLandedM);
        profile.prStuntsCompleted = (profile.prStuntsCompleted || 0) + 1;
        const jStars = player.jumpResultStars || 0;
        awardProgress(250 + jStars * 150, 500 + jStars * 400);
        checkAccolades();
        net.submitResult({ best_jump_m: player.bestJumpM, skill_score: Math.round(player.skillScore), driver_level: profile.level, credits: profile.credits });
      }
      if (ev.boardSmashed) {
        audio.playBoardSmash();
        engine.spawnBurst(ev.boardSmashed.x, ev.boardSmashed.y, ev.boardSmashed.z, [0.98, 0.26, 0.78], 22);
        profile.boardsSmashed += 1;
        awardProgress(650, 1200);
        checkAccolades();
        net.submitResult({ boards_smashed: player.boardsSmashed, skill_score: Math.round(player.skillScore), driver_level: profile.level, credits: profile.credits });
      }
      if (ev.launchFired) {
        audio.playLaunchPop();
        engine.spawnExhaustFlame(player);
        engine.spawnBurst(player.x, player.y + 0.25, player.z, [1.0, 0.72, 0.22], 14);
      }
      if (ev.barnFindFound) {
        const bf = ev.barnFindFound;
        audio.playBarnFindFanfare();
        engine.spawnBurst(bf.x, bf.y + 1.8, bf.z, [1.0, 0.82, 0.18], 34);
        if (!profile.barnFindsFound[bf.id]) {
          profile.barnFindsFound[bf.id] = true;
          profile.wheelspins = (profile.wheelspins || 0) + 1;
          awardProgress(1500, bf.rewardCr || 4500, [
            "BARN FIND DISCOVERED",
            `${bf.relic.toUpperCase()} · +${(bf.rewardCr || 4500).toLocaleString()} CR · +1 WHEELSPIN`,
          ]);
        }
      }
      if (ev.speedTrapKmh > 0) {
        audio.playSpeedTrapChime();
        profile.bestTrap = Math.max(profile.bestTrap, ev.speedTrapKmh);
        profile.prStuntsCompleted = (profile.prStuntsCompleted || 0) + 1;
        const tStars = player.speedTrapStars || 1;
        const sdMult = profile.masteryPerks && profile.masteryPerks.speedDemon ? 1.2 : 1.0;
        awardProgress((220 + tStars * 130) * sdMult, (450 + tStars * 350) * sdMult);
        checkAccolades();
        net.submitResult({ best_trap_kmh: player.bestSpeedTrapKmh, driver_level: profile.level, credits: profile.credits });
      }
      if (ev.speedZoneAvgKmh > 0) {
        audio.playSpeedZoneComplete();
        engine.spawnBurst(player.x, player.y + 0.4, player.z, [0.16, 0.92, 0.62], 18);
        profile.bestSpeedZone = Math.max(profile.bestSpeedZone, ev.speedZoneAvgKmh);
        profile.prStuntsCompleted = (profile.prStuntsCompleted || 0) + 1;
        const sStars = ev.speedZoneStars || 0;
        const sdMult = profile.masteryPerks && profile.masteryPerks.speedDemon ? 1.2 : 1.0;
        awardProgress((320 + sStars * 180) * sdMult, (650 + sStars * 450) * sdMult);
        checkAccolades();
        net.submitResult({ best_speed_zone_kmh: player.bestSpeedZoneKmh, skill_score: Math.round(player.skillScore), driver_level: profile.level, credits: profile.credits });
      }
      if (ev.driftZonePts > 0) {
        audio.playDriftZoneFanfare();
        profile.bestDriftZone = Math.max(profile.bestDriftZone, ev.driftZonePts);
        profile.prStuntsCompleted = (profile.prStuntsCompleted || 0) + 1;
        const dStars = player.driftZoneResultStars || 0;
        awardProgress(300 + dStars * 175, 600 + dStars * 425);
        checkAccolades();
        net.submitResult({ best_drift_zone: Math.round(player.bestDriftZone), skill_score: Math.round(player.skillScore), driver_level: profile.level, credits: profile.credits });
      }
      if (ev.lapCompletedSec > 0) {
        awardProgress(450, 1250);
        checkAccolades();
        net.submitResult({ best_lap_sec: player.bestLapSec, skill_score: Math.round(player.skillScore), driver_level: profile.level, credits: profile.credits });
      }
      if (ev.raceFinished) {
        setMode("gameover");
      }

      // Session 10 — Exhaust Backfire Flame Pops on Upshifts + Peak Speed & Skill Tracking
      if (player.gear > lastGear && player.speedKmh > 75 && (!player.spec || player.spec.audioProfile !== "ev")) {
        audio.playExhaustPop();
        engine.spawnExhaustFlame(player);
      }
      lastGear = player.gear;
      if (player.topSpeedKmh > (profile.peakSpeedKmh || 0)) profile.peakSpeedKmh = player.topSpeedKmh;
      if (player.skillScore > (profile.bestSkillBank || 0)) profile.bestSkillBank = player.skillScore;

      // Session 12 — Step active Horizon Arcade Live 3-Round Stunt Blitz & Skill Song Audio
      audio.setSkillSong((player.skillSongTimer || 0) > 0);
      if (arcade && arcade.active) {
        const prevProg = arcade.progress;
        let arcadeBonus = 0;
        if (ev.speedTrapKmh > 0 && arcade.roundIndex === 0) arcadeBonus += ev.speedTrapKmh * 1.4;
        if (ev.jumpLandedM > 0 && arcade.roundIndex === 2) arcadeBonus += ev.jumpLandedM * 14;
        if (trRes.nearMissEarned > 0 && arcade.roundIndex === 2) arcadeBonus += trRes.nearMissEarned;
        const arcEv = window.ApexPhysics.stepArcadeSession(arcade, player, track, dt, arcadeBonus);
        const gained = Math.max(0, arcade.progress - prevProg);
        arcadeNetDelta += gained;
        arcadeNetAccum += dt;
        if (arcadeNetAccum >= 0.45 && arcadeNetDelta >= 8) {
          net.sendArcadeProgress(arcadeNetDelta, arcade.roundIndex);
          arcadeNetDelta = 0;
          arcadeNetAccum = 0;
        }
        if (arcEv && arcEv.roundCleared) {
          audio.playArcadeRoundClear();
          engine.spawnBurst(player.x, player.y + 0.8, player.z, [0.94, 0.28, 0.62], 24);
          showProfileToast(`ARCADE ROUND ${arcEv.roundCleared} CLEAR!`, `NEXT: ROUND ${arcEv.nextRound}/3 · ${arcEv.nextTitle}`);
        } else if (arcEv && arcEv.finished) {
          if (arcEv.won) {
            profile.arcadesWon = (profile.arcadesWon || 0) + 1;
            profile.forzathonPts = (profile.forzathonPts || 0) + (arcEv.rewardFp || 60);
            profile.wheelspins = (profile.wheelspins || 0) + 1;
            audio.playArcadeVictory();
            engine.spawnBurst(player.x, player.y + 1.0, player.z, [1.0, 0.82, 0.16], 38);
            awardProgress(arcEv.rewardXp || 2500, arcEv.rewardCr || 8000, [
              "HORIZON ARCADE COMPLETE!",
              `+8,000 CR · +60 FORZATHON PTS · +1 WHEELSPIN`,
            ]);
          } else {
            profile.forzathonPts = (profile.forzathonPts || 0) + (arcEv.rewardFp || 15);
            awardProgress(arcEv.rewardXp || 400, arcEv.rewardCr || 1200, [
              "HORIZON ARCADE TIME UP",
              `+1,200 CR · +15 FORZATHON PTS PARTICIPATION`,
            ]);
          }
        }
      }

      if (driftTrial && driftTrial.active) {
        driftTrial.timeLeft = Math.max(0, driftTrial.timeLeft - dt);
        if (player.driftAngleDeg >= 10 && player.speedKmh >= 35) {
          driftTrial.score += player.driftAngleDeg * (player.speedKmh / 42) * dt * 4.8;
        }
        if (driftTrial.timeLeft <= 0) {
          driftTrial.active = false;
          const finalPts = Math.round(driftTrial.score);
          const t = driftTrial.targets || [2000, 4000, 6000];
          const stars = finalPts >= t[2] ? 3 : finalPts >= t[1] ? 2 : finalPts >= t[0] ? 1 : 0;
          const rewardCr = 1500 + stars * 1400;
          const rewardXp = 400 + stars * 350;
          profile.bestDriftZone = Math.max(profile.bestDriftZone || 0, finalPts);
          audio.playDriftZoneFanfare();
          engine.spawnBurst(player.x, player.y + 0.8, player.z, [0.98, 0.76, 0.16], 28);
          awardProgress(rewardXp, rewardCr, [
            `DRIFT CHALLENGE · ${"★".repeat(stars)}${"☆".repeat(3 - stars)}`,
            `${finalPts.toLocaleString()} PTS · +${rewardCr.toLocaleString()} CR · +${rewardXp} XP`,
          ]);
        }
      }

      // Session 13 — Track Banked Skill Score for Car Mastery Skill Points (+1 SP / 15,000 banked)
      if (player.skillScore > lastTrackedSkillScore) {
        const deltaSkill = player.skillScore - lastTrackedSkillScore;
        lastTrackedSkillScore = player.skillScore;
        profile.skillBankedForSp = (profile.skillBankedForSp || 0) + deltaSkill;
        let spEarned = 0;
        while (profile.skillBankedForSp >= 15000) {
          profile.skillBankedForSp -= 15000;
          profile.skillPoints = (profile.skillPoints || 0) + 1;
          spEarned += 1;
        }
        if (spEarned > 0) {
          saveProfile();
          audio.playPerkUnlock();
          showProfileToast("MASTERY SKILL POINT EARNED", `+${spEarned} SP READY · OPEN CAR MASTERY (U)`);
          if (shopModal && !shopModal.classList.contains("hidden")) renderShopModal();
        }
      }

      // Session 13 — Step Active The Eliminator 3-Round Knockout Survival Showdown
      if (eliminator && eliminator.active) {
        const elimEv = window.ApexPhysics.stepEliminatorSession(eliminator, player, rivals, track, dt);
        if (elimEv && elimEv.roundCleared) {
          audio.playEliminatorKnockout();
          engine.spawnBurst(player.x, player.y + 0.8, player.z, [0.96, 0.24, 0.24], 26);
          showProfileToast(`ELIMINATOR ROUND ${elimEv.roundCleared} CLEAR!`, `NEXT: ROUND ${elimEv.nextRound}/3 · ${elimEv.nextTitle}`);
        } else if (elimEv && elimEv.finished) {
          if (elimEv.won) {
            profile.eliminatorWins = (profile.eliminatorWins || 0) + 1;
            profile.skillPoints = (profile.skillPoints || 0) + (elimEv.rewardSp || 2);
            profile.wheelspins = (profile.wheelspins || 0) + (elimEv.rewardSpins || 1);
            audio.playEliminatorVictory();
            engine.spawnBurst(player.x, player.y + 1.1, player.z, [1.0, 0.82, 0.16], 42);
            if (net.isConnected()) net.sendEliminatorWin();
            awardProgress(elimEv.rewardXp || 3000, elimEv.rewardCr || 10000, [
              "ELIMINATOR CHAMPION!",
              `+10,000 CR · +2 MASTERY SP · +1 WHEELSPIN`,
            ]);
          } else {
            audio.playSpeedZoneComplete();
            awardProgress(elimEv.rewardXp || 500, elimEv.rewardCr || 1500, [
              "ELIMINATED!",
              `+${(elimEv.rewardCr || 1500).toLocaleString()} CR · +${elimEv.rewardXp || 500} XP PARTICIPATION`,
            ]);
          }
        }
      }

      // Asphalt-Style Multiplayer Elimination Race Tick
      if (mpElim && mpElim.active && !mpElim.playerEliminated && countdownTargetMs === 0) {
        const nowMs = Date.now();
        const remMs = Math.max(0, mpElim.nextElimMs - nowMs);
        const remCeil = Math.ceil(remMs / 1000);
        const standing = computeLiveStanding(remotes);
        if (standing.isLast && remCeil > 0 && remCeil <= 5 && remCeil < mpElim.lastBeepSec) {
          mpElim.lastBeepSec = remCeil;
          audio.playCountdownBeep(false);
        }
        if (!mpElim.serverAuthoritative && remMs <= 0) {
          mpElim.lastBeepSec = 99;
          const victim = standing.lastEntry;
          if (victim && victim.kind === "player") {
            mpElim.playerEliminated = true;
            mpElim.eliminatedPlace = standing.total;
            mpElim.active = false;
            audio.playEliminatorKnockout();
            customFinishSubtitle = `Eliminated in P${standing.total} / ${mpElim.totalRacers} · ${track.name}`;
            setMode("gameover");
          } else if (victim && victim.kind === "ai" && typeof victim.index === "number") {
            const removedBot = rivals.splice(victim.index, 1)[0];
            mpElim.aliveCount = Math.max(1, 1 + rivals.length);
            mpElim.round += 1;
            audio.playEliminatorKnockout();
            if (rivals.length === 0) {
              mpElim.active = false;
              audio.playEliminatorVictory();
              engine.spawnBurst(player.x, player.y + 1.0, player.z, [0.66, 0.78, 0.98], 40);
              customFinishSubtitle = `Elimination Champion · Last Racer Standing · ${track.name}`;
              setMode("gameover");
            } else {
              mpElim.nextElimMs = nowMs + mpElim.intervalMs;
              showProfileToast(
                "KNOCKED OUT!",
                `${(removedBot?.name || "RIVAL").toUpperCase()} ELIMINATED · ${mpElim.aliveCount} RACERS LEFT`
              );
            }
          } else {
            mpElim.nextElimMs = nowMs + mpElim.intervalMs;
          }
        }
      }

      ghostPose = window.ApexPhysics.sampleGhostPose(player);
      audio.update(player, input.throttle, weather);

      netAccum += dt;
      if (netAccum >= 0.05) {
        netAccum = 0;
        net.emitVehicleState(player, input);
      }
    } else if (mode === "photo") {
      if (keys.has("KeyA") || keys.has("ArrowLeft")) photoCam.yaw -= dt * 1.45;
      if (keys.has("KeyD") || keys.has("ArrowRight")) photoCam.yaw += dt * 1.45;
      if (keys.has("KeyW") || keys.has("ArrowUp")) photoCam.pitch = Math.min(1.1, photoCam.pitch + dt * 0.9);
      if (keys.has("KeyS") || keys.has("ArrowDown")) photoCam.pitch = Math.max(0.05, photoCam.pitch - dt * 0.9);
      if (keys.has("KeyQ")) photoCam.dist = Math.max(4.5, photoCam.dist - dt * 6.0);
      if (keys.has("KeyE")) photoCam.dist = Math.min(18.0, photoCam.dist + dt * 6.0);
    } else if (mode === "title") {
      window.ApexPhysics.stepAiRivals(rivals, player, track, dt * 0.45, false, weather);
      window.ApexTraffic.stepTraffic(traffic, null, track, dt * 0.45);
    }

    engine.render(
      {
        player,
        rivals,
        traffic,
        remotes,
        ghost: ghostPose,
        bonusBoards: track.bonusBoards,
        myLivery: selectedLivery,
        myVehicle: selectedVehicle,
        mode,
        camMode,
        todPreset,
        weather,
        photoCam,
        braking: input.brake || input.handbrake,
        showRacingLine,
        duel,
        arcade,
        eliminator,
        lookBack: mode === "playing" && keys.has("Backquote"),
        paintStudio: profile.paintStudio,
        underglowColor: profile.underglowUnlocked ? profile.underglowColor : "",
      },
      dt
    );

    hudAccum += dt;
    if (mode === "playing" && hudAccum >= 0.05) {
      hudAccum = 0;
      updateHud(remotes, ghostPose);
    }

    scheduleNext();
  }

  requestAnimationFrame(loop);
})();
