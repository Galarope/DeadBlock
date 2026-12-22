// Mirror of the scene in the ground plane (y = 0) for wet streets and polished floors. Rendered small,
// with mipmaps: the ground shader picks a blurrier level where the surface is rougher.
import * as THREE from 'three';
import { mistUniforms } from './mist.js';

export const reflUniforms = {
  tRefl: { value: null },
  uReflMat: { value: new THREE.Matrix4() },
  uReflOn: { value: 0 },
};

// animated bodies are the expensive part: only the closest ones are reflected
const ZOMBIE_RANGE = 20, ZOMBIE_MAX = 12;
const _rot = new THREE.Matrix4(), _t = new THREE.Vector3(), _q = new THREE.Vector4(), _plane = new THREE.Plane(), _cp = new THREE.Vector4();
const _up = new THREE.Vector3(0, 1, 0), _on = new THREE.Vector3(0, 0.05, 0);

export class GroundReflection {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cam = new THREE.PerspectiveCamera();
    this.enabled = false;
    this.hidden = [];
    reflUniforms.tRefl.value = this.rt.texture;
  }

  setSize(w, h) {
    this.rt.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
  }

  /** hide: objects that must not show up (the ground itself, rain...). zombies: list of { root, pos }. */
  render(renderer, scene, camera, hide, zombies) {
    reflUniforms.uReflOn.value = 0;
    if (!this.enabled) return;
    camera.updateMatrixWorld();
    const c = this.cam, P = camera.position;
    _rot.extractRotation(camera.matrixWorld);
    c.position.set(P.x, -P.y, P.z);
    c.up.set(0, 1, 0).applyMatrix4(_rot);
    c.up.y *= -1;
    _t.set(0, 0, -1).applyMatrix4(_rot);
    c.lookAt(P.x + _t.x, -(P.y + _t.y), P.z + _t.z);
    c.near = camera.near;
    c.far = camera.far;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    reflUniforms.uReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // oblique near plane: nothing below the ground gets into the mirror (Lengyel)
    _plane.setFromNormalAndCoplanarPoint(_up, _on).applyMatrix4(c.matrixWorldInverse);
    _cp.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
    const e = c.projectionMatrix.elements;
    _q.set((Math.sign(_cp.x) + e[8]) / e[0], (Math.sign(_cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    _cp.multiplyScalar(2 / _cp.dot(_q));
    e[2] = _cp.x; e[6] = _cp.y; e[10] = _cp.z + 1; e[14] = _cp.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const H = this.hidden;
    H.length = 0;
    const off = (o) => { if (o && o.visible) { o.visible = false; H.push(o); } };
    for (const o of hide) off(o);
    for (const z of zombies) z.mirrorD = (z.pos.x - P.x) ** 2 + (z.pos.z - P.z) ** 2;
    zombies.sort((a, b) => a.mirrorD - b.mirrorD);
    zombies.forEach((z, i) => { if (i >= ZOMBIE_MAX || z.mirrorD > ZOMBIE_RANGE * ZOMBIE_RANGE) off(z.root); });
    const sm = renderer.shadowMap.autoUpdate, mist = mistUniforms.uMist.value.x;
    renderer.shadowMap.autoUpdate = false; // last frame's shadows are good enough here
    mistUniforms.uMist.value.x = 0;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = sm;
    mistUniforms.uMist.value.x = mist;
    for (const o of H) o.visible = true;
    reflUniforms.uReflOn.value = 1;
  }
}
