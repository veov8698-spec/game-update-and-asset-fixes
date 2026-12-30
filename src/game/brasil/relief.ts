import * as THREE from 'three';
import { worldCurveUniforms } from '../builders';
import { getBrasilToonGradientMap, mulberry32 } from './gfx';
import type { BrasilMapConfig, BrasilMapId } from './maps';

export type VistaRegion = BrasilMapId | 'praia' | 'favela';

interface Landscape {
  foot: number;
  slope: number;
  crest: number;
  rock: number;
  mistTint: number;
  heights: [number, number, number, number];
  frequency: number;
  mistOpacity: number;
  rockiness: number;
}

const LANDSCAPES: Record<VistaRegion, Landscape> = {
  favela: {
    foot: 0x0d2b22,
    slope: 0x1a4c32,
    crest: 0x4c8840,
    rock: 0x3f3d47,
    mistTint: 0xcbe2f5,
    heights: [18, 42, 70, 94],
    frequency: 7,
    mistOpacity: 0.34,
    rockiness: 0.62,
  },
  praia: {
    foot: 0x153447,
    slope: 0x225a4d,
    crest: 0x5c9c56,
    rock: 0x4a4954,
    mistTint: 0xc5e4f8,
    heights: [12, 30, 56, 78],
    frequency: 6,
    mistOpacity: 0.30,
    rockiness: 0.50,
  },
  amazonia: {
    foot: 0x092427,
    slope: 0x104d37,
    crest: 0x3c7d36,
    rock: 0x2d3a34,
    mistTint: 0x9bd6b8,
    heights: [17, 36, 58, 78],
    frequency: 12,
    mistOpacity: 0.44,
    rockiness: 0.28,
  },
  pantanal: {
    foot: 0x133c42,
    slope: 0x295e3a,
    crest: 0x6f9940,
    rock: 0x47453c,
    mistTint: 0xc8ece0,
    heights: [8, 18, 32, 46],
    frequency: 7,
    mistOpacity: 0.38,
    rockiness: 0.24,
  },
  sertao: {
    foot: 0x4b1d20,
    slope: 0x8f3e26,
    crest: 0xd9873e,
    rock: 0x5c2b1e,
    mistTint: 0xf4a868,
    heights: [14, 34, 58, 82],
    frequency: 8,
    mistOpacity: 0.28,
    rockiness: 0.72,
  },
  cerrado: {
    foot: 0x431c28,
    slope: 0x8a4228,
    crest: 0x7a8e36,
    rock: 0x5e2f20,
    mistTint: 0xe6e0c2,
    heights: [16, 36, 62, 84],
    frequency: 6,
    mistOpacity: 0.30,
    rockiness: 0.74,
  },
  minas: {
    foot: 0x102e38,
    slope: 0x285636,
    crest: 0x6b883d,
    rock: 0x3b3f4c,
    mistTint: 0xd2e4d8,
    heights: [20, 42, 68, 94],
    frequency: 9,
    mistOpacity: 0.40,
    rockiness: 0.52,
  },
  floripa: {
    foot: 0x0d2f42,
    slope: 0x1c5442,
    crest: 0x528f4d,
    rock: 0x3f4652,
    mistTint: 0xc7e8f8,
    heights: [14, 34, 58, 82],
    frequency: 8,
    mistOpacity: 0.34,
    rockiness: 0.46,
  },
  lencois: {
    foot: 0x2f7f96,
    slope: 0xebd09a,
    crest: 0xfff8e2,
    rock: 0xc2a878,
    mistTint: 0xdbf0fa,
    heights: [12, 26, 44, 62],
    frequency: 10,
    mistOpacity: 0.26,
    rockiness: 0.16,
  },
  pampa: {
    foot: 0x274030,
    slope: 0x537432,
    crest: 0xb8a346,
    rock: 0x4b4842,
    mistTint: 0xf2c898,
    heights: [10, 22, 36, 52],
    frequency: 5,
    mistOpacity: 0.30,
    rockiness: 0.30,
  },
};

const { sin, cos, PI, abs, max } = Math;
const { smoothstep, lerp } = THREE.MathUtils;

// Perfis de seção transversal [fraçãoAltura, avançoHorizontal] por família geomorfológica e LOD
const FOOTHILL_ROWS_HD: ReadonlyArray<readonly [number, number]> = [
  [0, -0.18], [0.20, 0.08], [0.48, 0.36], [0.76, 0.65], [0.93, 0.86], [1, 1],
];
const FOOTHILL_ROWS_ECO: ReadonlyArray<readonly [number, number]> = [
  [0, -0.16], [0.28, 0.14], [0.64, 0.52], [0.90, 0.82], [1, 1],
];
const SERRA_ROWS_HD: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.19, 0.22], [0.42, 0.44], [0.66, 0.63], [0.85, 0.78], [0.96, 0.90], [1, 1],
];
const SERRA_ROWS_ECO: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.24, 0.26], [0.52, 0.52], [0.79, 0.74], [0.94, 0.89], [1, 1],
];
const CLIFF_ROWS_HD: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.28, 0.48], [0.43, 0.71], [0.81, 0.79], [0.90, 0.77], [0.96, 0.84], [1, 1],
];
const CLIFF_ROWS_ECO: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.30, 0.52], [0.52, 0.74], [0.84, 0.79], [0.95, 0.85], [1, 1],
];
const GRANITE_ROWS_HD: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.22, 0.26], [0.48, 0.52], [0.74, 0.66], [0.89, 0.73], [0.97, 0.85], [1, 1],
];
const DUNE_ROWS_HD: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.18, 0.29], [0.44, 0.52], [0.70, 0.70], [0.88, 0.84], [0.97, 0.94], [1, 1],
];
const DUNE_ROWS_ECO: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.22, 0.32], [0.56, 0.60], [0.84, 0.80], [0.96, 0.93], [1, 1],
];
const CREST_ROWS_HD: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.30, 0.32], [0.62, 0.62], [0.88, 0.85], [1, 1],
];
const CREST_ROWS_ECO: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0.38, 0.40], [0.76, 0.75], [1, 1],
];

function isVistaRegion(id: string): id is VistaRegion {
  return Object.prototype.hasOwnProperty.call(LANDSCAPES, id);
}

function resolveVistaArgs(
  cfg: BrasilMapConfig | null,
  compactOrMapId?: boolean | string,
  compactFlag?: boolean,
): { id: VistaRegion; compact: boolean; seed: number; fogHex: number } {
  const explicitMap = typeof compactOrMapId === 'string' ? compactOrMapId : undefined;
  const compact = typeof compactOrMapId === 'boolean' ? compactOrMapId : Boolean(compactFlag);
  const candidate = explicitMap ?? cfg?.id ?? 'praia';
  const id: VistaRegion = isVistaRegion(candidate) ? candidate : 'praia';
  const defaultSeed = id === 'favela' ? 3103 : id === 'praia' ? 2024 : 2202;
  const fogHex = cfg?.fogColor ?? LANDSCAPES[id].mistTint;
  return { id, compact, seed: cfg?.seed ?? defaultSeed, fogHex };
}

/**
 * Silhueta geomorfológica exclusiva por bioma e por camada (0..3).
 * Cada bioma possui assinatura matemática própria (jamais a mesma montanha repetida!).
 */
function profile(id: VistaRegion, a: number, layer: number, phase: number): number {
  const pitch = LANDSCAPES[id].frequency + Math.round(layer * 1.35);
  const wave = sin(pitch * a + phase);
  const ripple = sin((pitch * 2 + 1) * a - phase) * 0.16 + cos((19 + layer * 4) * a + phase) * 0.075;
  const envelope = 0.54 + 0.32 * wave + ripple;

  if (id === 'favela') {
    // Serra Carioca / Maciço da Tijuca: Dois Irmãos assimétricos, agulha granítica Corcovado e bloco Pedra da Gávea
    const twinA = Math.pow(max(0, cos(2.5 * a - 0.42 + layer * 0.31)), 3.2);
    const twinB = 0.82 * Math.pow(max(0, cos(2.5 * a - 0.74 + layer * 0.31)), 3.6);
    const corcovadoNeedle = layer >= 1 ? 0.52 * Math.pow(max(0, cos(3.0 * a + 0.55 - phase * 0.25)), 5.0) : 0;
    const gaveaBlock = layer >= 2 ? 0.34 * smoothstep(sin(2.0 * a - 1.15 + phase * 0.3), 0.38, 0.72) : 0;
    const forestShoulders = 0.32 + 0.24 * sin(5 * a + phase) + 0.12 * cos(11 * a - phase);
    return 0.16 + forestShoulders + 0.46 * max(twinA, twinB) + corcovadoNeedle + gaveaBlock + 0.07 * ripple;
  }

  if (id === 'cerrado' || id === 'sertao') {
    // Chapadas tabulares com cânions no Cerrado; Inselbergs monolíticos + serras secas em degraus no Sertão
    const gap = layer === 0 ? -0.78 : layer === 1 ? 0.08 : layer === 2 ? 0.54 : 1.12;
    const channel = abs(sin((5 + layer) * a + gap + 0.19 * cos(11 * a + phase)));
    const edge = smoothstep(channel, 0.19, id === 'cerrado' ? 0.52 : 0.78);
    const buttress = smoothstep(channel, 0.12, 0.75) * smoothstep(sin(27 * a - phase), -0.36, 0.36);
    const shelf = 0.44 + 0.17 * sin(3 * a + phase) + 0.36 * smoothstep(wave, -0.3, 0.35);
    const inselberg = id === 'sertao'
      ? 0.42 * Math.pow(max(0, sin((7 + layer * 2) * a + phase * 1.3)), 4.0)
      : 0.24 * smoothstep(sin(17 * a + phase), 0.44, 0.94);
    return 0.12 + edge * shelf * 0.82 + 0.15 * ripple + (1 - edge) * inselberg + buttress * 0.105;
  }

  if (id === 'lencois') {
    // Cadeias de dunas barcanas varridas pelo vento com cristas assimétricas afiadas e baixadas de lagoa
    const barchan = Math.pow(0.5 + 0.5 * sin(pitch * a + phase + 0.50 * cos(pitch * a + phase)), 1.45);
    const secondary = 0.16 * sin((2 * pitch + 1) * a + phase * 1.7) + 0.08 * cos(4 * a - phase);
    return max(0.07, 0.24 + 0.61 * barchan + secondary);
  }

  if (id === 'praia' || id === 'floripa') {
    // Costões litorâneos abrindo vista para o oceano (+X) com promontórios e morros graníticos costeiros
    const dome = id === 'praia'
      ? 0.36 * Math.pow(max(0, cos(3.5 * a + 0.48 + layer * 0.25)), 4.2)
      : 0.22 * sin(9 * a - phase);
    const headland = smoothstep(envelope + dome * 0.5, 0.19, 0.99);
    const ocean = smoothstep(sin(a), 0.10, 0.50);
    const oceanCut = layer === 3 ? 0.52 : layer === 2 ? 0.68 : 0.97;
    return (0.12 + 0.88 * headland + dome * 0.32) * (1 - ocean * oceanCut);
  }

  if (id === 'pantanal') {
    // Planície alagada com morrarias residuais isoladas (Urucum / Bodoquena) emergindo da bruma
    const plain = 0.24 + 0.12 * sin(4 * a + phase);
    const morraria = 0.64 * Math.pow(max(0, sin((4 + layer) * a - phase * 0.8)), 2.8);
    const plateauCap = Math.min(0.76, plain + morraria) + 0.07 * sin(13 * a + phase);
    return max(0.14, plateauCap);
  }

  if (id === 'pampa') {
    // Coxilhas gaúchas suaves e longas com ocasionais cuestas basálticas no horizonte distante
    const coxilha = 0.50 + 0.30 * sin(pitch * a + phase) + 0.11 * sin(8 * a - phase);
    const cuesta = layer >= 2 ? 0.16 * smoothstep(sin(4 * a + phase * 0.6), 0.35, 0.78) : 0;
    return coxilha + cuesta;
  }

  if (id === 'minas') {
    // Mar de Morros ("meia-laranja") nos planos 0-1 + cristas ferruginosas escarpadas (Espinhaço/Itacolomi) nos planos 2-3
    const massif = a + 0.086 * sin(5 * a + phase) + 0.025 * sin(11 * a - phase);
    const meiaLaranja = 0.40 + 0.22 * sin(pitch * massif + phase) + 0.13 * cos(4 * a + phase);
    const crags = layer >= 2
      ? 0.32 * Math.pow(abs(sin((pitch + 2) * massif - phase)), 1.65) + 0.36 * ripple
      : 0.16 * ripple;
    return meiaLaranja + crags;
  }

  // Amazônia: mar de copas densas nos planos próximos + serras úmidas e tepuis tabulares na fronteira distante
  const canopyBillows = 0.52 + 0.22 * wave + 0.09 * abs(sin(31 * a + phase)) + 0.05 * sin(53 * a);
  const tepui = layer >= 2 ? 0.26 * smoothstep(sin((3 + layer) * a - phase * 0.7), 0.42, 0.68) : 0;
  return canopyBillows + ripple * 0.55 + tepui;
}

function pickRowsForLayer(id: VistaRegion, layer: number, compact: boolean): ReadonlyArray<readonly [number, number]> {
  if (layer === 0) return compact ? FOOTHILL_ROWS_ECO : FOOTHILL_ROWS_HD;
  if (layer === 3) return compact ? CREST_ROWS_ECO : CREST_ROWS_HD;
  if (id === 'cerrado' || id === 'sertao') return compact ? CLIFF_ROWS_ECO : CLIFF_ROWS_HD;
  if (id === 'lencois') return compact ? DUNE_ROWS_ECO : DUNE_ROWS_HD;
  if (!compact && (id === 'favela' || id === 'praia' || id === 'minas')) return GRANITE_ROWS_HD;
  return compact ? SERRA_ROWS_ECO : SERRA_ROWS_HD;
}

/**
 * Constrói faixa volumétrica 3D de neblina atmosférica nos vales entre as camadas de montanha
 * (anéis ondulados leves com FBM procedural em shader, ZERO imagem 2D esticada!).
 */
function buildValleyMistMesh(
  id: VistaRegion,
  style: Landscape,
  fogHex: number,
  compact: boolean,
  travel: { value: THREE.Vector2 },
): { mistMesh: THREE.Mesh; mistGeo: THREE.BufferGeometry; mistMat: THREE.ShaderMaterial } {
  const segs = compact ? 44 : 76;
  const bands: ReadonlyArray<readonly [number, number, number, number]> = [
    // [radius, yBot, yTop, parallax]
    [126, -5.5, 13.5, 0.84],
    [186, -4.5, 22.0, 0.50],
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  const depths: number[] = [];
  const indices: number[] = [];

  for (let b = 0; b < bands.length; b++) {
    const [rad, yBot, yTop, depth] = bands[b];
    const base = positions.length / 3;
    const oceanOpen = id === 'praia' || id === 'floripa';
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = u * PI * 2;
      const waveR = rad + 6 * sin(4 * a + b * 1.7) + 3.5 * cos(9 * a - b);
      const oceanDip = oceanOpen ? 1 - 0.55 * smoothstep(sin(a), 0.14, 0.54) : 1;
      const crestY = lerp(yBot + 3.0, yTop, (0.76 + 0.24 * sin(6 * a + b * 2.1)) * oceanDip);
      const px = sin(a) * waveR;
      const pz = -cos(a) * waveR;

      positions.push(px, yBot, pz, px, crestY, pz);
      uvs.push(u * 6.0, 0, u * 6.0, 1);
      depths.push(depth, depth);

      if (i < segs) {
        const i0 = base + i * 2;
        indices.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3);
      }
    }
  }

  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mistGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  mistGeo.setAttribute('reliefDepth', new THREE.Float32BufferAttribute(depths, 1));
  mistGeo.setIndex(indices);

  const baseTint = new THREE.Color(fogHex).lerp(new THREE.Color(style.mistTint), 0.45);
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uMistBase: { value: baseTint },
      uMistOpacity: { value: style.mistOpacity },
      uReliefTravel: travel,
      uTime: worldCurveUniforms.uPalmWindTime,
      uHorizonFogColor: worldCurveUniforms.uHorizonFogColor,
      uVistaNight: worldCurveUniforms.uNightDarknessMix,
      uVistaGold: worldCurveUniforms.uSunsetOrangeMix,
    },
    vertexShader: `
      attribute float reliefDepth;
      uniform vec2 uReliefTravel;
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        vUv = uv;
        vDepth = reliefDepth;
        vec3 transformed = position;
        transformed.xz += uReliefTravel * reliefDepth;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uMistBase;
      uniform vec3 uHorizonFogColor;
      uniform float uMistOpacity;
      uniform float uTime;
      uniform float uVistaNight;
      uniform float uVistaGold;
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        float drift = uTime * 0.035;
        float w1 = 0.5 + 0.5 * sin(vUv.x * 6.28318 + drift * 2.1 + vUv.y * 2.2);
        float w2 = 0.5 + 0.5 * cos(vUv.x * 12.5663 - drift * 1.4 + sin(vUv.y * 4.0 + drift));
        float wisps = mix(0.62, 1.0, w1 * 0.58 + w2 * 0.42);
        float verticalBell = smoothstep(0.0, 0.28, vUv.y) * (1.0 - smoothstep(0.34, 1.0, vUv.y));
        float layerScale = mix(0.74, 1.0, vDepth);
        float alpha = verticalBell * wisps * uMistOpacity * layerScale;

        vec3 col = mix(uMistBase, uHorizonFogColor, 0.62);
        col = mix(col, col * vec3(1.06, 0.72, 0.50), uVistaGold * 0.85);
        vec3 nightMist = col * vec3(0.20, 0.28, 0.52) + vec3(0.015, 0.025, 0.06);
        col = mix(col, nightMist, uVistaNight);
        alpha *= mix(1.0, 0.68, uVistaNight);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.62));
        #include <colorspace_fragment>
      }
    `,
  });
  mistMat.userData.skipColorGrade = true;

  const mistMesh = new THREE.Mesh(mistGeo, mistMat);
  mistMesh.name = 'NevoaVale_' + id;
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 1;
  mistMesh.userData.isValleyMist = true;
  return { mistMesh, mistGeo, mistMat };
}

export function buildRegionalVista(
  cfg: BrasilMapConfig | null,
  compactOrMapId?: boolean | string,
  compactFlag?: boolean,
) {
  const { id, compact, seed, fogHex } = resolveVistaArgs(cfg, compactOrMapId, compactFlag);
  const style = LANDSCAPES[id];
  const mesa = id === 'cerrado' || id === 'sertao';
  const sand = id === 'lencois';
  const granite = id === 'favela' || id === 'praia' || id === 'minas' || id === 'floripa';
  const random = mulberry32(seed);

  // Quatro camadas com mais amostras no campo de visão da corrida.
  const layerSegments: readonly [number, number, number, number] = compact
    ? [52, 56, 56, 48]
    : [96, 104, 104, 88];
  const viewAngle = (i: number, count: number) => {
    const a = (2 * PI * i) / count;
    return a - 0.63 * sin(a);
  };
  const layerRadii: readonly [number, number, number, number] = [106, 152, 204, 262];
  const layerRuns: readonly [number, number, number, number] = sand
    ? [26, 36, 40, 34]
    : [22, 30, 33, 28];
  const layerParallax: readonly [number, number, number, number] = [1.0, 0.72, 0.44, 0.18];

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const parallax: number[] = [];

  const foot = new THREE.Color(style.foot);
  const slope = new THREE.Color(style.slope);
  const crest = new THREE.Color(style.crest);
  const rock = new THREE.Color(style.rock);
  const rockDark = new THREE.Color(style.rock).multiplyScalar(0.46);
  const deepCrevice = new THREE.Color(style.foot).multiplyScalar(0.48);
  const shade = new THREE.Color(0x1f2d52);
  const mist = new THREE.Color(fogHex);
  const paint = new THREE.Color();

  for (let layer = 0; layer < 4; layer++) {
    const segCount = layerSegments[layer];
    const rows = pickRowsForLayer(id, layer, compact);
    const offset = positions.length / 3;
    const phase = random() * PI * 2;
    const height = style.heights[layer];
    const baseRadius = layerRadii[layer];
    const baseRun = layerRuns[layer];
    const pWeight = layerParallax[layer];
    const baseY = layer === 0 ? -7.5 : -7.0 - layer * 0.6;

    for (let i = 0; i < segCount; i++) {
      const angle = viewAngle(i, segCount);
      const nextAngle = viewAngle(i + 1, segCount);
      const x = sin(angle);
      // Corredor da pista abre vale natural nas camadas próximas e fecha sutilmente na cordilheira distante
      const valleyFloor = layer === 3 ? 0.76 : layer === 2 ? 0.66 : 0.56;
      const valley = smoothstep(abs(x), 0.02, layer === 0 ? 0.54 : 0.46);
      const rawProf = profile(id, angle, layer, phase);
      const nextProf = profile(id, nextAngle, layer, phase);
      const steepness = Math.min(1, abs(nextProf - rawProf) / (nextAngle - angle) * 0.19);
      const peak = height * rawProf * (lerp(valleyFloor, 1, valley));
      const radius =
        baseRadius +
        (layer === 0 ? 5.5 : 7.5) * sin((4 + layer) * angle + phase) +
        3.8 * cos((13 + layer * 2) * angle - phase);

      for (let row = 0; row < rows.length; row++) {
        const [t, run] = rows[row];
        const twist = (sand ? 0.105 : granite ? 0.036 : 0.026) * sin((4 + layer) * angle + phase) * (1 - t);
        const yaw = angle + twist;
        const ridge = sin(23 * angle - phase) + 0.52 * cos(47 * angle + phase);
        const reach = radius + run * baseRun + (mesa ? 3.25 : granite ? 2.2 : 0.8) * ridge * t;
        const y = lerp(baseY, peak, t);
        positions.push(sin(yaw) * reach, y, -cos(yaw) * reach);
        parallax.push(pWeight);

        const facing =
          sin((10 + layer) * angle + phase + run) +
          0.48 * sin(23 * angle - phase) +
          0.24 * sin(41 * angle + run * 1.4);
        const strataNoise = 0.5 + 0.5 * sin(t * 21.0 + 5.0 * sin(9 * angle + phase));

        // Base vegetada -> encosta -> crista iluminada
        paint.copy(foot).lerp(slope, smoothstep(t, 0.04, 0.70));
        if (mesa) {
          if (row === 2 || row === 4) paint.multiplyScalar(0.69);
          if (row >= rows.length - 2) paint.lerp(crest, id === 'cerrado' ? 0.16 : 0.48);
          if (row === rows.length - 1) paint.copy(crest);
        } else if (sand) {
          const lee = smoothstep((rawProf - nextProf) / (nextAngle - angle), 0.12, 1.98);
          paint.lerp(crest, smoothstep(t, 0.66, 0.95));
          paint.lerp(shade, lee * smoothstep(t, 0.06, 0.50) * (1 - smoothstep(t, 0.88, 1.0)) * 0.76);
        } else {
          paint.lerp(crest, smoothstep(t, 0.58, 1.0));
        }

        // Afloramentos rochosos estratificados e manchas escuras de ravinas nas escarpas
        if (!sand) {
          const rockBand =
            smoothstep(t, 0.18, 0.74) *
            (1 - 0.45 * smoothstep(t, 0.88, 1.0)) *
            smoothstep(steepness + 0.28 * facing, 0.14, 0.82) *
            style.rockiness;
          if (rockBand > 0.01) {
            paint.lerp(strataNoise > 0.48 ? rock : rockDark, Math.min(0.88, rockBand));
          }
          // Sombreamento escuro natural nos vales, fendas e planos intermediários (sem cor chapada!)
          const ravineDark = smoothstep(-facing, -0.35, 0.95) * (0.36 + 0.24 * (1 - t));
          paint.lerp(deepCrevice, Math.min(0.68, ravineDark));
          // Variação de tonalidade por camada de profundidade (cada serra com personalidade escura própria)
          const layerTone = layer === 0 ? 0.86 : layer === 1 ? 0.76 : layer === 2 ? 0.68 : 0.62;
          paint.multiplyScalar(layerTone + 0.16 * smoothstep(t, 0.52, 1.0));
        }

        paint.lerp(shade, smoothstep(-facing, -0.9, 1.2) * (sand ? 0.22 : 0.38));
        paint.multiplyScalar(
          mesa
            ? 0.86 + 0.18 * facing + 0.10 * cos(52 * angle)
            : 0.92 + 0.16 * facing + (granite ? 0.08 * strataNoise : 0.05 * strataNoise),
        );
        // Perspectiva aérea progressiva nas 4 camadas (fog detalhado continua no shader!)
        const hazeAmt = Math.min(0.58, 0.03 + 0.09 * layer + 0.14 * (1 - t));
        paint.lerp(mist, hazeAmt);
        colors.push(paint.r, paint.g, paint.b);

        if (row === 0) continue;
        const a0 = offset + i * rows.length + row;
        const b0 = offset + ((i + 1) % segCount) * rows.length + row;
        indices.push(a0 - 1, b0 - 1, a0, a0, b0 - 1, b0);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('reliefDepth', new THREE.Float32BufferAttribute(parallax, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const travel = { value: new THREE.Vector2() };
  const material = new THREE.MeshToonMaterial({
    vertexColors: true,
    gradientMap: getBrasilToonGradientMap(),
    side: THREE.DoubleSide,
    fog: false,
  });
  // Os veios, manchas escuras orgânicas e render fog atmosférico seguem a rocha local com a paralaxe.
  const rockDetail = mesa && !compact;
  material.customProgramCacheKey = () =>
    sand ? 'vista-dunas-v2' : rockDetail ? 'vista-rocha-v2' : 'vista-bioma-v2';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uReliefTravel = travel;
    shader.uniforms.uVistaNight = worldCurveUniforms.uNightDarknessMix;
    shader.uniforms.uVistaGold = worldCurveUniforms.uSunsetOrangeMix;
    shader.uniforms.uVistaFogColor = worldCurveUniforms.uHorizonFogColor;
    shader.uniforms.uVistaSunPos = worldCurveUniforms.uSunWorldPos;
    shader.vertexShader =
      'attribute float reliefDepth; uniform vec2 uReliefTravel;\nvarying vec3 vVistaPos;\nvarying vec3 vVistaWorld;\nvarying vec3 vVistaNormal;\nvarying float vVistaDepth;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vVistaPos = transformed;
        vVistaDepth = reliefDepth;
        vVistaNormal = normalize(normal);
        transformed.xz += uReliefTravel * reliefDepth;
        vVistaWorld = transformed;
      `,
      );
    shader.fragmentShader =
      'uniform float uVistaNight, uVistaGold;\nuniform vec3 uVistaFogColor;\nuniform vec3 uVistaSunPos;\nvarying vec3 vVistaPos;\nvarying vec3 vVistaWorld;\nvarying vec3 vVistaNormal;\nvarying float vVistaDepth;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        // Textura orgânica multi-escala (manchas escuras de rocha, fendas e vegetação — nunca cor opaca lisa!)
        float flank = dot(vVistaPos.xz, vec2(0.52, 0.28));
        float crossFlank = dot(vVistaPos.xz, vec2(-0.34, 0.49));
        float macroPatch = sin(flank * 0.085 + sin(crossFlank * 0.065) * 1.4) * cos(vVistaPos.y * 0.14 + crossFlank * 0.055);
        float microGrain = sin(flank * 0.36 + vVistaPos.y * 0.48) * 0.5 + cos(crossFlank * 0.52 - vVistaPos.y * 0.32) * 0.5;
        float ridgeShadow = smoothstep(-0.65, 0.72, macroPatch * 0.72 + microGrain * 0.28);
        vec3 sunDirV = normalize(uVistaSunPos + vec3(0.0, 22.0, 0.0));
        float slopeSun = clamp(dot(normalize(vVistaNormal), sunDirV) * 0.5 + 0.5, 0.0, 1.0);

        ${sand ? `
        // Dunas vivas: cristas iluminadas de areia branca e sombras frescas azuladas no lado oposto ao sol
        vec3 duneShade = vec3(0.58, 0.72, 0.84);
        outgoingLight *= mix(duneShade, vec3(1.06, 1.04, 0.99), smoothstep(0.18, 0.82, slopeSun * 0.72 + ridgeShadow * 0.28));
        ` : `
        // Montanhas escuras variadas: mistura rocha profunda, sombras de mata e facetas iluminadas
        vec3 darkSlate = outgoingLight * vec3(0.54, 0.59, 0.68);
        vec3 warmSlope = outgoingLight * vec3(1.08, 1.03, 0.95);
        outgoingLight = mix(darkSlate, warmSlope, clamp(ridgeShadow * 0.58 + slopeSun * 0.42, 0.0, 1.0));
        float strata = smoothstep(0.35, 0.92, sin(vVistaPos.y * 0.72 + sin(flank * 0.18) * 1.8));
        outgoingLight *= mix(vec3(0.76, 0.79, 0.85), vec3(1.02, 1.0, 0.98), strata);
        `}
        ${rockDetail ? `
        float bedding = vVistaPos.y * 1.15 + sin(flank * 0.27) + sin(flank * 0.91) * 0.36;
        float rockLine = smoothstep(0.45, 0.89, sin(bedding) + sin(bedding * 0.46) * 0.4);
        float cleft = smoothstep(0.6, 1.0, cos(flank + 0.12 * vVistaPos.y + 0.1 * sin(bedding)));
        outgoingLight *= vec3(1.0, 0.94, 0.90) - (0.12 * rockLine + 0.30 * cleft);
        ` : ''}

        // Render Fog atmosférico de alta qualidade: profundidade exponencial + névoa de altura nos vales + halo solar!
        float distLayer = 1.0 - vVistaDepth;
        float expDepthFog = 1.0 - exp(-distLayer * 1.38);
        float heightFog = exp(-max(0.0, vVistaPos.y + 4.5) * 0.068) * (0.44 + 0.26 * distLayer);
        float totalFog = clamp(expDepthFog * 0.52 + heightFog * 0.54, 0.0, 0.78);
        vec3 viewDirV = normalize(vVistaWorld);
        float sunScatter = pow(max(0.0, dot(viewDirV, sunDirV)), 4.0) * (0.28 + 0.35 * uVistaGold);
        vec3 atmFogCol = mix(uVistaFogColor, uVistaFogColor * vec3(1.14, 0.86, 0.64), sunScatter);
        outgoingLight = mix(outgoingLight, atmFogCol, totalFog);

        outgoingLight *= mix(vec3(1.0), vec3(1.04, 0.66, 0.48), uVistaGold);
        vec3 moon = outgoingLight * vec3(0.16, 0.23, 0.50) + vec3(0.014, 0.023, 0.061);
        outgoingLight = mix(outgoingLight, moon, uVistaNight);
        #include <opaque_fragment>
      `,
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Relevo_' + id;
  mesh.frustumCulled = false;

  const { mistMesh, mistGeo, mistMat } = buildValleyMistMesh(id, style, fogHex, compact, travel);
  mesh.add(mistMesh);

  return {
    mesh,
    mistMesh,
    update(distance: number, playerX: number) {
      travel.value.set(13 * sin(distance * 0.0036) - playerX * 0.55, 9 * sin(distance * 0.005));
      mesh.rotation.y = 0.14 * sin(distance * 0.0018);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mistGeo.dispose();
      mistMat.dispose();
    },
  };
}
