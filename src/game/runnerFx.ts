/**
 * Efeitos de corrida: poeira nas patas, partículas ambientais por bioma (folhas, pétalas, areia)
 * e a reação cômica de colisão (estalo "PÁ!", estrelinhas e achata-estica).
 * Zero-GC: tudo pré-alocado; o ambiente é animado inteiramente na GPU.
 */
import * as THREE from 'three';

interface Terrain { dust: number; rate: number; size: number; alpha: number }
const TERRAIN: Record<string, Terrain> = {
  amazonia: { dust: 0x9a7248, rate: 0.6, size: 0.8, alpha: 0.75 }, // terra úmida: torrões menores
  sertao: { dust: 0xffd9ae, rate: 1.4, size: 1.25, alpha: 0.8 },
  cerrado: { dust: 0xf2bd8c, rate: 1.25, size: 1.15, alpha: 0.75 },
  pantanal: { dust: 0xf0ddb4, rate: 0.9, size: 1, alpha: 0.65 },
  pampa: { dust: 0xf2d0ac, rate: 1, size: 1, alpha: 0.65 },
  lencois: { dust: 0xfff6dc, rate: 1.3, size: 1.1, alpha: 0.85 },
  praia: { dust: 0xf6e2b0, rate: 0.8, size: 0.95, alpha: 0.65 },
  minas: { dust: 0xcfc4b0, rate: 0.55, size: 0.75, alpha: 0.5 },
  floripa: { dust: 0xd8d6cf, rate: 0.45, size: 0.7, alpha: 0.45 },
  favela: { dust: 0xc9bba6, rate: 0.55, size: 0.75, alpha: 0.5 },
};
const DEFAULT_TERRAIN: Terrain = { dust: 0x9a8a80, rate: 0.5, size: 0.75, alpha: 0.45 };

/** [cores, quantidade, velocidade de queda, vento, forma (0 folha, 1 grão)] */
type Ambient = { colors: number[]; count: number; fall: number; wind: number; grain: boolean; size: number };
const AMBIENT: Record<string, Ambient> = {
  amazonia: { colors: [0x4fae3a, 0x86cc3c, 0xd9c23a], count: 70, fall: 0.8, wind: 0.5, grain: false, size: 1 },
  cerrado: { colors: [0xffd21f, 0xffb81f, 0xb8a040], count: 46, fall: 0.7, wind: 0.9, grain: false, size: 0.85 },
  pantanal: { colors: [0xff8ac0, 0xffb6d8, 0x7cc455], count: 44, fall: 0.6, wind: 0.6, grain: false, size: 0.8 },
  pampa: { colors: [0xc9a640, 0xa8b850, 0xd8803a], count: 36, fall: 0.6, wind: 1.8, grain: false, size: 0.75 },
  minas: { colors: [0x6cb04a, 0xd89a3a, 0xc9653a], count: 34, fall: 0.6, wind: 0.6, grain: false, size: 0.8 },
  sertao: { colors: [0xc9a14a, 0xa87838, 0xe8b878], count: 40, fall: 0.35, wind: 2.2, grain: true, size: 0.55 },
  lencois: { colors: [0xfff6dc, 0xf6e8c0, 0xffffff], count: 70, fall: 0.2, wind: 3.0, grain: true, size: 0.4 },
  floripa: { colors: [0x58a244, 0xffffff, 0x8ccc5a], count: 26, fall: 0.5, wind: 1.6, grain: false, size: 0.7 },
  favela: { colors: [0x6cb04a, 0xe8dcc0, 0xffc04a], count: 18, fall: 0.5, wind: 1.0, grain: false, size: 0.6 },
};

const MAX_DUST = 96;
const MAX_AMBIENT = 70;
const RANGE_Z = 46;
const STAR_COUNT = 5;
const COMIC_LIFE = 1.0;

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function starPath(g: CanvasRenderingContext2D, cx: number, cy: number, points: number, outer: number, inner: number) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.closePath();
}

export function createRunnerFx(scene: THREE.Scene) {
  const root = new THREE.Group();
  root.name = 'Runner_FX';
  scene.add(root);

  /* ---------------- Poeira ---------------- */
  const dPos = new Float32Array(MAX_DUST * 3);
  const dData = new Float32Array(MAX_DUST * 2); // tamanho, alfa
  const dVel = new Float32Array(MAX_DUST * 3);
  const dAge = new Float32Array(MAX_DUST).fill(9);
  const dLife = new Float32Array(MAX_DUST).fill(1);
  const dSize = new Float32Array(MAX_DUST);
  const dustGeo = new THREE.BufferGeometry();
  const dPosAttr = new THREE.BufferAttribute(dPos, 3).setUsage(THREE.DynamicDrawUsage);
  const dDataAttr = new THREE.BufferAttribute(dData, 2).setUsage(THREE.DynamicDrawUsage);
  dustGeo.setAttribute('position', dPosAttr);
  dustGeo.setAttribute('aData', dDataAttr);
  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uColor: { value: new THREE.Color() }, uScale: { value: 600 } },
    vertexShader: /* glsl */ `
      attribute vec2 aData;
      uniform float uScale;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = min(aData.x * uScale / max(0.1, -mv.z), 46.0);
        vA = aData.y * smoothstep(2.6, 4.6, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vA;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p + vec2(sin(p.y * 14.0), cos(p.x * 12.0)) * 0.035);
        if (d > 0.47 || vA <= 0.01) discard;
        // nuvenzinha cartoon: dois tons, borda macia
        vec3 c = uColor * (p.y > 0.08 ? 0.82 : 1.12);
        gl_FragColor = vec4(c, vA * smoothstep(0.47, 0.34, d));
        #include <colorspace_fragment>
      }`,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  root.add(dust);
  let dCur = 0;
  let dustLive = 0;
  let emitAcc = 0;
  let terrain = DEFAULT_TERRAIN;

  const spawnDust = (x: number, y: number, z: number, speed: number, scale: number) => {
    const i = dCur;
    dCur = (dCur + 1) % MAX_DUST;
    dPos[i * 3] = x + (Math.random() - 0.5) * 0.5;
    dPos[i * 3 + 1] = y + 0.08 + Math.random() * 0.1;
    dPos[i * 3 + 2] = z + Math.random() * 0.25;
    dVel[i * 3] = (Math.random() - 0.5) * 1.2;
    dVel[i * 3 + 1] = 0.5 + Math.random() * 1.1;
    dVel[i * 3 + 2] = speed * 0.025 + Math.random() * 0.3;
    dAge[i] = 0;
    dLife[i] = 0.26 + Math.random() * 0.2;
    dSize[i] = (0.26 + Math.random() * 0.24) * terrain.size * scale;
    dustLive = 1;
  };

  /* ---------------- Ambiente (GPU) ---------------- */
  const aGeo = new THREE.BufferGeometry();
  const seeds = new Float32Array(MAX_AMBIENT * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const aColors = new Float32Array(MAX_AMBIENT * 3);
  aGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_AMBIENT * 3), 3));
  aGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  aGeo.setAttribute('aColor', new THREE.BufferAttribute(aColors, 3));
  const ambientMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 }, uScroll: { value: 0 }, uFall: { value: 0.6 }, uWind: { value: 1 },
      uGrain: { value: 0 }, uSize: { value: 1 }, uScale: { value: 600 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      attribute vec3 aColor;
      uniform float uTime, uScroll, uFall, uWind, uSize, uScale;
      varying vec3 vC;
      varying float vSpin, vFade;
      void main() {
        float h = 7.0;
        float y = mod(aSeed.y * h - uTime * uFall * (0.7 + aSeed.w * 0.6), h);
        float x = mod(aSeed.x * 22.0 + uTime * uWind * (0.5 + aSeed.w) + sin(uTime * 1.3 + aSeed.w * 30.0) * 0.6, 22.0) - 11.0;
        float z = mod(aSeed.z * ${RANGE_Z}.0 + uScroll, ${RANGE_Z}.0) - ${RANGE_Z - 6}.0;
        vec4 mv = modelViewMatrix * vec4(x, y, z, 1.0);
        float dist = max(0.1, -mv.z);
        gl_PointSize = min((0.14 + aSeed.w * 0.1) * uSize * uScale / dist, 30.0);
        vC = aColor;
        vSpin = uTime * (1.5 + aSeed.x * 3.0) + aSeed.z * 20.0;
        vFade = smoothstep(1.5, 4.0, dist) * smoothstep(0.0, 0.6, y);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uGrain;
      varying vec3 vC;
      varying float vSpin, vFade;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float s = sin(vSpin), c = cos(vSpin);
        p = mat2(c, -s, s, c) * p;
        // folha: elipse que "vira" no ar; grão: disco
        p.y *= mix(1.6 + 1.2 * abs(sin(vSpin * 0.7)), 1.0, uGrain);
        float d = length(p);
        if (d > 0.48) discard;
        vec3 col = vC * (d > 0.36 && uGrain < 0.5 ? 0.45 : (p.y > 0.0 ? 0.86 : 1.1));
        gl_FragColor = vec4(col, vFade * 0.92);
        #include <colorspace_fragment>
      }`,
  });
  const ambient = new THREE.Points(aGeo, ambientMat);
  ambient.frustumCulled = false;
  ambient.visible = false;
  root.add(ambient);

  /* ---------------- Impacto cômico ---------------- */
  const starTex = canvasTexture(64, (g, s) => {
    starPath(g, s / 2, s / 2, 5, s * 0.45, s * 0.2);
    g.fillStyle = '#ffe14a';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = '#241405';
    g.stroke();
  });
  const powTex = canvasTexture(256, (g, s) => {
    starPath(g, s / 2, s / 2, 11, s * 0.49, s * 0.3);
    g.fillStyle = '#ffd21f';
    g.fill();
    g.lineWidth = 9;
    g.strokeStyle = '#241405';
    g.stroke();
    g.font = '900 78px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 14;
    g.strokeText('PÁ!', s / 2, s / 2 + 4);
    g.fillStyle = '#e8362a';
    g.fillText('PÁ!', s / 2, s / 2 + 4);
  });
  const starMat = new THREE.SpriteMaterial({ map: starTex, depthTest: false, transparent: true, toneMapped: false, fog: false });
  const powMat = new THREE.SpriteMaterial({ map: powTex, depthTest: false, transparent: true, toneMapped: false, fog: false });
  const stars = Array.from({ length: STAR_COUNT }, () => {
    const s = new THREE.Sprite(starMat);
    s.visible = false;
    s.renderOrder = 30;
    root.add(s);
    return s;
  });
  const pow = new THREE.Sprite(powMat);
  pow.visible = false;
  pow.renderOrder = 31;
  root.add(pow);
  let comic = 0;

  let mapKey = '';
  let time = 0;
  const _c = new THREE.Color();
  let squashed: THREE.Object3D | null = null;
  const savedScale = new THREE.Vector3();
  let savedRotZ = 0;
  let savedY = 0;

  return {
    root,
    setMap(id: string) {
      if (id === mapKey) return;
      mapKey = id;
      terrain = TERRAIN[id] ?? DEFAULT_TERRAIN;
      dustMat.uniforms.uColor.value.setHex(terrain.dust);
      const a = AMBIENT[id];
      ambient.visible = Boolean(a);
      if (!a) return;
      for (let i = 0; i < a.count; i++) {
        _c.setHex(a.colors[i % a.colors.length]);
        aColors[i * 3] = _c.r;
        aColors[i * 3 + 1] = _c.g;
        aColors[i * 3 + 2] = _c.b;
      }
      aGeo.attributes.aColor.needsUpdate = true;
      aGeo.setDrawRange(0, a.count);
      ambientMat.uniforms.uFall.value = a.fall;
      ambientMat.uniforms.uWind.value = a.wind;
      ambientMat.uniforms.uGrain.value = a.grain ? 1 : 0;
      ambientMat.uniforms.uSize.value = a.size;
    },
    /** Poeira contínua atrás das patas, proporcional à velocidade e ao terreno. */
    pawDust(x: number, y: number, z: number, speed: number, dt: number) {
      if (speed < 3) return;
      emitAcc += dt * terrain.rate * Math.min(48, speed * 2.2);
      while (emitAcc >= 1) {
        emitAcc -= 1;
        spawnDust(x, y, z + 0.4, speed, 0.8 + Math.min(0.6, speed / 40));
      }
    },
    /** Baforada de aterrissagem / impacto. */
    puff(x: number, y: number, z: number, n = 10) {
      for (let i = 0; i < n; i++) spawnDust(x, y, z, 6, 1.7);
    },
    impact(x: number, y: number, z: number) {
      comic = COMIC_LIFE;
      pow.position.set(x, y + 1.55, z - 0.3);
      for (let i = 0; i < 14; i++) spawnDust(x, y, z, 5, 2);
    },
    get comicActive() {
      return comic > 0;
    },
    update(dt: number, moveZ: number, viewportHeight: number, head: THREE.Object3D | null) {
      time += dt;
      ambientMat.uniforms.uTime.value = time;
      ambientMat.uniforms.uScroll.value = (ambientMat.uniforms.uScroll.value + moveZ) % RANGE_Z;
      ambientMat.uniforms.uScale.value = dustMat.uniforms.uScale.value = viewportHeight * 0.85;

      if (dustLive) {
        let live = 0;
        for (let i = 0; i < MAX_DUST; i++) {
          if (dAge[i] >= dLife[i]) continue;
          dAge[i] += dt;
          const k = dAge[i] / dLife[i];
          if (k >= 1) {
            dData[i * 2 + 1] = 0;
            continue;
          }
          live = 1;
          const drag = Math.max(0, 1 - 2.6 * dt);
          dVel[i * 3] *= drag;
          dVel[i * 3 + 1] *= drag;
          dPos[i * 3] += dVel[i * 3] * dt;
          dPos[i * 3 + 1] += dVel[i * 3 + 1] * dt;
          dPos[i * 3 + 2] += dVel[i * 3 + 2] * dt + moveZ * 0.06;
          dData[i * 2] = dSize[i] * (0.65 + k * 0.9);
          dData[i * 2 + 1] = terrain.alpha * (1 - k);
        }
        dustLive = live;
        dPosAttr.needsUpdate = true;
        dDataAttr.needsUpdate = true;
      }

      if (comic > 0) {
        comic = Math.max(0, comic - dt);
        const age = COMIC_LIFE - comic;
        pow.visible = age < 0.42;
        const pop = Math.min(1, age / 0.09);
        pow.scale.setScalar(1.7 * pop * (1 + 0.12 * Math.sin(age * 40)));
        for (let i = 0; i < STAR_COUNT; i++) {
          const s = stars[i];
          s.visible = comic > 0 && head !== null;
          if (!head) continue;
          const a = time * 8 + (i / STAR_COUNT) * Math.PI * 2;
          s.position.set(head.position.x + Math.cos(a) * 0.62, head.position.y + 1.45 + Math.sin(a * 2) * 0.08, head.position.z + Math.sin(a) * 0.35);
          s.scale.setScalar(0.32 * Math.min(1, comic * 3));
        }
      }
    },
    /** Achata-estica do personagem só durante o render (não interfere na física). Chamar restore() depois. */
    applyComic(target: THREE.Object3D) {
      if (comic <= 0) return;
      squashed = target;
      savedScale.copy(target.scale);
      savedRotZ = target.rotation.z;
      savedY = target.position.y;
      const age = COMIC_LIFE - comic;
      const wobble = Math.sin(age * 22) * Math.exp(-age * 4.5);
      target.scale.set(savedScale.x * (1 + wobble * 0.5), savedScale.y * (1 - wobble * 0.55), savedScale.z * (1 + wobble * 0.3));
      target.rotation.z = savedRotZ + Math.sin(age * 17) * Math.exp(-age * 3.5) * 0.55;
      target.position.y = savedY + Math.max(0, Math.sin((age / 0.45) * Math.PI)) * 0.45;
    },
    restore() {
      if (!squashed) return;
      squashed.scale.copy(savedScale);
      squashed.rotation.z = savedRotZ;
      squashed.position.y = savedY;
      squashed = null;
    },
    clear() {
      comic = 0;
      dustLive = 0;
      dAge.fill(9);
      dData.fill(0);
      dDataAttr.needsUpdate = true;
      pow.visible = false;
      for (const s of stars) s.visible = false;
    },
    dispose() {
      scene.remove(root);
      dustGeo.dispose();
      aGeo.dispose();
      dustMat.dispose();
      ambientMat.dispose();
      starMat.dispose();
      powMat.dispose();
      starTex.dispose();
      powTex.dispose();
    },
  };
}
