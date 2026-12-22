import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER, slotKey } from '../weapons/defs.js';
import { WAVE_MODS } from '../events.js';
import { masteryOf, masteryBadge } from '../progress.js';
import { settings, applyCrosshair, actKey } from '../settings.js';

const $ = (id) => document.getElementById(id);
const _v = new THREE.Vector3();

export class HUD {
  constructor(game) {
    this.g = game;
    this.root = $('hud');
    this.els = {};
    for (const id of ['cross', 'hitmarker', 'hurt', 'lowhp', 'dmgind', 'wave', 'zleft', 'cash', 'score', 'combo', 'hpfill', 'hptext', 'armorfill', 'armorrow',
      'trapbox', 'nadekey', 'wname', 'watts', 'amag', 'ares', 'nades', 'wbar', 'banner', 'bannertext', 'bannersub', 'prompt', 'powerups', 'bossbar', 'bossfill', 'bossname', 'scope', 'popups', 'reloadhint', 'killfeed', 'mods', 'vsbar', 'objbox', 'objmarks']) {
      this.els[id] = $(id);
    }
    this.last = {};
    this.hitT = 0;
    this.hurtA = 0;
    this.bannerT = 0;
    this.comboT = 0;
    this.scopeType = null;
    this.popups = [];
    this.scopeCtx = this.els.scope.getContext('2d');
    addEventListener('resize', () => { this.scopeType = '__'; });
    this.pool = [];
    for (let i = 0; i < 28; i++) {
      const d = document.createElement('div');
      d.className = 'dmgnum';
      d.style.display = 'none';
      this.els.popups.appendChild(d);
      this.pool.push({ el: d, life: 0, max: 1, pos: new THREE.Vector3(), vy: 0, active: false });
    }
    this.poolIdx = 0;
    this.objEls = ['.oname2', '.track div', '.osub'].map((q) => this.els.objbox.querySelector(q));
    this.markEls = Array.from({ length: 3 }, () => {
      const d = document.createElement('div');
      d.innerHTML = '<i></i><span></span>';
      this.els.objmarks.appendChild(d);
      return d;
    });
    this.radarCtx = $('radar').getContext('2d');
    this.radarT = 0;
  }

  show(v) {
    this.root.classList.toggle('hidden', !v);
  }

  set(key, val, fn) {
    if (this.last[key] === val) return;
    this.last[key] = val;
    fn(val);
  }

  // ---------------------------------------------------------------- events
  hitmarker(kill, head) {
    const h = this.els.hitmarker;
    h.classList.remove('kill', 'head', 'on');
    void h.offsetWidth;
    if (kill) h.classList.add('kill');
    if (head) h.classList.add('head');
    h.classList.add('on');
    this.hitT = kill ? 0.35 : 0.18;
  }

  acid() {
    this.acidA = 1;
  }

  hurt(a) {
    this.hurtA = Math.min(1, this.hurtA + 0.35 + a);
  }

  damageIndicator(angle) {
    const d = document.createElement('div');
    d.className = 'dmgarc';
    d.style.transform = `translate(-50%,-50%) rotate(${angle}rad)`;
    this.els.dmgind.appendChild(d);
    setTimeout(() => d.remove(), 1100);
  }

  banner(text, sub = '', dur = 2.5, cls = '') {
    const b = this.els.banner;
    this.els.bannertext.textContent = text;
    this.els.bannersub.textContent = sub;
    b.className = 'show ' + cls;
    this.bannerT = dur;
  }

  feed(text, cls = '') {
    const d = document.createElement('div');
    d.className = 'feed ' + cls;
    d.textContent = text;
    this.els.killfeed.prepend(d);
    while (this.els.killfeed.children.length > 5) this.els.killfeed.lastChild.remove();
    setTimeout(() => d.classList.add('fade'), 2200);
    setTimeout(() => d.remove(), 3000);
  }

  damageNumber(pos, amount, head, kill, crit = false) {
    const p = this.pool[this.poolIdx];
    this.poolIdx = (this.poolIdx + 1) % this.pool.length;
    p.pos.copy(pos);
    p.pos.x += (Math.random() - 0.5) * 0.3;
    p.life = 0;
    p.max = 0.8;
    p.vy = 1.2;
    p.active = true;
    p.el.textContent = Math.round(amount);
    p.el.className = 'dmgnum' + (head ? ' head' : '') + (kill ? ' kill' : '') + (crit ? ' crit' : '');
    p.el.style.display = 'block';
  }

  cashPopup(amount, label = '') {
    const d = document.createElement('div');
    d.className = 'cashpop';
    d.textContent = `+$${amount}${label ? '  ' + label : ''}`;
    $('cashpops').appendChild(d);
    setTimeout(() => d.remove(), 1200);
  }

  scope(type) {
    if (type === this.scopeType) return;
    this.scopeType = type;
    const c = this.els.scope;
    if (!type) {
      c.style.display = 'none';
      return;
    }
    c.style.display = 'block';
    c.width = innerWidth;
    c.height = innerHeight;
    const g = this.scopeCtx, w = c.width, h = c.height;
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) * (type === 'sniper' ? 0.46 : 0.42);
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-out';
    const grd = g.createRadialGradient(cx, cy, R * 0.86, cx, cy, R);
    grd.addColorStop(0, 'rgba(0,0,0,1)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    // lens tint + vignette
    const vg = g.createRadialGradient(cx, cy, R * 0.3, cx, cy, R);
    vg.addColorStop(0, 'rgba(10,30,40,0.0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = vg;
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#000';
    g.fillStyle = '#000';
    if (type === 'sniper') {
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(cx - R, cy); g.lineTo(cx + R, cy);
      g.moveTo(cx, cy - R); g.lineTo(cx, cy + R);
      g.stroke();
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(cx - R, cy); g.lineTo(cx - R * 0.45, cy);
      g.moveTo(cx + R * 0.45, cy); g.lineTo(cx + R, cy);
      g.moveTo(cx, cy + R * 0.45); g.lineTo(cx, cy + R);
      g.moveTo(cx, cy - R); g.lineTo(cx, cy - R * 0.45);
      g.stroke();
      for (let i = 1; i <= 4; i++) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          g.beginPath();
          g.arc(cx + dx * i * R * 0.09, cy + dy * i * R * 0.09, 2.2, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.fillStyle = '#ff2a2a';
      g.beginPath();
      g.arc(cx, cy, 2, 0, Math.PI * 2);
      g.fill();
    } else {
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx - R, cy); g.lineTo(cx - R * 0.18, cy);
      g.moveTo(cx + R * 0.18, cy); g.lineTo(cx + R, cy);
      g.moveTo(cx, cy + R * 0.12); g.lineTo(cx, cy + R);
      g.stroke();
      g.strokeStyle = '#ff3a2a';
      g.shadowColor = '#ff0000';
      g.shadowBlur = 8;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(cx - 14, cy + 14); g.lineTo(cx, cy); g.lineTo(cx + 14, cy + 14);
      g.stroke();
      g.shadowBlur = 0;
      g.strokeStyle = '#000';
      g.lineWidth = 2;
      for (let i = 1; i <= 4; i++) {
        const y = cy + R * 0.12 + i * R * 0.13;
        g.beginPath();
        g.moveTo(cx - 10 + i, y); g.lineTo(cx + 10 - i, y);
        g.stroke();
      }
    }
  }

  // ---------------------------------------------------------------- radar
  /**
   * Round radar, forward is up. Zombies within RANGE are red dots (bigger for bosses, fainter when on
   * another floor); those further away are pinned to the rim as small ticks so their direction is
   * always known.
   */
  radar(dt) {
    this.radarT -= dt;
    if (this.radarT > 0) return;
    this.radarT = 1 / 30;
    const g = this.g, p = g.player, c = this.radarCtx, S = c.canvas.width, R = S / 2 - 4, RANGE = 32;
    c.clearRect(0, 0, S, S);
    c.save();
    c.translate(S / 2, S / 2);
    // background, range rings, view cone
    c.fillStyle = 'rgba(8,10,12,.55)';
    c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(255,255,255,.22)'; c.lineWidth = 1.5;
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.09)'; c.lineWidth = 1;
    c.beginPath(); c.arc(0, 0, R / 2, 0, Math.PI * 2); c.stroke();
    const half = THREE.MathUtils.degToRad(g.camera.fov) * (innerWidth / innerHeight) / 2;
    c.fillStyle = 'rgba(255,255,255,.06)';
    c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, -Math.PI / 2 - Math.min(1.4, half), -Math.PI / 2 + Math.min(1.4, half)); c.closePath(); c.fill();
    // zombies, in view space: forward (yaw 0 faces -Z) is up
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), k = R / RANGE;
    const pulse = 0.75 + 0.25 * Math.sin(g.time * 7);
    for (const z of g.zombies.alive) {
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      const rx = dx * cy - dz * sy, ry = dx * sy + dz * cy; // right, back
      const d = Math.hypot(rx, ry);
      const otherFloor = Math.abs(z.baseY - p.pos.y) > 2.5;
      if (d * k <= R - 4) {
        const big = z.T.boss ? 6 : 3.4;
        c.fillStyle = otherFloor ? 'rgba(255,60,50,.35)' : z.T.boss ? 'rgba(255,40,30,' + pulse.toFixed(2) + ')' : '#ff3b30';
        c.beginPath(); c.arc(rx * k, ry * k, big, 0, Math.PI * 2); c.fill();
      } else {
        // off the radar: tick on the rim pointing at them
        const a = Math.atan2(ry, rx);
        c.save();
        c.rotate(a);
        c.fillStyle = otherFloor ? 'rgba(255,60,50,.3)' : 'rgba(255,59,48,.8)';
        c.beginPath(); c.moveTo(R - 1, 0); c.lineTo(R - 7, -3.5); c.lineTo(R - 7, 3.5); c.closePath(); c.fill();
        c.restore();
      }
    }
    // teammates (co-op): green, or on the rim when out of range. Versus: enemies only for a moment after a loud shot
    const vs = g.versus.on;
    for (const m of g.coop.peers.values()) {
      if (!m.s) continue;
      const enemy = vs && !g.versus.isAlly(m.id);
      if (enemy && (m.s.dead || !(m.seenT > g.time))) continue;
      const dx = m.s.x - p.pos.x, dz = m.s.z - p.pos.z;
      let rx = dx * cy - dz * sy, ry = dx * sy + dz * cy;
      const d = Math.hypot(rx, ry) * k;
      if (d > R - 6) { rx *= (R - 6) / d; ry *= (R - 6) / d; }
      c.fillStyle = enemy ? '#ff3b30' : m.s.dead ? 'rgba(120,140,120,.7)' : '#5dff8a';
      c.beginPath(); c.arc(rx * (d > R - 6 ? 1 : k), ry * (d > R - 6 ? 1 : k), 4, 0, Math.PI * 2); c.fill();
    }
    // objectives: gold diamonds, pinned to the rim when far away
    c.fillStyle = '#ffc83a';
    for (const m of g.objectives.marks()) {
      const dx = m.x - p.pos.x, dz = m.z - p.pos.z;
      let rx = (dx * cy - dz * sy) * k, ry = (dx * sy + dz * cy) * k;
      const d = Math.hypot(rx, ry);
      if (d > R - 7) { rx *= (R - 7) / d; ry *= (R - 7) / d; }
      c.beginPath(); c.moveTo(rx, ry - 6); c.lineTo(rx + 5, ry); c.lineTo(rx, ry + 6); c.lineTo(rx - 5, ry); c.closePath(); c.fill();
    }
    // player arrow
    c.fillStyle = '#fff';
    c.beginPath(); c.moveTo(0, -7); c.lineTo(5, 5); c.lineTo(0, 2.5); c.lineTo(-5, 5); c.closePath(); c.fill();
    c.restore();
  }

  // ---------------------------------------------------------------- objective
  objective() {
    const g = this.g, O = g.objectives, e = this.els, on = !!O.cur && !g.versus.on;
    this.set('objOn', on, (v) => { e.objbox.style.display = v ? 'block' : 'none'; });
    const marks = on ? O.marks() : [];
    if (on) {
      const s = O.status(), [name, fill, sub] = this.objEls;
      this.set('objN', s.name, (v) => (name.textContent = v));
      this.set('objF', (Math.max(0, Math.min(1, s.frac)) * 100).toFixed(1), (v) => (fill.style.width = v + '%'));
      this.set('objS', s.text + '|' + s.time, () => (sub.innerHTML = s.text + (s.time ? ` · <em class="${s.time <= 15 ? 'low' : ''}">${s.time} s</em>` : '')));
    }
    // markers in the world, kept on the edge of the screen when out of view
    const cam = g.camera, W = innerWidth, H = innerHeight, mx = 60, my = 90;
    this.markEls.forEach((el, i) => {
      const m = marks[i];
      if (!m || g.player.dead) { el.style.display = 'none'; return; }
      _v.set(m.x, m.y, m.z).applyMatrix4(cam.matrixWorldInverse);
      const behind = _v.z > -0.1;
      if (behind) _v.z = -0.1; // keeps its side: left stays left
      _v.applyMatrix4(cam.projectionMatrix);
      let x = _v.x, y = _v.y;
      const lx = 1 - (2 * mx) / W, ly = 1 - (2 * my) / H;
      const over = Math.max(Math.abs(x) / lx, Math.abs(y) / ly);
      const edge = behind || over > 1;
      if (edge) { x /= over || 1; y /= over || 1; }
      const d = Math.hypot(m.x - g.player.pos.x, m.z - g.player.pos.z);
      el.style.display = 'block';
      el.className = edge ? 'edge' : '';
      el.style.transform = `translate(${((x * 0.5 + 0.5) * W).toFixed(1)}px,${((-y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%,-50%)`;
      if (el._k !== m.icon + Math.round(d)) {
        el._k = m.icon + Math.round(d);
        el.children[0].textContent = m.icon;
        el.children[1].textContent = Math.round(d) + ' m';
      }
    });
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    const g = this.g, p = g.player, wc = g.weapons, w = wc.cur, e = this.els;

    // crosshair
    const s = w ? w.stats : null;
    const scoped = wc.scopeActive();
    const ads = wc.adsEase;
    if (s) {
      const spread = wc.currentSpread();
      const fov = THREE.MathUtils.degToRad(g.camera.fov);
      const px = Math.tan(spread) / Math.tan(fov / 2) * (innerHeight / 2);
      const k = settings.crossSize;
      const gap = Math.max(4 * k, Math.min(160, px * (0.55 + 0.45 * k)));
      const ck = k + settings.crossStyle + settings.crossColor;
      if (this.crossKey !== ck) { this.crossKey = ck; applyCrosshair(e.cross); }
      e.cross.style.setProperty('--gap', gap.toFixed(1) + 'px');
      const op = p.dead ? 0 : Math.max(0, 1 - ads * 2.2) * (p.sprinting ? 0.3 : 1);
      e.cross.style.opacity = op.toFixed(2);
    }

    // hitmarker
    if (this.hitT > 0) {
      this.hitT -= dt;
      if (this.hitT <= 0) e.hitmarker.classList.remove('on');
    }
    // hurt vignette
    this.hurtA = Math.max(0, this.hurtA - dt * 1.4);
    e.hurt.style.opacity = this.hurtA.toFixed(2);
    this.acidA = Math.max(0, (this.acidA || 0) - dt * 0.9);
    (this.acidEl ||= document.getElementById('acid')).style.opacity = this.acidA.toFixed(2);
    const low = p.health < 35 ? (1 - p.health / 35) * (0.6 + 0.4 * Math.sin(g.time * 6)) : 0;
    e.lowhp.style.opacity = low.toFixed(2);

    // stats
    this.set('hp', Math.ceil(p.health) + '/' + p.maxHealth, () => {
      e.hpfill.style.width = Math.min(100, (p.health / p.maxHealth) * 100) + '%';
      e.hptext.textContent = Math.ceil(p.health);
      e.hpfill.classList.toggle('low', p.health < 35);
    });
    this.set('armor', Math.ceil(p.armor), (v) => {
      e.armorfill.style.width = v + '%';
      e.armorrow.style.display = v > 0 ? '' : 'none';
    });
    this.set('cash', g.cash, (v) => (e.cash.textContent = '$' + v.toLocaleString()));
    this.set('score', g.score, (v) => (e.score.textContent = v.toLocaleString()));
    this.set('wave', g.wave, (v) => (e.wave.textContent = v));
    const zl = g.phase === 'wave' ? g.zombiesRemaining() : -1;
    const rd = g.coop.active ? g.coop.readyText() : '';
    this.set('zl', zl + '|' + g.phase + rd, () => {
      if (g.phase === 'wave') e.zleft.innerHTML = `<b>${zl}</b> zombies left`;
      else if (g.phase === 'intermission') e.zleft.innerHTML = `<b>Break</b> · press <b>${actKey('nextWave')}</b> ${g.coop.active ? 'when ready' : 'to start wave ' + (g.wave + 1)}` + rd;
      else e.zleft.textContent = '';
    });
    this.set('nades', g.grenades + actKey('grenade'), () => { e.nades.textContent = g.grenades; e.nadekey.textContent = actKey('grenade'); });
    const tt = g.traps.hudText();
    this.set('trapbox', tt, (v) => { e.trapbox.innerHTML = v; e.trapbox.style.display = v ? 'block' : 'none'; });

    if (w) {
      const inf = wc.isInfinite(w.id);
      const ms = masteryOf(w.id);
      this.set('wname', w.id + ms.level + '.' + ms.prestige, () => (e.wname.innerHTML = WEAPONS[w.id].name + ' <span class="wmast">' + masteryBadge(w.id) + '</span>'));
      this.set('watts', wc.loadoutText(), (v) => (e.watts.textContent = v));
      this.set('amag', w.mag + '/' + s.mag, () => {
        e.amag.textContent = w.mag;
        e.amag.classList.toggle('low', w.mag <= Math.ceil(s.mag * 0.25));
      });
      this.set('ares', inf ? '∞' : w.reserve, (v) => (e.ares.textContent = v));
      const hint = s.bow ? (w.mag === 0 && w.reserve <= 0 ? 'NO ARROWS' : '') : wc.reloading ? 'RELOADING' : w.mag === 0 && (w.reserve > 0 || inf) ? `RELOAD [${actKey('reload')}]` : w.mag === 0 ? 'NO AMMO' : w.mag <= Math.ceil(s.mag * 0.25) ? 'LOW AMMO' : '';
      this.set('hint', hint, (v) => {
        e.reloadhint.textContent = v;
        e.reloadhint.style.display = v ? 'block' : 'none';
      });
    }
    // weapon bar
    const key = WEAPON_ORDER.map((id) => (wc.owned[id] ? (id === wc.currentId ? 'C' : 'O') : '-')).join('');
    this.set('wbar', key, () => {
      e.wbar.innerHTML = WEAPON_ORDER.map((id, i) => {
        if (!wc.owned[id]) return '';
        return `<div class="slot ${id === wc.currentId ? 'cur' : ''}"><span>${slotKey(i)}</span>${WEAPONS[id].short}</div>`;
      }).join('');
    });

    // combo
    if (g.combo > 1) {
      this.set('combo', g.combo, (v) => {
        e.combo.textContent = 'x' + v + ' COMBO';
        e.combo.classList.remove('pop');
        void e.combo.offsetWidth;
        e.combo.classList.add('pop');
      });
      e.combo.style.opacity = Math.min(1, g.comboT / 0.5).toFixed(2);
    } else {
      this.set('combo', 0, () => (e.combo.textContent = ''));
    }

    // power-ups
    const pk = Object.entries(g.powerups).filter(([, t]) => t > 0).map(([k, t]) => k + Math.ceil(t)).join(',');
    this.set('pu', pk, () => {
      const names = { rage: ['DOUBLE DAMAGE', 'rage'], bottomless: ['BOTTOMLESS MAG', 'bottomless'], cashrush: ['CASH RUSH x2', 'cashrush'], bloodlust: ['BLOODLUST', 'bloodlust'], oneshot: ['ONE SHOT', 'oneshot'] };
      e.powerups.innerHTML = Object.entries(g.powerups).filter(([, t]) => t > 0)
        .map(([k, t]) => `<div class="pu ${names[k][1]}">${names[k][0]} <b>${Math.ceil(t)}</b></div>`).join('');
    });

    // wave modifiers
    this.set('mods', g.mods.list.join(','), () => {
      e.mods.innerHTML = g.mods.list.map((k) => `<div class="mod ${WAVE_MODS[k].good ? 'good' : ''}"><b>${WAVE_MODS[k].name}</b>${WAVE_MODS[k].desc}</div>`).join('');
    });

    // versus score bar
    if (g.versus.on) this.set('vs', g.versus.hudKey(), () => (e.vsbar.innerHTML = g.versus.hudHTML()));

    // boss bar
    const boss = g.zombies.alive.find((z) => z.T.boss);
    if (boss) {
      e.bossbar.style.display = 'block';
      if (this.bossNameT !== boss.T.name) { this.bossNameT = boss.T.name; e.bossname.textContent = boss.T.name.toUpperCase(); }
      e.bossfill.style.width = (Math.max(0, boss.hp) / boss.maxHp) * 100 + '%';
    } else e.bossbar.style.display = 'none';

    // banner
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) e.banner.classList.remove('show');
    }

    // prompt
    let prompt = '';
    if (g.versus.on) prompt = g.versus.prompt(actKey);
    else if (g.phase === 'intermission' && !p.dead) prompt = `<kbd>${actKey('armory')}</kbd> Armory &nbsp;·&nbsp; <kbd>${actKey('nextWave')}</kbd> ${g.coop.active ? 'Ready' : 'Start next wave'}`;
    this.set('prompt', prompt, (v) => {
      e.prompt.innerHTML = v;
      e.prompt.style.display = v ? 'block' : 'none';
    });

    this.objective();
    this.radar(dt);

    // floating damage numbers
    for (const d of this.pool) {
      if (!d.active) continue;
      d.life += dt;
      d.pos.y += d.vy * dt;
      d.vy *= 0.95;
      if (d.life >= d.max) {
        d.active = false;
        d.el.style.display = 'none';
        continue;
      }
      _v.copy(d.pos).project(g.camera);
      if (_v.z > 1) {
        d.el.style.display = 'none';
        continue;
      }
      d.el.style.display = 'block';
      const x = (_v.x * 0.5 + 0.5) * innerWidth, y = (-_v.y * 0.5 + 0.5) * innerHeight;
      d.el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${1 + Math.max(0, 0.2 - d.life) * 2})`;
      d.el.style.opacity = (1 - Math.max(0, d.life - 0.5) / 0.3).toFixed(2);
    }
    void scoped;
  }
}
