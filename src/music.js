// Procedural, layered soundtrack (all synthesized with Web Audio, no samples).
//  - pad   : slow minor chords, always there
//  - calm  : music-box bells with echo (menu, between waves)
//  - pulse : 8th-note bass + soft kick (a wave is running)
//  - drums : full kit + galloping distorted bass (zombies close / lots of them)
//  - lead  : stabs and a high dissonant string (things are getting desperate)
// The layers fade with an "intensity" value fed every frame by the game; the boss theme
// takes over at the next bar line when a boss is alive.

const hz = (m) => 440 * 2 ** ((m - 69) / 12);

const SONGS = {
  main: {
    bpm: 96,
    barsPerChord: 2,
    // two 8-bar phrases that alternate: D minor with a dark Neapolitan turn
    phrases: [
      [[50, 53, 57, 38], [46, 50, 53, 34], [43, 46, 50, 31], [45, 49, 52, 33]],
      [[50, 53, 57, 38], [51, 55, 58, 39], [50, 53, 57, 38], [45, 49, 52, 33]],
    ],
  },
  boss: {
    bpm: 128,
    barsPerChord: 1,
    phrases: [
      [[48, 51, 55, 36], [44, 48, 51, 32], [42, 45, 48, 30], [43, 47, 50, 31]],
      [[48, 51, 55, 36], [49, 53, 56, 37], [44, 48, 51, 32], [43, 47, 50, 31]],
    ],
  },
};

const LAYERS = ['pad', 'calm', 'pulse', 'drums', 'lead'];
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Music {
  constructor(audio) {
    this.a = audio;
    const c = (this.ctx = audio.ctx);
    this.bus = c.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(audio.master);
    this.level = -1;
    this.g = {};
    for (const k of LAYERS) {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(this.bus);
      this.g[k] = g;
      g._t = 0;
    }
    // pad filter opens up with the intensity
    this.padF = c.createBiquadFilter();
    this.padF.type = 'lowpass';
    this.padF.frequency.value = 600;
    this.padF.Q.value = 0.7;
    this.padF.connect(this.g.pad);
    // bells go through a feedback echo
    const dl = c.createDelay(1.5), fb = c.createGain(), wet = c.createGain(), lp = c.createBiquadFilter();
    dl.delayTime.value = (60 / SONGS.main.bpm) * 0.75;
    fb.gain.value = 0.42;
    wet.gain.value = 0.5;
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    this.bell = c.createGain();
    this.bell.connect(this.g.calm);
    this.bell.connect(dl);
    dl.connect(lp).connect(fb).connect(dl);
    lp.connect(wet).connect(this.g.calm);
    // grit for the combat bass and the boss brass
    this.dist = c.createWaveShaper();
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * 3.2) * 0.8; }
    this.dist.curve = curve;
    this.dist.oversample = '2x';
    const dlp = c.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 1500;
    this.dist.connect(dlp).connect(this.g.drums);
    // send music into the shared reverb a little
    const rev = c.createConvolver(), rg = c.createGain();
    rev.buffer = audio.reverb.buffer;
    rg.gain.value = 0.2;
    this.bus.connect(rev).connect(rg).connect(audio.master);

    this.song = SONGS.main;
    this.songId = 'main';
    this.want = 'main';
    this.step = 0;
    this.bar = 0;
    this.nextT = 0;
    this.int = 0;
    this.mode = 'menu';
    this.duck = 1;
  }

  /** Called every frame. mood: { mode: menu|calm|wave|boss|over, intensity 0..1, duck 0..1 } */
  update(dt, mood, volume) {
    const c = this.ctx;
    if (c.state !== 'running') return;
    this.mode = mood.mode;
    // intensity rises fast, falls slowly
    const target = mood.mode === 'boss' ? Math.max(0.9, mood.intensity) : mood.mode === 'wave' ? mood.intensity : 0;
    const k = target > this.int ? 1 - Math.exp(-dt / 0.7) : 1 - Math.exp(-dt / 5);
    this.int += (target - this.int) * k;
    this.want = mood.mode === 'boss' ? 'boss' : 'main';

    const lvl = volume * 0.55 * (mood.duck ?? 1) * (mood.mode === 'over' ? 0.5 : mood.mode === 'menu' ? 0.8 : 1);
    if (Math.abs(lvl - this.level) > 0.005) {
      this.bus.gain.setTargetAtTime(lvl, c.currentTime, 0.4);
      this.level = lvl;
    }
    const i = this.int, play = mood.mode === 'wave' || mood.mode === 'boss';
    this.setLayer('pad', mood.mode === 'over' ? 0.7 : 1);
    this.setLayer('calm', mood.mode === 'menu' || mood.mode === 'calm' ? 1 : 0);
    this.setLayer('pulse', play ? smooth(0.05, 0.3, i) : 0);
    this.setLayer('drums', play ? smooth(0.42, 0.62, i) : 0);
    this.setLayer('lead', play ? smooth(0.72, 0.9, i) : 0);
    this.padF.frequency.setTargetAtTime(mood.mode === 'over' ? 300 : 500 + i * 1600, c.currentTime, 0.5);

    // sequencer: schedule 16th notes a little ahead of time
    const ahead = c.currentTime + 0.16;
    if (this.nextT < c.currentTime - 0.25) this.nextT = c.currentTime + 0.05; // tab was in background
    while (this.nextT < ahead) {
      if (this.step === 0 && this.want !== this.songId) {
        this.songId = this.want;
        this.song = SONGS[this.want];
        this.bar = 0;
      }
      this.tick(this.step, this.nextT);
      this.nextT += 60 / this.song.bpm / 4;
      if (++this.step === 16) { this.step = 0; this.bar++; }
    }
  }

  setLayer(k, v) {
    const g = this.g[k];
    if (Math.abs(g._t - v) < 0.01) return;
    g._t = v;
    g.gain.setTargetAtTime(v, this.ctx.currentTime, v > 0.5 ? 0.6 : 1.2);
  }

  on(k) { return this.g[k]._t > 0.01; }

  chord() {
    const S = this.song, bars = S.barsPerChord * 4;
    const phrase = S.phrases[Math.floor(this.bar / bars) % S.phrases.length];
    return phrase[Math.floor((this.bar % bars) / S.barsPerChord)];
  }

  tick(s, t) {
    const S = this.song, boss = this.songId === 'boss';
    const ch = this.chord();
    const root = ch[3];
    const bar = this.bar, fill = bar % 8 === 7;
    const beat = 60 / S.bpm, sx = beat / 4;
    const chordStart = s === 0 && bar % S.barsPerChord === 0;

    // ---- pad
    if (chordStart) {
      const dur = beat * 4 * S.barsPerChord;
      for (const m of ch.slice(0, 3)) this.padNote(t, dur, hz(m));
      this.padNote(t, dur, hz(root + 12), 0.6);
    }
    // ---- calm: sparse music box
    if (this.on('calm') && s % 2 === 0 && Math.random() < (s === 0 ? 0.9 : 0.28)) {
      const pool = [ch[0] + 24, ch[1] + 24, ch[2] + 24, ch[0] + 36, ch[2] + 12];
      this.bellNote(t, hz(pool[Math.floor(Math.random() * pool.length)]), s === 0 ? 0.11 : 0.075);
    }
    // ---- pulse: 8th bass + soft kick
    if (this.on('pulse')) {
      if (s % 2 === 0) this.bass(t, sx * 1.8, hz(root + (boss && s % 8 === 6 ? 1 : 0)), 0.16, this.g.pulse, 500);
      if (s === 0 || s === 8 || (boss && s % 4 === 0)) this.kick(t, 0.5, this.g.pulse);
      if (s % 4 === 2) this.hat(t, 0.035, 0.05, this.g.pulse);
    }
    // ---- drums: full kit + galloping bass
    if (this.on('drums')) {
      const d = this.g.drums;
      const kicks = boss ? [0, 2, 6, 8, 10, 14] : [0, 3, 8, 10];
      if (kicks.includes(s)) this.kick(t, 0.9, d);
      if (s === 4 || s === 12) this.snare(t, 0.5, d);
      if (fill && s >= 12) this.snare(t, 0.22 + (s - 12) * 0.07, d);
      if (boss && fill && s >= 8 && s < 12) this.tom(t, hz(45 - (s - 8) * 3), 0.6, d);
      this.hat(t, s % 4 === 2 ? 0.08 : 0.04, s % 8 === 6 ? 0.14 : 0.04, d);
      if ([0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15].includes(s)) {
        const n = root + (s === 14 && bar % 2 ? 7 : s === 15 && bar % 2 ? 6 : s === 15 ? 1 : 0);
        this.bass(t, sx * 0.85, hz(n), 0.2, this.dist, 1400);
      }
      if (boss && chordStart) for (const m of ch.slice(0, 3)) this.brass(t, beat * 3.6, hz(m - 12));
    }
    // ---- lead: stabs + high dissonant string
    if (this.on('lead')) {
      if (s === 0 || s === 6 || (boss && s === 10)) for (const m of ch.slice(0, 3)) this.stab(t, hz(m + 12), 0.05);
      if (chordStart) this.string(t, beat * 4 * S.barsPerChord * 0.95, hz(ch[2] + 25));
    }
  }

  // ------------------------------------------------------------------ voices
  env(g, t, a, peak, dur, rel) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + Math.max(a, dur));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a, dur) + rel);
  }

  osc(type, f, t, end, dest, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    o.connect(dest);
    o.start(t);
    o.stop(end);
    return o;
  }

  padNote(t, dur, f, v = 1) {
    const g = this.ctx.createGain();
    this.env(g, t, 0.9, 0.05 * v, dur, 1.6);
    g.connect(this.padF);
    this.osc('sawtooth', f, t, t + dur + 1.7, g, -9);
    this.osc('sawtooth', f, t, t + dur + 1.7, g, 8);
  }

  bellNote(t, f, v) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    g.connect(this.bell);
    this.osc('sine', f, t, t + 1.7, g);
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(v * 0.35, t);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    g2.connect(this.bell);
    this.osc('sine', f * 2.76, t, t + 0.55, g2);
  }

  bass(t, dur, f, v, dest, cut) {
    const c = this.ctx, g = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(cut, t);
    lp.frequency.exponentialRampToValueAtTime(cut * 0.25, t + dur);
    this.env(g, t, 0.006, v, dur * 0.6, dur * 0.5);
    lp.connect(g).connect(dest);
    this.osc('sawtooth', f, t, t + dur * 1.2, lp);
    this.osc('square', f / 2, t, t + dur * 1.2, lp);
  }

  kick(t, v, dest) {
    const c = this.ctx, g = c.createGain(), o = c.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.36);
  }

  noise(t, dur, type, freq, v, dest, q = 0.8) {
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.a.noise;
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.02);
  }

  snare(t, v, dest) {
    this.noise(t, 0.2, 'bandpass', 1900, v * 0.9, dest, 0.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(v * 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    g.connect(dest);
    this.osc('triangle', 190, t, t + 0.12, g);
  }

  hat(t, v, dur, dest) { this.noise(t, dur, 'highpass', 7500, v, dest, 0.5); }

  tom(t, f, v, dest) {
    const c = this.ctx, g = c.createGain(), o = c.createOscillator();
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.25);
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.32);
  }

  brass(t, dur, f) {
    const c = this.ctx, g = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(250, t);
    lp.frequency.exponentialRampToValueAtTime(1800, t + 0.35);
    lp.frequency.exponentialRampToValueAtTime(500, t + dur);
    this.env(g, t, 0.08, 0.07, dur * 0.8, 0.3);
    lp.connect(g).connect(this.g.drums);
    for (const d of [-12, 0, 11]) this.osc('sawtooth', f, t, t + dur + 0.35, lp, d);
  }

  stab(t, f, v) {
    const c = this.ctx, g = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(600, t + 0.2);
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    lp.connect(g).connect(this.g.lead);
    this.osc('square', f, t, t + 0.24, lp, 5);
  }

  string(t, dur, f) {
    const c = this.ctx, g = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3000;
    this.env(g, t, 1.2, 0.018, dur, 0.8);
    // tremolo
    const lfo = c.createOscillator(), lg = c.createGain();
    lfo.frequency.value = 7;
    lg.gain.value = 0.008;
    lfo.connect(lg).connect(g.gain);
    lfo.start(t);
    lfo.stop(t + dur + 0.9);
    lp.connect(g).connect(this.g.lead);
    this.osc('sawtooth', f, t, t + dur + 0.9, lp, -6);
    this.osc('sawtooth', f, t, t + dur + 0.9, lp, 6);
  }
}
