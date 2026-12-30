// Lighter versions of downloaded models: the same vertices (so the same skinning and buffers) with
// fewer triangles between them.
import * as THREE from 'three';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

/** Zombie bodies: triangles per level, and the camera distance (metres, for a 1.8 m body) it starts at. */
const LEVELS = [{ tris: 15000, from: 0 }, { tris: 5000, from: 8 }, { tris: 1900, from: 19 }];

const count = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

/** A copy of an indexed geometry reduced to `keep` (0..1) of its triangles, sharing its vertices. */
function reduced(g, keep, error) {
  if (keep >= 1 || !g.index) return g;
  const p = g.attributes.position, idx = new Uint32Array(g.index.array), pos = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { pos[i * 3] = p.getX(i); pos[i * 3 + 1] = p.getY(i); pos[i * 3 + 2] = p.getZ(i); }
  const [index] = MeshoptSimplifier.simplify(idx, pos, 3, Math.floor(g.index.count * keep / 3) * 3, error);
  const l = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) l.setAttribute(k, a);
  l.setIndex(new THREE.BufferAttribute(p.count > 65535 ? index : new Uint16Array(index), 1));
  l.boundingSphere = g.boundingSphere;
  l.boundingBox = g.boundingBox;
  return l;
}

const meshesOf = (scene) => { const l = []; scene.traverse((o) => { if (o.isMesh) l.push(o); }); return l; };

/** Bring a static model down to about `tris` triangles. */
export async function lighten(scene, tris) {
  await MeshoptSimplifier.ready;
  const list = meshesOf(scene), total = list.reduce((n, m) => n + count(m.geometry), 0);
  for (const m of list) m.geometry = reduced(m.geometry, tris / total, 0.02);
}

/** Give every skinned mesh of a model its distance levels (geometry.userData.lods). */
export async function addLods(scene) {
  await MeshoptSimplifier.ready;
  const list = meshesOf(scene).filter((m) => m.isSkinnedMesh), total = list.reduce((n, m) => n + count(m.geometry), 0);
  for (const m of list) {
    const lods = LEVELS.map((l, i) => reduced(m.geometry, l.tris / total, i ? 0.05 : 0.01));
    m.geometry = lods[0];
    m.geometry.userData.lods = lods;
  }
}

/** Level for a body of scale k at distance d, with a margin so that it doesn't flicker between two. */
export function lodLevel(d, k, current) {
  let level = 0;
  LEVELS.forEach((l, i) => { if (i && d > l.from * k * (current >= i ? 0.92 : 1.05)) level = i; });
  return level;
}

export function setLod(meshes, level) {
  for (const m of meshes) {
    const lods = (m.userData.lods ||= m.geometry.userData.lods || null);
    if (lods) m.geometry = lods[level];
  }
}
