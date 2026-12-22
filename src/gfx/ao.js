// Ambient occlusion from the depth buffer: darkens creases and the contact between objects and the
// ground. Computed at half resolution, blurred along surfaces, then multiplied over the frame.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH = /* glsl */ `
uniform float uNear, uFar;
float viewZ(float d) { return uNear * uFar / (uFar - d * (uFar - uNear)); }
`;

const AO_FS = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uTexel, uProj;
uniform float uRadius, uStrength;
varying vec2 vUv;
${DEPTH}
vec3 posAt(vec2 uv) {
  float z = viewZ(texture2D(tDepth, uv).x);
  return vec3((uv * 2.0 - 1.0) * uProj * z, -z);
}
void main() {
  float d = texture2D(tDepth, vUv).x;
  float z = viewZ(d);
  if (d >= 1.0 || z > 55.0) { gl_FragColor = vec4(1.0, min(z, 1000.0), 0.0, 1.0); return; }
  vec3 p = posAt(vUv);
  // normal from the neighbour on each side that lies on the same surface
  vec3 l = p - posAt(vUv - vec2(uTexel.x, 0.0)), r = posAt(vUv + vec2(uTexel.x, 0.0)) - p;
  vec3 b = p - posAt(vUv - vec2(0.0, uTexel.y)), t = posAt(vUv + vec2(0.0, uTexel.y)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  float rot = 6.2832 * fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  float rad = min(uRadius / (z * uProj.y * 2.0), 0.22); // radius on screen (fraction of the height)
  float asp = uTexel.x / uTexel.y, occ = 0.0;
  for (int i = 0; i < 14; i++) {
    float k = (float(i) + 0.5) / 14.0, a = rot + float(i) * 2.39996;
    vec2 o = vec2(cos(a) * asp, sin(a)) * rad * k;
    vec3 v = posAt(vUv + o) - p;
    float vv = dot(v, v);
    occ += max(dot(v, n) - 0.012 - 0.0025 * z, 0.0) / (vv + 0.03) * smoothstep(uRadius * uRadius * 1.8, 0.0, vv);
  }
  float ao = pow(max(1.0 - occ * uStrength / 14.0, 0.0), 1.3);
  gl_FragColor = vec4(mix(ao, 1.0, smoothstep(28.0, 55.0, z)), z, 0.0, 1.0);
}`;

const BLUR_FS = /* glsl */ `
uniform sampler2D tAO;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  float z = texture2D(tAO, vUv).g, s = 0.0, w = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 t = texture2D(tAO, vUv + vec2(float(x), float(y)) * uTexel).rg;
    float k = max(0.0, 1.0 - abs(t.g - z) / (0.06 + z * 0.03)) + 1e-4;
    s += t.r * k; w += k;
  }
  gl_FragColor = vec4(s / w, z, 0.0, 1.0);
}`;

const MIX_FS = /* glsl */ `
uniform sampler2D tDiffuse, tAO, tDepth;
uniform vec2 uTexel;
varying vec2 vUv;
${DEPTH}
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  float z = viewZ(texture2D(tDepth, vUv).x), s = 0.0, w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 t = texture2D(tAO, vUv + (vec2(float(i & 1), float(i >> 1)) - 0.5) * uTexel).rg;
    float k = max(0.0, 1.0 - abs(t.g - z) / (0.1 + z * 0.05)) + 1e-3;
    s += t.r * k; w += k;
  }
  // lamps, neon and fire give their own light: leave them alone
  float ao = mix(s / w, 1.0, smoothstep(0.7, 2.0, max(c.r, max(c.g, c.b))));
  gl_FragColor = vec4(c.rgb * ao, c.a);
}`;

export class AOPass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera;
    const rt = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.a = rt();
    this.b = rt();
    const U = (this.shared = { uNear: { value: camera.near }, uFar: { value: camera.far }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() } });
    const mat = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms: { ...U, ...uniforms }, depthTest: false, depthWrite: false }));
    this.qAO = mat(AO_FS, { uProj: { value: new THREE.Vector2() }, uRadius: { value: 0.75 }, uStrength: { value: 2.6 } });
    this.qBlur = mat(BLUR_FS, { tAO: { value: this.a.texture } });
    this.qMix = mat(MIX_FS, { tAO: { value: this.b.texture }, tDiffuse: { value: null } });
  }
  setSize(w, h) {
    const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1);
    this.a.setSize(W, H);
    this.b.setSize(W, H);
    this.shared.uTexel.value.set(1 / W, 1 / H);
  }
  render(renderer, writeBuffer, readBuffer) {
    const c = this.camera, th = Math.tan(THREE.MathUtils.degToRad(c.fov / c.zoom) / 2);
    this.shared.tDepth.value = readBuffer.depthTexture;
    this.qAO.material.uniforms.uProj.value.set(th * c.aspect, th);
    renderer.setRenderTarget(this.a);
    this.qAO.render(renderer);
    renderer.setRenderTarget(this.b);
    this.qBlur.render(renderer);
    this.qMix.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.qMix.render(renderer);
  }
}
