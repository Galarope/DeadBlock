import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { WEAPONS, WEAPON_ORDER, ATTACHMENTS, SLOTS, SLOT_NAMES, PERKS, perkLevel, perkPrice, computeStats, ammoPrice, slotKey, defaultLoadout } from '../weapons/defs.js';
import { buildGun, disposeGun } from '../weapons/gunModel.js';
import { clamp } from '../util.js';
import { SKINS, SKIN_ORDER, skinSwatch, skinUniforms } from '../weapons/skins.js';
import { TRAPS, TRAP_ORDER } from '../traps.js';
import { actKey } from '../settings.js';
import { hasObjective } from '../objectives.js';
import { masteryOf, masteryBonus, canPrestige, prestigeWeapon, masteryBadge, MAX_PRESTIGE } from '../progress.js';

const $ = (id) => document.getElementById(id);
const KIND = { pistol: 'Pistol', smg: 'Submachine Gun', rifle: 'Assault Rifle', shotgun: 'Shotgun', sniper: 'Sniper Rifle', lmg: 'Light Machine Gun', gl: 'Grenade Launcher', magnum: 'Revolver', bow: 'Compound Bow', tesla: 'Arc Gun' };

function bars(s) {
  return [
    ['Damage', clamp((s.damage * s.pellets) / (s.projectile ? 300 : 320), 0, 1)],
    ['Fire rate', clamp((s.bow ? 60 / (s.drawTime + s.reload) : s.rpm) / 950, 0, 1)],
    ['Accuracy', clamp(1 - s.hipSpread * 9, 0, 1) * 0.5 + clamp(1 - s.adsSpread * 30, 0, 1) * 0.5],
    ['Range', clamp(s.range / 120, 0, 1)],
    ['Recoil control', clamp(1 - s.recoil / 0.095, 0, 1)],
    ['Handling', clamp(1 - (s.adsTime - 0.1) / 0.35, 0, 1) * 0.5 + clamp((s.move - 0.8) / 0.3, 0, 1) * 0.5],
    ['Capacity', clamp(s.mag / 100, 0, 1)],
  ];
}

function barsHTML(s, cmp = null) {
  const b = bars(s);
  const c = cmp ? bars(cmp) : null;
  return b.map(([name, v], i) => {
    let delta = '';
    if (c) {
      const d = c[i][1] - v;
      if (Math.abs(d) > 0.005) delta = `<i class="${d > 0 ? 'up' : 'down'}" style="left:${(Math.min(v, c[i][1]) * 100).toFixed(1)}%;width:${(Math.abs(d) * 100).toFixed(1)}%"></i>`;
    }
    return `<div class="stat"><label>${name}</label><div class="bar"><b style="width:${(v * 100).toFixed(1)}%"></b>${delta}</div></div>`;
  }).join('');
}

export class Shop {
  constructor(game) {
    this.g = game;
    this.root = $('shop');
    this.body = $('shop-body');
    this.tab = 'weapons';
    this.smithId = 'pistol';
    this.isOpen = false;
    this.preview = null;
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('mouseover', (e) => this.onHover(e));
    this.root.addEventListener('mouseout', (e) => {
      if (e.target.closest?.('[data-att]')) this.hoverStats(null);
    });
  }

  open(tab) {
    this.isOpen = true;
    if (tab) this.tab = tab;
    if (this.g.versus.on && (this.tab === 'traps' || this.tab === 'supplies')) this.tab = 'weapons';
    if (!this.g.weapons.owned[this.smithId]) this.smithId = this.g.weapons.currentId;
    this.root.classList.remove('hidden');
    this.render();
  }

  close() {
    this.isOpen = false;
    this.root.classList.add('hidden');
    this.stopPreview();
  }

  buy(price) {
    if (this.g.versus.on) { this.g.audio.buy(); return true; } // versus: everything is free
    if (this.g.cash < price) {
      this.g.audio.error();
      this.flashCash();
      return false;
    }
    this.g.cash -= price;
    this.g.audio.buy();
    return true;
  }

  flashCash() {
    const c = $('shop-cash');
    c.classList.remove('err');
    void c.offsetWidth;
    c.classList.add('err');
  }

  onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const g = this.g, wc = g.weapons;
    const act = t.dataset.act, id = t.dataset.id;
    g.audio.uiClick();
    switch (act) {
      case 'tab':
        this.tab = id;
        break;
      case 'close':
        g.closeShop();
        return;
      case 'start':
        g.closeShop(true);
        return;
      case 'buyw':
        if (this.buy(WEAPONS[id].price)) {
          wc.give(id);
          wc.equip(id, true);
          this.smithId = id;
          g.hud.feed(`Purchased ${WEAPONS[id].name}`, 'buy');
        }
        break;
      case 'equip':
        wc.equip(id, true);
        break;
      case 'smith':
        this.smithId = id;
        this.tab = 'gunsmith';
        break;
      case 'ammo': {
        const w = wc.owned[id];
        if (w && this.buy(ammoPrice(id))) w.reserve = w.stats.reserve;
        break;
      }
      case 'att': {
        const [slot, att] = id.split(':');
        const w = wc.owned[this.smithId];
        if (!w || (g.versus.on && slot === 'ammo')) break;
        if (w.ownedAtt.has(slot + ':' + att)) {
          wc.setAttachment(this.smithId, slot, att);
        } else if (this.buy(ATTACHMENTS[slot][att].price)) {
          wc.setAttachment(this.smithId, slot, att);
        }
        this.updatePreviewModel();
        break;
      }
      case 'supply':
        this.supply(id);
        break;
      case 'trap':
        if (this.buy(TRAPS[id].price)) {
          g.traps.buy(id);
          g.hud.feed(`${TRAPS[id].name} added · hold ${actKey('trap')} in game to place it`, 'buy');
        }
        break;
      case 'prestige':
        if (prestigeWeapon(this.smithId)) {
          const m = masteryOf(this.smithId);
          wc.rebuild(this.smithId);
          g.hud.banner('PRESTIGE ' + m.prestige, `${WEAPONS[this.smithId].name} · new skin unlocked`, 2.6, 'clear');
          g.audio.eventCue(true);
        }
        break;
      case 'perk': {
        const lv = perkLevel(g.player.perks, id);
        if (lv < PERKS[id].max && this.buy(perkPrice(id, lv))) {
          g.player.perks[id] = lv + 1;
          if (id === 'tough') { g.player.maxHealth += 50; g.player.health += 50; }
          wc.rebuildAll();
        }
        break;
      }
      case 'skin': {
        const w = wc.owned[this.smithId];
        if (!w) break;
        const need = SKINS[id].prestige || 0;
        if (need && masteryOf(this.smithId).prestige < need) {
          g.hud.feed(`${SKINS[id].name}: reach prestige ${need} with this weapon`, 'warn');
          break;
        }
        if (need || w.ownedAtt.has('skin:' + id) || this.buy(SKINS[id].price)) {
          wc.setSkin(this.smithId, id);
          g.hud.feed(`${SKINS[id].name} applied to ${WEAPONS[this.smithId].name}`, 'buy');
        }
        this.previewSkin = null;
        this.updatePreviewModel();
        break;
      }
    }
    g.saveRun();
    this.render();
  }

  supply(id) {
    const g = this.g, p = g.player;
    const price = this.supplyPrice(id);
    if (id === 'ammoall') {
      // refills everything to max, so once per break between waves is enough
      if (!g.ammoCrateUsed && !this.allAmmoFull() && this.buy(price)) { g.weapons.refillAll(); g.ammoCrateUsed = true; }
    }
    else if (id === 'armor') { if (p.armor < 100 && this.buy(price)) p.armor = Math.min(100, p.armor + 50); }
    else if (id === 'nades') { if (g.grenades < 8 && this.buy(price)) g.grenades = Math.min(8, g.grenades + 2); }
  }

  supplyPrice(id) {
    const g = this.g;
    if (id === 'ammoall') return 500 + Object.keys(g.weapons.owned).length * 150;
    return { armor: 600, nades: 350 }[id];
  }

  allAmmoFull() {
    return Object.values(this.g.weapons.owned).every((w) => w.reserve >= w.stats.reserve);
  }

  onHover(e) {
    const t = e.target.closest?.('[data-att]');
    if (t) this.hoverStats(t.dataset.att);
    const sk = e.target.closest?.('[data-skin]')?.dataset.skin || null;
    if (sk !== this.previewSkin && this.tab === 'gunsmith') {
      this.previewSkin = sk;
      this.updatePreviewModel();
    }
  }

  hoverStats(attKey) {
    const box = $('smith-stats');
    if (!box) return;
    const wc = this.g.weapons, w = wc.owned[this.smithId];
    if (!w) return;
    if (!attKey) { box.innerHTML = barsHTML(w.stats); return; }
    const [slot, att] = attKey.split(':');
    const lo = { ...w.loadout, [slot]: att };
    box.innerHTML = barsHTML(w.stats, computeStats(this.smithId, lo, this.g.player.perks, this.g.weapons.mastery(this.smithId)));
  }

  /** Line under the cash: which wave comes next (and who is ready in co-op). */
  waveText() {
    const g = this.g;
    if (g.versus.on) return g.versus.shopText();
    if (g.phase !== 'intermission') return '';
    return `Wave ${g.wave + 1} starts when ${g.coop.active ? 'everyone is' : 'you are'} ready` + (g.coop.active ? g.coop.readyText() : '') + (hasObjective(g.wave + 1) ? ' · <b class="objnext">bonus objective</b>' : '');
  }

  render() {
    if (!this.isOpen) return;
    const g = this.g;
    $('shop-cash').textContent = '$' + g.cash.toLocaleString();
    $('shop-wave').innerHTML = this.waveText();
    $('shop-start').textContent = g.coop.active ? `Ready for wave ${g.wave + 1} ▶` : `Start wave ${g.wave + 1} ▶`;
    for (const el of this.root.querySelectorAll('.tabs [data-act=tab]')) el.classList.toggle('on', el.dataset.id === this.tab);
    if (this.tab === 'weapons') this.renderWeapons();
    else if (this.tab === 'gunsmith') this.renderSmith();
    else if (this.tab === 'traps') this.renderTraps();
    else this.renderSupplies();
  }

  renderWeapons() {
    this.stopPreview();
    const g = this.g, wc = g.weapons;
    this.body.innerHTML = `<div class="cards">${WEAPON_ORDER.map((id) => {
      const W = WEAPONS[id];
      const own = wc.owned[id];
      const s = own ? own.stats : computeStats(id, defaultLoadout(id));
      let actions;
      if (own) {
        const ap = ammoPrice(id);
        const full = own.reserve >= own.stats.reserve || wc.isInfinite(id);
        actions = `<button data-act="equip" data-id="${id}" ${wc.currentId === id ? 'disabled' : ''}>${wc.currentId === id ? 'Equipped' : 'Equip'}</button>
          <button data-act="smith" data-id="${id}">Customize</button>
          ${g.versus.on ? '' : `<button data-act="ammo" data-id="${id}" ${full ? 'disabled' : ''} class="${g.cash < ap && !full ? 'poor' : ''}">${full ? 'Ammo full' : 'Ammo $' + ap}</button>`}`;
      } else {
        actions = `<button class="buy ${g.cash < W.price ? 'poor' : ''}" data-act="buyw" data-id="${id}">Buy $${W.price.toLocaleString()}</button>`;
      }
      return `<div class="card ${own ? 'owned' : ''}">
        <div class="ctitle"><span class="key">${slotKey(WEAPON_ORDER.indexOf(id))}</span>${W.name}<em>${KIND[id]}</em><span class="mbadge">${masteryBadge(id)}</span></div>
        <div class="stats">${barsHTML(s)}</div>
        <div class="cinfo">${s.bow ? 'Hold to draw · up to ' + Math.round(s.damage) + ' dmg · silent' : s.tesla ? Math.round(s.damage) + ' dmg · arcs to ' + s.chains + ' more zombies' : (s.pellets > 1 ? s.pellets + ' pellets · ' : '') + Math.round(s.damage) + ' dmg · ' + s.rpm + ' rpm · ' + s.mag + ' rounds'}${s.pen && !s.bow ? ' · pierces ' + s.pen : ''}${s.projectile ? ' · explosive' : ''}</div>
        <div class="cact">${actions}</div>
      </div>`;
    }).join('')}</div>`;
  }

  renderSmith() {
    const g = this.g, wc = g.weapons;
    if (!wc.owned[this.smithId]) this.smithId = wc.currentId;
    const id = this.smithId, w = wc.owned[id], W = WEAPONS[id];
    const list = WEAPON_ORDER.filter((x) => wc.owned[x]).map((x) =>
      `<button class="wsel ${x === id ? 'on' : ''}" data-act="smith" data-id="${x}">${WEAPONS[x].name}</button>`).join('');
    const slots = SLOTS.map((slot) => {
      const opts = W.slots[slot];
      if (!opts || opts.length < 2) return '';
      if (g.versus.on && slot === 'ammo') return ''; // versus: standard rounds only
      return `<div class="slotgrp"><h4>${SLOT_NAMES[slot]}</h4><div class="opts">${opts.map((att) => {
        const A = ATTACHMENTS[slot][att];
        const owned = w.ownedAtt.has(slot + ':' + att);
        const eq = w.loadout[slot] === att;
        const tag = eq ? 'EQUIPPED' : owned ? 'OWNED' : A.price && !g.versus.on ? '$' + A.price.toLocaleString() : 'FREE';
        return `<button class="opt ${eq ? 'eq' : ''} ${!owned && g.cash < A.price ? 'poor' : ''}" data-act="att" data-id="${slot}:${att}" data-att="${slot}:${att}" title="${A.desc}">
          <span class="oname">${A.name}</span><span class="otag">${tag}</span><span class="odesc">${A.desc}</span></button>`;
      }).join('')}</div></div>`;
    }).join('');
    const mast = masteryOf(id);
    const skins = `<div class="slotgrp skins"><h4>Skins</h4><div class="skinopts">${SKIN_ORDER.map((sk) => {
      const S = SKINS[sk];
      const locked = S.prestige && mast.prestige < S.prestige;
      const owned = w.ownedAtt.has('skin:' + sk) || (S.prestige && !locked);
      const eq = (w.loadout.skin || 'default') === sk;
      const tag = eq ? 'EQUIPPED' : locked ? '★'.repeat(S.prestige) + ' PRESTIGE' : owned ? 'OWNED' : g.versus.on ? 'FREE' : '$' + S.price.toLocaleString();
      return `<button class="skopt ${eq ? 'eq' : ''} ${S.prestige ? 'pres' : ''} ${locked ? 'locked' : ''} ${!owned && g.cash < S.price ? 'poor' : ''}" data-act="skin" data-id="${sk}" data-skin="${sk}">
        <span class="sw" style="background:${skinSwatch(sk)}"></span><span class="oname">${S.name}</span><span class="otag">${tag}</span></button>`;
    }).join('')}</div></div>`;
    const keepCanvas = this.preview && this.body.contains(this.preview.canvas);
    if (!keepCanvas) {
      this.body.innerHTML = `<div class="smith">
        <div class="wlist" id="smith-list"></div>
        <div class="smith-mid"><div id="smith-name"></div><div class="pv-wrap" id="pv-wrap"></div><div class="stats" id="smith-stats"></div></div>
        <div class="smith-slots" id="smith-slots"></div></div>`;
      this.startPreview($('pv-wrap'));
    }
    $('smith-list').innerHTML = list;
    $('smith-name').innerHTML = `${W.name}<em>${KIND[id]}</em>` + (g.versus.on ? '' : this.masteryHTML(id));
    $('smith-stats').innerHTML = barsHTML(w.stats);
    $('smith-slots').innerHTML = slots + skins;
    this.updatePreviewModel();
  }

  /** Weapon mastery: level bar, prestige stars and the prestige button. */
  masteryHTML(id) {
    const m = masteryOf(id), b = masteryBonus(id);
    const stars = Array.from({ length: MAX_PRESTIGE }, (_, i) => `<i class="${i < m.prestige ? 'on' : ''}">★</i>`).join('');
    const xp = m.max ? 'MAX LEVEL' : `${Math.floor(m.xp - m.cur)} / ${m.next - m.cur} XP`;
    const btn = canPrestige(id) ? '<button class="prestige" data-act="prestige" data-id="x">PRESTIGE ▲</button>' : '';
    return `<div class="mastery"><div class="mrow"><b>Mastery Lv ${m.level}</b><span class="stars">${stars}</span></div>
      <div class="mbar"><div style="width:${(m.frac * 100).toFixed(0)}%"></div></div>
      <div class="mrow sub"><span>${xp}</span><span>+${Math.round((b.damage - 1) * 100)}% dmg${m.prestige ? ' · reload -' + Math.round((1 - b.reload) * 100) + '%' : ''}</span></div>${btn}</div>`;
  }

  renderTraps() {
    this.stopPreview();
    const g = this.g, T = g.traps;
    this.body.innerHTML = `<div class="cards">${TRAP_ORDER.map((id) => {
      const D = TRAPS[id];
      return `<div class="card supply trap"><div class="ctitle"><span class="tico">${D.icon}</span>${D.name}<em>In bag: ${T.inv[id]}</em></div><p>${D.desc}</p>
        <div class="cact"><button class="buy ${g.cash < D.price ? 'poor' : ''}" data-act="trap" data-id="${id}">$${D.price.toLocaleString()}</button></div></div>`;
    }).join('')}</div><p class="traphint">Hold <kbd>${actKey('trap')}</kbd> during a wave to show where the trap goes (green = ok), release to place it. <kbd>${actKey('trapSwitch')}</kbd> switches between the traps you carry. Up to 10 traps at once.</p>`;
  }

  renderSupplies() {
    this.stopPreview();
    const g = this.g, p = g.player;
    const item = (id, name, desc, disabled, label) => {
      const price = this.supplyPrice(id);
      return `<div class="card supply"><div class="ctitle">${name}</div><p>${desc}</p>
        <div class="cact"><button class="buy ${g.cash < price ? 'poor' : ''}" data-act="supply" data-id="${id}" ${disabled ? 'disabled' : ''}>${disabled ? label : '$' + price}</button></div></div>`;
    };
    const perks = Object.entries(PERKS).map(([id, P]) => {
      const lv = perkLevel(p.perks, id), maxed = lv >= P.max, price = perkPrice(id, lv);
      const pips = Array.from({ length: P.max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
      return `<div class="card supply perk ${maxed ? 'owned' : ''}"><div class="ctitle">${P.name}<em>Lv ${lv}/${P.max}</em></div><div class="pips">${pips}</div><p>${P.desc}</p>
        <div class="cact"><button class="buy ${g.cash < price && !maxed ? 'poor' : ''}" data-act="perk" data-id="${id}" ${maxed ? 'disabled' : ''}>${maxed ? 'MAX' : (lv ? 'Upgrade $' : '$') + price.toLocaleString()}</button></div></div>`;
    }).join('');
    this.body.innerHTML = `<div class="cards">
      ${item('ammoall', 'Ammo Crate', 'Refill reserve ammo for every weapon you own. One crate per break between waves.', g.ammoCrateUsed || this.allAmmoFull(), g.ammoCrateUsed ? 'Used this break' : 'Ammo full')}
      ${item('armor', 'Body Armor', '+50 armor (max 100). Armor absorbs 60% of damage.', p.armor >= 100, 'Armor full')}
      ${item('nades', 'Frag Grenades x2', `Throw with ${actKey('grenade')}. Carrying ${g.grenades}/8.`, g.grenades >= 8, 'Full')}
      ${perks}
    </div>`;
  }

  // ---------------------------------------------------------------- 3D preview
  startPreview(container) {
    if (!this.preview) {
      const canvas = document.createElement('canvas');
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      const scene = new THREE.Scene();
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.8;
      scene.add(new THREE.HemisphereLight(0xc0d0ff, 0x202020, 1.5));
      const dl = new THREE.DirectionalLight(0xffffff, 2.5);
      dl.position.set(1, 2, 1);
      scene.add(dl);
      const camera = new THREE.PerspectiveCamera(30, 1.6, 0.01, 20);
      const pivot = new THREE.Group();
      scene.add(pivot);
      this.preview = { canvas, renderer, scene, camera, pivot, gun: null, raf: 0, t: 0, drag: false, rotY: -Math.PI / 2 + 0.35 };
      canvas.addEventListener('pointerdown', () => (this.preview.drag = true));
      addEventListener('pointerup', () => this.preview && (this.preview.drag = false));
      canvas.addEventListener('pointermove', (e) => {
        if (this.preview.drag) this.preview.rotY += e.movementX * 0.01;
      });
    }
    container.appendChild(this.preview.canvas);
    const loop = () => {
      const pv = this.preview;
      if (!pv || !this.isOpen) return;
      pv.raf = requestAnimationFrame(loop);
      const r = pv.canvas.parentElement?.getBoundingClientRect();
      if (r && (pv.w !== r.width || pv.h !== r.height) && r.width > 0) {
        pv.w = r.width; pv.h = r.height;
        pv.renderer.setSize(r.width, r.height, false);
        pv.camera.aspect = r.width / r.height;
        pv.camera.updateProjectionMatrix();
      }
      if (!pv.drag) pv.rotY += 0.006;
      pv.pivot.rotation.y = pv.rotY;
      skinUniforms.uSkinTime.value = performance.now() / 1000;
      pv.renderer.render(pv.scene, pv.camera);
    };
    cancelAnimationFrame(this.preview.raf);
    loop();
  }

  updatePreviewModel() {
    const pv = this.preview;
    if (!pv) return;
    const w = this.g.weapons.owned[this.smithId];
    if (!w) return;
    if (pv.gun) { pv.pivot.remove(pv.gun); disposeGun(pv.gun); }
    const lo = this.previewSkin ? { ...w.loadout, skin: this.previewSkin } : w.loadout;
    const { group } = buildGun(this.smithId, lo, { arms: false });
    group.traverse((o) => { if (o.isSprite) o.visible = false; });
    const laser = group.userData.info.laser;
    if (laser) laser.scale.z = 0.02;
    for (const m of group.userData.info.reticles) m.opacity = 1;
    const box = new THREE.Box3().setFromObject(group);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    group.position.sub(c);
    pv.pivot.add(group);
    pv.gun = group;
    const L = Math.max(size.x, size.y, size.z);
    pv.camera.position.set(0, L * 0.3, L * 1.45);
    pv.camera.lookAt(0, 0, 0);
  }

  stopPreview() {
    if (this.preview) cancelAnimationFrame(this.preview.raf);
  }
}
