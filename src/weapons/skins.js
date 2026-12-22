import * as THREE from 'three';
import { mistPatch } from '../gfx/mist.js';
import { WEAR_VERTEX, WEAR_PARS, wearColor, wearRough } from '../gfx/materials.js';

/**
 * Weapon skins: procedural paint jobs evaluated in the gun's own space (no UVs needed),
 * so camo blobs flow naturally across every part of the model.
 * mode 0 camo · 1 digital camo · 2 carbon weave · 3 luxury solid · 4 glowing veins · 5 damascus · 6 tiger stripes
 */
export const SKINS = {
  default: { name: 'Factory', price: 0, swatch: ['#2c2e33', '#1e2023'] },
  desert: { name: 'Desert Camo', price: 900, mode: 0, scale: 16, colors: [0xb09068, 0x8a6a48, 0xd4bc90, 0x5e4a34], swatch: ['#b09068', '#d4bc90', '#5e4a34'] },
  woodland: { name: 'Woodland', price: 900, mode: 0, scale: 18, colors: [0x4a5a32, 0x2a3420, 0x6e6040, 0x161812], swatch: ['#4a5a32', '#6e6040', '#161812'] },
  arctic: { name: 'Arctic Digital', price: 1500, mode: 1, scale: 14, colors: [0xd8dde2, 0x9aa4ae, 0x5e6a76, 0xf4f6f8], swatch: ['#d8dde2', '#9aa4ae', '#5e6a76'] },
  urban: { name: 'Urban Digital', price: 1500, mode: 1, scale: 14, colors: [0x5a5e64, 0x34383e, 0x8a8e94, 0x1c1e22], swatch: ['#5a5e64', '#8a8e94', '#1c1e22'] },
  tiger: { name: 'Bengal', price: 2200, mode: 6, scale: 30, colors: [0xd0701c, 0x141210, 0xe8a040, 0x141210], swatch: ['#d0701c', '#141210', '#e8a040'] },
  carbon: { name: 'Carbon Fiber', price: 2500, mode: 2, scale: 140, colors: [0x0c0d10, 0x2a2e36, 0, 0], metalOnly: false, rough: 0.28, swatch: ['#0c0d10', '#2a2e36'] },
  crimson: { name: 'Crimson Lacquer', price: 3000, mode: 3, scale: 60, colors: [0x7a0a10, 0x2a0306, 0, 0], rough: 0.2, metal: 0.35, swatch: ['#9a1018', '#2a0306'] },
  damascus: { name: 'Damascus Steel', price: 4000, mode: 5, scale: 70, colors: [0x5a5e66, 0x1e2024, 0, 0], rough: 0.3, metal: 0.95, swatch: ['#8a8e96', '#1e2024'] },
  gold: { name: 'Gilded', price: 7500, mode: 3, scale: 90, colors: [0xd4a838, 0x9a7020, 0, 0], rough: 0.18, metal: 1, swatch: ['#f0c850', '#9a7020'] },
  toxic: { name: 'Biohazard', price: 6000, mode: 4, scale: 9, colors: [0x101410, 0x1e2a1a, 0x60ff30, 0], glow: 1.3, swatch: ['#101410', '#60ff30'] },
  inferno: { name: 'Inferno', price: 8500, mode: 4, scale: 11, colors: [0x0c0a0a, 0x241410, 0xff5a10, 0], glow: 1.9, swatch: ['#0c0a0a', '#ff5a10'] },
  // prestige-only skins, unlocked per weapon
  ossuary: { name: 'Ossuary', prestige: 1, price: 0, mode: 5, scale: 60, colors: [0xe0d4b8, 0x6a5a44, 0, 0], rough: 0.45, metal: 0.1, swatch: ['#e0d4b8', '#6a5a44'] },
  voidglass: { name: 'Void Obsidian', prestige: 2, price: 0, mode: 4, scale: 10, colors: [0x060509, 0x161220, 0xa040ff, 0], glow: 1.7, swatch: ['#060509', '#a040ff'] },
  bloodline: { name: 'Bloodline', prestige: 3, price: 0, mode: 4, scale: 8, colors: [0x160303, 0x3a0606, 0xff1418, 0], glow: 1.8, swatch: ['#160303', '#ff1418'] },
  spectral: { name: 'Spectral', prestige: 4, price: 0, mode: 4, scale: 13, colors: [0x08141a, 0x12303a, 0x40e8ff, 0], glow: 2.1, swatch: ['#08141a', '#40e8ff'] },
  prismatic: { name: 'Prismatic', prestige: 5, price: 0, mode: 7, scale: 6, colors: [0x101014, 0, 0, 0], rough: 0.15, metal: 0.9, swatch: ['#ff4a6a', '#4affc8'] },
};
export const SKIN_ORDER = Object.keys(SKINS);

export const skinUniforms = { uSkinTime: { value: 0 } };

const GLSL_NOISE = /* glsl */ `
uniform float uSkinTime;
uniform vec3 uSc0, uSc1, uSc2, uSc3;
uniform float uSScale, uSGlow;
varying vec3 vSkinP;
float sh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float sn(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(sh(i), sh(i+vec3(1,0,0)), f.x), mix(sh(i+vec3(0,1,0)), sh(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(sh(i+vec3(0,0,1)), sh(i+vec3(1,0,1)), f.x), mix(sh(i+vec3(0,1,1)), sh(i+vec3(1,1,1)), f.x), f.y), f.z); }
float sfbm(vec3 p){ return sn(p) * 0.6 + sn(p * 2.03 + 7.1) * 0.28 + sn(p * 4.1 + 3.3) * 0.12; }
`;

function patternGLSL(mode) {
  switch (mode) {
    case 0:
    case 1:
      return `
        vec3 q = vSkinP * uSScale;
        ${mode === 1 ? 'q = floor(q * 5.0) / 5.0;' : ''}
        vec3 col = uSc0;
        if (sfbm(q) > 0.52) col = uSc1;
        if (sfbm(q * 1.35 + 11.0) > 0.57) col = uSc2;
        if (sfbm(q * 1.9 + 23.0) > 0.64) col = uSc3;
        diffuseColor.rgb = col;
        skinRough = 0.78; skinMetal = 0.12;`;
    case 2:
      return `
        vec3 q = vSkinP * uSScale;
        float a = floor(q.x + q.y), b = floor(q.z + q.y);
        float chk = mod(a + b, 2.0);
        float s = chk > 0.5 ? sin(fract(q.x + q.y) * 3.14159) : sin(fract(q.z + q.y) * 3.14159);
        diffuseColor.rgb = mix(uSc0, uSc1, s * 0.85);
        skinRough = 0.3; skinMetal = 0.4;`;
    case 3:
      return `
        vec3 q = vSkinP * uSScale;
        float n = sn(q * vec3(1.0, 1.0, 0.08)) * 0.6 + sn(q * 3.0) * 0.4;
        diffuseColor.rgb = mix(uSc1, uSc0, 0.55 + 0.45 * n);
        skinRough = -1.0; skinMetal = -1.0;`;
    case 4:
      return `
        vec3 q = vSkinP * uSScale;
        float n = sfbm(q + vec3(0.0, uSkinTime * 0.05, 0.0));
        float vein = 1.0 - abs(n * 2.0 - 1.0);
        vein = pow(clamp(vein, 0.0, 1.0), 12.0);
        float pulse = 0.65 + 0.35 * sin(uSkinTime * 2.4 + sn(q * 0.7) * 6.0);
        diffuseColor.rgb = mix(uSc0, uSc1, sn(q * 3.0));
        skinGlow = uSc2 * vein * pulse * uSGlow;
        skinRough = 0.55; skinMetal = 0.3;`;
    case 5:
      return `
        vec3 q = vSkinP * uSScale;
        float w = sin((q.x * 0.7 + q.z + q.y * 0.6) + sfbm(q * 0.18) * 14.0);
        diffuseColor.rgb = mix(uSc1, uSc0, smoothstep(-0.3, 0.3, w));
        skinRough = -1.0; skinMetal = -1.0;`;
    case 6:
      return `
        vec3 q = vSkinP * uSScale;
        float w = sin(q.z * 0.9 + q.y * 0.4 + sfbm(q * 0.25) * 7.0);
        float stripe = smoothstep(0.55, 0.75, w + (sn(q * 0.6) - 0.5) * 0.6);
        diffuseColor.rgb = mix(mix(uSc0, uSc2, sn(q * 0.4)), uSc1, stripe);
        skinRough = 0.6; skinMetal = 0.15;`;
    case 7:
      return `
        vec3 q = vSkinP * uSScale;
        float h = sfbm(q * 0.5) * 1.6 + dot(vSkinP, vec3(2.0, 1.2, 0.7)) + uSkinTime * 0.12;
        vec3 rb = 0.5 + 0.5 * cos(6.2832 * (h + vec3(0.0, 0.33, 0.67)));
        diffuseColor.rgb = mix(uSc0, rb, 0.85);
        skinGlow = rb * 0.12;
        skinRough = 0.15; skinMetal = 0.9;`;
  }
  return '';
}

/** Base materials a skin paints over. Everything else (gloves, glass, lenses, glow parts, brass...) is left alone. */
const PAINTABLE = ['metal', 'dark', 'polymer', 'tan', 'olive', 'wood', 'openTube', 'bowLimb'];
const cache = new Map();

function makeSkinMaterial(base, id) {
  const S = SKINS[id];
  const m = base.clone();
  m.map = null;
  m.color.setRGB(1, 1, 1);
  if (S.rough != null) m.roughness = S.rough;
  if (S.metal != null) m.metalness = S.metal;
  const isMetalPart = base.metalness > 0.5;
  const c = S.colors.map((x) => new THREE.Color(x));
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSkinTime = skinUniforms.uSkinTime;
    sh.uniforms.uSc0 = { value: c[0] };
    sh.uniforms.uSc1 = { value: c[1] };
    sh.uniforms.uSc2 = { value: c[2] };
    sh.uniforms.uSc3 = { value: c[3] };
    sh.uniforms.uSScale = { value: S.scale };
    sh.uniforms.uSGlow = { value: S.glow || 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 skinP;\nvarying vec3 vSkinP;\n' + WEAR_VERTEX[0])
      .replace('#include <begin_vertex>', WEAR_VERTEX[1] + '\nvSkinP = skinP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_NOISE + WEAR_PARS)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float skinRough = -1.0, skinMetal = -1.0; vec3 skinGlow = vec3(0.0);
        { ${patternGLSL(S.mode)} }
        ${isMetalPart && S.mode !== 3 && S.mode !== 5 ? 'diffuseColor.rgb *= 0.82;' : ''}
        ${wearColor(isMetalPart, 0.55)}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (skinRough >= 0.0) roughnessFactor = skinRough;\n' + wearRough(isMetalPart))
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nif (skinMetal >= 0.0) metalnessFactor = ${isMetalPart ? 'max(skinMetal, 0.35)' : 'skinMetal'};`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += skinGlow;');
    mistPatch(sh, m);
  };
  m.customProgramCacheKey = () => 'wskin:' + id + ':' + (isMetalPart ? 'm' : 'b');
  return m;
}

/** Repaint a freshly built gun group with a skin. Bakes a gun-space position attribute for the pattern. */
export function applySkin(group, id, baseMats) {
  if (!id || id === 'default' || !SKINS[id]) return;
  const roles = new Map(PAINTABLE.filter((k) => baseMats[k]).map((k) => [baseMats[k], k]));
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const mtx = new THREE.Matrix4();
  const v = new THREE.Vector3();
  group.traverse((o) => {
    if (!o.isMesh || !roles.has(o.material)) return;
    const key = id + ':' + roles.get(o.material);
    if (!cache.has(key)) cache.set(key, makeSkinMaterial(o.material, id));
    const pos = o.geometry.attributes.position;
    const arr = new Float32Array(pos.count * 3);
    mtx.multiplyMatrices(inv, o.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mtx);
      arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
    }
    o.geometry.setAttribute('skinP', new THREE.BufferAttribute(arr, 3));
    o.material = cache.get(key);
  });
}

/** CSS gradient for the shop swatch. */
export function skinSwatch(id) {
  const s = SKINS[id].swatch;
  if (SKINS[id].mode === 1) return `repeating-conic-gradient(${s[0]} 0 25%, ${s[1]} 0 50%) 0 0/8px 8px, ${s[2]}`;
  if (SKINS[id].mode === 0 || SKINS[id].mode === 6) return `radial-gradient(circle at 30% 30%, ${s[1]} 0 22%, transparent 23%), radial-gradient(circle at 70% 65%, ${s[2]} 0 20%, transparent 21%), ${s[0]}`;
  if (SKINS[id].mode === 7) return 'linear-gradient(135deg, #ff4a6a, #ffd04a, #4affc8, #4a8aff, #c04aff)';
  if (SKINS[id].mode === 4) return `radial-gradient(circle at 50% 50%, ${s[1]} 0 8%, transparent 30%), linear-gradient(135deg, ${s[0]} 40%, ${s[1]}55 50%, ${s[0]} 60%)`;
  return `linear-gradient(135deg, ${s[0]}, ${s[1]})`;
}
