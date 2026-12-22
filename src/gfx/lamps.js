// Shadow-casting street lamps. Real shadows are expensive, so two spotlights move between the lamps
// closest to the player and fade in and out as they change place.
import * as THREE from 'three';

const N = 2, RANGE = 26, RANGE_UNLIT = 13;

export class ShadowLamps {
  constructor(scene) {
    this.enabled = false;
    this.t = 0;
    this.turn = 0;
    this.want = [];
    this.slots = [];
    for (let i = 0; i < N; i++) {
      const l = new THREE.SpotLight(0xffb070, 0, 30, 1.02, 0.7, 1.6);
      l.castShadow = true;
      l.shadow.mapSize.set(1024, 1024);
      l.shadow.camera.near = 0.35;
      l.shadow.bias = -0.0015;
      l.shadow.normalBias = 0.04;
      l.shadow.autoUpdate = false; // the two maps take turns, one per frame
      l.position.set(0, -50, 0);
      l.target.position.set(0, -60, 0);
      l.visible = false;
      scene.add(l, l.target);
      this.slots.push({ light: l, head: null, k: 0 });
    }
  }

  setEnabled(on) {
    this.enabled = on;
    for (const s of this.slots) s.light.visible = on;
    if (!on) this.reset();
  }

  /** Forget the current lamps (map change). */
  reset() {
    for (const s of this.slots) {
      if (s.head?.point) s.head.point.dim = 1;
      s.head = null;
      s.k = 0;
      s.light.intensity = 0;
    }
  }

  /** Link each lamp head with the shadowless point light hanging from it, if it has one. */
  prepare(world) {
    for (const h of world.lampHeads) {
      h.point = world.lampLights.find((l) => !l.taken && Math.hypot(l.light.position.x - h.x, l.light.position.z - h.z) < 3.2 && Math.abs(l.light.position.y - h.y) < 2) || null;
      if (h.point) h.point.taken = true;
    }
    world._lampsReady = true;
  }

  update(dt, world, focus) {
    if (!this.enabled || !world.lampHeads) return;
    if (!world._lampsReady) this.prepare(world);
    this.t -= dt;
    if (this.t <= 0) {
      this.t = 0.3;
      const c = [];
      for (const h of world.lampHeads) {
        const base = h.base ?? 0;
        if (focus.y < base - 1.5 || focus.y > h.y + 1) continue; // lamp of another floor
        let d = Math.hypot(h.x - focus.x, h.z - focus.z);
        if (d > (h.point ? RANGE + h.y : RANGE_UNLIT)) continue;
        if (h.point) d *= 0.6;
        if (this.slots.some((s) => s.head === h)) d *= 0.75; // no flip-flopping between two lamps
        c.push([d, h]);
      }
      c.sort((a, b) => a[0] - b[0]);
      this.want = c.slice(0, N).map((x) => x[1]);
    }
    this.turn = (this.turn + 1) % N;
    this.slots[this.turn].light.shadow.needsUpdate = true;
    for (const s of this.slots) {
      const keep = s.head && this.want.includes(s.head);
      s.k = Math.max(0, Math.min(1, s.k + (keep ? dt : -dt) * 1.6));
      if (!keep && s.k === 0) {
        if (s.head?.point) s.head.point.dim = 1;
        s.head = this.want.find((h) => !this.slots.some((o) => o.head === h)) || null;
        if (s.head) this.place(s.light, s.head);
      }
      const h = s.head;
      if (!h) { s.light.intensity = 0; continue; }
      // the point light keeps a little fill, the spotlight takes over the rest
      const on = h.point ? h.point.cur / h.point.base : 1;
      if (h.point) h.point.dim = 1 - 0.72 * s.k;
      s.light.intensity = s.k * on * (h.point ? h.point.base * 1.15 : 26 + (h.y - (h.base ?? 0)) * 5);
    }
  }

  place(l, h) {
    l.color.set(h.color ?? 0xffb070);
    l.position.set(h.x, h.y - 0.05, h.z);
    const t = h.tilt || [0, 0], H = h.y - (h.base ?? 0);
    l.target.position.set(h.x - Math.tan(-t[1]) * H, h.base ?? 0, h.z - Math.tan(t[0]) * H);
    l.distance = Math.max(22, H * 4);
    l.shadow.camera.far = l.distance;
    l.shadow.needsUpdate = true;
  }
}
