// Apex Horizon — Modular Procedural High-Resolution PBR Texture Generator
// Generates multi-octave fBM albedo (SRGBColorSpace), tangent-space normalMap, roughnessMap, and metalnessMap (NoColorSpace)
// Covers: Asphalt (Dry/Wet Puddles), Concrete Shoulders, Apex Curbs, Mainland Terrain, Alpine Granite & Red Sandstone,
// Architectural Curtain-Wall Glass Skyscrapers, Bark & Pine Foliage, 2x2 Twill Carbon Fiber, Metallic Paint Flake,
// Brushed Forged Alloy, Tire Tread Rubber, Weathered Barn Timber, Corrugated Steel Decking, Water Ripples, Contact Shadow & Particles.
(function () {
  "use strict";

  function seededHash(x, y, seed) {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }

  function tileableValueNoise(u, v, period, seed) {
    const gx = u * period;
    const gy = v * period;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const ix0 = ((x0 % period) + period) % period;
    const iy0 = ((y0 % period) + period) % period;
    const ix1 = (ix0 + 1) % period;
    const iy1 = (iy0 + 1) % period;

    const a = seededHash(ix0, iy0, seed);
    const b = seededHash(ix1, iy0, seed);
    const c = seededHash(ix0, iy1, seed);
    const d = seededHash(ix1, iy1, seed);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  }

  function tileableFbm(u, v, basePeriod, octaves, seed) {
    let val = 0;
    let amp = 0.5;
    let norm = 0;
    let per = basePeriod;
    for (let o = 0; o < octaves; o++) {
      val += tileableValueNoise(u, v, per, seed + o * 37) * amp;
      norm += amp;
      amp *= 0.5;
      per *= 2;
    }
    return val / Math.max(1e-6, norm);
  }

  function clampByte(v) {
    return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
  }

  function heightFieldToNormalCanvas(heights, width, height, strength) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(width, height);
    const d = img.data;

    for (let y = 0; y < height; y++) {
      const ym = (y - 1 + height) % height;
      const yp = (y + 1) % height;
      for (let x = 0; x < width; x++) {
        const xm = (x - 1 + width) % width;
        const xp = (x + 1) % width;

        const tl = heights[ym * width + xm];
        const tc = heights[ym * width + x];
        const tr = heights[ym * width + xp];
        const ml = heights[y * width + xm];
        const mr = heights[y * width + xp];
        const bl = heights[yp * width + xm];
        const bc = heights[yp * width + x];
        const br = heights[yp * width + xp];

        const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
        const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
        let nx = -dx;
        let ny = -dy;
        let nz = 1.0;
        const inv = 1.0 / Math.hypot(nx, ny, nz);
        nx *= inv;
        ny *= inv;
        nz *= inv;

        const idx = (y * width + x) * 4;
        d[idx] = clampByte((nx * 0.5 + 0.5) * 255);
        d[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
        d[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function heightFieldToAoCanvas(heights, width, height, strength) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(width, height);
    const d = img.data;
    const s = strength || 1.25;

    for (let y = 0; y < height; y++) {
      const ym = (y - 1 + height) % height;
      const yp = (y + 1) % height;
      for (let x = 0; x < width; x++) {
        const xm = (x - 1 + width) % width;
        const xp = (x + 1) % width;
        const center = heights[y * width + x];
        const avgNbr = (
          heights[ym * width + x] +
          heights[yp * width + x] +
          heights[y * width + xm] +
          heights[y * width + xp]
        ) * 0.25;
        // Crevices (lower than neighbors) darken subtly for realistic PBR micro-occlusion
        const cavity = Math.max(0, avgNbr - center);
        const ao = Math.max(0.42, Math.min(1.0, 0.96 - cavity * s * 2.4 + (center - 0.5) * 0.14));
        const byte = clampByte(ao * 255);
        const idx = (y * width + x) * 4;
        d[idx] = byte;
        d[idx + 1] = byte;
        d[idx + 2] = byte;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  // 1. High-Resolution Asphalt Road PBR Suite (512x512: multi-octave fBM aggregate, tire wear, tar cracks, lane paint, puddles)
  function buildAsphaltSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedoCanvas = makeCanvas(size, size);
    const aCtx = albedoCanvas.getContext("2d");
    const aImg = aCtx.createImageData(size, size);

    const dryRoughCanvas = makeCanvas(size, size);
    const drCtx = dryRoughCanvas.getContext("2d");
    const drImg = drCtx.createImageData(size, size);

    const wetRoughCanvas = makeCanvas(size, size);
    const wrCtx = wetRoughCanvas.getContext("2d");
    const wrImg = wrCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const fbm = tileableFbm(u, v, 8, 4, 11);
        const gravel = tileableValueNoise(u, v, 64, 31);
        const microGrit = seededHash(x, y, 47);
        const nPuddle = tileableFbm(u, v, 4, 3, 71);

        // Longitudinal rubber wear bands in left and right driving lanes
        const laneWearL = Math.exp(-Math.pow((u - 0.27) / 0.085, 2));
        const laneWearR = Math.exp(-Math.pow((u - 0.73) / 0.085, 2));
        const wear = Math.max(laneWearL, laneWearR);

        // Subtle tar-sealed hairline crack running organically across asphalt
        const crackWave = Math.abs(Math.sin((u * 3.0 + fbm * 0.45) * Math.PI * 2));
        const crack = crackWave < 0.018 && fbm > 0.56 ? 1.0 : 0.0;

        const h = fbm * 0.34 + gravel * 0.32 + microGrit * 0.34 - wear * 0.09 - crack * 0.35;
        heights[y * size + x] = h;

        const sparkle = microGrit > 0.93 ? 16 : 0;
        // Deep obsidian wet street-racing asphalt for dramatic neon & headlight reflections
        const baseLum = 27 + (fbm - 0.5) * 14 + (gravel - 0.5) * 11 + (microGrit - 0.5) * 12 - wear * 8 - crack * 16 + sparkle;
        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(baseLum * 0.92);
        aImg.data[idx + 1] = clampByte(baseLum * 0.98);
        aImg.data[idx + 2] = clampByte(baseLum * 1.14);
        aImg.data[idx + 3] = 255;

        // Damp reflective street-racing tarmac with mirror sheen tire tracks & organic puddles
        const puddleMask = Math.max(0, Math.min(1, (nPuddle + wear * 0.18 - 0.44) * 5.4));
        const dryR = Math.max(0.08, Math.min(0.46, (0.36 - wear * 0.14 + (microGrit - 0.5) * 0.10 - crack * 0.18) * (1 - puddleMask * 0.65) + 0.08 * puddleMask));
        const dryByte = clampByte(dryR * 255);
        drImg.data[idx] = dryByte;
        drImg.data[idx + 1] = dryByte;
        drImg.data[idx + 2] = dryByte;
        drImg.data[idx + 3] = 255;

        // Mirror-like wet puddle roughness map (0.04 in puddles, 0.24 on damp aggregate)
        const wetR = (0.24 + (microGrit - 0.5) * 0.08) * (1 - puddleMask) + 0.04 * puddleMask;
        const wetByte = clampByte(Math.max(0.04, Math.min(0.36, wetR)) * 255);
        wrImg.data[idx] = wetByte;
        wrImg.data[idx + 1] = wetByte;
        wrImg.data[idx + 2] = wetByte;
        wrImg.data[idx + 3] = 255;
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    drCtx.putImageData(drImg, 0, 0);
    wrCtx.putImageData(wrImg, 0, 0);

    function drawPaintStripe(x, y, w, h, color, roughRgb) {
      aCtx.fillStyle = color;
      aCtx.fillRect(x, y, w, h);
      drCtx.fillStyle = roughRgb;
      drCtx.fillRect(x, y, w, h);
    }

    // Solid white motorsport edge lines
    drawPaintStripe(22, 0, 10, size, "rgba(232, 238, 246, 0.90)", "rgb(118,118,118)");
    drawPaintStripe(size - 32, 0, 10, size, "rgba(232, 238, 246, 0.90)", "rgb(118,118,118)");

    // Double amber center dividing lines
    drawPaintStripe(size * 0.5 - 11, 0, 7, size, "rgba(245, 166, 26, 0.94)", "rgb(108,108,108)");
    drawPaintStripe(size * 0.5 + 4, 0, 7, size, "rgba(245, 166, 26, 0.94)", "rgb(108,108,108)");

    // Dashed lane dividers
    for (let y = 18; y < size; y += 96) {
      drawPaintStripe(size * 0.25 - 3, y, 6, 48, "rgba(226, 234, 244, 0.76)", "rgb(126,126,126)");
      drawPaintStripe(size * 0.75 - 3, y, 6, 48, "rgba(226, 234, 244, 0.76)", "rgb(126,126,126)");
    }

    // Transverse expansion tar joints
    aCtx.fillStyle = "rgba(14, 16, 22, 0.52)";
    aCtx.fillRect(0, 128, size, 3);
    aCtx.fillRect(0, 384, size, 2);

    const normalCanvas = heightFieldToNormalCanvas(heights, size, size, 1.35);
    const aoCanvas = heightFieldToAoCanvas(heights, size, size, 1.35);
    return { albedoCanvas, normalCanvas, dryRoughCanvas, wetRoughCanvas, aoCanvas };
  }

  // 2. Concrete Road Shoulders & Painted Motorsport Rumble Curbs PBR Suite (256x256)
  function buildShoulderAndCurbSuite() {
    const size = 256;
    const sHeights = new Float32Array(size * size);
    const sAlbedo = makeCanvas(size, size);
    const sRough = makeCanvas(size, size);
    const saCtx = sAlbedo.getContext("2d");
    const srCtx = sRough.getContext("2d");
    const saImg = saCtx.createImageData(size, size);
    const srImg = srCtx.createImageData(size, size);

    const cHeights = new Float32Array(size * size);
    const cAlbedo = makeCanvas(size, size);
    const cRough = makeCanvas(size, size);
    const caCtx = cAlbedo.getContext("2d");
    const crCtx = cRough.getContext("2d");
    const caImg = caCtx.createImageData(size, size);
    const crImg = crCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const blockIndex = Math.floor(v * 4);
      const blockFrac = (v * 4) % 1;
      const isSeam = blockFrac < 0.05 || blockFrac > 0.95;
      const isRed = blockIndex % 2 === 0;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const fbm = tileableFbm(u, v, 8, 4, 193);
        const grit = seededHash(x, y, 227);

        // Gravel / brushed concrete shoulder
        const sh = fbm * 0.55 + grit * 0.45;
        sHeights[y * size + x] = sh;
        const lum = 48 + (fbm - 0.5) * 28 + (grit - 0.5) * 22;
        const idx = (y * size + x) * 4;
        saImg.data[idx] = clampByte(lum * 1.02);
        saImg.data[idx + 1] = clampByte(lum * 1.0);
        saImg.data[idx + 2] = clampByte(lum * 0.95);
        saImg.data[idx + 3] = 255;
        const sR = clampByte((0.88 + (grit - 0.5) * 0.14) * 255);
        srImg.data[idx] = sR;
        srImg.data[idx + 1] = sR;
        srImg.data[idx + 2] = sR;
        srImg.data[idx + 3] = 255;

        // Motorsport ribbed red/white rumble curb with tire scuff marks
        const rib = Math.sin(v * Math.PI * 32) * 0.16;
        const scuff = fbm < 0.34 ? (0.34 - fbm) * 1.6 : 0;
        cHeights[y * size + x] = (isSeam ? 0.15 : 0.72 + rib) + grit * 0.16;

        let cr = isRed ? 214 : 236;
        let cg = isRed ? 42 : 238;
        let cb = isRed ? 42 : 242;
        const darken = 1.0 - scuff * 0.65 - (isSeam ? 0.45 : 0) + (grit - 0.5) * 0.08;
        caImg.data[idx] = clampByte(cr * darken);
        caImg.data[idx + 1] = clampByte(cg * darken);
        caImg.data[idx + 2] = clampByte(cb * darken);
        caImg.data[idx + 3] = 255;

        const cR = clampByte((0.68 + scuff * 0.22 + (isSeam ? 0.2 : 0) + (grit - 0.5) * 0.1) * 255);
        crImg.data[idx] = cR;
        crImg.data[idx + 1] = cR;
        crImg.data[idx + 2] = cR;
        crImg.data[idx + 3] = 255;
      }
    }
    saCtx.putImageData(saImg, 0, 0);
    srCtx.putImageData(srImg, 0, 0);
    caCtx.putImageData(caImg, 0, 0);
    crCtx.putImageData(crImg, 0, 0);

    return {
      shoulderAlbedo: sAlbedo,
      shoulderNormal: heightFieldToNormalCanvas(sHeights, size, size, 1.8),
      shoulderRoughness: sRough,
      curbAlbedo: cAlbedo,
      curbNormal: heightFieldToNormalCanvas(cHeights, size, size, 2.2),
      curbRoughness: cRough,
    };
  }

  // 3. Mainland Terrain / Natural Biome Ground PBR Suite (512x512: multi-octave fBM grass, soil, pebbles, roughness variation)
  function buildTerrainSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const macro = tileableFbm(u, v, 4, 4, 353);
        const mid = tileableFbm(u, v, 16, 3, 389);
        const grain = seededHash(x, y, 409);

        // Blend lush meadow patches with rich earthy soil & fine gravel pebbles
        const soilMask = Math.max(0, Math.min(1, (macro - 0.52) * 3.8));
        const pebble = grain > 0.96 ? 0.18 : 0;
        heights[y * size + x] = macro * 0.36 + mid * 0.36 + grain * 0.28 + pebble;

        // Neutral-warm high-detail base (tinted by biome material color in engine.js)
        const grassR = 132 + (mid - 0.5) * 42 + (grain - 0.5) * 26;
        const grassG = 156 + (mid - 0.5) * 46 + (grain - 0.5) * 24;
        const grassB = 114 + (mid - 0.5) * 32 + (grain - 0.5) * 20;

        const soilR = 148 + (mid - 0.5) * 36 + (grain - 0.5) * 28;
        const soilG = 134 + (mid - 0.5) * 32 + (grain - 0.5) * 24;
        const soilB = 112 + (mid - 0.5) * 28 + (grain - 0.5) * 20;

        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(grassR * (1 - soilMask) + soilR * soilMask + pebble * 80);
        aImg.data[idx + 1] = clampByte(grassG * (1 - soilMask) + soilG * soilMask + pebble * 80);
        aImg.data[idx + 2] = clampByte(grassB * (1 - soilMask) + soilB * soilMask + pebble * 70);
        aImg.data[idx + 3] = 255;

        const rVal = clampByte((0.86 + soilMask * 0.08 + (grain - 0.5) * 0.12 - pebble * 0.35) * 255);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 2.1),
      roughness: rough,
    };
  }

  // 4. Geological Rock / Alpine Cliff & Red-Rock Sandstone Strata PBR Suite (512x512)
  function buildRockSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const granite = makeCanvas(size, size);
    const sandstone = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const gCtx = granite.getContext("2d");
    const sCtx = sandstone.getContext("2d");
    const rCtx = rough.getContext("2d");
    const gImg = gCtx.createImageData(size, size);
    const sImg = sCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = tileableFbm(u, v, 6, 3, 541) * 0.14;
        const strata = Math.sin((v * 14 + warp * 12) * Math.PI * 2) * 0.5 + 0.5;
        const crag = tileableFbm(u, v, 10, 4, 577);
        const micro = seededHash(x, y, 601);

        const h = strata * 0.32 + crag * 0.50 + micro * 0.18;
        heights[y * size + x] = h;
        const idx = (y * size + x) * 4;

        // Alpine granite rock with cool mineral veins & lichen hints
        const gLum = 64 + strata * 26 + (crag - 0.5) * 48 + (micro - 0.5) * 20;
        gImg.data[idx] = clampByte(gLum * 0.96);
        gImg.data[idx + 1] = clampByte(gLum * 1.0);
        gImg.data[idx + 2] = clampByte(gLum * 1.10);
        gImg.data[idx + 3] = 255;

        // Red-rock Monument Valley striated sandstone
        const bandWarm = 0.72 + strata * 0.45 + (crag - 0.5) * 0.32;
        sImg.data[idx] = clampByte(176 * bandWarm + (micro - 0.5) * 18);
        sImg.data[idx + 1] = clampByte(88 * bandWarm + (micro - 0.5) * 14);
        sImg.data[idx + 2] = clampByte(52 * bandWarm + (micro - 0.5) * 12);
        sImg.data[idx + 3] = 255;

        const rVal = clampByte((0.80 + (1 - strata) * 0.12 + (micro - 0.5) * 0.14) * 255);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;
      }
    }
    gCtx.putImageData(gImg, 0, 0);
    sCtx.putImageData(sImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    return {
      rockAlbedo: granite,
      sandstoneAlbedo: sandstone,
      rockNormal: heightFieldToNormalCanvas(heights, size, size, 2.8),
      rockRoughness: rough,
    };
  }

  // 5. Architectural Curtain-Wall Glass & Concrete Skyscraper PBR Suite (512x512: Albedo, Emissive, Normal, Roughness, Metalness)
  function buildFacadeSuite() {
    const w = 512;
    const h = 512;
    const albedo = makeCanvas(w, h);
    const emissive = makeCanvas(w, h);
    const rough = makeCanvas(w, h);
    const metal = makeCanvas(w, h);
    const heights = new Float32Array(w * h);

    const aCtx = albedo.getContext("2d");
    const eCtx = emissive.getContext("2d");
    const rCtx = rough.getContext("2d");
    const mCtx = metal.getContext("2d");

    // Brushed architectural concrete/aluminum base with micro-grain
    aCtx.fillStyle = "#1b2333";
    aCtx.fillRect(0, 0, w, h);
    eCtx.fillStyle = "#000000";
    eCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = "rgb(172,172,172)"; // Matte spandrel/pilaster (0.67)
    rCtx.fillRect(0, 0, w, h);
    mCtx.fillStyle = "rgb(165,165,165)"; // Brushed aluminum mullions (0.65)
    mCtx.fillRect(0, 0, w, h);
    heights.fill(0.82);

    // Structural concrete pilasters & horizontal spandrel ledges
    for (let x = 0; x < w; x += 64) {
      aCtx.fillStyle = "#29344a";
      aCtx.fillRect(x, 0, 10, h);
      aCtx.fillStyle = "#364461";
      aCtx.fillRect(x + 2, 0, 3, h);
      rCtx.fillStyle = "rgb(148,148,148)";
      rCtx.fillRect(x, 0, 10, h);
      mCtx.fillStyle = "rgb(208,208,208)";
      mCtx.fillRect(x, 0, 10, h);
      for (let yy = 0; yy < h; yy++) {
        for (let xx = x; xx < Math.min(w, x + 10); xx++) {
          heights[yy * w + xx] = 0.96 + seededHash(xx, yy, 631) * 0.04;
        }
      }
    }
    for (let y = 0; y < h; y += 32) {
      aCtx.fillStyle = "#232e42";
      aCtx.fillRect(0, y, w, 7);
      aCtx.fillStyle = "#111722";
      aCtx.fillRect(0, y + 6, w, 2);
      for (let yy = y; yy < Math.min(h, y + 7); yy++) {
        for (let xx = 0; xx < w; xx++) {
          heights[yy * w + xx] = 0.92;
        }
      }
    }

    let seed = 419;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const cols = 8;
    const rows = 16;
    for (let row = 0; row < rows; row++) {
      const floorActive = rand() > 0.20;
      for (let col = 0; col < cols; col++) {
        const wx = col * 64 + 12;
        const wy = row * 32 + 8;
        const ww = 48;
        const wh = 22;
        const lit = floorActive && rand() > 0.44;

        // Recessed window depth in heightfield for sharp beveled normalMap
        for (let yy = wy; yy < wy + wh; yy++) {
          for (let xx = wx; xx < wx + ww; xx++) {
            const mullion = Math.abs(xx - (wx + ww * 0.5)) < 1.5;
            heights[yy * w + xx] = mullion ? 0.65 : 0.20;
          }
        }

        // Glossy mirror glass roughness (0.09) & dielectric-reflective metalness (0.18)
        rCtx.fillStyle = "rgb(24,24,24)";
        rCtx.fillRect(wx, wy, ww, wh);
        mCtx.fillStyle = "rgb(46,46,46)";
        mCtx.fillRect(wx, wy, ww, wh);

        if (lit) {
          const pick = rand();
          const cTop = pick > 0.78 ? "#00f0ff" : pick > 0.62 ? "#ff2a78" : pick > 0.28 ? "#ffd99a" : "#e6f4ff";
          const cBot = pick > 0.78 ? "#007aa6" : pick > 0.62 ? "#9e0042" : pick > 0.28 ? "#c97b2b" : "#7fa9d9";
          const grad = aCtx.createLinearGradient(wx, wy, wx, wy + wh);
          grad.addColorStop(0, cTop);
          grad.addColorStop(1, cBot);
          aCtx.fillStyle = grad;
          aCtx.fillRect(wx, wy, ww, wh);

          const eGrad = eCtx.createLinearGradient(wx, wy, wx, wy + wh);
          eGrad.addColorStop(0, cTop);
          eGrad.addColorStop(1, cBot);
          eCtx.fillStyle = eGrad;
          eCtx.fillRect(wx, wy, ww, wh);
        } else {
          // Deep obsidian-blue reflective cyberpunk tower glass
          const grad = aCtx.createLinearGradient(wx, wy, wx, wy + wh);
          grad.addColorStop(0, "#101828");
          grad.addColorStop(0.55, "#090d16");
          grad.addColorStop(1, "#142034");
          aCtx.fillStyle = grad;
          aCtx.fillRect(wx, wy, ww, wh);
        }

        // Center vertical sub-mullion bar
        aCtx.fillStyle = "#0b0f17";
        aCtx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
        eCtx.fillStyle = "#000000";
        eCtx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      }
    }

    // Crisp horizontal neon accent bands on metro skyline towers
    eCtx.fillStyle = "#00f0ff";
    eCtx.fillRect(0, 6, w, 3);
    eCtx.fillStyle = "#ff0055";
    eCtx.fillRect(0, 260, w, 3);

    // Subtle concrete & glass micro-grain pass on albedo
    const aData = aCtx.getImageData(0, 0, w, h);
    for (let i = 0; i < w * h; i++) {
      const g = (seededHash(i % w, (i / w) | 0, 673) - 0.5) * 10;
      const idx = i * 4;
      aData.data[idx] = clampByte(aData.data[idx] + g);
      aData.data[idx + 1] = clampByte(aData.data[idx + 1] + g);
      aData.data[idx + 2] = clampByte(aData.data[idx + 2] + g);
    }
    aCtx.putImageData(aData, 0, 0);

    return {
      albedo,
      emissive,
      normal: heightFieldToNormalCanvas(heights, w, h, 2.2),
      roughness: rough,
      metalness: metal,
    };
  }

  // 6. Tree Bark & Organic Pine Foliage PBR Suite (256x256)
  function buildVegetationSuite() {
    const size = 256;
    const bH = new Float32Array(size * size);
    const bAlb = makeCanvas(size, size);
    const bRgh = makeCanvas(size, size);
    const baCtx = bAlb.getContext("2d");
    const brCtx = bRgh.getContext("2d");
    const baImg = baCtx.createImageData(size, size);
    const brImg = brCtx.createImageData(size, size);

    const fH = new Float32Array(size * size);
    const fAlb = makeCanvas(size, size);
    const fRgh = makeCanvas(size, size);
    const faCtx = fAlb.getContext("2d");
    const frCtx = fRgh.getContext("2d");
    const faImg = faCtx.createImageData(size, size);
    const frImg = frCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        // Vertical furrowed tree bark
        const ridge = tileableFbm(u * 2.5, v * 0.4, 8, 4, 701);
        const knot = tileableValueNoise(u, v, 12, 719);
        const grit = seededHash(x, y, 733);
        bH[y * size + x] = ridge * 0.65 + knot * 0.20 + grit * 0.15;
        const bLum = 46 + ridge * 48 + (grit - 0.5) * 18;
        baImg.data[idx] = clampByte(bLum * 1.15);
        baImg.data[idx + 1] = clampByte(bLum * 0.86);
        baImg.data[idx + 2] = clampByte(bLum * 0.62);
        baImg.data[idx + 3] = 255;
        const br = clampByte((0.88 + (1 - ridge) * 0.10) * 255);
        brImg.data[idx] = br;
        brImg.data[idx + 1] = br;
        brImg.data[idx + 2] = br;
        brImg.data[idx + 3] = 255;

        // Layered pine-needle foliage tufts (organic depth & sun-dappled tips)
        const needle = tileableFbm(u, v, 14, 4, 757);
        const tuft = tileableValueNoise(u, v, 32, 769);
        const fine = seededHash(x, y, 787);
        fH[y * size + x] = needle * 0.52 + tuft * 0.30 + fine * 0.18;
        const shade = 0.55 + needle * 0.68 + (fine - 0.5) * 0.16;
        faImg.data[idx] = clampByte(36 * shade);
        faImg.data[idx + 1] = clampByte(88 * shade);
        faImg.data[idx + 2] = clampByte(44 * shade);
        faImg.data[idx + 3] = 255;
        const fr = clampByte((0.78 + (1 - needle) * 0.18) * 255);
        frImg.data[idx] = fr;
        frImg.data[idx + 1] = fr;
        frImg.data[idx + 2] = fr;
        frImg.data[idx + 3] = 255;
      }
    }
    baCtx.putImageData(baImg, 0, 0);
    brCtx.putImageData(brImg, 0, 0);
    faCtx.putImageData(faImg, 0, 0);
    frCtx.putImageData(frImg, 0, 0);

    return {
      barkAlbedo: bAlb,
      barkNormal: heightFieldToNormalCanvas(bH, size, size, 2.6),
      barkRoughness: bRgh,
      foliageAlbedo: fAlb,
      foliageNormal: heightFieldToNormalCanvas(fH, size, size, 2.4),
      foliageRoughness: fRgh,
    };
  }

  // 7. 2x2 Diagonal Twill Carbon Fiber PBR Suite (256x256: Albedo, Normal, Roughness)
  function buildCarbonFiberSuite() {
    const size = 256;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    const cell = 8;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cx = Math.floor(x / cell);
        const cy = Math.floor(y / cell);
        const lx = (x % cell) / cell;
        const ly = (y % cell) / cell;
        // Authentic 2x2 diagonal twill weave pattern
        const phase = (cx + cy) & 3;
        const isWarp = phase < 2;
        const strandCurve = isWarp ? Math.sin(lx * Math.PI) : Math.sin(ly * Math.PI);
        const crossCurve = isWarp ? Math.sin(ly * Math.PI) : Math.sin(lx * Math.PI);
        const fiberStriation = isWarp ? Math.sin(lx * Math.PI * 6) * 0.06 : Math.sin(ly * Math.PI * 6) * 0.06;
        const micro = (seededHash(x, y, 811) - 0.5) * 0.05;

        const h = 0.25 + strandCurve * 0.52 + crossCurve * 0.16 + fiberStriation + micro;
        heights[y * size + x] = h;

        const sheen = isWarp ? 42 + strandCurve * 26 : 26 + strandCurve * 18;
        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(sheen * 0.96);
        aImg.data[idx + 1] = clampByte(sheen * 1.0);
        aImg.data[idx + 2] = clampByte(sheen * 1.08);
        aImg.data[idx + 3] = 255;

        const rVal = clampByte((isWarp ? 0.26 : 0.42) * 255 - strandCurve * 22);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 2.1),
      roughness: rough,
    };
  }

  // 8. Automotive Metallic Flake & Brushed Forged Alloy PBR Suite (256x256)
  function buildAutomotiveMetalSuite() {
    const size = 256;
    const flakeH = new Float32Array(size * size);
    const flakeR = makeCanvas(size, size);
    const frCtx = flakeR.getContext("2d");
    const frImg = frCtx.createImageData(size, size);

    const brushH = new Float32Array(size * size);
    const brushR = makeCanvas(size, size);
    const brCtx = brushR.getContext("2d");
    const brImg = brCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        // Multi-scale metallic paint micro-flake sparkle
        const f1 = seededHash(x, y, 131);
        const f2 = tileableValueNoise(u, v, 64, 157);
        flakeH[y * size + x] = f1 * 0.68 + f2 * 0.32;
        const fRough = clampByte((0.22 + (f1 - 0.5) * 0.14 + (f2 - 0.5) * 0.08) * 255);
        frImg.data[idx] = fRough;
        frImg.data[idx + 1] = fRough;
        frImg.data[idx + 2] = fRough;
        frImg.data[idx + 3] = 255;

        // Brushed radial/linear machined alloy grain for rims & brake rotors
        const streak = tileableValueNoise(u * 0.25, v * 6.0, 16, 853);
        const fineStreak = seededHash(x >> 2, y, 863);
        brushH[y * size + x] = streak * 0.6 + fineStreak * 0.4;
        const bRough = clampByte((0.18 + streak * 0.16 + fineStreak * 0.08) * 255);
        brImg.data[idx] = bRough;
        brImg.data[idx + 1] = bRough;
        brImg.data[idx + 2] = bRough;
        brImg.data[idx + 3] = 255;
      }
    }
    frCtx.putImageData(frImg, 0, 0);
    brCtx.putImageData(brImg, 0, 0);

    return {
      paintFlakeNormal: heightFieldToNormalCanvas(flakeH, size, size, 0.85),
      paintFlakeRoughness: flakeR,
      brushedMetalNormal: heightFieldToNormalCanvas(brushH, size, size, 1.15),
      brushedMetalRoughness: brushR,
    };
  }

  // 9. Tire Rubber Tread & Sidewall PBR Suite (256x256: Albedo, Normal, Roughness)
  function buildTireSuite() {
    const size = 256;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const groove =
          Math.abs(u - 0.24) < 0.045 ||
          Math.abs(u - 0.50) < 0.045 ||
          Math.abs(u - 0.76) < 0.045;
        const chevron = ((v * 14 + Math.abs(u - 0.5) * 3.2) % 1.0) < 0.22;
        const rubberNoise = seededHash(x, y, 211);
        const h = groove ? 0.10 : chevron ? 0.34 : 0.88 + rubberNoise * 0.14;
        heights[y * size + x] = h;

        const lum = (groove ? 18 : chevron ? 24 : 34) + (rubberNoise - 0.5) * 10;
        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(lum);
        aImg.data[idx + 1] = clampByte(lum);
        aImg.data[idx + 2] = clampByte(lum * 1.05);
        aImg.data[idx + 3] = 255;

        const rVal = clampByte((groove ? 0.96 : 0.86 + (rubberNoise - 0.5) * 0.10) * 255);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 2.7),
      roughness: rough,
    };
  }

  // 10. Weathered Barn Timber & Galvanized Diamond-Plate Steel Decking PBR Suite (256x256)
  function buildTimberAndSteelSuite() {
    const size = 256;
    const wH = new Float32Array(size * size);
    const wAlb = makeCanvas(size, size);
    const wRgh = makeCanvas(size, size);
    const waCtx = wAlb.getContext("2d");
    const wrCtx = wRgh.getContext("2d");
    const waImg = waCtx.createImageData(size, size);
    const wrImg = wrCtx.createImageData(size, size);

    const mH = new Float32Array(size * size);
    const mAlb = makeCanvas(size, size);
    const mRgh = makeCanvas(size, size);
    const maCtx = mAlb.getContext("2d");
    const mrCtx = mRgh.getContext("2d");
    const maImg = maCtx.createImageData(size, size);
    const mrImg = mrCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const plankRow = Math.floor(v * 8);
      const plankEdge = (v * 8) % 1 < 0.06;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        // Weathered timber planks
        const grain = tileableFbm(u * 0.5, v * 3.0 + plankRow * 0.17, 8, 3, 911);
        const micro = seededHash(x, y, 929);
        wH[y * size + x] = plankEdge ? 0.12 : 0.62 + grain * 0.28 + micro * 0.10;
        const shade = (plankEdge ? 0.42 : 0.72 + grain * 0.44) + (micro - 0.5) * 0.1;
        waImg.data[idx] = clampByte(132 * shade);
        waImg.data[idx + 1] = clampByte(66 * shade);
        waImg.data[idx + 2] = clampByte(38 * shade);
        waImg.data[idx + 3] = 255;
        const wr = clampByte((0.86 + (1 - grain) * 0.10) * 255);
        wrImg.data[idx] = wr;
        wrImg.data[idx + 1] = wr;
        wrImg.data[idx + 2] = wr;
        wrImg.data[idx + 3] = 255;

        // Corrugated / ribbed steel decking (for jump ramps, festival pylons & barn roofs)
        const corr = Math.sin(u * Math.PI * 24) * 0.5 + 0.5;
        const wear = tileableFbm(u, v, 8, 3, 947);
        mH[y * size + x] = corr * 0.72 + wear * 0.18 + micro * 0.10;
        const mlum = 58 + corr * 34 + (wear - 0.5) * 26 + (micro - 0.5) * 12;
        maImg.data[idx] = clampByte(mlum * 0.94);
        maImg.data[idx + 1] = clampByte(mlum * 1.0);
        maImg.data[idx + 2] = clampByte(mlum * 1.12);
        maImg.data[idx + 3] = 255;
        const mr = clampByte((0.40 + (1 - corr) * 0.24 + (wear - 0.5) * 0.18) * 255);
        mrImg.data[idx] = mr;
        mrImg.data[idx + 1] = mr;
        mrImg.data[idx + 2] = mr;
        mrImg.data[idx + 3] = 255;
      }
    }
    waCtx.putImageData(waImg, 0, 0);
    wrCtx.putImageData(wrImg, 0, 0);
    maCtx.putImageData(maImg, 0, 0);
    mrCtx.putImageData(mrImg, 0, 0);

    return {
      woodAlbedo: wAlb,
      woodNormal: heightFieldToNormalCanvas(wH, size, size, 2.4),
      woodRoughness: wRgh,
      metalDeckAlbedo: mAlb,
      metalDeckNormal: heightFieldToNormalCanvas(mH, size, size, 2.2),
      metalDeckRoughness: mRgh,
    };
  }

  // 11. Alpha-Tested Botanical Conifer / Pine Bough Spray PBR Suite (256x256: Albedo sRGB, Normal & Roughness Linear)
  function buildPineBranchSuite() {
    const size = 256;
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const heights = new Float32Array(size * size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    aCtx.clearRect(0, 0, size, size);
    rCtx.fillStyle = "rgb(208,208,208)";
    rCtx.fillRect(0, 0, size, size);

    // Analytic heightfield + roughness backdrop for crisp needle micro-relief
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = tileableFbm(u, v, 14, 3, 1021);
        const fine = seededHash(x, y, 1031);
        heights[y * size + x] = 0.25 + n * 0.55 + fine * 0.20;
      }
    }

    // Draw central woody branch and forked lateral twigs
    const twigs = [
      { x0: 128, y0: 252, cx: 128, cy: 132, x1: 128, y1: 16, w: 9, needles: 92 },
      { x0: 128, y0: 210, cx: 88, cy: 174, x1: 30, y1: 146, w: 6, needles: 52 },
      { x0: 128, y0: 204, cx: 168, cy: 168, x1: 226, y1: 138, w: 6, needles: 52 },
      { x0: 128, y0: 152, cx: 84, cy: 118, x1: 32, y1: 86, w: 5, needles: 48 },
      { x0: 128, y0: 146, cx: 174, cy: 112, x1: 226, y1: 80, w: 5, needles: 48 },
      { x0: 128, y0: 94, cx: 94, cy: 68, x1: 58, y1: 42, w: 4, needles: 36 },
      { x0: 128, y0: 88, cx: 162, cy: 62, x1: 198, y1: 36, w: 4, needles: 36 },
    ];

    // Layer 1: Deeper shadowed back needles
    for (let t = 0; t < twigs.length; t++) {
      const tw = twigs[t];
      for (let i = 0; i < tw.needles; i++) {
        const frac = (i + 0.5) / tw.needles;
        const inv = 1 - frac;
        const bx = inv * inv * tw.x0 + 2 * inv * frac * tw.cx + frac * frac * tw.x1;
        const by = inv * inv * tw.y0 + 2 * inv * frac * tw.cy + frac * frac * tw.y1;
        const tx = 2 * inv * (tw.cx - tw.x0) + 2 * frac * (tw.x1 - tw.cx);
        const ty = 2 * inv * (tw.cy - tw.y0) + 2 * frac * (tw.y1 - tw.cy);
        const baseAng = Math.atan2(ty, tx);
        const side = i % 2 === 0 ? 1 : -1;
        const spread = (0.48 + seededHash(t * 97 + i, 1, 1051) * 0.62) * side;
        const len = (18 + seededHash(t * 97 + i, 2, 1061) * 28) * (1.0 - frac * 0.36);
        const ang = baseAng + spread;
        const tipX = bx + Math.cos(ang) * len;
        const tipY = by + Math.sin(ang) * len;
        const shade = 0.62 + frac * 0.38 + seededHash(t * 97 + i, 3, 1069) * 0.30;

        aCtx.strokeStyle = `rgb(${clampByte(28 * shade)}, ${clampByte(76 * shade)}, ${clampByte(36 * shade)})`;
        aCtx.lineWidth = 3.2;
        aCtx.beginPath();
        aCtx.moveTo(bx, by);
        aCtx.lineTo(tipX, tipY);
        aCtx.stroke();
      }
    }

    // Layer 2: Woody stem & sub-twigs
    for (let t = 0; t < twigs.length; t++) {
      const tw = twigs[t];
      aCtx.strokeStyle = "#4d3624";
      aCtx.lineWidth = tw.w;
      aCtx.beginPath();
      aCtx.moveTo(tw.x0, tw.y0);
      aCtx.quadraticCurveTo(tw.cx, tw.cy, tw.x1, tw.y1);
      aCtx.stroke();
    }

    // Layer 3: Sun-dappled bright outer evergreen needle tufts
    for (let t = 0; t < twigs.length; t++) {
      const tw = twigs[t];
      for (let i = 0; i < tw.needles; i++) {
        const frac = (i + 0.35) / tw.needles;
        const inv = 1 - frac;
        const bx = inv * inv * tw.x0 + 2 * inv * frac * tw.cx + frac * frac * tw.x1;
        const by = inv * inv * tw.y0 + 2 * inv * frac * tw.cy + frac * frac * tw.y1;
        const tx = 2 * inv * (tw.cx - tw.x0) + 2 * frac * (tw.x1 - tw.cx);
        const ty = 2 * inv * (tw.cy - tw.y0) + 2 * frac * (tw.y1 - tw.cy);
        const baseAng = Math.atan2(ty, tx);
        const side = i % 2 === 0 ? -1 : 1;
        const spread = (0.34 + seededHash(t * 113 + i, 4, 1087) * 0.56) * side;
        const len = (15 + seededHash(t * 113 + i, 5, 1091) * 24) * (1.0 - frac * 0.32);
        const ang = baseAng + spread;
        const tipX = bx + Math.cos(ang) * len;
        const tipY = by + Math.sin(ang) * len;
        const shade = 0.85 + frac * 0.42 + seededHash(t * 113 + i, 6, 1097) * 0.25;

        const grad = aCtx.createLinearGradient(bx, by, tipX, tipY);
        grad.addColorStop(0, `rgb(${clampByte(38 * shade)}, ${clampByte(92 * shade)}, ${clampByte(42 * shade)})`);
        grad.addColorStop(1, `rgb(${clampByte(74 * shade)}, ${clampByte(134 * shade)}, ${clampByte(56 * shade)})`);
        aCtx.strokeStyle = grad;
        aCtx.lineWidth = 2.4;
        aCtx.beginPath();
        aCtx.moveTo(bx, by);
        aCtx.lineTo(tipX, tipY);
        aCtx.stroke();

        rCtx.strokeStyle = "rgb(176,176,176)";
        rCtx.lineWidth = 2.6;
        rCtx.beginPath();
        rCtx.moveTo(bx, by);
        rCtx.lineTo(tipX, tipY);
        rCtx.stroke();
      }
    }

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 2.5),
      roughness: rough,
    };
  }

  // 12. Alpha-Tested Coastal Palm Frond PBR Suite (256x256: Albedo sRGB, Normal & Roughness Linear)
  function buildPalmFrondSuite() {
    const size = 256;
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const heights = new Float32Array(size * size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    aCtx.clearRect(0, 0, size, size);
    rCtx.fillStyle = "rgb(148,148,148)";
    rCtx.fillRect(0, 0, size, size);

    // Striated leaflet pleat heightfield for realistic specular sheen on waxy palm blades
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const rib = Math.abs(u - 0.5) < 0.03 ? 0.92 : Math.sin((v * 26 + Math.abs(u - 0.5) * 9) * Math.PI * 2) * 0.34 + 0.52;
        const vein = tileableValueNoise(u, v, 32, 1117) * 0.16;
        heights[y * size + x] = rib + vein;
      }
    }

    // 32 pairs of serrated arching palm leaflets radiating from central rachis
    const pairs = 32;
    for (let i = 0; i < pairs; i++) {
      const t = (i + 0.5) / pairs;
      const stemY = size - 10 - t * (size - 22);
      const envelope = Math.sin(Math.pow(t, 0.72) * Math.PI);
      const reach = (24 + envelope * 94) * (0.92 + seededHash(i, 1, 1151) * 0.14);
      const droop = 10 + (1 - t) * 26;
      const bladeW = 4.2 + envelope * 4.4;

      for (const side of [-1, 1]) {
        const tipX = 128 + side * reach;
        const tipY = stemY - droop * (0.4 + t * 0.45);
        const midX = 128 + side * reach * 0.54;
        const midY = stemY - droop * 0.78 - 6;

        const shade = 0.84 + t * 0.30 + seededHash(i, side + 3, 1163) * 0.16;
        const grad = aCtx.createLinearGradient(128, stemY, tipX, tipY);
        grad.addColorStop(0, `rgb(${clampByte(48 * shade)}, ${clampByte(106 * shade)}, ${clampByte(38 * shade)})`);
        grad.addColorStop(0.55, `rgb(${clampByte(68 * shade)}, ${clampByte(138 * shade)}, ${clampByte(46 * shade)})`);
        grad.addColorStop(1, `rgb(${clampByte(112 * shade)}, ${clampByte(162 * shade)}, ${clampByte(54 * shade)})`);

        aCtx.fillStyle = grad;
        aCtx.beginPath();
        aCtx.moveTo(128, stemY + bladeW * 0.45);
        aCtx.quadraticCurveTo(midX, midY + bladeW * 0.52, tipX, tipY);
        aCtx.quadraticCurveTo(midX, midY - bladeW * 0.52, 128, stemY - bladeW * 0.45);
        aCtx.closePath();
        aCtx.fill();

        // Crisp central leaflet midrib highlight
        aCtx.strokeStyle = `rgba(${clampByte(138 * shade)}, ${clampByte(182 * shade)}, ${clampByte(76 * shade)}, 0.72)`;
        aCtx.lineWidth = 1.2;
        aCtx.beginPath();
        aCtx.moveTo(128, stemY);
        aCtx.quadraticCurveTo(midX, midY, tipX, tipY);
        aCtx.stroke();

        // Glossy waxy palm roughness (0.48)
        rCtx.strokeStyle = "rgb(122,122,122)";
        rCtx.lineWidth = bladeW * 0.7;
        rCtx.beginPath();
        rCtx.moveTo(128, stemY);
        rCtx.quadraticCurveTo(midX, midY, tipX, tipY);
        rCtx.stroke();
      }
    }

    // Central woody rachis spine
    const stemGrad = aCtx.createLinearGradient(128, size, 128, 8);
    stemGrad.addColorStop(0, "#7c6b3b");
    stemGrad.addColorStop(0.5, "#6b8c3e");
    stemGrad.addColorStop(1, "#8db34b");
    aCtx.strokeStyle = stemGrad;
    aCtx.lineWidth = 6.5;
    aCtx.beginPath();
    aCtx.moveTo(128, size);
    aCtx.lineTo(128, 12);
    aCtx.stroke();

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 2.2),
      roughness: rough,
    };
  }

  // 13. Alpha-Tested Broadleaf Roadside Shrub & Fern Cluster PBR Suite (256x256)
  function buildShrubClusterSuite() {
    const size = 256;
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const heights = new Float32Array(size * size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    aCtx.clearRect(0, 0, size, size);
    rCtx.fillStyle = "rgb(186,186,186)";
    rCtx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const cl = tileableFbm(u, v, 10, 3, 1213);
        const micro = seededHash(x, y, 1223);
        heights[y * size + x] = cl * 0.72 + micro * 0.28;
      }
    }

    // Woody basal stems fanning outward
    for (let s = 0; s < 7; s++) {
      const ang = -Math.PI * 0.5 + (s - 3) * 0.26;
      const sx = 128 + (s - 3) * 8;
      const ex = sx + Math.cos(ang) * 140;
      const ey = size - 8 + Math.sin(ang) * 140;
      aCtx.strokeStyle = "#4c3b28";
      aCtx.lineWidth = 4.5;
      aCtx.beginPath();
      aCtx.moveTo(sx, size);
      aCtx.quadraticCurveTo(sx + (ex - sx) * 0.4, size - 65, ex, ey);
      aCtx.stroke();
    }

    // 78 layered broadleaf botanical leaves (shadowed core -> vibrant sunlit tips)
    const leafCount = 78;
    for (let i = 0; i < leafCount; i++) {
      const t = i / leafCount;
      const radial = (0.14 + seededHash(i, 1, 1249) * 0.80);
      const ang = -Math.PI * 0.08 - seededHash(i, 2, 1259) * Math.PI * 0.84;
      const cx = 128 + Math.cos(ang) * radial * 108;
      const cy = size - 22 + Math.sin(ang) * radial * 195;
      const leafLen = 22 + seededHash(i, 3, 1277) * 26;
      const leafW = leafLen * (0.42 + seededHash(i, 4, 1283) * 0.22);
      const leafRot = ang + (seededHash(i, 5, 1289) - 0.5) * 0.9;

      const tipX = cx + Math.cos(leafRot) * leafLen;
      const tipY = cy + Math.sin(leafRot) * leafLen;
      const perpX = -Math.sin(leafRot) * leafW;
      const perpY = Math.cos(leafRot) * leafW;
      const midX = (cx + tipX) * 0.5;
      const midY = (cy + tipY) * 0.5;

      const shade = 0.62 + t * 0.56 + seededHash(i, 6, 1297) * 0.18;
      const warm = seededHash(i, 7, 1301) > 0.72 ? 1.18 : 1.0;
      const grad = aCtx.createLinearGradient(cx, cy, tipX, tipY);
      grad.addColorStop(0, `rgb(${clampByte(36 * shade * warm)}, ${clampByte(76 * shade)}, ${clampByte(30 * shade)})`);
      grad.addColorStop(1, `rgb(${clampByte(72 * shade * warm)}, ${clampByte(128 * shade)}, ${clampByte(46 * shade)})`);

      aCtx.fillStyle = grad;
      aCtx.beginPath();
      aCtx.moveTo(cx, cy);
      aCtx.quadraticCurveTo(midX + perpX, midY + perpY, tipX, tipY);
      aCtx.quadraticCurveTo(midX - perpX, midY - perpY, cx, cy);
      aCtx.closePath();
      aCtx.fill();

      // Subtle central leaf vein
      aCtx.strokeStyle = `rgba(${clampByte(114 * shade)}, ${clampByte(160 * shade)}, ${clampByte(68 * shade)}, 0.45)`;
      aCtx.lineWidth = 1.1;
      aCtx.beginPath();
      aCtx.moveTo(cx, cy);
      aCtx.lineTo(tipX, tipY);
      aCtx.stroke();

      rCtx.fillStyle = `rgb(${clampByte(150 + (1 - t) * 45)}, ${clampByte(150 + (1 - t) * 45)}, ${clampByte(150 + (1 - t) * 45)})`;
      rCtx.beginPath();
      rCtx.moveTo(cx, cy);
      rCtx.quadraticCurveTo(midX + perpX, midY + perpY, tipX, tipY);
      rCtx.quadraticCurveTo(midX - perpX, midY - perpY, cx, cy);
      rCtx.closePath();
      rCtx.fill();
    }

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 2.3),
      roughness: rough,
    };
  }

  // 14. Pleated Fluted Saguaro Cactus PBR Suite (256x256: Albedo sRGB, Normal & Roughness Linear)
  function buildCactusSuite() {
    const size = 256;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size, size);
    const rough = makeCanvas(size, size);
    const aCtx = albedo.getContext("2d");
    const rCtx = rough.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const ribWave = Math.cos(u * Math.PI * 24); // 12 pronounced vertical pleats
        const ribNorm = ribWave * 0.5 + 0.5;
        const crest = Math.pow(Math.max(0, ribWave), 6);
        const areole = crest * (Math.pow(Math.max(0, Math.sin(v * Math.PI * 36)), 10));
        const skin = tileableFbm(u, v, 10, 3, 1361);
        const micro = seededHash(x, y, 1373);

        heights[y * size + x] = ribNorm * 0.68 + areole * 0.24 + skin * 0.14 + micro * 0.06;

        const shade = 0.68 + ribNorm * 0.42 + (skin - 0.5) * 0.16 + (micro - 0.5) * 0.08;
        const idx = (y * size + x) * 4;
        // Waxy sage-olive saguaro green with sandy-tan spine areole nodes along rib crests
        const rBase = 58 * shade + areole * 124;
        const gBase = 104 * shade + areole * 102;
        const bBase = 52 * shade + areole * 66;
        aImg.data[idx] = clampByte(rBase);
        aImg.data[idx + 1] = clampByte(gBase);
        aImg.data[idx + 2] = clampByte(bBase);
        aImg.data[idx + 3] = 255;

        const rVal = clampByte((0.62 + (1 - ribNorm) * 0.22 + areole * 0.20 + (micro - 0.5) * 0.08) * 255);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    return {
      albedo,
      normal: heightFieldToNormalCanvas(heights, size, size, 3.0),
      roughness: rough,
    };
  }

  // 15. High-Resolution Wild Meadow Grass + Subtle Wildflower PBR Suite (512x512 Albedo sRGB + 256x256 Normal Linear)
  function buildGrassBladeSuite() {
    const size = 512;
    const canvas = makeCanvas(size, size);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);

    const bladeCount = 86;
    for (let i = 0; i < bladeCount; i++) {
      const rx = seededHash(i, 1, 307);
      const rh = seededHash(i, 2, 311);
      const lean = (seededHash(i, 3, 313) - 0.5) * 145;
      const baseX = 24 + rx * (size - 48);
      const height = 190 + rh * 290;
      const width = 10 + seededHash(i, 4, 317) * 14;
      const isDryTip = seededHash(i, 6, 337) > 0.78;

      const grad = ctx.createLinearGradient(baseX, size, baseX + lean, size - height);
      const shade = 0.72 + seededHash(i, 5, 331) * 0.42;
      grad.addColorStop(0, `rgb(${clampByte(28 * shade)}, ${clampByte(56 * shade)}, ${clampByte(24 * shade)})`);
      grad.addColorStop(0.55, `rgb(${clampByte(54 * shade)}, ${clampByte(108 * shade)}, ${clampByte(42 * shade)})`);
      grad.addColorStop(1, isDryTip
        ? `rgb(${clampByte(152 * shade)}, ${clampByte(142 * shade)}, ${clampByte(68 * shade)})`
        : `rgb(${clampByte(104 * shade)}, ${clampByte(152 * shade)}, ${clampByte(58 * shade)})`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - width * 0.5, size);
      ctx.quadraticCurveTo(baseX + lean * 0.45 - width * 0.22, size - height * 0.55, baseX + lean, size - height);
      ctx.quadraticCurveTo(baseX + lean * 0.45 + width * 0.26, size - height * 0.55, baseX + width * 0.5, size);
      ctx.closePath();
      ctx.fill();

      // Occasional delicate coastal wildflower blossom at blade tip
      if (i % 19 === 4) {
        const fx = baseX + lean;
        const fy = size - height;
        ctx.fillStyle = i % 38 === 4 ? "#fef08a" : "#f8fafc";
        ctx.beginPath();
        ctx.arc(fx, fy, 6.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Matching vertical-blade tangent-space normal map (256x256 linear)
    const nSize = 256;
    const gHeights = new Float32Array(nSize * nSize);
    for (let y = 0; y < nSize; y++) {
      const v = y / nSize;
      for (let x = 0; x < nSize; x++) {
        const u = x / nSize;
        const rib = Math.sin(u * Math.PI * 36 + v * 3.0) * 0.42 + 0.5;
        const fine = seededHash(x, y, 1409) * 0.24;
        gHeights[y * nSize + x] = rib * 0.76 + fine;
      }
    }
    return {
      albedo: canvas,
      normal: heightFieldToNormalCanvas(gHeights, nSize, nSize, 1.9),
    };
  }

  function buildSoftShadowCanvas() {
    const size = 128;
    const canvas = makeCanvas(size, size);
    const ctx = canvas.getContext("2d");
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.10, size * 0.5, size * 0.5, size * 0.5);
    grad.addColorStop(0.0, "rgba(0, 0, 0, 0.88)");
    grad.addColorStop(0.58, "rgba(0, 0, 0, 0.62)");
    grad.addColorStop(0.84, "rgba(0, 0, 0, 0.22)");
    grad.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }

  function buildParticleSpriteCanvas() {
    const size = 128;
    const canvas = makeCanvas(size, size);
    const ctx = canvas.getContext("2d");
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 4, size * 0.5, size * 0.5, size * 0.5);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.45, "rgba(255, 255, 255, 0.48)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }

  function buildWaterNormalCanvas() {
    const size = 256;
    const heights = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const w1 = tileableFbm(u, v, 8, 3, 501);
        const ripple = Math.sin(u * Math.PI * 16 + v * Math.PI * 6) * 0.16;
        heights[y * size + x] = w1 * 0.82 + ripple;
      }
    }
    return heightFieldToNormalCanvas(heights, size, size, 1.45);
  }

  function configureTexture(THREE, canvas, opts) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    // Strict PBR colorSpace contract: SRGBColorSpace for color/albedo/emissive, NoColorSpace (linear) for data maps
    tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = opts.anisotropy || 1;
    if (opts.repeatScale) {
      tex.repeat.set(opts.repeatScale[0], opts.repeatScale[1]);
    }
    tex.needsUpdate = true;
    return tex;
  }

  function buildHighwaySignCanvas(routeCode, destination, subline, accentColor) {
    const w = 512;
    const h = 192;
    const canvas = makeCanvas(w, h);
    const ctx = canvas.getContext("2d");

    // Deep retroreflective highway green / oceanic blue sign panel
    ctx.fillStyle = accentColor || "#0f5132";
    ctx.fillRect(0, 0, w, h);

    // Subtle metallic brushed sheen
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(255,255,255,0.12)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.0)");
    grad.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Crisp reflective white border
    ctx.strokeStyle = "#f1f5f9";
    ctx.lineWidth = 7;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    // Route shield badge on left
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(28, 34, 96, 78);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(32, 38, 88, 22);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 13px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("HWY", 76, 49);
    ctx.fillStyle = "#0f172a";
    ctx.font = "900 34px sans-serif";
    ctx.fillText(routeCode || "01", 76, 86);

    // Destination text
    ctx.textAlign = "left";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "900 32px sans-serif";
    ctx.fillText(String(destination || "APEX BAY").slice(0, 18), 144, 62);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "700 20px sans-serif";
    ctx.fillText(String(subline || "SCENIC PASS · 2 KM").slice(0, 24), 144, 102);

    // Twin downward lane arrows
    ctx.fillStyle = "#f8fafc";
    for (const ax of [190, 360]) {
      ctx.fillRect(ax - 7, 126, 14, 24);
      ctx.beginPath();
      ctx.moveTo(ax - 20, 148);
      ctx.lineTo(ax + 20, 148);
      ctx.lineTo(ax, 170);
      ctx.closePath();
      ctx.fill();
    }
    return canvas;
  }

  // 16. Industrial Garage Showroom: Wet Reflective Concrete (Oil/Water Puddles), Radial Brushed Turntable & Midnight City Windows
  function buildGarageFloorSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size, size);
    const aCtx = albedo.getContext("2d");
    const aImg = aCtx.createImageData(size, size);

    const roughness = makeCanvas(size, size);
    const rCtx = roughness.getContext("2d");
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const macro = tileableFbm(u, v, 4, 4, 211);
        const micro = tileableFbm(u, v, 16, 3, 239);
        const grit = seededHash(x, y, 257);
        const puddleField = tileableFbm(u, v, 3, 4, 283);
        const oilSwirl = tileableFbm(u + macro * 0.14, v - macro * 0.12, 5, 3, 307);

        // Concrete slab expansion joints (2x2 poured concrete panels per tile)
        const gx = Math.min(Math.abs((u * 2) % 1), 1 - Math.abs((u * 2) % 1));
        const gy = Math.min(Math.abs((v * 2) % 1), 1 - Math.abs((v * 2) % 1));
        const joint = (gx < 0.0085 || gy < 0.0085) ? 1.0 : 0.0;

        // Smooth oil/water puddle mask
        const puddleRaw = Math.max(0, Math.min(1, (puddleField - 0.44) / 0.20));
        const puddleMask = puddleRaw * puddleRaw * (3 - 2 * puddleRaw);
        const oilMask = Math.max(0, Math.min(1, (oilSwirl - 0.56) / 0.18)) * puddleMask;

        // Flatten surface normals cleanly inside puddles so reflections streak sharp
        const dryH = macro * 0.42 + micro * 0.36 + grit * 0.22 - joint * 0.55;
        const h = dryH * (1.0 - puddleMask * 0.88) + 0.48 * (puddleMask * 0.88);
        heights[y * size + x] = h;

        // Dark architectural wet concrete base with subtle cool-slate & faint oil sheen tint
        const shade = (24 + macro * 17 + micro * 10 + grit * 5) * (1 - puddleMask * 0.36) * (1 - joint * 0.52);
        const oilR = oilMask * 8;
        const oilG = oilMask * 14;
        const oilB = oilMask * 20;

        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(shade * 0.88 + oilR);
        aImg.data[idx + 1] = clampByte(shade * 0.96 + oilG);
        aImg.data[idx + 2] = clampByte(shade * 1.12 + oilB);
        aImg.data[idx + 3] = 255;

        // Roughness map (multiplied by MeshPhysicalMaterial.roughness = 0.15):
        // Puddles -> ultra-glossy mirror sheen; damp concrete surrounds -> richer contrast
        const rNorm = (0.86 + micro * 0.14 + joint * 0.14) * (1.0 - puddleMask * 0.88) + 0.08 * puddleMask;
        const rByte = clampByte(Math.max(0.06, Math.min(1.0, rNorm)) * 255);
        rImg.data[idx] = rByte;
        rImg.data[idx + 1] = rByte;
        rImg.data[idx + 2] = rByte;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normal = heightFieldToNormalCanvas(heights, size, size, 0.95);
    return { albedo, normal, roughness };
  }

  function buildTurntableSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size, size);
    const aCtx = albedo.getContext("2d");
    const aImg = aCtx.createImageData(size, size);

    const roughness = makeCanvas(size, size);
    const rCtx = roughness.getContext("2d");
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x / size) * 2 - 1;
        const ny = (y / size) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const ang = Math.atan2(ny, nx);

        // Sleek architectural satin-brushed gunmetal steel (zero high-frequency moiré rings)
        const satinGrad = 0.5 + Math.sin(r * 26) * 0.06;
        const fineGrain = seededHash(x, y, 331) * 0.05;
        const angSector = ((ang + Math.PI) / (Math.PI * 2)) * 8;
        const seamDist = Math.min(angSector % 1, 1 - (angSector % 1));
        const radialSeam = (seamDist < 0.006 && r > 0.28 && r < 0.96) ? 1.0 : 0.0;
        const ringGroove = (Math.abs(r - 0.88) < 0.006 || Math.abs(r - 0.56) < 0.005) ? 1.0 : 0.0;
        const outerBand = r > 0.89 && r < 0.985 ? 1.0 : 0.0;

        const h = 0.5 + satinGrad * 0.08 + fineGrain - radialSeam * 0.28 - ringGroove * 0.30;
        heights[y * size + x] = h;

        const base = (30 + satinGrad * 14 + fineGrain * 18 - outerBand * 7) * (1 - radialSeam * 0.42) * (1 - ringGroove * 0.40);
        const cyanTrim = (Math.abs(r - 0.88) < 0.0035) ? 1.0 : 0.0;

        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(base * 0.90 + cyanTrim * 10);
        aImg.data[idx + 1] = clampByte(base * 0.98 + cyanTrim * 125);
        aImg.data[idx + 2] = clampByte(base * 1.12 + cyanTrim * 145);
        aImg.data[idx + 3] = 255;

        const rough = Math.max(0.16, Math.min(0.55, 0.24 + outerBand * 0.14 + radialSeam * 0.25 + fineGrain));
        const rByte = clampByte(rough * 255);
        rImg.data[idx] = rByte;
        rImg.data[idx + 1] = rByte;
        rImg.data[idx + 2] = rByte;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normal = heightFieldToNormalCanvas(heights, size, size, 0.32);
    return { albedo, normal, roughness };
  }

  function buildGarageCityEmissiveCanvas() {
    const w = 256;
    const h = 512;
    const c = makeCanvas(w, h);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#04070e";
    ctx.fillRect(0, 0, w, h);

    const cols = 16;
    const rows = 44;
    const cellW = w / cols;
    const cellH = h / rows;
    for (let r = 1; r < rows - 1; r++) {
      const bandOn = seededHash(3, r, 409) > 0.28;
      for (let col = 1; col < cols - 1; col++) {
        const rnd = seededHash(col, r, 419);
        if (!bandOn && rnd < 0.72) continue;
        if (rnd < 0.44) continue;
        const huePick = seededHash(col + 19, r + 7, 433);
        let fill = "#7dd3fc";
        if (huePick > 0.86) fill = "#fbbf24";
        else if (huePick > 0.76) fill = "#f472b6";
        else if (huePick > 0.48) fill = "#e0f7ff";
        else fill = "#38bdf8";
        ctx.globalAlpha = 0.32 + seededHash(col, r, 449) * 0.68;
        ctx.fillStyle = fill;
        ctx.fillRect(col * cellW + 2, r * cellH + 2.5, cellW - 4, cellH - 5);
      }
    }
    ctx.globalAlpha = 1.0;
    return c;
  }

  // 15. Session 13 — Seamless 512x512 Striated Volcanic Basalt Cliff Rock PBR Suite
  function buildIcelandBasaltSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedoCanvas = makeCanvas(size, size);
    const aCtx = albedoCanvas.getContext("2d");
    const aImg = aCtx.createImageData(size, size);

    const roughCanvas = makeCanvas(size, size);
    const rCtx = roughCanvas.getContext("2d");
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Columnar vertical basalt joints + horizontal cooling strata + volcanic micro-pitting
        const colWave = Math.abs(Math.sin((u * 14.0 + tileableFbm(u, v, 4, 2, 701) * 0.45) * Math.PI));
        const colJoint = Math.pow(colWave, 0.38);
        const strata = Math.sin((v * 22.0 + tileableFbm(u, v, 6, 3, 719) * 1.4) * Math.PI) * 0.5 + 0.5;
        const grit = tileableFbm(u, v, 16, 4, 733);
        const frostMask = Math.max(0, Math.min(1, (tileableFbm(u, v, 8, 3, 751) - 0.62) * 3.4 * strata));

        const h = Math.max(0, Math.min(1, colJoint * 0.54 + strata * 0.20 + grit * 0.26));
        heights[y * size + x] = h;

        const baseShade = 22 + h * 36 + (colJoint < 0.25 ? -10 : 0);
        const r = clampByte(baseShade * 0.94 + frostMask * 145);
        const g = clampByte(baseShade * 1.00 + frostMask * 160);
        const b = clampByte(baseShade * 1.12 + frostMask * 178);

        const idx = (y * size + x) * 4;
        aImg.data[idx] = r;
        aImg.data[idx + 1] = g;
        aImg.data[idx + 2] = b;
        aImg.data[idx + 3] = 255;

        const roughVal = clampByte((0.86 - frostMask * 0.28 - (1 - colJoint) * 0.08 + grit * 0.10) * 255);
        rImg.data[idx] = roughVal;
        rImg.data[idx + 1] = roughVal;
        rImg.data[idx + 2] = roughVal;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heights, size, size, 2.35);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  // 16. Session 13 — Seamless 512x512 Fractured Glacial Ice PBR Suite
  function buildGlacialIceSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedoCanvas = makeCanvas(size, size);
    const aCtx = albedoCanvas.getContext("2d");
    const aImg = aCtx.createImageData(size, size);

    const roughCanvas = makeCanvas(size, size);
    const rCtx = roughCanvas.getContext("2d");
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Sharp crystalline ridges + internal stress fractures + trapped frost veins
        const f1 = tileableFbm(u, v, 6, 4, 809);
        const f2 = tileableFbm(u + 0.37, v + 0.21, 12, 3, 823);
        const ridgeA = 1.0 - Math.abs(f1 * 2.0 - 1.0);
        const ridgeB = 1.0 - Math.abs(f2 * 2.0 - 1.0);
        const crack = Math.pow(Math.max(ridgeA, ridgeB), 6.0);
        const facet = Math.floor(f1 * 6.0) / 6.0 * 0.4 + f2 * 0.6;

        const h = Math.max(0, Math.min(1, facet * 0.72 + crack * 0.28));
        heights[y * size + x] = h;

        const r = clampByte(72 + facet * 52 + crack * 115);
        const g = clampByte(148 + facet * 58 + crack * 86);
        const b = clampByte(198 + facet * 44 + crack * 50);

        const idx = (y * size + x) * 4;
        aImg.data[idx] = r;
        aImg.data[idx + 1] = g;
        aImg.data[idx + 2] = b;
        aImg.data[idx + 3] = 255;

        // Smooth glassy ice facets (roughness ~0.16-0.28) with frosty rougher fracture seams (~0.52)
        const roughVal = clampByte((0.18 + (1 - facet) * 0.14 + crack * 0.36) * 255);
        rImg.data[idx] = roughVal;
        rImg.data[idx + 1] = roughVal;
        rImg.data[idx + 2] = roughVal;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heights, size, size, 1.95);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  function buildApexBannerCanvas(titleText, subtitleText) {
    const c = makeCanvas(512, 128);
    const ctx = c.getContext("2d");
    const grad = ctx.createLinearGradient(0, 0, 512, 128);
    grad.addColorStop(0, "#0b1426");
    grad.addColorStop(0.5, "#11223d");
    grad.addColorStop(1, "#0b1426");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 128);

    // Subtle Nordic cyan/amber motorsport border stripes
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(0, 0, 512, 7);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(0, 121, 512, 7);

    // Diagonal racing slash accents
    ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(22 + i * 24, 18);
      ctx.lineTo(38 + i * 24, 18);
      ctx.lineTo(24 + i * 24, 110);
      ctx.lineTo(8 + i * 24, 110);
      ctx.closePath();
      ctx.fill();
    }

    if (typeof ctx.fillText === "function") {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f1f5f9";
      ctx.font = "900 44px sans-serif";
      ctx.fillText(titleText || "APEX HORIZON", 268, 56);
      ctx.fillStyle = "#67e8f9";
      ctx.font = "700 17px sans-serif";
      ctx.fillText(subtitleText || "ICELANDIC VOLCANIC GLACIER CIRCUIT · 5.0 KM", 268, 96);
    }
    return c;
  }

  // Session 14 — Seamless 512x512 Tiled Metro Subway Concrete PBR Suite (Albedo + Normal + Roughness)
  function buildSubwayTileSuite() {
    const N = 512;
    const h = new Float32Array(N * N);
    const cols = 8;
    const rows = 16;
    const cellW = N / cols;
    const cellH = N / rows;

    const albedoCanvas = makeCanvas(N, N);
    const actx = albedoCanvas.getContext("2d");
    const aImg = actx.createImageData(N, N);

    const roughCanvas = makeCanvas(N, N);
    const rctx = roughCanvas.getContext("2d");
    const rImg = rctx.createImageData(N, N);

    for (let y = 0; y < N; y++) {
      const rowIdx = Math.floor(y / cellH);
      const localY = (y % cellH) / cellH;
      const stagger = (rowIdx % 2) * (cellW * 0.5);
      for (let x = 0; x < N; x++) {
        const sx = (x + stagger) % N;
        const colIdx = Math.floor(sx / cellW);
        const localX = (sx % cellW) / cellW;

        const groutX = localX < 0.045 || localX > 0.955;
        const groutY = localY < 0.095 || localY > 0.905;
        const isGrout = groutX || groutY;
        const bevel = Math.min(
          Math.min(localX, 1 - localX) / 0.12,
          Math.min(localY, 1 - localY) / 0.18,
          1.0
        );

        const tileSeed = seededHash(colIdx + 17, rowIdx + 41, 701);
        const grime = tileableFbm(x / N, y / N, 4, 3, 613);
        const micro = seededHash(x * 3, y * 3, 719) * 0.04;
        const hVal = isGrout ? 0.12 : (0.58 + bevel * 0.30 + grime * 0.08 + micro);
        h[y * N + x] = Math.max(0, Math.min(1, hVal));

        // Subtle urban transit accent stripe band near mid-wall
        const isBand = y >= 232 && y <= 278;
        let r, g, b;
        if (isGrout) {
          r = 18;
          g = 24;
          b = 34;
        } else if (isBand) {
          const bandShade = 0.85 + tileSeed * 0.25;
          r = clampByte(24 * bandShade);
          g = clampByte(72 * bandShade);
          b = clampByte(96 * bandShade);
        } else {
          const shade = 0.78 + tileSeed * 0.22 - grime * 0.18;
          r = clampByte(58 * shade);
          g = clampByte(68 * shade);
          b = clampByte(84 * shade);
        }
        const idx = (y * N + x) * 4;
        aImg.data[idx] = r;
        aImg.data[idx + 1] = g;
        aImg.data[idx + 2] = b;
        aImg.data[idx + 3] = 255;

        // Glazed concrete tiles reflect neon streaks cleanly (roughness 0.28..0.48), grout matte (0.88)
        const roughVal = isGrout ? 228 : clampByte((0.28 + grime * 0.22 + tileSeed * 0.08) * 255);
        rImg.data[idx] = roughVal;
        rImg.data[idx + 1] = roughVal;
        rImg.data[idx + 2] = roughVal;
        rImg.data[idx + 3] = 255;
      }
    }
    actx.putImageData(aImg, 0, 0);
    rctx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(h, N, N, 3.6);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  // Session 14 — Holographic Rooftop Billboard ("APEX HORIZON")
  function buildHologramBillboardCanvas(titleText, subtitleText, accentHex) {
    const W = 512, H = 256;
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d");
    const accent = accentHex || "#00f0ff";
    if (ctx) {
      ctx.fillStyle = "#060e1f";
      ctx.fillRect(0, 0, W, H);

      // Subtle synthwave twilight gradient backdrop
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, "rgba(0, 240, 255, 0.20)");
      grad.addColorStop(0.5, "rgba(15, 23, 42, 0.85)");
      grad.addColorStop(1, "rgba(255, 0, 85, 0.22)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Crisp holographic scanlines
      ctx.fillStyle = "rgba(186, 230, 253, 0.06)";
      for (let y = 0; y < H; y += 6) {
        ctx.fillRect(0, y, W, 2);
      }

      // Outer luminous border + telemetry corner brackets
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.strokeRect(10, 10, W - 20, H - 20);
      ctx.fillStyle = "#ff0055";
      ctx.fillRect(10, H - 22, W - 20, 8);

      // Title
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#e0f2fe";
      ctx.font = "900 54px sans-serif";
      ctx.fillText(titleText || "APEX HORIZON", W * 0.5, H * 0.43);

      // Subtitle
      ctx.fillStyle = accent;
      ctx.font = "700 22px sans-serif";
      ctx.fillText(subtitleText || "NEON CANYON · COASTAL CITY", W * 0.5, H * 0.72);
    }
    return c;
  }

  // Session 14 — Vertical Neon Kanji / Synthwave Entertainment District Sign
  function buildNeonSignCanvas(glyphs, subLabel, accentHex) {
    const W = 256, H = 512;
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d");
    const accent = accentHex || "#ff0055";
    const secondary = accent === "#ff0055" ? "#00f0ff" : "#ff0055";
    if (ctx) {
      ctx.fillStyle = "#080d1b";
      ctx.fillRect(0, 0, W, H);

      // Subtle vertical metallic rib stripes
      ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
      for (let x = 16; x < W; x += 24) {
        ctx.fillRect(x, 0, 2, H);
      }

      // Outer neon tube border
      ctx.strokeStyle = accent;
      ctx.lineWidth = 8;
      ctx.strokeRect(12, 12, W - 24, H - 24);
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 3;
      ctx.strokeRect(24, 24, W - 48, H - 48);

      // Top badge bar
      ctx.fillStyle = accent;
      ctx.fillRect(28, 28, W - 56, 36);
      ctx.fillStyle = "#060a14";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "900 20px sans-serif";
      ctx.fillText(subLabel || "NEON BAY", W * 0.5, 46);

      // Vertical neon kanji / katakana glyphs
      const chars = (glyphs || "高速湾岸").split("");
      const startY = 122;
      const stepY = Math.min(88, (H - 170) / Math.max(1, chars.length));
      ctx.font = "900 66px sans-serif";
      ctx.fillStyle = "#f0f9ff";
      for (let i = 0; i < chars.length; i++) {
        ctx.fillText(chars[i], W * 0.5, startY + i * stepY);
      }

      // Bottom glowing synthwave chevron motif
      ctx.fillStyle = secondary;
      ctx.fillRect(42, H - 56, W - 84, 10);
      ctx.fillStyle = accent;
      ctx.fillRect(68, H - 38, W - 136, 6);
    }
    return c;
  }

  // Session 15 — 512x512 Rain-Soaked Japanese Expressway Asphalt (Fine Mineral Aggregate Normal + High-Contrast Puddle Roughness)
  function buildTokyoAsphaltSuite() {
    const N = 512;
    const albedoCanvas = makeCanvas(N, N);
    const wetRoughCanvas = makeCanvas(N, N);
    const aCtx = albedoCanvas.getContext("2d");
    const rCtx = wetRoughCanvas.getContext("2d");
    const aImg = aCtx.createImageData(N, N);
    const rImg = rCtx.createImageData(N, N);
    const heightMap = new Float32Array(N * N);

    for (let y = 0; y < N; y++) {
      const v = y / N;
      for (let x = 0; x < N; x++) {
        const u = x / N;
        const idx = y * N + x;
        const px = idx * 4;

        // Fine Japanese Shuto expressway aggregate + subtle porous drainage micro-grain
        const fineGrain = tileableFbm(u, v, 36, 3, 701);
        const microGrain = seededHash(x, y, 719);
        const macroWear = tileableFbm(u, v, 6, 3, 733);
        const puddleNoise = tileableFbm(u, v, 4, 4, 757);

        // Tire tracks along both left & right expressway lanes collect glossy water film
        const trackL = Math.exp(-Math.pow((u - 0.27) / 0.11, 2));
        const trackR = Math.exp(-Math.pow((u - 0.73) / 0.11, 2));
        const rutMask = Math.max(trackL, trackR);
        const puddleRaw = (puddleNoise - 0.44 + rutMask * 0.24) * 3.1;
        const puddle = puddleRaw < 0 ? 0 : puddleRaw > 1 ? 1 : puddleRaw;

        // Dark charcoal-slate wet asphalt base aligned with #181c24 calibrated pipeline
        let base = 24 + (fineGrain - 0.5) * 14 + (microGrain - 0.5) * 10 + (macroWear - 0.5) * 8;
        base *= (1 - puddle * 0.22);

        let r = base * 0.96;
        let g = base * 1.02;
        let b = base * 1.18;

        // Crisp Japanese expressway lane markings: solid outer white shoulders, dashed white lane dividers, subtle amber center pair
        const outerEdgeL = Math.abs(u - 0.055) < 0.011;
        const outerEdgeR = Math.abs(u - 0.945) < 0.011;
        const centerDouble = (Math.abs(u - 0.491) < 0.006 || Math.abs(u - 0.509) < 0.006);
        const dashOn = (v * 4) % 1 < 0.52;
        const laneDash = dashOn && (Math.abs(u - 0.275) < 0.0055 || Math.abs(u - 0.725) < 0.0055);

        let rough = 0.68 - puddle * 0.54 + (fineGrain - 0.5) * 0.14;
        if (outerEdgeL || outerEdgeR || laneDash) {
          const wear = 0.78 + fineGrain * 0.22;
          r = 188 * wear;
          g = 196 * wear;
          b = 208 * wear;
          rough *= 0.78;
        } else if (centerDouble) {
          const wear = 0.80 + fineGrain * 0.20;
          r = 212 * wear;
          g = 152 * wear;
          b = 46 * wear;
          rough *= 0.76;
        }
        rough = rough < 0.08 ? 0.08 : rough > 0.95 ? 0.95 : rough;

        aImg.data[px] = clampByte(r);
        aImg.data[px + 1] = clampByte(g);
        aImg.data[px + 2] = clampByte(b);
        aImg.data[px + 3] = 255;

        const rv = clampByte(rough * 255);
        rImg.data[px] = rv;
        rImg.data[px + 1] = rv;
        rImg.data[px + 2] = rv;
        rImg.data[px + 3] = 255;

        // Puddles flatten micro-aggregate normal height for crisp neon specular streaks
        heightMap[idx] = (fineGrain * 0.62 + microGrain * 0.38) * (1 - puddle * 0.82);
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heightMap, N, N, 3.2);
    return { albedoCanvas, normalCanvas, wetRoughCanvas };
  }

  // Session 15 — 512x512 Japanese Yamate Concrete Acoustic Tunnel Wall Panels
  function buildTokyoAcousticSuite() {
    const N = 512;
    const albedoCanvas = makeCanvas(N, N);
    const roughCanvas = makeCanvas(N, N);
    const aCtx = albedoCanvas.getContext("2d");
    const rCtx = roughCanvas.getContext("2d");
    const aImg = aCtx.createImageData(N, N);
    const rImg = rCtx.createImageData(N, N);
    const heightMap = new Float32Array(N * N);

    for (let y = 0; y < N; y++) {
      const v = y / N;
      for (let x = 0; x < N; x++) {
        const u = x / N;
        const idx = y * N + x;
        const px = idx * 4;

        // Precast concrete panel seams (4 panels horizontally, 2 tiers vertically)
        const panelX = (u * 4) % 1;
        const panelY = (v * 2) % 1;
        const seamX = panelX < 0.022 || panelX > 0.978;
        const seamY = panelY < 0.025 || panelY > 0.975;

        // Ribbed horizontal sound-absorption acoustic louvers on upper half, smooth reflective tile dado on lower half
        const ribPhase = Math.sin(v * Math.PI * 36);
        const isLowerDado = v > 0.64;
        const isSafetyBand = v > 0.60 && v < 0.645;
        const concreteNoise = tileableFbm(u, v, 12, 3, 811);
        const micro = seededHash(x, y, 829);

        let r = 82 + (concreteNoise - 0.5) * 18 + (micro - 0.5) * 8;
        let g = 90 + (concreteNoise - 0.5) * 18 + (micro - 0.5) * 8;
        let b = 104 + (concreteNoise - 0.5) * 20 + (micro - 0.5) * 8;
        let rough = 0.72 + (concreteNoise - 0.5) * 0.14;
        let h = 0.5 + (concreteNoise - 0.5) * 0.16;

        if (!isLowerDado) {
          // Acoustic fluted concrete slats
          const ribShade = 0.88 + ribPhase * 0.12;
          r *= ribShade;
          g *= ribShade;
          b *= ribShade;
          h += ribPhase * 0.24;
          rough = 0.76;
        } else {
          // Lower glazed ceramic acoustic safety paneling (brighter for tunnel visibility)
          r = 128 + (concreteNoise - 0.5) * 14;
          g = 138 + (concreteNoise - 0.5) * 14;
          b = 152 + (concreteNoise - 0.5) * 16;
          rough = 0.36;
          h = 0.64 + (concreteNoise - 0.5) * 0.06;
        }

        if (isSafetyBand) {
          // Tokyo Shuto cool cyan-blue reflective guide stripe
          r = 56;
          g = 172;
          b = 228;
          rough = 0.24;
          h = 0.72;
        }

        if (seamX || seamY) {
          r *= 0.42;
          g *= 0.44;
          b *= 0.48;
          rough = 0.92;
          h = 0.14;
        }

        aImg.data[px] = clampByte(r);
        aImg.data[px + 1] = clampByte(g);
        aImg.data[px + 2] = clampByte(b);
        aImg.data[px + 3] = 255;

        const rv = clampByte(rough * 255);
        rImg.data[px] = rv;
        rImg.data[px + 1] = rv;
        rImg.data[px + 2] = rv;
        rImg.data[px + 3] = 255;

        heightMap[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heightMap, N, N, 3.6);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  // Session 15 — 512x512 High-Rise Tokyo Commercial Glass-and-Steel Illuminated Window Grids
  function buildTokyoFacadeSuite() {
    const N = 512;
    const albedoCanvas = makeCanvas(N, N);
    const emissiveCanvas = makeCanvas(N, N);
    const roughCanvas = makeCanvas(N, N);
    const aCtx = albedoCanvas.getContext("2d");
    const eCtx = emissiveCanvas.getContext("2d");
    const rCtx = roughCanvas.getContext("2d");
    const aImg = aCtx.createImageData(N, N);
    const eImg = eCtx.createImageData(N, N);
    const rImg = rCtx.createImageData(N, N);
    const heightMap = new Float32Array(N * N);

    const cols = 16;
    const rows = 24;
    for (let y = 0; y < N; y++) {
      const v = y / N;
      const row = Math.floor(v * rows);
      const ry = (v * rows) % 1;
      for (let x = 0; x < N; x++) {
        const u = x / N;
        const col = Math.floor(u * cols);
        const cx = (u * cols) % 1;
        const idx = y * N + x;
        const px = idx * 4;

        const isMullionX = cx < 0.14 || cx > 0.86;
        const isSpandrelY = ry < 0.20 || ry > 0.88;
        const isFrame = isMullionX || isSpandrelY;

        if (isFrame) {
          // Dark anodized steel / architectural concrete curtain-wall frame
          const grain = seededHash(x, y, 911) * 10;
          aImg.data[px] = clampByte(24 + grain);
          aImg.data[px + 1] = clampByte(30 + grain);
          aImg.data[px + 2] = clampByte(44 + grain);
          aImg.data[px + 3] = 255;

          eImg.data[px] = 0;
          eImg.data[px + 1] = 0;
          eImg.data[px + 2] = 0;
          eImg.data[px + 3] = 255;

          const rv = clampByte(0.54 * 255);
          rImg.data[px] = rv;
          rImg.data[px + 1] = rv;
          rImg.data[px + 2] = rv;
          rImg.data[px + 3] = 255;
          heightMap[idx] = 0.84;
        } else {
          // Commercial high-rise glass pane — cohesive floor-by-floor Tokyo Shinjuku/Shibuya architectural office lighting
          const floorSeed = seededHash(0, row, 953);
          const suiteSeed = seededHash(Math.floor(col / 3), row, 947);
          const cellSeed = seededHash(col, row, 961);
          const lit = floorSeed > 0.34 ? suiteSeed > 0.28 : cellSeed > 0.72;
          const blindGrad = 0.70 + (1 - ry) * 0.30;

          aImg.data[px] = 18;
          aImg.data[px + 1] = 28;
          aImg.data[px + 2] = 46;
          aImg.data[px + 3] = 255;

          if (lit) {
            const floorMood = seededHash(11, row, 971);
            let er, eg, eb;
            if (floorMood < 0.56) {
              // Crisp cool Tokyo office fluorescent white-cyan
              er = 186; eg = 224; eb = 246;
            } else if (floorMood < 0.88) {
              // Warm architectural ivory-amber executive floor
              er = 236; eg = 198; eb = 138;
            } else {
              // Sleek cool cyan tech-tower suite
              er = 86; eg = 212; eb = 242;
            }
            const lum = (0.52 + suiteSeed * 0.38) * blindGrad;
            eImg.data[px] = clampByte(er * lum);
            eImg.data[px + 1] = clampByte(eg * lum);
            eImg.data[px + 2] = clampByte(eb * lum);
          } else {
            eImg.data[px] = 5;
            eImg.data[px + 1] = 9;
            eImg.data[px + 2] = 18;
          }
          eImg.data[px + 3] = 255;

          const rv = clampByte(0.14 * 255);
          rImg.data[px] = rv;
          rImg.data[px + 1] = rv;
          rImg.data[px + 2] = rv;
          rImg.data[px + 3] = 255;
          heightMap[idx] = 0.24;
        }
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    eCtx.putImageData(eImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heightMap, N, N, 3.0);
    return { albedoCanvas, emissiveCanvas, normalCanvas, roughCanvas };
  }

  // Session 15 — Authentic Green-and-White Japanese Shuto Expressway Directional Gantry & ETC Toll Signage
  function buildJapaneseExpresswaySignCanvas(routeCode, kanjiDest, romajiDest, subline, accentHex) {
    const W = 512;
    const H = 192;
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d");
    const bgHex = accentHex || "#0b5d3b";

    // Authentic Japanese highway reflective emerald-green board
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, W, H);

    // Subtle reflective highway sheeting vertical sheen
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "rgba(255,255,255,0.12)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.0)");
    grad.addColorStop(1, "rgba(0,0,0,0.18)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Crisp white Japanese expressway double border
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, W - 16, H - 16);

    // Route shield badge (e.g. C1, B, ETC)
    const isEtc = String(routeCode || "").toUpperCase().includes("ETC");
    ctx.fillStyle = isEtc ? "#5b21b6" : "#f8fafc";
    ctx.fillRect(24, 24, 96, 56);
    ctx.fillStyle = isEtc ? "#f8fafc" : bgHex;
    if (ctx.fillText) {
      ctx.font = "900 30px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(routeCode || "C1", 72, 54);

      // Large Kanji destination header + clean Romaji subtitle
      ctx.textAlign = "left";
      ctx.fillStyle = "#ffffff";
      ctx.font = "900 42px sans-serif";
      ctx.fillText(kanjiDest || "渋谷・首都高", 138, 56);

      ctx.fillStyle = "#e2e8f0";
      ctx.font = "700 24px sans-serif";
      ctx.fillText(romajiDest || "SHIBUYA · SHUTO EXPWY", 138, 108);

      ctx.fillStyle = "#fde68a";
      ctx.font = "700 20px sans-serif";
      ctx.fillText(subline || "RAINBOW BRIDGE · DAIKOKU", 28, 156);
    }

    // Directional downward lane arrows
    ctx.fillStyle = "#ffffff";
    for (let ai = 0; ai < 2; ai++) {
      const ax = W - 64 - ai * 44;
      ctx.fillRect(ax - 5, 134, 10, 22);
      ctx.beginPath();
      ctx.moveTo(ax - 14, 154);
      ctx.lineTo(ax + 14, 154);
      ctx.lineTo(ax, 170);
      ctx.closePath();
      ctx.fill();
    }
    return c;
  }

  // Session 16 — Nevada Desert Asphalt PBR Suite (512x512)
  // Coarse sun-weathered mineral aggregate normal map + subtle heat-mirage / oil-sheen roughness map
  // Maintains high-contrast dark asphalt albedo (#1c1e24 base) so calibrated lighting & selective bloom stay crisp.
  function buildNevadaAsphaltSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedoCanvas = makeCanvas(size, size);
    const roughCanvas = makeCanvas(size, size);
    const aCtx = albedoCanvas.getContext("2d");
    const rCtx = roughCanvas.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const macro = tileableFbm(u, v, 4, 4, 811);
        const med = tileableFbm(u, v, 16, 3, 853);
        const coarse = seededHash(x >> 1, y >> 1, 887);
        const micro = seededHash(x, y, 919);

        // Two-lane divided highway wheel-track polish + slight oil-sheen mirage bands
        const track1 = Math.exp(-Math.pow((u - 0.24) / 0.095, 2));
        const track2 = Math.exp(-Math.pow((u - 0.76) / 0.095, 2));
        const wheelWear = Math.max(track1, track2);
        const edgeDust = Math.max(0, 1.0 - Math.min(u, 1.0 - u) / 0.13);

        // Subtle heat-sealed tar crack network (tileable ridge)
        const crackNoise = Math.abs(tileableFbm(u, v, 6, 3, 941) - 0.5);
        const isTarCrack = crackNoise < 0.011;

        const aggregate = coarse * 0.48 + micro * 0.32 + med * 0.20;
        const h = (isTarCrack ? 0.18 : 0.44 + aggregate * 0.46 + (macro - 0.5) * 0.14) - wheelWear * 0.07;
        heights[y * size + x] = h;

        // High-contrast dark desert asphalt (#1c1e24 core with subtle sun-warmed ochre grit near shoulders)
        let baseLum = 28 + (macro - 0.5) * 14 + (aggregate - 0.5) * 20 - wheelWear * 5;
        if (isTarCrack) baseLum *= 0.62;
        const r = clampByte(baseLum * 1.04 + edgeDust * 28 + (coarse > 0.88 ? 10 : 0));
        const g = clampByte(baseLum * 1.00 + edgeDust * 16 + (coarse > 0.88 ? 6 : 0));
        const b = clampByte(baseLum * 1.05 + edgeDust * 6 + (coarse > 0.88 ? 3 : 0));

        const idx = (y * size + x) * 4;
        aImg.data[idx] = r;
        aImg.data[idx + 1] = g;
        aImg.data[idx + 2] = b;
        aImg.data[idx + 3] = 255;

        // Heat-mirage / oil-sheen roughness map: dry dusty edges (~0.84), sun-baked wheel tracks (~0.36-0.48)
        const oilPatch = tileableFbm(u * 2.0, v * 0.5, 4, 3, 977);
        const sheenFactor = wheelWear * 0.34 + (oilPatch > 0.62 ? (oilPatch - 0.62) * 0.42 : 0);
        const rough = Math.max(
          0.32,
          Math.min(0.92, 0.78 - sheenFactor + edgeDust * 0.12 + (aggregate - 0.5) * 0.14 - (isTarCrack ? 0.18 : 0))
        );
        const rByte = clampByte(rough * 255);
        rImg.data[idx] = rByte;
        rImg.data[idx + 1] = rByte;
        rImg.data[idx + 2] = rByte;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    function drawRoadStripe(x, y, w, h, color, roughRgb) {
      aCtx.fillStyle = color;
      aCtx.fillRect(x, y, w, h);
      rCtx.fillStyle = roughRgb;
      rCtx.fillRect(x, y, w, h);
    }

    // Crisp faded desert highway white edge lines
    drawRoadStripe(22, 0, 9, size, "rgba(228, 224, 212, 0.86)", "rgb(142,142,142)");
    drawRoadStripe(size - 31, 0, 9, size, "rgba(228, 224, 212, 0.86)", "rgb(142,142,142)");

    // Route-93 weathered double-amber desert highway centerlines
    drawRoadStripe(size * 0.5 - 11, 0, 7, size, "rgba(245, 158, 11, 0.92)", "rgb(128,128,128)");
    drawRoadStripe(size * 0.5 + 4, 0, 7, size, "rgba(245, 158, 11, 0.92)", "rgb(128,128,128)");

    // Dashed lane passing markers
    for (let y = 18; y < size; y += 96) {
      drawRoadStripe(size * 0.25 - 3, y, 6, 46, "rgba(226, 224, 216, 0.72)", "rgb(146,146,146)");
      drawRoadStripe(size * 0.75 - 3, y, 6, 46, "rgba(226, 224, 216, 0.72)", "rgb(146,146,146)");
    }

    // Transverse desert thermal expansion tar seals
    aCtx.fillStyle = "rgba(15, 16, 20, 0.58)";
    aCtx.fillRect(0, 128, size, 3);
    aCtx.fillRect(0, 384, size, 2);

    const normalCanvas = heightFieldToNormalCanvas(heights, size, size, 1.55);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  // Session 16 — Stratified Mojave Red-Canyon Rock PBR Suite (512x512)
  function buildNevadaCanyonRockSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedoCanvas = makeCanvas(size, size);
    const roughCanvas = makeCanvas(size, size);
    const aCtx = albedoCanvas.getContext("2d");
    const rCtx = roughCanvas.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = (tileableFbm(u, v, 4, 3, 1021) - 0.5) * 0.08;
        const strataPhase = (v + warp) * Math.PI * 2;
        const strata =
          Math.sin(strataPhase * 5.0) * 0.42 +
          Math.sin(strataPhase * 13.0 + 1.1) * 0.28 +
          Math.sin(strataPhase * 27.0 + 2.4) * 0.16;
        const crag = tileableFbm(u, v, 8, 4, 1061);
        const verticalFracture = Math.abs(tileableFbm(u * 2.0, v * 0.5, 6, 3, 1093) - 0.5);
        const fractureCrevice = verticalFracture < 0.028 ? (0.028 - verticalFracture) / 0.028 : 0;
        const grit = seededHash(x, y, 1117);

        const ledge = strata * 0.34 + crag * 0.48 + grit * 0.18 - fractureCrevice * 0.38;
        heights[y * size + x] = ledge;

        // Stratified terracotta, burnt sienna, iron-oxide & desert ochre layers
        const band = strata * 0.5 + 0.5;
        let r = 104 + band * 68 + (crag - 0.5) * 38 + (grit - 0.5) * 16;
        let g = 46 + band * 34 + (crag - 0.5) * 20 + (grit - 0.5) * 10;
        let b = 28 + band * 20 + (crag - 0.5) * 14 + (grit - 0.5) * 8;
        if (fractureCrevice > 0) {
          const shade = 1.0 - fractureCrevice * 0.55;
          r *= shade;
          g *= shade;
          b *= shade;
        }

        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(r);
        aImg.data[idx + 1] = clampByte(g);
        aImg.data[idx + 2] = clampByte(b);
        aImg.data[idx + 3] = 255;

        const rough = Math.max(0.76, Math.min(0.97, 0.86 + (grit - 0.5) * 0.12 + fractureCrevice * 0.08 - band * 0.04));
        const rByte = clampByte(rough * 255);
        rImg.data[idx] = rByte;
        rImg.data[idx + 1] = rByte;
        rImg.data[idx + 2] = rByte;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heights, size, size, 2.25);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  // Session 16 — Brushed Architectural Hydro-Dam Concrete PBR Suite (512x512)
  function buildNevadaConcreteSuite() {
    const size = 512;
    const heights = new Float32Array(size * size);
    const albedoCanvas = makeCanvas(size, size);
    const roughCanvas = makeCanvas(size, size);
    const aCtx = albedoCanvas.getContext("2d");
    const rCtx = roughCanvas.getContext("2d");
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const liftFrac = (v * 8) % 1;
      const isHorizSeam = liftFrac < 0.032 || liftFrac > 0.978;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const panelFrac = (u * 4) % 1;
        const isVertSeam = panelFrac < 0.018 || panelFrac > 0.985;

        // Brushed architectural trowel grain + subtle water weathering streaks
        const macro = tileableFbm(u, v, 4, 4, 1213);
        const brush = tileableFbm(u * 0.5, v * 4.0, 8, 3, 1249);
        const waterStreak = tileableFbm(u * 3.0, v * 0.25, 6, 3, 1289);
        const micro = seededHash(x, y, 1321);

        // Recessed formwork tie-rod dimples centered inside each lift panel
        const tx = Math.abs(panelFrac - 0.5);
        const ty = Math.abs(liftFrac - 0.5);
        const isTieHole = Math.hypot(tx * 2.0, ty) < 0.055;

        const seamDepth = (isHorizSeam ? 0.34 : 0) + (isVertSeam ? 0.24 : 0) + (isTieHole ? 0.40 : 0);
        const h = 0.62 + (macro - 0.5) * 0.16 + (brush - 0.5) * 0.18 + (micro - 0.5) * 0.14 - seamDepth;
        heights[y * size + x] = h;

        // Warm sun-baked Mojave architectural concrete (#8a847b - #a69f93)
        let lum = 142 + (macro - 0.5) * 26 + (brush - 0.5) * 14 + (micro - 0.5) * 12;
        if (waterStreak > 0.62) lum -= (waterStreak - 0.62) * 44;
        if (isHorizSeam || isVertSeam) lum *= 0.72;
        if (isTieHole) lum *= 0.56;

        const idx = (y * size + x) * 4;
        aImg.data[idx] = clampByte(lum * 1.03);
        aImg.data[idx + 1] = clampByte(lum * 0.99);
        aImg.data[idx + 2] = clampByte(lum * 0.92);
        aImg.data[idx + 3] = 255;

        const rough = Math.max(
          0.62,
          Math.min(0.94, 0.78 + (micro - 0.5) * 0.10 + (isHorizSeam || isVertSeam ? 0.10 : 0) - (waterStreak > 0.66 ? 0.08 : 0))
        );
        const rByte = clampByte(rough * 255);
        rImg.data[idx] = rByte;
        rImg.data[idx + 1] = rByte;
        rImg.data[idx + 2] = rByte;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalCanvas = heightFieldToNormalCanvas(heights, size, size, 1.45);
    return { albedoCanvas, normalCanvas, roughCanvas };
  }

  // Session 16 — Vintage Route-93 Desert Motel & Diner Neon Marquee Sign Canvas (512x256)
  function buildDesertMotelSignCanvas(title, subtitle, accentHex) {
    const W = 512;
    const H = 256;
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d");
    const accent = accentHex || "#f59e0b";

    // Dark sun-weathered desert enamel backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#131926");
    bg.addColorStop(0.55, "#1b1420");
    bg.addColorStop(1, "#0d121d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Retro double neon border frame
    ctx.strokeStyle = accent;
    ctx.lineWidth = 7;
    ctx.strokeRect(12, 12, W - 24, H - 24);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // Vintage desert mid-century starburst accents
    ctx.fillStyle = accent;
    for (const sx of [54, W - 54]) {
      ctx.beginPath();
      ctx.arc(sx, 62, 12, 0, Math.PI * 2);
      ctx.fill();
    }

    if (ctx.fillText) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#fef3c7";
      ctx.font = "900 50px sans-serif";
      ctx.fillText(title || "STARLIGHT MOTEL", W * 0.5, H * 0.42);

      ctx.fillStyle = accent;
      ctx.font = "800 26px sans-serif";
      ctx.fillText(subtitle || "US-93 · FUEL · DINER · VACANCY", W * 0.5, H * 0.72);
    }
    return c;
  }

  const TEXTURE_COLORSPACE_SPEC = {
    srgb: [
      "asphaltAlbedo", "tokyoAsphaltAlbedo", "nevadaAsphaltAlbedo", "shoulderAlbedo", "curbAlbedo",
      "terrainAlbedo", "rockAlbedo", "sandstoneAlbedo",
      "basaltAlbedo", "glacialIceAlbedo", "subwayTileAlbedo", "tokyoAcousticAlbedo",
      "nevadaCanyonRockAlbedo", "nevadaConcreteAlbedo",
      "facadeAlbedo", "facadeEmissive", "tokyoFacadeAlbedo", "tokyoFacadeEmissive",
      "barkAlbedo", "foliageAlbedo",
      "foliageBranchAlbedo", "palmFrondAlbedo", "shrubAlbedo", "cactusAlbedo", "grassAlpha",
      "carbonAlbedo", "tireAlbedo",
      "woodAlbedo", "metalDeckAlbedo", "particleSprite",
      "garageFloorAlbedo", "turntableAlbedo", "garageCityEmissive",
    ],
    linear: [
      "asphaltNormal", "asphaltDryRoughness", "asphaltWetRoughness", "asphaltAo",
      "tokyoAsphaltNormal", "tokyoAsphaltWetRoughness",
      "nevadaAsphaltNormal", "nevadaAsphaltRoughness",
      "shoulderNormal", "shoulderRoughness",
      "curbNormal", "curbRoughness",
      "terrainNormal", "terrainRoughness", "terrainAo",
      "rockNormal", "rockRoughness",
      "basaltNormal", "basaltRoughness",
      "glacialIceNormal", "glacialIceRoughness",
      "subwayTileNormal", "subwayTileRoughness",
      "tokyoAcousticNormal", "tokyoAcousticRoughness",
      "nevadaCanyonRockNormal", "nevadaCanyonRockRoughness",
      "nevadaConcreteNormal", "nevadaConcreteRoughness",
      "facadeNormal", "facadeRoughness", "facadeMetalness",
      "tokyoFacadeNormal", "tokyoFacadeRoughness",
      "barkNormal", "barkRoughness", "foliageNormal", "foliageRoughness",
      "foliageBranchNormal", "foliageBranchRoughness",
      "palmFrondNormal", "palmFrondRoughness",
      "shrubNormal", "shrubRoughness",
      "cactusNormal", "cactusRoughness",
      "grassNormal",
      "carbonNormal", "carbonRoughness",
      "paintFlakeNormal", "paintFlakeRoughness",
      "brushedMetalNormal", "brushedMetalRoughness",
      "tireNormal", "tireRoughness",
      "woodNormal", "woodRoughness",
      "metalDeckNormal", "metalDeckRoughness",
      "waterNormal", "contactShadow",
      "garageFloorNormal", "garageFloorRoughness",
      "turntableNormal", "turntableRoughness",
    ],
  };

  function createPbrTextures(THREE, maxAnisotropy) {
    const aniso = Math.min(16, Math.max(1, maxAnisotropy || 4));
    const asphalt = buildAsphaltSuite();
    const tokyoAsphalt = buildTokyoAsphaltSuite();
    const nevadaAsphalt = buildNevadaAsphaltSuite();
    const sc = buildShoulderAndCurbSuite();
    const terrain = buildTerrainSuite();
    const rock = buildRockSuite();
    const basalt = buildIcelandBasaltSuite();
    const glacialIce = buildGlacialIceSuite();
    const subwayTile = buildSubwayTileSuite();
    const tokyoAcoustic = buildTokyoAcousticSuite();
    const nevadaCanyonRock = buildNevadaCanyonRockSuite();
    const nevadaConcrete = buildNevadaConcreteSuite();
    const facade = buildFacadeSuite();
    const tokyoFacade = buildTokyoFacadeSuite();
    const veg = buildVegetationSuite();
    const pineBranch = buildPineBranchSuite();
    const palmFrond = buildPalmFrondSuite();
    const shrub = buildShrubClusterSuite();
    const cactus = buildCactusSuite();
    const grass = buildGrassBladeSuite();
    const carbon = buildCarbonFiberSuite();
    const metal = buildAutomotiveMetalSuite();
    const tire = buildTireSuite();
    const timberSteel = buildTimberAndSteelSuite();
    const garageFloor = buildGarageFloorSuite();
    const turntable = buildTurntableSuite();
    const garageCityEmissiveCanvas = buildGarageCityEmissiveCanvas();

    return {
      // Road Asphalt (Dry & Wet Puddle Roughness + Micro-Crevice AO + Tokyo Rain-Slicked + Nevada Desert Asphalt)
      asphaltAlbedo: configureTexture(THREE, asphalt.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso }),
      asphaltNormal: configureTexture(THREE, asphalt.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      asphaltDryRoughness: configureTexture(THREE, asphalt.dryRoughCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      asphaltWetRoughness: configureTexture(THREE, asphalt.wetRoughCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      asphaltAo: configureTexture(THREE, asphalt.aoCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      tokyoAsphaltAlbedo: configureTexture(THREE, tokyoAsphalt.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso }),
      tokyoAsphaltNormal: configureTexture(THREE, tokyoAsphalt.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      tokyoAsphaltWetRoughness: configureTexture(THREE, tokyoAsphalt.wetRoughCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      nevadaAsphaltAlbedo: configureTexture(THREE, nevadaAsphalt.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso }),
      nevadaAsphaltNormal: configureTexture(THREE, nevadaAsphalt.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      nevadaAsphaltRoughness: configureTexture(THREE, nevadaAsphalt.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso }),

      // Shoulders & Rumble Curbs
      shoulderAlbedo: configureTexture(THREE, sc.shoulderAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [2, 1] }),
      shoulderNormal: configureTexture(THREE, sc.shoulderNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [2, 1] }),
      shoulderRoughness: configureTexture(THREE, sc.shoulderRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [2, 1] }),
      curbAlbedo: configureTexture(THREE, sc.curbAlbedo, { repeat: true, srgb: true, anisotropy: aniso }),
      curbNormal: configureTexture(THREE, sc.curbNormal, { repeat: true, srgb: false, anisotropy: aniso }),
      curbRoughness: configureTexture(THREE, sc.curbRoughness, { repeat: true, srgb: false, anisotropy: aniso }),

      // Mainland Biome Terrain (+ Procedural AO)
      terrainAlbedo: configureTexture(THREE, terrain.albedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [44, 44] }),
      terrainNormal: configureTexture(THREE, terrain.normal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [44, 44] }),
      terrainRoughness: configureTexture(THREE, terrain.roughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [44, 44] }),
      terrainAo: configureTexture(THREE, terrain.roughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [44, 44] }),

      // Alpine Granite, Canyon Sandstone, Icelandic Striated Basalt, Glacial Ice, Subway Tile, Tokyo Acoustic & Nevada Mojave Rock / Dam Concrete (512x512 PBR)
      rockAlbedo: configureTexture(THREE, rock.rockAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [3, 2] }),
      sandstoneAlbedo: configureTexture(THREE, rock.sandstoneAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [3, 2] }),
      rockNormal: configureTexture(THREE, rock.rockNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 2] }),
      rockRoughness: configureTexture(THREE, rock.rockRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 2] }),
      basaltAlbedo: configureTexture(THREE, basalt.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [4, 2] }),
      basaltNormal: configureTexture(THREE, basalt.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      basaltRoughness: configureTexture(THREE, basalt.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      glacialIceAlbedo: configureTexture(THREE, glacialIce.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [3, 2] }),
      glacialIceNormal: configureTexture(THREE, glacialIce.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 2] }),
      glacialIceRoughness: configureTexture(THREE, glacialIce.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 2] }),
      subwayTileAlbedo: configureTexture(THREE, subwayTile.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [4, 2] }),
      subwayTileNormal: configureTexture(THREE, subwayTile.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      subwayTileRoughness: configureTexture(THREE, subwayTile.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      tokyoAcousticAlbedo: configureTexture(THREE, tokyoAcoustic.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [4, 2] }),
      tokyoAcousticNormal: configureTexture(THREE, tokyoAcoustic.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      tokyoAcousticRoughness: configureTexture(THREE, tokyoAcoustic.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      nevadaCanyonRockAlbedo: configureTexture(THREE, nevadaCanyonRock.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [4, 2] }),
      nevadaCanyonRockNormal: configureTexture(THREE, nevadaCanyonRock.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      nevadaCanyonRockRoughness: configureTexture(THREE, nevadaCanyonRock.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      nevadaConcreteAlbedo: configureTexture(THREE, nevadaConcrete.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [4, 2] }),
      nevadaConcreteNormal: configureTexture(THREE, nevadaConcrete.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),
      nevadaConcreteRoughness: configureTexture(THREE, nevadaConcrete.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 2] }),

      // Architectural Curtain-Wall Glass & Concrete Skyscrapers (+ Tokyo Illuminated Window Grids)
      facadeAlbedo: configureTexture(THREE, facade.albedo, { repeat: true, srgb: true, anisotropy: aniso }),
      facadeEmissive: configureTexture(THREE, facade.emissive, { repeat: true, srgb: true, anisotropy: aniso }),
      facadeNormal: configureTexture(THREE, facade.normal, { repeat: true, srgb: false, anisotropy: aniso }),
      facadeRoughness: configureTexture(THREE, facade.roughness, { repeat: true, srgb: false, anisotropy: aniso }),
      facadeMetalness: configureTexture(THREE, facade.metalness, { repeat: true, srgb: false, anisotropy: aniso }),
      tokyoFacadeAlbedo: configureTexture(THREE, tokyoFacade.albedoCanvas, { repeat: true, srgb: true, anisotropy: aniso }),
      tokyoFacadeEmissive: configureTexture(THREE, tokyoFacade.emissiveCanvas, { repeat: true, srgb: true, anisotropy: aniso }),
      tokyoFacadeNormal: configureTexture(THREE, tokyoFacade.normalCanvas, { repeat: true, srgb: false, anisotropy: aniso }),
      tokyoFacadeRoughness: configureTexture(THREE, tokyoFacade.roughCanvas, { repeat: true, srgb: false, anisotropy: aniso }),

      // Photorealistic Botanical Vegetation Suites (Bark, Pine Boughs, Coastal Palm Fronds, Shrubs, Fluted Saguaro Cactus & Meadow Grass)
      barkAlbedo: configureTexture(THREE, veg.barkAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [2, 2] }),
      barkNormal: configureTexture(THREE, veg.barkNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [2, 2] }),
      barkRoughness: configureTexture(THREE, veg.barkRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [2, 2] }),
      foliageAlbedo: configureTexture(THREE, veg.foliageAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [3, 2] }),
      foliageNormal: configureTexture(THREE, veg.foliageNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 2] }),
      foliageRoughness: configureTexture(THREE, veg.foliageRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 2] }),
      foliageBranchAlbedo: configureTexture(THREE, pineBranch.albedo, { repeat: false, srgb: true, anisotropy: aniso }),
      foliageBranchNormal: configureTexture(THREE, pineBranch.normal, { repeat: false, srgb: false, anisotropy: aniso }),
      foliageBranchRoughness: configureTexture(THREE, pineBranch.roughness, { repeat: false, srgb: false, anisotropy: aniso }),
      palmFrondAlbedo: configureTexture(THREE, palmFrond.albedo, { repeat: false, srgb: true, anisotropy: aniso }),
      palmFrondNormal: configureTexture(THREE, palmFrond.normal, { repeat: false, srgb: false, anisotropy: aniso }),
      palmFrondRoughness: configureTexture(THREE, palmFrond.roughness, { repeat: false, srgb: false, anisotropy: aniso }),
      shrubAlbedo: configureTexture(THREE, shrub.albedo, { repeat: false, srgb: true, anisotropy: aniso }),
      shrubNormal: configureTexture(THREE, shrub.normal, { repeat: false, srgb: false, anisotropy: aniso }),
      shrubRoughness: configureTexture(THREE, shrub.roughness, { repeat: false, srgb: false, anisotropy: aniso }),
      cactusAlbedo: configureTexture(THREE, cactus.albedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [1, 2] }),
      cactusNormal: configureTexture(THREE, cactus.normal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [1, 2] }),
      cactusRoughness: configureTexture(THREE, cactus.roughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [1, 2] }),
      grassAlpha: configureTexture(THREE, grass.albedo, { repeat: false, srgb: true, anisotropy: aniso }),
      grassNormal: configureTexture(THREE, grass.normal, { repeat: false, srgb: false, anisotropy: aniso }),

      // Automotive Surfaces: Carbon Twill, Metallic Flake, Brushed Forged Alloy & Tire Rubber
      carbonAlbedo: configureTexture(THREE, carbon.albedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [6, 6] }),
      carbonNormal: configureTexture(THREE, carbon.normal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [6, 6] }),
      carbonRoughness: configureTexture(THREE, carbon.roughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [6, 6] }),
      paintFlakeNormal: configureTexture(THREE, metal.paintFlakeNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [14, 14] }),
      paintFlakeRoughness: configureTexture(THREE, metal.paintFlakeRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [14, 14] }),
      brushedMetalNormal: configureTexture(THREE, metal.brushedMetalNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 4] }),
      brushedMetalRoughness: configureTexture(THREE, metal.brushedMetalRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [4, 4] }),
      tireAlbedo: configureTexture(THREE, tire.albedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [1, 3] }),
      tireNormal: configureTexture(THREE, tire.normal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [1, 3] }),
      tireRoughness: configureTexture(THREE, tire.roughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [1, 3] }),

      // Structures & Props: Barn Timber, Corrugated Steel Decking, Water, Contact Shadow & Particles
      woodAlbedo: configureTexture(THREE, timberSteel.woodAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [2, 2] }),
      woodNormal: configureTexture(THREE, timberSteel.woodNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [2, 2] }),
      woodRoughness: configureTexture(THREE, timberSteel.woodRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [2, 2] }),
      metalDeckAlbedo: configureTexture(THREE, timberSteel.metalDeckAlbedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [3, 3] }),
      metalDeckNormal: configureTexture(THREE, timberSteel.metalDeckNormal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 3] }),
      metalDeckRoughness: configureTexture(THREE, timberSteel.metalDeckRoughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [3, 3] }),
      waterNormal: configureTexture(THREE, buildWaterNormalCanvas(), { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [40, 40] }),
      contactShadow: configureTexture(THREE, buildSoftShadowCanvas(), { repeat: false, srgb: false, anisotropy: 1 }),
      particleSprite: configureTexture(THREE, buildParticleSpriteCanvas(), { repeat: false, srgb: true, anisotropy: 1 }),

      // Main Menu Industrial Garage Showroom: Wet Concrete (Oil/Water Puddles), Radial Brushed Turntable & Midnight City Windows
      garageFloorAlbedo: configureTexture(THREE, garageFloor.albedo, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [7, 7] }),
      garageFloorNormal: configureTexture(THREE, garageFloor.normal, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [7, 7] }),
      garageFloorRoughness: configureTexture(THREE, garageFloor.roughness, { repeat: true, srgb: false, anisotropy: aniso, repeatScale: [7, 7] }),
      turntableAlbedo: configureTexture(THREE, turntable.albedo, { repeat: false, srgb: true, anisotropy: aniso }),
      turntableNormal: configureTexture(THREE, turntable.normal, { repeat: false, srgb: false, anisotropy: aniso }),
      turntableRoughness: configureTexture(THREE, turntable.roughness, { repeat: false, srgb: false, anisotropy: aniso }),
      garageCityEmissive: configureTexture(THREE, garageCityEmissiveCanvas, { repeat: true, srgb: true, anisotropy: aniso, repeatScale: [1, 2] }),
    };
  }

  const api = {
    createPbrTextures,
    buildHighwaySignCanvas,
    buildJapaneseExpresswaySignCanvas,
    buildDesertMotelSignCanvas,
    buildApexBannerCanvas,
    buildHologramBillboardCanvas,
    buildNeonSignCanvas,
    TEXTURE_COLORSPACE_SPEC,
  };
  if (typeof window !== "undefined") {
    window.ApexTextures = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
