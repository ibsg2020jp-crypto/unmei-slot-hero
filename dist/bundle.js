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
        osc.onended = () => {
          this.synthVoices = Math.max(0, this.synthVoices - 1);
        };
        osc.start(t0);
        osc.stop(t0 + opts.dur + 0.05);
      } catch {
      }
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
  var BOSS_ROSTER = [
    { stage: 1, name: "\u30B9\u30E9\u30A4\u30E0\u30AD\u30F3\u30B0", kind: "slime", tint: 16638023, hpMul: 0.92, speedMul: 1, score: 1200, coins: 14 },
    { stage: 2, name: "\u30B3\u30A6\u30E2\u30EA\u30AF\u30A4\u30FC\u30F3", kind: "bat", tint: 15772668, hpMul: 0.95, speedMul: 1.05, score: 1500, coins: 16 },
    { stage: 3, name: "\u9ED2\u9244\u9A0E\u58EB\u30AC\u30EB\u30C9", kind: "knight", tint: 10466504, hpMul: 1.05, speedMul: 0.95, score: 1800, coins: 18 },
    { stage: 4, name: "\u75BE\u98A8\u30B9\u30E9\u30A4\u30E0", kind: "slime", tint: 8246268, hpMul: 0.95, speedMul: 1.3, score: 2100, coins: 20 },
    { stage: 5, name: "\u6BD2\u9727\u30D0\u30C3\u30C8", kind: "bat", tint: 8843180, hpMul: 1, speedMul: 1.1, score: 2400, coins: 22 },
    { stage: 6, name: "\u91CD\u88C5\u56E3\u9577\u30D6\u30E9\u30E0", kind: "knight", tint: 16557477, hpMul: 1.1, speedMul: 0.9, score: 2700, coins: 24 },
    { stage: 7, name: "\u708E\u5E1D\u30B9\u30E9\u30A4\u30E0", kind: "slime", tint: 16486972, hpMul: 1.05, speedMul: 1.15, score: 3e3, coins: 26 },
    { stage: 8, name: "\u5D50\u5E1D\u30D0\u30C3\u30C8", kind: "bat", tint: 10859772, hpMul: 1.08, speedMul: 1.25, score: 3400, coins: 28 },
    { stage: 9, name: "\u9B54\u9A0E\u58EB\u30A2\u30FC\u30AC\u30B9", kind: "knight", tint: 12891645, hpMul: 1.15, speedMul: 1.05, score: 4e3, coins: 34 }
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
  function bossPatternsForPhase(phase) {
    if (phase === 1) return ["chase", "swipe", "charge"];
    if (phase === 2) return ["chase", "swipe", "charge", "jumpSlam", "barrage"];
    return ["chase", "swipe", "charge", "jumpSlam", "barrage"];
  }
  function chooseBossPattern(phase, distX, rng = Math.random) {
    const weights = {
      chase: 22,
      swipe: distX <= 210 ? 40 : 2,
      charge: distX > 320 ? 34 : 12,
      jumpSlam: phase >= 2 ? distX > 140 && distX < 620 ? 24 : 8 : 0,
      barrage: phase >= 3 ? 30 : phase === 2 ? 13 : 0
    };
    let total = 0;
    for (const p of bossPatternsForPhase(phase)) total += weights[p];
    let r = rng() * total;
    for (const p of bossPatternsForPhase(phase)) {
      r -= weights[p];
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
        baseScale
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
        this.hurtPlayer(BOSS_BOLT_DAMAGE, bolt.x, { contact: false });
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
      const scaled = damage * difficultyDef(this.difficulty).monsterDmgMul;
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
        waveReady: this.waveCd <= 0
      };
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
    // The boss never just walks at the hero: it cycles telegraphed
    // patterns (swipe / charge / jump-slam / barrage) chosen by
    // chooseBossPattern from phase + distance, with chase movement in
    // between. Phase 2 unlocks jump-slam and barrage; phase 3 shortens
    // cooldowns and speeds the boss up. Past the regulated pace (the
    // pace the ATK line assumes) the boss enrages: faster patterns.
    paceLimitSec() {
      return hitsAllowedForStage(this.stageIndex) / 1.85 + 6;
    }
    updateBoss(dt) {
      const boss = this.boss;
      const sprite = this.bossSprite;
      if (!boss || !sprite || !sprite.active) return;
      const body = sprite.body;
      const dx = this.player.x - sprite.x;
      const distX = Math.abs(dx);
      const dir = dx >= 0 ? 1 : -1;
      const phaseSpeed = boss.phase === 3 ? 1.3 : boss.phase === 2 ? 1.15 : 1;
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
      const startPattern = (pattern) => {
        const cdBase = boss.phase === 3 ? 0.85 : 1.15;
        boss.cooldown = cdBase * (boss.enraged ? 0.6 : 1) * (0.9 + Math.random() * 0.3);
        switch (pattern) {
          case "swipe":
            if (distX <= 230) {
              boss.state = "swipeTele";
              boss.stateT = 0.35;
              sprite.setTint(16777215);
            } else {
              boss.state = "chase";
            }
            break;
          case "charge":
            boss.state = "chargeTele";
            boss.stateT = 0.5;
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
          default:
            boss.state = "chase";
        }
      };
      switch (boss.state) {
        case "chase": {
          if (boss.kind === "bat") {
            const hoverX = this.player.x + Math.sin(this.runtime.timeSec * 0.8) * 120;
            const hoverY = this.player.y - 190 + Math.sin(this.runtime.timeSec * 2.6) * 22;
            body.setVelocity(
              phaser_shim_default.Math.Clamp((hoverX - sprite.x) * 2, -speed * 1.5, speed * 1.5),
              phaser_shim_default.Math.Clamp((hoverY - sprite.y) * 2.4, -170, 170)
            );
          } else if (distX > 130) {
            body.setVelocityX(dir * speed);
          } else {
            body.setVelocityX(0);
          }
          sprite.setFlipX(boss.kind === "bat" ? body.velocity.x < 0 : dx < 0);
          if (boss.cooldown <= 0) {
            startPattern(chooseBossPattern(boss.phase, distX));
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
            sprite.clearTint().setTintMode(phaser_shim_default.TintModes.MULTIPLY);
            sprite.setTint(boss.enraged ? 16752010 : boss.def.tint);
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
            sprite.clearTint().setTintMode(phaser_shim_default.TintModes.MULTIPLY);
            sprite.setTint(boss.enraged ? 16752010 : boss.def.tint);
          }
          break;
        }
        case "charge": {
          body.setVelocityX(dir * 660);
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
            this.fireBossBolt(sprite.x, sprite.y - boss.centerOffY);
          }
          if (boss.stateT <= 0) {
            boss.state = "recover";
            boss.stateT = 0.4;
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
    fireBossBolt(x, y) {
      audio.playSfx("attack", 0.35);
      const bolt = this.bossBolts.create(x, y, "hero_bolt");
      bolt.setDepth(12).setScale(1.05).setTint(16281969);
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
            this.aiAction = decideAction(percept);
            this.aiTimer = 0;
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
      if (this.spinning && this.lastRoll && this.spinTimer === null) {
        this.spinStartAt = performance.now();
        this.spinTickCount = 0;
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
