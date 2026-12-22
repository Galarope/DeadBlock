// Ground mist computed in every material's fog step, so it thins out with height and wraps around
// objects. (It used to be two flat planes, which cut a hard line across everything they crossed.)
import * as THREE from 'three';

export const mistUniforms = {
  uMist: { value: new THREE.Vector4(0, 0.8, 0, 0) }, // density at the ground, falloff height, ground level, time
  uMistColor: { value: new THREE.Color(0x404850) },
};

const MIST_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogW;
#endif
`;
const MIST_VERTEX = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogW = cameraPosition + vec3(dot(viewMatrix[0].xyz, mvPosition.xyz), dot(viewMatrix[1].xyz, mvPosition.xyz), dot(viewMatrix[2].xyz, mvPosition.xyz));
#endif
`;
const MIST_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogW;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  uniform vec4 uMist;
  uniform vec3 uMistColor;
  float mistHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float mistNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mistHash(i), mistHash(i + vec2(1.0, 0.0)), f.x), mix(mistHash(i + vec2(0.0, 1.0)), mistHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  // how much mist the view ray crosses: exponential falloff with height, integrated along the ray
  float mistAmount() {
    if (uMist.x <= 0.0) return 0.0;
    vec3 ray = vFogW - cameraPosition;
    float len = length(ray), H = uMist.y;
    float y0 = max(cameraPosition.y - uMist.z, 0.0), y1 = max(vFogW.y - uMist.z, 0.0);
    float dy = y1 - y0, e0 = exp(-y0 / H), e1 = exp(-y1 / H);
    float avg = abs(dy) < 0.02 ? e0 : H * (e0 - e1) / dy;
    vec2 q = (cameraPosition.xz + ray.xz * 0.75) * 0.16, w = vec2(uMist.w * 0.09, uMist.w * -0.05);
    float n = mistNoise(q + w) * 0.65 + mistNoise(q * 2.7 - w * 1.8) * 0.35;
    return 1.0 - exp(-uMist.x * avg * min(len, 60.0) * (0.35 + 1.3 * n));
  }
#endif
`;
/** Additive materials (glows, light shafts) fade out in fog instead of turning into fog-coloured patches. */
const mistFragment = (additive) => /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float mistF = mistAmount();
  ${additive
    ? 'gl_FragColor.rgb *= (1.0 - mistF * 0.6) * (1.0 - fogFactor);'
    : 'gl_FragColor.rgb = mix(mix(gl_FragColor.rgb, uMistColor, mistF), fogColor, fogFactor);'}
#endif
`;

/** Swap a built-in material's fog step for the misty one (call from custom onBeforeCompile hooks too). */
export function mistPatch(sh, mat) {
  if (!sh.vertexShader.includes('#include <fog_vertex>') || !sh.fragmentShader.includes('#include <fog_fragment>')) return;
  sh.vertexShader = sh.vertexShader.replace('#include <fog_pars_vertex>', MIST_PARS_VERTEX).replace('#include <fog_vertex>', MIST_VERTEX);
  sh.fragmentShader = sh.fragmentShader.replace('#include <fog_pars_fragment>', MIST_PARS_FRAGMENT).replace('#include <fog_fragment>', mistFragment(mat && mat.blending === THREE.AdditiveBlending));
  Object.assign(sh.uniforms, mistUniforms);
}

// every material that keeps the default hook gets the patch
THREE.Material.prototype.onBeforeCompile = function (sh) { mistPatch(sh, this); };
const baseKey = THREE.Material.prototype.customProgramCacheKey;
THREE.Material.prototype.customProgramCacheKey = function () { return baseKey.call(this) + (this.blending === THREE.AdditiveBlending ? '+add' : ''); };
