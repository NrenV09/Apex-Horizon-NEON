// Apex Horizon — Session 5 Procedural Web Audio Synth (V10/Turbo/Rotary/EV, Rain, Countdown, Radar Chime & Impact)
(function () {
  "use strict";

  const PROFILES = {
    // Legacy & base archetypes
    v10: { wave1: "sawtooth", wave2: "triangle", baseHz: 52, spanHz: 235, harmonic: 1.5, filterMax: 1500 },
    turbo: { wave1: "sawtooth", wave2: "square", baseHz: 46, spanHz: 210, harmonic: 2.0, filterMax: 1650, hasBov: true },
    rotary: { wave1: "sawtooth", wave2: "sawtooth", baseHz: 68, spanHz: 295, harmonic: 1.33, filterMax: 1900, hasBov: true },
    ev: { wave1: "sine", wave2: "triangle", baseHz: 110, spanHz: 520, harmonic: 2.0, filterMax: 2400 },
    rally: { wave1: "square", wave2: "sawtooth", baseHz: 42, spanHz: 190, harmonic: 1.5, filterMax: 1450, hasBov: true },
    v12: { wave1: "sawtooth", wave2: "triangle", baseHz: 76, spanHz: 340, harmonic: 1.5, filterMax: 2300 },
    // 10-Car Real-World Roster Engine Synth Signatures
    i4_turbo: { wave1: "sawtooth", wave2: "square", baseHz: 48, spanHz: 195, harmonic: 2.0, filterMax: 1520, hasBov: true },
    v10_na: { wave1: "sawtooth", wave2: "triangle", baseHz: 58, spanHz: 268, harmonic: 1.667, filterMax: 1820 },
    v8_sc: { wave1: "square", wave2: "sawtooth", baseHz: 38, spanHz: 178, harmonic: 1.5, filterMax: 1480 },
    v6_tt: { wave1: "sawtooth", wave2: "square", baseHz: 46, spanHz: 224, harmonic: 1.5, filterMax: 1720, hasBov: true },
    flat6_gt3: { wave1: "sawtooth", wave2: "sawtooth", baseHz: 64, spanHz: 312, harmonic: 1.5, filterMax: 2150 },
    v8_hybrid: { wave1: "sawtooth", wave2: "triangle", baseHz: 54, spanHz: 256, harmonic: 2.0, filterMax: 1960, hasBov: true },
    v12_hybrid: { wave1: "sawtooth", wave2: "triangle", baseHz: 78, spanHz: 352, harmonic: 1.5, filterMax: 2380 },
    v12_scream: { wave1: "sawtooth", wave2: "sawtooth", baseHz: 82, spanHz: 370, harmonic: 1.5, filterMax: 2480 },
    flat6_tt: { wave1: "sawtooth", wave2: "square", baseHz: 56, spanHz: 274, harmonic: 1.5, filterMax: 2040, hasBov: true },
    w16_quad: { wave1: "sawtooth", wave2: "square", baseHz: 40, spanHz: 245, harmonic: 2.0, filterMax: 2220, hasBov: true },
  };

  function createAudioEngine() {
    let ctx = null;
    let osc1 = null;
    let osc2 = null;
    let osc3 = null;
    let engineFilter = null;
    let engineGain = null;
    let exhaustFilter = null;
    let exhaustGain = null;
    let screechFilter = null;
    let screechGain = null;
    let scrapeGain = null;
    let rainGain = null;
    let tunnelConvolver = null;
    let tunnelReverbSend = null;
    let tunnelReverbWet = null;
    let tunnelReverbActive = false;
    let muted = true;
    let userExplicitMute = false;
    let visibilitySuspended = false;
    let musicVolume = 0.85;
    let sfxVolume = 0.90;
    let activeProfile = "v10";
    let prevThrottle = false;
    let radioIndex = 0; // 0 = Off, 1 = Pulse FM, 2 = Apex Bass, 3 = Sunset Lo-Fi
    let radioAccum = 0;
    let radioStep = 0;
    const RADIO_STATIONS = [
      { id: "off", name: "RADIO OFF", bpm: 0 },
      { id: "pulse", name: "PULSE FM", bpm: 124 },
      { id: "bass", name: "APEX BASS", bpm: 164 },
      { id: "lofi", name: "SUNSET LO-FI", bpm: 92 },
    ];

    function initFromGesture() {
      if (ctx) return true;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();

      osc1 = ctx.createOscillator();
      osc2 = ctx.createOscillator();
      osc3 = ctx.createOscillator();
      osc3.type = "triangle";

      engineFilter = ctx.createBiquadFilter();
      engineFilter.type = "lowpass";
      engineFilter.frequency.value = 460;
      engineFilter.Q.value = 1.8;

      engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;

      const osc3Gain = ctx.createGain();
      osc3Gain.gain.value = 0.55;

      osc1.connect(engineFilter);
      osc2.connect(engineFilter);
      osc3.connect(osc3Gain);
      osc3Gain.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(ctx.destination);
      osc1.start();
      osc2.start();
      osc3.start();

      const bufferSize = ctx.sampleRate;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

      // Filtered noise exhaust rumble tracking RPM & throttle load
      const exhaustSrc = ctx.createBufferSource();
      exhaustSrc.buffer = noiseBuf;
      exhaustSrc.loop = true;
      exhaustFilter = ctx.createBiquadFilter();
      exhaustFilter.type = "lowpass";
      exhaustFilter.frequency.value = 165;
      exhaustFilter.Q.value = 2.4;
      exhaustGain = ctx.createGain();
      exhaustGain.gain.value = 0.0;
      exhaustSrc.connect(exhaustFilter);
      exhaustFilter.connect(exhaustGain);
      exhaustGain.connect(ctx.destination);
      exhaustSrc.start();

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      screechFilter = ctx.createBiquadFilter();
      screechFilter.type = "bandpass";
      screechFilter.frequency.value = 1480;
      screechFilter.Q.value = 6.5;
      screechGain = ctx.createGain();
      screechGain.gain.value = 0.0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(ctx.destination);
      screechSrc.start();

      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = "lowpass";
      rainFilter.frequency.value = 900;
      rainGain = ctx.createGain();
      rainGain.gain.value = 0.0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(ctx.destination);
      rainSrc.start();

      const scrapeSrc = ctx.createBufferSource();
      scrapeSrc.buffer = noiseBuf;
      scrapeSrc.loop = true;
      const scrapeFilter = ctx.createBiquadFilter();
      scrapeFilter.type = "bandpass";
      scrapeFilter.frequency.value = 2350;
      scrapeFilter.Q.value = 3.8;
      scrapeGain = ctx.createGain();
      scrapeGain.gain.value = 0.0;
      scrapeSrc.connect(scrapeFilter);
      scrapeFilter.connect(scrapeGain);
      scrapeGain.connect(ctx.destination);
      scrapeSrc.start();

      // Session 13 — Procedural Stereo Tunnel/Cavern ConvolverNode Reverb Bus
      if (typeof ctx.createConvolver === "function") {
        const sr = ctx.sampleRate || 44100;
        const irLen = Math.max(1024, Math.floor(sr * 1.15));
        const irBuf = ctx.createBuffer(2, irLen, sr);
        for (let ch = 0; ch < 2; ch++) {
          const chData = irBuf.getChannelData(ch);
          let seed = ch === 0 ? 1337 : 7919;
          for (let i = 0; i < irLen; i++) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            const white = (seed / 0xffffffff) * 2 - 1;
            const t = i / irLen;
            const decay = Math.pow(1 - t, 2.75);
            // Early basalt/ice cavern slapback echoes at 32ms, 68ms, 118ms
            const slap =
              (Math.abs(i - Math.floor(sr * (0.032 + ch * 0.004))) < 24 ? 0.55 : 0) +
              (Math.abs(i - Math.floor(sr * (0.068 + ch * 0.006))) < 28 ? 0.35 : 0) +
              (Math.abs(i - Math.floor(sr * (0.118 + ch * 0.005))) < 32 ? 0.22 : 0);
            chData[i] = (white * decay * 0.65) + slap * (white >= 0 ? 1 : -1) * 0.32;
          }
        }
        tunnelConvolver = ctx.createConvolver();
        tunnelConvolver.buffer = irBuf;
        tunnelReverbSend = ctx.createGain();
        tunnelReverbSend.gain.value = 0.85;
        tunnelReverbWet = ctx.createGain();
        tunnelReverbWet.gain.value = 0.0;

        engineGain.connect(tunnelReverbSend);
        exhaustGain.connect(tunnelReverbSend);
        screechGain.connect(tunnelReverbSend);
        tunnelReverbSend.connect(tunnelConvolver);
        tunnelConvolver.connect(tunnelReverbWet);
        tunnelReverbWet.connect(ctx.destination);
      }

      applyProfile(activeProfile);
      return true;
    }

    function applyProfile(name) {
      activeProfile = PROFILES[name] ? name : "v10";
      if (!osc1 || !osc2) return;
      const p = PROFILES[activeProfile];
      osc1.type = p.wave1;
      osc2.type = p.wave2;
      if (osc3) osc3.type = activeProfile === "ev" ? "sine" : "triangle";
    }

    function clampPctToUnit(val, fallback) {
      const n = Number(val);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(0, Math.min(1, n > 1 ? n / 100 : n));
    }

    function setMusicVolume(pct) {
      musicVolume = clampPctToUnit(pct, musicVolume);
      return Math.round(musicVolume * 100);
    }

    function setSfxVolume(pct) {
      sfxVolume = clampPctToUnit(pct, sfxVolume);
      if (sfxVolume <= 0.001) {
        silenceLoops();
      }
      return Math.round(sfxVolume * 100);
    }

    function setMuted(flag) {
      muted = Boolean(flag);
      userExplicitMute = muted;
      if (muted) {
        silenceLoops();
      } else if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return muted;
    }

    function getVolumes() {
      return {
        musicVolume: Math.round(musicVolume * 100),
        sfxVolume: Math.round(sfxVolume * 100),
        muted,
      };
    }

    function playTone(freqStart, freqEnd, dur, gainVal, type, bus) {
      if (!ctx || muted) return;
      const busGain = bus === "music" ? musicVolume : sfxVolume;
      const scaledGain = gainVal * busGain;
      if (scaledGain <= 0.0002) return;
      const now = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type || "sine";
      o.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== freqStart) {
        o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + dur);
      }
      g.gain.setValueAtTime(scaledGain, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now);
      o.stop(now + dur + 0.02);
    }

    function playCountdownBeep(isGo) {
      playTone(isGo ? 880 : 440, isGo ? 990 : 440, isGo ? 0.34 : 0.14, isGo ? 0.08 : 0.06, "triangle");
    }

    function playSpeedTrapChime() {
      playTone(720, 1280, 0.22, 0.06, "sine");
    }

    function playImpactThud() {
      playTone(130, 42, 0.18, 0.10, "triangle");
    }

    function playRewindSweep() {
      playTone(320, 1240, 0.28, 0.065, "sawtooth");
    }

    function playDriftZoneFanfare() {
      playTone(587, 880, 0.26, 0.065, "triangle");
    }

    function playJumpLaunch() {
      playTone(260, 760, 0.22, 0.055, "sine");
    }

    function playJumpLand() {
      playTone(150, 52, 0.20, 0.095, "triangle");
      playTone(640, 1080, 0.24, 0.055, "sine");
    }

    function playBoardSmash() {
      playTone(880, 1520, 0.16, 0.075, "triangle");
      playTone(440, 1120, 0.24, 0.055, "sine");
    }

    function playCameraShutter() {
      playTone(1420, 420, 0.07, 0.06, "square");
    }

    function playSpeedZoneComplete() {
      playTone(523, 784, 0.18, 0.065, "triangle");
      playTone(784, 1046, 0.24, 0.06, "sine");
    }

    function playDuelStart() {
      playTone(392, 587, 0.16, 0.07, "sawtooth");
      playTone(587, 784, 0.22, 0.065, "triangle");
    }

    function playLevelUpFanfare() {
      playTone(523, 659, 0.14, 0.07, "triangle");
      playTone(659, 1046, 0.30, 0.075, "sine");
    }

    function playWheelspinTick() {
      playTone(860, 420, 0.032, 0.04, "triangle");
    }

    function playUpgradeInstall() {
      playTone(340, 680, 0.14, 0.065, "sawtooth");
      playTone(680, 1020, 0.22, 0.065, "triangle");
    }

    function playJackpotFanfare() {
      playTone(523, 784, 0.16, 0.08, "triangle");
      setTimeout(() => playTone(659, 1046, 0.20, 0.08, "triangle"), 110);
      setTimeout(() => playTone(784, 1568, 0.36, 0.085, "sine"), 220);
    }

    function playFastTravel() {
      playTone(220, 980, 0.28, 0.07, "sine");
      playTone(440, 1320, 0.22, 0.045, "triangle");
    }

    function playExhaustPop() {
      playTone(135, 52, 0.065, 0.085, "sawtooth");
      setTimeout(() => playTone(110, 44, 0.05, 0.065, "square"), 55);
    }

    function playPlaylistClaim() {
      playTone(587, 880, 0.14, 0.07, "triangle");
      setTimeout(() => playTone(880, 1175, 0.24, 0.075, "sine"), 95);
    }

    let skillSongActive = false;

    function setSkillSong(active) {
      skillSongActive = Boolean(active);
    }

    function stepRadio(dt, speedKmh) {
      if (!ctx || muted || musicVolume <= 0.001 || (radioIndex === 0 && !skillSongActive)) return;
      const st = radioIndex === 0 ? RADIO_STATIONS[1] : RADIO_STATIONS[radioIndex];
      const tempoBoost = (1 + Math.min(0.08, (speedKmh || 0) / 3600)) * (skillSongActive ? 1.18 : 1.0);
      const stepDur = 60 / (st.bpm * tempoBoost * 4);
      radioAccum += dt;
      if (radioAccum < stepDur) return;
      radioAccum -= stepDur;
      const step = radioStep++ % 16;

      if (st.id === "pulse") {
        const arp = [220, 261.6, 329.6, 392, 261.6, 329.6, 440, 392, 196, 246.9, 293.7, 392, 174.6, 220, 261.6, 349.2];
        if (step % 4 === 0) playTone(125, 42, 0.12, skillSongActive ? 0.068 : 0.055, "sine", "music");
        if (step % 2 === 0) playTone(arp[step] * 0.5, arp[step] * 0.5, 0.11, 0.025, "sawtooth", "music");
        playTone(arp[step], arp[step], 0.09, 0.020, "triangle", "music");
        if (skillSongActive && step % 2 === 1) playTone(arp[step] * 2, arp[step] * 2, 0.075, 0.018, "sine", "music");
      } else if (st.id === "bass") {
        const sub = [55, 55, 0, 65.4, 55, 0, 73.4, 65.4, 49, 49, 0, 61.7, 55, 0, 82.4, 73.4];
        if (step === 0 || step === 10) playTone(140, 44, 0.10, skillSongActive ? 0.072 : 0.06, "sine", "music");
        if (step === 4 || step === 12) playTone(260, 120, 0.08, 0.04, "square", "music");
        if (sub[step] > 0) playTone(sub[step], sub[step], 0.11, 0.036, "sawtooth", "music");
        if (skillSongActive && sub[step] > 0) playTone(sub[step] * 4, sub[step] * 4, 0.07, 0.016, "triangle", "music");
      } else if (st.id === "lofi") {
        const chords = [261.6, 329.6, 392, 493.9, 220, 261.6, 329.6, 392];
        if (step % 8 === 0) {
          const base = chords[(Math.floor(radioStep / 16) % 2) * 4];
          playTone(base, base, 0.55, 0.024, "sine", "music");
          playTone(base * 1.25, base * 1.25, 0.55, 0.020, "triangle", "music");
        }
        if (step === 0 || step === 10) playTone(95, 40, 0.14, 0.042, "sine", "music");
        if (skillSongActive && step % 4 === 2) playTone(523.25, 659.25, 0.10, 0.018, "sine", "music");
      }
    }

    function cycleRadio() {
      initFromGesture();
      if (muted) {
        muted = false;
        if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
      }
      radioIndex = (radioIndex + 1) % RADIO_STATIONS.length;
      radioAccum = 0;
      return RADIO_STATIONS[radioIndex];
    }

    function getRadioStation() {
      return RADIO_STATIONS[radioIndex];
    }

    function silenceLoops() {
      if (!ctx) return;
      const now = ctx.currentTime;
      if (engineGain) engineGain.gain.setTargetAtTime(0, now, 0.03);
      if (exhaustGain) exhaustGain.gain.setTargetAtTime(0, now, 0.03);
      if (screechGain) screechGain.gain.setTargetAtTime(0, now, 0.03);
      if (scrapeGain) scrapeGain.gain.setTargetAtTime(0, now, 0.03);
      if (rainGain) rainGain.gain.setTargetAtTime(0, now, 0.04);
      if (tunnelReverbWet) tunnelReverbWet.gain.setTargetAtTime(0, now, 0.05);
      tunnelReverbActive = false;
    }

    function toggle() {
      if (!initFromGesture()) return false;
      muted = !muted;
      userExplicitMute = muted;
      if (!muted && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      } else if (muted) {
        silenceLoops();
      }
      return !muted;
    }

    function unlockFromGesture() {
      if (!initFromGesture()) return false;
      if (!userExplicitMute) {
        muted = false;
      }
      if (!muted && ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return !muted;
    }

    function update(car, throttleActive, weather) {
      if (car.spec && car.spec.audioProfile && car.spec.audioProfile !== activeProfile) {
        applyProfile(car.spec.audioProfile);
      }
      if (!ctx || !osc1 || !engineGain) return;
      const now = ctx.currentTime;
      if (muted || visibilitySuspended) {
        silenceLoops();
        prevThrottle = throttleActive;
        return;
      }

      const p = PROFILES[activeProfile] || PROFILES.v10;
      if (prevThrottle && !throttleActive && car.rpm > 6200 && p.hasBov) {
        playTone(1650, 620, 0.14, 0.035, "sine");
      }
      prevThrottle = throttleActive;
      const rpmNorm = Math.max(0, Math.min(1, (car.rpm - 900) / 8200));
      const baseFreq = p.baseHz + rpmNorm * p.spanHz;
      const limiterFlutter = car.revLimiterActive ? (Math.sin(now * 92) > 0 ? 1.0 : 0.42) : 1.0;
      const throttleLoad = throttleActive ? 1.0 : 0.0;

      osc1.frequency.setTargetAtTime(baseFreq, now, 0.025);
      osc2.frequency.setTargetAtTime(baseFreq * p.harmonic, now, 0.025);
      if (osc3) {
        osc3.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.025);
      }
      engineFilter.frequency.setTargetAtTime(
        300 + rpmNorm * p.filterMax + throttleLoad * 380 + (car.nitroActive ? 540 : 0),
        now,
        0.035
      );
      engineGain.gain.setTargetAtTime((0.038 + throttleLoad * 0.052 + rpmNorm * 0.015) * limiterFlutter * sfxVolume, now, 0.035);

      // Filtered noise exhaust rumble tracks RPM and throttle load (suppressed on EVs)
      if (exhaustFilter && exhaustGain) {
        const isEv = activeProfile === "ev";
        const exhaustHz = 115 + rpmNorm * 360 + throttleLoad * 185 + (car.nitroActive ? 160 : 0);
        const exhaustLevel = isEv ? 0.0 : (0.014 + throttleLoad * 0.036 + rpmNorm * 0.016) * limiterFlutter * sfxVolume;
        exhaustFilter.frequency.setTargetAtTime(exhaustHz, now, 0.04);
        exhaustGain.gain.setTargetAtTime(exhaustLevel, now, 0.04);
      }

      // Tire screech pitch and volume driven directly by lateral slip angle & per-wheel slip ratio
      if (screechGain) {
        const slipArr = car.tireSlip || [0, 0, 0, 0];
        const maxSlip = Math.max(slipArr[0] || 0, slipArr[1] || 0, slipArr[2] || 0, slipArr[3] || 0);
        const latDeg = Math.max(car.driftAngleDeg || 0, Math.abs(car.rearSlipDeg || 0), Math.abs(car.frontSlipDeg || 0));
        const speedGate = car.speedKmh > 20 ? Math.min(1, (car.speedKmh - 20) / 45) : 0;
        const wetDamp = weather === "rain" ? 0.42 : 1.0;
        const slipIntensity = Math.max(0, (latDeg - 6.5) / 26, (maxSlip - 0.16) / 0.65);
        const screechLevel = Math.min(0.075, slipIntensity * 0.068 * speedGate * wetDamp) * sfxVolume;
        if (screechFilter) {
          const targetScreechHz = 1180 + Math.min(1.0, slipIntensity) * 620 + Math.min(260, (car.speedKmh || 0) * 1.1);
          screechFilter.frequency.setTargetAtTime(targetScreechHz, now, 0.04);
        }
        screechGain.gain.setTargetAtTime(screechLevel, now, 0.04);
      }
      if (scrapeGain) {
        const rubLevel = car.railRubbing && car.speedKmh > 10 ? Math.min(0.065, 0.016 + (car.speedKmh / 260) * 0.048) * sfxVolume : 0;
        scrapeGain.gain.setTargetAtTime(rubLevel, now, 0.04);
      }
      if (rainGain) {
        rainGain.gain.setTargetAtTime((weather === "rain" ? 0.025 : 0.0) * sfxVolume, now, 0.12);
      }
      if (tunnelReverbWet) {
        const inTun = Boolean(car && car.inTunnel);
        tunnelReverbActive = inTun;
        const wetTarget = inTun ? (0.44 * sfxVolume) : 0.0;
        tunnelReverbWet.gain.setTargetAtTime(wetTarget, now, inTun ? 0.08 : 0.14);
      }
      stepRadio(0.016, car.speedKmh || 0);
    }

    function playHorn() {
      playTone(440, 440, 0.24, 0.065, "sawtooth");
      playTone(554.37, 554.37, 0.24, 0.055, "triangle");
    }

    function playShiftClick(isUp) {
      playTone(isUp ? 340 : 480, isUp ? 190 : 620, 0.055, 0.055, "triangle");
    }

    function playLaunchPop() {
      playTone(170, 52, 0.14, 0.11, "sawtooth");
      setTimeout(() => playTone(220, 70, 0.11, 0.08, "square"), 55);
    }

    function playBarnFindFanfare() {
      playTone(392, 523, 0.16, 0.075, "triangle");
      setTimeout(() => playTone(523, 659, 0.18, 0.08, "triangle"), 130);
      setTimeout(() => playTone(659, 784, 0.22, 0.085, "sine"), 260);
      setTimeout(() => playTone(784, 1046, 0.34, 0.09, "sine"), 390);
    }

    function playArcadeRoundClear() {
      playTone(523.25, 659.25, 0.14, 0.08, "triangle");
      setTimeout(() => playTone(659.25, 783.99, 0.16, 0.085, "sine"), 110);
      setTimeout(() => playTone(783.99, 1046.5, 0.24, 0.09, "sine"), 220);
    }

    function playArcadeVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((n, idx) => {
        setTimeout(() => playTone(n, n * 1.02, 0.22, 0.085, idx % 2 === 0 ? "triangle" : "sine"), idx * 105);
      });
    }

    function playSkillSongStart() {
      playTone(329.63, 440, 0.14, 0.075, "sawtooth");
      setTimeout(() => playTone(440, 659.25, 0.18, 0.08, "triangle"), 110);
      setTimeout(() => playTone(659.25, 880, 0.28, 0.085, "sine"), 230);
    }

    function playEliminatorStart() {
      playTone(220, 146.83, 0.18, 0.09, "sawtooth");
      setTimeout(() => playTone(293.66, 220, 0.22, 0.095, "sawtooth"), 150);
      setTimeout(() => playTone(440, 659.25, 0.30, 0.085, "triangle"), 310);
    }

    function playEliminatorKnockout() {
      playTone(185, 92.5, 0.20, 0.10, "sawtooth");
      setTimeout(() => playTone(587.33, 880, 0.22, 0.085, "triangle"), 140);
    }

    function playEliminatorVictory() {
      const notes = [440, 554.37, 659.25, 880, 1108.73, 1318.51];
      notes.forEach((n, idx) => {
        setTimeout(() => playTone(n, n * 1.015, 0.24, 0.09, idx % 2 === 0 ? "triangle" : "sine"), idx * 95);
      });
    }

    function playPerkUnlock() {
      playTone(523.25, 783.99, 0.14, 0.08, "triangle");
      setTimeout(() => playTone(783.99, 1046.5, 0.22, 0.085, "sine"), 105);
    }

    function suspendForVisibility() {
      visibilitySuspended = true;
      silenceLoops();
      if (ctx && typeof ctx.suspend === "function" && ctx.state === "running") {
        try { ctx.suspend().catch(() => {}); } catch (_) {}
      }
    }

    function resumeFromVisibility() {
      visibilitySuspended = false;
      if (ctx && typeof ctx.resume === "function" && ctx.state === "suspended" && !muted && !userExplicitMute) {
        try { ctx.resume().catch(() => {}); } catch (_) {}
      }
    }

    return {
      toggle,
      unlockFromGesture,
      update,
      silenceLoops,
      suspendForVisibility,
      resumeFromVisibility,
      setMusicVolume,
      setSfxVolume,
      setMuted,
      getVolumes,
      cycleRadio,
      getRadioStation,
      setSkillSong,
      playCountdownBeep,
      playSpeedTrapChime,
      playImpactThud,
      playRewindSweep,
      playDriftZoneFanfare,
      playJumpLaunch,
      playJumpLand,
      playBoardSmash,
      playCameraShutter,
      playSpeedZoneComplete,
      playDuelStart,
      playLevelUpFanfare,
      playWheelspinTick,
      playUpgradeInstall,
      playJackpotFanfare,
      playFastTravel,
      playExhaustPop,
      playPlaylistClaim,
      playHorn,
      playShiftClick,
      playLaunchPop,
      playBarnFindFanfare,
      playArcadeRoundClear,
      playArcadeVictory,
      playSkillSongStart,
      playEliminatorStart,
      playEliminatorKnockout,
      playEliminatorVictory,
      playPerkUnlock,
      isMuted: () => muted,
      isVisibilitySuspended: () => visibilitySuspended,
      isTunnelReverbActive: () => tunnelReverbActive,
      getActiveProfile: () => activeProfile,
      getProfiles: () => Object.keys(PROFILES),
    };
  }

  window.ApexAudio = { createAudioEngine, PROFILES };
})();
