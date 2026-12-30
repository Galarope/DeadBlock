import * as THREE from 'three';
import { settings } from './settings.js';
import { clamp, damp } from './util.js';

const EYE = 1.62, CROUCH_EYE = 1.05, SLIDE_EYE = 0.8, SLIDE_T = 0.8, RADIUS = 0.42, HEIGHT = 1.8;
const LEAN_DIST = 0.42, LEAN_ROLL = 0.2; // how far the head moves sideways when leaning, and how much the view tilts
const _lo = new THREE.Vector3(), _ld = new THREE.Vector3();

export class Player {
  constructor(game) {
    this.game = game;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.reset();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._wish = new THREE.Vector3();
  }

  reset() {
    this.slideT = 0;
    this.slideK = 0;
    this.sprintK = 0;
    this.lean = 0;
    this.leanOff = 0;
    this.pos.set(0, 0, 4);
    this.vel.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.maxHealth = 100;
    this.health = 100;
    this.armor = 0;
    this.onGround = true;
    this.eye = EYE;
    this.crouch = false;
    this.sprinting = false;
    this.lastHurt = -99;
    this.recoilP = 0;
    this.recoilY = 0;
    this.shake = 0;
    this.bobPhase = 0;
    this.bobAmt = 0;
    this.landDip = 0;
    this.dead = false;
    this.deathT = 0;
    this.speedFrac = 0;
    this.heartbeatT = 0;
    this.noSprintT = 0;
    this.perks = {};
  }

  get alive() {
    return !this.dead;
  }

  addRecoil(pitch, yaw) {
    this.recoilP += pitch;
    this.recoilY += yaw;
  }

  takeDamage(amount, fromPos) {
    if (this.dead) return;
    const g = this.game;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, amount * 0.6);
      this.armor -= absorbed;
      amount -= absorbed;
    }
    this.health -= amount;
    this.lastHurt = g.time;
    this.shake = Math.min(1, this.shake + amount / 40);
    g.audio.hurt();
    g.hud.hurt(amount / 30);
    if (fromPos) {
      const ang = Math.atan2(fromPos.x - this.pos.x, fromPos.z - this.pos.z);
      // relative to view: yaw 0 faces -Z
      const rel = ang - (this.yaw + Math.PI);
      g.hud.damageIndicator(-rel);
    }
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.deathT = 0;
      g.onPlayerDeath();
    }
  }

  /** Back on your feet (co-op: after the wave your squad cleared). */
  respawn(pos) {
    if (pos) this.pos.copy(pos);
    this.vel.set(0, 0, 0);
    this.dead = false;
    this.deathT = 0;
    this.eye = EYE;
    this.health = this.maxHealth;
    this.lastHurt = -99;
  }

  heal(amount) {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  update(dt, input, weaponMove, ads) {
    const g = this.game;
    const cam = g.camera;
    if (this.dead) {
      this.deathT += dt;
      const t = Math.min(1, this.deathT / 1.2);
      this.eye = damp(this.eye, 0.25, 4, dt);
      cam.position.set(this.pos.x, this.pos.y + this.eye, this.pos.z);
      cam.rotation.set(this.pitch * (1 - t) + 0.25 * t, this.yaw, t * 0.9, 'YXZ');
      return;
    }

    // ---- look
    const zoom = g.weapons ? g.weapons.currentZoom() : 1;
    const sens = 0.0021 * settings.sensitivity / Math.max(1, 1 + (zoom - 1) * 0.75);
    this.yaw -= input.mouse.dx * sens;
    this.pitch -= input.mouse.dy * sens;
    this.pitch = clamp(this.pitch, -1.5, 1.5);

    // ---- movement
    const fwdIn = (input.act('forward') ? 1 : 0) - (input.act('back') ? 1 : 0);
    const strIn = (input.act('right') ? 1 : 0) - (input.act('left') ? 1 : 0);
    this.crouch = input.act('crouch');
    this.noSprintT -= dt;
    this.slideCd = Math.max(0, (this.slideCd || 0) - dt);
    // slide: crouch while sprinting -> burst of speed that bleeds off, low camera, can shoot
    if (input.actHit('crouch') && this.sprinting && this.onGround && this.slideCd <= 0 && !this.slideT) {
      const hs = Math.hypot(this.vel.x, this.vel.z) || 1;
      this.slideT = 0.001;
      this.slideDir = new THREE.Vector3(this.vel.x / hs, 0, this.vel.z / hs);
      this.slideSpeed = Math.max(hs * 1.35, 10.5);
      g.audio.skid();
      this.addShake(0.12);
    }
    const wantSprint = input.act('sprint') && fwdIn > 0 && !this.crouch && !(ads > 0.3) && this.noSprintT <= 0;
    this.sprinting = wantSprint && this.onGround ? true : wantSprint && this.sprinting;

    this._fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this._wish.set(0, 0, 0).addScaledVector(this._fwd, fwdIn).addScaledVector(this._right, strIn);
    if (this._wish.lengthSq() > 1) this._wish.normalize();

    let speed = 5.2 * weaponMove * (1 + 0.1 * (this.perks.feet | 0));
    if (this.sprinting) speed *= 1.55;
    if (this.crouch) speed *= 0.55;
    speed *= 1 - ads * 0.4;

    const k = this.onGround ? 14 : 3;
    if (this.slideT) {
      this.slideT += dt;
      const u = this.slideT / SLIDE_T;
      // a little steering, mostly momentum
      this.slideDir.lerp(this._wish.lengthSq() > 0.01 ? this._wish : this.slideDir, dt * 1.2).normalize();
      const sp = this.slideSpeed * (1 - u * 0.75);
      this.vel.x = this.slideDir.x * sp;
      this.vel.z = this.slideDir.z * sp;
      this.crouch = true;
      if (u >= 1 || !this.onGround) { this.slideT = 0; this.slideCd = 0.35; this.noSprintT = 0.25; }
    } else {
      this.vel.x = damp(this.vel.x, this._wish.x * speed, k, dt);
      this.vel.z = damp(this.vel.z, this._wish.z * speed, k, dt);
    }

    if (input.actHit('jump') && this.onGround) {
      this.vel.y = 7.2;
      this.onGround = false;
      if (this.slideT) { this.slideT = 0; this.slideCd = 0.35; } // slide-jump keeps the momentum
    }
    this.vel.y -= 22 * dt;

    // integrate in substeps for robust collisions
    const steps = Math.ceil(Math.max(Math.abs(this.vel.x), Math.abs(this.vel.z)) * dt / 0.2) || 1;
    let ground = 0;
    for (let s = 0; s < steps; s++) {
      this.pos.x += (this.vel.x * dt) / steps;
      this.pos.z += (this.vel.z * dt) / steps;
      ground = g.world.collide(this.pos, RADIUS, this.pos.y, HEIGHT, true);
    }
    this.pos.y += this.vel.y * dt;
    const wasAir = !this.onGround;
    if (this.pos.y <= ground) {
      if (wasAir && this.vel.y < -6) this.landDip = Math.min(0.15, -this.vel.y * 0.012);
      this.pos.y = ground;
      this.vel.y = 0;
      this.onGround = true;
    } else if (this.pos.y > ground + 0.05) {
      this.onGround = false;
    }
    // hard bounds (safety)
    this.pos.x = clamp(this.pos.x, -62, 62);
    this.pos.z = clamp(this.pos.z, -62, 62);

    const hs = Math.hypot(this.vel.x, this.vel.z);
    this.speedFrac = clamp(hs / 5.2, 0, 1.6);

    // ---- health regen
    if (g.time - this.lastHurt > 4.5 && this.health < this.maxHealth) this.heal(12 * dt);
    if (this.health < 35) {
      this.heartbeatT -= dt;
      if (this.heartbeatT <= 0) {
        g.audio.heartbeat();
        this.heartbeatT = 0.9;
      }
    }

    // ---- camera
    this.eye = damp(this.eye, this.slideT ? SLIDE_EYE : this.crouch ? CROUCH_EYE : EYE, this.slideT ? 16 : 12, dt);
    this.slideK = damp(this.slideK || 0, this.slideT ? 1 : 0, 10, dt);
    this.sprintK = damp(this.sprintK || 0, this.sprinting && hs > 4 ? 1 : 0, 6, dt);
    if (this.onGround && hs > 0.5) {
      // a foot lands each time the view bob reaches its lowest point
      const step = Math.floor(this.bobPhase / Math.PI);
      this.bobPhase += dt * hs * 1.35;
      if (Math.floor(this.bobPhase / Math.PI) !== step && !this.slideT && hs > 1) g.audio.step(this.crouch ? 0.35 : this.sprinting ? 1 : 0.7);
    }
    this.bobAmt = damp(this.bobAmt, this.onGround ? Math.min(1, hs / 5) : 0, 10, dt);
    this.landDip = damp(this.landDip, 0, 8, dt);
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.045 * this.bobAmt * (1 - ads * 0.8) * (this.sprinting ? 1.6 : 1);
    const bobX = Math.cos(this.bobPhase) * 0.02 * this.bobAmt * (1 - ads * 0.8);

    // lean: the body tilts sideways, moving the head (and the shot origin) around corners. The head
    // stops short of walls so it can't poke through them.
    const leanIn = this.sprinting || this.slideT ? 0 : (input.act('leanRight') ? 1 : 0) - (input.act('leanLeft') ? 1 : 0);
    this.lean = damp(this.lean, leanIn, 9, dt);
    let leanOff = this.lean * LEAN_DIST;
    if (Math.abs(leanOff) > 0.002) {
      _lo.set(this.pos.x, this.pos.y + this.eye, this.pos.z);
      _ld.copy(this._right).multiplyScalar(Math.sign(leanOff));
      const hit = g.world.raycast(_lo, _ld, Math.abs(leanOff) + 0.22);
      if (hit) leanOff = Math.sign(leanOff) * Math.min(Math.abs(leanOff), Math.max(0, hit.t - 0.22));
    }
    this.leanOff = leanOff;
    const leanDip = Math.abs(this.lean) * 0.06;

    // recoil recovery
    this.recoilP = damp(this.recoilP, 0, 5.5, dt);
    this.recoilY = damp(this.recoilY, 0, 5.5, dt);
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const sh = this.shake * this.shake * 0.05;

    const side = bobX + leanOff;
    cam.position.set(this.pos.x + this._right.x * side, this.pos.y + this.eye + bobY - this.landDip - leanDip, this.pos.z + this._right.z * side);
    // smooth layered-sine shake (per-frame random noise looks jittery at high refresh rates)
    const t = performance.now() * 0.001;
    const nx = (Math.sin(t * 41.3) + Math.sin(t * 27.7 + 1.3) * 0.6) / 1.6;
    const ny = (Math.sin(t * 36.1 + 2.1) + Math.sin(t * 19.9 + 0.4) * 0.6) / 1.6;
    const nz = (Math.sin(t * 31.7 + 4.2) + Math.sin(t * 23.3 + 2.8) * 0.6) / 1.6;
    cam.rotation.set(
      this.pitch + this.recoilP + nx * sh,
      this.yaw + this.recoilY + ny * sh,
      nz * sh * 0.5 + bobX * 0.15 + this.slideK * 0.07 - this.lean * LEAN_ROLL,
      'YXZ'
    );
  }

  addShake(a) {
    this.shake = Math.min(1.2, this.shake + a);
  }
}
