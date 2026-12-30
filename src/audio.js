import { settings } from './settings.js';
import { rand } from './util.js';
import { Music } from './music.js';

// Sound effects are recordings from free libraries (see CREDITS.md), cut and layered into public/sounds.
// The files are already balanced against each other by perceived loudness, so volumes here stay close to 1.
// bank.json lists how many variants each sound has: name_1.ogg, name_2.ogg...
const BASE = import.meta.env.BASE_URL;
const BANK = {};

/** Fetch and decode every effect once, at load time (AudioBuffers work in any context). */
export async function loadSounds(onProgress) {
  const counts = await fetch(BASE + 'sounds/bank.json').then((r) => r.json());
  const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Off) return;
  const dec = new Off(2, 1, 44100);
  const jobs = Object.entries(counts).flatMap(([name, n]) => Array.from({ length: n }, (_, i) => [name, i]));
  let done = 0;
  await Promise.all(jobs.map(async ([name, i]) => {
    try {
      const res = await fetch(`${BASE}sounds/${name}_${i + 1}.ogg`);
      const buf = await dec.decodeAudioData(await res.arrayBuffer());
      (BANK[name] ||= [])[i] = buf;
    } catch (e) {
      console.warn('sound missing', name, i + 1, e);
    }
    onProgress?.(++done / jobs.length);
  }));
}

/** Weapons with their own recordings (shot_<id>): [volume, pitch of the suppressed shot]. */
const SHOT = { pistol: [0.8, 1.1], smg: [0.78, 1.2], rifle: [0.88, 1], shotgun: [1.15, 0.8], sniper: [1.2, 0.78], lmg: [0.9, 0.92], magnum: [1.1, 0.86], gl: [1.05, 0.75] };

/**
 * Voice budget. Every sound claims a slot in its category before it builds any node, so a
 * firefight can't pile up hundreds of live nodes and overload the audio thread (crackles, dropouts).
 * max: concurrent voices · gap: min seconds between two starts (collapses shotgun pellets etc.)
 * steal: cut the oldest voice instead of dropping the new one · low: dropped first when the mix is crowded
 */
const VOICES = {
  shot: { max: 10, steal: true },
  rshot: { max: 8, steal: true },
  boom: { max: 4, gap: 0.04, steal: true },
  hit: { max: 4, gap: 0.035 },
  kill: { max: 3, gap: 0.05 },
  melee: { max: 3, gap: 0.04 },
  zap: { max: 3, gap: 0.06 },
  big: { max: 3 },
  impact: { max: 4, gap: 0.04, low: true },
  gore: { max: 3, gap: 0.06, low: true },
  zombie: { max: 6, gap: 0.05, low: true },
  misc: { max: 6, gap: 0.03, low: true },
};
const BUSY = 36; // live voices above which 'low' sounds are skipped

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.voices = {};
    this.last = {};
  }

  init() {
    if (this.ctx) {
      this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    // 'balanced' gives the audio thread a slightly bigger buffer: far fewer underruns for a few ms of latency
    let c;
    try { c = new AC({ latencyHint: 'balanced' }); } catch { c = new AC(); }
    this.ctx = c;
    // the OS can suspend/interrupt the context (device change, focus): try to come back on our own
    c.onstatechange = () => { if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); };
    this.master = c.createGain();
    this.master.gain.value = settings.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.006;
    comp.release.value = 0.16;
    // the compressor adds automatic make-up gain, so a dense mix can exceed 0 dBFS and hard-clip:
    // finish with a soft clipper (input halved, curve maps [-2, 2] smoothly onto [-1, 1])
    const pre = c.createGain();
    pre.gain.value = 0.5;
    const clip = c.createWaveShaper();
    const n = 2048, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * 2, a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < 0.8 ? a : 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
    }
    clip.curve = curve;
    this.master.connect(comp).connect(pre).connect(clip).connect(c.destination);

    // effects and music get their own volume; both feed the master
    this.fx = c.createGain();
    this.fx.gain.value = settings.sfxVolume;
    this.fx.connect(this.master);
    this.sfx = c.createGain();
    this.sfx.connect(this.fx);

    this.reverb = c.createConvolver();
    this.reverb.buffer = this.makeImpulse(2.4, 2.8);
    const rg = c.createGain();
    rg.gain.value = 0.45;
    this.reverb.connect(rg).connect(this.fx);

    this.startAmbience();
    try {
      this.music = new Music(this);
    } catch (e) {
      console.warn('music disabled', e);
    }
  }

  setSfxVolume(v) {
    if (this.fx) this.fx.gain.value = v;
  }

  updateMusic(dt, mood) {
    if (this.music) this.music.update(dt, mood, settings.musicVolume);
  }

  get ok() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  setVolume(v) {
    if (this.master) this.master.gain.value = v;
  }

  makeImpulse(dur, decay) {
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        // sparse early reflections + diffuse tail
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (i < 2000 ? 0.2 : 1);
      }
    }
    return buf;
  }

  updateListener(cam) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const p = cam.position;
    const f = cam.getWorldDirection(this._fwd || (this._fwd = cam.position.clone()));
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setTargetAtTime(p.x, t, 0.02);
      l.positionY.setTargetAtTime(p.y, t, 0.02);
      l.positionZ.setTargetAtTime(p.z, t, 0.02);
      l.forwardX.setTargetAtTime(f.x, t, 0.02);
      l.forwardY.setTargetAtTime(f.y, t, 0.02);
      l.forwardZ.setTargetAtTime(f.z, t, 0.02);
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
  }

  /** Claim a voice slot (see VOICES). Returns the voice record, or null if the sound should be skipped. */
  claim(cat, dur) {
    const now = this.ctx.currentTime, rule = VOICES[cat];
    let live = 0;
    for (const k in this.voices) {
      const v = this.voices[k];
      if (v.list.length) v.list = v.list.filter((x) => x.end > now);
      live += v.list.length;
    }
    const v = (this.voices[cat] ||= { list: [], last: -1 });
    if (rule.gap && now - v.last < rule.gap) return null;
    if (rule.low && live >= BUSY) return null;
    if (v.list.length >= rule.max) {
      if (!rule.steal) return null;
      this.release(v.list.shift(), now);
    }
    const voice = { end: now + dur, src: null, g: null };
    v.list.push(voice);
    v.last = now;
    return voice;
  }

  /** Fade a stolen voice out fast (no click) and stop its source. */
  release(voice, now) {
    if (!voice.src || !voice.g) return;
    try {
      voice.g.gain.cancelScheduledValues(now);
      voice.g.gain.setTargetAtTime(0, now, 0.012);
      voice.src.stop(now + 0.07);
    } catch { /* already stopped */ }
  }

  /** Output chain: gain -> (panner) -> sfx (+ optional reverb send). */
  out(vol, pos = null, reverb = 0) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.value = vol;
    let tail = g;
    if (pos) {
      const p = c.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = 4;
      p.maxDistance = 120;
      p.rolloffFactor = 1.3;
      if (p.positionX) {
        p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
      } else p.setPosition(pos.x, pos.y, pos.z);
      g.connect(p);
      tail = p;
    }
    tail.connect(this.sfx);
    if (reverb > 0) {
      const s = c.createGain();
      s.gain.value = reverb;
      tail.connect(s).connect(this.reverb);
    }
    return g;
  }

  /** A variant of a sound, never the same one twice in a row. */
  pickBuffer(name) {
    const list = BANK[name];
    if (!list?.length) return null;
    let i = list.length > 1 ? Math.floor(Math.random() * (list.length - 1)) : 0;
    if (list.length > 1 && i >= (this.last[name] ?? -1)) i++;
    this.last[name] = i % list.length;
    return list[this.last[name]] || null;
  }

  /**
   * Play one sound. vol, rate (pitch), t (start time), dur (cut short), pos (3D), reverb (send),
   * lowpass (Hz), dest (an existing node instead of a new output chain). Returns {src, g} or null.
   */
  play(name, { vol = 1, rate = 1, t = 0, dur = null, pos = null, reverb = 0, lowpass = 0, dest = null } = {}) {
    const buf = this.pickBuffer(name);
    if (!buf) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = vol;
    let head = src;
    if (lowpass) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpass;
      head.connect(f);
      head = f;
    }
    head.connect(g);
    g.connect(dest || this.out(1, pos, reverb));
    const at = Math.max(c.currentTime, t);
    src.start(at);
    if (dur && dur < buf.duration / rate) {
      g.gain.setValueAtTime(vol, at + dur * 0.6);
      g.gain.linearRampToValueAtTime(0, at + dur);
      src.stop(at + dur + 0.01);
    }
    return { src, g };
  }

  /** play() under a voice slot of category cat (dropped if the category is full and can't steal). */
  voice(cat, name, opts = {}) {
    const list = BANK[name];
    if (!this.ok || !list?.length) return null;
    const v = this.claim(cat, list[0].duration / (opts.rate || 1));
    if (!v) return null;
    const s = this.play(name, opts);
    if (s) { v.src = s.src; v.g = s.g; }
    return s;
  }

  // ---------------------------------------------------------------- weapons
  shot(kind, suppressed = false, pos = null) {
    if (!this.ok) return;
    if (kind === 'tesla') return this.zap(pos, 1, pos ? 'rshot' : 'shot');
    const id = SHOT[kind] ? kind : 'rifle';
    const cat = pos ? 'rshot' : 'shot';
    const [level, low] = SHOT[id], vol = level * rand(0.95, 1.05);
    if (suppressed) this.voice(cat, 'shot_sup', { vol, pos, rate: low * rand(0.97, 1.03), reverb: 0.05 });
    else this.voice(cat, 'shot_' + id, { vol, pos, rate: rand(0.97, 1.03), reverb: 0.1 });
    // the empty case hits the ground a moment later
    if (!pos && !['shotgun', 'gl', 'magnum'].includes(id)) this.voice('misc', 'casing', { t: this.ctx.currentTime + rand(0.4, 0.55), vol: 0.6, rate: rand(0.94, 1.06) });
  }

  /** Sentry turret burst (positional). */
  turret(pos) {
    this.voice('rshot', 'shot_smg', { vol: 0.6, pos, rate: rand(1.12, 1.22), reverb: 0.15 });
  }

  dryFire() {
    if (this.ok) this.play('dry');
  }

  click(pitch = 1, vol = 0.35, delay = 0) {
    if (this.ok) this.play('metal', { t: this.ctx.currentTime + delay, rate: pitch, vol: vol * 1.5 });
  }

  /** Steel parts meeting. */
  metal(t, pitch = 1, vol = 0.5) { this.play('metal', { t, rate: pitch, vol: vol * 1.5 }); }

  /** Something sliding: a magazine in its well, a charging handle. */
  slide(t, dur, vol = 0.35) { this.play('slide', { t, vol: vol * 2.5, dur: Math.max(dur, 0.12) * 2 }); }

  /** Low thud: a magazine landing or a palm slap. */
  thud(t, vol = 0.4, freq = 140, pos = null) { this.play('thud', { t, vol: vol * 1.8, pos, rate: Math.max(0.6, Math.min(1.6, freq / 160)) }); }

  tinkle(t, vol = 0.12) { this.play('casing', { t, vol: vol * 5, rate: rand(1, 1.3) }); }

  /** One of the player's own footsteps. */
  step(loud = 1) {
    if (this.ok) this.play('step', { vol: loud, rate: rand(0.92, 1.08) });
  }

  /** The player sliding across the ground. */
  skid() {
    if (!this.ok) return;
    this.play('skid');
    this.thud(this.ctx.currentTime, 0.2, 90);
  }

  /** Reload sequences timed to the viewmodel animation (fractions of the duration). */
  reload(duration, kind = 'mag') {
    if (!this.ok) return;
    const t = this.ctx.currentTime, D = duration;
    if (kind === 'bow') {
      this.slide(t + 0.05, 0.12, 0.2);
      this.thud(t + D * 0.75, 0.2, 260);
      this.metal(t + D * 0.8, 0.6, 0.2);
      return;
    }
    if (kind === 'revolver') {
      this.metal(t + D * 0.1, 0.8, 0.5);                       // crane latch
      this.slide(t + D * 0.12, 0.08, 0.25);
      for (let k = 0; k < 6; k++) this.tinkle(t + D * 0.3 + k * 0.035 + rand(0, 0.02));
      this.play('shell_in', { t: t + D * 0.5, vol: 0.9, rate: 1.1 }); // speed loader in
      this.metal(t + D * 0.63, 0.7, 0.55);
      this.metal(t + D * 0.82, 0.55, 0.75);                    // swing shut
      this.thud(t + D * 0.82, 0.3, 160);
      return;
    }
    if (kind === 'drum') {
      this.metal(t + D * 0.08, 0.7, 0.5);
      for (let k = 0; k < 6; k++) this.play('shell_in', { t: t + D * (0.25 + k * 0.08), vol: 0.7, rate: 1.1 });
      this.metal(t + D * 0.85, 0.6, 0.7);
      return;
    }
    // box magazine: release and drop, insert, rack
    this.play('mag_out', { t: t + D * 0.11 });
    this.thud(t + D * 0.36, 0.12, 110);
    this.play('mag_in', { t: t + D * 0.5 });
    this.thud(t + D * 0.565, 0.25, 180);
    if (kind === 'tesla') {
      this.play('zap', { t: t + D * 0.66, vol: 0.3, rate: 0.8 });
      this.metal(t + D * 0.78, 1.4, 0.35);
      return;
    }
    this.play('rack', { t: t + D * 0.72 });
  }

  shellInsert() {
    if (this.ok) this.play('shell_in', { rate: rand(0.95, 1.05) });
  }

  bowDraw(time) {
    if (this.ok) this.play('bow_draw', { dur: time });
  }

  bowRelease(power = 1) {
    if (this.ok) this.play('bow_release', { vol: 0.65 + 0.35 * power, rate: rand(0.95, 1.05), reverb: 0.1 });
  }

  arrowHit(pos, flesh = true) {
    this.voice('misc', flesh ? 'hit_body' : 'arrow_hit', { pos, rate: rand(0.95, 1.1) });
  }

  /** Electric arc. */
  zap(pos = null, vol = 1, cat = 'zap') {
    this.voice(cat, 'zap', { vol: 0.9 * vol, pos, rate: rand(0.94, 1.08), reverb: 0.15 });
  }

  pump(delay = 0) {
    if (this.ok) this.play('pump', { t: this.ctx.currentTime + delay });
  }

  // ---------------------------------------------------------------- impacts
  hit(head) {
    this.voice('hit', head ? 'hit_head' : 'hit_body', { rate: rand(0.94, 1.08) });
  }

  killConfirm() {
    this.voice('kill', 'kill');
  }

  impact(pos, metal = false) {
    this.voice('impact', metal ? 'impact_metal' : 'impact_stone', { pos, rate: rand(0.92, 1.15) });
  }

  explosion(pos, big = 1) {
    const small = big < 0.6;
    if (!this.voice('boom', small ? 'boom_small' : 'boom', { vol: 1.4 * Math.max(small ? big * 1.6 : big, 0.7), pos, rate: rand(0.94, 1.04), reverb: 0.2 })) return;
    // debris rattling down
    this.play('debris', { t: this.ctx.currentTime + 0.25, vol: Math.min(1, big), pos });
  }

  /** Rifle butt connecting with a body. */
  meleeHit(pos) {
    this.voice('melee', 'melee', { vol: 0.9, pos, rate: rand(0.94, 1.05), reverb: 0.05 });
  }

  whoosh() {
    if (this.ok) this.play('whoosh', { rate: rand(0.9, 1.1) });
  }

  bounce(pos) {
    this.voice('misc', 'bounce', { pos, rate: rand(0.9, 1.15) });
  }

  // ---------------------------------------------------------------- zombies
  groan(pos, pitch = 1, len = 1) {
    this.voice('zombie', 'groan', { vol: rand(0.75, 1), pos, rate: Math.min(1.35, Math.max(0.7, pitch * rand(0.92, 1.08) / Math.sqrt(len))), reverb: 0.15 });
  }

  scream(pos) {
    this.voice('big', 'scream', { vol: 2.4, pos, rate: rand(0.95, 1.05), reverb: 0.3 });
  }

  /** Spitter hawking up a glob of acid. */
  spit(pos) {
    this.voice('misc', 'spit', { pos, rate: rand(0.92, 1.05), reverb: 0.1 });
  }

  /** Acid splashing and sizzling. */
  splat(pos, big = 1) {
    this.voice('misc', 'splat', { vol: big, pos, reverb: 0.1 });
  }

  /** Big boss roar (charge telegraph / summon). */
  roar(pos, pitch = 0.5) {
    this.voice('big', 'roar', { vol: 1.8, pos, rate: 0.6 + pitch * 0.7, reverb: 0.25 });
  }

  zombieAttack(pos, pitch = 1) {
    this.voice('zombie', 'attack', { vol: 1.5, pos, rate: Math.min(1.35, Math.max(0.7, pitch * rand(0.93, 1.07))) });
  }

  zombieDie(pos, pitch = 1) {
    this.voice('zombie', 'die', { pos, rate: Math.min(1.3, Math.max(0.7, pitch * rand(0.9, 1.04))), reverb: 0.1 });
  }

  gore(pos) {
    this.voice('gore', 'gore', { pos, rate: rand(0.9, 1.1) });
  }

  // ---------------------------------------------------------------- player / ui
  hurt() {
    if (this.ok) this.play('hurt', { vol: 0.9, rate: rand(0.95, 1.03) });
  }

  heartbeat() {
    if (this.ok) this.play('heartbeat');
  }

  pickup() {
    if (this.ok) this.play('pickup');
  }

  buy() {
    if (this.ok) this.play('buy');
  }

  error() {
    if (this.ok) this.play('error');
  }

  uiClick() {
    if (this.ok) this.play('ui');
  }

  waveStart() {
    if (this.ok) this.play('wave_start', { vol: 0.8 });
  }

  eventCue(good) {
    if (this.ok) this.play(good ? 'event_good' : 'event_bad', { vol: 0.85, reverb: 0.1 });
  }

  waveClear() {
    if (this.ok) this.play('wave_clear', { vol: 0.8 });
  }

  /** A looping bed of sound going into dest. */
  loop(name, dest, vol) {
    const buf = BANK[name]?.[0];
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(g).connect(dest);
    src.start(0, Math.random() * buf.duration);
  }

  /** Distant thunder rolling in after a lightning flash. */
  thunder(delay = 1) {
    if (this.ok) this.play('thunder', { t: this.ctx.currentTime + delay, vol: 0.8, rate: rand(0.88, 1.04), reverb: 0.15 });
  }

  /** Wind over the empty streets. */
  startAmbience() {
    this.loop('wind', this.fx, 0.7);
  }
}
