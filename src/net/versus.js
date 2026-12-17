// Versus: teams of players against each other over the co-op links (1v1, 2v2, 2v1), no zombies.
//
// Two formats:
//  - 'rounds': no respawn, the last team standing wins the round, first team to ROUND_GOAL rounds.
//  - 'dm': team deathmatch, respawn after a few seconds, first team to the kill goal.
// Nothing is bought: everyone carries every weapon and sets up attachments for free in the armory.
//
// The shooter decides the hits (on the bodies as they see them) and sends them; the victim applies
// them with their own health and reports their own death. The host keeps the score, the rounds and
// the clock, and picks the spawn points (two groups at opposite ends of the map).
import * as THREE from 'three';
import { raySphere, rayCapsule } from '../util.js';
import { WEAPONS, WEAPON_ORDER } from '../weapons/defs.js';

export const TEAMS = [
  { name: 'ALPHA', color: '#4aa8ff' },
  { name: 'BRAVO', color: '#ff7a3a' },
];
export const MODE_NAMES = { coop: 'Co-op vs zombies', rounds: 'Versus · rounds', dm: 'Versus · deathmatch' };

const ROUND_GOAL = 5;
const ROUND_TIME = 120; // a round that runs out goes to the team with more players alive
const FREEZE = 4; // seconds frozen at the spawn before a round (and before a deathmatch)
const POST = 4.5; // pause after a round is won
const RESPAWN = 3, PROTECT = 1.5; // deathmatch: respawn delay, then a moment of spawn protection
const KILL_CREDIT = 6; // a death within this many seconds of an enemy hit counts as their kill

// damage to players, as a share of the weapon's damage to zombies (attachments still count)
const PVP_SCALE = { pistol: 0.55, smg: 0.65, rifle: 0.65, shotgun: 0.6, sniper: 0.37, lmg: 0.5, gl: 0.4, magnum: 0.37, bow: 0.56, tesla: 0.35 };
const HEAD_MAX = 2, EXPLO_SCALE = 0.4, MELEE_DMG = 55;
const SRC_LABEL = { frag: 'GRENADE', melee: 'MELEE', gl: 'THUMPER', arrow: 'BOW', bullet: 'EXPLOSIVE AMMO', tesla: 'STORM' };

const $ = (id) => document.getElementById(id);
const V = (a) => (a ? new THREE.Vector3(a[0], a[1], a[2]) : null);
const r2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const _v = new THREE.Vector3(), _c = new THREE.Vector3();
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/**
 * Two groups of spawn points at opposite ends of the map: [[x, y, z, yaw], ...] per team.
 * Walks the ground floor from the survival start, keeps open spots (nothing within about a metre),
 * then takes the far ends along the map's longest axis, facing its middle.
 */
export function computeSpawns(world) {
  const MIN = -60, N = 120;
  const walk = new Uint8Array(N * N); // can't walk through (too high to jump over)
  const tight = new Uint8Array(N * N); // something close by
  const cl = (v) => Math.max(0, Math.min(N - 1, Math.floor(v - MIN)));
  const mark = (arr, c, inf) => {
    for (let j = cl(c.minZ - inf); j <= cl(c.maxZ + inf); j++) for (let i = cl(c.minX - inf); i <= cl(c.maxX + inf); i++) arr[j * N + i] = 1;
  };
  const boxes = world.colliders.filter((c) => !c.zombieOnly && c.minY < 2 && c.maxY > 0.5);
  for (const b of world.barrels) boxes.push(b.collider);
  for (const c of boxes) {
    if (c.maxY > 1.2) mark(walk, c, 0.45);
    mark(tight, c, 1.1);
  }
  // flood fill from where survival starts the player
  let start = cl(4) * N + cl(0);
  if (walk[start]) {
    let bd = Infinity;
    for (let k = 0; k < N * N; k++) {
      if (walk[k]) continue;
      const d = Math.hypot((k % N) - 60, Math.floor(k / N) - 64);
      if (d < bd) { bd = d; start = k; }
    }
  }
  const seen = new Uint8Array(N * N);
  const stack = [start];
  seen[start] = 1;
  while (stack.length) {
    const k = stack.pop(), i = k % N, j = (k - i) / N;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= N || b >= N) continue;
      const n = b * N + a;
      if (!seen[n] && !walk[n]) { seen[n] = 1; stack.push(n); }
    }
  }
  const B = world.def.vsBounds; // optional [minX, maxX, minZ, maxZ] for the spawns
  const inB = (i, j) => !B || (MIN + i + 0.5 > B[0] && MIN + i + 0.5 < B[1] && MIN + j + 0.5 > B[2] && MIN + j + 0.5 < B[3]);
  const ok = (i, j) => i >= 0 && j >= 0 && i < N && j < N && seen[j * N + i] && !tight[j * N + i] && inB(i, j);
  const cand = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!ok(i, j)) continue;
    let n = 0;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) n += ok(i + a, j + b) ? 1 : 0;
    if (n >= 15) cand.push([MIN + i + 0.5, MIN + j + 0.5]);
  }
  if (cand.length < 8) return null;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, cx = 0, cz = 0;
  for (const [x, z] of cand) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    cx += x; cz += z;
  }
  cx /= cand.length;
  cz /= cand.length;
  const ax = x1 - x0 > z1 - z0 ? 0 : 1;
  const yawTo = (x, z) => Math.atan2(-(cx - x), -(cz - z)); // forward is (-sin yaw, -cos yaw)
  const side = (low) => {
    const sorted = cand.slice().sort((a, b) => (low ? a[ax] - b[ax] : b[ax] - a[ax]));
    const anchor = sorted[0];
    const band = sorted.filter((c) => Math.abs(c[ax] - anchor[ax]) < 14);
    band.sort((a, b) => Math.hypot(a[0] - anchor[0], a[1] - anchor[1]) - Math.hypot(b[0] - anchor[0], b[1] - anchor[1]));
    const pts = [];
    for (const sep of [3.5, 2]) {
      for (const [x, z] of band) {
        if (pts.length >= 6) break;
        if (pts.some((p) => Math.hypot(p[0] - x, p[2] - z) < sep)) continue;
        pts.push([x, world.groundBelow(x, 0.3, z), z, yawTo(x, z)]);
      }
      if (pts.length >= 2) break;
    }
    return pts;
  };
  return [side(true), side(false)];
}

export class Versus {
  constructor(game) {
    this.g = game;
    this.on = false;
    this.mode = 'rounds';
    this.teams = new Map(); // player id -> 0 | 1
    this.score = [0, 0];
    this.stats = new Map(); // player id -> { k, d }
    this.round = 0;
    this.phase = 'pre'; // pre (frozen at the spawn) | live | post (round won)
    this.T = 0;
    this.goal = ROUND_GOAL;
    this.sp = null;
    this.dead = new Set(); // host, rounds: who is down this round
    this.respawnT = 0;
    this.protectT = 0;
    this.lastHit = null;
    this.ended = false;
    this.kit = {}; // attachments chosen per weapon, kept from one match to the next
    this.kitCur = null;
    this._hits = [];
  }

  get co() { return this.g.coop; }
  get myTeam() { return this.teams.get(this.co.myId) ?? 0; }
  isAlly(id) { return this.teams.get(id) === this.myTeam; }
  nameOf(id) { return id === this.co.myId ? this.co.myName() : this.co.peers.get(id)?.name || 'Player'; }
  teamSize(t) { let n = 0; for (const v of this.teams.values()) n += v === t ? 1 : 0; return n; }
  stat(id) { let s = this.stats.get(id); if (!s) this.stats.set(id, (s = { k: 0, d: 0 })); return s; }

  /** Frozen at the spawn before a round: look around, switch guns, but no moving or shooting. */
  get frozen() { return this.on && this.phase === 'pre'; }
  get holdFire() { return this.on && (this.phase === 'pre' || this.ended); }
  frozenInput(input) {
    const f = this._frozen || (this._frozen = { mouse: null, act: () => false, actHit: () => false, hit: () => false });
    f.mouse = input.mouse;
    return f;
  }

  // ---------------------------------------------------------------- match flow
  /** From Game.newGame, before the player and weapons are reset: a versus match (cfg) or survival (null). */
  setup(cfg) {
    this.on = !!cfg;
    document.body.classList.toggle('versus', this.on);
    if (!cfg) return;
    this.mode = cfg.mode === 'dm' ? 'dm' : 'rounds';
    this.teams = new Map(cfg.teams);
    this.score = [0, 0];
    this.stats = new Map([...this.teams.keys()].map((id) => [id, { k: 0, d: 0 }]));
    this.round = 0;
    this.phase = 'pre';
    this.T = FREEZE;
    this.goal = this.mode === 'rounds' ? ROUND_GOAL : Math.max(this.teamSize(0), this.teamSize(1)) > 1 ? 25 : 15;
    this.dead.clear();
    this.respawnT = this.protectT = 0;
    this.lastHit = null;
    this.ended = false;
    this.sp = null;
  }

  /** End of Game.newGame: the host picks the spawns and starts the first round. */
  begin() {
    const g = this.g;
    g.hud.banner(this.mode === 'rounds' ? 'VERSUS · ROUNDS' : 'TEAM DEATHMATCH', `You are ${TEAMS[this.myTeam].name} · ${this.goalText()}`, 3, 'title');
    if (!this.co.host) return;
    this.sp = computeSpawns(g.world) || [[[0, 0, -20, Math.PI]], [[0, 0, 20, 0]]];
    this.startRound();
  }

  stop() {
    this.on = false;
    document.body.classList.remove('versus');
  }

  goalText() {
    return this.mode === 'rounds' ? `first team to ${this.goal} rounds` : `first team to ${this.goal} kills`;
  }

  /** Host: next round (deathmatch: the one and only "round" at the start). */
  startRound() {
    const m = { t: 'vr', n: this.round + 1, sp: this.sp, sc: this.score, T: FREEZE };
    this.co.emit(m);
    this.onRound(m);
  }

  /** Everyone: a round starts, frozen at the spawn. */
  onRound(m) {
    const g = this.g;
    this.sp = m.sp;
    this.round = m.n;
    this.score = m.sc;
    this.phase = 'pre';
    this.T = m.T;
    this.dead.clear();
    g.clearEntities();
    g.world.resetBarrels();
    this.spawnSelf(true);
    if (this.mode === 'rounds') g.hud.banner('ROUND ' + m.n, `${TEAMS[0].name} ${this.score[0]} – ${this.score[1]} ${TEAMS[1].name} · ${this.goalText()}`, 3.2, 'wave');
  }

  /** Host: the spawn freeze is over. */
  setPhase(ph, T) {
    const m = { t: 'vp', ph, T };
    this.co.emit(m);
    this.onPhase(m);
  }

  onPhase(m) {
    this.phase = m.ph;
    this.T = m.T;
    if (m.ph === 'live') {
      this.g.hud.banner('FIGHT!', '', 1.2, 'wave');
      this.g.audio.waveStart();
    }
  }

  /** Host: clock-driven transitions. */
  hostUpdate() {
    if (this.ended) return;
    if (this.phase === 'pre' && this.T <= 0) this.setPhase('live', this.mode === 'rounds' ? ROUND_TIME : 0);
    else if (this.phase === 'live' && this.mode === 'rounds' && this.T <= 0) this.timeUp();
    else if (this.phase === 'post' && this.T <= 0) {
      const best = this.score[0] >= this.score[1] ? 0 : 1;
      if (this.score[best] >= this.goal) this.end(best);
      else this.startRound();
    }
  }

  aliveCounts() {
    const n = [0, 0];
    for (const [id, t] of this.teams) if (!this.dead.has(id)) n[t]++;
    return n;
  }

  timeUp() {
    const n = this.aliveCounts();
    this.roundOver(n[0] > n[1] ? 0 : n[1] > n[0] ? 1 : -1, true);
  }

  /** Host, rounds: a team has nobody left standing. */
  checkWipe() {
    if (this.mode !== 'rounds' || this.phase !== 'live' || this.ended) return;
    const n = this.aliveCounts();
    if (!n[0] || !n[1]) this.roundOver(n[0] ? 0 : n[1] ? 1 : -1, false);
  }

  roundOver(w, timeUp) {
    if (w >= 0) this.score[w]++;
    const m = { t: 'vo', w, sc: this.score, tu: timeUp ? 1 : 0 };
    this.co.emit(m);
    this.onRoundOver(m);
  }

  onRoundOver(m) {
    const g = this.g;
    this.phase = 'post';
    this.T = POST;
    this.score = m.sc;
    const sub = `${TEAMS[0].name} ${m.sc[0]} – ${m.sc[1]} ${TEAMS[1].name}`;
    if (m.w < 0) g.hud.banner(m.tu ? 'TIME UP · DRAW' : 'DRAW', sub, 3.5, 'event');
    else {
      const mine = m.w === this.myTeam;
      g.hud.banner(`${TEAMS[m.w].name} WINS THE ROUND`, (m.tu ? 'Time up · more players standing · ' : '') + sub, 3.5, mine ? 'clear' : 'dead');
      g.audio.eventCue(mine);
    }
  }

  /** Host: the match is decided. */
  end(w) {
    if (this.ended) return;
    this.ended = true;
    const m = { t: 've', w, sc: this.score, st: this.statRows() };
    this.co.emit(m);
    this.onEnd(m);
  }

  onEnd(m) {
    const g = this.g;
    this.ended = true;
    this.score = m.sc;
    if (m.st) this.takeStats(m.st);
    const mine = m.w === this.myTeam;
    g.hud.banner(m.w < 0 ? 'DRAW' : mine ? 'VICTORY' : 'DEFEAT', m.w < 0 ? '' : `${TEAMS[m.w].name} wins the match`, 3, mine ? 'clear' : 'dead');
    g.audio.eventCue(mine);
    setTimeout(() => { if (this.on && this.co.active && g.state === 'play') this.showEnd(m.w); }, 2600);
  }

  /** The end screen (reuses the game-over one). */
  showEnd(w) {
    const g = this.g;
    g.state = 'over';
    g.input.unlock();
    g.hud.show(false);
    g.shopOpen = false;
    g.shop.close();
    $('pause').classList.add('hidden');
    g.paused = false;
    const mine = w === this.myTeam;
    const h2 = $('gameover').querySelector('h2');
    h2.textContent = w < 0 ? 'DRAW' : mine ? 'VICTORY' : 'DEFEAT';
    h2.className = mine ? 'win' : 'red';
    const again = document.querySelector('#gameover [data-ui="again"]');
    again.style.display = this.co.host ? '' : 'none';
    again.textContent = 'REMATCH (EVERYONE)';
    const rows = [...this.teams].sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([id, t]) => {
      const s = this.stat(id);
      return `<div><b style="color:${TEAMS[t].color}">${s.k} / ${s.d}</b><span>${esc(this.nameOf(id))} · kills / deaths</span></div>`;
    }).join('');
    $('go-stats').innerHTML = `<div><b><span style="color:${TEAMS[0].color}">${this.score[0]}</span> – <span style="color:${TEAMS[1].color}">${this.score[1]}</span></b><span>${this.mode === 'rounds' ? 'Rounds' : 'Team kills'}</span></div>${rows}`;
    $('go-best').textContent = (w < 0 ? 'Nobody wins' : `${TEAMS[w].name} wins`) + ` · ${this.mode === 'rounds' ? 'Rounds' : 'Team deathmatch'} on ${g.world.def.name}`;
    $('gameover').classList.remove('hidden');
  }

  statRows() {
    return [...this.stats].map(([id, s]) => [id, s.k, s.d]);
  }

  takeStats(rows) {
    for (const [id, k, d] of rows) this.stats.set(id, { k, d });
  }

  // ---------------------------------------------------------------- spawning
  /** Put the local player at one of their team's spawn points, healed and with full ammo. */
  spawnSelf(start) {
    const g = this.g, P = g.player, t = this.myTeam;
    const pts = this.sp && this.sp[t] && this.sp[t].length ? this.sp[t] : [[0, 0, t ? 20 : -20, t ? 0 : Math.PI]];
    let pt = pts[0];
    if (start) {
      // round start: one point each, in player id order
      const ids = [...this.teams].filter(([, tt]) => tt === t).map(([id]) => id).sort((a, b) => a - b);
      pt = pts[Math.max(0, ids.indexOf(this.co.myId)) % pts.length];
    } else {
      // respawn: the point furthest from the living enemies
      let best = -1;
      for (const q of pts) {
        let dmin = 1e9;
        for (const p of this.co.peers.values()) {
          if (this.isAlly(p.id) || !p.s || p.s.dead) continue;
          dmin = Math.min(dmin, Math.hypot(p.s.x - q[0], p.s.z - q[2]));
        }
        dmin += Math.random() * 6;
        if (dmin > best) { best = dmin; pt = q; }
      }
    }
    P.respawn(new THREE.Vector3(pt[0], pt[1], pt[2]));
    P.yaw = pt[3];
    P.pitch = 0;
    P.armor = 0;
    P.slideT = 0;
    const wc = g.weapons;
    for (const w of Object.values(wc.owned)) {
      w.mag = w.stats.mag;
      w.reserve = w.stats.reserve;
    }
    wc.reloading = false;
    wc.charge = 0;
    g.grenades = 2;
    g.deathTimer = undefined;
    this.protectT = start ? 0 : PROTECT;
    this.respawnT = 0;
    this.lastHit = null;
  }

  /** Weapon controller reset: the whole arsenal, with the attachments picked last match. */
  giveAll(wc) {
    for (const id of WEAPON_ORDER) {
      // standard rounds only: no explosive, incendiary, hollow-point or piercing ammo, no fire or bomb arrows
      const kit = { ...(this.kit[id] || {}) };
      delete kit.ammo;
      wc.give(id, kit);
    }
    wc.equip(this.kitCur && wc.owned[this.kitCur] ? this.kitCur : 'rifle', true);
  }

  saveKit(wc) {
    for (const [id, w] of Object.entries(wc.owned)) this.kit[id] = { ...w.loadout };
    this.kitCur = wc.currentId;
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    const g = this.g;
    this.T = Math.max(0, this.T - dt);
    this.protectT = Math.max(0, this.protectT - dt);
    if (this.mode === 'dm' && g.player.dead && this.respawnT > 0 && !this.ended) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.spawnSelf(false);
    }
    if (this.co.host) this.hostUpdate();
  }

  // ---------------------------------------------------------------- hits
  /** Enemy bodies along a ray, nearest first: [{ peer, t, part }]. */
  raycast(o, d, maxT) {
    const out = this._hits;
    out.length = 0;
    for (const p of this.co.peers.values()) {
      if (!p.avatar || !p.s || p.s.dead || this.isAlly(p.id)) continue;
      // quick reject on the distance to the body
      const cx = p.s.x - o.x, cy = p.s.y + 1 - o.y, cz = p.s.z - o.z;
      const tp = cx * d.x + cy * d.y + cz * d.z;
      if (tp < -2 || tp > maxT + 2 || cx * cx + cy * cy + cz * cz - tp * tp > 4) continue;
      const H = p.avatar.hitShapes();
      let best = Infinity, part = null;
      const tb = rayCapsule(o, d, H.b0, H.b1, 0.24);
      const tl = rayCapsule(o, d, H.l0, H.l1, 0.2);
      const th = raySphere(o, d, H.head, 0.17);
      if (tb >= 0 && tb < best) { best = tb; part = 'body'; }
      if (tl >= 0 && tl < best) { best = tl; part = 'legs'; }
      if (th >= 0 && th < best + 0.12) { best = Math.min(best, th); part = 'head'; }
      if (part && best <= maxT) out.push({ peer: p, t: best, part });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  /** Middle of a player's body (for arcs, numbers and explosions). */
  center(p, out) {
    return out.set(p.s.x, p.s.y + (p.s.crouch ? 0.85 : 1.2), p.s.z);
  }

  /** Shooter side: tell the victim. They apply it (or not: spawn protection, already dead...). */
  sendHit(id, dmg, part, src, from) {
    const P = from || this.g.player.pos;
    const m = { t: 'ph', v: id, d: Math.round(dmg * 10) / 10, pa: part, src, f: [r2(P.x), r2(P.y + (from ? 0 : 1.2)), r2(P.z)] };
    const co = this.co;
    if (co.host) co.net?.send(id, { ...m, a: co.myId });
    else co.send(m);
  }

  /** Victim side: someone hit us. */
  takeHit(m) {
    const g = this.g;
    if (this.phase !== 'live' || this.ended || g.player.dead || this.protectT > 0) return;
    if (this.teams.get(m.a) === this.myTeam) return; // no friendly fire
    this.lastHit = { by: m.a, t: g.time, src: m.src, h: m.pa === 'head' };
    g.damagePlayer(m.d, V(m.f));
  }

  /** From Game.onPlayerDeath: report it; the host turns it into a kill. */
  onLocalDeath() {
    const g = this.g, L = this.lastHit;
    const k = L && g.time - L.t < KILL_CREDIT ? L.by : -1;
    const m = { t: 'pd', k, src: k >= 0 ? L.src : '', h: k >= 0 && L.h ? 1 : 0 };
    if (this.co.host) this.hostDeath(this.co.myId, m);
    else this.co.send(m);
    const by = k >= 0 ? 'KILLED BY ' + this.nameOf(k).toUpperCase() : 'YOU DIED';
    if (this.mode === 'dm' && !this.ended) {
      this.respawnT = RESPAWN;
      g.hud.banner(by, `Respawn in ${RESPAWN} s`, 2.6, 'dead');
    } else g.hud.banner(by, this.teamSize(this.myTeam) > 1 ? 'Spectating your team · fire to switch' : '', 3, 'dead');
    this.co.onLocalDeath();
  }

  /** Host: player v died (k = killer id or -1). */
  hostDeath(v, m) {
    if (!this.on || this.ended) return;
    this.stat(v).d++;
    const k = m.k >= 0 && m.k !== v && this.teams.has(m.k) && this.teams.get(m.k) !== this.teams.get(v) ? m.k : -1;
    if (k >= 0) this.stat(k).k++;
    const out = { t: 'vk', v, k, src: m.src || '', h: m.h ? 1 : 0, st: this.statRows() };
    if (this.mode === 'dm' && k >= 0) this.score[this.teams.get(k)]++;
    out.sc = this.score;
    this.co.emit(out);
    this.onKill(out);
    if (this.mode === 'dm' && k >= 0 && this.score[this.teams.get(k)] >= this.goal) this.end(this.teams.get(k));
    if (this.mode === 'rounds' && this.phase === 'live') {
      this.dead.add(v);
      this.checkWipe();
    }
  }

  /** Everyone: kill feed and score. */
  onKill(m) {
    const g = this.g, me = this.co.myId;
    if (m.st) this.takeStats(m.st);
    if (m.sc) this.score = m.sc;
    const label = SRC_LABEL[m.src] || WEAPONS[m.src]?.short || '';
    const text = m.k >= 0 ? `${this.nameOf(m.k)}  [${label}${m.h ? ' · HEADSHOT' : ''}]  ${this.nameOf(m.v)}` : `${this.nameOf(m.v)} died`;
    g.hud.feed(text, m.k === me ? 'combo' : m.v === me ? 'warn' : '');
    if (m.k === me && m.v !== me) {
      g.hud.hitmarker(true, !!m.h);
      g.audio.killConfirm();
    }
  }

  // ---------------------------------------------------------------- host bookkeeping
  /** Host: a player left mid-match. */
  onPeerLeft(id) {
    if (!this.on) return;
    this.teams.delete(id);
    if (this.ended || this.g.state !== 'play') return;
    if (!this.teamSize(0) || !this.teamSize(1)) { this.end(this.teamSize(0) ? 0 : 1); return; }
    this.dead.delete(id);
    this.checkWipe();
  }

  /** Client: someone else left. */
  forget(id) {
    this.teams.delete(id);
  }

  // ---------------------------------------------------------------- network
  /** Versus messages; true when handled. */
  onMessage(from, m) {
    const co = this.co;
    if (co.host) {
      switch (m.t) {
        case 'ph':
          m.a = from;
          if (m.v === co.myId) this.takeHit(m);
          else co.net.send(m.v, m);
          return true;
        case 'pd': this.hostDeath(from, m); return true;
        case 'pj':
          this.g.addGhostProjectile(m);
          m.i = from;
          co.net.broadcast(m, false, from);
          return true;
      }
      return false;
    }
    switch (m.t) {
      case 'ph': this.takeHit(m); return true;
      case 'pj': if (m.i !== co.myId) this.g.addGhostProjectile(m); return true;
      case 'vr': this.onRound(m); return true;
      case 'vp': this.onPhase(m); return true;
      case 'vk': this.onKill(m); return true;
      case 'vo': this.onRoundOver(m); return true;
      case 've': this.onEnd(m); return true;
    }
    return false;
  }

  /** Our grenade / rocket / arrow: the others see a harmless copy fly (the blast comes separately). */
  shareProj(ty, pos, vel, extra = {}) {
    if (!this.on) return;
    const m = { t: 'pj', ty, p: [r2(pos.x), r2(pos.y), r2(pos.z)], v: [r2(vel.x), r2(vel.y), r2(vel.z)], ...extra };
    if (this.co.host) this.co.emit({ ...m, i: this.co.myId });
    else this.co.send(m);
  }

  // ---------------------------------------------------------------- weapons against players
  /** Game.shootRay in versus: one bullet or pellet. */
  shootRay(origin, dir, s, opts = {}) {
    const g = this.g;
    const wh = g.world.raycast(origin, dir, 260);
    const maxT = wh ? wh.t : 260;
    const hits = this.raycast(origin, dir, maxT);
    const scale = PVP_SCALE[s.id] ?? 0.5;
    const end = new THREE.Vector3().copy(dir).multiplyScalar(maxT).add(origin);
    let pen = s.pen, mul = 1, stopped = false, exploded = false, any = false;
    for (const h of hits) {
      const head = h.part === 'head';
      const partMul = head ? Math.min(HEAD_MAX, s.headMult) : h.part === 'legs' ? 0.75 : 1;
      const dmg = s.damage * scale * mul * partMul * g.falloff(h.t, s);
      const point = new THREE.Vector3().copy(dir).multiplyScalar(h.t).add(origin);
      this.sendHit(h.peer.id, dmg, h.part, s.id);
      g.effects.blood(point, dir, head ? 1.3 : 0.8);
      g.hud.damageNumber(point, dmg, head, false);
      g.hud.hitmarker(false, head);
      g.audio.hit(head);
      any = true;
      if (s.explosive && !exploded) {
        exploded = true;
        g.explode(point.clone(), 2.3, s.damage * 0.5, { self: 0, small: true, source: 'bullet' });
      }
      if (pen <= 0) { end.copy(point); stopped = true; break; }
      pen--;
      mul *= 0.7;
    }
    if (!stopped && wh) {
      end.copy(wh.point);
      if (wh.barrel) {
        g.damageBarrel(wh.barrel, s.damage);
        g.effects.impact(wh.point, wh.normal, true);
      } else {
        g.effects.impact(wh.point, wh.normal, !!wh.collider?.metal);
        if (Math.random() < 0.35) g.audio.impact(wh.point, !!wh.collider?.metal);
      }
      if (s.explosive && !exploded) g.explode(wh.point.clone(), 2.3, s.damage * 0.5, { self: 0, small: true, source: 'bullet' });
    }
    if (opts.first && any) g.stats.hits++;
    if (opts.tracer && opts.muzzle) g.effects.tracer(opts.muzzle, end, s.tracer, s.pellets > 1 ? 0.009 : 0.015);
    if (opts.first) (g.lastShotEnd ||= new THREE.Vector3()).copy(end);
  }

  /** Game.teslaFire in versus: an arc that jumps between enemies. */
  tesla(origin, fwd, s, muzzle) {
    const g = this.g, range = s.range;
    const wh = g.world.raycast(origin, fwd, range);
    const maxT = wh ? wh.t : range;
    const hits = this.raycast(origin, fwd, maxT);
    const alive = [...this.co.peers.values()].filter((p) => p.avatar && p.s && !p.s.dead && !this.isAlly(p.id));
    let first = hits.length ? hits[0].peer : null;
    if (!first) {
      // a little aim assist, like against zombies
      let bc = 0.975;
      for (const p of alive) {
        const v = this.center(p, _v).sub(origin);
        const d = v.length();
        if (d > range) continue;
        const c = v.dot(fwd) / d;
        if (c > bc && !g.world.raycast(origin, v.divideScalar(d), d - 0.5)) { bc = c; first = p; }
      }
    }
    const pts = [muzzle.clone()];
    if (!first) {
      pts.push(wh ? wh.point.clone() : origin.clone().addScaledVector(fwd, range * 0.6));
      g.effects.lightning(pts, 0.1, 0.022);
      if (wh) g.effects.impact(wh.point, wh.normal, true);
      return;
    }
    const chain = [first];
    let cur = first;
    for (let i = 0; i < s.chains; i++) {
      let next = null, nd = s.chainRange;
      for (const p of alive) {
        if (chain.includes(p)) continue;
        const d = Math.hypot(p.s.x - cur.s.x, p.s.y - cur.s.y, p.s.z - cur.s.z);
        if (d < nd) { nd = d; next = p; }
      }
      if (!next) break;
      chain.push(next);
      cur = next;
    }
    let dmg = s.damage * PVP_SCALE.tesla;
    for (const p of chain) {
      const c = this.center(p, new THREE.Vector3());
      pts.push(c);
      this.sendHit(p.id, dmg, 'body', 'tesla');
      g.hud.damageNumber(c, dmg, false, false);
      g.effects.impact(c, _c.set(0, 1, 0), true);
      dmg *= 0.82;
    }
    g.stats.hits++;
    g.hud.hitmarker(false, false);
    g.effects.lightning(pts, 0.17, 0.034);
    g.effects.flash(pts[1], 0x60c0ff, 70, 0.16, 16);
    g.audio.zap(pts[1], 0.5);
  }

  /** Game.meleeAttack in versus. */
  melee() {
    const g = this.g, P = g.player.pos;
    const fwd = g.camera.getWorldDirection(_v).setY(0).normalize();
    let hit = false;
    for (const p of this.co.peers.values()) {
      if (!p.s || p.s.dead || this.isAlly(p.id)) continue;
      const dx = p.s.x - P.x, dz = p.s.z - P.z, d = Math.hypot(dx, dz);
      if (d > 2.3 || Math.abs(p.s.y - P.y) > 1.5 || (dx * fwd.x + dz * fwd.z) / (d || 1) < 0.45) continue;
      const c = this.center(p, new THREE.Vector3());
      this.sendHit(p.id, MELEE_DMG, 'body', 'melee');
      g.effects.blood(c, _c.set(dx, 0, dz).normalize(), 1.2);
      g.hud.hitmarker(false, false);
      g.hud.damageNumber(c, MELEE_DMG, false, false);
      g.audio.hit(false);
      g.audio.meleeHit(c);
      g.player.addShake(0.22);
      hit = true;
    }
    return hit;
  }

  /** One of our arrows in flight: true when it hit an enemy and is done. */
  arrowHits(p, dir, maxT) {
    const g = this.g;
    for (const h of this.raycast(p.pos, dir, maxT)) {
      if (p.hitSet.has(h.peer)) continue;
      p.hitSet.add(h.peer);
      const point = p.pos.clone().addScaledVector(dir, h.t);
      const head = h.part === 'head';
      const dmg = p.damage * PVP_SCALE.bow * (head ? HEAD_MAX : h.part === 'legs' ? 0.75 : 1);
      this.sendHit(h.peer.id, dmg, h.part, 'bow');
      g.effects.blood(point, dir, head ? 1.5 : 1);
      g.hud.damageNumber(point, dmg, head, false);
      g.hud.hitmarker(false, head);
      g.audio.arrowHit(point, true);
      if (!p.counted) { p.counted = true; g.stats.hits++; }
      if (p.explosive) {
        g.explode(point.clone(), 3.0, p.damage * 0.65, { self: 0, small: true, source: 'arrow' });
        g.scene.remove(p.mesh);
        return true;
      }
      if (p.pen > 0) { p.pen--; p.damage *= 0.75; continue; }
      g.scene.remove(p.mesh);
      return true;
    }
    return false;
  }

  /** Our explosion: blast damage to the enemies around it. */
  splash(pos, radius, damage, source) {
    const g = this.g;
    for (const p of this.co.peers.values()) {
      if (!p.s || p.s.dead || this.isAlly(p.id)) continue;
      const d = Math.hypot(p.s.x - pos.x, p.s.y + 1 - pos.y, p.s.z - pos.z);
      if (d > radius + 0.4) continue;
      const dmg = damage * Math.max(0.25, 1 - d / (radius + 0.5)) * EXPLO_SCALE;
      this.sendHit(p.id, dmg, 'body', source, pos);
      g.hud.damageNumber(this.center(p, new THREE.Vector3()), dmg, false, false);
      g.hud.hitmarker(false, false);
    }
  }

  // ---------------------------------------------------------------- HUD
  avatarOpts(id) {
    return this.on ? { team: this.teams.get(id) ?? 0, enemy: !this.isAlly(id) } : {};
  }

  hudKey() {
    const s = this.stat(this.co.myId);
    return `${this.score}|${this.round}|${this.phase}|${Math.ceil(this.T)}|${s.k}/${s.d}|${this.myTeam}`;
  }

  hudHTML() {
    const my = this.myTeam, s = this.stat(this.co.myId);
    const team = (t) => `<div class="vs-team ${t === my ? 'mine' : ''}" style="--tc:${TEAMS[t].color}">${t ? `<b>${this.score[t]}</b><span>${TEAMS[t].name}</span>` : `<span>${TEAMS[t].name}</span><b>${this.score[t]}</b>`}</div>`;
    let top, mid;
    if (this.mode === 'rounds') {
      top = `ROUND ${this.round} · FIRST TO ${this.goal}`;
      mid = this.phase === 'live' ? clock(this.T) : this.phase === 'pre' ? `${Math.ceil(this.T)}` : '—';
    } else {
      top = `FIRST TO ${this.goal} KILLS`;
      mid = this.phase === 'pre' ? `${Math.ceil(this.T)}` : `${s.k} / ${s.d}`;
    }
    return `${team(0)}<div class="vs-mid"><em>${top}</em><i>${mid}</i>${this.mode === 'dm' && this.phase !== 'pre' ? '<small>your kills / deaths</small>' : ''}</div>${team(1)}`;
  }

  prompt(actKey) {
    const p = this.g.player;
    if (this.ended) return '';
    if (this.phase === 'pre') return `Round starts in <b>${Math.ceil(this.T)}</b> &nbsp;·&nbsp; <kbd>${actKey('armory')}</kbd> Armory`;
    if (p.dead && this.mode === 'dm') return `Respawn in <b>${Math.max(1, Math.ceil(this.respawnT))}</b>`;
    return '';
  }

  shopText() {
    return 'Versus: every weapon and attachment is free';
  }
}
