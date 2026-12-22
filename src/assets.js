import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = import.meta.env.BASE_URL;

// Models come from the public asset libraries of three.js and Babylon.js:
//   three.js examples : Soldier.glb
//   Babylon.js assets : Xbot.glb, HVGirl.glb, ExplodingBarrel.glb, TrafficCone
// Textures: asphalt, pavement, brick, concrete and painted metal (Poly Haven, CC0), crate/wood/flare (Babylon), spark (three.js)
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

  /** Poly Haven set: colour, normal (GL) and packed occlusion / roughness / metalness. */
  const set = async (name, colour = true) => {
    const [map, nor, arm] = await Promise.all([colour ? tex(name + '_diff_1k.jpg') : null, tex(name + '_nor_gl_1k.jpg', false), tex(name + '_arm_1k.jpg', false)]);
    return { map, nor, arm };
  };
  const pbrReady = Promise.all([set('asphalt_02'), set('concrete_pavement'), set('red_brick_03'), set('concrete_wall_006'), set('green_metal_rust', false)]);

  const [xbot, girl, soldier, barrel, cone, crate, wood, flare, spark] = await Promise.all([
    model('Xbot.glb'),
    model('HVGirl.glb'),
    model('Soldier.glb'),
    model('ExplodingBarrel.glb'),
    model('cone/TrafficCone.gltf'),
    tex('crate.png'),
    tex('wood.jpg'),
    tex('Flare2.png'),
    tex('spark1.png'),
  ]);

  const [asphalt, pavement, brick, concrete, metal] = await pbrReady;

  // Strip any lights shipped inside the props (they would change light counts).
  for (const g of [barrel, cone]) {
    const lights = [];
    g.scene.traverse((o) => o.isLight && lights.push(o));
    lights.forEach((l) => l.parent.remove(l));
  }

  return {
    models: { xbot, girl, soldier, barrel, cone },
    tex: { crate, wood, flare, spark },
    pbr: { asphalt, pavement, brick, concrete, metal },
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
