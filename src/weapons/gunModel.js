import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patchWorn, patchArm } from '../gfx/materials.js';
import { makeCanvas, canvasTexture } from '../util.js';
import { applySkin } from './skins.js';
import { makeHand, makeForearm, handMats } from './hands.js';

// Procedural first-person weapon models. Guns point down -Z; origin ~ trigger.
const M = {};
let flareTex = null;

export function initGunMaterials(assets) {
  M.metal = new THREE.MeshStandardMaterial({ color: 0x33353a, metalness: 0.85, roughness: 0.42 });
  M.dark = new THREE.MeshStandardMaterial({ color: 0x141518, metalness: 0.6, roughness: 0.45 });
  M.polymer = new THREE.MeshStandardMaterial({ color: 0x1e2023, metalness: 0.1, roughness: 0.7 });
  M.tan = new THREE.MeshStandardMaterial({ color: 0x8a7656, metalness: 0.1, roughness: 0.75 });
  M.olive = new THREE.MeshStandardMaterial({ color: 0x4a5236, metalness: 0.1, roughness: 0.75 });
  M.wood = new THREE.MeshStandardMaterial({ map: assets.tex.wood, color: 0xa0683a, roughness: 0.6 });
  M.glove = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 });
  M.sleeve = new THREE.MeshStandardMaterial({ color: 0x2a3122, roughness: 0.95 });
  M.skin = new THREE.MeshStandardMaterial({ color: 0x9a7058, roughness: 0.8 });
  M.orange = new THREE.MeshStandardMaterial({ color: 0xd06010, roughness: 0.6 });
  M.brass = new THREE.MeshStandardMaterial({ color: 0xb08a3a, metalness: 0.9, roughness: 0.3 });
  M.glass = new THREE.MeshStandardMaterial({ color: 0x5a8ab0, metalness: 1, roughness: 0.05, transparent: true, opacity: 0.1, depthWrite: false });
  M.lens = new THREE.MeshStandardMaterial({ color: 0x0a1a2a, metalness: 1, roughness: 0.1, emissive: 0x0a2a4a, emissiveIntensity: 0.6 });
  M.openTube = new THREE.MeshStandardMaterial({ color: 0x141518, metalness: 0.6, roughness: 0.45, side: THREE.DoubleSide });
  M.laserLens = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.1, 0.1), toneMapped: false });
  M.copper = new THREE.MeshStandardMaterial({ color: 0xb8682f, metalness: 1, roughness: 0.3 });
  M.glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 2.4, 4), toneMapped: false });
  M.pin = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 4, 0.6), toneMapped: false });
  M.bowLimb = new THREE.MeshStandardMaterial({ color: 0x2a2420, metalness: 0.2, roughness: 0.55 });
  M.string = new THREE.MeshStandardMaterial({ color: 0xd8d0b8, roughness: 0.8 });
  M.fletch = new THREE.MeshStandardMaterial({ color: 0xc02a20, roughness: 0.7, side: THREE.DoubleSide });
  for (const k of ['metal', 'dark', 'polymer', 'tan', 'olive', 'wood', 'orange', 'brass', 'copper', 'openTube', 'bowLimb']) patchWorn(M[k]);
  patchArm(M.glove, 'cloth'); patchArm(M.sleeve, 'cloth'); patchArm(M.skin, 'skin');
  flareTex = assets.tex.flare;
}

let holoTex = null;
function holoTexture() {
  if (holoTex) return holoTex;
  const [c, g] = makeCanvas(128, 128);
  g.strokeStyle = '#ff3030';
  g.fillStyle = '#ff3030';
  g.lineWidth = 5;
  g.shadowColor = '#ff0000';
  g.shadowBlur = 6;
  g.beginPath();
  g.arc(64, 64, 44, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(64, 64, 4, 0, Math.PI * 2);
  g.fill();
  for (const [x, y] of [[64, 14], [64, 114], [14, 64], [114, 64]]) {
    g.beginPath();
    g.arc(x, y, 3, 0, Math.PI * 2);
    g.fill();
  }
  holoTex = canvasTexture(c);
  return holoTex;
}

// ----------------------------------------------------------------- primitives
/** Box with softened edges; the "wear" attribute tells the material where paint rubs off. */
function boxGeo(w, h, d) {
  const s = Math.min(w, h, d);
  const g = s < 0.0035 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, s > 0.02 ? 3 : 1, Math.min(0.0055, s * 0.2));
  g.setAttribute('wear', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(Math.min(1, s / 0.014)), 1));
  return g;
}
function B(p, w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  p.add(m);
  return m;
}
function C(p, r, len, mat, x, y, z, axis = 'z', seg = 24, r2 = null, open = false) {
  const g = new THREE.CylinderGeometry(r2 ?? r, r, len, seg, 1, open);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  p.add(m);
  return m;
}
/** Barrel starting at rearZ, extending toward -Z. */
function barrel(p, r, len, mat, y, rearZ) {
  const g = new THREE.CylinderGeometry(r, r, len, 24);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -len / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(0, y, rearZ);
  p.add(m);
  return { mesh: m, rearZ, len, r, y };
}
function limb(p, a, b, r, mat) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r * 0.85, r, len, 10);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  p.add(m);
  return m;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** Rear sight notch: two posts with an open gap, so the sight line is never covered. Returns both posts. */
function notch(p, topY, z, h = 0.02, gap = 0.009) {
  return [-1, 1].map((sx) => B(p, 0.008, h, 0.008, M.dark, sx * (gap / 2 + 0.004), topY - h / 2, z));
}
const _UPY = new THREE.Vector3(0, 1, 0), _tmpV = new THREE.Vector3();
/** Cylinder of unit height that setSeg() stretches between two points (for animated strings/arms). */
function seg(p, r, mat, r2 = r) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, 1, 8), mat);
  p.add(m);
  return m;
}
function setSeg(m, a, b) {
  _tmpV.subVectors(b, a);
  const len = _tmpV.length();
  m.position.copy(a).addScaledVector(_tmpV, 0.5);
  if (len > 1e-6) m.quaternion.setFromUnitVectors(_UPY, _tmpV.multiplyScalar(1 / len));
  m.scale.set(1, Math.max(1e-4, len), 1);
}

function newInfo() {
  return {
    muzzle: V(0, 0, 0), ironY: 0, ironZ: 0, railY: 0, railZ: 0, under: V(0, 0, 0),
    rightHand: V(0, 0, 0), leftHand: V(0, 0, 0), support: null,
    irons: [], mag: null, tube: null, pump: null, bolt: null, drum: null, barrel: null,
    sightY: 0, sightZ: 0, eye: 0.25, reticles: [], laser: null, flash: null, magKind: 'box',
  };
}

/**
 * Support-hand grips. at: centre of what the hand wraps; axis: the direction the fingers curl round
 * (the thumb side); r: radius of the gripped part; dir: direction from the hand back toward the elbow, which
 * sets how the hand turns; arm: the forearm's own direction when it differs a little (a slight wrist bend).
 */
const hold = (at, r) => ({ at, r, axis: V(0, 0, -1), dir: V(-0.75, -0.3, 0.6), pose: 'guard', pad: -0.008, fz: 0.005, bend: 0.5, arm: V(-0.55, -0.55, 0.62) });
const vgrip = (at, r) => ({ at, r, axis: V(0, 1, -0.15), dir: V(-0.4, -0.5, 0.77), pose: 'hold', fz: 0.03, bend: 0.35 });
const cup = (at, tilt) => ({ at, r: 0.034, axis: V(0, Math.cos(tilt), Math.sin(tilt)), dir: V(-0.3, -0.45, 0.84), pose: 'cup', fz: 0.03, bend: 0.4, len: 0.34 });

/** Pins and screw heads on both sides of a receiver of half width hw. */
function pins(p, hw, list, r = 0.0028) {
  for (const [y, z] of list) for (const s of [-1, 1]) C(p, r, 0.0022, M.metal, s * hw, y, z, 'x', 10);
}
/** Trigger guard: front post and bottom bow. */
function guard(p, y, z, len, w = 0.007) {
  B(p, w, 0.005, len, M.dark, 0, y, z);
  B(p, w, 0.022, 0.005, M.dark, 0, y + 0.01, z - len / 2, 0.25);
}

// ----------------------------------------------------------------- weapons
function buildPistol(g) {
  const i = newInfo();
  B(g, 0.032, 0.034, 0.19, M.metal, 0, 0.045, -0.06);
  for (let k = 0; k < 6; k++) B(g, 0.0334, 0.027, 0.0036, M.dark, 0, 0.0445, 0.001 + k * 0.0062, 0.18);
  for (let k = 0; k < 4; k++) B(g, 0.0334, 0.022, 0.0036, M.dark, 0, 0.042, -0.142 + k * 0.0062, 0.18);
  B(g, 0.02, 0.004, 0.15, M.metal, 0, 0.0615, -0.065);                // flat top of the slide
  B(g, 0.005, 0.013, 0.044, M.dark, 0.0146, 0.0535, -0.055);          // ejection port...
  B(g, 0.003, 0.009, 0.038, M.brass, 0.0162, 0.053, -0.055);          // ...with the chambered round showing
  B(g, 0.004, 0.006, 0.03, M.metal, -0.0165, 0.027, -0.012);          // slide stop
  B(g, 0.004, 0.0055, 0.012, M.metal, -0.0165, 0.02, -0.072);         // takedown lever
  B(g, 0.012, 0.016, 0.006, M.dark, 0, 0.043, 0.0345);                // striker plate
  C(g, 0.0055, 0.006, M.dark, 0, 0.026, -0.153, 'z', 14);             // guide rod
  for (let k = 0; k < 3; k++) B(g, 0.022, 0.006, 0.006, M.dark, 0, 0.004, -0.115 + k * 0.012); // accessory rail
  pins(g, 0.0146, [[0.012, -0.022], [0.016, 0.012]], 0.0022);
  guard(g, -0.0185, -0.018, 0.05);
  B(g, 0.03, 0.014, 0.022, M.polymer, 0, 0.018, 0.034);               // beavertail
  B(g, 0.0325, 0.062, 0.03, M.dark, 0, -0.036, 0.031, -0.22);         // stippled grip panels
  B(g, 0.029, 0.024, 0.15, M.polymer, 0, 0.017, -0.05);
  B(g, 0.031, 0.1, 0.046, M.polymer, 0, -0.035, 0.03, -0.22);
  B(g, 0.005, 0.02, 0.006, M.metal, 0, -0.003, -0.01, 0.15);
  i.barrel = barrel(g, 0.0075, 0.012, M.dark, 0.045, -0.15);
  i.irons.push(B(g, 0.008, 0.01, 0.008, M.dark, -0.009, 0.067, 0.02));
  i.irons.push(B(g, 0.008, 0.01, 0.008, M.dark, 0.009, 0.067, 0.02));
  i.irons.push(B(g, 0.004, 0.01, 0.006, M.dark, 0, 0.067, -0.145));
  i.ironY = 0.071; i.ironZ = 0.02;
  i.railY = 0.062; i.railZ = -0.035;
  i.muzzle.set(0, 0.045, -0.162);
  i.under.set(0, 0.002, -0.1);
  const mag = new THREE.Group();
  mag.position.set(0, -0.0, 0.022);
  mag.rotation.x = -0.22;
  B(mag, 0.026, 0.1, 0.034, M.dark, 0, -0.05, 0);
  B(mag, 0.032, 0.012, 0.048, M.polymer, 0, -0.092, 0.002);
  g.add(mag);
  i.mag = mag;
  i.rightHand.set(0.002, -0.04, 0.045);
  i.support = cup(V(0, -0.04, 0.03), -0.22);
  return i;
}

function buildSMG(g) {
  const i = newInfo();
  B(g, 0.044, 0.068, 0.27, M.polymer, 0, 0.03, -0.08);
  B(g, 0.046, 0.02, 0.12, M.dark, 0, 0.0, -0.17);
  B(g, 0.005, 0.02, 0.055, M.dark, 0.0205, 0.046, -0.06);
  B(g, 0.02, 0.008, 0.012, M.metal, -0.028, 0.055, -0.15);            // charging handle
  for (let k = 0; k < 4; k++) B(g, 0.0455, 0.012, 0.018, M.dark, 0, 0.036, -0.2 + k * 0.026);
  pins(g, 0.0225, [[0.012, 0.03], [0.012, -0.03], [0.046, 0.035]]);
  guard(g, -0.038, -0.005, 0.055);
  B(g, 0.005, 0.022, 0.006, M.metal, 0, -0.018, 0.0);
  B(g, 0.022, 0.012, 0.22, M.metal, 0, 0.07, -0.09);
  for (let k = 0; k < 10; k++) B(g, 0.024, 0.004, 0.008, M.dark, 0, 0.078, -0.19 + k * 0.021);
  i.barrel = barrel(g, 0.011, 0.1, M.dark, 0.035, -0.215);
  B(g, 0.03, 0.03, 0.03, M.dark, 0, 0.035, -0.2);
  B(g, 0.032, 0.095, 0.04, M.polymer, 0, -0.045, 0.035, -0.22);
  const mag = new THREE.Group();
  mag.position.set(0, -0.005, -0.1);
  mag.rotation.x = 0.12;
  B(mag, 0.03, 0.15, 0.036, M.dark, 0, -0.075, 0);
  B(mag, 0.034, 0.01, 0.04, M.polymer, 0, -0.152, 0);
  g.add(mag);
  i.mag = mag;
  B(g, 0.01, 0.03, 0.2, M.metal, 0.014, 0.035, 0.16);
  B(g, 0.01, 0.03, 0.2, M.metal, -0.014, 0.035, 0.16);
  B(g, 0.042, 0.09, 0.016, M.polymer, 0, 0.02, 0.265);
  i.irons.push(B(g, 0.005, 0.02, 0.005, M.dark, 0, 0.084, -0.19));
  i.irons.push(...notch(g, 0.097, 0.01));
  i.ironY = 0.093; i.ironZ = 0.01;
  i.railY = 0.076; i.railZ = -0.08;
  i.muzzle.set(0, 0.035, -0.315);
  i.under.set(0, -0.012, -0.18);
  i.rightHand.set(0, -0.042, 0.05);
  i.support = hold(V(0, 0.022, -0.165), 0.036);
  return i;
}

function buildRifle(g) {
  const i = newInfo();
  B(g, 0.038, 0.055, 0.2, M.metal, 0, 0.02, -0.03);
  B(g, 0.042, 0.05, 0.27, M.metal, 0, 0.065, -0.06);
  B(g, 0.052, 0.056, 0.26, M.tan, 0, 0.06, -0.32);
  B(g, 0.005, 0.02, 0.06, M.dark, 0.0195, 0.072, -0.05);              // ejection port and dust cover
  B(g, 0.006, 0.005, 0.064, M.metal, 0.0205, 0.0595, -0.05);
  B(g, 0.04, 0.012, 0.02, M.dark, 0, 0.083, 0.07);                    // charging handle
  C(g, 0.007, 0.012, M.metal, 0.024, 0.058, 0.02, 'x', 12);           // forward assist
  B(g, 0.036, 0.03, 0.068, M.metal, 0, -0.006, -0.07);                // magazine well
  B(g, 0.004, 0.006, 0.018, M.dark, -0.02, 0.022, 0.03, 0, 0, 0);     // selector
  pins(g, 0.0192, [[0.032, -0.115], [0.03, 0.055], [0.01, 0.02]]);
  guard(g, -0.027, 0.002, 0.058);
  B(g, 0.005, 0.022, 0.006, M.metal, 0, -0.012, 0.008);
  for (let k = 0; k < 5; k++) for (const s of [-1, 1]) B(g, 0.004, 0.011, 0.03, M.dark, s * 0.0255, 0.045, -0.42 + k * 0.047); // vents
  for (let k = 0; k < 6; k++) B(g, 0.054, 0.008, 0.018, M.dark, 0, 0.06, -0.41 + k * 0.035);
  i.barrel = barrel(g, 0.0095, 0.17, M.dark, 0.062, -0.45);
  B(g, 0.02, 0.035, 0.02, M.dark, 0, 0.085, -0.44);
  B(g, 0.024, 0.008, 0.26, M.dark, 0, 0.094, -0.08);
  for (let k = 0; k < 12; k++) B(g, 0.026, 0.005, 0.009, M.metal, 0, 0.1, -0.2 + k * 0.021);
  i.irons.push(B(g, 0.004, 0.03, 0.004, M.dark, 0, 0.115, -0.44));
  i.irons.push(B(g, 0.016, 0.012, 0.04, M.dark, 0, 0.11, -0.44));
  i.irons.push(...notch(g, 0.13, 0.02, 0.03, 0.01));
  i.ironY = 0.128; i.ironZ = 0.02;
  i.railY = 0.1; i.railZ = -0.07;
  B(g, 0.032, 0.1, 0.042, M.polymer, 0, -0.04, 0.05, -0.25);
  const mag = new THREE.Group();
  mag.position.set(0, 0.0, -0.07);
  B(mag, 0.03, 0.09, 0.06, M.dark, 0, -0.045, 0);
  B(mag, 0.03, 0.085, 0.058, M.dark, 0, -0.115, -0.018, 0.3);
  g.add(mag);
  i.mag = mag;
  C(g, 0.014, 0.12, M.dark, 0, 0.05, 0.12);
  B(g, 0.042, 0.075, 0.18, M.polymer, 0, 0.035, 0.24);
  B(g, 0.044, 0.088, 0.02, M.dark, 0, 0.03, 0.335);
  B(g, 0.012, 0.012, 0.03, M.dark, 0.02, 0.07, 0.04);
  i.muzzle.set(0, 0.062, -0.62);
  i.under.set(0, 0.03, -0.34);
  i.rightHand.set(0, -0.035, 0.06);
  i.support = hold(V(0, 0.06, -0.31), 0.029);
  return i;
}

function buildShotgun(g) {
  const i = newInfo();
  B(g, 0.046, 0.072, 0.22, M.metal, 0, 0.04, -0.02);
  B(g, 0.005, 0.024, 0.075, M.dark, 0.0215, 0.052, -0.04);
  pins(g, 0.0235, [[0.02, 0.05], [0.018, -0.06], [0.055, 0.07]], 0.0034);
  guard(g, -0.022, 0.02, 0.06);
  B(g, 0.005, 0.022, 0.006, M.dark, 0, -0.006, 0.02);
  i.barrel = barrel(g, 0.013, 0.52, M.metal, 0.065, -0.13);
  i.tube = C(g, 0.012, 0.42, M.dark, 0, 0.034, -0.34);
  B(g, 0.008, 0.004, 0.5, M.dark, 0, 0.08, -0.38);
  const bead = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), M.brass);
  bead.position.set(0, 0.084, -0.62);
  g.add(bead);
  i.irons.push(bead);
  i.ironY = 0.084; i.ironZ = -0.06;
  const pump = new THREE.Group();
  pump.position.set(0, 0.034, -0.3);
  B(pump, 0.054, 0.048, 0.17, M.wood, 0, 0, 0);
  for (let k = 0; k < 5; k++) B(pump, 0.056, 0.006, 0.01, M.dark, 0, -0.005, -0.06 + k * 0.03);
  g.add(pump);
  i.pump = pump;
  B(g, 0.04, 0.065, 0.1, M.wood, 0, 0.01, 0.12, -0.35);
  B(g, 0.044, 0.09, 0.22, M.wood, 0, 0.005, 0.27, 0.1);
  B(g, 0.046, 0.096, 0.02, M.dark, 0, -0.005, 0.385, 0.1);
  B(g, 0.006, 0.006, 0.05, M.metal, 0, -0.008, 0.0);
  i.railY = 0.077; i.railZ = -0.02;
  i.muzzle.set(0, 0.065, -0.65);
  i.under.set(0, 0.012, -0.52);
  i.rightHand.set(0, -0.025, 0.11);
  i.support = hold(V(0, 0.034, -0.3), 0.028);
  i.magKind = 'tube';
  return i;
}

function buildSniper(g) {
  const i = newInfo();
  C(g, 0.02, 0.25, M.metal, 0, 0.05, -0.05);
  i.barrel = barrel(g, 0.012, 0.58, M.dark, 0.05, -0.17);
  B(g, 0.05, 0.05, 0.42, M.olive, 0, 0.02, -0.21);
  B(g, 0.045, 0.09, 0.06, M.olive, 0, -0.025, 0.08, -0.3);
  B(g, 0.046, 0.12, 0.24, M.olive, 0, 0.012, 0.23);
  B(g, 0.04, 0.03, 0.14, M.olive, 0, 0.075, 0.22);
  B(g, 0.048, 0.125, 0.02, M.dark, 0, 0.01, 0.355);
  B(g, 0.006, 0.006, 0.05, M.metal, 0, -0.012, 0.02);
  const bolt = new THREE.Group();
  bolt.position.set(0.02, 0.05, 0.05);
  C(bolt, 0.004, 0.05, M.metal, 0.025, 0, 0, 'x');
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), M.metal);
  knob.position.set(0.05, 0, 0);
  bolt.add(knob);
  g.add(bolt);
  i.bolt = bolt;
  const mag = new THREE.Group();
  mag.position.set(0, -0.005, -0.06);
  B(mag, 0.034, 0.05, 0.07, M.dark, 0, -0.025, 0);
  g.add(mag);
  i.mag = mag;
  B(g, 0.024, 0.008, 0.22, M.dark, 0, 0.074, -0.05);
  i.irons.push(B(g, 0.004, 0.03, 0.004, M.dark, 0, 0.072, -0.72));
  i.irons.push(...notch(g, 0.097, 0.06));
  i.ironY = 0.093; i.ironZ = 0.06;
  i.railY = 0.078; i.railZ = -0.05;
  i.muzzle.set(0, 0.05, -0.75);
  i.under.set(0, -0.006, -0.36);
  i.rightHand.set(0, -0.035, 0.095);
  i.support = hold(V(0, 0.02, -0.28), 0.027);
  return i;
}

function buildLMG(g) {
  const i = newInfo();
  B(g, 0.07, 0.1, 0.32, M.dark, 0, 0.04, -0.05);
  B(g, 0.072, 0.03, 0.2, M.metal, 0, 0.105, -0.03);
  C(g, 0.025, 0.3, M.metal, 0, 0.055, -0.36);
  for (let k = 0; k < 5; k++) C(g, 0.026, 0.012, M.dark, 0, 0.055, -0.25 - k * 0.05);
  i.barrel = barrel(g, 0.011, 0.2, M.dark, 0.055, -0.51);
  // side carry handle (kept off the sight line)
  B(g, 0.03, 0.012, 0.012, M.dark, -0.047, 0.095, -0.15);
  B(g, 0.03, 0.012, 0.012, M.dark, -0.047, 0.095, -0.25);
  B(g, 0.016, 0.016, 0.125, M.polymer, -0.066, 0.095, -0.2);
  const mag = new THREE.Group();
  mag.position.set(0, -0.01, -0.07);
  B(mag, 0.1, 0.1, 0.13, M.olive, -0.01, -0.06, 0);
  B(mag, 0.03, 0.01, 0.05, M.brass, 0.045, 0.0, 0);
  g.add(mag);
  i.mag = mag;
  B(g, 0.034, 0.1, 0.044, M.polymer, 0, -0.05, 0.09, -0.25);
  B(g, 0.05, 0.08, 0.24, M.polymer, 0, 0.035, 0.24);
  B(g, 0.052, 0.09, 0.02, M.dark, 0, 0.03, 0.365);
  C(g, 0.005, 0.25, M.metal, 0.016, 0.025, -0.42);
  C(g, 0.005, 0.25, M.metal, -0.016, 0.025, -0.42);
  i.irons.push(B(g, 0.006, 0.06, 0.006, M.dark, 0, 0.1, -0.48));
  i.irons.push(B(g, 0.0065, 0.008, 0.0065, M.orange, 0, 0.127, -0.48));
  i.irons.push(...notch(g, 0.139, 0.05, 0.03));
  i.ironY = 0.135; i.ironZ = 0.05;
  i.railY = 0.12; i.railZ = -0.05;
  i.muzzle.set(0, 0.055, -0.71);
  i.under.set(0, 0.025, -0.36);
  i.rightHand.set(0, -0.045, 0.1);
  i.support = hold(V(0, 0.055, -0.34), 0.028);
  return i;
}

function buildGL(g) {
  const i = newInfo();
  B(g, 0.04, 0.05, 0.18, M.dark, 0, 0.01, -0.02);
  const drum = new THREE.Group();
  drum.position.set(0, 0.025, -0.1);
  C(drum, 0.058, 0.11, M.olive, 0, 0, 0, 'z', 18);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    C(drum, 0.014, 0.112, M.dark, Math.cos(a) * 0.034, Math.sin(a) * 0.034, 0, 'z', 10);
  }
  g.add(drum);
  i.drum = drum;
  C(g, 0.032, 0.3, M.metal, 0, 0.045, -0.31);
  C(g, 0.025, 0.004, M.dark, 0, 0.045, -0.461);
  i.barrel = { mesh: null };
  B(g, 0.034, 0.095, 0.042, M.polymer, 0, -0.05, 0.06, -0.2);
  B(g, 0.03, 0.08, 0.035, M.polymer, 0, -0.03, -0.28);
  B(g, 0.04, 0.07, 0.2, M.polymer, 0, 0.03, 0.2);
  B(g, 0.022, 0.008, 0.14, M.dark, 0, 0.081, -0.24);
  i.irons.push(...notch(g, 0.108, -0.04, 0.03, 0.012));
  i.irons.push(B(g, 0.004, 0.025, 0.004, M.dark, 0, 0.09, -0.43));
  i.ironY = 0.104; i.ironZ = -0.04;
  i.railY = 0.085; i.railZ = -0.24;
  i.muzzle.set(0, 0.045, -0.47);
  i.under.set(0, -0.0, -0.36);
  i.rightHand.set(0, -0.045, 0.075);
  i.support = vgrip(V(0, -0.04, -0.28), 0.017);
  i.magKind = 'drum';
  return i;
}

function buildMagnum(g) {
  const i = newInfo();
  B(g, 0.03, 0.05, 0.1, M.metal, 0, 0.037, -0.02);                 // frame
  B(g, 0.032, 0.016, 0.06, M.metal, 0, 0.068, -0.03);              // top strap
  const crane = new THREE.Group();                                  // swings the cylinder out to the left
  crane.position.set(-0.012, 0.018, -0.03);
  const cyl = new THREE.Group();
  cyl.position.set(0.012, 0.022, 0);
  C(cyl, 0.025, 0.056, M.metal, 0, 0, 0, 'z', 18);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    C(cyl, 0.0075, 0.058, M.dark, Math.cos(a) * 0.0145, Math.sin(a) * 0.0145, 0, 'z', 8);
    C(cyl, 0.004, 0.06, M.dark, Math.cos(a + 0.52) * 0.026, Math.sin(a + 0.52) * 0.026, 0, 'z', 6);
  }
  crane.add(cyl);
  g.add(crane);
  i.cylinder = cyl;
  i.crane = crane;
  i.barrel = barrel(g, 0.0095, 0.17, M.metal, 0.054, -0.06);
  B(g, 0.02, 0.022, 0.165, M.metal, 0, 0.035, -0.142);             // full underlug
  B(g, 0.012, 0.007, 0.17, M.dark, 0, 0.067, -0.145);              // vent rib
  i.irons.push(B(g, 0.004, 0.012, 0.012, M.orange, 0, 0.075, -0.22));
  i.irons.push(B(g, 0.006, 0.008, 0.008, M.dark, -0.007, 0.075, 0.012));
  i.irons.push(B(g, 0.006, 0.008, 0.008, M.dark, 0.007, 0.075, 0.012));
  i.ironY = 0.079; i.ironZ = 0.012;
  i.railY = 0.071; i.railZ = -0.06;
  const hammer = B(g, 0.008, 0.022, 0.014, M.dark, 0, 0.066, 0.034, -0.5);
  i.hammer = hammer;
  B(g, 0.004, 0.018, 0.006, M.dark, 0, 0.0, -0.005);               // trigger
  B(g, 0.006, 0.004, 0.045, M.metal, 0, -0.013, -0.01);            // trigger guard
  B(g, 0.03, 0.105, 0.046, M.wood, 0, -0.035, 0.05, -0.32);        // grip
  B(g, 0.032, 0.012, 0.05, M.metal, 0, -0.088, 0.066, -0.32);
  i.muzzle.set(0, 0.054, -0.232);
  i.under.set(0, 0.021, -0.17);
  i.rightHand.set(0.002, -0.035, 0.058);
  i.support = cup(V(0, -0.04, 0.05), -0.32);
  i.magKind = 'revolver';
  return i;
}

function buildBow(g) {
  const i = newInfo();
  const bow = new THREE.Group();
  bow.rotation.z = 0.22; // slight cant
  g.add(bow);
  const RZ = -0.3;                                                 // riser plane
  B(bow, 0.028, 0.2, 0.04, M.bowLimb, 0, 0, RZ);
  B(bow, 0.032, 0.085, 0.046, M.wood, 0, -0.035, RZ + 0.004);      // grip
  B(bow, 0.012, 0.012, 0.03, M.dark, -0.018, 0.012, RZ);           // arrow rest
  // sight bracket sticking out to the right of the riser, so the riser stays left of the aim point
  B(bow, 0.05, 0.008, 0.012, M.dark, 0.03, 0.022, RZ - 0.027);
  B(bow, 0.003, 0.014, 0.004, M.dark, 0.055, 0.031, RZ - 0.027);          // thin pin post below the dot
  const hood = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.0022, 6, 24), M.dark);
  hood.position.set(0.055, 0.04, RZ - 0.027);
  bow.add(hood);
  const pin = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 8, 6), M.pin);
  pin.position.set(0.055, 0.04, RZ - 0.027);
  bow.add(pin);
  const tipTop = V(0, 0.43, RZ + 0.1), tipBot = V(0, -0.43, RZ + 0.1);
  for (const sgn of [1, -1]) {
    const curve = new THREE.QuadraticBezierCurve3(V(0, 0.09 * sgn, RZ), V(0, 0.3 * sgn, RZ - 0.05), sgn > 0 ? tipTop : tipBot);
    bow.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.011, 6, false), M.bowLimb));
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), M.dark);
    tip.position.copy(sgn > 0 ? tipTop : tipBot);
    bow.add(tip);
  }
  const s1 = seg(bow, 0.0022, M.string), s2 = seg(bow, 0.0022, M.string);
  // arrow
  const arrow = new THREE.Group();
  const shaft = C(arrow, 0.0035, 0.72, M.dark, 0, 0, -0.36, 'z', 6);
  void shaft;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.045, 4), M.metal);
  head.rotation.x = -Math.PI / 2;
  head.position.set(0, 0, -0.74);
  arrow.add(head);
  for (let k = 0; k < 3; k++) {
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.018, 0.07), M.fletch);
    fl.rotation.set(Math.PI / 2, (k / 3) * Math.PI * 2, 0, 'ZXY');
    fl.rotation.z = (k / 3) * Math.PI * 2;
    fl.position.set(Math.cos((k / 3) * Math.PI * 2) * 0.009, Math.sin((k / 3) * Math.PI * 2) * 0.009, -0.06);
    arrow.add(fl);
  }
  bow.add(arrow);
  // right hand draws the string
  const rGlove = makeHand('draw');
  rGlove.rotation.set(-0.15, 0.55, 0);
  bow.add(rGlove);
  const rArm = seg(bow, 0.045, handMats().sleeve, 0.054);
  const _w = V();
  const nock = V();
  i.setDraw = (k, arrowVisible = true, arrowDrop = 0) => {
    nock.set(0, 0, RZ + 0.1 + k * 0.28);
    setSeg(s1, tipTop, nock);
    setSeg(s2, nock, tipBot);
    arrow.position.set(-0.008, -arrowDrop, nock.z);
    arrow.visible = arrowVisible;
    rGlove.position.set(0.034, -0.012, nock.z + 0.05);
    rGlove.updateMatrix();
    _w.copy(rGlove.userData.wrist).applyMatrix4(rGlove.matrix);
    setSeg(rArm, _w, V(0.16 + k * 0.05, -0.2, nock.z + 0.38));
  };
  i.setDraw(0);
  i.arrow = arrow;
  i.barrel = { mesh: null };
  i.ironX = 0.055; i.ironY = 0.04; i.ironZ = RZ - 0.027;
  i.bowArms = [rGlove, rArm];
  i.railY = 0.05; i.railZ = RZ;
  i.muzzle.set(0, 0, RZ - 0.45);
  i.under.set(0, -0.1, RZ);
  i.support = { ...vgrip(V(0, -0.035, RZ + 0.004), 0.02), dir: V(-0.3, -0.32, 0.9), len: 0.42 };
  i.noRightHand = true;
  i.magKind = 'bow';
  i.bowGroup = bow;
  return i;
}

function buildTesla(g) {
  const i = newInfo();
  B(g, 0.05, 0.075, 0.27, M.dark, 0, 0.03, -0.06);                 // body
  B(g, 0.056, 0.02, 0.2, M.metal, 0, 0.077, -0.07);                 // top housing
  for (let k = 0; k < 4; k++) B(g, 0.058, 0.006, 0.012, M.copper, 0, 0.077, -0.15 + k * 0.035);
  C(g, 0.008, 0.2, M.copper, 0, 0.035, -0.29);                       // emitter rod
  for (let k = 0; k < 4; k++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.032 - k * 0.004, 0.0055, 8, 20), M.copper);
    ring.position.set(0, 0.035, -0.22 - k * 0.04);
    g.add(ring);
  }
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.019, 14, 10), M.glow);
  orb.position.set(0, 0.035, -0.4);
  g.add(orb);
  i.orb = orb;
  // side coils (glowing)
  for (const sx of [-1, 1]) {
    C(g, 0.012, 0.11, M.copper, sx * 0.034, 0.035, -0.08, 'z', 10);
    C(g, 0.0125, 0.02, M.glow, sx * 0.034, 0.035, -0.08, 'z', 10);
  }
  i.barrel = { mesh: null };
  B(g, 0.032, 0.1, 0.042, M.polymer, 0, -0.045, 0.06, -0.25);       // grip
  B(g, 0.04, 0.07, 0.17, M.polymer, 0, 0.03, 0.2);                   // stock
  B(g, 0.042, 0.08, 0.02, M.dark, 0, 0.025, 0.29);
  // battery magazine
  const mag = new THREE.Group();
  mag.position.set(0, -0.005, -0.08);
  B(mag, 0.036, 0.1, 0.05, M.dark, 0, -0.05, 0);
  B(mag, 0.038, 0.06, 0.012, M.glow, 0, -0.05, -0.02);
  g.add(mag);
  i.mag = mag;
  i.irons.push(B(g, 0.004, 0.02, 0.004, M.dark, 0, 0.097, -0.16));
  i.irons.push(...notch(g, 0.107, 0.02, 0.02));
  i.ironY = 0.103; i.ironZ = 0.02;
  i.railY = 0.087; i.railZ = -0.07;
  i.muzzle.set(0, 0.035, -0.4);
  i.under.set(0, -0.005, -0.2);
  i.rightHand.set(0, -0.042, 0.065);
  i.support = hold(V(0, 0.03, -0.165), 0.04);
  return i;
}

const BUILDERS = { magnum: buildMagnum, bow: buildBow, tesla: buildTesla, pistol: buildPistol, smg: buildSMG, rifle: buildRifle, shotgun: buildShotgun, sniper: buildSniper, lmg: buildLMG, gl: buildGL };

// ----------------------------------------------------------------- attachments
function addOptic(g, i, id, eyeBase) {
  const y = i.railY, z = i.railZ;
  if (id === 'iron') {
    i.sightX = i.ironX || 0;
    i.sightY = i.ironY;
    i.sightZ = i.ironZ;
    i.eye = eyeBase;
    return;
  }
  i.irons.forEach((m) => (m.visible = false));
  if (id === 'reddot') {
    B(g, 0.024, 0.012, 0.036, M.dark, 0, y + 0.006, z);
    const cy = y + 0.03;
    C(g, 0.018, 0.04, M.openTube, 0, cy, z, 'z', 18, null, true);
    B(g, 0.008, 0.008, 0.012, M.dark, 0.018, cy, z);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.017, 18), M.glass);
    glass.position.set(0, cy, z - 0.015);
    g.add(glass);
    const dotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.15, 0.1), toneMapped: false, transparent: true, opacity: 0 });
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0009, 12), dotMat);
    dot.position.set(0, cy, z - 0.01);
    g.add(dot);
    i.reticles.push(dotMat);
    i.sightY = cy;
    i.sightZ = z + 0.02;
    i.eye = 0.28;
  } else if (id === 'holo') {
    B(g, 0.032, 0.012, 0.06, M.dark, 0, y + 0.006, z);
    const cy = y + 0.028;
    B(g, 0.036, 0.006, 0.05, M.dark, 0, cy + 0.016, z);
    B(g, 0.005, 0.036, 0.05, M.dark, 0.0175, cy, z);
    B(g, 0.005, 0.036, 0.05, M.dark, -0.0175, cy, z);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.028), M.glass);
    glass.position.set(0, cy, z - 0.022);
    g.add(glass);
    const rMat = new THREE.MeshBasicMaterial({ map: holoTexture(), color: new THREE.Color(3, 0.3, 0.3), toneMapped: false, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const ret = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.014), rMat);
    ret.position.set(0, cy, z - 0.018);
    g.add(ret);
    i.reticles.push(rMat);
    i.sightY = cy;
    i.sightZ = z + 0.025;
    i.eye = 0.27;
  } else if (id === 'acog' || id === 'sniper') {
    const big = id === 'sniper';
    const cy = y + (big ? 0.036 : 0.03);
    const len = big ? 0.28 : 0.12;
    for (const dz of big ? [-0.06, 0.07] : [-0.03, 0.03]) {
      B(g, 0.022, cy - y, 0.014, M.dark, 0, y + (cy - y) / 2, z + dz);
      C(g, (big ? 0.017 : 0.018), 0.014, M.dark, 0, cy, z + dz);
    }
    C(g, big ? 0.015 : 0.016, len, M.dark, 0, cy, z);
    C(g, big ? 0.026 : 0.021, big ? 0.07 : 0.035, M.dark, 0, cy, z - len / 2 - (big ? 0.03 : 0.012), 'z', 18, big ? 0.016 : 0.017);
    C(g, big ? 0.019 : 0.018, big ? 0.06 : 0.03, M.dark, 0, cy, z + len / 2 + 0.02, 'z', 16);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(big ? 0.024 : 0.019, 20), M.lens);
    lens.position.set(0, cy, z - len / 2 - (big ? 0.066 : 0.03));
    lens.rotation.y = Math.PI;
    g.add(lens);
    const rl = new THREE.Mesh(new THREE.CircleGeometry(big ? 0.017 : 0.016, 20), M.lens);
    rl.position.set(0, cy, z + len / 2 + (big ? 0.051 : 0.036));
    g.add(rl);
    if (big) {
      C(g, 0.009, 0.022, M.dark, 0, cy + 0.024, z, 'y');
      C(g, 0.009, 0.022, M.dark, 0.024, cy, z, 'x');
    }
    i.sightY = cy;
    i.sightZ = z + len / 2 + 0.05;
    i.eye = 0.1;
  }
}

function addMuzzle(g, i, id, pistol) {
  const m = i.muzzle;
  if (id === 'suppressor') {
    const len = pistol ? 0.12 : 0.17;
    C(g, pistol ? 0.015 : 0.02, len, M.dark, 0, m.y, m.z - len / 2, 'z', 16);
    m.z -= len;
  } else if (id === 'comp') {
    C(g, 0.015, 0.05, M.metal, 0, m.y, m.z - 0.025, 'z', 12);
    for (const s of [-1, 1]) B(g, 0.004, 0.012, 0.03, M.dark, s * 0.014, m.y + 0.004, m.z - 0.025);
    m.z -= 0.05;
  } else if (id === 'choke') {
    C(g, 0.017, 0.045, M.metal, 0, m.y, m.z - 0.022, 'z', 14, 0.015);
    m.z -= 0.045;
  }
}

function addBarrel(g, i, id) {
  if (!i.barrel || !i.barrel.mesh) return;
  if (id === 'long') {
    const b = i.barrel;
    const ext = barrel(g, b.r * 1.08, 0.13, M.dark, b.y, i.muzzle.z);
    C(g, b.r * 1.5, 0.02, M.metal, 0, b.y, i.muzzle.z - 0.01, 'z', 12);
    i.muzzle.z -= 0.13;
    return ext;
  }
  if (id === 'short') {
    const b = i.barrel;
    const keep = 0.45;
    b.mesh.scale.z = keep;
    i.muzzle.z += b.len * (1 - keep);
  }
}

function addUnder(g, i, id) {
  const u = i.under;
  if (id === 'vgrip') {
    B(g, 0.024, 0.012, 0.04, M.dark, 0, u.y - 0.004, u.z);
    B(g, 0.024, 0.075, 0.03, M.polymer, 0, u.y - 0.045, u.z);
    i.support = vgrip(V(0, u.y - 0.05, u.z), 0.016);
  } else if (id === 'agrip') {
    B(g, 0.024, 0.026, 0.075, M.polymer, 0, u.y - 0.02, u.z, 0.45);
    // heel of the hand pressed against the back of the angled grip
    if (i.support) i.support.at.z = u.z + 0.055;
  } else if (id === 'laser') {
    const lx = 0, ly = u.y - 0.016, lz = u.z;
    B(g, 0.02, 0.022, 0.055, M.dark, lx, ly, lz);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.005, 10), M.laserLens);
    lens.position.set(lx, ly, lz - 0.0281);
    lens.rotation.y = Math.PI;
    g.add(lens);
    const len = 30;
    const bg = new THREE.CylinderGeometry(0.0012, 0.0045, len, 6, 1, true);
    bg.rotateX(Math.PI / 2);
    bg.translate(0, 0, -len / 2);
    const beam = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.05, 0.05), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    beam.position.set(lx, ly, lz - 0.03);
    g.add(beam);
    i.laser = beam;
  }
}

function addMag(g, i, id, weaponId) {
  if (id === 'std') return;
  if (i.magKind === 'tube') {
    if (id === 'ext' && i.tube) {
      i.tube.scale.y = 1; // geometry already rotated; extend along z by scaling z
      i.tube.scale.z = 1.25;
      i.tube.position.z -= 0.05;
    }
    return;
  }
  if (!i.mag) return;
  if (id === 'ext') {
    i.mag.scale.y = weaponId === 'lmg' ? 1 : 1.5;
  } else if (id === 'drum') {
    i.mag.clear();
    const big = weaponId === 'lmg';
    B(i.mag, 0.028, 0.04, 0.034, M.dark, 0, -0.02, 0);
    C(i.mag, big ? 0.075 : 0.055, big ? 0.08 : 0.055, M.dark, 0, big ? -0.08 : -0.07, 0, 'x', 22);
    C(i.mag, big ? 0.03 : 0.022, (big ? 0.08 : 0.055) + 0.004, M.metal, 0, big ? -0.08 : -0.07, 0, 'x', 12);
  } else if (id === 'fast') {
    const bottom = { pistol: -0.1, smg: -0.16, rifle: -0.155, sniper: -0.055, lmg: -0.115 }[weaponId] ?? -0.15;
    B(i.mag, 0.018, 0.014, 0.024, M.orange, 0, bottom, 0);
  }
}

function addArms(g, i) {
  const rh = i.rightHand, lh = i.leftHand;
  const wristOf = (h) => { h.updateMatrix(); return h.userData.wrist.clone().applyMatrix4(h.matrix); };
  if (!i.noRightHand) {
    // shooting hand wrapped round the pistol grip, index finger on the trigger
    const r = makeHand('grip');
    r.position.copy(rh).add(V(0.027, 0.004, 0.012));
    r.rotation.set(-0.22, 0.32, 0.04);
    g.add(r);
    makeForearm(g, wristOf(r), V(0.1, -0.24, 0.42));
    i.rightHandMesh = r;
  }
  const arm = new THREE.Group();
  const parent = i.bowGroup || g;
  parent.add(arm);
  // support hand: lined up with its forearm (only a slight bend at the wrist), palm against the
  // gripped part, fingers curled round it
  const S = i.support;
  const l = makeHand(S.pose, true);
  const Y0 = S.axis.clone().normalize(), D = S.dir.clone().normalize();
  const Zp = D.clone().addScaledVector(Y0, -D.dot(Y0)).normalize();
  const Z = Zp.lerp(D, S.bend).normalize();
  const Y = Y0.clone().addScaledVector(Z, -Y0.dot(Z)).normalize();
  const X = new THREE.Vector3().crossVectors(Y, Z);
  l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
  l.position.copy(S.at).addScaledVector(X, -(S.r + (S.pad ?? 0.0135))).addScaledVector(Z, S.fz).addScaledVector(Y, S.fy || 0);
  arm.add(l);
  const w = wristOf(l);
  makeForearm(arm, w, w.clone().addScaledVector(S.arm ? S.arm.clone().normalize() : D, S.len || 0.4));
  i.leftHand.copy(l.position);
  // spare magazine / speed loader the left hand carries during reloads
  const spare = new THREE.Group();
  spare.visible = false;
  if (i.mag) {
    const copy = i.mag.clone(true);
    copy.position.set(0, 0, 0);
    copy.rotation.set(0, 0, 0);
    spare.add(copy);
  } else if (i.magKind === 'revolver') {
    C(spare, 0.02, 0.03, M.dark, 0, 0, 0, 'z', 12);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      C(spare, 0.0055, 0.03, M.brass, Math.cos(a) * 0.0145, Math.sin(a) * 0.0145, -0.012, 'z', 6);
    }
  }
  else if (i.magKind === 'tube') {
    const sh = C(spare, 0.0095, 0.05, new THREE.MeshStandardMaterial({ color: 0xa82020, roughness: 0.6 }), 0, 0, 0, 'z', 10);
    C(sh, 0.0098, 0.014, M.brass, 0, -0.018, 0, 'y', 10);
  }
  arm.add(spare);
  i.magLen = 0.1;
  if (i.mag) {
    const box = new THREE.Box3().setFromObject(spare);
    i.magLen = Math.max(0.04, -box.min.y);
    i.magRot = i.mag.rotation.clone();
  }
  i.leftHandMesh = l;
  i.leftArm = arm;
  i.spare = spare;
}

function addFlash(g, i) {
  if (!flareTex) return;
  const mat = new THREE.SpriteMaterial({ map: flareTex, color: new THREE.Color(4, 2.6, 1.4), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, transparent: true });
  if (i.orb) mat.color.setRGB(1.2, 3, 5);
  const s = new THREE.Sprite(mat);
  s.position.copy(i.muzzle).add(V(0, 0, -0.03));
  s.visible = false;
  g.add(s);
  i.flash = s;
}

/** Build a complete gun group for a weapon id and loadout. */
/** Everything the animations hold on to: found in the info object, its arrays and small records. */
function heldParts(v, out = new Set(), depth = 0) {
  if (!v || typeof v !== 'object' || depth > 3) return out;
  if (v.isObject3D) out.add(v);
  else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) for (const x of Object.values(v)) heldParts(x, out, depth + 1);
  return out;
}

/** Fuse the small pieces that never move on their own: one mesh per material in each group. */
function mergeParts(g, info) {
  const held = heldParts(info), groups = [];
  g.traverse((o) => groups.push(o));
  for (const parent of groups) {
    const sets = new Map();
    for (const m of parent.children) {
      if (!m.isMesh || !m.visible || m.children.length || held.has(m) || Array.isArray(m.material) || m.material.transparent) continue;
      m.updateMatrix();
      if (m.matrix.determinant() <= 0) continue; // mirrored: its faces would turn inside out
      const key = m.material.uuid + Object.keys(m.geometry.attributes).sort();
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(m);
    }
    for (const list of sets.values()) {
      if (list.length < 2) continue;
      const geo = mergeGeometries(list.map((m) => { const c = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); c.clearGroups(); return c.applyMatrix4(m.matrix); }));
      if (!geo) continue;
      list.forEach((m) => m.removeFromParent());
      parent.add(new THREE.Mesh(geo, list[0].material));
    }
  }
}

export function buildGun(id, loadout, { arms = true, eyeBase = 0.25 } = {}) {
  const g = new THREE.Group();
  const i = BUILDERS[id](g);
  addBarrel(g, i, loadout.barrel);
  addMuzzle(g, i, loadout.muzzle, id === 'pistol');
  addOptic(g, i, loadout.optic, eyeBase);
  addUnder(g, i, loadout.under);
  addMag(g, i, loadout.mag, id);
  applySkin(g, loadout.skin, M);
  if (arms) addArms(g, i);
  else if (i.bowArms) i.bowArms.forEach((m) => (m.visible = false));
  if (!i.setDraw) mergeParts(g, i); // (the bow bends: its pieces stay separate)
  addFlash(g, i);
  if (i.mag) i.magHome = i.mag.position.clone();
  if (i.pump) i.pumpHome = i.pump.position.clone();
  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
      o.frustumCulled = false;
    }
  });
  g.userData.info = i;
  return { group: g, info: i };
}

export function disposeGun(group) {
  group.traverse((o) => {
    if (o.isMesh) o.geometry.dispose();
  });
}
