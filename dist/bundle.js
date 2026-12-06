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
    1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYAAQggAAAACAAAAAAAAAIQAQgghhABCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEkIooYQQQiglhBBCKCGEEEIIIYQQQgghBBACACGEEEIIIYQQQgghhABCCACEAEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghgBBCAAEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQSgghhBBKCCGEEEIIIYQQSgghhBACCACEEEAIAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQAgghhBBCCCEEAEAAAAAAAAABhBBCCCCEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEEEEIIIIQQQAggAAAAAAAAAAAIAIQQQgghlBJCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUEEIIIYQQQgghhBBCCCGEEEIIIYQQQAAgAABCAAGUUkIIIYQQQgghhBBCCAGEEEIIAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCAAEAIAAAAAAgAAhABCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQSQgghhBJCCCGEEkIIIYQQQgghhABCCAAEEAIIAYQSSgghhFJKCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEoIIYQQQgghhBBCCCEAEEAAAAAAQAghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQAggAhBBCCCEEAEIAAAQQQggAgABAAAAAAAAAAIQAAggAhBBCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCAGEEEIIIQAAQggAAABCCCCEEEIIIYQQQgghAAACCACEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCEAAEAAAQAAQAgBhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBJCCCGEEEIIIYQSQgghhBBCCAGAAEAIIYQQQgghhBBKCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlBBCCCGUEkIIIZQQQgghhBJCCCGEEEIIIYAQQgghlFBKCCGEEEoIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgABhBBCCCEEAEAAAIQAQAAAAABAAAAAAAAAAIQQQggBhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIJYQQQighhBBCKCGEEEIIIQQQQgghhBBAAAGEEEIIIYQQQgghhBBACACEEEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAhABCCCGEEEIIAYAQQgggABAAAAAAAEAIAAAAQAABhBBCCAEEEAAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIAIYQQQgghBBBAAAGEEEIIAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCACGEEEIIIYQQQgABgBBCCAEEEAAAAIAAAAABhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEEEEAIAQAAQAAgAAAAAAAAAAAAAJQSQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUEEIIIZQQQgghhBBCCCEEEEIIIAAQAAABBBBACAGUEEIIIZQQQgghABBAAAGEAEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgABABAACAAEEAIAAAQQAAABhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIRSQgkhlFBCCSGEEEIIIQQQQggBBBBCAAGEEEAIAZRQQgghhFBKCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEkoIIYQQQgghhBBCACAEEAAAIYAQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAABhBBACCEEEEIAAQAQAAAAAAAAAAAAAEAAAIQQQAgBhBBACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghBBBCAAEEEEIIIQAQQAgAABBAACGEEEIIIYQQQgghBABAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghBABCACEEAEAAAQQQQAgAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIAYQQQAghhBBACCEEAEAIAYQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlBJCKSGUUEIJIZQSQgghBBBCCCGEEEIIIQQQQgghlFBCCCWUUkoIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAAABBBCCCEAAAAAAAAAAAAAAABAAAAAAAAAAAAAQAABhBBAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghBAAAAAAAAAAAAAQQQAghBBBCCACEEEAIIYQQQgghBBBAAAEEEEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAABBACAEEAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAhAAAAAAAEAIAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAghhBBCCCEAAAAAAAAAAAAAABBACCGEEEAAAYQQQAAhhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBCCAGEEEAIIQAAAAAAAAAAAAAAAEAAAIQAAAAABBBCCAGEEEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAABBAAAAAAAAAAAAAAAAAAAAAAAACEAAAAAAIQQQAgAhBBCAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACUEEIIIZQQQggBAAAAAAAAAAAAAAQQQAgAAABAAACEEEIIIYQQQAghAABAAAEAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBACCGEEAIAIQAAAAAAAAAAAAAAAAAAAQAAAAgAhBBCAACEEEIIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAABBBCCCAEEEAIAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEAIIQAAAAAAAAAAAACEAEAIIIQAQAABhBBACCEEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAQgABBABAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAQQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIIQQQQgAhAAAAAAAAAAAAAAAAQAgBAABAACGEEEIIIYQQQAAhAAAAACEAAEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAhABACCEAEEAIIQAAAAAAAAAAAAAAAEAAIQAAAAAAhBBACCEEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAEAAAAAAAAAABBBACAEEAEAIIYQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFBAKSWEEEAJJQAAAAAAAAAAAACEEEAIIYQQQAghhBBCCaWEEEIpoQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAABhBAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAABBBBAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAEIIIYQQQAghAAAAAAAAAAAAAIQAQgghBABCAACEEEAIIYQQQgghAABAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCAEAAAAAAAAAAAAAAABAACEAAEAAIYQQQAgBhBBCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhABCCAEEAEAIAQAAAAAAAAAAAAAAAAAAAIAAQAgAhABAAACEEEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAAAAhBABACAEAAAAAAAAAAAAAAABAAAAAAEAAAAQAQAgBhBBACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAQAghAAAAAACEEEAIIYQQQgghBABACAEEAEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAABBBAACGEEEAAAQAAAAAAAAAAAAAAAEAIAAAAAAgAhABAAAGEAEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAghhBBCCCEAAAAAAAAAAAAAABBCCAGEAEIIIIQQQAghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBACAEEEEAIIAAAAAAAAAAAAAAEAEAIIQQQQAAAhBBACCEEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIIYQQQAghAAAAAAAAAAAAAAAQQgABBBBCCCGEAEAIIYQQQAgBAAAAAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAhABACCGEAEAAIQAAAAAAAAAAAAAEEAAAAAQAAAAAhABACAAEEEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    2: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGAAEIIAAAQQgghAABAAAEAAAAIAYQQQggghBBCCAGEAAIIIIQAQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQAQAghhAAACCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQggghAACCCAAAAIAIAAAAAAAhABCCCGEEAIAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEAIIIQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQAgghhABCACCEAAAIAAQAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEEAEAIIIQAQggBgAAAAACAAEAAAIQAQgghhBBCCCEAEAIIAIQQAggBAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIIQQQgghhABCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQggghBBCAAGAAEIIAAAQQAABhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEAIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEAEIIAIAAQAgAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAQAgghBBACCGAAAAAAIAAAAAAAAAAAAAAAAAAAAQAQAgABABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIIQQQgggBAAACAAEAEAIAAAAAAAAAAAAAACAAEIIIIQAQggAgAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQAQAgghBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEAEAIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggBhBBCCCEEEAIAAQAQQAAAAAAAAAGEEAAIAAQQQgABBBBAACEAEEAAAYAAQggBAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCAGEEEIIIIQAQAghBBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCACGEEEIIIQQQQgAhBAAAAAAAEAIAIAAAAgAAABBAACAEAEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQAgghABAAAAGEAEAAAIQAAAgAhABCACGEAEIIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEAAAAAAQAABAABACAEEEEAAAQQQQAgABABCCAEEEEIIAQAQQgABAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBAAAGEEEIAAYQQQgghhBBCCCEEEEIIAYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQggBBBACAAGEEEAIAAQQQggBhABCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgAhhBBCACGEAEAIIIQAQggBhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAgBABACAGAAAAAAAAAAAABAAAAAAAAAAAAAAAAQAAABAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIIYQQQgggAABAAAAAAEAAAAAAAAAAAAAAAAAAAAAIAQAAQAAghAAAAAAAAAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgAhBABCAAGEEEIIIQQAQAgBhBBCCCGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgAhhBBCCCGEAEIIIYQQQgghhBBCCCGEEEIIIYQQQgAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAgBAABACAEAAAAAAAAAAAAAAABACAEAAEAAAQQAQAABBABACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIAYQQQgghAAAAAAAAAAAAAIQQQgghhABACCCEEEAIAYQQQgghhBBACAGEAEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAhBAAAAEEEAAAAQAAAAAAAAAAAAAAAAAAAAAQAgAAABAAACAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAABBBCCCEEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAEEAIAAYQAAAghhABCAAAEAEIAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAgBhBBCCAEAAAAAAAAAAAAABABACAEAEEAAAQQQQAABAABAAAEAAAAIAQAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIIYQQQgghAAAAAAAAAAAAAAQQQAghBBBACCGEAEAIIYQQQgAhhBBCCCGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBACCGEEEIIIQAAAAAAAAAAAAAEAEAIIQQAQAgAABBACCEAEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEAEAIIYQQQgghhBBCCCGEEEAIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBACCGEEEIIIQAAAAAAAAAAAAAEAEAIIYQAQAABhBBCCCEEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAEAIAIQAQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAYAAAAABhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBACCEEEEAIAQAAAAAAAAAAAAAEAEAAIYQAQAABAABCCAGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAABBBACAEEAEAIAYQQQggBhBBCCCGEEEIIIYQQQggBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQAghhBBCCCEEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAgBBABACAAAAAAAAAAAAAAAABBAACGEEAAAAAAAQAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQAghhBBCCCGEEEIIIYQQQgghhBBACAGEAEIAAQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBAAAAEEEAAAAAAAAAAAAAAAAAAEAAAAAAQAAAAAAAAAAAEAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhABACCGEAEAIIYQQQgghhBBCCCGEAEAIAIAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCACGEEEIIIQAAAAAAAAAAAAAEEAAAAQQAAAAhhABACCEEEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQggAgBBCCAAAAAAAAAAAAAAAhBBACAGAAEAIAAAAQAgBgABACCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQAQAghBAAACACEAEAIAYQQQgghBBBCCAGEEEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBACCGEEEIIIQAAAAAAAAAAAACEAAAAIYQAQAghhABACCGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEAEAIIYQQQAghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAEAEAIIYQAQAghBBBACCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEAAAAIQQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAhAAAAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABABACCGEAEIIAQAAAAAAAAAAAAAEAAAAAIQAAAAAAABACAEEAEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAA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DQBktABkLgFk9QFkDABkFwBkZgBkAAJkDABktgBkkQBkAAJk6gBkDABkUgBkDABkbwJkkgFkWQFkDABkIgBkZgBkDQBkLANkNwNk4AFkgAJkkQFkDQBk9QFkUwBkMAFkyQBkLgFkhgBkDgBkCwJkDABkDQBkDQBkkQFkWQFkyAFkDQBkDABkDQBkFwBkewBkIgBkDABkewBkywBk9AJkEwJkIgBkIgBkDABkDABkUQBkZgBk9QFkDABkDQBkDABkWgJkDABkkQFkDABkbABkLQFkFwBkLQFkZAFkJANknQFkQgNkPQJkDABkeABkewBkWgFkFwBkIgBkLQFkZgBkLQFkDQBkDABk0gBkDABkWQJkoABkFwBk6gBkIQNkZAFkDQBkDABkWQJkZgBkkQFkLQFkWQFkDABk9QFkyQBkgABkZgBkDQBkLQFkIQNkZQJknQBkDABk6gBkyQBkWgFkNQNkZgBkGAJk9QFk1wFkcAFk4AFkwgFk1QBkDABkFgJkGABkqgBkewBk/gFkDwJkZwNkggBkDQBkIgNkkgFk2gBk+gFkhgBkLQFkHABkNQNk2QBkXgFkDQBkZgBknQFkDABkkgBkZAJkVABkZgBkyQBkZgBkOAFkUQBkLQFkRAJkLQFk",
    3: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggghBBCCCGAAAAIAYQAAAAAAAAAAAAAAAAAAIQAQgAghAACACAAAAAAAAAAAAAAhBBCCCCEEAIIIQAAAAAAAAAAAACEUEoIpYQQSgihhBBCCCGEEEIIIQAAAgAgBAAACACEEEIIIYQQQgghhBBKAACEEEoIAIQSSgihhBBKCKEAAAAAAAAAAAAAhABCCCGEAEIIIQAAAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEEIAIYQAQgghAAAAAAAAAAAAAJQSQighhBBKKSGEEEIIIYQAQgghABACAAAAAAAAAIQAAgghhBBCCCEAAAAAAAAAAAAAlBJCCCGEEEIJIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgBBCCCCEEEIIIQAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAEIIAAQQQgggAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEAEIAAAAQAgAAAAAAAAAAAAAAAIQAAAABgAACAAEAAAAAAAAAAAAAhBBCCCGEEEIIIAAAAAAAAAAAAACEUEoIIYQQSgghhBBCCAGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghgABCCCCEEEoAIIRQQgghhFBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQAAAAAAABCAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAJRSSgghlFJKCCGEEEIIIZQSQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAlFJCCCGUEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEUEIIIQQAQAAgBBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgAhhBBACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAhBACAAEEEEAIIQAAAAAAAAAAAACEEEIIIYQQQgghBAACACCEAEIIIQAAAAAAAAAAAACEAAIIIYQAQgggAABAAAAEAEAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYAAQggAABBCCAAAAEIIIQAAQAgBAAAAAAAAAAAAAAAAAAAAAAAAAACUEEIIIYQQQgghAAAAAAAAAAAAAJQQSgghhFBCCCGEEEIIAYQQQAghBABACAAAAEAIIYQQQgghhABCCCEAAAAAAAAAAAAAhFBCCCGEUEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFBKCKWEEEIppYRASgghhBBCCCGEEEAIIYAAQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIJJYRQQighAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIRQQgAFhBBCCCEEAAAAAAAQAAAAAAAAAAAAAAAAAIQAQAAAABBACAAAAAAAAAAAAAAABFBCCAEEEEAIIQAAAAAAAAAAAACEEEIIpYRQSgihhBBCCCGEEEAIIQQQQAABhABAACGEEEIIIYQQQgghhBBCAAGEEEIIIYRQQgghhBBCCCEAAAAAAAAAAAAAABBACAGEEEIIIQAAAAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEEAIAQQQQggAAAAAAAAAAAAAAIQQQgghhFBCCKWEEEIAAYQQQgggBAAAAAAAAAAAAIQQQgghhBBACCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEAAAAIQQAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEEEAAAAAAAAAAAAAAAAAAAAAAAAAQAAgAAAAAAAAEAAAAAAAAAAAAAhBBCAAEEEEAIAQAAAAAAAAAAAACEEEIIIYQQQgghhBBCACCEEEIIAQAQAAABAAAAAAGEEEIIIYQQQgghhBBACACEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAAhFBCCCGEUEoIIQQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYBQQAghAAAAAAAAAAAAAIRQQgghlFBCCCGEEEIIAYQQQgghAAAAAAAAAAAAAIQQQgghhBBCAAEAAAAAAAAAAAAAlBJCCCGEUEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAQAAhAABACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIQQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgABBBBAAAEAAAAAAAAAAAAgAAAAAAAAAAAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAABAACAEEEEAAAQAAAAAAAAAAAACEEEAIAYQQQggBABBCAACEAAAIIQAAAAAAAAAAAAAEAEIAAQQAQAgABAAAAACEAAAAAIQQQgghhBBACCEAAAAAAAAAAAAAhFBCCAGEEEIIIQQQQAAAAABCCAEAAEIIAQAAQAgBAAAAAAAAAAAAAAAAAAAAAAAAAACUEEIIIYQQQgghAAAAAAAAAAAAAIRQSgghhFBKCCGEEEIIIYQQQAghAAAAACAAAEAIAIQQQgghhBBCCCEAAAAAAAAAAAAAlFBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhFBKCSWEEEoppYQQQggBhBBCCCEEAEAIoQAAQAglAAAAAAAAAAAAAAAAAAAAAAAAAACEUEIJIYRQQgkhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQAgAABBAAAEAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAEAIAAAAAAAAAAAAAAAEEEAIIYQQQgghAAAAAAAAAAAAAAQAAAAhAAAAACEEEEAIAYQAQAABAAAAAAEAAAAAIQQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAghBABACCAAAAAAAAAAAAAAAABACAAAAAAAAAAAQAABBAAACAEAAAAAAAAAAAAABBBACAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAEEEAAIQAQQAABAAAAAAAAAAAAAAAQAAABAABAACGEEEAAIYQQQAAgAAAAACEEEAAAAAAAQAABBBBACAEAAAAAAAAAAAAAAEAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAghBBBACAAAAAAAAAAAAAAAAABAAAAAAEAIAYQQQAgghABACCEAAAAAAAAAAAAAAABACCEAAEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAEEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAEAAAAAAQAAAAAAAAAAAAAAEEAIIQQAQAggAAAAAAAAAAAAAAAAAAAAAAAAAACEAEAAAAQAQAgAAAAAAAAAAAAAAAAAQAghABBAACEAAAAAAAAAAAAABABACCEAAEAIIQAAAAAAAAAAAAAAAEAAAQAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAIIQAAQAghAAAAAAAAAAAAAAQQQAghhBBCACEAAAAAAAAAAAAAAAACCAAAAAAAAQAAAAgAhABAAAAAAAAAAAAAAAAAhBBACCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAKSUAAEApJQAAAAAAAAAAAAAAAEApIQAAQCkhAAAAAAAAAAAAAAAAAAAAAAAAAAAEAEAJIQQQQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAACEEEAAIYQQQAgBAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAAIYQQQAgAAAAAAAAAAAAAAAAQQAghAABACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAgBhABCCAAAAAAAAAAAAAAAgABAAACEAAAAAIQQQAABhBBCCAEAAAAAAAAAAAAABABAAAEEEEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAQQAAAAABAAAAAAAAAAAAAAAAAAAAAAACAAAEAAAAQAAAAAAAAAAAAAAEEAAAIAQQAAgAAAAAAAAAAAAAAAQAAABABACCCAEEAAAAIQQQgAAAAAAAAEAAAAAAAAAAAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAQAgBBBBACAAAAAAAAAAAAAAAAABAAAEAAEAAAAQQQAAhhBBCCCEAAAAAAAAAAAAAhABACAGEAEIIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAQAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEAAAAAAQAAAAAAAAAAAAAAAAAAAQAgAAABACAEAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAQAAAAAAAAAAAAAAAAAAAIQQQAgBhBBCAAEAAAAAAAAAAAAAhABCCACEAAIAAIQQQgAAhBBCCAAAAAAAAAAAAAAAhBBCAAGEEEAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAKaUAAEAIoQAAAAAAAAAAAAAAAEApIQAAQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAIIQAAQAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhgBklQFkAAJkZgBkkQFkkQFknAFkuwBkQAFkFwBkLQFkyQJkZgBkDQBkUgNkDABkIgBknAFkyQBkyQBkFwBkZAFkDABkFwBkDgFkewBkfABkRAFk6gBk1QBkkQFkywBkkQFkewBkkQFkyQBkewBkhgBkDABk9QFkLgFkewBk9QBkzABk3gFk9gFkDABkfQBk1QBkxgJkzwFkwwFkZQJkfgJkkQFkzgJkggBk1QJktgBkWgFkGQFkLQFktABkZgFk9gBktgBkVAFkGwFk4AFkkQFkLQFkCwJkDABk3gJkywBkDQBkXgFkGwFkkQBkFgJkLQFk1QBkDABk6gBkfABkGwBkaQBkUgNkQwBktABklQFkYgJkWQJktwBkkQBkWgFkuQBkywBkhgBklgBkgAFk1QBkZgBkZgBkewBkkQFkkQFkhgBkewBkZgBkZgBk1QBk6gBkZgBkewBkZAFkDABkJABkNwJkkQFkHAFk8AJk0gBkzQFkDABkZwBkyAFkmQBk6gJkfABkhgBkJANkFwBkGQFk9QFknAFkyQBkLQFkZwBkLQBkkQFk6gBkDANkZgBkOgFk6gBkLgFkyQBkLQFkDABkZgBkpwFk1QBkDQBkDABk9gFkDQBkDQBkLQFkRAFkvQJkLQFkewBkAAJkjgBkyQBkkwBkDABk8QBkpwFkbAJkdgJkDABkZwBk1AFkzgJk2gBkmQBkfgFkOAFktwBkyQBkfQFkDABktwBkLQFkkQFk0gBkhgBkeABk1QBkZgBkkQFkkQFkWQFkWQFkDABkZgBkDQBkDABk6gBkewBkLQFkkQFkyAFkZgBkDQBkFwBkDABkhgBkZwBkIgBkewBk6gBkIwNkDABkfABk2QFkhgBk5AJkyQBk3gJk+AJkZAFkcgFkDABkDQNkeABkgAFkUgBkgAFk3gJkDQBkyAFkLwNkIgJkHwBk1QBkkQFkkQFkHgFkWQJkywBkLQFklgBkRgJkIwNk0gBkDQBkAAJkkQFkZgBkZgBkkQFkDABkyQBkewBkFwBkDABkyQBkDQBkLQFkkQFk4AFkyQBkyQBkBAFkUQBkkQFkVAFkDgFkLQFkZgBkZgFkEQFkhABkFgJkLQFkFwBkDABkyQBkZgBkyQBkDQBk6gBkDABkewBkGABkvQJkDABkZgBkhgBkFwBkLgFkkQFkWQJkAAJkewBk0gBkLgFkIgBkHwBkDABkLQFk1QBk0gBktABkDgBkewBk6wBkDABkzAFkqAJkZAJkpAFktABkQAFknQBkOAFkDQBkeABkNgFkZgBkOwFkeABkRwFklgBkpAFkWgJkggBkkQFkqgBkewBkFwBkywBk2gBkyQBkZwBkDABknAFknABkkQFkIABkSQBkrwFkZgBkkQFkNQNkSAFkmABkOAFkhgBkOAFkDABkZgBkLQFkIQNkyQBkOAFkDABkewBkDQBkDABkZgBkewBkywBkFwBkjABkGQFkjABkewBk4gFk1gBkygJkVABkigJkGAFkyQBkNQBkDQBk9gFkyQBkfAFkZgBkZQFkVwBkxgJkyQBkLQFkWQJkRAFkAAJkCAJkUQBkLQFk9QFk/gFkbABkkQBkHABkAgFkkQFkZgBkhgBkyQBkFwBk6gBkpQFkmABkLQFkyQBk1QBkZAJkZgBkvwJkMAFk9gFkHABk6gBkNQNkewBk9QBkyQBkkQFknQFkewBkxAFkDQBknwFknAFkFQBkRgFkygFkrQJkyQBkyQBkGwFkggBkgABkZgBkQAFkLQFkUQBkLQFklgBkXgFk4AFkpwFkIgBkmgFkYAJkkQFkZgBkDQBkZgBkhgBkaABkOAFk1QBkRAFkZgBkDQBkewBkewBkQwNkSQBk9wFkVANkewJklQFkZgBkcgFkWQFkhgBkywBkZwBkewBkMAFkIgBkmQBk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yQBkyQBkhgBkIgBkDABkewBkDABkewBkkQFkKQBkZgBkXgNkRAFkDABk9gFkawBkFwBkZgBkDQBkfABkZgBkkQFkDABkswFkkgFkWQFkDABkFwBkOAFkLQNkLQFkDABkewBkDABkewBkkQFkIQNkyQBkFwBk9QFkZgBkNwNkkQFkDABk0gBkewBkFwBkkQFkWgJkDABkkQFkyQBkFwBkyQBkDABkDABkvgJkLQBkDABknQFkFwBkewBkDQBkWQFkewBkkQFkDQBkkQFkDQBk9QFkhgBkWQFkDQBkIQNkUQBkLQFkFwBkFwBkIgBkyQBkFwBkFwBkZQFkkQFkewBkIQNkXgNkDABknAFk9QFkIQNkDABkFwBkAQJkkQFk9QFkZAJkRAFkhgBkkQFktwBkIgBkDQBkyQBkZgBkZgBkDABkZgBkDQBk9QFk1QBk6gBkDQBkDABkIQNkDQBkDABkSQBkZgBkpAFkCwJk0gBkWQFkFwBkDABkDQBkewBkDABkyQBkBAFkZgBkiABkZgBkOAJk9QFkmQBkKgNkIgNkfAFkFwBk+gBk9QFkAQJkyQBkDABkfQFkDQBk9gFkqgBktgBkZgBkigBkFwBkCQJkOgFkFwBkogBkIQNkagFkbABkcAFkDABkewBkfwBkQAFk2gBktwBkIwBkDQBkIgBkZAFkFwBkDQBkswFkigJkLQFk6gBkFwBkDABkhgBkLQFkIgBkZAFkDABkDQBkZwBkIwBkZgBkIwNkRAFkWgFkQgNkDABkDQBkswFkIgBkWQJk1QBk1QBkOAFkDQBkZwBkZAFkDQBkWgJkLQFk9QFkewBkDQBk6gBkDABkDQBkDABkDQBkywBkWQFkZAFkDgBkewBkDABkhgBkWQFkewBk6gBkIgBkWQFkDABkWgFkZgBkewBkhgBkewBkewBkFwBkewBkIwBkIwBk9QFkFwBkWQFkkQFk6gBkDQBkDABkWQJkfABkFwBk6gBkDABkewBkZAFkLANkfABkDABkFwBkDABkDABkWQFkhgBkZwBkDABkIgBkyQBkewBkDABkIwBkFwBkZwBkLQFkZgBkZgBkewBkWQFkDQBkDABkDABkyQBkWQFkIwBkvgJkFgJkDABkWQFkGABkhgBkDABkWQFkFwBkDQBkkQBkDABkIQNk6wBkLgFkegFkFwBkyQBkDABkhgBkDQBk9QFkyQBkewBkDQBkewBkDABkWQFkbwJkDABkDQBkFwBkewBkDABk1QBk9QFkZAFkLQFkDABkyQBkDABkkQFkWQFkDABkhgBkDABkDABkAAJkFwBkDABkDABkDABkDQBkDABkWQFkDQBk6wBkDABkbwFkDgBkFwBkWQFkyAFkewBk0wFkDQBkLQFkkQFkGABk9gFkZgBkFwBkWQJkWQFkyQBkDQBkDABkLQFkyQJkyAFkOwNkQgNkggBkZgBkMgJk9QFkIgJkOgFkeABkLQFkEAJkYAFkLQFkUgBkywBkigBkDABkCQJkDABkIgNkiQBkGAFkZwBkbQJkfgFkDABkhwBktgBktgBkAQJk",
    4: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggghBBCCCGEEAIIIIQAAgggAAAAAAAAAAAAAIQQQggghBBCCCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQAgAhBBACCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCACEAEIIIYQQAAghhABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBACCCGAAEIIAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBAACGEEAIIIYQQQgAghBACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIIQAQgggAAAACAAAEAIAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQAghBABACCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCAAEAIAAQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCACEEEIIIIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGAAAIAAYQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAQggghBBCCCGAAAIAAIQAQgggAAACCAAAAAAIAIAAQggggBACCCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQAQAABAAAAACGEEEIIIYQQQgghgABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGAAAAIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCAGEEEIIIIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggBhBBCCCGAEAIAAAAQQgAAAABAAAAAEEAIIYQQQggghBBACAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQAgBhABCCCGEEEIIIYQQQgghhBBCCAGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAABBCACEAEEIAIQQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBACCGEEEIIAYQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBAAAACEEEIIIQAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBACCGEEEAIIAAAQAABABBAAAEAEEIAAIQQQggBhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIQQAQggBhABACACEEEIIIYQQQgghhBBCCCGEEEIIAQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQQQQAAhBBBAAAGAAEIIAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBACAGEEEIIIIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCACGEEEIIIYQQQAAhBBBAACEEEEIAAYAAQAAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQgghgBBCACEEAEAAAIAAQAABABAAAAAAAEAAAAAAAAABAABAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEAAIAAAQAgABAAAAAGEEEIIIYQQQAgBBAAAAAGEAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCAGEEEIIIYQQQgghhBBCCCEEAAAAAQAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIAAYQQQgghhBBCCCGEAEAIIYQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEAIIQQAQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAAAAEAAAAAAAAAAAAAAABACAAAEEAIAIQQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQAghhBBACCCEEEIAIYQQQgghAABAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQgghBABCCAEAAAAAAAAAAAAAhBBACCGEEEAIAIQQAgABgBBCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAABBBAAAAEAAAAAAAAAAAAAAABACAEAAEAAAAAAQAABBBBAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBACCGEEEIIIYQQQggBhBBAAAEAEEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBACCGEAEAAAYQQQAghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBAAAGAAEAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAABAAAAAAAAAAAAAAAAAAAAABAAAAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAIAAQAgBAAAAAAAAAAAAAIQAAAAABABAAAAEAEAIAAQQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBAACGEEEAIIYQQQgAhhBBCCAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBACCEAEEAIIQAAAAAAAAAAAAAAAEAIIQAAQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQAAABhAAAAAAAAAAAAAAAAAAABBAAAAAAAEAAAIQQAAAABBACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEAEIIIQQQQgAhAAAAAAAAAAAAAAQQQAghABBCCAGEEEIIIYQQQgghAABACAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghBBBACCEAAAAAAAAAAAAAhBBACCGEAEAIIYQQQAAhhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAgAAABACAAAAAAAAAAAAAAAAABACAEAAEAIAAAAQAABAABACCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBAACGEEEIIIYQQQggBABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghBBBCCCEAAAAAAAAAAAAAhABACCGAAAAIAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAAAAAAAAAAAAAAAAAABAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAEAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAIQAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    5: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEAAIAAIQAAAABAAAAAAEAAAAAAIQQAAAAhBBACCGEAAAIIYQQQAgAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCACCEEEIIIQAAQAgBhABAACGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQAAgAghABCCCAAAAAIAIQAAgggAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQggghBBCCCGEEEIIAIQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhABCCCCEEEAIAIAAQAgAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgAAhBBCAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAQAgAAAAAAAACEAEAAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIAYQQQggAhAAAACCEEAIAAAAAAAAAAAAAAACEAEIIIIQAQgAhhBBCACCEEEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQAQgghhABCCACEEAAAIAQQAAgAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEAEIIIIQQQggghBBCACGEEEIIIIQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCCEEEIIIYQAQggAhAAACAAAAEAIAAAAQAgAAAAAAAAAAAAAAIQQQggghBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCCEAEIAIIQAQgAAABACAAEEEEIAAIQAAgAAhAACCACEEEIIAIQQQgggAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYAAQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggBhBBCCAGEEAIAAAQAAAAAABAAAAAAAAAAAAAQAAABBBBCCAAEEEAIAYQQQggBAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCAAGEAEAAAYQAQggghABACAGEEEIAAYQQQAghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQAQAABABACACEEEEIIAAQAQggAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIAYQQQggAhBBCCCGEEEAIIIQQQggBhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgAhBBBACACEEEAIIQQQQAgBAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQAAAhAAAAAAAAAAAAAQAQAAAAAAAAAAAAAAAAAQQAAAAAAAAAAAEEAAIAYQAAgABAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIAYQQQggAAAAAAACEAAAAAAAAAAAAAAAAAACEAEIAAIQAAAABhBBCACGEEEIIAQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQAAAhABACACEEEAIAYQAQgggAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIAIQQQAghhBBCCAGEEEIIAYQQQgghhBBACCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghBBBACCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBACCGEEEIIAYQAQAgABABACAAAAAAAAAQAQAgAAAAAAAAAAAAAAIQQQAgBhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgABhBBCCAGEAEAAAAQAAgAABBBCAAEEAAAIAAQQQAggAAAAAACEEEAIAYQQQgAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBACCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAABBBBCACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABACAAEEEAIAIAQQAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAEEEAIIYQQQAgBAAAAAAAAAAAAAAQAQAAhAABACAAEEAIAAYAAQAABBBBACCGEEEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAABBBACCGEEEIIIQAAAAAAAAAAAAAEAEIAIQQAQAAAAAAAAAAAAAAAAAQQQgABBBBACCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAABABACCGEEEIIIQQQAgAhhBBCAAGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBACCGEEEAIIQQAAAAAAAAAAAAEEEIIIQQQQAghAAAAAAAAAAAAAIQQQAghBBBACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEEEAAIAQQQAghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEAIAYAAAAAABABACCGEEEAAAQAAAAAAAAAAAAAAAAAAAAAAAAAABBBCCCGEEEAIIQAAAAAAAAAAAAAAAEAAAQAAQAAAAAAAAAAAAAAAAIAQQAghBBBACCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAABBBCACEEEEAAAIQQQAABhBBAAAGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEAEAIIQQAQAghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBACCEAAEAIIQAAAAAAAAAAAAAEAAAAAAQQAAAAAAAAAAAAAAAAAAQQQAggBBBACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAQAQAABhABACAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAQAABAAAAACAEAEAAAQQAQAAhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEAIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAgBAABACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAABAAAAAAEAIAAAAQAABAAAAAAAAAAAAAAAAAAAAAAAAAACEAEAIAAQQQAgAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAEAAAIQAAAAAhBBAAAEEAEAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBAAACEEEAIIAAQQAghhBBACAGEEEAAAQAAQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAACEAAEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAhAABAACEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAgAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAhAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIIQQQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAEAEAIIYQAQAAgBBBACAAEEEAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAEAAAAIAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAABACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAQQQAghhBBCCAEAAAAAAAAAAAAAAABACAEAAEAAAAQQQAgghBBACCEEEEAIIYQQQAghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABACCEAAEAAIQAAAAAAAAAAAAAAAEAIIQAAQAgBAAAAAAAAAAAAAAQAQgghAABACCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    6: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD///////////////////////////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////4QQQggh/////////////////////////////////wAAAAAAAAAAAAD///////////////////////////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD//////////////////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGMMcYYY///////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGMMcYYYwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD/////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf///////////////////////////////////////wAAAAAAAAAAAACEEEIIIYQQQgghxhhjjDGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////4QQQggh////////////////////////////////////////AAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD//////8YYY4wxAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH//////////////////////////wAAAAAAAAAAAACEEEIIIYQQQggh/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxhhjjDGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf////////////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKwFkKwFkHwE2KwFkKwFkKwFkKwFkOwM2KwFkKwFkKwFkKwFkyQE2KwFkKwFkewFbewFb2wBAewFbewFbKwFkKwFkKwFkKwFkKwFkKwFkKwFkjwFkKwFkKwFkrQE3rQE3EQJArQE3rQE3KwFkKwFkjwFkrQE3KwFkHQBJHQBJuwA/HQBJHQBJHQBJHQBJ7QA2HQBJHQBJHQBJHQBJ2QA2HQBJHQBJHQBJHQBJKwFkHQBJHQBJHQBJHQBJ2wBSHQBJHQBJ7wBA7wBA2wBJ7wBA7wBAHQBJHQBJEwBJ7wBAHQBJHQBJHQBJjwFkHQBJHQBJ+QBJlQBAOQA1GQI25wE/bwE2pwA2JQJJ2wBJEwA3WQMsgQBAHwFIPwFJSwI/jwFkmQFARQM2mQFAmQFAmQFARwNAVwJkjwFkbQBJPwFSHwE2HQBJIQFSFwFbDwI/0QA38wFktQE1JQI3twE38wFkewFbowFA3wFbKwFkKwFkIQFAKwFkKwFkKwFkKwFkPwFAKwFkKwFkKwFkKwFkWwM3KwFkKwFkKwFkKwFkKwFkKwFkKwFkYwBkYwBk2wBSKwFkYwBkKwFkKwFkPQE/KwFkKwFkEQJSEQJSOwBSEQJSEQJSKwFkKwFkZwFJKwFkKwFkHwE/MQM2owFJowFJowFJjwFkKwFkiwBAHwFIPwE3VwJkIQFSIQFS2wBJEQJbBwJJ+QBJdQJJdQJJdQJJdQJJjwFknwBAXQE3KwFkKwFk2wBJ2wBJ2wBJPwE3VwJk/QFb8AArSgMr+AA1HAE+SgMrnAE1rQFA7QA2rQFArQFA+AA++wA1HQI1+wA1+wA12wBS7wBSOwE+7QA/8wA+CAEhcAI12QBRZAIscAI1RAE1aQI1RAErOAE1XQE3qQErTwM1mAAr5wE2+QA3ZwFSsAE2owArsAErXQFA0AA1DAA1FwFS0QBbDAA1SQFS7QBItwA1fgE17QBIAQFI1wA2DwJI2QA+1wA2NQFASQFS1wArCwI1SQFSHwFIDAArfwAsGAEsDAArOAEs7QBRdAE+7gA+7gAr+wA/OwM+EQJJEQJACAIsGwJAQgI+GQJIGwE/RQM2SAM2SAM23wFbSAM2SAM2WwE/WwE/3wFbWwE/WwE/2wE+WQMrJAIrWQMrWQMr/QArjwFkmgArjwFkjwFkCAE+KQA+6QFS5wEsKQA+VgE/kwE1oQE2VgE2kwE1oQFRCQEs3wFbCQEsCQEstQFRpwErOwErpwErpwErgQBAgQBAOwM2gQBAgQBAQQFIQQFIRwFIQQFIQQFICQJICQJIEAI1CQJICQJI2wBA0AArGgIi2wBb0AArMwNJ0AAr0AA12wBS0AAr2wBASQFJQAMrNgFHSQFJAAIsRQI1AgEsaQA1RQI1AQI19gEsQwJb2wBb9gEsZAI1zgFITwM/zgFIzgFIZAI1zgFI6gArzgFIzgFIJAI1JAI15QE1JAI1JAI1ZAI1zgFISQM1zgFIzgFIZAI1zgFI1AE+zgFIzgFIsAE+sAE+1AE+sAE+sAE+qwE2qwE2ogEsqwE2qwE2ZAI1sAE+tgErzgFIzgFIzwA2zwA20gA1zwA2zwA2RwE2RwE2NwMsRwE2RwE2IAA+2QBREQJJAwFA2QBRQQE1QQE1CwI1QQE1QQE1eAAr2QBRNQMs2QBR2QBRIAA+RQM/7QA2KwFkRQM/+gA++gA+EAJIAwFA+gA+ZwFJZwFJGgI+ZwFJZwFJHAErjgA13wFbjgA1jgA1WwE/XQFJmQFJXQFJXQFJrQFJuAArywFJuAAruAArtwE3WQEsywFAYgErWQEs8wFk8wFkoQFR0wFI8wFknQE18wFktQE/rQFb8wFk8wFkywFAJQJAqwE+ywFAmQA+WwEr8wFkHwI1VgM1GAErZgAsawA+KwFkZgAsFwAsQAMsPQFIPQFIQAMsngA+HQErVwJkAwFSHQErSQFARQE1FAI1SQFSRQE1gQBStgA1FwFSKwFktgA1PQFI1QA+RwE1NQM11QA+BwJAPAJRMwAiVwJkEQJSmAA+FAI1ZwE3GwJSFAI11gA+1gA+rAE+1gA+1gA++AA15wAitQFI5wAi5wAirQFbrQFbyQFIrQFbrQFb5wAr5wArSAI15wAr5wAr1gA+rQFAqwFRrQFArQFA7AArjwBIWwE2jwBIjwBIKwFkpQE1IgI1pQE1pQE1pwErhgArFgI0hgArhgAr0AA+tAArLAMrtAArtAArSQFSSQFSRwE/SQFSSQFS+wAi+wAiBQJR+wAi+wAijwFkjwFkGQItjwFkjwFkyQBIDAAsawAszwA/DAAsPQE/ZwArIAA1ZwArZwArCQIsCQIsVwJkCQIsCQIsGwJJGwJJTQJSEwIsGwJJmgEsqwFRlwFIqwFRqwFR8wA18wA1XQFS8wA18wA12QA/2QA/lQBA2QA/2QA/5gA/5gA/ywA/5gA/5gA/mgEsqwFRKQAsqwFRqwFR5wA/NgEiowFANgEiNgEimgEsqwFRywFAqwFRqwFRmgEsqwFRXQFAqwFRqwFRCQI1CQI1eAAs2QBICQI1bAA+bAA+ZwA+bAA+bAA+CQI1CQI1AAIr2QBICQI1CQI1CQI1NQFJ2QBICQI1NQM2NQM2PQNSHwE2NQM25gA15gA17gA/5gA15gA1CQI1CQI1AwE32QBICQI1SQFSSQFSYAE1SQFSSQFSKwFkMQM1IQFJKwFkKwFkXQFJjwFk7wBS8wFkXQFJ+QBA+QBJVwJk+QBA+QBABwJJ7wA37wBJBwJJBwJJdQJAoQE20QBSTwM2dQJA7wBAKwFkhQFAXQE37wBADwI20wE2dQJS2wBADwI2HQBAjwFkAwFS+QBJHQBAKwFkKwFk2wBSaANIKwFkxwBkgQBAgwE/xwBkxwBk+wE2VwJkVwJk+wE2+wE2KwFkKwFkPQNA2wA3KwFkxwBkPQNAvQBbgQBJxwBkiwBAMwNARwFIPQNSiwBAWwM3VwJkPQNJAwFAWwM3OQA1EQJAVwJkgQBAOQA1JwM2JwM25wFIJwM2JwM2JwM2JwM2jwFkJwM2JwM2JwM2JwM2rQFSJwM2JwM2JwM2JwM2jwFkJwM2JwM2JwM2JwM2MwNJJwM2JwM2JwM2JwM2XQFJJwM2JwM2JwM2JwM2+QBbJwM2JwM2JwM2JwM28wFkJwM2JwM2HQBJRQMsHwFRYwBkHQBJHQBJRQMsKwFkYwBkHQBJHQBJRQMsKwFkYwBkHQBJHQBJRQMsKwFkYwBkHQBJHQBJHQBJKwFkYwBkHQBJ7wA3RQMsKwFk7wA37wA37wA3RQMsBwJSYwBkHQBJ7wA3RQMsSQFJ2wBAHQBJUQNJUQNJUQNJUQNJUQNJUQNJUQNJUQNJawA2awA22wBJHQBSawA2awA2awA2OwMsHQBSawA2awA2awA22wBJHQBSawA2awA2awA22wBJHQBSawA2awA2awA22wBJHQBSawA27wBA7wBA2wBS7wBA7wBAawA27wBAOwM1HQBSawA2awA27wBAjwFkHQBSawA20QBS0QBS0QBS0QBS0QBStwFS0QBScQE3KwFkKwFkKwFkKwFkKwFkSQFJKwFkKwFk2wBSEQA/uwBI5wFIqwE/VgE/igArPQE2dAE+8wAr+QBJmgAruwA1rQFJrQFA+QBSJQJSdgFRkwErsAErbAIr0gBIHgE12AA+WgI+RAE/QwA1cAI1lQBAzwE+EQI3fAArqwE/+QBJfgArXQFApQErZAEr5wFIPAEiOwNIHwE2DgE1GQE1OwNILQM1NgE27QA2NgE1LQM1eAA/BwJAuwBIAAIsgAA1CQI+ZwFAigBIRQErRQM20QBbGQE1sgA+vQBSHwE1hABReAA+VwA+PQE+LgE1fQA//AE1SwJIeAArEAIrEQJbRwI2ZQFIPQE2nQArlwE2lwE25wFIlwE2lwE26gA16gA1tQE16gA16gA1VwJkVwJkxAErVwJkVwJkXQFSXQFSaQNIRQFIXQFSLwA+SAMiqwFITwNHLwA+mQFStQE1tQE2TwM/gwI1xAE+8QArNwJR0wEr2wFIrwE1yAErrgE/tQE2rwE1ZwM+ZwM+ZgNI0QBAZwM+hAArhAArPgM0LgErhAAr1wAsCAI1CAI1aQAr1wAsQQErQQErXgEr7wBAQQErZgArOwM/VwA/OwM2ZgArfQErQQE1GQE+1QA+fQErLwM10QBSBQIs2wBbLwM16wA10QBbzQA+gAA16wA15wE+5wE+1gFR5wE+5wE+GwA2GwA2VwAiGwA2GwA2VQA+VQA+HwE1VQA+VQA+GQIrGQIrBQIsFQA/GQIrXQM+XQM+ZwM+2AFRXQM+OgErOgErrAIrOgErOgErXQM+xAEsTwM1NQFbXQM+IAArIAArWQNINQFbIAAruwA2uwA2ZwM+2QBIuwA2LgErLgErMQM2LgErLgErTQJATQJAHQE2TQJATQJAQAEiQAEiOwJIQAEiQAEiLAM1LAM1zwBIGwA2LAM1IAA+5wA2RQNI5gAsIAA+DwBIEQJStgA+NAAsDwBIgQBARwE/HwE/7wBbgQBApAE/8wFk3wFb9wA24gE1owFSrwFI3wFbLQFIowFSEQJAywFS3gFR5QE1mAE1PwFAVAFIyQE1XAEr8wFkjgBR4QE18wFk3wFbHAE1VQE2owFJSwM1iAIr4gErmQFbMwAr6QFb5wE2YQM+sAFIWQErtgE+LQA1zwE1awA1MQMsgQBS2QBIawA1QAMrLQM1gwE2SQFAQAMrLwM1zQAi/gE2BwJSLwM1PgNIGwJAWQM2GwJJGwJA0gBIMQM1DwFI2gA10AA1SQFAigArPQFIPwFSGAE+FQAsBgI1awNRaQAsBQI1fQA1fgE/hwA1mQA2EwIsfAArfAAr4gFIfAArfAArgAE1gAE1QAM2gAE1gAE1owFSowFSSAI1owFSowFS+wFI+wFIWQE2+wFI+wFIzAA/zAA/TwNR+QBJzAA/5wA2jgArjwA1eAIr5wFIyQE2+QBSpQE1qwEtyQE21QAsawM1nwEr5wAr1QAs2gAr2gArDwE+JwMs2gArSQFSSQFShQFS7QAsSQFSEQJJEQJJzwAs2wBbEQJJGwJJGwJJSwI/RwFIGwJJ0QA3uwArbABINAM2uwArLQM1GwFIuwBIRwE2LQM1gQBbgQBbBQJR+wA1gQBbGgI1OAEiGgJIiwA3GgI1JAMrJAMrqwFIJAMrJAMr7QBI7QBIiQA17QBI7QBIrQFJrQFJ2AFIrQFJrQFJ5wBI5wBIxAEr5wBI5wBI9wBRmgE1jgA+DwFR9wBR6gA16gA1rAI+6gA16gA1xAE1kQA2qQE1xAE1xAE11QA+fwBIswE11QA+1QA+uwA1uwA1GQE+uwA1uwA1HwE1HwE1SQFAHwE1HwE1zQA+zQA+RQI/zQA+zQA+7wBb7wBbZgEs7wBb7wBb0AAs0AAsFwFb0gA10AAsQAEiQAEiQQE+PwFJQAEinwBbnwBb2QA/AwFJnwBbnwA3nwA3PQFISQE3nwA3jgA2FQA/KwFkrQFbjgA2SQFb7wA3sAE2+QBSSQFbAgErJQJb+QBSKwFkAgErYAE2RQFIXQFSCwI/YAE2+QBAnAE2uwJkrQFA+QBAXQFbXQFbtwFSVgE/XQFbVgNIHwE/gQBJrQFJVgNIAwFb7wBAhABISQE3YgE1PQNAtgA2rAA+KwFkPQNA7wBA2QA/SQFJKwFk7wBACAI1OQA2DwIsnwBJCAI17wBbGgJIVwJkfwBR7wBbLAMsJwMs2QBI2QA1LAMsRwNAtgArgwNkiQA+RwNAPQM3tgA/BwJSAAJIPQM3SQFbSQFSjwFk+gA2SQFbrQFbkgE/UQM3QAE/rQFbewFStQE2RwE2ewFSewFSrQFbOgJR+QBAHgIrrQFbrwE+FgIrrwE+rwE+rwE+rQFbpAFRLwA/owFbrQFbFQA20QBbrQFJQAE/FQA2CQJRiAI+SgNICQJRCQJR2wA3VAE2mgFHLgEs2wA3PQM3MwNA2wBbIQE3PQM3jwFkNwM1QQE27wBbjwFkPQM3CAI10QBSIQE3PQM3CQJRPwFbCQJRCQJRCQJRPQM3MwNA0QBSIQE3PQM3fQE/SQFSPwFS0QBSfQE/0QBJmAA1EQJS0QBJ0QBJAwFAQAE2mQBICwI1AwFA1QE3LwA2rQE3dgFR1QE31QE3LwA22QE+dgFR1QE31QE3LwA2rQE3dgFR1QE31QE3LwA2rQE3dgFR1QE31QE3LwA2rQE3qgBI1QE3ggIssAErXQFAdgFRggIsKgA1KgA1BwJbKgA1KgA1QAEsQAEsQAEsRwFHQAEsrABIuwA2uwBIFwFbrABIrABIuwA27wBANQFbrABIrABIuwA2aAM+KwFkrABIrABIiwA3rABIKwFkrABIrABIuwA2vQBJKwFkrABI7wBAEQFRrABIPwFb7wBAEQJbEQJbAwFS2wBbEQJbrABIuwA2GwJJyQA2rABIfwI3fwI3fwI3fwI38wFkfwI3fwI3fwI32wBb2wBb2wBb2wBbHQBJ2wBb2wBb2wBbgQBAgQBA+QBAgQBAgQBAgQBAgQBAKwFkgQBAgQBAgQBAgQBAVwJkgQBAgQBAgQBAgQBAGwI3gQBAgQBArQFJrQFJ2wA3rQFJrQFJgQBAgQBAjwFkrQFJgQBAgQBAgQBAVwJkrQFJgQBAgQBAgQBAZwE3rQFJgQBA2QAs2QAsKwFk2QAs2QAsOwM1OwM1jwFkOwM1OwM1OwM1OwM1AwFAOwM1OwM1OwM1OwM1EQI3OwM1OwM1OwM1OwM1KwFkOwM1OwM17wA37wA3NQE37wA37wA3OwM1OwM1VwJk7wA3OwM1EQJAEQJAVwJkEQJAEQJA+QBAowFS/QFA+QA3+QA38wFk+QA3VwJkHQBAjwFkHQBAKwFkKwFkSQE3KwFkKwFklQBJ8wFk8wFk8wFk8wFkXQFJowFAZwE3KwFkSQFAnwBA7wA3KwFk7wBAKwFk7wA38wFkjwFk8wFkGwI38wFk7wA38wFk8wFkbwNSbwNSKwFkbwNSbwNSKwFkKwFk7wA3VwA/KwFkKwFkKwFkVwJkVwA/KwFkKwFkKwFkGwJAVwA/KwFkKwFkKwFkKwFkVwA/KwFk0QBJ0QBJjwFk0QBJ0QBJ0QBJKwFkAwE3VwA/KwFk0QBJKwFkjwFkVwA/KwFk+QBASQE3nwBAGwJAgQA3twE3AwE3VwJk0QBJ7wA3VwJkAwFA0QBA7wBAVwJkAwFJKwFk7wA3AwFAiQJAiQJAtwFAJQJA+QBJKwFkSQE3HQBANQFSKwFkKwFkAwFAKwFk+QBS+QBSpQEr+QBS+QBSSAErRAE2twFJRAE2RAE2EQJJHAE+ywFSHAE+HAE+XQFACwI1twFACwI1CwI12wBbnAE2FwFSnAE2nAE2sAE+bwE/jwFkbwE/bwE/HgIr9wA/9wA29wA/9wA/ZAErSQE3WQE1ewFbSQE3HwFRGQE1DgE+GQE1GQE1PwFJewAshAA+ewAsewAsAwFSEAI1EQJJEAI1EAI16wA+YAErZwFSYAErYAErKwFkFwFbFwFSDgE+FwFbQQEsjwFkRwE+SQFJjwFkBwJSEQJADwI+EQJAEQJA/QFbGwJAZwFbGwJAGwJAqwFRTwM/rQFSTwM/TwM/5wE/TwM/XQFATwM/TwM/DAI1DAI1ywFSDAI1DAI15wE/TwM/WQE1TwM/TwM/5wE/kQFI8wFkkQFIkQFItwFStwFStwFStwFStwFSqwFIpQFRywFSpQFRpQFRsAEtsAEtJQJAsAEtsAEtHwFIHwFI0QBJHwFIHwFI0QBA0QBAQAE10QBA0QBA1wAr1wAr2wBS1wAr1wAr/QA10QBSRQEs0QBS0QBSIQFS0QBSFwFb0QBS0QBSQQE1PQFISQE3PQFIPQFIZgAsZgAsBwJJZgAsZgAsSQFJSQFJFAIrSQFJSQFJeAArXQFSMQBA+QBJrQFJ1QA+JQJANQFSOwM+GAE02QBRGAE0GAE0LgEsLgEsSQFSLgEsLgEsOwM+LgEsCQI1GAE0GAE0OwM+LgEsSQFAGAE0GAE0OwM+GAE00QBSGAE0GAE0iQBHiQBHjwFkiQBHiQBHEQJAEQJAEQJJEQJAEQJAOwM+LgEsGwJAEQJAGAE0qwFR8wFk8wFk8wFk8wFksAEirwE/XQFJrwE/rwE/ywFSywFJ8wFkywFJywFJRAE1RAE1twE3RAE1RAE1qgEs4gE03wFb4gE04gE0XQE3twFA8wFktwFAtwFAywFJywFSVwJkywFSywFSXQFJYgEiswE1YgEiYgEibQBA0gBIHwE+0gBI0gBISQFJSAE2jwFkSAE2SAE2DwI1EQJSVwJkEQJSEQJSSQFA7wBSZwE37wBS7wBS2wBS0gArFwFS0QBJ0gArjwFkiwBJjwFkSQFSiwBJ9gE1EQI3NAMrCAJIEQI3nwBAZwE3GwI3jwFkZwE3jABIjABI8wFkjABIjABI7wBJHwE/8wA2HwE/HwE/2QAsHwE/DAIsHwE/HwE/2QAsHwE/qQE1HwE/HwE/HwE/HwE/rQFJHwE/HwE/2QAs8wArtwFA8wAr8wArowFSowFSJQI3owFSowFSsAE1tQFIRQEstQFItQFIMQM/MQM/DAA1MQM/MQM/MQM0MQM05wArMQM0MQM0GQE1gAArEQJAgAArgAArGQE1gAArCwI1gAArgAArGQE1gAArFgE+gAArgAArgwE/fQErSQFJfQErfQEr1wA11wA1EQJS1wA11wA1FAI26wBIGwJS6wBI6wBIKwFkjgA2rQFAjgA2jgA2KwFkjgA2rgE1jgA2jgA2KwFkjgA2+QA3jgA2jgA27wBS7wBSMAEi7wBS7wBSKwFkjgA2rQFJjgA2jgA2KwFkjgA2rwE1jgA2jgA2KwFkjgA2+wArjgA2jgA2KwFkjgA2twFJjgA2jgA2ZgA1ZgA1FwFbZgA1ZgA10gA/0gA/SQFS0gA/0gA/0gA/ZgA1VwJkZgA1ZgA10gA/ZgA1RQErZgA1ZgA1ZgA1ZgA1gQA3ZgA1ZgA11QA+1QA+SQFJ1QA+1QA+0gA/ZgA1AwE3ZgA1ZgA10gA/ZgA1/QAiZgA1ZgA1KwFkKwFk+QBS+QBJKwFkKwFkXQE3SQFJXQFAXQE3EQI3IQE3rQE3EQI3EQI3+QA37wBJXQE3KwFkjwFkowE3CwE1rQFS2wBJDQFJ+QA38wFkXQFSRQM2XQFJDQFAfwA1+QBbAwFSDQFA7wBJZwE3VwJk7wBAXQFJKwFkKwFkKwFkxwBkKwFkiwBJiwBJjwFk7QA+iwBJIQFJAwFJEQJJIQFJIQFJGwI3GwI3EQJJjwFkGwI3HwE2uwA2aAM+swBbHwE2PwFSIQE3KwFkgQBJgwE2AwFJgQBAVwJknwBSAwFJEQJJZwE3ZwFSOwM1VwJkEwBAEwBA8wFkEwBAEwBA6QFA6QFA8wFk6QFA6QFA6QFA6QFAVwJk6QFA6QFA6QFA6QFAGwI36QFA6QFA6QFA6QFA8wFk6QFA6QFA6QFA6QFA8wFk6QFA6QFAywE3ywE3ywFSywE3ywE3twFJtwFJmQFJtwFJtwFJPQM3PQM30QBSPQM3PQM3MwNAMwNAKwFkgQBAMwNAMwNAMwNAKwFkgQBAMwNAMwNAMwNAOwBSgQBAMwNAMwNAMwNA0QBSgQBAMwNAjwFkjwFkjwFk7wBSjwFkVwJkVwJkEQJSVwJkVwJkjwFkMwNAEQJSgQBAMwNArQFbSQFJJQJSEQI38wFkjwFkrQFSJQJAIQE3IQE3KwFkIQE3IQE3PQNJPQNJSQFJPQNJPQNJGwA+IQE3KwFk2QA/GwA+GwA+IQE3VwJk2QA/GwA+GwA+GwA+KwFkKwFkGwA+7wBA7wBAjwFk2QA/7wBA7wBAIQE3EQJJ2QA/GwA+7wBAIQE3GwJJ2QA/GwA++QBStwFJ8wFkjwFk8wFk8wFkrQFJlQBJxwBkPwFSgQBJ7wBJKwFkSQFSBwJSAwFS+QBJ5wE22wBJ+QBS1gA+6gAr8QAsXQFADgA1SAE1+wA/AwFbywFb2wBJqwE29wA/WwE/YgErWwEsYgEr8QA12AA/pQEsawA/CwFIRAEsXAM1XQE3OgErSQFJCQE+ogAs+QBJlQBJ9QA+twFSkwEsjwFkVAE2QQErKwFk2QA2DwFI0QA3fwAsIAA1gwEsRwFR5gAiSQFJAQE2+gBIAwFbRgI2LAMsZwFSQwMrZwFAGQI2fgE1qgBR2QA1FwFS2QBH2QBI5gA1SQFJRwE+QAErRwE+AAI+mAA21wAsfwA1EQJJ/QBIYAE+OwE2ZQE/BwJJ8AA25wE+8wFk5wE+5wE+JwBAKQArtwE3sAEtKQAr0QBJHgI/8wFkHgI/HgI/AwE35wA1swE15wE+4gE1lwFI4gE18wFk5wE+4gE1gAErpQE/8wFkpwFIpQE/xAE1cQI18wFknAFRTgMrWQE1qwE2VwJkWwErqwE2DwFRHwE/KwFk2wBSHwE/QQEsQQEs7wBb7wA3QQEs/QFA/QFAVwJk/QFA/QFAAQJIAQJIZwFAAQJIAQJIGQEstAAr2wBJawA2tAArIAArQAFISQFAhQFJQAFI0gBIEQBI1wAr1wA/1wA/FwFbLgE1ZwFAmQA+ywA11gA/1gA/owFA1gA/1gA/pwEspwEspwEspwEspwEsqgErqgErEQJJqgErqgErqgErqgErywFAqgErqgErqgErqgErrQFbqgErqgErSQFJSQFJ8wFkSQFJSQFJSwI+SwI+ywFJSwI+SwI+hwJRhwJR9wEihwJRhwJRgAAsgAAsKwFkgAAsgAAsSQFJSQFJSQFAKwFkSQFJCQI1CQI1EAI/CQI1CQI1NAEsNAEs/QA1NAEsNAEsPQM3PQM3yQAsgAA1PQM3PQFIOAE1SQFJ7wBAOAE1GQE20QBJEQJAKwFk0QBJZwFA7wA3GwJA/QAs7wA3pQE03wFb8wFk3wFb3wFb+QA3qwFItwFA3wFbXAEsqwFIyQE/8wFkywFSywFSZwFJFAIsZwFARwIsRwIsSQMr0wFI6QFAqwFR6QFA+QBAiQA26QFShgArtwFS3wFbhQIrJQJJ8wFkJQJAIwJIYAE1XQFAHwI+YgE2JwNIFQA1fwA2HwE/NAMrPwFbLgErjwFk1QAhjwFkAAI/BgI1BwJJEQJJVwJkCwIrywA+ZwFAGwJJGwJJJwM/HwEszwAseAA+2gAs7wBJigAiRwE2SQFJRwNACAI/VwJkCQIrVwJkVwJkSQFbZQE/jwFkNQArZwE3rQFJrQFJrQFJrQFJrQFJjgArjgArXQE3jgArjgArqQEsqQEsywE3qQEsqQEsWQErFwA+ZwFASQFJSQFJrQFJkgAr8wFk8QA/kgAr8QBIcwI1twFSfAA1VgEsqQE1HAIrywFJHAIrHAIrCwIryQFIxQEr8wFk8wFkzwBIzwBI2wBSzwBIzwBI2gA1fgE+jwFk7QA/fgE+WQNIWQNIEQJbWQNIWQNIAQIhAQIhGwJJAQIhAQIheAA/fwBRgAAsMQM2fwBRQQE+QQEiSQFJaANIhQFA+wA1BQJIBwJAEAIrBQJISwI2EwJIZwFA2wBJEwJIkQEskQEsrQFJkQEskQEsZgI/ZgI/1gA1cAI1ZgI/ZgI/ZgI/ywFScAI1ZgI/ZgI/ZgI/xQE1cAI1ZgI/ZgI/ZgI/8wFkcAI1ZgI/VQErVQErtwFJVQErVQErDAIrDAIrqQE/xAE+DAIrRQEsRQEs6wAsRQEsRQEstgA+tgA+0QBS2wBStgA+MwFIMwFIPwFJMwFIMwFIAwFSAwFSAwFJAwFSAwFS0gA+0gA+ZwFJ0QA30gA+0gA+0gA+2gA/0QA30gA+jwFkjwFkIAAs5gA1jwFk+wA1+wA1CQI/+wA1+wA10QBJ0QBJ6wA10QBJ0QBJ8ABIKwFk+QBS8wFkrQFb+QBbSQFAtwFJQQErVgE28wFkDAIrEQJbkQArnwA3+QBS5wA+YAFIRAE2DAIsrQFSogA1KwFkIQFJrQFbpwFIjwFkXQFb6gAiSQFSowFJmAA/ywFbmAAhrQFS7wBAXQFSWQFIOAMsVgE/rABHGQE1eABRFgFHrABHKwFkgwE2SQFbHwEsLgFR0QBAWwNJVwJkaQArWwNbCwJRFAIsVwJkjwFkNwMsEwBSJwM/2wBSMQMsrAA+IQFbRwE/SQFbawA+PwFAAwFA2gAsEQJb2wBSEQJJPgM2FAI2GwJSGQI/GgI2mQFbJAM18wFk9wA2mQFbVQE1SgM1sAFRqwE2VQE1lQBApQE/EQJblQBAlQBAxQE+GgI1nAFIVQE0xQE+rQFJoAEs8wFkqwE2rwI1owFSrwFItwFbSAM2zgFIxAE1rQFbywFb8wFkxAE10QErjgIrrQFbOwE2wgE+0QBbbQBb0QBbIgMs0QBbIABI1QAsNQFbyQA2IABIEQJSBwJbyQBREQJbEQJS/QBRXwFIVwJk/QBR/QBReAAsEQA/gQBSNQM2eAAs2wBbNQFJSQFbLQMrGwE2/QFbRAIsKwFkNQM//QFbAwFAXgE2GwJbGwJAAwFAUQArFQA2ogFIUQArUQArFQA1nAE2RwFIFQA1FQA1jgA11gE+lQFIjgA1jgA1oQE2fwA1rQFJmgEroQE2oQE2jgA1rQFbmgEroQE2bwE1pQFRMAE+aQE2bwE1MQM2LgMs1QFb+wA/MQM2NwMrVgErJQJAgAE1NwMruwAs2QA20gBRaANRuwAstgA/gwFIEwBbSQFAtgA//QFbAQE/VwJkEQJA/QFb7wBJzQArZwFb/QAs7wBJOwMrHwE/PQNSZwNIOwMrKwFkhAA/hABR2wBJ7wBbBwJSAAI+AwFbuQA1BwJSGAE2RQE19gFRCwIrGAE20wEs8QA/rQFbyQA10wEszAA1zAA17wBJzAA1zAA10wEsFwFb8wFkyQA10wEs0wEsxwBkPQE2yQA10wEspAE1xwBk8wFkyQA1pAE1RAE17wBJfgBI8QA+RAE10wEsrQE3rQFA0wEs0wEsDAI1tgE+EgIrhAA/DAI10QBJgAA10QBbKwFk0QBJ1QA21QA2SQFAgQBb1QA2gQBAAwFJBwJSgQBAgQBA0QBJXgE/XwE1KwFk0QBJ0QBJgAA1KwFkKwFk0QBJSQFJQQE/QQFISQFASQFJBwJSmAArAwFb0QBSBwJSFAI2OQM1EQJJ1QA1FAI2KwFkXQFJrQFJ+QBS8wFkrQFJJQJJGwJAKwFkKwFkKwFkKwFkKwFkKwFkKwFkSQFJKwFkKwFkKwFkKwFkBwJJKwFkKwFkKwFkKwFkAwFJKwFkKwFkKwFkKwFkKwFkKwFkKwFkKwFkKwFkSQFJKwFkKwFkKwFkKwFkEQJSKwFkKwFkKwFkKwFkSQFAKwFkKwFk8wFkrQFArQFArQFArQFAjwFkywFArQFA0QBJNQFJBwJb/QFAKwFk0QBJAwFSZwFAMQBSMQBSMQBSMQBSMQBSYwBk0QBJMQBS0QBJSQFJKwFkKwFkKwFk2wBJEQJAgQBA8wFk8wFk8wFk8wFk8wFkjwFk8wFkjwFk2QAs2QAsKwFk2QAs2QAs2QAs2QAsjwFk2QAs2QAs2QAs2QAsVwJk2QAs2QAs2QAs2QAsAwFJ2QAs2QAs2QAs2QAsKwFk2QAs2QAs2QAs2QAsjwFk2QAs2QAs2QAs2QAsKwFk2QAs2QAs2QAs2QAsGwJJ2QAs2QAs8wFkKwFkKwFkKwFkKwFklQA3rQFS8wFkKwFkgQBSKwFkKwFkKwFkSQFAgQBSiwBJ2wBS2wBS2wBS2wBS2wBS7wBJHQBA2wBSKwFkKwFkKwFkKwFkKwFk7wBSBwJJSQFJKgBI+ABHrQFS+ABH+ABHKgBI+ABH6gA/+ABH+ABHKgBI+ABHrQFA+ABH+ABHKgBI+ABHWQEs+ABH+ABH+ABH+ABHrQE3+ABH+ABH5wBR+ABHSQFb+ABH+ABHuwAsuwAsywFAuwAsuwAsKgBI+ABHxAE2+ABH+ABH2wBS2wBSFwFS2wBS2wBS0gBI2wBSQAE/FgFIFgFI0gBI2wBSAwFJFgFIFgFI0gBI2wBSYAE2FgFIFgFI0gBIFgFIFwFSFgFIFgFI7QA2hAA+7wBAhAA+hAA+EAI2EAI2EQJbEAI2EAI2EwI2EwI2YAE1EwI2EwI2pQErVAE/xAE2WQE2rQFSrgE+HgI/rQFJgQBS2wBJ9gFIEgI10QBbNgFI0QBJ7wBJzAA+VAEr1gA2mgE2mgE2HwA1HQI/VgErYwBkLgE/EQJb1wBRKwFk7wBACAJI6wBIlwE/lwE/mQFblwE/lwE/hwItlwE/pAE/8wFk8wFkhwItlwE/EQJJ8wFk8wFkhwItlwE/ZwFJ8wFk8wFkhwIt8wFkrQFb8wFk8wFktQE2SwMsnQFRSwMsSwMsiQJJiQJJywFJiQJJiQJJtQFItQFI/QA/tQFItQFIIQFbIQFbKwFkIQFbIQFbNQFANQFAPwFbNQFANQFAgQBJgQBJ/QFbgQBJgQBJXwE2XwE29wFIXwE2XwE2NAMr0QBJzwAs0QBJ0QBJLgE1SQBRjwFkSQBRSQBRAgErDwJIVwJkDwJIDwJIYAE27wBbZwFA7wBb7wBbmgEsFwA/9gFIHwJIrQFbhgA2JQJAhwA10QBSNQFb9gE//QFSfwA+1QBIKwFk+gAsGABIggA2qQE2OgEsowFb0gBIAwFAqQE2yQA/0QBSAwFSYAFIKwFkSQFSlgBIFwBIagNIagNI8wFkagNIagNItwFJtwFJXQFAtwFJtwFJKwFkKwFkowE3KwFkKwFkKwFkKwFk+QA3KwFkKwFk8wFkKwFk2wA3KwFkKwFkKwFkKwFkjwFkKwFkKwFk+QBS+QBS8wFk+QBS+QBSKwFkGwJSjwFkGwJSGwJSKwFkbwNbFwFbuwA2uwA2jwFkhQFJewFbhQFJhQFJbQBbEQI3AwE3EQI3EQI3nwBAnwBAjwFknwBAnwBAFwFb2QA/2QAszwA12QA/iwBJSQE37wA3NQFJSQE3EQJSEQJSAwE3nwBAEQJSSQE3SQE3jwFkVwJkSQE38wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFkJQI38wFk8wFk8wFk8wFknwBA8wFk8wFk8wFk8wFk8wFk8wFk8wFkWwE/WwE/8wFkWwE/WwE/WwE/8wFk8wFkWwE/8wFkWwE/8wFkXQFJWwE/8wFkKwFkKwFkFwFbKwFkKwFkPwFJFwFSjwFkSQFAFwFSPwFJFwFSVwJkSQFAFwFSPwFJFwFSNQFASQFAFwFSFwFSFwFSKwFkFwFSFwFSPwFJ7wA37wA3SQFA7wA3QwJSQwJSVwJkQwJSQwJSEQJAEQJAGwI3EQJAEQJAkwA2kwA28wFkkwA2kwA2kwA2kwA2jwFkkwA2kwA2kwA2kwA28wFkkwA2kwA2kwA2kwA28wFkkwA2kwA2kwA2kwA28wFkkwA2kwA2kwA2kwA2+QBAkwA2kwA2kwA2kwA28wFkkwA2kwA2kwA2kwA28wFkkwA2kwA2HwE/HwE/KwFkTwBbHwE/HwE/HwE/jwFkTwBbHwE/HwE/HwE/VwJkTwBbHwE/HwE/HwE/ZwFATwBbHwE/HwE/HwE/KwFkTwBbHwE/xwBkxwBkKwFkxwBkxwBkHQBAHQBAVwJkHQBAHQBAAwFJAwFJVwJkAwFJAwFJ8wFkowE38wFk8wFk8wFktwFJlQA37wBA2wA32wA3KwFk2wA32wA32wA32wA3KwFk2wA32wA32wA32wA3AwE32wA32wA32wA32wA37wBJ2wA32wA32wA32wA3KwFk2wA32wA32wA32wA3jwFk2wA32wA32wA32wA3AwE32wA32wA32wA32wA3PwE32wA32wA3rQE38QA2rQFA8QA28QA27wBA+AA/XQE3dAFI+AA/+QBbEQJJ8wFkqwFRqwFR+QBJRwE/WQE+RAFRRAFR+AA/agI0jgArlQA3agI07wBStQE/jwFkPwFbtQE/DAI+0QBbfAA10QBb0QBb8wAs1gBIjwFkRQM21gBIIgM1MwM3FwFSKwFkZgAs1QBISQFAewFSewFbSQFAfwA/DwI2QwJbPAJRDwI2RwEtZwFAZwFbRQMsZwFA2QBRFwFSFwFSaAM+FwFSdAFRMwFI7QA/jwFkMwFIDwI2AwFSDwI/UwM+AwFSAwFbgwFIPwFJGwJJgwFIZwM+5wEr8wFk5wEr5wErLwA1LwA18wFkLwA1LwA1LwA/LwA/JQJALwA/LwA/nAE/3gE+rQFJ3gE+3gE+nAE/3gE+rQFA3gE+3gE+8wArKgAsXQFAKgAsKgAsLQArLQAr8wFkLQArLQAr5wErsAFIEwIrsAFIsAFIMwNAMwNAKwFkMwNAMwNAhABRhABRSQFJhABRhABRzQAtzQAtVwJkzQAtzQAtZwFJZwFJFAJIZwFJZwFJIQFAOwNI2QA1HQBbOwNItwArRwFIPwFJRwFIRwFI+wFI+wFIEQJb+wFI+wFI0QBJ1wArFAIr1wAr1wArLAM/LAM/8wFkLAM/LAM/qQIroQE/twFboQE/oQE/qQIroQE/owFSoQE/oQE/qQIroQE/sAEroQE/oQE/qwE2oQE/8wFkoQE/oQE/qQIrcwE1KwAscwE1cwE1qQIroQE/JQJAoQE/oQE/qQIroQE/pQEroQE/oQE/2wBA2wBA0QBA2wBA2wBAKwFkKwFk7wBAKwFkKwFkSwA+SwA+EQJbSwA+SwA+2QA/2QA/GwI32QA/2QA/GQEsLAMsFwFbyQBRLAMs7QA2SQFASQFJSQFASQFAVwJkVwJkVwJkVwJkVwJkDwFRQwMsGwJSQwMsQwMsrQFJ6QFA8wFk6QFA6QFAWwFItwFStwFbtwFStwFS3wFb8wFk8wFk8wFk8wFktQEtlwE1GwJJlwE1lwE19gA+8wFk8wFk8wFk8wFk3wFb9wA1twFJ9wA19wA1SAIrywFSywFSywFSywFSxQE1HwI2ywFAtQE1HwI2HQBJuwA1gAA1uwA1uwA1hQFSjwFkjwFkjwFkjwFkEQJSEQJAVwJkEQJAEQJAOwE1OwFIZwFJKwFkOwFI2QA1LANHFwFS0QBJLANHSQFSNQFJewFb7gAsNQFJ9gFIOwM+BwJAAwFbEQJJPQE2ZwFSGwJA7wBJZwFS2wBb2wBb8wFk2wBb2wBb7wBS7wBStwFb7wBS7wBSfwBI1QFJHgI22wBb1QFJfwBI1QFJSQFA2wBb1QFJfwBI1QFJ8wFk1QFJ1QFJfwBI1QFJXQE32wBb1QFJLwA1LwA1xAE1LwA1LwA17wBA7wBAWQE27wBA7wBAgAArgAArKwFkgAArgAArHwAsHwAsjwFkHwAsHwAsNAA1NAA1VwJkNAA1NAA1hAA+hAA+VwJkhAA+hAA+OwM/OwM/zwA/OwM/OwM/QQE1QQE1SQFS7wBJQQE1EQJSEQJSVwJkEQJSEQJSywA+ywA+VwJkywA+ywA+HwFIHwFIrQFAHwFIHwFIHwFIHwFIowFbHwFIHwFIHwFIHwFIGQAsHwFIHwFIHwFIHwFI+gA1HwFIHwFIHwFIHwFIrQFbHwFIHwFIpAE1pAE1SQFSpAE1pAE1jgI1jgI1nwEsjgI1jgI1jgI1HwFIHwIsHwFIHwFI2wBJ0gBIKwFk0gBI0gBI2wBJ0gBI7wBA0gBI0gBI2wBJ0gBIEQJJ0gBI0gBI2wBJ0gBIywA20gBI0gBI0gBI0gBIKwFk0gBI0gBI2wBJ2wBJSQFb2wBJ2wBJ2wBJ0gBICQJI0gBI0gBI2wBJ2wBb1QBR2wBb2wBbowFbLAMi2wBJrAE+1gA++QA3MwFRXQFbXQFS5wAsnAE1HgJI1gA/1gA0AgEsKwFkWwE2XQFSJQJAowFJpQE1DAE1CwE+awAsBQFI2wBSTgMrSAE1pwErVQE18QBInAFIzgE1CAE12wA37wBJjwFkjwFk8wBIQQE1OwMrMQM/HwE1GQE12QBIQQEsewA17wBAPQFIiQA2gQA3SwJRmAArBQI2SwI1hwA/BgIrZwFbPwFSAQI+2wBSfwAsDwFIfwAszwA1DwFRzwA+RwFRPwFJ5wA+0QBSnQA2AQFIIgM1AAI1AQIrhwAsRQE2fQA1YAE04AFISQM1rQFbrQFJ4AFIkgFI4gErtwFJrgE/OAM+kQA1GAE1rQFbkQA1kQA1DwJIswErswE1SgA+SgA+rQFboQE28wFkTgArqwFRRAFIewA18wFkRAE1oQE1NgAsTwM1ywFAoAE2yQE/kQFIsAE2ywFStwFSKgArzwBItgAsFwFbGQE/zwBI5wAsewFbSQFJ2gAh0AArtgA1RgIr/QFbAAI1tgA11QA1gwFIGwJA6wA/1QA1JwM2KgM/DgFR2QAsGQE+RwE22QA17wBbRwE+7gAsUwM1PAJRVwJkEAIrUwM1FwBIMwFIGwJAGQA1GwJSmgE/tgA1rQFbHwE2mgE/PwFJgwE1rQFbcwFRPwFJlwE/WQM1JQJAlwE/lwE/RwI1HwIhxQE+RwI1RwI1EgFIVAAh8wFkpwArRwA+2AFH2QFItwFAKgAseAA+5wE1ZwM1xAE/TwM08AA+EgE1CAI0DAI+EgE1EgE10QBAOwM/DwFRHQBJ0QBAQAE1HwE1jwFkhAAr5gAhAwFAmAArEQJbnwBSDwA1/QA/ZgE1GwJbZwFJSQFADgFRgABIFwFbzwA+2QBI1QArEgA+SQFA7QA1iwBSCQI0NQM1EQJbAgE+/QFJ+wAtiQA2FAI/GQE+EQJbyQBR0gA/rQFbyQBRyQBRVgEsVgEs8wFkVgEsVgEsGQA1GQA1rQFSGQA1GQA1gQBAjgA1/gA/6gA1owFSBAEsjgA1owFAmQFAowFSgQBADwE+twFA6gA1rQFS4QFI4QFIywFS4QFI4QFIrQE3hQI1ZwFAswErhQI1fwA/fwA/0QBbyQA+fwA/7wBJ7wBJjwFk1QAs7wBJ2wBA2wBAAAIsBQI/2wBAFQA+FQA+eAArFQA+FQA+2wBSeAAs2wBAIQFb2wBSLgE+LgE17wBJ7gA17wBAfQA/aQA1AwFJ+wA1fQA/nQBIXgE/ZwFSQQEr1wArYwBkYwBkqwE2YwBkYwBkYwBkYwBkPwE3YwBkYwBkYwBkYwBk8wFkYwBkYwBkYwBkYwBktwE3YwBkYwBkYwBkYwBk8wFkYwBkYwBkYwBkYwBkRQM2YwBkYwBkYwBkYwBk+QA3YwBkYwBkYwBkYwBkjwFkYwBkYwBkKwFkKwFkgwNkKwFkKwFkKwFkKwFkJwBAKwFkKwFkKwFkKwFkWQM2KwFkKwFkKwFkKwFk7wBJKwFkKwFkKwFkKwFkGwA/KwFkKwFkKwFkKwFkPwFAKwFkKwFkKwFkKwFkgQBAKwFkKwFkKwFkKwFkZwFAKwFkKwFkUQNA6QE36QE36QE36QE3xwBkowFA6QE3HQBJxwBknQA1EwA3EwA3iwBJnwBJiwA3qwEsbwNSMQM1+QA3UQM3twFJnwBJhwI1IQFAjwFkJwM1vQBAvQBAuwA2WQM2jwFk8wFkjwFkTwM28wFk8wFkRwM3AwFAtwFATwBbTwBbYwBkTwBbTwBbTwBbTwBb7wBATwBbTwBbTwBbTwBbgQBATwBbTwBbTwBbTwBbiwBJTwBbTwBbTwBbTwBb0QBSTwBbTwBbTwBbTwBbjwFkTwBbTwBbTwBbTwBbBwI3TwBbTwBbTwBbTwBbJwBATwBbTwBb5wE/xwBkAwFJlwE/rwI/kwA2SwI2MwE2uwA/gwE2TQJARQM1HwFIhQFA+wE2MwM3YwBkowFAowFAowFAowFAowFA8wFkowFAVwA1jwFkEwBJEwBJEwBJjwFk0QBAEwBJ0AArnAEs8QArnAEsnAEstwFSNQFAtQE/NQFANQFAVgMrfAAr4gEhfAArfAArNQFbtQEtkQA1tQEttQEt9wBI1AE1zgE1oQE21AE18AArLwAspQE1LgMhtwE3fQA00QE2oQFIoQE20QE2XQFJNQFAtwE3jwFkNQFA0QBJ0QBJyQA10QBJ0QBJ7wBAiwBJ0AAriwBJiwBJnwA3nwA3TQJJnwA3nwA3NgEsNgEsewArNgEsNgEsyQAsJwM2OwMrawBIJwM2GAEr5gA22QAtSQFJLgEr9QEsLwM1NAMrJwM2LwM1NQArGgIreAArhAA2GgIrVAE1ZgI1SAM1ZgI1ZgI1iQA/iQA/WwE2iQA/iQA/VAE1ZgI1kwA/ZgI1ZgI1VAE1ZgI1tQE+ZgI1ZgI1EQA/ZgI10wFIZgI1ZgI1VAE1SQFSWwFISQFSSQFSmgErmgEr5QErmgErmgEriwBJiwBJpAA1iwBJiwBJUgAiUgAi2QA2UgAiUgAiUgAiUgAiLgErUgAiUgAiUgAiUgAiRAIsUgAiUgAiUgAiUgAiFwBRUgAiUgAiUgAiUgAiHwE2UgAiUgAiOAErOAErZwAhOAErOAErEAIrEAIrMwA+EAIrEAIrOAErOAErHwArUgAiUgAimgE1mgE14AErmgE1mgE1gwE/gwE/OAE1gwE/gwE/zQE0rQFJqgA+rQFJrQFJzQE0rQFJtQE+rQFJrQFJzQE0rQFJogE1rQFJrQFJnQFRsAE/tgErsAE/sAE/pQE1pQE1oQE1pQE1pQE1mQFbmQFbswE/mQFbmQFbHAArHAArZgArHAArHAArRwEsIQM1jwFkRQM/IQM1RwEsIQM1UgA2RQM/IQM1EAIsEAIshwA1EAIsEAIsIQM1IQM1bAA1IQM1IQM1RwEsSQFJZwAiRQM/SQFJ/AEr/AEr9QEr/AEr/AEr+gAr+gArZgEr+gAr+gAr4AEr6QFAlwE/6QFA6QFAfAE+PQFItwFbPQFIPQFITQM+TQM+lQFITQM+TQM+yQFHyQFH6wA+yQFHyQFHnAE1uwJk3wFbzQE2MQBAVQFRtAEstQE/6gAstAEsUgMrwgE2/gA+wgE2wgE2PwFbMQE/MQFIMQE/MQE/fwA2DAArHAArDAArDAArRwFIRwFIhQFJRwFIRwFIaQAtaQAtzQAraQAtaQAtggA/ggA/QAE1ggA/ggA/DABIHQBATgAruwA2HQBAHAArNQFSNQFJQAE+NQFS+gAr+gArTQJS+gAr+gArDQAsEwBABwJJEwBAEwBAHAErlAA+lAA1lAA+lAA+igA1igA13wFbigA1igA1qQEhqQEhVgM+qQEhqQEh4wE14wE1WwE/4wE14wE1mgE1TwNR4QErTwNRTwNRKwA1NwMsXQFSNwMsNwMswgFIoAE1nwE1kwBIoAE1cQFSHwAtWwE/HwAtHwAtGAE1GAE1uwBRGAE1GAE1PQFRPQFRUwA1PQFRPQFRBgI1BgI1BgIrBgI1BgI1ZQFIZQFIDwAsZQFIZQFIbQBAOwM2EQA1KgMiOwM2LQE+gwE/SAE2gwE/gwE/+wA1JwM2UgM1JwM2JwM29wEr9wErEQJSGwJA9wEr8QAr8QArMQA38QAr8QAr8QAr8QArXQFJ8QAr8QAr8QAr8QArjAA+8QAr8QAr8QAr8QArnAE18QAr8QAr8QAr8QAr8wFk8QAr8QArbQBAbQBApwErbQBAbQBA8QArbQBAiQJJ8QAr8QAr8QArbQBAzAE18QAr8QArEQBIEQBIEgA+EQBIEQBI5wBI5wBIJwBA5wBI5wBIEQBIEQBI+gBIEQBIEQBIEQBIEQBINAA+EQBIEQBIEQBIEQBIZgArEQBIEQBIDQArDQArQAE1DQArDQArDQArEQBIOwBSEQBIEQBIDQArEQBI9wE+EQBIEQBI8wFkbwNb6QFA8wFk8wFk8wFk+QBJjwFk+QBJ+QBJ8wFk8wFkMQBA8wFk8wFk8wFk+QBAowFA+QBJ+QBJ+QBJ+QBJowFA+QBJ+QBJtQE++QBAtwFAtwFJtQE++QBSywE3+QBJYQJS+QBS8wFk+QBA8wFk+QBJ+QBJIQFSIQFSWQBJDgFIIQFSIQFSPQM3jwFkGwA1PQNAIQFSPQM3VwA+GwA1PQNAIQFSPQM3EQE+0QBbPQNAPQNAHQBAVwA+GwA1PQNAjwFkPQM3SQFJjwFkjwFkgwNkgwNkBwI3gwNkgwNkIQFSPQM3VwJkGwA1PQNAswBbswBbswBbswBbswBbPwFJswBbswBbMwM3MwM3xwBkMwM3MwM3MwM3MwM3xwBkMwM3MwM3MwM3MwM3xwBkMwM3MwM3MwM3MwM3xwBkMwM3MwM3MwM3MwM3xwBkMwM3MwM3MwM3MwM3iwBJMwM3MwM3MwM3MwM3xwBkMwM3MwM3MwM3MwM3xwBkMwM3MwM3uwA/RQM1MwNAuwA/uwA/uwA/RQM1MwNAuwA/uwA/uwA/RQM1MwNAuwA/uwA/uwA/RQM1MwNAuwA/uwA/uwA/uwA/MwNAuwA/uwA/uwA/RQM1oQE2uwA/uwA/uwA/RQM1+QBSuwA/uwA/uwA/RQM1MwNAuwA/uwA/gwNkgwNkEQBRbwNbgwNkgwNkgwNkIQFJbwNbgwNkgwNkgwNkIQFJbwNbgwNkgwNkgwNkIQFJbwNbgwNkgwNkgwNkIQFJbwNbgwNkgwNkgwNkjwFkbwNbgwNkgwNkgwNkOwA3bwNbgwNkgwNkgwNkIQFJbwNbgwNkJwM2JwM2JwM2JwM2JwM2JwM2JwM2JwM2EwBbHwFIEwBbHwFIEwBbHwFIEwBbHwFIEwBbHwFIEwBbHwFIEwBbHwFIEwBbHwFIGwA+oQE/HAE1ogEsrQFSrgE+SQFA2QFHIgAs4wEsrQE3rQFbogE2qwFIrQE3twFSMwFRRQM1jwFktwFS+QBJ1QFJ5wFI9gArzQE1NQFbXQFA0wFI1QE3GQErGQA/9gBI4gE2+AEriQJAjwFkXQFJiQAsrQFJtQE2gABILAMruwA1JwM2gABILgErLgE1fQE2NQFSLgErMwAr+wA2JQM2EQJSMwArjwFkXgE1RwE1XgE1jwFkHQBJ0AArGwA1LAMrZgA1jwFkOAE+fgFINQFJPQNSOwM+nQA2uwA20gArOwM+/QArOAErOQA20gA+PwFJjgAsgAArMQNIjgAsjgAsQAE2QAE2nQE2QAE2QAE2SgMrSgMrNAM1SgMrSgMrwwE/HQJIBQI1kQE1wwE/BQEr9wA+GQE1kQE1BQErVQEsVQEstgE2VQEsVQEswwE/HQJIkwA2wwE/wwE/OgEsOgEsWwE2OgEsOgEsZgAsZgAsMwNSGwA2ZgAsJwBAJwBAgwE1JwBAJwBAyQAsyQAsUQAsyQAsyQAsNgErNgErJQAsNgErNgErtgArHwE2uwBIbAA+tgArPwFSRwFRMwFIiwBAPwFSJQM1JQM1UgM2JQM1JQM1IwA2IwA2BgIrJwBJIwA2vQBJvQBJlAA1vQBJvQBJVAErVAErsgBRVAErVAErTQMrTQMrrwBRTQMrTQMriwA3iwA3SQNIiwA3iwA36QFA4AErugA+mAE16QFA8wAsegEr4wE2rgE28wAsaQI1aQI1SQM2aQI1aQI1bQE2QgMsegFIbQE2bQE2ZgArZgArvQBJZgArZgArPwFSPwFSRwFHPwFSPwFSHQErHQErtgA2HQErHQErOwBAOwBARQM1OwBAOwBADAA+ZgAstgBIEgAsDAA+NgE1DQArOAE1SQFbNgE1JwM2JwM2SwI/DwJRJwM2IwArIwArRQM1SQE3IwArogEiGAAikwBR8wFkogEiMAE1XQFJnQE2VQE+MAE1ywFJ+QA3DwI2ywFJywFJXQFJXQFJ2AFRXQFJXQFJmQFbogBI5wE2qwE/6QFSywAsXQFAXAFRjwFkywAs+AE1mgA12QA2+AE1+AE1dgI0agEsxQE0NAAsdgI0tAA1EgA1OwNIHAA+tAA1jwFkQQE12QA1NQFJjwFkbQA3AwFSOwM1bQA3bQA3YwBkYwBkRwEsYwBkYwBkOwNRWQBJUQBIbAAiLAM1SQFAIwM1MQNRywArSQFAUgM/+gAryQBIOQA/UgM/HQBJ9wErZQE/OwBJHQBJ4QFIuwAsIQM/4QFI4QFI4wE2SQFSdgFR4wE24wE26QE3oQE/OwNI6QE36QE3ZQE2ZQE2rQBIZQE2ZQE2owFbLgMrMQNI3AFIqQBJLAMrtgA+8wA1XQFJLAMr2QA/XAI1ZQNACQIsiAIirgErwwE2ogEswwEsrgErtgAr2wBSuwBItgArtgArewBIewBIQQE1ewBIewBIngArngArnQA1ngArngArZgErZgErGwI3ZgErZgErZwNItAArxwBkNAMrOwM2RwNA7gArSAFIfAE1QAErKgMrKgMrHQE1DAA1KgMrZwFJZwFJgwE29wE+ZwFJDgA+DgA+UgA1DgA+DgA+eAA2eAA2PQFHeAA2eAA28ABI8ABIqQFR8ABI8ABIXgE2XgE2rgE1XgE2XgE28ABI8ABIvQBS8ABI8ABIXQFSXQFStQE/XQFSXQFSDgA1DgA14QEsDgA1DgA1XQFSDgA1MQFR8ABI8ABIHAA1HAA1UgA+HAA1HAA1ggA1ggA1VwA/ggA1ggA1HAA1tgAsAQE12wBSHAA1HAA1tgAsZwFJ2wBSHAA1zwA2tgAsUgBI2wBSzwA2jwFkjwFkgwE/ewFbjwFkyQAiyQAiOgJRyQAiyQAiHAA1tgAsmAA25wA/HAA1NQNI8wFk8wFkjgA2NQNI8wFk7wBAXQFbsAFI8wFkUQNJoQFI8wFkUwM/UQNJUQNJrgFItwFJZQFIUQNJUQNJiQI36QFJgAI+UQNJtgEtrAEsjwFkjwFktgEtywFJlQBJowFJiQJJywFJwgE/NQFAZwFSQgM2wgE/WQBSgQBAFwFbvQBSWQBSjwFkjwFkSQBIjwFkjwFkvQBS0QBSxwBkYwBkvQBSvQBSjwFkNQFJgwNkvQBSvQBSfwA1swBSgwNkvQBSjwFkhAA/jwFk7wBSjwFknwBbYwBkHQBJAwFAnwBbAwFSNgFRKQNAiwBAAwFS2wBJJwM+vQBSlwFI2wBJ2wBJfgE+vQBSlwFI2wBJ2wBJJwM+vQBSlwFI2wBJ2wBJJwM+vQBSlwFI2wBJ2wBJlQBJvQBSlwFI2wBJ2wBJJwM+KwFklwFI2wBJ2wBJJwM+mQFblwFI2wBJ2wBJJwM+vQBSlwFI2wBJPQNJbwNS0QBSgQBAPQNJPQNJbwNSPQNSgQBAPQNJPQNJbwNSPQNSgQBAPQNJPQNJbwNSPQNSgQBAPQNJPQNJbwNSPQNSgQBAPQNJSQFJ7wBJPwFJiwBSSQFJPQNJAQE/PQNSgQBAPQNJPQNJbwNSPQNSgQBAPQNJlQBAoQFRlQBAlQBblQBAjwFkSwM1jwFkjwFkjwFklQBAaANI8wFklQBblQBAlQBAaANI8wFklQBblQBAlQBAaANI8wFklQBblQBAowFbRQM1mQFSQQFRowFboQFIoQFI9QEtoQFIoQFIlQBAaANI8wFklQBblQBA0QBAEQA/KQNJFgE+0QBA0QBA7wBSjwFkZwNI0QBA0QBAEQA/AwFSZwNI0QBA0QBAEQA/awA/ZwNI0QBA0QBAfwAsawA/ZwNI0QBAjwFkjwFkRwNS7QA/jwFkgQBbgQBbMwBIgQBbgQBb0QBAEQA/WwNJZwNI0QBAlQBAlQBAlQBAlQBAlQBAlQBAlQBAlQBAxwBkHQBAxwBkHQBAxwBkHQBAxwBkHQBAxwBkHQBAxwBkHQBAxwBkHQBAxwBkHQBAKwFkKwFk8wFkKwFkKwFkKwFkKwFkXQFJKwFkKwFkKwFkKwFkJQI3KwFkKwFkKwFkKwFkjwFkKwFkKwFkKwFkKwFk8wFkKwFkKwFktwE3twE3twE3twE3twE3KwFktwE3AwFAtwE3KwFkKwFktwE3VwJktwE3KwFkHwE/HwE/YwBkHwE/HwE/HwE/HwE/jwFkHwE/HwE/HwE/HwE/VwJkHwE/HwE/HwE/HwE/ZwFAHwE/HwE/HwE/HwE/YwBkHwE/HwE/jwFkjwFkjwFkjwFkjwFkHwE/HwE/OwA3jwFkHwE/HwE/HwE/NQFAjwFkHwE/MQBJ8wFk8wFk8wFk8wFkrQFAnwBA8wFkKwFkYwBkbQBAbQBAbQBAjwFkOwA3bQBA8wFk8wFk8wFk8wFk8wFkJwBAMQBJ8wFkEwBAjwFkHQA3gQBAgQBAjwFkVwJkJwA3MQBANQFA8wFk8wFk8wFkjwFkmQE3YwBk0QBAjwFkYwBkYwBkYwBkjwFkOwBAVwJk8wFkjwFk/QFJ8wFk8wFktwFAJQJAZwE3KwFkJwBA/QE3GwJA0QA3jwFkVwJkVwJkowFAmQFA8wFk8wFk8wFkjwFkWwNA8wFkHQBJHQBJYwBkYwBkYwBkHQA3AwFJYwBkmQFJ8wFk8wFk8wFk8wFkNgE2MAErtwFSMAErMAEr4AE1mQFSywFSmQFSmQFSVAEsOwBbZwFSOwBbOwBbJAMrmQFJlwFImQFJmQFJjwFktwFAtwFAtwFAtwFA+AFI0QErlQE00QEr0QErSQFANQFSGwJSNQFSNQFS0AA2FQArYwBkFQArFQArPwFJPwFJNQFJPwFJPwFJOQA/OQA//QFSOQA/OQA/YAEsYAEsNAArYAEsYAEseAA+bAArTwBSbAArbAArJwBJSQFAMwE/SQFASQFARAIrRAIrGQA+RAIrRAIreAA+SQFACwIsbAArbAArKgArjgA1nAErjgA1jgA1KgArjgA1VQE+jgA1jgA1KgArjgA1DgArjgA1jgA1KgArjgA1NgE1jgA1jgA1KgArjgA18wFkjgA1jgA1KgArjgA1mgE1jgA1jgA1KgArjgA1GQAsjgA1jgA1KgArjgA1wgErjgA1jgA1ZgA2ZgA2eAA1ZgA2ZgA22wBJ2wBJDQAr2wBJ2wBJ2wBJ2wBJ/gEr2wBJ2wBJ2wBJ2wBJZwE32wBJ2wBJ2wBJ2wBJEwBJ2wBJ2wBJNgE1NgE1jwFkNgE1NgE1NgE12wBJOwBJNgE12wBJNgE12wBJCAIsNgE12wBJqwE1qwE1owFJqwE1qwE1qwE1qwE1MAE1qwE1qwE1qwE1qwE1JQI3qwE1qwE1qwE1qwE1QAE1qwE1qwE1mgE1mgE18wFkmgE1mgE1qwE1qwE1XQFAqwE1qwE1qwE1qwE1lQE1qwE1qwE1qwE1qwE1wgEsqwE1qwE1IgMrIgMrHQBJIgMrIgMrhQFShQFSQAE1hQFShQFSbQBSIgMrEQJJbQBSbQBSbQBSIgMrjwFkbQBSbQBSbQBSbQBSYwBkbQBSbQBSbQBSIgMrjwFkbQBSbQBSbQBSIgMr/QFSbQBSbQBSbQBSIgMrGwI3bQBSbQBS5wE/KQAr8wFkKQArKQArPwFbVAE1XQFSVAE1VAE1mgEsgAIr/QFSgAIrgAIrmgEsgAIrXQFSgAIrgAIrmgEsgAIrmgErgAIrgAIrPwFSOAEstwFSOAEsOAEskgFRkgFRlgErkgFRkgFRQAFRQAFROwBSQAFRQAFRMQM2MQM2YwBkMQM2MQM25gA15gA1jwFk5gA15gA1yQBI2gAsOwBJ2gAs2gAsyQBI2gAsNQE32gAs2gAsyQBI2gAsVwA+2gAs2gAsNQFb5gA1NQFJ5gA15gA1yQBI2gAsYwBk2gAs2gAs5gA25gA2GwJb5gA25gA22wBS2wBSmQFJ2wBS2wBSiwBJWwFIkwE2WwFIWwFIRAIrRAIrywFJRAIrRAIrOwMrHgErHwI1HgErHgErOwMrHgEr8wFkHgErHgErJgArhgA1XQFJhgA1hgA1IwI/5gE0JQJA5gE05gE0kwBI7QA2ZwFS7QA27QA2awA2awA2DAArawA2awA2QQE+QQE+jwFkQQE+QQE+OAEtgQBA/QFJgQBAgQBAOAEtgQBAGwI3gQBAgQBAFQA/gQBAFgE+gQBAgQBAOAEtNQFbjwFkNQFbNQFbOAEtgQBA/QFJgQBAgQBAOAEtgQBAGwJSgQBAgQBAZgAsZgAspQE1ZgAsZgAsZgAsZgAsewAiZgAsZgAsZgAsZgAsKQAiZgAsZgAsZgAsZgAsNQFbZgAsZgAsZgAsZgAsmQFSZgAsZgAsSQFJSQFJzAArSQFJSQFJSQFJZgAsEAA1ZgAsZgAsSQFJZgAszQAsZgAsZgAsFQAtFQAtHQBSFQAtFQAtFQAtFQAtNQE3FQAtFQAtFQAtFQAtGQAsFQAtFQAtFQAtFQAt1QArFQAtFQAtFQAtFQAtHQBJFQAtFQAtFQAtFQAtNQFJFQAtFQAtFQAtFQAtCAI2FQAtFQAtFQAtFQAtQQE2FQAtFQAtoQE/0QBS8wFkMQA3oQE/uwA/jwFk8wFkuwA/uwA/EQA2vQA3VwJkEQA2EQA2jwFkjwFkJwA3jwFkjwFkKQM3+QBJ+QBSvQBJKQM3twE3XQFStwFJ6QFAtwE3MQM+pwBI8wFkYwBkMQM+jwFkjwFkjwFkjwFkjwFkEwBAFwFbIQFSOwMrEwBAjwFkjwFkYwBkJwA3jwFkKwFkKwFkBwJJKwFkKwFkjwFkjwFkJwBAjwFkjwFkEQA2JwM1PQNSgwNkEQA2iwBA7wA3JwBSjwFkiwBAAwFAAwFAOwBSVwJkAwFAGwJSGwJSjwFkGwJSGwJS8wFk8wFkowFSbQBb8wFk8wFk8wFkrQFJbQBb8wFk8wFk8wFk6QFJbQBb8wFk8wFk8wFk2wBSbQBb8wFk8wFk8wFk2wBSbQBb8wFk8wFk8wFkrQFJbQBb8wFk8wFk8wFk8wFkbQBb8wFk8wFk8wFkAwE3bQBb8wFkKwFkKwFkYwBkKwFkKwFkKQNJKwFkNQFJIQE3KQNJKQNJKwFkOwBJIQE3KQNJKQNJKwFkxwBkIQE3KQNJKQNJKQNJxwBkIQE3KQNJKQNJKwFkNQFSIQE3KQNJKQNJKwFkgQBSIQE3KQNJKQNJKwFkOwBbIQE3KQNJlQBJ1QFA8wFklQBJlQBJlQBJ1QFAxwBklQBJlQBJlQBJ1QFAHwE2lQBJlQBJlQBJ1QFAlQBSlQBJlQBJlQBJ1QFAlQBSlQBJlQBJiQA+iQA+twFSiQA+iQA+hwIrhwIr8wFkhwIrhwIrlQBJ1QFANQFSlQBJlQBJbQBSbQBSEwBSbQBSbQBSRwNSRwNSNQFARwNSRwNSRwNS2wBAVwJkbQBA2wBARwNS2wBABwJAbQBA2wBA2wBA2wBAKwFkbQBA2wBAjwFkjwFkYwBk0QBJjwFkbQBJbQBJVwJkbQBJbQBJZwFAZwFAjwFkZwFAZwFAOwM1OwM1mQFAOwM1OwM1OwM1OwM1owFJOwM1OwM1OwM1OwM1owFJOwM1OwM1OwM1OwM1owFJOwM1OwM1OwM1OwM1owFJOwM1OwM1OwM1OwM1MQBAOwM1OwM1OwM1OwM1YwBkOwM1OwM1OwM1OwM1kwJSOwM1OwM1bQA3bQA3YwBkbQA3bQA3bQA3bQA3EwBAbQA3bQA3bQA3bQA3HQBJbQA3bQA3bQA3bQA3HQBJbQA3bQA3bQA3bQA3HQBJbQA3bQA3bQA3bQA3JwBSbQA3bQA3bQA3bQA3VwJkbQA3bQA3bQA3bQA3OwBSbQA3bQA3qwE/gAA28wFkKQA/+QBSNQFbgwE/XQFAWwE/RAEsywE3owFJywFS9wA1HQEsQAE1GwErswE1jwFktgE1kgE+kgEs0wE/qwFICAErNQFS4wE/twFJXQFJqwFImgE+zQFR1QFbjgArnwE27wBAXQFAXQFStwFJXQFAZwM+bAArUgA+uwA2gAA1LQE2EwA3jwFkNQFShQFJRAIr/QE3VwJk9gEr/QE36wAsHwAtNQA+PwFbZwFJKQNbZwNIHwE1uwA12gA+jwFkJwBAhQFSWQBJRwFImAA/awA/KwFkLAM1lgArFwAsHwA2ZwFbNQFJPgMr2QA22QA2lQBJ2QA22QA2pQE1pQE1jwAspQE1pQE11gA22QA2zAAsTwM2TwM21gA22QA2fAA1TwM2TwM21gA2TwM2mQFATwM2TwM2QAM2QAM2rQFSQAM2QAM2SQMrSQMrVwJkSQMrSQMrOAE1OAE1XQFJOAE1OAE10gA10gA1EwBJ0gA10gA1NQFSNQFS7wBSNQFSNQFSIQMrLAMi/QFS7gAsLAMiIQMrLAMiCwI17gAsLAMiIQMrLAMiEgArEwBbLAMiOAE1OAE1ggAi7gAsOAE1eAAseAAsCAI2eAAseAAs5gAr5gArEQJA5gAr5gAr1gAskwA2owFS1gAs1gAsDQA1DQA1twFSDQA1DQA1VAA2VAA2wgE/VAA2VAA2kQE1kQE18wFkkQE1kQE1uAA1uAA18wFkuAA1uAA1VgE+tQFRtwFJkwErtQFRjgA1nwE1JQJbnwE1nwE1NgE+ewFbNgAiewFbewFbZwM+ZwM+EwA3ZwM+ZwM+jwFkjwFkNQFJjwFkjwFkuQAruQArzQA1uQAruQAr7QA27QA2NQFS7QA27QA2rABIrABItgAiawAsrABIPgNIZwA+SQFJfAE1ZwA+BwJSBwJSVwJkGQErBwJSSQFASQFAXgEriQA2SQFAmQFSuAAr8wFkmQFSmQFSjwFkjwFktwFSgwE2jwFkmQFbmQFbNgA1mQFbmQFbVAE1VAE1ZwFJVAE1VAE1KwFkmQFJ4gE/0wFIjgAshQFSJQA+XQFAVAEsbwFIwgFIJQJSwgE/JQJSJQJSQAFHWQE1YgE11wFRWQE10gA1UQA1HQBAvQBA0gA1NQFANQFSSQE3PQFINQFA0gAr0gAr/QE30gAr0gAr5gA+5gA+JwBS5gA+5gA+PQNAGwA/IgMrEwBAGQE1JwBS7wBAJwBJNQFANQFJ+wBIYwBk/QFJYwBkYwBkEgIsEgIsEgJIIAArEgIsvQBJrgBIlQBA3wFS3wFSWwFIjwFktwFAPQE2PQE2nwE1mgA+mgA1mgA+mgA+qwE1qwE1pwE1qwE1qwE12gAsqgEsnAE2tAAhvQBJDgArowArPwFSqAArlAArFAE1oAE28wFkTwM2oAE2RQE1swEsYgE+awMrswEsgAA1gAA1KgMsgAA1gAA1NgE1yQA2jwFkNgE1NgE1gQA3gQA3/QFJgQA3gQA35gAr5gArGwJJ5gAr5gArfwA2bAA/EgAsbAArsgBIQQE1SAE+NQFASQFbPwFA/AE1/AE1CAI1JQM+/AE1EgItIwArEgI1ZwFJIwArKgA+KgA+rQFAKgA+KgA+rQFSrQFSVgE+rQFSrQFSrQFSrQFS+AFIrQFSrQFSrQFSrQFSEgI/rQFSrQFSrQFSrQFS8wFkrQFSrQFSgQBJgQBJPwFbgQBJgQBJ9QAr9QAr/QFJ9QAr9QArrQFSrQFSEgI1gQBJrQFSyQA+yQA+HQBbyQA+yQA+0AA10AA1NQFA0AA10AA1IQFJIQFJOwBSIQFJIQFJIQFJIQFJGwJAIQFJIQFJIQFJIQFJHQBbIQFJIQFJiwBJiwBJNQFAiwBJiwBJEwBJEwBJ9QErEwBJEwBJywA+ywA+/QE3ywA+ywA+8wFkSgM18wFkjAA2mQFbNQFSWwE2jwFkWwFINQFbrQFS2QBI8wFkowFbrQFSYAFIhQFAZwFbHwArZwFSRQBbcAI/8wFkpQEruAA/WwFRWwIsXQFStwFbVAE2kwI3rQFAwgFRmgE/ywFbPwFJSwM+swFI8wAstwFADwFRMQNRIQNRUgArDwFRiwBJQAMsNQFSiwA3iwBJUgM2DwA2VwJkAgE/UgM2jwFkMQFIPwFJZwFJjwFkHwE2HwE1KQNSaAM+HwE2NgFRtwArjwFkNQFJRwNAHQE/OwM1YwBkEQJbHQE/OwE2ywA2ZwFSZwFSOwE2mQFArQFSowFJTwMtmQFA2wBbfgE2twFS2wBb2wBbHQBA0gA2pQE2HQBAHQBAiwBAqwE/BwJAiwBAiwBAowFSjgA26QFb8wFkowFSWwE/VQE/SQFbVgErWwE/BwJAkQA/JQJSxwBkBwJAWwE/VQFIHgJIRwE/owFSKwFkNAMsNANRHQBAKwFkSAE/gwFIggBINQFASAE/2wBb2wBbHQBS2wBb2wBbPwFbPwFbOwBJPwFbPwFbPQNJGwA2ZgBI2QA1PQNJHQBSNQFSggBRiwA3HQBS/QFb/QFbAwFSUwNR/QFbYwBkZwA1IABIzwA/YwBkjAAsoQE2uABI3gFIjAAs4wE/MQMsNgE/4wE/4wE/uQA1aAA/owFAuQA1uQA1SgM1iQA12QA2SgM1SgM1tAA/rwI04gFIpAFRtAA/IQM2KwA2XQFJWgE2IQM2nwBJOwM1oAFIggI1nwBJLQE+HwIszgE/VQE/LQE+IgM/KgMsEwBbEwBSIgM/bAA2RQM1eABIPgMrbAA2HQA3EwBbnwBSfQBIHQA3hAA1JwBAQwNIRQFRhAA1fwA2uwA2PQNStgAsfwA2PwFAiwBAPwFbQAM2PwFAVwJk/gEsOwBbuQA2VwJkYAE26wA+EwJRNQFbYAE22AFR2AFRnAE/2AFR2AFRNQFANQFAIgBINQFANQFA2AFRpAE2mQFbqAI12AFR2AFRpAE2WgJIqAI12AFR+QBSpAE2mQFbqAI1+QBSjAA/jwFkWgJItwFJjAA/+QBSpAE2pAFRqAI12AFR+QBSpAE2zABRqAI12AFR0QBA0QBA0QBb0QBA0QBAEwBAiwBJLgFRKQNSEwBAEwBA0QBAOwBSKQNSEwBAEwBA0QBAYwBkKQNSEwBAEwBA0QBAYwBk0QBSEwBAQAE/5gA1NQFJKQNSQAE/FQA1FQA1OwBbBwJbFQA1EwBAGQAr/gFRKQNSEwBA8wFktwFAIwJRywFJ8wFkXQFAywFJZwFJ2QBINQFJOwBS/QFJYwBkNQFJOwBJGwJJuwJkuwJkuwJkuwJkuwJkiwBJuwJkuwJkEwBb2wBS2wBS2wBS2wBSiwBJOwBJ2wBSMQBAmQFSmQFSmQFSmQFS8wFkmQFSmQFSHQBJNQFA0QBb0QBb0QBbjwFkEQJJNQFAlQBStwFJowFAowFAowFAJwBJ8wFkowFA0QBSjwFkYwBkYwBkYwBkjwFkEwBAYwBkmQFSmQFJmQFJmQFJmQFJtwFJYQJbowFSFwFbjwFkHQBJHQBJHQBJNQFJYwBkBwJbYwBkYwBkYwBkYwBkYwBkHQA3YwBkYwBkbQBSPwFJ2wBS2wBS2wBSSQFA2wBS2wBSVQE2hwI2pQEshwI2hwI2VQE2hwI2sAE2hwI2hwI2VQE2hwI2wwE2hwI2hwI2VQE2hwI2EQJbhwI2hwI2TgMrhwI28wFkhwI2hwI2VQE2cwFRNQFbcwFRcwFRVQE2hwI2kgEshwI2hwI2VQE2hwI2mgA/hwI2hwI2EQA+EQA+HQBSEQA+EQA+EQA+EQA+QAErEQA+EQA+EQA+EQA+CAJIEQA+EQA+EQA+EQA+XgFIEQA+EQA+EQA+EQA+zwA1EQA+EQA+RwFRRwFRjwFkRwFRRwFRRwFREQA+9gE+EQA+EQA+RwFREQA+GwI3EQA+EQA+mQFSpwErpAErnAFRnAFR8wAsNAA1qQEs0QBJNQFAyQBH0QBA0QBAJwA3YwBkbQBbmQFbNQFJywFJEgI1mQFbiwBAlAA2MAE1HQBb5gA09gEsXwE2HQBbNQFJCAJIEQJJaAAs0QBb8wFk0QBb0QBbaAAs0QBbXQFA0QBb0QBbaAAs0QBbLQA10QBb0QBbaAAs0QBbOwBJ0QBb0QBbaAAs0QBb8wFk0QBb0QBbowFbowFbXQFbowFbowFbaAAs0QBbMwBI0QBb0QBbaAAs0QBbkwE+0QBb0QBbzwA/PQNJHQBbPQNJPQNJzwA/PQNJIABRPQNJPQNJzwA/PQNJGQA/PQNJPQNJzwA/PQNJJwBbPQNJPQNJzwA/PQNJ0QA3PQNJPQNJzwA/PQNJjwFkPQNJPQNJzwA/PQNJ/QFJPQNJPQNJzwA/PQNJOwBbPQNJPQNJmQE3KwA2JQJbxQE+mQE36gA/8QA/VAFIHQBSjwFk/gE1ZwArYwBkjwFk/QFSXwE2mQFApQE1BAE/EgI2BAE/mgE2yQBI8QA/HQBbPwFbYwBkYwBkYwBkJwBSNABIYwBkxwBk+QBA8wFkxwBkxwBkMwE1jwFk8wFkMwE1MwE1+QBA+QBA8wFk+QBA+QBAtwFJtwFJjwFktwFJtwFJrQFS8wFk8wFkHwFI8wFkXQE3TwNIjwFkTwNITwNI8wFk8wFk8wFk8wFk8wFk8wFk8wFkXQE38wFk8wFkKQNJfwAr0QA3KQNJKQNJ7wBA7wBAjwFk7wBA7wBAFwFbfwArVwJkVwAsFwFbGwJJGwJJZwFAGwJJGwJJFwFbFwFbTwBbVwAsFwFbhQFAhQFAPwE3SQE3hQFAGwA/GwA/VwJkTQJAGwA/jwFkjwFkjwFkjwFkjwFk+QBS+QBS8wFk+QBS+QBS+QBS+QBSjwFk+QBS+QBS+QBS+QBSVwJk+QBS+QBS+QBS+QBS/QFA+QBS+QBS+QBS+QBSMQA3+QBS+QBSgQBJgQBJ8wFkgQBJgQBJ+QBS+QBSAwE3+QBS+QBS+QBS+QBSywFA+QBS+QBSMwM3MwM3YwBkMwM3MwM3MwM3MwM3JwBAMwM3MwM3MwM3MwM32wA3MwM3MwM3MwM3MwM3YwBkMwM3MwM3MwM3MwM3gQA3MwM3MwM3jwFkjwFkNQE3jwFkjwFkjwFkMwM32wA3MwM3MwM3jwFkMwM3VwJkMwM3MwM38wFk8wFk8wFk8wFk8wFk8wFk8wFkjwFk8wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFk8wFktwFA8wFk8wFkaQI2aQI28wFkaQI2aQI28wFk8wFktwFJ8wFk8wFk8wFk8wFkMQBJaQI28wFk8wFk8wFktwFSaQI28wFkHwE/HwE/HQA3HwE/HwE/0QA30QA3jwFk0QA30QA30QA30QA3BwI30QA30QA30QA30QA3JwBA0QA30QA30QA30QA3EwBA0QA30QA3jwFkjwFkjwFkjwFkjwFkbwNbbwNbVwJkbwNbbwNbbwNb0QA3ZwFA0QA30QA3+QBANQFAYwBkiQJAiQJAXQFJVwJknwBAPQNAPQNAYwBkPQNAPQNAPQNAPQNANQE3PQNAPQNAPQNAPQNAnwBAPQNAPQNAPQNAPQNAYwBkPQNAPQNAPQNAPQNAYwBkPQNAPQNAPQNAPQNA7wBAPQNAPQNAPQNAPQNAVwJkPQNAPQNAPQNAPQNAVwJkPQNAPQNAfwA+5wFI8wFkjgAsjgAsVQFIMAE1twFAMAE1MAE1rQFA8AA1nwEr8AA18AA1swEsrwE1XQFArwE1rwE1rQFJ2wBJrQFSrAI/mQFAjwFkVgE/8wFkMAE+WwFR1QFJkgEi8wFkoQE+kgEijwFkbQEstwFAXQFSbQEsKwFkZwNITwBbKwFkKwFkEwBbywArNQFJywArywArlgA1JwM2VwJkJwM2JwM2/QFJ/QFJMQE1/QFJ/QFJZgA1EgAtTgA+MQMtEgAtEwBJJwM+hQFJjwFkhQFJNAA1MQM2OwBS/QE3MQM2ewFbOAFIZwFAjwFkOAFIKgArKgArlQA3KgArKgAr2wBArQFSpwFIrQFSrQFS2wBArQFSnwFIrQFSrQFS2wBArQFSOgErrQFSrQFS2wBArQFSrQFbrQFSrQFSiwBbiwBbPwFbiwBbiwBbowFAowFAywFAowFAowFA2wBArQFS9QA+owFArQFSNAM1NAM1yQBINAM1NAM1IgM1IgM1ZwA1IgM1IgM1IgM1IgM1HQBJIgM1IgM1IgM1IgM1/QFAIgM1IgM1IgM1IgM1DAArIgM1IgM1ZwA1ZwA1SQFJZwA1ZwA1bQBSbQBSNABIbQBSbQBSZwA1IgM1YAE1IgM1IgM14gEr4gEr8wFk4gEr4gErnAE/fwA1kQFHfwA1fwA1nwEsfwA1KQA2fwA1fwA1nAE/fwA1HQJIfwA1fwA1nAE/fwA1mQFJfwA1fwA1jAA2SwMstwFJSwMsSwMsMQM1yQEsywFJyQEsyQEsewA1VgE1swErVgE1VgE1JwM1JwM1HQBSJwM1JwM1PwMsPwMsJwBbPwMsPwMsPQE/PwMs1wAsZwA+UQAsQAE/QAE/GwJJQAE/QAE/tgA+UQAsWQBJUQAsUQAsPQE/OAE1SQFbZwA+OAE1MwBIMwBI/QE3MwBIMwBIjwFkjwFkhwA1jwFkjwFk+QBS+QBS8wFk+QBS+QBSPwFbPwFb6gArPwFbPwFbKgArCwE1ywE3CwE1CwE1XgE1XgE1IwAiXgE1XgE1KgArCwE18wFkCwE1CwE1twFShgA1kwFIhgA1hgA1fAArfAArrQFSfAArfAArWwE/2QFRXQFJ2QFR2QFRsgBIsgBIYwBksgBIsgBIJwBAJwBANQFSJwBAJwBAyQA1FQA//QFJIgMiFQA/yQA1FQA/OwBJIgMiFQA/yQA1FQA/LAMrIgMiFQA/0gBRJwBAjwFkhQE3JwBA/QE3/QE3YwBk/QE3/QE3QAE2QAE2IwA/QAE2QAE2SQMsSQMsowFbSQMsSQMsgwFIRwFIowE3RwFIRwFIAQEsAQEsywFbAQEsAQEsLQAsLQAsowFJLQAsLQAsrwIsuwA2pAAruwA2uwA2RwFIVQE2jwFkVQE2VQE25QE+zQEr+AEszQErzQErQAMsQAMsGwJSQAMsQAMsNAM1NAM10QBJNAM1NAM1ggArggArLQFIggArggArUwM1UwM1VwJkUwM1UwM1AQIrAQIr/QFJAQIrAQIrxwBk2QBIGwA/2QBI2QBIPwFJiQA+PwFAiQA+iQA+fQBIfQBI/QFAfQBIfQBIfQErfQErOwE+fQErfQErGwA2GwA28wFkGwA2GwA2GwA2GwA26gArGwA2GwA2GwA2GwA2mgErGwA2GwA2GwA2GwA2XgE1GwA2GwA2GwA2GwA2KgAsGwA2GwA2hAA2hAA2pAA2hAA2hAA2GwA2GwA2WgJIGwA2GwA2GwA2GwA2VwJkGwA2GwA2FQA+FQA+0gA2FQA+FQA+ZgA2ZgA2SQFAZgA2ZgA2ZgA2ZgA2/QE3ZgA2ZgA2ZgA2ZgA2XwE1ZgA2ZgA2ZgA2ZgA2YwBkZgA2ZgA2ggA2ggA2FwA+ggA2ggA2ggA2ggA2YwBkZgA2ZgA2ggA2ggA2EwIrZgA2ZgA2lQBAkwA/8wFkkwA/kQE1twE3tQFRtwFbXQFSsAE1rQFAnAE1ywFbowFbowFAXQFJXQFSXQFbswE+NQFS0wE/owFb3wFboQE+1QFSXQFb1QFStwFSpAA1XQFSiQJS1AFRmQFb1QFJ1QFStwFSkwA+swE/XQE3XQFbHQBSEQArTwBbDAA1UQA1QAE/LQM1jwFkjwFkPQE/CAI2zwBISwBRDwE+NQM1NQFbhwA/NQFbNQFSPwFSNQNHrABISABR2QBIfwBRjwFkjwFkewFbNQFbjwFk0QBArAA+JwM1uwA/qgBI9wFRSQFbjwFkRwNAPwFS5wFImQFSowFAoQE25wFIPgErRAFI8wAsPgErPgEryQFIogErkQA1TQMsyQFIrgE+QAE1swE2rgE+rgE+owFblABI8wFkjAA+oQE15wAs1QA1jwA+fAArnAE+nAFItABI8wFkeAA+owFSnAFIJQA1rQFSsAE+agI1MwNSbQA30QBSEwBbMwNSPwE3PwFSNQFJUQArPwE3RgI/OwM+/QFbVwJkRgI/fAEriwBbjwFkQAE+fAErFQBIvQBSbAA1eAA+fwBIEwBSigA+PwM2PwFAPwFJnwBSnwBJBwJJfQA/nwBSMwBI6wA/BwJSLQFIOwFHkwBRrgA+8wFk4gEsfAAsKwA1MQMstwFSmAE+nQE+DAI1aAM+lQBSlwFRqwEsQQE+1wFIXQFbyQE/sAE1owFJkwBR3wFbkgA+1wFIWwE+sgA+twFbtwFb2QFRrABIEQA0ywFbgQI13wFSQAI+rQBIywFbjwA1rwA+bQBAbQBAyQAszwA1bAA15wAsawArDQA2RwFI5gArVwA+fwAsQwJSnQA+UgM+FwAiJwBJPwFbEwBbsgA+2gBRbQBbTwBbOwM1uwBIMwE+hABISQFJPwFbPQE+nwBSbABIWQM1OwJIqgBIPwFb/QA+JwBSSQFbOwFR8AA/0gA1rQFJ8AA/8AA/mgFItQE1SQFJmgFIzQFRkwA/kwA/NAM2kwA/kwA/mgFI1QFb8ABImgFIzQFRmgFI1QFb8wFkmgFIzQFRbQBScQFbZQJI8wBIXQFSJQJJmgFInAE+8wFk1QFSeAA/PQE/bwJHFQBIzQBIFQA+EwBJIgM1IgM1FQA+ZgArggBRJwBS1QAsZgArEwBSEgA/VwJkEQJbEgA/0QBS0QBSNQFb0QBS0QBSfwBItgBRzwA+0QBbtABIPwFbQAFRJwBb1QBRPgFRYwBkyQBRAwFJAAJIVwJkNQFSNQFSKQNSMQE/NQFSMQBAxwBk+QA3VwJkMQBAlQBAnwBAOwBJgQBJEwBAYwBkgQBAgQBAEwBAbQBSOwBJ+QBSawJAawJAawJAIQFAawJAawJAawJAVwA/VwA/VwA/VwA/VwA/7wBAVwA/VwA/YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk0QBA0QBJEwBAEwBAEwBAHQA3EwBAEwBAowFJlQBAVwAsVwAsVwAssQJAVwAsVwAsVwA/VwA/VwA/VwA/YwBkSQFJVwA/VwA/MQBAMQBAuAArMQBAMQBAkgEhkgEhzAA2kgEhkgEhyQAhyQAhSwI2yQAhyQAhIwI/IwI/1gFHIwI/IwI/2AAr2AAr8AAh2AAr2AArlwE2IgA+KgMiIgA+IgA+wwErwwErLwMswwErwwErIgIrXQFAWQM1XQFAXQFAyQAryQArEgAsyQAryQArJwBSJwBSLQM1JwBSJwBS0AAh0AAhUgMseAAt0AAhQwJbQwJbOwBSQwJbQwJb0AAh0AAhKQNS0AAh0AAhHwArHwArgwE/eAAtHwArHQBSHQBSEQA/HQBSHQBSOQA/OQA/WQM2OQA/OQA/FQArmQFAOwBSVgE+FQArMAErqAIsrwErEgAiPwMrEwBSHwBREgA1fAEsIgMrCAJRaAAsaAAsGAE1aAAsaAAsaAAsaAAsXAEhaAAsaAAsaAAsaAAsVAM/aAAsaAAsaAAsaAAsIgA1aAAsaAAsaAAsaAAsmAE1aAAsaAAsqwFIqwFIqAIrqwFIqwFIqwFIqwFIlQE1aAAsaAAsqwFIqwFIMQE2aAAsaAAsNAMrNAMrGAE1NAMrNAMrNAMrNAMrHAArNAMrNAMrNAMrNAMrKQNJNAMrNAMrNAMrNAMrOwM1NAMrNAMrNAMrNAMrGwA2NAMrNAMrNAMrNAMrUwA1NAMrNAMrNAMrNAMrUgM+NAMrNAMrNAMrNAMrUgM+NAMrNAMrMQBJMQBJMQBAMQBJMQBJrgE2rgE2jAA1rgE2rgE2MQBJMQBJjAA2MQBJMQBJMQBJMQBJnwBSMQBJMQBJMQBJMQBJVgA+MQBJMQBJaAFIaAFIIwMraAFIaAFIMQBJaAFIYQI3MQBJMQBJMQBJaAFIOwM+MQBJMQBJYwBkYwBkWQBSYwBkYwBk7gAs7gAsIwMr7gAs7gAsGAEr7gAsYwBkGAErGAErGAEr7gAs5gBRGAErGAErGAErGAErGwBIGAErGAEr5gAr5gArUwA+5gAr5gAr5gAr7gAsOwA3GAErGAEr5gAr7gAs0QBAGAErGAErmgE2mgE2LgNImgE2mgE2MAE1MAE1QAEsMAE1MAE1gQBSgQBSuwA+gQBSgQBSOgErOgErLwM/OgErOgErgAI2gAI2owFSgAI2gAI2tQE/tQE/kwE/tQE/tQE/gAI2gAI2LgMrgAI2gAI27QAs7QAsQgM27QAs7QAs0QBS0QBSHQBA0QBS0QBS0QBS0QBSIgMs0QBS0QBSfQA2fQA2uQA2fQA2fQA20QBS0QBSPQE10QBS0QBS0QBS0QBSWQBS0QBS0QBSPQE/PQE/RwNAPQE/PQE/0QBSPQE/lgBI0QBS0QBSSABISABIPgNHSABISABIYwBk8AA+nwBJ9wE/DgAsVAErEwBSrwFIEwBSYwBkIgM+9QE+YwBk5gA1JQMsEgJIXwI2WQBSXwI2WQBSXwI2WQBSXwI2WQBSXwI2WQBSXwI25wFIXwI2WQBSXwI2WQBSKwFkKwFkKwFkKwFkKwFkjwFkKwFkKwFkKQNJKQNJKQNJKQNJKQNJKQNJKQNJKQNJ2wBS2wBS2wBS2wBS2wBS2wBS2wBS2wBSDgArSANIqwE2DgArDgArhQFJjwBIvQBAhQFJhQFJHQI1HQI1WQNIHQI1HQI18QAt8QAtWwE18QAt8QAt4gE2zAE1agI/4gE24gE25wE2fAErlAA/QAA/5wE2VwA2AgIslAA2+wArVwA25wE2OgJRegFIVQM25wE2eAA1tAArHwE2eAA1eAA1bAArDQBRDQAsbAArbAAryQBIyQBIOgI+yQBIyQBIOwBSOwBSZQE1OwBSOwBSyQAiEgA1xwBkUQAryQAiUQAraQM+HwFIHAA1UQArEwBJEwBJWQM/EwBJEwBJ+gA++gA+9wE+JgAs+gA+0wE+0wE+SgM10wE+0wE+0wE+0wE+JwM10wE+0wE+0wE+0wE+KQNS0wE+0wE+0wE+0wE+JAM+0wE+0wE+kgArkgArWQBAkgArkgAr0wE+0wE+5wE20wE+0wE+0wE+0wE+lwE+0wE+0wE+0wE+0wE+RQM+0wE+0wE+EQA2OwM1KgMrIAArVwBItAA1JwM2SQA+EwBJEwBJOAM1EwBJEwBJ7QA17QA19wA27QA17QA10gA10gA1ZgA10gA10gA1GAA1yQBIQAM/GAA1GAA1kgEsyQBI4gErkgEskgEsGAA1qwEsJQAsGAA1GAA1ggIsggIsagM+ggIsggIskwFIkwFI3gFIkwFIkwFIfQErfQEruwA/fQErfQEr7gA+7gA+JgAs7gA+7gA+7gA+fQErawA1fQErfQEr7gA+fQErWQM1fQErfQErbQBSbQBSVwA2bQBSbQBSfQErfQErVwA/fQErfQEr7gA+fQErJwM1fQErfQEr7gA+fQErmQBIfQErfQErjAAsmgE2WQBJjAAsjAAspwE1NQFAzwA2pwE1pwE1jAAsZgIsTQM1jAAsjAAsjAAsZgIsSQBIjAAsjAAsgQBAugArLwBHgQBAgQBArwErZgIs3gFIrwErrwErgQBAZgIsfQBIrwErjAAsgQBAZgIsUgNRrwErjAAsGAE+bwNSGAE1GAE+GAE+NQFJOwM10AA2NQFJNQFJGAE+bQBSNANIGAE+GAE+GAE+bQBSDwFIGAE+GAE+JwNIbQBSUQA1JwNIJwNIZwA+fAE1WQBAZwA+ZwA+JwNIbQBSKQNbZwA+GAE+JwNIbQBSLANIZwA+GAE+LgM1LgM1bABILgM1LgM1SAMrSAMrMQM2SAMrSAMr1gA11gA1awAs1gA11gA1VAE1VAE1MQM1VAE1VAE1GQErbAM+uAA0GQErGQErRQMshQFAgwE2RQMsRQMsYwM1YwM1qgBHYwM1YwM1VgE2VgE2RQM/VgE2VgE20AAs0AAsJwM20AAs0AAsOwNRHwFHRQM/OwNROwNROwNRHwFHIQM/OwNROwNROwNRHwFHRQM+OwNROwNROwNRHwFHtAA+OwNROwNRJwBSJwBSUwA1JwBSJwBSOwNROwNRWwNJOwNROwNRJwA3JwA3JwM/JwA3JwA3JwM+JwMsyQA11wFRowFbSAMrTwM2QwJbIgM/IwMsDwFIHQBbFQBIUwA/WQM+JwM+KQNSEwBbYwBkSgM1KQNSKQNSJwBSYwBkSgM1KQNSKQNSPQA/YwBkSgM1KQNSKQNSPQA/YwBkSgM1KQNSKQNSPQA/YwBkSgM1KQNSPQA2dwI29wA2mQE3PQA2KQNSOwM1YwBkSgM1KQNSoQFRBwJboQFRoQFRoQFRKQNbZgNRRwFIJwBSKQNbKQNbNQFJRwFIJwBSKQNbKQNbEwBSRwFIJwBSKQNbKQNbEwBSRwFIJwBSKQNbKQNbEwBSWQBSEwA3KQNbYwBkNQFARwFIJwBSYwBkKQNbEwBSRwFIJwBSKQNbQwJbQwJbQwJbQwJbQwJbWQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3WQA3HwE2VwA/HwE2VwA/HwE2VwA/HwE2VwA/HwE2MwNbHwE2VwA/HwE2VwA/HwE2VwA/bQBJ7wBAnwBAXQFJMQBAtwE3xwBkywE3YwBk7wBAYwBkYwBkYwBkjwFkYwBkbQBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJYQJAYQJAYQJAYQJAYQJAtwFSYQJAYQJAgQBAHQA3HQA3HQA3HQA3JwBAHQA3HQA38wFkYwBkYwBkYwBkYwBkJwBJYwBkYwBk0QBAJwBAKwFkKwFkKwFkYwBkKwFkKwFk+QBJMQBAMQBAMQBAMQBAXQE3MQBAMQBAEwA3YwBkYwBkYwBkYwBkJwBJYwBkYwBkbQBSbQBSbQBSbQBSbQBSbQBSbQBSbQBSYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkTwM1TwM1MQBbTwM1TwM1TwM1TwM1mQFSTwM1TwM1TwM1TwM1HAI0TwM1TwM1TwM1TwM1HAI1TwM1TwM1HQBAHQBAMQA3HQBAHQBATwM1TwM1JwBATwM1TwM1TwM1TwM1BwJATwM1TwM1yQE2yQE2XQFAyQE2yQE2bQBSbQBSFQA/bQBSbQBSbQBSbQBSLgErbQBSbQBSbQBSbQBS/QFJbQBSbQBSbQBSbQBSaQAsbQBSbQBSbQBSbQBSYwBkbQBSbQBSNAEsNAEsJwBJNAEsNAEsbQBSbQBS/QFSbQBSbQBSbQBSbQBSZwE3bQBSbQBS1gArDAAsHQBAHQBAHQBAegI1MQBAHQBAHQBAJwBAHQBSHQBSHQBSDAA1HQBSHQBSrQFAFwAiBwJSZgE+XAIrIAArJQJA9wE+bQBAHQBA0QBA+gAs0QBADQA+aQA1NAAinQE+nQE+MQBSnQE+nQE+nQE+nQE+IgArnQE+nQE+nQE+nQE+mQFAnQE+nQE+nQE+nQE+mQFAnQE+nQE+pAArpAArmQFApAArpAArnQE+nQE+rgE+nQE+nQE+pAArnQE+mQFAnQE+nQE+pAArnQE+mQFAnQE+nQE+tAArtAArYwBktAArtAArtAArtAArJwBStAArtAArtAArtAArYwBktAArtAArtAArtAArYwBktAArtAArtAArtAArYwBktAArtAArYwBkYwBkJwBSYwBkYwBkYwBktAArYwBktAArtAArYwBktAArYwBktAArtAArMwNJMwNJmQE3MwNJMwNJhQFJMwNJZwA1hQFJhQFJhQFJMwNJ/QFbhQFJhQFJhQFJMwNJHgI1hQFJhQFJMQM1MQM1mQFSMQM1MQM1hQFJhQFJ8wFkhQFJhQFJMQM1MwNJHAI2hQFJhQFJOAMsOAMsFgI1OAMsOAMsVwAsVwAsHQBJVwAsVwAsVwAsVwAsNQFAVwAsVwAsVwAsVwAs/QFSVwAsVwAsVwAsVwAsVwJkVwAsVwAsVwAsVwAsHQBJVwAsVwAsRQM+RQM+JwBbRQM+RQM+VwAsVwAs/QFAVwAsVwAsVwAsVwAs9wE/VwAsVwAsmQFSzAArLgA/LgA/LgA/IgA19QEsywA1YwBkJwBSYwBkYwBkYwBkJwBbYwBkYwBkowE3lQBJ0QBSowE3owE3owE3lQBJNQFAowE3owE3owE3lQBJ8wFkowE3owE3owE3lQBJjwFkowE3owE3owE3lQBJRQBAowE3owE3mQE3YwNItwFAmQE3mQE3JQJSJQJS/QE3JQJSJQJS5wE/5wE/ZwFA5wE/5wE/gQBAgQBAKQNSgQBAgQBAHQA3HQA3PwFJVwA2HQA3HQA3HQA3YwBkVwA2HQA3HQA3HQA3YwBkVwA2HQA3EwA3EwA3YwBkEwA3EwA3HQA3HQA3JwBbVwA2HQA3HQA3EwA3BwJSVwA2HQA3HQA3EwA3GwJJVwA2HQA3YwBklQBAlQBAlQBAlQBAowFAlQBAlQBA0QBbYwBkYwBkYwBkYwBkYwBkYwBkYwBkXQFAXQFAHQBbXQFAXQFAXQFAXQFAjwFkXQFAXQFAXQFAXQFAMQBSXQFAXQFAXQFAXQFAMQBSXQFAXQFAXQFAXQFAMQBSXQFAXQFAXQFAXQFAXQFJXQFAXQFAXQFAXQFAMQBSXQFAXQFAXQFAXQFAJQJAXQFAXQFAbQBJbQBJbQBbbQBJbQBJbQBJbQBJjwFkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJ7wBSbQBJbQBJbQBJbQBJKQNAbQBJbQBJbQBJbQBJ7wBJbQBJbQBJ8wFk8wFk8wFk8wFk8wFkhQE38wFk8wFkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk4gEs1gA1MQBJ4gEs4gEskwE/QAE/IgBIkwE/kwE/zAA2zAA2SAI1zAA2zAA2LQAsOwJIGwJJLQAsLQAsrAEraAA1zAAs9wAsrAErLgE+HwArNQFSgAE1MwE/MQM2DAIr+AE10gA+MQM2WQErWQEr+AE1WQErWQErEwBAEwBAyQAsEwBAEwBAIQMrRwE2JwBSIQMrIQMr0QBARwE2/QFbJgAs0QBASwI2SwI2NQA+SwI2SwI2DAA2YwBkYwBkDAA/DAA20QBAUgA/JwBJJgAs0QBA0AAs0AAs/QFA0AAs0AAsIwArIwArGwJSIwArIwArCAE/CAE/YwBkCAE/CAE/CAE/CAE/5wA1CAE/CAE/CAE/CAE/PQA/CAE/CAE/CAE/CAE/0gBICAE/CAE/CAE/CAE/PQA/CAE/CAE/CAE/CAE/jAArCAE/CAE/CAE/CAE/MwArCAE/CAE/CAE/CAE/PQA/CAE/CAE/NQFbNQFb0QBANQFbNQFbNQFbNQFbFwAsNQFbNQFbNQFbNQFbHQBJNQFbNQFbNQFbNQFbHQBJNQFbNQFbNQFbNQFbHQBJNQFbNQFbNQFbNQFbJwA3NQFbNQFbNQFbNQFbOwA3NQFbNQFbNQFbNQFbHQBJNQFbNQFbDgAsDgAsKQA1DgAsDgAsVgErVgErVAE+VgErVgErjAA/jAA/1gA2jAA/jAA/jAA/jAA/5QE1jAA/jAA/jAA/jAA/mQFJjAA/jAA/SwM+SwM+JwA3SwM+SwM+pQErpQErwgE1pQErpQErzQA1zQA1rQFJzQA1zQA1bAArbAArHQBAbAArbAArbAArFQBISQFbFQBIFQBIbAArFQBIEwBSFQBIFQBIbAArFQBINQFSFQBIFQBIFQBIFQBIHQBJFQBIFQBILgEtLgEtjwFkLgEtLgEt0gAs0gAs+gBI0gAs0gAsNQFJNQFJlgA2NQFJNQFJrQFSrQFSKQArrQFSrQFSVAErVAErNQFJVAErVAErKgMrmAE1YwBkKgMrKgMrKgMrmAE1YwBkKgMrKgMrKgMrmAE1YwBkKgMrKgMrOAMrVgA+MAEsOAMrOAMrOAMrmAE1/QFSKgMrKgMrOAMrmAE1NQA/KgMrKgMrFQAsuwA/YwBkFQAsFQAsIwM1IwM1NQFAIwM1IwM1eAAiZgAiHQBbFQAseAAieAAiZgAiHQBbFQAseAAieAAiZgAiHQBbeAAieAAiDAA1JQBRNQFADAA1DAA1DAA1ZgAiHQBAFQAseAAiDAA1ZgAiyQA/FQAseAAiLAMibAA1gQBJLAMiLAMiWwFIWwFIkwFIWwFIWwFIawM+awM+/gA1awM+awM+lAAslAAsNgAslAAslAAsowFAowFAmQFJowFAowFAPQE1PQE1kwErPQE1PQE1iQI3iQI3QAAiiQI3iQI3/QA1/QA1RQE1/QA1/QA1EgA1EgA1HQBAEgA1EgA1WQBSWQBSNQFAWQBSWQBSWQM+WQM+lgArWQM+WQM+eAA1eAA1/QFAWQBSeAA1eAA1eAA1HQBAeAA1eAA1LgE1LgE1NQE3LgE1LgE1JwM2JwM2CQI2JwM2JwM2FAI1FAI1/QE3FAI1FAI1mQFbmQFbMQBAmQFbmQFbmQFbmQFbywA+mQFbmQFbmQFbmQFbEwBSmQFbmQFbmQFbmQFbwgEsmQFbmQFbBAE+BAE+EwBSBAE+BAE+mQFbmQFbNQFSmQFbmQFbBAE+mQFbEwBAmQFbmQFbBAE+mQFbtwFbmQFbmQFbywArywArYwBkywArywArywArywArJwA3ywArywArywArywArGwBRywArywArywArywArYwBkywArywAryQBRyQBRYwBkyQBRyQBRywArywArLQEsywArywArywArywArzQA1ywArywArywArywAr9wE1ywArywArEwBbJAMr8wFkbQBbEwBbVAFIJQA2NAE2GwA/VAFInwBAnwBbDAI/nwBAnwBAQAE1SAI+KgA/QAE1QAE1mQFbuwA28wFkoQEsmQFbrAE25wE2VAE/JAM2rAE2mQFb9gFImQFbmgA1mQFb9gAr+wFRWQE1mgAt9gArWQBSeAA0YwBkKQNbWQBSzwA1hQFAYwBkLQE/zwA10AA2EwBAHQBSEgA20AA2EgJREgJR/QFAEgJREgJR0AA2EwBAHQBSEgA20AA2NQFAWQBAYwBkIgM2NQFAOwA39gE1/QFS/QFJOwA3/QFbBwJbZwFAQwJb/QFblwE2JgM1WQBJlwE2lwE2lwE2JgM1jAA1lwE2lwE2lwE2JgM1KQA/lwE2lwE2lwE2JgM1KQA/lwE2lwE2lwE2JgM1KQA/lwE2lwE2lwE2lwE2RQBSlwE2lwE2lwE2JgM1KQA/lwE2lwE2lwE2JgM1KQA/lwE2lwE2YwBkNAM1bQBbKQNAYwBkYwBkNAM12wBbKQNAYwBkYwBkNAM1HQBJKQNAYwBkYwBkNAM1HQBJKQNAYwBkYwBkOwM/HQBJKQNAYwBkYwBkNAM1NQFJKQNAYwBkYwBkNAM1HQBJKQNAYwBkYwBkNAM1HQBJKQNAYwBkWQA3rAE10QBbWQA3WQA3HwFRtQFItwFbHwFRHwFRbQBbkgArjAA2PQFRbQBbbQBbkgArPwFAPQFRbQBbbQBbrAEr+QBbbQBbbQBbkwE2kgAr8wFkPQFRkwE2bQBSzQAs0QBSbQBSbQBSbQBbLwA1rwErPQFRbQBb0AAraANRHQBb0AAr0AArJQA/WQBJNAFIJQA/JQA/zwA2KwFkEwBbUgBRzwA2zwA2KwFkYwBkUgBRzwA2zwA2KwFkYwBkUgBRzwA2IAAtUwAr0QBbSQFbIAAtzwA2KwFkMwBIUgBRzwA2zwA2KwFkGQJRUgBRzwA2OAM1YwBkOAM1YwBkOAM1YwBkOAM1YwBkOAM1YwBkOAM1nAE1OAM1YwBkOAM1YwBkeABIeABIeABIeABIeABIEwBJeABIeABIWQBSSQFJiQJAiQJAiQJAiQJA/QFAiQJAYwBkxwBkYwBkYwBkYwBk7wBSYwBkYwBk2wBJ2wBJ2wBJ2wBJ2wBJtwFS2wBJ2wBJEwBSEwBSEwBSEwBSEwBSjwFkEwBSEwBSmQFb0QBS0QBS0QBS0QBSNQFA0QBS0QBSYwBkYwBkYwBkYwBkYwBkJwBJYwBkYwBkPQNJEwBAEwBAEwBAEwBAXQFAEwBAEwBAbwNbKwFkKwFkKwFkPQNSKwFkKwFkKwFkGAA1rgFIwwE2EwIspAE+MQBbEwBJ9wFI0QBSHwA1DABRYwBkYwBkNQFSOwBAYwBkYwBkqQBbqQBbqQBbqQBbNQFAqQBbqQBb0QBb0QBb0QBb0QBb0QBb0QBb0QBb0QBbHQBJnAE1MQBbMQBbMQBbKgA/MQBbMQBb2gBRQAFI0QBA0QBA0QBAHQBS0QBA/QFJpAFIVAE1zAE2zAE2zAE2JwBJzAE2zAE2YwBkYwBkYwBkYwBkYwBkSQE3YwBkYwBkNQMrZwAsJQJSwwE1aABIrgFRHQJIaABIYwBkywAsYwBkGQI/YwBkYwBkYwBk/QFSEwBAEwBAEwBAEwBAEwBANQFbEwBAEwBAYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkbwNSbwNS8wFkbwNSbwNSPwFAPwFA8wFkPwFAPwFAPwFAXQFAowFAXQFAXQFAPwFAXQFAZwFAXQFAXQFAlQBJlQBJ8wFklQBJlQBJXQFAXQFAjwFkXQFAXQFAPwFAXQFAbQBAXQFAXQFAJQI3JQI3VwJkJQI3JQI3IQFbIQFb0QBJIQFbIQFbPwFbPwFbYwBkPwFbPwFbYwBkYwBkOwBJYwBkYwBkYwBkYwBkNQFAYwBkYwBkgQBAgQBAYwBkgQBAgQBAYwBkYwBkYwBkYwBkYwBkYwBkgQBAVwJkYwBkYwBkVwJkVwJkVwJkVwJkVwJkbQBbNQFJowE3owE3owE3XQFAEwBAowE3YwBkNQE3YwBkYwBkYwBkbQA3YwBkYwBkmQFbmQFbKwFkmQFbmQFbmQFbmQFbKwFkmQFbmQFbmQFbmQFbVwJkmQFbmQFbmQFbmQFbywFAmQFbmQFbmQFbmQFbMQBJmQFbmQFbmQFbmQFbXQFAmQFbmQFbmQFbmQFb2wBJmQFbmQFbmQFbmQFb/QFAmQFbmQFbYwBkYwBk0QBAYwBkYwBkYwBkYwBkiwA3YwBkYwBkYwBkYwBknwA3YwBkYwBkYwBkYwBkGwJAYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkjwFkYwBkYwBkYwBkYwBkVwJkYwBkYwBkYwBkYwBkAwFAYwBkYwBkYwBkNQE3mQFAmQFAmQFAYQJSRQBAMQA3EwA3jwFkYwBkYwBkYwBkJwBAYwBkYwBkbQBJbQBJMQBSbQBJbQBJoQFRNAMs8wA2NAMsNAMsIwI2IwI2JQJSIwI2IwI2mgA1mgA1JQJJmgA1mgA1pAA/EwBAmQFSEwBAEwBAeAI2IAA1JAAhIAA1IAA1HQE/VgMrJQJAVgMrVgMrOwBAywE3GwJAywE3ywE3fwA/fwA/ZgA/fwA/fwA/ZwArZwArJwBSZwArZwArAQE/AQE/HQBJAQE/AQE/ZQFIZQFIGwJbZQFIZQFIGAEsGAEsYwBkGAEsGAEsMwFRIwM/JwBSYwBkIwM/IQMsIQMs9QE2IQMsIQMsNQAsNQAsVwJkNQAsNQAsGAA/DABIMQBbMQBbMQBb8wAr+wArgAI+YwBkFwA/bQBbbQBbbQBbJwBJHQBAbQBbGQFIGQFIrQFbGQFIGQFI1AEh1AEhJwBA1AEh1AEh1AEh1AEhaABR1AEh1AEh1AEh1AEhNQFS1AEh1AEhkgE2kgE2LgA2kgE2kgE21AEh1AEhXQFJ1AEh1AEh1AEhkgE2mQE31AEh1AEh1AEhkgE2xQFR1AEh1AEhgQBAgQBA0QBbgQBAgQBAgQBAgQBAJwBSgQBAgQBAgQBAgQBAEQJAgQBAgQBAgQBAgQBAEgI2gQBAgQBAgQBAgQBAYwBkgQBAgQBASAE+SAE+SQFJSAE+SAE+AAI2AAI2HQBAAAI2AAI2SAE+SAE+HQA3SAE+gQBAmgErmgErMQBSmgErmgErmgErmgEr8wFkmgErmgErmgErmgEr8wFkmgErmgErmgErmgEr8wFkmgErmgErmgErmgEr8wFkmgErmgEr8wAs8wAsMQBS8wAs8wAs8wAsmgErEwBS8wAsmgEr8wAsmgEr8wFk8wAsmgErHQBAHQBAFQA2HQBAHQBAHQBAHQBAJwBAHQBAHQBAHQBAHQBAYwBkHQBAHQBAHQBAHQBAYwBkHQBAHQBAHQBAHQBAYwBkHQBAHQBALAMiLAMiJwBJLAMiLAMiHQBALAMiYwBkHQBAHQBAHQBALAMiYwBkHQBAHQBAFgE1FgE1ZgA0FgE1FgE1FgE1FgE1pwE1FgE1FgE1FgE1FgE19QA/FgE1FgE1fgE1fgE1pwE1fgE1fgE1FgE1FgE1EwBbFgE1FgE1hgAihgAiXQFJhgAihgAi8QAs8QAs9QE28QAs8QAsPQE/PQE/6wA1PQE/PQE/HwE2HwE2ZgA/HwE2HwE2HwE2HwE2FwA1HwE2HwE2HwE2HwE2OwBSHwE2HwE2HwE2HwE2EwIsHwE2HwE2EQBREQBRYwBkEQBREQBRHwE2HwE2NQFSHwE2HwE2GQA2GQA2UgA1GQA2GQA2HwE2HwE2lgA2HwE2HwE2MQBSmgErHQBAKQBIKQBIKwA18AA2EgI/GwBIYwBkbQA3nwBAbQA30gBH9QE1EQJAlQBbjAA2MQBJ5wFRHQA3rgFIXQE3NQFb5wFI4wFIowFbKQNS/QFSbQBAmQFSfAE/lAA+VAFI4AFROgFI8wFkgQJIKQNblABRmQFbmQFbtgFRPgNIcAFHXQFSnAFREQJbywFbrQFJywFbPgNRWQFIZwFSZQE/wgFIYwBkEwBJbQBJIgNI0gBINQFSJgA/JwBSJgBRSQFSzQBIBwJSVwJkGQFR9QE/RwJRPgFIVwJk/QFbOwBJYwBkYwBkYwBkKQNbTwBSjwFkywBRNQFbQAFRZwBIVwJk9QFImABR/QFbWwNbWQBbGgJIZwFb9wFRRQE/kgEskgEsrQFSkgEskgEsIwMspAE/LQE/IwMsIwMsxwBkmQFAEwBJHABRDgBRxwBk2wBbrgE/HABRDgBRxwBk2wBbXANRHABRDgBRjwFkPwFbpAFRUQNSVAFIbQBSZgJIqQFISgM1bQBStwFJlgBR1gA/SQFSSQFSUgAsWQBSHQBbUgAsUgAsJwBAZwBRIABRJwBAJwBAEwBbEwBbBwJSEwBbEwBbxwBkZgBROAFIFwBIbQBbxwBkbQBJDgFIIQNRbQBbxwBkZgBRRwNbFwBIKwFkDwBR0QBbNABROwBbDwBRSQFbEgJRewBR/QFJEgJRYwBkIgM+owFbpAE+jgA1MwFI5wE1XQFJFQA+nQE/aQBRkQE18wFkHgJImgE1RAFIrABIywFbGwJARQM+kQFRpAFRUQNb8wFk1QFbtwFbrwFIRwNSnQE2tAFRrQFbnwI+8wFk8wFkzgFRpAFRkwE+WQFRkwA/VgFIgQBbtAAreABIgQBJyQA1LQFRUQBRNQFJhABHNQFbHQBSKgM2KwFkEwBSyQBItAA+7QBIYAFIbQBbKgM+IQFbyQBITwBSFwFS0gBRjwFkhQFbRwNSSQFbRQNIVwJkxwBk0QBbeABR2wBSNQFbVwBIZwFbYAFIIABImQFbmQFbHQBbmQFbmQFbsAE2EwBSowFbsAE2sAE2xwBkrQFbEwBbfgBRYwBk8wFkrQFbHQI/fgBRYwBkxwBkrQFbUQNbfgBRYwBk8wFkmQFb1QFbMwFRowFSOwBbzABRAwFbzABRzABRNQFbeABR/QFbeABReABRyQBIyQBIYwBkyQBIyQBIKQNbVwBISQFbKQNbKQNbNABINABIMwNbNABINABIKwFkYwBkAwFb0QBbPQNbYwBkYwBkKQNbGAFRPQNbKwFkfAFRjwFk0QBbNQFbKwFkKwFkKQNbYwBk0QBbjwFkYAFRnwBb9QFIYAFRSQM1gwE2KgM+agNIlAAh6gAsYwM+WQNRIgMsGAEitAA1OwM1IgMhNwMrWQM1RQNIbQBJSABIAQEsWwE1kgA1NQFbLwM/aQNIIgM+PwM1bABROwMsYwBkPgM12wBJYwBkJAM1zwA1awNIEQFIKgM2TwM2pwA+PwNI0gA1RwNJMQM1RQM+HwE2JwNIJwM1RQM/lwEslwEslwEslwEslwEsMQA3lwEslwEsEgAiEgAiEgAiEgAiEgAiEgAiZwM+EgAiJAM1+AA0TQM/RQM0JAM/PwM/XgNIEgFILAM17QAsMQM1WQM+MQM1zwA1QwJSrwBIWQM1WQM1fwA1WQM1jgArWwI+EwFIdAFIOwM1OwM1OwM1OwM1OwM1OwM1MwNbOwM1OwM2dgE+JwM11gE+zgA/gwE0KgM+rgA/awM+awM+awM+awM+awM+RwE1awM+awM+mQFJmQFJmQFJmQFJmQFJmQFJmQFJmQFJkgFIJwBSawA/+QBA+QBAJwBJaABISwI2YwBkDQArYwBkYwBkYwBkYwBkYwBkYwBkzAA1zAA1zAA1zAA1zAA1kwE1zAA1zAA10QA30QA30QA30QA30QA3YwBk0QA30QA3aABRIgBR0gA2QgM14AE/twFSAgIrTAA1xwBkxwBkxwBkxwBkxwBkfAFIxwBkxwBk+QBbmQFbmQFbmQFbbQBbmQFbmQFbmQFbjwFkjwFkjwFkjwFkjwFkjwFkjwFkjwFkJwBSJwBSJwBSJwBSJwBSJwBSJwBSJwBSfQI2fQI2MQA3fQI2fQI2fQI2fQI2NQFJfQI2fQI2fQI2fQI2owFbfQI2fQI2fQI2fQI2zAA1fQI2fQI2yQA1yQA1zAA1yQA1yQA1fQI2fQI2rgEsfQI2fQI2fQI2fQI2mAAryQA1fQI2fQI2fQI2FAI1yQA1fQI2YwBkhABIHQBSHQBSHQBSQAE+HQBSHQBSowFSOgE2mQFSmQFSmQFSMAE+mQFSmQFSyQA+eAA/eAA/eAA/eAA/ggA2eAA/eAA/MQA3MQBArQFJrQFJrQFJHQBSrQFJrQFJEwBAEwBAEwBAEwBAEwBAJgA1EwBAEwBAMQBbMQBbMQBbMQBbMQBbWwFRMQBbMQBbHQBbEwBbHQBbHQBbHQBbHQBbHQBbHQBb0QBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJmQFSmQFSmQFSmQFSYwBkmQFSmQFSmQFSFQBRFQBRFQBRFQBRFQBRFQBRFQBRFQBRNQFbNQFbNQFbNQFbNQFbNQFbNQFbNQFbrQE3MQA3MQA3MQA3MQA3XQE3MQA3MQA3YwBkNQE3YwBkYwBkYwBkjwFkYwBkYwBkowFJMQBJMQBJMQBJMQBJfwI3MQBJMQBJJwBAJwBAJwBAJwBA0QBAJwBAJwBAJwBALQFILQFIYwBkLQFILQFILQFILQFImQE3LQFILQFILQFILQFIMQBbLQFILQFILQFILQFIHAI+LQFILQFIbQBSbQBSMQBbbQBSbQBSLQFILQFItwFSLQFILQFILQFILQFI1gA/LQFILQFILQFILQFIzgFILQFILQFIEQA1EQA1HQBAEQA1EQA1EQA1EQA1HwAsEQA1EQA1EQA1EQA1HQBSEQA1EQA1EQA1EQA1HQBSEQA1EQA1EQA1EQA1HQBSEQA1EQA1EQA1EQA1JgAtEQA1EQA1EQA1EQA1HQBSEQA1EQA1EQA1EQA1GwI3EQA1EQA1bQA30QBbgQIrgQIrgQIrcQFAgQIrgQIr2wBJQQEsEwBSEwBSEwBSJwBJEwBSEwBSbQBSGQE+GQE+GQE+fAArIgA+GQE+GQE+0gBI0gBI0gBI0gBI0gBI0gBI0gBI0gBIgQBbaAA+MQBb4AE14AE1WwFRWwE/pwFRJwBSJwBSIwJRowFJwwFRHQBbHQBbSwJIlQFIVwJklQFIlQFI8wFkJANRgwNkMQBb8wFkjwFkJgBR8wFk8wFkjwFkBwJb8wFk8wFk8wFk8wFkVwJkjwFk8wFkjwFkbwNSbQBbbQBbYwBkbQBbbQBbhQFbgwE2JwBbMQNIhQFbHQBbHQBbOwBbYwBkHQBb/QFb/QFbYwBkYwBk/QFbgwNkgwNkxwBkgwNkYwBkjwFkIQFbjwFkgwNkjwFkPQNbVwJkVwJkYwBkVwJkTQJbZwFbVwJkjwFkYwBk0QBb0QBb4AFI0QBb0QBb0QBb0QBbYwBk0QBb0QBb0QBb0QBbYwBk0QBb0QBb0QBb0QBbYwBk0QBb0QBb0QBb0QBbYwBk0QBb0QBb0QBb0QBbYwBk0QBb0QBb0QBb0QBbYwBk0QBb0QBb0QBb0QBbYwBk0QBb0QBbYwBkYwBkYwBkYwBkYwBkYwBkYwBkRwNbYwBkYwBkYwBkYwBk2wBbYwBkYwBkYwBkYwBk2wBbYwBkYwBkYwBkYwBk2wBbYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk2wBbYwBkYwBkYwBkYwBk2wBbYwBkYwBkxwBk+AA1EwBbaAA/aAA/SQFbrgE/XQFbrgE/rgE/YwBkGwBREwBbmQFb0QBbiQA/gwE2XQFbLwBILwBIxwBkGwBRHQBbmQFb0QBb8wFksAFIjwFkWwFR6QFbYwBkKwFkIQFbKQNbKwFkUQNbUQNbjwFkFAJRUQNbHQBb2wBbgwNk2wBb2wBbMwNbMwNbNQFbMwNbMwNb0QBb0QBb0QBb0QBb0QBbLQFRLQFRjwFkYwBkLQFRKwFkNANRKQNbxwBkKwFkjwFkjwFkxwBkgwNkHQBbYwBkgwNkAwFbYwBkgwNkjwFkjwFkVwJkVwJkjwFkxwBkKwFk+QBbKwFkKwFkHQBbYwBkgwNk7QBRKwFkgwNkYwBkYwBk7QBRKwFkgwNkYwBkYwBk7QBRKwFkKwFkKwFkYwBkKwFkKwFkgwNkYwBk8wFkpAFRKwFkBwJbBwJbmQFbKwFkBwJbVwJkVwJk0QBb7QBRVwJk2wBb2wBbYwBk2wBb2wBbYwBkYwBkgwNkYwBkYwBkYwBkKwFkxwBkgwNkxwBkgwNkgwNkIQFbYwBkgwNkKwFkxwBkxwBkxwBkxwBkYwBkKwFkjwFkgwNkYwBk/QFb/QFbBwJbKwFk/QFbKwFkKwFkPQNbVwJkKwFk",
    7: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA//////////////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA//////////////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCH//////4QQQggh////////////////////hBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCHGGGOMMf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////84555xz////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQggh////////////////////hBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf////////////////////////////////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////4QQQggh/////////////////////////////////4QQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxhhjjDH//////wAAAAAAAAAAAADGGGOMMYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf//////hBBCCCH///////////////////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH//////4QQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////4QQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////4QQQgghhBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////4QQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAA//////+EEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
    8: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD/////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////4QQQggh/////////////////////////////////wAAAAAAAAAAAACEEEIIIf//////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIf//////hBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAIQQQggh//////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD/////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH///////////////////+EEEIIIYQQQggh/////////////////////////////////wAAAAAAAAAAAAD/////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIf//////hBBCCCH///////////////////+EEEIIIQAAAAAAAAAAAAD//////////////////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//////////////////////////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////4QQQgghhBBCCCGEEEIIIYQQQgghhBBCCCH///////////////////+EEEIIIQAAAAAAAAAAAACEEEIIIf///////////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH///////////////////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH///////////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf///////////////////4QQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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YwBkEwBJEwBJEwBJMQBSYwBkMQBSMQBSMQBSYwBkMQBSMQBSYwBkYwBkYwBkYwBkYwBkJwBSYwBkYwBkbQBJJwBJbQBJbQBJmQFbbQBJbQBJbQBJxwBkxwBkxwBkxwBkxwBkxwBkxwBkxwBkjwFkjwFkjwFkjwFkYwBkjwFkjwFkjwFkMQA3JwBbHQBSNgBImQFAJwBANAA/FwArHQBSHQA3HQBJHQBJYwBkHQBJHQBJHQBJHQBJKgArkgEskgEskgEsHwAskgEskgEsEwBSEwBAYwBkYwBkEwBbYwBkYwBkYwBkYwBkHQBSmQE3HAI1YQJJKwAsYwBkRQBSNQFbNQFbNQFbNQFbYwBkNQFb/QFJOwBSEwBAEwBAEwBAEwBAEwBAHwA2EwBAEwBAEwBSEwBJYwBkYwBkYwBkHQBAYwBkYwBkHQBbMQBbMQBSMQBSMQBSYwBkMQBSMQBSgQBJLgE2HQBJHQBJHQBJ0QBAHQBJHQBJMQBSEwBbRQBSRQBSRQBSNQFJRQBSRQBSYwBk0QA3vQBAvQBAvQBAvQA3vQBAvQBAbABIbABIbABIbABIbABIbAJHbABIbABIYwBkEwBbYwBkYwBkYwBkNQFAYwBkYwBkHQA31QE31QE31QE31QE3JwA31QE31QE3YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkmQFSmQFSmQFSmQFSmQFSmQFSmQFSmQFSYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkWQBSWQBSWQBSWQBSWQBSWQBSWQBSWQBS8wFkNQFSyQA1yQA1yQA1JwBSGAA2NQFAEwBbEwBbYwBkYwBkYwBkHQBSYwBkYwBkmgE+mgE+mgE+mgE+mgE+JwBAmgE+mgE+bQBJbQBJbQBJbQBJbQBJLQFRbQBJbQBJmQFbmQFbmQFbmQFbmQFbmQFbmQFbmQFbYQJAmQFJYQJAYQJAYQJAJgA2mgE29QFR0QBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJ0QBJDgA10AA2mQFSDgA1DgA1rAE1MAA1MAFRrAE1rAE1YwBkYwBkJQJbVwJkVwJkYwBkYwBk0QBbVwJkVwJkYwBk1QFb8wFk8wFk8wFkjwFkgwNk8wFk8wFk8wFkVwJkVwJkVwJkVwJkVwJkjwFkYwBkVwJkVwJkVwJkIQM1gAA2NANRIQM1IQM1FwArSAE1NQFSFwArFwArgwNkYwBkYwBkgwNkKwFkgwNkYwBkYwBkgwNkKwFkgwNkYwBkxwBkgwNkKwFkNQFbNAFRjwFkjwFkjwFkVwJkVwJkVwJkVwJkVwJkjwFkVwJkVwJkVwJkVwJkYwBkmQFbmQFbmQFbmQFbYwBkmQFbmQFbgwNkgwNkYwBkgwNkgwNkgwNkgwNkKwFkgwNkgwNkgwNkgwNkWQBbgwNkgwNkgwNkgwNkWQBbgwNkgwNkgwNkgwNkWQBbgwNkgwNkgwNkgwNkYwBkgwNkgwNkgwNkgwNkWQBbgwNkgwNkgwNkgwNkWQBbgwNkgwNkxwBkMQBAowFbGAAtGAAtVQEt7wBAkwFRVQEtVQEtuwJkkgFIKwFkawJb0QBbuwJkkgFIKwFkawJb0QBbuwJkkgFIbQBbawJb0QBbrQFbVwBIjwFkrQFbrQFbuwJkkgFI0QBbawJb0QBbJQBIJQBIVwJkJQBIJQBI0QBAZgAs0QBb0QBA0QBALgE1gwFINQFbLgE1LgE1YwBkEwBb0QBbxwBkYwBkYwBkEwBbjwFkxwBkYwBkYwBkEwBbMwNbxwBkYwBkNQFbgwFITwBSSQFbNQFbYwBkEwBb0QBbxwBkYwBkxwBkxwBkEQJbxwBkxwBkKwFkYwBkfABIYwBkYwBkKwFkYwBkYwBkYwBkYwBkKwFkYwBkxwBkYwBkYwBkKwFkYwBkxwBkYwBkYwBkKwFkYwBkxwBkYwBkYwBkKwFkYwBkNQFbYwBkYwBkKwFkYwBkVwJkYwBkYwBkKwFkYwBkKwFkYwBkYwBkYwBkYwBkeABRKwFkYwBkYwBkYwBk0QBbKwFkYwBkYwBkYwBkYwBkKwFkYwBkYwBkYwBkYwBkKwFkYwBkYwBkYwBkYwBkKwFkYwBkQAFRQAFRYwBkQAFRQAFRYwBkYwBkYwBkKwFkYwBkYwBkYwBkbQBbKwFkYwBk",
    9: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCH//////4QQQggh//////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIf//////hBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////hBBCCCH///////////////////+EEEIIIf///////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////+EEEIIIYQQQggh/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIf//////hBBCCCGEEEIIIYQQQggh/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAIQQQgghAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh/////////////4QQQgghhBBCCCGEEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////hBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCH//////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghAAAAAACEEEIIIQAAAAAAhBBCCCEAAAAAAIQQQgghAAAAAACEEEIIIYQQQggh/////////////4QQQgghhBBCCCH//////4QQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQggh//////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAACEEEIIIQAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//////+EEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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"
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
  function agingMultiplier(age) {
    if (age <= 20) return { stats: 1, luck: 1 };
    if (age <= 30) return { stats: 0.9485, luck: 0.9798 };
    if (age <= 40) return { stats: 0.8763, luck: 0.9596 };
    if (age <= 50) return { stats: 0.7835, luck: 0.9293 };
    if (age <= 60) return { stats: 0.6701, luck: 0.9091 };
    if (age <= 70) return { stats: 0.5361, luck: 0.8889 };
    if (age <= 80) return { stats: 0.4124, luck: 0.8687 };
    if (age <= 90) return { stats: 0.3196, luck: 0.8485 };
    return { stats: 0.24, luck: 0.8283 };
  }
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
    // luck uses the luck ratio instead of the stats ratio
  };
  function rollDeclineYear(hero, fromAge, toAge, rng = Math.random) {
    const from = agingMultiplier(fromAge);
    const to = agingMultiplier(toAge);
    const statsRatio = to.stats / from.stats;
    const luckRatio = to.luck / from.luck;
    const mods = abilityModifiers(hero.abilities);
    const deltas = { hp: 0, atk: 0, def: 0, spd: 0, jmp: 0, luck: 0 };
    for (const k of STAT_KEYS) {
      const ratio = k === "luck" ? luckRatio : statsRatio;
      const base = hero.stats[k] * (1 - ratio) * DECLINE_WEIGHTS[k];
      const loss = Math.round(base * (0.5 + rng() * 0.95) * mods.declineMul);
      deltas[k] = -Math.min(hero.stats[k] - 1, Math.max(0, loss));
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
    const totalLoss = STAT_KEYS.reduce((sum, k) => sum + Math.abs(deltas[k]), 0);
    let headline = `${toAge}\u6B73\u306B\u306A\u3063\u305F\u3002\u8870\u3048\u304C\u5FCD\u3073\u5BC4\u308B`;
    if (totalLoss >= 60) headline = `${toAge}\u6B73\u2026\u5927\u304D\u306A\u8870\u3048\u304C\u8972\u3063\u305F`;
    else if (totalLoss <= 18) headline = `${toAge}\u6B73\u306B\u306A\u3063\u305F\u3002\u307E\u3060\u307E\u3060\u8E0F\u3093\u5F35\u3063\u3066\u3044\u308B`;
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
        this.spinDisplay = { ...this.lastRoll.values };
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
        this.spinDisplay = { ...this.lastRoll.values };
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
          this.spinDisplay[k] = this.lastRoll.values[k];
          this.spinLocked[k] = true;
          if (!wasLocked) {
            const big = this.isBigValue(k, this.lastRoll.values[k]);
            audio.synthLock(i, big, decline);
            this.fxCellLock(k, big, decline);
          }
        } else {
          allLocked = false;
          const remain = _GameUI.LOCK_TIMES[i] - elapsed;
          if (remain > 260 || this.spinTickCount % 2 === 0) {
            const target = Math.abs(this.lastRoll.values[k]);
            const roll = Math.floor(Math.random() * (target + 5));
            this.spinDisplay[k] = this.lastRoll.values[k] < 0 ? -roll : roll;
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
        const bigLoss = STAT_KEYS.some((k) => this.isBigValue(k, roll.values[k]) && roll.values[k] < 0);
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
    isBigValue(key, v) {
      return key === "hp" ? Math.abs(v) >= 9 : Math.abs(v) >= 4;
    }
    fmtSpinValue(v) {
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
            6\u3064\u306E\u80FD\u529B\u3059\u3079\u3066\u306B\u4E0B\u304C\u308A\u5E45\u304C\u51FA\u307E\u3059\u3002\u3054\u304F\u7A00\u306B\u3001\u8870\u3048\u306E\u4E2D\u3067\u7279\u6B8A\u80FD\u529B\u304C\u767A\u73FE\u3057\u307E\u3059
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
