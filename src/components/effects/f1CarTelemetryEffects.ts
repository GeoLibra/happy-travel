import * as THREE from 'three';

export interface F1StudioEnvironmentEffect {
  rebuild: () => void;
  dispose: () => void;
}

/**
 * Builds an art-directed automotive softbox studio PMREM environment synchronously.
 * Synchronous PMREM generation guarantees frame-0 metallic/clearcoat reflections,
 * zero network timing jitter during WebGL lifecycle audits, and deterministic
 * shader prewarming before glitch pulses.
 */
export const createF1StudioEnvironment = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
): F1StudioEnvironmentEffect => {
  let envRenderTarget: THREE.WebGLRenderTarget | null = null;
  let disposed = false;

  const disposeCurrent = () => {
    if (scene.environment === envRenderTarget?.texture) {
      scene.environment = null;
    }
    if (envRenderTarget) {
      envRenderTarget.dispose();
      envRenderTarget = null;
    }
  };

  const build = () => {
    if (disposed) return;
    disposeCurrent();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x060b16);

    const tempGeometries: THREE.BufferGeometry[] = [];
    const tempMaterials: THREE.Material[] = [];

    const addPanel = (
      width: number,
      height: number,
      color: number,
      intensity: number,
      position: [number, number, number],
      lookTarget: [number, number, number],
    ) => {
      const geo = new THREE.PlaneGeometry(width, height);
      const col = new THREE.Color(color).multiplyScalar(intensity);
      const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(position[0], position[1], position[2]);
      mesh.lookAt(lookTarget[0], lookTarget[1], lookTarget[2]);
      envScene.add(mesh);
      tempGeometries.push(geo);
      tempMaterials.push(mat);
    };

    // Main overhead automotive softbox strip (creates sleek longitudinal specular line along nose & sidepods)
    addPanel(22, 6, 0xfff8ee, 3.6, [0, 14, 2], [0, 0, 0]);
    // Secondary overhead rear highlight strip
    addPanel(16, 4.5, 0xdceeff, 2.2, [0, 12, -11], [0, 0, 0]);
    // Left cool studio fill bank (brings out metallic cobalt blue & carbon weave)
    addPanel(18, 8, 0x7fd4ff, 2.3, [-16, 6, 6], [0, 1, 0]);
    // Right warm championship gold/white kicker bank
    addPanel(16, 7, 0xffe0a3, 1.9, [16, 5.5, 7], [0, 1, 0]);
    // Rear Red Bull crimson accent rim panel
    addPanel(14, 5, 0xe10600, 1.6, [-10, 4, -15], [0, 1, 0]);
    // Subtle front low fill card so front wing & nose underside stay legible
    addPanel(14, 4, 0xc8e4ff, 1.25, [0, 2.5, 17], [0, 1, 0]);
    // Ground bounce card
    addPanel(28, 28, 0x16243b, 0.9, [0, -6, 0], [0, 0, 0]);

    let pmrem: THREE.PMREMGenerator | null = null;
    try {
      pmrem = new THREE.PMREMGenerator(renderer);
      envRenderTarget = pmrem.fromScene(envScene, 0.035);
      scene.environment = envRenderTarget.texture;
      if ('environmentIntensity' in scene) {
        (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 1.1;
      }
    } catch {
      disposeCurrent();
    } finally {
      pmrem?.dispose();
      envScene.clear();
      for (const geo of tempGeometries) geo.dispose();
      for (const mat of tempMaterials) mat.dispose();
    }
  };

  build();

  return {
    rebuild: build,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      disposeCurrent();
    },
  };
};

export interface F1StudioStageUpdate {
  time: number;
  reveal: number;
  explodeAmount: number;
  holdIntensity: number;
  carX: number;
  carZ: number;
  carYaw: number;
  floorY: number;
  scale: number;
}

export interface F1StudioStageEffect {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  update: (input: F1StudioStageUpdate) => void;
  dispose: () => void;
}

/**
 * Lightweight grounded contact shadow + F1 pit-box telemetry ring rendered on
 * the studio floor directly beneath the car. Zero extra textures and zero
 * per-frame allocations.
 */
export const createF1StudioStage = (scene: THREE.Scene): F1StudioStageEffect => {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uExplode: { value: 0 },
      uHold: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uReveal;
      uniform float uExplode;
      uniform float uHold;
      varying vec2 vUv;

      void main() {
        // Map plane UV to car-aligned normalized coords (x = width, y = length)
        vec2 p = (vUv - 0.5) * 2.0;

        // 1. Soft chassis contact AO shadow (elongated under floor & diffuser)
        vec2 bodyCoord = vec2(p.x / 0.36, (p.y - 0.03) / 0.72);
        float bodyShadow = exp(-dot(bodyCoord, bodyCoord) * 2.4) * 0.68;

        // 2. Four RB22 wheel contact patch shadows (FL, FR, RL, RR at +/-0.81m, +/-1.70m)
        float wheelShadow = 0.0;
        vec2 wFL = (p - vec2( 0.50,  0.57)) / vec2(0.11, 0.14);
        vec2 wFR = (p - vec2(-0.50,  0.57)) / vec2(0.11, 0.14);
        vec2 wRL = (p - vec2( 0.48, -0.57)) / vec2(0.13, 0.145);
        vec2 wRR = (p - vec2(-0.48, -0.57)) / vec2(0.13, 0.145);
        wheelShadow += exp(-dot(wFL, wFL) * 2.2);
        wheelShadow += exp(-dot(wFR, wFR) * 2.2);
        wheelShadow += exp(-dot(wRL, wRL) * 2.2);
        wheelShadow += exp(-dot(wRR, wRR) * 2.2);
        wheelShadow = clamp(wheelShadow, 0.0, 1.0) * 0.65;

        // Contact shadow softens naturally as exploded parts lift off the floor
        float shadowStrength = clamp(bodyShadow + wheelShadow, 0.0, 0.82) * (1.0 - uExplode * 0.65);

        // 3. Precision F1 Studio Telemetry Ellipse & Pit-Box Halo tightly framing the RB22
        float radial = length(p * vec2(1.02, 1.02));
        float outerRing = smoothstep(0.018, 0.0, abs(radial - 0.90));
        float innerRing = smoothstep(0.010, 0.0, abs(radial - 0.79)) * 0.45;

        // Rotating subtle radar sweep arc on the outer ring
        float angle = atan(p.y, p.x);
        float sweep = 0.5 + 0.5 * cos(angle * 2.0 - uTime * (1.0 + uHold * 3.0));
        float arcMask = smoothstep(0.28, 0.96, sweep);
        float tickMarks = smoothstep(0.86, 0.98, abs(cos(angle * 24.0)))
          * smoothstep(0.028, 0.0, abs(radial - 0.845));

        // Red Bull Racing cyan + gold + crimson telemetry accent colors
        vec3 cyanAccent = vec3(0.22, 0.82, 1.0);
        vec3 goldAccent = vec3(1.0, 0.74, 0.10);
        vec3 redAccent = vec3(0.95, 0.10, 0.05);

        vec3 ringColor = mix(cyanAccent, goldAccent, arcMask * 0.6);
        ringColor = mix(ringColor, redAccent, uHold * 0.55 * (0.5 + 0.5 * sin(angle * 4.0 + uTime * 5.5)));

        float ringIntensity = (outerRing * (0.42 + 0.58 * arcMask) + innerRing + tickMarks * 0.5)
          * (0.42 + uHold * 0.52 + uExplode * 0.30);

        // Radial fade near plane edges so the quad boundary is never visible
        float edgeFade = 1.0 - smoothstep(0.92, 1.0, max(abs(p.x), abs(p.y)));

        // Composite dark contact shadow + luminous telemetry accents cleanly
        float shadowAlpha = shadowStrength * edgeFade * uReveal;
        float glowAlpha = clamp(ringIntensity * edgeFade * uReveal, 0.0, 0.88);
        float totalAlpha = clamp(shadowAlpha + glowAlpha, 0.0, 0.90);
        vec3 finalColor = ringColor * (glowAlpha / max(totalAlpha, 0.001)) * 1.25;

        gl_FragColor = vec4(finalColor, totalAlpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.visible = false;
  mesh.renderOrder = 2;
  scene.add(mesh);

  let disposed = false;
  return {
    mesh,
    update: ({ time, reveal, explodeAmount, holdIntensity, carX, carZ, carYaw, floorY, scale }) => {
      if (disposed) return;
      const clampedReveal = THREE.MathUtils.clamp(reveal, 0, 1);
      mesh.visible = clampedReveal > 0.005;
      if (!mesh.visible) return;

      // Tightly hugs the RB22 footprint (1.9m x 5.03m) so the contact shadow
      // and pit-box telemetry ellipse remain framed inside both desktop & mobile viewports.
      mesh.scale.set(scale * 3.25, scale * 5.95, 1);
      mesh.position.set(carX, floorY + 0.025, carZ);
      mesh.rotation.set(-Math.PI / 2, carYaw, 0, 'YXZ');

      material.uniforms.uTime.value = time;
      material.uniforms.uReveal.value = clampedReveal;
      material.uniforms.uExplode.value = THREE.MathUtils.clamp(explodeAmount, 0, 1);
      material.uniforms.uHold.value = THREE.MathUtils.clamp(holdIntensity, 0, 1);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
};

export interface F1CarTelemetryController {
  bind: (carRoot: THREE.Object3D | null) => void;
  update: (input: {
    time: number;
    delta: number;
    racingSpeed: number;
    holdIntensity: number;
    reducedMotion: boolean;
  }) => void;
  dispose: () => void;
}

/**
 * Animates authentic F1 car emissive telemetry on existing RB22 materials:
 *  - FIA Rear Rain / ERS Safety Lights (`Safety light`): crisp ~4Hz telemetry flash when active
 *  - Carbon-Ceramic Brake Discs (`Brake_Disc_Carbon`): realistic cherry-orange thermal glow on wheel-hold
 *  - Inconel Exhaust Tailpipe (`Heat stain`): subtle heat glow under engine load
 */
export const createF1CarTelemetryController = (): F1CarTelemetryController => {
  const safetyLights = new Set<THREE.MeshStandardMaterial>();
  const brakeDiscs = new Set<THREE.MeshStandardMaterial>();
  const exhausts = new Set<THREE.MeshStandardMaterial>();
  const originalStates = new Map<
    THREE.MeshStandardMaterial,
    { emissive: THREE.Color; emissiveIntensity: number }
  >();

  let brakeHeat = 0;
  let exhaustHeat = 0;
  const brakeHotColor = new THREE.Color(1.0, 0.24, 0.02);
  const exhaustHotColor = new THREE.Color(1.0, 0.34, 0.06);
  const safetyRedColor = new THREE.Color(1.0, 0.04, 0.01);

  const restoreOriginals = () => {
    for (const [mat, orig] of originalStates.entries()) {
      mat.emissive.copy(orig.emissive);
      mat.emissiveIntensity = orig.emissiveIntensity;
    }
    safetyLights.clear();
    brakeDiscs.clear();
    exhausts.clear();
    originalStates.clear();
  };

  const trackMaterial = (
    mat: THREE.Material,
    bucket: Set<THREE.MeshStandardMaterial>,
  ) => {
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;
    if (!originalStates.has(mat)) {
      originalStates.set(mat, {
        emissive: mat.emissive.clone(),
        emissiveIntensity: mat.emissiveIntensity,
      });
    }
    bucket.add(mat);
  };

  return {
    bind: (carRoot) => {
      restoreOriginals();
      if (!carRoot) return;
      carRoot.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          if (mat.name === 'Safety light') {
            trackMaterial(mat, safetyLights);
          } else if (mat.name === 'Brake_Disc_Carbon') {
            trackMaterial(mat, brakeDiscs);
          } else if (mat.name === 'Heat stain') {
            trackMaterial(mat, exhausts);
          }
        }
      });
    },
    update: ({ time, delta, racingSpeed, holdIntensity, reducedMotion }) => {
      const safeDelta = Math.min(Math.max(delta, 0), 0.1);
      const activeLoad = Math.max(holdIntensity, racingSpeed * 0.7);

      // FIA rain/ERS rear light telemetry pulse (~3.8 Hz when revving/arriving, steady glow in studio)
      const rainPulse = reducedMotion
        ? 1.8
        : activeLoad > 0.08
          ? 1.2 + 2.6 * Math.pow(0.5 + 0.5 * Math.sin(time * 24.0), 3.0)
          : 1.6 + 0.55 * (0.5 + 0.5 * Math.sin(time * 3.2));

      for (const mat of safetyLights) {
        mat.emissive.copy(safetyRedColor);
        mat.emissiveIntensity = rainPulse;
      }

      // Brake disc thermal inertia: heats quickly during hold, cools gradually on release
      const targetBrakeHeat = reducedMotion ? 0 : holdIntensity;
      const brakeRate = targetBrakeHeat > brakeHeat ? 2.4 : 1.1;
      brakeHeat += (targetBrakeHeat - brakeHeat) * (1 - Math.exp(-brakeRate * safeDelta));
      for (const mat of brakeDiscs) {
        mat.emissive.copy(brakeHotColor);
        mat.emissiveIntensity = brakeHeat * brakeHeat * 3.2;
      }

      // Inconel exhaust thermal glow during ignition rush and wheel-hold revving
      const targetExhaustHeat = reducedMotion ? 0 : activeLoad;
      const exhaustRate = targetExhaustHeat > exhaustHeat ? 3.0 : 1.4;
      exhaustHeat += (targetExhaustHeat - exhaustHeat) * (1 - Math.exp(-exhaustRate * safeDelta));
      for (const mat of exhausts) {
        mat.emissive.copy(exhaustHotColor);
        mat.emissiveIntensity = exhaustHeat * 0.85;
      }
    },
    dispose: () => {
      restoreOriginals();
      brakeHeat = 0;
      exhaustHeat = 0;
    },
  };
};
