import * as THREE from 'three';
import { makeCanvas, canvasTexture, radialTexture, rand, clamp } from './util.js';

const VERT = /* glsl */ `
uniform float uScale;
attribute float aSize;
attribute vec4 aColor;
attribute float aRot;
varying vec4 vColor;
varying float vRot;
varying float vFogDepth;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * uScale / max(0.05, -mvPosition.z);
  vColor = aColor;
  vRot = aRot;
  vFogDepth = -mvPosition.z;
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 fogColor;
uniform float fogDensity;
varying vec4 vColor;
varying float vRot;
varying float vFogDepth;
void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float c = cos(vRot), s = sin(vRot);
  uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y) + 0.5;
  vec4 t = texture2D(map, uv);
  gl_FragColor = t * vColor;
  float fogF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #ifdef ADDITIVE
    gl_FragColor.a *= (1.0 - fogF);
  #else
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogF);
  #endif
  if (gl_FragColor.a < 0.003) discard;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const _c0 = new THREE.Color();
const _c1 = new THREE.Color();

export class ParticleSystem {
  constructor(scene, texture, max, additive) {
    this.max = max;
    this.n = 0;
    const g = new THREE.BufferGeometry();
    this.posA = new Float32Array(max * 3);
    this.colA = new Float32Array(max * 4);
    this.sizeA = new Float32Array(max);
    this.rotA = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.posA, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.colA, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.sizeA, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aRot', new THREE.BufferAttribute(this.rotA, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: texture },
        uScale: { value: 400 },
        fogColor: { value: new THREE.Color(0x10141c) },
        fogDensity: { value: 0.02 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      defines: additive ? { ADDITIVE: '' } : {},
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
    scene.add(this.points);
    // simulation data
    this.vel = new Float32Array(max * 3);
    this.c0 = new Float32Array(max * 4);
    this.c1 = new Float32Array(max * 4);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.rotV = new Float32Array(max);
    this.floor = new Float32Array(max);
  }

  emit(x, y, z, vx, vy, vz, life, size0, size1, color0, a0, color1, a1, gravity = 0, drag = 0, rotV = 0) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max);
    const i3 = i * 3, i4 = i * 4;
    this.posA[i3] = x; this.posA[i3 + 1] = y; this.posA[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    _c0.set(color0);
    _c1.set(color1 ?? color0);
    this.c0[i4] = _c0.r; this.c0[i4 + 1] = _c0.g; this.c0[i4 + 2] = _c0.b; this.c0[i4 + 3] = a0;
    this.c1[i4] = _c1.r; this.c1[i4 + 1] = _c1.g; this.c1[i4 + 2] = _c1.b; this.c1[i4 + 3] = a1;
    this.s0[i] = size0; this.s1[i] = size1;
    this.life[i] = 0; this.maxLife[i] = life;
    this.grav[i] = gravity; this.drag[i] = drag;
    this.rotA[i] = Math.random() * 6.283; this.rotV[i] = rotV;
    return i;
  }

  copy(dst, src) {
    const d3 = dst * 3, s3 = src * 3, d4 = dst * 4, s4 = src * 4;
    for (let k = 0; k < 3; k++) { this.posA[d3 + k] = this.posA[s3 + k]; this.vel[d3 + k] = this.vel[s3 + k]; }
    for (let k = 0; k < 4; k++) { this.c0[d4 + k] = this.c0[s4 + k]; this.c1[d4 + k] = this.c1[s4 + k]; this.colA[d4 + k] = this.colA[s4 + k]; }
    this.s0[dst] = this.s0[src]; this.s1[dst] = this.s1[src];
    this.life[dst] = this.life[src]; this.maxLife[dst] = this.maxLife[src];
    this.grav[dst] = this.grav[src]; this.drag[dst] = this.drag[src];
    this.rotA[dst] = this.rotA[src]; this.rotV[dst] = this.rotV[src];
    this.sizeA[dst] = this.sizeA[src];
  }

  update(dt) {
    let i = 0;
    while (i < this.n) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) {
        this.n--;
        if (i !== this.n) this.copy(i, this.n);
        continue;
      }
      const i3 = i * 3, i4 = i * 4;
      const t = this.life[i] / this.maxLife[i];
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= dr; this.vel[i3 + 1] = this.vel[i3 + 1] * dr - this.grav[i] * dt; this.vel[i3 + 2] *= dr;
      this.posA[i3] += this.vel[i3] * dt;
      this.posA[i3 + 1] += this.vel[i3 + 1] * dt;
      this.posA[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.posA[i3 + 1] < 0.02 && this.grav[i] > 0) {
        this.posA[i3 + 1] = 0.02;
        this.vel[i3] *= 0.3; this.vel[i3 + 1] = 0; this.vel[i3 + 2] *= 0.3;
      }
      for (let k = 0; k < 4; k++) this.colA[i4 + k] = this.c0[i4 + k] + (this.c1[i4 + k] - this.c0[i4 + k]) * t;
      this.sizeA[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      this.rotA[i] += this.rotV[i] * dt;
      i++;
    }
    this.geo.setDrawRange(0, this.n);
    const a = this.geo.attributes;
    a.position.needsUpdate = true;
    a.aColor.needsUpdate = true;
    a.aSize.needsUpdate = true;
    a.aRot.needsUpdate = true;
  }
}

/** Ring-buffer of flat decals using one InstancedMesh. */
class DecalPool {
  constructor(scene, texture, max, life, lit = true) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const matOpts = { map: texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    const mat = lit ? new THREE.MeshLambertMaterial(matOpts) : new THREE.MeshBasicMaterial(matOpts);
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.max = max;
    this.life = life;
    this.next = 0;
    this.born = new Float32Array(max).fill(-1e9);
    this.scale = new Float32Array(max);
    this.pos = new Float32Array(max * 3);
    this.quat = new Float32Array(max * 4);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) {
      this.mesh.setMatrixAt(i, zero);
      this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    }
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._z = new THREE.Vector3(0, 0, 1);
  }

  add(pos, normal, size, color, time) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this._q.setFromUnitVectors(this._z, normal);
    this._q2.setFromAxisAngle(this._z, Math.random() * 6.283);
    this._q.multiply(this._q2);
    this.pos[i * 3] = pos.x + normal.x * 0.015;
    this.pos[i * 3 + 1] = pos.y + normal.y * 0.015;
    this.pos[i * 3 + 2] = pos.z + normal.z * 0.015;
    this.quat[i * 4] = this._q.x; this.quat[i * 4 + 1] = this._q.y; this.quat[i * 4 + 2] = this._q.z; this.quat[i * 4 + 3] = this._q.w;
    this.scale[i] = size;
    this.born[i] = time;
    this.mesh.setColorAt(i, _c0.set(color));
    this.mesh.instanceColor.needsUpdate = true;
    this.write(i, size);
  }

  write(i, s) {
    this._p.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
    this._q.set(this.quat[i * 4], this.quat[i * 4 + 1], this.quat[i * 4 + 2], this.quat[i * 4 + 3]);
    this._s.set(s, s, s);
    this._m.compose(this._p, this._q, this._s);
    this.mesh.setMatrixAt(i, this._m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(time) {
    for (let i = 0; i < this.max; i++) {
      const age = time - this.born[i];
      if (age > this.life - 2 && age < this.life + 1) {
        const f = clamp((this.life - age) / 2, 0, 1);
        this.write(i, this.scale[i] * f);
      }
    }
  }

  clear() {
    this.born.fill(-1e9);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.max; i++) this.mesh.setMatrixAt(i, zero);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

function bloodSplatTexture() {
  const [c, g] = makeCanvas(128, 128);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  for (let i = 0; i < 18; i++) {
    const r = rand(6, 22) * (i === 0 ? 2 : 1);
    const a = Math.random() * Math.PI * 2;
    const d = i === 0 ? 0 : rand(8, 40);
    g.beginPath();
    g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r * (i === 0 ? 1 : 0.6), 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, d = rand(30, 60);
    g.beginPath();
    g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, rand(1, 4), 0, Math.PI * 2);
    g.fill();
  }
  return canvasTexture(c);
}

function bulletHoleTexture() {
  const [c, g] = makeCanvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,1)');
  grd.addColorStop(0.22, 'rgba(10,10,10,1)');
  grd.addColorStop(0.32, 'rgba(60,55,50,0.8)');
  grd.addColorStop(0.6, 'rgba(20,20,20,0.35)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return canvasTexture(c);
}

function smokeTexture() {
  const [c, g] = makeCanvas(128, 128);
  for (let i = 0; i < 14; i++) {
    const x = 64 + rand(-22, 22), y = 64 + rand(-22, 22), r = rand(18, 40);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  }
  return canvasTexture(c);
}

export class Effects {
  constructor(scene, assets) {
    /** Floor height under a point (multi-storey maps override this). */
    this.groundY = () => 0;
    this.scene = scene;
    this.time = 0;
    const glow = radialTexture(64, [[0, 1], [0.25, 0.8], [1, 0]]);
    this.glowTex = glow;
    this.add = new ParticleSystem(scene, glow, 2500, true);
    this.spark = new ParticleSystem(scene, assets.tex.spark, 1200, true);
    this.smoke = new ParticleSystem(scene, smokeTexture(), 1500, false);
    this.goo = new ParticleSystem(scene, radialTexture(32, [[0, 1], [0.6, 0.9], [1, 0]]), 2000, false);
    this.systems = [this.add, this.spark, this.smoke, this.goo];

    this.bloodDecals = new DecalPool(scene, bloodSplatTexture(), 90, 45);
    this.holes = new DecalPool(scene, bulletHoleTexture(), 160, 30);

    // tracers
    this.tracers = [];
    const tg = new THREE.BoxGeometry(1, 1, 1);
    tg.translate(0, 0, -0.5);
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ mesh: m, life: 0, max: 0.06 });
    }
    this.tracerIdx = 0;

    // lightning bolts: one instanced mesh of stretched boxes
    const lg = new THREE.BoxGeometry(1, 1, 1);
    lg.translate(0, 0, 0.5);
    this.boltMesh = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 3, 6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), 600);
    this.boltMesh.count = 0;
    this.boltMesh.frustumCulled = false;
    scene.add(this.boltMesh);
    this.bolts = [];

    // flash lights (always in scene: changing light count would recompile shaders)
    this.flashLights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 18, 1.6);
      l.position.set(0, -50, 0);
      scene.add(l);
      this.flashLights.push({ light: l, life: 0, max: 1, peak: 0 });
    }
    this.flashIdx = 0;
    this._v = new THREE.Vector3();
    this._n = new THREE.Vector3();
  }

  setScale(px) {
    for (const s of this.systems) s.mat.uniforms.uScale.value = px;
  }

  setFog(color, density) {
    for (const s of this.systems) {
      s.mat.uniforms.fogColor.value.set(color);
      s.mat.uniforms.fogDensity.value = density;
    }
  }

  flash(pos, color, intensity, duration, distance = 18) {
    const f = this.flashLights[this.flashIdx];
    this.flashIdx = (this.flashIdx + 1) % this.flashLights.length;
    f.light.position.copy(pos);
    f.light.color.set(color);
    f.light.distance = distance;
    f.peak = intensity;
    f.light.intensity = intensity;
    f.life = 0;
    f.max = duration;
  }

  // moving streak: a short bright bolt that travels from just past the muzzle to the hit point
  tracer(from, to, color = 0xffd27a, width = 0.014) {
    const total = from.distanceTo(to);
    const start = 2.2;
    if (total < start + 1) return;
    const tr = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % this.tracers.length;
    tr.from = (tr.from || new THREE.Vector3()).copy(from);
    tr.dir = (tr.dir || new THREE.Vector3()).subVectors(to, from).divideScalar(total);
    tr.total = total;
    tr.head = start;
    tr.width = width;
    tr.mesh.material.color.set(color).multiplyScalar(3);
    tr.mesh.material.opacity = 0.85;
    tr.mesh.visible = false;
    tr.active = true;
    tr.done = 0;
    this._placeTracer(tr);
  }

  _placeTracer(tr) {
    const head = Math.min(tr.head, tr.total);
    const len = Math.min(7, head - 2.2 + 1.2, head);
    if (len <= 0.05) { tr.mesh.visible = false; return; }
    const m = tr.mesh;
    // geometry spans local z in [-1, 0] and lookAt aims +z forward, so it trails behind the head
    m.position.copy(tr.from).addScaledVector(tr.dir, head);
    m.lookAt(m.position.x + tr.dir.x, m.position.y + tr.dir.y, m.position.z + tr.dir.z);
    const w = Math.min(tr.width * (1 + head * 0.07), 0.16); // keep roughly constant on-screen thickness
    m.scale.set(w, w, len);
    m.visible = true;
  }

  /** Jagged electric arc through a list of points. */
  lightning(points, life = 0.16, width = 0.03) {
    this.bolts.push({ pts: points.map((p) => p.clone()), life: 0, max: life, width, jag: null, jt: 0 });
    if (this.bolts.length > 24) this.bolts.shift();
  }

  _jagged(b) {
    const out = [];
    const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();
    for (let i = 0; i < b.pts.length - 1; i++) {
      const a = b.pts[i], c = b.pts[i + 1];
      _d.subVectors(c, a);
      const len = _d.length();
      const n = Math.max(3, Math.min(14, Math.round(len / 0.55)));
      _p.set(-_d.z, 0, _d.x).normalize();
      if (_p.lengthSq() < 0.5) _p.set(1, 0, 0);
      _q.crossVectors(_d, _p).normalize();
      const line = [a.clone()];
      for (let k = 1; k < n; k++) {
        const f = k / n, amp = len * 0.07 * Math.sin(f * Math.PI);
        line.push(a.clone().addScaledVector(_d, f).addScaledVector(_p, rand(-amp, amp)).addScaledVector(_q, rand(-amp, amp)));
      }
      line.push(c.clone());
      out.push(line);
      // little forks
      for (let k = 1; k < n - 1; k++) {
        if (Math.random() > 0.25) continue;
        const from = line[k];
        const dir = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.3, 1.1));
        out.push([from, from.clone().addScaledVector(dir, 0.5).add(new THREE.Vector3(rand(-0.15, 0.15), rand(-0.15, 0.15), rand(-0.15, 0.15))), from.clone().add(dir)]);
      }
    }
    return out;
  }

  updateBolts(dt) {
    const m = this.boltMesh, M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), d = new THREE.Vector3();
    const Z = new THREE.Vector3(0, 0, 1);
    let n = 0;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life += dt;
      if (b.life >= b.max) { this.bolts.splice(i, 1); continue; }
      b.jt -= dt;
      if (!b.jag || b.jt <= 0) { b.jag = this._jagged(b); b.jt = 0.03; }
      const fade = 1 - b.life / b.max;
      for (const line of b.jag) {
        for (let k = 0; k < line.length - 1 && n < m.instanceMatrix.count; k++) {
          d.subVectors(line[k + 1], line[k]);
          const len = d.length();
          if (len < 1e-4) continue;
          q.setFromUnitVectors(Z, d.multiplyScalar(1 / len));
          const w = b.width * (0.4 + 0.6 * fade) * (line.length === 3 ? 0.55 : 1);
          sc.set(w, w, len);
          M.compose(line[k], q, sc);
          m.setMatrixAt(n++, M);
        }
      }
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
  }

  blood(pos, dir, amount = 1) {
    const n = Math.round(10 * amount);
    for (let i = 0; i < n; i++) {
      const sp = rand(1.5, 5) * amount;
      this.goo.emit(pos.x, pos.y, pos.z,
        dir.x * sp + rand(-1.5, 1.5), dir.y * sp + rand(0, 2.5), dir.z * sp + rand(-1.5, 1.5),
        rand(0.4, 0.8), rand(0.05, 0.11), rand(0.03, 0.06), 0x8a0000, 1, 0x3a0000, 0.9, 12, 0.5);
    }
    for (let i = 0; i < 3; i++) {
      this.smoke.emit(pos.x, pos.y, pos.z, dir.x * 0.8 + rand(-0.3, 0.3), rand(0, 0.4), dir.z * 0.8 + rand(-0.3, 0.3),
        rand(0.3, 0.5), 0.2, rand(0.5, 0.8), 0x7a0000, 0.55, 0x400000, 0, 0, 2);
    }
  }

  bloodBurst(pos, scale = 1) {
    for (let i = 0; i < 40 * scale; i++) {
      const a = Math.random() * 6.283, sp = rand(1, 6);
      this.goo.emit(pos.x, pos.y, pos.z, Math.cos(a) * sp, rand(1, 6), Math.sin(a) * sp,
        rand(0.6, 1.2), rand(0.06, 0.16), rand(0.04, 0.08), 0x9a0000, 1, 0x300000, 0.9, 14, 0.3);
    }
    for (let i = 0; i < 6 * scale; i++) {
      this.smoke.emit(pos.x + rand(-0.2, 0.2), pos.y + rand(-0.2, 0.2), pos.z + rand(-0.2, 0.2), rand(-0.6, 0.6), rand(0, 0.8), rand(-0.6, 0.6),
        rand(0.5, 0.9), 0.3, rand(1, 1.6), 0x800000, 0.6, 0x300000, 0, 0, 1);
    }
  }

  bloodPool(pos, size = 1) {
    this._n.set(0, 1, 0);
    this._v.set(pos.x, this.groundY(pos.x, pos.y, pos.z) + 0.01, pos.z);
    this.bloodDecals.add(this._v, this._n, size * rand(0.8, 1.4), 0x5a0505, this.time);
  }

  impact(pos, normal, metal = false) {
    const n = metal ? 10 : 5;
    for (let i = 0; i < n; i++) {
      const sp = rand(2, 7);
      this.spark.emit(pos.x, pos.y, pos.z,
        normal.x * sp + rand(-2, 2), normal.y * sp + rand(-1, 3), normal.z * sp + rand(-2, 2),
        rand(0.15, 0.35), rand(0.05, 0.09), 0.01, 0xffc080, 1, 0xff6020, 0, 14, 1);
    }
    if (!metal) {
      for (let i = 0; i < 3; i++) {
        this.smoke.emit(pos.x, pos.y, pos.z, normal.x * rand(0.5, 1.5) + rand(-0.3, 0.3), normal.y * 0.5 + rand(0, 0.6), normal.z * rand(0.5, 1.5) + rand(-0.3, 0.3),
          rand(0.5, 0.9), 0.15, rand(0.5, 0.8), 0x8a8070, 0.5, 0x5a5550, 0, 1.5, 1);
      }
    }
    this.holes.add(pos, normal, rand(0.08, 0.13), 0xffffff, this.time);
  }

  muzzleSmoke(pos) {
    for (let i = 0; i < 2; i++) {
      this.smoke.emit(pos.x, pos.y, pos.z, rand(-0.2, 0.2), rand(0.2, 0.6), rand(-0.2, 0.2), rand(0.4, 0.8), 0.05, 0.4, 0xaaaaaa, 0.25, 0x777777, 0, 1, 1);
    }
  }

  explosion(pos, radius = 5, color = 0xff8a30, small = false) {
    const r = radius;
    const k = small ? 0.55 : 1;
    for (let i = 0; i < 50; i++) {
      const a = Math.random() * 6.283, el = rand(-0.2, 1.2), sp = rand(2, 9) * r / 5;
      this.add.emit(pos.x, pos.y + 0.3, pos.z, Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp + 1, Math.sin(a) * Math.cos(el) * sp,
        rand(0.35, 0.8), rand(1, 2) * r / 5, rand(2, 3.5) * r / 5, color, 1, 0xff2200, 0, 0, 3.5, rand(-2, 2));
    }
    // fireball core (kept dim enough not to white out the screen)
    for (let i = 0; i < (small ? 2 : 4); i++) {
      this.add.emit(pos.x + rand(-0.3, 0.3), pos.y + 0.5, pos.z + rand(-0.3, 0.3), 0, 1, 0, 0.2, r * 0.4, r * 0.95, 0xffb060, 0.55 * k, 0xff5010, 0, 0, 0);
    }
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * 6.283, sp = rand(0.5, 3) * r / 5;
      this.smoke.emit(pos.x + rand(-1, 1), pos.y + rand(0.3, 1.5), pos.z + rand(-1, 1), Math.cos(a) * sp, rand(1, 3.5), Math.sin(a) * sp,
        rand(2, 4), rand(1.5, 2.5) * r / 5, rand(4, 7) * r / 5, 0x2a2622, 0.85, 0x15130f, 0, 0, 0.8, rand(-0.5, 0.5));
    }
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * 6.283, sp = rand(6, 18);
      this.spark.emit(pos.x, pos.y + 0.4, pos.z, Math.cos(a) * sp, rand(2, 12), Math.sin(a) * sp,
        rand(0.5, 1.4), rand(0.1, 0.2), 0.05, 0xffd080, 1, 0xff4000, 0.5, 14, 0.4);
    }
    this.flash(this._v.set(pos.x, pos.y + 1.5, pos.z), 0xff8a40, (small ? 60 : 170) * r / 5, small ? 0.25 : 0.4, small ? 14 : 26);
    this._n.set(0, 1, 0);
    this._v.set(pos.x, this.groundY(pos.x, pos.y, pos.z) + 0.01, pos.z);
    this.bloodDecals.add(this._v, this._n, r * 0.9, 0x0d0b09, this.time);
  }

  gasBurst(pos, radius) {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * 6.283, sp = rand(1, 5);
      this.smoke.emit(pos.x, pos.y + rand(0.3, 1.5), pos.z, Math.cos(a) * sp, rand(0.5, 2.5), Math.sin(a) * sp,
        rand(1.5, 3), rand(1, 1.5), radius * 0.8, 0x7cbf2a, 0.75, 0x2a4010, 0, 0, 1.2, rand(-1, 1));
    }
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * 6.283, sp = rand(2, 7);
      this.goo.emit(pos.x, pos.y + 1, pos.z, Math.cos(a) * sp, rand(2, 7), Math.sin(a) * sp, rand(0.6, 1.2), 0.15, 0.08, 0x9fdc3a, 1, 0x3b5a10, 1, 14, 0.2);
    }
    this.flash(this._v.set(pos.x, pos.y + 1.5, pos.z), 0x9cff40, 250, 0.4, 20);
    this._n.set(0, 1, 0);
    this._v.set(pos.x, this.groundY(pos.x, pos.y, pos.z) + 0.01, pos.z);
    this.bloodDecals.add(this._v, this._n, radius * 0.8, 0x3d5a10, this.time);
  }

  fire(pos, scale = 1, dt = 0.016) {
    const n = Math.random() < dt * 30 * scale ? 1 : 0;
    for (let i = 0; i < n + (scale > 1.5 ? 1 : 0); i++) {
      this.add.emit(pos.x + rand(-0.4, 0.4) * scale, pos.y, pos.z + rand(-0.4, 0.4) * scale, rand(-0.2, 0.2), rand(1.2, 2.5), rand(-0.2, 0.2),
        rand(0.5, 0.9), rand(0.5, 0.9) * scale, 0.1, 0xffb050, 0.9, 0xff3000, 0, 0, 0.5, rand(-1, 1));
    }
    if (Math.random() < dt * 8 * scale) {
      this.smoke.emit(pos.x + rand(-0.3, 0.3), pos.y + 1.2 * scale, pos.z + rand(-0.3, 0.3), rand(-0.3, 0.3), rand(1, 2), rand(-0.3, 0.3),
        rand(2, 3.5), 0.8 * scale, 2.5 * scale, 0x1a1816, 0.6, 0x0a0a0a, 0, 0, 0.2, rand(-0.4, 0.4));
    }
  }

  burnOn(pos) {
    this.add.emit(pos.x + rand(-0.2, 0.2), pos.y + rand(-0.4, 0.4), pos.z + rand(-0.2, 0.2), rand(-0.2, 0.2), rand(1, 2), rand(-0.2, 0.2),
      rand(0.3, 0.6), rand(0.3, 0.5), 0.05, 0xffa040, 0.9, 0xff2000, 0, 0, 0.5, rand(-1, 1));
  }

  pickupGlow(pos, color) {
    this.add.emit(pos.x + rand(-0.25, 0.25), pos.y + rand(-0.1, 0.2), pos.z + rand(-0.25, 0.25), 0, rand(0.4, 1), 0, rand(0.5, 1), 0.12, 0.02, color, 1, color, 0, 0, 0, 0);
  }

  update(dt) {
    this.time += dt;
    for (const s of this.systems) s.update(dt);
    this.bloodDecals.update(this.time);
    this.holes.update(this.time);
    this.updateBolts(dt);
    for (const tr of this.tracers) {
      if (!tr.active) continue;
      if (tr.head < tr.total) {
        tr.head += 340 * dt;
        this._placeTracer(tr);
      } else {
        tr.done += dt;
        tr.mesh.material.opacity = 0.85 * Math.max(0, 1 - tr.done / 0.05);
        if (tr.done >= 0.05) { tr.active = false; tr.mesh.visible = false; }
      }
    }
    for (const f of this.flashLights) {
      if (f.light.intensity <= 0) continue;
      f.life += dt;
      const k = 1 - f.life / f.max;
      f.light.intensity = k > 0 ? f.peak * k * k : 0;
    }
  }

  clear() {
    this.bolts.length = 0;
    this.boltMesh.count = 0;
    for (const s of this.systems) { s.n = 0; s.geo.setDrawRange(0, 0); }
    this.bloodDecals.clear();
    this.holes.clear();
  }
}
