import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { normalizedProp } from './assets.js';
import { buildDocks } from './maps/docks.js';
import { buildMall } from './maps/mall.js';
import { atmosphereMixin } from './maps/atmosphere.js';
import { cosmetic, pbr, boxUV, patchGround, patchFacade, patchGrime, windowTextures } from './gfx/materials.js';
import { CAR_TYPES, carParts } from './gfx/car.js';
import { placedProp } from './gfx/props.js';
import { makeCanvas, canvasTexture, radialTexture, rand, pick, rayAABB, pushOutCircle } from './util.js';

export const FOG_COLOR = 0x121824;
export const FOG_DENSITY = 0.021;

/** Playable maps. Atmosphere values are the base mood; wave events tint on top of them. */
export const MAPS = {
  city: {
    name: 'Dead Block', sub: 'Ruined downtown crossroads', desc: 'Tight streets, alleys and a fenced parking lot. Burning wrecks, flickering neon.',
    fog: 0x121824, density: 0.021, skyTop: 0x03050b, stars: true, moon: true, hemi: [0x6a7ca8, 0x3a332c, 2.8], moonColor: 0xaabfff, moonI: 2.4, rain: false, hold: 'Hold the block.',
  },
  docks: {
    name: 'Harbor 9', sub: 'Container port in the rain', desc: 'Open quay, container mazes, a gantry crane and a moored freighter. Long sightlines, sodium lights.',
    fog: 0x0f181c, density: 0.024, skyTop: 0x020406, stars: false, moon: false, hemi: [0x5a6e82, 0x32281c, 2.5], moonColor: 0x9ab4d0, moonI: 1.3, rain: true, hold: 'Hold the harbor.',
  },
  mall: {
    name: 'Northgate Mall', sub: 'Two-storey shopping mall', desc: 'Shops on two floors around a skylit atrium. Broken escalators, a bridge, a food court and a cinema.',
    fog: 0x0e0d14, density: 0.026, skyTop: 0x020306, stars: true, moon: true, hemi: [0x8a96b4, 0x4a4038, 3.1], moonColor: 0xa8bcff, moonI: 2.2, rain: false, hold: 'Hold the mall.',
    mist: 0.022, mistH: 0.6, indoor: true,
    vsBounds: [-39, 39, -51, 51], // versus spawns stay inside the building (the doors lead outside)
  },
};
const MAP_MIN = -80, MAP_MAX = 80;

// ------------------------------------------------------------------ navigation
export class NavGrid {
  constructor(min, max, cell) {
    this.min = min;
    this.cell = cell;
    this.n = Math.round((max - min) / cell);
    const N = this.n * this.n;
    this.blocked = new Uint8Array(N);
    this.dist = new Uint16Array(N).fill(65535);
    this.queue = new Int32Array(N);
  }

  markBox(c, inflate) {
    const n = this.n;
    const x0 = Math.max(0, Math.floor((c.minX - inflate - this.min) / this.cell));
    const x1 = Math.min(n - 1, Math.floor((c.maxX + inflate - this.min) / this.cell));
    const z0 = Math.max(0, Math.floor((c.minZ - inflate - this.min) / this.cell));
    const z1 = Math.min(n - 1, Math.floor((c.maxZ + inflate - this.min) / this.cell));
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) this.blocked[j * n + i] = 1;
  }

  cellOf(x, z) {
    const i = Math.floor((x - this.min) / this.cell), j = Math.floor((z - this.min) / this.cell);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }

  /** Static flow field toward several seed points (e.g. toward the escalators). */
  computeMulti(points) {
    const dist = new Uint16Array(this.n * this.n);
    this.compute(points[0][0], points[0][1], dist, points.slice(1));
    return dist;
  }

  compute(px, pz, dist = this.dist, extra = null) {
    const n = this.n, blocked = this.blocked, q = this.queue;
    dist.fill(65535);
    let tail = 0;
    const seed = (x, z) => {
      const s = this.free(this.cellOf(x, z));
      if (s < 0 || dist[s] === 0) return;
      dist[s] = 0;
      q[tail++] = s;
    };
    seed(px, pz);
    if (extra) for (const [x, z] of extra) seed(x, z);
    let head = 0;
    while (head < tail) {
      const c = q[head++];
      const ci = c % n, cj = (c / n) | 0;
      const d = dist[c] + 1;
      for (let dj = -1; dj <= 1; dj++) {
        const nj = cj + dj;
        if (nj < 0 || nj >= n) continue;
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = ci + di;
          if (ni < 0 || ni >= n) continue;
          const k = nj * n + ni;
          if (blocked[k] || dist[k] !== 65535) continue;
          if (di && dj && (blocked[cj * n + ni] || blocked[nj * n + ci])) continue;
          dist[k] = d;
          q[tail++] = k;
        }
      }
    }
  }

  /** Nearest unblocked cell to s (or -1). */
  free(s) {
    if (s < 0 || !this.blocked[s]) return s;
    const n = this.n, si = s % n, sj = (s / n) | 0;
    for (let r = 1; r < 5; r++) {
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const i = si + di, j = sj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        if (!this.blocked[j * n + i]) return j * n + i;
      }
    }
    return -1;
  }

  /** True when a straight walk from (x0,z0) to (x1,z1) crosses no blocked cell. */
  clearLine(x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const steps = Math.ceil(len / (this.cell * 0.4));
    for (let i = 1; i < steps; i++) {
      const c = this.cellOf(x0 + (dx * i) / steps, z0 + (dz * i) / steps);
      if (c >= 0 && this.blocked[c]) return false;
    }
    return true;
  }

  /** Direction to follow toward the player. Returns path distance (cells) or 65535. */
  direction(x, z, out, dist = this.dist) {
    const n = this.n;
    let c = this.cellOf(x, z);
    if (c < 0) {
      out.set(-x, 0, -z).normalize();
      return 65535;
    }
    const d0 = dist[c];
    if (d0 === 65535) {
      // standing in a blocked/unreached cell: look around for any reached neighbour
      let best = -1, bd = 65535;
      const ci = c % n, cj = (c / n) | 0;
      for (let r = 1; r <= 2; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const k = j * n + i;
        if (dist[k] < bd) { bd = dist[k]; best = k; }
      }
      if (best < 0) { out.set(-x, 0, -z).normalize(); return 65535; }
      c = best;
    }
    let target = c;
    for (let step = 0; step < 4; step++) {
      const ci = c % n, cj = (c / n) | 0;
      let best = c, bd = dist[c];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const k = j * n + i;
        // no diagonal moves that clip the corner of a blocked cell
        if (di && dj && (this.blocked[cj * n + i] || this.blocked[j * n + ci])) continue;
        if (dist[k] < bd) { bd = dist[k]; best = k; }
      }
      if (best === c) break;
      c = best;
      const bx = this.min + ((c % n) + 0.5) * this.cell, bz = this.min + (((c / n) | 0) + 0.5) * this.cell;
      if (step === 0 || this.clearLine(x, z, bx, bz)) target = c;
      else break;
    }
    c = target;
    const tx = this.min + ((c % n) + 0.5) * this.cell;
    const tz = this.min + (((c / n) | 0) + 0.5) * this.cell;
    out.set(tx - x, 0, tz - z);
    const l = out.length();
    if (l > 1e-4) out.multiplyScalar(1 / l);
    return d0;
  }
}

// Fixed positions in each map's random sequence, set again where the layout starts and after the
// cars, so that changing materials or models never moves walls, crates or barrels.
const LAYOUT_START = { city: 20862, 'city:props': 36785, docks: 25544, 'docks:yard': 40287, mall: 21035, 'mall:floors': 32601, 'mall:crash': 37288 };

// ------------------------------------------------------------------ textures
export function neonTexture(text, color) {
  const [c, g] = makeCanvas(512, 128);
  g.font = 'bold 92px Bahnschrift, Impact, Arial Black, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color;
  g.shadowBlur = 24;
  g.strokeStyle = color;
  g.lineWidth = 6;
  g.strokeText(text, 256, 68);
  g.fillStyle = '#ffffff';
  g.shadowBlur = 8;
  g.fillText(text, 256, 68);
  return canvasTexture(c);
}

function skylineTexture() {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = '#10151f';
  g.fillRect(0, 0, 256, 256);
  for (let y = 4; y < 256; y += 10) for (let x = 3; x < 256; x += 8) {
    if (Math.random() < 0.035) {
      g.fillStyle = Math.random() < 0.8 ? `rgba(255,200,120,${rand(0.3, 0.8)})` : `rgba(170,200,255,${rand(0.3, 0.7)})`;
      g.fillRect(x, y, 4, 5);
    }
  }
  const t = canvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Merged geometries need the same plain attributes: downloaded models may pack theirs or lack UVs. */
function plainAttributes(g) {
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  for (const [name, a] of Object.entries(g.attributes)) {
    if (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute && !a.normalized) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
}

/** Scale the uv attribute of a geometry. */
export function scaleUV(geo, su, sv, ou = 0, ov = 0) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su + ou, uv.getY(i) * sv + ov);
  return geo;
}

// ------------------------------------------------------------------ world
// static geometry above this many vertices per material is cut into square cells (metres)
const SPLIT_VERTS = 45000, CELL = 40;

export class World {
  constructor(scene, assets, quality, mapId = 'city') {
    this.scene = scene;
    this.assets = assets;
    this.quality = quality;
    this.mapId = MAPS[mapId] ? mapId : 'city';
    this.def = MAPS[this.mapId];
    this.fogColor = this.def.fog;
    this.fogDensity = this.def.density;
    this.sceneObjs = [];
    this.blinkers = [];
    this.group = new THREE.Group();
    scene.add(this.group);
    this.colliders = [];
    this.barrels = [];
    this.spawnPoints = [];
    this.lampLights = [];
    this.fires = [];
    this.neons = [];
    this.static = new Map(); // material -> geometries[]
    this.mirrorHide = []; // left out of the ground reflections
    this.nav = new NavGrid(MAP_MIN, MAP_MAX, 1);
    this.time = 0;

    // the layout is built from a fixed random sequence per map, so co-op players get the same one
    const realRandom = Math.random;
    const seed0 = [...this.mapId].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 1779033703) >>> 0;
    let seed = seed0;
    this.startLayout = (at = this.mapId) => { seed = (seed0 + Math.imul(0x6d2b79f5, LAYOUT_START[at])) | 0; };
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    try {
      this.build();
    } finally {
      Math.random = realRandom;
    }
  }

  build() {
    this.makeMaterials();
    this.buildLights();
    this.buildSky();
    this.floors = null;
    this.links = [];
    if (this.mapId === 'docks') buildDocks(this);
    else if (this.mapId === 'mall') buildMall(this);
    else {
      this.buildGround();
      this.buildBlocks();
      this.buildLot();
      this.buildStreetProps();
      this.buildBarricades();
    }
    this.buildAtmosphere();
    this.finalizeStatic();

    if (!this.floors) {
      // low barriers stay walkable for the flow field: zombies vault them
      for (const c of this.colliders) if (c.nav && !(c.maxY <= 1.0 && c.minY < 0.1 && !c.noVault)) this.nav.markBox(c, 0.45);
      this.floors = [{ y: 0, nav: this.nav }];
    }
    this.buildLinkFields();
    this.playerFloor = 0;
    this.playerLink = null;
    this.buildColliderGrid();
  }

  /** Add an object straight to the scene, remembering it so dispose() can take it away again. */
  sceneAdd(o) {
    this.scene.add(o);
    this.sceneObjs.push(o);
    return o;
  }

  /** Remove everything this world put in the scene (used when switching maps). */
  dispose() {
    this.scene.remove(this.group);
    for (const o of this.sceneObjs) {
      this.scene.remove(o);
      if (o.isLight && o.dispose) o.dispose();
    }
    this.group.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); });
    this.sky.traverse((o) => { o.geometry?.dispose(); if (o.material?.map && !this.shared.has(o.material.map)) o.material.map.dispose(); o.material?.dispose(); });
    for (const m of Object.values(this.mat).flat()) {
      for (const k of ['map', 'alphaMap', 'normalMap', 'roughnessMap', 'aoMap']) if (m[k] && !this.shared.has(m[k])) m[k].dispose();
      m.dispose();
    }
    if (this.clouds) { this.clouds.geometry.dispose(); this.clouds.material.dispose(); }
    this.coneMats?.forEach((m) => m.dispose());
    if (this.ash) { this.ash.geometry.dispose(); this.ash.material.map?.dispose(); this.ash.material.dispose(); }
    this._glowTex?.dispose();
    for (const n of this.neons) { n.mesh.material.map?.dispose(); n.mesh.material.dispose(); }
    this.group.traverse((o) => { if (o.isMesh && o.userData.own && o.material?.isMeshBasicMaterial && o.material.blending === THREE.AdditiveBlending) o.material.dispose(); });
    for (const m of this.facades) {
      for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'aoMap']) if (m[k] && !this.shared.has(m[k])) m[k].dispose();
      m.userData.facade?.forEach((t) => t.dispose());
      m.dispose();
    }
    if (this.rain) { this.rain.geometry.dispose(); this.rain.material.dispose(); }
  }

  // ---------------------------------------------------------------- helpers
  makeMaterials() {
    const t = this.assets.tex, P = this.assets.pbr;
    this.shared = new Set([...Object.values(t), ...Object.values(P).flatMap((s) => Object.values(s))]); // loaded once, kept across maps
    /** Painted / bare metal: the scratches and dents of the metal set, any colour. */
    const metal = (color, o = {}) => this.worldTiled(new THREE.MeshStandardMaterial(pbr(P.metal, { map: false, color, normal: 1.4, ...o })), 1.6);
    const concrete = (color, tile = 2.6) => this.worldTiled(new THREE.MeshStandardMaterial(pbr(P.concrete, { color })), tile);
    this.metalMat = metal;
    this.concreteMat = concrete;
    this.mat = {
      asphalt: patchGround(new THREE.MeshStandardMaterial(pbr(P.asphalt, { color: 0xc6c8cc, normal: 1.3 })), { puddles: 0.62, wet: 0.3 }),
      cobble: patchGround(new THREE.MeshStandardMaterial(pbr(P.pavement, { color: 0xa6aab4 })), { puddles: 0.4, wet: 0.12 }),
      // the photo is brownish: cool tints bring it back to grey
      concrete: concrete(0xd2deee),
      darkConcrete: concrete(0x868e9a),
      roof: concrete(0x44444a, 4),
      lineYellow: new THREE.MeshStandardMaterial({ color: 0xb8962a, roughness: 0.8 }),
      lineWhite: new THREE.MeshStandardMaterial({ color: 0xa8a8a0, roughness: 0.8 }),
      metal: metal(0x43464c, { metalness: 0.7 }),
      lampHead: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.4).multiplyScalar(3), toneMapped: false }),
      dumpster: patchGrime(metal(0x35553a, { metalness: 0.35, roughness: 1.15 }), { rust: 0.5, mud: 0.8 }),
      crate: new THREE.MeshStandardMaterial({ map: t.crate, roughness: 0.85 }),
      steelBand: metal(0x8a8e94, { metalness: 0.7 }),
      fence: new THREE.MeshStandardMaterial({ map: t.fence, alphaTest: 0.3, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 }),
      awning: [0x6a2424, 0x24466a, 0x385a2c].map((c) => this.worldTiled(new THREE.MeshStandardMaterial(pbr(P.fabric, { map: false, color: c, normal: 2, side: THREE.DoubleSide })), 0.8)),
      rubble: concrete(0xa09a90, 1.2),
      glass: new THREE.MeshStandardMaterial({ color: 0x223344, emissive: 0x88aacc, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.5 }),
    };
    // walls: UVs span 16 m, so 9 repeats give 1.8 m of brick per tile. The windows are drawn by the shader.
    this.facades = cosmetic(() => [
      pbr(P.brick, { repeat: 9, color: 0xd8a89c, normal: 1.3 }),
      pbr(P.concrete, { repeat: 5, color: 0xd2ccc0, normal: 1.2 }),
      pbr(P.brick, { repeat: 9, color: 0x9a9088, normal: 1.3 }),
    ].map((o, i) => {
      const mat = patchFacade(new THREE.MeshStandardMaterial(o), windowTextures());
      mat.color.multiplyScalar(i === 1 ? 1.2 : 1.7); // the brick photo is darker than the old walls
      return mat;
    }));
  }

  /** Mark a material so its static geometry gets world-space UVs, `tile` metres per repeat. */
  worldTiled(mat, tile) {
    mat.userData.tile = tile;
    return mat;
  }

  addStatic(geo, mat) {
    if (!this.static.has(mat)) this.static.set(mat, []);
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    plainAttributes(g);
    if (mat.userData.tile) boxUV(g, mat.userData.tile);
    this.static.get(mat).push(g);
  }

  /** Static copy of a downloaded model (merged like the rest). `mats` swaps materials by name. */
  prop(name, x, y, z, ry = 0, o = {}) {
    for (const { geo, mat } of placedProp(this.assets.props[name], x, y, z, ry, o)) this.addStatic(geo, o.mats?.(mat.name) ?? mat);
  }

  /**
   * Merge the static geometry per material. Detailed materials are also split into map cells, so that
   * the camera, the mirror and the shadow maps can each skip what they don't see.
   */
  finalizeStatic() {
    const box = new THREE.Box3(), size = new THREE.Vector3(), mid = new THREE.Vector3();
    for (const [mat, geos] of this.static) {
      const verts = geos.reduce((n, g) => n + g.attributes.position.count, 0);
      const cells = new Map();
      for (const g of geos) {
        let key = 'all';
        if (verts > SPLIT_VERTS) {
          box.setFromBufferAttribute(g.attributes.position);
          box.getSize(size);
          box.getCenter(mid);
          key = Math.max(size.x, size.z) > CELL ? 'big' : Math.floor(mid.x / CELL) + ',' + Math.floor(mid.z / CELL);
        }
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(g);
      }
      for (const list of cells.values()) {
        const mesh = new THREE.Mesh(mergeGeometries(list, false), mat);
        mesh.userData.own = true;
        mesh.castShadow = !mat.transparent && mat !== this.mat.lampHead && !mat.userData.noShadow;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false; // never moves
        this.group.add(mesh);
        if (mat.userData.ground || mat.userData.noMirror) this.mirrorHide.push(mesh);
      }
      geos.forEach((g) => g.dispose());
    }
    this.static.clear();
  }

  /** Static box geometry (merged), optionally with collider. */
  sbox(w, h, d, mat, x, y, z, ry = 0, collide = false, uvTile = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (uvTile) scaleUV(g, Math.max(w, d) / uvTile, h / uvTile);
    g.rotateY(ry);
    g.translate(x, y, z);
    this.addStatic(g, mat);
    if (collide) return this.boxCollider(w, h, d, x, y, z, ry, typeof collide === 'object' ? collide : {});
    return null;
  }

  /** Collider around a box turned by ry and centred on (x, y, z). */
  boxCollider(w, h, d, x, y, z, ry = 0, opts = {}) {
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const hx = (w * c + d * s) / 2, hz = (w * s + d * c) / 2;
    return this.addCollider(x - hx, x + hx, z - hz, z + hz, y - h / 2, y + h / 2, opts);
  }

  addCollider(minX, maxX, minZ, maxZ, minY = 0, maxY = 10, opts = {}) {
    const c = { minX, maxX, minZ, maxZ, minY, maxY, nav: false, playerOnly: false, noBullet: false, ...opts };
    this.colliders.push(c);
    return c;
  }

  // ---------------------------------------------------------------- lights & sky
  buildLights() {
    const s = this.scene, D = this.def;
    s.fog = new THREE.FogExp2(D.fog, D.density);
    s.background = new THREE.Color(D.fog);
    this.hemi = new THREE.HemisphereLight(D.hemi[0], D.hemi[1], D.hemi[2]);
    this.hemiBase = D.hemi[2];
    this.sceneAdd(this.hemi);
    const amb = new THREE.AmbientLight(0x404a60, 0.35);
    this.sceneAdd(amb);
    this.moonDir = new THREE.Vector3(-0.45, 0.8, -0.4).normalize();
    const moon = (this.moon = new THREE.DirectionalLight(D.moonColor, D.moonI));
    moon.castShadow = this.quality !== 'low';
    moon.shadow.mapSize.set(2048, 2048);
    const sc = moon.shadow.camera;
    sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 160;
    moon.shadow.bias = -0.0004;
    moon.shadow.normalBias = 0.03;
    moon.shadow.autoUpdate = false;
    moon.shadow.needsUpdate = true;
    this.sceneAdd(moon);
    this.sceneAdd(moon.target);
  }

  buildSky() {
    const sky = (this.sky = new THREE.Group());
    const geo = new THREE.SphereGeometry(450, 32, 16);
    const mat = new THREE.ShaderMaterial({
      uniforms: { top: { value: new THREE.Color(this.def.skyTop) }, bottom: { value: new THREE.Color(this.def.fog) } },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y*1.6+0.05,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, pow(h,0.7)),1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.domeMat = mat;
    const dome = new THREE.Mesh(geo, mat);
    dome.renderOrder = -10;
    sky.add(dome);
    // stars
    const sg = new THREE.BufferGeometry();
    const pts = [];
    for (let i = 0; i < 900; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(rand(0.15, 1));
      pts.push(Math.sin(ph) * Math.cos(th) * 420, Math.cos(ph) * 420, Math.sin(ph) * Math.sin(th) * 420);
    }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    if (this.def.stars) sky.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xaab4cc, size: 1.4, sizeAttenuation: false, fog: false, depthWrite: false })));
    // moon: a textured globe (its near side turned to the viewer) with a soft halo
    const moon = new THREE.Mesh(new THREE.SphereGeometry(14, 32, 16), new THREE.MeshBasicMaterial({ map: this.assets.tex.moon, fog: false, depthWrite: false, transparent: true, color: new THREE.Color(1.1, 1.1, 1.15), toneMapped: false }));
    moon.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), this.moonDir.clone().negate());
    moon.position.copy(this.moonDir).multiplyScalar(400);
    moon.visible = this.def.moon;
    moon.renderOrder = -6;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(128, [[0, 0.5], [0.2, 0.35], [0.5, 0.08], [1, 0]]), color: 0xb4c8ff, fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
    halo.scale.setScalar(80);
    halo.renderOrder = -6;
    moon.add(halo);
    this.moonSprite = moon;
    sky.add(moon);
    cosmetic(() => this.buildClouds(sky));
    // distant skyline ring
    const skyTex = skylineTexture();
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, fog: false });
    const geos = [];
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2 + rand(-0.03, 0.03);
      const r = rand(170, 240);
      const w = rand(14, 34), h = rand(25, 95), d = rand(14, 30);
      const g = new THREE.BoxGeometry(w, h, d);
      scaleUV(g, w / 30, h / 30, Math.random(), 0);
      g.rotateY(-a);
      g.translate(Math.cos(a) * r, h / 2 - 2, Math.sin(a) * r);
      geos.push(g.toNonIndexed());
    }
    const sk = new THREE.Mesh(mergeGeometries(geos), skyMat);
    sky.add(sk);
    this.sceneAdd(sky);
  }

  /** Drifting cloud cover, brighter around the moon and tinted by the city glow near the horizon. */
  buildClouds(sky) {
    const cover = this.def.rain ? 0.82 : 0.5;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uT: { value: 0 }, uCover: { value: cover }, uFlash: { value: 0 }, uMoonDir: { value: this.moonDir }, uMoonK: { value: this.def.moon ? 1 : 0.15 },
        uMoonCol: { value: new THREE.Color(this.def.moonColor) }, uFog: { value: new THREE.Color(this.def.fog) },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float uT, uCover, uFlash, uMoonK; uniform vec3 uMoonDir, uMoonCol, uFog; varying vec3 vP;
        float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
        void main(){
          vec3 v = normalize(vP);
          if (v.y < 0.01) discard;
          vec2 p = v.xz / (v.y + 0.22) * 1.7 + vec2(uT * 0.006, uT * 0.0035);
          float warp = fbm(p * 0.7 + 5.0), d = fbm(p + warp * 1.3);
          float a = smoothstep(1.0 - uCover, 1.32 - uCover, d);
          float m = max(dot(v, uMoonDir), 0.0), thin = 1.0 - smoothstep(0.2, 1.0, a);
          vec3 c = mix(uFog * 0.55, uFog * 1.5, d) + uMoonCol * uMoonK * (pow(m, 7.0) * 0.05 + pow(m, 60.0) * (0.12 + 0.5 * thin));
          c += vec3(0.05, 0.032, 0.02) * pow(1.0 - v.y, 5.0) * d;
          c += vec3(0.5, 0.58, 0.75) * uFlash * (0.25 + d);
          gl_FragColor = vec4(c, a * 0.92 * smoothstep(0.01, 0.16, v.y));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(430, 32, 16), mat);
    this.clouds.renderOrder = -5;
    sky.add(this.clouds);
  }

  buildGround() {
    const m = this.mat;
    const plane = (x0, x1, z0, z1, y, mat, tile) => {
      const w = x1 - x0, d = z1 - z0;
      const g = new THREE.PlaneGeometry(w, d);
      scaleUV(g, w / tile, d / tile);
      g.rotateX(-Math.PI / 2);
      g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
      this.addStatic(g, mat);
    };
    plane(-160, 160, -160, 160, -0.01, m.cobble, 3.5);
    plane(-6, 6, -90, 90, 0.005, m.asphalt, 6);
    plane(6, 90, -6, 6, 0.005, m.asphalt, 6);
    plane(-90, -6, -6, 6, 0.005, m.asphalt, 6);
    // curbs
    const curb = (x0, x1, z0, z1) => this.sbox(x1 - x0, 0.14, z1 - z0, m.concrete, (x0 + x1) / 2, 0.07, (z0 + z1) / 2);
    for (const sz of [-1, 1]) {
      curb(-6.3, -6, sz > 0 ? 6 : -90, sz > 0 ? 90 : -6);
      curb(6, 6.3, sz > 0 ? 6 : -90, sz > 0 ? 90 : -6);
      curb(sz > 0 ? 6 : -90, sz > 0 ? 90 : -6, -6.3, -6);
      curb(sz > 0 ? 6 : -90, sz > 0 ? 90 : -6, 6, 6.3);
    }
    // road markings: dashed center lines, stop lines, crosswalks
    for (let z = -88; z < 88; z += 6) {
      if (Math.abs(z + 1.5) < 10) continue;
      plane(-0.1, 0.1, z, z + 3, 0.012, m.lineYellow, 1);
    }
    for (let x = -88; x < 88; x += 6) {
      if (Math.abs(x + 1.5) < 10) continue;
      plane(x, x + 3, -0.1, 0.1, 0.012, m.lineYellow, 1);
    }
    // puddles are part of the ground shader (gfx/materials.js)
    for (let k = -5; k <= 4; k++) {
      const o = k * 1.2 + 0.3;
      plane(o, o + 0.6, 7.2, 9.6, 0.013, m.lineWhite, 1);
      plane(o, o + 0.6, -9.6, -7.2, 0.013, m.lineWhite, 1);
      plane(7.2, 9.6, o, o + 0.6, 0.013, m.lineWhite, 1);
      plane(-9.6, -7.2, o, o + 0.6, 0.013, m.lineWhite, 1);
    }
  }

  // ---------------------------------------------------------------- buildings
  building(x0, x1, z0, z1, h, variant = null, faces = {}) {
    const mat = this.facades[variant ?? Math.floor(Math.random() * 3)];
    const T = 16;
    const ou = Math.floor(Math.random() * 4) / 4;
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const wall = (len, rot, px, pz) => {
      const g = new THREE.PlaneGeometry(len, h);
      scaleUV(g, len / T, h / T, ou, 0);
      g.rotateY(rot);
      g.translate(px, h / 2, pz);
      this.addStatic(g, mat);
    };
    wall(w, 0, cx, z1);
    wall(w, Math.PI, cx, z0);
    wall(d, Math.PI / 2, x1, cz);
    wall(d, -Math.PI / 2, x0, cz);
    const r = new THREE.PlaneGeometry(w, d);
    r.rotateX(-Math.PI / 2);
    r.translate(cx, h, cz);
    this.addStatic(r, this.mat.roof);
    // parapet
    const p = 0.35;
    this.sbox(w, 0.8, p, this.mat.darkConcrete, cx, h + 0.4, z0 + p / 2);
    this.sbox(w, 0.8, p, this.mat.darkConcrete, cx, h + 0.4, z1 - p / 2);
    this.sbox(p, 0.8, d - 2 * p, this.mat.darkConcrete, x0 + p / 2, h + 0.4, cz);
    this.sbox(p, 0.8, d - 2 * p, this.mat.darkConcrete, x1 - p / 2, h + 0.4, cz);
    if (Math.random() < 0.5) {
      const bw = rand(2, 4), bh = rand(1.5, 3), bd = rand(2, 4);
      const px = cx + rand(-w / 4, w / 4), pz = cz + rand(-d / 4, d / 4);
      this.prop(bw > 3 ? 'utilityBox' : 'aircon', px, h, pz, bd * 1.6, { height: bh * 0.75 });
    }
    // awnings on street-facing sides
    for (const [side, on] of Object.entries(faces)) {
      if (!on) continue;
      const am = pick(this.mat.awning);
      const len = (side === 'n' || side === 's' ? w : d) * 0.8;
      const depth = 1.4;
      const g = new THREE.BoxGeometry(len, 0.08, depth);
      g.rotateX(0.28);
      let ry = 0, px = cx, pz = cz;
      if (side === 's') { pz = z1 + depth / 2; ry = 0; }
      if (side === 'n') { pz = z0 - depth / 2; ry = Math.PI; }
      if (side === 'e') { px = x1 + depth / 2; ry = Math.PI / 2; }
      if (side === 'w') { px = x0 - depth / 2; ry = -Math.PI / 2; }
      g.rotateY(ry);
      g.translate(px, 3.4, pz);
      this.addStatic(g, am);
    }
    this.addCollider(x0, x1, z0, z1, 0, h + 1, { nav: true });
    if (mat.userData.facade) cosmetic(() => this.windowTrim(x0, x1, z0, z1, h));
  }

  /** Window sills and lintels standing out of the walls, one per 4 m cell of the facade shader. */
  windowTrim(x0, x1, z0, z1, h) {
    const w = x1 - x0, d = z1 - z0, m = this.mat.darkConcrete;
    for (const [len, ry, fx, fz, ax, az] of [[w, 0, x0, z1, 1, 0], [w, Math.PI, x1, z0, -1, 0], [d, Math.PI / 2, x1, z1, 0, -1], [d, -Math.PI / 2, x0, z0, 0, 1]]) {
      for (let u = 0; u + 3.2 <= len; u += 4) for (let y = 0; y + 3.6 <= Math.min(h, 24); y += 4) {
        const cx = fx + ax * (u + 2), cz = fz + az * (u + 2);
        this.sbox(2.4, 0.1, 0.3, m, cx, y + 0.64, cz, ry);
        this.sbox(2.5, 0.24, 0.16, m, cx, y + 3.38, cz, ry);
      }
    }
  }

  neon(text, color, x, y, z, ry, w = 5) {
    const tex = neonTexture(text, color);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, color: new THREE.Color(color).multiplyScalar(2.5), toneMapped: false, depthWrite: false, fog: true });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), mat);
    m.userData.own = true;
    m.position.set(x, y, z);
    m.rotation.y = ry;
    this.group.add(m);
    this.neons.push({ mesh: m, base: mat.color.clone(), flick: Math.random() < 0.4, t: rand(0, 10) });
  }

  buildBlocks() {
    this.startLayout();
    // Quadrant (-x, +z): alley along z at x in [-34,-29]
    this.building(-29, -9, 9, 30, 16, 0, { e: true });
    this.building(-29, -9, 30, 52, 24, 1, { e: true });
    this.building(-29, -9, 52, 80, 12, 2, { e: true });
    this.building(-80, -34, 9, 40, 28, 1, { n: true });
    this.building(-80, -34, 40, 80, 14, 0);
    this.neon('MOTEL', '#ff3b5c', -8.72, 6.2, 19, Math.PI / 2, 6);
    // Quadrant (-x, -z): alley along x at z in [-34,-29]
    this.building(-30, -9, -29, -9, 12, 2, { s: true, e: true });
    this.building(-55, -30, -29, -9, 22, 0, { s: true });
    this.building(-80, -55, -29, -9, 16, 1, { s: true });
    this.building(-40, -9, -80, -34, 30, 1, { e: true });
    this.building(-80, -40, -80, -34, 18, 2);
    this.neon('BAR', '#36c8ff', -19, 5.6, -8.72, 0, 4);
    // Quadrant (+x, -z): alley along z at x in [29,34]
    this.building(9, 29, -28, -9, 10, 1, { w: true, s: true });
    this.building(9, 29, -50, -28, 20, 0, { w: true });
    this.building(9, 29, -80, -50, 26, 2, { w: true });
    this.building(34, 80, -40, -9, 16, 2, { s: true });
    this.building(34, 80, -80, -40, 24, 0);
    this.neon('PHARMACY', '#3dff7a', 8.72, 5.4, -18, -Math.PI / 2, 7);
    // background buildings behind the parking lot
    this.building(66, 90, 9, 31, 20, 0);
    this.building(66, 90, 39, 90, 26, 1);
    this.building(9, 31, 66, 90, 18, 2);
    this.building(39, 66, 66, 90, 22, 0);

    // alley clutter
    this.alley(-31.5, 12, -31.5, 58, 'z');
    this.alley(-58, -31.5, -12, -31.5, 'x');
    this.alley(31.5, -58, 31.5, -12, 'z');
  }

  alley(x0, z0, x1, z1, axis) {
    const len = axis === 'z' ? Math.abs(z1 - z0) : Math.abs(x1 - x0);
    const n = 4;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n + rand(-0.06, 0.06);
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const side = i % 2 ? 1 : -1;
      const kind = (i + Math.floor(len)) % 3;
      if (axis === 'z') {
        if (kind === 0) this.dumpster(x + side * 1.55, z, (-side * Math.PI) / 2);
        else if (kind === 1) this.crateStack(x + side * 1.7, z);
        else this.trash(x + side * 1.8, z);
      } else {
        if (kind === 0) this.dumpster(x, z + side * 1.55, side > 0 ? Math.PI : 0);
        else if (kind === 1) this.crateStack(x, z + side * 1.7);
        else this.trash(x, z + side * 1.8);
      }
    }
  }

  dumpster(x, z, ry) {
    const m = this.mat;
    const mats = (name) => (name === 'Green' ? m.dumpster : name === 'Grey' ? m.steelBand : m.metal);
    this.prop('dumpster', x, 0, z, ry, { size: [2.7, 1.5, 1.5], mats });
    this.boxCollider(2.6, 1.3, 1.4, x, 0.65, z, ry);
    this.trash(x + rand(-1, 1), z + rand(-1, 1));
  }

  crateStack(x, z) {
    const s = 1.1;
    this.sbox(s, s, s, this.mat.crate, x, s / 2, z, rand(-0.2, 0.2), true);
    if (Math.random() < 0.7) this.sbox(s, s, s, this.mat.crate, x + rand(-0.1, 0.1), s * 1.5, z + rand(-0.1, 0.1), rand(-0.4, 0.4), true);
    if (Math.random() < 0.6) this.sbox(s * 0.9, s * 0.9, s * 0.9, this.mat.crate, x + 1.15, s * 0.45, z + rand(-0.3, 0.3), rand(-0.3, 0.3), true);
  }

  trash(x, z) {
    for (let i = 0; i < 4; i++) {
      const r = rand(0.25, 0.4);
      const px = x + rand(-0.6, 0.6), pz = z + rand(-0.6, 0.6);
      this.prop('trashbag', px, -0.03, pz, r * 97, { height: r * 2 });
    }
  }

  // ---------------------------------------------------------------- parking lot
  buildLot() {
    const m = this.mat;
    // fence along x=60 and z=60 with gaps
    const fenceRun = (x0, z0, x1, z1) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const g = new THREE.PlaneGeometry(len, 2.6);
      scaleUV(g, len / 1.2, 2.6 / 1.2);
      const ry = Math.atan2(-(z1 - z0), x1 - x0);
      g.rotateY(ry);
      g.translate((x0 + x1) / 2, 1.3, (z0 + z1) / 2);
      this.addStatic(g, m.fence);
      const posts = Math.ceil(len / 3);
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        const pg = new THREE.CylinderGeometry(0.05, 0.05, 2.8, 6);
        pg.translate(x0 + (x1 - x0) * t, 1.4, z0 + (z1 - z0) * t);
        this.addStatic(pg, m.metal);
      }
      const minX = Math.min(x0, x1) - 0.1, maxX = Math.max(x0, x1) + 0.1;
      const minZ = Math.min(z0, z1) - 0.1, maxZ = Math.max(z0, z1) + 0.1;
      this.addCollider(minX, maxX, minZ, maxZ, 0, 2.7, { nav: true, noBullet: true });
    };
    fenceRun(60, 9, 60, 33);
    fenceRun(60, 37, 60, 60);
    fenceRun(9, 60, 33, 60);
    fenceRun(37, 60, 60, 60);
    // parking lines
    const line = (x, z0, z1) => {
      const g = new THREE.PlaneGeometry(0.12, z1 - z0);
      g.rotateX(-Math.PI / 2);
      g.translate(x, 0.012, (z0 + z1) / 2);
      this.addStatic(g, m.lineWhite);
    };
    for (let x = 13; x <= 49; x += 3) { line(x, 17, 22); line(x, 28, 33); }
    // kiosk
    this.building(44, 56, 44, 54, 4.5, 1, {});
    const glass = new THREE.PlaneGeometry(10, 2.2);
    glass.rotateY(Math.PI);
    glass.translate(50, 1.5, 43.95);
    this.addStatic(glass, m.glass);
    this.neon('24/7', '#ffcc33', 50, 3.6, 43.9, Math.PI, 3.5);
    this.crateStack(42, 50);
    this.crateStack(20, 50);
    this.trash(57, 46);
    this.dumpster(57, 30, Math.PI / 2);
  }

  // ---------------------------------------------------------------- props
  car(x, z, ry, burning = false) {
    cosmetic(() => {
      const type = Math.random() < 0.7 ? 'suv' : 'van';
      const [W, H, L] = CAR_TYPES[type].size;
      const M = this.carMats();
      const tone = burning ? M.burnt : pick(M.paint);
      const mats = { paint: tone, glass: burning ? M.burnt : M.glass, trim: M.trim, tyre: M.tyre, rim: burning ? M.burnt : M.rim, lamp: burning ? M.burnt : M.lamp, tail: M.tail };
      // wrecks sit a little crooked on flat tyres
      const pose = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rand(-0.012, 0.012), ry, rand(-0.022, 0.022), 'YXZ')).setPosition(x, -0.02, z);
      for (const [k, g] of Object.entries(carParts(type))) this.addStatic(g.clone().applyMatrix4(pose), mats[k]);
      const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
      const hx = (W * c + L * s) / 2 * 0.96, hz = (W * s + L * c) / 2 * 0.96;
      this.addCollider(x - hx, x + hx, z - hz, z + hz, 0, H, { nav: true, metal: true, car: true });
      if (burning) this.addFire(x + Math.sin(ry) * 1.5, 1.05, z + Math.cos(ry) * 1.5, 1.5, true);
    });
  }

  carMats() {
    if (this.mat.carBurnt) return this._cars;
    const m = this.mat, P = this.metalMat;
    m.carPaint = [0x8a8c90, 0x5e3c30, 0x34485e, 0x5e6048, 0x63302c, 0x9a9484, 0x22262c].map((c) => patchGrime(P(c, { metalness: 0.45, roughness: 0.62 }), { rust: 0.36, mud: 1 }));
    m.carBurnt = patchGrime(P(0x1c1a19, { metalness: 0.2, roughness: 1.6 }), { rust: 0.62 });
    m.carGlass = new THREE.MeshStandardMaterial({ color: 0x07090c, roughness: 0.09, metalness: 0.1 });
    m.carTrim = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.75 });
    m.carTyre = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.92 });
    m.carRim = P(0x8c9096, { metalness: 0.85, roughness: 0.9 });
    m.carLamp = new THREE.MeshStandardMaterial({ color: 0xa8b0b4, roughness: 0.12, metalness: 0.4 });
    m.carTail = new THREE.MeshStandardMaterial({ color: 0x5a0808, roughness: 0.2 });
    return (this._cars = { paint: m.carPaint, burnt: m.carBurnt, glass: m.carGlass, trim: m.carTrim, tyre: m.carTyre, rim: m.carRim, lamp: m.carLamp, tail: m.carTail });
  }

  addFire(x, y, z, scale, light) {
    const f = { pos: new THREE.Vector3(x, y, z), scale, light: null };
    if (light) {
      const l = new THREE.PointLight(0xff7a2a, 60, 22, 1.7);
      l.position.set(x, y + 1.2, z);
      this.sceneAdd(l);
      f.light = l;
    }
    this.fires.push(f);
    this.groundGlow(x, z, 5 * scale, 0xff6a20, 0.35);
  }

  groundGlow(x, z, size, color, opacity, y = 0) {
    if (!this._glowTex) this._glowTex = radialTexture(128, [[0, 1], [0.35, 0.55], [1, 0]]);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: this._glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.userData.own = true;
    m.position.set(x, y + 0.03, z);
    m.renderOrder = 1;
    this.group.add(m);
  }

  lamp(x, z, ax, az, light) {
    const m = this.mat;
    const pole = new THREE.CylinderGeometry(0.09, 0.13, 6.2, 8);
    pole.translate(x, 3.1, z);
    this.addStatic(pole, m.metal);
    const armLen = 1.8;
    const arm = new THREE.BoxGeometry(0.1, 0.1, armLen);
    arm.rotateY(Math.atan2(ax, az));
    arm.translate(x + ax * armLen / 2, 6.1, z + az * armLen / 2);
    this.addStatic(arm, m.metal);
    const hx = x + ax * armLen, hz = z + az * armLen;
    const head = new THREE.BoxGeometry(0.5, 0.14, 0.32);
    head.rotateY(Math.atan2(ax, az));
    head.translate(hx, 6.0, hz);
    this.addStatic(head, m.metal);
    const bulb = new THREE.PlaneGeometry(0.42, 0.26);
    bulb.rotateX(Math.PI / 2);
    bulb.rotateY(Math.atan2(ax, az));
    bulb.translate(hx, 5.92, hz);
    this.addStatic(bulb, m.lampHead);
    this.addCollider(x - 0.15, x + 0.15, z - 0.15, z + 0.15, 0, 6.2, {});
    this.groundGlow(hx, hz, 13, 0xffa860, light ? 0.18 : 0.28);
    (this.lampHeads ||= []).push({ x: hx, y: 5.9, z: hz, strength: light ? 0.11 : 0.075, r: 2.8, color: 0xffb070 });
    if (light) {
      const l = new THREE.PointLight(0xffb070, 90, 24, 1.6);
      l.position.set(hx, 5.6, hz);
      this.sceneAdd(l);
      this.lampLights.push({ light: l, base: 90, flick: Math.random() < 0.3, t: rand(0, 5) });
    }
  }

  barrier(x, z, ry) {
    // two concrete blocks end to end
    for (const d of [-0.75, 0.75]) this.prop('barrier', x + Math.sin(ry) * d, 0, z + Math.cos(ry) * d, ry + Math.PI / 2, { size: [1.5, 0.82, 0.55] });
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const hx = (0.64 * c + 3 * s) / 2, hz = (0.64 * s + 3 * c) / 2;
    this.addCollider(x - hx, x + hx, z - hz, z + hz, 0, 0.82, { nav: true });
  }

  /** A rusty drum to burn things in. */
  drum(x, z) {
    this.prop('drum', x, 0, z, x + z, { height: 0.9 });
    this.addCollider(x - 0.35, x + 0.35, z - 0.35, z + 0.35, 0, 0.9, {});
  }

  barrel(x, z, y = 0) {
    const obj = normalizedProp(this.assets.models.barrel.scene, { height: 1.15 });
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    obj.position.set(x, y, z);
    obj.rotation.y = rand(0, 6.28);
    this.group.add(obj);
    const r = Math.max(obj.userData.size.x, obj.userData.size.z) / 2;
    const b = {
      obj, pos: new THREE.Vector3(x, y + 0.6, z), hp: 30, alive: true, home: new THREE.Vector3(x, y, z),
      collider: { minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, minY: y, maxY: y + 1.15, barrel: null },
    };
    b.collider.barrel = b;
    this.barrels.push(b);
    return b;
  }

  resetBarrels() {
    for (const b of this.barrels) {
      if (!b.alive) {
        b.alive = true;
        b.hp = 30;
        b.obj.visible = true;
      }
    }
  }

  cone(x, z) {
    const obj = normalizedProp(this.assets.models.cone.scene, { height: 0.7 });
    obj.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    obj.position.set(x, 0, z);
    obj.rotation.y = rand(0, 6.28);
    if (Math.random() < 0.3) { obj.rotation.z = Math.PI / 2; obj.position.y = 0.18; }
    this.group.add(obj);
  }

  buildStreetProps() {
    // wrecked cars
    const cars = [
      [2.8, 18, 0.15], [-3.2, 31, 3.0], [3.4, 44, -0.4, true], [-2.6, -16, 2.9], [0.5, -37, 1.45], [-3.4, -52, 0.2],
      [18, -2.8, 1.62], [31, 3.0, -1.5, true], [47, -1.6, 1.3], [-20, 3.0, 1.5], [-37, -2.6, -1.75], [-51, 2.4, 1.6],
      // parking lot
      [16, 19.5, 0], [22, 19.5, 0.05], [34, 19.5, -0.05], [40, 19.5, 0], [16, 30.5, Math.PI], [28, 30.5, Math.PI + 0.05], [37, 30.5, Math.PI], [25, 42, 0.7],
    ];
    for (const c of cars) this.car(c[0], c[1], c[2], !!c[3]);
    this.startLayout('city:props');

    // lamps (sidewalks)
    const lamps = [
      [7.6, 16, -1, 0, true], [-7.6, 26, 1, 0, false], [7.6, 40, -1, 0, false], [-7.6, 54, 1, 0, false],
      [7.6, -18, -1, 0, false], [-7.6, -30, 1, 0, true], [7.6, -46, -1, 0, false],
      [16, -7.6, 0, 1, true], [27, 7.6, 0, -1, false], [43, -7.6, 0, 1, false],
      [-17, 7.6, 0, -1, true], [-29, -7.6, 0, 1, false], [-46, 7.6, 0, -1, false],
      [30, 25, 0, 1, true], [-31.5, 30, 0, 0.001, false],
    ];
    for (const l of lamps) this.lamp(l[0], l[1], l[2], l[3], l[4]);

    // explosive barrels
    const barrels = [
      [5.2, 23.5], [5.9, 24.6], [-7.6, 12], [7.9, -12.5], [-4.2, -27.5], [12.5, 4.8], [24, 7.8], [-22, -7.8],
      [-31.5, 21], [-44, -31.5], [31.5, -21], [20, 25.3], [44, 36], [-7.8, 40], [7.8, -44], [-46, 3.6],
    ];
    for (const b of barrels) this.barrel(b[0], b[1]);

    // cones
    for (const c of [[1.5, 13], [2.5, 12.2], [-1.2, -11], [11, 1.4], [12, -1.4], [-11, 2], [-12.5, -1.2], [4.5, -36], [-2, -38]]) this.cone(c[0], c[1]);

    // crates and cover around the intersection
    this.crateStack(-8.0, 9.5);
    this.crateStack(10.5, -10.5);
    this.barrier(-4.5, 11.5, Math.PI / 2 + 0.2);
    this.barrier(4.0, -11.0, Math.PI / 2 - 0.3);
    this.barrier(11.5, 3.6, 0.15);
    this.barrier(-11.5, -3.8, -0.2);
    this.trash(-8, -11);
    this.trash(8.2, 11.5);
    this.trash(-8, 34);
    this.trash(8.1, -26);

    // burning oil drums in alleys
    this.addFire(-31.5, 0.9, 45, 0.7, false);
    this.addFire(-46, 0.9, -31.5, 0.7, false);
    this.addFire(31.5, 0.9, -40, 0.7, false);
    for (const [x, z] of [[-31.5, 45], [-46, -31.5], [31.5, -40]]) this.drum(x, z);

    // rubble near buildings
    for (let i = 0; i < 40; i++) {
      const side = pick([[-9.5, rand(-60, 60), 'x'], [9.5, rand(-60, -10), 'x'], [rand(-60, -10), -9.5, 'z'], [rand(-60, -10), 9.5, 'z'], [rand(10, 60), -9.5, 'z']]);
      const r = rand(0.1, 0.35);
      const px = side[0] + rand(-0.3, 0.3) * (side[2] === 'x' ? 1 : 3), pz = side[1] + rand(-0.3, 0.3) * (side[2] === 'z' ? 1 : 3);
      this.prop('rock', px, -0.03, pz, r * 40, { length: r * 2.4, mats: () => this.mat.rubble });
    }
  }

  buildBarricades() {
    // street ends: concrete barriers (zombies pass through gaps); invisible walls for the player
    for (const s of [-1, 1]) {
      const zz = s * 58;
      this.barrier(-6.5, zz, Math.PI / 2);
      this.barrier(6.5, zz, Math.PI / 2);
      this.barrier(-2.5, zz + s * 1.5, Math.PI / 2 + 0.4);
      this.barrier(s * 58, -6.5, 0);
      this.barrier(s * 58, 6.5, 0);
      this.barrier(s * 58 + s * 1.5, 2.5, 0.4);
      this.addCollider(-9, 9, zz + s * 2 - 0.2, zz + s * 2 + 0.2, 0, 20, { playerOnly: true, noBullet: true });
      this.addCollider(s * 58 + s * 2 - 0.2, s * 58 + s * 2 + 0.2, -9, 9, 0, 20, { playerOnly: true, noBullet: true });
    }
    // alley ends + lot gaps
    this.addCollider(-34, -29, 59.8, 60.2, 0, 20, { playerOnly: true, noBullet: true });
    this.addCollider(-60.2, -59.8, -34, -29, 0, 20, { playerOnly: true, noBullet: true });
    this.addCollider(29, 34, -60.2, -59.8, 0, 20, { playerOnly: true, noBullet: true });
    this.addCollider(59.8, 60.2, 33, 37, 0, 20, { playerOnly: true, noBullet: true });
    this.addCollider(33, 37, 59.8, 60.2, 0, 20, { playerOnly: true, noBullet: true });

    // zombie spawn points (outside the playable area)
    this.spawnPoints = [
      [-3, 68], [3, 70], [-3, -68], [3, -70], [68, -3], [70, 3], [-68, 3], [-70, -3],
      [-31.5, 68], [-68, -31.5], [31.5, -68], [70, 35], [35, 70],
    ].map(([x, z]) => new THREE.Vector3(x, 0, z));
  }

  /** Atmosphere for wave events: fog multiplier and an optional blood-red sky. Returns [fogColor, density]. */
  setMood({ fog = 1, red = false } = {}) {
    const col = new THREE.Color(red ? 0x2a0e12 : this.def.fog);
    this.setMist(col, fog);
    this.clouds.material.uniforms.uFog.value.copy(col);
    this.clouds.material.uniforms.uMoonCol.value.set(red ? 0xff4030 : this.def.moonColor);
    this.clouds.material.uniforms.uMoonK.value = red ? 1 : this.def.moon ? 1 : 0.15;
    const dens = this.def.density * fog;
    this.scene.fog.color.copy(col);
    this.scene.fog.density = dens;
    this.domeMat.uniforms.bottom.value.copy(col);
    this.domeMat.uniforms.top.value.set(red ? 0x0b0204 : this.def.skyTop);
    this.moonSprite.material.color.setRGB(red ? 2.2 : 1.1, red ? 0.25 : 1.1, red ? 0.18 : 1.15);
    this.moonSprite.visible = this.def.moon || red;
    this.moon.color.set(red ? 0xff6a5a : this.def.moonColor);
    this.fogColor = col.getHex();
    this.fogDensity = dens;
    return [col.getHex(), dens];
  }

  // ---------------------------------------------------------------- queries
  /** Bullet raycast against level geometry, barrels and ground. */
  raycast(o, d, maxT) {
    let best = null, bestT = maxT;
    for (const c of this.colliders) {
      if (c.noBullet) continue;
      const r = rayAABB(o, d, c, bestT);
      if (r && r.t < bestT) { bestT = r.t; best = { ...r, collider: c, barrel: null }; }
    }
    for (const b of this.barrels) {
      if (!b.alive) continue;
      const r = rayAABB(o, d, b.collider, bestT);
      if (r && r.t < bestT) { bestT = r.t; best = { ...r, collider: b.collider, barrel: b }; }
    }
    if (d.y < -1e-6) {
      const t = -o.y / d.y;
      if (t > 0 && t < bestT) { bestT = t; best = { t, axis: 1, sign: 1, collider: null, barrel: null, ground: true }; }
    }
    if (!best) return null;
    best.point = new THREE.Vector3().copy(d).multiplyScalar(best.t).add(o);
    best.normal = new THREE.Vector3();
    best.normal.setComponent(best.axis, best.sign);
    return best;
  }

  /** Bucket the static colliders into a coarse grid so collision only looks at nearby boxes. */
  buildColliderGrid() {
    const C = 4, n = Math.ceil((MAP_MAX - MAP_MIN) / C);
    const cells = Array.from({ length: n * n }, () => []);
    const ci = (v) => Math.max(0, Math.min(n - 1, Math.floor((v - MAP_MIN) / C)));
    for (const c of this.colliders) {
      for (let j = ci(c.minZ); j <= ci(c.maxZ); j++) for (let i = ci(c.minX); i <= ci(c.maxX); i++) cells[j * n + i].push(c);
    }
    this.cg = { n, cells, ci, count: this.colliders.length };
    this._stamp = 0;
  }

  /**
   * Circle-vs-boxes collision; returns ground height under the circle.
   * Low boxes (top within a step of the feet) are stood on; boxes entirely above the head are ignored,
   * which is what makes multi-storey maps work. `skipLow` ignores boxes lower than that (vaulting).
   * The last low obstacle that pushed a zombie is left in this.lastLow.
   */
  collide(pos, radius, feetY, height, isPlayer, skipLow = -1) {
    let ground = 0;
    const step = 0.45;
    this.lastLow = null;
    const test = (c) => {
      if (isPlayer ? c.zombieOnly : c.playerOnly) return;
      if (pos.x + radius < c.minX || pos.x - radius > c.maxX || pos.z + radius < c.minZ || pos.z - radius > c.maxZ) return;
      if (feetY + step >= c.maxY) {
        // standing on top
        const cx = Math.max(c.minX, Math.min(pos.x, c.maxX)), cz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
        const dx = pos.x - cx, dz = pos.z - cz;
        if (dx * dx + dz * dz < radius * radius * 0.5) ground = Math.max(ground, c.maxY);
        return;
      }
      if (c.minY > feetY + height) return;
      if (c.maxY <= skipLow) return;
      if (pushOutCircle(pos, radius, c) && !isPlayer && c.maxY - feetY <= 1.2 && !c.barrel && !c.noVault) this.lastLow = c;
    };
    if (!this.cg || this.cg.count !== this.colliders.length) this.buildColliderGrid();
    const { n, cells, ci } = this.cg;
    const stamp = ++this._stamp;
    const i0 = ci(pos.x - radius), i1 = ci(pos.x + radius), j0 = ci(pos.z - radius), j1 = ci(pos.z + radius);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      for (const c of cells[j * n + i]) {
        if (c._s === stamp) continue;
        c._s = stamp;
        test(c);
      }
    }
    for (const b of this.barrels) if (b.alive) test(b.collider);
    return ground;
  }

  // ---------------------------------------------------------------- floors (multi-storey maps)
  /** Index of the floor a height belongs to. */
  floorOf(y) {
    const F = this.floors;
    let f = 0;
    for (let i = 1; i < F.length; i++) if (y > F[i].y - 2.25) f = i;
    return f;
  }

  /** Height of the walkable floor under a point (upper-floor slabs on multi-storey maps, else 0). */
  groundBelow(x, y, z) {
    let best = 0;
    for (const s of this.slabs || []) {
      if (s.y <= y + 0.4 && s.y > best && x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) best = s.y;
    }
    const L = this.links.length ? this.linkAt(x, z) : null;
    if (L && L.heightAt) best = Math.max(best, Math.min(y + 0.4, L.heightAt(x, z)));
    return best;
  }

  /** Escalator / stair link containing (x, z), if any. */
  linkAt(x, z, margin = 0) {
    for (const L of this.links) {
      if (x > L.minX - margin && x < L.maxX + margin && z > L.minZ - margin && z < L.maxZ + margin) return L;
    }
    return null;
  }

  /**
   * Recompute the chase flow fields around the players. Each target gets its floor and escalator
   * (target.floor, target.link); every floor with players gets one field seeded at all of them,
   * so zombies flow toward the nearest one.
   */
  updateNav(targets) {
    const seeds = this.floors.map(() => []);
    for (const t of targets) {
      const P = t.pos;
      const f = this.floorOf(P.y);
      const L = this.linkAt(P.x, P.z);
      t.floor = f;
      t.link = L;
      if (t.dead) continue;
      let x = P.x, z = P.z;
      if (L) { const e = L.ends[0].f === f ? L.ends[0] : L.ends[1]; x = e.x; z = e.z; }
      seeds[f].push([x, z]);
    }
    if (targets[0]) { this.playerFloor = targets[0].floor; this.playerLink = targets[0].link; }
    seeds.forEach((s, f) => { if (s.length) this.floors[f].nav.compute(s[0][0], s[0][1], this.floors[f].nav.dist, s.slice(1)); });
  }

  /** Static fields toward the links of every floor. */
  buildLinkFields() {
    for (let f = 0; f < this.floors.length; f++) {
      const pts = [];
      for (const L of this.links) for (const e of L.ends) if (e.f === f) pts.push([e.x, e.z]);
      this.floors[f].linkDist = pts.length ? this.floors[f].nav.computeMulti(pts) : null;
    }
  }

  update(dt, camPos, focus) {
    this.time += dt;
    this.updateAtmosphere(dt, camPos);
    this.clouds.material.uniforms.uT.value = this.time;
    for (const b of this.blinkers) b.mesh.visible = (this.time + b.phase) % b.period < b.on;
    this.sky.position.copy(camPos);
    // shadow follows player
    if ((this.moonTurn = !this.moonTurn)) { // drawn every other frame
      this.moon.position.copy(focus).addScaledVector(this.moonDir, 60);
      this.moon.target.position.copy(focus);
      this.moon.shadow.needsUpdate = true;
    }
    for (const f of this.fires) {
      if (f.light) f.light.intensity = 60 * (0.75 + 0.25 * Math.sin(this.time * 17 + f.pos.x) * Math.sin(this.time * 7.3));
    }
    for (const l of this.lampLights) {
      l.cur ??= l.base;
      if (l.flick && (l.t -= dt) < 0) {
        l.cur = Math.random() < 0.5 ? l.base * 0.15 : l.base;
        l.t = Math.random() < 0.7 ? rand(0.03, 0.12) : rand(1, 5);
      }
      l.light.intensity = l.cur * (l.dim ?? 1); // dimmed while a shadow-casting lamp stands in for it
    }
    for (const n of this.neons) {
      if (!n.flick) continue;
      n.t -= dt;
      if (n.t < 0) {
        const on = Math.random() < 0.65;
        n.mesh.material.color.copy(n.base).multiplyScalar(on ? 1 : 0.12);
        n.t = on ? rand(0.5, 4) : rand(0.04, 0.2);
      }
    }
  }
}

Object.assign(World.prototype, atmosphereMixin);
