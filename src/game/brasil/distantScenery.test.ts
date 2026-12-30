import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildDistantFacade } from '../rioStreet';
import { applyGroupLodState } from '../builders';
import { createDistantScenery } from './distantScenery';

test('mobile foreground and distant lots meet without gaps across a full recycle', () => {
  for (const map of ['praia', 'amazonia', 'minas', 'pantanal', 'sertao', 'pampa', 'floripa', 'cerrado', 'lencois']) {
    const slots = Array.from({length: 10}, () => ({z: 0}));
    const scenery = createDistantScenery(map, slots, 15.6);
    const cut = map === 'praia' ? 70 : 58;
    assert.ok(scenery.group.children.length <= 3);
    for (let frame = 0; frame < 156; frame++) {
      slots.forEach((s, i) => { s.z = 14 - ((i * 15.6 + frame) % 156); });
      scenery.update(cut, 150);
      const stations = slots.filter(s => s.z >= -cut).map(s => s.z);
      for (const child of scenery.group.children) {
        const mesh = child as THREE.InstancedMesh;
        assert.ok(mesh.count <= mesh.instanceMatrix.count);
        assert.equal(mesh.castShadow, false);
        for (let i = 0; i < mesh.count; i++) {
          const matrix = new THREE.Matrix4();
          mesh.getMatrixAt(i, matrix);
          stations.push(matrix.elements[14]);
        }
      }
      stations.sort((a,b) => a-b);
      assert.ok(stations[0] < -142);
      for (let i = 1; i < stations.length; i++) {
        assert.ok(Math.abs(stations[i] - stations[i-1] - 15.6) < 0.001);
      }
    }
    scenery.dispose();
  }
});

test('Favela keeps the original facade at distant LOD without drawing both versions', () => {
  const group = new THREE.Group();
  const wall = new THREE.BoxGeometry(5, 6, 4);
  const colors = new Float32Array(wall.attributes.position.count * 3).fill(0.35);
  wall.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const near = new THREE.Mesh(wall, new THREE.MeshBasicMaterial({vertexColors: true}));
  near.userData.mergedLodBucket = 'lod1';
  group.add(near);
  const far = buildDistantFacade(group);
  assert.ok(far);
  group.add(far);
  wall.computeBoundingBox();
  far.geometry.computeBoundingBox();
  assert.deepEqual(far.geometry.boundingBox, wall.boundingBox);
  assert.equal(far.geometry.attributes.color.getX(0), colors[0]);
  for (const lod of [0, 1, 2, 1, 2, 0] as const) {
    applyGroupLodState(group, lod);
    assert.equal(far.visible, lod === 2);
    assert.equal(near.visible, !far.visible);
  }
});
