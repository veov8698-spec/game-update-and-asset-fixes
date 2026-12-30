import { createGator, preloadNpcModels } from './npcModels';
import { buildFallbackAnimal } from '../game/brasil/fallbackModels';
import { initMeshSimplifier, simplifyIndexedAttributesInPlace } from '../game/meshSimplifier';
import { detectDevicePerformanceProfile } from './devicePerformance';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyWorldCurvatureToMaterial } from '../game/builders';
import { getBrasilToonGradientMap } from '../game/brasil/gfx';

export type AnimalModelKind = 'alligator' | 'buzzard' | 'parrot1' | 'parrot2' | 'lizard';

export interface AnimatedAnimalInstance {
  kind: AnimalModelKind;
  root: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  clips: Map<string, THREE.AnimationClip>;
  currentAction: THREE.AnimationAction | null;
  /** Uniformes procedurais exclusivos do jacaré 3D (nado, bote, mordida) */
  gatorUniforms?: {
    uTime: { value: number };
    uSwim: { value: number };
    uBite: { value: number };
    uLunge: { value: number };
  };
  playClip: (nameHint: string, opts?: { loop?: THREE.AnimationActionLoopStyles; timeScale?: number; fade?: number }) => boolean;
  update: (dt: number) => void;
  dispose: () => void;
}

interface AnimalAssetSpec {
  url: string;
  format: 'glb' | 'fbx';
  diffuseUrl?: string;
  opacityUrl?: string;
  /** Comprimento/envergadura alvo normalizada em metros */
  targetExtent: number;
  /** Rotação extra de correção de orientação (para encarar -Z como frente padrão) */
  rotFix: [number, number, number];
  /** Espessura do contorno preto cartoon em fração do tamanho local */
  outlineThickness: number;
  doubleSide?: boolean;
  alphaTest?: number;
}

const ANIMAL_SPECS: Record<AnimalModelKind, AnimalAssetSpec> = {
  alligator: {
    url: '/models/animais/alligator/alligator.glb',
    format: 'glb',
    targetExtent: 5.65,
    rotFix: [0, Math.PI, 0], // focinho para -Z
    outlineThickness: 0.016,
    doubleSide: true,
  },
  buzzard: {
    url: '/models/animais/buzzard/Buzzard_1_0.fbx',
    format: 'fbx',
    diffuseUrl: '/models/animais/buzzard/CH_NPC_MOB_Buzzard_A01_MI_TOM_Diffuse.jpeg',
    opacityUrl: '/models/animais/buzzard/CH_NPC_MOB_Buzzard_A01_MI_TOM_Opacity.jpeg',
    targetExtent: 2.65,
    // Nativo do FBX: bico em +X, cauda em -X, asa direita em +Z -> +PI/2 em Y alinha exatamente para -Z (frente padrão)!
    rotFix: [0, Math.PI / 2, 0],
    outlineThickness: 0.013,
    doubleSide: true,
    alphaTest: 0.42,
  },
  parrot1: {
    url: '/models/animais/parrot1/Parrot_1_0.fbx',
    format: 'fbx',
    diffuseUrl: '/models/animais/parrot1/CH_NPC_MOB_GParrot_A01_MI_ATR_Diffuse.jpeg',
    opacityUrl: '/models/animais/parrot1/CH_NPC_MOB_GParrot_A01_MI_ATR_Opacity.jpeg',
    targetExtent: 1.85,
    // Nativo do FBX: bico em +X, cauda em -X -> +PI/2 em Y alinha exatamente para -Z!
    rotFix: [0, Math.PI / 2, 0],
    outlineThickness: 0.014,
    doubleSide: true,
    alphaTest: 0.42,
  },
  parrot2: {
    url: '/models/animais/parrot2/Parrot-2_1_0.fbx',
    format: 'fbx',
    diffuseUrl: '/models/animais/parrot2/material_2_Diffuse.jpeg',
    opacityUrl: '/models/animais/parrot2/material_2_Opacity.jpeg',
    targetExtent: 1.65,
    // Nativo do FBX: bico em +X, cauda em -X -> +PI/2 em Y alinha exatamente para -Z!
    rotFix: [0, Math.PI / 2, 0],
    outlineThickness: 0.014,
    doubleSide: true,
    alphaTest: 0.42,
  },
  lizard: {
    url: '/models/animais/lizard/tuatara.fbx',
    format: 'fbx',
    diffuseUrl: '/models/animais/lizard/tuatara.png',
    targetExtent: 0.78,
    // Nativo do FBX: cabeça em +Z, cauda em -Z, barriga em -Y -> PI em Y alinha cabeça para -Z (frente padrão)!
    rotFix: [0, Math.PI, 0],
    outlineThickness: 0.017,
    doubleSide: false,
  },
};

interface CachedAnimalTemplate {
  scene: THREE.Object3D;
  clips: THREE.AnimationClip[];
  diffuseTex: THREE.Texture | null;
  opacityTex: THREE.Texture | null;
  normScale: number;
  centerOffset: THREE.Vector3;
  minY: number;
  /** Modelos procedurais já nascem orientados para -Z. */
  rotFix?: [number, number, number];
}

const templateCache = new Map<AnimalModelKind, Promise<CachedAnimalTemplate | null>>();
const smoothAttrPrepared = new WeakSet<THREE.BufferGeometry>();

const canLoadInBrowser = (): boolean =>
  typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

function prepareSmoothOutlineNormal(geo: THREE.BufferGeometry): void {
  if (smoothAttrPrepared.has(geo)) return;
  const pos = geo.getAttribute('position');
  if (!pos) return;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const norm = geo.getAttribute('normal');
  if (!norm) return;

  // Em malhas densas (>3500 vértices, ex: FBX de 8–24 MB), evita alocar dezenas de milhares de strings/Map na main thread!
  if (pos.count > 3500) {
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      out[i * 3] = norm.getX(i);
      out[i * 3 + 1] = norm.getY(i);
      out[i * 3 + 2] = norm.getZ(i);
    }
    geo.setAttribute('aAnimalOutlineN', new THREE.BufferAttribute(out, 3));
    smoothAttrPrepared.add(geo);
    return;
  }

  // Malhas leves: chave inteira (zero strings / zero pressão de GC no mobile)
  const accum = new Map<number, number>();
  const sums: number[] = [];
  const keys = new Int32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const qx = (Math.round(pos.getX(i) * 200) + 1024) & 0x7ff;
    const qy = (Math.round(pos.getY(i) * 200) + 1024) & 0x7ff;
    const qz = (Math.round(pos.getZ(i) * 200) + 1024) & 0x3ff;
    const k = (qx << 21) | (qy << 10) | qz;
    keys[i] = k;
    let base = accum.get(k);
    if (base === undefined) {
      base = sums.length;
      accum.set(k, base);
      sums.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    } else {
      sums[base] += norm.getX(i);
      sums[base + 1] += norm.getY(i);
      sums[base + 2] += norm.getZ(i);
    }
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const base = accum.get(keys[i])!;
    const sx = sums[base], sy = sums[base + 1], sz = sums[base + 2];
    const len = Math.hypot(sx, sy, sz) || 1;
    out[i * 3] = sx / len;
    out[i * 3 + 1] = sy / len;
    out[i * 3 + 2] = sz / len;
  }
  geo.setAttribute('aAnimalOutlineN', new THREE.BufferAttribute(out, 3));
  smoothAttrPrepared.add(geo);
}

function loadTextureSafe(url: string, isSRGB: boolean): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => resolve(null),
    );
  });
}

function loadAnimalTemplate(kind: AnimalModelKind): Promise<CachedAnimalTemplate | null> {
  if (!canLoadInBrowser()) return Promise.resolve(null);
  const existing = templateCache.get(kind);
  if (existing) return existing;

  const spec = ANIMAL_SPECS[kind];
  const prom = (async (): Promise<CachedAnimalTemplate | null> => {
    // Em GPUs mobile de entrada (ex: Adreno 610), evita baixar e parsear 46.5 MB de FBX gigantes
    // (Parrot_1_0 23.8MB, Buzzard 14.3MB, Parrot-2 8.4MB) usando diretamente os modelos procedurais cartoon leves!
    // Mantém alligator.glb 3D real em TODOS os dispositivos e os FBX completos em PC / mobile mid-high.
    const devProf = detectDevicePerformanceProfile();
    if (devProf.isMobile && devProf.tier === 'low' && kind !== 'alligator') {
      const { scene, clips } = buildFallbackAnimal(kind);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) prepareSmoothOutlineNormal(o.geometry);
      });
      const box = new THREE.Box3().setFromObject(scene);
      const size = box.getSize(new THREE.Vector3());
      return {
        scene,
        clips,
        diffuseTex: null,
        opacityTex: null,
        normScale: spec.targetExtent / Math.max(size.x, size.y, size.z, 0.001),
        centerOffset: box.getCenter(new THREE.Vector3()),
        minY: box.min.y,
        rotFix: [0, 0, 0],
      };
    }

    try {
      const [diffuseTex, opacityTex] = await Promise.all([
        spec.diffuseUrl ? loadTextureSafe(spec.diffuseUrl, true) : Promise.resolve(null),
        spec.opacityUrl ? loadTextureSafe(spec.opacityUrl, false) : Promise.resolve(null),
      ]);

      let rootObj: THREE.Object3D;
      let clips: THREE.AnimationClip[] = [];

      if (spec.format === 'glb') {
        const loader = new GLTFLoader();
        const gltf = await loader.loadAsync(spec.url);
        rootObj = gltf.scene;
        clips = gltf.animations || [];
      } else {
        const loader = new FBXLoader();
        const fbx = await loader.loadAsync(spec.url);
        rootObj = fbx;
        clips = fbx.animations || [];
      }

      // Aplica primeiro frame de pose limpa (se existir) para medir bounds com precisão
      rootObj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rootObj);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const normScale = spec.targetExtent / maxDim;

      await initMeshSimplifier();
      const lowMobileAnimal = (() => {
        const p = detectDevicePerformanceProfile();
        return p.isMobile && p.tier === 'low';
      })();
      rootObj.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry) {
          if (lowMobileAnimal && obj.geometry.index && obj.geometry.index.count > 7500) {
            simplifyIndexedAttributesInPlace(obj.geometry, {
              targetRatio: 0.42,
              minTriangles: 1400,
              maxError: 0.01,
              lockBorder: true,
            });
          }
          prepareSmoothOutlineNormal(obj.geometry);
          if (kind === 'alligator') {
            obj.geometry = splitAlligatorJawGeometry(obj.geometry);
          }
        }
      });

      return {
        scene: rootObj,
        clips,
        diffuseTex,
        opacityTex,
        normScale,
        centerOffset: center,
        minY: box.min.y,
      };
    } catch (err) {
      console.warn(`[animalModelLoader] Falha ao carregar ${kind}, usando modelo procedural:`, err);
      if (kind === 'alligator') return null;
      const { scene, clips } = buildFallbackAnimal(kind);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) prepareSmoothOutlineNormal(o.geometry);
      });
      const box = new THREE.Box3().setFromObject(scene);
      const size = box.getSize(new THREE.Vector3());
      return {
        scene,
        clips,
        diffuseTex: null,
        opacityTex: null,
        normScale: spec.targetExtent / Math.max(size.x, size.y, size.z, 0.001),
        centerOffset: box.getCenter(new THREE.Vector3()),
        minY: box.min.y,
        rotFix: [0, 0, 0],
      };
    }
  })();

  templateCache.set(kind, prom);
  return prom;
}

/** Pré-carrega em segundo plano os modelos 3D necessários para o mapa ativo. */
export function preloadAnimalsForMap(mapId: string): void {
  if (!canLoadInBrowser()) return;
  if (mapId === 'amazonia') {
    preloadNpcModels();
    void loadAnimalTemplate('parrot1');
    void loadAnimalTemplate('parrot2');
    void loadAnimalTemplate('lizard');
  } else if (mapId === 'sertao') {
    void loadAnimalTemplate('buzzard');
    void loadAnimalTemplate('lizard');
  } else if (mapId === 'pantanal') {
    preloadNpcModels();
    void loadAnimalTemplate('parrot1');
    void loadAnimalTemplate('parrot2');
    void loadAnimalTemplate('lizard');
  } else if (mapId === 'cerrado') {
    void loadAnimalTemplate('parrot1');
    void loadAnimalTemplate('lizard');
  } else if (mapId === 'praia' || mapId === 'floripa' || mapId === 'favela') {
    void loadAnimalTemplate('parrot1');
    void loadAnimalTemplate('parrot2');
  }
}

/**
 * Divide os triângulos do focinho do jacaré 3D ao longo da linha exata da boca (sem vértices
 * compartilhados entre maxilar superior e inferior) para abrir a bocarra sem NENHUM triângulo
 * esticado nem "cortina" preta na frente dos dentes!
 */
function splitAlligatorJawGeometry(srcGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const zMin = bb.min.z;
  const zSpan = Math.max(0.01, bb.max.z - bb.min.z);
  const yMin = bb.min.y;
  const ySpan = Math.max(0.01, bb.max.y - bb.min.y);
  // Olhos ficam em z ~ 0.78..0.84; a dobradiça do focinho começa exatamente em 0.838 e linha da boca em 0.602
  const hingeZ = zMin + zSpan * 0.838;
  const lipY = yMin + ySpan * 0.602;

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const jawPart = new Float32Array(pos.count);
  for (let i = 0; i + 2 < pos.count; i += 3) {
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    if (cz <= hingeZ) continue;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const tag = cy >= lipY ? 1.0 : -1.0;
    jawPart[i] = tag;
    jawPart[i + 1] = tag;
    jawPart[i + 2] = tag;
  }
  geo.setAttribute('aJawPart', new THREE.BufferAttribute(jawPart, 1));
  return geo;
}

function injectGatorAnimShader(
  mat: THREE.Material,
  uniforms: NonNullable<AnimatedAnimalInstance['gatorUniforms']>,
  zMin: number,
  zMax: number,
  yMin: number,
  yMax: number,
): void {
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevCacheKey ? prevCacheKey() : 'std'}_gatorAnimV2`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uGatorTime = uniforms.uTime;
    shader.uniforms.uGatorSwim = uniforms.uSwim;
    shader.uniforms.uGatorBite = uniforms.uBite;
    shader.uniforms.uGatorLunge = uniforms.uLunge;
    const zSpan = Math.max(0.01, zMax - zMin);
    const ySpan = Math.max(0.01, yMax - yMin);
    const hingeZ = zMin + zSpan * 0.838;
    const hingeY = yMin + ySpan * 0.602;
    shader.vertexShader =
      `attribute float aJawPart;\nuniform float uGatorTime;\nuniform float uGatorSwim;\nuniform float uGatorBite;\nuniform float uGatorLunge;\n` +
      shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        float gNormZ = clamp((transformed.z - (${zMin.toFixed(3)})) / (${zSpan.toFixed(3)}), 0.0, 1.0);
        // Onda S orgânica ao longo da cauda e tronco
        float tailMask = smoothstep(0.35, 1.0, 1.0 - gNormZ);
        float swimWave = sin(uGatorTime * 5.6 - gNormZ * 5.2) * (0.042 + 0.095 * tailMask) * (${zSpan.toFixed(3)}) * uGatorSwim;
        transformed.x += swimWave;
        // Rotação rígida por triângulo separado (maxilar superior sobe +0.54 rad, inferior desce -0.46 rad) — ZERO estiramento!
        float jawAngle = uGatorBite * (aJawPart > 0.5 ? 0.54 : (aJawPart < -0.5 ? -0.46 : 0.0));
        if (abs(jawAngle) > 0.0005) {
          float jCos = cos(jawAngle);
          float jSin = sin(jawAngle);
          float jDy = transformed.y - (${hingeY.toFixed(3)});
          float jDz = transformed.z - (${hingeZ.toFixed(3)});
          transformed.y = (${hingeY.toFixed(3)}) + jDz * jSin + jDy * jCos;
          transformed.z = (${hingeZ.toFixed(3)}) + jDz * jCos - jDy * jSin;
        }
        transformed.z += abs(aJawPart) * uGatorLunge * (${zSpan.toFixed(3)}) * 0.04;
      }`,
    );
  };
  mat.needsUpdate = true;
}

function createAnimalOutlineMaterial(
  extrudeLocal: number,
  curved: boolean,
  alphaMap: THREE.Texture | null,
  alphaTest: number,
  gatorAnim?: {
    uniforms: NonNullable<AnimatedAnimalInstance['gatorUniforms']>;
    zMin: number;
    zMax: number;
    yMin: number;
    yMax: number;
  },
): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: 0x0b0a0e,
    side: THREE.BackSide,
    alphaMap,
    alphaTest: alphaMap ? alphaTest : 0,
  });
  mat.userData.skipColorGrade = true;
  if (curved) applyWorldCurvatureToMaterial(mat);
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  const uAnimalExtrude = { value: extrudeLocal };
  // Uniform compartilhado: todos os animais reutilizam o mesmo WebGLProgram de outline!
  mat.customProgramCacheKey = () =>
    `${prevKey ? prevKey() : 'b'}_anmOut_u1_${gatorAnim ? 'g' : 'n'}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uAnimalExtrude = uAnimalExtrude;
    if (gatorAnim) {
      shader.uniforms.uGatorTime = gatorAnim.uniforms.uTime;
      shader.uniforms.uGatorSwim = gatorAnim.uniforms.uSwim;
      shader.uniforms.uGatorBite = gatorAnim.uniforms.uBite;
      shader.uniforms.uGatorLunge = gatorAnim.uniforms.uLunge;
      shader.vertexShader =
        `attribute float aJawPart;\nuniform float uGatorTime;\nuniform float uGatorSwim;\nuniform float uGatorBite;\nuniform float uGatorLunge;\n` +
        shader.vertexShader;
    }
    shader.vertexShader = `uniform float uAnimalExtrude;\nattribute vec3 aAnimalOutlineN;\n` + shader.vertexShader;
    const gatorChunk = gatorAnim
      ? (() => {
          const zSpanG = Math.max(0.01, gatorAnim.zMax - gatorAnim.zMin);
          const ySpanG = Math.max(0.01, gatorAnim.yMax - gatorAnim.yMin);
          const hingeZG = gatorAnim.zMin + zSpanG * 0.838;
          const hingeYG = gatorAnim.yMin + ySpanG * 0.602;
          return `{
          float gNormZ = clamp((transformed.z - (${gatorAnim.zMin.toFixed(3)})) / (${zSpanG.toFixed(3)}), 0.0, 1.0);
          float tailMask = smoothstep(0.35, 1.0, 1.0 - gNormZ);
          transformed.x += sin(uGatorTime * 5.6 - gNormZ * 5.2) * (0.042 + 0.095 * tailMask) * (${zSpanG.toFixed(3)}) * uGatorSwim;
          float jawAngle = uGatorBite * (aJawPart > 0.5 ? 0.54 : (aJawPart < -0.5 ? -0.46 : 0.0));
          if (abs(jawAngle) > 0.0005) {
            float jCos = cos(jawAngle);
            float jSin = sin(jawAngle);
            float jDy = transformed.y - (${hingeYG.toFixed(3)});
            float jDz = transformed.z - (${hingeZG.toFixed(3)});
            transformed.y = (${hingeYG.toFixed(3)}) + jDz * jSin + jDy * jCos;
            transformed.z = (${hingeZG.toFixed(3)}) + jDz * jCos - jDy * jSin;
          }
          transformed.z += abs(aJawPart) * uGatorLunge * (${zSpanG.toFixed(3)}) * 0.04;
        }`;
        })()
      : '';
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      ${gatorChunk}
      {
        vec3 safeN = length(aAnimalOutlineN) > 0.001 ? normalize(aAnimalOutlineN) : vec3(0.0, 1.0, 0.0);
        transformed += safeN * uAnimalExtrude;
      }`,
    );
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Escamas procedurais (células irregulares com sulco escuro e brilho no topo) no espaço da malha,
 * então acompanham o esqueleto sem deslizar. Somem à distância para não cintilar.
 */
function addScales(mat: THREE.Material, geo: THREE.BufferGeometry, kind: AnimalModelKind): void {
  if (!geo.boundingBox) geo.computeBoundingBox();
  const size = geo.boundingBox!.getSize(new THREE.Vector3());
  const freq = ((kind === 'alligator' ? 62 : 48) / Math.max(size.x, size.y, size.z, 1e-6)).toFixed(5);
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}_scales_${freq}`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vScalePos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vScalePos = position * ${freq};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vScalePos;
vec3 scaleHash(vec3 p) {
  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
  return fract(sin(p) * 43758.5453);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float fw = length(fwidth(vScalePos));
  float fade = 1.0 - smoothstep(0.35, 0.9, fw);
  if (fade > 0.001) {
    vec3 cell = floor(vScalePos), f = fract(vScalePos);
    float d1 = 8.0, d2 = 8.0, tone = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 g = vec3(float(x), float(y), float(z));
      vec3 h = scaleHash(cell + g);
      float d = length(g + h - f);
      if (d < d1) { d2 = d1; d1 = d; tone = h.x; } else if (d < d2) { d2 = d; }
    }
    float groove = 1.0 - smoothstep(0.02, 0.16, d2 - d1);
    float shine = 1.0 - smoothstep(0.0, 0.5, d1);
    float k = (0.86 + tone * 0.28 + shine * 0.14) * (1.0 - groove * 0.45);
    diffuseColor.rgb *= mix(1.0, k, fade);
  }
}`);
  };
}

/**
 * Instancia um animal 3D com estilo cartoon (MeshToonMaterial) + contorno preto BackSide
 * (suporta SkinnedMesh via SkeletonUtils.clone e curvatura de horizonte do mundo).
 */
export async function createAnimatedAnimal(
  kind: AnimalModelKind,
  opts?: { curved?: boolean; scale?: number; tint?: number },
): Promise<AnimatedAnimalInstance | null> {
  if (kind === 'alligator') return createGator(opts);

  const tpl = await loadAnimalTemplate(kind);
  if (!tpl) return null;

  const spec = ANIMAL_SPECS[kind];
  const curved = opts?.curved !== false;
  const userScale = opts?.scale ?? 1.0;
  const grad = getBrasilToonGradientMap();

  const cloned = SkeletonUtils.clone(tpl.scene);
  const pivot = new THREE.Group();
  const root = new THREE.Group();
  root.name = `animal3d_${kind}`;

  // Centraliza e normaliza escala do modelo para o tamanho físico do mundo
  cloned.scale.setScalar(tpl.normScale * userScale);
  cloned.position.set(
    -tpl.centerOffset.x * tpl.normScale * userScale,
    -tpl.minY * tpl.normScale * userScale,
    -tpl.centerOffset.z * tpl.normScale * userScale,
  );
  pivot.add(cloned);
  pivot.rotation.set(...(tpl.rotFix ?? spec.rotFix));
  root.add(pivot);

  const gatorUniforms =
    (kind as AnimalModelKind) === 'alligator'
      ? {
          uTime: { value: 0 },
          uSwim: { value: 1.0 },
          uBite: { value: 0.0 },
          uLunge: { value: 0.0 },
        }
      : undefined;

  const createdMaterials: THREE.Material[] = [];
  const outlineAttachments: Array<{ parent: THREE.Object3D; mesh: THREE.Mesh }> = [];

  cloned.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData.isOutlineMesh) return;
    obj.castShadow = curved;
    obj.receiveShadow = curved;
    obj.frustumCulled = false;

    const srcMats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const firstSrc = srcMats[0] as THREE.MeshStandardMaterial | THREE.MeshPhongMaterial | undefined;
    const diffuseMap = tpl.diffuseTex ?? firstSrc?.map ?? null;
    if (diffuseMap) diffuseMap.colorSpace = THREE.SRGBColorSpace;
    const alphaMap = tpl.opacityTex ?? firstSrc?.alphaMap ?? null;

    const toonMat = new THREE.MeshToonMaterial({
      color: opts?.tint !== undefined
        ? opts.tint
        : diffuseMap
          ? 0xffffff
          : firstSrc?.color
            ? firstSrc.color.clone()
            : new THREE.Color(0x558844),
      map: diffuseMap,
      alphaMap,
      alphaTest: alphaMap ? (spec.alphaTest ?? 0.4) : 0,
      gradientMap: grad,
      side: spec.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (curved) applyWorldCurvatureToMaterial(toonMat);
    if ((kind as AnimalModelKind) === 'alligator' || kind === 'lizard') addScales(toonMat, obj.geometry as THREE.BufferGeometry, kind);

    // Calcula extensão local da geometria para espessura consistente do contorno preto
    const geo = obj.geometry as THREE.BufferGeometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const gSize = new THREE.Vector3();
    bb.getSize(gSize);
    const maxLocal = Math.max(gSize.x, gSize.y, gSize.z, 0.01);
    const localExtrude = maxLocal * spec.outlineThickness;

    const gatorAnimCfg = gatorUniforms
      ? { uniforms: gatorUniforms, zMin: bb.min.z, zMax: bb.max.z, yMin: bb.min.y, yMax: bb.max.y }
      : undefined;
    if (gatorAnimCfg) {
      injectGatorAnimShader(toonMat, gatorAnimCfg.uniforms, gatorAnimCfg.zMin, gatorAnimCfg.zMax, gatorAnimCfg.yMin, gatorAnimCfg.yMax);
    }

    obj.material = toonMat;
    createdMaterials.push(toonMat);

    // Em mobile tier low, aves/lagartos procedurais distantes pulam hulls individuais por sub-parte (-12 a -18 DC na Amazônia!)
    const skipNonHeroAnimalOutline = (() => {
      if ((kind as AnimalModelKind) === 'alligator') return false;
      const p = detectDevicePerformanceProfile();
      return p.isMobile && p.tier === 'low';
    })();
    if (skipNonHeroAnimalOutline) return;

    // Contorno preto BackSide (SkinnedMesh compartilha exatamente o mesmo skeleton!)
    const outMat = createAnimalOutlineMaterial(localExtrude, curved, alphaMap, spec.alphaTest ?? 0.4, gatorAnimCfg);
    createdMaterials.push(outMat);

    let outMesh: THREE.Mesh;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const srcSkinned = obj as THREE.SkinnedMesh;
      const skOut = new THREE.SkinnedMesh(geo, outMat);
      skOut.bind(srcSkinned.skeleton, srcSkinned.bindMatrix);
      skOut.frustumCulled = false;
      outMesh = skOut;
    } else {
      outMesh = new THREE.Mesh(geo, outMat);
      outMesh.frustumCulled = false;
    }
    outMesh.position.copy(obj.position);
    outMesh.quaternion.copy(obj.quaternion);
    outMesh.scale.copy(obj.scale);
    outMesh.castShadow = false;
    outMesh.receiveShadow = false;
    outMesh.userData.isOutlineMesh = true;
    if (obj.parent) outlineAttachments.push({ parent: obj.parent, mesh: outMesh });
  });

  for (const att of outlineAttachments) {
    att.parent.add(att.mesh);
  }

  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of tpl.clips) clips.set(c.name, c);
  const mixer = tpl.clips.length > 0 ? new THREE.AnimationMixer(cloned) : null;

  let currentAction: THREE.AnimationAction | null = null;
  const playClip: AnimatedAnimalInstance['playClip'] = (nameHint, playOpts) => {
    if (!mixer || clips.size === 0) return false;
    const lower = nameHint.toLowerCase();
    let found: THREE.AnimationClip | undefined;
    for (const [k, v] of clips) {
      if (k.toLowerCase() === lower) {
        found = v;
        break;
      }
    }
    if (!found) {
      for (const [k, v] of clips) {
        if (k.toLowerCase().includes(lower)) {
          found = v;
          break;
        }
      }
    }
    if (!found) return false;
    const next = mixer.clipAction(found);
    next.setLoop(playOpts?.loop ?? THREE.LoopRepeat, Infinity);
    next.timeScale = playOpts?.timeScale ?? 1.0;
    if (currentAction && currentAction !== next) {
      next.reset();
      next.play();
      currentAction.crossFadeTo(next, playOpts?.fade ?? 0.22, false);
    } else if (!currentAction) {
      next.reset().play();
    }
    currentAction = next;
    return true;
  };

  // Inicia clip padrão apropriado por espécie
  if (kind === 'buzzard') playClip('flyloop') || playClip('soaring');
  else if (kind === 'parrot1') playClip('fly') || playClip('circlefly');
  else if (kind === 'parrot2') playClip('idle') || playClip('land');
  else if (kind === 'lizard') playClip('walk') || playClip('idle');

  const inst: AnimatedAnimalInstance = {
    kind,
    root,
    mixer,
    clips,
    get currentAction() {
      return currentAction;
    },
    set currentAction(v) {
      currentAction = v;
    },
    gatorUniforms,
    playClip,
    update: (dt: number) => {
      if (mixer) mixer.update(dt);
      if (gatorUniforms) gatorUniforms.uTime.value += dt;
    },
    dispose: () => {
      mixer?.stopAllAction();
      createdMaterials.forEach((m) => m.dispose());
    },
  };

  return inst;
}
