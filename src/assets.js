import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadSounds } from './audio.js';
import { addLods, lighten } from './gfx/lod.js';
import { loadProps } from './gfx/props.js';

const BASE = import.meta.env.BASE_URL;

// Models, textures, icons, sounds and music are free assets made without generative AI.
// Every one is listed with its creator and license in CREDITS.md (also shown in the menu):
// add a line there with any new file.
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

  /** A texture that is not a colour map (normals...). */
  const data = (name) => tex(name, false);
  /** Black-and-white icon used to build the pickup boxes. */
  const images = new THREE.ImageLoader(manager);
  const icon = (name) => images.loadAsync(BASE + 'icons/' + name + '.svg');

  /** Poly Haven set: colour, normal (GL) and packed occlusion / roughness / metalness. */
  const set = async (name, colour = true) => {
    const [map, nor, arm] = await Promise.all([colour ? tex(name + '_diff_1k.jpg') : null, tex(name + '_nor_gl_1k.jpg', false), tex(name + '_arm_1k.jpg', false)]);
    return { map, nor, arm };
  };
  const pbrReady = Promise.all([set('asphalt_02'), set('concrete_pavement'), set('red_brick_03'), set('concrete_wall_006'), set('green_metal_rust', false),
    set('Tiles012'), set('OfficeCeiling001'), set('painted_plaster_wall'), set('worn_plaster_wall'), set('painted_metal_shutter'), set('worn_corrugated_iron'), set('denim_fabric', false)]);
  const fxReady = Promise.all([tex('fence.png'), tex('moon.jpg'), data('water_nor.jpg'), tex('fx/smoke.png'), tex('fx/blood.png'), tex('fx/hole.png')]);
  const iconsReady = Promise.all(['ammo', 'health', 'rage', 'bottomless'].map(icon));

  const propsReady = loadProps(gltf);
  const soundsReady = loadSounds().catch((e) => console.warn('sounds unavailable', e));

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

  const [asphalt, pavement, brick, concrete, metal, tiles, ceiling, plaster, wornPlaster, shutter, corrugated, fabric] = await pbrReady;
  const [fence, moon, water, smoke, blood, hole] = await fxReady;
  fence.repeat.set(0.3, 0.3); // the photo shows a fine mesh: bigger diamonds survive the distance
  const [ammo, health, rage, bottomless] = await iconsReady;
  const props = await propsReady;
  await soundsReady;

  await Promise.all([...[xbot, girl, soldier].map((m) => addLods(m.scene)), lighten(barrel.scene, 1800), lighten(cone.scene, 1400)]);

  // Strip any lights shipped inside the props (they would change light counts), and the stray
  // light-bulb mesh that comes with the traffic cone.
  const bulbs = [];
  cone.scene.traverse((o) => o.name === 'Bulb' && bulbs.push(o));
  bulbs.forEach((b) => b.removeFromParent());
  for (const g of [barrel, cone]) {
    const lights = [];
    g.scene.traverse((o) => o.isLight && lights.push(o));
    lights.forEach((l) => l.parent.remove(l));
  }

  return {
    models: { xbot, girl, soldier, barrel, cone },
    tex: { crate, wood, flare, spark, fence, moon, water, smoke, blood, hole },
    icons: { ammo, health, rage, bottomless },
    props,
    pbr: { asphalt, pavement, brick, concrete, metal, tiles, ceiling, plaster, wornPlaster, shutter, corrugated, fabric },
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
