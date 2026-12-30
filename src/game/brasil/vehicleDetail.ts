/**
 * Acabamento e identidade regional da frota procedural. Tudo entra no mesmo Batch do veículo
 * (sem draw calls extras): faróis com lente, grade, placa Mercosul, caixas de roda, limpadores,
 * bagageiros, cargas e a sujeira da estrada de cada região.
 */
import * as THREE from 'three';
import { Batch, shade } from './gfx';

let region = '';
export function setVehicleRegion(id: string): void {
  region = id;
}
export function getVehicleRegion(): string {
  return region;
}

/** Cores de pintura que combinam com cada lugar. */
const PAINT: Record<string, number[]> = {
  amazonia: [0x2f6b3a, 0xd8d4c8, 0x8a2f24, 0x2a5a8a, 0xc9a23a],
  sertao: [0xe8e2d0, 0x9a3a22, 0x3a6ea8, 0xd9a441, 0x8a8a80],
  pantanal: [0x3d5a3a, 0xd8d0b8, 0x7a4a2a, 0x2f4f6a, 0xb8442e],
  lencois: [0xf2efe4, 0x2aa8b8, 0xd8782a, 0x6a7a80, 0xc84a3a],
  cerrado: [0xc0392b, 0xe8e4da, 0x4a6a3a, 0xd9a030, 0x54606c],
  minas: [0x7a1f2a, 0x1f4a6a, 0xe8dcc0, 0x2f5a40, 0x8a8a92],
  floripa: [0x4ac0d8, 0xf5f5f0, 0xf08a5a, 0x5ac8a0, 0xffd04a],
  pampa: [0x8a2f24, 0x2c4a6a, 0x5a5a40, 0xd8d4c8, 0x3a3a42],
};
export function regionalPaint(color: number): number {
  const set = PAINT[region];
  return set ? set[((color >>> 3) + (color >>> 11)) % set.length] : color;
}
/** Táxi branco no interior/Sul; amarelo no Rio. */
export function regionalTaxiColor(): number {
  return region === '' || region === 'praia' || region === 'favela' ? 0xffc82a : 0xf4f4ee;
}

const DUST: Record<string, number> = {
  amazonia: 0x6a4526, sertao: 0xc26a36, pantanal: 0x7c5a36, lencois: 0xd8c490, cerrado: 0xb05a32, pampa: 0x8a6a44,
};

const LENS = new THREE.CylinderGeometry(1, 1, 1, 16).rotateX(Math.PI / 2);
const ARCH = new THREE.TorusGeometry(1, 0.13, 6, 16, Math.PI).rotateY(Math.PI / 2);
const RB_BOARD = new THREE.SphereGeometry(1, 14, 8);
const BARREL = new THREE.CylinderGeometry(1, 1, 1, 14);

/** Farol redondo com moldura cromada, refletor e lente. */
export function headlamp(b: Batch, x: number, y: number, frontZ: number, r = 0.13): void {
  b.add('solid', LENS, 0xd8dce4, { x, y, z: frontZ - 0.01, sx: r * 1.3, sy: r * 1.1, sz: 0.06 });
  b.add('glow', LENS, 0xfff1bc, { x, y, z: frontZ - 0.04, sx: r, sy: r * 0.82, sz: 0.05 });
  b.add('glow', LENS, 0xffffff, { x: x - r * 0.25, y: y + r * 0.2, z: frontZ - 0.07, sx: r * 0.34, sy: r * 0.28, sz: 0.02 });
}

export function tailLamp(b: Batch, x: number, y: number, backZ: number): void {
  b.box('solid', 0x3a1010, x, y - 0.015, backZ, 0.4, 0.19, 0.05);
  b.box('glow', 0xff2a2a, x - 0.05, y, backZ + 0.03, 0.22, 0.13, 0.03);
  b.box('glow', 0xffa020, x + 0.12, y, backZ + 0.03, 0.09, 0.13, 0.03);
}

export function grille(b: Batch, y: number, frontZ: number, w: number): void {
  b.box('solid', 0x15161a, 0, y, frontZ, w, 0.24, 0.05);
  for (let i = 0; i < 3; i++) b.box('solid', 0xc8ccd4, 0, y + 0.04 + i * 0.07, frontZ - 0.035, w * 0.94, 0.022, 0.03);
  b.add('solid', LENS, 0xe4e8f0, { x: 0, y: y + 0.11, z: frontZ - 0.05, sx: 0.065, sy: 0.065, sz: 0.04 });
}

export function plate(b: Batch, y: number, z: number): void {
  b.box('solid', 0xf7f7f2, 0, y, z, 0.54, 0.17, 0.03);
  b.box('solid', 0x1746a8, 0, y + 0.125, z, 0.54, 0.045, 0.034);
  for (let i = 0; i < 7; i++) b.box('solid', 0x17171c, -0.18 + i * 0.06, y + 0.035, z + 0.02, 0.028, 0.07, 0.01);
}

export interface BodyDims {
  wid: number;
  len: number;
  /** base da carroceria */
  y0: number;
  /** linha da cintura (base dos vidros) */
  belt: number;
  roof: number;
  cabZ: number;
  cabLen: number;
  wheelR: number;
  axle: number;
}

export function bodyTrim(b: Batch, d: BodyDims, color: number): void {
  const half = d.wid / 2;
  for (const s of [-1, 1]) {
    for (const az of [-d.axle, d.axle]) {
      b.add('solid', ARCH, 0x22232a, { x: s * (half + 0.02), y: d.wheelR, z: az, sx: 0.8, sy: d.wheelR * 1.2, sz: d.wheelR * 1.2 });
    }
    // frisos das portas e coluna central
    for (const z of [d.cabZ - d.cabLen * 0.42, d.cabZ + 0.04, d.cabZ + d.cabLen * 0.42]) {
      b.box('solid', shade(color, 0.6), s * (half + 0.004), d.y0 + 0.16, z, 0.016, d.belt - d.y0 - 0.22, 0.026);
    }
    b.box('solid', 0x1c1d24, s * (d.wid * 0.455), d.belt, d.cabZ + 0.02, 0.04, (d.roof - d.belt) * 0.82, 0.09);
  }
  // limpadores e antena
  for (const x of [-0.3, 0.24]) b.box('solid', 0x121216, x, d.belt + 0.05, d.cabZ - d.cabLen / 2 - 0.02, 0.36, 0.022, 0.03, 0, 0, 0.14);
  b.cyl('solid', 0x2a2a30, -d.wid * 0.34, d.roof - 0.05, d.cabZ + d.cabLen * 0.4, 0.008, 0.012, 0.36, 5);
}

function roofRack(b: Batch, d: BodyDims): number {
  const y = d.roof + 0.05;
  for (const s of [-1, 1]) b.box('solid', 0x34353c, s * d.wid * 0.36, y, d.cabZ, 0.06, 0.06, d.cabLen * 0.9);
  for (const z of [-0.3, 0.3]) b.box('solid', 0x34353c, 0, y + 0.04, d.cabZ + z * d.cabLen, d.wid * 0.78, 0.045, 0.07);
  return y + 0.085;
}

/** Carga e acessórios típicos; `variant` evita que todos os carros da região sejam iguais. */
export function regionalKit(b: Batch, d: BodyDims, variant: number): void {
  const half = d.wid / 2;
  const dust = DUST[region];
  if (dust !== undefined) {
    // barro/poeira acumulados na saia e na traseira
    for (const s of [-1, 1]) {
      for (let i = 0; i < 9; i++) {
        const z = -d.len * 0.45 + (i / 8) * d.len * 0.9;
        const h = 0.035 + (((i * 37 + variant * 13) % 11) / 11) * 0.075;
        b.sph('solid', dust, s * (half + 0.004), d.y0 + h * 0.35, z, 0.012, h, 0.34);
      }
    }
    b.sph('solid', dust, 0, d.y0 + 0.14, d.len / 2 + 0.03, d.wid * 0.36, 0.13, 0.03);
  }
  const front = -d.len / 2;
  const pick = variant % 3;
  if (region === 'floripa' || region === 'praia') {
    if (pick === 2) return;
    const y = roofRack(b, d);
    const colors = [0xffd23f, 0xff5a5a, 0x2ad0c0, 0xf8f8f0];
    for (let i = 0; i <= pick; i++) {
      const x = pick ? (i - 0.5) * 0.52 : 0;
      b.add('solid', RB_BOARD, colors[(variant + i) % 4], { x, y: y + 0.07, z: d.cabZ, sx: 0.24, sy: 0.055, sz: 1.12 });
      b.box('solid', 0x1a5a8a, x, y + 0.12, d.cabZ, 0.04, 0.014, 1.9);
    }
  } else if (region === 'minas') {
    if (pick === 0) return;
    const y = roofRack(b, d);
    // latões de leite da fazenda
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.4;
      b.add('solid', BARREL, 0xb8bec8, { x, y: y + 0.2, z: d.cabZ, sx: 0.16, sy: 0.4, sz: 0.16 });
      b.add('solid', BARREL, 0x8a9098, { x, y: y + 0.45, z: d.cabZ, sx: 0.09, sy: 0.1, sz: 0.09 });
    }
  } else if (region === 'sertao') {
    const y = roofRack(b, d);
    b.add('solid', BARREL, 0x2a6ac8, { x: -0.3, y: y + 0.24, z: d.cabZ, sx: 0.23, sy: 0.48, sz: 0.23 });
    for (let i = 0; i < 2; i++) b.sph('solid', 0xc9a96a, 0.28, y + 0.12 + i * 0.2, d.cabZ + (i ? 0.08 : -0.1), 0.28, 0.13, 0.36);
  } else if (region === 'amazonia' || region === 'pantanal') {
    // snorkel e quebra-mato para estrada alagada
    b.segment('solid', 0x17181c, half + 0.05, d.belt - 0.1, d.cabZ - d.cabLen / 2 - 0.1, half - 0.02, d.roof + 0.12, d.cabZ - d.cabLen / 2 + 0.12, 0.05, 0.05, 8);
    b.box('solid', 0x17181c, half - 0.02, d.roof + 0.1, d.cabZ - d.cabLen / 2 + 0.08, 0.13, 0.13, 0.2);
    bullBar(b, d, front);
    if (pick) {
      const y = roofRack(b, d);
      for (let i = 0; i < 2; i++) {
        b.box('solid', i ? 0x9a6a3a : 0x7a5028, (i - 0.5) * 0.55, y, d.cabZ, 0.46, 0.3, 0.6);
        b.box('solid', 0x4a2e18, (i - 0.5) * 0.55, y + 0.13, d.cabZ, 0.49, 0.05, 0.63);
      }
    }
  } else if (region === 'lencois' || region === 'cerrado') {
    bullBar(b, d, front);
    const y = roofRack(b, d);
    b.add('solid', BARREL, 0x1b1c20, { x: 0, y: y + 0.11, z: d.cabZ - 0.25, sx: 0.36, sy: 0.2, sz: 0.36 });
    b.add('solid', BARREL, 0x9aa0aa, { x: 0, y: y + 0.22, z: d.cabZ - 0.25, sx: 0.16, sy: 0.03, sz: 0.16 });
    if (pick) b.box('solid', 0x3f6a3a, 0, y, d.cabZ + 0.35, 0.8, 0.22, 0.44);
  } else if (region === 'pampa') {
    if (pick === 0) return;
    const y = roofRack(b, d);
    // pelegos enrolados
    for (let i = 0; i < 2; i++) b.sph('solid', i ? 0xf2ead8 : 0xd8c8a8, 0, y + 0.16, d.cabZ + (i - 0.5) * 0.55, 0.62, 0.17, 0.22);
  }
}

function bullBar(b: Batch, d: BodyDims, front: number): void {
  const z = front - 0.13;
  for (const x of [-0.42, 0.42]) b.box('solid', 0x2c2d34, x, d.y0 - 0.06, z, 0.07, 0.56, 0.07);
  for (const h of [0.2, 0.44]) b.box('solid', 0x2c2d34, 0, d.y0 + h - 0.06, z, d.wid * 0.82, 0.065, 0.07);
}
