import * as THREE from 'three';
import { worldCurveUniforms } from './builders';

/**
 * Cenário de fundo em HD com parallax (substitui céu/montanhas/skyline 3D distantes).
 * Um único quad em tela cheia com 2 camadas: céu/horizonte (lenta) e plano médio (rápida).
 * horizon = altura da linha do horizonte na imagem, medida a partir de baixo (0..1).
 */
const BACKDROPS: Record<string, { url: string; horizon: number }> = {
  praia: { url: '/images/parallax/praia.jpg', horizon: 0.3 },
  floripa: { url: '/images/parallax/praia.jpg', horizon: 0.3 },
  favela: { url: '/images/parallax/favela.jpg', horizon: 0.34 },
  minas: { url: '/images/parallax/minas.jpg', horizon: 0.3 },
  amazonia: { url: '/images/parallax/amazonia.jpg', horizon: 0.34 },
  pantanal: { url: '/images/parallax/amazonia.jpg', horizon: 0.34 },
  cerrado: { url: '/images/parallax/cerrado.jpg', horizon: 0.3 },
  pampa: { url: '/images/parallax/cerrado.jpg', horizon: 0.3 },
  lencois: { url: '/images/parallax/lencois.jpg', horizon: 0.32 },
  sertao: { url: '/images/parallax/sertao.jpg', horizon: 0.3 },
  inferno: { url: '/images/parallax/inferno.jpg', horizon: 0.3 },
};

const _fwd = new THREE.Vector3();
const _p = new THREE.Vector3();

export function createParallaxBackdrop(mapId: string): THREE.Mesh {
  const spec = BACKDROPS[mapId] ?? BACKDROPS.praia;
  const uniforms = {
    uMap: { value: null as THREE.Texture | null },
    uReady: { value: 0 },
    uHorizonScreen: { value: 0.66 },
    uHorizonImg: { value: spec.horizon },
    uAspect: { value: 0.56 },
    uImgAspect: { value: 1.5 },
    uPan: { value: 0 },
    uTime: { value: 0 },
    uNight: { value: 0 },
    uSunset: { value: 0 },
    uFog: { value: new THREE.Color(0x9fd8ff) },
  };
  new THREE.TextureLoader().load(spec.url, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.MirroredRepeatWrapping;
    tex.anisotropy = 4;
    uniforms.uMap.value = tex;
    uniforms.uImgAspect.value = tex.image.width / tex.image.height;
    uniforms.uReady.value = 1;
  });
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: mapId !== 'inferno',
    depthTest: mapId !== 'inferno',
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uReady, uHorizonScreen, uHorizonImg, uAspect, uImgAspect, uPan, uTime, uNight, uSunset;
      uniform vec3 uFog;
      varying vec2 vUv;
      void main() {
        float h = max((1.0 - uHorizonScreen) / (1.0 - uHorizonImg), 1.15 * uAspect / uImgAspect);
        h = max(h, 0.42);
        vec2 st = vec2((vUv.x - 0.5) * uAspect / (h * uImgAspect) + 0.5,
                       (vUv.y - uHorizonScreen) / h + uHorizonImg);
        // camada distante
        vec3 col = texture2D(uMap, vec2(st.x + uPan * 0.35 + sin(uTime * 0.03) * 0.012, clamp(st.y, 0.002, 0.998))).rgb;
        // plano médio: recorte inferior levemente ampliado, desliza mais rápido que o fundo
        vec2 nr = vec2((st.x - 0.5) / 1.14 + 0.5 + uPan, (st.y - uHorizonImg) / 1.14 + uHorizonImg + sin(uTime * 0.7) * 0.0012);
        float mask = 1.0 - smoothstep(uHorizonImg + 0.06, uHorizonImg + 0.17, nr.y);
        col = mix(col, texture2D(uMap, vec2(nr.x, clamp(nr.y, 0.002, 0.998))).rgb, mask);
        // entardecer / noite acompanham o ciclo do jogo
        col *= mix(vec3(1.0), vec3(1.08, 0.72, 0.55), uSunset);
        col *= mix(vec3(1.0), vec3(0.2, 0.26, 0.46), uNight);
        col = mix(col, uFog, (1.0 - smoothstep(uHorizonScreen - 0.09, uHorizonScreen + 0.015, vUv.y)) * 0.75);
        gl_FragColor = vec4(mix(uFog, col, uReady),
          ${mapId === 'inferno' ? '1.0' : 'uReady * (1. - smoothstep(uHorizonScreen+.018,uHorizonScreen+.135,vUv.y))'});
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.name = 'ParallaxBackdrop';
  mesh.frustumCulled = false;
  mesh.renderOrder = -10000;
  mesh.onBeforeRender = (_renderer, scene, camera) => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1);
    _fwd.normalize();
    _p.copy(cam.position).addScaledVector(_fwd, 300).project(cam);
    uniforms.uHorizonScreen.value = THREE.MathUtils.clamp(_p.y * 0.5 + 0.5 - 0.045, 0.3, 0.92);
    uniforms.uAspect.value = cam.aspect || 0.56;
    uniforms.uTime.value = performance.now() / 1000;
    // parallax pelo deslocamento lateral da câmera + rotação (intro/cutscenes)
    uniforms.uPan.value = cam.position.x * 0.0075 + Math.atan2(_fwd.x, -_fwd.z) * 0.16;
    uniforms.uNight.value = worldCurveUniforms.uNightDarknessMix.value * 0.85;
    uniforms.uSunset.value = worldCurveUniforms.uSunsetOrangeMix.value * 0.7;
    const fog = (scene as THREE.Scene).fog as THREE.Fog | null;
    if (fog) uniforms.uFog.value.copy(fog.color);
  };
  return mesh;
}
