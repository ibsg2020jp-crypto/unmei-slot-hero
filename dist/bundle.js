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
  var MAX_SAVED_HEROES = 8;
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
  function sanitizeHero(raw) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw;
    if (!r.id || !r.stats) return null;
    const st = r.stats;
    const num = (v, fb) => typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.round(v)) : fb;
    return {
      id: String(r.id),
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 18) : "\u540D\u3082\u306A\u304D\u82F1\u96C4",
      age: 20,
      stats: {
        hp: num(st.hp, 60),
        atk: num(st.atk, 20),
        def: num(st.def, 15),
        spd: num(st.spd, 20),
        jmp: num(st.jmp, 20),
        luck: num(st.luck, 15)
      },
      abilities: Array.isArray(r.abilities) ? r.abilities.slice(0, 30) : [],
      grade: typeof r.grade === "string" ? r.grade : "B",
      rebirths: typeof r.rebirths === "number" && Number.isFinite(r.rebirths) ? r.rebirths : 0,
      luckyCount: typeof r.luckyCount === "number" && Number.isFinite(r.luckyCount) ? r.luckyCount : 0,
      jackpotCount: typeof r.jackpotCount === "number" && Number.isFinite(r.jackpotCount) ? r.jackpotCount : 0,
      createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now()
    };
  }
  async function loadSavedHeroes() {
    const list = await storageGet(SAVE_KEY, []);
    if (!Array.isArray(list)) return [];
    return list.map(sanitizeHero).filter((h) => h !== null);
  }
  async function saveHeroProfile(hero) {
    const existing = await loadSavedHeroes();
    const clean = sanitizeHero(hero);
    if (!clean) return existing;
    const filtered = existing.filter((h) => h.id !== clean.id);
    const next = [clean, ...filtered].slice(0, MAX_SAVED_HEROES);
    await storageSet(SAVE_KEY, next);
    return next;
  }
  async function deleteSavedHero(id) {
    const existing = await loadSavedHeroes();
    const next = existing.filter((h) => h.id !== id);
    await storageSet(SAVE_KEY, next);
    return next;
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
    const recover = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        try {
          game.scale.resize(window.innerWidth, window.innerHeight);
          game.scale.refresh();
        } catch {
        }
      }, 120);
    };
    window.addEventListener("resize", recover);
    window.addEventListener("orientationchange", recover);
    window.addEventListener("focus", recover);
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
  function createMeadowBackdrop(scene) {
    const sky = scene.add.tileSprite(0, 0, 1280, 720, "sky_meadow").setOrigin(0, 0).setScrollFactor(0).setDepth(-30);
    const hills = scene.add.tileSprite(0, 0, 1280, 720, "hills_mid").setOrigin(0, 0).setScrollFactor(0).setDepth(-20);
    const resize = (w, h) => {
      const skyScale = Math.max(h / 1024, 0.5);
      sky.setPosition(0, 0);
      sky.setSize(w, h);
      sky.setTileScale(skyScale, skyScale);
      const hillsScale = Math.max(h * 0.65 / 1024, 0.42);
      const hillsH = 1024 * hillsScale;
      hills.setPosition(0, h - hillsH + 10);
      hills.setSize(w, hillsH);
      hills.setTileScale(hillsScale, hillsScale);
    };
    resize(scene.scale.width, scene.scale.height);
    return {
      sky,
      hills,
      resize,
      scroll(camX, autoTimeSec = 0) {
        sky.tilePositionX = (camX * 0.12 + autoTimeSec * 14) / sky.tileScaleX;
        hills.tilePositionX = (camX * 0.36 + autoTimeSec * 28) / hills.tileScaleX;
      }
    };
  }
  function spawnConfettiBurst(scene, x, y, count = 28, depth = 50, scrollFactor = 1) {
    const colors = [16731501, 16760331, 3835647, 3065014, 8599788, 7397376, 16752412];
    for (let i = 0; i < count; i++) {
      const color = colors[i % colors.length];
      const w = phaser_shim_default.Math.Between(6, 12);
      const h = phaser_shim_default.Math.Between(5, 10);
      const piece = scene.add.rectangle(x, y, w, h, color).setDepth(depth).setScrollFactor(scrollFactor);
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
        scaleX: phaser_shim_default.Math.FloatBetween(0.3, 1.1),
        alpha: { from: 1, to: 0 },
        duration,
        ease: "Cubic.easeOut",
        onComplete: () => piece.destroy()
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
      this.currentAge = 1;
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
      this.backdrop.resize(w, h);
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
      if (age <= 5) {
        this.heroSprite.stop();
        this.heroSprite.setTexture("hero_baby");
        this.heroSprite.setScale(0.42);
      } else if (age <= 10) {
        this.heroSprite.stop();
        this.heroSprite.setTexture("hero_child");
        this.heroSprite.setScale(0.46);
      } else {
        if (age >= 15) {
          this.heroSprite.setTexture("hero_teen_walk");
          this.heroSprite.setScale(0.38);
          this.heroSprite.play("hero_walk", true);
        } else {
          this.heroSprite.stop();
          this.heroSprite.setTexture("hero_teen");
          this.heroSprite.setScale(0.36);
        }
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
      this.backdrop.scroll(0, this.elapsedSec);
      this.groundDirt.tilePositionX += dt * 45;
      this.groundGrass.tilePositionX += dt * 45;
      if (this.onTickCallback) {
        this.onTickCallback(dt);
      }
    }
  };

  // src/rlPolicyData.ts
  var RL_DISTILLED = {
    1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////AAAAAACEEEIIIf////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQggh//////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//////////////////////////8AAAAAAIQQQggh/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////hBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA//////////////////////////+EEEIIIf///////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIQAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////hBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxhhjjDEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA///////GGGOMMQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAACEEEIIIf////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAACEEEIIIYQQQggh/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////8YYY4wx//////+EEEIIIf///////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAhBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////4QQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKwFkKwFk8wFk+QBAKwFkKwFkKwFkjwFk+QBAKwFkKwFkKwFkmQFA+QBAKwFkKwFkKwFkVwJk+QBAKwFkDQFADQFA2wBADQFADQFA+QBA+QBAPwFA+QBA+QBAKwFkKwFkAwE3KwFkKwFkAwFAAwFAVwJkAwFAAwFAKwFkKwFk2QA/KwFkKwFkiwBJiwBJvQA3iwBJiwBJKwFkKwFkVwJkPQNSKwFkKwFkKwFkEQJJPQNSKwFkKwFkKwFkxwBkPQNSKwFkMwNJMwNJjwFkxwBkMwNJ0QA30QA3xwBk0QA30QA3ZwFJZwFJVwJkZwFJZwFJ8wFk8wFk8wFk8wFk6QFA8wFk8wFk8wFkPQNAPQNAHwE2PQNAPQNAPQNAPQNAKwFkPQNAPQNAPQNAPQNAHwE2PQNAPQNAPQNAPQNAHwE2PQNAPQNAPQNAPQNAHwE2PQNAPQNAPQNAPQNASQFAPQNAPQNAPQNAPQNAKwFkPQNAPQNAPQNAPQNANQFJPQNAPQNAqgA+KwFkKwFkKwFkKwFk2wA30QBSKwFkmQFJoQE2owFAmQFJmQFJ8wFkoQE2jwFk8wFk8wFk8wFk8wFk8wFk8wFk8wFktwFAtwFAtwFAtwFAtwFA8wFk+QBS8wFk8wFk8wFkowFAowFA8wFkowFAowFA8wFk8wFk8wFk8wFk8wFk+QBA+QBAJQJA+QBA+QBAHQBSawAsKwFkxwBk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YwBkGAEtYwBkzQArzQAr/QFbzQArzQArrQE3rQFJ8wFkrQE3rQE3SQFASQFAjwFkSQFASQFA8wFkxwBk8wFklQBJ8wFk0QBS0QBSYwBk0QBS0QBS8wFkxwBk8wFklQBJ8wFkjwFkjwFkjwFkjwFkjwFkJQJJJQJJ8wFkJQJJJQJJiwA3iwA3twFAiwA3iwA3EwA3xwBk0QBJEwA3EwA3KwFkxwBkjwFkvQBAKwFkKwFkxwBkVwJkvQBAKwFkKwFkxwBk0QA3vQBAKwFkKwFkKwFk0QA3vQBAKwFkSQFJjwFkjwFkSQFJSQFJAwE3AwE3VwJkAwE3AwE3BwI3BwI3jwFkBwI3BwI31QFA1QFArQFA1QFA1QFA1QFA1QFArQFA1QFA1QFA1QFA1QFArQFA1QFA1QFA1QFA1QFArQFA1QFA1QFA1QFA1QFArQFA1QFA1QFAtwFAtwFAfwJJtwFAtwFA1QFA1QFArQFA1QFA1QFA1QFA1QFArQFA1QFA1QFAFwFbFwFbKwFkFwFbFwFbFwFbFwFb2wBJFwFbFwFbFwFbFwFbHQA3FwFbFwFbFwFbFwFbHQA3FwFbFwFbFwFbFwFbHQA3FwFbFwFb0QBS0QBSYwBk0QBS0QBSFwFbFwFbHQA3FwFbFwFbFwFbFwFbHQA3FwFbFwFb8wFk8wFk8wFk8wFk8wFkXQE38wFk8wFkbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJJwBSbQBJbQBJbQBJbQBJYwBkbQBJbQBJbQBJbQBJYwBkbQBJbQBJ+QBAlQBA+QBJ+QBA+QBANQFANQFAjwFkNQFANQFA8wFkMQBA+QA3iQJS8wFk8wFkMQBA+QA3iQJS8wFk8wFkMQBA+QA3iQJS8wFkjwFkjwFkjwFkXQFJjwFk/QE3lQA3VwJk/QE3/QE3iQJAiQJAiQJAiQJAiQJAgQBJ2wBJYwBkgQBJgQBJYwBkiwA3jwFkjwFkYwBkKQNJgQBJYwBk0QBJ0QBJKQNJgQBJYwBk0QBJ0QBJKQNJgQBJYwBk0QBJ0QBJjwFkjwFkjwFk0QBSjwFkYwBkYwBkVwJkYwBkYwBkKQNJgQBJJwBA0QBJ0QBJrQFSnAE18wFk9wBIpAE1twE3RAErXQFSjwFkSQFJxAE15wFI/gA19gE19gE1FwAsMQE1WQErWQE1WQE1EAA2cAIrrQE3rQFJ8wFkjwFkjwFkXQFSPwFJSQFJOwBAzAFI/gAsfQA1ywFJzAE1WQE2RAE1XQE3MQEsGwA/eAAsHQBSHQBJGwBINQFJjwFkPwFJNQFANQFJZgArCAI2MwArZgArZgArNQArNgE/NQFSNQArNQArDAAr2QA2GwBI0gA/TwBbHAA+OAErhQFJjwFkjwFkCAI/0gA/EQJJ+gAsCAI/1QArJQA1NQA1IwA/1QArlwFIjAAtowFAeABIeABIPwFJPwFJ8wA1PwFJPwFJ8QAt8QAt/gE+8QAt8QAtkwA/jAA1OAEimQFSoAErkwA/jAA1pQE1mQFSoAErrwEriwBJfAAifAA1VQE11gArqwE2jABI9QA21gArHgIrHgIrhgAsHgIrHgIreAA1bQBJEwBJ0gA+0gA+NgErewA2yQArNgErNgEreAA2bQBJ+gA10gA1gQBJeAA2bQBJKgM+0gA1gQBJeAA2yQA1KgM+0gA1gQBJEwBAewA2ZwArEgAs5gArFQA/nwBJBwJJbQBAFQA/5gA15gA1XgEr5gA15gA1pAEs5wE/8wFkpAEspAEsVQE/VQE/zAA1VQE/VQE/oQE+5wFIlQFH3wFb9gAsnwEsnwEsMQErnwEsnwEsoQE+5wFI8wFk3wFb9gAs8wA1zQFISQFAKQA1rQFS+AEs+AEsywFS+AEs+AEsVAFIVAFIxAE/VAFIVAFIWQBJWQBJ0QBSWQBJWQBJeAAreAArywA1eAAreAArCAI/CAI/RAIsCAI/CAI/FAI2FAI2iwA3FAI2FAI2EwBSHQBAHQBJIQM1EwBSLgE0HAAsjwFkSQFJLgE00QBJ0QBJAAI+0QBJ0QBJEgIsEgIs/QFJEgIsEgIskgE/8wFk8wFkmQFJrQFJSQFJ8wA28wFktwFbIgA2kgE+pAEslQE1kgE+kgE+VQErVAFIEgI/VQErVQErKgArmQFSlgErrQFS1QFS+QBAXQFStwFJtwFJjwFkMwAsyAEsywFApAE1HAI1QAE/rgE1IgA1GQA2HwI1HQBJbQBJ0gA1WQBJHQBJSQFSjwFkNQFJLgEsjwFkNAAsHQBSOwBbNAAsNAAsCwI2JwBS/QFbCwI2CwI2HAA1DAA+yQA00QA3HQA3jwFkQAErjwFkjwFkSQFJEQJJBwI3HQBJEQI3EQJJMQErJwBSJwBAHQBSMQErmgE/mgE/bQBSmgE/mgE/VAE1VAE1jwArVAE1VAE1kwA2kwA29QEikwA2kwA2OAE2OAE2ZwFJOAE2OAE2FwFb5wE+owFSTwMs1gA+OAEriwA3PwE3LgFIiwA32wBA2wBAIgIr2wBA2wBA0gAs0gAsSQFJ0gAs0gAs2QBI2QBIeAA12QBI2QBINgEiNgEi1QA+NgEiNgEieAA1eAA1/gE/gAA1eAA1eAA1eAA1EwBAgAA1eAA1eAA1eAA1ZgArgAA1eAA1SQE3SQE3SQFARwFISQE3/QE3/QE3AwFJ/QE3/QE3EQJbEQJbywArEQJbEQJbKwFkTwM2+QA3KwFkKwFkmQFJjwFktwE3mQFJmQFJrQFJrQFJ/QFJrQFJrQFJmQFJ7wA3NQFJxwBkgQBSmQFJdQJSmQFAxwBkgQBSjwFkXQFJ8wFkjwFkjwFkKwFkKwFk8wFkKwFkKwFktwFJtwFJXQFAtwFJtwFJIQFbswBS0QBSYwBkIQFbhQFbgQBAjwFkhQFbhQFbKwFkswBS0QBSFwFbKwFkKwFkswBS0QBSFwFbKwFkKwFkswBS0QBSFwFbKwFkIQFSjwFkNQFJjwFkIQFS/QFSnwA3VwJk/QFS/QFS0QBJ0QBJZwFJ0QBJ0QBJowFSowFS2wBSowFSowFSowFSowFSmQFAowFSowFSowFSowFSmQFAowFSowFSowFSowFSmQFAowFSowFSowFSowFSmQFAowFSowFSMQBSMQBStwFAMQBSMQBSowFSowFSmQFAMQBSowFSowFSowFSmQFAMQBSowFS0QBb0QBbYwBk0QBb0QBb0QBb0QBbxwBk0QBb0QBb0QBb0QBbxwBk0QBb0QBb0QBb0QBbxwBk0QBb0QBb0QBb0QBbxwBk0QBb0QBbSQFSSQFSNQFSSQFSSQFS0QBb0QBbxwBk0QBb0QBb0QBb0QBbxwBk0QBb0QBblQBJlQBJlQBJlQBJlQBJlQBJoQFRlQBSoQFRoQFRlQBJoQFRlQBSoQFRoQFRlQBJoQFRlQBSoQFRoQFRoQFRoQFRmQFSoQFRoQFRlQBJoQFRlQBSoQFRoQFRlQBJoQFRlQBSoQFRoQFRlQBJoQFRlQBSoQFRoQFRjwFkjwFkKQNJjwFkjwFkjwFkjwFk0QBbjwFkjwFkjwFkjwFk0QBbjwFkjwFkjwFkjwFk0QBbjwFkjwFkbQBbbQBbYwBkbQBbbQBbjwFkjwFk0QBbjwFkjwFkjwFkbQBb0QBbjwFkjwFkjwFkbQBbSwJIjwFkjwFk8wFkmQFJ8wFk8wFk8wFk+QBJjwFkNQE3+QBJ+QBJiQJSmQFb8wFk8wFk+QBSiQJSmQFb8wFk8wFk+QBSiQJSmQFb8wFk8wFk+QBScQFJXQFJtwFJ8wFkcQFJOwBSOwBSywFAOwBSOwBSXQFS2wBbywFAXQFSXQFS0QBbKwFkYwBkPQNJ0QBbNQFSjwFkjwFkNQFSNQFSJwNIKwFkKwFkIQFSYwBkJwNIKwFkKwFkIQFSYwBkJwNIKwFkKwFkIQFSYwBkNQFANQFJjwFkNQFJNQFAYwBkYwBkVwJkOwA3YwBkNQFANQFAjwFkNQFANQFA6QFJ8wFkrQFSkgE1rQE3jwA1XQFSXQFSjwFkjwFkHAIsowFbpAE08ABIywFbYAE/RAEsOwErVAEsywArnAE+ZgJI8wFk6QFbrQFSVgE0SQFSjwFktwE3SQFJ9QArrQFACQEs8wFk8wFkkwE1jwFkXQFJewFbbAE1awA1gQBSGAErbQBJfwA2QAE2ewFbjwFkDABIjwFk1wAr2wBJOwBJNAMr1wArZwFSNQFSXgEr5gArZwFSHQBJ2wBJHwE+DwFRIQFJigA+RwE2jwFkSQE3jwFkRgI/tgA+GQArIQFSGQAsHwBIOAEsEQJSEgIsXgE1pQE2EQA+jAAsowE3pQE2vQBbZwA+MAE+6gAivQBb5wE/5wE/lAA+5wE/5wE/kQE+kQE+xQE/kQE+kQE+YgJIiAIslQBS+QBSxwBkFwA/NQFbjgA+igA1PwFJmQFSKgAr8wFkpQErmQFSmQFbOwEihgArmQFbmQFbbQBbvQBSvQBbNAM2bQBbDABRhAA1SQFSDABRDABROwBJWQBJlgArOwBJOwBJEwBJIQFJlgArbQBJbQBAEwBJIQFJgQBbbQBJbQBAGAFIOAEiggA1cgFRIAA+9QE2UgA1DwA+lgA19QE2JwBSJwBSfQA/FQBIJwBSSQMrTwMsuwBRSQMrSQMrjwBIjwAhlQBSjwBIjwBIoQE2mQFSAgI1oQE2oQE2rwE/pwErMQBJrwE/rwE/jAA1gAAslQBA8wFkjAA1JQA+rwErlQBJpwE+4QE1yQE+rwIraAAryQE+yQE+jwAroQErWQErjwArjwArtgAsgAA+0gBItgAstgAsggAsSAFIywA+ggAsggAsAAI2GAEsYwBkAAI2AAI2LwM1ggA10gAsLwM1LwM12gAsbQBbHQBJHwE22gAsOAE2jwFkDQBIjwFkOAE2+gAsNAMsgAA1/AEr+gAsLgE1QAE1VwJkSQE3LgE16QFbjgA18wFkrQFSlQA3rgE28wArtwFJkwErrwE+zQArywE3NgAs9QE2zQArCQIsXQFAywFSCQIsCQIsgAI2owFJrQFS4gE18wFkXAE1bAErtwE3twFAtwE3RgI/0QEr/gA1qQE/ywE3iQA2aQE1mQFbdgIsxAErbQBAgAAsyQA1yQArUgAiNQFANQFJNQFAHQBJNQFbOQM+lgAr/QFJOQM+OQM+NQFABwJbJwBA/QE3NQFAyQA+uwBIOwMsgABI0QA3NQFSLgErjwFkhQFbSQFJlgBIzQAsOwBA9QE1/QFS0QBSNQFJMQE2NQA1EgI18wFkrQFSrQFbKQAs8wFk5gA+NQFbjwFkggAr5gA+1gFRrAE/8AA/9wA/1gFRtgE/jwFkNQFSXgErtgE/ZQNS1QFJ1QFSowFS6QFShQFStwFAXQFbowFbcQFbKgA1owFJywFS5QE1lQEscQFb6wAs6gA1HwAsdgI/EwBb2gBH0QBSaANIEwBbSQFSSQFSSQFbNQFbSQFSfQA+NAA/BwJbfQA+fQA+NQFSZwA+JwBANQFSNQFSYwBkxwBk0QBSIQFbNANRPwFbNQFJNQFbNQFSPwFb9QE1EwFROwBJGQAt9QE1jwFk5gBINQA/PwE3jwFkbQBSmgFRxwBkbQBSbQBSNQFbNQFbPwFSNQFbNQFbbQBbYgJRHAI/owFJ4QE/bQBbYgJRZgJIowFJ4QE/bQBbYgJRZgJIowFJ4QE/kwE10gA+fABIjwFkkwE1mQFbnQBHxwBkmQFbmQFbmgFImgFIPwFbmgFImgFIbABIeABRUgBRbABIbABI2wBbyQA/RwNJ2wBb2wBbbQBbvQBbeABR0ABIbQBbbQBbvQBbeABR0ABIbQBbbQBbvQBbeABR0ABIbQBbNQFbLQFItABRtwBINQFbBwJbBwJbEwBSGQErBwJb5wBIEgJInwBb5wBI5wBIjABIMwNJmQFSjABIjABIZgNHZgBIjwA+ZgNHZgNHpwA+mgE1bQBSpwA+pwA+NQFbNQFbNQFbNQFbNQFbpwA+mgE1owFJpwA+pwA+sAFIVAEt4AFIsAFIsAFI6QFAswBbKQNb6QFA6QFAewFbewFbzwE1ewFbewFbMQNRbQBSYwBkMQNRMQNRxwBkyQBRPQNAHAAsxwBkxwBkyQBRLANRHAAsxwBkxwBkyQBRLANRHAAsxwBkxwBkyQBRLANRHAAsxwBkjwFkDABIUwBREQBIjwFkjwFkyQBR0gBRHAAsxwBk1wA+1wA+gQBA1wA+1wA++QBb8wFk8wFk4AFI+QBbXQFSjwFkowE3twE3XQFSkQE/zQBIOwBAkQE/kQE/jwFkxQE/KgA/jwFkjwFkmQFJSQM+8wFkmgE1rQFbSQFAtwFbXQFbtwFSSQFAGwBR8AA/wgE2XAI1DAJIjwFkNQFANQE3MQBAjwFkFQBI2wBbWQBbUQBRFQBIQAFIjwFkJwBb5gAsQAFINABIEwBbYwBkOwBbNABIOwBb/QFSNQFJOwBbOwBbIQFb0QBSKQNS0gBIIQFbNQFSSQFJJwBbQAFINQFSCQI+eABI/QFbKQM3CQI+QAFREQJbJwBSNQFSQAFR8wFk8wFk8wFk8wFk8wFk7wBA7wBAtwFA7wBA7wBA8wFkawJblQBAbQBb1QFS8wFkawJbSQE3bQBb1QFS8wFkawJb+QBAbQBb1QFSjwFk8wFkXQFJjwFkjwFk8wFk8wFk/QFA8wFk8wFkEwBSEwBSZwE3EwBSEwBSHQBAHQBAxwBkHQBAHQBAjwFkjwFkjwFkjwFkjwFk0QBbbQBS0QBJKQNSbQBS0QBbbQBSJwA3KQNSbQBS0QBbbQBSKwFkKQNSbQBSjwFkjwFkjwFkjwFkjwFk/QFb/QFbVwJk/QFb/QFbJwBSJwBSVwJkJwBSJwBS8wFkowFAowFAowFAowFArQFAowFAowFAKwFkKwFkYwBkKwFkKwFkKwFkKwFkgQBAKwFkKwFkKwFkKwFkgQBAKwFkKwFkKwFkKwFkgQBAKwFkKwFkKwFkKwFkgQBAKwFkKwFk0QBb0QBbhQFA0QBb0QBbKwFkKwFkYwBkKwFkKwFkKwFkKwFkgQBAKwFkKwFk8wFk8wFk8wFk8wFk8wFkjwFk8wFk8wFkgQBSgQBS0QA3gQBSgQBSgQBSgQBSgQBAgQBSgQBSgQBSgQBSgQBAgQBSgQBSgQBSgQBSgQBAgQBSgQBSgQBSgQBSgQBAgQBSgQBSVwBIVwBIjwFkVwBIVwBIVwBIgQBSOwBAgQBSgQBSVwBIgQBSNQE3gQBSgQBS8wFk8wFk+QBA8wFk8wFkjwFkjwFkjwFkjwFkjwFkrQFAiQJbYwBk8wFk8wFkrQFAiQJb8wFk8wFk8wFkrQFAiQJb8wFk8wFk8wFkMQA3twFbtwFAtwFJtwFJrQFAiQJb/QE38wFk8wFkrQFAiQJbNQFS8wFk8wFkgQBA0QBS0QBAgQBAgQBAjwFkjwFkJwBAjwFkjwFkbQBbKwFkYwBkYwBkYwBkbQBbKwFkKwFkYwBkYwBkbQBbKwFkKwFkYwBkYwBkewFbxwBkjwFkGwBIHQBSIQFbIQFbYwBkIQFbIQFbbQBbKwFkYwBkYwBkYwBk8QAsnAE08wFkmQFbmQFSXQFJOgEsjwFkPwFbOgEsHQI1HQI1JQJJHQI1HQI1jwFk6wBIYgE16wBI6wBI4QE2uABI3wFbfAA2mQFSpwE27wBSjwFkSQFSjwFkmQFb9gA1ywFJnAE1ywFSfwJA7wA3XQFSVgE/zwE1WQBAeAA/YwBkyQA/FQAsjwFkNQFbJwA3IABIjwFk1wAr1wArEQJb1wAr1wArFwA1FwA1AwE3FwA1FwA1KwFkbQBSGwA/zwA2TwBbLgErewA2SQFJjwFkjwFk/QFJnQA2/QFAOQBIyQA1CAI2LgE1/QFAOwBAOwBAqwFIqwFIMQBJqwFIqwFILgFILgFIXQFJLgFILgFI1gBRQAE+mgFISQM2eAAi1gBRQAE+iQJASQM2eAAi1gBReAAiiQJASQM2eAAiSwMrQAE+BwEsaQE1ewArpAE2jAAikgE1pAE2pAE21gBRQAE+RgE/SQM2eAAigAAsgAAsbQBJgAAsgAAsPwE3PwE3LgE/PwE3PwE3bQBSGQFIlgA+DABI0gAtbQBSGQFIaQAsDABI0gAtbQBS0gAtbQBADABI0gAt5gA/GQFIbQBJEwBAJwBbEwBbEwBbEwBAEwBbEwBbmQA+mQA+DwAsmQA+mQA+aAAiaAAi8wFkaAAiaAAirQFJrQFJ8wBIrQFJrQFJqgE/SAM1nAE+VwBIMQBAqgE/SAM1YAE+VwBIMQBAqgE/SAM11QFJVwBIMQBAsAE+PwFbjwFkXQFSXQFS8wFk8wFkywFA8wFk8wFkaAE1aAE11gAsaAE1aAE12wBJ2wBJHQA32wBJ2wBJfQE2fQE2NQFbfQE2fQE2VwBIFQArEwBJ7wBJFQArVwBIFQAr9wFI7wBJFQArVwBIFQArYwBkVwA/FQAr7wBbJwBANQFS7wBJJwBAHQBbHQBb9gEsHQBbHQBbXgErXgErCAI1XgErXgEr8wFklQBS8wFkKQA/mQFSLQE1XQFStwFSNQFSXQFJNAA1DAI1ywFJNAA1NAA1HwI1HwI1MAErHwI1HwI1zAE2kQFI8wFk1QFA8wFkXQFJVAE/twFSjwFkWgE1+gE1HQI1DAIrwgE/NgA/xAErNQE3JQJJJQI3JQI3GwBRFQA2HQBJ2wBSHQBSNQFSIAA/NQFSLgE1jwFkYwBkYwBkEQJJYwBkYwBkLgE1hwBI9wErLgE1LgE1yQA22wBJTwBSFQA1YwBkQAE+LgE/SQFANQFJjwFkYwBkOwBJYwBkOwA3/QFbOwBSZwFAGwJS+gAs+gAsuwBIuwBI6QFJuwBIuwBIsAFIsAFIhgA1sAFIsAFIlwE/4QE1gQBJ4QE14QE1lwE/4QE1gQBJ4QE14QE1lwE/4QE1gQBJ4QE14QE1hgA1hgA1lQBJhgA1hgA1owFSowFSkQErowFSowFSlwE/4QE1ywBI4QE14QE1fwA+fwA+yQA2fwA+fwA+ewArewArPwFSewArewArZgNIfwA+FQA2qgBIMwNAZgNIfwA+yQArqgBIMwNAZgNIMwNAyQArqgBIMwNAPwFSPwFSiwA3PwFSPwFSOwBSOwBS/gE1OwBSOwBSIwAsIwAsAgFIIwAsIwAsTwBbxwBklQA3+QBb+QBbjwFkjwFkjwFkjwFkjwFkoQFRoQFR8wFkoQFRoQFRtwFAtwFAXQFAtwFAtwFA8wFk+QBb8wFkowFb8wFkSQFbowFSjwFkWwFIXQFSmQFb8wFk8wFkmQFbmQFbXQFJjwFkjwFk8wFk8wFk2wBb2wBbEwBJ0QBb2wBbNQFJNQFJjwFkEQE+NQFJnwBbnwBbYwBknwBbnwBbNQFbNQFbVwJkNQFbNQFbgwNkgQBb0QBJKwFkFwFSjwFkPwFbjwFkSQFbJwBb/QFbKwFkVwJkYwBkEQJbEwBbKQNS/QFJZwFbZwFbxwBkxwBk+QA3xwBkxwBkYQJb5wFR6QFAlQBSxwBkYQJb5wFRlQBJlQBSxwBkYQJb5wFRlQBJlQBSxwBkYQJb5wFRlQBJlQBSxwBkowFbowFbtwFJowFbowFb8wFk8wFkowE38wFk8wFkYQJb5wFRywFJlQBSxwBkYwBkYwBk0QBJYwBkYwBkKwFk2wBbEwBJgwNkKwFkKwFk2wBbKwFkgwNkKwFkKwFk2wBbKwFkgwNkKwFkKwFk2wBbKwFkgwNkKwFkSQFbSQFbjwFkSQFbSQFbxwBkxwBkVwJkxwBkxwBkKwFk2wBb2wBSgwNkKwFkmQFbbQBb8wFkuwA/mQFbtwFStwFS8wFktwFStwFSmQFbbQBbowFAuwA/mQFbmQFbbQBbowFAuwA/mQFbmQFbbQBbowFAuwA/mQFb8wFk8wFklQBJ8wFk8wFk8wFk8wFkywFJ8wFk8wFk8wFkbQBbrQE3uwA/mQFb2wBb2wBbvQBS2wBb2wBbxwBkVwBRjwFkuwBRxwBkxwBkxwBkPQNbxwBkxwBkxwBkVwBRSQFJuwBRxwBkxwBkVwBRYwBkuwBRxwBkYwBkxwBkSQFSYwBkYwBkKwFkKwFkTQJbKwFkKwFk2wBb2wBbEwBS2wBb2wBb8wFk8wFkmQFA8wFk8wFkjwFkjwFktwE3jwFkjwFkowFJowFJrQE3owFJowFJ8wFkrQFSJwA3mQFb8wFk8wFkrQFS8wFkmQFb8wFkmQFbtwFSjwFkjwFkjwFkQwJbMQBSmQFJ+QBb+QBbXQFbywFSOwBJXQFbXQFbYwBkIQFSYwBkIQFbHQBbjwFkewFbJwBSjwFkjwFk0QBb0QBb/QFS0QBb0QBbZwFSZwFSVwJkZwFSZwFSgwNk0QBbWQBJ0QBb0QBbjwFkjwFkjwFkjwFkjwFkVwJkVwJk/QFSVwBROwBbKwFkNQFbNQFJ/QFb/QFbkgFRowFb8wFk6QFb+QA3VgEitwFAXQE3NQFStwE3oQE12QA/8wFkywFbywFbhwA+XQFbXQFSaABIVAE2owFbfAA2qgE18wFkrQFb7wBJRwFRtwFAjwFkXQFb1QE3ZgJRywFSowFA1QFbNQFb6gA2twFAXQFb6gA+bQBA2wBbGwA1eABRIQFbjwFk5wA2jwFkNQE3jwFk/QFArwBR/QFbKgM2yQA2PwM2NQFbNQFbLQE+GwI3GQFR2gA2FwFSgQBb0gA21QA/jwFkjwFkNgE2jwFk/QE3GAFR0QBJlgA/+wA/+gA/1QBRNQFSZwFbNgE2jAA2jAA2lQA3jAA2jAA2ggBRggBR8wFkggBRggBRfwA29wBIlQBSfwA2fwA2NgE2NgE2ngAiNgE2NgE2ogE2rQE3owFSuwA28wFkOAE/aQI1pwE1LgMhXQFbXwI25QE/DgA1awBR8wFkMAFIrgE2nQE1bAI2MAFIYwBkxwBkgQBJtAA2tAA2LgE+hAA2hQFSLgE+LgE+OwBbOwBbmAA+OwBbOwBbbQBJawBIDwA1ZgA22gA2bQBJawBIgQBSZgA22gA2vQBAewBRLQE+5gA25gA2MwM39QE/EQJSFQBRlgA/ZwA20gBIGwJSZwA2ZwA2oQFIoQFI8wFkoQFIoQFInAE2nAE2twFAnAE2nAE2uwAsuwAsowFAuwAsuwAsOgE1OgE1jwArOgE1OgE1pAA2sgBR8wFk8wFk8wFklwE2uwA2twE3jwA/twFS5wE/pwA2VQAr+wE2kQA2nQA/6gAsnQE2sAFRsAFR2wA3bQA30gA1swBb2wA3NQFJhAArSAE1NQFJNQFJ0gA20gA2EQJb0gA20gA2SQFSSQFSYAE1SQFSSQFSEwA3ZgA1gAArHQA3EwBANANHDQA2jwFkQAM2LQEsBwI3nwBATQJbmAA2nwBAKgM2EwI2MQE1CwIsOwBAjAA/8QA28wFkrQFJmQFbXQFAtwFAXQFSXQFAXQFAwgFRrAEsywE3wgFRwgFRmQFbjwFkJQJSMAFHZwFS9gA/+QBA8wFkowFbrQFbsAE+twFA8wFktwFJtwFbowFb8wFkywFJmQFbywFAYAE1XQFbHwIstwFAKwBRKQNA2wBbKwFk0QBA0gA25wA/NQFbjwFkSQFbSQFbYwBkEQI3+gA1YwBkYwBk7wA3/QFJ/QFJLgFR7wA3FQAt2wBAzwAsDAA2SABRIAA/QAM2jwFk5gA2SQE30QBJOwBA/QFSlgA2EQJbEgI/5gA/XgE+FAItNQE3+QBA2AFR8wFkmQFb8wFkPwFbNgE2twFJXQFAXQFJ8wFkfAA2lQBb+QBS+QBAhwA/ZwFbtwFJYgErXQFb8wFkkgA/8wFk8wFklQA3jwFknQE2twFSrgE2twE3lQA3kgAt8wFk6QFb8wFksAE2SQFbVgFINQFbcQFbvQBJrABIDgFHHwEstgA2RwNJjwFkjwFkjwFkjwFkOwBAxwBkngA/2wBAgQBA7QA+NQFbXwE/jwFkjwFkbQBJswBSEQArFwFbfwA2iwA3jwFkewFbRwM37wA3KwFkfwA1HQE/vQBSgQBJ7wBSSQFbjwFkjwFkjwFk+QBS0gAr8wFk+QBS+QBSrwE1rwE1ogE2rwE1rwE1lQBSowE36QFblQBSlQBSNgE/LQFRVQE0NgE/NgE/2AA/owE38wFkjAA/qgE2bQBbggBIVQEsowFSXQFAkwA2xwBknAE2lwE/ywE3HQJIaAE2tgFRNgE2twFAvQBbgQBJtgA1NQM2vQBbRwNAQQE/7wBJRwNARwNAWQBAgQA3AAJRWQBAWQBAIwA2IwA25gA/IwA2IwA2gQBJxwBkxwBkbQBbgQBbJwA3PwFJgQBJNQFAPwFA/QFSxwBkxwBk2wBJxwBkiwBJ/QFbNQFbiwBJNQFJgQBArgBI8wFkjgA2swBbMwNJtwBRlQBStQE2twFbxwBkgQBblQBSxwBkxwBklQBAawBIhgBRlQBAlQBAowFAswBS8wFk8wFk8wFk8wFkPQE1rwFRmQFblQBAswBbAgItwgFRowE38wFkgwI2xwBkjwFkaQI1owFb2QA2qgBRgQBAuwArxwBkxwBkQAEtQAM2SQFbiwA3EwA3xwBklgA/OQBREwA3DwJI/QFJEwJIWQBJPwFAYwBkxwBkqgBIvQBJawA1PwFAjwFkJQA+vQA3jwFkxwBkxwBkTQJbnwBJnwBJGwJJbQBSjwFkIwA/GwJJ8wFk8wFkrQFJowFb8wFktwFAowFbXQFbtwFbtwFASgM2rQFbEQJb+QBAmQFbGwJbwgE/swE2IwA+GwI38wFk8wFkmQE3lQA3UQNAsQI31QFb1QFbKwA28wFk8wFkpAE2ywFb8wFkywFJtwFJtwFbxQE1SQFb8wFkYwBk2wA3uwA2PQM3FwFSjwFkjwFkjwFkjwFk5gA2YwBkYwBk/QFbCQI/VwJkNQFA0AA//QFbLgE/OwBAHQBSLAM2FgFIgwNk0QA3hQFAjwFkjwFkhQFAhQFAPQNJEQJA/QFbWwNJOwBJVwJk9wE2YAE/XgE/jwFkXQFJXQFJYwBkXQFJXQFJXQFJXQFJYwBkXQFJXQFJXQFJXQFJYwBkXQFJXQFJXQFJXQFJYwBkXQFJXQFJXQFJXQFJYwBkXQFJXQFJXQFJXQFJSQFJXQFJXQFJXQFJXQFJYwBkXQFJXQFJXQFJXQFJYwBkXQFJXQFJYwBkYwBkAwFbYwBkYwBkYwBkYwBkAwFbYwBkYwBkYwBkYwBkAwFbYwBkYwBkYwBkYwBkAwFbYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkAwFbYwBkYwBkYwBkYwBkAwFbYwBkYwBkYwBkYwBkYwBkYwBkYwBkRQBAYwBkIQFJRQBARQBARQBAYwBkbQBJRQBARQBARQBAYwBkbQBJRQBARQBARQBAYwBkbQBJRQBARQBARQBAYwBkjwFkRQBARQBARQBAYwBkbQBJRQBARQBARQBAYwBkbQBJRQBARQBAvQBJvQBJvQBJvQBJvQBJEwBAEwBAYwBkEwBAEwBAEwBAEwBAYwBkEwBAEwBAEwBAEwBAYwBkEwBAEwBAEwBAEwBAYwBkEwBAEwBAJwA3JwA30QA3JwA3JwA3EwBAEwBAYwBkEwBAEwBAEwBAEwBAYwBkEwBAEwBAmgEsGAA2kgErmgEsmgEsFwAsDQA1mAEsFwAsFwAs9gE/9gE/MQBS9gE/9gE/XgE/XgE/MQBSXgE/XgE/yQArGAE1EwBSmQFbyQAregI1zAErGAA1LgE/egI1mQFAmQFAOwBJmQFAmQFALgBRLgBRxQEsLgBRLgBRYwBkEwBJDAA2YwBkYwBkQAE1NQFSYwBkQAE1QAE1IQFSEwBADwAtbQBAIQFSIQFSEwBAOwBJbQBAIQFSIQFSEwBAYwBkbQBAIQFSHwA1HwArNgE1gwFRHwA1OwBSOwBSGQArOwBSOwBSDwA1DwA1EwBJDwA1DwA1KQA1KQA18AA+KQA1KQA1KQA1KQA1LQEsKQA1KQA1KQA1KQA1HQBSKQA1KQA1KQA1KQA1HQBSKQA1KQA1MQBbMQBbHQBSMQBbMQBbKQA1KQA1JwBJKQA1KQA1KQA1KQA1HQBSMQBbKQA1KQA1KQA1YwBkMQBbKQA1FQA/FQA/EwBJFQA/FQA/FQA/FQA/EwBAFQA/FQA/FQA/FQA/HQBAFQA/FQA/FQA/FQA/HQBAFQA/FQA/FQA/FQA/HQBAFQA/FQA/HwAsHwAsUgArHwAsHwAsFQA/HwAsHQBAFQA/FQA/FQA/HwAsEwBAFQA/FQA/zAA/zAA/mgE1zAA/zAA/VAAiPwFSJwBAVAAiVAAi2AAsHwA2lgE12AAs2AAs2AAsHwA2lgE12AAs2AAs0gA+jgA1lgE10gA+0gA+2AAsHwA2JwBA2AAs2AAs2AAsHwA2wgEr2AAs2AAs2AAsHwA2rgE12AAs2AAsuwBIuwBIFQA1uwBIuwBI2wBARQM1NQFS2wBA2wBA2wBARQM1HQBS2wBA2wBA2wBARQM1HQBS2wBA2wBA2wBAHAA1HQBS2wBA2wBAIgMsRQM1FQA1IgMsIgMs2wBARQM1aQArIgMs2wBA2wBARQM16wBIIgMs2wBAMQBJeAAr8AArMQBJMQBJyQAsQAEsJwBSyQAsyQAsQAA1EAArmgEszAA/QAA1QAA1EAAr/QE3zAA/QAA1QAA1EAArMQBJKQA+QAA1KwA1JwBAIgA1zAA/KwA1KwA1EAArHQBJzAA/QAA1KwA1EAArmQFJzAA/QAA1YwBkEwBSYwBkEwBAYwBkJwBANQFSPwFAJwBAJwBAYwBkDAA1EwBJHQBSYwBkYwBkDAA1EwBJHQBSYwBkYwBkDAA1EwBJHQBSYwBkJwBAJwBJJwBSywA1JwBAJwBADAA1GQA/HQBSYwBkJwBADAA1YwBkHQBSYwBktAA1tAA1tAA1tAA1tAA1tAA1tAA1vQBJtAA1tAA1tAA1tAA1/gE1tAA1tAA1tAA1tAA1mgE+tAA1tAA1tAA1tAA1iQJStAA1tAA1VAE2VAE2qAIrVAE2VAE2tAA1VAE2ywFStAA1tAA1tAA1VAE2hQFAtAA1tAA1EwBJEwBJFQAsEwBJEwBJEwBJEwBJUwArEwBJEwBJEwBJEwBJ+gAtEwBJEwBJEwBJEwBJJgArEwBJEwBJHABIHABIUQA1HABIHABIEwBJEwBJHQBAEwBJEwBJEwBJEwBJZgA1EwBJEwBJEwBJEwBJDwArEwBJEwBJHQBAZQNSHQBAZQNSHQBAZQNSHQBAZQNSHQBAZQNSHQBAZQNSHQBAZQNSHQBAZQNSjABRbQBbWQBbjABRjABRtQE/HQA3pwFItQE/tQE/0QBSWQBbOwBAbQBJ0QBS0QBSWQBbFgJIbQBJ0QBS0QBSJAM2pAE/bQBJ0QBSJwBAWQBb8AAtPgA1JwBAmQFJmQFJYwBkmQFJmQFJ9wE+9wE+MQE/9wE+9wE+YwBkbQBAHAA2YwBkYwBkIABILQFRSQFSIABIIABIHQBStAA2YwBkHQBJHQBSHQBStAA2YwBkHQBJHQBSHQBStAA2YwBkHQBJHQBSYwBk5gArIAA2JwBAYwBkHQBStAA2EwBbHQBJHQBSHQBStAA25gBRHQBJHQBSEwBbEwBbHQBSEwBbEwBbEwBbEwBbHQBSEwBbEwBbEwBbEwBbHQBSEwBbEwBbEwBbEwBbHQBSEwBbEwBbEwBbEwBbEwBSEwBbEwBbEwBbEwBbHQBSEwBbEwBbEwBbEwBbHQBSEwBbEwBbEwBbEwBbHQBSEwBbEwBbEwBbEwBbEwBJEwBbEwBbEwBbEwBbEwBJEwBbEwBbEwBbEwBbEwBJEwBbEwBbEwBbEwBbEwBJEwBbEwBbEwBbEwBbEwBAEwBbEwBbEwBbEwBbEwBJEwBbEwBbEwBbEwBbEwBJEwBbEwBbEwBbEwBbEwBJEwBbEwBbeAA+HQBJ+AAseAA+eAA+eAA+HQBJtwE3eAA+eAA+eAA+HQBJDQA+eAA+eAA+eAA+HQBJDQA+eAA+eAA+eAA+HQBJmQE3eAA+eAA+cAEs6gA+DQA+cAEscAEseAA+HQBJDQA+cAEseAA+eAA+HQBJrwFIcAEseAA+YwBkYwBk0gA/YwBkYwBkYwBkYwBkQAE2YwBkYwBkYwBkYwBkEwBSYwBkYwBkYwBkYwBkEwBSYwBkYwBkYwBkYwBkEwBSYwBkYwBkNgE/NgE/QQFINgE/NgE/YwBkNgE/EwBSNgE/YwBkYwBkNgE/EwBSNgE/YwBkogE1pAE1YwBkogE1ogE1WQBJmQE3YwBkWQBJWQBJMQBJKgA1MQBAmQFAMQBJMQBJKgA1MQBAmQFAMQBJMQBJKgA1MQBAmQFAMQBJtgE/owA1lgE/tgE/tgE/tgE/KgA1zAFImQFAMQBJ8AAs8AAsKgBI8AAs8AAsYwBkYwBkEwBAYwBkYwBkYwBkNQE3bQBJYwBkYwBkYwBkUgA1EwBSUgArYwBkYwBkUgA1EwBSUgArYwBkYwBkUgA1EwBSUgArYwBkNQE3WQBJJwBbQAE1NQE3NQE3UgA1YwBkUgArYwBkNQE3UgA1YwBkUgArYwBk2QA/4AFImQFJ2QA/2QA/2QA/YwBkmQFJ2QA/2QA/2QA/YwBkmQFJ2QA/2QA/2QA/YwBkmQFJ2QA/2QA/2QA/YwBkmQFJ2QA/2QA/EwBbPwFbEwBbEwBbEwBb2QA/YwBkmQFJ2QA/2QA/2QA/YwBkmQFJ2QA/2QA/KQNAHQBbKQNAHQBbKQNAHQBbKQNAHQBbKQNAHQBbKQNAYwBkKQNAHQBbKQNAHQBbYwBkYwBkMQA3YwBkYwBkYwBklQBJMQA3YwBkYwBkYwBklQBJMQA3YwBkYwBkYwBklQBJMQA3YwBkYwBkYwBklQBJMQA3YwBkYwBksQI3sQI3YwBksQI3sQI3sQI3lQBJMQA3YwBkYwBksQI3lQBJMQA3YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkjwFkjwFkNQFJjwFkjwFkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYQJAEwBA0QBSYQJAYQJAYQJA2wBJ0QBSYQJAYQJAYQJA2wBJ0QBSYQJAYQJAYQJA2wBJ0QBSYQJAYQJAYQJA2wBJ0QBSYQJAYQJAtwFAtwFAMQBJtwFAtwFAtwFA2wBJ0QBSYQJAYQJAtwFA2wBJ0QBSYQJAYQJAYwBkYwBkWQA3YwBkYwBkWQBAWQBAYwBkWQBAWQBAWQBAIQFSYwBkWQBAWQBAWQBAIQFSYwBkWQBAWQBAWQBAIQFSYwBkWQBAWQBAYwBkhQFJYwBkYwBkYwBkWQBAIQFSYwBkYwBkWQBAWQBAIQFSYwBkYwBkWQBAHQBSkQErmgE1HQBSHQBS9wA/VgEsMQBJrwE1rwE1LgMrEwBASAM1MQA3KgBINQA1NQA1VgE/NQA1NQA1KgBIEwBAFQA1pQE1KgBILgMrXAIrYwBkMQA3zAA1lgErZgBILQA1lgErlgErCAIsCAIs9wE1CAIsCAIsZgAsHQBJEwBJZgAsZgAsFwA1HwA1NgE1FwA1FwA1YwBkEwBA/gE+HQBAYwBkYwBkEwBACQJIHQBAYwBkYwBkEwBADAA1HQBAYwBkJwBANQFAFwA/LQE1JwBAJwBAEwBA+gA+HQBAYwBkNQArNQArIAAsNQArNQArEwBbEwBbMQBSEwBbEwBbPQA+GAA1FwA1PQA+PQA+PQA+GAA1bQBAPQA+PQA+PQA+GAA1bQBAPQA+PQA+EgArGAA1PQA1EgArEgArPQA+PQA+bQBAPQA+PQA+PQA+GAA1bQBAPQA+PQA+PQA+GAA1AgIiPQA+PQA+DAA+DAA+FQArDAA+DAA+DAA+DAA+YwBkDAA+DAA+DAA+DAA+EwBbDAA+DAA+DAA+DAA+EwBbDAA+DAA+DAA+DAA+EwBbDAA+DAA+FQA+FQA+WQBJFQA+FQA+DAA+FQA+EwBbDAA+DAA+DAA+FQA+EwBbDAA+DAA+HQBJHQBJGAErHQBJHQBJLQM+LQM+pwE2LQM+LQM+zAA1LwBICAE1zAA1zAA1zAA1LwBICAE1zAA1zAA1zAA1zAA1CAE1zAA1zAA1MAEsLwBIKwA+MAEsMAEsMAEsLwBICAE1zAA1zAA1MAEsLwBICAE1zAA1zAA1eAA1eAA1yQA1eAA1eAA1JwA3JwA3DQA1JwA3JwA3YwBkYwBkDAA1tAA2YwBkYwBkYwBkDAA1tAA2YwBkYwBkYwBkDAA1tAA2YwBkPwFJPwFJ0QBAPwFJPwFJYwBkYwBkDAA1tAA2YwBkYwBkYwBkDAA1tAA2YwBkmgEsMQBSmQE3mgEsmgEskgE+twFAKwA1kgE+kgE+YQJAGAA/mQFJjgA1HQBAYQJAGAA/mQFJjgA1HQBAYQJAGAA/mQFJjgA1HQBAKQM3HwAsMQBSQAFIJwBJYQJAGAA/MQBJjgA1HQBAYQJAGAA/+AEsjgA1HQBAIgM+0QBJWQBSYwBkYwBkVwA2JwBAJwBSYwBkYwBktAA1HQBJYwBkYwBkYwBktAA1HQBJYwBkYwBkYwBktAA1HQBJYwBkYwBkYwBkUwA1FwArJwBSYwBkYwBktAA1HQBJHQBbYwBkYwBktAA1HQBJYwBkYwBkYwBkjgAtjgAtowFSjgAtjgAtfAA+fAA+RwM3fAA+fAA+ggA/ggA/ewArggA/ggA/ggA/ggA/ewArggA/ggA/mAEsmAEsbQBAmAEsmAEsggA/ggA/ewArggA/ggA/ggA/mAEs0gAsggA/ggA/ggA/mAEsRAE/ggA/ggA/gAA0gAA0YwBkgAA0gAA0uwBIuwBINgEruwBIuwBIuwBIgAA00gBIbQBJbQBJuwBIgAA00gBIbQBJbQBJbQBJbQBJ0gBIbQBJbQBJHwA1HwA1EwBJHwA1HwA1uwBIgAA0EwBJbQBJbQBJuwBIgAA0IQM/bQBJbQBJMQBJcwJRmQFJMQBJMQBJMQBJWQA38wFkMQBJMQBJMQBJcwJRmQFJMQBJMQBJMQBJcwJRmQFJMQBJMQBJMQBJcwJRmQFJMQBJMQBJtwFJpwJbrQFJtwFJtwFJMQBJcwJRmQFJMQBJMQBJMQBJcwJRmQFJMQBJMQBJKwFkEwBSYwBkKwFkKwFkKwFkEwBSYwBkKwFkKwFkKwFkEwBSYwBkKwFkKwFkKwFkEwBSYwBkKwFkKwFkKwFkEwBSYwBkKwFkKwFkYwBkYwBkJwBSYwBkYwBkKwFkEwBSYwBkKwFkKwFkKwFkEwBSYwBkKwFkKwFkJwBSJwBSJwBSJwBSJwBSJwBSJwBSJwBSVwBRVwBRVwBRVwBRVwBRVwBRVwBRVwBRmQFJ+QBbEwBAmQFJmQFJmQFJ+QBbYwBkmQFJmQFJmQFJ+QBbmQFAmQFJmQFJmQFJ+QBbmQFAmQFJmQFJmQFJ+QBbmQFAmQFJmQFJYQJSYwBkYwBkYQJSYQJSmQFJ+QBbmQFAmQFJmQFJmQFJ+QBbmQFAmQFJmQFJEwBSYwBk0QBAEwBSEwBSYwBkuwA/JwBSYwBkYwBkYwBkWQBSYwBkYwBkYwBkYwBkWQBSYwBkYwBkYwBkYwBkWQBSYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkWQBSYwBkYwBkYwBkYwBkWQBSYwBkYwBkYwBkbQBJzAA1YwBkbQBJbQBJSwMsKgA1KwA2KwA1SwMsSwMsZAIsGgA2GAFImQFASwMsZAIskwE2GAFImQFAmQFAZAIsGgA2oAAsmQFAJwBAtgE+GAA1GAFIJwBA/QFJMQBSMQBb/QFJ/QFJywA/9wEsVAE1ywA/ywA/HQBSEwBJHQA3LAM1HQBSYwBkFwA1JwBJZwArYwBkHQBAHQBJHQBJHQBbHQBAHQBAHQBJGQA1HQBbHQBAHQBAHQBJHQBJHQBbHQBAJwBbNQFAJwBS0AA/JwBbJwBbbQBJDwArHQBbHQBANAAsNAAsEgJINAAsNAAsEwBSMABIKQA1EwBSEwBSzAA2zAA2zAA2zAA2zAA2EwBSMABIEwBbEwBSEwBSEwBSMABIEwBbEwBSEwBSEwBSMABIEwBbEwBSEwBSWQBSMQBAJwA3WQBSWQBSEwBSMABIEwBbWQBSEwBSEwBSMABIEwBbWQBSEwBSYwBkYwBk0QA3YwBkYwBkHQBJEwBSYwBkHQBJHQBJHQBJEwBSYwBkHQBJHQBJHQBJEwBSYwBkHQBJHQBJHQBJEwBSYwBkHQBJHQBJeAA0eAA0HQBSeAA0eAA0HQBJEwBSYwBkHQBJHQBJHQBJEwBSYwBkHQBJHQBJ+QBb+QBbEwBb+QBb+QBbVQE/VQE/tgBIVQE/VQE/+QBbgAI/QAA/IgA+pAE0+QBbgAI/QAA/IgA+pAE0pAE0gAI/QAA/pAE0pAE0zgFIIgAsRAFIIgA+zgFI+QBbgAI/ZgBRIgA+pAE0+QBbgAI/QAA/IgA+pAE0EwBSJwM2ZgBIEwBSEwBSHQBJHQBJUwA1HQBJHQBJHQBJUQBRDABIfQE+EwBSHQBJUQBRDABIfQE+EwBSEwBSUQBRDABIEwBSEwBSPgMsPgMsggArfQE+PgMsHQBJUQBRDABIfQE+EwBSHQBJUQBRDABIfQE+EwBSMQBSzABIHQBAMQBSMQBSVABIYwBkrgE+GwE2VABImgEtQAA/MQBJQABR0QBAmgEtQAA/MQBJQABR0QBAmgEtQAA/MQBJQABR0QBAVAErVAErgwI1SQE3VAErmgEtRQBAwgE2QABR0QBAmgEtHgIhywAsQABR0QBAKQNbWQBSYwBktAArHQBSYwBkFwA/JwBJJwBSYwBkEwBbFQAsYwBkKQNJYwBkEwBbFQAsYwBkKQNJYwBkEwBbFQAsYwBkKQNJYwBkJwA3JwA3JwBbDQA/JwA3EwBbFQAs9QFRKQNJYwBkEwBbFQAsYwBkKQNJYwBk0QBA0QBAWQBJ0QBA0QBA8wFkLwBIJwBS8wFk8wFk0QBAKQA/VABIYwBkYwBk0QBAKQA/DwJRYwBkYwBkYwBkHQBJVABIYwBkYwBkgwI+KQA/+QBJgwI+gwI+0QBAKQA/bQBJgwI+YwBk0QBAKQA/WQBSgwI+YwBkEwBSHQBSWQBAEwBSEwBSYwBkLgE2SQFSYwBkYwBkEwBSNAM/YwBkHQA3EwBSEwBSNAM/YwBkHQA3EwBSEwBSNAM/YwBkHQA3EwBSWQBS5gA2NQFJJwBJWQBSEwBSNAM/YwBkHQA3EwBSEwBSNAM/YwBkHQA3EwBSWwI1EwBJWwI1EwBJWwI1EwBJWwI1EwBJWwI1YQJAWwI1EwBJWwI1EwBJWwI1EwBJeABReABRHQBSeABReABReABReABRHQBSeABReABReABReABRHQBSeABReABReABReABRHQBSeABReABReABReABRHQBSeABReABReABReABRYwBkeABReABReABReABRHQBSeABReABReABReABRHQBSeABReABRpAE/pAE/pAE/pAE/pAE/JwBJpAE/pAE/PQNbPQNbKQNbPQNbPQNbPQNbPQNbKQNbPQNbPQNbPQNbPQNbKQNbPQNbPQNbPQNbPQNbKQNbPQNbPQNbPQNbPQNbYwBkPQNbPQNbJwBSJwBSKQNbJwBSJwBSPQNbJwBSKQNbPQNbPQNbPQNbJwBSKQNbPQNbPQNbMQBSKgAtbQBAMQBSMQBSVAE/LwBRewBIVAE/VAE/mQFAqgJIkQFHmQFAmQFAmQFAqgJIkQFHmQFAmQFAmQFAqgJIkQFHmQFAmQFAXQFSYwBkmQFAXQFSXQFSXQFSqgJIkQFHXQFSmQFAXQFSqgJIkQFHXQFSmQFAYwBkHQBJYwBkYwBkYwBkgwNkHQBbUwArgwNkgwNkgwNkUwBRHQBbKQNAGAE+gwNkUwBRHQBbKQNAGAE+GAE+EgA/HQBbKQNAGAE+JwBbUwBRWQBSJwBbJwBbgwNkUwBRHQBbKQNAGAE+gwNkUwBRHQBbKQNAGAE+mQFSYwBkmQFAmQFSmQFSmQFSYwBkNQE3mQFSmQFSmQFSYwBkmQFAmQFSmQFSmQFSYwBkmQFAmQFSmQFSYwBkYwBkmQFAYwBkYwBkmQFSmQFSJwBAmQFSmQFSmQFSYwBkmQFAmQFSmQFSmQFSYwBkmQFAmQFSmQFSHQBSKwFkYwBkHQBSHQBSHQBSKwFkbQBJHQBSHQBSHQBSKwFkbQBJHQBSHQBSHQBSKwFkbQBJHQBSHQBSHQBSKwFkbQBJHQBSHQBS0QBS0QBSJwBA0QBS0QBS0QBSKwFkbQBJHQBSHQBS0QBSKwFkbQBJHQBSHQBS7wBA7wBA7wBA7wBA7wBA7wBA7wBA7wBAbQBbbQBb0QBbbQBbbQBbbQBbbQBb0QBbbQBbbQBbbQBbbQBb0QBbbQBbbQBbbQBbbQBb0QBbbQBbbQBbbQBbbQBb0QBbbQBbbQBbVwBIVwBIVwBIVwBIVwBIVwBIbQBb0QBbVwBIbQBbVwBIbQBb0QBbVwBIbQBbMQA3YwBkmQFJMQA3MQA3MQA3YwBk0QBAMQA3MQA3MQA3YwBk0QBAMQA3MQA3MQA3YwBk0QBAMQA3MQA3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YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk0QBS0QBS0QBS0QBS0QBS0QBS0QBS0QBSWQI1WQI1WgI+WQI1WQI1WQI1WQI1WgI+WQI1WQI1WQI1WQI1WgI+WQI1WQI1WQI1WQI1WgI+WQI1WQI1WQI1WQI1WgI+WQI1WQI1WQI1WQI18wA1WQI1WQI1WQI1WQI1WgI+WQI1WQI1WQI1WQI1WgI+WQI1WQI1JwBbJwBbJwBbJwBbJwBbJwBbJwBbJwBbMQBSMQBSMQBSMQBSMQBSVAFIMQBSMQBSbQBbbQBbbQBbbQBbbQBbbQBbbQBbbQBbbQA3bQA3bQA3bQA3bQA3LgErbQA3bQA3JwBJJwBJJwBJJwBJmQE3JwBJJwBJJwBJYwBkYwBkYwBkYwBkYwBkNQFSYwBkYwBkbQBbbQBbbQBbbQBbbQBbbQBbbQBbbQBb0QBSMQBbMQBSMQBbMQBb0QBSMQBbMQBbMQBbMQBb0QBSMQBbMQBSMQBbMQBb0QBSMQBbMQBSMQBbMQBbMQBbMQBbMQBSMQBbMQBbJwBAJwBAMQBbJwBAJwBA0QBSJwBAMQBSMQBbMQBbZwE3JwBAMQBSMQBbMQBbxwBkYwBkHQBJYwBkYwBkxwBkYwBkLgE2YwBkYwBkxwBkYwBkJwBbYwBkYwBkxwBkYwBkJwBbYwBkYwBkYwBkYwBkYwBkYwBkYwBkxwBkYwBkJwBbYwBkYwBkxwBkYwBkJwBbYwBkYwBkKwFkYwBkJwBbYwBkYwBkbQBSMQBJmQFbMQBJMQBJbQBSMQBJmQFbMQBJMQBJbQBSMQBJmQFbMQBJMQBJbQBSMQBJmQFbMQBJMQBJMQBJMQBJEwBJMQBJMQBJbQBSMQBJmQFbMQBJMQBJbQBSMQBJmQFbMQBJMQBJZwFAMQBJmQFbMQBJMQBJSQE3ZgArZgA/ZgArZgArSQE3ZgArZgA/ZgArZgArSQE3ZgArZgA/ZgArZgArSQE3ZgArZgA/ZgArZgArZgArZgArIgM+ZgArZgArSQE3ZgArZgA/ZgArZgArSQE3ZgArZgA/ZgArZgArSQE3ZgArZgA/ZgArZgArKQNSxwBkKQNbKwFkKQNSMQBS8wFkYwBk8wFkMQBSKwFk8wFkYwBkKwFk8wFkjwFk8wFkVwJkjwFk8wFkgwNk8wFk8wFk8wFk8wFkYwBkjwFk8wFkjwFkjwFkowFbxwBk8wFkVwJk8wFkjwFkVwJk8wFkVwJkVwJkYwBkKwFkYwBkgwNkYwBkYwBkKwFkjwFkjwFkYwBkYwBkKwFkVwJkKwFkKwFkjwFkZwFbVwJkZwFbZwFbYwBkYwBkgwNkKwFkxwBkxwBkjwFkjwFkgwNkjwFkKwFkVwJkVwJkVwJkVwJkjwFkVwJkVwJkVwJkVwJkYQJbiQJbKwFkxwBkiQJbYQJbiQJbKwFkxwBkiQJbYQJbiQJbKwFkxwBkiQJbYQJbiQJbKwFkxwBkiQJbxwBkxwBkKwFkxwBkxwBkYQJbiQJbYwBkxwBkiQJbgQBJYwBkYwBkYwBkYwBkYQJbiQJbiQJbiQJbiQJbYwBkYwBkgwNkKQNbYwBkYwBkYwBkYwBkKQNbYwBkYwBkYwBkKwFkKQNbYwBkYwBkYwBkKwFkKQNbYwBkKwFkKwFkKwFkKQNbKwFkWQBbWQBbjwFkWQBbWQBbYwBkYwBkYwBkYwBkYwBkZwFbYwBkYwBkYwBkYwBk2wBbKQNbHQBbYwBkYwBkYwBkYwBkKwFkYwBkYwBkKwFk/QFbvQBbgwNk/QFbmQFbbQBbEQJbGwJbGwJb0QBbbQBbuwJkrQFbbQBbNQFbYwBkXQFbdQJbfwJbxwBk+QBbJQJbawJb+QBbowFSjwFkkwJbjwFkjwFkKQNbxwBk2wBbYwBkKwFk0QBbjwFkxwBkYwBk0QBbVwJkEwBbnwBbEwBbEwBbVwJkPwFbPwFbPwFbPwFbYwBkEwBbWQBbYwBkKwFkjwFkYwBkYwBkYwBkNQFb0QBbYwBkbQBbEQJbYwBkjwFkjwFkTQJbjwFkjwFkYwBkxwBkHQBbxwBkxwBkYwBkxwBkHQBbxwBkxwBkYwBkxwBkHQBbxwBkxwBkYwBkxwBkHQBbxwBkxwBkmQFbmQFbHQBbmQFbmQFbxwBkmQFJ0QBbmQFJmQFJYwBkgwNkgwNkgwNkgwNkNQFbxwBkxwBkxwBkxwBkYwBkxwBk0QBSYwBkxwBkYwBkxwBkMwNbYwBkxwBkYwBkYwBkYwBkYwBkYwBkKwFkKwFkKwFkKwFkKwFkMwNbMwNbMwNbYwBkMwNbKwFkKwFkYwBkYwBkKwFkYwBk/QFb/QFb/QFb/QFbjwFkxwBkxwBkxwBkxwBk",
    2: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghAAAAAACEEEIIIQAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCH///////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA//////////////////////////+EEEIIIf///////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCH///////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCH/////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCH//////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAACEEEIIIYQQQggh//////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD///////////////////+EEEIIIf///////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAD///////////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAACEEEIIIYQQQggh/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD//////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAhBBCCCGEEEIIIf////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf///////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghAAAAAAD//////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH//////wAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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8wFkrQE38wFktwE38wFk8wFkrQE38wFkMQBA8wFk8wFkrQE38wFkXQFJ8wFk8wFkrQE38wFk8wFk8wFk8wFktwFAtwFAtwFAtwFAtwFAJQI3JQI3VwJkJQI3JQI3XQE3XQE3JQJAXQE3XQE3KQM3KQM32wBJKQM3KQM3jwFkjwFkjwFkjwFkjwFkVwJkVwJkVwJkVwJkVwJkKwFkKwFkjwFkKwFkKwFk2wBb2wA3xwBkfwA+2wA3jwFkjwFkjwFkiwBJjwFkVwJkVwJkAwE3VwJkVwJkjwFkjwFkVwJkjwFkjwFk+QBA+QBA+QBA+QBA+QBAMQBS/QE3+QBAxwBkxwBkxwBkxwBkxwBkxwBkxwBkbQBAxwBkxwBkxwBkxwBkYwBkxwBkxwBkxwBkxwBkYwBkxwBkxwBkxwBkxwBkYwBkxwBkxwBkxwBkxwBkJwBAxwBkxwBkxwBkxwBkAwE3xwBkxwBkxwBkxwBkbQBAxwBkxwBk8wFk8wFk8wFk8wFk8wFkNQFJ+QBA8wFkxwBkxwBk2wBbxwBkxwBkxwBkxwBkjwFkxwBkxwBkxwBkxwBkvQBJxwBkxwBkxwBkxwBkvQBJxwBkxwBkxwBkxwBkvQBJxwBkxwBkxwBkxwBkjwFkxwBkxwBkBQI2BQI2VwJkBQI2BQI2BQI2xwBkGwI3xwBkxwBk8wFk8wFk8wFk8wFk8wFkXQFSXQFS8wFkXQFSXQFSywE3ywE38wFkywE3ywE38wFkXQE3twE38wFk+QBA8wFk+QBA8wFk8wFk+QBA+QBJXQE38wFkjwFkjwFkVwJkVwJk8wFkVwJkVwJktwE3twE38wFk8wFktwE32wBA2wBAKwFk2wBA2wBASQFASQFAjwFkSQFASQFAAwFJAwFJEQJAAwFJAwFJGwJJGwJJjwFkGwJJGwJJPQNSgQBJKwFkYwBkKwFkSQFb7wBSjwFkjwFk7wBA2wBJAwFAVwJkAwFJVwJkOwBS7wA3VwJkZwE3GwI32wBJxwBkowFAowFAowFAXQE3ywE3owFAMwM3MwM3bQBJMwM3MwM3MwM3MwM3NQFJMwM3MwM3MwM3MwM3WQA3MwM3MwM3MwM3MwM3WQA3MwM3MwM3MwM3MwM3WQA3MwM3MwM3JwBJJwBJiwBJJwBJJwBJMwM3MwM3VwJkMwM3MwM3MwM3MwM3GwJJMwM3MwM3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8wFk8wFkiQI39wBR8wFkjwFkjwFkjwFkjwFkjwFkiQJSiQJSYwBkiQJSiQJS8wFkjwFkGwI39wBR8wFkGwAsGwAsHQA3GwAsGwAsRQMsRQMsNQFARQMsRQMsKwFkGwAsEQJJPQNSKwFkKwFkGwAsYwBkPQNSKwFkKwFkKwFkYwBkPQNSKwFkjwFkjwFkjwFkjwFkjwFkAwFJAwFJ/QFJAwFJAwFJKwFkGwAsNQFAPQNSKwFkiQI3iQI3iQI3iQI3iQI3gQA3iQI3iQI3HQBJHQBJgQBAHQBJHQBJHQBJHQBJvQBJHQBJHQBJHQBJHQBJvQBJHQBJHQBJHQBJHQBJvQBJHQBJHQBJHQBJHQBJvQBJHQBJHQBJHQBJHQBJ0QBJHQBJHQBJHQBJHQBJvQBJHQBJHQBJHQBJHQBJvQBJHQBJHQBJfwA28wFk8wFk8wFk8wFktwFJ8wFk8wFkEwA3EwA3YwBkEwA3EwA3EwA3EwA30QA3EwA3EwA3EwA3EwA3KwFkEwA3EwA3EwA3EwA3KwFkEwA3EwA3EwA3EwA3KwFkEwA3EwA3EwA3EwA3JwBJEwA3EwA3EwA3EwA3/QFJEwA3EwA3EwA3EwA3KwFkEwA3EwA3UQM3UQM38wFkUQM3UQM3jwFkjwFkjwFkjwFkjwFkjwFkMQBAJQI30QBbMQBAjwFkMQBA8wFk0QBbMQBAMQBAMQBA8wFk0QBbMQBAjwFktwFAjwFktwFAtwFAjwFktwFADQFA0QBbMQBAjwFktwFAjwFk0QBbMQBA0QBAMQM2HQA30QBA0QBANQE3NQE3jwFkNQE3NQE3YwBkMQM2VwJkKwFkYwBkYwBkMQM2HQBJKwFkYwBkYwBkYwBkHQBJKwFkYwBkYwBkYwBkjwFkjwFkYwBkYwBkYwBk0QBSYwBkYwBkYwBkMQM2/QE3KwFkYwBkMwM3MwM38wFkMwM3MwM3MwM3MwM3jwFkMwM3MwM3MwM3MwM3YwBkMwM3MwM3MwM3MwM3YwBkMwM3MwM3MwM3MwM3YwBkMwM3MwM3MwM3MwM3jwFkMwM3MwM3MwM3MwM3mQE3MwM3MwM3MwM3MwM3YwBkMwM3MwM3bQA3bQA3WQBAbQA3bQA3bQA3bQA3jwFkbQA3bQA3bQA3bQA3bQBJbQA3bQA3bQA3bQA3bQBJbQA3bQA3bQA3bQA3bQBJbQA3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bAA2bAA2YwBkHwA/bAA2bAA2yQA2EwBSYwBkHQBSyQA2yQA2EwBSYwBkHQBSyQA2yQA2EwBSYwBkHQBSyQA25gBINQFbNQFJywA/5gBIbQBJbQBJYwBkbQBJbQBJvQBSvQBSFwBIvQBSvQBSSAM2uAAskQFRSAM2SAM2EwBAiQAsNgE2EwBAEwBAEwBAuAAsogFIEwBAEwBAEwBAuAAsogFIEwBAEwBAEwBAEwBAogFIEwBAEwBAVgErVgErJgA1VgErVgErxAEixAEiRQBJxAEixAEiEwBAuAAsQQFREwBAEwBAtABHtABHHQBStABHtABHtABHtABHQAE1tABHtABHtABHtABH0QBbtABHtABHtABHtABH0QBbtABHtABHtABHtABH0QBbtABHtABHLgE2LgE2EwBJLgE2LgE2LgE2tABH0QBbLgE2tABHLgE2tABH/QFbLgE2tABH+QBbowFSgwNk+QBb+QBb+QBbMAE+gwNk+QBb+QBb+QBbowFSgwNk+QBb+QBb+QBbowFSgwNk+QBb+QBb+QBbLwA/gwNk+QBb+QBb+QBbowFSgwNk+QBb+QBb+QBbowFSgwNk+QBb+QBb+QBbowFSgwNk+QBb+QBbKwFkyQA/GwBIKwFkKwFkKwFkVwBRGwBIKwFkKwFkKwFkyQA/GwBIKwFkKwFkKwFkyQA/GwBIKwFkKwFkKwFkyQA/GwBIKwFkKwFkKwFkKwFkKwFkKwFkKwFkKwFkyQA/GwBIKwFkKwFkKwFkyQA/GwBIKwFkKwFkMQBAMQBA+QBAMQBAMQBAMQBAMQBAYwBkMQBAMQBAMQBAMQBAYwBkMQBAMQBAMQBAMQBAYwBkMQBAMQBAMQBAMQBAYwBkMQBAMQBAMQBAMQBAtwFSMQBAMQBAMQBAMQBAYwBkMQBAMQBAMQBAMQBAYwBkMQBAMQBAKQNAKQNA0QBSKQNAKQNAKQNAKQNA0QBSKQNAKQNAKQNAKQNA0QBSKQNAKQNAKQNAKQNA0QBSKQNAKQNAKQNAKQNA0QBSKQNAKQNAKQNAKQNAYwBkKQNAKQNAKQNAKQNA0QBSKQNAKQNAKQNAKQNA0QBSKQNAKQNAvQBJvQBJHQBbvQBJvQBJvQBJvQBJHQBbvQBJvQBJvQBJvQBJHQBbvQBJvQBJvQBJvQBJHQBbvQBJvQBJvQBJvQBJHQBbvQBJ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KQNSCAE+CAE+EwBJzAFRKQNSCAE+CAE+eAAi0QA3HQBJeAAieAAieAAi0QA3HQBJeAAieAAieAAi0QA3HQBJeAAieAAieAAi0QA3HQBJeAAieAAieAAieAAiHQBJeAAieAAiEwBb0QA3WQBAEwBbEwBbeAAi0QA3HQBJeAAieAAieAAi0QA3HQBJeAAieAAiMQBAUgA1kgE1MQBAMQBASwM2JANIYwBkSwM2SwM2KQNJgAJImQFJKQNJKQNJKQNJgAJImQFJKQNJKQNJKQNJgAJImQFJKQNJKQNJNQFbRAFImQFJNQFbNQFb0QA30QA30QA30QA30QA3KQNJgAJImQFJNQFbKQNJIQFbbQBJWQBbIQFbIQFbHwA/JwBJSQFSUQAsHwA/HQBbbQBJWQBSKQNJHQBbHQBbbQBJWQBSKQNJHQBbHQBbYwBkWQBSKQNJHQBbWQBAWQBSYwBkPgMtWQBAHQBbbQBJWQBSKQNJHQBbHQBbbQBJWQBSKQNJHQBbMQBJMQBJYwBkMQBJMQBJMQBJMQBJIQE3MQBJMQBJMQBJMQBJxwBkMQBJMQBJMQBJMQBJxwBkMQBJMQBJMQBJMQBJxwBkMQBJMQBJMQBJMQBJMQBSMQBJMQBJMQBJMQBJxwBkMQBJMQBJMQBJMQBJxwBkMQBJMQBJYwBkYwBkHQA3YwBkYwBkYwBkYwBkJwBJYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkgQBAYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkUQNSUQNSUQNSUQNSUQNSXQE3UQNSUQNSYwBkYwBkYwBkYwBkYwBkiwBAYwBkYwBkmQFJmQFJ8wFkmQFJmQFJmQFJmQFJMQBJmQFJmQFJmQFJmQFJYwBkmQFJmQFJmQFJmQFJYwBkmQFJmQFJmQFJmQFJYwBkmQFJmQFJMQBbMQBb+QBJMQBbMQBbmQFJmQFJYwBkmQFJmQFJmQFJmQFJYwBkmQFJmQFJYwBkYwBk2wBJYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk0QA3YwBkYwBkYwBkYwBk0QA3YwBkYwBkYwBkYwBk0QA3YwBkYwBkNQE3NQE3JwA3NQE3NQE3YwBkYwBk0QA3YwBkYwBkYwBkYwBk0QA3YwBkYwBkxwBkMQBAMQBAMQBAMQBAjwFkMQBAMQBA0QBA0QBA0QBA0QBA0QBAJwBJ0QBA0QBArQFJrQFJmQFSrQFJrQFJVABRVABRMQBAVABRVABR2wBbkgE0+AE1kgE0kgE02wBbkgE0QAErkgE0kgE02wBb8AA2KgA28AA28AA2kgE0kgE0VAEskgE0kgE0nAEsnAEsNAA2nAEsnAEsEgI2EgI2swE1EgI2EgI20QBJ0QBJ0QA30QBJ0QBJNQFANQFAHQBbNQFANQFAHQBJHQBJEwBJHQBJHQBJHQBJHQBJEwBJHQBJHQBJHQBJHQBJEwBJHQBJHQBJGAErGAErFQA2GAErGAEr/QE3/QE3GQA1/QE3/QE3JwBAJwBAJwBJJwBAJwBAGgArGgArGgArGgArbQBJGgArGgArGgArZgA2ZgA2ZgA2ZgA2ZgA2JwBbZgA2ZgA2WgI1WgI1KgA2WgI1WgI1WgI1WgI1NQFAWgI1WgI1WgI1WgI1qQIsWgI1WgI1WgI1WgI1qQIsWgI1WgI1YwBkYwBkKQAsYwBkYwBkWgI1WgI1qQIsWgI1WgI1YwBkYwBkyQArWgI1WgI1YwBkYwBkqQIsWgI1WgI1EwA3EwA3HQBbEwA3EwA3UQA/EwA30QBJUQA/UQA/UQA/EwA3FQA2UQA/UQA/UQA/EwA3FQA2UQA/UQA/UQA/UQA/FQA2UQA/UQA/JwBJJwBJFwBIJwBJJwBJJwBJEwA3bQBSUQA/UQA/JwBJEwA3FQA2UQA/UQA/GAA1GAA1mQFJGAA1GAA1zAA/zAA/mQFbzAA/zAA/mQE3mQE3MQBbmQE3mQE3mQE3mQE3MQBbmQE3mQE3mQE3mQE3MQBbmQE3mQE3kwE+kwE+JwBSkwE+kwE+mQE3mQE30gA+mQE3mQE3QAFIQAFIQQE1QAFIQAFIyQA1yQA1HQBbyQA1yQA1JwBJJwBJIAA1JwBJJwBJ0QBJHQBbEwBAVwBRYwBk0QBJHQBbEwBAVwBRYwBk0QBJHQBbEwBAVwBRYwBkDQA+DQA+YwBkDQA+DQA+0QBJHQBbEwBAVwBRYwBk0QBJHQBbEwBAVwBRYwBkmQFSmQFSaAA2mQFSmQFSNQFJNQFJggA/NQFJNQFJaAArNQFJmAAraAAraAAraAArNQFJxQE/aAAraAAraAAraAArKQA1aAAraAArowA2owA2KwA1owA2owA2/QFb/QFbEQJb/QFb/QFbMAE+MAE+QgM+MAE+MAE+IQM2IQM2HQBAIQM2IQM2EwBJIQM2DQA1EwBJEwBJEwBJIQM2bQBAEwBJEwBJEwBJIQM2bQBAEwBJEwBJEwBJEwBJbQBAEwBJEwBJJwBSJwBSJwA3JwBSJwBSEQJJEQJJBwJAEQJJEQJJXgE/XgE/9wErXgE/XgE/MQBSMQBSMQA3MQBSMQBSSQFbSQFbYwBkSQFbSQFbYwBk2wBb+QBSYwBkYwBkYwBk2wBb+QBSYwBkYwBkYwBkYwBk+QBSYwBkYwBktwFA2wBbqQBAtwFAtwFAYwBk2wBbywFSYwBkYwBkYwBk2wBbNQFbYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk0QBJYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkBwJJYwBkYwBkYwBkYwBkHQBJYwBkYwBkYwBkYwBkYwBkYwBkYwBktwFAYwBkYwBkowFAowFAbQBJowFAowFAowFAowFANQE3owFAowFAowFAowFAlQBbowFAowFAowFAowFAlQBbowFAowFAowFAowFAlQBbowFAowFA8wFk8wFk7wBA8wFk8wFkowFAowFAlQBb8wFkowFAowFAowFAlQBb8wFkowFAKwFkKwFk2wBAKwFkKwFkKwFkKwFk0QA3KwFkKwFkKwFkKwFk2wBJKwFkKwFkKwFkKwFk2wBJKwFkKwFkKwFkKwFk2wBJKwFkKwFkiwBSiwBSSQFAiwBSiwBSKwFkKwFk2wBJKwFkKwFkKwFkKwFk2wBJKwFkKwFkYwBkYwBk0QBAYwBkYwBk0QBb0QBbtwE30QBb0QBbMQBJ8wFkMQBJMQBJMQBJMQBJ8wFkMQBJMQBJMQBJMQBJ8wFkMQBJMQBJMQBJ8wFkmQFSrQFA8wFk8wFkMQBJ8wFkMQBJMQBJMQBJMQBJ8wFkMQBJMQBJMQBJYwBkVwBIKwFkYwBkYwBkKQNSKQNSJwBJKQNSKQNSYwBkIQFbYwBkYwBkYwBkYwBkIQFbYwBkYwBkYwBkYwBkIQFbYwBkYwBkYwBkHQBAvQBbYwBkHQBAHQBAYwBkIQFbYwBkYwBkYwBkYwBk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tAA2kwE2tAA2tAA2tAA2tAA2HQBbtAA2tAA2tAA2tAA2kwE2tAA2tAA2tAA2tAA2kwE2tAA2tAA2tAA2tAA2kwE2tAA2tAA2JwBSJwBSJwBSJwBSEwBSJwBSJwBSJwBSPQE2PQE2PQE2PQE2PQE2PQE2PQE2PQE2bQBbHQBSHQBSHQBSHQBSJQBRHQBSHQBS9gA+9gA+9gA+9gA+KQBI9gA+9gA+9gA+JwBAJwBAJwBAJwBAYwBkJwBAJwBAJwBApAE+pAE+pAE+pAE+gQIrpAE+pAE+pAE+HQBbHQBbHQBbHQBbHQBbEQBIHQBbHQBbQwBRQwBRQwBRQwBRQwBRLwBRQwBRQwBREwBbEwBbEwBbEwBbEwBbEwBbEwBbEwBbmQFAmQFAmQFAmQFAYwBkmQFAmQFAmQFAYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBk+QBJ+QBJ+QBJ+QBJmQFS+QBJ+QBJ+QBJKwFkKwFkKwFkKwFkKwFkYwBkKwFkKwFkywA/ywA/mQFSywA/ywA/ywA/ywA/JwBSywA/ywA/ywA/ywA/MQBSywA/ywA/ywA/ywA/MQBSywA/ywA/kgFRkgFRMQBSkgFRkgFRywA/ywA/MAFHywA/ywA/kgFRywA/MQBSywA/ywA/kgFRywA/PgNIywA/ywA/eABIeABIYwBkeABIeABIeABIeABIHAA1eABIeABIeABIeABIHAA1eABIeABIeABIeABIHAA1eABIeABIeABIeABIHAA1eABIeABI5gBI5gBIFwA15gBI5gBIeABIeABIHAA1eABIeABIeABIeABIHAA1eABIeABIDgA1DgA18AA0DgA1DgA1DgA1DgA18AA0DgA1DgA1DgA1DgA18AA0DgA1DgA1DgA1DgA18AA0DgA1DgA1DgA1DgA18AA0DgA1DgA1pAE1pAE1QAFIpAE1pAE1pAE1DgA18AA0DgA1DgA1pAE1DgA18AA0DgA1DgA10QBA0QBAEwBA0QBA0QBA0QBA0QBAEgA10QBA0QBA0QBA0QBAEgA10QBA0QBA0QBA0QBAEgA10QBA0QBA0QBA0QBAEgA10QBA0QBAIwNHIwNHPgMsIwNHIwNH0QBAIwNHEgA10QBA0QBA0QBAIwNHEgA10QBA0QBAyQAryQAryQAryQAryQArJwBAyQAryQAreAAseAAseAAseAAseAAseAAseAAseAAsEwBAEwBA0QBJEwBAEwBAEwBAEwBA0QBJEwBAEwBAEwBAEwBA0QBJEwBAEwBAEwBAEwBA0QBJEwBAEwBAkQE1kQE10QBJkQE1kQE1EwBAEwBANQE3EwBAEwBAEwBAEwBA0QBJEwBAEwBAEwBAEwBA0QBJEwBAEwBAEwBSEwBSEwBSEwBSEwBSYwBkEwBSEwBSKwFkmQFb0QBbMQBbMQBbVQFRrwE2MAFRVQFRVQFRYwBkYwBkVwJkYwBkYwBkYwBkYwBkjwFkYwBkYwBk8wFkEwBbYwBkYwBk8wFkjwFkjwFkjwFkowFbjwFkVwJkVwJk8wFk8wFk8wFkVwJkVwJk8wFk8wFk8wFkYwBkKwFkYwBkgwNkKwFkNQFbNQFbKwFkNQFbNQFbgwNkVwJkVwJkxwBkgwNkgwNkVwJkKwFkKwFkgwNkgwNkIQNIYwBkKwFkgwNkjwFkYwBkjwFkjwFkgwNkVwJkVwJkVwJkVwJkVwJkVwJkVwJkVwJkjwFkVwJkHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbYwBkHQBbHQBbHQBbHQBbKwFkHQBbHQBbHQBbHQBbKwFkHQBbHQBbHQBbHQBbKwFkHQBbHQBbHQBbHQBbKwFkHQBbHQBbHQBbHQBbKwFkHQBbHQBbHQBbHQBbgwNkHQBbHQBbHQBbHQBbKwFkHQBbHQBbHQBbHQBbKwFkHQBbHQBb8wFk8wFkEwBb8wFk8wFkjwFkjwFkRwNbjwFkjwFkYwBkYwBkYwBkYwBkYwBkYwBkEwBb8wFkKwFkKwFkYwBkEwBb0QBbKwFkKwFkWgFRWgFR8wFkWgFRWgFRVwJkVwJkKwFkYwBkVwJkPwFbPwFb/QFbPwFbPwFbxwBkxwBkYwBkxwBkxwBk7wBb7wBbPwFbxwBk7wBbjwFkYwBkYwBkKwFkYwBkjwFkYwBkVwJkYwBkYwBkYwBkYwBkYwBkYwBkYwBkjwFkNQFSjwFkjwFkNQFSjwFkYwBkVwJkYwBkYwBkjwFkYwBkjwFkjwFkYwBkMQBbMQBbmQFAMQBbMQBbMQBbMQBbPQNbMQBbMQBbMQBbMQBbPQNbMQBbMQBbMQBbMQBbPQNbMQBbMQBbMQBbMQBbPQNbMQBbMQBbkwBRkwBRHQBbkwBRkwBRMQBbMQBbPQNbMQBbMQBbMQBbMQBbPQNbMQBbMQBbYwBkYwBkKQNbxwBkYwBkYwBkYwBkWQBbxwBkYwBkYwBkYwBkYwBkxwBkYwBkYwBkYwBkYwBkxwBkYwBkYwBkYwBkYwBkYwBkYwBkNQFSNQFSHQBbxwBkNQFSYwBkYwBkYwBkxwBkYwBkYwBkYwBkYwBkxwBkYwBk",
    3: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghAAAAAACEEEIIIf////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////4QQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCH///////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////8AAAAAAAAAAAAA//////////////////////////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCGEEEIIIYQQQggh//////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD/////////////////////////////////////////////////////hBBCCCH///////////////////8AAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCH///////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////////////////////////4QQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////8AAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD///////////////////////////////////////////////////////////////////////////////8AAAAAAAAAAAAAQgghhBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADGGGOMMYQQQgghAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh//////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxhhjjDFCCCGEEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQggh//////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIf////////////8AAAAAAAAAAAAA/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQggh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uwA/gQBSgQBSEwA3KQNbuwA/gQBSgQBSEwA3KQNbuwA/gQBSgQBSEwA3KQNbuwA/gQBSNQFJJwBASQFSjwFkNQFJNQFJOwBSMwNbuwA/gQBSewFbHwA2nwBbewFbewFbPQNSYwBkKwFkYwBkYwBkXQFAXQFAXQFAXQFAXQFAPQNS8wFkrQFJ8wFk8wFkPQNS8wFk7wBJ8wFk8wFk8wFk8wFk8wFk8wFk8wFkjwFkjwFkjwFkjwFkjwFkMQBJMQBJmQE3MQBJMQBJOwBJOwBJJwBAOwBJOwBJYwBkYwBk0QBAYwBkYwBkPwFSPwFSjwFkPwFSPwFSPwFS0QA3HQBS0QA30QA3PwFS0QA3VwJk0QA30QA30QA30QA32wA30QA30QA3jwFkjwFkjwFkjwFkjwFknwA3nwA3VwJknwA3nwA3PwFSjwFkNQFS0QA30QA3KwFkbQBAbQBAbQBAbQBAEwBAbQBAbQBAvQBS0QBbKwFkKwFkKwFk7wBAKwFkKwFkPwFAPwFAPwFAPwFAmQE3PwFAPwFAPwFAYwBkYwBkxwBkYwBkYwBkYwBkYwBk7wA3YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkJwA3YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBktwFJtwFJ8wFktwFJtwFJtwFJtwFJ0QA3twFJtwFJtwFJtwFJ8wFktwFJtwFJtwFJtwFJ8wFktwFJtwFJ8wFk8wFk8wFk8wFk8wFktwFJtwFJjwFktwFJtwFJtwFJtwFJ8wFk8wFktwFJtwFJtwFJ8wFk8wFktwFJKwFkKwFkKwFkKwFkKwFkKwFkKwFkjwFkKwFkKwFkKwFkKwFk0QBAKwFkKwFkKwFkKwFk0QBAKwFkKwFkKwFkKwFk0QBAKwFkKwFkEwBJEwBJJwBAEwBJEwBJEwBJKwFk0QBAEwBJKwFkEwBJKwFk0QBAEwBJKwFk5wEs5wEs8wFk5wEs5wEsjwFk2wA3jwFk2wA32wA3jwFk2wA38wFk2wA32wA3jwFk2wA3twFJ2wA32wA38wFk8wFkMQBA8wFk8wFk2wA32wA3XQFA2wA32wA3jwFk2wA3MQBJ2wA32wA3jwFkJQJJNQFAJQJJJQJJEwBJEwBJbQBAEwBJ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KQArgAJIJwBSKQArYwBkYwBkEwBAYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkNAFINAFIYwBkNAFINAFINAFINAFIYwBkNAFIYwBkNAFINAFIYwBkNAFIYwBkbQBJbQBJEgA1bQBJbQBJbQBJbQBJOAE1bQBJbQBJbQBJbQBJeABIbQBJbQBJbQBJbQBJeABIbQBJbQBJbQBJbQBJeABIbQBJbQBJJQA/JQA/VAErJQA/JQA/bQBJbQBJbQBbbQBJbQBJbQBJbQBJMQE1bQBJbQBJZgA0ZgA0YwBkZgA0ZgA0ZgA0ZgA0NQFbZgA0ZgA0ZgA0ZgA05wA1ZgA0ZgA0ZgA0ZgA05wA1ZgA0ZgA0ZgA0ZgA0HQBAZgA0ZgA0ywAiywAi5wA1ywAiywAiZgA0ZgA05wA1ZgA0ZgA0ZgA0ZgA0DAA2ZgA0ZgA0MQBSMQBSMQBAMQBSMQBSNQE3NQE3DgA2NQE3NQE3kwE1YwBk9QE1YwBkYwBkkwE1YwBkNgA2YwBkYwBkbQBAYwBkmQFSYwBkYwBkkwE1MQBJKwBIMQBJMQBJbQA3bQA3EQJbbQA3bQA3/QFJ/QFJHwJR/QFJ/QFJEwBJEwBJyQArEwBJEwBJYwBkYwBkJwBbYwBkYwBkYwBkYwBkOwBAYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkNQFAYwBkYwBkYwBkYwBk/QFbYwBkYwBkYwBkYwBkMQE/YwBkYwBkHQA3HQA3MQBAHQA3HQA3YwBkYwBkJwBAvQBAYwBkYwBkYwBkYwBkvQBAYwBkYwBkYwBkYwBkvQBAYwBkYwBkYwBkYwBkvQBAYwBkEwBbEwBbRQBAEwBbEwBbYwBkYwBkYwBkvQBAYwBkYwBkYwBkYwBkvQBAYwBkbQBJbQBJYwBkbQBJbQBJbQBJ7wBA0QBAKwFk7wBAbQBJ7wBA0QBAKwFk7wBAbQBJ7wBA0QBAKwFk7wBAYwBkYwBk0QBAKwFkYwBk7wBA7wBA0QA37wBA7wBAbQBJYwBk0QBAKwFk7wBAbQBJYwBk0QBAKwFk7wBAawJSawJSawJSawJSawJSawJSawJSawJSEwBSEwBSEwBSEwBSEwBS7wBAEwBSEwBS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YwBkYwBkPQNbKwFkVwJkKwFkKwFkKwFkEQJbNQFbEQJbEQJbYwBkYwBkYwBkYwBkxwBkxwBkYwBkjwFkjwFkjwFkgwNkVwJkVwJkVwJkVwJkKwFkjwFkVwJkjwFkVwJkKwFkxwBk8wFkxwBkxwBkKwFkxwBk8wFkxwBkxwBkKwFkxwBk8wFkxwBkxwBkKwFkxwBk8wFkxwBkxwBkKwFkxwBk8wFkxwBkxwBkKwFkxwBkYwBkxwBkxwBkKwFkxwBk8wFkxwBkxwBkKwFkxwBk8wFkxwBkxwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkKwFkYwBkYwBkYwBkYwBkKwFkYwBkYwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkKwFkYwBkYwBkYwBkYwBkKwFkYwBkYwBkYwBkYwBkKwFkYwBkYwBkxwBk8wFkxwBk8wFk8wFkYwBkjwFk8wFkjwFkjwFkYwBkEwBbKQNbEwBbEwBbVwJkKwFkGwJSKwFkKwFkxwBkuwJk8wFkxwBkxwBkYwBkYwBkNQFbmQFbmQFbPQNSmQFbbQBbxwBkmQFbEQJbmQFSZwFSxwBkmQFSKwFkKwFkYwBkxwBkKwFkjwFkYwBkYwBkYwBkYwBkxwBkxwBkxwBkxwBkxwBkZQFIVwJkSQFbYwBkKwFkgwNkgwNkxwBkKwFkgwNkYwBkKwFkKwFkYwBkKwFkVwJkVwJkYwBkVwJkVwJkVwJkVwJkEwBbVwJkVwJkYwBkYwBk8wFkYwBkYwBkNQFbWwFRNQFbmQFbmQFbVwJkYwBkTQJSxwBk/QFbNQFJYwBkNQE3tQE/ZwFbuwJkMQBbmQFb6QFbmQFbhQFbYwBkNQFbXQFbNQFbMQBbowFbVwJkkQEtlQBbVwJkYgFIGwJSmQFbmQFbKwFkKQNbYwBkYwBkKQNbYwBkLQE/jwFkjwFkgwNk2wBbbQBb/QFbbQBbbQBbNQFSVwJkVwJkYwBkVwJkgQBbYwBkWQBbKwFkYwBkYwBkYwBkYwBkYwBkjwFkTQJJbQBb/QFbEQJb/QFbVwJkGwJbVwJkjwFkjwFk",
    4: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghjDHGGGOEEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////hBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggh//////+EEEIIIYQQQgghhBBCCCH///////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////////////////////////////////////////////hBBCCCH//////wAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIf////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////8YYY4wxAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh//////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh//////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD///////////////////+EEEIIIf///////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh//////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQgghhBAAAAAAAAAAAAAAAAAAAADGGGOMMUIIIYQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf///////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIQAAAAAAhBBCCCH//////4QQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf////////////////////////////////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////hBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//////4QQQgghAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAA//////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggh//////8AAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//////+EEEIIIQAAAAAAAAAAAAD//////4QQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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7QA/8wFk7QA/7QA/YwBkYwBkgwNkYwBkYwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkSQFbYwBkYwBkYwBkYwBkgwNkYwBkYwBkYwBkYwBkgwNkYwBkYwBkJQA1JQA1vQBbJQA1JQA1JQA1JQA1vQBbJQA1JQA1JQA1JQA1vQBbJQA1JQA1JQA1JQA1vQBbJQA1JQA1awJAawJAvQBbawJAawJAJQA1JQA1PQNSJQA1JQA1JQA1JQA1vQBbJQA1JQA1JQA1JQA1vQBbJQA1JQA10QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBS0QBS0QBSYwBk0QBS0QBSYQI3YQI3YQI3YQI3YQI3YQI3YQI3YQI3YwBkYwBkYwBkYwBkYwBkYwBkYwBkYwBkiwBAiwBAiwBAiwBAxwBkiwBAiwBAiwBAEwBJVgEsPQA2PQA2PQA2tAErPQA2PQA2HQBSEwBbEwBbEwBbEwBbyQA1EwBbEwBbmQFSmQFJmQFJmQFJmQFJ8wA1mQFJmQFJ0QBJ5gA+ZgAsZgAsZgAsNgEsZgAsZgAsEQBRKwAsWQBSWQBSWQBSWQBSWQBSWQBSxwBkxwBk0QBJxwBkxwBkxwBkxwBkWQA3xwBkxwBkxwBkxwBkWQA3xwBkxwBkxwBkxwBkWQA3xwBkxwBkxwBkxwBkWQA3xwBkxwBkxwBkxwBktwFJxwBkxwBkxwBkxwBkWQA3xwBkxwBkxwBkxwBkWQA3xwBkxwBkHQBAEwBSHQBAHQBAHQBJHQBAHQBAHQBAmQFJmQFJ0QBbmQFJmQFJmQFJmQFJSQFAmQFJmQFJmQFJmQFJ+QA3mQFJmQFJmQFJmQFJ+QA3mQFJmQFJmQFJmQFJ+QA3mQFJmQFJmQFJmQFJ7wBSmQFJmQFJmQFJmQFJ+QA3mQFJmQFJmQFJmQFJ+QA3mQFJmQFJYwBk0QBJ0QBJ0QBJgQBA0QBJ0QBJ0QBJ0QBb0QBbkQE20QBb0QBbyQA10QBbJwBA0QBbyQA1yQA10QBbKgA10QBbyQA1yQA10QBbKgA10QBbyQA1yQA1yQA1KgA1yQA1yQA1VAE1VAE1twFJVAE1VAE1VAE10QBbKgA10QBbyQA1VAE10QBbKgA10QBbyQA1EwBSEwBSHQBAEwBSEwBSNAFINAFINQFbNAFINAFIEwBSEwBSJwBbEwBSEwBSEwBSEwBSJwBbEwBSEwBSEwBSEwBS0QA3EwBSEwBSEwBSEwBSJwBbEwBSEwBSEwBSEwBSJwBbEwBSEwBSEwBSEwBSJwBbEwBSEwBSfABIfABIYwBkfABIfABI5wFI5wFILQFI5wFI5wFI0QBA0QBAMQBJ0QBA0QBA0QBA0QBAMQBJ0QBA0QBA0QBA0QBAMQBJ0QBA0QBAfgEsfgEstAE1fgEsfgEsfgEsfgEsMQBJfgEs0QBAfgEsfgEsMQBJfgEs0QBAKQNJKQNJHQBJKQNJKQNJywArywArZwBIywArywArWQBbWQBbFwBIWQBbWQBbWQBbWQBbFwBIWQBbWQBbWQBbWQBbYwBkWQBbWQBbNQFANQFAFwBINQFANQFANQFANQFAFwBINQFAWQBbNQFANQFAFwBINQFAWQBbeAA/VAAs8ABIowFbeAA/LwAtLwAtkwE/bQBbLwAtgQBbgQBbgQBbgQBbgQBbjwFkjwFkjwFkjwFkjwFkYwBkogE/8wFkuwJk8wFkKwFkjwFkjwFkjwFkjwFk8wFkVwJkVwJk8wFk8wFkjwFk8wFkVwJkVwJkjwFkYwBkYwBkYwBkDAA/YwBkJgAsJgAsNAFIJQBRJgAsgwNkVwJkVwJkYwBkKwFkVwJkVwJk/QFbKwFkKwFkgwNkEwBJYwBkgQBbKwFkxwBkKwFkjwFk0QBbjwFkgwNkxwBkKwFkYwBkVwJkVwJkVwJkVwJkjwFkjwFkEwBbEwBbEwBbEwBbEwBbYwBkEwBbEwBbYwBkYwBkYwBkYwBkvQBbYwBkYwBkYwBk+QBbMAAr0QBbLwA/+QBbWQBS9wA+0ABIMQBbWQBS/QFb/QFb/QFb/QFb/QFbKwFk1gA2NQFbMQBbaABRKwFk1gA2KQNb0QBbaABRjwFkRwNJ7gBREwBbLgBIYwBklQBbbQBbKQNbKQNb8wFkSQFbxwBkZwFbZwFbFQA/FQA/KQNbbQA3FQA/YwBkJwBSSAFRgQBSJwBSKwFkKQNJxwBkgQBS0QBbKwFkKQNJEwBbxwBk0QBbYwBkKQNJEwBbHQBb0QBbjwFkJwBJ7wBbRwNbRwNbVwJkKQNJYwBkgQBS0QBbKwFkKQNJBwJbKwFk0QBb",
    5: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIf////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////4QQQggh/////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQggh//////+EEEIIIf//////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH//////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQggh//////+EEEIIIf//////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAIQQQgghAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIf//////hBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIf//////hBBCCCGEEEIIIf//////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf//////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAD//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////jDHGGGP/////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf//////hBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH//////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQggh//////+EEEIIIf//////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAIQQQgghAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIf//////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf//////hBBCCCH//////////////////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////4QQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////hBBCCCH/////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH//////4QQQggh/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQggh//////+EEEIIIf//////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////hBBCCCH/////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCEAAAAAAIQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD//////4QQQgghAAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAD//////4QQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////4QQQgghAAAAAAD/////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAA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",
    6: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD///////////////////////////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////4QQQggh/////////////////////////////////wAAAAAAAAAAAAD///////////////////////////////////////+EEEIIIf//////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQggh//////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQggh//////+EEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD//////////////////////////4QQQggh////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGMMcYYY///////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGMMcYYYwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////+EEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH//////////////////////////////////////////////////////////////////wAAAAAAAAAAAAD/////////////////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH/////////////hBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCH/////////////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////hBBCCCGEEEIIIf///////////////////////////////////////wAAAAAAAAAAAACEEEIIIYQQQgghxhhjjDGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///////////////////4QQQggh////////////////////////////////////////AAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAD//////8YYY4wxAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAIQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCH/////////////hBBCCCGEEEIIIYQQQgghhBBCCCH//////////////////////////wAAAAAAAAAAAACEEEIIIYQQQggh/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf//////////////////////////////////////////////////////////////////AAAAAAAAAAAAAP////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxhhjjDGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQggh/////////////4QQQgghhBBCCCH/////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIf////////////+EEEIIIYQQQggh////////////////////////////////////////AAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAIQQQgghhBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//////hBBCCCEAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhBBCCCGEEEIIIQAAAAAAAAAAAACEEEIIIYQQQgghAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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",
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
  var MAX_STAGE = AGE_LADDER.length;
  var PEAK_AGE = 20;
  function agingMultiplier(age) {
    if (age <= 20) return { stats: 1, luck: 1 };
    if (age <= 30) return { stats: 0.97, luck: 0.99 };
    if (age <= 40) return { stats: 0.92, luck: 0.97 };
    if (age <= 50) return { stats: 0.85, luck: 0.95 };
    if (age <= 60) return { stats: 0.76, luck: 0.92 };
    if (age <= 70) return { stats: 0.65, luck: 0.9 };
    if (age <= 80) return { stats: 0.52, luck: 0.88 };
    if (age <= 90) return { stats: 0.38, luck: 0.85 };
    return { stats: 0.24, luck: 0.82 };
  }
  function ageAfterClears(clears) {
    return AGE_LADDER[Math.min(Math.max(clears, 0), AGE_LADDER.length - 1)];
  }
  function stageMonsterScale(stageIndex) {
    const s = Math.max(1, stageIndex) - 1;
    return { hp: 1 + 0.18 * s, speed: 1 + 0.05 * s };
  }
  var DIFFICULTY_SETTINGS = {
    1: { level: 1, jackpotP: 0.08, luckyP: 0.26, deltaMul: 1.1, monsterHpMul: 0.68, monsterDmgMul: 0.85 },
    2: { level: 2, jackpotP: 0.075, luckyP: 0.25, deltaMul: 1.06, monsterHpMul: 0.7, monsterDmgMul: 0.92 },
    3: { level: 3, jackpotP: 0.07, luckyP: 0.24, deltaMul: 1.02, monsterHpMul: 0.72, monsterDmgMul: 1 },
    4: { level: 4, jackpotP: 0.065, luckyP: 0.23, deltaMul: 0.99, monsterHpMul: 0.745, monsterDmgMul: 1.08 },
    5: { level: 5, jackpotP: 0.06, luckyP: 0.22, deltaMul: 0.96, monsterHpMul: 0.78, monsterDmgMul: 1.18 },
    6: { level: 6, jackpotP: 0.055, luckyP: 0.21, deltaMul: 0.93, monsterHpMul: 0.83, monsterDmgMul: 1.38 }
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
  function bossStageScale(stageIndex) {
    return 1 + 0.05 * (Math.max(1, stageIndex) - 1);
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
  function decideActionRL(p, rng = Math.random) {
    return explainActionRL(p, rng).action;
  }
  function shouldRecoverFromStuck(input) {
    return input.enemiesAlive > 0 && !input.busy && input.elapsedSec >= 2.5 && input.movedPx < 6;
  }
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
      age: 1,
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
      createdAt: Date.now()
    };
  }
  function computeHeroGrade(stats, abilities) {
    const total = stats.hp * 0.55 + stats.atk * 2 + stats.def * 1.7 + stats.spd * 1.8 + stats.jmp * 1.8 + stats.luck * 1.5 + abilities.length * 32;
    if (total >= 470) return "SSR";
    if (total >= 415) return "SS";
    if (total >= 360) return "S";
    if (total >= 300) return "A";
    if (total >= 240) return "B";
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
      hp: [2, 5],
      atk: [0, 2],
      def: [0, 2],
      spd: [0, 2],
      jmp: [0, 2],
      luck: [0, 1]
    },
    lucky: {
      hp: [5, 9],
      atk: [1, 3],
      def: [1, 3],
      spd: [1, 3],
      jmp: [1, 3],
      luck: [1, 2]
    },
    jackpot: {
      hp: [9, 15],
      atk: [3, 5],
      def: [3, 5],
      spd: [3, 5],
      jmp: [3, 5],
      luck: [2, 4]
    }
  };
  var FOCUS_BONUS = {
    normal: { hp: 3, atk: 2, def: 2, spd: 2, jmp: 2, luck: 1 },
    lucky: { hp: 6, atk: 3, def: 3, spd: 3, jmp: 3, luck: 2 },
    jackpot: { hp: 4, atk: 2, def: 2, spd: 2, jmp: 2, luck: 2 }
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
      jackpotCount: hero.jackpotCount + (tier === "jackpot" ? 1 : 0)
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
      grade: computeHeroGrade(nextStats, nextAbilities)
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
  var ActionScene = class extends phaser_shim_default.Scene {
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
        speed: 1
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
      // Hero-behaviour log for the boss brain (same trailing-6s window
      // definition as the RL training env): the boss reads how the hero
      // has been fighting and answers it — see bossSituation().
      this.behaviorLog = [];
      this.totemList = [];
      this.announcedMoves = /* @__PURE__ */ new Set();
      this.currentMeleeMove = "melee1";
      // Unstick safeguard anchors
      this.anchorPos = { x: 0, y: 0 };
      this.anchorTime = 0;
      // Ability runtime state
      this.reviveUsed = false;
      this.regenAcc = 0;
      // Defeat sequence (the fall must read as a fall, not a cut to menu)
      this.defeatTimer = -1;
    }
    init(data) {
      const fallbackHero = {
        id: "default_hero",
        name: "\u898B\u7FD2\u3044\u52C7\u8005",
        age: 20,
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
      this.autoPlay = data?.autoPlay ?? true;
      this.speedMultiplier = [1, 2, 3].includes(data?.speed ?? 1) ? data?.speed : 1;
      this.inExtraStep = false;
      this.difficulty = Math.min(6, Math.max(1, Math.floor(data?.difficulty ?? 3)));
      const bossDef = bossForStage(this.stageIndex);
      const bHp = bossMaxHp(this.stageIndex, this.difficulty);
      const maxHp = Math.round((60 + this.hero.stats.hp * 1.6) * this.mods.poolMul);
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
        speed: this.speedMultiplier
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
      this.behaviorLog = [];
      this.totemList = [];
      this.announcedMoves.clear();
      this.currentMeleeMove = "melee1";
      this.anchorPos = { x: 220, y: GROUND_Y - 12 };
      this.anchorTime = 0;
      this.reviveUsed = false;
      this.regenAcc = 0;
      this.defeatTimer = -1;
      this.boss = null;
      this.bossSprite = null;
    }
    create() {
      ensureMeadowTextures(this);
      this.backdrop = createMeadowBackdrop(this);
      window.__actionScene = this;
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
      this.callbacks.onHudUpdate({ ...this.runtime }, this.hero);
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
        sprite.setOrigin(0.5, 1).setScale(0.78);
        body.setSize(190, 220, false);
        body.setOffset(160, 286);
        centerOffY = 150;
      }
      sprite.setTint(def.tint);
      sprite.anims.timeScale = this.speedMultiplier;
      sprite.play(anim);
      sprite.setCollideWorldBounds(true);
      const scale = stageMonsterScale(this.stageIndex);
      const baseScale = kind === "slime" ? 0.62 : kind === "bat" ? 0.7 : 0.78;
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
        lastSummonAt: -99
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
      const cam = this.cameras.main;
      cam.setBounds(0, 0, ARENA_WIDTH, WORLD_HEIGHT);
      cam.startFollow(this.player, true, 0.14, 0.12, 0, 60);
      this.updateCameraZoom();
    }
    updateCameraZoom() {
      const w = this.scale.width;
      const h = this.scale.height;
      const zoom = phaser_shim_default.Math.Clamp(Math.min(w / 1060, h / 600), 0.56, 1.15);
      this.cameras.main.setZoom(zoom);
      this.backdrop.resize(w, h);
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
        this.hero.stats.hp += 10;
        this.runtime.maxHp += 16;
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + 45 + this.mods.recoveryAdd);
      } else {
        this.hero.stats[pick] += pick === "luck" ? 6 : 5;
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + 20);
      }
      this.mods = abilityModifiers(this.hero.abilities);
      this.runtime.score += 200;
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
      const base = heroHitDamage(this.hero.stats.atk) * moveFactor * moveMul;
      const critRate = 0.08 + this.hero.stats.luck * 7e-3 + this.mods.critAdd;
      const crit = Math.random() < critRate;
      return { dmg: Math.round(crit ? base * 1.95 : base), crit };
    }
    damageBoss(dmg, move) {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite || !sprite.active || this.finished) return;
      boss.hp -= dmg;
      boss.hurtTimer = 0.16;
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
      const mitigation = Math.min(0.6, heroMitigation(this.hero.stats) + this.mods.mitigationAdd);
      const scaled = damage * difficultyDef(this.difficulty).monsterDmgMul * bossArchetype(this.stageIndex).dmgMul;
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
      audio.playSfx("hurt", 0.6);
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
      this.callbacks.onHudUpdate({ ...this.runtime }, this.hero);
      this.time.delayedCall(650, () => {
        this.callbacks.onStageClear({ ...this.runtime }, this.hero);
      });
    }
    spawnPopup(x, y, text, color, fontSize = "20px") {
      const label = this.add.text(x, y, text, {
        fontFamily: "'VarelaRound', 'Hiragino Maru Gothic ProN', 'IPAPGothic', sans-serif",
        fontSize,
        fontStyle: "bold",
        color,
        stroke: "#3b210d",
        strokeThickness: 5
      }).setOrigin(0.5).setDepth(60);
      this.tweens.add({
        targets: label,
        y: y - 42,
        alpha: 0,
        duration: 680,
        ease: "Quad.easeOut",
        onComplete: () => label.destroy()
      });
    }
    // ---- Lightweight effects (particle counts kept small for mobile) ----
    spawnSparks(x, y, color, count, power) {
      for (let i = 0; i < count; i++) {
        const dot = this.add.circle(x, y, phaser_shim_default.Math.Between(2, 4), color).setDepth(55);
        const ang = Math.random() * Math.PI * 2;
        const sp = power * (0.4 + Math.random() * 0.8);
        this.tweens.add({
          targets: dot,
          x: x + Math.cos(ang) * sp * 0.45,
          y: y + Math.sin(ang) * sp * 0.45 + 26,
          alpha: 0,
          scale: 0.3,
          duration: phaser_shim_default.Math.Between(220, 420),
          ease: "Quad.easeOut",
          onComplete: () => dot.destroy()
        });
      }
    }
    spawnRing(x, y, color) {
      const ring = this.add.circle(x, y, 10, color, 0).setDepth(54);
      ring.setStrokeStyle(4, color, 0.9);
      this.tweens.add({
        targets: ring,
        radius: 46,
        alpha: 0,
        duration: 320,
        ease: "Quad.easeOut",
        onComplete: () => ring.destroy()
      });
    }
    spawnStreaks(x, y, dir) {
      for (let i = 0; i < 6; i++) {
        const streak = this.add.rectangle(x, y + phaser_shim_default.Math.Between(-26, 10), phaser_shim_default.Math.Between(22, 44), 4, 16478597).setDepth(54);
        this.tweens.add({
          targets: streak,
          x: x + dir * phaser_shim_default.Math.Between(40, 90),
          alpha: 0,
          duration: 260,
          ease: "Quad.easeOut",
          onComplete: () => streak.destroy()
        });
      }
    }
    spawnSlashArc(x, y, scale, tint) {
      const arc = this.add.image(x, y, "slash_arc").setDepth(58);
      arc.setTint(tint);
      arc.setFlipX(this.facing < 0);
      arc.setScale(scale * 0.6);
      arc.setAngle(this.facing * -14);
      this.tweens.add({
        targets: arc,
        scaleX: scale,
        scaleY: scale,
        alpha: 0,
        angle: this.facing * 18,
        duration: 170,
        ease: "Quad.easeOut",
        onComplete: () => arc.destroy()
      });
    }
    spawnAfterimage() {
      const ghost = this.add.image(this.player.x, this.player.y, this.player.texture.key).setOrigin(0.5, 1).setScale(0.3).setFlipX(this.facing < 0).setTint(16478597).setAlpha(0.5).setDepth(9);
      this.tweens.add({
        targets: ghost,
        alpha: 0,
        duration: 240,
        onComplete: () => ghost.destroy()
      });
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
        stats: { ...this.hero.stats },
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
      }
    }
    faceToward(x) {
      if (x === this.player.x) return;
      this.facing = x > this.player.x ? 1 : -1;
      this.player.setFlipX(this.facing < 0);
    }
    maxRunSpeed() {
      return Math.min(540, 225 + this.hero.stats.spd * 4.8);
    }
    jumpVelocity() {
      return -(515 + this.hero.stats.jmp * 6.4);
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
          const dot = this.add.circle(this.player.x + Math.cos(ang) * 52, this.player.y - 50 + Math.sin(ang) * 40, 3, 16436245).setDepth(56);
          this.tweens.add({
            targets: dot,
            x: this.player.x,
            y: this.player.y - 50,
            alpha: 0.2,
            duration: 180,
            onComplete: () => dot.destroy()
          });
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
      if (!target || !this.boss) {
        body.setVelocityX(body.velocity.x * 0.7);
        return;
      }
      const dx = target.x - this.player.x;
      const distX = Math.abs(dx);
      this.faceToward(target.x);
      switch (this.aiAction) {
        case "approach": {
          if (distX > 74) body.setVelocityX(Math.sign(dx) * maxRun);
          else body.setVelocityX(0);
          break;
        }
        case "retreat": {
          body.setVelocityX(-Math.sign(dx) * maxRun * 0.92);
          if (this.projectileCd <= 0 && distX > 150) this.fireProjectile();
          break;
        }
        case "melee": {
          if (distX > 100) {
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
          if (this.dashCd <= 0 && distX > 100) {
            this.startDashAttack();
          } else if (distX > 74) {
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
      const spdBonus = Math.min(0.14, this.hero.stats.spd * 2e-3);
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
      if (move === "melee3" && this.hero.stats.spd >= this.hero.stats.atk) {
        this.stepBackTimer = 0.32;
      }
    }
    performAirSlash() {
      this.noteHeroAttackStart();
      const spdBonus = Math.min(0.14, this.hero.stats.spd * 2e-3);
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
      audio.playSfx("attack", 0.8);
      this.attackTimer = 0.4;
      this.attackHitSet.clear();
      this.player.setTexture(`hero_teen_attack${this.ageSuffix()}`);
      this.player.anims.timeScale = this.speedMultiplier;
      this.player.play(`hero_attack${this.ageSuffix()}`, true);
      this.spawnSlashArc(this.player.x + this.facing * 95, this.player.y - 55, 2.3, MOVE_TINT.charged);
      this.cameras.main.shake(200, 9e-3);
      const flash = this.add.rectangle(this.player.x, this.player.y - 60, 420, 300, 16777215, 0.32).setDepth(57);
      this.tweens.add({ targets: flash, alpha: 0, duration: 220, onComplete: () => flash.destroy() });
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
            boss.state = "chargeTele";
            boss.stateT = 0.5 * tele;
            boss.chargeDir = dir;
            sprite.setTint(16777215);
            break;
          case "jumpSlam":
            boss.state = "jumpSlam";
            boss.stateT = 1.6;
            boss.slammed = false;
            if (boss.kind === "bat") {
              const ang = Math.atan2(this.player.y - 40 - sprite.y, this.player.x - sprite.x);
              body.setVelocity(Math.cos(ang) * 520, Math.sin(ang) * 520);
            } else {
              body.setVelocity(phaser_shim_default.Math.Clamp(dx * 1.1, -430, 430), -950);
            }
            audio.playSfx("jump", 0.4);
            break;
          case "barrage": {
            boss.state = "barrage";
            boss.barrageLeft = boss.phase === 3 ? 5 : 3;
            boss.barrageT = 0;
            boss.stateT = boss.barrageLeft * 0.17 + 0.35;
            break;
          }
          case "counter":
            boss.state = "counterStance";
            boss.stateT = 1.15 * tele;
            body.setVelocity(0, 0);
            sprite.setTint(16771496);
            this.spawnRing(sprite.x, sprite.y - boss.centerOffY, 16436245);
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
          if (Math.random() < 0.6) {
            const ghost = this.add.image(sprite.x, sprite.y, sprite.texture.key).setOrigin(sprite.originX, sprite.originY).setScale(sprite.scaleX).setFlipX(sprite.flipX).setTint(16281969).setAlpha(0.35).setDepth(7);
            this.tweens.add({ targets: ghost, alpha: 0, duration: 220, onComplete: () => ghost.destroy() });
          }
          if (boss.stateT <= 0 || (body.blocked.left || body.blocked.right)) {
            boss.state = "recover";
            boss.stateT = 0.7;
            body.setVelocityX(0);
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
          if (distX < 115 && Math.abs(this.player.y - sprite.y) < 190) {
            boss.state = "counterStrike";
            boss.stateT = 0.12;
            sprite.setTint(16777215);
          } else if (boss.stateT <= 0) {
            boss.state = "recover";
            boss.stateT = 0.35;
            restoreTint();
          }
          break;
        }
        case "counterStrike": {
          body.setVelocity(0, 0);
          if (boss.stateT <= 0) {
            audio.playSfx("attack", 0.8);
            this.spawnSlashArc(sprite.x + dir * 120, sprite.y - boss.centerOffY, 2.4, 16436245);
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
      this.physics.world.isPaused = p;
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
      this.callbacks.onHudUpdate({ ...this.runtime }, this.hero);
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
      for (let i = 0; i < steps; i++) {
        this.physics.world.update(0, dtMs);
        this.update(0, dtMs);
      }
    }
    update(_time, delta) {
      if (this.paused) return;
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
            this.aiAction = decideActionRL(percept);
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
        this.executeAiAction(dt);
      } else {
        this.executeManual(dt);
      }
      if (this.attackTimer > 0.04 && this.attackTimer < 0.34 && this.bossAlive() && this.bossSprite && this.boss) {
        const hitX = this.player.x + this.facing * 62;
        const hitY = this.player.y - 46;
        const move = this.currentMeleeMove;
        const bossCenterY = this.bossSprite.y - this.boss.centerOffY;
        if (!this.attackHitSet.has(this.bossSprite) && Math.abs(this.bossSprite.x - hitX) <= 130 && Math.abs(bossCenterY - hitY) <= 130) {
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
        this.player.setPosition(ARENA_WIDTH / 2, GROUND_Y - 12);
        body.setVelocity(0, 0);
        this.invulnTimer = Math.max(this.invulnTimer, 0.6);
        this.anchorPos = { x: this.player.x, y: this.player.y };
        this.anchorTime = this.runtime.timeSec;
      }
      this.updateBoss(dt);
      for (const obj of this.bolts.getChildren()) {
        const bolt = obj;
        if (!bolt.active) continue;
        const t = bolt.getData("trail") + dt;
        if (t >= 0.03) {
          bolt.setData("trail", 0);
          const dot = this.add.circle(bolt.x, bolt.y, 3, 8246268, 0.7).setDepth(11);
          this.tweens.add({ targets: dot, alpha: 0, scale: 0.2, duration: 200, onComplete: () => dot.destroy() });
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
      this.backdrop.scroll(this.cameras.main.scrollX, 0);
      this.hudSyncTimer += dt;
      if (this.hudSyncTimer >= 0.08) {
        this.hudSyncTimer = 0;
        this.callbacks.onHudUpdate({ ...this.runtime }, this.hero);
      }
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
      this.savedHeroes = [];
      this.records = { bestScore: 0, clears: 0, totalRebirths: 0 };
      this.actionState = null;
      this.paused = false;
      this.bgmOn = true;
      this.sfxOn = true;
      this.generation = 1;
      this.peakStats = null;
      this.modal = "none";
      this.draftName = "";
      this.toastText = "";
      this.toastTimer = null;
      this.frontierStage = 0;
      this.currentStage = 1;
      this.nextAge = 20;
      this.legendClear = false;
      this.difficulty = 3;
      this.batchSummary = null;
      this.lastHudKey = "";
      // Decline flow (after a frontier clear): the hero spins the decline
      // slot before the next stage.
      this.agingNext = false;
      this.declineFromAge = 20;
      this.declineToAge = 30;
      this.declineDone = false;
      this.spinTickCount = 0;
      this.root = root;
      this.cb = cb;
    }
    setState(partial) {
      const wasSpinning = this.spinning;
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
      if (partial.savedHeroes !== void 0) this.savedHeroes = partial.savedHeroes;
      if (partial.records !== void 0) this.records = partial.records;
      if (partial.actionState !== void 0) this.actionState = partial.actionState;
      if (partial.paused !== void 0) this.paused = partial.paused;
      if (partial.bgmOn !== void 0) this.bgmOn = partial.bgmOn;
      if (partial.sfxOn !== void 0) this.sfxOn = partial.sfxOn;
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
      if (partial.modal !== void 0) {
        this.modal = partial.modal;
        if (this.modal === "saveHero" && this.hero) {
          this.draftName = this.hero.name;
        }
      }
      if (!this.spinning && this.lastRoll) {
        this.spinDisplay = { ...this.lastRoll.values };
        for (const k of STAT_KEYS) this.spinLocked[k] = true;
      }
      this.manageSpinAnim();
      const hudKey = [
        this.screen,
        this.modal,
        this.paused,
        this.actionState?.speed ?? 0,
        this.actionState?.stage ?? 0,
        this.hero?.id ?? "",
        this.hero?.age ?? 0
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
      if (!hpFill || !hpText || !bossFill || !bossText || !coins || !score) return false;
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
    cellHtml(key, label, color) {
      const v = this.spinDisplay[key];
      const locked = this.spinLocked[key];
      const big = locked && this.isBigValue(key, v);
      const cls = [
        "slot-reel",
        "slot-cell",
        this.spinning && !locked ? "spinning" : "",
        big ? v >= 0 ? "cell-big-gain" : "cell-big-loss" : "",
        !this.spinning && this.lastRoll?.newAbility ? "jackpot-glow" : ""
      ].filter(Boolean).join(" ");
      return `
      <div class="${cls}" data-stat="${key}">
        <div class="reel-label" style="color:${color};">${label}</div>
        <div class="reel-icon cell-value">${this.fmtSpinValue(v)}</div>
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
        if (valueEl) valueEl.textContent = this.fmtSpinValue(v);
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
        html = this.renderActionHud() + this.renderEndModal();
      }
      if (this.modal === "saves") {
        html += this.renderSavesModal();
      } else if (this.modal === "saveHero") {
        html += this.renderSaveHeroModal();
      } else if (this.modal === "credits") {
        html += this.renderCreditsModal();
      } else if (this.modal === "settings") {
        html += this.renderSettingsModal();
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
      const frontierHtml = this.frontierStage > 0 ? `<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:6px;">
             <span class="story-badge" style="font-size:13px;background:linear-gradient(180deg,#e0f2fe,#7dd3fc);">\u5230\u9054\u30B9\u30C6\u30FC\u30B8 ${this.frontierStage} / 9</span>
             <span class="story-badge" style="font-size:13px;">\u6B21\u306E\u51FA\u6483\u306F\u30B9\u30C6\u30FC\u30B8 ${Math.min(this.frontierStage + 1, 9)} \u304B\u3089</span>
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
            \u751F\u307E\u308C\u305F\u77AC\u9593\u306E<b>1\u6B73</b>\u304B\u3089<b>20\u6B73</b>\u307E\u3067\u6BCE\u5E74\u30B9\u30ED\u30C3\u30C8\u3067\u80FD\u529B\u30AC\u30C1\u30E3\u300220\u6B73\u304C<b>\u5168\u76DB\u671F</b>\u3002<br/>
            \u305D\u306E\u5F8C\u306F\u30D0\u30C8\u30EB\u3092\u7D4C\u308B\u3054\u3068\u306B<b>\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8</b>\u304C\u56DE\u308A\u3001\u80FD\u529B\u306F\u4E0B\u304C\u3063\u3066\u3044\u304F\u3002<br/>
            \u3054\u304F\u7A00\u306B\u7279\u6B8A\u80FD\u529B\u304C\u767A\u73FE\u3059\u308B\u3002\u30A2\u30AF\u30B7\u30E7\u30F3\u306F<b>\u30AA\u30FC\u30C8\u9032\u884C</b>\u3001\u76F8\u624B\u306F\u5404\u5E74\u4EE3\u306E<b>\u30DC\u30B9</b>\u3002<br/>
            \u5012\u308C\u308B\u82F1\u96C4\u3082\u3044\u308B\u3002\u7269\u8A9E\u306F\u4E16\u4EE3\u4EA4\u4EE3\u30EA\u30EC\u30FC\u3067\u7D9A\u3044\u3066\u3044\u304F\u2014\u2014100\u6B73\u307E\u3067\u898B\u5C4A\u3051\u3088\u3046\u3002
          </p>
          ${recHtml}
          ${frontierHtml}
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;">
            <button id="btn-start-raising" data-start="true" aria-label="Start" class="btn-game btn-primary" style="font-size:clamp(16px,2.6vw,19px);padding:12px 20px;">
              \u5192\u967A\u3092\u306F\u3058\u3081\u308B\uFF081\u6B73\u304B\u3089\uFF09
            </button>
            <button id="btn-open-saves" class="btn-game btn-blue" style="font-size:clamp(14px,2.2vw,16px);padding:10px 18px;">
              \u4FDD\u5B58\u3057\u305F\u82F1\u96C4\u3067\u51FA\u6483\uFF08${this.savedHeroes.length}\u4EBA\uFF09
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
          ${this.statBarHtml("hp", "\u4F53\u529B", "#ef4444", 200, deltas)}
          ${this.statBarHtml("atk", "\u653B\u6483", "#f97316", 70, deltas)}
          ${this.statBarHtml("def", "\u9632\u5FA1", "#78716c", 70, deltas)}
          ${this.statBarHtml("spd", "\u7D20\u65E9\u3055", "#3b82f6", 70, deltas)}
          ${this.statBarHtml("jmp", "\u30B8\u30E3\u30F3\u30D7", "#22c55e", 70, deltas)}
          ${this.statBarHtml("luck", "\u904B", "#a855f7", 55, deltas)}
        </div>

        <div style="border-top:2px dashed #d6b88d;padding-top:6px;">
          <div style="font-size:12px;font-weight:800;margin-bottom:5px;color:#5c371c;">\u7279\u6B8A\u80FD\u529B</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;">
            ${abilityHtml}
          </div>
        </div>
      </div>`;
    }
    renderRaising() {
      const h = this.hero;
      if (!h) return "";
      const isDone = h.age >= 20;
      const stageName = h.age <= 5 ? "\u4E73\u5150\u671F" : h.age <= 10 ? "\u5C11\u5E74\u671F" : h.age <= 15 ? "\u9752\u5E74\u671F" : isDone ? "\u5168\u76DB\u671F" : "\u6210\u9577\u671F";
      const bannerClass = this.lastRoll?.newAbility ? "background:linear-gradient(90deg,#f0abfc,#facc15);color:#4b2b14;" : this.lastRoll?.tier === "jackpot" ? "background:linear-gradient(90deg,#ffd84d,#ff9f1c);color:#4b2b14;" : this.lastRoll?.tier === "lucky" ? "background:linear-gradient(90deg,#fde047,#a3e635);color:#4b2b14;" : "background:#fff3d6;color:#5c371c;";
      const bannerText = this.spinning ? "\u904B\u547D\u306E\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u2026" : this.lastRoll ? this.lastRoll.headline : "\u82F1\u96C4\u304C\u8A95\u751F\u3057\u305F\u3002\u30B9\u30ED\u30C3\u30C8\u3092\u56DE\u3057\u30661\u6B73\u305A\u3064\u6210\u9577\u3057\u3088\u3046";
      const deltas = this.lastRoll && !this.spinning ? this.lastRoll.statDeltas : null;
      const bs = this.batchSummary;
      const batchHtml = bs && isDone ? `<div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:12px;padding:7px 10px;margin-top:8px;font-size:12.5px;font-weight:800;color:#5c371c;line-height:1.55;">
             <span style="color:#d62839;">20\u6B73\u307E\u3067\u306E\u6210\u9577\u307E\u3068\u3081\uFF08${bs.years}\u5E74\u5206\uFF09</span><br/>
             \u4F53\u529B +${bs.statGains.hp} / \u653B\u6483 +${bs.statGains.atk} / \u9632\u5FA1 +${bs.statGains.def} / \u7D20\u65E9\u3055 +${bs.statGains.spd} / \u30B8\u30E3\u30F3\u30D7 +${bs.statGains.jmp} / \u904B +${bs.statGains.luck}<br/>
             \u5F53\u305F\u308A ${bs.luckyCount}\u56DE \u30FB \u5927\u5F53\u305F\u308A ${bs.jackpotCount}\u56DE${bs.abilitiesGained.length > 0 ? ` \u30FB \u767A\u73FE\uFF1A ${bs.abilitiesGained.map((id) => this.esc(ABILITIES[id].name)).join("\u3001")}` : ""}
           </div>` : "";
      const controlsHtml = isDone ? `
        <div style="display:grid;grid-template-columns:1fr;gap:8px;">
          <button id="btn-go-action" class="btn-game btn-green" style="font-size:17px;padding:10px;">
            \u30A2\u30AF\u30B7\u30E7\u30F3\u3078\u51FA\u6483
          </button>
          <button id="btn-save-hero" class="btn-game btn-gold" style="font-size:13.5px;">
            \u3053\u306E\u82F1\u96C4\u3092\u30BB\u30FC\u30D6
          </button>
        </div>
        ${batchHtml}` : `
        <div style="display:grid;grid-template-columns:1fr;gap:8px;">
          <button id="btn-spin" class="btn-game btn-primary" style="font-size:17px;padding:10px;" ${this.spinning || this.autoSpinning ? "disabled" : ""}>
            \u30B9\u30ED\u30C3\u30C8\u3092\u56DE\u3059\uFF08\u6B21: ${h.age + 1}\u6B73\uFF09
          </button>
          <div style="font-size:11.5px;font-weight:700;color:#ffe9c9;text-align:center;">
            \u9AD8\u901F\u80B2\u6210\u30FB\u4E00\u6C17\u306B20\u6B73\u30FB\u30EA\u30BB\u30DE\u30E9\u306F\u53F3\u4E0A\u306E\u300C\u8A2D\u5B9A\u300D\u304B\u3089
          </div>
        </div>`;
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="story-badge" style="font-size:14px;">\u5E74\u9F62\uFF1A ${h.age}\u6B73 / 20\u6B73\uFF08${stageName}\uFF09</span>
          <span class="story-badge" style="font-size:12.5px;background:linear-gradient(180deg,#e0f2fe,#7dd3fc);">\u8EE2\u751F ${h.rebirths}\u56DE</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="btn-open-saves" class="btn-game btn-blue btn-sm">\u4FDD\u5B58\u6E08\u307F(${this.savedHeroes.length})</button>
          <button id="btn-settings" class="btn-game btn-slate btn-sm">\u8A2D\u5B9A</button>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:flex-end;flex:1;padding:4px 0;">
        <div class="raising-grid" style="display:grid;grid-template-columns:minmax(265px,360px) minmax(255px,330px);gap:10px;width:min(710px,100%);align-items:start;">
          <!-- Slot Machine -->
          <div class="slot-cabinet">
            <div style="text-align:center;color:#fff8e7;font-weight:900;font-size:15px;text-shadow:0 2px 0 #4b2b14;margin-bottom:6px;">
              \u904B\u547D\u306E\u6210\u9577\u30B9\u30ED\u30C3\u30C8
            </div>
            ${this.slotCellsHtml()}
            <div style="${bannerClass}border:3px solid #4b2b14;border-radius:12px;padding:6px 10px;margin:8px 0;font-size:12.5px;font-weight:800;text-align:center;min-height:34px;display:flex;align-items:center;justify-content:center;">
              ${this.esc(bannerText)}
            </div>
            ${this.spinning ? '<div style="text-align:center;font-size:11.5px;font-weight:800;color:#ffe9c9;margin:-2px 0 6px;">\u30BF\u30C3\u30D7\u3067\u30B9\u30AD\u30C3\u30D7</div>' : ""}
            ${controlsHtml}
          </div>

          <!-- Hero Status Card -->
          ${this.heroCardHtml(deltas)}
        </div>
      </div>

      <div class="raising-hint" style="display:flex;justify-content:flex-start;">
        <span class="story-badge" style="font-size:11.5px;background:rgba(255,248,231,0.95);padding:3px 10px;">
          Space\u30AD\u30FC\u3067\u3082\u56DE\u8EE2\u3067\u304D\u307E\u3059\u3002\u6C17\u306B\u5165\u3089\u306A\u3051\u308C\u3070\u8A2D\u5B9A\u304B\u3089\u4F55\u5EA6\u3067\u3082\u30EA\u30BB\u30DE\u30E9\u3067\u304D\u307E\u3059
        </span>
      </div>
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
            \u6B21\u306E\u30B9\u30C6\u30FC\u30B8\u3078\u51FA\u6483\uFF08${this.declineToAge}\u6B73\uFF09
          </button>
          <button id="btn-title" class="btn-game btn-slate btn-sm">
            \u30BF\u30A4\u30C8\u30EB\u3078\uFF08\u3053\u306E\u30E9\u30F3\u306F\u3053\u3053\u307E\u3067\uFF09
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
            ${this.spinning ? '<div style="text-align:center;font-size:11.5px;font-weight:800;color:#e8ecf7;margin:-2px 0 6px;">\u30BF\u30C3\u30D7\u3067\u30B9\u30AD\u30C3\u30D7</div>' : ""}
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
              \u30A2\u30AF\u30B7\u30E7\u30F3\u306F\u30AA\u30FC\u30C8\u9032\u884C\u4E2D\u3067\u3059\u3002<br/>
              \u500D\u901F: 1 / 2 / 3 \u30AD\u30FC\u3000\u30DD\u30FC\u30BA\u89E3\u9664: Esc
            </div>
            <button id="btn-resume" class="btn-game btn-green interactive">\u3064\u3065\u3051\u308B</button>
            <button id="btn-retry-action" class="btn-game btn-gold interactive">\u30B9\u30C6\u30FC\u30B8\u3092\u6700\u521D\u304B\u3089</button>
            <button id="btn-rebirth-from-action" class="btn-game btn-purple interactive">1\u6B73\u304B\u3089\u80B2\u3066\u76F4\u3059</button>
            <button id="btn-title" class="btn-game btn-slate interactive">\u30BF\u30A4\u30C8\u30EB\u3078</button>
          </div>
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
            <div>\u30B9\u30C6\u30FC\u30B8\uFF1A ${st.stage} / 9</div>
            <div>\u5E74\u9F62\uFF1A ${h.age}\u6B73</div>
            <div>\u72B6\u614B\uFF1A \u30AA\u30FC\u30C8\u9032\u884C\u4E2D</div>
          </div>
          <div class="stat-track" style="height:15px;margin:5px 0 4px;">
            <div id="hud-hp-fill" class="stat-fill" style="width:${hpPct}%;background:linear-gradient(90deg,#ef4444,#22c55e);"></div>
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
            <div id="hud-boss-fill" class="stat-fill" style="width:${bossPct}%;background:linear-gradient(90deg,#ef4444,#f97316);"></div>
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
    `;
    }
    // ---- Settings panel (top-right 「設定」 button) ----
    // Everything that is not core play lives here: sound on/off (BGM /
    // SFX separately), the run's fate-rolled difficulty (display only —
    // it is decided when a hero's adventure begins, never chosen), and
    // the raising support actions （リセマラ / 高速育成 / 一気に20歳）,
    // shown enabled only where they make sense, with the reason written
    // out when they do not.
    renderSettingsModal() {
      const h = this.hero;
      const inRaising = this.screen === "raising";
      const inDecline = this.screen === "decline";
      const busy = this.spinning || this.autoSpinning;
      const rerollEnabled = (inRaising || inDecline) && !busy;
      const rerollReason = rerollEnabled ? "" : this.screen === "title" ? "\u82F1\u96C4\u306E\u80B2\u6210\u4E2D\u3060\u3051\u4F7F\u3048\u307E\u3059" : busy ? "\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u306F\u4F7F\u3048\u307E\u305B\u3093" : "\u30D0\u30C8\u30EB\u4E2D\u30FB\u7D50\u679C\u753B\u9762\u3067\u306F\u4F7F\u3048\u307E\u305B\u3093";
      const fastEnabled = inRaising && !!h && h.age < 20 && !busy;
      const fastReason = fastEnabled ? "" : inDecline ? "\u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u3067\u306F\u4F7F\u3048\u307E\u305B\u3093" : inRaising && h && h.age >= 20 ? "20\u6B73\u306B\u5230\u9054\u6E08\u307F\u3067\u3059" : busy ? "\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u306F\u4F7F\u3048\u307E\u305B\u3093" : this.screen === "title" ? "\u82F1\u96C4\u306E\u80B2\u6210\u4E2D\u3060\u3051\u4F7F\u3048\u307E\u305B\u3093" : "\u30D0\u30C8\u30EB\u4E2D\u30FB\u7D50\u679C\u753B\u9762\u3067\u306F\u4F7F\u3048\u307E\u305B\u3093";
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
              ${rowLabel("\u96E3\u6613\u5EA6")}
              <div style="font-size:13.5px;font-weight:800;color:#5c371c;line-height:1.55;margin-top:2px;">
                \u4ECA\u56DE\u306E\u96E3\u6613\u5EA6\uFF1A <span style="color:#d62839;">\u8A2D\u5B9A${this.difficulty}</span><br/>
                <span style="font-size:12px;font-weight:700;color:#7d4822;">\u96E3\u6613\u5EA6\u306F\u65B0\u3057\u3044\u82F1\u96C4\u306E\u5192\u967A\u306E\u306F\u3058\u307E\u308A\u306B\u904B\u547D\u3067\u6C7A\u307E\u308A\u307E\u3059\uFF08\u8A2D\u5B9A1\u301C6\uFF09\u3002\u5F15\u304D\u76F4\u3057\u305F\u3044\u6642\u306F\u30EA\u30BB\u30DE\u30E9\u3092\u3002</span>
              </div>
            </div>
            <div>
              ${rowLabel("\u80B2\u6210\u306E\u88DC\u52A9\u64CD\u4F5C")}
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
                <button id="btn-settings-autospin" class="btn-game btn-gold btn-sm interactive" ${fastEnabled ? "" : "disabled"}>\u9AD8\u901F\u80B2\u6210\uFF08\u81EA\u52D5\u3067\u56DE\u3057\u7D9A\u3051\u308B\uFF09</button>
                <button id="btn-settings-skip" class="btn-game btn-blue btn-sm interactive" ${fastEnabled ? "" : "disabled"}>\u4E00\u6C17\u306B20\u6B73</button>
                ${reasonHtml(fastReason)}
                <button id="btn-settings-reroll" class="btn-game btn-purple btn-sm interactive" ${rerollEnabled ? "" : "disabled"}>\u751F\u307E\u308C\u76F4\u3059\uFF08\u30EA\u30BB\u30DE\u30E9\uFF09\u2014 \u96E3\u6613\u5EA6\u3082\u5F15\u304D\u76F4\u3057</button>
                ${reasonHtml(rerollReason)}
              </div>
            </div>
            <div>
              ${rowLabel("\u305D\u306E\u4ED6")}
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                <button id="btn-settings-credits" class="btn-game btn-slate btn-sm interactive">\u30AF\u30EC\u30B8\u30C3\u30C8</button>
                <button id="btn-settings-title" class="btn-game btn-slate btn-sm interactive">\u30BF\u30A4\u30C8\u30EB\u3078</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    }
    renderEndModal() {
      const h = this.hero;
      const st = this.actionState;
      if (!h || !st) return "";
      const isClear = this.screen === "clear";
      const handoverHtml = !isClear ? `<div style="background:#eef2ff;border:3px solid #33415e;border-radius:12px;padding:8px 10px;font-size:13px;font-weight:800;color:#33415e;line-height:1.55;">
           ${this.esc(h.name)}\u306F ${h.age}\u6B73\u3001\u30B9\u30C6\u30FC\u30B8 ${st.stage} \u3067\u5012\u308C\u305F\u3002<br/>
           \u5230\u9054\u8A18\u9332\u306F\u6B21\u306E\u4E16\u4EE3\u3078\u53D7\u3051\u7D99\u304C\u308C\u307E\u3059\uFF08\u5230\u9054\u30B9\u30C6\u30FC\u30B8 ${this.frontierStage} / 9\uFF09\u3002<br/>
           \u6557\u5317\u306F\u7D42\u308F\u308A\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u6B21\u306E\u82F1\u96C4\u3092\u80B2\u3066\u3088\u3046\u3002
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
          <div style="font-size:12px;font-weight:900;color:#8c6239;margin-bottom:5px;">\u767A\u73FE\u3057\u305F\u7279\u6B8A\u80FD\u529B</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;">${abilityResultHtml}</div>
        </div>
        <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:10px 12px;font-size:13px;font-weight:800;color:#5c371c;line-height:1.6;">
          <div>\u4E16\u4EE3\uFF1A \u7B2C${this.generation}\u4E16\u4EE3 \uFF0F \u96E3\u6613\u5EA6\uFF1A \u8A2D\u5B9A${this.difficulty}</div>
          <div>\u5230\u9054\u8A18\u9332\uFF1A \u30B9\u30C6\u30FC\u30B8 ${this.frontierStage} / 9\uFF08\u4E16\u4EE3\u4EA4\u4EE3\u30EA\u30EC\u30FC\u306E\u5230\u9054\u70B9\uFF09</div>
          <div>\u6700\u9AD8\u30B9\u30B3\u30A2\uFF1A ${this.records.bestScore} \uFF0F \u901A\u7B97\u30AF\u30EA\u30A2\uFF1A ${this.records.clears}\u56DE \uFF0F \u901A\u7B97\u8EE2\u751F\uFF1A ${this.records.totalRebirths}\u56DE</div>
        </div>
      </div>`;
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:440px;text-align:center;">
          <div class="story-badge" style="align-self:center;font-size:14px;">
            ${isClear ? "\u30DC\u30B9\u6483\u7834\u30FB\u30B9\u30C6\u30FC\u30B8\u30AF\u30EA\u30A2" : "\u82F1\u96C4\u306F\u5012\u308C\u305F\u2026"}
          </div>
          <h2 style="margin:2px 0;font-size:28px;color:${isClear ? "#1ea653" : "#d62839"};">
            ${isClear ? "\u304A\u3081\u3067\u3068\u3046\u3002\u82F1\u96C4\u306E\u52DD\u5229" : "\u3053\u3053\u3067\u529B\u5C3D\u304D\u305F"}
          </h2>
          <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px;font-weight:800;font-size:14px;text-align:left;">
            <div>\u30B9\u30B3\u30A2\uFF1A ${st.score}</div>
            <div>\u30B3\u30A4\u30F3\uFF1A ${st.coins}</div>
            <div>\u30DC\u30B9\uFF1A ${this.esc(st.bossName)}\uFF08${isClear ? "\u6483\u7834" : `\u6B8B\u308AHP ${st.bossHp}`}\uFF09</div>
            <div>\u30BF\u30A4\u30E0\uFF1A ${st.timeSec.toFixed(1)}\u79D2</div>
            <div>\u30B9\u30C6\u30FC\u30B8\uFF1A ${st.stage} / 9</div>
            <div>\u5E74\u9F62\uFF1A ${h.age}\u6B73</div>
          </div>
          ${resultDetailHtml}
          ${handoverHtml}
          ${isClear && this.legendClear ? `<p style="font-weight:900;margin:8px 0 0;color:#b45309;font-size:17px;">\u4F1D\u8AAC\u9054\u6210\u3002100\u6B73\u306E\u9650\u754C\u3092\u6226\u3044\u629C\u304D\u307E\u3057\u305F</p>` : ""}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            ${isClear && this.agingNext ? `<button id="btn-to-decline" class="btn-game btn-purple interactive" style="grid-column:1 / -1;">
                  \u8870\u3048\u306E\u30B9\u30ED\u30C3\u30C8\u3078\u9032\u3080\uFF08${this.nextAge}\u6B73\u3078\uFF09
                </button>` : ""}
            ${isClear && !this.legendClear && !this.agingNext ? `<button id="btn-next-stage" class="btn-game btn-green interactive" style="grid-column:1 / -1;">
                  \u6B21\u306E\u30B9\u30C6\u30FC\u30B8\u3078\uFF08${this.nextAge}\u6B73\uFF09
                </button>` : ""}
            <button id="btn-retry-action" class="btn-game btn-green interactive" style="grid-column:1 / -1;">
              \u3053\u306E\u82F1\u96C4\u3067\u3082\u3046\u4E00\u5EA6\u904A\u3076
            </button>
            <button id="btn-save-hero" class="btn-game btn-gold interactive">
              \u82F1\u96C4\u3092\u30BB\u30FC\u30D6
            </button>
            <button id="btn-rebirth-from-action" class="btn-game btn-purple interactive">
              1\u6B73\u304B\u3089\u80B2\u3066\u76F4\u3059
            </button>
            <button id="btn-title" class="btn-game btn-slate interactive" style="grid-column:1 / -1;">
              \u30BF\u30A4\u30C8\u30EB\u3078\u3082\u3069\u308B
            </button>
          </div>
        </div>
      </div>
    `;
    }
    renderSavesModal() {
      const listHtml = this.savedHeroes.length === 0 ? `<div style="text-align:center;padding:24px;font-weight:700;color:#7d4822;">
             \u307E\u3060\u4FDD\u5B58\u3055\u308C\u305F\u82F1\u96C4\u304C\u3044\u307E\u305B\u3093\u3002<br/>20\u6B73\u307E\u3067\u80B2\u3066\u3066\u300C\u3053\u306E\u82F1\u96C4\u3092\u30BB\u30FC\u30D6\u300D\u3067\u4FDD\u5B58\u3057\u3088\u3046\uFF01
           </div>` : this.savedHeroes.map(
        (sh) => `
              <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div style="flex:1;min-width:190px;">
                  <div style="display:flex;align-items:center;gap:8px;font-weight:900;font-size:15px;">
                    <span class="story-badge" style="font-size:12px;padding:2px 8px;">${this.esc(sh.grade)}</span>
                    <span>${this.esc(sh.name)}</span>
                  </div>
                  <div style="font-size:12px;font-weight:700;color:#5c371c;margin-top:4px;">
                    \u4F53${sh.stats.hp} \u653B${sh.stats.atk} \u9632${sh.stats.def} \u901F${sh.stats.spd} \u8DF3${sh.stats.jmp} \u904B${sh.stats.luck}
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
                    ${sh.abilities.map((id) => `<span class="ability-chip" style="font-size:11px;padding:2px 7px;">${ABILITIES[id].name}</span>`).join("")}
                  </div>
                </div>
                <div style="display:flex;gap:6px;">
                  <button class="btn-game btn-green btn-sm btn-launch-saved" data-hero-id="${this.esc(sh.id)}">\u51FA\u6483</button>
                  <button class="btn-game btn-slate btn-sm btn-del-saved" data-hero-id="${this.esc(sh.id)}">\u524A\u9664</button>
                </div>
              </div>`
      ).join("");
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <h2 style="margin:0;font-size:20px;">\u4FDD\u5B58\u3055\u308C\u305F\u82F1\u96C4\u305F\u3061</h2>
            <button id="btn-close-modal" class="btn-game btn-slate btn-sm interactive">\u9589\u3058\u308B</button>
          </div>
          <div class="modal-scroll">${listHtml}</div>
        </div>
      </div>
    `;
    }
    renderSaveHeroModal() {
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:400px;">
          <h2 style="margin:0;font-size:20px;">\u82F1\u96C4\u3092\u30BB\u30FC\u30D6</h2>
          <p style="margin:0;font-size:13px;font-weight:700;color:#5c371c;">
            \u82F1\u96C4\u306E\u540D\u524D\u3092\u6C7A\u3081\u3066\u4FDD\u5B58\u3059\u308B\u3068\u3001\u6B21\u56DE\u3059\u3050\u30A2\u30AF\u30B7\u30E7\u30F3\u30D1\u30FC\u30C8\u304B\u3089\u904A\u3079\u307E\u3059\u3002
          </p>
          <div style="display:flex;gap:8px;">
            <input id="input-hero-name" class="hero-name-input" type="text" maxlength="16" value="${this.esc(this.draftName)}" />
            <button id="btn-rand-name" class="btn-game btn-blue btn-sm interactive">\u30E9\u30F3\u30C0\u30E0</button>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button id="btn-close-modal" class="btn-game btn-slate btn-sm interactive">\u30AD\u30E3\u30F3\u30BB\u30EB</button>
            <button id="btn-confirm-save" class="btn-game btn-gold btn-sm interactive">\u4FDD\u5B58\u3059\u308B</button>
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
      on("btn-settings-reroll", () => this.cb.onRebirth());
      on("btn-settings-autospin", () => {
        this.setState({ modal: "none" });
        this.cb.onAutoSpin();
      });
      on("btn-settings-skip", () => {
        this.setState({ modal: "none" });
        this.cb.onSkipTo15();
      });
      on("btn-settings-credits", () => this.cb.onOpenCredits());
      on("btn-settings-title", () => this.cb.onReturnTitle());
      on("btn-open-saves", () => this.cb.onOpenSaves());
      on("btn-close-modal", () => this.cb.onCloseModal());
      on("btn-spin", () => this.cb.onSpinOnce());
      this.root.querySelectorAll(".slot-cabinet").forEach((el) => {
        el.addEventListener("click", () => {
          if (this.spinning) this.cb.onSkipSpin();
        });
      });
      on("btn-go-action", () => this.cb.onStartAction());
      on("btn-save-hero", () => this.setState({ modal: "saveHero" }));
      on("btn-title", () => this.cb.onReturnTitle());
      on("btn-pause", () => this.cb.onTogglePause());
      on("btn-resume", () => this.cb.onTogglePause());
      on("btn-retry-action", () => this.cb.onRetryAction());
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
      on("btn-rebirth-from-action", () => this.cb.onRebirth());
      on("btn-rand-name", () => {
        this.draftName = generateHeroName();
        const inp = document.getElementById("input-hero-name");
        if (inp) inp.value = this.draftName;
      });
      on("btn-confirm-save", () => {
        const inp = document.getElementById("input-hero-name");
        const val = (inp?.value ?? this.draftName).trim() || generateHeroName();
        this.cb.onSaveHeroConfirm(val);
      });
      this.root.querySelectorAll(".btn-launch-saved").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-hero-id");
          const found = this.savedHeroes.find((h) => h.id === id);
          if (found) this.cb.onLaunchSavedHero(found);
        });
      });
      this.root.querySelectorAll(".btn-del-saved").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-hero-id");
          if (id) this.cb.onDeleteSavedHero(id);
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
      this.savedHeroes = [];
      this.records = { bestScore: 0, clears: 0, totalRebirths: 0 };
      this.rebirths = 0;
      this.spinning = false;
      this.autoSpinning = false;
      this.paused = false;
      this.lastScore = 0;
      this.spinRemainingSec = 0;
      this.autoRemainingSec = 0;
      this.reelFlickerSec = 0;
      // Local version: generational relay + aging
      this.frontierStage = 0;
      // highest stage cleared (0 = none yet)
      this.currentStage = 1;
      this.clearsThisRun = 0;
      this.speed = 1;
      // Difficulty is rolled by fate at each run start (設定1〜6, uniform) —
      // never chosen by the player. リセマラ re-rolls it with the hero.
      this.difficulty = 3;
      this.generation = 1;
      this.peakStats = null;
      // age-20 snapshot for the result screen
      this.bgmOn = true;
      this.sfxOn = true;
      this.batchSummary = null;
      this.nextHero = null;
      this.nextStage = 1;
      this.nextAge = 20;
      this.legendClear = false;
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
        onRebirth: () => this.startRaising(true),
        onStartAction: () => this.launchAction(this.currentHero),
        onOpenSaves: () => {
          audio.unlock();
          audio.playSfx("click");
          this.ui.setState({ modal: "saves", savedHeroes: this.savedHeroes });
        },
        onCloseModal: () => {
          audio.playSfx("click");
          this.ui.setState({ modal: "none" });
        },
        onLaunchSavedHero: (hero) => {
          audio.unlock();
          audio.playSfx("click");
          this.ui.setState({ modal: "none" });
          this.currentHero = { ...hero, stats: { ...hero.stats }, abilities: [...hero.abilities] };
          this.clearsThisRun = 0;
          this.rollRunDifficulty();
          this.generation = this.currentHero.rebirths + 1;
          this.peakStats = { ...this.currentHero.stats };
          this.launchAction(this.currentHero);
        },
        onDeleteSavedHero: async (id) => {
          audio.playSfx("click");
          this.savedHeroes = await deleteSavedHero(id);
          this.ui.setState({ savedHeroes: this.savedHeroes });
          this.ui.showToast("\u4FDD\u5B58\u30C7\u30FC\u30BF\u3092\u524A\u9664\u3057\u307E\u3057\u305F");
        },
        onSaveHeroConfirm: async (name) => {
          audio.playSfx("roll_lucky");
          this.currentHero = { ...this.currentHero, name };
          this.savedHeroes = await saveHeroProfile(this.currentHero);
          this.ui.setState({
            hero: this.currentHero,
            savedHeroes: this.savedHeroes,
            modal: "none"
          });
          this.ui.showToast(`\u300C${name}\u300D\u3092\u30BB\u30FC\u30D6\u3057\u307E\u3057\u305F\uFF01`);
        },
        onTogglePause: () => this.togglePause(),
        onRetryAction: () => this.launchAction(this.currentHero, this.currentStage),
        onNextStage: () => this.launchNextStage(),
        onEnterDecline: () => this.enterDecline(),
        onDeclineSpin: () => this.declineSpin(),
        onSpeedChange: (m) => this.setSpeed(m),
        onOpenCredits: () => {
          audio.playSfx("click");
          this.ui.setState({ modal: "credits" });
        },
        onReturnTitle: () => this.returnToTitle(),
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
      const [heroes, recs, frontier, audioSettings] = await Promise.all([
        loadSavedHeroes(),
        loadRecords(),
        loadFrontierStage(),
        loadAudioSettings()
      ]);
      this.savedHeroes = heroes;
      this.records = recs;
      this.rebirths = recs.totalRebirths;
      this.frontierStage = Math.min(frontier, MAX_STAGE);
      this.bgmOn = audioSettings.bgmOn;
      this.sfxOn = audioSettings.sfxOn;
      audio.setBgmMuted(!this.bgmOn);
      audio.setSfxMuted(!this.sfxOn);
      this.ui.setState({
        savedHeroes: this.savedHeroes,
        records: this.records,
        frontierStage: this.frontierStage,
        bgmOn: this.bgmOn,
        sfxOn: this.sfxOn
      });
    }
    /** Fate rolls this run's difficulty (設定1〜6). Called at every run
     *  start — new hero, リセマラ, and saved-hero sorties alike. */
    rollRunDifficulty() {
      this.difficulty = rollRandomDifficulty();
      void saveDifficulty(this.difficulty);
    }
    /** Snapshot the hero's stats the moment they reach the age-20 peak. */
    notePeakReached(hero) {
      if (hero.age >= PEAK_AGE && !this.peakStats) {
        this.peakStats = { ...hero.stats };
      }
    }
    // The stage a fresh launch starts at: the frontier (highest uncleared
    // stage). New heroes inherit the world's progress.
    get relayStage() {
      return Math.min(this.frontierStage + 1, MAX_STAGE);
    }
    setSpeed(m) {
      this.speed = [1, 2, 3].includes(m) ? m : 1;
      this.getActionScene()?.setSpeed(this.speed);
    }
    launchNextStage() {
      if (!this.nextHero) return;
      audio.playSfx("click", 0.5);
      const hero = this.nextHero;
      const stage = this.nextStage;
      this.nextHero = null;
      this.currentHero = hero;
      this.launchAction(hero, stage);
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
        audio.playSfx("reroll", 0.55);
      } else {
        audio.playSfx("click");
      }
      this.currentHero = createNewbornHero(this.rebirths);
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
      this.getRaisingScene()?.setHeroAge(1);
      audio.playBgm("raising");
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
        declineDone: false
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
    // ---- Decline flow: after a frontier clear, the hero spins the
    // decline slot (all six stats lose value) before the next stage. ----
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
        declineDone: true
      });
    }
    launchAction(hero, stageIndex) {
      audio.unlock();
      this.stopSpinTimers();
      this.notePeakReached(hero);
      this.screen = "playing";
      this.paused = false;
      this.lastScore = 0;
      this.currentStage = Math.max(1, Math.min(MAX_STAGE, stageIndex ?? this.relayStage));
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
            const isNewFrontier = this.currentStage > this.frontierStage;
            this.frontierStage = Math.max(this.frontierStage, this.currentStage);
            void saveFrontierStage(this.frontierStage);
            this.records = {
              bestScore: Math.max(this.records.bestScore, st.score),
              clears: this.records.clears + 1,
              totalRebirths: Math.max(this.records.totalRebirths, this.rebirths)
            };
            void saveRecords(this.records);
            if (isNewFrontier) {
              this.clearsThisRun += 1;
              const wasAge100 = activeHero.age >= AGE_LADDER[AGE_LADDER.length - 1];
              this.legendClear = wasAge100;
              this.nextAge = ageAfterClears(this.clearsThisRun);
              this.nextStage = Math.min(this.currentStage + 1, MAX_STAGE);
              this.agingNext = !wasAge100;
              this.pendingDecline = wasAge100 ? null : { fromAge: activeHero.age, toAge: this.nextAge };
              this.nextHero = null;
              this.currentHero = activeHero;
            } else {
              this.legendClear = false;
              this.agingNext = false;
              this.pendingDecline = null;
              this.nextAge = activeHero.age;
              this.nextStage = Math.min(this.currentStage + 1, MAX_STAGE);
              this.nextHero = activeHero;
              this.currentHero = activeHero;
            }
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
              peakStats: this.peakStats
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
            this.ui.setState({
              screen: "gameover",
              hero: activeHero,
              actionState: st,
              records: this.records,
              frontierStage: this.frontierStage,
              currentStage: this.currentStage,
              difficulty: this.difficulty,
              generation: this.generation,
              peakStats: this.peakStats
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
    returnToTitle() {
      audio.playSfx("click");
      this.stopSpinTimers();
      setTouchControls(null);
      this.screen = "title";
      this.paused = false;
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
      this.getRaisingScene()?.setHeroAge(1);
      audio.playBgm("none");
      this.ui.setState({
        screen: "title",
        paused: false,
        modal: "none",
        agingNext: false,
        declineDone: false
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
