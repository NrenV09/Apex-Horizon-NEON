// Apex Horizon — Calibrated Graphics Preset, Tone Mapping, IBL & Post-FX Specification
// Shared by the 3D Garage Showroom, Race/Arena Engine, and unit tests.

export const GLOBAL_LIGHTING_CONFIG = Object.freeze({
  toneMapping: "ACESFilmicToneMapping",
  toneMappingExposure: 1.05,
  environmentIntensity: 0.75,
  hemiSkyColor: 0x8FA8C8,
  hemiGroundColor: 0x1A1D24,
  hemiIntensity: 0.65,
  shadowFrustumTrack: 32,
  shadowFrustumGarage: 8.5,
});

export const HIGH_TIER_LIGHTING_CONFIG = Object.freeze({
  toneMapping: "ACESFilmicToneMapping",
  toneMappingExposure: 0.95,
  fogColor: 0x0b1324,
  fogDensity: 0.0018,
  tunnelFogDensity: 0.0004,
  hemiSkyColor: 0x3b5984,
  hemiGroundColor: 0x10141c,
  hemiIntensity: 0.55,
  directionalIntensity: 1.35,
  shadowBias: -0.0004,
  shadowNormalBias: 0.025,
  shadowFrustumTrack: 30,
  roadBaseColor: 0x181c24,
  roadMaxEnvMapIntensity: 0.65,
  roadRoughnessMin: 0.22,
  roadRoughnessMax: 0.55,
  carLightEmissiveMin: 1.4,
  carLightEmissiveMax: 1.8,
  gantryEmissiveMin: 1.2,
  gantryEmissiveMax: 1.5,
  headlightSpotMaxIntensity: 1.5,
  headlightSpotMaxDistance: 18,
  headlightSpotDecay: 2,
});

export const GRAPHICS_PRESET_CONFIGS = Object.freeze({
  dodo: Object.freeze({
    id: "dodo",
    label: "DODO",
    fixedPixelRatio: 0.65,
    maxPixelRatio: 0.65,
    shadowsEnabled: false,
    shadowType: "none",
    shadowMapSize: 0,
    shadowBias: 0,
    shadowNormalBias: 0,
    shadowRadius: 1.0,
    directionalIntensity: 1.45,
    environmentIntensity: 0.35,
    envMapIntensity: 0.35,
    toneMappingExposure: 1.05,
    composerEnabled: false,
    bloom: Object.freeze({
      enabled: false,
      threshold: 0.9,
      strength: 0.0,
      radius: 0.0,
    }),
    accentPointLights: false,
    fogEnabled: false,
    particlesEnabled: false,
    reflectionsEnabled: false,
    wetReflections: 0.0,
    brakeRotorGlow: false,
    sparkBudget: 0.0,
    weatherParticleBudget: 0.0,
    nitroFxLevel: 0,
    emissiveScale: 1.25,
    emissiveBaseline: 1.25,
    cameraFar: 480,
    densityScale: 0.12,
    chunkCullDist: 340,
    chunkMidDist: 190,
  }),
  low: Object.freeze({
    id: "low",
    label: "LOW",
    fixedPixelRatio: 1.0,
    maxPixelRatio: 1.0,
    shadowsEnabled: false,
    shadowType: "none",
    shadowMapSize: 0,
    shadowBias: 0,
    shadowNormalBias: 0,
    shadowRadius: 1.0,
    directionalIntensity: 1.6,
    environmentIntensity: 0.75,
    envMapIntensity: 0.75,
    toneMappingExposure: 1.05,
    composerEnabled: false,
    bloom: Object.freeze({
      enabled: false,
      threshold: 0.85,
      strength: 0.0,
      radius: 0.0,
    }),
    accentPointLights: false,
    fogEnabled: true,
    particlesEnabled: true,
    reflectionsEnabled: true,
    wetReflections: 0.35,
    brakeRotorGlow: true,
    sparkBudget: 0.35,
    weatherParticleBudget: 0.35,
    nitroFxLevel: 1,
    emissiveScale: 1.4,
    emissiveBaseline: 1.4,
    cameraFar: 780,
    densityScale: 0.45,
    chunkCullDist: 560,
    chunkMidDist: 320,
  }),
  medium: Object.freeze({
    id: "medium",
    label: "MID",
    fixedPixelRatio: null,
    maxPixelRatio: 1.5,
    shadowsEnabled: true,
    shadowType: "PCFSoftShadowMap",
    shadowMapSize: 1024,
    shadowBias: -0.0004,
    shadowNormalBias: 0.025,
    shadowRadius: 2.2,
    shadowFrustumTrack: 30,
    directionalIntensity: 1.35,
    hemiSkyColor: 0x3b5984,
    hemiGroundColor: 0x10141c,
    hemiIntensity: 0.55,
    fogColor: 0x0b1324,
    fogDensity: 0.0018,
    tunnelFogDensity: 0.0004,
    environmentIntensity: 1.1,
    envMapIntensity: 1.1,
    toneMappingExposure: 0.95,
    composerEnabled: true,
    bloom: Object.freeze({
      enabled: true,
      threshold: 0.92,
      strength: 0.35,
      radius: 0.25,
    }),
    accentPointLights: false,
    fogEnabled: true,
    particlesEnabled: true,
    reflectionsEnabled: true,
    wetReflections: 0.68,
    brakeRotorGlow: true,
    sparkBudget: 0.65,
    weatherParticleBudget: 0.65,
    nitroFxLevel: 2,
    emissiveScale: 1.0,
    emissiveBaseline: 1.0,
    cameraFar: 1100,
    densityScale: 0.76,
    chunkCullDist: 760,
    chunkMidDist: 410,
  }),
  high: Object.freeze({
    id: "high",
    label: "HIGH",
    fixedPixelRatio: null,
    maxPixelRatio: 2.0,
    shadowsEnabled: true,
    shadowType: "PCFSoftShadowMap",
    shadowMapSize: 2048,
    shadowBias: -0.0004,
    shadowNormalBias: 0.025,
    shadowRadius: 3.2,
    shadowFrustumTrack: 30,
    directionalIntensity: 1.35,
    hemiSkyColor: 0x3b5984,
    hemiGroundColor: 0x10141c,
    hemiIntensity: 0.55,
    fogColor: 0x0b1324,
    fogDensity: 0.0018,
    tunnelFogDensity: 0.0004,
    environmentIntensity: 1.4,
    envMapIntensity: 1.4,
    toneMappingExposure: 0.95,
    composerEnabled: true,
    bloom: Object.freeze({
      enabled: true,
      threshold: 0.92,
      strength: 0.35,
      radius: 0.25,
    }),
    accentPointLights: true,
    fogEnabled: true,
    particlesEnabled: true,
    reflectionsEnabled: true,
    wetReflections: 0.92,
    brakeRotorGlow: true,
    sparkBudget: 1.0,
    weatherParticleBudget: 1.0,
    nitroFxLevel: 3,
    emissiveScale: 1.0,
    emissiveBaseline: 1.0,
    cameraFar: 1450,
    densityScale: 1.0,
    chunkCullDist: 980,
    chunkMidDist: 520,
  }),
  ultra: Object.freeze({
    id: "ultra",
    label: "ULTRA",
    fixedPixelRatio: null,
    maxPixelRatio: 2.0,
    shadowsEnabled: true,
    shadowType: "PCFSoftShadowMap",
    shadowMapSize: 2048,
    shadowBias: -0.0004,
    shadowNormalBias: 0.025,
    shadowRadius: 3.6,
    shadowFrustumTrack: 30,
    directionalIntensity: 1.35,
    hemiSkyColor: 0x3b5984,
    hemiGroundColor: 0x10141c,
    hemiIntensity: 0.55,
    fogColor: 0x0b1324,
    fogDensity: 0.0018,
    tunnelFogDensity: 0.0004,
    environmentIntensity: 1.6,
    envMapIntensity: 1.6,
    toneMappingExposure: 0.95,
    composerEnabled: true,
    bloom: Object.freeze({
      enabled: true,
      threshold: 0.92,
      strength: 0.45,
      radius: 0.25,
    }),
    accentPointLights: true,
    fogEnabled: true,
    particlesEnabled: true,
    reflectionsEnabled: true,
    wetReflections: 1.0,
    brakeRotorGlow: true,
    sparkBudget: 1.35,
    weatherParticleBudget: 1.35,
    nitroFxLevel: 3,
    emissiveScale: 1.0,
    emissiveBaseline: 1.0,
    cameraFar: 1680,
    densityScale: 1.15,
    chunkCullDist: 1180,
    chunkMidDist: 620,
  }),
});

export function normalizeGraphicsPreset(preset) {
  const raw = String(preset || "").trim().toLowerCase();
  if (raw === "dodo") return "dodo";
  if (raw === "low") return "low";
  if (raw === "mid" || raw === "medium") return "medium";
  if (raw === "high") return "high";
  if (raw === "ultra") return "ultra";
  return "medium";
}

export function isHighTierPreset(preset) {
  const id = normalizeGraphicsPreset(preset);
  return id === "medium" || id === "high" || id === "ultra";
}

export function getGraphicsPresetConfig(preset) {
  return GRAPHICS_PRESET_CONFIGS[normalizeGraphicsPreset(preset)];
}

export function getSession12FxProfile(preset) {
  const cfg = getGraphicsPresetConfig(preset);
  return {
    id: cfg.id,
    reflectionsEnabled: Boolean(cfg.reflectionsEnabled),
    particlesEnabled: Boolean(cfg.particlesEnabled),
    wetReflections: typeof cfg.wetReflections === "number" ? cfg.wetReflections : 0,
    brakeRotorGlow: Boolean(cfg.brakeRotorGlow),
    sparkBudget: typeof cfg.sparkBudget === "number" ? cfg.sparkBudget : 0,
    weatherParticleBudget: typeof cfg.weatherParticleBudget === "number" ? cfg.weatherParticleBudget : 0,
    nitroFxLevel: typeof cfg.nitroFxLevel === "number" ? cfg.nitroFxLevel : 0,
  };
}

export function computePresetPixelRatio(preset, devicePixelRatio = 1) {
  const cfg = getGraphicsPresetConfig(preset);
  if (cfg.fixedPixelRatio !== null) {
    return cfg.fixedPixelRatio;
  }
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, cfg.maxPixelRatio);
}

export function computeFogDensity(preset, isRain = 0, inTunnelOrCoveredBridge = false) {
  const cfg = getGraphicsPresetConfig(preset);
  if (cfg.fogEnabled === false) return 0;
  if (inTunnelOrCoveredBridge) {
    return HIGH_TIER_LIGHTING_CONFIG.tunnelFogDensity;
  }
  if (isHighTierPreset(cfg.id)) {
    return HIGH_TIER_LIGHTING_CONFIG.fogDensity;
  }
  return isRain > 0.5 ? 0.00245 : 0.00148;
}

export function computeDirectionalLightIntensity(preset, todPreset = "dusk", isRain = 0) {
  const cfg = getGraphicsPresetConfig(preset);
  if (isHighTierPreset(cfg.id)) {
    return cfg.directionalIntensity;
  }
  const rainFactor = isRain > 0.5 ? 0.8 : 1.0;
  const todFactor = todPreset === "night" ? 0.72 : todPreset === "dawn" ? 0.95 : 1.0;
  return Number((cfg.directionalIntensity * todFactor * rainFactor).toFixed(4));
}

export function clampToneMappingExposure(value, maxExposure = GLOBAL_LIGHTING_CONFIG.toneMappingExposure) {
  const v = Number(value);
  const maxLimit = Number.isFinite(maxExposure) ? Math.min(1.15, Math.max(0.85, maxExposure)) : 1.15;
  if (!Number.isFinite(v)) return Math.min(maxLimit, GLOBAL_LIGHTING_CONFIG.toneMappingExposure);
  return Math.max(0.85, Math.min(maxLimit, v));
}
