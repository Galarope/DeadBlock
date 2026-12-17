import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { normalizedProp } from './assets.js';
import { buildDocks, puddleTexture } from './maps/docks.js';
import { buildMall } from './maps/mall.js';
import { atmosphereMixin } from './maps/atmosphere.js';
import { makeCanvas, canvasTexture, radialTexture, rand, pick, rayAABB, pushOutCircle } from './util.js';

export const FOG_COLOR = 0x121824;
export const FOG_DENSITY = 0.021;

/** Playable maps. Atmosphere values are the base mood; wave events tint on top of them. */
export const MAPS = {
  city: {
    name: 'Dead Block', sub: 'Ruined downtown crossroads', desc: 'Tight streets, alleys and a fenced parking lot. Burning wrecks, flickering neon.',
    fog: 0x121824, density: 0.021, skyTop: 0x03050b, stars: true, moon: true, hemi: [0x6a7ca8, 0x2a2420, 1.25], moonColor: 0xaabfff, moonI: 1.6, rain: false, hold: 'Hold the block.',
  },
  docks: {
    name: 'Harbor 9', sub: 'Container port in the rain', desc: 'Open quay, container mazes, a gantry crane and a moored freighter. Long sightlines, sodium lights.',
    fog: 0x0f181c, density: 0.024, skyTop: 0x020406, stars: false, moon: false, hemi: [0x5a6e82, 0x2a2016, 1.1], moonColor: 0x9ab4d0, moonI: 0.85, rain: true, hold: 'Hold the harbor.',
  },
  mall: {
    name: 'Northgate Mall', sub: 'Two-storey shopping mall', desc: 'Shops on two floors around a skylit atrium. Broken escalators, a bridge, a food court and a cinema.',
    fog: 0x0e0d14, density: 0.026, skyTop: 0x020306, stars: true, moon: true, hemi: [0x8a96b4, 0x3a3028, 1.35], moonColor: 0xa8bcff, moonI: 1.5, rain: false, hold: 'Hold the mall.',
    mistY: [0.3, 4.75], mistOpacity: 0.2, indoor: true,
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

// ------------------------------------------------------------------ textures
function facadeTextures(brickImg, variant) {
  const S = 512;
  const [c, g] = makeCanvas(S, S);
  const [ec, eg] = makeCanvas(S, S);
  if (variant === 1) {
    g.fillStyle = '#6d6a64';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 2500; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${rand(0.02, 0.07)})`;
      g.fillRect(rand(0, S), rand(0, S), rand(2, 10), rand(2, 10));
    }
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let y = 0; y < S; y += 128) g.fillRect(0, y + 118, S, 10);
  } else {
    for (let y = 0; y < S; y += 128) for (let x = 0; x < S; x += 128) g.drawImage(brickImg, x, y, 128, 128);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = variant === 0 ? '#b8786a' : '#77685c';
    g.fillRect(0, 0, S, S);
    g.globalCompositeOperation = 'source-over';
  }
  // grime streaks
  for (let i = 0; i < 40; i++) {
    const x = rand(0, S), w = rand(4, 20);
    const grd = g.createLinearGradient(0, 0, 0, S);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(1, `rgba(0,0,0,${rand(0.05, 0.2)})`);
    g.fillStyle = grd;
    g.fillRect(x, 0, w, S);
  }
  eg.fillStyle = '#000';
  eg.fillRect(0, 0, S, S);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const x = col * 128, y = row * 128;
      const wx = x + 30, wy = y + 24, ww = 68, wh = 82;
      g.fillStyle = '#2b2826';
      g.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
      g.fillStyle = '#4a4642';
      g.fillRect(wx - 8, wy + wh + 2, ww + 16, 7);
      const r = Math.random();
      if (r < 0.13) {
        g.fillStyle = '#0c0c0c';
        g.fillRect(wx, wy, ww, wh);
        for (let p = 0; p < 4; p++) {
          g.fillStyle = ['#5a4128', '#4b3520', '#634a2e'][p % 3];
          g.save();
          g.translate(wx + ww / 2, wy + 12 + p * 20);
          g.rotate(rand(-0.15, 0.15));
          g.fillRect(-ww / 2 - 4, -6, ww + 8, 13);
          g.restore();
        }
      } else if (r < 0.33) {
        const warm = Math.random() < 0.75;
        const c1 = warm ? '#ffd08a' : '#bfd8ff', c2 = warm ? '#b0632a' : '#4a6a9a';
        for (const ctx of [g, eg]) {
          const grd = ctx.createLinearGradient(0, wy, 0, wy + wh);
          grd.addColorStop(0, c2);
          grd.addColorStop(0.5, c1);
          grd.addColorStop(1, c2);
          ctx.fillStyle = grd;
          ctx.fillRect(wx, wy, ww, wh);
          if (Math.random() < 0.5) {
            ctx.fillStyle = 'rgba(30,15,5,0.85)';
            ctx.fillRect(wx, wy, ww * rand(0.2, 0.45), wh);
          }
        }
      } else {
        const grd = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        grd.addColorStop(0, '#1c2430');
        grd.addColorStop(0.5, '#0c1016');
        grd.addColorStop(1, '#161c26');
        g.fillStyle = grd;
        g.fillRect(wx, wy, ww, wh);
        if (Math.random() < 0.3) {
          // broken glass
          g.strokeStyle = 'rgba(160,170,190,0.35)';
          g.beginPath();
          const cx = wx + rand(10, ww - 10), cy = wy + rand(10, wh - 10);
          for (let k = 0; k < 6; k++) { g.moveTo(cx, cy); g.lineTo(cx + rand(-40, 40), cy + rand(-40, 40)); }
          g.stroke();
        }
      }
      g.fillStyle = '#2b2826';
      g.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      g.fillRect(wx, wy + wh * 0.45, ww, 4);
    }
  }
  return { map: canvasTexture(c), emissiveMap: canvasTexture(ec) };
}

export function chainLinkTexture() {
  const [c, g] = makeCanvas(64, 64);
  g.strokeStyle = 'rgba(170,175,180,1)';
  g.lineWidth = 2.2;
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(64, 64);
  g.moveTo(64, 0); g.lineTo(0, 64);
  g.moveTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.lineTo(0, 32); g.closePath();
  g.stroke();
  const t = canvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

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
  g.fillStyle = '#0b0e15';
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

/** Scale the uv attribute of a geometry. */
export function scaleUV(geo, su, sv, ou = 0, ov = 0) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su + ou, uv.getY(i) * sv + ov);
  return geo;
}

// ------------------------------------------------------------------ world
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
    this.nav = new NavGrid(MAP_MIN, MAP_MAX, 1);
    this.time = 0;

    // the layout is built from a fixed random sequence per map, so co-op players get the same one
    const realRandom = Math.random;
    let seed = [...this.mapId].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 1779033703) >>> 0;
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
    this.sky.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    this._carTex?.dispose?.();
    for (const m of Object.values(this.mat).flat()) {
      for (const k of ['map', 'alphaMap', 'normalMap']) if (m[k] && m[k].isCanvasTexture) m[k].dispose();
      m.dispose();
    }
    for (const l of this.mist || []) { l.tex.dispose(); l.m.material.dispose(); }
    this.coneMats?.forEach((m) => m.dispose());
    if (this.ash) { this.ash.geometry.dispose(); this.ash.material.map?.dispose(); this.ash.material.dispose(); }
    this._glowTex?.dispose();
    for (const n of this.neons) { n.mesh.material.map?.dispose(); n.mesh.material.dispose(); }
    this.group.traverse((o) => { if (o.isMesh && o.userData.own && o.material?.isMeshBasicMaterial && o.material.blending === THREE.AdditiveBlending) o.material.dispose(); });
    for (const m of this.facades) { m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); }
    if (this.rain) { this.rain.geometry.dispose(); this.rain.material.dispose(); }
  }

  // ---------------------------------------------------------------- helpers
  makeMaterials() {
    const t = this.assets.tex;
    const asphalt = t.asphalt;
    const cobble = t.cobble;
    this.mat = {
      asphalt: new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.92, color: 0x8a8a8a }),
      cobble: new THREE.MeshStandardMaterial({ map: cobble, roughness: 0.95, color: 0x8c8c8c }),
      concrete: new THREE.MeshStandardMaterial({ color: 0x8a8780, roughness: 0.95 }),
      darkConcrete: new THREE.MeshStandardMaterial({ color: 0x4a4844, roughness: 0.95 }),
      roof: new THREE.MeshStandardMaterial({ color: 0x232325, roughness: 1 }),
      lineYellow: new THREE.MeshStandardMaterial({ color: 0xb8962a, roughness: 0.8 }),
      lineWhite: new THREE.MeshStandardMaterial({ color: 0xa8a8a0, roughness: 0.8 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.7, roughness: 0.5 }),
      lampHead: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.4).multiplyScalar(3), toneMapped: false }),
      dumpster: new THREE.MeshStandardMaterial({ color: 0x2f4a33, metalness: 0.4, roughness: 0.7 }),
      crate: new THREE.MeshStandardMaterial({ map: t.crate, roughness: 0.85 }),
      bag: new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.4 }),
      fence: new THREE.MeshStandardMaterial({ map: chainLinkTexture(), alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 }),
      awning: [0x5a1e1e, 0x1e3a5a, 0x2e4a24].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, side: THREE.DoubleSide })),
      rubble: new THREE.MeshStandardMaterial({ color: 0x55504a, roughness: 1 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x223344, emissive: 0x88aacc, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.5 }),
    };
    const brick = this.assets.tex.brick.image;
    this.facades = [0, 1, 2].map((v) => {
      const f = facadeTextures(brick, v);
      for (const tx of [f.map, f.emissiveMap]) tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
      return new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.9 });
    });
  }

  addStatic(geo, mat) {
    if (!this.static.has(mat)) this.static.set(mat, []);
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.clearGroups();
    this.static.get(mat).push(g);
  }

  finalizeStatic() {
    for (const [mat, geos] of this.static) {
      const merged = mergeGeometries(geos, false);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.userData.own = true;
      mesh.castShadow = !mat.transparent && mat !== this.mat.lampHead && !mat.userData.noShadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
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
    if (collide) {
      const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
      const hx = (w * c + d * s) / 2, hz = (w * s + d * c) / 2;
      return this.addCollider(x - hx, x + hx, z - hz, z + hz, y - h / 2, y + h / 2, typeof collide === 'object' ? collide : {});
    }
    return null;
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
    // moon
    const [mc, mg] = makeCanvas(256, 256);
    const grd = mg.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, 'rgba(255,255,245,1)');
    grd.addColorStop(0.16, 'rgba(240,244,255,1)');
    grd.addColorStop(0.2, 'rgba(180,200,255,0.35)');
    grd.addColorStop(0.5, 'rgba(120,140,200,0.08)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    mg.fillStyle = grd;
    mg.fillRect(0, 0, 256, 256);
    const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: canvasTexture(mc), fog: false, depthWrite: false, transparent: true, color: new THREE.Color(1.6, 1.6, 1.7), toneMapped: false }));
    moonSprite.scale.setScalar(110);
    this.moonSprite = moonSprite;
    moonSprite.position.copy(this.moonDir).multiplyScalar(400);
    moonSprite.visible = this.def.moon;
    sky.add(moonSprite);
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
    // rain puddles along the roads: glossy patches that catch lamp and neon light
    m.puddle = new THREE.MeshStandardMaterial({ color: 0x14171a, roughness: 0.03, metalness: 0.1, opacity: 0.8, alphaMap: puddleTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    m.puddle.userData.noShadow = true;
    for (let i = 0; i < 34; i++) {
      const along = rand(-56, 56), across = rand(-5, 5), s = rand(1.6, 4.2);
      const g = new THREE.PlaneGeometry(s, s * rand(0.55, 1));
      g.rotateX(-Math.PI / 2);
      g.rotateY(rand(0, 6.28));
      if (i % 2) g.translate(across, 0.009, along); else g.translate(along, 0.009, across);
      this.addStatic(g, m.puddle);
    }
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
    if (Math.random() < 0.5) this.sbox(rand(2, 4), rand(1.5, 3), rand(2, 4), this.mat.metal, cx + rand(-w / 4, w / 4), h + 1, cz + rand(-d / 4, d / 4));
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
    // Quadrant (-x, +z): alley along z at x in [-34,-29]
    this.building(-29, -9, 9, 30, 16, 0, { e: true });
    this.building(-29, -9, 30, 52, 24, 1, { e: true });
    this.building(-29, -9, 52, 80, 12, 2, { e: true });
    this.building(-80, -34, 9, 40, 28, 1, { n: true });
    this.building(-80, -34, 40, 80, 14, 0);
    this.neon('MOTEL', '#ff3b5c', -8.9, 6.2, 19, Math.PI / 2, 6);
    // Quadrant (-x, -z): alley along x at z in [-34,-29]
    this.building(-30, -9, -29, -9, 12, 2, { s: true, e: true });
    this.building(-55, -30, -29, -9, 22, 0, { s: true });
    this.building(-80, -55, -29, -9, 16, 1, { s: true });
    this.building(-40, -9, -80, -34, 30, 1, { e: true });
    this.building(-80, -40, -80, -34, 18, 2);
    this.neon('BAR', '#36c8ff', -19, 5.6, -8.9, 0, 4);
    // Quadrant (+x, -z): alley along z at x in [29,34]
    this.building(9, 29, -28, -9, 10, 1, { w: true, s: true });
    this.building(9, 29, -50, -28, 20, 0, { w: true });
    this.building(9, 29, -80, -50, 26, 2, { w: true });
    this.building(34, 80, -40, -9, 16, 2, { s: true });
    this.building(34, 80, -80, -40, 24, 0);
    this.neon('PHARMACY', '#3dff7a', 8.9, 5.4, -18, -Math.PI / 2, 7);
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
        if (kind === 0) this.dumpster(x + side * 1.55, z, Math.PI / 2);
        else if (kind === 1) this.crateStack(x + side * 1.7, z);
        else this.trash(x + side * 1.8, z);
      } else {
        if (kind === 0) this.dumpster(x, z + side * 1.55, 0);
        else if (kind === 1) this.crateStack(x, z + side * 1.7);
        else this.trash(x, z + side * 1.8);
      }
    }
  }

  dumpster(x, z, ry) {
    this.sbox(2.6, 1.3, 1.4, this.mat.dumpster, x, 0.65, z, ry, true);
    this.sbox(2.7, 0.1, 1.5, this.mat.dumpster, x, 1.35, z, ry);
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
      const g = new THREE.SphereGeometry(rand(0.25, 0.4), 7, 5);
      g.scale(1, 0.75, 1);
      g.translate(x + rand(-0.6, 0.6), 0.2, z + rand(-0.6, 0.6));
      this.addStatic(g, this.mat.bag);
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
  /** Repaint the Babylon car texture: grimy paint + rust, dark cracked glass instead of cartoon passengers. */
  carTexture(src) {
    if (this._carTex !== undefined) return this._carTex;
    const img = src && src.image;
    if (!img || !img.width) return (this._carTex = null);
    const W = img.width, H = img.height, sx = W / 992, sy = H / 302;
    const [c, g] = makeCanvas(W, H);
    g.fillStyle = '#c4c4c0';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '40,30,20' : '255,255,255'},${rand(0.03, 0.1)})`;
      g.fillRect(rand(0, W), rand(0, H), rand(2, 14) * sx, rand(2, 14) * sy);
    }
    for (let i = 0; i < 26; i++) {
      const x = rand(0, W), y = rand(0, H), r = rand(8, 40) * sx;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(110,55,20,0.85)');
      grd.addColorStop(1, 'rgba(110,55,20,0)');
      g.fillStyle = grd;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const win = [[22, 180, 88, 114], [128, 180, 90, 114], [228, 180, 94, 114], [414, 13, 114, 124], [844, 13, 114, 124]];
    for (const [x, y, w, h] of win) {
      const X = x * sx, Y = y * sy, Wd = w * sx, Hd = h * sy;
      const grd = g.createLinearGradient(X, Y, X + Wd, Y + Hd);
      grd.addColorStop(0, '#1a2028');
      grd.addColorStop(0.5, '#07090c');
      grd.addColorStop(1, '#141a22');
      g.fillStyle = grd;
      g.fillRect(X, Y, Wd, Hd);
      g.strokeStyle = 'rgba(190,200,215,0.35)';
      g.lineWidth = 1.5;
      g.beginPath();
      const cx = X + Wd * rand(0.3, 0.7), cy = Y + Hd * rand(0.3, 0.7);
      for (let k = 0; k < 7; k++) { g.moveTo(cx, cy); g.lineTo(cx + rand(-Wd, Wd) * 0.6, cy + rand(-Hd, Hd) * 0.6); }
      g.stroke();
    }
    const t = canvasTexture(c);
    t.flipY = src.flipY;
    return (this._carTex = t);
  }

  car(x, z, ry, burning = false) {
    const base = normalizedProp(this.assets.models.car.scene, { length: 4.3 });
    const size = base.userData.size;
    if (size.x > size.z) {
      base.children[0].rotation.y = Math.PI / 2;
      const t = size.x; size.x = size.z; size.z = t;
    }
    const tint = burning ? new THREE.Color(0x1c1a18) : new THREE.Color(pick([0x7a7a7a, 0x6a4535, 0x4a5a6a, 0x5a5a48, 0x6a2a2a, 0x8a8070]));
    base.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.material = o.material.clone();
        if (o.material.name === 'carMat') {
          const t = this.carTexture(o.material.map);
          if (t) o.material.map = t;
          o.material.color.setScalar(1);
        }
        o.material.color.multiply(tint);
        o.material.roughness = Math.max(0.55, o.material.roughness ?? 0.6);
      }
    });
    base.position.set(x, 0, z);
    base.rotation.y = ry;
    base.rotation.z = rand(-0.03, 0.03);
    this.group.add(base);
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const hx = (size.x * c + size.z * s) / 2 * 0.92, hz = (size.x * s + size.z * c) / 2 * 0.92;
    this.addCollider(x - hx, x + hx, z - hz, z + hz, 0, size.y * 0.9, { nav: true, metal: true });
    if (burning) this.addFire(x, size.y * 0.75, z, 1.6, true);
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
    const shape = new THREE.Shape();
    shape.moveTo(-0.32, 0);
    shape.lineTo(0.32, 0);
    shape.lineTo(0.12, 0.25);
    shape.lineTo(0.1, 0.82);
    shape.lineTo(-0.1, 0.82);
    shape.lineTo(-0.12, 0.25);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false });
    g.translate(0, 0, -1.5);
    g.rotateY(ry);
    g.translate(x, 0, z);
    this.addStatic(g, this.mat.concrete);
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const hx = (0.64 * c + 3 * s) / 2, hz = (0.64 * s + 3 * c) / 2;
    this.addCollider(x - hx, x + hx, z - hz, z + hz, 0, 0.82, { nav: true });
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
    for (const [x, z] of [[-31.5, 45], [-46, -31.5], [31.5, -40]]) {
      const g = new THREE.CylinderGeometry(0.32, 0.32, 0.9, 12, 1, true);
      g.translate(x, 0.45, z);
      this.addStatic(g, this.mat.metal);
      this.addCollider(x - 0.35, x + 0.35, z - 0.35, z + 0.35, 0, 0.9, {});
    }

    // rubble near buildings
    for (let i = 0; i < 40; i++) {
      const side = pick([[-9.5, rand(-60, 60), 'x'], [9.5, rand(-60, -10), 'x'], [rand(-60, -10), -9.5, 'z'], [rand(-60, -10), 9.5, 'z'], [rand(10, 60), -9.5, 'z']]);
      const g = new THREE.DodecahedronGeometry(rand(0.1, 0.35), 0);
      g.translate(side[0] + rand(-0.3, 0.3) * (side[2] === 'x' ? 1 : 3), 0.08, side[1] + rand(-0.3, 0.3) * (side[2] === 'z' ? 1 : 3));
      this.addStatic(g, this.mat.rubble);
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
    const dens = this.def.density * fog;
    this.scene.fog.color.copy(col);
    this.scene.fog.density = dens;
    this.domeMat.uniforms.bottom.value.copy(col);
    this.domeMat.uniforms.top.value.set(red ? 0x0b0204 : this.def.skyTop);
    this.moonSprite.material.color.setRGB(red ? 3 : 1.6, red ? 0.35 : 1.6, red ? 0.25 : 1.7);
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
    for (const b of this.blinkers) b.mesh.visible = (this.time + b.phase) % b.period < b.on;
    this.sky.position.copy(camPos);
    // shadow follows player
    this.moon.position.copy(focus).addScaledVector(this.moonDir, 60);
    this.moon.target.position.copy(focus);
    for (const f of this.fires) {
      // cartoon light bands turn every intensity change into a jump of whole bands: keep lights steady there
      const amp = this.softFlicker ? 0.05 : 0.25;
      if (f.light) f.light.intensity = 60 * (1 - amp + amp * Math.sin(this.time * 17 + f.pos.x) * Math.sin(this.time * 7.3));
    }
    for (const l of this.lampLights) {
      if (!l.flick) continue;
      if (this.softFlicker) { l.light.intensity = l.base; continue; }
      l.t -= dt;
      if (l.t < 0) {
        l.light.intensity = Math.random() < 0.5 ? l.base * 0.15 : l.base;
        l.t = Math.random() < 0.7 ? rand(0.03, 0.12) : rand(1, 5);
      }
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
