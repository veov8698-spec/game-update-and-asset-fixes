import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyWorldCurvatureToMaterial } from '../game/builders';
import { getBrasilToonGradientMap } from '../game/brasil/gfx';
import type { Built as BrasilBuilt } from '../game/brasil/vehicles';
import type {
  PooledTrafficVehicle,
  TrafficVehicleDef,
  TrafficVehicleKind,
} from './trafficVehicleLoader';

const CITY_PACK_URL = '/models/veiculos/city_cars_lowpoly.glb';

export interface CityVehicleSpec {
  id: string;
  nodeName: string;
  displayName: string;
  kind: TrafficVehicleKind;
  baseSpeedMs: number;
  wheelRadiusM: number;
  /** Escala para avenida clássica (Copacabana / Rio Clássico) */
  runnerScale: number;
  /** Escala para mapas BrasilWorld (Floripa / Minas) */
  brasilScale: number;
  /** Altura alvo em BrasilWorld para manter teto alinhado com VSPEC */
  brasilTargetHeight?: number;
  /** Categorias de BrasilWorld que podem usar este modelo */
  brasilTypes: string[];
}

export const CITY_VEHICLE_SPECS: CityVehicleSpec[] = [
  {
    id: 'city_pickup_gold',
    nodeName: 'CityCar_01_PickupGold',
    displayName: 'Picape Dourada Urbana',
    kind: 'car',
    baseSpeedMs: 13.6,
    wheelRadiusM: 0.36,
    runnerScale: 1.08,
    brasilScale: 1.0,
    brasilTypes: ['pickup', 'suv'],
  },
  {
    id: 'city_sedan_navy',
    nodeName: 'CityCar_02_SedanNavy',
    displayName: 'Sedã Azul Marinho',
    kind: 'car',
    baseSpeedMs: 15.2,
    wheelRadiusM: 0.34,
    runnerScale: 1.09,
    brasilScale: 1.0,
    brasilTargetHeight: 1.52,
    brasilTypes: ['sedan', 'taxi'],
  },
  {
    id: 'city_pickup_red',
    nodeName: 'CityCar_03_PickupRed',
    displayName: 'Picape Vermelha Turbo',
    kind: 'car',
    baseSpeedMs: 13.8,
    wheelRadiusM: 0.37,
    runnerScale: 1.07,
    brasilScale: 0.99,
    brasilTypes: ['pickup'],
  },
  {
    id: 'city_hatch_lime',
    nodeName: 'CityCar_04_HatchLime',
    displayName: 'Compacto Verde Limão',
    kind: 'car',
    baseSpeedMs: 14.4,
    wheelRadiusM: 0.33,
    runnerScale: 1.1,
    brasilScale: 0.94,
    brasilTargetHeight: 1.56,
    brasilTypes: ['hatch', 'beetle'],
  },
  {
    id: 'city_hatch_blue',
    nodeName: 'CityCar_05_HatchBlue',
    displayName: 'Hatch Azul Praiano',
    kind: 'car',
    baseSpeedMs: 15.0,
    wheelRadiusM: 0.33,
    runnerScale: 1.1,
    brasilScale: 1.02,
    brasilTargetHeight: 1.54,
    brasilTypes: ['hatch', 'beetle'],
  },
  {
    id: 'city_coupe_red',
    nodeName: 'CityCar_06_CoupeRed',
    displayName: 'Cupê Esportivo Vermelho',
    kind: 'car',
    baseSpeedMs: 17.4,
    wheelRadiusM: 0.34,
    runnerScale: 1.1,
    brasilScale: 1.04,
    brasilTargetHeight: 1.5,
    brasilTypes: ['sedan', 'hatch', 'taxi'],
  },
  {
    id: 'city_suv_sky',
    nodeName: 'CityCar_07_SuvSky',
    displayName: 'SUV Azul Celeste',
    kind: 'car',
    baseSpeedMs: 14.8,
    wheelRadiusM: 0.35,
    runnerScale: 1.1,
    brasilScale: 1.06,
    brasilTypes: ['suv', 'sedan'],
  },
  {
    id: 'city_coupe_white',
    nodeName: 'CityCar_08_CoupeWhite',
    displayName: 'Cupê Branco Veloz',
    kind: 'car',
    baseSpeedMs: 17.8,
    wheelRadiusM: 0.34,
    runnerScale: 1.1,
    brasilScale: 1.04,
    brasilTargetHeight: 1.48,
    brasilTypes: ['sedan', 'taxi'],
  },
  {
    id: 'city_hatch_mint',
    nodeName: 'CityCar_09_HatchMint',
    displayName: 'Hatch Menta Urbano',
    kind: 'car',
    baseSpeedMs: 14.9,
    wheelRadiusM: 0.33,
    runnerScale: 1.1,
    brasilScale: 1.01,
    brasilTargetHeight: 1.54,
    brasilTypes: ['hatch', 'beetle'],
  },
  {
    id: 'city_minivan_coral',
    nodeName: 'CityCar_10_MinivanCoral',
    displayName: 'Minivan Coral da Orla',
    kind: 'car',
    baseSpeedMs: 13.0,
    wheelRadiusM: 0.35,
    runnerScale: 1.08,
    brasilScale: 1.02,
    brasilTypes: ['kombi', 'van', 'suv'],
  },
  {
    id: 'city_van_yellow',
    nodeName: 'CityCar_11_VanYellow',
    displayName: 'Van Amarela Express',
    kind: 'car',
    baseSpeedMs: 12.2,
    wheelRadiusM: 0.38,
    runnerScale: 1.06,
    brasilScale: 0.96,
    brasilTypes: ['van', 'kombi', 'delivery'],
  },
  {
    id: 'city_bus_urban',
    nodeName: 'CityCar_12_BusCity',
    displayName: 'Ônibus Urbano Metropolitano',
    kind: 'bus',
    baseSpeedMs: 10.8,
    wheelRadiusM: 0.52,
    runnerScale: 0.96,
    brasilScale: 0.97,
    brasilTypes: ['bus', 'delivery'],
  },
];

const CITY_VEHICLE_MAP_IDS = new Set(['praia', 'favela', 'floripa', 'minas']);

export function shouldUseLowPolyCityVehicles(mapId: string): boolean {
  return CITY_VEHICLE_MAP_IDS.has(mapId);
}

interface ExtractedMeshPart {
  geometry: THREE.BufferGeometry;
  diffuseMap: THREE.Texture | null;
  baseColor: THREE.Color;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

interface CityVehicleTemplate {
  spec: CityVehicleSpec;
  bodyParts: ExtractedMeshPart[];
  wheelParts: ExtractedMeshPart[];
  width: number;
  height: number;
  length: number;
}

interface CityVehiclePack {
  byId: Map<string, CityVehicleTemplate>;
  byBrasilType: Map<string, CityVehicleTemplate[]>;
  ordered: CityVehicleTemplate[];
}

const canLoadInBrowser = (): boolean =>
  typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

let cachedPack: CityVehiclePack | null = null;
let packLoadPromise: Promise<CityVehiclePack | null> | null = null;

const smoothPrepared = new WeakSet<THREE.BufferGeometry>();
const toonMatCache = new Map<string, THREE.MeshToonMaterial>();
const outlineMatCache = new Map<string, THREE.MeshBasicMaterial>();
let sharedShadowMatFlat: THREE.MeshBasicMaterial | null = null;
let sharedShadowMatCurved: THREE.MeshBasicMaterial | null = null;
let sharedHeadlightMat: THREE.MeshBasicMaterial | null = null;

/**
 * Calcula normais suaves soldadas por posição para extrusão de contorno preto BackSide
 * sem rachaduras nas quinas low-poly.
 */
function prepareSmoothOutlineNormal(geo: THREE.BufferGeometry): void {
  if (smoothPrepared.has(geo)) return;
  const pos = geo.getAttribute('position');
  if (!pos) return;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const norm = geo.getAttribute('normal');
  if (!norm) return;

  const accum = new Map<string, [number, number, number]>();
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 160)},${Math.round(pos.getY(i) * 160)},${Math.round(pos.getZ(i) * 160)}`;
    const prev = accum.get(k);
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    if (prev) {
      prev[0] += nx;
      prev[1] += ny;
      prev[2] += nz;
    } else {
      accum.set(k, [nx, ny, nz]);
    }
  }

  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 160)},${Math.round(pos.getY(i) * 160)},${Math.round(pos.getZ(i) * 160)}`;
    const sum = accum.get(k)!;
    const len = Math.hypot(sum[0], sum[1], sum[2]) || 1;
    out[i * 3] = sum[0] / len;
    out[i * 3 + 1] = sum[1] / len;
    out[i * 3 + 2] = sum[2] / len;
  }
  geo.setAttribute('aCityOutlineN', new THREE.BufferAttribute(out, 3));
  smoothPrepared.add(geo);
}

function getCityToonMaterial(
  diffuseMap: THREE.Texture | null,
  baseColor: THREE.Color,
  curved: boolean,
): THREE.MeshToonMaterial {
  const texId = diffuseMap ? diffuseMap.uuid : `hex_${baseColor.getHexString()}`;
  const cacheKey = `${texId}_${curved ? 'c' : 'f'}`;
  const existing = toonMatCache.get(cacheKey);
  if (existing) return existing;

  if (diffuseMap) {
    diffuseMap.colorSpace = THREE.SRGBColorSpace;
    diffuseMap.anisotropy = 2;
    diffuseMap.needsUpdate = true;
  }

  const mat = new THREE.MeshToonMaterial({
    color: diffuseMap ? 0xffffff : baseColor.clone(),
    map: diffuseMap,
    gradientMap: getBrasilToonGradientMap(),
    emissive: new THREE.Color(0x18181f),
    emissiveIntensity: 0.16,
  });
  if (curved) applyWorldCurvatureToMaterial(mat);
  toonMatCache.set(cacheKey, mat);
  return mat;
}

function getCityOutlineMaterial(thickness: number, curved: boolean): THREE.MeshBasicMaterial {
  const extStr = thickness.toFixed(4);
  const key = `${extStr}_${curved ? 'c' : 'f'}`;
  const existing = outlineMatCache.get(key);
  if (existing) return existing;

  const mat = new THREE.MeshBasicMaterial({
    color: 0x0b0a0e,
    side: THREE.BackSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  if (curved) applyWorldCurvatureToMaterial(mat);

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : 'cityBase'}_cityOut_${extStr}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.vertexShader = `attribute vec3 aCityOutlineN;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec3 safeN = length(aCityOutlineN) > 0.001 ? normalize(aCityOutlineN) : (length(normal) > 0.001 ? normalize(normal) : vec3(0.0, 1.0, 0.0));
        transformed += safeN * (${extStr});
      }`,
    );
  };
  mat.needsUpdate = true;
  outlineMatCache.set(key, mat);
  return mat;
}

function getContactShadowMat(curved: boolean): THREE.MeshBasicMaterial {
  if (curved && sharedShadowMatCurved) return sharedShadowMatCurved;
  if (!curved && sharedShadowMatFlat) return sharedShadowMatFlat;

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 6, 32, 32, 31);
  grad.addColorStop(0, 'rgba(10, 8, 12, 0.72)');
  grad.addColorStop(0.68, 'rgba(10, 8, 12, 0.34)');
  grad.addColorStop(1, 'rgba(10, 8, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  if (curved) {
    applyWorldCurvatureToMaterial(mat);
    sharedShadowMatCurved = mat;
  } else {
    sharedShadowMatFlat = mat;
  }
  return mat;
}

function getHeadlightGlowMat(): THREE.MeshBasicMaterial {
  if (sharedHeadlightMat) return sharedHeadlightMat;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 240, 1.0)');
  grad.addColorStop(0.38, 'rgba(254, 240, 138, 0.85)');
  grad.addColorStop(1, 'rgba(251, 191, 36, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;

  sharedHeadlightMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return sharedHeadlightMat;
}

function buildHeadlightGlowGeometry(width: number, height: number, length: number): THREE.BufferGeometry {
  const glowRadius = Math.max(0.24, Math.min(0.46, width * 0.16));
  const xOff = width * 0.34;
  const yOff = Math.max(0.42, Math.min(0.92, height * 0.41));
  const zFront = length * 0.5 + 0.06;

  const left = new THREE.PlaneGeometry(glowRadius * 2, glowRadius * 2);
  left.translate(-xOff, yOff, zFront);
  const right = new THREE.PlaneGeometry(glowRadius * 2, glowRadius * 2);
  right.translate(xOff, yOff, zFront);
  const merged = mergeGeometries([left, right], false);
  left.dispose();
  right.dispose();
  return merged ?? new THREE.PlaneGeometry(glowRadius * 2, glowRadius * 2);
}

function extractMeshPart(mesh: THREE.Mesh): ExtractedMeshPart | null {
  const geo = mesh.geometry as THREE.BufferGeometry | undefined;
  if (!geo || !geo.getAttribute('position')) return null;
  prepareSmoothOutlineNormal(geo);

  const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const std = rawMat as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial | undefined;
  const diffuseMap = std && 'map' in std && std.map ? std.map : null;
  const baseColor =
    std && 'color' in std && std.color ? std.color.clone() : new THREE.Color(0xf4f4f5);

  return {
    geometry: geo,
    diffuseMap,
    baseColor,
    position: mesh.position.clone(),
    quaternion: mesh.quaternion.clone(),
    scale: mesh.scale.clone(),
  };
}

export function loadCityVehiclePack(): Promise<CityVehiclePack | null> {
  if (!canLoadInBrowser()) return Promise.resolve(null);
  if (cachedPack) return Promise.resolve(cachedPack);
  if (packLoadPromise) return packLoadPromise;

  packLoadPromise = (async (): Promise<CityVehiclePack | null> => {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(CITY_PACK_URL);
      gltf.scene.updateMatrixWorld(true);

      const nodeMap = new Map<string, THREE.Object3D>();
      gltf.scene.traverse((obj) => {
        if (obj.name) nodeMap.set(obj.name, obj);
      });

      const byId = new Map<string, CityVehicleTemplate>();
      const byBrasilType = new Map<string, CityVehicleTemplate[]>();
      const ordered: CityVehicleTemplate[] = [];
      const box = new THREE.Box3();
      const size = new THREE.Vector3();

      for (const spec of CITY_VEHICLE_SPECS) {
        const node = nodeMap.get(spec.nodeName);
        if (!node) continue;

        const bodyParts: ExtractedMeshPart[] = [];
        const wheelParts: ExtractedMeshPart[] = [];

        for (const child of node.children) {
          const isWheel = child.name.toLowerCase().includes('wheel');
          if (child instanceof THREE.Mesh) {
            const part = extractMeshPart(child);
            if (part) {
              if (isWheel) wheelParts.push(part);
              else bodyParts.push(part);
            }
          } else {
            child.traverse((sub) => {
              if (sub instanceof THREE.Mesh) {
                const part = extractMeshPart(sub);
                if (part) {
                  if (isWheel || sub.name.toLowerCase().includes('wheel')) wheelParts.push(part);
                  else bodyParts.push(part);
                }
              }
            });
          }
        }

        if (bodyParts.length === 0) continue;

        box.setFromObject(node);
        box.getSize(size);
        const tpl: CityVehicleTemplate = {
          spec,
          bodyParts,
          wheelParts,
          width: Math.max(1.4, size.x),
          height: Math.max(1.1, size.y),
          length: Math.max(3.0, size.z),
        };

        byId.set(spec.id, tpl);
        ordered.push(tpl);
        for (const bt of spec.brasilTypes) {
          const list = byBrasilType.get(bt) ?? [];
          list.push(tpl);
          byBrasilType.set(bt, list);
        }
      }

      if (ordered.length === 0) return null;
      cachedPack = { byId, byBrasilType, ordered };
      return cachedPack;
    } catch (err) {
      console.warn('[cityVehicleLoader] Falha ao carregar pack low-poly de veículos:', err);
      packLoadPromise = null;
      return null;
    }
  })();

  return packLoadPromise;
}

/** Pré-carrega o pack low-poly em segundo plano apenas nos mapas urbanos/litorâneos. */
export function preloadCityVehiclesForMap(mapId: string): void {
  if (!canLoadInBrowser()) return;
  if (!shouldUseLowPolyCityVehicles(mapId)) return;
  void loadCityVehiclePack();
}

/**
 * Monta um veículo low-poly com MeshToonMaterial + contorno preto suave BackSide
 * e pivôs de roda reais prontos para girar no eixo X.
 */
function buildVehicleMeshes(
  tpl: CityVehicleTemplate,
  scale: number,
  curved: boolean,
): {
  chassisGroup: THREE.Group;
  wheelPivots: THREE.Object3D[];
  outlineMeshes: THREE.Mesh[];
} {
  const chassisGroup = new THREE.Group();
  chassisGroup.scale.setScalar(scale);

  const bodyOutlineThick = tpl.spec.kind === 'bus' ? 0.036 : 0.028;
  const wheelOutlineThick = tpl.spec.kind === 'bus' ? 0.022 : 0.017;
  const bodyOutlineMat = getCityOutlineMaterial(bodyOutlineThick, curved);
  const wheelOutlineMat = getCityOutlineMaterial(wheelOutlineThick, curved);

  const wheelPivots: THREE.Object3D[] = [];
  const outlineMeshes: THREE.Mesh[] = [];

  for (const part of tpl.bodyParts) {
    const toonMat = getCityToonMaterial(part.diffuseMap, part.baseColor, curved);
    const mesh = new THREE.Mesh(part.geometry, toonMat);
    mesh.position.copy(part.position);
    mesh.quaternion.copy(part.quaternion);
    mesh.scale.copy(part.scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    chassisGroup.add(mesh);

    const outMesh = new THREE.Mesh(part.geometry, bodyOutlineMat);
    outMesh.position.copy(part.position);
    outMesh.quaternion.copy(part.quaternion);
    outMesh.scale.copy(part.scale);
    outMesh.castShadow = false;
    outMesh.receiveShadow = false;
    chassisGroup.add(outMesh);
    outlineMeshes.push(outMesh);
  }

  for (const wPart of tpl.wheelParts) {
    const toonMat = getCityToonMaterial(wPart.diffuseMap, wPart.baseColor, curved);
    const pivot = new THREE.Group();
    pivot.position.copy(wPart.position);
    pivot.quaternion.copy(wPart.quaternion);
    pivot.scale.copy(wPart.scale);

    const wheelMesh = new THREE.Mesh(wPart.geometry, toonMat);
    wheelMesh.castShadow = false;
    wheelMesh.receiveShadow = true;
    pivot.add(wheelMesh);

    const outWheel = new THREE.Mesh(wPart.geometry, wheelOutlineMat);
    outWheel.castShadow = false;
    outWheel.receiveShadow = false;
    pivot.add(outWheel);
    outlineMeshes.push(outWheel);

    chassisGroup.add(pivot);
    wheelPivots.push(pivot);
  }

  return { chassisGroup, wheelPivots, outlineMeshes };
}

function instantiatePooledCityVehicle(tpl: CityVehicleTemplate): PooledTrafficVehicle {
  const { spec } = tpl;
  const scale = spec.runnerScale;
  const width = tpl.width * scale;
  const height = tpl.height * scale;
  const length = tpl.length * scale;

  const def: TrafficVehicleDef = {
    id: spec.id,
    nodeName: spec.nodeName,
    displayName: spec.displayName,
    kind: spec.kind,
    baseSpeedMs: spec.baseSpeedMs,
    wheelRadiusM: spec.wheelRadiusM,
    scale,
  };

  const root = new THREE.Group();
  root.name = `city_traffic_${spec.id}`;

  const { chassisGroup, wheelPivots, outlineMeshes } = buildVehicleMeshes(tpl, scale, false);
  root.add(chassisGroup);

  const shadowGeo = new THREE.PlaneGeometry(width * 1.18, length * 1.06);
  const contactShadow = new THREE.Mesh(shadowGeo, getContactShadowMat(false));
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.025, 0);
  root.add(contactShadow);

  const headlightGeo = buildHeadlightGlowGeometry(width, height, length);
  const headlightMat = getHeadlightGlowMat().clone();
  headlightMat.opacity = 0.84;
  const headlights = new THREE.Mesh(headlightGeo, headlightMat);
  root.add(headlights);

  root.visible = false;

  const instance: PooledTrafficVehicle = {
    def,
    root,
    contactShadow,
    wheelPivots,
    halfWidth: (width * 0.85) / 2,
    halfLength: (length * 0.87) / 2,
    height,
    inUse: false,
    lane: 0,
    x: 0,
    z: -140,
    speedMs: def.baseSpeedMs,
    wheelAngle: 0,
    nearMissAwarded: false,
    honked: false,
    currentLod: 0,
    spinWheels(dt: number, groundSpeed: number) {
      if (instance.currentLod >= 2) return;
      const omega = (groundSpeed / def.wheelRadiusM) * dt;
      instance.wheelAngle = (instance.wheelAngle + omega) % (Math.PI * 2);
      for (let i = 0; i < wheelPivots.length; i++) {
        // Modelo aponta para +Z (contramão rumo ao jogador): rotação positiva em X gira o pneu para frente!
        wheelPivots[i].rotation.x = instance.wheelAngle;
      }
    },
    setVehicleLod(lod: 0 | 1 | 2) {
      if (instance.currentLod === lod) return;
      instance.currentLod = lod;
      const showOutline = lod === 0;
      for (let i = 0; i < outlineMeshes.length; i++) {
        outlineMeshes[i].visible = showOutline;
      }
      headlights.visible = lod <= 1 && headlightMat.opacity > 0.02;
    },
    setHeadlightIntensity(intensity: number) {
      const clamped = Math.max(0, Math.min(1, intensity));
      headlightMat.opacity = clamped;
      headlights.visible = instance.currentLod <= 1 && clamped > 0.02;
    },
  };

  return instance;
}

/**
 * Cria o pool otimizado com os 12 veículos low-poly cartoon + contorno preto
 * para Copacabana (`praia`) e Rio Clássico (`favela`).
 */
export async function createCityTrafficVehiclePool(): Promise<PooledTrafficVehicle[]> {
  const pack = await loadCityVehiclePack();
  if (!pack || pack.ordered.length === 0) return [];

  const pool: PooledTrafficVehicle[] = [];
  for (const tpl of pack.ordered) {
    pool.push(instantiatePooledCityVehicle(tpl));
  }
  return pool;
}

function applyTemplateToBrasilBuilt(
  built: BrasilBuilt,
  tpl: CityVehicleTemplate,
): void {
  if (built.group.userData.cityModel3d) return;

  // Remove os filhos procedurais antigos (mantém built.group, rotação Y e posição intactas)
  while (built.group.children.length > 0) {
    built.group.remove(built.group.children[0]);
  }
  built.wheels.length = 0;
  built.legs.length = 0;

  let scale = tpl.spec.brasilScale;
  if (tpl.spec.brasilTargetHeight && tpl.height > 0.4) {
    const hRatio = tpl.spec.brasilTargetHeight / tpl.height;
    scale = Math.max(0.88, Math.min(1.12, hRatio));
  }

  // BrasilWorld usa -Z como frente padrão (face = 0 vai em -Z; face = PI vem na contramão +Z).
  // Como city_cars_lowpoly.glb aponta para +Z, giramos modelPivot em PI no eixo Y!
  const modelPivot = new THREE.Group();
  modelPivot.name = `brasil_city3d_${tpl.spec.id}`;
  modelPivot.rotation.y = Math.PI;

  const { chassisGroup, wheelPivots } = buildVehicleMeshes(tpl, scale, true);
  modelPivot.add(chassisGroup);

  const w = tpl.width * scale;
  const l = tpl.length * scale;
  const shadowGeo = new THREE.PlaneGeometry(w * 1.16, l * 1.05);
  const shadow = new THREE.Mesh(shadowGeo, getContactShadowMat(true));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.03, 0);
  modelPivot.add(shadow);
  built.parts.contactShadow = shadow;

  built.group.add(modelPivot);
  for (let i = 0; i < wheelPivots.length; i++) {
    built.wheels.push(wheelPivots[i]);
  }
  built.group.userData.cityModel3d = true;
  built.group.userData.cityModelId = tpl.spec.id;
}

/**
 * Substitui o visual procedural de um veículo do BrasilWorld (Floripa / Minas) pelo modelo 3D
 * low-poly cartoon com contorno preto correspondente ao tipo e índice de variante.
 * Se o pack já estiver em cache, aplica de forma síncrona (frame 0); caso contrário, troca assim que carregar.
 */
export function attachCityVehicleModelToBrasilBuilt(
  built: BrasilBuilt,
  type: string,
  variantSeed: number,
): void {
  if (!canLoadInBrowser()) return;
  if (built.group.userData.cityModel3d || built.group.userData.cityModelPending) return;

  const pickTemplate = (pack: CityVehiclePack): CityVehicleTemplate => {
    const candidates = pack.byBrasilType.get(type);
    if (candidates && candidates.length > 0) {
      return candidates[Math.abs(variantSeed) % candidates.length];
    }
    const nonBus = pack.ordered.filter((t) => t.spec.kind !== 'bus');
    const list = nonBus.length > 0 ? nonBus : pack.ordered;
    return list[Math.abs(variantSeed) % list.length];
  };

  if (cachedPack) {
    applyTemplateToBrasilBuilt(built, pickTemplate(cachedPack));
    return;
  }

  built.group.userData.cityModelPending = true;
  void loadCityVehiclePack().then((pack) => {
    built.group.userData.cityModelPending = false;
    if (pack) {
      applyTemplateToBrasilBuilt(built, pickTemplate(pack));
    }
  });
}
