// The solo run in progress, saved between waves (localStorage). One run at a time.
const KEY = 'deadblock.run.v1';

/** The saved run, or null. */
export function loadRun() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) || 'null');
    return r && r.v === 1 && r.wave > 0 && r.map && r.weapons ? r : null;
  } catch (e) {
    return null;
  }
}

export function storeRun(run) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, ...run }));
  } catch (e) {
    /* storage full or blocked: play on without a save */
  }
}

/** Forget the saved run, only if it is this one (dying in a new game keeps an older save). */
export function clearRun(id) {
  const r = loadRun();
  if (!r || r.id !== id) return;
  try {
    localStorage.removeItem(KEY);
  } catch (e) {
    /* ignore */
  }
}
