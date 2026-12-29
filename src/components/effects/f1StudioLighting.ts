import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

export interface F1StudioLighting {
  group: THREE.Group;
  key: THREE.RectAreaLight;
  update: (holdIntensity: number) => void;
  dispose: () => void;
}

const HOLD_LIGHT_BOOST = 0.22;
let rectAreaUniformsInitialized = false;

const ensureRectAreaLightUniforms = () => {
  if (rectAreaUniformsInitialized) return;
  rectAreaUniformsInitialized = true;
  try {
    RectAreaLightUniformsLib.init();
  } catch {
    // Allow pure Node contract tests without full WebGL context to proceed safely.
  }
};

export const createF1StudioLighting = (scene: THREE.Scene): F1StudioLighting => {
  ensureRectAreaLightUniforms();

  const group = new THREE.Group();
  const key = new THREE.RectAreaLight(0xfff5e4, 5.6, 22, 7);
  key.position.set(0, 13, 9);
  key.lookAt(0, 0, 0);

  const leftRim = new THREE.DirectionalLight(0xcbe8ff, 2.2);
  leftRim.position.set(-14, 7, -8);

  const rightRim = new THREE.DirectionalLight(0xffe1b8, 1.9);
  rightRim.position.set(14, 6, -6);

  const frontFill = new THREE.DirectionalLight(0xe8f5ff, 0.72);
  frontFill.position.set(0, 3, 18);

  group.add(key, leftRim, rightRim, frontFill);
  scene.add(group);

  let disposed = false;
  return {
    group,
    key,
    update: (holdIntensity) => {
      const boost = 1 + THREE.MathUtils.clamp(holdIntensity, 0, 1) * HOLD_LIGHT_BOOST;
      key.intensity = 5.6 * boost;
      leftRim.intensity = 2.2 * boost;
      rightRim.intensity = 1.9 * boost;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      scene.remove(group);
      key.dispose();
      leftRim.dispose();
      rightRim.dispose();
      frontFill.dispose();
    },
  };
};
