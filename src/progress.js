// Persistent player profile: weapon mastery & prestige, per-map records, lifetime stats (localStorage).
import { loadBest } from './settings.js';

const KEY = 'deadblock.profile.v1';
export const MAX_LEVEL = 10;
export const MAX_PRESTIGE = 5;
/** Total XP needed to reach level i + 1 (index 0 = level 1). One kill = 1 XP, headshot +0.5, boss +20. */
const LEVEL_XP = [0, 12, 30, 55, 90, 135, 190, 255, 330, 420];

function blank() {
  return {
    mastery: {},
    records: {},
    life: { kills: 0, headshots: 0, bosses: 0, limbs: 0, games: 0, waves: 0, time: 0, bestCombo: 0, cash: 0 },
  };
}

let profile = blank();
try {
  const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (raw) {
    profile = { ...blank(), ...raw, life: { ...blank().life, ...(raw.life || {}) } };
  } else {
    // first run with profiles: carry over the old global best as the City record
    const b = loadBest();
    if (b.wave) profile.records.city = { wave: b.wave, score: b.score, kills: b.kills };
  }
} catch (e) {
  profile = blank();
}

let dirty = false;
export function saveProfile(force = false) {
  dirty = true;
  if (!force) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
    dirty = false;
  } catch (e) {
    /* ignore */
  }
}
// flush pending changes every few seconds and when the page closes
setInterval(() => dirty && saveProfile(true), 4000);
addEventListener('beforeunload', () => dirty && saveProfile(true));

export const getProfile = () => profile;

// ---------------------------------------------------------------- weapon mastery
function entry(id) {
  return (profile.mastery[id] ||= { xp: 0, prestige: 0 });
}

export function masteryOf(id) {
  const e = entry(id);
  let level = 1;
  while (level < MAX_LEVEL && e.xp >= LEVEL_XP[level]) level++;
  const cur = LEVEL_XP[level - 1], next = level < MAX_LEVEL ? LEVEL_XP[level] : cur;
  return { level, xp: e.xp, prestige: e.prestige, cur, next, frac: level >= MAX_LEVEL ? 1 : (e.xp - cur) / (next - cur), max: level >= MAX_LEVEL };
}

/** Add XP to a weapon. Returns the new level when it went up, else 0. */
export function addWeaponXP(id, amount) {
  const before = masteryOf(id).level;
  const e = entry(id);
  e.xp = Math.min(LEVEL_XP[MAX_LEVEL - 1], e.xp + amount);
  saveProfile();
  const after = masteryOf(id).level;
  return after > before ? after : 0;
}

export function canPrestige(id) {
  const m = masteryOf(id);
  return m.max && m.prestige < MAX_PRESTIGE;
}

export function prestigeWeapon(id) {
  if (!canPrestige(id)) return false;
  const e = entry(id);
  e.prestige++;
  e.xp = 0;
  saveProfile(true);
  return true;
}

/** Stat multipliers earned with a weapon: +1.5% damage per level, and per prestige +4% damage and 4% faster reloads. */
export function masteryBonus(id) {
  const m = masteryOf(id);
  return { damage: 1 + 0.015 * (m.level - 1) + 0.04 * m.prestige, reload: Math.pow(0.96, m.prestige) };
}

/** HTML badge like "Lv 7 ★★". */
export function masteryBadge(id) {
  const m = masteryOf(id);
  return `<span class="mlv">Lv ${m.level}</span>${m.prestige ? `<span class="mstar p${m.prestige}">${'★'.repeat(m.prestige)}</span>` : ''}`;
}

// ---------------------------------------------------------------- records & lifetime stats
export function recordOf(map) {
  return profile.records[map] || { wave: 0, score: 0, kills: 0 };
}

/** Store a finished run. Returns { newBest } for that map. */
export function submitRun(map, run) {
  const r = recordOf(map);
  const newBest = run.wave > r.wave || (run.wave === r.wave && run.score > r.score);
  if (newBest) profile.records[map] = { wave: run.wave, score: run.score, kills: run.kills, date: Date.now() };
  const L = profile.life;
  L.games++;
  L.waves += Math.max(0, run.wave - 1);
  L.time += run.time || 0;
  L.cash += run.earned || 0;
  saveProfile(true);
  return { newBest, record: profile.records[map] || r };
}

/** Bump a lifetime counter (kills, headshots, bosses, limbs). */
export function lifeAdd(key, n = 1) {
  profile.life[key] = (profile.life[key] || 0) + n;
  saveProfile();
}

export function lifeMax(key, v) {
  if (v > (profile.life[key] || 0)) { profile.life[key] = v; saveProfile(); }
}
