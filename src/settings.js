const KEY = 'deadblock.settings.v1';

const defaults = {
  sensitivity: 1.0,
  fov: 78,
  volume: 0.8,
  musicVolume: 0.6,
  sfxVolume: 1,
  quality: 'high', // low | medium | high
  crossSize: 1, // crosshair scale
  crossStyle: 'cross', // cross | crossdot | dot | circle
  crossColor: '#ffffff',
  map: 'city', // city | docks
  name: '', // co-op name
  showFps: true,
  fullscreen: true, // fullscreen in play, so the browser's shortcuts (Ctrl+W...) can be blocked
};

let stored = {};
try {
  stored = JSON.parse(localStorage.getItem(KEY) || '{}');
} catch (e) {
  stored = {};
}

export const settings = Object.assign({}, defaults, stored);
delete settings.retro; // the retro and cartoon styles are gone

export function saveSettings() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch (e) {
    /* ignore */
  }
}

const BEST_KEY = 'deadblock.best.v1';
export function loadBest() {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY) || '{"wave":0,"score":0,"kills":0}');
  } catch (e) {
    return { wave: 0, score: 0, kills: 0 };
  }
}
export function saveBest(b) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(b));
  } catch (e) {
    /* ignore */
  }
}

/** Apply the crosshair settings (size, style, color) to a .xhair element. */
export function applyCrosshair(el, gap) {
  const k = settings.crossSize;
  el.dataset.style = settings.crossStyle;
  el.style.setProperty('--len', (11 * k).toFixed(1) + 'px');
  el.style.setProperty('--th', Math.max(1, Math.round(2 * Math.min(1.25, k + 0.15))) + 'px');
  el.style.setProperty('--cc', settings.crossColor);
  if (gap !== undefined) el.style.setProperty('--gap', gap.toFixed(1) + 'px');
}

// ---------------------------------------------------------------- key bindings
/** Rebindable actions: [id, label, primary, secondary]. Mouse buttons are 'Mouse0' (left) .. 'Mouse4'. */
export const ACTIONS = [
  ['forward', 'Move forward', 'KeyW', 'ArrowUp'],
  ['back', 'Move back', 'KeyS', 'ArrowDown'],
  ['left', 'Strafe left', 'KeyA', 'ArrowLeft'],
  ['right', 'Strafe right', 'KeyD', 'ArrowRight'],
  ['jump', 'Jump', 'Space', ''],
  ['sprint', 'Sprint', 'ShiftLeft', 'ShiftRight'],
  ['crouch', 'Crouch / slide', 'KeyC', 'ControlLeft'],
  ['fire', 'Fire', 'Mouse0', ''],
  ['aim', 'Aim / scope', 'Mouse2', ''],
  ['reload', 'Reload', 'KeyR', ''],
  ['melee', 'Melee bash', 'KeyV', ''],
  ['grenade', 'Throw grenade', 'KeyG', ''],
  ['leanLeft', 'Lean left', 'KeyQ', ''],
  ['leanRight', 'Lean right', 'KeyE', ''],
  ['lastWeapon', 'Last weapon', 'KeyX', ''],
  ['trap', 'Place trap (hold)', 'KeyT', ''],
  ['trapSwitch', 'Switch trap', 'KeyY', ''],
  ['armory', 'Armory', 'KeyB', 'Tab'],
  ['nextWave', 'Start next wave', 'Enter', ''],
];
const DEFAULT_KEYS = Object.fromEntries(ACTIONS.map(([id, , a, b]) => [id, [a, b]]));
// "Last weapon" moved from Q to X when Q/E became lean: move it too if it was never rebound
if (stored.keys && Array.isArray(stored.keys.lastWeapon) && stored.keys.lastWeapon.join() === 'KeyQ,') stored.keys.lastWeapon = ['KeyX', ''];
settings.keys = Object.fromEntries(ACTIONS.map(([id]) => {
  const s = stored.keys && stored.keys[id];
  return [id, Array.isArray(s) && s.length === 2 ? [...s] : [...DEFAULT_KEYS[id]]];
}));
// an action added since the bindings were saved doesn't take a key the player already uses elsewhere
if (stored.keys) {
  const used = new Set(ACTIONS.filter(([id]) => stored.keys[id]).flatMap(([id]) => settings.keys[id]).filter(Boolean));
  for (const [id] of ACTIONS) if (!stored.keys[id]) settings.keys[id] = settings.keys[id].map((c) => (used.has(c) ? '' : c));
}

export function resetKeys() {
  for (const [id] of ACTIONS) settings.keys[id] = [...DEFAULT_KEYS[id]];
  saveSettings();
}

/** Bind a code to an action slot; the code is taken away from any other action using it. */
export function bindKey(action, slot, code) {
  for (const [id] of ACTIONS) {
    const k = settings.keys[id];
    for (let i = 0; i < 2; i++) if (code && k[i] === code && !(id === action && i === slot)) k[i] = '';
  }
  settings.keys[action][slot] = code;
  saveSettings();
}

export const isBound = (action, code) => !!code && settings.keys[action].includes(code);

// ---------------------------------------------------------------- keyboard layout
// Bindings are physical keys ('KeyW' is the key left of E, printed Z on a French keyboard), which is what
// movement needs; labels show what is printed on the player's own keyboard. Chromium tells the layout,
// elsewhere a French browser means AZERTY until the keys pressed say otherwise.
const printed = {};
const AZERTY = {
  KeyQ: 'A', KeyW: 'Z', KeyA: 'Q', KeyZ: 'W', KeyM: ',', Semicolon: 'M', Comma: ';', Period: ':', Slash: '!', Quote: 'Ù', Backslash: '*',
  BracketLeft: '^', BracketRight: '$', Minus: ')', Equal: '=', Backquote: '²', IntlBackslash: '<',
};
const layoutListeners = [];
/** Call fn whenever key labels may have changed. */
export const onLayoutChange = (fn) => layoutListeners.push(fn);

function setPrinted(map) {
  let changed = false;
  for (const [code, ch] of map) {
    const c = ch.length === 1 ? ch.toUpperCase() : '';
    if (!c.trim() || /^(Digit|Numpad)/.test(code) || printed[code] === c) continue;
    printed[code] = c;
    changed = true;
  }
  if (changed) for (const fn of layoutListeners) fn();
}

if (navigator.keyboard?.getLayoutMap) {
  const read = () => navigator.keyboard.getLayoutMap().then((m) => setPrinted(m), () => {});
  read();
  addEventListener('focus', read); // the layout can be switched while the game is open
} else {
  if (/^fr(-(FR|BE))?$/i.test(navigator.language || '')) setPrinted(Object.entries(AZERTY));
  addEventListener('keydown', (e) => {
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) setPrinted([[e.code, e.key]]);
  }, true);
}

const NAMES = {
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'L-Alt', AltRight: 'R-Alt',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace',
  CapsLock: 'Caps', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
};
export function keyLabel(code) {
  if (!code) return '—';
  if (printed[code]) return printed[code];
  if (NAMES[code]) return NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
/** Label of an action's main key, for UI hints. */
export const actKey = (action) => keyLabel(settings.keys[action][0] || settings.keys[action][1]);
