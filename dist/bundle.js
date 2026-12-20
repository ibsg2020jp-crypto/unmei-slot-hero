"use strict";
(() => {
  // src/phaser-shim.ts
  var phaserGlobal = globalThis.Phaser;
  var phaser_shim_default = phaserGlobal;

  // src/audio.ts
  var AudioController = class _AudioController {
    constructor() {
      this.unlocked = false;
      this.bgmMuted = false;
      this.sfxMuted = false;
      this.currentTrack = "none";
      this.bgmMap = /* @__PURE__ */ new Map();
      this.ctx = null;
      this.sfxBuffers = /* @__PURE__ */ new Map();
      this.loadingSfx = false;
      // Synthesized SE (WebAudio, no audio files): voice bookkeeping so rapid
      // repeated triggers can never stack into a broken wall of sound.
      this.synthVoices = 0;
      this.liveSynth = /* @__PURE__ */ new Set();
    }
    static {
      this.SYNTH_VOICE_CAP = 22;
    }
    unlock() {
      if (this.unlocked) return;
      this.unlocked = true;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC && !this.ctx) {
          this.ctx = new AC();
        }
        if (this.ctx && this.ctx.state === "suspended") {
          void this.ctx.resume();
        }
      } catch {
      }
      if (!this.loadingSfx) {
        this.loadingSfx = true;
        void this.preloadAllSfx();
      }
      if (this.currentTrack !== "none") {
        this.playBgm(this.currentTrack);
      }
    }
    async preloadAllSfx() {
      if (!this.ctx) return;
      const names = [
        "tick",
        "reel_stop",
        "roll_normal",
        "roll_lucky",
        "jackpot",
        "reroll",
        "jump",
        "double_jump",
        "attack",
        "enemy_pop",
        "hurt",
        "coin",
        "booster",
        "dash",
        "goal",
        "click"
      ];
      await Promise.all(
        names.map(async (name) => {
          try {
            const resp = await fetch(`assets/audio/sfx_${name}.wav`);
            if (!resp.ok) return;
            const buf = await resp.arrayBuffer();
            if (this.ctx) {
              const decoded = await this.ctx.decodeAudioData(buf);
              this.sfxBuffers.set(name, decoded);
            }
          } catch {
          }
        })
      );
    }
    isMuted() {
      return this.bgmMuted && this.sfxMuted;
    }
    isBgmMuted() {
      return this.bgmMuted;
    }
    isSfxMuted() {
      return this.sfxMuted;
    }
    setBgmMuted(m) {
      this.bgmMuted = m;
      for (const el of this.bgmMap.values()) {
        el.muted = m;
      }
    }
    setSfxMuted(m) {
      this.sfxMuted = m;
    }
    toggleMute() {
      const next = !this.isMuted();
      this.setBgmMuted(next);
      this.setSfxMuted(next);
      return next;
    }
    playBgm(track) {
      this.currentTrack = track;
      for (const [key, el2] of this.bgmMap.entries()) {
        if (key !== track) {
          el2.pause();
        }
      }
      if (track === "none" || !this.unlocked) return;
      let el = this.bgmMap.get(track);
      if (!el) {
        el = new Audio(`assets/audio/bgm_${track}.mp3`);
        el.loop = true;
        el.volume = 0.34;
        el.muted = this.bgmMuted;
        this.bgmMap.set(track, el);
      }
      el.muted = this.bgmMuted;
      if (el.paused) {
        void el.play().catch(() => {
        });
      }
    }
    playSfx(name, volume = 0.55) {
      if (this.sfxMuted || !this.unlocked || !this.ctx) return;
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      const buf = this.sfxBuffers.get(name);
      if (!buf) return;
      try {
        const src = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        gain.gain.value = volume;
        src.buffer = buf;
        src.connect(gain);
        gain.connect(this.ctx.destination);
        src.start(0);
      } catch {
      }
    }
    // ================= Synthesized slot SE (WebAudio, self-made) =================
    // Pachislot-style "キュイン" sounds synthesized from oscillators — no
    // external audio files. Volumes are kept modest and a voice cap keeps
    // rapid repeated triggers from stacking into noise.
    tone(opts) {
      if (this.sfxMuted || !this.unlocked || !this.ctx) return;
      if (this.synthVoices >= _AudioController.SYNTH_VOICE_CAP) return;
      const ctx = this.ctx;
      if (ctx.state === "suspended") void ctx.resume();
      const t0 = ctx.currentTime + (opts.delay ?? 0);
      try {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const peak = opts.gain ?? 0.12;
        osc.type = opts.type ?? "triangle";
        osc.frequency.setValueAtTime(Math.max(30, opts.from), t0);
        if (opts.to !== void 0) {
          if (opts.curve === "lin") {
            osc.frequency.linearRampToValueAtTime(Math.max(30, opts.to), t0 + opts.dur);
          } else {
            osc.frequency.exponentialRampToValueAtTime(Math.max(30, opts.to), t0 + opts.dur);
          }
        }
        g.gain.setValueAtTime(1e-4, t0);
        g.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(1e-4, t0 + opts.dur);
        osc.connect(g);
        g.connect(ctx.destination);
        this.synthVoices += 1;
        const voice = { osc, gain: g };
        this.liveSynth.add(voice);
        osc.onended = () => {
          this.synthVoices = Math.max(0, this.synthVoices - 1);
          this.liveSynth.delete(voice);
        };
        osc.start(t0);
        osc.stop(t0 + opts.dur + 0.05);
      } catch {
      }
    }
    /** Cut every synthesized tone immediately (slot-skip: the rolling /
     *  lock sounds stop the moment the presentation is skipped). */
    stopSynth() {
      if (!this.ctx) {
        this.liveSynth.clear();
        return;
      }
      const now = this.ctx.currentTime;
      for (const v of this.liveSynth) {
        try {
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setTargetAtTime(1e-4, now, 0.015);
          v.osc.stop(now + 0.05);
          v.gain.disconnect();
        } catch {
        }
      }
      this.liveSynth.clear();
    }
    /** Shortened ability fanfare for the skip path: the jackpot moment
     *  still gets a flash of sound, never the full 1.4s sequence. */
    synthAbilityShort() {
      this.tone({ from: 784, to: 1568, dur: 0.16, type: "triangle", gain: 0.12 });
      this.tone({ from: 1568, dur: 0.22, type: "sine", gain: 0.08, delay: 0.1 });
    }
    /** Spin start: rising sweep (decline: low, dull fall). */
    synthSpinStart(decline = false) {
      if (decline) {
        this.tone({ from: 420, to: 150, dur: 0.38, type: "triangle", gain: 0.13 });
        this.tone({ from: 210, to: 90, dur: 0.42, type: "sine", gain: 0.1, delay: 0.03 });
      } else {
        this.tone({ from: 280, to: 920, dur: 0.28, type: "sawtooth", gain: 0.05 });
        this.tone({ from: 560, to: 1500, dur: 0.3, type: "triangle", gain: 0.09, delay: 0.02 });
      }
    }
    /** Rolling tick — very short, very quiet. */
    synthTick(step = 0) {
      this.tone({ from: 1150 + step * 30, dur: 0.03, type: "square", gain: 0.028 });
    }
    /**
     * Lock sound: the "キュイン" — two quick rising notes, pachislot-style.
     * Pitch climbs with the lock index; big values add a higher third note.
     * Decline locks are the mirror image: low, dull, descending.
     */
    synthLock(index, big = false, decline = false) {
      if (decline) {
        const base2 = 300 - index * 14;
        this.tone({ from: base2, to: base2 * 0.72, dur: 0.16, type: "triangle", gain: 0.12 });
        this.tone({ from: base2 * 0.72, to: base2 * 0.5, dur: 0.2, type: "sine", gain: 0.1, delay: 0.09 });
        if (big) this.tone({ from: 130, to: 70, dur: 0.34, type: "sine", gain: 0.13, delay: 0.05 });
        return;
      }
      const base = 620 * Math.pow(1.045, index);
      this.tone({ from: base, to: base * 1.5, dur: 0.07, type: "triangle", gain: 0.11 });
      this.tone({ from: base * 1.5, to: base * 2.02, dur: 0.11, type: "triangle", gain: 0.12, delay: 0.055 });
      this.tone({ from: base * 2.02, dur: 0.09, type: "sine", gain: 0.07, delay: 0.055 });
      if (big) {
        this.tone({ from: base * 2.02, to: base * 2.7, dur: 0.13, type: "triangle", gain: 0.12, delay: 0.13 });
        this.tone({ from: base * 3, dur: 0.16, type: "sine", gain: 0.08, delay: 0.2 });
      }
    }
    /** Lucky / jackpot year fanfare: higher kyuu-in + arpeggio. */
    synthTier(tier) {
      const base = tier === "jackpot" ? 780 : 700;
      this.tone({ from: base, to: base * 1.5, dur: 0.08, type: "triangle", gain: 0.12 });
      this.tone({ from: base * 1.5, to: base * 2.1, dur: 0.12, type: "triangle", gain: 0.12, delay: 0.06 });
      const arp = tier === "jackpot" ? [1, 1.25, 1.5, 2, 2.5] : [1, 1.25, 1.5];
      arp.forEach((m, i) => {
        this.tone({ from: 523 * m, dur: 0.16, type: "square", gain: 0.045, delay: 0.14 + i * 0.07 });
        this.tone({ from: 523 * m * 2, dur: 0.12, type: "sine", gain: 0.05, delay: 0.14 + i * 0.07 });
      });
    }
    /** Special-ability manifestation: the top-tier fanfare. */
    synthAbility() {
      const seq = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568];
      seq.forEach((f, i) => {
        this.tone({ from: f, dur: 0.34, type: "triangle", gain: 0.11, delay: i * 0.085 });
        this.tone({ from: f / 2, dur: 0.3, type: "sine", gain: 0.06, delay: i * 0.085 });
      });
      [1046.5, 1318.5, 1568, 2093].forEach((f) => {
        this.tone({ from: f, dur: 0.85, type: "sine", gain: 0.05, delay: 0.55 });
      });
      this.tone({ from: 1800, to: 3400, dur: 0.5, type: "sine", gain: 0.05, delay: 0.5 });
    }
    /** Decline spin finish: a heavy, dull descent. */
    synthDeclineEnd(bigLoss = false) {
      this.tone({ from: 260, to: 120, dur: 0.5, type: "triangle", gain: 0.13 });
      this.tone({ from: 130, to: 65, dur: 0.6, type: "sine", gain: 0.11, delay: 0.08 });
      if (bigLoss) this.tone({ from: 90, to: 48, dur: 0.8, type: "sine", gain: 0.12, delay: 0.15 });
    }
  };
  var audio = new AudioController();

  // src/platform.ts
  var SAVE_KEY = "saved_heroes_v1";
  var RECORD_KEY = "hero_records_v1";
  var memoryFallback = /* @__PURE__ */ new Map();
  async function storageGet(key, defaultValue) {
    const pf = window.pillowfort?.storage;
    if (pf) {
      try {
        const val = await Promise.race([
          pf.get(key, defaultValue),
          new Promise((resolve) => setTimeout(() => resolve(defaultValue), 900))
        ]);
        return val === null || val === void 0 ? defaultValue : val;
      } catch {
        return defaultValue;
      }
    }
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw);
    } catch {
    }
    return memoryFallback.has(key) ? memoryFallback.get(key) : defaultValue;
  }
  async function storageSet(key, value) {
    const pf = window.pillowfort?.storage;
    if (pf) {
      try {
        await pf.set(key, value);
        return;
      } catch {
      }
    }
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
    }
    memoryFallback.set(key, value);
  }
  async function loadRecords() {
    const rec = await storageGet(RECORD_KEY, {});
    return {
      bestScore: typeof rec?.bestScore === "number" && Number.isFinite(rec.bestScore) ? rec.bestScore : 0,
      clears: typeof rec?.clears === "number" && Number.isFinite(rec.clears) ? rec.clears : 0,
      totalRebirths: typeof rec?.totalRebirths === "number" && Number.isFinite(rec.totalRebirths) ? rec.totalRebirths : 0
    };
  }
  async function saveRecords(rec) {
    await storageSet(RECORD_KEY, rec);
  }
  var FRONTIER_KEY = "cleared_stages_v1";
  async function loadFrontierStage() {
    const v = await storageGet(FRONTIER_KEY, 0);
    return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
  }
  async function saveFrontierStage(maxClearedStage) {
    await storageSet(FRONTIER_KEY, Math.max(0, Math.floor(maxClearedStage)));
  }
  var DIFFICULTY_KEY = "difficulty_v1";
  async function saveDifficulty(level) {
    await storageSet(DIFFICULTY_KEY, Math.min(6, Math.max(1, Math.floor(level))));
  }
  var AUDIO_KEY = "audio_settings_v1";
  async function loadAudioSettings() {
    const v = await storageGet(AUDIO_KEY, {});
    return {
      bgmOn: typeof v?.bgmOn === "boolean" ? v.bgmOn : true,
      sfxOn: typeof v?.sfxOn === "boolean" ? v.sfxOn : true
    };
  }
  async function saveAudioSettings(s) {
    await storageSet(AUDIO_KEY, { bgmOn: !!s.bgmOn, sfxOn: !!s.sfxOn });
  }
  var DISPLAY_KEY = "display_settings_v1";
  async function loadDisplaySettings() {
    const v = await storageGet(DISPLAY_KEY, {});
    return { cutinOn: typeof v?.cutinOn === "boolean" ? v.cutinOn : true };
  }
  async function saveDisplaySettings(s) {
    await storageSet(DISPLAY_KEY, { cutinOn: !!s.cutinOn });
  }
  var SHOP_KEY = "shop_v1";
  async function loadShopData() {
    const v = await storageGet(SHOP_KEY, {});
    const nonNeg = (n) => typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    return {
      coins: nonNeg(v?.coins),
      herbs: nonNeg(v?.herbs),
      powerPotions: nonNeg(v?.powerPotions),
      tutorialSeen: v?.tutorialSeen === true
    };
  }
  async function saveShopData(s) {
    await storageSet(SHOP_KEY, {
      coins: Math.max(0, Math.floor(s.coins)),
      herbs: Math.max(0, Math.floor(s.herbs)),
      powerPotions: Math.max(0, Math.floor(s.powerPotions)),
      tutorialSeen: !!s.tutorialSeen
    });
  }
  async function storageRemove(key) {
    const pf = window.pillowfort?.storage;
    if (pf) {
      try {
        if (typeof pf.remove === "function") await pf.remove(key);
        else if (typeof pf.delete === "function") await pf.delete(key);
      } catch {
      }
    }
    try {
      window.localStorage.removeItem(key);
    } catch {
    }
    memoryFallback.delete(key);
  }
  async function resetAllPlayerData() {
    for (const key of [SAVE_KEY, RECORD_KEY, FRONTIER_KEY, DIFFICULTY_KEY, AUDIO_KEY, DISPLAY_KEY, SHOP_KEY]) {
      await storageRemove(key);
    }
  }
  function setTouchControls(controls) {
    try {
      window.pillowfort?.gamepad?.setControls(controls);
    } catch {
    }
  }
  function installAntiZoomGuards() {
    const preventMulti = (e) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    };
    let lastTouchEnd = 0;
    const preventDoubleTap = (e) => {
      const target = e.target;
      if (target && (target.tagName === "INPUT" || target.closest(".modal-scroll"))) {
        return;
      }
      const now = Date.now();
      if (now - lastTouchEnd <= 300) {
        e.preventDefault();
      }
      lastTouchEnd = now;
    };
    document.addEventListener("touchstart", preventMulti, { passive: false });
    document.addEventListener("touchmove", preventMulti, { passive: false });
    document.addEventListener("touchend", preventDoubleTap, { passive: false });
    document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
    document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });
  }
  function installScaleRecovery(game) {
    let timer = null;
    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    const recover = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (w === lastW && h === lastH) return;
        lastW = w;
        lastH = h;
        try {
          game.scale.resize(w, h);
          game.scale.refresh();
        } catch {
        }
      }, 120);
    };
    window.addEventListener("resize", recover);
    window.addEventListener("orientationchange", recover);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) recover();
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", recover);
    }
  }

  // src/scenes/BackgroundHelper.ts
  function enableTileSpriteHardwareRepeat(game) {
    const renderer = game.renderer;
    const nodes = renderer?.renderNodes;
    const submitter = nodes?.getNode?.("SubmitterTileSprite");
    const texturer = nodes?.getNode?.("TexturerTileSprite");
    if (!submitter || !texturer || texturer._hwRepeatPatched || !texturer.run) return;
    texturer._hwRepeatPatched = true;
    const origRun = texturer.run;
    texturer.run = function(ctx, go, el) {
      origRun.call(this, ctx, go, el);
      const f = this.frame;
      const glTex = f?.source?.glTexture;
      const hwRepeat = !go.isCropped && glTex?.wrapS === phaser_shim_default.Textures.WrapMode.REPEAT && glTex?.wrapT === phaser_shim_default.Textures.WrapMode.REPEAT && f?.u0 === 0 && f?.v0 === 1 && f?.u1 === 1 && f?.v1 === 0;
      if (submitter._renderOptions) {
        submitter._renderOptions.wrapFrame = !hwRepeat;
      }
      if (hwRepeat && this.uvMatrix?.quad) {
        const q = this.uvMatrix.quad;
        q[1] = 1 - q[1];
        q[3] = 1 - q[3];
        q[5] = 1 - q[5];
        q[7] = 1 - q[7];
      }
    };
  }
  var SKY_PARALLAX = 0.12;
  var HILLS_PARALLAX = 0.22;
  function createMeadowBackdrop(scene) {
    for (const key of ["sky_meadow", "hills_mid"]) {
      scene.textures.get(key).setWrap(phaser_shim_default.Textures.WrapMode.REPEAT, phaser_shim_default.Textures.WrapMode.CLAMP_TO_EDGE);
    }
    const sky = scene.add.tileSprite(0, 0, 1280, 720, "sky_meadow").setOrigin(0, 0).setDepth(-30);
    const hills = scene.add.tileSprite(0, 0, 1280, 720, "hills_mid").setOrigin(0, 0).setDepth(-20);
    const frame = (viewX, viewY, viewW, viewH, autoTimeSec = 0) => {
      const skyScale = Math.max(viewH / 1024, 0.5);
      sky.setPosition(viewX, viewY);
      sky.setSize(viewW, viewH);
      sky.setTileScale(skyScale, skyScale);
      sky.tilePositionX = (viewX * SKY_PARALLAX + autoTimeSec * 14) / skyScale;
      sky.tilePositionY = 0;
      const hillsScale = Math.max(viewH * 0.65 / 1024, 0.42);
      const hillsH = 1024 * hillsScale;
      hills.setPosition(viewX, viewY + viewH - hillsH + hillsH * 0.02);
      hills.setSize(viewW, hillsH);
      hills.setTileScale(hillsScale, hillsScale);
      hills.tilePositionX = (viewX * HILLS_PARALLAX + autoTimeSec * 20) / hillsScale;
      hills.tilePositionY = 0;
    };
    frame(0, 0, scene.scale.width, scene.scale.height);
    return { sky, hills, frame };
  }
  var confettiPools = /* @__PURE__ */ new WeakMap();
  var CONFETTI_CAP = 64;
  function spawnConfettiBurst(scene, x, y, count = 28, depth = 50, scrollFactor = 1) {
    let pool = confettiPools.get(scene);
    if (!pool) {
      pool = [];
      confettiPools.set(scene, pool);
      scene.events.once(phaser_shim_default.Scenes.Events.SHUTDOWN, () => confettiPools.delete(scene));
    }
    const colors = [16731501, 16760331, 3835647, 3065014, 8599788, 7397376, 16752412];
    for (let i = 0; i < count; i++) {
      let piece = pool.find((p) => !p.active);
      if (!piece) {
        if (pool.length >= CONFETTI_CAP) return;
        piece = scene.add.rectangle(0, 0, 12, 10, 16777215).setActive(false).setVisible(false);
        pool.push(piece);
      }
      scene.tweens.killTweensOf(piece);
      const color = colors[i % colors.length];
      const w = phaser_shim_default.Math.Between(6, 12);
      const h = phaser_shim_default.Math.Between(5, 10);
      piece.setActive(true).setVisible(true);
      piece.setPosition(x, y);
      piece.setFillStyle(color, 1);
      piece.setDepth(depth);
      piece.setScrollFactor(scrollFactor);
      piece.setScale(w / 12, h / 10);
      piece.setAngle(0);
      piece.setAlpha(1);
      const angle = phaser_shim_default.Math.FloatBetween(-Math.PI * 0.92, -Math.PI * 0.08);
      const speed = phaser_shim_default.Math.FloatBetween(140, 440);
      const vx = Math.cos(angle) * speed + phaser_shim_default.Math.FloatBetween(-60, 60);
      const vy = Math.sin(angle) * speed - phaser_shim_default.Math.FloatBetween(30, 120);
      const duration = phaser_shim_default.Math.Between(650, 1150);
      scene.tweens.add({
        targets: piece,
        x: x + vx * (duration / 1e3),
        y: y + vy * (duration / 1e3) + 260,
        angle: phaser_shim_default.Math.Between(-360, 360),
        scaleX: w / 12 * phaser_shim_default.Math.FloatBetween(0.3, 1.1),
        alpha: { from: 1, to: 0 },
        duration,
        ease: "Cubic.easeOut",
        onComplete: () => {
          piece.setVisible(false);
          piece.setActive(false);
        }
      });
    }
  }
  function ensureMeadowTextures(scene) {
    if (!scene.textures.exists("grass_strip")) {
      const tex = scene.textures.createCanvas("grass_strip", 128, 32);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createLinearGradient(0, 0, 0, 28);
        grad.addColorStop(0, "#7ae546");
        grad.addColorStop(0.55, "#46b828");
        grad.addColorStop(1, "#2b8a1b");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 4, 128, 22);
        ctx.fillStyle = "#3aa622";
        for (let x = 0; x < 128; x += 16) {
          ctx.beginPath();
          ctx.arc(x + 8, 24, 8, 0, Math.PI, false);
          ctx.fill();
        }
        ctx.strokeStyle = "#3b210d";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, 4);
        ctx.lineTo(128, 4);
        ctx.stroke();
        ctx.fillStyle = "#a3f76b";
        for (let x = 6; x < 128; x += 22) {
          ctx.fillRect(x, 6, 4, 5);
        }
        const flowers = [18, 62, 102];
        flowers.forEach((fx, idx) => {
          ctx.fillStyle = idx === 1 ? "#ff6b9d" : "#ffffff";
          ctx.beginPath();
          ctx.arc(fx, 12, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffd166";
          ctx.beginPath();
          ctx.arc(fx, 12, 1.6, 0, Math.PI * 2);
          ctx.fill();
        });
        tex.refresh();
      }
    }
    if (!scene.textures.exists("spike_hazard")) {
      const tex = scene.textures.createCanvas("spike_hazard", 96, 36);
      if (tex) {
        const ctx = tex.getContext();
        for (let i = 0; i < 3; i++) {
          const bx = i * 32;
          ctx.fillStyle = "#64748b";
          ctx.strokeStyle = "#1e293b";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(bx + 2, 34);
          ctx.lineTo(bx + 16, 4);
          ctx.lineTo(bx + 30, 34);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#cbd5e1";
          ctx.beginPath();
          ctx.moveTo(bx + 16, 7);
          ctx.lineTo(bx + 16, 32);
          ctx.lineTo(bx + 7, 32);
          ctx.closePath();
          ctx.fill();
        }
        tex.refresh();
      }
    }
    if (!scene.textures.exists("slash_arc")) {
      const tex = scene.textures.createCanvas("slash_arc", 128, 128);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createRadialGradient(64, 64, 18, 64, 64, 62);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(0.62, "rgba(255,255,255,0.55)");
        grad.addColorStop(0.85, "rgba(255,255,255,0.95)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(64, 64, 60, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.arc(38, 64, 44, Math.PI * 0.38, -Math.PI * 0.38, true);
        ctx.closePath();
        ctx.fill();
        tex.refresh();
      }
    }
    if (!scene.textures.exists("hero_bolt")) {
      const tex = scene.textures.createCanvas("hero_bolt", 48, 48);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createRadialGradient(24, 24, 2, 24, 24, 22);
        grad.addColorStop(0, "#ffffff");
        grad.addColorStop(0.35, "#bae6fd");
        grad.addColorStop(0.7, "#38bdf8");
        grad.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(24, 24, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.beginPath();
        ctx.moveTo(6, 24);
        ctx.lineTo(30, 17);
        ctx.lineTo(30, 31);
        ctx.closePath();
        ctx.fill();
        tex.refresh();
      }
    }
    if (!scene.textures.exists("slash_wave")) {
      const tex = scene.textures.createCanvas("slash_wave", 64, 64);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createRadialGradient(34, 32, 4, 32, 32, 28);
        grad.addColorStop(0, "#ffffff");
        grad.addColorStop(0.5, "#ffe066");
        grad.addColorStop(1, "rgba(255, 183, 3, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(32, 32, 26, -Math.PI * 0.45, Math.PI * 0.45);
        ctx.quadraticCurveTo(44, 32, 32, 6);
        ctx.fill();
        tex.refresh();
      }
    }
  }

  // src/scenes/BootScene.ts
  var BootScene = class extends phaser_shim_default.Scene {
    constructor() {
      super("BootScene");
    }
    preload() {
      const w = this.scale.width;
      const h = this.scale.height;
      const bg = this.add.rectangle(w / 2, h / 2, w, h, 3718648);
      const box = this.add.rectangle(w / 2, h / 2 + 24, 320, 26, 1976635).setStrokeStyle(4, 4926228);
      const fill = this.add.rectangle(w / 2 - 154, h / 2 + 24, 0, 18, 16760358).setOrigin(0, 0.5);
      const label = this.add.text(w / 2, h / 2 - 24, "\u904B\u547D\u30B9\u30ED\u30C3\u30C8\u82F1\u96C4\u4F1D\n\u3088\u307F\u3053\u307F\u4E2D...", {
        fontFamily: "'VarelaRound', 'Hiragino Maru Gothic ProN', 'IPAPGothic', sans-serif",
        fontSize: "24px",
        fontStyle: "bold",
        color: "#ffffff",
        align: "center",
        stroke: "#4b2b14",
        strokeThickness: 6
      }).setOrigin(0.5);
      this.load.on("progress", (p) => {
        fill.width = Math.max(8, 308 * p);
      });
      this.load.on("complete", () => {
        bg.destroy();
        box.destroy();
        fill.destroy();
        label.destroy();
      });
      this.load.image("sky_meadow", "assets/backgrounds/sky_meadow.png");
      this.load.image("hills_mid", "assets/backgrounds/hills_mid.png");
      this.load.image("ground_dirt", "assets/backgrounds/ground_dirt.png");
      this.load.image("hero_baby", "assets/sprites/hero_baby.png");
      this.load.image("hero_child", "assets/sprites/hero_child.png");
      this.load.image("hero_teen", "assets/sprites/hero_teen.png");
      this.load.image("hero_teen_m", "assets/sprites/hero_teen_m.png");
      this.load.image("hero_teen_o", "assets/sprites/hero_teen_o.png");
      this.load.image("monster_slime", "assets/sprites/monster_slime.png");
      this.load.image("monster_bat", "assets/sprites/monster_bat.png");
      this.load.image("monster_knight", "assets/sprites/monster_knight.png");
      this.load.image("booster_golden", "assets/sprites/booster_golden.png");
      this.load.image("coin_gold", "assets/sprites/coin_gold.png");
      this.load.image("goal_gate", "assets/sprites/goal_gate.png");
      this.load.image("platform_block", "assets/sprites/platform_block.png");
      this.load.spritesheet("hero_teen_walk", "assets/sprites/hero_teen_walk_8x4.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("hero_teen_attack", "assets/sprites/hero_teen_attack_8x4.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("hero_teen_walk_m", "assets/sprites/hero_teen_walk_8x4_m.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("hero_teen_attack_m", "assets/sprites/hero_teen_attack_8x4_m.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("hero_teen_walk_o", "assets/sprites/hero_teen_walk_8x4_o.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("hero_teen_attack_o", "assets/sprites/hero_teen_attack_8x4_o.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("monster_slime_walk", "assets/sprites/monster_slime_walk_8x4.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("monster_bat_fly", "assets/sprites/monster_bat_fly_8x4.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("monster_knight_walk", "assets/sprites/monster_knight_walk_8x4.png", {
        frameWidth: 512,
        frameHeight: 512
      });
      this.load.spritesheet("coin_spin", "assets/sprites/coin_spin_8x4.png", {
        frameWidth: 256,
        frameHeight: 256
      });
    }
    create() {
      this.registerAnimations();
      this.scene.start("RaisingScene", { mode: "title" });
    }
    registerAnimations() {
      const ensure = (key, tex, frames, frameRate, repeat) => {
        if (this.anims.exists(key)) return;
        this.anims.create({
          key,
          frames: this.anims.generateFrameNumbers(tex, { frames }),
          frameRate,
          repeat
        });
      };
      ensure("hero_walk", "hero_teen_walk", [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 12, -1);
      ensure("hero_attack", "hero_teen_attack", [3, 5, 6, 7, 8, 9, 18], 18, 0);
      ensure("hero_walk_m", "hero_teen_walk_m", [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 12, -1);
      ensure("hero_attack_m", "hero_teen_attack_m", [3, 5, 6, 7, 8, 9, 18], 18, 0);
      ensure("hero_walk_o", "hero_teen_walk_o", [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 12, -1);
      ensure("hero_attack_o", "hero_teen_attack_o", [3, 5, 6, 7, 8, 9, 18], 18, 0);
      ensure("slime_walk", "monster_slime_walk", [1, 2, 3, 4, 6, 7, 8, 9, 11, 12], 10, -1);
      ensure("bat_fly", "monster_bat_fly", [2, 3, 4, 5, 6, 7, 8, 9], 11, -1);
      ensure("knight_walk", "monster_knight_walk", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 10, -1);
      ensure("coin_spin_anim", "coin_spin", [2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 12, -1);
    }
  };

  // src/scenes/RaisingScene.ts
  var RaisingScene = class extends phaser_shim_default.Scene {
    constructor() {
      super("RaisingScene");
      this.elapsedSec = 0;
      this.currentAge = 12;
    }
    setTickCallback(cb) {
      this.onTickCallback = cb;
    }
    create() {
      this.elapsedSec = 0;
      ensureMeadowTextures(this);
      this.backdrop = createMeadowBackdrop(this);
      const w = this.scale.width;
      const h = this.scale.height;
      this.groundDirt = this.add.tileSprite(0, h - 84, w, 84, "ground_dirt").setOrigin(0, 0).setDepth(-10);
      this.groundDirt.setTileScale(0.35, 0.35);
      this.groundGrass = this.add.tileSprite(0, h - 92, w, 32, "grass_strip").setOrigin(0, 0).setDepth(-9);
      this.heroSprite = this.add.sprite(w * 0.24, h - 86, "hero_baby").setOrigin(0.5, 1).setDepth(5);
      this.showcaseSlime = this.add.sprite(w * 0.82, h - 86, "monster_slime_walk").setOrigin(0.5, 1).setFlipX(true).setScale(0.24).setDepth(4);
      this.showcaseSlime.play("slime_walk");
      this.showcaseCoin = this.add.sprite(w * 0.88, h - 180, "coin_spin").setScale(0.18).setDepth(4);
      this.showcaseCoin.play("coin_spin_anim");
      this.updateHeroVisual(this.currentAge);
      this.layoutScene();
      this.resizeHandler = () => this.layoutScene();
      this.scale.on("resize", this.resizeHandler);
      this.events.once("shutdown", () => {
        if (this.resizeHandler) {
          this.scale.off("resize", this.resizeHandler);
        }
      });
    }
    layoutScene() {
      const w = this.scale.width;
      const h = this.scale.height;
      const floorY = h - 72;
      this.groundDirt.setPosition(0, floorY);
      this.groundDirt.setSize(w, 80);
      this.groundGrass.setPosition(0, floorY - 10);
      this.groundGrass.setSize(w, 32);
      this.groundGrass.setTileScale(1, 1);
      const heroX = w < 860 ? w * 0.2 : w * 0.22;
      this.heroSprite.setPosition(heroX, floorY + 2);
      this.showcaseSlime.setPosition(w * 0.86, floorY + 2);
      this.showcaseCoin.setPosition(w * 0.9, floorY - 110);
    }
    setHeroAge(age) {
      this.currentAge = age;
      if (this.heroSprite && this.heroSprite.scene) {
        this.updateHeroVisual(age);
      }
    }
    updateHeroVisual(age) {
      if (!this.heroSprite) return;
      if (age <= 13) {
        this.heroSprite.stop();
        this.heroSprite.setTexture("hero_child");
        this.heroSprite.setScale(0.46);
      } else if (age >= 15) {
        this.heroSprite.setTexture("hero_teen_walk");
        this.heroSprite.setScale(0.38);
        this.heroSprite.play("hero_walk", true);
      } else {
        this.heroSprite.stop();
        this.heroSprite.setTexture("hero_teen");
        this.heroSprite.setScale(0.36);
      }
    }
    celebrateRoll(tier) {
      if (!this.heroSprite || !this.heroSprite.scene) return;
      const x = this.heroSprite.x;
      const y = this.heroSprite.y - 70;
      const count = tier === "jackpot" ? 48 : tier === "lucky" ? 24 : 10;
      spawnConfettiBurst(this, x, y, count, 30, 0);
      if (tier === "jackpot" || tier === "lucky") {
        spawnConfettiBurst(this, this.scale.width * 0.5, this.scale.height * 0.32, count, 30, 0);
        this.tweens.add({
          targets: this.heroSprite,
          y: this.heroSprite.y - 26,
          duration: 180,
          yoyo: true,
          ease: "Quad.easeOut"
        });
      }
    }
    update(_time, delta) {
      const dt = delta / 1e3;
      this.elapsedSec += dt;
      const cam = this.cameras.main;
      this.backdrop.frame(cam.scrollX, cam.scrollY, this.scale.width, this.scale.height, this.elapsedSec);
      this.groundDirt.tilePositionX += dt * 45;
      this.groundGrass.tilePositionX += dt * 45;
      if (this.onTickCallback) {
        this.onTickCallback(dt);
      }
    }
  };

  // src/rlPolicyData.ts
  var RL_DISTILLED = {
    1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAQQgghhAACACCAAAAAIAAQAgAAAAAAAAAAAAAAAIQQAgAAgAACACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEkIpIZQQSiklhAJCKCGEAEIAIQAQAAAAABAAAACEEEIIIZQSQighAAACACEAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJQSSighlFBKKCGEAEIIIYAQAikhAAAAAAAAAEAAAJQSSgghlBJCCCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACACAAAAIAIAAAAAAgAAAAAAAAAAAAAAAAAAAAAAACACAAAAIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQASgAhhABKCCGEAAIAIQAAAgAgAAAAAAAAAAAAAIQQQgghhAACCCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEUkIIJZQSSiihhBBCCCCEEEoIIIAAAAAAAAACCAGUUkoIpYRSSgihhABKACGEEAIIoQAAAAAAAAAAAAAAAAAAAAAAAAAAhBACCKCEEEIoIIAACgAAAAACAAAAAAAAAAAAAAAAhAACCKCAAAIAoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQSgihhBJKCaGEEEoIIYRQSgghBAAAAAAEAAAIAIRQSgghhBJKCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhAIKCKCEEgoIIAAACgAgAAACAAAAAAAAAAAAAAAAhBJKCCGAAAoIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAQgAghBBCCCAEEEIggIQAQgCgAAAAAAAAAAAAAIQQQggggBBCCCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUlkIopbSSSiitlFJKCCCEkEpIKYQAQgggBABCCACEEkIIIYQSQgihhAACCCCEAAIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAlBBCKSGUEEIIoZQQQigghBACCKGEAAAIAAAAAAAAlBBCKCGEEEIoIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQWSiihlJZKKKGEEEoooYQQSiihhBBAAAEEEEAIAKTSSiihtZJCCKEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlFJCKaGEEEopoYQQQighhABCCaGEEEIIIIAQQgggpBJKKCGEEkooIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAghBBAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUEEIoIZQQQgkhhBBCASGAAEAIIQAQQgAAAABAAACUEEIIIZQQQighAABACCEAAEAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQSSighlFBCCCGEAEIAAAAAAAAAAAAAAAAAAAAAAJQSQggBBBBAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQAAghhBBCACGEAAAAAAAAQAAAAAAAAAAAAAAAAIQAQggAhBBCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUUEIIIZRQQgilhBBACCEEEEAIAQQCQgAhBABAACGUUEIIoZQQSgghBABACIGUEkAIJQAAAAAAAAAAAAAAAAAAAAAAAAAABBBKAACEEEogIQAAAAAAAAAAAAAAAAAAAAAAAAAAgAACACEAAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgglhFBCCCWEEEIApYQQAggBAAAAAAAEAEAIAIRQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBAACEEAEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQigBhBBCCCAAEAAAAAAAAAAABBAAAAAAAAAAAAAQQAAABBBACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACVUkoJJZUSQgglhVJCCSGAEEAIAYQAQAghhBBCCAGUEEoIIZQQQgilhBBAAACEAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhRJSCSGUEFIIIYQSQgkghBAAAAEEAEAAAAAAQAAAhBBCCAGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJUQQgghhdRCKaGEEEIIIYQQQgAhhBBAAACEAEAIAZQQQgghlRZCCKUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFBKKaWEUEIppYRSSgghhABCCAGEEEIIIYAQQgghpJBCCCGUEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABBBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAEIIIYAQQggAAAAAAAAAAAAAAIAAQAgABAAAACCEEEAIBYQQQgglAABAAAAAAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAAAQAAAABBBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAEAIJZQSQAghAAAAAAAAAAAAAAQQQAAhAAAAACCUEEIIIYQSQgghBABACAAEEAAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAABABACACEAEAIAIQAQggBAABCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABACAEAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAEAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAQAQAABBABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUEkIpIYQQQgklAAAAAAAAAAAAAIQAQAABAABCCCCEEEAoIYQQQikhBABACAAAEEIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAEEIIIQAAAAAAAAAAAAAEEEIIIQAAQAgBhBBACCCEEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIRQQgghhFBCCCEAAAAAAAAAAAAABBBACCEAAEAAIZQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlFBCKSWEUEIppQAAAAAAAAAAAAAEAEApoQQQQAkhhBBCCCGEEEIIJQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIoYQQQAiFAAAAAAAAAAAAAAQQQAggBAAAAACEEEIJhYQQQAklAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAIQQAgAAhBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIIYQQQAghAAAAAAAAAAAAAIAAQgAhAAACACGEEEIIIYQQQgghAABACAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAghhABACCEAAAAAAAAAAAAAhBBAAAAEEAIAAIQQQggBhABCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgBBCCAAAAEAAAAAAAAAAAAAAAAAAAEAAAAAAAAAABABAAAAAEEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIAYQQQgggAAAAAAAAAAAAAAQQQAABBABACACEEEIIAYQQQggBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBAAAEAAEAAAQAAAAAAAAAAAAAAAEAIIQAAAAAAhBBACAEEAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    2: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQCggAhBBKCCGEAAIAAIQAQAAAgAAAAAAAAAAAIIQQSgAAhBACAAEEAAAAAAQAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUUkIpIZQSSimlhBBCCCGUEEooIYQQAggghBBCCCGUUkopoYQSSimhlFJKCKGEUEoIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhABCACGEEAIAIYAAAgAABBACAAAEAAAAAAQAQAAAgBBCACGEAEIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJRQSgihlBJKCKGUEEoIIIQSQgghgABACCEAAEAIIZQQSgihhBBKCCEEEAIIAIQQQiigAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCCEEEIIIYQQQgAghBACACGAAAAAAIAAAAgAhBACCCCAEEIAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJQQQgAghBBCCCCAAAIAIAAQQgAgAAAAAAAAAAAAAQQAQggAhBBCCACEAAAIAIQAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAACUUkooIYQSSgklgFBKCCGUEkIIIBAAQAghgABACCGEEEIoIZQSSgghhBBKCAGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGUUkIJIYQQCgAghBACCAAEAEAhAIAAAAABhBBCCCCUEAIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJRSSikhlFJKKSGEEEoIIZRSSgghhBBCCCGEEEAIIJRSSiihhFJKKKWEEkIIIIQSQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBJKCKGUUkoppZQQQggghBBKCCCAAAAIBAAAQAgBhBAKCCGEEAIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAgAhhBACAAAAAAIAAAAAAAAAAAAAAAAAAAAAIAAAAgAAAAAAAAAEAAAAAAQAQggAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIIQSQgghgBBCAACEAkIAAYQQAgABhAAAAACEEEIAIIQQQgAhAABACAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBJKCCGEEkooIYQQAggAgBBCCCAAAAIAAIAAQAgklBJKCCGUEEoIpQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJQSSgilhBJKCCGEEEIIIYQQSgghBBACCAAAAEAIIZQSQgihhBBKCaGEEEIIAYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlFJKKaWEUkoppZRQSiihhFBKKKGEUEopoYQAQimhlFJCKaGEEkopJQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgABBBBKCCEAEAAIAAAQAgAABAAAAAAAAAAAAIQAAAAAhABIAAAEEAAIAAQAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAACUEkIJJZRSSgkllBBACAGUEEIIAAQAQAghhBBCCAGUUkIIJZRQQggllFBKCCGEUEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAABBBCCCEEEEIIAQAAAAAABAAAAAAAAEAAAAAAQAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJRSQggllBJCCCGEEEIAIYQQQgABhBBACCGAAEIAIYRQQggBhBBCCAGEAAIAIYQQQggAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCAGEEEIIAQQQQgAggAAAAACAEEAIAIQQQAAABABCAAEAEAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJRQQgglhBBACQAAAAIAIAAAAgAAAAAAAAAAAAAAAAQQAgAABABAAAAEAAAAAQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUUEopJZQSQigllFBKACEEEEAIABQAQAgBAABACCGEEEIBIZQSQgkhhFBCCCCEEEIJIQAAAAAAAAAAAAAAAAAAAAAAAAAAlFJCKCGUUkgJIYRQAAEABBAACAGEAAAgAIAAAgABhBBCAAGAEEIIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJRSQimllFJKKKWEEEIAAYQQQggBhBBCCAEEAEIIIJQSQikhlFJCKCGUUEIAIZQQQggBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFBCKKWUUEooIQRQQggBABACCCCEAAAIBAQAQAgBhBBCCCGEEEAIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgABBBBAAAAAAAAAAAQAQAAAAAAAAAAAAAAAAAQAQAAAgBBCAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIAYQQQggBAABAAAAAAEAIIAAQQAABAABAAAAEAEAAAQQQQggAAABACAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFBCCCWEUEIIIYRQQAABABBAACGAAEIAIYQQQAAFBBBACCGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIRQQgihhBBCCSGEEEIAIYQQQgAhhBBACAGEAEAIIYQQQgkhhBBCCSWEEEIAIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlFBKKaWEUEopJYRQQgglhBBCCCGEEEIpJYQQQimllBBKKSWEUEoppQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAQAAhEAAAAAEAAAAAAAAAAAAABAAAAAAAAAAAABQAAAAAFAIAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIBZRQQAghAAAAAAAAAAAAAAQQQgghhBBCCACEEEIIIYRQQgAhBBBAAACEEEIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEAAAAAQAAAAAAAAAAAAAAAAAAAQAAAAAAAABAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQgghhBBACCAAAAAAAAAAAAAAgBBCACAAEEAIAIQQQAghhBBCCCEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgBBCCAGEEEIIAQAAAAAAAAAAAAAEEEAAAIQAQAAAAAAAAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAABAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAABBACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAJoYQQQAglAAAAAAAAAAAAAIQAQCkhABBAIAUEAEABAYQSQiEBhBBCCQAEAEIJAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBAAACGEEEAAAQAAAAAAAAAAAACEEAAAIQAAAAAhABAAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJQQQgghlFJCCCEAAAAAAAAAAAAABBBACAGEAEAIAYQQQAgBhFJKACGEAEAAAAQQAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBCCACEEEIIAQAAAAAAAAAAAACEAAAAAAQQAAgAhBBAAACEEEIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEIAAQQQQgghAAAAAAAAAAAAAAAAAAABAABAAAAEEEAAAQAAQgAAAABAAAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCAGEEEIIAQAAAAAAAAAAAACEAEAAAQAQQgABBBBCAAGEEEIAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBACCEEAEAIAIQQQAAhhBBACCGEEEAIIQQQQAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCKSWEEEIppQAAAAAAAAAAAACEEEApJYQQQCklhBBCKSGEEEIppQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAABABACAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAQAABBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIAYQQQAgBAAAAAAAAAAAAAAQQQAghBBBACAGEEEIIAYQQQgghBBBAACEAAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAEAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAEAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggBhBBACAEAAAAAAAAAAAAAhBBCCAAEEEAAAAQQQAABhBBCCCGEAAAAIAAAQAggAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBAAACEEEAIAQAAAAAAAAAAAAAAAAAAAAAQAgAAAAAAAACEEAIIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAQAAAAABACAAAAAAAAAAAAAAAAAAACAAAAEAIAAQQAgAABABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUEkIJhZRQSgkhAAAAAAAAAAAAAAQAQAgghAAACACUQkABAJRQQgEBhAAAAAAEAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACCEAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAghhBBCCAEAAAAAAAAAAAAAAABAAAGEEEIAAZQQQgghhFBKCCGAAAAAAYQAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBAACGEEAAAIQAAAAAAAAAAAACAEEAAAAAQQAAABBACAAAEEAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAQgAAAAAAAAAAAAAAAAAAAAAhAAAAAAAEEEAAAIAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBAAACEAEAIIAAAAAAAAAAAAAAAEEAAAQAAQAAghBBACACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    3: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQggBkBBCACUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQACCCCEAEIAAAAAAAAAAAAAAAC1UkopIbfSaimlhFBCCICEEAIAsQAAAAAAAAAAAACEEEIApIRQAgiggABCACAAEAIAIZUSQikhlFBKKSEAAAAAAAAAAAAAhBACACCEEEIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAEIAAIQAAgAAAAAAAAAAAAAAAJVSQgghtFpKCKEEUAAAIQBQQgggABAAAAEAEAAAIQAQAgAgABBCAAAAAAAAAAAAAAAAhBBCCCGEEkoIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCAGEEEIAAAAQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEAIAAIQQQggAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJSSQgghlRBSCCUAAAAAAAAAAAAgAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAhBACACgQEEIoJAAAAAAAAAAAAAC1UlsppbXSSqmthBJCISCEEEAIoQAAAAAAAAAAAACkEEIKIaVQQiulAAIAAAAAAEAAALXWWimltZZKqbUAAAAAAAAAAAAAlBJCKCGU0ksJJQQQAgAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAkoIAQQCCgEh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AAAAAAAAAAAAAAAAAAAAAAAAAAC02nJrrQRQei+9AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAEAIAAAAAAAAAAAAAAAEHEAJBAQQQAgFAAAAAAAAAAAAAAAAUAoBAABQSAAEEEAIAAQAQgABAAAAAAAAAAAAAAQQQgmEBBBACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAQQggAEBBACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAEAAAAIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAgQAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAgAAAAAAAAAAAAAAAAAAAABAAAAEAAAABIAAAAAAAAAAAAAAUEEAIJQQAACGkAAAAAAAAAAAAAAAAAAAAAAAAAAAEEEAABAQQAAEEAAAAAIAAAAABABAAQAglBABAASEAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAARAQAgAElBACAAAAAAAAAAAAAAAAAAAAACAAEAAAAAAQAAgBAAAAAAAAAAAAAAAAAAAEhBACQRQWAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAQAABAAAAAAAAAAAAAAAAAAAAAAAAAACEAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgAAAAAAAAAAAAAAAAAAAAAAAABACAEAAEAIIQAAAAAAAAAAAAAAAAAAAAAAQAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAIAQAAQAgAAAAAAAAAAAAAABQAQAAhlEJAgAEAAAAAAAAAAAAAAABAAAAAAEAAAIQQQAAhFAJACAEAAAAAAAAAAAAAEEAACCEUAEAoAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBwb60QAHBvrQAAAAAAAAAAAAAAAFBpJQAAUGutAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHhrpQAAcG+tAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEAAAAAQQQAAhAAAAAAAAAAAAAAAAAAABAAAAAACEAEAAAIQQQgAhAAAAAAAAAAAAAAQAQAAAhBBAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAgBhABAAAAAAAAAAAAAAAAABAAAAAGEAEAIAQQAAAggABACACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAAAAAhAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAIYAQAggAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAQAAAAEAAAAAAAAAAAAAIQAQAghBABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAQAiEgAACAAQAAAAAAAAAAAAABBAAAAAEEAIAAAQAQAABFAAAAQQAAAAAAAAAAAAAAABAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAQAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAQAAQAAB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",
    4: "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AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAARQQAAhhFBAAAEAQEAAAQAQEAABAAAAAAAAAAAAAAAAQAABhBBCCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC2WEJoJfRSSiullFBCSCGUUEpIBcQMQAgFBABAKKXGUloIIdYQQgohhBBKAAWEEEIIJQAAAAAAAAAAAAAAAAAAAAAAAAAAAABACCEAEEIAIQAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJRSS4kFlFJ6iaWUEEMIJQRQSAABhEAIAAUAEEAAIIRQQgkhlFBCCKEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAEAIIYAAAAAgAAAAAAEAAAAIIAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQWgABhRJCCyUEAEAAAIAAAAAFAEAAAAAAAAAAAAAQQAgBBABACYQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUVkqptZRWSq0tlBZCoSWEUEIJBYQQQgghlFBCCQGUUkqIJZQSSok1lBJCACWEEkIIBQAAAAAAAAAAAAAAAAAAAAAAAAAAhFBCCKUEEkIJoYQQQgglBAACICAEAAAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJReSmkllFZKaaWUVEoJJYYcQgklhABACIGEEEAIIZYWWmmltFRCKaUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBACAKWEEEIJhYQQAAEBBBBAAQUQAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAQQgABBBBCAQQEAAAAAAQQIAAAAABAAAAAAAAAAAAAQAAgBBBACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEUmAoJZZQaC0lhhJACSQkEECAIYQQAgAhFBBCCCGUUkIIJZRQSgglBAAAAAAEAkAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAVFJCAaWWVEIIBZQaIgAEBBBCCASEAEAAAAAQQgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMZcQmml1t5rLaXEWkIJLZRYQgkFBBBACKUFFEAJJZRSSimllFJKKYUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAt1J66a2U1nrvrZRSSmklhBBiKaWWUGptrZRScG+lAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEGFAKIQQAUAghAAAAAAAAAAAAAAQQQEoJAABCCSAEAEAIIYQSUAghgBAAAAAAEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAQAgFAAAACCEAAAAAAAAAAAAAABAAACEEAEAAAIQAQAghBABACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAABAABAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAhAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUEkIJAZQSQgkBAAAAAAAAAAAAAAQQQCEAFFBCCAEUEEAIJZQQQggAhABACAAAAEAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAARYQmkllBJAaaUAAAAAAAAAAAAAgABAAKUAAEIIIQQQQikBhBBCCYEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBAAAAAEAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEEAJAYQQQAEEAAAAAAAAAAAAAJQQAAghBBBAACCEAEoIAYQASAkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlABAAAAAAEAIAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFYQQCGhlBpCCaUAAAAAAAAAAAAAABBACCUEFAAhgYQQQgkhhBBCCSUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBw7aUEEHDtoQAAAAAAAAAAAAAWEEBrrQQQcC+tAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIAAQRSQggBAAAAAAAAAAAAAJQSQAEhAAAAACEEUEAIAJRSQggAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAQAAABAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAAAQAQAABAABAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIAAYQQQggBAAAAAAAAAAAAAIQQAAkABBACCCCUEEAAAZQQQgggABAAAAAEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAQCEBhABACQAAAAAAAAAAAAAAgABAAQWAEEAIAYQQQCkBhBBACSUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAEAIABAQQAgAAAAAAAAAAAAAAJQAQAghEAAACACQUEIAAJQAQgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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WQEhWgEhDAAhDQAhDAAhDgAh9QErIgAhewAhZAEh1QArhwAhDAAhgAIrWQEhFwAhIgAreAAsLQErDAAhZQIhDAAhkQErDQAhDQAhDAAhewAhyQArWgEhFwAhDgAhhgAhZQEhWQEh9QAhewAhDAAh6gAhZgA+WQEhIgArewAhhgAhewAhDAAhDgAhZwAhZwA16gAhWQEhDAAhewAhewAhvQIrywAr6gAhDQAhDAAhWQIrFwAhhgAhDQAhDAAhkQFH9QEhIgM+DgAhDQAhWQEhFwAhewAhDAAhDQAhDgEsOAE1DAAhDAAh6wAhFwAhDAAhyQA09QE1WQEhfAAhCwIrIgA1DAAhFwAhewAhWQIrDAAhCwIrDAAhFwAhhgAhLQErswErhwAhIgAhewAhDAAhyQArewAhAAIrDQAhFwAhIwMrWQEhOgE1DAAhWgEhDQAh9QErDQArDQAhFwAhewAhDQAhDQAhewAhDAAhFQA1qgIsIQMrLQErLQE1gAIsLQEh5gAh9gE/MAI1lwEhDAAhHAI+VAA1UgA1IgArewAhLQErGAErWQEhIwMrCAI1IgAhOAM1GAAh9gE10AArFAFI4wE1ewAhLQFI6gAhQgMrDQAhRAIsZgArFwAhewAryQArDAAhUgA+yQA1ggA2yQAr9QE0DAA1DAArZgAr",
    5: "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AAAAAAAAAAAAAPfee++9t15777UAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQCAABBFAIAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAEAAAAABQAAEBAAAAAAAAAAAAAAAAAAAAAAAAAACUUFBLpRQYQEkhAAAAAAAAAAAAAAQQAAABEEBCCAAEAEAAABQAAgAAhBBCSAGUEEJBpQAAAAAAAAAAAAAAAAAAAAAAAAAAAFBCCCEUUGAJJQIAAAAAAAAAAAAAAAAAARAAQAABAAAAAAAAAAAAABRQQAklBlBgDKEAAAAAAAAAAAAAAAAAAAAAAAAAALVWQgmllFBSK6UQAAAAAAAAAAABBBBCCCUAEEIAISUQQAkFtBBCISW1UkJpJZRSUgmlAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlFBqaaGGEEBpKQAAAAAAAAAAAAAEEEIIIQQQQggBAAAAAAAAAAAAAJZQYOkllBBCaSUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAABAAQQAgABAAAAAAAAAAAAAAAAAAAABAAAIACEEAAAAIAAAAAAlFBCAAEEAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFFBICCUUAEgJAQAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAABQAQAglFBBACKUAAAAAAAAAAAAAAAAAAAAAAAAAALVUWgkltFBqCQUQAAAAAAAAAAAAEZZAAAAAUEAAAAAQCgAAhRQoCYSUUkAAJRRQQIEFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAllBq6aWUUmpppYAAAAAAAAAAAACUUEoJIQQQQiklAAAAAAAAAAAAAJRSSmmllFBC6aUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABJAAQAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAABAQQAgABAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAABRQYCEFFFJgiQQAAAAAAAAAAAAABAAACAAAAEAAARAAAAAAAABAAAAUQEAhJQQAAAGFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAl95667WW0nLvvQAQAAAAAAAAAACEGHLrrYYQYmm9AAAAAAAAAAAAANdaem+tllx6660AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABACAAAAAAAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAEIAgYQQQgiBAAAAAAAAAAAAAIQAQAAhABBCACEEAEBBAIQAECMEhABAAIWEEEAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIUSQCmlhVRKIaUAAAAAAAAAAAAAAABACKUAAAAABIQSQgkBlBBCKYUUEEAgIZQQQAAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABACSEAAEAAIQAAAAAAAAAAAAAAAAAAIQAAAAABAAAAAAAAAAAAAAIAQAiBAABACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAAAAAIQQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABACAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAQAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQUQigElBRACAUAAAAAAAAAAAAAhBACAAGAAEAAAAQQQCGFhBRCIYSEEAAIJYQAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBACQUAEEAIoQAAAAAAAAAAAAAAAEAAAQAAQAgFAAAAAAAAAAAAAAAQQAklABBACCUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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ZwArDwEsDAAhxgIrLQA1FwAhlgA+DQArGAAhWgErnQArMQE1DAArIgArDAArTQMruAArRwArewAhFwArDABIZgArGQEskgErKQAsZwArLQErewAhjgArnQE1FwAhJgAswgErFwAhoAAs6gAhDAAhewAhcAIrLQErCAIrZwArkwErGQEsLQEhyAIreAArLQM1zAA1FwAr1QAsDAA1EwErLQErFwArLQErZwAr6gA1DAAhDAAhyQAhtAAr9QE1+gArDgAhFAIrFAI0kQEryQArkQErNwIhkQErDQAhDAAhyQA0LQErWQIrbQIrlQEhyQAhewAh9wE16gArZwArTQMrWQErCwI09gE0IgAhvQI1yAEhewAhhgAhIgM0IgM1NwIhQwAr8QA0ywArFwAhewAhDQArGAAhyQA1DAAhQwM1hwArDAAhDAAhMwIsAAEhAAIr7AArDAAh+wIrFwArDAAhewIrZwArIgAhOQMrnQAhDAAhewAhWQIrewAhegErWQIryAI+hgAhtwArDQArDAAhewAh5gArOgE0FwAhywA1hgArIgIhJANILgErDAAhewArrQAsZgArWQErDgMrLQEhhgAhZgA1IgArLQErFwAhIgAsDwE1swFIIwA0LQErOAE+DAAhewArhgAhfAAryQArDQAh9QErGAAhLQErDAAh6gAhhgAhewAhDAAhDAAhDQAhDAAhDQAh6wAhDAAhFwAhDAA16gAhGAAhkQAhyQA+LQErkQE+hgAhnABRyAErkQE+DAAh0wErkgFHZQIrRQErewIhDQAhLgErZgA1DQAh1gAryAEhDAA19QE09gE+9QE0FwAhDQAhuABRkQAh+gBS9QE+hgAhewAhkQErDAAhFwAhDQAh6gA1FwAhaAArhgAhDAAh6gAhZgAr9QAhDQAhLQFHewAhDAAh6gAhewAhWQEhkgE0ewAhDgAhGAAhFwAhDAAhewArLQAhDQAhewAh1QA+DAAhnAArLQErIwAhewAhDAAhFwAhnQAhFwAhewAhFwAhDAAhDgErWQEhNQM+IgAhewArewAh0wEhDQAhIgMrZgAryAEhFwAhFwAhFwAhFwAhDQAhnAErswEhIgAhLQErpwEsnAArFwAhHgIs9QErFwAhOAE+nwE0FwAhbAI1kQE1YgIrewAh8AArkQE1DAAhWQIrFwAhZgArZgArDAArcgErkQArDQAhDwErDQAhZgA09gErLQE0IgArIwM1LQArZgAr1QA1ywArMAEhewAhyQArIgAhggArkQErQAErFwAhDAAhDQAh1QArDAAhewAhhgA0DAAhWQE1ewAhvQIh6gAhhAArDAAhDgAr9QErFwAhFwAhDAAhhgAr9QErWQEh6gArDQAhFwArZAEhDAAh6gAhNwIhZAErJAAhDQAhDQAhewAhoAIhIgAhewAhWQIr6wAhDAAhewAhLQErLQE0egEhDQAhZAIrDAAhhgAhDQArWQEhFwAh9QAhQAErRAE01QArZwA1NAA1DQAhkgArDQAhewAh6gArWQEhWQErGAAh6gAh6gAhMAEsWgErhwAhDQAhkQErkwE1ZAErfAArNgE09QFIpQE1eAArNwIhLgErAQIrcAIrWwI1kQI1ogErjgIrkgE1IgAhjwArWQI1ZgArFwAheAA12QA19QArZwArtAA1FwAhEwErUgMs+AE+hAArXgErewAh6gArywAreAArDAAhZgA1hgAszAAr0gA10gArewAh+wArOgErDQAh1gArZwArFwAhNgEsLQEr/gA19QErewAhhgArkQEhDQAh6wArkQAhWQIrFwAhWQIrWQEhWQEhOAE19QAh/QAsIgAhOAErDAArWQEhIQMr6gAhDQAhZwAryQArIwArIwAhLQErewAhkQE01QArhgAhkQAr1QArZAEh6gArDAAhNwIhDQAh7AAhAAIr0wE0DAAhZQEhDQAhDAAhDAAhDAAhDAAh9QE1ewAh3gIryAIrDQAhTQMryAEhDAAhhgArewAhkgAh1QArIgArWQE1WQEhWgEhhgAhIgAhDQAh6wAh3wIrIwA1NwIhFwAhMQErhwArFwAh9wErewAhFwAhYwM1ogIhWQIrZQEhnAEsgAE+QgIhbwI1ewAhgQErSAMrDQAhQgMrZwAryAEhiQArkQArHQE+ZwArLQEraAA1IgI+IgAhewArrQArGAArMAErZwAr9QE0yQAhyQA11QA+DQAhpQErkQE1hgA05gArtwAr5gArFwAhlQErHgI1OAErLQEhpAEh9QEsZwAhkQErcAIrAAMsnQErfAAhgwI11gErDAAhDQAhWgI2WQI1rABIZgArjQI1WQI0WQEhgAArDAArZwArPwM1DQAhZgArEAIr0gA1OAErDAAhFQArPgEsewAhyQArZgAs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AQI1QQEr9QE1WQEhIwAhpQErmgE1LQErtgArFwA0DAAhpQEr7AArDAAhggAr6gAhFwAhWQIrKQAhyQArkQEraAErDgAhCwIrKgMhpAErZwArOAErIgArawAr0gArZgAhyQAsewAhDQAh9QErAQEr6gAr9QE1EwI1LQErywArqgAseAArhgArHwArhgAh1gA1DAArIgAhBgIsDQArDQAh9QErewA1hgAhkQEr5gAskQE1nAE09QEryQArWQIrDAAhDAAhhgArkQErDQAhFwA1ywA1DAAh6gAhDAArDQAh6wArhgAryAIrwgEryQArOwErDAAhIwAh6gAhDAAhLQErewAr9QE+ZgArZgAhZAEhLAMrNwIsOAAhRAMrbwEhIwAhCAIsGAAhyQArZgArQwMrewArDAAhDAAhZgAryQAhFwAhZwA16wArOwErDQAhewAhtwA/QgM0tAArQQE1FwAhAAIrRwI1hgAr9QE+aAA0ZgAhZgArLQMrhgArDQAhDQAhHAE1FwAhDAAhhgAr+wArfAAs9QE1ZAEhDAA+DAArLQErDQBIWQEhZgAr9QE0ZgArDAArDAAhZgArewAhDQAhZAEhewAhDAAhhgArFwArDQAhDAAhKgArywArOgFIDQAhDQA1DQAhewArWQIrkQErewAhDAAhGAArDAAhLAMs1QArMAErhgArWgEhewAhLQEr6gArIgAhewAh6gAhIgAhLQErDAAhDQAhyQArewAhewAhDAAhFwAhFwAh6gAhewAh9QErFwAh9QErDQAhDQAhFwAhewAhFwAhZgA1DQAhZgAhDAAhewAhyQA1DAAhswE+ZAEh4AFRtAE+FwAhDAAhDAAh1QArWQIrFwAhhgAhfAAhWQEhWQEhFwA+FgI09QE16gArewArhgAhewAhOgIrDAAhywAr4AE1swE1kQE1DgA1kQErDAArmgArIQMrCwErDAA1DAArLQErkQErZwAr9QErhgAhUgAsywArcgEsLQErAAI+AAI19QE0OgE1bAArZgArDAAhZgAryQArFgI1yQArDQAhDAA16gA0DAArewArhgAhDAArWQIrewAhZgA0yQAr9QE19QEhyQAryQArFwAhLQEhWQIrewAhyQA1ewAhWQEhAAIrZAEhIwArhwArNwIhDAArFwAhbwEhkQE0OQM1ewAhFwAhyQArFwAhDAAhDAAhZwArAQIrWQIrAAI1FwAhDQAhyQIshgArZgAraAAhFwAhFgIh9QE19QE1LQErZgAhhgAhDQArZgA1RwI16gArggArpAEhDQAhnAEsjAArnQE1mgE0JAA+DQAhHgIsqQE1kQErpwE+kQE+DAAhZAIrkQE0DAAhWQI1WQI+WQIrCAI1WQI10gA1ZgArWQEhZgA00gArDAAseAAraAA1RAIrDQAhDwI19QE15wAsZgA1yQA16gArFQA1DQA1ZgArOgE1OAErCwIs9gErZgA1ZgA0DAArIgAh0gAsKgM+6gA+6gAhDQAhkQErDAAhkQE1DAAhZgA1hgA1LQErDAAhAAI+DQAh9QE+DAArIgAhDAAhZgArkQErewAhFwAhAAIrFwAhLQErDAAhyQA0DQArZgArDAAhtwArZAEhewAhDAAhnAErZgA1DQAhFwAhewArkQE0kQErDQAhZgArDAAhDAAhLQMhZgAhDAArDAAhhgAh1QArKgMrQgMrFwAhOgErOAErIgAhewAhFwArhwArhwArDQAhdwEsNwIhZgAr9QEriAA1mQArDAAhDAA+LQE0IgAhDQAhIwArLQMhZgArhwArLQErWQI+1QAhWwEhewAhewAhDAArqgArhgArhgAhNgE1DgAhFwAh6gAhxgIsOwIsZgArXwE10gAsFwAhIgAhyAIsWQEhQQErWQErBQIrQgMhQAErZgArZAEh4gErHwEsLAM+DAAh5AI1NwM19QE19QE+wwErRQIrLQFISAIrFwA2DAArZgAhVgArGAE1fAArFwAhUwArkQArKgMryQArYgIrXQI+9QE0FwAhDAAhyQAr1QArvQIrNQMrLQE+fAE1gAArIQMr+gArCAI+DAAhegErtAA1WQEhDQAsOwMh2gArDQAhLQEhLgEseAArywA19QErAAI1FwArQAEr9QErDQAhLgM+jAA0LAMrDAAh9QA+9QE09wErZgA0IQMr6gAhDAArewAhFwAhWQEhIgAryQA0AAIrDQAr9QEsFQA1ewAryQArDAA1DQAhnAErZgAr5gArFwAheAA2ZgArzQEryQArDAAhowArIQM19QE01QA0hgAhOAE1DAAh9QE+IQMsDAAhZgAhDQAhewAh1QAr9QEr1QArewAhDAAhDAAhhwArrQArOwM+ZAErpwErRwArZwMriAArZAE1IQMrDAAhewAh+wI1ewIhvQI1FwAhQwMrQwMhZQEhAAI1yQIriQAhDQAhDAAhZgA1ewAh3gIryQArgAA0WQEhrAA0IQM19QE+hgAhzgIrDAA0ewAhaQA+XwErIgAhhgArQgMrGwErDAAhDQAhkQArzAArWQEhhgArtwA1hgArZwArDAAhGgIr9QEryQArkQFIDQAhLQErDQAhfAAhDAAhIgAhDAAhZwArewAhLQEr6gAhAQI1DAArCwEhDAAhyQArewAhDQAh1QArIgArZgA1ywArDAAhDAAhAAIrWQEhewAhZgArFwAhDQAhLQErLQEr9QErFwAhZgAryQArZgA+ZgArDAArDAAhewA1ewAhFwAhewAhDAAhewAhWQEhWQEhZgA1LQErWQEhFwAhNAMh9QE1DAArDQAh6gA1AAI1DQAhewAhZgArQAErFwArnAE1LAMrhgAhEAAhDQAhDAArZgAhDAAhkQErkwErDAAhDAAhfAAhewArWQEhLQEhDQAh9QErFwAhDAArLQEr0wIrWQEhFwAhZgAryQArFwAh3gIrZgAhFwAhDAAhFwAhDAAhkQE0ZgAryQArFwAhyQA1DQAhLQErZgArkQEhFwAhewAhywAhFwAhDQAh6gAhDQAhewAhDQAhZAEhFwAhLQEhMQErZAEhewAhLQErswErewAhZAIrDAAhZgArewAhhgArWQEhZwArIgAhDQAhLgErhgAr6gArkQArhgAhDAAr9wE0FwAhFQAs8AAr7AIs1gE1ggA1DwAhrwEr0AArewArFwAhogEr+wE1fAAhnwErJAIsrAIrkQErXgMsagI+ZQE1OAErBwErqwI1kQE0DAAhlgErzAEsDAArIQM+bAArWwIsFwAhFwAr0AIsUgA1RAFItgAr5wAsFgIh9gErzQAhyQA1GQArtAArZwA1ZgArGAErGAErLQErewAhfAErDAA1CAI1GAEsCAI1RgI1ZgA+9QErRwI1kQErDQAhmgErpwErewAhVQA1QAE1FwA0SAI16gAhIgI+DAAhUQA1hwA1yQA0LQErDAArXgMrwgE1DAAhQgM0UgArIgM1ZgA1yQArZwAryQA10gA1yQA0DAA1FwAh6gAhyQA0DAAhkQEr0gArIwA1DAAhrAE1kQE0DAAh9QE+DAA+9QE/OAE0ewAhZgAhdAIrqAArZgArQQE1OAErkQErDAAhUwMrWQI0LQErewAhZgAhyQA0IQM+ewAhDAA11QA09wE+6gArLQE0hgAhUQArDAArLQErDQA0IgAhIQMr9wE+yQArDAAhfAA19QE+KgArDQAhyQIrZAEhDwAhWQEsZAE1awM+DAAh9gEr1QAsiAA0FwAhfAArNAErWgErhgA1ZgArQwMhqAIrZgArWQIrywIrOgIhWQIrFwAhyQIrmQArLQE1kQErpwAr9QE10gAhtwArhgA16gA1DAAhhAArhAAsWQEh6gAhLAM1LwMrZgA1ewA1ZwA2NAMrLQMrrQArhgA1ZgA1FwAhZgMrLQE1eAArWQEhywIrhgArDQA1NAMshgA1DQAhDAAhDQAhDQAh6gAh6gAhhgAhFwAhewAhkgE0DAAhewAhewAhDAAhFQA+DAAhZgAhZwAr6gAhyQArDQAhewAhZgArDAAh6gAh9QErDAAhDAAhIwAh6gA+FwA0DQAh9gE+ewArIgAhWQEhDAArCwIrDAAhDAAhZgArFwAhIwMh9QEhkQAhewAhLQEhkQE1swErZgAryQBRDAAhkQE1DAAhGAIrDAAhZQEhyAEhDQAhpwEr1QBHywArZwArGwE1DAAhIgA01QAhFwAhFwAhLAMrDAAhFwAhAQIrDQAhDAAhFwAhDAAhkgErDQAhywA1yQArFwAhIgAhFwAhFwArFwAhWQErmQA1DAA1ZgArewAhDQAhewAhewAhDAAhkQE1ewAhDAA1ewAhNAMrDQAhewAhDAAsyQArkQErewAh6gAh6gArewAh6gAhhgAhDAAhFwAh9QEr9QErDAAhewAh1QA14QE1ewAhLgE1DAAhewAhewArDAAh9QE0hwAr0gArZgArkgErDAArZwArDwAhZgA1FQA1MAEryQAryQA1ZgA1IgAr0gArUQArFwAhOAE1fAAhRQIhIQM1DAAhDAArkQEryQArFwAryQArnAErWQIrFwAhzAEr6gAhewAhywAhDAAh1QArCwIrDAAhkQFHDAArDAAhkQErZgArkQErewAhyQArZgArFwArywArFwAh0wIhZgArDAAhewArewAhFwAhDAArDAAhyQArkgErrAA1hwArDgAhhgAhFwAhiAAhCwI1IQM0owAs6wAhLQErDAAhDAAh2QEsyQArDQAhDQAryQArLQErDAAheAArFwAhOgEhDQAhWQEhewAhZwAhhgAhewAhIgArDQAhzwArZwArkQE1DQAhywAhDAArDAAhIgAhQwMrZAEhfQAhLQEhDAAhhwArhwAhDQAhFwAhDQA1LAMrFQAr1QArIgArRAEhDAAhewAhQgMrDAAhOgErZgAh7AAhAAIhZQEhQgIhkwErFwAhDAAhIgAhDQAhywArZgAhDAArDAAhZgArvQIrLQErewAhIgAhDAAh4wErewArswEhDAAhkQErDAAhiQArkQEhnQEreAA1ywArDQAhDAArDQAhLQMsWQEhuAArFwAhlgAsewArUQArLQErFwAhIgAhswErDAArDAAhDAArywArWQEhyQArewAhDQAhDAAryAEhDAAhDAAhtAAsDAAhOAEr1QAhDAAhDAAhWQEh6gArDAArZgAryQArIwAhAAIhFwAh9QErNwMrhgAhDQArYgIrDAAhyQArWQEhDQAhyQIrDAArDQAhFgIr6wAhkQEr6gAhZQIhDAAhFwArkQEhkQErewAhFwArDAAhWQEhWQEh6gAr6gAhGAAhDQAhFwAheAArZwAsDAAhZwArewAh9wEr9wE1OgErAAI1bwIrewArDAA0OgErkQEr9QEhDAArFwA1yQA1DAArLQAhFQA1FwArDgA0LQEr6gAh1QA1FwAsLQErMwA1DAArkQE1DQAhDAArDAAhWgEhkQErDAAhIgArDQAhZgArywArFwAhLQErhwAhWQEhZgArFwAhFwAhDAArewAhDQAhZgAr1QAhFwAhDAAhfAArDQArDAAhFwAhyQIr9QErKQA1yQArZQEh9QErNQMrZgArrQAhFwAhhgArZgArDAAhDAA1DQArDAAr4QErpAEsDAAhiAArSQM1ewAhDAA0kQErXwEsZgAhWQErDAAhyQA0WQIruAAr7AIr2wIrZgArUQA0KgMrDAA+yQA1fQAsZgAsCAI1DAAryQArDAMsZwArOgErhgAh1QArPAIrDAAhRwErIgIrkQE1FwArIwAhDAAhDAAhFwAhkQErDAAhKgArFwAhFQArbQIskQErIQMrZgA0ZgA1ZwArewAhhgAhDAAhmAArFwAhLgErLQMsZgAr7gA1ZwArTgAryQA0DAI0DAAhqgAr6wAr2wErDAArDAAhowArZgAr9QEr9QEh1QAsyQA0yQA+sgAr9QE1ZgAr1QAr0gArQAErewAhewAhewAh3gIr+gArigArDQAhhgAhDQAhIgArewAhkQErDAAhDAAhIwAhDAAhhgAhDQAhDQAhFQAhkQErkQEr9wErkQErkgEhDQAhFwAh6gAhZgArIgAhZgArLQErvwIrIgAhewAhSQArDAAhyAEhFwAhyQAhkgErhgAhZgAhDQAhFwAhDQAh6wArDAAhDQAhWQIh6gArDQAhIwAhegEhDAAhIgAhIwMrewAhhgAhDQAhFwAh8QAhIwA1yQA0ZgAsDAAhDAAhhgAhiAAr9QErDAAhOgErLQErDgE1DAAhXgEhgwI1ZwArZwM1jgAr9QE+FwAhegEhOAMrFwAhPAIsWQI1WQEhDgErDAAsZwArZgArhgA0yQA1FwAhaAArKgM1DAArSAArrQArZgArFwAhZgMrNgErCwIrewAhtwAsawM1fAAhhgAhkgArZwAryQA06gA0nAErFwAhDAA0ewA1IgMrnAEhdAIryQArewAhcAE1LgErkQEh9QEhMAI1IQM1DQAhagE1LQErDAAhZgAsLQE0DQArLQEr6gArFQArIQMrgAArfAAhtwAr/gEr9QEraAAhewAhCAI1DgAhFwAhkQErjAAsDAAhfAAhSwM1GAEh1QAhZwArewA1VAErewAhswE1bwIrrgAskwArngA0DAAhawMrzgEhDAAhrQAheAEsDAAhFgEsWgIrQgNHLAMrvQIrWQErhgAhDAAh/gErZgA19QE1DQAhIwM1ewAh0QIhZgMrWQErSAEhyAEhAAIryQArtgArIgA1MAEhPwMrZwArDAAhewAhFwAhDQAhFwAhZgArDAAh6wArDAAhDAAhDQAhFwAhewAhWQEhLQAhewAhDgAhQgMhDAAhDQAhhgAhnQErDAAhewAh6gAhZgAr6gAhIgAhewAhZwArLQEhZAEhewAhDAAhDQAhWQEhWQEhDQAhWQEhDgAhDAAhWgEhDQAhfAAhIwAhyQArDAAhDAAhWQEhFwAh9QErewAhewAhewAhIgAhyQA1yQArIwAryQArewAhNQArzwErZAEhLQEhDAAhtQErkQErTgAhDAAh6gAhWQEhhgAhDAAhFgIrWgEhGAAh6gAhUwArWQEhfAAh/gEhywAr6gAhDAAhbwIhkQAh9QEhDQAhDAAh6gAhDQAh1QArDAAhDAAhZAEhDAAhZgArbwIrFwAh0wIrIgAhWQEhGAAhWgEhDAAhIgAhWQEhNgEhDAAhZgAhZwArDAAh6wA0ewAhAAIrkQErDAAh6wArDQAhWQEhDQAhyAEh6gAhIgArIgArewAhnAErewAhewAhewAhZgAhIQNHWgEh6gAhDQAhhgAhDAAhkQErewA/DAAh/gEr9QEhywArewAhLAMrIgAryQArZAEhDAAhWQEh6gAhDAArDAAhDAAhDAAhDAAhFwAhWQIhewAh6gAhyQA19wErDQAhZQIrDAAhewAhIgAhWQEhyQArWQEhDQAhewAhDQAhIgAh9QErLAMhewAhDQAhDAAhFwAhDAAhDQAhDAArewAh9QEryQArDAAhDAAhDAAhswEhFwAhWQEhDAAhFwAhWgEhDQAh6gAr6gArDAAhewAhDAAhswErDAAhkQErewAhDAAhkQErewAh6gAhewAhyQArLQErDAAhIwArewAhDAAhcgEhWQIryQAryQArFwAhhgAryQArFwAh6wArAQI11QArLQEryQArDAAh4AEsygIrkQErZgA+RQM+9QEhAQIrDAA0IgMrLQEruQAryQArOAErhgAhIgAhDAAhIgAhDQAhIgAhDAAhFwAhWQIhyQArFwAhDAAhDQAhDQAhfAAhhgAhFwAhWQEhkQE1iAArFwArhwAr2QArDAAhDAAh8AAspQErrgEhewAhYgIrdAIrpAErVgAhOgIhgAErewAhyQIsZwAhZwMhRwArDAArewAhEgAhPgErRQIhsgArtAArNwMsLQMrvgIrewArkQErPQA1DAArRAA1WQIreAEh0wIrLQErewArCwIr6gA16gAhNAMsewAhhgAhRgIrewAhFwAhLQErkwErHAAryQArQwMrEgArDAAhKQArhgAr9QErdgEhmgErhgAhWQIrDAAryQArEgArDAArLQEhLgMsZgAhBgIr9wEsewAhAAIr6gAr",
    6: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABGAEmCMIdRaLogAkhgEACACAiQAAAAgAAAAAAAACKXASiiMAEAII4wBAhgBACQKAAAAAAAAAAAAAAAAACAAQCEAIAAAAAD333t/rffee2+/t94aC4j1xloqiRCcMGEEIYApKQD33lvv6nPOe2/tN8ZbSQ23xnstjAAAAAAAAAAAAAA3wAoLoDeOcmuEkIZCCCCV0gIogABAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPXWem+ttdZ6b/011hoDjLDWWmqoBMQwBQgRADhmCLW2nmOtp5Z6a+4xkkpjnLXWWmu8AAAAAAAAAAAAAHdWOiCAkVQ4I4wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJJBYIoS1whoIDQDACAAAAIAIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAIAIAkAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALUGGAMEtUYCJ5QkAAAEADEAIqCMAAAAQAAAAAAAALAAQkEAoRAaSAAAgAAAAIRAAAAEAAAAAAAAAAAAAAAACAAEEIQAAQC31nprvLXWem+t51Zqawi1UlqjjQAAEAQAgAAABAC11nprrbXWem+slFJaKayxQlpvjAAAAAAAAAAAAAC1AjgrpLUSQi0htcZaaYjxxlpr7TPGSCCAtcdIYcAgAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEYIAAAgVBgoACPfeev+t9997++21xhprrnXWeu/sgYQYIYClghgrhPfWW2+tt95bf/21VloqhffWWuutAAAAAAAAAAAAALOeMimI99Zaa6QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAtbfaa4y91/pvubnWSmmItdbaa6whgABAAAAAAAIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlYBIQoiRAsoBCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAEAEAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAARQEhIKJRSQiEthAAAQAEAAEgAAIBACAAEAEAIAAAQAAohIAFSQCGEAAIAIAQAAAAgAAAAAAAAAAAAAAAAAAABCBACAACA98p6Y6y13lpjrLXaCiEotMxYIIwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAANMJYAwgAAAgISPfSWyut997ba631xxspjPfeGyus0IIIoQAAAhCigLXWWiustdIaK62V0klDLPXSCgEsAAAAAAAAAAAAALXc0AkolNYKAgwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9997773//vv//fXWe2uttd57/7090HjvnQAC+PutAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAccpbb620ynhvrQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFTWUGktN1ZSaIcxxAAoQSAQECoAAAAAAAAAAAAAABAASAGAAEAQIAwRQEAIAQAEUAAAAAAAAAAAAAAAAABAAAAAIQQAAAD33vtvv/fee++vt955w4811FhDLTFYUGcEJhBAKYD33ntLLvfOe2lM99574S033nvjLQAAAAAAAAAAAAAxxHpjLRFceOOMENZAQSU500hphRGAAAAABBACAAAABAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhAIAYAgAAABAAPX2+++vtfb676/U1tpDjRFWGmNEAZQSQwAxBDDBCLXWemuttf7bb+0RVlphpTXWWiOlAAAAAAAAAAAAAJVUGMOMEMQwS4wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAURSQg0BVlpCjQAQCEANBAAAIAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALEQemGFvVZg4ZQREAIhBAQAAAAAAAAAAAAAAABAAAUUQgEBBVICCAAQxAAEABQUAAAEAAAAAAAAAAAAADEAEEAEMAAAAQD/fn/v7f/+fu+tN1Z6Sa+FOlDhDAAAEEAAAABAgAC11nrvHbXUWqutnfZaSS019mpJrQAAAAAAAAAAAAC3VnpLBLVSWkkFt85ZYYy33ltrrZVWSEmEMQMAQAkhABACAAEAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABIIIQAgEBAAIKPffe++/9957773331tprbfee+ukhQQYYwyVhhJhBPfW+2ult95bV4WV3lpphffeWmstAAAAAAAAAAAAALVeemmdtdR4a6UAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9/Z/a+33/vv775X2emstEMYYWi0AAAACAAEEAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFdRAQQ2wRMhBjAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAACsEBEAAAgQUAEABAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUUEhBhRRQSGEFBEAAQQAwQAABAABACAAEAAAAAQQQQAghoAFCCCEAEFBAAACFAAAJgAAAAAAAAAAAAAAAUABAABAAAAAEt95aQaX33ltprVXYEkGFlEZAQSAQBBBAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEIYQQ4UQgBJAP/+22ul997b67X39NtBhZdW2kMkkkBQIAACCECJJLXWWmultdZaSaXX3hphJZfUUKGlAAAAAAAAAAAAAJfeSgCNlFQKYIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//77/733/vv///feWu8ttd7a770wgvD/rSEC8H/vAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAs0w6b620EnpvrQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFACAAAAEIAAAAAAAAAAAAAAAAAAAAQAAABAAAAABAACAIAEAAAAgAAAAAAARACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB30nBrJRPGUCstAAAAAAAAAAAAACBAUEOEEBBQIwQwBBALACXYUGsEMkpQKAEzQFBJIQAAAAAAAAAAAAABEEABAQAIUCMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADFGMKcUMUR5a4UAAAAAAAAAAAAAEQIQgQwBACDhCBACQEENEAYRYwgAhBBBAAEEEEIIAAAAAAAAAAAAAAAAAAEhAABAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAIAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBAAAAAAEAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAIAAAAAAFWFBNBQQQQAkFAAAAAAAAAAAAAAAAcAAAAABgAAAEVFAJBaQQSAkBEEhQAAAAAEAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAoAAAAACAAAAAAAAAAAAAAAAAABABBCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAABXceGMtNVZ6a60AAAAAAAAAAAAAAQQQo4wBEFIDBBPUMWEAEcQaY4UlUFBACBFSUEkIAAAAAAAAAAAAAAQMAEMMBAQgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAQAgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAgAQAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQAAJhIAAQAkFAAAAAAAAAAAAAABCAAAEEAAAAQAQQAAAADFAAAEAABBAAAEAAEAIBQAAAAAAAAAAAAAAQAAABBAAAAAAAAhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJVKECOlk9Zw6aUAAAAAAAAAAAAAEEAQawUQAEApBZVAQgOllEZaAoQXTlABBGZAQAGEAAAAAAAAAAAAAAAAAAIEAAAAQAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABEDw778UAPD7/wAAAAAAAAAAAAQAAHDvrQAAUG//AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwb60AAFDrtQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBAAAIAAAAIAgAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAURFAJJbTUUWGFAAAAAAAAAAAAAAAAQAAFAABACg0UEFBJAbRSUksIEBBSAyEAEABABQAAAAAAAAAAAACAAAAgAAAAQgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABHGWOMMMcZYYw0AAAAAAAAAAAAAEIBAAQAQhFAAARFCGEEpMUIYYSkBhFAhhAGEUCkEAAAAAAAAAAAAAABAAAAAIUQQAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAEAIQAgAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAEAAEAAQQgAAABAAAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBMKAQAQEQBAAAAAAAAAAAAAAAAIEAAAQRASAABAFADAAGEUEkJAAAQAAAAAABAAAAAAAAAAAAAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFLEWGuNNUpYY40AAAAAAAAAAAAAAABAKYwAAEBphDfWUEMks15YaQURBFAhhAAAUGusAAAAAAAAAAAAAABIECEEAAAQYQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAAALUAQAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAVAAAAABEQAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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IgAhDQAh6gAhIwAhewAhewAhZgAhZgBR6gBHyQA0kQEhFwAhFwAhyQArLAMrDAAhFwAhIQMr4AEs6gAhkQE1ZAEhyQAr9QErywAr9QE1yQA0YgI0WQIhDAA0DAA0FwArLQErzAErkQEr9QE06gAhDAAhywA0ywArFwA1fAAhWQE1UQA1RAI1yQAr9QE0LAM1ZgA1DQAhIgAr1QA1ewAhLQEryQA1FgIrDQAh9gErkgAr1gAryQArkQErDAAhDQAhewI0ewAhfAAhDQAhDQAhOAE1FwAhZgArewAhDQAhhgAhIQMrIgArLQErIQMrDQAhewAh6wA+FwAhDAAh6gA1DAAhDQAhZgBHewAhywArFwAhswEr6gAhDABRAQIrIgAhyQA19QE+ewAhZgA+WQEhDAArDAAh9QEs6gAhewAhRAEhDAArDQAhFwAhDAAhkQE0kQErDAAhkQErDAAhDAAhyQA0yQArIQMhDQAhWQEhewAhewAhyQArLQMrfAArZgArFwAhDAAhDAA1FwAhDAAhDAAhDAAhDAAhDQArDAAhWQIrDQAhDQAhDAAhDAAhDQAhDQAhDAA0FwAhKgAskQErDAAhDAAhDAArFwAhewAheAArIgAhZgArFwAhDAAhZwArDAAhDAArewAhDQA+DAAhewAhyQArFwAhFwAhDAArewAhDAAhDAAhFwAhDQAhDAAhDQAhDQAhDAAhDQAhDAAhDAAhDQAhZgAryQArhgAhDQAhDAAhkQErkwE1DQAhswErDAAhkQErDQAhDAAhDAAhWgEhDAAhyQArhgArfAAhDAAhyQAryQAr0AIrDQAh1QArewAhIgArhgArDQAhDAAhDAAhDQAhRAIryQArDAAhewAhyQArewAhDAAhFwAhFwAhDAAhDAAh9QErkQErkQEryQAryQAryQArDAAryAEhWgEhDAArZAEh6wAhkQErhwAhFwAhDAAhewAhZgEhDAAhewAhhgAhDAAhfQAhyQA+6gArFwAhGAAh0wIhyQArDAAhDAAhZgArWQEhFwAhyQA+FwAhIgMrkQErDQAhDAAhDgAhDAArDAAh9QErewAhFwAhFwAhyQA0WQEhZgArFwAh6gAhhgAhDAArKgM1ZgArFwAhDAAhDAAhDAAhewAhDAAhkQE09gE+oAI1ywA1YAI1ewAhEgA1TAArIQM1ewAr5wArgQI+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",
    7: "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AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACWVlLpBdYSWAklAAAAAAAAAAAAABQQUEMBhAhQSQi3VkAhJfYSAiklkBBAAakAAABAgQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABRSQqkllFBCCaUAAAAAAAAAAAAAFBJCaYwUQkArhJAWQgk0FFBIqTAAAEABAAAAQAAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAEAAAAQAAAAAAAAQAAAAAgABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAXUFBpKYcUUAgAAAAAAAAAAAAAAAJAQAABAgAAAAGFRFBIBQQQUAAAAABQAQGFAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJVyWmuttVJaa60AAAAAAAAAAAAAlDBcK4UV8FBpobXWWmMFtXZySQkQEFApoZQASCEhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQUgAABBACAAAAAAAAAAAAAAAAABACAAAAhAAAAQCAQAoBAAAAAiEAABACAACAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQYAkmlhBoDSY0AAAAAAAAAAAAABBBCAAgEEEAIARRAUAklhARAKYEAEAABAAAQAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAghjyr/UAEPD/lQQAAAAAAAAAAAASCHB7rQIA8G+tAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACnAFBBCZYCUwAlAAAAAAAAAAAAAIQQUAIBhBBACgEXFlADAdVSUgkFAAAQAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABRSUimhNAJSISEAAAAAAAAAAAAAFABAKYQUAhApIJRWQiEllJZCCSEAEAAAAQAQAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACCAAAAAAAAAAAAAAAAAAACAAAEAAIQAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhEBACAKAQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUQEAIAIVAAAAABABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJVGeGmtlFZSaa0AAAAAAAAAAAAANXJQIwERAlBBIbXWeGuttFZYK6WEAAAhgQQQQCGBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAAAQQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAIQQAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    8: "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AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAt3/6b6W9dvYvLQAAAAAAAAAAAACUUtJ5rRQQQjmlAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAv/d/a6322/t7rwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAEAAAYQAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAEAEAAAYQQAAgAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJQQQAAhlBBCCAEAAAAAAAAAAAAAhABACAGUEEAIIYQAAAABjBJCACGEAEAIAQQAQAgAAAAAAAAAAAAAAAAAAAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIRQQgkBEFBICIUAAAAAAAAAAAAABBBAAAAEUAIAAAAAQAABAFBACKEAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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hwArVQArRQErWQEhDwM1aQA1ZwAhNAMhWwIrbAArQwMhtgArdAIrhQIrfQIhZwIhbAIrZQIrFwAhjgIrWgIrqAIrbAIrWQIrkgIhkwEhewIrLQMsyQAryAIrUwAr0QIriQArLQAhDAM00gArIgM1OwM1ZwA1IQM19QEhNAMrOAMrlgAhLAM1zAArdwErZgArWQEhvgIrhgAr2gArigArOAEr2AIryAEhyQArDQAr9wErRQIrZwArAAI16gIr0wEhFQAhFgIreAAs4QEhhgArZAEhDAArZAEhNwIsZwArMwIsNwMrMgIsbwEhZwAriAArkgEr4AIrpwArLQFI+QIsGAA1pgIrIwMrewAhZQEhhgAhFwAh9QAhQgIsDAAhkQAhFwAhZQIrewAhZwA1sgArDAAhewI1bwIrSwIrQgMreAArWQEhFwAhWQEhNgE1hgAryAEhDgAragMrZgArWgEhyQIsIQMrWgEh0wEhOgEr0QEsWgEhIgIrewAhDQAh3gIhWQEhLQEryAEh6gAhWQEhhgAhFgI1hgArLAMrLQErFgIrLQEhQgMsZAEhtAArgAArLQErfAErZwArDAIrFwAr8AAhSAArewAhZgAhoAArWQIrzgErnAE1DAAhigIrVgAhWgIhGAArOAErgAAryQArHAA19wE0ZgArtgA1yQArIgAhGQErWQEhDQArLQErtwArfQEsIQMrFwAh/gE1yQAr9QEhkQArCAIsDQAhZgArFwAh0gA11wArywAhmAErDQAhrgE1IQMrfAA1ZgAsMQErhgAh7gArDAAhXgE1FwAhZAIrDAAhkQErigAsLQErDAAhtAArWQI1DAAhRwI1ZwArywArFwAh2gArDQAhqgAryQArewAhSAEsOgE1bAA1tAAr9QErZgArQAErDQAhAAI11QA1FwAhDAAhLQAhZwArLQErbAAr0gArDQAhWgEh9QErhgAr9QE1DAAhkQErZgEhyQArDAAhewAryQBIcgEr9QE19QErWQEhLQErkQErFwAhDAAhewAhLQErewAhDAAh6wAhDQAhDAAhyQArDAAhewAhDQAhFwAhewAhDQArnAE1ewAhwgEspAEs1QAskQEr/gFRLQErhgArewAhfAArewAhEQEsewAhyQAhIgArewArQgNIDQAhDAAr9QErDQAh9QErDAAhewAhewAh9wEr1QAhDAAhFwAhIgAhDAAhIgAhkQErywAhIgAhLQErDAAhkgErFwAhFwAhWQEhyQArewAh6gAhZAEhewArRAErDAAh9QErZgArkQE1bAIrDAAh1QArFwAhewArZwArWgEhLQErFwAhhgArDQAhZgAhIgA1yQArfQAhewAhewAhFwAhDQArDQArDAAh9QErDgAhyQArLgNIzAAspwErLQErDAAhhAArZwAr/gEr9QE1ewAhQAEr9QErewArWQEhLQErOAErLQErlgA1ewAhMAIrLQE1DAArhgAhtwArLAMryQA1LQErLQErewA0MwA+/gErFwAh/gErhgAhLQE0DAAhewAhyQA0hgAhZgAryQAhFwAhAAIrZgAr9QE0ewAhDAAhhwAhewAhkQErDQAhLQEryQAhDAAh/gE1ZgArLQErDQAhewAhFwAhAAIrFwAh1QAhewAhDQAhDQAhDAAhDAAhAQIrDQAhyQArDAAhDQAhewAhDAAh9QErLQErewAhyQArWQEhyQArkQEr9QE1FwAh9QE+OAErFwAhDAAh1QArDQAh6gAhZwArewAhLQEr1QAhewAhkwErkgErrQArkwErRAE1OAErKQArDAAhDQArAgIr9QE1nQErrAE1OAErQQEsYAE1WQI1hwAhZgArDQAhbAIrLQErPAErLQErOgEr9QErWQIrbQIrDAAhAAIrEgIrZgAr1QArFwArhgArDQArRwArDAA0kQA1DAAhhAArFgI1+wArWgEh9gErAQI19QErggArNgE1ewAryQArEQEsLQE1LQErLQE11QArFwAheAArFwArlgA11QAhewAr3wIrFwAhewAhDAAh6wAhbwEhLAMrkQErpwAhZQEhDQAhDAAhZwA1ewAhLQErZwArDQAhWQEhZgArDAAhDQAhZgAr9QErDQAh9QErewAhIgAhZgA1ewAhmQAsDAArIwAhIQMrLQErLQErFwAhAAIrewAhZgArmgErZgArkwEhewAhLQErLQErZgArDAAryQArhABSewAh/gErDQAhOAEr1QArZwAr9QErewAh9QErDQAhDQAhkQErZAEhDQAhDQAhIgAhDQAh4AIrkQErFwAhLQErFwAhtwArewAhLAMrewA1kQErIgAhZgArWQEhDQAhewAhLQEr3gIrDQAh9QE16gAhSQArDQAhhgA1yQArWgEhDAAh6gAhFwAhZAEh6gAhNwIhDAAhDQAh4AIriAAhDAAhbwEhLQErDQAhhwArZAIrDQAhWQIrZgAriQArDAAhDQAhDgAhFwAhWQEhWQEhDQA1LQErDgAh3gIhDAArZgA1QQErQAE1hgArQgMhZwArDQArDQAh6gA+hgAhZgArOAErewArZwArmgErDAAhkQErDAArhAArDQAhDAAhpAErFwA1LQEreAArLgEragArFwAhZgA1kQEhDAArZgArFwAhkQEr/gErDAAhIgAhFQAshgAhggA1yQArZgArDAA+mAArewAhZgArewA01QAhFwAhewAsOAErewArIgAhZgAr9QE1yQArLQErFwAhogErkQErDQA0LQErVgE0DAArIQMrNgA1+AErCAIrhgAheAAskQE1kQErtgArLANIDAAhnAEhLQErWQI1ZAIr9QEhkgA1MwAr9QEr9QErDAAhnQErIgArtgArFwAhUgA0LQE1LQEr9QEr9gEsZgArrwA1ZgBIQQEs9QErZgA+yQAreAA+FwAh6gAhLQErewArewAhKgNHRAIr/gE1DAArfAErewAhIgAhewAh6wArFwAhyQArkgErIgAhZgA0NAMrZgA1kwEhyQArDQAhAAI1LQErDQAh0gAsewAhywArDAAhewAhFwAhDAAhhwArDAAhFwAh9QEr6gAhFwAhWQIhewAr9wEhDAAh6gAhIgAhDQAhDQAhWQEhZgAr9QErDAA1xgIrewAhFwA1aQAhZwArOAErwgEsDAAhkQErZgAryQArFwAhewAh0gArIQMhLQErGQErDQAhLgE1FwAhIQNHvQIrLgFIhgAhQAE1IQMrWQEhDAAh9QErewAhDAAhIgAhDAArDAArDAAr9QErDAArkwErnAEr9QErZgArDQAhWQEhZgArFwAhewAhhgAhDQAhkQE1ewAhDAAhLQErewAhDQAhZAEhZAEhZgArFwAhWQEhLQErFwAhDAAhDAAhZgAr9QErewAhyQAhyQAhKQAhLQE1ZgArswEhCAIr9QEr9QE1CAI1ewAhZgArCQIr9QE+DQAhkQEhlgErbwIrDAArLQEr9QErfQI1ewAhYgI0BAErjgAhDAAhywArZgArDQArDAAhewA1OAE1IgAhCQIrDQAh9QE09gErAQIrLQErFQA0ywAhLgE0FwAhDQAh/gE+9QE0AQIrFwAhhgAhQwMrDQAhNwIhvgIhDAAr0wIsAAIsDAAhDAAhDAAhFwAhhwAhZgArewAhDAAhDAAhewAhWQEhewAh1QAhDQBHDQAhDAArIgAhFwAhywArIgAh9QEhLQErswErLAMhyQArZgArFgIr9QEhDAAh9QE+GAIrWQEhewAhDQAhZwArewArIgArAAIrkQErDAAhkQErIQMhMwEsyQAhjAArkwErDQAhXwEhhgAhkQErkQErkQErRAErDAAhZgArDAAhZgArDAArFwArZgArNAAsDAArDQAryQArFwArDAAh9gErewArDAAhewAhxgIhDAArkgErZgArZAErNgErGAI1yQAr0AI16gAh9gErewArOgErmgErXQMrEAAhbAI1OgEryQAhkQEr0AArNQArewAhfgArWQIrWQEhqgArFQArhgArLgE1LQE1FwAhAAIs0gArPAIrNgErIgArgAArywArZgAryQArZgAr/gErOwIrEgIr9QErewAhzgIhkQErZAErhgAhbwEhCwIrRgErDAAhhwArdgIrZgArIgAhkQEhWQEhewAhDQAhDAAhZgArhgAhhgAhDAAhewAhWQEhFwAh9wErFwAhyQArDAAhIgAr9gErOAErswErDAAhpAErLQEhywArDQAhZgAr1QArFgIrLQErZgArhgArZwAr1gE1IgAhewAhbwEh9QAhDAAhFwArFwAhDAAhWQIrWQEhhgAhLQErewAhyQAryQAh9QErWQEhDAAreAArLQMrDQAhDAAhQwMhZAEhDAAhNwIhFwAhjwAr1QArZgArkQEr6wArWQIhZgArewAhDAAhggEsDQAhDAAhewArZwArDQArfAAhhgArDAAh9QEhDAAhZwArFwAr9gErDAAr9QEr8AArMAErDAAhkQEreAArkQE1QAErLQEr0gArZAIrkQEhiwIrFwAh/gE+GAAhFwAsewAhLgEhZgA1ZgArDQAh9QErFwAhZwA1IgArDAArCwIh9gErpAErtgArygIrZAEhLgMrsAErDAArRAErewAhHAA19gE1HAIrHAAh1QA1+AErQQE19QE18AArGQE1jgAsDAAhEAArkQErYgI1LQE1hgAhrwErDQAhkgErCQIsYgIrjAI1DAAhCQErZgArDAAhCQE1FQA2DAAr1QAr2gArhgAhgAA1fgErDQAhPgErewAh5gAsAAI1yQArZwMs9QEr9QE19QE1OwE19QEr5gA+ewArhgAhFQArWQEhLQNIZgA1ZgAr5gA1ewAhDAArEAIrDQAhmAAsZgAruQAr1QA1MQE1ewAhLQEr6gA1jAArhwA1DAAhtwA1LQErSAArLQErnAA1LQM1ZgArmgAsZgA+OAErIgNIIwAhFwAhYgIsewAhLQErMAE+LQErDAAhWwI1WQIrWgI+ZgArDQAhLQErLAMrIQMr6gA1ZgArggAsOAE0OAErZgArDAA1hgAhDAA0ewAhDAA0DQAhFwAhZgArDAAhDQAh6gAhZgAr9QE+ewArDAAhkQErpwErQQE1LQErewAhRAI1ewAh1QA+DAA+ewAhpAErkQAhFQA1DQAh9wEhewAhDAAhDQAhLQEr0gAreAArLQE0DQArywArDQAhewAhDQAhyQA1ZwArLQEr9QEr7gIrFwAhZgA1ZgArgAA0DgE1WQErDAAheAArLgErZgBIIQNHaAA0JAA0FwA1IgMrjAA19QE+IQMhDQAhyQA1ZgArLQAhWQI+1QA1ZgA1ewAh9QE1ogArDQAhRwArGQE1DAAryQA1ewAhOgI1UQArDAAhEwI1DAAhewAryAIryQA0DQArFwAhDQA+LQErZwA1yQArewAhDAAhswErDQAhLAMrjAArhgAhOAErkQErkQErDAIryQArDAArGAA1yQArhgAhkgErkwErkQEhZAEhDAAhZAIrDQAhDAAhZgArewAhZwArrAArFwAhewArNgErRAEr9QErlgAr9QE1ewArEgIr1QAshgAhOgErZgAr0gAr9QErewAhZAEhZAEhfQAhDAAhewAh6wAh9QE0zAAhyQA11QAhDAAhWQIrDAArkQErFwArZgArWQEhZgArDAArDAAhZwArDQAhkQEr9QErewAhLQEr9QErzAErewAhWwEhWQEhDQAhyQAhewAhyQArZgAryQArkQErFwAhkQErmAArFwAhFwAh6gAhyQIryQArDAAhDAAhewAhDAArLQE0ewArDAAhFwAhDAArFwAhDAAhOAErDAAhFwAh9QErDAAhDQAhewAhDAArFwAhfAArZAEhnAA1AAIh9wEsewAh6wAhZgA1kQErDAAhDAAhkQErFwAhPwArDAAhjAArWQIhewAhIgAhyQAryQArZgA19QEr9QErIgAhZgA0IgAh0gArywArWQEhZgArZwAr9QErZgArWQEhLQErFwAhLQErZAEhZgArIgAhIgAr9QE06gAhewAhhgAhZgArWQI1FwAh6gAhDAArZgAr6gAhewAhDAAryQAhDQAhFwAhZAEhkQErywArhgAhDQAhZgArfAAhZgArkQE1ewAhhgAhkQErDAAhyQArZwArFwAhewAhFwAhkQErZAEhyQAh9QEr9QErDAAhDAArDAArCAIrewAhewAhewAhDQAhkQErewAr9QE0LgErywArZgArFQAsDAAhkQArDAArewArZgAhVAAryQAruwArnAErMQMrUQA1jAArMAErpAErggArSAIrnwEs8AIr9QE1uAArjAA1tgArZgEhMQE0hAArDAErgAI1bAArewIrngIrWQIrDAAhhAArLQEregIrigI19QErigIr9wErkQIrewA0DAAhGAIrkQE1mgA1GwEr0gAstgArDAAruwArOwMrOAErZwArhgArSAEsUgAr/gErtgArDQAhLAMsewA0DAArOAEsyQArAQI1yQArewAraAMrGwEreAArOgErOgErigArLQErQAE19QEr9QErCQIryQAr+gAsFwArDAAhhAAsmAArIwAhywArLQM1DAArQwMrIQM+kQArZAErDAAh0wIs6wA18AArewAs9QEhaAEhAAI0LQErpwAhpgIhLQM1FwAhqAIrDQAhcgE1ewAhWQIrMAIrbwI17QAhDAAh9gErZAIrhgAhDAAr3gI1DAAhDQAhgAEshgAh9QE1ewAhMQMrDQAh3gIrOAErkgArDAAhDAArewAhDQAhWQEhZwArIgAryQArDAAh9QErDAAh6gAhyQA1DAAh9QEr9QE1swEhUgAh0gArRAErggAr9QErCAIh9QE+LQErRAIs9QE1ZAIrDAAhZgIrkQErLgArDAAhDAAhggA1OAE1kQEhAAIrXAIrGQArDAAhdgI1AAI1fwAhyAIrPgErZgArRgIrDAArEwIr9QErZgAryQAsDQAh6gA1ZgArewAhyAIrZgArDAAr9QEr9QE19QE1ZgArrAA1qgA1uAArIgMrpAErtgA1LQE0LgEhSgMrDAAhQAE1IQMhDAAhEgArDAArDAAh9QEr9QEhZwAr9QErfAAsewArywAhbQIrWQIhpwArOgErMgErWQIhSAMrIgMhBQE1ywA1DAAh5gErDAAhAAIrIgMrZgAseAA1LQErZgArZwArDQAhzwAryQArRAIrGAEsQAE1hgAhIQMrZgArDAAr0AAsIQMhFwArLQErMAErtAArZgAr2AIrhgA1FQArZgArDgArfAE1FwAhewAhZgAryQArDAArDAAhFwAhewAhFwAh6wArDAArFwAhIgArFwAhywArCAIrewArZgArDQAhFwAhIgArFwAhDAAhZgArIgAhDAAh9QErWQEhDAAhIwAr9QErZgArfAAhIgAhZgAhDAArWQEhFwAhIQMrZwArLQEhDQAhIgAhyQAr1gErDAAhDAArDQAhLQErDAArDAAhIgArIwArDAAhkQErewAhyQAr6wAhDgAhWQIhFwAryQArywArFwAhDAAhGAArDAAhpwErOAErDAAh9QEr9QErDAArDAA1LQErPwArewIrFwAhewAhDQAhkQErDQAhyQArDQAhFQArDAArhgAr0gAr9QEh1QIrCAIsDAAh1QArFwArRAErFwAh9gErAAIrnAErkQErDAArFwAh9QEr6gAhAAIr9QEryQArewAraAAr6wAhDAAh9QErZwAhZgArnAEhDQAhywArZgAhZgArIgAhIgAhfAAh9QEhewAhhgAhZgArkQEr6gAhZQEhDAAhZgAhDAAhFwAhDQAhDQAhDQArDQAhFwAh1QBH9gErywAsEQArLQErkQErkgErkQErkgErDAAhZgArRAErWwIrewAhrwErDQAh9QErFwAhgAIrywArDAArDQAhDQAhZgArDAAhewAreAArlgArDAAh6gAhlgA1yQAryQA1DAArewArFwAh9QErZgArDAAhFwAhDAA0pwEhkQErkQE+kQEhFwAhyQA+DAA+yQAhDAAh9QE+DAAryQArDAAhywA1FwAhDQAhewAheABHDAA0ZgArDQArFwAhyQA0DAAhFwAhKQAsDgAhZgA+DAAhyQArDAAryQArewAhewAhAQIrhgAhIQMryQArCwIrFwAhewAh1QArDAAhFwAhDAAhDAAhFwAhewAhDAAhDAAhDQAhDQAhDAA1DAAhyQArlgAs6gAhWQIrewAhDQAh6gA1DAArZgAryQArFwAhkQErDAArDAAhZgArDAArDQAhkQErywA1DAAhAAErewAh9QEhyQA19QErLQEr8QArLQEh9QErIgAhhgAhewAhDAAhyQArDQArDQAhRAEhyQArDQAhDQAh6gAhDAAhDAAr1QAr/gErDAAhLQErhgArywArNQMrtAE1kgEr9QErkQErDAAh1gAroAArDAArDAAhDAArDAAhFwAryQArDAArCAI1IgAhFwAhFwAhDQArDAArRAErZgA+kQAh6wArIwAh9QErDAAhyQArkQAhewAhWQEhFwAhZgArDAAhFwAhyQArkQErkQErDAArLQEr6gAhDAAhFwAhewAhhgAhyQAhZgAhewAr6gAhZwArewArWgIrDAAhyQArGAAhZgArAQIr9QEhIwArDAAhVAErkQEh9gEr+gArGAAhggArYgIrhgArDAAhzAErWgEh0gAsDQAhLQErLgEhDAAr9QEr+gArlgArDAAhywA1hgAhZwAhFwAhyQArZwA1ZgBHZgBI8QArswE+1QA0kQErIgM1yQA1DAAhOgE1LQEr1QArIwAhWQI0WQI1DAAhWgI1DAAhbQI+WQIrDAArywA+yQA0MwA1yQAr9QE0DQA0yQA1ZgArDAAhyQArZgA19QErDAAhZgArvQIrDAAhDAArDQAhDQAhkQE1ewAhaAA1DAArFQAsLgEhLgEhggA1FwAhIgAr9gErewAh+gArZgA1ewAhDAAhOwEs0wE10gAh6gAhnQE0yQArFwAhRAE1WQI09QErdAI1FwAhDAA1FwArDQA1DAArUwA1DAAreAA1FwAhNgEryQArDAA1AAI1DAAhXgEsIgMrDAArDAArNAMsewAhFwAhDAAhDgAhyQAr+wAsIgArDAAhewAhLQEhyQAr6gArDAArZgAr1QArDAArywAhWQEhDAArtAArZgAr0gAryQAr6gAhIwAhFwAhIwA10gAsDQAhDAArZgArZgArqgArkQErewAhLQErkQErDAAhDAAhDAAhDAAhZgAryQArkQAhfAAhDAAh/gErDAAhLQErLQErWQEhywArewAh6wArDAAhewAhyQArLQErDAArIQMrDAArDQA1DQAhywAh6gA1ewAhywArewAhDAAhDAAhFwAhWgEhDAAhDQAhDAAhkQErZgAr9QEhhgAhDAAhbAIrZgArFwAhewAhywAr9QErDQAhIgAhDgAhDAArpQEryQAhOAM1DAAhGQE1DQAhFwA00gA1kQE1kgErFwAh+wA+WQErOAErNAMsPQArCwErkQErUgArDAAhLQErVAAriAAr1QArWgIrCQIrMAI1kQErDAA1FQAr6gAhDAA1FwAhLgE1DAA0yQA0HQE1IgAhAAIsqgA1DQAhDQAr1QArUgAreAArFQArkQAhyAEhQQErhgAryQA0ZwArewAhZgA14AE1DAAhkQA1ZgAr4AEr9gE1hgArZQIrjgArIwAhPQAsmgErWQEhLgE10AIrZgI1yQArDAAhEgIrLQErFQA1yQAryQArDAA12gArIgMreAArDQAhLgMryQA19gErDAA1DAAhDQAhyQArDAArkQErGwArIQMrXAErWQEhywA/ywA+EgArDAAh8QArQAE1DAAhhAAsewAhmAAs1QArZwArRAArBAErWQIhWQIrrwIryQA1fgArFQArDAAhYAErZgArZgArbAAr6gA0hgArDAAhLgErDQAhFQAsywAr/AErAAIrDAAhDAAhIgA1LQErIgArhgAhUgArDAArtAArhgAhUwArZgArhgArDAAhtAAsDAAh9QErFwAhCQI1DAAhewAhDAAhewAhWQEhFwAhDAAhZAEhZwArFwAhWQEhewAhDAAhDAAhewAhDQArIgAhZAEh9QErswEhZgArDAAhhgAhDAAr9QAr+wArZgAh3gIrFwAhhgArZAEhDAAhhgAhDAAhIwAhewAhDAArFwAhIgAhDQAh6gAhDQAhDAAhZgArDAAh6wAhhgAhewAhFwAhDAAhFwAhLQEhhgAhWgEhRAEhDAAh6gAhIgAhZgArDAAh6gAhewAhewAhDAAhkgErWQEhDAAhhwAhFwAhDAAhWQIrewAhLgErkQE0ewAh6gAhewAhDAAhewArLQErFgIrDQAhDAAhDAAhDAAhDAAhDQAhWQEhDQAhDAAhyQAr9QErDQAhhgAhIgAr6gAh9QEr9QEhewAhDQAh1QArIwAhewAhDAAhFwAhDAAhWQEhDAAhywArFwAhIgAhDAAryQArYgIh0gArwgIrkQEh0QIhpAErHAA/ewAhLQEr5gArPQArGQIhMQIrJQArlQEraAE/aAAhigA1DAAhCAIrhgAhDgMryQArIgMrZgAhSAErewArfAEr9QErDAAhIgMs9wEhyQArtAA1BgJIAQIrzAEhNAA1PgArXgMrkwErNgErUwAhOwEr9gEr9QErzAE0DAAhhgAhDAA1ywArLQE1twAryQArIgA0DQAhWgIrVAAr1QArDQAhugArDAAryQArWQIrDAAhZwArIQM1DAArZwA1DAArewAhDAAr",
    9: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJVQQimtlRZiKaGAAEIoIYWQQgghBABACAAAAAAAAIQSSgghhBJqKCEAAAAAIAAAAAABAQACAKhUEEAIAQAAAAAAAAAAAACXkkqprdXSWim9p5JKCSWVElIJIYQQQggAhAAAAACVkksuuZeWWg61hJBKCCG1UEopJZUSQimplVJiCaGGEGgIIQQQQgAA1NBOKa2U0k5rtcTSSgmtBBZGqaUAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPf2f3+v9/7/7++UclorvbT+SyunlBJKKYGEEEIpJLTX32vvv/Zfb++U0notpbXS6qmn195LKa3X1n5rrQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFZKqaWUUk4tpYRQSiilkEJCKKUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAQgggpBAACCUAAAAIAAQAAAAAAAAAAAAAAAAAACAAAAgBgAAAACEAAAAAACAAAAAAgAACCAAAEAAAgAAAAAAAAAAAAACkAEoJIJRUSiElhAICAKCEEAIgoYQAAAgAgBAACAClhAIgCAUQAigEAAACAAEAAAAAAYQAQgAEpQAICIQEAAAIAIQACAAAt/d+a///1n5r75ZXSiutttZaK60EAAgAAAAAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPf+fu+/9/Z/L73W1mqopYXXSyullBBKIQWEEkhJCffeW+u999Zfq720mmoqJ5faaiult/Z+a6+X1m4rrwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/9f//+3///9//bbTbm3t9tJvL+UAAEAABAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQUgIAAIAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAAIAIIQAAgAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAtdJaK6201mprrbSUSi2hhNJCKaUAEAAAAQAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALTWWiutlNZSKaWV0hIgiZSSSimlAAAACAQEAAAAALWQUgotpJJKAK2EQFogBYDQSgiglJBKCqWUlEIrpQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA997///333v///bfWzm+/9tL+b+/EUmpv/4RASr/tAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALRSSikltVRqDaWEEEghBQUAQAEhhABAAAEEAEAIAJQQQgAlEAACKAUEEAAIAIQQAAEFBRAKKQGUUEIBIQAAAAAAAAAAAAC33lrLrfVWeuuttRJCCSWVUEIIJYQQYAgAhABACCGVkkqssZVWUggllBRaaCmlFFIJKYTWQgmllBBCqaGGEEIIIcQQCgChllpPKaWGVlqprcRQQqktBBBCKCWAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPf+//23///++/+UXlptJbXWWmmllBJCa6WEcNJjpP76Si/v1l7a7/eVVn5pZ7X2/nuvl95Lq6X33lorpQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABFBqqaWU1koppYREAAEgAFBKCKUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAglhBBCCCUAEAIAAQAAAAAABBACAAAAAAAAAAAAAAAgAAAAAAAggAAAACCAAAAAgBBQCACAAAAIAQAAAAAAAAAAAACVVkoAIYUWQgClEBAAAACAEAIAAIQQQAAAhBBACACEEAIBAYQQAgEBBAQAAQEEEAAAADEQQgABlBBACAWEEEgAAIAACAAA1NdqaaWf3nqr99cWaqvjhlBSLKMAQgAABAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPfeWu2v995777/U1kpppZRUWimllFZCaaSU1EopjZfeem+tpdhLK631VHLvJ/fee+2tt9Zaaq2XXlpprQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA3/7fab3/3v5rv5VeSm2llNJKKe2AEAAAhQQAAAiFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAQAAABAAACAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQAgAAAQQAAAAABAAAAAAEAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAABAQAAAAAAAAAAAAEAAAAAAQAAAAldRSSS2U1FpLpRRQYggBJBJqSaEAAEAAIQBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJXUWgiltNRaC62AVEAIBAQQQAEhABACAAQAEAIABKQWSgqlhBZQCCEFFFAoJYSAQAiFpBRCCCWFEEAKKQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9977/7/33vv//b3e2++/1Nb6b62EUHr97xBQ+u+9AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQgAFAABACCEAAAAAAAAAAAAAAAAgBAAAAAAAAAAAAAgAAAAgAAAAAAAAAAAAAAAAAABAAAEAAEAIIAAAAAAAAAAAAACGkEIIJYQQQgglAAAAAAAAAAAAAIQQQAghBBBACCGUEEIIpYYQQAolhBBASAAEEEAIIAQQQAAABABAACHEEEIIAYQQQggAAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAL1SSimlnVDCOecAAAAAAAAAAAAAnFHKOSUMcNB5pZSXYimllBNCLaWEUEIIJYQQwgnll1hKKaWWWEMppQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAIIAQQAQAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAABBAAAAEAEAAAAQQAAAAAAAAAAGAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJdaemullVJ4b60AAAAAAAAAAAAAhBBACYWEAEJpBZZWaiml5VR6LaWUUlJrDQQAUCsBlFJSC62UEkIohQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABIAAAUEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIVUQgABBRRACCEAAAAAAAAAAAAABBAAAAAAAEAIAIWUAAAhgBBACAEAAFAAAAAAQAgBBBBAAAAAFAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFBw77UAUHDvvQBAAAAAAAAAAAAAAPD/vwAA8L+lAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAQAIAAAABAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADGEFBKIcYYQUghAAAAAAAAAAAAAIQAQAAhgBBACCmGGEAIIQYYUgABAAAAQAEAEAAAAAAAAAAAAAAAAAACAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJwzwymllBTBOacAAAAAAAAAAAAAnFDCCaUcAMgY55x0QinlnHdGKeWEEMA4oQQAwBgjFBDAGacUUsApYQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQAAAABBACAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAIAQQAggAAAAAAAAAAAAAAAAAAAAAAAAAACAEAEAAAAQAQAgABBAAACAEAAAAIQQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJQSUCklFkhQI60AAAAAAAAAAAAAhBBCKKWUAEApBLdQYiml9FZKCaUSGkAJBEIAQCkEgFBACgGAEFIKIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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2gIhIgAhewAheAArDQArywArDAAh6QI1DQAhDQAh3gIrewAhfAAhewArkgAhDAAh0wEhWQEhgAAr1QArWQEh3gIrkQAr6gAhWgEh6gArLgFHDAAh0wEh0wEh3wIrIwAhFwAhZwM1FwAr9QErbwEhDAAhvQI1MwAsDAAhewAhLQE+WQEhIQMrqAIrFwAhFwAhLQErZgArIgAhWQEhewArJAM0GAA1ZgAr9QE0ZwA1FwAhkgA+DAA1hgAhWQEhIQMryQAr1QArfAArewArZgArZgArewAhewArDQAhZAEh6wA1IQM1NwIhZAE19QErbwEsIQMrkQE1VAEs+wI2DAAh/AI2ewArkQErZQEhIQMryQErWQMsyQArZwAhMQE1kQEr9QE01QBI5AI+dwE26gAhDAAhWQEhywAr6QIhTQM+DAArWgEhWgEhewA06gIryQArzwEsWQEh3gIrhgArWQEhyAEhyAEhWgEhDAAhQgMrIQMrzwEs6gIryQArZgA0mgE0kQErnAErpQErQAEr4gErFwAhOAE1FwA+pAE1+AErkQE0LQErwwErHAI1ZgA0swE0yQAr5gIsyQArkQE+yAIrkQFRXAIrDAAhpwEsyQArIQNHpQErkgE0LgE19QErkQErUQArFwAhNwM1KgMrewAheAAsggA1ZgA0twArLQErQAE19QErFwAh/AE1yQArtgA+0AA1SAErmAAsEgErfQE1yQA1IQMryQArFwArewArRAErLQE+GwErLQErEQEsFgI0CQIrzQA1AQI1yQArhwAr9QErFgErDAAhZAEhZAEhIgAhNwIhDAAhNAIs4AIrvwIrewAroQIskQEriAAhkQErZQEsFwAhDAAhRAI1ZgArvQIr3gIshgAhLQErygI1WQIrWQEr6gAhWQEhWQEhTQMrewAhyAEhyAEhWgEhewAhGAAhLQEr0wEsfAAhIgAhewAh3gIhZgAhewAhDAAhyAEhyAEhWgEhDAAhzQEsDAAh6gIrkQE1DAAryQA0yQArDQAhFwAhLQErvQIrFwAh1QArDQAhFwAhLQErDQAhyQArDQAhGAAhhgAhWQEhZgA0LQErewArywA06gArkQEr5wArLQErKgM1kQE1GAAhrwE1LQEr5AIszgEryQArLgErZAI1kQErkQE0/gErvgIrZgAryQA1gAA1IgAhfAArLQE1yAEh0gArMwA1CwIryQA0LQE0OgErFwAhtgArhgArZgArfAErLQErFwAhCwIsyQA09QErfAE1yQArnAErDAAhFwAhNwIhewAhbwEhkQEroAIhZgArDAAhhgAhFwAh6wAhvQIrDQAhDAAhOgErWQEhOgEhWQEhWgEh6gAhLQAh3AIsWQEh6gAhyAEhDQAhWgEh9QEr6gIrDAAhewArDAAhDAAh2QErZAEhkQErKwArkQEr9QErDAArDQAhewAh0AIrewA1WQEhpwE1DAAhfAAhWgIrIQMrnQE0IQMr9QE0kgErDAAhtgArDAAhyQAr5gArAAIr6gAr9QEr9QErtgArhgAhhgArWQEhfAArLgMrIgAhIgArOAErCwIrDAAhkQErkQErDAAhewAhewAhDAAhkQErZgArhwAhDAAhDAAhDAAhewAhQgMrDAAhyAEhDQAhFwAh9QEr0wEhfAAh6gAhyQArhgAhDQAhWgEhDAAhIgAhDAAhDAAh6gAhDAAhIwAhIwAhWQEhDAAhMAIhkQErFwAhoQIhDAAhDAAhewAhyQEhnQErDAAhDAAhDAAhIgAhewAhyAEhewAhWgEhFwAhLQEhFwAhWQEhWQEhDAAhDQAhvQIrDQAhewAhkQErWQEhDQAhewAhZgArDQAh6gAhDAAhDAAhIgAhDAAhDAAhDAAhDQAhyQArDQAhewAhLQErLQAhZAEhewAhrwErDAAhmgErDQAhDQAhDAAhyQAr6gAhFwAhewAhWQIrZgA1FwAhvQIrkQAhZgAr1QArFwAh0wEhWQEhDAAhDAAhZwAhDAAhewAhDAAhDAArZgAh1QA1swE12QErqgArnQE+kQErygI1mgErNwM+ewAhrAEr4AErkwE1ZgArwgErDAArngArmgE14AE1ZQEhLQMhnAErzgE1GAE1vwI1DQAhgQIrygE1ZgA1xQErNAIrfgI18AAr2wEswgE1oAI1yQA+IQMrxgIrxAIrOAErfQErWQErhAArewArFwAhaQAr/gEh2gArlgA1mAAr1QArLwMhfwA10gA13gIrFwAheAArGAEr1QAryAEhLQErfAEruQA19gErWgEhAgE1RQE09QErOAEryQA1ZgE1DQAr6wAh3wIhZAEhWQErNwIsNwIsDQAhbwEsbwEhewAhoAIskQErhQI1ZQEskQErZQEshwArnAErOgI2fQAh7QAhdAE2FwAh4AIskQArZgAh6gI+3wIs6gArWQEhWQEh6gAhewAhyAEhyAEhWgEhWgEh6gIr0wEsDAAh0wEs6gAhWQEhWQEhewAh3gIrhgAhrgAsyAEhyAEhWQEhWgEhhgAhWgEh0wEh0wEs6gIr0wEsFwArpwE0eAArUQA1yQA1IQMrkgEr9QE0eAAr4QEhIQM1KgM2GAE1oAEhggI1OgIs8QArIQMrDAArkQE+DAAr+AAhDAAhDAA0FwAhDQM1FwAhZgArDAArhgAhDAArFwAhFwArkQArZgAr5gA1yQArDQArIQM0DAA1LAMhZgA1DAAr8AArkQE1DAArIQNRyQArpwEsDAAhfQE1ewAhZQEhyQArLQErZgArkQErhgA0kQE10wI12gA1yQArLQErZgA+yQArCQI1vQIrLQE09QErZwArNwMrhgArLQErhgA1ywA1FgIr0gA1LAMrkQErDAAh9wE1kQErFwAhDAAhDAAhDAAh6gAhewAhDAArewAhDQAhewAh9QErDAAhewArFwAhZgArWQEhewAhLQErLQMhDAAhOAAhDAA1XgErnQErWQIrFwAhkQE06gAr9QEhyQArLQErewAr6gAhWQEh9gErDAAhZgArLQErZgAsFwAh/gErWQEhDAAhkQEhewAhZgArLQEr6wAhkQErLQErnAErDAAr1QArLQErywA1FwAh1QArewAh6gA1IgAh9QErnAE0FwAr5wEr6gArZgA1tgE1kQErFwAhDAAh8AAr2QErewArzAArkQE+kgErYgIskQE1LQErkQE1FwAhkQErAAErewBIDAAhrAIrOwIrhgAryQAryQArLQErewAh7gAr5gBI9QFIAgErDAAhyQA0LQE0yQArWQEhDAAr6gA1ewAreAAsLQErFwAhZgArIwMs9QFHLQErEgI11QArDAAhswErewAhZgArOwErLQEr4AIrzgArswE1IQMrWQIrDAAhFwA+ewAhDAAhWQEhDAArDQArWgEhDQAhWQE10wI1yQArhgAhDAAhhgAhyQArLQEr9QErDAAhFwAhLQE1ZgArZgArFwArDQAhZwAr9QErkQErkgE06wArZgA0lQE+tAE1ewAhQwArkQEroAErDAAhkgE0ewAhewAhPwArDAAh8AAsDAAhewAhFQArywArZwA0ZgAr1QArFQAr6gAhJAMrewAhGAErUwArQgIhZgArLQE1hwA1kQErFwAhDAAhiAArZgA1DAA0ewAhDQAhkQErkQErFwAh0gArDAAhDgAhewAhWQEhyQArLQE0DAAhWgEh9QErWQEhWQEhDAAhFwAh9QE1ewAhLQFbZAEhkQFHFwAhDAAhbwEhnQErIgMrQwAhEQErewAhnAAhRQMrhgAhoQErZwArWQEhewAhOgE1IgArJAMr6gAhIgAhLQErZgAr9QErWgEhZgA1DQAhDAAhpQEr8wBR9QErZgArWgI1WQI1WQI+9QE+DAArDQAhhAAr9QErCAIrDAA19QErDAAryQArDQAh0gArDAAhZwArLQE1ewAh9QE1FwA09QErkQE1ewAhLQEr4AE1kQE+LQE0kQErkwEr+wA1yQA0LQE1ZgArywA1UQA2LQEryQA1+gAs9wErJgAr9QE16gAryQAsyQAreAA1DAAh9QEr9QE19gEr9QErNgE1IQMrZAEhFwAhewAhDAA1DAAhFwAhewAhFwAhDAAhLQErkQErWQEhkQE1DQAhIgAhIgMrFwArDAAhWQEhGAAhewArhgAhDQAhkQA1ZgArmgE1yQA1kwErkQE0QAEsLQEr2gArZAE+HQI1kQErtAEhkQE1DAI1pAE1kQE0ggErkQE1pAE+mgErFwArZQEskQErzQE11QArjgAhyQAr0gAsFwAhWQIrWwErvgIrHgI1LQEreAAhLQE1UgAryQA1RwArvQIrGQErLQE0ewAr0QIrLQErgAArywA1AAIrWgEh1QAryQArcgE04gIsyQA1RwErGQEr1QAr0AAhWQEhtgA1LQE1xgIrLQEr5gAr9gE09QEh9gEhhgAhyQArewA1DAArCQIrLQErfwA1ZAEhIwAhNwIhIQMr1QArewAhcAEs6gAhngI/LQE1ZgArZAEsZQEhDQAhWQNRDQAhDQAhegEsMgEhTgAh6gAhWQEh3gIrFwAhyAEhDQAh9QErWgEh9QE19QEr0wEhDAAhFwAh3gIrQgMryAEhDQAh9QErWgEhFgIr0wEhLQEr1QAsyQArZgA1ZgAr9QE1ZgAryQA16wArDAAhZgA1yQArDQAhCAIrvQIrZgA19QEr6gArLQE1IwMsDQAhIgAh9QErFwAhDAArDAAhNwMhZgArOAErDQAh1QAryQArIQMrZAEhmAErpwErnAE19QAhDQAhlAA1OwE19QErogEhZgAruQAr9QErnwIhfQAhrAErewI+DAAhDAAhyAErkQE0SwMrDAAhagI1DAAhnQErewAh9QE0IgArUgAhywA1LQErtgArhgA0yQArDQAhvQIrewArLQErOAErvwIrZgArDQAhLQNIDQAhDAAhQAEsewA+6gAhFwAhngAhyQArtgArDAAhRwArLQErewA0yQA1ZAEhDQArZgArDAAhewAhbwEsIQMr0wEhDAA1IQM0IwArZgAr3wI1DQAhRQEr6gAh9QEheAEsewAhkQErtAA1DAAhyQI1hgAr1QAsZgA1PgEseAAsFwAhQgMrDAAhNAA1LQErTgNHDQAhLQEr6gArywArhgAryQArewA1ZgArewArFwAhewA0yQAhBgIr9QErNwMrZgAr+gA1KgMrFwAh6gAhZAEhZAEhMwI3DAAhewAhIgAhbwEsbwEhLQErFwAhowI//AErZQEs6wArDAAhPgIsFwAhDAAhPQE+AQI09AIrZwArFwAh6gArWQEh3gIrZgA1LQEryAEhOAMrCwI1ZgAr3gIrIgArDAAhzAEsewAryQArWQEhWQEhvQIryAEhWQEhWgEhWgEh6gIrLQErDAA1HAIsswE1kQE+ZgArDAAhIQMsDAAhkQEryQAryQAr9QE0kQEr9QErkQEr0AA1yQA1iQArLQE1vQIrLQM2zQArZgArHAA1MQEr0gArDAArQQEsIQMrFgI+1QArEwI1AgE1DQAhDAAhkQErDAAhewAhDQAhDAAhZwAr6gAh9QErWQEhWQEhFwAhDAAhewAh9gEryQArZgArewAh6gAhWQIrkQErkQErXgErIgAryQA1AAI1LQE1ewAhewArWgEhhgAhDAAhDAAhfAAhDAAhDQAhewAhDAAhDAAhZgAr9QE1ewAhDQAhDAAhkQErDAAhhgAhkQErDAAhewAhDQAhkQErDAAhFwAhZgAryQAr9QErnQEryQArLAMrewAhDQAh6gAhkgErhgAh6gA1ZgAryQAryQAr1QArZgArIgAh1QArCwIrLQEr9QErkQEr6gAh6gA19gErLQEr1QAr6gAhDQAhDQAhWQEhZgAryQArhgAhyQArZAEhnAEhFwA19QE1DAAhhgAhhgAhLQEr6gAhFwAhyQArZgAr6gAhewAhDAAhDAAhFwAhDAAhyQArkQE1DQAhewAhAAIrpwErFwAhyQArewAhZgA1DQAhIgAhZwArDAAhDAArFwArDQAhewAhDQAhDAAhDAArewAh8QAhyQA1DQAhHAArewAhUQA16gAh9QArDAAhyQArmgE1kQE0WQEhrAEryQA05gA1ZwArigI1iwI1kwE1WQI+LQE0hgAh1QA1GAEhyQArKgMrNAErLQE+LQM19QErmAAsCAIsngAraQA0yQArIQMrDAAr2gArDAA1DAAhQAEsLQE19QEr+wArIgAh1QAr1QArEwIsLQErIgArewAhDAAhZAEh3wIrDQAh9QAhFwAhWQEhbwEhFwAh9QEr6wAhZQEhhgAhDQAhkQAhkQErewAhIwAhkQErDQAh9QEr6gAhewAhWQEh9QAhWgEhFwAhLgAhDQAhWQEhewAhyAEhDAAhWgEhDAAh0wEhZwArDAAhewAr6wAhIQMrkQErnAE11QAr1gA1DQAhfQArLQE1yQAr4wE1FwAhwgErZgA1kQE0YgEr+AA1yQAr3AEsqgErDAAhnAE1jAArvwIr9QE1+AErewAhzAE1WQI1pAErkQE06gAh1QA12gArxgIryQArLQE0QAEhZgA+DgE1UgNHywI1EwEr9QE+DQAh/gErtAA+tAAsEQErGAEr2gAsZwA1ewAhZwAsewA19gE0hgAhtgArIQMh0gArIQMrZgArCAIrOAE+ZAEhDwMsDgAhNwIhDgAhDAAhbwEhDAAhDAAh1wA1FwAhZQEsDAAhNwIhDAAhDAAh4gIshgAhqgArewAhWQEhWQEhyAEh9QErWgEhDQAhIgAhDAAhyAIrWQEhFwAhNwMrLQErWgEhhgAhRAErGAAhpQErywArkQE1LQE16gAhJAAh9QEryQArkQE1XQMrZgArkQEhkQEr9QErDAAhLQE1QgMrZgAryQArDQAhFgIrPQIrLQEr9QErLQErGQEsZwArZgA1LQErhgArDgEsewAh9QErkQErZAEhZgA1IwArDwMrZAErDAAh6wAhmgErtAArBAIrFAIrFQAhFwAhWQIriAIrNAMr6gAhDAAhpwErkgErDQAhZQIrWQI1kQEh5wErZQIrDQAhUQArZgArywArIgAhtgArRAIrFwAhZgArggA1ZgAr0AAsIgArDAAhZgArfAErDAAr9QE1LQEr+wArDQAhDAAhhwArFwAhhgArDAAhIwAhkQE1cAEsnQErLAMrZQEhDAAhZQEh1QArDAAhZgArDAAhDAAhewAhDAAhiQArDAAhhwAhWQI1yQArewAh1QA1IQMrLQE01QArZwA+ZgArFwAhDQAhWgEhDAAhyQArLQErZgA1LQErWQEh1QArWQEhZwAhZwArLQE1yQA19QErDAAh3gIrWgEhLQErewArhgAhZwArkQErZAEhswE1IgAhNwIsZgA1IgAhbwEsUwArnAEr+wI2MgErDAAhXgEsnAErFwArkQErDAAhRwEstQErWQIrZAIsWgIr3gIrewAhWQEhQgMryAEhWQEhFwAhDAAhWgEhRAIs0wEhLQErDQAh3gIrSQAryAEhZgArhgAhWgEhEgArDQAh0wEhewArewArkQE+4gErFwAhyQA1yQArzAA+UQAsSQA19QErKgArDAAhDAI1IQM06gA1pwErkQE0fgErewAhpAErnAEryQA0qQI1KQArCwI1OgMrjAAsmgErDAAhygE1yQA11QArIQMh0gAryQA1GAEr1QA0DQAh5gArIQM+zwAsCQI19QErAAIs9QE1DAAr1QArCQI0IQMrIwM0GAErZgAr0AA1LQErigArtAA19QE01wAr9QE1NAA19QE09QEreAAr/AE1FwAhZAEhZAEhNwIhewAhZAEhkQErbwEsJAAhbwErOAErZQEsewAhyQArOwIsewAhDAAh4AI2yAIrwgI0ewAhWQEh3gI1yAEhIgAhWgEhFwAhkQAh0wEhIgAhWQEhWQEhyAEhyAEh3gIrZwA1DAAh6gIrDAAhZwArZwAr9QEr9QErIwAhLQErhgAhLQErFwAhCwIrZgArLQE1DAAhFwAhDAAh9QErFwAhFwAh9QErLQEryQAryQArkQErFwAhkQEr3gIrDAAhyQArDQAhZwA1pwEsyQArDAA1IwAh9gE1FwArkQErkQErywArBwE1pwE1LQE19QE1WQI1yQA1LQErZgArUgA1DAArLQE0ewAhBQI19QE1DAAhGAE1ZgA1FwAh0AAhIQMrZgArDAArFwAhMwAr9QErZgA19QE06wAh6gAhiAArDAAhIgAhDQAhZQEhLQErRgEshgAhyQArDAAhWgEhewAhDQAhDQAhWQEhDQAhyAEhewAhWgEhfAAhDAAhFwAhhgAh9QErDAAhIgA0NAMrkQErewA0kQEr+wArewAhewAhyQArZgArDAAhpwE1ZgA1MgIrnQErkQE1ewAr0gAr6gAhFwAhOgErDAAr0gA19QErLQErGAErggArywArGQEryQArxgIsDgAhyQAr0wIrDQAhtwArDAAhDAAh9QEryQAr6gAhZAEhDQArDAAhewAhFwAhDQAhDAAhWgEh6gAhIwAhDAAhywAr9QErLQErewAhhwArFwAhDQAhDAAhKgMhjAArFwAhDAAhFwAhLQErfAAhDAAhDAAhDAAhkQErDAArewArZgArFwAhyQArDQAhWQEhWQEhDQArDAArewAhpwErDAAhDAAhFwAhDAAhDAAhewAhDQAhkQErDAAhFwA+DQAhOAEr6gArDAAhIgAhFwAryQArpAErDAAhDAAhhgAhWQEhZgA1DQAhOAEr9gErDAAhDAAhewAhZwAhDQAhLAMrWQEhewAhhgArewAhDAAhyQArLAM06gArVAAh4gErDAA+kQE1cwErJAMskQE+9QE0xAErnwEr9QE+FwAhGAErRAErkQE1swEr3wIryQArEgErOAEsigAr5gI1LQErGQE18AA1kQErdAEhkQErCQIr9QE1LgE1jwArkQE1FwA0IQMrGQEryQArLQE1ZgArtAArbAAsCAI1DQA1CQIr+wArGAE1LQEr1wArZwA1GAE1xgIr3gIh0gAryQA1ZgA1FQA1xgIryQArKgM1AgE19QE07wIrCQIrggArIgAh2AIrAAI1eAA1DQAh3wIrDAAhZAEhDQAhNwIsNwIhIgAhDQAhbwEsbwEsDAAhLQE0pgI2owIshwAhZQEshgAhZQEsDAAhIgAhSAI+DAAhcgEs6gAhdwE2DAAhcwEsDAAhWgEhvQJIcgEhWQEhWQEhDAAhyAEhyAEhhgAhWgEhWgEhDAAh0wEs0wEhWQEhNwMrWQEhyQArWQEhFwAhewAhyAEhLQMrWgEhWgEhWgEh0wIr0wEskgAhkwErcgEryQArkQEryQArLQErkQE1WQEhQAAr8QA1DAAhQAEskQEr7gAryQA+DAAhHAIrkQErkQE+EwI11gAsDQAhDwI1DAArFgIrDAArDAAhDAAhewAhZwAr0AIrewAhZgAsDgEsDAArOwMrFQA19QE0ywArSwAsFwA0IQMr9QErfQE1LQE1DAAhDAAhZQEhFwAhyQAhZgAryQAryQA1LQErDAArZgAhDAAhewAhZAIrDQAhFwAhFwAhDAAhyQAr0gAsLQEh1QA0ewAhDAAh8AArZAE1kQErkQFRDwAhyQA0ZgArAAI1LQEhDAA+ewAhAAI0ZgAryQA1IQMhewAhyQAr5wI1ewAhkQEr9gErZwArewAhDQAhDAAhDQAhDQAhkQErFwAhkQErkgErDAArhgArDAAhRgIhZQEhDgArewAhFwAh1QArZgAr9QEhWQEhDAAhfAAhZwArFwAhhgAhZAEhDAAhZwA0ZgA+WQIrDAAhyQA1ZwArFwAhewA09QErIQMr9QErIQM0ZgA+yQArDQAhewAhDQA06gAhLQErDAA1LQE1kgErDAAhFwAhDQArLQErDAAh9QErIQMrewAhDAAhkQEryQArLgM16gAhkQEhDAAhewA+ewAhpAErZwAr9QFHfAAhugA+jAArrAIrOAEraAA1+gA1MgIrZwArhgAhewArWQEhDQAhQAEsyQArFwAh9QErZgA0FwAh6gA1ewArDAAhMAErewA+DAAhyQArDgAhewAhIQMhnAErnAEhWQEhDAArFwAhAAI1CwIr1QArDAAhPgA1ewAh6wAraQE1IQMrDAArDwArkQErLQE1DAArFwAhtAA+ewAhyQArDQAh1QA1DAAh6gArLQErLQErewAhewAhhgArZgArDAAhDAAhGwE1IwBHDAA1DAAhDgAhDAAhSAI1GAAhLQEhIQNIWgIskgErggArDQAhWQIrqAI1IQMrZgA1twAs1QBILQErZwArZgArLQMr9QErEgA+hgArDAAhWQErDAAhyQArDAAryQArkgArjAA1kQErywArDQAhDAAhewI0fAErZwA+LAMrAAIrewArLQErhgAhDgAh1QArDAAhNAMrZgArDQArDAAhewArDQAhFwAhewAhDQAhNwM+IgArOgE+yQArtgAshgAhOAE0FwAhZwArkQErKgM1DAAh7QArzAEr1QArhgAhDAArewArDAAhzAArDAAhewAh9QErDgAhDAArKgMrewArWQErZgArewA+LAMrLQFI6gAhDQArFwArWQEhFwAhDAAhoAAr6gAhyQArDAAhDAAhZgArDAAhDAAhDAArIgAhhgAhDAAhDAAhGAArGAAhFwAhyQArDAAh4QErUQArZgA1LQErDAAhewA+LQNIDAAhewAhDAArDAAhnQErDAArDAAhewAhaQErLAMrpAE19gErLgErWQIrWQEhDAArKgMhZgAryQArDAA0ZgArDAAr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"
  };

  // src/slotLogic.ts
  var ABILITY_DROP_RATE = 1e-4;
  var ABILITIES = {
    doubleJump: { id: "doubleJump", name: "\u4E8C\u6BB5\u30B8\u30E3\u30F3\u30D7", shortDesc: "\u7A7A\u4E2D\u3067\u3055\u3089\u306B\u3082\u30461\u56DE\u30B8\u30E3\u30F3\u30D7\u3067\u304D\u308B", icon: "\u4E8C\u6BB5", color: "#38bdf8" },
    piercingWave: { id: "piercingWave", name: "\u8CAB\u901A\u30BD\u30FC\u30C9\u6CE2", shortDesc: "\u653B\u6483\u3067\u6575\u3092\u8CAB\u304F\u5149\u306E\u65AC\u6483\u3092\u653E\u3064", icon: "\u8CAB\u901A", color: "#facc15" },
    invincibleDash: { id: "invincibleDash", name: "\u7121\u6575\u30C0\u30C3\u30B7\u30E5", shortDesc: "\u30C0\u30C3\u30B7\u30E5\u4E2D\u306F\u7121\u6575\u3002\u6575\u3082\u5439\u304D\u98DB\u3070\u3059", icon: "\u75BE\u8D70", color: "#fb7185" },
    magnet: { id: "magnet", name: "\u30B3\u30A4\u30F3\u78C1\u77F3", shortDesc: "\u5468\u56F2\u306E\u30B3\u30A4\u30F3\u3084\u9EC4\u91D1\u30EA\u30F3\u30B4\u3092\u81EA\u52D5\u5438\u5F15", icon: "\u5438\u5F15", color: "#a78bfa" },
    critical: { id: "critical", name: "\u4F1A\u5FC3\u306E\u4E00\u6483", shortDesc: "\u4F1A\u5FC3\u7387\u304C\u5927\u304D\u304F\u4E0A\u304C\u308B", icon: "\u4F1A\u5FC3", color: "#f97316" },
    glide: { id: "glide", name: "\u305D\u3088\u98A8\u6ED1\u7A7A", shortDesc: "\u7A7A\u4E2D\u3067\u3086\u3063\u304F\u308A\u843D\u4E0B\u3057\u3001\u88AB\u5F3E\u3057\u306B\u304F\u3044", icon: "\u6ED1\u7A7A", color: "#34d399" },
    ironWall: { id: "ironWall", name: "\u9244\u58C1", shortDesc: "\u53D7\u3051\u308B\u30C0\u30E1\u30FC\u30B8\u304C\u6E1B\u308B", icon: "\u9244\u58C1", color: "#94a3b8" },
    stoneSkin: { id: "stoneSkin", name: "\u77F3\u306E\u808C", shortDesc: "\u9632\u5FA1\u304C\u56FA\u304F\u306A\u308A\u3001\u30C0\u30E1\u30FC\u30B8\u3092\u8EFD\u6E1B\u3059\u308B", icon: "\u77F3\u808C", color: "#a8a29e" },
    regenBody: { id: "regenBody", name: "\u518D\u751F\u306E\u4F53", shortDesc: "\u6226\u95D8\u4E2D\u306B\u5C11\u3057\u305A\u3064\u56DE\u5FA9\u3057\u3001\u30D6\u30FC\u30B9\u30BF\u30FC\u52B9\u679C\u3082\u5897\u3059", icon: "\u518D\u751F", color: "#4ade80" },
    vampireBlade: { id: "vampireBlade", name: "\u5438\u8840\u306E\u5263", shortDesc: "\u4E0E\u3048\u305F\u30C0\u30E1\u30FC\u30B8\u306E\u4E00\u90E8\u3092\u56DE\u5FA9\u306B\u5909\u3048\u308B", icon: "\u5438\u8840", color: "#e879f9" },
    berserkHeart: { id: "berserkHeart", name: "\u6368\u3066\u8EAB\u306E\u5FC3", shortDesc: "\u4E0E\u30C0\u30E1\u30FC\u30B8\u5927\u5E45\u5897\u3002\u53D7\u3051\u308B\u30C0\u30E1\u30FC\u30B8\u3082\u5C11\u3057\u5897\u3048\u308B", icon: "\u6368\u8EAB", color: "#ef4444" },
    flameBlade: { id: "flameBlade", name: "\u696D\u706B\u306E\u5263", shortDesc: "\u653B\u6483\u306B\u708E\u304C\u5BBF\u308A\u3001\u4E0E\u30C0\u30E1\u30FC\u30B8\u304C\u5897\u3048\u308B", icon: "\u696D\u706B", color: "#fb923c" },
    thunderBlade: { id: "thunderBlade", name: "\u96F7\u9CF4\u306E\u5263", shortDesc: "\u96F7\u6483\u3067\u8FFD\u52A0\u30C0\u30E1\u30FC\u30B8\u3068\u4F1A\u5FC3\u304C\u51FA\u3084\u3059\u3044", icon: "\u96F7\u9CF4", color: "#fde047" },
    frostBrand: { id: "frostBrand", name: "\u6C37\u7D50\u306E\u523B\u5370", shortDesc: "\u6575\u306E\u52D5\u304D\u304C\u920D\u308A\u3001\u63A5\u89E6\u3057\u306B\u304F\u304F\u306A\u308B", icon: "\u6C37\u7D50", color: "#7dd3fc" },
    poisonEdge: { id: "poisonEdge", name: "\u6BD2\u5203", shortDesc: "\u653B\u6483\u306B\u6BD2\u304C\u56DE\u308A\u3001\u4E0E\u30C0\u30E1\u30FC\u30B8\u304C\u5897\u3048\u308B", icon: "\u6BD2\u5203", color: "#a3e635" },
    swiftWind: { id: "swiftWind", name: "\u75BE\u98A8\u306E\u5FC3", shortDesc: "\u8EAB\u306E\u3053\u306A\u3057\u3067\u6575\u306E\u653B\u6483\u3092\u304B\u308F\u3057\u3084\u3059\u3044", icon: "\u75BE\u98A8", color: "#2dd4bf" },
    shadowStep: { id: "shadowStep", name: "\u5F71\u6B69", shortDesc: "\u5F71\u306B\u7D1B\u308C\u3066\u63A5\u89E6\u3092\u907F\u3051\u3084\u3059\u3044", icon: "\u5F71\u6B69", color: "#818cf8" },
    giantBody: { id: "giantBody", name: "\u5927\u5668\u306E\u4F53", shortDesc: "\u6700\u5927HP\u304C\u5927\u304D\u304F\u5897\u3048\u308B", icon: "\u5927\u5668", color: "#fbbf24" },
    guardianLight: { id: "guardianLight", name: "\u52A0\u8B77\u306E\u5149", shortDesc: "\u6226\u95D8\u958B\u59CB\u6642\u306B\u52A0\u8B77\u306E\u819C\u304C\u8EAB\u3092\u5B88\u308B", icon: "\u52A0\u8B77", color: "#fef08a" },
    phoenixHeart: { id: "phoenixHeart", name: "\u4E0D\u6B7B\u9CE5\u306E\u5FC3", shortDesc: "\u4E00\u5EA6\u3060\u3051\u5012\u308C\u305A\u306B\u5FA9\u6D3B\u3059\u308B", icon: "\u4E0D\u6B7B", color: "#f87171" },
    luckyStar: { id: "luckyStar", name: "\u5E78\u904B\u306E\u661F", shortDesc: "\u4F1A\u5FC3\u7387\u304C\u4E0A\u304C\u308B", icon: "\u5E78\u661F", color: "#facc15" },
    eagleEye: { id: "eagleEye", name: "\u9DF9\u306E\u76EE", shortDesc: "\u98DB\u3073\u9053\u5177\u306E\u5A01\u529B\u304C\u5927\u304D\u304F\u4E0A\u304C\u308B", icon: "\u9DF9\u76EE", color: "#38bdf8" },
    comboMaster: { id: "comboMaster", name: "\u9023\u6483\u306E\u9054\u4EBA", shortDesc: "\u8FD1\u63A5\u30B3\u30F3\u30DC\u306E\u5A01\u529B\u304C\u4E0A\u304C\u308B", icon: "\u9023\u6483", color: "#f472b6" },
    chargeMaster: { id: "chargeMaster", name: "\u6E9C\u3081\u306E\u9054\u4EBA", shortDesc: "\u6E9C\u3081\u65AC\u308A\u306E\u5A01\u529B\u304C\u5927\u304D\u304F\u4E0A\u304C\u308B", icon: "\u6E9C\u9054", color: "#f59e0b" },
    sprinterSoul: { id: "sprinterSoul", name: "\u97CB\u99C4\u5929\u306E\u9B42", shortDesc: "\u624B\u6570\u304C\u5897\u3048\u3001\u653B\u6483\u983B\u5EA6\u304C\u4E0A\u304C\u308B", icon: "\u97CB\u99C4", color: "#34d399" },
    goldHand: { id: "goldHand", name: "\u9EC4\u91D1\u306E\u624B", shortDesc: "\u30B3\u30A4\u30F3\u3068\u30B9\u30B3\u30A2\u306E\u7A3C\u304E\u304C\u5897\u3048\u308B", icon: "\u9EC4\u91D1", color: "#fde047" },
    wiseMind: { id: "wiseMind", name: "\u8CE2\u8005\u306E\u77E5\u6075", shortDesc: "\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u3067\u5931\u3046\u80FD\u529B\u304C\u6E1B\u308B", icon: "\u8CE2\u8005", color: "#93c5fd" },
    youthSpring: { id: "youthSpring", name: "\u82E5\u3055\u306E\u6CC9", shortDesc: "\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u3067\u5931\u3046\u80FD\u529B\u304C\u5927\u304D\u304F\u6E1B\u308B", icon: "\u82E5\u6CC9", color: "#6ee7b7" },
    ironWill: { id: "ironWill", name: "\u4E0D\u5C48\u306E\u610F\u5FD7", shortDesc: "\u8FFD\u3044\u8FBC\u307E\u308C\u308B\u307B\u3069\u706B\u529B\u304C\u4E0A\u304C\u308B", icon: "\u4E0D\u5C48", color: "#fca5a5" },
    dragonHeart: { id: "dragonHeart", name: "\u7ADC\u306E\u5FC3\u81D3", shortDesc: "\u4E0E\u30C0\u30E1\u30FC\u30B8\u3068\u6700\u5927HP\u304C\u5897\u3048\u308B", icon: "\u7ADC\u5FC3", color: "#c084fc" }
  };
  var ABILITY_IDS = Object.keys(ABILITIES);
  function abilityModifiers(abilities) {
    const has = (id) => abilities.includes(id);
    let declineMul = 1;
    if (has("wiseMind")) declineMul *= 0.75;
    if (has("youthSpring")) declineMul *= 0.7;
    declineMul = Math.max(0.45, declineMul);
    return {
      dmgMul: (has("flameBlade") ? 1.14 : 1) * (has("poisonEdge") ? 1.09 : 1) * (has("berserkHeart") ? 1.22 : 1) * (has("dragonHeart") ? 1.1 : 1) * (has("ironWill") ? 1.08 : 1),
      meleeMul: has("comboMaster") ? 1.16 : 1,
      projectileMul: has("eagleEye") ? 1.45 : 1,
      chargedMul: has("chargeMaster") ? 1.6 : 1,
      takenMul: (has("ironWall") ? 0.78 : 1) * (has("berserkHeart") ? 1.1 : 1),
      contactMul: (has("frostBrand") ? 0.86 : 1) * (has("swiftWind") ? 0.82 : 1) * (has("shadowStep") ? 0.88 : 1) * (has("glide") ? 0.95 : 1) * (has("doubleJump") ? 0.96 : 1) * (has("invincibleDash") ? 0.9 : 1),
      mitigationAdd: has("stoneSkin") ? 0.08 : 0,
      recoveryAdd: (has("regenBody") ? 45 : 0) + (has("vampireBlade") ? 35 : 0),
      regenPerSec: has("regenBody") ? 1.2 : 0,
      poolMul: (has("giantBody") ? 1.22 : 1) * (has("dragonHeart") ? 1.1 : 1) * (has("guardianLight") ? 1.12 : 1),
      critAdd: (has("critical") ? 0.28 : 0) + (has("luckyStar") ? 0.14 : 0) + (has("thunderBlade") ? 0.1 : 0),
      hitsPerSecMul: has("sprinterSoul") ? 1.12 : 1,
      reviveFrac: has("phoenixHeart") ? 0.35 : 0,
      declineMul,
      coinMul: has("goldHand") ? 2 : 1
    };
  }
  function rollAbilityLottery(hero, rng = Math.random) {
    for (const id of ABILITY_IDS) {
      if (hero.abilities.includes(id)) continue;
      if (rng() < ABILITY_DROP_RATE) return id;
    }
    return null;
  }
  var STAT_KEYS = ["hp", "atk", "def", "spd", "jmp", "luck"];
  var HERO_PREFIXES = [
    "\u84BC\u7A7A\u306E",
    "\u75BE\u98A8\u306E",
    "\u8C6A\u904B\u306E",
    "\u8679\u8272\u306E",
    "\u661F\u5C51\u306E",
    "\u9EC4\u91D1\u306E",
    "\u5947\u8DE1\u306E",
    "\u592A\u967D\u306E",
    "\u98A8\u96F2\u306E",
    "\u7206\u7B11\u306E"
  ];
  var HERO_TITLES = [
    "\u5263\u58EB",
    "\u5192\u967A\u8005",
    "\u52C7\u8005",
    "\u30E9\u30F3\u30CA\u30FC",
    "\u30B9\u30ED\u30C3\u30BF\u30FC",
    "\u30D2\u30FC\u30ED\u30FC",
    "\u661F\u306E\u5B50",
    "\u8987\u8005"
  ];
  var AGE_LADDER = [20, 30, 40, 50, 60, 70, 80, 90, 100];
  var MAX_STAGE = 9;
  var PEAK_AGE = 20;
  var START_AGE = 12;
  function ageLadderIndex(age) {
    let idx = -1;
    for (let i = 0; i < AGE_LADDER.length; i++) {
      if (AGE_LADDER[i] <= age) idx = i;
    }
    return idx;
  }
  function nextAgeAfter(age) {
    const idx = ageLadderIndex(age);
    return AGE_LADDER[Math.min(idx + 1, AGE_LADDER.length - 1)];
  }
  function stageMonsterScale(stageIndex) {
    const s = Math.max(1, stageIndex) - 1;
    return { hp: 1 + 0.18 * s, speed: 1 + 0.02 * s };
  }
  var DIFFICULTY_SETTINGS = {
    1: { level: 1, jackpotP: 0.03, luckyP: 0.13, deltaMul: 0.85, monsterHpMul: 0.56, monsterDmgMul: 0.8 },
    2: { level: 2, jackpotP: 0.045, luckyP: 0.18, deltaMul: 0.91, monsterHpMul: 0.65, monsterDmgMul: 0.86 },
    3: { level: 3, jackpotP: 0.065, luckyP: 0.24, deltaMul: 0.98, monsterHpMul: 0.78, monsterDmgMul: 0.95 },
    4: { level: 4, jackpotP: 0.09, luckyP: 0.3, deltaMul: 1.05, monsterHpMul: 0.91, monsterDmgMul: 1.02 },
    5: { level: 5, jackpotP: 0.12, luckyP: 0.36, deltaMul: 1.13, monsterHpMul: 1.11, monsterDmgMul: 1.15 },
    6: { level: 6, jackpotP: 0.16, luckyP: 0.42, deltaMul: 1.22, monsterHpMul: 1.41, monsterDmgMul: 1.35 }
  };
  var DEFAULT_DIFFICULTY = 3;
  function rollRandomDifficulty(rng = Math.random) {
    const r = Math.min(0.999999, Math.max(0, rng()));
    return 1 + Math.floor(r * 6);
  }
  function difficultyDef(level) {
    return DIFFICULTY_SETTINGS[Math.min(6, Math.max(1, Math.floor(level) || DEFAULT_DIFFICULTY))];
  }
  var MONSTER_BASE = {
    slime: { hp: 24, contactDamage: 18, speed: 85, flying: false, score: 100, coins: 1 },
    bat: { hp: 28, contactDamage: 18, speed: 95, flying: true, score: 140, coins: 2 },
    knight: { hp: 56, contactDamage: 18, speed: 75, flying: false, score: 250, coins: 4 }
  };
  function heroHitDamage(atk) {
    return 14 + atk * 1.2;
  }
  var BOSS_BASE_HP = 2900;
  var LINE_DAMAGE_FACTOR = 1.25;
  var BOSS_TAKEN_DAMAGE = 34;
  var BOSS_CONTACT_DAMAGE = 32;
  var BOSS_BOLT_DAMAGE = 26;
  var BOSS_SLAM_DAMAGE = 40;
  var BOSS_COUNTER_DAMAGE = 46;
  var BOSS_TOTEM_BOLT_DAMAGE = 20;
  var BOSS_ROSTER = [
    { stage: 1, name: "\u30B9\u30E9\u30A4\u30E0\u30AD\u30F3\u30B0", kind: "slime", tint: 16638023, hpMul: 0.92, speedMul: 1, score: 1200, coins: 14, archetype: "power" },
    { stage: 2, name: "\u30B3\u30A6\u30E2\u30EA\u30AF\u30A4\u30FC\u30F3", kind: "bat", tint: 15772668, hpMul: 0.95, speedMul: 1.05, score: 1500, coins: 16, archetype: "aerial" },
    { stage: 3, name: "\u9ED2\u9244\u9A0E\u58EB\u30AC\u30EB\u30C9", kind: "knight", tint: 10466504, hpMul: 1.05, speedMul: 0.95, score: 1800, coins: 18, archetype: "counter" },
    { stage: 4, name: "\u75BE\u98A8\u30B9\u30E9\u30A4\u30E0", kind: "slime", tint: 8246268, hpMul: 0.95, speedMul: 1.3, score: 2100, coins: 20, archetype: "rush" },
    { stage: 5, name: "\u6BD2\u9727\u30D0\u30C3\u30C8", kind: "bat", tint: 8843180, hpMul: 1, speedMul: 1.1, score: 2400, coins: 22, archetype: "zoning" },
    { stage: 6, name: "\u91CD\u88C5\u56E3\u9577\u30D6\u30E9\u30E0", kind: "knight", tint: 16557477, hpMul: 1.1, speedMul: 0.9, score: 2700, coins: 24, archetype: "summoner" },
    { stage: 7, name: "\u708E\u5E1D\u30B9\u30E9\u30A4\u30E0", kind: "slime", tint: 16486972, hpMul: 1.05, speedMul: 1.15, score: 3e3, coins: 26, archetype: "berserker" },
    { stage: 8, name: "\u5D50\u5E1D\u30D0\u30C3\u30C8", kind: "bat", tint: 10859772, hpMul: 1.08, speedMul: 1.25, score: 3400, coins: 28, archetype: "trickster" },
    { stage: 9, name: "\u9B54\u9A0E\u58EB\u30A2\u30FC\u30AC\u30B9", kind: "knight", tint: 12891645, hpMul: 1.15, speedMul: 1.05, score: 4e3, coins: 34, archetype: "final" }
  ];
  function bossForStage(stageIndex) {
    const s = Math.min(MAX_STAGE, Math.max(1, Math.floor(stageIndex) || 1));
    return BOSS_ROSTER[s - 1];
  }
  function bossStageFactors(stageIndex) {
    const s = Math.max(1, stageIndex) - 1;
    const tune = BOSS_AGE_TUNING[Math.min(MAX_STAGE, Math.max(1, stageIndex)) - 1];
    return { hp: (1 + 0.05 * s) * tune.hp, dmg: tune.dmg };
  }
  var BOSS_AGE_TUNING = [
    { hp: 1 / 6, dmg: 1 / 6 },
    // stage 1 @ 20 — prescribed walkover (peak hero)
    { hp: 1.2, dmg: 1.05 },
    // stage 2 @ 30 — median R 0.61 (barely declined yet)
    { hp: 1.31, dmg: 1.04 },
    // stage 3 @ 40 — median R 0.91
    { hp: 1.39, dmg: 0.86 },
    // stage 4 @ 50 — median R 0.94
    { hp: 1.27, dmg: 0.7 },
    // stage 5 @ 60 — median R 0.95
    { hp: 1.11, dmg: 0.46 },
    // stage 6 @ 70 — median R 0.97
    { hp: 0.95, dmg: 0.44 },
    // stage 7 @ 80 — median R 1.04
    { hp: 0.75, dmg: 0.39 },
    // stage 8 @ 90 — median R 1.06
    { hp: 0.6, dmg: 0.34 }
    // stage 9 @ 100 — median R 1.11
  ];
  function bossStageScale(stageIndex) {
    return bossStageFactors(stageIndex).hp;
  }
  function bossStageDmgScale(stageIndex) {
    return bossStageFactors(stageIndex).dmg;
  }
  function bossMaxHp(stageIndex, difficulty) {
    const boss = bossForStage(stageIndex);
    return Math.round(
      BOSS_BASE_HP * boss.hpMul * bossStageScale(stageIndex) * difficultyDef(difficulty).monsterHpMul
    );
  }
  function hitsAllowedForStage(stageIndex) {
    const s = Math.max(1, stageIndex) - 1;
    return 24 + Math.round(0.62 * s * s);
  }
  function expectedBossHits(stageIndex) {
    return 8 + Math.round((Math.max(1, stageIndex) - 1) * 0.55);
  }
  function bossPhaseFor(hpFrac) {
    if (hpFrac <= 0.33) return 3;
    if (hpFrac <= 0.66) return 2;
    return 1;
  }
  var W = (chase, swipe, charge, jumpSlam, barrage, counter, warp, summon) => ({ chase, swipe, charge, jumpSlam, barrage, counter, warp, summon });
  var BOSS_ARCHETYPES = {
    // Stage 1 — the heavy: slow, honest, enormous single hits.
    power: {
      id: "power",
      label: "\u30D1\u30EF\u30FC\u578B",
      reference: "\u91CD\u91CF\u7D1A\u30D6\u30ED\u30A6\u30E9\u30FC\uFF08\u30BD\u30A6\u30EB\u7CFB\u306E\u5927\u578B\u30C7\u30FC\u30E2\u30F3\u7B49\u306B\u898B\u3089\u308C\u308B\u300C\u9045\u3044\u304C\u4E00\u767A\u304C\u91CD\u3044\u300D\u30DC\u30B9\u50CF\uFF09",
      weights: W(20, 34, 16, 34, 4, 0, 0, 0),
      cooldownMul: 0.75,
      teleMul: 0.8,
      dmgMul: 1.6,
      antiKite: 0.7,
      antiAir: 0.8,
      interrupt: 0.7,
      counterMind: 0.2,
      finisher: 0.8,
      unlocks: { slamFrom: 1, barrageFrom: 3 },
      totemMax: 0,
      warpCooldownSec: 999
    },
    // Stage 2 — lives in the air, dives again and again.
    aerial: {
      id: "aerial",
      label: "\u30A8\u30A2\u30EA\u30A2\u30EB\u578B",
      reference: "\u6025\u964D\u4E0B\u3092\u7E70\u308A\u8FD4\u3059\u7A7A\u4E2D\u30DC\u30B9\uFF08\u5F80\u5E74\u306E\u30A2\u30AF\u30B7\u30E7\u30F3\u30B2\u30FC\u30E0\u306E\u8759\u8760\u30FB\u30AC\u30FC\u30B4\u30A4\u30EB\u7CFB\u30DC\u30B9\u50CF\uFF09",
      weights: W(16, 14, 18, 40, 14, 0, 0, 0),
      cooldownMul: 0.68,
      teleMul: 0.75,
      dmgMul: 1.36,
      antiKite: 0.9,
      antiAir: 0.4,
      // she IS the air; grounded heroes get dived on instead
      interrupt: 0.9,
      counterMind: 0.2,
      finisher: 0.9,
      unlocks: { slamFrom: 1, barrageFrom: 2 },
      totemMax: 0,
      warpCooldownSec: 999
    },
    // Stage 3 — the duelist: waits in stance, punishes reckless attacks.
    counter: {
      id: "counter",
      label: "\u5C45\u5408\u30FB\u30AB\u30A6\u30F3\u30BF\u30FC\u578B",
      reference: "\u8AAD\u307F\u5408\u3044\u3068\u30AB\u30A6\u30F3\u30BF\u30FC\u3067\u653B\u3081\u624B\u3092\u548E\u3081\u308B\u6C7A\u95D8\u30DC\u30B9\uFF08\u96BB\u72FC\u7CFB\u306E\u300C\u653B\u3081\u3059\u304E\u308B\u3068\u6B7B\u306C\u300D\u5263\u621F\u30DC\u30B9\u50CF\uFF09",
      weights: W(18, 20, 14, 10, 6, 38, 0, 0),
      cooldownMul: 0.95,
      teleMul: 1,
      dmgMul: 1.22,
      antiKite: 0.6,
      antiAir: 0.7,
      interrupt: 0.3,
      // a charging hero is FREE: he holds the stance instead
      counterMind: 2,
      finisher: 0.7,
      unlocks: { slamFrom: 2, barrageFrom: 3, counterFrom: 1 },
      totemMax: 0,
      warpCooldownSec: 999
    },
    // Stage 4 — never stops coming.
    rush: {
      id: "rush",
      label: "\u30E9\u30C3\u30B7\u30E5\u578B",
      reference: "\u4F11\u307F\u306A\u304F\u7A81\u3063\u8FBC\u3093\u3067\u304F\u308B\u7A81\u9032\u578B\u30DC\u30B9\uFF08\u9AD8\u901F\u30A2\u30AF\u30B7\u30E7\u30F3\u306E\u30B9\u30D4\u30FC\u30C9\u30B9\u30BF\u30FC\u7CFB\u30DC\u30B9\u50CF\uFF09",
      weights: W(20, 24, 40, 12, 5, 0, 0, 0),
      cooldownMul: 0.5,
      teleMul: 0.6,
      dmgMul: 1.26,
      antiKite: 1.8,
      antiAir: 0.9,
      interrupt: 1.7,
      counterMind: 0.3,
      finisher: 1.2,
      unlocks: { slamFrom: 2, barrageFrom: 3 },
      totemMax: 0,
      warpCooldownSec: 999
    },
    // Stage 5 — refuses to be approached; the arena itself is her weapon.
    zoning: {
      id: "zoning",
      label: "\u30BE\u30FC\u30CB\u30F3\u30B0\u578B",
      reference: "\u5F3E\u5E55\u3068\u9593\u5408\u3044\u3067\u8FD1\u3065\u304B\u305B\u306A\u3044\u30AD\u30FC\u30D7\u30A2\u30A6\u30C8\u578B\u30DC\u30B9\uFF08\u5F3E\u5E55\u7CFB\u30FB\u9060\u8DDD\u96E2\u652F\u914D\u306E\u30DC\u30B9\u50CF\uFF09",
      weights: W(12, 8, 8, 12, 42, 0, 0, 0),
      cooldownMul: 0.9,
      teleMul: 1.05,
      dmgMul: 1.06,
      antiKite: 0.4,
      // a kiting hero plays into her hands: more barrage
      antiAir: 1.3,
      // jumping in is the approach she watches for
      interrupt: 0.8,
      counterMind: 0.2,
      finisher: 0.8,
      unlocks: { slamFrom: 2, barrageFrom: 1 },
      totemMax: 0,
      warpCooldownSec: 999
    },
    // Stage 6 — plants flame pillars and rules the floor.
    summoner: {
      id: "summoner",
      label: "\u5834\u5236\u5727\u30FB\u53EC\u559A\u578B",
      reference: "\u8A2D\u7F6E\u7269\u3068\u53EC\u559A\u3067\u5834\u3092\u5236\u5727\u3059\u308B\u30DC\u30B9\uFF08\u30A2\u30AF\u30B7\u30E7\u30F3RPG\u306E\u30B5\u30E2\u30CA\u30FC\u7CFB\u30DC\u30B9\u50CF\uFF09",
      weights: W(16, 18, 14, 10, 16, 0, 0, 30),
      cooldownMul: 0.78,
      teleMul: 0.9,
      dmgMul: 1.32,
      antiKite: 0.8,
      antiAir: 0.7,
      interrupt: 0.9,
      counterMind: 0.3,
      finisher: 0.7,
      unlocks: { slamFrom: 2, barrageFrom: 2, summonFrom: 1 },
      totemMax: 3,
      warpCooldownSec: 999
    },
    // Stage 7 — the less health it has, the faster it comes.
    berserker: {
      id: "berserker",
      label: "\u30D0\u30FC\u30B5\u30FC\u30AB\u30FC\u578B",
      reference: "HP\u304C\u6E1B\u308B\u307B\u3069\u624B\u6570\u3068\u901F\u5EA6\u304C\u5897\u3059\u6FC0\u6602\u30DC\u30B9\uFF08\u591A\u304F\u306E\u30A2\u30AF\u30B7\u30E7\u30F3\u30B2\u30FC\u30E0\u306E\u300C\u6012\u308A\u30E2\u30FC\u30C9\u300D\u30DC\u30B9\u50CF\uFF09",
      weights: W(20, 26, 26, 14, 10, 0, 0, 0),
      cooldownMul: 1,
      // phase-scaled in bossCooldownMul: 1.0 / 0.72 / 0.50
      teleMul: 0.85,
      dmgMul: 1.12,
      antiKite: 1.2,
      antiAir: 0.9,
      interrupt: 1.2,
      counterMind: 0.4,
      finisher: 1.6,
      unlocks: { slamFrom: 2, barrageFrom: 2 },
      totemMax: 0,
      warpCooldownSec: 999
    },
    // Stage 8 — never where you left her.
    trickster: {
      id: "trickster",
      label: "\u30C8\u30EA\u30C3\u30AF\u30B9\u30BF\u30FC\u578B",
      reference: "\u30EF\u30FC\u30D7\u3068\u30D5\u30A7\u30A4\u30F3\u30C8\u3067\u64B9\u4E71\u3059\u308B\u30DC\u30B9\uFF08\u77AC\u9593\u79FB\u52D5\u3092\u591A\u7528\u3059\u308B\u9B54\u8853\u5E2B\u7CFB\u30DC\u30B9\u50CF\uFF09",
      weights: W(14, 16, 18, 18, 16, 0, 30, 0),
      cooldownMul: 0.84,
      teleMul: 0.95,
      dmgMul: 1.06,
      antiKite: 1.5,
      // warps onto kiting heroes
      antiAir: 1,
      interrupt: 1.4,
      // warps onto charging heroes
      counterMind: 0.5,
      finisher: 1,
      unlocks: { slamFrom: 2, barrageFrom: 2, warpFrom: 1 },
      totemMax: 0,
      warpCooldownSec: 4
    },
    // Stage 9 — the final exam: everybody's techniques, combined.
    final: {
      id: "final",
      label: "\u8907\u5408\u578B\uFF08\u6700\u7D42\u30DC\u30B9\uFF09",
      reference: "\u6B74\u4EE3\u30DC\u30B9\u306E\u6280\u3092\u8907\u5408\u3059\u308B\u6700\u7D42\u30DC\u30B9\uFF08\u30B7\u30EA\u30FC\u30BA\u6700\u7D42\u76E4\u306E\u300C\u7DCF\u5408\u8A66\u9A13\u300D\u578B\u30DC\u30B9\u50CF\uFF09",
      weights: W(16, 20, 20, 16, 16, 16, 14, 0),
      cooldownMul: 0.88,
      teleMul: 0.95,
      dmgMul: 1.12,
      antiKite: 1.2,
      antiAir: 1.1,
      interrupt: 1.2,
      counterMind: 1.4,
      finisher: 1.2,
      unlocks: { slamFrom: 2, barrageFrom: 2, counterFrom: 2, warpFrom: 3 },
      totemMax: 0,
      warpCooldownSec: 6
    }
  };
  function bossArchetype(stageIndex) {
    return BOSS_ARCHETYPES[bossForStage(stageIndex).archetype];
  }
  var BOSS_DAMAGE_PROFILES = {
    // Thick hide: bolts and waves glance off; you must commit to melee
    // against the heaviest single hits in the game.
    power: { melee: 1.05, projectile: 0.7, jump: 1, dash: 0.9, charged: 1.15, wave: 0.8 },
    // Shoot her down: projectiles and jump attacks bite; grounded
    // melee mostly swings at air she has already left.
    aerial: { melee: 0.85, projectile: 1.3, jump: 1.3, dash: 1, charged: 1, wave: 1.1 },
    // The stance eats committed physical moves; the answer is to shoot
    // it or bait it — charging straight in is the worst option.
    counter: { melee: 1, projectile: 1.3, jump: 0.9, dash: 0.9, charged: 0.8, wave: 1.2 },
    // Even profile: this boss's identity is its tempo and the
    // charge/recovery armour cycle the scene applies.
    rush: { melee: 1, projectile: 1, jump: 1, dash: 1, charged: 1.1, wave: 1 },
    // The barrier stops bolts and waves; if you fight through the
    // barrage and get in, melee tears her up.
    zoning: { melee: 1.25, projectile: 0.6, jump: 1.1, dash: 1.15, charged: 1.1, wave: 0.7 },
    // Even profile: its identity is the field — and the exposed cast.
    summoner: { melee: 1, projectile: 1, jump: 1, dash: 1, charged: 1.05, wave: 1 },
    // Built for the execute: as it rages (scene: phase 3 hardens it),
    // the charged blow is the way to finish it.
    berserker: { melee: 1, projectile: 1, jump: 1, dash: 1, charged: 1.2, wave: 1 },
    // Even profile: its identity is the warp — exposed as it appears.
    trickster: { melee: 1, projectile: 1.05, jump: 1, dash: 1, charged: 1.05, wave: 1.05 },
    // The final exam mixes the counter and trickster lessons: physical
    // commitment is answered, range and waves are the safer pressure.
    final: { melee: 1, projectile: 1.15, jump: 1, dash: 1, charged: 0.9, wave: 1.1 }
  };
  function bossDamageProfile(stageIndex) {
    return BOSS_DAMAGE_PROFILES[bossArchetype(stageIndex).id];
  }
  function bossCooldownMul(stageIndex, phase) {
    const arch = bossArchetype(stageIndex);
    let mul = arch.cooldownMul;
    if (arch.id === "berserker") mul *= phase === 3 ? 0.5 : phase === 2 ? 0.72 : 1;
    else if (phase === 3) mul *= 0.85;
    return mul;
  }
  function bossPatternsFor(stageIndex, phase) {
    const arch = bossArchetype(stageIndex);
    const out = ["chase", "swipe", "charge"];
    const from = (v, dflt) => v ?? dflt;
    if (phase >= from(arch.unlocks.slamFrom, 2)) out.push("jumpSlam");
    if (phase >= from(arch.unlocks.barrageFrom, 3)) out.push("barrage");
    if (arch.unlocks.counterFrom !== void 0 && phase >= arch.unlocks.counterFrom) out.push("counter");
    if (arch.unlocks.warpFrom !== void 0 && phase >= arch.unlocks.warpFrom) out.push("warp");
    if (arch.unlocks.summonFrom !== void 0 && phase >= arch.unlocks.summonFrom) out.push("summon");
    return out;
  }
  function chooseBossAction(stageIndex, sit, rng = Math.random) {
    const arch = bossArchetype(stageIndex);
    const avail = bossPatternsFor(stageIndex, sit.phase);
    const w = {
      chase: 0,
      swipe: 0,
      charge: 0,
      jumpSlam: 0,
      barrage: 0,
      counter: 0,
      warp: 0,
      summon: 0
    };
    for (const p of avail) w[p] = arch.weights[p];
    const far = sit.distX > 560;
    const near = sit.distX < 170;
    const mid = !far && !near;
    if (far) {
      w.charge *= 1.7;
      w.chase *= 1.5;
      w.swipe *= 0.15;
      w.jumpSlam *= 0.5;
    } else if (near) {
      w.swipe *= 1.8;
      w.counter *= 1.5;
      w.charge *= 0.4;
      w.barrage *= 0.5;
    } else if (mid) {
      w.jumpSlam *= 1.25;
      w.barrage *= 1.15;
    }
    if (sit.heroKiting > 0.55) {
      const g = arch.antiKite * (sit.heroKiting - 0.35);
      w.charge *= 1 + 1.6 * g;
      w.warp *= 1 + 2.2 * g;
      w.barrage *= 1 + 0.7 * g;
      w.chase *= 1 + 0.8 * g;
    }
    if (sit.heroJumpRate > 0.4 || sit.heroAirborne) {
      const g = arch.antiAir * (0.5 + sit.heroJumpRate);
      w.jumpSlam *= 1 + 1.1 * g;
      w.barrage *= 1 + 0.6 * g;
      w.swipe *= 0.8;
    }
    if (sit.heroCharging) {
      if (arch.id === "counter" || arch.id === "final") {
        w.counter *= 1 + 1.6 * arch.counterMind;
      }
      const g = arch.interrupt;
      w.charge *= 1 + 1.3 * g;
      w.warp *= 1 + 1.8 * g;
      if (near || mid) w.swipe *= 1 + 0.9 * g;
      w.barrage *= 1 + 0.6 * g;
    }
    if (sit.heroAttackRate > 0.5 && arch.counterMind > 0) {
      w.counter *= 1 + 2 * arch.counterMind * (sit.heroAttackRate - 0.3);
    }
    if (sit.heroHpFrac < 0.3) {
      const g = arch.finisher;
      w.charge *= 1 + 0.6 * g;
      w.swipe *= 1 + 0.5 * g;
      w.jumpSlam *= 1 + 0.4 * g;
    }
    if (avail.includes("summon")) {
      if (sit.totemsActive >= arch.totemMax || sit.sinceSummonSec < 5) w.summon = 0;
      else if (sit.totemsActive === 0) w.summon *= 1.5;
    }
    if (avail.includes("warp") && sit.sinceWarpSec < arch.warpCooldownSec) w.warp = 0;
    let total = 0;
    for (const p of avail) total += Math.max(0, w[p]);
    if (total <= 0) return "chase";
    let r = rng() * total;
    for (const p of avail) {
      r -= Math.max(0, w[p]);
      if (r <= 0) return p;
    }
    return "chase";
  }
  function heroMitigation(stats) {
    return Math.min(0.55, stats.hp * 11e-4 + stats.def * 32e-4);
  }
  var ARENA_BOOSTER_HEAL = 65;
  function enduranceOk(stats, stageIndex, difficulty) {
    const def = difficultyDef(difficulty);
    const pool = 60 + stats.hp * 1.6 + ARENA_BOOSTER_HEAL;
    const dmg = Math.max(
      4,
      Math.round(BOSS_TAKEN_DAMAGE * bossStageDmgScale(stageIndex) * def.monsterDmgMul * (1 - heroMitigation(stats)))
    );
    return pool >= expectedBossHits(stageIndex) * dmg;
  }
  var DEF_RAY_RATIO = 0.34;
  function bossStageForAge(age) {
    if (age < AGE_LADDER[0]) return 0;
    return Math.min(ageLadderIndex(age) + 1, MAX_STAGE);
  }
  function stageForAge(age) {
    return Math.max(1, bossStageForAge(age));
  }
  function enterBattleAge(hero) {
    if (hero.age >= AGE_LADDER[0]) return hero;
    return {
      ...hero,
      age: AGE_LADDER[0],
      stats: { ...hero.stats },
      abilities: [...hero.abilities]
    };
  }
  function bossesBeatenOf(hero) {
    if (typeof hero.bossesBeaten === "number" && Number.isFinite(hero.bossesBeaten)) {
      return Math.min(MAX_STAGE, Math.max(0, Math.floor(hero.bossesBeaten)));
    }
    return Math.min(MAX_STAGE, Math.max(0, ageLadderIndex(hero.age)));
  }
  function requiredStatsForAge(age, difficulty = DEFAULT_DIFFICULTY) {
    const stage = stageForAge(age);
    const bossHp = bossMaxHp(stage, difficulty);
    const atk = Math.max(
      2,
      Math.ceil((bossHp / hitsAllowedForStage(stage) / LINE_DAMAGE_FACTOR - 14) / 1.2)
    );
    let hp = 1;
    for (; hp < 2e3; hp++) {
      const stats = {
        hp,
        atk: 0,
        def: Math.ceil(hp * DEF_RAY_RATIO),
        spd: 0,
        jmp: 0,
        luck: 0
      };
      if (enduranceOk(stats, stage, difficulty)) break;
    }
    return { atk, hp, def: Math.ceil(hp * DEF_RAY_RATIO) };
  }
  function statShares(stats) {
    const total = Math.max(1, stats.atk + stats.spd + stats.hp + stats.def + stats.jmp);
    return {
      atk: stats.atk / total,
      spd: stats.spd / total,
      hp: stats.hp / total,
      def: stats.def / total,
      jmp: stats.jmp / total
    };
  }
  function decideAction(p, rng = Math.random) {
    const share = statShares(p.stats);
    const flying = MONSTER_BASE[p.targetKind].flying;
    const tough = p.targetMaxHp >= 90 || p.targetKind === "knight";
    const fast = p.targetSpeed >= 100;
    const dist = p.targetDistX;
    const inMelee = dist <= 125;
    const inMid = dist > 125 && dist <= 430;
    const inDash = dist > 110 && dist <= 340;
    const targetAbove = p.targetDistY < -70;
    const lowHp = p.hpFrac < 0.32;
    const hurtHp = p.hpFrac < 0.5;
    const surrounded = p.enemiesNear >= 3;
    const finisher = p.enemiesRemaining <= 1 && p.targetHpFrac <= 0.4;
    const justHurt = p.secondsSinceHurt < 0.9;
    const scores = {
      melee: 0,
      projectile: 0,
      jumpAttack: 0,
      dashAttack: 0,
      charged: 0,
      wave: 0,
      approach: 0,
      retreat: 0,
      seekBooster: 0
    };
    if (inMelee && p.onGround) {
      scores.melee = 52 + share.atk * 60 + share.hp * 26 + share.def * 20 + (tough ? 14 : 0) - (lowHp ? 22 : 0);
    }
    if (p.projectileReady && (inMid || dist > 430 || flying)) {
      scores.projectile = 40 + share.spd * 42 + (flying ? 26 : 0) + (lowHp ? 20 : 0) + (fast ? 10 : 0) - (inMelee ? 26 : 0);
    }
    if (p.onGround && (flying || targetAbove || share.jmp > 0.3)) {
      scores.jumpAttack = 30 + share.jmp * 95 + (flying ? 46 : 0) + (targetAbove ? 22 : 0) - (inMelee && !flying ? 14 : 0);
    }
    if (p.dashReady && inDash) {
      scores.dashAttack = 38 + share.spd * 68 + (justHurt ? 12 : 0) + (p.abilities.includes("invincibleDash") ? 14 : 0);
    }
    if (p.chargeReady && dist <= 260 && p.onGround) {
      scores.charged = 26 + (tough ? 38 : 0) + (surrounded ? 34 : 0) + (finisher ? 26 : 0) + share.atk * 34 + share.hp * 18 - (lowHp ? 16 : 0);
    }
    if (p.waveReady && p.abilities.includes("piercingWave") && dist <= 520) {
      scores.wave = 30 + (p.enemiesNear >= 2 ? 30 : 0) + (finisher ? 34 : 0) + (flying ? 12 : 0) + luckShare(p.stats) * 20;
    }
    if (!inMelee) {
      scores.approach = 34 + share.atk * 30 - (lowHp ? 14 : 0) - (flying ? 6 : 0);
    }
    scores.retreat = 8 + share.spd * 30 + (justHurt ? 26 : 0) + (lowHp ? 26 : hurtHp ? 10 : 0) + (surrounded ? 14 : 0) - share.atk * 18 - share.hp * 10;
    if (p.boosterAvailable && p.hpFrac < 0.48) {
      scores.seekBooster = 92 - p.hpFrac * 80 + (justHurt ? 8 : 0);
    }
    let best = "approach";
    let bestScore = -Infinity;
    Object.keys(scores).forEach((action) => {
      const s = scores[action] * (0.85 + rng() * 0.3);
      if (s > bestScore) {
        bestScore = s;
        best = action;
      }
    });
    return best;
  }
  function luckShare(stats) {
    const total = Math.max(1, stats.atk + stats.spd + stats.hp + stats.def + stats.jmp + stats.luck);
    return stats.luck / total;
  }
  var RL_ACTIONS = [
    "approach",
    "retreat",
    "melee",
    "projectile",
    "jumpAttack",
    "dashAttack",
    "charged",
    "wave",
    "seekBooster"
  ];
  var RL_STYLES = ["atk", "spd", "tank", "jmp", "balanced"];
  function heroStyleOf(stats) {
    const tank = stats.hp + stats.def;
    const parts = [
      ["atk", stats.atk],
      ["spd", stats.spd],
      ["tank", tank],
      ["jmp", stats.jmp]
    ];
    const total = Math.max(1, stats.atk + stats.spd + tank + stats.jmp);
    let best = "balanced";
    let bestShare = 0;
    let secondShare = 0;
    for (const [style, v] of parts) {
      const share = v / total;
      if (share > bestShare) {
        secondShare = bestShare;
        bestShare = share;
        best = style;
      } else if (share > secondShare) {
        secondShare = share;
      }
    }
    if (bestShare < 0.34 || bestShare - secondShare < 0.05) return "balanced";
    return best;
  }
  var RL_THREATS = ["none", "swipe", "charge", "slam", "barrage", "counter", "special"];
  var RL_COARSE_CELLS = 4 * 3 * 3 * 3 * 7 * 2 * 8 * 5;
  function rlFeaturesOf(p) {
    const distBand = p.targetDistX <= 130 ? 0 : p.targetDistX <= 300 ? 1 : p.targetDistX <= 560 ? 2 : 3;
    const heroHpBand = p.hpFrac < 0.35 ? 0 : p.hpFrac < 0.7 ? 1 : 2;
    const bossHpBand = p.targetHpFrac < 0.35 ? 0 : p.targetHpFrac < 0.7 ? 1 : 2;
    const phase = Math.min(2, Math.max(0, bossPhaseFor(p.targetHpFrac) - 1));
    const threat = Math.max(0, RL_THREATS.indexOf(p.bossThreat ?? "none"));
    const air = p.onGround ? 0 : 1;
    const style = RL_STYLES.indexOf(heroStyleOf(p.stats));
    const cdMask = (p.projectileReady ? 1 : 0) | (p.dashReady ? 2 : 0) | (p.chargeReady ? 4 : 0);
    return { distBand, heroHpBand, bossHpBand, phase, threat, air, style, cdMask };
  }
  function rlCellIndex(f) {
    return ((((((f.distBand * 3 + f.heroHpBand) * 3 + f.bossHpBand) * 3 + f.phase) * 7 + f.threat) * 2 + f.air) * 8 + f.cdMask) * 5 + f.style;
  }
  function rlActionAvailable(action, p) {
    switch (action) {
      case "projectile":
        return p.projectileReady;
      case "jumpAttack":
        return p.onGround;
      case "dashAttack":
        return p.dashReady;
      case "charged":
        return p.chargeReady && p.onGround;
      case "wave":
        return p.waveReady && p.abilities.includes("piercingWave");
      case "seekBooster":
        return p.boosterAvailable;
      default:
        return true;
    }
  }
  var rlTableCache = /* @__PURE__ */ new Map();
  function decodeRlTable(stage) {
    const cached = rlTableCache.get(stage);
    if (cached) return cached;
    const blob = RL_DISTILLED[stage];
    if (!blob) return null;
    try {
      const bin = atob(blob);
      const bitmapBytes = Math.ceil(RL_COARSE_CELLS / 8);
      if (bin.length < bitmapBytes) return null;
      const map = /* @__PURE__ */ new Map();
      let offset = bitmapBytes;
      for (let cell = 0; cell < RL_COARSE_CELLS; cell++) {
        const byte = bin.charCodeAt(cell >> 3);
        if (!(byte & 1 << (cell & 7))) continue;
        const aPacked = bin.charCodeAt(offset) | bin.charCodeAt(offset + 1) << 8;
        const wPacked = bin.charCodeAt(offset + 2);
        offset += 3;
        const a1 = Math.floor(aPacked / 100);
        const a2 = Math.floor(aPacked / 10) % 10;
        const a3 = aPacked % 10;
        map.set(cell, [a1, a2, a3, Math.floor(wPacked / 10), wPacked % 10]);
      }
      rlTableCache.set(stage, map);
      return map;
    } catch {
      return null;
    }
  }
  function explainActionRL(p, rng = Math.random) {
    const f = rlFeaturesOf(p);
    const feats = {
      ...f,
      styleName: RL_STYLES[f.style],
      threatName: RL_THREATS[f.threat]
    };
    const stage = p.bossStage ?? 0;
    const table = decodeRlTable(stage);
    const candidates = [];
    if (table) {
      const payload = table.get(rlCellIndex(f));
      if (payload) {
        const weights = [payload[3], payload[4], 10 - payload[3] - payload[4]];
        for (let rank = 0; rank < 3; rank++) {
          const actionIdx = payload[rank];
          if (actionIdx >= 9) continue;
          const action = RL_ACTIONS[actionIdx];
          if (action) {
            candidates.push({ action, rank, weight: weights[rank], available: rlActionAvailable(action, p) });
          }
        }
      }
    }
    const usable = candidates.filter((c) => c.available && c.weight > 0);
    if (usable.length) {
      const total = usable.reduce((s, c) => s + c.weight, 0);
      let r = rng() * total;
      let chosen = usable[usable.length - 1];
      for (const c of usable) {
        r -= c.weight;
        if (r <= 0) {
          chosen = c;
          break;
        }
      }
      const dist = candidates.map((c) => `${c.action}:${(c.weight / 10).toFixed(1)}${c.available ? "" : "(cd)"}`).join(" ");
      return {
        action: chosen.action,
        source: "rl-distilled",
        features: feats,
        candidates,
        reason: `boss${stage} cell[dist${f.distBand} hp${f.heroHpBand} bossHp${f.bossHpBand} phase${f.phase + 1} threat=${feats.threatName} style=${feats.styleName} cd${f.cdMask} air${f.air}] learned dist[${dist}] -> sampled ${chosen.action}`
      };
    }
    return {
      action: decideAction(p, rng),
      source: "scripted-fallback",
      features: feats,
      candidates,
      reason: table ? "distilled cell empty or its actions are unavailable -> scripted AI" : "no distilled table for this boss -> scripted AI"
    };
  }
  function shouldRecoverFromStuck(input) {
    return input.enemiesAlive > 0 && !input.busy && input.elapsedSec >= 2.5 && input.movedPx < 6;
  }
  function baseFramingZoom(viewWpx, viewHpx) {
    return Math.min(1.15, Math.max(0.56, Math.min(viewWpx / 1200, viewHpx / 680)));
  }
  function combatFramingZoom(viewWpx, viewHpx, distXPx, worldW, bigMove = false) {
    const base = baseFramingZoom(viewWpx, viewHpx);
    const margin = bigMove ? 980 : 720;
    const fitW = Math.min(worldW, Math.max(1020, distXPx + margin));
    const fit = Math.min(viewWpx / fitW, viewHpx / 720);
    const cap = bigMove ? base : Math.min(1.15, Math.max(base, Math.min(viewWpx / 1020, viewHpx / 620)));
    return Math.min(1.15, Math.max(0.42, Math.min(cap, fit)));
  }
  function clampViewCenter(center, viewSize, worldSize) {
    if (viewSize >= worldSize) return worldSize / 2;
    return Math.min(worldSize - viewSize / 2, Math.max(viewSize / 2, center));
  }
  function meleeConnects(hitY, bodyTop, bodyBottom) {
    return hitY >= bodyTop - 56 && hitY <= bodyBottom + 24;
  }
  var NO_DAMAGE_WATCHDOG_SEC = 6;
  function shouldWatchdogReposition(input) {
    return input.bossAlive && !input.finished && input.noDamageSec >= NO_DAMAGE_WATCHDOG_SEC;
  }
  var CHARGE_TELE_BASE_SEC = 0.9;
  var FIXED_STEP_SEC = 1 / 60;
  function summarizeBatch(before, after, results) {
    const gained = after.abilities.filter((id) => !before.abilities.includes(id));
    return {
      years: results.length,
      statGains: {
        hp: after.stats.hp - before.stats.hp,
        atk: after.stats.atk - before.stats.atk,
        def: after.stats.def - before.stats.def,
        spd: after.stats.spd - before.stats.spd,
        jmp: after.stats.jmp - before.stats.jmp,
        luck: after.stats.luck - before.stats.luck
      },
      luckyCount: results.filter((r) => r.tier === "lucky").length,
      jackpotCount: results.filter((r) => r.tier === "jackpot").length,
      abilitiesGained: gained
    };
  }
  function generateHeroName() {
    const p = HERO_PREFIXES[Math.floor(Math.random() * HERO_PREFIXES.length)];
    const t = HERO_TITLES[Math.floor(Math.random() * HERO_TITLES.length)];
    return `${p}${t}`;
  }
  function createNewbornHero(rebirths = 0) {
    return {
      id: `hero_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: generateHeroName(),
      age: START_AGE,
      stats: {
        hp: 30,
        atk: 8,
        def: 6,
        spd: 9,
        jmp: 9,
        luck: 6
      },
      abilities: [],
      grade: "C",
      rebirths,
      luckyCount: 0,
      jackpotCount: 0,
      createdAt: Date.now(),
      bossesBeaten: 0
    };
  }
  function computeHeroGrade(stats, abilities) {
    const total = stats.hp * 0.55 + stats.atk * 2 + stats.def * 1.7 + stats.spd * 1.8 + stats.jmp * 1.8 + stats.luck * 1.5 + abilities.length * 32;
    if (total >= 1e3) return "SSR";
    if (total >= 890) return "SS";
    if (total >= 780) return "S";
    if (total >= 660) return "A";
    if (total >= 545) return "B";
    return "C";
  }
  function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }
  function rollRange(range, rng) {
    return range[0] + Math.floor(rng() * (range[1] - range[0] + 1));
  }
  var GROWTH_RANGES = {
    normal: {
      hp: [5, 14],
      atk: [0, 6],
      def: [0, 6],
      spd: [0, 6],
      jmp: [0, 6],
      luck: [0, 3]
    },
    lucky: {
      hp: [16, 32],
      atk: [3, 11],
      def: [3, 11],
      spd: [3, 11],
      jmp: [3, 11],
      luck: [3, 6]
    },
    jackpot: {
      hp: [40, 68],
      atk: [14, 26],
      def: [14, 26],
      spd: [14, 26],
      jmp: [14, 26],
      luck: [8, 18]
    }
  };
  var FOCUS_BONUS = {
    normal: { hp: 11, atk: 6, def: 6, spd: 6, jmp: 6, luck: 3 },
    lucky: { hp: 19, atk: 9, def: 9, spd: 9, jmp: 9, luck: 6 },
    jackpot: { hp: 14, atk: 8, def: 8, spd: 8, jmp: 8, luck: 6 }
  };
  function rollOneYear(hero, difficulty = DEFAULT_DIFFICULTY, rng = Math.random) {
    const def = difficultyDef(difficulty);
    const nextAge = Math.min(PEAK_AGE, hero.age + 1);
    const luckBonus = Math.min(0.05, hero.stats.luck * 8e-4);
    const r = rng();
    let tier = "normal";
    if (r < def.jackpotP + luckBonus * 0.4) {
      tier = "jackpot";
    } else if (r < def.jackpotP + def.luckyP + luckBonus) {
      tier = "lucky";
    }
    const ranges = GROWTH_RANGES[tier];
    const focus = pickRandom(STAT_KEYS);
    const deltas = { hp: 0, atk: 0, def: 0, spd: 0, jmp: 0, luck: 0 };
    for (const k of STAT_KEYS) {
      deltas[k] = rollRange(ranges[k], rng) + (k === focus ? FOCUS_BONUS[tier][k] : 0);
    }
    if (def.deltaMul !== 1) {
      for (const k of STAT_KEYS) {
        deltas[k] = Math.max(k === "hp" ? 1 : 0, Math.round(deltas[k] * def.deltaMul));
      }
    }
    const gainedId = rollAbilityLottery(hero, rng);
    const newAbility = gainedId ? ABILITIES[gainedId] : void 0;
    const nextStats = {
      hp: hero.stats.hp + deltas.hp,
      atk: hero.stats.atk + deltas.atk,
      def: hero.stats.def + deltas.def,
      spd: hero.stats.spd + deltas.spd,
      jmp: hero.stats.jmp + deltas.jmp,
      luck: hero.stats.luck + deltas.luck
    };
    const nextAbilities = newAbility ? [...hero.abilities, newAbility.id] : [...hero.abilities];
    const updatedHero = {
      ...hero,
      age: nextAge,
      stats: nextStats,
      abilities: nextAbilities,
      grade: computeHeroGrade(nextStats, nextAbilities),
      luckyCount: hero.luckyCount + (tier === "lucky" ? 1 : 0),
      jackpotCount: hero.jackpotCount + (tier === "jackpot" ? 1 : 0),
      // Round 11: freeze the beaten count (0 during raising) so a
      // field-less hero never gains a phantom boss from an age step
      // (same reason as rollDeclineYear).
      bossesBeaten: bossesBeatenOf(hero)
    };
    let headline = `${nextAge}\u6B73\u306B\u306A\u3063\u305F\u3002\u3059\u304F\u3059\u304F\u6210\u9577`;
    if (tier === "lucky") {
      headline = `\u5F53\u305F\u308A\uFF01 ${nextAge}\u6B73\u3067\u80FD\u529B\u304C\u5927\u304D\u304F\u4F38\u3073\u305F`;
    } else if (tier === "jackpot") {
      headline = `\u5927\u5F53\u305F\u308A\uFF01\uFF01 ${nextAge}\u6B73\u3067\u5168\u80FD\u529B\u304C\u5927\u304D\u304F\u6025\u6210\u9577\uFF01`;
    }
    if (newAbility) {
      headline = `\u7279\u6B8A\u80FD\u529B\u300C${newAbility.name}\u300D\u304C\u767A\u73FE\u3057\u305F\uFF01\uFF01`;
    }
    return {
      hero: updatedHero,
      result: {
        age: nextAge,
        tier,
        values: { ...deltas },
        statDeltas: deltas,
        newAbility,
        headline
      }
    };
  }
  var DECLINE_WEIGHTS = {
    hp: 0.9,
    atk: 1,
    def: 1,
    spd: 1.15,
    jmp: 1.1,
    luck: 1
    // luck uses its own gentle percent formula (see above)
  };
  var DECLINE_PERCENT_CAP = 35;
  function rollDeclinePercent(key, modsDeclineMul, rng = Math.random) {
    const r = rng();
    const base = key === "luck" ? 1 + 5 * r * r : 10 + 20 * r * r;
    const pct = Math.round(base * DECLINE_WEIGHTS[key] * modsDeclineMul);
    return Math.min(DECLINE_PERCENT_CAP, Math.max(1, pct));
  }
  function rollDeclineYear(hero, fromAge, toAge, rng = Math.random) {
    const mods = abilityModifiers(hero.abilities);
    const deltas = { hp: 0, atk: 0, def: 0, spd: 0, jmp: 0, luck: 0 };
    const declinePercents = { hp: 0, atk: 0, def: 0, spd: 0, jmp: 0, luck: 0 };
    for (const k of STAT_KEYS) {
      const pct = rollDeclinePercent(k, mods.declineMul, rng);
      declinePercents[k] = pct;
      const rawLoss = Math.round(hero.stats[k] * pct / 100);
      const loss = k === "luck" ? rawLoss : Math.max(1, rawLoss);
      deltas[k] = -Math.min(hero.stats[k] - 1, loss);
    }
    const gainedId = rollAbilityLottery(hero, rng);
    const newAbility = gainedId ? ABILITIES[gainedId] : void 0;
    const nextStats = {
      hp: hero.stats.hp + deltas.hp,
      atk: hero.stats.atk + deltas.atk,
      def: hero.stats.def + deltas.def,
      spd: hero.stats.spd + deltas.spd,
      jmp: hero.stats.jmp + deltas.jmp,
      luck: hero.stats.luck + deltas.luck
    };
    const nextAbilities = newAbility ? [...hero.abilities, newAbility.id] : [...hero.abilities];
    const updatedHero = {
      ...hero,
      age: toAge,
      stats: nextStats,
      abilities: nextAbilities,
      grade: computeHeroGrade(nextStats, nextAbilities),
      // Round 11: normalize bossesBeaten here, from the PRE-decline
      // hero. A legacy save has no field, and the derivation
      // (ageLadderIndex) is only correct at the age the hero is
      // CURRENTLY at — after the age step it would read one boss too
      // many (a 20-year-old who has not fought boss 1 yet would read
      // as having beaten 1). Freezing the pre-step value keeps the
      // count exact through every decline.
      bossesBeaten: bossesBeatenOf(hero)
    };
    const maxPct = Math.max(...STAT_KEYS.map((k) => declinePercents[k]));
    const meanPct = STAT_KEYS.reduce((sum, k) => sum + declinePercents[k], 0) / STAT_KEYS.length;
    let headline = `${toAge}\u6B73\u306B\u306A\u3063\u305F\u3002\u8870\u3048\u304C\u5FCD\u3073\u5BC4\u308B`;
    if (maxPct >= 25) headline = `${toAge}\u6B73\u2026\u5927\u304D\u306A\u8870\u3048\u304C\u8972\u3063\u305F`;
    else if (meanPct <= 10) headline = `${toAge}\u6B73\u306B\u306A\u3063\u305F\u3002\u307E\u3060\u307E\u3060\u8E0F\u3093\u5F35\u3063\u3066\u3044\u308B`;
    if (newAbility) {
      headline = `\u8870\u3048\u306E\u4E2D\u3067\u3001\u7279\u6B8A\u80FD\u529B\u300C${newAbility.name}\u300D\u304C\u767A\u73FE\u3057\u305F\uFF01\uFF01`;
    }
    return {
      hero: updatedHero,
      result: {
        age: toAge,
        tier: newAbility ? "jackpot" : "normal",
        values: { ...deltas },
        statDeltas: deltas,
        declinePercents,
        newAbility,
        headline
      }
    };
  }
  var GACHA_COST = 30;
  var GACHA_SELLBACK = 10;
  var HERB_PRICE = 10;
  var POWER_PRICE = 15;
  var HERB_HEAL_FRACTION = 0.35;
  var POWER_ATK_BONUS = 6;
  var EQUIP_POOLS = {
    weapon: {
      common: { names: ["\u6728\u306E\u5263", "\u77F3\u306E\u5263", "\u9285\u306E\u5263"], atk: 2, def: 0, hp: 0 },
      rare: { names: ["\u9244\u306E\u5263", "\u5175\u58EB\u306E\u9577\u5263", "\u9A0E\u58EB\u306E\u5263"], atk: 4, def: 0, hp: 0 },
      epic: { names: ["\u30DF\u30B9\u30EA\u30EB\u30BD\u30FC\u30C9", "\u52C7\u8005\u306E\u5263", "\u7ADC\u6BBA\u3057\u306E\u5263"], atk: 7, def: 0, hp: 0 }
    },
    armor: {
      common: { names: ["\u5E03\u306E\u670D", "\u9769\u306E\u93A7", "\u6728\u306E\u76FE"], atk: 0, def: 2, hp: 10 },
      rare: { names: ["\u9244\u306E\u93A7", "\u9A0E\u58EB\u306E\u93A7", "\u9396\u304B\u305F\u3073\u3089"], atk: 0, def: 4, hp: 20 },
      epic: { names: ["\u30DF\u30B9\u30EA\u30EB\u30E1\u30A4\u30EB", "\u7ADC\u9C57\u306E\u93A7", "\u8056\u9A0E\u58EB\u306E\u93A7"], atk: 0, def: 7, hp: 35 }
    }
  };
  function rollEquipRarity(rng = Math.random) {
    const r = rng();
    if (r >= 0.92) return "epic";
    if (r >= 0.62) return "rare";
    return "common";
  }
  function rollEquipment(slot, rng = Math.random) {
    const rarity = rollEquipRarity(rng);
    const pool = EQUIP_POOLS[slot][rarity];
    const name = pool.names[Math.min(pool.names.length - 1, Math.floor(rng() * pool.names.length))];
    return { slot, rarity, name, atk: pool.atk, def: pool.def, hp: pool.hp };
  }
  function equipPower(item) {
    return item.atk + item.def + item.hp / 10;
  }
  function equipRarityLabel(rarity) {
    return rarity === "epic" ? "\u6FC0\u30EC\u30A2" : rarity === "rare" ? "\u30EC\u30A2" : "\u901A\u5E38";
  }
  function equipEffectText(item) {
    const parts = [];
    if (item.atk) parts.push(`\u653B\u6483 +${item.atk}`);
    if (item.def) parts.push(`\u9632\u5FA1 +${item.def}`);
    if (item.hp) parts.push(`\u4F53\u529B +${item.hp}`);
    return parts.join(" / ");
  }

  // src/scenes/ActionScene.ts
  var ARENA_WIDTH = 1760;
  var WORLD_HEIGHT = 920;
  var GROUND_Y = 740;
  var GRAVITY = 1350;
  var FIXED_STEP_SEC2 = 1 / 60;
  var ARENA_BOOSTERS = [
    [430, GROUND_Y - 72],
    [1240, GROUND_Y - 72]
  ];
  var STAGE_THEMES = [
    { sky: 16777215, hills: 16777215, ground: 16777215 },
    // 1 朝
    { sky: 16774872, hills: 16772804, ground: 16777215 },
    // 2 昼
    { sky: 16767398, hills: 16760986, ground: 16111536 },
    // 3 夕方
    { sky: 16757630, hills: 15241062, ground: 15254426 },
    // 4 夕暮れ
    { sky: 14268646, hills: 11833033, ground: 14205624 },
    // 5 黄昏
    { sky: 9413593, hills: 7176115, ground: 10134671 },
    // 6 薄暮
    { sky: 6715565, hills: 5069967, ground: 7833439 },
    // 7 夜
    { sky: 5070740, hills: 3820152, ground: 6255440 },
    // 8 深夜
    { sky: 16763299, hills: 15772030, ground: 16111536 }
    // 9 夜明け
  ];
  function stageTheme(stageIndex) {
    return STAGE_THEMES[(Math.max(1, stageIndex) - 1) % STAGE_THEMES.length];
  }
  var MOVE_FACTOR = {
    melee1: 1,
    melee2: 1,
    melee3: 1.3,
    projectile: 0.65,
    jumpAttack: 0.95,
    dashAttack: 1.1,
    charged: 2.3,
    wave: 0.85
  };
  var MOVE_TINT = {
    melee1: 16777215,
    melee2: 12891645,
    melee3: 16765286,
    projectile: 3718648,
    jumpAttack: 8246268,
    dashAttack: 16478597,
    charged: 16436245,
    wave: 16769126
  };
  var HERO_EVASION = {
    // S1 power: honest telegraphs, huge single hits — a 3-hit burst,
    // then well clear of the slam/swipe arcs.
    power: { burstHits: 3, engageMaxSec: 1.7, safeDist: 300, boltReactDist: 240, barrageBand: [390, 510] },
    // S2 aerial: she dives where the hero stood and punishes lingering
    // — short bursts, and bolt dodges for her phase-2 barrage.
    aerial: { burstHits: 2, engageMaxSec: 1.2, safeDist: 300, boltReactDist: 280, barrageBand: [330, 460] },
    // S3 counter: the stance punishes ANY attack committed within
    // 320px and its strike reaches 250 — the safe distance must clear
    // both, and bursts stay short so he is never mid-combo in it.
    counter: { burstHits: 2, engageMaxSec: 1.2, safeDist: 370, boltReactDist: 240, barrageBand: [390, 510] },
    // S4 rush: fast short telegraphs, charges constantly — short
    // bursts, out, jump the next charge, punish the recovery.
    rush: { burstHits: 2, engageMaxSec: 1, safeDist: 290, boltReactDist: 240, barrageBand: [390, 510] },
    // S5 zoning: her whole game is the bolt stream from a held band —
    // the widest bolt reaction, and a barrage band close enough that
    // his own shots still connect while he keeps moving.
    zoning: { burstHits: 2, engageMaxSec: 1.2, safeDist: 330, boltReactDist: 330, barrageBand: [300, 430] },
    // S6 summoner: totem bolts shell fixed positions — wide bolt
    // reaction; his casts are punish windows, bursts can run longer.
    summoner: { burstHits: 3, engageMaxSec: 1.5, safeDist: 310, boltReactDist: 310, barrageBand: [340, 470] },
    // S7 berserker: phase-3 frenzy shortens every window — short
    // bursts, generous spacing.
    berserker: { burstHits: 2, engageMaxSec: 1.2, safeDist: 320, boltReactDist: 260, barrageBand: [390, 510] },
    // S8 trickster: warps re-appear beside the hero and barrages —
    // short bursts, wide bolt reaction.
    trickster: { burstHits: 2, engageMaxSec: 1.2, safeDist: 320, boltReactDist: 300, barrageBand: [360, 490] },
    // S9 final: everything above at once — shortest bursts, widest
    // spacing.
    final: { burstHits: 2, engageMaxSec: 1.2, safeDist: 340, boltReactDist: 300, barrageBand: [360, 490] }
  };
  var ActionScene = class _ActionScene extends phaser_shim_default.Scene {
    constructor() {
      super("ActionScene");
      this.bossSprite = null;
      this.boss = null;
      this.runtime = {
        hp: 100,
        maxHp: 100,
        coins: 0,
        defeated: 0,
        score: 0,
        progress: 0,
        bossHp: 0,
        bossMaxHp: 0,
        bossName: "",
        timeSec: 0,
        stage: 1,
        speed: 1,
        status: "fighting"
      };
      this.facing = 1;
      this.jumpsUsed = 0;
      this.jumpWasDown = false;
      this.attackWasDown = false;
      this.dashWasDown = false;
      this.attackTimer = 0;
      this.attackCooldown = 0;
      this.invulnTimer = 0;
      this.airborneDebounce = 0;
      this.attackHitSet = /* @__PURE__ */ new Set();
      this.finished = false;
      this.paused = false;
      this.hudSyncTimer = 0;
      this.stageIndex = 1;
      this.autoPlay = true;
      this.speedMultiplier = 1;
      this.inExtraStep = false;
      this.difficulty = 3;
      // AI state
      this.aiAction = "approach";
      this.aiTimer = 0;
      this.decisionTimer = 0;
      this.comboStep = 0;
      this.comboResetTimer = 0;
      this.projectileCd = 0;
      this.dashCd = 0;
      this.chargeCd = 0;
      this.waveCd = 0;
      this.chargePhase = 0;
      this.lungeTimer = 0;
      this.lungeHitSet = /* @__PURE__ */ new Set();
      this.airSlashUsed = false;
      this.stepBackTimer = 0;
      this.lastHurtAt = -99;
      // Reflex layer state (see HERO_EVASION): the active evasion mode
      // ('none' = the policy drives), the hit-and-run engagement
      // bookkeeping, and per-mode trigger counters for getAiDebug().
      this.evadeMode = "none";
      this.evadeLandX = 0;
      // slamOut: the telegraphed landing point
      this.evadeJumped = false;
      // chargeJump/boltDodge: the jump is spent
      this.evadeStrafeDir = 1;
      // barrageMove: current strafe direction
      this.engageHits = 0;
      // landed close hits in the current engagement
      this.engageStartAt = -1;
      // when the current engagement (distX < 200) began
      this.disengaged = false;
      // hit-and-run: out, waiting for the boss's answer
      this.disengageStart = -99;
      this.disengageSawPattern = false;
      this.closeContactSec = 0;
      // continuous time parked inside the boss during chase
      this.evadeCounts = {};
      this.disengageCount = 0;
      // Hero-behaviour log for the boss brain (same trailing-6s window
      // definition as the RL training env): the boss reads how the hero
      // has been fighting and answers it — see bossSituation().
      this.behaviorLog = [];
      this.totemList = [];
      this.announcedMoves = /* @__PURE__ */ new Set();
      this.currentMeleeMove = "melee1";
      // Boss readability overlays (round 6, Titan Vanguard-inspired):
      // the boss's current mode in plain text above its head, a floor
      // line telegraphing charges, and a landing marker for slams.
      // Presentation only — no dynamics change.
      this.bossModeText = null;
      this.bossModeKey = "";
      this.chargeTeleLine = null;
      this.slamMarker = null;
      // Round 7: a gold aura shown while a counter-archetype boss holds
      // its stance, so the stance reads as a pose, not a pause.
      this.stanceGlow = null;
      // Round 7 watchdogs: last time EITHER side took damage (the
      // no-damage stall detector) and the start of the current
      // continuous airborne stretch (the held-up-by-geometry detector).
      this.lastDamageAtSec = 0;
      this.airborneSinceSec = null;
      // Round 7 camera: smoothed framing centre (the framing zoom itself
      // is recomputed per frame by combatFramingZoom).
      this.camCenterSm = { x: 0, y: 0 };
      // Battle-local stats (round 6): golden boosters raise THESE, never
      // this.hero.stats. The hero record that flows back to main.ts (and
      // into the result screen / peak snapshot comparison) therefore only
      // ever changes through the slot and the decline slot — displayed
      // stats can no longer exceed the recorded peak mid-run. Booster
      // gains are per-battle, exactly like the training semantics.
      this.battleStats = { hp: 1, atk: 1, def: 0, spd: 0, jmp: 0, luck: 0 };
      // ---- In-game RL training hooks + AI instrumentation (round 6) ----
      // trainExternalDrive: the scene only advances when stepSim() is
      // called from outside (the headless in-game training harness drives
      // thousands of real episodes this way); the RAF loop's own update
      // calls become no-ops so nothing double-steps.
      this.trainExternalDrive = false;
      // When set, the next AI decision ticks use this action instead of
      // the shipped policy (the learning agent's chosen move).
      this.trainForcedAction = null;
      this.inStepSim = false;
      // Decision/pattern/separation counters, reset per battle (init).
      this.aiStats = {
        decisions: 0,
        rlDecisions: 0,
        fallbackDecisions: 0,
        forcedDecisions: 0,
        actions: {},
        threats: {},
        distBands: [0, 0, 0, 0],
        patterns: {},
        minDistX: -1,
        overlapSec: 0,
        samples: 0
      };
      // Unstick safeguard anchors
      this.anchorPos = { x: 0, y: 0 };
      this.anchorTime = 0;
      // Ability runtime state
      this.reviveUsed = false;
      this.regenAcc = 0;
      // Defeat sequence (the fall must read as a fall, not a cut to menu)
      this.defeatTimer = -1;
      // ---- Pooled effects (round 7, crash-avoidance design) ----
      // The player's hard constraint is not frame rate — it is the
      // browser TAB CRASHING. Every transient effect object therefore
      // lives in a fixed-size pool and is reused for the whole battle:
      // no per-hit create/destroy churn, no orphaned tweens piling up,
      // no unbounded text textures. A pool that is momentarily
      // exhausted simply skips the effect — the cap IS the budget, and
      // flashiness is maximised inside it. Pools are dropped in init()
      // because a scene restart destroys the underlying objects.
      this.flashRect = null;
      this.sparkPool = [];
      this.ringPool = [];
      this.popupPool = [];
      this.arcPool = [];
      this.streakPool = [];
      this.ghostPool = [];
      // Cut-in (round 8 banner; round 14 REAL cut-in): ONE pre-created
      // container reused for every special move — never created per use
      // (the same crash-avoidance rule as the pools above). Round 14
      // (user): a banner sliding past is NOT a cut-in. When a special
      // move triggers, the battle FREEZES (physics world paused, scene
      // logic halted), a dim backdrop covers the field, the character's
      // portrait is shown LARGE with the move's name, and only then
      // does the battle resume. The freeze is timed in REAL seconds in
      // update() so the speed multiplier cannot shorten it.
      this.cutinOn = true;
      this.lastCutinAt = -99;
      this.cutinBox = null;
      this.cutinBackdrop = null;
      this.cutinPortrait = null;
      this.cutinCharText = null;
      this.cutinMoveText = null;
      this.cutinFrozen = false;
      this.cutinFreezeLeft = 0;
    }
    /** HUD payload: the runtime plus the LIVE battle phase, derived
     *  from the scene's own flags at emit time — never a stored label
     *  that can go stale (round 13: the HUD's 状態 line is fed from
     *  here, so it reads 一時停止中 while paused and 戦闘終了 once the
     *  battle is decided, instead of claiming オート進行中 forever). */
    hudState() {
      return {
        ...this.runtime,
        status: this.finished ? "finished" : this.paused ? "paused" : "fighting"
      };
    }
    init(data) {
      const fallbackHero = {
        id: "default_hero",
        name: "\u898B\u7FD2\u3044\u52C7\u8005",
        age: 17,
        stats: { hp: 80, atk: 24, def: 18, spd: 22, jmp: 22, luck: 16 },
        abilities: [],
        grade: "B",
        rebirths: 0,
        luckyCount: 0,
        jackpotCount: 0,
        createdAt: 0
      };
      const sourceHero = data?.hero ?? fallbackHero;
      this.hero = {
        ...sourceHero,
        stats: { ...sourceHero.stats },
        abilities: [...sourceHero.abilities]
      };
      this.mods = abilityModifiers(this.hero.abilities);
      this.callbacks = data?.callbacks ?? {
        onHudUpdate: () => {
        },
        onStageClear: () => {
        },
        onGameOver: () => {
        }
      };
      this.stageIndex = Math.max(1, Math.min(9, data?.stageIndex ?? 1));
      this.cutinOn = data?.cutin !== false;
      this.lastCutinAt = -99;
      this.cutinBox = null;
      this.cutinFrozen = false;
      this.cutinFreezeLeft = 0;
      this.trainExternalDrive = data?.train === true;
      this.trainForcedAction = null;
      this.aiStats = {
        decisions: 0,
        rlDecisions: 0,
        fallbackDecisions: 0,
        forcedDecisions: 0,
        actions: {},
        threats: {},
        distBands: [0, 0, 0, 0],
        patterns: {},
        minDistX: -1,
        overlapSec: 0,
        samples: 0
      };
      this.battleStats = { ...sourceHero.stats };
      if (data?.equip) {
        this.battleStats.atk += data.equip.atk;
        this.battleStats.def += data.equip.def;
        this.battleStats.hp += data.equip.hp;
      }
      this.autoPlay = data?.autoPlay ?? true;
      this.speedMultiplier = [1, 2, 3].includes(data?.speed ?? 1) ? data?.speed : 1;
      this.inExtraStep = false;
      this.difficulty = Math.min(6, Math.max(1, Math.floor(data?.difficulty ?? 3)));
      const bossDef = bossForStage(this.stageIndex);
      const bHp = bossMaxHp(this.stageIndex, this.difficulty);
      const maxHp = Math.round((60 + this.battleStats.hp * 1.6) * this.mods.poolMul);
      this.runtime = {
        hp: maxHp,
        maxHp,
        coins: 0,
        defeated: 0,
        score: 0,
        progress: 0,
        bossHp: bHp,
        bossMaxHp: bHp,
        bossName: bossDef.name,
        timeSec: 0,
        stage: this.stageIndex,
        speed: this.speedMultiplier,
        status: "fighting"
      };
      this.facing = 1;
      this.jumpsUsed = 0;
      this.jumpWasDown = false;
      this.attackWasDown = false;
      this.dashWasDown = false;
      this.attackTimer = 0;
      this.attackCooldown = 0;
      this.invulnTimer = 0;
      this.airborneDebounce = 0;
      this.attackHitSet.clear();
      this.finished = false;
      this.paused = false;
      this.hudSyncTimer = 0;
      this.aiAction = "approach";
      this.aiTimer = 0;
      this.decisionTimer = 0;
      this.comboStep = 0;
      this.comboResetTimer = 0;
      this.projectileCd = 0;
      this.dashCd = 0;
      this.chargeCd = 0;
      this.waveCd = 0;
      this.chargePhase = 0;
      this.lungeTimer = 0;
      this.lungeHitSet.clear();
      this.airSlashUsed = false;
      this.stepBackTimer = 0;
      this.lastHurtAt = -99;
      this.evadeMode = "none";
      this.evadeLandX = 0;
      this.evadeJumped = false;
      this.evadeStrafeDir = 1;
      this.engageHits = 0;
      this.engageStartAt = -1;
      this.disengaged = false;
      this.disengageStart = -99;
      this.disengageSawPattern = false;
      this.closeContactSec = 0;
      this.evadeCounts = {};
      this.disengageCount = 0;
      this.behaviorLog = [];
      this.totemList = [];
      this.announcedMoves.clear();
      this.currentMeleeMove = "melee1";
      this.anchorPos = { x: 220, y: GROUND_Y - 12 };
      this.anchorTime = 0;
      this.lastDamageAtSec = 0;
      this.airborneSinceSec = null;
      this.camCenterSm = { x: 220, y: GROUND_Y - 200 };
      this.reviveUsed = false;
      this.regenAcc = 0;
      this.defeatTimer = -1;
      this.boss = null;
      this.bossSprite = null;
      this.flashRect = null;
      this.sparkPool = [];
      this.ringPool = [];
      this.popupPool = [];
      this.arcPool = [];
      this.streakPool = [];
      this.ghostPool = [];
    }
    create() {
      ensureMeadowTextures(this);
      this.backdrop = createMeadowBackdrop(this);
      window.__actionScene = this;
      if (this.trainExternalDrive) {
        this.physics.world.pause?.();
      }
      this.time.timeScale = this.speedMultiplier;
      this.tweens.timeScale = this.speedMultiplier;
      this.physics.world.setBounds(0, 0, ARENA_WIDTH, WORLD_HEIGHT);
      this.physics.world.gravity.y = GRAVITY;
      this.platforms = this.physics.add.staticGroup();
      this.coins = this.physics.add.group({ allowGravity: false });
      this.boosters = this.physics.add.group({ allowGravity: false });
      this.bolts = this.physics.add.group({ allowGravity: false });
      this.bossBolts = this.physics.add.group({ allowGravity: false });
      this.waves = this.physics.add.group({ allowGravity: false });
      this.hpBars = this.add.graphics().setDepth(40);
      this.buildStage();
      this.createPlayer();
      this.spawnBoss();
      this.setupInputs();
      this.setupCollisions();
      this.setupCamera();
      this.buildCutin();
      this.callbacks.onHudUpdate(this.hudState(), this.hero);
      this.resizeHandler = () => this.updateCameraZoom();
      this.scale.on("resize", this.resizeHandler);
      this.events.once("shutdown", () => {
        if (this.resizeHandler) {
          this.scale.off("resize", this.resizeHandler);
        }
        setTouchControls(null);
      });
    }
    buildStage() {
      const theme = stageTheme(this.stageIndex);
      this.backdrop.sky.setTint(theme.sky);
      this.backdrop.hills.setTint(theme.hills);
      const dirtH = WORLD_HEIGHT - GROUND_Y + 200;
      const dirt = this.add.tileSprite(0, GROUND_Y, ARENA_WIDTH, dirtH, "ground_dirt").setOrigin(0, 0).setDepth(-4);
      dirt.setTileScale(0.36, 0.36);
      dirt.setTint(theme.ground);
      this.add.tileSprite(0, GROUND_Y - 6, ARENA_WIDTH, 32, "grass_strip").setOrigin(0, 0).setDepth(-3).setTint(theme.ground);
      const col = this.add.zone(ARENA_WIDTH / 2, GROUND_Y + 40, ARENA_WIDTH, 80);
      this.physics.add.existing(col, true);
      this.platforms.add(col);
      for (const [bx, by] of ARENA_BOOSTERS) {
        const b = this.boosters.create(bx, by, "booster_golden");
        b.setScale(0.19).setDepth(6);
        const body = b.body;
        body.setSize(190, 190);
        body.setOffset(33, 33);
        this.tweens.add({
          targets: b,
          y: by - 10,
          duration: 900,
          yoyo: true,
          repeat: -1,
          ease: "Sine.easeInOut"
        });
      }
    }
    spawnCoin(x, y) {
      const c = this.coins.create(x, y, "coin_spin");
      c.setScale(0.145).setDepth(6);
      c.anims.timeScale = this.speedMultiplier;
      c.play("coin_spin_anim");
      const body = c.body;
      body.setSize(180, 180);
      body.setOffset(38, 38);
      return c;
    }
    // The boss reuses the regular monsters' sprite sheets, scaled up and
    // tinted per the roster entry — same animation frames, much bigger
    // body. Frame-local body sizes match the regular monsters', so the
    // physics footprint scales with the sprite.
    spawnBoss() {
      const def = bossForStage(this.stageIndex);
      const kind = def.kind;
      const tex = kind === "slime" ? "monster_slime_walk" : kind === "bat" ? "monster_bat_fly" : "monster_knight_walk";
      const anim = kind === "slime" ? "slime_walk" : kind === "bat" ? "bat_fly" : "knight_walk";
      const x = 1330;
      const y = kind === "bat" ? 430 : GROUND_Y;
      const sprite = this.physics.add.sprite(x, y, tex);
      sprite.setDepth(8);
      const body = sprite.body;
      let centerOffY = 100;
      if (kind === "slime") {
        sprite.setOrigin(0.5, 1).setScale(0.62);
        body.setSize(200, 180, false);
        body.setOffset(156, 326);
        centerOffY = 120;
      } else if (kind === "bat") {
        sprite.setOrigin(0.5, 0.5).setScale(0.7);
        body.setAllowGravity(false);
        body.setSize(180, 150, false);
        body.setOffset(166, 175);
        centerOffY = 0;
      } else {
        sprite.setOrigin(0.5, 1).setScale(0.86);
        body.setSize(190, 220, false);
        body.setOffset(160, 286);
        centerOffY = 158;
      }
      sprite.setTint(def.tint);
      sprite.anims.timeScale = this.speedMultiplier;
      sprite.play(anim);
      sprite.setCollideWorldBounds(true);
      this.bossModeKey = "";
      this.bossModeText = this.add.text(sprite.x, sprite.y - 320, "", {
        fontFamily: "sans-serif",
        fontSize: "21px",
        fontStyle: "bold",
        color: "#ffffff",
        backgroundColor: "rgba(15,10,4,0.72)",
        padding: { x: 10, y: 4 }
      }).setOrigin(0.5, 1).setDepth(30);
      this.chargeTeleLine = this.add.rectangle(0, 0, 380, 20, 15680580, 0.75).setOrigin(0, 0.5).setDepth(15).setVisible(false);
      this.slamMarker = this.add.circle(0, GROUND_Y - 14, 150, 15680580, 0.13).setStrokeStyle(3, 15680580, 0.85).setDepth(6).setVisible(false);
      this.stanceGlow = this.add.circle(0, 0, 128, 16436245, 0.1).setStrokeStyle(4, 16436245, 0.75).setDepth(7).setVisible(false);
      const scale = stageMonsterScale(this.stageIndex);
      const baseScale = kind === "slime" ? 0.62 : kind === "bat" ? 0.7 : 0.86;
      this.boss = {
        def,
        kind,
        hp: this.runtime.bossMaxHp,
        maxHp: this.runtime.bossMaxHp,
        speed: Math.round(MONSTER_BASE[kind].speed * scale.speed * def.speedMul),
        phase: 1,
        state: "chase",
        stateT: 0,
        cooldown: 1.2,
        hurtTimer: 0,
        barrageLeft: 0,
        barrageT: 0,
        slammed: false,
        enraged: false,
        centerOffY,
        baseScale,
        chargeDir: 1,
        lastWarpAt: -99,
        stanceStartedAt: -99,
        lastSummonAt: -99,
        exposedUntil: -99
      };
      this.bossSprite = sprite;
      spawnConfettiBurst(this, x, y - centerOffY, 10, 20, 1);
      this.spawnPopup(x, y - centerOffY - 130, `${def.name} \u3042\u3089\u308F\u308B\uFF01`, "#ffd166", "27px");
    }
    // Age appearance sets: the hero's look changes with age — 20-30 base,
    // 40-60 '_m', 70-100 '_o'. All sets share the same frame geometry, so
    // sprite size and the physics body never change with age.
    ageSuffix() {
      if (this.hero.age >= 70) return "_o";
      if (this.hero.age >= 40) return "_m";
      return "";
    }
    createPlayer() {
      this.player = this.physics.add.sprite(220, GROUND_Y - 10, `hero_teen${this.ageSuffix()}`);
      this.player.setOrigin(0.5, 1).setScale(0.3).setDepth(10);
      this.player.setCollideWorldBounds(true);
      const body = this.player.body;
      body.setSize(120, 270, false);
      body.setOffset(196, 236);
      body.setMaxVelocity(760, 980);
      this.player.on("animationcomplete", (anim) => {
        if (anim.key.startsWith("hero_attack")) {
          this.attackTimer = 0;
          this.attackHitSet.clear();
        }
      });
    }
    setupInputs() {
      const kb = this.input.keyboard;
      if (!kb) return;
      this.cursors = kb.createCursorKeys();
      this.keys = {
        a: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.A),
        d: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.D),
        w: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.W),
        space: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.SPACE),
        z: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.Z),
        j: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.J),
        x: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.X),
        k: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.K),
        shift: kb.addKey(phaser_shim_default.Input.Keyboard.KeyCodes.SHIFT)
      };
    }
    setupCollisions() {
      this.physics.add.collider(this.player, this.platforms);
      if (this.bossSprite) {
        this.physics.add.collider(this.bossSprite, this.platforms);
        const bossBody = this.bossSprite.body;
        bossBody.setMass(10);
        const heroBossCollider = this.physics.add.collider(this.player, this.bossSprite);
        heroBossCollider.processCallback = (o1, o2) => {
          const pBody = this.player.body;
          const bBody = this.bossSprite?.body;
          if (!bBody) return true;
          if (pBody.bottom <= bBody.top + 26 && pBody.velocity.y >= -50) return false;
          return true;
        };
      }
      this.physics.add.overlap(this.player, this.coins, (_p, cObj) => {
        const coin = cObj;
        if (!coin.active) return;
        coin.destroy();
        audio.playSfx("coin", 0.45);
        this.runtime.coins += 1;
        this.runtime.score += 50 * this.mods.coinMul;
        this.spawnPopup(coin.x, coin.y - 16, `+${50 * this.mods.coinMul}`, "#ffe066");
      });
      this.physics.add.overlap(this.player, this.boosters, (_p, bObj) => {
        const booster = bObj;
        if (!booster.active) return;
        booster.destroy();
        audio.playSfx("booster", 0.55);
        this.applyGoldenBooster(booster.x, booster.y);
      });
      if (this.bossSprite) {
        this.physics.add.overlap(this.player, this.bossSprite, (_p, bObj) => {
          const bossSprite = bObj;
          if (!bossSprite.active || !this.boss || this.finished) return;
          const pBody = this.player.body;
          if (this.lungeTimer > 0 && this.hero.abilities.includes("invincibleDash")) {
            if (!this.lungeHitSet.has(bossSprite)) {
              this.lungeHitSet.add(bossSprite);
              const { dmg } = this.computeDamage(MOVE_FACTOR.dashAttack, "dashAttack");
              this.damageBoss(dmg, "dashAttack");
            }
            return;
          }
          const bBody = bossSprite.body;
          if (this.boss.kind !== "bat" && pBody.velocity.y > 90 && pBody.bottom <= bBody.top + 30) {
            pBody.setVelocityY(-460);
            const { dmg } = this.computeDamage(0.9, "melee1");
            this.damageBoss(dmg, "stomp");
            return;
          }
          this.hurtPlayer(BOSS_CONTACT_DAMAGE, bossSprite.x, { contact: true });
        });
      }
      this.physics.add.overlap(this.bossSprite ?? [], this.bolts, (_bossObj, bObj) => {
        const bolt = bObj;
        if (!bolt.active || !this.boss) return;
        const { dmg } = this.computeDamage(MOVE_FACTOR.projectile, "projectile");
        this.damageBoss(dmg, "projectile");
        if (this.bossSprite) {
          this.spawnSparks(this.bossSprite.x, this.bossSprite.y - this.boss.centerOffY, 3718648, 4, 130);
        }
        bolt.destroy();
      });
      this.physics.add.overlap(this.bolts, this.platforms, (bObj) => {
        const bolt = bObj;
        if (bolt.active) bolt.destroy();
      });
      this.physics.add.overlap(this.bossSprite ?? [], this.waves, (_bossObj, wObj) => {
        const wave = wObj;
        if (!this.boss || !wave.active || wave.getData("hitBoss")) return;
        wave.setData("hitBoss", true);
        const { dmg } = this.computeDamage(MOVE_FACTOR.wave, "wave");
        this.damageBoss(dmg, "wave");
      });
      this.physics.add.overlap(this.player, this.bossBolts, (_p, bbObj) => {
        const bolt = bbObj;
        if (!bolt.active) return;
        bolt.destroy();
        const dmg = bolt.getData("dmg") ?? BOSS_BOLT_DAMAGE;
        this.hurtPlayer(dmg, bolt.x, { contact: false });
      });
      this.physics.add.overlap(this.bossBolts, this.platforms, (bbObj) => {
        const bolt = bbObj;
        if (bolt.active) bolt.destroy();
      });
    }
    setupCamera() {
      this.camCenterSm = { x: this.player.x, y: GROUND_Y - 200 };
      this.updateCameraZoom();
      this.updateCameraFraming(1);
    }
    updateCameraZoom() {
      if (this.player && this.backdrop) {
        this.updateCameraFraming(0);
      }
    }
    // Keep hero AND boss in frame: zoom out as they separate (toward
    // the whole 1760px arena) and centre on their midpoint. The zoom
    // is situation-aware (round 7, player's direction): wide when
    // the fighters are apart or the boss winds up a big move
    // (charge / slam / barrage / summon / warp), a little closer in
    // melee range — and every change glides through the exponential
    // smoothing below, never a jump.
    updateCameraFraming(dt) {
      const cam = this.cameras.main;
      const w = this.scale.width;
      const h = this.scale.height;
      const boss = this.bossAlive() && this.bossSprite ? this.bossSprite : null;
      const distX = boss ? Math.abs(boss.x - this.player.x) : 0;
      const bs = this.boss?.state;
      const bigMove = bs === "chargeTele" || bs === "charge" || bs === "jumpSlam" || bs === "barrage" || bs === "summonCast" || bs === "warpOut" || bs === "warpIn";
      const targetZoom = combatFramingZoom(w, h, distX, ARENA_WIDTH, bigMove);
      const zoom = cam.zoom + (targetZoom - cam.zoom) * Math.min(1, dt * 2.5);
      cam.setZoom(zoom);
      const viewW = w / zoom;
      const viewH = h / zoom;
      const midX = boss ? (this.player.x + boss.x) / 2 : this.player.x;
      const cx = clampViewCenter(midX, viewW, ARENA_WIDTH);
      const cy = clampViewCenter(GROUND_Y - viewH * 0.28, viewH, WORLD_HEIGHT);
      const k = Math.min(1, dt * 4);
      this.camCenterSm.x += (cx - this.camCenterSm.x) * k;
      this.camCenterSm.y += (cy - this.camCenterSm.y) * k;
      cam.centerOn(this.camCenterSm.x, this.camCenterSm.y);
      this.backdrop.frame(
        this.camCenterSm.x - viewW / 2,
        this.camCenterSm.y - viewH / 2,
        viewW,
        viewH
      );
    }
    // Clamp a world x into the current camera view (with a margin), so
    // popups tied to a combatant stay readable even at the arena edge.
    viewClampedX(x, margin = 90) {
      const view = this.cameras.main.worldView;
      return phaser_shim_default.Math.Clamp(x, view.x + margin, view.x + view.width - margin);
    }
    applyGoldenBooster(x, y) {
      const statOrder = ["atk", "spd", "jmp", "hp", "def", "luck"];
      const pick = statOrder[Math.floor(Math.random() * statOrder.length)];
      const labels = {
        hp: "\u4F53\u529B+10 & \u56DE\u5FA9\uFF01",
        atk: "\u653B\u6483\u529B+5\uFF01",
        def: "\u9632\u5FA1+5\uFF01",
        spd: "\u7D20\u65E9\u3055+5\uFF01",
        jmp: "\u30B8\u30E3\u30F3\u30D7\u529B+5\uFF01",
        luck: "\u904B+6\uFF01"
      };
      if (pick === "hp") {
        this.battleStats.hp += 10;
        this.runtime.maxHp += 16;
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + 45 + this.mods.recoveryAdd);
      } else {
        this.battleStats[pick] += pick === "luck" ? 6 : 5;
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + 20);
      }
      this.mods = abilityModifiers(this.hero.abilities);
      this.runtime.score += 200;
      this.hudSyncTimer = 0.08;
      spawnConfettiBurst(this, x, y, 16, 30, 1);
      this.spawnPopup(x, y - 24, labels[pick], "#ffd84d");
    }
    // Damage roll shared by every move: base formula from the clear-line
    // design, scaled by the move factor and ability modifiers, with the
    // luck-based crit roll.
    computeDamage(moveFactor, move) {
      let moveMul = this.mods.dmgMul;
      if (move === "projectile") moveMul *= this.mods.projectileMul;
      else if (move === "charged") moveMul *= this.mods.chargedMul;
      else if (move !== "wave") moveMul *= this.mods.meleeMul;
      const base = heroHitDamage(this.battleStats.atk) * moveFactor * moveMul;
      const critRate = 0.08 + this.battleStats.luck * 7e-3 + this.mods.critAdd;
      const crit = Math.random() < critRate;
      return { dmg: Math.round(crit ? base * 1.95 : base), crit };
    }
    /** How much of a hero hit actually bites on THIS boss, right now
     *  (round 8): the boss's per-archetype damage profile (which move
     *  types it resists / is weak to) times its current state — a
     *  counter stance guards physical moves but eats projectiles, a
     *  charging rush boss is armoured while its recovery is exposed, a
     *  summoner is exposed while casting, a trickster as it warps in,
     *  a raging berserker hardens. This is what makes each boss's
     *  手応え mechanically different, not just visually. */
    bossIncomingFactor(move) {
      const boss = this.boss;
      if (!boss) return 1;
      const p = bossDamageProfile(this.stageIndex);
      let f = move === "stomp" ? p.jump : move === "melee1" || move === "melee2" || move === "melee3" ? p.melee : move === "jumpAttack" ? p.jump : move === "dashAttack" ? p.dash : p[move];
      const arch = bossArchetype(this.stageIndex);
      if (boss.state === "counterStance") {
        f *= move === "projectile" || move === "wave" ? 1.1 : 0.55;
      } else if (boss.state === "chargeTele") {
        f *= 0.85;
      } else if (boss.state === "charge" && arch.id === "rush") {
        f *= 0.6;
      } else if (boss.state === "summonCast" || boss.state === "warpIn") {
        f *= 1.3;
      }
      if (this.runtime.timeSec <= boss.exposedUntil) f *= 1.3;
      if (arch.id === "berserker" && boss.phase === 3) f *= 0.85;
      return f;
    }
    damageBoss(dmg, move) {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite || !sprite.active || this.finished) return;
      dmg = Math.max(1, Math.round(dmg * this.bossIncomingFactor(move)));
      boss.hp -= dmg;
      if (move !== "projectile" && move !== "wave" && Math.abs(sprite.x - this.player.x) <= 240) {
        this.engageHits += 1;
      }
      boss.hurtTimer = 0.16;
      this.lastDamageAtSec = this.runtime.timeSec;
      this.hudSyncTimer = 0.08;
      this.runtime.bossHp = Math.max(0, boss.hp);
      this.runtime.progress = 1 - Math.max(0, boss.hp) / Math.max(1, boss.maxHp);
      sprite.setTint(16777215).setTintMode(phaser_shim_default.TintModes.FILL);
      const cy = sprite.y - boss.centerOffY;
      const tier = dmg >= 55 ? 2 : dmg >= 30 ? 1 : 0;
      this.spawnPopup(
        sprite.x,
        cy - 90,
        tier >= 1 ? `${dmg}\uFF01` : `${dmg}`,
        tier === 2 ? "#ffbe0b" : tier === 1 ? "#ffe066" : "#ffffff",
        tier === 2 ? "26px" : "20px"
      );
      this.spawnSparks(sprite.x, cy, MOVE_TINT[move === "stomp" ? "melee1" : move], 3 + tier * 3, 120 + tier * 70);
      if (tier >= 2) {
        this.spawnRing(sprite.x, cy, 16760331);
        this.cameras.main.shake(70, 35e-4);
      }
      if (move === "charged") {
        this.spawnRing(sprite.x, cy, MOVE_TINT.charged);
        this.cameras.main.shake(100, 5e-3);
      }
      if (this.hero.abilities.includes("vampireBlade") && this.runtime.hp > 0) {
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + dmg * 0.05);
      }
      const knockDir = sprite.x >= this.player.x ? 1 : -1;
      const bBody = sprite.body;
      if (boss.kind !== "bat" && boss.state !== "charge") {
        bBody.setVelocityX(knockDir * (move === "charged" ? 220 : 90));
      }
      const newPhase = bossPhaseFor(Math.max(0, boss.hp) / boss.maxHp);
      if (newPhase !== boss.phase && boss.hp > 0) {
        boss.phase = newPhase;
        boss.cooldown = Math.min(boss.cooldown, 0.4);
        audio.playSfx("enemy_pop", 0.7);
        this.cameras.main.shake(160, 6e-3);
        this.cameras.main.flash(120, 255, 235, 200);
        this.spawnRing(sprite.x, cy, 16622767);
        this.spawnSparks(sprite.x, cy, 16622767, 12, 260);
        this.spawnPopup(
          sprite.x,
          cy - 150,
          newPhase === 2 ? `${boss.def.name}\u306E\u69D8\u5B50\u304C\u5909\u308F\u3063\u305F\u2026` : `${boss.def.name}\u304C\u672C\u6C17\u3092\u51FA\u3057\u305F\uFF01`,
          "#fda4af",
          "23px"
        );
      }
      if (boss.hp <= 0) {
        this.killBoss(move);
      } else {
        audio.playSfx("attack", 0.45);
      }
    }
    killBoss(move) {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite) return;
      audio.playSfx("enemy_pop", 0.8);
      const x = sprite.x;
      const cy = sprite.y - boss.centerOffY;
      if (move === "charged") {
        spawnConfettiBurst(this, x, cy, 42, 35, 1);
        this.spawnSparks(x, cy, 16436245, 14, 300);
        this.cameras.main.shake(220, 0.01);
      } else if (move === "projectile" || move === "wave") {
        this.spawnSparks(x, cy, MOVE_TINT[move], 16, 280);
        this.spawnRing(x, cy, MOVE_TINT[move]);
        spawnConfettiBurst(this, x, cy, 20, 35, 1);
      } else if (move === "dashAttack") {
        this.spawnStreaks(x, cy, this.facing);
        spawnConfettiBurst(this, x, cy, 26, 35, 1);
      } else {
        spawnConfettiBurst(this, x, cy, 40, 35, 1);
        this.spawnSparks(x, cy, 16777215, 8, 220);
      }
      this.spawnPopup(x, cy - 60, "\u30DC\u30B9\u6483\u7834\uFF01", "#70e000", "28px");
      this.runtime.defeated = 1;
      this.runtime.score += boss.def.score;
      this.runtime.progress = 1;
      this.runtime.bossHp = 0;
      const coinCount = Math.round(boss.def.coins * this.mods.coinMul);
      for (let i = 0; i < coinCount; i++) {
        const c = this.spawnCoin(x + phaser_shim_default.Math.Between(-70, 70), cy - i * 6);
        this.tweens.add({ targets: c, y: c.y - 30, duration: 240, yoyo: true, ease: "Quad.easeOut" });
      }
      sprite.destroy();
      this.bossSprite = null;
      this.triggerBattleClear();
    }
    hurtPlayer(damage, sourceX, opts) {
      if (this.invulnTimer > 0 || this.finished) return;
      if (this.lungeTimer > 0 && this.hero.abilities.includes("invincibleDash")) return;
      if (opts?.contact && this.mods.contactMul < 1 && Math.random() < 1 - this.mods.contactMul) {
        this.spawnPopup(this.player.x, this.player.y - 90, "\u56DE\u907F\uFF01", "#7dd3fc");
        return;
      }
      const mitigation = Math.min(0.6, heroMitigation(this.battleStats) + this.mods.mitigationAdd);
      const scaled = damage * difficultyDef(this.difficulty).monsterDmgMul * bossArchetype(this.stageIndex).dmgMul * bossStageDmgScale(this.stageIndex);
      const finalDmg = Math.max(4, Math.round(scaled * (1 - mitigation) * this.mods.takenMul));
      if (this.runtime.hp - finalDmg <= 0 && this.mods.reviveFrac > 0 && !this.reviveUsed) {
        this.reviveUsed = true;
        this.runtime.hp = Math.max(1, Math.round(this.runtime.maxHp * this.mods.reviveFrac));
        this.invulnTimer = 2;
        audio.playSfx("goal", 0.6);
        spawnConfettiBurst(this, this.player.x, this.player.y - 60, 30, 40, 1);
        this.spawnPopup(this.player.x, this.player.y - 110, "\u4E0D\u6B7B\u9CE5\u306E\u5FC3\uFF01 \u5FA9\u6D3B\uFF01", "#f87171", "24px");
        const pBody2 = this.player.body;
        const away = this.player.x >= sourceX ? 1 : -1;
        pBody2.setVelocity(away * 260, -320);
        return;
      }
      this.runtime.hp = Math.max(0, this.runtime.hp - finalDmg);
      this.invulnTimer = 1.05;
      this.lastHurtAt = this.runtime.timeSec;
      if (!this.disengaged && this.bossAlive()) {
        this.disengaged = true;
        this.disengageStart = this.runtime.timeSec;
        this.disengageSawPattern = false;
        this.disengageCount += 1;
      }
      this.lastDamageAtSec = this.runtime.timeSec;
      this.hudSyncTimer = 0.08;
      audio.playSfx("hurt", 0.6);
      this.spawnSparks(this.player.x, this.player.y - 50, 16734564, 5, 170);
      if (finalDmg >= this.runtime.maxHp * 0.12) {
        this.cameras.main.flash(130, 255, 64, 64);
      }
      const pBody = this.player.body;
      const knockDir = this.player.x >= sourceX ? 1 : -1;
      pBody.setVelocity(knockDir * 240, -300);
      this.spawnPopup(this.player.x, this.player.y - 80, `-${finalDmg}`, "#ff5964");
      this.cameras.main.shake(120, 6e-3);
      if (this.runtime.hp <= 0) {
        this.startDefeatSequence();
      }
    }
    // Defeat presentation: the hero falls where he stands, the scene
    // holds for a beat, and only then does the game-over handover begin.
    startDefeatSequence() {
      this.finished = true;
      this.defeatTimer = 1.15;
      const pBody = this.player.body;
      pBody.setVelocity(0, 0);
      this.player.setTint(12107980);
      audio.playSfx("hurt", 0.8);
      this.spawnPopup(this.player.x, this.player.y - 120, "\u529B\u5C3D\u304D\u305F\u2026", "#e2e8f0", "24px");
    }
    triggerBattleClear() {
      this.finished = true;
      audio.playSfx("goal", 0.7);
      const bonus = Math.max(0, 800 - Math.floor(this.runtime.timeSec * 8)) + this.runtime.hp * 3;
      this.runtime.score += bonus;
      this.runtime.progress = 1;
      spawnConfettiBurst(this, this.player.x, this.player.y - 60, 48, 40, 1);
      this.callbacks.onHudUpdate(this.hudState(), this.hero);
      this.time.delayedCall(650, () => {
        const leftovers = this.coins ? this.coins.getChildren().length : 0;
        if (leftovers > 0) {
          this.runtime.coins += leftovers;
          this.coins.clear(true, true);
        }
        this.callbacks.onStageClear({ ...this.runtime }, this.hero);
      });
    }
    static {
      this.CUTIN_FREEZE_SEC = 1.15;
    }
    static {
      this.FX_SPARK_CAP = 90;
    }
    static {
      this.FX_RING_CAP = 6;
    }
    static {
      this.FX_POPUP_CAP = 16;
    }
    static {
      this.FX_ARC_CAP = 8;
    }
    static {
      this.FX_STREAK_CAP = 18;
    }
    static {
      this.FX_GHOST_CAP = 12;
    }
    acquirePooled(pool, cap, make) {
      for (const o2 of pool) {
        if (!o2.active) {
          this.tweens.killTweensOf(o2);
          o2.setActive(true);
          o2.setVisible(true);
          return o2;
        }
      }
      if (pool.length >= cap) return null;
      const o = make();
      pool.push(o);
      return o;
    }
    releasePooled(o) {
      o.setVisible(false);
      o.setActive(false);
    }
    spawnPopup(x, y, text, color, fontSize = "20px") {
      const label = this.acquirePooled(
        this.popupPool,
        _ActionScene.FX_POPUP_CAP,
        () => this.add.text(0, 0, "", {
          fontFamily: "'VarelaRound', 'Hiragino Maru Gothic ProN', 'IPAPGothic', sans-serif",
          fontSize: "20px",
          fontStyle: "bold",
          color: "#ffffff",
          stroke: "#3b210d",
          strokeThickness: 5
        }).setOrigin(0.5).setDepth(60).setActive(false).setVisible(false)
      );
      if (!label) return;
      label.setPosition(x, y);
      label.setText(text);
      label.setColor(color);
      label.setFontSize(fontSize);
      label.setAlpha(1);
      this.tweens.add({
        targets: label,
        y: y - 42,
        alpha: 0,
        duration: 680,
        ease: "Quad.easeOut",
        onComplete: () => this.releasePooled(label)
      });
    }
    spawnSparks(x, y, color, count, power) {
      for (let i = 0; i < count; i++) {
        const dot = this.acquirePooled(
          this.sparkPool,
          _ActionScene.FX_SPARK_CAP,
          () => this.add.circle(0, 0, 3, 16777215).setDepth(55).setActive(false).setVisible(false)
        );
        if (!dot) return;
        const ang = Math.random() * Math.PI * 2;
        const sp = power * (0.4 + Math.random() * 0.8);
        dot.setPosition(x, y);
        dot.setFillStyle(color, 1);
        dot.setRadius(phaser_shim_default.Math.Between(2, 4));
        dot.setAlpha(1);
        dot.setScale(1);
        this.tweens.add({
          targets: dot,
          x: x + Math.cos(ang) * sp * 0.45,
          y: y + Math.sin(ang) * sp * 0.45 + 26,
          alpha: 0,
          scale: 0.3,
          duration: phaser_shim_default.Math.Between(220, 420),
          ease: "Quad.easeOut",
          onComplete: () => this.releasePooled(dot)
        });
      }
    }
    spawnRing(x, y, color) {
      const ring = this.acquirePooled(
        this.ringPool,
        _ActionScene.FX_RING_CAP,
        () => this.add.circle(0, 0, 10, 16777215, 0).setDepth(54).setActive(false).setVisible(false)
      );
      if (!ring) return;
      ring.setPosition(x, y);
      ring.setRadius(10);
      ring.setFillStyle(color, 0);
      ring.setStrokeStyle(4, color, 0.9);
      ring.setAlpha(1);
      this.tweens.add({
        targets: ring,
        radius: 46,
        alpha: 0,
        duration: 320,
        ease: "Quad.easeOut",
        onComplete: () => this.releasePooled(ring)
      });
    }
    spawnStreaks(x, y, dir) {
      for (let i = 0; i < 6; i++) {
        const streak = this.acquirePooled(
          this.streakPool,
          _ActionScene.FX_STREAK_CAP,
          () => this.add.rectangle(0, 0, 22, 4, 16478597).setDepth(54).setActive(false).setVisible(false)
        );
        if (!streak) return;
        streak.setPosition(x, y + phaser_shim_default.Math.Between(-26, 10));
        streak.setScale(phaser_shim_default.Math.FloatBetween(1, 2), 1);
        streak.setAlpha(1);
        this.tweens.add({
          targets: streak,
          x: x + dir * phaser_shim_default.Math.Between(40, 90),
          alpha: 0,
          duration: 260,
          ease: "Quad.easeOut",
          onComplete: () => this.releasePooled(streak)
        });
      }
    }
    spawnSlashArc(x, y, scale, tint) {
      const arc = this.acquirePooled(
        this.arcPool,
        _ActionScene.FX_ARC_CAP,
        () => this.add.image(0, 0, "slash_arc").setDepth(58).setActive(false).setVisible(false)
      );
      if (!arc) return;
      arc.setPosition(x, y);
      arc.setTint(tint);
      arc.setFlipX(this.facing < 0);
      arc.setScale(scale * 0.6);
      arc.setAngle(this.facing * -14);
      arc.setAlpha(1);
      this.tweens.add({
        targets: arc,
        scaleX: scale,
        scaleY: scale,
        alpha: 0,
        angle: this.facing * 18,
        duration: 170,
        ease: "Quad.easeOut",
        onComplete: () => this.releasePooled(arc)
      });
    }
    // Shared afterimage/ghost (hero dash, boss charge, boss warp) —
    // one pool, texture swapped per use.
    spawnGhostImage(textureKey, x, y, opts) {
      const ghost = this.acquirePooled(
        this.ghostPool,
        _ActionScene.FX_GHOST_CAP,
        () => this.add.image(0, 0, textureKey).setActive(false).setVisible(false)
      );
      if (!ghost) return;
      ghost.setTexture(textureKey);
      ghost.setPosition(x, y);
      ghost.setOrigin(opts.originX, opts.originY);
      ghost.setScale(opts.scale);
      ghost.setFlipX(opts.flipX);
      ghost.setTint(opts.tint);
      ghost.setAlpha(opts.alpha);
      ghost.setDepth(opts.depth);
      this.tweens.add({
        targets: ghost,
        alpha: 0,
        duration: opts.duration,
        onComplete: () => this.releasePooled(ghost)
      });
    }
    spawnAfterimage() {
      this.spawnGhostImage(this.player.texture.key, this.player.x, this.player.y, {
        originX: 0.5,
        originY: 1,
        scale: 0.3,
        flipX: this.facing < 0,
        tint: 16478597,
        alpha: 0.5,
        depth: 9,
        duration: 240
      });
    }
    // ---- Cut-in for special moves (round 8 banner -> round 14) ----
    // Built once per battle; showing it only re-textures the portrait,
    // swaps two text strings and replays a tween on the same container.
    buildCutin() {
      const backdrop = this.add.rectangle(0, 0, 100, 100, 656914, 0.78);
      const portrait = this.add.image(0, -56, "hero_teen");
      const charText = this.add.text(0, 96, "", {
        fontFamily: "'VarelaRound', 'Hiragino Maru Gothic ProN', sans-serif",
        fontSize: "19px",
        fontStyle: "bold",
        color: "#ffd166"
      }).setOrigin(0.5, 0.5);
      const moveText = this.add.text(0, 148, "", {
        fontFamily: "'VarelaRound', 'Hiragino Maru Gothic ProN', sans-serif",
        fontSize: "54px",
        fontStyle: "bold",
        color: "#ffffff",
        stroke: "#3b210d",
        strokeThickness: 8
      }).setOrigin(0.5, 0.5);
      const box = this.add.container(0, 0, [backdrop, portrait, charText, moveText]).setDepth(70).setVisible(false);
      this.cutinBox = box;
      this.cutinBackdrop = backdrop;
      this.cutinPortrait = portrait;
      this.cutinCharText = charText;
      this.cutinMoveText = moveText;
    }
    setCutinEnabled(on) {
      this.cutinOn = on;
      if (!on) {
        if (this.cutinFrozen) this.endCutinFreeze();
        if (this.cutinBox) {
          this.tweens.killTweensOf(this.cutinBox);
          this.cutinBox.setVisible(false);
        }
      }
    }
    /** End the cut-in freeze: hide the overlay and resume the world
     *  (unless the player has the battle paused himself). */
    endCutinFreeze() {
      this.cutinFrozen = false;
      this.cutinFreezeLeft = 0;
      if (this.cutinBox) {
        this.tweens.killTweensOf(this.cutinBox);
        this.cutinBox.setVisible(false);
      }
      this.physics.world.isPaused = this.paused;
    }
    /** Special-move presentation. Cut-ins ON (round 14 spec): the
     *  battle FREEZES — physics world paused and update() held — while
     *  a dim backdrop, the character's LARGE portrait and the move's
     *  name are shown for ~1.15 real seconds; then the battle resumes.
     *  OFF: the move name appears as a plain popup, no freeze (the
     *  round-8 behaviour the user asked to keep for OFF). Rate-limited
     *  per side so cut-ins cannot stack up. Never fires in training. */
    showCutin(who, moveName) {
      if (this.trainExternalDrive || this.finished) return;
      const now = this.runtime.timeSec;
      if (now - this.lastCutinAt < (who === "boss" ? 7 : 5)) return;
      this.lastCutinAt = now;
      if (!this.cutinOn) {
        if (who === "hero") {
          this.spawnPopup(this.player.x, this.player.y - 150, moveName, "#ffd166", "26px");
        } else if (this.bossSprite) {
          this.spawnPopup(
            this.viewClampedX(this.bossSprite.x),
            this.bossSprite.y - (this.boss?.centerOffY ?? 100) - 170,
            moveName,
            "#f87171",
            "26px"
          );
        }
        return;
      }
      const box = this.cutinBox;
      const portrait = this.cutinPortrait;
      const backdrop = this.cutinBackdrop;
      if (!box || !portrait || !backdrop || !this.cutinCharText || !this.cutinMoveText) return;
      const wv = this.cameras.main.worldView;
      backdrop.setSize(wv.width * 1.3, wv.height * 1.3);
      const portraitSize = Math.max(150, Math.min(300, wv.width * 0.44));
      portrait.setDisplaySize(portraitSize, portraitSize);
      portrait.setY(-portraitSize * 0.32);
      this.cutinCharText.setY(portraitSize * 0.28 + 26);
      this.cutinMoveText.setY(portraitSize * 0.28 + 82);
      this.cutinMoveText.setFontSize(Math.max(34, Math.min(62, Math.round(wv.width * 0.085))));
      if (who === "hero") {
        portrait.setTexture(`hero_teen${this.ageSuffix()}`);
        portrait.clearTint();
        portrait.setFlipX(false);
        this.cutinCharText.setText(this.hero.name);
        this.cutinCharText.setColor("#ffd166");
      } else {
        const boss = this.boss;
        if (!boss || !this.bossSprite) return;
        portrait.setTexture(this.bossSprite.texture.key);
        portrait.setTint(boss.def.tint);
        portrait.setFlipX(true);
        this.cutinCharText.setText(boss.def.name);
        this.cutinCharText.setColor("#fca5a5");
      }
      this.cutinMoveText.setText(moveName);
      this.cutinFrozen = true;
      this.cutinFreezeLeft = _ActionScene.CUTIN_FREEZE_SEC;
      this.physics.world.isPaused = true;
      box.setPosition(wv.centerX, wv.centerY);
      this.tweens.killTweensOf(box);
      box.setVisible(true);
      box.setAlpha(1);
      box.setScale(0.92);
      this.tweens.add({
        targets: box,
        scale: 1,
        duration: 140,
        ease: "Back.easeOut"
      });
      audio.playSfx("jackpot", 0.35);
    }
    announceMove(key, text, color) {
      if (this.announcedMoves.has(key)) return;
      this.announcedMoves.add(key);
      this.spawnPopup(this.player.x, this.player.y - 130, text, color, "24px");
    }
    // ================= Adaptive AI =================
    bossAlive() {
      return !!this.boss && !!this.bossSprite && this.bossSprite.active && this.boss.hp > 0;
    }
    buildPercept() {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite || !this.bossAlive()) return null;
      const pBody = this.player.body;
      const distX = Math.abs(sprite.x - this.player.x);
      return {
        stats: { ...this.battleStats },
        hpFrac: this.runtime.hp / Math.max(1, this.runtime.maxHp),
        abilities: [...this.hero.abilities],
        onGround: pBody.blocked.down || pBody.touching.down,
        targetKind: boss.kind,
        targetDistX: distX,
        targetDistY: sprite.y - boss.centerOffY - (this.player.y - 60),
        targetHpFrac: boss.hp / Math.max(1, boss.maxHp),
        targetMaxHp: boss.maxHp,
        targetSpeed: boss.speed,
        enemiesNear: distX < 170 ? 1 : 0,
        enemiesAlive: 1,
        enemiesRemaining: 1,
        secondsSinceHurt: this.runtime.timeSec - this.lastHurtAt,
        boosterAvailable: this.boosters.countActive(true) > 0,
        projectileReady: this.projectileCd <= 0,
        dashReady: this.dashCd <= 0,
        chargeReady: this.chargeCd <= 0,
        waveReady: this.waveCd <= 0,
        bossStage: this.stageIndex,
        bossThreat: this.bossThreatOf(),
        bossRecovering: boss.state === "recover"
      };
    }
    // What the boss is threatening right now, in the vocabulary the RL
    // policy was trained on (slotLogic BossThreat).
    bossThreatOf() {
      const boss = this.boss;
      if (!boss) return "none";
      switch (boss.state) {
        case "swipeTele":
          return "swipe";
        case "chargeTele":
        case "charge":
          return "charge";
        case "jumpSlam":
          return "slam";
        case "barrage":
          return "barrage";
        case "counterStance":
        case "counterStrike":
          return "counter";
        case "warpOut":
        case "warpIn":
        case "summonCast":
          return "special";
        default:
          return "none";
      }
    }
    // The situation the boss brain reads before choosing its next
    // pattern (chooseBossAction). Behaviour rates come from the
    // trailing-6s log, defined exactly as in the RL training env.
    bossSituation() {
      const boss = this.boss;
      const sprite = this.bossSprite;
      const now = this.runtime.timeSec;
      const cut = now - 6;
      while (this.behaviorLog.length && this.behaviorLog[0].t < cut) this.behaviorLog.shift();
      let jumps = 0;
      let attacks = 0;
      let retreats = 0;
      let farSamples = 0;
      for (const e of this.behaviorLog) {
        if (e.kind === "jump") jumps++;
        else if (e.kind === "attack") attacks++;
        else if (e.kind === "retreat") retreats++;
        if (e.dist > 320) farSamples++;
      }
      const n = Math.max(1, this.behaviorLog.length);
      const clamp01 = (v) => Math.min(1, Math.max(0, v));
      const pBody = this.player.body;
      return {
        phase: boss.phase,
        distX: Math.abs(sprite.x - this.player.x),
        heroAirborne: !(pBody.blocked.down || pBody.touching.down),
        heroJumpRate: clamp01(jumps / 5),
        heroKiting: clamp01(0.6 * (farSamples / n) + 0.4 * clamp01(retreats / 8)),
        heroCharging: this.chargePhase > 0,
        heroAttackRate: clamp01(attacks / 9),
        heroHpFrac: this.runtime.hp / Math.max(1, this.runtime.maxHp),
        totemsActive: this.totemList.length,
        sinceWarpSec: now - boss.lastWarpAt,
        sinceSummonSec: now - boss.lastSummonAt
      };
    }
    // Called whenever the hero STARTS an attack move. If the boss is
    // holding its counter stance and the hero commits inside its threat
    // zone, the stance fires — this is the counter boss's whole game.
    noteHeroAttackStart() {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite || boss.state !== "counterStance") return;
      if (Math.abs(sprite.x - this.player.x) <= 320) {
        boss.state = "counterStrike";
        boss.stateT = 0.18;
        sprite.setTint(16777215);
        sprite.anims.resume();
        sprite.setScale(boss.baseScale);
      }
    }
    faceToward(x) {
      if (x === this.player.x) return;
      this.facing = x > this.player.x ? 1 : -1;
      this.player.setFlipX(this.facing < 0);
    }
    maxRunSpeed() {
      return Math.min(540, 225 + this.battleStats.spd * 4.8);
    }
    jumpVelocity() {
      return -(515 + this.battleStats.jmp * 6.4);
    }
    // Centre-to-centre distance at which the hero stops advancing:
    // the two physics bodies just touching, plus a readable gap. The
    // melee hit check reaches 62+130 = 192px ahead of the hero, so
    // standing off here never whiffs the combo.
    standoffDistance() {
      const kind = this.boss?.kind ?? "slime";
      const bossHalf = kind === "knight" ? 82 : kind === "bat" ? 63 : 62;
      return bossHalf + 18 + 34;
    }
    // Watchdog/unstick recovery: put the hero back on the arena floor
    // at standoff range from the boss (on the arena-centre side), with
    // a brief invulnerability window so the reset itself never costs
    // HP. Shared by the positional unstick and both round-7 watchdogs.
    repositionHeroNearBoss() {
      const body = this.player.body;
      const bossX = this.bossSprite?.x ?? ARENA_WIDTH / 2;
      const side = bossX <= ARENA_WIDTH / 2 ? 1 : -1;
      const x = phaser_shim_default.Math.Clamp(bossX + side * (this.standoffDistance() + 30), 60, ARENA_WIDTH - 60);
      this.player.setPosition(x, GROUND_Y - 12);
      body.setVelocity(0, 0);
      this.invulnTimer = Math.max(this.invulnTimer, 0.8);
      this.anchorPos = { x: this.player.x, y: this.player.y };
      this.anchorTime = this.runtime.timeSec;
    }
    // Centre distance below which the two bodies actually overlap.
    overlapDistance() {
      return this.standoffDistance() - 34;
    }
    // ================= Reflex layer (hit-and-run + evasion) =================
    // Recomputed every frame from the boss's LIVE state — the same
    // telegraphs the player reads (charge line, slam landing marker,
    // stance pose, barrage stream). While a mode is active,
    // executeEvasion drives the body instead of the policy's action.
    // The layer stands down in two cases: manual play (the player IS
    // the reflexes) and forced-action training (the learner must see
    // the raw policy's consequences). Shipped-policy measurement runs
    // unforced, so it measures WITH the layer — exactly as the real
    // game plays.
    reflexActive() {
      return this.autoPlay && !this.trainForcedAction && !this.finished && this.bossAlive() && !!this.boss && !!this.bossSprite;
    }
    startDisengage() {
      if (this.disengaged) return;
      this.disengaged = true;
      this.disengageStart = this.runtime.timeSec;
      this.disengageSawPattern = false;
      this.disengageCount += 1;
    }
    updateReflex(dt) {
      if (!this.reflexActive()) {
        this.evadeMode = "none";
        return;
      }
      const boss = this.boss;
      const sprite = this.bossSprite;
      const now = this.runtime.timeSec;
      const distX = Math.abs(sprite.x - this.player.x);
      const ev = HERO_EVASION[bossArchetype(this.stageIndex).id];
      const prev = this.evadeMode;
      const pBody = this.player.body;
      const onGround = pBody.blocked.down || pBody.touching.down;
      const slamLandX = this.slamMarker && this.slamMarker.visible ? this.slamMarker.x : sprite.x;
      if (this.chargePhase > 0) {
        const abandon = boss.state === "counterStance" || boss.state === "swipeTele" && distX < 270 && boss.stateT <= this.chargePhase + 0.05 || boss.state === "jumpSlam" && Math.abs(this.player.x - slamLandX) < 160;
        if (abandon) {
          this.chargePhase = 0;
          this.player.clearTint();
        }
      }
      if (!this.disengaged && this.engageHits >= ev.burstHits) this.startDisengage();
      if (!this.disengaged) {
        if (distX < 200) {
          if (this.engageStartAt < 0) this.engageStartAt = now;
          else if (now - this.engageStartAt > ev.engageMaxSec) this.startDisengage();
        } else if (distX > 260) {
          this.engageStartAt = -1;
        }
      } else {
        this.engageStartAt = -1;
      }
      if (boss.state === "chase" && distX < 125 && this.attackTimer <= 0) {
        this.closeContactSec += dt;
        if (this.closeContactSec > 0.45) this.startDisengage();
      } else {
        this.closeContactSec = 0;
      }
      if (this.disengaged) {
        if (boss.state !== "chase") this.disengageSawPattern = true;
        const outSec = now - this.disengageStart;
        if (boss.state === "recover" || boss.state === "summonCast" || boss.state === "warpIn") {
          this.disengaged = false;
          this.engageHits = 0;
        } else if (boss.state === "chase" && (this.disengageSawPattern && outSec > 0.55 || outSec > 1.7)) {
          this.disengaged = false;
          this.engageHits = 0;
        }
      }
      let mode = "none";
      if (boss.state === "counterStance") {
        mode = distX < ev.safeDist + 35 ? "flee" : "holdOut";
      } else if (boss.state === "swipeTele") {
        mode = "flee";
      } else if (boss.state === "chargeTele" || boss.state === "charge") {
        if (boss.kind === "bat") {
          mode = "flee";
        } else if (distX < 580 || prev === "chargeJump") {
          mode = "chargeJump";
        }
      } else if (boss.state === "jumpSlam" && !boss.slammed) {
        this.evadeLandX = slamLandX;
        if (Math.abs(this.player.x - slamLandX) < 260 || prev === "slamOut") mode = "slamOut";
      } else if (boss.state === "barrage") {
        mode = "barrageMove";
      }
      if (mode === "none" && this.disengaged && boss.state !== "recover") {
        mode = distX < ev.safeDist - 10 || prev === "flee" && distX < ev.safeDist + 25 ? "flee" : "holdOut";
      }
      if (mode === "none") {
        if (prev === "boltDodge" && !onGround) {
          mode = "boltDodge";
        } else if (onGround) {
          for (const obj of this.bossBolts.getChildren()) {
            const bolt = obj;
            if (!bolt.active) continue;
            const bBody = bolt.body;
            if (!bBody) continue;
            const vx = bBody.velocity.x;
            const dxB = this.player.x - bolt.x;
            if (Math.abs(vx) > 60 && Math.sign(vx) === Math.sign(dxB) && Math.abs(dxB) < ev.boltReactDist && Math.abs(bolt.y - (this.player.y - 55)) < 85) {
              mode = "boltDodge";
              break;
            }
          }
        }
      }
      if (mode !== prev) {
        this.evadeMode = mode;
        this.evadeJumped = false;
        if (mode === "barrageMove") this.evadeStrafeDir = this.player.x >= sprite.x ? 1 : -1;
        if (mode !== "none") this.evadeCounts[mode] = (this.evadeCounts[mode] ?? 0) + 1;
      }
    }
    // Drive the body for one frame under the active evasion mode.
    executeEvasion(dt) {
      const body = this.player.body;
      const sprite = this.bossSprite;
      if (!sprite || !this.boss) {
        body.setVelocityX(body.velocity.x * 0.7);
        return;
      }
      const onGround = body.blocked.down || body.touching.down;
      const maxRun = this.maxRunSpeed();
      const distX = Math.abs(sprite.x - this.player.x);
      const away = this.player.x >= sprite.x ? 1 : -1;
      const ev = HERO_EVASION[bossArchetype(this.stageIndex).id];
      this.faceToward(sprite.x);
      switch (this.evadeMode) {
        case "flee": {
          body.setVelocityX(away * maxRun);
          break;
        }
        case "chargeJump": {
          if (this.boss.state === "charge") {
            if (onGround && !this.evadeJumped) {
              body.setVelocityY(this.jumpVelocity());
              this.evadeJumped = true;
              this.jumpsUsed = 1;
              body.setVelocityX(away * maxRun * 0.25);
              audio.playSfx("jump", 0.35);
            } else if (!onGround) {
              body.setVelocityX(this.boss.chargeDir * maxRun * 0.3);
            } else {
              body.setVelocityX(0);
            }
          } else {
            body.setVelocityX(away * maxRun * 0.45);
          }
          break;
        }
        case "slamOut": {
          const fromLand = this.player.x >= this.evadeLandX ? 1 : -1;
          if (onGround && Math.abs(this.player.x - this.evadeLandX) < 95 && !this.evadeJumped) {
            body.setVelocityY(this.jumpVelocity());
            this.evadeJumped = true;
            this.jumpsUsed = 1;
            body.setVelocityX(fromLand * maxRun * 0.4);
            audio.playSfx("jump", 0.35);
          } else {
            body.setVelocityX(fromLand * maxRun);
          }
          break;
        }
        case "barrageMove": {
          const [bandNear, bandFar] = ev.barrageBand;
          if (body.blocked.left) this.evadeStrafeDir = 1;
          if (body.blocked.right) this.evadeStrafeDir = -1;
          if (distX < bandNear) body.setVelocityX(away * maxRun * 0.9);
          else if (distX > bandFar) body.setVelocityX(-away * maxRun * 0.9);
          else body.setVelocityX(this.evadeStrafeDir * maxRun * 0.55);
          break;
        }
        case "boltDodge": {
          if (onGround && !this.evadeJumped) {
            body.setVelocityY(this.jumpVelocity());
            this.evadeJumped = true;
            this.jumpsUsed = 1;
            audio.playSfx("jump", 0.3);
          }
          body.setVelocityX(away * maxRun * 0.4);
          break;
        }
        case "holdOut": {
          if (this.boss.state === "counterStance" && distX >= ev.safeDist + 30) {
            body.setVelocityX(0);
          } else if (distX < ev.safeDist - 20) {
            body.setVelocityX(away * maxRun * 0.85);
          } else if (distX > ev.safeDist + 120) {
            body.setVelocityX(-away * maxRun * 0.6);
          } else {
            body.setVelocityX(Math.sin(this.runtime.timeSec * 1.9) * maxRun * 0.22);
            if (this.projectileCd <= 0 && distX >= 150 && distX <= 560 && this.boss.state !== "counterStance") {
              this.fireProjectile();
            }
          }
          break;
        }
        default:
          break;
      }
    }
    // Execute the currently chosen AI action for one frame.
    executeAiAction(dt) {
      const body = this.player.body;
      const onGround = body.blocked.down || body.touching.down;
      const maxRun = this.maxRunSpeed();
      const target = this.bossAlive() ? this.bossSprite : null;
      if (this.chargePhase > 0) {
        body.setVelocityX(0);
        this.chargePhase -= dt;
        if (Math.random() < 0.5) {
          const ang = Math.random() * Math.PI * 2;
          const dot = this.acquirePooled(
            this.sparkPool,
            _ActionScene.FX_SPARK_CAP,
            () => this.add.circle(0, 0, 3, 16777215).setDepth(55).setActive(false).setVisible(false)
          );
          if (dot) {
            dot.setPosition(this.player.x + Math.cos(ang) * 52, this.player.y - 50 + Math.sin(ang) * 40);
            dot.setFillStyle(16436245, 1);
            dot.setRadius(3);
            dot.setAlpha(1);
            dot.setScale(1);
            dot.setDepth(56);
            this.tweens.add({
              targets: dot,
              x: this.player.x,
              y: this.player.y - 50,
              alpha: 0.2,
              duration: 180,
              onComplete: () => this.releasePooled(dot)
            });
          }
        }
        this.player.setTint(16774064);
        if (this.chargePhase <= 0) {
          this.player.clearTint();
          this.releaseCharged();
        }
        return;
      }
      if (this.lungeTimer > 0) {
        body.setVelocityX(this.facing * maxRun * 2.1);
        if (Math.random() < 0.75) this.spawnAfterimage();
        return;
      }
      if (this.stepBackTimer > 0 && target) {
        const away = this.player.x >= target.x ? 1 : -1;
        body.setVelocityX(away * maxRun * 0.8);
        return;
      }
      if (this.evadeMode !== "none") {
        this.executeEvasion(dt);
        return;
      }
      if (!target || !this.boss) {
        body.setVelocityX(body.velocity.x * 0.7);
        return;
      }
      const dx = target.x - this.player.x;
      const distX = Math.abs(dx);
      this.faceToward(target.x);
      const stand = this.standoffDistance();
      switch (this.aiAction) {
        case "approach": {
          if (distX > stand) body.setVelocityX(Math.sign(dx) * maxRun);
          else body.setVelocityX(0);
          break;
        }
        case "retreat": {
          body.setVelocityX(-Math.sign(dx) * maxRun * 0.92);
          if (this.projectileCd <= 0 && distX > 150) this.fireProjectile();
          break;
        }
        case "melee": {
          if (distX > stand) {
            body.setVelocityX(Math.sign(dx) * maxRun);
          } else {
            body.setVelocityX(0);
            if (this.attackCooldown <= 0) this.performComboAttack();
          }
          break;
        }
        case "projectile": {
          if (distX < 170) body.setVelocityX(-Math.sign(dx) * maxRun * 0.7);
          else if (distX > 560) body.setVelocityX(Math.sign(dx) * maxRun);
          else body.setVelocityX(0);
          if (this.projectileCd <= 0 && distX >= 130) this.fireProjectile();
          break;
        }
        case "jumpAttack": {
          if (onGround && this.jumpsUsed === 0) {
            body.setVelocityY(this.jumpVelocity());
            body.setVelocityX(Math.sign(dx) * maxRun * 0.85);
            this.jumpsUsed = 1;
            this.airSlashUsed = false;
            audio.playSfx("jump", 0.4);
          } else if (!onGround) {
            body.setVelocityX(Math.sign(dx) * maxRun * 0.85);
            const bossCenterY = target.y - this.boss.centerOffY;
            const nearTarget = distX < 150 && Math.abs(bossCenterY - (this.player.y - 60)) < 170;
            if (nearTarget && !this.airSlashUsed) {
              this.airSlashUsed = true;
              this.performAirSlash();
            }
          }
          break;
        }
        case "dashAttack": {
          if (this.dashCd <= 0 && distX > stand) {
            this.startDashAttack();
          } else if (distX > stand) {
            body.setVelocityX(Math.sign(dx) * maxRun);
          } else {
            body.setVelocityX(0);
            if (this.attackCooldown <= 0) this.performComboAttack();
          }
          break;
        }
        case "charged": {
          if (distX > 190) {
            body.setVelocityX(Math.sign(dx) * maxRun);
          } else {
            body.setVelocityX(0);
            if (this.chargeCd <= 0) {
              this.noteHeroAttackStart();
              this.chargePhase = 0.55;
              this.chargeCd = 5;
              audio.playSfx("booster", 0.35);
              if (this.boss.hp / this.boss.maxHp <= 0.4) this.announceMove("charged", "\u6E9C\u3081\u65AC\u308A\uFF01", "#facc15");
            }
          }
          break;
        }
        case "wave": {
          if (distX > 540) body.setVelocityX(Math.sign(dx) * maxRun);
          else body.setVelocityX(0);
          if (this.waveCd <= 0 && distX <= 540) this.fireWave();
          break;
        }
        case "seekBooster": {
          let bestB = null;
          let bestD = Infinity;
          for (const obj of this.boosters.getChildren()) {
            const b = obj;
            if (!b.active) continue;
            const dd = Math.abs(b.x - this.player.x);
            if (dd < bestD) {
              bestD = dd;
              bestB = b;
            }
          }
          if (!bestB) {
            this.aiAction = "approach";
            break;
          }
          const bdx = bestB.x - this.player.x;
          if (Math.abs(bdx) > 30) body.setVelocityX(Math.sign(bdx) * maxRun);
          else body.setVelocityX(0);
          break;
        }
      }
    }
    performComboAttack() {
      this.noteHeroAttackStart();
      const steps = ["melee1", "melee2", "melee3"];
      const move = steps[this.comboStep % 3];
      this.comboStep = (this.comboStep + 1) % 3;
      this.comboResetTimer = 1.15;
      const spdBonus = Math.min(0.14, this.battleStats.spd * 2e-3);
      this.attackTimer = 0.36;
      this.attackCooldown = Math.max(0.2, (move === "melee3" ? 0.52 : 0.4) - spdBonus);
      this.attackHitSet.clear();
      audio.playSfx("attack", move === "melee3" ? 0.65 : 0.5);
      this.player.setTexture(`hero_teen_attack${this.ageSuffix()}`);
      this.player.anims.timeScale = this.speedMultiplier;
      this.player.play(`hero_attack${this.ageSuffix()}`, true);
      this.spawnSlashArc(
        this.player.x + this.facing * 62,
        this.player.y - 52,
        move === "melee3" ? 1.25 : 0.95,
        MOVE_TINT[move]
      );
      this.currentMeleeMove = move;
      if (move === "melee3" && this.battleStats.spd >= this.battleStats.atk) {
        this.stepBackTimer = 0.32;
      }
    }
    performAirSlash() {
      this.noteHeroAttackStart();
      const spdBonus = Math.min(0.14, this.battleStats.spd * 2e-3);
      this.attackTimer = 0.32;
      this.attackCooldown = Math.max(0.22, 0.42 - spdBonus);
      this.attackHitSet.clear();
      audio.playSfx("attack", 0.55);
      this.player.setTexture(`hero_teen_attack${this.ageSuffix()}`);
      this.player.anims.timeScale = this.speedMultiplier;
      this.player.play(`hero_attack${this.ageSuffix()}`, true);
      this.spawnSlashArc(this.player.x + this.facing * 56, this.player.y - 52, 1.05, MOVE_TINT.jumpAttack);
      this.currentMeleeMove = "jumpAttack";
      const body = this.player.body;
      if (body.velocity.y > 60) body.setVelocityY(40);
    }
    startDashAttack() {
      if (!this.bossSprite) return;
      this.noteHeroAttackStart();
      this.faceToward(this.bossSprite.x);
      this.lungeTimer = 0.22;
      this.dashCd = 2.2;
      this.lungeHitSet.clear();
      audio.playSfx("dash", 0.55);
      if (this.hero.abilities.includes("invincibleDash")) {
        this.invulnTimer = Math.max(this.invulnTimer, 0.3);
        if (this.boss && this.boss.hp / this.boss.maxHp <= 0.4) {
          this.announceMove("dash", "\u7121\u6575\u30C0\u30C3\u30B7\u30E5\uFF01", "#fb7185");
        }
      }
    }
    releaseCharged() {
      this.showCutin("hero", "\u6E3E\u8EAB\u306E\u6E9C\u3081\u65AC\u308A");
      audio.playSfx("attack", 0.8);
      this.attackTimer = 0.4;
      this.attackHitSet.clear();
      this.player.setTexture(`hero_teen_attack${this.ageSuffix()}`);
      this.player.anims.timeScale = this.speedMultiplier;
      this.player.play(`hero_attack${this.ageSuffix()}`, true);
      this.spawnSlashArc(this.player.x + this.facing * 95, this.player.y - 55, 2.3, MOVE_TINT.charged);
      this.cameras.main.shake(200, 9e-3);
      if (!this.flashRect) {
        this.flashRect = this.add.rectangle(0, 0, 420, 300, 16777215, 0).setDepth(57).setVisible(false);
      }
      const flash = this.flashRect;
      this.tweens.killTweensOf(flash);
      flash.setPosition(this.player.x, this.player.y - 60);
      flash.setAlpha(0.32);
      flash.setVisible(true);
      this.tweens.add({
        targets: flash,
        alpha: 0,
        duration: 220,
        onComplete: () => flash.setVisible(false)
      });
      if (this.bossAlive() && this.bossSprite) {
        const dx = (this.bossSprite.x - this.player.x) * this.facing;
        if (dx > -40 && dx < 250 && Math.abs(this.bossSprite.y - this.boss.centerOffY - this.player.y) < 190) {
          const { dmg } = this.computeDamage(MOVE_FACTOR.charged, "charged");
          this.damageBoss(dmg, "charged");
        }
      }
    }
    fireProjectile() {
      const target = this.bossSprite;
      if (!target || !this.boss) return;
      this.noteHeroAttackStart();
      this.projectileCd = 0.95;
      this.faceToward(target.x);
      audio.playSfx("attack", 0.35);
      const bolt = this.bolts.create(
        this.player.x + this.facing * 40,
        this.player.y - 56,
        "hero_bolt"
      );
      bolt.setDepth(12).setScale(0.9);
      const bBody = bolt.body;
      const ty = target.y - this.boss.centerOffY;
      const ang = Math.atan2(ty - bolt.y, target.x - bolt.x);
      const speed = 740;
      bBody.setVelocity(Math.cos(ang) * speed, Math.sin(ang) * speed);
      bolt.setData("trail", 0);
      this.time.delayedCall(1400, () => {
        if (bolt.active) bolt.destroy();
      });
    }
    fireWave() {
      const target = this.bossSprite;
      if (!target) return;
      this.noteHeroAttackStart();
      this.waveCd = 3.5;
      this.faceToward(target.x);
      audio.playSfx("attack", 0.6);
      const wave = this.waves.create(
        this.player.x + this.facing * 46,
        this.player.y - 48,
        "slash_wave"
      );
      wave.setDepth(12).setFlipX(this.facing < 0).setScale(1.35);
      wave.setTint(16769126);
      const wBody = wave.body;
      wBody.setVelocityX(this.facing * 660);
      wBody.setSize(48, 48);
      if (this.boss && this.boss.hp / this.boss.maxHp <= 0.4) {
        this.announceMove("wave", "\u8CAB\u901A\u30BD\u30FC\u30C9\u6CE2\uFF01", "#facc15");
      }
      this.time.delayedCall(700, () => {
        if (wave.active) wave.destroy();
      });
    }
    // ================= Boss pattern machine =================
    // The boss never just walks at the hero and never runs a fixed
    // rotation: patterns are picked by slotLogic's chooseBossAction
    // from the live situation (distance, hero behaviour, phase, field)
    // weighted by the boss's archetype (power / aerial / counter /
    // rush / zoning / summoner / berserker / trickster / final).
    // Phase unlocks and cooldown pressure live in BOSS_ARCHETYPES.
    // Past the regulated pace the boss enrages: faster patterns.
    paceLimitSec() {
      return hitsAllowedForStage(this.stageIndex) / 1.85 + 6;
    }
    // The boss brain (round 5): patterns are chosen by slotLogic's
    // chooseBossAction — a CONDITION-REACTIVE selector, not a rotation.
    // It reads the situation (distance, the hero's recent behaviour,
    // phase, field state) and weights each pattern by the boss's
    // archetype, so the same situation draws different answers from
    // different bosses. Timings and damage match the RL training env.
    updateBoss(dt) {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite || !sprite.active) return;
      const body = sprite.body;
      const dx = this.player.x - sprite.x;
      const distX = Math.abs(dx);
      const dir = dx >= 0 ? 1 : -1;
      const arch = bossArchetype(this.stageIndex);
      const phaseSpeed = boss.phase === 3 ? 1.15 : 1;
      const speed = boss.speed * phaseSpeed * (boss.enraged ? 1.15 : 1);
      if (boss.hurtTimer > 0) {
        boss.hurtTimer -= dt;
        if (boss.hurtTimer <= 0) {
          sprite.clearTint().setTintMode(phaser_shim_default.TintModes.MULTIPLY);
          sprite.setTint(boss.def.tint);
          if (boss.enraged) sprite.setTint(16752010);
        }
      }
      if (!boss.enraged && this.runtime.timeSec > this.paceLimitSec()) {
        boss.enraged = true;
        this.spawnPopup(sprite.x, sprite.y - boss.centerOffY - 170, `${boss.def.name}\u304C\u6012\u308A\u72C2\u3063\u305F\uFF01`, "#f87171", "23px");
        audio.playSfx("enemy_pop", 0.6);
      }
      boss.cooldown -= dt;
      boss.stateT -= dt;
      this.updateTotems(dt);
      const restoreTint = () => {
        sprite.clearTint().setTintMode(phaser_shim_default.TintModes.MULTIPLY);
        sprite.setTint(boss.enraged ? 16752010 : boss.def.tint);
      };
      const startPattern = (pattern) => {
        this.aiStats.patterns[pattern] = (this.aiStats.patterns[pattern] ?? 0) + 1;
        boss.cooldown = (1.15 + Math.random() * 0.5) * bossCooldownMul(this.stageIndex, boss.phase) * (boss.enraged ? 0.65 : 1);
        const tele = arch.teleMul;
        switch (pattern) {
          case "swipe":
            if (distX <= 230) {
              boss.state = "swipeTele";
              boss.stateT = 0.35 * tele;
              sprite.setTint(16777215);
            } else {
              boss.state = "chase";
            }
            break;
          case "charge":
            if (distX < 210) {
              if (distX <= 230) {
                boss.state = "swipeTele";
                boss.stateT = 0.35 * tele;
                sprite.setTint(16777215);
              } else {
                boss.state = "chase";
              }
              break;
            }
            boss.state = "chargeTele";
            boss.stateT = CHARGE_TELE_BASE_SEC * tele;
            boss.chargeDir = dir;
            sprite.setTint(16777215);
            this.spawnPopup(
              this.viewClampedX(sprite.x),
              sprite.y - boss.centerOffY - 150,
              "\u7A81\u9032\u4E88\u544A\uFF01",
              "#f87171",
              "24px"
            );
            break;
          case "jumpSlam":
            boss.state = "jumpSlam";
            boss.stateT = 1.6;
            boss.slammed = false;
            this.showCutin("boss", "\u843D\u4E0B\u653B\u6483");
            if (boss.kind === "bat") {
              const ang = Math.atan2(this.player.y - 40 - sprite.y, this.player.x - sprite.x);
              body.setVelocity(Math.cos(ang) * 520, Math.sin(ang) * 520);
              this.slamMarker?.setPosition(this.player.x, GROUND_Y - 14).setVisible(true);
            } else {
              const vx = phaser_shim_default.Math.Clamp(dx * 1.1, -430, 430);
              body.setVelocity(vx, -950);
              const landX = phaser_shim_default.Math.Clamp(sprite.x + vx * 1.35, 70, ARENA_WIDTH - 70);
              this.slamMarker?.setPosition(landX, GROUND_Y - 14).setVisible(true);
            }
            audio.playSfx("jump", 0.4);
            break;
          case "barrage": {
            boss.state = "barrage";
            this.showCutin("boss", "\u5F3E\u5E55\u30D0\u30E9\u30FC\u30B8");
            boss.barrageLeft = boss.phase === 3 ? 5 : 3;
            boss.barrageT = 0;
            boss.stateT = boss.barrageLeft * 0.17 + 0.35;
            break;
          }
          case "counter":
            boss.state = "counterStance";
            boss.stateT = 1.15 * tele;
            boss.stanceStartedAt = this.runtime.timeSec;
            body.setVelocity(0, 0);
            sprite.setTint(16771496);
            sprite.anims.pause();
            sprite.setScale(boss.baseScale * 1.07);
            this.spawnRing(sprite.x, sprite.y - boss.centerOffY, 16436245);
            this.spawnPopup(
              this.viewClampedX(sprite.x),
              sprite.y - boss.centerOffY - 150,
              "\u69CB\u3048\u305F\u2026\uFF01",
              "#facc15",
              "22px"
            );
            break;
          case "warp":
            boss.state = "warpOut";
            boss.stateT = 0.22;
            body.setVelocity(0, 0);
            body.enable = false;
            this.tweens.add({ targets: sprite, alpha: 0.12, duration: 200 });
            break;
          case "summon":
            boss.state = "summonCast";
            this.showCutin("boss", "\u53EC\u559A");
            boss.stateT = 0.55 * tele;
            body.setVelocity(0, 0);
            sprite.setTint(16777215);
            break;
          default:
            boss.state = "chase";
        }
      };
      switch (boss.state) {
        case "chase": {
          if (boss.kind === "bat") {
            let hoverX = this.player.x + Math.sin(this.runtime.timeSec * 0.8) * 120;
            if (arch.id === "zoning") {
              hoverX = this.player.x + (sprite.x < this.player.x ? -380 : 380);
            }
            const hoverY = this.player.y - 190 + Math.sin(this.runtime.timeSec * 2.6) * 22;
            body.setVelocity(
              phaser_shim_default.Math.Clamp((hoverX - sprite.x) * 2, -speed * 1.5, speed * 1.5),
              phaser_shim_default.Math.Clamp((hoverY - sprite.y) * 2.4, -170, 170)
            );
          } else if (arch.id === "zoning") {
            if (distX < 240) body.setVelocityX(-dir * speed * 0.8);
            else if (distX > 520) body.setVelocityX(dir * speed);
            else body.setVelocityX(0);
          } else if (arch.id === "summoner" && this.totemList.length > 0) {
            body.setVelocityX(distX > 200 ? dir * speed * 0.55 : 0);
          } else if (distX > 130) {
            body.setVelocityX(dir * speed);
          } else {
            body.setVelocityX(0);
          }
          sprite.setFlipX(boss.kind === "bat" ? body.velocity.x < 0 : dx < 0);
          if (boss.cooldown <= 0) {
            startPattern(chooseBossAction(this.stageIndex, this.bossSituation()));
          }
          break;
        }
        case "swipeTele": {
          body.setVelocityX(0);
          if (boss.stateT <= 0) {
            audio.playSfx("attack", 0.6);
            this.spawnSlashArc(sprite.x + dir * 110, sprite.y - boss.centerOffY, 2, 16281969);
            const inFront = (this.player.x - sprite.x) * dir > -30;
            if (inFront && distX < 215 && Math.abs(this.player.y - sprite.y) < 190) {
              this.hurtPlayer(BOSS_CONTACT_DAMAGE, sprite.x, { contact: false });
            }
            boss.state = "recover";
            boss.stateT = 0.45;
            restoreTint();
          }
          break;
        }
        case "chargeTele": {
          body.setVelocityX(0);
          sprite.setScale(boss.baseScale * 0.9);
          if (boss.stateT <= 0) {
            boss.state = "charge";
            boss.stateT = 0.55;
            sprite.setScale(boss.baseScale);
            audio.playSfx("dash", 0.6);
            restoreTint();
          }
          break;
        }
        case "charge": {
          body.setVelocityX(boss.chargeDir * 660);
          if (Math.random() < 0.5) {
            this.spawnSparks(sprite.x - boss.chargeDir * 40, boss.kind === "bat" ? sprite.y - 10 : GROUND_Y - 12, 14078929, 2, 90);
          }
          if (Math.random() < 0.6) {
            this.spawnGhostImage(sprite.texture.key, sprite.x, sprite.y, {
              originX: sprite.originX,
              originY: sprite.originY,
              scale: sprite.scaleX,
              flipX: sprite.flipX,
              tint: 16281969,
              alpha: 0.35,
              depth: 7,
              duration: 220
            });
          }
          if (boss.stateT <= 0 || (body.blocked.left || body.blocked.right)) {
            boss.state = "recover";
            boss.stateT = 0.7;
            body.setVelocityX(0);
            if (arch.id === "rush") boss.exposedUntil = this.runtime.timeSec + 0.7;
          }
          break;
        }
        case "jumpSlam": {
          if (boss.kind !== "bat") sprite.setFlipX(dx < 0);
          const landed = boss.kind !== "bat" && (body.blocked.down || body.touching.down) && body.velocity.y >= 0;
          const batArrived = boss.kind === "bat" && sprite.y > GROUND_Y - 130;
          if ((landed || batArrived || boss.stateT <= 0) && !boss.slammed) {
            boss.slammed = true;
            if (boss.kind === "bat") body.setVelocity(0, 0);
            audio.playSfx("enemy_pop", 0.7);
            this.cameras.main.shake(180, 8e-3);
            this.spawnRing(sprite.x, GROUND_Y - 16, 16281969);
            this.spawnSparks(sprite.x, GROUND_Y - 20, 16557477, 10, 240);
            const pBody = this.player.body;
            const heroGrounded = pBody.blocked.down || pBody.touching.down;
            if (heroGrounded && Math.abs(this.player.x - sprite.x) < 165) {
              this.hurtPlayer(BOSS_SLAM_DAMAGE, sprite.x, { contact: false });
            }
            boss.state = "recover";
            boss.stateT = 0.55;
            boss.exposedUntil = this.runtime.timeSec + 0.55;
          }
          break;
        }
        case "barrage": {
          body.setVelocityX(0);
          boss.barrageT -= dt;
          if (boss.barrageLeft > 0 && boss.barrageT <= 0) {
            boss.barrageT = 0.17;
            boss.barrageLeft -= 1;
            this.fireBossBolt(sprite.x, sprite.y - boss.centerOffY, BOSS_BOLT_DAMAGE);
          }
          if (boss.stateT <= 0) {
            boss.state = "recover";
            boss.stateT = 0.4;
          }
          break;
        }
        case "counterStance": {
          body.setVelocity(0, 0);
          const stanceHeld = this.runtime.timeSec - (boss.stanceStartedAt ?? 0) >= 0.5;
          if (stanceHeld && distX < 115 && Math.abs(this.player.y - sprite.y) < 190) {
            boss.state = "counterStrike";
            boss.stateT = 0.12;
            sprite.setTint(16777215);
            sprite.anims.resume();
            sprite.setScale(boss.baseScale);
          } else if (boss.stateT <= 0) {
            boss.state = "recover";
            boss.stateT = 0.35;
            sprite.anims.resume();
            sprite.setScale(boss.baseScale);
            restoreTint();
          }
          break;
        }
        case "counterStrike": {
          body.setVelocity(0, 0);
          if (boss.stateT <= 0) {
            this.showCutin("boss", "\u5C45\u5408");
            audio.playSfx("attack", 0.8);
            this.spawnSlashArc(sprite.x + dir * 120, sprite.y - boss.centerOffY, 2.4, 16436245);
            this.spawnStreaks(sprite.x + dir * 60, sprite.y - boss.centerOffY, dir);
            if (distX <= 250 && Math.abs(this.player.y - sprite.y) < 200) {
              this.hurtPlayer(BOSS_COUNTER_DAMAGE, sprite.x, { contact: false });
            }
            boss.state = "recover";
            boss.stateT = 0.5;
            restoreTint();
          }
          break;
        }
        case "warpOut": {
          if (boss.stateT <= 0) {
            const side = Math.random() < 0.65 ? -this.facing : sprite.x >= this.player.x ? 1 : -1;
            const gap = 250 + Math.random() * 170;
            const nx = phaser_shim_default.Math.Clamp(this.player.x + side * gap, 80, ARENA_WIDTH - 80);
            sprite.setPosition(nx, boss.kind === "bat" ? this.player.y - 190 : sprite.y);
            boss.lastWarpAt = this.runtime.timeSec;
            boss.state = "warpIn";
            boss.stateT = 0.3;
            this.tweens.add({ targets: sprite, alpha: 1, duration: 160 });
            this.spawnSparks(nx, sprite.y - boss.centerOffY, 10859772, 8, 160);
          }
          break;
        }
        case "warpIn": {
          body.setVelocity(0, 0);
          if (boss.stateT <= 0) {
            body.enable = true;
            boss.state = "chase";
          }
          break;
        }
        case "summonCast": {
          body.setVelocity(0, 0);
          if (boss.stateT <= 0) {
            if (this.totemList.length < arch.totemMax) {
              const side = Math.random() < 0.5 ? -1 : 1;
              const tx = phaser_shim_default.Math.Clamp(this.player.x + side * (300 + Math.random() * 200), 50, ARENA_WIDTH - 50);
              this.spawnTotem(tx);
              boss.lastSummonAt = this.runtime.timeSec;
            }
            boss.state = "recover";
            boss.stateT = 0.4;
            restoreTint();
          }
          break;
        }
        case "recover": {
          if (boss.kind !== "bat") body.setVelocityX(body.velocity.x * 0.8);
          if (boss.stateT <= 0) boss.state = "chase";
          break;
        }
      }
    }
    // Summoned flame pillars: timed emitters that shell the hero from
    // a fixed position for ~9 seconds (the summoner's field control).
    spawnTotem(x) {
      const obj = this.add.circle(x, GROUND_Y - 34, 16, 16347926, 0.9).setDepth(6);
      obj.setStrokeStyle(3, 16498468, 0.9);
      this.totemList.push({ obj, fireT: 1.2, ttl: 9 });
      this.spawnSparks(x, GROUND_Y - 30, 16486972, 8, 150);
      audio.playSfx("enemy_pop", 0.5);
    }
    updateTotems(dt) {
      if (!this.totemList.length) return;
      for (const t of this.totemList) {
        t.ttl -= dt;
        t.fireT -= dt;
        t.obj.setScale(1 + Math.sin(this.runtime.timeSec * 9 + t.obj.x) * 0.12);
        if (t.fireT <= 0 && t.ttl > 0) {
          t.fireT = 2.4;
          this.fireBossBolt(t.obj.x, t.obj.y, BOSS_TOTEM_BOLT_DAMAGE);
        }
        if (t.ttl <= 0) t.obj.destroy();
      }
      this.totemList = this.totemList.filter((t) => t.ttl > 0);
    }
    fireBossBolt(x, y, dmg = BOSS_BOLT_DAMAGE) {
      audio.playSfx("attack", 0.35);
      const bolt = this.bossBolts.create(x, y, "hero_bolt");
      bolt.setDepth(12).setScale(1.05).setTint(16281969);
      bolt.setData("dmg", dmg);
      const bBody = bolt.body;
      const ang = Math.atan2(this.player.y - 55 - y, this.player.x - x);
      const speed = 440;
      bBody.setVelocity(Math.cos(ang) * speed, Math.sin(ang) * speed);
      this.time.delayedCall(2200, () => {
        if (bolt.active) bolt.destroy();
      });
    }
    // ================= Manual input (autoPlay off) =================
    readManualInputs() {
      let moveX = 0;
      let jumpHeld = false;
      let attackHeld = false;
      let dashHeld = false;
      if (this.cursors) {
        if (this.cursors.left.isDown || this.keys.a.isDown) moveX -= 1;
        if (this.cursors.right.isDown || this.keys.d.isDown) moveX += 1;
        jumpHeld = this.cursors.up.isDown || this.keys.w.isDown || this.keys.space.isDown;
        attackHeld = this.keys.z.isDown || this.keys.j.isDown;
        dashHeld = this.keys.x.isDown || this.keys.k.isDown || this.keys.shift.isDown;
      }
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const pad of pads) {
        if (!pad) continue;
        if (pad.axes[0] < -0.25 || pad.buttons[14]?.pressed) moveX -= 1;
        if (pad.axes[0] > 0.25 || pad.buttons[15]?.pressed) moveX += 1;
        if (pad.buttons[0]?.pressed || pad.buttons[12]?.pressed) jumpHeld = true;
        if (pad.buttons[2]?.pressed || pad.buttons[1]?.pressed) attackHeld = true;
        if (pad.buttons[3]?.pressed || pad.buttons[5]?.pressed) dashHeld = true;
      }
      moveX = phaser_shim_default.Math.Clamp(moveX, -1, 1);
      const jumpPressed = jumpHeld && !this.jumpWasDown;
      const attackPressed = attackHeld && !this.attackWasDown;
      const dashPressed = dashHeld && !this.dashWasDown;
      this.jumpWasDown = jumpHeld;
      this.attackWasDown = attackHeld;
      this.dashWasDown = dashHeld;
      return { moveX, jumpPressed, attackPressed, dashPressed };
    }
    executeManual(dt) {
      const body = this.player.body;
      const onGround = body.blocked.down || body.touching.down;
      const input = this.readManualInputs();
      const maxRun = this.maxRunSpeed();
      if (this.lungeTimer > 0) {
        body.setVelocityX(this.facing * maxRun * 2.1);
        return;
      }
      if (input.moveX !== 0) {
        this.facing = input.moveX > 0 ? 1 : -1;
        this.player.setFlipX(this.facing < 0);
        body.setVelocityX(input.moveX * maxRun);
      } else {
        body.setVelocityX(body.velocity.x * 0.72);
        if (Math.abs(body.velocity.x) < 12) body.setVelocityX(0);
      }
      const maxJumps = this.hero.abilities.includes("doubleJump") ? 2 : 1;
      if (input.jumpPressed) {
        if (onGround || this.airborneDebounce <= 4) {
          body.setVelocityY(this.jumpVelocity());
          this.jumpsUsed = 1;
          audio.playSfx("jump", 0.45);
        } else if (this.jumpsUsed < maxJumps) {
          body.setVelocityY(this.jumpVelocity() * 0.92);
          this.jumpsUsed = maxJumps;
          audio.playSfx("double_jump", 0.5);
        }
      }
      if (input.dashPressed && this.dashCd <= 0) {
        this.lungeTimer = 0.22;
        this.dashCd = 2.2;
        this.lungeHitSet.clear();
        audio.playSfx("dash", 0.55);
      }
      if (input.attackPressed && this.attackCooldown <= 0) {
        if (!onGround) this.performAirSlash();
        else this.performComboAttack();
      }
    }
    setPaused(p) {
      this.paused = p;
      this.physics.world.isPaused = p || this.cutinFrozen;
    }
    /** Player-timed battle items (round 14, user: NOT auto-use — the
     *  one place in the auto-battle where playing skill lives is the
     *  timing of these taps). The controller owns the inventory
     *  counts and only calls this when a use is allowed; the scene
     *  applies the effect and reports whether it took. Herb: heal
     *  HERB_HEAL_FRACTION of max HP (refused at full HP so a tap is
     *  never wasted). Power potion: +POWER_ATK_BONUS ATK for the
     *  rest of this battle (battleStats only). */
    applyItem(kind) {
      if (this.finished || this.paused || this.trainExternalDrive) return false;
      if (kind === "herb") {
        if (this.runtime.hp >= this.runtime.maxHp) return false;
        const heal = Math.round(this.runtime.maxHp * HERB_HEAL_FRACTION);
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + heal);
        this.spawnPopup(this.player.x, this.player.y - 140, `\u56DE\u5FA9 +${heal}`, "#4ade80", "26px");
        this.spawnSparks(this.player.x, this.player.y - 60, 4906624, 10, 200);
        audio.playSfx("roll_lucky", 0.5);
      } else {
        this.battleStats.atk += POWER_ATK_BONUS;
        this.spawnPopup(this.player.x, this.player.y - 140, `\u653B\u6483 +${POWER_ATK_BONUS}\uFF01`, "#fb923c", "26px");
        this.spawnSparks(this.player.x, this.player.y - 60, 16486972, 10, 200);
        audio.playSfx("jackpot", 0.3);
      }
      this.callbacks.onHudUpdate(this.hudState(), this.hero);
      return true;
    }
    // Speed control (1x/2x/3x). Speed is applied UNIFORMLY: extra fixed
    // 1/60s simulation steps per frame for physics and logic, the scene
    // clock and tween manager time-scaled by the same factor (timers and
    // effects), and animation playback scaled too — hero, boss,
    // projectiles, gravity, timers and effects all run at the chosen
    // rate. Nothing advances by a larger dt, so speedup cannot cause
    // tunneling, missed collisions, or timer drift.
    setSpeed(m) {
      this.speedMultiplier = [1, 2, 3].includes(m) ? m : 1;
      this.runtime.speed = this.speedMultiplier;
      if (this.time) this.time.timeScale = this.speedMultiplier;
      if (this.tweens) this.tweens.timeScale = this.speedMultiplier;
      if (this.bossSprite) this.bossSprite.anims.timeScale = this.speedMultiplier;
      if (this.coins) {
        for (const obj of this.coins.getChildren()) {
          obj.anims.timeScale = this.speedMultiplier;
        }
      }
      this.callbacks.onHudUpdate(this.hudState(), this.hero);
    }
    getSpeed() {
      return this.speedMultiplier;
    }
    setAutoPlay(b) {
      this.autoPlay = b;
    }
    stepSim(seconds) {
      const steps = Math.max(1, Math.round(seconds * 60));
      const dtMs = 1e3 / 60;
      this.inStepSim = true;
      const world = this.physics.world;
      if (this.trainExternalDrive) world.resume?.();
      try {
        for (let i = 0; i < steps; i++) {
          const ev = this.sys.events;
          ev.emit(phaser_shim_default.Scenes.Events.PRE_UPDATE, 0, dtMs);
          this.update(0, dtMs);
          ev.emit(phaser_shim_default.Scenes.Events.UPDATE, 0, dtMs);
          ev.emit(phaser_shim_default.Scenes.Events.POST_UPDATE, 0, dtMs);
        }
      } finally {
        if (this.trainExternalDrive) world.pause?.();
        this.inStepSim = false;
      }
    }
    update(_time, delta) {
      if (this.paused) return;
      if (this.trainExternalDrive && !this.inStepSim) return;
      if (this.cutinFrozen) {
        this.cutinFreezeLeft -= Math.min(delta / 1e3, 0.05);
        if (this.cutinFreezeLeft <= 0) this.endCutinFreeze();
        return;
      }
      if (this.finished) {
        if (this.defeatTimer > 0) {
          const dt2 = Math.min(delta / 1e3, 0.05);
          this.defeatTimer -= dt2;
          const fallen = 1 - Math.max(0, this.defeatTimer) / 1.15;
          this.player.setAngle(-82 * fallen);
          this.player.setAlpha(1 - fallen * 0.35);
          if (this.defeatTimer <= 0) {
            this.defeatTimer = -1;
            this.callbacks.onGameOver({ ...this.runtime }, this.hero);
          }
        }
        return;
      }
      if (!this.inExtraStep && this.speedMultiplier > 1) {
        this.inExtraStep = true;
        try {
          for (let i = 1; i < this.speedMultiplier; i++) {
            this.stepSim(FIXED_STEP_SEC2);
          }
        } finally {
          this.inExtraStep = false;
        }
      }
      const dt = Math.min(delta / 1e3, 0.05);
      this.runtime.timeSec += dt;
      const body = this.player.body;
      const onGround = body.blocked.down || body.touching.down;
      if (onGround) {
        this.airborneDebounce = 0;
        this.jumpsUsed = 0;
      } else {
        this.airborneDebounce += 1;
      }
      if (this.attackTimer > 0) this.attackTimer = Math.max(0, this.attackTimer - dt);
      if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
      if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
      if (this.projectileCd > 0) this.projectileCd = Math.max(0, this.projectileCd - dt);
      if (this.dashCd > 0) this.dashCd = Math.max(0, this.dashCd - dt);
      if (this.chargeCd > 0) this.chargeCd = Math.max(0, this.chargeCd - dt);
      if (this.waveCd > 0) this.waveCd = Math.max(0, this.waveCd - dt);
      if (this.comboResetTimer > 0) {
        this.comboResetTimer = Math.max(0, this.comboResetTimer - dt);
        if (this.comboResetTimer <= 0) this.comboStep = 0;
      }
      if (this.lungeTimer > 0) this.lungeTimer = Math.max(0, this.lungeTimer - dt);
      if (this.stepBackTimer > 0) this.stepBackTimer = Math.max(0, this.stepBackTimer - dt);
      if (this.mods.regenPerSec > 0 && this.runtime.hp > 0 && this.runtime.hp < this.runtime.maxHp) {
        this.regenAcc += this.mods.regenPerSec * dt;
        const whole = Math.floor(this.regenAcc);
        if (whole > 0) {
          this.regenAcc -= whole;
          this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + whole);
        }
      }
      if (this.autoPlay) {
        this.decisionTimer -= dt;
        const percept = this.buildPercept();
        if (this.decisionTimer <= 0 || !percept) {
          this.decisionTimer = 0.16;
          if (percept) {
            const expl = explainActionRL(percept);
            let source = expl.source === "rl-distilled" ? "rl" : "fallback";
            this.aiAction = expl.action;
            if (this.trainForcedAction) {
              this.aiAction = this.trainForcedAction;
              source = "forced";
            }
            const st = this.aiStats;
            st.decisions += 1;
            if (source === "rl") st.rlDecisions += 1;
            else if (source === "fallback") st.fallbackDecisions += 1;
            else st.forcedDecisions += 1;
            st.actions[this.aiAction] = (st.actions[this.aiAction] ?? 0) + 1;
            const threatName = percept.bossThreat ?? "none";
            st.threats[threatName] = (st.threats[threatName] ?? 0) + 1;
            const band = percept.targetDistX <= 130 ? 0 : percept.targetDistX <= 300 ? 1 : percept.targetDistX <= 560 ? 2 : 3;
            st.distBands[band] += 1;
            this.aiTimer = 0;
            const dist = percept.targetDistX;
            const t = this.runtime.timeSec;
            const a = this.aiAction;
            this.behaviorLog.push({ t, kind: "sample", dist });
            if (a === "melee" || a === "projectile" || a === "jumpAttack" || a === "dashAttack" || a === "charged" || a === "wave") {
              this.behaviorLog.push({ t, kind: "attack", dist });
            }
            if (a === "jumpAttack") this.behaviorLog.push({ t, kind: "jump", dist });
            if (a === "retreat") this.behaviorLog.push({ t, kind: "retreat", dist });
          }
        }
        this.aiTimer += dt;
        if (this.aiTimer > 2.6) this.decisionTimer = 0;
        this.updateReflex(dt);
        this.executeAiAction(dt);
      } else {
        this.executeManual(dt);
      }
      if (this.attackTimer > 0.04 && this.attackTimer < 0.34 && this.bossAlive() && this.bossSprite && this.boss) {
        const hitX = this.player.x + this.facing * 62;
        const hitY = this.player.y - 46;
        const move = this.currentMeleeMove;
        const bossBody = this.bossSprite.body;
        if (!this.attackHitSet.has(this.bossSprite) && Math.abs(this.bossSprite.x - hitX) <= 130 && meleeConnects(hitY, bossBody.top, bossBody.bottom)) {
          this.attackHitSet.add(this.bossSprite);
          const { dmg } = this.computeDamage(MOVE_FACTOR[move], move);
          this.damageBoss(dmg, move);
        }
      }
      if (this.lungeTimer > 0 && !this.hero.abilities.includes("invincibleDash") && this.bossAlive() && this.bossSprite && this.boss) {
        if (!this.lungeHitSet.has(this.bossSprite) && Math.abs(this.bossSprite.x - this.player.x) < 140 && Math.abs(this.bossSprite.y - this.boss.centerOffY - (this.player.y - 60)) < 150) {
          this.lungeHitSet.add(this.bossSprite);
          const { dmg } = this.computeDamage(MOVE_FACTOR.dashAttack, "dashAttack");
          this.damageBoss(dmg, "dashAttack");
          this.spawnSlashArc(this.player.x + this.facing * 55, this.player.y - 52, 1.1, MOVE_TINT.dashAttack);
        }
      }
      if (this.attackTimer <= 0 && this.chargePhase <= 0) {
        const suffix = this.ageSuffix();
        const walkAnim = `hero_walk${suffix}`;
        if (Math.abs(body.velocity.x) > 25 && onGround) {
          if (this.player.anims.currentAnim?.key !== walkAnim) {
            this.player.setTexture(`hero_teen_walk${suffix}`);
            this.player.play(walkAnim, true);
          }
          this.player.anims.timeScale = phaser_shim_default.Math.Clamp(Math.abs(body.velocity.x) / 260, 0.7, 1.5) * this.speedMultiplier;
        } else {
          if (this.player.anims.isPlaying) this.player.stop();
          const idleKey = `hero_teen${suffix}`;
          if (this.player.texture.key !== idleKey) this.player.setTexture(idleKey);
        }
      }
      if (this.invulnTimer > 0 && this.lungeTimer <= 0) {
        this.player.setAlpha(Math.floor(this.invulnTimer * 16) % 2 === 0 ? 0.45 : 1);
      } else {
        this.player.setAlpha(1);
      }
      if (this.player.y > GROUND_Y + 60) {
        this.player.setPosition(ARENA_WIDTH / 2, GROUND_Y - 12);
        body.setVelocity(0, 0);
      }
      const moved = Math.hypot(this.player.x - this.anchorPos.x, this.player.y - this.anchorPos.y);
      if (moved >= 6) {
        this.anchorPos = { x: this.player.x, y: this.player.y };
        this.anchorTime = this.runtime.timeSec;
      } else if (shouldRecoverFromStuck({
        movedPx: moved,
        elapsedSec: this.runtime.timeSec - this.anchorTime,
        enemiesAlive: this.bossAlive() ? 1 : 0,
        busy: this.chargePhase > 0 || this.lungeTimer > 0
      })) {
        this.repositionHeroNearBoss();
      }
      if (onGround) {
        this.airborneSinceSec = null;
      } else if (this.airborneSinceSec === null) {
        this.airborneSinceSec = this.runtime.timeSec;
      }
      if (this.bossAlive() && this.airborneSinceSec !== null && this.runtime.timeSec - this.airborneSinceSec > 3.5) {
        this.repositionHeroNearBoss();
        this.airborneSinceSec = null;
      }
      if (this.chargePhase === 0 && this.lungeTimer <= 0 && shouldWatchdogReposition({
        noDamageSec: this.runtime.timeSec - this.lastDamageAtSec,
        bossAlive: this.bossAlive(),
        finished: this.finished
      })) {
        this.lastDamageAtSec = this.runtime.timeSec;
        this.repositionHeroNearBoss();
        this.spawnPopup(this.player.x, this.player.y - 110, "\u9593\u5408\u3044\u3092\u76F4\u3059\uFF01", "#7dd3fc");
      }
      if (this.bossAlive() && this.bossSprite) {
        const d = Math.abs(this.bossSprite.x - this.player.x);
        const st = this.aiStats;
        st.samples += 1;
        if (st.minDistX < 0 || d < st.minDistX) st.minDistX = d;
        if (d < this.overlapDistance()) st.overlapSec += dt;
      }
      this.updateBoss(dt);
      this.updateBossOverlays();
      for (const obj of this.bolts.getChildren()) {
        const bolt = obj;
        if (!bolt.active) continue;
        const t = bolt.getData("trail") + dt;
        if (t >= 0.03) {
          bolt.setData("trail", 0);
          const dot = this.acquirePooled(
            this.sparkPool,
            _ActionScene.FX_SPARK_CAP,
            () => this.add.circle(0, 0, 3, 16777215).setDepth(55).setActive(false).setVisible(false)
          );
          if (dot) {
            dot.setPosition(bolt.x, bolt.y);
            dot.setFillStyle(8246268, 0.7);
            dot.setRadius(3);
            dot.setAlpha(0.7);
            dot.setScale(1);
            dot.setDepth(11);
            this.tweens.add({
              targets: dot,
              alpha: 0,
              scale: 0.2,
              duration: 200,
              onComplete: () => this.releasePooled(dot)
            });
          }
        } else {
          bolt.setData("trail", t);
        }
      }
      this.hpBars.clear();
      if (this.bossAlive() && this.bossSprite && this.boss && this.boss.hp < this.boss.maxHp) {
        const w = 130;
        const x = this.bossSprite.x - w / 2;
        const y = this.bossSprite.body.top - 14;
        this.hpBars.fillStyle(1976635, 0.75);
        this.hpBars.fillRect(x - 1, y - 1, w + 2, 9);
        this.hpBars.fillStyle(this.boss.hp / this.boss.maxHp > 0.35 ? 4906624 : 15680580, 1);
        this.hpBars.fillRect(x, y, w * Math.max(0, this.boss.hp / this.boss.maxHp), 7);
      }
      if (this.hero.abilities.includes("magnet")) {
        const pullRadius = 210;
        const pullGroup = (grp) => {
          for (const obj of grp.getChildren()) {
            const item = obj;
            if (!item.active) continue;
            const dx = this.player.x - item.x;
            const dy = this.player.y - 40 - item.y;
            const dist = Math.hypot(dx, dy);
            if (dist < pullRadius && dist > 1) {
              item.x += dx / dist * 320 * dt;
              item.y += dy / dist * 320 * dt;
            }
          }
        };
        pullGroup(this.coins);
        pullGroup(this.boosters);
      }
      this.updateCameraFraming(dt);
      this.hudSyncTimer += dt;
      if (this.hudSyncTimer >= 0.08) {
        this.hudSyncTimer = 0;
        this.callbacks.onHudUpdate(this.hudState(), this.hero);
      }
    }
    // Boss readability overlays: keep the mode label glued above the
    // boss and translate its brain state into plain words, so the
    // player can READ what the boss is doing (Titan Vanguard's
    // "STANCE" display was the inspiration). Telegraphs: the charge
    // line shows during chargeTele/charge; the slam marker is placed
    // when a slam starts and cleared when it lands.
    updateBossOverlays() {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite) return;
      const alive = this.bossAlive() && !this.finished;
      if (this.bossModeText) {
        this.bossModeText.setVisible(alive);
        if (alive) {
          const sit = this.bossSituation();
          const arch = bossArchetype(this.stageIndex);
          let label = "";
          let color = "#ffffff";
          switch (boss.state) {
            case "chase":
              if (sit.heroHpFrac < 0.3 && arch.finisher > 0) {
                label = "\u731B\u653B\uFF08\u30D5\u30A3\u30CB\u30C3\u30B7\u30E3\u30FC\uFF09";
                color = "#fca5a5";
              } else if (boss.enraged || boss.phase >= 3) {
                label = "\u72C2\u4E71";
                color = "#fca5a5";
              } else if (boss.phase === 2) {
                label = "\u672C\u6C17";
                color = "#fde68a";
              } else label = "\u63A5\u8FD1\u4E2D";
              break;
            case "chargeTele":
              label = "\u7A81\u9032\u4E88\u544A";
              color = "#fde68a";
              break;
            case "charge":
              label = "\u7A81\u9032\uFF01";
              color = "#fca5a5";
              break;
            case "swipeTele":
              label = "\u65AC\u6483\u4E88\u544A";
              color = "#fde68a";
              break;
            case "jumpSlam":
              label = "\u843D\u4E0B\u653B\u6483\uFF01";
              color = "#fca5a5";
              break;
            case "barrage":
              label = "\u9023\u5C04\u4E2D";
              color = "#fde68a";
              break;
            case "counterStance":
              label = sit.heroJumpRate > 0.34 ? "\u5BFE\u7A7A\u614B\u52E2" : "\u69CB\u3048";
              color = "#facc15";
              break;
            case "counterStrike":
              label = "\u5C45\u5408\uFF01";
              color = "#fca5a5";
              break;
            case "summonCast":
              label = "\u53EC\u559A\uFF01";
              color = "#c4b5fd";
              break;
            case "warpOut":
            case "warpIn":
              label = "\u30EF\u30FC\u30D7";
              color = "#c4b5fd";
              break;
            case "recover":
              label = "\u786C\u76F4";
              color = "#a8a29e";
              break;
            default:
              label = "";
              break;
          }
          const key = label + "|" + color;
          if (key !== this.bossModeKey) {
            this.bossModeKey = key;
            this.bossModeText.setText(label);
            this.bossModeText.setColor(color);
          }
          const view = this.cameras.main.worldView;
          const halfW = this.bossModeText.width / 2 + 10;
          const lx = phaser_shim_default.Math.Clamp(sprite.x, view.x + halfW, view.x + view.width - halfW);
          const ly = Math.max(
            sprite.y - boss.centerOffY - 185,
            view.y + this.bossModeText.height + 26
          );
          this.bossModeText.setPosition(lx, ly);
          this.bossModeText.setVisible(label.length > 0);
        }
      }
      if (this.chargeTeleLine) {
        const show = alive && (boss.state === "chargeTele" || boss.state === "charge");
        this.chargeTeleLine.setVisible(show);
        if (show) {
          const dir = boss.state === "charge" ? Math.sign(sprite.body.velocity.x) || boss.chargeDir : boss.chargeDir;
          const y = boss.kind === "bat" ? sprite.y : GROUND_Y - 24;
          const startX = sprite.x + dir * 60;
          this.chargeTeleLine.setPosition(startX, y);
          const len = phaser_shim_default.Math.Clamp(Math.abs(this.player.x - sprite.x) + 260, 380, 1e3);
          this.chargeTeleLine.setScale(dir * len / 380, 1);
          this.chargeTeleLine.setAlpha(
            boss.state === "chargeTele" ? 0.55 + 0.35 * Math.sin(this.runtime.timeSec * 18) : 0.5
          );
        }
      }
      if (this.stanceGlow) {
        const show = alive && (boss.state === "counterStance" || boss.state === "counterStrike");
        this.stanceGlow.setVisible(show);
        if (show) {
          this.stanceGlow.setPosition(sprite.x, sprite.y - boss.centerOffY);
        }
      }
      if (this.slamMarker) {
        if (!alive || boss.state !== "jumpSlam" || boss.slammed) this.slamMarker.setVisible(false);
      }
    }
    // ---- In-game RL training interface (round 6) ----
    // The learning harness reads the SAME percept the shipped policy
    // reads, forces one action per decision interval, and steps the
    // real scene with stepSim(). Rewards are computed harness-side
    // from trainState() deltas.
    trainPercept() {
      return this.buildPercept();
    }
    trainState() {
      return {
        done: this.finished,
        win: this.finished && this.runtime.defeated > 0,
        heroHp: this.runtime.hp,
        heroMaxHp: this.runtime.maxHp,
        bossHp: Math.max(0, this.boss?.hp ?? 0),
        bossMaxHp: this.runtime.bossMaxHp,
        timeSec: this.runtime.timeSec,
        distX: this.bossSprite ? Math.abs(this.bossSprite.x - this.player.x) : null,
        bossState: this.boss?.state ?? null
      };
    }
    getAiDebug() {
      const st = this.aiStats;
      return {
        decisions: st.decisions,
        rlDecisions: st.rlDecisions,
        fallbackDecisions: st.fallbackDecisions,
        forcedDecisions: st.forcedDecisions,
        rlShare: st.decisions > 0 ? st.rlDecisions / st.decisions : 0,
        actions: { ...st.actions },
        threats: { ...st.threats },
        distBands: [...st.distBands],
        patterns: { ...st.patterns },
        minDistX: st.minDistX,
        overlapSec: Math.round(st.overlapSec * 100) / 100,
        bossState: this.boss?.state ?? null,
        finished: this.finished,
        // Reflex layer: how often each evasion mode fired this battle
        // and how many hit-and-run disengages were taken.
        evadeMode: this.evadeMode,
        evades: { ...this.evadeCounts },
        disengages: this.disengageCount
      };
    }
    getPlayerDebug() {
      return {
        x: Math.round(this.player?.x ?? 0),
        y: Math.round(this.player?.y ?? 0),
        hp: this.runtime.hp,
        maxHp: this.runtime.maxHp
      };
    }
    getBossDebug() {
      const sp = this.bossSprite;
      if (!sp || !this.boss) return null;
      const body = sp.body;
      const cam = this.cameras.main;
      return {
        kind: this.boss.kind,
        state: this.boss.state,
        hp: this.boss.hp,
        x: Math.round(sp.x),
        y: Math.round(sp.y),
        visible: sp.visible,
        active: sp.active,
        alpha: sp.alpha,
        displayW: Math.round(sp.displayWidth),
        displayH: Math.round(sp.displayHeight),
        texKey: sp.texture?.key ?? "",
        frame: sp.frame?.name ?? "",
        depth: sp.depth,
        bodyX: body ? Math.round(body.x) : null,
        bodyY: body ? Math.round(body.y) : null,
        bodyW: body ? body.width : null,
        bodyH: body ? body.height : null,
        velX: body ? Math.round(body.velocity.x) : null,
        velY: body ? Math.round(body.velocity.y) : null,
        blockedDown: body ? body.blocked.down : null,
        blockedLeft: body ? body.blocked.left : null,
        blockedRight: body ? body.blocked.right : null,
        touchingLeft: body ? body.touching.left : null,
        touchingRight: body ? body.touching.right : null,
        dragX: body ? body.drag.x : null,
        frictionX: body ? body.friction.x : null,
        boosters: this.boosters ? this.boosters.getChildren().map((o) => {
          const s = o;
          const b = s.body;
          return b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : null;
        }) : [],
        camX: Math.round(cam.worldView.x),
        camW: Math.round(cam.worldView.width),
        zoom: cam.zoom
      };
    }
  };

  // src/ui/GameUI.ts
  var STAT_CELL_DEFS = [
    { key: "hp", label: "\u4F53\u529B", color: "#ef4444" },
    { key: "atk", label: "\u653B\u6483", color: "#f97316" },
    { key: "def", label: "\u9632\u5FA1", color: "#78716c" },
    { key: "spd", label: "\u7D20\u65E9\u3055", color: "#3b82f6" },
    { key: "jmp", label: "\u30B8\u30E3\u30F3\u30D7", color: "#22c55e" },
    { key: "luck", label: "\u904B", color: "#a855f7" }
  ];
  var ZERO_STATS = { hp: 0, atk: 0, def: 0, spd: 0, jmp: 0, luck: 0 };
  var GameUI = class _GameUI {
    constructor(root, cb) {
      this.screen = "title";
      this.hero = null;
      this.lastRoll = null;
      this.spinning = false;
      this.autoSpinning = false;
      // Slot cell animation state: six fixed stat cells whose numbers roll
      // and lock in one by one (baseball-life-slot style).
      this.spinDisplay = { ...ZERO_STATS };
      this.spinLocked = {
        hp: true,
        atk: true,
        def: true,
        spd: true,
        jmp: true,
        luck: true
      };
      this.spinTimer = null;
      this.spinStartAt = 0;
      // Set when the player taps to skip the spin presentation: the cells
      // snap to the final values at once and the finish celebration is
      // shortened (ability rolls keep a brief flash + headline only).
      this.spinSkipped = false;
      this.records = { bestScore: 0, clears: 0, totalRebirths: 0 };
      this.actionState = null;
      this.paused = false;
      this.bgmOn = true;
      this.sfxOn = true;
      this.cutinOn = true;
      this.generation = 1;
      this.peakStats = null;
      this.modal = "none";
      // Round 14 shop state (mirrored from the controller): the wallet
      // and item counts are persistent; equipment is the current hero's.
      this.walletCoins = 0;
      this.herbCount = 0;
      this.powerCount = 0;
      this.equipWeapon = null;
      this.equipArmor = null;
      this.lastGachaText = "";
      // Abilities the hero learned during the battle just fought
      // (names shown on the simple post-battle screen).
      this.battleGained = [];
      // Round 11/12: no stage selection any more, and the frontier is
      // not displayed anywhere (round 12 removed its title/end-modal
      // labels — they read as a stage challenge). frontierStage below
      // is kept only as state plumbing for the stored record.
      this.toastText = "";
      this.toastTimer = null;
      this.frontierStage = 0;
      this.currentStage = 1;
      this.nextAge = PEAK_AGE;
      this.legendClear = false;
      this.difficulty = 3;
      this.batchSummary = null;
      this.lastHudKey = "";
      // Decline flow (after a frontier clear): the hero spins the decline
      // slot before the next stage.
      this.agingNext = false;
      this.declineFromAge = PEAK_AGE;
      this.declineToAge = 20;
      this.declineDone = false;
      // Round 9: more single decline steps are still owed after this one
      // (served one screen at a time, never merged).
      this.declineMore = false;
      this.spinTickCount = 0;
      this.root = root;
      this.cb = cb;
      const skipTap = (ev) => {
        if (!this.spinning || this.modal !== "none") return;
        if (this.screen !== "raising" && this.screen !== "decline") return;
        const target = ev.target;
        if (target?.closest("button, input, a, select, textarea")) return;
        this.cb.onSkipSpin();
      };
      window.addEventListener("pointerdown", skipTap, { capture: true, passive: true });
      window.addEventListener("touchstart", skipTap, { capture: true, passive: true });
    }
    setState(partial) {
      const wasSpinning = this.spinning;
      const prevScreen = this.screen;
      if (partial.spinSkipped && this.spinning && this.lastRoll) {
        this.spinSkipped = true;
        if (this.spinTimer !== null) {
          window.clearTimeout(this.spinTimer);
          this.spinTimer = null;
        }
        this.spinDisplay = { ...this.rollDisplayValues(this.lastRoll) };
        for (const k of STAT_KEYS) this.spinLocked[k] = true;
        audio.stopSynth();
        this.updateCellDomOnly();
      }
      if (partial.screen !== void 0) this.screen = partial.screen;
      if (partial.hero !== void 0) this.hero = partial.hero;
      if (partial.lastRoll !== void 0) this.lastRoll = partial.lastRoll;
      if (partial.spinning !== void 0) this.spinning = partial.spinning;
      if (partial.autoSpinning !== void 0) this.autoSpinning = partial.autoSpinning;
      if (partial.records !== void 0) this.records = partial.records;
      if (partial.walletCoins !== void 0) this.walletCoins = partial.walletCoins;
      if (partial.herbCount !== void 0) this.herbCount = partial.herbCount;
      if (partial.powerCount !== void 0) this.powerCount = partial.powerCount;
      if (partial.equipWeapon !== void 0) this.equipWeapon = partial.equipWeapon;
      if (partial.equipArmor !== void 0) this.equipArmor = partial.equipArmor;
      if (partial.lastGachaText !== void 0) this.lastGachaText = partial.lastGachaText;
      if (partial.battleGained !== void 0) this.battleGained = partial.battleGained;
      if (partial.actionState !== void 0) this.actionState = partial.actionState;
      if (partial.paused !== void 0) this.paused = partial.paused;
      if (partial.bgmOn !== void 0) this.bgmOn = partial.bgmOn;
      if (partial.sfxOn !== void 0) this.sfxOn = partial.sfxOn;
      if (partial.cutinOn !== void 0) this.cutinOn = partial.cutinOn;
      if (partial.generation !== void 0) this.generation = partial.generation;
      if (partial.peakStats !== void 0) this.peakStats = partial.peakStats;
      if (partial.frontierStage !== void 0) this.frontierStage = partial.frontierStage;
      if (partial.currentStage !== void 0) this.currentStage = partial.currentStage;
      if (partial.nextAge !== void 0) this.nextAge = partial.nextAge;
      if (partial.legendClear !== void 0) this.legendClear = partial.legendClear;
      if (partial.difficulty !== void 0) this.difficulty = partial.difficulty;
      if (partial.batchSummary !== void 0) this.batchSummary = partial.batchSummary;
      if (partial.agingNext !== void 0) this.agingNext = partial.agingNext;
      if (partial.declineFromAge !== void 0) this.declineFromAge = partial.declineFromAge;
      if (partial.declineToAge !== void 0) this.declineToAge = partial.declineToAge;
      if (partial.declineDone !== void 0) this.declineDone = partial.declineDone;
      if (partial.declineMore !== void 0) this.declineMore = partial.declineMore;
      if (partial.modal !== void 0) {
        this.modal = partial.modal;
      }
      if (partial.screen === "decline" && prevScreen !== "decline") {
        this.spinDisplay = { ...ZERO_STATS };
        this.spinLocked = { hp: false, atk: false, def: false, spd: false, jmp: false, luck: false };
      }
      if (partial.screen === "raising" && prevScreen !== "raising") {
        this.spinDisplay = { ...ZERO_STATS };
        this.spinLocked = { hp: false, atk: false, def: false, spd: false, jmp: false, luck: false };
      }
      if (!this.spinning && this.lastRoll && !(this.screen === "decline" && !this.declineDone)) {
        this.spinDisplay = { ...this.rollDisplayValues(this.lastRoll) };
        for (const k of STAT_KEYS) this.spinLocked[k] = true;
      }
      this.manageSpinAnim();
      const hudKey = [
        this.screen,
        this.modal,
        this.paused,
        this.bgmOn,
        this.sfxOn,
        this.cutinOn,
        this.actionState?.speed ?? 0,
        this.actionState?.stage ?? 0,
        this.hero?.id ?? "",
        this.hero?.age ?? 0,
        // Round 14: item counts are part of the key — using an item
        // changes them, and the HUD item buttons must redraw with the
        // new count instead of being swallowed by the patch path.
        this.herbCount,
        this.powerCount
      ].join("|");
      if (this.screen === "playing" && hudKey === this.lastHudKey && this.patchActionHud()) {
        return;
      }
      this.lastHudKey = hudKey;
      this.render();
      if (wasSpinning && !this.spinning && this.lastRoll) {
        this.celebrateSpinFinish();
        this.spinSkipped = false;
      }
    }
    // In-place update of the action HUD's dynamic fields. Returns false if
    // the HUD DOM is not present (caller then falls back to a full render).
    patchActionHud() {
      const st = this.actionState;
      if (!st) return false;
      const hpFill = document.getElementById("hud-hp-fill");
      const hpText = document.getElementById("hud-hp-text");
      const bossFill = document.getElementById("hud-boss-fill");
      const bossText = document.getElementById("hud-boss-text");
      const coins = document.getElementById("hud-coins");
      const score = document.getElementById("hud-score");
      const status = document.getElementById("hud-status");
      if (!hpFill || !hpText || !bossFill || !bossText || !coins || !score) return false;
      if (status) {
        status.textContent = `\u72B6\u614B\uFF1A ${this.paused || st.status === "paused" ? "\u4E00\u6642\u505C\u6B62\u4E2D" : st.status === "finished" ? "\u6226\u95D8\u7D42\u4E86" : "\u30AA\u30FC\u30C8\u9032\u884C\u4E2D"}`;
      }
      const hpPct = Math.max(0, Math.min(100, Math.round(st.hp / Math.max(1, st.maxHp) * 100)));
      hpFill.style.width = `${hpPct}%`;
      hpText.textContent = `HP ${st.hp} / ${st.maxHp}`;
      const bossPct = Math.max(0, Math.min(100, Math.round(st.bossHp / Math.max(1, st.bossMaxHp) * 100)));
      bossFill.style.width = `${bossPct}%`;
      bossText.textContent = `\u30DC\u30B9HP ${st.bossHp} / ${st.bossMaxHp}`;
      coins.textContent = `\u30B3\u30A4\u30F3 ${st.coins}`;
      score.textContent = `\u30B9\u30B3\u30A2 ${st.score}`;
      return true;
    }
    showToast(msg) {
      this.toastText = msg;
      if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => {
        this.toastText = "";
        this.render();
      }, 2e3);
      this.render();
    }
    static {
      // ---- Slot cell animation ----
      // Decelerating roll: cells lock one by one at widening intervals
      // (130/150/180/220/270/300ms gaps), the rolling numbers change more
      // slowly as their lock approaches, and each lock pops with a flash
      // and a synthesized "キュイン" whose pitch climbs per lock.
      this.LOCK_TIMES = [130, 280, 460, 680, 950, 1250];
    }
    manageSpinAnim() {
      if (this.spinning && this.lastRoll && this.spinTimer === null && !this.spinSkipped) {
        this.spinStartAt = performance.now();
        this.spinTickCount = 0;
        this.spinSkipped = false;
        for (const k of STAT_KEYS) this.spinLocked[k] = false;
        audio.synthSpinStart(this.screen === "decline");
        this.spinTimer = window.setTimeout(() => this.tickSpinAnim(), 40);
      } else if (!this.spinning && this.spinTimer !== null) {
        window.clearTimeout(this.spinTimer);
        this.spinTimer = null;
      }
    }
    tickSpinAnim() {
      if (!this.lastRoll || !this.spinning) {
        this.spinTimer = null;
        return;
      }
      const decline = this.screen === "decline";
      const now = performance.now();
      const elapsed = now - this.spinStartAt;
      let allLocked = true;
      STAT_KEYS.forEach((k, i) => {
        const wasLocked = this.spinLocked[k];
        if (elapsed >= _GameUI.LOCK_TIMES[i]) {
          const finalV = this.rollDisplayValues(this.lastRoll)[k];
          this.spinDisplay[k] = finalV;
          this.spinLocked[k] = true;
          if (!wasLocked) {
            const big = this.isBigValue(k, finalV);
            audio.synthLock(i, big, decline);
            this.fxCellLock(k, big, decline);
          }
        } else {
          allLocked = false;
          const remain = _GameUI.LOCK_TIMES[i] - elapsed;
          if (remain > 260 || this.spinTickCount % 2 === 0) {
            const finalV = this.rollDisplayValues(this.lastRoll)[k];
            const target = Math.abs(finalV);
            const roll = Math.floor(Math.random() * (target + 5));
            this.spinDisplay[k] = finalV < 0 ? -roll : roll;
          }
          this.spinLocked[k] = false;
        }
      });
      if (!allLocked && this.spinTickCount % 3 === 0) audio.synthTick(this.spinTickCount / 3);
      this.spinTickCount += 1;
      this.updateCellDomOnly();
      if (allLocked) {
        this.spinTimer = null;
      } else {
        const progress = Math.min(1, elapsed / _GameUI.LOCK_TIMES[5]);
        this.spinTimer = window.setTimeout(() => this.tickSpinAnim(), 38 + progress * 55);
      }
    }
    // ================= Self-made DOM effect parts (slot) =================
    // All effects are code-generated (CSS/DOM), no external assets. The
    // battle side reuses the same vocabulary through the Phaser helpers
    // in ActionScene/BackgroundHelper (sparks, rings, streaks, confetti,
    // slash arcs, afterimages, screen shake, popups).
    fxEl(cls, html = "") {
      const d = document.createElement("div");
      d.className = cls;
      d.innerHTML = html;
      this.root.appendChild(d);
      return d;
    }
    /** Full-screen colour flash: gold (gain), white (ability), dark (decline). */
    fxFlash(kind) {
      const el = this.fxEl(`fx-overlay fx-flash-${kind}`);
      window.setTimeout(() => el.remove(), 750);
    }
    /** Rotating god-rays burst behind the slot cabinet. */
    fxRays() {
      const el = this.fxEl("fx-overlay fx-rays");
      window.setTimeout(() => el.remove(), 1150);
    }
    /** Falling confetti / particle pieces (capped for phone performance). */
    fxConfetti(count, colors) {
      const wrap = this.fxEl("fx-overlay");
      const n = Math.min(count, 36);
      for (let i = 0; i < n; i++) {
        const p = document.createElement("div");
        p.className = "fx-confetti-piece";
        const size = 5 + Math.random() * 7;
        p.style.left = `${Math.random() * 100}%`;
        p.style.width = `${size}px`;
        p.style.height = `${size * (0.5 + Math.random() * 0.9)}px`;
        p.style.background = colors[i % colors.length];
        p.style.animationDelay = `${Math.random() * 0.25}s`;
        p.style.animationDuration = `${0.85 + Math.random() * 0.6}s`;
        p.style.setProperty("--fx-drift", `${(Math.random() * 2 - 1) * 90}px`);
        p.style.setProperty("--fx-spin", `${(Math.random() * 2 - 1) * 540}deg`);
        wrap.appendChild(p);
      }
      window.setTimeout(() => wrap.remove(), 1900);
    }
    /** Screen shake on the slot cabinet (strength 1 = light, 2 = heavy). */
    fxShakeCabinet(strength) {
      const cab = this.root.querySelector(".slot-cabinet");
      if (!cab) return;
      const cls = strength === 2 ? "fx-shake-strong" : "fx-shake-light";
      cab.classList.add(cls);
      window.setTimeout(() => cab.classList.remove(cls), 500);
    }
    /** Heavy thud for the decline slot: slow press-down + dark vignette. */
    fxDeclineThud() {
      const cab = this.root.querySelector(".slot-cabinet");
      if (cab) {
        cab.classList.add("fx-thud");
        window.setTimeout(() => cab.classList.remove("fx-thud"), 650);
      }
      const el = this.fxEl("fx-overlay fx-vignette-pulse");
      window.setTimeout(() => el.remove(), 900);
    }
    /** Top-tier headline for a special-ability manifestation. */
    fxAbilityHeadline(name) {
      const el = this.fxEl(
        "fx-overlay fx-headline-wrap",
        `<div class="fx-headline">
         <div class="fx-headline-sub">\u7279\u6B8A\u80FD\u529B \u767A\u73FE</div>
         <div class="fx-headline-main">${this.esc(name)}</div>
       </div>`
      );
      window.setTimeout(() => el.remove(), 2100);
    }
    /** Per-cell lock pop (+ a small ring/spark burst for big values). */
    fxCellLock(key, big, decline) {
      const cell = this.root.querySelector(`.slot-cell[data-stat="${key}"]`);
      if (!cell) return;
      cell.classList.remove("locked-pop");
      void cell.offsetWidth;
      cell.classList.add("locked-pop");
      if (big) {
        const ring = document.createElement("div");
        ring.className = decline ? "fx-cell-ring fx-cell-ring-dull" : "fx-cell-ring";
        cell.appendChild(ring);
        window.setTimeout(() => ring.remove(), 620);
      }
    }
    /** Fired once when a spin's result lands (single spins only — auto /
     *  batch raising skips this, keeping fast raising snappy). */
    celebrateSpinFinish() {
      const roll = this.lastRoll;
      if (!roll) return;
      if (this.spinSkipped) {
        if (roll.newAbility) {
          this.fxFlash("white");
          this.fxAbilityHeadline(roll.newAbility.name);
          audio.synthAbilityShort();
        }
        return;
      }
      const decline = this.screen === "decline";
      if (roll.newAbility) {
        this.fxFlash("white");
        this.fxRays();
        this.fxConfetti(34, ["#ffd84d", "#fff3b0", "#f0abfc", "#ffffff"]);
        this.fxAbilityHeadline(roll.newAbility.name);
        audio.synthAbility();
        return;
      }
      if (decline) {
        const bigLoss = roll.declinePercents ? STAT_KEYS.some((k) => roll.declinePercents[k] >= 25) : STAT_KEYS.some((k) => this.isBigValue(k, roll.values[k]) && roll.values[k] < 0);
        this.fxDeclineThud();
        this.fxFlash("dark");
        audio.synthDeclineEnd(bigLoss);
        return;
      }
      if (roll.tier === "jackpot") {
        this.fxFlash("gold");
        this.fxRays();
        this.fxShakeCabinet(2);
        this.fxConfetti(32, ["#ffd84d", "#ff9f1c", "#fff3b0", "#ff5964"]);
        audio.synthTier("jackpot");
      } else if (roll.tier === "lucky") {
        this.fxFlash("gold");
        this.fxShakeCabinet(1);
        this.fxConfetti(16, ["#ffd84d", "#a3e635", "#fff3b0"]);
        audio.synthTier("lucky");
      } else if (STAT_KEYS.some((k) => this.isBigValue(k, roll.values[k]) && roll.values[k] > 0)) {
        this.fxShakeCabinet(1);
        this.fxConfetti(10, ["#ffd84d", "#fff3b0"]);
      }
    }
    // Round 16: what the slot tiles actually show for a roll. Growth
    // rolls show their absolute values; DECLINE rolls show the drawn
    // loss PERCENTS (as negative numbers, e.g. -17 for -17%) — the
    // absolute deltas stay in values/statDeltas for every other
    // display (result screen, stat strips).
    rollDisplayValues(roll) {
      if (!roll.declinePercents) return { ...roll.values };
      const out = { ...roll.values };
      for (const k of STAT_KEYS) out[k] = -roll.declinePercents[k];
      return out;
    }
    /** True while the tiles are showing a decline roll's percents. */
    declineDisplay() {
      return this.screen === "decline" && !!this.lastRoll?.declinePercents;
    }
    isBigValue(key, v) {
      if (this.declineDisplay()) return Math.abs(v) >= 25;
      return key === "hp" ? Math.abs(v) >= 9 : Math.abs(v) >= 4;
    }
    fmtSpinValue(v) {
      if (this.declineDisplay()) {
        if (v < 0) return `-${Math.abs(v)}%`;
        if (v > 0) return `${v}%`;
        return "0%";
      }
      if (v > 0) return `+${v}`;
      if (v < 0) return `-${Math.abs(v)}`;
      return "0";
    }
    // The decline cabinet before its spin: tiles are blank pending
    // marks, never the previous (positive) growth numbers.
    declinePending() {
      return this.screen === "decline" && !this.spinning && !this.declineDone;
    }
    // The growth cabinet before this hero's first spin: tiles are
    // blank pending marks. spinDisplay is shared with the decline
    // cabinet, and a fresh hero has no roll of his own yet — without
    // this, leftover decline values (all negative) rendered on the
    // growth slot (round 13 bug, user screenshot). Growth tiles must
    // NEVER show a negative number: growth rolls are all positive, so
    // a negative here is by construction somebody else's roll.
    growthPending() {
      return this.screen === "raising" && !this.spinning && !this.lastRoll;
    }
    tilesPending() {
      return this.declinePending() || this.growthPending();
    }
    cellHtml(key, label, color) {
      const v = this.spinDisplay[key];
      const locked = this.spinLocked[key];
      const pending = this.tilesPending();
      const big = !pending && locked && this.isBigValue(key, v);
      const cls = [
        "slot-reel",
        "slot-cell",
        this.spinning && !locked ? "spinning" : "",
        pending ? "cell-decline-wait" : "",
        big ? v >= 0 ? "cell-big-gain" : "cell-big-loss" : "",
        !this.spinning && this.lastRoll?.newAbility ? "jackpot-glow" : ""
      ].filter(Boolean).join(" ");
      return `
      <div class="${cls}" data-stat="${key}">
        <div class="reel-label" style="color:${color};">${label}</div>
        <div class="reel-icon cell-value">${pending ? "\u2015" : this.fmtSpinValue(v)}</div>
      </div>`;
    }
    updateCellDomOnly() {
      const cells = this.root.querySelectorAll(".slot-cell");
      if (cells.length !== 6) return;
      cells.forEach((cell) => {
        const key = cell.dataset.stat;
        const def = STAT_CELL_DEFS.find((d) => d.key === key);
        if (!def) return;
        const valueEl = cell.querySelector(".cell-value");
        const v = this.spinDisplay[key];
        if (valueEl) valueEl.textContent = this.tilesPending() ? "\u2015" : this.fmtSpinValue(v);
        const locked = this.spinLocked[key];
        cell.classList.toggle("spinning", this.spinning && !locked);
        const big = locked && this.isBigValue(key, v);
        cell.classList.toggle("cell-big-gain", big && v >= 0);
        cell.classList.toggle("cell-big-loss", big && v < 0);
      });
    }
    slotCellsHtml() {
      return `
      <div class="slot-cells">
        ${STAT_CELL_DEFS.map((d) => this.cellHtml(d.key, d.label, d.color)).join("")}
      </div>`;
    }
    render() {
      let html = "";
      if (this.screen === "title") {
        html = this.renderTitle();
      } else if (this.screen === "raising") {
        html = this.renderRaising();
      } else if (this.screen === "decline") {
        html = this.renderDecline();
      } else if (this.screen === "playing") {
        html = this.renderActionHud();
      } else if (this.screen === "clear" || this.screen === "gameover") {
        html = this.renderActionHud() + (this.screen === "clear" && !this.legendClear ? this.renderBattleResultSimple() : this.renderEndModal());
      }
      if (this.modal === "credits") {
        html += this.renderCreditsModal();
      } else if (this.modal === "settings") {
        html += this.renderSettingsModal();
      } else if (this.modal === "shop") {
        html += this.renderShopModal();
      } else if (this.modal === "tutorial") {
        html += this.renderTutorialModal();
      } else if (this.modal === "confirmReset") {
        html += this.renderConfirmResetModal();
      }
      if (this.toastText) {
        html += `
        <div style="position:fixed;top:68px;left:50%;transform:translateX(-50%);z-index:80;pointer-events:none;">
          <div class="story-badge" style="background:linear-gradient(180deg,#fff3b0,#ffd166);font-size:15px;padding:7px 16px;">
            ${this.esc(this.toastText)}
          </div>
        </div>`;
      }
      this.root.innerHTML = html;
      this.bindEvents();
    }
    renderTitle() {
      const recHtml = this.records.bestScore > 0 || this.records.clears > 0 ? `<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:4px;">
             <span class="story-badge" style="font-size:13px;">\u6700\u9AD8\u30B9\u30B3\u30A2 ${this.records.bestScore}</span>
             <span class="story-badge" style="font-size:13px;">\u30AF\u30EA\u30A2 ${this.records.clears}\u56DE</span>
           </div>` : "";
      return `
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button id="btn-settings" class="btn-game btn-slate btn-sm">\u8A2D\u5B9A</button>
      </div>
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;padding-bottom:12px;">
        <div class="story-panel" style="padding:clamp(14px,3vh,22px) clamp(16px,4vw,26px);max-width:540px;width:100%;text-align:center;">
          <div class="story-badge" style="font-size:13px;margin-bottom:6px;">\u80B2\u6210 \xD7 2D\u30A2\u30AF\u30B7\u30E7\u30F3</div>
          <h1 style="margin:2px 0 6px;font-size:clamp(24px,4.8vw,38px);line-height:1.15;color:#d62839;text-shadow:0 3px 0 #ffd166;">
            \u904B\u547D\u30B9\u30ED\u30C3\u30C8\u82F1\u96C4\u4F1D
          </h1>
          <p style="margin:0 0 10px;font-size:clamp(13px,2.2vw,15px);font-weight:700;line-height:1.45;color:#5c371c;">
            \u751F\u307E\u308C\u305F\u77AC\u9593\u306E<b>12\u6B73</b>\u304B\u3089<b>20\u6B73</b>\u307E\u3067\u6BCE\u5E74\u30B9\u30ED\u30C3\u30C8\u3067\u80FD\u529B\u30AC\u30C1\u30E3\u300220\u6B73\u304C<b>\u5168\u76DB\u671F</b>\u3002<br/>
            \u305D\u306E\u5F8C\u306F\u30D0\u30C8\u30EB\u3092\u7D4C\u308B\u3054\u3068\u306B<b>\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8</b>\u304C\u56DE\u308A\u3001\u80FD\u529B\u306F\u4E0B\u304C\u3063\u3066\u3044\u304F\u3002<br/>
            \u3054\u304F\u7A00\u306B\u7279\u6B8A\u80FD\u529B\u304C\u767A\u73FE\u3059\u308B\u3002\u30A2\u30AF\u30B7\u30E7\u30F3\u306F<b>\u30AA\u30FC\u30C8\u9032\u884C</b>\u3001\u76F8\u624B\u306F\u5404\u5E74\u4EE3\u306E<b>\u30DC\u30B9</b>\u3002<br/>
            \u5012\u308C\u308B\u82F1\u96C4\u3082\u3044\u308B\u3002\u7269\u8A9E\u306F\u4E16\u4EE3\u4EA4\u4EE3\u30EA\u30EC\u30FC\u3067\u7D9A\u3044\u3066\u3044\u304F\u2014\u2014100\u6B73\u307E\u3067\u898B\u5C4A\u3051\u3088\u3046\u3002
          </p>
          ${recHtml}
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;">
            <button id="btn-start-raising" data-start="true" aria-label="Start" class="btn-game btn-primary" style="font-size:clamp(16px,2.6vw,19px);padding:12px 20px;">
              \u5192\u967A\u3092\u306F\u3058\u3081\u308B\uFF0812\u6B73\u304B\u3089\uFF09
            </button>
            <button id="btn-open-shop" class="btn-game btn-blue" style="font-size:clamp(14px,2.2vw,16px);padding:10px 18px;">
              \u30B7\u30E7\u30C3\u30D7\uFF08\u88C5\u5099\u30AC\u30C1\u30E3\u30FB\u30A2\u30A4\u30C6\u30E0\uFF09\u3000\u30B3\u30A4\u30F3 ${this.walletCoins}
            </button>
          </div>
          <div style="margin-top:10px;font-size:12px;font-weight:700;color:#7d4822;">
            \u96E3\u6613\u5EA6\u306F\u5192\u967A\u306E\u306F\u3058\u307E\u308A\u306B\u904B\u547D\u3067\u6C7A\u307E\u308A\u307E\u3059\uFF08\u8A2D\u5B9A1\u301C6\uFF09\u3002\u97F3\u3084\u80B2\u6210\u306E\u88DC\u52A9\u64CD\u4F5C\u306F\u53F3\u4E0A\u306E\u300C\u8A2D\u5B9A\u300D\u304B\u3089\u3002<br/>
            \u30A2\u30AF\u30B7\u30E7\u30F3\u306F\u30AA\u30FC\u30C8\u9032\u884C\uFF08\u64CD\u4F5C\u4E0D\u8981\uFF09\u3002\u500D\u901F\u306F 1 / 2 / 3 \u30AD\u30FC\u3067\u3082\u5207\u308A\u66FF\u3048\u3089\u308C\u307E\u3059
          </div>
        </div>
      </div>
      <div></div>
    `;
    }
    statBarHtml(key, label, color, maxRef, deltas) {
      const h = this.hero;
      if (!h) return "";
      const val = h.stats[key];
      const pct = Math.min(100, Math.round(val / maxRef * 100));
      const d = deltas ? deltas[key] : 0;
      const dBadge = d !== 0 ? `<span style="color:${d > 0 ? "#d62839" : "#2563eb"};font-size:11px;margin-left:3px;">${d > 0 ? `+${d}` : d}</span>` : "";
      return `
      <div class="stat-row">
        <span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${color};margin-right:4px;"></span>${label}</span>
        <div class="stat-track">
          <div class="stat-fill" style="width:${pct}%;background:${color};"></div>
        </div>
        <span style="text-align:right;">${val}${dBadge}</span>
      </div>`;
    }
    heroCardHtml(deltas) {
      const h = this.hero;
      if (!h) return "";
      const gradeColor = h.grade === "SSR" ? "#ff4d6d" : h.grade === "SS" ? "#f59e0b" : h.grade === "S" ? "#8b5cf6" : h.grade === "A" ? "#2563eb" : "#16a34a";
      const abilityHtml = h.abilities.length > 0 ? h.abilities.map((id) => {
        const ab = ABILITIES[id];
        return `<span class="ability-chip" title="${this.esc(ab.shortDesc)}">${this.esc(ab.name)}</span>`;
      }).join("") : '<span style="font-size:12px;color:#8c6239;font-weight:700;">\u307E\u3060\u306A\u3057\uFF08\u30B9\u30ED\u30C3\u30C8\u3067\u6975\u7A00\u306B\u767A\u73FE\uFF09</span>';
      return `
      <div class="story-panel" style="padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div>
            <div style="font-size:11px;font-weight:800;color:#8c6239;">\u82F1\u96C4</div>
            <div style="font-size:16px;font-weight:900;color:#4b2b14;">${this.esc(h.name)}</div>
          </div>
          <div style="background:${gradeColor};color:#fff;border:3px solid #4b2b14;border-radius:12px;padding:3px 10px;font-weight:900;font-size:15px;box-shadow:0 3px 0 #4b2b14;">
            \u30E9\u30F3\u30AF ${h.grade}
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:5px;">
          ${this.statBarHtml("hp", "\u4F53\u529B", "#ef4444", 330, deltas)}
          ${this.statBarHtml("atk", "\u653B\u6483", "#f97316", 115, deltas)}
          ${this.statBarHtml("def", "\u9632\u5FA1", "#78716c", 115, deltas)}
          ${this.statBarHtml("spd", "\u7D20\u65E9\u3055", "#3b82f6", 115, deltas)}
          ${this.statBarHtml("jmp", "\u30B8\u30E3\u30F3\u30D7", "#22c55e", 115, deltas)}
          ${this.statBarHtml("luck", "\u904B", "#a855f7", 75, deltas)}
        </div>

        <div style="border-top:2px dashed #d6b88d;padding-top:6px;">
          <div style="font-size:12px;font-weight:800;margin-bottom:5px;color:#5c371c;">\u7279\u6B8A\u80FD\u529B</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;">
            ${abilityHtml}
          </div>
        </div>
      </div>`;
    }
    // Compact stat strip for the raising screen (round 13): the big
    // hero card (name block + six stat bars + ability panel) is gone
    // from this screen — the user wants raising to be age + slot +
    // spin button + the hero's essentials only, because the phone
    // screen was too crowded to read. The stats themselves stay, as
    // bare numbers in one or two small lines: no bars, no panel, no
    // decoration. (Full detail lives on the results screen; the
    // decline screen keeps its card, where the losses are the point.)
    raisingStatsHtml(deltas) {
      const h = this.hero;
      if (!h) return "";
      const cells = STAT_CELL_DEFS.map((d) => {
        const v = h.stats[d.key];
        const dv = deltas ? deltas[d.key] : 0;
        const dHtml = dv !== 0 ? `<span style="color:${dv > 0 ? "#d62839" : "#2563eb"};font-size:11px;"> ${dv > 0 ? `+${dv}` : dv}</span>` : "";
        return `<span style="white-space:nowrap;">${d.label} <b>${v}</b>${dHtml}</span>`;
      }).join('<span style="opacity:0.45;"> / </span>');
      const abilityHtml = h.abilities.length > 0 ? `<div>\u80FD\u529B\uFF1A ${h.abilities.map((id) => this.esc(ABILITIES[id].name)).join("\u3001")}</div>` : "";
      return `
      <div style="background:rgba(255,248,231,0.92);border-radius:10px;padding:5px 10px;font-size:12px;font-weight:700;color:#4b2b14;line-height:1.65;text-align:center;">
        <div>${this.esc(h.name)}\uFF08\u30E9\u30F3\u30AF ${h.grade}\uFF09</div>
        <div>${cells}</div>
        ${abilityHtml}
      </div>`;
    }
    renderRaising() {
      const h = this.hero;
      if (!h) return "";
      const isDone = h.age >= PEAK_AGE;
      const bannerClass = this.lastRoll?.newAbility ? "background:linear-gradient(90deg,#f0abfc,#facc15);color:#4b2b14;" : this.lastRoll?.tier === "jackpot" ? "background:linear-gradient(90deg,#ffd84d,#ff9f1c);color:#4b2b14;" : this.lastRoll?.tier === "lucky" ? "background:linear-gradient(90deg,#fde047,#a3e635);color:#4b2b14;" : "background:#fff3d6;color:#5c371c;";
      const bannerText = this.spinning ? "\u904B\u547D\u306E\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u2026" : this.lastRoll ? this.lastRoll.headline : "\u82F1\u96C4\u304C\u8A95\u751F\u3057\u305F\u3002\u305D\u306E\u5E74\u306E\u6210\u9577\u3092\u30AC\u30C1\u30E3\u308D\u3046";
      const deltas = this.lastRoll && !this.spinning ? this.lastRoll.statDeltas : null;
      const bs = this.batchSummary;
      const batchHtml = bs && isDone ? `<div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:12px;padding:7px 10px;margin-top:8px;font-size:12.5px;font-weight:800;color:#5c371c;line-height:1.55;overflow-wrap:anywhere;">
             <span style="color:#d62839;">20\u6B73\u307E\u3067\u306E\u6210\u9577\u307E\u3068\u3081\uFF08${bs.years}\u5E74\u5206\uFF09</span><br/>
             \u4F53\u529B +${bs.statGains.hp} / \u653B\u6483 +${bs.statGains.atk} / \u9632\u5FA1 +${bs.statGains.def} / \u7D20\u65E9\u3055 +${bs.statGains.spd} / \u30B8\u30E3\u30F3\u30D7 +${bs.statGains.jmp} / \u904B +${bs.statGains.luck}<br/>
             \u5F53\u305F\u308A ${bs.luckyCount}\u56DE \u30FB \u5927\u5F53\u305F\u308A ${bs.jackpotCount}\u56DE${bs.abilitiesGained.length > 0 ? ` \u30FB \u767A\u73FE\uFF1A ${bs.abilitiesGained.map((id) => this.esc(ABILITIES[id].name)).join("\u3001")}` : ""}
           </div>` : "";
      const controlsHtml = isDone ? `
        <div style="display:grid;grid-template-columns:1fr;gap:8px;">
          <button id="btn-go-action" class="btn-game btn-green" style="font-size:17px;padding:10px;white-space:normal;line-height:1.35;">
            \u30A2\u30AF\u30B7\u30E7\u30F3\u3078\u51FA\u6483\uFF0820\u6B73\u30FB${this.esc(bossForStage(1).name)}\u6226\u3078\uFF09
          </button>
        </div>
        ${batchHtml}` : `
        <div style="display:grid;grid-template-columns:1fr;gap:8px;">
          <button id="btn-spin" class="btn-game btn-primary" style="font-size:17px;padding:10px;" ${this.spinning || this.autoSpinning ? "disabled" : ""}>
            \u305D\u306E\u5E74\u306E\u6210\u9577\u3092\u30AC\u30C1\u30E3\u308D\u3046
          </button>
        </div>`;
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <span class="story-badge" style="font-size:14px;">\u5E74\u9F62\uFF1A ${h.age}\u6B73</span>
        <div style="display:flex;gap:8px;">
          <button id="btn-open-shop" class="btn-game btn-blue btn-sm">\u8CB7\u3044\u7269 ${this.walletCoins}</button>
          <button id="btn-settings" class="btn-game btn-slate btn-sm">\u8A2D\u5B9A</button>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:center;flex:1;padding:4px 0;">
        <div class="raising-grid" style="display:grid;grid-template-columns:minmax(265px,360px);gap:8px;width:min(360px,100%);align-items:start;">
          <!-- Slot Machine -->
          <div class="slot-cabinet">
            <div style="text-align:center;color:#fff8e7;font-weight:900;font-size:15px;text-shadow:0 2px 0 #4b2b14;margin-bottom:6px;">
              \u904B\u547D\u306E\u6210\u9577\u30B9\u30ED\u30C3\u30C8
            </div>
            ${this.slotCellsHtml()}
            <div style="${bannerClass}border:3px solid #4b2b14;border-radius:12px;padding:6px 10px;margin:8px 0;font-size:12.5px;font-weight:800;text-align:center;min-height:34px;display:flex;align-items:center;justify-content:center;">
              ${this.esc(bannerText)}
            </div>
            ${this.spinning ? '<div class="skip-hint">\u30BF\u30C3\u30D7\u3067\u30B9\u30AD\u30C3\u30D7</div>' : ""}
            ${controlsHtml}
          </div>

          <!-- Hero essentials: compact numeric stats, no card -->
          ${this.raisingStatsHtml(deltas)}
        </div>
      </div>

      <div></div>
    `;
    }
    renderDecline() {
      const h = this.hero;
      if (!h) return "";
      const bannerClass = this.lastRoll?.newAbility ? "background:linear-gradient(90deg,#f0abfc,#facc15);color:#4b2b14;" : "background:#e8ecf7;color:#33415e;";
      const bannerText = this.spinning ? "\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u2026" : this.declineDone && this.lastRoll ? this.lastRoll.headline : "\u30D0\u30C8\u30EB\u3092\u7D42\u3048\u305F\u82F1\u96C4\u306B\u3001\u8870\u3048\u306E\u523B\u304C\u8A2A\u308C\u308B\u3002\u30B9\u30ED\u30C3\u30C8\u304C\u4E0B\u304C\u308A\u5E45\u3092\u6C7A\u3081\u308B";
      const deltas = this.lastRoll && !this.spinning && this.declineDone ? this.lastRoll.statDeltas : null;
      const controlsHtml = this.declineDone ? `
        <div style="display:grid;grid-template-columns:1fr;gap:8px;">
          <button id="btn-decline-next" class="btn-game btn-green" style="font-size:17px;padding:10px;">
            ${this.declineToAge}\u6B73\u306E\u30DC\u30B9\u6226\u3078\u51FA\u6483
          </button>
        </div>` : `
        <div style="display:grid;grid-template-columns:1fr;gap:8px;">
          <button id="btn-decline-spin" class="btn-game btn-primary" style="font-size:17px;padding:10px;" ${this.spinning ? "disabled" : ""}>
            \u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u3092\u56DE\u3059
          </button>
          <div style="font-size:12px;font-weight:700;color:#e8ecf7;text-align:center;line-height:1.5;">
            6\u3064\u306E\u80FD\u529B\u3059\u3079\u3066\u304C\u5272\u5408\u3067\u4E0B\u304C\u308A\u307E\u3059\uFF081\u301C3\u5272\u307B\u3069\uFF09\u3002\u3054\u304F\u7A00\u306B\u3001\u8870\u3048\u306E\u4E2D\u3067\u7279\u6B8A\u80FD\u529B\u304C\u767A\u73FE\u3057\u307E\u3059
          </div>
        </div>`;
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="story-badge" style="font-size:14px;">\u5E74\u9F62\uFF1A ${this.declineFromAge}\u6B73 \u2192 ${this.declineToAge}\u6B73</span>
          <span class="story-badge" style="font-size:12.5px;background:linear-gradient(180deg,#c7d2fe,#818cf8);">\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="btn-open-shop" class="btn-game btn-blue btn-sm">\u8CB7\u3044\u7269 ${this.walletCoins}</button>
          <button id="btn-settings" class="btn-game btn-slate btn-sm">\u8A2D\u5B9A</button>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:flex-end;flex:1;padding:4px 0;">
        <div class="raising-grid" style="display:grid;grid-template-columns:minmax(265px,360px) minmax(255px,330px);gap:10px;width:min(710px,100%);align-items:start;">
          <!-- Decline Slot -->
          <div class="slot-cabinet decline-cabinet">
            <div style="text-align:center;color:#eef2ff;font-weight:900;font-size:15px;text-shadow:0 2px 0 #1e2440;margin-bottom:6px;">
              \u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8
            </div>
            ${this.slotCellsHtml()}
            <div style="${bannerClass}border:3px solid #1e2440;border-radius:12px;padding:6px 10px;margin:8px 0;font-size:12.5px;font-weight:800;text-align:center;min-height:34px;display:flex;align-items:center;justify-content:center;">
              ${this.esc(bannerText)}
            </div>
            ${this.spinning ? '<div class="skip-hint skip-hint-decline">\u30BF\u30C3\u30D7\u3067\u30B9\u30AD\u30C3\u30D7</div>' : ""}
            ${controlsHtml}
          </div>

          <!-- Hero Status Card -->
          ${this.heroCardHtml(deltas)}
        </div>
      </div>

      <div></div>
    `;
    }
    renderActionHud() {
      const h = this.hero;
      const st = this.actionState;
      if (!h || !st) return "";
      const hpPct = Math.max(0, Math.min(100, Math.round(st.hp / Math.max(1, st.maxHp) * 100)));
      const bossPct = Math.max(0, Math.min(100, Math.round(st.bossHp / Math.max(1, st.bossMaxHp) * 100)));
      const abilityIcons = h.abilities.map((id) => `<span title="${this.esc(ABILITIES[id].name)}">${ABILITIES[id].icon}</span>`).join(" ");
      const pauseOverlay = this.paused ? `
        <div class="modal-backdrop">
          <div class="story-panel modal-card" style="max-width:380px;text-align:center;">
            <h2 style="margin:0;font-size:24px;">\u4E00\u6642\u505C\u6B62</h2>
            <div style="font-size:13px;font-weight:700;color:#5c371c;line-height:1.5;">
              \u30A2\u30AF\u30B7\u30E7\u30F3\u306F\u4E00\u6642\u505C\u6B62\u4E2D\u3067\u3059\u3002<br/>
              \u500D\u901F: 1 / 2 / 3 \u30AD\u30FC\u3000\u30DD\u30FC\u30BA\u89E3\u9664: Esc
            </div>
            <button id="btn-resume" class="btn-game btn-green interactive">\u3064\u3065\u3051\u308B</button>
          </div>
        </div>` : "";
      const itemBarHtml = this.screen === "playing" && !this.paused ? `
      <div style="position:fixed;left:50%;transform:translateX(-50%);bottom:calc(10px + env(safe-area-inset-bottom));z-index:60;display:flex;gap:10px;width:min(430px,94vw);">
        <button id="btn-use-herb" class="btn-game btn-green interactive" style="flex:1;min-height:58px;font-size:16px;" ${this.herbCount > 0 ? "" : "disabled"}>
          \u85AC\u8349 \xD7${this.herbCount}<br/><span style="font-size:11.5px;">\u30BF\u30C3\u30D7\u3067\u56DE\u5FA9</span>
        </button>
        <button id="btn-use-power" class="btn-game interactive" style="flex:1;min-height:58px;font-size:16px;background:linear-gradient(180deg,#fdba74,#ea580c);color:#fff;" ${this.powerCount > 0 ? "" : "disabled"}>
          \u95D8\u6C17\u306E\u85AC \xD7${this.powerCount}<br/><span style="font-size:11.5px;">\u30BF\u30C3\u30D7\u3067\u653B\u6483\u30A2\u30C3\u30D7</span>
        </button>
      </div>` : "";
      const speedBtn = (m, label) => `
      <button class="btn-game btn-sm btn-speed interactive" data-speed="${m}" style="${st.speed === m ? "background:linear-gradient(180deg,#ffd84d,#f59e0b);color:#4b2b14;" : "background:linear-gradient(180deg,#94a3b8,#64748b);"}">${label}</button>`;
      return `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <!-- Top Left: Hero HP & labelled status rows. Each field is on
             its own line with an explicit label, so numbers can never
             run together (the old "10100\u6B73" bug). -->
        <div class="story-panel" style="padding:8px 12px;min-width:220px;max-width:290px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:900;">
            <span>${this.esc(h.name)}</span>
            <span style="color:#d62839;">\u30E9\u30F3\u30AF ${h.grade}</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:1px;font-size:12.5px;font-weight:800;color:#5c371c;margin-top:2px;">
            <div>\u30DC\u30B9\u6226\uFF1A ${st.stage} / 9</div>
            <div>\u5E74\u9F62\uFF1A ${h.age}\u6B73</div>
            <div id="hud-status">\u72B6\u614B\uFF1A ${this.paused || st.status === "paused" ? "\u4E00\u6642\u505C\u6B62\u4E2D" : st.status === "finished" ? "\u6226\u95D8\u7D42\u4E86" : "\u30AA\u30FC\u30C8\u9032\u884C\u4E2D"}</div>
          </div>
          <div class="stat-track" style="height:15px;margin:5px 0 4px;">
            <div id="hud-hp-fill" class="stat-fill instant" style="width:${hpPct}%;background:linear-gradient(90deg,#ef4444,#22c55e);"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;">
            <span id="hud-hp-text">HP ${st.hp} / ${st.maxHp}</span>
            <span>${abilityIcons}</span>
          </div>
        </div>

        <!-- Top Center: Boss HP -->
        <div class="story-panel" style="padding:6px 12px;min-width:180px;text-align:center;">
          <div style="font-size:12.5px;font-weight:900;color:#7f1d1d;">\u30DC\u30B9\uFF1A ${this.esc(st.bossName)}</div>
          <div id="hud-boss-text" style="font-size:12px;font-weight:800;">\u30DC\u30B9HP ${st.bossHp} / ${st.bossMaxHp}</div>
          <div class="stat-track" style="height:10px;margin-top:4px;width:170px;">
            <div id="hud-boss-fill" class="stat-fill instant" style="width:${bossPct}%;background:linear-gradient(90deg,#ef4444,#f97316);"></div>
          </div>
        </div>

        <!-- Top Right: Coins, Score, Controls -->
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span id="hud-coins" class="story-badge" style="font-size:14px;">\u30B3\u30A4\u30F3 ${st.coins}</span>
          <span id="hud-score" class="story-badge" style="font-size:14px;">\u30B9\u30B3\u30A2 ${st.score}</span>
          ${speedBtn(1, "\xD71")}
          ${speedBtn(2, "\xD72")}
          ${speedBtn(3, "\xD73")}
          <button id="btn-settings" class="btn-game btn-slate btn-sm interactive">\u8A2D\u5B9A</button>
          <button id="btn-pause" class="btn-game btn-gold btn-sm interactive">\u4E00\u6642\u505C\u6B62</button>
        </div>
      </div>
      <div></div>
      ${pauseOverlay}
      ${itemBarHtml}
    `;
    }
    // ---- Settings panel (top-right 「設定」 button) ----
    // Everything that is not core play lives here: sound on/off (BGM /
    // SFX separately), the cut-in toggle (no explanation text — round
    // 14, user), the run's fate-rolled difficulty (display only; it
    // is decided by fate when a hero is born and can NOT be redrawn —
    // round 14 abolished リセマラ entirely), the raising support
    // actions (高速育成 / 一気に20歳), credits, and the full
    // player-data reset (behind a confirmation dialog).
    renderSettingsModal() {
      const h = this.hero;
      const inRaising = this.screen === "raising";
      const inDecline = this.screen === "decline";
      const busy = this.spinning || this.autoSpinning;
      const fastEnabled = inRaising && !!h && h.age < PEAK_AGE && !busy;
      const fastReason = fastEnabled ? "" : inDecline ? "\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u3067\u306F\u4F7F\u3048\u307E\u305B\u3093" : inRaising && h && h.age >= PEAK_AGE ? "20\u6B73\u306B\u5230\u9054\u6E08\u307F\u3067\u3059" : busy ? "\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u306F\u4F7F\u3048\u307E\u305B\u3093" : this.screen === "title" ? "\u82F1\u96C4\u306E\u80B2\u6210\u4E2D\u3060\u3051\u4F7F\u3048\u307E\u3059" : "\u30D0\u30C8\u30EB\u4E2D\u30FB\u7D50\u679C\u753B\u9762\u3067\u306F\u4F7F\u3048\u307E\u305B\u3093";
      const rowLabel = (t) => `<div style="font-size:12px;font-weight:900;color:#8c6239;">${t}</div>`;
      const reasonHtml = (r) => r ? `<div style="font-size:11.5px;font-weight:700;color:#a16207;">${r}</div>` : "";
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:440px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <h2 style="margin:0;font-size:20px;">\u8A2D\u5B9A</h2>
            <button id="btn-close-modal" class="btn-game btn-slate btn-sm interactive">\u9589\u3058\u308B</button>
          </div>
          <div class="modal-scroll">
            <div>
              ${rowLabel("\u97F3")}
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                <button id="btn-toggle-bgm" class="btn-game btn-sm ${this.bgmOn ? "btn-green" : "btn-slate"} interactive">BGM ${this.bgmOn ? "\u30AA\u30F3" : "\u30AA\u30D5"}</button>
                <button id="btn-toggle-sfx" class="btn-game btn-sm ${this.sfxOn ? "btn-green" : "btn-slate"} interactive">\u52B9\u679C\u97F3 ${this.sfxOn ? "\u30AA\u30F3" : "\u30AA\u30D5"}</button>
              </div>
            </div>
            <div>
              ${rowLabel("\u8868\u793A")}
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;align-items:center;">
                <button id="btn-toggle-cutin" class="btn-game btn-sm ${this.cutinOn ? "btn-green" : "btn-slate"} interactive">\u30AB\u30C3\u30C8\u30A4\u30F3 ${this.cutinOn ? "\u30AA\u30F3" : "\u30AA\u30D5"}</button>
              </div>
            </div>
            <div>
              ${rowLabel("\u96E3\u6613\u5EA6")}
              <div style="font-size:13.5px;font-weight:800;color:#5c371c;line-height:1.55;margin-top:2px;">
                \u4ECA\u56DE\u306E\u96E3\u6613\u5EA6\uFF1A <span style="color:#d62839;">\u8A2D\u5B9A${this.difficulty}</span><br/>
                <span style="font-size:12px;font-weight:700;color:#7d4822;">\u96E3\u6613\u5EA6\u306F\u82F1\u96C4\u304C\u751F\u307E\u308C\u305F\u6642\u306B\u904B\u547D\u3067\u6C7A\u307E\u308A\u307E\u3059\uFF08\u8A2D\u5B9A1\u301C6\uFF09\u3002\u5F15\u304D\u76F4\u3057\u306F\u3067\u304D\u307E\u305B\u3093\u3002</span>
              </div>
            </div>
            <div>
              ${rowLabel("\u80B2\u6210\u306E\u88DC\u52A9\u64CD\u4F5C")}
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
                <button id="btn-settings-autospin" class="btn-game btn-gold btn-sm interactive" ${fastEnabled ? "" : "disabled"}>\u9AD8\u901F\u80B2\u6210\uFF08\u81EA\u52D5\u3067\u56DE\u3057\u7D9A\u3051\u308B\uFF09</button>
                <button id="btn-settings-skip" class="btn-game btn-blue btn-sm interactive" ${fastEnabled ? "" : "disabled"}>\u4E00\u6C17\u306B20\u6B73</button>
                ${reasonHtml(fastReason)}
              </div>
            </div>
            <div>
              ${rowLabel("\u305D\u306E\u4ED6")}
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
                <button id="btn-settings-credits" class="btn-game btn-slate btn-sm interactive">\u30AF\u30EC\u30B8\u30C3\u30C8</button>
                <button id="btn-settings-reset" class="btn-game btn-sm interactive" style="background:linear-gradient(180deg,#f87171,#b91c1c);color:#fff;">\u30D7\u30EC\u30A4\u30E4\u30FC\u30C7\u30FC\u30BF\u3092\u5168\u3066\u524A\u9664\u3059\u308B</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    }
    // ---- Post-battle screen, per-battle (round 14, user) ----
    // After an ordinary victory the player needs exactly two things:
    // 勝利， and — if the hero learned a 技 (special ability) in that
    // battle — its name. No stats, no score, no coins (the rich
    // results live only on the run-end screen below). The proceed
    // button is labelled 「10年後の戦闘へ」: it goes to the aging
    // (decline) slot and then the next age's boss, but this screen
    // itself never mentions 衰え.
    renderBattleResultSimple() {
      const gainedHtml = this.battleGained.length > 0 ? `<div style="background:#fff7ed;border:3px solid #ea580c;border-radius:12px;padding:8px 10px;font-size:14px;font-weight:900;color:#9a3412;line-height:1.55;">
             \u6280\u3092\u899A\u3048\u305F\uFF01<br/>${this.battleGained.map((n) => this.esc(n)).join("\u3001")}
           </div>` : "";
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:400px;text-align:center;">
          <h2 style="margin:4px 0;font-size:34px;color:#1ea653;">\u52DD\u5229</h2>
          ${gainedHtml}
          <button id="btn-to-decline" class="btn-game btn-green interactive" style="font-size:18px;padding:12px;">
            10\u5E74\u5F8C\u306E\u6226\u95D8\u3078
          </button>
        </div>
      </div>
    `;
    }
    // ---- Run-end results (legend / death) ----
    // The RICH results screen exists only here, when a run ends:
    // final stats against the age-20 peak, abilities, the run's fate
    // difficulty, and the standing records. Round 14 (user): the
    // buttons are exactly one — the next hero of the relay. No hero
    // save, no 生まれ直す, no タイトルへもどる.
    renderEndModal() {
      const h = this.hero;
      const st = this.actionState;
      if (!h || !st) return "";
      const isClear = this.screen === "clear";
      const handoverHtml = !isClear ? `<div style="background:#eef2ff;border:3px solid #33415e;border-radius:12px;padding:8px 10px;font-size:13px;font-weight:800;color:#33415e;line-height:1.55;">
           ${this.esc(h.name)}\u306F ${h.age}\u6B73\u3001\u30DC\u30B9\u6226 ${st.stage} \u3067\u5012\u308C\u305F\u3002<br/>
           \u6557\u5317\u306F\u7D42\u308F\u308A\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u6B21\u306E\u82F1\u96C4\u3082\u3001\u81EA\u5206\u306E\u5E74\u9F62\u3067\u6C7A\u307E\u308B\u30DC\u30B9\u6226\u304B\u3089\u51FA\u6483\u3057\u307E\u3059\u3002
         </div>` : "";
      const peak = this.peakStats;
      const statRows = STAT_CELL_DEFS.map((d) => {
        const fin = h.stats[d.key];
        const pk = peak ? peak[d.key] : null;
        const diff = pk !== null ? fin - pk : 0;
        const diffHtml = pk === null ? "" : diff === 0 ? `<span style="color:#8c6239;">\uFF08\u5168\u76DB\u671F ${pk}\u30FB\u8870\u3048\u306A\u3057\uFF09</span>` : `<span style="color:#2563eb;">\uFF08\u5168\u76DB\u671F ${pk} / ${diff}\uFF09</span>`;
        return `<div style="display:flex;justify-content:space-between;font-size:13px;font-weight:800;color:#5c371c;">
        <span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${d.color};margin-right:4px;"></span>${d.label}</span>
        <span>${fin} ${diffHtml}</span>
      </div>`;
      }).join("");
      const abilityResultHtml = h.abilities.length > 0 ? h.abilities.map((id) => `<span class="ability-chip" style="font-size:11.5px;padding:2px 8px;">${this.esc(ABILITIES[id].name)}</span>`).join("") : '<span style="font-size:12.5px;font-weight:700;color:#8c6239;">\u767A\u73FE\u306A\u3057</span>';
      const resultDetailHtml = `
      <div class="modal-scroll" style="max-height:36dvh;text-align:left;">
        <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;">
          <div style="font-size:12px;font-weight:900;color:#8c6239;">\u6700\u7D42\u30B9\u30C6\u30FC\u30BF\u30B9\uFF08\u5168\u76DB\u671F\uFF1D20\u6B73\u3068\u306E\u6BD4\u8F03\uFF09</div>
          ${statRows}
        </div>
        <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:10px 12px;">
          <div style="font-size:12px;font-weight:900;margin-bottom:5px;color:#8c6239;">\u767A\u73FE\u3057\u305F\u7279\u6B8A\u80FD\u529B</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;">${abilityResultHtml}</div>
        </div>
        <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:10px 12px;font-size:13px;font-weight:800;color:#5c371c;line-height:1.6;">
          <div>\u96E3\u6613\u5EA6\uFF1A \u8A2D\u5B9A${this.difficulty}</div>
          <div>\u6700\u9AD8\u30B9\u30B3\u30A2\uFF1A ${this.records.bestScore} \uFF0F \u901A\u7B97\u30AF\u30EA\u30A2\uFF1A ${this.records.clears}\u56DE</div>
        </div>
      </div>`;
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:440px;text-align:center;">
          <div class="story-badge" style="align-self:center;font-size:14px;">
            ${isClear ? "\u30DC\u30B9\u6483\u7834\u30FB\u30AF\u30EA\u30A2" : "\u82F1\u96C4\u306F\u5012\u308C\u305F\u2026"}
          </div>
          <h2 style="margin:2px 0;font-size:28px;color:${isClear ? "#1ea653" : "#d62839"};">
            ${isClear ? "\u304A\u3081\u3067\u3068\u3046\u3002\u82F1\u96C4\u306E\u52DD\u5229" : "\u3053\u3053\u3067\u529B\u5C3D\u304D\u305F"}
          </h2>
          <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px;font-weight:800;font-size:14px;text-align:left;">
            <div>\u30B9\u30B3\u30A2\uFF1A ${st.score}</div>
            <div>\u30B3\u30A4\u30F3\uFF1A ${st.coins}</div>
            <div>\u30DC\u30B9\uFF1A ${this.esc(st.bossName)}\uFF08${isClear ? "\u6483\u7834" : `\u6B8B\u308AHP ${st.bossHp}`}\uFF09</div>
            <div>\u30BF\u30A4\u30E0\uFF1A ${st.timeSec.toFixed(1)}\u79D2</div>
            <div>\u30DC\u30B9\u6226\uFF1A ${st.stage} / 9</div>
            <div>\u5E74\u9F62\uFF1A ${h.age}\u6B73</div>
          </div>
          ${resultDetailHtml}
          ${handoverHtml}
          ${isClear && this.legendClear ? `<p style="font-weight:900;margin:8px 0 0;color:#b45309;font-size:17px;">\u4F1D\u8AAC\u9054\u6210\u3002100\u6B73\u306E\u9650\u754C\u3092\u6226\u3044\u629C\u304D\u307E\u3057\u305F</p>` : ""}
          <div style="display:grid;grid-template-columns:1fr;gap:8px;margin-top:4px;">
            <button id="btn-next-hero" class="btn-game btn-purple interactive" style="font-size:17px;padding:11px;">
              \u6B21\u306E\u82F1\u96C4\u306E\u5192\u967A\u3078\uFF0812\u6B73\u304B\u3089\uFF09
            </button>
          </div>
        </div>
      </div>
    `;
    }
    // ---- Shop (round 14): equipment gacha + consumable items ----
    // Coins (earned from boss kills, kept in a persistent wallet) are
    // spent here. The gacha draws a weapon or armor for the CURRENT
    // hero: a stronger draw equips at once, a weaker/equal one is
    // bought back for a few coins on the spot. Consumables are
    // player-timed in battle (bottom-of-screen buttons), never
    // auto-used.
    equipLine(label, item) {
      return item ? `${label}\uFF1A <b>${this.esc(item.name)}</b>\uFF08${equipRarityLabel(item.rarity)}\u30FB${equipEffectText(item)}\uFF09` : `${label}\uFF1A \u306A\u3057`;
    }
    renderShopModal() {
      const canGacha = this.walletCoins >= GACHA_COST;
      const gachaResultHtml = this.lastGachaText ? `<div style="background:#fff7ed;border:3px solid #ea580c;border-radius:12px;padding:7px 10px;font-size:13px;font-weight:900;color:#9a3412;line-height:1.5;">${this.esc(this.lastGachaText)}</div>` : "";
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:440px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <h2 style="margin:0;font-size:20px;">\u30B7\u30E7\u30C3\u30D7</h2>
            <button id="btn-close-modal" class="btn-game btn-slate btn-sm interactive">\u9589\u3058\u308B</button>
          </div>
          <div class="modal-scroll">
            <div style="font-size:15px;font-weight:900;color:#5c371c;">
              \u6240\u6301\u30B3\u30A4\u30F3\uFF1A <span style="color:#d62839;">${this.walletCoins}</span>
            </div>
            <div>
              <div style="font-size:12px;font-weight:900;color:#8c6239;">\u73FE\u5728\u306E\u88C5\u5099\uFF08\u3053\u306E\u82F1\u96C4\uFF09</div>
              <div style="font-size:13px;font-weight:800;color:#5c371c;line-height:1.6;margin-top:2px;">
                ${this.equipLine("\u6B66\u5668", this.equipWeapon)}<br/>
                ${this.equipLine("\u9632\u5177", this.equipArmor)}
              </div>
            </div>
            <div>
              <div style="font-size:12px;font-weight:900;color:#8c6239;">\u88C5\u5099\u30AC\u30C1\u30E3\uFF081\u56DE ${GACHA_COST} \u30B3\u30A4\u30F3\uFF09</div>
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
                <button id="btn-gacha-weapon" class="btn-game btn-gold btn-sm interactive" ${canGacha ? "" : "disabled"}>\u6B66\u5668\u30AC\u30C1\u30E3\u3092\u56DE\u3059</button>
                <button id="btn-gacha-armor" class="btn-game btn-gold btn-sm interactive" ${canGacha ? "" : "disabled"}>\u9632\u5177\u30AC\u30C1\u30E3\u3092\u56DE\u3059</button>
                ${canGacha ? "" : `<div style="font-size:11.5px;font-weight:700;color:#a16207;">\u30B3\u30A4\u30F3\u304C\u8DB3\u308A\u307E\u305B\u3093\uFF08\u30DC\u30B9\u3092\u5012\u3059\u3068\u624B\u306B\u5165\u308A\u307E\u3059\uFF09</div>`}
              </div>
              ${gachaResultHtml}
              <div style="font-size:11.5px;font-weight:700;color:#7d4822;line-height:1.5;">
                \u52B9\u679C\u306F\u63A7\u3048\u3081\u3067\u3059\u3002\u4ECA\u306E\u88C5\u5099\u3088\u308A\u5F31\u3044\u3082\u306E\u304C\u51FA\u305F\u3089\u3001\u305D\u306E\u5834\u3067\u8CB7\u3044\u53D6\u308A\u307E\u3059\u3002\u88C5\u5099\u306F\u3053\u306E\u82F1\u96C4\u306E\u5192\u967A\u306E\u9593\u3060\u3051\u6709\u52B9\u3067\u3059\u3002
              </div>
            </div>
            <div>
              <div style="font-size:12px;font-weight:900;color:#8c6239;">\u30A2\u30A4\u30C6\u30E0\uFF08\u6226\u95D8\u4E2D\u306B\u30BF\u30C3\u30D7\u3067\u4F7F\u3046\uFF09</div>
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
                <button id="btn-buy-herb" class="btn-game btn-green btn-sm interactive" ${this.walletCoins >= HERB_PRICE ? "" : "disabled"}>\u85AC\u8349\u3092\u8CB7\u3046\uFF08${HERB_PRICE} \u30B3\u30A4\u30F3\uFF09\u2014 \u6240\u6301 ${this.herbCount}</button>
                <button id="btn-buy-power" class="btn-game btn-sm interactive" style="background:linear-gradient(180deg,#fdba74,#ea580c);color:#fff;" ${this.walletCoins >= POWER_PRICE ? "" : "disabled"}>\u95D8\u6C17\u306E\u85AC\u3092\u8CB7\u3046\uFF08${POWER_PRICE} \u30B3\u30A4\u30F3\uFF09\u2014 \u6240\u6301 ${this.powerCount}</button>
              </div>
              <div style="font-size:11.5px;font-weight:700;color:#7d4822;line-height:1.5;">
                \u85AC\u8349\uFF1A HP\u3092\u5927\u304D\u304F\u56DE\u5FA9\u3002\u95D8\u6C17\u306E\u85AC\uFF1A \u305D\u306E\u6226\u95D8\u306E\u9593\u3001\u653B\u6483\u30A2\u30C3\u30D7\u3002\u3069\u3061\u3089\u3082\u81EA\u52D5\u3067\u306F\u4F7F\u308F\u308C\u307E\u305B\u3093\u3002\u6226\u95D8\u4E2D\u3001\u753B\u9762\u4E0B\u306E\u30DC\u30BF\u30F3\u3092\u81EA\u5206\u306E\u30BF\u30A4\u30DF\u30F3\u30B0\u3067\u62BC\u3057\u3066\u4F7F\u3044\u307E\u3059\u3002
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    }
    // ---- Age-30 tutorial (round 14, user) ----
    // Shown exactly once: the first time the player advances to the
    // age-30 battle phase (right after the first age-20 clear, on the
    // way into the aging slot). The controller sets the seen flag
    // when it shows this, so it never auto-appears again; closing it
    // proceeds to the decline slot.
    renderTutorialModal() {
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:440px;">
          <h2 style="margin:0;font-size:20px;">30\u6B73\u306E\u6226\u95D8\u3078 \u2014 \u30B7\u30E7\u30C3\u30D7\u3068\u30A2\u30A4\u30C6\u30E0</h2>
          <div class="modal-scroll" style="font-size:13.5px;font-weight:700;color:#5c371c;line-height:1.65;">
            <p style="margin:0;">20\u6B73\u306E\u30DC\u30B9\u3092\u5012\u3057\u3066\u3001<b>\u30B3\u30A4\u30F3</b>\u3092\u624B\u306B\u5165\u308C\u307E\u3057\u305F\u3002\u30B3\u30A4\u30F3\u306F<b>\u30B7\u30E7\u30C3\u30D7</b>\u3067\u4F7F\u3048\u307E\u3059\uFF08\u30BF\u30A4\u30C8\u30EB\u30FB\u80B2\u6210\u30FB\u8870\u3048\u753B\u9762\u306E\u300C\u8CB7\u3044\u7269\u300D\u30DC\u30BF\u30F3\uFF09\u3002</p>
            <p style="margin:0;"><b>\u88C5\u5099\u30AC\u30C1\u30E3</b>\uFF1A \u6B66\u5668\u30FB\u9632\u5177\u304C\u624B\u306B\u5165\u308A\u3001\u4ECA\u306E\u82F1\u96C4\u304C\u5C11\u3057\u3060\u3051\u5F37\u304F\u306A\u308A\u307E\u3059\u3002<br/>
            <b>\u30A2\u30A4\u30C6\u30E0</b>\uFF1A \u85AC\u8349\uFF08\u56DE\u5FA9\uFF09\u3068\u95D8\u6C17\u306E\u85AC\uFF08\u653B\u6483\u30A2\u30C3\u30D7\uFF09\u304C\u8CB7\u3048\u307E\u3059\u3002</p>
            <p style="margin:0;">\u30A2\u30A4\u30C6\u30E0\u306F<b>\u81EA\u52D5\u3067\u306F\u4F7F\u308F\u308C\u307E\u305B\u3093</b>\u3002\u6226\u95D8\u4E2D\u3001\u753B\u9762\u4E0B\u306B\u5927\u304D\u306A\u30DC\u30BF\u30F3\u304C\u51FA\u308B\u306E\u3067\u3001<b>\u81EA\u5206\u306E\u30BF\u30A4\u30DF\u30F3\u30B0\u3067\u30BF\u30C3\u30D7</b>\u3057\u3066\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044\u3002\u30D4\u30F3\u30C1\u306E\u6642\u306B\u85AC\u8349\u3001\u653B\u3081\u305F\u3044\u6642\u306B\u95D8\u6C17\u306E\u85AC \u2014 \u4F7F\u3044\u3069\u3053\u308D\u304C\u8155\u306E\u898B\u305B\u3069\u3053\u308D\u3067\u3059\u3002</p>
            <p style="margin:0;font-size:12px;color:#7d4822;">\u3053\u306E\u8AAC\u660E\u306F\u4ECA\u56DE\u3060\u3051\u8868\u793A\u3055\u308C\u307E\u3059\u3002</p>
          </div>
          <button id="btn-tutorial-close" class="btn-game btn-green interactive" style="font-size:16px;padding:11px;">\u308F\u304B\u3063\u305F</button>
        </div>
      </div>
    `;
    }
    // ---- Full-reset confirmation (round 14, user) ----
    renderConfirmResetModal() {
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:400px;text-align:center;">
          <h2 style="margin:0;font-size:20px;color:#b91c1c;">\u672C\u5F53\u306B\u524A\u9664\u3057\u307E\u3059\u304B\uFF1F</h2>
          <p style="margin:0;font-size:13.5px;font-weight:700;color:#5c371c;line-height:1.6;">
            \u8A18\u9332\u30FB\u30B3\u30A4\u30F3\u30FB\u30A2\u30A4\u30C6\u30E0\u30FB\u8A2D\u5B9A\u306A\u3069\u3001\u30D7\u30EC\u30A4\u30E4\u30FC\u30C7\u30FC\u30BF\u3092<b>\u5168\u3066</b>\u524A\u9664\u3057\u307E\u3059\u3002\u5143\u306B\u306F\u623B\u305B\u307E\u305B\u3093\u3002
          </p>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <button id="btn-confirm-reset" class="btn-game interactive" style="background:linear-gradient(180deg,#f87171,#b91c1c);color:#fff;font-size:16px;padding:11px;">\u5168\u3066\u524A\u9664\u3059\u308B</button>
            <button id="btn-close-modal" class="btn-game btn-slate interactive">\u30AD\u30E3\u30F3\u30BB\u30EB</button>
          </div>
        </div>
      </div>
    `;
    }
    renderCreditsModal() {
      const row = (label, body) => `
      <div>
        <div style="font-size:12px;font-weight:900;color:#8c6239;">${label}</div>
        <div style="font-size:13.5px;font-weight:700;color:#5c371c;line-height:1.55;">${body}</div>
      </div>`;
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:460px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <h2 style="margin:0;font-size:20px;">\u30AF\u30EC\u30B8\u30C3\u30C8</h2>
            <button id="btn-close-modal" class="btn-game btn-slate btn-sm interactive">\u9589\u3058\u308B</button>
          </div>
          <div class="modal-scroll">
            ${row("\u97F3\u697D", "\u9B54\u738B\u9B42\uFF08https://maou.audio/\uFF09<br/>\u80B2\u6210BGM\u300C\u65B0\u305F\u306A\u5927\u5730\u300D\uFF08\u30D5\u30A1\u30F3\u30BF\u30B8\u30FC13\uFF09<br/>\u30A2\u30AF\u30B7\u30E7\u30F3BGM\u300C\u99C6\u3051\u629C\u3051\u308B\u6226\u5834\u306E\u5D50\u300D\uFF08\u30D5\u30A1\u30F3\u30BF\u30B8\u30FC15\uFF09")}
            ${row("\u52B9\u679C\u97F3", "\u30B2\u30FC\u30E0\u5185\u8535\u30B5\u30A6\u30F3\u30C9")}
            ${row("\u82F1\u96C4\u30A4\u30E9\u30B9\u30C8", "AI\u751F\u6210\u30A4\u30E9\u30B9\u30C8\u3092\u3082\u3068\u306B\u4F5C\u6210")}
            ${row("\u30D5\u30A9\u30F3\u30C8", "Lilita One / Varela Round\uFF08SIL Open Font License 1.1\uFF09")}
            ${row("\u30B2\u30FC\u30E0\u30A8\u30F3\u30B8\u30F3", "Phaser 4\uFF08MIT License\uFF09")}
            ${row("\u5236\u4F5C", "\u904B\u547D\u30B9\u30ED\u30C3\u30C8\u82F1\u96C4\u4F1D \u30ED\u30FC\u30AB\u30EB\u7248")}
          </div>
        </div>
      </div>
    `;
    }
    bindEvents() {
      const on = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("click", fn);
      };
      on("btn-start-raising", () => this.cb.onStartRaising());
      on("btn-settings", () => this.cb.onOpenSettings());
      on("btn-toggle-bgm", () => {
        const bgmOn = this.cb.onToggleBgm();
        this.setState({ bgmOn });
      });
      on("btn-toggle-sfx", () => {
        const sfxOn = this.cb.onToggleSfx();
        this.setState({ sfxOn });
      });
      on("btn-toggle-cutin", () => {
        const cutinOn = this.cb.onToggleCutin();
        this.setState({ cutinOn });
      });
      on("btn-settings-autospin", () => {
        this.setState({ modal: "none" });
        this.cb.onAutoSpin();
      });
      on("btn-settings-skip", () => {
        this.setState({ modal: "none" });
        this.cb.onSkipTo15();
      });
      on("btn-settings-credits", () => this.cb.onOpenCredits());
      on("btn-settings-reset", () => this.setState({ modal: "confirmReset" }));
      on("btn-confirm-reset", () => this.cb.onResetAll());
      on("btn-open-shop", () => this.cb.onOpenShop());
      on("btn-gacha-weapon", () => this.cb.onGacha("weapon"));
      on("btn-gacha-armor", () => this.cb.onGacha("armor"));
      on("btn-buy-herb", () => this.cb.onBuyItem("herb"));
      on("btn-buy-power", () => this.cb.onBuyItem("power"));
      on("btn-use-herb", () => this.cb.onUseItem("herb"));
      on("btn-use-power", () => this.cb.onUseItem("power"));
      on("btn-tutorial-close", () => this.cb.onTutorialClose());
      on("btn-next-hero", () => this.cb.onStartNextHero());
      on("btn-close-modal", () => this.cb.onCloseModal());
      on("btn-spin", () => this.cb.onSpinOnce());
      this.root.querySelectorAll(".slot-cabinet").forEach((el) => {
        el.addEventListener("click", (ev) => {
          const target = ev.target;
          if (target?.closest("button, input, a")) return;
          if (this.spinning) this.cb.onSkipSpin();
        });
      });
      on("btn-go-action", () => this.cb.onStartAction());
      on("btn-pause", () => this.cb.onTogglePause());
      on("btn-resume", () => this.cb.onTogglePause());
      on("btn-next-stage", () => this.cb.onNextStage());
      on("btn-to-decline", () => this.cb.onEnterDecline());
      on("btn-decline-spin", () => this.cb.onDeclineSpin());
      on("btn-decline-next", () => this.cb.onNextStage());
      this.root.querySelectorAll(".btn-speed").forEach((el) => {
        el.addEventListener("click", () => {
          const m = Number(el.dataset.speed ?? 1);
          this.cb.onSpeedChange(m);
        });
      });
    }
    esc(str) {
      return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }
  };

  // src/main.ts
  var GameController = class {
    constructor() {
      this.screen = "title";
      this.currentHero = createNewbornHero(0);
      this.records = { bestScore: 0, clears: 0, totalRebirths: 0 };
      // Round 14 shop: persistent wallet (coins / consumables /
      // tutorial flag) + the current hero's equipment (per-run: a new
      // hero starts unequipped; gear lives and dies with his run).
      this.shop = { coins: 0, herbs: 0, powerPotions: 0, tutorialSeen: false };
      this.equipment = { weapon: null, armor: null };
      // Ability snapshot at battle start, diffed at battle end so the
      // simple post-battle screen can name any 技 learned in that
      // battle (round 14). Abilities are slot drops today, so the diff
      // is normally empty — the display is correct either way.
      this.abilitiesAtBattleStart = [];
      // Set when the age-30 tutorial is on screen in front of the
      // decline the player asked for; closing it proceeds there.
      this.tutorialBeforeDecline = false;
      this.rebirths = 0;
      this.spinning = false;
      this.autoSpinning = false;
      this.paused = false;
      this.lastScore = 0;
      this.spinRemainingSec = 0;
      this.autoRemainingSec = 0;
      this.reelFlickerSec = 0;
      // Local version: generational relay + aging
      // Round 11: the frontier is a RECORD only (highest boss beaten
      // across generations). It gates nothing and, since round 12, it
      // is not displayed as a challenge label either.
      this.frontierStage = 0;
      // highest stage cleared (0 = none yet)
      // Round 11/12: the opponent is a PURE function of the hero's age
      // (20 -> boss 1, ..., 100 -> boss 9) — see stageForCurrentAge.
      // HeroProfile.bossesBeaten is kept up to date on clears as a
      // record, but nothing reads it to pick an opponent or to gate a
      // decline any more (round 11 derived both from it, and its
      // age-derivation sent a legacy 20-year-old to boss 2 — the
      // round-12 defect 2). There is no stage select and no replay.
      this.cutinOn = true;
      this.currentStage = 1;
      this.clearsThisRun = 0;
      this.speed = 1;
      // Difficulty is rolled by fate at each run start (設定1〜6, uniform) —
      // never chosen by the player, and (round 14) never redrawn.
      this.difficulty = 3;
      this.generation = 1;
      this.peakStats = null;
      // age-20 (peak) snapshot for the result screen
      this.bgmOn = true;
      this.sfxOn = true;
      this.batchSummary = null;
      this.nextHero = null;
      this.nextAge = PEAK_AGE;
      this.legendClear = false;
      // Round 11: the final boss is fought AT 100, so clearing it
      // completes the legend immediately — there is no post-finale
      // decline step and no pending-legend state any more (round 9's
      // legendPending is retired, as is nextStage: the next battle's
      // stage is always derived from the hero's age).
      // Round-3 flow state: growth rolls are computed at spin start (so the
      // slot cells can roll/lock onto known values), and frontier clears now
      // route through the decline slot before the next stage.
      this.pendingGrowthRoll = null;
      this.pendingDecline = null;
      this.pendingDeclineRoll = null;
      this.declineSpinning = false;
      this.declineSpinRemainingSec = 0;
      this.agingNext = false;
      installAntiZoomGuards();
      const uiRoot = document.getElementById("ui-root");
      if (!uiRoot) throw new Error("#ui-root missing");
      this.ui = new GameUI(uiRoot, {
        onStartRaising: () => this.startRaising(false),
        onSpinOnce: () => this.spinOnce(),
        onSkipSpin: () => this.skipSpin(),
        onAutoSpin: () => this.startAutoSpin(),
        onSkipTo15: () => this.skipToAge15(),
        onStartAction: () => this.launchAction(this.currentHero),
        onCloseModal: () => {
          audio.playSfx("click");
          this.ui.setState({ modal: "none" });
        },
        // Round 14: the only "start over" — the run-end screen's next
        // hero. startRaising(true) keeps its relay meaning (the
        // rebirth counter drives the generation number); it is no
        // longer reachable mid-run from anywhere.
        onStartNextHero: () => this.startRaising(true),
        onOpenShop: () => {
          audio.unlock();
          audio.playSfx("click");
          this.pushShopState();
          this.ui.setState({ modal: "shop" });
        },
        onGacha: (slot) => this.gacha(slot),
        onBuyItem: (kind) => this.buyItem(kind),
        onUseItem: (kind) => this.useItem(kind),
        onTutorialClose: () => {
          audio.playSfx("click");
          this.ui.setState({ modal: "none" });
          if (this.tutorialBeforeDecline) {
            this.tutorialBeforeDecline = false;
            this.enterDecline();
          }
        },
        onResetAll: () => {
          void this.resetAll();
        },
        // Round 11: stage select is gone (no onOpenStageSelect /
        // onSelectStage), and there is no retry/replay of a stage
        // (no onRetryAction) — the only sortie is the boss of the
        // hero's current age, and losing ends the run.
        onTogglePause: () => this.togglePause(),
        onNextStage: () => this.launchNextStage(),
        onEnterDecline: () => this.requestEnterDecline(),
        onDeclineSpin: () => this.declineSpin(),
        onSpeedChange: (m) => this.setSpeed(m),
        onOpenCredits: () => {
          audio.playSfx("click");
          this.ui.setState({ modal: "credits" });
        },
        onOpenSettings: () => {
          audio.unlock();
          audio.playSfx("click");
          if (this.screen === "playing" && !this.paused) {
            this.togglePause();
          }
          this.ui.setState({ modal: "settings" });
        },
        onToggleBgm: () => {
          audio.unlock();
          this.bgmOn = !this.bgmOn;
          audio.setBgmMuted(!this.bgmOn);
          void saveAudioSettings({ bgmOn: this.bgmOn, sfxOn: this.sfxOn });
          return this.bgmOn;
        },
        onToggleSfx: () => {
          audio.unlock();
          this.sfxOn = !this.sfxOn;
          audio.setSfxMuted(!this.sfxOn);
          void saveAudioSettings({ bgmOn: this.bgmOn, sfxOn: this.sfxOn });
          if (this.sfxOn) audio.playSfx("click");
          return this.sfxOn;
        },
        onToggleCutin: () => {
          audio.unlock();
          this.cutinOn = !this.cutinOn;
          void saveDisplaySettings({ cutinOn: this.cutinOn });
          this.getActionScene()?.setCutinEnabled(this.cutinOn);
          audio.playSfx("click");
          return this.cutinOn;
        }
      });
      this.phaserGame = new phaser_shim_default.Game({
        type: phaser_shim_default.AUTO,
        parent: "game-container",
        width: window.innerWidth,
        height: window.innerHeight,
        backgroundColor: "#48b8f8",
        scale: {
          mode: phaser_shim_default.Scale.RESIZE,
          autoCenter: phaser_shim_default.Scale.CENTER_BOTH
        },
        render: {
          mipmapFilter: "LINEAR_MIPMAP_LINEAR",
          antialias: true
        },
        physics: {
          default: "arcade",
          arcade: {
            gravity: { x: 0, y: 1350 },
            debug: false
          }
        },
        callbacks: {
          postBoot: (game) => {
            enableTileSpriteHardwareRepeat(game);
            const rs = game.scene.getScene("RaisingScene");
            rs?.setTickCallback((dt) => this.tickRaising(dt));
          }
        },
        scene: [BootScene, RaisingScene, ActionScene]
      });
      installScaleRecovery(this.phaserGame);
      const unlockOnce = () => audio.unlock();
      window.addEventListener("pointerdown", unlockOnce, { passive: true });
      window.addEventListener("keydown", (e) => {
        audio.unlock();
        if ((this.screen === "raising" || this.screen === "decline") && e.code === "Space" && (this.spinning || this.declineSpinning)) {
          if (document.activeElement?.tagName === "INPUT") return;
          this.skipSpin();
          return;
        }
        if (this.screen === "raising" && (e.code === "Space" || e.code === "Enter")) {
          if (document.activeElement?.tagName === "INPUT") return;
          if (!this.spinning && !this.autoSpinning) {
            if (this.currentHero.age < PEAK_AGE) {
              this.spinOnce();
            } else {
              this.launchAction(this.currentHero);
            }
          }
        }
        if (this.screen === "playing" && e.code === "Escape") {
          this.togglePause();
        }
        if (this.screen === "playing" && (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3")) {
          const m = e.code === "Digit1" ? 1 : e.code === "Digit2" ? 2 : 3;
          this.setSpeed(m);
        }
      });
      this.registerDebugHandle();
      void this.hydratePersistentState();
    }
    async hydratePersistentState() {
      const [recs, frontier, audioSettings, displaySettings, shop] = await Promise.all([
        loadRecords(),
        loadFrontierStage(),
        loadAudioSettings(),
        loadDisplaySettings(),
        loadShopData()
      ]);
      this.records = recs;
      this.rebirths = recs.totalRebirths;
      this.frontierStage = Math.min(frontier, MAX_STAGE);
      this.bgmOn = audioSettings.bgmOn;
      this.sfxOn = audioSettings.sfxOn;
      this.cutinOn = displaySettings.cutinOn;
      this.shop = shop;
      audio.setBgmMuted(!this.bgmOn);
      audio.setSfxMuted(!this.sfxOn);
      this.pushShopState();
      this.ui.setState({
        records: this.records,
        frontierStage: this.frontierStage,
        bgmOn: this.bgmOn,
        sfxOn: this.sfxOn,
        cutinOn: this.cutinOn
      });
    }
    /** Fate rolls this run's difficulty (設定1〜6). Called at every run
     *  start (a new hero's adventure). Round 14: there is no redraw —
     *  リセマラ was abolished; the roll stands for the whole run. */
    rollRunDifficulty() {
      this.difficulty = rollRandomDifficulty();
      void saveDifficulty(this.difficulty);
    }
    // ---- Round 14 shop: wallet, equipment gacha, battle items ----
    /** Mirror the wallet / inventory / equipment into the UI. */
    pushShopState() {
      this.ui.setState({
        walletCoins: this.shop.coins,
        herbCount: this.shop.herbs,
        powerCount: this.shop.powerPotions,
        equipWeapon: this.equipment.weapon,
        equipArmor: this.equipment.armor
      });
    }
    saveShop() {
      void saveShopData(this.shop);
    }
    /** Equipment gacha: pay GACHA_COST, draw for the slot. A stronger
     *  item equips immediately; a weaker/equal one is bought back on
     *  the spot for GACHA_SELLBACK, so a pull is never a total loss. */
    gacha(slot) {
      if (this.shop.coins < GACHA_COST) return;
      audio.unlock();
      this.shop.coins -= GACHA_COST;
      const item = rollEquipment(slot);
      const current = this.equipment[slot];
      if (!current || equipPower(item) > equipPower(current)) {
        this.equipment[slot] = item;
        this.ui.setState({
          lastGachaText: `${item.name}\uFF08${item.rarity === "epic" ? "\u6FC0\u30EC\u30A2" : item.rarity === "rare" ? "\u30EC\u30A2" : "\u901A\u5E38"}\uFF09\u3092\u624B\u306B\u5165\u308C\u3066\u88C5\u5099\u3057\u305F\uFF01`
        });
        audio.playSfx(item.rarity === "common" ? "roll_lucky" : "jackpot", 0.6);
      } else {
        this.shop.coins += GACHA_SELLBACK;
        this.ui.setState({
          lastGachaText: `${item.name} \u304C\u51FA\u305F\u304C\u3001\u4ECA\u306E\u88C5\u5099\uFF08${current.name}\uFF09\u306E\u65B9\u304C\u5F37\u3044\u306E\u3067 ${GACHA_SELLBACK} \u30B3\u30A4\u30F3\u3067\u8CB7\u3044\u53D6\u3063\u305F\u3002`
        });
        audio.playSfx("roll_normal", 0.5);
      }
      this.saveShop();
      this.pushShopState();
    }
    buyItem(kind) {
      const price = kind === "herb" ? HERB_PRICE : POWER_PRICE;
      if (this.shop.coins < price) return;
      audio.unlock();
      this.shop.coins -= price;
      if (kind === "herb") this.shop.herbs += 1;
      else this.shop.powerPotions += 1;
      audio.playSfx("click");
      this.saveShop();
      this.pushShopState();
    }
    /** Player-timed item use in battle: the scene applies the
     *  effect; only a successful application consumes the item. */
    useItem(kind) {
      if (this.screen !== "playing" || this.paused) return;
      const count = kind === "herb" ? this.shop.herbs : this.shop.powerPotions;
      if (count <= 0) return;
      const scene = this.getActionScene();
      if (!scene) return;
      if (!scene.applyItem(kind)) {
        if (kind === "herb") this.ui.showToast("HP\u304C\u6E80\u30BF\u30F3\u3067\u3059");
        return;
      }
      if (kind === "herb") this.shop.herbs -= 1;
      else this.shop.powerPotions -= 1;
      this.saveShop();
      this.pushShopState();
    }
    /** The simple post-battle screen's 「10年後の戦闘へ」. The FIRST
     *  time the player advances to the age-30 battle phase (right
     *  after his first age-20 clear), the shop/item tutorial is
     *  shown first (round 14, user); the seen flag is set as it
     *  opens, so it never auto-appears again. Closing it proceeds
     *  into the decline via onTutorialClose. */
    requestEnterDecline() {
      if (this.pendingDecline && this.pendingDecline.toAge === 30 && !this.shop.tutorialSeen) {
        this.shop.tutorialSeen = true;
        this.saveShop();
        this.tutorialBeforeDecline = true;
        audio.playSfx("click");
        this.ui.setState({ modal: "tutorial" });
        return;
      }
      this.enterDecline();
    }
    /** Full player-data reset (settings, behind a confirmation):
     *  wipe every stored key, reset all in-memory state to fresh
     *  defaults, and land on the title screen. */
    async resetAll() {
      await resetAllPlayerData();
      this.stopSpinTimers();
      setTouchControls(null);
      this.records = { bestScore: 0, clears: 0, totalRebirths: 0 };
      this.rebirths = 0;
      this.frontierStage = 0;
      this.shop = { coins: 0, herbs: 0, powerPotions: 0, tutorialSeen: false };
      this.equipment = { weapon: null, armor: null };
      this.currentHero = createNewbornHero(0);
      this.generation = 1;
      this.peakStats = null;
      this.batchSummary = null;
      this.pendingGrowthRoll = null;
      this.pendingDecline = null;
      this.pendingDeclineRoll = null;
      this.declineSpinning = false;
      this.agingNext = false;
      this.tutorialBeforeDecline = false;
      this.bgmOn = true;
      this.sfxOn = true;
      this.cutinOn = true;
      audio.setBgmMuted(false);
      audio.setSfxMuted(false);
      this.screen = "title";
      this.paused = false;
      if (this.phaserGame.scene.isActive("ActionScene")) {
        this.phaserGame.scene.stop("ActionScene");
      }
      if (!this.phaserGame.scene.isActive("RaisingScene")) {
        this.phaserGame.scene.start("RaisingScene");
      }
      this.getRaisingScene()?.setHeroAge(START_AGE);
      audio.playBgm("none");
      this.pushShopState();
      this.ui.setState({
        screen: "title",
        hero: this.currentHero,
        records: this.records,
        frontierStage: 0,
        bgmOn: true,
        sfxOn: true,
        cutinOn: true,
        generation: 1,
        peakStats: null,
        paused: false,
        modal: "none",
        agingNext: false,
        declineDone: false,
        lastGachaText: "",
        battleGained: []
      });
      this.ui.showToast("\u5168\u3066\u306E\u30C7\u30FC\u30BF\u3092\u524A\u9664\u3057\u307E\u3057\u305F");
    }
    /** Snapshot the hero's stats the moment they reach the age-20 peak. */
    notePeakReached(hero) {
      if (hero.age >= PEAK_AGE && !this.peakStats) {
        this.peakStats = { ...hero.stats };
      }
    }
    // Round 12: the ONLY sortie target — a PURE function of the
    // hero's current age: 20 -> boss 1 (スライムキング), 30 -> boss 2,
    // ..., 100 -> boss 9 (魔騎士アーガス). Frontier, bossesBeaten and
    // every other record are ignored here on purpose. Round 11 picked
    // the opponent as bossesBeaten + 1, and bossesBeatenOf's legacy
    // age-derivation read a 20-year-old who had beaten nothing as
    // "1 boss beaten" — he was force-declined toward 30 and never
    // fought the Slime King (defect 2, reproduced in the real build).
    stageForCurrentAge(hero) {
      return stageForAge(hero.age);
    }
    setSpeed(m) {
      this.speed = [1, 2, 3].includes(m) ? m : 1;
      this.getActionScene()?.setSpeed(this.speed);
    }
    launchNextStage() {
      if (!this.nextHero) return;
      audio.playSfx("click", 0.5);
      const hero = this.nextHero;
      this.nextHero = null;
      this.currentHero = hero;
      this.launchAction(hero);
    }
    getRaisingScene() {
      const sc = this.phaserGame.scene.getScene("RaisingScene");
      if (sc) {
        sc.setTickCallback((dt) => this.tickRaising(dt));
      }
      return sc && sc.scene.isActive() ? sc : null;
    }
    getActionScene() {
      const sc = this.phaserGame.scene.getScene("ActionScene");
      return sc && sc.scene.isActive() ? sc : null;
    }
    stopSpinTimers() {
      this.spinRemainingSec = 0;
      this.autoRemainingSec = 0;
      this.spinning = false;
      this.autoSpinning = false;
    }
    tickRaising(dt) {
      if (this.screen === "decline") {
        if (this.declineSpinning) {
          this.declineSpinRemainingSec -= dt;
          if (this.declineSpinRemainingSec <= 0) {
            this.finishDeclineSpin();
          }
        }
        return;
      }
      if (this.screen !== "raising") return;
      if (this.spinning) {
        this.reelFlickerSec += dt;
        this.spinRemainingSec -= dt;
        if (this.spinRemainingSec <= 0) {
          this.finishSingleSpin();
        }
      } else if (this.autoSpinning) {
        this.autoRemainingSec -= dt;
        if (this.autoRemainingSec <= 0) {
          this.stepAutoSpin();
        }
      }
    }
    /** Tap-to-skip for the slot presentation (growth + decline): the
     *  UI snaps the cells to the final values, the synth sounds are
     *  cut, and the already-rolled result is applied immediately via
     *  the normal finish path — which nulls the pending roll first,
     *  so the values land exactly once however the skip is triggered. */
    skipSpin() {
      if (this.screen === "raising" && this.spinning && this.pendingGrowthRoll) {
        audio.stopSynth();
        this.ui.setState({ spinSkipped: true });
        this.finishSingleSpin();
      } else if (this.screen === "decline" && this.declineSpinning && this.pendingDeclineRoll) {
        audio.stopSynth();
        this.ui.setState({ spinSkipped: true });
        this.finishDeclineSpin();
      }
    }
    finishSingleSpin() {
      const pending = this.pendingGrowthRoll;
      if (!pending) {
        this.spinning = false;
        return;
      }
      this.pendingGrowthRoll = null;
      const { hero, result } = pending;
      this.currentHero = hero;
      this.notePeakReached(hero);
      this.spinning = false;
      this.spinRemainingSec = 0;
      audio.playSfx("reel_stop", 0.4);
      if (result.newAbility) audio.playSfx("jackpot", 0.7);
      else if (result.tier === "jackpot") audio.playSfx("jackpot", 0.65);
      else if (result.tier === "lucky") audio.playSfx("roll_lucky", 0.55);
      else audio.playSfx("roll_normal", 0.45);
      const rs = this.getRaisingScene();
      rs?.setHeroAge(hero.age);
      if (result.newAbility) rs?.celebrateRoll("jackpot");
      else rs?.celebrateRoll(result.tier);
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: result,
        spinning: false
      });
    }
    stepAutoSpin() {
      if (this.currentHero.age >= PEAK_AGE) {
        this.stopSpinTimers();
        this.ui.setState({ autoSpinning: false });
        return;
      }
      const { hero, result } = rollOneYear(this.currentHero, this.difficulty);
      this.currentHero = hero;
      this.notePeakReached(hero);
      if (result.newAbility || result.tier === "jackpot") audio.playSfx("jackpot", 0.6);
      else if (result.tier === "lucky") audio.playSfx("roll_lucky", 0.45);
      else audio.playSfx("tick", 0.35);
      const rs = this.getRaisingScene();
      rs?.setHeroAge(hero.age);
      if (result.newAbility) rs?.celebrateRoll("jackpot");
      else if (result.tier !== "normal") rs?.celebrateRoll(result.tier);
      if (hero.age >= PEAK_AGE) {
        this.stopSpinTimers();
      } else {
        this.autoRemainingSec = 0.16;
      }
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: result,
        spinning: false,
        autoSpinning: hero.age < PEAK_AGE
      });
    }
    startRaising(isRebirth) {
      audio.unlock();
      this.stopSpinTimers();
      setTouchControls(null);
      if (isRebirth) {
        this.rebirths += 1;
        this.records.totalRebirths = Math.max(this.records.totalRebirths, this.rebirths);
        void saveRecords(this.records);
        audio.playSfx("roll_lucky", 0.55);
      } else {
        audio.playSfx("click");
      }
      this.currentHero = createNewbornHero(this.rebirths);
      this.equipment = { weapon: null, armor: null };
      this.tutorialBeforeDecline = false;
      this.screen = "raising";
      this.paused = false;
      this.clearsThisRun = 0;
      this.rollRunDifficulty();
      this.generation = this.rebirths + 1;
      this.peakStats = null;
      this.batchSummary = null;
      this.pendingGrowthRoll = null;
      this.pendingDecline = null;
      this.pendingDeclineRoll = null;
      this.declineSpinning = false;
      this.agingNext = false;
      if (this.phaserGame.scene.isActive("ActionScene")) {
        this.phaserGame.scene.stop("ActionScene");
      }
      if (!this.phaserGame.scene.isActive("RaisingScene")) {
        this.phaserGame.scene.start("RaisingScene");
      }
      this.getRaisingScene()?.setHeroAge(START_AGE);
      audio.playBgm("raising");
      this.pushShopState();
      this.ui.setState({
        screen: "raising",
        hero: this.currentHero,
        lastRoll: null,
        spinning: false,
        autoSpinning: false,
        modal: "none",
        batchSummary: null,
        difficulty: this.difficulty,
        generation: this.generation,
        peakStats: null,
        agingNext: false,
        declineDone: false,
        battleGained: [],
        lastGachaText: ""
      });
    }
    spinOnce() {
      if (this.spinning || this.currentHero.age >= PEAK_AGE) return;
      audio.unlock();
      this.pendingGrowthRoll = rollOneYear(this.currentHero, this.difficulty);
      this.spinning = true;
      this.spinRemainingSec = 1.5;
      this.reelFlickerSec = 0;
      audio.playSfx("tick", 0.45);
      this.getRaisingScene();
      this.ui.setState({ spinning: true, lastRoll: this.pendingGrowthRoll.result });
    }
    startAutoSpin() {
      if (this.spinning || this.autoSpinning || this.currentHero.age >= PEAK_AGE) return;
      audio.unlock();
      this.autoSpinning = true;
      this.getRaisingScene();
      this.stepAutoSpin();
    }
    skipToAge15() {
      if (this.spinning || this.autoSpinning || this.currentHero.age >= PEAK_AGE) return;
      audio.unlock();
      const before = this.currentHero;
      const results = [];
      let lastResult = null;
      while (this.currentHero.age < PEAK_AGE) {
        const rolled = rollOneYear(this.currentHero, this.difficulty);
        this.currentHero = rolled.hero;
        lastResult = rolled.result;
        results.push(rolled.result);
      }
      this.notePeakReached(this.currentHero);
      this.batchSummary = summarizeBatch(before, this.currentHero, results);
      audio.playSfx(
        this.batchSummary.jackpotCount > 0 || this.batchSummary.abilitiesGained.length > 0 ? "jackpot" : "roll_lucky",
        0.6
      );
      const rs = this.getRaisingScene();
      rs?.setHeroAge(PEAK_AGE);
      rs?.celebrateRoll(
        this.batchSummary.jackpotCount > 0 || this.batchSummary.abilitiesGained.length > 0 ? "jackpot" : "lucky"
      );
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: lastResult,
        spinning: false,
        autoSpinning: false,
        batchSummary: this.batchSummary
      });
    }
    // ---- Decline flow: after a progression clear, the hero spins the
    // decline slot (all six stats lose value) before the next boss. ----
    // Round 9 (user): decline must NEVER fire in a batch. One boss
    // beaten owes exactly ONE ladder step (20 -> 30 -> ... -> 100).
    // Round 12: the debt is NOT derived from any record. The only
    // thing that arms a decline is a clear, in this session
    // (onStageClear sets pendingDecline to the next rung above the
    // age the boss was fought at). The round-11 derivation from
    // bossesBeaten/age invented debts for saved heroes — a legacy
    // 20-year-old was "owed" a decline to 30 before his first fight.
    // And no decline ever runs before the first fight (round-12
    // defect 4): since round 13 the peak IS 20, the age of the first
    // fight, so decline screens only ever show steps from 20 onward.
    enterDecline() {
      if (!this.pendingDecline) return;
      audio.unlock();
      audio.playSfx("click");
      const { fromAge, toAge } = this.pendingDecline;
      this.screen = "decline";
      this.declineSpinning = false;
      this.pendingDeclineRoll = null;
      if (this.phaserGame.scene.isActive("ActionScene")) {
        this.phaserGame.scene.stop("ActionScene");
      }
      if (!this.phaserGame.scene.isActive("RaisingScene")) {
        this.phaserGame.scene.start("RaisingScene");
      }
      this.getRaisingScene()?.setHeroAge(fromAge);
      audio.playBgm("raising");
      this.ui.setState({
        screen: "decline",
        hero: this.currentHero,
        lastRoll: null,
        spinning: false,
        modal: "none",
        declineFromAge: fromAge,
        declineToAge: toAge,
        declineDone: false,
        declineMore: false,
        agingNext: false
      });
    }
    declineSpin() {
      if (!this.pendingDecline || this.declineSpinning || this.pendingDeclineRoll) return;
      audio.unlock();
      const { fromAge, toAge } = this.pendingDecline;
      this.pendingDeclineRoll = rollDeclineYear(this.currentHero, fromAge, toAge);
      this.declineSpinning = true;
      this.declineSpinRemainingSec = 1.5;
      audio.playSfx("tick", 0.45);
      this.getRaisingScene();
      this.ui.setState({ spinning: true, lastRoll: this.pendingDeclineRoll.result });
    }
    finishDeclineSpin() {
      const pending = this.pendingDeclineRoll;
      if (!pending || !this.pendingDecline) {
        this.declineSpinning = false;
        return;
      }
      const { toAge } = this.pendingDecline;
      this.declineSpinning = false;
      this.declineSpinRemainingSec = 0;
      this.currentHero = pending.hero;
      this.nextHero = pending.hero;
      this.pendingDecline = null;
      this.pendingDeclineRoll = null;
      audio.playSfx("reel_stop", 0.4);
      if (pending.result.newAbility) audio.playSfx("jackpot", 0.7);
      else audio.playSfx("roll_normal", 0.4);
      const rs = this.getRaisingScene();
      rs?.setHeroAge(toAge);
      if (pending.result.newAbility) rs?.celebrateRoll("jackpot");
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: pending.result,
        spinning: false,
        declineDone: true,
        declineMore: false
      });
    }
    launchAction(heroIn) {
      audio.unlock();
      const hero = enterBattleAge(heroIn);
      this.currentHero = hero;
      if (this.pendingDecline) {
        this.enterDecline();
        return;
      }
      this.stopSpinTimers();
      this.notePeakReached(hero);
      this.screen = "playing";
      this.paused = false;
      this.lastScore = 0;
      this.abilitiesAtBattleStart = [...hero.abilities];
      const pickedStage = this.stageForCurrentAge(hero);
      this.currentStage = Math.max(1, Math.min(MAX_STAGE, pickedStage));
      this.nextHero = null;
      this.legendClear = false;
      if (this.phaserGame.scene.isActive("RaisingScene")) {
        this.phaserGame.scene.stop("RaisingScene");
      }
      audio.playBgm("action");
      this.phaserGame.scene.start("ActionScene", {
        hero,
        stageIndex: this.currentStage,
        autoPlay: true,
        speed: this.speed,
        difficulty: this.difficulty,
        cutin: this.cutinOn,
        // Round 14: the current hero's equipment bonuses (battle-local).
        equip: {
          atk: this.equipment.weapon?.atk ?? 0,
          def: this.equipment.armor?.def ?? 0,
          hp: this.equipment.armor?.hp ?? 0
        },
        callbacks: {
          onHudUpdate: (st, activeHero) => {
            this.lastScore = st.score;
            this.ui.setState({
              screen: this.screen,
              hero: activeHero,
              actionState: st
            });
          },
          onStageClear: (st, activeHero) => {
            this.screen = "clear";
            this.lastScore = st.score;
            setTouchControls(null);
            this.frontierStage = Math.max(this.frontierStage, this.currentStage);
            void saveFrontierStage(this.frontierStage);
            this.records = {
              bestScore: Math.max(this.records.bestScore, st.score),
              clears: this.records.clears + 1,
              totalRebirths: Math.max(this.records.totalRebirths, this.rebirths)
            };
            void saveRecords(this.records);
            this.clearsThisRun += 1;
            this.currentHero = {
              ...activeHero,
              stats: { ...activeHero.stats },
              abilities: [...activeHero.abilities],
              bossesBeaten: this.currentStage
            };
            if (this.currentStage >= MAX_STAGE) {
              this.legendClear = true;
              this.agingNext = false;
              this.nextAge = activeHero.age;
              this.pendingDecline = null;
              this.nextHero = null;
            } else {
              this.legendClear = false;
              this.nextAge = nextAgeAfter(activeHero.age);
              this.agingNext = true;
              this.pendingDecline = { fromAge: activeHero.age, toAge: this.nextAge };
              this.nextHero = null;
            }
            this.shop.coins += st.coins;
            this.saveShop();
            const gainedNames = activeHero.abilities.filter((a) => !this.abilitiesAtBattleStart.includes(a)).map((a) => ABILITIES[a].name);
            this.ui.setState({
              screen: "clear",
              hero: activeHero,
              actionState: st,
              records: this.records,
              frontierStage: this.frontierStage,
              currentStage: this.currentStage,
              nextAge: this.nextAge,
              legendClear: this.legendClear,
              agingNext: this.agingNext,
              difficulty: this.difficulty,
              generation: this.generation,
              peakStats: this.peakStats,
              walletCoins: this.shop.coins,
              battleGained: gainedNames
            });
          },
          onGameOver: (st, activeHero) => {
            this.screen = "gameover";
            this.lastScore = st.score;
            setTouchControls(null);
            this.nextHero = null;
            this.records = {
              bestScore: Math.max(this.records.bestScore, st.score),
              clears: this.records.clears,
              totalRebirths: Math.max(this.records.totalRebirths, this.rebirths)
            };
            void saveRecords(this.records);
            this.shop.coins += st.coins;
            this.saveShop();
            this.ui.setState({
              screen: "gameover",
              hero: activeHero,
              actionState: st,
              records: this.records,
              frontierStage: this.frontierStage,
              currentStage: this.currentStage,
              difficulty: this.difficulty,
              generation: this.generation,
              peakStats: this.peakStats,
              walletCoins: this.shop.coins,
              battleGained: []
            });
          }
        }
      });
      this.ui.setState({
        screen: "playing",
        hero,
        paused: false,
        modal: "none",
        currentStage: this.currentStage,
        agingNext: false,
        declineDone: false,
        difficulty: this.difficulty,
        generation: this.generation,
        peakStats: this.peakStats
      });
    }
    togglePause() {
      if (this.screen !== "playing") return;
      this.paused = !this.paused;
      this.getActionScene()?.setPaused(this.paused);
      this.ui.setState({ paused: this.paused });
    }
    // ---- In-game RL training entry (round 6) ----
    // Starts a REAL ActionScene battle driven externally: the harness
    // (rl-real/) reads the scene's percept, forces one action per
    // decision interval and steps the scene with stepSim(). The hero
    // here is a throwaway training profile — it never touches the
    // player's run state, saves or records.
    trainBattle(spec) {
      const stage = Math.max(1, Math.min(MAX_STAGE, spec.stage));
      const hero = {
        id: "train-hero",
        name: "\u5B66\u7FD2\u7528",
        // Round 11/13: stage k is fought at AGE_LADDER[k - 1] (stage 1
        // at 20, stage 9 at 100) — the training hero's age follows the
        // battle.
        age: AGE_LADDER[stage - 1],
        stats: { ...spec.stats },
        abilities: [...spec.abilities ?? []],
        grade: "A",
        rebirths: 0,
        luckyCount: 0,
        jackpotCount: 0,
        createdAt: 0,
        bossesBeaten: stage - 1
      };
      if (this.phaserGame.scene.isActive("RaisingScene")) {
        this.phaserGame.scene.stop("RaisingScene");
      }
      this.phaserGame.scene.start("ActionScene", {
        hero,
        stageIndex: stage,
        autoPlay: true,
        speed: 1,
        difficulty: Math.max(1, Math.min(6, spec.difficulty)),
        train: true,
        callbacks: {
          onHudUpdate: () => void 0,
          onStageClear: () => void 0,
          onGameOver: () => void 0
        }
      });
    }
    registerDebugHandle() {
      const controller = this;
      window.game = {
        get state() {
          const action = controller.getActionScene();
          const dbg = action?.getPlayerDebug();
          return {
            screen: controller.screen,
            score: controller.lastScore,
            boss: action?.getBossDebug() ?? null,
            lives: dbg ? dbg.hp > 0 ? 1 : 0 : 1,
            age: controller.currentHero.age,
            // Round 11: the hero's progression (how many of the nine
            // age-fixed bosses he has beaten) — used by the flow test.
            bossesBeaten: bossesBeatenOf(controller.currentHero),
            // Round 14: shop state for flow verification.
            shop: {
              coins: controller.shop.coins,
              herbs: controller.shop.herbs,
              powerPotions: controller.shop.powerPotions,
              tutorialSeen: controller.shop.tutorialSeen,
              weapon: controller.equipment.weapon?.name ?? null,
              armor: controller.equipment.armor?.name ?? null
            },
            player: {
              x: dbg?.x ?? 0,
              y: dbg?.y ?? 0,
              hp: dbg?.hp ?? controller.currentHero.stats.hp,
              maxHp: dbg?.maxHp ?? controller.currentHero.stats.hp,
              stats: { ...controller.currentHero.stats },
              abilities: [...controller.currentHero.abilities]
            }
          };
        },
        sim(seconds) {
          const action = controller.getActionScene();
          if (action) {
            action.stepSim(seconds);
          }
        },
        pause() {
          if (controller.screen === "playing" && !controller.paused) {
            controller.togglePause();
          }
        },
        resume() {
          if (controller.screen === "playing" && controller.paused) {
            controller.togglePause();
          }
        },
        // In-game RL training surface (round 6): the harness drives
        // real episodes through these; see rl-real/.
        trainBattle(spec) {
          controller.trainBattle(spec);
        },
        actionScene() {
          return controller.getActionScene();
        },
        aiDebug() {
          return controller.getActionScene()?.getAiDebug() ?? null;
        },
        rl: {
          actions: RL_ACTIONS,
          threats: RL_THREATS,
          styles: RL_STYLES,
          featuresOf: (p) => rlFeaturesOf(p),
          cellIndex: (p) => rlCellIndex(rlFeaturesOf(p)),
          actionAvailable: (a, p) => rlActionAvailable(a, p),
          requiredStatsForAge: (age, difficulty) => requiredStatsForAge(age, difficulty),
          ageLadder: AGE_LADDER
        }
      };
    }
  };
  window.addEventListener("DOMContentLoaded", () => {
    void document.fonts?.ready.finally(() => {
      new GameController();
    });
  });
})();
//# sourceMappingURL=bundle.js.map
