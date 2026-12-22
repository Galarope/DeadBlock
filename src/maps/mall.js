import * as THREE from 'three';
import { makeCanvas, canvasTexture, rand, pick } from '../util.js';
import { patchGround, ribNormal, tileNormal, tiled } from '../gfx/materials.js';

// "Northgate Mall": two floors of shops around a skylit atrium. Two broken escalators and a bridge
// link the floors; food court and entrances to the north/south on the ground floor, a cinema and an
// arcade upstairs. Zombies pour in through the doors and out of the back rooms of the shops.

const F1 = 4.5; // upper floor height
const SLAB_B = 4.2; // underside of the upper slab
const ROOF = 9.5; // underside of the roof
const XW = 40, ZW = 52; // building half extents
const SHOP_X = 26; // shop fronts at x = ±26
const ATR_X = 12, ATR_Z = 30; // atrium void half extents
const BRIDGE = 2.5;
const UNITS = [[-50, -34], [-34, -18], [-18, -2], [2, 18], [18, 34], [34, 50]];
const NAMES = [
  ['MEGABYTE', 0x40c8ff], ['SOLE CITY', 0xff7a2a], ['LUXE', 0xff4ab4], ['PAGE TURNER', 0xffd060], ['TOY BOX', 0x6aff6a], ['FRESH MART', 0x40ffb0],
  ['NOVA', 0xa070ff], ['VINYL', 0xff3b5c], ['SPORTZONE', 0x40a0ff], ['GLAM', 0xffa0e0], ['HOME+', 0xffe080], ['GADGETRY', 0x40e8ff],
  ['DENIM CO', 0x6a9aff], ['SWEET TOOTH', 0xff70a0], ['OPTIKA', 0x80ffe0], ['PET PALS', 0xffc040], ['BEAUTY BAR', 0xff60d0], ['GAMEHUT', 0x70ff40],
  ['TIMEPIECE', 0xffd8a0], ['TRAVELLER', 0x60c0ff], ['KICKS', 0xff5a3a], ['ARTISAN', 0xe0c080], ['PHONE LAB', 0x40ffd0], ['MOOD', 0xc080ff],
];

function tileTexture() {
  const S = 512, n = 4, t = S / n;
  const [c, g] = makeCanvas(S * 2, S * 2);
  g.scale(2, 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = (i + j) % 2 ? 196 : 168;
    g.fillStyle = `rgb(${v},${v - 6},${v - 14})`;
    g.fillRect(i * t, j * t, t, t);
    // marble veins
    g.strokeStyle = 'rgba(90,80,70,0.18)';
    g.lineWidth = 1.5;
    g.beginPath();
    let x = i * t + rand(0, t), y = j * t;
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += rand(-14, 14); y += t / 6; g.lineTo(x, y); }
    g.stroke();
  }
  g.fillStyle = 'rgba(40,36,32,0.9)';
  for (let k = 0; k <= n; k++) { g.fillRect(k * t - 1.5, 0, 3, S); g.fillRect(0, k * t - 1.5, S, 3); }
  // scuffs, dirt and dried blood
  for (let i = 0; i < 70; i++) {
    g.fillStyle = Math.random() < 0.15 ? `rgba(70,8,6,${rand(0.15, 0.4)})` : `rgba(30,26,22,${rand(0.05, 0.16)})`;
    g.beginPath();
    g.ellipse(rand(0, S), rand(0, S), rand(3, 26), rand(2, 12), rand(0, 3), 0, 7);
    g.fill();
  }
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function panelTexture(base, seam) {
  const S = 256;
  const [c, g] = makeCanvas(S, S);
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  g.fillStyle = seam;
  g.fillRect(0, 0, S, 3);
  g.fillRect(0, 0, 3, S);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(20,18,16,${rand(0.03, 0.12)})`;
    g.fillRect(rand(0, S), rand(0, S), rand(2, 10), rand(10, 80));
  }
  const grd = g.createLinearGradient(0, 0, 0, S);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function shutterTexture() {
  const W = 128, H = 256;
  const [c, g] = makeCanvas(W, H);
  g.fillStyle = '#6a6e72';
  g.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 8) {
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(0, y, W, 2);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(0, y + 5, W, 3);
  }
  for (let i = 0; i < 25; i++) {
    g.fillStyle = `rgba(${pick(['120,40,20', '20,20,20', '160,20,20'])},${rand(0.08, 0.3)})`;
    g.fillRect(rand(0, W), rand(0, H), rand(4, 30), rand(4, 40));
  }
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** UV-scaled box (merged static geometry), optionally solid. y0 = bottom. */
function box(w, sx, sy, sz, mat, x, y0, z, col = {}, tile = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (tile) {
    const uv = g.attributes.uv;
    const n = g.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      const su = ax > 0.5 ? sz : sx, sv = ay > 0.5 ? sz : sy;
      uv.setXY(i, (uv.getX(i) * su) / tile, (uv.getY(i) * sv) / tile);
    }
  }
  g.translate(x, y0 + sy / 2, z);
  w.addStatic(g, mat);
  if (col) return w.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, y0, y0 + sy, col);
  return null;
}

function plane(w, sx, sz, mat, x, y, z, tile, down = false) {
  const g = new THREE.PlaneGeometry(sx, sz);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * sx) / tile, (uv.getY(i) * sz) / tile);
  g.rotateX(down ? Math.PI / 2 : -Math.PI / 2);
  g.translate(x, y, z);
  w.addStatic(g, mat);
}

export function buildMall(w) {
  const T = w.assets.tex, m = w.mat, C = w.assets.pbr.concrete;
  const plaster = { normalMap: C.nor, normalScale: new THREE.Vector2(0.45, 0.45) };
  const tileTex = tileTexture();
  const M = (o) => new THREE.MeshStandardMaterial(o);
  Object.assign(m, {
    tile: patchGround(M({ map: tileTex, roughness: 0.3, color: 0xb0aca4, normalMap: tiled(tileNormal(), 4) }), { macro: 0.45 }),
    mallWall: M({ map: panelTexture('#a8a294', 'rgba(60,56,50,0.6)'), roughness: 0.85, ...plaster }),
    shopWall: M({ map: panelTexture('#6e6a64', 'rgba(30,28,26,0.6)'), roughness: 0.9, ...plaster }),
    ceiling: M({ map: panelTexture('#77777e', 'rgba(25,25,30,0.8)'), roughness: 0.95, ...plaster, emissive: 0x0c0c10 }),
    shutter: M({ map: shutterTexture(), metalness: 0.5, roughness: 0.42, normalMap: tiled(ribNormal(true), 1, 32) }),
    pillar: w.concreteMat(0xd8d2c6),
    trim: w.metalMat(0x1a1b1e, { metalness: 0.6 }),
    steel: w.metalMat(0x8a8e94, { metalness: 0.85, roughness: 0.75 }),
    stepMat: w.metalMat(0x45484e, { metalness: 0.7 }),
    railGlass: M({ color: 0x9ab8c8, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false }),
    skyGlass: M({ color: 0x8aa0c0, metalness: 0.3, roughness: 0.1, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
    wood: M({ map: T.wood, roughness: 0.7, color: 0x9a7a5a }),
    counter: M({ color: 0x2a2c30, roughness: 0.5, metalness: 0.3 }),
    shelf: M({ color: 0x5a5e64, roughness: 0.6, metalness: 0.4 }),
    goods: [0x8a2a24, 0x2a5a8a, 0xb89a3a, 0x3a7a4a, 0x7a3a8a, 0xc8c0b0].map((c) => M({ color: c, roughness: 0.8 })),
    plant: M({ color: 0x2a4a22, roughness: 0.9 }),
    water: M({ color: 0x0a1418, roughness: 0.05, metalness: 0.4 }),
    screen: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 0.9, 1.6), toneMapped: false }),
    screen2: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.3, 1.2), toneMapped: false }),
    strip: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.85, 1.0), toneMapped: false }),
    panelLight: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.4, 2.6), toneMapped: false }),
  });
  m.railGlass.userData.noShadow = true;
  m.skyGlass.userData.noShadow = true;
  w.lampHeads = [];
  w.slabs = [];

  // ---------------------------------------------------------------- outside: parking strips by the doors
  w.startLayout();
  plane(w, 160, 160, m.asphalt, 0, -0.004, 0, 8);
  for (const s of [1, -1]) {
    for (let i = -3; i <= 3; i++) box(w, 0.12, 0.02, 4, m.lineWhite, i * 6, 0, s * 60, false);
    w.lamp(-12, s * 57, 1, 0, false);
    w.lamp(12, s * 57, -1, 0, false);
    w.car(-18, s * 58, Math.PI / 2 + rand(-0.3, 0.3), false);
  }
  w.car(19, 59, 0.4, false);
  w.startLayout('mall:floors');

  // ---------------------------------------------------------------- floors, slab, roof
  plane(w, XW * 2, ZW * 2, m.tile, 0, 0.005, 0, 4);
  const slabRects = [
    [-XW, -ATR_X, -ZW, ZW], [ATR_X, XW, -ZW, ZW], [-ATR_X, ATR_X, ATR_Z, ZW], [-ATR_X, ATR_X, -ZW, -ATR_Z], [-ATR_X, ATR_X, -BRIDGE, BRIDGE],
  ];
  for (const [x0, x1, z0, z1] of slabRects) {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, sx = x1 - x0, sz = z1 - z0;
    box(w, sx, F1 - SLAB_B, sz, m.ceiling, cx, SLAB_B, cz, {}, 3);
    plane(w, sx, sz, m.tile, cx, F1 + 0.004, cz, 4);
    w.slabs.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, y: F1 });
  }
  // light strips under the atrium edges
  for (const s of [1, -1]) {
    box(w, 0.08, 0.06, ATR_Z * 2, m.strip, s * (ATR_X - 0.1), SLAB_B - 0.06, 0, false);
    box(w, ATR_X * 2, 0.06, 0.08, m.strip, 0, SLAB_B - 0.06, s * (ATR_Z - 0.1), false);
    box(w, ATR_X * 2, 0.06, 0.08, m.strip, 0, SLAB_B - 0.06, s * (BRIDGE - 0.1), false);
  }
  // roof with a skylight over the atrium
  for (const [x0, x1, z0, z1] of [[-XW, -ATR_X, -ZW, ZW], [ATR_X, XW, -ZW, ZW], [-ATR_X, ATR_X, ATR_Z, ZW], [-ATR_X, ATR_X, -ZW, -ATR_Z]]) {
    box(w, x1 - x0, 0.4, z1 - z0, m.ceiling, (x0 + x1) / 2, ROOF, (z0 + z1) / 2, false, 3);
  }
  for (let z = -ATR_Z; z <= ATR_Z; z += 6) box(w, ATR_X * 2, 0.25, 0.25, m.trim, 0, ROOF + 0.1, z, false);
  for (const x of [-ATR_X, -6, 0, 6, ATR_X]) box(w, 0.25, 0.25, ATR_Z * 2, m.trim, x, ROOF + 0.1, 0, false);
  plane(w, ATR_X * 2, ATR_Z * 2, m.skyGlass, 0, ROOF + 0.3, 0, 6);

  // ---------------------------------------------------------------- outer walls (doors north and south on the ground floor)
  const H = ROOF + 0.4;
  for (const s of [1, -1]) {
    box(w, 0.6, H, ZW * 2 + 0.6, m.mallWall, s * (XW + 0.3), 0, 0, { nav: true }, 3);
    box(w, XW - 4, H, 0.6, m.mallWall, -(XW + 4) / 2, 0, s * (ZW + 0.3), { nav: true }, 3);
    box(w, XW - 4, H, 0.6, m.mallWall, (XW + 4) / 2, 0, s * (ZW + 0.3), { nav: true }, 3);
    box(w, 8, H - 3.4, 0.6, m.mallWall, 0, 3.4, s * (ZW + 0.3), { nav: true }, 3);
    // door frames and a canopy over the entrance
    for (const x of [-4.1, 4.1]) box(w, 0.2, 3.4, 0.7, m.trim, x, 0, s * (ZW + 0.3), false);
    box(w, 10, 0.3, 4, m.trim, 0, 3.4, s * (ZW + 2.2), false);
    w.neon('NORTHGATE', 0xffd8a0, 0, 4.6, s * (ZW + 0.65), s > 0 ? 0 : Math.PI, 8);
  }

  // ---------------------------------------------------------------- shop units, both floors
  let ni = 0;
  for (const fl of [0, 1]) {
    const y0 = fl ? F1 : 0, top = fl ? ROOF : SLAB_B, hh = top - y0;
    for (const s of [-1, 1]) {
      // the solid block between the two halves of each row
      box(w, XW - SHOP_X, hh, 4, m.shopWall, s * (XW + SHOP_X) / 2, y0, 0, { nav: true }, 3);
      for (const [za, zb] of UNITS) {
        // partitions
        for (const zp of [za, zb]) if (Math.abs(zp) !== 2 && Math.abs(zp) !== 50) box(w, XW - SHOP_X, hh, 0.3, m.shopWall, s * (XW + SHOP_X) / 2, y0, zp, { nav: true }, 3);
        const [name, color] = NAMES[ni++ % NAMES.length];
        const closed = (fl === 0 && ((s < 0 && za === -34) || (s > 0 && za === 18))) || (fl === 1 && ((s < 0 && za === 2) || (s > 0 && za === -18)));
        const fx = s * SHOP_X, zc = (za + zb) / 2;
        // storefront: two pillars, a header band, open (or shuttered) in between
        box(w, 0.6, hh, 3, m.pillar, fx, y0, za + 1.5, { nav: true }, 2);
        box(w, 0.6, hh, 3, m.pillar, fx, y0, zb - 1.5, { nav: true }, 2);
        box(w, 0.7, 1.0, zb - za - 6, m.trim, fx, top - 1.0, zc, {}, 0);
        w.neon(name, color, fx - s * 0.38, top - 0.5, zc, s < 0 ? Math.PI / 2 : -Math.PI / 2, 4.2);
        if (closed) {
          box(w, 0.15, hh - 1, zb - za - 6, m.shutter, fx, y0, zc, { nav: true }, 3);
        } else {
          // half-open shutter overhead
          box(w, 0.12, 1.1, zb - za - 6, m.shutter, fx + s * 0.2, top - 2.1, zc, false, 3);
          shopInterior(w, s, za, zb, y0, top);
        }
      }
    }
  }

  // ---------------------------------------------------------------- escalators (out of order) and the bridge
  const links = [];
  for (const [ex, dir] of [[-10, 1], [10, -1]]) {
    const zBot = dir * 14, steps = 15, run = 14, depth = run / steps;
    for (let i = 0; i < steps; i++) {
      const topY = ((i + 1) * F1) / steps;
      const zc = zBot + dir * (i + 0.5) * depth;
      box(w, 3, topY, depth + 0.01, m.stepMat, ex, 0, zc, { nav: true, noVault: true });
      box(w, 3, 0.03, 0.06, m.steel, ex, topY, zc + dir * depth * 0.45, false);
    }
    // top landing
    box(w, 3, F1, 2, m.stepMat, ex, 0, dir * 29, { nav: true, noVault: true });
    // glass balustrades with handrails along the incline
    for (const sx of [-1.6, 1.6]) {
      box(w, 0.12, F1 + 1.1, run + 2.4, m.railGlass, ex + sx, 0, dir * (14 + run / 2 + 0.8), { nav: true, noBullet: true, noVault: true });
      const len = Math.hypot(run, F1);
      const rail = new THREE.BoxGeometry(0.1, 0.08, len);
      rail.rotateX(dir * Math.atan2(F1, run) * -1);
      rail.translate(ex + sx, F1 / 2 + 1.0, dir * (14 + run / 2));
      w.addStatic(rail, m.trim);
      const glass = new THREE.BoxGeometry(0.04, 1.0, len);
      glass.rotateX(dir * Math.atan2(F1, run) * -1);
      glass.translate(ex + sx, F1 / 2 + 0.5, dir * (14 + run / 2));
      w.addStatic(glass, m.railGlass);
      box(w, 0.1, 0.08, 2.2, m.trim, ex + sx, F1 + 1.0, dir * 29, false);
      box(w, 0.3, 1.0, 0.6, m.trim, ex + sx, 0, dir * 13.6, { noVault: true });
    }
    const L = {
      minX: ex - 1.5, maxX: ex + 1.5, minZ: Math.min(dir * 13.4, dir * 30.2), maxZ: Math.max(dir * 13.4, dir * 30.2),
      ends: [{ x: ex, z: dir * 12.4, f: 0 }, { x: ex, z: dir * 31.6, f: 1 }],
      heightAt: (x, z) => Math.max(0, Math.min(F1, (((z * dir) - 14) / run) * F1)),
    };
    links.push(L);
    w.groundGlow(ex, dir * 12, 4, 0xff3020, 0.25);
  }
  w.links = links;
  // bridge pillars
  for (const x of [-6, 6]) {
    const g = new THREE.CylinderGeometry(0.45, 0.45, SLAB_B, 14);
    g.translate(x, SLAB_B / 2, 0);
    w.addStatic(g, m.pillar);
    w.addCollider(x - 0.45, x + 0.45, -0.45, 0.45, 0, SLAB_B, { nav: true, noVault: true });
  }
  // guard rails around the atrium on the upper floor (gaps at the bridge and escalator tops)
  const rail = (x0, x1, z0, z1) => {
    const sx = Math.max(0.1, x1 - x0), sz = Math.max(0.1, z1 - z0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    box(w, sx, 1.1, sz, m.railGlass, cx, F1, cz, { nav: true, noBullet: true, noVault: true });
    box(w, sx + 0.06, 0.08, sz + 0.06, m.steel, cx, F1 + 1.1, cz, false);
  };
  for (const s of [-1, 1]) {
    rail(s * ATR_X - 0.05, s * ATR_X + 0.05, BRIDGE, ATR_Z);
    rail(s * ATR_X - 0.05, s * ATR_X + 0.05, -ATR_Z, -BRIDGE);
    rail(-ATR_X, ATR_X, s * BRIDGE - 0.05, s * BRIDGE + 0.05);
  }
  rail(-8.4, ATR_X, ATR_Z - 0.05, ATR_Z + 0.05);
  rail(-ATR_X, 8.4, -ATR_Z - 0.05, -ATR_Z + 0.05);

  // ---------------------------------------------------------------- atrium (ground floor)
  {
    const g = new THREE.CylinderGeometry(3.4, 3.6, 0.6, 28);
    g.translate(0, 0.3, 16);
    w.addStatic(g, m.pillar);
    const wg = new THREE.CircleGeometry(3.1, 28).rotateX(-Math.PI / 2);
    wg.translate(0, 0.55, 16);
    w.addStatic(wg, m.water);
    w.addCollider(-3.2, 3.2, 12.8, 19.2, 0, 0.6, { nav: true });
    const c = new THREE.CylinderGeometry(0.3, 0.5, 2.2, 10);
    c.translate(0, 1.1, 16);
    w.addStatic(c, m.pillar);
    w.addCollider(-0.5, 0.5, 15.5, 16.5, 0, 2.2, { nav: true, noVault: true });
  }
  for (const [x, z] of [[-5, -12], [5, -20], [-4, 24], [4, 8], [-6, -24]]) planter(w, x, z, 0);
  for (const [x, z, r] of [[0, -8, 0], [-3, 6, Math.PI / 2], [3, -16, Math.PI / 2], [0, 25, 0]]) bench(w, x, z, 0, r);
  // info kiosk
  box(w, 2.2, 1.2, 1.2, m.counter, 0, 0, -22, { nav: true });
  box(w, 1.6, 0.8, 0.06, m.screen, 0, 1.3, -22, false);
  // a car crashed through the south doors
  w.car(1.5, -47, 0.35, true);
  w.startLayout('mall:crash');
  for (const [x, z] of [[-3, -49], [4, -50], [-1.5, -44]]) box(w, rand(0.4, 1), rand(0.2, 0.5), rand(0.4, 1), m.rubble, x, 0, z, false);

  // ---------------------------------------------------------------- food court (north, ground floor)
  for (let i = 0; i < 9; i++) {
    const x = -15 + (i % 3) * 15 + rand(-2, 2), z = 36 + Math.floor(i / 3) * 4.5 + rand(-1, 1);
    if (Math.abs(x) < 3 && z > 44) continue;
    table(w, x, z, 0);
  }
  for (const [x, name, col] of [[-18, 'BURGER BARN', 0xff8a2a], [-8, 'NOODLE BAR', 0xff3b5c], [8, 'TACO LOCO', 0x6aff6a], [18, 'GELATO', 0x60c8ff]]) {
    box(w, 7, 1.1, 1.6, m.counter, x, 0, 48.6, { nav: true });
    box(w, 7, 0.05, 1.7, m.steel, x, 1.1, 48.6, false);
    w.neon(name, col, x, 3.4, 51.6, Math.PI, 5);
  }
  w.addFire(-11, 0.2, 40, 0.8, true);
  w.barrel(-13, 42, 0);
  w.barrel(14, 37, 0);

  // ---------------------------------------------------------------- department store (south, ground floor)
  for (let r = 0; r < 3; r++) for (const s of [-1, 1]) {
    const x = s * (6 + r * 5), z = -40;
    box(w, 0.8, 1.9, 6, m.shelf, x, 0, z, { nav: true });
    for (let k = 0; k < 3; k++) box(w, 0.9, 0.3, 5.6, pick(m.goods), x, 0.35 + k * 0.55, z, false);
  }
  w.neon('VANTAGE', 0xffffff, 0, 3.6, -ATR_Z - 0.2, 0, 6);
  w.barrel(-9, -33, 0);

  // ---------------------------------------------------------------- upstairs: cinema (north) and arcade (south)
  box(w, 10, 1.1, 1.4, m.counter, 0, F1, 47, { nav: true });
  box(w, 10, 0.05, 1.5, m.steel, 0, F1 + 1.1, 47, false);
  w.neon('STARLITE CINEMA', 0xffc060, 0, F1 + 3.6, ZW - 0.4, Math.PI, 9);
  for (let i = 0; i < 4; i++) {
    const x = -15 + i * 10;
    box(w, 2.2, 3.2, 0.1, m.screen2, x, F1 + 0.8, ZW - 0.3, false); // movie posters
  }
  for (const x of [-8, -4, 4, 8]) for (const z of [38, 42]) {
    box(w, 0.08, 0.9, 0.08, m.steel, x, F1, z, false); // queue posts
  }
  for (let i = 0; i < 10; i++) {
    const x = -20 + (i % 5) * 10 + rand(-1, 1), z = i < 5 ? -36 : -46;
    box(w, 1.0, 1.9, 0.9, m.counter, x, F1, z, { nav: true });
    box(w, 0.8, 0.6, 0.05, i % 2 ? m.screen : m.screen2, x, F1 + 1.1, z + (i < 5 ? 0.46 : -0.46), false);
  }
  w.neon('PIXEL PALACE', 0xff40c0, 0, F1 + 3.6, -ZW + 0.4, 0, 8);
  for (const [x, z] of [[-18, 14], [18, -14], [-18, -20], [18, 24]]) planter(w, x, z, F1);
  for (const [x, z, r] of [[-17, -6, 0], [17, 8, 0], [-17, 32, Math.PI / 2]]) bench(w, x, z, F1, r);
  w.barrel(-20, 26, F1);
  w.barrel(20, -27, F1);
  w.barrel(6, 36, F1);

  // ---------------------------------------------------------------- lights
  const lightAt = (x, y, z, color, power, flick) => {
    const l = new THREE.PointLight(color, power, 26, 1.6);
    l.position.set(x, y, z);
    w.sceneAdd(l);
    w.lampLights.push({ light: l, base: power, flick, t: rand(0, 5) });
  };
  for (const fl of [0, 1]) {
    const y = fl ? ROOF - 0.05 : SLAB_B - 0.05, base = fl ? F1 : 0;
    for (const s of [-1, 1]) for (const z of [-42, -26, -10, 10, 26, 42]) {
      box(w, 1.6, 0.06, 0.6, m.panelLight, s * 19, y - 0.06, z, false);
      w.lampHeads.push({ x: s * 19, y: y - 0.1, z, base, strength: 0.06, r: 2.2, color: 0xd8e4ff });
    }
    for (const z of [-42, 42]) for (const x of [-12, 0, 12]) {
      box(w, 1.6, 0.06, 0.6, m.panelLight, x, y - 0.06, z, false);
      w.lampHeads.push({ x, y: y - 0.1, z, base, strength: 0.05, r: 2.2, color: 0xd8e4ff });
    }
  }
  lightAt(-19, SLAB_B - 0.4, 20, 0xcfe0ff, 70, true);
  lightAt(19, SLAB_B - 0.4, -18, 0xcfe0ff, 70, false);
  lightAt(0, SLAB_B - 0.4, 42, 0xffe0c0, 60, false);
  lightAt(0, 3.2, -44, 0xff3020, 40, true);
  lightAt(-19, ROOF - 0.4, -20, 0xcfe0ff, 70, true);
  lightAt(19, ROOF - 0.4, 22, 0xcfe0ff, 70, false);
  lightAt(0, ROOF - 0.6, -42, 0xff40c0, 55, false);
  lightAt(0, ROOF - 0.6, 42, 0xffc070, 55, true);

  // ---------------------------------------------------------------- spawn points: entrances and shop back rooms
  w.spawnPoints = [
    [0, 0, 58], [3, 0, -58], [-36, 0, -44], [36, 0, 44], [-36, 0, 26], [36, 0, -26],
    [-36, F1, 42], [36, F1, -42], [-36, F1, -26], [36, F1, 26],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));

  // ---------------------------------------------------------------- navigation: one grid per floor
  const g0 = w.nav;
  const g1 = new g0.constructor(-80, 80, 1);
  g1.blocked.fill(1);
  for (const [x0, x1, z0, z1] of slabRects) {
    for (let z = Math.ceil(z0); z < z1; z++) for (let x = Math.ceil(x0); x < x1; x++) {
      if (x + 0.5 > x1 || z + 0.5 > z1) continue;
      const c = g1.cellOf(x + 0.5, z + 0.5);
      if (c >= 0) g1.blocked[c] = 0;
    }
  }
  for (const c of w.colliders) {
    if (!c.nav) continue;
    const lowF0 = c.maxY <= 1.0 && c.minY < 0.1 && !c.noVault;
    if (c.minY < 2.5 && c.maxY > 0.45 && !lowF0) g0.markBox(c, 0.45);
    if (c.maxY > F1 + 1.0 && c.minY < F1 + 2) g1.markBox(c, 0.45);
  }
  w.floors = [{ y: 0, nav: g0 }, { y: F1, nav: g1 }];
}

function shopInterior(w, s, za, zb, y0, top) {
  const m = w.mat;
  const kind = Math.floor(Math.random() * 4);
  const xIn = s * 33, zc = (za + zb) / 2;
  // back wall shelving
  box(w, 0.6, 2.2, zb - za - 2, m.shelf, s * (XW - 0.4), y0, zc, { nav: true });
  for (let k = 0; k < 3; k++) box(w, 0.5, 0.25, zb - za - 2.4, pick(m.goods), s * (XW - 0.45), y0 + 0.4 + k * 0.6, zc, false);
  if (kind === 0) {
    // shelving rows
    for (const dz of [-3.5, 3.5]) {
      box(w, 7, 1.6, 0.8, m.shelf, xIn, y0, zc + dz, { nav: true });
      box(w, 6.6, 0.3, 0.9, pick(m.goods), xIn, y0 + 0.6, zc + dz, false);
    }
  } else if (kind === 1) {
    // checkout counter + display tables
    box(w, 1.0, 1.05, 5, m.counter, s * 29, y0, zc + 3, { nav: true });
    box(w, 1.0, 0.4, 0.5, m.screen, s * 29, y0 + 1.05, zc + 2, false);
    box(w, 2.4, 0.8, 1.4, m.wood, xIn, y0, zc - 3, {});
  } else if (kind === 2) {
    // clothes racks (low, zombies vault them)
    for (const dz of [-4, 0, 4]) {
      box(w, 4, 0.06, 0.06, m.steel, xIn, y0 + 1.3, zc + dz, false);
      box(w, 3.6, 0.9, 0.5, pick(m.goods), xIn, y0 + 0.4, zc + dz, false);
      w.addCollider(xIn - 2, xIn + 2, zc + dz - 0.3, zc + dz + 0.3, y0, y0 + 0.95, {});
    }
  } else {
    // ransacked: knocked-over shelves and boxes
    const sh = new THREE.BoxGeometry(5, 0.6, 1.8);
    sh.rotateY(rand(-0.5, 0.5));
    sh.translate(xIn, y0 + 0.3, zc + rand(-2, 2));
    w.addStatic(sh, m.shelf);
    w.addCollider(xIn - 2.5, xIn + 2.5, zc - 3, zc + 3, y0, y0 + 0.6, {});
    for (let i = 0; i < 4; i++) box(w, rand(0.4, 0.8), rand(0.3, 0.6), rand(0.4, 0.8), w.mat.crate, xIn + rand(-3, 3), y0, zc + rand(-5, 5), false);
  }
  void top;
}

function planter(w, x, z, y0) {
  const m = w.mat;
  box(w, 2.2, 0.8, 2.2, m.pillar, x, y0, z, { nav: true });
  const g = new THREE.IcosahedronGeometry(1.0, 1);
  g.scale(1, 0.8, 1);
  g.translate(x, y0 + 1.4, z);
  w.addStatic(g, m.plant);
}

function bench(w, x, z, y0, ry) {
  const m = w.mat;
  const along = Math.abs(Math.sin(ry)) > 0.5;
  const sx = along ? 0.6 : 2.4, sz = along ? 2.4 : 0.6;
  box(w, sx, 0.08, sz, m.wood, x, y0 + 0.42, z, false);
  box(w, sx * 0.9, 0.42, sz * 0.9, m.trim, x, y0, z, false);
  w.addCollider(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, y0, y0 + 0.5, {});
}

function table(w, x, z, y0) {
  const m = w.mat;
  box(w, 1.3, 0.06, 1.3, m.wood, x, y0 + 0.72, z, false);
  box(w, 0.12, 0.72, 0.12, m.steel, x, y0, z, false);
  w.addCollider(x - 0.65, x + 0.65, z - 0.65, z + 0.65, y0, y0 + 0.78, {});
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (Math.random() < 0.7) box(w, 0.45, 0.45, 0.45, m.trim, x + dx * 0.95, y0, z + dz * 0.95, false);
}
