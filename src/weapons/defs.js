// Weapon + attachment definitions. All names are original.

export const SLOTS = ['optic', 'muzzle', 'barrel', 'under', 'mag', 'ammo'];
export const SLOT_NAMES = { optic: 'Optic', muzzle: 'Muzzle', barrel: 'Barrel', under: 'Underbarrel', mag: 'Magazine', ammo: 'Ammo' };

export const ATTACHMENTS = {
  optic: {
    iron: { name: 'Iron Sights', price: 0, desc: 'Standard sights.', zoom: 1.3 },
    reddot: { name: 'Red Dot', price: 400, desc: 'Clean dot reticle. 1.5x zoom.', zoom: 1.5 },
    holo: { name: 'Holographic', price: 650, desc: 'Ring reticle, fast target pickup. 1.7x zoom.', zoom: 1.7 },
    acog: { name: '4x Combat Scope', price: 1200, desc: '4x magnified scope. Slower to aim.', zoom: 4, overlay: 'acog', mods: { adsTime: 1.25 } },
    sniper: { name: '8x Sniper Scope', price: 1800, desc: '8x magnified scope with mil-dot reticle.', zoom: 8, overlay: 'sniper', mods: { adsTime: 1.4 } },
  },
  muzzle: {
    none: { name: 'Standard Muzzle', price: 0, desc: 'Nothing attached.' },
    suppressor: { name: 'Suppressor', price: 900, desc: 'Quiet shots, no muzzle flash, -15% recoil, +10% range.', mods: { recoil: 0.85, range: 1.1 }, suppressed: true },
    comp: { name: 'Compensator', price: 600, desc: '-35% recoil.', mods: { recoil: 0.65 } },
    choke: { name: 'Choke', price: 600, desc: 'Pellet spread -45%, +40% range.', mods: { pellet: 0.55, range: 1.4 } },
  },
  barrel: {
    std: { name: 'Standard Barrel', price: 0, desc: 'Factory barrel.' },
    long: { name: 'Long Barrel', price: 800, desc: '+15% damage, +40% range, tighter spread. Slower aim.', mods: { damage: 1.15, range: 1.4, spread: 0.8, adsTime: 1.12 } },
    short: { name: 'Stubby Barrel', price: 500, desc: '-25% hip spread, faster aim, +5% move speed. Less range.', mods: { hipSpread: 0.75, adsTime: 0.85, move: 1.05, range: 0.75 } },
  },
  under: {
    none: { name: 'None', price: 0, desc: 'Nothing attached.' },
    vgrip: { name: 'Vertical Grip', price: 500, desc: '-25% recoil.', mods: { recoil: 0.75 } },
    agrip: { name: 'Angled Grip', price: 500, desc: 'Aim 25% faster, -10% recoil.', mods: { adsTime: 0.75, recoil: 0.9 } },
    laser: { name: 'Laser Sight', price: 700, desc: 'Hip-fire spread -45%. Shows a laser beam.', mods: { hipSpread: 0.55 } },
  },
  mag: {
    std: { name: 'Standard Mag', price: 0, desc: 'Factory magazine.' },
    ext: { name: 'Extended Mag', price: 700, desc: '+50% capacity, slightly slower reload.', mods: { mag: 1.5, reload: 1.1 } },
    drum: { name: 'Drum Mag', price: 1500, desc: '+150% capacity. Slower reload and movement.', mods: { mag: 2.5, reload: 1.35, move: 0.95 } },
    fast: { name: 'Speed Mag', price: 800, desc: 'Reload 35% faster.', mods: { reload: 0.65 } },
  },
  ammo: {
    fmj: { name: 'Standard Rounds', price: 0, desc: 'Full metal jacket.' },
    hp: { name: 'Hollow Points', price: 1000, desc: '+30% damage, no penetration.', mods: { damage: 1.3 }, noPen: true, tracer: 0xff6a6a },
    ap: { name: 'Armor Piercing', price: 1200, desc: '+10% damage, pierces 2 more zombies.', mods: { damage: 1.1 }, pen: 2, tracer: 0x8ad8ff },
    inc: { name: 'Incendiary', price: 1600, desc: 'Sets zombies on fire.', burn: true, tracer: 0xff8a2a },
    exp: { name: 'Explosive Rounds', price: 2800, desc: 'Every hit explodes. Splash damage.', explosive: true, tracer: 0xfff04a },
    broad: { name: 'Broadhead Arrows', price: 0, desc: 'Standard hunting arrows.' },
    fire: { name: 'Fire Arrows', price: 1400, desc: 'Arrows set zombies on fire.', burn: true },
    bomb: { name: 'Explosive Arrows', price: 2400, desc: 'Arrows explode on impact.', explosive: true },
  },
};

const ALL_AMMO = ['fmj', 'hp', 'ap', 'inc', 'exp'];

export const WEAPONS = {
  pistol: {
    name: 'P9 Sidearm', short: 'P9', price: 0, sound: 'pistol', auto: false,
    damage: 45, headMult: 2.5, rpm: 420, mag: 12, reserve: 120, reload: 1.25,
    hipSpread: 0.028, adsSpread: 0.004, recoil: 0.022, pellets: 1, range: 45, pen: 0, move: 1.05, adsTime: 0.15,
    hip: [0.15, -0.14, -0.4], eye: 0.34,
    slots: { optic: ['iron', 'reddot', 'holo'], muzzle: ['none', 'suppressor', 'comp'], barrel: ['std', 'long'], under: ['none', 'laser'], mag: ['std', 'ext', 'drum', 'fast'], ammo: ALL_AMMO },
  },
  smg: {
    name: 'Viper SMG', short: 'VIPER', price: 1200, ammoBase: 1200, sound: 'smg', auto: true,
    damage: 28, headMult: 2.2, rpm: 900, mag: 32, reserve: 320, reload: 1.8,
    hipSpread: 0.04, adsSpread: 0.009, recoil: 0.011, pellets: 1, range: 30, pen: 0, move: 1.0, adsTime: 0.17,
    hip: [0.16, -0.15, -0.4], eye: 0.3,
    slots: { optic: ['iron', 'reddot', 'holo', 'acog'], muzzle: ['none', 'suppressor', 'comp'], barrel: ['std', 'long', 'short'], under: ['none', 'vgrip', 'agrip', 'laser'], mag: ['std', 'ext', 'drum', 'fast'], ammo: ALL_AMMO },
  },
  rifle: {
    name: 'Raptor AR', short: 'RAPTOR', price: 4500, ammoBase: 2000, sound: 'rifle', auto: true,
    damage: 40, headMult: 2.3, rpm: 650, mag: 30, reserve: 270, reload: 2.1,
    hipSpread: 0.045, adsSpread: 0.003, recoil: 0.015, pellets: 1, range: 60, pen: 1, move: 0.95, adsTime: 0.22,
    hip: [0.17, -0.16, -0.42], eye: 0.3,
    slots: { optic: ['iron', 'reddot', 'holo', 'acog', 'sniper'], muzzle: ['none', 'suppressor', 'comp'], barrel: ['std', 'long', 'short'], under: ['none', 'vgrip', 'agrip', 'laser'], mag: ['std', 'ext', 'drum', 'fast'], ammo: ALL_AMMO },
  },
  shotgun: {
    name: 'Breacher 12G', short: 'BREACHER', price: 4000, ammoBase: 1800, sound: 'shotgun', auto: false, shellReload: true, pump: true,
    damage: 24, headMult: 1.8, rpm: 80, mag: 6, reserve: 60, reload: 0.45,
    hipSpread: 0.075, adsSpread: 0.06, recoil: 0.07, pellets: 9, range: 14, pen: 0, move: 0.95, adsTime: 0.2,
    hip: [0.17, -0.16, -0.42], eye: 0.3,
    slots: { optic: ['iron', 'reddot', 'holo'], muzzle: ['none', 'choke', 'suppressor'], barrel: ['std', 'long', 'short'], under: ['none', 'laser'], mag: ['std', 'ext', 'fast'], ammo: ALL_AMMO },
  },
  sniper: {
    name: 'Longshot .50', short: 'LONGSHOT', price: 6500, ammoBase: 3000, sound: 'sniper', auto: false, bolt: true,
    damage: 300, headMult: 3, rpm: 50, mag: 5, reserve: 50, reload: 2.6,
    hipSpread: 0.09, adsSpread: 0.0, recoil: 0.09, pellets: 1, range: 220, pen: 4, move: 0.88, adsTime: 0.3,
    hip: [0.17, -0.17, -0.42], eye: 0.26, defaultOptic: 'sniper',
    slots: { optic: ['iron', 'reddot', 'acog', 'sniper'], muzzle: ['none', 'suppressor', 'comp'], barrel: ['std', 'long'], under: ['none', 'vgrip', 'laser'], mag: ['std', 'ext', 'fast'], ammo: ALL_AMMO },
  },
  lmg: {
    name: 'Hammer LMG', short: 'HAMMER', price: 8000, ammoBase: 3500, sound: 'lmg', auto: true,
    damage: 44, headMult: 2.0, rpm: 720, mag: 100, reserve: 400, reload: 4.2,
    hipSpread: 0.065, adsSpread: 0.007, recoil: 0.013, pellets: 1, range: 60, pen: 1, move: 0.85, adsTime: 0.32,
    hip: [0.18, -0.17, -0.44], eye: 0.32,
    slots: { optic: ['iron', 'reddot', 'holo', 'acog'], muzzle: ['none', 'suppressor', 'comp'], barrel: ['std', 'long'], under: ['none', 'vgrip', 'laser'], mag: ['std', 'drum', 'fast'], ammo: ALL_AMMO },
  },
  gl: {
    name: 'Thumper Launcher', short: 'THUMPER', price: 9500, ammoBase: 4200, sound: 'gl', auto: false, projectile: true,
    damage: 280, headMult: 1, rpm: 110, mag: 6, reserve: 30, reload: 3.2, radius: 5.5,
    hipSpread: 0.012, adsSpread: 0.004, recoil: 0.06, pellets: 1, range: 100, pen: 0, move: 0.9, adsTime: 0.25,
    hip: [0.17, -0.17, -0.42], eye: 0.32,
    slots: { optic: ['iron', 'reddot', 'holo'], muzzle: ['none'], barrel: ['std'], under: ['none', 'laser'], mag: ['std', 'ext', 'fast'], ammo: ['fmj'] },
  },
  magnum: {
    name: 'Warden .44', short: 'WARDEN', price: 3200, ammoBase: 2200, sound: 'magnum', auto: false, revolver: true,
    damage: 150, headMult: 2.6, rpm: 150, mag: 6, reserve: 60, reload: 2.3,
    hipSpread: 0.03, adsSpread: 0.002, recoil: 0.08, pellets: 1, range: 55, pen: 2, move: 1.02, adsTime: 0.17,
    hip: [0.15, -0.15, -0.4], eye: 0.36,
    slots: { optic: ['iron', 'reddot', 'acog'], muzzle: ['none', 'comp'], barrel: ['std', 'long'], under: ['none', 'laser'], mag: ['std', 'fast'], ammo: ALL_AMMO },
  },
  bow: {
    name: 'Nightfall Bow', short: 'BOW', price: 4800, ammoBase: 2200, sound: 'bow', auto: false, bow: true, defaultAmmo: 'broad',
    damage: 180, headMult: 2.5, rpm: 600, mag: 1, reserve: 40, reload: 0.5,
    hipSpread: 0.03, adsSpread: 0.0, recoil: 0.012, pellets: 1, range: 90, pen: 1, move: 1.0, adsTime: 0.2,
    hip: [0.08, -0.1, -0.46], eye: 0.6,
    slots: { optic: ['iron'], muzzle: ['none'], barrel: ['std'], under: ['none'], mag: ['std'], ammo: ['broad', 'fire', 'bomb'] },
  },
  tesla: {
    name: 'Stormcaller Arc Gun', short: 'STORM', price: 11000, ammoBase: 6000, sound: 'tesla', auto: true, tesla: true,
    damage: 80, headMult: 1.2, rpm: 230, mag: 24, reserve: 144, reload: 2.4, chains: 4, chainRange: 8,
    hipSpread: 0.0, adsSpread: 0.0, recoil: 0.012, pellets: 1, range: 24, pen: 0, move: 0.95, adsTime: 0.22,
    hip: [0.17, -0.16, -0.42], eye: 0.32,
    slots: { optic: ['iron'], muzzle: ['none'], barrel: ['std'], under: ['none'], mag: ['std', 'ext', 'fast'], ammo: ['fmj'] },
  },
};

export const WEAPON_ORDER = ['pistol', 'magnum', 'smg', 'shotgun', 'rifle', 'bow', 'sniper', 'lmg', 'gl', 'tesla'];
/** Number key for each weapon slot (1-9, then 0). */
export const slotKey = (i) => (i === 9 ? '0' : String(i + 1));

/** Permanent upgrades. Each can be bought several times (up to max); the price grows with every level. */
export const PERKS = {
  tough: { name: 'Thick Skin', price: 2500, max: 5, desc: '+50 max health per level.' },
  hands: { name: 'Quick Hands', price: 2000, max: 3, desc: 'Per level: reload 18% faster, aim 12% faster.' },
  feet: { name: 'Fleet Foot', price: 1500, max: 3, desc: '+10% movement speed per level.' },
  eye: { name: 'Deadeye', price: 3000, max: 3, desc: '+35% headshot damage per level.' },
  scavenger: { name: 'Scavenger', price: 4000, max: 3, desc: 'Per level: +60% power-up drops, and they stay 8 s longer.' },
  vampire: { name: 'Vampire Rounds', price: 5000, max: 3, desc: 'Per level: every kill heals 3 HP, headshot kills 7 HP.' },
  cryo: { name: 'Cryo Rounds', price: 5500, max: 3, desc: 'Hits chill zombies (-25% speed). Each level adds 0.7 s of chill.' },
  crit: { name: 'Lucky Shot', price: 6000, max: 4, desc: '+8% chance per level for a hit to deal triple damage.' },
  ricochet: { name: 'Ricochet Rounds', price: 7500, max: 3, desc: 'Bullets that hit a zombie bounce to another one for 50% damage. One extra bounce per level.' },
  doubletap: { name: 'Double Tap', price: 8000, max: 3, desc: '+20% fire rate per level on every weapon. Bows draw faster.' },
  chain: { name: 'Chain Reaction', price: 9000, max: 3, desc: '+12% chance per level that a killed zombie explodes and hurts the ones around it.' },
};

/** Current level of a perk (0 = not owned). */
export const perkLevel = (perks, id) => perks[id] | 0;
/** Price of the next level of a perk. */
export const perkPrice = (id, level) => Math.round((PERKS[id].price * Math.pow(1.75, level)) / 50) * 50;

export function defaultLoadout(id) {
  const w = WEAPONS[id];
  return { optic: w.defaultOptic || 'iron', muzzle: 'none', barrel: 'std', under: 'none', mag: 'std', ammo: w.defaultAmmo || 'fmj' };
}

/** Final stats for a weapon with attachments and perks. */
export function computeStats(id, loadout, perks = {}, mastery = null) {
  const w = WEAPONS[id];
  const s = {
    id, name: w.name, sound: w.sound, auto: w.auto, pellets: w.pellets, shellReload: !!w.shellReload, pump: !!w.pump, bolt: !!w.bolt, projectile: !!w.projectile,
    bow: !!w.bow, tesla: !!w.tesla, revolver: !!w.revolver, chains: w.chains || 0, chainRange: w.chainRange || 0, drawTime: 0.7,
    damage: w.damage, headMult: w.headMult, rpm: w.rpm, mag: w.mag, reserve: w.reserve, reload: w.reload,
    hipSpread: w.hipSpread, adsSpread: w.adsSpread, recoil: w.recoil, range: w.range, pen: w.pen, move: w.move, adsTime: w.adsTime,
    pelletSpread: 1, radius: w.radius || 0, zoom: 1.3, overlay: null, suppressed: false, burn: false, explosive: false, tracer: 0xffd27a, laser: false,
  };
  for (const slot of SLOTS) {
    const a = ATTACHMENTS[slot][loadout[slot]];
    if (!a) continue;
    const m = a.mods || {};
    if (m.damage) s.damage *= m.damage;
    if (m.range) s.range *= m.range;
    if (m.recoil) s.recoil *= m.recoil;
    if (m.spread) { s.hipSpread *= m.spread; s.adsSpread *= m.spread; }
    if (m.hipSpread) s.hipSpread *= m.hipSpread;
    if (m.adsTime) s.adsTime *= m.adsTime;
    if (m.move) s.move *= m.move;
    if (m.mag) s.mag = Math.round(s.mag * m.mag);
    if (m.reload) s.reload *= m.reload;
    if (m.pellet) s.pelletSpread *= m.pellet;
    if (a.zoom) s.zoom = a.zoom;
    if (a.overlay) s.overlay = a.overlay;
    if (a.suppressed) s.suppressed = true;
    if (a.burn) s.burn = true;
    if (a.explosive) s.explosive = true;
    if (a.tracer) s.tracer = a.tracer;
    if (a.pen) s.pen += a.pen;
    if (a.noPen) s.pen = 0;
  }
  if (loadout.under === 'laser') s.laser = true;
  if (id === 'shotgun') { s.hipSpread *= s.pelletSpread; s.adsSpread *= s.pelletSpread; }
  const L = (k) => perks[k] | 0;
  if (L('hands')) { s.reload *= Math.pow(0.82, L('hands')); s.adsTime *= Math.pow(0.88, L('hands')); }
  if (L('eye')) s.headMult *= 1 + 0.35 * L('eye');
  if (L('doubletap')) { const k = 1 + 0.2 * L('doubletap'); s.rpm = Math.round(s.rpm * k); s.drawTime /= k; }
  if (mastery) { s.damage *= mastery.damage; s.reload *= mastery.reload; }
  s.reserve = Math.max(s.reserve, s.mag * 4);
  return s;
}

/** Ammo refill price for a weapon. */
export function ammoPrice(id) {
  const W = WEAPONS[id];
  return Math.max(150, Math.round(((W.ammoBase ?? W.price) * 0.18) / 50) * 50);
}
