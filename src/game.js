import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GradingShader } from './grading.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AOPass } from './gfx/ao.js';
import { GroundReflection } from './gfx/reflection.js';
import { ShadowLamps } from './gfx/lamps.js';
import { mistUniforms } from './gfx/mist.js';

import { settings, saveSettings, loadBest, saveBest, applyCrosshair, isBound, actKey, ACTIONS, bindKey, resetKeys, keyLabel, onLayoutChange } from './settings.js';
import { addWeaponXP, lifeAdd, lifeMax, submitRun, recordOf, getProfile, masteryOf } from './progress.js';
import { Input } from './input.js';
import { AudioSys } from './audio.js';
import { loadAssets } from './assets.js';
import { World, MAPS } from './world.js';
import { Effects } from './effects.js';
import { Player } from './player.js';
import { ZombieManager, ZTYPES, BOSS_TYPES } from './zombies.js';
import { WeaponController } from './weapons/controller.js';
import { WEAPONS, PERKS } from './weapons/defs.js';
import { TrapManager } from './traps.js';
import { initGunMaterials } from './weapons/gunModel.js';
import { HUD } from './ui/hud.js';
import { Shop } from './ui/shop.js';
import { rand, clamp, pick, makeCanvas, canvasTexture, radialTexture } from './util.js';
import { renderCredits } from './credits.js';
import { WAVE_MODS, LIVE_EVENTS, noMods, rollMods, modsFrom } from './events.js';
import { Objectives } from './objectives.js';
import { loadRun, storeRun, clearRun } from './save.js';
import { Coop } from './net/coop.js';
import { Versus } from './net/versus.js';

const $ = (id) => document.getElementById(id);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _size = new THREE.Vector2();
// Lights are compiled into the shaders: keeping their number constant on every map (idle ones make up
// the difference) avoids recompiling everything in the middle of a fight.
const POINT_LIGHTS = 15;

/** Renders the first-person viewmodel on top of the world with a fresh depth buffer. */
class ViewmodelPass extends Pass {
  constructor(scene, camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
  }
  render(renderer, writeBuffer, readBuffer) {
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = ac;
  }
}

const PICKUPS = {
  ammo: { label: 'AMMO', color: '#ffc83a' },
  health: { label: 'MEDKIT', color: '#4dff6a' },
  rage: { label: 'DOUBLE DAMAGE', color: '#ff3a3a' },
  bottomless: { label: 'BOTTOMLESS MAG', color: '#3ac8ff' },
};

/** Stands in for the keyboard and mouse while a co-op player sits in the pause menu. */
const IDLE_INPUT = { mouse: { dx: 0, dy: 0 }, act: () => false, actHit: () => false, hit: () => false };

export class Game {
  constructor() {
    this.time = 0;
    this.state = 'loading';
    this.phase = 'intermission';
    this.paused = false;
    this.shopOpen = false;
    this.cash = 0;
    this.score = 0;
    this.wave = 0;
    this.grenades = 3;
    this.ammoCrateUsed = false;
    this.combo = 0;
    this.comboT = 0;
    this.lastKillT = -9;
    this.toSpawn = 0;
    this.spawnT = 0;
    this.bossPending = false;
    this.powerups = { rage: 0, bottomless: 0, cashrush: 0, bloodlust: 0, oneshot: 0 };
    this.stats = { kills: 0, headshots: 0, shots: 0, hits: 0, earned: 0 };
    this.mods = noMods();
    this.liveT = 40;
    this.chainQueue = [];
    this.stuck = [];
    this.flares = [];
    this.projectiles = [];
    this.pickups = [];
    this.barrelQueue = [];
    this.tempFires = [];
    this._hits = [];
    this.navT = 0;
    this.best = loadBest();
  }

  async init() {
    this.setupRenderer();
    this.input = new Input(this.renderer.domElement);
    // last resort against Ctrl+W outside fullscreen (or in Firefox / Safari): ask before leaving a game in progress
    addEventListener('beforeunload', (e) => {
      if (this.state !== 'play') return;
      this.saveRun();
      e.preventDefault();
      e.returnValue = '';
    });
    this.audio = new AudioSys();
    this.bindUI();

    const assets = await loadAssets((p) => {
      $('loadfill').style.width = Math.round(p * 100) + '%';
    });
    this.assets = assets;
    initGunMaterials(assets);
    this.world = new World(this.scene, assets, settings.quality, settings.map);
    this.world.onThunder = (d) => this.audio.thunder(d);
    this.effects = new Effects(this.scene, assets);
    this.effects.setFog(this.world.fogColor, this.world.fogDensity);
    this.effects.groundY = (x, y, z) => this.world.groundBelow(x, y, z);
    this.player = new Player(this);
    this.versus = new Versus(this);
    this.zombies = new ZombieManager(this, assets);
    this.traps = new TrapManager(this);
    this.hud = new HUD(this);
    this.weapons = new WeaponController(this);
    this.weapons.reset();
    this.shop = new Shop(this);
    this.coop = new Coop(this);
    this.objectives = new Objectives(this);
    this.objectives.prepare();
    this.setupExtras();
    this.lamps = new ShadowLamps(this.scene);
    this.syncLights();
    this.captureEnvironment();
    this.applyQuality();
    this.onResize();
    await this.prewarm();

    $('loading').classList.add('hidden');
    this.showMenu();
    this.last = performance.now();
    this.renderer.setAnimationLoop(() => this.loop());
    window.__game = this;
  }

  // ---------------------------------------------------------------- setup
  setupRenderer() {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.4;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    document.getElementById('app').appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.08, 1200);
    this.camera.rotation.order = 'YXZ';
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.01, 10);

    const pm = (this.pmrem = new THREE.PMREMGenerator(r));
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0;
    this.vmScene.environment = env;
    this.vmScene.environmentIntensity = 0.45;
    this.vmScene.add(new THREE.HemisphereLight(0x8fa0c8, 0x2a221c, 1.6));
    const vd = new THREE.DirectionalLight(0xffe6cc, 1.4);
    vd.position.set(1, 2, 0.5);
    this.vmScene.add(vd);
    this.vmFlash = new THREE.PointLight(0xffa050, 0, 2, 2);
    this.vmFlash.position.set(0.1, 0, -0.7);
    this.vmScene.add(this.vmFlash);

    const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new AOPass(this.camera);
    this.ao.enabled = false;
    this.composer.addPass(this.ao);
    this.mirror = new GroundReflection();
    this.composer.addPass(new ViewmodelPass(this.vmScene, this.vmCamera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.55, 0.45, 0.88);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradingShader);
    this.composer.addPass(this.grade);
    addEventListener('resize', () => this.onResize());
  }

  setupExtras() {
    this.muzzleLight = new THREE.PointLight(0xffb060, 0, 14, 1.8);
    this.muzzleLight.position.set(0, -50, 0);
    this.scene.add(this.muzzleLight);
    this.laserDot = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(64, [[0, 1], [0.2, 0.9], [1, 0]]), color: new THREE.Color(4, 0.1, 0.1), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.laserDot.scale.setScalar(0.09);
    this.laserDot.visible = false;
    this.scene.add(this.laserDot);
    // pickup materials
    this.pickupMats = {};
    for (const [k, P] of Object.entries(PICKUPS)) {
      const [c, g] = makeCanvas(128, 128);
      g.fillStyle = '#111';
      g.fillRect(0, 0, 128, 128);
      g.strokeStyle = P.color;
      g.lineWidth = 10;
      g.strokeRect(6, 6, 116, 116);
      // icon from game-icons.net: white shape, tinted with the pickup's colour
      const [ic, ig] = makeCanvas(92, 92);
      ig.drawImage(this.assets.icons[k], 0, 0, 92, 92);
      ig.globalCompositeOperation = 'source-in';
      ig.fillStyle = P.color;
      ig.fillRect(0, 0, 92, 92);
      g.drawImage(ic, 18, 18);
      const tex = canvasTexture(c);
      this.pickupMats[k] = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: new THREE.Color(P.color), emissiveIntensity: 1.6, roughness: 0.5 });
    }
    this.pickupGeo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
    this.grenadeGeo = new THREE.SphereGeometry(0.06, 10, 8);
    this.grenadeMat = new THREE.MeshStandardMaterial({ color: 0x3a4a2a, roughness: 0.6, metalness: 0.3 });
    this.glMat = new THREE.MeshStandardMaterial({ color: 0xb08a3a, roughness: 0.4, metalness: 0.7, emissive: 0x331100 });
    // arrow: tip at the origin, shaft along -z (lookAt points +z along the flight)
    const at = (this.arrowTpl = new THREE.Group());
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.72, 6).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.6 }));
    shaft.position.z = -0.38;
    at.add(shaft);
    const ah = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.055, 4).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9a9ea6, metalness: 0.9, roughness: 0.3 }));
    ah.position.z = -0.02;
    at.add(ah);
    const fm = new THREE.MeshStandardMaterial({ color: 0xc02a20, roughness: 0.7, side: THREE.DoubleSide });
    for (let k = 0; k < 3; k++) {
      const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.075), fm);
      const a = (k / 3) * Math.PI * 2;
      fl.position.set(Math.cos(a) * 0.011, Math.sin(a) * 0.011, -0.68);
      fl.rotation.set(Math.PI / 2, 0, 0);
      fl.rotateY(a);
      at.add(fl);
    }
  }

  /** Keep the number of point lights constant (see POINT_LIGHTS). */
  syncLights() {
    const D = (this.idleLights ||= Array.from({ length: POINT_LIGHTS }, () => {
      const l = new THREE.PointLight(0xffffff, 0, 1);
      l.position.set(0, -60, 0);
      l.userData.idle = true;
      this.scene.add(l);
      return l;
    }));
    let n = 0;
    for (const o of this.scene.children) if (o.isPointLight && o.visible && !o.userData.idle) n++;
    D.forEach((l, i) => { l.visible = i < POINT_LIGHTS - n; });
  }

  /** Photograph the current map into the environment map, so reflections show its own lights. */
  captureEnvironment() {
    const w = this.world, s = this.scene, D = w.def;
    if (!this.probe) {
      const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
      this.probe = new THREE.CubeCamera(0.1, 600, rt);
    }
    this.probe.position.set(...(D.probe || [0, 3, 0]));
    w.moon.position.copy(w.moonDir).multiplyScalar(60);
    w.moon.target.position.set(0, 0, 0);
    const hide = [w.rain, w.ash].filter(Boolean), mist = mistUniforms.uMist.value.x;
    hide.forEach((o) => (o.visible = false));
    mistUniforms.uMist.value.x = 0;
    s.environmentIntensity = 0;
    this.probe.update(this.renderer, s);
    hide.forEach((o) => (o.visible = true));
    mistUniforms.uMist.value.x = mist;
    const old = this.envRT;
    this.envRT = this.pmrem.fromCubemap(this.probe.renderTarget.texture);
    s.environment = this.envRT.texture;
    s.environmentIntensity = D.env ?? 1.2;
    old?.dispose();
  }

  async prewarm() {
    // compile shaders for every zombie model up front to avoid hitches
    const zs = [];
    for (const t of ['walker', 'walker', 'runner', 'brute', 'bloater', 'ghoul', 'spitter', 'screamer']) zs.push(this.zombies.spawn(t, new THREE.Vector3(rand(-3, 3), 0, -14)));
    this.zombies.update(0.016);
    this.camera.position.set(0, 1.6, 0);
    this.camera.lookAt(0, 1, -14);
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch (e) {
      this.renderer.compile(this.scene, this.camera);
    }
    this.warmUp();
    this.zombies.clear();
  }

  applyQuality() {
    const q = settings.quality;
    const r = this.renderer;
    r.setPixelRatio(q === 'high' ? Math.min(devicePixelRatio, 1.5) : q === 'medium' ? 1 : 0.75);
    const shadows = q !== 'low';
    if (r.shadowMap.enabled !== shadows || this.world.moon.castShadow !== shadows) {
      r.shadowMap.enabled = shadows;
      this.world.moon.castShadow = shadows;
      this.scene.traverse((o) => {
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true));
      });
    }
    // bloom, contact shadows, ground reflections and lamp shadows: high quality only
    const full = q === 'high';
    this.bloom.enabled = full;
    this.ao.enabled = full;
    this.mirror.enabled = full;
    this.lamps.setEnabled(full);
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (full === !!rt.depthTexture) continue; // the contact shadows read the depth
      if (full) rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height, THREE.FloatType);
      else { rt.depthTexture.dispose(); rt.depthTexture = null; }
      rt.dispose();
    }
    this.onResize();
  }

  onResize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    const t1 = this.composer.renderTarget1;
    this.mirror.setSize(t1.width, t1.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- UI wiring
  bindUI() {
    document.body.addEventListener('click', (e) => {
      const t = e.target.closest('[data-ui]');
      if (!t) return;
      this.audio.init();
      this.audio.uiClick();
      const a = t.dataset.ui;
      if (a.startsWith('coop')) this.coop.ui(a);
      else if (a === 'play') this.showMapSelect();
      else if (a === 'map') this.startGame(t.dataset.map);
      else if (a === 'continue') this.continueRun();
      else if (a === 'mapback') this.showMenu();
      else if (a === 'resume') this.resume();
      else if (a === 'quit') this.quitToMenu();
      else if (a === 'settings') this.openPanel('settings');
      else if (a === 'controls') { this.renderBinds(); this.openPanel('controls'); }
      else if (a === 'resetkeys') { this.stopRebind(); resetKeys(); this.renderBinds(); }
      else if (a === 'bind') this.startRebind(t.dataset.act, +t.dataset.slot);
      else if (a === 'records') { this.renderRecords(); this.openPanel('records'); }
      else if (a === 'credits') { renderCredits($('credits-body')); this.openPanel('credits'); }
      else if (a === 'back') { this.stopRebind(); this.closePanel(); }
      else if (a === 'again') { if (this.coop.host) this.coop.restart(); else if (!this.coop.client) this.startGame(); }
      else if (a === 'menu') this.quitToMenu();
    });
    const sens = $('set-sens'), fov = $('set-fov'), vol = $('set-vol'), q = $('set-quality');
    sens.value = settings.sensitivity;
    fov.value = settings.fov;
    vol.value = settings.volume;
    q.value = settings.quality;
    const upd = () => {
      $('val-sens').textContent = (+sens.value).toFixed(2);
      $('val-fov').textContent = fov.value;
      $('val-vol').textContent = Math.round(vol.value * 100) + '%';
    };
    upd();
    sens.oninput = () => { settings.sensitivity = +sens.value; upd(); saveSettings(); };
    fov.oninput = () => { settings.fov = +fov.value; upd(); saveSettings(); };
    vol.oninput = () => { settings.volume = +vol.value; this.audio.setVolume(settings.volume); upd(); saveSettings(); };
    const mus = $('set-music'), sfx = $('set-sfx');
    mus.value = settings.musicVolume;
    sfx.value = settings.sfxVolume;
    const updA = () => {
      $('val-music').textContent = Math.round(mus.value * 100) + '%';
      $('val-sfx').textContent = Math.round(sfx.value * 100) + '%';
    };
    updA();
    mus.oninput = () => { settings.musicVolume = +mus.value; updA(); saveSettings(); };
    sfx.oninput = () => { settings.sfxVolume = +sfx.value; this.audio.setSfxVolume(settings.sfxVolume); updA(); saveSettings(); };
    q.onchange = () => { settings.quality = q.value; saveSettings(); this.applyQuality(); };
    const fs = $('set-fullscreen');
    fs.value = settings.fullscreen ? 'on' : 'off';
    fs.onchange = () => { settings.fullscreen = fs.value === 'on'; saveSettings(); };
    const sf = $('set-fps');
    sf.value = settings.showFps ? 'on' : 'off';
    sf.onchange = () => { settings.showFps = sf.value === 'on'; saveSettings(); this.showFps(); };
    this.showFps();
    const cs = $('set-cross'), cst = $('set-cstyle'), cc = $('set-ccolor');
    cs.value = settings.crossSize;
    cst.value = settings.crossStyle;
    cc.value = settings.crossColor;
    const updCross = () => {
      $('val-cross').textContent = Math.round(settings.crossSize * 100) + '%';
      applyCrosshair($('cross-pv'), 8 * settings.crossSize);
      if (this.hud) this.hud.crossKey = null;
    };
    updCross();
    cs.oninput = () => { settings.crossSize = +cs.value; saveSettings(); updCross(); };
    cst.onchange = () => { settings.crossStyle = cst.value; saveSettings(); updCross(); };
    cc.onchange = () => { settings.crossColor = cc.value; saveSettings(); updCross(); };

    this.setupRebind();
    // the keyboard layout is known (or changed): refresh every key hint on screen
    onLayoutChange(() => {
      if (this.hud) this.hud.last = {};
      this.renderBinds();
      if (this.shop?.isOpen) this.shop.render();
    });
    this.renderBinds();
    this.input.onLockChange = (locked) => {
      if (!locked && this.state === 'play' && !this.shopOpen && !this.player.dead) this.pause();
    };
    this.input.onKey = (code) => {
      if (this.state !== 'play' || this.paused) return;
      if (this.rebinding) return;
      if (isBound('armory', code)) {
        if (this.shopOpen) this.closeShop();
        else this.openShop();
      } else if (code === 'Escape' && this.shopOpen) this.closeShop();
      else if (isBound('nextWave', code) && this.phase === 'intermission') {
        if (this.shopOpen) this.closeShop(true);
        else this.requestWave();
      }
    };
  }

  // ---------------------------------------------------------------- key rebinding
  renderBinds() {
    const r = this.rebinding;
    $('binds').innerHTML = ACTIONS.map(([id, label]) => `<div class="bind"><span>${label}</span>${[0, 1].map((s) => {
      const code = settings.keys[id][s];
      const wait = r && r.action === id && r.slot === s;
      return `<button data-ui="bind" data-act="${id}" data-slot="${s}" class="${wait ? 'wait' : ''} ${code ? '' : 'empty'} ${!s && !code && !settings.keys[id][1] ? 'unbound' : ''}">${wait ? 'press a key…' : keyLabel(code)}</button>`;
    }).join('')}</div>`).join('');
    $('shopkey').textContent = actKey('armory');
  }

  startRebind(action, slot) {
    this.rebinding = { action, slot };
    this.renderBinds();
  }

  stopRebind() {
    if (!this.rebinding) return;
    this.rebinding = null;
    this.renderBinds();
  }

  /** While waiting for a key, swallow the next key / mouse press before the game sees it. */
  setupRebind() {
    const RESERVED = /^(Escape|Digit\d|F\d+|Meta\w*)$/;
    const take = (code) => {
      const r = this.rebinding;
      if (code === 'Escape') return this.stopRebind();
      if (code === 'Backspace' || code === 'Delete') bindKey(r.action, r.slot, '');
      else if (RESERVED.test(code)) { this.audio.error(); return; }
      else bindKey(r.action, r.slot, code);
      this.audio.uiClick();
      this.rebinding = null;
      this.renderBinds();
    };
    addEventListener('keydown', (e) => {
      if (!this.rebinding) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) take(e.code);
    }, true);
    addEventListener('mousedown', (e) => {
      if (!this.rebinding) return;
      // left click on another menu button: cancel and let that button work
      const ui = e.target.closest && e.target.closest('[data-ui]');
      if (e.button === 0 && ui && !ui.classList.contains('wait')) { this.rebinding = null; return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      this.swallowClick = e.button === 0;
      take('Mouse' + e.button);
    }, true);
    addEventListener('click', (e) => {
      if (!this.swallowClick) return;
      this.swallowClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    addEventListener('mouseup', (e) => { if (e.button > 2) e.preventDefault(); });
  }

  renderRecords() {
    const P = getProfile(), L = P.life;
    const fmtT = (s) => `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
    const maps = Object.keys(MAPS).map((id) => {
      const r = recordOf(id);
      return `<tr><td>${MAPS[id].name}</td><td>${r.wave || '–'}</td><td>${r.wave ? r.score.toLocaleString() : '–'}</td><td>${r.wave ? r.kills : '–'}</td><td>${r.date ? new Date(r.date).toLocaleDateString() : ''}</td></tr>`;
    }).join('');
    const guns = Object.keys(WEAPONS).map((id) => {
      const m = masteryOf(id);
      if (!m.xp && !m.prestige) return '';
      return `<div class="rgun"><span>${WEAPONS[id].name}</span><span class="lv">Lv ${m.level}${m.prestige ? ' <i>' + '★'.repeat(m.prestige) + '</i>' : ''}</span><div class="mbar"><div style="width:${(m.frac * 100).toFixed(0)}%"></div></div></div>`;
    }).join('');
    $('records-body').innerHTML = `<table class="rtable"><tr><th>Map</th><th>Best wave</th><th>Score</th><th>Kills</th><th></th></tr>${maps}</table>
      <div class="rlife">
        <div><b>${L.kills.toLocaleString()}</b><span>Zombies killed</span></div>
        <div><b>${L.headshots.toLocaleString()}</b><span>Headshots</span></div>
        <div><b>${L.limbs.toLocaleString()}</b><span>Limbs severed</span></div>
        <div><b>${L.bosses}</b><span>Bosses slain</span></div>
        <div><b>${L.games}</b><span>Games played</span></div>
        <div><b>${L.waves}</b><span>Waves survived</span></div>
        <div><b>${L.bestCombo}x</b><span>Best combo</span></div>
        <div><b>${fmtT(L.time)}</b><span>Time played</span></div>
      </div>
      <h4>Weapon mastery</h4><div class="rguns">${guns || '<p class="hint">Kill zombies to level up your weapons.</p>'}</div>`;
  }

  openPanel(name) {
    $('panel-settings').classList.toggle('hidden', name !== 'settings');
    $('panel-controls').classList.toggle('hidden', name !== 'controls');
    $('panel-records').classList.toggle('hidden', name !== 'records');
    $('panel-credits').classList.toggle('hidden', name !== 'credits');
    $('panels').classList.remove('hidden');
  }

  closePanel() {
    $('panels').classList.add('hidden');
  }

  showMenu() {
    this.state = 'menu';
    $('mapsel').classList.add('hidden');
    $('coop').classList.add('hidden');
    $('menu').classList.remove('hidden');
    $('pause').classList.add('hidden');
    $('gameover').classList.add('hidden');
    this.hud.show(false);
    const run = loadRun();
    $('btn-continue').classList.toggle('hidden', !run);
    if (run) $('continue-info').textContent = `${MAPS[run.map]?.name || run.map} · wave ${run.wave + 1}`;
    $('menu-records').innerHTML = Object.keys(MAPS).map((id) => {
      const r = recordOf(id);
      return r.wave ? `<span><b>${MAPS[id].name}</b> wave ${r.wave} · ${r.score.toLocaleString()} pts</span>` : '';
    }).join('');
  }

  showMapSelect() {
    $('menu').classList.add('hidden');
    const run = loadRun();
    $('save-note').textContent = run ? `Your saved run (${MAPS[run.map]?.name || run.map}, wave ${run.wave + 1}) will be replaced once you clear the first wave.` : '';
    for (const el of document.querySelectorAll('.mapcard')) {
      el.classList.toggle('last', el.dataset.map === settings.map);
      const r = recordOf(el.dataset.map);
      let tag = el.querySelector('.rec');
      if (!tag) { tag = document.createElement('em'); tag.className = 'rec'; el.querySelector('.mtext').appendChild(tag); }
      tag.textContent = r.wave ? `Record: wave ${r.wave} · ${r.score.toLocaleString()} pts` : 'No record yet';
    }
    $('mapsel').classList.remove('hidden');
  }

  /** Swap the level: tear down the old world and build the chosen one. */
  loadMap(id) {
    if (!MAPS[id] || (this.world && this.world.mapId === id)) return;
    this.zombies.clear();
    this.clearEntities();
    this.effects.clear();
    this.lamps.reset();
    this.world.dispose();
    this.world = new World(this.scene, this.assets, settings.quality, id);
    this.world.onThunder = (d) => this.audio.thunder(d);
    this.effects.setFog(this.world.fogColor, this.world.fogDensity);
    this.effects.groundY = (x, y, z) => this.world.groundBelow(x, y, z);
    this.world.moon.castShadow = this.renderer.shadowMap.enabled;
    this.syncLights();
    this.captureEnvironment();
    this.renderer.compile(this.scene, this.camera);
    this.warmUp();
    this.objectives.prepare();
  }

  /**
   * Draw the whole level once, including what is behind the camera, while the loading or map screen
   * hides it: textures and buffers reach the graphics card now instead of stalling the first look around.
   */
  warmUp() {
    const off = [];
    this.world.group.traverse((o) => { if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; off.push(o); } });
    this.render();
    for (const o of off) o.frustumCulled = true;
  }

  /** Pick up the saved run where it was: in the break before the next wave. */
  continueRun() {
    const run = loadRun();
    if (!run || !MAPS[run.map]) return;
    this.startGame(run.map, run);
  }

  startGame(mapId = settings.map, run = null) {
    this.audio.init();
    if (mapId !== settings.map) { settings.map = mapId; saveSettings(); }
    this.loadMap(mapId);
    $('mapsel').classList.add('hidden');
    $('menu').classList.add('hidden');
    $('gameover').classList.add('hidden');
    $('pause').classList.add('hidden');
    this.closePanel();
    this.newGame(run);
    this.input.lock();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.input.releaseAll();
    $('pause-coop').classList.toggle('hidden', !this.coop.active);
    $('pause-coop').textContent = this.versus.on ? 'Versus: the match keeps running. Click RESUME to get back in.' : 'Co-op: the game keeps running. Click RESUME to get back in.';
    const run = this.coop.active ? null : loadRun();
    $('pause-save').textContent = this.coop.active ? '' : this.canSave() ? `Saved. You can quit and continue at wave ${this.wave + 1}.`
      : run && run.id === this.runId ? `Quitting now takes you back to the start of wave ${run.wave + 1}.` : 'The first save happens when you clear a wave.';
    this.saveRun();
    $('pause').classList.remove('hidden');
  }

  resume() {
    this.paused = false;
    $('pause').classList.add('hidden');
    this.closePanel();
    this.input.lock();
  }

  quitToMenu() {
    this.saveRun();
    this.coop.leave();
    this.versus.stop();
    this.paused = false;
    this.shopOpen = false;
    this.shop.close();
    this.input.unlock();
    this.input.exitFullscreen();
    this.zombies.clear();
    this.clearEntities();
    this.closePanel();
    this.showMenu();
  }

  openShop() {
    if (this.phase !== 'intermission' && !this.versus.on) {
      this.hud.feed('The armory opens between waves', 'warn');
      this.audio.error();
      return;
    }
    if (this.player.dead) return;
    this.shopOpen = true;
    this.input.unlock();
    this.shop.open();
  }

  closeShop(startWave = false) {
    if (!this.shopOpen) return;
    this.shopOpen = false;
    this.shop.close();
    this.input.lock();
    if (startWave && this.phase === 'intermission') this.requestWave();
  }

  /** Next-wave key: starts it alone, or marks this player ready in co-op. */
  requestWave() {
    if (this.coop.active) this.coop.setReady();
    else this.startWave();
  }

  // ---------------------------------------------------------------- game flow
  /** run: a saved run to pick up again (solo). */
  newGame(run = null) {
    this.versus.setup(this.coop.active ? this.coop.vs : null);
    this.zombies.clear();
    this.traps.clear();
    this.runStart = performance.now();
    this.clearEntities();
    this.effects.clear();
    this.world.resetBarrels();
    this.player.reset();
    this.weapons.reset();
    this.cash = 500;
    this.score = 0;
    this.wave = 0;
    this.grenades = 3;
    this.combo = 0;
    this.comboT = 0;
    this.powerups = { rage: 0, bottomless: 0, cashrush: 0, bloodlust: 0, oneshot: 0 };
    this.stats = { kills: 0, headshots: 0, shots: 0, hits: 0, earned: 0 };
    this.setMods(noMods());
    this.state = 'play';
    this.paused = false;
    this.phase = this.versus.on ? 'versus' : 'intermission';
    this.remainingNet = 0;
    this.pickupSeq = 0;
    this.zombies.puppet = this.coop.client;
    this.zombies.nidSeq = 0;
    this.coop.onNewGame();
    this.hud.show(true);
    this.objectives.last = null;
    this.runId = run ? run.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    if (this.versus.on) { this.versus.begin(); return; }
    if (run) { this.restoreRun(run); return; }
    this.hud.banner(this.world.def.name.toUpperCase(), (this.world.def.hold || 'Hold the block.') + ` Press ${actKey('armory')} to visit the armory before the first wave.`, 4.5, 'title');
  }

  /** A run can be saved in the break between two waves, solo only. */
  canSave() {
    return this.state === 'play' && this.phase === 'intermission' && this.wave > 0 && !this.coop.active && !this.versus.on && !this.player.dead;
  }

  saveRun() {
    if (!this.canSave()) return;
    const p = this.player;
    storeRun({
      id: this.runId, map: this.world.mapId, wave: this.wave, cash: this.cash, score: this.score, grenades: this.grenades,
      stats: { ...this.stats }, crate: this.ammoCrateUsed, time: Math.round((performance.now() - this.runStart) / 1000),
      perks: { ...p.perks }, armor: p.armor, weapons: this.weapons.snapshot(), traps: this.traps.snapshot(), obj: this.objectives.last,
    });
  }

  /** The rest of newGame for a saved run. */
  restoreRun(s) {
    const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0), p = this.player;
    this.wave = Math.floor(num(s.wave));
    this.cash = num(s.cash);
    this.score = num(s.score);
    this.grenades = Math.min(8, num(s.grenades));
    for (const k of Object.keys(this.stats)) this.stats[k] = num(s.stats?.[k]);
    this.ammoCrateUsed = !!s.crate;
    this.runStart = performance.now() - num(s.time) * 1000;
    for (const id of Object.keys(PERKS)) if (num(s.perks?.[id])) p.perks[id] = Math.min(PERKS[id].max, Math.floor(s.perks[id]));
    p.maxHealth = 100 + 50 * (p.perks.tough | 0);
    p.health = p.maxHealth;
    p.armor = Math.min(100, num(s.armor));
    this.weapons.restore(s.weapons);
    this.traps.restore(s.traps);
    this.objectives.last = s.obj || null;
    this.hud.banner('WELCOME BACK', `${this.world.def.name} · wave ${this.wave + 1} is next · ${actKey('armory')} for the armory`, 4.5, 'title');
  }

  clearEntities() {
    this.objectives?.clear();
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    for (const p of this.pickups) this.scene.remove(p.mesh);
    for (const a of this.stuck) this.scene.remove(a.mesh);
    this.stuck.length = 0;
    this.chainQueue.length = 0;
    this.flares.length = 0;
    this.projectiles.length = 0;
    this.pickups.length = 0;
    this.barrelQueue.length = 0;
    this.tempFires.length = 0;
  }

  waveSize(n) {
    return Math.round(6 + n * 4 + n * n * 0.35);
  }

  startWave() {
    if (this.phase !== 'intermission') return;
    this.saveRun(); // quitting during the wave comes back here
    this.wave++;
    this.phase = 'wave';
    this.setMods(rollMods(this.wave));
    // bigger hordes with more players
    this.toSpawn = Math.round(this.waveSize(this.wave) * this.mods.count * (1 + 0.55 * (this.coop.playerCount() - 1)));
    this.liveT = rand(28, 45);
    this.spawnT = 1.2;
    this.bossPending = this.wave % 5 === 0;
    this.bossAt = Math.floor(this.toSpawn * 0.5);
    this.world.resetBarrels();
    this.audio.waveStart();
    let sub = this.bossPending ? 'Something big is coming...' : `${this.toSpawn} zombies incoming`;
    if (this.mods.list.length) sub += '  ·  ' + this.mods.list.map((k) => WAVE_MODS[k].name).join(' + ');
    this.hud.banner('WAVE ' + this.wave, sub, 3.5, 'wave');
    for (const k of this.mods.list) this.hud.feed(`${WAVE_MODS[k].name}: ${WAVE_MODS[k].desc}`, WAVE_MODS[k].good ? 'buy' : 'warn');
    if (this.shopOpen) this.closeShop();
    this.coop.emit({ t: 'wave', n: this.wave, mods: this.mods.list, sub });
    this.objectives.onWaveStart(this.wave);
  }

  /** Co-op client: the host started a wave. */
  netWave(m) {
    this.wave = m.n;
    this.phase = 'wave';
    this.setMods(modsFrom(m.mods));
    this.world.resetBarrels();
    this.audio.waveStart();
    this.hud.banner('WAVE ' + this.wave, m.sub, 3.5, 'wave');
    for (const k of this.mods.list) this.hud.feed(`${WAVE_MODS[k].name}: ${WAVE_MODS[k].desc}`, WAVE_MODS[k].good ? 'buy' : 'warn');
    if (this.shopOpen) this.closeShop();
  }

  zombiesRemaining() {
    if (this.coop.client) return this.remainingNet;
    return this.toSpawn + this.zombies.count + (this.bossPending ? 1 : 0);
  }

  /** Apply wave modifiers (and their atmosphere). */
  setMods(m) {
    this.mods = m;
    const [col, dens] = this.world.setMood({ fog: m.fog, red: m.red });
    this.effects.setFog(col, dens);
  }

  waveCleared(bonus = 250 + this.wave * 75) {
    if (!this.coop.client) this.objectives.onWaveCleared();
    this.coop.emit({ t: 'clear', n: this.wave, b: bonus });
    this.phase = 'intermission';
    this.setMods(noMods());
    this.powerups.bloodlust = 0;
    if (this.player.dead) this.player.respawn();
    this.cash += bonus;
    this.stats.earned += bonus;
    this.player.health = this.player.maxHealth; // back to full health for the break
    this.ammoCrateUsed = false;
    this.audio.waveClear();
    const ob = this.objectives.paid;
    const extra = this.time - ob.t < 1.5 ? `Objective +$${ob.n.toLocaleString()} · ` : ''; // both at once: one banner
    this.hud.banner(`WAVE ${this.wave} CLEARED`, `${extra}+$${bonus} bonus · Press ${actKey('armory')} to open the armory`, 4, 'clear');
    this.saveRun();
  }

  maxAlive() {
    return Math.min(80, 12 + this.wave * 4);
  }

  chooseType() {
    const n = this.wave, r = Math.random();
    const M = this.mods;
    const runner = n >= 2 ? Math.min(0.7, Math.min(0.32, 0.05 * n) * M.runners) : 0;
    const brute = n >= 4 ? Math.min(0.35, Math.min(0.12, 0.015 * n) * M.brutes) : 0;
    const bloater = n >= 3 ? Math.min(0.35, Math.min(0.1, 0.02 * n) * M.bloaters) : 0;
    const alive = (t) => this.zombies.alive.reduce((c, z) => c + (z.type === t), 0);
    const ghoul = n >= 3 ? Math.min(0.14, 0.012 * n) : 0;
    const spitter = n >= 4 && alive('spitter') < 3 + Math.floor(n / 6) ? Math.min(0.09, 0.008 * n) : 0;
    const screamer = n >= 6 && alive('screamer') < 2 ? Math.min(0.05, 0.004 * n) : 0;
    let acc = 0;
    for (const [t, w] of [['brute', brute], ['bloater', bloater], ['runner', runner], ['ghoul', ghoul], ['spitter', spitter], ['screamer', screamer]]) {
      acc += w;
      if (r < acc) return t;
    }
    return 'walker';
  }

  chooseSpawn() {
    const alive = this.targets().filter((t) => !t.dead);
    const P = (alive.length ? pick(alive) : this.targets()[0]).pos;
    const far = this.world.spawnPoints.filter((s) => s.distanceTo(P) > 30);
    const list = far.length ? far : this.world.spawnPoints;
    // prefer points that are not too far either (keeps packs coming)
    list.sort((a, b) => a.distanceTo(P) - b.distanceTo(P));
    return list[Math.min(list.length - 1, Math.floor(Math.random() * Math.min(list.length, 6)))];
  }

  /** How strong this wave's zombies are. */
  waveScales() {
    const n = this.wave, M = this.mods;
    return { hpScale: (1 + (n - 1) * 0.12) * M.hp, speedScale: (1 + Math.min(0.35, (n - 1) * 0.025)) * M.speed, dmgScale: (1 + (n - 1) * 0.05) * M.dmg, attackScale: M.attack };
  }

  updateDirector(dt) {
    // no timer between waves: the next one starts when the player (every player in co-op) is ready
    if (this.phase === 'intermission') return;
    const n = this.wave;
    const scales = this.waveScales();
    // random live events
    this.liveT -= dt;
    if (this.liveT <= 0) {
      this.liveT = rand(35, 60);
      if (n >= 2 && Math.random() < 0.65 && this.zombies.count >= 3) this.triggerLive(pick(Object.keys(LIVE_EVENTS)), scales);
    }
    this.spawnT -= dt;
    // the wave ran out while an objective is still going: a trickle keeps up the pressure
    if (this.spawnT <= 0 && this.toSpawn <= 0 && this.objectives.blocksClear() && this.zombies.count < 4 + n / 2) this.toSpawn = 3;
    if (this.spawnT <= 0 && this.toSpawn > 0 && this.zombies.count < this.maxAlive()) {
      const room = this.maxAlive() - this.zombies.count;
      const pack = Math.min(this.toSpawn, room, Math.floor(rand(3, 5 + n / 2)));
      const sp = this.chooseSpawn();
      for (let i = 0; i < pack; i++) {
        const pos = _v1.set(sp.x + rand(-2.5, 2.5), sp.y, sp.z + rand(-2.5, 2.5));
        this.zombies.spawn(this.chooseType(), pos, scales);
      }
      this.toSpawn -= pack;
      this.spawnT = Math.max(1.4, 4.5 - n * 0.22) * rand(0.75, 1.25);
    }
    if (this.bossPending && this.toSpawn <= this.bossAt) {
      this.bossPending = false;
      const sp = this.chooseSpawn();
      const idx = Math.floor(n / 5) - 1;
      const type = BOSS_TYPES[idx % BOSS_TYPES.length];
      const T = ZTYPES[type];
      this.zombies.spawn(type, sp, { hpScale: (1 + (n / 5 - 1) * 0.6) * (1 + 0.6 * (this.coop.playerCount() - 1)), speedScale: 1, dmgScale: 1 + (n - 1) * 0.04 });
      const tips = { boss: 'Bring it down!', butcher: 'It charges. Sidestep and let it hit the walls!', queen: 'She summons ghouls. Kill her fast!', titan: 'Toxic aura. Keep your distance!' };
      this.bannerAll(T.name.toUpperCase(), tips[type], 3.2, 'boss');
      this.sfxAll('roar', sp, T.pitch);
    }
    if (this.toSpawn <= 0 && !this.bossPending && this.zombies.count === 0 && !this.objectives.blocksClear()) this.waveCleared();
  }

  // ---------------------------------------------------------------- combat
  falloff(t, s) {
    if (t <= s.range) return 1;
    return Math.max(0.35, 1 - ((t - s.range) / s.range) * 0.65);
  }

  shootRay(origin, dir, s, opts = {}) {
    if (this.versus.on) return this.versus.shootRay(origin, dir, s, opts);
    const wh = this.world.raycast(origin, dir, 260);
    const maxT = wh ? wh.t : 260;
    const hits = this.zombies.raycast(origin, dir, maxT, this._hits);
    let pen = s.pen, mul = 1;
    const end = _v2.copy(dir).multiplyScalar(maxT).add(origin);
    let stopped = false, exploded = false, hitSomething = false;
    let firstZ = null, firstPoint = null;
    const dmgBoost = this.powerups.rage > 0 ? 2 : 1;
    for (const h of hits) {
      const z = h.z;
      if (z === opts.exclude) continue;
      const partMul = h.part === 'head' ? s.headMult : h.part === 'legs' ? 0.75 : h.part === 'arm' ? 0.7 : 1;
      const dmg = s.damage * mul * partMul * this.falloff(h.t, s) * dmgBoost;
      const point = _v3.copy(dir).multiplyScalar(h.t).add(origin);
      const head = h.part === 'head';
      if (!firstZ) { firstZ = z; firstPoint = point.clone(); }
      const r = this.hitZombie(z, dmg, { part: h.part, side: h.side, dir, point, burn: s.burn });
      const killed = r.killed;
      this.effects.blood(point, dir, head ? 1.5 : 1);
      this.hud.damageNumber(point, r.dmg, head, killed, r.crit);
      this.hud.hitmarker(killed, head);
      this.audio.hit(head);
      hitSomething = true;
      if (s.explosive && !exploded) {
        exploded = true;
        this.explode(point.clone(), 2.3, s.damage * 0.5 * dmgBoost, { self: 0, small: true, source: 'bullet' });
      }
      if (pen <= 0) {
        end.copy(point);
        stopped = true;
        break;
      }
      pen--;
      mul *= 0.7;
    }
    if (!stopped && wh) {
      end.copy(wh.point);
      if (wh.barrel) {
        this.damageBarrel(wh.barrel, s.damage * dmgBoost * (wh.barrel.nest ? mul : 1));
        if (wh.barrel.nest) this.effects.blood(wh.point, dir, 1);
        else this.effects.impact(wh.point, wh.normal, true);
      } else {
        this.effects.impact(wh.point, wh.normal, !!wh.collider?.metal);
        if (Math.random() < 0.35) this.audio.impact(wh.point, !!wh.collider?.metal);
        this.traps.onImpact(wh.point);
      }
      if (s.explosive && !exploded) this.explode(wh.point.clone(), 2.3, s.damage * 0.5 * dmgBoost, { self: 0, small: true, source: 'bullet' });
    }
    if (opts.first && hitSomething) this.stats.hits++;
    if (opts.tracer && opts.muzzle) this.effects.tracer(opts.muzzle, end, s.tracer, s.pellets > 1 ? 0.009 : 0.015);
    if (opts.first) (this.lastShotEnd ||= new THREE.Vector3()).copy(end);
    // Ricochet Rounds: bounce once to the nearest other zombie at half damage
    const bounces = opts.ricochet ?? (this.player.perks.ricochet | 0);
    if (firstZ && bounces > 0 && (s.pellets <= 1 || Math.random() < 0.34)) {
      let best = null, bd = 15;
      for (const z of this.zombies.alive) {
        if (z === firstZ) continue;
        const d = z.hips.distanceTo(firstPoint);
        if (d < bd) { bd = d; best = z; }
      }
      if (best) {
        const aim = best.hips.clone().lerp(best.neck, 0.5);
        const d = aim.sub(firstPoint).normalize();
        const rs = { ...s, damage: s.damage * 0.5, pen: 0, explosive: false, pellets: 1, tracer: 0x9af6ff, range: 40 };
        this.shootRay(firstPoint, d, rs, { ricochet: bounces - 1, tracer: true, muzzle: firstPoint, exclude: firstZ });
      }
    }
  }

  /** Damage a zombie with perk/power-up effects. Returns { killed, dmg, crit }. */
  hitZombie(z, dmg, opts) {
    const perks = this.player.perks;
    let crit = false;
    if (perks.crit && Math.random() < 0.08 * perks.crit) { dmg *= 3; crit = true; }
    if (this.coop.client) {
      // the host owns the zombies: send the hit, show the flinch right away
      this.coop.sendHit(z, dmg, opts);
      this.zombies.flinch(z, dmg, opts.dir, opts.part);
      return { killed: false, dmg, crit };
    }
    if (this.powerups.oneshot > 0) dmg = z.T.boss ? dmg * 3 : Math.max(dmg, z.hp + 1);
    if (perks.cryo) this.zombies.slow(z, 0.8 + 0.7 * perks.cryo, 0.75);
    const killed = this.zombies.damage(z, dmg, { ...opts, owner: this.coop.myId });
    return { killed, dmg, crit };
  }

  /** Hurt a player: the local one directly, another one over the network. */
  damageTarget(t, amount, from, { shake = 0, push = null } = {}) {
    if (!t || t.dead) return;
    if (t.obj) { this.objectives.hurtGenerator(amount); return; }
    if (!t.local) { this.coop.hurt(t.id, amount, from, shake, push); return; }
    this.damagePlayer(amount, from);
    if (shake) this.player.addShake(shake);
    if (push) { const v = this.player.vel; v.x += push[0]; v.y = push[1]; v.z += push[2]; }
  }

  /** Everyone the zombies can go after: the local player, plus the other players in co-op. */
  targets() {
    const t = this._localTarget || (this._localTarget = { id: 0, local: true, pos: null, vel: null, dead: false, floor: 0, link: null });
    t.id = this.coop.myId;
    t.pos = this.player.pos;
    t.vel = this.player.vel;
    t.dead = this.player.dead;
    const list = this._targets || (this._targets = []);
    list.length = 0;
    list.push(t);
    if (this.coop.host) this.coop.addTargets(list);
    return list;
  }

  // messages every player sees (sent along in co-op)
  feedAll(text, cls) { this.hud.feed(text, cls); this.coop.emit({ t: 'feed', x: text, c: cls }); }
  bannerAll(text, sub, dur, cls) { this.hud.banner(text, sub, dur, cls); this.coop.emit({ t: 'banner', x: text, s: sub, d: dur, c: cls }); }
  sfxAll(kind, pos, a) {
    this.audio[kind]?.(pos, a);
    this.coop.emit({ t: 'sfx', k: kind, p: pos ? [pos.x, pos.y, pos.z] : 0, a });
  }

  /** Stormcaller: an arc that jumps between nearby zombies. */
  teslaFire(origin, fwd, s, muzzle) {
    if (this.versus.on) return this.versus.tesla(origin, fwd, s, muzzle);
    const range = s.range;
    const wh = this.world.raycast(origin, fwd, range);
    const maxT = wh ? wh.t : range;
    const hits = this.zombies.raycast(origin, fwd, maxT, this._hits);
    let first = hits.length ? hits[0].z : null;
    if (!first) {
      // a little aim assist: arcs leap to a zombie close to the crosshair
      let bc = 0.975;
      for (const z of this.zombies.alive) {
        const v = _v1.copy(z.hips).lerp(z.neck, 0.5).sub(origin);
        const d = v.length();
        if (d > range) continue;
        const c = v.dot(fwd) / d;
        if (c > bc && !this.world.raycast(origin, v.divideScalar(d), d - 0.5)) { bc = c; first = z; }
      }
    }
    const pts = [muzzle.clone()];
    if (!first) {
      pts.push(wh ? wh.point.clone() : origin.clone().addScaledVector(fwd, range * 0.6));
      this.effects.lightning(pts, 0.1, 0.022);
      if (wh) this.effects.impact(wh.point, wh.normal, true);
      if (wh?.barrel) this.damageBarrel(wh.barrel, s.damage * (this.powerups.rage > 0 ? 2 : 1));
      return;
    }
    const chain = [first];
    let cur = first;
    for (let i = 0; i < s.chains; i++) {
      let next = null, nd = s.chainRange;
      for (const z of this.zombies.alive) {
        if (chain.includes(z)) continue;
        const d = z.hips.distanceTo(cur.hips);
        if (d < nd) { nd = d; next = z; }
      }
      if (!next) break;
      chain.push(next);
      cur = next;
    }
    let dmg = s.damage * (this.powerups.rage > 0 ? 2 : 1);
    let anyKill = false;
    for (const z of chain) {
      const p = z.hips.clone().lerp(z.neck, 0.5);
      pts.push(p);
      const r = this.hitZombie(z, dmg, { part: 'body', dir: fwd.clone(), point: p, source: 'tesla', stagger: 0.45 });
      if (!z.T.noFlinch) z.stagger = Math.max(z.stagger, 0.45);
      this.hud.damageNumber(p, r.dmg, false, r.killed, r.crit);
      this.effects.impact(p, _v2.set(0, 1, 0), true);
      anyKill = anyKill || r.killed;
      dmg *= 0.82;
    }
    this.stats.hits++;
    this.hud.hitmarker(anyKill, false);
    this.effects.lightning(pts, 0.17, 0.034);
    this.effects.flash(pts[1], 0x60c0ff, 70, 0.16, 16);
    this.audio.zap(pts[1], 0.5);
  }

  launchArrow(pos, dir, a) {
    const mesh = this.arrowTpl.clone();
    mesh.position.copy(pos);
    mesh.lookAt(_v1.copy(pos).add(dir));
    this.scene.add(mesh);
    this.projectiles.push({ type: 'arrow', mesh, pos: pos.clone(), vel: dir.clone().multiplyScalar(a.speed), fuse: 6, ...a, dmgBoost: this.powerups.rage > 0 ? 2 : 1, hitSet: new Set(), counted: false });
    this.versus.shareProj('arrow', pos, dir.clone().multiplyScalar(a.speed), { b: a.burn ? 1 : 0 });
  }

  /** Versus: someone else's grenade, rocket or arrow in flight. Only for show: the blast and the hits come separately. */
  addGhostProjectile(m) {
    const pos = new THREE.Vector3(...m.p), vel = new THREE.Vector3(...m.v);
    let mesh;
    if (m.ty === 'arrow') {
      mesh = this.arrowTpl.clone();
      mesh.lookAt(_v1.copy(pos).add(vel));
    } else {
      mesh = new THREE.Mesh(this.grenadeGeo, m.ty === 'gl' ? this.glMat : this.grenadeMat);
      if (m.ty === 'gl') mesh.scale.set(0.8, 0.8, 1.6);
      mesh.castShadow = true;
    }
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.projectiles.push({ type: m.ty, mesh, pos, vel, fuse: m.ty === 'frag' ? m.f || 1.9 : 6, ghost: true, burn: !!m.b, travelled: 0, hitSet: new Set() });
  }

  updateArrow(p, dt) {
    p.vel.y -= 5.5 * dt;
    const speed = p.vel.length();
    const step = speed * dt;
    const dir = _v1.copy(p.vel).divideScalar(speed || 1);
    const wh = this.world.raycast(p.pos, dir, step);
    const maxT = wh ? wh.t : step;
    if (!p.ghost && this.versus.on && this.versus.arrowHits(p, dir, maxT)) return true;
    const zh = p.ghost ? [] : this.zombies.raycast(p.pos, dir, maxT, this._hits);
    for (const h of zh) {
      const z = h.z;
      if (p.hitSet.has(z)) continue;
      p.hitSet.add(z);
      const point = p.pos.clone().addScaledVector(dir, h.t);
      const head = h.part === 'head';
      const partMul = head ? p.headMult : h.part === 'legs' ? 0.75 : h.part === 'arm' ? 0.7 : 1;
      const r = this.hitZombie(z, p.damage * partMul * p.dmgBoost, { part: h.part, side: h.side, dir: dir.clone(), point, burn: p.burn, source: 'arrow' });
      this.effects.blood(point, dir, head ? 1.6 : 1.1);
      this.hud.damageNumber(point, r.dmg, head, r.killed, r.crit);
      this.hud.hitmarker(r.killed, head);
      this.audio.arrowHit(point, true);
      if (!p.counted) { p.counted = true; this.stats.hits++; }
      if (p.explosive) {
        this.explode(point.clone(), 3.0, p.damage * 0.65 * p.dmgBoost, { self: 0, small: true, source: 'arrow' });
        return true;
      }
      if (p.pen > 0) { p.pen--; p.damage *= 0.75; continue; }
      // stick the arrow into the body (it falls with the corpse)
      const bone = head ? z.bones.Head : h.part === 'legs' ? z.bones.Hips : z.bones.Spine2 || z.bones.Spine1;
      p.mesh.position.copy(point).addScaledVector(dir, 0.12);
      p.mesh.lookAt(_v2.copy(p.mesh.position).add(dir));
      p.mesh.updateMatrixWorld(true);
      if (bone && !(head && r.killed)) bone.attach(p.mesh);
      else this.scene.remove(p.mesh);
      return true;
    }
    if (wh) {
      p.mesh.position.copy(wh.point).addScaledVector(dir, 0.1);
      p.mesh.lookAt(_v2.copy(p.mesh.position).add(dir));
      this.effects.impact(wh.point, wh.normal, !!wh.collider?.metal);
      this.audio.arrowHit(wh.point, false);
      if (wh.barrel && !p.ghost) this.damageBarrel(wh.barrel, p.damage * p.dmgBoost);
      if (p.explosive && !p.ghost) { this.explode(wh.point.clone(), 3.0, p.damage * 0.65 * p.dmgBoost, { self: 10, small: true, source: 'arrow' }); this.scene.remove(p.mesh); }
      else this.stuck.push({ mesh: p.mesh, t: 12 });
      return true;
    }
    p.pos.addScaledVector(dir, step);
    p.mesh.position.copy(p.pos);
    p.mesh.lookAt(_v2.copy(p.pos).add(dir));
    if (p.burn && Math.random() < 0.7) this.effects.burnOn(p.pos);
    p.fuse -= dt;
    if (p.fuse <= 0) { this.scene.remove(p.mesh); return true; }
    return false;
  }

  /** Mid-wave random events. */
  triggerLive(id, scales) {
    const E = LIVE_EVENTS[id];
    const alive = this.targets().filter((t) => !t.dead);
    const P = (alive.length ? pick(alive) : this.targets()[0]).pos;
    if (E.dur) this.powerups[id] = E.dur;
    this.coop.emit({ t: 'live', id });
    if (id === 'airdrop') {
      let spot = null;
      for (let i = 0; i < 20 && !spot; i++) {
        const a = Math.random() * Math.PI * 2, r = rand(5, 10);
        const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
        const nav = this.world.floors[this.world.floorOf(P.y)].nav;
        const c = nav.cellOf(x, z);
        if (c >= 0 && !nav.blocked[c] && !this.world.linkAt(x, z, 1)) spot = new THREE.Vector3(x, this.world.groundBelow(x, P.y + 0.3, z), z);
      }
      if (!spot) spot = P.clone();
      this.spawnPickup(spot, 'ammo');
      this.spawnPickup(_v1.copy(spot).add(_v2.set(1.1, 0, 0.4)), pick(['health', 'rage', 'bottomless']));
      this.spawnPickup(_v1.copy(spot).add(_v2.set(-0.9, 0, 0.7)), pick(['health', 'rage', 'bottomless']));
      this.addFlare(spot);
      this.coop.emit({ t: 'flare', p: spot.toArray() });
    } else if (id === 'ambush') {
      const pts = this.world.spawnPoints.filter((p) => p.distanceTo(P) > 16).sort((a, b) => a.distanceTo(P) - b.distanceTo(P));
      const sp = pts[0] || this.chooseSpawn();
      for (let i = 0; i < 5 + Math.floor(this.wave / 3); i++) {
        this.zombies.spawn(Math.random() < 0.5 ? 'runner' : 'walker', _v1.set(sp.x + rand(-2.5, 2.5), sp.y, sp.z + rand(-2.5, 2.5)), scales);
      }
      this.audio.groan(sp, 0.8, 2);
    }
    this.hud.banner(E.name, E.desc, 2.6, 'event' + (E.good ? ' good' : ''));
    this.audio.eventCue(!!E.good);
  }

  addFlare(spot) {
    this.flares.push({ pos: spot.clone().setY(spot.y + 0.6), t: 8 });
    this.effects.flash(_v1.copy(spot).setY(spot.y + 2), 0x60ff80, 80, 0.6, 20);
  }

  /** Co-op client: a mid-wave event the host rolled. */
  netLive(id) {
    const E = LIVE_EVENTS[id];
    if (!E) return;
    if (E.dur) this.powerups[id] = E.dur;
    this.hud.banner(E.name, E.desc, 2.6, 'event' + (E.good ? ' good' : ''));
    this.audio.eventCue(!!E.good);
  }

  meleeAttack() {
    if (this.versus.on) return this.versus.melee();
    const cam = this.camera;
    const fwd = cam.getWorldDirection(_v1).setY(0).normalize();
    const P = this.player.pos;
    const targets = this.zombies.alive
      .map((z) => ({ z, d: Math.hypot(z.pos.x - P.x, z.pos.z - P.z) }))
      .filter(({ z, d }) => d < 2.3 + z.radius && ((z.pos.x - P.x) * fwd.x + (z.pos.z - P.z) * fwd.z) / (d || 1) > 0.45)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2);
    const dmgBoost = this.powerups.rage > 0 ? 2 : 1;
    for (const { z } of targets) {
      const dir = _v2.set(z.pos.x - P.x, 0, z.pos.z - P.z).normalize();
      const hr = this.hitZombie(z, 150 * dmgBoost, { part: 'body', dir: dir.clone(), source: 'melee', stagger: z.T.noFlinch ? 0.1 : 0.6, push: z.T.noFlinch ? 0.1 : 0.7 });
      const killed = hr.killed;
      if (!killed) {
        z.stagger = z.T.noFlinch ? 0.1 : 0.6;
        z.pos.addScaledVector(dir, z.T.noFlinch ? 0.1 : 0.7);
      }
      this.effects.blood(_v3.copy(z.hips).addScaledVector(dir, -0.2), dir, 1.4);
      this.hud.hitmarker(killed, false);
      this.hud.damageNumber(z.headC, hr.dmg, false, killed, hr.crit);
      this.audio.hit(false);
      this.player.addShake(0.22);
      this.audio.meleeHit(_v3.copy(z.hips));
    }
    let nest = false;
    for (const b of this.world.barrels) {
      if (!b.nest || !b.alive || Math.abs(b.home.y - P.y) > 1.5) continue;
      const dx = b.pos.x - P.x, dz = b.pos.z - P.z, d = Math.hypot(dx, dz);
      if (d > 2.7 || (dx * fwd.x + dz * fwd.z) / (d || 1) < 0.45) continue;
      nest = true;
      this.effects.blood(_v3.copy(b.pos), _v2.set(dx, 0, dz).normalize(), 1.4);
      this.audio.meleeHit(b.pos);
      this.damageBarrel(b, 150 * dmgBoost);
    }
    return nest || targets.length > 0;
  }

  damagePlayer(amount, from) {
    this.player.takeDamage(amount, from);
  }

  /**
   * owner: the player whose explosion it is (co-op kill credit); hurtAll: barrels and mines hurt
   * every player in range, other explosions only their owner.
   */
  explode(pos, radius, damage, { self = 0, small = false, source = 'explosion', owner, hurtAll = false } = {}) {
    const co = this.coop;
    if (this.versus.on && owner === undefined) this.versus.splash(pos, radius, damage, source);
    if (co.client && owner === undefined) {
      // our own explosion: show it and hurt ourselves here, the host damages the zombies
      this.explodeFx(pos, radius, small, self);
      co.send({ t: 'boom', p: [pos.x, pos.y, pos.z], r: radius, d: damage, sm: small ? 1 : 0, src: source });
      return;
    }
    if (owner === undefined) owner = co.myId;
    const mine = owner === co.myId || hurtAll;
    if (co.host) co.emit({ t: 'boom', p: [pos.x, pos.y, pos.z], r: radius, sm: small ? 1 : 0, self: hurtAll ? self : 0 }, false, hurtAll ? undefined : owner);
    this.effects.explosion(pos, small ? radius * 0.6 : radius, 0xff8a30, small);
    this.traps.onExplosion(pos, radius);
    this.audio.explosion(pos, small ? 0.45 : 1);
    for (const z of [...this.zombies.alive]) {
      const d = Math.hypot(z.hips.x - pos.x, z.hips.y - pos.y, z.hips.z - pos.z);
      if (d > radius + z.radius) continue;
      const f = Math.max(0.25, 1 - d / (radius + 0.5));
      const dir = new THREE.Vector3(z.pos.x - pos.x, 0, z.pos.z - pos.z);
      if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
      dir.normalize();
      const dmg = damage * f;
      const killed = this.zombies.damage(z, dmg, { part: 'body', dir, explosive: true, source, owner });
      if (!small) this.hud.damageNumber(z.headC, dmg, false, killed);
      if (killed || !small) this.hud.hitmarker(killed, false);
    }
    for (const b of this.world.barrels) {
      if (!b.alive) continue;
      const d = b.pos.distanceTo(pos);
      if (b.nest) {
        if (d < radius + 0.7) this.objectives.hitNest(b, damage * clamp(1 - (d - 0.7) / (radius + 0.5), 0.25, 1), owner);
        continue;
      }
      if (d < radius * 0.9 && d > 0.2) this.barrelQueue.push({ b, t: 0.12 + Math.random() * 0.1 });
    }
    const P = this.player.pos;
    const dp = Math.hypot(P.x - pos.x, P.y + 1 - pos.y, P.z - pos.z);
    if (mine && self > 0 && dp < radius && !this.player.dead) this.damagePlayer(self * (1 - dp / radius) + 5, pos);
    this.player.addShake(clamp((small ? 0.3 : 1.2) - dp / (small ? 30 : 40), 0, 1));
  }

  /** The look and feel of an explosion without its damage to zombies (co-op clients). */
  explodeFx(pos, radius, small, self = 0) {
    this.effects.explosion(pos, small ? radius * 0.6 : radius, 0xff8a30, small);
    this.audio.explosion(pos, small ? 0.45 : 1);
    const P = this.player.pos;
    const dp = Math.hypot(P.x - pos.x, P.y + 1 - pos.y, P.z - pos.z);
    if (self > 0 && dp < radius && !this.player.dead) this.damagePlayer(self * (1 - dp / radius) + 5, pos);
    this.player.addShake(clamp((small ? 0.3 : 1.2) - dp / (small ? 30 : 40), 0, 1));
  }

  damageBarrel(b, amount, owner = this.coop.myId) {
    if (!b.alive) return;
    if (b.nest) { this.objectives.hitNest(b, amount, owner); return; }
    if (this.coop.client) { this.coop.send({ t: 'barrel', i: this.world.barrels.indexOf(b), d: amount }); return; }
    b.lastOwner = owner;
    b.hp -= amount;
    if (b.hp <= 0) this.explodeBarrel(b);
  }

  explodeBarrel(b) {
    if (!b.alive) return;
    b.alive = false;
    b.obj.visible = false;
    const p = new THREE.Vector3(b.pos.x, b.pos.y - 0.1, b.pos.z);
    this.coop.emit({ t: 'brl', i: this.world.barrels.indexOf(b) });
    this.explode(p, 6.5, 400, { self: 45, source: 'barrel', owner: b.lastOwner, hurtAll: true });
    this.tempFires.push({ pos: new THREE.Vector3(b.pos.x, b.pos.y - 0.5, b.pos.z), t: 5 });
  }

  bloaterExplode(z) {
    const p = z.hips.clone();
    const big = z.T.boss ? 2 : 1, R = 4.5 * big;
    this.coop.emit({ t: 'gas', p: p.toArray(), b: big });
    this.effects.gasBurst(p, R);
    if (big > 1) { this.effects.gasBurst(p.clone().add(_v1.set(1.5, 0, 0)), R * 0.7); for (let i = 0; i < 6; i++) this.zombies.addPuddle(p.x + rand(-4, 4), p.z + rand(-4, 4), rand(1.5, 2.8), 9, 9, z.baseY); }
    this.audio.explosion(p, 0.7 * big);
    this.audio.gore(p);
    for (const o of [...this.zombies.alive]) {
      const d = o.pos.distanceTo(p);
      if (d < R) this.zombies.damage(o, 200 * big * (1 - d / (R + 0.5)), { part: 'body', dir: o.pos.clone().sub(p).setY(0).normalize(), explosive: true, source: 'gas' });
    }
    this.gasHurt(p, big);
  }

  /** A bloater burst near the local player. Co-op clients get only this part (plus the look). */
  gasHurt(p, big) {
    const R = 4.5 * big;
    const dp = this.player.pos.distanceTo(p);
    if (dp < R - 0.5 && !this.player.dead) this.damagePlayer((28 * (1 - dp / (R - 0.5)) + 4) * big, p);
    this.player.addShake(clamp(0.8 - dp / 25, 0, 1));
  }

  gasFx(p, big) {
    const R = 4.5 * big;
    this.effects.gasBurst(p, R);
    if (big > 1) this.effects.gasBurst(p.clone().add(_v1.set(1.5, 0, 0)), R * 0.7);
    this.audio.explosion(p, 0.7 * big);
    this.audio.gore(p);
    this.gasHurt(p, big);
  }

  onZombieKilled(z, opts) {
    this.objectives.onZombieKilled(z);
    const head = opts.part === 'head';
    const owner = opts.owner ?? z.lastOwner ?? this.coop.myId;
    let reward = z.T.reward + (head ? Math.round(z.T.reward * 0.5) : 0);
    if (opts.source === 'melee') reward = Math.round(reward * 1.5);
    reward = Math.round(reward * this.mods.cash);
    const credit = { r: reward, h: head ? 1 : 0, b: z.T.boss ? 1 : 0, src: opts.source || '', bn: z.T.boss ? z.T.name : '' };
    if (owner === this.coop.myId) this.creditKill(credit);
    else this.coop.credit(owner, credit);
    const perks = this.coop.perksOf(owner);
    if (perks.chain && !z.T.boss && !z.T.explodes && Math.random() < 0.12 * perks.chain) this.chainQueue.push({ pos: z.hips.clone(), t: 0.15, owner });
    if (z.T.boss) {
      this.spawnPickup(z.pos, 'ammo');
      this.spawnPickup(_v1.copy(z.pos).add(_v2.set(1.2, 0, 0)), 'rage');
      this.spawnPickup(_v1.copy(z.pos).add(_v2.set(-1.2, 0, 0)), 'health');
    } else {
      const chance = ({ brute: 0.35, bloater: 0.12, spitter: 0.14, screamer: 0.2 }[z.type] ?? 0.045) * this.mods.drops * (1 + 0.6 * (perks.scavenger | 0));
      if (Math.random() < chance) this.spawnPickup(z.pos);
    }
  }

  /** A kill this player made: stats, combo, cash, mastery. c = { r: reward, h: head, b: boss, src, bn: boss name } */
  creditKill(c) {
    const head = !!c.h, opts = { source: c.src };
    const z = { T: { boss: !!c.b, name: c.bn } };
    this.stats.kills++;
    if (head) this.stats.headshots++;
    lifeAdd('kills');
    if (head) lifeAdd('headshots');
    if (z.T.boss) lifeAdd('bosses');
    // weapon mastery: kills made with the gun in hand
    const wid = this.weapons.currentId;
    if (wid && !['fire', 'gas', 'barrel', 'chain', 'melee', 'trap'].includes(opts.source)) {
      const lv = addWeaponXP(wid, 1 + (head ? 0.5 : 0) + (z.T.boss ? 20 : 0));
      if (lv) {
        this.weapons.restat(wid);
        this.hud.feed(`${WEAPONS[wid].name} reached mastery level ${lv}${lv === 10 ? ' — prestige available in the armory!' : ''}`, 'combo');
        this.audio.eventCue(true);
      }
    }
    if (this.time - this.lastKillT < 2.5) this.combo++;
    else this.combo = 1;
    this.lastKillT = this.time;
    this.comboT = 2.5;
    const reward = c.r * (this.powerups.cashrush > 0 ? 2 : 1);
    const perks = this.player.perks;
    if (perks.vampire && !this.player.dead) this.player.heal((head ? 7 : 3) * perks.vampire);
    if (this.coop.client && opts.source !== 'fire') this.hud.hitmarker(true, head);
    this.cash += reward;
    this.stats.earned += reward;
    this.score += reward * Math.min(10, this.combo);
    this.hud.cashPopup(reward, head ? 'HEADSHOT' : opts.source === 'melee' ? 'MELEE' : '');
    if (opts.source !== 'fire') this.audio.killConfirm();
    if (z.T.boss) this.hud.banner(z.T.name.toUpperCase() + ' SLAIN', `+${reward}`, 3, 'clear');
    lifeMax('bestCombo', this.combo);
    if (this.combo === 5 || this.combo === 10 || this.combo === 20) this.hud.feed(`${this.combo}x KILL COMBO!`, 'combo');
  }

  onPlayerDeath() {
    if (this.versus.on) return this.versus.onLocalDeath();
    this.audio.groan(this.player.pos, 0.6, 2);
    if (this.coop.active) {
      // co-op: watch the others; back in the fight when the wave is cleared
      this.hud.banner('YOU DIED', 'Spectating · you come back when the wave is cleared', 4, 'dead');
      this.coop.onLocalDeath();
      return;
    }
    this.hud.banner('YOU DIED', `Wave ${this.wave} · ${this.stats.kills} kills`, 3, 'dead');
    this.deathTimer = 2.8;
    clearRun(this.runId); // no second chance from the save
  }

  gameOver() {
    if (this.state === 'over') return;
    this.state = 'over';
    this.input.unlock();
    this.hud.show(false);
    this.shopOpen = false;
    this.shop.close();
    $('pause').classList.add('hidden');
    this.paused = false;
    const again = document.querySelector('#gameover [data-ui="again"]');
    again.style.display = this.coop.client ? 'none' : '';
    again.textContent = this.coop.host ? 'PLAY AGAIN (EVERYONE)' : 'PLAY AGAIN';
    $('gameover').querySelector('h2').textContent = this.coop.active ? 'SQUAD WIPED' : 'YOU DIED';
    $('gameover').querySelector('h2').className = 'red';
    const s = this.stats;
    const acc = s.shots ? Math.round((s.hits / s.shots) * 100) : 0;
    if (this.wave > this.best.wave || (this.wave === this.best.wave && this.score > this.best.score)) {
      this.best = { wave: this.wave, score: this.score, kills: s.kills };
      saveBest(this.best);
    }
    const run = submitRun(this.world.mapId, { wave: this.wave, score: this.score, kills: s.kills, earned: s.earned, time: (performance.now() - (this.runStart || performance.now())) / 1000 });
    const newBest = run.newBest;
    $('go-stats').innerHTML = `
      <div><b>${this.wave}</b><span>Wave reached</span></div>
      <div><b>${this.score.toLocaleString()}</b><span>Score</span></div>
      <div><b>${s.kills}</b><span>Kills</span></div>
      <div><b>${s.headshots}</b><span>Headshots</span></div>
      <div><b>${acc}%</b><span>Accuracy</span></div>
      <div><b>$${s.earned.toLocaleString()}</b><span>Cash earned</span></div>`;
    $('go-best').textContent = newBest ? `NEW RECORD ON ${this.world.def.name.toUpperCase()}!` : `${this.world.def.name} record: wave ${run.record.wave} · ${run.record.score.toLocaleString()} pts`;
    $('gameover').classList.remove('hidden');
  }

  // ---------------------------------------------------------------- projectiles & pickups
  throwGrenade() {
    if (this.grenades <= 0 || this.weapons.throwT > 0 || this.player.dead) return;
    this.grenades--;
    this.weapons.throwT = 0.45;
    const cam = this.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    const pos = cam.position.clone().addScaledVector(dir, 0.5).add(_v1.set(0, -0.15, 0));
    const vel = dir.multiplyScalar(17).add(_v1.set(0, 4, 0)).addScaledVector(this.player.vel, 0.5);
    const mesh = new THREE.Mesh(this.grenadeGeo, this.grenadeMat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.projectiles.push({ type: 'frag', mesh, pos, vel, fuse: 1.9 });
    this.versus.shareProj('frag', pos, vel, { f: 1.9 });
    this.audio.whoosh();
  }

  launchGrenade(pos, dir, s) {
    const mesh = new THREE.Mesh(this.grenadeGeo, this.glMat);
    mesh.scale.set(0.8, 0.8, 1.6);
    this.scene.add(mesh);
    const dmg = s.damage * (this.powerups.rage > 0 ? 2 : 1);
    const vel = dir.clone().multiplyScalar(42).add(_v1.set(0, 1.5, 0));
    this.projectiles.push({ type: 'gl', mesh, pos: pos.clone(), vel, fuse: 6, damage: dmg, radius: s.radius, travelled: 0 });
    this.versus.shareProj('gl', pos, vel);
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.type === 'arrow') {
        if (this.updateArrow(p, dt)) this.projectiles.splice(i, 1);
        continue;
      }
      p.vel.y -= (p.type === 'gl' ? 9 : 18) * dt;
      const speed = p.vel.length();
      const step = speed * dt;
      const dir = _v1.copy(p.vel).divideScalar(speed || 1);
      let boom = false;
      const wh = this.world.raycast(p.pos, dir, step + 0.07);
      if (p.type === 'gl') {
        p.travelled += step;
        const zh = p.ghost ? [] : this.versus.on ? this.versus.raycast(p.pos, dir, step + 0.3) : this.zombies.raycast(p.pos, dir, step + 0.3, this._hits);
        if (zh.length) { p.pos.addScaledVector(dir, zh[0].t); boom = true; }
        else if (wh) { p.pos.copy(wh.point).addScaledVector(wh.normal, 0.1); boom = true; }
        else p.pos.addScaledVector(dir, step);
        if (Math.random() < 0.6) this.effects.smoke.emit(p.pos.x, p.pos.y, p.pos.z, 0, 0.3, 0, 0.6, 0.1, 0.4, 0xcccccc, 0.4, 0x888888, 0, 0, 1);
      } else {
        if (wh) {
          const n = wh.normal;
          const vn = p.vel.dot(n);
          p.vel.addScaledVector(n, -2 * vn).multiplyScalar(0.45);
          p.pos.copy(wh.point).addScaledVector(n, 0.07);
          if (Math.abs(vn) > 2) this.audio.bounce(p.pos);
        } else p.pos.addScaledVector(dir, step);
        if (p.pos.y < 0.06) { p.pos.y = 0.06; p.vel.y = Math.abs(p.vel.y) * 0.4; p.vel.x *= 0.7; p.vel.z *= 0.7; }
      }
      p.fuse -= dt;
      if (p.fuse <= 0) boom = true;
      p.mesh.position.copy(p.pos);
      if (p.type === 'gl') p.mesh.lookAt(_v2.copy(p.pos).add(p.vel));
      else p.mesh.rotation.x += dt * 10;
      if (boom) {
        if (p.ghost) { /* someone else's: their blast arrives over the network */ }
        else if (p.type === 'gl') this.explode(p.pos.clone(), p.radius, p.damage, { self: p.travelled < 6 ? 30 : 20, source: 'gl' });
        else this.explode(p.pos.clone(), 6.5, 320 * (this.powerups.rage > 0 ? 2 : 1), { self: 40, source: 'frag' });
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  spawnPickup(pos, type = null) {
    if (!type) {
      const r = Math.random();
      type = r < 0.38 ? 'ammo' : r < 0.62 ? 'health' : r < 0.82 ? 'rage' : 'bottomless';
    }
    const gy = this.world.groundBelow(pos.x, pos.y + 0.3, pos.z) + 0.6;
    const id = ++this.pickupSeq;
    const t = 25 + 8 * (this.player.perks.scavenger | 0);
    this.coop.emit({ t: 'pk+', i: id, ty: type, p: [pos.x, gy, pos.z], l: t });
    this.addPickup(id, type, pos.x, gy, pos.z, t);
  }

  addPickup(id, type, x, y, z, t) {
    const mesh = new THREE.Mesh(this.pickupGeo, this.pickupMats[type]);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.pickups.push({ id, type, mesh, t, base: new THREE.Vector3(x, y, z) });
  }

  /** Co-op: a pickup was taken (by = player id) or timed out (by = -1). */
  removePickup(id, by) {
    const i = this.pickups.findIndex((k) => k.id === id);
    if (i < 0) return;
    const k = this.pickups[i];
    this.scene.remove(k.mesh);
    this.pickups.splice(i, 1);
    if (by === this.coop.myId) this.applyPickup(k.type);
  }

  updatePickups(dt) {
    const P = this.player.pos;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const k = this.pickups[i];
      k.t -= dt;
      k.mesh.rotation.y += dt * 2;
      k.mesh.position.y = k.base.y + Math.sin(this.time * 3 + i) * 0.1;
      k.mesh.visible = k.t > 5 || Math.sin(this.time * 18) > 0;
      if (Math.random() < dt * 12) this.effects.pickupGlow(k.mesh.position, new THREE.Color(PICKUPS[k.type].color));
      if (this.coop.client) continue; // the host says who took it
      let by = k.t <= 0 ? -1 : null;
      for (const tg of by === null ? this.targets() : []) {
        const Q = tg.pos;
        if (!tg.dead && Math.hypot(Q.x - k.base.x, Q.z - k.base.z) < 1.3 && Math.abs(Q.y + 0.6 - k.base.y) < 1.6) { by = tg.id; break; }
      }
      if (by !== null) {
        this.coop.emit({ t: 'pk-', i: k.id, by });
        this.removePickup(k.id, by);
      }
    }
  }

  applyPickup(type) {
    const P = PICKUPS[type];
    if (type === 'ammo') { this.weapons.refillAll(); this.grenades = Math.min(8, this.grenades + 1); }
    else if (type === 'health') this.player.heal(60);
    else if (type === 'rage') this.powerups.rage = 15;
    else if (type === 'bottomless') this.powerups.bottomless = 12;
    this.audio.pickup();
    this.hud.feed(P.label + '!', 'pickup');
  }

  muzzleFlashLight(pos, color = 0xffb060) {
    this.muzzleLight.color.set(color);
    this.muzzleLight.position.copy(pos);
    this.muzzleLight.intensity = 22;
    this.vmFlash.intensity = 0.5;
  }

  ejectShell(pos, right, shotgun = false) {
    const e = this.effects;
    const v = right.clone().multiplyScalar(rand(1.5, 2.5)).add(_v3.set(rand(-0.3, 0.3), rand(1.5, 2.5), rand(-0.3, 0.3)));
    e.goo.emit(pos.x + right.x * 0.1, pos.y - 0.02, pos.z + right.z * 0.1, v.x, v.y, v.z, 0.7, shotgun ? 0.05 : 0.03, shotgun ? 0.05 : 0.03,
      shotgun ? 0xa02020 : 0xc8a040, 1, shotgun ? 0x601010 : 0x8a6a20, 1, 12, 0.2, 20);
  }

  updateLaser() {
    const w = this.weapons.cur;
    const on = w && w.info.laser && w.info.laser.visible && this.weapons.root.visible && this.state === 'play' && !this.player.dead;
    this.laserDot.visible = !!on;
    if (!on) return;
    const cam = this.camera;
    const dir = cam.getWorldDirection(_v1);
    const wh = this.world.raycast(cam.position, dir, 60);
    let t = wh ? wh.t : 60;
    const zh = this.zombies.raycast(cam.position, dir, t, this._hits);
    if (zh.length) t = zh[0].t;
    if (t >= 60) { this.laserDot.visible = false; return; }
    this.laserDot.position.copy(cam.position).addScaledVector(dir, t - 0.05);
    this.laserDot.scale.setScalar(0.05 + t * 0.004);
  }

  // ---------------------------------------------------------------- loop
  loop() {
    const now = performance.now();
    let dt = (now - this.last) / 1000;
    this.last = now;
    this.countFps(dt);
    dt = Math.min(dt, 0.05);
    // co-op games keep running behind the pause menu
    if (this.state === 'play' && (!this.paused || this.coop.active)) this.update(dt);
    else if (this.state === 'menu' || this.state === 'over') this.updateMenu(dt);
    this.audio.updateMusic(dt, this.musicMood());
    this.render();
    this.input.endFrame();
  }

  showFps() {
    $('fps').classList.toggle('hidden', !settings.showFps);
  }

  /** Frames per second, averaged over half a second. */
  countFps(dt) {
    const f = this._fps || (this._fps = { n: 0, t: 0 });
    if (dt > 1) { f.n = f.t = 0; return; } // the tab was in the background
    f.n++;
    f.t += dt;
    if (f.t < 0.5) return;
    if (settings.showFps) {
      const v = Math.round(f.n / f.t), e = $('fps');
      e.textContent = v + ' FPS';
      e.className = v < 30 ? 'bad' : v < 50 ? 'mid' : '';
    }
    f.n = f.t = 0;
  }

  /** What the soundtrack should be doing right now. */
  musicMood() {
    const m = this._mood || (this._mood = { mode: 'menu', intensity: 0, duck: 1 });
    m.duck = 1;
    m.intensity = 0;
    if (this.state !== 'play') { m.mode = this.state === 'over' ? 'over' : 'menu'; return m; }
    const p = this.player;
    if (p.dead) { m.mode = 'over'; return m; }
    if (this.paused) m.duck = 0.35;
    else if (this.shopOpen) m.duck = 0.7;
    if (this.versus.on) { m.mode = 'wave'; m.intensity = p.health < 35 ? 0.5 : 0.3; return m; }
    if (this.phase !== 'wave') { m.mode = 'calm'; return m; }
    let near = 0, boss = false;
    for (const z of this.zombies.alive) {
      if (z.dead) continue;
      if (z.T.boss) boss = true;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < 196) near += d2 < 36 ? 1.6 : 1;
    }
    m.mode = boss ? 'boss' : 'wave';
    m.intensity = clamp(0.22 + Math.min(0.5, near * 0.065) + (this.zombies.count > 18 ? 0.1 : 0) + (p.health < p.maxHealth * 0.35 ? 0.2 : 0), 0, 1);
    return m;
  }

  update(dt) {
    this.time += dt;
    const p = this.player;
    // pointer-lock watchdog: the browser refuses to re-lock after Esc (no user gesture),
    // so instead of leaving the player stuck without mouse look, fall back to the pause menu
    if (!this.paused && !this.shopOpen && !p.dead && !this.input.locked) {
      this.unlockedT = (this.unlockedT || 0) + dt;
      if (this.unlockedT > 0.35) { this.unlockedT = 0; this.pause(); if (!this.coop.active) return; }
    } else this.unlockedT = 0;
    if (this.paused) p.update(dt, IDLE_INPUT, 1, 0);
    else if (!this.shopOpen) {
      // versus: frozen at the spawn before a round (mouse look only)
      p.update(dt, this.versus.frozen ? this.versus.frozenInput(this.input) : this.input, this.weapons.cur ? this.weapons.cur.stats.move : 1, this.weapons.adsEase);
      this.weapons.update(dt);
      if (this.input.actHit('grenade') && !this.versus.holdFire) this.throwGrenade();
    }
    this.coop.update(dt);
    if (this.versus.on) this.versus.update(dt);
    this.navT -= dt;
    if (this.navT <= 0 && !this.versus.on) {
      this.world.updateNav(this.targets());
      this.navT = 0.25;
    }
    this.zombies.update(dt);
    this.traps.update(dt);
    if (!this.versus.on) this.objectives.update(dt);
    if (!this.coop.client && !this.versus.on && this.targets().some((t) => !t.dead)) this.updateDirector(dt);
    this.updateProjectiles(dt);
    this.updatePickups(dt);

    for (let i = this.barrelQueue.length - 1; i >= 0; i--) {
      const q = this.barrelQueue[i];
      q.t -= dt;
      if (q.t <= 0) {
        this.barrelQueue.splice(i, 1);
        this.explodeBarrel(q.b);
      }
    }
    for (let i = this.tempFires.length - 1; i >= 0; i--) {
      const f = this.tempFires[i];
      f.t -= dt;
      this.effects.fire(f.pos, Math.min(1, f.t / 2) * 0.9, dt);
      if (f.t <= 0) this.tempFires.splice(i, 1);
    }
    for (const f of this.world.fires) this.effects.fire(f.pos, f.scale, dt);
    for (let i = this.chainQueue.length - 1; i >= 0; i--) {
      const q = this.chainQueue[i];
      q.t -= dt;
      if (q.t <= 0) {
        this.chainQueue.splice(i, 1);
        this.explode(q.pos, 3.8, 180 * (this.powerups.rage > 0 ? 2 : 1), { self: 0, small: true, source: 'chain', owner: q.owner });
      }
    }
    for (let i = this.stuck.length - 1; i >= 0; i--) {
      const a = this.stuck[i];
      a.t -= dt;
      if (a.t <= 0) { this.scene.remove(a.mesh); this.stuck.splice(i, 1); }
    }
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const fl = this.flares[i];
      fl.t -= dt;
      if (Math.random() < dt * 30) this.effects.smoke.emit(fl.pos.x, fl.pos.y, fl.pos.z, rand(-0.2, 0.2), rand(1.5, 2.5), rand(-0.2, 0.2), rand(1.5, 2.5), 0.3, 1.6, 0x60ff70, 0.5, 0x205a20, 0, 0, 1);
      if (fl.t <= 0) this.flares.splice(i, 1);
    }
    this.zombies.speedMul = this.powerups.bloodlust > 0 ? 1.3 : 1;

    for (const k of Object.keys(this.powerups)) this.powerups[k] = Math.max(0, this.powerups[k] - dt);
    this.comboT = Math.max(0, this.comboT - dt);
    if (this.comboT <= 0) this.combo = 0;

    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 500);
    this.vmFlash.intensity = Math.max(0, this.vmFlash.intensity - dt * 12);

    // camera FOV (zoom while aiming)
    const zoom = this.weapons.currentZoom();
    const fov = (settings.fov + p.sprintK * 7 + p.slideK * 10) / zoom;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    const vmf = 62 - 8 * this.weapons.adsEase;
    if (Math.abs(this.vmCamera.fov - vmf) > 0.01) {
      this.vmCamera.fov = vmf;
      this.vmCamera.updateProjectionMatrix();
    }

    this.lamps.update(dt, this.world, this.camera.position); // the camera also follows teammates when spectating
    this.world.update(dt, this.camera.position, p.pos);
    this.effects.update(dt);
    this.updateLaser();
    this.audio.updateListener(this.camera);
    this.hud.update(dt);
    if (this.shopOpen && Math.floor(this.time * 2) !== this._shopTick) {
      this._shopTick = Math.floor(this.time * 2);
      $('shop-wave').innerHTML = this.shop.waveText();
    }

    if (p.dead && this.deathTimer !== undefined) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) {
        this.deathTimer = undefined;
        this.gameOver();
      }
    }
  }

  updateMenu(dt) {
    this.time += dt;
    const t = this.time * 0.05;
    this.camera.fov = 60;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(Math.sin(t) * 26, 9 + Math.sin(t * 2) * 1.5, Math.cos(t) * 26);
    this.camera.lookAt(0, 2.5, 0);
    this.weapons.root.visible = false;
    this.laserDot.visible = false;
    this.lamps.update(dt, this.world, _v1.set(this.camera.position.x * 0.4, 1, this.camera.position.z * 0.4));
    this.world.update(dt, this.camera.position, _v1.set(0, 0, 0));
    for (const f of this.world.fires) this.effects.fire(f.pos, f.scale, dt);
    this.effects.update(dt);
  }

  render() {
    const h = this.composer.renderTarget1.height;
    this.effects.setScale(h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)));
    const showVM = this.state === 'play';
    this.vmScene.visible = showVM;
    const gu = this.grade.uniforms;
    gu.uTime.value = this.time;
    gu.uRedMood.value = this.mods && this.mods.red && this.state === 'play' ? 0.35 : 0;
    gu.uGrain.value = settings.quality === 'low' ? 0 : 0.045;
    this.syncLights();
    // the mirror and the main view share one update of the (large) scene graph
    this.scene.updateMatrixWorld();
    this.scene.matrixWorldAutoUpdate = false;
    this.mirror.render(this.renderer, this.scene, this.camera, [...this.world.mirrorHide, this.world.rain, this.effects.bloodDecals.mesh, this.effects.holes.mesh], [...this.zombies.alive, ...this.zombies.dying]);
    this.composer.render();
    this.scene.matrixWorldAutoUpdate = true;
  }
}

