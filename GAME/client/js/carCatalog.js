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
    baseSpeedKmh: 180,
    maxSpeedKmh: 212,
    baseAccelSec: 5.4,
    maxAccelSec: 4.15,
    baseHandlingG: 1.06,
    maxHandlingG: 1.24,
    baseNitroKmh: 25,
    maxNitroKmh: 38,
    priceCredits: 0,
    priceTokens: 0,
    starter: true,
    defaultLivery: "#e11d48",
    accentColor: "#22d3ee",
    bodyStyle: "sport",
    physicsKey: "touge-rx",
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
    baseSpeedKmh: 192,
    maxSpeedKmh: 224,
    baseAccelSec: 4.4,
    maxAccelSec: 3.35,
    baseHandlingG: 1.15,
    maxHandlingG: 1.32,
    baseNitroKmh: 28,
    maxNitroKmh: 40,
    priceCredits: 45000,
    priceTokens: 180,
    starter: false,
    defaultLivery: "#38bdf8",
    accentColor: "#f8fafc",
    bodyStyle: "coupe",
    physicsKey: "porsche-911",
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
    baseSpeedKmh: 202,
    maxSpeedKmh: 234,
    baseAccelSec: 3.85,
    maxAccelSec: 2.95,
    baseHandlingG: 1.2,
    maxHandlingG: 1.38,
    baseNitroKmh: 30,
    maxNitroKmh: 42,
    priceCredits: 95000,
    priceTokens: 350,
    starter: false,
    defaultLivery: "#f59e0b",
    accentColor: "#0f172a",
    bodyStyle: "muscle",
    physicsKey: "raiden-rally",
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
    baseSpeedKmh: 212,
    maxSpeedKmh: 246,
    baseAccelSec: 3.35,
    maxAccelSec: 2.55,
    baseHandlingG: 1.26,
    maxHandlingG: 1.44,
    baseNitroKmh: 32,
    maxNitroKmh: 44,
    priceCredits: 180000,
    priceTokens: 620,
    starter: false,
    defaultLivery: "#cbd5e1",
    accentColor: "#e11d48",
    bodyStyle: "gtr",
    physicsKey: "apex-v10",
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
    baseSpeedKmh: 216,
    maxSpeedKmh: 250,
    baseAccelSec: 3.2,
    maxAccelSec: 2.42,
    baseHandlingG: 1.32,
    maxHandlingG: 1.5,
    baseNitroKmh: 32,
    maxNitroKmh: 45,
    priceCredits: 240000,
    priceTokens: 780,
    starter: false,
    defaultLivery: "#10b981",
    accentColor: "#0f172a",
    bodyStyle: "gt3",
    physicsKey: "porsche-911",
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
    baseSpeedKmh: 224,
    maxSpeedKmh: 262,
    baseAccelSec: 2.85,
    maxAccelSec: 2.2,
    baseHandlingG: 1.36,
    maxHandlingG: 1.54,
    baseNitroKmh: 34,
    maxNitroKmh: 47,
    priceCredits: 420000,
    priceTokens: 1250,
    starter: false,
    defaultLivery: "#f97316",
    accentColor: "#22d3ee",
    bodyStyle: "hyper",
    physicsKey: "valkyrie-gt",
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
    baseSpeedKmh: 228,
    maxSpeedKmh: 268,
    baseAccelSec: 2.7,
    maxAccelSec: 2.08,
    baseHandlingG: 1.38,
    maxHandlingG: 1.56,
    baseNitroKmh: 35,
    maxNitroKmh: 48,
    priceCredits: 560000,
    priceTokens: 1600,
    starter: false,
    defaultLivery: "#dc2626",
    accentColor: "#fbbf24",
    bodyStyle: "hyper",
    physicsKey: "valkyrie-gt",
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
    baseSpeedKmh: 234,
    maxSpeedKmh: 274,
    baseAccelSec: 2.55,
    maxAccelSec: 1.98,
    baseHandlingG: 1.4,
    maxHandlingG: 1.58,
    baseNitroKmh: 36,
    maxNitroKmh: 49,
    priceCredits: 750000,
    priceTokens: 2100,
    starter: false,
    defaultLivery: "#2563eb",
    accentColor: "#22d3ee",
    bodyStyle: "wedge",
    physicsKey: "solaris-ev",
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
    baseSpeedKmh: 238,
    maxSpeedKmh: 278,
    baseAccelSec: 2.45,
    maxAccelSec: 1.92,
    baseHandlingG: 1.42,
    maxHandlingG: 1.6,
    baseNitroKmh: 37,
    maxNitroKmh: 50,
    priceCredits: 920000,
    priceTokens: 2500,
    starter: false,
    defaultLivery: "#94a3b8",
    accentColor: "#ec36bd",
    bodyStyle: "wedge",
    physicsKey: "titan-v12",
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
    baseSpeedKmh: 240,
    maxSpeedKmh: 280,
    baseAccelSec: 2.35,
    maxAccelSec: 1.85,
    baseHandlingG: 1.45,
    maxHandlingG: 1.64,
    baseNitroKmh: 38,
    maxNitroKmh: 52,
    priceCredits: 1250000,
    priceTokens: 3200,
    starter: false,
    defaultLivery: "#0284c7",
    accentColor: "#22d3ee",
    bodyStyle: "lmp",
    physicsKey: "titan-v12",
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

export function computeCarStage(upgrades) {
  const u = upgrades || {};
  const totalLevels =
    Math.max(0, Number(u.engine) || 0) +
    Math.max(0, Number(u.tires) || 0) +
    Math.max(0, Number(u.brakes) || 0) +
    Math.max(0, Number(u.nitro) || 0);
  // 4 upgrade tracks x max 3 levels = 12 total levels -> mapped cleanly to Stage 0..5
  const progress = clamp01(totalLevels / 12);
  const stage = totalLevels <= 0 ? 0 : Math.min(5, Math.ceil(progress * 5));
  return {
    stage,
    maxStage: 5,
    totalLevels,
    maxLevels: 12,
    stagePct: Math.round(progress * 100),
  };
}

export function computeCarStats(carOrId, upgrades) {
  const car = typeof carOrId === "string" ? getCarById(carOrId) : (carOrId || CAR_ROSTER[0]);
  const u = upgrades || {};
  const eng = Math.max(0, Math.min(3, Number(u.engine) || 0)) / 3;
  const tir = Math.max(0, Math.min(3, Number(u.tires) || 0)) / 3;
  const brk = Math.max(0, Math.min(3, Number(u.brakes) || 0)) / 3;
  const nit = Math.max(0, Math.min(3, Number(u.nitro) || 0)) / 3;
  const avg = (eng + tir + brk + nit) * 0.25;

  const topSpeedKmh = Math.min(280, Math.round(car.baseSpeedKmh + (car.maxSpeedKmh - car.baseSpeedKmh) * eng));
  const accelSec = Number((car.baseAccelSec - (car.baseAccelSec - car.maxAccelSec) * (eng * 0.65 + brk * 0.35)).toFixed(2));
  const handlingG = Number((car.baseHandlingG + (car.maxHandlingG - car.baseHandlingG) * (tir * 0.7 + brk * 0.3)).toFixed(2));
  const nitroBonusKmh = Math.round(car.baseNitroKmh + (car.maxNitroKmh - car.baseNitroKmh) * nit);
  const currentRank = Math.round(car.baseRank + (car.maxRank - car.baseRank) * avg);
  const stageInfo = computeCarStage(u);

  const speedPct = Math.round(clamp01((topSpeedKmh - 120) / 165) * 100);
  const maxSpeedPct = Math.round(clamp01((car.maxSpeedKmh - 120) / 165) * 100);

  const accelPct = Math.round(clamp01((7.2 - accelSec) / 5.4) * 100);
  const maxAccelPct = Math.round(clamp01((7.2 - car.maxAccelSec) / 5.4) * 100);

  const handlingPct = Math.round(clamp01((handlingG - 0.72) / 0.94) * 100);
  const maxHandlingPct = Math.round(clamp01((car.maxHandlingG - 0.72) / 0.94) * 100);

  const nitroPct = Math.round(clamp01((nitroBonusKmh - 6) / 48) * 100);
  const maxNitroPct = Math.round(clamp01((car.maxNitroKmh - 6) / 48) * 100);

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
    subtitle: "GLACIER EXPRESSWAY",
    circuitKey: "alpine",
    defaultMode: "circuit",
    defaultTod: "dusk",
    recommendedClass: "CLASS D+",
    distanceLabel: "4.8 KM · BRIDGES & ICE TUNNELS",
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
    name: "NEON CANYON",
    subtitle: "SYNTHWAVE GORGE",
    circuitKey: "canyon",
    defaultMode: "drift",
    defaultTod: "night",
    recommendedClass: "CLASS C+",
    distanceLabel: "5.2 KM · SPLIT SHORTCUTS",
    rewardCredits: 18500,
    rewardTokens: 25,
    starsEarned: 1,
    starsTotal: 3,
    skyTop: "#140b2e",
    skyMid: "#5b1566",
    skyLow: "#ec36bd",
    accent: "#f472b6",
    horizonColor: "#3b0764",
  },
  {
    id: "tokyo-streets",
    chapter: "CHAPTER 3",
    name: "TOKYO STREETS",
    subtitle: "WANGAN MIDNIGHT LOOP",
    circuitKey: "neon-city",
    defaultMode: "sprint",
    defaultTod: "night",
    recommendedClass: "CLASS B+",
    distanceLabel: "5.6 KM · ELEVATED EXPRESSWAY",
    rewardCredits: 26000,
    rewardTokens: 40,
    starsEarned: 1,
    starsTotal: 3,
    skyTop: "#061024",
    skyMid: "#132952",
    skyLow: "#06b6d4",
    accent: "#22d3ee",
    horizonColor: "#0f172a",
  },
  {
    id: "nevada-desert",
    chapter: "CHAPTER 4",
    name: "NEVADA DESERT HIGHWAY",
    subtitle: "SOLAR CANYON RUN",
    circuitKey: "coastal",
    defaultMode: "circuit",
    defaultTod: "noon",
    recommendedClass: "CLASS A / S",
    distanceLabel: "6.1 KM · HIGH-SPEED STRAIGHTS",
    rewardCredits: 38000,
    rewardTokens: 60,
    starsEarned: 0,
    starsTotal: 3,
    skyTop: "#271219",
    skyMid: "#9a3412",
    skyLow: "#f59e0b",
    accent: "#fbbf24",
    horizonColor: "#451a03",
  },
];

export const DAILY_CHALLENGES = [
  {
    id: "daily-drift-chain",
    tag: "DAILY CHALLENGE",
    title: "DRIFT NITRO CHARGE",
    desc: "Chain continuous drifts on Neon Canyon to charge plasma nitro and claim your bonus payout.",
    circuitKey: "canyon",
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
    desc: "Run a 3-lap circuit showcase across icy bridges and glacier tunnels in any garage vehicle.",
    circuitKey: "alpine",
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
    desc: "Full-throttle point-to-point expressway run through Tokyo Streets under wet neon lights.",
    circuitKey: "neon-city",
    playMode: "sprint",
    tod: "night",
    rewardCredits: 16500,
    rewardTokens: 25,
    targetLabel: "SPRINT · POINT-TO-POINT",
  },
  {
    id: "daily-nevada-vmax",
    tag: "DAILY CHALLENGE",
    title: "NEVADA DESERT VMAX",
    desc: "Push your upgraded car to its top speed cap along the open Nevada Desert Highway.",
    circuitKey: "coastal",
    playMode: "freeroam",
    tod: "noon",
    rewardCredits: 10000,
    rewardTokens: 15,
    targetLabel: "FREE ROAM · TOP SPEED",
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

