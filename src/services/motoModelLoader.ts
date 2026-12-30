import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getMotoSpecById, type MotorcycleSpec } from '../game/motosCatalog';
import {
  createSeatedMotoboyRider,
  DEFAULT_MOTO_ERGONOMICS,
  getBrazilianPizzaBoxLidTexture,
  type MotoErgonomics,
  type MotoboyCharacterId,
  type SeatedMotoboyRiderInstance,
} from './motoboyModelLoader';
import { mergeStaticMeshesInGroup } from '../game/staticMeshBatcher';
import { initMeshSimplifier, simplifyStaticGeometry } from '../game/meshSimplifier';
import { detectDevicePerformanceProfile } from './devicePerformance';

export interface MotoInstance {
  spec: MotorcycleSpec;
  root: THREE.Group;
  steeringPivot: THREE.Object3D | null;
  sideStandPivot?: THREE.Object3D | null;
  frontWheel: THREE.Object3D | null;
  rearWheel: THREE.Object3D | null;
  getExhaustWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
  setRider: (riderId: MotoboyCharacterId | null) => void;
  setRiderVisible: (visible: boolean) => void;
  setRiderDamageFlash: (intensity: number) => void;
  setRiderThermalVision: (intensity: number) => void;
  setRiderBurning: (intensity: number) => void;
  triggerRiderSquash: (strength?: number) => void;
  triggerRiderCashFlash: (hexColor: number, intensity?: number) => void;
  setPizzaBoxCount: (count: number) => void;
  setPizzaAiming: (active: boolean, side?: -1 | 1) => void;
  triggerPizzaThrow: (side: -1 | 1) => void;
  setRiderKnockoutFall: (factor01: number) => void;
  /** Define manualmente o estado do pezinho (1 = apoiado no chão, 0 = recolhido junto ao quadro; null = automático). */
  setKickstandState?: (deployed01: number | null) => void;
  /** Lê o estado atual (0..1) do descanso lateral. */
  getKickstandState?: () => number;
  prepareDeparture?: () => void;
  /** Dispara um pulso de irregularidade/buraco da via absorvido pela suspensão e pelo corpo do piloto. */
  triggerSurfaceBump?: (strength?: number) => void;
  /** Caixas de pizza pulam para cima e voltam (rampa/aterrissagem) */
  hopPizzas?: () => void;
  /** side: -1/1 lado do cão; near 0..1 chutar/abanar; look 0..1 olhar para trás */
  setChaser?: (side: number, near: number, look: number) => void;
  update: (
    dt: number,
    speed: number,
    steerLean: number,
    pitchAngle: number,
    externalRollOverride?: number,
    handlebarWobble?: number,
    throttleDelta?: number
  ) => void;
  dispose: () => void;
}

interface BakedMeshBucket {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  castShadow: boolean;
  receiveShadow: boolean;
  isOutline: boolean;
  layer: 'chassis' | 'steering' | 'sidestand';
}

interface BakedWheelPlacement {
  parentLayer: 'chassis' | 'steering';
  matrix: THREE.Matrix4;
  wheelR: number;
  tireW: number;
  zCenter: number;
  isFront: boolean;
}

interface BakedMotoTemplate {
  buckets: BakedMeshBucket[];
  hasSteeringPivot: boolean;
  steeringMatrix: THREE.Matrix4;
  hasSideStand: boolean;
  sideStandHingePos: THREE.Vector3;
  frontWheel: BakedWheelPlacement | null;
  rearWheel: BakedWheelPlacement | null;
  gripPos: THREE.Vector3;
  exhaustPos: THREE.Vector3;
  ergonomics: MotoErgonomics;
  wheelAccentHex: number;
}

const perMotoSceneCache = new Map<string, Promise<THREE.Group>>();
const bakedMotoTemplateCache = new Map<string, Promise<BakedMotoTemplate>>();
const sharedInstScratchMat = new THREE.Matrix4();

// Caches globais (Zero GC Alloc / Reuso de Shaders e Geometrias de Borda)
let sharedCartoonGradientMap: THREE.DataTexture | null = null;
let sharedBlackOutlineMat: THREE.MeshBasicMaterial | null = null;
let sharedBlackCreaseLineMat: THREE.LineBasicMaterial | null = null;
const cartoonMaterialCache = new WeakMap<THREE.Material, THREE.Material>();
const edgesGeometryCache = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>();

// Vetores e quaternions scratch para direção/manoplas/pedaleiras/pezinho sem alocar no loop (Zero GC)
const _leftGripWorld = new THREE.Vector3();
const _rightGripWorld = new THREE.Vector3();
const _leftFootPegWorld = new THREE.Vector3();
const _rightFootPegWorld = new THREE.Vector3();
const _steerDeltaQuat = new THREE.Quaternion();
// Pino oblíquo real da dobradiça do descanso lateral: gira da sapata no chão (-0.12,-0.285,+0.08) para paralelo ao quadro (-0.04,-0.018,+0.316)
const _kickstandHingeAxis = new THREE.Vector3(-0.927, 0.363, -0.096).normalize();
let cachedFallbackSideStandBuckets: BakedMeshBucket[] | null = null;
const _riderMotionScratch = {
  throttleDelta: 0,
  speed: 0,
  leftFootPegWorld: _leftFootPegWorld,
  rightFootPegWorld: _rightFootPegWorld,
  kickstandKick01: 0,
  syncKickstand: false,
  brakeIntensity: 0,
  roadBump: 0,
  yawRate: 0,
};

/**
 * Calcula o eixo real da coluna de direção (rake/caster) a partir do cubo dianteiro
 * relativo ao pivô do guidão (+X frente, +Y cima no espaço local do pivô).
 */
export function computeForkStemAxis(
  frontAxleLocal: { x: number; y: number; z: number },
  out = new THREE.Vector3()
): THREE.Vector3 {
  const dx = -frontAxleLocal.x;
  const dy = -frontAxleLocal.y;
  if (frontAxleLocal.y < -0.05 && Math.hypot(dx, dy) > 0.05) {
    return out.set(dx, dy, 0).normalize();
  }
  return out.set(0, 1, 0);
}

/**
 * Aplica o esterço da roda/guidão em torno do eixo da mesa preservando a orientação base (+90° Y do chassi).
 */
export function computeSteeredPivotQuaternion(
  baseQuaternion: THREE.Quaternion,
  stemAxisLocal: THREE.Vector3,
  steerAngleRad: number,
  out = new THREE.Quaternion()
): THREE.Quaternion {
  _steerDeltaQuat.setFromAxisAngle(stemAxisLocal, steerAngleRad);
  return out.copy(baseQuaternion).multiply(_steerDeltaQuat);
}

// Cache global de geometrias e materiais do Bagageiro + Pilha de Caixas de Pizza Cartoon (Referência 4!)
const PIZZA_BOX_PALETTE_HEX = [
  0xd9a05b, // Papelão Kraft Clássico (Referência 4)
  0xef4444, // Vermelho Pizzaria Tradicional
  0x16a34a, // Verde Manjericão Italiano
  0xeab308, // Amarelo Queijo Dourado
  0xf97316, // Laranja Forno a Lenha
  0xfef3c7, // Creme Artesanal
  0x0ea5e9, // Azul Express
  0x9333ea, // Roxo Especial VIP
];

let cachedCaixoteAssets: {
  rackGeo: THREE.BoxGeometry;
  backrestGeo: THREE.BoxGeometry;
  badgeFrameGeo: THREE.BoxGeometry;
  topRailGeo: THREE.BoxGeometry;
  strapGeo: THREE.BoxGeometry;
  reflectorGeo: THREE.BoxGeometry;
  badgeGeo: THREE.PlaneGeometry;
  sideBridgeGeo: THREE.BoxGeometry;
  sideTrayGeo: THREE.BoxGeometry;
  sideGuardBackGeo: THREE.BoxGeometry;
  sideGuardOuterGeo: THREE.BoxGeometry;
  sideStrapGeo: THREE.BoxGeometry;
  sideReflectorGeo: THREE.BoxGeometry;
  pizzaBaseGeo: THREE.BoxGeometry;
  pizzaLidGeo: THREE.BoxGeometry;
  pizzaNotchGeo: THREE.CylinderGeometry;
  pizzaTopEmblemGeo: THREE.PlaneGeometry;
  rackMat: THREE.MeshToonMaterial;
  rackTrimMat: THREE.MeshToonMaterial;
  strapMat: THREE.MeshToonMaterial;
  caixoteVcToonMat: THREE.MeshToonMaterial;
  notchMat: THREE.MeshToonMaterial;
  reflectorRedMat: THREE.MeshToonMaterial;
  reflectorYellowMat: THREE.MeshToonMaterial;
  badgeMat: THREE.MeshBasicMaterial;
  pizzaTopEmblemMat: THREE.MeshBasicMaterial;
  pizzaBoxMats: THREE.MeshToonMaterial[];
} | null = null;

interface CachedMotoWheelAssets {
  tireGeo: THREE.LatheGeometry;
  treadLugGeo: THREE.BoxGeometry;
  rimBarrelGeo: THREE.ExtrudeGeometry;
  rimLipGeo: THREE.TorusGeometry;
  rimStripeGeo: THREE.TorusGeometry;
  spokeGeo: THREE.BoxGeometry;
  hubCoreGeo: THREE.CylinderGeometry;
  hubCapGeo: THREE.CylinderGeometry;
  lugBoltGeo: THREE.CylinderGeometry;
  rotorCarrierGeo: THREE.ExtrudeGeometry;
  rotorRingGeo: THREE.ExtrudeGeometry;
  sprocketRingGeo: THREE.ExtrudeGeometry;
  vcToonMat: THREE.MeshToonMaterial;
  tireVcGeo: THREE.BufferGeometry;
  treadLugVcGeo: THREE.BufferGeometry;
  rimBarrelVcGeo: THREE.BufferGeometry;
  rimLipVcGeo: THREE.BufferGeometry;
  spokeVcGeo: THREE.BufferGeometry;
  hubCoreVcGeo: THREE.BufferGeometry;
  hubCapVcGeo: THREE.BufferGeometry;
  lugBoltVcGeo: THREE.BufferGeometry;
  rotorCarrierVcGeo: THREE.BufferGeometry;
  rotorRingVcGeo: THREE.BufferGeometry;
  sprocketRingVcGeo: THREE.BufferGeometry;
  stripeMats: Map<number, THREE.MeshBasicMaterial>;
}
let cachedWheelAssets: CachedMotoWheelAssets | null = null;

function makeBakedVertexColorGeo(srcGeo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  if (g.getAttribute('uv1')) g.deleteAttribute('uv1');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const count = g.getAttribute('position').count;
  const col = new THREE.Color(colorHex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function makePlainOutlineGeo(
  srcGeo: THREE.BufferGeometry,
  x = 0,
  y = 0,
  z = 0,
  rotZ = 0
): THREE.BufferGeometry {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal') {
      g.deleteAttribute(attrName);
    }
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (rotZ !== 0) g.rotateZ(rotZ);
  if (x !== 0 || y !== 0 || z !== 0) g.translate(x, y, z);
  return g;
}

function createCaixoteBadgeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  // Fundo amarelo vibrante cartoon com moldura dupla contrastante e sombra limpa
  const bgGrad = ctx.createLinearGradient(0, 0, 0, 320);
  bgGrad.addColorStop(0, '#fef9c3');
  bgGrad.addColorStop(0.5, '#fef08a');
  bgGrad.addColorStop(1, '#facc15');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 512, 320);

  ctx.strokeStyle = '#0d0b0a';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 498, 306);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 476, 284);

  // Faixa superior vermelha destaque
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(26, 26, 460, 68);
  ctx.strokeStyle = '#0d0b0a';
  ctx.lineWidth = 5;
  ctx.strokeRect(26, 26, 460, 68);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('📢 DIVULGUE NA VILA!', 256, 61);

  // Texto principal central com contorno nítido (zero interferência visual)
  ctx.fillStyle = '#111827';
  ctx.font = '900 44px sans-serif';
  ctx.fillText('COLOQUE SEU', 256, 148);

  ctx.fillStyle = '#b91c1c';
  ctx.font = '900 50px sans-serif';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeText('ANÚNCIO AQUI!', 256, 218);
  ctx.fillText('ANÚNCIO AQUI!', 256, 218);

  // Rodapé outdoor limpo
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 20px monospace';
  ctx.fillText('★ ESPAÇO PUBLICITÁRIO VIP ★', 256, 276);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function ensureCaixoteAssets() {
  if (cachedCaixoteAssets) return cachedCaixoteAssets;
  const gradientMap = getMotoCartoonGradientMap();
  cachedCaixoteAssets = {
    rackGeo: new THREE.BoxGeometry(0.46, 0.042, 0.44),
    backrestGeo: new THREE.BoxGeometry(0.46, 0.275, 0.048),
    badgeFrameGeo: new THREE.BoxGeometry(0.422, 0.248, 0.016),
    topRailGeo: new THREE.BoxGeometry(0.48, 0.026, 0.032),
    strapGeo: new THREE.BoxGeometry(0.024, 0.48, 0.036),
    reflectorGeo: new THREE.BoxGeometry(0.028, 0.16, 0.016),
    badgeGeo: new THREE.PlaneGeometry(0.394, 0.22),
    sideBridgeGeo: new THREE.BoxGeometry(0.16, 0.026, 0.22),
    sideTrayGeo: new THREE.BoxGeometry(0.275, 0.026, 0.285),
    sideGuardBackGeo: new THREE.BoxGeometry(0.275, 0.135, 0.022),
    sideGuardOuterGeo: new THREE.BoxGeometry(0.02, 0.115, 0.285),
    sideStrapGeo: new THREE.BoxGeometry(0.285, 0.16, 0.02),
    sideReflectorGeo: new THREE.BoxGeometry(0.14, 0.032, 0.012),
    pizzaBaseGeo: new THREE.BoxGeometry(0.40, 0.044, 0.40),
    pizzaLidGeo: new THREE.BoxGeometry(0.416, 0.018, 0.416),
    pizzaNotchGeo: new THREE.CylinderGeometry(0.038, 0.038, 0.022, 12),
    pizzaTopEmblemGeo: new THREE.PlaneGeometry(0.39, 0.39),
    rackMat: new THREE.MeshToonMaterial({ color: 0x1e293b, gradientMap }),
    rackTrimMat: new THREE.MeshToonMaterial({ color: 0x334155, gradientMap }),
    strapMat: new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap }),
    caixoteVcToonMat: new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap }),
    notchMat: new THREE.MeshToonMaterial({ color: 0x78350f, gradientMap }),
    reflectorRedMat: new THREE.MeshToonMaterial({
      color: 0xef4444,
      emissive: new THREE.Color(0x991b1b),
      emissiveIntensity: 0.42,
      gradientMap,
    }),
    reflectorYellowMat: new THREE.MeshToonMaterial({
      color: 0xfde047,
      emissive: new THREE.Color(0xca8a04),
      emissiveIntensity: 0.35,
      gradientMap,
    }),
    badgeMat: new THREE.MeshBasicMaterial({ map: createCaixoteBadgeTexture() }),
    pizzaTopEmblemMat: new THREE.MeshBasicMaterial({
      map: getBrazilianPizzaBoxLidTexture(),
    }),
    pizzaBoxMats: PIZZA_BOX_PALETTE_HEX.map(
      (hex) => new THREE.MeshToonMaterial({ color: hex, gradientMap })
    ),
  };
  return cachedCaixoteAssets;
}

function ensureWheelAssets(): CachedMotoWheelAssets {
  if (cachedWheelAssets) return cachedWheelAssets;
  const gradientMap = getMotoCartoonGradientMap();

  // Perfil esportivo arredondado de pneu (raio normalizado R = 1.0, meia-largura 0.48 em Z local após rotação)
  const tirePts: THREE.Vector2[] = [
    new THREE.Vector2(0.67, -0.34),
    new THREE.Vector2(0.75, -0.45),
    new THREE.Vector2(0.87, -0.48),
    new THREE.Vector2(0.955, -0.40),
    new THREE.Vector2(1.0, -0.20),
    new THREE.Vector2(1.0, 0.20),
    new THREE.Vector2(0.955, 0.40),
    new THREE.Vector2(0.87, 0.48),
    new THREE.Vector2(0.75, 0.45),
    new THREE.Vector2(0.67, 0.34),
    new THREE.Vector2(0.67, -0.34),
  ];
  const tireGeo = new THREE.LatheGeometry(tirePts, 20);
  tireGeo.rotateX(Math.PI * 0.5);

  const makeHollowRingGeo = (outerR: number, innerR: number, depth: number, segments = 16) => {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: false,
      curveSegments: segments,
    });
    geo.translate(0, 0, -depth * 0.5);
    return geo;
  };

  const treadLugGeo = new THREE.BoxGeometry(0.095, 0.026, 0.42);
  // Aro vazado 3D real: parede externa do aro aberta no centro para os raios ficarem visíveis dos dois lados
  const rimBarrelGeo = makeHollowRingGeo(0.692, 0.608, 0.62, 16);
  const rimLipGeo = new THREE.TorusGeometry(0.682, 0.032, 6, 20);
  const rimStripeGeo = new THREE.TorusGeometry(0.722, 0.017, 5, 20);
  const spokeGeo = new THREE.BoxGeometry(0.49, 0.056, 0.15);
  const hubCoreGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.72, 12);
  hubCoreGeo.rotateX(Math.PI * 0.5);
  const hubCapGeo = new THREE.CylinderGeometry(0.11, 0.135, 0.80, 12);
  hubCapGeo.rotateX(Math.PI * 0.5);
  const lugBoltGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.76, 8);
  lugBoltGeo.rotateX(Math.PI * 0.5);
  const rotorCarrierGeo = makeHollowRingGeo(0.285, 0.205, 0.055, 14);
  const rotorRingGeo = makeHollowRingGeo(0.465, 0.345, 0.04, 16);
  const sprocketRingGeo = makeHollowRingGeo(0.355, 0.235, 0.052, 14);

  const builtWheelAssets: CachedMotoWheelAssets = {
    tireGeo,
    treadLugGeo,
    rimBarrelGeo,
    rimLipGeo,
    rimStripeGeo,
    spokeGeo,
    hubCoreGeo,
    hubCapGeo,
    lugBoltGeo,
    rotorCarrierGeo,
    rotorRingGeo,
    sprocketRingGeo,
    vcToonMat: new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap }),
    tireVcGeo: makeBakedVertexColorGeo(tireGeo, 0x181a20),
    treadLugVcGeo: makeBakedVertexColorGeo(treadLugGeo, 0x262932),
    rimBarrelVcGeo: makeBakedVertexColorGeo(rimBarrelGeo, 0x64748b),
    rimLipVcGeo: makeBakedVertexColorGeo(rimLipGeo, 0xe2e8f0),
    spokeVcGeo: makeBakedVertexColorGeo(spokeGeo, 0xe2e8f0),
    hubCoreVcGeo: makeBakedVertexColorGeo(hubCoreGeo, 0x64748b),
    hubCapVcGeo: makeBakedVertexColorGeo(hubCapGeo, 0xf59e0b),
    lugBoltVcGeo: makeBakedVertexColorGeo(lugBoltGeo, 0xe2e8f0),
    rotorCarrierVcGeo: makeBakedVertexColorGeo(rotorCarrierGeo, 0xef4444),
    rotorRingVcGeo: makeBakedVertexColorGeo(rotorRingGeo, 0xcbd5e1),
    sprocketRingVcGeo: makeBakedVertexColorGeo(sprocketRingGeo, 0x334155),
    stripeMats: new Map<number, THREE.MeshBasicMaterial>(),
  };
  cachedWheelAssets = builtWheelAssets;
  return builtWheelAssets;
}

function getRimStripeMaterial(colorHex: number): THREE.MeshBasicMaterial {
  const w = ensureWheelAssets();
  let mat = w.stripeMats.get(colorHex);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color: colorHex });
    w.stripeMats.set(colorHex, mat);
  }
  return mat;
}

/**
 * Constrói uma roda estilizada cartoon esportiva em torno do eixo local Z,
 * preservando o raio exato e largura da moto original para nunca enterrar no asfalto.
 * Todas as 8 peças opacas compartilham 1 único MeshToonMaterial vertex-colored -> 3 DC/roda (era 10-11 DC/roda!).
 */
function buildStylizedMotoWheel(
  isFront: boolean,
  outerRadius: number,
  tireWidth: number,
  accentColorHex: number
): THREE.Group {
  const w = ensureWheelAssets();
  const outlineMat = getMotoBlackOutlineMaterial();
  const stripeMat = getRimStripeMaterial(accentColorHex);
  const wheelLowMobile = (() => {
    const p = detectDevicePerformanceProfile();
    return p.isMobile && p.tier === 'low';
  })();

  const wheelGroup = new THREE.Group();
  wheelGroup.name = isFront ? 'StylizedFrontWheel' : 'StylizedRearWheel';
  wheelGroup.scale.set(outerRadius, outerRadius, tireWidth);

  const outlineGeos: THREE.BufferGeometry[] = [];
  const addWithOutline = (
    vcGeo: THREE.BufferGeometry,
    outlineSrcGeo: THREE.BufferGeometry,
    x = 0,
    y = 0,
    z = 0
  ) => {
    const m = new THREE.Mesh(vcGeo, w.vcToonMat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = false;
    outlineGeos.push(makePlainOutlineGeo(outlineSrcGeo, x, y, z));
    wheelGroup.add(m);
    return m;
  };

  // Pneu arredondado + contorno cartoon + gomos sutis de rodagem na banda central
  addWithOutline(w.tireVcGeo, w.tireGeo);

  const treadStep = wheelLowMobile ? 2 : 1;
  for (let i = 0; i < 12; i += treadStep) {
    const theta = (i / 12) * Math.PI * 2;
    const lug = new THREE.Mesh(w.treadLugVcGeo, w.vcToonMat);
    lug.position.set(Math.cos(theta) * 0.992, Math.sin(theta) * 0.992, 0);
    lug.rotation.z = theta + Math.PI * 0.5;
    lug.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.24;
    wheelGroup.add(lug);
  }

  // Tambores do aro + aros externos de liga leve + friso colorido combinado com a moto
  addWithOutline(w.rimBarrelVcGeo, w.rimBarrelGeo);
  for (const s of [-1, 1] as const) {
    const lip = new THREE.Mesh(w.rimLipVcGeo, w.vcToonMat);
    lip.position.z = s * 0.305;
    wheelGroup.add(lip);

    const stripe = new THREE.Mesh(w.rimStripeGeo, stripeMat);
    stripe.position.z = s * 0.328;
    wheelGroup.add(stripe);
  }

  // 5 pares de raios divididos em Y (10 raios esportivos) + cubo central dourado + 5 parafusos
  for (let i = 0; i < 5; i++) {
    const baseAngle = (i / 5) * Math.PI * 2;
    for (const branch of [-1, 1] as const) {
      const ang = baseAngle + branch * 0.22;
      const sx = Math.cos(ang) * 0.425;
      const sy = Math.sin(ang) * 0.425;
      const rz = baseAngle + branch * 0.08;
      const spoke = new THREE.Mesh(w.spokeVcGeo, w.vcToonMat);
      spoke.position.set(sx, sy, 0);
      spoke.rotation.z = rz;
      if (!wheelLowMobile) {
        outlineGeos.push(makePlainOutlineGeo(w.spokeGeo, sx, sy, 0, rz));
      }
      wheelGroup.add(spoke);
    }

    if (!wheelLowMobile) {
      const bolt = new THREE.Mesh(w.lugBoltVcGeo, w.vcToonMat);
      bolt.position.set(Math.cos(baseAngle) * 0.145, Math.sin(baseAngle) * 0.145, 0);
      wheelGroup.add(bolt);
    }
  }

  addWithOutline(w.hubCoreVcGeo, w.hubCoreGeo);
  addWithOutline(w.hubCapVcGeo, w.hubCapGeo);

  // Disco de freio ventilado (esquerda na dianteira, direita na traseira) + coroa de corrente traseira
  const rotorSideZ = isFront ? -0.37 : 0.365;
  addWithOutline(w.rotorRingVcGeo, w.rotorRingGeo, 0, 0, rotorSideZ);
  addWithOutline(w.rotorCarrierVcGeo, w.rotorCarrierGeo, 0, 0, rotorSideZ + (isFront ? -0.01 : 0.01));
  if (!isFront) {
    addWithOutline(w.sprocketRingVcGeo, w.sprocketRingGeo, 0, 0, -0.37);
  }

  // Funde todos os hulls BackSide da roda em 1 único Draw Call (evita 6-17 hulls individuais por roda!)
  if (outlineGeos.length > 0) {
    const mergedOutlineGeo = mergeGeometries(outlineGeos, false);
    for (const og of outlineGeos) og.dispose();
    if (mergedOutlineGeo) {
      const mergedHull = new THREE.Mesh(mergedOutlineGeo, outlineMat);
      mergedHull.name = isFront ? 'StylizedFrontWheel_Outline' : 'StylizedRearWheel_Outline';
      mergedHull.userData.isCartoonOutline = true;
      mergedHull.userData.noStaticMerge = true;
      mergedHull.castShadow = false;
      mergedHull.receiveShadow = false;
      wheelGroup.add(mergedHull);
    }
  }

  mergeStaticMeshesInGroup(wheelGroup, { preserveLodBuckets: false });
  return wheelGroup;
}

/**
 * Constrói uma única Caixa de Pizza 3D Cartoon (idêntica à Referência 4, com tampa, recorte frontal e pizza de pepperoni no topo!)
 * usada tanto na pilha traseira da moto quanto no arremesso de entrega para os clientes!
 */
export function createSingleCartoonPizzaBoxMesh(colorIndex = 0): THREE.Group {
  const a = ensureCaixoteAssets();
  const outlineMat = getMotoBlackOutlineMaterial();
  const creaseMat = getMotoBlackCreaseLineMaterial();
  const boxMat = a.pizzaBoxMats[Math.abs(colorIndex) % a.pizzaBoxMats.length];

  const boxGroup = new THREE.Group();
  boxGroup.name = `CartoonPizzaBox_${colorIndex}`;

  const baseMesh = new THREE.Mesh(a.pizzaBaseGeo, boxMat);
  baseMesh.position.y = 0.022;
  const baseHull = new THREE.Mesh(a.pizzaBaseGeo, outlineMat);
  baseHull.userData.isCartoonOutline = true;
  baseMesh.add(baseHull);
  const baseCreases = new THREE.LineSegments(getCachedEdgesGeometry(a.pizzaBaseGeo), creaseMat);
  baseCreases.userData.isCartoonOutline = true;
  baseMesh.add(baseCreases);
  boxGroup.add(baseMesh);

  const lidMesh = new THREE.Mesh(a.pizzaLidGeo, boxMat);
  lidMesh.position.y = 0.048;
  const lidHull = new THREE.Mesh(a.pizzaLidGeo, outlineMat);
  lidHull.userData.isCartoonOutline = true;
  lidMesh.add(lidHull);
  const lidCreases = new THREE.LineSegments(getCachedEdgesGeometry(a.pizzaLidGeo), creaseMat);
  lidCreases.userData.isCartoonOutline = true;
  lidMesh.add(lidCreases);
  boxGroup.add(lidMesh);

  // Recorte semicircular frontal de abrir a caixa (Referência 4)
  const notchMesh = new THREE.Mesh(a.pizzaNotchGeo, a.notchMat);
  notchMesh.position.set(0, 0.045, 0.202);
  boxGroup.add(notchMesh);

  // Emblema circular da Pizza de Pepperoni estampado no topo da tampa
  const emblemMesh = new THREE.Mesh(a.pizzaTopEmblemGeo, a.pizzaTopEmblemMat);
  emblemMesh.rotation.x = -Math.PI * 0.5;
  emblemMesh.position.set(0, 0.0585, 0);
  boxGroup.add(emblemMesh);

  mergeStaticMeshesInGroup(boxGroup, { preserveLodBuckets: false });
  return boxGroup;
}

const _pizzaBoxPos = new THREE.Vector3();
const _pizzaBoxEuler = new THREE.Euler();
const _pizzaBoxQuat = new THREE.Quaternion();
const _pizzaBoxScale = new THREE.Vector3();
const _pizzaBoxMat = new THREE.Matrix4();
const _pizzaBoxColor = new THREE.Color();
const _pizzaZeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);

let cachedPizzaBoxInstancingAssets: {
  bodyGeo: THREE.BufferGeometry;
  notchGeo: THREE.BufferGeometry;
  emblemGeo: THREE.BufferGeometry;
  bodyMat: THREE.MeshToonMaterial;
  notchMat: THREE.MeshToonMaterial;
  emblemMat: THREE.MeshBasicMaterial;
  outlineMat: THREE.MeshBasicMaterial;
} | null = null;

function ensurePizzaBoxInstancingAssets() {
  if (cachedPizzaBoxInstancingAssets) return cachedPizzaBoxInstancingAssets;
  const a = ensureCaixoteAssets();

  const baseClone = a.pizzaBaseGeo.clone();
  baseClone.translate(0, 0.022, 0);
  const lidClone = a.pizzaLidGeo.clone();
  lidClone.translate(0, 0.048, 0);
  const bodyGeo = mergeGeometries([baseClone, lidClone], false) || baseClone.clone();
  baseClone.dispose();
  lidClone.dispose();

  const notchGeo = a.pizzaNotchGeo.clone();
  notchGeo.translate(0, 0.045, 0.202);

  const emblemGeo = a.pizzaTopEmblemGeo.clone();
  emblemGeo.rotateX(-Math.PI * 0.5);
  emblemGeo.translate(0, 0.0585, 0);

  const bodyMat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    gradientMap: getMotoCartoonGradientMap(),
  });

  cachedPizzaBoxInstancingAssets = {
    bodyGeo,
    notchGeo,
    emblemGeo,
    bodyMat,
    notchMat: a.notchMat,
    emblemMat: a.pizzaTopEmblemMat,
    // Clone exclusivo para InstancedMesh (evita alternar materialProperties.instancing com Mesh normais -> zero getProgram/frame!)
    outlineMat: getMotoBlackOutlineMaterial().clone(),
  };
  return cachedPizzaBoxInstancingAssets;
}

const REAR_PIZZA_BOX_COUNT = 8;
const SIDE_PIZZA_BOX_COUNT = 6;
const TOTAL_CAIXOTE_PIZZA_INSTANCES = REAR_PIZZA_BOX_COUNT + SIDE_PIZZA_BOX_COUNT;

function buildMotoboyDeliveryCaixote(): {
  group: THREE.Group;
  setVisibleCounts: (rearCount: number, sideCount: number) => void;
  updatePizzaStack: (crateSwayAngle: number, crateWobbleClock: number, isMoving: boolean, hop?: number) => void;
  disposeInstancers: () => void;
} {
  const a = ensureCaixoteAssets();
  const outlineMat = getMotoBlackOutlineMaterial();
  const creaseMat = getMotoBlackCreaseLineMaterial();
  const pizzaLowMobile = (() => {
    const p = detectDevicePerformanceProfile();
    return p.isMobile && p.tier === 'low';
  })();

  const group = new THREE.Group();
  group.name = 'MotoboyRearCaixote';
  // Posicionado com folga real atrás do paralama/lanterna de todas as 20 motos (tailUpperZ = 0.910 -> placa em Z = 0.943)
  group.position.set(0, 0.915, 0.675);

  const caixoteOutlineGeos: THREE.BufferGeometry[] = [];
  const addOutlinedPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    withCreases = true
  ) => {
    // Em mobile tier low ou peças opacas do rack, assa cor nos vértices -> 1 único draw call para todo o suporte metálico/cintas!
    const toon = mat as THREE.MeshToonMaterial;
    const canVcMerge =
      mat === a.rackMat ||
      mat === a.rackTrimMat ||
      mat === a.strapMat ||
      (pizzaLowMobile && (mat === a.reflectorRedMat || mat === a.reflectorYellowMat));
    const meshGeo = canVcMerge ? makeBakedVertexColorGeo(geo, toon.color.getHex()) : geo;
    const meshMat = canVcMerge ? a.caixoteVcToonMat : mat;
    const m = new THREE.Mesh(meshGeo, meshMat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = false;

    caixoteOutlineGeos.push(makePlainOutlineGeo(geo, x, y, z));

    if (withCreases && !pizzaLowMobile) {
      const creases = new THREE.LineSegments(getCachedEdgesGeometry(geo), creaseMat);
      creases.userData.isCartoonOutline = true;
      m.add(creases);
    }
    group.add(m);
    return m;
  };

  // Base metálica reforçada + encosto traseiro fechado + barra inferior + moldura 3D limpa sem recortes/intersecções
  addOutlinedPart(a.rackGeo, a.rackMat, 0, 0.0, 0);
  addOutlinedPart(a.backrestGeo, a.rackMat, 0, 0.145, 0.238);
  addOutlinedPart(a.topRailGeo, a.rackTrimMat, 0, 0.014, 0.246);
  addOutlinedPart(a.badgeFrameGeo, a.rackTrimMat, 0, 0.15, 0.258);
  // Refletores verticais limpos apenas nas bordas externas sem tampar a placa
  addOutlinedPart(a.reflectorGeo, a.reflectorRedMat, -0.245, 0.15, 0.242, false);
  addOutlinedPart(a.reflectorGeo, a.reflectorYellowMat, 0.245, 0.15, 0.242, false);

  // Placa Publicitária Traseira destacada na moldura externa (+Z = 0.943m no mundo: zero invasão de peças da moto!)
  const badge = new THREE.Mesh(a.badgeGeo, a.badgeMat);
  badge.position.set(0, 0.15, 0.268);
  group.add(badge);

  // Instancia todas as 14 Caixas de Pizza Cartoon (8 superiores + 6 laterais) em 4 Draw Calls no total
  const pAssets = ensurePizzaBoxInstancingAssets();
  const bodyInst = new THREE.InstancedMesh(pAssets.bodyGeo, pAssets.bodyMat, TOTAL_CAIXOTE_PIZZA_INSTANCES);
  const outlineInst = new THREE.InstancedMesh(pAssets.bodyGeo, pAssets.outlineMat, TOTAL_CAIXOTE_PIZZA_INSTANCES);
  const notchInst = new THREE.InstancedMesh(pAssets.notchGeo, pAssets.notchMat, TOTAL_CAIXOTE_PIZZA_INSTANCES);
  const emblemInst = new THREE.InstancedMesh(pAssets.emblemGeo, pAssets.emblemMat, TOTAL_CAIXOTE_PIZZA_INSTANCES);
  bodyInst.name = 'CaixotePizzaBoxes_Body';
  outlineInst.name = 'CaixotePizzaBoxes_Outline';
  notchInst.name = 'CaixotePizzaBoxes_Notch';
  emblemInst.name = 'CaixotePizzaBoxes_Emblem';
  outlineInst.userData.isCartoonOutline = true;
  const pizzaInstancers = [bodyInst, outlineInst, notchInst, emblemInst];
  if (pizzaLowMobile) {
    // Em mobile tier low, mantém corpo + contorno das pizzas no baú mas oculta 2 micro-instancers (entalhe/emblema 2cm -> -2 DC!)
    notchInst.visible = false;
    emblemInst.visible = false;
  }
  for (const inst of pizzaInstancers) {
    inst.userData.noStaticMerge = true;
    inst.castShadow = false;
    inst.receiveShadow = false;
    inst.frustumCulled = false;
    group.add(inst);
  }

  const writeSlotMatrix = (slot: number, mat: THREE.Matrix4) => {
    bodyInst.setMatrixAt(slot, mat);
    outlineInst.setMatrixAt(slot, mat);
    notchInst.setMatrixAt(slot, mat);
    emblemInst.setMatrixAt(slot, mat);
  };

  const markMatricesDirty = () => {
    bodyInst.instanceMatrix.needsUpdate = true;
    outlineInst.instanceMatrix.needsUpdate = true;
    notchInst.instanceMatrix.needsUpdate = true;
    emblemInst.instanceMatrix.needsUpdate = true;
  };

  const boxStepY = 0.059;
  const rearMeta: Array<{ baseY: number; baseRotY: number }> = [];
  for (let i = 0; i < REAR_PIZZA_BOX_COUNT; i++) {
    const baseY = 0.02 + i * boxStepY;
    const baseRotY = ((i % 3) - 1) * 0.022;
    rearMeta.push({ baseY, baseRotY });
    bodyInst.setColorAt(i, _pizzaBoxColor.setHex(PIZZA_BOX_PALETTE_HEX[i % PIZZA_BOX_PALETTE_HEX.length]));
    _pizzaBoxPos.set(0, baseY, -0.01);
    _pizzaBoxEuler.set(0, baseRotY, 0);
    _pizzaBoxQuat.setFromEuler(_pizzaBoxEuler);
    _pizzaBoxScale.set(1, 1, 1);
    _pizzaBoxMat.compose(_pizzaBoxPos, _pizzaBoxQuat, _pizzaBoxScale);
    writeSlotMatrix(i, _pizzaBoxMat);
  }

  // Suportes Laterais Traseiros Organizados (Esquerdo e Direito) com pilhas extras de pizzas amarradas com cinta!
  const leftSideSpecs: Array<{ matrix: THREE.Matrix4; colorIdx: number }> = [];
  const rightSideSpecs: Array<{ matrix: THREE.Matrix4; colorIdx: number }> = [];
  const sideStepY = 0.049;

  for (const side of [-1, 1] as const) {
    const trayX = side * 0.285;
    const trayY = -0.155;
    const trayZ = 0.025;

    // Braço de ligação superior sob o bagageiro principal + bandeja em L + grades organizadoras
    addOutlinedPart(a.sideBridgeGeo, a.rackTrimMat, side * 0.205, -0.025, trayZ);
    addOutlinedPart(a.sideTrayGeo, a.rackMat, trayX, trayY, trayZ);
    addOutlinedPart(a.sideGuardBackGeo, a.rackTrimMat, trayX, trayY + 0.072, trayZ + 0.135);
    addOutlinedPart(a.sideGuardOuterGeo, a.rackTrimMat, trayX + side * 0.132, trayY + 0.062, trayZ);
    addOutlinedPart(a.sideReflectorGeo, a.reflectorRedMat, trayX, trayY + 0.072, trayZ + 0.152, false);

    // Duas cintas amarelas simétricas mantendo as caixas laterais alinhadas no suporte
    addOutlinedPart(a.sideStrapGeo, a.strapMat, trayX, trayY + 0.082, trayZ - 0.065, false);
    addOutlinedPart(a.sideStrapGeo, a.strapMat, trayX, trayY + 0.082, trayZ + 0.075, false);

    for (let j = 0; j < 3; j++) {
      const m = new THREE.Matrix4();
      _pizzaBoxPos.set(trayX, trayY + 0.016 + j * sideStepY, trayZ - 0.01);
      _pizzaBoxQuat.identity();
      _pizzaBoxScale.set(0.62, 0.84, 0.62);
      m.compose(_pizzaBoxPos, _pizzaBoxQuat, _pizzaBoxScale);
      const colorIdx = (side < 0 ? 1 : 4) + j;
      if (side < 0) leftSideSpecs.push({ matrix: m, colorIdx });
      else rightSideSpecs.push({ matrix: m, colorIdx });
    }
  }

  // Intercala esquerda/direita [L0, R0, L1, R1, L2, R2] para manter ambos os lados simétricos na entrega
  const sideBaseMatrices: THREE.Matrix4[] = [];
  for (let j = 0; j < 3; j++) {
    for (const entry of [leftSideSpecs[j], rightSideSpecs[j]]) {
      if (!entry) continue;
      const slot = REAR_PIZZA_BOX_COUNT + sideBaseMatrices.length;
      sideBaseMatrices.push(entry.matrix);
      bodyInst.setColorAt(
        slot,
        _pizzaBoxColor.setHex(PIZZA_BOX_PALETTE_HEX[entry.colorIdx % PIZZA_BOX_PALETTE_HEX.length])
      );
      writeSlotMatrix(slot, entry.matrix);
    }
  }
  if (bodyInst.instanceColor) {
    bodyInst.instanceColor.needsUpdate = true;
  }
  markMatricesDirty();

  let activeRearCount = REAR_PIZZA_BOX_COUNT;
  let activeSideCount = sideBaseMatrices.length;
  let lastSwayAngle = 0;
  let lastWobbleClock = 0;
  let lastIsMoving = false;

  const updatePizzaStack = (crateSwayAngle: number, crateWobbleClock: number, isMoving: boolean, hop = 9) => {
    lastSwayAngle = crateSwayAngle;
    lastWobbleClock = crateWobbleClock;
    lastIsMoving = isMoving;
    if (activeRearCount <= 0) return;

    const boxCount = Math.max(1, REAR_PIZZA_BOX_COUNT - 1);
    for (let i = 0; i < activeRearCount; i++) {
      const meta = rearMeta[i];
      const heightRatio = i / boxCount;
      // Caixas de baixo ficam firmes, caixas do topo ameaçam escorregar e tombar para os lados!
      const tipFactor = Math.pow(heightRatio, 1.35);
      const delayedWave = Math.sin(crateWobbleClock - i * 0.42);
      const secondaryWhip = Math.sin(crateWobbleClock * 1.85 - i * 0.65) * 0.4;
      const lateralOffset = (crateSwayAngle * 0.34 + delayedWave * 0.048 + secondaryWhip * 0.022) * tipFactor;

      _pizzaBoxPos.set(
        THREE.MathUtils.clamp(lateralOffset, -0.095, 0.095),
        meta.baseY + Math.abs(delayedWave) * (isMoving ? 0.015 : 0.008) * tipFactor,
        -0.01 + Math.sin(crateWobbleClock * 1.15 + i * 0.5) * 0.018 * tipFactor
      );
      _pizzaBoxEuler.set(
        0,
        meta.baseRotY + Math.sin(crateWobbleClock * 0.85 + i * 0.62) * 0.088 * tipFactor,
        THREE.MathUtils.clamp((crateSwayAngle * 0.9 + delayedWave * 0.145) * tipFactor, -0.22, 0.22),
        'YXZ'
      );
      // Pulo cartoon: cada caixa decola um pouco depois da de baixo, gira e encaixa de volta
      const ht = hop - i * 0.05;
      if (ht > 0 && ht < 0.75) {
        const k = Math.sin((ht / 0.75) * Math.PI);
        _pizzaBoxPos.y += k * (0.16 + heightRatio * 0.62);
        _pizzaBoxPos.z += k * 0.08 * heightRatio;
        _pizzaBoxEuler.x += k * 0.55 * (i % 2 ? 1 : -1);
        _pizzaBoxEuler.z += k * 0.3 * (i % 3 ? -1 : 1);
      }
      _pizzaBoxQuat.setFromEuler(_pizzaBoxEuler);
      _pizzaBoxScale.set(1, 1, 1);
      _pizzaBoxMat.compose(_pizzaBoxPos, _pizzaBoxQuat, _pizzaBoxScale);
      writeSlotMatrix(i, _pizzaBoxMat);
    }
    markMatricesDirty();
  };

  const setVisibleCounts = (rearCount: number, sideCount: number) => {
    const nextRear = Math.max(0, Math.min(REAR_PIZZA_BOX_COUNT, rearCount));
    const nextSide = Math.max(0, Math.min(sideBaseMatrices.length, sideCount));
    if (nextRear === activeRearCount && nextSide === activeSideCount) return;

    activeRearCount = nextRear;
    activeSideCount = nextSide;

    for (let i = nextRear; i < REAR_PIZZA_BOX_COUNT; i++) {
      writeSlotMatrix(i, _pizzaZeroScaleMat);
    }
    for (let k = 0; k < sideBaseMatrices.length; k++) {
      writeSlotMatrix(REAR_PIZZA_BOX_COUNT + k, k < nextSide ? sideBaseMatrices[k] : _pizzaZeroScaleMat);
    }

    if (nextRear > 0) {
      updatePizzaStack(lastSwayAngle, lastWobbleClock, lastIsMoving);
    } else {
      markMatricesDirty();
    }
  };

  const disposeInstancers = () => {
    for (const inst of pizzaInstancers) {
      inst.dispose();
    }
  };

  // Funde todos os ~20 hulls BackSide do bagageiro/suportes laterais em 1 único Draw Call!
  if (caixoteOutlineGeos.length > 0) {
    const mergedCaixoteOutline = mergeGeometries(caixoteOutlineGeos, false);
    for (const og of caixoteOutlineGeos) og.dispose();
    if (mergedCaixoteOutline) {
      const mergedHull = new THREE.Mesh(mergedCaixoteOutline, outlineMat);
      mergedHull.name = 'MotoboyRearCaixote_Outline';
      mergedHull.userData.isCartoonOutline = true;
      mergedHull.userData.noStaticMerge = true;
      mergedHull.castShadow = false;
      mergedHull.receiveShadow = false;
      group.add(mergedHull);
    }
  }

  mergeStaticMeshesInGroup(group, { preserveLodBuckets: false });
  return { group, setVisibleCounts, updatePizzaStack, disposeInstancers };
}

function getMotoCartoonGradientMap(): THREE.DataTexture {
  if (sharedCartoonGradientMap) return sharedCartoonGradientMap;

  // 4 faixas discretas cel-shaded (sombras vivas sem escurecer demais)
  const steps = [132, 188, 234, 255];
  const data = new Uint8Array(steps.length * 4);
  for (let i = 0; i < steps.length; i++) {
    const v = steps[i];
    data[i * 4 + 0] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedCartoonGradientMap = tex;
  return tex;
}

function getMotoBlackOutlineMaterial(): THREE.MeshBasicMaterial {
  if (sharedBlackOutlineMat) return sharedBlackOutlineMat;

  const mat = new THREE.MeshBasicMaterial({
    color: 0x0d0b0a,
    side: THREE.BackSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  mat.customProgramCacheKey = () => 'moto_black_outline_0.0068';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vec3 safeNormal = length(normal) > 0.0001 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
      transformed += safeNormal * 0.0068;
      `
    );
  };

  sharedBlackOutlineMat = mat;
  return mat;
}

/**
 * Fallback procedural cartoon low-poly discreto com contorno preto para o descanso lateral (pezinho)
 * caso algum modelo GLB de moto não possua o nó SideStandPivot.
 */
function getFallbackCartoonSideStandBuckets(): BakedMeshBucket[] {
  if (cachedFallbackSideStandBuckets) return cachedFallbackSideStandBuckets;

  const rodGeo = new THREE.CylinderGeometry(0.011, 0.0095, 0.315, 7, 1);
  const footPadGeo = new THREE.BoxGeometry(0.046, 0.012, 0.052);
  const hookPinGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.036, 6, 1);

  // Vetor da haste na pose apoiada no chão (deployed = 1): dobradiça (0,0,0) -> sapata (-0.118, -0.285, +0.082)
  const dir = new THREE.Vector3(-0.118, -0.285, 0.082);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, -1, 0),
    dir.clone().normalize()
  );
  const rodMat4 = new THREE.Matrix4().compose(
    dir.clone().multiplyScalar(0.5),
    q,
    new THREE.Vector3(1, len / 0.315, 1)
  );
  rodGeo.applyMatrix4(rodMat4);

  footPadGeo.translate(-0.118, -0.288, 0.084);
  hookPinGeo.rotateZ(Math.PI * 0.44);
  hookPinGeo.translate(-0.046, -0.095, 0.025);

  const merged = mergeGeometries([rodGeo, footPadGeo, hookPinGeo], false) || rodGeo.clone();
  rodGeo.dispose();
  footPadGeo.dispose();
  hookPinGeo.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();

  const metalMat = new THREE.MeshToonMaterial({
    color: 0x2a2e35,
    gradientMap: getMotoCartoonGradientMap(),
  });

  cachedFallbackSideStandBuckets = [
    {
      geometry: merged,
      material: metalMat,
      castShadow: true,
      receiveShadow: true,
      isOutline: false,
      layer: 'sidestand',
    },
    {
      geometry: merged,
      material: getMotoBlackOutlineMaterial(),
      castShadow: false,
      receiveShadow: false,
      isOutline: true,
      layer: 'sidestand',
    },
  ];
  return cachedFallbackSideStandBuckets;
}

function getMotoBlackCreaseLineMaterial(): THREE.LineBasicMaterial {
  if (sharedBlackCreaseLineMat) return sharedBlackCreaseLineMat;
  sharedBlackCreaseLineMat = new THREE.LineBasicMaterial({
    color: 0x110e0c,
    transparent: true,
    opacity: 0.65,
  });
  return sharedBlackCreaseLineMat;
}

function getCachedEdgesGeometry(geo: THREE.BufferGeometry): THREE.EdgesGeometry {
  let edges = edgesGeometryCache.get(geo);
  if (!edges) {
    edges = new THREE.EdgesGeometry(geo, 30);
    edgesGeometryCache.set(geo, edges);
  }
  return edges;
}

function dedupCartoonMaterial(
  mat: THREE.Material,
  registry: Map<string, THREE.Material>
): THREE.Material {
  if (!(mat instanceof THREE.MeshToonMaterial)) {
    return mat;
  }
  const key = [
    mat.color.getHexString(),
    mat.emissive.getHexString(),
    mat.emissiveIntensity.toFixed(3),
    mat.map?.uuid ?? '',
    mat.emissiveMap?.uuid ?? '',
    mat.transparent ? '1' : '0',
    mat.opacity.toFixed(3),
    mat.alphaTest.toFixed(3),
    String(mat.side),
  ].join('|');
  const existing = registry.get(key);
  if (existing) return existing;
  registry.set(key, mat);
  return mat;
}

function convertToCartoonMaterial(sourceMat: THREE.Material): THREE.Material {
  const cached = cartoonMaterialCache.get(sourceMat);
  if (cached) return cached;

  const std = sourceMat as THREE.MeshStandardMaterial;
  const baseColor = std.color ? std.color.clone() : new THREE.Color(0xffffff);

  // Realça saturação e claridade das peças para estética cartoon vibrante
  if (!std.map) {
    const hsl = { h: 0, s: 0, l: 0 };
    baseColor.getHSL(hsl);
    // Peças metálicas escuras ganham leve tom prateado/grafite cartoon em vez de preto chapado
    const metalness = typeof std.metalness === 'number' ? std.metalness : 0;
    if (metalness > 0.35 && hsl.l < 0.25) {
      baseColor.lerp(new THREE.Color(0xcbd5e1), metalness * 0.38);
      baseColor.getHSL(hsl);
    }
    const boostedS = hsl.s > 0.06 ? Math.min(1.0, hsl.s * 1.18) : hsl.s;
    const boostedL = hsl.l < 0.08 ? Math.max(hsl.l, 0.09) : Math.min(0.95, hsl.l * 1.08);
    baseColor.setHSL(hsl.h, boostedS, boostedL);
  } else {
    std.map.colorSpace = THREE.SRGBColorSpace;
    // Garante que o multiplicador da textura não escureça os adesivos/pintura
    baseColor.setRGB(
      Math.max(baseColor.r, 0.96),
      Math.max(baseColor.g, 0.96),
      Math.max(baseColor.b, 0.96)
    );
  }

  const isTransparent = Boolean(std.transparent && (std.opacity ?? 1) < 0.95);

  const toonMat = new THREE.MeshToonMaterial({
    color: baseColor,
    map: std.map || null,
    gradientMap: getMotoCartoonGradientMap(),
    emissive: std.emissive ? std.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: std.emissiveMap || null,
    emissiveIntensity: std.emissiveIntensity ?? 1.0,
    transparent: isTransparent,
    opacity: std.opacity ?? 1.0,
    alphaTest: std.alphaTest ?? 0,
    side: std.side ?? THREE.FrontSide,
  });

  cartoonMaterialCache.set(sourceMat, toonMat);
  return toonMat;
}

export function getPerMotoGlbUrl(motoId: string): string {
  const spec = getMotoSpecById(motoId);
  return `/assets/motos/per_moto/${spec.id}.glb`;
}

export function loadPerMotoGlb(
  motoId: string,
  onProgress?: (percent: number) => void
): Promise<THREE.Group> {
  const spec = getMotoSpecById(motoId);
  const existing = perMotoSceneCache.get(spec.id);
  if (existing) {
    return existing;
  }

  const glbUrl = `/assets/motos/per_moto/${spec.id}.glb`;
  const loadPromise = new Promise<THREE.Group>((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      glbUrl,
      (gltf) => {
        resolve(gltf.scene);
      },
      (xhr) => {
        if (xhr.lengthComputable && onProgress) {
          const percent = Math.round((xhr.loaded / xhr.total) * 100);
          onProgress(percent);
        }
      },
      (err) => {
        console.error(`[motoModelLoader] Falha ao carregar GLB da moto ${spec.id}:`, err);
        perMotoSceneCache.delete(spec.id);
        reject(err);
      }
    );
  });

  perMotoSceneCache.set(spec.id, loadPromise);
  return loadPromise;
}

export function loadMasterMotosGlb(onProgress?: (percent: number) => void): Promise<THREE.Group> {
  return loadPerMotoGlb('cg160_titan', onProgress);
}

function normalizeGeometryForMerge(
  srcGeo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  needUv: boolean,
  bakeColor?: THREE.Color | null
): THREE.BufferGeometry {
  const work = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  if (!work.getAttribute('normal')) {
    work.computeVertexNormals();
  }

  const posAttr = work.getAttribute('position');
  const normAttr = work.getAttribute('normal');
  const vertCount = posAttr.count;

  const posOut = new Float32Array(vertCount * 3);
  const normOut = new Float32Array(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    posOut[i * 3 + 0] = posAttr.getX(i);
    posOut[i * 3 + 1] = posAttr.getY(i);
    posOut[i * 3 + 2] = posAttr.getZ(i);
    normOut[i * 3 + 0] = normAttr.getX(i);
    normOut[i * 3 + 1] = normAttr.getY(i);
    normOut[i * 3 + 2] = normAttr.getZ(i);
  }

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  outGeo.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));

  let uvOut: Float32Array | null = null;
  if (needUv) {
    uvOut = new Float32Array(vertCount * 2);
    const uvAttr = work.getAttribute('uv');
    if (uvAttr) {
      for (let i = 0; i < vertCount; i++) {
        uvOut[i * 2 + 0] = uvAttr.getX(i);
        uvOut[i * 2 + 1] = uvAttr.getY(i);
      }
    }
    outGeo.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
  }

  let colorOut: Float32Array | null = null;
  if (bakeColor) {
    colorOut = new Float32Array(vertCount * 3);
    const srcColor = work.getAttribute('color');
    const cr = bakeColor.r;
    const cg = bakeColor.g;
    const cb = bakeColor.b;
    if (srcColor) {
      for (let i = 0; i < vertCount; i++) {
        colorOut[i * 3 + 0] = srcColor.getX(i) * cr;
        colorOut[i * 3 + 1] = srcColor.getY(i) * cg;
        colorOut[i * 3 + 2] = srcColor.getZ(i) * cb;
      }
    } else {
      for (let i = 0; i < vertCount; i++) {
        colorOut[i * 3 + 0] = cr;
        colorOut[i * 3 + 1] = cg;
        colorOut[i * 3 + 2] = cb;
      }
    }
    outGeo.setAttribute('color', new THREE.BufferAttribute(colorOut, 3));
  }

  work.dispose();
  outGeo.applyMatrix4(relMatrix);

  if (relMatrix.determinant() < 0) {
    const swapTri = (arr: Float32Array, itemSize: number) => {
      for (let i = 0; i + 2 < vertCount; i += 3) {
        const a = (i + 1) * itemSize;
        const b = (i + 2) * itemSize;
        for (let k = 0; k < itemSize; k++) {
          const tmp = arr[a + k];
          arr[a + k] = arr[b + k];
          arr[b + k] = tmp;
        }
      }
    };
    swapTri(posOut, 3);
    swapTri(normOut, 3);
    if (uvOut) {
      swapTri(uvOut, 2);
    }
    if (colorOut) {
      swapTri(colorOut, 3);
    }
  }

  return outGeo;
}

function getBakedMotoTemplate(spec: MotorcycleSpec): Promise<BakedMotoTemplate> {
  const existing = bakedMotoTemplateCache.get(spec.id);
  if (existing) return existing;

  const bakePromise = Promise.all([loadPerMotoGlb(spec.id), initMeshSimplifier()])
    .then(([sceneRoot]) => {
      let sourceNode = sceneRoot.getObjectByName(spec.nodeName);
      if (!sourceNode) {
        sourceNode = sceneRoot.getObjectByName(spec.id);
        if (!sourceNode) {
          sceneRoot.traverse((obj) => {
            if (!sourceNode && obj.name.toLowerCase().includes(spec.id.toLowerCase())) {
              sourceNode = obj;
            }
          });
        }
      }
      if (!sourceNode) {
        const parentContainer = sceneRoot.getObjectByName('01_PLAYER_MOTOS_JOGADOR_20');
        if (parentContainer && parentContainer.children.length > 0) {
          sourceNode = parentContainer.children[0];
        } else {
          sourceNode = sceneRoot;
        }
      }

      const unitHolder = new THREE.Group();
      const motoMeshGroup = sourceNode.clone(true);
      motoMeshGroup.position.set(0, 0, 0);
      // No modelo original 3D, a frente da moto aponta para +X.
      // Rotacionamos em +90 graus (Math.PI / 2) no eixo Y para apontar para -Z (frente da pista).
      motoMeshGroup.rotation.y = Math.PI / 2;
      unitHolder.add(motoMeshGroup);

      let steeringPivot: THREE.Object3D | null = null;
      let sideStandNode: THREE.Object3D | null = null;
      let handControlsNode: THREE.Object3D | null = null;
      let seatNode: THREE.Object3D | null = null;
      let footControlsNode: THREE.Object3D | null = null;
      let fuelTankNode: THREE.Object3D | null = null;
      let frontWheel: THREE.Object3D | null = null;
      let rearWheel: THREE.Object3D | null = null;
      let detectedExhaustMesh: THREE.Mesh | null = null;

      const isDescendantOf = (obj: THREE.Object3D, ancestor: THREE.Object3D | null): boolean => {
        if (!ancestor) return false;
        let cur: THREE.Object3D | null = obj;
        while (cur) {
          if (cur === ancestor) return true;
          cur = cur.parent;
        }
        return false;
      };

      // 1ª passagem leve: localiza o pivô real do descanso lateral (SideStandPivot) antes de filtrar plate_stands
      motoMeshGroup.traverse((child) => {
        if (!sideStandNode && child.name.toLowerCase().includes('sidestand')) {
          sideStandNode = child;
        }
      });

      motoMeshGroup.traverse((child) => {
        const n = child.name.toLowerCase();
        const insideSideStand = Boolean(sideStandNode && isDescendantOf(child, sideStandNode));
        if (
          n.includes('centerstand') ||
          n.includes('exhaustsmokeplume') ||
          (n.includes('plate_stands') && !insideSideStand)
        ) {
          child.visible = false;
          return;
        }
        if (!steeringPivot && (n.includes('steering') || n.includes('guidao'))) {
          steeringPivot = child;
        }
        if (!handControlsNode && (n.includes('part_hand_controls') || n.includes('manopla'))) {
          handControlsNode = child;
        }
        if (!seatNode && (n.includes('part_seat') || n.includes('banco'))) {
          seatNode = child;
        }
        if (!footControlsNode && (n.includes('part_foot_controls') || n.includes('pedaleira'))) {
          footControlsNode = child;
        }
        if (!fuelTankNode && (n.includes('part_fuel_tank') || n.includes('tanque'))) {
          fuelTankNode = child;
        }
        if (!frontWheel && (n.includes('frontwheel') || n.includes('roda_dianteira'))) {
          frontWheel = child;
        }
        if (!rearWheel && (n.includes('rearwheel') || n.includes('roda_traseira'))) {
          rearWheel = child;
        }
        if (
          !detectedExhaustMesh &&
          (child as THREE.Mesh).isMesh &&
          (n.includes('exhaust') || n.includes('escap') || n.includes('muffler'))
        ) {
          detectedExhaustMesh = child as THREE.Mesh;
        }
      });

      unitHolder.updateMatrixWorld(true);
      const unitHolderInv = unitHolder.matrixWorld.clone().invert();
      const steeringPivotObj = steeringPivot as THREE.Object3D | null;
      const sideStandObj = sideStandNode as THREE.Object3D | null;
      const steeringMatrix = steeringPivotObj
        ? unitHolderInv.clone().multiply(steeringPivotObj.matrixWorld)
        : new THREE.Matrix4();
      const steeringInv = steeringPivotObj
        ? steeringPivotObj.matrixWorld.clone().invert()
        : unitHolderInv;

      const measureWheel = (
        wheelNode: THREE.Object3D | null,
        isFront: boolean
      ): BakedWheelPlacement | null => {
        if (!wheelNode) return null;
        const invWheel = wheelNode.matrixWorld.clone().invert();
        const localBox = new THREE.Box3();
        const tmpBox = new THREE.Box3();

        wheelNode.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh && (obj as THREE.Mesh).geometry) {
            const mesh = obj as THREE.Mesh;
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            if (mesh.geometry.boundingBox) {
              tmpBox.copy(mesh.geometry.boundingBox);
              tmpBox.applyMatrix4(invWheel.clone().multiply(mesh.matrixWorld));
              localBox.union(tmpBox);
            }
          }
        });

        let wheelR = 0.32;
        if (!localBox.isEmpty()) {
          const diam = Math.max(localBox.max.x - localBox.min.x, localBox.max.y - localBox.min.y);
          const measured = diam * 0.5;
          if (Number.isFinite(measured) && measured > 0.16 && measured < 0.55) {
            wheelR = measured;
          }
        }
        const tireW = THREE.MathUtils.clamp(
          isFront ? wheelR * 0.44 : wheelR * 0.55,
          isFront ? 0.125 : 0.165,
          isFront ? 0.165 : 0.215
        );
        let zCenter = 0;
        if (!localBox.isEmpty() && Number.isFinite(localBox.min.z)) {
          const c = (localBox.min.z + localBox.max.z) * 0.5;
          if (Math.abs(c) < 0.08) zCenter = c;
        }
        const underSteering = Boolean(steeringPivotObj && isDescendantOf(wheelNode, steeringPivotObj));
        const parentInv = underSteering ? steeringInv : unitHolderInv;
        return {
          parentLayer: underSteering ? 'steering' : 'chassis',
          matrix: parentInv.clone().multiply(wheelNode.matrixWorld),
          wheelR,
          tireW,
          zCenter,
          isFront,
        };
      };

      const accentColor = new THREE.Color(spec.primaryColor || '#f59e0b');
      const accentHsl = { h: 0, s: 0, l: 0 };
      accentColor.getHSL(accentHsl);
      if (accentHsl.l < 0.36) {
        accentColor.setHSL(accentHsl.h, Math.min(1, accentHsl.s + 0.16), 0.56);
      }
      const wheelAccentHex = accentColor.getHex();

      const frontWheelPlacement = measureWheel(frontWheel, true);
      const rearWheelPlacement = measureWheel(rearWheel, false);

      const measureNodeBoxInUnitHolder = (node: THREE.Object3D | null): THREE.Box3 | null => {
        if (!node) return null;
        const outBox = new THREE.Box3();
        const tBox = new THREE.Box3();
        const rel = new THREE.Matrix4();
        node.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh && mesh.geometry) {
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            if (mesh.geometry.boundingBox) {
              tBox.copy(mesh.geometry.boundingBox);
              rel.copy(unitHolderInv).multiply(mesh.matrixWorld);
              tBox.applyMatrix4(rel);
              outBox.union(tBox);
            }
          }
        });
        return outBox.isEmpty() ? null : outBox;
      };

      // Mede manoplas do guidão, banco, pedaleiras e largura do tanque para encaixe anatômico por moto
      let gripX = 0.352;
      let gripY = 1.128;
      let gripZ = -0.392;
      const hcBox = measureNodeBoxInUnitHolder(handControlsNode);
      if (hcBox) {
        gripX = THREE.MathUtils.clamp((hcBox.max.x - hcBox.min.x) * 0.5 * 0.8, 0.28, 0.42);
        gripY = THREE.MathUtils.clamp(hcBox.min.y + (hcBox.max.y - hcBox.min.y) * 0.41, 0.96, 1.24);
        gripZ = THREE.MathUtils.clamp((hcBox.min.z + hcBox.max.z) * 0.5 + 0.024, -0.46, -0.3);
      }

      const seatBox = measureNodeBoxInUnitHolder(seatNode);
      const footBox = measureNodeBoxInUnitHolder(footControlsNode);
      const tankBox = measureNodeBoxInUnitHolder(fuelTankNode);
      const rearWheelPosTmp = new THREE.Vector3();
      if (rearWheelPlacement) {
        rearWheelPosTmp.setFromMatrixPosition(rearWheelPlacement.matrix);
      }

      const ergonomics: MotoErgonomics = {
        seatPos: {
          x: 0,
          y: seatBox
            ? THREE.MathUtils.clamp(seatBox.min.y + (seatBox.max.y - seatBox.min.y) * 0.36, 0.75, 0.88)
            : DEFAULT_MOTO_ERGONOMICS.seatPos.y,
          z: seatBox
            ? THREE.MathUtils.clamp(seatBox.min.z + (seatBox.max.z - seatBox.min.z) * 0.16, 0.02, 0.13)
            : DEFAULT_MOTO_ERGONOMICS.seatPos.z,
        },
        footPegPos: {
          x: footBox
            ? THREE.MathUtils.clamp((footBox.max.x - footBox.min.x) * 0.5 * 0.96, 0.19, 0.3)
            : DEFAULT_MOTO_ERGONOMICS.footPegPos.x,
          y: footBox
            ? THREE.MathUtils.clamp(footBox.min.y + (footBox.max.y - footBox.min.y) * 0.24, 0.33, 0.46)
            : DEFAULT_MOTO_ERGONOMICS.footPegPos.y,
          z: footBox
            ? THREE.MathUtils.clamp(footBox.min.z + (footBox.max.z - footBox.min.z) * 0.34, -0.05, 0.14)
            : DEFAULT_MOTO_ERGONOMICS.footPegPos.z,
        },
        tankHalfWidth: tankBox
          ? THREE.MathUtils.clamp((tankBox.max.x - tankBox.min.x) * 0.5, 0.16, 0.26)
          : DEFAULT_MOTO_ERGONOMICS.tankHalfWidth,
        rearAxleDist: rearWheelPlacement
          ? THREE.MathUtils.clamp(Math.abs(rearWheelPosTmp.z), 0.55, 0.88)
          : DEFAULT_MOTO_ERGONOMICS.rearAxleDist,
      };

      const exhaustPos = new THREE.Vector3(0.162, 0.335, 0.585);
      if (detectedExhaustMesh) {
        const exBox = new THREE.Box3().setFromObject(detectedExhaustMesh);
        if (!exBox.isEmpty()) {
          exBox.applyMatrix4(unitHolderInv);
          exhaustPos.set(
            THREE.MathUtils.clamp((exBox.min.x + exBox.max.x) * 0.5, 0.12, 0.24),
            THREE.MathUtils.clamp(exBox.max.y - 0.04, 0.26, 0.52),
            THREE.MathUtils.clamp(exBox.max.z + 0.02, 0.46, 0.72)
          );
        }
      }

      const sideStandHingePos = new THREE.Vector3(
        -Math.max(0.105, ergonomics.footPegPos.x * 0.52),
        0.31,
        ergonomics.footPegPos.z + 0.05
      );
      if (sideStandObj) {
        const relStandMat = unitHolderInv.clone().multiply(sideStandObj.matrixWorld);
        const extractedHinge = new THREE.Vector3().setFromMatrixPosition(relStandMat);
        if (
          Number.isFinite(extractedHinge.x) &&
          Number.isFinite(extractedHinge.y) &&
          extractedHinge.y > 0.12 &&
          extractedHinge.y < 0.55
        ) {
          sideStandHingePos.copy(extractedHinge);
        }
      }
      // Matriz inversa canônica centrada na dobradiça superior com eixos alinhados ao chassi (facilita rotação planar pura!)
      const sideStandInv = new THREE.Matrix4()
        .makeTranslation(-sideStandHingePos.x, -sideStandHingePos.y, -sideStandHingePos.z)
        .multiply(unitHolderInv);

      // Agrupa e funde malhas estáticas por material para reduzir ~600 draw calls para ~14
      const dedupRegistry = new Map<string, THREE.Material>();
      const vertexColorMatBySide = new Map<THREE.Side, THREE.MeshToonMaterial>();
      const getVertexColorToonMat = (side: THREE.Side): THREE.MeshToonMaterial => {
        let vcMat = vertexColorMatBySide.get(side);
        if (!vcMat) {
          vcMat = new THREE.MeshToonMaterial({
            color: 0xffffff,
            vertexColors: true,
            gradientMap: getMotoCartoonGradientMap(),
            side,
          });
          vertexColorMatBySide.set(side, vcMat);
        }
        return vcMat;
      };
      const blackOutlineMat = getMotoBlackOutlineMaterial();

      interface PendingBucket {
        material: THREE.Material;
        layer: 'chassis' | 'steering' | 'sidestand';
        needUv: boolean;
        geos: THREE.BufferGeometry[];
      }
      const materialBuckets = new Map<string, PendingBucket>();
      const outlineGeos: Record<'chassis' | 'steering' | 'sidestand', THREE.BufferGeometry[]> = {
        chassis: [],
        steering: [],
        sidestand: [],
      };
      const fallbackMultiBuckets: BakedMeshBucket[] = [];

      const allMeshes: THREE.Mesh[] = [];
      motoMeshGroup.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (
          mesh.isMesh &&
          child.visible &&
          !isDescendantOf(child, frontWheel) &&
          !isDescendantOf(child, rearWheel)
        ) {
          allMeshes.push(mesh);
        }
      });

      const tmpBox = new THREE.Box3();
      const tmpRelMat = new THREE.Matrix4();

      for (const mesh of allMeshes) {
        const lowerName = mesh.name.toLowerCase();
        const isExportedOutline =
          lowerName.includes('cartoon_outline') || Boolean(mesh.userData?.isCartoonOutline);
        if (isExportedOutline || !mesh.geometry) {
          continue;
        }

        let isInsideFenderOrWheelParent = false;
        let isInsideFenderParent = false;
        let isInsideFastenerParent = false;
        let pNode: THREE.Object3D | null = mesh;
        while (pNode) {
          const pn = pNode.name.toLowerCase();
          if (pn.includes('part_fenders')) {
            isInsideFenderParent = true;
            isInsideFenderOrWheelParent = true;
            break;
          }
          if (pn.includes('part_fasteners')) {
            isInsideFastenerParent = true;
            break;
          }
          if (
            pn.includes('frontwheel') ||
            pn.includes('part_front_wheel') ||
            pn.includes('rearwheel') ||
            pn.includes('part_rear_wheel')
          ) {
            isInsideFenderOrWheelParent = true;
            break;
          }
          pNode = pNode.parent;
        }

        if (isInsideFenderParent || isInsideFastenerParent) {
          tmpBox.setFromObject(mesh);
          const localMinY = tmpBox.min.y;
          const localMaxY = tmpBox.max.y;
          const hideLowFender = isInsideFenderParent && localMinY < 0.055 && localMaxY < 0.28;
          const hideFloorFastener = isInsideFastenerParent && localMinY < 0.04 && localMaxY < 0.06;
          if (hideLowFender || hideFloorFastener) {
            mesh.visible = false;
            continue;
          }
        }
        if (isInsideFenderOrWheelParent && mesh.material) {
          const checkMat = (
            Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
          ) as THREE.MeshStandardMaterial;
          if (checkMat?.color && !checkMat.map) {
            const c = checkMat.color;
            if (c.r > 0.65 && c.g < 0.35 && c.b < 0.35) {
              mesh.visible = false;
              continue;
            }
          }
        }

        const isSideStandPart = Boolean(sideStandObj && isDescendantOf(mesh, sideStandObj));
        const layer: 'chassis' | 'steering' | 'sidestand' = isSideStandPart
          ? 'sidestand'
          : isDescendantOf(mesh, steeringPivotObj)
            ? 'steering'
            : 'chassis';
        const layerInv =
          layer === 'sidestand'
            ? sideStandInv
            : layer === 'steering'
              ? steeringInv
              : unitHolderInv;

        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        let partDiag = 1.0;
        if (mesh.geometry.boundingBox) {
          const b = mesh.geometry.boundingBox;
          partDiag = Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
        }
        const isTinyDetail = !isSideStandPart && partDiag < 0.14;

        const instMesh = mesh as THREE.InstancedMesh;
        const instanceCount = instMesh.isInstancedMesh ? Math.max(1, instMesh.count) : 1;

        if (Array.isArray(mesh.material) && mesh.material.length > 1 && mesh.geometry.groups.length > 1) {
          const convertedArr = mesh.material.map((m) =>
            dedupCartoonMaterial(convertToCartoonMaterial(m), dedupRegistry)
          );
          for (let instIdx = 0; instIdx < instanceCount; instIdx++) {
            if (instMesh.isInstancedMesh) {
              instMesh.getMatrixAt(instIdx, sharedInstScratchMat);
              tmpRelMat.copy(layerInv).multiply(mesh.matrixWorld).multiply(sharedInstScratchMat);
            } else {
              tmpRelMat.copy(layerInv).multiply(mesh.matrixWorld);
            }
            const clonedGeo = mesh.geometry.clone();
            for (const attrName of ['position', 'normal'] as const) {
              const attr = clonedGeo.getAttribute(attrName);
              if (attr && !(attr.array instanceof Float32Array)) {
                const f32 = new Float32Array(attr.count * 3);
                for (let vi = 0; vi < attr.count; vi++) {
                  f32[vi * 3 + 0] = attr.getX(vi);
                  f32[vi * 3 + 1] = attr.getY(vi);
                  f32[vi * 3 + 2] = attr.getZ(vi);
                }
                clonedGeo.setAttribute(attrName, new THREE.BufferAttribute(f32, 3));
              }
            }
            clonedGeo.applyMatrix4(tmpRelMat);
            fallbackMultiBuckets.push({
              geometry: clonedGeo,
              material: convertedArr,
              castShadow: true,
              receiveShadow: true,
              isOutline: false,
              layer,
            });
          }
          continue;
        }

        const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (!rawMat) continue;
        const toonMat = dedupCartoonMaterial(convertToCartoonMaterial(rawMat), dedupRegistry);
        const toonTyped = toonMat as THREE.MeshToonMaterial;
        const isTransparentMesh = Boolean(toonTyped.transparent);
        const needUv = Boolean(toonTyped.map || toonTyped.emissiveMap);
        const isDecalOrLens =
          isTransparentMesh ||
          lowerName.includes('decal') ||
          lowerName.includes('glass') ||
          lowerName.includes('lens') ||
          lowerName.includes('visor');

        const canVertexColorBatch =
          toonMat instanceof THREE.MeshToonMaterial &&
          !isTransparentMesh &&
          !needUv &&
          toonTyped.emissive.getHex() === 0 &&
          (toonTyped.alphaTest ?? 0) === 0;

        const bucketKey = canVertexColorBatch
          ? `${layer}::toon_vc::${toonTyped.side}`
          : `${layer}::${toonMat.uuid}`;
        const bucketMat = canVertexColorBatch ? getVertexColorToonMat(toonTyped.side) : toonMat;
        const bakeColor = canVertexColorBatch ? toonTyped.color : null;

        let bucket = materialBuckets.get(bucketKey);
        if (!bucket) {
          bucket = { material: bucketMat, layer, needUv, geos: [] };
          materialBuckets.set(bucketKey, bucket);
        }

        for (let instIdx = 0; instIdx < instanceCount; instIdx++) {
          if (instMesh.isInstancedMesh) {
            instMesh.getMatrixAt(instIdx, sharedInstScratchMat);
            tmpRelMat.copy(layerInv).multiply(mesh.matrixWorld).multiply(sharedInstScratchMat);
          } else {
            tmpRelMat.copy(layerInv).multiply(mesh.matrixWorld);
          }
          bucket.geos.push(normalizeGeometryForMerge(mesh.geometry, tmpRelMat, needUv, bakeColor));
          if (!isDecalOrLens && !isTinyDetail) {
            outlineGeos[layer].push(normalizeGeometryForMerge(mesh.geometry, tmpRelMat, false));
          }
        }
      }

      const buckets: BakedMeshBucket[] = [...fallbackMultiBuckets];
      for (const bucket of materialBuckets.values()) {
        if (bucket.geos.length === 0) continue;
        let merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
        if (merged) {
          if (bucket.geos.length > 1) {
            for (const g of bucket.geos) g.dispose();
          }
          const triCount = merged.index
            ? Math.floor(merged.index.count / 3)
            : Math.floor((merged.getAttribute('position')?.count ?? 0) / 3);
          const prof = detectDevicePerformanceProfile();
          const lowMobile = prof.isMobile && prof.tier === 'low';
          if (triCount >= (lowMobile ? 1200 : 2400)) {
            const hasTexMap = Boolean((bucket.material as THREE.MeshToonMaterial)?.map);
            const simplified = simplifyStaticGeometry(merged, {
              targetRatio: lowMobile ? (hasTexMap ? 0.32 : 0.16) : (hasTexMap ? 0.58 : 0.28),
              minTriangles: lowMobile ? (hasTexMap ? 850 : 480) : (hasTexMap ? 2200 : 1400),
              maxError: hasTexMap ? 0.008 : 0.025,
              lockBorder: hasTexMap,
              permissive: !hasTexMap,
            });
            if (simplified !== merged) {
              merged.dispose();
              merged = simplified;
            }
          }
          merged.computeBoundingSphere();
          buckets.push({
            geometry: merged,
            material: bucket.material,
            castShadow: true,
            receiveShadow: true,
            isOutline: false,
            layer: bucket.layer,
          });
        }
      }

      (['chassis', 'steering', 'sidestand'] as const).forEach((layer) => {
        const list = outlineGeos[layer];
        if (list.length === 0) return;
        let mergedOutline = list.length === 1 ? list[0] : mergeGeometries(list, false);
        if (mergedOutline) {
          if (list.length > 1) {
            for (const g of list) g.dispose();
          }
          const triCount = mergedOutline.index
            ? Math.floor(mergedOutline.index.count / 3)
            : Math.floor((mergedOutline.getAttribute('position')?.count ?? 0) / 3);
          const profOut = detectDevicePerformanceProfile();
          const lowMobileOut = profOut.isMobile && profOut.tier === 'low';
          if (triCount >= (lowMobileOut ? 1200 : 2400)) {
            const simplifiedOutline = simplifyStaticGeometry(mergedOutline, {
              targetRatio: lowMobileOut ? 0.08 : 0.16,
              minTriangles: lowMobileOut ? 650 : 1600,
              maxError: 0.035,
              lockBorder: false,
              permissive: true,
              allowSmoothWeld: true,
            });
            if (simplifiedOutline !== mergedOutline) {
              mergedOutline.dispose();
              mergedOutline = simplifiedOutline;
            }
          }
          mergedOutline.computeBoundingSphere();
          buckets.push({
            geometry: mergedOutline,
            material: blackOutlineMat,
            castShadow: false,
            receiveShadow: false,
            isOutline: true,
            layer,
          });
        }
      });

      // Garante descanso lateral cartoon low-poly discreto com contorno preto se algum modelo GLB não possuir SideStandPivot
      const hasExtractedSideStand = buckets.some((b) => b.layer === 'sidestand' && !b.isOutline);
      if (!hasExtractedSideStand) {
        const fallbackStandBuckets = getFallbackCartoonSideStandBuckets();
        for (let f = 0; f < fallbackStandBuckets.length; f++) {
          buckets.push(fallbackStandBuckets[f]);
        }
      }

      return {
        buckets,
        hasSteeringPivot: Boolean(steeringPivotObj),
        steeringMatrix,
        hasSideStand: true,
        sideStandHingePos,
        frontWheel: frontWheelPlacement,
        rearWheel: rearWheelPlacement,
        gripPos: new THREE.Vector3(gripX, gripY, gripZ),
        exhaustPos,
        ergonomics,
        wheelAccentHex,
      };
    })
    .catch((err) => {
      bakedMotoTemplateCache.delete(spec.id);
      throw err;
    });

  bakedMotoTemplateCache.set(spec.id, bakePromise);
  return bakePromise;
}

export async function createMotoInstance(
  motoId: string,
  options?: {
    scale?: number;
    castShadow?: boolean;
    receiveShadow?: boolean;
    riderId?: MotoboyCharacterId | null;
  }
): Promise<MotoInstance> {
  const spec = getMotoSpecById(motoId);
  const template = await getBakedMotoTemplate(spec);

  const root = new THREE.Group();
  root.name = `MotoInstance_${spec.id}`;

  const visualHolder = new THREE.Group();
  visualHolder.name = 'VisualHolder';
  root.add(visualHolder);

  const scale = options?.scale ?? 1.0;
  root.scale.set(scale, scale, scale);

  const castShadow = options?.castShadow ?? true;
  const receiveShadow = options?.receiveShadow ?? true;

  let steeringPivot: THREE.Object3D | null = null;
  const steeringBaseQuaternion = new THREE.Quaternion();
  const forkStemAxisLocal = new THREE.Vector3(0, 1, 0);
  if (template.hasSteeringPivot) {
    steeringPivot = new THREE.Group();
    steeringPivot.name = 'SteeringColumnPivot';
    template.steeringMatrix.decompose(
      steeringPivot.position,
      steeringBaseQuaternion,
      steeringPivot.scale
    );
    steeringPivot.quaternion.copy(steeringBaseQuaternion);
    if (template.frontWheel && template.frontWheel.parentLayer === 'steering') {
      const axleLocalPos = new THREE.Vector3().setFromMatrixPosition(template.frontWheel.matrix);
      computeForkStemAxis(axleLocalPos, forkStemAxisLocal);
    }
    visualHolder.add(steeringPivot);
  }

  let sideStandPivot: THREE.Object3D | null = null;
  if (template.hasSideStand) {
    sideStandPivot = new THREE.Group();
    sideStandPivot.name = 'SideStandPivot';
    sideStandPivot.position.copy(template.sideStandHingePos);
    visualHolder.add(sideStandPivot);
  }

  for (let i = 0; i < template.buckets.length; i++) {
    const b = template.buckets[i];
    const m = new THREE.Mesh(b.geometry, b.material);
    if (b.isOutline) {
      m.name = 'generated_cartoon_outline';
      m.userData.isCartoonOutline = true;
      m.castShadow = false;
      m.receiveShadow = false;
    } else {
      m.name = `MotoMerged_${b.layer}_${i}`;
      m.castShadow = b.castShadow && castShadow;
      m.receiveShadow = b.receiveShadow && receiveShadow;
    }
    if (b.layer === 'steering' && steeringPivot) {
      steeringPivot.add(m);
    } else if (b.layer === 'sidestand' && sideStandPivot) {
      sideStandPivot.add(m);
    } else {
      visualHolder.add(m);
    }
  }

  const buildWheelPivot = (
    placement: BakedWheelPlacement | null,
    name: string
  ): THREE.Object3D | null => {
    if (!placement) return null;
    // Preserva rotação/escala original do eixo da roda (inclui +90° Y do chassi) fora do pivô que gira em Z
    const wheelMount = new THREE.Group();
    wheelMount.name = `${name}_Mount`;
    placement.matrix.decompose(wheelMount.position, wheelMount.quaternion, wheelMount.scale);

    const wheelPivot = new THREE.Group();
    wheelPivot.name = name;
    const stylized = buildStylizedMotoWheel(
      placement.isFront,
      placement.wheelR,
      placement.tireW,
      template.wheelAccentHex
    );
    stylized.position.z = placement.zCenter;
    wheelPivot.add(stylized);
    wheelMount.add(wheelPivot);

    if (placement.parentLayer === 'steering' && steeringPivot) {
      steeringPivot.add(wheelMount);
    } else {
      visualHolder.add(wheelMount);
    }
    return wheelPivot;
  };

  const frontWheel = buildWheelPivot(template.frontWheel, 'FrontWheelSpin');
  const rearWheel = buildWheelPivot(template.rearWheel, 'RearWheelSpin');

  const leftGripAnchor = new THREE.Object3D();
  leftGripAnchor.name = 'LeftHandlebarGripAnchor';
  leftGripAnchor.position.set(-template.gripPos.x, template.gripPos.y, template.gripPos.z);
  visualHolder.add(leftGripAnchor);

  const rightGripAnchor = new THREE.Object3D();
  rightGripAnchor.name = 'RightHandlebarGripAnchor';
  rightGripAnchor.position.set(template.gripPos.x, template.gripPos.y, template.gripPos.z);
  visualHolder.add(rightGripAnchor);

  if (steeringPivot) {
    visualHolder.updateMatrixWorld(true);
    steeringPivot.attach(leftGripAnchor);
    steeringPivot.attach(rightGripAnchor);
  }

  const leftFootPegAnchor = new THREE.Object3D();
  leftFootPegAnchor.name = 'LeftFootPegAnchor';
  leftFootPegAnchor.position.set(
    -template.ergonomics.footPegPos.x,
    template.ergonomics.footPegPos.y,
    template.ergonomics.footPegPos.z
  );
  visualHolder.add(leftFootPegAnchor);

  const rightFootPegAnchor = new THREE.Object3D();
  rightFootPegAnchor.name = 'RightFootPegAnchor';
  rightFootPegAnchor.position.set(
    template.ergonomics.footPegPos.x,
    template.ergonomics.footPegPos.y,
    template.ergonomics.footPegPos.z
  );
  visualHolder.add(rightFootPegAnchor);

  // Bagageiro com Pilha Principal + Suportes Laterais Organizados de Caixas de Pizza Cartoon!
  const {
    group: deliveryCaixote,
    setVisibleCounts: setCaixoteVisibleCounts,
    updatePizzaStack: updateCaixotePizzaStack,
    disposeInstancers: disposeCaixoteInstancers,
  } = buildMotoboyDeliveryCaixote();
  deliveryCaixote.visible = true;
  visualHolder.add(deliveryCaixote);

  const setPizzaBoxCount = (count: number) => {
    const clamped = Math.max(0, Math.min(REAR_PIZZA_BOX_COUNT, Math.round(count)));
    const sideVisible =
      clamped <= 0
        ? 0
        : clamped >= REAR_PIZZA_BOX_COUNT
          ? SIDE_PIZZA_BOX_COUNT
          : Math.min(
              SIDE_PIZZA_BOX_COUNT,
              Math.max(2, Math.round((clamped / REAR_PIZZA_BOX_COUNT) * SIDE_PIZZA_BOX_COUNT))
            );
    setCaixoteVisibleCounts(clamped, sideVisible);
  };

  // Âncora exata da ponteira do escapamento dentro do visualHolder (acompanha inclinação lateral e o Grau!)
  const exhaustTipAnchor = new THREE.Object3D();
  exhaustTipAnchor.name = 'ExhaustTipAnchor';
  exhaustTipAnchor.position.copy(template.exhaustPos);
  visualHolder.add(exhaustTipAnchor);

  // Suporte dinâmico ao Piloto Motoboy sentado na moto + Caixote traseiro!
  let activeRider: SeatedMotoboyRiderInstance | null = null;
  let riderRequestToken = 0;
  let isMotoDisposed = false;
  let currentDamageFlash = 0;
  let currentThermalVision = 0;
  let currentRiderBurning = 0;

  const setRiderDamageFlash = (intensity: number) => {
    currentDamageFlash = THREE.MathUtils.clamp(intensity, 0, 1);
    if (activeRider) {
      activeRider.setDamageFlash(currentDamageFlash);
    }
  };

  const setRiderThermalVision = (intensity: number) => {
    currentThermalVision = THREE.MathUtils.clamp(intensity, 0, 1);
    if (activeRider) {
      activeRider.setThermalVision(currentThermalVision);
    }
  };

  const setRiderBurning = (intensity: number) => {
    currentRiderBurning = THREE.MathUtils.clamp(intensity, 0, 1);
    if (activeRider) {
      activeRider.setBurning(currentRiderBurning);
    }
  };

  let riderVisible = true;

  const setRiderVisible = (visible: boolean) => {
    riderVisible = visible;
    if (activeRider) {
      activeRider.root.visible = visible;
    }
  };

  const setRider = (riderId: MotoboyCharacterId | null) => {
    riderRequestToken++;
    const myToken = riderRequestToken;

    if (activeRider) {
      visualHolder.remove(activeRider.root);
      activeRider.dispose();
      activeRider = null;
    }

    deliveryCaixote.visible = true;

    if (!riderId || isMotoDisposed) return;

    return createSeatedMotoboyRider(riderId, template.ergonomics)
      .then((riderInst) => {
        if (isMotoDisposed || myToken !== riderRequestToken) {
          riderInst.dispose();
          return;
        }
        activeRider = riderInst;
        riderInst.root.visible = riderVisible;
        riderInst.setDamageFlash(currentDamageFlash);
        riderInst.setThermalVision(currentThermalVision);
        riderInst.setBurning(currentRiderBurning);
        visualHolder.add(riderInst.root);
        // Alinha imediatamente mãos no guidão e pés nas pedaleiras já no primeiro frame
        root.updateMatrixWorld(true);
        leftGripAnchor.getWorldPosition(_leftGripWorld);
        rightGripAnchor.getWorldPosition(_rightGripWorld);
        leftFootPegAnchor.getWorldPosition(_leftFootPegWorld);
        rightFootPegAnchor.getWorldPosition(_rightFootPegWorld);
        _riderMotionScratch.throttleDelta = 0;
        _riderMotionScratch.speed = 0;
        _riderMotionScratch.kickstandKick01 = 0;
        _riderMotionScratch.syncKickstand = false;
        _riderMotionScratch.brakeIntensity = 0;
        _riderMotionScratch.roadBump = 0;
        _riderMotionScratch.yawRate = 0;
        riderInst.update(
          0,
          0,
          visualHolder.rotation.x,
          _leftGripWorld,
          _rightGripWorld,
          _riderMotionScratch
        );
      })
      .catch((err) => {
        console.warn('[motoModelLoader] Aviso ao carregar piloto sentado:', err);
      });
  };

  if (options?.riderId) {
    // A primeira cena deve receber o conjunto completo de moto e piloto.
    await setRider(options.riderId);
  }

  const getExhaustWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    return exhaustTipAnchor.getWorldPosition(out);
  };

  const triggerRiderSquash = (strength = 1.0) => {
    activeRider?.triggerBiteSquash(strength);
  };

  const triggerRiderCashFlash = (hexColor: number, intensity = 0.92) => {
    activeRider?.triggerCashColorFlash(hexColor, intensity);
  };

  const setPizzaAiming = (active: boolean, side?: -1 | 1) => {
    activeRider?.setPizzaAiming(active, side);
  };

  const triggerPizzaThrow = (side: -1 | 1) => {
    activeRider?.triggerPizzaThrow(side);
  };

  let currentRiderKnockout = 0;
  const setRiderKnockoutFall = (factor01: number) => {
    currentRiderKnockout = THREE.MathUtils.clamp(factor01, 0, 1);
    activeRider?.setKnockoutBackFall(currentRiderKnockout);
  };

  // Estado cinemático do descanso lateral (pezinho: 1 = apoiado no chão, 0 = recolhido junto ao quadro)
  let kickstandDeploy01 = 0;
  let kickstandInitialized = false;
  let manualKickstandTarget: number | null = null;
  let stationaryHoldTimer = 0;
  let kickstandKickSequenceActive = false;
  let syncKickstand = false;
  let kickstandKickProgress = 0;

  const applySideStandPivotPose = (deploy01: number) => {
    if (!sideStandPivot) return;
    const clamped = THREE.MathUtils.clamp(deploy01, 0, 1);
    const eased = clamped * clamped * (3 - 2 * clamped);
    const retractAngle = (1 - eased) * 1.22;
    sideStandPivot.quaternion.setFromAxisAngle(_kickstandHingeAxis, retractAngle);
  };
  // Inicia recolhido por padrão até o primeiro update determinar se a moto está estacionada ou correndo
  applySideStandPivotPose(0);

  const setKickstandState = (deployed01: number | null) => {
    if (deployed01 === null || deployed01 === undefined) {
      manualKickstandTarget = null;
      return;
    }
    const target = THREE.MathUtils.clamp(deployed01, 0, 1);
    if (kickstandDeploy01 > 0.35 && target < 0.2 && !kickstandKickSequenceActive) {
      kickstandKickSequenceActive = true;
      kickstandKickProgress = 0;
    }
    manualKickstandTarget = target;
    kickstandInitialized = true;
  };

  const getKickstandState = (): number => kickstandDeploy01;
  const prepareDeparture = () => {
    syncKickstand = true;
    kickstandInitialized = true;
    manualKickstandTarget = null;
    stationaryHoldTimer = 0;
    kickstandDeploy01 = 1;
    kickstandKickProgress = 0;
    kickstandKickSequenceActive = true;
    applySideStandPivotPose(1);
  };

  // Pulso físico de irregularidades/buracos na suspensão
  let surfaceBumpDisp = 0;
  let surfaceBumpVel = 0;
  let surfaceBumpSignal = 0;
  const triggerSurfaceBump = (strength = 1.0) => {
    const s = THREE.MathUtils.clamp(strength, -1.5, 1.5);
    surfaceBumpVel += s * 0.68;
    surfaceBumpSignal = THREE.MathUtils.clamp(surfaceBumpSignal + s * 0.85, -1.5, 1.5);
  };

  const frontWheelRadius = Math.max(0.18, template.frontWheel?.wheelR ?? 0.32);
  const rearWheelRadius = Math.max(0.18, template.rearWheel?.wheelR ?? 0.32);
  const rearAxleDist = template.ergonomics.rearAxleDist;
  let frontWheelAngle = 0;
  let rearWheelAngle = 0;
  let prevSpeed = -1;
  let prevSteerLean = 0;
  let engineBob = 0;
  let rollVel = 0;
  let steerAngle = 0;
  let steerYawVel = 0;
  let crateWobbleClock = 0;
  let crateSwayAngle = 0;
  let crateSwayVel = 0;

  let pizzaHop = 9;
  const hopPizzas = () => {
    pizzaHop = 0;
  };

  const update = (
    dt: number,
    speed: number,
    steerLean: number,
    pitchAngle: number,
    externalRollOverride = 0,
    handlebarWobble = 0,
    throttleDelta?: number
  ) => {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    const derivedThrottle =
      prevSpeed >= 0 && clampedDt > 0.002
        ? THREE.MathUtils.clamp((speed - prevSpeed) / (clampedDt * 22.0), -1, 1)
        : 0;
    const derivedYawRate =
      clampedDt > 0.002
        ? THREE.MathUtils.clamp((steerLean - prevSteerLean) / clampedDt, -3.2, 3.2)
        : 0;
    prevSteerLean = steerLean;
    prevSpeed = speed;
    const effectiveThrottle = THREE.MathUtils.clamp(
      throttleDelta !== undefined ? throttleDelta : derivedThrottle,
      -1,
      1
    );

    // Máquina de estados suave do descanso lateral (pezinho) + gesto da perna esquerda na arrancada
    if (!kickstandInitialized) {
      kickstandInitialized = true;
      const startsParked =
        speed < 0.35 &&
        effectiveThrottle <= 0.08 &&
        Math.abs(pitchAngle) < 0.08 &&
        Math.abs(externalRollOverride) < 0.12 &&
        currentRiderKnockout <= 0.01;
      kickstandDeploy01 = manualKickstandTarget !== null ? manualKickstandTarget : startsParked ? 1 : 0;
      stationaryHoldTimer = startsParked ? 0.25 : 0;
      applySideStandPivotPose(kickstandDeploy01);
    } else if (manualKickstandTarget !== null) {
      if (kickstandKickSequenceActive) {
        kickstandKickProgress = Math.min(1, kickstandKickProgress + clampedDt / 0.44);
        if (kickstandKickProgress >= 0.22) {
          const retractU = THREE.MathUtils.clamp((kickstandKickProgress - 0.22) / 0.62, 0, 1);
          kickstandDeploy01 = THREE.MathUtils.lerp(kickstandDeploy01, manualKickstandTarget, retractU);
        }
        if (kickstandKickProgress >= 1) {
          kickstandKickSequenceActive = false;
          kickstandKickProgress = 0;
        }
      } else {
        kickstandDeploy01 = THREE.MathUtils.lerp(
          kickstandDeploy01,
          manualKickstandTarget,
          1 - Math.exp(-10.5 * clampedDt)
        );
      }
      applySideStandPivotPose(kickstandDeploy01);
    } else {
      const canDeployStationary =
        speed < 0.35 &&
        effectiveThrottle <= 0.06 &&
        Math.abs(pitchAngle) < 0.08 &&
        Math.abs(externalRollOverride) < 0.12 &&
        currentRiderKnockout <= 0.01;

      if (canDeployStationary && !kickstandKickSequenceActive) {
        stationaryHoldTimer = Math.min(1.0, stationaryHoldTimer + clampedDt);
        if (stationaryHoldTimer >= 0.16) {
          kickstandDeploy01 = THREE.MathUtils.lerp(
            kickstandDeploy01,
            1.0,
            1 - Math.exp(-6.5 * clampedDt)
          );
        }
      } else {
        stationaryHoldTimer = 0;
        // Transição parado -> movimento: dispara chute da perna esquerda levantando o pezinho antes de endireitar!
        if (kickstandDeploy01 > 0.22 && !kickstandKickSequenceActive) {
          kickstandKickSequenceActive = true;
          kickstandKickProgress = 0;
        }
        if (kickstandKickSequenceActive) {
          kickstandKickProgress = Math.min(1, kickstandKickProgress + clampedDt / 0.44);
          // O pezinho começa a subir assim que o pé esquerdo alcança a haste (~20% do gesto) e cola no quadro aos ~84%
          if (kickstandKickProgress >= 0.20) {
            const retractPhase = THREE.MathUtils.clamp((kickstandKickProgress - 0.20) / 0.64, 0, 1);
            const smoothRetract = retractPhase * retractPhase * (3 - 2 * retractPhase);
            kickstandDeploy01 = Math.min(kickstandDeploy01, 1 - smoothRetract);
          }
          if (kickstandKickProgress >= 1) {
            kickstandDeploy01 = 0;
            kickstandKickSequenceActive = false;
            kickstandKickProgress = 0;
          }
        } else if (kickstandDeploy01 > 0.0005) {
          kickstandDeploy01 = Math.max(0, kickstandDeploy01 - clampedDt * 5.2);
        }
      }
      applySideStandPivotPose(kickstandDeploy01);
    }

    // Mola da suspensão para irregularidades da via (buracos/tampas)
    if (Math.abs(surfaceBumpDisp) > 0.0001 || Math.abs(surfaceBumpVel) > 0.0001) {
      const suspForce = -surfaceBumpDisp * 210.0 - surfaceBumpVel * 18.0;
      surfaceBumpVel += suspForce * clampedDt;
      surfaceBumpDisp = THREE.MathUtils.clamp(surfaceBumpDisp + surfaceBumpVel * clampedDt, -0.055, 0.055);
    }
    surfaceBumpSignal = THREE.MathUtils.lerp(surfaceBumpSignal, 0, 1 - Math.exp(-16.0 * clampedDt));

    frontWheelAngle = (frontWheelAngle + (speed / frontWheelRadius) * clampedDt) % (Math.PI * 2);
    rearWheelAngle = (rearWheelAngle + (speed / rearWheelRadius) * clampedDt) % (Math.PI * 2);

    if (frontWheel) {
      frontWheel.rotation.x = 0;
      frontWheel.rotation.y = 0;
      frontWheel.rotation.z = -frontWheelAngle;
    }
    if (rearWheel) {
      rearWheel.rotation.x = 0;
      rearWheel.rotation.y = 0;
      rearWheel.rotation.z = -rearWheelAngle;
    }

    if (steeringPivot) {
      const targetSteer = THREE.MathUtils.clamp(-steerLean * 0.24 + handlebarWobble, -0.52, 0.52);
      const steerAccel = (targetSteer - steerAngle) * 180.0 - steerYawVel * 24.0;
      steerYawVel += steerAccel * clampedDt;
      steerAngle = THREE.MathUtils.clamp(steerAngle + steerYawVel * clampedDt, -0.58, 0.58);
      computeSteeredPivotQuaternion(
        steeringBaseQuaternion,
        forkStemAxisLocal,
        steerAngle,
        steeringPivot.quaternion
      );
    }

    // Leve inclinação natural para a esquerda (+Z roll) quando a moto está apoiada no descanso lateral
    const stationaryStandRoll = kickstandDeploy01 * 0.076;
    const baseRoll = THREE.MathUtils.clamp(-steerLean * 0.30, -0.36, 0.36);
    const targetRoll = THREE.MathUtils.clamp(
      baseRoll + stationaryStandRoll + externalRollOverride,
      -1.28,
      1.28
    );
    const rollStiff = Math.abs(externalRollOverride) > 0.15 ? 95.0 : 165.0;
    const rollDamp = Math.abs(externalRollOverride) > 0.15 ? 14.0 : 22.0;
    const rollAccel = (targetRoll - visualHolder.rotation.z) * rollStiff - rollVel * rollDamp;
    rollVel += rollAccel * clampedDt;
    visualHolder.rotation.z += rollVel * clampedDt;
    // Guinada sutil e controlada do chassi acompanhando a tangente da curva ou derrapagem na calçada
    visualHolder.rotation.y = THREE.MathUtils.lerp(
      visualHolder.rotation.y,
      -steerLean * 0.055 + externalRollOverride * 0.22,
      1 - Math.exp(-14 * clampedDt)
    );

    // CORREÇÃO FÍSICA DO GRAU: +pitchAngle levanta a RODA DA FRENTE (-Z sobe!)
    // mantendo o PNEU TRASEIRO cravado no asfalto usando a distância real do eixo!
    visualHolder.rotation.x = THREE.MathUtils.lerp(
      visualHolder.rotation.x,
      pitchAngle,
      1 - Math.exp(-24 * dt)
    );

    const effectivePitch = visualHolder.rotation.x;
    const posPitch = Math.max(0, effectivePitch);
    const forkDip = Math.min(0, effectivePitch) * 0.35;
    const wheelieLiftY = rearAxleDist * Math.sin(posPitch) + forkDip;
    const wheelieShiftZ = rearAxleDist * (1 - Math.cos(posPitch));
    const fallLiftCompensation = Math.abs(Math.sin(visualHolder.rotation.z)) * 0.26;

    const standPivotSink = -kickstandDeploy01 * 0.008;
    if (speed > 0.5) {
      engineBob += dt * (28 + Math.min(24, speed * 0.85));
      visualHolder.position.y =
        Math.sin(engineBob) * 0.0065 +
        wheelieLiftY +
        fallLiftCompensation +
        surfaceBumpDisp +
        standPivotSink;
    } else {
      visualHolder.position.y =
        wheelieLiftY + fallLiftCompensation + surfaceBumpDisp + standPivotSink;
    }
    visualHolder.position.z = wheelieShiftZ;

    // Animação cômica do caixote traseiro balançando de um lado para o outro com as pizzas ameaçando cair!
    const isMoving = speed > 0.5;
    crateWobbleClock += clampedDt * (isMoving ? 4.8 + Math.min(6.4, speed * 0.18) : 2.35);
    const wobbleAmp = isMoving ? 0.068 + Math.min(0.055, speed * 0.0018) : 0.052;
    const comicSideTarget =
      Math.sin(crateWobbleClock) * wobbleAmp +
      Math.sin(crateWobbleClock * 1.9 + 0.6) * (wobbleAmp * 0.42) +
      THREE.MathUtils.clamp(steerLean * 0.24, -0.14, 0.14);
    const crateAccel = (comicSideTarget - crateSwayAngle) * 34.0 - crateSwayVel * 5.2;
    crateSwayVel += crateAccel * clampedDt;
    crateSwayAngle = THREE.MathUtils.clamp(crateSwayAngle + crateSwayVel * clampedDt, -0.24, 0.24);

    deliveryCaixote.rotation.z = crateSwayAngle;
    deliveryCaixote.rotation.x = THREE.MathUtils.clamp(
      -effectivePitch * 0.30 + Math.sin(crateWobbleClock * 1.35) * (isMoving ? 0.042 : 0.022),
      -0.19,
      0.19
    );

    pizzaHop += clampedDt;
    updateCaixotePizzaStack(crateSwayAngle, crateWobbleClock, isMoving, pizzaHop);

    root.updateMatrixWorld(true);
    if (activeRider) {
      leftGripAnchor.getWorldPosition(_leftGripWorld);
      rightGripAnchor.getWorldPosition(_rightGripWorld);
      leftFootPegAnchor.getWorldPosition(_leftFootPegWorld);
      rightFootPegAnchor.getWorldPosition(_rightFootPegWorld);
      _riderMotionScratch.throttleDelta = effectiveThrottle;
      _riderMotionScratch.speed = speed;
      _riderMotionScratch.kickstandKick01 = kickstandKickSequenceActive ? kickstandKickProgress : 0;
      _riderMotionScratch.syncKickstand = syncKickstand;
      _riderMotionScratch.brakeIntensity = Math.max(0, -effectiveThrottle);
      _riderMotionScratch.roadBump = surfaceBumpSignal + handlebarWobble * 0.35;
      _riderMotionScratch.yawRate = derivedYawRate;
      activeRider.update(
        dt,
        steerLean,
        effectivePitch,
        _leftGripWorld,
        _rightGripWorld,
        _riderMotionScratch
      );
    }
  };

  const dispose = () => {
    isMotoDisposed = true;
    riderRequestToken++;
    disposeCaixoteInstancers();
    if (activeRider) {
      activeRider.dispose();
      activeRider = null;
    }
    // Não descartamos geometrias ou materiais em cache global para permitir troca instantânea de motos sem vazamento
    root.clear();
  };

  return {
    spec,
    root,
    steeringPivot,
    sideStandPivot,
    frontWheel,
    rearWheel,
    getExhaustWorldPosition,
    setRider,
    setRiderVisible,
    setRiderDamageFlash,
    setRiderThermalVision,
    setRiderBurning,
    triggerRiderSquash,
    triggerRiderCashFlash,
    setPizzaBoxCount,
    setPizzaAiming,
    triggerPizzaThrow,
    setRiderKnockoutFall,
    setKickstandState,
    getKickstandState,
    prepareDeparture,
    triggerSurfaceBump,
    hopPizzas,
    setChaser: (side: number, near: number, look: number) => activeRider?.setChaser(side, near, look),
    update,
    dispose,
  };
}
