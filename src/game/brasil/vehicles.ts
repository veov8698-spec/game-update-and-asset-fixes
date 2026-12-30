
import { createSeatedMotoboyRider } from '../../services/motoboyModelLoader';
import { detectDevicePerformanceProfile } from '../../services/devicePerformance';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { attachBrasilCartoonHull, Batch, GRASS_BLADE_GEO, getBrasilMats, getBrasilToonGradientMap, shade, TROPICAL_LEAF_GEO, type Rng } from './gfx';
import { applyWorldCurvatureToMaterial } from '../builders';
import { buildPuddleSurface } from './roadWeather';
import { addTufts } from './critterDetail';
import { bodyTrim, grille, headlamp, plate, regionalKit, regionalPaint, regionalTaxiColor, tailLamp } from './vehicleDetail';

/** AGENTE 3 — Veículos, animais e obstáculos cartoon (geometria detalhada, rodas independentes). */
export interface Built { group: THREE.Group; wheels: THREE.Object3D[]; legs: THREE.Object3D[]; parts: Record<string, THREE.Object3D>; }

const RB = new RoundedBoxGeometry(1, 1, 1, 4, 0.22);
const RB_SMALL = new RoundedBoxGeometry(1, 1, 1, 3, 0.08);
let wheelGeo: THREE.BufferGeometry | null = null;
let hubGeo: THREE.BufferGeometry | null = null;
let tireMat: THREE.Material | null = null;
let hubMat: THREE.Material | null = null;
function wheelMeshes() {
  if (!wheelGeo) {
    // pneu com ombros arredondados (perfil torneado)
    const profile = [[0.6, -0.5], [0.9, -0.5], [0.99, -0.34], [1, -0.12], [0.96, 0], [1, 0.12], [0.99, 0.34], [0.9, 0.5], [0.6, 0.5]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    wheelGeo = new THREE.LatheGeometry(profile, 24); wheelGeo.rotateZ(Math.PI / 2);
    // aro: borda, cubo e 5 raios nas duas faces
    const rimParts: THREE.BufferGeometry[] = [];
    const disc = new THREE.CylinderGeometry(0.62, 0.62, 0.9, 20); disc.rotateZ(Math.PI / 2);
    rimParts.push(disc);
    for (const side of [-0.5, 0.5]) {
      const ring = new THREE.TorusGeometry(0.54, 0.075, 6, 20); ring.rotateY(Math.PI / 2); ring.translate(side, 0, 0);
      const cap = new THREE.SphereGeometry(0.17, 10, 6); cap.scale(0.5, 1, 1); cap.translate(side, 0, 0);
      rimParts.push(ring, cap);
      for (let i = 0; i < 5; i++) {
        const spoke = new THREE.BoxGeometry(0.11, 0.5, 0.13);
        spoke.translate(side, 0.27, 0); spoke.rotateX((i / 5) * Math.PI * 2);
        rimParts.push(spoke);
      }
    }
    hubGeo = mergeGeometries(rimParts.map((p) => p.toNonIndexed()), false)!;
    rimParts.forEach((p) => p.dispose());
    const grad = getBrasilToonGradientMap();
    tireMat = new THREE.MeshToonMaterial({ color: 0x202026, gradientMap: grad });
    hubMat = new THREE.MeshToonMaterial({ color: 0xe2e4ec, gradientMap: grad });
    applyWorldCurvatureToMaterial(tireMat); applyWorldCurvatureToMaterial(hubMat);
  }
  return { wheelGeo: wheelGeo!, hubGeo: hubGeo!, tireMat: tireMat!, hubMat: hubMat! };
}
function addWheel(g: THREE.Group, out: THREE.Object3D[], x: number, y: number, z: number, rad: number, wide = 0.26) {
  const m = wheelMeshes();
  const w = new THREE.Group();
  const tire = new THREE.Mesh(m.wheelGeo, m.tireMat); tire.scale.set(wide, rad, rad);
  attachBrasilCartoonHull(tire, true, 'prop');
  const hub = new THREE.Mesh(m.hubGeo, m.hubMat); hub.scale.set(wide, rad, rad);
  w.add(tire, hub);
  w.position.set(x, y, z);
  g.add(w); out.push(w);
}
const light = (b: Batch, c: number, x: number, y: number, z: number, w = 0.3, h = 0.16) => b.box('glow', c, x, y, z, w, h, 0.06);

interface CarSpec { len: number; wid: number; bodyH: number; cabH: number; cabLen: number; cabZ: number; wr: number; lift?: number; }
const CAR: Record<string, CarSpec> = {
  hatch: { len: 3.7, wid: 1.7, bodyH: 0.78, cabH: 0.62, cabLen: 0.58, cabZ: 0.12, wr: 0.32 },
  sedan: { len: 4.4, wid: 1.78, bodyH: 0.74, cabH: 0.6, cabLen: 0.5, cabZ: 0.05, wr: 0.34 },
  suv: { len: 4.5, wid: 1.92, bodyH: 1.0, cabH: 0.72, cabLen: 0.7, cabZ: 0.18, wr: 0.42, lift: 0.1 },
  taxi: { len: 4.4, wid: 1.78, bodyH: 0.74, cabH: 0.6, cabLen: 0.5, cabZ: 0.05, wr: 0.34 },
  beetle: { len: 4.0, wid: 1.6, bodyH: 0.8, cabH: 0.62, cabLen: 0.5, cabZ: 0.1, wr: 0.3 },
};
let kitVariant = 0;
export function buildCar(type: string, baseColor: number): Built {
  const color = type === 'taxi' ? regionalTaxiColor() : regionalPaint(baseColor);
  const variant = kitVariant++;
  const sp = CAR[type] ?? CAR.hatch;
  const b = new Batch();
  const g = new THREE.Group();
  const wheels: THREE.Object3D[] = [];
  const y0 = sp.wr * 0.8 + (sp.lift ?? 0);
  b.add('solid', RB, color, { x: 0, y: y0 + sp.bodyH / 2, z: 0, sx: sp.wid, sy: sp.bodyH, sz: sp.len });
  const cabL = sp.len * sp.cabLen;
  b.add('solid', RB, shade(color, 1.06), { x: 0, y: y0 + sp.bodyH + sp.cabH / 2 - 0.05, z: sp.len * sp.cabZ, sx: sp.wid * 0.9, sy: sp.cabH, sz: cabL });
  // vidros (parabrisa, traseiro, laterais)
  const gy = y0 + sp.bodyH + sp.cabH * 0.5 - 0.03;
  const cz = sp.len * sp.cabZ;
  b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: gy, z: cz - cabL / 2 + 0.02, sx: sp.wid * 0.74, sy: sp.cabH * 0.70, sz: 0.08, rx: -0.42 });
  b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: gy, z: cz + cabL / 2 - 0.02, sx: sp.wid * 0.70, sy: sp.cabH * 0.66, sz: 0.08, rx: 0.42 });
  for (const s of [-1, 1]) b.add('glass', RB_SMALL, 0x2a4660, { x: s * (sp.wid * 0.45 + 0.01), y: gy, z: cz, sx: 0.06, sy: sp.cabH * 0.64, sz: cabL * 0.80 });
  // faixa lateral, maçanetas, retrovisores conectados à porta, faróis/lanternas
  for (const s of [-1, 1]) {
    b.box('solid', shade(color, 0.7), s * (sp.wid / 2 + 0.005), y0 + 0.08, 0, 0.03, 0.16, sp.len * 0.9);
    b.box('solid', 0xe8e8ee, s * (sp.wid / 2 + 0.025), y0 + sp.bodyH * 0.72, sp.len * 0.1, 0.05, 0.05, 0.22);
    b.box('solid', 0x2a2a30, s * (sp.wid * 0.46), y0 + sp.bodyH + 0.06, cz - cabL / 2 + 0.14, 0.14, 0.06, 0.08);
    b.add('solid', RB_SMALL, color, { x: s * (sp.wid * 0.48 + 0.08), y: y0 + sp.bodyH + 0.11, z: cz - cabL / 2 + 0.14, sx: 0.12, sy: 0.11, sz: 0.18 });
    headlamp(b, s * sp.wid * 0.33, y0 + sp.bodyH * 0.66, -sp.len / 2);
    tailLamp(b, s * sp.wid * 0.34, y0 + sp.bodyH * 0.66, sp.len / 2);
  }
  b.box('solid', 0x2a2a30, 0, y0 - 0.02, -sp.len / 2 - 0.03, sp.wid * 0.96, 0.22, 0.14);
  b.box('solid', 0x2a2a30, 0, y0 - 0.02, sp.len / 2 + 0.03, sp.wid * 0.96, 0.22, 0.14);
  grille(b, y0 + 0.24, -sp.len / 2 - 0.02, sp.wid * 0.4);
  plate(b, y0 + 0.08, sp.len / 2 + 0.11);
  const dims = {
    wid: sp.wid, len: sp.len, y0, belt: y0 + sp.bodyH, roof: y0 + sp.bodyH + sp.cabH - 0.05,
    cabZ: cz, cabLen: cabL, wheelR: sp.wr, axle: sp.len * 0.32,
  };
  bodyTrim(b, dims, color);
  if (type !== 'taxi') regionalKit(b, dims, variant);
  if (type === 'taxi') {
    b.box('solid', 0x1a1a1a, 0, y0 + sp.bodyH + sp.cabH - 0.08, cz, 0.72, 0.22, 0.28);
    b.box('glow', 0xfff6c0, 0, y0 + sp.bodyH + sp.cabH - 0.02, cz, 0.56, 0.11, 0.30);
    b.box('solid', 0x1a1a1a, 0, y0 + sp.bodyH * 0.55, 0, sp.wid + 0.02, 0.1, 0.9); // faixa xadrez simplificada
  }
  if (type === 'beetle') {
    b.sph('solid', color, 0, y0 + sp.bodyH + 0.12, cz, sp.wid * 0.5, sp.cabH * 0.9, cabL * 0.55);
    for (const s of [-1, 1]) b.sph('solid', shade(color, 1.05), s * sp.wid * 0.42, y0 + 0.4, -sp.len * 0.33, 0.3, 0.38, 0.55);
  }
  g.add(b.build(true));
  const wx = sp.wid / 2 + 0.02;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) addWheel(g, wheels, sx * wx, sp.wr, sz * sp.len * 0.32, sp.wr, 0.26);
  return { group: g, wheels, legs: [], parts: {} };
}

export function buildBox(type: 'van' | 'bus' | 'delivery' | 'kombi' | 'truck', baseColor: number): Built {
  const color = type === 'bus' ? baseColor : regionalPaint(baseColor);
  const b = new Batch(); const g = new THREE.Group(); const wheels: THREE.Object3D[] = [];
  let len = 4.9, wid = 1.95, h = 1.7, wr = 0.36;
  if (type === 'bus') { len = 10.4; wid = 2.55; h = 2.7; wr = 0.5; }
  if (type === 'delivery') { len = 6.2; wid = 2.1; h = 2.3; wr = 0.4; }
  if (type === 'truck') { len = 8.2; wid = 2.4; h = 2.6; wr = 0.5; }
  const y0 = wr * 0.8;
  if (type === 'truck') {
    b.add('solid', RB, color, { x: 0, y: y0 + 1.05, z: -len * 0.34, sx: wid * 0.96, sy: 1.9, sz: 2.35 });
    b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: y0 + 1.48, z: -len * 0.34 - 1.15, sx: wid * 0.8, sy: 0.78, sz: 0.06 });
    b.add('solid', RB, 0xe8e0d0, { x: 0, y: y0 + 1.56, z: len * 0.17, sx: wid, sy: 2.38, sz: len * 0.62 });
    for (let i = 0; i < 6; i++) b.box('solid', shade(0xe8e0d0, 0.85), 0, y0 + 0.48, len * 0.17 + (i - 2.5) * 1.0, wid + 0.03, 2.15, 0.05);
    b.box('solid', 0x3a3a40, 0, y0 - 0.02, 0, wid * 0.84, 0.46, len * 0.94);
    for (const s of [-1, 1]) {
      light(b, 0xfff2c0, s * 0.8, y0 + 0.68, -len * 0.34 - 1.17, 0.4, 0.22);
      light(b, 0xff2a2a, s * 0.88, y0 + 0.56, len * 0.48 + 0.01, 0.32, 0.20);
    }
  } else {
    b.add('solid', RB, color, { x: 0, y: y0 + h / 2, z: 0, sx: wid, sy: h, sz: len });
    const two = type === 'kombi' ? 0xf5f0e0 : type === 'bus' ? 0xf5f5f5 : null;
    if (two) b.add('solid', RB, two, { x: 0, y: y0 + h * 0.72, z: 0, sx: wid + 0.02, sy: h * 0.5, sz: len * 0.96 });
    if (type === 'bus') {
      b.box('solid', 0x2a8ae8, 0, y0 + 0.55, 0, wid + 0.03, 0.35, len * 0.98);
      for (const s of [-1, 1]) for (let i = 0; i < 7; i++) b.add('glass', RB_SMALL, 0x2a4660, { x: s * (wid / 2 + 0.015), y: y0 + h * 0.7, z: -len / 2 + 1.4 + i * 1.3, sx: 0.06, sy: 0.9, sz: 1.0 });
      b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: y0 + h * 0.66, z: -len / 2 - 0.01, sx: wid * 0.88, sy: 1.2, sz: 0.06 });
      b.box('glow', 0xffc82a, 0, y0 + h * 0.88, -len / 2 - 0.03, 1.2, 0.28, 0.05);
      b.box('solid', 0x1a1a1a, 0, y0 + h - 0.04, 0, wid * 0.6, 0.22, 1.4);
    } else {
      b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: y0 + h * 0.62, z: -len / 2 + 0.01, sx: wid * 0.84, sy: h * 0.38, sz: 0.06, rx: -0.18 });
      for (const s of [-1, 1]) b.add('glass', RB_SMALL, 0x2a4660, { x: s * (wid / 2 + 0.015), y: y0 + h * 0.64, z: -len * 0.2, sx: 0.06, sy: h * 0.3, sz: len * 0.28 });
    }
    for (const s of [-1, 1]) { light(b, 0xfff2c0, s * wid * 0.34, y0 + h * 0.22, -len / 2 - 0.02, 0.34, 0.2); light(b, 0xff2a2a, s * wid * 0.36, y0 + h * 0.25, len / 2 + 0.02, 0.3, 0.2); }
    b.box('solid', 0x2a2a30, 0, y0 - 0.02, -len / 2 - 0.04, wid * 0.96, 0.22, 0.14);
  }
  const front = type === 'truck' ? -len * 0.34 - 1.18 : -len / 2 - 0.03;
  for (const sd of [-1, 1]) headlamp(b, sd * wid * 0.34, y0 + h * 0.22, front, 0.15);
  grille(b, y0 + h * 0.12, front, wid * 0.36);
  plate(b, y0 + 0.02, (type === 'truck' ? len * 0.48 : len / 2) + 0.06);
  if (type === 'kombi' || type === 'van') {
    const roof = y0 + h - 0.02;
    regionalKit(b, { wid, len, y0, belt: y0 + h * 0.5, roof, cabZ: 0, cabLen: len * 0.7, wheelR: wr, axle: len * 0.3 }, kitVariant++);
  }
  g.add(b.build(true));
  const n = type === 'bus' ? [-0.32, 0.28] : type === 'truck' ? [-0.34, 0.2, 0.36] : [-0.3, 0.3];
  for (const sx of [-1, 1]) for (const zz of n) addWheel(g, wheels, sx * (wid / 2 + 0.02), wr, zz * len, wr, 0.3);
  return { group: g, wheels, legs: [], parts: {} };
}

export function buildPickup(wood: boolean, baseColor: number): Built {
  const color = regionalPaint(baseColor);
  const b = new Batch(); const g = new THREE.Group(); const wheels: THREE.Object3D[] = [];
  const wr = 0.42, y0 = wr * 0.8 + 0.12, wid = 1.9, len = 5.0;
  b.add('solid', RB, color, { x: 0, y: y0 + 0.45, z: -len * 0.12, sx: wid, sy: 0.9, sz: len * 0.7 });
  b.add('solid', RB, shade(color, 1.05), { x: 0, y: y0 + 1.15, z: -len * 0.18, sx: wid * 0.88, sy: 0.7, sz: 1.7 });
  b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: y0 + 1.18, z: -len * 0.18 - 0.87, sx: wid * 0.74, sy: 0.5, sz: 0.06, rx: -0.45 });
  for (const s of [-1, 1]) b.add('glass', RB_SMALL, 0x2a4660, { x: s * (wid * 0.44 + 0.02), y: y0 + 1.18, z: -len * 0.18, sx: 0.06, sy: 0.48, sz: 1.25 });
  // caçamba (madeira se wood)
  const bedCol = wood ? 0x9a6a38 : shade(color, 0.85);
  b.box('solid', shade(bedCol, 0.6), 0, y0 + 0.05, len * 0.27, wid * 0.9, 0.12, len * 0.42);
  for (const s of [-1, 1]) {
    b.box('solid', bedCol, s * wid * 0.46, y0 + 0.1, len * 0.27, 0.1, 0.8, len * 0.42);
    if (wood) for (let i = 0; i < 5; i++) b.box('solid', 0x6a4a28, s * (wid * 0.46 + 0.06), y0 + 0.12, len * 0.27 - 0.8 + i * 0.4, 0.03, 0.74, 0.04);
  }
  b.box('solid', bedCol, 0, y0 + 0.1, len * 0.48, wid * 0.9, 0.8, 0.1);
  b.box('solid', bedCol, 0, y0 + 0.1, len * 0.06, wid * 0.9, 0.8, 0.1);
  if (wood) { b.box('solid', 0xe8c84a, -0.3, y0 + 0.17, len * 0.3, 0.5, 0.5, 0.5); b.box('solid', 0x4a8a4a, 0.35, y0 + 0.17, len * 0.35, 0.6, 0.4, 0.5); } // carga: caixotes
  for (const s of [-1, 1]) { light(b, 0xfff2c0, s * 0.7, y0 + 0.55, -len * 0.47, 0.34, 0.3); light(b, 0xff2a2a, s * 0.8, y0 + 0.55, len * 0.485, 0.26, 0.2); }
  b.box('solid', 0xcfcfd4, 0, y0 + 0.15, -len * 0.48, wid * 0.98, 0.18, 0.16); // para-choque cromado
  b.box('solid', 0x1a1a1e, 0, y0 + 0.5, -len * 0.475, 0.9, 0.35, 0.05);
  for (const sd of [-1, 1]) headlamp(b, sd * wid * 0.33, y0 + 0.55, -len * 0.47);
  grille(b, y0 + 0.36, -len * 0.47, wid * 0.42);
  plate(b, y0 + 0.02, len * 0.4);
  regionalKit(b, { wid, len: len * 0.9, y0, belt: y0 + 0.9, roof: y0 + 1.5, cabZ: -len * 0.18, cabLen: 1.7, wheelR: wr, axle: len * 0.3 }, kitVariant++);
  g.add(b.build(true));
  for (const sx of [-1, 1]) for (const zz of [-0.3, 0.32]) addWheel(g, wheels, sx * (wid / 2 + 0.02), wr, zz * len, wr, 0.3);
  return { group: g, wheels, legs: [], parts: {} };
}

export function buildTractor(color: number): Built {
  const b = new Batch(); const g = new THREE.Group(); const wheels: THREE.Object3D[] = [];
  // chassi conectando eixo dianteiro ao traseiro
  b.box('solid', 0x2a2a30, 0, 0.52, -0.35, 1.0, 0.34, 2.85);
  // bloco do motor + capô cilíndrico perfeitamente encaixado em y = 1.25
  b.add('solid', RB, color, { x: 0, y: 1.15, z: -0.95, sx: 1.16, sy: 0.92, sz: 1.85 });
  b.cyl('solid', shade(color, 0.84), 0, 1.25, -1.85, 0.42, 0.46, 0.85, 12, Math.PI / 2, 0);
  b.box('solid', 0x2a2a30, 0, 0.88, -2.26, 0.82, 0.74, 0.12);
  // escapamento saindo diretamente do capô
  b.cyl('solid', 0x2a2a30, 0.38, 1.45, -1.35, 0.065, 0.075, 0.95, 8);
  // cabine e teto apoiados sem fresta
  b.add('solid', RB, 0xe8e8ee, { x: 0, y: 1.82, z: 0.38, sx: 1.36, sy: 1.56, sz: 1.48 });
  b.add('glass', RB_SMALL, 0x2a4660, { x: 0, y: 1.96, z: 0.38, sx: 1.40, sy: 0.88, sz: 1.28 });
  b.box('solid', color, 0, 2.58, 0.38, 1.52, 0.14, 1.68);
  b.box('glow', 0xfff2c0, 0.44, 1.08, -2.33, 0.24, 0.20, 0.05);
  b.box('glow', 0xfff2c0, -0.44, 1.08, -2.33, 0.24, 0.20, 0.05);
  g.add(b.build(true));
  for (const sx of [-1, 1]) { addWheel(g, wheels, sx * 0.95, 0.95, 0.5, 0.95, 0.5); addWheel(g, wheels, sx * 0.8, 0.5, -1.7, 0.5, 0.3); }
  return { group: g, wheels, legs: [], parts: {} };
}

export function buildCart(): Built {
  const b = new Batch(); const g = new THREE.Group(); const wheels: THREE.Object3D[] = []; const legs: THREE.Object3D[] = [];
  // carroça assentada sobre eixo das rodas (rad = 0.62)
  b.box('solid', 0x9a6a38, 0, 0.66, 1.1, 1.7, 0.14, 2.5);
  for (const s of [-1, 1]) b.box('solid', 0x7a4a24, s * 0.84, 0.78, 1.1, 0.08, 0.76, 2.5);
  b.box('solid', 0x7a4a24, 0, 0.78, 2.34, 1.7, 0.76, 0.08);
  b.box('solid', 0xe8c84a, -0.35, 0.80, 1.25, 0.7, 0.58, 0.7);
  b.box('solid', 0x4a9a4a, 0.38, 0.80, 1.65, 0.62, 0.50, 0.62);
  // travessa e varais horizontais centrados em y = 0.85 ligando carroça ao arreio do burro
  b.box('solid', 0x6a4a28, 0, 0.78, -0.18, 1.0, 0.12, 0.10);
  for (const s of [-1, 1]) {
    b.cyl('solid', 0x6a4a28, s * 0.42, 0.85, -1.25, 0.045, 0.045, 2.35, 6, Math.PI / 2, 0);
  }
  // burro com arreio, pescoço, cabeça e cauda conectados
  const fur = 0x8a7a68;
  b.box('solid', 0x4a2e18, 0, 0.78, -2.32, 0.88, 0.16, 0.14);
  b.add('solid', RB, fur, { x: 0, y: 1.04, z: -2.30, sx: 0.72, sy: 0.68, sz: 1.42 });
  b.add('solid', RB, fur, { x: 0, y: 1.32, z: -2.92, sx: 0.34, sy: 0.48, sz: 0.36, rx: 0.38 });
  b.add('solid', RB, fur, { x: 0, y: 1.54, z: -3.22, sx: 0.36, sy: 0.38, sz: 0.58, rx: 0.35 });
  b.add('solid', RB_SMALL, 0xf0e6d6, { x: 0, y: 1.46, z: -3.50, sx: 0.28, sy: 0.24, sz: 0.22, rx: 0.35 });
  for (const s of [-1, 1]) b.cone('solid', fur, s * 0.12, 1.66, -3.10, 0.07, 0.42, 6);
  b.cyl('solid', shade(fur, 0.72), 0, 0.72, -1.52, 0.03, 0.04, 0.44, 5, -0.35, 0);
  g.add(b.build(true));
  for (const sx of [-1, 1]) addWheel(g, wheels, sx * 0.95, 0.62, 1.15, 0.62, 0.1);
  const donkeyLegMat = new THREE.MeshToonMaterial({ color: fur, gradientMap: getBrasilToonGradientMap() });
  applyWorldCurvatureToMaterial(donkeyLegMat);
  const donkeyLegGeo = new THREE.CylinderGeometry(0.07, 0.06, 0.84, 6);
  for (const [dx, dz] of [[-0.22, -1.82], [0.22, -1.82], [-0.22, -2.78], [0.22, -2.78]]) {
    const l = new THREE.Group(); l.position.set(dx, 0.80, dz);
    const lm = new THREE.Mesh(donkeyLegGeo, donkeyLegMat);
    attachBrasilCartoonHull(lm, true, 'prop');
    lm.position.y = -0.38; l.add(lm); g.add(l); legs.push(l);
  }
  return { group: g, wheels, legs, parts: {} };
}


let riderCounter = 0;
const NPC_RIDERS = ['motoboy_1', 'motoboy_2', 'motoboy_4', 'motoboy_6', 'motoboy_8', 'motoboy_11', 'motoboy_12'] as const;

function attachNpcRider(target: THREE.Group): void {
  if (typeof window === 'undefined') return;
  const id = NPC_RIDERS[riderCounter++ % NPC_RIDERS.length];
  void createSeatedMotoboyRider(id)
    .then((rider) => {
      rider.root.traverse((o) => {
        const mat = (o as THREE.Mesh).material;
        if (mat) (Array.isArray(mat) ? mat : [mat]).forEach(applyWorldCurvatureToMaterial);
      });
      target.add(rider.root);
    })
    .catch((err) => console.warn('[brasil] piloto NPC indisponível', err));
}

export function buildMoto(color: number, bike = false): Built {
  const b = new Batch(); const g = new THREE.Group(); const wheels: THREE.Object3D[] = [];
  if (bike) {
    // quadro completo conectando cubos (y = 0.36) ao selim e guidão
    b.cyl('solid', color, 0, 0.36, 0.48, 0.038, 0.038, 0.70, 6, -0.45, 0);
    b.cyl('solid', color, 0, 0.36, -0.55, 0.038, 0.038, 0.72, 6, 0.28, 0);
    b.cyl('solid', color, 0, 0.88, -0.05, 0.038, 0.038, 0.88, 6, Math.PI / 2, 0);
    b.cyl('solid', color, 0, 0.38, -0.22, 0.038, 0.038, 0.74, 6, -0.82, 0);
    b.box('solid', 0x2a2a30, 0, 0.96, 0.36, 0.16, 0.07, 0.36);
    b.box('solid', 0x2a2a30, 0, 1.02, -0.48, 0.62, 0.05, 0.05);
    // ciclista conectado ao selim e pedais
    b.cyl('solid', 0x2a6ac8, 0, 0.98, 0.26, 0.16, 0.20, 0.58, 8, -0.25, 0);
    b.sph('solid', 0xf0c090, 0, 1.68, 0.15, 0.17);
    b.sph('solid', 0xffd02a, 0, 1.75, 0.14, 0.19, 0.12, 0.19);
    for (const s of [-1, 1]) b.cyl('solid', 0x2a2a30, s * 0.12, 0.42, 0.20, 0.065, 0.07, 0.58, 6, 0.35, 0);
    g.add(b.build(true));
    for (const z of [-0.65, 0.65]) addWheel(g, wheels, 0, 0.36, z, 0.36, 0.05);
    return { group: g, wheels, legs: [], parts: {} };
  }
  b.add('solid', RB, color, { x: 0, y: 0.76, z: -0.14, sx: 0.42, sy: 0.42, sz: 0.96 });
  b.add('solid', RB, shade(color, 0.72), { x: 0, y: 0.52, z: 0.12, sx: 0.36, sy: 0.34, sz: 0.58 });
  b.box('solid', 0x1a1a1e, 0, 0.88, 0.42, 0.36, 0.12, 0.84);
  // garfo dianteiro ligando cubo dianteiro ao guidão
  b.cyl('solid', 0xcfcfd4, 0, 0.36, -0.68, 0.045, 0.045, 0.80, 6, 0.26, 0);
  b.box('solid', 0x1a1a1e, 0, 1.10, -0.58, 0.72, 0.06, 0.06);
  b.box('glow', 0xfff2c0, 0, 0.90, -0.72, 0.22, 0.20, 0.08);
  b.box('solid', 0xcfcfd4, 0.20, 0.36, 0.55, 0.11, 0.11, 0.65);
  // caixa de entrega; o piloto é um motoboy 3D rigado (anatomia + contorno cartoon)
  b.box('solid', 0xffc82a, 0, 1.12, 0.72, 0.42, 0.44, 0.38);
  attachNpcRider(g);
  g.add(b.build(true));
  for (const z of [-0.78, 0.80]) addWheel(g, wheels, 0, 0.36, z, 0.36, 0.12);
  return { group: g, wheels, legs: [], parts: {} };
}

/* ---------------------------- ANIMAIS (patas animadas) ---------------------------- */
interface CritterSpec { body: [number, number, number]; col: number; belly?: number; head: number; legLen: number; legs: number; neck?: number; ears?: number; snout?: number; spots?: number; horns?: boolean; scale?: number; }
const CRIT: Record<string, CritterSpec> = {
  capybara: { body: [0.55, 0.5, 1.1], col: 0xa87040, head: 0.3, legLen: 0.32, legs: 4, snout: 0.25, ears: 0.06 },
  tatu: { body: [0.38, 0.3, 0.8], col: 0x8a8a90, head: 0.16, legLen: 0.2, legs: 4, snout: 0.2, ears: 0.06, spots: 0x6a6a72 },
  ema: { body: [0.5, 0.6, 0.9], col: 0x8a8070, head: 0.16, legLen: 1.0, legs: 2, neck: 0.88 },
  cow: { body: [0.7, 0.8, 1.5], col: 0xf2eee6, head: 0.3, legLen: 0.6, legs: 4, snout: 0.25, spots: 0x2a2a2a, horns: true, ears: 0.1 },
  horse: { body: [0.6, 0.8, 1.7], col: 0xa8622e, head: 0.28, legLen: 1.0, legs: 4, neck: 0.72, snout: 0.35, ears: 0.07 },
  dog: { body: [0.3, 0.3, 0.7], col: 0xe8a548, head: 0.2, legLen: 0.3, legs: 4, snout: 0.15, ears: 0.1 },
  ox: { body: [0.8, 0.9, 1.7], col: 0xe6dccb, head: 0.32, legLen: 0.7, legs: 4, snout: 0.28, horns: true, ears: 0.12 },
  surfer: { body: [0.3, 0.68, 0.3], col: 0x2a8ae8, head: 0.2, legLen: 0.78, legs: 2 },
};
interface QuadLook { belly: number; dark: number; muzzle: number; hoof: number; headLen: number; headW: number }
const QUAD: Record<string, QuadLook> = {
  capybara: { belly: 0xc98f58, dark: 0x7a4c28, muzzle: 0x8a5a34, hoof: 0x4a3020, headLen: 1.25, headW: 0.86 },
  cow: { belly: 0xffffff, dark: 0x2c2a33, muzzle: 0xf5a8a8, hoof: 0x3a3440, headLen: 1.1, headW: 0.8 },
  horse: { belly: 0xb9733c, dark: 0x4a2a1a, muzzle: 0x7c4a2a, hoof: 0x2c2228, headLen: 1.35, headW: 0.62 },
  dog: { belly: 0xffe6b8, dark: 0x9a5a22, muzzle: 0xffe6b8, hoof: 0xffe6b8, headLen: 1.0, headW: 0.86 },
  ox: { belly: 0xfff6e4, dark: 0x9c8f86, muzzle: 0x6e625e, hoof: 0x3a3440, headLen: 1.15, headW: 0.76 },
};
const legGeoCache = new Map<string, THREE.BufferGeometry>();
let quadLegMat: THREE.MeshToonMaterial | null = null;
/** Perna afunilada + casco/pata em 1 malha com cor por vértice (pé exatamente em y = 0). */
function quadLegGeo(type: string, legLen: number, col: number, hoof: number, r: number): THREE.BufferGeometry {
  const cached = legGeoCache.get(type);
  if (cached) return cached;
  const hoofH = Math.min(0.13, legLen * 0.3);
  const parts: Array<[THREE.BufferGeometry, number]> = [
    [new THREE.CylinderGeometry(r * 1.3, r * 0.82, legLen + 0.1 - hoofH, 9).translate(0, (hoofH - legLen + 0.1) / 2, 0), col],
    [new THREE.CylinderGeometry(r * 0.92, r * 1.12, hoofH, 9).translate(0, -legLen + hoofH / 2, -r * 0.12), hoof],
  ];
  const c = new THREE.Color();
  const geos = parts.map(([geo, hex]) => {
    const g = geo.toNonIndexed();
    g.deleteAttribute('uv');
    c.setHex(hex);
    const n = g.attributes.position.count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    geo.dispose();
    return g;
  });
  const merged = mergeGeometries(geos, false)!;
  legGeoCache.set(type, merged);
  return merged;
}

/** Quadrúpede cartoon orgânico: peito, barriga e garupa arredondados, pescoço conectado, olhos vivos. Frente = -Z. */
function buildOrganicQuadruped(type: string, sp: CritterSpec): Built {
  const look = QUAD[type];
  const b = new Batch();
  const g = new THREE.Group();
  const legs: THREE.Object3D[] = [];
  const [bw, bh, bl] = sp.body;
  const by = sp.legLen + bh / 2;
  const W = bw * (bw < 0.4 ? 0.62 : 0.74), H = bh * 0.56;
  b.sph('solid', sp.col, 0, by + bh * 0.05, -bl * 0.25, W * 0.9, H * 1.06, bl * 0.3);
  b.sph('solid', sp.col, 0, by, 0.02, W, H, bl * 0.44);
  b.sph('solid', sp.col, 0, by + bh * 0.04, bl * 0.27, W * 0.93, H * 1.03, bl * 0.29);
  b.sph('solid', look.belly, 0, by - bh * 0.17, 0, W * 0.84, H * 0.8, bl * 0.42);
  if (type === 'cow') {
    for (const [px, py, pz, pr] of [[0.72, 0.14, -0.3, 0.3], [-0.74, 0.1, 0.16, 0.34], [0.66, 0.02, 0.5, 0.26], [-0.6, 0.24, -0.52, 0.22]]) {
      b.sph('solid', look.dark, px * W, by + py, pz * bl * 0.62, W * 0.36, bh * pr, bl * pr * 0.62);
    }
    b.sph('solid', 0xf5a8a8, 0, by - bh * 0.52, bl * 0.24, 0.17, 0.12, 0.2);
  }
  if (type === 'ox') b.sph('solid', shade(sp.col, 0.92), 0, by + bh * 0.52, -bl * 0.24, W * 0.42, bh * 0.26, bl * 0.16);

  const hr = sp.head;
  let hx = by + bh * 0.3, hz = -bl * 0.5 - hr * 0.5;
  if (sp.neck) {
    const ny = by + bh * 0.2, nz = -bl * 0.36;
    hx = ny + sp.neck * 0.94; hz = nz - sp.neck * 0.5;
    b.segment('solid', sp.col, 0, ny, nz, 0, hx, hz, hr * 0.62, hr * 1.1, 11);
    for (let i = 0; i < 6; i++) { // crina
      const t = i / 5;
      b.sph('solid', look.dark, 0, ny + (hx - ny) * t + hr * 0.42, nz + (hz - nz) * t + hr * 0.72 * (1 - t * 0.35), hr * 0.24, hr * 0.44, hr * 0.4);
    }
  } else {
    b.segment('solid', sp.col, 0, by + bh * 0.12, -bl * 0.34, 0, hx, hz, hr * 0.78, hr * 1.18, 11);
  }
  b.sph('solid', shade(sp.col, 1.04), 0, hx, hz, hr * look.headW, hr * 0.86, hr * look.headLen * 0.86);
  const sn = sp.snout ?? 0.2;
  const mz = hz - hr * 0.62 - sn * 0.42, my = hx - hr * 0.22;
  b.sph('solid', look.muzzle, 0, my, mz, hr * look.headW * 0.76, hr * 0.56, hr * 0.42 + sn * 0.5);
  for (const s of [-1, 1]) {
    b.sph('solid', 0xffffff, s * hr * look.headW * 0.66, hx + hr * 0.26, hz - hr * 0.48, hr * 0.24, hr * 0.27, hr * 0.2);
    b.sph('glow', 0x15131a, s * hr * look.headW * 0.74, hx + hr * 0.25, hz - hr * 0.62, hr * 0.13, hr * 0.17, hr * 0.12);
    b.sph('glow', 0x2a1c1c, s * hr * 0.2, my + hr * 0.1, mz - (hr * 0.42 + sn * 0.5) * 0.93, hr * 0.08, hr * 0.07, hr * 0.05);
    const er = sp.ears ?? 0.06;
    if (type === 'dog') b.sph('solid', look.dark, s * hr * 0.86, hx + hr * 0.3, hz + hr * 0.1, hr * 0.2, hr * 0.56, hr * 0.36);
    else b.sph('solid', shade(sp.col, 0.8), s * hr * (sp.horns ? 1.02 : 0.62), hx + hr * (sp.horns ? 0.34 : 0.8), hz + hr * 0.16, er * (sp.horns ? 1.7 : 0.95), er * (sp.horns ? 0.75 : 1.5), er * 0.8);
    if (sp.horns) {
      const L = type === 'ox' ? 1.5 : 1;
      b.segment('solid', 0xf6ead0, s * hr * 0.46, hx + hr * 0.66, hz + hr * 0.05, s * hr * (0.8 + 0.34 * L), hx + hr * (0.8 + 0.52 * L), hz - hr * 0.1, 0.018, 0.062, 7);
    }
  }
  if (type === 'horse') b.sph('solid', 0xfff6e8, 0, hx + hr * 0.12, hz - hr * 0.86, hr * 0.17, hr * 0.42, hr * 0.3);
  if (type === 'dog') b.sph('glow', 0x201a20, 0, my + hr * 0.24, mz - hr * 0.62, hr * 0.17, hr * 0.13, hr * 0.12);

  // cauda ancorada na garupa
  const ty = by + bh * 0.3, tz = bl * 0.5;
  if (type === 'horse') {
    b.segment('solid', look.dark, 0, ty, tz - 0.05, 0, ty - 0.3, tz + 0.2, 0.1, 0.07, 8);
    b.sph('solid', look.dark, 0, ty - 0.52, tz + 0.2, 0.1, 0.34, 0.12);
  } else if (type === 'dog') {
    b.segment('solid', sp.col, 0, ty, tz - 0.04, 0, ty + 0.26, tz + 0.16, 0.03, 0.055, 7);
  } else if (type !== 'capybara') {
    b.segment('solid', shade(sp.col, 0.88), 0, ty, tz - 0.05, 0, ty - 0.5, tz + 0.12, 0.028, 0.04, 6);
    b.sph('solid', look.dark, 0, ty - 0.56, tz + 0.13, 0.06, 0.13, 0.06);
  }
  g.add(b.build(true));
  if (type === 'capybara' || type === 'dog' || type === 'ox') {
    addTufts(g, `fur-${type}`, [
      { c: [0, by + bh * 0.05, -bl * 0.25], r: [W * 0.9, H * 1.06, bl * 0.3] },
      { c: [0, by, 0.02], r: [W, H, bl * 0.44] },
      { c: [0, by + bh * 0.04, bl * 0.27], r: [W * 0.93, H * 1.03, bl * 0.29] },
      { c: [0, hx, hz], r: [hr * look.headW, hr * 0.86, hr * look.headLen * 0.86] },
    ], {
      colors: [sp.col, shade(sp.col, 1.16), shade(sp.col, 0.78), sp.col],
      count: type === 'capybara' ? 900 : 560, length: type === 'capybara' ? 0.15 : 0.1, width: 0.024,
      comb: 0.78, flat: 0.6, minNy: -0.45,
    });
  }

  if (!quadLegMat) {
    quadLegMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: getBrasilToonGradientMap() });
    applyWorldCurvatureToMaterial(quadLegMat);
  }
  const legGeo = quadLegGeo(type, sp.legLen, shade(sp.col, 0.9), look.hoof, Math.max(0.062, bw * 0.17));
  for (let i = 0; i < 4; i++) {
    const lg = new THREE.Group();
    lg.position.set((i % 2 ? 1 : -1) * W * 0.62, sp.legLen, (i < 2 ? -1 : 1) * bl * 0.29);
    const m = new THREE.Mesh(legGeo, quadLegMat);
    attachBrasilCartoonHull(m, true, 'prop');
    lg.add(m); g.add(lg); legs.push(lg);
  }
  return { group: g, wheels: [], legs, parts: {} };
}

export function buildCritter(type: string): Built {
  const sp = CRIT[type] ?? CRIT.dog;
  const b = new Batch(); const g = new THREE.Group(); const legs: THREE.Object3D[] = [];
  const [bw, bh, bl] = sp.body;
  const by = sp.legLen + bh / 2;
  if (type === 'ema') {
    return buildRealisticEma();
  }
  if (type === 'tatu') {
    return buildRealisticTatu();
  }
  if (QUAD[type]) {
    return buildOrganicQuadruped(type, sp);
  }
  if (type === 'surfer') {
    // surfista com bermuda, torso, cabeça, prancha debaixo do braço e pernas encostando em y = 0
    b.add('solid', RB, 0x2a8ae8, { x: 0, y: 0.84, z: 0, sx: 0.46, sy: 0.28, sz: 0.30 });
    b.add('solid', RB, 0xe84a8a, { x: 0, y: 1.20, z: 0, sx: 0.48, sy: 0.56, sz: 0.28 });
    b.sph('solid', 0xf0c090, 0, 1.66, 0, 0.20);
    b.sph('solid', 0x2a2a2a, 0, 1.73, 0, 0.21, 0.14, 0.21);
    b.sph('solid', 0xffc82a, 0.38, 1.16, 0, 0.055, 0.86, 0.25); // prancha oval acima do chão (0.30..2.02)
    b.sph('solid', 0xff5a3a, 0.40, 1.16, 0, 0.056, 0.8, 0.07);
    for (const s of [-1, 1]) b.segment('solid', 0xf0c090, s * 0.23, 1.42, 0, s * 0.33, 1.0, -0.1, 0.055, 0.07, 7);
    for (const s of [-1, 1]) b.sph('glow', 0x15131a, s * 0.075, 1.67, -0.185, 0.028);
    g.add(b.build(true));
    const skinMat = new THREE.MeshToonMaterial({ color: 0xf0c090, gradientMap: getBrasilToonGradientMap() });
    applyWorldCurvatureToMaterial(skinMat);
    const legGeo = new THREE.CylinderGeometry(0.085, 0.07, sp.legLen + 0.06, 8);
    for (const sx of [-1, 1]) {
      const lg = new THREE.Group();
      lg.position.set(sx * 0.14, sp.legLen, 0);
      const m = new THREE.Mesh(legGeo, skinMat);
      m.position.y = -sp.legLen / 2 + 0.03; // pé exatamente em y = 0
      attachBrasilCartoonHull(m, true, 'prop');
      lg.add(m); g.add(lg); legs.push(lg);
    }
  }
  return { group: g, wheels: [], legs, parts: {} };
}

/**
 * Avestruz / Ema estilizada cartoon-realista com plumagem em camadas, asas articuladas,
 * pescoço longo curvado em S com cabeça expressiva e bico achatado, e pernas de 2 segmentos
 * (coxa + joelho invertido + tarso + pés de 2 dedos assentados exatamente em y = 0).
 */
function buildRealisticEma(): Built {
  const g = new THREE.Group();
  const grad = getBrasilToonGradientMap();
  const mkMat = (color: number) => {
    const m = new THREE.MeshToonMaterial({ color, gradientMap: grad });
    applyWorldCurvatureToMaterial(m);
    return m;
  };

  const darkPlume = mkMat(0x3a3634);   // dorso e corpo plumado escuro-carvão
  const midPlume = mkMat(0x5b534c);    // camada média acinzentada/marrom-ema
  const creamPlume = mkMat(0xece4d4);  // pontas claras da cauda/asas e colarinho
  const bellyPlume = mkMat(0xd2c5b0);  // peito/barriga claros
  const skinMat = mkMat(0xcfa58c);     // pescoço e coxa musculosa rosado-bege
  const neckDown = mkMat(0xdcbba4);    // penugem suave do pescoço superior
  const legScaleMat = mkMat(0x9a7a66); // tarso escamoso
  const beakMat = mkMat(0xe28d3b);     // bico achatado âmbar-alaranjado
  const whiteMat = mkMat(0xffffff);
  const darkEyeMat = mkMat(0x111114);

  const addPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    rx = 0,
    ry = 0,
    rz = 0,
    outline = true,
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    if (outline && mat !== darkEyeMat && mat !== whiteMat) attachBrasilCartoonHull(m, true, 'prop');
    parent.add(m);
    return m;
  };

  const sph = new THREE.SphereGeometry(1, 14, 10);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
  const cone = new THREE.ConeGeometry(1, 1, 8);

  // 1. Corpo oval plumado em camadas (y = 1.05..1.66)
  const body = new THREE.Group();
  g.add(body);
  addPart(sph, darkPlume, body, 0, 1.34, 0.02, 0.36, 0.31, 0.56, -0.06);
  addPart(sph, bellyPlume, body, 0, 1.20, -0.04, 0.31, 0.21, 0.46, 0.06);
  // Manto dorsal de penas sobrepostas
  addPart(sph, midPlume, body, 0, 1.48, -0.06, 0.32, 0.20, 0.42, -0.10);
  addPart(sph, midPlume, body, 0, 1.44, 0.22, 0.29, 0.22, 0.32, 0.14);
  // Colarinho felpudo branco-creme na base do pescoço
  addPart(sph, creamPlume, body, 0, 1.42, -0.44, 0.17, 0.14, 0.16, -0.25);

  // Cauda cheia com tufos claros nas pontas (plumagem clássica de avestruz/ema)
  const tailOffsets: Array<[number, number, number, number, number]> = [
    [0, 1.38, 0.56, 0.21, 0.22],
    [-0.14, 1.33, 0.54, 0.16, 0.18],
    [0.14, 1.33, 0.54, 0.16, 0.18],
    [0, 1.24, 0.62, 0.18, 0.20],
    [-0.12, 1.22, 0.60, 0.14, 0.16],
    [0.12, 1.22, 0.60, 0.14, 0.16],
  ];
  for (let i = 0; i < tailOffsets.length; i++) {
    const [tx, ty, tz, rx, rz] = tailOffsets[i];
    addPart(sph, i >= 3 ? creamPlume : midPlume, body, tx, ty, tz, rx, rx * 0.92, rz, 0.28);
  }

  addTufts(body, 'feathers-ema', [
    { c: [0, 1.34, 0.02], r: [0.36, 0.31, 0.56] },
    { c: [0, 1.48, -0.06], r: [0.32, 0.2, 0.42] },
    { c: [0, 1.32, 0.52], r: [0.2, 0.18, 0.22] },
  ], {
    colors: [0x3a3634, 0x5b534c, 0x4a433d, 0x8a7f73, 0x3a3634], count: 620, length: 0.2, width: 0.05,
    comb: 0.82, flat: 0.22, minNy: -0.4,
  });

  // 2. Asas articuladas com penas primárias claras nas bordas (abrem e equilibram na corrida)
  const buildWing = (side: -1 | 1) => {
    const wg = new THREE.Group();
    wg.position.set(side * 0.32, 1.40, -0.04);
    addPart(sph, darkPlume, wg, side * 0.08, -0.04, 0.08, 0.10, 0.21, 0.39, 0.12, side * 0.16, side * 0.14);
    addPart(sph, midPlume, wg, side * 0.10, -0.07, 0.14, 0.08, 0.16, 0.34, 0.18, side * 0.18, side * 0.18);
    // 3 pontas claras de penas primárias
    for (let f = 0; f < 3; f++) {
      addPart(sph, creamPlume, wg, side * (0.11 + f * 0.01), -0.17 - f * 0.015, 0.16 + f * 0.12, 0.055, 0.09, 0.15, 0.22, side * 0.2, side * 0.15);
    }
    g.add(wg);
    return wg;
  };
  const wingL = buildWing(-1);
  const wingR = buildWing(1);

  // 3. Pescoço articulado em curva S elegante + cabeça expressiva e bico plano
  const neck = new THREE.Group();
  neck.position.set(0, 1.42, -0.44);
  g.add(neck);
  // Base curvando para frente -> haste vertical esguia -> curva superior até a cabeça
  addPart(cyl, skinMat, neck, 0, 0.14, -0.10, 0.085, 0.34, 0.085, 0.58);
  addPart(sph, skinMat, neck, 0, 0.28, -0.18, 0.082, 0.082, 0.082);
  addPart(cyl, neckDown, neck, 0, 0.52, -0.17, 0.068, 0.48, 0.068, -0.06);
  addPart(sph, neckDown, neck, 0, 0.76, -0.16, 0.072, 0.072, 0.072);
  addPart(cyl, neckDown, neck, 0, 0.85, -0.20, 0.062, 0.22, 0.062, 0.26);

  // Cabeça oval esguia + topete de penugem
  const headY = 0.94;
  const headZ = -0.26;
  addPart(sph, neckDown, neck, 0, headY, headZ, 0.105, 0.092, 0.145, 0.08);
  addPart(sph, midPlume, neck, 0, headY + 0.075, headZ + 0.02, 0.078, 0.052, 0.105, -0.12);
  // Bico achatado realista (mandíbula superior + inferior)
  addPart(cone, beakMat, neck, 0, headY - 0.005, headZ - 0.20, 0.072, 0.22, 0.042, -Math.PI / 2 + 0.06);
  addPart(cone, beakMat, neck, 0, headY - 0.032, headZ - 0.18, 0.058, 0.18, 0.028, -Math.PI / 2 - 0.05);
  // Olhos grandes expressivos com brilho e sobrancelha
  for (const s of [-1, 1]) {
    addPart(sph, whiteMat, neck, s * 0.088, headY + 0.018, headZ - 0.045, 0.036, 0.038, 0.034, 0, 0, 0, false);
    addPart(sph, darkEyeMat, neck, s * 0.106, headY + 0.018, headZ - 0.056, 0.024, 0.026, 0.022, 0, 0, 0, false);
    addPart(sph, whiteMat, neck, s * 0.114, headY + 0.028, headZ - 0.064, 0.009, 0.009, 0.009, 0, 0, 0, false);
    addPart(sph, midPlume, neck, s * 0.078, headY + 0.052, headZ - 0.038, 0.044, 0.016, 0.045, 0, 0, s * -0.18);
  }

  // 4. Duas pernas musculosas de 2 segmentos (coxa -> joelho invertido -> tarso longo -> pé de 2 dedos em y = 0)
  const legs: THREE.Object3D[] = [];
  const parts: Record<string, THREE.Object3D> = { body, neck, wingL, wingR };
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const hip = new THREE.Group();
    hip.position.set(side * 0.17, 1.04, 0.04);
    // Coxa superior emplumada + coxa nua musculosa
    addPart(sph, darkPlume, hip, 0, 0.02, 0.0, 0.125, 0.16, 0.145);
    addPart(cyl, skinMat, hip, 0, -0.20, 0.02, 0.072, 0.40, 0.082, -0.14);

    // Articulação do joelho/jarrete (y_world = 1.04 - 0.42 = 0.62)
    const knee = new THREE.Group();
    knee.position.set(0, -0.42, 0.05);
    addPart(sph, legScaleMat, knee, 0, 0, 0, 0.058, 0.062, 0.062);
    // Tarso fino e longo descendo até o tornozelo (y_world = 0.05)
    addPart(cyl, legScaleMat, knee, 0, -0.285, -0.02, 0.036, 0.56, 0.040, 0.06);
    // Pé de 2 dedos característico do avestruz/ema encostando exatamente em y_world = 0.00!
    addPart(sph, legScaleMat, knee, 0, -0.585, -0.04, 0.055, 0.035, 0.065);
    // Dedo principal (grande, voltado para frente -Z)
    addPart(cone, legScaleMat, knee, -side * 0.015, -0.59, -0.18, 0.038, 0.24, 0.032, -Math.PI / 2);
    // Dedo lateral externo
    addPart(cone, legScaleMat, knee, side * 0.058, -0.59, -0.14, 0.028, 0.16, 0.026, -Math.PI / 2, side * 0.36);
    // Garra frontal escura
    addPart(cone, darkEyeMat, knee, -side * 0.015, -0.595, -0.30, 0.022, 0.06, 0.020, -Math.PI / 2, 0, 0, false);

    hip.add(knee);
    g.add(hip);
    legs.push(hip);
    parts[`knee${i}`] = knee;
  }

  return { group: g, wheels: [], legs, parts };
}

/**
 * Tatu-peba / tatu-bola cartoon realista com carapaça arredondada em 5 cintas sobrepostas,
 * escudos dianteiro e traseiro, focinho afilado, orelhinhas pontudas, rabo anelado e 4 patinhas com garras em y = 0.
 */
function buildRealisticTatu(): Built {
  const g = new THREE.Group();
  const grad = getBrasilToonGradientMap();
  const mkMat = (color: number) => {
    const m = new THREE.MeshToonMaterial({ color, gradientMap: grad });
    applyWorldCurvatureToMaterial(m);
    return m;
  };

  const shellDark = mkMat(0x6e655b);   // carapaça cinza-amarronzada
  const shellBand = mkMat(0x8c8276);   // cintas móveis claras de armadura
  const shellRidge = mkMat(0x524a42);  // sulcos escuros entre cintas
  const bellyMat = mkMat(0xc8a98e);    // barriga e focinho rosado-bege
  const earMat = mkMat(0x9a7d68);
  const eyeMat = mkMat(0x111114);
  const whiteMat = mkMat(0xffffff);

  const addPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
    rx = 0,
    ry = 0,
    rz = 0,
    outline = true,
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    if (outline && mat !== eyeMat && mat !== whiteMat) attachBrasilCartoonHull(m, true, 'prop');
    parent.add(m);
    return m;
  };

  const sph = new THREE.SphereGeometry(1, 14, 10);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
  const cone = new THREE.ConeGeometry(1, 1, 8);

  const body = new THREE.Group();
  g.add(body);
  // Carapaça abobadada principal + barriga clara por baixo
  addPart(sph, shellDark, body, 0, 0.32, 0.02, 0.34, 0.25, 0.44);
  addPart(sph, bellyMat, body, 0, 0.20, 0.0, 0.28, 0.13, 0.38);
  // 5 cintas/faixas características de armadura sobre o dorso
  for (let i = -2; i <= 2; i++) {
    const bz = i * 0.11;
    const arch = 1.0 - Math.abs(i) * 0.07;
    addPart(sph, i % 2 === 0 ? shellBand : shellRidge, body, 0, 0.33 + (2 - Math.abs(i)) * 0.015, bz, 0.355 * arch, 0.255 * arch, 0.075);
  }

  addTufts(body, 'scutes-tatu', [{ c: [0, 0.335, 0.02], r: [0.36, 0.268, 0.45] }], {
    colors: [0xa79c8e, 0x837a6e, 0xb5aa9a, 0x6e655b], count: 330, length: 0.022, width: 0.036,
    comb: 0, flat: 1, minNy: -0.1,
  }, 6);

  // Cabeça triangular blindada + focinho longo afilado (-Z) + orelhas pontudas + olhinhos
  addPart(sph, shellBand, body, 0, 0.29, -0.44, 0.16, 0.13, 0.18, 0.14);
  addPart(cone, bellyMat, body, 0, 0.24, -0.64, 0.095, 0.30, 0.085, -Math.PI / 2 + 0.12);
  addPart(sph, eyeMat, body, 0, 0.22, -0.78, 0.032, 0.026, 0.028, 0, 0, 0, false);
  for (const s of [-1, 1]) {
    addPart(cone, earMat, body, s * 0.10, 0.43, -0.37, 0.045, 0.16, 0.032, -0.22, 0, s * -0.28);
    addPart(sph, eyeMat, body, s * 0.125, 0.30, -0.50, 0.028, 0.028, 0.024, 0, 0, 0, false);
    addPart(sph, whiteMat, body, s * 0.132, 0.31, -0.515, 0.010, 0.010, 0.010, 0, 0, 0, false);
  }

  // Rabo cônico anelado de tatu (+Z)
  addPart(cone, shellDark, body, 0, 0.21, 0.56, 0.075, 0.44, 0.070, Math.PI / 2 + 0.22);
  addPart(sph, shellBand, body, 0, 0.23, 0.48, 0.070, 0.064, 0.055);
  addPart(sph, shellBand, body, 0, 0.20, 0.58, 0.052, 0.048, 0.045);

  // 4 patinhas curtas robustas com garras tocando exatamente y = 0
  const legs: THREE.Object3D[] = [];
  const legPos: Array<[number, number]> = [
    [-0.22, -0.22],
    [0.22, -0.22],
    [-0.22, 0.22],
    [0.22, 0.22],
  ];
  for (const [lx, lz] of legPos) {
    const lg = new THREE.Group();
    lg.position.set(lx, 0.18, lz);
    addPart(cyl, bellyMat, lg, 0, -0.07, 0, 0.058, 0.16, 0.062);
    addPart(sph, shellRidge, lg, 0, -0.155, -0.03, 0.062, 0.028, 0.078);
    g.add(lg);
    legs.push(lg);
  }

  return { group: g, wheels: [], legs, parts: { body } };
}

/* ---------------------------- OBSTÁCULOS ESTÁTICOS ---------------------------- */
export function buildStatic(kind: string, r: Rng): { group: THREE.Group; hw: number; hd: number; h: number } {
  const b = new Batch();
  b.skipThinHull = true;
  const devProf = detectDevicePerformanceProfile();
  if (devProf.isMobile && devProf.tier === 'low') {
    b.compact = true;
  }
  let hw = 0.8, hd = 0.8, h = 0.8;
  switch (kind) {
    case 'cone':
      b.box('solid', 0x222228, 0, 0, 0, 0.78, 0.09, 0.78);
      b.cone('solid', 0xff6212, 0, 0.08, 0, 0.31, 0.76, 14);
      b.cyl('solid', 0xffffff, 0, 0.30, 0, 0.19, 0.24, 0.14, 14);
      b.cyl('solid', 0xffffff, 0, 0.54, 0, 0.10, 0.14, 0.11, 14);
      hw = 0.42; hd = 0.42; h = 0.84; break;
    case 'barrier':
      b.box('solid', 0xb8b8c0, 0, 0, 0, 1.32, 0.22, 2.65);
      b.add('solid', RB, 0xd4d4d8, { x: 0, y: 0.55, z: 0, sx: 1.12, sy: 1.06, sz: 2.60 });
      b.box('solid', 0xe8442e, 0, 0.68, 0, 1.16, 0.18, 2.56);
      b.box('solid', 0xffffff, 0, 0.86, 0, 1.16, 0.18, 2.56);
      hw = 0.65; hd = 1.32; h = 1.08; break;
    case 'cavalete':
      // A-frame de obra colonial / litorânea com 4 pernas apoiadas em y = 0 e faixas refletivas
      for (const s of [-1, 1]) {
        b.cyl('solid', 0x8a5a34, s * 0.82, 0, -0.14, 0.045, 0.05, 0.94, 6, 0.26, 0);
        b.cyl('solid', 0x8a5a34, s * 0.82, 0, 0.14, 0.045, 0.05, 0.94, 6, -0.26, 0);
      }
      b.box('solid', 0xfef9ec, 0, 0.62, 0, 1.98, 0.26, 0.09);
      b.box('solid', 0xe8442e, 0, 0.62, 0, 0.36, 0.26, 0.105);
      b.box('solid', 0xe8442e, 0.70, 0.62, 0, 0.36, 0.26, 0.105);
      b.box('solid', 0xe8442e, -0.70, 0.62, 0, 0.36, 0.26, 0.105);
      b.box('solid', 0xf5ecd8, 0, 0.28, 0, 1.92, 0.20, 0.08);
      b.sph('glow', 0xfbbf24, -0.82, 0.96, 0, 0.085);
      b.sph('glow', 0xfbbf24, 0.82, 0.96, 0, 0.085);
      hw = 1.02; hd = 0.36; h = 0.94; break;
    case 'rock':
      // Pedra de campo talhada em planos, com lascas, musgo no topo e capim na base
      b.rock(0x9aa3a0, 0, 0.36, 0, 0.86, 0.72, 0);
      b.rock(0xb9c1ba, 0.48, 0.24, 0.24, 0.46, 0.72, 3);
      b.rock(0x7f8987, -0.5, 0.2, -0.18, 0.42, 0.66, 5);
      b.blob('leaf', 0x5cbc48, -0.12, 0.8, 0.04, 0.42, 0.24, 2);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.35;
        b.add('leaf', GRASS_BLADE_GEO, i % 2 ? 0x6fcc50 : 0x43a83e, { x: Math.cos(a) * 0.8, y: 0.24, z: Math.sin(a) * 0.62, sx: 0.22, sy: 0.52, ry: -a, rx: -0.28 });
      }
      hw = 0.86; hd = 0.76; h = 0.86; break;
    case 'jungle_rock':
      // Blocos de rio facetados com tapete de musgo, samambaias e cogumelo
      b.disc('solid', 0x6b4a2c, 0, 0.016, 0, 1.12, 0.8, 18);
      b.rock(0x7f918c, -0.08, 0.38, 0.02, 0.86, 0.72, 1);
      b.rock(0x9aaca2, 0.5, 0.26, 0.22, 0.5, 0.7, 4);
      b.rock(0x687a78, -0.56, 0.2, -0.2, 0.42, 0.62, 6);
      b.blob('leaf', 0x3fb046, -0.12, 0.8, 0.04, 0.52, 0.26, 4);
      b.blob('leaf', 0x7ad052, 0.46, 0.54, 0.2, 0.32, 0.26, 6);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.25;
        b.add('leaf', TROPICAL_LEAF_GEO, i % 2 ? 0x4cc04a : 0x2f9e40, {
          x: Math.cos(a) * 0.74, y: 0.32, z: Math.sin(a) * 0.6, sx: 0.34, sy: 0.72, ry: -a + Math.PI / 2, rx: -0.82,
        });
      }
      b.cyl('solid', 0xfff3da, -0.6, 0, 0.42, 0.045, 0.06, 0.17, 7);
      b.sph('solid', 0xf0432f, -0.6, 0.2, 0.42, 0.14, 0.09, 0.14);
      hw = 0.90; hd = 0.78; h = 0.84; break;
    case 'sertao_rock':
      // Lajedo de arenito em camadas: planos claros no topo, base sombreada e tufos secos
      b.disc('solid', 0xb0602f, 0, 0.014, 0, 1.08, 0.78, 16);
      b.rock(0xd07a42, 0, 0.36, 0, 0.88, 0.66, 2);
      b.rock(0xe89a5c, 0.48, 0.25, 0.22, 0.48, 0.66, 5);
      b.rock(0xb5602f, -0.5, 0.2, -0.16, 0.44, 0.6, 0);
      b.rock(0xf0ac6c, 0.04, 0.72, -0.02, 0.42, 0.4, 3);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.35;
        b.add('leaf', GRASS_BLADE_GEO, i % 2 ? 0xe8c860 : 0xc9983c, { x: Math.cos(a) * 0.8, y: 0.24, z: Math.sin(a) * 0.62, sx: 0.22, sy: 0.52, ry: -a, rx: -0.28 });
      }
      hw = 0.88; hd = 0.76; h = 0.86; break;
    case 'sand_rock':
      // Rocha clara de arenito meio soterrada pela areia dos Lençóis
      b.blob('solid', 0xfaf0d4, 0, 0.1, 0, 1.12, 0.26, 2);
      b.rock(0xd2c09a, -0.06, 0.36, 0, 0.74, 0.7, 3);
      b.rock(0xe8dab6, 0.42, 0.24, 0.18, 0.42, 0.66, 6);
      b.rock(0xb8a47c, -0.46, 0.2, -0.14, 0.36, 0.6, 1);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.35;
        b.add('leaf', GRASS_BLADE_GEO, i % 2 ? 0xa8cc6a : 0x86b054, { x: Math.cos(a) * 0.78, y: 0.24, z: Math.sin(a) * 0.6, sx: 0.18, sy: 0.44, ry: -a, rx: -0.28 });
      }
      hw = 0.86; hd = 0.74; h = 0.78; break;
    case 'log':
      // Tronco amazônico caído super detalhado (2.55m — cabe limpo em 1 faixa, pulável, zero flutuar!)
      b.disc('solid', 0x6b4a2c, 0, 0.015, 0, 1.38, 0.44, 18); // marca de lama sob o tronco
      b.cyl('solid', 0x97643a, 0, 0.38, 0, 0.37, 0.40, 2.52, 12, 0, Math.PI / 2);
      // anéis de casca rugosa ao longo do tronco
      for (const rx of [-0.82, -0.18, 0.48]) {
        b.cyl('solid', 0x74482a, rx, 0.38, 0, 0.405, 0.405, 0.14, 12, 0, Math.PI / 2);
      }
      // pontas serradas/quebradas com miolo claro e anéis de crescimento
      b.cyl('solid', 0xf0cc94, -1.27, 0.38, 0, 0.34, 0.34, 0.04, 12, 0, Math.PI / 2);
      b.cyl('solid', 0xf0cc94, 1.27, 0.38, 0, 0.36, 0.36, 0.04, 12, 0, Math.PI / 2);
      b.cyl('solid', 0xc08f58, -1.29, 0.38, 0, 0.15, 0.15, 0.02, 10, 0, Math.PI / 2);
      b.cyl('solid', 0xc08f58, 1.29, 0.38, 0, 0.16, 0.16, 0.02, 10, 0, Math.PI / 2);
      // nó de galho quebrado saindo do tronco (conectado firmemente)
      b.segment('solid', 0x84552f, 0.38, 0.50, -0.04, 0.68, 0.78, -0.22, 0.08, 0.15, 7);
      // almofadas de musgo verde vivo + 3 cogumelos vermelhos cartoon com pintinhas brancas!
      b.blob('leaf', 0x2f9c42, -0.64, 0.72, 0.04, 0.38, 0.34, 1);
      b.blob('leaf', 0x47bd4c, 0.14, 0.74, -0.05, 0.32, 0.30, 3);
      for (const [mx, mz, mh, mr] of [[-0.74, 0.10, 0.16, 0.12], [-0.52, -0.06, 0.13, 0.095], [0.78, 0.06, 0.14, 0.105]]) {
        b.cyl('solid', 0xfbf2dc, mx, 0.70, mz, mr * 0.36, mr * 0.44, mh, 6);
        b.sph('solid', 0xe8382c, mx, 0.70 + mh + 0.02, mz, mr, mr * 0.62, mr);
        b.sph('glow', 0xffffff, mx + mr * 0.35, 0.70 + mh + 0.05, mz + mr * 0.25, mr * 0.22);
      }
      // samambaias curvadas brotando junto à base do tronco
      for (const [fx, fz, ry] of [[-0.95, 0.36, 0.4], [0.05, -0.38, 2.8], [0.88, 0.34, -0.5], [-0.28, 0.38, 0.1]]) {
        b.add('leaf', TROPICAL_LEAF_GEO, 0x38ab44, { x: fx, y: 0.24, z: fz, sx: 0.34, sy: 0.66, ry, rx: -0.78 });
      }
      hw = 1.24; hd = 0.48; h = 0.78; break;
    case 'dry_log':
      // Tronco seco e retorcido da Caatinga/Cerrado (cor acinzentada/ocre, rachado, sem musgo!)
      b.cyl('solid', 0xae8a62, 0, 0.32, 0, 0.30, 0.35, 2.38, 10, 0, Math.PI / 2);
      b.cyl('solid', 0xe2c498, -1.20, 0.32, 0, 0.27, 0.27, 0.04, 10, 0, Math.PI / 2);
      b.cyl('solid', 0xe2c498, 1.20, 0.32, 0, 0.31, 0.31, 0.04, 10, 0, Math.PI / 2);
      b.segment('solid', 0x93734f, -0.45, 0.38, 0, -0.82, 0.72, 0.26, 0.06, 0.14, 6);
      b.segment('solid', 0x93734f, 0.52, 0.36, 0, 0.88, 0.66, -0.22, 0.05, 0.12, 6);
      for (const [gx, gz] of [[-0.8, 0.34], [0.6, -0.32], [0.1, 0.36]]) {
        b.add('leaf', GRASS_BLADE_GEO, 0xc29e46, { x: gx, y: 0.22, z: gz, sx: 0.20, sy: 0.48, ry: gx * 2, rx: -0.26 });
      }
      hw = 1.18; hd = 0.46; h = 0.72; break;
    case 'marsh_log':
      // Tronco encharcado do Pantanal descansando em poça rasa com vitórias-régias e taboas
      b.disc('glass', 0x46b4d8, 0, 0.022, 0, 1.56, 0.62, 22);
      b.cyl('solid', 0x87643e, 0, 0.34, 0, 0.34, 0.38, 2.42, 11, 0, Math.PI / 2);
      b.cyl('solid', 0xd0b080, -1.22, 0.34, 0, 0.31, 0.31, 0.04, 10, 0, Math.PI / 2);
      b.cyl('solid', 0xd0b080, 1.22, 0.34, 0, 0.34, 0.34, 0.04, 10, 0, Math.PI / 2);
      b.blob('leaf', 0x2e8e44, -0.42, 0.66, 0.02, 0.42, 0.30, 2);
      b.disc('leaf', 0x3ea84a, 0.75, 0.036, 0.48, 0.36, 1, 14);
      b.sph('glow', 0xff82b0, 0.75, 0.09, 0.48, 0.09);
      b.cyl('solid', 0x3b7a34, -0.92, 0, -0.32, 0.03, 0.04, 0.78, 5);
      b.cyl('solid', 0x5c361a, -0.92, 0.58, -0.32, 0.065, 0.065, 0.22, 6);
      hw = 1.20; hd = 0.50; h = 0.76; break;
    case 'driftwood':
      // Tronco de maré polido, com veios, galhos quebrados e areia acumulada
      b.blob('solid', 0xfaf0d4, 0, 0.08, 0, 1.24, 0.22, 3);
      b.cyl('solid', 0xd9c4a0, 0, 0.3, 0, 0.23, 0.3, 2.22, 11, 0, Math.PI / 2);
      b.cyl('solid', 0xf2e4c6, -1.12, 0.3, 0, 0.2, 0.2, 0.05, 11, 0, Math.PI / 2);
      b.cyl('solid', 0xf2e4c6, 1.12, 0.3, 0, 0.27, 0.27, 0.05, 11, 0, Math.PI / 2);
      for (const [vx, vy] of [[-0.55, 0.5], [0.1, 0.545], [0.62, 0.52]]) b.box('solid', 0xa98f68, vx, vy, 0.1, 0.46, 0.03, 0.04);
      b.segment('solid', 0xc8b08a, 0.46, 0.34, 0, 0.9, 0.64, 0.26, 0.05, 0.13, 7);
      b.segment('solid', 0xc8b08a, -0.5, 0.32, 0, -0.88, 0.6, -0.22, 0.045, 0.12, 7);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.35;
        b.add('leaf', GRASS_BLADE_GEO, i % 2 ? 0xa8cc6a : 0x86b054, { x: Math.cos(a) * 0.96, y: 0.24, z: Math.sin(a) * 0.38, sx: 0.17, sy: 0.42, ry: -a, rx: -0.28 });
      }
      hw = 1.14; hd = 0.45; h = 0.66; break;
    case 'branch':
      // Galho de ipê-amarelo caído: tronco claro, cachos fofos em 3 tons e flores soltas
      b.cyl('solid', 0x8f6840, 0, 0.2, 0, 0.14, 0.2, 2.3, 9, 0, Math.PI / 2);
      b.cyl('solid', 0xe0b98a, 1.16, 0.2, 0, 0.18, 0.18, 0.05, 9, 0, Math.PI / 2);
      b.segment('solid', 0x7c5834, 0.35, 0.24, 0, 0.92, 0.46, 0.28, 0.05, 0.11, 7);
      b.segment('solid', 0x7c5834, -0.4, 0.22, 0, -0.9, 0.44, -0.24, 0.05, 0.1, 7);
      const ip: Array<[number, number, number, number, number]> = [[-0.8, 0.4, -0.1, 0.34, 0xffc91f], [-0.48, 0.46, 0.14, 0.28, 0xffe066], [0.76, 0.42, 0.2, 0.34, 0xffd633], [0.48, 0.48, -0.08, 0.26, 0xfff09a], [0.04, 0.38, 0.06, 0.3, 0xf5b30f]];
      ip.forEach(([ix, iy, iz, ir, ic], k) => b.blob('leaf', ic, ix, iy, iz, ir, 0.62, k + 2));
      for (const [fx, fz] of [[-1.0, 0.36], [0.2, 0.4], [0.95, -0.3], [-0.3, -0.36]]) b.sph('solid', 0xffe066, fx, 0.05, fz, 0.09, 0.05, 0.09);
      hw = 1.18; hd = 0.44; h = 0.64; break;
    case 'root':
      // 3 raízes grossas retorcidas da Samaúma saindo e mergulhando na terra com musgo e cogumelo
      for (let i = -1; i <= 1; i++) {
        const cx = i * 0.74;
        const cz = i === 0 ? 0.08 : -0.08;
        b.add('solid', RB, 0x9a6a40, { x: cx - 0.30, y: 0.15, z: cz, sx: 0.70, sy: 0.24, sz: 0.26, rz: 0.32, ry: i * 0.14 });
        b.add('solid', RB, 0x855a35, { x: cx + 0.30, y: 0.15, z: cz, sx: 0.70, sy: 0.22, sz: 0.24, rz: -0.32, ry: i * 0.14 });
        b.sph('solid', 0x7a5230, cx, 0.27, cz, 0.20, 0.16, 0.20);
        b.disc('solid', 0x6b4a2c, cx, 0.015, cz, 0.46, 0.42, 12);
      }
      b.blob('leaf', 0x35a644, -0.36, 0.38, 0.04, 0.28, 0.26, 2);
      b.blob('leaf', 0x45ba4c, 0.42, 0.36, -0.06, 0.26, 0.26, 5);
      b.add('leaf', TROPICAL_LEAF_GEO, 0x2e983e, { x: 0, y: 0.26, z: 0.32, sx: 0.34, sy: 0.62, ry: 0.2, rx: -0.74 });
      hw = 1.18; hd = 0.48; h = 0.54; break;
    case 'termite_mound':
      // Cupinzeiro clássico avermelhado do Cerrado com chaminés orgânicas e capim dourado na base
      b.disc('solid', 0xa85c2e, 0, 0.014, 0, 0.94, 0.88, 16);
      b.cyl('solid', 0xcf7140, 0, 0, 0, 0.44, 0.68, 0.66, 10);
      b.blob('solid', 0xe58a50, 0, 0.66, 0, 0.46, 0.78, 3);
      b.cyl('solid', 0xc0652f, 0.36, 0, 0.20, 0.22, 0.36, 0.58, 8);
      b.sph('solid', 0xdb7f48, 0.36, 0.58, 0.20, 0.22);
      b.cyl('solid', 0xb85c2e, -0.34, 0, -0.16, 0.18, 0.32, 0.48, 8);
      b.sph('solid', 0xd2743e, -0.34, 0.48, -0.16, 0.19);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        b.add('leaf', GRASS_BLADE_GEO, i % 2 ? 0xd8b848 : 0xb89638, {
          x: Math.cos(a) * 0.66, y: 0.24, z: Math.sin(a) * 0.62, sx: 0.22, sy: 0.56, ry: -a, rx: -0.28,
        });
      }
      hw = 0.76; hd = 0.72; h = 1.02; break;
    case 'wood_barrel':
      // Barris coloniais de Minas Gerais com aros metálicos e saco de café
      for (const [bx, bz, bh, br] of [[-0.36, 0, 0.92, 0.36], [0.42, 0.18, 0.84, 0.32]]) {
        b.cyl('solid', 0xa86a36, bx, 0, bz, br * 0.94, br * 0.96, bh, 12);
        b.cyl('solid', 0xc98446, bx, bh * 0.16, bz, br * 1.02, br * 1.02, bh * 0.68, 12);
        b.cyl('solid', 0x26262c, bx, bh * 0.18, bz, br * 1.04, br * 1.04, 0.06, 12);
        b.cyl('solid', 0x26262c, bx, bh * 0.74, bz, br * 1.04, br * 1.04, 0.06, 12);
        b.cyl('solid', 0x8a5428, bx, bh - 0.02, bz, br * 0.88, br * 0.88, 0.04, 12);
      }
      // saco de café de juta apoiado ao lado
      b.blob('solid', 0xd6bc8c, 0.10, 0.28, -0.36, 0.38, 0.68, 2);
      b.cyl('solid', 0xb89c6c, 0.10, 0.48, -0.36, 0.14, 0.18, 0.14, 8);
      hw = 0.86; hd = 0.68; h = 0.94; break;
    case 'surf_rack':
      // Pranchas de surf coloridas da Ilha da Magia (Floripa) em suporte rústico com base de areia
      b.blob('solid', 0xf0e2bc, 0, 0.08, 0, 0.96, 0.22, 1);
      b.box('solid', 0x8a5e32, 0, 0.04, 0, 1.44, 0.12, 0.44);
      for (const s of [-1, 1]) b.box('solid', 0x724c26, s * 0.66, 0.10, 0, 0.10, 0.72, 0.12);
      b.box('solid', 0x8a5e32, 0, 0.68, 0, 1.42, 0.09, 0.12);
      const boardCols: Array<[number, number, number]> = [[-0.42, 0xff5a2a, 0xffe066], [0, 0x22b8e6, 0xffffff], [0.42, 0xf04a8a, 0x6ef0b4]];
      for (const [sx, c1, c2] of boardCols) {
        b.add('solid', RB_SMALL, c1, { x: sx, y: 0.56, z: 0.04, sx: 0.30, sy: 0.96, sz: 0.08, rx: -0.14 });
        b.add('solid', RB_SMALL, c2, { x: sx, y: 0.58, z: 0.085, sx: 0.10, sy: 0.84, sz: 0.03, rx: -0.14 });
      }
      hw = 0.82; hd = 0.46; h = 1.02; break;
    case 'fence_log':
      // Mourão e réguas de cerca gaúcha caídos no Pampa com tufos de grama
      b.cyl('solid', 0x9c6c40, -0.78, 0, 0, 0.14, 0.17, 0.74, 8);
      b.cyl('solid', 0x9c6c40, 0.78, 0, 0.06, 0.13, 0.16, 0.68, 8, 0.18, -0.22);
      b.box('solid', 0xc08a52, 0, 0.52, 0.02, 2.24, 0.14, 0.11, 0, 0, -0.05);
      b.box('solid', 0xa87444, 0, 0.24, 0.02, 2.18, 0.12, 0.10, 0, 0, 0.03);
      for (const [gx, gz] of [[-0.86, 0.22], [0.84, -0.20], [0.05, 0.22]]) {
        b.add('leaf', GRASS_BLADE_GEO, 0x5ab242, { x: gx, y: 0.22, z: gz, sx: 0.22, sy: 0.50, ry: gx * 2, rx: -0.22 });
      }
      hw = 1.16; hd = 0.42; h = 0.74; break;
    case 'hole':
      // Cratera detalhada com borda de terra elevada, pedrinhas soltas e fundo escuro em degrau
      b.disc('solid', 0xa9804f, 0, 0.010, 0, 1.38, 0.74, 20);
      b.disc('solid', 0x7a5634, 0, 0.016, 0, 1.18, 0.70, 20);
      b.disc('solid', 0x422c1c, 0, 0.022, 0, 0.96, 0.66, 20);
      b.disc('solid', 0x1f1512, 0, 0.028, 0, 0.72, 0.62, 18);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.2;
        b.sph('solid', i % 2 ? 0x7c5c3a : 0x644a30, Math.cos(a) * 1.12, 0.05, Math.sin(a) * 0.78, 0.13, 0.08, 0.12);
      }
      hw = 0.92; hd = 0.66; h = 0.16; break;
    case 'puddle':
      // Poça d'água cristalina com reflexo + vitória-régia e florzinha na borda
      b.disc('leaf', 0x3aa848, 0.72, 0.038, 0.30, 0.36, 0.92, 14);
      b.disc('leaf', 0x2e923c, -0.86, 0.038, 0.24, 0.26, 0.88, 12);
      b.sph('glow', 0xff92ba, 0.72, 0.09, 0.30, 0.085);
      hw = 1.46; hd = 1.02; h = 0.06; break;
    case 'mud':
      // Poça de lama espessa com bordas de barro, brilho úmido, torrões e graveto afundado
      b.disc('solid', 0x6e4726, 0, 0.020, 0, 1.92, 0.74, 24);
      b.disc('glass', 0x8c5e34, 0.14, 0.028, 0.06, 1.38, 0.64, 22);
      b.disc('glass', 0xb8895a, -0.28, 0.034, -0.12, 0.68, 0.48, 18);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.5;
        b.sph('solid', 0x7d5430, Math.cos(a) * 1.42, 0.06, Math.sin(a) * 0.92, 0.16, 0.09, 0.14);
      }
      b.cyl('solid', 0xa87c4e, -0.42, 0.06, 0.26, 0.04, 0.05, 0.86, 6, 0.18, Math.PI / 2 - 0.15);
      hw = 1.62; hd = 1.14; h = 0.06; break;
    case 'cactus':
      // cacto com tronco, braços horizontais, cotovelos esféricos e verticais 100% conectados
      b.cyl('solid', 0x3f8a4a, 0, 0, 0, 0.28, 0.34, 2.70, 10);
      b.sph('solid', 0x3f8a4a, 0, 2.70, 0, 0.28);
      b.cyl('solid', 0x3f8a4a, 0.50, 1.35, 0, 0.19, 0.19, 0.74, 8, 0, Math.PI / 2);
      b.sph('solid', 0x3f8a4a, 0.85, 1.35, 0, 0.20);
      b.cyl('solid', 0x3f8a4a, 0.85, 1.35, 0, 0.18, 0.20, 0.95, 8);
      b.sph('solid', 0x3f8a4a, 0.85, 2.30, 0, 0.18);
      b.cyl('solid', 0x3f8a4a, -0.46, 1.65, 0, 0.18, 0.18, 0.68, 8, 0, -Math.PI / 2);
      b.sph('solid', 0x3f8a4a, -0.78, 1.65, 0, 0.185);
      b.cyl('solid', 0x3f8a4a, -0.78, 1.65, 0, 0.17, 0.18, 0.80, 8);
      b.sph('solid', 0x3f8a4a, -0.78, 2.45, 0, 0.17);
      b.sph('glow', 0xff5a8a, 0, 3.00, 0, 0.12);
      hw = 0.55; hd = 0.55; h = 3.10; break;
    case 'hay':
      // Fardo de feno dourado detalhado (assentado em y = 0, centro em y = 0.78, cordas e palhas soltas)
      b.cyl('solid', 0xe6c44a, 0, 0.78, 0, 0.78, 0.78, 1.18, 18, Math.PI / 2, 0);
      b.cyl('solid', 0xcda636, 0, 0.78, 0, 0.58, 0.58, 1.20, 18, Math.PI / 2, 0);
      b.cyl('solid', 0xb28a28, 0, 0.78, 0, 0.34, 0.34, 1.21, 14, Math.PI / 2, 0);
      b.cyl('solid', 0x7c5024, 0, 0.78, -0.34, 0.798, 0.798, 0.065, 18, Math.PI / 2, 0);
      b.cyl('solid', 0x7c5024, 0, 0.78, 0.34, 0.798, 0.798, 0.065, 18, Math.PI / 2, 0);
      for (const [hx, hz] of [[-0.68, 0.56], [0.68, -0.52], [-0.54, -0.56]]) {
        b.add('leaf', GRASS_BLADE_GEO, 0xe8cc54, { x: hx, y: 0.18, z: hz, sx: 0.18, sy: 0.42, ry: hx * 3, rx: -0.35 });
      }
      hw = 0.82; hd = 0.62; h = 1.56; break;
    case 'crate':
      // Caixote rústico de madeira com travessas diagonais e frutas/melancias dentro
      b.box('solid', 0xc28e4c, 0, 0, 0, 1.08, 0.98, 1.08);
      b.box('solid', 0x8c5a28, 0, 0, 0, 1.14, 0.12, 1.14);
      b.box('solid', 0x8c5a28, 0, 0.44, 0, 1.14, 0.10, 1.14);
      b.box('solid', 0x8c5a28, 0, 0.88, 0, 1.14, 0.12, 1.14);
      b.sph('solid', 0x2e8a38, -0.22, 1.06, 0.12, 0.24, 0.20, 0.22);
      b.sph('solid', 0xf59e0b, 0.24, 1.04, -0.14, 0.20, 0.18, 0.20);
      hw = 0.62; hd = 0.62; h = 1.02; break;
    case 'stonepile':
      // Pilha de paralelepípedos facetados com cascalho e plaquinha de obra
      b.disc('solid', 0x9a9282, 0, 0.014, 0, 1.02, 0.8, 16);
      b.rock(0xb9b2a4, -0.04, 0.32, 0, 0.8, 0.62, 4);
      b.rock(0xd6cfbe, 0.34, 0.56, 0.12, 0.42, 0.62, 2);
      b.rock(0x98917f, -0.46, 0.22, -0.14, 0.42, 0.6, 6);
      b.box('solid', 0xc9c0ae, -0.18, 0.02, 0.56, 0.34, 0.2, 0.24, 0.35);
      b.box('solid', 0xa8a08e, 0.42, 0.02, 0.5, 0.3, 0.18, 0.22, -0.4);
      hw = 0.88; hd = 0.74; h = 0.84; break;
    case 'sandbump':
      // Duna-rampa com cristas de vento desenhadas (lê de longe como impulso!) e capim de restinga
      b.blob('solid', 0xfdf3d8, 0, 0.12, 0, 1.7, 0.3, 1);
      b.blob('solid', 0xf0dfb0, 0.24, 0.07, 0.22, 1.36, 0.24, 3);
      b.blob('solid', 0xfffaf0, -0.16, 0.2, -0.16, 1.0, 0.24, 6);
      for (let k = 0; k < 5; k++) {
        const z0 = 1.2 - k * 0.36, half = 1.02 - Math.abs(k - 2) * 0.12;
        for (let q = -3; q <= 3; q++) {
          const x = q * half * 0.29, z = z0 - q * q * 0.028;
          const crest = 0.19 + 0.47 * Math.sqrt(Math.max(0, 1 - (x * x + z * z) / 2.9));
          b.box('glow', k % 2 ? 0xd8bb80 : 0xe4cc98, x, crest - 0.02, z, half * 0.3, 0.05, 0.06, q * 0.17);
        }
      }
      for (const [gx, gz] of [[-1.2, 0.3], [1.18, 0.12], [-1.05, -0.5], [1.0, -0.55]]) {
        for (let k = -1; k <= 1; k++) b.add('leaf', GRASS_BLADE_GEO, k ? 0x8cbc5a : 0xb4d670, { x: gx + k * 0.1, y: 0.3, z: gz, sx: 0.16, sy: 0.5, ry: k * 0.7, rx: -0.2, rz: k * 0.3 });
      }
      hw = 1.42; hd = 1.12; h = 0.55; break;
    case 'buoys':
      b.cyl('solid', 0x2a2a30, 0, 0, 0, 0.32, 0.36, 0.10, 14);
      b.sph('solid', 0xff5a1a, 0, 0.38, 0, 0.36);
      b.cyl('solid', 0xffffff, 0, 0.33, 0, 0.375, 0.375, 0.10, 14);
      b.cyl('solid', 0xff5a1a, 0, 0.70, 0, 0.08, 0.10, 0.10, 8);
      b.sph('glow', 0xfef08a, 0, 0.82, 0, 0.075);
      hw = 0.42; hd = 0.42; h = 0.82; break;
    case 'bush_trail':
      // Arbusto/mato denso tropical no meio da estrada (folhas curvadas orgânicas + flores -> dispara folhas na tela + lagarto!)
      b.disc('solid', 0x6b4a2c, 0, 0.015, 0, 1.24, 0.88, 16);
      b.blob('leaf', 0x2a8f3a, 0, 0.54, 0, 0.92, 0.58, 2);
      b.blob('leaf', 0x42ae44, -0.66, 0.46, 0.20, 0.66, 0.56, 5);
      b.blob('leaf', 0x62c64c, 0.68, 0.48, -0.16, 0.68, 0.56, 7);
      b.blob('leaf', 0x35a042, 0.08, 0.76, 0.05, 0.56, 0.54, 3);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.18;
        b.add('leaf', TROPICAL_LEAF_GEO, i % 2 ? 0x3eb046 : 0x228234, {
          x: Math.cos(a) * 0.76, y: 0.48, z: Math.sin(a) * 0.62, sx: 0.54, sy: 0.96, ry: -a + Math.PI / 2, rx: -0.78,
        });
      }
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.4;
        b.add('leaf', GRASS_BLADE_GEO, 0x52c248, {
          x: Math.cos(a) * 0.92, y: 0.26, z: Math.sin(a) * 0.72, sx: 0.24, sy: 0.58, ry: -a, rx: -0.30,
        });
      }
      b.sph('glow', 0xffd02a, -0.30, 0.78, 0.26, 0.11);
      b.sph('glow', 0xff4264, 0.40, 0.72, -0.20, 0.11);
      b.sph('glow', 0xff8a24, 0.06, 0.88, 0.18, 0.09);
      hw = 1.18; hd = 0.88; h = 0.92; break;
    default:
      b.box('solid', 0x888888, 0, 0, 0, 1, 1, 1);
  }
  const group = b.build(true);
  if (kind === 'puddle') group.add(buildPuddleSurface());
  return { group, hw, hd, h };
}

/* ---------------------------- DECORAÇÃO NA PISTA (sem colisão) ---------------------------- */
export function buildArch(mapId: string): THREE.Group {
  const b = new Batch();
  const W = 6.4;
  const colors: Record<string, [number, number]> = {
    amazonia: [0x5a3e28, 0x3f9a45], sertao: [0x8a6a3e, 0xc8a070], pantanal: [0x7a5a38, 0x9a7a4a],
    lencois: [0xd8c8a0, 0x6a9ad0], cerrado: [0xb8764a, 0x6a8a3a], minas: [0xcfc6b0, 0xa04a2e], floripa: [0xf2ead8, 0x2a9ad8], pampa: [0x8a5a2e, 0xc8a063],
  };
  const [post, beam] = colors[mapId] ?? [0x888888, 0x666666];
  if (mapId === 'minas') {
    // arco de pedra colonial contínuo apoiado exatamente sobre os dois pilares em y = 5.5
    for (const s of [-1, 1]) {
      b.box('solid', post, s * W, 0, 0, 1.1, 5.5, 1.7);
      b.box('solid', shade(post, 0.88), s * W, 5.25, 0, 1.32, 0.35, 1.88);
    }
    const archH = 2.0;
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI;
      const px = -Math.cos(a) * W;
      const py = 5.5 + Math.sin(a) * archH;
      const theta = Math.atan2(archH * Math.cos(a), W * Math.sin(a));
      b.add('solid', RB_SMALL, shade(post, 0.90 + (i % 2) * 0.10), {
        x: px, y: py, z: 0, sx: 1.08, sy: 0.82, sz: 1.72, rz: theta,
      });
    }
    // pedra-chave e detalhe de telhado colonial assentados diretamente no topo do arco
    b.add('solid', RB_SMALL, shade(post, 0.84), { x: 0, y: 5.5 + archH + 0.05, z: 0, sx: 1.26, sy: 1.04, sz: 1.88 });
    b.box('solid', beam, 0, 5.5 + archH + 0.42, 0, 3.0, 0.42, 1.94);
  } else if (mapId === 'amazonia') {
    // troncos grossos nas margens (0..8.5), viga horizontal centrada em y = 7.6, copas contínuas sobre a viga e cipós
    for (const s of [-1, 1]) {
      b.cyl('solid', post, s * W, 0, 0, 0.56, 0.92, 8.5, 10);
      b.cone('solid', shade(post, 0.84), s * (W - 0.55), 0, 0, 0.44, 2.1, 6);
      b.cone('solid', shade(post, 0.84), s * (W + 0.55), 0, 0, 0.44, 2.1, 6);
    }
    b.cyl('solid', post, 0, 7.6, 0, 0.42, 0.46, W * 2 + 0.4, 10, 0, Math.PI / 2);
    // copas volumosas contínuas apoiadas diretamente sobre a viga e os troncos (sem cogumelos soltos)
    const canopy: Array<[number, number, number, number, number]> = [
      [-6.4, 8.25, 1.75, 0.58, 0x2f8f3e],
      [-4.6, 8.10, 1.65, 0.56, 0x3a9f45],
      [-2.7, 8.15, 1.68, 0.56, 0x2f9a45],
      [-0.9, 8.20, 1.70, 0.56, 0x42ad4a],
      [0.9, 8.18, 1.70, 0.56, 0x359642],
      [2.8, 8.12, 1.66, 0.56, 0x3fb04a],
      [4.7, 8.10, 1.65, 0.56, 0x359642],
      [6.4, 8.25, 1.75, 0.58, 0x2f8f3e],
    ];
    canopy.forEach(([cx, cy, cr, csy, ccol], idx) => {
      b.blob('leaf', ccol, cx, cy, (idx % 2 ? 0.18 : -0.18), cr, csy, idx);
    });
    // cipós pendurados saindo da face inferior da viga (topo exato em y = 7.6, ponta >= 4.6)
    for (let i = 0; i < 6; i++) {
      const vx = -4.5 + i * 1.8;
      const vh = i % 2 === 0 ? 3.0 : 2.6;
      const vy = 7.6 - vh;
      b.cyl('leaf', 0x3a8a3a, vx, vy, 0, 0.045, 0.055, vh, 5);
      b.sph('leaf', 0x4aaa48, vx + 0.08, vy + 0.7, 0.04, 0.16, 0.10, 0.14);
      b.sph('leaf', 0x3f9a42, vx - 0.08, vy + 1.6, -0.04, 0.16, 0.10, 0.14);
    }
  } else if (mapId === 'floripa' || mapId === 'pantanal') {
    // ponte assentada rente à pista (y = 0.01..0.06 sem degrau abrupto) + guarda-corpos laterais
    for (let i = 0; i < 8; i++) {
      const pz = -6.0 + i * (12.0 / 7);
      for (const s of [-1, 1]) b.box('solid', post, s * 5.75, 0, pz, 0.18, 1.15, 0.18);
    }
    for (const s of [-1, 1]) {
      b.box('solid', beam, s * 5.75, 1.02, 0, 0.16, 0.14, 13.6);
      b.box('solid', beam, s * 5.75, 0.54, 0, 0.12, 0.10, 13.6);
    }
    b.box('solid', mapId === 'pantanal' ? 0x8a6a40 : 0x9a9a9e, 0, 0.01, 0, 11.4, 0.035, 13.8);
    if (mapId === 'pantanal') {
      for (let i = 0; i < 12; i++) {
        b.box('solid', shade(0x8a6a40, 0.82 + (i % 3) * 0.09), 0, 0.045, -6.2 + i * 1.13, 11.2, 0.015, 1.02);
      }
    }
  } else {
    // porteira / portal rústico (sertão, cerrado, pampa, lençóis): postes 0..5.4, travessa em y = 5.0, placa presa à travessa
    for (const s of [-1, 1]) b.cyl('solid', post, s * W, 0, 0, 0.28, 0.34, 5.4, 10);
    b.cyl('solid', post, 0, 5.0, 0, 0.24, 0.24, W * 2 + 0.8, 10, 0, Math.PI / 2);
    for (const s of [-1, 1]) b.box('solid', shade(post, 0.78), s * 3.1, 4.78, 0, 0.16, 0.36, 0.22);
    b.box('solid', beam, 0, 4.20, 0, W * 1.3, 0.72, 0.16);
    b.box('glow', 0xfff0b0, 0, 4.35, 0.09, W * 1.1, 0.42, 0.03);
    if (mapId === 'pampa') {
      b.sph('solid', 0xe8442e, -W * 0.4, 4.56, 0.14, 0.20);
      b.sph('solid', 0x2a8a4a, 0, 4.56, 0.14, 0.20);
      b.sph('solid', 0xffc82a, W * 0.4, 4.56, 0.14, 0.20);
    }
  }
  return b.build(true);
}

export function buildZebra(): THREE.Group {
  const b = new Batch();
  for (let i = 0; i < 11; i++) b.flat('solid', 0xf5f5f0, -5.0 + i * 1.0, 0.045, 0, 0.55, 3.4);
  b.flat('solid', 0xf5f5f0, 0, 0.044, 2.2, 11.2, 0.3);
  return b.build(false, true, false);
}
export function buildStreetCross(): THREE.Group {
  const b = new Batch();
  b.flat('solid', 0x3a3a42, 0, 0.04, 0, 11.6, 12);
  b.flat('solid', 0x3a3a42, -13, 0.04, 0, 15, 12); b.flat('solid', 0x3a3a42, 13, 0.04, 0, 15, 12);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) b.flat('solid', 0xf5f0d0, s * (8 + i * 2.2), 0.05, 0, 1.2, 0.22);
  b.flat('solid', 0xf5f5f0, 0, 0.05, 7, 11.2, 0.3); b.flat('solid', 0xf5f5f0, 0, 0.05, -7, 11.2, 0.3);
  return b.build(false, true, false);
}
export function buildTrafficLight(): { group: THREE.Group; lamps: THREE.MeshBasicMaterial[] } {
  const b = new Batch();
  // poste 0..5.2 com base, braço horizontal conectado exatamente em y = 5.0 e caixa presa ao braço
  b.cyl('solid', 0x383840, 0, 0, 0, 0.20, 0.24, 0.22, 8);
  b.cyl('solid', 0x4a4a52, 0, 0, 0, 0.10, 0.13, 5.2, 8);
  b.cyl('solid', 0x4a4a52, -1.22, 5.0, 0, 0.075, 0.075, 2.56, 8, 0, Math.PI / 2);
  b.add('solid', RB_SMALL, 0x1a1a1e, { x: -2.30, y: 4.60, z: 0, sx: 0.56, sy: 1.48, sz: 0.46 });
  b.add('solid', RB_SMALL, 0x1a1a1e, { x: 0, y: 4.15, z: 0, sx: 0.38, sy: 1.02, sz: 0.38 });
  const group = b.build(true);
  const lamps: THREE.MeshBasicMaterial[] = [];
  const cols = [0xff2a2a, 0xffc82a, 0x2aff6a];
  const mk = (x: number, y: number, z: number, i: number) => {
    const m = new THREE.MeshBasicMaterial({ color: cols[i] }); applyWorldCurvatureToMaterial(m); lamps.push(m);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8), m); l.position.set(x, y, z); group.add(l);
  };
  for (let i = 0; i < 3; i++) mk(-2.30, 5.04 - i * 0.44, 0.24, i);
  return { group, lamps };
}
