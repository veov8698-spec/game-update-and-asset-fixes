/**
 * Reconstrução dos Caramelos cujo GLB não veio no pacote do jogo.
 *
 * Usa o rig + animação "Run" de `caramelo_diabo.glb` (que existe), remove asas e chifres,
 * repinta a pelagem em caramelo e "veste" cada skin pintando a roupa direto na textura
 * (acompanha o esqueleto sem custo extra). Chapéus e acessórios são presos aos ossos.
 *
 * Coordenadas do modelo base (espaço da geometria): Z = altura, -Y = focinho, X = lados.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BASE_URL = '/models/caramelo/caramelo_diabo.glb';

type RGB = [number, number, number];
/** Retorna a cor da roupa naquele ponto do corpo, ou null para manter a pelagem. */
type Paint = (x: number, y: number, z: number) => RGB | null;

const rgb = (hex: number): RGB => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

// Regiões do corpo
const torso = (y: number, z: number) => y > -0.42 && y < 0.42 && z > -0.3;
const chest = (y: number, z: number) => y > -0.62 && y <= -0.34 && z > -0.3 && z < 0.26;
const body = (y: number, z: number) => torso(y, z) || chest(y, z);
const rear = (y: number, z: number) => y >= 0.42 && y < 0.62 && z > -0.3;
const legs = (z: number, y: number) => z <= -0.3 && y < 0.8;
const feet = (z: number) => z < -0.82;
const neckBand = (y: number, z: number) => z > 0.2 && z < 0.3 && y < -0.42 && y > -0.74;

const hash = (x: number, y: number, z: number) => {
  const s = Math.sin(Math.floor(x * 16) * 127.1 + Math.floor(y * 16) * 311.7 + Math.floor(z * 16) * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

const GLYPHS: Record<string, string[]> = {
  '1': ['010', '110', '010', '010', '111'],
  '0': ['111', '101', '101', '101', '111'],
};
/** Número 10 nas laterais (lido corretamente dos dois lados). */
function number10(x: number, y: number, z: number): boolean {
  if (Math.abs(x) < 0.08) return false;
  const u = (x > 0 ? y : -y) + 0.17;
  const v = 0.14 - z;
  const col = Math.floor(u / 0.048);
  const row = Math.floor(v / 0.052);
  if (row < 0 || row > 4 || col < 0 || col > 6) return false;
  const g = col < 3 ? GLYPHS['1'][row][col] : col > 3 ? GLYPHS['0'][row][col - 4] : '0';
  return g === '1';
}

const OUTFITS: Record<string, Paint> = {
  caramelo_default: () => null,
  caramelo_style: (x, y, z) => {
    if (feet(z)) return z < -0.9 ? rgb(0xf5f5f5) : rgb(0x8b5cf6);
    if (legs(z, y)) return Math.floor(z * 22) % 3 === 0 ? rgb(0x3f3a14) : rgb(0x6b6420);
    if (neckBand(y, z)) return rgb(0xfacc15);
    if (body(y, z)) return Math.abs(x) < 0.035 || (y > -0.1 && y < 0.02) ? rgb(0x7c3aed) : rgb(0x8a7a22);
    if (rear(y, z)) return rgb(0x6b6420);
    return null;
  },
  caramelo_praia: (x, y, z) => {
    if (feet(z)) return rgb(0x7c4a1e);
    if (body(y, z)) {
      const h = hash(x * 0.8, y * 0.8, z * 0.8);
      return h < 0.2 ? rgb(0xf97316) : h < 0.34 ? rgb(0xfef3c7) : h < 0.46 ? rgb(0x166534) : rgb(0x0ea5b7);
    }
    return null;
  },
  caramelo_skin1: (_x, y, z) => {
    if (body(y, z) || rear(y, z) || legs(z, y) || neckBand(y, z)) {
      return Math.floor((y + z) * 11) % 3 === 0 ? rgb(0xb77908) : rgb(0xf6c523);
    }
    return null;
  },
  caramelo_samurai: (_x, y, z) => {
    if (body(y, z) || rear(y, z) || (legs(z, y) && !feet(z))) {
      const band = ((z * 13) % 1 + 1) % 1;
      return band < 0.16 ? rgb(0xeab308) : band < 0.3 ? rgb(0x1c1917) : rgb(0xb91c1c);
    }
    return null;
  },
  caramelo_novo1: (_x, y, z) => {
    if (neckBand(y, z)) return rgb(0xc2410c);
    if (body(y, z) || rear(y, z) || (legs(z, y) && !feet(z))) {
      const band = ((y * 9) % 1 + 1) % 1;
      return band < 0.12 ? rgb(0x475569) : rgb(0xaebccd);
    }
    return null;
  },
  caramelo_skin2: (x, y, z) => {
    if (body(y, z) || rear(y, z) || (z > -0.5 && z < -0.3 && y < -0.2)) {
      return z < -0.05 && Math.abs(x) < 0.14 ? rgb(0xfde047) : rgb(0x4d9a2a);
    }
    return null;
  },
  caramelo_novo2: (x, y, z) => {
    if ((body(y, z) || rear(y, z)) && z > -0.14) {
      const row = Math.floor(y * 14);
      const s = (((z * 14 + Math.abs(x) * 6 + (row % 2) * 0.5) % 1) + 1) % 1;
      return s < 0.25 ? rgb(0xea580c) : y > 0.2 ? rgb(0xf97316) : rgb(0xfbbf24);
    }
    return null;
  },
  caramelo_super: (x, y, z) => {
    if (legs(z, y) && !feet(z) && z < -0.6) return Math.floor((z + Math.abs(x) * 0.6) * 24) % 3 === 0 ? rgb(0xdc2626) : null;
    if (neckBand(y, z)) return rgb(0xdc2626);
    if (body(y, z) && y < 0.06) {
      // emblema de osso no peito
      const bone = y < -0.42 && ((Math.abs(x) < 0.09 && Math.abs(z + 0.03) < 0.022) || Math.hypot(Math.abs(x) - 0.095, Math.abs(z + 0.03) - 0.028) < 0.032);
      return bone ? rgb(0xfff7ed) : rgb(0x18181b);
    }
    return null;
  },
  caramelo_rei: (x, y, z) => {
    if ((body(y, z) || rear(y, z)) && z > -0.08) {
      if (z < 0.0 || y < -0.34) return hash(x * 2, y * 2, z * 2) < 0.12 ? rgb(0x111111) : rgb(0xfafafa);
      return rgb(0xc1121f);
    }
    return null;
  },
  caramelo_cangaceiro: (x, y, z) => {
    if (body(y, z)) {
      const strap = Math.abs((((y + Math.abs(z) * 0.9 + 4) % 0.34) + 0.34) % 0.34 - 0.17) < 0.045;
      if (strap) return hash(x * 2, y * 2, z * 2) < 0.18 ? rgb(0xfbbf24) : rgb(0x4a2510);
    }
    return null;
  },
  caramelo_pirata: (_x, y, z) => {
    if (body(y, z)) return Math.floor((y + 1) * 13) % 2 === 0 ? rgb(0xc81e1e) : rgb(0xf8fafc);
    return null;
  },
  caramelo_astronauta: (x, y, z) => {
    if (body(y, z) || rear(y, z) || legs(z, y) || neckBand(y, z)) {
      if (Math.abs(x) > 0.1 && Math.hypot(y + 0.2, z - 0.02) < 0.06) return rgb(0xdc2626);
      if (Math.abs(x) > 0.1 && Math.abs(z - 0.12) < 0.025 && y > -0.05 && y < 0.2) return rgb(0x1d4ed8);
      const seam = (((y * 7) % 1) + 1) % 1 < 0.08 || (z < -0.3 && (((z * 6) % 1) + 1) % 1 < 0.1);
      return seam || feet(z) ? rgb(0x94a3b8) : rgb(0xf1f5f9);
    }
    return null;
  },
  caramelo_selecao: (x, y, z) => {
    if (neckBand(y, z)) return rgb(0x15803d);
    if (body(y, z) && z > -0.2) {
      if (number10(x, y, z)) return rgb(0x15803d);
      return y > 0.34 || y < -0.55 ? rgb(0x15803d) : rgb(0xfacc15);
    }
    return null;
  },
  caramelo_chef: (x, y, z) => {
    if (neckBand(y, z)) return rgb(0xdc2626);
    if (body(y, z)) return y < -0.42 && Math.abs(Math.abs(x) - 0.07) < 0.02 && Math.floor(z * 14) % 2 === 0 ? rgb(0x334155) : rgb(0xfafafa);
    return null;
  },
  caramelo_mago: (x, y, z) => {
    if ((body(y, z) || rear(y, z)) && z > -0.12) {
      if (z < -0.07) return rgb(0xfbbf24);
      return hash(x * 1.4, y * 1.4, z * 1.4) < 0.07 ? rgb(0xfde047) : rgb(0x5b21b6);
    }
    return null;
  },
  caramelo_carnaval: (x, y, z) => {
    if (neckBand(y, z)) return rgb(0x22c55e);
    if (legs(z, y) && z < -0.72 && z > -0.82) return Math.floor(x * 40 + y * 40) % 2 === 0 ? rgb(0xfacc15) : rgb(0x2563eb);
    return null;
  },
  caramelo_junino: (x, y, z) => {
    if (body(y, z)) {
      const a = Math.floor((y + 1) * 15) % 2 === 0;
      const b = Math.floor((z + Math.abs(x) + 2) * 15) % 2 === 0;
      return a && b ? rgb(0x450a0a) : a || b ? rgb(0x991b1b) : rgb(0xdc2626);
    }
    return null;
  },
  caramelo_ninja: (_x, y, z) => {
    if (neckBand(y, z)) return rgb(0xdc2626);
    if (body(y, z) || rear(y, z) || (legs(z, y) && !feet(z))) {
      if (Math.abs(y + z * 0.5 + 0.08) < 0.035) return rgb(0xb91c1c);
      return legs(z, y) && (((z * 12) % 1) + 1) % 1 < 0.18 ? rgb(0x3f3f46) : rgb(0x18181b);
    }
    return null;
  },
};

/** Pelagem caramelo a partir da textura avermelhada do modelo base. */
function furColor(r: number, g: number, b: number): RGB {
  // vinho escuro das raízes das asas também vira caramelo
  if (r > 16 && g < r * 0.34 && b < r * 0.4) return [158, 100, 48];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // focinho, unhas e olhos (escuros) e detalhes claros permanecem
  if (max < 42 || max - min < 28) return [r, g, b];
  const k = (0.3 * r + 0.59 * g + 0.11 * b) / 75;
  return [Math.min(245, 188 * k), Math.min(206, 122 * k), Math.min(150, 58 * k)];
}

function paintTexture(source: THREE.Texture, geo: THREE.BufferGeometry, paint: Paint): THREE.CanvasTexture {
  const img = source.image as CanvasImageSource & { width: number; height: number };
  const W = Math.min(1024, img.width);
  const H = Math.min(1024, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, W, H);
  // metade inferior: pelagem do dorso
  ctx.fillStyle = 'rgb(125, 60, 36)';
  ctx.fillRect(0, H, W, H);
  for (let i = 0; i < 5200; i++) {
    const n = Math.sin(i * 91.7) * 43758.5453;
    const m = Math.sin(i * 17.3) * 24634.6345;
    ctx.fillStyle = i % 2 ? 'rgba(150, 76, 44, 0.45)' : 'rgba(95, 44, 28, 0.45)';
    ctx.fillRect((n - Math.floor(n)) * W, H + (m - Math.floor(m)) * H, 3, 11);
  }
  const data = ctx.getImageData(0, 0, W, H * 2);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const c = furColor(px[i], px[i + 1], px[i + 2]);
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
  }
  const original = new Uint8ClampedArray(px);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const index = geo.index!;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t);
    const b = index.getX(t + 1);
    const c = index.getX(t + 2);
    const ax = uv.getX(a) * W, ay = uv.getY(a) * H * 2;
    const bx = uv.getX(b) * W, by = uv.getY(b) * H * 2;
    const cx = uv.getX(c) * W, cy = uv.getY(c) * H * 2;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-6) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1));
    const y1 = Math.min(H * 2 - 1, Math.ceil(Math.max(ay, by, cy) + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const l1 = ((by - cy) * (x + 0.5 - cx) + (cx - bx) * (y + 0.5 - cy)) / den;
        const l2 = ((cy - ay) * (x + 0.5 - cx) + (ax - cx) * (y + 0.5 - cy)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -0.08 || l2 < -0.08 || l3 < -0.08) continue;
        const color = paint(
          pos.getX(a) * l1 + pos.getX(b) * l2 + pos.getX(c) * l3,
          pos.getY(a) * l1 + pos.getY(b) * l2 + pos.getY(c) * l3,
          pos.getZ(a) * l1 + pos.getZ(b) * l2 + pos.getZ(c) * l3,
        );
        if (!color) continue;
        const i = (y * W + x) * 4;
        // mantém o sombreado do pelo como dobras do tecido
        const lum = (0.3 * original[i] + 0.59 * original[i + 1] + 0.11 * original[i + 2]) / 140;
        const k = THREE.MathUtils.clamp(0.55 + lum * 0.5, 0.65, 1.12);
        px[i] = color[0] * k;
        px[i + 1] = color[1] * k;
        px[i + 2] = color[2] * k;
      }
    }
  }
  ctx.putImageData(data, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = source.wrapS;
  tex.wrapT = source.wrapT;
  return tex;
}

/* ---------------------------- Acessórios rígidos ---------------------------- */

interface Piece {
  bone: 'Head' | 'Tail';
  color: number;
  geo: THREE.BufferGeometry;
}
type V3 = [number, number, number];

function shape(geo: THREE.BufferGeometry, p: V3, s: V3 = [1, 1, 1], r: V3 = [0, 0, 0]) {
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
/** Cilindro com eixo vertical (Z do modelo). */
const tube = (rt: number, rb: number, h: number, p: V3, seg = 14) =>
  shape(new THREE.CylinderGeometry(rt, rb, h, seg), p, [1, 1, 1], [Math.PI / 2, 0, 0]);
const ball = (rad: number, p: V3, s?: V3) => shape(new THREE.SphereGeometry(rad, 12, 8), p, s);
const boxg = (s: V3, p: V3, r?: V3) => shape(new THREE.BoxGeometry(...s), p, [1, 1, 1], r);
const ring = (rad: number, t: number, p: V3, r?: V3) => shape(new THREE.TorusGeometry(rad, t, 6, 24), p, [1, 1, 1], r);

const TOP: V3 = [0, -0.66, 0.73]; // topo da cabeça entre as orelhas
const at = (dx: number, dy: number, dz: number): V3 => [TOP[0] + dx, TOP[1] + dy, TOP[2] + dz];
const H = (color: number, geo: THREE.BufferGeometry): Piece => ({ bone: 'Head', color, geo });

const brimHat = (color: number, band: number, brim = 0.27): Piece[] => [
  H(color, tube(brim, brim, 0.028, at(0, 0, 0.015), 22)),
  H(color, tube(0.1, 0.13, 0.14, at(0, 0, 0.1))),
  H(band, tube(0.128, 0.134, 0.045, at(0, 0, 0.055))),
];

function feathers(bone: Piece['bone'], center: V3, colors: number[], len: number, spread: number): Piece[] {
  return colors.map((color, i) => {
    const a = (i / (colors.length - 1) - 0.5) * spread;
    const g = new THREE.SphereGeometry(0.5, 8, 6);
    g.scale(0.1, 0.05, len);
    g.translate(0, 0, len * 0.5);
    g.rotateY(a);
    return { bone, color, geo: shape(g, center) };
  });
}

function starGeo(p: V3): THREE.BufferGeometry {
  return shape(new THREE.OctahedronGeometry(0.03), p);
}

function accessories(id: string): Piece[] {
  switch (id) {
    case 'caramelo_style':
      return [
        H(0x7c3aed, shape(new THREE.SphereGeometry(0.15, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), at(0, 0.01, -0.01), [1, 1.1, 0.9], [Math.PI / 2, 0, 0])),
        H(0x6d28d9, boxg([0.17, 0.14, 0.022], at(0, -0.19, 0.01), [-0.12, 0, 0])),
      ];
    case 'caramelo_praia':
      return [
        ...brimHat(0xd9b36c, 0x7c4a1e),
        H(0x111111, boxg([0.085, 0.025, 0.05], [0.075, -0.825, 0.585])),
        H(0x111111, boxg([0.085, 0.025, 0.05], [-0.075, -0.825, 0.585])),
        H(0x111111, boxg([0.07, 0.015, 0.014], [0, -0.83, 0.6])),
      ];
    case 'caramelo_junino':
      return brimHat(0xfacc15, 0xdc2626, 0.3);
    case 'caramelo_skin1':
    case 'caramelo_novo1': {
      const metal = id === 'caramelo_skin1' ? 0xf6c523 : 0x8fa3bd;
      return [
        H(metal, shape(new THREE.SphereGeometry(0.17, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), at(0, 0.02, -0.05), [1, 1.1, 1], [Math.PI / 2, 0, 0])),
        H(0xc81e1e, boxg([0.04, 0.27, 0.07], at(0, 0.05, 0.13), [0.2, 0, 0])),
      ];
    }
    case 'caramelo_samurai':
      return [
        H(0x991b1b, shape(new THREE.SphereGeometry(0.18, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), at(0, 0.02, -0.05), [1.1, 1.1, 0.9], [Math.PI / 2, 0, 0])),
        H(0x7f1d1d, tube(0.2, 0.25, 0.04, at(0, 0.07, -0.05), 16)),
        H(0xeab308, boxg([0.035, 0.03, 0.26], at(0.1, -0.13, 0.16), [0, 0.55, 0])),
        H(0xeab308, boxg([0.035, 0.03, 0.26], at(-0.1, -0.13, 0.16), [0, -0.55, 0])),
        H(0xfde047, ball(0.04, at(0, -0.17, 0.05))),
      ];
    case 'caramelo_skin2':
      return [
        H(0x4d9a2a, shape(new THREE.SphereGeometry(0.19, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), at(0, 0.04, -0.09), [1.05, 1.1, 1], [Math.PI / 2, 0, 0])),
        H(0xf8fafc, ball(0.035, at(0.08, -0.12, 0.05))),
        H(0xf8fafc, ball(0.035, at(-0.08, -0.12, 0.05))),
        ...[0, 1, 2].map((i) => H(0xfacc15, shape(new THREE.ConeGeometry(0.04, 0.11, 6), at(0, -0.04 + i * 0.1, 0.13 - i * 0.04), [1, 1, 1], [Math.PI / 2, 0, 0]))),
      ];
    case 'caramelo_novo2':
      return feathers('Head', at(0, 0.03, -0.02), [0xdc2626, 0xf97316, 0xfde047, 0xf97316, 0xdc2626], 0.3, 1.5);
    case 'caramelo_carnaval':
      return [
        ...feathers('Head', at(0, 0.04, -0.02), [0x16a34a, 0x2563eb, 0xfacc15, 0x16a34a, 0xfacc15, 0x2563eb, 0x16a34a], 0.42, 2.5),
        H(0xfacc15, ring(0.13, 0.03, at(0, 0, -0.02))),
        H(0x22d3ee, ball(0.045, at(0, -0.14, 0.01))),
        ...feathers('Tail', [0, 0.55, 0.485], [0x16a34a, 0xfacc15, 0x2563eb, 0xfacc15, 0x16a34a], 0.36, 1.8),
      ];
    case 'caramelo_rei':
      return [
        H(0xfbbf24, shape(new THREE.CylinderGeometry(0.12, 0.11, 0.08, 16, 1, true), at(0, 0, 0.05), [1, 1, 1], [Math.PI / 2, 0, 0])),
        H(0xc1121f, ball(0.1, at(0, 0, 0.07), [1, 1, 0.7])),
        ...Array.from({ length: 6 }, (_, i) => {
          const a = (i / 6) * Math.PI * 2;
          return H(0xfbbf24, shape(new THREE.ConeGeometry(0.032, 0.11, 6), at(Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0.14), [1, 1, 1], [Math.PI / 2, 0, 0]));
        }),
      ];
    case 'caramelo_cangaceiro':
      return [
        H(0x6b3a17, tube(0.17, 0.19, 0.08, at(0, 0, 0.04))),
        H(0x8a4f22, shape(new THREE.CylinderGeometry(0.25, 0.25, 0.035, 20, 1, false, Math.PI / 2, Math.PI), at(0, -0.12, 0.02), [1.2, 1, 1], [Math.PI, 0, 0])),
        ...[-0.16, 0, 0.16].map((dx, i) => H(0xfde047, starGeo(at(dx, -0.145, i === 1 ? 0.21 : 0.16)))),
      ];
    case 'caramelo_pirata':
      return [
        H(0x17171c, shape(new THREE.SphereGeometry(0.17, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), at(0, 0, -0.01), [1.45, 0.75, 1], [Math.PI / 2, 0, 0])),
        H(0xfbbf24, ring(0.17, 0.016, at(0, 0, 0), [0, 0, 0])),
        H(0xf8fafc, ball(0.04, at(0, -0.13, 0.08))),
      ];
    case 'caramelo_astronauta':
      return [
        H(0xfbbf24, ring(0.27, 0.035, [0, -0.74, 0.55], [Math.PI / 2, 0, 0])),
        H(0xe2e8f0, ring(0.27, 0.035, [0, -0.6, 0.55], [Math.PI / 2, 0, 0])),
        H(0xe2e8f0, shape(new THREE.SphereGeometry(0.28, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), [0, -0.6, 0.55], [1, 0.8, 1])),
        H(0x64748b, tube(0.012, 0.012, 0.2, [0.1, -0.55, 0.9], 6)),
        H(0xef4444, ball(0.035, [0.1, -0.55, 1.01])),
      ];
    case 'caramelo_selecao':
      return [H(0x16a34a, ring(0.15, 0.028, at(0, 0.01, -0.04), [0.15, 0, 0]))];
    case 'caramelo_chef':
      return [
        H(0xfafafa, tube(0.11, 0.11, 0.14, at(0, 0, 0.07))),
        H(0xffffff, ball(0.09, at(0.06, 0, 0.18))),
        H(0xffffff, ball(0.09, at(-0.06, 0, 0.18))),
        H(0xffffff, ball(0.1, at(0, -0.02, 0.21))),
      ];
    case 'caramelo_mago':
      return [
        H(0x4c1d95, tube(0.26, 0.26, 0.025, at(0, 0, 0.01), 22)),
        H(0x6d28d9, shape(new THREE.ConeGeometry(0.15, 0.42, 16), at(0, 0.03, 0.22), [1, 1, 1], [Math.PI / 2 - 0.18, 0, 0])),
        H(0xfbbf24, tube(0.135, 0.15, 0.045, at(0, 0, 0.05))),
        H(0xfde047, starGeo(at(0.045, -0.07, 0.18))),
        H(0xfde047, starGeo(at(-0.028, -0.02, 0.28))),
      ];
    case 'caramelo_ninja':
      return [
        H(0xdc2626, ring(0.15, 0.033, at(0, 0, -0.06), [0.22, 0, 0])),
        H(0xdc2626, boxg([0.05, 0.22, 0.025], at(0.07, 0.23, -0.07), [-0.3, 0, -0.2])),
        H(0xdc2626, boxg([0.05, 0.19, 0.025], at(0.01, 0.22, -0.11), [-0.55, 0, 0.15])),
      ];
    default:
      return [];
  }
}

/* ------------------------------- Montagem ------------------------------- */

let basePromise: Promise<THREE.Group> | null = null;
function loadBase(): Promise<THREE.Group> {
  if (!basePromise) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    basePromise = loader
      .loadAsync(BASE_URL)
      .then((g) => g.scene)
      .catch((err) => {
        basePromise = null;
        throw err;
      });
  }
  return basePromise;
}

/** Os chifres são peças soltas da malha, localizadas acima da cabeça. */
function hornVertices(geo: THREE.BufferGeometry, index: THREE.BufferAttribute): Set<number> {
  const p = geo.attributes.position;
  const ids = new Map<string, number>();
  const weld = (i: number) => {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let id = ids.get(k);
    if (id === undefined) ids.set(k, (id = i));
    return id;
  };
  const parent = Array.from({ length: p.count }, (_, i) => i);
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  for (let t = 0; t < index.count; t += 3) {
    const a = find(weld(index.getX(t)));
    parent[find(weld(index.getX(t + 1)))] = a;
    parent[find(weld(index.getX(t + 2)))] = a;
  }
  const minZ = new Map<number, number>();
  for (let i = 0; i < p.count; i++) {
    const root = find(weld(i));
    minZ.set(root, Math.min(minZ.get(root) ?? 9, p.getZ(i)));
  }
  const out = new Set<number>();
  for (let i = 0; i < p.count; i++) if (minZ.get(find(weld(i)))! > 0.6) out.add(i);
  return out;
}

/** Perfil [y, altura do dorso, meia-largura] que fecha a cavidade onde ficavam as asas. */
const SADDLE: Array<[number, number, number]> = [
  [-0.5, 0.4, 0.07], [-0.4, 0.33, 0.105], [-0.3, 0.25, 0.15], [-0.2, 0.2, 0.175],
  [-0.08, 0.172, 0.175], [0.03, 0.155, 0.15], [0.12, 0.11, 0.09],
];
function saddleTop(y: number): number {
  for (let i = 1; i < SADDLE.length; i++) {
    if (y <= SADDLE[i][0]) {
      const t = (y - SADDLE[i - 1][0]) / (SADDLE[i][0] - SADDLE[i - 1][0]);
      return THREE.MathUtils.lerp(SADDLE[i - 1][1], SADDLE[i][1], THREE.MathUtils.clamp(t, 0, 1));
    }
  }
  return SADDLE[SADDLE.length - 1][1];
}

/**
 * Acrescenta a malha de pelagem que cobre o dorso, com os mesmos pesos de osso do corpo.
 * Os UVs ficam na metade inferior de um atlas com o dobro da altura.
 */
function addSaddle(body: THREE.BufferGeometry): THREE.BufferGeometry {
  const SEG = 14;
  const pos = body.attributes.position;
  const base = pos.count;
  const extra: number[][] = [];
  const nearest: number[] = [];
  const uvs: number[][] = [];
  const index = Array.from(body.index!.array as ArrayLike<number>);
  SADDLE.forEach(([y, top, half], r) => {
    for (let s = 0; s <= SEG; s++) {
      const a = (s / SEG - 0.5) * 3.7;
      const p = [Math.sin(a) * half, y, top - 0.17 * (1 - Math.cos(a))];
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < base; i += 2) {
        const d = (pos.getX(i) - p[0]) ** 2 + (pos.getY(i) - p[1]) ** 2 + (pos.getZ(i) - p[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      extra.push(p);
      nearest.push(best);
      uvs.push([0.02 + (s / SEG) * 0.96, 0.52 + (r / (SADDLE.length - 1)) * 0.46]);
      if (r > 0 && s > 0) {
        const c = base + r * (SEG + 1) + s;
        const u = c - (SEG + 1);
        index.push(u - 1, c - 1, u, u, c - 1, c);
      }
    }
  });
  const out = new THREE.BufferGeometry();
  const total = base + extra.length;
  for (const [name, attr] of Object.entries(body.attributes)) {
    const size = attr.itemSize;
    const data = name === 'skinIndex' ? new Uint16Array(total * size) : new Float32Array(total * size);
    for (let i = 0; i < total; i++) {
      const src = i < base ? i : nearest[i - base];
      for (let k = 0; k < size; k++) data[i * size + k] = attr.getComponent(src, k);
      if (name === 'uv') {
        if (i < base) data[i * size + 1] *= 0.5;
        else data.set(uvs[i - base], i * size);
      }
      if (i >= base && name === 'position') data.set(extra[i - base], i * size);
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  out.setIndex(index);
  out.computeVertexNormals();
  // mantém as normais originais do corpo (sem emendas visíveis)
  const normal = body.attributes.normal;
  for (let i = 0; i < base; i++) out.attributes.normal.setXYZ(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  return out;
}

/** Geometria do cão sem asas e sem chifres, em float (sem quantização). */
function cleanDogGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(src.attributes)) {
    if (name === 'position' || name === 'normal' || name === 'uv') {
      const out = new Float32Array(attr.count * attr.itemSize);
      for (let i = 0; i < attr.count; i++) {
        out[i * attr.itemSize] = attr.getX(i);
        out[i * attr.itemSize + 1] = attr.getY(i);
        if (attr.itemSize > 2) out[i * attr.itemSize + 2] = attr.getZ(i);
      }
      geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
    } else {
      geo.setAttribute(name, attr);
    }
  }
  const p = geo.attributes.position;
  const extra = (i: number) => {
    const x = Math.abs(p.getX(i));
    const y = p.getY(i);
    const z = p.getZ(i);
    const wing = y > -0.45 && ((x > 0.27 && z > 0.14) || (y > -0.3 && z > 0.45));
    return wing || horns.has(i);
  };
  const index: number[] = [];
  const srcIndex = src.index!;
  const horns = hornVertices(geo, srcIndex);
  for (let t = 0; t < srcIndex.count; t += 3) {
    const a = srcIndex.getX(t);
    const b = srcIndex.getX(t + 1);
    const c = srcIndex.getX(t + 2);
    if (extra(a) || extra(b) || extra(c)) continue;
    index.push(a, b, c);
  }
  geo.setIndex(index);
  // as raízes das asas são achatadas sobre o dorso (sem abrir buracos)
  const flattened = new Set<number>();
  const compactSource = [...index];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    if (y <= -0.36 || y >= 0.25 || Math.abs(x) > 0.3) continue;
    const surface = saddleTop(y) + 0.012 - x * x * 2.2;
    if (p.getZ(i) > surface) {
      p.setZ(i, surface + (p.getZ(i) - surface) * 0.04);
      geo.attributes.normal.setXYZ(i, x * 2, 0, 1);
      flattened.add(i);
    }
  }
  // triângulos achatados passam a olhar para cima (senão ficam escuros)
  for (let t = 0; t < compactSource.length; t += 3) {
    const [a, b, c] = [compactSource[t], compactSource[t + 1], compactSource[t + 2]];
    if (!flattened.has(a) && !flattened.has(b) && !flattened.has(c)) continue;
    const up =
      (p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) - (p.getY(b) - p.getY(a)) * (p.getX(c) - p.getX(a));
    if (up < 0) {
      compactSource[t + 1] = c;
      compactSource[t + 2] = b;
    }
  }
  index.splice(0, index.length, ...compactSource);
  geo.setIndex(index);
  // caixa apenas com os vértices realmente usados (define a escala do cão)
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const i of index) box.expandByPoint(v.fromBufferAttribute(p, i));
  // compacta: remove vértices órfãos para não inflar Box3.setFromObject
  const remap = new Map<number, number>();
  const order: number[] = [];
  const compactIndex = index.map((i) => {
    let n = remap.get(i);
    if (n === undefined) {
      n = order.length;
      remap.set(i, n);
      order.push(i);
    }
    return n;
  });
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const isSkin = name === 'skinIndex';
    const data = isSkin ? new Uint16Array(order.length * attr.itemSize) : new Float32Array(order.length * attr.itemSize);
    order.forEach((from, to) => {
      for (let k = 0; k < attr.itemSize; k++) data[to * attr.itemSize + k] = attr.getComponent(from, k);
    });
    out.setAttribute(name, new THREE.BufferAttribute(data, attr.itemSize));
  }
  out.setIndex(compactIndex);
  out.boundingBox = box;
  out.computeBoundingSphere();

  const full = addSaddle(out);
  full.boundingBox = box;
  full.computeBoundingSphere();

  return full;
}

/** Remove da casca de contorno a nuca, onde os tufos finos viravam manchas pretas. */
export function trimFallbackOutline(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = geo.clone();
  const p = out.attributes.position;
  const index = out.index;
  const count = index ? index.count : p.count;
  const keep: number[] = [];
  for (let t = 0; t < count; t += 3) {
    const tri = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
    const y = tri.reduce((sum, i) => sum + p.getY(i), 0) / 3;
    const z = tri.reduce((sum, i) => sum + p.getZ(i), 0) / 3;
    const x = tri.reduce((sum, i) => sum + Math.abs(p.getX(i)), 0) / 3;
    if (!(y > -0.56 && y < 0.16 && z > 0.06 && x < 0.17)) keep.push(...tri);
  }
  out.setIndex(keep);
  return out;
}

export async function buildFallbackCarameloScene(id: string): Promise<THREE.Group> {
  const base = await loadBase();
  const scene = SkeletonUtils.clone(base) as THREE.Group;
  scene.userData.fallbackCaramelo = true;
  scene.updateMatrixWorld(true);

  let dog: THREE.SkinnedMesh | null = null;
  scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) dog = o as THREE.SkinnedMesh;
  });
  if (!dog) throw new Error('Modelo base do Caramelo sem SkinnedMesh');
  const mesh = dog as THREE.SkinnedMesh;

  const srcMat = mesh.material as THREE.MeshStandardMaterial;
  const geo = cleanDogGeometry(mesh.geometry);
  mesh.geometry = geo;
  mesh.name = `Mesh_${id}`;
  const mat = srcMat.clone();
  if (srcMat.map) mat.map = paintTexture(srcMat.map, geo, OUTFITS[id] ?? OUTFITS.caramelo_default);
  mat.color.set(0xffffff);
  mesh.material = mat;

  // Matriz geometria -> mundo na pose de bind, para posicionar os acessórios
  const skel = mesh.skeleton;
  const toWorld = new THREE.Matrix4()
    .multiply(mesh.matrixWorld)
    .multiply(mesh.bindMatrixInverse)
    .multiply(skel.bones[0].matrixWorld)
    .multiply(skel.boneInverses[0])
    .multiply(mesh.bindMatrix);

  attachAccessories(scene, id, toWorld);
  return scene;
}

export function attachAccessories(scene: THREE.Group, id: string, toWorld: THREE.Matrix4) {
  const groups = new Map<string, Piece[]>();
  for (const piece of accessories(id)) {
    const key = `${piece.bone}:${piece.color}`;
    const list = groups.get(key) ?? [];
    list.push(piece);
    groups.set(key, list);
  }
  for (const [key, list] of groups) {
    const bone = scene.getObjectByName(list[0].bone);
    if (!bone) continue;
    const merged = mergeGeometries(list.map((p) => p.geo), false);
    if (!merged) continue;
    merged.applyMatrix4(toWorld);
    merged.applyMatrix4(bone.matrixWorld.clone().invert());
    const piece = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: list[0].color }));
    piece.name = `acc_${key}`;
    bone.add(piece);
  }
  scene.updateMatrixWorld(true);
  return scene;
}
