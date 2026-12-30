/**
 * Água cartoon animada dos mapas Brasil: ondulação, reflexo do céu por ângulo de visão,
 * profundidade, cintilação do sol e espuma nas margens. Só fragment shader sobre o
 * MeshToonMaterial existente: sem passes extras, texturas ou alocações por frame.
 *
 * Atributos esperados na geometria:
 *  - aWater: 0 = terra, 1 = água
 *  - aShore: 0 = centro/fundo, 1 = margem (espuma)
 */
import * as THREE from 'three';
import { worldCurveUniforms } from '../builders';
import type { BrasilMapConfig } from './maps';

export const brasilWaterUniforms = {
  uWSky: { value: new THREE.Color(0x82cbf5) },
  uWZenith: { value: new THREE.Color(0x2688e6) },
  uWSun: { value: new THREE.Color(0xfff2cc) },
  uWRipple: { value: 1 },
  uWClarity: { value: 0.5 },
};

/** Cada bioma tem um caráter de água diferente: [intensidade das ondas, reflexo/clareza]. */
const PROFILE: Partial<Record<BrasilMapConfig['id'], [number, number]>> = {
  amazonia: [0.55, 0.2], // igarapé escuro e calmo
  pantanal: [0.45, 0.75], // espelho d'água
  lencois: [0.6, 0.55], // lagoa cristalina
  cerrado: [0.7, 0.45], // vereda
  floripa: [1.35, 0.5], // mar
  pampa: [0.5, 0.6], // açude
  minas: [0.8, 0.35],
  sertao: [0.35, 0.3],
};

export function setBrasilWaterMood(cfg: BrasilMapConfig): void {
  const u = brasilWaterUniforms;
  u.uWSky.value.setHex(cfg.horizon);
  u.uWZenith.value.setHex(cfg.zenith);
  u.uWSun.value.setHex(cfg.sunColor);
  const [ripple, clarity] = PROFILE[cfg.id] ?? [1, 0.5];
  u.uWRipple.value = ripple;
  u.uWClarity.value = clarity;
}

/** Deve ser chamada ANTES de applyWorldCurvatureToMaterial (que encadeia este hook). */
export function applyCartoonWater(mat: THREE.Material): void {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, brasilWaterUniforms, { uWTime: worldCurveUniforms.uPalmWindTime });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aWater;
        attribute float aShore;
        varying float vWater;
        varying float vShore;
        varying vec3 vWaterPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWater = aWater;
        vShore = aShore;
        vWaterPos = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWTime, uWRipple, uWClarity;
        uniform vec3 uWSky, uWZenith, uWSun;
        varying float vWater;
        varying float vShore;
        varying vec3 vWaterPos;
        float wGlint = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vWater > 0.001) {
          // Frequências em Z são múltiplas de 2*PI/15.6 (SLOT_LEN): não há emenda entre trechos.
          const float KZ = 0.402768;
          float t = uWTime;
          float wx = vWaterPos.x, wz = vWaterPos.z * KZ;
          float a = sin(wx * 1.35 + t * 1.25 + sin(wz * 2.0 + t * 0.6) * 1.6);
          float b = sin(wx * 0.62 - t * 0.85 + wz * 5.0 + sin(wx * 0.4 + t * 0.4));
          float c = sin(wx * 2.9 + wz * 9.0 + t * 1.9);
          float wave = (a * 0.5 + b * 0.35 + c * 0.15) * uWRipple;
          float graze = smoothstep(5.0, 55.0, length(vViewPosition));
          vec3 sky = mix(uWZenith, uWSky, clamp(graze + wave * 0.35, 0.0, 1.0));
          float refl = clamp(0.12 + graze * 0.5 * uWClarity + smoothstep(0.25, 0.75, wave) * 0.28, 0.0, 0.8);
          vec3 deep = diffuseColor.rgb * mix(0.62, 1.04, smoothstep(0.1, 0.9, vShore + wave * 0.12));
          vec3 water = mix(deep, sky, refl);
          water *= 1.0 - smoothstep(0.35, 0.9, -wave) * 0.14;
          float foamEdge = vShore + wave * 0.055 + sin(wx * 4.3 + wz * 11.0 + t * 1.4) * 0.022;
          float foam = smoothstep(0.875, 0.93, foamEdge);
          water = mix(water, vec3(0.93, 0.98, 1.0), foam * 0.85);
          float spark = sin(wx * 5.1 + t * 2.2 + a * 2.0) * sin(wz * 23.0 - t * 1.7 + b * 2.0);
          wGlint = smoothstep(0.93, 0.99, spark) * (1.0 - graze * 0.6) * (0.35 + uWClarity) * vWater;
          diffuseColor.rgb = mix(diffuseColor.rgb, water, vWater);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance = mix(totalEmissiveRadiance, diffuseColor.rgb * 0.22, vWater);
        totalEmissiveRadiance += uWSun * wGlint * 0.75;`);
  };
  mat.customProgramCacheKey = () => 'brasil-water-v1';
}
