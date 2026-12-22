// Procedural first-person hands and forearms: fingerless tactical gloves, jointed fingers posed
// around each weapon's grip, jacket sleeves with a cuff and folds.
//
// Hand template (right hand, before any pose rotation): origin at the palm centre, fingers
// point down -Z, the palm faces -X, the thumb side is +Y (index on top, pinky at the bottom).
// The left hand is the same template mirrored on X.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patchArm } from '../gfx/materials.js';

const geoCache = new Map();
function capsule(r, len) {
  const k = r.toFixed(4) + ':' + len.toFixed(4);
  let g = geoCache.get(k);
  if (!g) {
    g = new THREE.CapsuleGeometry(r, Math.max(0.001, len - r * 1.2), 6, 16).rotateX(Math.PI / 2).translate(0, 0, -len / 2);
    geoCache.set(k, g);
  }
  return g;
}
function rbox(x, y, z, rad) {
  const k = 'rb' + [x, y, z, rad].join(':');
  let g = geoCache.get(k);
  if (!g) geoCache.set(k, (g = new RoundedBoxGeometry(x, y, z, 5, rad)));
  return g;
}

let MAT = null;
export function handMats() { return mats(); }
function mats() {
  if (MAT) return MAT;
  MAT = {
    glove: new THREE.MeshStandardMaterial({ color: 0x23252a, roughness: 0.82 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6, metalness: 0.1 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xb98466, roughness: 0.62 }),
    nail: new THREE.MeshStandardMaterial({ color: 0xb08a78, roughness: 0.38 }),
    sleeve: new THREE.MeshStandardMaterial({ color: 0x33372c, roughness: 0.95 }),
    cuff: new THREE.MeshStandardMaterial({ color: 0x272b22, roughness: 0.95 }),
    strap: new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 0.5 }),
  };
  for (const k of ['glove', 'pad', 'strap', 'sleeve', 'cuff']) patchArm(MAT[k], k === 'cuff' || k === 'glove' ? 'knit' : 'cloth');
  patchArm(MAT.skin, 'skin');
  return MAT;
}

/** Fingernail: a flattened ellipsoid, mostly sunk into the fingertip. */
function nail(w, l) {
  const k = 'n' + w.toFixed(4) + ':' + l.toFixed(4);
  let g = geoCache.get(k);
  if (!g) geoCache.set(k, (g = new THREE.SphereGeometry(1, 14, 10).scale(0.0022, w / 2, l / 2)));
  return g;
}

// finger layout: base on the palm's front edge, phalanx lengths, radius, fan angle
const FINGERS = [
  { y: 0.0285, len: [0.043, 0.026, 0.021], r: 0.0086, fan: 0.05 },   // index
  { y: 0.0095, len: [0.047, 0.029, 0.022], r: 0.009, fan: 0.0 },     // middle
  { y: -0.009, len: [0.044, 0.027, 0.021], r: 0.0086, fan: -0.04 },  // ring
  { y: -0.0265, len: [0.035, 0.021, 0.019], r: 0.0076, fan: -0.1 },  // pinky
];

/** Hand poses: curls are rotations (radians) of the 3 joints around the grip axis (local Y). */
export const POSES = {
  // wrapped round a pistol grip, index finger on the trigger
  grip: { curls: [[0.12, 0.85, 0.5], [1.35, 1.5, 1.0], [1.4, 1.5, 1.0], [1.45, 1.45, 1.0]], thumb: [-0.75, 0.05, -0.65], thumbCurl: [0.25, 0.3] },
  // all four fingers wrapped (support hand on a handguard / bow riser)
  hold: { curls: [[1.15, 1.2, 0.55], [1.2, 1.25, 0.55], [1.25, 1.25, 0.55], [1.3, 1.2, 0.55]], thumb: [-0.55, 0.35, -0.75], thumbCurl: [0.2, 0.25] },
  // support hand under a handguard: fingers half-curled up the far side, thumb straight along the near side
  guard: { curls: [[0.55, 1.3, 0.5], [0.6, 1.35, 0.5], [0.65, 1.35, 0.5], [0.75, 1.3, 0.5]], thumb: [-0.45, 0.85, 0.05], thumbCurl: [0.1, 0.08] },
  // support hand cupping the shooting hand on a pistol
  cup: { curls: [[0.9, 0.9, 0.4], [0.95, 0.95, 0.45], [1.0, 0.95, 0.45], [1.05, 0.9, 0.45]], thumb: [-0.3, 0.45, -0.85], thumbCurl: [0.1, 0.15] },
  // fingers hooked on a bowstring
  draw: { curls: [[0.5, 1.5, 0.7], [0.55, 1.55, 0.7], [0.6, 1.5, 0.7], [1.3, 1.4, 0.6]], thumb: [-0.6, 0.3, -0.5], thumbCurl: [0.6, 0.5] },
};

function phalanges(parent, lens, r, curls, mats3) {
  let joint = parent;
  for (let k = 0; k < lens.length; k++) {
    const j = new THREE.Group();
    if (k > 0) j.position.z = -lens[k - 1];
    j.rotation.y = curls[k];
    joint.add(j);
    const m = new THREE.Mesh(capsule(r * (1 - k * 0.07), lens[k]), mats3[k]);
    j.add(m);
    joint = j;
  }
  return joint;
}

/**
 * Build a hand. Returns a Group whose origin is the palm centre; `wrist` (local) is where the
 * forearm attaches. Position / orient the returned group in weapon space.
 */
export function makeHand(poseName, left = false) {
  const P = POSES[poseName] || POSES.hold;
  const M = mats();
  const hand = new THREE.Group();
  const inner = new THREE.Group(); // template space (mirrored for the left hand)
  if (left) inner.scale.x = -1;
  hand.add(inner);
  // palm + back of the hand
  const palm = new THREE.Mesh(rbox(0.027, 0.079, 0.08, 0.011), M.glove);
  inner.add(palm);
  const knuckles = new THREE.Mesh(rbox(0.009, 0.074, 0.022, 0.004), M.pad);
  knuckles.position.set(0.0135, 0, -0.028);
  inner.add(knuckles);
  const back = new THREE.Mesh(rbox(0.003, 0.03, 0.026, 0.0012), M.pad);
  back.position.set(0.0135, 0.004, 0.01);
  inner.add(back);
  // thumb muscle on the palm side
  const thenar = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14).scale(0.012, 0.017, 0.027), M.glove);
  thenar.position.set(-0.01, 0.026, 0.01);
  inner.add(thenar);
  // glove cuff with a strap
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.032, 0.035, 28).rotateX(Math.PI / 2), M.glove);
  cuff.scale.set(0.75, 1, 1);
  cuff.position.set(0.001, -0.003, 0.052);
  inner.add(cuff);
  const strap = new THREE.Mesh(rbox(0.006, 0.05, 0.016, 0.002), M.strap);
  strap.position.set(0.024, -0.003, 0.052);
  inner.add(strap);
  // fingers: first phalanx gloved, the rest bare (fingerless gloves)
  const fm = [M.glove, M.skin, M.skin];
  FINGERS.forEach((F, i) => {
    const base = new THREE.Group();
    base.position.set(-0.002, F.y, -0.036);
    base.rotation.x = F.fan;
    inner.add(base);
    const tip = phalanges(base, F.len, F.r, P.curls[i], fm);
    const nm = new THREE.Mesh(nail(F.r * 1.25, F.r * 1.5), M.nail);
    nm.position.set(F.r * 0.74, 0, -F.len[2] + F.r * 0.9);
    tip.add(nm);
  });
  // thumb: base on the index side near the wrist, aimed along the pose direction
  const tb = new THREE.Group();
  tb.position.set(-0.008, 0.033, 0.016);
  tb.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(...P.thumb).normalize());
  inner.add(tb);
  const ttip = phalanges(tb, [0.038, 0.03], 0.0102, P.thumbCurl, [M.glove, M.skin]);
  const tnail = new THREE.Mesh(nail(0.0125, 0.0155), M.nail);
  tnail.position.set(0.0083, 0, -0.022);
  ttip.add(tnail);
  hand.userData.wrist = new THREE.Vector3(left ? -0.001 : 0.001, -0.004, 0.068);
  return hand;
}

/** Forearm in a jacket sleeve, from the wrist (start) back to the elbow (end). */
export function makeForearm(parent, start, end) {
  const M = mats();
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  dir.normalize();
  const g = new THREE.Group();
  g.position.copy(start);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  parent.add(g);
  // sleeve: starts a bit past the glove cuff, widens toward the elbow
  const s0 = 0.03, sl = len - s0 + 0.08;
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.038, sl, 32, 1, false), M.sleeve);
  sleeve.position.y = s0 + sl / 2;
  g.add(sleeve);
  // turned-up cuff and a couple of folds
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.041, 0.036, 32), M.cuff);
  cuff.position.y = s0 + 0.02;
  g.add(cuff);
  for (const [y, s] of [[0.12, 1.0], [0.21, 1.06]]) {
    if (y > len) break;
    const fold = new THREE.Mesh(new THREE.TorusGeometry(0.0405 * s, 0.0035, 8, 32).rotateX(Math.PI / 2), M.sleeve);
    fold.position.y = s0 + y;
    fold.rotation.z = (Math.random() - 0.5) * 0.3;
    g.add(fold);
  }
  // bit of bare wrist between glove and cuff
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.027, 0.032, 24), M.skin);
  wrist.position.y = 0.014;
  g.add(wrist);
  return g;
}
