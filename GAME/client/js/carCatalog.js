// Apex Horizon — 10-Car Real-World Roster Catalog, Dual-Currency Pricing & Showroom Metadata
// 100% offline procedural thumbnails & manufacturer crests (zero external URLs)

export const DEFAULT_STARTER_CAR_ID = "dodge-dart-gt";

export const CAR_CLASSES = ["ALL", "S", "A", "B", "C", "D"];

export const CAR_ROSTER = [
  {
    id: "dodge-dart-gt",
    make: "DODGE",
    model: "DART GT",
    name: "Dodge Dart GT",
    shortName: "DODGE DART GT",
    carClass: "D",
    classLabel: "CLASS D",
    starTier: 2,
    maxLevel: 5,
    baseRank: 980,
    maxRank: 1260,
    baseSpeedKmh: 205,
    maxSpeedKmh: 245,
    baseAccelSec: 5.4,
    maxAccelSec: 4.15,
    baseHandlingG: 1.06,
    maxHandlingG: 1.24,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 0,
    priceTokens: 0,
    starter: true,
    defaultLivery: "#e11d48",
    accentColor: "#22d3ee",
    bodyStyle: "sport",
    physicsKey: "touge-rx",
    audioProfile: "i4_turbo",
    glbPath: "./assets/models/dodge_dart_gt.glb",
  },
  {
    id: "audi-r8-v10",
    make: "AUDI",
    model: "R8 V10 PLUS",
    name: "Audi R8 V10 Plus",
    shortName: "AUDI R8 V10",
    carClass: "C",
    classLabel: "CLASS C",
    starTier: 3,
    maxLevel: 5,
    baseRank: 1180,
    maxRank: 1450,
    baseSpeedKmh: 250,
    maxSpeedKmh: 295,
    baseAccelSec: 4.4,
    maxAccelSec: 3.35,
    baseHandlingG: 1.15,
    maxHandlingG: 1.32,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 45000,
    priceTokens: 180,
    starter: false,
    defaultLivery: "#38bdf8",
    accentColor: "#f8fafc",
    bodyStyle: "coupe",
    physicsKey: "porsche-911",
    audioProfile: "v10_na",
    glbPath: "./assets/models/audi_r8_v10.glb",
  },
  {
    id: "corvette-c7-z06",
    make: "CHEVROLET",
    model: "CORVETTE C7 Z06",
    name: "Chevrolet Corvette C7 Z06",
    shortName: "CORVETTE C7 Z06",
    carClass: "B",
    classLabel: "CLASS B",
    starTier: 3,
    maxLevel: 5,
    baseRank: 1320,
    maxRank: 1590,
    baseSpeedKmh: 275,
    maxSpeedKmh: 318,
    baseAccelSec: 3.85,
    maxAccelSec: 2.95,
    baseHandlingG: 1.2,
    maxHandlingG: 1.38,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 95000,
    priceTokens: 350,
    starter: false,
    defaultLivery: "#f59e0b",
    accentColor: "#0f172a",
    bodyStyle: "muscle",
    physicsKey: "raiden-rally",
    audioProfile: "v8_sc",
    glbPath: "./assets/models/corvette_c7_z06.glb",
  },
  {
    id: "nissan-gtr-r35",
    make: "NISSAN",
    model: "GT-R (R35) NISMO",
    name: "Nissan GT-R (R35) Nismo",
    shortName: "NISSAN GT-R R35",
    carClass: "A",
    classLabel: "CLASS A",
    starTier: 4,
    maxLevel: 5,
    baseRank: 1490,
    maxRank: 1760,
    baseSpeedKmh: 298,
    maxSpeedKmh: 342,
    baseAccelSec: 3.35,
    maxAccelSec: 2.55,
    baseHandlingG: 1.26,
    maxHandlingG: 1.44,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 180000,
    priceTokens: 620,
    starter: false,
    defaultLivery: "#cbd5e1",
    accentColor: "#e11d48",
    bodyStyle: "gtr",
    physicsKey: "apex-v10",
    audioProfile: "v6_tt",
    glbPath: "./assets/models/nissan_gtr_r35.glb",
  },
  {
    id: "porsche-911-gt3rs",
    make: "PORSCHE",
    model: "911 GT3 RS",
    name: "Porsche 911 GT3 RS",
    shortName: "PORSCHE 911 GT3 RS",
    carClass: "A",
    classLabel: "CLASS A",
    starTier: 4,
    maxLevel: 5,
    baseRank: 1545,
    maxRank: 1810,
    baseSpeedKmh: 282,
    maxSpeedKmh: 325,
    baseAccelSec: 3.2,
    maxAccelSec: 2.42,
    baseHandlingG: 1.32,
    maxHandlingG: 1.5,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 240000,
    priceTokens: 780,
    starter: false,
    defaultLivery: "#10b981",
    accentColor: "#0f172a",
    bodyStyle: "gt3",
    physicsKey: "porsche-911",
    audioProfile: "flat6_gt3",
    glbPath: "./assets/models/porsche_911_gt3_rs.glb",
  },
  {
    id: "mclaren-p1",
    make: "MCLAREN",
    model: "P1",
    name: "McLaren P1",
    shortName: "MCLAREN P1",
    carClass: "S",
    classLabel: "CLASS S",
    starTier: 5,
    maxLevel: 5,
    baseRank: 1640,
    maxRank: 1880,
    baseSpeedKmh: 322,
    maxSpeedKmh: 366,
    baseAccelSec: 2.85,
    maxAccelSec: 2.2,
    baseHandlingG: 1.36,
    maxHandlingG: 1.54,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 420000,
    priceTokens: 1250,
    starter: false,
    defaultLivery: "#f97316",
    accentColor: "#22d3ee",
    bodyStyle: "hyper",
    physicsKey: "valkyrie-gt",
    audioProfile: "v8_hybrid",
    glbPath: "./assets/models/mclaren_p1.glb",
  },
  {
    id: "ferrari-laferrari",
    make: "FERRARI",
    model: "LAFERRARI",
    name: "Ferrari LaFerrari",
    shortName: "LAFERRARI",
    carClass: "S",
    classLabel: "CLASS S",
    starTier: 5,
    maxLevel: 5,
    baseRank: 1685,
    maxRank: 1920,
    baseSpeedKmh: 330,
    maxSpeedKmh: 374,
    baseAccelSec: 2.7,
    maxAccelSec: 2.08,
    baseHandlingG: 1.38,
    maxHandlingG: 1.56,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 560000,
    priceTokens: 1600,
    starter: false,
    defaultLivery: "#dc2626",
    accentColor: "#fbbf24",
    bodyStyle: "hyper",
    physicsKey: "valkyrie-gt",
    audioProfile: "v12_hybrid",
    glbPath: "./assets/models/ferrari_laferrari.glb",
  },
  {
    id: "lamborghini-veneno",
    make: "LAMBORGHINI",
    model: "VENENO",
    name: "Lamborghini Veneno",
    shortName: "LAMBORGHINI VENENO",
    carClass: "S",
    classLabel: "CLASS S",
    starTier: 5,
    maxLevel: 5,
    baseRank: 1720,
    maxRank: 1960,
    baseSpeedKmh: 338,
    maxSpeedKmh: 382,
    baseAccelSec: 2.55,
    maxAccelSec: 1.98,
    baseHandlingG: 1.4,
    maxHandlingG: 1.58,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 750000,
    priceTokens: 2100,
    starter: false,
    defaultLivery: "#2563eb",
    accentColor: "#22d3ee",
    bodyStyle: "wedge",
    physicsKey: "solaris-ev",
    audioProfile: "v12_scream",
    glbPath: "./assets/models/lamborghini_veneno.glb",
  },
  {
    id: "fenyr-supersport",
    make: "W MOTORS",
    model: "FENYR SUPERSPORT",
    name: "W Motors Fenyr SuperSport",
    shortName: "FENYR SUPERSPORT",
    carClass: "S",
    classLabel: "CLASS S",
    starTier: 5,
    maxLevel: 5,
    baseRank: 1770,
    maxRank: 2010,
    baseSpeedKmh: 346,
    maxSpeedKmh: 391,
    baseAccelSec: 2.45,
    maxAccelSec: 1.92,
    baseHandlingG: 1.42,
    maxHandlingG: 1.6,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 920000,
    priceTokens: 2500,
    starter: false,
    defaultLivery: "#94a3b8",
    accentColor: "#ec36bd",
    bodyStyle: "wedge",
    physicsKey: "titan-v12",
    audioProfile: "flat6_tt",
    glbPath: "./assets/models/fenyr_supersport.glb",
  },
  {
    id: "bugatti-bolide",
    make: "BUGATTI",
    model: "BOLIDE",
    name: "Bugatti Bolide",
    shortName: "BUGATTI BOLIDE",
    carClass: "S",
    classLabel: "CLASS S",
    starTier: 5,
    maxLevel: 5,
    baseRank: 1820,
    maxRank: 2080,
    baseSpeedKmh: 355,
    maxSpeedKmh: 400,
    baseAccelSec: 2.35,
    maxAccelSec: 1.85,
    baseHandlingG: 1.45,
    maxHandlingG: 1.64,
    baseNitroKmh: 30,
    maxNitroKmh: 30,
    priceCredits: 1250000,
    priceTokens: 3200,
    starter: false,
    defaultLivery: "#0284c7",
    accentColor: "#22d3ee",
    bodyStyle: "lmp",
    physicsKey: "titan-v12",
    audioProfile: "w16_quad",
    glbPath: "./assets/models/bugatti_bolide.glb",
  },
];

export const SHOWROOM_BODY_KITS = [
  {
    id: "stock",
    name: "FACTORY AERO",
    tag: "OEM SPEC",
    desc: "Factory splitter & balanced rear diffuser",
    aeroDownforce: 0.0,
    rideDrop: 0.0,
    tuning: "balanced",
  },
  {
    id: "gt-track",
    name: "APEX GT3 WING",
    tag: "HIGH DOWNFORCE",
    desc: "Swan-neck carbon wing & wide vented fenders",
    aeroDownforce: 0.25,
    rideDrop: -0.04,
    tuning: "track",
  },
  {
    id: "street-wide",
    name: "NEON WIDEBODY",
    tag: "DRIFT SPEC",
    desc: "Aggressive overfenders & low street skirts",
    aeroDownforce: 0.12,
    rideDrop: -0.06,
    tuning: "drift",
  },
  {
    id: "vmax-tail",
    name: "LONGTAIL VMAX",
    tag: "LOW DRAG",
    desc: "Streamlined rear deck for 280 km/h stability",
    aeroDownforce: -0.1,
    rideDrop: -0.03,
    tuning: "topspeed",
  },
];

export const SHOWROOM_DECALS = [
  { id: "none", name: "CLEAN STUDIO", pattern: "none", accent: "#22d3ee", tag: "FACTORY" },
  { id: "center-stripe", name: "APEX TWIN STRIPE", pattern: "stripe", accent: "#22d3ee", tag: "ICE CYAN" },
  { id: "neon-surge", name: "NEON RUSH PULSE", pattern: "stripe", accent: "#ec36bd", tag: "MAGENTA" },
  { id: "gold-gt", name: "CHAMPIONSHIP GOLD", pattern: "stripe", accent: "#f59e0b", tag: "GT SPEC" },
  { id: "stealth-carbon", name: "CARBON PROTOTYPE", pattern: "carbon", accent: "#94a3b8", tag: "STEALTH" },
];

export const SHOWROOM_IMPORT_PARTS = [
  {
    id: "engine",
    name: "FORGED TWIN-TURBO",
    slot: "POWERTRAIN",
    boostText: "+TOP SPEED",
    costCredits: 2500,
    costTokens: 15,
  },
  {
    id: "tires",
    name: "SEMI-SLICK COMPOUND",
    slot: "CHASSIS",
    boostText: "+HANDLING",
    costCredits: 2200,
    costTokens: 12,
  },
  {
    id: "brakes",
    name: "CARBON-CERAMIC KIT",
    slot: "SUSPENSION",
    boostText: "+ACCELERATION",
    costCredits: 2000,
    costTokens: 12,
  },
  {
    id: "nitro",
    name: "PLASMA DRIFT INJECTOR",
    slot: "NITRO SYSTEM",
    boostText: "+NITRO BOOST",
    costCredits: 2400,
    costTokens: 14,
  },
];

export function getCarById(id) {
  return CAR_ROSTER.find((c) => c.id === id) || CAR_ROSTER[0];
}

export function filterCarsByClass(carClass = "ALL") {
  const clean = String(carClass || "ALL").toUpperCase();
  if (clean === "ALL") return CAR_ROSTER.slice();
  return CAR_ROSTER.filter((c) => c.carClass === clean);
}

export function resolvePhysicsVehicleKey(carId, carModels) {
  const car = getCarById(carId);
  const vehicles = (carModels && carModels.vehicles) || {};
  if (vehicles[car.id]) return car.id;
  if (vehicles[car.physicsKey]) return car.physicsKey;
  const fallback = Object.keys(vehicles)[0];
  return fallback || "porsche-911";
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export const MAX_UPGRADE_STAGE = 5;

export const UPGRADE_CATEGORIES = [
  {
    key: "engine",
    label: "TOP SPEED",
    subtitle: "Twin-Turbo ECU & Final Drive (+70% Vmax)",
    unit: "km/h",
    proStage5Note: "Stage 5 Pro Vmax Calibration",
  },
  {
    key: "brakes",
    label: "ACCELERATION",
    subtitle: "Engine Power, Launch & +30% Vmax",
    unit: "s",
    proStage5Note: "Stage 5 Pro Engine & Launch Mapping",
  },
  {
    key: "tires",
    label: "HANDLING",
    subtitle: "Semi-Slick Compound & Active Suspension",
    unit: "g",
    proStage5Note: "Stage 5 Pro Track Geometry",
  },
  {
    key: "nitro",
    label: "NITRO",
    subtitle: "Flat +30 km/h Plasma Boost & Drift Charge",
    unit: "km/h",
    proStage5Note: "Stage 5 Pro Shockwave Boost",
  },
];

export const GARAGE_PAINT_SWATCHES = [
  { id: "cobalt-blue", name: "Cobalt Blue", hex: "#2563eb" },
  { id: "electric-cyan", name: "Electric Cyan", hex: "#06b6d4" },
  { id: "crimson-red", name: "Crimson Red", hex: "#e11d48" },
  { id: "solar-yellow", name: "Solar Yellow", hex: "#facc15" },
  { id: "matte-stealth-black", name: "Matte Stealth Black", hex: "#111827", suggestedFinish: "matte" },
  { id: "pure-pearl-white", name: "Pure Pearl White", hex: "#f8fafc" },
  { id: "sunset-orange", name: "Sunset Orange", hex: "#f97316" },
];

export const GARAGE_PAINT_FINISHES = [
  { id: "gloss", name: "Gloss Clearcoat", desc: "Deep mirror clearcoat" },
  { id: "metallic", name: "Metallic", desc: "Fine metallic flake" },
  { id: "matte", name: "Matte", desc: "Stealth satin finish" },
];

export const GARAGE_CALIPER_COLORS = [
  { id: "red", name: "Red", hex: "#e11d48" },
  { id: "cyan", name: "Cyan", hex: "#06b6d4" },
  { id: "gold", name: "Gold", hex: "#f59e0b" },
  { id: "lime", name: "Lime", hex: "#84cc16" },
];

export const GARAGE_UNDERGLOW_COLORS = [
  { id: "off", name: "Off", hex: "off" },
  { id: "cyan", name: "Electric Cyan", hex: "#00f0ff" },
  { id: "red", name: "Crimson Red", hex: "#e11d48" },
  { id: "yellow", name: "Solar Yellow", hex: "#facc15" },
  { id: "lime", name: "Lime", hex: "#84cc16" },
  { id: "magenta", name: "Neon Magenta", hex: "#ec4899" },
];

export const GARAGE_RIM_FINISHES = [
  { id: "chrome", name: "Chrome", swatch: "#e2e8f0" },
  { id: "black", name: "Satin Black", swatch: "#181c24" },
  { id: "bronze", name: "Bronze", swatch: "#b87333" },
];

export function getUpgradeStageCost(carOrId, _categoryKey, currentStage) {
  const car = typeof carOrId === "string" ? getCarById(carOrId) : (carOrId || CAR_ROSTER[0]);
  const st = Math.max(0, Math.min(MAX_UPGRADE_STAGE - 1, Math.floor(Number(currentStage) || 0)));
  const classMultMap = { D: 1.0, C: 1.25, B: 1.55, A: 1.9, S: 2.35 };
  const mult = classMultMap[car.carClass] || 1.0;
  const baseCredits = [1000, 2200, 4200, 7200, 12500];
  const baseTokens = [6, 12, 20, 32, 48];
  return {
    nextStage: st + 1,
    credits: Math.round((baseCredits[st] * mult) / 50) * 50,
    tokens: Math.max(5, Math.round(baseTokens[st] * mult)),
    isProStage5: st + 1 === MAX_UPGRADE_STAGE,
  };
}

function isFiveStageUpgradeObject(u) {
  if (!u || typeof u !== "object") return false;
  if (Number(u.stageVersion) === 5 || Number(u.maxStage) === 5) return true;
  return (
    (Number(u.engine) || 0) > 3 ||
    (Number(u.tires) || 0) > 3 ||
    (Number(u.brakes) || 0) > 3 ||
    (Number(u.nitro) || 0) > 3
  );
}

export function computeCarStage(upgrades) {
  const u = upgrades || {};
  const fiveStage = isFiveStageUpgradeObject(u);
  const maxPerTrack = fiveStage ? 5 : 3;
  const maxLevels = maxPerTrack * 4;
  const eng = Math.max(0, Math.min(maxPerTrack, Number(u.engine) || 0));
  const tir = Math.max(0, Math.min(maxPerTrack, Number(u.tires) || 0));
  const brk = Math.max(0, Math.min(maxPerTrack, Number(u.brakes) || 0));
  const nit = Math.max(0, Math.min(maxPerTrack, Number(u.nitro) || 0));
  const totalLevels = eng + tir + brk + nit;
  const progress = clamp01(totalLevels / maxLevels);
  const stage = totalLevels <= 0 ? 0 : Math.min(5, Math.ceil(progress * 5));
  return {
    stage,
    maxStage: 5,
    maxPerTrack,
    totalLevels,
    maxLevels,
    stagePct: Math.round(progress * 100),
  };
}

export function computeCarStats(carOrId, upgrades) {
  const car = typeof carOrId === "string" ? getCarById(carOrId) : (carOrId || CAR_ROSTER[0]);
  const u = upgrades || {};
  const fiveStage = isFiveStageUpgradeObject(u);
  const denom = fiveStage ? 5 : 3;
  const eng = Math.max(0, Math.min(denom, Number(u.engine) || 0)) / denom;
  const tir = Math.max(0, Math.min(denom, Number(u.tires) || 0)) / denom;
  const brk = Math.max(0, Math.min(denom, Number(u.brakes) || 0)) / denom;
  const nit = Math.max(0, Math.min(denom, Number(u.nitro) || 0)) / denom;
  const avg = (eng + tir + brk + nit) * 0.25;

  const topSpeedGain = Math.max(0, (car.maxSpeedKmh || 0) - (car.baseSpeedKmh || 0));
  const topSpeedKmh = Math.min(
    car.maxSpeedKmh,
    Math.round(car.baseSpeedKmh + topSpeedGain * (0.70 * eng + 0.30 * brk))
  );
  const accelFactor = fiveStage ? (brk * 0.78 + eng * 0.22) : (eng * 0.65 + brk * 0.35);
  const accelSec = Number((car.baseAccelSec - (car.baseAccelSec - car.maxAccelSec) * accelFactor).toFixed(2));
  const handlingFactor = fiveStage ? tir : (tir * 0.7 + brk * 0.3);
  const handlingG = Number((car.baseHandlingG + (car.maxHandlingG - car.baseHandlingG) * handlingFactor).toFixed(2));
  const nitroBonusKmh = 30;
  const currentRank = Math.round(car.baseRank + (car.maxRank - car.baseRank) * avg);
  const stageInfo = computeCarStage(u);

  const speedPct = Math.round(clamp01((topSpeedKmh - 170) / 235) * 100);
  const maxSpeedPct = Math.round(clamp01((car.maxSpeedKmh - 170) / 235) * 100);

  const accelPct = Math.round(clamp01((7.2 - accelSec) / 5.4) * 100);
  const maxAccelPct = Math.round(clamp01((7.2 - car.maxAccelSec) / 5.4) * 100);

  const handlingPct = Math.round(clamp01((handlingG - 0.72) / 0.94) * 100);
  const maxHandlingPct = Math.round(clamp01((car.maxHandlingG - 0.72) / 0.94) * 100);

  const nitroPct = Math.round(clamp01((nitroBonusKmh - 6) / 36) * 100);
  const maxNitroPct = Math.round(clamp01((30 - 6) / 36) * 100);

  const rankPct = Math.round(clamp01((currentRank - 850) / (car.maxRank - 850 + 1e-6)) * 100);

  return {
    currentRank,
    maxRank: car.maxRank,
    rankPct,
    topSpeedKmh,
    maxTopSpeedKmh: car.maxSpeedKmh,
    accelSec,
    maxAccelSec: car.maxAccelSec,
    handlingG,
    maxHandlingG: car.maxHandlingG,
    nitroBonusKmh,
    maxNitroBonusKmh: car.maxNitroKmh,
    speedPct,
    maxSpeedPct,
    accelPct,
    maxAccelPct,
    handlingPct,
    maxHandlingPct,
    nitroPct,
    maxNitroPct,
    stage: stageInfo.stage,
    maxStage: stageInfo.maxStage,
    stagePct: stageInfo.stagePct,
    totalLevels: stageInfo.totalLevels,
    maxLevels: stageInfo.maxLevels,
  };
}

export function formatCompactPrice(val) {
  const n = Math.max(0, Math.round(Number(val) || 0));
  if (n >= 1000000) return `${(n / 1000000).toFixed(2).replace(/\.00$/, "")}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

export function renderBrandCrestSvg(carOrId, size = 34) {
  const car = typeof carOrId === "string" ? getCarById(carOrId) : (carOrId || CAR_ROSTER[0]);
  const accent = car.accentColor || "#22d3ee";
  const body = car.defaultLivery || "#0284c7";
  const initials = (car.make || "AH")
    .split(/\s+/)
    .map((w) => w[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return `<svg class="ah-crest-svg" viewBox="0 0 40 44" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true">
    <path d="M20 2 L36 7 L34 25 C33 33 27 39 20 42 C13 39 7 33 6 25 L4 7 Z" fill="#0b1526" stroke="${accent}" stroke-width="2.2" />
    <path d="M20 5.5 L32 9.4 L30.5 24 C29.8 30.2 25.2 35 20 37.8 C14.8 35 10.2 30.2 9.5 24 L8 9.4 Z" fill="${body}" fill-opacity="0.32" stroke="#f8fafc" stroke-opacity="0.35" stroke-width="1" />
    <path d="M10 15 L30 15" stroke="${accent}" stroke-opacity="0.55" stroke-width="1" />
    <text x="20" y="29" text-anchor="middle" font-family="Chakra Petch, sans-serif" font-size="15" font-weight="800" fill="#f8fafc" letter-spacing="0.5">${initials}</text>
  </svg>`;
}

export function renderCarThumbnailSvg(carOrId) {
  const car = typeof carOrId === "string" ? getCarById(carOrId) : (carOrId || CAR_ROSTER[0]);
  const body = car.defaultLivery || "#2563eb";
  const accent = car.accentColor || "#22d3ee";
  const style = car.bodyStyle || "hyper";

  const silhouettes = {
    sport: "M22 62 L32 45 L58 37 L106 37 L134 46 L154 54 L158 63 L144 65 L32 65 Z",
    coupe: "M18 62 L34 45 L62 36 L108 36 L136 47 L157 54 L160 63 L145 65 L28 65 Z",
    muscle: "M18 62 L28 45 L52 38 L104 38 L130 46 L156 51 L159 63 L145 65 L28 65 Z",
    gtr: "M18 62 L26 42 L34 42 L38 47 L62 36 L108 36 L136 47 L158 54 L160 63 L145 65 L28 65 Z",
    gt3: "M16 62 L22 39 L30 39 L33 46 L60 35 L106 35 L134 46 L157 54 L160 63 L145 65 L26 65 Z",
    hyper: "M16 63 L34 45 L64 34 L112 35 L142 48 L161 55 L162 63 L146 65 L25 65 Z",
    wedge: "M14 63 L22 39 L32 45 L68 33 L118 36 L150 49 L164 58 L162 64 L145 65 L24 65 Z",
    lmp: "M14 63 L20 37 L30 44 L66 32 L114 33 L148 48 L164 57 L162 64 L146 65 L24 65 Z",
  };
  const bodyPath = silhouettes[style] || silhouettes.hyper;

  return `<svg class="ah-car-thumb-svg" viewBox="0 0 180 86" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="bg-${car.id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0a1628" />
        <stop offset="55%" stop-color="#11223d" />
        <stop offset="100%" stop-color="#070d18" />
      </linearGradient>
      <linearGradient id="bd-${car.id}" x1="0" y1="0" x2="1" y2="0.4">
        <stop offset="0%" stop-color="${body}" />
        <stop offset="65%" stop-color="${body}" stop-opacity="0.88" />
        <stop offset="100%" stop-color="#0f172a" />
      </linearGradient>
    </defs>
    <rect width="180" height="86" fill="url(#bg-${car.id})" />
    <ellipse cx="90" cy="69" rx="68" ry="8" fill="${accent}" fill-opacity="0.18" />
    <line x1="12" y1="69" x2="168" y2="69" stroke="${accent}" stroke-opacity="0.34" stroke-width="1" />
    <path d="${bodyPath}" fill="url(#bd-${car.id})" stroke="#e2e8f0" stroke-opacity="0.42" stroke-width="1.2" />
    <path d="M58 41 L98 39 L123 48 L56 48 Z" fill="#071120" stroke="${accent}" stroke-opacity="0.52" stroke-width="0.9" />
    <path d="M144 53 L158 55 L154 58 L142 56 Z" fill="#e0f2fe" />
    <path d="M22 52 L32 51 L30 55 L20 55 Z" fill="#fb7185" />
    <circle cx="48" cy="63" r="10.5" fill="#070d16" stroke="#94a3b8" stroke-width="2" />
    <circle cx="48" cy="63" r="5" fill="none" stroke="${accent}" stroke-width="1.4" />
    <circle cx="134" cy="63" r="10.5" fill="#070d16" stroke="#94a3b8" stroke-width="2" />
    <circle cx="134" cy="63" r="5" fill="none" stroke="${accent}" stroke-width="1.4" />
  </svg>`;
}

export const CAREER_SERIES = [
  {
    id: "iceland",
    chapter: "CHAPTER 1",
    name: "ICELAND",
    subtitle: "VOLCANIC GLACIER CIRCUIT",
    circuitKey: "iceland",
    defaultMode: "circuit",
    defaultTod: "dusk",
    recommendedClass: "CLASS D+",
    distanceLabel: "5.0 KM · LAVA BRIDGE & ICE CAVERN",
    rewardCredits: 12000,
    rewardTokens: 15,
    starsEarned: 2,
    starsTotal: 3,
    skyTop: "#081c36",
    skyMid: "#0e4d7a",
    skyLow: "#38bdf8",
    accent: "#67e8f9",
    horizonColor: "#164e63",
  },
  {
    id: "neon-canyon",
    chapter: "CHAPTER 2",
    name: "NEON CANYON & CITY",
    subtitle: "COASTAL METROPOLIS & RED-ROCK GORGE",
    circuitKey: "neon_canyon",
    defaultMode: "circuit",
    defaultTod: "dusk",
    recommendedClass: "CLASS C+",
    distanceLabel: "5.0 KM · BAY BRIDGE & SUBWAY BYPASS",
    rewardCredits: 18500,
    rewardTokens: 25,
    starsEarned: 1,
    starsTotal: 3,
    skyTop: "#0a102b",
    skyMid: "#1e1b4b",
    skyLow: "#00f0ff",
    accent: "#ff0055",
    horizonColor: "#0b1324",
  },
  {
    id: "tokyo-streets",
    chapter: "CHAPTER 3",
    name: "TOKYO EXPRESSWAY",
    subtitle: "SHIBUYA LOOP & SHUTO C1",
    circuitKey: "tokyo",
    defaultMode: "circuit",
    defaultTod: "night",
    recommendedClass: "CLASS B+",
    distanceLabel: "5.0 KM · RAINBOW BRIDGE & YAMATE TUNNEL",
    rewardCredits: 26000,
    rewardTokens: 40,
    starsEarned: 1,
    starsTotal: 3,
    skyTop: "#061024",
    skyMid: "#132952",
    skyLow: "#06b6d4",
    accent: "#ff2a5f",
    horizonColor: "#0b1324",
  },
  {
    id: "nevada-hydro-dam",
    chapter: "CHAPTER 4",
    name: "NEVADA HYDRO-DAM",
    subtitle: "COLORADO ARCH DAM & SOLAR GORGE",
    circuitKey: "nevada",
    defaultMode: "circuit",
    defaultTod: "dusk",
    recommendedClass: "CLASS A+",
    distanceLabel: "5.0 KM · ARCH DAM & SPILLWAY BORE",
    rewardCredits: 32000,
    rewardTokens: 50,
    starsEarned: 0,
    starsTotal: 3,
    skyTop: "#0a1532",
    skyMid: "#3b2342",
    skyLow: "#f59e0b",
    accent: "#fb923c",
    horizonColor: "#181c28",
  },
];

export const DAILY_CHALLENGES = [
  {
    id: "daily-drift-chain",
    tag: "DAILY CHALLENGE",
    title: "DRIFT NITRO CHARGE",
    desc: "Chain continuous drifts on Neon Canyon & Coastal City to charge plasma nitro and claim your bonus payout.",
    circuitKey: "neon_canyon",
    playMode: "drift",
    tod: "night",
    rewardCredits: 8500,
    rewardTokens: 12,
    targetLabel: "DRIFT TRIAL · 90S",
  },
  {
    id: "tle-iceland-cup",
    tag: "TIME-LIMITED EVENT",
    title: "ICELAND GLACIER CUP",
    desc: "Run a 3-lap circuit showcase across volcanic lava bridges and glacier caverns in any garage vehicle.",
    circuitKey: "iceland",
    playMode: "circuit",
    tod: "dusk",
    rewardCredits: 14000,
    rewardTokens: 20,
    targetLabel: "3 LAPS · 8 CARS",
  },
  {
    id: "tle-tokyo-midnight",
    tag: "TIME-LIMITED EVENT",
    title: "TOKYO MIDNIGHT SPRINT",
    desc: "Full-throttle rain-slicked expressway run through Shibuya, Rainbow Bridge, Yamate Tunnel & Daikoku Harbor.",
    circuitKey: "tokyo",
    playMode: "sprint",
    tod: "night",
    rewardCredits: 16500,
    rewardTokens: 25,
    targetLabel: "SPRINT · SHUTO EXPRESSWAY",
  },
  {
    id: "tle-nevada-hydro",
    tag: "TIME-LIMITED EVENT",
    title: "NEVADA SOLAR GORGE RUN",
    desc: "Blaze across the concrete hydro-dam crest, spillway bedrock bore tunnel, steel gorge bridge & solar mirror basin.",
    circuitKey: "nevada",
    playMode: "circuit",
    tod: "dusk",
    rewardCredits: 18500,
    rewardTokens: 28,
    targetLabel: "3 LAPS · HYDRO-DAM",
  },
];

export function renderCareerBannerSvg(item) {
  const s = item || CAREER_SERIES[0];
  return `<svg class="ah-career-banner-svg" viewBox="0 0 320 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="cb-sky-${s.id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${s.skyTop}" />
        <stop offset="60%" stop-color="${s.skyMid}" />
        <stop offset="100%" stop-color="${s.skyLow}" />
      </linearGradient>
    </defs>
    <rect width="320" height="120" fill="url(#cb-sky-${s.id})" />
    <circle cx="252" cy="40" r="22" fill="${s.accent}" fill-opacity="0.22" />
    <circle cx="252" cy="40" r="12" fill="${s.accent}" fill-opacity="0.48" />
    <polygon points="0,84 48,46 106,76 164,38 228,74 282,42 320,68 320,120 0,120" fill="${s.horizonColor}" fill-opacity="0.88" />
    <polygon points="108,120 152,78 176,78 242,120" fill="#091322" />
    <line x1="164" y1="78" x2="174" y2="120" stroke="${s.accent}" stroke-width="2" stroke-dasharray="6 5" />
    <line x1="152" y1="78" x2="108" y2="120" stroke="${s.accent}" stroke-opacity="0.7" stroke-width="1.5" />
    <line x1="176" y1="78" x2="242" y2="120" stroke="${s.accent}" stroke-opacity="0.7" stroke-width="1.5" />
  </svg>`;
}

// ═══════════════════════════════════════════════════════════════════════════
// SESSION 9 — EXACT CAREER MODE (SEASONS 1–6 · 36 EVENTS · 180 STARS · 6 MODES)
// ═══════════════════════════════════════════════════════════════════════════

export const CAREER_TOTAL_STARS = 180;

export const CAREER_MODES = Object.freeze({
  classic: Object.freeze({
    id: "classic",
    label: "CLASSIC",
    shortTag: "CLASSIC",
    color: "#38bdf8",
    playMode: "circuit",
    summary: "Multi-lap circuit showdown against 7 AI rivals. Hold P1, chain clean laps, and unleash drift-charged nitro.",
  }),
  elimination: Object.freeze({
    id: "elimination",
    label: "ELIMINATION",
    shortTag: "ELIM",
    color: "#f43f5e",
    playMode: "circuit",
    summary: "Last-place driver is eliminated every 18 seconds. Stay ahead of the drop zone to be the last car standing.",
  }),
  knockout: Object.freeze({
    id: "knockout",
    label: "KNOCKOUT",
    shortTag: "KO",
    color: "#f97316",
    playMode: "circuit",
    summary: "High-aggression sprint takedowns. Overtake and shunt rival racers with nitro surges before time runs out.",
  }),
  "gate-drift": Object.freeze({
    id: "gate-drift",
    label: "GATE DRIFT",
    shortTag: "DRIFT",
    color: "#ec36bd",
    playMode: "drift",
    summary: "Slide sideways through apex drift sectors to multiply your score and charge plasma nitro cleanly.",
  }),
  infected: Object.freeze({
    id: "infected",
    label: "INFECTED",
    shortTag: "INFECTED",
    color: "#a3e635",
    playMode: "circuit",
    summary: "Bio-hazard overdrive! Drive with permanent boost pressure and pass rivals or checkpoints to extend the infection timer.",
  }),
  versus: Object.freeze({
    id: "versus",
    label: "VERSUS",
    shortTag: "1v1",
    color: "#fbbf24",
    playMode: "sprint",
    summary: "Head-to-head 1v1 boss duel against a Season Ace rival. Beat them across the finish line to claim the crown.",
  }),
});

const BIOME_PALETTES = Object.freeze({
  iceland: {
    name: "ICELAND",
    skyTop: "#06152b",
    skyMid: "#0b3d59",
    skyLow: "#2dd4bf",
    accent: "#38bdf8",
    horizonColor: "#0f2e47",
    roadGlow: "#2dd4bf",
  },
  neon_canyon: {
    name: "NEON CANYON & CITY",
    skyTop: "#0a102b",
    skyMid: "#1e1b4b",
    skyLow: "#00f0ff",
    accent: "#ff0055",
    horizonColor: "#0b1324",
    roadGlow: "#00f0ff",
  },
  tokyo: {
    name: "TOKYO EXPRESSWAY",
    skyTop: "#050d1e",
    skyMid: "#0f2042",
    skyLow: "#00f0ff",
    accent: "#ff2a5f",
    horizonColor: "#0b1324",
    roadGlow: "#00f0ff",
  },
  nevada: {
    name: "NEVADA HYDRO-DAM",
    skyTop: "#0a1532",
    skyMid: "#3b2342",
    skyLow: "#f59e0b",
    accent: "#fb923c",
    horizonColor: "#181c28",
    roadGlow: "#f59e0b",
  },
});

function buildSeasonEvent(seasonNum, idx, cfg) {
  const modeDef = CAREER_MODES[cfg.mode] || CAREER_MODES.classic;
  const biome = BIOME_PALETTES[cfg.circuitKey] || BIOME_PALETTES.iceland;
  const eventId = `s${seasonNum}-e${idx + 1}-${cfg.mode}`;
  const defaultObjectives = cfg.objectives || (
    cfg.mode === "gate-drift"
      ? [
          "Complete the Gate Drift run",
          `Score ${(cfg.driftTarget1 || 3200).toLocaleString()}+ Drift Pts`,
          `Score ${(cfg.driftTarget2 || 6800).toLocaleString()}+ Drift Pts`,
          `Hit ${(cfg.speedTargetKmh || 190)} KM/H peak speed`,
          `Zero wrecks & ${(cfg.driftTarget3 || 9800).toLocaleString()}+ Drift Pts`,
        ]
      : cfg.mode === "knockout"
        ? [
            "Finish the Knockout event",
            "Finish in Top 3 (P3+)",
            `Score ${cfg.koTarget || 2}+ Rival Knockouts`,
            `Trigger ${cfg.nitroTarget || 2}+ Nitro Bursts`,
            `Win P1 & ${cfg.koTarget || 2}+ Knockouts`,
          ]
        : cfg.mode === "elimination"
          ? [
              "Survive past 1st elimination",
              "Finish in Top 3 (P3+)",
              "Finish P1 (Last Car Standing)",
              `Hit ${cfg.speedTargetKmh || 205} KM/H peak speed`,
              "Zero wrecks & finish P1",
            ]
          : cfg.mode === "infected"
            ? [
                "Complete Infected Overdrive",
                "Finish in Top 3 (P3+)",
                "Tag / pass 3+ rivals during surge",
                `Hit ${cfg.speedTargetKmh || 215} KM/H in Infected boost`,
                "Win P1 without timing out",
              ]
            : cfg.mode === "versus"
              ? [
                  "Complete the 1v1 Boss Duel",
                  "Keep gap under 3.0s at finish",
                  "Defeat the Season Boss (P1)",
                  `Hit ${cfg.speedTargetKmh || 210} KM/H top speed`,
                  "Win P1 with zero wrecks",
                ]
              : [
                  "Finish the Classic race",
                  "Finish on the Podium (P3+)",
                  "Win 1st Place (P1)",
                  `Drift ${cfg.driftMetersTarget || 160}m+ to charge nitro`,
                  "Win P1 with zero wrecks",
                ]
  );

  return Object.freeze({
    id: eventId,
    seasonNum,
    index: idx,
    eventCode: `S${seasonNum}·0${idx + 1}`,
    title: cfg.title,
    location: biome.name,
    circuitKey: cfg.circuitKey,
    tod: cfg.tod || "dusk",
    mode: cfg.mode,
    modeLabel: modeDef.label,
    modeShort: modeDef.shortTag,
    modeColor: modeDef.color,
    playMode: modeDef.playMode,
    laps: cfg.laps || (cfg.mode === "versus" ? 1 : 2),
    rivalCount: cfg.mode === "versus" ? 1 : (cfg.rivalCount || 7),
    recommendedClass: cfg.recommendedClass,
    recommendedRank: cfg.recommendedRank,
    rewardCredits: cfg.rewardCredits,
    sweepTokens: cfg.sweepTokens,
    speedTargetKmh: cfg.speedTargetKmh || 200,
    driftTarget1: cfg.driftTarget1 || 3200,
    driftTarget2: cfg.driftTarget2 || 6800,
    driftTarget3: cfg.driftTarget3 || 9800,
    driftMetersTarget: cfg.driftMetersTarget || 160,
    koTarget: cfg.koTarget || 2,
    nitroTarget: cfg.nitroTarget || 2,
    objectives: Object.freeze(defaultObjectives),
    skyTop: biome.skyTop,
    skyMid: biome.skyMid,
    skyLow: biome.skyLow,
    accent: biome.accent,
    horizonColor: biome.horizonColor,
    roadGlow: biome.roadGlow,
  });
}

export const CAREER_SEASONS = Object.freeze([
  Object.freeze({
    id: "season-1",
    seasonNum: 1,
    name: "WELCOME TO APEX",
    subtitle: "ROOKIE STREET SERIES · CLASS D / C",
    classBadge: "CLASS D",
    requiredStars: 0,
    unlockHint: "UNLOCKED AT LEVEL 0",
    milestoneStarsRequired: 18,
    milestoneCredits: 25000,
    milestoneTokens: 50,
    accent: "#38bdf8",
    events: Object.freeze([
      buildSeasonEvent(1, 0, { title: "GLACIER OPENER", circuitKey: "iceland", tod: "dusk", mode: "classic", recommendedClass: "D", recommendedRank: 1120, rewardCredits: 4500, sweepTokens: 8, speedTargetKmh: 180, driftMetersTarget: 120 }),
      buildSeasonEvent(1, 1, { title: "NEON DRIFT GATES", circuitKey: "neon_canyon", tod: "night", mode: "gate-drift", recommendedClass: "D", recommendedRank: 1180, rewardCredits: 5200, sweepTokens: 8, speedTargetKmh: 185, driftTarget1: 2800, driftTarget2: 5600, driftTarget3: 8200 }),
      buildSeasonEvent(1, 2, { title: "EXPRESSWAY SURVIVOR", circuitKey: "tokyo", tod: "night", mode: "elimination", recommendedClass: "D", recommendedRank: 1240, rewardCredits: 5800, sweepTokens: 10, speedTargetKmh: 192 }),
      buildSeasonEvent(1, 3, { title: "CANYON KNOCKOUT", circuitKey: "neon_canyon", tod: "dusk", mode: "knockout", recommendedClass: "C", recommendedRank: 1320, rewardCredits: 6400, sweepTokens: 10, koTarget: 2, nitroTarget: 2 }),
      buildSeasonEvent(1, 4, { title: "PLASMA OUTBREAK", circuitKey: "tokyo", tod: "night", mode: "infected", recommendedClass: "C", recommendedRank: 1400, rewardCredits: 7000, sweepTokens: 12, speedTargetKmh: 200 }),
      buildSeasonEvent(1, 5, { title: "ROOKIE ACE DUEL", circuitKey: "iceland", tod: "dawn", mode: "versus", recommendedClass: "C", recommendedRank: 1480, rewardCredits: 8500, sweepTokens: 15, speedTargetKmh: 202 }),
    ]),
  }),
  Object.freeze({
    id: "season-2",
    seasonNum: 2,
    name: "NEON CANYON VELOCITY",
    subtitle: "COASTAL CITY & GORGE TOUR · CLASS C / B",
    classBadge: "CLASS C",
    requiredStars: 12,
    unlockHint: "UNLOCK AT 12 CAREER STARS",
    milestoneStarsRequired: 18,
    milestoneCredits: 40000,
    milestoneTokens: 75,
    accent: "#00f0ff",
    events: Object.freeze([
      buildSeasonEvent(2, 0, { title: "HARBORFRONT GRAND PRIX", circuitKey: "neon_canyon", tod: "dusk", mode: "classic", recommendedClass: "C", recommendedRank: 1520, rewardCredits: 8200, sweepTokens: 10, speedTargetKmh: 205, driftMetersTarget: 150 }),
      buildSeasonEvent(2, 1, { title: "SUBWAY TUNNEL KNOCKOUT", circuitKey: "neon_canyon", tod: "night", mode: "knockout", recommendedClass: "C", recommendedRank: 1580, rewardCredits: 9000, sweepTokens: 12, koTarget: 3, nitroTarget: 2 }),
      buildSeasonEvent(2, 2, { title: "RED-ROCK DRIFT GATES", circuitKey: "neon_canyon", tod: "dusk", mode: "gate-drift", recommendedClass: "B", recommendedRank: 1680, rewardCredits: 9600, sweepTokens: 12, speedTargetKmh: 208, driftTarget1: 3500, driftTarget2: 6800, driftTarget3: 9600 }),
      buildSeasonEvent(2, 3, { title: "BAY BRIDGE ELIMINATOR", circuitKey: "neon_canyon", tod: "night", mode: "elimination", recommendedClass: "B", recommendedRank: 1740, rewardCredits: 10500, sweepTokens: 14, speedTargetKmh: 214 }),
      buildSeasonEvent(2, 4, { title: "CRYO INFECTED RUN", circuitKey: "iceland", tod: "dusk", mode: "infected", recommendedClass: "B", recommendedRank: 1800, rewardCredits: 11200, sweepTokens: 15, speedTargetKmh: 218 }),
      buildSeasonEvent(2, 5, { title: "NEON CANYON 1v1 BOSS", circuitKey: "neon_canyon", tod: "night", mode: "versus", recommendedClass: "B", recommendedRank: 1860, rewardCredits: 13000, sweepTokens: 18, speedTargetKmh: 220 }),
    ]),
  }),
  Object.freeze({
    id: "season-3",
    seasonNum: 3,
    name: "TOKYO MIDNIGHT SHUTO",
    subtitle: "SHIBUYA LOOP & BAYSHORE EXPRESS · CLASS B / A",
    classBadge: "CLASS B",
    requiredStars: 30,
    unlockHint: "UNLOCK AT 30 CAREER STARS",
    milestoneStarsRequired: 18,
    milestoneCredits: 60000,
    milestoneTokens: 100,
    accent: "#ff2a5f",
    events: Object.freeze([
      buildSeasonEvent(3, 0, { title: "DAIKOKU DRIFT GATES", circuitKey: "tokyo", tod: "night", mode: "gate-drift", recommendedClass: "B", recommendedRank: 1880, rewardCredits: 12500, sweepTokens: 14, speedTargetKmh: 218, driftTarget1: 4200, driftTarget2: 7800, driftTarget3: 11000 }),
      buildSeasonEvent(3, 1, { title: "SHIBUYA NEON LOOP", circuitKey: "tokyo", tod: "night", mode: "classic", recommendedClass: "B", recommendedRank: 1940, rewardCredits: 13500, sweepTokens: 14, speedTargetKmh: 222, driftMetersTarget: 180 }),
      buildSeasonEvent(3, 2, { title: "RAINBOW BAY ELIMINATOR", circuitKey: "tokyo", tod: "night", mode: "elimination", recommendedClass: "A", recommendedRank: 2050, rewardCredits: 14500, sweepTokens: 16, speedTargetKmh: 226 }),
      buildSeasonEvent(3, 3, { title: "YAMATE TUNNEL KNOCKOUT", circuitKey: "tokyo", tod: "night", mode: "knockout", recommendedClass: "A", recommendedRank: 2120, rewardCredits: 15500, sweepTokens: 16, koTarget: 3, nitroTarget: 3 }),
      buildSeasonEvent(3, 4, { title: "NEON BIO-SURGE", circuitKey: "neon_canyon", tod: "night", mode: "infected", recommendedClass: "A", recommendedRank: 2200, rewardCredits: 16500, sweepTokens: 18, speedTargetKmh: 230 }),
      buildSeasonEvent(3, 5, { title: "TOKYO TOWER 1v1 BOSS", circuitKey: "tokyo", tod: "night", mode: "versus", recommendedClass: "A", recommendedRank: 2280, rewardCredits: 19000, sweepTokens: 22, speedTargetKmh: 232 }),
    ]),
  }),
  Object.freeze({
    id: "season-4",
    seasonNum: 4,
    name: "NEVADA HYDRO-DAM RUN",
    subtitle: "COLORADO ARCH DAM & SOLAR GORGE · CLASS A",
    classBadge: "CLASS A",
    requiredStars: 54,
    unlockHint: "UNLOCK AT 54 CAREER STARS",
    milestoneStarsRequired: 18,
    milestoneCredits: 85000,
    milestoneTokens: 135,
    accent: "#f59e0b",
    events: Object.freeze([
      buildSeasonEvent(4, 0, { title: "DAM CREST SPRINT", circuitKey: "nevada", tod: "dusk", mode: "classic", recommendedClass: "A", recommendedRank: 2320, rewardCredits: 18000, sweepTokens: 16, speedTargetKmh: 235, driftMetersTarget: 200 }),
      buildSeasonEvent(4, 1, { title: "SPILLWAY BORE KNOCKOUT", circuitKey: "nevada", tod: "dusk", mode: "knockout", recommendedClass: "A", recommendedRank: 2400, rewardCredits: 19500, sweepTokens: 18, koTarget: 4, nitroTarget: 3 }),
      buildSeasonEvent(4, 2, { title: "RED-ROCK DRIFT GATES", circuitKey: "nevada", tod: "dusk", mode: "gate-drift", recommendedClass: "A", recommendedRank: 2480, rewardCredits: 20500, sweepTokens: 18, speedTargetKmh: 236, driftTarget1: 4800, driftTarget2: 8800, driftTarget3: 12400 }),
      buildSeasonEvent(4, 3, { title: "SOLAR GORGE ELIMINATOR", circuitKey: "nevada", tod: "dawn", mode: "elimination", recommendedClass: "A", recommendedRank: 2560, rewardCredits: 22000, sweepTokens: 20, speedTargetKmh: 242 }),
      buildSeasonEvent(4, 4, { title: "OVERCLOCK INFECTED", circuitKey: "tokyo", tod: "night", mode: "infected", recommendedClass: "A", recommendedRank: 2640, rewardCredits: 23500, sweepTokens: 22, speedTargetKmh: 246 }),
      buildSeasonEvent(4, 5, { title: "HYDRO-DAM TITAN 1v1", circuitKey: "nevada", tod: "dusk", mode: "versus", recommendedClass: "A", recommendedRank: 2720, rewardCredits: 27000, sweepTokens: 26, speedTargetKmh: 248 }),
    ]),
  }),
  Object.freeze({
    id: "season-5",
    seasonNum: 5,
    name: "HORIZON HYPERCAR RUN",
    subtitle: "GLACIER, CANYON, TOKYO & NEVADA · CLASS A / S",
    classBadge: "CLASS A/S",
    requiredStars: 84,
    unlockHint: "UNLOCK AT 84 CAREER STARS",
    milestoneStarsRequired: 18,
    milestoneCredits: 115000,
    milestoneTokens: 175,
    accent: "#fbbf24",
    events: Object.freeze([
      buildSeasonEvent(5, 0, { title: "GLACIER SPEEDWAY", circuitKey: "iceland", tod: "noon", mode: "classic", recommendedClass: "A", recommendedRank: 2780, rewardCredits: 25000, sweepTokens: 20, speedTargetKmh: 250, driftMetersTarget: 220 }),
      buildSeasonEvent(5, 1, { title: "GORGE ELIMINATION", circuitKey: "neon_canyon", tod: "dusk", mode: "elimination", recommendedClass: "S", recommendedRank: 2880, rewardCredits: 27000, sweepTokens: 22, speedTargetKmh: 254 }),
      buildSeasonEvent(5, 2, { title: "WANGAN KNOCKOUT", circuitKey: "tokyo", tod: "noon", mode: "knockout", recommendedClass: "S", recommendedRank: 2960, rewardCredits: 28500, sweepTokens: 22, koTarget: 4, nitroTarget: 3 }),
      buildSeasonEvent(5, 3, { title: "MOJAVE SOLAR DRIFT", circuitKey: "nevada", tod: "dusk", mode: "gate-drift", recommendedClass: "S", recommendedRank: 3040, rewardCredits: 30000, sweepTokens: 24, speedTargetKmh: 252, driftTarget1: 5400, driftTarget2: 9600, driftTarget3: 13800 }),
      buildSeasonEvent(5, 4, { title: "CRYO FLARE INFECTED", circuitKey: "iceland", tod: "noon", mode: "infected", recommendedClass: "S", recommendedRank: 3120, rewardCredits: 32000, sweepTokens: 26, speedTargetKmh: 260 }),
      buildSeasonEvent(5, 5, { title: "SHUTO TITAN 1v1", circuitKey: "tokyo", tod: "dusk", mode: "versus", recommendedClass: "S", recommendedRank: 3200, rewardCredits: 36000, sweepTokens: 32, speedTargetKmh: 262 }),
    ]),
  }),
  Object.freeze({
    id: "season-6",
    seasonNum: 6,
    name: "APEX HORIZON CHAMPIONSHIP",
    subtitle: "WORLD HYPERCAR FINALS · CLASS S",
    classBadge: "CLASS S",
    requiredStars: 120,
    unlockHint: "UNLOCK AT 120 CAREER STARS",
    milestoneStarsRequired: 20,
    milestoneCredits: 160000,
    milestoneTokens: 250,
    accent: "#f43f5e",
    events: Object.freeze([
      buildSeasonEvent(6, 0, { title: "HYPERION FINALS GP", circuitKey: "tokyo", tod: "night", mode: "classic", recommendedClass: "S", recommendedRank: 3260, rewardCredits: 34000, sweepTokens: 25, speedTargetKmh: 262, driftMetersTarget: 240 }),
      buildSeasonEvent(6, 1, { title: "GLACIER APEX ELIM", circuitKey: "iceland", tod: "dusk", mode: "elimination", recommendedClass: "S", recommendedRank: 3340, rewardCredits: 36500, sweepTokens: 26, speedTargetKmh: 265 }),
      buildSeasonEvent(6, 2, { title: "CANYON HYPER DRIFT", circuitKey: "neon_canyon", tod: "night", mode: "gate-drift", recommendedClass: "S", recommendedRank: 3420, rewardCredits: 38500, sweepTokens: 28, speedTargetKmh: 264, driftTarget1: 6000, driftTarget2: 10800, driftTarget3: 15200 }),
      buildSeasonEvent(6, 3, { title: "HYDRO-DAM FULL-CONTACT KO", circuitKey: "nevada", tod: "dusk", mode: "knockout", recommendedClass: "S", recommendedRank: 3500, rewardCredits: 41000, sweepTokens: 30, koTarget: 5, nitroTarget: 4 }),
      buildSeasonEvent(6, 4, { title: "OMEGA INFECTED", circuitKey: "neon_canyon", tod: "night", mode: "infected", recommendedClass: "S", recommendedRank: 3580, rewardCredits: 44000, sweepTokens: 32, speedTargetKmh: 270 }),
      buildSeasonEvent(6, 5, { title: "APEX HORIZON CROWN", circuitKey: "nevada", tod: "dusk", mode: "versus", recommendedClass: "S", recommendedRank: 3650, rewardCredits: 52000, sweepTokens: 45, speedTargetKmh: 274 }),
    ]),
  }),
]);

export function getAllCareerEvents() {
  const out = [];
  for (const season of CAREER_SEASONS) {
    for (const ev of season.events) out.push(ev);
  }
  return out;
}

export function getCareerEventById(eventId) {
  for (const season of CAREER_SEASONS) {
    for (const ev of season.events) {
      if (ev.id === eventId) return ev;
    }
  }
  return CAREER_SEASONS[0].events[0];
}

export function getCareerTotalStars(careerProgress) {
  const map = careerProgress && careerProgress.eventStars && typeof careerProgress.eventStars === "object"
    ? careerProgress.eventStars
    : {};
  let sum = 0;
  for (const season of CAREER_SEASONS) {
    for (const ev of season.events) {
      sum += Math.max(0, Math.min(5, Math.floor(Number(map[ev.id]) || 0)));
    }
  }
  return sum;
}

export function getCareerSeasonStars(season, careerProgress) {
  const s = typeof season === "number"
    ? CAREER_SEASONS.find((item) => item.seasonNum === season) || CAREER_SEASONS[0]
    : season;
  const map = careerProgress && careerProgress.eventStars && typeof careerProgress.eventStars === "object"
    ? careerProgress.eventStars
    : {};
  let sum = 0;
  for (const ev of s.events) {
    sum += Math.max(0, Math.min(5, Math.floor(Number(map[ev.id]) || 0)));
  }
  return sum;
}

export function isCareerSeasonUnlocked(season, careerProgress) {
  const s = typeof season === "number"
    ? CAREER_SEASONS.find((item) => item.seasonNum === season) || CAREER_SEASONS[0]
    : season;
  if (!s || s.seasonNum === 1 || (s.requiredStars || 0) <= 0) return true;
  return getCareerTotalStars(careerProgress) >= s.requiredStars;
}

export function isCareerEventUnlocked(season, eventIndex, careerProgress) {
  const s = typeof season === "number"
    ? CAREER_SEASONS.find((item) => item.seasonNum === season) || CAREER_SEASONS[0]
    : season;
  if (!isCareerSeasonUnlocked(s, careerProgress)) return false;
  if (eventIndex <= 1) return true; // First 2 events of an unlocked season are immediately playable
  const map = careerProgress && careerProgress.eventStars ? careerProgress.eventStars : {};
  const prevEv = s.events[eventIndex - 1];
  return Boolean(prevEv && Number(map[prevEv.id] || 0) >= 1);
}

export function evaluateCareerEventStars(ev, metrics = {}) {
  if (!ev) return { stars: 0, objectivesPassed: [false, false, false, false, false] };
  const finished = Boolean(metrics.finished);
  const pos = Math.max(1, Number(metrics.position) || 8);
  const wrecks = Math.max(0, Number(metrics.wrecks) || 0);
  const peakSpeedKmh = Math.max(0, Number(metrics.peakSpeedKmh) || 0);
  const driftScore = Math.max(0, Number(metrics.driftScore) || 0);
  const driftMeters = Math.max(0, Number(metrics.driftMeters) || 0);
  const knockouts = Math.max(0, Number(metrics.knockouts) || 0);
  const nitroBursts = Math.max(0, Number(metrics.nitroBursts) || 0);
  const infectedTags = Math.max(0, Number(metrics.infectedTags) || 0);
  const timedOut = Boolean(metrics.timedOut);
  const bossGapSec = Number.isFinite(Number(metrics.bossGapSec)) ? Number(metrics.bossGapSec) : 99;

  let checks = [false, false, false, false, false];
  if (ev.mode === "gate-drift") {
    checks = [
      finished,
      finished && driftScore >= (ev.driftTarget1 || 3200),
      finished && driftScore >= (ev.driftTarget2 || 6800),
      finished && peakSpeedKmh >= (ev.speedTargetKmh || 190),
      finished && wrecks === 0 && driftScore >= (ev.driftTarget3 || 9800),
    ];
  } else if (ev.mode === "knockout") {
    checks = [
      finished,
      finished && pos <= 3,
      finished && knockouts >= (ev.koTarget || 2),
      finished && nitroBursts >= (ev.nitroTarget || 2),
      finished && pos === 1 && knockouts >= (ev.koTarget || 2),
    ];
  } else if (ev.mode === "elimination") {
    checks = [
      finished && !timedOut,
      finished && pos <= 3,
      finished && pos === 1,
      finished && peakSpeedKmh >= (ev.speedTargetKmh || 205),
      finished && pos === 1 && wrecks === 0,
    ];
  } else if (ev.mode === "infected") {
    checks = [
      finished && !timedOut,
      finished && pos <= 3,
      finished && infectedTags >= 3,
      finished && peakSpeedKmh >= (ev.speedTargetKmh || 215),
      finished && pos === 1 && !timedOut,
    ];
  } else if (ev.mode === "versus") {
    checks = [
      finished,
      finished && (pos === 1 || bossGapSec <= 3.0),
      finished && pos === 1,
      finished && peakSpeedKmh >= (ev.speedTargetKmh || 210),
      finished && pos === 1 && wrecks === 0,
    ];
  } else {
    checks = [
      finished,
      finished && pos <= 3,
      finished && pos === 1,
      finished && driftMeters >= (ev.driftMetersTarget || 160),
      finished && pos === 1 && wrecks === 0,
    ];
  }
  const stars = checks.reduce((acc, ok) => acc + (ok ? 1 : 0), 0);
  return { stars, objectivesPassed: checks };
}

export function renderCareerEventArtSvg(ev) {
  const s = ev || CAREER_SEASONS[0].events[0];
  const uid = `cev-${String(s.id).replace(/[^a-z0-9]/gi, "")}`;
  const isCity = s.circuitKey === "tokyo";
  const isDesert = s.circuitKey === "neon_canyon";
  const silhouette = isCity
    ? `<rect x="18" y="34" width="22" height="62" fill="${s.horizonColor}" />
       <rect x="46" y="22" width="28" height="74" fill="${s.horizonColor}" />
       <rect x="82" y="40" width="20" height="56" fill="${s.horizonColor}" />
       <rect x="198" y="28" width="26" height="68" fill="${s.horizonColor}" />
       <rect x="232" y="18" width="32" height="78" fill="${s.horizonColor}" />
       <rect x="272" y="38" width="24" height="58" fill="${s.horizonColor}" />
       <line x1="52" y1="30" x2="68" y2="30" stroke="${s.accent}" stroke-width="1.5" stroke-opacity="0.7" />
       <line x1="238" y1="28" x2="258" y2="28" stroke="${s.accent}" stroke-width="1.5" stroke-opacity="0.7" />`
    : isDesert
      ? `<polygon points="0,84 44,54 88,54 114,76 196,76 226,48 278,48 320,74 320,120 0,120" fill="${s.horizonColor}" fill-opacity="0.9" />`
      : `<polygon points="0,86 52,44 108,78 164,34 226,74 280,42 320,70 320,120 0,120" fill="${s.horizonColor}" fill-opacity="0.9" />`;

  return `<svg class="ah-career-banner-svg" viewBox="0 0 320 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="${uid}-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${s.skyTop}" />
        <stop offset="60%" stop-color="${s.skyMid}" />
        <stop offset="100%" stop-color="${s.skyLow}" />
      </linearGradient>
    </defs>
    <rect width="320" height="120" fill="url(#${uid}-sky)" />
    <circle cx="256" cy="36" r="24" fill="${s.accent}" fill-opacity="0.20" />
    <circle cx="256" cy="36" r="12" fill="${s.accent}" fill-opacity="0.46" />
    ${silhouette}
    <polygon points="98,120 148,74 178,74 248,120" fill="#081220" />
    <line x1="163" y1="74" x2="174" y2="120" stroke="${s.modeColor || s.accent}" stroke-width="2.2" stroke-dasharray="6 5" />
    <line x1="148" y1="74" x2="98" y2="120" stroke="${s.accent}" stroke-opacity="0.72" stroke-width="1.5" />
    <line x1="178" y1="74" x2="248" y2="120" stroke="${s.accent}" stroke-opacity="0.72" stroke-width="1.5" />
    <polygon points="0,104 320,88 320,120 0,120" fill="#070e1c" fill-opacity="0.45" />
  </svg>`;
}


