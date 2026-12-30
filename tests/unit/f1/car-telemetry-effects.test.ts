import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  createF1CarTelemetryController,
  createF1StudioStage,
} from '@/src/components/effects/f1CarTelemetryEffects';

describe('F1 Car Telemetry & Studio Stage Effects', () => {
  it('toggles visibility, updates uniforms, and disposes studio stage idempotently', () => {
    const scene = new THREE.Scene();
    const stage = createF1StudioStage(scene);

    expect(scene.children).toContain(stage.mesh);
    expect(stage.mesh.visible).toBe(false);

    stage.update({
      time: 1.5,
      reveal: 0.85,
      explodeAmount: 0.25,
      holdIntensity: 0.6,
      carX: 0,
      carZ: 0,
      carYaw: Math.PI * 0.25,
      floorY: -10.03,
      scale: 12.8,
    });

    expect(stage.mesh.visible).toBe(true);
    expect(stage.mesh.position.y).toBeCloseTo(-10.005);
    expect(stage.mesh.material.uniforms.uReveal.value).toBeCloseTo(0.85);
    expect(stage.mesh.material.uniforms.uExplode.value).toBeCloseTo(0.25);
    expect(stage.mesh.material.uniforms.uHold.value).toBeCloseTo(0.6);

    stage.update({
      time: 2.0,
      reveal: 0,
      explodeAmount: 0,
      holdIntensity: 0,
      carX: 0,
      carZ: 0,
      carYaw: 0,
      floorY: -10.03,
      scale: 12.8,
    });
    expect(stage.mesh.visible).toBe(false);

    const geoDispose = vi.spyOn(stage.mesh.geometry, 'dispose');
    const matDispose = vi.spyOn(stage.mesh.material, 'dispose');
    stage.dispose();
    stage.dispose();
    expect(geoDispose).toHaveBeenCalledTimes(1);
    expect(matDispose).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(stage.mesh);
  });

  it('animates safety lights, brake disc glow, and exhaust heat, and restores materials on dispose', () => {
    const root = new THREE.Group();
    const safetyMat = new THREE.MeshStandardMaterial({
      name: 'Safety light',
      emissive: new THREE.Color(0x550000),
      emissiveIntensity: 1.0,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      name: 'Brake_Disc_Carbon',
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
    });
    const exhaustMat = new THREE.MeshStandardMaterial({
      name: 'Heat stain',
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
    });
    const geo = new THREE.BoxGeometry(1, 1, 1);
    root.add(
      new THREE.Mesh(geo, safetyMat),
      new THREE.Mesh(geo, brakeMat),
      new THREE.Mesh(geo, exhaustMat),
    );

    const controller = createF1CarTelemetryController();
    controller.bind(root);

    for (let i = 0; i < 60; i += 1) {
      controller.update({
        time: i / 60,
        delta: 1 / 60,
        racingSpeed: 0.8,
        holdIntensity: 1.0,
        reducedMotion: false,
      });
    }

    expect(safetyMat.emissiveIntensity).toBeGreaterThan(1.0);
    expect(brakeMat.emissiveIntensity).toBeGreaterThan(1.5);
    expect(exhaustMat.emissiveIntensity).toBeGreaterThan(0.5);

    controller.dispose();
    expect(safetyMat.emissiveIntensity).toBe(1.0);
    expect(brakeMat.emissiveIntensity).toBe(0.0);
    expect(exhaustMat.emissiveIntensity).toBe(0.0);

    geo.dispose();
    safetyMat.dispose();
    brakeMat.dispose();
    exhaustMat.dispose();
  });

  it('opens the rear wing DRS pivots on car-hold and closes them smoothly on release', () => {
    const root = new THREE.Group();
    const lowerFlap = new THREE.Group();
    lowerFlap.name = 'RearWingDRS_LowerFlapPivot';
    const upperFlap = new THREE.Group();
    upperFlap.name = 'RearWingDRS_UpperFlapPivot';
    const actuatorLink = new THREE.Group();
    actuatorLink.name = 'RearWingDRS_ActuatorLinkPivot';
    root.add(lowerFlap, upperFlap, actuatorLink);

    const controller = createF1CarTelemetryController();
    controller.bind(root);

    // Hold car -> flaps open (negative X rotation lifts leading edge)
    for (let i = 0; i < 45; i += 1) {
      controller.update({
        time: i / 60,
        delta: 1 / 60,
        racingSpeed: 0,
        holdIntensity: 1.0,
        reducedMotion: false,
      });
    }
    expect(lowerFlap.rotation.x).toBeLessThan(-0.35);
    expect(upperFlap.rotation.x).toBeLessThan(-0.45);
    expect(actuatorLink.rotation.x).toBeLessThan(-0.18);

    // Release car -> flaps snap cleanly back to closed rest pose
    for (let i = 0; i < 60; i += 1) {
      controller.update({
        time: 1 + i / 60,
        delta: 1 / 60,
        racingSpeed: 0,
        holdIntensity: 0,
        reducedMotion: false,
      });
    }
    expect(Math.abs(lowerFlap.rotation.x)).toBeLessThan(0.01);
    expect(Math.abs(upperFlap.rotation.x)).toBeLessThan(0.01);
    expect(Math.abs(actuatorLink.rotation.x)).toBeLessThan(0.01);

    controller.dispose();
    expect(lowerFlap.rotation.x).toBe(0);
    expect(upperFlap.rotation.x).toBe(0);
    expect(actuatorLink.rotation.x).toBe(0);
  });
});
