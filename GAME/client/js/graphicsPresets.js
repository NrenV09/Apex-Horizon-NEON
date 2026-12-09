// Apex Horizon — Calibrated Graphics Preset, Tone Mapping, IBL & Post-FX Specification
// Shared by the 3D Garage Showroom, Race/Arena Engine, and unit tests.

export const GLOBAL_LIGHTING_CONFIG = Object.freeze({
  toneMapping: "ACESFilmicToneMapping",
  toneMappingExposure: 1.05,
  environmentIntensity: 0.75,
  hemiSkyColor: 0x8FA8C8,
  hemiGroundColor: 0x1A1D24,
  hemiIntensity: 0.65,
  shadowFrustumTrack: 24,
  shadowFrustumGarage: 8.5,
});

export const GRAPHICS_PRESET_CONFIGS = Object.freeze({
  low: Object.freeze({
    id: "low",
    label: "LOW",
    fixedPixelRatio: 1.0,
    maxPixelRatio: 1.0,
    shadowsEnabled: false,
    shadowType: "none",
    shadowMapSize: 0,
    shadowBias: 0,
    shadowRadius: 1.0,
    directionalIntensity: 1.6,
    composerEnabled: false,
    bloom: Object.freeze({
      enabled: false,
      threshold: 0.85,
      strength: 0.0,
      radius: 0.0,
    }),
    accentPointLights: false,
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
    shadowType: "PCFShadowMap",
    shadowMapSize: 1024,
    shadowBias: -0.0005,
    shadowRadius: 2.0,
    directionalIntensity: 1.8,
    composerEnabled: true,
    bloom: Object.freeze({
      enabled: true,
      threshold: 0.85,
      strength: 0.45,
      radius: 0.4,
    }),
    accentPointLights: false,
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
    shadowRadius: 3.2,
    directionalIntensity: 2.0,
    composerEnabled: true,
    bloom: Object.freeze({
      enabled: true,
      threshold: 0.82,
      strength: 0.65,
      radius: 0.55,
    }),
    accentPointLights: true,
    emissiveScale: 1.0,
    emissiveBaseline: 1.0,
    cameraFar: 1450,
    densityScale: 1.0,
    chunkCullDist: 980,
    chunkMidDist: 520,
  }),
});

export function normalizeGraphicsPreset(preset) {
  const raw = String(preset || "").trim().toLowerCase();
  if (raw === "low") return "low";
  if (raw === "mid" || raw === "medium") return "medium";
  if (raw === "high") return "high";
  return "medium";
}

export function getGraphicsPresetConfig(preset) {
  return GRAPHICS_PRESET_CONFIGS[normalizeGraphicsPreset(preset)];
}

export function computePresetPixelRatio(preset, devicePixelRatio = 1) {
  const cfg = getGraphicsPresetConfig(preset);
  if (cfg.fixedPixelRatio !== null) {
    return cfg.fixedPixelRatio;
  }
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, cfg.maxPixelRatio);
}

export function computeDirectionalLightIntensity(preset, todPreset = "dusk", isRain = 0) {
  const cfg = getGraphicsPresetConfig(preset);
  const rainFactor = isRain > 0.5 ? 0.8 : 1.0;
  const todFactor = todPreset === "night" ? 0.72 : todPreset === "dawn" ? 0.95 : 1.0;
  return Number((cfg.directionalIntensity * todFactor * rainFactor).toFixed(4));
}

export function clampToneMappingExposure(value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return GLOBAL_LIGHTING_CONFIG.toneMappingExposure;
  return Math.max(0.85, Math.min(GLOBAL_LIGHTING_CONFIG.toneMappingExposure, v));
}
