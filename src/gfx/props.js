// Props from Poly Haven (scans) and Poly Pizza (vehicles, dumpster), see CREDITS.md. Each entry is cut down to the nodes it needs,
// centred on x/z with its base at y = 0, so it can be dropped into the level at any size.
import * as THREE from 'three';
import { lighten } from './lod.js';

const BASE = import.meta.env.BASE_URL;

/** name: [file, nodes to keep (regex on the node name, default all), materials to leave out, colour multiplied in] */
const PROPS = {
  trashbag: ['trashbag'],
  barrier: ['concrete_road_barrier_02', null, null, 0x8b949c],
  drum: ['barrel_stove'],
  tyre: ['old_tyre'],
  generator: ['portable_generator'],
  bench: ['painted_wooden_bench'],
  table: ['wooden_table_02'],
  chair: ['plastic_monobloc_chair_01'],
  shelves: ['steel_frame_shelves_01'],
  box: ['cardboard_box_01'],
  register: ['CashRegister_01'],
  utilityBox: ['utility_box_02'],
  aircon: ['exterior_aircon_unit', /rusted/],
  plant: ['potted_plant_02'],
  rock: ['rock_07'],
  dumpster: ['polypizza/dumpster'],
  forklift: ['polypizza/forklift'],
  pallet: ['polypizza/pallet'],
  truckCab: ['polypizza/truckCab', null, /spike/i],
  arcade: ['polypizza/arcade1'],
  arcade2: ['polypizza/arcade2'],
  fountain: ['polypizza/fountain'],
};

/** Small or scattered things that nobody would miss in the blurry floor reflections. */
const NO_MIRROR = ['trashbag', 'chair', 'shelves', 'box', 'register', 'utilityBox', 'aircon', 'plant', 'rock', 'pallet'];

/** Returns { name: { parts: [{ geo, mat }], size: Vector3 } }. */
export async function loadProps(gltfLoader) {
  const files = [...new Set(Object.values(PROPS).map((p) => p[0]))];
  const loaded = Object.fromEntries(await Promise.all(files.map(async (f) => [f, await gltfLoader.loadAsync(`${BASE}models/${f.includes('/') ? f : 'polyhaven/' + f}.glb`)])));
  const pots = [];
  loaded.potted_plant_02.scene.traverse((o) => { if (o.isMesh && /pot$/.test(o.material.name)) pots.push(lighten(o, 600)); });
  await Promise.all(pots);
  const out = {};
  for (const [name, [file, keep, drop, tint]] of Object.entries(PROPS)) {
    const scene = loaded[file].scene;
    scene.updateMatrixWorld(true);
    const parts = [];
    scene.traverse((o) => {
      // a multi-material node loads as a group of meshes named after the materials
      const node = o.parent?.isGroup && o.parent !== scene && !o.parent.isMesh ? o.parent : o;
      if (!o.isMesh || (keep && !keep.test(node.name)) || drop?.test(o.material.name)) return;
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      parts.push({ geo, mat: o.material });
    });
    if (tint) for (const mat of new Set(parts.map((p) => p.mat))) mat.color.multiply(new THREE.Color(tint));
    if (NO_MIRROR.includes(name)) for (const p of parts) p.mat.userData.noMirror = true;
    if (!parts.length) throw new Error('empty prop ' + name);
    const box = new THREE.Box3();
    for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
    const c = box.getCenter(new THREE.Vector3());
    for (const p of parts) {
      p.geo.translate(-c.x, -box.min.y, -c.z);
      p.mat.map && (p.mat.map.anisotropy = 8);
    }
    out[name] = { parts, size: box.getSize(new THREE.Vector3()) };
  }
  return out;
}

/** Scale factors for a prop: an explicit [x, y, z] size, or uniform from `height` / `width` / `length`. */
function fit(size, o) {
  if (o.size) return [o.size[0] / size.x, o.size[1] / size.y, o.size[2] / size.z];
  const s = o.height ? o.height / size.y : o.width ? o.width / size.x : o.length ? o.length / size.z : o.scale ?? 1;
  return [s, s, s];
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

/** Geometries of a prop placed in the world, ready to merge: [{ geo, mat }]. */
export function placedProp(prop, x, y, z, ry = 0, o = {}) {
  _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(o.rx ?? 0, ry, o.rz ?? 0, 'YXZ')), _s.set(...fit(prop.size, o)));
  return prop.parts.map((p) => ({ geo: p.geo.clone().applyMatrix4(_m), mat: p.mat }));
}

/** A prop as its own group of meshes (for things that move or appear during play). */
export function propObject(prop, o = {}) {
  const g = new THREE.Group();
  for (const p of prop.parts) {
    const m = new THREE.Mesh(p.geo, p.mat);
    m.castShadow = !p.mat.transparent;
    m.receiveShadow = true;
    g.add(m);
  }
  g.scale.set(...fit(prop.size, o));
  return g;
}
