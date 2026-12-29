import * as THREE from 'three';
import { COLORS, HAIRLINE_COUNT, TOTAL_LINES } from './showroom-constants';
import {
  createIdempotentDisposer,
  createShowroomResource,
  notifySetupCheckpoint,
  type ShowroomFactoryOptions,
} from './showroom-resource-lifecycle';

export interface TrackDatum {
  x: number;
  y: number;
  z: number;
  speedMultiplier: number;
  length: number;
  width: number;
  isVertical: boolean;
}

export interface ShowroomTrack {
  mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  data: TrackDatum[];
  scratch: THREE.Object3D;
  material: THREE.MeshBasicMaterial;
  dispose: () => void;
}

export const createShowroomTrack = (options?: ShowroomFactoryOptions): ShowroomTrack => {
  return createShowroomResource((own) => {
  // Base geometry: simple thin plane. We will scale it in instanceMatrix.
  const hairGeo = own(new THREE.PlaneGeometry(1, 1));
  notifySetupCheckpoint(options, 'geometry-ready');
  // Move pivot to front edge so they scale from camera outwards nicely
  hairGeo.translate(0, 0, -0.5);

  const hairMat = own(new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
  }));
  notifySetupCheckpoint(options, 'material-ready');

  const hairMesh = new THREE.InstancedMesh(hairGeo, hairMat, TOTAL_LINES);
  notifySetupCheckpoint(options, 'object-ready');

  // The road needs to stay locked to the car's bottom, no matter the progress
  hairMesh.position.y = -10.05;

  const hairData: TrackDatum[] = [];
  const dummyHair = new THREE.Object3D();

  for (let i = 0; i < TOTAL_LINES; i++) {
      const isVertical = i >= HAIRLINE_COUNT;

      let x, y, z;
      let c: THREE.Color;
      const rng = Math.random();

      if (!isVertical) {
          // -- GROUND LINES --
          // Spread X: distribute smoothly across track width without stacking into a blown-out white bar
          const xDist = 0.8 + Math.pow(Math.random(), 2.15) * 44.2;
          x = Math.random() < 0.5 ? xDist : -xDist;
          y = 0; // Flat on the road

          // Oracle Red Bull Racing F1 telemetry track palette
          if (Math.abs(x) < 4) {
               // Center racing line: crisp titanium hairlines with championship gold apex tracers
               c = rng > 0.82 ? COLORS.yellow : rng > 0.55 ? new THREE.Color('#8cd8ff') : new THREE.Color('#dbeafe');
          } else if (x < -2) {
              // Left aero wake: electric ice-cyan to deep Oracle cobalt
              c = new THREE.Color().lerpColors(new THREE.Color('#38d4ff'), new THREE.Color('#0044cc'), Math.abs(x) / 45);
          } else if (x > 2) {
              // Right DRS/kerb lane: Red Bull racing crimson blending into championship gold
              c = rng > 0.70
                ? new THREE.Color().lerpColors(new THREE.Color('#FFB800'), new THREE.Color('#E10600'), Math.abs(x) / 45)
                : new THREE.Color().lerpColors(new THREE.Color('#ff2b2b'), new THREE.Color('#7a0014'), Math.abs(x) / 45);
          } else {
               c = COLORS.white;
          }
      } else {
          // -- SIDE WALL LINES --
          // Like a U-shaped half-pipe. They run parallel to the road (pointing down Z),
          // but their positions curve up the side walls.
          const wallCurveX = 30 + Math.random() * 25; // How far out they are (X)
          x = Math.random() < 0.5 ? wallCurveX : -wallCurveX;
          // Curve up into the sky. The further out (X), the higher (Y)
          const curveFactor = Math.abs(x) - 30; // 0 to 25
          y = Math.pow(Math.random(), 2.0) * (curveFactor * 8);

          if (x < 0) {
               // Left wall: electric cobalt blue
               c = new THREE.Color().lerpColors(new THREE.Color('#0088ff'), new THREE.Color('#001855'), y / 200);
          } else {
               // Right wall: Red Bull crimson-amber energy wall
               c = new THREE.Color().lerpColors(new THREE.Color('#e10600'), new THREE.Color('#4a0a10'), y / 200);
          }
      }

      z = (Math.random() - 0.5) * 800; // Deep back to right behind camera

      // Variance
      // Very long lines to create continuous feel without gaps
      const length = 100 + Math.random() * 300;

      // Fine hairlines: razor-sharp telemetry streaks without additive center blowout
      let width;
      if (!isVertical && Math.abs(x) < 3.5 && rng > 0.96) {
           width = 0.35 + Math.random() * 0.45; // Subtle center accent streaks
      } else {
           width = 0.04 + Math.random() * 0.24;
      }

      const speedMultiplier = 0.5 + Math.random() * 0.8;

      // Apply
      dummyHair.position.set(x, y, z);

      // ALL lines point straight forward along the Z axis (parallel to the ground)!
      dummyHair.rotation.set(-Math.PI / 2, 0, 0);

      // If it's a wall line, we tilt its face towards the camera (rotating around its roll axis, which is now World Z)
      if (isVertical) {
           const faceAngle = Math.atan2(y + 10, Math.abs(x));
           dummyHair.rotateY(x < 0 ? -faceAngle : faceAngle);
      }

      dummyHair.scale.set(width, length, 1);
      dummyHair.updateMatrix();
      hairMesh.setMatrixAt(i, dummyHair.matrix);
      hairMesh.setColorAt(i, c);

      hairData.push({ x, y, z, speedMultiplier, length, width, isVertical });
  }
  hairMesh.instanceMatrix.needsUpdate = true;
  if (hairMesh.instanceColor) hairMesh.instanceColor.needsUpdate = true;

  const dispose = createIdempotentDisposer([hairGeo, hairMat]);
  notifySetupCheckpoint(options, 'setup-complete');

  return {
    mesh: hairMesh,
    data: hairData,
    scratch: dummyHair,
    material: hairMat,
    dispose,
  };
  });
};
