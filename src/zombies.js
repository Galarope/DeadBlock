import * as THREE from 'three';
import { BUMP } from './gfx/materials.js';
import { mistPatch } from './gfx/mist.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { rand, pick, clamp, damp, raySphere, rayCapsule, radialTexture } from './util.js';
import { lifeAdd } from './progress.js';
import { lodLevel, setLod } from './gfx/lod.js';

const GLOB_G = 12;

// Rigged characters from the three.js (Soldier) and Babylon.js (Xbot, HVGirl) asset libraries,
// re-skinned and posed procedurally to look like zombies.
const MODEL_ANIMS = {
  xbot: { walk: 'walk', run: 'run', walkSpeed: 1.25, runSpeed: 3.7 },
  girl: { walk: 'Walking', run: 'Walking', walkSpeed: 1.15, runSpeed: 1.15 },
  soldier: { walk: 'Walk', run: 'Run', walkSpeed: 1.35, runSpeed: 4.4 },
};

export const ZTYPES = {
  walker: { name: 'Walker', models: ['xbot'], hp: 100, speed: [1.0, 1.65], dmg: 12, height: [1.68, 1.92], anim: 'walk', reward: 60, range: 1.35, arms: 1, pitch: 1, eye: 0xffb030 },
  runner: { name: 'Runner', models: ['xbot'], hp: 70, speed: [4.1, 5.0], dmg: 9, height: [1.65, 1.8], anim: 'run', reward: 80, range: 1.35, arms: 0.3, pitch: 1.25, eye: 0xff2020 },
  brute: { name: 'Brute', models: ['soldier'], hp: 520, speed: [1.35, 1.55], rage: 3.8, dmg: 30, height: [2.25, 2.4], anim: 'walk', reward: 250, range: 1.95, arms: 1, pitch: 0.7, noFlinch: true, eye: 0xff2010 },
  bloater: { name: 'Bloater', models: ['xbot'], hp: 180, speed: [1.0, 1.25], dmg: 15, height: [1.85, 1.95], widen: 1.55, anim: 'walk', reward: 120, range: 1.45, arms: 1, pitch: 0.85, explodes: true, eye: 0x9cff30 },
  ghoul: { name: 'Ghoul', models: ['xbot'], hp: 60, speed: [3.3, 3.9], dmg: 8, height: [1.6, 1.72], anim: 'run', reward: 90, range: 1.3, arms: 0.7, pitch: 1.5, eye: 0xd8f4ff, hunch: true, lunge: true, agile: true },
  spitter: { name: 'Spitter', models: ['xbot'], hp: 110, speed: [1.35, 1.65], dmg: 9, height: [1.72, 1.86], anim: 'walk', reward: 140, range: 1.35, arms: 0.7, pitch: 1.1, eye: 0xc8ff20, spit: true, keep: 13 },
  screamer: { name: 'Screamer', models: ['girl'], hp: 95, speed: [1.6, 1.9], dmg: 8, height: [1.72, 1.8], anim: 'walk', reward: 160, range: 1.35, arms: 0.5, pitch: 1.6, eye: 0xd040ff, scream: true, keep: 11 },
  boss: { name: 'Abomination', models: ['soldier'], hp: 4200, speed: [1.75, 1.75], rage: 3.7, dmg: 45, height: [3.6, 3.6], anim: 'walk', reward: 1500, range: 2.9, arms: 1, pitch: 0.5, noFlinch: true, boss: true, eye: 0xff0000 },
  butcher: { name: 'The Butcher', models: ['xbot'], hp: 3600, speed: [2.0, 2.0], rage: 3.2, dmg: 40, height: [3.2, 3.2], widen: 1.25, anim: 'walk', reward: 1600, range: 2.6, arms: 1, pitch: 0.55, noFlinch: true, boss: true, eye: 0xff3010, charge: true },
  queen: { name: 'Hive Queen', models: ['girl'], hp: 3300, speed: [1.55, 1.55], dmg: 34, height: [3.5, 3.5], anim: 'walk', reward: 1700, range: 2.7, arms: 1, pitch: 0.75, noFlinch: true, boss: true, eye: 0xd040ff, summon: true, keep: 10 },
  titan: { name: 'Plague Titan', models: ['xbot'], hp: 5200, speed: [1.25, 1.25], dmg: 50, height: [3.8, 3.8], widen: 1.7, anim: 'walk', reward: 1900, range: 3.0, arms: 1, pitch: 0.45, noFlinch: true, boss: true, explodes: true, eye: 0x9cff30, aura: true },
};
export const BOSS_TYPES = ['boss', 'butcher', 'queen', 'titan'];

const BONES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
// limb -> [bone cut at the shoulder/hip, bone cut at the elbow/knee]
const LIMBS = { armL: ['LeftArm', 'LeftForeArm'], armR: ['RightArm', 'RightForeArm'], legL: ['LeftUpLeg', 'LeftLeg'], legR: ['RightUpLeg', 'RightLeg'] };
const GAITS = ['normal', 'normal', 'limp', 'lurch', 'shamble'];
const ARM_STYLES = ['reach', 'reach', 'one', 'hang'];
const DEATHS = ['fall', 'fall', 'crumple', 'spin'];
const POOL_MAX = 12;
const RESET_BONES = ['Head', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm', 'LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg'];
const VAULT_T = 0.8, HIT_T = 0.3;
const KINDS = ['swipe', 'grab', 'slash', 'bite'];

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = new THREE.Vector3(), _cur = new THREE.Vector3();
const _q = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _fwd = new THREE.Vector3(), _side = new THREE.Vector3(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _sph = new THREE.Sphere();
const _eul = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

/** Rotate a bone so the direction to its child points along `target` (world space). */
function aimBone(bone, child, target, w) {
  _a.setFromMatrixPosition(bone.matrixWorld);
  _b.setFromMatrixPosition(child.matrixWorld);
  _cur.subVectors(_b, _a);
  if (_cur.lengthSq() < 1e-10) return;
  _cur.normalize();
  _q.setFromUnitVectors(_cur, target);
  bone.matrixWorld.decompose(_a, _wq, _s);
  _wq.premultiply(_q);
  bone.parent.matrixWorld.decompose(_a, _pq, _s);
  _pq.invert().multiply(_wq);
  bone.quaternion.slerp(_pq, w);
  bone.updateMatrixWorld(true);
}

/** Apply a world-space rotation to a bone. */
function rotateBoneWorld(bone, axis, angle) {
  _q.setFromAxisAngle(axis, angle);
  bone.matrixWorld.decompose(_a, _wq, _s);
  _wq.premultiply(_q);
  bone.parent.matrixWorld.decompose(_a, _pq, _s);
  bone.quaternion.copy(_pq.invert().multiply(_wq));
  bone.updateMatrixWorld(true);
}

function prepTemplate(gltf) {
  const scene = gltf.scene;
  scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = false;
    }
  });
  scene.updateMatrixWorld(true);
  // proper culling: a generous rest-pose sphere (copied by every clone) instead of frustumCulled = false
  scene.traverse((o) => {
    if (o.isSkinnedMesh) {
      o.computeBoundingSphere();
      o.boundingSphere.radius *= 1.45;
      o.frustumCulled = true;
    } else if (o.isMesh) o.frustumCulled = false;
  });
  const find = (n) => scene.getObjectByName('mixamorig' + n);
  const height = find('HeadTop_End').getWorldPosition(new THREE.Vector3()).y;
  const right = find('RightUpLeg').getWorldPosition(new THREE.Vector3()).sub(find('LeftUpLeg').getWorldPosition(new THREE.Vector3()));
  right.y = 0;
  right.normalize();
  const fwd = new THREE.Vector3().crossVectors(UP, right);
  const yawFix = -Math.atan2(fwd.x, fwd.z);
  const clips = {};
  for (const clip of gltf.animations) {
    for (const tr of clip.tracks) {
      if (tr.name.endsWith('Hips.position')) {
        const v = tr.values;
        const x0 = v[0], z0 = v[2];
        for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
      }
    }
    clips[clip.name] = clip;
  }
  return { scene, clips, height, yawFix };
}

// ------------------------------------------------------------------ procedural zombie skin
// Body-space coordinates (from the bind pose) drive rot, veins, bruises, blood, torn clothes and a face.
const bindCache = new Map();
function bindFrame(mesh, key) {
  if (bindCache.has(key)) return bindCache.get(key);
  const sk = mesh.skeleton;
  const at = (n) => {
    const i = sk.bones.findIndex((b) => b.name === 'mixamorig' + n);
    if (i < 0) return null;
    return new THREE.Vector3().applyMatrix4(new THREE.Matrix4().copy(sk.boneInverses[i]).invert()).applyMatrix4(mesh.bindMatrixInverse);
  };
  const hips = at('Hips'), lf = at('LeftFoot'), rf = at('RightFoot');
  let top = at('HeadTop_End');
  if (!top) { const head = at('Head'), neck = at('Neck'); top = head.clone().add(head.clone().sub(neck).multiplyScalar(1.9)); }
  const la = at('LeftArm'), ra = at('RightArm'), toe = at('LeftToeBase');
  const base = lf.clone().add(rf).multiplyScalar(0.5);
  const up = top.clone().sub(base).normalize();
  const H = top.clone().sub(base).dot(up) * 1.05;
  base.addScaledVector(up, -0.05 * H);
  const side = la.clone().sub(ra);
  side.addScaledVector(up, -side.dot(up)).normalize();
  const fwd = new THREE.Vector3().crossVectors(side, up).normalize();
  if (toe && toe.clone().sub(lf).dot(fwd) < 0) fwd.negate();
  void hips;
  const r = { base, up, side, fwd, invH: 1 / H };
  bindCache.set(key, r);
  return r;
}

const SKIN_GLSL = `
uniform vec3 uBase; uniform vec3 uUp; uniform vec3 uSide; uniform vec3 uFwd; uniform float uInvH;
uniform float uSeed; uniform vec3 uShirt; uniform vec3 uPants; uniform vec2 uCloth;
uniform float uRot; uniform float uBlood; uniform float uFace; uniform float uBloat;
varying vec3 vB;
float zhash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float znoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(zhash(i), zhash(i + vec3(1,0,0)), f.x), mix(zhash(i + vec3(0,1,0)), zhash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(zhash(i + vec3(0,0,1)), zhash(i + vec3(1,0,1)), f.x), mix(zhash(i + vec3(0,1,1)), zhash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

const SKIN_FRAG = `
  vec3 bp = vB;
  float n1 = znoise(bp * 9.0 + uSeed);
  float n2 = znoise(bp * 23.0 - uSeed * 1.7);
  float n3 = znoise(bp * 4.0 + uSeed * 0.37);
  float fine = znoise(bp * 70.0 + uSeed);
  vec3 col = diffuseColor.rgb;
  // rotting skin: mottled patches, bruises, dark veins, grime
  float rotP = smoothstep(0.52, 0.74, n3 * 0.6 + n1 * 0.4);
  col = mix(col, col * vec3(0.55, 0.5, 0.36), rotP * 0.85 * uRot);
  float bruise = smoothstep(0.66, 0.82, znoise(bp * 7.0 + 31.0 + uSeed));
  col = mix(col, vec3(0.2, 0.1, 0.14), bruise * 0.5 * uRot);
  float vein = 1.0 - smoothstep(0.0, 0.03, abs(znoise(bp * 15.0 + 7.0) - 0.5));
  col = mix(col, vec3(0.12, 0.05, 0.1), vein * 0.5 * uRot);
  col *= 0.78 + 0.34 * fine;
  if (uBloat > 0.5) {
    float pus = smoothstep(0.7, 0.76, znoise(bp * 34.0 + uSeed));
    col = mix(col, vec3(0.75, 0.68, 0.18), pus * 0.85);
  }
  // torn clothes painted on the body
  float ax = abs(bp.x);
  float shirtM = uCloth.x * step(0.46 + 0.03 * n2, bp.y) * step(bp.y, 0.83) * (1.0 - smoothstep(0.17, 0.19, ax + n1 * 0.05));
  float pantsM = uCloth.y * step(bp.y, 0.5 + 0.015 * n2) * step(0.1 + 0.09 * n1, bp.y);
  float tearN = n2 * 0.6 + n1 * 0.4;
  float tear = smoothstep(0.66, 0.69, tearN);
  float cloth = max(shirtM, pantsM) * (1.0 - tear);
  vec3 clothCol = mix(uPants, uShirt, shirtM);
  clothCol *= 0.6 + 0.55 * znoise(bp * vec3(110.0, 170.0, 110.0));
  clothCol *= mix(0.5, 1.0, smoothstep(0.0, 0.4, bp.y));
  col = mix(col, clothCol, cloth);
  col = mix(col, vec3(0.045, 0.04, 0.035), step(bp.y, 0.05) * uCloth.y);
  // blood: splatters (more on the chest and around the mouth), soaked edges around tears
  float bl = smoothstep(0.69, 0.75, znoise(bp * 16.0 + 50.0 + uSeed) * 0.7 + n3 * 0.3 + (bp.z > 0.0 ? 0.04 : 0.0) + smoothstep(0.72, 0.9, bp.y) * 0.05);
  bl = max(bl, (smoothstep(0.62, 0.66, tearN) - tear) * max(shirtM, pantsM) * 0.8);
  float blood = clamp(bl * uBlood, 0.0, 1.0);
  col = mix(col, mix(vec3(0.22, 0.012, 0.008), vec3(0.09, 0.0, 0.0), fine), blood);
  // scalp: patchy, matted hair with a few bare wounds
  if (uFace > 0.5 && bp.y > 0.925) {
    float back = 1.0 - smoothstep(0.02, 0.06, bp.z - (bp.y - 0.925) * 1.6);
    float patchy = smoothstep(0.38, 0.46, n1 * 0.55 + n2 * 0.45);
    float strands = 0.55 + 0.6 * znoise(vec3(bp.x * 260.0, bp.y * 60.0, bp.z * 260.0));
    col = mix(col, uPants * 0.35 * strands, back * patchy);
    float wound = smoothstep(0.72, 0.76, znoise(bp * 40.0 + uSeed * 3.0)) * back;
    col = mix(col, vec3(0.25, 0.02, 0.02), wound);
  }
  // face: sunken eye sockets and a torn, bloody mouth
  if (uFace > 0.5 && bp.y > 0.86 && bp.z > 0.015) {
    float sock = 1.0 - smoothstep(0.013, 0.026, length(vec2(ax - 0.026, (bp.y - 0.933) * 1.25)));
    col = mix(col, vec3(0.03, 0.008, 0.008), sock * 0.92);
    float mouth = 1.0 - smoothstep(0.01, 0.018, length(vec2(bp.x * 0.75, (bp.y - 0.897) * 2.0)) + (n2 - 0.5) * 0.01);
    col = mix(col, vec3(0.06, 0.0, 0.0), mouth);
    float drip = (1.0 - smoothstep(0.004, 0.012, abs(bp.x - 0.01 * sin(bp.y * 90.0)) )) * step(0.86, bp.y) * step(bp.y, 0.9);
    col = mix(col, vec3(0.2, 0.01, 0.01), drip * 0.8);
  }
  // relief: folds and weave on the clothes, swollen veins and pits on the skin, wet clots of blood
  float fold = znoise(vec3(bp.x * 34.0, bp.y * 13.0 + n1 * 3.0, bp.z * 34.0));
  float relief = mix((n2 * 0.9 - rotP * 0.5) * uRot, fold * 1.9 + znoise(bp * vec3(110.0, 170.0, 110.0)) * 0.22 + 0.9, cloth) * 0.0021 + blood * 0.0008 * (0.6 + n2);
  relief *= smoothstep(9.0, 3.0, length(vViewPosition)); // finer than a pixel further away
  diffuseColor.rgb = col;
`;

function applyZombieSkin(mat, fr, p) {
  const U = {
    uBase: { value: fr.base }, uUp: { value: fr.up }, uSide: { value: fr.side }, uFwd: { value: fr.fwd }, uInvH: { value: fr.invH },
    uSeed: { value: p.seed }, uShirt: { value: new THREE.Color(p.shirt) }, uPants: { value: new THREE.Color(p.pants) },
    uCloth: { value: new THREE.Vector2(p.cloth[0], p.cloth[1]) }, uRot: { value: p.rot }, uBlood: { value: p.blood },
    uFace: { value: p.face ? 1 : 0 }, uBloat: { value: p.bloat ? 1 : 0 },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = SKIN_GLSL + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { vec3 d = position - uBase; vB = vec3(dot(d, uSide), dot(d, uUp), dot(d, uFwd)) * uInvH; }`);
    sh.fragmentShader = SKIN_GLSL + BUMP + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + SKIN_FRAG)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(mix(max(roughnessFactor, 0.62), 0.95, cloth), 0.22, blood);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = heightBump(-vViewPosition, normal, relief);');
    mistPatch(sh, mat);
  };
  mat.customProgramCacheKey = () => 'zombieSkin';
  mat.userData.U = U;
}

const SHIRTS = [0x8a8470, 0x6a2a22, 0x2c3a52, 0x4a4a48, 0x3e4a32, 0x6a5a3a, 0x4a2e2a, 0x7a7468, 0x24262c];
const PANTS = [0x283246, 0x4e4632, 0x222224, 0x3a3026, 0x34383e];

function tintMaterials(model, typeKey, modelKey) {
  // body frame from the skinned mesh with the fullest skeleton (all meshes of a model share the bind space)
  let ref = null;
  model.traverse((o) => { if (o.isSkinnedMesh && (!ref || o.skeleton.bones.length > ref.skeleton.bones.length)) ref = o; });
  const frame = ref ? bindFrame(ref, modelKey) : null;
  const skin = {
    seed: rand(0, 100),
    shirt: pick(SHIRTS), pants: pick(PANTS),
    cloth: modelKey === 'xbot' ? [['walker', 'spitter'].includes(typeKey) ? 1 : 0, ['bloater', 'titan'].includes(typeKey) ? 0 : 1] : [0, 0],
    rot: modelKey === 'xbot' ? ({ bloater: 1.3, titan: 1.45, ghoul: 1.2 }[typeKey] ?? 1) : modelKey === 'girl' ? (typeKey === 'screamer' ? 0.9 : 0.6) : 0.45,
    blood: { runner: 1.35, butcher: 1.7, ghoul: 1.2 }[typeKey] ?? 1,
    face: modelKey === 'xbot',
    bloat: typeKey === 'bloater' || typeKey === 'titan',
  };
  const mats = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    const src = Array.isArray(o.material) ? o.material : [o.material];
    const cloned = src.map((m) => {
      const c = m.clone();
      const n = (m.name || '').toLowerCase();
      c.roughness = Math.max(0.6, c.roughness ?? 0.7);
      c.metalness = Math.min(0.2, c.metalness ?? 0);
      if (modelKey === 'xbot') {
        // body and joints share one skin colour so the painted clothes and wounds run across both
        const col = skin.col ??= { walker: pick([0x7a8a62, 0x8a8a6a, 0x6e7a5e, 0x8a7a66]), runner: 0x8a5a4e, bloater: 0x7a9a4a, ghoul: 0xa6a8a2, spitter: 0x8c9a40, butcher: 0x9a5a4a, titan: 0x6e8a3e }[typeKey] ?? 0x7a8a62;
        c.color.setHex(col);
        if (typeKey === 'bloater' || typeKey === 'titan') { c.emissive.setHex(0x0c1a00); c.emissiveIntensity = 1; }
        if (typeKey === 'spitter') { c.emissive.setHex(0x101800); c.emissiveIntensity = 1; }
        c.roughness = 0.85;
        c.metalness = 0;
      } else if (modelKey === 'girl') {
        if (n === 'skin') c.color.setHex({ spitter: 0x9aa850, screamer: 0xc4c4d0, queen: 0x8a6a9a }[typeKey] ?? 0x8fa878);
        else if (n.includes('shirt')) c.color.setHex(typeKey === 'queen' ? 0x2a1238 : typeKey === 'screamer' ? 0x6a6a72 : pick([0x5a2a24, 0x3a3a4a, 0x4a3a2a]));
        else if (n === 'short') c.color.setHex(typeKey === 'queen' ? 0x1a0a22 : 0x2a2a30);
        else if (n === 'hair') c.color.setHex(typeKey === 'screamer' ? 0xc8c8c0 : typeKey === 'queen' ? 0x1a0a20 : 0x22190f);
        else if (n.includes('iris') || n === 'pupil') { c.color.setHex(0x000000); }
        else if (n === 'white') c.color.setHex(0xd8d0a0);
        else c.color.multiplyScalar(0.6);
      } else if (modelKey === 'soldier') {
        if (n.includes('visor')) {
          c.color.setHex(0x200000);
          c.emissive.setHex(0xff2010);
          c.emissiveIntensity = typeKey === 'boss' ? 4 : 2.2;
        } else c.color.multiply(new THREE.Color(typeKey === 'boss' ? 0xa04838 : 0x8a9a78));
      }
      if (modelKey === 'girl' && typeKey === 'queen' && n === 'skin') { c.emissive.setHex(0x1a0420); c.emissiveIntensity = 1; }
      if (o.isSkinnedMesh && frame) applyZombieSkin(c, frame, skin);
      c.userData.baseEmissive = c.emissive.clone();
      c.userData.baseEI = c.userData.baseEI0 = c.emissiveIntensity;
      mats.push(c);
      return c;
    });
    o.material = Array.isArray(o.material) ? cloned : cloned[0];
  });
  return mats;
}

let eyeGeo = null;
const eyeMats = {};
function eyeMaterial(color) {
  if (!eyeMats[color]) eyeMats[color] = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(4), toneMapped: false });
  return eyeMats[color];
}

export class ZombieManager {
  constructor(game, assets) {
    this.game = game;
    this.scene = game.scene;
    this.tpl = {
      xbot: prepTemplate(assets.models.xbot),
      girl: prepTemplate(assets.models.girl),
      soldier: prepTemplate(assets.models.soldier),
    };
    this.alive = [];
    this.dying = [];
    this.byNid = new Map(); // co-op: network id -> zombie (alive or dying)
    this.nidSeq = 0;
    this.puppet = false; // co-op client: zombies only mirror the host's snapshots
    this.groanT = 1;
    this.speedMul = 1;
    eyeGeo = new THREE.SphereGeometry(1, 8, 6);
    this.globs = [];
    this.puddles = [];
    this.fx = [];
    this.globGeo = new THREE.SphereGeometry(0.13, 10, 8);
    this.globMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 3.2, 0.3), toneMapped: false });
    this.puddleTex = radialTexture(128, [[0, 1], [0.45, 0.85], [0.7, 0.4], [1, 0]]);
    this.ringGeo = new THREE.RingGeometry(0.94, 1, 64).rotateX(-Math.PI / 2);
    // pooling, culling and level of detail
    this.pool = new Map();
    this.frame = 0;
    this.frustum = new THREE.Frustum();
    this._pm = new THREE.Matrix4();
    // dismemberment
    this.gibs = [];
    this.gibMats = new Map();
    this.stumpGeo = new THREE.SphereGeometry(1, 10, 8);
    this.stumpMat = new THREE.MeshStandardMaterial({ color: 0x4a0606, roughness: 0.35, emissive: 0x120000 });
    this.fleshMat = new THREE.MeshStandardMaterial({ color: 0x6a0a08, roughness: 0.4 });
  }

  get count() {
    return this.alive.length;
  }

  /** Build a new zombie body (model clone, materials, bones, mixer, eyes). Bodies are pooled and reused. */
  build(typeKey, mk) {
    const T = ZTYPES[typeKey];
    const tpl = this.tpl[mk];
    const model = SkeletonUtils.clone(tpl.scene);
    const yawGroup = new THREE.Group();
    yawGroup.rotation.y = tpl.yawFix;
    yawGroup.add(model);
    const widen = T.widen || 1;
    const h0 = (T.height[0] + T.height[1]) / 2, k0 = h0 / 1.8, s0 = h0 / tpl.height;
    const scaleGroup = new THREE.Group();
    scaleGroup.scale.set(s0 * widen, s0, s0 * widen);
    scaleGroup.add(yawGroup);
    const tilt = new THREE.Group();
    tilt.add(scaleGroup);
    const root = new THREE.Group();
    root.add(tilt);

    const mats = tintMaterials(model, typeKey, mk);
    const bones = {};
    for (const b of BONES) bones[b] = model.getObjectByName('mixamorig' + b);
    const meshes = [];
    model.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const skinMat = mk === 'girl' ? mats.find((m) => (m.name || '').toLowerCase() === 'skin') : mats[0];
    const mixer = new THREE.AnimationMixer(model);
    const A = MODEL_ANIMS[mk];
    const walk = mixer.clipAction(tpl.clips[A.walk]);
    const run = mixer.clipAction(tpl.clips[A.run]);
    const V = () => new THREE.Vector3();
    const z = {
      type: typeKey, T, model: mk, root, tilt, scaleGroup, mats, bones, meshes, mixer, walk, run, action: walk, widen,
      tplHeight: tpl.height, eyes: [], stumps: [], skinColor: (skinMat ? skinMat.color.getHex() : 0x7a8a62),
      headC: V(), neck: V(), hips: V(), feet: V(), lSh: V(), lHand: V(), rSh: V(), rHand: V(), lHip: V(), lFoot: V(), rHip: V(), rFoot: V(),
      lastPos: V(), knock: V(), hitAx: V(), cache: V(),
    };
    z.hb = [z.headC, z.neck, z.hips, z.feet, z.lSh, z.lHand, z.rSh, z.rHand, z.lHip, z.lFoot, z.rHip, z.rFoot];
    // eyes attached to the head bone
    walk.play();
    mixer.update(0);
    root.updateMatrixWorld(true);
    const head = bones.Head;
    if (head && mk !== 'soldier') {
      const hp = head.getWorldPosition(new THREE.Vector3());
      const top = bones.HeadTop_End.getWorldPosition(new THREE.Vector3());
      const hh = top.y - hp.y;
      const ws = head.getWorldScale(new THREE.Vector3()).x;
      for (const sx of [-1, 1]) {
        const e = new THREE.Mesh(eyeGeo, eyeMaterial(T.eye));
        const wp = new THREE.Vector3(hp.x + sx * 0.036 * k0 * widen, hp.y + hh * 0.5, hp.z + 0.118 * k0 * widen);
        e.position.copy(head.worldToLocal(wp));
        e.scale.setScalar((0.015 * k0) / ws);
        head.add(e);
        z.eyes.push(e);
      }
    }
    mixer.stopAllAction();
    return z;
  }

  spawn(typeKey, pos, scales = {}, look = null) {
    const { hpScale = 1, speedScale = 1, dmgScale = 1, attackScale = 1 } = scales;
    const T = ZTYPES[typeKey];
    const mk = look ? look.mk : pick(T.models);
    const z = this.pool.get(typeKey + '|' + mk)?.pop() || this.build(typeKey, mk);
    const h = look ? look.h : rand(T.height[0], T.height[1]);
    const k = h / 1.8, s = h / z.tplHeight;
    z.scaleGroup.scale.set(s * z.widen, s, s * z.widen);
    z.scaleGroup.position.set(0, 0, 0);
    z.tilt.position.set(0, 0, 0);
    z.tilt.rotation.set(0, 0, 0);
    z.root.position.copy(pos);
    z.root.visible = true;
    this.scene.add(z.root);

    const A = MODEL_ANIMS[mk];
    const speed = rand(T.speed[0], T.speed[1]) * speedScale;
    const fullArms = T.arms >= 1 && !T.boss;
    Object.assign(z, {
      natural: (T.anim === 'run' ? A.runSpeed : A.walkSpeed) * k,
      hp: T.hp * hpScale, maxHp: T.hp * hpScale, speed, baseSpeed: speed, dmg: T.dmg * dmgScale,
      k, radius: 0.38 * k * Math.sqrt(z.widen), yaw: rand(0, 6.28), pos: z.root.position, baseY: pos.y, fallV: 0,
      attacking: false, attackT: 0, attackHit: false, attackCd: 0, attackKind: 'swipe', attackSide: 1,
      stagger: 0, flashT: 0, burnT: 0, enraged: false, chillVis: false,
      dead: false, deadT: 0, lean: rand(0.6, 1.2), headTilt: rand(-0.35, 0.35), phase: rand(0, 6.28),
      stuckT: 0, detour: 0, detourDir: 1, decapitated: false, atk: attackScale, slowT: 0, slowF: 1, los: false, losT: 0, navForce: 0,
      scales: { hpScale, speedScale, dmgScale, attackScale }, buffT: 0, lungeT: 0, lungeCd: rand(1, 3), lungeY: 0,
      spitT: 0, spitCd: rand(1.5, 3), screamT: 0, screamCd: rand(2, 5), chargeState: null, chargeCd: 4, chargeT: 0,
      summonCd: 6, auraAcc: 0, puddleT: 2, hold: false, spOverride: null, link: null, linkEnd: null,
      // procedural animation
      gait: T.boss || T.hunch || T.anim === 'run' ? 'normal' : pick(GAITS),
      armStyle: fullArms && !T.spit && !T.scream ? pick(ARM_STYLES) : 'reach',
      hitT: 0, hitAmt: 0, hitHead: false, vaultT: 0, vaultCd: 0, vaultH: 0, vaultYaw: 0, vaultSp: 0, vaultY: 0,
      deathKind: 'fall', fallSign: 1, spinSign: 1, airY: 0, airVy: 0, bloodDone: false,
      // dismemberment
      limbHp: { armL: Math.max(30, 0.45 * T.hp * hpScale), armR: Math.max(30, 0.45 * T.hp * hpScale), legL: Math.max(40, 0.55 * T.hp * hpScale), legR: Math.max(40, 0.55 * T.hp * hpScale) },
      severed: { armL: null, armR: null, legL: null, legR: null }, crawl: false, crawlT: 0, crawlHk: 0.95 * k, bleedT: 0,
      // level of detail
      // objectives: wp = where a runaway is heading, lure = how much it prefers the generator to players
      wp: null, wpT: 0, lure: Math.random(),
      animDt: 0, lodSlot: (Math.random() * 12) | 0, shadow: null, lod: -1,
    });
    z.lastPos.copy(pos);
    z.knock.set(0, 0, 0);
    for (const b of RESET_BONES) z.bones[b]?.scale.setScalar(1);
    for (const e of z.eyes) e.visible = true;
    for (const st of z.stumps) st.parent?.remove(st);
    z.stumps.length = 0;
    const seed = rand(0, 100);
    for (const m of z.mats) {
      m.userData.baseEI = m.userData.baseEI0;
      m.emissive.copy(m.userData.baseEmissive);
      m.emissiveIntensity = m.userData.baseEI;
      if (m.userData.U) m.userData.U.uSeed.value = seed;
    }
    z.mixer.stopAllAction();
    z.mixer.timeScale = 1;
    const main = T.anim === 'run' ? z.run : z.walk;
    main.reset().play();
    main.time = rand(0, main.getClip().duration);
    z.action = main;
    this.setShadow(z, true);
    z.mixer.update(0);
    z.root.rotation.y = z.yaw;
    z.root.updateMatrixWorld(true);
    this.cacheHitboxes(z);
    this.alive.push(z);
    z.nid = look ? look.n : ++this.nidSeq;
    z.lastOwner = undefined;
    z.nb = null;
    this.byNid.set(z.nid, z);
    const co = this.game.coop;
    if (co && co.host) co.emit({ t: 'zs', n: z.nid, ty: typeKey, mk, h: +h.toFixed(3), p: [pos.x, pos.y, pos.z], y: +z.yaw.toFixed(3), hp: Math.round(z.maxHp) });
    return z;
  }

  /** Co-op client: create the local copy of a zombie the host spawned. */
  spawnPuppet(m) {
    if (this.byNid.has(m.n)) return;
    const z = this.spawn(m.ty, _t1.set(m.p[0], m.p[1], m.p[2]), {}, { mk: m.mk, h: m.h, n: m.n });
    z.yaw = m.y;
    z.root.rotation.y = z.yaw;
    z.hp = z.maxHp = m.hp;
    z.nb = [];
    z.seen = performance.now() / 1000;
  }

  /** Take a zombie out of the scene and keep its body for reuse. */
  removeZombie(z) {
    if (this.byNid.get(z.nid) === z) this.byNid.delete(z.nid);
    this.scene.remove(z.root);
    z.mixer.stopAllAction();
    const key = z.type + '|' + z.model;
    let list = this.pool.get(key);
    if (!list) this.pool.set(key, (list = []));
    if (list.length < POOL_MAX && !z.T.boss) list.push(z);
    else this.disposeZombie(z);
  }

  disposeZombie(z) {
    z.root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
    for (const m of z.mats) m.dispose();
    z.mixer.uncacheRoot(z.mixer.getRoot());
  }

  setShadow(z, on) {
    if (z.shadow === on) return;
    z.shadow = on;
    for (const m of z.meshes) m.castShadow = on;
  }

  clear() {
    for (const z of this.alive) this.removeZombie(z);
    for (const z of this.dying) this.removeZombie(z);
    this.alive.length = 0;
    this.dying.length = 0;
    this.byNid.clear();
    for (const b of this.globs) this.scene.remove(b.mesh);
    for (const p of this.puddles) { this.scene.remove(p.mesh); p.mesh.material.dispose(); }
    for (const x of this.fx) { this.scene.remove(x.mesh); x.mesh.material.dispose(); }
    for (const gb of this.gibs) this.removeGib(gb);
    this.globs.length = this.puddles.length = this.fx.length = this.gibs.length = 0;
  }

  // ---------------------------------------------------------------- update
  update(dt) {
    const g = this.game;
    const P = g.player.pos;
    const list = this.alive;
    this.frame++;
    const cam = g.camera;
    this._pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._pm);
    if (this.puppet) return this.updatePuppets(dt);
    const targets = g.targets();

    // separation (positional), only between zombies on the same level
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const min = (a.radius + b.radius) * 0.95;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min && d2 > 1e-6 && Math.abs(a.baseY - b.baseY) < 1.2) {
          const d = Math.sqrt(d2);
          const push = (min - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          const wa = b.T.boss ? 1.6 : a.T.boss ? 0.2 : 1;
          const wb = a.T.boss ? 1.6 : b.T.boss ? 0.2 : 1;
          a.pos.x -= nx * push * wa; a.pos.z -= nz * push * wa;
          b.pos.x += nx * push * wb; b.pos.z += nz * push * wb;
        }
      }
    }

    for (const z of [...list]) this.updateAlive(z, dt, targets);
    this.updateShared(dt);
  }

  /** Projectiles, puddles, gibs, corpses and groans: the same on the host and on clients. */
  updateShared(dt) {
    const g = this.game, P = g.player.pos, list = this.alive;
    this.updateGlobs(dt);
    this.updatePuddles(dt);
    this.updateFx(dt);
    this.updateGibs(dt);
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const z = this.dying[i];
      if (this.updateDead(z, dt)) {
        this.removeZombie(z);
        this.dying.splice(i, 1);
      }
    }

    // ambient groans
    this.groanT -= dt;
    if (this.groanT <= 0 && list.length) {
      const z = pick(list);
      if (z.pos.distanceTo(P) < 40) g.audio.groan(_t1.copy(z.pos).setY(z.baseY + 1.6 * z.k), z.T.pitch * rand(0.9, 1.1));
      this.groanT = rand(0.5, 1.6) * Math.max(0.35, 6 / (list.length + 4));
    }
  }

  /** Pick the walking direction (into _dir): chase, flow field, or head for / ride an escalator. */
  steer(z, dt, tg, dist, dx, dz) {
    const W = this.game.world, P = tg.pos;
    if (z.link) {
      if (tg.link === z.link) { _dir.set(dx / (dist || 1), 0, dz / (dist || 1)); return; }
      const e = z.linkEnd;
      _dir.set(e.x - z.pos.x, 0, e.z - z.pos.z);
      const d = _dir.length();
      if (d < 0.8 || !W.linkAt(z.pos.x, z.pos.z, 1.5)) z.link = null;
      if (d > 1e-4) _dir.divideScalar(d);
      if (z.link) return;
    }
    const zf = W.floorOf(z.baseY);
    const F = W.floors[zf];
    const same = zf === tg.floor;
    z.losT -= dt;
    z.navForce -= dt;
    if (same && !tg.link) {
      // walk straight at the player only when nothing blocks the way, otherwise follow the flow field
      if (z.losT <= 0) {
        z.losT = rand(0.15, 0.3);
        z.los = dist < 35 && z.navForce <= 0 && F.nav.clearLine(z.pos.x, z.pos.z, P.x, P.z);
      }
      if (dist < 1.6 || z.los) _dir.set(dx / (dist || 1), 0, dz / (dist || 1));
      else F.nav.direction(z.pos.x, z.pos.z, _dir, tg.field || F.nav.dist);
      return;
    }
    z.los = false;
    const field = same ? F.nav.dist : F.linkDist;
    if (field) F.nav.direction(z.pos.x, z.pos.z, _dir, field);
    else _dir.set(dx / (dist || 1), 0, dz / (dist || 1));
    // reached the foot (or top) of an escalator: ride it
    for (const L of W.links) {
      if (same && tg.link !== L) continue;
      for (const e of L.ends) {
        if (e.f !== zf) continue;
        const ex = e.x - z.pos.x, ez = e.z - z.pos.z;
        if (ex * ex + ez * ez < 3.4) { z.link = L; z.linkEnd = L.ends[0] === e ? L.ends[1] : L.ends[0]; }
      }
    }
  }

  /** Chase the nearest living player (re-picked now and then; another floor counts as further). */
  pickTarget(z, targets, dt) {
    z.tgtT = (z.tgtT || 0) - dt;
    const lure = this.game.objectives?.lure;
    if (!z.wp && z.tgt && z.tgtT > 0 && !z.tgt.dead && (targets.includes(z.tgt) || z.tgt === lure)) return z.tgt;
    z.tgtT = rand(0.5, 0.9);
    let best = null, bd = Infinity;
    for (const t of targets) {
      if (t.dead) continue;
      const d = Math.hypot(t.pos.x - z.pos.x, t.pos.z - z.pos.z) + (Math.abs(t.pos.y - z.baseY) > 1.7 ? 30 : 0);
      if (d < bd) { bd = d; best = t; }
    }
    if (z.wp && bd > 2.2) best = z.wp; // the runaway only fights when cornered
    else if (lure && z.lure < 0.6 && bd > 3.5 && !z.T.boss && !z.T.spit && !z.T.scream) best = lure;
    z.tgt = best || (z.tgt && targets.includes(z.tgt) ? z.tgt : targets[0]);
    return z.tgt;
  }

  updateAlive(z, dt, targets) {
    const g = this.game, T = z.T, W = g.world;
    const tg = this.pickTarget(z, targets, dt), P = tg.pos;
    z.attackCd -= dt;
    z.stagger -= dt;
    z.vaultCd -= dt;
    if (z.hitT > 0) z.hitT -= dt;

    // hit flash / burning
    if (z.flashT > 0) {
      z.flashT -= dt;
      const on = z.flashT > 0;
      for (const m of z.mats) {
        if (on) { m.emissive.setRGB(0.9, 0.1, 0.05); m.emissiveIntensity = 1; }
        else { m.emissive.copy(m.userData.baseEmissive); m.emissiveIntensity = m.userData.baseEI; }
      }
    }
    const chilled = z.slowT > 0 && z.flashT <= 0 && z.burnT <= 0;
    if (chilled !== !!z.chillVis) {
      z.chillVis = chilled;
      for (const m of z.mats) {
        if (chilled) { m.emissive.setRGB(0.05, 0.22, 0.45); m.emissiveIntensity = 1; }
        else { m.emissive.copy(m.userData.baseEmissive); m.emissiveIntensity = m.userData.baseEI; }
      }
    }
    if (z.burnT > 0) {
      z.burnT -= dt;
      if (Math.random() < dt * 25) g.effects.burnOn(_t1.copy(z.hips).add(_t2.set(0, rand(-0.3, 0.6) * z.k, 0)));
      if (z.flashT <= 0) {
        const f = 0.6 + Math.random() * 0.5;
        for (const m of z.mats) { m.emissive.setRGB(f, 0.25 * f, 0.02); m.emissiveIntensity = 1; }
      }
      if (z.burnT <= 0) for (const m of z.mats) { m.emissive.copy(m.userData.baseEmissive); m.emissiveIntensity = m.userData.baseEI; }
      if (this.damage(z, 32 * dt, { part: 'body', burn: false, silent: true, source: 'fire' })) return;
    }
    if (z.bleedT > 0) this.bleed(z, dt);

    // ---- steering
    const dx = P.x - z.pos.x, dz = P.z - z.pos.z;
    const dist = Math.hypot(dx, dz);
    const level = Math.abs(P.y - z.baseY) < 1.7; // same storey as the player
    if (z.vaultT > 0) _dir.set(Math.sin(z.vaultYaw), 0, Math.cos(z.vaultYaw));
    else this.steer(z, dt, tg, dist, dx, dz);
    if (z.detour > 0) {
      z.detour -= dt;
      _dir.set(_dir.x * 0.3 + -_dir.z * z.detourDir, 0, _dir.z * 0.3 + _dir.x * z.detourDir).normalize();
    }
    const targetYaw = Math.atan2(_dir.x, _dir.z);
    let dy = targetYaw - z.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const turn = (z.crawl ? 2.5 : T.agile || z.type === 'runner' ? 7 : 3.5) * dt;
    z.yaw += clamp(dy, -turn, turn);
    // ---- special abilities (ranged spit, scream, lunge, boss moves)
    if (!z.crawl && !z.vaultT) this.special(z, dt, dist, dx, dz);
    else { z.hold = false; z.spOverride = null; }
    if (z.chargeState === 'run') { z.yaw = z.chargeDir; dy = 0; }

    // ---- attack
    const reach = T.range * (T.boss ? 1 : z.k / (z.k > 1.1 ? 1.15 : 1)) * (z.crawl ? 0.85 : 1) + 0.1 + (tg.reach || 0);
    const pAlive = !tg.dead;
    if (!z.attacking && pAlive && level && dist < reach && z.attackCd <= 0 && !z.vaultT && (!z.crawl || z.crawlT > 0.6) && !z.spitT && !z.screamT && z.chargeState !== 'wind') {
      z.attacking = true;
      z.attackT = 0;
      z.attackHit = false;
      const arms = (z.severed.armL ? 0 : 1) + (z.severed.armR ? 0 : 1);
      if (T.boss) z.attackKind = 'swipe';
      else if (z.crawl || arms === 0) z.attackKind = 'bite';
      else if (arms === 1) { z.attackKind = 'slash'; z.attackSide = z.severed.armL ? -1 : 1; }
      else { z.attackKind = pick(['swipe', 'swipe', 'grab', 'slash']); z.attackSide = Math.random() < 0.5 ? 1 : -1; }
      g.audio.zombieAttack(_t1.copy(z.pos).setY(z.baseY + 1.5 * z.k), T.pitch);
    }
    if (z.attacking) {
      z.attackT += dt * (z.enraged ? 1.3 : 1) * z.atk;
      // face the player quickly while attacking
      const ty = Math.atan2(dx, dz);
      let d2 = Math.atan2(Math.sin(ty - z.yaw), Math.cos(ty - z.yaw));
      z.yaw += clamp(d2, -8 * dt, 8 * dt);
      if (!z.attackHit && z.attackT >= 0.42) {
        z.attackHit = true;
        if (dist < reach + 0.5 && pAlive && level) {
          const arms = (z.severed.armL ? 0 : 1) + (z.severed.armR ? 0 : 1);
          const mul = z.crawl ? 0.7 : T.boss ? 1 : arms === 2 ? 1 : arms === 1 ? 0.8 : 0.6;
          g.damageTarget(tg, z.dmg * mul, z.pos, { shake: T.boss || z.type === 'brute' ? 0.5 : 0 });
        }
      }
      if (z.attackT >= 0.85) {
        z.attacking = false;
        z.attackCd = T.boss ? 0.8 : 0.45;
      }
    }

    // ---- locomotion
    let sp = z.spOverride ?? z.speed;
    // arcade catch-up: far-off zombies (mostly hidden in fog) close the gap faster
    if (dist > 28 && !z.T.boss && !z.wp) sp *= 1 + Math.min(1.2, (dist - 28) / 20);
    sp *= this.speedMul;
    if (z.buffT > 0) sp *= 1.45;
    if (z.hold) sp = 0;
    if (z.slowT > 0) { z.slowT -= dt; sp *= z.slowF; }
    if (z.stagger > 0) sp *= 0.2;
    if (z.attacking) sp *= dist > 1.0 ? 0.35 : 0.05;
    if (z.crawl) { z.crawlT += dt; sp = z.crawlT < 0.6 ? 0 : Math.min(sp, z.type === 'runner' || z.type === 'ghoul' ? 1.6 : 1.0); }
    if (z.buffT > 0 && Math.random() < dt * 8) g.effects.add.emit(z.hips.x, z.hips.y, z.hips.z, rand(-0.3, 0.3), rand(0.5, 1.5), rand(-0.3, 0.3), 0.5, 0.22 * z.k, 0.05, 0xb040ff, 0.7, 0x5010a0, 0, 0, 1, 0);
    if (level && dist < z.radius + 0.5) sp = 0;
    let align = Math.max(0, Math.cos(dy));
    if (z.vaultT > 0) {
      // hop over a low obstacle: plant, spring over, land
      z.vaultT += dt;
      const u = Math.min(1, z.vaultT / VAULT_T);
      sp = u < 0.18 ? 0.3 : z.vaultSp;
      align = 1;
      z.yaw = z.vaultYaw;
      z.vaultY = u < 0.18 ? 0 : Math.sin((Math.PI * (u - 0.18)) / 0.82) * z.vaultH;
      if (u >= 1) { z.vaultT = 0; z.vaultY = 0; z.vaultCd = 1.2; }
    }
    const vx = Math.sin(z.yaw) * sp, vz = Math.cos(z.yaw) * sp;
    const ox = z.pos.x, oz = z.pos.z;
    z.pos.x += vx * dt * (0.35 + 0.65 * align);
    z.pos.z += vz * dt * (0.35 + 0.65 * align);
    const gy = W.collide(z.pos, z.radius, z.baseY, 2, false, z.vaultT > 0 ? z.baseY + 1.3 : -1);
    if (!z.vaultT && W.lastLow && z.vaultCd <= 0 && !z.crawl && !T.boss && !z.attacking && sp > 0.3 && !z.link) this.tryVault(z, W.lastLow);
    // follow the floor: steps / escalators up, gravity down
    if (gy >= z.baseY) { z.baseY = damp(z.baseY, gy, 18, dt); z.fallV = 0; }
    else { z.fallV += 14 * dt; z.baseY = Math.max(gy, z.baseY - z.fallV * dt); }
    z.pos.y = z.baseY + z.lungeY + z.vaultY;
    // Butcher slammed into a wall: stunned
    if (z.chargeState === 'run' && z.chargeT < 1.55 && Math.hypot(z.pos.x - ox, z.pos.z - oz) < sp * dt * 0.3) {
      z.chargeState = null;
      z.chargeCd = rand(6, 8);
      z.stagger = 1.8;
      g.audio.meleeHit(z.headC);
      g.audio.explosion(z.pos, 0.3);
      g.player.addShake(clamp(0.7 - dist / 30, 0, 0.7));
      g.effects.impact?.(_t1.copy(z.headC), _t2.set(-Math.sin(z.yaw), 0, -Math.cos(z.yaw)), false);
    }
    // keep out of the players
    for (const t of targets) {
      const Q = t.pos;
      if (t.dead) continue;
      const pdx = z.pos.x - Q.x, pdz = z.pos.z - Q.z;
      const pd = Math.hypot(pdx, pdz), minD = z.radius + 0.42;
      if (pd < minD && pd > 1e-4 && Q.y - z.baseY < 1.2 && Q.y - z.baseY > -1.2) {
        z.pos.x = Q.x + (pdx / pd) * minD;
        z.pos.z = Q.z + (pdz / pd) * minD;
      }
    }
    // stuck detection -> sidestep
    z.stuckT += dt;
    if (z.stuckT > 1.2) {
      const moved = z.lastPos.distanceTo(z.pos);
      if (moved < 0.3 && dist > 3 && !z.attacking && !z.hold && !z.chargeState && !z.crawl) {
        z.detour = rand(0.5, 1.0);
        z.detourDir = Math.random() < 0.5 ? -1 : 1;
        z.navForce = 2.5; // stop trusting the straight line for a while
        z.los = false;
      }
      z.lastPos.copy(z.pos);
      z.stuckT = 0;
    }
    z.root.rotation.y = z.yaw;

    // ---- animation, with level of detail: far or off-screen zombies are animated less often
    let animSpeed = z.attacking || z.spitT || z.screamT ? 0.25 : z.hold ? 0.12 : Math.max(0.15, (sp * (0.35 + 0.65 * align)) / z.natural);
    if (z.crawl) animSpeed = 0.3;
    if (z.vaultT > 0) animSpeed = 0.35;
    z.mixer.timeScale = damp(z.mixer.timeScale, animSpeed, 8, dt);
    this.animate(z, dt);
  }

  /** Run the clip, procedural pose and hit volumes, less often for far or off-screen zombies. */
  animate(z, dt) {
    const g = this.game, T = z.T;
    const cp = g.camera.position;
    const cd = Math.hypot(cp.x - z.pos.x, cp.y - z.pos.y, cp.z - z.pos.z);
    _sph.center.set(z.pos.x, z.pos.y + 0.9 * z.k, z.pos.z);
    _sph.radius = 1.5 * z.k * z.widen + (z.crawl ? 1 : 0);
    const onScreen = this.frustum.intersectsSphere(_sph);
    this.setShadow(z, T.boss || cd < 26);
    const lod = lodLevel(cd, z.k, z.lod);
    if (lod !== z.lod) setLod(z.meshes, (z.lod = lod));
    const every = T.boss ? 1 : !onScreen ? 4 : cd < 16 ? 1 : cd < 32 ? 2 : 3;
    z.animDt += dt;
    if (every === 1 || z.hitT > 0 || z.attacking || z.vaultT > 0 || (this.frame + z.lodSlot) % every === 0) {
      z.mixer.update(z.animDt);
      z.animDt = 0;
      this.applySevered(z);
      z.root.updateMatrixWorld(true);
      this.pose(z, dt);
      this.cacheHitboxes(z);
    } else this.shiftHitboxes(z);
  }

  // ---------------------------------------------------------------- co-op
  /** Host: one zombie as a snapshot row [nid, x, y, z, yaw, anim speed, flags, attack time, ability time]. */
  snapRow(z) {
    const cs = z.chargeState === 'wind' ? 1 : z.chargeState === 'run' ? 2 : 0;
    const f = (z.attacking ? 1 : 0) | (z.crawl ? 2 : 0) | (z.enraged ? 4 : 0) | (z.burnT > 0 ? 8 : 0) | (z.slowT > 0 ? 16 : 0) | (z.buffT > 0 ? 32 : 0)
      | (z.hold ? 64 : 0) | (z.spitT > 0 ? 128 : 0) | (z.screamT > 0 ? 256 : 0) | (z.lungeT > 0 ? 512 : 0) | (Math.max(0, KINDS.indexOf(z.attackKind)) << 10)
      | (z.attackSide > 0 ? 4096 : 0) | (cs << 13) | (z.vaultT > 0 ? 32768 : 0);
    const aux = z.spitT || z.screamT || z.lungeT || z.vaultT || 0;
    const r = (v) => Math.round(v * 100) / 100;
    return [z.nid, r(z.pos.x), r(z.pos.y), r(z.pos.z), Math.round(z.yaw * 1000) / 1000, Math.round(z.mixer.timeScale * 100), f, Math.round(z.attackT * 100), Math.round(aux * 100)];
  }

  /** Client: take a snapshot row for the local copy. */
  applySnap(row, now) {
    const z = this.byNid.get(row[0]);
    if (!z || z.dead || !z.nb) return;
    z.seen = now;
    z.nb.push([now, row[1], row[2], row[3], row[4]]);
    if (z.nb.length > 6) z.nb.shift();
    z.animTs = row[5] / 100;
    const f = row[6], aux = row[8] / 100;
    const was = z.attacking;
    z.attacking = !!(f & 1);
    if (z.attacking && !was) this.game.audio.zombieAttack(_t1.copy(z.pos).setY(z.baseY + 1.5 * z.k), z.T.pitch);
    if (f & 2 && !z.crawl) { z.crawl = true; z.crawlT = 0; z.crawlHk = Math.max(0.5, z.hips.y - z.baseY); }
    if (f & 4 && !z.enraged) this.enrage(z);
    z.pBurn = !!(f & 8);
    z.pChill = !!(f & 16);
    z.buffT = f & 32 ? 0.3 : 0;
    z.hold = !!(f & 64);
    z.spitT = f & 128 ? aux : 0;
    z.screamT = f & 256 ? aux : 0;
    z.lungeT = f & 512 ? aux : 0;
    z.vaultT = f & 32768 ? aux : 0;
    z.attackKind = KINDS[(f >> 10) & 3];
    z.attackSide = f & 4096 ? 1 : -1;
    const cs = (f >> 13) & 3;
    z.chargeState = cs === 1 ? 'wind' : cs === 2 ? 'run' : null;
    z.attackT = row[7] / 100;
  }

  /** Client: move the local copies along the host's snapshots (shown a little in the past) and animate them. */
  updatePuppets(dt) {
    const g = this.game, now = performance.now() / 1000, rt = now - 0.12;
    for (const z of [...this.alive]) {
      // the host stopped sending it and no kill arrived: drop it
      if (z.seen && now - z.seen > 3) {
        this.alive.splice(this.alive.indexOf(z), 1);
        this.removeZombie(z);
        continue;
      }
      const nb = z.nb;
      if (nb && nb.length) {
        let a = nb[0], b = nb[nb.length - 1];
        for (let i = 0; i < nb.length - 1; i++) if (nb[i][0] <= rt && nb[i + 1][0] >= rt) { a = nb[i]; b = nb[i + 1]; break; }
        const u = b[0] > a[0] ? clamp((rt - a[0]) / (b[0] - a[0]), 0, 1) : 1;
        z.pos.set(a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u);
        const dy = Math.atan2(Math.sin(b[4] - a[4]), Math.cos(b[4] - a[4]));
        z.yaw = a[4] + dy * u;
        z.baseY = z.pos.y;
      }
      if (z.hitT > 0) z.hitT -= dt;
      if (z.crawl) z.crawlT += dt;
      if (z.bleedT > 0) this.bleed(z, dt);
      // tint: hit flash > burning > chilled
      if (z.flashT > 0) z.flashT -= dt;
      const mode = z.flashT > 0 ? 1 : z.pBurn ? 2 : z.pChill ? 3 : 0;
      if (mode || z.tintMode) {
        const f = 0.6 + Math.random() * 0.5;
        for (const m of z.mats) {
          if (mode === 1) { m.emissive.setRGB(0.9, 0.1, 0.05); m.emissiveIntensity = 1; }
          else if (mode === 2) { m.emissive.setRGB(f, 0.25 * f, 0.02); m.emissiveIntensity = 1; }
          else if (mode === 3) { m.emissive.setRGB(0.05, 0.22, 0.45); m.emissiveIntensity = 1; }
          else { m.emissive.copy(m.userData.baseEmissive); m.emissiveIntensity = m.userData.baseEI; }
        }
        z.tintMode = mode;
      }
      if (z.pBurn && Math.random() < dt * 25) g.effects.burnOn(_t1.copy(z.hips).add(_t2.set(0, rand(-0.3, 0.6) * z.k, 0)));
      if (z.buffT > 0 && Math.random() < dt * 8) g.effects.add.emit(z.hips.x, z.hips.y, z.hips.z, rand(-0.3, 0.3), rand(0.5, 1.5), rand(-0.3, 0.3), 0.5, 0.22 * z.k, 0.05, 0xb040ff, 0.7, 0x5010a0, 0, 0, 1, 0);
      if (z.chargeState === 'run' && Math.random() < dt * 30) g.effects.smoke.emit(z.feet.x, z.baseY + 0.2, z.feet.z, rand(-1, 1), rand(0.5, 1.5), rand(-1, 1), 1.2, 0.5, 1.6, 0x3a342c, 0.5, 0x1a1814, 0, 0, 1, 0);
      if (z.T.aura && Math.random() < dt * 25) {
        const a = rand(0, 6.28), r = rand(0.5, 3);
        g.effects.goo.emit(z.pos.x + Math.cos(a) * r, z.baseY + rand(0.2, 2.5), z.pos.z + Math.sin(a) * r, 0, rand(0.3, 1), 0, 1.4, 0.5, 1.4, 0x6a9a20, 0.25, 0x2a4008, 0, -0.3, 0.6, 0);
      }
      z.mixer.timeScale = damp(z.mixer.timeScale, z.animTs ?? 1, 8, dt);
      z.root.rotation.y = z.yaw;
      this.animate(z, dt);
    }
    this.updateShared(dt);
  }

  /** Client: the host killed it. */
  puppetKill(m) {
    const z = this.byNid.get(m.n);
    if (!z || z.dead) return;
    this.kill(z, { part: m.pa, explosive: !!m.ex, source: m.src, deathKind: m.dk, spinSign: m.ss, airVy: m.av, dir: new THREE.Vector3(m.d[0], 0, m.d[2]) });
  }

  /** Slow a zombie for t seconds to f × speed (the strongest active slow wins). */
  slow(z, t, f) {
    z.slowF = z.slowT > 0 ? Math.min(z.slowF, f) : f;
    z.slowT = Math.max(z.slowT, t);
  }

  /** Low obstacle in the way: vault over it instead of walking around. */
  tryVault(z, c) {
    const fx = Math.sin(z.yaw), fz = Math.cos(z.yaw);
    const cx = (c.minX + c.maxX) / 2 - z.pos.x, cz = (c.minZ + c.maxZ) / 2 - z.pos.z;
    const cl = Math.hypot(cx, cz) || 1;
    if ((cx * fx + cz * fz) / cl < 0.3) return;
    // cross along the box's short axis
    const alongX = Math.abs(fx) > Math.abs(fz);
    const depth = alongX ? c.maxX - c.minX : c.maxZ - c.minZ;
    if (depth > 2.4) return;
    const yaw = alongX ? (fx > 0 ? Math.PI / 2 : -Math.PI / 2) : fz > 0 ? 0 : Math.PI;
    z.vaultYaw = yaw;
    z.yaw = yaw;
    z.vaultT = 0.001;
    z.vaultH = c.maxY - z.baseY + 0.15;
    z.vaultSp = (depth + z.radius * 2 + 0.4) / (VAULT_T * 0.82);
    this.game.audio.thud?.(this.game.audio.ctx?.currentTime ?? 0, 0.12, 120);
  }

  /** Severed limbs stay collapsed even when the animation writes the bone scale. */
  applySevered(z) {
    for (const key in z.severed) { const n = z.severed[key]; if (n) z.bones[n].scale.setScalar(0.001); }
    if (z.decapitated) z.bones.Head.scale.setScalar(0.001);
  }

  /** Procedural zombie body language on top of the walk/run clip. */
  pose(z, dt) {
    const b = z.bones, T = z.T;
    const t = this.game.time;
    _fwd.set(Math.sin(z.yaw), 0, Math.cos(z.yaw));
    _side.set(Math.cos(z.yaw), 0, -Math.sin(z.yaw));
    const cyc = (z.action.time / z.action.getClip().duration) * Math.PI * 2;
    // whole-body tilt: hunch, gait roll, crawl, vault
    let tx = 0, tz = 0;
    if (T.hunch) tx = 0.38 + (z.lungeT > 0 ? Math.sin(Math.min(1, z.lungeT / 0.5) * Math.PI) * 0.35 : 0);
    if (z.crawl) {
      const u = Math.min(1, z.crawlT / 0.6), e = u * u * (3 - 2 * u);
      tx = 1.42 * e;
      z.tilt.position.y = z.crawlHk + (0.24 * z.k - z.crawlHk) * e;
      z.scaleGroup.position.y = -z.crawlHk;
    } else if (z.vaultT > 0) {
      tx = 0.6 * Math.sin(Math.PI * Math.min(1, z.vaultT / VAULT_T));
    } else if (z.gait === 'limp') tz = 0.05 + Math.max(0, Math.sin(cyc)) * 0.11;
    else if (z.gait === 'lurch') tz = Math.sin(cyc) * 0.12;
    z.tilt.rotation.x = tx;
    z.tilt.rotation.z = tz;

    // spine and head
    let headBack = 0, spineBack = 0;
    if (z.spitT > 0) { const u = z.spitT; headBack = u < 0.3 ? (u / 0.3) * 0.7 : 0.7 - Math.min(1, (u - 0.3) / 0.1) * 1.2; spineBack = headBack * 0.5; }
    if (z.screamT > 0) { const u = Math.min(1, z.screamT / 0.25) * (z.screamT > 1.1 ? Math.max(0, 1 - (z.screamT - 1.1) / 0.2) : 1); headBack = 0.75 * u; spineBack = 0.35 * u; }
    if (z.chargeState === 'wind') { spineBack = -0.3; headBack = -0.2; }
    if (z.chargeState === 'run') { spineBack = -0.5; }
    if (z.gait === 'shamble') { spineBack -= 0.18; headBack -= 0.2 + Math.pow(Math.max(0, Math.sin(t * 3.1 + z.phase)), 12) * 0.55; }
    if (z.attacking && (z.attackKind === 'grab' || z.attackKind === 'bite')) {
      // lunge in with the whole upper body and snap the jaws
      const a = z.attackT;
      const l = a < 0.3 ? -0.2 * (a / 0.3) : a < 0.55 ? 0.5 : 0.5 * Math.max(0, 1 - (a - 0.55) / 0.3);
      spineBack -= l;
      headBack -= l * 0.5 - (a > 0.38 && a < 0.5 ? 0.35 : 0);
    }
    if (z.crawl) { spineBack = 0.3; headBack = 0.95; }
    if (b.Spine1) rotateBoneWorld(b.Spine1, _side, (z.crawl ? 0 : 0.22 * z.lean * (z.type === 'runner' ? 0.6 : 1)) - spineBack + (T.hunch ? 0.35 : 0));
    if (b.Spine && !z.crawl) {
      let tw = z.gait === 'lurch' ? Math.sin(cyc) * 0.28 : 0;
      if (z.attacking && z.attackKind === 'slash') { const a = z.attackT; tw += (a < 0.38 ? -0.55 * (a / 0.38) : -0.55 + Math.min(1, (a - 0.38) / 0.18) * 1.15) * z.attackSide; }
      if (tw) rotateBoneWorld(b.Spine, UP, tw);
    }
    // flinch away from the hit
    if (z.hitT > 0) {
      const u = 1 - z.hitT / HIT_T, env = u < 0.2 ? u / 0.2 : (1 - u) / 0.8;
      if (b.Spine1) rotateBoneWorld(b.Spine1, z.hitAx, env * z.hitAmt);
      if (z.hitHead && b.Head && !z.decapitated) rotateBoneWorld(b.Head, z.hitAx, env * z.hitAmt * 1.6);
    }
    if (b.Head && !z.decapitated) {
      rotateBoneWorld(b.Head, _side, 0.18 + Math.sin(t * 1.3 + z.phase) * 0.06 - headBack - (T.hunch ? 0.45 : 0));
      rotateBoneWorld(b.Head, _fwd, z.headTilt + Math.sin(t * 0.9 + z.phase) * 0.1);
    }

    // arms
    const w = T.arms;
    if (w <= 0 || !b.LeftArm) return;
    for (const side of [1, -1]) {
      const key = side > 0 ? 'armL' : 'armR';
      if (z.severed[key] === LIMBS[key][0]) continue; // whole arm gone
      const arm = side > 0 ? b.LeftArm : b.RightArm;
      const fore = side > 0 ? b.LeftForeArm : b.RightForeArm;
      const hand = side > 0 ? b.LeftHand : b.RightHand;
      const sway = Math.sin(t * 2.6 + z.phase + side) * 0.07;
      let up = (T.hunch ? -0.55 : -0.05) + Math.sin(t * 2.1 + z.phase) * 0.08;
      let reach = 1, spread = 0.2, wt = w;
      const hang = z.armStyle === 'hang' || (z.armStyle === 'one' && side < 0);
      if (hang) { up = -1.1; reach = 0.22 + Math.sin(cyc + (side > 0 ? 0 : Math.PI)) * 0.3; spread = 0.14; wt = 0.85; }
      if (z.screamT > 0) { up = 0.45; reach = 0.3; spread = 1.1; }
      if (z.spitT > 0) { up = -0.5; reach = 0.6; }
      if (z.chargeState === 'run') { up = -0.2; reach = 1.2; spread = 0.5; }
      if (z.vaultT > 0) { up = -0.75; reach = 1; spread = 0.35; wt = 1; }
      if (z.crawl) {
        // drag the body forward, one arm after the other
        const s = Math.sin(t * 3.4 + z.phase + (side > 0 ? 0 : Math.PI));
        up = -0.85 + 0.45 * s; reach = 0.55 + 0.5 * s; spread = 0.35; wt = 1;
      }
      if (z.attacking) {
        const a = z.attackT;
        const k = z.attackKind;
        if (k === 'swipe') {
          if (a < 0.38) { up = 0.2 + (a / 0.38) * 0.8; reach = 0.6; }
          else { const s = Math.min(1, (a - 0.38) / 0.2); up = 1.0 - s * 1.7; reach = 1; }
          spread = 0.2; wt = w;
        } else if (k === 'grab') {
          const c = Math.min(1, Math.max(0, (a - 0.3) / 0.15));
          up = 0.3 - 0.25 * c; reach = 1.4; spread = 0.45 - 0.42 * c; wt = 1;
        } else if (k === 'slash') {
          if (side === z.attackSide) {
            if (a < 0.38) { up = 0.2 + (a / 0.38) * 1.1; spread = 0.9; reach = 0.4; }
            else { const s = Math.min(1, (a - 0.38) / 0.18); up = 1.3 - s * 1.9; spread = 0.9 - s * 1.7; reach = 1; }
            wt = 1;
          } else { up = -0.9; reach = 0.3; spread = 0.25; }
        }
      }
      _t1.copy(_fwd).multiplyScalar(reach).addScaledVector(_side, side * (spread + sway)).addScaledVector(UP, up + side * 0.04).normalize();
      aimBone(arm, fore, _t1, wt * 0.9);
      if (z.severed[key]) continue; // forearm gone
      _t2.copy(_t1).addScaledVector(UP, hang ? 0.05 : -0.12).addScaledVector(_side, -side * 0.08).normalize();
      aimBone(fore, hand, _t2, wt * 0.85);
    }
  }

  cacheHitboxes(z) {
    const b = z.bones;
    z.hips.setFromMatrixPosition(b.Hips.matrixWorld);
    z.neck.setFromMatrixPosition(b.Neck.matrixWorld);
    _t1.setFromMatrixPosition(b.Head.matrixWorld);
    _t2.setFromMatrixPosition(b.HeadTop_End.matrixWorld);
    z.headC.copy(_t1).lerp(_t2, 0.45);
    z.lFoot.setFromMatrixPosition(b.LeftFoot.matrixWorld);
    z.rFoot.setFromMatrixPosition(b.RightFoot.matrixWorld);
    z.lHip.setFromMatrixPosition(b.LeftUpLeg.matrixWorld);
    z.rHip.setFromMatrixPosition(b.RightUpLeg.matrixWorld);
    z.feet.copy(z.lFoot).add(z.rFoot).multiplyScalar(0.5);
    z.lSh.setFromMatrixPosition(b.LeftArm.matrixWorld);
    z.lHand.setFromMatrixPosition(b.LeftHand.matrixWorld);
    z.rSh.setFromMatrixPosition(b.RightArm.matrixWorld);
    z.rHand.setFromMatrixPosition(b.RightHand.matrixWorld);
    z.cache.copy(z.pos);
  }

  /** Between two animation updates, carry the cached hit volumes along with the body. */
  shiftHitboxes(z) {
    _t1.subVectors(z.pos, z.cache);
    if (_t1.lengthSq() < 1e-10) return;
    for (const v of z.hb) v.add(_t1);
    z.cache.copy(z.pos);
  }

  /** Half health: big ones break into a run. */
  enrage(z) {
    z.enraged = true;
    z.speed = z.T.rage * (z.baseSpeed / z.T.speed[0]);
    z.walk.crossFadeTo(z.run.reset().play(), 0.4, false);
    z.action = z.run;
    z.natural = MODEL_ANIMS[z.model].runSpeed * z.k;
    for (const m of z.mats) if (m.userData.baseEI > 1) { m.userData.baseEI *= 1.8; }
    this.game.audio.groan(_t1.copy(z.pos).setY(z.baseY + 2), z.T.pitch * 0.8, 1.4);
  }

  // ---------------------------------------------------------------- combat
  raycast(o, d, maxT, out = []) {
    out.length = 0;
    for (const z of this.alive) {
      const k = z.k;
      const cx = z.hips.x - o.x, cy = z.hips.y - o.y, cz = z.hips.z - o.z;
      const tp = cx * d.x + cy * d.y + cz * d.z;
      if (tp < -2 || tp > maxT + 2) continue;
      const perp2 = cx * cx + cy * cy + cz * cz - tp * tp;
      const R = 1.5 * k * z.widen + (z.crawl ? 0.8 : 0);
      if (perp2 > R * R) continue;
      let best = Infinity, part = null, side = null;
      const S = z.severed;
      const th = z.decapitated ? -1 : raySphere(o, d, z.headC, 0.15 * k);
      const tb = rayCapsule(o, d, z.hips, z.neck, 0.22 * k * z.widen);
      const tll = S.legL === 'LeftUpLeg' ? -1 : rayCapsule(o, d, z.lHip, z.lFoot, 0.11 * k * z.widen);
      const tlr = S.legR === 'RightUpLeg' ? -1 : rayCapsule(o, d, z.rHip, z.rFoot, 0.11 * k * z.widen);
      const ta = S.armL === 'LeftArm' ? -1 : rayCapsule(o, d, z.lSh, z.lHand, 0.075 * k);
      const tr = S.armR === 'RightArm' ? -1 : rayCapsule(o, d, z.rSh, z.rHand, 0.075 * k);
      if (tb >= 0 && tb < best) { best = tb; part = 'body'; side = null; }
      if (tll >= 0 && tll < best) { best = tll; part = 'legs'; side = 'L'; }
      if (tlr >= 0 && tlr < best) { best = tlr; part = 'legs'; side = 'R'; }
      if (ta >= 0 && ta < best) { best = ta; part = 'arm'; side = 'L'; }
      if (tr >= 0 && tr < best) { best = tr; part = 'arm'; side = 'R'; }
      if (th >= 0 && th < best + 0.12) { best = Math.min(best, th); part = 'head'; side = null; }
      if (part && best <= maxT) out.push({ z, t: best, part, side });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  /** Apply damage. Returns true if this killed the zombie. */
  damage(z, amount, opts = {}) {
    if (z.dead || this.puppet) return false;
    z.hp -= amount;
    if (opts.owner !== undefined) z.lastOwner = opts.owner;
    const co = this.game.coop;
    if (co && co.host && !opts.silent && amount >= 8 && opts.source !== 'fire') {
      const d = opts.dir, p = opts.point;
      co.emit({ t: 'zh', n: z.nid, a: Math.round(amount), pa: opts.part, d: d ? [+d.x.toFixed(2), +d.y.toFixed(2), +d.z.toFixed(2)] : 0, pt: p ? [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)] : 0 }, true, opts.owner);
    }
    if (!opts.silent) this.flinch(z, amount, opts.dir, opts.part);
    if (!z.T.noFlinch && amount >= 20 && !opts.silent) z.stagger = opts.part === 'head' ? 0.3 : opts.part === 'legs' ? 0.35 : 0.14;
    if (opts.burn) z.burnT = 4;
    if (z.T.rage && !z.enraged && z.hp < z.maxHp * 0.5) this.enrage(z);
    // dismemberment: limbs have their own health
    if (!z.T.boss && opts.side && (opts.part === 'arm' || opts.part === 'legs')) {
      const key = (opts.part === 'arm' ? 'arm' : 'leg') + opts.side;
      if (!z.severed[key]) {
        z.limbHp[key] -= amount;
        if (z.limbHp[key] <= 0) this.sever(z, key, opts.dir, z.limbHp[key] < -35 || amount > 120 ? 0 : 1);
      }
    }
    if (z.hp <= 0) {
      this.kill(z, opts, amount);
      return true;
    }
    return false;
  }

  /** Hit flash and a flinch away from the hit (also used alone on co-op clients). */
  flinch(z, amount, dir, part) {
    z.flashT = 0.07;
    if (dir && amount >= 8) {
      z.hitT = HIT_T;
      z.hitAx.set(dir.z, 0, -dir.x);
      if (z.hitAx.lengthSq() < 1e-6) z.hitAx.set(1, 0, 0);
      z.hitAx.normalize();
      z.hitAmt = clamp(amount / 70, 0.12, 0.5) * (z.T.boss ? 0.25 : z.T.noFlinch ? 0.5 : 1);
      z.hitHead = part === 'head';
    }
  }

  /** Cut a limb off: collapse the bone, leave a stump, throw a gib. cut 0 = shoulder/hip, 1 = elbow/knee. */
  sever(z, key, dir, cut = 1) {
    if (z.severed[key] || z.T.boss) return;
    const g = this.game;
    if (g.coop && g.coop.host) g.coop.emit({ t: 'zv', n: z.nid, k: key, c: cut, d: dir ? [+dir.x.toFixed(2), +dir.y.toFixed(2), +dir.z.toFixed(2)] : 0 });
    const boneName = LIMBS[key][cut];
    const bone = z.bones[boneName];
    if (!bone || !bone.parent) return;
    z.root.updateMatrixWorld(true);
    const a = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
    const endBone = z.bones[{ armL: 'LeftHand', armR: 'RightHand', legL: 'LeftFoot', legR: 'RightFoot' }[key]];
    const e = new THREE.Vector3().setFromMatrixPosition(endBone.matrixWorld);
    const arm = key.startsWith('arm');
    this.spawnGib(z, a, e, (arm ? 0.055 : 0.08) * z.k * (arm ? 1 : z.widen), dir);
    z.severed[key] = boneName;
    bone.scale.setScalar(0.001);
    // stump on the parent bone, at the joint
    const st = new THREE.Mesh(this.stumpGeo, this.stumpMat);
    st.position.copy(bone.position);
    bone.parent.add(st);
    const ws = bone.parent.getWorldScale(_t2).x;
    st.scale.setScalar(((arm ? 0.06 : 0.085) * z.k) / ws);
    z.stumps.push(st);
    z.bleedT = 3;
    g.effects.bloodBurst(a, 0.6);
    g.effects.blood(a, dir || _t1.set(0, 0.3, 0), 1.3);
    lifeAdd('limbs');
    g.audio.gore(a);
    if (!arm && !z.crawl && !z.dead) {
      z.crawl = true;
      z.crawlT = 0;
      z.crawlHk = Math.max(0.5, z.hips.y - z.baseY);
      z.attacking = false;
      z.lungeT = 0;
      z.lungeY = 0;
      z.spitT = 0;
      z.screamT = 0;
      z.chargeState = null;
    }
  }

  spawnGib(z, a, b, r, dir) {
    const len = Math.max(0.05, a.distanceTo(b));
    const grp = new THREE.Group();
    const geo = new THREE.CapsuleGeometry(r, len, 3, 8);
    let mat = this.gibMats.get(z.skinColor);
    if (!mat) { mat = new THREE.MeshStandardMaterial({ color: z.skinColor, roughness: 0.85 }); this.gibMats.set(z.skinColor, mat); }
    const limb = new THREE.Mesh(geo, mat);
    limb.castShadow = true;
    grp.add(limb);
    const flesh = new THREE.Mesh(this.stumpGeo, this.fleshMat);
    flesh.scale.setScalar(r * 1.05);
    flesh.position.y = -len / 2 - r * 0.4;
    grp.add(flesh);
    grp.position.copy(a).add(b).multiplyScalar(0.5);
    _t1.subVectors(b, a).normalize();
    grp.quaternion.setFromUnitVectors(UP, _t1);
    this.scene.add(grp);
    const vel = new THREE.Vector3(rand(-1.5, 1.5), rand(2.5, 4.5), rand(-1.5, 1.5));
    if (dir) vel.addScaledVector(_t2.set(dir.x, 0, dir.z).normalize(), rand(2, 4));
    const spin = new THREE.Vector3(rand(-9, 9), rand(-4, 4), rand(-9, 9));
    this.gibs.push({ grp, geo, vel, spin, r, t: 0, ground: z.baseY, rest: false });
    if (this.gibs.length > 36) this.removeGib(this.gibs.shift());
  }

  removeGib(gb) {
    this.scene.remove(gb.grp);
    gb.geo.dispose();
  }

  updateGibs(dt) {
    const fx = this.game.effects;
    for (let i = this.gibs.length - 1; i >= 0; i--) {
      const gb = this.gibs[i];
      gb.t += dt;
      const p = gb.grp.position;
      if (!gb.rest) {
        gb.vel.y -= 14 * dt;
        p.addScaledVector(gb.vel, dt);
        _q.setFromEuler(_eul.set(gb.spin.x * dt, gb.spin.y * dt, gb.spin.z * dt));
        gb.grp.quaternion.premultiply(_q);
        if (gb.t < 1.2 && Math.random() < dt * 30) fx.goo.emit(p.x, p.y, p.z, rand(-0.3, 0.3), rand(-0.5, 0.5), rand(-0.3, 0.3), rand(0.4, 0.7), 0.07, 0.03, 0x8a0000, 1, 0x3a0000, 0.9, 12, 0.5);
        if (p.y < gb.ground + gb.r) {
          p.y = gb.ground + gb.r;
          if (gb.vel.y < -1.5) {
            gb.vel.y *= -0.28;
            gb.vel.x *= 0.55; gb.vel.z *= 0.55;
            gb.spin.multiplyScalar(0.5);
            if (gb.t < 2) fx.bloodPool(p, 0.35);
          } else {
            gb.rest = true;
            // settle flat on the ground
            _t1.set(0, 1, 0).applyQuaternion(gb.grp.quaternion);
            _t1.y = 0;
            if (_t1.lengthSq() < 1e-4) _t1.set(1, 0, 0);
            gb.grp.quaternion.setFromUnitVectors(UP, _t1.normalize());
          }
        }
      }
      if (gb.t > 9) p.y -= dt * 0.25;
      if (gb.t > 11) { this.removeGib(gb); this.gibs.splice(i, 1); }
    }
  }

  /** Blood pumping from fresh stumps. */
  bleed(z, dt) {
    z.bleedT -= dt;
    if (Math.random() > dt * 14) return;
    for (const st of z.stumps) {
      st.getWorldPosition(_t1);
      this.game.effects.goo.emit(_t1.x, _t1.y, _t1.z, rand(-0.6, 0.6), rand(0.2, 1.4), rand(-0.6, 0.6), rand(0.4, 0.8), rand(0.05, 0.09), 0.03, 0x8a0000, 1, 0x3a0000, 0.9, 12, 0.5);
    }
  }

  kill(z, opts, amount = 0) {
    const g = this.game;
    z.dead = true;
    z.deadT = 0;
    z.attacking = false;
    z.vaultT = 0;
    z.vaultY = 0;
    z.link = null;
    const i = this.alive.indexOf(z);
    if (i >= 0) this.alive.splice(i, 1);
    this.dying.push(z);
    for (const m of z.mats) { m.emissive.copy(m.userData.baseEmissive); m.emissiveIntensity = m.userData.baseEI; }
    _fwd.set(Math.sin(z.yaw), 0, Math.cos(z.yaw));
    const dir = opts.dir || _t1.set(-_fwd.x, 0, -_fwd.z);
    z.fallSign = dir.x * _fwd.x + dir.z * _fwd.z > 0 ? 1 : -1;
    z.spinSign = Math.random() < 0.5 ? -1 : 1;
    const kb = opts.explosive ? 7 : opts.source === 'melee' ? 3 : 1.2;
    z.knock.set(dir.x, 0, dir.z).normalize().multiplyScalar(kb);
    z.mixer.timeScale = 0.4;
    z.tilt.rotation.z = 0;
    z.deathKind = opts.deathKind || (opts.part === 'head' ? 'crumple' : opts.explosive ? 'fall' : pick(DEATHS));
    if (opts.spinSign) z.spinSign = opts.spinSign;
    if (opts.explosive && !z.T.boss && !z.crawl) z.airVy = opts.airVy ?? rand(2.5, 5);
    const co = g.coop;
    if (co && co.host) co.emit({ t: 'zk', n: z.nid, pa: opts.part, ex: opts.explosive ? 1 : 0, src: opts.source, dk: z.deathKind, ss: z.spinSign, av: +z.airVy.toFixed(2), d: [+dir.x.toFixed(2), 0, +dir.z.toFixed(2)] });
    if (opts.part === 'head' && !z.T.boss) {
      z.decapitated = true;
      z.bones.Head.scale.setScalar(0.001);
      z.eyes.forEach((e) => (e.visible = false));
      g.effects.bloodBurst(z.headC, 1);
      g.audio.gore(z.headC);
    }
    if (this.puppet) {
      g.audio.zombieDie(_t1.copy(z.pos).setY(z.baseY + 1.5), z.T.pitch);
      return;
    }
    // gore on big kills: the limb that took the killing blow comes off, explosions tear several off
    if (!z.T.boss) {
      if (opts.side && amount >= 45 && (opts.part === 'arm' || opts.part === 'legs')) this.sever(z, (opts.part === 'arm' ? 'arm' : 'leg') + opts.side, opts.dir, 1);
      if (opts.explosive && opts.source !== 'gas' && amount > 60) {
        const keys = Object.keys(LIMBS).filter((k) => !z.severed[k]);
        const n = Math.min(keys.length, Math.floor(rand(1, 3.4)));
        for (let j = 0; j < n; j++) this.sever(z, keys.splice((Math.random() * keys.length) | 0, 1)[0], dir, Math.random() < 0.6 ? 0 : 1);
      }
    }
    if (z.T.explodes) g.bloaterExplode(z);
    g.audio.zombieDie(_t1.copy(z.pos).setY(z.baseY + 1.5), z.T.pitch);
    g.onZombieKilled(z, opts);
  }

  updateDead(z, dt) {
    z.deadT += dt;
    const t = Math.min(1, z.deadT / 0.6);
    const k = z.deathKind;
    if (z.crawl) {
      z.tilt.rotation.x = damp(z.tilt.rotation.x, 1.55, 6, dt);
    } else if (z.airVy || z.airY > 0) {
      // blown off the feet
      z.airY += z.airVy * dt;
      z.airVy -= 14 * dt;
      if (z.airY <= 0) { z.airY = 0; z.airVy = 0; }
      z.tilt.rotation.x = z.fallSign * Math.min((Math.PI / 2) * 0.96, Math.abs(z.tilt.rotation.x) + dt * 5);
    } else if (k === 'crumple') {
      // knees buckle, then the body folds forward
      const u1 = Math.min(1, z.deadT / 0.3), t2 = clamp((z.deadT - 0.2) / 0.55, 0, 1);
      z.tilt.position.y = -0.38 * z.k * u1 * u1 * (1 - t2);
      z.tilt.rotation.x = (z.fallSign > 0 ? 1 : -1) * 1.5 * t2 * t2;
    } else if (k === 'spin') {
      z.tilt.rotation.z = z.spinSign * (Math.PI / 2) * 0.94 * t * t;
      z.root.rotation.y = z.yaw + z.spinSign * 1.1 * Math.sqrt(t);
    } else {
      z.tilt.rotation.x = z.fallSign * (Math.PI / 2) * 0.96 * t * t;
    }
    z.pos.addScaledVector(z.knock, dt);
    z.knock.multiplyScalar(Math.max(0, 1 - dt * 5));
    const gy = this.game.world.collide(z.pos, z.radius * 0.6, z.baseY, 1, false);
    if (gy > z.baseY) z.baseY = gy;
    else if (gy < z.baseY - 0.05) { z.fallV += 14 * dt; z.baseY = Math.max(gy, z.baseY - z.fallV * dt); }
    if (z.mixer.timeScale > 0) {
      z.mixer.timeScale = Math.max(0, z.mixer.timeScale - dt * 1.2);
      z.mixer.update(dt);
      this.applySevered(z);
    }
    if (z.bleedT > 0) this.bleed(z, dt);
    if (z.deadT > 0.6 && !z.bloodDone) {
      z.bloodDone = true;
      _t1.copy(z.pos).addScaledVector(_fwd.set(Math.sin(z.yaw), 0, Math.cos(z.yaw)), z.fallSign * 0.9 * z.k);
      _t1.y = z.baseY;
      this.game.effects.bloodPool(_t1, 1.4 * z.k);
    }
    z.pos.y = z.baseY + z.airY - (z.deadT > 4 ? (z.deadT - 4) * 0.35 * z.k : 0);
    return z.deadT > 6;
  }

  // ---------------------------------------------------------------- special abilities
  special(z, dt, dist, dx, dz) {
    const g = this.game, T = z.T;
    z.hold = false;
    z.spOverride = null;
    if (z.buffT > 0) z.buffT -= dt;
    const busy = z.attacking || z.stagger > 0;
    // ranged / support types keep their distance while they can see the player
    if (T.keep && z.los && dist > 3.2 && dist < T.keep && !z.attacking) z.hold = true;

    if (T.spit) {
      z.spitCd -= dt;
      if (z.spitT > 0) {
        z.spitT += dt;
        z.hold = true;
        if (!z.spitDone && z.spitT > 0.3) { z.spitDone = true; this.launchGlob(z); }
        if (z.spitT > 0.7) z.spitT = 0;
      } else if (z.spitCd <= 0 && z.los && dist > 4.5 && dist < 24 && !busy && !z.tgt.dead) {
        z.spitT = 0.001;
        z.spitDone = false;
        z.spitCd = rand(2.6, 3.6);
        g.audio.spit(z.headC);
      }
    }
    if (T.scream) {
      z.screamCd -= dt;
      if (z.screamT > 0) {
        z.screamT += dt;
        z.hold = true;
        if (!z.screamDone && z.screamT > 0.25) { z.screamDone = true; this.scream(z); }
        if (z.screamT > 1.3) z.screamT = 0;
      } else if (z.screamCd <= 0 && z.los && dist < 26 && !busy) {
        z.screamT = 0.001;
        z.screamDone = false;
        z.screamCd = rand(7, 10);
      }
    }
    if (T.lunge) {
      z.lungeCd -= dt;
      if (z.lungeT > 0) {
        z.lungeT += dt;
        const u = z.lungeT / 0.5;
        z.spOverride = u < 0.2 ? 0.4 : 9.5;
        z.lungeY = u > 0.2 ? Math.sin((Math.PI * (u - 0.2)) / 0.8) * 0.5 * z.k : 0;
        if (u >= 1) { z.lungeT = 0; z.lungeY = 0; }
      } else if (z.lungeCd <= 0 && z.los && dist > 2.4 && dist < 7 && !busy) {
        z.lungeT = 0.001;
        z.lungeCd = rand(2.8, 4.2);
        g.audio.zombieAttack(_t1.copy(z.pos).setY(z.baseY + 1.2), 1.6);
      }
    }
    if (T.charge) {
      z.chargeCd -= dt;
      if (z.chargeState === 'wind') {
        z.chargeT -= dt;
        z.hold = true;
        // face the player while winding up
        const ty = Math.atan2(dx, dz);
        z.yaw += clamp(Math.atan2(Math.sin(ty - z.yaw), Math.cos(ty - z.yaw)), -5 * dt, 5 * dt);
        if (z.chargeT <= 0) { z.chargeState = 'run'; z.chargeT = 1.7; z.chargeDir = Math.atan2(dx, dz); }
      } else if (z.chargeState === 'run') {
        z.chargeT -= dt;
        z.spOverride = 14;
        if (Math.random() < dt * 30) g.effects.smoke.emit(z.feet.x, z.baseY + 0.2, z.feet.z, rand(-1, 1), rand(0.5, 1.5), rand(-1, 1), 1.2, 0.5, 1.6, 0x3a342c, 0.5, 0x1a1814, 0, 0, 1, 0);
        if (dist < z.radius + 1.3 && !z.tgt.dead) {
          g.damageTarget(z.tgt, z.dmg * 1.1, z.pos, { push: [Math.sin(z.yaw) * 13, 5.5, Math.cos(z.yaw) * 13], shake: 0.9 });
          z.chargeState = null;
          z.chargeCd = rand(6, 9);
          z.attackCd = 1;
        } else if (z.chargeT <= 0) { z.chargeState = null; z.chargeCd = rand(5, 8); }
      } else if (z.chargeCd <= 0 && z.los && dist > 7 && dist < 34 && !busy) {
        z.chargeState = 'wind';
        z.chargeT = 0.9;
        g.sfxAll('roar', z.headC, 0.5);
        g.feedAll('The Butcher is charging!', 'event');
      }
    }
    if (T.summon) {
      z.summonCd -= dt;
      if (z.summonCd <= 0 && dist < 45 && this.alive.length < 40) {
        z.summonCd = rand(11, 14);
        this.summon(z);
      }
    }
    if (T.aura) {
      z.auraAcc += dt;
      if (z.auraAcc > 0.5) {
        z.auraAcc = 0;
        for (const t of g.targets()) {
          if (!t.dead && Math.abs(t.pos.y - z.baseY) < 2 && Math.hypot(t.pos.x - z.pos.x, t.pos.z - z.pos.z) < 5) g.damageTarget(t, 4 * z.scales.dmgScale, null);
        }
      }
      z.puddleT -= dt;
      if (z.puddleT <= 0) { z.puddleT = 2.6; this.addPuddle(z.pos.x, z.pos.z, 2.4, 7, 8, z.baseY); }
      if (Math.random() < dt * 25) {
        const a = rand(0, 6.28), r = rand(0.5, 3);
        g.effects.goo.emit(z.pos.x + Math.cos(a) * r, z.baseY + rand(0.2, 2.5), z.pos.z + Math.sin(a) * r, 0, rand(0.3, 1), 0, 1.4, 0.5, 1.4, 0x6a9a20, 0.25, 0x2a4008, 0, -0.3, 0.6, 0);
      }
    }
  }

  launchGlob(z) {
    const g = this.game, tg = z.tgt || { pos: g.player.pos, vel: g.player.vel }, P = tg.pos;
    const start = new THREE.Vector3().copy(z.headC).addScaledVector(_t1.set(Math.sin(z.yaw), 0, Math.cos(z.yaw)), 0.3 * z.k);
    const target = _t2.set(P.x, P.y + 1.0, P.z);
    const T = clamp(start.distanceTo(target) / 15, 0.35, 1.6);
    target.x += (tg.vel ? tg.vel.x : 0) * T * 0.6;
    target.z += (tg.vel ? tg.vel.z : 0) * T * 0.6;
    const vel = new THREE.Vector3((target.x - start.x) / T, (target.y - start.y) / T + 0.5 * GLOB_G * T, (target.z - start.z) / T);
    this.addGlob(start, vel, z.dmg * 1.4, z.pos);
    if (g.coop && g.coop.host) g.coop.emit({ t: 'glob', s: start.toArray(), v: vel.toArray(), d: z.dmg * 1.4, f: z.pos.toArray() });
  }

  /** A spit glob in flight. Every machine simulates it; each one only checks its own player for hits. */
  addGlob(start, vel, dmg, from) {
    const mesh = new THREE.Mesh(this.globGeo, this.globMat);
    mesh.position.copy(start);
    this.scene.add(mesh);
    this.globs.push({ mesh, vel: vel.clone(), t: 0, dmg, from: from.clone() });
  }

  updateGlobs(dt) {
    const g = this.game, P = g.player.pos;
    for (let i = this.globs.length - 1; i >= 0; i--) {
      const b = this.globs[i];
      b.t += dt;
      const p = b.mesh.position;
      _a.copy(p);
      b.vel.y -= GLOB_G * dt;
      p.addScaledVector(b.vel, dt);
      b.mesh.scale.setScalar(1 + Math.sin(b.t * 30) * 0.15);
      if (Math.random() < dt * 50 && p.distanceToSquared(_t2.set(P.x, P.y + 1.6, P.z)) > 4) g.effects.goo.emit(p.x, p.y, p.z, rand(-0.3, 0.3), rand(-0.2, 0.4), rand(-0.3, 0.3), 0.4, 0.09, 0.02, 0x9fdc3a, 1, 0x3b5a10, 0.6, 4, 0.5, 0);
      let hit = false, direct = false;
      const dxp = p.x - P.x, dzp = p.z - P.z, dyp = p.y - (P.y + 0.9);
      if (!g.player.dead && dxp * dxp + dzp * dzp < 0.36 && Math.abs(dyp) < 1.0) { hit = direct = true; }
      if (!hit) {
        _b.copy(p).sub(_a);
        const len = _b.length();
        if (len > 1e-5) {
          const r = g.world.raycast(_a, _b.divideScalar(len), len);
          if (r) { p.copy(r.point); hit = true; b.floor = r.normal.y > 0.5; }
        }
      }
      if (!hit && p.y <= 0.05) { p.y = 0.02; hit = true; b.floor = true; }
      if (hit || b.t > 4) {
        this.globImpact(p, b, direct);
        this.scene.remove(b.mesh);
        this.globs.splice(i, 1);
      }
    }
  }

  globImpact(p, b, direct) {
    const g = this.game, P = g.player.pos;
    // a direct hit splashes at the player's feet, not in front of the lens
    const sx = direct ? P.x : p.x, sy = direct ? P.y + 0.1 : p.y + 0.1, sz = direct ? P.z : p.z;
    for (let k = 0; k < (direct ? 8 : 18); k++) {
      const a = rand(0, 6.28), sp = rand(1, 3.5);
      g.effects.goo.emit(sx, sy, sz, Math.cos(a) * sp, rand(1, direct ? 2 : 4), Math.sin(a) * sp, rand(0.4, 0.8), 0.1, 0.04, 0x9fdc3a, 1, 0x3b5a10, 1, 12, 0.3, 0);
    }
    g.audio.splat(_t1.copy(p));
    if (direct) {
      g.damagePlayer(b.dmg, b.from);
      g.hud.acid();
      this.addPuddle(P.x, P.z, 1.5, 5, 9, g.world.groundBelow(P.x, P.y, P.z), true);
    } else {
      const d = Math.hypot(p.x - P.x, p.y - (P.y + 0.8), p.z - P.z);
      if (d < 1.7 && !g.player.dead) g.damagePlayer(b.dmg * 0.5, b.from);
      if (b.floor) this.addPuddle(p.x, p.z, 1.5, 5, 9, p.y, true);
    }
  }

  addPuddle(x, z, radius, life, dps, y = 0, local = false) {
    const co = this.game.coop;
    if (!local && co && co.host) co.emit({ t: 'puddle', a: [x, z, radius, life, dps, y] });
    const mat = new THREE.MeshBasicMaterial({ map: this.puddleTex, color: new THREE.Color(0.22, 0.75, 0.06), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const mesh = new THREE.Mesh(this.puddleGeo || (this.puddleGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)), mat);
    mesh.position.set(x, y + 0.035 + Math.random() * 0.01, z);
    mesh.rotation.y = rand(0, 6.28);
    mesh.renderOrder = 2;
    this.scene.add(mesh);
    this.puddles.push({ mesh, x, y, z, radius, life, t: 0, dps, acc: 0 });
  }

  updatePuddles(dt) {
    const g = this.game, P = g.player.pos;
    for (let i = this.puddles.length - 1; i >= 0; i--) {
      const p = this.puddles[i];
      p.t += dt;
      const grow = Math.min(1, p.t / 0.25), fade = Math.min(1, (p.life - p.t) / 1.2);
      p.mesh.scale.set(p.radius * grow * (1 + Math.sin(p.t * 3) * 0.03), 1, p.radius * grow);
      p.mesh.material.opacity = 0.6 * Math.max(0, fade);
      if (Math.random() < dt * 6 * p.radius) {
        const a = rand(0, 6.28), r = rand(0, p.radius * 0.8);
        g.effects.goo.emit(p.x + Math.cos(a) * r, p.y + 0.05, p.z + Math.sin(a) * r, 0, rand(0.3, 0.8), 0, 0.5, 0.06, 0.12, 0x9fdc3a, 0.8, 0x3b5a10, 0, 0, 1, 0);
      }
      if (!g.player.dead && Math.abs(P.y - p.y) < 0.4 && Math.hypot(P.x - p.x, P.z - p.z) < p.radius * 0.85 && fade > 0.2) {
        p.acc += dt;
        if (p.acc > 0.35) { p.acc = 0; g.damagePlayer(p.dps * 0.35, null); }
      }
      if (p.t >= p.life) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.puddles.splice(i, 1);
      }
    }
  }

  scream(z) {
    const g = this.game;
    g.sfxAll('scream', z.headC);
    this.ring(z.pos, 0xb040ff, 15, 0.7);
    let n = 0;
    for (const o of this.alive) {
      if (o !== z && o.pos.distanceTo(z.pos) < 15) { o.buffT = 6; n++; }
    }
    const d = z.pos.distanceTo(g.player.pos);
    g.player.addShake(clamp(0.5 - d / 40, 0, 0.5));
    if (n > 0) g.feedAll('A Screamer enraged the horde!', 'event');
  }

  summon(z) {
    const g = this.game;
    g.sfxAll('roar', z.headC, 0.8);
    this.ring(z.pos, 0xd040ff, 9, 0.8);
    for (let i = 0; i < 4; i++) {
      const a = z.yaw + Math.PI + (i - 1.5) * 0.7;
      const pos = _t1.set(z.pos.x + Math.sin(a) * 2.2, z.baseY, z.pos.z + Math.cos(a) * 2.2);
      g.world.collide(pos, 0.4, z.baseY, 2, false);
      const c = this.spawn('ghoul', pos, z.scales);
      c.yaw = z.yaw;
      for (let k = 0; k < 10; k++) g.effects.add.emit(pos.x, pos.y + rand(0.2, 1.6), pos.z, rand(-1, 1), rand(0.5, 2), rand(-1, 1), 0.6, 0.4, 0.05, 0xd040ff, 0.8, 0x6010a0, 0, 0, 1, 0);
    }
    g.feedAll('The Hive Queen summons her brood!', 'event');
  }

  ring(pos, color, size, life) {
    const co = this.game.coop;
    if (co && co.host) co.emit({ t: 'ring', p: [pos.x, pos.y, pos.z], c: color, s: size, l: life });
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(pos.x, pos.y + 0.25, pos.z);
    this.scene.add(mesh);
    this.fx.push({ mesh, t: 0, life, size });
  }

  updateFx(dt) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const x = this.fx[i];
      x.t += dt;
      const u = x.t / x.life;
      const s = 0.5 + x.size * (1 - Math.pow(1 - Math.min(1, u), 3));
      x.mesh.scale.set(s, 1, s);
      x.mesh.material.opacity = 0.6 * Math.max(0, 1 - u);
      if (u >= 1) {
        this.scene.remove(x.mesh);
        x.mesh.material.dispose();
        this.fx.splice(i, 1);
      }
    }
  }
}
