// Bonus objectives during waves: defend a generator, hold a zone, hunt a runaway, destroy nests.
//
// The host (or the solo player) picks and runs them; co-op clients get "obj+" (start), "objs" (state,
// a few times a second), "objn" (a nest died) and "obj-" (end), and only draw them. Everyone is paid.
// Nothing is lost on a failure except the bonus.
import * as THREE from 'three';
import { rand, pick, clamp, makeCanvas, canvasTexture } from './util.js';

export const OBJECTIVES = {
  defend: { name: 'DEFEND THE GENERATOR', desc: 'Part of the horde goes for it. Keep it running until the wave is over.', fail: 'The generator was destroyed' },
  hold: { name: 'HOLD THE ZONE', desc: 'Stand in the circle until the bar is full.', fail: 'Out of time', limit: 90 },
  hunt: { name: 'KILL THE RUNAWAY', desc: 'It runs from you. Bring it down before it gets away.', fail: 'The runaway got away', limit: 75 },
  nests: { name: 'DESTROY THE NESTS', desc: 'They hatch zombies. Shoot them, blow them up or bash them.', fail: 'Out of time', limit: 100 },
};
const KINDS = Object.keys(OBJECTIVES);
const ZONE_R = 5, HOLD_TIME = 30, NESTS = 3, STATE_DT = 0.2;
const START_DELAY = 4; // seconds after the wave starts, once its banner is gone

/** Two waves out of five have an objective; boss waves (every fifth) never do. */
export const hasObjective = (wave) => wave % 5 === 2 || wave % 5 === 4;

const _v = new THREE.Vector3();

/**
 * Cells a player can walk to, per floor (same grid as the zombies' navigation). Zombies come from
 * places players can't reach, so their own grid isn't enough to choose where to put things.
 */
function playArea(W) {
  if (W._playArea) return W._playArea;
  const { min, cell, n } = W.floors[0].nav;
  const B = W.def.vsBounds || [-58, 58, -58, 58];
  const p = new THREE.Vector3();
  const walkable = (f, i, j) => {
    const x = min + (i + 0.5) * cell, z = min + (j + 0.5) * cell, y = W.floors[f].y;
    if (x < B[0] || x > B[1] || z < B[2] || z > B[3]) return false;
    const ground = W.collide(p.set(x, y, z), 0.42, y, 1.8, true);
    return Math.hypot(p.x - x, p.z - z) < 0.25 && Math.abs(ground - y) < 0.35;
  };
  W._playArea = W.floors.map((F, f) => {
    const seen = new Uint8Array(n * n), stack = [];
    const add = (i, j) => {
      if (i < 0 || j < 0 || i >= n || j >= n || seen[j * n + i] || !walkable(f, i, j)) return;
      seen[j * n + i] = 1;
      stack.push(i, j);
    };
    // the ground floor from where the player starts, the others from the top of the escalators
    const from = f === 0 ? [[0, 4]] : W.links.flatMap((L) => L.ends.filter((e) => e.f === f).map((e) => [e.x, e.z]));
    for (const [x, z] of from) {
      const i = Math.floor((x - min) / cell), j = Math.floor((z - min) / cell);
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) add(i + a, j + b);
    }
    while (stack.length) {
      const j = stack.pop(), i = stack.pop();
      add(i + 1, j); add(i - 1, j); add(i, j + 1); add(i, j - 1);
    }
    return seen;
  });
  return W._playArea;
}

export class Objectives {
  constructor(game) {
    this.g = game;
    this.cur = null;
    this.last = null; // kind of the previous one, so that they alternate
    this.wait = 0;
    this.next = null;
    this.lure = null; // the generator, as something zombies can chase and hit
    this.paid = { t: -9, n: 0 };
    this._marks = [];
    this.buildModels();
  }

  // ---------------------------------------------------------------- models (built once, hidden: no shader hitch mid-wave)
  buildModels() {
    const M = (o) => new THREE.MeshStandardMaterial(o);
    const glow = (r, g, b, o = {}) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false, ...o });
    const mesh = (parent, geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    const root = () => {
      const o = new THREE.Group();
      o.visible = false;
      this.g.scene.add(o);
      return o;
    };

    // zone: a ring on the ground and a low wall of light
    const zone = (this.zone = root());
    const [c, x] = makeCanvas(4, 64);
    const grad = x.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, '#000');
    grad.addColorStop(1, '#fff');
    x.fillStyle = grad;
    x.fillRect(0, 0, 4, 64);
    this.zoneMat = glow(1, 0.8, 0.2, { transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, map: canvasTexture(c) });
    this.ringMat = glow(2, 1.5, 0.4, { transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const wall = mesh(zone, new THREE.CylinderGeometry(ZONE_R, ZONE_R, 1.5, 48, 1, true), this.zoneMat, 0, 0.77, 0);
    const ring = mesh(zone, new THREE.RingGeometry(ZONE_R - 0.14, ZONE_R, 64).rotateX(-Math.PI / 2), this.ringMat, 0, 0.05, 0);
    wall.castShadow = wall.receiveShadow = ring.castShadow = ring.receiveShadow = false;

    // generator: a yellow engine block on a steel frame
    const gen = (this.gen = root());
    const paint = M({ color: 0xb8861c, roughness: 0.55, metalness: 0.35 }), steel = M({ color: 0x3a3d42, roughness: 0.45, metalness: 0.8 }), dark = M({ color: 0x17181b, roughness: 0.7, metalness: 0.4 });
    for (const z of [-0.36, 0.36]) {
      mesh(gen, new THREE.BoxGeometry(1.5, 0.07, 0.07), steel, 0, 0.05, z);
      mesh(gen, new THREE.BoxGeometry(1.5, 0.06, 0.06), steel, 0, 1.08, z);
      for (const px of [-0.72, 0.72]) mesh(gen, new THREE.BoxGeometry(0.06, 1.08, 0.06), steel, px, 0.54, z);
    }
    mesh(gen, new THREE.BoxGeometry(0.78, 0.62, 0.62), paint, -0.26, 0.42, 0);
    mesh(gen, new THREE.CylinderGeometry(0.29, 0.29, 0.5, 18).rotateZ(Math.PI / 2), dark, 0.4, 0.42, 0);
    for (let i = 0; i < 5; i++) mesh(gen, new THREE.CylinderGeometry(0.31, 0.31, 0.025, 18).rotateZ(Math.PI / 2), steel, 0.2 + i * 0.1, 0.42, 0);
    mesh(gen, new THREE.CylinderGeometry(0.17, 0.17, 1.1, 14).rotateZ(Math.PI / 2), paint, 0, 0.92, 0);
    mesh(gen, new THREE.CylinderGeometry(0.04, 0.04, 0.5, 8), dark, -0.56, 1.0, -0.2);
    mesh(gen, new THREE.BoxGeometry(0.34, 0.26, 0.03), dark, -0.3, 0.5, 0.325);
    this.genLamp = glow(0.4, 3, 0.6);
    for (const px of [-0.4, -0.3, -0.2]) mesh(gen, new THREE.BoxGeometry(0.05, 0.05, 0.02), this.genLamp, px, 0.55, 0.345).castShadow = false;

    // nests: lumps of flesh with glowing sacs
    const flesh = M({ color: 0x5e1a1c, roughness: 0.32, metalness: 0.05, emissive: 0x1c0305 });
    const sac = glow(1.6, 0.75, 0.12);
    const lump = new THREE.IcosahedronGeometry(1, 3), P = lump.attributes.position;
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i);
      _v.multiplyScalar(1 + 0.1 * Math.sin(_v.x * 7 + 1) * Math.sin(_v.y * 8) + 0.07 * Math.sin(_v.z * 11 + _v.x * 5));
      P.setXYZ(i, _v.x, _v.y, _v.z);
    }
    lump.computeVertexNormals();
    const ball = new THREE.SphereGeometry(1, 12, 9);
    this.nestModels = Array.from({ length: NESTS }, (_, k) => {
      const o = root();
      for (const [lx, ly, lz, s] of [[0, 0.5, 0, 0.72], [0.45, 0.25, 0.25, 0.42], [-0.42, 0.28, 0.2, 0.46], [0.05, 0.25, -0.5, 0.44], [0.08, 1.05, 0.02, 0.4]]) {
        const m = mesh(o, lump, flesh, lx, ly, lz);
        m.scale.setScalar(s);
        m.rotation.set(k + lx * 5, k * 2 + lz * 7, lx);
      }
      for (const [sx, sy, sz, s] of [[0.32, 0.92, 0.5, 0.13], [-0.4, 0.72, 0.48, 0.16], [0.62, 0.55, -0.12, 0.12], [-0.55, 0.62, -0.36, 0.13], [0.05, 1.2, 0.34, 0.12], [0.1, 0.75, -0.72, 0.15]]) {
        const m = mesh(o, ball, sac, sx, sy, sz);
        m.scale.setScalar(s);
        m.castShadow = false;
      }
      return o;
    });
  }

  // ---------------------------------------------------------------- choosing places
  /** Work out the walkable area while the map loads rather than in the middle of a wave. */
  prepare() {
    playArea(this.g.world);
  }

  /**
   * `count` open spots at a walking distance (in metres) between min and max from the players, at least
   * `sep` apart. `clear`: radius that must be free; `share`: how much of it. Null when there is no room.
   */
  spots(count, { min, max, clear, share = 1, sep = 16 }) {
    const g = this.g, W = g.world, area = playArea(W);
    const players = g.targets().filter((t) => !t.dead);
    if (!players.length) return null;
    W.updateNav(g.targets());
    const { min: m0, cell, n } = W.floors[0].nav;
    const cand = [];
    W.floors.forEach((F, f) => {
      const direct = players.some((t) => t.floor === f);
      const dist = direct ? F.nav.dist : F.linkDist;
      if (!dist) return;
      for (let c = 0; c < n * n; c++) {
        if (!area[f][c] || F.nav.blocked[c] || dist[c] === 65535) continue;
        cand.push([f, c, dist[c] + (direct ? 0 : 20)]);
      }
    });
    for (let i = cand.length - 1; i > 0; i--) { // shuffle
      const j = (Math.random() * (i + 1)) | 0;
      [cand[i], cand[j]] = [cand[j], cand[i]];
    }
    const r = Math.ceil(clear);
    const open = (f, c) => {
      const ci = c % n, cj = (c / n) | 0;
      let ok = 0, all = 0;
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
        if (a * a + b * b > clear * clear) continue;
        all++;
        if (ci + a >= 0 && ci + a < n && cj + b >= 0 && cj + b < n && area[f][(cj + b) * n + ci + a]) ok++;
      }
      return ok >= all * share;
    };
    for (const k of [1, 0.6, 0.3]) {
      const out = [];
      for (const [f, c, d] of cand) {
        if (d < min * k || d > max / k) continue;
        const x = m0 + ((c % n) + 0.5) * cell, z = m0 + (((c / n) | 0) + 0.5) * cell;
        if (W.linkAt(x, z, 1.5) || out.some((o) => Math.hypot(o.x - x, o.z - z) < sep * k)) continue;
        if (W.barrels.some((b) => b.alive && Math.abs(b.pos.y - W.floors[f].y) < 2 && Math.hypot(b.pos.x - x, b.pos.z - z) < 2.5)) continue;
        if (!open(f, c)) continue;
        const y = W.floors[f].y;
        W.collide(_v.set(x, y, z), 0.75, y, 1.8, true);
        if (Math.hypot(_v.x - x, _v.z - z) > 0.01) continue; // touches a wall or a prop
        out.push(new THREE.Vector3(x, y, z));
        if (out.length === count) return out;
      }
    }
    return null;
  }

  /** A fixed point for zombies to walk to, with its own flow field. dead: they don't attack it. */
  goal(pos, o) {
    const W = this.g.world, floor = W.floorOf(pos.y);
    return { pos, vel: null, floor, link: null, field: W.floors[floor].nav.computeMulti([[pos.x, pos.z]]), ...o };
  }

  // ---------------------------------------------------------------- start and end
  /** Host: a wave begins. */
  onWaveStart(wave) {
    this.wait = 0;
    if (!hasObjective(wave)) return;
    this.next = pick(KINDS.filter((k) => k !== this.last));
    this.wait = START_DELAY;
  }

  /** Host: set the chosen objective up in the world. */
  start(kind) {
    const g = this.g, n = g.wave, squad = 1 + 0.4 * (g.coop.playerCount() - 1);
    const m = { t: 'obj+', k: kind, T: OBJECTIVES[kind].limit || 0, hp: 0, z: 0 };
    let pts = null;
    if (kind === 'defend') {
      pts = this.spots(1, { min: 10, max: 32, clear: 2 });
      m.hp = Math.round((900 + 120 * n) * squad);
    } else if (kind === 'hold') pts = this.spots(1, { min: 16, max: 45, clear: 4, share: 0.8 });
    else if (kind === 'nests') {
      pts = this.spots(NESTS, { min: 14, max: 60, clear: 1.5, sep: 18 });
      m.hp = Math.round(350 * (1 + (n - 1) * 0.12) * squad);
    } else {
      pts = this.spots(1, { min: 24, max: 60, clear: 1 });
      if (pts) {
        const s = g.waveScales();
        const z = g.zombies.spawn('runner', pts[0], { ...s, hpScale: s.hpScale * 7 * squad });
        z.wp = this.waypoint(z.pos);
        z.wpT = 0;
        m.z = z.nid;
        m.hp = z.maxHp;
        for (let i = 0; i < 3; i++) g.zombies.spawn('walker', _v.set(pts[0].x + rand(-1.5, 1.5), pts[0].y, pts[0].z + rand(-1.5, 1.5)), s);
      }
    }
    if (!pts) return; // no room (should not happen on these maps): just a normal wave
    this.last = kind;
    m.p = pts.map((p) => [p.x, p.y, p.z]);
    g.coop.emit(m);
    this.begin(m);
  }

  /** Everyone: show it. */
  begin(m) {
    if (!OBJECTIVES[m.k]) return;
    this.clear();
    const g = this.g, W = g.world, D = OBJECTIVES[m.k];
    const pts = m.p.map((p) => new THREE.Vector3(...p));
    const o = (this.cur = { kind: m.k, pts, pos: pts[0], T: m.T, hp: m.hp, maxHp: m.hp, p: 0, nid: m.z, inside: false, sendT: 0, nests: [], warned: 1 });
    if (m.k === 'defend') {
      this.gen.position.copy(o.pos);
      this.gen.visible = true;
      this.genLamp.color.setRGB(0.4, 3, 0.6);
      o.collider = W.addCollider(o.pos.x - 0.76, o.pos.x + 0.76, o.pos.z - 0.42, o.pos.z + 0.42, o.pos.y, o.pos.y + 1.15, { metal: true, noVault: true });
      if (!g.coop.client) this.lure = this.goal(o.pos, { obj: true, dead: false, reach: 0.55 });
    } else if (m.k === 'hold') {
      this.zone.position.copy(o.pos);
      this.zone.visible = true;
    } else if (m.k === 'nests') {
      // nests live in the world's barrel list: bullets, arrows and explosions already look there
      o.nests = pts.map((p, i) => {
        const obj = this.nestModels[i];
        obj.position.copy(p);
        obj.scale.setScalar(1);
        obj.visible = true;
        const b = {
          nest: true, i, obj, pos: new THREE.Vector3(p.x, p.y + 0.7, p.z), home: p, hp: m.hp, maxHp: m.hp, alive: true, hatchT: rand(1, 4), hatched: 0, hitT: 0,
          collider: { minX: p.x - 0.72, maxX: p.x + 0.72, minZ: p.z - 0.72, maxZ: p.z + 0.72, minY: p.y, maxY: p.y + 1.4, barrel: null },
        };
        b.collider.barrel = b;
        W.barrels.push(b);
        return b;
      });
    }
    g.hud.banner(D.name, `${D.desc} Bonus: $${this.bonus().toLocaleString()}`, 4.5, 'objective');
    g.audio.eventCue(true);
  }

  bonus() {
    return 400 + 120 * this.g.wave;
  }

  /** Host: it is over. */
  finish(ok) {
    const o = this.cur, g = this.g;
    if (!o) return;
    const m = { t: 'obj-', ok: ok ? 1 : 0, pay: ok ? this.bonus() : 0 };
    const at = (this.target() || o).pos.clone();
    if (o.kind === 'hunt') {
      const z = this.target();
      if (z) z.wp = null; // got away: from now on it's a zombie like the others
    }
    g.coop.emit(m);
    this.end(m);
    if (ok) {
      g.spawnPickup(_v.copy(at).add(new THREE.Vector3(0.9, 0, 1.1)), 'ammo');
      g.spawnPickup(_v.copy(at).add(new THREE.Vector3(-0.9, 0, 1.1)));
    }
  }

  /** Everyone: pay (or not) and clean up. */
  end(m) {
    const o = this.cur, g = this.g;
    if (!o) return;
    const D = OBJECTIVES[o.kind];
    if (m.ok) {
      g.cash += m.pay;
      g.stats.earned += m.pay;
      g.score += m.pay;
      this.paid = { t: g.time, n: m.pay };
      g.hud.banner('OBJECTIVE COMPLETE', `+$${m.pay.toLocaleString()}`, 3, 'clear');
      g.hud.feed(`${D.name}: +$${m.pay.toLocaleString()}`, 'buy');
    } else {
      if (o.kind === 'defend') {
        g.effects.explosion(_v.copy(o.pos).setY(o.pos.y + 0.6), 4);
        g.audio.explosion(o.pos, 1);
      }
      g.hud.banner('OBJECTIVE FAILED', D.fail, 3, 'dead');
      g.hud.feed(D.fail, 'warn');
    }
    g.audio.eventCue(!!m.ok);
    this.clear();
  }

  /** Host: the last zombie is down. A generator still standing is a win. */
  onWaveCleared() {
    this.wait = 0;
    if (this.cur) this.finish(this.cur.kind === 'defend');
  }

  /** Take everything out of the world. */
  clear() {
    const o = this.cur, W = this.g.world;
    this.wait = 0;
    this.lure = null;
    this.zone.visible = this.gen.visible = false;
    for (const m of this.nestModels) m.visible = false;
    if (o) {
      W.barrels = W.barrels.filter((b) => !b.nest);
      if (o.collider) { W.colliders.splice(W.colliders.indexOf(o.collider), 1); W.buildColliderGrid(); }
    }
    this.cur = null;
  }

  // ---------------------------------------------------------------- what the rest of the game asks
  /** The wave can't end while these are running (zombies keep coming meanwhile, until the time limit). */
  blocksClear() {
    return !!this.cur && (this.cur.kind === 'hold' || this.cur.kind === 'nests');
  }

  /** The runaway, when that is the objective. */
  target() {
    const o = this.cur;
    if (!o || o.kind !== 'hunt') return null;
    const z = this.g.zombies.byNid.get(o.nid);
    return z && !z.dead ? z : null;
  }

  onZombieKilled(z) {
    if (this.cur && this.cur.kind === 'hunt' && z.nid === this.cur.nid) {
      this.cur.pos = z.pos.clone();
      this.finish(true);
    }
  }

  /** Host: a zombie hit the generator. */
  hurtGenerator(amount) {
    const o = this.cur, g = this.g;
    if (!o || o.kind !== 'defend') return;
    o.hp = Math.max(0, o.hp - amount);
    g.sfxAll('impact', _v.copy(o.pos).setY(o.pos.y + 0.6), true);
    const f = o.hp / o.maxHp;
    for (const w of [0.5, 0.25]) if (f <= w && o.warned > w) {
      o.warned = w;
      if (f > 0) g.feedAll(`The generator is down to ${w * 100}%!`, 'warn');
    }
    if (o.hp <= 0) this.finish(false);
  }

  /** A nest was hit by a player (or an explosion). */
  hitNest(b, amount, owner) {
    const g = this.g, co = g.coop;
    if (!b.alive || amount <= 0) return;
    b.hitT = 0.12;
    if (owner === co.myId) {
      g.hud.damageNumber(_v.copy(b.pos).setY(b.pos.y + 0.8), amount, false, amount >= b.hp);
      g.hud.hitmarker(amount >= b.hp, false);
    }
    if (co.client) { co.send({ t: 'barrel', i: g.world.barrels.indexOf(b), d: amount }); return; }
    b.hp -= amount;
    if (b.hp > 0) return;
    co.emit({ t: 'objn', i: b.i });
    this.killNest(b.i);
    if (this.cur.nests.every((q) => !q.alive)) this.finish(true);
  }

  /** Everyone: a nest bursts. */
  killNest(i) {
    const b = this.cur?.nests[i], g = this.g;
    if (!b || !b.alive) return;
    b.alive = false;
    b.hp = 0;
    b.obj.visible = false;
    for (let k = 0; k < 3; k++) g.effects.bloodBurst(_v.set(b.pos.x + rand(-0.4, 0.4), b.pos.y + rand(-0.2, 0.6), b.pos.z + rand(-0.4, 0.4)), 1.6);
    g.effects.bloodPool(b.home, 2.4);
    g.audio.gore(b.pos);
    g.audio.explosion(b.pos, 0.4);
    const left = this.cur.nests.filter((q) => q.alive).length;
    if (left) g.hud.feed(`Nest destroyed · ${left} left`, 'buy');
  }

  /** Where the runaway goes next: away from the players. */
  waypoint(from) {
    const g = this.g, W = g.world, area = playArea(W), { min, cell, n } = W.floors[0].nav;
    const f = W.floorOf(from.y), F = W.floors[f];
    const players = g.targets().filter((t) => !t.dead);
    let best = null, bs = -Infinity;
    for (let i = 0, tries = 0; i < 14 && tries < 4000; tries++) {
      const c = (Math.random() * n * n) | 0;
      if (!area[f][c] || F.nav.blocked[c]) continue;
      i++;
      const x = min + ((c % n) + 0.5) * cell, z = min + (((c / n) | 0) + 0.5) * cell;
      const near = Math.min(50, ...players.map((t) => Math.hypot(t.pos.x - x, t.pos.z - z)));
      const score = near + Math.min(25, Math.hypot(from.x - x, from.z - z)) + rand(0, 12);
      if (score > bs) { bs = score; best = [x, z]; }
    }
    if (!best) return null;
    return this.goal(new THREE.Vector3(best[0], F.y, best[1]), { dead: true });
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    const g = this.g, host = !g.coop.client;
    if (host && this.wait > 0 && g.phase === 'wave') {
      this.wait -= dt;
      if (this.wait <= 0) this.start(this.next);
    }
    const o = this.cur;
    if (!o) return;
    if (o.T > 0) o.T = Math.max(0, o.T - dt);
    this.draw(o, dt);
    if (!host) return;
    if (o.kind === 'hold') this.runHold(o, dt);
    else if (o.kind === 'nests') this.runNests(o, dt);
    else if (o.kind === 'hunt') this.runHunt(o, dt);
    if (this.cur !== o) return;
    if (OBJECTIVES[o.kind].limit && o.T <= 0) { this.finish(false); return; }
    o.sendT -= dt;
    if (o.sendT <= 0 && g.coop.host) {
      o.sendT = STATE_DT;
      g.coop.emit({ t: 'objs', T: +o.T.toFixed(1), hp: Math.round(o.hp), p: +o.p.toFixed(3), in: o.inside ? 1 : 0, nh: o.nests.map((b) => Math.round(b.hp)) }, true);
    }
  }

  /** Client: the host's numbers. */
  applyState(m) {
    const o = this.cur;
    if (!o) return;
    o.T = m.T;
    o.hp = m.hp;
    o.p = m.p;
    o.inside = !!m.in;
    o.nests.forEach((b, i) => { if (b.alive && m.nh[i] > 0) b.hp = m.nh[i]; });
  }

  runHold(o, dt) {
    o.inside = this.g.targets().some((t) => !t.dead && Math.abs(t.pos.y - o.pos.y) < 2 && Math.hypot(t.pos.x - o.pos.x, t.pos.z - o.pos.z) < ZONE_R);
    o.p = clamp(o.p + (o.inside ? dt : -dt / 3) / HOLD_TIME, 0, 1);
    if (o.p >= 1) this.finish(true);
  }

  runNests(o, dt) {
    const g = this.g;
    for (const b of o.nests) {
      if (!b.alive || (b.hatchT -= dt) > 0) continue;
      b.hatchT = rand(5, 8);
      if (g.zombies.count >= g.maxAlive()) continue;
      const a = rand(0, 6.28);
      g.zombies.spawn(g.wave >= 3 && Math.random() < 0.35 ? 'runner' : 'walker', _v.set(b.home.x + Math.cos(a) * 1.3, b.home.y, b.home.z + Math.sin(a) * 1.3), g.waveScales());
      g.sfxAll('splat', b.pos);
    }
  }

  runHunt(o, dt) {
    const z = this.target();
    if (!z) return;
    o.hp = Math.max(0, z.hp);
    if (!z.wp) return;
    z.wpT += dt;
    if (z.wpT > 16 || Math.hypot(z.wp.pos.x - z.pos.x, z.wp.pos.z - z.pos.z) < 2.2) {
      z.wp = this.waypoint(z.pos) || z.wp;
      z.wpT = 0;
    }
  }

  /** Animation of the models. */
  draw(o, dt) {
    const g = this.g, t = g.time;
    if (o.kind === 'hold') {
      const k = o.inside ? 1 : 0.65 + 0.35 * Math.sin(t * 5);
      if (o.inside) { this.zoneMat.color.setRGB(0.4, 1.3, 0.3); this.ringMat.color.setRGB(0.8, 2.6, 0.6); }
      else { this.zoneMat.color.setRGB(1.3, 0.9, 0.2); this.ringMat.color.setRGB(2.4, 1.6, 0.4); }
      this.zoneMat.opacity = 0.2 * k;
      this.ringMat.opacity = 0.8 * k;
    } else if (o.kind === 'defend') {
      const f = o.hp / o.maxHp;
      this.gen.position.y = o.pos.y + Math.sin(t * 55) * 0.004; // engine shake
      if (f < 0.5) this.genLamp.color.setRGB(3, f < 0.25 && Math.sin(t * 14) > 0 ? 0.1 : 1.1, 0.1);
      if (Math.random() < dt * (f < 0.5 ? 26 : 7)) {
        const s = f < 0.5 ? 1.5 : 0.7;
        g.effects.smoke.emit(o.pos.x - 0.56, o.pos.y + 1.3, o.pos.z - 0.2, rand(-0.15, 0.15), rand(0.7, 1.3), rand(-0.15, 0.15), rand(1, 1.8), 0.12, 0.8 * s, f < 0.5 ? 0x222222 : 0x777777, 0.4, 0x333333, 0, 0, 1);
      }
      if (f < 0.25 && Math.random() < dt * 12) g.effects.burnOn(_v.set(o.pos.x - 0.25, o.pos.y + 0.9, o.pos.z));
    } else if (o.kind === 'nests') {
      for (const b of o.nests) {
        if (!b.alive) continue;
        b.hitT = Math.max(0, b.hitT - dt);
        const s = 1 + 0.045 * Math.sin(t * 3 + b.i * 2) - b.hitT * 0.9;
        b.obj.scale.set(s, 2 - s, s);
      }
    } else {
      const z = this.target();
      if (z && Math.random() < dt * 26) g.effects.pickupGlow(z.neck, (this._gold ||= new THREE.Color('#ffc83a')));
    }
  }

  // ---------------------------------------------------------------- HUD
  /** Points to show on screen and on the radar. */
  marks() {
    const o = this.cur, L = this._marks;
    L.length = 0;
    if (!o) return L;
    const add = (x, y, z, icon) => L.push({ x, y, z, icon });
    if (o.kind === 'nests') { for (const b of o.nests) if (b.alive) add(b.pos.x, b.pos.y + 1.1, b.pos.z, '✹'); }
    else if (o.kind === 'hunt') { const z = this.target(); if (z) add(z.pos.x, z.baseY + 2.35, z.pos.z, '☠'); }
    else add(o.pos.x, o.pos.y + 1.9, o.pos.z, o.kind === 'hold' ? '◎' : '⚡');
    return L;
  }

  /** Text and bar of the objective box: { name, text, frac, time }. */
  status() {
    const o = this.cur, D = OBJECTIVES[o.kind];
    const s = { name: D.name, text: '', frac: 0, time: D.limit ? Math.ceil(o.T) : 0 };
    if (o.kind === 'defend') { s.frac = o.hp / o.maxHp; s.text = `Generator at <b>${Math.ceil(s.frac * 100)}%</b>`; }
    else if (o.kind === 'hold') { s.frac = o.p; s.text = o.inside ? 'Hold on!' : 'Get inside the circle'; }
    else if (o.kind === 'hunt') { s.frac = o.hp / o.maxHp; s.text = 'Its health'; }
    else {
      const left = o.nests.filter((b) => b.alive).length;
      s.frac = o.nests.reduce((a, b) => a + Math.max(0, b.hp) / b.maxHp, 0) / o.nests.length;
      s.text = `<b>${left}</b> of ${o.nests.length} nests left`;
    }
    return s;
  }
}
