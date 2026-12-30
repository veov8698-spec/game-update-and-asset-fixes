/**
 * Superfície dos animais (pelagem, placas e penas) como UMA malha extra por bicho,
 * com geometria gerada uma vez por espécie e reutilizada por todos os spawns.
 * Sem contorno preto nos tufos: o casco cartoon do corpo continua definindo a silhueta.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyWorldCurvatureToMaterial } from '../builders';

export interface Ellipsoid {
  c: [number, number, number];
  r: [number, number, number];
}
export interface TuftStyle {
  colors: number[];
  count: number;
  length: number;
  width: number;
  /** 0 = arrepiado, 1 = deitado para trás (+Z, pois a cabeça aponta para -Z) */
  comb: number;
  /** achatamento lateral: pelo ~0.7, pena ~0.3, escudo ~1 */
  flat: number;
  /** não coloca tufos na barriga abaixo deste valor de normal.y */
  minNy: number;
}

const cache = new Map<string, THREE.BufferGeometry>();
let material: THREE.MeshToonMaterial | null = null;

function tuftGeometry(shells: Ellipsoid[], style: TuftStyle, sides: number): THREE.BufferGeometry {
  const base = new THREE.ConeGeometry(1, 1, sides, 1, true).toNonIndexed();
  base.translate(0, 0.5, 0);
  base.deleteAttribute('uv');
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const n = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const back = new THREE.Vector3(0, -0.15, 1);
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  const golden = Math.PI * (3 - Math.sqrt(5));
  const per = Math.ceil(style.count / shells.length);

  shells.forEach((shell, s) => {
    for (let i = 0; i < per; i++) {
      // espiral de Fibonacci: distribuição uniforme e determinística
      const y = 1 - ((i + 0.5) / per) * 2;
      if (y < style.minNy) continue;
      const rad = Math.sqrt(1 - y * y);
      const a = i * golden + s * 1.7;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      pos.set(shell.c[0] + x * shell.r[0] * 0.98, shell.c[1] + y * shell.r[1] * 0.98, shell.c[2] + z * shell.r[2] * 0.98);
      // pula tufos escondidos dentro de outro volume do corpo
      const hidden = shells.some((o, j) => j !== s && (
        ((pos.x - o.c[0]) / o.r[0]) ** 2 + ((pos.y - o.c[1]) / o.r[1]) ** 2 + ((pos.z - o.c[2]) / o.r[2]) ** 2 < 0.9
      ));
      if (hidden) continue;
      n.set(x / shell.r[0], y / shell.r[1], z / shell.r[2]).normalize();
      dir.copy(n).multiplyScalar(1 - style.comb).addScaledVector(back, style.comb).normalize();
      q.setFromUnitVectors(up, dir);
      const jitter = 0.75 + ((i * 7919) % 97) / 190;
      scale.set(style.width, style.length * jitter, style.width * style.flat);
      m.compose(pos, q, scale);
      const g = base.clone().applyMatrix4(m);
      color.setHex(style.colors[(i + s) % style.colors.length]);
      const count = g.attributes.position.count;
      const col = new Float32Array(count * 3);
      for (let v = 0; v < count; v++) col.set([color.r, color.g, color.b], v * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      parts.push(g);
    }
  });
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  base.dispose();
  return merged;
}

export function addTufts(parent: THREE.Object3D, key: string, shells: Ellipsoid[], style: TuftStyle, sides = 3): void {
  let geo = cache.get(key);
  if (!geo) {
    geo = tuftGeometry(shells, style, sides);
    cache.set(key, geo);
  }
  if (!material) {
    material = new THREE.MeshToonMaterial({ vertexColors: true, side: THREE.DoubleSide });
    applyWorldCurvatureToMaterial(material);
  }
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `detail-${key}`;
  parent.add(mesh);
}
