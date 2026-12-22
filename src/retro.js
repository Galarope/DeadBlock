// Graphics styles.
//  Retro: full resolution. What makes it retro is what old engines did: textures sampled on a
//  coarse texel grid (chunky pixel art), light that falls off in hard steps (light levels),
//  slightly reduced colours with a fine ordered dither, and wobbly vertices on the gun and zombies.
//  Cartoon: cel-shaded lighting (light falls off in hard bands, hard highlights) and inked outlines.
import * as THREE from 'three';
import { mistUniforms, MIST_PARS_VERTEX, MIST_VERTEX, MIST_PARS_FRAGMENT, mistFragment } from './gfx/mist.js';

export const RETRO_STYLES = {
  off: null,
  ps1: { texel: 4, band: 3, levels: 40, dither: 0.7, pix: 1, snap: true },
  crt: { texel: 4, band: 3, levels: 40, dither: 0.7, pix: 1, snap: true, crt: true },
  dither: { texel: 4, band: 2.5, levels: 10, dither: 1, pix: 2, chroma: true },
  toon: { toon: true },
};
RETRO_STYLES['8bit'] = RETRO_STYLES.dither; // old saved setting

/** Shared uniforms injected into every material. */
export const retroSnap = { value: new THREE.Vector2(0, 0) }; // half the render size, 0 = off
/** 1 while the viewmodel is drawn: snap everything. Otherwise only skinned meshes (zombies) wobble;
 * snapping the static world breaks the depth order of thin layered ground (road over pavement, decals). */
export const retroAll = { value: 0 };
export const retroTex = { value: 0 }; // texel block size, 0 = off
export const toonOn = { value: 0 };
export const lightBand = { value: 0 }; // retro light levels per doubling of brightness, 0 = off

const TEX_CHUNKS = ['map_fragment', 'emissivemap_fragment', 'normal_fragment_maps', 'roughnessmap_fragment', 'metalnessmap_fragment'];

const FRAG_HEAD = /* glsl */ `
uniform float uRetroTex, uToon, uBand;
vec4 retroSample(sampler2D t, vec2 uv) {
  // cartoon: sample a blurrier mip so surfaces read as flat colours
  if (uToon > 0.5) return texture(t, uv, 3.2);
  if (uRetroTex <= 0.0) return texture2D(t, uv);
  vec2 s = max(vec2(textureSize(t, 0)) / uRetroTex, vec2(8.0));
  return textureGrad(t, (floor(uv * s) + 0.5) / s, dFdx(uv), dFdy(uv));
}
float toonBand(float x) {
  // light intensity snaps to steps (each ~1.8x brighter), with a thin soft edge against aliasing
  float lv = log2(max(x, 1e-4)) * 0.9;
  float f = fract(lv);
  return exp2((floor(lv) + smoothstep(0.38, 0.62, f)) / 0.9);
}
float retroBand(float x) {
  // hard light levels, like the light tables of old software renderers
  return exp2(floor(log2(max(x, 1e-4)) * uBand + 0.5) / uBand);
}
`;

const TOON_LIGHT = /* glsl */ `
if (uToon > 0.5 || uBand > 0.0) {
  float alb = max(dot(material.diffuseColor, vec3(0.3333)), 0.004);
  // band the whole diffuse light (at night most of it is ambient)
  float dl = dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.3333)) / alb;
  float k = (uToon > 0.5 ? toonBand(dl) : retroBand(dl)) / max(dl, 1e-5);
  reflectedLight.directDiffuse *= k;
  reflectedLight.indirectDiffuse *= k;
  float sl = dot(reflectedLight.directSpecular, vec3(0.3333));
  if (uToon > 0.5) {
    // soft-banded highlights: a hard threshold made them pop on and off as the view moved
    reflectedLight.directSpecular *= toonBand(sl) * 0.5 / max(sl, 1e-4);
    reflectedLight.indirectSpecular *= 0.35;
  } else {
    reflectedLight.directSpecular *= 0.6;
    reflectedLight.indirectSpecular *= 0.5;
  }
}
`;

/** Inject the style hooks into a built-in material's shader (call from custom onBeforeCompile too). */
export function retroPatch(sh, mat) {
  if (mat && (mat.isMeshDepthMaterial || mat.isMeshDistanceMaterial)) return;
  const vs = sh.vertexShader, fs = sh.fragmentShader;
  if (vs.includes('#include <project_vertex>') && vs.includes('#include <common>')) {
    sh.uniforms.uRetroSnap = retroSnap;
    sh.uniforms.uRetroAll = retroAll;
    sh.vertexShader = vs
      .replace('#include <common>', '#include <common>\nuniform vec2 uRetroSnap;\nuniform float uRetroAll;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_SKINNING
        float retroOn = 1.0;
      #else
        float retroOn = uRetroAll;
      #endif
      if (uRetroSnap.x > 0.0 && retroOn > 0.5 && gl_Position.w > 0.0) {
        gl_Position.xy = floor(gl_Position.xy / gl_Position.w * uRetroSnap + 0.5) / uRetroSnap * gl_Position.w;
      }`);
  }
  if (fs.includes('#include <common>')) {
    let f = fs.replace('#include <common>', '#include <common>\n' + FRAG_HEAD);
    for (const k of TEX_CHUNKS) {
      if (!f.includes(`#include <${k}>`)) continue;
      f = f.replace(`#include <${k}>`, THREE.ShaderChunk[k].replace(/texture2D\(\s*(\w+)\s*,\s*(v\w*Uv)\s*\)/g, 'retroSample($1, $2)'));
    }
    if (f.includes('#include <lights_fragment_end>')) f = f.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + TOON_LIGHT);
    sh.fragmentShader = f;
    sh.uniforms.uRetroTex = retroTex;
    sh.uniforms.uToon = toonOn;
    sh.uniforms.uBand = lightBand;
  }
  // height fog (ground mist) on everything that takes fog
  if (sh.vertexShader.includes('#include <fog_vertex>') && sh.fragmentShader.includes('#include <fog_fragment>')) {
    sh.vertexShader = sh.vertexShader.replace('#include <fog_pars_vertex>', MIST_PARS_VERTEX).replace('#include <fog_vertex>', MIST_VERTEX);
    sh.fragmentShader = sh.fragmentShader.replace('#include <fog_pars_fragment>', MIST_PARS_FRAGMENT).replace('#include <fog_fragment>', mistFragment(mat && mat.blending === THREE.AdditiveBlending));
    Object.assign(sh.uniforms, mistUniforms);
  }
}

// every material that keeps the default hook gets the patch
THREE.Material.prototype.onBeforeCompile = function (sh) { retroPatch(sh, this); };
const baseKey = THREE.Material.prototype.customProgramCacheKey;
THREE.Material.prototype.customProgramCacheKey = function () { return baseKey.call(this) + (this.blending === THREE.AdditiveBlending ? '+add' : ''); };

/** Final pass for the retro styles: upscale the half-res frame, cut colours with dithering, optional CRT. */
export const RetroShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(640, 360) },
    uLevels: { value: 32 },
    uDither: { value: 1 },
    uCrt: { value: 0 },
    uTime: { value: 0 },
    uChroma: { value: 0 },
    uPix: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uLevels, uDither, uCrt, uTime, uChroma, uPix;
    varying vec2 vUv;
    float bayer(vec2 p) {
      int i = int(mod(p.y, 4.0)) * 4 + int(mod(p.x, 4.0));
      float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
      return (m[i] + 0.5) / 16.0 - 0.5;
    }
    void main() {
      vec2 uv = vUv;
      if (uCrt > 0.5) {
        vec2 cc = uv * 2.0 - 1.0;
        cc *= 1.0 + vec2(0.045, 0.06) * dot(cc.yx, cc.yx) * 0.5;
        uv = cc * 0.5 + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
      }
      vec2 px = floor(uv * uRes);
      vec3 c = texture2D(tDiffuse, (px + 0.5) / uRes).rgb;
      px = floor(px / uPix); // dither cell size
      float steps = uLevels - 1.0;
      if (uChroma > 0.5) {
        // limited palette: dithered brightness ramp, flat colour bands (YCoCg)
        c = pow(c, vec3(0.9)) * 1.05;
        float y = dot(c, vec3(0.25, 0.5, 0.25));
        vec2 ch = vec2(0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b) * 1.35;
        y = floor(clamp(y + bayer(px) * uDither / steps, 0.0, 1.0) * steps + 0.5) / steps;
        ch = floor(ch * 14.0 + 0.5) / 14.0;
        c = clamp(vec3(y + ch.x - ch.y, y + ch.y, y - ch.x - ch.y), 0.0, 1.0);
      } else {
        c = clamp(c + bayer(px) * uDither / steps, 0.0, 1.0);
        c = floor(c * steps + 0.5) / steps;
      }
      if (uCrt > 0.5) {
        // fine scanlines (every 3 screen pixels), phosphor mask, rounded dark corners
        c *= 0.8 + 0.2 * sin(gl_FragCoord.y * 2.0944);
        float mx = mod(gl_FragCoord.x, 3.0);
        c *= vec3(mx < 1.0 ? 1.0 : 0.85, mx >= 1.0 && mx < 2.0 ? 1.0 : 0.85, mx >= 2.0 ? 1.0 : 0.85);
        c *= 1.25;
        vec2 e = uv * (1.0 - uv.yx);
        c *= clamp(pow(e.x * e.y * 18.0, 0.3), 0.0, 1.0);
        c *= 0.985 + 0.015 * sin(uTime * 60.0);
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
};

/** Cartoon ink: outlines from the depth buffer. 1/z is linear across a flat surface on screen, so its
 * second difference is ~0 on planes and spikes on silhouettes and creases. */
export const OutlineShader = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uNear: { value: 0.08 },
    uFar: { value: 1200 },
    uStrength: { value: 1 },
    uFade: { value: 70 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse, tDepth;
    uniform vec2 uTexel;
    uniform float uNear, uFar, uStrength, uFade;
    varying vec2 vUv;
    float invZ(vec2 uv) {
      float d = texture2D(tDepth, uv).x;
      // perspective depth -> 1 / view distance
      return (uFar - d * (uFar - uNear)) / (uNear * uFar);
    }
    void main() {
      vec4 col = texture2D(tDiffuse, vUv);
      float c = invZ(vUv);
      float l = invZ(vUv - vec2(uTexel.x, 0.0)), r = invZ(vUv + vec2(uTexel.x, 0.0));
      float u = invZ(vUv + vec2(0.0, uTexel.y)), d = invZ(vUv - vec2(0.0, uTexel.y));
      float lap = (abs(l + r - 2.0 * c) + abs(u + d - 2.0 * c)) / c;
      // silhouettes: also catch the far side of a step
      float st = max(max(l, r), max(u, d)) / c;
      float e = smoothstep(0.035, 0.09, lap) + smoothstep(1.25, 1.6, st);
      float dist = 1.0 / c;
      e = clamp(e, 0.0, 1.0) * uStrength * (1.0 - smoothstep(uFade * 0.6, uFade, dist));
      col.rgb = mix(col.rgb, col.rgb * 0.08, e);
      gl_FragColor = col;
    }`,
};
