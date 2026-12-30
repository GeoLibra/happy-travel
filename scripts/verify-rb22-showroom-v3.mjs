import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const filePath = process.argv[2];
assert(filePath, 'Usage: node scripts/verify-rb22-showroom-v3.mjs <model.glb>');

const bytes = readFileSync(filePath);
assert.equal(bytes.readUInt32LE(0), 0x46546c67, `${filePath} is not a GLB`);
assert.equal(bytes.readUInt32LE(4), 2, `${filePath} is not glTF 2.0`);
const jsonLength = bytes.readUInt32LE(12);
const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
const nodes = gltf.nodes ?? [];
const indexByName = new Map(nodes.map((node, index) => [node.name, index]));
const parentByChild = new Map();
for (const [parentIndex, node] of nodes.entries()) {
  for (const childIndex of node.children ?? []) parentByChild.set(childIndex, parentIndex);
}

const isDescendant = (nodeIndex, ancestorIndex) => {
  let current = parentByChild.get(nodeIndex);
  while (current !== undefined) {
    if (current === ancestorIndex) return true;
    current = parentByChild.get(current);
  }
  return false;
};
const hasMeshDescendant = (nodeIndex, visited = new Set()) => {
  if (visited.has(nodeIndex)) return false;
  visited.add(nodeIndex);
  const node = nodes[nodeIndex];
  if (!node) return false;
  return Number.isInteger(node.mesh)
    || (node.children ?? []).some((child) => hasMeshDescendant(child, visited));
};
const quaternionAngleFromIdentity = (rotation = [0, 0, 0, 1]) => {
  const normalizedW = Math.min(1, Math.max(-1, Math.abs(rotation[3])));
  return 2 * Math.acos(normalizedW);
};

for (const name of [
  'F1_Car',
  'RearBodyAssembly',
  'RearHardRockAeroPanel',
  'RearWingDRS_LowerFlapPivot',
  'RearWingDRS_UpperFlapPivot',
  'RearWingDRS_ActuatorLinkPivot',
  'WheelPivot_FL', 'WheelPivot_FR', 'WheelPivot_RL', 'WheelPivot_RR',
  'WheelSpin_FL', 'WheelSpin_FR', 'WheelSpin_RL', 'WheelSpin_RR',
  'WheelStatic_FL', 'WheelStatic_FR', 'WheelStatic_RL', 'WheelStatic_RR',
]) {
  assert(indexByName.has(name), `Missing required node: ${name}`);
}

for (const key of ['FL', 'FR', 'RL', 'RR']) {
  const pivotIndex = indexByName.get(`WheelPivot_${key}`);
  const spinIndex = indexByName.get(`WheelSpin_${key}`);
  const staticIndex = indexByName.get(`WheelStatic_${key}`);
  assert.equal(parentByChild.get(spinIndex), pivotIndex, `WheelSpin_${key} must be a direct pivot child`);
  assert.equal(parentByChild.get(staticIndex), pivotIndex, `WheelStatic_${key} must be a direct pivot child`);
  assert(hasMeshDescendant(spinIndex), `WheelSpin_${key} must own rotating wheel geometry`);
  assert(hasMeshDescendant(staticIndex), `WheelStatic_${key} must own stationary hub/brake hardware`);
  assert(Math.hypot(...(nodes[spinIndex].translation ?? [0, 0, 0])) <= 1e-5, `WheelSpin_${key} must have zero local translation`);
  const wheelChildren = (nodes[spinIndex].children ?? []).map((index) => nodes[index]);
  assert.equal(wheelChildren.length, 1, `WheelSpin_${key} must directly own one native WHEEL subtree`);
  assert(
    quaternionAngleFromIdentity(wheelChildren[0].rotation) <= 1e-4,
    `WheelSpin_${key} local X must inherit the native wheel axle orientation`,
  );
  const pivotZ = nodes[pivotIndex].translation?.[2] ?? 0;
  if (key.startsWith('F')) {
    assert(pivotZ > 0, `WheelPivot_${key} must be ahead of origin on local +Z (got ${pivotZ})`);
  } else {
    assert(pivotZ < 0, `WheelPivot_${key} must be behind origin on local -Z (got ${pivotZ})`);
  }
}

const rearBodyIndex = indexByName.get('RearBodyAssembly');
const panelIndex = indexByName.get('RearHardRockAeroPanel');
assert.equal(parentByChild.get(panelIndex), rearBodyIndex, 'RearHardRockAeroPanel must follow RearBodyAssembly');
assert(hasMeshDescendant(panelIndex), 'RearHardRockAeroPanel must contain rear-wing geometry');

for (const drsName of ['RearWingDRS_LowerFlapPivot', 'RearWingDRS_UpperFlapPivot', 'RearWingDRS_ActuatorLinkPivot']) {
  const drsIndex = indexByName.get(drsName);
  assert.equal(parentByChild.get(drsIndex), panelIndex, `${drsName} must be a direct child of RearHardRockAeroPanel`);
  assert(hasMeshDescendant(drsIndex), `${drsName} must own movable flap geometry`);
  const drsZ = nodes[drsIndex].translation?.[2] ?? 0;
  assert(drsZ < -1.5, `${drsName} must sit at the rear wing on local -Z (got ${drsZ})`);
}

for (const key of ['FL', 'FR', 'RL', 'RR']) {
  assert.equal(isDescendant(panelIndex, indexByName.get(`WheelSpin_${key}`)), false, `rear body must not rotate with WheelSpin_${key}`);
}

assert((gltf.meshes ?? []).length >= 120, 'semantic RB22 part decomposition must be preserved');

// v3 material calibration contract:
// 1. Gloss bodywork keeps refined automotive clearcoat (not oily 0.015 smear)
// 2. Exposed carbon fiber stays dielectric satin-matte (not metallic/oily)
// 3. Pirelli tires stay matte-satin rubber without clearcoat
const materialByName = new Map((gltf.materials ?? []).map((material) => [material.name, material]));
for (const name of ['Film • bonnet', 'Film • spine-1', 'Film • pod-1', 'Film • front-1', 'Sun • chrome yellow', 'Midnight • metallic']) {
  const material = materialByName.get(name);
  assert(material, `Missing painted material: ${name}`);
  const clearcoat = material.extensions?.KHR_materials_clearcoat;
  assert(clearcoat, `${name} must ship KHR_materials_clearcoat`);
  assert((clearcoat.clearcoatFactor ?? 0) >= 0.65 && (clearcoat.clearcoatFactor ?? 0) <= 0.85, `${name} clearcoat factor must stay balanced`);
  assert((clearcoat.clearcoatRoughnessFactor ?? 0) >= 0.06 && (clearcoat.clearcoatRoughnessFactor ?? 1) <= 0.14, `${name} clearcoat roughness must avoid oily mirror smear`);
}

for (const carbonName of ['Film • gate', 'Film • halo', 'Film • fence']) {
  const carbon = materialByName.get(carbonName);
  assert(carbon, `Missing carbon material: ${carbonName}`);
  assert((carbon.pbrMetallicRoughness?.metallicFactor ?? 1) <= 0.12, `${carbonName} must stay dielectric carbon, not metallic`);
  assert((carbon.pbrMetallicRoughness?.roughnessFactor ?? 0) >= 0.34, `${carbonName} must stay dry/satin carbon, not oily`);
}

const chromeYellow = materialByName.get('Sun • chrome yellow').pbrMetallicRoughness.baseColorFactor;
assert(chromeYellow[0] < 0.92 && chromeYellow[1] > 0.36 && chromeYellow[2] < 0.01, 'chrome yellow must stay saturated golden yellow');

const sidewall = materialByName.get('Soft • C range');
assert((sidewall.pbrMetallicRoughness?.roughnessFactor ?? 0) >= 0.5, 'tire sidewall must stay matte-satin rubber');
assert(!sidewall.extensions?.KHR_materials_clearcoat, 'tire sidewall must not carry clearcoat');

assert(bytes.length <= 15 * 1024 * 1024, `shipped RB22 is ${(bytes.length / 1024 / 1024).toFixed(2)} MB`);
console.log(`PASS: native RB22 v3 hierarchy + DRS pivots + non-oily PBR (${gltf.meshes.length} meshes, ${(bytes.length / 1024 / 1024).toFixed(2)} MB)`);
