import * as THREE from 'three';
import { rand, clamp } from './util.js';
import { actKey } from './settings.js';
import { propObject } from './gfx/props.js';

/** Purchasable traps. Hold T to aim the placement ghost, release to deploy. Y cycles the trap type. */
export const TRAPS = {
  wire: { name: 'Shock Wire', price: 650, desc: 'Electrified barbed wire, 4 m wide. Shocks and slows everything crossing it. Lasts 90 s.', icon: '⚡' },
  turret: { name: 'Sentry Turret', price: 1900, desc: 'Auto-targets the nearest zombie in sight. 250 rounds, then it powers down.', icon: '⌖' },
  claymore: { name: 'Claymore', price: 450, desc: 'Directional mine. Blows up when zombies walk in front of it.', icon: '▲' },
  oil: { name: 'Oil Slick', price: 400, desc: 'Slows zombies. Shoot it, blow it up or walk a burning zombie in: it ignites for 10 s.', icon: '◉' },
};
export const TRAP_ORDER = Object.keys(TRAPS);
const MAX_ACTIVE = 10;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();

export class TrapManager {
  constructor(game) {
    this.g = game;
    this.scene = game.scene;
    this.list = [];
    this.inv = { wire: 0, turret: 0, claymore: 0, oil: 0 };
    this.sel = 'wire';
    this.ghost = null;
    this.aiming = false;
    const M = (o) => new THREE.MeshStandardMaterial(o);
    this.mat = {
      steel: M({ color: 0x5a5e64, metalness: 0.8, roughness: 0.4 }),
      dark: M({ color: 0x1e2024, metalness: 0.5, roughness: 0.6 }),
      olive: M({ color: 0x3e4a2c, roughness: 0.8 }),
      wire: M({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.3, emissive: 0x2050ff, emissiveIntensity: 0 }),
      oil: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
      lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.1), toneMapped: false }),
      laser: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.1, 0.1), transparent: true, opacity: 0.5, toneMapped: false, depthWrite: false }),
      ghostOk: new THREE.MeshBasicMaterial({ color: 0x40ff80, transparent: true, opacity: 0.35, depthWrite: false }),
      ghostBad: new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.35, depthWrite: false }),
    };
    this.geo = {};
    this.seq = 0;
  }

  // ---------------------------------------------------------------- inventory
  buy(id) {
    this.inv[id]++;
    this.sel = id;
  }

  clear() {
    for (const t of this.list) this.remove(t);
    this.list.length = 0;
    this.inv = { wire: 0, turret: 0, claymore: 0, oil: 0 };
    this.hideGhost();
  }

  remove(t) {
    this.scene.remove(t.obj);
    t.obj.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); });
    if (t.light) this.scene.remove(t.light);
  }

  cycle() {
    const owned = TRAP_ORDER.filter((k) => this.inv[k] > 0);
    if (!owned.length) return;
    const i = owned.indexOf(this.sel);
    this.sel = owned[(i + 1) % owned.length];
    this.g.audio.uiClick();
  }

  // ---------------------------------------------------------------- placement
  /** Where the trap would go: on the floor 2.4 m ahead, facing the player's view. */
  placement(out) {
    const p = this.g.player;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const W = this.g.world;
    const y = W.groundBelow(p.pos.x, p.pos.y + 0.3, p.pos.z);
    out.set(p.pos.x + fx * 2.4, y, p.pos.z + fz * 2.4);
    const nav = W.floors[W.floorOf(y)].nav;
    const c = nav.cellOf(out.x, out.z);
    let ok = c >= 0 && !nav.blocked[c] && !W.linkAt(out.x, out.z, 0.6) && Math.abs(W.groundBelow(out.x, y + 0.3, out.z) - y) < 0.2;
    // keep a wall from being between us and the spot
    _d.set(fx, 0, fz);
    if (ok && W.raycast(_v.set(p.pos.x, y + 0.5, p.pos.z), _d, 2.6)) ok = false;
    if (this.list.length >= MAX_ACTIVE) ok = false;
    return { ok, yaw: p.yaw + Math.PI };
  }

  showGhost() {
    const id = this.sel;
    if (!this.ghost || this.ghost.userData.id !== id) {
      this.hideGhost();
      this.ghost = this.build(id, true);
      this.ghost.userData.id = id;
      this.scene.add(this.ghost);
    }
    const pl = this.placement(_w);
    this.ghost.position.copy(_w);
    this.ghost.rotation.y = pl.yaw;
    const m = pl.ok ? this.mat.ghostOk : this.mat.ghostBad;
    this.ghost.traverse((o) => { if (o.isMesh) o.material = m; });
    return pl.ok;
  }

  hideGhost() {
    if (!this.ghost) return;
    this.scene.remove(this.ghost);
    this.ghost.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); });
    this.ghost = null;
  }

  place() {
    const id = this.sel;
    if (this.inv[id] <= 0) return false;
    const pl = this.placement(_w);
    if (!pl.ok) { this.g.audio.error?.(); return false; }
    this.inv[id]--;
    const co = this.g.coop;
    // co-op: the host owns every trap; a client asks for it and gets it back with trap+
    if (co.client) co.send({ t: 'trap', id, p: _w.toArray(), y: pl.yaw });
    else this.add(id, _w, pl.yaw, co.myId);
    this.g.audio.thud?.(this.g.audio.ctx?.currentTime ?? 0, 0.4, 90);
    if (!this.inv[id]) { const next = TRAP_ORDER.find((k) => this.inv[k] > 0); if (next) this.sel = next; }
    return true;
  }

  /** Put a trap down. tid is given by the host on clients. */
  add(id, pos, yaw, owner, tid) {
    if (!TRAPS[id]) return;
    const co = this.g.coop;
    tid ??= ++this.seq;
    if (co.host) co.emit({ t: 'trap+', i: tid, id, p: [pos.x, pos.y, pos.z], y: yaw, o: owner });
    const obj = this.build(id, false);
    obj.position.copy(pos);
    obj.rotation.y = yaw;
    this.scene.add(obj);
    const t = { tid, owner, id, obj, pos: new THREE.Vector3().copy(pos), yaw, t: 0, dead: false };
    if (id === 'wire') { t.life = 90; t.zapT = 0; }
    if (id === 'turret') { t.ammo = 250; t.cd = 0; t.target = null; t.scanT = 0; t.head = obj.userData.head; t.muzzle = obj.userData.muzzle; }
    if (id === 'claymore') t.armT = 1.2;
    if (id === 'oil') { t.radius = 3.2; t.lit = 0; t.life = 240; }
    this.list.push(t);
    if (owner !== co.myId) this.g.audio.thud?.(this.g.audio.ctx?.currentTime ?? 0, 0.3, 90, t.pos);
    return t;
  }

  /** Saved run: the bag and the traps on the ground (burning oil is left out). */
  snapshot() {
    const placed = this.list.filter((t) => !t.dead && !(t.lit > 0) && !(t.id === 'turret' && t.ammo <= 0))
      .map((t) => ({ id: t.id, p: t.pos.toArray(), y: t.yaw, life: t.life, ammo: t.ammo }));
    return { inv: { ...this.inv }, sel: this.sel, placed };
  }

  restore(s) {
    if (!s) return;
    for (const k of TRAP_ORDER) this.inv[k] = Math.max(0, s.inv?.[k] | 0);
    if (TRAPS[s.sel]) this.sel = s.sel;
    for (const o of s.placed || []) {
      const t = this.add(o.id, new THREE.Vector3(...o.p), o.y, this.g.coop.myId);
      if (!t) continue;
      if (o.life > 0) t.life = o.life;
      if (o.ammo > 0) t.ammo = o.ammo;
    }
  }

  byId(tid) {
    return this.list.find((t) => t.tid === tid);
  }

  /** Co-op client: the host took a trap away. */
  netRemove(tid) {
    const i = this.list.findIndex((t) => t.tid === tid);
    if (i < 0) return;
    this.remove(this.list[i]);
    this.list.splice(i, 1);
  }

  // ---------------------------------------------------------------- models
  mesh(geo, mat, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.userData.own = true;
    m.castShadow = true;
    return m;
  }

  build(id, ghost) {
    const M = this.mat, g = new THREE.Group();
    if (id === 'wire') {
      // two posts with coiled razor wire between them
      for (const x of [-2, 2]) {
        const post = this.mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.0, 6), M.dark, x, 0.5, 0);
        g.add(post);
        if (!ghost) g.add(this.mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), M.lamp, x, 1.02, 0));
      }
      const pts = [];
      for (let i = 0; i <= 160; i++) {
        const u = i / 160, a = u * Math.PI * 2 * 14;
        pts.push(new THREE.Vector3(-2 + u * 4, 0.5 + Math.sin(a) * 0.32, Math.cos(a) * 0.32));
      }
      const coil = this.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 400, 0.012, 4), ghost ? M.ghostOk : M.wire);
      g.add(coil);
      g.userData.coil = coil;
    } else if (id === 'turret') {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const leg = this.mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.85, 5), M.dark, Math.sin(a) * 0.28, 0.38, Math.cos(a) * 0.28);
        leg.rotation.set(Math.cos(a) * 0.45, 0, -Math.sin(a) * 0.45);
        g.add(leg);
      }
      const head = new THREE.Group();
      head.position.y = 0.85;
      head.add(this.mesh(new THREE.BoxGeometry(0.34, 0.26, 0.5), M.olive, 0, 0, 0));
      head.add(this.mesh(new THREE.BoxGeometry(0.2, 0.2, 0.22), M.steel, 0.22, -0.02, 0.05));
      const barrel = this.mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 8), M.steel, 0, 0.02, 0.5);
      barrel.rotation.x = Math.PI / 2;
      head.add(barrel);
      if (!ghost) head.add(this.mesh(new THREE.SphereGeometry(0.03, 6, 4), M.lamp, -0.12, 0.14, 0.2));
      const muzzle = new THREE.Object3D();
      muzzle.position.set(0, 0.02, 0.82);
      head.add(muzzle);
      g.add(head);
      g.userData.head = head;
      g.userData.muzzle = muzzle;
    } else if (id === 'claymore') {
      const body = this.mesh(new THREE.BoxGeometry(0.24, 0.15, 0.05), M.olive, 0, 0.17, 0);
      g.add(body);
      for (const x of [-0.08, 0.08]) {
        const leg = this.mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 4), M.dark, x, 0.05, -0.01);
        g.add(leg);
      }
      if (!ghost) {
        g.add(this.mesh(new THREE.SphereGeometry(0.012, 6, 4), M.lamp, 0.09, 0.23, 0.02));
        const beam = this.mesh(new THREE.CylinderGeometry(0.004, 0.004, 3.2, 4), M.laser, 0, 0.17, 1.62);
        beam.rotation.x = Math.PI / 2;
        beam.castShadow = false;
        g.add(beam);
      } else {
        // show the kill cone
        const cone = this.mesh(new THREE.CircleGeometry(3.2, 20, -0.75 + Math.PI / 2, 1.5).rotateX(-Math.PI / 2), M.ghostOk, 0, 0.03, 0);
        g.add(cone);
      }
    } else if (id === 'oil') {
      const slick = this.mesh(new THREE.CircleGeometry(3.2, 28).rotateX(-Math.PI / 2), ghost ? M.ghostOk : M.oil, 0, 0.025, 0);
      slick.castShadow = false;
      slick.receiveShadow = true;
      slick.renderOrder = 1;
      g.add(slick);
      if (!ghost) {
        // an oil drum knocked onto its side
        const drum = new THREE.Group(), body = propObject(this.g.assets.props.drum, { height: 0.85 });
        body.position.y = -0.425;
        drum.add(body);
        drum.position.set(0.6, 0.3, -0.5);
        drum.rotation.z = Math.PI / 2;
        g.add(drum);
      }
    }
    if (ghost) g.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    return g;
  }

  // ---------------------------------------------------------------- update
  update(dt) {
    const g = this.g, input = g.input;
    // placement input
    const canAim = g.state === 'play' && !g.shopOpen && !g.player.dead && this.inv[this.sel] > 0;
    if (input.actHit('trapSwitch')) this.cycle();
    if (input.act('trap') && canAim) { this.aiming = true; this.showGhost(); }
    else {
      if (this.aiming && canAim) this.place();
      this.aiming = false;
      this.hideGhost();
    }
    const client = g.coop.client;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.t += dt;
      this[t.id](t, dt, !client);
      // on clients only the host's trap- takes a trap away
      if (t.dead && !client) {
        g.coop.emit({ t: 'trap-', i: t.tid });
        this.remove(t);
        this.list.splice(i, 1);
      }
    }
  }

  zombiesNear(t, r) {
    const out = [];
    for (const z of this.g.zombies.alive) {
      if (Math.abs(z.baseY - t.pos.y) > 1.2) continue;
      if (Math.hypot(z.pos.x - t.pos.x, z.pos.z - t.pos.z) < r) out.push(z);
    }
    return out;
  }

  wire(t, dt, auth) {
    const g = this.g;
    t.life -= dt;
    const ax = Math.cos(t.yaw), az = -Math.sin(t.yaw); // wire axis (local x)
    let zapped = false;
    for (const z of this.zombiesNear(t, 2.6)) {
      const dx = z.pos.x - t.pos.x, dz = z.pos.z - t.pos.z;
      const along = dx * ax + dz * az, across = -dx * az + dz * ax;
      if (Math.abs(along) > 2.1 || Math.abs(across) > z.radius + 0.35) continue;
      zapped = true;
      if (Math.random() < dt * 14) g.effects.spark.emit(z.pos.x, z.baseY + rand(0.2, 1.2), z.pos.z, rand(-2, 2), rand(1, 4), rand(-2, 2), rand(0.2, 0.4), 0.06, 0.02, 0x9ad8ff, 1, 0x2050ff, 0.5, 10, 0.4);
      if (!auth) continue;
      this.g.zombies.slow(z, 0.4, 0.6);
      z.stagger = Math.max(z.stagger, 0.12);
      if (g.zombies.damage(z, 38 * dt, { part: 'body', silent: true, source: 'trap', owner: t.owner })) continue;
      if (Math.random() < dt * 4) z.flashT = 0.06;
    }
    t.zapT -= dt;
    if (zapped && t.zapT <= 0) { t.zapT = rand(0.25, 0.5); g.audio.zap(t.pos, 0.5); }
    const coil = t.obj.userData.coil;
    if (coil) coil.material.emissiveIntensity = zapped ? 2 + Math.random() * 3 : 0;
    if (t.life < 5) t.obj.visible = Math.sin(t.t * 20) > 0;
    if (t.life <= 0) t.dead = true;
  }

  turret(t, dt, auth) {
    const g = this.g, Z = g.zombies;
    t.cd -= dt;
    t.scanT -= dt;
    const base = _v.set(t.pos.x, t.pos.y + 0.87, t.pos.z);
    // pick the nearest zombie in line of sight
    if (t.scanT <= 0 || !t.target || t.target.dead) {
      t.scanT = 0.25;
      t.target = null;
      let bd = 22;
      for (const z of Z.alive) {
        const d = base.distanceTo(z.hips);
        if (d >= bd) continue;
        _d.subVectors(z.hips, base).normalize();
        if (g.world.raycast(base, _d, d - 0.3)) continue;
        bd = d;
        t.target = z;
      }
    }
    const head = t.head;
    if (t.target && t.ammo > 0) {
      const aim = _w.copy(t.target.hips).lerp(t.target.neck, 0.45);
      const ty = Math.atan2(aim.x - t.pos.x, aim.z - t.pos.z) - t.yaw;
      let dy = Math.atan2(Math.sin(ty - head.rotation.y), Math.cos(ty - head.rotation.y));
      head.rotation.y += clamp(dy, -7 * dt, 7 * dt);
      const pitch = -Math.atan2(aim.y - base.y, Math.hypot(aim.x - base.x, aim.z - base.z));
      head.rotation.x += clamp(pitch - head.rotation.x, -5 * dt, 5 * dt);
      if (Math.abs(dy) < 0.12 && t.cd <= 0) {
        t.cd = 0.12;
        t.ammo--;
        t.obj.updateMatrixWorld(true);
        const mz = t.muzzle.getWorldPosition(new THREE.Vector3());
        _d.subVectors(aim, mz).normalize();
        _d.x += rand(-0.02, 0.02); _d.y += rand(-0.02, 0.02); _d.z += rand(-0.02, 0.02);
        _d.normalize();
        const wh = g.world.raycast(mz, _d, 30);
        const hits = Z.raycast(mz, _d, wh ? wh.t : 30, []);
        let end = wh ? wh.point : _w.copy(_d).multiplyScalar(30).add(mz);
        if (hits.length) {
          const h = hits[0];
          const pt = new THREE.Vector3().copy(_d).multiplyScalar(h.t).add(mz);
          const dmg = h.part === 'head' ? 60 : 26;
          if (auth) g.zombies.damage(h.z, dmg, { part: h.part, side: h.side, dir: _d.clone(), point: pt, source: 'trap', owner: t.owner });
          g.effects.blood(pt, _d, 0.6);
          end = pt;
        } else if (wh) g.effects.impact(wh.point, wh.normal, !!wh.collider?.metal);
        g.effects.tracer(mz, end.clone ? end.clone() : end, 0xffc070, 0.012);
        g.effects.flash(mz, 0xffb060, 10, 0.05, 6);
        g.audio.turret(mz);
      }
    } else {
      head.rotation.y += dt * 0.6; // idle sweep
      head.rotation.x *= 0.95;
    }
    if (t.ammo <= 0) {
      head.rotation.x = Math.min(0.5, head.rotation.x + dt);
      t.idle = (t.idle || 0) + dt;
      if (t.idle > 6) t.dead = true;
    }
  }

  claymore(t, dt, auth) {
    const g = this.g;
    if (t.armT > 0) { t.armT -= dt; return; }
    if (!auth) return;
    const fx = Math.sin(t.yaw), fz = Math.cos(t.yaw);
    for (const z of this.zombiesNear(t, 3.4)) {
      const dx = z.pos.x - t.pos.x, dz = z.pos.z - t.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      if ((dx * fx + dz * fz) / d < 0.55) continue;
      t.dead = true;
      const p = new THREE.Vector3(t.pos.x + fx * 1.2, t.pos.y + 0.5, t.pos.z + fz * 1.2);
      g.explode(p, 5.5, 520, { self: 35, source: 'trap', owner: t.owner, hurtAll: true });
      return;
    }
  }

  oil(t, dt, auth) {
    const g = this.g;
    t.life -= dt;
    const inside = auth ? this.zombiesNear(t, t.radius) : [];
    for (const z of inside) {
      this.g.zombies.slow(z, 0.3, 0.6);
      if (t.lit > 0) z.burnT = Math.max(z.burnT, 3);
      else if (z.burnT > 0) this.ignite(t);
    }
    if (t.lit > 0) {
      t.lit -= dt;
      for (let k = 0; k < 4; k++) {
        const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * t.radius * 0.9;
        g.effects.fire(_v.set(t.pos.x + Math.cos(a) * r, t.pos.y + 0.05, t.pos.z + Math.sin(a) * r), 0.9, dt);
      }
      if (t.light) t.light.intensity = 40 + Math.random() * 25;
      const P = g.player.pos;
      if (!g.player.dead && Math.abs(P.y - t.pos.y) < 1 && Math.hypot(P.x - t.pos.x, P.z - t.pos.z) < t.radius) {
        t.hurtT = (t.hurtT || 0) - dt;
        if (t.hurtT <= 0) { t.hurtT = 0.4; g.damagePlayer(5, null); }
      }
      if (t.lit <= 0) t.dead = true;
    }
    if (t.life <= 0 && !(t.lit > 0)) t.dead = true;
  }

  ignite(t) {
    if (t.id !== 'oil' || t.lit > 0) return;
    const co = this.g.coop;
    if (co.host) co.emit({ t: 'trapLit', i: t.tid });
    else if (co.client) co.send({ t: 'ign', i: t.tid });
    t.lit = 10;
    t.light = new THREE.PointLight(0xff7a2a, 50, 14, 1.6);
    t.light.position.set(t.pos.x, t.pos.y + 1.2, t.pos.z);
    this.scene.add(t.light);
    t.obj.children[0].material = this.mat.dark;
    this.g.audio.explosion(t.pos, 0.35);
    this.g.effects.flash(_v.set(t.pos.x, t.pos.y + 1, t.pos.z), 0xff8a30, 60, 0.4, 14);
  }

  /** Bullets and explosions can light oil slicks. */
  onImpact(point, radius = 0) {
    for (const t of this.list) {
      if (t.id !== 'oil' || t.lit > 0) continue;
      if (Math.abs(point.y - t.pos.y) < 1.5 + radius && Math.hypot(point.x - t.pos.x, point.z - t.pos.z) < t.radius + radius) this.ignite(t);
    }
  }

  /** Explosions light oil slicks (the other traps are sturdy). */
  onExplosion(pos, radius) {
    this.onImpact(pos, radius * 0.6);
  }

  hudText() {
    const n = this.inv[this.sel] | 0;
    const total = TRAP_ORDER.reduce((a, k) => a + this.inv[k], 0);
    if (!total) return '';
    return `<span class="ico">${TRAPS[this.sel].icon}</span> ${TRAPS[this.sel].name} <b>×${n}</b> <kbd>${actKey('trap')}</kbd>${TRAP_ORDER.filter((k) => this.inv[k] > 0).length > 1 ? ` <kbd>${actKey('trapSwitch')}</kbd>` : ''}`;
  }
}

