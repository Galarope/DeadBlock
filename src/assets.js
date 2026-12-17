import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = import.meta.env.BASE_URL;

// Models come from the public asset libraries of three.js and Babylon.js:
//   three.js examples : Soldier.glb
//   Babylon.js assets : Xbot.glb, HVGirl.glb, ExplodingBarrel.glb, car.glb, TrafficCone
// Textures: asphalt (PolyHaven via Babylon), cobblestone/crate/wood/flare (Babylon), brick/spark (three.js)
export async function loadAssets(onProgress) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress?.(loaded / total);
  const gltf = new GLTFLoader(manager);
  const tl = new THREE.TextureLoader(manager);

  const model = (name) => gltf.loadAsync(BASE + 'models/' + name);
  const tex = (name, srgb = true) =>
    tl.loadAsync(BASE + 'textures/' + name).then((t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      return t;
    });

  const [xbot, girl, soldier, barrel, car, cone, asphalt, cobble, brick, crate, wood, flare, spark] = await Promise.all([
    model('Xbot.glb'),
    model('HVGirl.glb'),
    model('Soldier.glb'),
    model('ExplodingBarrel.glb'),
    model('car.glb'),
    model('cone/TrafficCone.gltf'),
    tex('asphalt_02_diff_1k.jpg'),
    tex('floor.png'),
    tex('brick_diffuse.jpg'),
    tex('crate.png'),
    tex('wood.jpg'),
    tex('Flare2.png'),
    tex('spark1.png'),
  ]);

  // Strip any lights shipped inside the props (they would change light counts).
  for (const g of [barrel, car, cone]) {
    const lights = [];
    g.scene.traverse((o) => o.isLight && lights.push(o));
    lights.forEach((l) => l.parent.remove(l));
  }

  return {
    models: { xbot, girl, soldier, barrel, car, cone },
    tex: { asphalt, cobble, brick, crate, wood, flare, spark },
  };
}

/** Clone a static prop and normalise it so its largest horizontal size (or height) equals `size`. */
export function normalizedProp(scene, { height = null, length = null } = {}) {
  const obj = scene.clone(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  let s = 1;
  if (height) s = height / size.y;
  else if (length) s = length / Math.max(size.x, size.z);
  const wrap = new THREE.Group();
  obj.position.sub(new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2));
  const inner = new THREE.Group();
  inner.add(obj);
  inner.scale.setScalar(s);
  wrap.add(inner);
  wrap.userData.size = size.multiplyScalar(s);
  return wrap;
}
