import { applyCartoonWater } from './water';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyWorldCurvatureToMaterial, worldCurveUniforms } from '../builders';
import type { BrasilMapConfig, RoadKind, ShoulderKind } from './maps';
import type { VergeShadows } from './contactShadows';

export type Rng = () => number;
export const mulberry32 = (seed: number): Rng => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
export const pick = <T,>(r: Rng, arr: readonly T[]): T => arr[Math.floor(r() * arr.length) % arr.length];
export const range = (r: Rng, a: number, b: number) => a + (b - a) * r();
export const shade = (hex: number, f: number): number => {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return c.getHex();
};
export const mixHex = (a: number, b: number, t: number): number => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

const hasDom = typeof document !== 'undefined';
const makeCanvas = (w: number, h: number): HTMLCanvasElement | null => {
  if (!hasDom) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/* ------------------------------------------------------------------ */
/* MATERIAIS COMPARTILHADOS (cel-shading cartoon + contorno preto)       */
/* ------------------------------------------------------------------ */
export type MatKind = 'solid' | 'leaf' | 'glass' | 'glow' | 'water';

let _brasilToonGrad: THREE.DataTexture | null = null;
/** Rampa toon de 4 tons bem contrastados (mesmo padrão cartoon da Vila Tropical / Praia). */
export function getBrasilToonGradientMap(): THREE.DataTexture {
  if (_brasilToonGrad) return _brasilToonGrad;
  const steps = new Uint8Array([
    132, 132, 132, 255,
    182, 182, 182, 255,
    226, 226, 226, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(steps, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _brasilToonGrad = tex;
  return tex;
}

const matSets: Record<string, Record<MatKind, THREE.Material>> = {};
/** curved=true: materiais seguem a curvatura de horizonte do mundo; false: fundo fixo (horizonte). */
export function getBrasilMats(curved = true): Record<MatKind, THREE.Material> {
  const key = curved ? 'c' : 'f';
  if (matSets[key]) return matSets[key];
  const gradientMap = getBrasilToonGradientMap();
  const solid = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap });
  const leaf = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap, side: THREE.DoubleSide });
  const glass = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap, emissive: 0x1e486c, emissiveIntensity: 0.34 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  const water = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap });
  applyCartoonWater(water);
  if (curved) [solid, leaf, glass, glow, water].forEach((m) => applyWorldCurvatureToMaterial(m));
  matSets[key] = { solid, leaf, glass, glow, water };
  return matSets[key];
}

const smoothHullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/**
 * Gera uma cópia da geometria base com normais médias soldadas por posição espacial,
 * garantindo que o contorno preto BackSide extrude contínuo e sem frestas em quinas de caixas/cilindros.
 */
export function getSmoothBrasilHullGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const hit = smoothHullCache.get(geo);
  if (hit) return hit;
  let cloned = geo.clone();
  if (cloned.index) cloned = cloned.toNonIndexed();
  if (cloned.attributes.uv) cloned.deleteAttribute('uv');
  if (cloned.attributes.uv1) cloned.deleteAttribute('uv1');
  if (cloned.attributes.color) cloned.deleteAttribute('color');
  if (!cloned.getAttribute('normal')) cloned.computeVertexNormals();
  const pos = cloned.getAttribute('position');
  const norm = cloned.getAttribute('normal');
  if (pos && norm) {
    const accum = new Map<string, [number, number, number]>();
    for (let i = 0; i < pos.count; i++) {
      const k = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
      const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);
      const prev = accum.get(k);
      if (prev) { prev[0] += nx; prev[1] += ny; prev[2] += nz; }
      else accum.set(k, [nx, ny, nz]);
    }
    for (let i = 0; i < pos.count; i++) {
      const k = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
      const sum = accum.get(k)!;
      const len = Math.hypot(sum[0], sum[1], sum[2]) || 1;
      norm.setXYZ(i, sum[0] / len, sum[1] / len, sum[2] / len);
    }
    norm.needsUpdate = true;
  }
  smoothHullCache.set(geo, cloned);
  return cloned;
}

const inkHullMatCache: Record<string, THREE.ShaderMaterial> = {};
/**
 * Contorno preto cartoon consistente em espaço de tela (mesmo shader da Vila Tropical / Copacabana),
 * compatível com a curvatura de horizonte do mundo.
 */
export function getBrasilInkHullMat(curved = true, variant: 'scenery' | 'prop' | 'backdrop' = 'scenery'): THREE.ShaderMaterial {
  const key = `${curved ? 'c' : 'f'}_${variant}`;
  if (inkHullMatCache[key]) return inkHullMatCache[key];
  const outlineSize = variant === 'prop' ? 0.0062 : variant === 'backdrop' ? 0.0022 : 0.0044;
  const minDistScale = variant === 'backdrop' ? 0.24 : 0.28;
  const maxDistScale = variant === 'prop' ? 1.12 : 0.98;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uInkColor: { value: new THREE.Color(0x111014) },
      uOutlineSize: { value: outlineSize },
    },
    side: THREE.BackSide,
    depthWrite: true,
    transparent: false,
    fog: false,
    vertexShader: `
      uniform float uOutlineSize;
      void main() {
        vec3 transformed = position;
        #include <project_vertex>
        vec3 viewNorm = normalize(normalMatrix * normal);
        float xyLen = length(viewNorm.xy);
        vec2 viewDir = xyLen > 0.001 ? (viewNorm.xy / xyLen) * smoothstep(0.0, 0.22, xyLen) : vec2(0.0);
        float aspectInv = abs(projectionMatrix[1][1]) > 0.0001
          ? abs(projectionMatrix[0][0] / projectionMatrix[1][1])
          : 1.0;
        float distScale = clamp(20.0 / max(4.0, -mvPosition.z), ${minDistScale.toFixed(2)}, ${maxDistScale.toFixed(2)});
        float farAtten = 1.0 - smoothstep(75.0, 195.0, -mvPosition.z);
        float ndcThick = uOutlineSize * distScale * mix(0.45, 1.0, farAtten);
        if (gl_Position.w > 0.05) {
          gl_Position.xy += vec2(viewDir.x * aspectInv, viewDir.y) * ndcThick * gl_Position.w;
          gl_Position.z += 0.00024 * gl_Position.w;
        }
      }
    `,
    fragmentShader: `
      uniform vec3 uInkColor;
      void main() {
        gl_FragColor = vec4(uInkColor, 1.0);
      }
    `,
  });
  mat.userData.skipColorGrade = true;
  if (curved) applyWorldCurvatureToMaterial(mat);
  inkHullMatCache[key] = mat;
  return mat;
}

const inkLineMatCache: Record<string, THREE.LineBasicMaterial> = {};
export function getBrasilInkLineMat(curved = true): THREE.LineBasicMaterial {
  const key = curved ? 'c' : 'f';
  if (inkLineMatCache[key]) return inkLineMatCache[key];
  const mat = new THREE.LineBasicMaterial({ color: 0x111014, transparent: true, opacity: 0.8 });
  mat.userData.skipColorGrade = true;
  if (curved) applyWorldCurvatureToMaterial(mat);
  inkLineMatCache[key] = mat;
  return mat;
}

/** Adiciona um contorno preto BackSide cartoon diretamente a uma Mesh avulsa (rodas, patas, jacaré, aves). */
export function attachBrasilCartoonHull(mesh: THREE.Mesh, curved = true, variant: 'scenery' | 'prop' | 'backdrop' = 'prop'): THREE.Mesh {
  const hull = new THREE.Mesh(getSmoothBrasilHullGeo(mesh.geometry), getBrasilInkHullMat(curved, variant));
  hull.userData.isOutlineMesh = true;
  hull.castShadow = false;
  hull.receiveShadow = false;
  mesh.add(hull);
  return hull;
}

const _sunbeamMatCache = new Map<string, THREE.ShaderMaterial>();
/**
 * Material compartilhado para raios de luz volumétricos ("god rays" / "sun shafts") atravessando copas e frestas.
 * Zero-GC, compatível com Node headless (sem DOM), aditivo suave sem estourar o brilho, sensível à altura do sol
 * e horário do dia (worldCurveUniforms), curvo no horizonte e sem contorno preto.
 */
export function getBiomeSunbeamMat(
  topHex = 0xfff2b2,
  botHex = 0xa8ec7e,
  opacity = 0.21,
): THREE.ShaderMaterial {
  const key = `${topHex.toString(16)}_${botHex.toString(16)}_${opacity.toFixed(3)}`;
  const cached = _sunbeamMatCache.get(key);
  if (cached) return cached;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(topHex) },
      uBotColor: { value: new THREE.Color(botHex) },
      uOpacity: { value: opacity },
      uDay: worldCurveUniforms.uSunActiveOpacity,
      uTime: worldCurveUniforms.uPalmWindTime,
      uSunPos: worldCurveUniforms.uSunWorldPos,
      uGold: worldCurveUniforms.uSunsetOrangeMix,
      uNight: worldCurveUniforms.uNightDarknessMix,
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vDist;
      varying float vGrazing;
      void main() {
        vUv = uv;
        vec3 transformed = position;
        #include <project_vertex>
        vDist = -mvPosition.z;
        vec3 vNorm = normalize(normalMatrix * normal);
        vec3 vDir = normalize(-mvPosition.xyz);
        vGrazing = smoothstep(0.08, 0.52, abs(dot(vNorm, vDir)));
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vDist;
      varying float vGrazing;
      uniform vec3 uTopColor;
      uniform vec3 uBotColor;
      uniform vec3 uSunPos;
      uniform float uOpacity, uDay, uTime, uGold, uNight;
      void main() {
        // Perfil lateral macio + estrias vivas de luz filtrada por folhas ao vento
        float across = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
        float softSide = pow(max(0.0, across), 1.75);
        float shimmer = 0.70
          + 0.20 * sin(vUv.x * 21.0 + uTime * 0.55 + vUv.y * 2.4)
          + 0.10 * cos(vUv.x * 11.0 - uTime * 0.38);
        // Fade suave na copa e próximo ao chão
        float topFade = 1.0 - smoothstep(0.70, 1.0, vUv.y);
        float botFade = smoothstep(0.0, 0.36, vUv.y);
        // Atenuação próxima à câmera e no horizonte distante
        float nearFade = smoothstep(5.0, 13.5, vDist);
        // Atenua a faixa na altura dos veículos para preservar as silhuetas.
        float laneFade = mix(0.24, 1.0, smoothstep(0.08, 0.26, vUv.y));
        float farFade = 1.0 - smoothstep(25.0, 76.0, vDist);
        // Variação natural conforme altura do sol sem estourar brilho
        float sunElev = clamp(uSunPos.y / 62.0, 0.32, 1.06);
        float dayEnvelope = clamp(uDay, 0.0, 1.0) * (1.0 - 0.92 * clamp(uNight, 0.0, 1.0)) * sunElev;
        if (uOpacity > .27) {
          float t = vUv.x + .013*sin(uTime*.67 + vUv.y*2.);
          float gaps = sin(14.*t) + .54*cos(31.*t+.3*uTime) + .23*sin(73.*t);
          shimmer = (.35+.65*smoothstep(-.8,.65,gaps)) * (.76+.42*vUv.y);
          topFade = 1.-smoothstep(.73,.99,vUv.y);
          botFade = smoothstep(.0,.19,vUv.y);
        }
        float alpha = softSide * shimmer * topFade * botFade * nearFade * laneFade * farFade * vGrazing * uOpacity * dayEnvelope;
        alpha = min(alpha, 0.26);
        vec3 baseCol = mix(uBotColor, uTopColor, smoothstep(0.12, 0.86, vUv.y));
        vec3 sunsetTint = vec3(1.0, 0.68, 0.36);
        vec3 col = mix(baseCol, baseCol * sunsetTint * 1.12, clamp(uGold, 0.0, 1.0) * 0.75);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  mat.userData.skipColorGrade = true;
  applyWorldCurvatureToMaterial(mat);
  _sunbeamMatCache.set(key, mat);
  return mat;
}

let _sunDustMat: THREE.ShaderMaterial | null = null;
/**
 * Material compartilhado Zero-GC para partículas suspensas douradas (pólen / poeira florestal iluminada pelo sol).
 * Animado 100% em vertex shader com curvatura completa do horizonte.
 */
export function getBrasilSunDustMat(): THREE.ShaderMaterial {
  if (_sunDustMat) return _sunDustMat;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    uniforms: {
      uTime: worldCurveUniforms.uPalmWindTime,
      uDay: worldCurveUniforms.uSunActiveOpacity,
      uGold: worldCurveUniforms.uSunsetOrangeMix,
      uNight: worldCurveUniforms.uNightDarknessMix,
      uWorldCurveY: worldCurveUniforms.uWorldCurveY,
      uWorldCurveX: worldCurveUniforms.uWorldCurveX,
      uCurveStartZ: worldCurveUniforms.uCurveStartZ,
      uLadeiraSlope: worldCurveUniforms.uLadeiraSlope,
      uRoadWindPhase: worldCurveUniforms.uRoadWindPhase,
      uInfernoMapMix: worldCurveUniforms.uInfernoMapMix,
    },
    vertexShader: `
      attribute vec3 aSeed;
      attribute vec3 color;
      uniform float uTime;
      uniform float uWorldCurveY, uWorldCurveX, uCurveStartZ, uLadeiraSlope, uRoadWindPhase, uInfernoMapMix;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = color;
        float ph = aSeed.x * 6.2831853;
        float spd = 0.45 + aSeed.y * 0.65;
        vec3 localPos = position;
        localPos.x += sin(uTime * spd + ph) * 0.55 + cos(uTime * 0.31 + ph * 1.7) * 0.25;
        localPos.y += sin(uTime * (spd * 0.72) + ph * 1.3) * 0.42 + fract(uTime * 0.045 + aSeed.y) * 0.65;
        localPos.z += cos(uTime * (spd * 0.64) - ph) * 0.48;

        vec4 wp = modelMatrix * vec4(localPos, 1.0);
        float curveDist = max(0.0, -(wp.z - uCurveStartZ));
        float curveDistSq = curveDist * curveDist;
        float ladeiraBowl = 4.2 * smoothstep(14.0, 108.0, curveDist) * (1.0 - 0.14 * smoothstep(108.0, 175.0, curveDist));
        float sCurveNear = sin(curveDist * 0.032 + uRoadWindPhase) * 1.95 * smoothstep(16.0, 78.0, curveDist) * uLadeiraSlope;
        float sCurveFar = cos(curveDist * 0.016 - uRoadWindPhase * 0.65) * 1.45 * smoothstep(48.0, 165.0, curveDist) * uLadeiraSlope;
        float beachDropY = -(uWorldCurveY * curveDistSq * 0.16 + ladeiraBowl * uLadeiraSlope);
        float beachShiftX = uWorldCurveX * curveDistSq + sCurveNear + sCurveFar;
        wp.y += mix(beachDropY, 0.0, uInfernoMapMix);
        wp.x += mix(beachShiftX, 0.0, uInfernoMapMix);

        vec4 mvPos = viewMatrix * wp;
        float dist = -mvPos.z;
        float twinkle = 0.55 + 0.45 * sin(uTime * (1.8 + aSeed.y * 1.9) + ph * 2.3);
        float nearFade = smoothstep(2.5, 9.0, dist);
        float farFade = 1.0 - smoothstep(42.0, 118.0, dist);
        vAlpha = twinkle * nearFade * farFade;
        float ptSize = (18.0 + 20.0 * aSeed.z) / max(3.5, dist);
        gl_PointSize = clamp(ptSize, 1.4, 7.5);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uDay, uGold, uNight;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - vec2(0.5);
        float r2 = dot(d, d);
        if (r2 > 0.25) discard;
        float radial = pow(1.0 - r2 * 4.0, 1.85);
        float dayVis = clamp(uDay, 0.0, 1.0) * (1.0 - 0.88 * clamp(uNight, 0.0, 1.0));
        float a = radial * vAlpha * dayVis * 0.44;
        vec3 warm = mix(vColor, vec3(1.0, 0.72, 0.34), clamp(uGold, 0.0, 1.0) * 0.65);
        gl_FragColor = vec4(warm, a);
      }
    `,
  });
  mat.userData.skipColorGrade = true;
  _sunDustMat = mat;
  return mat;
}

/** Cria nuvem leve de partículas douradas iluminadas pelo sol para slots vegetados (1 draw call Zero-GC). */
export function buildBrasilSunDustPoints(
  seed: number,
  count: number,
  xMin: number,
  xMax: number,
  zMin: number,
  zMax: number,
  yMin = 0.7,
  yMax = 6.2,
  tintHex = 0xffe896,
): THREE.Points {
  const r = mulberry32(seed);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const baseC = new THREE.Color(tintHex);
  const altC = new THREE.Color(0xcff796);
  const tmpC = new THREE.Color();
  for (let i = 0; i < count; i++) {
    positions[i * 3] = xMin + r() * (xMax - xMin);
    positions[i * 3 + 1] = yMin + r() * (yMax - yMin);
    positions[i * 3 + 2] = zMin + r() * (zMax - zMin);
    seeds[i * 3] = r();
    seeds[i * 3 + 1] = r();
    seeds[i * 3 + 2] = r();
    tmpC.copy(baseC).lerp(altC, r() * 0.35);
    colors[i * 3] = tmpC.r;
    colors[i * 3 + 1] = tmpC.g;
    colors[i * 3 + 2] = tmpC.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const pts = new THREE.Points(geo, getBrasilSunDustMat());
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  pts.userData.isSunDust = true;
  return pts;
}

let _canopyRoadShadowMat: THREE.ShaderMaterial | null = null;
/**
 * Material compartilhado Zero-GC para sombras naturais das copas das árvores e coqueiros projetadas na pista.
 * Segue a curvatura do horizonte (applyWorldCurvatureToMaterial), sem z-fighting (polygonOffset + depthWrite:false)
 * e com frestas orgânicas de luz solar animadas sutilmente pelo vento nas folhas.
 */
export function getCanopyRoadShadowMat(): THREE.ShaderMaterial {
  if (_canopyRoadShadowMat) return _canopyRoadShadowMat;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
    fog: false,
    uniforms: {
      uTime: worldCurveUniforms.uPalmWindTime,
      uDay: worldCurveUniforms.uSunActiveOpacity,
      uGold: worldCurveUniforms.uSunsetOrangeMix,
      uNight: worldCurveUniforms.uNightDarknessMix,
    },
    vertexShader: `
      attribute vec3 color;
      attribute vec2 aShadowMeta;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec2 vMeta;
      varying float vDist;
      void main() {
        vUv = uv;
        vColor = color;
        vMeta = aShadowMeta;
        vec3 transformed = position;
        #include <project_vertex>
        vDist = -mvPosition.z;
      }
    `,
    fragmentShader: `
      uniform float uTime, uDay, uGold, uNight;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec2 vMeta;
      varying float vDist;
      void main() {
        vec2 p = (vUv - vec2(0.5)) * 2.0;
        float ph = vMeta.x * 6.2831853;
        float style = vMeta.y; // 0 = copa frondosa, 0.5 = galhos + copa, 1.0 = leque de palmeira/coqueiro
        float sway = 0.055 * sin(uTime * 1.45 + ph);
        vec2 q = vec2(p.x + sway * (0.5 + 0.5 * p.y), p.y + 0.035 * cos(uTime * 1.15 - ph));
        float r = length(q);
        float ang = atan(q.y, q.x);

        // Silhueta lobada de copa frondosa com frestas solares ("dappled light")
        float lobes = 1.0
          + 0.16 * sin(ang * 5.0 + ph)
          + 0.11 * cos(ang * 8.0 - ph * 1.4)
          + 0.07 * sin(ang * 13.0 + uTime * 0.7);
        float edge = 0.028 + 0.068 * smoothstep(12.0, 55.0, vDist);
        float broadCrown = 1.0 - smoothstep(0.68 - edge, 0.68 + edge, r / lobes);
        float leafCells = 0.5 + 0.5 * sin(q.x * 9.5 + ph + sin(q.y * 8.5 + uTime * 0.95));
        float leafCells2 = 0.5 + 0.5 * cos(q.y * 11.5 - ph * 1.3 + cos(q.x * 10.0 - uTime * 0.8));
        float dappledGaps = smoothstep(0.37, 0.52, leafCells * 0.56 + leafCells2 * 0.44);
        float treeMask = broadCrown * mix(0.21, 1.0, dappledGaps);
        // Galho tronco-copa projetado da margem
        float branchSpine = (1.0 - smoothstep(0.033, 0.075, abs(q.y - 0.14 * sin(q.x * 3.2 + ph))))
          * (1.0 - smoothstep(0.15, 0.98, abs(q.x)));
        treeMask = max(treeMask, branchSpine * 0.68 * step(0.2, 1.0 - style));

        // Silhueta radial de folhas penadas de coqueiro/palmeira/buriti
        float palmFronds = pow(0.5 + 0.5 * cos(ang * 7.0 + ph + 0.35 * r + sway * 2.4), 2.1);
        float palmArch = 1.0 - smoothstep(0.18 - edge, 0.18 + edge, r - 0.67 * palmFronds);
        float leaflets = smoothstep(-0.88, -0.25, cos(r * 48.0 - palmFronds * 3.0));
        float palmCore = 1.0 - smoothstep(0.0, 0.26, r);
        float palmMask = max(palmCore * 0.78, palmArch * mix(0.52, 0.95, leaflets));

        float mask = mix(treeMask, palmMask, smoothstep(0.55, 0.95, style));
        if (mask < 0.015) discard;

        float farFade = 1.0 - smoothstep(68.0, 145.0, vDist);
        float dayStrength = clamp(uDay, 0.0, 1.0) * (1.0 - 0.82 * clamp(uNight, 0.0, 1.0));
        float opacity = mask * farFade * (0.04 + 0.235 * dayStrength);
        vec3 shadowTint = mix(vColor, vColor * vec3(0.86, 0.80, 1.10), clamp(uGold, 0.0, 1.0) * 0.55);
        gl_FragColor = vec4(shadowTint, clamp(opacity, 0.0, 0.44));
      }
    `,
  });
  mat.userData.skipColorGrade = true;
  applyWorldCurvatureToMaterial(mat);
  _canopyRoadShadowMat = mat;
  return mat;
}

export interface CanopyShadowPatchSpec {
  x: number;
  y?: number;
  z: number;
  w: number;
  d: number;
  ry?: number;
  seed: number;
  /** 0 = copa frondosa, 0.5 = copa+galho, 1.0 = palmeira/coqueiro */
  style?: number;
  colorHex?: number;
}

/** Gera BufferGeometry fundida (1 draw call, zero PlaneGeometry solto) para sombras de copa na estrada. */
export function buildMergedCanopyShadowGeo(patches: readonly CanopyShadowPatchSpec[]): THREE.BufferGeometry | null {
  if (!patches.length) return null;
  const n = patches.length;
  const positions = new Float32Array(n * 4 * 3);
  const uvs = new Float32Array(n * 4 * 2);
  const colors = new Float32Array(n * 4 * 3);
  const metas = new Float32Array(n * 4 * 2);
  const centers = new Float32Array(n * 4);
  const indices: number[] = [];
  const col = new THREE.Color();

  for (let i = 0; i < n; i++) {
    const p = patches[i];
    const hw = p.w * 0.5;
    const hd = p.d * 0.5;
    const y = p.y ?? 0.02;
    const c = Math.cos(p.ry ?? 0);
    const s = Math.sin(p.ry ?? 0);
    col.setHex(p.colorHex ?? 0x10241c);
    const corners: ReadonlyArray<readonly [number, number, number, number]> = [
      [-hw, -hd, 0, 1],
      [hw, -hd, 1, 1],
      [-hw, hd, 0, 0],
      [hw, hd, 1, 0],
    ];
    const vBase = i * 4;
    centers.fill(p.z, vBase, vBase + 4);
    for (let k = 0; k < 4; k++) {
      const [lx, lz, u, v] = corners[k];
      const wx = p.x + lx * c + lz * s;
      const wz = p.z - lx * s + lz * c;
      const idx3 = (vBase + k) * 3;
      const idx2 = (vBase + k) * 2;
      positions[idx3] = wx;
      positions[idx3 + 1] = y;
      positions[idx3 + 2] = wz;
      uvs[idx2] = u;
      uvs[idx2 + 1] = v;
      colors[idx3] = col.r;
      colors[idx3 + 1] = col.g;
      colors[idx3 + 2] = col.b;
      metas[idx2] = p.seed;
      metas[idx2 + 1] = p.style ?? 0;
    }
    indices.push(vBase, vBase + 2, vBase + 1, vBase + 1, vBase + 2, vBase + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aPatchZ', new THREE.BufferAttribute(centers, 1));
  geo.setAttribute('aShadowMeta', new THREE.BufferAttribute(metas, 2));
  geo.setIndex(indices);
  return geo;
}

export type CanopyRoadLightingGroup = THREE.Group & {
  update: (distance: number, elapsed?: number) => void;
  dispose: () => void;
};

/**
 * Helper exportável para pistas clássicas ('favela', 'praia') e regionais:
 * cria grupo autônomo Zero-GC (sombras das copas projetadas no asfalto + feixes solares volumétricos
 * + partículas douradas suspensas) com scroll contínuo em GPU via `.update(playerState.distance)`.
 */
export function buildCanopyRoadLighting(mapId: string, compact = false): CanopyRoadLightingGroup {
  const group = new THREE.Group() as CanopyRoadLightingGroup;
  group.name = `CanopyRoadLighting_${mapId}`;
  if (mapId === 'inferno') {
    group.update = () => {};
    group.dispose = () => {};
    return group;
  }

  const LOOP_SPAN = 180;
  const Z_START = 18;
  const uScrollZ = { value: 0 };
  const r = mulberry32(mapId.length * 1777 + (mapId.charCodeAt(0) || 99) * 313);

  const isCoastal = mapId === 'praia' || mapId === 'floripa' || mapId === 'lencois';
  const jungle = mapId === 'amazonia';
  const isDenseForest = jungle || mapId === 'pantanal';
  const isArid = mapId === 'sertao' || mapId === 'pampa';
  // O dossel da Amazônia cobre o centro da estrada. Nos demais mapas
  // a projeção vem exclusivamente das árvores e postes de cada trecho.
  const shadowCount = jungle ? (compact ? 32 : 42) : 0;
  const sunBiasX = isDenseForest ? .55 : -.65;
  const patches: CanopyShadowPatchSpec[] = [];
  for (let i = 0; i < shadowCount; i++) {
    patches.push({
      x: range(r,-4.2,4.2), y: .019 + (i%3)*.0015,
      z: Z_START - ((i + .35*r()) / shadowCount) * LOOP_SPAN,
      w: range(r,12,17), d: range(r,9,14),
      ry: r()*Math.PI*2, seed: r(), style: .45, colorHex: 0x0d2618,
    });
  }

  const disposables: Array<{ dispose: () => void }> = [];

  // O clone de ShaderMaterial copia os valores. Mantenha o relógio, a curva e o sol
  // ligados aos uniforms globais, isolando apenas a rolagem de cada partida.
  const scrollingMaterial = (template: THREE.ShaderMaterial) => {
    const mat = template.clone();
    mat.uniforms = { ...template.uniforms, uLoopScrollZ: uScrollZ };
    return mat;
  };
  const injectGpuLoopZ = (mat: THREE.ShaderMaterial, beam = false) => {
    mat.uniforms.uSunPos = worldCurveUniforms.uSunWorldPos;
    // Reciclar pelo centro mantém os quatro vértices do mesmo lado da emenda.
    mat.vertexShader =
      `attribute float aPatchZ; uniform float uLoopScrollZ; uniform vec3 uSunPos;\n` +
      mat.vertexShader.replace(
        'vec3 transformed = position;',
        `vec3 transformed = position;
        float center = mod(aPatchZ + uLoopScrollZ + ${LOOP_SPAN - Z_START}.0, ${LOOP_SPAN}.0) - ${LOOP_SPAN - Z_START}.0;
        transformed.z += center - aPatchZ;
        float lightSlope = clamp(uSunPos.x / 135.0, -1.0, 1.0);
        transformed.x += lightSlope * ${beam ? '(position.y - 5.0) * 0.42' : '-1.65'};`,
      );
    applyWorldCurvatureToMaterial(mat);
  };

  const shadowGeo = buildMergedCanopyShadowGeo(patches);
  if (shadowGeo) {
    const shadowMat = scrollingMaterial(getCanopyRoadShadowMat());
    shadowMat.userData.skipColorGrade = true;
    injectGpuLoopZ(shadowMat);
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.name = 'CanopyRoadShadows';
    shadowMesh.frustumCulled = false;
    shadowMesh.castShadow = false;
    shadowMesh.receiveShadow = false;
    shadowMesh.renderOrder = 1;
    shadowMesh.userData.isCanopyShadow = true;
    group.add(shadowMesh);
    disposables.push(shadowGeo, shadowMat);
  }

  // Feixes solares volumétricos inclinados sobre o corredor da avenida
  const beamCount = jungle ? (compact ? 11 : 16) : isDenseForest ? (compact ? 9 : 16) : isArid ? (compact ? 3 : 6) : compact ? 5 : 10;
  const beamGeos: THREE.BufferGeometry[] = [];
  const baseBeamPlane = new THREE.PlaneGeometry(1, 1, 1, 1);
  const tiltZ = jungle ? -0.72 : sunBiasX >= 0 ? -0.18 : 0.18;
  for (let i = 0; i < beamCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const bx = jungle ? range(r, .4, 7.8) : side * range(r, 3.4, 6.4);
    const bz = Z_START - ((i + 0.5) / beamCount) * LOOP_SPAN + range(r, -3.2, 3.2);
    const beamH = range(r, 12.5, 16.5);
    const beamW = jungle ? range(r, 2.35, 5.25) : range(r, 2.8, 4.4);
    const midY = 0.9 + beamH * 0.5;
    for (const yaw of (jungle ? [0.12] : [-0.4, 0.4])) {
      const g = baseBeamPlane.clone();
      _e.set(0.1, yaw + (r() - 0.5) * 0.14, tiltZ, 'YXZ');
      _q.setFromEuler(_e);
      _v.set(bx, midY, bz);
      _s.set(beamW, beamH, 1);
      _m4.compose(_v, _q, _s);
      g.applyMatrix4(_m4);
      g.setAttribute('aPatchZ', new THREE.BufferAttribute(new Float32Array(4).fill(bz), 1));
      beamGeos.push(g);
    }
  }
  baseBeamPlane.dispose();
  let shafts: THREE.Mesh | undefined;
  const mergedBeams = mergeGeometries(beamGeos, false);
  beamGeos.forEach((g) => g.dispose());
  if (mergedBeams) {
    const topHex = jungle ? 0xfff3d6 : isCoastal ? 0xfff6c4 : isArid ? 0xffdfa0 : 0xfff2ad;
    const botHex = jungle ? 0xffb95e : isDenseForest ? 0x9ce87a : isCoastal ? 0xbef2ff : 0xffe49c;
    const beamMat = scrollingMaterial(getBiomeSunbeamMat(topHex, botHex, jungle ? 0.47 : isArid ? 0.027 : isDenseForest ? 0.083 : 0.048));
    beamMat.userData.skipColorGrade = true;
    beamMat.forceSinglePass = true;
    injectGpuLoopZ(beamMat, true);
    const beamMesh = new THREE.Mesh(mergedBeams, beamMat);
    beamMesh.name = 'CanopySunShafts';
    beamMesh.frustumCulled = false;
    beamMesh.renderOrder = 2;
    beamMesh.userData.isSunbeam = true;
    shafts = beamMesh;
    group.add(beamMesh);
    disposables.push(mergedBeams, beamMat);
  }

  // Partículas douradas suspensas iluminadas pelos feixes solares (GPU loop Zero-GC)
  const dustCount = compact ? 42 : 92;
  const dustPts = buildBrasilSunDustPoints(
    mapId.length * 991 + 77,
    dustCount,
    -5.8,
    5.8,
    Z_START - LOOP_SPAN,
    Z_START,
    0.65,
    5.6,
    isCoastal ? 0xfff2b2 : 0xffe58c,
  );
  const dustMat = scrollingMaterial(getBrasilSunDustMat());
  dustMat.vertexShader =
    `uniform float uLoopScrollZ;\n` +
    dustMat.vertexShader.replace(
      'vec3 localPos = position;',
      `vec3 localPos = position;
        localPos.z = mod(localPos.z + uLoopScrollZ - ${(Z_START - LOOP_SPAN).toFixed(1)}, ${LOOP_SPAN.toFixed(1)}) + ${(Z_START - LOOP_SPAN).toFixed(1)};`,
    );
  dustPts.material = dustMat;
  group.add(dustPts);
  disposables.push(dustPts.geometry, dustMat);

  group.update = (distance: number) => {
    uScrollZ.value = distance % LOOP_SPAN;
    const daylight = worldCurveUniforms.uSunActiveOpacity.value > 0.015;
    dustPts.visible = daylight;
    if (shafts) shafts.visible = daylight;
  };
  group.dispose = () => {
    for (const d of disposables) d.dispose();
  };
  return group;
}

/* ------------------------------------------------------------------ */
/* BATCH — acumula primitivas, aplica cor por vértice e funde por material */
/* ------------------------------------------------------------------ */
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

const blobCache = new Map<number, THREE.BufferGeometry>();
/** Esfera orgânica deformada (copa/arbusto/nuvem) — suave, não facetada. */
export function blobGeometry(variant: number, compact = false): THREE.BufferGeometry {
  const key = variant % 9 + (compact ? 16 : 0);
  let g = blobCache.get(key);
  if (g) return g;
  const r = mulberry32(777 + (variant % 9) * 31);
  g = new THREE.SphereGeometry(1, compact ? 7 : 10, compact ? 4 : 7);
  const p = g.attributes.position;
  const f1 = 1.4 + r() * 1.8, f2 = 2 + r() * 2, ph = r() * 6;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.17 * Math.sin(x * f1 * 2 + ph) * Math.cos(z * f2 * 2 + ph * 0.7) + 0.1 * Math.sin(y * f2 * 3 + ph);
    p.setXYZ(i, x * n, y * (n * 0.92), z * n);
  }
  g.computeVertexNormals();
  blobCache.set(key, g);
  return g;
}

const rockCache = new Map<number, THREE.BufferGeometry>();
/** Pedra talhada em planos (facetas grandes e chapadas): lê como rocha de quadrinho, não como massinha. */
export function rockGeometry(variant: number): THREE.BufferGeometry {
  const key = ((variant % 7) + 7) % 7;
  let g = rockCache.get(key);
  if (g) return g;
  const r = mulberry32(4100 + key * 67);
  g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const cuts = Array.from({ length: 6 }, () => new THREE.Vector3(r() - 0.5, (r() - 0.25) * 0.9, r() - 0.5).normalize());
  const depth = cuts.map(() => 0.66 + r() * 0.2);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (let k = 0; k < cuts.length; k++) {
      const d = v.dot(cuts[k]);
      if (d > depth[k]) v.addScaledVector(cuts[k], depth[k] - d);
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  g.userData.noInnerEdges = true;
  rockCache.set(key, g);
  return g;
}

/** Folha tropical lanceolada arqueada (sem pontas quadradas!) — compartilhada entre cenário e obstáculos. */
function makeTropicalLeafGeo(): THREE.BufferGeometry {
  // Perfil orgânico em 4 seções verticais (base estreita -> meio largo -> ponta afinada com leve arco para frente)
  const verts = new Float32Array([
    0.0, -0.50, 0.00,       // 0: base do pecíolo
    -0.30, -0.22, 0.05,     // 1: esq inferior
    0.30, -0.22, 0.05,      // 2: dir inferior
    -0.50, 0.06, 0.11,      // 3: esq meio largo
    0.50, 0.06, 0.11,       // 4: dir meio largo
    -0.32, 0.32, 0.04,      // 5: esq superior
    0.32, 0.32, 0.04,       // 6: dir superior
    0.0, 0.52, -0.14,       // 7: ponta curva orgânica
  ]);
  const idx = [
    0, 2, 1,
    1, 2, 4, 1, 4, 3,
    3, 4, 6, 3, 6, 5,
    5, 6, 7,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.userData.isFlatLeaf = true;
  return g;
}

/** Lâmina de grama pontiaguda e levemente arqueada (evita retângulos duros na mata/campos). */
function makeGrassBladeGeo(): THREE.BufferGeometry {
  const verts = new Float32Array([
    -0.42, -0.50, 0.00,
    0.42, -0.50, 0.00,
    -0.28, 0.04, 0.07,
    0.28, 0.04, 0.07,
    0.0, 0.52, -0.10,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.setIndex([0, 1, 3, 0, 3, 2, 2, 3, 4]);
  g.computeVertexNormals();
  g.userData.isFlatLeaf = true;
  return g;
}

/** Sapopema/raiz tabular orgânica em cunha curva (substitui caixas quadradas nas árvores gigantes!). */
function makeButtressRootGeo(): THREE.BufferGeometry {
  // Cunha afunilada no topo (+Y) e alargada na base (-Y) avançando para +Z
  const verts = new Float32Array([
    // base (-Y = -0.50)
    -0.50, -0.50, -0.45, // 0
    0.50, -0.50, -0.45,  // 1
    0.32, -0.50, 0.60,   // 2
    -0.32, -0.50, 0.60,  // 3
    // meio (+Y = 0.02)
    -0.36, 0.02, -0.42,  // 4
    0.36, 0.02, -0.42,   // 5
    0.18, 0.02, 0.16,    // 6
    -0.18, 0.02, 0.16,   // 7
    // topo (+Y = 0.50, encaixado no tronco)
    -0.22, 0.50, -0.40,  // 8
    0.22, 0.50, -0.40,   // 9
    0.10, 0.50, -0.18,   // 10
    -0.10, 0.50, -0.18,  // 11
  ]);
  const idx = [
    // fundo
    0, 3, 2, 0, 2, 1,
    // anel inferior -> meio
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
    // anel meio -> topo
    4, 5, 9, 4, 9, 8,
    5, 6, 10, 5, 10, 9,
    6, 7, 11, 6, 11, 10,
    7, 4, 8, 7, 8, 11,
    // topo
    8, 9, 10, 8, 10, 11,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Folha de palmeira penada (serrilhada e arqueada) apontando para +Z, comprimento 1. */
function makePalmFrondGeo(): THREE.BufferGeometry {
  const n = 11;
  const v: number[] = [];
  const spine = (t: number): [number, number] => [0.3 * Math.sin(t * 2.0) - 0.62 * Math.pow(t, 2.1), t * (1 - 0.13 * t)];
  const half = (t: number) => 0.205 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.1));
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    const t1 = (i + 1) / n;
    const [y0, z0] = spine(t0);
    const [y1, z1] = spine(t1);
    const [yt, zt] = spine(Math.min(1, t1 + 0.055));
    const w = half((t0 + t1) / 2);
    for (const s of [-1, 1]) {
      const tip = [s * w, yt - w * 0.62, zt + 0.02];
      const notch = [s * w * 0.42, (y0 + y1) / 2 - w * 0.18, (z0 + z1) / 2 - 0.01];
      if (s > 0) v.push(0, y0, z0, ...notch, 0, y1, z1, ...notch, ...tip, 0, y1, z1);
      else v.push(0, y0, z0, 0, y1, z1, ...notch, ...notch, 0, y1, z1, ...tip);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  g.userData.isFlatLeaf = true;
  return g;
}
export const PALM_FROND_GEO = makePalmFrondGeo();

export const TROPICAL_LEAF_GEO = makeTropicalLeafGeo();
export const GRASS_BLADE_GEO = makeGrassBladeGeo();
export const BUTTRESS_ROOT_GEO = makeButtressRootGeo();

interface PartOpts {
  x?: number; y?: number; z?: number;
  rx?: number; ry?: number; rz?: number;
  sx?: number; sy?: number; sz?: number;
}

/** Margem (espuma) calculada no espaço local, antes da transformação da peça. */
function addShoreAttributes(g: THREE.BufferGeometry, geoType: string) {
  const p = g.attributes.position;
  const shore = new Float32Array(p.count);
  if (geoType === 'CircleGeometry') {
    for (let i = 0; i < p.count; i++) shore[i] = Math.min(1, Math.hypot(p.getX(i), p.getY(i)));
  } else {
    shore.fill(0.5);
  }
  g.setAttribute('aShore', new THREE.BufferAttribute(shore, 1));
  g.setAttribute('aWater', new THREE.BufferAttribute(new Float32Array(p.count).fill(1), 1));
}

export class Batch {
  verge?: VergeShadows;
  private parts: Record<MatKind, THREE.BufferGeometry[]> = { solid: [], leaf: [], glass: [], glow: [], water: [] };
  private hullParts: THREE.BufferGeometry[] = [];
  private edgeParts: THREE.BufferGeometry[] = [];
  tris = 0;
  /** Peças finas (grades, frisos, caixilhos) ficam só com a aresta preta: corta metade dos triângulos do casco. */
  skipThinHull = false;
  compact = false;

  add(kind: MatKind, geo: THREE.BufferGeometry, color: number, o: PartOpts = {}): this {
    const source = this.compact && geo === SPHERE ? MOBILE_SPHERE : geo;
    const g = source.index ? source.toNonIndexed() : source.clone();
    _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ');
    _q.setFromEuler(_e);
    _v.set(o.x ?? 0, o.y ?? 0, o.z ?? 0);
    _s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
    _m4.compose(_v, _q, _s);
    if (kind === 'water') addShoreAttributes(g, geo.type);
    g.applyMatrix4(_m4);
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv1) g.deleteAttribute('uv1');
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    _c.setHex(color);
    // Gradiente por vértice sobre os quatro tons. Sem novas texturas ou passes.
    const foliage = kind === 'leaf';
    const reach = Math.max(.35, Math.abs(o.sy ?? 1));
    const baseY = o.y ?? 0;
    for (let i = 0; i < n; i++) {
      // oclusão ambiente suave: mantém cores cartoon vibrantes com profundidade na base
      const wy = g.attributes.position.getY(i);
      const light = Math.min(1, Math.max(0, .5 + (wy-baseY) / (reach * (foliage ? 2 : 1.2))));
      const shade = (1-light) * (foliage ? .36 : .19);
      const ao = .81 + .19 * Math.min(1, Math.max(0, (wy - Math.min(0, baseY)) / 3.2));
      col[i*3] = Math.min(1, _c.r * ao * (1.10-shade) + (foliage ? .046*light : .006));
      col[i*3+1] = Math.min(1, _c.g * ao * (1.05-shade*.74) + .014*light);
      col[i*3+2] = Math.min(1, _c.b * ao * (.99-shade*.22) + .092*shade);
      if (geo.userData.sand) {
        const lee = THREE.MathUtils.smoothstep(g.attributes.normal.getX(i),.01,.44);
        col[i*3] *= 1-.43*lee;
        col[i*3+1] *= 1-.24*lee;
        col[i*3+2] = Math.min(1,col[i*3+2]+.105*lee);
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.tris += n / 3;
    this.parts[kind].push(g);

    // Classifica geometria para contorno preto cartoon (silhueta BackSide + arestas arquitetônicas)
    if (kind !== 'glow' && kind !== 'water') {
      const geoType = geo.type;
      const isFlatLeaf = !!geo.userData.isFlatLeaf;
      const isFlatPlane = geoType === 'PlaneGeometry' || geoType === 'CircleGeometry' || geoType === 'RingGeometry' || isFlatLeaf;
      const isHorizontalDecal = isFlatPlane && !isFlatLeaf && Math.abs((o.rx ?? 0) + Math.PI / 2) < 0.18;
      const isOrganicRound = geoType === 'SphereGeometry' || geoType === 'CylinderGeometry' || !!geo.userData.noInnerEdges;

      const dims = [o.sx ?? 1, o.sy ?? 1, o.sz ?? 1].sort((a, b2) => a - b2);
      const isThinBox = this.skipThinHull && geoType === 'BoxGeometry' && (dims[1] < 0.34 || dims[0] < 0.12);
      const isTinyDetail = this.skipThinHull && dims[1] < 0.14;
      // A silhueta do plano de fundo já vem das massas de cor.
      const distant = this.compact && Math.abs(o.x ?? 0) > 22;
      if (!distant && !isThinBox && !isTinyDetail && !isFlatPlane && (kind === 'solid' || kind === 'leaf')) {
        const hg = getSmoothBrasilHullGeo(source).clone();
        hg.applyMatrix4(_m4);
        this.hullParts.push(hg);
      }

      if (!this.compact && !isHorizontalDecal && !isOrganicRound) {
        if (kind === 'solid' || kind === 'glass') {
          const eg = g.clone();
          if (eg.attributes.color) eg.deleteAttribute('color');
          if (eg.attributes.normal) eg.deleteAttribute('normal');
          this.edgeParts.push(eg);
        } else if (kind === 'leaf' && isFlatLeaf && Math.max(o.sx ?? 1, o.sy ?? 1) >= 0.42) {
          const eg = g.clone();
          if (eg.attributes.color) eg.deleteAttribute('color');
          if (eg.attributes.normal) eg.deleteAttribute('normal');
          this.edgeParts.push(eg);
        } else if (kind === 'leaf' && isFlatPlane && !isFlatLeaf && Math.max(o.sx ?? 1, o.sy ?? 1) >= 0.45) {
          const eg = g.clone();
          if (eg.attributes.color) eg.deleteAttribute('color');
          if (eg.attributes.normal) eg.deleteAttribute('normal');
          this.edgeParts.push(eg);
        }
      }
    }
    return this;
  }

  /** caixa com base em y */
  box(kind: MatKind, color: number, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, rx = 0, rz = 0) {
    return this.add(kind, BOX, color, { x, y: y + h / 2, z, sx: w, sy: h, sz: d, ry, rx, rz });
  }
  /** cilindro/tronco com base em y (ou centrado em y quando horizontal rx/rz = ±PI/2) */
  cyl(kind: MatKind, color: number, x: number, y: number, z: number, rTop: number, rBot: number, h: number, seg = 14, rx = 0, rz = 0) {
    const key = `${rTop.toFixed(3)}_${rBot.toFixed(3)}_${seg}`;
    let g = cylCache.get(key);
    if (!g) {
      g = new THREE.CylinderGeometry(rTop, rBot, 1, seg, 1);
      cylCache.set(key, g);
    }
    const yOff = (h / 2) * Math.abs(Math.cos(rx) * Math.cos(rz));
    return this.add(kind, g, color, { x, y: y + yOff, z, sy: h, rx, rz });
  }
  /** cilindro conectado exatamente entre (x0,y0,z0) [rBot] e (x1,y1,z1) [rTop] — zero flutuação/desconexão */
  segment(kind: MatKind, color: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, rTop: number, rBot: number, seg = 10) {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return this;
    const key = `${rTop.toFixed(3)}_${rBot.toFixed(3)}_${seg}`;
    let g = cylCache.get(key);
    if (!g) {
      g = new THREE.CylinderGeometry(rTop, rBot, 1, seg, 1);
      cylCache.set(key, g);
    }
    const ux = dx / len, uy = dy / len, uz = dz / len;
    const rx = Math.acos(Math.max(-1, Math.min(1, uy)));
    const ry = Math.atan2(ux, uz);
    return this.add(kind, g, color, { x: (x0 + x1) * 0.5, y: (y0 + y1) * 0.5, z: (z0 + z1) * 0.5, sy: len, rx, ry, rz: 0 });
  }
  cone(kind: MatKind, color: number, x: number, y: number, z: number, r: number, h: number, seg = 12, rx = 0, rz = 0) {
    return this.cyl(kind, color, x, y, z, 0.001, r, h, seg, rx, rz);
  }
  sph(kind: MatKind, color: number, x: number, y: number, z: number, rx: number, ry = rx, rz = rx) {
    // Esferas pequenas (flores <=20cm, maçanetas, pintinhas de cogumelo, olhos) usam MOBILE_SPHERE (5.5x menos triângulos, visual idêntico!)
    const geo = Math.max(Math.abs(rx), Math.abs(ry), Math.abs(rz)) <= 0.20 ? MOBILE_SPHERE : SPHERE;
    return this.add(kind, geo, color, { x, y, z, sx: rx, sy: ry, sz: rz });
  }
  blob(kind: MatKind, color: number, x: number, y: number, z: number, r: number, sy = 0.85, variant = 0) {
    return this.add(kind, blobGeometry(variant,this.compact), color, { x, y, z, sx: r, sy: r * sy, sz: r, ry: variant * 1.3 });
  }
  /** pedra facetada (mesma assinatura do blob) */
  rock(color: number, x: number, y: number, z: number, r: number, sy = 0.8, variant = 0) {
    return this.add('solid', rockGeometry(variant), color, { x, y, z, sx: r, sy: r * sy, sz: r * 0.94, ry: variant * 1.1 });
  }
  quad(kind: MatKind, color: number, x: number, y: number, z: number, w: number, h: number, ry = 0, rx = 0) {
    return this.add(kind, QUAD, color, { x, y, z, sx: w, sy: h, ry, rx });
  }
  /** plano horizontal (faixa de estrada, água etc.) */
  flat(kind: MatKind, color: number, x: number, y: number, z: number, w: number, d: number, ry = 0) {
    return this.add(kind, QUAD, color, { x, y, z, sx: w, sy: d, rx: -Math.PI / 2, ry });
  }
  disc(kind: MatKind, color: number, x: number, y: number, z: number, r: number, sz = 1, seg = 20) {
    const key = `d${seg}`;
    let g = cylCache.get(key);
    if (!g) {
      g = new THREE.CircleGeometry(1, seg);
      cylCache.set(key, g);
    }
    return this.add(kind, g, color, { x, y, z, rx: -Math.PI / 2, sx: r, sy: r * sz });
  }

  build(shadow = false, curved = true, outline = true): THREE.Group {
    const mats = getBrasilMats(curved);
    const grp = new THREE.Group();
    (Object.keys(this.parts) as MatKind[]).forEach((k) => {
      const arr = this.parts[k];
      if (!arr.length) return;
      const merged = mergeGeometries(arr, false);
      arr.forEach((g) => g.dispose());
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, mats[k]);
      mesh.castShadow = shadow && k !== 'glow';
      mesh.receiveShadow = k !== 'glow';
      grp.add(mesh);
    });
    if (outline && this.hullParts.length) {
      const mergedHull = mergeGeometries(this.hullParts, false);
      this.hullParts.forEach((g) => g.dispose());
      if (mergedHull) {
        const variant = !curved ? 'backdrop' : shadow ? 'prop' : 'scenery';
        const hullMesh = new THREE.Mesh(mergedHull, getBrasilInkHullMat(curved, variant));
        hullMesh.userData.isOutlineMesh = true;
        hullMesh.userData.mergedLodBucket = 'lod1';
        hullMesh.castShadow = false;
        hullMesh.receiveShadow = false;
        grp.add(hullMesh);
      }
    } else {
      this.hullParts.forEach((g) => g.dispose());
    }
    if (outline && curved && this.edgeParts.length) {
      const mergedEdgesSrc = mergeGeometries(this.edgeParts, false);
      this.edgeParts.forEach((g) => g.dispose());
      if (mergedEdgesSrc) {
        const edgesGeo = new THREE.EdgesGeometry(mergedEdgesSrc, 28);
        mergedEdgesSrc.dispose();
        const line = new THREE.LineSegments(edgesGeo, getBrasilInkLineMat(curved));
        line.userData.isOutlineMesh = true;
        grp.add(line);
      }
    } else {
      this.edgeParts.forEach((g) => g.dispose());
    }
    this.parts = { solid: [], leaf: [], glass: [], glow: [], water: [] };
    this.hullParts = [];
    this.edgeParts = [];
    return grp;
  }
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const MOBILE_SPHERE = new THREE.SphereGeometry(1, 8, 5);
const SPHERE = new THREE.SphereGeometry(1, 16, 12);
const QUAD = new THREE.PlaneGeometry(1, 1);
const cylCache = new Map<string, THREE.BufferGeometry>();

/* ------------------------------------------------------------------ */
/* TEXTURAS PROCEDURAIS (estrada / acostamento)                          */
/* ------------------------------------------------------------------ */
const css = (hex: number) => '#' + new THREE.Color(hex).getHexString();
const finishTex = (cv: HTMLCanvasElement, aniso: number): THREE.CanvasTexture => {
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.max(1, Math.min(8, aniso));
  return t;
};
function noiseSpeckle(ctx: CanvasRenderingContext2D, w: number, h: number, r: Rng, n: number, cols: string[], size: number) {
  // Grãos redondos, miúdos e discretos: dá matéria ao chão sem virar "pixel" esticado na perspectiva
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = cols[Math.floor(r() * cols.length)];
    ctx.globalAlpha = 0.1 + r() * 0.18;
    ctx.beginPath();
    ctx.arc(r() * w, r() * h, 0.6 + r() * size * 0.32, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
/** Trilhas de roda largas e difusas (u = 0..1 na largura da pista). */
function softTracks(ctx: CanvasRenderingContext2D, w: number, h: number, us: readonly number[], halfW: number, rgb: string, alpha: number) {
  for (const u of us) {
    const g = ctx.createLinearGradient((u - halfW) * w, 0, (u + halfW) * w, 0);
    g.addColorStop(0, `rgba(${rgb},0)`);
    g.addColorStop(0.5, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect((u - halfW) * w, 0, halfW * 2 * w, h);
  }
}
/** Manchas orgânicas chapadas de tom vizinho (sensação de terra pintada à mão). */
function softPatches(ctx: CanvasRenderingContext2D, w: number, h: number, r: Rng, n: number, cols: readonly string[], alpha: number, size: number) {
  ctx.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = cols[i % cols.length];
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, size * (0.5 + r()), size * (0.3 + r() * 0.5), r() * 0.6 - 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
/** Pedrinhas cartoon com traço e luz, concentradas nas bordas da pista. */
function cartoonPebbles(ctx: CanvasRenderingContext2D, w: number, h: number, r: Rng, n: number, base: number, ink: string) {
  for (let i = 0; i < n; i++) {
    const nearEdge = i % 4 !== 0;
    const u = nearEdge ? (r() < 0.5 ? 0.03 + r() * 0.13 : 0.84 + r() * 0.13) : 0.2 + r() * 0.6;
    const x = u * w, y = r() * h;
    const rx = (nearEdge ? 3 : 2) + r() * (nearEdge ? 4.5 : 2.5), ry = rx * (0.62 + r() * 0.2);
    ctx.fillStyle = ink;
    ctx.beginPath(); ctx.ellipse(x, y + 0.8, rx + 1.3, ry + 1.4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = css(shade(base, 0.9 + r() * 0.2));
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = css(shade(base, 1.28));
    ctx.beginPath(); ctx.ellipse(x - rx * 0.25, y - ry * 0.3, rx * 0.5, ry * 0.36, 0, 0, Math.PI * 2); ctx.fill();
  }
}

export function createBrasilRoadTexture(kind: RoadKind, tint: number, aniso: number): THREE.CanvasTexture | null {
  const cv = makeCanvas(512, 512);
  if (!cv) return null;
  const ctx = cv.getContext('2d')!;
  const r = mulberry32(kind.length * 977 + tint);
  const W = 512, H = 512;
  ctx.fillStyle = css(tint);
  ctx.fillRect(0, 0, W, H);
  if (kind === 'asphalt') {
    const ag = ctx.createLinearGradient(0, 0, W, 0);
    ag.addColorStop(0, '#4A4E60');
    ag.addColorStop(0.5, '#5B6076');
    ag.addColorStop(1, '#4A4E60');
    ctx.fillStyle = ag;
    ctx.fillRect(0, 0, W, H);
    softTracks(ctx, W, H, [0.17, 0.5, 0.83], 0.085, '38,40,58', 0.16);
    softPatches(ctx, W, H, r, 5, ['#4b4f64', '#686d84'], 0.32, 46);
    noiseSpeckle(ctx, W, H, r, 3600, ['#8d92a8', '#2c2e44'], 1.5);
    // 3 pistas (limites em ±1.575m em 11.6m): faixa branca limpa, sem moldura preta
    ctx.fillStyle = '#F5F2EC';
    for (const u of [0.364, 0.636]) for (let y = 0; y < H; y += 128) ctx.fillRect(u * W - 6, y + 14, 12, 66);
    ctx.fillStyle = '#FFC61A';
    ctx.fillRect(0.034 * W, 0, 10, H);
    ctx.fillRect(0.966 * W - 10, 0, 10, H);
  } else if (kind === 'cobble') {
    ctx.fillStyle = css(shade(tint, 0.55));
    ctx.fillRect(0, 0, W, H);
    const cols = [shade(tint, 0.95), shade(tint, 0.8), shade(tint, 1.05), shade(tint, 0.7), mixHex(tint, 0x8a6a50, 0.4)];
    for (let y = 0; y < H; y += 32) {
      for (let x = ((y / 32) % 2) * 20 - 20; x < W; x += 40) {
        ctx.fillStyle = css(cols[Math.floor(r() * cols.length)]);
        ctx.beginPath();
        const rr = 5;
        const px = x + 2, py = y + 2, pw = 36, ph = 28;
        ctx.moveTo(px + rr, py);
        ctx.arcTo(px + pw, py, px + pw, py + ph, rr);
        ctx.arcTo(px + pw, py + ph, px, py + ph, rr);
        ctx.arcTo(px, py + ph, px, py, rr);
        ctx.arcTo(px, py, px + pw, py, rr);
        ctx.fill();
        ctx.strokeStyle = 'rgba(20,18,24,0.68)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(px + 4, py + 3, pw - 12, 4);
      }
    }
  } else if (kind === 'sand') {
    ctx.fillStyle = css(tint);
    ctx.fillRect(0, 0, W, H);
    softPatches(ctx, W, H, r, 16, ['#fffaf0', '#e2cfa2'], 0.3, 58);
    for (let i = 0; i < 16; i++) {
      ctx.strokeStyle = r() > 0.5 ? 'rgba(255,255,255,0.34)' : 'rgba(196,164,112,0.22)';
      ctx.lineWidth = 2 + r() * 2.5;
      ctx.beginPath();
      const y = r() * H;
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(W * 0.3, y + 14, W * 0.6, y - 14, W, y + 6);
      ctx.stroke();
    }
    noiseSpeckle(ctx, W, H, r, 2500, ['#fff6dc', '#cdb98a', '#e8d9b0'], 2);
    softTracks(ctx, W, H, [0.33, 0.67], 0.075, '172,136,84', 0.34);
    cartoonPebbles(ctx, W, H, r, 14, 0xeadfc2, 'rgba(120,96,60,0.55)');
  } else if (kind === 'jungle') {
    // Trilha de terra de selva amazônica: musgo/grama úmida + trilhas de terra úmida + folhinhas + sombra dappled das copas
    const baseG = ctx.createLinearGradient(0, 0, W, 0);
    baseG.addColorStop(0.0, '#338052');
    baseG.addColorStop(0.14, '#81924f');
    baseG.addColorStop(0.3, '#ab8250');
    baseG.addColorStop(0.5, '#bf915f');
    baseG.addColorStop(0.7, '#ab8250');
    baseG.addColorStop(0.86, '#81924f');
    baseG.addColorStop(1.0, '#338052');
    ctx.fillStyle = baseG;
    ctx.fillRect(0, 0, W, H);
    // Microtextura orgânica de musgo, folhas e grama úmida
    noiseSpeckle(ctx, W, H, r, 4800, ['#1b4820', '#2b6a32', '#499846', '#5aa84c', '#3d4c26'], 3.0);
    // Trilhas de terra úmida / lama escura onde passam pneus e patas (chão úmido da Amazônia!)
    softTracks(ctx, W, H, [0.31, 0.69], 0.13, '134,98,66', 0.92);
    softTracks(ctx, W, H, [0.5], 0.09, '134,98,66', 0.45);
    softPatches(ctx, W, H, r, 22, ['#99ae52', '#7a8443', '#976444'], 0.34, 34);
    // Poças de lama úmida com brilho especular sutil de chão encharcado
    for (let i = 0; i < 6; i++) {
      const mx = W * (0.14 + r() * 0.72), my = r() * H;
      const mrx = 13 + r() * 17, mry = 9 + r() * 14;
      ctx.fillStyle = 'rgba(84, 56, 32, 0.62)';
      ctx.beginPath();
      ctx.ellipse(mx, my, mrx, mry, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(150, 214, 220, 0.42)';
      ctx.beginPath();
      ctx.ellipse(mx - mrx * 0.18, my - mry * 0.16, mrx * 0.52, mry * 0.34, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Manchas de sombra dappled das copas (cobrem a pista com sombras orgânicas de dossel fechado)
    for (let i = 0; i < 9; i++) {
      const sx = r() * W, sy = r() * H;
      const rx = 28 + r() * 68, ry = 18 + r() * 44;
      const sg = ctx.createRadialGradient(sx, sy, rx * 0.1, sx, sy, rx);
      sg.addColorStop(0, 'rgba(20, 60, 34, 0.24)');
      sg.addColorStop(0.65, 'rgba(20, 60, 34, 0.14)');
      sg.addColorStop(1, 'rgba(14, 44, 18, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, ry, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Clarões suaves de luz solar filtrada pelas folhas
    for (let i = 0; i < 8; i++) {
      const lx = W * (0.2 + r() * 0.6), ly = r() * H;
      const lr = 16 + r() * 28;
      const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, lr);
      lg.addColorStop(0, 'rgba(220, 245, 138, 0.22)');
      lg.addColorStop(1, 'rgba(220, 245, 138, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }
    // Folhinhas caídas na trilha
    const leafCols = ['#6cb548', '#89bc4a', '#a68d38', '#255a2a', '#4f9c42'];
    for (let i = 0; i < 42; i++) {
      ctx.fillStyle = leafCols[Math.floor(r() * leafCols.length)];
      ctx.beginPath();
      ctx.ellipse(r() * W, r() * H, 2.5 + r() * 4.5, 1.4 + r() * 2.4, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    cartoonPebbles(ctx, W, H, r, 22, 0x9aa08a, 'rgba(24,40,26,0.7)');
  } else {
    // dirt / redclay: trilhas de pneu, pedrinhas e poeira
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, css(shade(tint, 0.86)));
    g.addColorStop(0.5, css(shade(tint, 1.06)));
    g.addColorStop(1, css(shade(tint, 0.86)));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    softPatches(ctx, W, H, r, 26, [css(shade(tint, 0.9)), css(shade(tint, 1.1)), css(shade(tint, 0.95))], 0.4, 44);
    softTracks(ctx, W, H, [0.33, 0.67], 0.085, '96,56,30', 0.3);
    softTracks(ctx, W, H, [0.5], 0.06, '255,232,196', 0.16);
    noiseSpeckle(ctx, W, H, r, 2600, [css(shade(tint, 0.62)), css(shade(tint, 1.25))], 3);
    cartoonPebbles(ctx, W, H, r, 30, mixHex(tint, 0xd8d0c4, 0.4), css(shade(tint, 0.42)));
  }
  return finishTex(cv, aniso);
}

export function createBrasilShoulderTexture(kind: ShoulderKind, color: number, aniso: number): THREE.CanvasTexture | null {
  const cv = makeCanvas(256, 256);
  if (!cv) return null;
  const ctx = cv.getContext('2d')!;
  const r = mulberry32(kind.length * 131 + color);
  const W = 256;
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, W, W);
  if (kind === 'grass') {
    for (let i = 0; i < 2600; i++) {
      ctx.strokeStyle = css(shade(color, 0.7 + r() * 0.6));
      ctx.lineWidth = 1;
      const x = r() * W, y = r() * W;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (r() - 0.5) * 4, y - 3 - r() * 6);
      ctx.stroke();
    }
  } else if (kind === 'paving') {
    ctx.fillStyle = css(shade(color, 0.8));
    ctx.fillRect(0, 0, W, W);
    for (let y = 0; y < W; y += 32) for (let x = 0; x < W; x += 32) {
      ctx.fillStyle = css(shade(color, 0.92 + r() * 0.14));
      ctx.fillRect(x + 1.5, y + 1.5, 29, 29);
    }
  } else if (kind === 'mud') {
    const baseC = new THREE.Color(color);
    const isForest = baseC.g > baseC.r * 1.25;
    noiseSpeckle(
      ctx,
      W,
      W,
      r,
      1900,
      isForest
        ? ['#14381a', '#235828', '#337435', '#42321c', '#1c4a22']
        : ['#2a1a0c', '#5a3a1c', '#7a5a34', '#3b6a2a'],
      4,
    );
    ctx.fillStyle = isForest ? 'rgba(20,65,24,0.38)' : 'rgba(40,90,40,0.3)';
    for (let i = 0; i < 20; i++) ctx.fillRect(r() * W, r() * W, 14 + r() * 30, 6 + r() * 10);
  } else {
    noiseSpeckle(ctx, W, W, r, 2600, [css(shade(color, 0.7)), css(shade(color, 1.2)), css(shade(color, 0.9))], 2.6);
  }
  const t = finishTex(cv, aniso);
  return t;
}

export type AnimeSkyKind = 'day' | 'jungle' | 'sunset' | 'inferno';
export type AnimeSkyTier = 'hd' | 'eco';

const ANIME_SKY_BASES: Record<AnimeSkyKind, string> = {
  day: '/images/skies/anime_sky_day',
  jungle: '/images/skies/anime_sky_jungle',
  sunset: '/images/skies/anime_sky_sunset',
  inferno: '/images/skies/anime_sky_inferno',
};

const animeSkyCache = new Map<string, THREE.Texture>();
const animeSkyReady = new Set<string>();
const animeSkyPromises = new Map<string, Promise<THREE.Texture | null>>();
const animeSkyWaiters = new Map<string, Array<(tex: THREE.Texture) => void>>();

/** Detecta automaticamente se deve usar textura WebP POT 512x256 (eco/mobile) ou 1024x512 (hd). */
export function detectAnimeSkyTier(): AnimeSkyTier {
  if (typeof window === 'undefined') return 'hd';
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
  const cores = typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 8;
  const mem = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : 8;
  const isSmallMobile = Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 600;
  return isSmallMobile || cores <= 4 || mem <= 4 ? 'eco' : 'hd';
}

function configureFastSkyTexture(tex: THREE.Texture, fromBitmap: boolean): THREE.Texture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  // Domo de céu nunca é visto em ângulo raso: desabilitar mipmaps e anisotropy=1 elimina engasgos de upload e reduz VRAM em 33%
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 1;
  tex.flipY = !fromBitmap;
  tex.needsUpdate = true;
  return tex;
}

async function decodeSkyBitmapOffThread(url: string): Promise<{ tex: THREE.Texture }> {
  if (typeof fetch === 'function' && typeof createImageBitmap === 'function') {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'flipY' });
    const tex = new THREE.Texture(bitmap as any);
    configureFastSkyTexture(tex, true);
    return { tex };
  }
  return await new Promise<{ tex: THREE.Texture }>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      const tex = new THREE.Texture(img);
      configureFastSkyTexture(tex, false);
      resolve({ tex });
    };
    img.onerror = reject;
    img.src = url;
  });
}

/** Pré-carrega e decodifica fora da main thread (createImageBitmap) o céu anime WebP POT do bioma. */
export function preloadAnimeSkyTexture(kind: AnimeSkyKind, tier: AnimeSkyTier = detectAnimeSkyTier()): Promise<THREE.Texture | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const key = `${kind}:${tier}`;
  const existing = animeSkyPromises.get(key);
  if (existing) return existing;

  const url = `${ANIME_SKY_BASES[kind]}${tier === 'eco' ? '_eco' : ''}.webp`;
  const promise = decodeSkyBitmapOffThread(url)
    .then(({ tex }) => {
      animeSkyCache.set(key, tex);
      animeSkyReady.add(key);
      const waiters = animeSkyWaiters.get(key);
      if (waiters) {
        animeSkyWaiters.delete(key);
        for (const fn of waiters) fn(tex);
      }
      return tex;
    })
    .catch(() => {
      animeSkyPromises.delete(key);
      animeSkyWaiters.delete(key);
      return null;
    });

  animeSkyPromises.set(key, promise);
  return promise;
}

/** Retorna imediatamente do cache (se pronto) ou dispara decodificação assíncrona sem travar a main thread. */
export function getAnimeSkyTexture(
  kind: AnimeSkyKind,
  onReady?: (tex: THREE.Texture) => void,
  tier: AnimeSkyTier = detectAnimeSkyTier(),
): THREE.Texture | null {
  if (typeof window === 'undefined') return null;
  const key = `${kind}:${tier}`;
  const cached = animeSkyCache.get(key);
  if (cached && animeSkyReady.has(key)) {
    if (onReady) onReady(cached);
    return cached;
  }
  if (onReady) {
    const list = animeSkyWaiters.get(key) ?? [];
    list.push(onReady);
    animeSkyWaiters.set(key, list);
  }
  void preloadAnimeSkyTexture(kind, tier);
  return cached ?? null;
}

export function resolveBrasilAnimeSkyKind(mapId: string): AnimeSkyKind {
  if (mapId === 'amazonia' || mapId === 'pantanal') return 'jungle';
  if (mapId === 'sertao' || mapId === 'pampa') return 'sunset';
  return 'day';
}

/** Chão distante para nunca existir "fundo vazio" além do asfalto. */
export function buildFarGround(cfg: BrasilMapConfig): THREE.Mesh {
  const g = new THREE.PlaneGeometry(900, 700, 40, 30);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c1 = new THREE.Color(cfg.ground), c2 = new THREE.Color(cfg.ground2), fogc = new THREE.Color(cfg.fogColor);
  const r = mulberry32(cfg.seed);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const n = Math.sin(x * 0.03) * Math.cos(z * 0.025) * 0.5 + 0.5;
    const edge = Math.min(1, Math.max(0, (-z - 40) / 300));
    const hh = Math.abs(x) > 112 ? (Math.sin(x * 0.045 + z * 0.02) * 3.2 + Math.sin(z * 0.06) * 2.4) * Math.min(1, (Math.abs(x) - 112) / 50) : 0;
    p.setY(i, Math.max(-0.4, hh) - 0.12);
    const c = c1.clone().lerp(c2, n * 0.7 + r() * 0.15).lerp(fogc, edge * 0.55);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: getBrasilToonGradientMap() });
  applyWorldCurvatureToMaterial(m);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(0, 0, -250);
  mesh.receiveShadow = false;
  mesh.userData.isFarGround = true;
  return mesh;
}
