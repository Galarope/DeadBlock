import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER, SLOTS, computeStats, defaultLoadout, ATTACHMENTS, slotKey } from './defs.js';
import { masteryBonus } from '../progress.js';
import { buildGun, disposeGun } from './gunModel.js';
import { clamp, damp, lerp, rand, smooth, approach } from '../util.js';
import { SKINS, skinUniforms } from './skins.js';

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mz = new THREE.Vector3();
const _org = new THREE.Vector3();
const _hand = new THREE.Vector3();
const _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3();
/** Piecewise path through keyframes [[t, vec3], ...] with smooth easing between keys. */
function path(out, r, keys) {
  if (r <= keys[0][0]) return out.copy(keys[0][1]);
  for (let i = 1; i < keys.length; i++) {
    if (r <= keys[i][0]) {
      const k = smooth((r - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
      return out.copy(keys[i - 1][1]).lerp(keys[i][1], k);
    }
  }
  return out.copy(keys[keys.length - 1][1]);
}

// Melee keyframes (seconds since the swing started)
const MELEE_T = 0.56;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// wind-up: pull back with the muzzle rising; strike: drive the stock forward into the centre of the screen
const MELEE_POS = [[0, V(0, 0, 0)], [0.12, V(0.06, -0.06, 0.1)], [0.19, V(-0.1, 0.3, -0.46)], [0.3, V(-0.1, 0.27, -0.4)], [0.56, V(0, 0, 0)]];
const MELEE_ROT = [[0, V(0, 0, 0)], [0.12, V(0.6, 0.12, 0.3)], [0.19, V(1.6, 0.18, 0.22)], [0.3, V(1.65, 0.2, 0.25)], [0.56, V(0, 0, 0)]];
const _mp = new THREE.Vector3(), _mr = new THREE.Vector3();

export class WeaponController {
  constructor(game) {
    this.game = game;
    this.root = new THREE.Group();
    game.vmScene.add(this.root);
    this.owned = {};
    this.currentId = null;
    this.lastId = null;
    this.resetState();
  }

  resetState() {
    this.ads = 0;
    this.adsEase = 0;
    this.fireCd = 0;
    this.reloading = false;
    this.reloadT = 0;
    this.reloadTotal = 1;
    this.shellT = 0;
    this.shellBob = 0;
    this.switchK = 0;
    this.switchDir = 0;
    this.pendingId = null;
    this.kick = 0;
    this.bloom = 0;
    this.sprintK = 0;
    this.meleeT = 0;
    this.meleeHit = false;
    this.throwT = 0;
    this.pumpT = 1;
    this.flashT = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.semiQueued = 0;
    this.dryClicked = false;
    this.charge = 0;      // bow draw 0..1
    this.drawVis = 0;     // smoothed draw for the model
    this.cylRot = 0;      // revolver cylinder angle
    this.lastR = 0;       // previous reload progress (for timed jolts)
    this.ejected = false;
  }

  reset() {
    const vs = this.game.versus;
    if (vs && this.versusKit) vs.saveKit(this); // keep the attachments picked for the next versus match
    for (const id of Object.keys(this.owned)) {
      const w = this.owned[id];
      if (w.model) { this.root.remove(w.model); disposeGun(w.model); }
    }
    this.owned = {};
    this.currentId = null;
    this.lastId = null;
    this.resetState();
    this.versusKit = !!(vs && vs.on);
    if (this.versusKit) { vs.giveAll(this); return; } // versus: the whole arsenal, for free
    this.give('pistol');
    this.equip('pistol', true);
  }

  /** Weapon mastery bonus (none in versus: everyone fights with the same guns). */
  mastery(id) {
    return this.game.versus?.on ? null : masteryBonus(id);
  }

  get cur() {
    return this.owned[this.currentId];
  }

  /** Add a weapon (optionally with a saved loadout of attachments and skin). */
  give(id, saved = null) {
    if (this.owned[id]) return this.owned[id];
    const w = { id, loadout: { ...defaultLoadout(id), ...(saved || {}) }, ownedAtt: new Set(), mag: 0, reserve: 0, stats: null, model: null, info: null };
    for (const slot of SLOTS) w.ownedAtt.add(slot + ':' + w.loadout[slot]);
    w.loadout.skin = w.loadout.skin || 'default';
    w.ownedAtt.add('skin:default');
    w.ownedAtt.add('skin:' + w.loadout.skin);
    this.owned[id] = w;
    this.rebuild(id);
    w.mag = w.stats.mag;
    w.reserve = w.stats.reserve;
    return w;
  }

  /** Saved run: every weapon with its attachments and ammo. */
  snapshot() {
    const list = Object.values(this.owned).map((w) => ({ id: w.id, lo: { ...w.loadout }, att: [...w.ownedAtt], mag: w.mag, res: w.reserve }));
    return { list, cur: this.pendingId || this.currentId, last: this.lastId };
  }

  /** Give a saved arsenal back (after reset, and once the perks are set: they change the stats). */
  restore(s) {
    for (const o of s.list || []) {
      if (!WEAPONS[o.id]) continue;
      const w = this.give(o.id);
      for (const a of o.att || []) w.ownedAtt.add(a);
      for (const slot of SLOTS) if (WEAPONS[o.id].slots[slot].includes(o.lo?.[slot])) w.loadout[slot] = o.lo[slot];
      if (SKINS[o.lo?.skin]) w.loadout.skin = o.lo.skin;
      this.rebuild(o.id);
      w.mag = clamp(o.mag | 0, 0, w.stats.mag);
      w.reserve = clamp(o.res | 0, 0, w.stats.reserve);
    }
    if (this.owned[s.cur]) this.equip(s.cur, true);
    this.lastId = this.owned[s.last] ? s.last : null;
  }

  rebuild(id) {
    const w = this.owned[id];
    const prevMagMax = w.stats ? w.stats.mag : 0;
    w.stats = computeStats(id, w.loadout, this.game.player.perks, this.mastery(id));
    if (w.model) {
      this.root.remove(w.model);
      disposeGun(w.model);
    }
    const { group, info } = buildGun(id, w.loadout, { eyeBase: WEAPONS[id].eye });
    w.model = group;
    w.info = info;
    if (prevMagMax && w.mag === prevMagMax) w.mag = w.stats.mag; // keep a full mag full
    w.mag = Math.min(w.mag, w.stats.mag);
    if (id === this.currentId) this.root.add(group);
  }

  /** Recompute stats only (keeps the current model and animation state). */
  restat(id) {
    const w = this.owned[id];
    if (w) w.stats = computeStats(id, w.loadout, this.game.player.perks, this.mastery(id));
  }

  rebuildAll() {
    for (const id of Object.keys(this.owned)) this.rebuild(id);
  }

  setAttachment(id, slot, attId) {
    const w = this.owned[id];
    if (!w) return;
    w.loadout[slot] = attId;
    w.ownedAtt.add(slot + ':' + attId);
    this.rebuild(id);
  }

  setSkin(id, skinId) {
    const w = this.owned[id];
    if (!w) return;
    w.loadout.skin = skinId;
    w.ownedAtt.add('skin:' + skinId);
    this.rebuild(id);
  }

  refillAll() {
    for (const w of Object.values(this.owned)) {
      w.reserve = w.stats.reserve;
    }
  }

  equip(id, instant = false) {
    if (!this.owned[id] || id === this.currentId) return;
    if (instant || !this.currentId) {
      if (this.cur) this.root.remove(this.cur.model);
      this.lastId = this.currentId;
      this.currentId = id;
      this.root.add(this.cur.model);
      this.switchK = instant ? 0 : 1;
      this.switchDir = instant ? 0 : -1;
      return;
    }
    this.pendingId = id;
    this.switchDir = 1;
    this.reloading = false;
    this.charge = 0;
    this.meleeT = 0;
  }

  isInfinite(id) {
    return id === 'pistol';
  }

  currentZoom() {
    const w = this.cur;
    if (!w) return 1;
    return lerp(1, w.stats.zoom, this.adsEase);
  }

  scopeActive() {
    const w = this.cur;
    return !!(w && w.stats.overlay && this.adsEase > 0.82);
  }

  currentSpread() {
    const s = this.cur.stats, p = this.game.player, a = this.adsEase;
    let sp = lerp(s.hipSpread, s.adsSpread, a);
    if (s.pellets > 1) {
      sp += p.speedFrac * 0.01;
    } else {
      sp += p.speedFrac * 0.022 * (1 - a * 0.75) + (p.onGround ? 0 : 0.05) + this.bloom * (1 - a * 0.5);
    }
    if (p.crouch) sp *= 0.8;
    if (s.bow) sp = lerp(s.hipSpread, s.adsSpread, a) * (1.8 - 1.5 * this.charge) + p.speedFrac * 0.015 + (p.onGround ? 0 : 0.05);
    return sp;
  }

  muzzleWorld(out) {
    const g = this.game, w = this.cur;
    if (!this.root.visible || !w) {
      const f = g.camera.getWorldDirection(new THREE.Vector3());
      return out.copy(g.camera.position).addScaledVector(f, 0.4).add(new THREE.Vector3(0, -0.12, 0));
    }
    this.root.updateMatrixWorld(true);
    out.copy(w.info.muzzle);
    w.model.localToWorld(out);
    return g.camera.localToWorld(out);
  }

  startReload() {
    const w = this.cur, s = w.stats;
    if (this.reloading || w.mag >= s.mag || (w.reserve <= 0 && !this.isInfinite(w.id)) || this.switchDir) return;
    this.reloading = true;
    if (s.shellReload) {
      this.shellT = s.reload + 0.15;
    } else {
      this.reloadT = 0;
      this.reloadTotal = s.reload;
      this.lastR = 0;
      this.ejected = false;
      const kind = s.bow ? 'bow' : s.revolver ? 'revolver' : s.tesla ? 'tesla' : s.projectile ? 'drum' : 'mag';
      this.game.audio.reload(s.reload, kind);
    }
  }

  finishReload() {
    const w = this.cur, s = w.stats;
    const need = s.mag - w.mag;
    if (this.isInfinite(w.id)) {
      w.mag = s.mag;
    } else {
      const take = Math.min(need, w.reserve);
      w.mag += take;
      w.reserve -= take;
    }
    this.reloading = false;
  }

  update(dt) {
    const g = this.game, input = g.input, p = g.player;
    const w = this.cur;
    if (!w) return;
    const s = w.stats;

    // ---- weapon switching input
    if (!p.dead) {
      for (let k = 0; k < WEAPON_ORDER.length; k++) {
        if (input.hit('Digit' + slotKey(k)) && this.owned[WEAPON_ORDER[k]]) this.equip(WEAPON_ORDER[k]);
      }
      if (input.actHit('lastWeapon') && this.lastId && this.owned[this.lastId]) this.equip(this.lastId);
      if (input.mouse.wheel) {
        const list = WEAPON_ORDER.filter((id) => this.owned[id]);
        const idx = list.indexOf(this.pendingId || this.currentId);
        const next = list[(idx + (input.mouse.wheel > 0 ? 1 : -1) + list.length) % list.length];
        this.equip(next);
      }
    }

    // ---- switch animation
    if (this.switchDir === 1) {
      this.switchK = Math.min(1, this.switchK + dt / 0.18);
      if (this.switchK >= 1) {
        this.root.remove(w.model);
        this.lastId = this.currentId;
        this.currentId = this.pendingId;
        this.pendingId = null;
        this.root.add(this.cur.model);
        this.switchDir = -1;
        this.ads = 0;
        this.bloom = 0;
        return;
      }
    } else if (this.switchDir === -1) {
      this.switchK = Math.max(0, this.switchK - dt / 0.25);
      if (this.switchK <= 0) this.switchDir = 0;
    }

    this.fireCd -= dt;
    this.bloom = damp(this.bloom, 0, 4, dt);
    this.kick = damp(this.kick, 0, 14, dt);
    this.throwT = Math.max(0, this.throwT - dt);
    this.semiQueued = Math.max(0, this.semiQueued - dt);

    // ---- melee
    const hold = !!g.versus?.holdFire; // versus: no shooting while frozen at the spawn
    if (input.actHit('melee') && this.meleeT <= 0 && !p.dead && !this.switchDir && !hold) {
      this.meleeT = MELEE_T;
      this.meleeHit = false;
      this.meleeWhoosh = false;
      this.reloading = this.reloading && s.shellReload ? false : this.reloading;
      this.charge = 0;
    }
    if (this.meleeT > 0) {
      this.meleeT -= dt;
      const e = MELEE_T - this.meleeT;
      if (!this.meleeWhoosh && e > 0.1) { this.meleeWhoosh = true; g.audio.whoosh(); p.addRecoil(-0.006, 0.02); }
      if (!this.meleeHit && e > 0.17) {
        this.meleeHit = true;
        if (g.meleeAttack()) { p.addRecoil(0.012, -0.035); this.kick += 0.4; }
      }
    }

    // ---- reload
    if (input.actHit('reload') && !p.dead) this.startReload();
    if (this.reloading) {
      if (s.shellReload) {
        this.shellT -= dt;
        if (this.shellT <= 0) {
          w.mag++;
          if (!this.isInfinite(w.id)) w.reserve--;
          this.shellBob = 1;
          g.audio.shellInsert();
          if (w.mag >= s.mag || w.reserve <= 0) {
            this.reloading = false;
            this.pumpT = 0;
            g.audio.pump(0.05);
          } else this.shellT = s.reload;
        }
      } else {
        this.reloadT += dt;
        if (this.reloadT >= this.reloadTotal) this.finishReload();
      }
    }
    this.shellBob = damp(this.shellBob, 0, 10, dt);

    // ---- ADS
    const busy = this.switchDir !== 0 || this.meleeT > 0 || this.throwT > 0;
    const wantAds = input.act('aim') && !busy && !(this.reloading && !s.shellReload) && !p.sprinting && !p.dead;
    this.ads = approach(this.ads, wantAds ? 1 : 0, dt / Math.max(0.05, s.adsTime));
    this.adsEase = smooth(this.ads);

    // ---- firing
    if (s.bow) {
      this.updateBow(dt, busy);
      this.updatePose(dt);
      return;
    }
    const fireHeld = input.act('fire');
    if (input.actHit('fire')) this.semiQueued = 0.2;
    const trigger = s.auto ? fireHeld : this.semiQueued > 0;
    if (!fireHeld) this.dryClicked = false;
    if (trigger && !p.dead && !hold) {
      if (p.sprinting) p.noSprintT = 0.45;
      const ready = this.fireCd <= 0 && !busy && this.sprintK < 0.35 && this.pumpT > 0.7;
      if (ready) {
        if (this.reloading && s.shellReload && w.mag > 0) this.reloading = false;
        if (!this.reloading) {
          if (w.mag > 0) {
            this.fire();
            this.semiQueued = 0;
          } else {
            if (!this.dryClicked) {
              g.audio.dryFire();
              this.dryClicked = true;
              this.fireCd = 0.25;
            }
            this.semiQueued = 0;
            this.startReload();
          }
        }
      }
    }
    // auto reload when empty
    if (w.mag <= 0 && !this.reloading && this.fireCd <= -0.25 && !input.act('fire') && !busy) this.startReload();

    this.updatePose(dt);
  }

  updateBow(dt, busy) {
    const g = this.game, input = g.input, p = g.player, w = this.cur, s = w.stats;
    const canDraw = !busy && !p.dead && !this.reloading && w.mag > 0 && this.sprintK < 0.35 && !g.versus?.holdFire;
    if (input.act('fire') && canDraw) {
      if (this.charge === 0) g.audio.bowDraw(s.drawTime);
      this.charge = Math.min(1, this.charge + dt / s.drawTime);
      if (p.sprinting) p.noSprintT = 0.45;
    } else if (this.charge > 0) {
      if (canDraw && this.charge > 0.15) this.fireBow(this.charge);
      this.charge = 0;
    }
    if (input.act('fire') && p.sprinting) p.noSprintT = 0.45;
    // nock the next arrow straight away
    if (w.mag <= 0 && !this.reloading && !busy && this.fireCd <= 0 && (w.reserve > 0)) this.startReload();
    else if (w.mag <= 0 && w.reserve <= 0 && input.actHit('fire')) g.audio.dryFire();
  }

  fireBow(charge) {
    const g = this.game, w = this.cur, s = w.stats, p = g.player;
    this.fireCd = 0.12;
    w.mag--;
    const cam = g.camera;
    cam.getWorldDirection(_fwd);
    _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    this.cone(this.currentSpread(), _dir);
    const c = charge * charge;
    g.launchArrow(cam.position.clone().addScaledVector(_fwd, 0.4), _dir.clone(), {
      damage: s.damage * (0.25 + 0.75 * c), speed: 28 + 72 * charge, pen: charge > 0.95 ? s.pen : 0,
      headMult: s.headMult, burn: s.burn, explosive: s.explosive, full: charge > 0.95,
    });
    g.stats.shots++;
    p.addRecoil(0.006, rand(-0.004, 0.004));
    this.kick = Math.min(1.6, this.kick + 0.35);
    g.audio.bowRelease(charge);
  }

  fire() {
    const g = this.game, w = this.cur, s = w.stats, p = g.player;
    this.fireCd = 60 / s.rpm;
    if (!g.powerups.bottomless) w.mag--;
    const cam = g.camera;
    cam.getWorldDirection(_fwd);
    _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const spread = this.currentSpread();
    this.muzzleWorld(_mz);
    _org.copy(cam.position);

    if (s.projectile) {
      this.cone(spread, _dir);
      g.launchGrenade(_org.clone().addScaledVector(_fwd, 0.6), _dir.clone(), s);
    } else if (s.tesla) {
      g.teslaFire(_org, _fwd, s, _mz);
    } else {
      for (let i = 0; i < s.pellets; i++) {
        this.cone(spread, _dir);
        g.shootRay(_org, _dir, s, { first: i === 0, muzzle: _mz, tracer: i < 3 || Math.random() < 0.3 });
      }
    }
    g.stats.shots++;

    const r = s.recoil * (1 - this.adsEase * 0.35) * (p.crouch ? 0.8 : 1);
    p.addRecoil(r * rand(0.8, 1.1), r * rand(-0.45, 0.45));
    this.kick = Math.min(1.6, this.kick + (s.pellets > 1 || s.bolt || s.projectile ? 1.1 : s.revolver ? 1.25 : s.tesla ? 0.3 : 0.45));
    if (s.revolver) this.cylRot += Math.PI / 3;
    this.bloom = Math.min(0.045, this.bloom + s.recoil * 0.35);
    if (!s.suppressed) {
      const info = w.info;
      if (info.flash) {
        info.flash.visible = this.root.visible;
        info.flash.material.rotation = Math.random() * Math.PI;
        const sc = (s.pellets > 1 || s.id === 'sniper' || s.revolver ? 0.22 : s.id === 'pistol' ? 0.12 : 0.16) * rand(0.8, 1.2);
        info.flash.scale.set(sc, sc, sc);
        this.flashT = 0.045;
      }
      g.muzzleFlashLight(_mz, s.tesla ? 0x60c8ff : 0xffb060);
    }
    if (Math.random() < 0.5 && !s.tesla) g.effects.muzzleSmoke(_mz);
    if (!s.projectile && !s.pump && !s.revolver && !s.tesla) g.ejectShell(_mz, _right);
    g.audio.shot(s.sound, s.suppressed);
    g.coop.shot(s, !s.projectile && !s.tesla ? g.lastShotEnd : null);
    if (s.pump || s.bolt) {
      this.pumpT = 0;
      g.audio.pump(s.bolt ? 0.3 : 0.18);
      if (s.pump) setTimeout(() => g.ejectShell(this.muzzleWorld(new THREE.Vector3()), _right.clone(), true), 220);
    }
  }

  cone(spread, out) {
    const r = spread * Math.sqrt(Math.random());
    const th = Math.random() * Math.PI * 2;
    const tr = Math.tan(r);
    out.copy(_fwd).addScaledVector(_right, Math.cos(th) * tr).addScaledVector(_up, Math.sin(th) * tr).normalize();
    return out;
  }

  updatePose(dt) {
    const g = this.game, w = this.cur, info = w.info, s = w.stats, p = g.player;
    const def = WEAPONS[w.id];
    const a = this.adsEase;
    const hip = def.hip;
    const pos = _org.set(
      lerp(hip[0], -(info.sightX || 0), a),
      lerp(hip[1], -info.sightY, a),
      lerp(hip[2], -info.eye - info.sightZ, a)
    );
    let rx = 0, ry = lerp(0.04, 0, a), rz = 0;

    // sway from look movement
    const inp = g.input.mouse;
    this.swayX = damp(this.swayX, clamp(-inp.dx * 0.00022, -0.03, 0.03), 9, dt);
    this.swayY = damp(this.swayY, clamp(inp.dy * 0.00022, -0.03, 0.03), 9, dt);
    const sw = 1 - a * 0.85;
    pos.x += this.swayX * sw;
    pos.y += this.swayY * sw;
    ry += this.swayX * 1.5 * sw;
    rx += this.swayY * 1.2 * sw;

    // walking bob
    const bob = p.bobAmt * (1 - a * 0.88);
    pos.x += Math.cos(p.bobPhase) * 0.011 * bob;
    pos.y -= Math.abs(Math.sin(p.bobPhase)) * 0.013 * bob;
    rz += Math.cos(p.bobPhase) * 0.012 * bob;
    // idle breathing
    const t = g.time;
    skinUniforms.uSkinTime.value = t;
    pos.y += Math.sin(t * 1.6) * 0.002 * (1 - a * 0.7);

    // sprint pose
    this.sprintK = damp(this.sprintK, p.sprinting && !this.reloading && this.meleeT <= 0 ? 1 : 0, 10, dt);
    const sk = this.sprintK;
    pos.x -= 0.03 * sk; pos.y -= 0.05 * sk; pos.z += 0.02 * sk;
    ry += 0.6 * sk; rx -= 0.2 * sk; rz += 0.15 * sk;
    // slide: gun canted and pulled in
    const sl = p.slideK || 0;
    pos.x -= 0.025 * sl; pos.y += 0.01 * sl; rz += 0.3 * sl; rx += 0.05 * sl;
    // lean: the gun cants a little further than the head while hip firing
    rz -= (p.lean || 0) * 0.08 * (1 - a);

    // recoil kick
    pos.z += this.kick * 0.045 * (1 - a * 0.4);
    rx += this.kick * 0.07 * (1 - a * 0.6);

    // reload animation
    this.animateReload(dt, pos);
    const rr = this.reloadPose;
    rx += rr.x; ry += rr.y; rz += rr.z;

    // pump / bolt
    if (this.pumpT < 1) {
      this.pumpT = Math.min(1, this.pumpT + dt / (s.bolt ? 0.75 : 0.55));
      const k = this.pumpT < 0.25 ? 0 : Math.sin(((this.pumpT - 0.25) / 0.75) * Math.PI);
      if (info.pump) info.pump.position.z = info.pumpHome.z + 0.08 * k;
      if (info.leftArm && info.pump) info.leftArm.position.z += 0.08 * k; // hand and forearm ride the pump
      if (info.bolt) {
        info.bolt.rotation.z = k * 1.1;
        info.bolt.position.z = 0.05 + k * 0.05;
      }
      rx += k * 0.05;
      if (s.bolt) { rz -= k * 0.15; pos.y -= 0.01 * k * (1 - a); }
    }

    // switching
    pos.y -= this.switchK * 0.32;
    rx -= this.switchK * 0.7;

    // melee: wind-up, fast rifle-butt swing across the screen, follow-through, recovery
    if (this.meleeT > 0) {
      const e = MELEE_T - this.meleeT;
      path(_mp, e, MELEE_POS);
      path(_mr, e, MELEE_ROT);
      pos.add(_mp);
      rx += _mr.x; ry += _mr.y; rz += _mr.z;
    }
    if (this.throwT > 0) {
      const c = Math.sin((1 - this.throwT / 0.45) * Math.PI);
      pos.y -= 0.12 * c;
      rx -= 0.3 * c;
    }

    this.root.position.copy(pos);
    this.root.rotation.set(rx, ry, rz);

    // flash
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0 && info.flash) info.flash.visible = false;
    }
    // reticles fade in while aiming
    const ro = a > 0.55 ? (a - 0.55) / 0.45 : 0;
    for (const m of info.reticles) m.opacity = ro;
    // laser
    if (info.laser) info.laser.visible = a < 0.6 && sk < 0.5;
    // scope overlay
    const scoped = this.scopeActive();
    this.root.visible = !scoped && !p.dead;
    g.hud.scope(scoped ? s.overlay : null);
  }

  /** Visible reload animations: tilt the gun, swap the magazine by hand, rack it. Writes rotation into this.reloadPose. */
  animateReload(dt, pos) {
    const g = this.game, w = this.cur, info = w.info, s = w.stats;
    const rp = (this.reloadPose ||= new THREE.Vector3());
    rp.set(0, 0, 0);
    const arm = info.leftArm, spare = info.spare;
    const active = this.reloading && !s.shellReload;
    const r = active ? clamp(this.reloadT / this.reloadTotal, 0, 1) : 0;
    const prev = this.lastR;
    this.lastR = r;
    const crossed = (t) => active && prev < t && r >= t;

    if (arm) arm.position.set(0, 0, 0);
    if (spare) spare.visible = false;
    if (info.mag) { info.mag.position.copy(info.magHome); info.mag.visible = true; if (info.magRot) info.mag.rotation.copy(info.magRot); }

    // ---- bow: nock a new arrow
    if (s.bow) {
      this.drawVis = this.charge > 0 ? damp(this.drawVis, this.charge, 18, dt) : 0;
      const empty = w.mag <= 0 && !this.reloading;
      const drop = active ? Math.max(0, 1 - r / 0.75) * 0.28 : 0;
      info.setDraw(this.drawVis, !empty && (!active || r > 0.1), drop);
      if (info.bowGroup) info.bowGroup.rotation.z = 0.22 * (1 - this.adsEase) + (active ? Math.sin(Math.PI * r) * 0.25 : 0);
      if (active) { rp.x -= Math.sin(Math.PI * r) * 0.12; pos.y -= Math.sin(Math.PI * r) * 0.03; }
      return;
    }
    // ---- revolver cylinder spin
    if (info.cylinder) info.cylinder.rotation.z = damp(info.cylinder.rotation.z, this.cylRot, 18, dt);
    if (info.hammer) info.hammer.rotation.x = -0.5 + Math.min(1, this.kick) * 0.6;

    if (!active) {
      if (info.crane) info.crane.rotation.z = 0;
      // shotgun shell loading: left hand works the loading port
      if (this.reloading && s.shellReload) {
        rp.z += 0.42; rp.x += 0.16; pos.y -= 0.03 + this.shellBob * 0.015; pos.x -= 0.02;
        if (arm) arm.position.set(0, -0.035 - this.shellBob * 0.03, 0.26 + this.shellBob * 0.03);
        if (spare) { spare.visible = this.shellBob < 0.5; spare.position.copy(info.leftHand).add(_p1.set(0, 0.025, -0.01)); }
      }
      return;
    }

    // overall tilt in/out
    const T = r < 0.14 ? smooth(r / 0.14) : r > 0.86 ? smooth((1 - r) / 0.14) : 1;
    const lh = info.leftHand;

    if (info.crane) {
      // ---- revolver: swing out, dump the brass, speed loader, swing in
      const open = r < 0.08 ? 0 : r < 0.18 ? smooth((r - 0.08) / 0.1) : r < 0.8 ? 1 : r < 0.86 ? 1 - smooth((r - 0.8) / 0.06) : 0;
      info.crane.rotation.z = open * 1.25;
      const dump = r > 0.2 && r < 0.4 ? Math.sin(((r - 0.2) / 0.2) * Math.PI) : 0;
      rp.z += 0.75 * T; rp.x += 0.12 * T + dump * 0.75; rp.y -= 0.2 * T;
      pos.y -= 0.04 * T - dump * 0.03; pos.x -= 0.05 * T;
      if (crossed(0.3)) {
        const mz = g.weapons.muzzleWorld(_p2);
        for (let k = 0; k < 6; k++) g.ejectShell(mz, _p1.set(rand(-0.4, 0.4), -1.2, rand(-0.4, 0.4)));
      }
      const cyl = _p2.set(-0.045, 0.028, -0.03);
      const k0 = _p1.set(0, 0, 0);
      path(_hand, r, [[0.32, k0], [0.42, _hand.set(cyl.x - lh.x, cyl.y - 0.09 - lh.y, cyl.z + 0.12 - lh.z).clone()],
        [0.56, new THREE.Vector3(cyl.x - lh.x, cyl.y - 0.045 - lh.y, cyl.z + 0.07 - lh.z)],
        [0.64, new THREE.Vector3(cyl.x - lh.x, cyl.y - 0.045 - lh.y, cyl.z + 0.05 - lh.z)], [0.78, k0]]);
      if (arm) arm.position.copy(_hand);
      if (spare) { spare.visible = r > 0.34 && r < 0.64; spare.position.copy(lh).add(_p1.set(0, 0.045, -0.035)); }
      if (crossed(0.64)) this.kick += 0.25;
      if (crossed(0.82)) this.kick += 0.5;
      return;
    }

    // roll the gun so the magazine well faces the left hand, muzzle up, pulled toward the centre
    rp.z -= 0.5 * T; rp.x += 0.32 * T; rp.y += 0.14 * T;
    pos.y += 0.035 * T; pos.x -= 0.075 * T; pos.z += 0.05 * T;
    if (info.drum) info.drum.rotation.z = r * Math.PI * 4;

    if (info.mag && info.magHome) {
      const mw = info.magHome, L = info.magLen || 0.1;
      // old magazine drops out with gravity
      if (r >= 0.12 && r < 0.36) {
        const k = (r - 0.12) / 0.24;
        info.mag.position.y = mw.y - k * k * 0.6;
        info.mag.rotation.x = (info.magRot ? info.magRot.x : 0) + k * 0.6;
      } else if (r >= 0.36 && r < 0.58) info.mag.visible = false;
      // left hand: foregrip -> below the well with a fresh mag -> push it in -> back to the foregrip
      const below = new THREE.Vector3(mw.x - lh.x, mw.y - L - 0.22 - lh.y, mw.z - lh.z);
      const near = new THREE.Vector3(mw.x - lh.x, mw.y - L - 0.035 - lh.y, mw.z - lh.z);
      const seat = new THREE.Vector3(mw.x - lh.x, mw.y - L - lh.y, mw.z - lh.z);
      path(_hand, r, [[0.1, _p1.set(0, 0, 0)], [0.3, below], [0.48, near], [0.56, seat], [0.6, seat], [0.8, _p2.set(0, 0, 0)]]);
      if (arm) arm.position.copy(_hand);
      if (spare) {
        spare.visible = r > 0.3 && r < 0.58;
        spare.position.copy(lh).add(_p1.set(0, L - 0.012, 0));
        if (info.magRot) spare.rotation.copy(info.magRot);
      }
      if (crossed(0.57)) this.kick += 0.45;
      if (crossed(0.74)) { this.kick += 0.35; rp.x -= 0.05; }
    } else if (crossed(0.6)) this.kick += 0.4;
  }

  /** Text summary of the current loadout for the HUD. */
  loadoutText(id = this.currentId) {
    const w = this.owned[id];
    if (!w) return '';
    return SLOTS.filter((sl) => !['std', 'none', 'fmj', 'iron', 'broad'].includes(w.loadout[sl]))
      .map((sl) => ATTACHMENTS[sl][w.loadout[sl]].name)
      .join(' · ');
  }
}
