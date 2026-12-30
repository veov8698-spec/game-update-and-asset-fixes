import * as THREE from 'three';
import { getOssoCoinFaceTexture, type OssoCoinDenom } from './ossoCoinArt';

/**
 * COLETA DE OSSOCOIN — suave e limpa: 1 anel fino que se dissolve, 4 brilhinhos e 1 moeda que
 * desliza em arco até o contador do HUD. Sem clarão, sem tremor de câmera, sem poluição na pista.
 * Zero-GC: 3 InstancedMesh pré-alocados que ficam invisíveis quando não há coleta ativa.
 */
export interface CoinCollectFx {
  trigger: (x: number, y: number, z: number, denom: OssoCoinDenom) => void;
  update: (dt: number, camera: THREE.PerspectiveCamera) => void;
  clear: () => void;
  dispose: () => void;
  readonly root: THREE.Group;
}

const MAX_SPARKS = 56;
const SPARKS_PER_COIN = 9;
const MAX_SCORES = 4;
const SCORE_LIFE = 0.65;
const GLOW_LIFE = 0.22;
const MAX_RINGS = 5;
const MAX_FLIERS = 8;
const RING_LIFE = 0.32;
const FLY_LIFE = 0.5;
const HUD_NDC_X = 0.5;
const HUD_NDC_Y = 0.92;
const FLY_DEPTH = 3.2;

/** Brilho de 4 pontas finas no plano XY. */
function sparkleGeometry(): THREE.BufferGeometry {
  const v: number[] = [];
  const at = (i: number): [number, number] => {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 === 0 ? 1 : 0.24;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  for (let i = 0; i < 8; i++) {
    const [ax, ay] = at(i);
    const [bx, by] = at(i + 1);
    v.push(0, 0, 0, ax, ay, 0, bx, by, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  return g;
}

function radialTexture(): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - (n - 1) / 2, y - (n - 1) / 2) / (n / 2);
      const a = Math.pow(Math.max(0, 1 - d), 2);
      data.set([255, 214, 90, Math.round(a * 255)], (y * n + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, n, n);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function scoreTexture(value: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 80;
  const g = c.getContext('2d')!;
  g.font = '900 58px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 11;
  g.strokeStyle = '#2a1703';
  g.strokeText(`+${value}`, 80, 42);
  g.fillStyle = '#ffe14a';
  g.fillText(`+${value}`, 80, 42);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createCoinCollectFx(scene: THREE.Scene): CoinCollectFx {
  const root = new THREE.Group();
  root.name = 'OssoCoin_Collect_FX';

  const sparkGeo = sparkleGeometry();
  const ringGeo = new THREE.RingGeometry(0.93, 1, 36);
  const coinGeo = new THREE.CircleGeometry(1, 22);
  const base = { side: THREE.DoubleSide, toneMapped: false, fog: false, transparent: true, depthWrite: false } as const;
  const sparkMat = new THREE.MeshBasicMaterial({ ...base, color: 0xfff1b8, opacity: 0.92 });
  // Aditivo + cor por instância: escurecer a cor = dissolver o anel sem trocar opacidade por material
  const ringMat = new THREE.MeshBasicMaterial({ ...base, color: 0xffffff, blending: THREE.AdditiveBlending });
  const flierMat = new THREE.MeshBasicMaterial({ ...base, map: getOssoCoinFaceTexture(10), depthTest: false });

  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, order: number) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.renderOrder = order;
    root.add(m);
    return m;
  };
  const rings = mk(ringGeo, ringMat, MAX_RINGS, 2);
  const sparks = mk(sparkGeo, sparkMat, MAX_SPARKS, 3);
  const fliers = mk(coinGeo, flierMat, MAX_FLIERS, 20);

  const sp = Array.from({ length: MAX_SPARKS }, () => ({ on: false, t: 0, life: 0.4, x: 0, y: 0, z: 0, vx: 0, vy: 0, s: 0 }));
  const rg = Array.from({ length: MAX_RINGS }, () => ({ on: false, t: 0, x: 0, y: 0, z: 0 }));
  const fl = Array.from({ length: MAX_FLIERS }, () => ({ on: false, t: 0, x: 0, y: 0, z: 0 }));
  let sCur = 0;
  let rCur = 0;
  let fCur = 0;

  // Clarão curto na coleta e "+valor" flutuante (texturas geradas uma vez por valor)
  const glowTex = radialTexture();
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, fog: false });
  const glow = new THREE.Sprite(glowMat);
  glow.visible = false;
  glow.renderOrder = 4;
  root.add(glow);
  let glowT = GLOW_LIFE;
  const scoreTextures = new Map<number, THREE.CanvasTexture>();
  const scores = Array.from({ length: MAX_SCORES }, () => {
    const mat = new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.renderOrder = 22;
    root.add(sprite);
    return { sprite, mat, t: SCORE_LIFE };
  });
  let scoreCur = 0;

  const _d = new THREE.Object3D();
  const _c = new THREE.Color();
  const _hud = new THREE.Vector3();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);

  const flush = () => {
    rings.instanceMatrix.needsUpdate = true;
    sparks.instanceMatrix.needsUpdate = true;
    fliers.instanceMatrix.needsUpdate = true;
  };
  const clear = () => {
    for (let i = 0; i < MAX_SPARKS; i++) { sp[i].on = false; sparks.setMatrixAt(i, zero); }
    for (let i = 0; i < MAX_RINGS; i++) { rg[i].on = false; rings.setMatrixAt(i, zero); }
    for (let i = 0; i < MAX_FLIERS; i++) { fl[i].on = false; fliers.setMatrixAt(i, zero); }
    flush();
    glow.visible = false;
    glowT = GLOW_LIFE;
    for (const sc of scores) { sc.sprite.visible = false; sc.t = SCORE_LIFE; }
    root.visible = false;
  };
  for (let i = 0; i < MAX_RINGS; i++) rings.setColorAt(i, _c.setRGB(0, 0, 0));
  clear();
  scene.add(root);

  return {
    root,
    clear,
    trigger: (x, y, z, denom) => {
      root.visible = true;
      glow.position.set(x, y, z + 0.1);
      glow.visible = true;
      glowT = 0;
      let tex = scoreTextures.get(denom);
      if (!tex) { tex = scoreTexture(denom); scoreTextures.set(denom, tex); }
      const sc = scores[scoreCur];
      scoreCur = (scoreCur + 1) % MAX_SCORES;
      if (sc.mat.map !== tex) { sc.mat.map = tex; sc.mat.needsUpdate = true; }
      sc.sprite.position.set(x, y + 0.45, z + 0.2);
      sc.sprite.visible = true;
      sc.t = 0;
      const r = rg[rCur];
      r.on = true; r.t = 0; r.x = x; r.y = y; r.z = z + 0.2;
      rCur = (rCur + 1) % MAX_RINGS;
      for (let k = 0; k < SPARKS_PER_COIN; k++) {
        const p = sp[sCur];
        const a = (k / SPARKS_PER_COIN) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
        p.on = true; p.t = 0; p.life = 0.34 + Math.random() * 0.12;
        p.x = x + Math.cos(a) * 0.16; p.y = y + Math.sin(a) * 0.16; p.z = z + 0.24;
        const speed = 1.1 + Math.random() * 1.5;
        p.vx = Math.cos(a) * speed; p.vy = Math.sin(a) * speed + 0.35;
        p.s = 0.05 + Math.random() * 0.05;
        sCur = (sCur + 1) % MAX_SPARKS;
      }
      const f = fl[fCur];
      f.on = true; f.t = 0; f.x = x; f.y = y; f.z = z + 0.25;
      fCur = (fCur + 1) % MAX_FLIERS;
    },
    update: (dt, camera) => {
      if (!root.visible) return;
      let live = 0;
      if (glowT < GLOW_LIFE) {
        glowT += dt;
        const g = Math.min(1, glowT / GLOW_LIFE);
        glow.scale.setScalar(0.7 + g * 0.9);
        glowMat.opacity = (1 - g) * 0.85;
        glow.visible = g < 1;
        live++;
      }
      for (const sc of scores) {
        if (sc.t >= SCORE_LIFE) continue;
        sc.t += dt;
        const k = Math.min(1, sc.t / SCORE_LIFE);
        const pop = Math.min(1, k * 6);
        sc.sprite.position.y += dt * 1.5 * (1 - k);
        sc.sprite.scale.set(0.82 * pop, 0.41 * pop, 1);
        sc.mat.opacity = 1 - Math.max(0, (k - 0.6) / 0.4);
        sc.sprite.visible = k < 1;
        live++;
      }
      for (let i = 0; i < MAX_RINGS; i++) {
        const r = rg[i];
        if (!r.on) continue;
        r.t += dt;
        const k = r.t / RING_LIFE;
        if (k >= 1) { r.on = false; rings.setMatrixAt(i, zero); continue; }
        live++;
        const e = 1 - (1 - k) * (1 - k);
        _d.position.set(r.x, r.y, r.z);
        _d.quaternion.copy(camera.quaternion);
        _d.scale.setScalar(0.2 + e * 0.26);
        _d.updateMatrix();
        rings.setMatrixAt(i, _d.matrix);
        const fade = (1 - k) * 0.7;
        rings.setColorAt(i, _c.setRGB(fade, fade * 0.78, fade * 0.26));
      }
      if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
      for (let i = 0; i < MAX_SPARKS; i++) {
        const p = sp[i];
        if (!p.on) continue;
        p.t += dt;
        const k = p.t / p.life;
        if (k >= 1) { p.on = false; sparks.setMatrixAt(i, zero); continue; }
        live++;
        const drag = Math.max(0, 1 - 4 * dt);
        p.vx *= drag; p.vy *= drag;
        p.x += p.vx * dt; p.y += p.vy * dt;
        _d.position.set(p.x, p.y, p.z);
        _d.quaternion.copy(camera.quaternion);
        _d.scale.setScalar(p.s * Math.sin(Math.min(1, k * 1.05) * Math.PI));
        _d.updateMatrix();
        sparks.setMatrixAt(i, _d.matrix);
      }
      // Alvo = contador de moedas do HUD convertido para coordenadas de mundo
      _hud.set(HUD_NDC_X, HUD_NDC_Y, 0.5).unproject(camera).sub(camera.position).normalize().multiplyScalar(FLY_DEPTH).add(camera.position);
      for (let i = 0; i < MAX_FLIERS; i++) {
        const f = fl[i];
        if (!f.on) continue;
        f.t += dt;
        const k = f.t / FLY_LIFE;
        if (k >= 1) { f.on = false; fliers.setMatrixAt(i, zero); continue; }
        live++;
        const e = k * k * (3 - 2 * k);
        const u = 1 - e;
        _d.position.set(
          u * u * f.x + 2 * u * e * f.x + e * e * _hud.x,
          u * u * f.y + 2 * u * e * (f.y + 1.1) + e * e * _hud.y,
          u * u * f.z + 2 * u * e * (f.z + 0.5) + e * e * _hud.z,
        );
        _d.quaternion.copy(camera.quaternion);
        _d.scale.setScalar(0.14 * (1 - e * 0.65));
        _d.updateMatrix();
        fliers.setMatrixAt(i, _d.matrix);
      }
      flush();
      if (live === 0) root.visible = false;
    },
    dispose: () => {
      scene.remove(root);
      rings.dispose(); sparks.dispose(); fliers.dispose();
      sparkGeo.dispose(); ringGeo.dispose(); coinGeo.dispose();
      sparkMat.dispose(); ringMat.dispose(); flierMat.dispose();
      glowTex.dispose(); glowMat.dispose();
      for (const sc of scores) sc.mat.dispose();
      scoreTextures.forEach((t) => t.dispose());
    },
  };
}
