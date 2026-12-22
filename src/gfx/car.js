// Procedural wrecked cars, merged into the static level geometry (no extra draw calls).
// Local space: +Z is the front, y = 0 the road.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Outer size of each body type: [width, height, length]. Colliders use these. */
export const CAR_TYPES = {
  suv: { size: [2.02, 1.9, 4.5], roof: 1.88, top: [-1.96, 0.12], foot: [-2.14, 0.98], pillars: [-0.42, -1.4], panel: false },
  van: { size: [2.02, 2.12, 4.5], roof: 2.1, top: [-2.12, 0.42], foot: [-2.2, 1.18], pillars: [0.0], panel: true },
};
const BELT = 1.12, HALF = 0.94, WHEEL_Z = 1.4, WHEEL_R = 0.37;

const cache = new Map();

/** Extrude a side profile (points are [z, y]) across the car, centred on x = 0. */
function slab(points, width, bevel, arches = false) {
  const s = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  if (arches) for (const z of [WHEEL_Z, -WHEEL_Z]) { s.lineTo(z + 0.47, 0.4); s.absarc(z, 0.4, 0.47, 0, Math.PI, false); }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 14 });
  g.translate(0, 0, -(width / 2 - bevel));
  return g.rotateY(-Math.PI / 2);
}

/** Lean the cabin sides inward toward the roof, tuck the sills under. */
function taper(g) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = y > BELT ? 1 - 0.15 * (y - BELT) : 1 - 0.07 * Math.max(0, 0.75 - y) - 0.03 * Math.max(0, y - 0.9);
    p.setX(i, p.getX(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

function build(type) {
  const T = CAR_TYPES[type], out = { paint: [], glass: [], trim: [], tyre: [], rim: [], lamp: [], tail: [] };
  const add = (k, g) => out[k].push(g.index ? g.toNonIndexed() : g);
  const box = (k, w, h, d, x, y, z, r = 0.02, rx = 0) => {
    const s = Math.min(w, h, d);
    const g = s < 0.03 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, Math.min(r, s * 0.45));
    add(k, g.rotateX(rx).translate(x, y, z));
  };
  const cyl = (k, r, h, x, y, z, seg = 24) => add(k, new THREE.CylinderGeometry(r, r, h, seg).rotateZ(Math.PI / 2).translate(x, y, z));
  /** Bar between two points given as [z, y] on the cabin side. */
  const pillar = (k, a, b, w) => {
    for (const s of [-1, 1]) {
      const X = (y) => s * (HALF - 0.045) * (1 - 0.15 * (y - BELT));
      const A = new THREE.Vector3(X(a[1]), a[1], a[0]), B = new THREE.Vector3(X(b[1]), b[1], b[0]), d = B.clone().sub(A), L = d.length();
      const g = new RoundedBoxGeometry(0.05, L + 0.04, w, 2, 0.02);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
      add(k, g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2));
    }
  };
  const [t0, t1] = T.top, [f0, f1] = T.foot, R = T.roof;
  // body shell with wheel arches
  add('paint', taper(slab([
    [-WHEEL_Z - 0.47, 0.4], [-2.16, 0.42], [-2.22, 0.62], [-2.22, 0.98], [-2.16, BELT], [f1, BELT], [f1 + 0.5, 1.09], [1.95, 1.01], [2.14, 0.92], [2.22, 0.74], [2.2, 0.42],
  ], HALF * 2, 0.05, true)));
  // cabin: dark glass all round, painted pillars and roof over it
  add('glass', taper(slab([[f0, BELT - 0.03], [t0, R - 0.05], [t1, R - 0.05], [f1, BELT - 0.03]], HALF * 2 - 0.12, 0.03)));
  add('paint', taper(slab([[t0 - 0.05, R - 0.09], [t0 + 0.06, R - 0.01], [(t0 + t1) / 2, R + 0.02], [t1 - 0.1, R], [t1 + 0.07, R - 0.09]], HALF * 2 - 0.05, 0.03)));
  pillar('paint', [f1 - 0.03, BELT], [t1, R - 0.07], 0.085);
  pillar('paint', [f0 + 0.05, BELT], [t0 + 0.05, R - 0.07], 0.14);
  for (const z of T.pillars) pillar('paint', [z, BELT], [z - 0.02, R - 0.07], 0.1);
  if (T.panel) {
    // cargo van: closed sides behind the front doors
    add('paint', taper(slab([[f0 + 0.03, BELT - 0.02], [t0 + 0.02, R - 0.07], [-0.02, R - 0.07], [0, BELT - 0.02]], HALF * 2 - 0.07, 0.02)));
  } else for (const s of [-1, 1]) box('trim', 0.04, 0.04, t1 - t0 - 0.3, s * 0.68, R + 0.045, (t0 + t1) / 2);
  // belt line, sills, door gaps and handles
  for (const s of [-1, 1]) {
    box('trim', 0.03, 0.03, f1 - f0 - 0.1, s * (HALF - 0.02), BELT + 0.012, (f0 + f1) / 2);
    box('trim', 0.05, 0.1, 1.86, s * (HALF - 0.03), 0.44, 0);
    box('trim', 0.03, 0.05, 1.8, s * (HALF + 0.002), 0.7, 0);
    for (const z of T.panel ? [0.86, -0.02] : [0.86, -0.42, -1.18]) box('trim', 0.012, z < -1 ? 0.3 : 0.62, 0.014, s * (HALF - 0.004), z < -1 ? 0.95 : 0.79, z);
    for (const z of T.panel ? [0.14] : [-0.26, -1.0]) box('trim', 0.035, 0.03, 0.15, s * (HALF + 0.004), 0.98, z);
    box('trim', 0.14, 0.13, 0.09, s * (HALF + 0.05), BELT + 0.09, f1 - 0.18, 0.03); // mirror
    box('lamp', 0.36, 0.14, 0.06, s * 0.66, 0.84, 2.185, 0.03);
    box('tail', 0.14, 0.3, 0.05, s * 0.82, 0.93, -2.205, 0.02);
  }
  // front and rear ends
  box('trim', 0.86, 0.17, 0.05, 0, 0.8, 2.2);
  for (let i = 0; i < 3; i++) box('rim', 0.8, 0.012, 0.02, 0, 0.76 + i * 0.045, 2.228);
  box('trim', 1.86, 0.2, 0.16, 0, 0.5, 2.17, 0.05);
  box('trim', 1.86, 0.2, 0.16, 0, 0.5, -2.18, 0.05);
  box('rim', 0.5, 0.11, 0.012, 0, 0.52, 2.255);
  box('rim', 0.5, 0.11, 0.012, 0, 0.72, -2.226);
  for (const s of [-1, 1]) box('trim', 0.55, 0.014, 0.014, s * 0.32, BELT + 0.03, f1 + 0.02); // wipers
  box('trim', 1.36, 0.5, 4.1, 0, 0.56, 0); // floor pan, seen through the arches
  // wheels
  for (const s of [-1, 1]) for (const z of [WHEEL_Z, -WHEEL_Z]) {
    const x = s * (HALF - 0.12);
    const tyre = new THREE.LatheGeometry([[0.22, -0.11], [0.33, -0.11], [0.36, -0.085], [WHEEL_R, -0.05], [WHEEL_R, 0.05], [0.36, 0.085], [0.33, 0.11], [0.22, 0.11]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
    add('tyre', tyre.rotateZ(-Math.PI / 2).translate(x, WHEEL_R - 0.01, z));
    cyl('trim', 0.235, 0.1, x, WHEEL_R - 0.01, z);
    cyl('rim', 0.06, 0.2, x, WHEEL_R - 0.01, z, 12);
    for (let k = 0; k < 5; k++) add('rim', new RoundedBoxGeometry(0.03, 0.2, 0.065, 1, 0.012).translate(s * 0.085, 0.13, 0).rotateX((k / 5) * Math.PI * 2 + 0.3).translate(x, WHEEL_R - 0.01, z));
    add('rim', new THREE.TorusGeometry(0.232, 0.018, 8, 28).rotateY(Math.PI / 2).translate(x + s * 0.095, WHEEL_R - 0.01, z));
  }
  const res = {};
  for (const [k, list] of Object.entries(out)) if (list.length) {
    for (const g of list) for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(a)) g.deleteAttribute(a);
    res[k] = mergeGeometries(list);
  }
  return res;
}

/** Geometry of a car type per material slot (shared: clone before moving it). */
export function carParts(type) {
  if (!cache.has(type)) cache.set(type, build(type));
  return cache.get(type);
}
