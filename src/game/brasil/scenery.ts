import { applyCartoonWater } from './water';
import * as THREE from 'three';
import { getBrasilMats, Batch, mulberry32, getBrasilToonGradientMap, buildFarGround, mixHex, shade, type Rng } from './gfx';
import type { BrasilMapConfig, BrasilMapId } from './maps';
import * as P from './props';
import { worldCurveUniforms, applyWorldCurvatureToMaterial } from '../builders';
import { hasLandmark, type RegionalLandmark } from './landmarks';
import { VergeShadows } from './contactShadows';
import { LOD0_MAX_DISTANCE, LOD1_MAX_DISTANCE, LOD2_MAX_DISTANCE, type LodVisibilityResult } from '../rules';

/**
 * AGENTE 2/3 — Compositores de cenário lateral por mapa (um "segmento ambiental" = slot de 15,6 m).
 * Contrato: grupo em coordenadas locais com z em [-7.8, 7.8]; x absoluto (lado esquerdo negativo).
 */

/** Resultado emprestado, consumido antes de avançar para o próximo trecho. */
export function sampleRegionalLod(out: LodVisibilityResult, z: number, maxAhead: number, behind: number) {
  const d = Math.max(0,-z);
  out.visible = z <= behind && d <= maxAhead;
  out.distanceAhead = d;
  out.lod = !out.visible ? 3 : d <= LOD0_MAX_DISTANCE ? 0 : d <= LOD1_MAX_DISTANCE ? 1 : d <= LOD2_MAX_DISTANCE ? 2 : 3;
  out.animateSubNodes = out.lod < 3;
  return out;
}

export const SLOT_LEN = 15.6;
export const SLOT_VARIANTS = 13;
const Z0 = -7.8, Z1 = 7.8;

interface TerrainOpts {
  hillAmp: number;
  continuousWater?: boolean;
  waterBands?: Array<[number, number]>;
  flatUntilX?: number;
  seaFromX?: number;
  sandy?: boolean;
}

interface TerrainModel {
  ph: number;
  ph2: number;
  opts: TerrainOpts;
}

function makeTerrainModel(cfg: BrasilMapConfig, s: 1 | -1, v: number, opts: TerrainOpts): TerrainModel {
  const r = mulberry32(cfg.seed + v * 7 + (s > 0 ? 1 : 2));
  return { ph: r() * 6, ph2: r() * 6, opts };
}

function evalTerrainHeight(tm: TerrainModel, lx: number, lz: number): { h: number; inWater: boolean } {
  const { ph, ph2, opts } = tm;
  if (opts.seaFromX !== undefined) {
    // Descida suave da faixa de areia (x=16.2, y=0.22) para abaixo do nível do mar (x>=seaFromX+1.5, y=-0.38)
    const t = THREE.MathUtils.smoothstep(lx, 16.2, opts.seaFromX + 1.4);
    return { h: THREE.MathUtils.lerp(0.22, -0.38, t), inWater: lx >= opts.seaFromX };
  }
  const taper = THREE.MathUtils.smoothstep(SLOT_LEN / 2 - Math.abs(lz), 0, 3);
  const flatStart = opts.flatUntilX ?? 16.2;
  const away = Math.min(1, Math.max(0, (lx - flatStart) / 38));
  const edgeFade = 1 - THREE.MathUtils.smoothstep(lx, 88, 110);
  let h =
    0.2 +
    edgeFade * opts.hillAmp * away * (Math.sin(lx * 0.09 + ph) * Math.cos(lz * 0.35 + ph2) * 0.5 + 0.5) * taper +
    edgeFade * opts.hillAmp * 0.35 * Math.sin(lx * 0.05 + ph2) * away * taper;
  let inWater = false;
  if (opts.waterBands) {
    for (const [w0, w1] of opts.waterBands) {
      if (lx > w0 && lx < w1) {
        h = -0.22;
        inWater = true;
        break;
      } else if (lx > w0 - 3.2 && lx < w1 + 3.2) {
        const dEdge = lx <= w0 ? (w0 - lx) / 3.2 : (lx - w1) / 3.2;
        h = Math.min(h, THREE.MathUtils.lerp(-0.18, Math.max(0.14, h), THREE.MathUtils.smoothstep(dEdge, 0, 1)));
      }
    }
  }
  // Lagoas locais fecham antes da próxima variante. O rio do Pantanal é contínuo.
  if (opts.waterBands && !opts.continuousWater) {
    h = THREE.MathUtils.lerp(.2,h,taper);
    if (taper < .5) inWater = false;
  }
  return { h, inWater };
}

type Ctx = {
  b: Batch;
  r: Rng;
  s: 1 | -1;
  v: number;
  cfg: BrasilMapConfig;
  groundY: (x: number, z: number) => number;
};
const zr = (r: Rng, pad = 0.6) => Z0 + pad + r() * (SLOT_LEN - pad * 2);
const xr = (c: Ctx, a: number, b2: number) => c.s * (a + c.r() * (b2 - a));

/** terreno lateral com colinas suaves (bordas em z coincidem entre slots => sem emendas) */
function buildTerrain(cfg: BrasilMapConfig, s: 1 | -1, tm: TerrainModel, compact = false): THREE.Mesh {
  const x0 = 16.2, x1 = 110;
  const nx = compact ? 14 : 24, nz = compact ? 4 : 6;
  const g = new THREE.PlaneGeometry(x1 - x0, SLOT_LEN + 0.04, nx, nz);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const { ph, opts } = tm;
  const c1 = new THREE.Color(cfg.ground), c2 = new THREE.Color(cfg.ground2), water = new THREE.Color(0x2fa0c8);
  const wet = new Float32Array(p.count), shore = new Float32Array(p.count);
  const c = new THREE.Color(), white = new THREE.Color(0xffffff), haze = new THREE.Color(cfg.horizon);
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i) + (x0 + x1) / 2; // 16.2..110
    const lz = p.getZ(i);
    const { h, inWater } = evalTerrainHeight(tm, lx, lz);
    const seam = THREE.MathUtils.smoothstep(SLOT_LEN/2 - Math.abs(lz),0,3);
    c.copy(c1).lerp(c2, .5 + .5 * Math.sin(lx*.2 + lz*.3 + ph) * seam);
    if (opts.sandy) c.lerp(white, .06 * (1 + seam*Math.sin(lx*.4 + ph)));
    if (inWater && opts.seaFromX === undefined) {
      c.copy(water).lerp(haze, .14 + .08 * Math.sin(lz) * seam);
      wet[i] = 1;
      // Vértices de água encostados na terra recebem espuma.
      const step = (x1 - x0) / nx;
      shore[i] = evalTerrainHeight(tm, lx - step, lz).inWater && evalTerrainHeight(tm, lx + step, lz).inWater ? 0.35 : 0.96;
    }
    p.setX(i, s * lx);
    p.setY(i, h);
    p.setZ(i, lz);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  if (s < 0) {
    // inverte winding quando espelha
    const idx = g.index!;
    for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, a); }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aWater', new THREE.BufferAttribute(wet, 1));
  g.setAttribute('aShore', new THREE.BufferAttribute(shore, 1));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, terrainMat());
  m.receiveShadow = true;
  return m;
}
let _terrainMat: THREE.Material | null = null;
function terrainMat() {
  if (!_terrainMat) { _terrainMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: getBrasilToonGradientMap() }); applyCartoonWater(_terrainMat); applyWorldCurvatureToMaterial(_terrainMat); }
  return _terrainMat;
}



/* ============================ COMPOSITORES ============================ */
// Materiais compartilhados entre segmentos, isolados dos outros biomas.
const forestPalette = new WeakMap<THREE.Material, THREE.Material>();
function forestMaterial(source: THREE.MeshToonMaterial) {
  const cached = forestPalette.get(source);
  if (cached) return cached;
  const mat = source.clone();
  mat.customProgramCacheKey = () => source.customProgramCacheKey() + '|floresta';
  mat.onBeforeCompile = function(shader, renderer) {
    source.onBeforeCompile.call(this, shader, renderer);
    shader.uniforms.forestDay = worldCurveUniforms.uSunActiveOpacity;
    shader.uniforms.forestSun = worldCurveUniforms.uSunWorldPos;
    shader.vertexShader = 'varying vec3 vGrove; varying float vForestFacing; uniform vec3 forestSun;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvGrove = position;\nvForestFacing = dot(normalize(mat3(modelMatrix) * objectNormal), normalize(forestSun));',
    );
    shader.fragmentShader = 'varying vec3 vGrove; varying float vForestFacing; uniform float forestDay;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', `
        // Dissolve the last few pixels into the mist before the slot is recycled.
        if (vCameraDepth > 94.) {
          float coverage = smoothstep(94., 117., vCameraDepth);
          float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711,.00584))));
          if (noise < coverage) discard;
        }
        // Luz filtrada em coordenadas locais (versão ALU-otimizada para mobile: facing pré-calculado no vertex shader!)
        vec2 qForest = vGrove.xz + vec2(-.82,1.23)*vGrove.y;
        float patches = .5 + .27*sin(qForest.x*1.7 + qForest.y*1.2)
          + .23*cos(dot(qForest,vec2(3.8,2.2)));
        float lit = smoothstep(.02,.85,vForestFacing) * smoothstep(.16,.84,patches);
        float ndv = 1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        float edge = ndv*ndv*ndv;
        float rim = edge*smoothstep(-.22,.55,vForestFacing)*smoothstep(.23,.77,patches);
        vec3 shade = outgoingLight*vec3(.23,.39,.55) + vec3(.003,.011,.019);
        vec3 sunlit = outgoingLight*vec3(1.22,.94,.58) + diffuseColor.rgb*vec3(.57,.23,.045);
        outgoingLight = mix(outgoingLight, mix(shade,sunlit,lit) +
          vec3(1.,.53,.12)*rim*.87, forestDay);
        #include <opaque_fragment>
      `);
  };
  forestPalette.set(source, mat);
  return mat;
}

// Use the very same vertex buffers for both distances. The far index keeps the
// full canopy and trunk silhouettes and skips tiny ground details.
function addForestLod(group: THREE.Group) {
  const {solid, leaf} = getBrasilMats();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), a = new THREE.Vector3();
  for (const mesh of [...group.children]) {
    if (!(mesh instanceof THREE.Mesh) || (mesh.material !== solid && mesh.material !== leaf)) continue;
    const geometry: THREE.BufferGeometry = mesh.geometry;
    const position = geometry.attributes.position;
    const index = geometry.index;
    const keep: number[] = [];
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const x = index ? index.getX(i) : i;
      const y = index ? index.getX(i + 1) : i + 1;
      const z = index ? index.getX(i + 2) : i + 2;
      a.fromBufferAttribute(position, x);
      ab.fromBufferAttribute(position, y).sub(a);
      ac.fromBufferAttribute(position, z).sub(a);
      const areaSq = ab.cross(ac).lengthSq();
      if (areaSq > (a.y > 3 ? 0.032 : 0.65)) keep.push(x, y, z);
    }
    mesh.userData.mergedLodBucket = 'lod1';
    if (!keep.length) continue;
    const far = new THREE.BufferGeometry();
    for (const [key, attribute] of Object.entries(geometry.attributes)) far.setAttribute(key, attribute);
    far.setIndex(keep);
    const canopy = new THREE.Mesh(far, mesh.material);
    canopy.userData.mergedLodBucket = 'farFacade';
    canopy.visible = false;
    group.add(canopy);
  }
}

function amazonia(c: Ctx) {
  const { b, r, s, v } = c;
  // Margem super volumosa e diversa: gramas densas, samambaias, orelha-de-elefante, helicônias, bromélias e arbustos (|x| >= 8.6!)
  for (let i = 0; i < (b.compact ? 2 : 7); i++) P.jungleGrassCluster(b, r, xr(c, 8.6, 15.6), zr(r), 0.95 + r() * 0.65);
  for (let i = 0; i < (b.compact ? 2 : 9); i++) P.fern(b, r, xr(c, 9.2, 16.0), zr(r), 1.0 + r() * 0.7);
  for (let i = 0; i < (b.compact ? 2 : 4); i++) P.elephantEar(b, r, xr(c, 9.6, 16.4), zr(r), 0.95 + r() * 0.6);
  for (let i = 0; i < (b.compact ? 1 : 4); i++) P.heliconiaCluster(b, r, xr(c, 9.2, 15.8), zr(r), 0.95 + r() * 0.55);
  for (let i = 0; i < (b.compact ? 1 : 4); i++) P.bromelia(b, r, xr(c, 8.9, 14.8), zr(r), 0.9 + r() * 0.55);
  for (let i = 0; i < (b.compact ? 2 : 5); i++) P.bush(b, r, xr(c, 9.8, 16.8), zr(r), 1.05 + r() * 0.85, P.GREENS, [0xff4a6a, 0xffc83a, 0xff8a2a][i % 3]);
  if (r() < 0.7) {
    const rx = xr(c, 9.8, 13.8), rz = zr(r);
    P.rock(b, r, rx, rz, 0.95, 0x5c6858);
    b.blob('leaf', 0x3b9a42, rx, 0.72, rz, 0.52, 0.34, 3);
  }

  // Clareiras assimétricas entre os arcos, preservando a vista do céu na corrida.
  const arch1 = P.canopyArch(b,r,s*(13.4+r()*2),-3.1+r(),s,v*2,1.04+r()*.18);
  const arch2 = !b.compact && (v+s)%3 === 0
    ? P.canopyArch(b,r,s*15.2,4.1,s,v*2+1,1.05)
    : null;

  // Macaco empoleirado EXATAMENTE no galho real da árvore (araras 3D animadas agora voam pelo dossel!)
  if (r() < 0.48) {
    P.monkeyOnBranch(b, r, arch1.perchX, arch1.perchY, arch1.perchZ, 1.27);
  }
  if (arch2 && r() < 0.35) {
    P.macaw(b, arch2.perchX, arch2.perchY, arch2.perchZ, 1.44, s > 0 ? -Math.PI / 2 : Math.PI / 2);
  }

  // Floresta densa média variada — copas médias/altas equilibradas com ipês floridos e buritis
  for (let i = 0; i < (b.compact ? 1 : 3); i++) {
    P.giantRainTree(b, r, xr(c, 19 + i * 7.5, 27 + i * 8), zr(r, 1.5), 0.92 + r() * 0.34, 0.95 + r() * 0.2);
  }
  if (v % 3 === 1) P.acaciaTree(b, r, xr(c, 18, 32), zr(r, 1.5), 0.85 + r() * 0.3, r() < 0.5 ? 0xf7c928 : 0xe85aa8);
  // Sub-bosque interno volumoso e palmeiras/buritis variados (bem dentro da mata, nunca invadindo a pista!)
  for (let i = 0; i < (b.compact ? 1 : 5); i++) P.jungleGrassCluster(b, r, xr(c, 17, 36), zr(r), 1.2 + r() * 0.8);
  for (let i = 0; i < (b.compact ? 1 : 5); i++) P.fern(b, r, xr(c, 18, 42), zr(r), 1.2 + r() * 0.9);
  for (let i = 0; i < (b.compact ? 0 : 3); i++) P.elephantEar(b, r, xr(c, 18, 34), zr(r), 1.2 + r() * 0.7);
  for (let i = 0; i < (b.compact ? 1 : 6); i++) P.bush(b, r, xr(c, 20, 54), zr(r), 1.45 + r() * 1.25, P.GREENS, r() < 0.45 ? 0xff3a5a : 0xffd02a);
  for (let i = 0; i < (b.compact ? 1 : 2); i++) P.palm(b, r, xr(c, 22, 56), zr(r), 7.5 + r() * 4.0, 1.05, 0x7a5c3c, 0x268838, 0.18);
  if (v % 2 === 0) P.buriti(b, r, xr(c, 24, 48), zr(r, 1.4), 0.85 + r() * 0.3);
  // Árvores de fundo extremo (x=46..80m): atrás da parede fechada de árvores da Amazônia -> puladas em compact para cortar ~35k tris!
  for (let i = 0; i < (b.compact ? 0 : 2); i++) P.giantRainTree(b, r, xr(c, 46 + i * 18, 60 + i * 20), zr(r, 2), 1.15 + r() * 0.35, 1.05);
  // Poças de água/lama escura sombreadas na margem (em compact funde em 'solid' economizando 1 draw call por slot!)
  if (r() < 0.65) b.disc(b.compact ? 'solid' : 'glass', 0x3b2c1a, s * (10.5 + r() * 3.0), 0.26, zr(r), 1.2 + r() * 0.8, 0.68, b.compact ? 10 : 16);
}

function sertao(c: Ctx) {
  const { b, r, s, v } = c;
  // Cenário sertanejo autêntico: mais casas de barro/taipa próximas à estrada, cercados de madeira e árvores frondosas fazendo sombra!
  for (let i = 0; i < 2; i++) {
    P.dryShrub(b, r, xr(c, 13, 34), zr(r), 0.85 + r() * 0.6, P.pickC(r, [0x9e6a32, 0xb87e3c, 0x7c5428]));
  }
  if (r() < 0.65) P.bromelia(b, r, xr(c, 11.2, 22), zr(r), 0.75 + r() * 0.35);
  if (r() < 0.55) P.bush(b, r, xr(c, 12.5, 28), zr(r), 0.72 + r() * 0.4, [0x6e8538, 0x86943c, 0x5c7230], r() < 0.45 ? 0xf5b82e : null);
  // Cactos espaçados em segundo plano sem poluir a pista
  if (r() < 0.46) P.mandacaru(b, r, xr(c, 18, 46), zr(r, 1.2), 0.85 + r() * 0.55);
  if (r() < 0.38) P.xiqueXique(b, r, xr(c, 15, 36), zr(r, 1.0), 0.8 + r() * 0.45);
  if (v % 3 === 1) P.mandacaru(b, r, xr(c, 46, 74), zr(r, 1.5), 1.15 + r() * 0.5);
  for (let i = 0; i < 2; i++) {
    P.rock(b, r, xr(c, 12, 42), zr(r), 0.8 + r() * 1.15, P.pickC(r, [0xb86e3e, 0xa25b32, 0xc87f48]));
  }
  // Cercados de madeira rústicos (mourões + 3 réguas) acompanhando a beira da estrada de barro
  if (v % 3 !== 1) {
    P.fenceRun(b, s * (9.5 + r() * 0.9), Z0, Z1, P.pickC(r, [0x7a5432, 0x8a623c, 0x6b4829]), 1.18, 3);
  }
  // Árvores frondosas (juazeiros / umbuzeiros / algarobas) próximas à margem projetando sombra na estrada!
  if (v % 2 === 0 || r() < 0.55) {
    P.acaciaTree(b, r, xr(c, 9.8, 13.4), zr(r, 1.8), 0.82 + r() * 0.24, P.pickC(r, [0x4f7d2f, 0x628b36, 0x76943a]));
  }
  if (v % 3 === 1 || r() < 0.45) {
    P.twistedCerradoTree(b, r, xr(c, 10.6, 15.8), zr(r, 1.6), 0.78 + r() * 0.28);
  }
  if (v % 2 === 0) P.rock(b, r, xr(c, 9.2, 12.2), zr(r), 0.9 + r() * 0.45, 0xcf8a55);
  P.grassTufts(b, r, xr(c, 7.8, 12.6), zr(r), 6, 0xd0a850, 0.55);
  // Casas de barro/taipa frequentes e próximas à estrada com cercado de madeira no quintal!
  if (v % 2 === 0 || v % 5 === 1) {
    const houseX = s * (15.4 + r() * 3.8);
    const houseZ = zr(r, 2.8);
    const houseS = 0.95 + r() * 0.22;
    P.taipaHouse(b, r, houseX, houseZ, houseS, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    // Cercado de madeira ligando a frente/lateral do terreno da casa de barro
    if (v % 3 === 1) {
      P.fenceRun(b, s * (11.2 + r() * 0.8), Z0, Z1, 0x76512e, 1.12, 3);
    }
    // Árvore de sombra ao lado da casa de barro (pátio sertanejo!)
    if (r() < 0.7) {
      P.acaciaTree(b, r, houseX + s * 4.5, houseZ + (r() < 0.5 ? 4.4 : -4.4), 0.88 + r() * 0.22, P.pickC(r, [0x588234, 0x6f9238]));
    }
  }
  // Segunda casinha de barro mais recuada formando pequeno povoado rural
  if (v % 4 === 2) {
    P.taipaHouse(b, r, s * (27 + r() * 6), zr(r, 3.0), 0.9 + r() * 0.22, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    P.fenceRun(b, s * 22.0, Z0, Z1, 0x86603b, 1.15, 2);
  }
  if (v % 4 === 1) P.waterTower(b, r, s * 32, zr(r, 3), 1);
  if (v % 3 === 0) P.utilityPole(b, s * 8.4, zr(r, 3));
  if (r() < 0.72) P.acaciaTree(b, r, xr(c, 24, 52), zr(r), 0.84 + r() * 0.42, P.pickC(r, [0x6a8636, 0x84983a, 0x56742e]));
  for (let i = 0; i < 2; i++) P.rock(b, r, xr(c, 44, 90), zr(r), 1.2 + r() * 1.4, 0xb06338);
}

function pantanal(c: Ctx) {
  const { b, r, s, v } = c;
  // Faixa alagada próxima (acima do acostamento y=0.22 => y=0.26, zero z-fighting!)
  const nearWaterX = s * (13.4 + r() * 1.4);
  const nearWaterZ = zr(r, 2.2);
  P.waterPatch(b, nearWaterX, nearWaterZ, 6.2 + r() * 2.4, 8.5 + r() * 2.5, 0x3aa8c8, 0.26);
  for (let i = 0; i < 6; i++) {
    P.lily(b, r, nearWaterX + (r() - 0.5) * 4.4, nearWaterZ + (r() - 0.5) * 6.0, 0.30);
  }
  // Lagoa externa contínua (terreno rebaixado em waterBands [[17, 56]] => h=-0.22, lâmina limpa em y=0.22!)
  const midWaterX = s * (32 + r() * 10);
  const midWaterZ = zr(r, 2.0);
  P.waterPatch(b, midWaterX, midWaterZ, 18 + r() * 8, 12 + r() * 2.5, 0x369ec2, 0.22);
  for (let i = 0; i < 5; i++) {
    P.lily(b, r, midWaterX + (r() - 0.5) * 11, midWaterZ + (r() - 0.5) * 8, 0.26);
  }
  for (let i = 0; i < 4; i++) P.cattail(b, r, xr(c, 9.2, 16.5), zr(r), 1.15 + r() * 0.75);
  for (let i = 0; i < 4; i++) P.grassTufts(b, r, xr(c, 8.2, 14.5), zr(r), 3, 0x7ac05a, 0.95);
  // Diversidade rica de plantas pantaneiras nas margens: samambaias, orelhas-de-elefante, bromélias e arbustos floridos
  for (let i = 0; i < 2; i++) P.fern(b, r, xr(c, 9.0, 15.2), zr(r), 0.95 + r() * 0.45);
  if (r() < 0.75) P.elephantEar(b, r, xr(c, 9.4, 14.8), zr(r), 0.95 + r() * 0.45);
  if (r() < 0.65) P.bromelia(b, r, xr(c, 9.2, 14.5), zr(r), 0.85 + r() * 0.35);
  for (let i = 0; i < 2; i++) {
    P.bush(b, r, xr(c, 9.8, 16.2), zr(r), 0.85 + r() * 0.45, [0x3b9a46, 0x4ca84e, 0x2f863c], r() < 0.55 ? P.pickC(r, [0xf6c828, 0xf06ab8, 0xffffff]) : null);
  }
  // Árvores pantaneiras de porte NATURAL (sem árvores gigantes tapando o horizonte!): buritis, palmeiras e ipês floridos!
  for (let i = 0; i < 2; i++) P.buriti(b, r, xr(c, 58, 76), zr(r), 0.78 + r() * 0.30);
  if (v % 2 === 0) P.palm(b, r, xr(c, 60, 80), zr(r), 5.6 + r() * 2.6, 0.95, 0xa08a62, 0x3fa044, 0.16);
  for (let i = 0; i < 2; i++) {
    const crownCol = i === 0 && v % 3 === 1 ? 0xe85aa8 : i === 0 && v % 3 === 2 ? 0xf5c828 : P.pickC(r, [0x3f9642, 0x52a84a, 0x2f843a]);
    P.acaciaTree(b, r, xr(c, 58, 84), zr(r), 0.78 + r() * 0.38, crownCol);
  }
  if (v % 3 === 0) P.twistedCerradoTree(b, r, xr(c, 60, 82), zr(r), 0.72 + r() * 0.28);
  for (let i = 0; i < 4; i++) P.grassTufts(b, r, xr(c, 58, 92), zr(r), 5, 0x8ac85a, 1.2);
  // Plano médio (|x| 11..18): ipês, palmeiras e buritis alternados dão profundidade sem tapar o horizonte
  if (v % 3 === 0) P.acaciaTree(b, r, xr(c, 13.5, 16.5), zr(r, 2), 0.86 + r() * 0.2, v % 2 ? 0xf5c828 : 0xf06ab8);
  if (v % 3 === 1) P.palm(b, r, xr(c, 11.4, 14), zr(r, 2), 5.4 + r() * 1.4, 0.95, 0xa9855a, 0x46b04a, 0.2);
  if (v % 4 === 2) P.buriti(b, r, xr(c, 14, 17), zr(r, 2), 0.72 + r() * 0.16);
  P.bush(b, r, xr(c, 9.4, 12.5), zr(r), 1.05 + r() * 0.4, [0x3fa648, 0x57b84c, 0x2f9040]);
  // Ilhotas firmes dentro da lagoa com palmeira/ipê de porte médio + arara ocasional pousada
  if (v % 2 === 0) {
    const ix = xr(c, 26, 46), iz = zr(r, 2.2);
    b.blob('solid', 0x6ab04a, ix, 0.18, iz, 3.0, 0.34, 3);
    P.fern(b, r, ix + s * 1.4, iz + 0.8, 0.85);
    const palmTop = P.palm(b, r, ix, iz, 5.4, 0.92, 0xa08a62, 0x3fa044, 0.16);
    if (r() < 0.55) {
      P.macaw(b, palmTop.x, palmTop.y + 0.28, palmTop.z, 1.15, s > 0 ? -Math.PI / 2 : Math.PI / 2, [0x2a5cd8, 0x2248b8, 0xffc82a]);
    }
  } else if (v % 4 === 1) {
    const ix = xr(c, 28, 44), iz = zr(r, 2.2);
    b.blob('solid', 0x68ae48, ix, 0.18, iz, 2.8, 0.32, 3);
    P.acaciaTree(b, r, ix, iz, 0.72, r() < 0.5 ? 0xf6c828 : 0xe85aa8);
    P.bromelia(b, r, ix - s * 1.2, iz - 0.7, 0.8);
  }
  // Tuiuiú corrigido: 2 pernas, pescoço conectado, papo vermelho, cabeça preta e bico apontando para FRENTE!
  if (r() < 0.65) {
    const gx = xr(c, 11.5, 16.0), gz = zr(r, 1.5);
    const gy = 0.22;
    // duas pernas finas firmes na água/margem
    b.cyl('solid', 0x222226, gx - 0.08, gy, gz, 0.028, 0.03, 1.15, 5);
    b.cyl('solid', 0x222226, gx + 0.08, gy, gz, 0.028, 0.03, 1.15, 5);
    // corpo branco
    b.add('solid', COW_SPH, 0xf8f8f5, { x: gx, y: gy + 1.24, z: gz, sx: 0.26, sy: 0.26, sz: 0.44 });
    // pescoço branco -> anel vermelho do papo -> cabeça preta
    b.segment('solid', 0xf8f8f5, gx, gy + 1.32, gz + 0.24, gx, gy + 1.72, gz + 0.36, 0.065, 0.085, 6);
    b.segment('solid', 0xe83834, gx, gy + 1.70, gz + 0.36, gx, gy + 1.94, gz + 0.40, 0.072, 0.078, 7);
    b.sph('solid', 0x1e1e22, gx, gy + 2.02, gz + 0.42, 0.10);
    // bico preto pontudo apontando PARA FRENTE (+Z, levemente inclinado para baixo)
    b.segment('solid', 0x1e1e22, gx, gy + 2.02, gz + 0.48, gx, gy + 1.94, gz + 1.00, 0.006, 0.052, 6);
  }
  // Casa de pescador sobre palafita com pilares fincados fundo abaixo do espelho d'água
  if (v % 6 === 3) {
    const hx = xr(c, 22, 32), hz = zr(r, 3.0);
    for (const [dx, dz] of [[-1.8, -1.5], [1.8, -1.5], [-1.8, 1.5], [1.8, 1.5]]) {
      b.cyl('solid', 0x6a4a2a, hx + dx, -0.3, hz + dz, 0.11, 0.12, 1.92, 6);
    }
    b.box('solid', 0x7c5a34, hx, 1.52, hz, 4.7, 0.14, 3.9);
    b.box('solid', 0xe8c88a, hx, 1.66, hz, 4.4, 2.2, 3.6);
    P.tileRoof(b, hx, 3.86, hz, 4.4, 3.6, 1.3, 0xb4552e);
  }
}

function lencois(c: Ctx) {
  const { b, r, s, v } = c;
  // Lençóis Maranhenses realista: grandes montanhas de areia branca e lagoas de águas cristalinas turquesa/esmeralda!
  if (v % 4 === 0) P.palm(b, r, xr(c, 13.5, 17.5), zr(r, 2), 5.2 + r() * 1.6, 0.92, 0xb08a5c, 0x46b04a, 0.24);
  if (r() < 0.55) P.bush(b, r, xr(c, 9.2, 13.2), zr(r), 0.55 + r() * 0.28, [0x7fb04a, 0x5f9c44, 0x93bf58]);
  P.grassTufts(b, r, xr(c, 7.6, 11.2), zr(r), 4, 0xa8c46a, 0.46);
  const hasNearLagoon = v % 2 === 0;
  const hasMidLagoon = v % 3 === 1 || v % 5 === 2;
  // Lagoas cristalinas azul-turquesa e verde-esmeralda logo nos vales entre as montanhas de areia!
  if (hasNearLagoon) {
    P.waterPatch(b, s * (21 + r() * 5), zr(r, 2.2), 14 + r() * 6, 10 + r() * 3.5, P.pickC(r, [0x18c4e0, 0x1dd6b8, 0x26b2eb]), 0.25);
  }
  if (hasMidLagoon) {
    P.waterPatch(b, s * (44 + r() * 7), zr(r, 2.4), 18 + r() * 6, 11.5 + r() * 3.0, P.pickC(r, [0x22d0d8, 0x1cb8df, 0x20d6b2]), 0.25);
  }
  // Montanhas de areia branca imponentes em múltiplas camadas ladeando as águas cristalinas
  if (!hasNearLagoon) {
    P.dune(b, r, xr(c, 19, 31), zr(r, 1), 16 + r() * 10, 3.2 + r() * 2.4, P.pickC(r, [0xfffbf0, 0xf7f0da, 0xffffff]));
  }
  if (!hasMidLagoon) {
    P.dune(b, r, xr(c, 38, 56), zr(r, 1), 22 + r() * 12, 4.4 + r() * 2.8, P.pickC(r, [0xfdf7e6, 0xf4ecd4, 0xffffff]));
  }
  // Cordilheira de dunas altas no plano distante
  P.dune(b, r, xr(c, 66, 98), zr(r, 1), 32, 6.2 + r() * 3.2, P.pickC(r, [0xfaf3de, 0xf2e9cf]));
  for (let i = 0; i < 3; i++) P.grassTufts(b, r, xr(c, 8.8, 15.2), zr(r), 3, P.pickC(r, [0x9aa860, 0x7a9a50, 0xb0a860]), 0.72);
  if (v % 4 === 2) P.buriti(b, r, xr(c, 16.5, 22), zr(r, 1.4), 0.72 + r() * 0.25);
  // Comunidade distante: casinhas brancas assentadas EXATAMENTE na altura do terreno (nunca flutuando!)
  if (v % 5 === 1) {
    for (let i = 0; i < 3; i++) {
      const hx = xr(c, 64, 86), hz = Z0 + 2.5 + i * 5.0 + (r() - 0.5) * 1.2;
      const hy = c.groundY(hx, hz) - 0.22;
      b.box('solid', 0xfff6e0, hx, hy, hz, 3.0, 2.2, 3.0);
      b.cone('solid', 0xc8a050, hx, hy + 2.2, hz, 2.5, 1.45, 4);
    }
  }
}

function cerrado(c: Ctx) {
  const { b, r, s, v } = c;
  for (let i = 0; i < 5; i++) P.grassTufts(b, r, xr(c, 8.5, 36), zr(r), 4, P.pickC(r, [0xc8b050, 0xb0b84a, 0xd8c060]), 1.05);
  for (let i = 0; i < 3; i++) P.twistedCerradoTree(b, r, xr(c, 9.5, 38), zr(r), 0.9 + r() * 0.75);
  // Ipê-amarelo e Ipê-roxo floridos do Cerrado + bromélias e samambaias de vereda
  if (v % 2 === 0) {
    P.acaciaTree(b, r, xr(c, 12, 26), zr(r, 1.8), 0.82 + r() * 0.32, v % 4 === 0 ? 0xf7c928 : 0xd858b2);
  }
  for (let i = 0; i < 2; i++) P.bromelia(b, r, xr(c, 9.2, 18.5), zr(r), 0.8 + r() * 0.35);
  if (r() < 0.55) P.fern(b, r, xr(c, 10, 19), zr(r), 0.85 + r() * 0.4);
  for (let i = 0; i < 3; i++) P.rock(b, r, xr(c, 9.5, 46), zr(r), 0.8 + r() * 1.5, P.pickC(r, [0xb08060, 0xa07050, 0x9a8a78]));
  // Veredas: buritis junto à lagoa limpa em bacia esculpida
  if (v % 3 !== 2) {
    const vx = s * (25 + r() * 4), vz = zr(r, 2.2);
    P.waterPatch(b, vx, vz, 9.5, 9.5, 0x4ab0c8, 0.23);
    for (let i = 0; i < 4; i++) P.buriti(b, r, xr(c, 17, 20), zr(r, 1), 0.9 + r() * 0.35);
  }
  if (v % 4 === 0) for (let i = 0; i < 2; i++) P.dryShrub(b, r, xr(c, 9, 18), zr(r), 1, 0xa8883a);
  // Veredas baixas mantêm a vista da planície entre os buritis.
  if (v % 2 === 1) {
    for (let i = 0; i < 3; i++) P.twistedCerradoTree(b, r, xr(c, 48, 72), zr(r), .75 + r() * .42);
  }
  for (let i = 0; i < 2; i++) P.acaciaTree(b, r, xr(c, 34, 78), zr(r), 1.15 + r() * 0.75, 0x9aa84a);
}

function minas(c: Ctx) {
  const { b, r, s, v } = c;
  // Muro de pedra + casarões coloridos e igreja barroca assentados no platô plano (flatUntilX = 40!)
  b.box('solid', 0x9a9486, s * 16.8, 0, 0, 0.7, 1.1, SLOT_LEN);
  for (let i = 0; i < 6; i++) b.box('solid', shade(0x9a9486, 1.1), s * 16.8, 1.1, Z0 + 1.2 + i * 2.6, 0.9, 0.18, 1.4);
  let z = Z0 + 0.15;
  const ry = s > 0 ? -Math.PI / 2 : Math.PI / 2; // fachada virada para a pista
  let n = 0;
  while (z < Z1 - 3 && n < 3) {
    const remain = Z1 - 0.15 - z;
    const w = Math.min(remain, 4.9 + r() * 2.1);
    if (w < 3.6) break;
    const floors = 1 + Math.floor(r() * 3);
    P.coloredFacade(b, r, s * (21.2 + r() * 1.2), z + w / 2, w, 6.8 + r() * 1.8, floors, ry);
    z += w + 0.2;
    n++;
  }
  if (v % 4 === 2) P.baroqueChurch(b, r, s * 34, zr(r, 4.5), 1.08);
  for (let i = 0; i < 2; i++) P.eucalipto(b, r, xr(c, 42, 74), zr(r), 0.82 + r() * 0.36);
  if (v % 2 === 0) P.acaciaTree(b, r, xr(c, 10.5, 15.6), zr(r, 1.8), 0.68 + r() * 0.22, v % 4 === 0 ? 0xf7c928 : 0xd858b2);
  for (let i = 0; i < 2; i++) P.fern(b, r, xr(c, 9.5, 15.2), zr(r), 0.78 + r() * 0.32);
  for (let i = 0; i < 4; i++) {
    P.bush(b, r, xr(c, 9.5, 15.2), zr(r), 0.8 + r() * 0.45, [0x4a9a45, 0x5aaa4a, 0x3f8a40], r() < 0.6 ? P.pickC(r, [0xff6a8a, 0xffd02a, 0xffffff]) : null);
  }
  P.utilityPole(b, s * 7.2, Z0 + 3.2, 7, 0x6a4a30);
  // Lampião colonial corrigido: MESMO lz no poste, lanterna e chapéu (ZERO flutuação!)
  const lz = Z1 - 3.6 + (r() - 0.5) * 1.4;
  b.cyl('solid', 0x2a2a32, s * 7.4, 0, lz, 0.06, 0.09, 3.4, 6);
  b.box('glow', 0xffe9a8, s * 7.4, 3.4, lz, 0.32, 0.46, 0.32);
  b.cone('solid', 0x222228, s * 7.4, 3.86, lz, 0.34, 0.26, 4);

}

function floripa(c: Ctx) {
  const { b, r, s, v } = c;
  const seaSide = s > 0; // mar à direita, morros/casas à esquerda
  if (seaSide) {
    for (let i = 0; i < 3; i++) P.coqueiro(b, r, s * (9.5 + r() * 5.8), zr(r), 6.2 + r() * 3.0, 1);
    for (let i = 0; i < 3; i++) P.grassTufts(b, r, xr(c, 9.2, 16.0), zr(r), 4, 0x8aa850, 0.8);
    if (v % 3 === 0) P.kiosk(b, r, s * 14.0, zr(r, 2.5), -Math.PI / 2); // balcão virado para a avenida!
    for (let i = 0; i < 2; i++) P.umbrella(b, r, s * (14.2 + r() * 3.8), zr(r), 1);
    if (v % 4 === 1) P.lifeguardPost(b, s * 16.8, zr(r, 3));
    // Mar turquesa com água rasa e faixa de espuma (terreno desce abaixo do mar em seaFromX=20.5!)
    coastalWater(b);
    if (v % 3 !== 1) P.sailBoat(b, r, s * (34 + r() * 30), 0.06, zr(r, 2.2), 1.3 + r() * 0.45, r() * Math.PI * 2);
    if (v % 5 === 2) {
      // Ilha costeira verde com faixa de areia bem assentada no mar
      b.blob('solid', 0xf0e4c6, s * 72, -0.3, 0, 17, 0.25, 2);
      b.blob('leaf', 0x3b8a4a, s * 72, 2.4, 0, 14, 0.62, 5);
    }
  } else {
    for (let i = 0; i < 3; i++) {
      P.beachHouse(b, r, s * (22 + r() * 5), Z0 + 2.6 + i * 5.2 + (r() - 0.5) * 0.7, 0.92 + r() * 0.24, Math.PI / 2);
    }
    for (let i = 0; i < 3; i++) {
      P.bush(b, r, xr(c, 9.2, 16.2), zr(r), 0.85 + r() * 0.45, [0x4aa858, 0x58b85a], r() < 0.6 ? P.pickC(r, [0xff6a8a, 0xffffff, 0xffd02a]) : null);
    }
    for (let i = 0; i < 2; i++) P.bromelia(b, r, xr(c, 9.2, 15.8), zr(r), 0.82 + r() * 0.32);
    if (r() < 0.65) P.fern(b, r, xr(c, 9.6, 16.0), zr(r), 0.88 + r() * 0.35);
    if (v % 3 === 1) P.acaciaTree(b, r, xr(c, 12.5, 18.5), zr(r, 1.5), 0.72 + r() * 0.22, P.pickC(r, [0x3ca048, 0xf6c828, 0xf06ab8]));
    for (let i = 0; i < 3; i++) P.coqueiro(b, r, s * (11.5 + r() * 22), zr(r), 6.2 + r() * 2.4, 0.95);
    // Morros verdes com matas: argumento `y` corrigido!
    for (let i = 0; i < 2; i++) {
      const hx = xr(c, 54, 92), hz = zr(r, 3);
      const hy = c.groundY(hx, hz) + 2.0;
      b.blob('leaf', P.pickC(r, [0x3f8a4a, 0x4a9a50, 0x2f7a46]), hx, hy, hz, 15 + r() * 10, 0.56, i + v);
    }
    P.utilityPole(b, s * 7.2, zr(r, 3), 7.5, 0x7a6a58);
  }
}
const SEA_PLANE = new THREE.PlaneGeometry(1, 1);
function coastalWater(b: Batch) {
    b.add('water', SEA_PLANE, 0x1fb0d8, { x: 65.5, y: 0.04, z: 0, rx: -Math.PI / 2, sx: 90, sy: SLOT_LEN + 0.06 });
    b.add('water', SEA_PLANE, 0x7ce2ee, { x: 23.0, y: 0.06, z: 0, rx: -Math.PI / 2, sx: 5.4, sy: SLOT_LEN + 0.06 });
    b.add('solid', SEA_PLANE, 0xffffff, { x: 20.6, y: 0.09, z: 0, rx: -Math.PI / 2, sx: 0.9, sy: SLOT_LEN + 0.06 });
}

function pampa(c: Ctx) {
  const { b, r, s, v } = c;
  for (let i = 0; i < 6; i++) P.grassTufts(b, r, xr(c, 8.5, 42), zr(r), 4, P.pickC(r, [0x7ac84a, 0x68b840, 0x92c850, 0xcab652]), 0.75);
  for (let i = 0; i < 2; i++) P.bush(b, r, xr(c, 10.5, 22), zr(r), 0.72 + r() * 0.35, [0x58a244, 0x6cb04a], r() < 0.55 ? P.pickC(r, [0xffd02a, 0xf06a8a, 0xffffff]) : null);
  P.wireFence(b, s * 9.5, Z0, Z1);
  if (v % 2 === 0) P.fenceRun(b, s * 17.5, Z0, Z1, 0x8a6a3e, 1.3, 3);
  for (let i = 0; i < 2; i++) P.acaciaTree(b, r, xr(c, 13, 62), zr(r), 0.78 + r() * 0.48, i === 0 && v % 4 === 1 ? 0xd84c3c : P.pickC(r, [0x5a9a3a, 0x6aaa44]));
  if (v % 4 === 1) P.eucalipto(b, r, xr(c, 22, 42), zr(r), 0.92);
  if (v % 3 === 2) P.araucaria(b, r, xr(c, 28, 66), zr(r), 0.88 + r() * 0.22);
  if (v % 4 === 0) P.siloAndBarn(b, r, s * (34 + r() * 8), zr(r, 4.5), 1.0 + r() * 0.25, s > 0 ? -Math.PI / 2 : Math.PI / 2);
  if (v % 6 === 3) P.taipaHouse(b, r, s * 28, zr(r, 3), 1.25, s > 0 ? -Math.PI / 2 : Math.PI / 2);
  if (v % 3 === 2) P.waterPatch(b, s * (34 + r() * 8), zr(r, 2.2), 14 + r() * 5, 9, 0x4aa0c8, 0.23); // açude em bacia limpa
  // Gado assentado na altura exata do terreno, patas conectadas ao corpo e pescoço conectando cabeça!
  if (r() < 0.48 && v % 3 !== 2) {
    const ax = xr(c, 12, 26), az = zr(r, 1.8);
    const gy = c.groundY(ax, az);
    const cow = P.pickC(r, [0xf5f0e8, 0x2c2c30, 0x8a5a38]);
    // 4 patas da grama até dentro do tronco (zero vão!)
    for (const [dx, dz] of [[-0.28, -0.52], [0.28, -0.52], [-0.28, 0.50], [0.28, 0.50]]) {
      b.cyl('solid', shade(cow, 0.72), ax + dx, gy - 0.06, az + dz, 0.075, 0.085, 0.98, 6);
    }
    // tronco
    b.add('solid', COW_SPH, cow, { x: ax, y: gy + 1.04, z: az, sx: 0.50, sy: 0.52, sz: 0.96 });
    // pescoço conectando o tronco à cabeça
    b.segment('solid', cow, ax, gy + 1.08, az + 0.68, ax, gy + 1.24, az + 1.06, 0.20, 0.26, 7);
    // cabeça + focinho + chifres + rabo
    b.sph('solid', cow, ax, gy + 1.26, az + 1.12, 0.27);
    b.sph('solid', shade(cow, 0.84), ax, gy + 1.20, az + 1.34, 0.16);
    b.segment('solid', 0xe8dfd0, ax - 0.16, gy + 1.44, az + 1.08, ax - 0.32, gy + 1.58, az + 1.12, 0.02, 0.045, 5);
    b.segment('solid', 0xe8dfd0, ax + 0.16, gy + 1.44, az + 1.08, ax + 0.32, gy + 1.58, az + 1.12, 0.02, 0.045, 5);
    b.segment('solid', shade(cow, 0.68), ax, gy + 1.12, az - 0.88, ax, gy + 0.64, az - 1.04, 0.025, 0.045, 5);
  }
  P.utilityPole(b, s * 7.4, zr(r, 3), 7.2, 0x6a4a30);
}
const COW_SPH = new THREE.SphereGeometry(1, 10, 8);

const COMPOSERS: Record<BrasilMapId, (c: Ctx) => void> = { amazonia, sertao, pantanal, lencois, cerrado, minas, floripa, pampa };
const HILL: Record<BrasilMapId, number> = { amazonia: 2.4, sertao: 0.85, pantanal: 0.35, lencois: 2.35, cerrado: 0.9, minas: 1.15, floripa: 2.2, pampa: 0.65 };

/** Transição pista → margem de cada bioma (Minas e Floripa mantêm meio-fio urbano). */
const EDGES: Partial<Record<BrasilMapId, P.EdgeStyle>> = {
  amazonia: { mound: [0x3f8f3c, 0x4a9e42, 0x6b4a2c, 0x357f36], tuft: 0x5cb548, tuftH: 0.62, stone: 0x7c8a78, stoneRate: 0.3, flowers: [0xff5a6e, 0xffd23f] },
  sertao: { mound: [0xc56a34, 0xb85c2a, 0xd07c44], tuft: 0xc9a14a, tuftH: 0.42, stone: 0xc98a5c, stoneRate: 0.55 },
  pantanal: { mound: [0x5fae48, 0x6fbc50, 0x8a6a3e, 0x52a044], tuft: 0x7cc455, tuftH: 0.66, stone: 0xa09a86, stoneRate: 0.22, flowers: [0xffffff, 0xf28ac8, 0xffd23f] },
  lencois: { mound: [0xf6ecd0, 0xefe2be, 0xfbf4e0], tuft: 0x9cc06a, tuftH: 0.4, stone: 0xe0d2a8, stoneRate: 0.14 },
  cerrado: { mound: [0xc08a46, 0xb67a3a, 0x9fa048], tuft: 0xe0bc50, tuftH: 0.62, stone: 0xb8805a, stoneRate: 0.36, flowers: [0xf06ab8, 0xffd23f] },
  pampa: { mound: [0x6cb84a, 0x5fac42, 0x7cc455], tuft: 0x8ccc5a, tuftH: 0.52, stone: 0xb0a694, stoneRate: 0.2, flowers: [0xffd23f, 0xffffff, 0xff7a5a] },
};

function getTerrainOpts(cfg: BrasilMapConfig, s: 1 | -1, variant: number): TerrainOpts {
  const opts: TerrainOpts = {
    hillAmp: HILL[cfg.id],
    sandy: cfg.id === 'lencois' || cfg.id === 'floripa',
  };
  if (cfg.id === 'pantanal') {
    opts.continuousWater = true;
    opts.waterBands = [[17, 56]];
  } else if (cfg.id === 'lencois') {
    const bands: Array<[number, number]> = [];
    if (variant % 2 === 0) bands.push([18, 36]);
    if (variant % 3 === 1) bands.push([38, 60]);
    if (bands.length) opts.waterBands = bands;
  } else if (cfg.id === 'cerrado') {
    if (variant % 3 !== 2) opts.waterBands = [[18, 35]];
  } else if (cfg.id === 'minas') {
    opts.flatUntilX = 40;
  } else if (cfg.id === 'floripa') {
    if (s > 0) opts.seaFromX = 20.5;
    else opts.flatUntilX = 30;
  } else if (cfg.id === 'pampa') {
    if (variant % 4 === 0 || variant % 6 === 3) opts.flatUntilX = 48;
    else if (variant % 3 === 2) opts.waterBands = [[24, 52]];
  }
  return opts;
}

export function buildSceneSlot(cfg: BrasilMapConfig, variant: number, side: 'left' | 'right', landmark?: RegionalLandmark, compact = false): THREE.Group {
  const s: 1 | -1 = side === 'left' ? -1 : 1;
  const r = mulberry32(cfg.seed * 131 + variant * 977 + (s > 0 ? 17 : 5));
  const tm = makeTerrainModel(cfg, s, variant, getTerrainOpts(cfg, s, variant));
  const groundY = (ax: number, az: number): number => {
    const lx = Math.abs(ax);
    if (lx <= 16.5) return 0.22;
    return evalTerrainHeight(tm, lx, az).h;
  };
  const b = new Batch();
  const ctx: Ctx = { b, r, s, v: variant, cfg, groundY };
  b.verge = new VergeShadows();
  b.compact = compact;
  b.skipThinHull = compact;
  const isolated = cfg.id === 'lencois' || cfg.id === 'cerrado' || cfg.id === 'floripa';
  const reserved = landmark && hasLandmark(variant,s) && (!isolated || variant === 2);
  if (reserved) {
    // Clareira para o marco, sem sobrepor a construção aos objetos aleatórios.
    if (cfg.id !== 'pantanal') {
      const radius = cfg.id === 'lencois' ? 1.85 : 2.65;
      b.verge.add(s*13.45,.18,radius,radius*1.52);
    }
    for (const z of [-6.36,6.36]) {
      P.grassTufts(b,r,s*10.1,z,5,cfg.ground2,.65);
      if (cfg.id === 'sertao') P.mandacaru(b,r,s*13.8,z,1.08);
      else if (cfg.id === 'lencois' || cfg.id === 'floripa' || cfg.id === 'pantanal') P.coqueiro(b,r,s*15.2,z,6.9,.88);
      else if (cfg.id === 'pampa') P.araucaria(b,r,s*17.2,z,.79);
      else P.acaciaTree(b,r,s*16.6,z,.77,cfg.id === 'amazonia' ? 0x218754 : z<0 ? 0xffbf24 : 0xda568d);
    }
    if (cfg.id === 'amazonia') P.giantRainTree(b,r,s*27,-1,1.2);
    if (cfg.id === 'pantanal') {
      P.waterPatch(b,s*13,0,8.1,10.2,0x309fbc,.24);
      for (let i=0;i<4;i++) P.lily(b,r,s*10.3,-3+i*2);
    }
    if (cfg.id === 'lencois') P.dune(b,r,s*29,1,12,2.2,0xffedc5);
    if (cfg.id === 'floripa' && s>0) coastalWater(b);
  } else COMPOSERS[cfg.id](ctx);
  const edge = EDGES[cfg.id];
  if (edge) P.organicEdge(b, mulberry32(cfg.seed * 7 + variant * 53 + (s > 0 ? 3 : 1)), s, Z0, Z1, edge);
  const grp = b.build(false);
  if (cfg.id === 'amazonia') addForestLod(grp);
  b.verge.attach(grp);
  if (reserved) landmark.place(grp,s);
  const terrain = buildTerrain(cfg, s, tm, compact);
  grp.add(terrain);
  if (cfg.id === 'amazonia') {
    const {solid, leaf} = getBrasilMats();
    grp.traverse(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      const m = mesh.material;
      if (m === solid || m === leaf || mesh === terrain) {
        mesh.material = forestMaterial(m);
      }
    });
  }
  grp.userData.keepAllMeshesVisible = true;
  grp.userData.brasilSlot = true;
  return grp;
}

/** Fundo cinematográfico fixo: camadas de morros/chapadas + chão distante + silhuetas de prédios/torres. */
export function buildBackdrop(cfg: BrasilMapConfig): THREE.Group {
  const g = new THREE.Group();
  g.add(buildFarGround(cfg));
  if (cfg.id === 'amazonia') {
    // Árvores distantes de porte equilibrado (sem pirulitos gigantes desbotados no Pantanal!)
    const r = mulberry32(cfg.seed + 9);
    const b = new Batch();
    const canopyCols = [0x1b6630, 0x257c3a, 0x2f8f42, 0x3b9e46];
    for (let i = 0; i < 24; i++) {
      const x = -220 + r() * 440;
      if (Math.abs(x) < 26) continue;
      const z = -148 - r() * 58;
      const h = 11 + r() * 6.5;
      b.cyl('solid', 0x563c28, x, -1, z, 0.75, 1.25, h, 7);
      for (let k = 0; k < 4; k++) b.blob('leaf', mixHex(P.pickC(r, canopyCols), cfg.fogColor, 0.22), x + (r() - 0.5) * 6.5, h + (r() - 0.3) * 2.5, z + (r() - 0.5) * 5.0, 4.4 + r() * 2.4, 0.58, k);
    }
    g.add(b.build(false, false));
  }
  if (cfg.id === 'floripa') {
    // A água distante segue a curvatura do litoral, sem invadir a estrada.
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(238,172,12,14),
      new THREE.MeshToonMaterial({color:0x2ab6d4,gradientMap:getBrasilToonGradientMap()}));
    applyWorldCurvatureToMaterial(sea.material);
    sea.rotation.x = -Math.PI/2;
    sea.position.set(139.5,.012,-188);
    sea.userData.isFarGround = true;
    g.add(sea);
  }
  return g;
}
