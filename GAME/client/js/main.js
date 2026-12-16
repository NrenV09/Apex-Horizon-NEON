// Apex Horizon — Core Client Orchestrator
import { createEngine } from "/js/engine.js";
import {
  MOTORSPORT_PFPS,
  DEFAULT_UI_SETTINGS,
  sanitizeUiSettings,
  getPfpById,
  renderPfpSvg,
  sanitizeCallsign,
  xpForLevel,
  createFreshPlayerProfile,
  migrateOrNormalizeProfile,
  safeLoadProfileFromStorage,
  resetProfileInStorage,
  PROFILE_SCHEMA_VERSION,
  applyCurrencyAndXp,
} from "/js/profilePfp.js";
import {
  CAR_ROSTER,
  DEFAULT_STARTER_CAR_ID,
  getCarById,
  filterCarsByClass,
  resolvePhysicsVehicleKey,
  computeCarStats,
  formatCompactPrice,
  renderCarThumbnailSvg,
  renderBrandCrestSvg,
  SHOWROOM_BODY_KITS,
  SHOWROOM_DECALS,
  SHOWROOM_IMPORT_PARTS,
  MAX_UPGRADE_STAGE,
  UPGRADE_CATEGORIES,
  GARAGE_PAINT_SWATCHES,
  GARAGE_PAINT_FINISHES,
  GARAGE_CALIPER_COLORS,
  GARAGE_UNDERGLOW_COLORS,
  GARAGE_RIM_FINISHES,
  getUpgradeStageCost,
  CAREER_SERIES,
  DAILY_CHALLENGES,
  renderCareerBannerSvg,
  CAREER_TOTAL_STARS,
  CAREER_MODES,
  CAREER_SEASONS,
  getAllCareerEvents,
  getCareerEventById,
  getCareerTotalStars,
  getCareerSeasonStars,
  isCareerSeasonUnlocked,
  isCareerEventUnlocked,
  evaluateCareerEventStars,
  renderCareerEventArtSvg,
} from "/js/carCatalog.js";

(async function () {
  "use strict";
  try {

  const [worldRes, carsRes, tuningRes] = await Promise.all([
    fetch("/models/world.json"),
    fetch("/models/cars.json"),
    fetch("/models/tuning.json"),
  ]);
  if (!worldRes.ok || !carsRes.ok || !tuningRes.ok) {
    throw new Error(`Model manifest load failed (${worldRes.status}/${carsRes.status}/${tuningRes.status})`);
  }
  const worldModel = await worldRes.json();
  const carModels = await carsRes.json();
  const tuningModels = await tuningRes.json();

  let selectedCircuit = worldModel.defaultCircuit || "iceland";
  let selectedVehicle = carModels.defaultVehicle || "porsche-911";
  let selectedTuning = tuningModels.defaultPreset || "balanced";
  let selectedLivery = (carModels.liveryPalette && carModels.liveryPalette[0]) || "#1b3d7a";
  let todPreset = "dusk";
  let weather = "clear";

  let track = window.ApexTrack.createCircuitTrack(worldModel, selectedCircuit);
  const canvas = document.getElementById("gl-canvas");
  const engine = createEngine(canvas, track, worldModel, carModels);
  if (engine.isSoftwareGl) document.body.classList.add("sw-gl");
  if (window.ApexPhysics && typeof window.ApexPhysics.setRaycastSurfaces === "function" && typeof engine.getRaycastSurfaces === "function") {
    window.ApexPhysics.setRaycastSurfaces(engine.getRaycastSurfaces());
  }
  const audio = window.ApexAudio.createAudioEngine();

  let player = window.ApexPhysics.createPlayerVehicle(track, carModels, selectedVehicle, tuningModels, selectedTuning);
  window.__APEX_PLAYER__ = () => player;
  window.__APEX_TRACK__ = () => track;
  let rivals = [];
  let traffic = window.ApexTraffic.createTraffic(track, 6);

  let mode = "title";
  let camMode = 0;
  let telemetryOpen = false;
  let showRacingLine = false;
  let duel = null;
  let duelResultFlash = 0;
  let duelResultText = "";
  let duelResultWon = false;
  let arcade = null;
  let eliminator = null;
  let driftTrial = null;
  let raceSession = null;
  let arenaSession = null;
  let activeSingleMode = "freeroam";
  let selectedPlayMode = "freeroam";
  let selectedPlayLaps = 3;
  let activeHubTab = "play";
  let lastPodiumPayload = null;
  let selectedMpMode = "custom_race";
  let selectedCustomLaps = 3;
  let selectedElimIntervalSec = 30;
  let selectedIncludeBots = true;
  let activeSessionKind = "sp";
  let activeMpMode = "free_roam";
  let activeMpIncludeBots = true;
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
  let countdownTargetMs = 0;
  let lastCountdownStep = 0;
  let latestRoster = [];
  let prevHostId = "";
  const mpLoadState = {
    active: false,
    isSinglePlayer: false,
    localLoaded: false,
    loadToken: 0,
    circuit: "",
    mpMode: "custom_race",
    includeBots: true,
    loadedCount: 0,
    totalPlayers: 1,
    progressPct: 0,
    deadlineMs: 0,
    players: [],
  };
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
  const gcScreenEl = document.getElementById("garage-collection-screen");
  const srScreenEl = document.getElementById("showroom-detail-screen");
  const srTabTrayEl = document.getElementById("sr-tab-tray");
  const settingsScreenEl = document.getElementById("settings-screen");
  const careerScreenEl = document.getElementById("career-screen");
  let activeMenuScreen = "hub";
  let previousMenuScreen = "hub";
  let returnToMpAfterGarage = false;
  let gcClassFilter = "ALL";
  let activeShowroomTab = null;
  let activeSettingsCat = "all";
  let activeCareerTab = "series";
  let selectedCareerSeriesId = CAREER_SERIES[0].id;
  let selectedCareerMode = CAREER_SERIES[0].defaultMode;
  let selectedCareerTod = CAREER_SERIES[0].defaultTod;
  let selectedCareerSeasonNum = 1;
  let selectedCareerEventId = CAREER_SEASONS[0].events[0].id;
  let pendingCareerEvent = null;
  let activeCareerRun = null;
  const pauseModal = document.getElementById("pause-modal");
  const finishModal = document.getElementById("finish-modal");
  const boardModal = document.getElementById("board-modal");
  const accoladesModal = document.getElementById("accolades-modal");
  const shopModal = document.getElementById("shop-modal");
  const mapModal = document.getElementById("map-modal");
  const playlistModal = document.getElementById("playlist-modal");
  const telPanel = document.getElementById("tel-panel");
  const countdownBanner = document.getElementById("countdown-banner");
  const mpLoadingBanner = document.getElementById("mp-loading-banner");
  const mpLoadingKicker = document.getElementById("mp-loading-kicker");
  const mpLoadingTrackName = document.getElementById("mp-loading-track-name");
  const mpLoadingTrackSub = document.getElementById("mp-loading-track-sub");
  const mpLoadingTrackLen = document.getElementById("mp-loading-track-len");
  const mpLoadingTitle = document.getElementById("mp-loading-title");
  const mpLoadingSub = document.getElementById("mp-loading-sub");
  const mpLoadingBarFill = document.getElementById("mp-loading-bar-fill");
  const mpLoadingPlayers = document.getElementById("mp-loading-players");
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
  const hudPosKicker = document.getElementById("hud-pos-kicker");
  const hudPosTotal = document.getElementById("hud-pos-total");
  const hudLap = document.getElementById("hud-lap");
  const hudLapKicker = document.getElementById("hud-lap-kicker");
  const hudSector = document.getElementById("hud-sector");
  const hudTimer = document.getElementById("hud-timer");
  const hudSplitDelta = document.getElementById("hud-split-delta");
  const hudGhostBadge = document.getElementById("hud-ghost-badge");
  const hudArenaTracker = document.getElementById("hud-arena-tracker");
  const arenaCrownStatus = document.getElementById("arena-crown-status");
  const arenaTimerVal = document.getElementById("arena-timer-val");
  const arenaBoardRows = document.getElementById("arena-board-rows");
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
  const hudSpeedUnit = document.getElementById("hud-speed-unit");
  const hudGear = document.getElementById("hud-gear");
  const tachArc = document.getElementById("tach-arc");
  const hudNitro = document.getElementById("hud-nitro");
  const hudSpeedoNitroFill = document.getElementById("hud-speedo-nitro-fill");
  const wreckBanner = document.getElementById("wreck-banner");
  const hudBoostFx = document.getElementById("hud-boost-fx");
  const hudNitroPlasma = document.getElementById("hud-nitro-plasma");
  const hudNitroSegments = document.querySelectorAll("#hud-nitro-segments .n-seg");
  const hudNitroState = document.getElementById("hud-nitro-state");
  const hudNitroPct = document.getElementById("hud-nitro-pct");
  const a9NitroGlassFill = document.getElementById("a9-nitro-glass-fill");
  const a9NitroGlassCore = document.getElementById("a9-nitro-glass-core");
  const a9NearbyList = document.getElementById("a9-nearby-list");
  const a9HudConn = document.getElementById("a9-hud-conn");
  const a9PingVal = document.getElementById("a9-ping-val");
  const hudRivalTagsLayer = document.getElementById("hud-rival-tags");
  const hudTachBlade = document.getElementById("hud-tach-blade");
  const hudRpmVal = document.getElementById("hud-rpm-val");
  const hudShiftLight = document.getElementById("hud-shift-light");
  const hudRpmSegments = document.querySelectorAll("#hud-rpm-segments .r-seg");

  // Session 18 — Pre-allocated pool of 8 floating 3D rival nameplates (Player Name, LVL X, Car Class, Live Distance/Time Gap)
  const rivalTagPool = [];
  if (hudRivalTagsLayer) {
    for (let i = 0; i < 8; i++) {
      const el = document.createElement("div");
      el.className = "ah-rival-tag hidden";
      el.innerHTML = `<span class="ah-rtag-pos">P2</span><span class="ah-rtag-name">RIVAL</span><span class="ah-rtag-lvl">LVL 0</span><span class="ah-rtag-class">CLASS A</span><span class="ah-rtag-dist">+1.2s · 45m</span>`;
      hudRivalTagsLayer.appendChild(el);
      rivalTagPool.push({
        el,
        posEl: el.querySelector(".ah-rtag-pos"),
        nameEl: el.querySelector(".ah-rtag-name"),
        lvlEl: el.querySelector(".ah-rtag-lvl"),
        classEl: el.querySelector(".ah-rtag-class"),
        distEl: el.querySelector(".ah-rtag-dist"),
        lastPos: "",
        lastName: "",
        lastLvl: "",
        lastClass: "",
        lastDist: "",
        visible: false,
      });
    }
  }
  const _rivalProjScratch = { x: 0, y: 0, visible: false, dist: 0 };

  let _lastNearbySig = "";
  let _wasNitroLive = false;

  // Racing HUD stays free of drift/nitro/stunt popup banners
  function triggerStuntAlert() {}

  window.__APEX_HUD__ = {
    triggerStuntAlert,
  };
  const hudDriftMeter = document.getElementById("hud-drift-meter");
  const hudDriftBar = document.getElementById("hud-drift-bar");
  const hudDriftVal = document.getElementById("hud-drift-val");
  const hudGDot = document.getElementById("hud-g-dot");
  const hudGVal = document.getElementById("hud-g-val");
  const btnTelQuick = document.getElementById("btn-tel-quick");
  const btnTelDrawer = document.getElementById("btn-tel");
  const minimapPlayer = document.getElementById("minimap-player");
  const minimapGhost = document.getElementById("minimap-ghost");
  const minimapDuel = document.getElementById("minimap-duel");
  const minimapRivals = document.getElementById("minimap-rivals");
  const minimapTraffic = document.getElementById("minimap-traffic");
  const minimapTrap = document.getElementById("minimap-trap");
  const minimapBoards = document.getElementById("minimap-boards");
  const minimapDriftArc = document.getElementById("minimap-drift-arc");
  const minimapSpeedArc = document.getElementById("minimap-speed-arc");
  const minimapArenaLayer = document.getElementById("minimap-arena-layer");
  const minimapCheckpoints = document.getElementById("minimap-checkpoints");
  const telGdot = document.getElementById("tel-gdot");
  const telGval = document.getElementById("tel-gval");
  const telGaxes = document.getElementById("tel-gaxes");
  const telSuspBars = [
    document.getElementById("tel-susp-fl"),
    document.getElementById("tel-susp-fr"),
    document.getElementById("tel-susp-rl"),
    document.getElementById("tel-susp-rr"),
  ];
  const telSuspMm = [
    document.getElementById("tel-susp-mm-fl"),
    document.getElementById("tel-susp-mm-fr"),
    document.getElementById("tel-susp-mm-rl"),
    document.getElementById("tel-susp-mm-rr"),
  ];
  const telTires = [
    document.getElementById("tel-fl"),
    document.getElementById("tel-fr"),
    document.getElementById("tel-rl"),
    document.getElementById("tel-rr"),
  ];
  const telSlipVals = [
    document.getElementById("tel-slip-fl"),
    document.getElementById("tel-slip-fr"),
    document.getElementById("tel-slip-rl"),
    document.getElementById("tel-slip-rr"),
  ];
  const telNm = document.getElementById("tel-nm");
  const telDiff = document.getElementById("tel-diff");
  const telBank = document.getElementById("tel-bank");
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
  const btnMpBotsToggle = document.getElementById("btn-mp-bots-toggle");
  const mpWaitHostMsg = document.getElementById("mp-wait-host-msg");
  const mpSelfHostBadge = document.getElementById("mp-self-host-badge");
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

  let profileRecoveredFromCorruption = false;
  function loadProfile() {
    const res = safeLoadProfileFromStorage(localStorage, PROFILE_KEY, engine.isSoftwareGl);
    profileRecoveredFromCorruption = Boolean(res && res.recovered);
    return res && res.profile ? res.profile : createFreshPlayerProfile(engine.isSoftwareGl);
  }

  const profile = loadProfile();
  saveProfile();
  window.__APEX_PROFILE__ = () => profile;

  // Session 8 — Speed Unit Formatting (KM/H vs MPH) & UI Settings Helpers
  const KMH_TO_MPH = 0.621371;

  function getUiSettings() {
    if (!profile.uiSettings || typeof profile.uiSettings !== "object") {
      profile.uiSettings = { ...DEFAULT_UI_SETTINGS };
    }
    return profile.uiSettings;
  }

  function isMphUnit() {
    return getUiSettings().units === "mph";
  }

  function convertSpeedUnit(kmh) {
    const n = Number(kmh) || 0;
    return Math.round(isMphUnit() ? n * KMH_TO_MPH : n);
  }

  function getSpeedUnitLabel(lower = false) {
    const u = isMphUnit() ? "MPH" : "KM/H";
    return lower ? u.toLowerCase() : u;
  }

  function formatSpeedText(kmh, lower = false) {
    return `${convertSpeedUnit(kmh)} ${getSpeedUnitLabel(lower)}`;
  }

  function syncSpeedUnitHud() {
    const unitUpper = getSpeedUnitLabel(false);
    if (hudSpeedUnit) hudSpeedUnit.textContent = unitUpper;
    document.querySelectorAll(".a9-speed-unit").forEach((el) => {
      el.textContent = unitUpper;
    });
  }

  // Restore persisted Settings on boot (Camera View, Audio Volumes, Auto-Accel, Speed Units)
  {
    const bootSet = sanitizeUiSettings(profile.uiSettings);
    profile.uiSettings = bootSet;
    profile.touchAutoGas = Boolean(bootSet.autoAccel);
    camMode = bootSet.cameraView || 0;
    if (audio && typeof audio.setMusicVolume === "function") audio.setMusicVolume(bootSet.musicVolume);
    if (audio && typeof audio.setSfxVolume === "function") audio.setSfxVolume(bootSet.sfxVolume);
    syncSpeedUnitHud();
  }

  function isRosterCarOwned(carId) {
    const car = getCarById(carId);
    if (car.starter) return true;
    return Array.isArray(profile.ownedVehicles) && profile.ownedVehicles.includes(car.id);
  }

  function isMultiplayerCarSelection() {
    return Boolean(returnToMpAfterGarage || openA9Drawer === "multiplayer" || activeSessionKind === "mp");
  }

  function setTelemetryBarScale(el, pct) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    el.style.width = "100%";
    el.style.transformOrigin = "left center";
    el.style.transform = `scaleX(${(clamped / 100).toFixed(4)})`;
  }

  function getRosterCarUpgrades(carId) {
    if (!profile.carUpgrades || typeof profile.carUpgrades !== "object") {
      profile.carUpgrades = {};
    }
    const id = getCarById(carId).id;
    const existing = profile.carUpgrades[id];
    if (!existing || typeof existing !== "object") {
      profile.carUpgrades[id] = { engine: 0, tires: 0, brakes: 0, nitro: 0, stageVersion: MAX_UPGRADE_STAGE };
    } else if (Number(existing.stageVersion) !== MAX_UPGRADE_STAGE) {
      existing.stageVersion = MAX_UPGRADE_STAGE;
    }
    return profile.carUpgrades[id];
  }

  function getCarCustomization(carId) {
    const car = getCarById(carId);
    if (!profile.carCustomizations || typeof profile.carCustomizations !== "object") {
      profile.carCustomizations = {};
    }
    if (!profile.carBodyKits || typeof profile.carBodyKits !== "object") {
      profile.carBodyKits = {};
    }
    if (!profile.carDecals || typeof profile.carDecals !== "object") {
      profile.carDecals = {};
    }
    const existing = profile.carCustomizations[car.id];
    const defaultRearWing = car.id !== "dodge-dart-gt";
    if (!existing || typeof existing !== "object") {
      profile.carCustomizations[car.id] = {
        paint: car.defaultLivery || "#2563eb",
        finish: "gloss",
        caliperColor: "#e11d48",
        underglowColor: "off",
        rimFinish: "chrome",
        aeroKit: profile.carBodyKits[car.id] || "stock",
        rearWing: defaultRearWing,
        aeroTrimColor: car.accentColor || "#00f0ff",
        decalId: profile.carDecals[car.id] || "none",
      };
    } else {
      if (!existing.paint) existing.paint = car.defaultLivery || "#2563eb";
      if (!existing.finish) existing.finish = "gloss";
      if (!existing.caliperColor) existing.caliperColor = "#e11d48";
      if (!existing.underglowColor) existing.underglowColor = "off";
      if (!existing.rimFinish) existing.rimFinish = "chrome";
      if (!existing.aeroKit) existing.aeroKit = profile.carBodyKits[car.id] || "stock";
      if (car.id === "dodge-dart-gt") {
        existing.rearWing = false;
      } else if (typeof existing.rearWing !== "boolean") {
        existing.rearWing = true;
      }
      if (!existing.aeroTrimColor) existing.aeroTrimColor = car.accentColor || "#00f0ff";
      if (!existing.decalId) existing.decalId = profile.carDecals[car.id] || "none";
    }
    return profile.carCustomizations[car.id];
  }

  function applyCarCustomization(carId, patch = null, opts = {}) {
    const car = getCarById(carId);
    const cust = getCarCustomization(car.id);
    if (patch && typeof patch === "object") {
      Object.assign(cust, patch);
    }
    profile.carBodyKits[car.id] = cust.aeroKit || "stock";
    profile.carDecals[car.id] = cust.decalId || "none";

    const dec = SHOWROOM_DECALS.find((d) => d.id === cust.decalId) || SHOWROOM_DECALS[0];
    const kit = SHOWROOM_BODY_KITS.find((k) => k.id === cust.aeroKit) || SHOWROOM_BODY_KITS[0];

    selectedLivery = cust.paint || car.defaultLivery || selectedLivery;
    profile.paintStudio = Object.assign(profile.paintStudio || {}, {
      finish: cust.finish || "gloss",
      caliperColor: cust.caliperColor || "#e11d48",
      rimFinish: cust.rimFinish || "chrome",
      aeroKit: cust.aeroKit || "stock",
      rearWing: typeof cust.rearWing === "boolean" ? cust.rearWing : true,
      aeroTrimColor: cust.aeroTrimColor || (dec && dec.accent) || car.accentColor || "#00f0ff",
      accent: (dec && dec.accent) || cust.aeroTrimColor || "#22d3ee",
      pattern: (dec && dec.pattern) || "none",
    });

    const ug = cust.underglowColor && cust.underglowColor !== "off" ? cust.underglowColor : "";
    profile.underglowColor = ug;
    if (ug) {
      profile.underglowUnlocked = true;
      lastUnderglowColor = ug;
    }

    if (kit && kit.tuning && selectedTuning !== kit.tuning) {
      selectedTuning = kit.tuning;
      window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, selectedTuning);
      window.ApexPhysics.setUpgrades(player, getRosterCarUpgrades(car.id));
    }

    if (patch || opts.save) {
      saveProfile();
    }
    return cust;
  }

  function syncPlayerRosterAudioProfile(carId) {
    const car = getCarById(carId || selectedRosterCarId || DEFAULT_STARTER_CAR_ID);
    if (player && player.spec && car && car.audioProfile) {
      player.spec.audioProfile = car.audioProfile;
    }
  }

  let selectedRosterCarId = getCarById(profile.selectedCarId || DEFAULT_STARTER_CAR_ID).id;
  let equippedOwnedCarId = isRosterCarOwned(selectedRosterCarId) ? selectedRosterCarId : DEFAULT_STARTER_CAR_ID;
  let activeTestDriveCarId = "";
  {
    const initCar = getCarById(selectedRosterCarId);
    selectedVehicle = resolvePhysicsVehicleKey(initCar.id, carModels);
    selectedLivery = initCar.defaultLivery || selectedLivery;
    window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, selectedTuning);
    if (typeof window.ApexPhysics.setRosterCarStats === "function") {
      window.ApexPhysics.setRosterCarStats(player, initCar);
    }
    syncPlayerRosterAudioProfile(initCar.id);
    applyCarCustomization(initCar.id, null, { save: false });
  }

  if (profile.callsign) {
    const inpCall = document.getElementById("input-callsign");
    if (inpCall) inpCall.value = profile.callsign;
  }
  if (profile.graphicsQuality) engine.setQuality(profile.graphicsQuality);
  if (profile.underglowColor) lastUnderglowColor = profile.underglowColor;
  const initUpgrades = getRosterCarUpgrades(selectedRosterCarId);
  profile.upgrades = { ...initUpgrades };
  window.ApexPhysics.setUpgrades(player, initUpgrades);
  window.ApexPhysics.setProTune(player, profile.proTune);
  window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
  window.ApexPhysics.setTransmissionMode(player, profile.transmission);
  if (track.barnFind && profile.barnFindsFound[track.barnFind.id]) {
    track.barnFind.discovered = true;
  }

  const UPGRADE_COSTS = [1000, 2200, 4200, 7200, 12500];
  const UPGRADE_DEFS = [
    {
      key: "engine",
      name: "TOP SPEED",
      desc: "Twin-Turbo ECU & Final Drive (+top speed up to car cap)",
      stat: (lv) => `STAGE ${lv} / ${MAX_UPGRADE_STAGE}`,
    },
    {
      key: "brakes",
      name: "ACCELERATION",
      desc: "Launch Control, Flywheel & Braking (+launch & turn-in)",
      stat: (lv) => `STAGE ${lv} / ${MAX_UPGRADE_STAGE}`,
    },
    {
      key: "tires",
      name: "HANDLING",
      desc: "Semi-Slick Compound & Active Suspension (+cornering G)",
      stat: (lv) => `STAGE ${lv} / ${MAX_UPGRADE_STAGE}`,
    },
    {
      key: "nitro",
      name: "NITRO",
      desc: "Plasma N2O Injectors & Drift Charge (+boost & refill)",
      stat: (lv) => `STAGE ${lv} / ${MAX_UPGRADE_STAGE}`,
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
    const car = typeof getCarById === "function" ? getCarById(selectedRosterCarId) : null;
    if (car && typeof computeCarStats === "function" && typeof getRosterCarUpgrades === "function") {
      const st = computeCarStats(car, getRosterCarUpgrades(car.id));
      const cls = String(car.carClass || "D").toUpperCase();
      const piVal = Math.max(100, Math.round(Number(st.rank) || Number(car.baseRank) || 980));
      return {
        pi: piVal,
        classLetter: cls,
        label: `${cls} ${piVal}`,
      };
    }
    return window.ApexPhysics.computePerformanceIndex(player);
  }

  let lastRenderedTopbarPfpId = "";
  const profilePfpModal = document.getElementById("profile-pfp-modal");

  function renderProfilePfpModal() {
    if (!profilePfpModal) return;
    const pfp = getPfpById(profile.pfpId);
    const need = xpForLevel(profile.level);
    const xpPct = Math.max(0, Math.min(100, Math.round((profile.xp / Math.max(1, need)) * 100)));

    const prevEl = document.getElementById("ah-modal-pfp-preview");
    if (prevEl) prevEl.innerHTML = renderPfpSvg(pfp.id, 72);
    const lvlEl = document.getElementById("ah-modal-level");
    if (lvlEl) lvlEl.textContent = `LVL ${profile.level}`;
    const nameEl = document.getElementById("ah-modal-pfp-name");
    if (nameEl) nameEl.textContent = `${pfp.name} · ${pfp.tag}`;
    const xpTextEl = document.getElementById("ah-modal-xp-text");
    if (xpTextEl) xpTextEl.textContent = `${Math.round(profile.xp).toLocaleString()} / ${need.toLocaleString()} XP`;
    const xpBarEl = document.getElementById("ah-modal-xp-bar");
    if (xpBarEl) xpBarEl.style.width = `${xpPct}%`;
    const crEl = document.getElementById("ah-modal-credits");
    if (crEl) crEl.textContent = Math.round(profile.credits || 0).toLocaleString();
    const tokEl = document.getElementById("ah-modal-tokens");
    if (tokEl) tokEl.textContent = Math.round(profile.tokens || 0).toLocaleString();
    const starsEl = document.getElementById("ah-modal-stars");
    if (starsEl) starsEl.textContent = String(Math.round(profile.careerStars || 0));
    const racesEl = document.getElementById("ah-modal-races");
    if (racesEl) racesEl.textContent = String(Math.round(profile.racesFinished || 0));
    const kmEl = document.getElementById("ah-modal-km");
    if (kmEl) kmEl.textContent = `${(profile.totalKm || 0).toFixed(1)} km`;

    const inpCall = document.getElementById("input-callsign");
    if (inpCall && document.activeElement !== inpCall) {
      inpCall.value = profile.callsign || "APEX_RACER";
    }

    const grid = document.getElementById("ah-pfp-grid");
    if (grid) {
      grid.innerHTML = "";
      for (const item of MOTORSPORT_PFPS) {
        const isSelected = item.id === pfp.id;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ah-pfp-option" + (isSelected ? " active" : "");
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", String(isSelected));
        btn.dataset.pfpId = item.id;
        btn.innerHTML = `
          ${renderPfpSvg(item.id, 52)}
          <span class="ah-pfp-opt-name">${item.name}</span>
          <span class="ah-pfp-opt-tag">${item.tag}</span>
        `;
        btn.addEventListener("click", () => {
          profile.pfpId = item.id;
          saveProfile();
          refreshProfileBadges();
          renderProfilePfpModal();
          if (typeof renderMpLobbyLeftColumn === "function") renderMpLobbyLeftColumn();
          if (net && typeof net.updateLobbyProfile === "function" && net.isInRoom && net.isInRoom()) {
            net.updateLobbyProfile({ pfpId: profile.pfpId });
          }
        });
        grid.appendChild(btn);
      }
    }
  }

  function toggleProfilePfpModal(forceOpen) {
    if (!profilePfpModal) return;
    const isHidden = profilePfpModal.classList.contains("hidden");
    const open = typeof forceOpen === "boolean" ? forceOpen : isHidden;
    if (open) {
      if (accoladesModal) accoladesModal.classList.add("hidden");
      if (boardModal) boardModal.classList.add("hidden");
      if (shopModal) shopModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      renderProfilePfpModal();
      profilePfpModal.classList.remove("hidden");
    } else {
      profilePfpModal.classList.add("hidden");
    }
  }

  function refreshProfileBadges() {
    const pi = getPlayerPi();
    const compactLabel = `LVL ${profile.level} · ${formatCredits(profile.credits)}`;
    const fullLabel = `LVL ${profile.level} · ${pi.label} · ${formatCredits(profile.credits)}`;
    if (hudProfile) hudProfile.textContent = compactLabel;
    if (titleProfile) titleProfile.textContent = fullLabel;

    // Sync Apex Horizon Top Bar (PFP Helmet, Editable Name Pill, LVL 0+, Cyan XP Bar, Strictly Credits & Rare Tokens)
    const callsignTxt = sanitizeCallsign(profile.callsign || "APEX_RACER");
    const elCallsign = document.getElementById("a9-callsign-label");
    if (elCallsign) elCallsign.textContent = callsignTxt;
    const topbarNameInput = document.getElementById("topbar-callsign-input");
    if (topbarNameInput && document.activeElement !== topbarNameInput) {
      topbarNameInput.value = callsignTxt;
    }
    const setNameInput = document.getElementById("set-callsign-input");
    if (setNameInput && document.activeElement !== setNameInput) {
      setNameInput.value = callsignTxt;
    }
    const srNameInput = document.getElementById("sr-callsign-input");
    if (srNameInput && document.activeElement !== srNameInput) {
      srNameInput.value = callsignTxt;
    }
    const modalNameInput = document.getElementById("input-callsign");
    if (modalNameInput && document.activeElement !== modalNameInput) {
      modalNameInput.value = callsignTxt;
    }
    const elLvl = document.getElementById("a9-level-label");
    if (elLvl) elLvl.textContent = `LVL ${profile.level}`;
    const elXp = document.getElementById("a9-xp-fill");
    if (elXp) {
      const xpPct = Math.max(0, Math.min(100, Math.round((profile.xp / Math.max(1, xpForLevel(profile.level))) * 100)));
      elXp.style.width = `${xpPct}%`;
    }
    const elTopPfp = document.getElementById("ah-topbar-pfp");
    const elSetPfp = document.getElementById("set-pfp");
    const elSrPfp = document.getElementById("sr-topbar-pfp");
    if (lastRenderedTopbarPfpId !== profile.pfpId) {
      lastRenderedTopbarPfpId = profile.pfpId;
      if (elTopPfp) elTopPfp.innerHTML = renderPfpSvg(profile.pfpId, 34);
      if (elSetPfp) elSetPfp.innerHTML = renderPfpSvg(profile.pfpId, 28);
      if (elSrPfp) elSrPfp.innerHTML = renderPfpSvg(profile.pfpId, 26);
    } else {
      if (elSetPfp && !elSetPfp.innerHTML) elSetPfp.innerHTML = renderPfpSvg(profile.pfpId, 28);
      if (elSrPfp && !elSrPfp.innerHTML) elSrPfp.innerHTML = renderPfpSvg(profile.pfpId, 26);
    }
    const crTxt = Math.round(profile.credits || 0).toLocaleString();
    const tokTxt = Math.round(profile.tokens || 0).toLocaleString();
    const elCr = document.getElementById("a9-credits-val");
    if (elCr) elCr.textContent = crTxt;
    const elTok = document.getElementById("a9-tokens-val");
    if (elTok) elTok.textContent = tokTxt;

    // Sync Garage Collection, Showroom Detail, Settings & Career top-bar currencies, level, and star count
    const gcCr = document.getElementById("gc-credits-val");
    const gcTok = document.getElementById("gc-tokens-val");
    const gcLvl = document.getElementById("gc-level-val");
    const gcStars = document.getElementById("gc-stars-val");
    const srCr = document.getElementById("sr-credits-val");
    const srTok = document.getElementById("sr-tokens-val");
    const srLvl = document.getElementById("sr-level-val");
    const srGarageLvl = document.getElementById("sr-garage-lvl-text");
    const setCr = document.getElementById("set-credits-val");
    const setTok = document.getElementById("set-tokens-val");
    const setLvl = document.getElementById("set-level-val");
    const careerCr = document.getElementById("career-credits-val");
    const careerTok = document.getElementById("career-tokens-val");
    if (gcCr) gcCr.textContent = crTxt;
    if (gcTok) gcTok.textContent = tokTxt;
    if (gcLvl) gcLvl.textContent = `LVL ${profile.level}`;
    if (gcStars) {
      const totalStars = CAR_ROSTER.filter((c) => isRosterCarOwned(c.id)).reduce((acc, c) => acc + (c.starTier || 1), 0);
      gcStars.textContent = String(totalStars);
    }
    if (srCr) srCr.textContent = crTxt;
    if (srTok) srTok.textContent = tokTxt;
    if (srLvl) srLvl.textContent = `LVL ${profile.level}`;
    if (srGarageLvl) srGarageLvl.textContent = `GARAGE LVL ${profile.level}`;
    if (setCr) setCr.textContent = crTxt;
    if (setTok) setTok.textContent = tokTxt;
    if (setLvl) setLvl.textContent = `LVL ${profile.level}`;
    if (careerCr) careerCr.textContent = crTxt;
    if (careerTok) careerTok.textContent = tokTxt;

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

  function awardProgress(xpDelta, crDelta, toastOverride, tokenDelta = 0) {
    const perks = profile.masteryPerks || {};
    const effXp = xpDelta > 0 && perks.horizonLegend ? Math.round(xpDelta * 1.3) : Math.round(xpDelta);
    const effCr = crDelta > 0 && perks.creditMagnet ? Math.round(crDelta * 1.25) : Math.round(crDelta);
    const result = applyCurrencyAndXp(profile, {
      xp: effXp,
      credits: effCr,
      tokens: Math.round(tokenDelta || 0),
    });
    if (result.leveledUp) {
      profile.wheelspins = (profile.wheelspins || 0) + result.levelsGained;
      profile.skillPoints = (profile.skillPoints || 0) + result.levelsGained;
    }
    saveProfile();
    refreshProfileBadges();
    if (result.leveledUp) {
      audio.playLevelUpFanfare();
      showProfileToast("APEX HORIZON LEVEL UP", `DRIVER LEVEL ${profile.level} · +${result.bonusCredits.toLocaleString()} C`);
    } else if (toastOverride) {
      showProfileToast(toastOverride[0], toastOverride[1]);
    }
    if (!accoladesModal.classList.contains("hidden")) renderAccoladesModal();
    if (profilePfpModal && !profilePfpModal.classList.contains("hidden")) renderProfilePfpModal();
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
    const accTok = document.getElementById("acc-tokens");
    if (accTok) accTok.textContent = `${Math.round(profile.tokens || 0).toLocaleString()} T`;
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
          <span class="accolade-status">${unlocked ? "UNLOCKED" : `${cur} / ${def.target} ${def.unit}`}</span>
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
    const upg = getRosterCarUpgrades(equippedOwnedCarId);
    const curLv = Math.max(0, Math.min(MAX_UPGRADE_STAGE, Number(upg[key]) || 0));
    if (curLv >= MAX_UPGRADE_STAGE) return;
    const costInfo = getUpgradeStageCost(equippedOwnedCarId, key, curLv);
    const cost = costInfo.credits;
    const useVoucher = (profile.freeVouchers || 0) > 0;
    if (!useVoucher && profile.credits < cost) return;
    if (useVoucher) {
      profile.freeVouchers -= 1;
    } else {
      profile.credits -= cost;
    }
    upg[key] = curLv + 1;
    upg.stageVersion = MAX_UPGRADE_STAGE;
    profile.upgrades = { ...upg };
    window.ApexPhysics.setUpgrades(player, profile.upgrades);
    saveProfile();
    audio.playUpgradeInstall();
    refreshProfileBadges();
    syncHubGarageMetrics();
    renderShopModal();
    const pi = getPlayerPi();
    net.submitResult({
      driver_level: profile.level,
      credits: profile.credits,
      pi_rating: pi.pi,
    });
    showProfileToast("UPGRADE INSTALLED", `${key.toUpperCase()} STAGE ${curLv + 1}/${MAX_UPGRADE_STAGE} · NOW ${pi.label}`);
  }

  function selectUnderglow(hex) {
    const nextUg = hex && hex !== "off" ? hex : "off";
    applyCarCustomization(selectedRosterCarId, { underglowColor: nextUg });
    audio.playUpgradeInstall();
    refreshProfileBadges();
    syncA9PaintAndUnderglowUi();
    renderShopModal();
    renderShowroomDetailScreen();
  }

  function toggleUnderglowQuick() {
    const cur = getCarCustomization(selectedRosterCarId);
    const isOn = cur.underglowColor && cur.underglowColor !== "off";
    const nextUg = isOn ? "off" : (lastUnderglowColor || "#00f0ff");
    applyCarCustomization(selectedRosterCarId, { underglowColor: nextUg });
    showProfileToast("NEON UNDERGLOW", nextUg !== "off" ? "UNDERGLOW ON" : "UNDERGLOW OFF");
    syncA9PaintAndUnderglowUi();
    renderShowroomDetailScreen();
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
      const activeUpg = getRosterCarUpgrades(equippedOwnedCarId);
      for (let i = 0; i < UPGRADE_DEFS.length; i++) {
        const def = UPGRADE_DEFS[i];
        const lv = Math.max(0, Math.min(MAX_UPGRADE_STAGE, Number(activeUpg[def.key]) || 0));
        const maxed = lv >= MAX_UPGRADE_STAGE;
        const costInfo = maxed ? { credits: 0 } : getUpgradeStageCost(equippedOwnedCarId, def.key, lv);
        const cost = costInfo.credits;
        const hasVoucher = (profile.freeVouchers || 0) > 0;
        const canAfford = !maxed && (hasVoucher || profile.credits >= cost);
        const card = document.createElement("div");
        card.className = "upgrade-item" + (maxed ? " maxed" : "");
        const pips = [0, 1, 2, 3, 4].map((p) => `<span class="upgrade-pip${p < lv ? " filled" : ""}"></span>`).join("");
        const btnLabel = maxed ? "MAXED" : hasVoucher ? "USE VOUCHER" : `STAGE ${lv + 1} · ${cost.toLocaleString()} C`;
        card.innerHTML = `
          <div class="upgrade-top">
            <span class="upgrade-name">${def.name}</span>
            <span class="upgrade-lvl">STAGE ${lv} / ${MAX_UPGRADE_STAGE}</span>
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
          <span class="mastery-tag">${owned ? "ACTIVE" : p.tag}</span>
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
    if (typeof renderMpLobbyLeftColumn === "function") renderMpLobbyLeftColumn();
    if (net && typeof net.updateLobbyProfile === "function" && net.isInRoom && net.isInRoom()) {
      net.updateLobbyProfile({ vehicle: selectedVehicle, livery: selectedLivery, tuning: selectedTuning, piRating: getPlayerPi().pi, driverLevel: profile.level });
    }
    net.submitResult({ driver_level: profile.level, credits: profile.credits, pi_rating: getPlayerPi().pi });
  }

  const AUTOSHOW_VISUALS = {
    "porsche-911": { rarity: "rarity-crimson", stars: 4, promo: "ICONIC S1", accent: "#fda4af", body: "#ffffff" },
    "apex-v10": { rarity: "rarity-sapphire", stars: 5, promo: "HYPER CLASS", accent: "#7dd3fc", body: "#f8fafc" },
    "valkyrie-gt": { rarity: "rarity-emerald", stars: 5, promo: "TRACK PRO", accent: "#6ee7b7", body: "#f8fafc" },
    "touge-rx": { rarity: "rarity-amber", stars: 4, promo: "DRIFT KING", accent: "#fde047", body: "#fffbeb" },
    "solaris-ev": { rarity: "rarity-epic", stars: 5, promo: "EPIC · EV", accent: "#f0abfc", body: "#faf5ff" },
    "raiden-rally": { rarity: "rarity-amber", stars: 4, promo: "LIMITED DEAL", accent: "#fde047", body: "#fff7ed" },
    "titan-v12": { rarity: "rarity-legendary", stars: 5, promo: "LEGENDARY · BEST VALUE", accent: "#fef08a", body: "#ffffff" },
  };

  function buildAutoshowCarSvg(vis) {
    return `
      <svg class="auto-car-svg" viewBox="0 0 160 64" fill="none" aria-hidden="true">
        <ellipse cx="82" cy="54" rx="64" ry="6" fill="rgba(0,0,0,0.38)" />
        <path d="M18 42 L26 28 L56 17 L102 16 L132 27 L146 34 L148 45 L16 45 Z" fill="${vis.body}" />
        <path d="M55 20 L98 19 L118 28 L46 28 Z" fill="#0f172a" opacity="0.88" />
        <path d="M22 36 L142 36 L145 41 L19 41 Z" fill="${vis.accent}" opacity="0.92" />
        <path d="M16 26 L28 24 L26 30 L18 30 Z" fill="#0f172a" />
        <circle cx="44" cy="46" r="10.5" fill="#0f172a" stroke="#e2e8f0" stroke-width="2.4" />
        <circle cx="44" cy="46" r="4" fill="${vis.accent}" />
        <circle cx="120" cy="46" r="10.5" fill="#0f172a" stroke="#e2e8f0" stroke-width="2.4" />
        <circle cx="120" cy="46" r="4" fill="${vis.accent}" />
      </svg>
    `;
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
      const speedPct = Math.min(100, Math.round((metrics.topSpeedKmh / 220) * 100));
      const accelPct = Math.max(18, Math.min(100, Math.round(((5.2 - metrics.zeroTo100Sec) / 3.2) * 100)));
      const gripPct = Math.min(100, Math.round(((def.gripPeak || 24) / 33) * 100));
      const canBuy = profile.credits >= price;
      const vis = AUTOSHOW_VISUALS[key] || { rarity: "rarity-sapphire", stars: 4, promo: def.classTag || "GARAGE", accent: "#7dd3fc", body: "#ffffff" };
      const starHtml = "★".repeat(vis.stars) + "☆".repeat(Math.max(0, 5 - vis.stars));
      const promoLabel = equipped ? "ACTIVE ON GRID" : vis.promo;
      const btnCls = equipped ? "upgrade-buy-btn is-equipped" : owned ? "upgrade-buy-btn is-drive" : "upgrade-buy-btn";

      const card = document.createElement("div");
      card.className = `auto-card ${vis.rarity}` + (equipped ? " equipped" : "") + (!owned ? " unowned" : "");
      card.innerHTML = `
        <div class="auto-card-banner">
          <div class="auto-banner-left">
            <span class="auto-promo-ribbon">${promoLabel}</span>
            <span class="auto-stars" aria-label="${vis.stars} star rating">${starHtml}</span>
          </div>
          ${buildAutoshowCarSvg(vis)}
        </div>
        <div class="auto-card-body">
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
            <button class="${btnCls}" type="button" ${equipped || (!owned && !canBuy) ? "disabled" : ""}>${equipped ? "EQUIPPED" : owned ? "DRIVE NOW" : `BUY · ${price.toLocaleString()} CR`}</button>
          </div>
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

  // Session 8 — 4 Calibrated Camera Views (Action / Close / Far / Immersive)
  const CAM_MODES = [
    { btn: "Act", name: "ACTION" },
    { btn: "Cls", name: "CLOSE" },
    { btn: "Far", name: "FAR" },
    { btn: "Imm", name: "IMMERSIVE" },
  ];

  function applyCameraView(nextIdx, { silent = false, persist = true } = {}) {
    const clamped = Math.max(0, Math.min(CAM_MODES.length - 1, Math.floor(Number(nextIdx) || 0)));
    camMode = clamped;
    const info = CAM_MODES[camMode];
    if (btnCam) btnCam.textContent = info.btn;
    const btnCamQ = document.getElementById("btn-cam-quick");
    if (btnCamQ) {
      btnCamQ.dataset.camMode = info.name;
      btnCamQ.setAttribute("title", `Camera: ${info.name} (C)`);
      btnCamQ.setAttribute("aria-label", `Switch camera view (${info.name})`);
    }
    if (camMode === 3 && player) engine.snapCamera(player, camMode);
    getUiSettings().cameraView = camMode;
    if (persist) saveProfile();
    if (typeof syncSettingsScreenUi === "function") syncSettingsScreenUi();
    if (!silent) showProfileToast("CAMERA VIEW", info.name);
    return camMode;
  }

  function cycleCamera() {
    applyCameraView((camMode + 1) % CAM_MODES.length, { silent: false, persist: true });
  }
  if (btnCam && CAM_MODES[camMode]) btnCam.textContent = CAM_MODES[camMode].btn;
  const _initCamQuick = document.getElementById("btn-cam-quick");
  if (_initCamQuick && CAM_MODES[camMode]) {
    _initCamQuick.dataset.camMode = CAM_MODES[camMode].name;
    _initCamQuick.setAttribute("title", `Camera: ${CAM_MODES[camMode].name} (C)`);
    _initCamQuick.setAttribute("aria-label", `Switch camera view (${CAM_MODES[camMode].name})`);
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
        sub: done ? `DISCOVERED · ${bf.relic}` : `Hidden Classic · +${bf.rewardCr.toLocaleString()} CR & Free Wheelspin`,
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
      desc: "Drive 1.5 km across any Horizon circuits (try Iceland, Neon Canyon, or Tokyo Expressway)",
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
      t1.textContent = profile.playlistTier1 ? "20 PTS · WHEELSPIN CLAIMED" : "20 PTS · CLAIM FREE WHEELSPIN";
    }
    const t2 = document.getElementById("btn-pl-tier2");
    if (t2) {
      t2.disabled = profile.playlistTier2 || pts < 40;
      t2.textContent = profile.playlistTier2 ? "40 PTS · GRAND PRIZE CLAIMED" : "40 PTS · CLAIM PRISM LIVERY + 10,000 CR";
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
          <span class="accolade-status">${claimed ? "CLAIMED" : `${cur} / ${def.target} ${def.unit}`}</span>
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
    dodo: {
      short: "Dodo",
      tag: "DODO · HANDHELD POTATO",
      spec: "0.65× Scale · No Shadows/Fog/Particles/Blur · Max FPS on Weak Handhelds",
    },
    low: {
      short: "Low",
      tag: "LOW · PERFORMANCE",
      spec: "1.0× Scale · Shadows Off · Post-FX Off · 45% Foliage · 780m View",
    },
    medium: {
      short: "Mid",
      tag: "MID · BALANCED",
      spec: "1.5× Scale · 1024px Shadows · Clean Bloom · 76% Foliage · 1100m View",
    },
    high: {
      short: "High",
      tag: "HIGH · CONSOLE STUDIO",
      spec: "2.0× Scale · 2048px Soft Shadows · Accent Lights + Bloom · 1450m View",
    },
    ultra: {
      short: "Ultra",
      tag: "ULTRA · IPAD A16 SHOWCASE",
      spec: "2.0× Retina · 2048px Ultra-Soft Shadows · Rich IBL + Bloom · 1680m View",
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
    const setGfxSpec = document.getElementById("set-gfx-spec");
    if (setGfxSpec) setGfxSpec.textContent = meta.tag;
    document.querySelectorAll("#set-gfx-seg [data-set-qual]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setQual === q);
    });
  }

  function setGraphicsPreset(nextQ) {
    const applied = engine.setQuality(nextQ);
    profile.graphicsQuality = applied;
    saveProfile();
    syncQualityUi();
  }

  function cycleQuality() {
    const order = ["dodo", "low", "medium", "high", "ultra"];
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
    iceland: "Icelandic Glacier",
    neon_canyon: "Neon Canyon & City",
    tokyo: "Tokyo Expressway",
    nevada: "Nevada Hydro-Dam",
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
    const mmShortcuts = document.getElementById("minimap-shortcuts");
    const mmTunnels = document.getElementById("minimap-tunnels");
    const mmBridges = document.getElementById("minimap-bridges");
    if (track.isArena) {
      document.getElementById("minimap-track-bg").setAttribute("d", "");
      document.getElementById("minimap-track").setAttribute("d", "");
      if (mmShortcuts) mmShortcuts.innerHTML = "";
      if (mmTunnels) mmTunnels.innerHTML = "";
      if (mmBridges) mmBridges.innerHTML = "";
      if (minimapDriftArc) minimapDriftArc.setAttribute("d", "");
      if (minimapSpeedArc) minimapSpeedArc.setAttribute("d", "");
      if (minimapTrap) minimapTrap.setAttribute("transform", "translate(-20,-20)");
      if (minimapArenaLayer) {
        const c = track.worldToMinimap(0, 0, 156);
        const edge = track.worldToMinimap(track.arenaRadius || 400, 0, 156);
        const outerR = Math.max(20, Math.abs(edge.mx - c.mx));
        const bowlR = outerR * (118 / 400);
        const crownR = Math.max(5.5, outerR * (26.5 / 400));
        const f8 = track.driftFigure8 || {
          loopA: { x: -205, z: -56, radius: 56 },
          loopB: { x: -205, z: 56, radius: 56 },
        };
        const f8A = f8.loopA || { x: -205, z: -56, radius: 56 };
        const f8B = f8.loopB || { x: -205, z: 56, radius: 56 };
        const f8a = track.worldToMinimap(f8A.x, f8A.z, 156);
        const f8b = track.worldToMinimap(f8B.x, f8B.z, 156);
        const f8r = outerR * ((f8A.radius || 56) / 400);
        const pd = track.parkingDeck || { minX: 152, maxX: 224, minZ: -96, maxZ: -26 };
        const pd0 = track.worldToMinimap(pd.minX, pd.minZ, 156);
        const pd1 = track.worldToMinimap(pd.maxX, pd.maxZ, 156);
        minimapArenaLayer.innerHTML = `
          <circle cx="${c.mx.toFixed(1)}" cy="${c.my.toFixed(1)}" r="${outerR.toFixed(1)}" fill="rgba(15,23,42,0.55)" stroke="rgba(148,163,184,0.6)" stroke-width="2.4" />
          <circle cx="${c.mx.toFixed(1)}" cy="${c.my.toFixed(1)}" r="${(outerR * 0.85).toFixed(1)}" fill="none" stroke="rgba(56,189,248,0.28)" stroke-width="1.2" stroke-dasharray="4 3" />
          <circle cx="${c.mx.toFixed(1)}" cy="${c.my.toFixed(1)}" r="${bowlR.toFixed(1)}" fill="rgba(51,65,85,0.45)" stroke="rgba(148,163,184,0.42)" stroke-width="1.2" />
          <circle cx="${f8a.mx.toFixed(1)}" cy="${f8a.my.toFixed(1)}" r="${f8r.toFixed(1)}" fill="none" stroke="rgba(245,158,11,0.72)" stroke-width="2" />
          <circle cx="${f8b.mx.toFixed(1)}" cy="${f8b.my.toFixed(1)}" r="${f8r.toFixed(1)}" fill="none" stroke="rgba(245,158,11,0.72)" stroke-width="2" />
          <rect x="${Math.min(pd0.mx, pd1.mx).toFixed(1)}" y="${Math.min(pd0.my, pd1.my).toFixed(1)}" width="${Math.abs(pd1.mx - pd0.mx).toFixed(1)}" height="${Math.abs(pd1.my - pd0.my).toFixed(1)}" fill="rgba(100,116,139,0.55)" stroke="rgba(226,232,240,0.45)" stroke-width="1.1" rx="2" />
          <circle cx="${c.mx.toFixed(1)}" cy="${c.my.toFixed(1)}" r="${crownR.toFixed(1)}" fill="rgba(251,191,36,0.34)" stroke="#fbbf24" stroke-width="1.8" />
        `;
      }
      if (minimapCheckpoints) minimapCheckpoints.innerHTML = "";
      return;
    }
    if (minimapArenaLayer) minimapArenaLayer.innerHTML = "";
    const parts = [];
    for (let i = 0; i < track.samples.length; i += 2) {
      const s = track.samples[i];
      const { mx, my } = track.worldToMinimap(s.x, s.z, 156);
      parts.push(`${i === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
    }
    const d = parts.join(" ") + " Z";
    document.getElementById("minimap-track-bg").setAttribute("d", d);
    document.getElementById("minimap-track").setAttribute("d", d);

    // Session 11 — Render branching split-shortcut paths, bridges & enclosed tunnels on circular radar minimap
    const buildSvgPathFromSamples = (sampleList, step = 1) => {
      if (!sampleList || sampleList.length < 2) return "";
      const seg = [];
      for (let i = 0; i < sampleList.length; i += step) {
        const pt = sampleList[i];
        const { mx, my } = track.worldToMinimap(pt.x, pt.z, 156);
        seg.push(`${seg.length === 0 ? "M" : "L"}${mx.toFixed(1)},${my.toFixed(1)}`);
      }
      const last = sampleList[sampleList.length - 1];
      const lp = track.worldToMinimap(last.x, last.z, 156);
      seg.push(`L${lp.mx.toFixed(1)},${lp.my.toFixed(1)}`);
      return seg.join(" ");
    };

    if (mmShortcuts) {
      const scHtml = [];
      const shortcuts = track.shortcuts || [];
      for (let i = 0; i < shortcuts.length; i++) {
        const sc = shortcuts[i];
        const scD = buildSvgPathFromSamples(sc.samples, 2);
        if (!scD) continue;
        scHtml.push(`<path class="mm-shortcut-bg" d="${scD}" fill="none" stroke="rgba(6, 18, 38, 0.72)" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round" />`);
        scHtml.push(`<path class="mm-shortcut-path" data-branch="${sc.id}" d="${scD}" fill="none" stroke="#22d3ee" stroke-width="2.4" stroke-dasharray="4 2.6" stroke-linecap="round" stroke-linejoin="round" />`);
      }
      mmShortcuts.innerHTML = scHtml.join("");
    }

    if (mmBridges) {
      const brHtml = [];
      const bridges = track.bridges || [];
      for (let i = 0; i < bridges.length; i++) {
        const br = bridges[i];
        const brD = buildSvgPathFromSamples(br.samples, 2);
        if (!brD) continue;
        const strokeCol = br.style === "overpass" ? "#38bdf8" : "#fbbf24";
        brHtml.push(`<path class="mm-bridge-span" d="${brD}" fill="none" stroke="${strokeCol}" stroke-opacity="0.82" stroke-width="3.6" stroke-linecap="round" />`);
      }
      mmBridges.innerHTML = brHtml.join("");
    }

    if (mmTunnels) {
      const tnHtml = [];
      const tunnels = track.tunnels || [];
      for (let i = 0; i < tunnels.length; i++) {
        const tn = tunnels[i];
        const tnD = buildSvgPathFromSamples(tn.samples, 2);
        if (!tnD) continue;
        const tnCol = tn.material === "ice" ? "#7dd3fc" : tn.material === "rock" ? "#f97316" : "#a78bfa";
        tnHtml.push(`<path class="mm-tunnel-span" d="${tnD}" fill="none" stroke="${tnCol}" stroke-opacity="0.58" stroke-width="5.2" stroke-linecap="butt" />`);
      }
      mmTunnels.innerHTML = tnHtml.join("");
    }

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

  function isRivalFreeMode() {
    if (activeSessionKind === "mp") {
      return activeMpMode === "free_roam" || activeMpMode === "arena" || activeMpMode === "drift";
    }
    return (
      activeSingleMode === "freeroam" ||
      activeSingleMode === "arena" ||
      activeSingleMode === "drift" ||
      activeSingleMode === "timeattack"
    );
  }

  function switchCircuit(circuitKey, syncNet) {
    if (!worldModel.circuits || !worldModel.circuits[circuitKey]) return;
    const alreadyLoaded =
      Boolean(track && track.key === circuitKey) &&
      Boolean(engine && typeof engine.getLoadedTrackKey === "function" && engine.getLoadedTrackKey() === circuitKey);
    selectedCircuit = circuitKey;
    if (alreadyLoaded) {
      if (typeof syncPlayModeUi === "function") syncPlayModeUi();
      refreshEnvUi();
      if (syncNet) net.syncEnvironment(todPreset, weather, selectedCircuit);
      return;
    }
    track = window.ApexTrack.createCircuitTrack(worldModel, selectedCircuit);
    if (track.barnFind && profile.barnFindsFound[track.barnFind.id]) {
      track.barnFind.discovered = true;
    }
    engine.loadTrack(track);
    player = window.ApexPhysics.createPlayerVehicle(track, carModels, selectedVehicle, tuningModels, selectedTuning);
    if (typeof window.ApexPhysics.setRosterCarStats === "function") {
      window.ApexPhysics.setRosterCarStats(player, getCarById(selectedRosterCarId));
    }
    window.ApexPhysics.setUpgrades(player, getRosterCarUpgrades(selectedRosterCarId));
    window.ApexPhysics.setProTune(player, profile.proTune);
    window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
    window.ApexPhysics.setTransmissionMode(player, profile.transmission);
    rivals = isRivalFreeMode() ? [] : window.ApexPhysics.createAiRivals(track, carModels);
    traffic = track.isArena ? [] : window.ApexTraffic.createTraffic(track, 6);
    document.body.dataset.rivalCount = String(rivals.length);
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
    if (typeof syncPlayModeUi === "function") syncPlayModeUi();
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
        if (typeof net !== "undefined" && net && typeof net.isInRoom === "function" && net.isInRoom()) {
          const code = net.getRoomCode();
          if (code) net.joinRoom(code, getActiveCallsign(), selectedVehicle, selectedLivery, selectedTuning);
        }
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
      const gTag = document.getElementById("garage-class-tag");
      if (gTag) gTag.textContent = `${pi.label} · ${cat}`;
    }
    syncA9PaintAndUnderglowUi();
    syncHubGarageMetrics();
  }

  const A9_SPEC_PRESETS = {
    "porsche-911": { cls: "CLASS A", name: "NISSAN GT-R (R35)", topSpeed: 202, accel: 3.3, handling: 91, nitro: 95 },
    "apex-v10": { cls: "CLASS S", name: "APEX V10 STRADALE", topSpeed: 210, accel: 2.8, handling: 93, nitro: 94 },
    "valkyrie-gt": { cls: "CLASS S", name: "VALKYRIE GT-R AERO", topSpeed: 206, accel: 2.7, handling: 97, nitro: 92 },
    "touge-rx": { cls: "CLASS A", name: "KUROGANE RX-DRIFT", topSpeed: 193, accel: 3.4, handling: 95, nitro: 90 },
    "solaris-ev": { cls: "CLASS S", name: "SOLARIS HYPER-E", topSpeed: 212, accel: 2.2, handling: 92, nitro: 98 },
    "raiden-rally": { cls: "CLASS A", name: "RAIDEN RS-4 RALLY", topSpeed: 197, accel: 2.8, handling: 96, nitro: 91 },
    "titan-v12": { cls: "CLASS S+", name: "TITAN V12 BARCHETTA", topSpeed: 215, accel: 2.5, handling: 94, nitro: 97 },
  };

  function syncA9PaintAndUnderglowUi() {
    const curHex = String(selectedLivery || "").toLowerCase();
    let matchedName = curHex.toUpperCase();
    document.querySelectorAll("#a9-paint-swatches [data-a9-paint]").forEach((btn) => {
      const hex = String(btn.dataset.a9Paint || "").toLowerCase();
      const on = hex === curHex;
      btn.classList.toggle("active", on);
      if (on && btn.dataset.a9PaintName) matchedName = btn.dataset.a9PaintName;
    });
    const pNameEl = document.getElementById("a9-paint-name");
    if (pNameEl) pNameEl.textContent = matchedName;

    const ugVal = profile.underglowUnlocked ? (profile.underglowColor || "off") : "off";
    const curUg = String(ugVal).toLowerCase();
    let ugName = curUg === "off" ? "OFF" : "ELECTRIC CYAN";
    document.querySelectorAll("#a9-underglow-swatches [data-a9-ug]").forEach((btn) => {
      const hex = String(btn.dataset.a9Ug || "").toLowerCase();
      const on = hex === curUg;
      btn.classList.toggle("active", on);
      if (on && btn.dataset.a9UgName) ugName = btn.dataset.a9UgName;
    });
    const ugNameEl = document.getElementById("a9-underglow-name");
    if (ugNameEl) ugNameEl.textContent = ugName;
  }

  function syncHubGarageMetrics() {
    const m = window.ApexPhysics.estimateCarMetrics(player);
    const elTop = document.getElementById("hub-top-speed");
    const elZero = document.getElementById("hub-zero-100");
    const elLat = document.getElementById("hub-lat-g");
    if (elTop) elTop.textContent = `${m.topSpeedKmh} km/h`;
    if (elZero) elZero.textContent = `${m.zeroTo100Sec.toFixed(2)} s`;
    if (elLat) elLat.textContent = `${m.latGripG.toFixed(2)} G`;
    const pt = profile.proTune || { finalDrive: 1.0, tireGripBias: 0.0 };
    const slFd = document.getElementById("hub-sl-fd");
    const vFd = document.getElementById("hub-val-fd");
    if (slFd) slFd.value = String((pt.finalDrive || 1.0).toFixed(2));
    if (vFd) vFd.textContent = `${(pt.finalDrive || 1.0).toFixed(2)}×`;
    const slGr = document.getElementById("hub-sl-grip");
    const vGr = document.getElementById("hub-val-grip");
    if (slGr) slGr.value = String(Math.round((pt.tireGripBias || 0) * 100));
    if (vGr) vGr.textContent = `${(pt.tireGripBias || 0) >= 0 ? "+" : ""}${Math.round((pt.tireGripBias || 0) * 100)}%`;
    const fin = (profile.paintStudio && profile.paintStudio.finish) || "metallic";
    const fTag = document.getElementById("garage-finish-tag");
    if (fTag) fTag.textContent = fin.toUpperCase();
    document.querySelectorAll("#garage-finish-row [data-gfinish]").forEach((b) => {
      b.classList.toggle("active", b.dataset.gfinish === fin);
    });

    // Update Neon Rush Main Hub Left Spec Card, Class Shield, 4 Stat Bars, Carousel Nameplate & Dual Unlock Bar
    const rosterCar = getCarById(selectedRosterCarId);
    const owned = isRosterCarOwned(rosterCar.id);
    const carUpg = (profile.carUpgrades && profile.carUpgrades[rosterCar.id]) || profile.upgrades || {};
    const st = computeCarStats(rosterCar, carUpg);
    const ownedTotalHub = CAR_ROSTER.filter((c) => isRosterCarOwned(c.id)).length;

    const elCls = document.getElementById("a9-spec-class");
    const elName = document.getElementById("a9-spec-name");
    if (elCls) elCls.textContent = rosterCar.classLabel;
    if (elName) elName.textContent = rosterCar.shortName;

    const elHubMake = document.getElementById("ah-spec-make");
    const elHubModel = document.getElementById("ah-spec-model");
    if (elHubMake) elHubMake.textContent = rosterCar.make;
    if (elHubModel) elHubModel.textContent = rosterCar.model;

    const shieldEl = document.getElementById("ah-class-shield");
    const letterEl = document.getElementById("ah-spec-class-letter");
    if (shieldEl) {
      shieldEl.className = `ah-class-shield is-class-${rosterCar.carClass.toLowerCase()} ah-sr-shield`;
    }
    if (letterEl) letterEl.textContent = rosterCar.carClass;

    const rankCurEl = document.getElementById("ah-spec-rank-cur");
    const rankMaxEl = document.getElementById("ah-spec-rank-max");
    if (rankCurEl) rankCurEl.textContent = st.currentRank.toLocaleString();
    if (rankMaxEl) rankMaxEl.textContent = st.maxRank.toLocaleString();

    const hubStarsRow = document.getElementById("ah-spec-stars-row");
    if (hubStarsRow) {
      let starsHtml = "";
      for (let i = 1; i <= 5; i++) {
        starsHtml += `<span class="ah-sr-star${i <= rosterCar.starTier ? " is-filled" : ""}" aria-hidden="true">★</span>`;
      }
      hubStarsRow.innerHTML = starsHtml;
    }

    const hubColLabel = document.getElementById("ah-spec-col-label");
    const hubColVal = document.getElementById("ah-spec-col-val");
    const hubColFill = document.getElementById("ah-spec-col-fill");
    const hubColPct = Math.max(10, Math.round((ownedTotalHub / CAR_ROSTER.length) * 100));
    if (hubColLabel) hubColLabel.textContent = owned ? "CAR COLLECTION" : "UNLOCK STATUS";
    if (hubColVal) {
      hubColVal.textContent = owned
        ? `${ownedTotalHub} / ${CAR_ROSTER.length}`
        : `${formatCompactPrice(rosterCar.priceCredits)} C · ${rosterCar.priceTokens} T`;
    }
    if (hubColFill) setTelemetryBarScale(hubColFill, owned ? hubColPct : 0);

    const ownBadgeEl = document.getElementById("ah-spec-own-badge");
    if (ownBadgeEl) {
      ownBadgeEl.textContent = owned ? "OWNED" : "LOCKED";
      ownBadgeEl.classList.toggle("is-owned", owned);
      ownBadgeEl.classList.toggle("is-locked", !owned);
    }

    const elSpeedV = document.getElementById("a9-stat-speed-val");
    const elAccelV = document.getElementById("a9-stat-accel-val");
    const elHandV = document.getElementById("a9-stat-handling-val");
    const elNitroV = document.getElementById("a9-stat-nitro-val");
    if (elSpeedV) elSpeedV.textContent = formatSpeedText(st.topSpeedKmh, true);
    if (elAccelV) elAccelV.textContent = `${st.accelSec.toFixed(2)}s`;
    if (elHandV) elHandV.textContent = `${st.handlingG.toFixed(2)}G`;
    if (elNitroV) elNitroV.textContent = `+${formatSpeedText(st.nitroBonusKmh, true)}`;

    const barSpeed = document.getElementById("a9-bar-speed");
    const barAccel = document.getElementById("a9-bar-accel");
    const barHand = document.getElementById("a9-bar-handling");
    const barNitro = document.getElementById("a9-bar-nitro");
    setTelemetryBarScale(barSpeed, st.speedPct);
    setTelemetryBarScale(barAccel, st.accelPct);
    setTelemetryBarScale(barHand, st.handlingPct);
    setTelemetryBarScale(barNitro, st.nitroPct);

    const hubSpecCard = document.getElementById("a9-spec-card");
    if (hubSpecCard) {
      hubSpecCard.classList.add("hidden");
      hubSpecCard.hidden = true;
    }
    const unlockBar = document.getElementById("ah-hub-unlock-bar");
    const btnBuyCr = document.getElementById("btn-hub-buy-credits");
    const btnBuyTok = document.getElementById("btn-hub-buy-tokens");
    const valBuyCr = document.getElementById("ah-buy-credits-val");
    const valBuyTok = document.getElementById("ah-buy-tokens-val");
    if (unlockBar) unlockBar.classList.add("hidden");
    if (!owned) {
      if (valBuyCr) valBuyCr.textContent = `${rosterCar.priceCredits.toLocaleString()} C`;
      if (valBuyTok) valBuyTok.textContent = `${rosterCar.priceTokens.toLocaleString()} T`;
      if (btnBuyCr) btnBuyCr.disabled = (profile.credits || 0) < rosterCar.priceCredits;
      if (btnBuyTok) btnBuyTok.disabled = (profile.tokens || 0) < rosterCar.priceTokens;
    }

    const raceLabel = document.getElementById("ah-race-btn-label");
    if (raceLabel) raceLabel.textContent = owned ? "RACE" : "RACE";
    renderCarSelectorCarousel();
    if (typeof renderGarageCollectionScreen === "function") renderGarageCollectionScreen();
    if (typeof renderShowroomDetailScreen === "function") renderShowroomDetailScreen();
  }

  function selectRosterCar(carId, opts = {}) {
    const car = getCarById(carId);
    selectedRosterCarId = car.id;
    const owned = isRosterCarOwned(car.id);
    const mpSelectable = Boolean(opts.forMultiplayer || isMultiplayerCarSelection());
    selectedVehicle = resolvePhysicsVehicleKey(car.id, carModels);
    const carUpg = getRosterCarUpgrades(car.id);
    const cust = getCarCustomization(car.id);
    const kit = SHOWROOM_BODY_KITS.find((k) => k.id === cust.aeroKit) || SHOWROOM_BODY_KITS[0];
    selectedTuning = (kit && kit.tuning) || tuningModels.defaultPreset || "balanced";
    window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, selectedTuning);
    if (typeof window.ApexPhysics.setRosterCarStats === "function") {
      window.ApexPhysics.setRosterCarStats(player, car);
    }
    syncPlayerRosterAudioProfile(car.id);
    window.ApexPhysics.setUpgrades(player, carUpg);
    applyCarCustomization(car.id, null, { save: false });

    if (owned) {
      equippedOwnedCarId = car.id;
      profile.selectedCarId = car.id;
      profile.upgrades = { ...carUpg };
      saveProfile();
    }
    if (owned || mpSelectable) {
      if (typeof net !== "undefined" && net && typeof net.isInRoom === "function" && net.isInRoom()) {
        if (typeof net.updateLobbyProfile === "function") {
          net.updateLobbyProfile({
            callsign: getActiveCallsign(),
            pfpId: profile.pfpId,
            driverLevel: profile.level,
            piRating: getPlayerPi().pi,
            vehicle: selectedVehicle,
            livery: selectedLivery,
            tuning: selectedTuning,
            customization: { ...cust, carId: selectedRosterCarId },
          });
        } else {
          const code = net.getRoomCode();
          if (code) net.joinRoom(code, getActiveCallsign(), selectedVehicle, selectedLivery, selectedTuning);
        }
      }
    }
    if (typeof renderMpLobbyLeftColumn === "function") renderMpLobbyLeftColumn();

    if (engine && typeof engine.loadRosterGlbForHeroCar === "function") {
      engine.loadRosterGlbForHeroCar(car.glbPath || "").then(() => {
        if (typeof renderShowroomDetailScreen === "function") {
          renderShowroomDetailScreen();
        }
      });
    }

    hudCarName.textContent = car.shortName;
    syncA9PaintAndUnderglowUi();
    syncHubGarageMetrics();

    if (opts.scrollIntoView) {
      const card = document.querySelector(`#ah-car-carousel [data-roster-id="${car.id}"]`);
      if (card && typeof card.scrollIntoView === "function") {
        card.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
      const gcCard = document.querySelector(`#gc-car-strip [data-gc-car-id="${car.id}"]`);
      if (gcCard && typeof gcCard.scrollIntoView === "function") {
        gcCard.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    }
  }

  function buyRosterCar(carId, currency) {
    const car = getCarById(carId);
    if (isRosterCarOwned(car.id)) return { ok: true, alreadyOwned: true };
    if (currency === "tokens") {
      if ((profile.tokens || 0) < car.priceTokens) return { ok: false, reason: "insufficient_tokens" };
      profile.tokens -= car.priceTokens;
    } else {
      if ((profile.credits || 0) < car.priceCredits) return { ok: false, reason: "insufficient_credits" };
      profile.credits -= car.priceCredits;
    }
    if (!Array.isArray(profile.ownedVehicles)) profile.ownedVehicles = [DEFAULT_STARTER_CAR_ID];
    if (!profile.ownedVehicles.includes(car.id)) profile.ownedVehicles.push(car.id);
    profile.selectedCarId = car.id;
    equippedOwnedCarId = car.id;
    saveProfile();
    refreshProfileBadges();
    selectRosterCar(car.id, { scrollIntoView: true });
    return { ok: true, carId: car.id, currency };
  }

  function renderCarSelectorCarousel() {
    const wrap = document.getElementById("ah-car-carousel");
    const ownedCountEl = document.getElementById("ah-owned-counter");
    const ownedTotal = CAR_ROSTER.filter((c) => isRosterCarOwned(c.id)).length;
    if (ownedCountEl) ownedCountEl.textContent = `${ownedTotal}/${CAR_ROSTER.length}`;
    if (!wrap) return;

    wrap.innerHTML = "";
    for (const car of CAR_ROSTER) {
      const owned = isRosterCarOwned(car.id);
      const active = car.id === selectedRosterCarId;
      const card = document.createElement("button");
      card.type = "button";
      card.role = "option";
      card.setAttribute("aria-selected", String(active));
      card.dataset.rosterId = car.id;
      card.className =
        `ah-car-card is-class-${car.carClass.toLowerCase()}` +
        (active ? " active" : "") +
        (owned ? " is-owned" : " is-locked");
      const priceHtml = owned
        ? `<span class="ah-car-card-price">${car.baseSpeedKmh} KM/H</span>`
        : `<span class="ah-car-card-price">${formatCompactPrice(car.priceCredits)} C<em>${car.priceTokens} T</em></span>`;
      card.innerHTML = `
        ${renderCarThumbnailSvg(car)}
        <div class="ah-car-card-top">
          <span class="ah-car-class-pill">${car.classLabel}</span>
          <span class="ah-car-status-tag ${owned ? "is-owned" : "is-locked"}">${owned ? "OWNED" : "LOCKED"}</span>
        </div>
        <div class="ah-car-card-foot">
          <span class="ah-car-card-name">${car.shortName}</span>
          ${priceHtml}
        </div>
      `;
      card.addEventListener("pointerenter", () => {
        if (engine && typeof engine.loadRosterGlbForHeroCar === "function" && car.glbPath) {
          engine.loadRosterGlbForHeroCar(car.glbPath, { background: true });
        }
      });
      card.addEventListener("click", () => selectRosterCar(car.id, { scrollIntoView: true }));
      wrap.appendChild(card);
    }
  }

  function updateLiveRoomCountBadge(rooms) {
    const arr = Array.isArray(rooms) ? rooms : [];
    const liveCountBadge = document.getElementById("a9-mp-count-badge");
    if (liveCountBadge) {
      const liveCount = Math.max(1, arr.length);
      liveCountBadge.textContent = `${liveCount} LIVE`;
    }
  }

  async function refreshLanShareUrl() {
    const lanUrlEl = document.getElementById("mp-lan-url");
    if (lanUrlEl && (!lanUrlEl.textContent || lanUrlEl.textContent === "LOCAL HOST")) {
      lanUrlEl.textContent = typeof location !== "undefined" ? `${location.origin}/` : "/";
    }
    try {
      const res = await fetch("/api/rooms");
      if (res.ok) {
        const data = await res.json();
        if (lanUrlEl && data && Array.isArray(data.lan_urls) && data.lan_urls.length) {
          lanUrlEl.textContent = data.lan_urls[0];
        }
        if (data && Array.isArray(data.rooms)) {
          updateLiveRoomCountBadge(data.rooms);
        }
      }
    } catch {
      // Ignore offline LAN fetch failures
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

  function formatVehicleDisplayName(vehicleKey, playerObj) {
    const customCarId = playerObj && playerObj.customization && playerObj.customization.carId;
    if (customCarId) {
      const catCar = getCarById(customCarId);
      if (catCar) return `${catCar.make} ${catCar.model}`.toUpperCase();
    }
    if (playerObj && playerObj.id && net && typeof net.getMyId === "function" && playerObj.id === net.getMyId()) {
      const myCar = getCarById(selectedRosterCarId);
      if (myCar) return `${myCar.make} ${myCar.model}`.toUpperCase();
    }
    const vDef = carModels && carModels.vehicles && carModels.vehicles[vehicleKey];
    if (vDef && vDef.name) return vDef.name.toUpperCase();
    return String(vehicleKey || "APEX GT-R").replace(/-/g, " ").toUpperCase();
  }

  const MP_LOBBY_TRACKS = [
    { key: "iceland", title: "Icelandic Volcanic Glacier", env: "GLACIER" },
    { key: "neon_canyon", title: "Neon Canyon & Coastal City", env: "NEON CITY" },
    { key: "tokyo", title: "Tokyo Rain-Slicked Expressway", env: "TOKYO RAIN" },
    { key: "nevada", title: "Nevada Desert Hydro-Dam & Solar Gorge", env: "NEVADA DUSK" },
  ];
  let selectedMpBoosters = [];
  let mpReadyLocal = false;
  let mpVoteOffset = 0;
  let lobbyChatMessages = [];
  let lobbyTrackVotes = {};
  let lobbyCountdownTargetMs = 0;
  let lobbyCountdownTimer = null;

  function getMpLobbyProfileMeta() {
    const pi = getPlayerPi();
    const myVote = MP_LOBBY_TRACKS.some((t) => t.key === selectedCircuit) ? selectedCircuit : "iceland";
    return {
      pfpId: profile.pfpId || "apex_driver",
      driverLevel: Math.max(0, Number(profile.level) || 0),
      piRating: pi.pi,
      boosters: selectedMpBoosters.slice(),
      customization: {
        ...getCarCustomization(selectedRosterCarId),
        carId: selectedRosterCarId,
      },
      trackVote: myVote,
    };
  }

  function renderMpLobbyLeftColumn() {
    const pfpEl = document.getElementById("mp-self-pfp");
    const nameEl = document.getElementById("mp-self-name");
    const lvlEl = document.getElementById("mp-self-level");
    const piEl = document.getElementById("mp-self-rating");
    if (pfpEl) pfpEl.innerHTML = renderPfpSvg(profile.pfpId, 38);
    if (nameEl) nameEl.textContent = getActiveCallsign();
    if (lvlEl) lvlEl.textContent = `LVL ${Math.max(0, Number(profile.level) || 0)}`;
    const pi = getPlayerPi();
    if (piEl) piEl.textContent = pi.label;

    const car = getCarById(selectedRosterCarId);
    const st = computeCarStats(car, getRosterCarUpgrades(car.id));
    const clsEl = document.getElementById("mp-self-car-class");
    const cNameEl = document.getElementById("mp-self-car-name");
    const cSubEl = document.getElementById("mp-self-car-sub");
    const spdEl = document.getElementById("mp-stat-spd");
    const accEl = document.getElementById("mp-stat-acc");
    const grpEl = document.getElementById("mp-stat-grp");
    if (clsEl) clsEl.textContent = car.carClass || "D";
    if (cNameEl) cNameEl.textContent = `${car.make} ${car.model}`.toUpperCase();
    const ownedInCareer = isRosterCarOwned(car.id);
    if (cSubEl) cSubEl.textContent = ownedInCareer
      ? `${car.classLabel} · STAGE ${st.stage}/${st.maxStage} · ${st.topSpeedKmh} KM/H`
      : `${car.classLabel} · MP FREE · ${st.topSpeedKmh} KM/H`;
    if (spdEl) spdEl.style.width = `${Math.max(12, Math.min(100, Math.round(st.speedPct)))}%`;
    if (accEl) accEl.style.width = `${Math.max(12, Math.min(100, Math.round(st.accelPct)))}%`;
    if (grpEl) grpEl.style.width = `${Math.max(12, Math.min(100, Math.round(st.handlingPct)))}%`;

    const grid = document.getElementById("mp-boosters-grid");
    const countEl = document.getElementById("mp-boosters-active-count");
    if (countEl) countEl.textContent = `${selectedMpBoosters.length} / 3 ACTIVE`;
    if (grid) {
      grid.querySelectorAll("[data-booster]").forEach((btn) => {
        const on = selectedMpBoosters.includes(btn.dataset.booster);
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", String(on));
      });
    }
  }

  function isLobbyHost() {
    const inRoom = Boolean(net && typeof net.isInRoom === "function" && net.isInRoom());
    if (!inRoom) return true;
    if (net && typeof net.getIsHost === "function" && net.getIsHost()) return true;
    const myId = net && typeof net.getMyId === "function" ? net.getMyId() : "";
    return Boolean(myId && latestRoster.some((p) => p.id === myId && p.is_host));
  }

  function updateMpCountdownBadge() {
    const cdEl = document.getElementById("mp-lobby-countdown");
    if (!cdEl) return;
    if (lobbyCountdownTargetMs > 0) {
      const remMs = lobbyCountdownTargetMs - Date.now();
      if (remMs > 0) {
        cdEl.textContent = `STARTS IN ${Math.ceil(remMs / 1000)}S`;
        cdEl.classList.add("is-counting");
        return;
      }
      cdEl.textContent = "LAUNCHING...";
      cdEl.classList.add("is-counting");
      return;
    }
    cdEl.classList.remove("is-counting");
    const inRoom = net && typeof net.isInRoom === "function" && net.isInRoom();
    if (!inRoom) {
      cdEl.textContent = "SOLO / READY";
    } else if (isLobbyHost()) {
      cdEl.textContent = "HOST CONTROLS";
    } else {
      cdEl.textContent = mpReadyLocal ? "WAITING HOST" : "READY UP";
    }
  }

  function renderMpVoteTrackStrip() {
    const strip = document.getElementById("mp-vote-track-strip");
    const selLabel = document.getElementById("mp-vote-selected-label");
    const myId = net && typeof net.getMyId === "function" ? net.getMyId() : "";
    const me = myId ? latestRoster.find((p) => p.id === myId) : null;
    const myVote = (me && me.track_vote) || selectedCircuit;
    const activeMeta = MP_LOBBY_TRACKS.find((t) => t.key === selectedCircuit) || MP_LOBBY_TRACKS[0];
    if (selLabel) selLabel.textContent = activeMeta.title.toUpperCase();
    if (!strip) return;

    strip.innerHTML = "";
    const visibleCount = MP_LOBBY_TRACKS.length;
    for (let i = 0; i < visibleCount; i++) {
      const item = MP_LOBBY_TRACKS[(mpVoteOffset + i) % MP_LOBBY_TRACKS.length];
      const votes = Number(lobbyTrackVotes[item.key] || 0);
      const isSelected = item.key === selectedCircuit || item.key === myVote;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mp-vote-card" + (isSelected ? " active" : "") + (item.key === selectedCircuit ? " is-winner" : "");
      btn.dataset.voteTrack = item.key;
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.innerHTML = `
        <div class="mp-vote-top">
          <span class="mp-vote-env">${item.env}</span>
          <span class="mp-vote-tally">${votes} ${votes === 1 ? "VOTE" : "VOTES"}</span>
        </div>
        <strong class="mp-vote-title">${item.title}</strong>
      `;
      btn.addEventListener("click", () => {
        if (worldModel && worldModel.circuits && worldModel.circuits[item.key]) {
          switchCircuit(item.key, true);
        }
        if (net && typeof net.voteTrack === "function" && net.isInRoom && net.isInRoom()) {
          net.voteTrack(item.key);
        } else {
          lobbyTrackVotes = { [item.key]: 1 };
        }
        renderMpVoteTrackStrip();
      });
      strip.appendChild(btn);
    }
  }

  function renderMpOpponentCards() {
    const grid = document.getElementById("mp-opponent-cards");
    const oppCountEl = document.getElementById("mp-opp-count");
    const myId = net && typeof net.getMyId === "function" ? net.getMyId() : "";
    const inRoom = net && typeof net.isInRoom === "function" && net.isInRoom();
    const list = latestRoster.slice(0, 8);
    if (oppCountEl) oppCountEl.textContent = `Opponents: ${list.length}/8`;
    if (mpSelfHostBadge) {
      mpSelfHostBadge.classList.toggle("hidden", !(inRoom && isLobbyHost()));
    }

    const readyBtn = document.getElementById("btn-mp-ready");
    if (readyBtn) {
      const me = myId ? list.find((p) => p.id === myId) : null;
      const effectiveReady = me ? Boolean(me.ready) : mpReadyLocal;
      readyBtn.classList.toggle("active", effectiveReady);
      readyBtn.setAttribute("aria-pressed", String(effectiveReady));
      readyBtn.textContent = effectiveReady ? "READY ✓" : "READY";
    }

    if (!grid) return;
    grid.innerHTML = "";
    for (let slot = 0; slot < 8; slot++) {
      const p = list[slot];
      const card = document.createElement("div");
      if (!p) {
        card.className = "mp-opp-card is-empty";
        card.innerHTML = `<span>SLOT ${slot + 1} · ${selectedIncludeBots ? "AI FILL" : "OPEN"}</span>`;
        grid.appendChild(card);
        continue;
      }
      const isMe = Boolean(p.id && p.id === myId);
      const isHost = Boolean(p.is_host);
      const isReady = Boolean(p.ready);
      const statusText = isReady ? "READY" : (isHost ? "HOST" : (p.status || "LOBBY"));
      const lvl = Math.max(0, Number(p.driver_level) || 0);
      const pi = Math.max(100, Number(p.pi_rating) || 980);
      const carName = formatVehicleDisplayName(p.vehicle, p);
      const pfpSvg = renderPfpSvg(p.pfp_id || "apex_driver", 24);
      card.className = `mp-opp-card${isMe ? " is-me" : ""}${isReady ? " is-ready" : ""}${isHost ? " is-host" : ""}`;
      card.innerHTML = `
        <div class="mp-opp-top">
          <div class="mp-opp-pfp" aria-hidden="true">${pfpSvg}</div>
          <div class="mp-opp-id">
            <strong class="mp-opp-name">${String(p.callsign || "RACER").replace(/[<>&"]/g, "")}${isMe ? " (YOU)" : ""}</strong>
            <span class="mp-opp-lvl-pi">LVL ${lvl} · PI ${pi}</span>
          </div>
        </div>
        <div class="mp-opp-bottom">
          <span class="mp-opp-car">${carName}</span>
          <div class="mp-opp-tags">
            <span class="mp-opp-lan-tag">LAN</span>
            ${isHost ? `<span class="mp-opp-host-badge">HOST</span>` : ""}
            ${(!isHost || isReady) ? `<span class="mp-opp-status ${isReady ? "is-ready" : ""}">${statusText}</span>` : ""}
          </div>
        </div>
      `;
      grid.appendChild(card);
    }
    renderMpLobbyLeftColumn();
    updateMpCountdownBadge();
    const leaveBtn = document.getElementById("btn-mp-leave");
    if (leaveBtn) leaveBtn.disabled = !inRoom;
  }

  function renderMpChatFeed() {
    const feed = document.getElementById("mp-chat-feed");
    if (!feed) return;
    feed.innerHTML = "";
    if (!lobbyChatMessages.length) {
      feed.innerHTML = `<div class="mp-chat-empty">Join or host a room to chat over LAN.</div>`;
      return;
    }
    for (let i = 0; i < lobbyChatMessages.length; i++) {
      const m = lobbyChatMessages[i];
      const row = document.createElement("div");
      row.className = "mp-chat-msg";
      const author = document.createElement("span");
      author.className = "mp-chat-author";
      author.textContent = `${String(m.callsign || "RACER").toUpperCase()}:`;
      const txt = document.createElement("span");
      txt.textContent = String(m.text || "");
      row.appendChild(author);
      row.appendChild(txt);
      feed.appendChild(row);
    }
    feed.scrollTop = feed.scrollHeight;
  }

  function sendMpLobbyChatMessage(rawText) {
    const inp = document.getElementById("mp-chat-input");
    const msg = String(rawText != null ? rawText : (inp ? inp.value : "")).trim().slice(0, 140);
    if (!msg) return;
    if (inp && rawText == null) inp.value = "";
    if (net && typeof net.sendLobbyChat === "function" && net.isInRoom && net.isInRoom()) {
      net.sendLobbyChat(msg);
      return;
    }
    lobbyChatMessages.push({ callsign: getActiveCallsign(), text: msg });
    if (lobbyChatMessages.length > 40) lobbyChatMessages.shift();
    renderMpChatFeed();
  }

  function renderMpRosterTable() {
    const tbody = document.getElementById("mp-roster-tbody");
    const codeEl = document.getElementById("mp-active-code");
    const countEl = document.getElementById("mp-player-count");
    const leaveBtn = document.getElementById("btn-mp-leave");
    const activeCode = net && typeof net.getRoomCode === "function" ? net.getRoomCode() : "";
    const myId = net && typeof net.getMyId === "function" ? net.getMyId() : "";

    if (codeEl) codeEl.textContent = activeCode || "LOCAL";
    if (countEl) countEl.textContent = `${latestRoster.length} / 8`;
    if (leaveBtn) leaveBtn.disabled = !activeCode;
    renderMpOpponentCards();

    if (!tbody) return;
    tbody.innerHTML = "";
    if (!latestRoster.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 3;
      td.className = "flat-mp-empty";
      td.textContent = "Click HOST ROOM to generate a 4-letter code or enter a code and click JOIN.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (let i = 0; i < latestRoster.length; i++) {
      const p = latestRoster[i];
      const tr = document.createElement("tr");
      if (p.id && p.id === myId) tr.className = "is-me";

      const tdName = document.createElement("td");
      tdName.textContent = p.id === myId ? `${p.callsign} (YOU)` : p.callsign;

      const tdCar = document.createElement("td");
      tdCar.textContent = formatVehicleDisplayName(p.vehicle, p);

      const tdStatus = document.createElement("td");
      tdStatus.className = "flat-mp-status-cell";
      tdStatus.textContent = p.ready ? "READY" : (p.status || (p.eliminated ? "OUT" : p.is_host ? "HOST" : "LOBBY"));

      tr.appendChild(tdName);
      tr.appendChild(tdCar);
      tr.appendChild(tdStatus);
      tbody.appendChild(tr);
    }
  }

  const net = window.ApexNet.createNetClient({
    onStatus: (label) => {
      const el = document.getElementById("title-ws-status");
      if (el) el.textContent = String(label || "").toUpperCase();
    },
    onError: (msg) => {
      const el = document.getElementById("title-ws-status");
      if (el) el.textContent = String(msg || "ERROR").toUpperCase();
    },
    onPing: (ms) => {
      const pingMs = Math.max(1, Math.round(Number(ms) || 0));
      hudPing.textContent = `${pingMs} ms`;
      const badge = document.getElementById("mp-ping-badge");
      if (badge) badge.textContent = `${pingMs} MS`;
      if (a9PingVal) a9PingVal.textContent = `${pingMs}MS`;
      if (a9HudConn) {
        const bars = pingMs <= 45 ? 4 : pingMs <= 95 ? 3 : pingMs <= 160 ? 2 : 1;
        a9HudConn.dataset.bars = String(bars);
      }
    },
    onRoomsList: (rooms) => {
      updateLiveRoomCountBadge(rooms);
    },
    onPeerLeft: (id) => {
      if (engine && typeof engine.removeRemoteCar === "function") {
        engine.removeRemoteCar(id);
      }
    },
    onLobbyChat: (ev) => {
      lobbyChatMessages.push({
        callsign: ev.callsign || "RACER",
        text: ev.text || "",
      });
      if (lobbyChatMessages.length > 40) lobbyChatMessages.shift();
      renderMpChatFeed();
    },
    onRoomState: (st) => {
      latestRoster = st.players || [];
      const selfId = net && typeof net.getMyId === "function" ? net.getMyId() : "";
      const myEntry = selfId ? latestRoster.find((p) => p.id === selfId) : null;
      if (myEntry) mpReadyLocal = Boolean(myEntry.ready);
      const newHostId = st.hostId || (latestRoster.find((p) => p.is_host) || {}).id || "";
      if (prevHostId && newHostId && prevHostId !== newHostId && selfId && newHostId === selfId) {
        showProfileToast("HOST PROMOTED", "You are now the LAN Room Host!");
      }
      prevHostId = newHostId;
      if (typeof st.includeBots === "boolean") {
        selectedIncludeBots = st.includeBots;
      }
      lobbyTrackVotes = st.trackVotes || {};
      lobbyCountdownTargetMs = st.lobbyCountdownMs || 0;
      if (Array.isArray(st.chat)) {
        lobbyChatMessages = st.chat.slice(-40);
        renderMpChatFeed();
      }
      hudRoom.textContent = st.room || "LOCAL";
      hudPlayers.textContent = `${latestRoster.length} ${latestRoster.length === 1 ? "RACER" : "RACERS"}`;
      const wsStatusEl = document.getElementById("title-ws-status");
      if (wsStatusEl) wsStatusEl.textContent = st.room ? (st.roomLocked ? "LOCKED · LOADING" : "IN ROOM") : "CONNECTED";
      const roomInp = document.getElementById("input-room");
      if (roomInp && st.room && document.activeElement !== roomInp) {
        roomInp.value = st.room;
      }
      if (st.todPreset && worldModel.timePresets[st.todPreset]) todPreset = st.todPreset;
      if (st.weather === "clear" || st.weather === "rain") weather = st.weather;
      const validMp = ["free_roam", "custom_race", "sprint", "drift", "elimination", "arena"];
      if (st.mpMode && validMp.includes(st.mpMode)) {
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
      if (st.phase === "loading") {
        const loadedSet = new Set(st.loadedPlayers || []);
        const mappedPlayers = latestRoster.map((p) => ({
          id: p.id,
          callsign: p.callsign,
          loaded: loadedSet.has(p.id) || p.status === "LOADED",
          is_host: Boolean(p.is_host),
        }));
        handleMpMapLoading({
          isStart: !mpLoadState.active || (st.loadToken > 0 && st.loadToken !== mpLoadState.loadToken),
          circuit: st.circuit || selectedCircuit,
          mpMode: st.mpMode || selectedMpMode,
          includeBots: st.includeBots !== false,
          laps: st.customLaps || selectedCustomLaps,
          elimIntervalMs: st.elimIntervalMs || selectedElimIntervalSec * 1000,
          localDeadlineMs: st.loadDeadlineMs ? st.loadDeadlineMs - net.getClockOffsetMs() : Date.now() + 15000,
          loadToken: Number(st.loadToken) || 0,
          loadedIds: st.loadedPlayers || [],
          loadedCount: mappedPlayers.filter((p) => p.loaded).length,
          totalPlayers: Math.max(1, mappedPlayers.length),
          players: mappedPlayers,
        });
      }
      if (typeof syncMpLobbyUi === "function") syncMpLobbyUi();
      renderMpRosterTable();

      const rosterEl = document.getElementById("lobby-roster");
      if (rosterEl) {
        rosterEl.innerHTML = "";
        for (let i = 0; i < latestRoster.length; i++) {
          const p = latestRoster[i];
          const row = document.createElement("div");
          row.textContent = `${p.is_host ? "[HOST] " : ""}${p.callsign} · ${p.vehicle} · PAD #${(p.spawn_index || 0) + 1}`;
          rosterEl.appendChild(row);
        }
      }
      if (!boardModal.classList.contains("hidden")) renderLeaderboard();
    },
    onBotsToggled: (botsOn) => {
      selectedIncludeBots = Boolean(botsOn);
      if (typeof syncMpLobbyUi === "function") syncMpLobbyUi();
      showProfileToast("AI BOT CARS", selectedIncludeBots ? "Fill Empty Slots With Bots: ON" : "Fill Empty Slots With Bots: OFF");
    },
    onHostMigrated: (newHostId) => {
      const myId = net && typeof net.getMyId === "function" ? net.getMyId() : "";
      if (myId && newHostId === myId) {
        showProfileToast("HOST PROMOTED", "You are now the LAN Room Host!");
      }
      if (typeof syncMpLobbyUi === "function") syncMpLobbyUi();
    },
    onWorldMeta: (meta) => {
      if (mpElim && mpElim.active && mpElim.serverAuthoritative && meta.nextElimTs > 0) {
        mpElim.nextElimMs = meta.nextElimTs - (meta.clockOffsetMs || 0);
        if (meta.elimRound > 0) mpElim.round = meta.elimRound;
      }
    },
    onMapLoading: (info) => {
      handleMpMapLoading(info);
    },
    onMpModeStart: (ev) => {
      clearMpLoadingState();
      if (typeof ev.includeBots === "boolean") {
        activeMpIncludeBots = ev.includeBots;
      }
      if (ev.circuit && ev.circuit !== selectedCircuit && worldModel.circuits[ev.circuit]) {
        switchCircuit(ev.circuit, false);
      }
      launchMpModeLocally(ev.mpMode || "free_roam", {
        includeBots: ev.includeBots !== false,
      });
    },
    onRaceCountdown: (localStartTs, circuitKey, opts) => {
      clearMpLoadingState();
      if (circuitKey && circuitKey !== selectedCircuit && worldModel.circuits[circuitKey]) {
        switchCircuit(circuitKey, false);
      }
      const modeName = (opts && opts.mpMode) || "custom_race";
      const useBots = opts && typeof opts.includeBots === "boolean" ? opts.includeBots : selectedIncludeBots;
      activeMpIncludeBots = Boolean(useBots);
      launchMpModeLocally(modeName, {
        localStartTs,
        includeBots: activeMpIncludeBots,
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
    const safeSec = Math.max(0, Number(sec) || 0);
    const mins = Math.floor(safeSec / 60);
    const rem = safeSec % 60;
    const whole = Math.floor(rem);
    const millis = Math.floor((rem - whole) * 1000);
    return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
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
    const inRoom = Boolean(net && typeof net.isInRoom === "function" && net.isInRoom());
    const hostNow = isLobbyHost();
    if (mpModeGrid) {
      mpModeGrid.querySelectorAll("[data-mp-mode]").forEach((btn) => {
        const active = btn.dataset.mpMode === selectedMpMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-checked", String(active));
        btn.disabled = inRoom && !hostNow;
      });
    }
    if (mpLapsPanel) mpLapsPanel.classList.toggle("hidden", selectedMpMode !== "custom_race");
    if (mpElimPanel) mpElimPanel.classList.toggle("hidden", selectedMpMode !== "elimination");
    if (mpLapsNum) mpLapsNum.textContent = String(selectedCustomLaps);
    if (mpLapsReadout) mpLapsReadout.textContent = `${selectedCustomLaps} ${selectedCustomLaps === 1 ? "Lap" : "Laps"}`;
    if (btnLapsDec) btnLapsDec.disabled = inRoom && !hostNow;
    if (btnLapsInc) btnLapsInc.disabled = inRoom && !hostNow;
    if (mpLapsPresets) {
      mpLapsPresets.querySelectorAll("[data-laps]").forEach((btn) => {
        btn.classList.toggle("active", Number(btn.dataset.laps) === selectedCustomLaps);
        btn.disabled = inRoom && !hostNow;
      });
    }
    if (mpElimReadout) mpElimReadout.textContent = `Every ${selectedElimIntervalSec}s`;
    if (mpElimPresets) {
      mpElimPresets.querySelectorAll("[data-elim-sec]").forEach((btn) => {
        btn.classList.toggle("active", Number(btn.dataset.elimSec) === selectedElimIntervalSec);
        btn.disabled = inRoom && !hostNow;
      });
    }
    if (btnMpBotsToggle) {
      btnMpBotsToggle.textContent = selectedIncludeBots ? "FILL BOTS: ON" : "FILL BOTS: OFF";
      btnMpBotsToggle.classList.toggle("active", selectedIncludeBots);
      btnMpBotsToggle.setAttribute("aria-pressed", String(selectedIncludeBots));
      btnMpBotsToggle.dataset.botsOn = String(selectedIncludeBots);
      btnMpBotsToggle.disabled = inRoom && !hostNow;
      btnMpBotsToggle.title = (inRoom && !hostNow)
        ? "Host controlled: Fill Empty Slots With Bot Cars"
        : "Toggle filling empty grid slots with AI Bot Cars";
    }

    const canStart = !inRoom || hostNow;
    if (btnStart) {
      btnStart.classList.toggle("hidden", !canStart);
      btnStart.disabled = !canStart;
      if (selectedMpMode === "free_roam") {
        btnStart.textContent = "Enter Free Roam";
      } else if (selectedMpMode === "custom_race") {
        btnStart.textContent = `Start ${selectedCustomLaps}-Lap Race`;
      } else if (selectedMpMode === "sprint") {
        btnStart.textContent = "Start Sprint Race";
      } else if (selectedMpMode === "drift") {
        btnStart.textContent = "Start Drift Trial";
      } else if (selectedMpMode === "arena") {
        btnStart.textContent = "Start Arena Showdown";
      } else {
        btnStart.textContent = "Start Elimination Race";
      }
    }
    const readyBtn = document.getElementById("btn-mp-ready");
    if (readyBtn) {
      readyBtn.classList.toggle("hidden", !inRoom || hostNow);
    }
    if (mpWaitHostMsg) {
      mpWaitHostMsg.classList.toggle("hidden", !inRoom || hostNow);
      if (inRoom && !hostNow) {
        mpWaitHostMsg.textContent = mpReadyLocal
          ? "Ready · Waiting for Host to start..."
          : "Waiting for Host to start...";
      }
    }
    renderMpCircuitStrip();
    renderMpVoteTrackStrip();
    renderMpOpponentCards();
  }

  function applyMyGridSlotOffset(modeName) {
    const myId = net.getMyId();
    const me = myId ? latestRoster.find((p) => p.id === myId) : null;
    const preferredIdx = me && typeof me.spawn_index === "number"
      ? me.spawn_index
      : (net.getMySpawnIndex ? net.getMySpawnIndex() : 0);
    const pads = window.ApexTrack.buildSpawnGrid(track, modeName || "freeroam");
    const activeOthers = [];
    for (let i = 0; i < rivals.length; i++) activeOthers.push(rivals[i]);
    const rem = net.getInterpolatedRemotes();
    for (let i = 0; i < rem.length; i++) activeOthers.push(rem[i]);
    const chosen = window.ApexTrack.resolveSafeSpawn(preferredIdx, pads, activeOthers, 5.5);
    window.ApexPhysics.placeCarAtSpawnPad(player, chosen, track, 3.0);
    // Sync exact track starting-grid position to server immediately so peers see side-by-side grid placement without anti-cheat clamping
    if (net && typeof net.isInRoom === "function" && net.isInRoom()) {
      if (typeof net.sendVehicleReset === "function") net.sendVehicleReset(player);
      if (typeof net.emitVehicleState === "function") {
        net.emitVehicleState(player, { throttle: 0, brake: 0, handbrake: 0, steer: 0, nitro: false });
      }
    }
  }

  function resetPlayerCarUpright() {
    if (mode !== "playing" && mode !== "paused") return;
    const activeOthers = [];
    for (let i = 0; i < rivals.length; i++) activeOthers.push(rivals[i]);
    const rem = net.getInterpolatedRemotes();
    for (let i = 0; i < rem.length; i++) activeOthers.push(rem[i]);
    window.ApexPhysics.resetCarToSafeNode(player, track, activeOthers, 3.0);
    engine.snapCamera(player, camMode);
    if (net && typeof net.sendVehicleReset === "function") {
      net.sendVehicleReset(player);
    }
    audio.playRewindSweep();
    showProfileToast("VEHICLE RESET", "UPRIGHT ON TRACK · 3.0s GHOST PROTECTION ACTIVE");
    if (mode === "paused") setMode("playing");
  }

  function computeLiveStanding(remotes) {
    const myCallsign = (document.getElementById("input-callsign")?.value || profile.callsign || "YOU").trim() || "YOU";
    const myCar = getCarById(selectedRosterCarId);
    const localPing = net && typeof net.getPingMs === "function" && net.getPingMs() > 0 ? net.getPingMs() : 12;
    const localPlayerObj = (!mpElim || !mpElim.playerEliminated)
      ? {
          ...player,
          id: "__player__",
          callsign: myCallsign,
          pfpId: profile.pfpId || "apex_driver",
          driverLevel: Math.max(0, Number(profile.level) || 0),
          carClass: (myCar && myCar.carClass) || "A",
          vehicleName: myCar ? `${myCar.make} ${myCar.model}` : (player.spec ? player.spec.name : "Apex GT"),
          pingMs: localPing,
        }
      : null;

    const remList = Array.isArray(remotes) ? remotes : [];
    const aiList = [];
    const botsAllowed = !(activeSessionKind === "mp" && !activeMpIncludeBots);
    const maxAiSlots = botsAllowed
      ? (remList.length > 0 ? Math.max(0, 8 - (1 + remList.length)) : rivals.length)
      : 0;
    for (let i = 0; i < Math.min(rivals.length, maxAiSlots); i++) {
      const bot = rivals[i];
      if (!bot || bot.eliminated) continue;
      aiList.push({
        ...bot,
        id: `ai_${i}`,
        index: i,
        name: bot.name || `RIVAL ${i + 1}`,
        pfpId: bot.pfpId || "apex_helmet_cyan",
        driverLevel: Math.max(0, Number(bot.driverLevel ?? (i + 2))),
        carClass: bot.carClass || "A",
        vehicleName: bot.spec ? bot.spec.name : (bot.vehicle || "GT Rival"),
      });
    }

    const ladder = window.ApexNet && typeof window.ApexNet.computeRaceLadder === "function"
      ? window.ApexNet.computeRaceLadder(localPlayerObj, remList, aiList, track, {
          maxGrid: 8,
          totalCheckpoints: (raceSession && raceSession.totalCheckpoints) || 8,
          localPingMs: localPing,
        })
      : { position: 1, total: 1, entries: [] };

    const entries = ladder.entries.map((e) => {
      const aiMatch = String(e.id).startsWith("ai_") ? Number(String(e.id).slice(3)) : undefined;
      return {
        ...e,
        kind: e.isPlayer ? "player" : (e.isRemote ? "remote" : "ai"),
        index: aiMatch,
      };
    });

    const myIdx = entries.findIndex((e) => e.id === "__player__" || e.isPlayer);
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

  function getCircuitMetaForLoading(circuitKey) {
    const key = circuitKey || selectedCircuit || "iceland";
    const def = (worldModel.circuits && worldModel.circuits[key]) || {};
    const name = String(def.name || CIRCUIT_SHORT[key] || key).toUpperCase();
    const rawSub = String(def.subtitle || "APEX HORIZON CIRCUIT").trim();
    const cleanedSub = rawSub.replace(/^5\.0\s*km\s*/i, "").trim() || rawSub;
    return {
      name,
      subtitle: cleanedSub.toUpperCase(),
      lengthLabel: "5.0 KM",
    };
  }

  function updateMpLoadingOverlay() {
    if (!mpLoadingBanner) return;
    if (!mpLoadState.active) {
      document.body.dataset.loadingMap = "0";
      mpLoadingBanner.classList.add("hidden");
      return;
    }
    document.body.dataset.loadingMap = "1";
    mpLoadingBanner.classList.remove("hidden");
    const cKey = mpLoadState.circuit || selectedCircuit || "iceland";
    const meta = getCircuitMetaForLoading(cKey);
    const circuitLabel = (CIRCUIT_SHORT[cKey] || cKey || "CIRCUIT").toUpperCase();
    if (mpLoadingTrackName) mpLoadingTrackName.textContent = meta.name;
    if (mpLoadingTrackSub) mpLoadingTrackSub.textContent = meta.subtitle;
    if (mpLoadingTrackLen) mpLoadingTrackLen.textContent = meta.lengthLabel;

    if (mpLoadState.isSinglePlayer) {
      const pct = Math.max(12, Math.min(100, Math.round(Number(mpLoadState.progressPct) || 24)));
      if (mpLoadingKicker) {
        mpLoadingKicker.textContent = activeTestDriveCarId
          ? "TEST DRIVE DEPLOY"
          : (pendingCareerEvent || activeCareerRun)
            ? "CAREER EVENT DEPLOY"
            : "SOLO RACE DEPLOY";
      }
      if (mpLoadingTitle) {
        mpLoadingTitle.textContent = pct >= 98
          ? "TRACK READY · STARTING GRID..."
          : "GENERATING TRACK & TEXTURES...";
      }
      if (mpLoadingSub) {
        mpLoadingSub.textContent = `${circuitLabel} · ${meta.lengthLabel} · COMPILING SHADERS & PHYSICS`;
      }
      if (mpLoadingBarFill) {
        mpLoadingBarFill.style.width = `${pct}%`;
      }
      if (mpLoadingPlayers) {
        mpLoadingPlayers.innerHTML = "";
        mpLoadingPlayers.classList.add("hidden");
      }
      return;
    }

    const total = Math.max(1, Number(mpLoadState.totalPlayers) || 1);
    const loaded = Math.max(0, Math.min(total, Number(mpLoadState.loadedCount) || 0));
    const pct = mpLoadState.localLoaded
      ? Math.max(60, Math.round((loaded / total) * 100))
      : Math.max(18, Math.min(58, Math.round(Number(mpLoadState.progressPct) || 28)));
    const botsLabel = mpLoadState.includeBots ? "AI BOTS: ON" : "HUMANS ONLY";
    if (mpLoadingKicker) {
      mpLoadingKicker.textContent = "MULTIPLAYER SYNC";
    }
    if (mpLoadingTitle) {
      mpLoadingTitle.textContent = mpLoadState.localLoaded
        ? `WAITING FOR RACERS (${loaded}/${total})...`
        : "GENERATING TRACK & TEXTURES...";
    }
    if (mpLoadingSub) {
      mpLoadingSub.textContent = `${circuitLabel} · ${meta.lengthLabel} · ${botsLabel}`;
    }
    if (mpLoadingBarFill) {
      mpLoadingBarFill.style.width = `${pct}%`;
    }
    if (mpLoadingPlayers) {
      mpLoadingPlayers.classList.remove("hidden");
      mpLoadingPlayers.innerHTML = "";
      const list = mpLoadState.players || [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const chip = document.createElement("span");
        chip.className = `mp-load-chip ${p.loaded ? "ready" : "loading"}`;
        chip.textContent = `${String(p.callsign || "RACER").toUpperCase()} · ${p.loaded ? "READY" : "LOADING"}`;
        mpLoadingPlayers.appendChild(chip);
      }
    }
  }

  function clearMpLoadingState() {
    mpLoadState.active = false;
    mpLoadState.isSinglePlayer = false;
    mpLoadState.localLoaded = false;
    mpLoadState.progressPct = 0;
    mpLoadState.players = [];
    document.body.dataset.loadingMap = "0";
    if (mpLoadingBanner) mpLoadingBanner.classList.add("hidden");
  }

  function handleMpMapLoading(info) {
    if (!info) return;
    const token = Number(info.loadToken) || 0;
    const isFreshBarrier = Boolean(info.isStart) || !mpLoadState.active || (token > 0 && token !== mpLoadState.loadToken);
    const targetCircuit = (info.circuit && worldModel.circuits && worldModel.circuits[info.circuit])
      ? info.circuit
      : selectedCircuit;

    activeSessionKind = "mp";
    activeMpIncludeBots = info.includeBots !== false;
    mpLoadState.active = true;
    mpLoadState.isSinglePlayer = false;
    mpLoadState.circuit = targetCircuit;
    mpLoadState.mpMode = info.mpMode || selectedMpMode || "custom_race";
    mpLoadState.includeBots = activeMpIncludeBots;
    mpLoadState.loadedCount = Number(info.loadedCount) || 0;
    mpLoadState.totalPlayers = Math.max(1, Number(info.totalPlayers) || latestRoster.length || 1);
    mpLoadState.deadlineMs = Number(info.localDeadlineMs) || (Date.now() + 15000);
    mpLoadState.players = Array.isArray(info.players) ? info.players : [];

    if (!isFreshBarrier) {
      updateMpLoadingOverlay();
      return;
    }

    mpLoadState.loadToken = token;
    mpLoadState.localLoaded = false;
    mpLoadState.progressPct = 24;
    closeTitleSubModals();
    setA9Drawer(null);
    arcade = null;
    eliminator = null;
    duel = null;
    driftTrial = null;
    raceSession = null;
    arenaSession = null;
    mpElim = null;
    lastPodiumPayload = null;
    countdownTargetMs = 0;
    if (countdownBanner) countdownBanner.classList.add("hidden");
    setMode("playing", { skipRender: true });
    updateMpLoadingOverlay();

    const activeToken = token;
    const mpLoadStartMs = performance.now();
    const runMapLoadStep = () => {
      if (!mpLoadState.active || mpLoadState.loadToken !== activeToken) return;
      mpLoadState.progressPct = 62;
      updateMpLoadingOverlay();
      try {
        if (targetCircuit !== selectedCircuit) {
          switchCircuit(targetCircuit, false);
        }
        restartGrid();
        if (!activeMpIncludeBots || mpLoadState.mpMode === "free_roam" || mpLoadState.mpMode === "drift" || mpLoadState.mpMode === "arena") {
          rivals = [];
        } else {
          const humanCount = Math.max(1, latestRoster.length);
          rivals = humanCount >= 8 ? [] : rivals.slice(0, Math.max(0, 8 - humanCount));
        }
        const gridKind =
          mpLoadState.mpMode === "arena" ? "arena"
          : mpLoadState.mpMode === "free_roam" ? "freeroam"
          : mpLoadState.mpMode === "drift" ? "drift"
          : mpLoadState.mpMode === "sprint" ? "sprint"
          : "circuit";
        applyMyGridSlotOffset(gridKind);
        player.vx = 0;
        player.vy = 0;
        player.vz = 0;
        player.speedKmh = 0;
        if (engine && typeof engine.warmTrackShaders === "function") {
          engine.warmTrackShaders(todPreset, weather);
        }
        engine.snapCamera(player, camMode);
        updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
        if (typeof syncRenderNow === "function") syncRenderNow();
      } catch (loadErr) {
        console.error("MP map load error:", loadErr);
      }

      const signalLoaded = () => {
        if (!mpLoadState.active || mpLoadState.loadToken !== activeToken) return;
        mpLoadState.localLoaded = true;
        updateMpLoadingOverlay();
        if (net && typeof net.sendMapLoaded === "function") {
          net.sendMapLoaded(targetCircuit, activeToken);
        }
      };
      const elapsedMs = performance.now() - mpLoadStartMs;
      const minHoldMs = Math.max(420, 620 - elapsedMs);
      setTimeout(signalLoaded, minHoldMs);
    };

    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(runMapLoadStep));
    } else {
      setTimeout(runMapLoadStep, 16);
    }
  }

  function launchMpModeLocally(mpMode, opts) {
    clearMpLoadingState();
    closeTitleSubModals();
    const o = opts || {};
    activeSessionKind = "mp";
    activeMpMode = mpMode || "free_roam";
    if (typeof o.includeBots === "boolean") {
      activeMpIncludeBots = o.includeBots;
    } else {
      activeMpIncludeBots = Boolean(selectedIncludeBots);
    }
    arcade = null;
    eliminator = null;
    duel = null;
    driftTrial = null;
    raceSession = null;
    arenaSession = null;
    mpElim = null;
    lastPodiumPayload = null;
    customFinishSubtitle = "";
    if (btnDuel) btnDuel.classList.remove("active");

    if (activeMpMode === "drift") {
      restartGrid();
      rivals = [];
      traffic = [];
      player.unlimitedLaps = true;
      window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, "drift");
      if (typeof window.ApexPhysics.setRosterCarStats === "function") {
        window.ApexPhysics.setRosterCarStats(player, getCarById(selectedRosterCarId));
      }
      window.ApexPhysics.setUpgrades(player, getRosterCarUpgrades(selectedRosterCarId));
      window.ApexPhysics.setProTune(player, profile.proTune);
      window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
      applyMyGridSlotOffset("drift");
      if (o.localStartTs > 0) {
        countdownTargetMs = o.localStartTs;
        lastCountdownStep = 4;
      }
      driftTrial = window.ApexPhysics.createDriftTrialSession(90);
      engine.snapCamera(player, camMode);
      audio.playDuelStart();
      showProfileToast("DRIFT TRIAL · 90S", "BUILD 1x–5x COMBOS · STRAIGHTEN CLEANLY TO BANK POINTS");
    } else if (activeMpMode === "sprint") {
      restartGrid();
      beginCountdown(o.localStartTs || Date.now() + 3100);
      player.unlimitedLaps = false;
      player.maxLaps = 1;
      showRacingLine = true;
      if (btnLine) btnLine.classList.toggle("active", true);
      const humanCount = Math.max(1, latestRoster.length);
      rivals = (!activeMpIncludeBots || humanCount >= 8) ? [] : rivals.slice(0, Math.max(0, 8 - humanCount));
      applyMyGridSlotOffset("sprint");
      raceSession = window.ApexPhysics.createRaceSession("sprint", track, 1, rivals);
      engine.snapCamera(player, camMode);
      showProfileToast("SPRINT RACE", `POINT-TO-POINT · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
    } else if (activeMpMode === "free_roam") {
      restartGrid();
      rivals = [];
      player.unlimitedLaps = true;
      player.maxLaps = 999;
      showRacingLine = false;
      if (btnLine) btnLine.classList.toggle("active", false);
      traffic = track.isArena ? [] : window.ApexTraffic.createTraffic(track, 6);
      applyMyGridSlotOffset("freeroam");
      engine.snapCamera(player, camMode);
      showProfileToast("FREE ROAM", `OPEN CRUISE · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
    } else if (activeMpMode === "custom_race") {
      restartGrid();
      const laps = Math.max(1, Math.min(10, Number(o.laps) || selectedCustomLaps || 3));
      selectedCustomLaps = laps;
      beginCountdown(o.localStartTs || Date.now() + 3100);
      player.unlimitedLaps = false;
      player.maxLaps = laps;
      showRacingLine = true;
      if (btnLine) btnLine.classList.toggle("active", true);
      const humanCount = Math.max(1, latestRoster.length);
      if (!activeMpIncludeBots || humanCount >= 8) {
        rivals = [];
      } else if (humanCount >= 1) {
        rivals = rivals.slice(0, Math.max(0, 8 - humanCount));
      }
      applyMyGridSlotOffset("circuit");
      raceSession = window.ApexPhysics.createRaceSession("circuit", track, laps, rivals);
      engine.snapCamera(player, camMode);
      showProfileToast("CIRCUIT RACE", `${laps} ${laps === 1 ? "LAP" : "LAPS"} · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
    } else if (activeMpMode === "elimination") {
      restartGrid();
      const intervalMs = Math.max(15000, Math.min(60000, Number(o.elimIntervalMs) || selectedElimIntervalSec * 1000));
      const startTs = o.localStartTs || Date.now() + 3100;
      beginCountdown(startTs);
      player.unlimitedLaps = true;
      player.maxLaps = 999;
      showRacingLine = true;
      if (btnLine) btnLine.classList.toggle("active", true);
      const humanCount = Math.max(1, latestRoster.length);
      const serverAuth = humanCount >= 2;
      if (serverAuth || !activeMpIncludeBots) {
        rivals = [];
      }
      applyMyGridSlotOffset("circuit");
      engine.snapCamera(player, camMode);
      const totalRacers = (serverAuth || !activeMpIncludeBots) ? humanCount : 1 + rivals.length;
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
    if (typeof window.ApexPhysics.applyRaceBoosters === "function") {
      window.ApexPhysics.applyRaceBoosters(player, selectedMpBoosters);
    }
    if (!selectedMpBoosters.includes("nitro_starter") && net && net.isInRoom && net.isInRoom()) {
      player.nitro = 60;
    }
    document.body.dataset.gameMode = activeMpMode;
    document.body.dataset.rivalCount = String(rivals.length);
    updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
    if (typeof syncRenderNow === "function") syncRenderNow();
  }

  function openSinglePlayerModal() {
    setHorizonMenuOpen(false);
    closeTitleSubModals();
    renderSpCircuitStrip();
    if (singleplayerModal) singleplayerModal.classList.remove("hidden");
  }

  function launchSinglePlayerMode(spMode, launchOpts) {
    if (audio && typeof audio.unlockFromGesture === "function") audio.unlockFromGesture();
    closeTitleSubModals();
    activeSessionKind = "sp";
    const isTestDrive = Boolean((launchOpts && launchOpts.testDrive) || activeTestDriveCarId);
    if (isTestDrive) {
      const targetId = (launchOpts && launchOpts.testDriveCarId) || activeTestDriveCarId || selectedRosterCarId;
      if (targetId && selectedRosterCarId !== targetId) {
        selectRosterCar(targetId, { scrollIntoView: false });
      }
    } else if (!isRosterCarOwned(selectedRosterCarId)) {
      selectRosterCar(equippedOwnedCarId);
    }
    const careerEv = pendingCareerEvent;
    pendingCareerEvent = null;
    activeCareerRun = careerEv
      ? {
          event: careerEv,
          mode: careerEv.mode,
          peakSpeedKmh: 0,
          driftMeters: 0,
          wrecks: 0,
          knockouts: 0,
          nitroBursts: 0,
          wasNitroActive: false,
          infectedTimer: careerEv.mode === "infected" ? 26.0 : 0,
          infectedTags: 0,
          passedRivals: new Set(),
          koCooldowns: new Map(),
          lastHudUpdateMs: 0,
        }
      : null;

    const hudCareerPill = document.getElementById("hud-career-pill");
    const hudCareerModeEl = document.getElementById("hud-career-mode");
    const hudCareerObjEl = document.getElementById("hud-career-obj");
    if (hudCareerPill) {
      hudCareerPill.classList.toggle("hidden", !activeCareerRun);
      if (activeCareerRun) {
        if (hudCareerModeEl) {
          hudCareerModeEl.textContent = activeCareerRun.event.modeLabel;
          hudCareerModeEl.style.color = activeCareerRun.event.modeColor || "#7dd3fc";
        }
        if (hudCareerObjEl) {
          hudCareerObjEl.textContent = `${activeCareerRun.event.eventCode} · ${activeCareerRun.event.title}`;
        }
      }
    }

    activeSingleMode = spMode || "freeroam";
    arcade = null;
    eliminator = null;
    mpElim = null;
    duel = null;
    driftTrial = null;
    raceSession = null;
    arenaSession = null;
    lastPodiumPayload = null;
    customFinishSubtitle = "";
    if (btnDuel) btnDuel.classList.remove("active");

    if (spMode === "race" || spMode === "circuit") {
      if (track.isArena && worldModel.circuits && worldModel.circuits.iceland) {
        switchCircuit("iceland", false);
      }
      const laps = activeCareerRun
        ? Math.max(1, Number(activeCareerRun.event.laps) || 2)
        : Math.max(1, Math.min(10, Number(selectedPlayLaps) || 3));
      beginCountdown(Date.now() + 3100);
      player.unlimitedLaps = false;
      player.maxLaps = laps;
      showRacingLine = true;
      if (btnLine) btnLine.classList.toggle("active", true);
      applyMyGridSlotOffset("circuit");
      raceSession = window.ApexPhysics.createRaceSession("circuit", track, laps, rivals);
      if (activeCareerRun && activeCareerRun.mode === "elimination") {
        mpElim = {
          active: true,
          serverAuthoritative: false,
          intervalMs: 18000,
          nextElimMs: Date.now() + 3100 + 18000,
          round: 1,
          totalRacers: 1 + rivals.length,
          aliveCount: 1 + rivals.length,
          playerEliminated: false,
          eliminatedPlace: 0,
          lastBeepSec: 99,
        };
      }
      engine.snapCamera(player, camMode);
      const toastHead = activeCareerRun
        ? `CAREER · ${activeCareerRun.event.modeLabel}`
        : "CIRCUIT RACE";
      const toastSub = activeCareerRun
        ? `${activeCareerRun.event.title} · ${activeCareerRun.event.location}`
        : `${laps} ${laps === 1 ? "LAP" : "LAPS"} · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`;
      showProfileToast(toastHead, toastSub);
      document.body.dataset.gameMode = activeCareerRun ? `career-${activeCareerRun.mode}` : activeSingleMode;
      document.body.dataset.rivalCount = String(rivals.length);
      updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
      if (typeof syncRenderNow === "function") syncRenderNow();
      return;
    }

    if (spMode === "sprint") {
      if (track.isArena && worldModel.circuits && worldModel.circuits.iceland) {
        switchCircuit("iceland", false);
      }
      beginCountdown(Date.now() + 3100);
      if (activeCareerRun && activeCareerRun.mode === "versus" && rivals.length > 1) {
        rivals = rivals.slice(0, 1);
        if (rivals[0]) {
          rivals[0].name = `SEASON ${activeCareerRun.event.seasonNum} BOSS [ACE]`;
        }
      }
      player.unlimitedLaps = false;
      player.maxLaps = 1;
      showRacingLine = true;
      if (btnLine) btnLine.classList.toggle("active", true);
      applyMyGridSlotOffset("sprint");
      raceSession = window.ApexPhysics.createRaceSession("sprint", track, 1, rivals);
      engine.snapCamera(player, camMode);
      showProfileToast(
        activeCareerRun && activeCareerRun.mode === "versus" ? "1v1 VERSUS DUEL" : "SPRINT RACE",
        activeCareerRun
          ? `${activeCareerRun.event.title} · BEAT THE SEASON BOSS`
          : `CHECKPOINT RUN · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`
      );
      document.body.dataset.gameMode = activeCareerRun ? `career-${activeCareerRun.mode}` : activeSingleMode;
      document.body.dataset.rivalCount = String(rivals.length);
      updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
      if (typeof syncRenderNow === "function") syncRenderNow();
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
      showRacingLine = false;
      if (btnLine) btnLine.classList.toggle("active", false);
      window.ApexPhysics.setVehicleSpec(player, carModels, selectedVehicle, tuningModels, "drift");
      if (typeof window.ApexPhysics.setRosterCarStats === "function") {
        window.ApexPhysics.setRosterCarStats(player, getCarById(selectedRosterCarId));
      }
      window.ApexPhysics.setUpgrades(player, getRosterCarUpgrades(selectedRosterCarId));
      window.ApexPhysics.setProTune(player, profile.proTune);
      window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
      applyMyGridSlotOffset("drift");
      driftTrial = window.ApexPhysics.createDriftTrialSession(90);
      engine.snapCamera(player, camMode);
      audio.playDuelStart();
      showProfileToast("DRIFT TRIAL · 90S", "BUILD 1x–5x COMBOS · STRAIGHTEN CLEANLY TO BANK POINTS");
    } else if (spMode === "arcade") {
      player.unlimitedLaps = true;
      startHorizonArcade(false);
    } else if (spMode === "eliminator") {
      player.unlimitedLaps = true;
      startEliminator(false);
    } else {
      rivals = [];
      player.unlimitedLaps = true;
      player.maxLaps = 999;
      showRacingLine = false;
      if (btnLine) btnLine.classList.toggle("active", false);
      traffic = track.isArena ? [] : window.ApexTraffic.createTraffic(track, 6);
      applyMyGridSlotOffset("freeroam");
      engine.snapCamera(player, camMode);
      showProfileToast("FREE ROAM", `OPEN CRUISE · ${(CIRCUIT_SHORT[selectedCircuit] || selectedCircuit).toUpperCase()}`);
    }
    document.body.dataset.gameMode = activeSingleMode;
    document.body.dataset.rivalCount = String(rivals.length);
    updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
    if (typeof syncRenderNow === "function") syncRenderNow();
  }

  function renderPauseTeleportWaypoints() {
    const grid = document.getElementById("pause-teleport-grid");
    const wrap = document.getElementById("pause-teleport-section");
    if (!grid || !wrap) return;
    grid.innerHTML = "";
    const waypoints = [];
    if (track.isArena) {
      waypoints.push({ label: "Central Crown Zone", x: 0, z: 0, yaw: 0 });
      waypoints.push({ label: "West Drift Figure-8", x: -205, z: 0, yaw: 0 });
      waypoints.push({ label: "East Parking Deck", x: 218, z: -85, yaw: 0 });
      waypoints.push({ label: "Perimeter Banked Oval", x: 0, z: -356, yaw: Math.PI * 0.5 });
    } else {
      const n = track.samples.length;
      const picks = [
        { label: "Start / Finish Straight", idx: 0 },
        { label: "Speed Trap Zone", idx: Math.floor(n * 0.25) },
        { label: "Drift Zone Entry", idx: Math.floor(n * 0.52) },
        { label: "Apex Overlook", idx: Math.floor(n * 0.76) },
      ];
      for (const pk of picks) {
        const s = track.samples[pk.idx % n];
        waypoints.push({ label: pk.label, x: s.x, z: s.z, yaw: Math.atan2(s.tx, s.tz) });
      }
    }
    const rem = net.getInterpolatedRemotes();
    for (let i = 0; i < Math.min(2, rem.length); i++) {
      waypoints.push({
        label: `Warp to ${rem[i].callsign || "Peer"}`,
        x: rem[i].x - Math.sin(rem[i].yaw || 0) * 8,
        z: rem[i].z - Math.cos(rem[i].yaw || 0) * 8,
        yaw: rem[i].yaw || 0,
      });
    }
    for (const wp of waypoints) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pause-tp-btn";
      btn.textContent = wp.label;
      btn.addEventListener("click", () => {
        window.ApexPhysics.teleportToPoint(player, track, wp.x, wp.z, wp.yaw, 3.0);
        engine.snapCamera(player, camMode);
        if (net && typeof net.sendVehicleReset === "function") net.sendVehicleReset(player);
        setMode("playing");
        showProfileToast("TELEPORT COMPLETE", `${wp.label.toUpperCase()} · 3.0s GHOST PROTECTION`);
      });
      grid.appendChild(btn);
    }
  }

  function buildPodiumStandingsRows(standing, finishSec) {
    const baseFinish = Math.max(8, Number(finishSec || player.raceTime || 42));
    const lapsCount = Math.max(1, Number((raceSession && raceSession.totalLaps) || player.maxLaps || 3));
    const sorted = (standing && standing.sorted) || [];
    return sorted.slice(0, 8).map((e, idx) => {
      const rank = idx + 1;
      const gapSec = idx === 0
        ? 0
        : (typeof e.gapToLeaderSec === "number" && e.gapToLeaderSec > 0
          ? e.gapToLeaderSec
          : Number((idx * 1.24).toFixed(2)));
      const racerFinishSec = e.isPlayer
        ? baseFinish
        : (e.finishTimeSec > 0 ? e.finishTimeSec : Math.max(6, baseFinish + (rank - (standing.pos || 1)) * 1.32));
      const racerBestLapSec = e.isPlayer
        ? (player.bestLapSec > 0 ? player.bestLapSec : baseFinish / lapsCount)
        : (e.bestLapSec > 0 ? e.bestLapSec : Math.max(7, racerFinishSec / lapsCount - 0.35));
      const pingText = e.isAi
        ? "AI BOT"
        : `${Math.max(1, Math.round(Number(e.pingMs) || 12))} ms LAN`;
      return {
        rank,
        id: e.id,
        name: e.name || `RACER ${rank}`,
        isPlayer: Boolean(e.isPlayer || e.kind === "player"),
        isRemote: Boolean(e.isRemote || e.kind === "remote"),
        isAi: Boolean(e.isAi || e.kind === "ai"),
        pfpId: e.pfpId || (e.isPlayer ? profile.pfpId : "apex_helmet_cyan"),
        driverLevel: Math.max(0, Number(e.driverLevel ?? (e.isPlayer ? profile.level : idx + 2))),
        carClass: e.carClass || "A",
        vehicle: e.vehicle || (e.isPlayer ? player.spec.name : "Apex GT"),
        finishTimeSec: racerFinishSec,
        finishTimeFormatted: formatRaceTime(racerFinishSec),
        bestLapSec: racerBestLapSec,
        bestLapFormatted: formatRaceTime(racerBestLapSec),
        metric: idx === 0 ? formatRaceTime(racerFinishSec) : `+${gapSec.toFixed(2)}s`,
        pingMs: e.isAi ? 0 : Math.max(1, Math.round(Number(e.pingMs) || 12)),
        pingText,
      };
    });
  }

  function renderPodiumModal(payload) {
    const p = payload || {};
    const head = document.getElementById("finish-heading");
    const sub = document.getElementById("finish-sub");
    const kicker = document.getElementById("fin-session-kicker");
    const mHead = document.getElementById("podium-metric-head");
    const tbody = document.getElementById("podium-rows");
    const top3Grid = document.getElementById("podium-top3-grid");
    const s1L = document.getElementById("fin-stat1-label");
    const s2L = document.getElementById("fin-stat2-label");
    const s3L = document.getElementById("fin-stat3-label");

    if (kicker) {
      kicker.textContent = p.isMultiplayer
        ? "APEX HORIZON // LAN MULTIPLAYER POST-RACE PODIUM"
        : "APEX HORIZON // POST-RACE PODIUM & TELEMETRY";
    }
    if (head) head.textContent = p.title || "CHECKERED FLAG";
    if (sub) sub.textContent = p.subtitle || `Finished · ${track.name}`;
    if (s1L) s1L.textContent = p.stat1Label || "FINISH TIME";
    if (s2L) s2L.textContent = p.stat2Label || "BEST LAP";
    if (s3L) s3L.textContent = p.stat3Label || "DRIFT / SKILL";

    const finTimeEl = document.getElementById("fin-time");
    const finLapEl = document.getElementById("fin-lap");
    const finSkillEl = document.getElementById("fin-skill");
    if (finTimeEl) finTimeEl.textContent = p.stat1Val || formatRaceTime(player.raceTime);
    if (finLapEl) finLapEl.textContent = p.stat2Val || (player.bestLapSec > 0 ? formatRaceTime(player.bestLapSec) : formatRaceTime(player.raceTime));
    if (finSkillEl) finSkillEl.textContent = p.stat3Val || Math.round(player.skillScore || 0).toLocaleString();
    if (mHead) mHead.textContent = p.metricHead || "FINISH / GAP";

    // Sync live wallet pills on podium header
    const wLvl = document.getElementById("fin-wallet-level");
    const wCr = document.getElementById("fin-wallet-credits");
    const wTok = document.getElementById("fin-wallet-tokens");
    if (wLvl) wLvl.textContent = `LVL ${Math.max(0, Number(profile.level) || 0)}`;
    if (wCr) wCr.textContent = `${Math.round(profile.credits || 0).toLocaleString()} C`;
    if (wTok) wTok.textContent = `${Math.round(profile.tokens || 0).toLocaleString()} T`;

    const rows = Array.isArray(p.rows) && p.rows.length > 0
      ? p.rows
      : buildPodiumStandingsRows(computeLiveStanding(net.getInterpolatedRemotes()), player.raceTime);

    // Populate Top-3 Podium Showcase Cards over 3D Podium Backdrop
    if (top3Grid) {
      top3Grid.innerHTML = "";
      const top3 = rows.slice(0, 3);
      // Display order: 1st, 2nd, 3rd with distinct gold/silver/bronze badges
      const medalLabels = ["1ST · GOLD PODIUM", "2ND · SILVER PODIUM", "3RD · BRONZE PODIUM"];
      for (let i = 0; i < top3.length; i++) {
        const r = top3[i];
        const rankNum = r.rank || (i + 1);
        const card = document.createElement("article");
        card.className = `ah-podium-top3-card is-rank-${rankNum}${r.isPlayer ? " is-me" : ""}`;
        const pfpSvg = renderPfpSvg(r.pfpId || (r.isPlayer ? profile.pfpId : "apex_helmet_cyan"), 36);
        const safeName = String(r.name || `RACER ${rankNum}`).replace(/[<>&"]/g, "");
        const safeVehicle = String(r.vehicle || "Apex GT").replace(/[<>&"]/g, "");
        const carCls = String(r.carClass || "A").toUpperCase();
        const lvlNum = Math.max(0, Number(r.driverLevel ?? (r.isPlayer ? profile.level : i + 2)));
        const finishStr = r.finishTimeFormatted || formatRaceTime(r.finishTimeSec || player.raceTime);
        const bestLapStr = r.bestLapFormatted || (r.bestLapSec > 0 ? formatRaceTime(r.bestLapSec) : finishStr);
        const pingBadge = r.pingText || (r.isAi ? "AI BOT" : `${r.pingMs || 12} ms LAN`);
        card.innerHTML = `
          <div class="ah-pt3-head">
            <span class="ah-pt3-medal">${medalLabels[i] || `P${rankNum}`}</span>
            <span class="ah-pt3-ping">${pingBadge}</span>
          </div>
          <div class="ah-pt3-driver">
            <div class="ah-pt3-pfp" aria-hidden="true">${pfpSvg}</div>
            <div class="ah-pt3-identity">
              <strong class="ah-pt3-name">${safeName}${r.isPlayer ? " (YOU)" : ""}</strong>
              <div class="ah-pt3-meta">
                <span>LVL ${lvlNum}</span>
                <span>·</span>
                <span>${r.isAi ? "AI FILL-IN" : "LAN RACER"}</span>
              </div>
            </div>
          </div>
          <div class="ah-pt3-car-row">
            <span>${safeVehicle}</span>
            <span class="ah-pt3-class-pill">CLASS ${carCls}</span>
          </div>
          <div class="ah-pt3-times">
            <div class="ah-pt3-time-col">
              <span>FINISH TIME</span>
              <strong>${finishStr}</strong>
            </div>
            <div class="ah-pt3-time-col">
              <span>BEST LAP</span>
              <strong>${bestLapStr}</strong>
            </div>
          </div>
        `;
        top3Grid.appendChild(card);
      }
    }

    // Populate Skewed Rewards & Live Animated XP Bar (progressing cleanly from LVL 0)
    const rew = p.rewards || {
      totalXp: 650,
      placementCredits: 4500,
      driftCredits: 0,
      totalCredits: 4500,
      rareTokens: 0,
      startLevel: Math.max(0, Number(profile.level) || 0),
      endLevel: Math.max(0, Number(profile.level) || 0),
      levelsGained: 0,
      startXpPct: 0,
      endXpPct: Math.min(100, Math.round(((profile.xp || 0) / 1000) * 100)),
      endXp: Number(profile.xp || 0),
      xpPerLevel: 1000,
      isMultiplayer: Boolean(p.isMultiplayer),
    };

    const xpDeltaEl = document.getElementById("podium-xp-delta");
    const lvlBadgeEl = document.getElementById("podium-level-badge");
    const xpFillEl = document.getElementById("podium-xp-bar-fill");
    const xpReadoutEl = document.getElementById("podium-xp-readout");
    const lvlBannerEl = document.getElementById("podium-levelup-banner");
    const crEarnedEl = document.getElementById("podium-credits-earned");
    const crBreakEl = document.getElementById("podium-credits-breakdown");
    const tokCardEl = document.getElementById("podium-token-card");
    const tokEarnedEl = document.getElementById("podium-tokens-earned");
    const tokNoteEl = document.getElementById("podium-tokens-note");

    if (xpDeltaEl) xpDeltaEl.textContent = `+${Math.round(rew.totalXp || 0).toLocaleString()} XP`;
    if (lvlBadgeEl) {
      lvlBadgeEl.textContent = rew.levelsGained > 0
        ? `LVL ${rew.startLevel} → LVL ${rew.endLevel}`
        : `LVL ${rew.endLevel}`;
    }
    if (xpReadoutEl) {
      xpReadoutEl.textContent = `${Math.round(rew.endXp || 0).toLocaleString()} / ${(rew.xpPerLevel || 1000).toLocaleString()} XP`;
    }
    if (lvlBannerEl) {
      lvlBannerEl.textContent = rew.levelsGained > 0
        ? `LEVEL UP! Reached LVL ${rew.endLevel} (+${rew.levelsGained} LVL)`
        : `Driver Level LVL ${rew.endLevel} · Placement + Drift Skill XP`;
    }
    if (xpFillEl) {
      xpFillEl.style.transition = "none";
      xpFillEl.style.width = `${Math.max(2, rew.startXpPct || 0)}%`;
      const targetW = `${Math.max(6, rew.endXpPct || 0)}%`;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            xpFillEl.style.transition = "width 0.65s cubic-bezier(0.22, 1, 0.36, 1)";
            xpFillEl.style.width = targetW;
          });
        });
      } else {
        xpFillEl.style.width = targetW;
      }
    }

    if (crEarnedEl) crEarnedEl.textContent = `+${Math.round(rew.totalCredits || 0).toLocaleString()} C`;
    if (crBreakEl) {
      crBreakEl.textContent = `Placement: +${Math.round(rew.placementCredits || 0).toLocaleString()} C · Drift Score Bonus: +${Math.round(rew.driftCredits || 0).toLocaleString()} C`;
    }

    const rareTok = Math.max(0, Number(rew.rareTokens) || 0);
    if (tokCardEl) tokCardEl.classList.toggle("is-earned", rareTok > 0);
    if (tokEarnedEl) tokEarnedEl.textContent = `+${rareTok} T`;
    if (tokNoteEl) {
      if (rareTok > 0) {
        tokNoteEl.textContent = `Multiplayer Podium Finish (P${rew.rank || 1}) · Saved to Wallet`;
      } else if (rew.isMultiplayer) {
        tokNoteEl.textContent = `Finish Top 3 in Multiplayer to earn Rare Tokens (+25 / +15 / +10 T)`;
      } else {
        tokNoteEl.textContent = `Rare Tokens (T) awarded strictly for Multiplayer Podium (1st / 2nd / 3rd)`;
      }
    }

    // Populate Full 8-Racer Standings Table
    if (tbody) {
      tbody.innerHTML = "";
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const rankNum = r.rank || (i + 1);
        const tr = document.createElement("tr");
        if (r.isPlayer) tr.classList.add("me-row");
        if (i === 0) tr.classList.add("p1-row");
        const pfpMini = renderPfpSvg(r.pfpId || (r.isPlayer ? profile.pfpId : "apex_helmet_cyan"), 20);
        const safeName = String(r.name || `RACER ${rankNum}`).replace(/[<>&"]/g, "");
        const safeCar = String(r.vehicle || "Apex GT").replace(/[<>&"]/g, "");
        const cls = String(r.carClass || "A").toUpperCase();
        const lvl = Math.max(0, Number(r.driverLevel ?? (r.isPlayer ? profile.level : i + 2)));
        const bestLapStr = r.bestLapFormatted || (r.bestLapSec > 0 ? formatRaceTime(r.bestLapSec) : "--:--.---");
        const metricStr = r.metric || formatRaceTime(r.finishTimeSec || player.raceTime);
        const pingStr = r.pingText || (r.isAi ? "AI BOT" : `${r.pingMs || 12} ms LAN`);
        tr.innerHTML = `
          <td>#${rankNum}</td>
          <td>
            <span class="ah-podium-driver-cell">
              <span class="ah-podium-mini-pfp" aria-hidden="true">${pfpMini}</span>
              <strong>${safeName}${r.isPlayer ? " (YOU)" : ""}</strong>
              <span class="ah-podium-lvl-pill">LVL ${lvl}</span>
            </span>
          </td>
          <td>${safeCar} <span class="ah-podium-lvl-pill">CLASS ${cls}</span></td>
          <td>${bestLapStr}</td>
          <td>${metricStr}</td>
          <td>${pingStr}</td>
        `;
        tbody.appendChild(tr);
      }
    }
  }

  function setMode(nextMode, opts) {
    const prevMode = mode;
    const skipRender = Boolean(opts && opts.skipRender);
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
      clearMpLoadingState();
      boardModal.classList.add("hidden");
      accoladesModal.classList.add("hidden");
      if (mapModal) mapModal.classList.add("hidden");
      if (playlistModal) playlistModal.classList.add("hidden");
      if (nextMode !== "title" && shopModal) shopModal.classList.add("hidden");
    }
    if (nextMode !== "photo") photoPreviewWrap.classList.add("hidden");

    if (nextMode === "title") {
      if (activeTestDriveCarId) {
        activeTestDriveCarId = "";
        if (!isRosterCarOwned(selectedRosterCarId)) {
          selectRosterCar(equippedOwnedCarId, { scrollIntoView: false });
        }
      }
      if (player) player.inTunnel = false;
      if (audio && typeof audio.silenceLoops === "function") audio.silenceLoops();
      if (typeof engine.setGarageLaunchDive === "function") engine.setGarageLaunchDive(0);
      refreshLanShareUrl();
      syncHubGarageMetrics();
      syncA9PaintAndUnderglowUi();
    }

    if (nextMode === "playing") {
      keys.clear();
      if (typeof activeTouchPointers !== "undefined") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
      if (!skipRender && typeof syncRenderNow === "function") {
        if (prevMode === "title" && engine && typeof engine.snapCamera === "function") {
          engine.snapCamera(player, camMode);
        }
        syncRenderNow();
        updateHud(net.getInterpolatedRemotes(), null);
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
      keys.clear();
      nitroDoubleTapShockwave = false;
      if (typeof activeTouchPointers !== "undefined") {
        activeTouchPointers.clear();
        clearTouchInputs();
      }
      audio.silenceLoops();
    }
    if (nextMode === "paused") {
      const isMpPause = Boolean(activeSessionKind === "mp" || (net && typeof net.isInRoom === "function" && net.isInRoom()));
      document.getElementById("stat-top-speed").textContent = `${Math.round(player.topSpeedKmh)} km/h`;
      document.getElementById("stat-trap").textContent = `${Math.round(player.bestSpeedTrapKmh)} km/h`;
      document.getElementById("stat-skill").textContent = String(Math.round(player.skillScore + player.activeSkillPoints * player.skillMultiplier));
      const pSub = document.getElementById("pause-mode-sub");
      if (pSub) pSub.textContent = `${track.name} · ${isMpPause ? "Live MP — Race continues · " : ""}Press ESC to resume`;
      renderPauseTeleportWaypoints();
    } else if (nextMode === "gameover") {
      if (lastPodiumPayload) {
        renderPodiumModal(lastPodiumPayload);
        lastPodiumPayload = null;
      } else {
        const standing = computeLiveStanding(net.getInterpolatedRemotes());
        const pos = mpElim && mpElim.eliminatedPlace > 0 ? mpElim.eliminatedPlace : standing.pos;
        const totalRacers = mpElim ? mpElim.totalRacers : standing.total;
        const isMpSession = Boolean(activeSessionKind === "mp" || (net && typeof net.isInRoom === "function" && net.isInRoom()));
        const driftPts = Math.round(Math.max(player.skillScore || 0, player.bestDriftZone || 0));
        const rewards = window.ApexNet.calculatePodiumRewards({
          rank: pos,
          totalRacers,
          isMultiplayer: isMpSession,
          driftScore: driftPts,
          currentLevel: Math.max(0, Number(profile.level) || 0),
          currentXp: Math.max(0, Number(profile.xp) || 0),
          laps: player.maxLaps || 3,
        });
        profile.racesFinished = (profile.racesFinished || 0) + 1;
        awardProgress(rewards.totalXp, rewards.totalCredits, null, rewards.rareTokens);
        checkAccolades();
        const baseSub = customFinishSubtitle || `Finished P${pos} / ${totalRacers} · ${track.name}`;
        customFinishSubtitle = "";
        const podiumRows = buildPodiumStandingsRows(standing, player.raceTime);
        const titleBanner = pos === 1
          ? "1ST PLACE VICTORY"
          : pos === 2
            ? "2ND PLACE PODIUM"
            : pos === 3
              ? "3RD PLACE PODIUM"
              : `RACE COMPLETE — P${pos}/${totalRacers}`;
        renderPodiumModal({
          title: titleBanner,
          isMultiplayer: isMpSession,
          subtitle: `${baseSub} · +${rewards.totalCredits.toLocaleString()} C${rewards.rareTokens > 0 ? ` · +${rewards.rareTokens} T` : ""}`,
          stat1Label: "FINISH TIME",
          stat1Val: formatRaceTime(player.raceTime),
          stat2Label: "BEST LAP",
          stat2Val: player.bestLapSec > 0 ? formatRaceTime(player.bestLapSec) : formatRaceTime(player.raceTime),
          stat3Label: "DRIFT / SKILL",
          stat3Val: driftPts.toLocaleString(),
          metricHead: "FINISH / GAP",
          rows: podiumRows,
          rewards,
        });
      }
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
    if (btnTelQuick) {
      btnTelQuick.classList.toggle("active", telemetryOpen);
      btnTelQuick.setAttribute("aria-pressed", telemetryOpen ? "true" : "false");
    }
    if (btnTelDrawer) {
      btnTelDrawer.classList.toggle("active", telemetryOpen);
    }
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
      myCarId: selectedRosterCarId,
      myGlbPath: (getCarById(selectedRosterCarId) && getCarById(selectedRosterCarId).glbPath) || "",
      mode: "photo",
      camMode,
      todPreset,
      weather,
      photoCam,
      showRacingLine: false,
      duel,
      paintStudio: profile.paintStudio,
      underglowColor: (profile.underglowColor && profile.underglowColor !== "off") ? profile.underglowColor : "",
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
    if (typeof window.ApexPhysics.setRosterCarStats === "function") {
      window.ApexPhysics.setRosterCarStats(player, getCarById(selectedRosterCarId));
    }
    const activeRaceUpgrades = getRosterCarUpgrades(selectedRosterCarId);
    profile.upgrades = { ...activeRaceUpgrades };
    window.ApexPhysics.setUpgrades(player, activeRaceUpgrades);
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
    setMode("playing", { skipRender: true });
  }

  function getActiveCallsign() {
    const inp = document.getElementById("input-callsign");
    const raw = ((inp && inp.value) || profile.callsign || "APEX_RACER").trim();
    return raw || "APEX_RACER";
  }

  function syncJoinToLobbyOnly() {
    if (audio && typeof audio.unlockFromGesture === "function") audio.unlockFromGesture();
    const callsign = getActiveCallsign();
    const roomInp = document.getElementById("input-room");
    const rawRoom = roomInp ? roomInp.value.trim().toUpperCase() : "";
    if (!rawRoom) {
      const wsStatus = document.getElementById("title-ws-status");
      if (wsStatus) wsStatus.textContent = "ENTER ROOM CODE";
      if (roomInp) roomInp.focus();
      return false;
    }
    if (roomInp) roomInp.value = rawRoom;
    net.joinRoom(rawRoom, callsign, selectedVehicle, selectedLivery, selectedTuning, getMpLobbyProfileMeta());
    return true;
  }

  function hostNewMultiplayerRoom() {
    if (audio && typeof audio.unlockFromGesture === "function") audio.unlockFromGesture();
    const callsign = getActiveCallsign();
    const meta = getMpLobbyProfileMeta();
    meta.includeBots = selectedIncludeBots;
    net.hostRoom(callsign, selectedVehicle, selectedLivery, selectedTuning, selectedCircuit, selectedMpMode, meta);
    const wsStatus = document.getElementById("title-ws-status");
    if (wsStatus) wsStatus.textContent = net.isConnected() ? "CREATING ROOM..." : "CONNECTING...";
  }

  function startSession(joinNow, withCountdown, explicitMode) {
    if (audio && typeof audio.unlockFromGesture === "function") audio.unlockFromGesture();
    const modeToRun = explicitMode || (withCountdown ? "custom_race" : selectedMpMode || "custom_race");
    selectedMpMode = modeToRun;
    if (net.isConnected()) {
      const alreadyInRoom = typeof net.isInRoom === "function" && net.isInRoom();
      if (alreadyInRoom && !isLobbyHost()) {
        showProfileToast("HOST ONLY", "Waiting for Host to start the race...");
        return;
      }
      if (!alreadyInRoom && joinNow) {
        const roomInp = document.getElementById("input-room");
        const entered = roomInp ? roomInp.value.trim().toUpperCase() : "";
        if (entered) {
          syncJoinToLobbyOnly();
          showProfileToast("JOINING ROOM", "Waiting for Host to start the race...");
          return;
        } else {
          hostNewMultiplayerRoom();
        }
      }
      net.syncEnvironment(todPreset, weather, selectedCircuit);
      net.setRoomMode(modeToRun, selectedCustomLaps, selectedElimIntervalSec, selectedIncludeBots);
      net.startRace({
        mpMode: modeToRun,
        customLaps: selectedCustomLaps,
        elimIntervalSec: selectedElimIntervalSec,
        includeBots: selectedIncludeBots,
      });
      return;
    }
    activeMpIncludeBots = Boolean(selectedIncludeBots);
    closeTitleSubModals();
    setA9Drawer(null);
    activeSessionKind = "mp";
    mpLoadState.active = true;
    mpLoadState.isSinglePlayer = false;
    mpLoadState.localLoaded = false;
    mpLoadState.circuit = selectedCircuit;
    mpLoadState.mpMode = modeToRun;
    mpLoadState.includeBots = activeMpIncludeBots;
    mpLoadState.totalPlayers = 1;
    mpLoadState.loadedCount = 0;
    mpLoadState.progressPct = 28;
    mpLoadState.players = [{ callsign: getActiveCallsign(), loaded: false }];
    countdownTargetMs = 0;
    if (countdownBanner) countdownBanner.classList.add("hidden");
    setMode("playing", { skipRender: true });
    updateMpLoadingOverlay();
    const runOfflineMp = () => {
      mpLoadState.progressPct = 66;
      updateMpLoadingOverlay();
      if (engine && typeof engine.warmTrackShaders === "function") {
        engine.warmTrackShaders(todPreset, weather);
      }
      setTimeout(() => {
        mpLoadState.localLoaded = true;
        mpLoadState.loadedCount = 1;
        mpLoadState.progressPct = 100;
        mpLoadState.players = [{ callsign: getActiveCallsign(), loaded: true }];
        updateMpLoadingOverlay();
        setTimeout(() => {
          launchMpModeLocally(modeToRun, {
            localStartTs: modeToRun === "free_roam" ? 0 : Date.now() + 3100,
            includeBots: activeMpIncludeBots,
            laps: selectedCustomLaps,
            elimIntervalMs: selectedElimIntervalSec * 1000,
          });
        }, 260);
      }, 220);
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(runOfflineMp));
    } else {
      runOfflineMp();
    }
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
      if (syncJoinToLobbyOnly()) {
        const wsStatus = document.getElementById("title-ws-status");
        if (wsStatus && net.isConnected()) wsStatus.textContent = "JOINING ROOM...";
      }
    });
  }

  const btnMpHost = document.getElementById("btn-mp-host");
  if (btnMpHost) {
    btnMpHost.addEventListener("click", () => {
      hostNewMultiplayerRoom();
    });
  }

  const btnMpLeave = document.getElementById("btn-mp-leave");
  if (btnMpLeave) {
    btnMpLeave.addEventListener("click", () => {
      clearMpLoadingState();
      if (typeof net.leaveRoom === "function") net.leaveRoom();
      latestRoster = [];
      mpReadyLocal = false;
      lobbyCountdownTargetMs = 0;
      lobbyTrackVotes = {};
      const roomInp = document.getElementById("input-room");
      if (roomInp) roomInp.value = "";
      renderMpRosterTable();
      renderMpVoteTrackStrip();
      refreshLanShareUrl();
    });
  }

  const mpBoostersGrid = document.getElementById("mp-boosters-grid");
  if (mpBoostersGrid) {
    mpBoostersGrid.querySelectorAll("[data-booster]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.booster;
        if (!id) return;
        if (selectedMpBoosters.includes(id)) {
          selectedMpBoosters = selectedMpBoosters.filter((x) => x !== id);
        } else {
          selectedMpBoosters = [...selectedMpBoosters, id];
        }
        renderMpLobbyLeftColumn();
        if (net && typeof net.setBoosters === "function" && net.isInRoom && net.isInRoom()) {
          net.setBoosters(selectedMpBoosters);
        }
      });
    });
  }

  const btnVotePrev = document.getElementById("btn-vote-prev");
  const btnVoteNext = document.getElementById("btn-vote-next");
  if (btnVotePrev) {
    btnVotePrev.addEventListener("click", () => {
      mpVoteOffset = (mpVoteOffset - 1 + MP_LOBBY_TRACKS.length) % MP_LOBBY_TRACKS.length;
      renderMpVoteTrackStrip();
    });
  }
  if (btnVoteNext) {
    btnVoteNext.addEventListener("click", () => {
      mpVoteOffset = (mpVoteOffset + 1) % MP_LOBBY_TRACKS.length;
      renderMpVoteTrackStrip();
    });
  }

  if (btnMpBotsToggle) {
    btnMpBotsToggle.addEventListener("click", () => {
      const inRoom = Boolean(net && typeof net.isInRoom === "function" && net.isInRoom());
      if (inRoom && !isLobbyHost()) {
        showProfileToast("HOST ONLY", "Only the room Host can toggle AI bot cars");
        return;
      }
      selectedIncludeBots = !selectedIncludeBots;
      activeMpIncludeBots = selectedIncludeBots;
      syncMpLobbyUi();
      if (inRoom && typeof net.setIncludeBots === "function") {
        net.setIncludeBots(selectedIncludeBots);
      }
    });
  }

  const btnMpReady = document.getElementById("btn-mp-ready");
  if (btnMpReady) {
    btnMpReady.addEventListener("click", () => {
      if (audio && typeof audio.unlockFromGesture === "function") audio.unlockFromGesture();
      mpReadyLocal = !mpReadyLocal;
      const myId = net && typeof net.getMyId === "function" ? net.getMyId() : "";
      if (myId) {
        const me = latestRoster.find((p) => p.id === myId);
        if (me) me.ready = mpReadyLocal;
      }
      if (net && typeof net.setReady === "function" && net.isInRoom && net.isInRoom()) {
        net.setReady(mpReadyLocal);
      }
      syncMpLobbyUi();
    });
  }

  const btnMpChangeVehicle = document.getElementById("btn-mp-change-vehicle");
  if (btnMpChangeVehicle) {
    btnMpChangeVehicle.addEventListener("click", () => {
      returnToMpAfterGarage = true;
      setA9Drawer(null);
      setMenuScreen("garage-collection", { tab: null });
    });
  }

  const btnMpChatSend = document.getElementById("btn-mp-chat-send");
  const mpChatInput = document.getElementById("mp-chat-input");
  if (btnMpChatSend) btnMpChatSend.addEventListener("click", () => sendMpLobbyChatMessage());
  if (mpChatInput) {
    mpChatInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        sendMpLobbyChatMessage();
      }
    });
  }
  document.querySelectorAll(".mp-qchat-btn").forEach((btn) => {
    btn.addEventListener("click", () => sendMpLobbyChatMessage(btn.dataset.qchat || btn.textContent));
  });

  if (mpModeGrid) {
    mpModeGrid.querySelectorAll("[data-mp-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (net.isInRoom && net.isInRoom() && !isLobbyHost()) return;
        selectedMpMode = btn.dataset.mpMode || "custom_race";
        syncMpLobbyUi();
        if (net.isConnected() && net.isInRoom && net.isInRoom()) {
          net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec, selectedIncludeBots);
        }
      });
    });
  }

  function setCustomLaps(val) {
    if (net.isInRoom && net.isInRoom() && !isLobbyHost()) return;
    selectedCustomLaps = Math.max(1, Math.min(10, Math.round(Number(val) || 3)));
    syncMpLobbyUi();
    if (net.isConnected() && net.isInRoom && net.isInRoom()) {
      net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec, selectedIncludeBots);
    }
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
        if (net.isInRoom && net.isInRoom() && !isLobbyHost()) return;
        selectedElimIntervalSec = Math.max(15, Math.min(60, Number(btn.dataset.elimSec) || 30));
        syncMpLobbyUi();
        if (net.isConnected() && net.isInRoom && net.isInRoom()) {
          net.setRoomMode(selectedMpMode, selectedCustomLaps, selectedElimIntervalSec, selectedIncludeBots);
        }
      });
    });
  }

  let openA9Drawer = null;
  let raceLaunchInFlight = false;

  const A9_DRAWER_TITLES = {
    play: "PLAY",
    garage: "GARAGE",
    multiplayer: "APEX HORIZON MULTIPLAYER",
    settings: "SETTINGS",
  };

  function setA9Drawer(drawerName) {
    const shell = document.getElementById("a9-drawer-shell");
    const titleEl = document.getElementById("a9-drawer-title");
    const valid = ["play", "garage", "multiplayer", "settings"];
    const next = drawerName && valid.includes(drawerName) ? drawerName : null;
    openA9Drawer = next;
    if (titleOverlay) {
      titleOverlay.dataset.drawer = next || "";
    }
    if (shell) {
      shell.classList.toggle("hidden", !next);
      shell.classList.toggle("is-mp-modal", next === "multiplayer");
    }
    if (titleEl && next) titleEl.textContent = A9_DRAWER_TITLES[next] || next.toUpperCase();
    if (engine && typeof engine.setLobbyPreviewFraming === "function") {
      engine.setLobbyPreviewFraming(next === "multiplayer");
    }
    if (lobbyCountdownTimer) {
      clearInterval(lobbyCountdownTimer);
      lobbyCountdownTimer = null;
    }

    const isGarageOpen = next === "garage";
    const bottomDock = document.getElementById("ah-bottom-dock");
    const selectorTab = document.getElementById("ah-selector-tab");
    const carouselShell = document.getElementById("ah-carousel-shell");
    if (bottomDock) {
      bottomDock.classList.toggle("is-selector-hidden", !isGarageOpen);
      bottomDock.classList.toggle("is-selector-open", isGarageOpen);
    }
    if (selectorTab) {
      selectorTab.classList.toggle("hidden", !isGarageOpen);
    }
    if (carouselShell) {
      carouselShell.classList.toggle("hidden", !isGarageOpen);
    }

    for (const k of valid) {
      const on = next === k;
      const panel = document.getElementById(`hub-panel-${k}`);
      if (panel) panel.classList.toggle("hidden", !on);
      const blade = document.getElementById(`a9-blade-${k}`);
      if (blade) blade.setAttribute("aria-expanded", String(on));
    }
    const btnSet = document.getElementById("btn-a9-settings");
    if (btnSet) {
      btnSet.classList.toggle("active", next === "settings");
      btnSet.setAttribute("aria-expanded", String(next === "settings"));
    }

    if (next === "multiplayer") {
      renderMpLobbyLeftColumn();
      syncMpLobbyUi();
      renderMpRosterTable();
      renderMpChatFeed();
      refreshLanShareUrl();
      lobbyCountdownTimer = setInterval(updateMpCountdownBadge, 250);
    } else if (next === "garage") {
      syncA9PaintAndUnderglowUi();
      syncHubGarageMetrics();
    } else if (next === "settings") {
      syncQualityUi();
      syncTouchUi();
      refreshTransmissionUi();
    }
    syncA9BladeHighlights();
  }

  function toggleA9Drawer(drawerName) {
    setA9Drawer(openA9Drawer === drawerName ? null : drawerName);
  }

  function syncA9BladeHighlights() {
    const playBlade = document.getElementById("a9-blade-play");
    const mpBlade = document.getElementById("a9-blade-multiplayer");
    const garBlade = document.getElementById("a9-blade-garage");
    const arenaBlade = document.getElementById("a9-blade-arena");
    const isArenaSelected = selectedPlayMode === "arena" && !openA9Drawer;
    if (playBlade) playBlade.classList.toggle("active", openA9Drawer === "play" || (!openA9Drawer && !isArenaSelected));
    if (mpBlade) mpBlade.classList.toggle("active", openA9Drawer === "multiplayer");
    if (garBlade) garBlade.classList.toggle("active", openA9Drawer === "garage");
    if (arenaBlade) arenaBlade.classList.toggle("active", isArenaSelected);
  }

  function setHubTab(tab) {
    activeHubTab = tab || "play";
    setA9Drawer(activeHubTab);
  }

  function triggerRaceLaunchTransition(targetMode, launchOpts) {
    if (raceLaunchInFlight || mode !== "title") return;
    raceLaunchInFlight = true;
    setA9Drawer(null);
    const flashEl = document.getElementById("a9-launch-flash");
    const opts = launchOpts || {};
    const resolvedCircuit = (opts.circuitKey && worldModel.circuits && worldModel.circuits[opts.circuitKey])
      ? opts.circuitKey
      : selectedCircuit;
    const spMode = targetMode || selectedPlayMode || "circuit";
    const isTestDrive = Boolean(opts.testDrive);
    activeTestDriveCarId = isTestDrive ? (opts.testDriveCarId || selectedRosterCarId) : "";

    let trackBuilt = false;
    let completed = false;
    let failsafeTimer = null;

    const buildTrackStageOnly = () => {
      if (trackBuilt) return;
      trackBuilt = true;
      try {
        if (typeof engine.setGarageLaunchDive === "function") {
          engine.setGarageLaunchDive(0);
        }
        if (resolvedCircuit && resolvedCircuit !== selectedCircuit) {
          switchCircuit(resolvedCircuit, false);
        }
        launchSinglePlayerMode(spMode, { testDrive: isTestDrive, testDriveCarId: activeTestDriveCarId });
        if (engine && typeof engine.warmTrackShaders === "function") {
          engine.warmTrackShaders(todPreset, weather);
        }
        mpLoadState.progressPct = 100;
        updateMpLoadingOverlay();
      } catch (launchErr) {
        console.error("Race launch error:", launchErr);
      }
    };

    const finishOverlayIntoCountdown = () => {
      if (completed) return;
      if (!trackBuilt) buildTrackStageOnly();
      completed = true;
      if (failsafeTimer) {
        clearTimeout(failsafeTimer);
        failsafeTimer = null;
      }
      try {
        clearMpLoadingState();
        if (countdownTargetMs > 0) {
          countdownTargetMs = Date.now() + 3100;
          lastCountdownStep = 4;
          if (mpElim && mpElim.active) {
            mpElim.nextElimMs = countdownTargetMs + mpElim.intervalMs;
          }
        }
        if (engine) engine.snapCamera(player, camMode);
        updateHud(net.getInterpolatedRemotes(), window.ApexPhysics.sampleGhostPose(player));
        if (typeof syncRenderNow === "function") syncRenderNow();
      } catch (finishErr) {
        console.error("Race launch finish error:", finishErr);
      } finally {
        raceLaunchInFlight = false;
        if (flashEl) {
          requestAnimationFrame(() => flashEl.classList.remove("active"));
        }
      }
    };

    const buildTrackStage = () => {
      if (completed) return;
      const stageStartMs = performance.now();
      buildTrackStageOnly();
      const elapsedMs = performance.now() - stageStartMs;
      const minDisplayDelay = Math.max(420, 780 - elapsedMs);
      setTimeout(finishOverlayIntoCountdown, minDisplayDelay);
    };

    // Show full-screen Skewed Map Loading Overlay immediately before track generation
    mpLoadState.active = true;
    mpLoadState.isSinglePlayer = true;
    mpLoadState.localLoaded = false;
    mpLoadState.circuit = resolvedCircuit;
    mpLoadState.progressPct = 22;
    countdownTargetMs = 0;
    if (countdownBanner) countdownBanner.classList.add("hidden");
    setMode("playing", { skipRender: true });
    updateMpLoadingOverlay();

    failsafeTimer = setTimeout(finishOverlayIntoCountdown, 5000);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (completed) return;
        mpLoadState.progressPct = 58;
        updateMpLoadingOverlay();
        requestAnimationFrame(buildTrackStage);
      });
    } else {
      buildTrackStage();
    }
  }

  // Wire Main Hub Mode Tiles & Navigation Controls
  const a9BladePlay = document.getElementById("a9-blade-play");
  if (a9BladePlay) {
    a9BladePlay.addEventListener("click", () => {
      setMenuScreen("career", { tab: "series" });
    });
  }
  const a9BladeMp = document.getElementById("a9-blade-multiplayer");
  if (a9BladeMp) {
    a9BladeMp.addEventListener("click", () => toggleA9Drawer("multiplayer"));
  }
  const a9BladeGarage = document.getElementById("a9-blade-garage");
  if (a9BladeGarage) {
    a9BladeGarage.addEventListener("click", () => {
      setMenuScreen("garage-collection", { tab: "customize" });
    });
  }
  const a9BladeArena = document.getElementById("a9-blade-arena");
  if (a9BladeArena) {
    a9BladeArena.addEventListener("click", () => {
      setMenuScreen("career", { tab: "events" });
    });
  }

  // Wire Top-Right Settings Gear, Driver Badge, Multiplayer Live Pill & Editable Player Name Inputs
  const btnA9Settings = document.getElementById("btn-a9-settings");
  if (btnA9Settings) btnA9Settings.addEventListener("click", () => setMenuScreen("settings"));
  const a9MpLivePill = document.getElementById("a9-mp-live-pill");
  if (a9MpLivePill) a9MpLivePill.addEventListener("click", () => toggleA9Drawer("multiplayer"));
  const btnA9DrawerClose = document.getElementById("btn-a9-drawer-close");
  if (btnA9DrawerClose) btnA9DrawerClose.addEventListener("click", () => setA9Drawer(null));
  const btnOpenProfileModal = document.getElementById("btn-open-profile-modal");
  if (btnOpenProfileModal) {
    btnOpenProfileModal.addEventListener("click", () => toggleProfilePfpModal(true));
  }
  const btnCloseProfileModal = document.getElementById("btn-close-profile-modal");
  if (btnCloseProfileModal) {
    btnCloseProfileModal.addEventListener("click", () => toggleProfilePfpModal(false));
  }
  const btnSaveProfileModal = document.getElementById("btn-save-profile-modal");
  if (btnSaveProfileModal) {
    btnSaveProfileModal.addEventListener("click", () => {
      const inp = document.getElementById("input-callsign");
      if (inp) {
        profile.callsign = sanitizeCallsign(inp.value);
        inp.value = profile.callsign;
      }
      saveProfile();
      refreshProfileBadges();
      toggleProfilePfpModal(false);
    });
  }
  if (profilePfpModal) {
    profilePfpModal.addEventListener("click", (ev) => {
      if (ev.target === profilePfpModal) toggleProfilePfpModal(false);
    });
  }
  const btnTopbarAccolades = document.getElementById("btn-topbar-accolades");
  if (btnTopbarAccolades) {
    btnTopbarAccolades.addEventListener("click", () => toggleAccoladesModal(true));
  }
  const a9DriverBadge = document.getElementById("a9-driver-badge");
  if (a9DriverBadge) {
    a9DriverBadge.addEventListener("click", () => toggleProfilePfpModal(true));
  }
  let callsignSyncTimer = null;
  function bindCallsignInput(inp) {
    if (!inp) return;
    inp.addEventListener("input", () => {
      const nextName = inp.value.trim();
      profile.callsign = sanitizeCallsign(nextName || "APEX_RACER");
      saveProfile();
      refreshProfileBadges();
      if (typeof renderMpLobbyLeftColumn === "function") renderMpLobbyLeftColumn();
      if (net && typeof net.isInRoom === "function" && net.isInRoom()) {
        clearTimeout(callsignSyncTimer);
        callsignSyncTimer = setTimeout(() => {
          if (typeof net.updateLobbyProfile === "function") {
            net.updateLobbyProfile({ callsign: profile.callsign });
          } else {
            const code = net.getRoomCode();
            if (code) net.joinRoom(code, profile.callsign, selectedVehicle, selectedLivery, selectedTuning);
          }
        }, 250);
      }
    });
    inp.addEventListener("blur", () => {
      const clean = sanitizeCallsign(inp.value.trim() || "APEX_RACER");
      inp.value = clean;
      profile.callsign = clean;
      saveProfile();
      refreshProfileBadges();
      if (typeof renderMpLobbyLeftColumn === "function") renderMpLobbyLeftColumn();
    });
  }
  bindCallsignInput(document.getElementById("input-callsign"));
  bindCallsignInput(document.getElementById("topbar-callsign-input"));
  bindCallsignInput(document.getElementById("set-callsign-input"));
  bindCallsignInput(document.getElementById("sr-callsign-input"));

  // Wire Live Garage Signature Paint Swatches (Metallic Obsidian, Neon Cyan, Crimson, Gold)
  document.querySelectorAll("#a9-paint-swatches [data-a9-paint]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hex = btn.dataset.a9Paint;
      if (!hex) return;
      const patch = { paint: hex };
      if (hex.toLowerCase() === "#0d1118" || hex.toLowerCase() === "#111827") {
        patch.finish = "matte";
      }
      applyCarCustomization(selectedRosterCarId, patch);
      renderGarageControls();
    });
  });

  // Wire Live Garage Underglow Color Swatches (updates 3D turntable car immediately!)
  document.querySelectorAll("#a9-underglow-swatches [data-a9-ug]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ug = btn.dataset.a9Ug || "#00f0ff";
      applyCarCustomization(selectedRosterCarId, { underglowColor: ug });
      syncA9PaintAndUnderglowUi();
    });
  });

  function syncPlayModeUi() {
    const rawTrack = (CIRCUIT_SHORT[selectedCircuit] || selectedCircuit || "ICELAND").toUpperCase();
    const trackLabel = rawTrack.split(/\s+/)[0] || "ICELAND";
    const metaMap = {
      freeroam: ["OPEN CRUISE · UNLIMITED", `FREE ROAM · ${trackLabel}`],
      circuit: [`MULTI-LAP · ${selectedPlayLaps} LAPS`, `CIRCUIT ${selectedPlayLaps}L · ${trackLabel}`],
      sprint: ["POINT-TO-POINT · CHECKPOINTS", `SPRINT · ${trackLabel}`],
      drift: ["90S TRIAL · 1X-5X COMBO", `DRIFT TRIAL · ${trackLabel}`],
    };
    const [metaTxt, subTxt] = metaMap[selectedPlayMode] || metaMap.freeroam;
    const metaEl = document.getElementById("play-mode-meta");
    if (metaEl) metaEl.textContent = metaTxt;
    const raceSubEl = document.getElementById("a9-race-mode-tag");
    if (raceSubEl) raceSubEl.textContent = subTxt;
    const playBladeSub = document.getElementById("a9-blade-play-sub");
    if (playBladeSub) playBladeSub.textContent = subTxt;

    const lapsWrap = document.getElementById("play-laps-wrap");
    if (lapsWrap) lapsWrap.classList.toggle("hidden", selectedPlayMode !== "circuit");
    document.querySelectorAll("#play-mode-grid [data-play-mode]").forEach((b) => {
      const on = b.dataset.playMode === selectedPlayMode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", String(on));
    });
    document.querySelectorAll("#play-laps-seg [data-play-laps]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.playLaps) === selectedPlayLaps);
    });
    syncA9BladeHighlights();
  }

  document.querySelectorAll("#play-mode-grid [data-play-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedPlayMode = btn.dataset.playMode || "freeroam";
      syncPlayModeUi();
    });
  });

  document.querySelectorAll("#play-laps-seg [data-play-laps]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedPlayLaps = Math.max(1, Math.min(10, Number(btn.dataset.playLaps) || 3));
      syncPlayModeUi();
    });
  });

  const btnLaunchPlay = document.getElementById("btn-launch-play");
  if (btnLaunchPlay) {
    btnLaunchPlay.addEventListener("click", () => {
      if (!isRosterCarOwned(selectedRosterCarId)) {
        selectRosterCar(equippedOwnedCarId);
      }
      triggerRaceLaunchTransition(selectedPlayMode);
    });
  }
  const btnHubQuickplay = document.getElementById("btn-hub-quickplay");
  if (btnHubQuickplay) {
    btnHubQuickplay.addEventListener("click", () => toggleA9Drawer("play"));
  }
  const btnCarPrev = document.getElementById("btn-car-prev");
  if (btnCarPrev) {
    btnCarPrev.addEventListener("click", () => {
      const idx = CAR_ROSTER.findIndex((c) => c.id === selectedRosterCarId);
      const nextIdx = (idx <= 0 ? CAR_ROSTER.length - 1 : idx - 1);
      selectRosterCar(CAR_ROSTER[nextIdx].id, { scrollIntoView: true });
    });
  }
  const btnCarNext = document.getElementById("btn-car-next");
  if (btnCarNext) {
    btnCarNext.addEventListener("click", () => {
      const idx = CAR_ROSTER.findIndex((c) => c.id === selectedRosterCarId);
      const nextIdx = (idx + 1) % CAR_ROSTER.length;
      selectRosterCar(CAR_ROSTER[nextIdx].id, { scrollIntoView: true });
    });
  }
  const btnHubBuyCr = document.getElementById("btn-hub-buy-credits");
  if (btnHubBuyCr) {
    btnHubBuyCr.addEventListener("click", () => buyRosterCar(selectedRosterCarId, "credits"));
  }
  const btnHubBuyTok = document.getElementById("btn-hub-buy-tokens");
  if (btnHubBuyTok) {
    btnHubBuyTok.addEventListener("click", () => buyRosterCar(selectedRosterCarId, "tokens"));
  }
  // ==========================================================================
  // SESSION 4 & 7: GARAGE COLLECTION, 5-STAGE TUNING & LIVE 3D CUSTOMIZATION
  // ==========================================================================
  function purchaseRosterCarUpgrade(carId, statKey, currency, customCost) {
    if (!isRosterCarOwned(carId)) return { ok: false, reason: "car_locked" };
    const car = getCarById(carId);
    const upg = getRosterCarUpgrades(car.id);
    const curLv = Math.max(0, Math.min(MAX_UPGRADE_STAGE, Number(upg[statKey]) || 0));
    if (curLv >= MAX_UPGRADE_STAGE) return { ok: false, reason: "max_level" };
    const stageCost = getUpgradeStageCost(car, statKey, curLv);
    const creditCost = customCost && customCost.credits ? customCost.credits : stageCost.credits;
    const tokenCost = customCost && customCost.tokens ? customCost.tokens : stageCost.tokens;
    if (currency === "tokens") {
      if ((profile.tokens || 0) < tokenCost) return { ok: false, reason: "insufficient_tokens" };
      profile.tokens -= tokenCost;
    } else {
      if ((profile.credits || 0) < creditCost) return { ok: false, reason: "insufficient_credits" };
      profile.credits -= creditCost;
    }
    upg[statKey] = curLv + 1;
    upg.stageVersion = MAX_UPGRADE_STAGE;
    if (car.id === equippedOwnedCarId || car.id === selectedRosterCarId) {
      profile.upgrades = { ...upg };
      window.ApexPhysics.setUpgrades(player, profile.upgrades);
    }
    saveProfile();
    if (audio && typeof audio.playUpgradeInstall === "function") audio.playUpgradeInstall();
    refreshProfileBadges();
    syncHubGarageMetrics();
    const nextStats = computeCarStats(car, upg);
    const catMeta = UPGRADE_CATEGORIES.find((c) => c.key === statKey);
    showProfileToast(
      `${catMeta ? catMeta.label : statKey.toUpperCase()} STAGE ${upg[statKey]}/${MAX_UPGRADE_STAGE}`,
      `${car.shortName} · RANK ${nextStats.currentRank} · ${nextStats.topSpeedKmh} KM/H`
    );
    return { ok: true, statKey, level: upg[statKey], stats: nextStats };
  }

  function setMenuScreen(nextScreen, opts = {}) {
    // Unified Garage: route all legacy showroom/garage screen names into ONE unified GARAGE menu
    const requested = nextScreen === "showroom-detail" || nextScreen === "showroom" || nextScreen === "garage"
      ? "garage-collection"
      : nextScreen;
    const validScreens = ["hub", "garage-collection", "settings", "career"];
    const clean = validScreens.includes(requested) ? requested : "hub";
    if (clean !== activeMenuScreen) {
      previousMenuScreen = activeMenuScreen;
    }
    activeMenuScreen = clean;
    setA9Drawer(null);
    if (titleOverlay) titleOverlay.dataset.screen = clean;
    if (gcScreenEl) gcScreenEl.classList.toggle("hidden", clean !== "garage-collection");
    if (srScreenEl) srScreenEl.classList.add("hidden");
    if (settingsScreenEl) settingsScreenEl.classList.toggle("hidden", clean !== "settings");
    if (careerScreenEl) careerScreenEl.classList.toggle("hidden", clean !== "career");

    if (clean === "garage-collection") {
      if (opts.tab !== undefined) {
        activeShowroomTab = opts.tab || null;
      } else {
        activeShowroomTab = null;
      }
      document.querySelectorAll("#sr-tabs-row [data-sr-tab]").forEach((btn) => {
        const on = btn.dataset.srTab === activeShowroomTab;
        btn.classList.toggle("active", on);
        btn.classList.toggle("is-highlighted", activeShowroomTab ? on : btn.dataset.srTab === "upgrade");
        btn.setAttribute("aria-selected", String(on));
      });
      renderGarageCollectionScreen();
    } else {
      activeShowroomTab = null;
      if (srTabTrayEl) srTabTrayEl.classList.add("hidden");
      if (clean === "settings") {
        setSettingsCategory(opts.category || activeSettingsCat || "all");
        syncSettingsScreenUi();
      } else if (clean === "career") {
        setCareerTab(opts.tab || activeCareerTab || "series");
        renderCareerScreen();
      }
    }
    refreshProfileBadges();
  }

  function setGcFilter(carClass) {
    gcClassFilter = String(carClass || "ALL").toUpperCase();
    document.querySelectorAll("#gc-class-filters [data-gc-class]").forEach((btn) => {
      const on = btn.dataset.gcClass === gcClassFilter;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    const filtered = filterCarsByClass(gcClassFilter);
    if (filtered.length && !filtered.some((c) => c.id === selectedRosterCarId)) {
      selectRosterCar(filtered[0].id, { scrollIntoView: false });
    } else {
      renderGarageCollectionScreen();
    }
  }

  function renderGarageCollectionScreen() {
    if (!gcScreenEl) return;
    const car = getCarById(selectedRosterCarId);
    const owned = isRosterCarOwned(car.id);
    const mpFreeAccess = Boolean(returnToMpAfterGarage);
    const canSelectCar = owned || mpFreeAccess;
    const equipped = car.id === (mpFreeAccess ? selectedRosterCarId : equippedOwnedCarId) && canSelectCar;
    const st = computeCarStats(car, getRosterCarUpgrades(car.id));
    const ownedTotal = CAR_ROSTER.filter((c) => isRosterCarOwned(c.id)).length;

    const elOwnedLbl = document.getElementById("gc-owned-label");
    if (elOwnedLbl) {
      elOwnedLbl.textContent = mpFreeAccess
        ? `${CAR_ROSTER.length} / ${CAR_ROSTER.length} MP UNLOCKED`
        : `${ownedTotal} / ${CAR_ROSTER.length} OWNED`;
    }

    const elCrest = document.getElementById("gc-crest");
    if (elCrest) elCrest.innerHTML = renderBrandCrestSvg(car, 36);
    const elMake = document.getElementById("gc-make");
    const elModel = document.getElementById("gc-model");
    if (elMake) elMake.textContent = car.make;
    if (elModel) elModel.textContent = car.model;

    // Sync Hexagonal CLASS Shield, 5-Star Tier & Stage Progress Strip inside Unified Garage
    const shield = document.getElementById("sr-class-shield");
    const letter = document.getElementById("sr-class-letter");
    if (shield) shield.className = `ah-class-shield is-class-${car.carClass.toLowerCase()} ah-sr-shield ah-ug-shield`;
    if (letter) letter.textContent = car.carClass;

    const starsRow = document.getElementById("sr-stars-row");
    if (starsRow) {
      let starsHtml = "";
      for (let i = 1; i <= 5; i++) {
        starsHtml += `<span class="ah-sr-star${i <= car.starTier ? " is-filled" : ""}" aria-hidden="true">★</span>`;
      }
      starsRow.innerHTML = starsHtml;
    }

    const stagePill = document.getElementById("sr-stage-pill");
    const stageBottomFill = document.getElementById("sr-stage-bottom-fill");
    const stageHatched = document.getElementById("sr-stage-hatched");
    const stagePct = canSelectCar ? st.stagePct : 0;
    if (stagePill) {
      stagePill.textContent = owned
        ? `STAGE ${st.stage}/${st.maxStage}`
        : (mpFreeAccess ? "MP FREE" : "LOCKED");
    }
    setTelemetryBarScale(stageBottomFill, stagePct);
    if (stageHatched) {
      const ticks = stageHatched.querySelectorAll(".ah-sr-stage-tick");
      const activeCount = canSelectCar ? Math.round((st.stagePct / 100) * ticks.length) : 0;
      for (let i = 0; i < ticks.length; i++) {
        ticks[i].classList.toggle("is-active", i < activeCount);
      }
    }

    const elClassPill = document.getElementById("gc-class-pill");
    if (elClassPill) elClassPill.innerHTML = `<span>${car.classLabel}</span>`;
    const elRankCur = document.getElementById("gc-rank-cur");
    const elRankMax = document.getElementById("gc-rank-max");
    const elRankFill = document.getElementById("gc-rank-fill");
    if (elRankCur) elRankCur.textContent = String(st.currentRank);
    if (elRankMax) elRankMax.textContent = String(st.maxRank);
    if (elRankFill) setTelemetryBarScale(elRankFill, st.rankPct);

    const setHatchRow = (key, curPct, maxPct, text) => {
      const pot = document.getElementById(`gc-pot-${key}`);
      const fill = document.getElementById(`gc-fill-${key}`);
      const val = document.getElementById(`gc-val-${key}`);
      setTelemetryBarScale(pot, maxPct);
      setTelemetryBarScale(fill, curPct);
      if (val) val.textContent = text;
    };
    setHatchRow("accel", st.accelPct, st.maxAccelPct, `${st.accelSec.toFixed(2)}s`);
    setHatchRow("speed", st.speedPct, st.maxSpeedPct, formatSpeedText(st.topSpeedKmh, false));
    setHatchRow("handling", st.handlingPct, st.maxHandlingPct, `${st.handlingG.toFixed(2)}G`);
    setHatchRow("nitro", st.nitroPct, st.maxNitroPct, `+${formatSpeedText(st.nitroBonusKmh, false)}`);

    const statusPill = document.getElementById("gc-status-pill");
    if (statusPill) {
      statusPill.classList.toggle("is-owned", canSelectCar);
      statusPill.classList.toggle("is-locked", !canSelectCar);
      statusPill.innerHTML = owned
        ? `<span>OWNED</span><span class="ah-gc-status-sep">|</span><span id="gc-stage-text">STAGE ${st.stage} / ${st.maxStage}</span>`
        : mpFreeAccess
          ? `<span>MP UNLOCKED</span><span class="ah-gc-status-sep">|</span><span id="gc-stage-text">READY FOR MULTIPLAYER</span>`
          : `<span>LOCKED</span><span class="ah-gc-status-sep">|</span><span id="gc-stage-text">CREDITS OR TOKENS</span>`;
    }

    const ownedActions = document.getElementById("gc-owned-actions");
    const lockedActions = document.getElementById("gc-locked-actions");
    const btnGcDriveEl = document.getElementById("btn-gc-drive");
    const btnSrTestDriveEl = document.getElementById("btn-sr-testdrive");
    if (ownedActions) ownedActions.classList.toggle("hidden", !canSelectCar);
    if (lockedActions) lockedActions.classList.toggle("hidden", canSelectCar);
    if (btnGcDriveEl) btnGcDriveEl.classList.toggle("hidden", mpFreeAccess);
    if (btnSrTestDriveEl) btnSrTestDriveEl.classList.toggle("hidden", mpFreeAccess);

    const btnSelect = document.getElementById("btn-gc-select");
    if (btnSelect) {
      btnSelect.classList.toggle("is-equipped", equipped);
      btnSelect.style.gridColumn = mpFreeAccess ? "1 / -1" : "";
      btnSelect.style.whiteSpace = "nowrap";
      btnSelect.innerHTML = `<span>${mpFreeAccess ? "SELECT FOR MP" : (equipped ? "EQUIPPED" : "SELECT CAR")}</span>`;
    }
    if (!canSelectCar) {
      const crVal = document.getElementById("gc-buy-credits-val");
      const tokVal = document.getElementById("gc-buy-tokens-val");
      const btnCr = document.getElementById("btn-gc-buy-credits");
      const btnTok = document.getElementById("btn-gc-buy-tokens");
      if (crVal) crVal.textContent = `${car.priceCredits.toLocaleString()} C`;
      if (tokVal) tokVal.textContent = `${car.priceTokens.toLocaleString()} T`;
      if (btnCr) btnCr.disabled = (profile.credits || 0) < car.priceCredits;
      if (btnTok) btnTok.disabled = (profile.tokens || 0) < car.priceTokens;
    }

    // Render interactive right-side Upgrade / Customize / Body Kits / Decals / Import Parts drawer
    renderShowroomTabDrawer(car, owned);

    // Render filtered horizontal car thumbnail strip
    const strip = document.getElementById("gc-car-strip");
    if (!strip) return;
    const filtered = filterCarsByClass(gcClassFilter);
    strip.innerHTML = "";
    for (const item of filtered) {
      const itemOwned = isRosterCarOwned(item.id);
      const itemMpFree = itemOwned || mpFreeAccess;
      const itemStats = computeCarStats(item, getRosterCarUpgrades(item.id));
      const active = item.id === selectedRosterCarId;
      const card = document.createElement("button");
      card.type = "button";
      card.role = "option";
      card.setAttribute("aria-selected", String(active));
      card.dataset.gcCarId = item.id;
      card.className =
        `ah-car-card is-class-${item.carClass.toLowerCase()}` +
        (active ? " active" : "") +
        (itemMpFree ? " is-owned" : " is-locked");
      const footRight = itemOwned
        ? `<span class="ah-car-card-price">${formatSpeedText(itemStats.topSpeedKmh, false)}</span>`
        : mpFreeAccess
          ? `<span class="ah-car-card-price">${formatSpeedText(itemStats.topSpeedKmh, false)} · MP</span>`
          : `<span class="ah-car-card-price">${formatCompactPrice(item.priceCredits)} C<em>${item.priceTokens} T</em></span>`;
      card.innerHTML = `
        ${renderCarThumbnailSvg(item)}
        <div class="ah-car-card-top">
          <span class="ah-car-class-pill">${item.classLabel}</span>
          <span class="ah-gc-card-rank">${itemStats.currentRank}</span>
        </div>
        <div class="ah-car-card-foot">
          <span class="ah-car-card-name">${item.shortName}</span>
          ${footRight}
        </div>
      `;
      card.addEventListener("pointerenter", () => {
        if (engine && typeof engine.loadRosterGlbForHeroCar === "function" && item.glbPath) {
          engine.loadRosterGlbForHeroCar(item.glbPath, { background: true });
        }
      });
      card.addEventListener("click", () => selectRosterCar(item.id, { scrollIntoView: true }));
      strip.appendChild(card);
    }
    const activeStripCard = strip.querySelector(".ah-car-card.active");
    if (activeStripCard && typeof activeStripCard.scrollIntoView === "function") {
      activeStripCard.scrollIntoView({ behavior: "auto", block: "nearest", inline: "center" });
    }
  }

  function setShowroomTab(tabName) {
    const clean = tabName && activeShowroomTab === tabName ? null : (tabName || null);
    activeShowroomTab = clean;
    document.querySelectorAll("#sr-tabs-row [data-sr-tab]").forEach((btn) => {
      const on = btn.dataset.srTab === activeShowroomTab;
      btn.classList.toggle("active", on);
      btn.classList.toggle("is-highlighted", activeShowroomTab ? on : btn.dataset.srTab === "upgrade");
      btn.setAttribute("aria-selected", String(on));
    });
    renderGarageCollectionScreen();
    renderShowroomDetailScreen();
  }

  function renderShowroomTabDrawer(car, owned) {
    if (!srTabTrayEl) return;
    if (!activeShowroomTab) {
      srTabTrayEl.classList.add("hidden");
      return;
    }
    srTabTrayEl.classList.remove("hidden");
    const titleEl = document.getElementById("sr-tray-title");
    const bodyEl = document.getElementById("sr-tray-body");
    if (!bodyEl) return;

    const titles = {
      upgrade: "TUNING & UPGRADES",
      customize: "LIVE 3D CUSTOMIZE",
      bodykits: "AERO BODY KITS",
      decals: "RACING DECALS",
      parts: "IMPORT PARTS",
    };
    if (titleEl) titleEl.textContent = titles[activeShowroomTab] || "CUSTOMIZE";
    bodyEl.innerHTML = "";

    if (activeShowroomTab === "upgrade") {
      if (!owned) {
        bodyEl.innerHTML = `<div class="ah-sr-tray-item"><div class="ah-sr-tray-item-info"><strong>CAR LOCKED</strong><span>Purchase this car with Credits or rare Tokens first to unlock Stage 1–5 tuning upgrades.</span></div></div>`;
        return;
      }
      const upg = getRosterCarUpgrades(car.id);
      const curStats = computeCarStats(car, upg);
      const formatCategoryStat = (statsObj, key, stageLv = 0) => {
        if (key === "engine") return formatSpeedText(statsObj.topSpeedKmh, true);
        if (key === "brakes") return `${statsObj.accelSec.toFixed(2)}s`;
        if (key === "tires") return `${statsObj.handlingG.toFixed(2)}G`;
        const nitroDurSec = (4.2 + Math.max(0, stageLv) * 0.55).toFixed(1);
        return `${nitroDurSec}s`;
      };
      for (const cat of UPGRADE_CATEGORIES) {
        const lv = Math.max(0, Math.min(MAX_UPGRADE_STAGE, Number(upg[cat.key]) || 0));
        const maxed = lv >= MAX_UPGRADE_STAGE;
        const costInfo = maxed ? null : getUpgradeStageCost(car, cat.key, lv);
        const isProNext = Boolean(costInfo && costInfo.isProStage5);
        const nextUpg = maxed ? upg : { ...upg, [cat.key]: lv + 1, stageVersion: MAX_UPGRADE_STAGE };
        const nextStats = computeCarStats(car, nextUpg);
        const curValStr = formatCategoryStat(curStats, cat.key, lv);
        const nextValStr = formatCategoryStat(nextStats, cat.key, Math.min(MAX_UPGRADE_STAGE, lv + 1));
        const extraSpeedNote = (!maxed && cat.key === "brakes" && nextStats.topSpeedKmh > curStats.topSpeedKmh)
          ? ` (+${nextStats.topSpeedKmh - curStats.topSpeedKmh} km/h)`
          : (cat.key === "nitro" ? ` (+${formatSpeedText(curStats.nitroBonusKmh, true)})` : "");
        const pipsHtml = [0, 1, 2, 3, 4]
          .map((i) => `<span class="ah-sr-upg-pip${i < lv ? " is-filled" : ""}${i === 4 ? " is-pro" : ""}"></span>`)
          .join("");
        const card = document.createElement("div");
        card.className = "ah-sr-upg-card" + (isProNext ? " is-pro-next" : "");
        card.innerHTML = `
          <div class="ah-sr-upg-head">
            <div class="ah-sr-upg-title">
              <strong>${cat.label}</strong>
              <span>${isProNext ? cat.proStage5Note : cat.subtitle}</span>
            </div>
            <span class="ah-sr-upg-stage-tag${maxed ? " is-max" : ""}">STAGE ${lv}/${MAX_UPGRADE_STAGE}</span>
          </div>
          <div class="ah-sr-upg-pips" aria-label="Stage ${lv} of ${MAX_UPGRADE_STAGE}">${pipsHtml}</div>
          <div class="ah-sr-upg-foot">
            <span class="ah-sr-upg-delta">${curValStr}${maxed ? "" : `<em>→ ${nextValStr}${extraSpeedNote}</em>`}</span>
            ${
              maxed
                ? `<span class="ah-sr-tray-badge">MAXED</span>`
                : `<div class="ah-sr-upg-btns">
                    <button type="button" class="ah-sr-mini-buy is-cr" data-upg-cur="credits" ${(profile.credits || 0) < costInfo.credits ? "disabled" : ""}>${formatCompactPrice(costInfo.credits)} C</button>
                    <button type="button" class="ah-sr-mini-buy is-tok${isProNext ? " is-pro-tok" : ""}" data-upg-cur="tokens" ${(profile.tokens || 0) < costInfo.tokens ? "disabled" : ""}>${isProNext ? "PRO " : ""}${costInfo.tokens} T</button>
                  </div>`
            }
          </div>
        `;
        card.querySelectorAll("[data-upg-cur]").forEach((b) => {
          b.addEventListener("click", () => purchaseRosterCarUpgrade(car.id, cat.key, b.dataset.upgCur));
        });
        bodyEl.appendChild(card);
      }
      return;
    }

    if (activeShowroomTab === "customize") {
      const cust = getCarCustomization(car.id);

      // 1. Paint Swatches (7 vibrant automotive colors)
      const activePaintMeta = GARAGE_PAINT_SWATCHES.find((p) => p.hex.toLowerCase() === String(cust.paint).toLowerCase());
      const paintSec = document.createElement("div");
      paintSec.className = "ah-sr-cust-section";
      paintSec.innerHTML = `
        <div class="ah-sr-cust-head">
          <span class="ah-sr-tray-subhead">BODY PAINT</span>
          <span class="ah-sr-cust-val">${activePaintMeta ? activePaintMeta.name : String(cust.paint).toUpperCase()}</span>
        </div>
      `;
      const paintGrid = document.createElement("div");
      paintGrid.className = "ah-sr-paint-grid";
      for (const p of GARAGE_PAINT_SWATCHES) {
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "ah-sr-swatch-btn" + (String(cust.paint).toLowerCase() === p.hex.toLowerCase() ? " active" : "");
        sw.style.background = p.hex;
        sw.title = p.name;
        sw.dataset.paintHex = p.hex;
        sw.setAttribute("aria-label", p.name);
        sw.addEventListener("click", () => {
          const patch = { paint: p.hex };
          if (p.suggestedFinish) patch.finish = p.suggestedFinish;
          applyCarCustomization(car.id, patch);
          syncA9PaintAndUnderglowUi();
          renderShowroomDetailScreen();
        });
        paintGrid.appendChild(sw);
      }
      paintSec.appendChild(paintGrid);
      bodyEl.appendChild(paintSec);

      // 2. Paint Finish Toggles (Gloss Clearcoat / Metallic / Matte)
      const finishSec = document.createElement("div");
      finishSec.className = "ah-sr-cust-section";
      const activeFinishMeta = GARAGE_PAINT_FINISHES.find((f) => f.id === cust.finish) || GARAGE_PAINT_FINISHES[0];
      finishSec.innerHTML = `
        <div class="ah-sr-cust-head">
          <span class="ah-sr-tray-subhead">PAINT FINISH</span>
          <span class="ah-sr-cust-val">${activeFinishMeta.name}</span>
        </div>
      `;
      const finishRow = document.createElement("div");
      finishRow.className = "ah-sr-pill-row";
      for (const fin of GARAGE_PAINT_FINISHES) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ah-sr-pill-btn" + (cust.finish === fin.id ? " active" : "");
        btn.dataset.finishId = fin.id;
        btn.textContent = fin.id === "gloss" ? "GLOSS" : fin.name.toUpperCase();
        btn.title = `${fin.name} — ${fin.desc}`;
        btn.addEventListener("click", () => {
          applyCarCustomization(car.id, { finish: fin.id });
          syncHubGarageMetrics();
        });
        finishRow.appendChild(btn);
      }
      finishSec.appendChild(finishRow);
      bodyEl.appendChild(finishSec);

      // 3. Brake Calipers (Red / Cyan / Gold / Lime)
      const calSec = document.createElement("div");
      calSec.className = "ah-sr-cust-section";
      const curCalHex = String(cust.caliperColor || "#e11d48").toLowerCase();
      const activeCalMeta = GARAGE_CALIPER_COLORS.find((c) => c.hex.toLowerCase() === curCalHex) || GARAGE_CALIPER_COLORS[0];
      calSec.innerHTML = `
        <div class="ah-sr-cust-head">
          <span class="ah-sr-tray-subhead">BRAKE CALIPERS</span>
          <span class="ah-sr-cust-val">${activeCalMeta.name}</span>
        </div>
      `;
      const calGrid = document.createElement("div");
      calGrid.className = "ah-sr-caliper-grid";
      for (const c of GARAGE_CALIPER_COLORS) {
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "ah-sr-swatch-btn" + (curCalHex === c.hex.toLowerCase() ? " active" : "");
        sw.style.background = c.hex;
        sw.title = `${c.name} Calipers`;
        sw.dataset.caliperHex = c.hex;
        sw.setAttribute("aria-label", `${c.name} Brake Calipers`);
        sw.addEventListener("click", () => {
          applyCarCustomization(car.id, { caliperColor: c.hex });
          renderShowroomDetailScreen();
        });
        calGrid.appendChild(sw);
      }
      calSec.appendChild(calGrid);
      bodyEl.appendChild(calSec);

      // 4. Neon Underglow (Toggle + Swatches — Showroom & Races)
      const ugSec = document.createElement("div");
      ugSec.className = "ah-sr-cust-section";
      const ugOn = Boolean(cust.underglowColor && cust.underglowColor !== "off");
      const activeUgHex = ugOn ? String(cust.underglowColor).toLowerCase() : "off";
      const ugToggleRow = document.createElement("div");
      ugToggleRow.className = "ah-sr-toggle-row";
      ugToggleRow.innerHTML = `
        <div class="ah-sr-tray-item-info">
          <strong>NEON UNDERGLOW</strong>
          <span>${ugOn ? "Active in Showroom & Races" : "Ground glow & chassis PointLight"}</span>
        </div>
        <button type="button" class="ah-sr-toggle-switch${ugOn ? " is-on" : ""}" data-ug-toggle>${ugOn ? "ON" : "OFF"}</button>
      `;
      const ugToggleBtn = ugToggleRow.querySelector("[data-ug-toggle]");
      if (ugToggleBtn) {
        ugToggleBtn.addEventListener("click", () => {
          const nextUg = ugOn ? "off" : (lastUnderglowColor || "#00f0ff");
          applyCarCustomization(car.id, { underglowColor: nextUg });
          syncA9PaintAndUnderglowUi();
          renderShowroomDetailScreen();
        });
      }
      ugSec.appendChild(ugToggleRow);

      const ugGrid = document.createElement("div");
      ugGrid.className = "ah-sr-ug-grid";
      for (const u of GARAGE_UNDERGLOW_COLORS) {
        const sw = document.createElement("button");
        sw.type = "button";
        const isOff = u.hex === "off";
        sw.className =
          "ah-sr-swatch-btn" +
          (isOff ? " is-off-swatch" : "") +
          (activeUgHex === u.hex.toLowerCase() ? " active" : "");
        if (isOff) {
          sw.textContent = "OFF";
        } else {
          sw.style.background = u.hex;
          sw.style.boxShadow = `0 0 10px ${u.hex}88`;
        }
        sw.title = u.name;
        sw.dataset.ugHex = u.hex;
        sw.setAttribute("aria-label", `Underglow ${u.name}`);
        sw.addEventListener("click", () => {
          applyCarCustomization(car.id, { underglowColor: u.hex });
          syncA9PaintAndUnderglowUi();
          renderShowroomDetailScreen();
        });
        ugGrid.appendChild(sw);
      }
      ugSec.appendChild(ugGrid);
      bodyEl.appendChild(ugSec);

      // 5. Rim Finish (Chrome / Satin Black / Bronze)
      const rimSec = document.createElement("div");
      rimSec.className = "ah-sr-cust-section";
      const curRim = cust.rimFinish || "chrome";
      const activeRimMeta = GARAGE_RIM_FINISHES.find((r) => r.id === curRim) || GARAGE_RIM_FINISHES[0];
      rimSec.innerHTML = `
        <div class="ah-sr-cust-head">
          <span class="ah-sr-tray-subhead">WHEEL RIM FINISH</span>
          <span class="ah-sr-cust-val">${activeRimMeta.name}</span>
        </div>
      `;
      const rimRow = document.createElement("div");
      rimRow.className = "ah-sr-pill-row";
      for (const r of GARAGE_RIM_FINISHES) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ah-sr-pill-btn" + (curRim === r.id ? " active" : "");
        btn.dataset.rimFinish = r.id;
        btn.innerHTML = `<span class="ah-sr-rim-dot" style="background:${r.swatch}"></span><span>${r.name.toUpperCase()}</span>`;
        btn.addEventListener("click", () => {
          applyCarCustomization(car.id, { rimFinish: r.id });
          renderShowroomDetailScreen();
        });
        rimRow.appendChild(btn);
      }
      rimSec.appendChild(rimRow);
      bodyEl.appendChild(rimSec);

      // 6. Visual Aero / Rear Wing & Trim Toggle
      const wingSec = document.createElement("div");
      wingSec.className = "ah-sr-cust-section";
      const wingOn = Boolean(cust.rearWing);
      const wingRow = document.createElement("div");
      wingRow.className = "ah-sr-toggle-row";
      wingRow.innerHTML = `
        <div class="ah-sr-tray-item-info">
          <strong>REAR WING &amp; AERO TRIM</strong>
          <span>${wingOn ? "Carbon GT Wing & Front Splitter Active" : "Clean Street Rear Deck"}</span>
        </div>
        <button type="button" class="ah-sr-toggle-switch${wingOn ? " is-on" : ""}" data-wing-toggle>${wingOn ? "ON" : "OFF"}</button>
      `;
      const wingBtn = wingRow.querySelector("[data-wing-toggle]");
      if (wingBtn) {
        wingBtn.addEventListener("click", () => {
          applyCarCustomization(car.id, { rearWing: !wingOn });
          renderShowroomDetailScreen();
        });
      }
      wingSec.appendChild(wingRow);
      bodyEl.appendChild(wingSec);
      return;
    }

    if (activeShowroomTab === "bodykits") {
      const cust = getCarCustomization(car.id);
      const activeKit = cust.aeroKit || "stock";

      const wingToggle = document.createElement("div");
      wingToggle.className = "ah-sr-toggle-row";
      wingToggle.innerHTML = `
        <div class="ah-sr-tray-item-info">
          <strong>REAR WING &amp; SPLITTER TRIM</strong>
          <span>${cust.rearWing ? "Active Carbon Aero Hardware" : "Wing Removed · Clean Deck"}</span>
        </div>
        <button type="button" class="ah-sr-toggle-switch${cust.rearWing ? " is-on" : ""}" data-kit-wing-toggle>${cust.rearWing ? "ON" : "OFF"}</button>
      `;
      const wingToggleBtn = wingToggle.querySelector("[data-kit-wing-toggle]");
      if (wingToggleBtn) {
        wingToggleBtn.addEventListener("click", () => {
          applyCarCustomization(car.id, { rearWing: !cust.rearWing });
          renderShowroomDetailScreen();
        });
      }
      bodyEl.appendChild(wingToggle);

      for (const kit of SHOWROOM_BODY_KITS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ah-sr-tray-item" + (activeKit === kit.id ? " active" : "");
        btn.innerHTML = `
          <div class="ah-sr-tray-item-info">
            <strong>${kit.name}</strong>
            <span>${kit.desc}</span>
          </div>
          <span class="ah-sr-tray-badge">${activeKit === kit.id ? "EQUIPPED" : kit.tag}</span>
        `;
        btn.addEventListener("click", () => {
          applyCarCustomization(car.id, {
            aeroKit: kit.id,
            rearWing: kit.id === "stock" ? cust.rearWing : true,
          });
          syncHubGarageMetrics();
        });
        bodyEl.appendChild(btn);
      }
      return;
    }

    if (activeShowroomTab === "decals") {
      const cust = getCarCustomization(car.id);
      const activeDecal = cust.decalId || "none";
      for (const dec of SHOWROOM_DECALS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ah-sr-tray-item" + (activeDecal === dec.id ? " active" : "");
        btn.innerHTML = `
          <div class="ah-sr-tray-item-info">
            <strong>${dec.name}</strong>
            <span>Accent trim &amp; racing graphics</span>
          </div>
          <span class="ah-sr-tray-badge">${activeDecal === dec.id ? "EQUIPPED" : dec.tag}</span>
        `;
        btn.addEventListener("click", () => {
          const patch = { decalId: dec.id, aeroTrimColor: dec.accent };
          if (dec.pattern === "carbon") patch.finish = "matte";
          applyCarCustomization(car.id, patch);
          syncHubGarageMetrics();
        });
        bodyEl.appendChild(btn);
      }
      return;
    }

    if (activeShowroomTab === "parts") {
      const glbInfo = engine && typeof engine.getCustomGlbInfo === "function" ? engine.getCustomGlbInfo() : { active: false };
      const glbWrap = document.createElement("div");
      glbWrap.className = "ah-sr-tray-item";
      glbWrap.style.flexDirection = "column";
      glbWrap.style.alignItems = "stretch";
      const glbDesc = glbInfo.active
        ? `${glbInfo.isCustomUpload ? "Custom .GLB" : "Bundled .GLB"}: ${glbInfo.fileName} (${glbInfo.meshCount} meshes, ${glbInfo.wheelCount} wheels · 4.4m Box3)`
        : "Load a local .glb / .gltf car model normalized to 4.4m";
      glbWrap.innerHTML = `
        <div class="ah-sr-tray-item-info">
          <strong>3D .GLB MODEL IMPORTER</strong>
          <span>${glbDesc}</span>
        </div>
        <div style="display:flex;gap:6px;margin-top:6px;">
          <button id="btn-sr-import-glb" type="button" class="ah-sr-glb-btn">${glbInfo.isCustomUpload ? "SWAP .GLB FILE" : "IMPORT .GLB"}</button>
          ${glbInfo.isCustomUpload ? `<button id="btn-sr-reset-glb" type="button" class="ah-sr-mini-nav" style="height:auto;padding:0 10px;">RESET</button>` : ""}
        </div>
      `;
      const importBtn = glbWrap.querySelector("#btn-sr-import-glb");
      if (importBtn) {
        importBtn.addEventListener("click", () => {
          const inp = document.getElementById("sr-glb-file-input");
          if (inp) inp.click();
        });
      }
      const resetGlbBtn = glbWrap.querySelector("#btn-sr-reset-glb");
      if (resetGlbBtn) {
        resetGlbBtn.addEventListener("click", () => {
          if (engine && typeof engine.clearCustomGlb === "function") engine.clearCustomGlb();
          renderShowroomDetailScreen();
          showProfileToast("SHOWROOM MODEL", "Restored stock vehicle chassis");
        });
      }
      bodyEl.appendChild(glbWrap);

      const upg = getRosterCarUpgrades(car.id);
      for (const part of SHOWROOM_IMPORT_PARTS) {
        const lv = Math.max(0, Math.min(MAX_UPGRADE_STAGE, Number(upg[part.id]) || 0));
        const maxxed = lv >= MAX_UPGRADE_STAGE;
        const row = document.createElement("div");
        row.className = "ah-sr-tray-item";
        row.innerHTML = `
          <div class="ah-sr-tray-item-info">
            <strong>${part.name}</strong>
            <span>${part.slot} · ${part.boostText} (STAGE ${lv}/${MAX_UPGRADE_STAGE})</span>
          </div>
          ${
            !owned
              ? `<span class="ah-sr-tray-badge">LOCKED</span>`
              : maxxed
              ? `<span class="ah-sr-tray-badge">INSTALLED</span>`
              : `<div class="ah-sr-upg-btns">
                  <button type="button" class="ah-sr-mini-buy is-cr" data-part-cur="credits" ${(profile.credits || 0) < part.costCredits ? "disabled" : ""}>${formatCompactPrice(part.costCredits)} C</button>
                  <button type="button" class="ah-sr-mini-buy is-tok" data-part-cur="tokens" ${(profile.tokens || 0) < part.costTokens ? "disabled" : ""}>${part.costTokens} T</button>
                </div>`
          }
        `;
        row.querySelectorAll("[data-part-cur]").forEach((b) => {
          b.addEventListener("click", () =>
            purchaseRosterCarUpgrade(car.id, part.id, b.dataset.partCur, {
              credits: part.costCredits,
              tokens: part.costTokens,
            })
          );
        });
        bodyEl.appendChild(row);
      }
    }
  }

  function renderShowroomDetailScreen() {
    if (!srScreenEl) return;
    const car = getCarById(selectedRosterCarId);
    const owned = isRosterCarOwned(car.id);
    const equipped = car.id === equippedOwnedCarId && owned;
    const st = computeCarStats(car, getRosterCarUpgrades(car.id));
    const idx = CAR_ROSTER.findIndex((c) => c.id === car.id);
    const ownedCount = CAR_ROSTER.filter((c) => isRosterCarOwned(c.id)).length;

    const elMake = document.getElementById("sr-make");
    const elModel = document.getElementById("sr-model");
    if (elMake) elMake.textContent = car.make;
    if (elModel) elModel.textContent = car.model;

    const shield = document.getElementById("sr-class-shield");
    const letter = document.getElementById("sr-class-letter");
    if (shield) shield.className = `ah-class-shield is-class-${car.carClass.toLowerCase()} ah-sr-shield`;
    if (letter) letter.textContent = car.carClass;

    const elRankCur = document.getElementById("sr-rank-cur");
    const elRankMax = document.getElementById("sr-rank-max");
    if (elRankCur) elRankCur.textContent = st.currentRank.toLocaleString();
    if (elRankMax) elRankMax.textContent = st.maxRank.toLocaleString();

    const starsRow = document.getElementById("sr-stars-row");
    if (starsRow) {
      let starsHtml = "";
      for (let i = 1; i <= 5; i++) {
        starsHtml += `<span class="ah-sr-star${i <= car.starTier ? " is-filled" : ""}" aria-hidden="true">★</span>`;
      }
      starsRow.innerHTML = starsHtml;
    }

    const stageLabel = document.getElementById("sr-stage-label");
    const stageReadout = document.getElementById("sr-stage-readout");
    const stageFill = document.getElementById("sr-stage-fill");
    const stagePill = document.getElementById("sr-stage-pill");
    const stageBottomFill = document.getElementById("sr-stage-bottom-fill");
    const stageHatched = document.getElementById("sr-stage-hatched");
    const mpFreeDetail = Boolean(returnToMpAfterGarage);
    const colPct = Math.max(10, Math.round((ownedCount / CAR_ROSTER.length) * 100));
    const stagePct = (owned || mpFreeDetail) ? st.stagePct : 0;
    if (stageLabel) stageLabel.textContent = owned ? "CAR COLLECTION" : (mpFreeDetail ? "MULTIPLAYER ACCESS" : "UNLOCK STATUS");
    if (stageReadout) stageReadout.textContent = owned ? `${ownedCount} / ${CAR_ROSTER.length}` : (mpFreeDetail ? `${CAR_ROSTER.length} / ${CAR_ROSTER.length} MP FREE` : `${formatCompactPrice(car.priceCredits)} C · ${car.priceTokens} T`);
    setTelemetryBarScale(stageFill, (owned || mpFreeDetail) ? colPct : 0);
    if (stagePill) stagePill.textContent = owned ? `STAGE ${st.stage}/${st.maxStage}` : (mpFreeDetail ? "MP FREE" : "LOCKED");
    setTelemetryBarScale(stageBottomFill, stagePct);
    if (stageHatched) {
      const ticks = stageHatched.querySelectorAll(".ah-sr-stage-tick");
      const activeCount = (owned || mpFreeDetail) ? Math.round((st.stagePct / 100) * ticks.length) : 0;
      for (let i = 0; i < ticks.length; i++) {
        ticks[i].classList.toggle("is-active", i < activeCount);
      }
    }

    const elSpV = document.getElementById("sr-val-speed");
    const elAcV = document.getElementById("sr-val-accel");
    const elHaV = document.getElementById("sr-val-handling");
    const elNiV = document.getElementById("sr-val-nitro");
    if (elSpV) elSpV.textContent = formatSpeedText(st.topSpeedKmh, true);
    if (elAcV) elAcV.textContent = `${st.accelSec.toFixed(2)} s`;
    if (elHaV) elHaV.textContent = `${st.handlingG.toFixed(2)} g`;
    if (elNiV) elNiV.textContent = `+${formatSpeedText(st.nitroBonusKmh, true)}`;

    const bSp = document.getElementById("sr-bar-speed");
    const bAc = document.getElementById("sr-bar-accel");
    const bHa = document.getElementById("sr-bar-handling");
    const bNi = document.getElementById("sr-bar-nitro");
    setTelemetryBarScale(bSp, st.speedPct);
    setTelemetryBarScale(bAc, st.accelPct);
    setTelemetryBarScale(bHa, st.handlingPct);
    setTelemetryBarScale(bNi, st.nitroPct);

    const idxEl = document.getElementById("sr-car-index");
    if (idxEl) idxEl.textContent = `${idx + 1} / ${CAR_ROSTER.length}`;

    const btnSelect = document.getElementById("btn-sr-select");
    const dualBuyRow = document.getElementById("sr-locked-buy-row");
    if (btnSelect) {
      btnSelect.classList.toggle("hidden", !owned);
      btnSelect.classList.toggle("is-equipped", equipped);
      const spLabel = btnSelect.querySelector("span");
      if (spLabel) spLabel.textContent = equipped ? "SELECTED" : "SELECT";
    }
    if (dualBuyRow) dualBuyRow.classList.toggle("hidden", owned);
    if (!owned) {
      const crVal = document.getElementById("sr-buy-credits-val");
      const tokVal = document.getElementById("sr-buy-tokens-val");
      const btnCr = document.getElementById("btn-sr-buy-credits");
      const btnTok = document.getElementById("btn-sr-buy-tokens");
      if (crVal) crVal.textContent = `${car.priceCredits.toLocaleString()} C`;
      if (tokVal) tokVal.textContent = `${car.priceTokens.toLocaleString()} T`;
      if (btnCr) btnCr.disabled = (profile.credits || 0) < car.priceCredits;
      if (btnTok) btnTok.disabled = (profile.tokens || 0) < car.priceTokens;
    }

    renderShowroomTabDrawer(car, owned);
  }

  // Wire Hub Buttons -> Unified GARAGE Screen
  const btnHubTune = document.getElementById("btn-hub-tune");
  if (btnHubTune) {
    btnHubTune.addEventListener("click", () => setMenuScreen("garage-collection", { tab: "upgrade" }));
  }
  const btnHubShowroom = document.getElementById("btn-hub-showroom");
  if (btnHubShowroom) {
    btnHubShowroom.addEventListener("click", () => setMenuScreen("garage-collection", { tab: null }));
  }

  // Wire Unified GARAGE Navigation, Filters, Dual Buy & Actions
  const btnGcBack = document.getElementById("btn-gc-back");
  if (btnGcBack) {
    btnGcBack.addEventListener("click", () => {
      const backToMp = returnToMpAfterGarage;
      returnToMpAfterGarage = false;
      if (!backToMp && !isRosterCarOwned(selectedRosterCarId)) {
        selectRosterCar(equippedOwnedCarId, { scrollIntoView: false });
      }
      setMenuScreen("hub");
      if (backToMp) setA9Drawer("multiplayer");
    });
  }
  const btnGcMainMenu = document.getElementById("btn-gc-main-menu");
  if (btnGcMainMenu) {
    btnGcMainMenu.addEventListener("click", () => {
      returnToMpAfterGarage = false;
      if (!isRosterCarOwned(selectedRosterCarId)) {
        selectRosterCar(equippedOwnedCarId, { scrollIntoView: false });
      }
      setMenuScreen("hub");
    });
  }
  const btnGcSettings = document.getElementById("btn-gc-settings");
  if (btnGcSettings) btnGcSettings.addEventListener("click", () => setMenuScreen("settings"));

  const btnGcSelect = document.getElementById("btn-gc-select");
  if (btnGcSelect) {
    btnGcSelect.addEventListener("click", () => {
      const mpAllowed = Boolean(returnToMpAfterGarage);
      if (isRosterCarOwned(selectedRosterCarId) || mpAllowed) {
        selectRosterCar(selectedRosterCarId, { scrollIntoView: false, forMultiplayer: mpAllowed });
        const backToMp = returnToMpAfterGarage;
        returnToMpAfterGarage = false;
        setMenuScreen("hub");
        if (backToMp) setA9Drawer("multiplayer");
      }
    });
  }
  const btnGcDrive = document.getElementById("btn-gc-drive");
  if (btnGcDrive) {
    btnGcDrive.addEventListener("click", () => {
      if (!isRosterCarOwned(selectedRosterCarId)) selectRosterCar(equippedOwnedCarId);
      setMenuScreen("hub");
      triggerRaceLaunchTransition(selectedPlayMode);
    });
  }
  const btnGcBuyCr = document.getElementById("btn-gc-buy-credits");
  if (btnGcBuyCr) btnGcBuyCr.addEventListener("click", () => buyRosterCar(selectedRosterCarId, "credits"));
  const btnGcBuyTok = document.getElementById("btn-gc-buy-tokens");
  if (btnGcBuyTok) btnGcBuyTok.addEventListener("click", () => buyRosterCar(selectedRosterCarId, "tokens"));

  document.querySelectorAll("#gc-class-filters [data-gc-class]").forEach((btn) => {
    btn.addEventListener("click", () => setGcFilter(btn.dataset.gcClass || "ALL"));
  });

  const stepGcFiltered = (delta) => {
    const list = filterCarsByClass(gcClassFilter);
    if (!list.length) return;
    const idx = list.findIndex((c) => c.id === selectedRosterCarId);
    const nextIdx = (idx + delta + list.length) % list.length;
    selectRosterCar(list[nextIdx].id, { scrollIntoView: true });
  };
  const btnGcPrev = document.getElementById("btn-gc-prev");
  if (btnGcPrev) btnGcPrev.addEventListener("click", () => stepGcFiltered(-1));
  const btnGcNext = document.getElementById("btn-gc-next");
  if (btnGcNext) btnGcNext.addEventListener("click", () => stepGcFiltered(1));

  // Wire Showroom Detail Navigation, SHOP, PFP, GLB Importer, Tabs, Dual Buy, Test Drive & Race
  const btnSrBack = document.getElementById("btn-sr-back");
  if (btnSrBack) {
    btnSrBack.addEventListener("click", () => {
      setMenuScreen(previousMenuScreen === "garage-collection" ? "garage-collection" : "hub");
    });
  }
  const btnSrHubCrumb = document.getElementById("btn-sr-hub-crumb");
  if (btnSrHubCrumb) btnSrHubCrumb.addEventListener("click", () => setMenuScreen("hub"));
  const btnSrOpenPfp = document.getElementById("btn-sr-open-pfp");
  if (btnSrOpenPfp) btnSrOpenPfp.addEventListener("click", () => toggleProfilePfpModal(true));
  const btnSrShop = document.getElementById("btn-sr-shop");
  if (btnSrShop) btnSrShop.addEventListener("click", () => toggleShopModal(true));
  const btnSrToCollection = document.getElementById("btn-sr-to-collection");
  if (btnSrToCollection) btnSrToCollection.addEventListener("click", () => setMenuScreen("garage-collection"));
  const btnSrSettings = document.getElementById("btn-sr-settings");
  if (btnSrSettings) btnSrSettings.addEventListener("click", () => setMenuScreen("settings"));
  const btnSrTrayClose = document.getElementById("btn-sr-tray-close");
  if (btnSrTrayClose) btnSrTrayClose.addEventListener("click", () => setShowroomTab(null));

  const srGlbFileInput = document.getElementById("sr-glb-file-input");
  if (srGlbFileInput) {
    srGlbFileInput.addEventListener("change", async (e) => {
      const file = e.target && e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        if (engine && typeof engine.importCustomGlbFromArrayBuffer === "function") {
          const info = await engine.importCustomGlbFromArrayBuffer(buf, file.name);
          renderShowroomDetailScreen();
          showProfileToast("GLB IMPORTED", `${info.fileName} (${info.meshCount} meshes)`);
        }
      } catch (err) {
        showProfileToast("GLB IMPORT FAILED", (err && err.message) || "Invalid GLB file");
      } finally {
        srGlbFileInput.value = "";
      }
    });
  }

  document.querySelectorAll("#sr-tabs-row [data-sr-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.srTab;
      setShowroomTab(tab);
    });
  });

  const btnSrPrevCar = document.getElementById("btn-sr-prev-car");
  if (btnSrPrevCar) {
    btnSrPrevCar.addEventListener("click", () => {
      const idx = CAR_ROSTER.findIndex((c) => c.id === selectedRosterCarId);
      selectRosterCar(CAR_ROSTER[(idx - 1 + CAR_ROSTER.length) % CAR_ROSTER.length].id);
    });
  }
  const btnSrNextCar = document.getElementById("btn-sr-next-car");
  if (btnSrNextCar) {
    btnSrNextCar.addEventListener("click", () => {
      const idx = CAR_ROSTER.findIndex((c) => c.id === selectedRosterCarId);
      selectRosterCar(CAR_ROSTER[(idx + 1) % CAR_ROSTER.length].id);
    });
  }
  const btnSrSelect = document.getElementById("btn-sr-select");
  if (btnSrSelect) {
    btnSrSelect.addEventListener("click", () => {
      if (isRosterCarOwned(selectedRosterCarId)) {
        selectRosterCar(selectedRosterCarId);
        setMenuScreen("hub");
      }
    });
  }
  const btnSrBuyCr = document.getElementById("btn-sr-buy-credits");
  if (btnSrBuyCr) btnSrBuyCr.addEventListener("click", () => buyRosterCar(selectedRosterCarId, "credits"));
  const btnSrBuyTok = document.getElementById("btn-sr-buy-tokens");
  if (btnSrBuyTok) btnSrBuyTok.addEventListener("click", () => buyRosterCar(selectedRosterCarId, "tokens"));

  const btnSrTestDrive = document.getElementById("btn-sr-testdrive");
  if (btnSrTestDrive) {
    btnSrTestDrive.addEventListener("click", () => {
      const testCarId = selectedRosterCarId;
      setMenuScreen("hub");
      triggerRaceLaunchTransition("freeroam", { testDrive: true, testDriveCarId: testCarId });
    });
  }
  const btnSrRace = document.getElementById("btn-sr-race");
  if (btnSrRace) {
    btnSrRace.addEventListener("click", () => {
      if (!isRosterCarOwned(selectedRosterCarId)) selectRosterCar(equippedOwnedCarId);
      setMenuScreen("hub");
      triggerRaceLaunchTransition(selectedPlayMode === "freeroam" ? "circuit" : selectedPlayMode);
    });
  }

  // =========================================================================
  // SESSION 8: EXACT SETTINGS HUB (DODO–ULTRA, CONTROLS, AUDIO & IPAD ERGONOMICS)
  // =========================================================================
  let tiltSteerAxis = 0;
  let tiltSensorActive = false;
  let tiltListenerBound = false;
  let tiltStatusNote = "";

  function onDeviceOrientation(ev) {
    if (!ev || typeof ev.gamma !== "number" || typeof ev.beta !== "number") return;
    tiltSensorActive = true;
    const screenAngle = (window.screen && window.screen.orientation && typeof window.screen.orientation.angle === "number")
      ? window.screen.orientation.angle
      : (typeof window.orientation === "number" ? window.orientation : 0);
    // Landscape iPad uses beta for left/right tilt; portrait uses gamma
    let rawDeg = ev.gamma;
    if (screenAngle === 90) rawDeg = ev.beta;
    else if (screenAngle === -90 || screenAngle === 270) rawDeg = -ev.beta;
    else if (screenAngle === 180) rawDeg = -ev.gamma;

    const deadzone = 2.5;
    const maxTiltDeg = 24.0;
    const absDeg = Math.abs(rawDeg);
    let norm = 0;
    if (absDeg > deadzone) {
      norm = Math.sign(rawDeg) * Math.min(1, (absDeg - deadzone) / (maxTiltDeg - deadzone));
    }
    tiltSteerAxis += (norm - tiltSteerAxis) * 0.34;
    if (touchSteerNeedle && getUiSettings().controlScheme === "tilt") {
      touchSteerNeedle.style.left = `${(50 + tiltSteerAxis * 44).toFixed(1)}%`;
    }
  }

  function attachTiltListener() {
    if (tiltListenerBound || typeof window === "undefined") return;
    if (typeof window.DeviceOrientationEvent === "undefined") {
      tiltStatusNote = "TILT MODE · TAP PADDLES ACTIVE (NO GYRO DETECTED)";
      return;
    }
    window.addEventListener("deviceorientation", onDeviceOrientation, { passive: true });
    tiltListenerBound = true;
    tiltStatusNote = "TILT DEVICE TO STEER · TAP PADDLES READY AS FALLBACK";
  }

  function enableTiltSteeringFromGesture() {
    if (typeof window === "undefined" || typeof window.DeviceOrientationEvent === "undefined") {
      tiltStatusNote = "TILT MODE · TAP PADDLES ACTIVE (NO GYRO DETECTED)";
      syncSettingsScreenUi();
      return;
    }
    if (typeof window.DeviceOrientationEvent.requestPermission === "function") {
      window.DeviceOrientationEvent.requestPermission()
        .then((res) => {
          if (res === "granted") {
            attachTiltListener();
          } else {
            tiltStatusNote = "GYRO PERMISSION DECLINED · TAP PADDLES ACTIVE";
          }
          syncSettingsScreenUi();
        })
        .catch(() => {
          tiltStatusNote = "TILT MODE · TAP PADDLES READY AS FALLBACK";
          syncSettingsScreenUi();
        });
    } else {
      attachTiltListener();
      syncSettingsScreenUi();
    }
  }

  if (getUiSettings().controlScheme === "tilt") {
    attachTiltListener();
  }

  function applyUiSettings(patch = {}, { persist = true } = {}) {
    const cur = getUiSettings();
    const merged = sanitizeUiSettings({ ...cur, ...patch });
    profile.uiSettings = merged;
    profile.touchAutoGas = Boolean(merged.autoAccel);
    profile.touchSteerStyle = merged.controlScheme === "wheel" ? "wheel" : "arrows";
    camMode = merged.cameraView;
    if (btnCam && CAM_MODES[camMode]) btnCam.textContent = CAM_MODES[camMode].btn;
    if (audio && typeof audio.setMusicVolume === "function") audio.setMusicVolume(merged.musicVolume);
    if (audio && typeof audio.setSfxVolume === "function") audio.setSfxVolume(merged.sfxVolume);
    syncSpeedUnitHud();
    if (typeof syncTouchUi === "function") syncTouchUi();
    if (persist) saveProfile();
    syncSettingsScreenUi();
    return merged;
  }

  function setTogglePillState(btn, on) {
    if (!btn) return;
    btn.classList.toggle("is-on", Boolean(on));
    btn.setAttribute("aria-pressed", String(Boolean(on)));
    const sp = btn.querySelector("span");
    if (sp) sp.textContent = on ? "ON" : "OFF";
  }

  function setSettingsCategory(cat) {
    activeSettingsCat = cat || "all";
    document.querySelectorAll("#set-sidebar [data-set-tab]").forEach((btn) => {
      const on = btn.dataset.setTab === activeSettingsCat;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    document.querySelectorAll("#settings-screen [data-set-section]").forEach((sec) => {
      const secKey = sec.dataset.setSection;
      if (activeSettingsCat === "all") {
        // Default Controls view shows Controls + Graphics + Audio together for quick tuning
        sec.classList.toggle("hidden", !["controls", "graphics", "audio"].includes(secKey));
      } else {
        sec.classList.toggle("hidden", secKey !== activeSettingsCat);
      }
    });
  }

  function syncSettingsScreenUi() {
    const s = getUiSettings();
    document.querySelectorAll("#set-scheme-grid [data-scheme]").forEach((btn) => {
      const on = btn.dataset.scheme === s.controlScheme;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", String(on));
    });
    const schemeHint = document.getElementById("set-scheme-hint");
    if (schemeHint) {
      if (s.controlScheme === "tilt") {
        schemeHint.textContent = tiltStatusNote || "TILT DEVICE TO STEER · TAP PADDLES READY AS FALLBACK";
      } else if (s.controlScheme === "wheel") {
        schemeHint.textContent = "INTERACTIVE VIRTUAL STEERING WHEEL · ANALOG 125° LOCK";
      } else {
        schemeHint.textContent = "TAP LEFT / RIGHT PADDLES · ZERO-STICK POINTER CAPTURE";
      }
    }
    const slSteer = document.getElementById("set-steer-sens");
    const valSteer = document.getElementById("set-steer-sens-val");
    if (slSteer) slSteer.value = String(s.steerSensitivity);
    if (valSteer) valSteer.textContent = `${s.steerSensitivity}%`;

    setTogglePillState(document.getElementById("btn-set-autoaccel"), s.autoAccel);
    setTogglePillState(document.getElementById("btn-set-horizontilt"), s.horizonTilt);
    setTogglePillState(document.getElementById("btn-set-motionblur"), s.motionBlur);
    setTogglePillState(document.getElementById("btn-set-voice"), s.voiceChat);
    setTogglePillState(document.getElementById("btn-set-line"), showRacingLine);

    document.querySelectorAll("#set-units-seg [data-set-unit]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setUnit === s.units);
    });
    document.querySelectorAll("#set-cam-seg [data-set-cam]").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.setCam) === camMode);
    });
    const slMusic = document.getElementById("set-music-vol");
    const valMusic = document.getElementById("set-music-vol-val");
    if (slMusic) slMusic.value = String(s.musicVolume);
    if (valMusic) valMusic.textContent = `${s.musicVolume}%`;

    const slSfx = document.getElementById("set-sfx-vol");
    const valSfx = document.getElementById("set-sfx-vol-val");
    if (slSfx) slSfx.value = String(s.sfxVolume);
    if (valSfx) valSfx.textContent = `${s.sfxVolume}%`;

    document.querySelectorAll("#set-trans-seg [data-set-trans]").forEach((btn) => {
      const want = profile.manualTransmission ? "manual" : "auto";
      btn.classList.toggle("active", btn.dataset.setTrans === want);
    });
    document.querySelectorAll("#set-touch-seg [data-set-touch]").forEach((btn) => {
      const want = profile.touchMode === "on" || profile.touchMode === "off" ? profile.touchMode : "auto";
      btn.classList.toggle("active", btn.dataset.setTouch === want);
    });
    syncQualityUi();
  }

  const btnSetBack = document.getElementById("btn-set-back");
  if (btnSetBack) {
    btnSetBack.addEventListener("click", () => {
      setMenuScreen(previousMenuScreen && previousMenuScreen !== "settings" ? previousMenuScreen : "hub");
    });
  }
  const btnSetProfile = document.getElementById("btn-set-profile");
  if (btnSetProfile) btnSetProfile.addEventListener("click", () => toggleProfilePfpModal(true));
  const btnSetPickPfp = document.getElementById("btn-set-pick-pfp");
  if (btnSetPickPfp) btnSetPickPfp.addEventListener("click", () => toggleProfilePfpModal(true));

  document.querySelectorAll("#set-sidebar [data-set-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setSettingsCategory(btn.dataset.setTab));
  });
  document.querySelectorAll("#set-scheme-grid [data-scheme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextScheme = btn.dataset.scheme || "tap";
      applyUiSettings({ controlScheme: nextScheme }, { persist: true });
      if (nextScheme === "tilt") enableTiltSteeringFromGesture();
    });
  });
  const slSteerSens = document.getElementById("set-steer-sens");
  if (slSteerSens) {
    slSteerSens.addEventListener("input", () => {
      applyUiSettings({ steerSensitivity: Number(slSteerSens.value) }, { persist: false });
    });
    slSteerSens.addEventListener("change", () => {
      applyUiSettings({ steerSensitivity: Number(slSteerSens.value) }, { persist: true });
    });
  }
  const btnSetAutoAccel = document.getElementById("btn-set-autoaccel");
  if (btnSetAutoAccel) {
    btnSetAutoAccel.addEventListener("click", () => {
      const s = getUiSettings();
      applyUiSettings({ autoAccel: !s.autoAccel }, { persist: true });
    });
  }
  const btnSetHorizonTilt = document.getElementById("btn-set-horizontilt");
  if (btnSetHorizonTilt) {
    btnSetHorizonTilt.addEventListener("click", () => {
      const s = getUiSettings();
      applyUiSettings({ horizonTilt: !s.horizonTilt }, { persist: true });
    });
  }
  document.querySelectorAll("#set-gfx-seg [data-set-qual]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setGraphicsPreset(btn.dataset.setQual || "medium");
    });
  });
  document.querySelectorAll("#set-units-seg [data-set-unit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextUnit = btn.dataset.setUnit === "mph" ? "mph" : "kmh";
      applyUiSettings({ units: nextUnit }, { persist: true });
      syncHubGarageMetrics();
      renderGarageCollectionScreen();
      renderShowroomDetailScreen();
    });
  });
  const btnSetMotionBlur = document.getElementById("btn-set-motionblur");
  if (btnSetMotionBlur) {
    btnSetMotionBlur.addEventListener("click", () => {
      const s = getUiSettings();
      applyUiSettings({ motionBlur: !s.motionBlur }, { persist: true });
    });
  }
  document.querySelectorAll("#set-cam-seg [data-set-cam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyCameraView(Number(btn.dataset.setCam) || 0, { silent: true, persist: true });
    });
  });
  const slMusicVol = document.getElementById("set-music-vol");
  if (slMusicVol) {
    slMusicVol.addEventListener("input", () => {
      applyUiSettings({ musicVolume: Number(slMusicVol.value) }, { persist: false });
    });
    slMusicVol.addEventListener("change", () => {
      applyUiSettings({ musicVolume: Number(slMusicVol.value) }, { persist: true });
    });
  }
  const slSfxVol = document.getElementById("set-sfx-vol");
  if (slSfxVol) {
    slSfxVol.addEventListener("input", () => {
      applyUiSettings({ sfxVolume: Number(slSfxVol.value) }, { persist: false });
    });
    slSfxVol.addEventListener("change", () => {
      applyUiSettings({ sfxVolume: Number(slSfxVol.value) }, { persist: true });
    });
  }
  const btnSetVoice = document.getElementById("btn-set-voice");
  if (btnSetVoice) {
    btnSetVoice.addEventListener("click", () => {
      const s = getUiSettings();
      applyUiSettings({ voiceChat: !s.voiceChat }, { persist: true });
    });
  }
  document.querySelectorAll("#set-trans-seg [data-set-trans]").forEach((btn) => {
    btn.addEventListener("click", () => {
      profile.manualTransmission = btn.dataset.setTrans === "manual";
      saveProfile();
      refreshTransmissionUi();
      syncSettingsScreenUi();
    });
  });
  document.querySelectorAll("#set-touch-seg [data-set-touch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      profile.touchMode = btn.dataset.setTouch || "auto";
      saveProfile();
      syncTouchUi();
      syncSettingsScreenUi();
    });
  });
  const btnSetLine = document.getElementById("btn-set-line");
  if (btnSetLine) {
    btnSetLine.addEventListener("click", () => {
      showRacingLine = !showRacingLine;
      syncSettingsScreenUi();
    });
  }
  const btnSetDefaults = document.getElementById("btn-set-defaults");
  if (btnSetDefaults) {
    btnSetDefaults.addEventListener("click", () => {
      profile.manualTransmission = false;
      profile.touchMode = "auto";
      showRacingLine = false;
      tiltSteerAxis = 0;
      applyUiSettings({ ...DEFAULT_UI_SETTINGS }, { persist: true });
      setGraphicsPreset("medium");
      refreshTransmissionUi();
      syncHubGarageMetrics();
      renderGarageCollectionScreen();
      renderShowroomDetailScreen();
      showProfileToast("SETTINGS", "DEFAULTS RESTORED");
    });
  }
  const btnSetSave = document.getElementById("btn-set-save");
  if (btnSetSave) {
    btnSetSave.addEventListener("click", () => {
      applyUiSettings(getUiSettings(), { persist: true });
      showProfileToast("SETTINGS APPLIED", `${(engine.getQuality() || "medium").toUpperCase()} GRAPHICS · ${getSpeedUnitLabel(false)} · SAVED`);
      setMenuScreen(previousMenuScreen && previousMenuScreen !== "settings" ? previousMenuScreen : "hub");
    });
  }

  // Session 20 — Safe Two-Step Save Data Reset (Zero window.confirm)
  const btnSetResetSave = document.getElementById("btn-set-reset-save");
  const setResetConfirmGroup = document.getElementById("set-reset-confirm-group");
  const btnSetResetConfirm = document.getElementById("btn-set-reset-confirm");
  const btnSetResetCancel = document.getElementById("btn-set-reset-cancel");
  const setSaveStorageVal = document.getElementById("set-save-storage-val");
  if (setSaveStorageVal) {
    setSaveStorageVal.textContent = `SCHEMA v${PROFILE_SCHEMA_VERSION} · ${profileRecoveredFromCorruption ? "RECOVERED" : "LOCAL READY"}`;
  }

  function disarmResetSaveUi() {
    if (btnSetResetSave) btnSetResetSave.classList.remove("hidden");
    if (setResetConfirmGroup) setResetConfirmGroup.classList.add("hidden");
  }

  function performFullSaveDataReset() {
    const fresh = resetProfileInStorage(localStorage, PROFILE_KEY, engine.isSoftwareGl);
    for (const k of Object.keys(profile)) {
      delete profile[k];
    }
    Object.assign(profile, fresh);
    selectedCareerSeasonNum = 1;
    selectedCareerEventId = "";
    activeCareerRun = null;
    pendingCareerEvent = null;
    showRacingLine = false;
    tiltSteerAxis = 0;
    selectedRosterCarId = DEFAULT_STARTER_CAR_ID;
    equippedOwnedCarId = DEFAULT_STARTER_CAR_ID;
    applyUiSettings({ ...DEFAULT_UI_SETTINGS }, { persist: false });
    setGraphicsPreset(fresh.graphicsQuality);
    selectRosterCar(DEFAULT_STARTER_CAR_ID);
    window.ApexPhysics.setProTune(player, profile.proTune);
    window.ApexPhysics.setMasteryPerks(player, profile.masteryPerks);
    window.ApexPhysics.setTransmissionMode(player, profile.transmission);
    saveProfile();
    refreshProfileBadges();
    refreshTransmissionUi();
    syncSettingsScreenUi();
    syncHubGarageMetrics();
    renderGarageCollectionScreen();
    renderShowroomDetailScreen();
    renderCareerScreen();
    disarmResetSaveUi();
    if (setSaveStorageVal) {
      setSaveStorageVal.textContent = `SCHEMA v${PROFILE_SCHEMA_VERSION} · RESET COMPLETE`;
    }
    showProfileToast("SAVE DATA RESET", "FRESH LEVEL 0 PROFILE · 15,000 C · DODGE DART GT");
    return profile;
  }

  if (btnSetResetSave && setResetConfirmGroup) {
    btnSetResetSave.addEventListener("click", () => {
      btnSetResetSave.classList.add("hidden");
      setResetConfirmGroup.classList.remove("hidden");
    });
  }
  if (btnSetResetCancel) {
    btnSetResetCancel.addEventListener("click", () => {
      disarmResetSaveUi();
    });
  }
  if (btnSetResetConfirm) {
    btnSetResetConfirm.addEventListener("click", () => {
      performFullSaveDataReset();
    });
  }

  // =========================================================================
  // SESSION 9: EXACT CAREER MODE (SEASONS 1–6 · 180 STARS · 6 EVENT MODES)
  // =========================================================================
  function getCareerProgress() {
    if (!profile.careerProgress || typeof profile.careerProgress !== "object") {
      profile.careerProgress = { eventStars: {}, claimedSweeps: {}, claimedSeasonRewards: {} };
    }
    if (!profile.careerProgress.eventStars || typeof profile.careerProgress.eventStars !== "object") {
      profile.careerProgress.eventStars = {};
    }
    if (!profile.careerProgress.claimedSweeps || typeof profile.careerProgress.claimedSweeps !== "object") {
      profile.careerProgress.claimedSweeps = {};
    }
    if (!profile.careerProgress.claimedSeasonRewards || typeof profile.careerProgress.claimedSeasonRewards !== "object") {
      profile.careerProgress.claimedSeasonRewards = {};
    }
    return profile.careerProgress;
  }

  function getClaimedChallenges() {
    if (!profile.claimedChallenges || typeof profile.claimedChallenges !== "object") {
      profile.claimedChallenges = {};
    }
    return profile.claimedChallenges;
  }

  function getSelectedSeasonObj() {
    return CAREER_SEASONS.find((s) => s.seasonNum === selectedCareerSeasonNum) || CAREER_SEASONS[0];
  }

  function getSelectedCareerEventObj() {
    const season = getSelectedSeasonObj();
    return season.events.find((e) => e.id === selectedCareerEventId) || season.events[0];
  }

  function completeCareerEvent(eventObj, metrics = {}) {
    const ev = typeof eventObj === "string" ? getCareerEventById(eventObj) : (eventObj || getSelectedCareerEventObj());
    const cp = getCareerProgress();
    const evalRes = evaluateCareerEventStars(ev, metrics);
    const earnedStars = evalRes.stars;
    const prevStars = Math.max(0, Math.min(5, Math.floor(Number(cp.eventStars[ev.id]) || 0)));
    if (earnedStars > prevStars) {
      cp.eventStars[ev.id] = earnedStars;
    }
    const totalStars = getCareerTotalStars(cp);
    profile.careerStars = totalStars;

    // Steady Credits per race; rare Tokens strictly for first-time 5-star event sweeps
    const creditsAwarded = Math.round((ev.rewardCredits * (0.45 + earnedStars * 0.15)) / 50) * 50;
    const xpAwarded = 320 + earnedStars * 180;
    let tokensAwarded = 0;
    let isNewSweep = false;
    if (earnedStars >= 5 && !cp.claimedSweeps[ev.id]) {
      cp.claimedSweeps[ev.id] = true;
      tokensAwarded = ev.sweepTokens;
      isNewSweep = true;
    }

    const toastSubtitle = tokensAwarded > 0
      ? `★★★★★ 5-STAR SWEEP! +${creditsAwarded.toLocaleString()} C · +${tokensAwarded} RARE T`
      : `${"★".repeat(earnedStars)}${"☆".repeat(5 - earnedStars)} · +${creditsAwarded.toLocaleString()} C`;
    awardProgress(xpAwarded, creditsAwarded, [ev.title, toastSubtitle], tokensAwarded);
    saveProfile();
    renderCareerScreen();
    return {
      eventId: ev.id,
      stars: earnedStars,
      prevStars,
      creditsAwarded,
      xpAwarded,
      tokensAwarded,
      isNewSweep,
      totalStars,
      objectivesPassed: evalRes.objectivesPassed,
    };
  }

  function claimSeasonMilestone(seasonNum) {
    const season = CAREER_SEASONS.find((s) => s.seasonNum === Number(seasonNum)) || getSelectedSeasonObj();
    const cp = getCareerProgress();
    const seasonStars = getCareerSeasonStars(season, cp);
    if (cp.claimedSeasonRewards[season.id]) {
      return { ok: false, reason: "already_claimed" };
    }
    if (seasonStars < season.milestoneStarsRequired) {
      return { ok: false, reason: "not_enough_stars" };
    }
    cp.claimedSeasonRewards[season.id] = true;
    awardProgress(
      1200,
      season.milestoneCredits,
      [`SEASON ${season.seasonNum} MILESTONE!`, `+${season.milestoneCredits.toLocaleString()} C · +${season.milestoneTokens} RARE T`],
      season.milestoneTokens
    );
    saveProfile();
    renderCareerScreen();
    return { ok: true, credits: season.milestoneCredits, tokens: season.milestoneTokens };
  }

  function selectCareerSeason(seasonNum) {
    const target = CAREER_SEASONS.find((s) => s.seasonNum === Number(seasonNum)) || CAREER_SEASONS[0];
    selectedCareerSeasonNum = target.seasonNum;
    selectedCareerEventId = target.events[0].id;
    renderCareerScreen();
  }

  function selectCareerEvent(eventId) {
    const ev = getCareerEventById(eventId);
    if (!ev) return;
    selectedCareerSeasonNum = ev.seasonNum;
    selectedCareerEventId = ev.id;
    renderCareerScreen();
  }

  function setCareerTab(tab) {
    activeCareerTab = tab === "events" ? "events" : "series";
    document.querySelectorAll("#career-tabs [data-career-tab]").forEach((btn) => {
      const on = btn.dataset.careerTab === activeCareerTab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    const seasonBar = document.getElementById("career-season-bar");
    const seriesGrid = document.getElementById("career-series-grid");
    const eventsGrid = document.getElementById("career-events-grid");
    const careerFooter = document.querySelector("#career-screen .ah-career-footer");
    if (seasonBar) seasonBar.classList.toggle("hidden", activeCareerTab !== "series");
    if (seriesGrid) seriesGrid.classList.toggle("hidden", activeCareerTab !== "series");
    if (eventsGrid) eventsGrid.classList.toggle("hidden", activeCareerTab !== "events");
    if (careerFooter) careerFooter.classList.toggle("hidden", activeCareerTab !== "series");
  }

  function syncCareerFooterUi() {
    const cp = getCareerProgress();
    const season = getSelectedSeasonObj();
    const ev = getSelectedCareerEventObj();
    const unlocked = isCareerEventUnlocked(season, ev.index, cp);
    const earned = Math.max(0, Math.min(5, Math.floor(Number(cp.eventStars[ev.id]) || 0)));

    const elKicker = document.getElementById("career-sel-kicker");
    const elTitle = document.getElementById("career-sel-title");
    const elObjs = document.getElementById("career-sel-objectives");
    const elLaunch = document.getElementById("btn-career-launch");

    if (elKicker) {
      elKicker.textContent = `${ev.eventCode} · ${ev.modeLabel} · ${ev.location} · CLASS ${ev.recommendedClass}+`;
    }
    if (elTitle) {
      elTitle.textContent = ev.title;
    }
    if (elObjs) {
      elObjs.innerHTML = ev.objectives.map((txt, idx) => {
        const done = idx < earned;
        return `<span class="ah-career-obj-chip ${done ? "is-done" : ""}">${done ? "★" : "☆"} ${txt}</span>`;
      }).join("");
    }
    if (elLaunch) {
      elLaunch.disabled = !unlocked;
      const span = elLaunch.querySelector("span");
      if (span) {
        span.textContent = unlocked ? "START EVENT ›" : "LOCKED";
      }
    }
  }

  function renderCareerScreen() {
    const cp = getCareerProgress();
    const totalStars = getCareerTotalStars(cp);
    profile.careerStars = totalStars;

    const starsTotalEl = document.getElementById("career-stars-total");
    if (starsTotalEl) starsTotalEl.textContent = `STARS: ${totalStars} / ${CAREER_TOTAL_STARS}`;

    const season = getSelectedSeasonObj();
    const seasonUnlocked = isCareerSeasonUnlocked(season, cp);
    const seasonStars = getCareerSeasonStars(season, cp);
    const seasonClaimed = Boolean(cp.claimedSeasonRewards[season.id]);
    const milestoneReady = seasonUnlocked && !seasonClaimed && seasonStars >= season.milestoneStarsRequired;

    const seasonTabsEl = document.getElementById("career-season-tabs");
    if (seasonTabsEl) {
      seasonTabsEl.innerHTML = CAREER_SEASONS.map((s) => {
        const sUnlocked = isCareerSeasonUnlocked(s, cp);
        const sStars = getCareerSeasonStars(s, cp);
        const sComplete = sStars >= s.milestoneStarsRequired;
        const active = s.seasonNum === season.seasonNum;
        const statusGlyph = !sUnlocked ? "🔒" : sComplete ? "✓" : `★ ${sStars}/30`;
        return `<button class="ah-season-tab ${active ? "active" : ""} ${sComplete ? "is-completed" : ""} ${!sUnlocked ? "is-locked" : ""}" type="button" role="tab" aria-selected="${active}" data-season-num="${s.seasonNum}" title="${sUnlocked ? s.subtitle : s.unlockHint}">
          <span class="ah-season-tab-top">
            <span>SEASON ${s.seasonNum}</span>
            <span>${statusGlyph}</span>
          </span>
          <span class="ah-season-tab-name">${s.name}</span>
        </button>`;
      }).join("");
      seasonTabsEl.querySelectorAll("[data-season-num]").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectCareerSeason(Number(btn.dataset.seasonNum) || 1);
        });
      });
    }

    const sTitleEl = document.getElementById("career-season-title");
    const sSubEl = document.getElementById("career-season-sub");
    const sFillEl = document.getElementById("career-season-fill");
    const sClaimBtn = document.getElementById("btn-claim-season-milestone");
    if (sTitleEl) sTitleEl.textContent = `SEASON ${season.seasonNum} · ${season.name}`;
    if (sSubEl) {
      sSubEl.textContent = seasonUnlocked
        ? `${season.subtitle} · ${seasonStars} / 30 ★`
        : `${season.unlockHint} (YOU HAVE ${totalStars} ★)`;
    }
    if (sFillEl) {
      const ratio = Math.max(0, Math.min(1, seasonStars / 30));
      sFillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    if (sClaimBtn) {
      sClaimBtn.classList.toggle("is-ready", milestoneReady);
      sClaimBtn.disabled = !milestoneReady;
      sClaimBtn.textContent = seasonClaimed
        ? `SEASON ${season.seasonNum} CLAIMED ✓`
        : milestoneReady
          ? `CLAIM +${season.milestoneTokens} T & +${(season.milestoneCredits / 1000).toFixed(0)}K C`
          : `MILESTONE ${season.milestoneStarsRequired}★ · +${season.milestoneTokens} T`;
    }

    const seriesGrid = document.getElementById("career-series-grid");
    if (seriesGrid) {
      seriesGrid.innerHTML = season.events.map((ev) => {
        const active = ev.id === selectedCareerEventId;
        const unlocked = isCareerEventUnlocked(season, ev.index, cp);
        const earned = Math.max(0, Math.min(5, Math.floor(Number(cp.eventStars[ev.id]) || 0)));
        const swept = Boolean(cp.claimedSweeps[ev.id]);
        const stars = "★".repeat(earned) + "☆".repeat(Math.max(0, 5 - earned));
        const statusClass = !unlocked ? "is-locked" : earned > 0 ? "is-done" : "is-new";
        const statusText = !unlocked ? "LOCKED" : earned >= 5 ? "5★ SWEPT" : earned > 0 ? "COMPLETED" : "NEW EVENT!";
        return `<button class="ah-career-card ${active ? "active" : ""} ${!unlocked ? "is-locked" : ""}" type="button" role="option" aria-selected="${active}" data-career-event-id="${ev.id}">
          <div class="ah-career-card-banner">
            ${renderCareerEventArtSvg(ev)}
            <span class="ah-career-chapter-pill" style="border-color:${ev.modeColor};color:${ev.modeColor}">${ev.modeLabel}</span>
            <span class="ah-career-class-pill">CLASS ${ev.recommendedClass}</span>
            <span class="ah-career-status-pill ${statusClass}">${statusText}</span>
          </div>
          <div class="ah-career-card-body">
            <strong class="ah-career-map-name">${ev.title}</strong>
            <span class="ah-career-map-sub">${ev.eventCode} · ${ev.location} · REC ${ev.recommendedRank}</span>
            <span class="ah-career-map-dist">${CAREER_MODES[ev.mode]?.summary || ""}</span>
            <div class="ah-career-card-foot">
              <span class="ah-career-stars" aria-label="${earned} of 5 stars">${stars}</span>
              <span class="ah-career-payout">
                <span class="is-cr">+${ev.rewardCredits.toLocaleString()} C</span>
                <span class="is-tok">${swept ? "5★ ✓" : `5★ +${ev.sweepTokens} T`}</span>
              </span>
            </div>
          </div>
        </button>`;
      }).join("");
      seriesGrid.querySelectorAll("[data-career-event-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          selectCareerEvent(btn.dataset.careerEventId);
        });
      });
    }

    const eventsGrid = document.getElementById("career-events-grid");
    if (eventsGrid) {
      const claimedMap = getClaimedChallenges();
      eventsGrid.innerHTML = DAILY_CHALLENGES.map((ev) => {
        const claimed = Boolean(claimedMap[ev.id]);
        return `<article class="ah-event-card">
          <div class="ah-event-head">
            <span class="ah-event-tag">${ev.tag}</span>
            <span class="ah-event-target">${ev.targetLabel}</span>
          </div>
          <h3 class="ah-event-title">${ev.title}</h3>
          <p class="ah-event-desc">${ev.desc}</p>
          <div class="ah-event-actions">
            <span class="ah-career-payout">
              <span class="is-cr">+${ev.rewardCredits.toLocaleString()} C</span>
              <span class="is-tok">+${ev.rewardTokens} T</span>
            </span>
            <div class="ah-event-btn-row">
              <button class="ah-event-claim-btn" type="button" data-claim-ev="${ev.id}" ${claimed ? "disabled" : ""}>${claimed ? "CLAIMED" : "CLAIM BONUS"}</button>
              <button class="ah-event-play-btn" type="button" data-play-ev="${ev.id}">RACE NOW ›</button>
            </div>
          </div>
        </article>`;
      }).join("");

      eventsGrid.querySelectorAll("[data-claim-ev]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ev = DAILY_CHALLENGES.find((d) => d.id === btn.dataset.claimEv);
          if (!ev) return;
          const map = getClaimedChallenges();
          if (map[ev.id]) return;
          map[ev.id] = true;
          awardProgress(
            180,
            ev.rewardCredits,
            ["REWARD CLAIMED", `+${ev.rewardCredits.toLocaleString()} C · +${ev.rewardTokens} T`],
            ev.rewardTokens
          );
          renderCareerScreen();
        });
      });

      eventsGrid.querySelectorAll("[data-play-ev]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ev = DAILY_CHALLENGES.find((d) => d.id === btn.dataset.playEv);
          if (!ev) return;
          pendingCareerEvent = null;
          if (worldModel.timePresets && worldModel.timePresets[ev.tod]) {
            todPreset = ev.tod;
          }
          selectedPlayMode = ev.playMode || "circuit";
          if (!isRosterCarOwned(selectedRosterCarId)) selectRosterCar(equippedOwnedCarId);
          setMenuScreen("hub");
          triggerRaceLaunchTransition(selectedPlayMode, { circuitKey: ev.circuitKey || ev.circuit });
        });
      });
    }

    syncCareerFooterUi();
  }

  const btnCareerBack = document.getElementById("btn-career-back");
  if (btnCareerBack) btnCareerBack.addEventListener("click", () => setMenuScreen("hub"));
  const btnCareerSettings = document.getElementById("btn-career-settings");
  if (btnCareerSettings) btnCareerSettings.addEventListener("click", () => setMenuScreen("settings"));
  document.querySelectorAll("#career-tabs [data-career-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setCareerTab(btn.dataset.careerTab));
  });
  const btnClaimSeasonMilestone = document.getElementById("btn-claim-season-milestone");
  if (btnClaimSeasonMilestone) {
    btnClaimSeasonMilestone.addEventListener("click", () => {
      claimSeasonMilestone(selectedCareerSeasonNum);
    });
  }
  const btnCareerPrev = document.getElementById("btn-career-prev");
  if (btnCareerPrev) {
    btnCareerPrev.addEventListener("click", () => {
      const season = getSelectedSeasonObj();
      const idx = Math.max(0, season.events.findIndex((e) => e.id === selectedCareerEventId));
      const prevIdx = (idx - 1 + season.events.length) % season.events.length;
      selectCareerEvent(season.events[prevIdx].id);
    });
  }
  const btnCareerNext = document.getElementById("btn-career-next");
  if (btnCareerNext) {
    btnCareerNext.addEventListener("click", () => {
      const season = getSelectedSeasonObj();
      const idx = Math.max(0, season.events.findIndex((e) => e.id === selectedCareerEventId));
      const nextIdx = (idx + 1) % season.events.length;
      selectCareerEvent(season.events[nextIdx].id);
    });
  }
  const btnCareerSelectVehicle = document.getElementById("btn-career-select-vehicle");
  if (btnCareerSelectVehicle) {
    btnCareerSelectVehicle.addEventListener("click", () => {
      setMenuScreen("garage");
    });
  }
  const btnCareerLaunch = document.getElementById("btn-career-launch");
  if (btnCareerLaunch) {
    btnCareerLaunch.addEventListener("click", () => {
      const cp = getCareerProgress();
      const season = getSelectedSeasonObj();
      const ev = getSelectedCareerEventObj();
      if (!isCareerEventUnlocked(season, ev.index, cp)) {
        showProfileToast("EVENT LOCKED", season.unlockHint || "EARN STARS IN PREVIOUS EVENTS");
        return;
      }
      if (worldModel.timePresets && worldModel.timePresets[ev.tod]) {
        todPreset = ev.tod;
      }
      pendingCareerEvent = ev;
      selectedPlayMode = ev.playMode || "circuit";
      if (!isRosterCarOwned(selectedRosterCarId)) selectRosterCar(equippedOwnedCarId);
      setMenuScreen("hub");
      triggerRaceLaunchTransition(selectedPlayMode, { circuitKey: ev.circuitKey || ev.circuit });
    });
  }

  const btnHubNeonSeason = document.getElementById("btn-hub-neon-season");
  if (btnHubNeonSeason) {
    btnHubNeonSeason.addEventListener("click", () => setMenuScreen("career", { tab: "series" }));
  }
  const btnHubChallenges = document.getElementById("btn-hub-challenges");
  if (btnHubChallenges) {
    btnHubChallenges.addEventListener("click", () => setMenuScreen("career", { tab: "events" }));
  }
  const btnTopbarEvents = document.getElementById("btn-topbar-events");
  if (btnTopbarEvents) {
    btnTopbarEvents.addEventListener("click", () => setMenuScreen("career", { tab: "events" }));
  }
  window.__APEX_HUB__ = {
    getState: () => ({
      selectedCarId: selectedRosterCarId,
      equippedCarId: equippedOwnedCarId,
      ownedCount: CAR_ROSTER.filter((c) => isRosterCarOwned(c.id)).length,
      rosterLength: CAR_ROSTER.length,
    }),
    selectCar: (id) => selectRosterCar(id, { scrollIntoView: true }),
    buyCar: (id, currency) => buyRosterCar(id, currency),
  };
  window.__APEX_SCREENS__ = {
    getScreen: () => activeMenuScreen,
    setScreen: (name, opts) => setMenuScreen(name, opts),
    setGcFilter: (cls) => setGcFilter(cls),
    setShowroomTab: (tab) => setShowroomTab(tab),
    setSettingsCategory: (cat) => setSettingsCategory(cat),
    getUiSettings: () => ({ ...getUiSettings() }),
    applyUiSettings: (patch) => applyUiSettings(patch, { persist: true }),
    setCameraView: (idx) => applyCameraView(idx, { silent: true, persist: true }),
    formatSpeedText: (kmh, lower) => formatSpeedText(kmh, lower),
    setCareerTab: (tab) => setCareerTab(tab),
    selectCareerSeason: (num) => selectCareerSeason(num),
    selectCareerEvent: (id) => selectCareerEvent(id),
    claimSeasonMilestone: (num) => claimSeasonMilestone(num),
    completeCareerEventForTest: (id, metrics) => completeCareerEvent(id, metrics),
    getCareerState: () => ({
      selectedSeasonNum: selectedCareerSeasonNum,
      selectedEventId: selectedCareerEventId,
      totalStars: getCareerTotalStars(getCareerProgress()),
      maxStars: CAREER_TOTAL_STARS,
      seasonsCount: CAREER_SEASONS.length,
      eventsCount: getAllCareerEvents().length,
      progress: getCareerProgress(),
    }),
    upgradeCar: (id, key, cur) => purchaseRosterCarUpgrade(id, key, cur),
    getCarCustomization: (id) => getCarCustomization(id || selectedRosterCarId),
    customizeCar: (id, patch) => {
      const res = applyCarCustomization(id || selectedRosterCarId, patch);
      syncA9PaintAndUnderglowUi();
      syncHubGarageMetrics();
      return res;
    },
  };
  const btnOpenAccHub = document.getElementById("btn-open-accolades-hub");
  if (btnOpenAccHub) {
    btnOpenAccHub.addEventListener("click", () => toggleProfilePfpModal(true));
  }
  const btnGarageDrive = document.getElementById("btn-garage-drive");
  if (btnGarageDrive) {
    btnGarageDrive.addEventListener("click", () => {
      const testCarId = selectedRosterCarId;
      triggerRaceLaunchTransition("freeroam", { testDrive: true, testDriveCarId: testCarId });
    });
  }
  document.querySelectorAll("#garage-finish-row [data-gfinish]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyCarCustomization(selectedRosterCarId, { finish: btn.dataset.gfinish || "metallic" });
      syncHubGarageMetrics();
    });
  });
  const hubSlFd = document.getElementById("hub-sl-fd");
  if (hubSlFd) {
    hubSlFd.addEventListener("input", () => {
      profile.proTune.finalDrive = Number(hubSlFd.value);
      applyProTuneFromProfile();
      syncHubGarageMetrics();
    });
  }
  const hubSlGrip = document.getElementById("hub-sl-grip");
  if (hubSlGrip) {
    hubSlGrip.addEventListener("input", () => {
      profile.proTune.tireGripBias = Number(hubSlGrip.value) / 100;
      applyProTuneFromProfile();
      syncHubGarageMetrics();
    });
  }
  const btnCopyLanUrl = document.getElementById("btn-copy-lan-url");
  if (btnCopyLanUrl) {
    btnCopyLanUrl.addEventListener("click", async () => {
      const lanUrlEl = document.getElementById("mp-lan-url");
      const urlText = (lanUrlEl && lanUrlEl.textContent ? lanUrlEl.textContent : location.origin).trim();
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(urlText);
        } else {
          const tmp = document.createElement("input");
          tmp.value = urlText;
          document.body.appendChild(tmp);
          tmp.select();
          document.execCommand("copy");
          document.body.removeChild(tmp);
        }
        btnCopyLanUrl.textContent = "COPIED";
        setTimeout(() => { btnCopyLanUrl.textContent = "COPY"; }, 1400);
      } catch {
        btnCopyLanUrl.textContent = "COPIED";
        setTimeout(() => { btnCopyLanUrl.textContent = "COPY"; }, 1400);
      }
    });
  }
  const btnHubAudio = document.getElementById("btn-hub-audio");
  if (btnHubAudio) {
    btnHubAudio.addEventListener("click", () => {
      const on = audio.toggle();
      btnHubAudio.classList.toggle("active", on);
      const hudAud = document.getElementById("btn-audio");
      if (hudAud) hudAud.textContent = on ? "Mute" : "Audio";
    });
  }
  const btnHubRadio = document.getElementById("btn-hub-radio");
  if (btnHubRadio) {
    btnHubRadio.addEventListener("click", () => cycleHorizonRadio());
  }

  syncPlayModeUi();
  syncA9PaintAndUnderglowUi();
  syncHubGarageMetrics();
  refreshProfileBadges();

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
      if (singleplayerModal) singleplayerModal.classList.add("hidden");
      triggerRaceLaunchTransition(btn.dataset.spMode || "freeroam");
    });
  });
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
  const btnHudRace = document.getElementById("btn-race");
  if (btnHudRace) {
    btnHudRace.addEventListener("click", (e) => {
      e.currentTarget.blur();
      if (net.isConnected() && typeof net.isInRoom === "function" && net.isInRoom()) {
        net.startRace({ mpMode: "custom_race", customLaps: selectedCustomLaps, elimIntervalSec: selectedElimIntervalSec });
        return;
      }
      launchMpModeLocally("custom_race", { localStartTs: Date.now() + 3100, laps: selectedCustomLaps });
    });
  }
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
  const btnHudAccolades = document.getElementById("btn-accolades");
  if (btnHudAccolades) {
    btnHudAccolades.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleAccoladesModal();
    });
  }
  const btnCloseAccolades = document.getElementById("btn-close-accolades");
  if (btnCloseAccolades) btnCloseAccolades.addEventListener("click", () => toggleAccoladesModal(false));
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
  const btnRewind = document.getElementById("btn-rewind");
  if (btnRewind) {
    btnRewind.addEventListener("click", (e) => {
      e.currentTarget.blur();
      doRewind();
    });
  }
  const btnPhoto = document.getElementById("btn-photo");
  if (btnPhoto) {
    btnPhoto.addEventListener("click", (e) => {
      e.currentTarget.blur();
      if (mode === "playing") setMode("photo");
    });
  }
  const btnTel = document.getElementById("btn-tel");
  if (btnTel) {
    btnTel.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleTelemetry();
    });
  }
  if (btnTelQuick) {
    btnTelQuick.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleTelemetry();
    });
  }
  const btnBoard = document.getElementById("btn-board");
  if (btnBoard) {
    btnBoard.addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleBoardModal();
    });
  }
  const btnCloseBoard = document.getElementById("btn-close-board");
  if (btnCloseBoard) btnCloseBoard.addEventListener("click", () => toggleBoardModal(false));
  const btnPhotoSnap = document.getElementById("btn-photo-snap");
  if (btnPhotoSnap) btnPhotoSnap.addEventListener("click", snapPhoto);
  const btnPhotoExit = document.getElementById("btn-photo-exit");
  if (btnPhotoExit) btnPhotoExit.addEventListener("click", () => setMode("playing"));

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

  const btnEnv = document.getElementById("btn-env");
  if (btnEnv) {
    btnEnv.addEventListener("click", (e) => {
      cycleEnvironment();
      e.currentTarget.blur();
    });
  }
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
  if (btnCam) {
    btnCam.addEventListener("click", (e) => {
      cycleCamera();
      e.currentTarget.blur();
    });
  }
  const btnCamQuick = document.getElementById("btn-cam-quick");
  if (btnCamQuick) {
    btnCamQuick.addEventListener("click", (e) => {
      cycleCamera();
      e.currentTarget.blur();
    });
  }
  const btnResetCar = document.getElementById("btn-reset-car");
  if (btnResetCar) {
    btnResetCar.addEventListener("click", (e) => {
      resetPlayerCarUpright();
      e.currentTarget.blur();
    });
  }
  const btnPauseQuick = document.getElementById("btn-pause-quick");
  if (btnPauseQuick) {
    btnPauseQuick.addEventListener("click", (e) => {
      setMode(mode === "paused" ? "playing" : "paused");
      e.currentTarget.blur();
    });
  }
  const btnAudio = document.getElementById("btn-audio");
  if (btnAudio) {
    btnAudio.addEventListener("click", (e) => {
      const active = audio.toggle();
      e.currentTarget.textContent = active ? "Mute" : "Audio";
      e.currentTarget.blur();
    });
  }
  const btnPause = document.getElementById("btn-pause");
  if (btnPause) {
    btnPause.addEventListener("click", (e) => {
      setMode(mode === "paused" ? "playing" : "paused");
      e.currentTarget.blur();
    });
  }

  const btnResume = document.getElementById("btn-resume");
  if (btnResume) btnResume.addEventListener("click", () => setMode("playing"));
  const btnPauseCloseX = document.getElementById("btn-pause-close-x");
  if (btnPauseCloseX) btnPauseCloseX.addEventListener("click", () => setMode("playing"));
  const btnPauseReset = document.getElementById("btn-pause-reset");
  if (btnPauseReset) btnPauseReset.addEventListener("click", () => resetPlayerCarUpright());
  const btnPauseCam = document.getElementById("btn-pause-cam");
  if (btnPauseCam) btnPauseCam.addEventListener("click", () => cycleCamera());
  const btnRestart = document.getElementById("btn-restart");
  if (btnRestart) {
    btnRestart.addEventListener("click", () => {
      if (activeSessionKind === "sp") launchSinglePlayerMode(activeSingleMode);
      else launchMpModeLocally(activeMpMode, { laps: selectedCustomLaps });
    });
  }
  const btnToTitle = document.getElementById("btn-to-title");
  if (btnToTitle) btnToTitle.addEventListener("click", () => setMode("title"));
  const btnRaceAgain = document.getElementById("btn-race-again");
  if (btnRaceAgain) {
    btnRaceAgain.addEventListener("click", () => {
      if (activeSessionKind === "sp") launchSinglePlayerMode(activeSingleMode);
      else startSession(true, activeMpMode !== "free_roam", activeMpMode);
    });
  }
  const btnFinTitle = document.getElementById("btn-fin-title");
  if (btnFinTitle) {
    btnFinTitle.addEventListener("click", () => {
      setMode("title");
      setA9Drawer(null);
    });
  }
  const btnFinLobby = document.getElementById("btn-fin-lobby");
  if (btnFinLobby) {
    btnFinLobby.addEventListener("click", () => {
      setMode("title");
      if (typeof openMultiplayerModal === "function") {
        openMultiplayerModal();
      } else if (multiplayerModal) {
        multiplayerModal.classList.remove("hidden");
      }
    });
  }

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
    "btn-pause",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("click", () => setHorizonMenuOpen(false));
    }
  });

  window.addEventListener("keydown", (e) => {
    if (document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT")) return;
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
    if (profilePfpModal && !profilePfpModal.classList.contains("hidden")) {
      if (e.code === "Escape") {
        e.preventDefault();
        toggleProfilePfpModal(false);
      }
      return;
    }
    if (exitModal && !exitModal.classList.contains("hidden")) {
      if (e.code === "Escape") exitModal.classList.add("hidden");
      return;
    }
    if (e.code === "Escape") {
      if (mode === "title" && openA9Drawer) { setA9Drawer(null); return; }
      if (mode === "title" && activeMenuScreen && activeMenuScreen !== "hub") {
        setMenuScreen("hub");
        return;
      }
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
      if (document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA")) {
        return;
      }
      e.preventDefault();
      triggerRaceLaunchTransition(selectedPlayMode);
      return;
    }
    if (mode === "playing" && e.code === "Tab") {
      e.preventDefault();
      toggleBoardModal(true);
      return;
    }
    keys.add(e.code);
    if (inputCtrl) inputCtrl.setKeyState(e.code, true);
    if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
      if (!e.repeat) {
        const nowMs = performance.now();
        if (nowMs - lastNitroTapMs < 420) nitroDoubleTapShockwave = true;
        lastNitroTapMs = nowMs;
      }
    }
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
        resetPlayerCarUpright();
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
  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
    if (inputCtrl) inputCtrl.setKeyState(e.code, false);
    if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
      nitroDoubleTapShockwave = false;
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
  const touchDriftPad = document.getElementById("t-drift-pad");
  const touchNitroBtn = document.getElementById("t-nitro");
  const touchSteerStyleBtn = document.getElementById("t-steer-style");
  const touchCamBtn = document.getElementById("t-cam");
  const touchAutoGasBtn = document.getElementById("t-autogas");

  let touchAutoDetected = Boolean(
    (typeof window !== "undefined" && window.matchMedia && (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches)) ||
    new URLSearchParams(location.search).get("touch") === "1"
  );

  function isTouchHudActive() {
    if (profile.touchMode === "off") return false;
    return true;
  }

  function syncTouchUi() {
    const active = isTouchHudActive();
    const uiSet = getUiSettings();
    document.body.classList.toggle("touch-hud-active", active);
    if (touchPadEl) {
      touchPadEl.dataset.controlScheme = uiSet.controlScheme || "tap";
      touchPadEl.dataset.autoAccel = String(Boolean(uiSet.autoAccel));
    }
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
    if (touchAutoGasBtn) {
      touchAutoGasBtn.textContent = "AUTO-GAS";
      touchAutoGasBtn.classList.toggle("active", Boolean(uiSet.autoAccel));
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
    if (touchDriftPad) touchDriftPad.classList.toggle("active", touch.drift || touch.brake > 0.05);
    if (touchNitroBtn) touchNitroBtn.classList.toggle("active", touch.nitro);
  }

  let lastNitroTapMs = 0;
  let nitroDoubleTapShockwave = false;

  const inputCtrl = window.ApexInput.createInputController({
    onChange: (snap) => {
      touch.steerAxis = snap.steerAxis;
      touch.throttle = snap.touchThrottle;
      touch.brake = snap.touchBrake ? snap.brakeLevel : 0;
      touch.drift = snap.touchDrift;
      touch.nitro = snap.touchNitro;
      if (!snap.nitro) nitroDoubleTapShockwave = false;
      refreshTouchVisuals();
    },
    onTouchDetected: () => {
      if (!touchAutoDetected) {
        touchAutoDetected = true;
        syncTouchUi();
      }
    },
  });
  window.__APEX_INPUT__ = inputCtrl;

  // Keep activeTouchPointers & clearTouchInputs seamlessly bridged to ApexInput failsafe reset
  const activeTouchPointers = {
    clear() {
      keys.clear();
      nitroDoubleTapShockwave = false;
      inputCtrl.resetAll();
    },
  };

  function clearTouchInputs() {
    nitroDoubleTapShockwave = false;
    inputCtrl.resetAll();
  }

  function evalSteerAxisFromEvent(zoneEl, clientX) {
    const rect = zoneEl.getBoundingClientRect();
    const norm = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const absN = Math.abs(norm);
    if (absN < 0.06) return 0;
    const mag = Math.min(1, (absN - 0.06) / 0.78);
    return Math.sign(norm) * mag;
  }

  function evalPedalLevelFromEvent(btnEl, clientY) {
    const rect = btnEl.getBoundingClientRect();
    const fromBottom = (rect.bottom - clientY) / Math.max(1, rect.height);
    return Math.max(0.45, Math.min(1, fromBottom / 0.55));
  }

  inputCtrl.bindControl(touchLeftPaddle, "left");
  inputCtrl.bindControl(touchRightPaddle, "right");
  inputCtrl.bindControl(touchDriftPad, "driftbrake");
  inputCtrl.bindControl(touchWheelZone, "steer", (el, e) => evalSteerAxisFromEvent(el, e.clientX));
  inputCtrl.bindControl(touchGasBtn, "gas", (el, e) => evalPedalLevelFromEvent(el, e.clientY));
  inputCtrl.bindControl(touchBrakeBtn, "brake", () => 1);
  inputCtrl.bindControl(touchDriftBtn, "drift");
  inputCtrl.bindControl(touchNitroBtn, "nitro", () => 1);
  if (touchNitroBtn) {
    touchNitroBtn.addEventListener("pointerdown", () => {
      const nowMs = performance.now();
      if (nowMs - lastNitroTapMs < 420) nitroDoubleTapShockwave = true;
      lastNitroTapMs = nowMs;
    });
  }

  inputCtrl.attachWindowFailsafes(window, document, canvas);
  window.addEventListener("blur", () => {
    keys.clear();
    nitroDoubleTapShockwave = false;
  });
  let visibilityPaused = false;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      visibilityPaused = true;
      keys.clear();
      nitroDoubleTapShockwave = false;
      if (engine && typeof engine.cancelPendingFrame === "function") {
        engine.cancelPendingFrame();
      }
      if (audio && typeof audio.suspendForVisibility === "function") {
        audio.suspendForVisibility();
      }
    } else if (visibilityPaused) {
      visibilityPaused = false;
      lastTs = performance.now();
      if (audio && typeof audio.resumeFromVisibility === "function") {
        audio.resumeFromVisibility();
      }
      if (typeof scheduleNext === "function") {
        scheduleNext();
      }
    }
  });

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
      const nextScheme = getUiSettings().controlScheme === "wheel" ? "tap" : "wheel";
      applyUiSettings({ controlScheme: nextScheme }, { persist: true });
    });
  }

  if (touchCamBtn) {
    touchCamBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      cycleCamera();
    });
  }

  if (touchAutoGasBtn) {
    touchAutoGasBtn.addEventListener("click", (e) => {
      e.currentTarget.blur();
      applyUiSettings({ autoAccel: !getUiSettings().autoAccel }, { persist: true });
    });
  }

  syncTouchUi();

  function updateHud(remotes, ghostPose) {
    const standing = computeLiveStanding(remotes);

    // Ghost Spawn Protection indicator
    if (hudGhostBadge) {
      if ((player.spawnGhostTimer || 0) > 0.05) {
        hudGhostBadge.textContent = `GHOST PROTECTION · ${player.spawnGhostTimer.toFixed(1)}s`;
        hudGhostBadge.classList.remove("hidden");
      } else {
        hudGhostBadge.classList.add("hidden");
      }
    }

    // Mode-specific Top-Center Objective Strip
    if (arenaSession && arenaSession.active) {
      if (hudPosKicker) hudPosKicker.textContent = "ARENA";
      const myRank = arenaSession.leaderboard.findIndex((e) => e.isPlayer) + 1;
      hudPos.textContent = myRank > 0 ? `#${myRank}` : "#1";
      if (hudPosTotal) hudPosTotal.textContent = `/${Math.max(1, arenaSession.leaderboard.length)}`;
      if (hudLapKicker) hudLapKicker.textContent = "PTS";
      hudLap.textContent = String(Math.round(player.arenaScore || 0));
      const sec = Math.max(0, Math.ceil(arenaSession.timeLeft));
      const mm = String(Math.floor(sec / 60)).padStart(2, "0");
      const ss = String(sec % 60).padStart(2, "0");
      hudTimer.textContent = `${mm}:${ss}`;
      if (hudSplitDelta) hudSplitDelta.classList.add("hidden");
      if (hudArenaTracker) {
        hudArenaTracker.classList.remove("hidden");
        if (arenaTimerVal) arenaTimerVal.textContent = `${mm}:${ss}`;
        if (arenaCrownStatus) {
          arenaCrownStatus.textContent = player.inCrownZone ? "HOLDING CROWN ZONE · +120 PTS/s" : "CAPTURE CENTRAL CROWN ZONE";
          arenaCrownStatus.classList.toggle("holding", Boolean(player.inCrownZone));
        }
        if (arenaBoardRows) {
          arenaBoardRows.innerHTML = arenaSession.leaderboard.slice(0, 4).map((e, i) => (
            `<div class="arena-row${e.isPlayer ? " me" : ""}"><span>#${i + 1} ${e.name}${e.hasCrown ? " [CROWN]" : ""}</span><span class="arena-row-score">${Math.round(e.score).toLocaleString()}</span></div>`
          )).join("");
        }
      }
    } else if (driftTrial && driftTrial.active) {
      if (hudArenaTracker) hudArenaTracker.classList.add("hidden");
      if (hudPosKicker) hudPosKicker.textContent = "COMBO";
      hudPos.textContent = `${(driftTrial.combo || 1).toFixed(1)}x`;
      if (hudPosTotal) hudPosTotal.textContent = "";
      if (hudLapKicker) hudLapKicker.textContent = "BANKED";
      hudLap.textContent = Math.round(driftTrial.bankedScore || 0).toLocaleString();
      const sec = Math.max(0, Math.ceil(driftTrial.timeLeft));
      hudTimer.textContent = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
      if (hudSplitDelta) {
        if (driftTrial.brokenFlash > 0) {
          hudSplitDelta.textContent = "COMBO RESET";
          hudSplitDelta.classList.remove("hidden");
          hudSplitDelta.classList.add("slow");
        } else if (driftTrial.activePts > 10) {
          hudSplitDelta.textContent = `+${Math.round(driftTrial.activePts * driftTrial.combo)}`;
          hudSplitDelta.classList.remove("hidden", "slow");
        } else {
          hudSplitDelta.classList.add("hidden");
        }
      }
    } else if (raceSession && raceSession.active) {
      if (hudArenaTracker) hudArenaTracker.classList.add("hidden");
      if (hudPosKicker) hudPosKicker.textContent = "POSITION";
      hudPos.textContent = String(standing.pos);
      if (hudPosTotal) hudPosTotal.textContent = `/${Math.max(standing.total, raceSession.totalRacers || 4)}`;
      if (raceSession.kind === "sprint") {
        if (hudLapKicker) hudLapKicker.textContent = "CP";
        hudLap.textContent = `${raceSession.nextCpIndex}/${raceSession.checkpoints.length}`;
      } else {
        if (hudLapKicker) hudLapKicker.textContent = "LAP";
        hudLap.textContent = `${raceSession.lap}/${raceSession.totalLaps}`;
      }
      hudTimer.textContent = formatRaceTime(raceSession.elapsedSec || player.raceTime);
      if (hudSplitDelta) {
        if (raceSession.splitFlash > 0) {
          const d = raceSession.lastSplitDeltaSec || 0;
          hudSplitDelta.textContent = `${d <= 0 ? "" : "+"}${d.toFixed(2)}s`;
          hudSplitDelta.classList.remove("hidden");
          hudSplitDelta.classList.toggle("slow", d > 0);
        } else {
          hudSplitDelta.classList.add("hidden");
        }
      }
    } else {
      if (hudArenaTracker) hudArenaTracker.classList.add("hidden");
      if (hudSplitDelta) hudSplitDelta.classList.add("hidden");
      const isFreeRoam = Boolean(player.unlimitedLaps && (!mpElim || !mpElim.active) && (!eliminator || !eliminator.active));
      if (isFreeRoam) {
        if (hudPosKicker) hudPosKicker.textContent = "POSITION";
        hudPos.textContent = String(standing.pos);
        if (hudPosTotal) hudPosTotal.textContent = standing.total > 1 ? `/${standing.total}` : "/1";
        if (hudLapKicker) hudLapKicker.textContent = "LAP";
        hudLap.textContent = `${player.lap || 1}/∞`;
      } else if (mpElim && mpElim.active) {
        if (hudPosKicker) hudPosKicker.textContent = "POSITION";
        hudPos.textContent = String(standing.pos);
        if (hudPosTotal) hudPosTotal.textContent = `/${standing.total}`;
        if (hudLapKicker) hudLapKicker.textContent = "LAP";
        hudLap.textContent = `${player.lap}`;
      } else {
        if (hudPosKicker) hudPosKicker.textContent = "POSITION";
        hudPos.textContent = standing.total <= 1 ? "1" : String(standing.pos);
        if (hudPosTotal) hudPosTotal.textContent = standing.total <= 1 ? "/1" : `/${standing.total}`;
        if (hudLapKicker) hudLapKicker.textContent = "LAP";
        hudLap.textContent = `${player.lap}/${player.maxLaps}`;
      }
      hudTimer.textContent = formatRaceTime(player.raceTime);
    }

    // Update Top-Left Nearby Players list (No.1 You, No.2 Rival_X, etc.)
    if (a9NearbyList) {
      const sorted = standing.sorted || [];
      const myIdx = sorted.findIndex((e) => e.id === "__player__");
      let startIdx = 0;
      if (sorted.length > 3 && myIdx >= 2) {
        startIdx = Math.min(sorted.length - 3, myIdx - 1);
      }
      const slice = sorted.slice(startIdx, startIdx + 3);
      const sig = slice.map((e, idx) => `${startIdx + idx + 1}:${e.id}:${e.name}`).join("|");
      if (sig !== _lastNearbySig) {
        _lastNearbySig = sig;
        if (slice.length === 0) {
          a9NearbyList.innerHTML = `<div class="a9-nearby-row is-you"><em class="a9-nr-rank">1.</em><strong class="a9-nr-name">YOU</strong></div>`;
        } else {
          a9NearbyList.innerHTML = slice.map((entry, idx) => {
            const rank = startIdx + idx + 1;
            const isYou = entry.id === "__player__";
            const label = isYou ? "YOU" : String(entry.name || `RIVAL_${rank}`).toUpperCase().replace(/[<>&"]/g, "");
            return `<div class="a9-nearby-row${isYou ? " is-you" : ""}"><em class="a9-nr-rank">${rank}.</em><strong class="a9-nr-name">${label}</strong></div>`;
          }).join("");
        }
      }
    }

    // Sync Top-Right LAN Latency Readout & 4-Bar Dynamic Signal Meter
    if (a9PingVal && hudPing) {
      const rawPing = (hudPing.textContent || "0 ms").trim().toUpperCase();
      const msMatch = rawPing.match(/(\d+)/);
      const liveConnected = Boolean(net && typeof net.isConnected === "function" && net.isConnected());
      const pingMs = msMatch ? Number(msMatch[1]) : (liveConnected && net.getPingMs ? net.getPingMs() : 0);
      a9PingVal.textContent = (pingMs > 0 || liveConnected) ? `${Math.max(1, pingMs)}MS` : "LOCAL";
      if (a9HudConn) {
        const bars = pingMs <= 45 ? 4 : pingMs <= 95 ? 3 : pingMs <= 160 ? 2 : 1;
        a9HudConn.dataset.bars = String(bars);
      }
    }

    hudSpeed.textContent = String(convertSpeedUnit(player.speedKmh));
    if (hudSpeedUnit) hudSpeedUnit.textContent = getSpeedUnitLabel(false);
    hudGear.textContent = player.gear === -1 ? "R" : String(player.gear);

    if (player.sectorDeltaFlash > 0) {
      hudSector.textContent = player.sectorDeltaText;
      hudSector.classList.remove("hidden");
      hudSector.classList.toggle("slow", !player.sectorDeltaGood);
    } else {
      hudSector.classList.add("hidden");
    }

    const rpmFrac = Math.max(0, Math.min(1, (player.rpm - 900) / 8100));
    const isRedline = rpmFrac > 0.85;
    if (tachArc) {
      tachArc.setAttribute("stroke-dashoffset", String((240 * (1 - rpmFrac)).toFixed(1)));
      tachArc.setAttribute("stroke", isRedline ? "#F43F5E" : rpmFrac > 0.68 ? "#F59E0B" : "#00E5FF");
    }
    if (hudRpmVal) {
      hudRpmVal.textContent = `${Math.round(player.rpm || 950).toLocaleString()} RPM`;
    }
    if (hudRpmSegments && hudRpmSegments.length > 0) {
      const litCount = Math.round(rpmFrac * hudRpmSegments.length);
      for (let i = 0; i < hudRpmSegments.length; i++) {
        const seg = hudRpmSegments[i];
        const on = i < litCount;
        const zone = i >= 16 ? "red" : i >= 12 ? "acid" : "cyan";
        seg.className = on ? `r-seg on ${zone}` : "r-seg";
      }
    }
    if (hudShiftLight) {
      const shiftFlash = isRedline && player.gear < 6 && player.gear > 0;
      hudShiftLight.classList.toggle("active", shiftFlash || isRedline);
      hudShiftLight.textContent = shiftFlash ? "SHIFT NOW" : isRedline ? "REDLINE" : "RPM OK";
    }
    if (hudTachBlade) {
      hudTachBlade.classList.toggle("redline", isRedline);
      hudTachBlade.classList.toggle("boosting", Boolean(player.nitroActive));
    }
    if (tachGearBox) {
      const redlineShift = rpmFrac > 0.86 && player.gear < 6 && player.gear > 0;
      tachGearBox.classList.toggle("redline", redlineShift);
      tachGearBox.classList.toggle("armed", Boolean(player.launchArmed));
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
    const nitroPct = Math.max(0, Math.min(100, player.nitro || 0));
    if (hudNitro) hudNitro.style.width = `${nitroPct.toFixed(1)}%`;
    if (hudSpeedoNitroFill) hudSpeedoNitroFill.style.width = `${nitroPct.toFixed(1)}%`;
    if (wreckBanner) wreckBanner.classList.toggle("hidden", !player.wrecked);
    if (hudNitroPct) hudNitroPct.textContent = `${Math.round(nitroPct)}%`;
    const nitroLive = Boolean(player.nitroActive || (player.nitroShockwave || 0) > 0.12);
    if (hudNitroState) {
      hudNitroState.textContent = nitroLive ? "ACTIVE" : nitroPct >= 95 ? "FULL" : nitroPct >= 15 ? "READY" : "CHARGE";
    }
    if (hudNitroPlasma) {
      hudNitroPlasma.classList.toggle("boosting", nitroLive);
      hudNitroPlasma.classList.toggle("charged", !nitroLive && nitroPct >= 95);
    }
    if (hudLayer) {
      hudLayer.classList.toggle("nitro-live", nitroLive);
    }
    const nitroTouchBtn = document.getElementById("t-nitro");
    if (nitroTouchBtn) {
      nitroTouchBtn.classList.toggle("is-charged", nitroPct >= 25);
      nitroTouchBtn.classList.toggle("is-full", nitroPct >= 95);
      nitroTouchBtn.classList.toggle("is-boosting", nitroLive);
    }

    // Update Top-Center Single Curved Glass Translucent Blue Nitro Fill
    const dashOffset = Math.max(0, Math.min(100, 100 - nitroPct)).toFixed(2);
    const fillOpacity = nitroPct <= 0.5 ? "0" : nitroLive ? "0.96" : "0.84";
    if (a9NitroGlassFill) {
      a9NitroGlassFill.setAttribute("stroke-dashoffset", dashOffset);
      a9NitroGlassFill.style.opacity = fillOpacity;
    }
    if (a9NitroGlassCore) {
      a9NitroGlassCore.setAttribute("stroke-dashoffset", dashOffset);
      a9NitroGlassCore.style.opacity = nitroPct <= 0.5 ? "0" : nitroLive ? "0.92" : "0.52";
    }

    // Session 18 — 3D World-Projected Floating Rival Tags (Player Name, LVL X, Car Class, Live Distance & Time Gap, Long-Range Fade)
    if (rivalTagPool.length > 0 && engine && typeof engine.projectWorldToScreen === "function") {
      const entryById = new Map();
      const sortedList = standing.sorted || [];
      for (let i = 0; i < sortedList.length; i++) {
        entryById.set(sortedList[i].id, sortedList[i]);
      }
      let slot = 0;
      const placedTags = [];
      const pushTag = (id, name, wx, wy, wz, metaObj) => {
        if (slot >= rivalTagPool.length) return;
        const proj = engine.projectWorldToScreen(wx, wy + 1.88, wz, _rivalProjScratch);
        if (!proj.visible || proj.dist < 5 || proj.dist > 220) return;
        const tag = rivalTagPool[slot++];
        const info = entryById.get(id) || metaObj || {};
        const rankNum = info.rank || slot + 1;
        const posStr = `P${rankNum}`;
        const nameStr = String(name || info.name || "RIVAL").toUpperCase().slice(0, 12);
        const lvlNum = Math.max(0, Math.floor(Number(info.driverLevel ?? (metaObj && metaObj.driverLevel) ?? 0)));
        const lvlStr = `LVL ${lvlNum}`;
        const clsLetter = String(info.carClass || (metaObj && metaObj.carClass) || "A").toUpperCase();
        const clsStr = `CLASS ${clsLetter}`;
        const distM = Math.max(1, Math.round(proj.dist));
        const refSpd = Math.max(22, (player.speedKmh || 120) / 3.6);
        const signedGapSec = typeof info.gapToPlayerSec === "number"
          ? info.gapToPlayerSec
          : Number((distM / refSpd).toFixed(1));
        const gapPrefix = signedGapSec > 0 ? "+" : (signedGapSec < 0 ? "" : "+");
        const distStr = `${gapPrefix}${signedGapSec.toFixed(1)}s · ${distM}m`;

        const isMpNameOnly = activeSessionKind === "mp";
        const isRemotePeer = Boolean(info.isRemote || (metaObj && metaObj.isRemote));
        const isCareerMode = Boolean(activeCareerRun) || (
          typeof document !== "undefined" &&
          document.body &&
          document.body.dataset &&
          String(document.body.dataset.gameMode || "").startsWith("career-")
        );
        const isCareerBot = isCareerMode && !isRemotePeer && !isMpNameOnly;

        const cleanNameStr = String(name || info.name || "RIVAL").toUpperCase().slice(0, isMpNameOnly ? 16 : 12);
        if (tag.posEl) {
          if (tag.lastPos !== posStr) {
            tag.posEl.textContent = posStr;
            tag.lastPos = posStr;
          }
          tag.posEl.classList.toggle("hidden", isMpNameOnly);
        }
        if (tag.lastName !== cleanNameStr) {
          tag.nameEl.textContent = cleanNameStr;
          tag.lastName = cleanNameStr;
        }
        if (tag.lvlEl) {
          if (tag.lastLvl !== lvlStr) {
            tag.lvlEl.textContent = lvlStr;
            tag.lastLvl = lvlStr;
          }
          tag.lvlEl.classList.toggle("hidden", isMpNameOnly || isCareerBot);
        }
        if (tag.classEl) {
          if (tag.lastClass !== clsStr) {
            tag.classEl.textContent = clsStr;
            tag.lastClass = clsStr;
          }
          tag.classEl.classList.toggle("hidden", isMpNameOnly || isCareerBot);
        }
        if (tag.distEl) {
          if (tag.lastDist !== distStr) {
            tag.distEl.textContent = distStr;
            tag.lastDist = distStr;
          }
          tag.distEl.classList.toggle("hidden", isMpNameOnly);
        }
        tag.el.classList.toggle("is-leader", !isMpNameOnly && rankNum === 1);
        tag.el.classList.toggle("is-close", !isMpNameOnly && proj.dist < 35);
        tag.el.classList.toggle("is-remote", isRemotePeer);
        tag.el.classList.toggle("is-career-bot", isCareerBot);
        tag.el.classList.toggle("is-mp-name-only", isMpNameOnly);
        if (!tag.visible) {
          tag.el.classList.remove("hidden");
          tag.visible = true;
        }
        // Smooth long-range opacity fade (1.0 up to 90m, smooth fade 90m -> 220m) & distance scale
        const fadeAlpha = proj.dist <= 90
          ? 1.0
          : Math.max(0.12, 1.0 - (proj.dist - 90) / 130);
        const distScale = Math.max(0.76, Math.min(1.0, 1.06 - proj.dist / 420));
        // Prevent stacked grid rival tags from overlapping each other in screen space
        let tagY = proj.y;
        for (let iter = 0; iter < 4; iter++) {
          let collided = false;
          for (let p = 0; p < placedTags.length; p++) {
            const pt = placedTags[p];
            if (Math.abs(proj.x - pt.x) < 136 && Math.abs(tagY - pt.y) < 30) {
              tagY = Math.max(76, pt.y - 30);
              collided = true;
            }
          }
          if (!collided) break;
        }
        placedTags.push({ x: proj.x, y: tagY });
        tag.el.style.opacity = fadeAlpha.toFixed(2);
        tag.el.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${tagY.toFixed(1)}px, 0) translate(-50%, -100%) scale(${distScale.toFixed(2)})`;
      };
      const remList = Array.isArray(remotes) ? remotes : [];
      for (let i = 0; i < remList.length && slot < rivalTagPool.length; i++) {
        const r = remList[i];
        if (!r || r.eliminated) continue;
        pushTag(r.id, r.callsign || "RACER", r.x, r.y || 0, r.z, {
          isRemote: true,
          driverLevel: r.driverLevel,
          carClass: r.carClass,
        });
      }
      const maxAiTags = remList.length > 0 ? Math.max(0, 8 - (1 + remList.length)) : rivals.length;
      for (let i = 0; i < Math.min(rivals.length, maxAiTags) && slot < rivalTagPool.length; i++) {
        const bot = rivals[i];
        if (!bot || bot.eliminated) continue;
        pushTag(`ai_${i}`, bot.name || `RIVAL ${i + 1}`, bot.x, bot.y || 0, bot.z, {
          isRemote: false,
          driverLevel: bot.driverLevel ?? (i + 2),
          carClass: bot.carClass || "A",
        });
      }
      for (let i = slot; i < rivalTagPool.length; i++) {
        const tag = rivalTagPool[i];
        if (tag.visible) {
          tag.el.classList.add("hidden");
          tag.visible = false;
        }
      }
    }

    _wasNitroLive = nitroLive;

    if (hudBoostFx) {
      hudBoostFx.classList.toggle("active", nitroLive);
      const intensity = nitroLive ? Math.max(0.75, Math.min(1, (player.nitroSpool || 0.85) + 0.15)) : 0;
      hudBoostFx.style.setProperty("--nitro-intensity", intensity.toFixed(2));
    }
    hudDraft.classList.toggle("hidden", player.draftFactor < 0.25);

    if (hudGDot && hudGVal) {
      const totalG = Math.hypot(player.gLat || 0, player.gLong || 0);
      const mgx = Math.max(-9, Math.min(9, (player.gLat || 0) * 5.2));
      const mgy = Math.max(-9, Math.min(9, -(player.gLong || 0) * 5.2));
      hudGDot.setAttribute("cx", (14 + mgx).toFixed(1));
      hudGDot.setAttribute("cy", (14 + mgy).toFixed(1));
      hudGDot.setAttribute("fill", totalG > 1.35 ? "#ff0055" : "#00f0ff");
      hudGVal.textContent = `${totalG.toFixed(1)}G`;
    }

    if (hudDriftMeter && hudDriftBar && hudDriftVal) {
      const signedSlip = player.signedDriftAngleDeg || 0;
      const absSlip = Math.min(55, Math.abs(signedSlip));
      const slipPct = Math.min(50, (absSlip / 45) * 50);
      hudDriftVal.textContent = `${Math.round(player.driftAngleDeg || 0)}°`;
      hudDriftMeter.classList.toggle("active", absSlip >= 8);
      if (signedSlip >= 0) {
        hudDriftBar.style.left = "50%";
        hudDriftBar.style.width = `${slipPct.toFixed(1)}%`;
      } else {
        hudDriftBar.style.left = `${(50 - slipPct).toFixed(1)}%`;
        hudDriftBar.style.width = `${slipPct.toFixed(1)}%`;
      }
      hudDriftBar.style.background = absSlip >= 22 ? "#ff0055" : absSlip >= 9 ? "#e6ff00" : "#00f0ff";
    }

    if (hudSkillLabel && hudSkillPts && hudSkillStars) {
      if (player.skillBrokenFlash > 0) {
        hudSkillLabel.textContent = "CHAIN BROKEN";
        hudSkillPts.textContent = "0 PTS";
        hudSkillStars.textContent = "TIER 0/3";
        hudSkill.classList.remove("active");
        hudSkill.classList.add("broken");
      } else if (player.inDriftZone && track.driftZone) {
        const dzPts = Math.round(player.driftZonePoints);
        const t = track.driftZone.targets || [900, 2200, 4000];
        const stars = dzPts >= t[2] ? 3 : dzPts >= t[1] ? 2 : dzPts >= t[0] ? 1 : 0;
        hudSkillLabel.textContent = "DRIFT";
        hudSkillPts.textContent = `${dzPts.toLocaleString()} PTS`;
        hudSkillStars.textContent = `TIER ${stars}/3`;
        hudSkill.classList.remove("broken");
        hudSkill.classList.add("active");
      } else if (player.activeSkillPoints > 15) {
        const chainTotal = Math.round(player.activeSkillPoints * player.skillMultiplier);
        const stars = chainTotal >= 2500 ? 3 : chainTotal >= 1000 ? 2 : chainTotal >= 250 ? 1 : 0;
        hudSkillLabel.textContent = `${player.skillLabel || "DRIFT"} ×${player.skillMultiplier.toFixed(1)}`;
        hudSkillPts.textContent = `${Math.round(player.activeSkillPoints).toLocaleString()} PTS`;
        hudSkillStars.textContent = `TIER ${stars}/3`;
        hudSkill.classList.remove("broken");
        hudSkill.classList.add("active");
      } else {
        hudSkillLabel.textContent = "DRIFT";
        hudSkillPts.textContent = "0 PTS";
        hudSkillStars.textContent = "TIER 0/3";
        hudSkill.classList.remove("active", "broken");
      }
      hudSkill.classList.toggle("hidden", Boolean((arenaSession && arenaSession.active) || (driftTrial && driftTrial.active)));
    }
    hudSkillBank.textContent = `${Math.round(player.skillScore).toLocaleString()} PTS`;

    rewindBanner.classList.toggle("hidden", player.rewindingFlash <= 0);

    if (player.speedTrapFlash > 0) {
      trapBanner.classList.remove("hidden");
      trapSpeedEl.textContent = formatSpeedText(player.speedTrapBannerKmh, false);
      trapStarsEl.textContent = `TIER ${player.speedTrapStars}/3`;
    } else {
      trapBanner.classList.add("hidden");
    }

    if (player.inDriftZone && track.driftZone) {
      const pts = Math.round(player.driftZonePoints);
      const t = track.driftZone.targets || [900, 2200, 4000];
      const stars = pts >= t[2] ? 3 : pts >= t[1] ? 2 : pts >= t[0] ? 1 : 0;
      dzKickerEl.textContent = "DRIFT ZONE ACTIVE";
      dzPointsEl.textContent = `${pts} PTS`;
      dzStarsEl.textContent = `TIER ${stars}/3`;
      dzBanner.classList.remove("hidden");
    } else if (player.driftZoneFlash > 0) {
      dzKickerEl.textContent = "DRIFT ZONE COMPLETE";
      dzPointsEl.textContent = `${player.driftZoneResultPts} PTS`;
      dzStarsEl.textContent = `TIER ${player.driftZoneResultStars}/3`;
      dzBanner.classList.remove("hidden");
    } else {
      dzBanner.classList.add("hidden");
    }

    if (player.airborne && player.jumpDistM > 3) {
      jumpKickerEl.textContent = "AIRBORNE";
      jumpDistEl.textContent = `${player.jumpDistM.toFixed(1)} M`;
      jumpStarsEl.textContent = "AIRTIME";
      jumpBanner.classList.remove("hidden");
    } else if (player.jumpFlash > 0) {
      jumpKickerEl.textContent = "DANGER SIGN";
      jumpDistEl.textContent = `${player.jumpResultM.toFixed(1)} M`;
      jumpStarsEl.textContent = `TIER ${player.jumpResultStars}/3`;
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
      szAvgEl.textContent = formatSpeedText(avg, false);
      szStarsEl.textContent = `TIER ${stars}/3`;
      szBanner.classList.remove("hidden");
    } else if (player.speedZoneFlash > 0) {
      szKickerEl.textContent = "SPEED ZONE COMPLETE";
      szAvgEl.textContent = `${formatSpeedText(player.speedZoneResultKmh, false)} AVG`;
      szStarsEl.textContent = `TIER ${player.speedZoneResultStars}/3`;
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
        const pts = Math.round(driftTrial.bankedScore || 0);
        const t = driftTrial.targets || [4000, 10000, 18000];
        const goalPts = Math.max(1, Number(t[2]) || 18000);
        const stars = pts >= t[2] ? 3 : pts >= t[1] ? 2 : pts >= t[0] ? 1 : 0;
        const pct = Math.min(100, Math.round((pts / goalPts) * 100));
        if (dtTimerEl) dtTimerEl.textContent = `${mm}:${ss}`;
        if (dtPtsEl) dtPtsEl.textContent = `${pts.toLocaleString()} / ${goalPts.toLocaleString()} PTS`;
        if (dtStarsEl) dtStarsEl.textContent = `TIER ${stars}/3`;
        if (dtBarFill) dtBarFill.style.width = `${pct}%`;
        driftTrialBanner.classList.remove("hidden");
      } else {
        driftTrialBanner.classList.add("hidden");
      }
    }

    if (telemetryOpen) {
      const gx = Math.max(-22, Math.min(22, (player.gLat || 0) * 11));
      const gy = Math.max(-22, Math.min(22, -(player.gLong || 0) * 11));
      telGdot.setAttribute("cx", (30 + gx).toFixed(1));
      telGdot.setAttribute("cy", (30 + gy).toFixed(1));
      telGval.textContent = `${Math.hypot(player.gLat || 0, player.gLong || 0).toFixed(1)}G`;
      if (telGaxes) {
        telGaxes.textContent = `${(player.gLat || 0).toFixed(1)} / ${(player.gLong || 0).toFixed(1)}`;
      }
      const susp = player.suspension;
      for (let i = 0; i < 4; i++) {
        const slip = (player.tireSlip && player.tireSlip[i]) || 0;
        const bar = telTires[i];
        if (bar) {
          bar.style.width = `${Math.max(8, Math.round(slip * 100))}%`;
          bar.style.background = slip > 0.72 ? "#ef4444" : slip > 0.42 ? "#f59e0b" : "#34d399";
        }
        if (telSlipVals[i]) {
          telSlipVals[i].textContent = String(Math.round(slip * 100));
        }
        if (susp && susp.compression && telSuspBars[i]) {
          const compM = susp.compression[i] || 0;
          const compPct = Math.max(6, Math.min(100, Math.round((compM / 0.19) * 100)));
          telSuspBars[i].style.width = `${compPct}%`;
          telSuspBars[i].style.background = compPct > 84 ? "#f43f5e" : compPct > 64 ? "#f59e0b" : "#38bdf8";
          if (telSuspMm[i]) telSuspMm[i].textContent = String(Math.round(compM * 1000));
        }
      }
      if (telNm) telNm.textContent = String(Math.round(player.engineTorqueNm || 0));
      if (telDiff) telDiff.textContent = String(Math.round((player.diffSlip || 0) * 100));
      if (telBank) telBank.textContent = (((player.bankAngleRad || 0) * 57.2958)).toFixed(1);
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
    if (minimapRivals) minimapRivals.innerHTML = dotsHtml;
    if (minimapCheckpoints) {
      if (raceSession && raceSession.active && raceSession.checkpoints.length > 0) {
        const cp = raceSession.checkpoints[raceSession.nextCpIndex];
        if (cp) {
          const cm = track.worldToMinimap(cp.x, cp.z, 156);
          minimapCheckpoints.innerHTML = `<circle cx="${cm.mx.toFixed(1)}" cy="${cm.my.toFixed(1)}" r="4.4" fill="none" stroke="#38bdf8" stroke-width="1.8" />`;
        }
      } else {
        minimapCheckpoints.innerHTML = "";
      }
    }
  }

  // Immediately warm-preload the active .glb car first, then background-cache all remaining 9 .glb supercars
  if (engine && typeof engine.preloadRosterGlbs === "function") {
    const activeStartCar = getCarById(selectedRosterCarId);
    engine.preloadRosterGlbs(
      CAR_ROSTER.map((c) => c.glbPath).filter(Boolean),
      activeStartCar ? activeStartCar.glbPath : ""
    );
  }

  {
    const qs = new URLSearchParams(location.search);
    const reqCircuit = qs.get("circuit");
    if (reqCircuit && worldModel.circuits && worldModel.circuits[reqCircuit]) {
      switchCircuit(reqCircuit, false);
    }
    const reqMode = qs.get("mode");
    if (qs.get("autostart") === "1") {
      if (reqMode && ["freeroam", "circuit", "sprint", "drift", "arena"].includes(reqMode)) {
        launchSinglePlayerMode(reqMode);
      } else {
        launchSinglePlayerMode("freeroam");
      }
    } else {
      setMode("title");
    }
  }

  let lastTs = performance.now();
  let physAccum = 0;
  let netAccum = 0;
  let hudAccum = 0;
  let wreckSlowMoTimer = 0;

  const FIXED_DT = 1 / 120;
  const MAX_FRAME_DT = 0.05;
  const MAX_ACCUM = MAX_FRAME_DT;

  // Pre-allocated frame scratch containers (zero per-frame heap allocations inside requestAnimationFrame)
  const _inputState = {
    throttle: 0,
    brake: 0,
    left: false,
    right: false,
    steerAxis: 0,
    handbrake: false,
    nitro: false,
    nitroShockwave: false,
  };
  const _otherCars = [];
  const _stepAggEv = {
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
    arenaBoostHit: false,
    arenaTargetHit: null,
    playerWrecked: false,
    wreckRecovered: false,
    npcWrecked: null,
    impactX: 0,
    impactY: 0,
    impactZ: 0,
    impactKmh: 0,
  };
  const _trRes = { nearMissEarned: 0, collided: false, npcWrecked: null, playerWrecked: false, impactX: 0, impactY: 0, impactZ: 0, impactKmh: 0 };
  const _renderState = {
    player: null,
    rivals: null,
    traffic: null,
    remotes: null,
    ghost: null,
    bonusBoards: null,
    myLivery: selectedLivery,
    myVehicle: selectedVehicle,
    myCarId: selectedRosterCarId,
    myGlbPath: (getCarById(selectedRosterCarId) && getCarById(selectedRosterCarId).glbPath) || "",
    mode,
    camMode,
    todPreset,
    weather,
    photoCam,
    braking: false,
    showRacingLine,
    duel: null,
    arcade: null,
    eliminator: null,
    lookBack: false,
    paintStudio: null,
    underglowColor: "",
    activeCheckpoint: null,
    motionBlur: true,
    horizonTilt: true,
    interpAlpha: 1.0,
  };

  function populateRenderState(remotes, ghostPose, alpha) {
    const activeRosterCar = getCarById(selectedRosterCarId);
    const uiSet = getUiSettings();
    _renderState.player = player;
    _renderState.rivals = rivals;
    _renderState.traffic = traffic;
    _renderState.remotes = remotes;
    _renderState.ghost = ghostPose;
    _renderState.bonusBoards = track.bonusBoards;
    _renderState.myLivery = selectedLivery;
    _renderState.myVehicle = selectedVehicle;
    _renderState.myCarId = selectedRosterCarId;
    _renderState.myGlbPath = (activeRosterCar && activeRosterCar.glbPath) || "";
    _renderState.mode = mode;
    _renderState.camMode = camMode;
    _renderState.todPreset = todPreset;
    _renderState.weather = weather;
    _renderState.photoCam = photoCam;
    _renderState.braking = Boolean(_inputState.brake || _inputState.handbrake);
    _renderState.showRacingLine = showRacingLine;
    _renderState.duel = duel;
    _renderState.arcade = arcade;
    _renderState.eliminator = eliminator;
    _renderState.lookBack = mode === "playing" && keys.has("Backquote");
    _renderState.paintStudio = profile.paintStudio;
    _renderState.underglowColor = (profile.underglowColor && profile.underglowColor !== "off") ? profile.underglowColor : "";
    _renderState.activeCheckpoint = (raceSession && raceSession.active && raceSession.checkpoints.length > 0)
      ? raceSession.checkpoints[raceSession.nextCpIndex]
      : null;
    _renderState.motionBlur = Boolean(uiSet.motionBlur);
    _renderState.horizonTilt = Boolean(uiSet.horizonTilt);
    _renderState.interpAlpha = alpha;
  }

  function syncRenderNow() {
    try {
      const remotes = net.getInterpolatedRemotes();
      const ghostPose = window.ApexPhysics.sampleGhostPose(player);
      populateRenderState(remotes, ghostPose, 1.0);
      engine.render(_renderState, 0.016);
    } catch (syncErr) {
      console.error("Sync render error:", syncErr);
    }
  }

  let testFreezeLoop = false;
  function scheduleNext() {
    if (testFreezeLoop || visibilityPaused) return;
    engine.afterDraw(loop);
  }

  function loop(now) {
    if (visibilityPaused) return;
    try {
      const tsNow = (typeof now === "number" && Number.isFinite(now)) ? now : performance.now();
      const frameRawDt = Math.min(MAX_FRAME_DT, Math.max(0.001, (tsNow - lastTs) / 1000));
      lastTs = tsNow;
    const isMpLive = Boolean(activeSessionKind === "mp" || (net && typeof net.isInRoom === "function" && net.isInRoom()));
    const isMpPausedLive = mode === "paused" && isMpLive;
    const simActive = mode === "playing" || isMpPausedLive;
    if (wreckSlowMoTimer > 0) {
      wreckSlowMoTimer = Math.max(0, wreckSlowMoTimer - frameRawDt);
    }
    const slowBlend = wreckSlowMoTimer > 0 ? Math.min(1, wreckSlowMoTimer / 0.65) : 0;
    const timeScale = (simActive && slowBlend > 0) ? (1.0 - slowBlend * 0.60) : 1.0;
    const rawDt = frameRawDt * timeScale;
    const dt = rawDt;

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

    if (mode === "playing") {
      const inSnap = inputCtrl.inputs;
      const uiSet = getUiSettings();
      const touchBrakeNum = inSnap.touchBrake ? inSnap.brakeLevel : 0;
      const hardTouchBrake = touchBrakeNum >= 0.45 && !inSnap.touchDrift;
      const kbThrottle = (keys.has("KeyW") || keys.has("ArrowUp")) ? 1 : 0;
      const autoAccelOn = Boolean(uiSet.autoAccel);
      const touchArcadeGas = (autoAccelOn && (inSnap.touchNitro || inSnap.touchDrift || Math.abs(inSnap.steerAxis) > 0.08) && !hardTouchBrake) ? 1 : 0;
      const autoThrottle = (isTouchHudActive() && autoAccelOn && !hardTouchBrake && !keys.has("KeyS") && !keys.has("ArrowDown")) ? 1 : 0;
      const kbBrake = (keys.has("KeyS") || keys.has("ArrowDown")) ? 1 : 0;
      _inputState.throttle = Math.max(kbThrottle, inSnap.touchThrottle, touchArcadeGas, autoThrottle);
      _inputState.brake = Math.max(kbBrake, touchBrakeNum);

      const sensPct = Number(uiSet.steerSensitivity) || 75;
      const digitalSensScale = 0.45 + (sensPct / 100) * 0.55; // 25% -> 0.59, 75% -> 0.86, 100% -> 1.00
      const analogSensScale = 0.55 + ((sensPct - 25) / 75) * 0.75; // 25% -> 0.55, 75% -> 1.05, 100% -> 1.30
      const rawLeft = keys.has("KeyA") || keys.has("ArrowLeft") || inSnap.touchLeft;
      const rawRight = keys.has("KeyD") || keys.has("ArrowRight") || inSnap.touchRight;
      if (rawLeft || rawRight) {
        const dir = (rawRight ? 1 : 0) - (rawLeft ? 1 : 0);
        _inputState.left = false;
        _inputState.right = false;
        _inputState.steerAxis = Math.max(-1, Math.min(1, dir * digitalSensScale));
      } else if (uiSet.controlScheme === "tilt" && tiltSensorActive && Math.abs(inSnap.steerAxis) < 0.04) {
        _inputState.left = false;
        _inputState.right = false;
        _inputState.steerAxis = Math.max(-1, Math.min(1, tiltSteerAxis * analogSensScale));
      } else {
        _inputState.left = false;
        _inputState.right = false;
        _inputState.steerAxis = Math.max(-1, Math.min(1, inSnap.steerAxis * analogSensScale));
      }
      _inputState.handbrake = keys.has("Space") || inSnap.touchDrift;
      _inputState.nitro = keys.has("ShiftLeft") || keys.has("ShiftRight") || inSnap.touchNitro;
      _inputState.nitroShockwave = Boolean(_inputState.nitro && nitroDoubleTapShockwave);
    } else {
      _inputState.throttle = 0;
      _inputState.brake = 0;
      _inputState.left = false;
      _inputState.right = false;
      _inputState.steerAxis = 0;
      _inputState.handbrake = false;
      _inputState.nitro = false;
      _inputState.nitroShockwave = false;
    }
    const input = _inputState;

    let gridLocked = false;
    if (mode === "playing" && mpLoadState.active) {
      gridLocked = true;
      input.throttle = 0;
      input.nitro = false;
      input.handbrake = false;
      countdownBanner.classList.add("hidden");
    } else if (mode === "playing" && countdownTargetMs > 0) {
      const remMs = countdownTargetMs - Date.now();
      if (remMs > 0) {
        gridLocked = true;
        input.throttle = 0;
        input.nitro = false;
        const step = Math.ceil(remMs / 1000);
        if (step !== lastCountdownStep) {
          lastCountdownStep = step;
          audio.playCountdownBeep(false);
        }
        if (mode === "playing") {
          countdownBanner.textContent = String(step);
          countdownBanner.classList.remove("hidden", "go");
        } else {
          countdownBanner.classList.add("hidden");
        }
      } else if (remMs > -750) {
        if (lastCountdownStep !== 0) {
          lastCountdownStep = 0;
          audio.playCountdownBeep(true);
        }
        if (mode === "playing") {
          countdownBanner.textContent = "GO!";
          countdownBanner.classList.remove("hidden");
          countdownBanner.classList.add("go");
        } else {
          countdownBanner.classList.add("hidden");
        }
      } else {
        countdownTargetMs = 0;
        countdownBanner.classList.add("hidden");
      }
    } else {
      countdownBanner.classList.add("hidden");
    }

    const remotes = net.getInterpolatedRemotes();
    let ghostPose = null;
    if (simActive) {
      _otherCars.length = 0;
      for (let i = 0; i < rivals.length; i++) _otherCars.push(rivals[i]);
      for (let i = 0; i < remotes.length; i++) _otherCars.push(remotes[i]);

      _stepAggEv.speedTrapKmh = 0;
      _stepAggEv.speedZoneAvgKmh = 0;
      _stepAggEv.speedZoneStars = 0;
      _stepAggEv.driftZonePts = 0;
      _stepAggEv.lapCompletedSec = 0;
      _stepAggEv.raceFinished = false;
      _stepAggEv.heavyImpact = false;
      _stepAggEv.slipstreamPass = false;
      _stepAggEv.jumpLaunched = false;
      _stepAggEv.jumpLandedM = 0;
      _stepAggEv.boardSmashed = null;
      _stepAggEv.barnFindFound = null;
      _stepAggEv.launchFired = false;
      _stepAggEv.arenaBoostHit = false;
      _stepAggEv.arenaTargetHit = null;
      _stepAggEv.playerWrecked = false;
      _stepAggEv.wreckRecovered = false;
      _stepAggEv.npcWrecked = null;
      _stepAggEv.impactX = 0;
      _stepAggEv.impactY = 0;
      _stepAggEv.impactZ = 0;
      _stepAggEv.impactKmh = 0;
      _trRes.nearMissEarned = 0;
      _trRes.collided = false;
      _trRes.npcWrecked = null;
      _trRes.playerWrecked = false;
      _trRes.impactX = 0;
      _trRes.impactY = 0;
      _trRes.impactZ = 0;
      _trRes.impactKmh = 0;

      physAccum = Math.min(MAX_ACCUM, physAccum + rawDt);
      while (physAccum >= FIXED_DT) {
        physAccum -= FIXED_DT;
        const stepEv = window.ApexPhysics.stepPlayerVehicle(player, input, track, FIXED_DT, weather, gridLocked, _otherCars);
        if (stepEv.speedTrapKmh > 0) _stepAggEv.speedTrapKmh = stepEv.speedTrapKmh;
        if (stepEv.speedZoneAvgKmh > 0) {
          _stepAggEv.speedZoneAvgKmh = stepEv.speedZoneAvgKmh;
          _stepAggEv.speedZoneStars = stepEv.speedZoneStars;
        }
        if (stepEv.driftZonePts > 0) _stepAggEv.driftZonePts = stepEv.driftZonePts;
        if (stepEv.lapCompletedSec > 0) _stepAggEv.lapCompletedSec = stepEv.lapCompletedSec;
        if (stepEv.raceFinished) _stepAggEv.raceFinished = true;
        if (stepEv.heavyImpact) {
          _stepAggEv.heavyImpact = true;
          _stepAggEv.impactX = stepEv.impactX || player.x;
          _stepAggEv.impactY = stepEv.impactY || (player.y + 0.55);
          _stepAggEv.impactZ = stepEv.impactZ || player.z;
          _stepAggEv.impactKmh = Math.max(_stepAggEv.impactKmh, stepEv.impactKmh || 0);
        }
        if (stepEv.slipstreamPass) _stepAggEv.slipstreamPass = true;
        if (stepEv.jumpLaunched) _stepAggEv.jumpLaunched = true;
        if (stepEv.jumpLandedM > 0) _stepAggEv.jumpLandedM = stepEv.jumpLandedM;
        if (stepEv.boardSmashed) _stepAggEv.boardSmashed = stepEv.boardSmashed;
        if (stepEv.barnFindFound) _stepAggEv.barnFindFound = stepEv.barnFindFound;
        if (stepEv.launchFired) _stepAggEv.launchFired = true;
        if (stepEv.arenaBoostHit) _stepAggEv.arenaBoostHit = true;
        if (stepEv.arenaTargetHit) _stepAggEv.arenaTargetHit = stepEv.arenaTargetHit;
        if (stepEv.playerWrecked) _stepAggEv.playerWrecked = true;
        if (stepEv.wreckRecovered) _stepAggEv.wreckRecovered = true;
        if (stepEv.npcWrecked) _stepAggEv.npcWrecked = stepEv.npcWrecked;

        window.ApexPhysics.stepAiRivals(rivals, player, track, FIXED_DT, gridLocked, weather);
        const stepTr = window.ApexTraffic.stepTraffic(traffic, gridLocked ? null : player, track, FIXED_DT, weather);
        _trRes.nearMissEarned += stepTr.nearMissEarned || 0;
        if (stepTr.collided) {
          _trRes.collided = true;
          if (stepTr.lastCollision) {
            _trRes.impactX = stepTr.lastCollision.impactX || player.x;
            _trRes.impactY = stepTr.lastCollision.impactY || (player.y + 0.65);
            _trRes.impactZ = stepTr.lastCollision.impactZ || player.z;
            _trRes.impactKmh = Math.max(_trRes.impactKmh, stepTr.lastCollision.closingSpeedKmh || 0);
          }
        }
        if (stepTr.npcWrecked) _trRes.npcWrecked = stepTr.npcWrecked;
        if (stepTr.playerWrecked) _trRes.playerWrecked = true;
      }
      const ev = _stepAggEv;
      const trRes = _trRes;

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
        player.cameraTrauma = Math.min(1, (player.cameraTrauma || 0) + 0.52);
        window.ApexPhysics.breakSkillChain(player);
        audio.playImpactThud();
        if (engine.spawnCollisionSparks) {
          const sevTr = Math.max(0.45, Math.min(1.25, (trRes.impactKmh || 65) / 110));
          engine.spawnCollisionSparks(trRes.impactX || player.x, trRes.impactY || (player.y + 0.65), trRes.impactZ || player.z, player.vx, player.vz, sevTr, selectedLivery);
        }
      }
      if (ev.heavyImpact) {
        audio.playImpactThud();
        if (engine.spawnCollisionSparks) {
          const sevEv = Math.max(0.40, Math.min(1.30, (ev.impactKmh || 65) / 115));
          engine.spawnCollisionSparks(ev.impactX || player.x, ev.impactY || (player.y + 0.55), ev.impactZ || player.z, player.vx, player.vz, sevEv, selectedLivery);
        }
      }
      if (ev.npcWrecked && engine.spawnWreckExplosion) {
        engine.spawnWreckExplosion(ev.npcWrecked.x, ev.npcWrecked.y, ev.npcWrecked.z, ev.npcWrecked.vx, ev.npcWrecked.vz, ev.npcWrecked.color);
        audio.playImpactThud();
      }
      if (trRes.npcWrecked && engine.spawnWreckExplosion) {
        engine.spawnWreckExplosion(trRes.npcWrecked.x, trRes.npcWrecked.y, trRes.npcWrecked.z, trRes.npcWrecked.vx, trRes.npcWrecked.vz, trRes.npcWrecked.color);
        audio.playImpactThud();
      }
      if (ev.playerWrecked || trRes.playerWrecked) {
        wreckSlowMoTimer = 0.65;
        if (engine.spawnWreckExplosion) {
          engine.spawnWreckExplosion(player.x, player.y + 0.7, player.z, player.vx, player.vz, selectedLivery);
        }
        audio.playImpactThud();
        if (wreckBanner) wreckBanner.classList.remove("hidden");
      }
      if (ev.wreckRecovered) {
        wreckSlowMoTimer = 0;
        engine.snapCamera(player, camMode);
        if (wreckBanner) wreckBanner.classList.add("hidden");
      }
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

      // Arena Boost Pads & Target Smash audio/VFX
      if (ev.boostPadHit) {
        audio.playLaunchPop();
        engine.spawnBurst(player.x, player.y + 0.3, player.z, [0.13, 0.82, 0.93], 18);
      }
      if (ev.arenaTargetHit) {
        audio.playBoardSmash();
        engine.spawnBurst(ev.arenaTargetHit.x, ev.arenaTargetHit.y, ev.arenaTargetHit.z, [0.98, 0.62, 0.14], 24);
        showProfileToast("TARGET SMASHED", `+${ev.arenaTargetHit.points} ARENA PTS`);
      }

      // Session 9 — Live Career Mode Rulesets (Classic, Elimination, Knockout, Gate Drift, Infected, Versus)
      if (activeCareerRun && !gridLocked) {
        const cr = activeCareerRun;
        cr.peakSpeedKmh = Math.max(cr.peakSpeedKmh, player.speedKmh || 0);
        if (player.drifting && (player.speedKmh || 0) > 45) {
          cr.driftMeters += ((player.speedKmh || 0) / 3.6) * dt;
        }
        if (ev.playerWrecked) cr.wrecks += 1;
        if (player.nitroActive && !cr.wasNitroActive) {
          cr.nitroBursts += 1;
        }
        cr.wasNitroActive = Boolean(player.nitroActive);

        // Knockout mode: shunt / boost-pass rivals at close range to score Knockouts
        if (cr.mode === "knockout" && rivals.length > 0) {
          const nowMs = performance.now();
          for (let ri = 0; ri < rivals.length; ri++) {
            const rv = rivals[ri];
            const dx = rv.x - player.x;
            const dz = rv.z - player.z;
            const distSq = dx * dx + dz * dz;
            const prevCd = cr.koCooldowns.get(ri) || 0;
            if (distSq < 22 && nowMs - prevCd > 5000 && ((player.speedKmh || 0) > 130 || player.nitroActive)) {
              cr.koCooldowns.set(ri, nowMs);
              cr.knockouts += 1;
              audio.playEliminatorKnockout();
              engine.spawnCollisionSparks(rv.x, rv.y + 0.6, rv.z, 18);
              showProfileToast("RIVAL KNOCKOUT!", `KNOCKOUTS: ${cr.knockouts} / ${cr.event.koTarget}`);
            }
          }
        }

        // Infected mode: bio-overdrive surge + countdown extended by rival passes & checkpoints
        if (cr.mode === "infected") {
          cr.infectedTimer = Math.max(0, cr.infectedTimer - dt);
          player.nitro = Math.min(100, (player.nitro || 0) + dt * 14);
          for (let ri = 0; ri < rivals.length; ri++) {
            const rv = rivals[ri];
            const dx = rv.x - player.x;
            const dz = rv.z - player.z;
            if (dx * dx + dz * dz < 36 && !cr.passedRivals.has(ri)) {
              cr.passedRivals.add(ri);
              cr.infectedTags += 1;
              cr.infectedTimer = Math.min(35, cr.infectedTimer + 5.0);
              audio.playSpeedTrapChime();
              showProfileToast("INFECTED TAG!", `+5.0s OVERDRIVE · ${cr.infectedTags} TAGS`);
            }
          }
          if (cr.infectedTimer <= 0) {
            const standing = computeLiveStanding(remotes);
            const res = completeCareerEvent(cr.event, {
              finished: true,
              timedOut: true,
              position: standing.pos,
              wrecks: cr.wrecks,
              peakSpeedKmh: cr.peakSpeedKmh,
              infectedTags: cr.infectedTags,
            });
            activeCareerRun = null;
            lastPodiumPayload = {
              title: `${cr.event.title} · TIME EXPIRED`,
              subtitle: `${"★".repeat(res.stars)}${"☆".repeat(5 - res.stars)} · +${res.creditsAwarded.toLocaleString()} C`,
              stat1Label: "STARS EARNED",
              stat1Val: `${res.stars} / 5 ★`,
              stat2Label: "TAGS",
              stat2Val: String(cr.infectedTags),
              stat3Label: "POSITION",
              stat3Val: `P${standing.pos} / ${standing.total}`,
              metricHead: "STATUS",
              rows: standing.sorted.slice(0, 6).map((e, idx) => ({
                name: e.name,
                vehicle: e.kind === "player" ? player.spec.name : "Rival",
                metric: idx === 0 ? "LEADER" : `P${idx + 1}`,
                isPlayer: e.kind === "player",
              })),
            };
            setMode("gameover");
          }
        }

        // Update lightweight Career HUD objective pill
        const nowHud = performance.now();
        if (activeCareerRun && nowHud - cr.lastHudUpdateMs > 180) {
          cr.lastHudUpdateMs = nowHud;
          const hudCareerObjEl = document.getElementById("hud-career-obj");
          if (hudCareerObjEl) {
            if (cr.mode === "knockout") {
              hudCareerObjEl.textContent = `KO: ${cr.knockouts} / ${cr.event.koTarget} · NITRO: ${cr.nitroBursts}`;
            } else if (cr.mode === "infected") {
              hudCareerObjEl.textContent = `SURGE: ${cr.infectedTimer.toFixed(1)}s · TAGS: ${cr.infectedTags}`;
            } else if (cr.mode === "elimination" && mpElim && mpElim.active) {
              const remS = Math.max(0, (mpElim.nextElimMs - Date.now()) / 1000);
              hudCareerObjEl.textContent = `DROP IN ${remS.toFixed(1)}s · ${mpElim.aliveCount} LEFT`;
            } else if (cr.mode === "versus") {
              hudCareerObjEl.textContent = `1v1 BOSS DUEL · PEAK ${Math.round(cr.peakSpeedKmh)} KM/H`;
            } else if (cr.mode === "gate-drift" && driftTrial) {
              hudCareerObjEl.textContent = `DRIFT: ${Math.round(driftTrial.bankedScore || 0).toLocaleString()} / ${cr.event.driftTarget3.toLocaleString()}`;
            } else {
              hudCareerObjEl.textContent = `DRIFT: ${Math.round(cr.driftMeters)}m / ${cr.event.driftMetersTarget}m`;
            }
          }
        }
      }

      // Step Circuit / Sprint Checkpoint Race Session
      if (raceSession && raceSession.active && !gridLocked) {
        const rEv = window.ApexPhysics.stepRaceSession(raceSession, player, rivals, track, dt, remotes);
        if (rEv.recoveredMissedCp) {
          engine.snapCamera(player, camMode);
          showProfileToast("MISSED CHECKPOINT", "AUTO-RECOVERED TO LAST CHECKPOINT · 3.0s GHOST");
        } else if (rEv.checkpointHit) {
          audio.playSpeedTrapChime();
          if (activeCareerRun && activeCareerRun.mode === "infected") {
            activeCareerRun.infectedTimer = Math.min(35, activeCareerRun.infectedTimer + 6.0);
          }
        }
        if (rEv.finished) {
          const standing = computeLiveStanding(remotes);
          const pos = standing.pos;
          const isMpSession = Boolean(activeSessionKind === "mp" || (net && typeof net.isInRoom === "function" && net.isInRoom()));
          const driftPts = Math.round(Math.max(player.skillScore || 0, player.bestDriftZone || 0));
          const rows = buildPodiumStandingsRows(standing, raceSession.finishTimeSec);

          if (activeCareerRun) {
            const crRun = activeCareerRun;
            activeCareerRun = null;
            const res = completeCareerEvent(crRun.event, {
              finished: true,
              timedOut: false,
              position: pos,
              wrecks: crRun.wrecks,
              peakSpeedKmh: crRun.peakSpeedKmh,
              driftMeters: crRun.driftMeters,
              knockouts: crRun.knockouts,
              nitroBursts: crRun.nitroBursts,
              infectedTags: crRun.infectedTags,
              bossGapSec: pos === 1 ? 0 : 1.5,
            });
            lastPodiumPayload = {
              title: `${crRun.event.title} · ${crRun.event.modeLabel}`,
              isMultiplayer: false,
              subtitle: `${"★".repeat(res.stars)}${"☆".repeat(5 - res.stars)} (${res.stars}/5) · +${res.creditsAwarded.toLocaleString()} C${res.tokensAwarded > 0 ? ` · +${res.tokensAwarded} T` : ""}`,
              stat1Label: "CAREER STARS",
              stat1Val: `${res.stars} / 5 ★`,
              stat2Label: "FINISH TIME",
              stat2Val: formatRaceTime(raceSession.finishTimeSec),
              stat3Label: "POSITION",
              stat3Val: `P${pos} / ${standing.total}`,
              metricHead: "FINISH / GAP",
              rows,
            };
          } else {
            const rewards = window.ApexNet.calculatePodiumRewards({
              rank: pos,
              totalRacers: standing.total,
              isMultiplayer: isMpSession,
              driftScore: driftPts,
              currentLevel: Math.max(0, Number(profile.level) || 0),
              currentXp: Math.max(0, Number(profile.xp) || 0),
              laps: raceSession.totalLaps || player.maxLaps || 3,
            });
            profile.racesFinished = (profile.racesFinished || 0) + 1;
            awardProgress(rewards.totalXp, rewards.totalCredits, null, rewards.rareTokens);
            const titleBanner = pos === 1
              ? "1ST PLACE VICTORY"
              : pos === 2
                ? "2ND PLACE PODIUM"
                : pos === 3
                  ? "3RD PLACE PODIUM"
                  : (raceSession.kind === "sprint" ? "SPRINT FINISH" : "CIRCUIT FINISH");
            lastPodiumPayload = {
              title: titleBanner,
              isMultiplayer: isMpSession,
              subtitle: `Finished P${pos} / ${standing.total} · ${track.name} · +${rewards.totalCredits.toLocaleString()} C${rewards.rareTokens > 0 ? ` · +${rewards.rareTokens} T` : ""}`,
              stat1Label: "FINISH TIME",
              stat1Val: formatRaceTime(raceSession.finishTimeSec),
              stat2Label: "BEST LAP",
              stat2Val: player.bestLapSec > 0 ? formatRaceTime(player.bestLapSec) : formatRaceTime(raceSession.finishTimeSec),
              stat3Label: "DRIFT / SKILL",
              stat3Val: driftPts.toLocaleString(),
              metricHead: "FINISH / GAP",
              rows,
              rewards,
            };
          }
          setMode("gameover");
        }
      }

      // Step Drift Trial Session (1x-5x Multiplier, Clean Banking, Wall/Spinout Reset)
      if (driftTrial && driftTrial.active && !gridLocked) {
        const dEv = window.ApexPhysics.stepDriftTrialSession(driftTrial, player, ev, dt, rivals);
        if (dEv.bankedDelta > 0) {
          audio.playSpeedZoneComplete();
          showProfileToast("DRIFT BANKED", `+${dEv.bankedDelta.toLocaleString()} PTS`);
        } else if (dEv.comboBroken) {
          audio.playImpactThud();
        }
        if (dEv.finished) {
          const finalPts = Math.round(driftTrial.bankedScore);
          profile.bestDriftZone = Math.max(profile.bestDriftZone || 0, finalPts);
          audio.playDriftZoneFanfare();
          const myCallsign = (document.getElementById("input-callsign")?.value || "YOU").trim() || "YOU";
          const rows = [
            { name: myCallsign, vehicle: player.spec.name, score: finalPts, isPlayer: true },
            { name: "KENJI [AI]", vehicle: "Touge RX-7", score: 10500, isPlayer: false },
            { name: "SORA [AI]", vehicle: "Valkyrie GT", score: 7400, isPlayer: false },
            { name: "MARCO [AI]", vehicle: "Apex V10", score: 4800, isPlayer: false },
          ].sort((a, b) => b.score - a.score).map((r) => ({
            name: r.name,
            vehicle: r.vehicle,
            metric: `${r.score.toLocaleString()} PTS`,
            isPlayer: r.isPlayer,
          }));

          if (activeCareerRun) {
            const crRun = activeCareerRun;
            activeCareerRun = null;
            const res = completeCareerEvent(crRun.event, {
              finished: true,
              driftScore: finalPts,
              peakSpeedKmh: crRun.peakSpeedKmh,
              wrecks: crRun.wrecks,
            });
            lastPodiumPayload = {
              title: `${crRun.event.title} · GATE DRIFT`,
              subtitle: `${"★".repeat(res.stars)}${"☆".repeat(5 - res.stars)} (${res.stars}/5) · +${res.creditsAwarded.toLocaleString()} C${res.tokensAwarded > 0 ? ` · +${res.tokensAwarded} T` : ""}`,
              stat1Label: "DRIFT SCORE",
              stat1Val: `${finalPts.toLocaleString()} PTS`,
              stat2Label: "PEAK COMBO",
              stat2Val: `${(driftTrial.bestCombo || 1).toFixed(1)}x`,
              stat3Label: "CAREER STARS",
              stat3Val: `${res.stars} / 5 ★`,
              metricHead: "DRIFT PTS",
              rows,
            };
          } else {
            const stars = finalPts >= 12000 ? 3 : finalPts >= 6500 ? 2 : finalPts >= 3000 ? 1 : 0;
            const rewardCr = 2000 + stars * 1600;
            const rewardXp = 500 + stars * 400;
            awardProgress(rewardXp, rewardCr);
            lastPodiumPayload = {
              title: "DRIFT TRIAL PODIUM",
              subtitle: `TIER ${stars}/3 · ${finalPts.toLocaleString()} PTS · +${rewardCr.toLocaleString()} CR`,
              stat1Label: "DRIFT SCORE",
              stat1Val: `${finalPts.toLocaleString()} PTS`,
              stat2Label: "PEAK COMBO",
              stat2Val: `${(driftTrial.bestCombo || 1).toFixed(1)}x`,
              stat3Label: "RATING",
              stat3Val: `TIER ${stars}/3`,
              metricHead: "DRIFT PTS",
              rows,
            };
          }
          setMode("gameover");
        }
      }

      // Step Arena Showdown Session (KOTH Crown Zone + Targets + Leaderboard)
      if (arenaSession && arenaSession.active && !gridLocked) {
        const myCallsign = (document.getElementById("input-callsign")?.value || "YOU").trim() || "YOU";
        const aEv = window.ApexPhysics.stepArenaSession(arenaSession, player, track, ev, dt, remotes, myCallsign);
        if (aEv.finished) {
          const myRank = arenaSession.leaderboard.findIndex((e) => e.isPlayer) + 1;
          const cr = myRank === 1 ? 8000 : myRank === 2 ? 5000 : 3000;
          const xp = myRank === 1 ? 1800 : myRank === 2 ? 1200 : 800;
          audio.playLevelUpFanfare();
          awardProgress(xp, cr);
          const rows = arenaSession.leaderboard.slice(0, 6).map((e) => ({
            name: e.name,
            vehicle: e.isPlayer ? player.spec.name : "Arena Spec",
            metric: `${Math.round(e.score).toLocaleString()} PTS`,
            isPlayer: Boolean(e.isPlayer),
          }));
          lastPodiumPayload = {
            title: "ARENA SHOWDOWN PODIUM",
            subtitle: `Rank #${myRank} · ${Math.round(player.arenaScore || 0).toLocaleString()} PTS · +${cr.toLocaleString()} CR`,
            stat1Label: "ARENA SCORE",
            stat1Val: `${Math.round(player.arenaScore || 0).toLocaleString()} PTS`,
            stat2Label: "TARGETS HIT",
            stat2Val: String(player.arenaTargetsHit || 0),
            stat3Label: "FINAL RANK",
            stat3Val: `#${myRank} / ${arenaSession.leaderboard.length}`,
            metricHead: "ARENA PTS",
            rows,
          };
          setMode("gameover");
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
            if (activeCareerRun && activeCareerRun.mode === "elimination") {
              const crRun = activeCareerRun;
              activeCareerRun = null;
              const res = completeCareerEvent(crRun.event, {
                finished: true,
                timedOut: mpElim.round <= 1,
                position: standing.total,
                wrecks: crRun.wrecks,
                peakSpeedKmh: crRun.peakSpeedKmh,
              });
              customFinishSubtitle = `Eliminated P${standing.total} · ${"★".repeat(res.stars)}${"☆".repeat(5 - res.stars)} · +${res.creditsAwarded.toLocaleString()} C`;
            } else {
              customFinishSubtitle = `Eliminated in P${standing.total} / ${mpElim.totalRacers} · ${track.name}`;
            }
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
              if (activeCareerRun && activeCareerRun.mode === "elimination") {
                const crRun = activeCareerRun;
                activeCareerRun = null;
                const res = completeCareerEvent(crRun.event, {
                  finished: true,
                  timedOut: false,
                  position: 1,
                  wrecks: crRun.wrecks,
                  peakSpeedKmh: crRun.peakSpeedKmh,
                });
                customFinishSubtitle = `${crRun.event.title} · ${"★".repeat(res.stars)}${"☆".repeat(5 - res.stars)} · +${res.creditsAwarded.toLocaleString()} C${res.tokensAwarded > 0 ? ` · +${res.tokensAwarded} T` : ""}`;
              } else {
                customFinishSubtitle = `Elimination Champion · Last Racer Standing · ${track.name}`;
              }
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
      if (mode === "playing") {
        syncPlayerRosterAudioProfile(selectedRosterCarId);
        audio.update(player, input.throttle, weather);
      }

      netAccum += dt;
      if (netAccum >= (1 / 30)) {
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

    populateRenderState(remotes, ghostPose, simActive ? Math.max(0, Math.min(1, physAccum / FIXED_DT)) : 1.0);
    engine.render(_renderState, dt);

    hudAccum += dt;
    if (simActive && hudAccum >= 0.05) {
      hudAccum = 0;
      updateHud(remotes, ghostPose);
    }
    } catch (loopErr) {
      console.error("Game loop error:", loopErr);
    } finally {
      scheduleNext();
    }
  }

  window.__APEX_TEST__ = {
    getMode: () => mode,
    getTrackKey: () => (track ? track.key : ""),
    getRenderStats: () => (engine && typeof engine.getRenderStats === "function" ? engine.getRenderStats() : null),
    getMemoryInfo: () => (engine && typeof engine.getMemoryInfo === "function" ? engine.getMemoryInfo() : null),
    isVisibilityPaused: () => visibilityPaused,
    getAudioProfile: () => (player && player.spec ? player.spec.audioProfile : ""),
    resetSaveDataForTest: () => performFullSaveDataReset(),
    setTestFreeze: (flag) => {
      const next = Boolean(flag);
      const wasFrozen = testFreezeLoop;
      testFreezeLoop = next;
      if (wasFrozen && !next && !visibilityPaused) scheduleNext();
      return testFreezeLoop;
    },
    getProfile: () => profile,
    getStanding: () => computeLiveStanding(net.getInterpolatedRemotes()),
    getPlayerState: () => (player ? {
      x: player.x,
      y: player.y,
      z: player.z,
      speedKmh: player.speedKmh,
      progress: player.progress,
      inTunnel: Boolean(player.inTunnel),
      onBridge: Boolean(player.onBridge),
      activeBranchId: player.activeBranchId || null,
    } : null),
    teleportToProgress: (u, branchId = null, speedMps = 46) => {
      if (!track || !player) return false;
      let s = null;
      if (branchId && track.shortcutMap && track.shortcutMap[branchId]) {
        const sc = track.shortcutMap[branchId];
        const idx = Math.max(0, Math.min(sc.samples.length - 1, Math.round(u * (sc.samples.length - 1))));
        s = sc.samples[idx];
        player.activeBranchId = branchId;
      } else {
        s = track.sampleAtProgress(((u % 1) + 1) % 1);
        player.activeBranchId = null;
      }
      if (!s) return false;
      player.x = s.x;
      player.y = s.y;
      player.z = s.z;
      player.prevX = s.x;
      player.prevY = s.y;
      player.prevZ = s.z;
      player.yaw = Math.atan2(s.tx, s.tz);
      const hy = player.yaw * 0.5;
      const qy = Math.sin(hy);
      const qw = Math.cos(hy);
      if (Array.isArray(player.quat)) {
        player.quat[0] = 0; player.quat[1] = qy; player.quat[2] = 0; player.quat[3] = qw;
      }
      if (Array.isArray(player.prevQuat)) {
        player.prevQuat[0] = 0; player.prevQuat[1] = qy; player.prevQuat[2] = 0; player.prevQuat[3] = qw;
      }
      player.vx = s.tx * speedMps;
      player.vz = s.tz * speedMps;
      player.speedKmh = speedMps * 3.6;
      player.inTunnel = Boolean(track.projectPoint(s.x, s.z, s.y, player.activeBranchId).inTunnel);
      engine.snapCamera(player, camMode);
      populateRenderState(net.getInterpolatedRemotes(), null, 1.0);
      engine.render(_renderState, 0.016);
      return true;
    },
    switchCircuit: (circuitKey) => {
      if (!worldModel.circuits || !worldModel.circuits[circuitKey]) return false;
      switchCircuit(circuitKey, false);
      return true;
    },
    startRaceForTest: (circuitKey, opts = {}) => {
      if (circuitKey && worldModel.circuits && worldModel.circuits[circuitKey]) {
        switchCircuit(circuitKey, false);
      }
      if (opts && opts.career) {
        const careerList = window.ApexCareer && typeof window.ApexCareer.getAllEvents === "function"
          ? window.ApexCareer.getAllEvents()
          : [];
        const matchEv = careerList.find((e) => e.circuit === (circuitKey || selectedCircuit)) || careerList[0] || {
          id: "career-test",
          circuit: circuitKey || selectedCircuit,
          mode: "classic",
          modeLabel: "CLASSIC RACE",
          eventCode: "S1-01",
          title: "CAREER TEST",
          location: "CIRCUIT",
          laps: 2,
          seasonNum: 1,
        };
        pendingCareerEvent = matchEv;
        launchSinglePlayerMode("race");
      } else if (opts && (opts.multiplayer || opts.sessionKind === "mp")) {
        pendingCareerEvent = null;
        activeCareerRun = null;
        activeSessionKind = "mp";
        activeMpMode = "custom_race";
        document.body.dataset.gameMode = "mp-custom_race";
        restartGrid();
        setMode("playing");
      } else {
        pendingCareerEvent = null;
        activeCareerRun = null;
        launchSinglePlayerMode((opts && opts.mode) || "race");
      }
      if (typeof beginCountdown === "function") beginCountdown(0);
      return { trackKey: track ? track.key : "", mode, career: Boolean(activeCareerRun), sessionKind: activeSessionKind };
    },
    getRivalTags: () => rivalTagPool.map((t) => ({
      visible: t.visible,
      pos: t.lastPos,
      name: t.lastName,
      lvl: t.lastLvl,
      carClass: t.lastClass,
      dist: t.lastDist,
      opacity: t.el.style.opacity,
      isCareerBot: t.el.classList.contains("is-career-bot"),
      isMpNameOnly: t.el.classList.contains("is-mp-name-only"),
      showPos: !(t.posEl && t.posEl.classList.contains("hidden")),
      showClass: !(t.classEl && t.classEl.classList.contains("hidden")),
      showLvl: !(t.lvlEl && t.lvlEl.classList.contains("hidden")),
      showDist: !(t.distEl && t.distEl.classList.contains("hidden")),
    })),
    triggerMpPodium: (rank = 1, driftScore = 4200) => {
      if (!rivals || rivals.length === 0) {
        restartGrid();
      }
      activeSessionKind = "mp";
      player.raceTime = 84.365;
      player.bestLapSec = 27.412;
      player.skillScore = driftScore;
      const standing = computeLiveStanding(net.getInterpolatedRemotes());
      if (standing && Array.isArray(standing.sorted)) {
        const pIdx = standing.sorted.findIndex((e) => e.isPlayer || e.kind === "player");
        if (pIdx >= 0) {
          const [pEntry] = standing.sorted.splice(pIdx, 1);
          const targetIdx = Math.max(0, Math.min(standing.sorted.length, (Number(rank) || 1) - 1));
          standing.sorted.splice(targetIdx, 0, pEntry);
          standing.sorted.forEach((e, i) => {
            e.rank = i + 1;
            e.gapToLeaderSec = i * 1.18;
          });
          standing.pos = targetIdx + 1;
        }
      }
      const totalRacers = Math.max(8, standing.total);
      const rewards = window.ApexNet.calculatePodiumRewards({
        rank,
        totalRacers,
        isMultiplayer: true,
        driftScore,
        currentLevel: Math.max(0, Number(profile.level) || 0),
        currentXp: Math.max(0, Number(profile.xp) || 0),
        laps: 3,
      });
      awardProgress(rewards.totalXp, rewards.totalCredits, null, rewards.rareTokens);
      const rows = buildPodiumStandingsRows(standing, player.raceTime);
      lastPodiumPayload = {
        title: rank === 1 ? "1ST PLACE VICTORY" : rank === 2 ? "2ND PLACE PODIUM" : "3RD PLACE PODIUM",
        isMultiplayer: true,
        subtitle: `Finished P${rank} / ${totalRacers} · ${track.name} · +${rewards.totalCredits.toLocaleString()} C · +${rewards.rareTokens} T`,
        stat1Label: "FINISH TIME",
        stat1Val: formatRaceTime(player.raceTime),
        stat2Label: "BEST LAP",
        stat2Val: formatRaceTime(player.bestLapSec),
        stat3Label: "DRIFT / SKILL",
        stat3Val: driftScore.toLocaleString(),
        metricHead: "FINISH / GAP",
        rows,
        rewards,
      };
      setMode("gameover");
      return rewards;
    },
  };

  requestAnimationFrame(loop);

  } catch (bootErr) {
    console.error("Apex Horizon boot failed:", bootErr);
    const errBox = document.createElement("div");
    errBox.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(7,20,44,0.94);color:#fff;font-family:sans-serif;padding:24px;text-align:center;";
    errBox.innerHTML = `<div style="max-width:420px;padding:22px;border-radius:12px;background:rgba(12,34,68,0.92);border:1px solid rgba(56,189,248,0.45);box-shadow:0 16px 40px rgba(0,0,0,0.5);"><h2 style="margin:0 0 8px;font-size:20px;letter-spacing:0.06em;">FAILED TO INITIALIZE</h2><p style="margin:0 0 16px;font-size:13px;color:#cbd5e1;line-height:1.45;">${String(bootErr && bootErr.message ? bootErr.message : "Graphics or asset loading error")}</p><button type="button" onclick="location.reload()" style="padding:10px 22px;border-radius:8px;border:1px solid #7dd3fc;background:linear-gradient(180deg,#1ea8ff,#0066cc);color:#fff;font-weight:700;cursor:pointer;">RETRY</button></div>`;
    document.body.appendChild(errBox);
  }
})();
