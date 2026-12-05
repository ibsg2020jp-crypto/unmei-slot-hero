"use strict";
(() => {
  // src/phaser-shim.ts
  var phaserGlobal = globalThis.Phaser;
  var phaser_shim_default = phaserGlobal;

  // src/audio.ts
  var AudioController = class {
    constructor() {
      this.unlocked = false;
      this.muted = false;
      this.currentTrack = "none";
      this.bgmMap = /* @__PURE__ */ new Map();
      this.ctx = null;
      this.sfxBuffers = /* @__PURE__ */ new Map();
      this.loadingSfx = false;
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
      return this.muted;
    }
    toggleMute() {
      this.muted = !this.muted;
      for (const el of this.bgmMap.values()) {
        el.muted = this.muted;
      }
      return this.muted;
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
        el.muted = this.muted;
        this.bgmMap.set(track, el);
      }
      el.muted = this.muted;
      if (el.paused) {
        void el.play().catch(() => {
        });
      }
    }
    playSfx(name, volume = 0.55) {
      if (this.muted || !this.unlocked || !this.ctx) return;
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
      age: 15,
      stats: {
        hp: num(st.hp, 60),
        atk: num(st.atk, 20),
        spd: num(st.spd, 20),
        jmp: num(st.jmp, 20),
        luck: num(st.luck, 15)
      },
      abilities: Array.isArray(r.abilities) ? r.abilities.slice(0, 6) : [],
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
  async function loadDifficulty() {
    const v = await storageGet(DIFFICULTY_KEY, 3);
    return typeof v === "number" && Number.isFinite(v) ? Math.min(6, Math.max(1, Math.floor(v))) : 3;
  }
  async function saveDifficulty(level) {
    await storageSet(DIFFICULTY_KEY, Math.min(6, Math.max(1, Math.floor(level))));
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
  var ABILITIES = {
    doubleJump: {
      id: "doubleJump",
      name: "\u4E8C\u6BB5\u30B8\u30E3\u30F3\u30D7",
      shortDesc: "\u7A7A\u4E2D\u3067\u3055\u3089\u306B\u3082\u30461\u56DE\u30B8\u30E3\u30F3\u30D7\u3067\u304D\u308B",
      icon: "\u4E8C\u6BB5",
      color: "#38bdf8"
    },
    piercingWave: {
      id: "piercingWave",
      name: "\u8CAB\u901A\u30BD\u30FC\u30C9\u6CE2",
      shortDesc: "\u653B\u6483\u3067\u6575\u3092\u8CAB\u304F\u5149\u306E\u65AC\u6483\u3092\u653E\u3064",
      icon: "\u8CAB\u901A",
      color: "#facc15"
    },
    invincibleDash: {
      id: "invincibleDash",
      name: "\u7121\u6575\u30C0\u30C3\u30B7\u30E5",
      shortDesc: "\u30C0\u30C3\u30B7\u30E5\u4E2D\u306F\u7121\u6575\u3002\u6575\u3082\u5439\u304D\u98DB\u3070\u3059",
      icon: "\u75BE\u8D70",
      color: "#fb7185"
    },
    magnet: {
      id: "magnet",
      name: "\u30B3\u30A4\u30F3\u78C1\u77F3",
      shortDesc: "\u5468\u56F2\u306E\u30B3\u30A4\u30F3\u3084\u9EC4\u91D1\u30EA\u30F3\u30B4\u3092\u81EA\u52D5\u5438\u5F15",
      icon: "\u5438\u5F15",
      color: "#a78bfa"
    },
    critical: {
      id: "critical",
      name: "\u4F1A\u5FC3\u306E\u4E00\u6483",
      shortDesc: "\u9AD8\u78BA\u7387\u30672\u500D\u30C0\u30E1\u30FC\u30B8\uFF06\u7D19\u5439\u96EA\u30DC\u30FC\u30CA\u30B9",
      icon: "\u4F1A\u5FC3",
      color: "#f97316"
    },
    glide: {
      id: "glide",
      name: "\u305D\u3088\u98A8\u6ED1\u7A7A",
      shortDesc: "\u30B8\u30E3\u30F3\u30D7\u9577\u62BC\u3057\u3067\u3075\u3093\u308F\u308A\u3086\u3063\u304F\u308A\u843D\u4E0B",
      icon: "\u6ED1\u7A7A",
      color: "#34d399"
    }
  };
  var SLOT_SYMBOLS = [
    { id: "hp", icon: "\u4F53", label: "\u4F53\u529B", stat: "hp", tierWeight: 1 },
    { id: "atk", icon: "\u653B", label: "\u653B\u6483", stat: "atk", tierWeight: 1 },
    { id: "spd", icon: "\u901F", label: "\u7D20\u65E9\u3055", stat: "spd", tierWeight: 1 },
    { id: "jmp", icon: "\u8DF3", label: "\u30B8\u30E3\u30F3\u30D7", stat: "jmp", tierWeight: 1 },
    { id: "luck", icon: "\u904B", label: "\u904B", stat: "luck", tierWeight: 1 },
    { id: "star", icon: "\u661F", label: "\u5F53\u305F\u308A", tierWeight: 2 },
    { id: "crown", icon: "\u51A0", label: "\u5927\u5F53\u305F\u308A", tierWeight: 3 }
  ];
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
  var AGE_LADDER = [15, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  var MAX_STAGE = AGE_LADDER.length;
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
  function applyAgingStep(hero, fromAge, toAge) {
    const from = agingMultiplier(fromAge);
    const to = agingMultiplier(toAge);
    const sRatio = to.stats / from.stats;
    const lRatio = to.luck / from.luck;
    const round = (v) => Math.max(1, Math.round(v));
    const nextStats = {
      hp: round(hero.stats.hp * sRatio),
      atk: round(hero.stats.atk * sRatio),
      spd: round(hero.stats.spd * sRatio),
      jmp: round(hero.stats.jmp * sRatio),
      luck: round(hero.stats.luck * lRatio)
    };
    return {
      ...hero,
      age: toAge,
      stats: nextStats,
      abilities: [...hero.abilities],
      grade: computeHeroGrade(nextStats, hero.abilities)
    };
  }
  function stageMonsterScale(stageIndex) {
    const s = Math.max(1, stageIndex) - 1;
    return { hp: 1 + 0.18 * s, speed: 1 + 0.05 * s };
  }
  var DIFFICULTY_SETTINGS = {
    1: { level: 1, jackpotP: 0.1, luckyP: 0.3, deltaMul: 1.3, monsterHpMul: 0.68, monsterDmgMul: 0.85 },
    2: { level: 2, jackpotP: 0.09, luckyP: 0.27, deltaMul: 1.2, monsterHpMul: 0.7, monsterDmgMul: 0.92 },
    3: { level: 3, jackpotP: 0.07, luckyP: 0.22, deltaMul: 1.1, monsterHpMul: 0.71, monsterDmgMul: 1 },
    4: { level: 4, jackpotP: 0.055, luckyP: 0.18, deltaMul: 0.95, monsterHpMul: 1.05, monsterDmgMul: 1.08 },
    5: { level: 5, jackpotP: 0.04, luckyP: 0.13, deltaMul: 0.85, monsterHpMul: 1.2, monsterDmgMul: 1.18 },
    6: { level: 6, jackpotP: 0.025, luckyP: 0.09, deltaMul: 0.75, monsterHpMul: 1.65, monsterDmgMul: 1.38 }
  };
  var DEFAULT_DIFFICULTY = 3;
  function difficultyDef(level) {
    return DIFFICULTY_SETTINGS[Math.min(6, Math.max(1, Math.floor(level) || DEFAULT_DIFFICULTY))];
  }
  function stageForAge(age) {
    const idx = AGE_LADDER.indexOf(age);
    if (idx >= 0) return idx + 1;
    let best = 0;
    for (let i = 0; i < AGE_LADDER.length; i++) {
      if (Math.abs(AGE_LADDER[i] - age) < Math.abs(AGE_LADDER[best] - age)) best = i;
    }
    return best + 1;
  }
  function requiredStatsForAge(age, difficulty = DEFAULT_DIFFICULTY) {
    const def = difficultyDef(difficulty);
    const stage = stageForAge(age);
    const knightHp = 56 * stageMonsterScale(stage).hp * def.monsterHpMul;
    const maxHits = stage >= 5 ? 3 : 4;
    const atk = Math.max(2, Math.ceil((knightHp / maxHits - 14) / 1.2));
    const hits = 5 + Math.ceil(stage / 2);
    const dmgPerHit = 18 * def.monsterDmgMul;
    let hp = 1;
    for (; hp < 1e3; hp++) {
      const pool = 60 + hp * 1.6 + 80;
      const mitigated = Math.max(4, Math.round(dmgPerHit * (1 - Math.min(0.4, hp * 22e-4))));
      if (pool >= hits * mitigated) break;
    }
    return { atk, hp };
  }
  var MONSTER_BASE = {
    slime: { hp: 24, contactDamage: 18, speed: 85, flying: false, score: 100, coins: 1 },
    bat: { hp: 28, contactDamage: 18, speed: 95, flying: true, score: 140, coins: 2 },
    knight: { hp: 56, contactDamage: 18, speed: 75, flying: false, score: 250, coins: 4 }
  };
  function heroHitDamage(atk) {
    return 14 + atk * 1.2;
  }
  function monsterMaxHp(kind, stageIndex, difficulty) {
    return Math.round(
      MONSTER_BASE[kind].hp * stageMonsterScale(stageIndex).hp * difficultyDef(difficulty).monsterHpMul
    );
  }
  var ARENA_MAX_CONCURRENT = 4;
  function stageEnemyPlan(stageIndex) {
    const s = Math.min(MAX_STAGE, Math.max(1, Math.floor(stageIndex) || 1));
    const slimes = 3 + Math.floor(s / 3);
    const bats = Math.floor((s + 1) / 2);
    const knights = 1 + Math.floor((s - 1) / 2);
    const plan = [];
    const pools = [
      ...Array(slimes).fill("slime"),
      ...Array(bats).fill("bat"),
      ...Array(knights).fill("knight")
    ];
    const order = ["knight", "slime", "bat", "slime", "knight", "bat", "slime"];
    let oi = 0;
    while (pools.length > 0) {
      const want = order[oi % order.length];
      oi++;
      const idx = pools.indexOf(want);
      if (idx >= 0) {
        plan.push(pools.splice(idx, 1)[0]);
      } else {
        plan.push(pools.shift());
      }
    }
    return plan;
  }
  function statShares(stats) {
    const total = Math.max(1, stats.atk + stats.spd + stats.hp + stats.jmp);
    return {
      atk: stats.atk / total,
      spd: stats.spd / total,
      hp: stats.hp / total,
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
      scores.melee = 52 + share.atk * 60 + share.hp * 26 + (tough ? 14 : 0) - (lowHp ? 22 : 0);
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
    const total = Math.max(1, stats.atk + stats.spd + stats.hp + stats.jmp + stats.luck);
    return stats.luck / total;
  }
  function shouldRecoverFromStuck(input) {
    return input.enemiesAlive > 0 && !input.busy && input.elapsedSec >= 2.5 && input.movedPx < 6;
  }
  function summarizeBatch(before, after, results) {
    const gained = after.abilities.filter((id) => !before.abilities.includes(id));
    return {
      years: results.length,
      statGains: {
        hp: after.stats.hp - before.stats.hp,
        atk: after.stats.atk - before.stats.atk,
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
        hp: 32,
        atk: 9,
        spd: 10,
        jmp: 10,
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
    const total = stats.hp * 0.6 + stats.atk * 2.1 + stats.spd * 1.9 + stats.jmp * 1.9 + stats.luck * 1.6 + abilities.length * 32;
    if (total >= 340) return "SSR";
    if (total >= 285) return "SS";
    if (total >= 240) return "S";
    if (total >= 200) return "A";
    if (total >= 165) return "B";
    return "C";
  }
  function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }
  var STAT_SYMBOLS = SLOT_SYMBOLS.filter((s) => s.stat !== void 0);
  function rollOneYear(hero, difficulty = DEFAULT_DIFFICULTY) {
    const def = difficultyDef(difficulty);
    const nextAge = Math.min(15, hero.age + 1);
    const luckBonus = Math.min(0.05, hero.stats.luck * 8e-4);
    const r = Math.random();
    let tier = "normal";
    if (r < def.jackpotP + luckBonus * 0.4) {
      tier = "jackpot";
    } else if (r < def.jackpotP + def.luckyP + luckBonus) {
      tier = "lucky";
    }
    const deltas = { hp: 2, atk: 1, spd: 1, jmp: 1, luck: 1 };
    let reels;
    let newAbility;
    if (tier === "jackpot") {
      const crown = SLOT_SYMBOLS.find((s) => s.id === "crown");
      reels = [crown, crown, crown];
      deltas.hp += 14 + Math.floor(Math.random() * 10);
      deltas.atk += 4 + Math.floor(Math.random() * 4);
      deltas.spd += 4 + Math.floor(Math.random() * 4);
      deltas.jmp += 4 + Math.floor(Math.random() * 4);
      deltas.luck += 4 + Math.floor(Math.random() * 4);
      const remaining = Object.keys(ABILITIES).filter(
        (id) => !hero.abilities.includes(id)
      );
      if (remaining.length > 0) {
        const picked = pickRandom(remaining);
        newAbility = ABILITIES[picked];
      } else {
        deltas.hp += 12;
        deltas.atk += 4;
        deltas.spd += 3;
        deltas.jmp += 3;
      }
    } else if (tier === "lucky") {
      const star = SLOT_SYMBOLS.find((s) => s.id === "star");
      const focusSym = pickRandom(STAT_SYMBOLS);
      reels = [star, focusSym, star];
      const focus = focusSym.stat;
      deltas.hp += 9 + Math.floor(Math.random() * 6);
      deltas.atk += 2 + Math.floor(Math.random() * 3);
      deltas.spd += 2 + Math.floor(Math.random() * 3);
      deltas.jmp += 2 + Math.floor(Math.random() * 3);
      deltas.luck += 2 + Math.floor(Math.random() * 3);
      if (focus === "hp") deltas.hp += 12;
      else deltas[focus] += 4;
    } else {
      const s1 = pickRandom(STAT_SYMBOLS);
      const s2 = pickRandom(STAT_SYMBOLS);
      const s3 = pickRandom(STAT_SYMBOLS);
      reels = [s1, s2, s3];
      for (const sym of reels) {
        const k = sym.stat;
        if (k === "hp") deltas.hp += 4 + Math.floor(Math.random() * 4);
        else deltas[k] += 1 + Math.floor(Math.random() * 2);
      }
      if (s1.id === s2.id && s2.id === s3.id && s1.stat) {
        if (s1.stat === "hp") deltas.hp += 8;
        else deltas[s1.stat] += 3;
      }
    }
    if (def.deltaMul !== 1) {
      const scale = (v) => Math.max(1, Math.round(v * def.deltaMul));
      deltas.hp = scale(deltas.hp);
      deltas.atk = scale(deltas.atk);
      deltas.spd = scale(deltas.spd);
      deltas.jmp = scale(deltas.jmp);
      deltas.luck = scale(deltas.luck);
    }
    const nextStats = {
      hp: hero.stats.hp + deltas.hp,
      atk: hero.stats.atk + deltas.atk,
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
      headline = newAbility ? `\u5927\u5F53\u305F\u308A\uFF01\uFF01 \u7279\u6B8A\u80FD\u529B\u300C${newAbility.name}\u300D\u3092\u899A\u9192\uFF01` : `\u5927\u5F53\u305F\u308A\uFF01\uFF01 \u5168\u80FD\u529B\u304C\u5927\u304D\u304F\u6025\u6210\u9577\uFF01`;
    }
    return {
      hero: updatedHero,
      result: {
        age: nextAge,
        tier,
        reels,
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
  var FIXED_STEP_SEC = 1 / 60;
  var ARENA_PLATFORMS = [
    { x: 430, y: 628, scale: 0.56 },
    { x: 1240, y: 628, scale: 0.56 }
  ];
  var ARENA_BOOSTERS = [
    [430, 545],
    [1240, 545]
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
    { sky: 6124715, hills: 4610442, ground: 7176537 },
    // 9 未明
    { sky: 16763299, hills: 15772030, ground: 16111536 }
    // 10 夜明け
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
      this.runtime = {
        hp: 100,
        maxHp: 100,
        coins: 0,
        defeated: 0,
        score: 0,
        progress: 0,
        totalFoes: 0,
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
      // Arena battle state
      this.spawnQueue = [];
      this.totalFoes = 0;
      this.spawnTimer = 0;
      // AI state
      this.aiAction = "approach";
      this.aiTimer = 0;
      // time the current action has been running
      this.decisionTimer = 0;
      this.comboStep = 0;
      this.comboResetTimer = 0;
      this.projectileCd = 0;
      this.dashCd = 0;
      this.chargeCd = 0;
      this.waveCd = 0;
      this.chargePhase = 0;
      // >0 while charging the big move
      this.lungeTimer = 0;
      // >0 during a dash attack
      this.lungeHitSet = /* @__PURE__ */ new Set();
      this.airSlashUsed = false;
      this.stepBackTimer = 0;
      // hit-and-away step after a combo (SPD heroes)
      this.lastHurtAt = -99;
      this.announcedMoves = /* @__PURE__ */ new Set();
      // Unstick safeguard anchors
      this.anchorPos = { x: 0, y: 0 };
      this.anchorTime = 0;
      this.currentMeleeMove = "melee1";
    }
    init(data) {
      const fallbackHero = {
        id: "default_hero",
        name: "\u898B\u7FD2\u3044\u52C7\u8005",
        age: 15,
        stats: { hp: 80, atk: 24, spd: 22, jmp: 22, luck: 16 },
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
      this.callbacks = data?.callbacks ?? {
        onHudUpdate: () => {
        },
        onStageClear: () => {
        },
        onGameOver: () => {
        }
      };
      this.stageIndex = Math.max(1, Math.min(10, data?.stageIndex ?? 1));
      this.autoPlay = data?.autoPlay ?? true;
      this.speedMultiplier = [1, 2, 3].includes(data?.speed ?? 1) ? data?.speed : 1;
      this.inExtraStep = false;
      this.difficulty = Math.min(6, Math.max(1, Math.floor(data?.difficulty ?? 3)));
      const maxHp = Math.round(60 + this.hero.stats.hp * 1.6);
      this.spawnQueue = stageEnemyPlan(this.stageIndex);
      this.totalFoes = this.spawnQueue.length;
      this.runtime = {
        hp: maxHp,
        maxHp,
        coins: 0,
        defeated: 0,
        score: 0,
        progress: 0,
        totalFoes: this.totalFoes,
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
      this.spawnTimer = 0;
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
      this.anchorPos = { x: 220, y: GROUND_Y - 12 };
      this.anchorTime = 0;
    }
    create() {
      ensureMeadowTextures(this);
      this.backdrop = createMeadowBackdrop(this);
      this.physics.world.setBounds(0, 0, ARENA_WIDTH, WORLD_HEIGHT);
      this.physics.world.gravity.y = GRAVITY;
      this.platforms = this.physics.add.staticGroup();
      this.monsters = this.physics.add.group();
      this.coins = this.physics.add.group({ allowGravity: false });
      this.boosters = this.physics.add.group({ allowGravity: false });
      this.bolts = this.physics.add.group({ allowGravity: false });
      this.waves = this.physics.add.group({ allowGravity: false });
      this.hpBars = this.add.graphics().setDepth(40);
      this.buildStage();
      this.createPlayer();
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
      for (const p of ARENA_PLATFORMS) {
        const plat = this.platforms.create(p.x, p.y, "platform_block");
        plat.setScale(p.scale).setDepth(1);
        plat.refreshBody();
        const body = plat.body;
        body.setSize(366 * p.scale, 56 * p.scale);
        body.setOffset(73 * p.scale, 46 * p.scale);
      }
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
      c.play("coin_spin_anim");
      const body = c.body;
      body.setSize(180, 180);
      body.setOffset(38, 38);
      return c;
    }
    spawnMonster(kind, x, y) {
      const tex = kind === "slime" ? "monster_slime_walk" : kind === "bat" ? "monster_bat_fly" : "monster_knight_walk";
      const anim = kind === "slime" ? "slime_walk" : kind === "bat" ? "bat_fly" : "knight_walk";
      const sprite = this.monsters.create(x, y, tex);
      sprite.setDepth(8);
      const body = sprite.body;
      if (kind === "slime") {
        sprite.setOrigin(0.5, 1).setScale(0.28);
        body.setSize(200, 180, false);
        body.setOffset(156, 326);
      } else if (kind === "bat") {
        sprite.setOrigin(0.5, 0.5).setScale(0.32);
        body.setAllowGravity(false);
        body.setSize(180, 150, false);
        body.setOffset(166, 175);
      } else {
        sprite.setOrigin(0.5, 1).setScale(0.33);
        body.setSize(190, 220, false);
        body.setOffset(160, 286);
      }
      sprite.play(anim);
      const scale = stageMonsterScale(this.stageIndex);
      const data = {
        kind,
        hp: monsterMaxHp(kind, this.stageIndex, this.difficulty),
        maxHp: monsterMaxHp(kind, this.stageIndex, this.difficulty),
        speed: Math.round(MONSTER_BASE[kind].speed * scale.speed),
        baseY: y,
        phase: Math.random() * Math.PI * 2,
        rewardScore: MONSTER_BASE[kind].score,
        rewardCoins: MONSTER_BASE[kind].coins,
        hurtTimer: 0,
        swoopTimer: 1.6 + Math.random() * 1.8,
        swooping: 0,
        lastHitBy: "melee1"
      };
      sprite.setData("monster", data);
      spawnConfettiBurst(this, x, y - 30, 6, 20, 1);
    }
    // Age appearance sets (2026-12-05): the hero's look changes with age —
    // 15-30 base, 40-60 '_m', 70-100 '_o'. All sets share the same frame
    // geometry, so sprite size and the physics body never change with age.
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
      this.physics.add.collider(this.monsters, this.platforms);
      this.physics.add.overlap(this.player, this.coins, (_p, cObj) => {
        const coin = cObj;
        if (!coin.active) return;
        coin.destroy();
        audio.playSfx("coin", 0.45);
        this.runtime.coins += 1;
        this.runtime.score += 50;
        this.spawnPopup(coin.x, coin.y - 16, "+50", "#ffe066");
      });
      this.physics.add.overlap(this.player, this.boosters, (_p, bObj) => {
        const booster = bObj;
        if (!booster.active) return;
        booster.destroy();
        audio.playSfx("booster", 0.55);
        this.applyGoldenBooster(booster.x, booster.y);
      });
      this.physics.add.overlap(this.player, this.monsters, (_p, mObj) => {
        const monster = mObj;
        if (!monster.active) return;
        const pBody = this.player.body;
        if (this.lungeTimer > 0 && this.hero.abilities.includes("invincibleDash")) {
          if (!this.lungeHitSet.has(monster)) {
            this.lungeHitSet.add(monster);
            const { dmg } = this.computeDamage(MOVE_FACTOR.dashAttack);
            this.damageMonster(monster, dmg, "dashAttack");
          }
          return;
        }
        const mBody = monster.body;
        if (pBody.velocity.y > 90 && pBody.bottom <= mBody.top + 28) {
          pBody.setVelocityY(-460);
          const { dmg } = this.computeDamage(0.9);
          this.damageMonster(monster, dmg, "stomp");
          return;
        }
        this.hurtPlayer(MONSTER_BASE.slime.contactDamage, monster.x);
      });
      this.physics.add.overlap(this.bolts, this.monsters, (bObj, mObj) => {
        const bolt = bObj;
        const monster = mObj;
        if (!bolt.active || !monster.active) return;
        const { dmg } = this.computeDamage(MOVE_FACTOR.projectile);
        this.damageMonster(monster, dmg, "projectile");
        this.spawnSparks(monster.x, monster.y - 40, 3718648, 4, 130);
        bolt.destroy();
      });
      this.physics.add.overlap(this.bolts, this.platforms, (bObj) => {
        const bolt = bObj;
        if (bolt.active) bolt.destroy();
      });
      this.physics.add.overlap(this.waves, this.monsters, (wObj, mObj) => {
        const wave = wObj;
        const monster = mObj;
        if (!wave.active || !monster.active) return;
        const hitList = wave.getData("hit") || /* @__PURE__ */ new Set();
        if (hitList.has(monster)) return;
        hitList.add(monster);
        wave.setData("hit", hitList);
        const { dmg } = this.computeDamage(MOVE_FACTOR.wave);
        this.damageMonster(monster, dmg, "wave");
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
      const statOrder = ["atk", "spd", "jmp", "hp", "luck"];
      const pick = statOrder[Math.floor(Math.random() * statOrder.length)];
      const labels = {
        hp: "\u4F53\u529B+10 & \u56DE\u5FA9\uFF01",
        atk: "\u653B\u6483\u529B+5\uFF01",
        spd: "\u7D20\u65E9\u3055+5\uFF01",
        jmp: "\u30B8\u30E3\u30F3\u30D7\u529B+5\uFF01",
        luck: "\u904B+6\uFF01"
      };
      if (pick === "hp") {
        this.hero.stats.hp += 10;
        this.runtime.maxHp += 16;
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + 45);
      } else {
        this.hero.stats[pick] += pick === "luck" ? 6 : 5;
        this.runtime.hp = Math.min(this.runtime.maxHp, this.runtime.hp + 20);
      }
      this.runtime.score += 200;
      spawnConfettiBurst(this, x, y, 16, 30, 1);
      this.spawnPopup(x, y - 24, labels[pick], "#ffd84d");
    }
    // Damage roll shared by every move: base formula from the clear-line
    // design, scaled by the move factor, with the luck-based crit roll.
    computeDamage(moveFactor) {
      const base = heroHitDamage(this.hero.stats.atk) * moveFactor;
      const critRate = 0.08 + this.hero.stats.luck * 7e-3 + (this.hero.abilities.includes("critical") ? 0.28 : 0);
      const crit = Math.random() < critRate;
      return { dmg: Math.round(crit ? base * 1.95 : base), crit };
    }
    damageMonster(monster, dmg, move) {
      const data = monster.getData("monster");
      if (!data || !monster.active) return;
      data.hp -= dmg;
      data.hurtTimer = 0.16;
      data.lastHitBy = move;
      monster.setTint(16777215).setTintMode(phaser_shim_default.TintModes.FILL);
      const tier = dmg >= 55 ? 2 : dmg >= 30 ? 1 : 0;
      this.spawnPopup(
        monster.x,
        monster.y - 54,
        tier >= 1 ? `${dmg}\uFF01` : `${dmg}`,
        tier === 2 ? "#ffbe0b" : tier === 1 ? "#ffe066" : "#ffffff",
        tier === 2 ? "26px" : "20px"
      );
      this.spawnSparks(monster.x, monster.y - 40, MOVE_TINT[move === "stomp" ? "melee1" : move], 3 + tier * 3, 120 + tier * 70);
      const knockDir = monster.x >= this.player.x ? 1 : -1;
      const mBody = monster.body;
      if (data.kind !== "bat") mBody.setVelocityX(knockDir * (move === "charged" ? 300 : 150));
      if (data.hp <= 0) {
        this.killMonster(monster, data, move);
      } else {
        audio.playSfx("attack", 0.45);
      }
    }
    killMonster(monster, data, move) {
      audio.playSfx("enemy_pop", 0.6);
      const x = monster.x;
      const y = monster.y - 32;
      if (move === "charged") {
        spawnConfettiBurst(this, x, y, 26, 35, 1);
        this.spawnSparks(x, y, 16436245, 10, 260);
        this.cameras.main.shake(140, 7e-3);
      } else if (move === "projectile" || move === "wave") {
        this.spawnSparks(x, y, MOVE_TINT[move], 12, 240);
        this.spawnRing(x, y, MOVE_TINT[move]);
      } else if (move === "dashAttack") {
        this.spawnStreaks(x, y, this.facing);
        spawnConfettiBurst(this, x, y, 10, 35, 1);
      } else {
        spawnConfettiBurst(this, x, y, data.kind === "knight" ? 30 : 18, 35, 1);
      }
      this.spawnPopup(x, monster.y - 76, "\u6483\u7834\uFF01", "#70e000");
      this.runtime.defeated += 1;
      this.runtime.score += data.rewardScore;
      this.runtime.progress = this.totalFoes > 0 ? this.runtime.defeated / this.totalFoes : 0;
      const bonusCoins = data.rewardCoins + (Math.random() < this.hero.stats.luck * 0.01 ? 1 : 0);
      for (let i = 0; i < bonusCoins; i++) {
        const c = this.spawnCoin(x + phaser_shim_default.Math.Between(-24, 24), monster.y - 30 - i * 10);
        this.tweens.add({ targets: c, y: c.y - 26, duration: 240, yoyo: true, ease: "Quad.easeOut" });
      }
      monster.destroy();
      if (this.runtime.defeated >= this.totalFoes && !this.finished) {
        this.triggerBattleClear();
      }
    }
    hurtPlayer(damage, sourceX) {
      if (this.invulnTimer > 0 || this.finished) return;
      if (this.lungeTimer > 0 && this.hero.abilities.includes("invincibleDash")) return;
      const mitigation = Math.min(0.4, this.hero.stats.hp * 22e-4);
      const scaled = damage * difficultyDef(this.difficulty).monsterDmgMul;
      const finalDmg = Math.max(4, Math.round(scaled * (1 - mitigation)));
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
        this.finished = true;
        pBody.setVelocity(0, -260);
        this.callbacks.onGameOver({ ...this.runtime }, this.hero);
      }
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
    livingMonsters() {
      return this.monsters.getChildren().filter((m) => m.active);
    }
    pickTarget() {
      let best = null;
      let bestCost = Infinity;
      for (const m of this.livingMonsters()) {
        const d = m.getData("monster");
        const cost = Math.abs(m.x - this.player.x) + Math.abs(m.y - this.player.y) * 0.55 + (d.kind === "bat" ? 70 : 0) - (d.hp < d.maxHp ? 40 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = m;
        }
      }
      return best;
    }
    buildPercept(target) {
      const d = target.getData("monster");
      const alive = this.livingMonsters();
      const near = alive.filter(
        (m) => Math.abs(m.x - this.player.x) < 160 && Math.abs(m.y - this.player.y) < 140
      ).length;
      const pBody = this.player.body;
      return {
        stats: { ...this.hero.stats },
        hpFrac: this.runtime.hp / Math.max(1, this.runtime.maxHp),
        abilities: [...this.hero.abilities],
        onGround: pBody.blocked.down || pBody.touching.down,
        targetKind: d.kind,
        targetDistX: Math.abs(target.x - this.player.x),
        targetDistY: target.y - this.player.y,
        targetHpFrac: d.hp / Math.max(1, d.maxHp),
        targetMaxHp: d.maxHp,
        targetSpeed: d.speed,
        enemiesNear: near,
        enemiesAlive: alive.length,
        enemiesRemaining: alive.length + this.spawnQueue.length,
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
    // Execute the currently chosen AI action for one frame. Movement is
    // velocity-based; attacks fire through the shared move executors.
    executeAiAction(dt, target) {
      const body = this.player.body;
      const onGround = body.blocked.down || body.touching.down;
      const maxRun = this.maxRunSpeed();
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
      if (!target) {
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
          if (this.projectileCd <= 0 && distX > 150) this.fireProjectile(target);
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
          if (this.projectileCd <= 0 && distX >= 130) this.fireProjectile(target);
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
            const nearTarget = distX < 130 && Math.abs(target.y - (this.player.y - 60)) < 130;
            if (nearTarget && !this.airSlashUsed) {
              this.airSlashUsed = true;
              this.performAirSlash();
            }
          }
          break;
        }
        case "dashAttack": {
          if (this.dashCd <= 0 && distX > 100) {
            this.startDashAttack(target);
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
              const remaining = this.livingMonsters().length + this.spawnQueue.length;
              if (remaining <= 1) this.announceMove("charged", "\u6E9C\u3081\u65AC\u308A\uFF01", "#facc15");
            }
          }
          break;
        }
        case "wave": {
          if (distX > 540) body.setVelocityX(Math.sign(dx) * maxRun);
          else body.setVelocityX(0);
          if (this.waveCd <= 0 && distX <= 540) this.fireWave(target);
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
          if (onGround && bestB.y < GROUND_Y - 90 && Math.abs(bdx) < 90 && this.player.y > bestB.y + 60) {
            body.setVelocityY(this.jumpVelocity());
            this.jumpsUsed = 1;
            audio.playSfx("jump", 0.35);
          }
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
      this.player.play(`hero_attack${this.ageSuffix()}`, true);
      this.spawnSlashArc(this.player.x + this.facing * 56, this.player.y - 52, 1.05, MOVE_TINT.jumpAttack);
      this.currentMeleeMove = "jumpAttack";
      const body = this.player.body;
      if (body.velocity.y > 60) body.setVelocityY(40);
    }
    startDashAttack(target) {
      this.faceToward(target.x);
      this.lungeTimer = 0.22;
      this.dashCd = 2.2;
      this.lungeHitSet.clear();
      audio.playSfx("dash", 0.55);
      if (this.hero.abilities.includes("invincibleDash")) {
        this.invulnTimer = Math.max(this.invulnTimer, 0.3);
        const remaining = this.livingMonsters().length + this.spawnQueue.length;
        if (remaining <= 1) this.announceMove("dash", "\u7121\u6575\u30C0\u30C3\u30B7\u30E5\uFF01", "#fb7185");
      }
    }
    releaseCharged() {
      audio.playSfx("attack", 0.8);
      this.attackTimer = 0.4;
      this.attackHitSet.clear();
      this.player.setTexture(`hero_teen_attack${this.ageSuffix()}`);
      this.player.play(`hero_attack${this.ageSuffix()}`, true);
      this.spawnSlashArc(this.player.x + this.facing * 95, this.player.y - 55, 2.3, MOVE_TINT.charged);
      this.cameras.main.shake(200, 9e-3);
      const flash = this.add.rectangle(this.player.x, this.player.y - 60, 420, 300, 16777215, 0.32).setDepth(57);
      this.tweens.add({ targets: flash, alpha: 0, duration: 220, onComplete: () => flash.destroy() });
      for (const m of this.livingMonsters()) {
        const dx = (m.x - this.player.x) * this.facing;
        if (dx > -30 && dx < 215 && Math.abs(m.y - this.player.y) < 150) {
          const { dmg } = this.computeDamage(MOVE_FACTOR.charged);
          this.damageMonster(m, dmg, "charged");
        }
      }
    }
    fireProjectile(target) {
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
      const tx = target.x;
      const ty = target.y - (MONSTER_BASE[target.getData("monster").kind].flying ? 0 : 40);
      const ang = Math.atan2(ty - bolt.y, tx - bolt.x);
      const speed = 740;
      bBody.setVelocity(Math.cos(ang) * speed, Math.sin(ang) * speed);
      bolt.setData("trail", 0);
      this.time.delayedCall(1400, () => {
        if (bolt.active) bolt.destroy();
      });
    }
    fireWave(target) {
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
      wave.setData("hit", /* @__PURE__ */ new Set());
      const remaining = this.livingMonsters().length + this.spawnQueue.length;
      if (remaining <= 1) this.announceMove("wave", "\u8CAB\u901A\u30BD\u30FC\u30C9\u6CE2\uFF01", "#facc15");
      this.time.delayedCall(700, () => {
        if (wave.active) wave.destroy();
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
    // Speed control (1x/2x/3x). Extra speed is extra FIXED 1/60s simulation
    // steps per frame — never a larger dt — so speedup cannot cause
    // tunneling, missed collisions, or timer drift.
    setSpeed(m) {
      this.speedMultiplier = [1, 2, 3].includes(m) ? m : 1;
      this.runtime.speed = this.speedMultiplier;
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
      if (this.finished || this.paused) return;
      if (!this.inExtraStep && this.speedMultiplier > 1) {
        this.inExtraStep = true;
        try {
          for (let i = 1; i < this.speedMultiplier; i++) {
            this.stepSim(FIXED_STEP_SEC);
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
      if (this.spawnQueue.length > 0) {
        this.spawnTimer -= dt;
        if (this.livingMonsters().length < ARENA_MAX_CONCURRENT && this.spawnTimer <= 0) {
          this.spawnTimer = 0.7;
          const kind = this.spawnQueue.shift();
          const side = Math.random() < 0.5 ? 0 : 1;
          const sx = phaser_shim_default.Math.Clamp(
            this.player.x + (side === 0 ? -1 : 1) * phaser_shim_default.Math.Between(430, 620),
            90,
            ARENA_WIDTH - 90
          );
          const sy = kind === "bat" ? phaser_shim_default.Math.Between(360, 500) : GROUND_Y;
          this.spawnMonster(kind, sx, sy);
        }
      }
      const target = this.pickTarget();
      if (this.autoPlay) {
        this.decisionTimer -= dt;
        if (this.decisionTimer <= 0 || !target) {
          this.decisionTimer = 0.16;
          if (target) {
            this.aiAction = decideAction(this.buildPercept(target));
            this.aiTimer = 0;
          }
        }
        this.aiTimer += dt;
        if (this.aiTimer > 2.6) this.decisionTimer = 0;
        this.executeAiAction(dt, target);
      } else {
        this.executeManual(dt);
      }
      if (this.attackTimer > 0.04 && this.attackTimer < 0.34) {
        const hitX = this.player.x + this.facing * 62;
        const hitY = this.player.y - 46;
        const move = this.currentMeleeMove;
        for (const m of this.livingMonsters()) {
          if (this.attackHitSet.has(m)) continue;
          if (Math.abs(m.x - hitX) <= 86 && Math.abs(m.y - 30 - hitY) <= 78) {
            this.attackHitSet.add(m);
            const { dmg } = this.computeDamage(MOVE_FACTOR[move]);
            this.damageMonster(m, dmg, move);
          }
        }
      }
      if (this.lungeTimer > 0 && !this.hero.abilities.includes("invincibleDash")) {
        for (const m of this.livingMonsters()) {
          if (this.lungeHitSet.has(m)) continue;
          if (Math.abs(m.x - this.player.x) < 95 && Math.abs(m.y - this.player.y) < 110) {
            this.lungeHitSet.add(m);
            const { dmg } = this.computeDamage(MOVE_FACTOR.dashAttack);
            this.damageMonster(m, dmg, "dashAttack");
            this.spawnSlashArc(this.player.x + this.facing * 55, this.player.y - 52, 1.1, MOVE_TINT.dashAttack);
          }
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
          this.player.anims.timeScale = phaser_shim_default.Math.Clamp(Math.abs(body.velocity.x) / 260, 0.7, 1.5);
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
        enemiesAlive: this.livingMonsters().length,
        busy: this.chargePhase > 0 || this.lungeTimer > 0
      })) {
        this.player.setPosition(ARENA_WIDTH / 2, GROUND_Y - 12);
        body.setVelocity(0, 0);
        this.invulnTimer = Math.max(this.invulnTimer, 0.6);
        this.anchorPos = { x: this.player.x, y: this.player.y };
        this.anchorTime = this.runtime.timeSec;
      }
      for (const m of this.livingMonsters()) {
        const d = m.getData("monster");
        const mBody = m.body;
        if (d.hurtTimer > 0) {
          d.hurtTimer -= dt;
          if (d.hurtTimer <= 0) m.clearTint().setTintMode(phaser_shim_default.TintModes.MULTIPLY);
        }
        if (d.kind === "bat") {
          d.swoopTimer -= dt;
          if (d.swooping > 0) {
            d.swooping -= dt;
          } else if (d.swoopTimer <= 0) {
            d.swooping = 0.55;
            d.swoopTimer = 2.4 + Math.random() * 1.4;
            const ang = Math.atan2(this.player.y - 60 - m.y, this.player.x - m.x);
            mBody.setVelocity(Math.cos(ang) * d.speed * 2.2, Math.sin(ang) * d.speed * 2.2);
          } else {
            const hoverX = this.player.x + Math.sin(this.runtime.timeSec * 0.9 + d.phase) * 150;
            const hoverY = this.player.y - 165 + Math.sin(this.runtime.timeSec * 3.1 + d.phase) * 26;
            const vx = phaser_shim_default.Math.Clamp((hoverX - m.x) * 2.2, -d.speed * 1.4, d.speed * 1.4);
            const vy = phaser_shim_default.Math.Clamp((hoverY - m.y) * 2.6, -130, 130);
            mBody.setVelocity(vx, vy);
          }
          m.setFlipX(mBody.velocity.x < 0);
        } else {
          const dx = this.player.x - m.x;
          if (Math.abs(dx) > 52) {
            mBody.setVelocityX(Math.sign(dx) * d.speed);
            m.setFlipX(dx < 0);
          } else {
            mBody.setVelocityX(0);
          }
        }
      }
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
      for (const m of this.livingMonsters()) {
        const d = m.getData("monster");
        if (d.hp >= d.maxHp) continue;
        const w = 54;
        const x = m.x - w / 2;
        const y = m.body.top - 12;
        this.hpBars.fillStyle(1976635, 0.75);
        this.hpBars.fillRect(x - 1, y - 1, w + 2, 7);
        this.hpBars.fillStyle(d.hp / d.maxHp > 0.35 ? 4906624 : 15680580, 1);
        this.hpBars.fillRect(x, y, w * Math.max(0, d.hp / d.maxHp), 5);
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
  };

  // src/ui/GameUI.ts
  var GameUI = class {
    constructor(root, cb) {
      this.screen = "title";
      this.hero = null;
      this.lastRoll = null;
      this.spinning = false;
      this.autoSpinning = false;
      this.reelDisplay = [
        SLOT_SYMBOLS[0],
        SLOT_SYMBOLS[1],
        SLOT_SYMBOLS[2]
      ];
      this.reelTimer = null;
      this.savedHeroes = [];
      this.records = { bestScore: 0, clears: 0, totalRebirths: 0 };
      this.actionState = null;
      this.paused = false;
      this.muted = false;
      this.modal = "none";
      this.draftName = "";
      this.toastText = "";
      this.toastTimer = null;
      this.frontierStage = 0;
      this.currentStage = 1;
      this.nextAge = 15;
      this.legendClear = false;
      this.difficulty = 3;
      this.batchSummary = null;
      this.lastHudKey = "";
      this.root = root;
      this.cb = cb;
    }
    setState(partial) {
      if (partial.screen !== void 0) this.screen = partial.screen;
      if (partial.hero !== void 0) this.hero = partial.hero;
      if (partial.lastRoll !== void 0) this.lastRoll = partial.lastRoll;
      if (partial.spinning !== void 0) this.spinning = partial.spinning;
      if (partial.autoSpinning !== void 0) this.autoSpinning = partial.autoSpinning;
      if (partial.savedHeroes !== void 0) this.savedHeroes = partial.savedHeroes;
      if (partial.records !== void 0) this.records = partial.records;
      if (partial.actionState !== void 0) this.actionState = partial.actionState;
      if (partial.paused !== void 0) this.paused = partial.paused;
      if (partial.muted !== void 0) this.muted = partial.muted;
      if (partial.frontierStage !== void 0) this.frontierStage = partial.frontierStage;
      if (partial.currentStage !== void 0) this.currentStage = partial.currentStage;
      if (partial.nextAge !== void 0) this.nextAge = partial.nextAge;
      if (partial.legendClear !== void 0) this.legendClear = partial.legendClear;
      if (partial.difficulty !== void 0) this.difficulty = partial.difficulty;
      if (partial.batchSummary !== void 0) this.batchSummary = partial.batchSummary;
      if (partial.modal !== void 0) {
        this.modal = partial.modal;
        if (this.modal === "saveHero" && this.hero) {
          this.draftName = this.hero.name;
        }
      }
      if (this.lastRoll && !this.spinning) {
        this.reelDisplay = this.lastRoll.reels;
      }
      this.manageReelAnim();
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
    }
    // In-place update of the action HUD's dynamic fields. Returns false if
    // the HUD DOM is not present (caller then falls back to a full render).
    patchActionHud() {
      const st = this.actionState;
      if (!st) return false;
      const hpFill = document.getElementById("hud-hp-fill");
      const hpText = document.getElementById("hud-hp-text");
      const progFill = document.getElementById("hud-prog-fill");
      const progText = document.getElementById("hud-prog-text");
      const coins = document.getElementById("hud-coins");
      const score = document.getElementById("hud-score");
      if (!hpFill || !hpText || !progFill || !progText || !coins || !score) return false;
      const hpPct = Math.max(0, Math.min(100, Math.round(st.hp / Math.max(1, st.maxHp) * 100)));
      hpFill.style.width = `${hpPct}%`;
      hpText.textContent = `HP ${st.hp} / ${st.maxHp}`;
      const progPct = Math.round(st.progress * 100);
      progFill.style.width = `${progPct}%`;
      progText.textContent = st.totalFoes ? `\u6483\u7834 ${st.defeated} / ${st.totalFoes}\u4F53` : `\u6483\u7834 ${st.defeated}\u4F53`;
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
    manageReelAnim() {
      if (this.spinning && this.reelTimer === null) {
        this.reelTimer = window.setInterval(() => {
          this.reelDisplay = [
            SLOT_SYMBOLS[Math.floor(Math.random() * SLOT_SYMBOLS.length)],
            SLOT_SYMBOLS[Math.floor(Math.random() * SLOT_SYMBOLS.length)],
            SLOT_SYMBOLS[Math.floor(Math.random() * SLOT_SYMBOLS.length)]
          ];
          this.updateReelDomOnly();
        }, 65);
      } else if (!this.spinning && this.reelTimer !== null) {
        window.clearInterval(this.reelTimer);
        this.reelTimer = null;
      }
    }
    updateReelDomOnly() {
      const slots = this.root.querySelectorAll(".slot-reel");
      if (slots.length !== 3) return;
      this.reelDisplay.forEach((sym, i) => {
        const iconEl = slots[i].querySelector(".reel-icon");
        const labelEl = slots[i].querySelector(".reel-label");
        if (iconEl) iconEl.textContent = sym.icon;
        if (labelEl) labelEl.textContent = sym.label;
      });
    }
    render() {
      let html = "";
      if (this.screen === "title") {
        html = this.renderTitle();
      } else if (this.screen === "raising") {
        html = this.renderRaising();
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
             <span class="story-badge" style="font-size:13px;background:linear-gradient(180deg,#e0f2fe,#7dd3fc);">\u5230\u9054\u30B9\u30C6\u30FC\u30B8 ${this.frontierStage} / 10</span>
             <span class="story-badge" style="font-size:13px;">\u6B21\u306E\u51FA\u6483\u306F\u30B9\u30C6\u30FC\u30B8 ${Math.min(this.frontierStage + 1, 10)} \u304B\u3089</span>
           </div>` : "";
      const diffBtn = (level) => `
      <button class="btn-game btn-sm btn-difficulty interactive" data-difficulty="${level}" style="padding:5px 10px;font-size:13px;${this.difficulty === level ? "background:linear-gradient(180deg,#ffd84d,#f59e0b);color:#4b2b14;" : "background:linear-gradient(180deg,#94a3b8,#64748b);"}">\u8A2D\u5B9A${level}</button>`;
      const line100 = requiredStatsForAge(100, this.difficulty);
      const difficultyHtml = `
      <div style="margin-top:12px;border-top:2px dashed #d6b88d;padding-top:10px;">
        <div style="font-size:13px;font-weight:900;color:#5c371c;margin-bottom:6px;">\u96E3\u6613\u5EA6\uFF08\u30B9\u30ED\u30C3\u30C8\u306E\u51FA\u3084\u3059\u3055\uFF09</div>
        <div style="display:flex;gap:5px;justify-content:center;flex-wrap:wrap;">
          ${[1, 2, 3, 4, 5, 6].map(diffBtn).join("")}
        </div>
        <div style="margin-top:6px;font-size:11.5px;font-weight:700;color:#7d4822;line-height:1.5;">
          \u73FE\u5728\u306F\u8A2D\u5B9A${this.difficulty}\uFF1A\u5927\u5F53\u305F\u308A\u7D04${Math.round(DIFFICULTY_SETTINGS[this.difficulty].jackpotP * 100)}% / \u5E74\u3002
          100\u6B73\u30B9\u30C6\u30FC\u30B8\u306E\u76EE\u5B89\u30E9\u30A4\u30F3\u306F \u653B\u6483${line100.atk}\u30FB\u4F53\u529B${line100.hp}\uFF08\u8001\u5316\u5F8C\u306E\u80FD\u529B\u3067\u5224\u5B9A\uFF09
        </div>
      </div>`;
      return `
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button id="btn-credits" class="btn-game btn-slate btn-sm">\u30AF\u30EC\u30B8\u30C3\u30C8</button>
        <button id="btn-mute" class="btn-game btn-slate btn-sm">${this.muted ? "\u97F3\u30AA\u30D5" : "\u97F3\u30AA\u30F3"}</button>
      </div>
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;padding-bottom:12px;">
        <div class="story-panel" style="padding:clamp(14px,3vh,22px) clamp(16px,4vw,26px);max-width:540px;width:100%;text-align:center;">
          <div class="story-badge" style="font-size:13px;margin-bottom:6px;">\u80B2\u6210 \xD7 2D\u30A2\u30AF\u30B7\u30E7\u30F3</div>
          <h1 style="margin:2px 0 6px;font-size:clamp(24px,4.8vw,38px);line-height:1.15;color:#d62839;text-shadow:0 3px 0 #ffd166;">
            \u904B\u547D\u30B9\u30ED\u30C3\u30C8\u82F1\u96C4\u4F1D
          </h1>
          <p style="margin:0 0 10px;font-size:clamp(13px,2.2vw,15px);font-weight:700;line-height:1.45;color:#5c371c;">
            \u751F\u307E\u308C\u305F\u77AC\u9593\u306E<b>1\u6B73</b>\u304B\u3089<b>15\u6B73</b>\u307E\u3067\u6BCE\u5E74\u30B9\u30ED\u30C3\u30C8\u3067\u80FD\u529B\u30AC\u30C1\u30E3\u3002<br/>
            \u5927\u5F53\u305F\u308A\u3067\u7279\u6B8A\u80FD\u529B\u3092\u899A\u9192\u3057\u3001\u80B2\u3066\u305F\u82F1\u96C4\u3067\u30B9\u30C6\u30FC\u30B8\u3092\u99C6\u3051\u629C\u3051\u3088\u3046\u3002<br/>
            \u30A2\u30AF\u30B7\u30E7\u30F3\u306F<b>\u30AA\u30FC\u30C8\u9032\u884C</b>\u3002\u82F1\u96C4\u306F\u6B73\u3092\u91CD\u306D\u308B\u3054\u3068\u306B\u8870\u3048\u3066\u3044\u304F\u2014\u2014<br/>
            100\u6B73\u306E\u9650\u754C\u307E\u3067\u3001\u3069\u3053\u307E\u3067\u9032\u3081\u308B\u304B\u898B\u5C4A\u3051\u3088\u3046\u3002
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
          ${difficultyHtml}
          <div style="margin-top:10px;font-size:12px;font-weight:700;color:#7d4822;">
            \u30A2\u30AF\u30B7\u30E7\u30F3\u306F\u30AA\u30FC\u30C8\u9032\u884C\uFF08\u64CD\u4F5C\u4E0D\u8981\uFF09\u3002\u500D\u901F\u306F 1 / 2 / 3 \u30AD\u30FC\u3067\u3082\u5207\u308A\u66FF\u3048\u3089\u308C\u307E\u3059
          </div>
        </div>
      </div>
      <div></div>
    `;
    }
    renderRaising() {
      const h = this.hero;
      if (!h) return "";
      const isDone = h.age >= 15;
      const stageName = h.age <= 5 ? "\u4E73\u5150\u671F" : h.age <= 10 ? "\u5C11\u5E74\u671F" : isDone ? "\u82F1\u96C4\u30FB15\u6B73" : "\u9752\u5E74\u671F";
      const bannerClass = this.lastRoll?.tier === "jackpot" ? "background:linear-gradient(90deg,#ffd84d,#ff9f1c);color:#4b2b14;" : this.lastRoll?.tier === "lucky" ? "background:linear-gradient(90deg,#fde047,#a3e635);color:#4b2b14;" : "background:#fff3d6;color:#5c371c;";
      const bannerText = this.spinning ? "\u904B\u547D\u306E\u30B9\u30ED\u30C3\u30C8\u56DE\u8EE2\u4E2D\u2026" : this.lastRoll ? this.lastRoll.headline : "\u82F1\u96C4\u304C\u8A95\u751F\u3057\u305F\u3002\u30B9\u30ED\u30C3\u30C8\u3092\u56DE\u3057\u30661\u6B73\u305A\u3064\u6210\u9577\u3057\u3088\u3046";
      const gradeColor = h.grade === "SSR" ? "#ff4d6d" : h.grade === "SS" ? "#f59e0b" : h.grade === "S" ? "#8b5cf6" : h.grade === "A" ? "#2563eb" : "#16a34a";
      const deltas = this.lastRoll && !this.spinning ? this.lastRoll.statDeltas : null;
      const statBar = (key, label, color, maxRef) => {
        const val = h.stats[key];
        const pct = Math.min(100, Math.round(val / maxRef * 100));
        const d = deltas ? deltas[key] : 0;
        const dBadge = d > 0 ? `<span style="color:#d62839;font-size:11px;margin-left:3px;">+${d}</span>` : "";
        return `
        <div class="stat-row">
          <span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${color};margin-right:4px;"></span>${label}</span>
          <div class="stat-track">
            <div class="stat-fill" style="width:${pct}%;background:${color};"></div>
          </div>
          <span style="text-align:right;">${val}${dBadge}</span>
        </div>`;
      };
      const abilityHtml = h.abilities.length > 0 ? h.abilities.map((id) => {
        const ab = ABILITIES[id];
        return `<span class="ability-chip" title="${this.esc(ab.shortDesc)}">${this.esc(ab.name)}</span>`;
      }).join("") : '<span style="font-size:12px;color:#8c6239;font-weight:700;">\u307E\u3060\u306A\u3057\uFF08\u5927\u5F53\u305F\u308A\u3067\u7FD2\u5F97\uFF09</span>';
      const bs = this.batchSummary;
      const batchHtml = bs && isDone ? `<div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:12px;padding:7px 10px;margin-top:8px;font-size:12.5px;font-weight:800;color:#5c371c;line-height:1.55;">
             <span style="color:#d62839;">15\u6B73\u307E\u3067\u306E\u6210\u9577\u307E\u3068\u3081\uFF08${bs.years}\u5E74\u5206\uFF09</span><br/>
             \u4F53\u529B +${bs.statGains.hp} / \u653B\u6483 +${bs.statGains.atk} / \u7D20\u65E9\u3055 +${bs.statGains.spd} / \u30B8\u30E3\u30F3\u30D7 +${bs.statGains.jmp} / \u904B +${bs.statGains.luck}<br/>
             \u5F53\u305F\u308A ${bs.luckyCount}\u56DE \u30FB \u5927\u5F53\u305F\u308A ${bs.jackpotCount}\u56DE${bs.abilitiesGained.length > 0 ? ` \u30FB \u899A\u9192\uFF1A ${bs.abilitiesGained.map((id) => this.esc(ABILITIES[id].name)).join("\u3001")}` : ""}
           </div>` : "";
      const controlsHtml = isDone ? `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button id="btn-go-action" class="btn-game btn-green" style="grid-column:1 / -1;font-size:17px;padding:10px;">
            \u30A2\u30AF\u30B7\u30E7\u30F3\u3078\u51FA\u6483
          </button>
          <button id="btn-save-hero" class="btn-game btn-gold" style="font-size:13.5px;">
            \u3053\u306E\u82F1\u96C4\u3092\u30BB\u30FC\u30D6
          </button>
          <button id="btn-rebirth" class="btn-game btn-purple" style="font-size:13.5px;">
            \u751F\u307E\u308C\u76F4\u3059\uFF08\u30EA\u30BB\u30DE\u30E9\uFF09
          </button>
        </div>
        ${batchHtml}` : `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button id="btn-spin" class="btn-game btn-primary" style="grid-column:1 / -1;font-size:17px;padding:10px;" ${this.spinning || this.autoSpinning ? "disabled" : ""}>
            \u30B9\u30ED\u30C3\u30C8\u3092\u56DE\u3059\uFF08\u6B21: ${h.age + 1}\u6B73\uFF09
          </button>
          <button id="btn-autospin" class="btn-game btn-gold btn-sm" ${this.spinning || this.autoSpinning ? "disabled" : ""}>
            \u9AD8\u901F\u80B2\u6210
          </button>
          <button id="btn-skip15" class="btn-game btn-blue btn-sm" ${this.spinning || this.autoSpinning ? "disabled" : ""}>
            \u4E00\u6C17\u306B15\u6B73
          </button>
          <button id="btn-rebirth" class="btn-game btn-purple btn-sm" style="grid-column:1 / -1;" ${this.spinning ? "disabled" : ""}>
            \u751F\u307E\u308C\u76F4\u3059\uFF08\u30EA\u30BB\u30DE\u30E9\uFF09
          </button>
        </div>`;
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="story-badge" style="font-size:14px;">${h.age}\u6B73 / 15\u6B73\uFF08${stageName}\uFF09</span>
          <span class="story-badge" style="font-size:12.5px;background:linear-gradient(180deg,#e0f2fe,#7dd3fc);">\u8EE2\u751F ${h.rebirths}\u56DE</span>
          <span class="story-badge" style="font-size:12.5px;background:linear-gradient(180deg,#e0f2fe,#7dd3fc);">\u96E3\u6613\u5EA6 \u8A2D\u5B9A${this.difficulty}</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="btn-open-saves" class="btn-game btn-blue btn-sm">\u4FDD\u5B58\u6E08\u307F(${this.savedHeroes.length})</button>
          <button id="btn-mute" class="btn-game btn-slate btn-sm">${this.muted ? "\u97F3\u30AA\u30D5" : "\u97F3\u30AA\u30F3"}</button>
          <button id="btn-title" class="btn-game btn-slate btn-sm">\u30BF\u30A4\u30C8\u30EB</button>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:flex-end;flex:1;padding:4px 0;">
        <div class="raising-grid" style="display:grid;grid-template-columns:minmax(265px,360px) minmax(255px,330px);gap:10px;width:min(710px,100%);align-items:start;">
          <!-- Slot Machine -->
          <div class="slot-cabinet">
            <div style="text-align:center;color:#fff8e7;font-weight:900;font-size:15px;text-shadow:0 2px 0 #4b2b14;margin-bottom:6px;">
              \u904B\u547D\u306E\u6210\u9577\u30B9\u30ED\u30C3\u30C8
            </div>
            <div class="slot-reels-row">
              ${this.reelDisplay.map(
        (sym) => `
                  <div class="slot-reel ${this.spinning ? "spinning" : ""} ${!this.spinning && this.lastRoll?.tier === "jackpot" ? "jackpot-glow" : ""}">
                    <div class="reel-icon">${sym.icon}</div>
                    <div class="reel-label">${sym.label}</div>
                  </div>`
      ).join("")}
            </div>
            <div style="${bannerClass}border:3px solid #4b2b14;border-radius:12px;padding:6px 10px;margin:8px 0;font-size:12.5px;font-weight:800;text-align:center;min-height:34px;display:flex;align-items:center;justify-content:center;">
              ${this.esc(bannerText)}
            </div>
            ${controlsHtml}
          </div>

          <!-- Hero Status Card -->
          <div class="story-panel" style="padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div>
                <div style="font-size:11px;font-weight:800;color:#8c6239;">\u80B2\u6210\u4E2D\u306E\u82F1\u96C4</div>
                <div style="font-size:16px;font-weight:900;color:#4b2b14;">${this.esc(h.name)}</div>
              </div>
              <div style="background:${gradeColor};color:#fff;border:3px solid #4b2b14;border-radius:12px;padding:3px 10px;font-weight:900;font-size:15px;box-shadow:0 3px 0 #4b2b14;">
                \u30E9\u30F3\u30AF ${h.grade}
              </div>
            </div>

            <div style="display:flex;flex-direction:column;gap:5px;">
              ${statBar("hp", "\u4F53\u529B", "#ef4444", 180)}
              ${statBar("atk", "\u653B\u6483", "#f97316", 65)}
              ${statBar("spd", "\u7D20\u65E9\u3055", "#3b82f6", 65)}
              ${statBar("jmp", "\u30B8\u30E3\u30F3\u30D7", "#22c55e", 65)}
              ${statBar("luck", "\u904B", "#a855f7", 65)}
            </div>

            <div style="border-top:2px dashed #d6b88d;padding-top:6px;">
              <div style="font-size:12px;font-weight:800;margin-bottom:5px;color:#5c371c;">\u7279\u6B8A\u80FD\u529B</div>
              <div style="display:flex;flex-wrap:wrap;gap:5px;">
                ${abilityHtml}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="raising-hint" style="display:flex;justify-content:flex-start;">
        <span class="story-badge" style="font-size:11.5px;background:rgba(255,248,231,0.95);padding:3px 10px;">
          Space\u30AD\u30FC\u3067\u3082\u56DE\u8EE2\u3067\u304D\u307E\u3059\u3002\u6C17\u306B\u5165\u3089\u306A\u3051\u308C\u3070\u4F55\u5EA6\u3067\u3082\u30EA\u30BB\u30DE\u30E9\u3067\u304D\u307E\u3059
        </span>
      </div>
    `;
    }
    renderActionHud() {
      const h = this.hero;
      const st = this.actionState;
      if (!h || !st) return "";
      const hpPct = Math.max(0, Math.min(100, Math.round(st.hp / Math.max(1, st.maxHp) * 100)));
      const progPct = Math.round(st.progress * 100);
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
        <!-- Top Left: Hero HP & Stats -->
        <div class="story-panel" style="padding:8px 12px;min-width:210px;max-width:280px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:900;">
            <span>${this.esc(h.name)}</span>
            <span style="color:#d62839;">${h.grade}</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;color:#5c371c;">
            <span>\u30B9\u30C6\u30FC\u30B8 ${st.stage} / 10</span>
            <span>${h.age}\u6B73</span>
            <span>\u30AA\u30FC\u30C8\u9032\u884C</span>
          </div>
          <div class="stat-track" style="height:15px;margin:5px 0 4px;">
            <div id="hud-hp-fill" class="stat-fill" style="width:${hpPct}%;background:linear-gradient(90deg,#ef4444,#22c55e);"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;">
            <span id="hud-hp-text">HP ${st.hp} / ${st.maxHp}</span>
            <span>${abilityIcons}</span>
          </div>
        </div>

        <!-- Top Center: Stage Goal Progress -->
        <div class="story-panel" style="padding:6px 12px;min-width:160px;text-align:center;">
          <div id="hud-prog-text" style="font-size:12px;font-weight:800;">${st.totalFoes ? `\u6483\u7834 ${st.defeated} / ${st.totalFoes}\u4F53` : `\u6483\u7834 ${st.defeated}\u4F53`}</div>
          <div class="stat-track" style="height:10px;margin-top:4px;width:150px;">
            <div id="hud-prog-fill" class="stat-fill" style="width:${progPct}%;background:linear-gradient(90deg,#38bdf8,#facc15);"></div>
          </div>
        </div>

        <!-- Top Right: Coins, Score, Controls -->
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span id="hud-coins" class="story-badge" style="font-size:14px;">\u30B3\u30A4\u30F3 ${st.coins}</span>
          <span id="hud-score" class="story-badge" style="font-size:14px;">\u30B9\u30B3\u30A2 ${st.score}</span>
          ${speedBtn(1, "\xD71")}
          ${speedBtn(2, "\xD72")}
          ${speedBtn(3, "\xD73")}
          <button id="btn-mute" class="btn-game btn-slate btn-sm interactive">${this.muted ? "\u97F3\u30AA\u30D5" : "\u97F3\u30AA\u30F3"}</button>
          <button id="btn-pause" class="btn-game btn-gold btn-sm interactive">\u4E00\u6642\u505C\u6B62</button>
        </div>
      </div>
      <div></div>
      ${pauseOverlay}
    `;
    }
    renderEndModal() {
      const h = this.hero;
      const st = this.actionState;
      if (!h || !st) return "";
      const isClear = this.screen === "clear";
      return `
      <div class="modal-backdrop">
        <div class="story-panel modal-card" style="max-width:440px;text-align:center;">
          <div class="story-badge" style="align-self:center;font-size:14px;">
            ${isClear ? "\u30B9\u30C6\u30FC\u30B8\u30AF\u30EA\u30A2" : "\u529B\u5C3D\u304D\u3066\u3057\u307E\u3063\u305F\u2026"}
          </div>
          <h2 style="margin:2px 0;font-size:28px;color:${isClear ? "#1ea653" : "#d62839"};">
            ${isClear ? "\u304A\u3081\u3067\u3068\u3046\u3002\u82F1\u96C4\u306E\u52DD\u5229" : "\u30C9\u30F3\u30DE\u30A4\u3002\u307E\u305F\u6311\u6226\u3057\u3088\u3046"}
          </h2>
          <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px;font-weight:800;font-size:14px;">
            <div>\u30B9\u30B3\u30A2: ${st.score}</div>
            <div>\u30B3\u30A4\u30F3: ${st.coins}</div>
            <div>\u6483\u7834\u6570: ${st.defeated}\u4F53</div>
            <div>\u30BF\u30A4\u30E0: ${st.timeSec.toFixed(1)}\u79D2</div>
            <div>\u30B9\u30C6\u30FC\u30B8: ${st.stage} / 10</div>
            <div>\u5E74\u9F62: ${h.age}\u6B73</div>
          </div>
          ${isClear && this.legendClear ? `<p style="font-weight:900;margin:8px 0 0;color:#b45309;font-size:17px;">\u4F1D\u8AAC\u9054\u6210\u3002100\u6B73\u306E\u9650\u754C\u3092\u6226\u3044\u629C\u304D\u307E\u3057\u305F</p>` : ""}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            ${isClear && !this.legendClear ? `<button id="btn-next-stage" class="btn-game btn-green interactive" style="grid-column:1 / -1;">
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
             \u307E\u3060\u4FDD\u5B58\u3055\u308C\u305F\u82F1\u96C4\u304C\u3044\u307E\u305B\u3093\u3002<br/>15\u6B73\u307E\u3067\u80B2\u3066\u3066\u300C\u3053\u306E\u82F1\u96C4\u3092\u30BB\u30FC\u30D6\u300D\u3067\u4FDD\u5B58\u3057\u3088\u3046\uFF01
           </div>` : this.savedHeroes.map(
        (sh) => `
              <div style="background:#fffdf6;border:3px solid #4b2b14;border-radius:14px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div style="flex:1;min-width:190px;">
                  <div style="display:flex;align-items:center;gap:8px;font-weight:900;font-size:15px;">
                    <span class="story-badge" style="font-size:12px;padding:2px 8px;">${this.esc(sh.grade)}</span>
                    <span>${this.esc(sh.name)}</span>
                  </div>
                  <div style="font-size:12px;font-weight:700;color:#5c371c;margin-top:4px;">
                    \u4F53${sh.stats.hp} \u653B${sh.stats.atk} \u901F${sh.stats.spd} \u8DF3${sh.stats.jmp} \u904B${sh.stats.luck}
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
      on("btn-credits", () => this.cb.onOpenCredits());
      this.root.querySelectorAll(".btn-difficulty").forEach((el) => {
        el.addEventListener("click", () => {
          const level = Number(el.dataset.difficulty ?? 3);
          this.cb.onDifficultyChange(level);
        });
      });
      on("btn-open-saves", () => this.cb.onOpenSaves());
      on("btn-close-modal", () => this.cb.onCloseModal());
      on("btn-spin", () => this.cb.onSpinOnce());
      on("btn-autospin", () => this.cb.onAutoSpin());
      on("btn-skip15", () => this.cb.onSkipTo15());
      on("btn-rebirth", () => this.cb.onRebirth());
      on("btn-go-action", () => this.cb.onStartAction());
      on("btn-save-hero", () => this.setState({ modal: "saveHero" }));
      on("btn-title", () => this.cb.onReturnTitle());
      on("btn-pause", () => this.cb.onTogglePause());
      on("btn-resume", () => this.cb.onTogglePause());
      on("btn-retry-action", () => this.cb.onRetryAction());
      on("btn-next-stage", () => this.cb.onNextStage());
      this.root.querySelectorAll(".btn-speed").forEach((el) => {
        el.addEventListener("click", () => {
          const m = Number(el.dataset.speed ?? 1);
          this.cb.onSpeedChange(m);
        });
      });
      on("btn-rebirth-from-action", () => this.cb.onRebirth());
      on("btn-mute", () => {
        const muted = this.cb.onToggleMute();
        this.setState({ muted });
      });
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
      this.difficulty = 3;
      this.batchSummary = null;
      this.nextHero = null;
      this.nextStage = 1;
      this.nextAge = 15;
      this.legendClear = false;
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
        onSpeedChange: (m) => this.setSpeed(m),
        onDifficultyChange: (level) => {
          this.difficulty = Math.min(6, Math.max(1, Math.floor(level)));
          void saveDifficulty(this.difficulty);
          this.ui.setState({ difficulty: this.difficulty });
        },
        onOpenCredits: () => {
          audio.playSfx("click");
          this.ui.setState({ modal: "credits" });
        },
        onReturnTitle: () => this.returnToTitle(),
        onToggleMute: () => {
          audio.unlock();
          return audio.toggleMute();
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
            if (this.currentHero.age < 15) {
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
      const [heroes, recs, frontier, difficulty] = await Promise.all([
        loadSavedHeroes(),
        loadRecords(),
        loadFrontierStage(),
        loadDifficulty()
      ]);
      this.savedHeroes = heroes;
      this.records = recs;
      this.rebirths = recs.totalRebirths;
      this.frontierStage = Math.min(frontier, MAX_STAGE);
      this.difficulty = difficulty;
      this.ui.setState({
        savedHeroes: this.savedHeroes,
        records: this.records,
        frontierStage: this.frontierStage,
        difficulty: this.difficulty
      });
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
      const { hero, result } = rollOneYear(this.currentHero, this.difficulty);
      this.currentHero = hero;
      this.spinning = false;
      this.spinRemainingSec = 0;
      audio.playSfx("reel_stop", 0.4);
      if (result.tier === "jackpot") audio.playSfx("jackpot", 0.65);
      else if (result.tier === "lucky") audio.playSfx("roll_lucky", 0.55);
      else audio.playSfx("roll_normal", 0.45);
      const rs = this.getRaisingScene();
      rs?.setHeroAge(hero.age);
      rs?.celebrateRoll(result.tier);
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: result,
        spinning: false
      });
    }
    stepAutoSpin() {
      if (this.currentHero.age >= 15) {
        this.stopSpinTimers();
        this.ui.setState({ autoSpinning: false });
        return;
      }
      const { hero, result } = rollOneYear(this.currentHero, this.difficulty);
      this.currentHero = hero;
      if (result.tier === "jackpot") audio.playSfx("jackpot", 0.6);
      else if (result.tier === "lucky") audio.playSfx("roll_lucky", 0.45);
      else audio.playSfx("tick", 0.35);
      const rs = this.getRaisingScene();
      rs?.setHeroAge(hero.age);
      if (result.tier !== "normal") rs?.celebrateRoll(result.tier);
      if (hero.age >= 15) {
        this.stopSpinTimers();
      } else {
        this.autoRemainingSec = 0.16;
      }
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: result,
        spinning: false,
        autoSpinning: hero.age < 15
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
      this.batchSummary = null;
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
        difficulty: this.difficulty
      });
    }
    spinOnce() {
      if (this.spinning || this.currentHero.age >= 15) return;
      audio.unlock();
      this.spinning = true;
      this.spinRemainingSec = 0.42;
      this.reelFlickerSec = 0;
      audio.playSfx("tick", 0.45);
      this.getRaisingScene();
      this.ui.setState({ spinning: true });
    }
    startAutoSpin() {
      if (this.spinning || this.autoSpinning || this.currentHero.age >= 15) return;
      audio.unlock();
      this.autoSpinning = true;
      this.getRaisingScene();
      this.stepAutoSpin();
    }
    skipToAge15() {
      if (this.spinning || this.autoSpinning || this.currentHero.age >= 15) return;
      audio.unlock();
      const before = this.currentHero;
      const results = [];
      let lastResult = null;
      while (this.currentHero.age < 15) {
        const rolled = rollOneYear(this.currentHero, this.difficulty);
        this.currentHero = rolled.hero;
        lastResult = rolled.result;
        results.push(rolled.result);
      }
      this.batchSummary = summarizeBatch(before, this.currentHero, results);
      audio.playSfx(this.batchSummary.jackpotCount > 0 ? "jackpot" : "roll_lucky", 0.6);
      const rs = this.getRaisingScene();
      rs?.setHeroAge(15);
      rs?.celebrateRoll(this.batchSummary.jackpotCount > 0 ? "jackpot" : "lucky");
      this.ui.setState({
        hero: this.currentHero,
        lastRoll: lastResult,
        spinning: false,
        autoSpinning: false,
        batchSummary: this.batchSummary
      });
    }
    launchAction(hero, stageIndex) {
      audio.unlock();
      this.stopSpinTimers();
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
              this.nextHero = wasAge100 ? null : applyAgingStep(activeHero, activeHero.age, this.nextAge);
            } else {
              this.legendClear = false;
              this.nextAge = activeHero.age;
              this.nextStage = Math.min(this.currentStage + 1, MAX_STAGE);
              this.nextHero = activeHero;
            }
            if (this.nextHero) {
              this.currentHero = this.nextHero;
            }
            this.ui.setState({
              screen: "clear",
              hero: this.nextHero ?? activeHero,
              actionState: st,
              records: this.records,
              frontierStage: this.frontierStage,
              currentStage: this.currentStage,
              nextAge: this.nextAge,
              legendClear: this.legendClear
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
              currentStage: this.currentStage
            });
          }
        }
      });
      this.ui.setState({
        screen: "playing",
        hero,
        paused: false,
        modal: "none",
        currentStage: this.currentStage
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
        modal: "none"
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
