// Surface shading on top of the standard materials: wet ground, buildings with recessed windows and
// rooms behind them, worn gun metal, skin and cloth. Everything ends with retroPatch, so the retro and
// cartoon styles keep working.
import * as THREE from 'three';
import { retroPatch } from '../retro.js';
import { reflUniforms } from './reflection.js';
import { makeCanvas, canvasTexture, rand } from '../util.js';

/**
 * Run fn with its own random sequence. Map layouts come from one seeded sequence shared by co-op
 * players: decoration must not consume it, or walls and barrels would move.
 */
let cosmeticSeed = 77;
export function cosmetic(fn) {
  const real = Math.random;
  Math.random = () => {
    cosmeticSeed = (cosmeticSeed + 0x6d2b79f5) | 0;
    let t = Math.imul(cosmeticSeed ^ (cosmeticSeed >>> 15), 1 | cosmeticSeed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    return fn();
  } finally {
    Math.random = real;
  }
}

/** Copy of a texture with its own tiling (the image is shared on the GPU). */
export function tiled(tex, x, y = x) {
  const t = tex.clone();
  t.repeat.set(x, y);
  t.needsUpdate = true;
  return t;
}

/** Material options for a downloaded texture set (colour, normal, occlusion + roughness). */
export function pbr(set, { repeat = 1, color = 0xffffff, normal = 1, roughness = 1, map = true, ao = 1, ...rest } = {}) {
  const T = (t) => (repeat === 1 ? t : tiled(t, repeat));
  const o = { color, roughness, normalMap: T(set.nor), normalScale: new THREE.Vector2(normal, normal), roughnessMap: T(set.arm), aoMap: T(set.arm), aoMapIntensity: ao, ...rest };
  if (map && set.map) o.map = T(set.map);
  return o;
}

/** World-space box projection, for materials with userData.tile (metres per texture repeat). */
export function boxUV(geo, tile) {
  const p = geo.attributes.position, uv = geo.attributes.uv;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const x = Math.abs(n.x), y = Math.abs(n.y), z = Math.abs(n.z);
    [a, b, c].forEach((v, k) => {
      if (y >= x && y >= z) uv.setXY(i + k, v.x / tile, -v.z / tile);
      else if (x > z) uv.setXY(i + k, (Math.sign(n.x) * -v.z) / tile, v.y / tile);
      else uv.setXY(i + k, (Math.sign(n.z) * v.x) / tile, v.y / tile);
    });
  }
}

const NOISE2 = /* glsl */ `
float gHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
const NOISE3 = /* glsl */ `
float wHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float wNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1,0,0)), f.x), mix(wHash(i + vec3(0,1,0)), wHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(wHash(i + vec3(0,0,1)), wHash(i + vec3(1,0,1)), f.x), mix(wHash(i + vec3(0,1,1)), wHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

function hook(mat, key, fn) {
  mat.onBeforeCompile = (sh) => {
    fn(sh);
    retroPatch(sh, mat);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

export const gfxTime = { value: 0 };

// ------------------------------------------------------------------ ground
/**
 * wet: overall dampness, puddles: share of the ground under water (0..1), rain: ripples in the puddles,
 * macro: strength of the large stains that hide the texture tiling, mirror: 1 = reflects the scene.
 */
export function patchGround(mat, { wet = 0, puddles = 0, rain = 0, macro = 0.6, mirror = 1 } = {}) {
  const uG = { value: new THREE.Vector4(wet, puddles, macro, rain) };
  mat.userData.noShadow = true;
  mat.userData.ground = true;
  return hook(mat, 'ground' + mirror, (sh) => {
    Object.assign(sh.uniforms, reflUniforms, { uG, uGTime: gfxTime });
    sh.vertexShader = 'varying vec3 vGW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = /* glsl */ `
      varying vec3 vGW;
      uniform vec4 uG;
      uniform float uGTime, uReflOn;
      uniform sampler2D tRefl;
      uniform mat4 uReflMat;
      ${NOISE2}
      // ring waves from rain drops: one drop per cell, restarted at its own pace
      vec2 ripples(vec2 p) {
        vec2 s = vec2(0.0);
        for (int k = 0; k < 2; k++) {
          vec2 q = p * (k == 0 ? 2.6 : 4.1) + float(k) * 7.7, i = floor(q), f = fract(q) - 0.5;
          float h = gHash(i), t = fract(uGTime * (0.7 + 0.5 * h) + h * 9.0);
          vec2 d = f - (vec2(gHash(i + 3.1), gHash(i + 5.7)) - 0.5) * 0.4;
          float r = length(d), w = (r - t * 0.45) * 38.0;
          s += d / max(r, 1e-3) * sin(w) * exp(-w * w * 0.09) * (1.0 - t) * 0.34 * smoothstep(0.5, 0.35, r);
        }
        return s;
      }
      ` + sh.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float gA = gNoise(vGW.xz * 0.05 + 3.0), gB = gNoise(vGW.xz * 0.21 + 11.0), gC = gNoise(vGW.xz * 1.1 + 7.0);
        diffuseColor.rgb *= mix(1.0, 0.55 + 0.6 * gA + 0.3 * (gC - 0.5) * gB, uG.z);
        float gLow = gB * 0.72 + gC * 0.2 + gA * 0.08, gEdge = 1.02 - uG.y * 0.62;
        float gPud = uG.y > 0.0 ? smoothstep(gEdge, gEdge + 0.05, gLow) : 0.0;
        float gDamp = max(uG.x, uG.y > 0.0 ? smoothstep(gEdge - 0.16, gEdge, gLow) : 0.0);
        diffuseColor.rgb *= mix(1.0, 0.52, gDamp) * mix(1.0, 0.6, gPud);`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor *= mix(1.0, 0.42, gDamp);
        float gMirR = mix(roughnessFactor, 0.02, gPud); // blur of the mirror image
        roughnessFactor = clamp(mix(roughnessFactor, 0.16, gPud), 0.16, 1.0); // lamps glint softly instead of sparkling`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        vec3 gFlat = nonPerturbedNormal;
        normal = normalize(mix(normal, gFlat, max(gPud * 0.97, gDamp * 0.35)));
        if (uG.w > 0.0) {
          vec2 rp = ripples(vGW.xz) * uG.w * max(gPud, gDamp * 0.12) * smoothstep(22.0, 6.0, length(vViewPosition));
          normal = normalize(normal + mat3(viewMatrix) * vec3(rp.x, 0.0, rp.y));
        }`)
      .replace('#include <lights_fragment_maps>', /* glsl */ `#include <lights_fragment_maps>
        #if ${mirror} == 1
        if (uReflOn > 0.5 && abs(vGW.y) < 0.07) {
          vec4 rc = uReflMat * vec4(vGW, 1.0);
          vec2 ruv = rc.xy / rc.w + (normal - gFlat).xy * 0.09;
          float lod = clamp(gMirR * 8.0, 0.0, 6.0), px = exp2(lod) / float(textureSize(tRefl, 0).y) * 0.6;
          vec3 mir = (textureLod(tRefl, ruv + vec2(0.0, px * 1.6), lod).rgb + textureLod(tRefl, ruv - vec2(0.0, px * 1.6), lod).rgb
            + textureLod(tRefl, ruv + vec2(px, 0.0), lod).rgb + textureLod(tRefl, ruv - vec2(px, 0.0), lod).rgb) * 0.25;
          radiance = mix(radiance, min(mir, vec3(10.0)), 1.0 - smoothstep(0.42, 0.75, gMirR));
        }
        #endif
        reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.6));`);
  });
}

// ------------------------------------------------------------------ rusty, dirty paint
/** Rust patches, plus mud splashed up from the road when `mud` is set. */
export function patchGrime(mat, { rust = 0.4, mud = 0 } = {}) {
  return hook(mat, 'grime', (sh) => {
    sh.uniforms.uGrime = { value: new THREE.Vector2(rust, mud) };
    sh.vertexShader = 'varying vec3 vGW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vGW;\nuniform vec2 uGrime;\n' + NOISE3 + sh.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float rA = wNoise(vGW * 1.7), rB = wNoise(vGW * 9.0), rC = wNoise(vGW * 42.0);
        float gRust = smoothstep(1.0 - uGrime.x * 0.75, 1.06 - uGrime.x * 0.75, rA * 0.55 + rB * 0.33 + rC * 0.18);
        float gMud = uGrime.y * smoothstep(1.0, 0.25, vGW.y + (rB - 0.5) * 0.6);
        diffuseColor.rgb *= 0.75 + 0.35 * rB;
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.1, 0.034, 0.014), vec3(0.2, 0.082, 0.034), rC), gRust);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.047, 0.04), gMud * 0.8);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.95, max(gRust, gMud * 0.8));')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - max(gRust, gMud);');
  });
}

// ------------------------------------------------------------------ building facades
const WIN = [30 / 128, 22 / 128, 98 / 128, 104 / 128]; // window opening inside a 4 m cell (u0, v0, u1, v1)

/** Window frames, boards, curtains and cracks: colour + opacity (transparent = glass), and which windows are lit. */
export function windowTextures() {
  const S = 1024, C = S / 4;
  const [c, g] = makeCanvas(S, S);
  const info = new Uint8Array(16 * 4);
  const X = WIN[0] * C, Y = (1 - WIN[3]) * C, W = (WIN[2] - WIN[0]) * C, H = (WIN[3] - WIN[1]) * C;
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
    g.save();
    g.translate(col * C + X, row * C + Y);
    g.beginPath(); g.rect(-2, -2, W + 4, H + 4); g.clip();
    const r = Math.random(), k = ((3 - row) * 4 + col) * 4;
    const boarded = r < 0.16, lit = !boarded && r < 0.46;
    info[k] = lit ? (Math.random() < 0.72 ? 128 : 255) : 0;
    info[k + 1] = Math.random() * 255;
    if (!boarded && Math.random() < 0.55) {
      // curtains or a crooked blind
      const cw = W * rand(0.14, 0.4);
      for (const [x, w] of Math.random() < 0.5 ? [[0, cw], [W - cw, cw]] : [[Math.random() < 0.5 ? 0 : W - cw * 1.4, cw * 1.4]]) {
        const hue = Math.floor(rand(0, 4));
        for (let f = 0; f < w; f += 5) {
          const s = 0.55 + 0.45 * Math.abs(Math.sin(f * 0.21));
          const base = [[120, 96, 78], [96, 60, 54], [92, 98, 104], [112, 106, 88]][hue];
          g.fillStyle = `rgba(${base.map((v) => Math.round(v * s)).join(',')},0.96)`;
          g.fillRect(x + f, 0, 5.5, H * rand(0.94, 1));
        }
      }
    }
    if (!boarded && Math.random() < 0.3) {
      // cracked pane
      g.strokeStyle = 'rgba(190,200,215,0.75)';
      g.lineWidth = 1.2;
      const cx = rand(20, W - 20), cy = rand(20, H - 20);
      for (let i = 0; i < 9; i++) {
        let x = cx, y = cy;
        const a = (i / 9) * 6.28 + rand(-0.3, 0.3);
        g.beginPath(); g.moveTo(x, y);
        for (let q = 0; q < 4; q++) { x += Math.cos(a + rand(-0.4, 0.4)) * 22; y += Math.sin(a + rand(-0.4, 0.4)) * 22; g.lineTo(x, y); }
        g.stroke();
      }
    }
    // frame and mullions
    const bar = (x, y, w, h) => {
      g.fillStyle = '#4c4840'; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x, y, w, 1.5);
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, y + h - 1.5, w, 1.5);
    };
    bar(-2, -2, W + 4, 9); bar(-2, H - 7, W + 4, 9); bar(-2, -2, 9, H + 4); bar(W - 7, -2, 9, H + 4);
    bar(W / 2 - 3.5, 0, 7, H); bar(0, H * 0.45, W, 7);
    if (boarded) {
      for (let p = 0; p < 5; p++) {
        g.save();
        g.translate(W / 2, 16 + p * (H / 5));
        g.rotate(rand(-0.13, 0.13));
        const v = Math.floor(rand(62, 104));
        g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(-W / 2 - 14, -9, W + 28, 30);
        g.fillStyle = `rgb(${v},${Math.floor(v * 0.74)},${Math.floor(v * 0.5)})`;
        g.fillRect(-W / 2 - 14, -13, W + 28, 27);
        for (let q = 0; q < 14; q++) { g.fillStyle = `rgba(20,12,5,${rand(0.08, 0.3)})`; g.fillRect(rand(-W / 2, W / 2), rand(-13, 12), rand(20, 90), 1.3); }
        g.restore();
      }
    }
    g.restore();
  }
  const win = canvasTexture(c);
  win.wrapS = win.wrapT = THREE.RepeatWrapping;
  win.anisotropy = 8;
  const data = new THREE.DataTexture(info, 4, 4);
  data.needsUpdate = true;
  return { win, info: data };
}

/** Walls whose UVs span 16 m per unit, with 4 x 4 window cells. */
export function patchFacade(mat, { win, info }) {
  mat.userData.facade = [win, info];
  return hook(mat, 'facade', (sh) => {
    sh.uniforms.tWin = { value: win };
    sh.uniforms.tInfo = { value: info };
    sh.vertexShader = 'varying vec2 vFUv; varying vec3 vFP, vFN;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vFUv = uv; vFP = (modelMatrix * vec4(transformed, 1.0)).xyz; vFN = mat3(modelMatrix) * normal;`);
    sh.fragmentShader = /* glsl */ `
      varying vec2 vFUv; varying vec3 vFP, vFN;
      uniform sampler2D tWin, tInfo;
      ${NOISE2}
      // light and colour of a furnished room behind a lit window; p: entry point, d: direction (cell units)
      vec3 roomLight(vec2 p, vec3 d, float h, vec3 lamp) {
        const float DEEP = 0.95;
        vec3 inv = 1.0 / (abs(d) + 1e-4);
        float tx = (d.x > 0.0 ? 1.0 - p.x : p.x) * inv.x, ty = (d.y > 0.0 ? 0.93 - p.y : p.y) * inv.y, tz = DEEP * inv.z;
        float t = min(tz, min(tx, ty));
        vec3 q = vec3(p, 0.0) + d * t;
        vec3 wall = mix(vec3(0.62, 0.52, 0.4), vec3(0.42, 0.5, 0.5), step(0.5, fract(h * 7.0)));
        vec3 col = t == ty ? (d.y > 0.0 ? vec3(0.75) : vec3(0.2, 0.13, 0.08)) : wall;
        if (t == tz) {
          // wardrobe and a picture on the back wall
          float fx = 0.12 + 0.5 * fract(h * 3.3);
          if (q.x > fx && q.x < fx + 0.26 && q.y < 0.62) col = vec3(0.16, 0.09, 0.05);
          vec2 pic = abs(q.xy - vec2(fract(h * 5.1) * 0.6 + 0.2, 0.6));
          if (pic.x < 0.07 && pic.y < 0.05) col = vec3(0.08, 0.1, 0.12);
        }
        vec3 L = vec3(0.5, 0.86, 0.45) - q;
        return col * lamp * (0.12 + 0.13 / (0.06 + dot(L, L)));
      }
      ` + sh.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 fView = normalize(vFP - cameraPosition), fNw = normalize(vFN), fT = vec3(fNw.z, 0.0, -fNw.x);
        vec2 fc4 = vFUv * 4.0, fCell = floor(fc4), fc = fc4 - fCell;
        vec2 fdx = dFdx(vFUv), fdy = dFdy(vFUv);
        const vec2 W0 = vec2(${WIN[0].toFixed(4)}, ${WIN[1].toFixed(4)}), W1 = vec2(${WIN[2].toFixed(4)}, ${WIN[3].toFixed(4)});
        float fKind = 0.0, fRough = 1.0;
        vec3 fEmis = vec3(0.0);
        // soot under the sills, damp at the foot of the wall
        float fAlong = dot(vFP, fT);
        float streak = smoothstep(0.42, 0.85, gNoise(vec2(fAlong * 1.9, vFP.y * 0.12))) * smoothstep(1.0, 0.1, abs(fc.x - 0.5) * 1.6);
        diffuseColor.rgb *= (1.0 - 0.45 * streak) * (0.7 + 0.45 * gNoise(vec2(fAlong, vFP.y) * 0.22)) * mix(0.55, 1.0, smoothstep(0.0, 1.6, vFP.y + gNoise(vec2(fAlong * 1.3, 2.0)) * 0.7));
        if (abs(fNw.y) < 0.5 && all(greaterThan(fc, W0)) && all(lessThan(fc, W1))) {
          vec3 d = vec3(dot(fView, fT), fView.y, max(-dot(fView, fNw), 0.03));
          vec2 sl = d.xy / d.z;
          const float RECESS = 0.07; // 28 cm
          vec2 side = mix(W0 - fc, W1 - fc, step(0.0, sl)) / (sl + vec2(sl.x < 0.0 ? -1e-4 : 1e-4, sl.y < 0.0 ? -1e-4 : 1e-4));
          float ts = min(side.x, side.y);
          if (ts < RECESS) {
            fKind = 1.0;
            fNw = side.x < side.y ? -sign(sl.x) * fT : vec3(0.0, -sign(sl.y), 0.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.19, 0.175), 0.6) * mix(1.0, 0.4, ts / RECESS);
            fRough = 0.95;
          } else {
            fKind = 2.0;
            vec2 p = fc + sl * RECESS;
            vec4 w = textureGrad(tWin, (fCell + p) * 0.25, fdx, fdy);
            vec4 inf = texelFetch(tInfo, ivec2(mod(fCell, 4.0)), 0);
            float h = fract(inf.g + gHash(floor(vFP.xz * 0.25 - fNw.xz * 0.1) + fCell.y * 3.7));
            vec2 e = min(p - W0, W1 - p); // shade the pane next to the reveal
            float occ = smoothstep(0.0, 0.05, min(e.x, e.y)) * 0.6 + 0.4;
            float solid = smoothstep(0.35, 0.8, w.a);
            vec3 wc = w.rgb / max(w.a, 0.02);
            diffuseColor.rgb = mix(vec3(0.012, 0.015, 0.02), wc, solid) * occ;
            fRough = mix(0.07 + 0.25 * gNoise(p * 40.0), 0.8, solid);
            if (inf.r > 0.2 && h > 0.45) {
              vec3 lamp = inf.r > 0.8 ? vec3(0.55, 0.75, 1.15) : vec3(1.25, 0.74, 0.34);
              vec3 room = roomLight(p, vec3(sl, 1.0), h, lamp) * (0.5 + 0.8 * fract(h * 13.0));
              fEmis = mix(room, wc * lamp * 0.38 * (1.0 - step(0.98, w.a)), solid) * occ;
            }
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (fKind > 0.5) roughnessFactor = fRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (fKind > 0.5) normal = normalize((viewMatrix * vec4(fNw, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fEmis;');
  });
}

// ------------------------------------------------------------------ small tiling normal maps
/** Corrugated sheet: one rib per repeat, along x (vertical ribs) or y (roller shutters). */
export function ribNormal(alongY = false, steep = 0.75) {
  const N = 32;
  const [c, g] = alongY ? makeCanvas(4, N) : makeCanvas(N, 4);
  for (let i = 0; i < N; i++) {
    const t = i / N, s = t < 0.12 ? 0 : t < 0.3 ? steep : t < 0.62 ? 0 : t < 0.8 ? -steep : 0;
    const l = Math.hypot(s, 1);
    const a = Math.round((s / l) * 127 + 128), z = Math.round((1 / l) * 127 + 128);
    g.fillStyle = alongY ? `rgb(128,${a},${z})` : `rgb(${a},128,${z})`;
    if (alongY) g.fillRect(0, i, 4, 1); else g.fillRect(i, 0, 1, 4);
  }
  const t = canvasTexture(c, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** One floor tile with sunken joints. */
export function tileNormal() {
  const S = 128, e = 3;
  const [c, g] = makeCanvas(S, S);
  g.fillStyle = 'rgb(128,128,255)'; g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgb(60,128,215)'; g.fillRect(0, 0, e, S);
  g.fillStyle = 'rgb(196,128,215)'; g.fillRect(S - e, 0, e, S);
  g.fillStyle = 'rgb(128,196,215)'; g.fillRect(0, 0, S, e);
  g.fillStyle = 'rgb(128,60,215)'; g.fillRect(0, S - e, S, e);
  const t = canvasTexture(c, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// ------------------------------------------------------------------ guns
/** Edge wear, scratches and grain. Boxes carry a "wear" attribute: their rounded edges are where paint rubs off. */
export const WEAR_VERTEX = ['attribute float wear;\nvarying vec3 vOP, vON;\nvarying float vWear;\n', '#include <begin_vertex>\nvOP = position; vON = normal; vWear = wear;'];
export const WEAR_PARS = 'varying vec3 vOP, vON;\nvarying float vWear;\n' + NOISE3;
export const wearColor = (metal, amount = 1) => /* glsl */ `
  vec3 wN = abs(normalize(vON));
  float wGrain = wNoise(vOP * 1500.0), wPatch = wNoise(vOP * 130.0 + 5.0);
  float wEdge = vWear * smoothstep(0.03, 0.2, 1.0 - max(wN.x, max(wN.y, wN.z))) * smoothstep(0.28, 0.62, wPatch);
  float wScr = smoothstep(0.86, 0.93, wNoise(vOP * vec3(1500.0, 1300.0, 38.0) + 9.0)) * smoothstep(0.5, 0.75, wNoise(vOP * 60.0));
  float wear01 = clamp(wEdge * ${metal ? '0.6' : '0.4'} + wScr * ${metal ? '0.4' : '0.22'}, 0.0, 1.0) * ${amount.toFixed(2)};
  diffuseColor.rgb = mix(diffuseColor.rgb * (0.86 + 0.22 * wGrain), ${metal ? 'vec3(0.3, 0.31, 0.33)' : 'diffuseColor.rgb * 1.9 + 0.03'}, wear01);`;
export const wearRough = (metal) => `roughnessFactor = clamp(roughnessFactor + (wGrain - 0.5) * 0.16 + (wPatch - 0.5) * 0.14 ${metal ? '- wear01 * 0.12' : ''}, 0.05, 1.0);`;

export function patchWorn(mat) {
  const metal = mat.metalness > 0.5;
  return hook(mat, 'worn' + metal, (sh) => {
    sh.vertexShader = WEAR_VERTEX[0] + sh.vertexShader.replace('#include <begin_vertex>', WEAR_VERTEX[1]);
    sh.fragmentShader = WEAR_PARS + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + wearColor(metal))
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + wearRough(metal));
  });
}

// ------------------------------------------------------------------ skin and cloth of the first-person arms
const BUMP = /* glsl */ `
vec3 heightBump(vec3 pos, vec3 n, float h) {
  vec3 sx = dFdx(pos), sy = dFdy(pos), r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1);
  return normalize(abs(det) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
`;
export { BUMP, NOISE3 };

export function patchArm(mat, kind) {
  const skin = kind === 'skin';
  return hook(mat, 'arm' + kind, (sh) => {
    sh.vertexShader = 'varying vec3 vOP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    sh.fragmentShader = 'varying vec3 vOP;\n' + NOISE3 + BUMP + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (skin ? /* glsl */ `
        float aN = wNoise(vOP * 170.0), aF = wNoise(vOP * 900.0);
        float crease = smoothstep(0.55, 1.0, 1.0 - abs(fract(vOP.z * 160.0 + wNoise(vOP * 300.0) * 0.5) - 0.5) * 2.0) * smoothstep(-0.006, -0.0005, vOP.z);
        float aH = aF * 0.00012 - crease * 0.0004;
        diffuseColor.rgb *= mix(vec3(0.92, 0.74, 0.68), vec3(1.06, 1.02, 0.98), aN) * (0.88 + 0.16 * aF) * (1.0 - crease * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.06, 0.045), smoothstep(0.62, 0.85, wNoise(vOP * 80.0 + 4.0)) * 0.55); // dirt`
        : /* glsl */ `
        float aN = wNoise(vOP * 45.0), aF = wNoise(vOP * 700.0);
        vec3 aw = vOP * ${kind === 'knit' ? '1500.0' : '2100.0'};
        float weave = sin(aw.x + aw.y) * sin(aw.z - aw.y * 0.5) * smoothstep(1.6, 0.5, fwidth(aw.x) + fwidth(aw.y) + fwidth(aw.z));
        float aH = weave * 0.00012 + wNoise(vOP * 95.0) * 0.0016;
        diffuseColor.rgb *= (0.7 + 0.5 * aN) * (0.86 + 0.2 * weave) * (0.85 + 0.3 * aF);`))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = heightBump(-vViewPosition, normal, aH);')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (aN - 0.5) * ${skin ? '0.3' : '0.12'}, 0.2, 1.0);`);
  });
}
