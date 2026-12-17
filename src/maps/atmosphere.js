import * as THREE from 'three';
import { makeCanvas, canvasTexture, rand } from '../util.js';

// Atmosphere layered over both maps: light shafts under lamps, low ground mist,
// drifting ash (city) or wind-blown rain with lightning (docks).

const CONE_VS = /* glsl */ `
varying float vH;
varying vec3 vN;
varying vec3 vV;
varying float vDist;
void main() {
  vH = uv.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const CONE_FS = /* glsl */ `
uniform vec3 color;
uniform float intensity;
uniform float fogDensity;
varying float vH;
varying vec3 vN;
varying vec3 vV;
varying float vDist;
void main() {
  float edge = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.6);
  float h = clamp(vH, 0.0, 1.0);
  float a = h * h * edge * intensity;
  float fog = exp(-fogDensity * fogDensity * vDist * vDist);
  a *= fog * smoothstep(0.5, 3.0, vDist);
  gl_FragColor = vec4(max(color * a, vec3(0.0)), 1.0);
}`;

function mistTexture() {
  const S = 256;
  const [c, g] = makeCanvas(S, S);
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  // soft blobs, wrapped so the texture tiles
  for (let i = 0; i < 70; i++) {
    const x = rand(0, S), y = rand(0, S), r = rand(20, 70);
    for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      grd.addColorStop(0, `rgba(255,255,255,${rand(0.08, 0.2)})`);
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  const t = canvasTexture(c, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export const atmosphereMixin = {
  buildAtmosphere() {
    const D = this.def;
    // ---- light shafts under lamps
    this.coneMats = [];
    const coneGeo = new THREE.CylinderGeometry(0.18, 1, 1, 24, 1, true);
    coneGeo.translate(0, -0.5, 0);
    for (const h of this.lampHeads || []) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color(h.color ?? 0xffb070) }, intensity: { value: h.strength ?? 0.1 }, fogDensity: { value: D.density } },
        vertexShader: CONE_VS, fragmentShader: CONE_FS,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
      });
      const m = new THREE.Mesh(coneGeo, mat);
      m.position.set(h.x, h.y, h.z);
      m.scale.set(h.r ?? 2.6, h.y - (h.base ?? 0), h.r ?? 2.6);
      if (h.tilt) m.rotation.set(h.tilt[0], 0, h.tilt[1]);
      m.renderOrder = 3;
      m.userData.own = true;
      this.group.add(m);
      this.coneMats.push(mat);
    }
    // ---- low ground mist (two layers drifting against each other)
    const mt = mistTexture();
    this.mist = [];
    for (let i = 0; i < 2; i++) {
      const tex = mt.clone();
      tex.needsUpdate = true;
      tex.repeat.set(9, 9);
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(D.fog).lerp(new THREE.Color(0x8090a0), 0.55), transparent: true, opacity: D.mistOpacity ?? (D.rain ? 0.5 : 0.38), depthWrite: false, blending: THREE.AdditiveBlending });
      mat.userData.noShadow = true;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(170, 170).rotateX(-Math.PI / 2), mat);
      m.position.y = D.mistY ? D.mistY[i] : 0.35 + i * 0.55;
      m.userData.own = true;
      m.renderOrder = 2;
      this.group.add(m);
      this.mist.push({ m, tex, sx: (i ? -1 : 1) * 0.004, sz: 0.0025 * (i ? 1 : -1) });
    }
    // ---- particles that follow the camera: rain or ash
    if (D.rain) {
      const N = this.quality === 'low' ? 1200 : 2200;
      const pos = new Float32Array(N * 6);
      this.rainData = { N, box: [44, 26, 44], speed: 24, wind: new THREE.Vector3(2.5, 0, 1.2), drops: new Float32Array(N * 3) };
      for (let i = 0; i < N; i++) {
        this.rainData.drops[i * 3] = rand(-22, 22);
        this.rainData.drops[i * 3 + 1] = rand(-6, 20);
        this.rainData.drops[i * 3 + 2] = rand(-22, 22);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(0.5, 0.58, 0.68), transparent: true, opacity: 0.2, depthWrite: false });
      this.rain = new THREE.LineSegments(geo, mat);
      this.rain.frustumCulled = false;
      this.sceneAdd(this.rain);
      this.thunderT = rand(10, 20);
      this.flashK = 0;
    } else {
      const N = 500;
      const geo = new THREE.BufferGeometry();
      const p = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) { p[i * 3] = rand(-25, 25); p[i * 3 + 1] = rand(0, 14); p[i * 3 + 2] = rand(-25, 25); }
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
      const [c, g] = makeCanvas(32, 32);
      const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 32, 32);
      const mat = new THREE.PointsMaterial({ map: canvasTexture(c), color: 0xb8b0a8, size: 0.06, transparent: true, opacity: 0.55, depthWrite: false });
      this.ash = new THREE.Points(geo, mat);
      this.ash.frustumCulled = false;
      this.ashOrigin = new THREE.Vector3();
      this.sceneAdd(this.ash);
    }
  },

  updateAtmosphere(dt, cam) {
    for (const l of this.mist || []) {
      l.tex.offset.x += l.sx * dt;
      l.tex.offset.y += l.sz * dt;
    }
    if (this.coneMats) for (const m of this.coneMats) m.uniforms.fogDensity.value = this.fogDensity;
    if (this.rain) {
      const R = this.rainData, d = R.drops, pos = this.rain.geometry.attributes.position.array;
      const [bx, by, bz] = R.box;
      const vy = -R.speed, vx = R.wind.x, vz = R.wind.z;
      const len = 0.03;
      for (let i = 0; i < R.N; i++) {
        const k = i * 3;
        d[k] += vx * dt; d[k + 1] += vy * dt; d[k + 2] += vz * dt;
        // world position = camera-relative cell wrap, so rain always surrounds the player
        let wx = d[k] + cam.x, wy = d[k + 1] + cam.y, wz = d[k + 2] + cam.z;
        if (wy < 0) { d[k + 1] = rand(by * 0.5, by) - 6; d[k] = rand(-bx / 2, bx / 2); d[k + 2] = rand(-bz / 2, bz / 2); wx = d[k] + cam.x; wy = d[k + 1] + cam.y; wz = d[k + 2] + cam.z; }
        if (d[k] > bx / 2) d[k] -= bx; else if (d[k] < -bx / 2) d[k] += bx;
        if (d[k + 2] > bz / 2) d[k + 2] -= bz; else if (d[k + 2] < -bz / 2) d[k + 2] += bz;
        const j = i * 6;
        pos[j] = wx; pos[j + 1] = wy; pos[j + 2] = wz;
        pos[j + 3] = wx - vx * len; pos[j + 4] = wy - vy * len; pos[j + 5] = wz - vz * len;
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
      // lightning
      this.thunderT -= dt;
      if (this.thunderT <= 0) {
        this.thunderT = rand(16, 34);
        this.flashK = 1;
        this.flashSeq = [0, 0.09, 0.2];
        this.onThunder?.(rand(0.6, 2.2));
      }
      if (this.flashK > 0) {
        this.flashK = Math.max(0, this.flashK - dt * 2.2);
        const flick = this.flashK > 0.55 ? (Math.random() < 0.6 ? 1 : 0.2) : this.flashK;
        this.hemi.intensity = this.hemiBase + flick * 3.2;
        this.domeMat.uniforms.top.value.setRGB(0.008 + flick * 0.12, 0.012 + flick * 0.14, 0.02 + flick * 0.18);
        if (this.flashK === 0) { this.hemi.intensity = this.hemiBase; this.domeMat.uniforms.top.value.set(this.def.skyTop); }
      }
    }
    if (this.ash) {
      const p = this.ash.geometry.attributes.position.array, t = this.time;
      for (let i = 0; i < p.length; i += 3) {
        p[i] += Math.sin(t * 0.7 + i) * 0.25 * dt + 0.15 * dt;
        p[i + 1] -= 0.18 * dt;
        p[i + 2] += Math.cos(t * 0.5 + i * 1.3) * 0.25 * dt;
        // keep the flakes in a 50 m box around the camera
        const dx = p[i] - cam.x, dz = p[i + 2] - cam.z;
        if (dx > 25) p[i] -= 50; else if (dx < -25) p[i] += 50;
        if (dz > 25) p[i + 2] -= 50; else if (dz < -25) p[i + 2] += 50;
        if (p[i + 1] < 0) p[i + 1] += 14;
      }
      this.ash.geometry.attributes.position.needsUpdate = true;
    }
  },
};
