// Co-op for up to 4 players over peer-to-peer links (see net.js).
//
// The host runs the game: zombies, waves, pickups, barrels and traps. Clients show the host's
// zombies as puppets (moved along 15 Hz snapshots), detect their own hits and send them to the host,
// which applies them and sends the kill reward back to whoever made the kill. Every player moves
// their own body and sends its state 20 times a second; the host passes it on to the others.
// Hazards on the ground (acid, gas, fire) run on every machine and each one only hurts its own player.
// The same lobby also starts versus matches (teams of players, no zombies): see versus.js.
import * as THREE from 'three';
import { Net } from './net.js';
import { Avatar } from './avatar.js';
import { MAPS } from '../world.js';
import { settings, saveSettings } from '../settings.js';
import { TEAMS, MODE_NAMES } from './versus.js';

const MAX_PLAYERS = 4;
const STATE_DT = 1 / 20, SNAP_DT = 1 / 15, GEAR_DT = 0.5;
const INTERP = 0.1; // other players are drawn this far in the past, between two states
const SNAP_CHUNK = 24; // zombies per snapshot message (keeps each one small)

const $ = (id) => document.getElementById(id);
const V = (a) => (a ? new THREE.Vector3(a[0], a[1], a[2]) : null);
const r2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export class Coop {
  constructor(game) {
    this.g = game;
    this.net = null;
    this.host = false;
    this.client = false;
    this.active = false; // a co-op game is running
    this.myId = 0;
    this.peers = new Map(); // player id -> { id, name, nb, s, avatar, target, perks, gun }
    this.ready = new Set();
    this.readyN = 0;
    this.map = settings.map;
    this.stateT = 0;
    this.snapT = 0;
    this.gearT = 0;
    this.gearKey = '';
    this.spec = -1; // the teammate we watch while dead
    this.over = false;
    this.mode = 'coop'; // coop | rounds | dm (versus)
    this.teams = new Map(); // versus: player id -> team 0 | 1
    this.vs = null; // versus settings of the running match (null in co-op)
  }

  teamSizes() {
    const n = [0, 0];
    for (const [id, t] of this.teams) if (id === this.myId || this.peers.has(id)) n[t]++;
    return n;
  }

  /** Host: what a versus match starts with (null for co-op). */
  makeVs() {
    if (this.mode === 'coop') return null;
    return { mode: this.mode, teams: [...this.teams].filter(([id]) => id === this.myId || this.peers.has(id)) };
  }

  // ---------------------------------------------------------------- basics
  /** Host: tell every client (except one player id). No-op outside co-op and on clients. */
  emit(msg, fast = false, except) {
    if (!this.host || !this.net) return;
    this.net.broadcast(msg, fast, except ?? -1);
  }

  /** Client: tell the host. */
  send(msg, fast = false) {
    if (this.client && this.net) this.net.send(0, msg, fast);
  }

  playerCount() {
    return this.active ? 1 + this.peers.size : 1;
  }

  perksOf(id) {
    if (id === this.myId) return this.g.player.perks;
    return this.peers.get(id)?.perks || {};
  }

  /** Host: the other players as zombie targets. */
  addTargets(list) {
    for (const p of this.peers.values()) {
      if (!p.last) continue;
      const t = p.target;
      t.pos.set(p.last[1], p.last[2], p.last[3]);
      t.vel.set(p.last[10] || 0, 0, p.last[11] || 0);
      t.dead = !!p.last[8];
      list.push(t);
    }
  }

  peer(id, name) {
    let p = this.peers.get(id);
    if (!p) {
      p = {
        id, name: name || 'Player ' + (id + 1), nb: [], last: null, s: null, avatar: null, perks: {}, gun: null,
        target: { id, local: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), dead: false, floor: 0, link: null },
      };
      this.peers.set(id, p);
      if (this.active) this.makeAvatar(p);
    } else if (name) p.name = name;
    return p;
  }

  makeAvatar(p) {
    if (p.avatar) return;
    p.avatar = new Avatar(this.g.scene, p.name, this.g.versus.avatarOpts(p.id));
    if (p.gun) p.avatar.setGun(p.gun.w, p.gun.lo);
  }

  dropPeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    p.avatar?.dispose();
    this.peers.delete(id);
    this.ready.delete(id);
    this.teams.delete(id);
  }

  // ---------------------------------------------------------------- lobby (UI)
  /** Buttons on the co-op screen (data-ui="coop-..."). */
  ui(a) {
    const run = (f) => f().catch((e) => this.status(e.message || String(e), true));
    if (a === 'coop') this.showScreen();
    else if (a === 'coop-back') { this.leave(); this.g.showMenu(); }
    else if (a === 'coop-host') this.startHosting();
    else if (a === 'coop-join') this.startJoining();
    else if (a === 'coop-invite') run(() => this.makeInvite());
    else if (a === 'coop-accept') run(() => this.acceptReply());
    else if (a === 'coop-answer') run(() => this.makeAnswer());
    else if (a === 'coop-copy-inv') this.copy('coop-invcode');
    else if (a === 'coop-copy-ans') this.copy('coop-anscode');
    else if (a === 'coop-start') this.startMatch();
  }

  showScreen() {
    this.leave();
    $('menu').classList.add('hidden');
    $('coop').classList.remove('hidden');
    $('coop-choose').classList.remove('hidden');
    $('coop-hostbox').classList.add('hidden');
    $('coop-joinbox').classList.add('hidden');
    const name = $('coop-name');
    name.value = settings.name || '';
    name.oninput = () => { settings.name = name.value.trim().slice(0, 14); saveSettings(); };
    const sel = $('coop-map');
    sel.innerHTML = Object.keys(MAPS).map((id) => `<option value="${id}" ${id === settings.map ? 'selected' : ''}>${esc(MAPS[id].name)}</option>`).join('');
    sel.onchange = () => {
      this.map = sel.value;
      this.sendLobby();
    };
    const mode = $('coop-mode');
    mode.value = this.mode;
    mode.onchange = () => {
      this.mode = mode.value;
      this.sendLobby();
    };
    // host: click a player to move them to the other team
    $('coop-players').onclick = (e) => {
      const row = e.target.closest('.cp.click');
      if (!row || !this.host || this.active) return;
      const id = +row.dataset.id;
      this.teams.set(id, 1 - (this.teams.get(id) ?? 0));
      this.g.audio.uiClick();
      this.sendLobby();
    };
    this.status('');
  }

  myName() {
    return (settings.name || '').trim() || (this.host ? 'Host' : 'Player');
  }

  status(text, bad = false) {
    const e = $('coop-status');
    e.textContent = text;
    e.classList.toggle('bad', bad);
  }

  copy(id) {
    const t = $(id);
    t.select();
    navigator.clipboard?.writeText(t.value).then(() => this.status('Copied!'), () => document.execCommand('copy'));
  }

  newNet() {
    this.net?.close();
    const n = (this.net = new Net());
    n.onMessage = (id, m) => this.onMessage(id, m);
    n.onOpen = (id) => this.onOpen(id);
    n.onClose = (id) => this.onClose(id);
    return n;
  }

  startHosting() {
    this.newNet();
    this.host = true;
    this.client = false;
    this.myId = 0;
    this.map = $('coop-map').value || settings.map;
    this.mode = $('coop-mode').value || 'coop';
    this.teams = new Map([[0, 0]]);
    $('coop-choose').classList.add('hidden');
    $('coop-hostbox').classList.remove('hidden');
    $('coop-invcode').value = '';
    $('coop-reply').value = '';
    this.renderPlayers();
    this.status('Create an invite code and send it to a friend.');
  }

  startJoining() {
    this.newNet();
    this.host = false;
    this.client = true;
    $('coop-choose').classList.add('hidden');
    $('coop-joinbox').classList.remove('hidden');
    $('coop-joincode').value = '';
    $('coop-anscode').value = '';
    $('coop-players2').innerHTML = '';
    this.status('Paste the invite code the host sent you.');
  }

  async makeInvite() {
    if (this.active) return;
    this.status('Making the code…');
    const { code } = await this.net.createInvite(MAX_PLAYERS);
    $('coop-invcode').value = code;
    this.status('Send this invite to your friend, then paste the reply they send back.');
  }

  async acceptReply() {
    const code = $('coop-reply').value.trim();
    if (!code) return this.status('Paste your friend\'s reply first.', true);
    this.status('Connecting…');
    await this.net.acceptAnswer(code);
    $('coop-reply').value = '';
    $('coop-invcode').value = '';
  }

  async makeAnswer() {
    const code = $('coop-joincode').value.trim();
    if (!code) return this.status('Paste the host\'s invite first.', true);
    this.status('Making your reply…');
    const ans = await this.net.join(code);
    this.host = false;
    this.client = true;
    $('coop-anscode').value = ans;
    this.status('Send this reply back to the host and wait here: you connect when they paste it.');
  }

  renderPlayers() {
    const vs = this.mode !== 'coop';
    const list = [[this.myId, this.myName() + ' (you)'], ...[...this.peers.values()].map((p) => [p.id, p.name])];
    const html = list.map(([id, n], i) => {
      const t = this.teams.get(id) ?? 0;
      const chip = vs ? `<span class="team" style="--tc:${TEAMS[t].color}">${TEAMS[t].name}</span>` : '';
      return `<div class="cp ${vs ? 't' + t : ''} ${vs && this.host ? 'click' : ''}" data-id="${id}"><b>${i + 1}</b> ${esc(n)}${chip}</div>`;
    }).join('');
    const n = this.teamSizes();
    if (this.host) {
      $('coop-players').innerHTML = html + (vs ? `<p class="coop-hint">Click a player to switch their team · ${n[0]}v${n[1]}${n[0] && n[1] ? '' : ' · each team needs a player'}</p>` : '');
      $('coop-start').disabled = !this.peers.size || (vs && (!n[0] || !n[1]));
      $('coop-invite').disabled = this.peers.size + 1 >= MAX_PLAYERS;
    } else {
      $('coop-players2').innerHTML = html + (this.peers.size ? `<p>Map: <b>${esc(MAPS[this.map]?.name || this.map)}</b> · Mode: <b>${esc(MODE_NAMES[this.mode] || '')}${vs ? ' ' + n[0] + 'v' + n[1] : ''}</b> · waiting for the host to start…</p>` : '');
    }
  }

  /** Host: the player list (and chosen map) to everyone. */
  sendLobby() {
    if (!this.host) return;
    this.emit({ t: 'lobby', map: this.map, mode: this.mode, tm: [...this.teams], pl: [[0, this.myName()], ...[...this.peers.values()].map((p) => [p.id, p.name])] });
    this.renderPlayers();
  }

  startMatch() {
    if (!this.host || !this.peers.size) return;
    const n = this.teamSizes();
    if (this.mode !== 'coop' && (!n[0] || !n[1])) { this.status('Each team needs at least one player.', true); return; }
    const vs = this.makeVs();
    this.emit({ t: 'start', map: this.map, vs });
    this.begin(this.map, vs);
  }

  /** Everyone: go into the game (vs: versus settings, or null for co-op). */
  begin(map, vs = null) {
    this.vs = vs;
    this.active = true;
    this.over = false;
    $('coop').classList.add('hidden');
    this.g.startGame(map);
  }

  /** Host: "play again" after a wipe brings everyone back. */
  restart() {
    const vs = this.vs ? this.makeVs() : null;
    if (vs) {
      const n = this.teamSizes();
      if (!n[0] || !n[1]) { $('go-best').textContent = 'Not enough players left for a rematch: each team needs one.'; return; }
    }
    this.emit({ t: 'start', map: this.map, vs });
    this.begin(this.map, vs);
  }

  /** Close the links and forget the session. */
  leave() {
    if (this.net) {
      if (this.host) this.emit({ t: 'bye' });
      this.net.close();
    }
    this.net = null;
    for (const p of this.peers.values()) p.avatar?.dispose();
    this.peers.clear();
    this.ready.clear();
    this.host = this.client = this.active = false;
    this.myId = 0;
    this.teams.clear();
    this.vs = null;
    this.spec = -1;
    if (this.g.zombies) this.g.zombies.puppet = false;
  }

  // ---------------------------------------------------------------- connection events
  onOpen(id) {
    if (this.client) this.send({ t: 'hello', n: this.myName() });
  }

  onClose(id) {
    if (this.client && id === 0) {
      const inGame = this.active;
      this.leave();
      if (inGame && this.g.state !== 'menu') {
        this.g.hud.banner('HOST LEFT', 'The co-op game is over', 3, 'dead');
        setTimeout(() => { if (!this.active) this.g.quitToMenu(); }, 2500);
      } else this.status('The host closed the game.', true);
      return;
    }
    const p = this.peers.get(id);
    if (!p) return;
    if (this.active) this.g.hud.feed(`${p.name} left the game`, 'warn');
    this.dropPeer(id);
    this.emit({ t: 'left', i: id });
    if (this.active) this.g.versus.onPeerLeft(id);
    if (!this.active) this.sendLobby();
  }

  // ---------------------------------------------------------------- messages
  onMessage(from, m) {
    const g = this.g, Z = g.zombies;
    if (this.host) {
      // the host hears only from clients; from = their player id
      if (g.versus.on && this.active && g.versus.onMessage(from, m)) return;
      switch (m.t) {
        case 'hello':
          if (this.active) { this.net.send(from, { t: 'full' }); return; }
          this.peer(from, String(m.n || '').slice(0, 14));
          if (!this.teams.has(from)) { const n = this.teamSizes(); this.teams.set(from, n[0] <= n[1] ? 0 : 1); }
          this.net.send(from, { t: 'welcome', id: from });
          this.sendLobby();
          this.status(`${this.peers.get(from).name} joined.`);
          return;
        case 'ps': {
          const p = this.peers.get(from);
          if (!p) return;
          this.takeState(p, m);
          m.i = from;
          this.net.broadcast(m, true, from);
          return;
        }
        case 'gear': {
          const p = this.peers.get(from);
          if (!p) return;
          this.takeGear(p, m);
          m.i = from;
          this.net.broadcast(m, false, from);
          return;
        }
        case 'shot':
          this.showShot(from, m);
          m.i = from;
          this.net.broadcast(m, false, from);
          return;
        case 'hit': return this.applyHit(from, m);
        case 'boom':
          g.explode(V(m.p), m.r, m.d, { small: !!m.sm, source: m.src, owner: from });
          return;
        case 'barrel': {
          const b = g.world.barrels[m.i];
          if (b) g.damageBarrel(b, m.d, from);
          return;
        }
        case 'trap': g.traps.add(m.id, V(m.p), m.y, from); return;
        case 'ign': { const t = g.traps.byId(m.i); if (t) g.traps.ignite(t); return; }
        case 'ready':
          this.ready.add(from);
          return;
      }
      return;
    }
    // client: everything comes from the host
    if ((m.t === 'ps' || m.t === 'gear' || m.t === 'shot') && m.i === this.myId) return;
    switch (m.t) {
      case 'welcome': this.myId = m.id; this.status('Connected! Waiting for the host to start…'); return;
      case 'full': this.status('That game has already started.', true); return;
      case 'lobby':
        this.map = m.map;
        this.mode = m.mode || 'coop';
        this.teams = new Map(m.tm || []);
        for (const [id, n] of m.pl) if (id !== this.myId) this.peer(id, n);
        for (const id of [...this.peers.keys()]) if (!m.pl.some(([i]) => i === id)) this.dropPeer(id);
        this.renderPlayers();
        return;
      case 'start': this.begin(m.map, m.vs || null); return;
      case 'bye': this.onClose(0); return;
      case 'left':
        if (this.peers.has(m.i)) { g.hud.feed(`${this.peers.get(m.i).name} left the game`, 'warn'); this.dropPeer(m.i); }
        g.versus.forget(m.i);
        return;
      case 'ps': this.takeState(this.peer(m.i), m); return;
      case 'gear': this.takeGear(this.peer(m.i), m); return;
      case 'shot': this.showShot(m.i, m); return;
    }
    if (!this.active || g.state === 'menu') return;
    if (g.versus.on && g.versus.onMessage(from, m)) return;
    switch (m.t) {
      case 'snap': {
        const now = performance.now() / 1000;
        for (const row of m.z) Z.applySnap(row, now);
        if (m.h) {
          g.phase = m.ph ? 'wave' : 'intermission';
          g.remainingNet = m.rem;
          this.readyN = m.rd.length;
          this.ready = new Set(m.rd);
        }
        return;
      }
      case 'zs': Z.spawnPuppet(m); return;
      case 'zh': {
        const z = Z.byNid.get(m.n);
        if (!z || z.dead) return;
        const d = V(m.d), pt = V(m.pt);
        Z.flinch(z, m.a, d, m.pa);
        if (pt && d) g.effects.blood(pt, d, m.pa === 'head' ? 1.5 : 1);
        return;
      }
      case 'zv': { const z = Z.byNid.get(m.n); if (z) Z.sever(z, m.k, V(m.d), m.c); return; }
      case 'zk': Z.puppetKill(m); return;
      case 'glob': Z.addGlob(V(m.s), V(m.v), m.d, V(m.f)); return;
      case 'puddle': { const a = m.a; Z.addPuddle(a[0], a[1], a[2], a[3], a[4], a[5], true); return; }
      case 'ring': Z.ring(V(m.p), m.c, m.s, m.l); return;
      case 'wave': this.ready.clear(); g.netWave(m); return;
      case 'clear': this.ready.clear(); g.wave = m.n; g.waveCleared(m.b); this.spec = -1; return;
      case 'live': g.netLive(m.id); return;
      case 'obj+': g.objectives.begin(m); return;
      case 'objs': g.objectives.applyState(m); return;
      case 'objn': g.objectives.killNest(m.i); return;
      case 'obj-': g.objectives.end(m); return;
      case 'flare': g.addFlare(V(m.p)); return;
      case 'feed': g.hud.feed(m.x, m.c); return;
      case 'banner': g.hud.banner(m.x, m.s, m.d, m.c); return;
      case 'sfx': g.audio[m.k]?.(V(m.p), m.a); return;
      case 'boom': g.explodeFx(V(m.p), m.r, !!m.sm, m.self || 0); return;
      case 'brl': {
        const b = g.world.barrels[m.i];
        if (b && b.alive) {
          b.alive = false;
          b.obj.visible = false;
          g.tempFires.push({ pos: new THREE.Vector3(b.pos.x, b.pos.y - 0.5, b.pos.z), t: 5 });
        }
        return;
      }
      case 'gas': g.gasFx(V(m.p), m.b); return;
      case 'pk+': g.addPickup(m.i, m.ty, m.p[0], m.p[1], m.p[2], m.l); return;
      case 'pk-': g.removePickup(m.i, m.by); return;
      case 'trap+': g.traps.add(m.id, V(m.p), m.y, m.o, m.i); return;
      case 'trap-': g.traps.netRemove(m.i); return;
      case 'trapLit': { const t = g.traps.byId(m.i); if (t) g.traps.ignite(t); return; }
      case 'hurt': {
        if (g.player.dead) return;
        g.damageTarget(g.targets()[0], m.a, V(m.f), { shake: m.sh || 0, push: m.pu || null });
        return;
      }
      case 'credit': g.creditKill(m); return;
      case 'over':
        this.over = true;
        setTimeout(() => { if (this.active && g.state === 'play') g.gameOver(); }, 2500);
        return;
    }
  }

  // ---------------------------------------------------------------- game hooks
  /** Called from Game.newGame: fresh state for a new co-op run. */
  onNewGame() {
    this.ready.clear();
    this.readyN = 0;
    this.spec = -1;
    this.over = false;
    this.gearKey = '';
    if (!this.active) return;
    for (const p of this.peers.values()) {
      // rebuilt every game: the uniform depends on the team in versus
      p.avatar?.dispose();
      p.avatar = null;
      this.makeAvatar(p);
      p.nb.length = 0;
    }
  }

  /** Next-wave key in co-op: mark ready; the wave starts when everyone is. */
  setReady() {
    if (this.ready.has(this.myId)) return;
    this.ready.add(this.myId);
    this.g.audio.uiClick?.();
    if (this.client) this.send({ t: 'ready' });
  }

  readyText() {
    const n = this.host ? this.ready.size : this.readyN;
    return n ? ` · ready <b>${n}/${this.playerCount()}</b>` : '';
  }

  onLocalDeath() {
    this.spec = -1;
  }

  /** Client: our hit goes to the host, who owns the zombie. */
  sendHit(z, dmg, o) {
    const d = o.dir, p = o.point;
    this.send({
      t: 'hit', n: z.nid, d: r2(dmg), pa: o.part, sd: o.side, src: o.source,
      dir: d ? [r2(d.x), r2(d.y), r2(d.z)] : 0, pt: p ? [r2(p.x), r2(p.y), r2(p.z)] : 0,
      b: o.burn ? 1 : 0, cr: this.g.player.perks.cryo | 0, st: o.stagger || 0, pu: o.push || 0,
    });
  }

  /** Host: a client hit one of our zombies. */
  applyHit(from, m) {
    const g = this.g, Z = g.zombies;
    const z = Z.byNid.get(m.n);
    if (!z || z.dead) return;
    let dmg = m.d;
    if (g.powerups.oneshot > 0) dmg = z.T.boss ? dmg * 3 : Math.max(dmg, z.hp + 1);
    if (m.cr) Z.slow(z, 0.8 + 0.7 * m.cr, 0.75);
    const dir = V(m.dir);
    const killed = Z.damage(z, dmg, { part: m.pa, side: m.sd, dir, point: V(m.pt), source: m.src, burn: !!m.b, owner: from });
    if (!killed && !z.T.noFlinch) {
      if (m.st) z.stagger = Math.max(z.stagger, m.st);
      if (m.pu && dir) z.pos.addScaledVector(dir.setY(0).normalize(), m.pu);
    }
  }

  /** Host: hurt another player (they apply it on their side, with their own armor). */
  hurt(id, amount, from, shake, push) {
    this.net?.send(id, { t: 'hurt', a: r2(amount), f: from ? [r2(from.x), r2(from.y), r2(from.z)] : 0, sh: shake, pu: push });
  }

  /** Host: kill reward for another player. */
  credit(id, c) {
    this.net?.send(id, { t: 'credit', ...c });
  }

  /** Our gun went off: others hear it and see the tracer. */
  shot(s, end) {
    if (!this.active) return;
    const m = { t: 'shot', w: s.sound, sp: s.suppressed ? 1 : 0, e: end ? [r2(end.x), r2(end.y), r2(end.z)] : 0, c: s.tracer || 0xffd080 };
    if (this.host) this.emit({ ...m, i: 0 });
    else this.send(m);
  }

  showShot(id, m) {
    const p = this.peers.get(id);
    if (!p || !p.avatar) return;
    const g = this.g;
    const mz = p.avatar.muzzle(new THREE.Vector3());
    if (!m.sp) p.seenT = this.g.time + 2.5; // versus radar: loud shots give you away
    g.audio.shot(m.w, !!m.sp, mz);
    if (m.e) g.effects.tracer(mz, V(m.e), m.c, 0.012);
    if (!m.sp) g.effects.flash(mz, m.w === 'tesla' ? 0x60c8ff : 0xffb060, 14, 0.05, 6);
  }

  takeState(p, m) {
    // [time, x, y, z, yaw, pitch, crouch, lean, dead, ads, vx, vz]
    const row = [performance.now() / 1000, m.x, m.y, m.z, m.yw, m.pt, m.c, m.l, m.d, m.a, m.vx, m.vz];
    p.last = row;
    p.nb.push(row);
    if (p.nb.length > 8) p.nb.shift();
  }

  takeGear(p, m) {
    p.gun = { w: m.w, lo: m.lo };
    p.perks = m.pk || {};
    p.avatar?.setGun(m.w, m.lo);
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    if (!this.active || !this.net) return;
    const g = this.g, pl = g.player;
    // our own state
    this.stateT -= dt;
    if (this.stateT <= 0) {
      this.stateT = STATE_DT;
      const m = {
        t: 'ps', x: r2(pl.pos.x), y: r2(pl.pos.y), z: r2(pl.pos.z), yw: Math.round(pl.yaw * 1000) / 1000, pt: Math.round(pl.pitch * 1000) / 1000,
        c: pl.crouch || pl.slideT > 0 ? 1 : 0, l: r2(pl.lean || 0), d: pl.dead ? 1 : 0, a: g.weapons.adsEase > 0.5 ? 1 : 0, vx: r2(pl.vel.x), vz: r2(pl.vel.z),
      };
      if (this.host) this.emit({ ...m, i: 0 }, true);
      else this.send(m, true);
    }
    this.gearT -= dt;
    if (this.gearT <= 0) {
      this.gearT = GEAR_DT;
      const w = g.weapons.cur;
      const key = JSON.stringify([g.weapons.currentId, w?.loadout, pl.perks]);
      if (key !== this.gearKey) {
        this.gearKey = key;
        const m = { t: 'gear', w: g.weapons.currentId, lo: w ? w.loadout : null, pk: pl.perks };
        if (this.host) this.emit({ ...m, i: 0 });
        else this.send(m);
      }
    }
    if (this.host) this.hostUpdate(dt);
    // the other players' bodies
    const rt = performance.now() / 1000 - INTERP;
    for (const p of this.peers.values()) {
      const nb = p.nb;
      if (!nb.length) continue;
      let a = nb[0], b = nb[nb.length - 1];
      for (let i = 0; i < nb.length - 1; i++) if (nb[i][0] <= rt && nb[i + 1][0] >= rt) { a = nb[i]; b = nb[i + 1]; break; }
      const u = b[0] > a[0] ? Math.min(1, Math.max(0, (rt - a[0]) / (b[0] - a[0]))) : 1;
      const L = (k) => a[k] + (b[k] - a[k]) * u;
      const dy = Math.atan2(Math.sin(b[4] - a[4]), Math.cos(b[4] - a[4]));
      const s = p.s || (p.s = {});
      s.x = L(1); s.y = L(2); s.z = L(3);
      s.yaw = a[4] + dy * u;
      s.pitch = L(5);
      s.crouch = b[6];
      s.lean = L(7);
      s.dead = !!b[8];
      s.ads = !!b[9];
      if (!p.avatar) this.makeAvatar(p);
      p.avatar.update(dt, s);
    }
    if (pl.dead && (!g.versus.on || g.versus.mode === 'rounds')) this.spectate(dt);
  }

  hostUpdate(dt) {
    const g = this.g;
    if (g.versus.on) return; // versus runs its own clock (Versus.update)
    // zombies and the wave state, in a few small messages
    this.snapT -= dt;
    if (this.snapT <= 0) {
      this.snapT = SNAP_DT;
      const rows = g.zombies.alive.map((z) => g.zombies.snapRow(z));
      for (let i = 0; i === 0 || i < rows.length; i += SNAP_CHUNK) {
        const m = { t: 'snap', z: rows.slice(i, i + SNAP_CHUNK) };
        if (i === 0) Object.assign(m, { h: 1, ph: g.phase === 'wave' ? 1 : 0, rem: g.zombiesRemaining(), rd: [...this.ready] });
        this.emit(m, true);
      }
    }
    // everyone ready: go
    if (g.phase === 'intermission' && this.ready.size && this.ready.size >= this.playerCount()) {
      this.ready.clear();
      g.startWave();
    }
    if (g.phase === 'wave') this.ready.clear();
    // everyone down: game over for the squad
    if (!this.over && g.targets().every((t) => t.dead)) {
      this.over = true;
      this.emit({ t: 'over' });
      setTimeout(() => { if (this.active && this.g.state === 'play') this.g.gameOver(); }, 2500);
    }
  }

  /** While dead: a camera over a living teammate's shoulder (fire to switch). */
  spectate(dt) {
    const g = this.g, pl = g.player;
    if (pl.deathT < 2.2) return;
    let alive = [...this.peers.values()].filter((p) => p.s && !p.s.dead);
    if (g.versus.on) alive = alive.filter((p) => g.versus.isAlly(p.id));
    if (!alive.length) return;
    if (!g.paused && g.input.actHit('fire')) this.spec++;
    const p = alive[((this.spec % alive.length) + alive.length) % alive.length];
    if (this.spec < 0) this.spec = 0;
    const s = p.s, cam = g.camera;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    const head = new THREE.Vector3(s.x, s.y + 1.7, s.z);
    const want = head.clone().add(new THREE.Vector3(-fx * 2.6 + fz * 0.5, 0.5, -fz * 2.6 - fx * 0.5));
    // keep the camera out of walls
    const d = want.clone().sub(head);
    const len = d.length();
    const hit = g.world.raycast(head, d.normalize(), len);
    if (hit) want.copy(head).addScaledVector(d, Math.max(0.3, hit.t - 0.3));
    cam.position.copy(want);
    cam.lookAt(head.x + fx * 6, head.y - 0.3 + Math.sin(s.pitch) * 6, head.z + fz * 6);
  }
}
