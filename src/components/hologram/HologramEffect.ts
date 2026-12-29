import * as THREE from 'three';

export const HologramShaderUniforms = {
    uHologramProgress: { value: 0 }, // 0: full hologram, 1: full solid
    uTime: { value: 0 },
    uMinZ: { value: 0 },
    uMaxZ: { value: 0 },
    uGroupMatrixInverse: { value: new THREE.Matrix4() },
    uDirection: { value: 1.0 } // 1.0 or -1.0 depending on orientation
};

export function applyHologramMaterial(f1CarGroup: THREE.Group) {
    // 1. Calculate Bounding box for Hologram scan
    const origPos = f1CarGroup.position.clone();
    const origRot = f1CarGroup.rotation.clone();
    const origScale = f1CarGroup.scale.clone();

    f1CarGroup.position.set(0,0,0);
    f1CarGroup.rotation.set(0,0,0);
    f1CarGroup.scale.set(1,1,1);
    f1CarGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(f1CarGroup);
    HologramShaderUniforms.uMinZ.value = box.min.z;
    HologramShaderUniforms.uMaxZ.value = box.max.z;

    f1CarGroup.position.copy(origPos);
    f1CarGroup.rotation.copy(origRot);
    f1CarGroup.scale.copy(origScale);
    f1CarGroup.updateMatrixWorld(true);

    // 2. Traverse and replace materials
    f1CarGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;

            // Handle both single materials and material arrays
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

            const newMaterials = materials.map((origMat, index) => {
                if (!origMat) return origMat;

                // Unique key for each material slot
                const userDataKey = Array.isArray(mesh.material) ? `originalMaterial_${index}` : 'originalMaterial';

                if (!mesh.userData[userDataKey]) {
                    mesh.userData[userDataKey] = origMat;
                }

                const mat = (origMat as THREE.MeshStandardMaterial).clone();
                mat.transparent = true;
                mat.depthWrite = true; // Still use depthWrite for the solid parts

                mat.onBeforeCompile = (shader) => {
                    shader.uniforms.uHologramProgress = HologramShaderUniforms.uHologramProgress;
                    shader.uniforms.uTime = HologramShaderUniforms.uTime;
                    shader.uniforms.uMinZ = HologramShaderUniforms.uMinZ;
                    shader.uniforms.uMaxZ = HologramShaderUniforms.uMaxZ;
                    shader.uniforms.uGroupMatrixInverse = HologramShaderUniforms.uGroupMatrixInverse;
                    shader.uniforms.uDirection = HologramShaderUniforms.uDirection;

                    shader.vertexShader = `
                        varying vec3 vWorldPos;
                        varying vec3 vHoloViewNormal;
                        varying vec3 vHoloViewDir;
                        ${shader.vertexShader}
                    `;
                    shader.vertexShader = shader.vertexShader.replace(
                        '#include <worldpos_vertex>',
                        `
                        #include <worldpos_vertex>
                        vec4 holoWorldPosition = modelMatrix * vec4(transformed, 1.0);
                        vWorldPos = holoWorldPosition.xyz;
                        vHoloViewNormal = normalize(normalMatrix * objectNormal);
                        vec4 holoMvPos = modelViewMatrix * vec4(transformed, 1.0);
                        vHoloViewDir = normalize(-holoMvPos.xyz);
                        `
                    );

                    shader.fragmentShader = `
                        uniform float uHologramProgress;
                        uniform float uTime;
                        uniform float uMinZ;
                        uniform float uMaxZ;
                        uniform float uDirection;
                        uniform mat4 uGroupMatrixInverse;
                        varying vec3 vWorldPos;
                        varying vec3 vHoloViewNormal;
                        varying vec3 vHoloViewDir;
                        ${shader.fragmentShader}
                    `;

                    shader.fragmentShader = shader.fragmentShader.replace(
                        '#include <dithering_fragment>',
                        `
                        #include <dithering_fragment>

                        vec4 groupLocalPos = uGroupMatrixInverse * vec4(vWorldPos, 1.0);
                        float localZ = groupLocalPos.z;

                        float nz = (localZ - uMinZ) / max(uMaxZ - uMinZ, 0.0001);
                        if (uDirection < 0.0) {
                            nz = 1.0 - nz;
                        }

                        // Single sweep zone from nose to rear wing
                        float targetZ = 1.5 - (uHologramProgress * 2.0);
                        float diff = nz - targetZ;

                        // View-dependent Fresnel holographic rim highlight
                        float ndv = abs(dot(normalize(vHoloViewNormal), normalize(vHoloViewDir)));
                        float fresnel = pow(1.0 - clamp(ndv, 0.0, 1.0), 2.35);

                        vec3 holoCyan = vec3(0.06, 0.72, 1.0);
                        vec3 holoGold = vec3(1.0, 0.72, 0.08);
                        vec3 holoRed = vec3(0.92, 0.08, 0.04);

                        // Dual-scale precision CAD wireframe grid
                        vec3 gridPos = groupLocalPos.xyz * 4.0;
                        float gx = smoothstep(0.465, 0.5, abs(fract(gridPos.x) - 0.5));
                        float gy = smoothstep(0.465, 0.5, abs(fract(gridPos.y) - 0.5));
                        float gz = smoothstep(0.465, 0.5, abs(fract(gridPos.z) - 0.5));
                        float majorGrid = max(max(gx, gy), gz);

                        vec3 fineGridPos = groupLocalPos.xyz * 16.0;
                        float fineGrid = max(
                            smoothstep(0.47, 0.5, abs(fract(fineGridPos.x) - 0.5)),
                            smoothstep(0.47, 0.5, abs(fract(fineGridPos.z) - 0.5))
                        ) * 0.35;
                        float gridAlpha = clamp(majorGrid + fineGrid, 0.0, 1.0);

                        // Volumetric sweeping telemetry scanline
                        float scanline = sin(localZ * 14.0 - uTime * 6.5) * 0.5 + 0.5;
                        scanline = pow(scanline, 4.0);

                        vec3 finalHolo =
                            holoCyan * (0.14 + fresnel * 1.15)
                            + holoCyan * gridAlpha * 0.72
                            + vec3(0.35, 0.92, 1.0) * scanline * 0.48;

                        // Dual-tone Red Bull leading laser sweep (razor-sharp cyan core + subtle gold/crimson fringe)
                        float coreLaser = smoothstep(0.032, 0.0, abs(diff)) * 1.45;
                        float goldFringe = smoothstep(0.095, 0.008, abs(diff + 0.028)) * 0.62;
                        float redFringe = smoothstep(0.13, 0.015, abs(diff + 0.065)) * 0.36;
                        vec3 edgeGlow =
                            vec3(0.45, 0.98, 1.0) * coreLaser
                            + holoGold * goldFringe
                            + holoRed * redFringe;

                        // Smooth materialization transition zone
                        float transitionWidth = 0.38;

                        if (diff > 0.0) {
                            // Ahead of the scan line - crisp Fresnel wireframe hologram
                            float holoAlpha = clamp(0.24 + fresnel * 0.56 + gridAlpha * 0.42 + scanline * 0.22 + coreLaser * 0.22, 0.24, 0.94);
                            gl_FragColor = vec4(finalHolo + edgeGlow, holoAlpha);
                        }
                        else if (diff > -transitionWidth) {
                            // Transition zone - smooth materialization into metallic paint
                            float blendFactor = smoothstep(-transitionWidth, 0.0, diff);

                            float holoAlpha = clamp(0.28 + fresnel * 0.52 + gridAlpha * 0.42 + coreLaser * 0.24, 0.28, 0.94);
                            vec3 holoWithGlow = finalHolo + edgeGlow;

                            vec3 blendedColor = mix(gl_FragColor.rgb, holoWithGlow, blendFactor * 0.44);
                            float blendedAlpha = mix(1.0, holoAlpha, blendFactor * 0.72);

                            gl_FragColor = vec4(blendedColor + edgeGlow * (0.35 + blendFactor * 0.45), blendedAlpha);
                        }
                        else {
                            // Fully materialized real PBR car surface
                            gl_FragColor = vec4(gl_FragColor.rgb, 1.0);
                        }
                        `
                    );
                    return mat;
                };
                return mat;
            });

            mesh.material = Array.isArray(mesh.material) ? newMaterials : newMaterials[0];
        }
    });

    return true; // isCarMaterialReplaced
}

export function revertHologramMaterial(f1CarGroup: THREE.Group) {
    let reverted = false;
    f1CarGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

            const originalArr: THREE.Material[] = [];
            let hasOriginals = false;

            materials.forEach((mat, index) => {
                const userDataKey = Array.isArray(mesh.material) ? `originalMaterial_${index}` : 'originalMaterial';
                if (mesh.userData[userDataKey]) {
                    if (mat.dispose) mat.dispose();
                    originalArr.push(mesh.userData[userDataKey]);
                    hasOriginals = true;
                } else {
                    originalArr.push(mat);
                }
            });

            if (hasOriginals) {
                mesh.material = Array.isArray(mesh.material) ? originalArr : originalArr[0];
                reverted = true;
            }
        }
    });
    return reverted;
}
