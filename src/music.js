// Dynamic soundtrack made of free tracks (see CREDITS.md), one deck per mood:
//  - calm    : menu, between waves, game over
//  - wave    : a wave is running
//  - intense : zombies close / lots of them
//  - boss    : a boss is alive
// The decks crossfade with an "intensity" value fed every frame by the game. Each mood has two
// tracks, and a deck that has been silent comes back with the other one.

const BASE = import.meta.env.BASE_URL;
const TRACKS = {
  calm: ['insistent', 'lurking_evil'],
  wave: ['zombies_march', 'night_of_the_streets'],
  intense: ['open_warfare', 'the_plague'],
  boss: ['heavy_boss', 'boss_loop'],
};
const REST = 4; // seconds of silence after which a deck is paused

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Music {
  constructor(audio) {
    const c = (this.ctx = audio.ctx);
    this.bus = c.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(audio.master);
    this.level = -1;
    this.int = 0;
    this.decks = {};
    for (const [mood, list] of Object.entries(TRACKS)) {
      const gain = c.createGain();
      gain.gain.value = 0;
      gain.connect(this.bus);
      this.decks[mood] = { list, gain, el: null, i: Math.floor(Math.random() * list.length), target: 0, quiet: REST };
    }
  }

  /** Called every frame. mood: { mode: menu|calm|wave|boss|over, intensity 0..1, duck 0..1 } */
  update(dt, mood, volume) {
    const c = this.ctx;
    if (c.state !== 'running') return;
    // intensity rises fast, falls slowly
    const target = mood.mode === 'boss' ? Math.max(0.9, mood.intensity) : mood.mode === 'wave' ? mood.intensity : 0;
    const k = target > this.int ? 1 - Math.exp(-dt / 0.7) : 1 - Math.exp(-dt / 5);
    this.int += (target - this.int) * k;

    const lvl = volume * 0.5 * (mood.duck ?? 1) * (mood.mode === 'over' ? 0.5 : mood.mode === 'menu' ? 0.8 : 1);
    if (Math.abs(lvl - this.level) > 0.005) {
      this.bus.gain.setTargetAtTime(lvl, c.currentTime, 0.4);
      this.level = lvl;
    }

    const hot = smooth(0.45, 0.75, this.int);
    const want = { calm: 0, wave: 0, intense: 0, boss: 0 };
    if (mood.mode === 'boss') want.boss = 1;
    else if (mood.mode === 'wave') { want.wave = 1 - hot; want.intense = hot; }
    else want.calm = 1;
    for (const [name, deck] of Object.entries(this.decks)) this.drive(deck, want[name], dt);
  }

  drive(deck, v, dt) {
    if (v > 0.01) {
      if (!deck.el) this.load(deck);
      else if (deck.quiet >= REST && deck.played) {
        // back after a break: the other track
        deck.i = (deck.i + 1) % deck.list.length;
        deck.el.src = this.url(deck);
        deck.played = false;
      }
      deck.quiet = 0;
      if (deck.el.paused && !deck.starting) {
        deck.starting = true;
        deck.el.play().then(() => { deck.played = true; }, () => {}).finally(() => { deck.starting = false; });
      }
    } else if (deck.el && (deck.quiet += dt) >= REST && !deck.el.paused) deck.el.pause();
    if (Math.abs(deck.target - v) < 0.01) return;
    deck.target = v;
    deck.gain.gain.setTargetAtTime(v, this.ctx.currentTime, v > 0.5 ? 0.6 : 1.2);
  }

  url(deck) { return `${BASE}music/${deck.list[deck.i]}.ogg`; }

  load(deck) {
    const el = new Audio(this.url(deck));
    el.loop = true;
    el.preload = 'auto';
    this.ctx.createMediaElementSource(el).connect(deck.gain);
    deck.el = el;
  }
}
