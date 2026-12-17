// Third-person body for the other players in co-op and versus: a procedural soldier carrying their
// current gun, with a walk cycle, crouch, lean, aim pitch and a name tag. In versus the uniform and a
// glowing helmet band take the team colour, and enemy name tags are hidden behind walls.
import * as THREE from 'three';
import { buildGun, disposeGun } from '../weapons/gunModel.js';
import { makeCanvas, canvasTexture, damp } from '../util.js';

// uniform colours: co-op (olive), versus team 0 (blue), team 1 (rust)
const UNIFORMS = {
  n: { jacket: 0x56613f, pants: 0x3b4433, vest: 0x2a3024, helmet: 0x2f3628, band: null },
  0: { jacket: 0x30506f, pants: 0x283444, vest: 0x1b2838, helmet: 0x26364a, band: 0x4aa8ff },
  1: { jacket: 0x74392a, pants: 0x46302a, vest: 0x3a2118, helmet: 0x4a2a1e, band: 0xff7a3a },
};
const MATS = {};
function mats(team) {
  const key = team === 0 || team === 1 ? team : 'n';
  if (MATS[key]) return MATS[key];
  const U = UNIFORMS[key];
  const S = (color, roughness = 0.85, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  MATS[key] = {
    jacket: S(U.jacket), pants: S(U.pants), vest: S(U.vest, 0.7), boot: S(0x141414, 0.6),
    skin: S(0xb98466, 0.65), helmet: S(U.helmet, 0.6, 0.15), glove: S(0x23252a, 0.8), visor: S(0x0a0c10, 0.2, 0.6),
    band: U.band === null ? null : new THREE.MeshBasicMaterial({ color: new THREE.Color(U.band).multiplyScalar(1.6), toneMapped: false }),
  };
  return MATS[key];
}

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

function limb(parent, r, mat) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, 1, 4, 10), mat);
  m.castShadow = true;
  parent.add(m);
  return m;
}
/** Stretch a unit capsule between two points (in the parent's space). */
function setLimb(m, a, b, r) {
  _a.subVectors(b, a);
  const len = _a.length();
  m.position.copy(a).addScaledVector(_a, 0.5);
  if (len > 1e-5) m.quaternion.setFromUnitVectors(UP, _a.multiplyScalar(1 / len));
  m.scale.set(1, Math.max(0.01, (len - r) / 1), 1);
}

function nameTag(text, enemy = false) {
  const [c, g] = makeCanvas(256, 64);
  g.font = 'bold 34px Bahnschrift, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(0,0,0,.85)';
  g.strokeText(text, 128, 32);
  g.fillStyle = enemy ? '#ff6a5a' : '#7dffa0';
  g.fillText(text, 128, 32);
  // allies show through walls; enemies don't (no wallhack)
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: canvasTexture(c), depthTest: enemy, transparent: true }));
  sp.scale.set(0.9, 0.225, 1);
  sp.renderOrder = 10;
  return sp;
}

export class Avatar {
  /** opts: { team: 0 | 1, enemy } in versus. */
  constructor(scene, name, opts = {}) {
    const M = mats(opts.team);
    this.scene = scene;
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // tips over when dead
    this.root.add(this.body);
    // legs
    this.legs = [limb(this.body, 0.085, M.pants), limb(this.body, 0.085, M.pants)];
    this.boots = [0, 1].map(() => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.1, 0.27), M.boot);
      b.castShadow = true;
      this.body.add(b);
      return b;
    });
    // upper body pivots at the hips
    this.upper = new THREE.Group();
    this.body.add(this.upper);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.36, 4, 12), M.jacket);
    torso.scale.set(1.1, 1, 0.75);
    torso.position.y = 0.33;
    torso.castShadow = true;
    this.upper.add(torso);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.27), M.vest);
    vest.position.y = 0.4;
    vest.castShadow = true;
    this.upper.add(vest);
    this.headG = new THREE.Group();
    this.headG.position.y = 0.72;
    this.upper.add(this.headG);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), M.skin);
    head.scale.set(0.9, 1.05, 0.95);
    this.headG.add(head);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), M.helmet);
    helmet.position.y = 0.025;
    this.headG.add(helmet);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.045, 0.05), M.visor);
    visor.position.set(0, 0.01, -0.1);
    this.headG.add(visor);
    if (M.band) {
      // glowing team band round the helmet: readable at night from any side
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.137, 0.014, 6, 24).rotateX(Math.PI / 2), M.band);
      band.position.y = 0.03;
      this.headG.add(band);
    }
    // aim group: gun and forearms pitch with the view
    this.aim = new THREE.Group();
    this.aim.position.set(0, 0.55, 0);
    this.upper.add(this.aim);
    this.arms = [limb(this.upper, 0.06, M.jacket), limb(this.upper, 0.06, M.jacket), limb(this.upper, 0.05, M.jacket), limb(this.upper, 0.05, M.jacket)];
    this.hands = [0, 1].map(() => {
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), M.glove);
      this.aim.add(h);
      return h;
    });
    this.tag = nameTag(name, !!opts.enemy);
    this.tag.position.y = 2.15;
    this.root.add(this.tag);
    this.gun = null;
    this.gunKey = '';
    this.phase = 0;
    this.crouchK = 0;
    this.deadK = 0;
    this.prev = new THREE.Vector3();
    this.speed = 0;
    scene.add(this.root);
  }

  setGun(id, loadout) {
    const key = id + JSON.stringify(loadout || {});
    if (key === this.gunKey) return;
    this.gunKey = key;
    if (this.gun) { this.aim.remove(this.gun.group); disposeGun(this.gun.group); }
    this.gun = null;
    if (!id) return;
    try {
      this.gun = buildGun(id, { optic: 'iron', muzzle: 'none', barrel: 'std', under: 'none', mag: 'std', ammo: 'fmj', ...(loadout || {}) }, { arms: false });
    } catch (e) { return; }
    const g = this.gun.group;
    g.scale.setScalar(1.25);
    g.position.set(0.13, 0.02, -0.28);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = true; } });
    if (this.gun.info.laser) this.gun.info.laser.visible = false;
    this.aim.add(g);
  }

  /** Muzzle of the carried gun in world space (for remote shot tracers). */
  muzzle(out) {
    if (!this.gun) return out.copy(this.root.position).setY(this.root.position.y + 1.45);
    this.root.updateMatrixWorld(true);
    return this.gun.group.localToWorld(out.copy(this.gun.info.muzzle));
  }

  /** Hit volumes in world space (versus): head sphere, body capsule, legs capsule. */
  hitShapes() {
    const H = this._hs || (this._hs = { head: new THREE.Vector3(), b0: new THREE.Vector3(), b1: new THREE.Vector3(), l0: new THREE.Vector3(), l1: new THREE.Vector3() });
    this.root.updateMatrixWorld(true);
    this.headG.getWorldPosition(H.head);
    this.upper.localToWorld(H.b0.set(0, 0.12, 0));
    this.upper.localToWorld(H.b1.set(0, 0.55, 0));
    H.l0.set(this.root.position.x, this.root.position.y + 0.15, this.root.position.z);
    this.upper.localToWorld(H.l1.set(0, 0, 0));
    return H;
  }

  update(dt, s) {
    const r = this.root;
    r.position.set(s.x, s.y, s.z);
    r.rotation.y = s.yaw;
    // walk speed from the movement since last frame
    const mv = Math.hypot(s.x - this.prev.x, s.z - this.prev.z) / Math.max(dt, 1e-3);
    this.prev.set(s.x, s.y, s.z);
    this.speed = damp(this.speed, Math.min(mv, 9), 8, dt);
    this.phase += dt * this.speed * 2.1;
    this.crouchK = damp(this.crouchK, s.crouch ? 1 : 0, 10, dt);
    this.deadK = damp(this.deadK, s.dead ? 1 : 0, 4, dt);
    this.body.rotation.x = -this.deadK * Math.PI / 2;
    this.body.position.y = this.deadK * 0.25;
    this.tag.visible = !s.dead;

    const hipY = 0.95 - this.crouchK * 0.42;
    const sw = Math.min(1, this.speed / 4) * 0.5;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const a = Math.sin(this.phase + (i ? Math.PI : 0)) * sw;
      const hip = _b.set(side * 0.11, hipY, 0);
      const foot = new THREE.Vector3(side * 0.12, 0.08, Math.sin(a) * 0.5 - this.crouchK * 0.18);
      foot.y += Math.max(0, Math.cos(this.phase + (i ? Math.PI : 0))) * sw * 0.18;
      // knee bends forward when crouched
      setLimb(this.legs[i], hip, foot, 0.085);
      this.boots[i].position.set(foot.x, foot.y - 0.03, foot.z - 0.05);
    }
    const u = this.upper;
    u.position.y = hipY;
    u.rotation.z = -s.lean * 0.35;
    u.rotation.x = -this.crouchK * 0.25;
    this.headG.rotation.x = s.pitch * 0.6;
    this.aim.rotation.x = s.pitch * 0.85 + this.crouchK * 0.25;
    this.aim.position.z = s.ads ? -0.05 : 0;

    // arms: shoulders -> hands on the gun grip and handguard
    const g = this.gun;
    const rH = _a.set(0.13, -0.03, -0.24), lH = new THREE.Vector3(0.11, 0.0, g && !g.info.noRightHand ? -0.55 : -0.4);
    if (g && g.info.rightHand) rH.set(0.13 + g.info.rightHand.x * 1.25, 0.02 + g.info.rightHand.y * 1.25, -0.28 + g.info.rightHand.z * 1.25);
    if (g && g.info.support) {
      const at = g.info.support.at;
      lH.set(0.13 + at.x * 1.25, 0.02 + (at.y - 0.03) * 1.25, -0.28 + at.z * 1.25);
    }
    this.hands[0].position.copy(rH);
    this.hands[1].position.copy(lH);
    this.aim.updateMatrix();
    const shR = new THREE.Vector3(0.2, 0.6, 0), shL = new THREE.Vector3(-0.2, 0.6, 0);
    const handR = rH.clone().applyMatrix4(this.aim.matrix), handL = lH.clone().applyMatrix4(this.aim.matrix);
    const elbR = shR.clone().lerp(handR, 0.5).add(new THREE.Vector3(0.1, -0.12, 0.06));
    const elbL = shL.clone().lerp(handL, 0.5).add(new THREE.Vector3(-0.12, -0.12, 0.02));
    setLimb(this.arms[0], shR, elbR, 0.06);
    setLimb(this.arms[1], shL, elbL, 0.06);
    setLimb(this.arms[2], elbR, handR, 0.05);
    setLimb(this.arms[3], elbL, handL, 0.05);
  }

  dispose() {
    this.scene.remove(this.root);
    if (this.gun) disposeGun(this.gun.group);
    this.root.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
      if (o.isSprite) { o.material.map?.dispose(); o.material.dispose(); }
    });
  }
}
