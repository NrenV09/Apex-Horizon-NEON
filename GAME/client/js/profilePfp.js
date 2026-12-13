// Apex Horizon — Offline Motorsport Helmet PFP Catalog, Level-0 Progression & Dual-Currency (Credits + Rare Tokens) Helpers
// Zero 3D human avatars: player identity uses bundled motorsport helmet PFPs, editable callsign, and Level 0+ progression.

export const PROFILE_SCHEMA_VERSION = 2;

export const DEFAULT_UI_SETTINGS = Object.freeze({
  controlScheme: "tap",
  steerSensitivity: 75,
  autoAccel: true,
  horizonTilt: true,
  units: "kmh",
  motionBlur: true,
  cameraView: 0,
  musicVolume: 85,
  sfxVolume: 90,
  voiceChat: false,
});

export function sanitizeUiSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const scheme = src.controlScheme === "tilt" || src.controlScheme === "wheel" || src.controlScheme === "tap"
    ? src.controlScheme
    : DEFAULT_UI_SETTINGS.controlScheme;
  const sensRaw = Number(src.steerSensitivity);
  const steerSensitivity = Number.isFinite(sensRaw)
    ? Math.max(25, Math.min(100, Math.round(sensRaw / 5) * 5))
    : DEFAULT_UI_SETTINGS.steerSensitivity;
  const camRaw = Number(src.cameraView);
  const cameraView = Number.isFinite(camRaw)
    ? Math.max(0, Math.min(3, Math.floor(camRaw)))
    : DEFAULT_UI_SETTINGS.cameraView;
  const musRaw = Number(src.musicVolume);
  const musicVolume = Number.isFinite(musRaw)
    ? Math.max(0, Math.min(100, Math.round(musRaw)))
    : DEFAULT_UI_SETTINGS.musicVolume;
  const sfxRaw = Number(src.sfxVolume);
  const sfxVolume = Number.isFinite(sfxRaw)
    ? Math.max(0, Math.min(100, Math.round(sfxRaw)))
    : DEFAULT_UI_SETTINGS.sfxVolume;
  return {
    controlScheme: scheme,
    steerSensitivity,
    autoAccel: typeof src.autoAccel === "boolean" ? src.autoAccel : DEFAULT_UI_SETTINGS.autoAccel,
    horizonTilt: typeof src.horizonTilt === "boolean" ? src.horizonTilt : DEFAULT_UI_SETTINGS.horizonTilt,
    units: src.units === "mph" ? "mph" : "kmh",
    motionBlur: typeof src.motionBlur === "boolean" ? src.motionBlur : DEFAULT_UI_SETTINGS.motionBlur,
    cameraView,
    musicVolume,
    sfxVolume,
    voiceChat: typeof src.voiceChat === "boolean" ? src.voiceChat : DEFAULT_UI_SETTINGS.voiceChat,
  };
}

export const MOTORSPORT_PFPS = Object.freeze([
  Object.freeze({
    id: "apex-cyan",
    name: "CARBON ICE",
    tag: "APEX PRO",
    shell: "#1b2838",
    shellHighlight: "#38516e",
    stripe: "#22d3ee",
    visor: "#06b6d4",
    visorGlint: "#cffafe",
    trim: "#0ea5e9",
  }),
  Object.freeze({
    id: "crimson-gt",
    name: "CRIMSON AERO",
    tag: "GT SPEC",
    shell: "#991b1b",
    shellHighlight: "#ef4444",
    stripe: "#f8fafc",
    visor: "#0f172a",
    visorGlint: "#fda4af",
    trim: "#e11d48",
  }),
  Object.freeze({
    id: "cobalt-pro",
    name: "COBALT PRO",
    tag: "FORMULA",
    shell: "#1d4ed8",
    shellHighlight: "#60a5fa",
    stripe: "#e0f2fe",
    visor: "#0c192c",
    visorGlint: "#93c5fd",
    trim: "#38bdf8",
  }),
  Object.freeze({
    id: "solar-gold",
    name: "SOLAR GOLD",
    tag: "CHAMPION",
    shell: "#1f242d",
    shellHighlight: "#4b5563",
    stripe: "#f59e0b",
    visor: "#b45309",
    visorGlint: "#fde68a",
    trim: "#fbbf24",
  }),
  Object.freeze({
    id: "phantom-stealth",
    name: "NEON PHANTOM",
    tag: "NIGHT RUSH",
    shell: "#111827",
    shellHighlight: "#334155",
    stripe: "#ec36bd",
    visor: "#1e1b4b",
    visorGlint: "#f5d0fe",
    trim: "#ec36bd",
  }),
  Object.freeze({
    id: "emerald-viper",
    name: "EMERALD APEX",
    tag: "TOUGE",
    shell: "#065f46",
    shellHighlight: "#10b981",
    stripe: "#a7f3d0",
    visor: "#052e16",
    visorGlint: "#6ee7b7",
    trim: "#34d399",
  }),
  Object.freeze({
    id: "sunset-orange",
    name: "SUNSET GT",
    tag: "HYPERCAR",
    shell: "#c2410c",
    shellHighlight: "#fb923c",
    stripe: "#111827",
    visor: "#0f172a",
    visorGlint: "#fed7aa",
    trim: "#f97316",
  }),
  Object.freeze({
    id: "arctic-white",
    name: "ARCTIC FROST",
    tag: "GLACIER",
    shell: "#cbd5e1",
    shellHighlight: "#f8fafc",
    stripe: "#e11d48",
    visor: "#083344",
    visorGlint: "#67e8f9",
    trim: "#22d3ee",
  }),
]);

export function getPfpById(id) {
  const key = String(id || "").trim().toLowerCase();
  return MOTORSPORT_PFPS.find((p) => p.id === key) || MOTORSPORT_PFPS[0];
}

export function renderPfpSvg(id, size = 44) {
  const p = getPfpById(id);
  const s = Math.max(20, Math.min(160, Number(size) || 44));
  const uid = `ah_${p.id.replace(/[^a-z0-9]/g, "")}_${s}`;
  return `
    <svg viewBox="0 0 64 64" width="${s}" height="${s}" class="ah-pfp-svg" aria-hidden="true">
      <defs>
        <linearGradient id="${uid}_bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0b1526" />
          <stop offset="100%" stop-color="#172742" />
        </linearGradient>
        <linearGradient id="${uid}_shell" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${p.shellHighlight}" />
          <stop offset="55%" stop-color="${p.shell}" />
          <stop offset="100%" stop-color="#090e17" />
        </linearGradient>
        <linearGradient id="${uid}_visor" x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stop-color="${p.visor}" />
          <stop offset="52%" stop-color="${p.visorGlint}" stop-opacity="0.72" />
          <stop offset="100%" stop-color="${p.visor}" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="10" fill="url(#${uid}_bg)" stroke="${p.trim}" stroke-width="2" stroke-opacity="0.82" />
      <!-- Helmet Shell -->
      <path d="M13 38 C13 20 22 11 35 11 C47 11 53 19 53 31 C53 38 51 44 48 48 L36 52 L19 50 C15 48 13 43 13 38 Z" fill="url(#${uid}_shell)" stroke="#060911" stroke-width="1.6" />
      <!-- Center Aero Racing Stripe -->
      <path d="M27 12 C31 11 36 11 40 13 L37 22 L25 22 Z" fill="${p.stripe}" fill-opacity="0.92" />
      <!-- Chin Guard Vent -->
      <path d="M23 44 L44 43 L42 49 L25 49 Z" fill="#0b111d" stroke="${p.trim}" stroke-width="1" stroke-opacity="0.7" />
      <line x1="29" y1="46.5" x2="38" y2="46.5" stroke="${p.stripe}" stroke-width="1.5" stroke-linecap="round" />
      <!-- Wraparound Motorsport Visor -->
      <path d="M19 27 C24 23 40 22 49 26 C50 31 49 36 45 38 C37 40 25 39 19 36 C17 33 17 29 19 27 Z" fill="url(#${uid}_visor)" stroke="${p.trim}" stroke-width="1.4" />
      <!-- Sharp Visor Highlight Glint -->
      <path d="M22 28.5 C27 26.2 35 26 42 27.2" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" stroke-opacity="0.78" />
      <!-- Side Visor Pivot Bolt -->
      <circle cx="20.5" cy="33" r="2.2" fill="#e2e8f0" stroke="#0b111d" stroke-width="1" />
    </svg>
  `.trim();
}

export function sanitizeCallsign(raw) {
  const cleaned = String(raw || "")
    .replace(/[^a-zA-Z0-9_\- ]/g, "")
    .trim()
    .slice(0, 18)
    .toUpperCase();
  return cleaned || "APEX_RACER";
}

export function xpForLevel(level) {
  const lv = Math.max(0, Math.floor(Number(level) || 0));
  return 500 + lv * 350;
}

export function createFreshPlayerProfile(isSoftwareGl = false) {
  return {
    profileSchemaVersion: PROFILE_SCHEMA_VERSION,
    callsign: "APEX_RACER",
    pfpId: MOTORSPORT_PFPS[0].id,
    level: 0,
    xp: 0,
    credits: 15000,
    tokens: 0,
    careerStars: 0,
    careerProgress: {
      eventStars: {},
      claimedSweeps: {},
      claimedSeasonRewards: {},
    },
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
    upgrades: { engine: 0, tires: 0, brakes: 0, nitro: 0, stageVersion: 5 },
    underglowUnlocked: true,
    underglowColor: "off",
    wheelspins: 0,
    freeVouchers: 0,
    rareLiveries: [],
    prStuntsCompleted: 0,
    peakSpeedKmh: 0,
    bestSkillBank: 0,
    fastTravels: 0,
    playlistClaimed: {},
    playlistTier1: false,
    playlistTier2: false,
    ownedVehicles: ["dodge-dart-gt"],
    selectedCarId: "dodge-dart-gt",
    carUpgrades: {},
    carCustomizations: {},
    carBodyKits: {},
    carDecals: {},
    barnFindsFound: {},
    transmission: "auto",
    arcadesWon: 0,
    skillPoints: 0,
    masteryPerks: {},
    eliminatorWins: 0,
    skillBankedForSp: 0,
    touchMode: "auto",
    touchSteerStyle: "arrows",
    touchAutoGas: true,
    graphicsQuality: isSoftwareGl ? "low" : "medium",
    uiSettings: { ...DEFAULT_UI_SETTINGS },
    proTune: { finalDrive: 1.0, aeroDownforce: 0.5, tireGripBias: 0.0, rideHeight: 0.0, brakeBias: 1.0 },
    paintStudio: {
      finish: "metallic",
      stripeStyle: "none",
      stripeColor: "#f8fafc",
      rimFinish: "chrome",
      caliperColor: "#e11d48",
      aeroKit: "stock",
      rearWing: true,
      aeroTrimColor: "#00f0ff",
      plateText: "APEX",
    },
  };
}

export function migrateOrNormalizeProfile(parsed, defaults) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ...defaults };
  }
  const rawSchema = parsed.profileSchemaVersion;
  if (rawSchema != null && (!Number.isFinite(Number(rawSchema)) || Number(rawSchema) < 0 || Number(rawSchema) > PROFILE_SCHEMA_VERSION + 10)) {
    return { ...defaults };
  }
  const rawQual = parsed.graphicsQuality;
  const validQual =
    rawQual === "dodo" || rawQual === "low" || rawQual === "medium" || rawQual === "high" || rawQual === "ultra"
      ? rawQual
      : defaults.graphicsQuality;

  // Migrate legacy pre-overhaul saves (which started at LVL 28 / 1,250 Tokens) cleanly to Level 0 + Credits/Tokens economy
  const isLegacySave = Number(parsed.profileSchemaVersion || 0) < PROFILE_SCHEMA_VERSION;
  const parsedOwned = Array.isArray(parsed.ownedVehicles)
    ? parsed.ownedVehicles.filter((id) => typeof id === "string" && id.trim().length > 0)
    : [];
  const mergedOwned = Array.from(new Set([...defaults.ownedVehicles, ...parsedOwned]));
  const callsign = sanitizeCallsign(typeof parsed.callsign === "string" ? parsed.callsign : defaults.callsign);
  const pfp = getPfpById(typeof parsed.pfpId === "string" ? parsed.pfpId : defaults.pfpId);

  if (isLegacySave) {
    return {
      ...defaults,
      callsign,
      pfpId: pfp.id,
      graphicsQuality: validQual,
      transmission: parsed.transmission === "manual" ? "manual" : "auto",
      touchMode: parsed.touchMode === "on" || parsed.touchMode === "off" ? parsed.touchMode : "auto",
      profileSchemaVersion: PROFILE_SCHEMA_VERSION,
    };
  }

  return {
    ...defaults,
    ...parsed,
    profileSchemaVersion: PROFILE_SCHEMA_VERSION,
    callsign,
    pfpId: pfp.id,
    level: Number.isFinite(Number(parsed.level)) ? Math.max(0, Math.floor(Number(parsed.level))) : defaults.level,
    xp: Number.isFinite(Number(parsed.xp)) ? Math.max(0, Math.floor(Number(parsed.xp))) : defaults.xp,
    credits: Number.isFinite(Number(parsed.credits)) && parsed.credits !== null && parsed.credits !== ""
      ? Math.max(0, Math.floor(Number(parsed.credits)))
      : defaults.credits,
    tokens: Number.isFinite(Number(parsed.tokens)) && parsed.tokens !== null && parsed.tokens !== ""
      ? Math.max(0, Math.floor(Number(parsed.tokens)))
      : defaults.tokens,
    careerProgress: (() => {
      const rawCp = parsed.careerProgress && typeof parsed.careerProgress === "object" ? parsed.careerProgress : {};
      const cleanEventStars = {};
      if (rawCp.eventStars && typeof rawCp.eventStars === "object") {
        for (const [k, v] of Object.entries(rawCp.eventStars)) {
          cleanEventStars[k] = Math.max(0, Math.min(5, Math.floor(Number(v) || 0)));
        }
      }
      return {
        eventStars: cleanEventStars,
        claimedSweeps: rawCp.claimedSweeps && typeof rawCp.claimedSweeps === "object" ? { ...rawCp.claimedSweeps } : {},
        claimedSeasonRewards: rawCp.claimedSeasonRewards && typeof rawCp.claimedSeasonRewards === "object" ? { ...rawCp.claimedSeasonRewards } : {},
      };
    })(),
    careerStars: (() => {
      const rawCp = parsed.careerProgress && typeof parsed.careerProgress === "object" ? parsed.careerProgress : null;
      if (rawCp && rawCp.eventStars && typeof rawCp.eventStars === "object") {
        const sum = Object.values(rawCp.eventStars).reduce((acc, v) => acc + Math.max(0, Math.min(5, Math.floor(Number(v) || 0))), 0);
        return Math.max(sum, Math.floor(Number(parsed.careerStars) || 0));
      }
      return Math.max(0, Math.floor(Number(parsed.careerStars) || 0));
    })(),
    unlockedAccolades: { ...(parsed.unlockedAccolades || {}) },
    upgrades: {
      ...defaults.upgrades,
      ...(parsed.upgrades || {}),
    },
    rareLiveries: Array.isArray(parsed.rareLiveries) ? parsed.rareLiveries : [],
    playlistClaimed: { ...(parsed.playlistClaimed || {}) },
    ownedVehicles: mergedOwned,
    selectedCarId: typeof parsed.selectedCarId === "string" && parsed.selectedCarId ? parsed.selectedCarId : defaults.selectedCarId,
    carUpgrades: parsed.carUpgrades && typeof parsed.carUpgrades === "object" ? { ...parsed.carUpgrades } : {},
    carCustomizations: parsed.carCustomizations && typeof parsed.carCustomizations === "object" ? { ...parsed.carCustomizations } : {},
    carBodyKits: parsed.carBodyKits && typeof parsed.carBodyKits === "object" ? { ...parsed.carBodyKits } : {},
    carDecals: parsed.carDecals && typeof parsed.carDecals === "object" ? { ...parsed.carDecals } : {},
    barnFindsFound: { ...(parsed.barnFindsFound || {}) },
    masteryPerks: { ...(parsed.masteryPerks || {}) },
    transmission: parsed.transmission === "manual" ? "manual" : "auto",
    graphicsQuality: validQual,
    uiSettings: sanitizeUiSettings(parsed.uiSettings),
    touchAutoGas: typeof parsed.touchAutoGas === "boolean"
      ? parsed.touchAutoGas
      : sanitizeUiSettings(parsed.uiSettings).autoAccel,
    proTune: {
      ...defaults.proTune,
      ...(parsed.proTune || {}),
    },
    paintStudio: {
      ...defaults.paintStudio,
      ...(parsed.paintStudio || {}),
    },
  };
}

export function applyCurrencyAndXp(profile, { xp = 0, credits = 0, tokens = 0 } = {}) {
  const safeXp = Math.max(0, Math.round(Number(xp) || 0));
  const safeCr = Math.round(Number(credits) || 0);
  const safeTok = Math.round(Number(tokens) || 0);

  profile.level = Math.max(0, Math.floor(Number(profile.level) || 0));
  profile.xp = Math.max(0, (Number(profile.xp) || 0) + safeXp);
  profile.credits = Math.max(0, (Number(profile.credits) || 0) + safeCr);
  profile.tokens = Math.max(0, (Number(profile.tokens) || 0) + safeTok);

  let levelsGained = 0;
  let bonusCredits = 0;
  while (profile.xp >= xpForLevel(profile.level)) {
    profile.xp -= xpForLevel(profile.level);
    profile.level += 1;
    levelsGained += 1;
    bonusCredits += 2500;
    profile.credits += 2500;
  }

  return {
    leveledUp: levelsGained > 0,
    levelsGained,
    bonusCredits,
    level: profile.level,
    xp: profile.xp,
    xpNeeded: xpForLevel(profile.level),
    credits: profile.credits,
    tokens: profile.tokens,
  };
}

export function safeLoadProfileFromStorage(storage, key, isSoftwareGl = false) {
  const defaults = createFreshPlayerProfile(isSoftwareGl);
  if (!storage || typeof storage.getItem !== "function") {
    return { profile: defaults, recovered: false, reason: "no-storage" };
  }
  let raw = null;
  try {
    raw = storage.getItem(key);
  } catch (_err) {
    return { profile: defaults, recovered: true, reason: "storage-read-error" };
  }
  if (!raw) {
    return { profile: defaults, recovered: false, reason: "fresh" };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      try { storage.setItem(key, JSON.stringify(defaults)); } catch (_) {}
      return { profile: defaults, recovered: true, reason: "invalid-root-type" };
    }
    const rawVer = parsed.profileSchemaVersion;
    if (rawVer != null && (!Number.isFinite(Number(rawVer)) || Number(rawVer) < 0 || Number(rawVer) > PROFILE_SCHEMA_VERSION + 10)) {
      try { storage.setItem(key, JSON.stringify(defaults)); } catch (_) {}
      return { profile: defaults, recovered: true, reason: "invalid-schema-version" };
    }
    const migrated = migrateOrNormalizeProfile(parsed, defaults);
    return { profile: migrated, recovered: false, reason: "ok" };
  } catch (_parseErr) {
    try { storage.setItem(key, JSON.stringify(defaults)); } catch (_) {}
    return { profile: defaults, recovered: true, reason: "corrupt-json" };
  }
}

export function resetProfileInStorage(storage, key, isSoftwareGl = false) {
  const fresh = createFreshPlayerProfile(isSoftwareGl);
  if (storage) {
    try {
      if (typeof storage.removeItem === "function") storage.removeItem(key);
      if (typeof storage.setItem === "function") storage.setItem(key, JSON.stringify(fresh));
    } catch (_) {
      // Ignore private-mode / quota errors safely
    }
  }
  return fresh;
}
