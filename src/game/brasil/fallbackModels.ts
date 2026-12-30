/**
 * Versões low-poly procedurais para modelos cujo arquivo não veio no pacote do jogo:
 * papagaios/arara, urubu, teiú, surfistas e marcos regionais. Frente padrão: -Z.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type V3 = [number, number, number];
interface Part {
  color: number;
  geo: THREE.BufferGeometry;
}

function place(geo: THREE.BufferGeometry, p: V3, s: V3 = [1, 1, 1], r: V3 = [0, 0, 0]): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(...p),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),
      new THREE.Vector3(...s),
    ),
  );
  return g;
}
const box = (color: number, s: V3, p: V3, r?: V3): Part => ({ color, geo: place(new THREE.BoxGeometry(...s), p, [1, 1, 1], r) });
const ball = (color: number, rad: number, p: V3, s?: V3): Part => ({ color, geo: place(new THREE.SphereGeometry(rad, 10, 8), p, s) });
const cyl = (color: number, rt: number, rb: number, h: number, p: V3, r?: V3): Part => ({
  color,
  geo: place(new THREE.CylinderGeometry(rt, rb, h, 8), p, [1, 1, 1], r),
});
const cone = (color: number, rad: number, h: number, p: V3, r?: V3, s?: V3): Part => ({
  color,
  geo: place(new THREE.ConeGeometry(rad, h, 8), p, s, r),
});

/** Um mesh por cor (poucas draw calls). */
function meshes(parts: Part[], name: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const byColor = new Map<number, THREE.BufferGeometry[]>();
  for (const part of parts) byColor.set(part.color, [...(byColor.get(part.color) ?? []), part.geo]);
  for (const [color, geos] of byColor) {
    const merged = mergeGeometries(geos, false);
    if (merged) group.add(new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color })));
  }
  return group;
}

function swing(node: string, amplitude: number, offset: number, axis: V3, duration: number): THREE.QuaternionKeyframeTrack {
  const times: number[] = [];
  const values: number[] = [];
  const q = new THREE.Quaternion();
  const a = new THREE.Vector3(...axis);
  for (let i = 0; i <= 12; i++) {
    times.push((i / 12) * duration);
    q.setFromAxisAngle(a, offset + Math.sin((i / 12) * Math.PI * 2) * amplitude);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${node}.quaternion`, times, values);
}

export type FallbackAnimalKind = 'buzzard' | 'parrot1' | 'parrot2' | 'lizard';

export function buildFallbackAnimal(kind: FallbackAnimalKind): { scene: THREE.Group; clips: THREE.AnimationClip[] } {
  const scene = new THREE.Group();
  if (kind === 'lizard') {
    const skin = 0x4f7a3a;
    const dark = 0x2f4a24;
    scene.add(
      meshes(
        [
          ball(skin, 0.14, [0, 0.14, 0], [0.9, 0.7, 2.1]),
          ball(skin, 0.1, [0, 0.17, -0.37], [0.9, 0.7, 1.35]),
          ball(0x111111, 0.022, [0.07, 0.21, -0.42]),
          ball(0x111111, 0.022, [-0.07, 0.21, -0.42]),
          ...[-0.18, -0.06, 0.06, 0.18].map((z) => cone(dark, 0.03, 0.07, [0, 0.25, z])),
          ...[[-1, -0.17], [1, -0.17], [-1, 0.17], [1, 0.17]].flatMap(([s, z]) => [
            cyl(skin, 0.035, 0.035, 0.17, [s * 0.16, 0.11, z], [0, 0, s * 1.1]),
            ball(dark, 0.045, [s * 0.24, 0.04, z - 0.03], [1, 0.6, 1.4]),
          ]),
        ],
        'body',
      ),
    );
    const tail = meshes([cone(skin, 0.09, 0.62, [0, 0, 0.3], [Math.PI / 2, 0, 0])], 'tail');
    tail.position.set(0, 0.13, 0.24);
    scene.add(tail);
    const walk = new THREE.AnimationClip('walk', 0.9, [swing('tail', 0.35, 0, [0, 1, 0], 0.9)]);
    return { scene, clips: [walk] };
  }

  const vulture = kind === 'buzzard';
  const main = vulture ? 0x1c1c22 : kind === 'parrot1' ? 0x1f9d55 : 0x1565c0;
  const tip = vulture ? 0x6b7280 : kind === 'parrot1' ? 0x1d4ed8 : 0x0b3a82;
  const chest = vulture ? 0x26262d : kind === 'parrot1' ? 0x84cc16 : 0xfacc15;
  const head = vulture ? 0x8d5a55 : kind === 'parrot1' ? 0xfacc15 : 0x1565c0;
  const beak = vulture ? 0xd6c7a1 : 0x2b2b30;
  scene.add(
    meshes(
      [
        ball(main, 0.16, [0, 0.3, 0], [0.95, 0.95, 1.8]),
        ball(chest, 0.13, [0, 0.27, -0.08], [1, 0.9, 1.4]),
        ball(head, vulture ? 0.085 : 0.12, [0, vulture ? 0.38 : 0.43, -0.32]),
        cone(beak, 0.05, 0.14, [0, vulture ? 0.36 : 0.4, -0.45], [-Math.PI / 2 - 0.4, 0, 0]),
        ball(0x0a0a0a, 0.02, [0.08, 0.45, -0.38]),
        ball(0x0a0a0a, 0.02, [-0.08, 0.45, -0.38]),
        ...[-0.07, 0, 0.07].map((x) => box(tip, [0.065, 0.025, vulture ? 0.3 : 0.55], [x, 0.29, vulture ? 0.38 : 0.5], [0, x * 1.4, 0])),
        cyl(0x4b4b52, 0.02, 0.02, 0.14, [0.06, 0.12, 0]),
        cyl(0x4b4b52, 0.02, 0.02, 0.14, [-0.06, 0.12, 0]),
      ],
      'body',
    ),
  );
  for (const side of [-1, 1]) {
    const span = vulture ? 1.1 : 0.68;
    const wing = meshes(
      [
        box(main, [span * 0.6, 0.035, 0.3], [side * span * 0.3, 0, 0]),
        box(tip, [span * 0.45, 0.03, 0.21], [side * span * 0.75, 0, 0.03]),
        ...[0, 1, 2, 3].map((i) => box(tip, [0.2, 0.02, 0.045], [side * (span * 0.98 + 0.06), 0, -0.05 + i * 0.065], [0, -side * i * 0.12, 0])),
      ],
      side < 0 ? 'wingL' : 'wingR',
    );
    wing.position.set(side * 0.1, 0.34, -0.03);
    scene.add(wing);
  }
  const flap = (name: string, amp: number, off: number, d: number) =>
    new THREE.AnimationClip(name, d, [swing('wingL', -amp, -off, [0, 0, 1], d), swing('wingR', amp, off, [0, 0, 1], d)]);
  const clips = vulture
    ? [flap('flyloop', 0.22, 0.08, 1.8)]
    : [flap('fly', 0.75, 0.05, 0.42), flap('idle', 0.06, -1.15, 1.6)];
  if (kind === 'parrot2') {
    // asas recolhidas quando pousada
    for (const side of [-1, 1]) scene.getObjectByName(side < 0 ? 'wingL' : 'wingR')!.scale.set(0.85, 1, 1);
  }
  return { scene, clips };
}

export function buildFallbackSurfer(variant: number): THREE.Group {
  const shorts = [0x0ea5e9, 0xef4444, 0x22c55e][variant % 3];
  const board = [0xfde047, 0xf8fafc, 0xfb923c][variant % 3];
  const skin = [0xc68642, 0x8d5524, 0xe0ac69][variant % 3];
  const parts: Part[] = [];
  for (const s of [-1, 1]) {
    parts.push(cyl(skin, 0.075, 0.06, 0.52, [s * 0.11, 0.3, 0]), ball(skin, 0.075, [s * 0.11, 0.05, 0.05], [1, 0.6, 1.6]));
    parts.push(cyl(shorts, 0.1, 0.09, 0.34, [s * 0.11, 0.7, 0]));
    parts.push(cyl(skin, 0.055, 0.045, 0.62, [s * 0.3, 1.14, 0], [0, 0, s * 0.18]));
  }
  parts.push(
    cyl(skin, 0.23, 0.17, 0.6, [0, 1.14, 0]),
    ball(skin, 0.16, [0, 1.63, 0]),
    ball(0x2a1a0e, 0.17, [0, 1.69, -0.02], [1.05, 0.75, 1.05]),
    ball(board, 0.5, [0.47, 1.0, 0], [0.16, 2.0, 0.58]),
    box(shorts, [0.012, 1.5, 0.09], [0.55, 1.0, 0]),
  );
  return meshes(parts, 'surfer_fallback');
}

/** Marcos regionais (geometria única com cores por vértice, ~8 m de altura). */
export function buildFallbackLandmark(id: string): THREE.BufferGeometry {
  const parts: Part[] = [box(0x9a8f7c, [5, 0.4, 3], [0, 0.2, 0])];
  const church = (wall: number, trim: number) => {
    parts.push(box(wall, [3, 3.4, 2], [0, 2.1, 0]), cone(0xb5522f, 1.9, 1.3, [0, 4.4, 0], [0, Math.PI / 4, 0], [1.15, 1, 0.8]));
    for (const s of [-1, 1]) {
      parts.push(box(wall, [1, 5.4, 1.1], [s * 1.9, 3.1, 0.2]), cone(0x8a3b22, 0.85, 1.4, [s * 1.9, 6.5, 0.2]), box(trim, [0.4, 0.7, 0.1], [s * 1.9, 4.8, 0.8]));
    }
    parts.push(box(trim, [0.9, 1.6, 0.12], [0, 1.2, 1.02]), box(trim, [0.6, 0.6, 0.12], [0, 3.1, 1.02]));
  };
  if (id === 'minas') church(0xf5f0e1, 0x1d4ed8);
  else if (id === 'sertao') church(0xe8b06a, 0x7c2d12);
  else if (id === 'floripa') {
    // Ponte Hercílio Luz em miniatura
    for (const s of [-1, 1]) parts.push(box(0x6b7b8c, [0.3, 5.2, 0.3], [s * 1.6, 3, 0]), box(0x6b7b8c, [2.2, 0.16, 0.18], [s * 2.6, 3.9, 0], [0, 0, -s * 1.05]));
    parts.push(box(0x6b7b8c, [6.6, 0.25, 0.9], [0, 1.8, 0]), box(0x6b7b8c, [3.4, 0.16, 0.18], [0, 3.6, 0]));
    for (let i = -3; i <= 3; i++) parts.push(box(0x8595a5, [0.08, 1.7 + i * i * 0.1, 0.08], [i * 0.45, 2.7 + i * i * 0.05, 0]));
  } else if (id === 'praia') {
    parts.push(box(0xef4444, [1.8, 1.3, 1.6], [0, 3, 0]), box(0xfafafa, [2.2, 0.2, 2], [0, 3.8, 0]), box(0x7dd3fc, [1.3, 0.55, 0.05], [0, 3.15, 0.82]));
    for (const x of [-0.7, 0.7]) for (const z of [-0.6, 0.6]) parts.push(cyl(0xf8fafc, 0.1, 0.1, 2.2, [x, 1.4, z]));
  } else if (id === 'amazonia' || id === 'pantanal') {
    parts.push(cyl(0x6b4226, 0.35, 0.75, 4.6, [0, 2.6, 0]));
    for (const [x, y, z, r] of [[0, 6, 0, 1.9], [-1.4, 5.3, 0.2, 1.2], [1.5, 5.4, -0.2, 1.25], [0.4, 7.1, 0, 1.1]]) parts.push(ball(y > 6 ? 0x2f855a : 0x276749, r, [x, y, z], [1, 0.7, 1]));
  } else if (id === 'lencois') {
    parts.push(cone(0xf5e6c4, 2.8, 2.4, [-0.8, 1.5, 0]), cone(0xfaf0d7, 2.1, 3.3, [1.1, 1.9, -0.4]), ball(0x22b8cf, 1.2, [0.2, 0.4, 1.1], [1.6, 0.12, 0.6]));
  } else if (id === 'cerrado') {
    // cúpulas e torres de Brasília
    for (const x of [-0.42, 0.42]) parts.push(box(0xe8edf2, [0.6, 6, 0.9], [x, 3.4, 0]));
    parts.push(box(0xcbd5e1, [0.3, 0.4, 0.6], [0, 3.8, 0]), ball(0xf1f5f9, 1.1, [-1.8, 0.4, 0], [1, 0.75, 1]), cyl(0xf1f5f9, 1.15, 0.5, 0.65, [1.85, 0.75, 0]));
  } else {
    // pampa: galpão com cata-vento
    parts.push(box(0x8b5e34, [3, 2, 2], [-0.6, 1.4, 0]), cone(0x7f1d1d, 2.4, 1.1, [-0.6, 2.95, 0], [0, Math.PI / 4, 0], [1.1, 1, 0.8]), cyl(0x64748b, 0.08, 0.18, 4.6, [1.9, 2.7, 0]));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      parts.push(box(0xe2e8f0, [0.16, 0.95, 0.04], [1.9 - Math.sin(a) * 0.55, 5 + Math.cos(a) * 0.55, 0.15], [0, 0, a]));
    }
  }
  const geos = parts.map(({ color, geo }) => {
    const c = new THREE.Color(color);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  });
  return mergeGeometries(geos, false)!;
}
