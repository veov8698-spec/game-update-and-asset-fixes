import { buildFallbackSurfer } from '../game/brasil/fallbackModels';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyWorldCurvatureToMaterial } from '../game/builders';
import { getBrasilToonGradientMap } from '../game/brasil/gfx';
import { initMeshSimplifier, simplifyIndexedAttributesInPlace } from '../game/meshSimplifier';
import { detectDevicePerformanceProfile } from './devicePerformance';
import type { AnimatedAnimalInstance } from './animalModelLoader';

/**
 * Modelos GLB feitos no Blender (scripts/blender): surfistas, jacaré e pilotos NPC.
 * Geometrias, texturas e materiais são compartilhados entre clones (nada é recriado por spawn).
 */
const GATOR_URL = '/models/animais/alligator/alligator.glb';
const cache = new Map<string, Promise<GLTF | null>>();
const matCache = new WeakMap<THREE.Material, THREE.MeshToonMaterial>();
const outlineCache = new Map<string, THREE.MeshBasicMaterial>();

function load(url: string): Promise<GLTF | null> {
  let p = cache.get(url);
  if (!p) {
    p = Promise.all([new GLTFLoader().loadAsync(url), initMeshSimplifier()])
      .then(([gltf]) => {
        const prof = detectDevicePerformanceProfile();
        if (prof.isMobile && prof.tier === 'low') {
          gltf.scene.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh && m.geometry && m.geometry.index && m.geometry.index.count > 6000) {
              simplifyIndexedAttributesInPlace(m.geometry, {
                targetRatio: 0.42,
                minTriangles: 1400,
                maxError: 0.01,
                lockBorder: true,
              });
            }
          });
        }
        return gltf;
      })
      .catch((err) => {
        console.warn(`[npcModels] falha ao carregar ${url}`, err);
        cache.delete(url);
        return null;
      });
    cache.set(url, p);
  }
  return p;
}

/** Contorno preto cartoon (casco invertido), expandido antes do skinning. */
function outlineMaterial(width: number, curved: boolean): THREE.MeshBasicMaterial {
  const key = `${width.toFixed(4)}_${curved}`;
  let m = outlineCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: 0x07050a, side: THREE.BackSide });
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n transformed += normalize(normal) * ${width.toFixed(5)};`,
      );
    };
    m.customProgramCacheKey = () => `npc_ink_${width.toFixed(5)}`;
    if (curved) applyWorldCurvatureToMaterial(m);
    outlineCache.set(key, m);
  }
  return m;
}

function toonify(root: THREE.Object3D, outline: number, curved: boolean): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  for (const mesh of meshes) {
    const src = mesh.material as THREE.MeshStandardMaterial;
    let toon = matCache.get(src);
    if (!toon) {
      if (src.map) src.map.colorSpace = THREE.SRGBColorSpace;
      toon = new THREE.MeshToonMaterial({ map: src.map, gradientMap: getBrasilToonGradientMap() });
      if (curved) applyWorldCurvatureToMaterial(toon);
      matCache.set(src, toon);
    }
    mesh.material = toon;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    const ink = outlineMaterial(outline, curved);
    let hull: THREE.Mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const skinned = mesh as THREE.SkinnedMesh;
      const s = new THREE.SkinnedMesh(skinned.geometry, ink);
      s.bind(skinned.skeleton, skinned.bindMatrix);
      s.position.copy(mesh.position);
      s.quaternion.copy(mesh.quaternion);
      s.scale.copy(mesh.scale);
      mesh.parent?.add(s);
      hull = s;
    } else {
      hull = new THREE.Mesh(mesh.geometry, ink);
      mesh.add(hull);
    }
    hull.userData.isOutlineMesh = true;
    hull.frustumCulled = false;
  }
}

export function preloadNpcModels(): void {
  if (typeof window === 'undefined') return;
  void load(GATOR_URL);
}

/**
 * Anexa um surfista (rig + animação de caminhada com a prancha) a um grupo.
 * O mixer avança sozinho quando a malha é desenhada.
 */
export function attachSurfer(
  target: THREE.Object3D,
  variant: number,
  opts: { height?: number; yaw?: number; curved?: boolean; onReady?: () => void } = {},
): void {
  if (typeof window === 'undefined') return;
  const id = 1 + (Math.abs(Math.floor(variant)) % 3);
  void load(`/models/npc/surfer_${id}.glb`).then((gltf) => {
    if (!gltf) {
      const fallback = buildFallbackSurfer(id - 1);
      toonify(fallback, 0.012, opts.curved !== false);
      fallback.scale.setScalar((opts.height ?? 1.9) / 1.8);
      fallback.rotation.y = opts.yaw ?? Math.PI;
      target.add(fallback);
      opts.onReady?.();
      return;
    }
    const model = SkeletonUtils.clone(gltf.scene) as THREE.Group;
    toonify(model, 0.012, opts.curved !== false);
    model.scale.setScalar((opts.height ?? 1.9) / 1.8);
    model.rotation.y = opts.yaw ?? Math.PI;
    const mixer = new THREE.AnimationMixer(model);
    if (gltf.animations[0]) {
      const action = mixer.clipAction(gltf.animations[0]);
      action.play();
      action.time = Math.random() * gltf.animations[0].duration;
    }
    let last = performance.now();
    let skinned: THREE.SkinnedMesh | null = null;
    model.traverse((o) => {
      if (!skinned && (o as THREE.SkinnedMesh).isSkinnedMesh && !o.userData.isOutlineMesh) skinned = o as THREE.SkinnedMesh;
    });
    const driver = skinned as THREE.SkinnedMesh | null;
    if (driver) {
      driver.onBeforeRender = () => {
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (dt > 0.001) mixer.update(dt);
      };
    }
    target.add(model);
    opts.onReady?.();
  });
}

/** Jacaré-açu 3D: mandíbula articulada (uBite), cauda ondulando (uSwim). */
export async function createGator(opts?: { curved?: boolean; scale?: number }): Promise<AnimatedAnimalInstance | null> {
  const gltf = await load(GATOR_URL);
  if (!gltf) return null;
  const model = gltf.scene.clone(true);
  toonify(model, 0.026, opts?.curved !== false);
  model.scale.setScalar(opts?.scale ?? 1);
  const root = new THREE.Group();
  root.name = 'animal3d_alligator';
  root.add(model);
  const jaw = model.getObjectByName('GatorJaw');
  const tail1 = model.getObjectByName('GatorTail1');
  const tail2 = model.getObjectByName('GatorTail2');
  const uniforms = { uTime: { value: 0 }, uSwim: { value: 1 }, uBite: { value: 0 }, uLunge: { value: 0 } };

  return {
    kind: 'alligator',
    root,
    mixer: null,
    clips: new Map(),
    currentAction: null,
    gatorUniforms: uniforms,
    playClip: () => false,
    update: (dt: number) => {
      uniforms.uTime.value += dt;
      const t = uniforms.uTime.value;
      const swim = uniforms.uSwim.value;
      const open = THREE.MathUtils.clamp(uniforms.uBite.value, 0, 1.2);
      if (jaw) jaw.rotation.x = -(0.08 + open * 0.62);
      if (tail1) tail1.rotation.y = Math.sin(t * 3.4 * swim) * 0.22;
      if (tail2) tail2.rotation.y = Math.sin(t * 3.4 * swim - 1.1) * 0.34;
    },
    dispose: () => {
      root.removeFromParent();
    },
  };
}
