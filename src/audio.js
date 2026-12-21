import { settings } from './settings.js';
import { rand } from './util.js';
import { Music } from './music.js';

// Procedural Web Audio sound effects: no audio files needed.
/**
 * Gunshot recipes for the offline synthesizer (see renderShot).
 * cut: muzzle-blast brightness (Hz) · len: blast body length (s) · boom: low-end pitch (Hz) · crack: supersonic snap
 * mech: action clack · tail: urban echo amount · drive: saturation · vol: playback gain
 */
const SHOT = {
  pistol: { cut: 5200, len: 0.11, boom: 150, crack: 0.75, mech: 0.3, mechT: 0.016, tail: 0.55, drive: 2.6, vol: 0.8 },
  smg: { cut: 5600, len: 0.085, boom: 170, crack: 0.55, mech: 0.35, mechT: 0.012, tail: 0.38, drive: 2.4, vol: 0.62 },
  rifle: { cut: 6800, len: 0.13, boom: 115, crack: 1.0, mech: 0.28, mechT: 0.018, tail: 0.65, drive: 3.2, vol: 0.8 },
  shotgun: { cut: 3200, len: 0.26, boom: 72, crack: 0.55, mech: 0, tail: 0.85, drive: 3.6, vol: 1.0 },
  sniper: { cut: 5200, len: 0.28, boom: 52, crack: 1.25, mech: 0, tail: 1.15, drive: 4.2, vol: 1.0 },
  lmg: { cut: 5800, len: 0.14, boom: 95, crack: 0.9, mech: 0.38, mechT: 0.02, tail: 0.6, drive: 3.0, vol: 0.78 },
  gl: { cut: 1300, len: 0.12, boom: 75, crack: 0.12, mech: 0.5, mechT: 0.03, tail: 0.45, drive: 1.6, vol: 0.75 },
  magnum: { cut: 4400, len: 0.24, boom: 62, crack: 1.15, mech: 0, tail: 0.95, drive: 4.2, vol: 1.0 },
  boom: { cut: 2600, len: 0.65, boom: 42, crack: 0.6, mech: 0, tail: 1.7, drive: 5, vol: 1.0 },
  boomSmall: { cut: 3400, len: 0.3, boom: 60, crack: 0.5, mech: 0, tail: 1.0, drive: 4, vol: 1.0 },
};

/**
 * Render a gunshot into stereo sample arrays. Layers, as in a real recording:
 * N-wave snap -> broadband muzzle blast with a closing low-pass -> pitch-dropping low boom ->
 * mechanical action clack -> tape-style saturation -> slapback echoes off buildings + a rolling diffuse tail.
 */
function renderShot(p, sr, suppressed) {
  if (suppressed) p = { ...p, cut: 1500, len: p.len * 0.55, boom: p.boom * 1.4, crack: 0, mech: Math.max(0.35, p.mech * 1.7), mechT: p.mechT || 0.012, tail: p.tail * 0.15, drive: 1.3, vol: p.vol * 0.55 };
  const TWO_PI = Math.PI * 2;
  const tailTau = 0.22 + p.tail * 0.42;
  const dryLen = Math.floor(sr * (p.len * 4 + 0.08));
  const total = Math.floor(sr * (0.12 + p.len * 3 + tailTau * 3.6));
  const dry = new Float32Array(dryLen);
  const lpA = (fc) => 1 - Math.exp((-TWO_PI * fc) / sr);
  let y1 = 0, y2 = 0, hpl = 0, crl = 0, ph = 0;
  const hpA = lpA(70), crA = lpA(4500);
  const mechF = [2150 + Math.random() * 200, 3400 + Math.random() * 300, 5300 + Math.random() * 400, 1150];
  const mechT = (p.mechT || 0.015) * (0.9 + Math.random() * 0.2);
  for (let i = 0; i < dryLen; i++) {
    const t = i / sr;
    const n = Math.random() * 2 - 1;
    // muzzle blast: noise through a low-pass that closes as the gas expands
    const fc = p.cut * (0.1 + 0.9 * Math.exp(-t / (p.len * 0.28)));
    const a = lpA(fc);
    y1 += a * (n - y1); y2 += a * (y1 - y2);
    const envB = (t < 0.0005 ? t / 0.0005 : 1) * (0.72 * Math.exp(-t / (p.len * 0.2)) + 0.28 * Math.exp(-t / (p.len * 0.95)));
    let x = y2 * envB * 2.4;
    // low boom: a damped sine that drops in pitch
    ph += (TWO_PI * p.boom * (0.55 + 1.8 * Math.exp(-t / 0.01))) / sr;
    x += Math.sin(ph) * Math.min(1, t / 0.0012) * Math.exp(-t / (p.len * 0.5)) * 1.15;
    // supersonic crack: an N-wave plus a fizz of high noise
    if (p.crack > 0 && t < 0.006) {
      let nw = 0;
      if (t < 0.00025) nw = t / 0.00025;
      else if (t < 0.0009) nw = 1 - (2 * (t - 0.00025)) / 0.00065;
      else if (t < 0.0014) nw = -1 + (t - 0.0009) / 0.0005;
      crl += crA * (n - crl);
      x += p.crack * (nw * 1.3 + (n - crl) * Math.exp(-t / 0.0018) * 0.9);
    }
    // action: bolt/slide slamming home
    if (p.mech > 0 && t > mechT) {
      const u = t - mechT;
      const e = Math.exp(-u / 0.011);
      x += p.mech * e * (0.5 * Math.sin(TWO_PI * mechF[0] * u) + 0.35 * Math.sin(TWO_PI * mechF[1] * u) + 0.2 * Math.sin(TWO_PI * mechF[2] * u) + 0.4 * Math.sin(TWO_PI * mechF[3] * u) * Math.exp(-u / 0.005) + 0.25 * n * Math.exp(-u / 0.003));
    }
    // saturation (recorded gunshots always clip a little) + DC blocker
    x = Math.tanh(p.drive * x) / Math.tanh(p.drive);
    hpl += hpA * (x - hpl);
    dry[i] = x - hpl;
  }
  // dull copy for reflections (walls absorb the highs)
  const dull = new Float32Array(dryLen);
  { let l1 = 0, l2 = 0; const a = lpA(1700); for (let i = 0; i < dryLen; i++) { l1 += a * (dry[i] - l1); l2 += a * (l1 - l2); dull[i] = l2; } }
  const taps = [
    [[0.048, 0.3], [0.118, 0.22], [0.19, 0.16], [0.29, 0.11], [0.44, 0.07], [0.63, 0.045]],
    [[0.066, 0.28], [0.102, 0.2], [0.23, 0.15], [0.335, 0.1], [0.5, 0.065], [0.71, 0.04]],
  ];
  const out = [new Float32Array(total), new Float32Array(total)];
  const tailAmp = 0.16 * p.tail;
  for (let ch = 0; ch < 2; ch++) {
    const o = out[ch];
    for (let i = 0; i < dryLen; i++) o[i] = dry[i];
    for (const [d, gn] of taps[ch]) {
      const off = Math.floor((d * (0.9 + Math.random() * 0.2)) * sr), g = gn * p.tail;
      for (let i = 0; i < dryLen && i + off < total; i++) o[i + off] += dull[i] * g;
    }
    // diffuse rolling tail
    let l1 = 0, l2 = 0;
    const a = lpA(suppressed ? 600 : 1100);
    const m1 = 3 + Math.random() * 3, m2 = 7 + Math.random() * 4, mp = Math.random() * 6;
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      if (t < 0.03) continue;
      const n = Math.random() * 2 - 1;
      l1 += a * (n - l1); l2 += a * (l1 - l2);
      const env = Math.min(1, (t - 0.03) / 0.07) * Math.exp(-(t - 0.03) / tailTau);
      const roll = 0.6 + 0.25 * Math.sin(TWO_PI * m1 * t + mp) + 0.15 * Math.sin(TWO_PI * m2 * t);
      o[i] += l2 * 3.2 * env * roll * tailAmp;
    }
  }
  let peak = 0;
  for (const o of out) for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(o[i]));
  const k = 0.98 / (peak || 1);
  for (const o of out) for (let i = 0; i < total; i++) o[i] *= k;
  // short fade at the end
  const fade = Math.floor(sr * 0.05);
  for (const o of out) for (let i = 0; i < fade; i++) o[total - 1 - i] *= i / fade;
  return out;
}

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
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 5;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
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

    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.startAmbience();
    this.prerenderShots();
    if (this.rainWanted) this.setRain(true);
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

  noise1({ t = this.ctx.currentTime, dur = 0.2, type = 'lowpass', freq = 2000, freqEnd = null, q = 0.8, vol = 0.5, attack = 0.002, dest }) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  tone({ t = this.ctx.currentTime, dur = 0.2, type = 'sine', freq = 440, freqEnd = null, vol = 0.3, attack = 0.005, dest }) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(10, freqEnd), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ---------------------------------------------------------------- weapons
  /** Pre-rendered shot buffers: a few variants per weapon so repeated shots never sound identical. */
  shotVariants(kind, suppressed) {
    return suppressed || kind.startsWith('boom') ? 2 : 3;
  }

  renderVariant(kind, suppressed) {
    const key = kind + (suppressed ? ':s' : '');
    const bank = (this.shotBank[key] ||= []);
    const c = this.ctx;
    const data = renderShot(SHOT[kind] || SHOT.rifle, c.sampleRate, suppressed);
    const buf = c.createBuffer(2, data[0].length, c.sampleRate);
    buf.copyToChannel(data[0], 0);
    buf.copyToChannel(data[1], 1);
    bank.push(buf);
    return bank;
  }

  shotBuffer(kind, suppressed) {
    this.shotBank ||= {};
    let bank = this.shotBank[kind + (suppressed ? ':s' : '')];
    if (!bank || !bank.length) bank = this.renderVariant(kind, suppressed);
    bank.i = bank.length > 1 ? (((bank.i | 0) + 1 + Math.floor(Math.random() * (bank.length - 1))) % bank.length) : 0;
    return bank[bank.i];
  }

  /** Render every weapon sound ahead of time, one variant per tick, so shooting never hitches. */
  prerenderShots() {
    this.shotBank ||= {};
    const jobs = [];
    for (const k of Object.keys(SHOT)) {
      for (let v = 0; v < this.shotVariants(k, false); v++) jobs.push([k, false]);
      if (!k.startsWith('boom') && k !== 'shotgun' && k !== 'gl') for (let v = 0; v < 2; v++) jobs.push([k, true]);
    }
    const step = () => {
      const j = jobs.shift();
      if (!j || !this.ctx) return;
      const bank = this.shotBank[j[0] + (j[1] ? ':s' : '')];
      if (!bank || bank.length < this.shotVariants(j[0], j[1])) this.renderVariant(j[0], j[1]);
      setTimeout(step, 25);
    };
    setTimeout(step, 300);
  }

  /** Play a buffer under a voice slot of category cat (dropped if the category is full and can't steal). */
  playBuffer(cat, buf, vol, pos, reverb, rate = 1) {
    const voice = this.claim(cat, buf.duration / rate);
    if (!voice) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.out(vol, pos, reverb);
    src.connect(g);
    src.start();
    voice.src = src;
    voice.g = g;
    return src;
  }

  shot(kind, suppressed = false, pos = null) {
    if (!this.ok) return;
    if (kind === 'tesla') return this.zap(pos, 1, pos ? 'rshot' : 'shot');
    const p = SHOT[kind] || SHOT.rifle;
    const buf = this.shotBuffer(SHOT[kind] ? kind : 'rifle', suppressed);
    this.playBuffer(pos ? 'rshot' : 'shot', buf, p.vol * (suppressed ? 0.55 : 1) * rand(0.92, 1.05), pos, suppressed ? 0.05 : 0.16, rand(0.96, 1.04));
  }

  /** Sentry turret burst (positional). */
  turret(pos) {
    if (!this.ok) return;
    this.playBuffer('rshot', this.shotBuffer('smg', false), 0.3, pos, 0.2, rand(1.12, 1.22));
  }

  dryFire() {
    if (!this.ok) return;
    const d = this.out(0.5);
    this.noise1({ dur: 0.03, type: 'highpass', freq: 3000, vol: 0.4, dest: d });
  }

  click(pitch = 1, vol = 0.35, delay = 0) {
    if (!this.ok) return;
    const t = this.ctx.currentTime + delay;
    const d = this.out(vol);
    this.noise1({ t, dur: 0.035, type: 'bandpass', freq: 2200 * pitch, q: 4, vol: 0.9, dest: d });
    this.tone({ t, dur: 0.03, type: 'square', freq: 900 * pitch, freqEnd: 500 * pitch, vol: 0.1, dest: d });
  }

  /** Short metallic click: filtered transient + two inharmonic pings (sounds like steel parts). */
  metal(t, pitch = 1, vol = 0.5) {
    const d = this.out(vol);
    this.noise1({ t, dur: 0.03, type: 'bandpass', freq: 3800 * pitch, q: 5, vol: 1, dest: d });
    this.noise1({ t, dur: 0.012, type: 'highpass', freq: 6000, vol: 0.5, dest: d });
    this.tone({ t, dur: 0.07, type: 'triangle', freq: 2150 * pitch, vol: 0.12, attack: 0.001, dest: d });
    this.tone({ t, dur: 0.05, type: 'triangle', freq: 3390 * pitch, vol: 0.08, attack: 0.001, dest: d });
  }

  /** Friction slide (mag sliding in a well, charging handle travel). */
  slide(t, dur, from, to, vol = 0.35) {
    const d = this.out(vol);
    this.noise1({ t, dur, type: 'bandpass', freq: from, freqEnd: to, q: 2.5, vol: 0.9, attack: dur * 0.3, dest: d });
  }

  /** Low thud: a magazine landing or a palm slap. */
  thud(t, vol = 0.4, freq = 140, pos = null) {
    const d = this.out(vol, pos);
    this.noise1({ t, dur: 0.07, type: 'lowpass', freq: 600, vol: 0.9, dest: d });
    this.tone({ t, dur: 0.08, freq, freqEnd: freq * 0.6, vol: 0.5, dest: d });
  }

  tinkle(t, vol = 0.12) {
    const d = this.out(vol);
    this.tone({ t, dur: 0.09, type: 'triangle', freq: rand(3800, 5200), vol: 0.5, attack: 0.001, dest: d });
    this.tone({ t: t + rand(0.03, 0.07), dur: 0.06, type: 'triangle', freq: rand(4200, 6000), vol: 0.3, attack: 0.001, dest: d });
  }

  /** Reload sequences timed to the viewmodel animation (fractions of the duration). */
  reload(duration, kind = 'mag') {
    if (!this.ok) return;
    const t = this.ctx.currentTime, D = duration;
    if (kind === 'bow') {
      this.slide(t + 0.05, 0.12, 500, 1200, 0.25);
      this.thud(t + D * 0.75, 0.2, 380);
      this.metal(t + D * 0.8, 0.6, 0.25);
      return;
    }
    if (kind === 'revolver') {
      this.metal(t + D * 0.1, 0.8, 0.5);                       // crane latch
      this.slide(t + D * 0.12, 0.08, 1500, 900, 0.3);
      for (let k = 0; k < 6; k++) this.tinkle(t + D * 0.3 + k * 0.035 + rand(0, 0.02));
      this.slide(t + D * 0.5, 0.1, 700, 1500, 0.3);           // speed loader in
      this.metal(t + D * 0.63, 0.7, 0.55);
      this.metal(t + D * 0.82, 0.55, 0.75);                    // swing shut
      this.thud(t + D * 0.82, 0.3, 160);
      return;
    }
    if (kind === 'drum') {
      this.metal(t + D * 0.08, 0.7, 0.5);
      for (let k = 0; k < 6; k++) this.metal(t + D * (0.25 + k * 0.08), 1.1, 0.25);
      this.metal(t + D * 0.85, 0.6, 0.7);
      return;
    }
    // box magazine: release, drop, insert, rack
    this.metal(t + D * 0.11, 0.9, 0.5);
    this.slide(t + D * 0.13, 0.1, 1800, 800, 0.35);
    this.thud(t + D * 0.36, 0.12, 110);
    if (kind === 'tesla') this.noise1({ t: t + D * 0.13, dur: 0.35, type: 'highpass', freq: 4000, freqEnd: 1500, vol: 0.12, dest: this.out(0.4) });
    this.slide(t + D * 0.48, 0.08, 600, 1600, 0.4);
    this.metal(t + D * 0.565, 0.65, 0.75);
    this.thud(t + D * 0.565, 0.25, 180);
    this.metal(t + D * 0.6, 1.15, 0.3);
    if (kind === 'tesla') {
      this.tone({ t: t + D * 0.66, dur: 0.45, type: 'sawtooth', freq: 300, freqEnd: 2600, vol: 0.06, dest: this.out(0.5) });
      this.metal(t + D * 0.78, 1.4, 0.35);
      return;
    }
    this.slide(t + D * 0.71, 0.08, 1200, 2600, 0.4);           // charging handle back...
    this.metal(t + D * 0.74, 1.3, 0.6);
    this.slide(t + D * 0.76, 0.05, 2600, 1100, 0.35);          // ...and forward
    this.metal(t + D * 0.78, 0.75, 0.8);
  }

  shellInsert() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this.slide(t, 0.06, 900, 1600, 0.3);
    this.metal(t + 0.05, 0.6, 0.5);
    this.thud(t + 0.05, 0.15, 200);
  }

  bowDraw(time) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.3);
    this.noise1({ t, dur: time, type: 'bandpass', freq: 260, freqEnd: 520, q: 6, vol: 0.7, attack: 0.1, dest: d });
    this.tone({ t, dur: time, type: 'sawtooth', freq: 55, freqEnd: 75, vol: 0.05, attack: 0.15, dest: d });
  }

  bowRelease(power = 1) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.6 + 0.3 * power, null, 0.2);
    this.tone({ t, dur: 0.22, type: 'triangle', freq: 190, freqEnd: 120, vol: 0.6, attack: 0.002, dest: d });
    this.tone({ t, dur: 0.12, type: 'sine', freq: 95, freqEnd: 60, vol: 0.5, attack: 0.002, dest: d });
    this.noise1({ t, dur: 0.16, type: 'bandpass', freq: 2400, freqEnd: 700, q: 1.2, vol: 0.5, dest: d });
  }

  arrowHit(pos, flesh = true) {
    if (!this.ok || !this.claim('misc', 0.1)) return;
    const d = this.out(0.5, pos);
    if (flesh) this.noise1({ dur: 0.1, freq: 700, freqEnd: 150, vol: 0.8, dest: d });
    else { this.thud(this.ctx.currentTime, 0.3, 240); this.noise1({ dur: 0.05, type: 'bandpass', freq: 1800, q: 3, vol: 0.5, dest: d }); }
  }

  /** Electric arc: crackle bursts over a buzzing sawtooth. */
  zap(pos = null, vol = 1, cat = 'zap') {
    if (!this.ok || !this.claim(cat, 0.25)) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.55 * vol, pos, 0.3);
    this.tone({ t, dur: 0.22, type: 'sawtooth', freq: 95, freqEnd: 60, vol: 0.45, dest: d });
    this.tone({ t, dur: 0.18, type: 'square', freq: 1400, freqEnd: 300, vol: 0.06, dest: d });
    for (let k = 0; k < 5; k++) this.noise1({ t: t + k * 0.035 + rand(0, 0.02), dur: 0.03, type: 'highpass', freq: rand(2500, 6000), vol: 0.6, attack: 0.001, dest: d });
  }

  pump(delay = 0) {
    if (!this.ok) return;
    const t = this.ctx.currentTime + delay;
    const d = this.out(0.5);
    this.noise1({ t, dur: 0.08, type: 'bandpass', freq: 1200, q: 2, vol: 0.8, dest: d });
    this.noise1({ t: t + 0.13, dur: 0.07, type: 'bandpass', freq: 1700, q: 2, vol: 0.8, dest: d });
  }

  // ---------------------------------------------------------------- impacts
  hit(head) {
    if (!this.ok || !this.claim('hit', 0.18)) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.5);
    this.noise1({ t, dur: 0.09, freq: 900, freqEnd: 200, vol: 0.7, dest: d });
    if (head) {
      this.tone({ t, dur: 0.18, type: 'triangle', freq: 1900, freqEnd: 1700, vol: 0.18, dest: d });
      this.noise1({ t, dur: 0.12, type: 'bandpass', freq: 600, q: 3, vol: 0.9, dest: d });
    }
  }

  killConfirm() {
    if (!this.ok || !this.claim('kill', 0.12)) return;
    const d = this.out(0.25);
    this.tone({ dur: 0.12, type: 'triangle', freq: 1300, vol: 0.25, dest: d });
  }

  impact(pos, metal = false) {
    if (!this.ok || !this.claim('impact', 0.12)) return;
    const d = this.out(0.35, pos);
    this.noise1({ dur: 0.05, type: 'bandpass', freq: metal ? 3500 : 1500, q: 2, vol: 0.6, dest: d });
    if (metal) this.tone({ dur: 0.12, type: 'triangle', freq: rand(2500, 3500), vol: 0.08, dest: d });
  }

  explosion(pos, big = 1) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const small = big < 0.6;
    if (!this.playBuffer('boom', this.shotBuffer(small ? 'boomSmall' : 'boom', false), (small ? 1.1 : 1.6) * Math.max(big, 0.5), pos, 0.35, rand(0.9, 1.05))) return;
    // debris rattling down
    const d = this.out(0.25 * big, pos);
    this.noise1({ t: t + 0.15, dur: 0.9, type: 'bandpass', freq: 2500, freqEnd: 900, q: 0.7, vol: 0.5, attack: 0.2, dest: d });
  }

  /** Rifle butt connecting with a body: dull thump + crunch. */
  meleeHit(pos) {
    if (!this.ok || !this.claim('melee', 0.12)) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.8, pos, 0.1);
    this.tone({ t, dur: 0.12, freq: 120, freqEnd: 55, vol: 0.9, attack: 0.002, dest: d });
    this.noise1({ t, dur: 0.09, type: 'lowpass', freq: 900, vol: 0.8, dest: d });
    this.noise1({ t: t + 0.01, dur: 0.07, type: 'bandpass', freq: 1900, q: 1.2, vol: 0.45, dest: d });
  }

  whoosh() {
    if (!this.ok) return;
    const d = this.out(0.35);
    this.noise1({ dur: 0.22, type: 'bandpass', freq: 600, freqEnd: 2500, q: 1.5, vol: 0.7, attack: 0.05, dest: d });
  }

  bounce(pos) {
    if (!this.ok || !this.claim('misc', 0.08)) return;
    const d = this.out(0.4, pos);
    this.tone({ dur: 0.08, type: 'triangle', freq: rand(500, 700), freqEnd: 300, vol: 0.4, dest: d });
  }

  // ---------------------------------------------------------------- zombies
  groan(pos, pitch = 1, len = 1) {
    if (!this.ok) return;
    const dur = rand(0.8, 1.6) * len;
    if (this.claim('zombie', dur)) this.voiceGroan(pos, pitch, dur);
  }

  /** The groan synth itself (no voice claim: callers handle that). */
  voiceGroan(pos, pitch, dur) {
    const c = this.ctx;
    const t = c.currentTime;
    const d = this.out(0.55, pos, 0.25);
    const o = c.createOscillator();
    o.type = 'sawtooth';
    const base = rand(70, 110) * pitch;
    o.frequency.setValueAtTime(base * 1.15, t);
    o.frequency.linearRampToValueAtTime(base * rand(0.75, 0.95), t + dur);
    const lfo = c.createOscillator();
    lfo.frequency.value = rand(5, 9);
    const lg = c.createGain();
    lg.gain.value = base * 0.06;
    lfo.connect(lg).connect(o.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.15);
    g.gain.setValueAtTime(0.5, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const f1 = c.createBiquadFilter();
    f1.type = 'bandpass'; f1.frequency.value = rand(400, 650) * pitch; f1.Q.value = 4;
    const f2 = c.createBiquadFilter();
    f2.type = 'bandpass'; f2.frequency.value = rand(900, 1300) * pitch; f2.Q.value = 6;
    o.connect(g);
    g.connect(f1).connect(d);
    g.connect(f2).connect(d);
    this.noise1({ t, dur, type: 'bandpass', freq: 700 * pitch, q: 1.5, vol: 0.12, attack: 0.2, dest: d });
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.1); lfo.stop(t + dur + 0.1);
  }

  /** Screamer shriek: a harsh, wavering high formant with a noisy breath. */
  scream(pos) {
    if (!this.ok || !this.claim('big', 1.3)) return;
    const c = this.ctx, t = c.currentTime, dur = 1.3;
    const d = this.out(1.0, pos, 0.5);
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(980, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(620, t + dur);
    const lfo = c.createOscillator();
    lfo.frequency.value = 23;
    const lg = c.createGain();
    lg.gain.value = 60;
    lfo.connect(lg).connect(o.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.08);
    g.gain.setValueAtTime(0.6, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const [fq, q] of [[1400, 5], [2600, 7], [3800, 9]]) {
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = fq; bp.Q.value = q;
      g.connect(bp).connect(d);
    }
    o.connect(g);
    this.noise1({ t, dur, type: 'bandpass', freq: 3000, freqEnd: 1800, q: 1.2, vol: 0.35, attack: 0.06, dest: d });
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.1); lfo.stop(t + dur + 0.1);
  }

  /** Spitter hawking up a glob of acid. */
  spit(pos) {
    if (!this.ok || !this.claim('misc', 0.35)) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.6, pos, 0.15);
    this.noise1({ t, dur: 0.25, type: 'bandpass', freq: 500, freqEnd: 1400, q: 3, vol: 0.8, attack: 0.12, dest: d });
    this.noise1({ t: t + 0.26, dur: 0.09, type: 'bandpass', freq: 1800, freqEnd: 600, q: 2, vol: 0.9, dest: d });
    this.tone({ t: t + 0.26, dur: 0.08, freq: 260, freqEnd: 120, vol: 0.4, dest: d });
  }

  /** Acid splashing and sizzling. */
  splat(pos, big = 1) {
    if (!this.ok || !this.claim('misc', 0.95)) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.6 * big, pos, 0.1);
    this.noise1({ t, dur: 0.12, type: 'lowpass', freq: 1200, freqEnd: 300, vol: 0.9, dest: d });
    this.noise1({ t: t + 0.05, dur: 0.9, type: 'highpass', freq: 4500, vol: 0.16, attack: 0.1, dest: d });
  }

  /** Big boss roar (charge telegraph / summon). */
  roar(pos, pitch = 0.5) {
    if (!this.ok || !this.claim('big', 3.5)) return;
    this.voiceGroan(pos, pitch, rand(0.8, 1.6) * 2.2);
    this.voiceGroan(pos, pitch * 1.26, rand(0.8, 1.6) * 2);
    const t = this.ctx.currentTime;
    const d = this.out(0.7, pos, 0.4);
    this.noise1({ t, dur: 1.4, type: 'lowpass', freq: 700, freqEnd: 200, vol: 0.6, attack: 0.15, dest: d });
  }

  zombieAttack(pos, pitch = 1) {
    if (!this.ok) return;
    const dur = rand(0.8, 1.6) * 0.45;
    if (!this.claim('zombie', dur)) return;
    this.voiceGroan(pos, pitch * 1.4, dur);
    const d = this.out(0.5, pos);
    this.noise1({ dur: 0.18, type: 'bandpass', freq: 800, freqEnd: 300, q: 1, vol: 0.6, dest: d });
  }

  zombieDie(pos, pitch = 1) {
    if (!this.ok || !this.claim('zombie', 0.5)) return;
    const d = this.out(0.5, pos);
    this.tone({ dur: 0.5, type: 'sawtooth', freq: 140 * pitch, freqEnd: 50, vol: 0.18, dest: d });
    this.noise1({ dur: 0.25, freq: 600, freqEnd: 100, vol: 0.5, dest: d });
  }

  gore(pos) {
    if (!this.ok || !this.claim('gore', 0.3)) return;
    const d = this.out(0.7, pos);
    this.noise1({ dur: 0.3, type: 'lowpass', freq: 1400, freqEnd: 150, vol: 0.9, dest: d });
    this.noise1({ dur: 0.15, type: 'bandpass', freq: 400, q: 2, vol: 0.9, dest: d });
  }

  // ---------------------------------------------------------------- player / ui
  hurt() {
    if (!this.ok) return;
    const d = this.out(0.6);
    this.tone({ dur: 0.25, freq: 110, freqEnd: 50, vol: 0.8, dest: d });
    this.noise1({ dur: 0.15, freq: 700, freqEnd: 100, vol: 0.5, dest: d });
  }

  heartbeat() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.6);
    this.tone({ t, dur: 0.12, freq: 60, freqEnd: 40, vol: 0.9, dest: d });
    this.tone({ t: t + 0.22, dur: 0.12, freq: 55, freqEnd: 38, vol: 0.7, dest: d });
  }

  pickup() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.3);
    [660, 880, 1320].forEach((f, i) => this.tone({ t: t + i * 0.06, dur: 0.15, type: 'triangle', freq: f, vol: 0.4, dest: d }));
  }

  buy() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.3);
    this.tone({ t, dur: 0.1, type: 'square', freq: 1046, vol: 0.2, dest: d });
    this.tone({ t: t + 0.08, dur: 0.25, type: 'square', freq: 1568, vol: 0.2, dest: d });
  }

  error() {
    if (!this.ok) return;
    const d = this.out(0.3);
    this.tone({ dur: 0.2, type: 'square', freq: 180, vol: 0.25, dest: d });
  }

  uiClick() {
    if (!this.ok) return;
    const d = this.out(0.2);
    this.tone({ dur: 0.04, type: 'triangle', freq: 1200, vol: 0.3, dest: d });
  }

  waveStart() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.5, null, 0.6);
    [0, 0.5].forEach((o) => {
      this.tone({ t: t + o, dur: 1.4, type: 'sawtooth', freq: 73.4, vol: 0.35, attack: 0.2, dest: d });
      this.tone({ t: t + o, dur: 1.4, type: 'sawtooth', freq: 77.8, vol: 0.3, attack: 0.2, dest: d });
    });
    this.tone({ t, dur: 2.2, freq: 36.7, vol: 0.6, attack: 0.3, dest: d });
  }

  eventCue(good) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.35, null, 0.5);
    const notes = good ? [523, 659, 880] : [220, 185, 147];
    notes.forEach((fq, i) => this.tone({ t: t + i * 0.11, dur: 0.35, type: good ? 'triangle' : 'sawtooth', freq: fq, vol: good ? 0.35 : 0.2, dest: d }));
  }

  waveClear() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const d = this.out(0.35, null, 0.5);
    [392, 523, 659, 784].forEach((f, i) => this.tone({ t: t + i * 0.09, dur: 0.9, type: 'triangle', freq: f, vol: 0.3, dest: d }));
  }

  /** Rain bed for the docks: hiss + low rumble of drops, faded in/out. */
  setRain(on) {
    if (!this.ctx) { this.rainWanted = on; return; }
    const c = this.ctx;
    if (!this.rainGain) {
      this.rainGain = c.createGain();
      this.rainGain.gain.value = 0;
      this.rainGain.connect(this.fx);
      const hiss = c.createBufferSource();
      hiss.buffer = this.noise; hiss.loop = true;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2400;
      const hg = c.createGain(); hg.gain.value = 0.11;
      hiss.connect(hp).connect(hg).connect(this.rainGain);
      const body = c.createBufferSource();
      body.buffer = this.noise; body.loop = true; body.playbackRate.value = 0.7;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
      const bg = c.createGain(); bg.gain.value = 0.09;
      body.connect(bp).connect(bg).connect(this.rainGain);
      hiss.start(0, Math.random()); body.start(0, Math.random());
    }
    this.rainGain.gain.setTargetAtTime(on ? 1 : 0, c.currentTime, 0.8);
  }

  /** Distant thunder rolling in after a lightning flash. */
  thunder(delay = 1) {
    if (!this.ok) return;
    const t = this.ctx.currentTime + delay;
    const d = this.out(1.1, null, 0.6);
    this.noise1({ t, dur: 0.35, type: 'lowpass', freq: 2200, freqEnd: 400, vol: 0.5, attack: 0.01, dest: d });
    this.noise1({ t: t + 0.1, dur: 3.6, type: 'lowpass', freq: 420, freqEnd: 60, vol: 1, attack: 0.25, dest: d });
    this.tone({ t: t + 0.05, dur: 2.4, freq: 48, freqEnd: 28, vol: 0.5, attack: 0.3, dest: d });
  }

  startAmbience() {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 380;
    const g = c.createGain();
    g.gain.value = 0.05;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = c.createGain();
    lg.gain.value = 160;
    lfo.connect(lg).connect(f.frequency);
    src.connect(f).connect(g).connect(this.fx);
    src.start();
    lfo.start();
    // low drone
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = 43;
    const og = c.createGain();
    og.gain.value = 0.025;
    o.connect(og).connect(this.fx);
    o.start();
  }
}
