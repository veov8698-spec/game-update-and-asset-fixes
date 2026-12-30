import * as THREE from 'three';
import { Batch, mulberry32 } from './gfx';

// Each variant contains both verges in a single draw, without shadows or outlines.
function distantLot(map: string, variant: number) {
  const batch = new Batch();
  const random = mulberry32(317 + variant * 71);
  const walls = map === 'minas' ? [0xffedcc, 0xf3dec7, 0xfff9ef]
    : map === 'praia' ? [0xffe3b8, 0xc7deea, 0xe7e4d6]
    : [0xd78254, 0xe9af62, 0x91bcb9, 0xf0d0a7, 0xd77d66, 0x80a7ca];
  const paint = () => walls[Math.floor(random() * walls.length)];
  for (const side of [-1, 1]) {
    const city = map === 'minas' || (map === 'praia' && side < 0);
    if (city) {
      for (const z of [-3.9, 3.9]) {
        const floors = (map === 'praia' ? 4 : map === 'minas' ? 1 : 2) + Math.floor(random() * 2);
        const h = floors * 2.8;
        batch.box('solid', paint(), side * 12, (h - 4) / 2, z, 8, h + 4, 7.75);
        batch.box('solid', map === 'minas' ? 0xb65534 : 0xe8d2b1, side * 12, h, z, 8.4, 0.32, 7.9);
        for (let i = 0; i < floors; i++) {
          if (i > 0) batch.box('solid', 0xeadcc1, side * 11.9, i * 2.8, z, 8.6, 0.18, 7.86);
          for (const dz of [-1.9, 1.9]) {
            batch.quad('solid', 0x36465a, side * 7.94, 1.5 + i * 2.8, z + dz, 1.65, 1.35, -side * Math.PI / 2);
          }
          batch.quad('solid', 0x394757, side * 14, 1.5 + i * 2.8, z + 3.94, 1.65, 1.35);
          batch.quad('solid', 0x394757, side * 10, 1.5 + i * 2.8, z + 3.94, 1.65, 1.35);
        }
      }
      continue;
    }
    const forest = map === 'amazonia';
    const palm = ['lencois', 'praia', 'floripa'].includes(map);
    const dry = map === 'sertao' || map === 'pampa';
    const count = forest ? 4 : dry || palm ? 1 : 2;
    for (let i = 0; i < count; i++) {
      const z = ((i + 0.5) / count - 0.5) * 15.6;
      const x = side * ((map === 'lencois' ? 18 : 10) + random() * 4);
      const h = (forest ? 10 : palm ? 6 : dry ? 3 : 5) + random() * 3;
      batch.box('solid', 0x755033, x, h / 2, z, forest ? 1 : 0.45, h, 0.5);
      batch.blob('solid', dry ? 0x828336 : random() > 0.5 ? 0x377042 : 0x25543c,
        x, h, z, forest ? 5.8 : 3.2, palm ? 0.23 : 0.68, i % 3);
    }
  }
  return batch.build(false, true, false).children[0] as THREE.Mesh;
}

export function createDistantScenery(map: string, slots: {z: number}[], step: number) {
  const group = new THREE.Group();
  const matrix = new THREE.Matrix4();
  const span = slots.length * step;
  const meshes = [0, 1, 2].map(index => {
    const lot = distantLot(map, index);
    const mesh = new THREE.InstancedMesh(lot.geometry, lot.material, Math.ceil(slots.length / 3));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  });
  group.visible = false;
  return {
    group,
    update(cut: number, far: number) {
      for (const mesh of meshes) mesh.count = 0;
      for (let i = 0; i < slots.length; i++) {
        // Wrap on the same boundary as the detailed houses, even during menu scroll.
        const z = slots[i].z < -cut ? slots[i].z : slots[i].z - span;
        if (z < -far - step / 2) continue;
        const mesh = meshes[i % meshes.length];
        mesh.setMatrixAt(mesh.count++, matrix.makeTranslation(0, 0, z));
      }
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      group.removeFromParent();
      for (const mesh of meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
      }
    },
  };
}
