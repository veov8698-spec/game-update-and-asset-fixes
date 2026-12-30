import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  applyWorldCurvatureToGroup,
  applyWorldCurvatureToMaterial,
  getClassicToonGradientMap,
  getStreetlampNightMaterials,
} from './builders';
import { Batch, PALM_FROND_GEO, TROPICAL_LEAF_GEO, mulberry32, shade, type Rng } from './brasil/gfx';
import { stripHiddenCorridorFacesFromGroup } from './staticMeshBatcher';
import { tileRoof } from './brasil/props';
import { getRioSignAtlasTexture, getRioSignUv, type RioSignKey } from './rioSigns';
import type { HouseVariationSpec } from './rules';

/**
 * CASARIO CARTOON DO RIO (Vila/Quebrada `favela` + Orla Copacabana `praia`).
 * Usa o mesmo `Batch` dos mapas Brasil: cada lote vira ~6 malhas fundidas compartilhando
 * MeshToonMaterial de 4 tons + casco BackSide + arestas pretas. Nada é alocado no loop do jogo.
 */

const INK = 0x1d1b24;
const PLINTH = 0x55506a;
const GLASS = 0x2f6d9c;
const GLASS_LIGHT = 0x7fd0f2;
const TERRACOTTA = 0xd2673a;
const LEAF_GREENS = [0x2fa33f, 0x3fb546, 0x239047, 0x5cc24a];

// Sequência já equilibrada: amarelo e azul dominam, vermelho/laranja/creme pontuam (vizinhos nunca repetem)
const WALLS = [0xfbb914, 0xdd4a3c, 0x2b84ea, 0xffc83a, 0xf6e2b8, 0x2f9be0, 0xf47c2a, 0xfbb914, 0x25b0ae, 0xe2574a, 0xffd358, 0x3a8df0, 0x58b956];
const TRIMS = [0xfff1cf, 0xffe9c9, 0xf4f7ff, 0xfff3d2, 0xd9774a, 0xfff6e6, 0xfff0d6, 0xfff1cf, 0xfdf6e3, 0xffe4b0, 0xc9502f, 0xf4f7ff, 0xfff6d8];
const AWNINGS = [0xe23b33, 0x1fa0dd, 0xf28a1e, 0x2ea84c, 0xe23b33, 0xf6b21b];
const DOORS = [0x7a3f22, 0x1f6fc4, 0x8b2f2a, 0x2c7f4e, 0x5a3a8a, 0x6a4a2c];
const pickAt = <T,>(arr: readonly T[], i: number): T => arr[((i % arr.length) + arr.length) % arr.length];

/* ------------------------------ Geometrias compartilhadas ------------------------------ */

const FROND = PALM_FROND_GEO;
const DISC_CYL = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
const TINY_SPHERE = new THREE.SphereGeometry(1, 7, 5);
const UNIT_QUAD = new THREE.PlaneGeometry(1, 1);
let sharedLampWireMat: THREE.MeshBasicMaterial | null = null;
function getSharedLampWireMat(): THREE.MeshBasicMaterial {
  if (!sharedLampWireMat) {
    sharedLampWireMat = new THREE.MeshBasicMaterial({ color: 0x17151c });
    sharedLampWireMat.userData.skipColorGrade = true;
    applyWorldCurvatureToMaterial(sharedLampWireMat);
  }
  return sharedLampWireMat;
}

/* ------------------------------------ Placas e murais ------------------------------------ */

let signMat: THREE.MeshToonMaterial | null = null;
function getRioSignMaterial(): THREE.Material {
  if (signMat) return signMat;
  signMat = new THREE.MeshToonMaterial({
    map: getRioSignAtlasTexture(),
    gradientMap: getClassicToonGradientMap(),
    transparent: false,
    alphaTest: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  applyWorldCurvatureToMaterial(signMat);
  return signMat;
}

class SignSheet {
  private readonly quads: THREE.BufferGeometry[] = [];
  add(key: RioSignKey, x: number, y: number, z: number, w: number, h: number, ry = 0) {
    const g = UNIT_QUAD.clone();
    const uv = getRioSignUv(key);
    const a = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) {
      a.setXY(i, uv.u0 + a.getX(i) * (uv.u1 - uv.u0), uv.v0 + a.getY(i) * (uv.v1 - uv.v0));
    }
    g.scale(w, h, 1);
    g.rotateY(ry);
    g.translate(x, y, z);
    this.quads.push(g);
  }
  attach(group: THREE.Group) {
    if (!this.quads.length) return;
    const merged = mergeGeometries(this.quads, false);
    this.quads.forEach((q) => q.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, getRioSignMaterial());
    mesh.userData.hasCartoonOutline = true;
    group.add(mesh);
  }
}

/* ------------------------------------ Fachada (face local) ------------------------------------ */

/** Referencial de uma parede: u = ao longo da parede, v = altura, out = para fora. */
class Face {
  private readonly cs: number;
  private readonly sn: number;
  constructor(
    readonly b: Batch,
    readonly signs: SignSheet,
    readonly cx: number,
    readonly cz: number,
    readonly ry: number,
  ) {
    this.cs = Math.cos(ry);
    this.sn = Math.sin(ry);
  }
  x(u: number, out: number) { return this.cx + u * this.cs + out * this.sn; }
  z(u: number, out: number) { return this.cz - u * this.sn + out * this.cs; }

  box(kind: 'solid' | 'glass' | 'glow', col: number, u: number, v: number, out: number, w: number, h: number, d: number, rx = 0, rz = 0) {
    this.b.box(kind, col, this.x(u, out), v, this.z(u, out), w, h, d, this.ry, rx, rz);
  }
  disc(col: number, u: number, v: number, out: number, r: number, depth: number, kind: 'solid' | 'glass' = 'solid') {
    this.b.add(kind, DISC_CYL, col, { x: this.x(u, out), y: v, z: this.z(u, out), sx: r, sy: depth, sz: r, ry: this.ry, rx: Math.PI / 2 });
  }
  sign(key: RioSignKey, u: number, v: number, out: number, w: number, h: number) {
    this.signs.add(key, this.x(u, out), v, this.z(u, out), w, h, this.ry);
  }

  window(u: number, v: number, w: number, h: number, trim: number, opts: { arch?: boolean; shutter?: number; box?: boolean } = {}) {
    if (opts.arch) {
      this.disc(trim, u, v + h, 0.05, w / 2 + 0.12, 0.12);
      this.disc(GLASS, u, v + h, 0.085, w / 2 - 0.02, 0.1, 'glass');
    }
    this.box('solid', trim, u, v - 0.1, 0.04, w + 0.24, h + (opts.arch ? 0.1 : 0.22), 0.12);
    this.box('glass', GLASS, u, v, 0.08, w, h, 0.09);
    // Em compact (mobile low), funde o brilho claro no mesmo mesh 'glass' (-1 draw call por lote = -12 DC na Favela!)
    this.box(this.b.compact ? 'glass' : 'glow', GLASS_LIGHT, u - w * 0.2, v + h * 0.42, 0.13, w * 0.13, h * 0.42, 0.012, 0, -0.5);
    this.box('solid', trim, u, v, 0.12, 0.07, h, 0.05);
    this.box('solid', trim, u, v + h * 0.52, 0.12, w, 0.07, 0.05);
    this.box('solid', shade(trim, 0.84), u, v - 0.2, 0.12, w + 0.42, 0.13, 0.28);
    if (opts.shutter !== undefined) {
      for (const s of [-1, 1]) {
        const su = u + s * (w / 2 + 0.34);
        this.box('solid', opts.shutter, su, v - 0.06, 0.07, 0.44, h + 0.12, 0.08);
        for (let k = 0; k < 4; k++) this.box('solid', shade(opts.shutter, 0.72), su, v + 0.1 + (k * h) / 4.2, 0.115, 0.32, 0.07, 0.02);
      }
    }
    if (opts.box) this.flowerBox(u, v - 0.44, w + 0.2);
  }

  flowerBox(u: number, v: number, w: number) {
    this.box('solid', TERRACOTTA, u, v, 0.26, w, 0.26, 0.32);
    const n = Math.max(3, Math.round(w / 0.32));
    for (let i = 0; i < n; i++) {
      const uu = u - w / 2 + ((i + 0.5) * w) / n;
      this.b.blob('leaf', pickAt(LEAF_GREENS, i), this.x(uu, 0.3), v + 0.36, this.z(uu, 0.3), 0.22, 0.9, i);
      if (i % 2 === 0) this.b.add('solid', TINY_SPHERE, pickAt([0xff5d8f, 0xffd23f, 0xff6b3d], i / 2), { x: this.x(uu + 0.04, 0.44), y: v + 0.46, z: this.z(uu + 0.04, 0.44), sx: 0.085, sy: 0.085, sz: 0.085 });
    }
  }

  door(u: number, w: number, h: number, col: number, trim: number) {
    this.box('solid', trim, u, 0, 0.05, w + 0.28, h + 0.18, 0.14);
    this.box('solid', col, u, 0.06, 0.1, w, h, 0.1);
    this.box('solid', shade(col, 0.74), u - w * 0.22, 0.3, 0.16, w * 0.3, h * 0.34, 0.03);
    this.box('solid', shade(col, 0.74), u + w * 0.22, 0.3, 0.16, w * 0.3, h * 0.34, 0.03);
    this.box('glass', GLASS, u, h * 0.6, 0.155, w * 0.66, h * 0.28, 0.03);
    this.b.add('solid', TINY_SPHERE, 0xffd23f, { x: this.x(u + w * 0.36, 0.2), y: h * 0.48, z: this.z(u + w * 0.36, 0.2), sx: 0.06, sy: 0.06, sz: 0.06 });
    this.box('solid', 0xc9c4d2, u, -0.02, 0.4, w + 0.5, 0.14, 0.7);
  }

  /** Vitrine de comércio com prateleiras coloridas, balcão e porta de enrolar. */
  shopfront(u: number, w: number, h: number, seed: number, trim: number) {
    this.box('solid', trim, u, 0, 0.05, w + 0.3, h + 0.2, 0.16);
    this.box('solid', 0x3a2f45, u, 0.05, 0.1, w, h, 0.1);
    const goods = [0xff5a4a, 0xffc62e, 0x3fc1e8, 0x5ecb4f, 0xff8bb0, 0xf5f0e6];
    const cols = Math.max(4, Math.round(w / 0.62));
    for (let r = 0; r < 2; r++) {
      const y = 1.02 + r * 0.68;
      this.box('solid', 0xb98352, u, y, 0.2, w * 0.92, 0.08, 0.24);
      for (let c = 0; c < cols; c++) {
        if ((c + r + seed) % 4 === 3) continue;
        const gu = u - w * 0.43 + ((c + 0.5) * w * 0.86) / cols;
        this.box('solid', pickAt(goods, c * 2 + r + seed), gu, y + 0.08, 0.22, 0.3, 0.3 + ((c + seed) % 3) * 0.07, 0.18);
      }
    }
    this.box('solid', pickAt(AWNINGS, seed + 2), u, 0.05, 0.42, w * 0.7, 0.78, 0.5);
    this.box('solid', 0xf7e3b9, u, 0.83, 0.44, w * 0.76, 0.1, 0.62);
    this.box('solid', 0x9aa3b5, u, h - 0.36, 0.2, w, 0.36, 0.14);
    this.box('solid', 0x7d869a, u, h - 0.2, 0.28, w, 0.05, 0.03);
  }

  /** Porta metálica de garagem/loja fechada com frisos. */
  rollGate(u: number, w: number, h: number, col: number, trim: number) {
    this.box('solid', trim, u, 0, 0.05, w + 0.28, h + 0.18, 0.14);
    this.box('solid', col, u, 0.05, 0.1, w, h, 0.1);
    const n = 6;
    for (let i = 1; i < n; i++) this.box('solid', shade(col, 0.74), u, (h * i) / n, 0.155, w * 0.98, 0.06, 0.03);
    this.box('solid', 0xd8dbe6, u, 0.5, 0.18, 0.34, 0.1, 0.05);
  }

  awning(u: number, v: number, w: number, depth: number, col: number, striped: boolean) {
    const n = Math.max(4, Math.round(w / 0.55));
    const tilt = 0.5;
    const sw = w / n;
    for (let i = 0; i < n; i++) {
      const uu = u - w / 2 + (i + 0.5) * sw;
      const c = striped && i % 2 ? 0xfff6e6 : i % 2 ? shade(col, 0.88) : col;
      this.box('solid', c, uu, v - 0.05, depth * 0.44, sw * 0.995, 0.08, depth, tilt);
      this.box('solid', shade(c, 0.9), uu, v - depth * 0.27 - 0.3, depth * 0.88, sw * 0.94, 0.27, 0.06);
    }
    this.box('solid', shade(col, 0.6), u, v + depth * 0.19, 0.06, w + 0.12, 0.12, 0.16);
  }

  balcony(u: number, v: number, w: number, depth: number, slab: number, plants: number) {
    this.box('solid', slab, u, v - 0.2, depth / 2, w, 0.2, depth);
    this.box('solid', shade(slab, 0.78), u, v - 0.34, depth / 2 - 0.08, w - 0.3, 0.14, depth - 0.24);
    this.box('solid', INK, u, v + 0.94, depth - 0.06, w, 0.09, 0.09);
    this.box('solid', INK, u, v + 0.08, depth - 0.06, w, 0.06, 0.06);
    const n = Math.max(5, Math.round(w / 0.34));
    for (let i = 0; i <= n; i++) this.box('solid', INK, u - w / 2 + (i * w) / n, v, depth - 0.06, 0.05, 0.96, 0.05);
    for (const s of [-1, 1]) {
      this.box('solid', INK, u + s * (w / 2 - 0.03), v + 0.94, depth / 2, 0.08, 0.09, depth);
      for (let k = 1; k < 3; k++) this.box('solid', INK, u + s * (w / 2 - 0.03), v, (k * depth) / 3, 0.05, 0.96, 0.05);
    }
    for (let p = 0; p < plants; p++) {
      const uu = u - w * 0.36 + (plants === 1 ? 0 : (p * w * 0.72) / (plants - 1));
      pottedPlant(this.b, this.x(uu, depth * 0.62), v, this.z(uu, depth * 0.62), 0.5, p + Math.round(u * 3));
    }
  }

  airConditioner(u: number, v: number) {
    this.box('solid', 0xeef1f7, u, v, 0.26, 0.92, 0.62, 0.46);
    this.disc(0x9aa3b5, u - 0.14, v + 0.31, 0.5, 0.23, 0.04);
    this.disc(0x565e70, u - 0.14, v + 0.31, 0.525, 0.08, 0.04);
    this.box('solid', 0x8a93a6, u, v - 0.1, 0.24, 0.8, 0.09, 0.44);
  }

  brickPatch(u: number, v: number, seed: number) {
    const col = 0xc4583a;
    const rows = 3;
    for (let r = 0; r < rows; r++) {
      const n = 3 - ((r + seed) % 2);
      for (let i = 0; i < n; i++) {
        this.box('solid', shade(col, 0.9 + ((i + r + seed) % 3) * 0.1), u + (i - n / 2) * 0.36 + (r % 2) * 0.14, v + r * 0.17, 0.02, 0.32, 0.14, 0.05);
      }
    }
  }
}

/* ------------------------------------ Vegetação e mobiliário ------------------------------------ */

export function rioPalm(b: Batch, r: Rng, x: number, y: number, z: number, h: number, s = 1) {
  const lean = (r() - 0.5) * 1.1;
  const leanZ = (r() - 0.5) * 0.7;
  const seg = 8;
  let px = x, py = y - 0.1, pz = z;
  for (let i = 0; i < seg; i++) {
    const t = (i + 1) / seg;
    const nx = x + lean * t * t;
    const nz = z + leanZ * t * t;
    const ny = y + h * t;
    b.segment('solid', i % 2 ? 0xa8764a : 0x946340, px, py, pz, nx, ny, nz, (0.19 - t * 0.06) * s, (0.255 - t * 0.075) * s, 9);
    px = nx; py = ny; pz = nz;
  }
  b.sph('solid', 0x7c5433, px, py, pz, 0.27 * s, 0.32 * s, 0.27 * s);
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.25;
    const len = (3.0 + r() * 0.7) * s;
    const up = i % 3 === 0 ? -0.42 : i % 3 === 1 ? -0.12 : 0.22;
    b.add('leaf', FROND, pickAt([0x34ad43, 0x239a45, 0x55c24a], i), {
      x: px, y: py + 0.12 * s, z: pz, sx: len * 1.12, sy: len, sz: len, ry: a, rx: up,
    });
  }
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.4;
    b.sph('solid', 0x7d4a22, px + Math.cos(a) * 0.26 * s, py - 0.16 * s, pz + Math.sin(a) * 0.26 * s, 0.17 * s);
  }
}

function pottedPlant(b: Batch, x: number, y: number, z: number, s: number, seed: number) {
  const pot = pickAt([TERRACOTTA, 0xe07b45, 0xc4583a], seed);
  b.cyl('solid', pot, x, y, z, 0.36 * s, 0.25 * s, 0.56 * s, 12);
  b.cyl('solid', shade(pot, 1.12), x, y + 0.5 * s, z, 0.42 * s, 0.42 * s, 0.14 * s, 12);
  b.cyl('solid', 0x5a3a28, x, y + 0.6 * s, z, 0.33 * s, 0.33 * s, 0.06 * s, 12);
  const n = 8;
  const style = ((seed % 3) + 3) % 3;
  if (style === 2) {
    b.blob('leaf', 0x2f9f41, x, y + 1.0 * s, z, 0.52 * s, 0.95, seed);
    b.blob('leaf', 0x4dbb48, x + 0.2 * s, y + 1.24 * s, z + 0.12 * s, 0.34 * s, 0.95, seed + 1);
    return;
  }
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + seed;
    const len = (style === 0 ? 1.05 : 0.82) * s * (0.9 + (i % 3) * 0.14);
    if (style === 0) {
      b.add('leaf', FROND, pickAt(LEAF_GREENS, i), { x, y: y + 0.6 * s, z, sx: len * 1.25, sy: len, sz: len, ry: a, rx: -0.72 + (i % 2) * 0.3 });
    } else {
      b.add('leaf', TROPICAL_LEAF_GEO, pickAt(LEAF_GREENS, i), {
        x: x + Math.sin(a) * 0.3 * s, y: y + 0.98 * s + (i % 2) * 0.12 * s, z: z + Math.cos(a) * 0.3 * s,
        sx: 0.42 * s, sy: len * 1.1, ry: a, rx: 0.5,
      });
    }
  }
}

function planterBox(b: Batch, x: number, y: number, z: number, w: number, seed: number) {
  b.box('solid', TERRACOTTA, x, y, z, w, 0.44, 0.62);
  b.box('solid', shade(TERRACOTTA, 1.14), x, y + 0.42, z, w + 0.12, 0.1, 0.74);
  const n = Math.max(3, Math.round(w / 0.45));
  for (let i = 0; i < n; i++) {
    const px = x - w / 2 + ((i + 0.5) * w) / n;
    b.blob('leaf', pickAt(LEAF_GREENS, i + seed), px, y + 0.68, z, 0.32, 0.95, i + seed);
    b.sph('solid', pickAt([0xff5d8f, 0xffd23f, 0xff6b3d, 0xffffff], i + seed), px + 0.08, y + 0.92, z + 0.2, 0.1);
  }
}

function hydrant(b: Batch, x: number, y: number, z: number) {
  const red = 0xe32b26;
  b.cyl('solid', shade(red, 0.82), x, y, z, 0.3, 0.32, 0.12, 14);
  b.cyl('solid', red, x, y + 0.1, z, 0.21, 0.23, 0.66, 14);
  b.cyl('solid', shade(red, 0.82), x, y + 0.72, z, 0.27, 0.27, 0.09, 14);
  b.sph('solid', red, x, y + 0.83, z, 0.22, 0.2, 0.22);
  b.cyl('solid', shade(red, 0.75), x, y + 0.98, z, 0.06, 0.08, 0.12, 8);
  b.cyl('solid', shade(red, 0.9), x, y + 0.52, z, 0.1, 0.1, 0.62, 10, 0, Math.PI / 2);
  b.cyl('solid', 0xffd23f, x, y + 0.52, z + 0.2, 0.11, 0.11, 0.14, 10, Math.PI / 2, 0);
}

function crate(b: Batch, x: number, y: number, z: number, s: number, ry: number) {
  b.box('solid', 0xd99648, x, y, z, s, s, s, ry);
  const e = s * 0.13;
  for (const v of [0, s - e]) b.box('solid', 0xa9682c, x, y + v, z, s * 1.05, e, s * 1.05, ry);
  const cs = Math.cos(ry), sn = Math.sin(ry);
  for (const u of [-1, 1]) for (const w of [-1, 1]) {
    const dx = (u * s) / 2.1, dz = (w * s) / 2.1;
    b.box('solid', 0xa9682c, x + dx * cs + dz * sn, y, z - dx * sn + dz * cs, e, s, e, ry);
  }
}

function broadTree(b: Batch, x: number, y: number, z: number, h: number, s: number, seed: number) {
  b.segment('solid', 0x7d5232, x, y - 0.1, z, x + 0.15, y + h, z, 0.16 * s, 0.26 * s, 9);
  b.segment('solid', 0x7d5232, x + 0.08, y + h * 0.62, z, x + 0.95 * s, y + h * 1.05, z + 0.2, 0.09 * s, 0.13 * s, 7);
  const g = [0x1f8a3c, 0x2fa33f, 0x4cba45, 0x6fce4e];
  const lobes: Array<[number, number, number, number, number]> = [
    [0, 0.1, 0, 1.35, 0], [-1.05, -0.25, 0.25, 0.98, 0], [1.1, -0.1, 0.2, 1.05, 1],
    [0.2, 0.35, 0.95, 0.98, 1], [-0.45, 0.82, 0.25, 0.92, 2], [0.55, 0.95, 0.1, 0.8, 3],
  ];
  lobes.forEach(([dx, dy, dz, r, c], i) => b.blob('leaf', pickAt(g, c), x + dx * s, y + h + 0.5 * s + dy * s, z + dz * s, r * s, 0.88, i + seed));
}

function hillBush(b: Batch, r: Rng, x: number, y: number, z: number, s: number) {
  const v = Math.floor(r() * 9);
  b.blob('leaf', pickAt([0x1c7f3a, 0x27943f, 0x1f8a3c], v), x, y, z, 1.7 * s, 0.86, v);
  b.blob('leaf', pickAt([0x2fa33f, 0x43b346], v), x + 1.1 * s, y - 0.2 * s, z + 0.7 * s, 1.15 * s, 0.86, v + 2);
  b.blob('leaf', 0x5cc24a, x - 0.5 * s, y + 0.75 * s, z + 0.7 * s, 0.86 * s, 0.86, v + 4);
}

/* ------------------------------------ Lote completo ------------------------------------ */

const SHOP_SIGNS: RioSignKey[] = ['mercadinho', 'padaria', 'acaiShop', 'barDoZe', 'pastel', 'lanchonete', 'barbearia', 'pizzaria', 'sucos', 'farmacia'];

interface BuildingOpts {
  x: number; w: number; d: number; zFront: number; stories: 1 | 2;
  wall: number; trim: number; roof: 'tile' | 'terrace'; roofCol: number;
  ground: 'shop' | 'home' | 'gate'; seed: number; camSide: -1 | 1; signs: SignSheet; balcony: boolean; arch: boolean;
}

function building(b: Batch, o: BuildingOpts) {
  const gH = o.ground === 'shop' ? 3.45 : 3.2;
  const uH = o.stories === 2 ? 2.95 : 0;
  const H = gH + uH;
  const zc = o.zFront - o.d / 2;
  b.box('solid', o.wall, o.x, 0, zc, o.w, H, o.d);
  b.box('solid', PLINTH, o.x, -0.3, zc, o.w + 0.12, 1.02, o.d + 0.12);
  b.box('solid', shade(PLINTH, 1.25), o.x, 0.68, zc, o.w + 0.18, 0.1, o.d + 0.18);

  const front = new Face(b, o.signs, o.x, o.zFront, 0);
  const side = new Face(b, o.signs, o.x + (o.camSide * o.w) / 2, zc, (o.camSide * Math.PI) / 2);
  const shutter = pickAt([0x2c7f4e, 0x1f6fc4, 0x8b4a2a, 0x2a9aa8], o.seed);
  const awn = pickAt(AWNINGS, o.seed);

  if (o.ground === 'shop') {
    const sw = Math.min(o.w - 2.3, 4.6);
    const su = -o.w / 2 + sw / 2 + 0.45;
    front.shopfront(su, sw, 2.45, o.seed, o.trim);
    front.awning(su, 2.86, sw + 0.5, 1.35, awn, o.seed % 2 === 0);
    front.door(o.w / 2 - 0.95, 1.05, 2.2, pickAt(DOORS, o.seed), o.trim);
    front.box('solid', INK, su, 3.06, 0.14, sw + 0.3, 0.86, 0.16);
    front.sign(pickAt(SHOP_SIGNS, o.seed), su, 3.49, 0.235, sw + 0.18, 0.76);
  } else if (o.ground === 'gate') {
    front.rollGate(-o.w / 2 + 1.75, 2.5, 2.35, pickAt([0x4a7fc2, 0xb9543b, 0x5d9a62, 0x8f96a8], o.seed), o.trim);
    front.door(o.w / 2 - 1.05, 1.1, 2.25, pickAt(DOORS, o.seed + 1), o.trim);
    front.awning(o.w / 2 - 1.05, 2.7, 1.9, 0.9, awn, false);
  } else {
    front.door(0.2, 1.15, 2.3, pickAt(DOORS, o.seed), o.trim);
    front.awning(0.2, 2.76, 2.1, 1.0, awn, o.seed % 3 === 0);
    front.window(-o.w / 2 + 1.25, 1.2, 1.15, 1.25, o.trim, { shutter, arch: o.arch, box: true });
    if (o.w > 6) front.window(o.w / 2 - 1.25, 1.2, 1.15, 1.25, o.trim, { shutter, arch: o.arch });
  }
  // Lateral voltada para a câmera (é ela que se vê na corrida!)
  side.window(-o.d * 0.18, 1.25, 1.1, 1.2, o.trim, { shutter: o.seed % 2 ? shutter : undefined });
  if (o.d > 5.5) side.window(o.d * 0.26, 1.25, 1.0, 1.2, o.trim, { arch: o.arch });
  side.brickPatch(-o.d * 0.42, 2.45, o.seed);

  if (o.stories === 2) {
    b.box('solid', o.trim, o.x, gH - 0.05, zc, o.w + 0.24, 0.2, o.d + 0.24);
    const v = gH + 0.85;
    const nW = o.w > 6 ? 3 : 2;
    if (o.balcony) {
      front.balcony(0, gH + 0.24, o.w * 0.92, 1.1, shade(o.trim, 0.92), nW);
      front.door(0, 1.3, 0.01, INK, o.trim);
      front.box('solid', o.trim, 0, gH + 0.24, 0.05, 1.7, 2.2, 0.12);
      front.box('glass', GLASS, 0, gH + 0.28, 0.1, 1.4, 2.05, 0.08);
      front.box('solid', o.trim, 0, gH + 0.28, 0.15, 0.08, 2.05, 0.05);
      for (const s of [-1, 1]) if (o.w > 5) front.window(s * o.w * 0.33, v, 1.0, 1.25, o.trim, { arch: o.arch });
    } else {
      for (let i = 0; i < nW; i++) {
        const u = -o.w / 2 + ((i + 0.5) * o.w) / nW;
        front.window(u, v, 1.0, 1.28, o.trim, { arch: o.arch, shutter: nW === 2 ? shutter : undefined, box: i === 1 });
      }
    }
    side.window(-o.d * 0.2, v, 1.05, 1.28, o.trim, { arch: o.arch });
    side.window(o.d * 0.24, v, 1.05, 1.28, o.trim, { arch: o.arch, box: o.seed % 2 === 0 });
    if (o.seed % 3 === 1) side.airConditioner(0.05, gH + 0.35);
    side.brickPatch(o.d * 0.4, gH + 2.15, o.seed + 1);
  }

  if (o.roof === 'tile') {
    b.box('solid', o.trim, o.x, H - 0.04, zc, o.w + 0.34, 0.2, o.d + 0.34);
    tileRoof(b, o.x, H + 0.14, zc, o.w + 0.3, o.d + 0.5, o.stories === 2 ? 1.25 : 1.45, o.roofCol, 0);
  } else {
    b.box('solid', o.trim, o.x, H - 0.06, zc, o.w + 0.3, 0.24, o.d + 0.3);
    for (const s of [-1, 1]) {
      b.box('solid', shade(o.wall, 0.94), o.x, H + 0.16, zc + (s * (o.d - 0.2)) / 2, o.w, 0.62, 0.2);
      b.box('solid', shade(o.wall, 0.94), o.x + (s * (o.w - 0.2)) / 2, H + 0.16, zc, 0.2, 0.62, o.d);
    }
    b.box('solid', o.trim, o.x, H + 0.76, zc + o.d / 2 - 0.1, o.w + 0.12, 0.12, 0.32);
    b.box('solid', o.trim, o.x + o.camSide * (o.w / 2 - 0.1), H + 0.76, zc, 0.32, 0.12, o.d);
    // Terraço vivo: caixa-d'água azul, plantas e guarda-sol
    b.cyl('solid', 0x2f86e6, o.x - o.camSide * o.w * 0.2, H + 0.2, zc - o.d * 0.18, 0.86, 0.78, 1.15, 16);
    b.cyl('solid', 0x1f6fc4, o.x - o.camSide * o.w * 0.2, H + 1.32, zc - o.d * 0.18, 0.92, 0.92, 0.16, 16);
    pottedPlant(b, o.x + o.camSide * o.w * 0.3, H + 0.7, zc + o.d * 0.4, 0.86, o.seed);
    pottedPlant(b, o.x - o.camSide * o.w * 0.1, H + 0.7, zc + o.d * 0.4, 0.8, o.seed + 2);
    b.cone('solid', awn, o.x + o.camSide * o.w * 0.18, H + 1.75, zc - o.d * 0.1, 1.15, 0.55, 8);
    b.cyl('solid', 0xf5efe2, o.x + o.camSide * o.w * 0.18, H + 0.2, zc - o.d * 0.1, 0.05, 0.05, 1.7, 6);
  }
}

function sidewalkWeedTuft(b: Batch, r: Rng, x: number, y: number, z: number, s = 1) {
  const greens = [0x4c842c, 0x629b36, 0x3f7024, 0x76a63e];
  const matKind = b.compact ? 'solid' : 'leaf';
  const blades = b.compact ? 4 : 5 + Math.floor(r() * 3);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + r() * 0.6;
    const h = (0.22 + r() * 0.24) * s;
    const lean = 0.28 + r() * 0.36;
    const ox = Math.cos(a) * 0.08 * s;
    const oz = Math.sin(a) * 0.08 * s;
    b.cone(matKind, pickAt(greens, i), x + ox, y, z + oz, 0.048 * s, h, 4);
    b.box(matKind, pickAt(greens, i + 1), x + ox * 1.4, y + h * 0.42, z + oz * 1.4, 0.04 * s, h * 0.72, 0.025 * s, a, lean, 0);
  }
}

function brokenConcreteChips(b: Batch, r: Rng, x: number, y: number, z: number) {
  for (let i = 0; i < 3; i++) {
    const cx = x + (r() - 0.5) * 0.75;
    const cz = z + (r() - 0.5) * 0.55;
    const w = 0.14 + r() * 0.24;
    const h = 0.05 + r() * 0.06;
    const d = 0.12 + r() * 0.20;
    b.box('solid', pickAt([0x9e958f, 0x8a817c, 0xb6aba4], i), cx, y, cz, w, h, d, r() * Math.PI);
  }
}

function muralWall(b: Batch, signs: SignSheet, x: number, w: number, zFront: number, camSide: -1 | 1, key: RioSignKey, r: Rng, noTrees = false) {
  const h = 3.1;
  const d = 0.5;
  b.box('solid', 0xf1e4cd, x, 0, zFront - d / 2, w, h, d);
  b.box('solid', PLINTH, x, -0.3, zFront - d / 2, w + 0.08, 0.72, d + 0.08);
  b.box('solid', 0xd8432f, x, h, zFront - d / 2, w + 0.24, 0.2, d + 0.24);
  // retorno lateral do muro + fundo
  b.box('solid', 0xe6d6ba, x + camSide * (w / 2 - 0.25), 0, zFront - 3.2, 0.5, h, 5.6);
  b.box('solid', 0xd8432f, x + camSide * (w / 2 - 0.25), h, zFront - 3.2, 0.72, 0.2, 5.8);
  b.box('solid', 0x7a5232, x, 2.2, zFront - 3.2, w - 0.6, 0.7, 5.2);
  signs.add(key, x, 1.72, zFront + 0.02, w * 0.94, 2.36, 0);
  if (!noTrees) {
    for (let i = 0; i < 4; i++) hillBush(b, r, x - w * 0.36 + (i * w * 0.72) / 3, 3.7 + r() * 0.3, zFront - 1.4 - (i % 2) * 1.2, 0.62);
    broadTree(b, x + 0.3, 2.8, zFront - 3.4, 2.5, 1.15, 3);
  } else {
    // Muro de tijolo aparente ao fundo sem árvores/palmeiras na favela
    b.box('solid', 0xb65a3c, x, 2.85, zFront - 2.9, w - 0.5, 1.9, 0.42);
    sidewalkWeedTuft(b, r, x - w * 0.28, 0.02, zFront + 0.32, 1.15);
    sidewalkWeedTuft(b, r, x + w * 0.3, 0.02, zFront + 0.28, 0.95);
  }
}

/**
 * Lote de 15,6 m com 2 construções coladas (sem "blocos vazios"), vãos com palmeiras (Praia) ou beco/capim (Favela).
 * Mantém o mesmo contrato de `buildBrazilianHouse`: frente em +Z local e rotação ±90° por lado.
 */
// Preserve the actual façades and palette. Bake only projected architectural faces,
// leaving tiny trim, signs, glass highlights and vegetation out of the distant pass.
export function buildDistantFacade(group: THREE.Group): THREE.Mesh | null {
  const positions: number[] = [], colors: number[] = [], normals: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let material: THREE.Material | undefined;
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh) || child.userData.isOutlineMesh) continue;
    const geo = child.geometry as THREE.BufferGeometry;
    const { position, normal, color } = geo.attributes;
    if (!color || !normal || !position) continue;
    material ??= child.material;
    const index = geo.index;
    const count = index ? index.count : position.count;
    for (let i = 0; i < count; i += 3) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;
      a.fromBufferAttribute(position, ia);
      b.fromBufferAttribute(position, ib).sub(a);
      c.fromBufferAttribute(position, ic).sub(a);
      if (b.cross(c).lengthSq() < 0.0144) continue;
      for (let j = 0; j < 3; j++) {
        const v = j === 0 ? ia : j === 1 ? ib : ic;
        positions.push(position.getX(v), position.getY(v), position.getZ(v));
        normals.push(normal.getX(v), normal.getY(v), normal.getZ(v));
        colors.push(color.getX(v), color.getY(v), color.getZ(v));
      }
    }
  }
  if (!positions.length || !material) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const facade = new THREE.Mesh(geometry, material);
  facade.userData.mergedLodBucket = 'farFacade';
  facade.visible = false;
  return facade;
}

export function buildRioStreetSlot(
  spec: HouseVariationSpec,
  side: 'left' | 'right',
  opts: { sidewalkProps: boolean; noTrees?: boolean; brokenSidewalkWeeds?: boolean; compact?: boolean } = { sidewalkProps: true },
): THREE.Group {
  const id = spec.id + (side === 'right' ? 4 : 0);
  const r = mulberry32(9000 + spec.id * 131 + (side === 'right' ? 77 : 0));
  const b = new Batch();
  b.skipThinHull = true;
  b.compact = !!opts.compact;
  const signs = new SignSheet();
  const along = side === 'left' ? 1 : -1; // +X local = para longe da câmera (esq.) / -X (dir.)
  const camSide = (-along) as -1 | 1;
  const layout = id % 5;
  const isShop = spec.style.includes('comercio') || spec.hasGarageGate || id % 3 === 0;
  const c1 = id * 2 + (side === 'right' ? 3 : 0);
  const zFront = 3.45;
  const noTrees = !!opts.noTrees;

  const mainW = layout === 2 ? 6.6 : 7.6;
  const mainX = -along * (7.55 - mainW / 2);
  building(b, {
    x: mainX, w: mainW, d: 6.8, zFront, stories: layout === 1 ? 1 : 2,
    wall: pickAt(WALLS, c1), trim: pickAt(TRIMS, c1), roof: layout === 1 || layout === 3 ? 'terrace' : 'tile',
    roofCol: pickAt([0xd9582c, 0xc94a2a, 0xe06a35], id), ground: isShop ? 'shop' : id % 2 ? 'home' : 'gate',
    seed: id, camSide, signs, balcony: spec.hasBalcony || layout === 0 || layout === 2, arch: id % 2 === 0,
  });

  const gap = layout === 2 ? 1.9 : 1.15;
  const secW = 15.1 - mainW - gap;
  const secX = along * (7.55 - secW / 2);
  if (layout === 4) {
    muralWall(b, signs, secX, secW, zFront - 0.1, camSide, id % 2 ? 'muralBrasil' : 'muralRio', r, noTrees);
  } else {
    building(b, {
      x: secX, w: secW, d: 6.2, zFront: zFront - 0.35, stories: layout === 0 || layout === 3 ? 1 : 2,
      wall: pickAt(WALLS, c1 + 1), trim: pickAt(TRIMS, c1 + 1), roof: layout === 0 ? 'terrace' : 'tile',
      roofCol: pickAt([0xc94a2a, 0xd9582c], id), ground: id % 4 === 1 ? 'shop' : 'home',
      seed: id + 3, camSide, signs, balcony: layout === 1, arch: id % 2 === 1,
    });
  }

  // Vão entre as construções: na Praia mantém palmeira/árvore; na Favela remove palmeiras/árvores e usa beco/muro com capim!
  const gapX = mainX + along * (mainW / 2 + gap / 2);
  let palmHeight = 0;
  if (!noTrees) {
    palmHeight = id % 3 !== 1 ? 5.4 + r() * 1.5 : 0;
    if (palmHeight) rioPalm(b, r, gapX, 0, zFront + (opts.sidewalkProps ? 0.75 : -1.2), palmHeight, 1.08);
    else broadTree(b, gapX, 0, zFront - 0.7, 2.6, 0.9, id);
    b.blob('leaf', 0x2fa33f, gapX, 0.55, zFront - 0.6, 0.72, 0.95, id);

    // Mata do quintal subindo o morro atrás das casas
    for (let i = 0; i < 3; i++) {
      hillBush(b, r, -5 + i * 5 + r() * 1.4, 3.4 + (i % 2) * 1.5 + r() * 0.8, -5.2 - (i % 2) * 1.6, 1.35 + r() * 0.35);
    }
  } else {
    // Beco urbano de tijolo/concreto e degraus subindo o morro no vão entre casas
    b.box('solid', 0xb0583b, gapX, 0, zFront - 1.6, gap + 0.35, 2.35, 0.36);
    for (let step = 0; step < 3; step++) {
      b.box('solid', 0x9b948e, gapX, step * 0.24, zFront - 0.25 - step * 0.42, gap + 0.1, 0.24, 0.45);
    }
    sidewalkWeedTuft(b, r, gapX - 0.25, 0.02, zFront + 0.45, 1.15);
    sidewalkWeedTuft(b, r, gapX + 0.22, 0.02, zFront + 0.62, 0.95);
  }

  if (opts.sidewalkProps) {
    const walkZ = zFront + 0.75;
    if (!noTrees) {
      pottedPlant(b, mainX + camSide * (mainW / 2 - 0.35), 0, walkZ + 0.1, 1.15, id);
      if (id % 2 === 0) planterBox(b, secX + along * 0.6, 0, walkZ, 1.7, id);
      else pottedPlant(b, secX - along * (secW / 2 - 0.5), 0, walkZ, 1.0, id + 1);
    }
    if (id % 4 === 0) hydrant(b, secX, 0, zFront + 1.95);
    if (id % 4 === 2) {
      crate(b, secX + along * 1.6, 0, walkZ, 0.86, 0.18);
      crate(b, secX + along * 1.7, 0.86, walkZ - 0.05, 0.66, -0.25);
    }
    if (id % 5 === 1) {
      // Banco de praça
      b.box('solid', 0xb9713a, mainX, 0.46, walkZ + 0.25, 1.9, 0.1, 0.5);
      b.box('solid', 0xb9713a, mainX, 0.78, walkZ, 1.9, 0.42, 0.1, 0, -0.14);
      for (const s of [-1, 1]) b.box('solid', INK, mainX + s * 0.75, 0, walkZ + 0.2, 0.1, 0.48, 0.44);
    }
  }

  // Calçada meio quebrada com tufos de capim nascendo nas frestas e perto do meio-fio (Favela)
  if (opts.brokenSidewalkWeeds) {
    for (let wi = 0; wi < 6; wi++) {
      const wx = -6.4 + wi * 2.45 + (r() - 0.5) * 1.1;
      const nearCurb = wi % 2 === 0;
      const wz = nearCurb ? zFront + 2.35 + (r() - 0.5) * 0.32 : zFront + 0.42 + (r() - 0.5) * 0.48;
      sidewalkWeedTuft(b, r, wx, 0.02, wz, 0.85 + r() * 0.55);
      if (r() < 0.62) brokenConcreteChips(b, r, wx + (r() - 0.5) * 0.45, 0.01, wz + (r() - 0.5) * 0.32);
    }
  }

  const g = b.build(false, true, true);
  signs.attach(g);
  if (!noTrees) {
    const offset = zFront + (palmHeight ? .75 : -.7);
    g.userData.casters = [{ x: along * (offset - 12), z: -along * gapX,
      height: palmHeight || 3.4, type: palmHeight ? 'palm' : 'tree' }];
  } else {
    g.userData.casters = [];
  }
  // Casca frontal: fundos e bases nunca são vistos da rua
  g.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.material as THREE.Material).side !== THREE.DoubleSide) o.userData.ownStrippableGeometry = true;
  });
  stripHiddenCorridorFacesFromGroup(g, [[0, 0, -1], [0, -1, 0]]);
  if (noTrees) {
    const far = buildDistantFacade(g);
    if (far) {
      for (const child of g.children) {
        if (child instanceof THREE.Mesh && !child.userData.isOutlineMesh) child.userData.mergedLodBucket = 'lod1';
      }
      g.add(far);
    }
  }
  g.name = `Rio_Lote_${spec.id}_${side}`;
  g.rotation.y = side === 'left' ? Math.PI / 2 : -Math.PI / 2;
  g.traverse((o) => {
    if (o instanceof THREE.Mesh && !o.userData.isOutlineMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  return g;
}

/* ------------------------------------ Poste curvo ------------------------------------ */

/** Poste de rua preto com braço curvo (referência "Rio"), fiação com catenária e luz noturna. */
export function buildRioLampPost(side: 'left' | 'right', spacing: number, withTransformer: boolean): THREE.Group {
  const b = new Batch();
  b.skipThinHull = true;
  const dir = side === 'left' ? 1 : -1;
  const steel = 0x34323f;
  const H = 6.7;
  b.cyl('solid', shade(steel, 0.8), 0, 0, 0, 0.27, 0.3, 0.16, 14);
  b.cyl('solid', steel, 0, 0.12, 0, 0.16, 0.22, 0.95, 14);
  b.cyl('solid', shade(steel, 1.2), 0, 1.04, 0, 0.2, 0.2, 0.09, 14);
  b.cyl('solid', steel, 0, 1.1, 0, 0.085, 0.13, H - 1.1, 12);
  const pts: Array<[number, number]> = [[0, H - 0.05], [0.12, H + 0.42], [0.5, H + 0.74], [1.05, H + 0.86], [1.62, H + 0.8]];
  for (let i = 0; i < pts.length - 1; i++) {
    b.segment('solid', steel, dir * pts[i][0], pts[i][1], 0, dir * pts[i + 1][0], pts[i + 1][1], 0, 0.065, 0.075, 9);
  }
  b.box('solid', shade(steel, 1.15), dir * 1.95, H + 0.68, 0, 0.98, 0.17, 0.42, 0, 0, dir * -0.08);
  b.box('glow', 0xffe9a0, dir * 1.97, H + 0.62, 0, 0.74, 0.07, 0.3, 0, 0, dir * -0.08);
  // travessa da rede elétrica
  b.box('solid', 0x7a5232, 0, 4.55, 0, 0.12, 0.13, 1.3);
  for (const z of [-0.5, 0, 0.5]) b.cyl('solid', 0xe9eef7, 0, 4.67, z, 0.05, 0.07, 0.16, 8);
  if (withTransformer) {
    b.cyl('solid', 0x8f98ab, -dir * 0.34, 3.35, 0, 0.27, 0.27, 0.8, 14);
    b.cyl('solid', 0x6f788c, -dir * 0.34, 4.12, 0, 0.3, 0.3, 0.08, 14);
  }
  // Fiação com catenária fundida direto no Batch ('solid') -> elimina 1 draw call por poste (-12 draw calls!)
  const wireOffsets = [-0.12, 0, 0.12];
  for (let w = 0; w < wireOffsets.length; w++) {
    const sag = 0.7 + (w % 2) * 0.22;
    const ox = wireOffsets[w];
    const segs = 4;
    for (let k = 0; k < segs; k++) {
      const t0 = k / segs;
      const t1 = (k + 1) / segs;
      const y0 = 4.82 - sag * 4 * t0 * (1 - t0);
      const y1 = 4.82 - sag * 4 * t1 * (1 - t1);
      b.segment('solid', 0x17151c, ox, y0, -t0 * spacing, ox, y1, -t1 * spacing, 0.024, 0.024, 4);
    }
  }
  const group = b.build(false, true, true);
  group.name = `Rio_Lamp_Post_${side}`;
  void getSharedLampWireMat;

  const { cone, orb } = getStreetlampNightMaterials();
  const halo = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 10, 1, true), cone);
  halo.scale.set(1.5, 4.6, 1.5);
  halo.position.set(dir * 1.97, H - 1.7, 0);
  halo.userData.noCartoonOutline = true;
  halo.userData.isNightLampFx = true;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), orb);
  bulb.scale.set(0.66, 0.4, 0.5);
  bulb.position.set(dir * 1.97, H + 0.6, 0);
  bulb.userData.noCartoonOutline = true;
  bulb.userData.isNightLampFx = true;
  group.add(halo, bulb);
  group.userData.nightLampFxNodes = [halo, bulb];
  applyWorldCurvatureToGroup(group);
  return group;
}
