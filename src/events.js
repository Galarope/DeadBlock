import { pick } from './util.js';

// Random wave modifiers, rolled when a wave starts. Multipliers stack when two are active.
export const WAVE_MODS = {
  thick: { name: 'THICK HIDES', desc: 'Zombies have +20% health', hp: 1.2 },
  swift: { name: 'ADRENALINE', desc: 'Zombies move 15% faster', speed: 1.15 },
  horde: { name: 'HORDE', desc: '+20% zombies this wave', count: 1.2 },
  sprint: { name: 'SPRINT NIGHT', desc: 'Far more runners', runners: 2.5, minWave: 2 },
  gas: { name: 'GAS LEAK', desc: 'Bloaters everywhere', bloaters: 3, minWave: 3 },
  heavy: { name: 'HEAVY HITTERS', desc: 'More brutes, +15% zombie damage', brutes: 2.2, dmg: 1.15, minWave: 4 },
  frenzy: { name: 'FRENZY', desc: 'Zombies attack 30% faster', attack: 1.3 },
  fog: { name: 'PEA SOUP', desc: 'Thick fog rolls in · +25% cash', fog: 2.1, cash: 1.25 },
  bloodmoon: { name: 'BLOOD MOON', desc: '+25% health, +10% speed · double cash', hp: 1.25, speed: 1.1, cash: 2, red: true, minWave: 5 },
  fragile: { name: 'FRAGILE DEAD', desc: '-25% health but +40% zombies', hp: 0.75, count: 1.4 },
  gold: { name: 'GOLD RUSH', desc: '+50% cash from kills', cash: 1.5, good: true },
  supply: { name: 'SUPPLY RUN', desc: 'Power-ups drop 3x more often', drops: 3, good: true },
};

// Events that pop up in the middle of a wave.
export const LIVE_EVENTS = {
  cashrush: { name: 'CASH RUSH', desc: 'Double cash for 20 s', dur: 20, good: true },
  bloodlust: { name: 'BLOODLUST', desc: 'Zombies are 30% faster for 15 s', dur: 15 },
  airdrop: { name: 'SUPPLY DROP', desc: 'A supply crate landed nearby', good: true },
  oneshot: { name: 'ONE SHOT', desc: 'Every hit kills for 8 s', dur: 8, good: true },
  ambush: { name: 'AMBUSH', desc: 'A pack bursts out nearby!' },
};

const KEYS = ['hp', 'speed', 'count', 'cash', 'dmg', 'attack', 'drops', 'runners', 'bloaters', 'brutes', 'fog'];

export function noMods() {
  const m = { list: [], red: false };
  for (const k of KEYS) m[k] = 1;
  return m;
}

/** Roll the modifiers for wave n (none on the first wave). */
export function rollMods(n) {
  const m = noMods();
  if (n < 2) return m;
  const pool = Object.keys(WAVE_MODS).filter((k) => (WAVE_MODS[k].minWave || 0) <= n);
  const chance = Math.min(0.75, 0.3 + n * 0.04);
  if (Math.random() < chance) m.list.push(pick(pool));
  if (n >= 7 && m.list.length && Math.random() < 0.35) {
    const rest = pool.filter((k) => k !== m.list[0] && !(WAVE_MODS[k].good && WAVE_MODS[m.list[0]].good));
    if (rest.length) m.list.push(pick(rest));
  }
  for (const id of m.list) {
    const M = WAVE_MODS[id];
    for (const k of KEYS) if (M[k]) m[k] *= M[k];
    if (M.red) m.red = true;
  }
  return m;
}

/** Rebuild the modifiers from their ids (co-op clients get the host's roll). */
export function modsFrom(list) {
  const m = noMods();
  for (const id of list || []) {
    const M = WAVE_MODS[id];
    if (!M) continue;
    m.list.push(id);
    for (const k of KEYS) if (M[k]) m[k] *= M[k];
    if (M.red) m.red = true;
  }
  return m;
}
