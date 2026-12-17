import * as THREE from 'three';
import { makeCanvas, canvasTexture, rand, pick } from '../util.js';

// "Harbor 9": a rain-soaked container port. Quay and freighter to the north, a gantry crane,
// two container yards, warehouses on the west/south edges and fenced truck gates to the east.

const BRANDS = ['NORDLINE', 'KAITO', 'ATLAS', 'MERIDIAN', 'HALCYON', 'TRANSOCEAN'];

function containerTexture(base, brand) {
  const W = 256, H = 128;
  const [c, g] = makeCanvas(W, H);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  // corrugation
  for (let x = 0; x < W; x += 8) {
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(x, 0, 3, H);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(x + 4, 0, 3, H);
  }
  // rust and grime
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.6 ? '90,45,20' : '20,15,10'},${rand(0.08, 0.3)})`;
    const x = rand(0, W), y = rand(0, H);
    g.fillRect(x, y, rand(2, 14), rand(2, 30));
  }
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  // frame rails
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(0, 0, W, 6);
  g.fillRect(0, H - 7, W, 7);
  // brand
  g.font = 'bold 26px Bahnschrift, Arial Black, sans-serif';
  g.fillStyle = 'rgba(235,235,225,0.75)';
  g.textBaseline = 'middle';
  g.fillText(brand, 22, 50);
  g.font = '12px monospace';
  g.fillText(`${brand.slice(0, 3)}U ${Math.floor(rand(100000, 999999))}`, 24, 80);
  return canvasTexture(c);
}

function corrugatedFacade(base, variant) {
  const S = 512;
  const [c, g] = makeCanvas(S, S);
  const [ec, eg] = makeCanvas(S, S);
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  for (let x = 0; x < S; x += 10) {
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(x, 0, 4, S);
    g.fillStyle = 'rgba(0,0,0,0.2)';
    g.fillRect(x + 5, 0, 4, S);
  }
  for (let i = 0; i < 40; i++) {
    const x = rand(0, S), w = rand(4, 24);
    const grd = g.createLinearGradient(0, 0, 0, S);
    grd.addColorStop(0, `rgba(80,40,15,${rand(0.05, 0.25)})`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(x, 0, w, S);
  }
  eg.fillStyle = '#000';
  eg.fillRect(0, 0, S, S);
  // high window strip
  for (let x = 16; x < S; x += 64) {
    const lit = Math.random() < 0.35;
    g.fillStyle = lit ? '#e0b070' : '#12161c';
    g.fillRect(x, 60, 40, 22);
    if (lit) { eg.fillStyle = '#c89050'; eg.fillRect(x, 60, 40, 22); }
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(x + 19, 60, 2, 22);
  }
  // roller door
  if (variant !== 2) {
    const dx = variant ? 280 : 60, dw = 170, dy = 300;
    g.fillStyle = '#5a5e62';
    g.fillRect(dx, dy, dw, S - dy);
    for (let y = dy; y < S; y += 9) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(dx, y, dw, 3); }
    g.fillStyle = '#c8a020';
    for (let k = 0; k < 8; k++) { g.save(); g.translate(dx + k * 22, dy - 10); g.rotate(-0.6); g.fillRect(0, 0, 10, 26); g.restore(); }
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(dx - 6, dy - 16, dw + 12, 6);
  }
  return { map: canvasTexture(c), emissiveMap: canvasTexture(ec) };
}

/** Animated-free water normal map: layered sine ripples baked into a tiling texture. */
function waterNormal() {
  const S = 256;
  const h = new Float32Array(S * S);
  const waves = Array.from({ length: 7 }, () => [rand(1, 6) | 0, rand(1, 6) | 0, rand(0, 6.28), rand(0.3, 1)]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (const [a, b, p, amp] of waves) v += Math.sin(((x * a + y * b) / S) * Math.PI * 2 + p) * amp;
    h[y * S + x] = v;
  }
  const [c, g] = makeCanvas(S, S);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x - 1 + S) % S)];
    const dy = h[((y + 1) % S) * S + x] - h[((y - 1 + S) % S) * S + x];
    const n = new THREE.Vector3(-dx * 0.6, -dy * 0.6, 1).normalize();
    const i = (y * S + x) * 4;
    img.data[i] = (n.x * 0.5 + 0.5) * 255;
    img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
    img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = canvasTexture(c, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function puddleTexture() {
  const [c, g] = makeCanvas(128, 128);
  for (let i = 0; i < 6; i++) {
    const x = rand(35, 93), y = rand(35, 93), r = rand(22, 40);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.7, 'rgba(255,255,255,0.9)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  }
  return canvasTexture(c, false);
}

export function buildDocks(w) {
  const T = w.assets.tex, m = w.mat;
  // ---------------------------------------------------------------- materials
  m.slab = new THREE.MeshStandardMaterial({ map: T.asphalt, color: 0x6e7276, roughness: 0.58, metalness: 0.08 });
  m.quay = new THREE.MeshStandardMaterial({ color: 0x5c5a56, roughness: 0.9 });
  m.craneY = new THREE.MeshStandardMaterial({ color: 0xc89418, metalness: 0.5, roughness: 0.55 });
  m.hull = new THREE.MeshStandardMaterial({ color: 0x3a1614, metalness: 0.3, roughness: 0.7 });
  m.hullTop = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.3, roughness: 0.7 });
  m.yellowPaint = new THREE.MeshStandardMaterial({ color: 0xc8a020, roughness: 0.7 });
  m.rubber = new THREE.MeshStandardMaterial({ color: 0x121214, roughness: 0.95 });
  m.dark = new THREE.MeshStandardMaterial({ color: 0x1a1c20, metalness: 0.6, roughness: 0.5 });
  m.redLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.2, 0.1), toneMapped: false });
  m.sodium = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.55, 0.2).multiplyScalar(3.2), toneMapped: false });
  m.water = new THREE.MeshStandardMaterial({ color: 0x061014, roughness: 0.08, metalness: 0.6, normalMap: waterNormal(), normalScale: new THREE.Vector2(0.35, 0.35) });
  m.water.normalMap.repeat.set(30, 30);
  m.water.userData.noShadow = true;
  m.puddle = new THREE.MeshStandardMaterial({ color: 0x1a1e22, roughness: 0.03, metalness: 0.1, opacity: 0.8, alphaMap: puddleTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  m.puddle.userData.noShadow = true;
  m.containers = [
    ['#7a2a1e', 0], ['#1f4a6e', 1], ['#2e5a34', 2], ['#b0601c', 3], ['#5a5e64', 4], ['#8a7a2a', 5], ['#6a2440', 0], ['#2a6a6a', 1],
  ].map(([col, b]) => new THREE.MeshStandardMaterial({ map: containerTexture(col, BRANDS[b]), roughness: 0.62, metalness: 0.35 }));
  for (const [col, v] of [['#4a5a62', 0], ['#6a5444', 1], ['#3e4a42', 2]]) {
    const f = corrugatedFacade(col, v);
    for (const tx of [f.map, f.emissiveMap]) tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    w.facades.push(new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.0, roughness: 0.6, metalness: 0.4 }));
  }
  const WH = [3, 4, 5]; // facade indices for warehouses
  w.lampHeads = [];

  const plane = (x0, x1, z0, z1, y, mat, tile) => {
    const W = x1 - x0, D = z1 - z0;
    const g = new THREE.PlaneGeometry(W, D);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * W) / tile, (uv.getY(i) * D) / tile);
    g.rotateX(-Math.PI / 2);
    g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
    w.addStatic(g, mat);
  };
  const cyl = (r, h, mat, x, y, z, seg = 10) => {
    const g = new THREE.CylinderGeometry(r, r, h, seg);
    g.translate(x, y, z);
    w.addStatic(g, mat);
  };

  // ---------------------------------------------------------------- ground, quay, water
  plane(-160, 160, -46, 160, 0, m.slab, 7);
  plane(-160, 160, -220, -46, -1.4, m.water, 40);
  // quay wall face + edge curb
  w.sbox(320, 1.6, 1.2, m.quay, 0, -0.7, -46.6);
  w.sbox(124, 0.35, 0.6, m.yellowPaint, 0, 0.17, -45.9);
  w.addCollider(-80, 80, -47.5, -45.6, 0, 20, { nav: true, noBullet: true });
  for (let x = -56; x <= 56; x += 8) {
    cyl(0.28, 0.7, m.rubber, x, 0.35, -45.2, 12);
    w.addCollider(x - 0.3, x + 0.3, -45.5, -44.9, 0, 0.7, {});
  }
  // tyre fenders on the quay face
  for (let x = -54; x <= 54; x += 12) {
    const g = new THREE.TorusGeometry(0.45, 0.2, 8, 16);
    g.translate(x, -0.5, -47.3);
    w.addStatic(g, m.rubber);
  }
  // painted lane lines and hatched zones
  for (let z = -40; z < 58; z += 6) plane(-0.08, 0.08, z, z + 3, 0.012, m.lineYellow, 1);
  for (const x of [-7, 7]) plane(x - 0.07, x + 0.07, -42, 58, 0.012, m.lineWhite, 1);
  plane(-60, 60, -42.1, -41.9, 0.012, m.lineYellow, 1);
  for (let k = 0; k < 10; k++) {
    const g = new THREE.PlaneGeometry(0.35, 4.2);
    g.rotateX(-Math.PI / 2);
    g.rotateY(0.7);
    g.translate(-4 + k * 1.0, 0.013, 52);
    w.addStatic(g, m.lineYellow);
  }
  // rain puddles (glossy patches that catch the sodium lights)
  for (let i = 0; i < 46; i++) {
    const x = rand(-56, 56), z = rand(-42, 56), s = rand(2, 6);
    const g = new THREE.PlaneGeometry(s, s * rand(0.6, 1));
    g.rotateX(-Math.PI / 2);
    g.rotateY(rand(0, 6.28));
    g.translate(x, 0.006, z);
    w.addStatic(g, m.puddle);
  }

  // ---------------------------------------------------------------- containers
  const CL = 12.2, CW = 2.44, CH = 2.6;
  const container = (x, y, z, ry, mat) => w.sbox(CL, CH, CW, mat, x, y + CH / 2, z, ry);
  /** A stack of n containers with one collider. */
  const stack = (x, z, ry, n, len = CL) => {
    for (let i = 0; i < n; i++) {
      const j = i ? rand(-0.15, 0.15) : 0;
      const mat = pick(m.containers);
      if (len === CL) container(x + j * Math.cos(ry), i * CH, z + j * Math.sin(ry), ry + (i ? rand(-0.03, 0.03) : 0), mat);
      else w.sbox(len, CH, CW, mat, x, i * CH + CH / 2, z, ry);
    }
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const hx = (len * c + CW * s) / 2, hz = (len * s + CW * c) / 2;
    w.addCollider(x - hx, x + hx, z - hz, z + hz, 0, n * CH, { nav: true, metal: true });
  };
  // west yard: rows along x, aisles every 6.5 m
  const westRows = [-34, -27.5, -21, -14.5];
  westRows.forEach((z, r) => {
    for (const [x, keep] of [[-48, 0.85], [-34.5, 0.8], [-21, 0.7]]) {
      if (Math.random() > keep && r % 2) continue;
      stack(x, z, 0, Math.random() < 0.3 ? 1 : Math.random() < 0.6 ? 2 : 3);
    }
  });
  // east yard: rows along z
  const eastCols = [16, 22.5, 29, 42, 48.5];
  eastCols.forEach((x, k) => {
    for (const z of [-34, -20]) {
      if (k === 2 && z === -20) continue;
      stack(x, z, Math.PI / 2, Math.random() < 0.25 ? 1 : Math.random() < 0.6 ? 2 : 3);
    }
  });
  // a few strays near the centre for cover
  stack(-12, 12, 0.08, 1);
  stack(13, 10, Math.PI / 2 - 0.1, 1, 6.1);
  stack(-16, 30, Math.PI / 2, 2);
  stack(-26, 38, 0.2, 1);
  stack(-38, 26, 0, 2);
  stack(-46, 40, Math.PI / 2, 3);

  // ---------------------------------------------------------------- warehouses (perimeter)
  w.building(-82, -58, -44, -4, 14, WH[0], { e: false });
  w.building(-82, -58, 6, 56, 11, WH[1], {});
  w.building(-82, -20, 58, 82, 12, WH[2], {});
  w.building(-12, 14, 60, 82, 16, WH[0], {});
  // open shed in the south-west yard
  const shed = (x0, x1, z0, z1, h) => {
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [(x0 + x1) / 2, z0], [(x0 + x1) / 2, z1]]) {
      w.sbox(0.4, h, 0.4, m.metal, x, h / 2, z, 0, true);
    }
    w.sbox(x1 - x0 + 1, 0.25, z1 - z0 + 1, m.roof, (x0 + x1) / 2, h, (z0 + z1) / 2);
    w.lampHeads.push({ x: (x0 + x1) / 2, y: h - 0.2, z: (z0 + z1) / 2, strength: 0.07, r: 3.5, color: 0xffc890 });
    const l = new THREE.PointLight(0xffc890, 40, 16, 1.7);
    l.position.set((x0 + x1) / 2, h - 0.5, (z0 + z1) / 2);
    w.sceneAdd(l);
  };
  shed(-36, -22, 44, 52, 5.5);

  // ---------------------------------------------------------------- perimeter fences (east + south-east), gates
  const fenceRun = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const g = new THREE.PlaneGeometry(len, 3);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * len) / 1.2, (uv.getY(i) * 3) / 1.2);
    g.rotateY(Math.atan2(-(z1 - z0), x1 - x0));
    g.translate((x0 + x1) / 2, 1.5, (z0 + z1) / 2);
    w.addStatic(g, m.fence);
    for (let i = 0, n = Math.ceil(len / 3); i <= n; i++) cyl(0.06, 3.2, m.metal, x0 + ((x1 - x0) * i) / n, 1.6, z0 + ((z1 - z0) * i) / n, 6);
    w.addCollider(Math.min(x0, x1) - 0.1, Math.max(x0, x1) + 0.1, Math.min(z0, z1) - 0.1, Math.max(z0, z1) + 0.1, 0, 3, { nav: true, noBullet: true });
  };
  fenceRun(60, -44, 60, -24);
  fenceRun(60, -18, 60, 28);
  fenceRun(60, 34, 60, 60);
  fenceRun(14, 60, 30, 60);
  fenceRun(36, 60, 60, 60);
  // gate posts with warning stripes
  for (const [x, z] of [[60, -24], [60, -18], [60, 28], [60, 34], [30, 60], [36, 60], [-20, 58], [-12, 60]]) {
    w.sbox(0.5, 3.4, 0.5, m.yellowPaint, x, 1.7, z, 0, true);
  }
  // player-only walls across the gates
  w.addCollider(60.6, 61, -24, -18, 0, 20, { playerOnly: true, noBullet: true });
  w.addCollider(60.6, 61, 28, 34, 0, 20, { playerOnly: true, noBullet: true });
  w.addCollider(30, 36, 60.6, 61, 0, 20, { playerOnly: true, noBullet: true });
  w.addCollider(-20, -12, 60.6, 61, 0, 20, { playerOnly: true, noBullet: true });
  w.addCollider(-61, -60.6, -4, 6, 0, 20, { playerOnly: true, noBullet: true });
  // outside: background stacks beyond the east fence
  for (let z = -40; z < 60; z += 7) if (Math.abs(z + 21) > 6 && Math.abs(z - 31) > 6) stack(72 + rand(-1, 1), z, Math.PI / 2, (rand(1, 4)) | 0);

  // ---------------------------------------------------------------- gantry crane
  {
    const x0 = -6, x1 = 14, z0 = -44, z1 = -35, H = 22;
    for (const x of [x0, x1]) for (const z of [z0, z1]) {
      w.sbox(1.1, H, 1.1, m.craneY, x, H / 2, z, 0, true);
      w.sbox(1.6, 0.8, 2.2, m.rubber, x, 0.4, z);
    }
    for (const z of [z0, z1]) w.sbox(x1 - x0 + 1.4, 1.4, 1.2, m.craneY, (x0 + x1) / 2, H, z);
    for (const x of [x0, x1]) {
      w.sbox(1.0, 1.2, z1 - z0, m.craneY, x, H - 0.4, (z0 + z1) / 2);
      w.sbox(0.8, 0.8, z1 - z0, m.craneY, x, 7, (z0 + z1) / 2);
      // diagonal braces
      const len = Math.hypot(z1 - z0, H - 8);
      const g = new THREE.BoxGeometry(0.45, len, 0.45);
      g.rotateX(Math.atan2(z1 - z0, H - 8));
      g.translate(x, (H + 8) / 2 - 0.5, (z0 + z1) / 2);
      w.addStatic(g, m.craneY);
    }
    // boom reaching over the water + back-reach
    w.sbox(2.4, 1.6, 64, m.craneY, (x0 + x1) / 2, H + 2.2, -58);
    w.sbox(1.6, 4, 1.6, m.craneY, (x0 + x1) / 2, H + 4, -36);
    // trolley + operator cab
    w.sbox(3.2, 1.2, 3, m.metal, (x0 + x1) / 2, H + 0.8, -55);
    w.sbox(2.4, 2.2, 2.4, m.craneY, (x0 + x1) / 2 + 2.6, H - 0.4, -40);
    w.sbox(2.2, 1.2, 0.1, m.glass, (x0 + x1) / 2 + 2.6, H - 0.1, -41.25);
    // spreader hanging on cables
    w.sbox(12, 0.6, 2.6, m.yellowPaint, (x0 + x1) / 2, 14, -55);
    for (const dx of [-5, 5]) w.sbox(0.06, H - 14, 0.06, m.metal, (x0 + x1) / 2 + dx, (H + 14) / 2 + 0.3, -55);
    // red aviation lights
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [(x0 + x1) / 2, -90]]) {
      const lm = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), m.redLight);
      lm.position.set(x, H + (z === -90 ? 3.2 : 0.95), z);
      w.group.add(lm);
      w.blinkers.push({ mesh: lm, period: 1.6, on: 0.6, phase: 0 });
    }
    // floodlights under the crane beam
    for (const x of [x0 + 4, x1 - 4]) {
      w.sbox(1.2, 0.3, 0.8, m.metal, x, H - 1.1, (z0 + z1) / 2);
      const b = new THREE.PlaneGeometry(1.0, 0.6);
      b.rotateX(Math.PI / 2);
      b.translate(x, H - 1.27, (z0 + z1) / 2);
      w.addStatic(b, m.sodium);
      w.lampHeads.push({ x, y: H - 1.3, z: (z0 + z1) / 2, strength: 0.05, r: 7, color: 0xff9a40 });
    }
    const l = new THREE.PointLight(0xff9a40, 520, 50, 1.45);
    l.position.set((x0 + x1) / 2, H - 2, (z0 + z1) / 2);
    w.sceneAdd(l);
    w.lampLights.push({ light: l, base: 520, flick: false, t: 0 });
  }

  // ---------------------------------------------------------------- freighter moored at the quay
  {
    const z = -60, x0 = -62, x1 = 30;
    w.sbox(x1 - x0, 11, 15, m.hull, (x0 + x1) / 2, 3.5, z);
    w.sbox(x1 - x0, 1.2, 15.2, m.hullTop, (x0 + x1) / 2, 9.6, z);
    // bow: tapered wedge
    const shape = new THREE.Shape();
    shape.moveTo(0, -7.5); shape.lineTo(14, 0); shape.lineTo(0, 7.5); shape.closePath();
    const bow = new THREE.ExtrudeGeometry(shape, { depth: 11, bevelEnabled: false });
    bow.rotateX(-Math.PI / 2);
    bow.translate(x1, -2, z);
    w.addStatic(bow, m.hull);
    // waterline stripe
    w.sbox(x1 - x0 + 0.2, 0.8, 15.3, m.hullTop, (x0 + x1) / 2, -1.0, z);
    // superstructure with lit windows
    w.building(-58, -46, -66, -54, 26, 1, {});
    w.sbox(16, 0.4, 14, m.metal, -52, 26.4, -60);
    w.sbox(0.4, 6, 0.4, m.metal, -52, 29.5, -60);
    const mast = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), m.redLight);
    mast.position.set(-52, 32.7, -60);
    w.group.add(mast);
    w.blinkers.push({ mesh: mast, period: 2.2, on: 0.25, phase: 0.7 });
    // deck cargo
    for (let x = -40; x < 24; x += 12.6) {
      for (const dz of [-3.6, 0, 3.6]) {
        const n = (rand(1, 4)) | 0;
        for (let i = 0; i < n; i++) container(x, 10.2 + i * CH, z + dz, 0, pick(m.containers));
      }
    }
    // mooring lines
    for (const [qx, sx] of [[-40, -44], [-8, -12], [20, 24]]) {
      const a = new THREE.Vector3(qx, 0.6, -45.2), b = new THREE.Vector3(sx, 9.8, -52.6);
      const len = a.distanceTo(b);
      const g = new THREE.CylinderGeometry(0.06, 0.06, len, 5);
      g.translate(0, len / 2, 0);
      const mtx = new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(0, 1, 0));
      g.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
      g.applyMatrix4(mtx);
      g.translate(a.x, a.y, a.z);
      w.addStatic(g, m.rubber);
    }
  }

  // ---------------------------------------------------------------- floodlight towers
  const tower = (x, z, ax, az, lit) => {
    const H = 13;
    cyl(0.22, H, m.metal, x, H / 2, z, 10);
    w.addCollider(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 0, H, {});
    const ry = Math.atan2(ax, az);
    const head = new THREE.BoxGeometry(2.6, 0.9, 0.5);
    head.rotateX(0.5);
    head.rotateY(ry);
    head.translate(x + ax * 0.5, H + 0.2, z + az * 0.5);
    w.addStatic(head, m.metal);
    for (const dx of [-0.85, 0, 0.85]) {
      const b = new THREE.PlaneGeometry(0.7, 0.55);
      b.rotateX(0.5 + Math.PI / 2);
      b.translate(dx, 0, 0.27);
      b.rotateY(ry);
      b.translate(x + ax * 0.5, H + 0.05, z + az * 0.5);
      w.addStatic(b, m.sodium);
    }
    w.groundGlow(x + ax * 7, z + az * 7, 26, 0xff9040, lit ? 0.2 : 0.3);
    w.lampHeads.push({ x: x + ax * 0.5, y: H - 0.1, z: z + az * 0.5, strength: 0.09, r: 6.5, color: 0xff9a40, tilt: [az * 0.38, -ax * 0.38] });
    if (lit) {
      const l = new THREE.PointLight(0xff9a40, 250, 44, 1.5);
      l.position.set(x + ax * 2.5, H - 1, z + az * 2.5);
      w.sceneAdd(l);
      w.lampLights.push({ light: l, base: 250, flick: Math.random() < 0.25, t: rand(0, 5) });
    }
  };
  tower(-9, -6, 1, 0, true);
  tower(9, 24, -1, 0, true);
  tower(-40, -40, 0.7, 0.7, true);
  tower(36, -42, -0.7, 0.7, false);
  tower(-52, 14, 1, 0, true);
  tower(52, 10, -1, 0, true);
  tower(-44, 54, 0.6, -0.8, false);
  tower(34, 50, -0.6, -0.8, true);

  // ---------------------------------------------------------------- vehicles & props
  // container trucks waiting at the south-east bays
  const truck = (x, z, ry) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (dx, dz) => [x + dx * c + dz * s, z - dx * s + dz * c];
    const [cx, cz] = at(0, 0);
    w.sbox(12.6, 0.4, 2.3, m.dark, cx, 1.15, cz, ry);
    for (const dx of [-4.5, -3.4, 4.2, 5.3]) for (const dz of [-1, 1]) {
      const [wx, wz] = at(dx, dz);
      const g = new THREE.CylinderGeometry(0.5, 0.5, 0.35, 12);
      g.rotateX(Math.PI / 2);
      g.rotateY(ry);
      g.translate(wx, 0.5, wz);
      w.addStatic(g, m.rubber);
    }
    container(cx, 1.35, cz, ry, pick(m.containers));
    const [hx, hz] = at(7.6, 0);
    w.sbox(2.6, 2.9, 2.5, pick([m.dumpster, m.awning[1], m.awning[0]]), hx, 1.9, hz, ry);
    const [gx, gz] = at(8.95, 0);
    w.sbox(0.08, 1.1, 2.1, m.glass, gx, 2.6, gz, ry);
    const [mx, mz] = at(1.3, 0);
    const hx2 = Math.abs(c) * 7.6 + Math.abs(s) * 1.3, hz2 = Math.abs(s) * 7.6 + Math.abs(c) * 1.3;
    w.addCollider(mx - hx2, mx + hx2, mz - hz2, mz + hz2, 0, 4, { nav: true, metal: true });
  };
  truck(30, 20, 0);
  truck(36, 44, Math.PI);
  // forklift
  const forklift = (x, z, ry) => {
    w.sbox(1.3, 1.2, 2.2, m.yellowPaint, x, 0.8, z, ry, true);
    w.sbox(1.2, 0.08, 1.0, m.metal, x + Math.sin(ry) * 1.6, 2.2, z + Math.cos(ry) * 1.6, ry);
    w.sbox(0.15, 3.2, 0.15, m.dark, x + Math.sin(ry) * 1.2 + Math.cos(ry) * 0.5, 1.6, z + Math.cos(ry) * 1.2 - Math.sin(ry) * 0.5, ry);
    w.sbox(0.15, 3.2, 0.15, m.dark, x + Math.sin(ry) * 1.2 - Math.cos(ry) * 0.5, 1.6, z + Math.cos(ry) * 1.2 + Math.sin(ry) * 0.5, ry);
    w.sbox(1.3, 0.08, 1.4, m.metal, x - Math.sin(ry) * 0.2, 2.3, z - Math.cos(ry) * 0.2, ry);
  };
  forklift(-4, 18, 0.4);
  forklift(24, -8, -1.3);
  forklift(-30, -8, Math.PI);
  // wrecked cars in the staff lot
  for (const c of [[44, 4, 1.57], [44, 9.5, 1.6], [50, 4, 1.5, true], [50, 14, 1.62], [-44, 2, 0.1]]) w.car(c[0], c[1], c[2], !!c[3]);
  // pallets and crates
  for (const [x, z] of [[4, -16], [-10, 40], [20, 2], [-28, 16], [6, 46], [-50, -4]]) w.crateStack(x, z);
  for (let i = 0; i < 14; i++) {
    const x = rand(-50, 50), z = rand(-38, 54);
    if (Math.abs(x) < 6) continue;
    w.sbox(1.2, 0.14, 1.0, m.crate, x, 0.07, z, rand(0, 3));
  }
  // concrete barriers as cover around the central road
  w.barrier(-3.5, 4, Math.PI / 2 + 0.2);
  w.barrier(3.8, -10, Math.PI / 2 - 0.3);
  w.barrier(-4, -26, Math.PI / 2);
  w.barrier(4.5, 30, Math.PI / 2 + 0.15);
  w.barrier(-13, -2, 0.1);
  // explosive barrels
  for (const [x, z] of [[-7.5, -18], [-8.3, -17.2], [8, 14], [-20, -8], [19.5, -27.5], [-34, 6], [28, 32], [-18, 47], [40, -10], [10, -40], [-44, -40], [52, 30]]) w.barrel(x, z);
  for (const [x, z] of [[2, -42], [-2, -42], [33, 58], [-16, 56], [57, -21]]) w.cone(x, z);
  // burning oil drums
  for (const [x, z] of [[-30, -4], [18, 36], [-6, 52]]) {
    w.addFire(x, 0.9, z, 0.7, false);
    const g = new THREE.CylinderGeometry(0.32, 0.32, 0.9, 12, 1, true);
    g.translate(x, 0.45, z);
    w.addStatic(g, m.metal);
    w.addCollider(x - 0.35, x + 0.35, z - 0.35, z + 0.35, 0, 0.9, {});
  }

  // ---------------------------------------------------------------- neon / signage
  w.neon('HARBOR 9', '#3ad0ff', -57.85, 9, -24, Math.PI / 2, 8);
  w.sbox(0.2, 1.3, 5.2, m.dark, 60.3, 4.4, -21);
  w.neon('GATE C', '#ffb030', 60.15, 4.4, -21, -Math.PI / 2, 4.6);
  w.sbox(0.2, 1.3, 5.2, m.dark, 60.3, 4.4, 31);
  w.neon('GATE D', '#ffb030', 60.15, 4.4, 31, -Math.PI / 2, 4.6);
  w.neon('CUSTOMS', '#ff3b5c', 1, 12.5, 59.9, Math.PI, 6);

  // ---------------------------------------------------------------- spawn points (gates + ladders from the water)
  w.spawnPoints = [
    [-68, 1], [-70, -1], [68, -21], [70, -20], [68, 31], [70, 32], [-16, 68], [33, 68], [-52, -44], [52, -44],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z));
}
