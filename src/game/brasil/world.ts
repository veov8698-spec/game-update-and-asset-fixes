import { gatorJumpPhase, gatorJumpHeight } from './riderRoute';
import { setVehicleRegion } from './vehicleDetail';
import { setBrasilWaterMood } from './water';
import * as THREE from 'three';
import { applyWorldCurvatureToMaterial } from '../builders';
import { attachBrasilCartoonHull, createBrasilRoadTexture, createBrasilShoulderTexture, getBrasilToonGradientMap, mulberry32, shade, type Rng } from './gfx';
import type { BrasilMapConfig, BrasilMapId } from './maps';
import { buildBackdrop, buildSceneSlot, SLOT_VARIANTS } from './scenery';
import type { RegionalLandmark } from './landmarks';
import type { RiderRoute } from './riderRoute';
import * as V from './vehicles';
import {
  createAnimatedAnimal,
  preloadAnimalsForMap,
  type AnimatedAnimalInstance,
  type AnimalModelKind,
} from '../../services/animalModelLoader';
import { detectDevicePerformanceProfile } from '../../services/devicePerformance';
import {
  attachCityVehicleModelToBrasilBuilt,
  preloadCityVehiclesForMap,
  shouldUseLowPolyCityVehicles,
} from '../../services/cityVehicleLoader';

/**
 * AGENTE 2 + 4 — Mundo procedural em linha reta, compartilhado pelos 9 mapas Brasil World.
 * Segmentos (estrada / obstáculos / veículos / ambiental / evento / transição), semente determinística,
 * pooling de objetos, streaming por distância e colisões.
 */
export interface BrasilPlayer {
  x: number;
  y: number;
  vy: number;
  isJumping: boolean;
  isRolling?: boolean;
  speed: number;
  invulnerableTimer: number;
}
export interface BrasilCompanionActor {
  x: number;
  y: number;
  z: number;
  role: 'caramelo' | 'moto';
  active: boolean;
}
export interface LencoisZoneState {
  openDunes: number;
  slopePitch: number;
  slideBoost: number;
  inCrystalWater: boolean;
  duneWaveY: number;
}
export type BrasilEvent =
  | { type: 'hit'; reason: string; dmg: number; fatal: boolean; kind: string; isVehicle?: boolean; obstacleX?: number; halfWidth?: number; pushX?: number; bounceVy?: number }
  | { type: 'gator_hit_companion'; role: 'caramelo' | 'moto'; x: number; z: number; gatorX: number; side: number; dmg: number }
  | { type: 'splash'; x: number; z: number; intensity: number; crystal?: boolean }
  | { type: 'bonus'; score: number; label: string }
  | { type: 'sfx'; name: string; pan?: number; gain?: number }
  | { type: 'trauma'; amount: number }
  | { type: 'bounce'; vy: number; color?: number }
  | { type: 'slow'; factor: number; duration: number }
  | { type: 'knock'; x: number; y: number; z: number; color?: number }
  | { type: 'leaf_ambush'; intensity: number };

interface Hz {
  id: number; kind: string; key: string; built: V.Built; dist: number; x: number; vx: number; vd: number;
  hw: number; hd: number; h: number; solid: boolean; roof: boolean; dmg: number; reason: string; hit: boolean; knock: number;
  t: number; state: string; ud: Record<string, any>; wheelR: number; collide: boolean; trigger?: number; scored: boolean; onRoof: boolean;
  // Física balística de knock-back 3D (Zero-GC) e suspensão de veículos pesados
  kbActive: boolean; kbVx: number; kbVy: number; kbVz: number; kbRx: number; kbRy: number; kbRz: number; kbY: number; kbTime: number;
  suspShake: number; suspDir: number; heavy: boolean;
}

const HEAVY_VEHICLES = new Set([
  'bus', 'truck', 'van', 'suv', 'sedan', 'hatch', 'taxi', 'beetle',
  'tractor', 'delivery', 'kombi', 'pickup', 'pickupWood', 'cart',
]);
const LIGHT_KNOCKABLES = new Set(['cone', 'cavalete', 'buoys', 'branch', 'crate', 'bike', 'wood_barrel', 'surf_rack', 'fence_log', 'driftwood']);
const KNOCK_COLORS: Record<string, number> = {
  cone: 0xff6a1a, barrier: 0xe8442e, cavalete: 0xe8442e, rock: 0x9a9a92, jungle_rock: 0x4ca64a,
  sertao_rock: 0xd1753c, sand_rock: 0xd8ceb2, log: 0x6b4a2a, dry_log: 0x8c7052, marsh_log: 0x4b6e3a,
  driftwood: 0xc9bca4, branch: 0xfacc15, root: 0x6a4a30, hay: 0xe6c44a, crate: 0xc89650,
  stonepile: 0xa8a090, termite_mound: 0xc96836, wood_barrel: 0xa06434, surf_rack: 0x22b8e6,
  fence_log: 0x8c6239, buoys: 0xff5a1a, moto: 0xfde047, bike: 0x38bdf8,
};

const PAL = [0xe8442e, 0x2a8ae8, 0xf5f5f0, 0x2f2f36, 0xffc82a, 0x4ac86a, 0x9a9aa4, 0xf06aa8, 0xd8782a, 0x8a4ad8];
const VSPEC: Record<string, { hw: number; hd: number; h: number; roof: boolean; wr: number }> = {
  hatch: { hw: 0.90, hd: 1.85, h: 1.56, roof: true, wr: 0.32 }, sedan: { hw: 0.92, hd: 2.18, h: 1.52, roof: true, wr: 0.34 },
  taxi: { hw: 0.92, hd: 2.18, h: 1.54, roof: true, wr: 0.34 }, beetle: { hw: 0.86, hd: 1.98, h: 1.54, roof: true, wr: 0.3 },
  suv: { hw: 1.00, hd: 2.24, h: 1.96, roof: false, wr: 0.42 }, van: { hw: 1.02, hd: 2.45, h: 1.98, roof: false, wr: 0.36 },
  kombi: { hw: 1.02, hd: 2.45, h: 1.98, roof: false, wr: 0.36 }, delivery: { hw: 1.10, hd: 3.10, h: 2.60, roof: false, wr: 0.4 },
  bus: { hw: 1.32, hd: 5.15, h: 3.05, roof: false, wr: 0.5 }, truck: { hw: 1.24, hd: 4.10, h: 3.05, roof: false, wr: 0.5 },
  pickup: { hw: 1.00, hd: 2.50, h: 1.78, roof: false, wr: 0.42 }, pickupWood: { hw: 1.00, hd: 2.50, h: 1.78, roof: false, wr: 0.42 },
  tractor: { hw: 1.22, hd: 2.25, h: 2.72, roof: false, wr: 0.95 }, cart: { hw: 1.05, hd: 2.80, h: 1.50, roof: false, wr: 0.62 },
  moto: { hw: 0.42, hd: 1.05, h: 1.75, roof: false, wr: 0.36 }, bike: { hw: 0.38, hd: 0.96, h: 1.72, roof: false, wr: 0.36 },
};
const CRIT: Record<string, { hw: number; hd: number; h: number; speed: number }> = {
  capybara: { hw: 0.56, hd: 0.68, h: 0.92, speed: 3.0 }, tatu: { hw: 0.46, hd: 0.56, h: 0.56, speed: 4.2 }, ema: { hw: 0.48, hd: 0.66, h: 1.9, speed: 6.0 },
  cow: { hw: 0.72, hd: 0.96, h: 1.5, speed: 1.8 }, horse: { hw: 0.62, hd: 1.15, h: 2.0, speed: 5.0 }, dog: { hw: 0.38, hd: 0.52, h: 0.76, speed: 5.5 },
  ox: { hw: 0.85, hd: 1.15, h: 1.7, speed: 1.4 }, surfer: { hw: 0.50, hd: 0.48, h: 1.9, speed: 3.2 },
};

type Row = [string, number];
interface MapSpawn { statics: Row[]; vehicles: Array<[string, number, number]>; critters: Row[]; events: string[]; parked?: boolean }
export const BRASIL_MAP_SPAWNS: Record<BrasilMapId, MapSpawn> = {
  amazonia: { statics: [['log', 4], ['bush_trail', 4], ['jungle_rock', 3], ['root', 3], ['mud', 3], ['puddle', 2], ['hole', 2]], vehicles: [['pickupWood', 1, 6.5]], critters: [['capybara', 2]], events: ['gator', 'gator', 'bridge', 'herd:capybara'] },
  sertao: { statics: [['sertao_rock', 3], ['dry_log', 3], ['crate', 2], ['hole', 2], ['stonepile', 2]], vehicles: [['pickupWood', 3, 7], ['pickup', 2, 8], ['truck', 2, 9], ['moto', 2, 11], ['tractor', 1, 4], ['cart', 2, 3]], critters: [['tatu', 2]], events: ['buzzard_road', 'convoy', 'herd:tatu', 'buzzard_road', 'bridge'] },
  pantanal: { statics: [['marsh_log', 3], ['mud', 3], ['puddle', 3], ['root', 2], ['bush_trail', 2], ['hole', 1]], vehicles: [['pickup', 1, 7], ['moto', 1, 10]], critters: [['capybara', 4]], events: ['herd:capybara', 'gator', 'bridge', 'lagoon'] },
  lencois: { statics: [['sandbump', 4], ['sand_rock', 2], ['driftwood', 2], ['puddle', 2]], vehicles: [['suv', 2, 8], ['moto', 2, 11]], critters: [['tatu', 1]], events: ['lagoon', 'lagoon', 'herd:tatu'] },
  cerrado: { statics: [['termite_mound', 3], ['sertao_rock', 3], ['dry_log', 2], ['branch', 3], ['hole', 2]], vehicles: [['pickup', 2, 8], ['truck', 1, 9], ['moto', 1, 10]], critters: [['ema', 2], ['tatu', 1]], events: ['lagoon', 'herd:ema', 'bridge'] },
  minas: { statics: [['stonepile', 3], ['wood_barrel', 3], ['cavalete', 2], ['cone', 2], ['hole', 2]], vehicles: [['beetle', 3, 6.5], ['hatch', 3, 7.5], ['sedan', 3, 8.5], ['suv', 2, 7.5], ['pickup', 2, 8], ['van', 2, 6.5], ['delivery', 1, 7], ['bus', 1, 5.5], ['moto', 1, 10]], critters: [['dog', 2]], events: ['herd:ox', 'bridge', 'bridge'], parked: true },
  floripa: { statics: [['surf_rack', 3], ['buoys', 2], ['sandbump', 2], ['cone', 2], ['puddle', 2]], vehicles: [['hatch', 3, 9], ['sedan', 3, 10], ['suv', 3, 9.5], ['kombi', 3, 8], ['pickup', 2, 8.5], ['van', 2, 7.5], ['bus', 1, 6.5], ['moto', 2, 10.5], ['bike', 1, 5]], critters: [['surfer', 2]], events: ['herd:surfer', 'bridge', 'bridge'], parked: true },
  pampa: { statics: [['hay', 3], ['fence_log', 3], ['rock', 2], ['mud', 2], ['hole', 2]], vehicles: [['pickup', 3, 8], ['tractor', 2, 4], ['truck', 1, 9], ['moto', 1, 10]], critters: [['cow', 2], ['ema', 1], ['horse', 1]], events: ['herd:cow', 'herd:horse', 'convoy'] },
};
/** Luz ambiente azul-violeta: tudo que o sol não alcança puxa para o roxo (inclusive sombra projetada). */
const SPAWN = BRASIL_MAP_SPAWNS;
const FAUNA: Record<BrasilMapId, { colors: number[]; size: number; n: number; low?: boolean }> = {
  amazonia: { colors: [0xe0242a, 0x2a5cd8, 0xffc82a, 0x3fb04a], size: 0.9, n: 2 },
  sertao: { colors: [0x2a2a2e], size: 1.15, n: 2 },
  pantanal: { colors: [0x2a5cd8, 0xf5f5f5, 0xe8e8e0], size: 1.0, n: 2 },
  lencois: { colors: [0xe8283a], size: 0.9, n: 2 },
  cerrado: { colors: [0xe0242a, 0x3fb04a], size: 0.9, n: 2 },
  minas: { colors: [0x9a9aa4, 0xc8c8d0], size: 0.8, n: 2 },
  floripa: { colors: [0xffffff, 0xf0f0f5], size: 0.95, n: 2 },
  pampa: { colors: [0x8a8a92, 0x6a6a72], size: 0.85, n: 2 },
};

export const forceHide = (o: THREE.Object3D) => {
  o.visible = false;
  Object.defineProperty(o, 'visible', { get: () => false, set: () => undefined, configurable: true });
};
export const readBrasilSeed = (def: number): number => {
  try {
    const q = new URLSearchParams(window.location.search).get('brasilSeed');
    if (q && Number.isFinite(Number(q))) return Number(q);
  } catch { /* ignore */ }
  return def;
};

const wpick = <T,>(r: Rng, rows: Array<[T, number, ...any[]]>): any => {
  let tot = 0; for (const x of rows) tot += x[1];
  let k = r() * tot;
  for (const x of rows) { k -= x[1]; if (k <= 0) return x; }
  return rows[rows.length - 1];
};
const LANES = [-3.15, 0, 3.15];
const LOOKAHEAD = 118;

export class BrasilWorld {
  projectedShadows = false;
  /** Limite dinâmico de chunk visível (reduz draw calls de objetos escondidos na névoa/curvatura sem perda visual). */
  cullDistance = 132;
  cfg: BrasilMapConfig;
  root = new THREE.Group();
  private scene: THREE.Scene | null = null;
  private rng: Rng;
  private D = 0;
  private nextSeg = 40;
  private segIdx = 0;
  private lastKind = '';
  private hz: Hz[] = [];
  private pool = new Map<string, V.Built[]>();
  private idc = 1;
  private backdrop: THREE.Group | null = null;
  private fauna: Array<{ g: THREE.Group; wings: THREE.Object3D[]; v: number; vz: number; ph: number; vy: number; anim3d?: AnimatedAnimalInstance | null; baseY?: number; circleAmp?: number; isSwoop?: boolean; isParrot?: boolean; waitTimer: number; turnRate: number; bank: number }> = [];
  private activeAnimals3d: AnimatedAnimalInstance[] = [];
  private disposed = false;
  private fliesInst: THREE.InstancedMesh | null = null;
  private flies: Array<{ ph: number; bx: number; by: number; z: number }> = [];
  private readonly _flyDummy = new THREE.Object3D();
  private lights: Array<{ lamps: THREE.MeshBasicMaterial[]; t0: number; X: number; id: number }> = [];
  private events: BrasilEvent[] = [];
  private time = 0;
  private gatorsDodged = 0;
  private lastParrotPerchSeg = -10;
  private lencoisCrystalWaterTimer = 0;
  private lencoisSignCycle = -1;
  private lencoisReturnCycle = -1;
  private readonly lencoisState: LencoisZoneState = {
    openDunes: 0,
    slopePitch: 0,
    slideBoost: 0,
    inCrystalWater: false,
    duneWaveY: 0,
  };
  private slotVariantsBuilt = 0;
  private wasOnRoof = false;
  private disposables: THREE.Texture[] = [];
  private zebraG: THREE.Group | null = null;
  private crossG: THREE.Group | null = null;

  constructor(cfg: BrasilMapConfig, seed?: number) {
    this.cfg = cfg;
    this.rng = mulberry32((seed ?? cfg.seed) >>> 0);
    this.root.name = 'brasil-world-hazards';
    preloadAnimalsForMap(cfg.id);
    preloadCityVehiclesForMap(cfg.id);
    setBrasilWaterMood(cfg);
    setVehicleRegion(cfg.id);
  }

  /* ------------------------ API de montagem ------------------------ */
  get slotVariants() { return SLOT_VARIANTS; }
  /** coletáveis/pickups consultam: há obstáculo sólido nesta pista entre minZ..maxZ? */
  isLaneBlocked(lane: number, minZ: number, maxZ: number): boolean {
    const x = lane * 3.15;
    for (const h of this.hz) {
      if (!h.collide || !h.solid || h.kbActive || h.hit) continue;
      const z = this.D - h.dist;
      if (z + h.hd < minZ || z - h.hd > maxZ) continue;
      if (Math.abs(h.x - x) < h.hw + 1.0) return true;
    }
    return false;
  }

  riderJumpHeight(z: number, speed: number, advance: number) {
    let height = 0;
    for (const h of this.hz) {
      if (h.kind !== 'gator' || h.state === 'gone' || h.state === 'done' || h.kbActive) continue;
      height = Math.max(height, gatorJumpHeight(gatorJumpPhase(z, this.D + advance - h.dist, speed)));
    }
    return height;
  }

  scanGatorJumps(route: RiderRoute) {
    for (const h of this.hz) {
      if (h.kind === 'gator' && h.state !== 'gone' && h.state !== 'done' && !h.kbActive) route.observeGator(this.D - h.dist);
    }
  }

  scanRiderRoute(route: RiderRoute) {
    for (let i = 0; i < this.hz.length; i++) {
      const h = this.hz[i];
      if (h.kbActive || h.hit || h.state === 'gone' || h.state === 'done') continue;
      const z = this.D - h.dist;
      if (h.kind === 'gator') {
        if (h.state !== 'hidden') route.observeGator(z);
        continue;
      }
      if (!h.collide) continue;
      if (h.ud.critter) {
        const vx = h.ud.dir * h.ud.speed;
        // Antes do disparo da travessia, desconta o tempo parado no acostamento.
        const delay = h.state === 'wait' ? Math.max(0, -z - (h.trigger ?? 34)) / Math.max(1, this.lastSpeed) : 0;
        route.observe(h.x - vx * delay, z, h.hw + 0.25, h.hd, h.vd, vx, 2.4);
        continue;
      }
      const rough = h.kind === 'hole' || h.kind === 'sandbump';
      if (!h.solid && !rough) continue;
      route.observe(h.x, this.D - h.dist, h.hw, h.hd, h.vd, h.vx, rough ? 0.36 : h.ud.vehicle ? 1.25 : 1, rough);
    }
  }

  /** Modo Caramelo: calcula perigo à frente para o Motoboy IA desviar de veículos, pedras e troncos nos mapas Brasil! */
  getAiLaneDanger(laneX: number, aiZ: number, speedMs: number): number {
    let total = 0;
    for (let i = 0; i < this.hz.length; i++) {
      const h = this.hz[i];
      if (!h.collide || h.kbActive || h.hit || h.state === 'gone' || h.state === 'done') continue;
      if (h.ud.walk && h.kind !== 'hole') continue;
      const z = this.D - h.dist;
      const relZ = aiZ - z; // > 0 => obstáculo à frente da moto IA
      if (relZ <= -3.5 || relZ >= 46.0) continue;
      if (Math.abs(h.x - laneX) > h.hw + 0.92) continue;
      const closing = Math.max(8.0, speedMs - h.vd);
      const ttc = Math.max(0.09, (Math.max(0, relZ) - h.hd) / closing);
      const weight = h.ud.vehicle ? 1.25 : 0.92;
      total += ((1.0 / ttc) * 28.0 + Math.max(0, 46.0 - Math.max(0, relZ)) * 1.15) * weight;
    }
    return total;
  }

  /** Só o cachorro deve consumir o evento do arbusto, mesmo se a moto passar antes. */
  checkAiCollision(aiX: number, aiZ: number): boolean {
    for (let i = 0; i < this.hz.length; i++) {
      const h = this.hz[i];
      if (!h.collide || h.kbActive || h.hit || h.state === 'gone' || h.state === 'done') continue;
      const z = this.D - h.dist;
      if (Math.abs(aiX - h.x) >= h.hw + 0.42 || Math.abs(aiZ - z) >= h.hd + 0.72) continue;
      if (!h.solid) continue;
      if (!h.heavy) {
        this.triggerKnockback(h, { x: aiX, y: 0, vy: 0, isJumping: false, speed: this.lastSpeed, invulnerableTimer: 0 });
      } else {
        h.suspShake = 0.85;
        h.suspDir = h.x >= aiX ? 1 : -1;
      }
      h.hit = true;
      return true;
    }
    return false;
  }
  buildSlot(variant: number, side: 'left' | 'right', landmark?: RegionalLandmark, compact = false) { this.slotVariantsBuilt++; return buildSceneSlot(this.cfg, variant, side, landmark, compact); }

  makeRoadTextures(aniso: number) {
    return {
      road: createBrasilRoadTexture(this.cfg.road, this.cfg.roadTint, aniso),
      shoulder: createBrasilShoulderTexture(this.cfg.shoulder, this.cfg.ground, aniso),
    };
  }

  attach(scene: THREE.Scene) {
    this.scene = scene;
    this.backdrop = buildBackdrop(this.cfg);
    scene.add(this.backdrop);
    scene.add(this.root);
    this.buildFauna();
    this.reset();
  }

  setDecorVisible(v: boolean) {
    if (this.backdrop) this.backdrop.visible = v;
  }


  reset() {
    this.D = 0;
    this.segIdx = 0;
    this.lastKind = '';
    this.gatorsDodged = 0;
    this.lastParrotPerchSeg = -10;
    this.lencoisCrystalWaterTimer = 0;
    this.lencoisSignCycle = -1;
    this.lencoisReturnCycle = -1;
    this.lencoisState.openDunes = 0;
    this.lencoisState.slopePitch = 0;
    this.lencoisState.slideBoost = 0;
    this.lencoisState.inCrystalWater = false;
    this.lencoisState.duneWaveY = 0;
    this.wasOnRoof = false;
    this.rng = mulberry32(this.cfg.seed >>> 0);
    for (const h of [...this.hz]) this.release(h);
    this.hz.length = 0;
    this.lights.length = 0;
    if (this.cfg.id === 'amazonia') {
      // Ação imediata na Amazônia: obstáculos logo nos primeiros metros + jacaré e lagarto 3D na trilha!
      this.nextSeg = 84;
      const r = this.rng;
      const introDists = [20, 31, 42, 53, 64, 75];
      for (const d of introDists) this.spawnRow(d, 0.18);
      this.spawnGator(62 + r() * 14, r() < 0.5 ? -1 : 1);
      this.spawnLizardActor(36 + r() * 12, r() < 0.5 ? -1 : 1);
      if (r() < 0.35) {
        this.spawnParrotPerchActor(54 + r() * 16, r() < 0.5 ? -1 : 1);
        this.lastParrotPerchSeg = 0;
      }
    } else if (this.cfg.id === 'sertao') {
      this.nextSeg = 28;
      const r = this.rng;
      // Urubu 3D pousado em poste e lagarto 3D logo na abertura do Sertão
      this.spawnBuzzardActor(26 + r() * 10, (r() < 0.5 ? -1 : 1) * 8.4, 7.42, 'pole');
      this.spawnLizardActor(42 + r() * 12, r() < 0.5 ? -1 : 1);
    } else {
      this.nextSeg = 28;
    }
  }

  setSeed(seed: number) { this.cfg = { ...this.cfg, seed }; this.rng = mulberry32(seed >>> 0); }
  get distance() { return this.D; }
  get activeCount() { return this.hz.length; }
  get stats() { return { hazards: this.hz.length, pooled: [...this.pool.values()].reduce((a, b) => a + b.length, 0), segments: this.segIdx, distance: Math.round(this.D) }; }

  /**
   * Estado dinâmico exclusivo de Lençóis Maranhenses:
   * A estrada termina após ~108m abrindo montanhas de areia deslizáveis e lagoas cristalinas por ~154m,
   * depois a estrada retorna suavemente repetindo o ciclo ao longo da corrida!
   */
  getLencoisZoneState(distOverride?: number): LencoisZoneState {
    if (this.cfg.id !== 'lencois') {
      this.lencoisState.openDunes = 0;
      this.lencoisState.slopePitch = 0;
      this.lencoisState.slideBoost = 0;
      this.lencoisState.inCrystalWater = false;
      this.lencoisState.duneWaveY = 0;
      return this.lencoisState;
    }
    const d = distOverride ?? this.D;
    const CYCLE = 340;
    const DUNE_START = 108;
    const DUNE_END = 262;
    const FADE = 16;
    const pos = ((d % CYCLE) + CYCLE) % CYCLE;
    let open = 0;
    if (pos >= DUNE_START && pos <= DUNE_END) {
      const enter = THREE.MathUtils.smoothstep(pos, DUNE_START, DUNE_START + FADE);
      const exit = 1 - THREE.MathUtils.smoothstep(pos, DUNE_END - FADE, DUNE_END);
      open = Math.min(enter, exit);
    }
    const wave = Math.sin(d * 0.092) * 0.62 + Math.sin(d * 0.045 + 1.05) * 0.38;
    const deriv = Math.cos(d * 0.092) * 0.092 * 0.62 + Math.cos(d * 0.045 + 1.05) * 0.045 * 0.38;
    this.lencoisState.openDunes = open;
    this.lencoisState.slopePitch = THREE.MathUtils.clamp(deriv * 2.5 * open, -0.25, 0.25);
    this.lencoisState.slideBoost = deriv < -0.008 ? Math.min(0.20, -deriv * 2.3 * open) : 0;
    this.lencoisState.inCrystalWater = this.lencoisCrystalWaterTimer > 0;
    this.lencoisState.duneWaveY = Math.max(0, (wave * 0.5 + 0.5) * 0.95 * open);
    return this.lencoisState;
  }

  /** @internal Helpers determinísticos para testes automatizados de física e layout. */
  debugSpawnStatic(kind: string, dist: number, x: number) { return this.spawnStatic(kind, dist, x); }
  debugSpawnVehicle(type: string, dist: number, x: number, v: number) { return this.spawnVehicle(type, dist, x, v); }
  debugSpawnGator(dist: number, side: number) { this.spawnGator(dist, side); return this.hz[this.hz.length - 1]; }
  debugGetHazards() {
    return this.hz.map((h) => ({
      id: h.id, kind: h.kind, dist: h.dist, x: h.x, vd: h.vd, hw: h.hw, hd: h.hd, h: h.h,
      solid: h.solid, roof: h.roof, hit: h.hit, heavy: h.heavy, kbActive: h.kbActive, kbY: h.kbY, kbVy: h.kbVy,
      suspShake: h.suspShake, groupY: h.built.group.position.y, rotX: h.built.group.rotation.x, rotZ: h.built.group.rotation.z,
      state: h.state, warnVisible: !!h.built.parts.warnBadge?.visible, attackLineVisible: !!h.built.parts.attackLine?.visible,
      isVehicle: !!h.ud.vehicle, isCross: !!h.ud.cross, isIntersection: !!h.ud.intersection, isLagoon: !!h.ud.lagoon,
    }));
  }

  /* ------------------------ pooling ------------------------ */
  private acquire(key: string, make: () => V.Built): V.Built {
    const arr = this.pool.get(key);
    let b = arr && arr.length ? arr.pop()! : null;
    if (!b) { b = make(); this.root.add(b.group); }
    b.group.visible = true;
    b.group.position.set(0, 0, 0);
    b.group.rotation.set(0, 0, 0);
    b.group.scale.setScalar(1);
    return b;
  }
  private release(h: Hz) {
    h.built.group.visible = false;
    let arr = this.pool.get(h.key);
    if (!arr) { arr = []; this.pool.set(h.key, arr); }
    arr.push(h.built);
  }
  private add(p: Partial<Hz> & { kind: string; key: string; built: V.Built; dist: number; x: number }): Hz {
    const h: Hz = {
      id: this.idc++, vx: 0, vd: 0, hw: 0.8, hd: 0.8, h: 1, solid: true, roof: false, dmg: 1, reason: 'Colisão', hit: false, knock: 0, t: 0, state: '', ud: {}, wheelR: 0.4, collide: true, scored: false, onRoof: false,
      kbActive: false, kbVx: 0, kbVy: 0, kbVz: 0, kbRx: 0, kbRy: 0, kbRz: 0, kbY: 0, kbTime: 0,
      suspShake: 0, suspDir: 1, heavy: false,
      ...p,
    } as Hz;
    this.hz.push(h);
    return h;
  }

  /* ------------------------ fábricas de hazards ------------------------ */
  private spawnStatic(kind: string, dist: number, x: number) {
    const key = `s:${kind}`;
    let meta = { hw: 0.8, hd: 0.8, h: 0.8 };
    const built = this.acquire(key, () => { const s = V.buildStatic(kind, this.rng); meta = { hw: s.hw, hd: s.hd, h: s.h }; (s.group.userData.meta = meta); return { group: s.group, wheels: [], legs: [], parts: {} }; });
    meta = built.group.userData.meta;
    const walk = kind === 'hole' || kind === 'puddle' || kind === 'mud' || kind === 'sandbump' || kind === 'bush_trail';
    const reasons: Record<string, string> = {
      log: 'Tronco amazônico na pista!', dry_log: 'Tronco seco na estrada!', marsh_log: 'Tronco alagado no caminho!',
      driftwood: 'Tronco de maré na trilha!', fence_log: 'Cerca caída na estrada!', hole: 'Buraco na estrada!',
      rock: 'Pedra no caminho!', jungle_rock: 'Pedras musgosas na trilha!', sertao_rock: 'Lajedo na estrada!',
      sand_rock: 'Arenito nas dunas!', root: 'Raiz de samaúma exposta!', branch: 'Galho de ipê na pista!',
      termite_mound: 'Cupinzeiro no meio da trilha!', wood_barrel: 'Barris coloniais na ladeira!',
      surf_rack: 'Pranchas de surf na orla!', cactus: 'Cacto espinhoso!', cone: 'Cone na pista!',
      barrier: 'Barreira de obra!', cavalete: 'Cavalete bloqueando!', hay: 'Fardo de feno!',
      crate: 'Caixote na pista!', stonepile: 'Pedras do calçamento!', sandbump: 'Duna na trilha!',
      buoys: 'Boia na pista!', bush_trail: 'Mato da selva!',
    };
    return this.add({ kind, key, built, dist, x, hw: meta.hw, hd: meta.hd, h: meta.h, solid: !walk, reason: reasons[kind] ?? 'Obstáculo!', ud: { walk } });
  }

  private canSpawnOncomingInLane(dist: number, x: number): boolean {
    for (let i = 0; i < this.hz.length; i++) {
      const o = this.hz[i];
      if (!o.ud.vehicle || o.ud.cross || o.kbActive || o.state === 'gone') continue;
      if (Math.abs(o.x - x) < 1.95) {
        if (o.vd >= 0 && o.dist >= dist - 95 && o.dist <= dist + 20) return false;
        if (o.vd < 0 && Math.abs(o.dist - dist) < 20) return false;
      }
    }
    return true;
  }

  private hasOncomingAheadInLane(dist: number, x: number): boolean {
    for (let i = 0; i < this.hz.length; i++) {
      const o = this.hz[i];
      if (!o.ud.vehicle || o.ud.cross || o.kbActive || o.state === 'gone') continue;
      if (o.vd < 0 && Math.abs(o.x - x) < 1.95 && o.dist >= dist - 14 && o.dist <= dist + 95) {
        return true;
      }
    }
    return false;
  }

  private spawnVehicle(type: string, dist: number, x: number, v: number, ci = Math.floor(this.rng() * PAL.length), face = 0) {
    const sp = VSPEC[type] ?? VSPEC.hatch;
    let safeDist = dist;
    if (face === 0 || Math.abs(face - Math.PI) < 0.05) {
      // evita nascer sobreposto a outro veículo longitudinal na mesma faixa
      for (let i = 0; i < this.hz.length; i++) {
        const o = this.hz[i];
        if (!o.ud.vehicle || o.ud.cross || o.kbActive) continue;
        if (Math.abs(o.x - x) < 1.8) {
          const minGap = o.hd + sp.hd + 2.8;
          if (Math.abs(safeDist - o.dist) < minGap) {
            safeDist = o.dist + minGap;
          }
        }
      }
    }
    const useCityLowPoly =
      shouldUseLowPolyCityVehicles(this.cfg.id) &&
      type !== 'moto' &&
      type !== 'bike' &&
      type !== 'tractor' &&
      type !== 'cart';
    const key = useCityLowPoly ? `vcity:${type}:${ci}` : `v:${type}:${ci}`;
    const col = PAL[ci % PAL.length];
    const built = this.acquire(key, () => {
      if (['hatch', 'sedan', 'suv', 'taxi', 'beetle'].includes(type)) return V.buildCar(type, type === 'taxi' ? 0xffc82a : col);
      if (['van', 'bus', 'delivery', 'kombi', 'truck'].includes(type)) return V.buildBox(type as any, type === 'bus' ? 0xe8442e : type === 'kombi' ? 0x4aa8d8 : col);
      if (type === 'pickup' || type === 'pickupWood') return V.buildPickup(type === 'pickupWood', col);
      if (type === 'tractor') return V.buildTractor(ci % 2 ? 0x3f9a4a : 0xd8442e);
      if (type === 'cart') return V.buildCart();
      return V.buildMoto(col, type === 'bike');
    });
    if (useCityLowPoly) {
      attachCityVehicleModelToBrasilBuilt(built, type, ci);
    }
    built.group.rotation.y = face;
    const names: Record<string, string> = { hatch: 'um carro', sedan: 'um sedã', suv: 'um SUV', taxi: 'um táxi', van: 'uma van', bus: 'um ônibus', truck: 'um caminhão', pickup: 'uma caminhonete', pickupWood: 'uma caminhonete', moto: 'uma moto', bike: 'um ciclista', tractor: 'um trator', cart: 'uma carroça', kombi: 'uma kombi', delivery: 'um caminhão de entrega', beetle: 'um fusca' };
    return this.add({
      kind: type, key, built, dist: safeDist, x, vd: v, hw: sp.hw, hd: sp.hd, h: sp.h, roof: sp.roof,
      wheelR: sp.wr, heavy: HEAVY_VEHICLES.has(type), reason: `Bateu em ${names[type] ?? 'um veículo'}!`, ud: { vehicle: true },
    });
  }

  private spawnCritter(type: string, dist: number, x: number, dir: number, trigger = 34) {
    const sp = CRIT[type] ?? CRIT.dog;
    const key = `c:${type}`;
    const built = this.acquire(key, () => V.buildCritter(type));
    const names: Record<string, string> = { capybara: 'uma capivara', tatu: 'um tatu', ema: 'uma ema', cow: 'uma vaca', horse: 'um cavalo', dog: 'um vira-lata', ox: 'um boi', surfer: 'um surfista' };
    built.group.rotation.y = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    return this.add({ kind: type, key, built, dist, x, hw: sp.hw, hd: sp.hd, h: sp.h, reason: `Atropelou ${names[type] ?? 'um animal'}!`, trigger, state: 'wait', ud: { dir, speed: sp.speed * (0.9 + this.rng() * 0.3), critter: true } });
  }

  private spawnDecor(kind: string, key: string, dist: number, build: () => THREE.Group, x = 0, rotY = 0, sx = 1) {
    const built = this.acquire(key, () => ({ group: build(), wheels: [], legs: [], parts: {} }));
    built.group.rotation.y = rotY;
    built.group.scale.x = sx;
    return this.add({ kind, key, built, dist, x, collide: false, solid: false, hw: 0, hd: 0, h: 0, ud: { decor: true } });
  }

  private spawnDynamicCityStream(start: number, len: number, count: number, sp: MapSpawn) {
    const r = this.rng;
    if (sp.vehicles.length === 0 || count <= 0) return;
    let lastLane = -1;
    for (let i = 0; i < count; i++) {
      const dv = start + 16 + ((i + 0.35) / count) * Math.max(18, len - 28) + (r() - 0.5) * 6;
      const blocked = this.blockedHighLanesAt(dv);
      const freeLanes = [0, 1, 2].filter((li) => !blocked[li]);
      if (freeLanes.length < 2) continue;
      let lane = freeLanes[Math.floor(r() * freeLanes.length)];
      if (lane === lastLane && freeLanes.length > 1) {
        lane = freeLanes.find((li) => li !== lastLane) ?? lane;
      }
      lastLane = lane;
      const row = wpick(r, sp.vehicles) as [string, number, number];
      const laneX = LANES[lane] + (r() - 0.5) * 0.22;
      const wantOncoming =
        row[0] !== 'bike' &&
        (lane === 0 ? r() < 0.72 : lane === 1 ? r() < 0.24 : false) &&
        this.canSpawnOncomingInLane(dv, laneX);
      if (!wantOncoming && this.hasOncomingAheadInLane(dv, laneX)) continue;
      const speed = wantOncoming
        ? -(6.8 + r() * 4.4)
        : Math.max(4.8, row[2] || 7.5) * (0.86 + r() * 0.32);
      this.spawnVehicle(row[0], dv, laneX, speed, undefined, wantOncoming ? Math.PI : 0);
    }
  }

  /* ------------------------ planejador de segmentos ------------------------ */
  private plan() {
    const r = this.rng, cfg = this.cfg, sp = SPAWN[cfg.id as BrasilMapId];
    const isAmazonia = cfg.id === 'amazonia';
    const isCityMap = shouldUseLowPolyCityVehicles(cfg.id);
    const start = this.nextSeg;
    const len = isAmazonia ? 64 + r() * 24 : 76 + r() * 34;
    this.nextSeg += len;
    const lvl = Math.min(1, this.D / 3600);

    // LENÇÓIS MARANHENSES: "Fim da Estrada" -> trecho aberto de montanhas de areia deslizáveis e lagoas cristalinas -> depois estrada volta!
    if (cfg.id === 'lencois') {
      const CYCLE = 340;
      const cycleIdx = Math.floor(start / CYCLE);
      const cycleBase = cycleIdx * CYCLE;
      const endRoadDist = cycleBase + 106;
      const returnRoadDist = cycleBase + 262;
      if (this.lencoisSignCycle < cycleIdx && start <= endRoadDist + 8 && start + len >= endRoadDist - 8) {
        this.lencoisSignCycle = cycleIdx;
        this.spawnLencoisRoadEndMarker(endRoadDist, false);
      }
      if (this.lencoisReturnCycle < cycleIdx && start <= returnRoadDist + 8 && start + len >= returnRoadDist - 8) {
        this.lencoisReturnCycle = cycleIdx;
        this.spawnLencoisRoadEndMarker(returnRoadDist, true);
      }
      const midPos = (((start + len * 0.5) % CYCLE) + CYCLE) % CYCLE;
      if (midPos >= 106 && midPos <= 264) {
        this.segIdx++;
        this.lastKind = 'lencois_dunes';
        this.spawnLencoisOpenDunesSegment(start, len);
        return;
      }
    }
    const kinds = ['obstacles', 'vehicles', 'environment', 'event', 'transition'];
    let kind = !isAmazonia && !isCityMap && this.segIdx < 1
      ? 'obstacles'
      : isCityMap && this.segIdx < 1
        ? 'vehicles'
        : kinds[(() => { const w = cfg.segWeights; let t = 0; w.forEach((x) => (t += x)); let k = r() * t; for (let i = 0; i < w.length; i++) { k -= w[i]; if (k <= 0) return i; } return 0; })()];
    if (kind === 'event' && !isAmazonia && (this.lastKind === 'event' || this.segIdx < 1)) kind = isCityMap ? 'vehicles' : 'obstacles';
    if (kind === 'vehicles' && sp.vehicles.length === 0) kind = 'obstacles';
    this.lastKind = kind; this.segIdx++;
    const spacing = isAmazonia
      ? Math.max(11.5, (this.lastSpeed || 18) * (0.88 - lvl * 0.22))
      : Math.max(15.5, (this.lastSpeed || 18) * (1.28 - lvl * 0.36));
    switch (kind) {
      case 'obstacles': {
        for (let d = start + (isAmazonia ? 6 : 10); d < start + len - 5; d += spacing) this.spawnRow(d, lvl);
        // Em cidades litorâneas/históricas (Floripa e Minas), mistura carros dinâmicos no fluxo mesmo em segmentos de obstáculos!
        if (isCityMap) {
          this.spawnDynamicCityStream(start, len, 2, sp);
        }
        break;
      }
      case 'vehicles': {
        const n = (isCityMap ? 3 : 2) + Math.floor(r() * 2 + lvl * 1.5);
        const lanesUsed: number[] = [];
        for (let i = 0; i < n; i++) {
          const d = start + 12 + (i / n) * (len - 22) + r() * 7;
          const row = wpick(r, sp.vehicles) as [string, number, number];
          let lane = Math.floor(r() * 3);
          if (lanesUsed.length && lanesUsed[lanesUsed.length - 1] === lane) lane = (lane + 1 + Math.floor(r() * 2)) % 3;
          lanesUsed.push(lane);
          const blocked = this.blockedHighLanesAt(d);
          if (blocked[0] && blocked[1] && blocked[2]) continue;
          if ((blocked[0] ? 1 : 0) + (blocked[1] ? 1 : 0) + (blocked[2] ? 1 : 0) >= 2 && !blocked[lane]) {
            // mantém pelo menos 1 faixa transponível sem parede de 3 veículos
            const occupied = [0, 1, 2].find((li) => blocked[li]);
            if (occupied !== undefined) lane = occupied;
          }
          const laneX = LANES[lane] + (r() - 0.5) * 0.25;
          let vd = row[2] || 0;
          let face = 0;
          if (isCityMap) {
            const parkedCurb = sp.parked && lane === 2 && row[0] !== 'bus' && r() < 0.22;
            const oncomingChance = lane === 0 ? 0.58 : lane === 1 ? 0.16 : 0.0;
            const oncoming =
              !parkedCurb &&
              row[0] !== 'bike' &&
              r() < oncomingChance &&
              this.canSpawnOncomingInLane(d, laneX);
            if (parkedCurb) {
              if (this.hasOncomingAheadInLane(d, laneX)) continue;
              vd = 0;
              face = 0;
            } else if (oncoming) {
              vd = -(6.8 + r() * 4.4);
              face = Math.PI;
            } else {
              if (this.hasOncomingAheadInLane(d, laneX)) {
                if (this.canSpawnOncomingInLane(d, laneX) && row[0] !== 'bike') {
                  vd = -(6.8 + r() * 4.4);
                  face = Math.PI;
                } else {
                  continue;
                }
              } else {
                vd = Math.max(4.5, row[2] || 7.5) * (0.85 + r() * 0.34);
                face = 0;
              }
            }
          } else {
            const parked = sp.parked && row[2] === 0;
            vd = parked ? 0 : row[2] || 0;
          }
          this.spawnVehicle(row[0], d, laneX, vd, undefined, face);
          if (r() < 0.3 + lvl * 0.3) { // empresta uma obstrução baixa em outra pista
            const d2 = d + 10 + r() * 5;
            if (!this.isForbiddenStaticZone(d2)) {
              const l2 = (lane + 1 + Math.floor(r() * 2)) % 3;
              const b2 = this.blockedHighLanesAt(d2);
              const sr = wpick(r, sp.statics) as [string, number];
              const isHighStatic = sr[0] === 'hay' || sr[0] === 'cactus' || sr[0] === 'termite_mound' || sr[0] === 'surf_rack';
              const highCount = (b2[0] ? 1 : 0) + (b2[1] ? 1 : 0) + (b2[2] ? 1 : 0);
              if (!isHighStatic || highCount < 2 || b2[l2]) {
                this.spawnStatic(sr[0], d2, LANES[l2]);
              }
            }
          }
        }
        break;
      }
      case 'environment': {
        if (r() < 0.72) { const cr = wpick(r, sp.critters) as [string, number]; this.spawnCritter(cr[0], start + 24 + r() * 24, (r() < 0.5 ? -1 : 1) * (8 + r() * 2), r() < 0.5 ? 1 : -1); }
        if (isAmazonia) {
          for (let d = start + 10; d < start + len - 6; d += spacing * 1.15) this.spawnRow(d, lvl * 0.75);
        } else if (isCityMap) {
          this.spawnRow(start + 24 + r() * 10, lvl * 0.45);
          this.spawnDynamicCityStream(start + 12, len - 12, 2, sp);
        } else if (r() < 0.75) {
          this.spawnRow(start + 26 + r() * 12, lvl * 0.5);
          this.spawnRow(start + 52 + r() * 12, lvl * 0.5);
        }
        break;
      }
      case 'transition': {
        if (cfg.id !== 'lencois' && cfg.id !== 'cerrado' || r() < 0.4) this.spawnDecor('arch', `arch:${cfg.id}`, start + 24, () => V.buildArch(cfg.id));
        if (isAmazonia) {
          for (let d = start + 10; d < start + len - 6; d += spacing * 1.15) this.spawnRow(d, lvl * 0.8);
        } else if (isCityMap) {
          this.spawnRow(start + 46, lvl * 0.55);
          this.spawnDynamicCityStream(start + 10, len - 10, 2, sp);
        } else {
          this.spawnRow(start + 46, lvl * 0.6);
        }
        break;
      }
      case 'event': {
        this.spawnEvent(sp.events[Math.floor(r() * sp.events.length)], start + (isAmazonia ? 18 : 30), lvl);
        if (isAmazonia) {
          this.spawnRow(start + 10, lvl * 0.65);
          this.spawnRow(start + len - 18, lvl * 0.65);
        }
        break;
      }
    }
    if (isAmazonia && kind !== 'event') {
      // Jacaré garantido em todo segmento amazônico para presença constante e emocionante!
      const gSide = this.segIdx % 2 === 0 ? 1 : -1;
      this.spawnGator(start + 18 + r() * Math.max(12, len - 32), gSide);
    } else if (cfg.id === 'pantanal' && kind !== 'event' && r() < 0.55) {
      this.spawnGator(start + 22 + r() * Math.max(14, len - 34), r() < 0.5 ? -1 : 1);
    }
    if (isAmazonia || cfg.id === 'pantanal' || cfg.id === 'floripa') {
      // Arara 3D (parrot2) pousada espaçada na beira da pista (sem poluir o percurso toda hora!) e lagarto 3D cruzando a trilha
      if (this.segIdx - this.lastParrotPerchSeg >= 3 && r() < (isAmazonia ? 0.28 : 0.16)) {
        this.spawnParrotPerchActor(start + 18 + r() * 24, r() < 0.5 ? -1 : 1);
        this.lastParrotPerchSeg = this.segIdx;
      }
      if ((isAmazonia || cfg.id === 'pantanal') && r() < (isAmazonia ? 0.72 : 0.45)) {
        this.spawnLizardActor(start + 28 + r() * 26, r() < 0.5 ? -1 : 1);
      }
    }
    if (cfg.id === 'sertao' || cfg.id === 'cerrado') {
      if (r() < 0.52) {
        this.spawnLizardActor(start + 26 + r() * 28, r() < 0.5 ? -1 : 1);
      }
    }
    if (cfg.id === 'sertao') {
      // Abutres 3D espaçados (céu limpo, sem poluição visual): pousados ocasionalmente em postes/pedras ou na pista
      if (r() < 0.45) {
        const side = r() < 0.5 ? -1 : 1;
        const onPole = r() < 0.55;
        this.spawnBuzzardActor(
          start + 14 + r() * 24,
          onPole ? side * 8.4 : side * (11.5 + r() * 5.0),
          onPole ? 7.42 : 1.05 + r() * 0.55,
          onPole ? 'pole' : 'rock',
        );
      }
      if (r() < 0.28) {
        this.spawnBuzzardActor(start + 40 + r() * 26, LANES[Math.floor(r() * 3)], 0.02, 'road');
      }
    }
  }
  private lastSpeed = 18;

  private isForbiddenStaticZone(dist: number): boolean {
    for (let i = 0; i < this.hz.length; i++) {
      const h = this.hz[i];
      if (h.ud.intersection && Math.abs(h.dist - dist) < 12.5) return true;
      if (h.ud.lagoon && Math.abs(h.dist - dist) < 6.8) return true;
    }
    return false;
  }

  private blockedHighLanesAt(dist: number): [boolean, boolean, boolean] {
    const blocked: [boolean, boolean, boolean] = [false, false, false];
    for (let i = 0; i < this.hz.length; i++) {
      const h = this.hz[i];
      if (!h.collide || !h.solid || h.kbActive || h.h < 1.25) continue;
      if (Math.abs(h.dist - dist) > h.hd + 5.2) continue;
      for (let li = 0; li < 3; li++) {
        if (Math.abs(h.x - LANES[li]) < h.hw + 0.95) blocked[li] = true;
      }
    }
    return blocked;
  }

  private spawnRow(dist: number, lvl: number) {
    if (this.isForbiddenStaticZone(dist)) return;
    const r = this.rng, sp = SPAWN[this.cfg.id as BrasilMapId];
    const lanes = [0, 1, 2].sort(() => r() - 0.5);
    const n = this.cfg.id === 'amazonia'
      ? (r() < 0.56 + lvl * 0.24 ? 2 : 1)
      : (r() < 0.24 + lvl * 0.45 ? 2 : 1);
    const blocked = this.blockedHighLanesAt(dist);
    let logSpawned = false;
    for (let i = 0; i < n; i++) {
      const lane = lanes[i];
      const rowDist = dist + i * 2.5;
      if (this.isForbiddenStaticZone(rowDist)) continue;
      const pickRow = r() < 0.22 && sp.critters.length ? 'crit' : 'static';
      if (pickRow === 'crit') {
        const cr = wpick(r, sp.critters) as [string, number];
        this.spawnCritter(cr[0], dist + i * 4, (r() < 0.5 ? -1 : 1) * 9.5, 0, 30);
        const c = this.hz[this.hz.length - 1]; c.ud.dir = c.x < 0 ? 1 : -1; c.built.group.rotation.y = c.ud.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
        continue;
      }
      let st = wpick(r, sp.statics) as [string, number];
      // nunca bloqueia todas as 3 faixas com obstáculos altos/impuláveis nem sobrepõe dois troncos largos
      const highCount = (blocked[0] ? 1 : 0) + (blocked[1] ? 1 : 0) + (blocked[2] ? 1 : 0);
      const isHighStatic = st[0] === 'hay' || st[0] === 'cactus' || st[0] === 'termite_mound' || st[0] === 'surf_rack';
      if (isHighStatic && !blocked[lane] && highCount >= 2) {
        const lowChoices = sp.statics.filter((row) => row[0] !== 'hay' && row[0] !== 'cactus' && row[0] !== 'termite_mound' && row[0] !== 'surf_rack');
        if (!lowChoices.length) continue;
        st = wpick(r, lowChoices) as [string, number];
      }
      const isWideLog = st[0] === 'log' || st[0] === 'dry_log' || st[0] === 'marsh_log' || st[0] === 'driftwood' || st[0] === 'fence_log';
      if (isWideLog && logSpawned) {
        const alt = sp.statics.filter((row) => row[0] !== st[0]);
        if (alt.length) st = wpick(r, alt) as [string, number];
      }
      let x = LANES[lane] + (r() - 0.5) * 0.35;
      if (st[0] === 'log' || st[0] === 'dry_log' || st[0] === 'marsh_log' || st[0] === 'driftwood' || st[0] === 'fence_log') {
        logSpawned = true;
        x = LANES[lane];
      } else if (st[0] === 'branch' || st[0] === 'root') {
        x = LANES[lane] + (r() - 0.5) * 0.25;
      }
      const created = this.spawnStatic(st[0], rowDist, x);
      if (created.solid && created.h >= 1.25) blocked[lane] = true;
    }
  }

  private spawnEvent(tag: string, dist: number, lvl: number) {
    const r = this.rng, cfg = this.cfg, sp = SPAWN[cfg.id as BrasilMapId];
    if (tag === 'gator') {
      const s1 = r() < 0.5 ? -1 : 1;
      this.spawnGator(dist + r() * 14, s1);
      if (cfg.id === 'amazonia' || r() < 0.55 + lvl * 0.3) {
        this.spawnGator(dist + 34 + r() * 14, -s1);
      }
    } else if (tag === 'buzzard_road') {
      const nB = 1 + (r() < 0.65 ? 1 : 0);
      for (let bi = 0; bi < nB; bi++) {
        this.spawnBuzzardActor(dist + bi * 5.5, LANES[(bi + Math.floor(r() * 3)) % 3], 0.02, 'road');
      }
      this.spawnRow(dist + 22, lvl);
    } else if (tag === 'intersection') this.spawnIntersection(dist + r() * 18);
    else if (tag.startsWith('herd:')) {
      const t = tag.slice(5); const n = 3 + Math.floor(r() * 3 + lvl * 2); const dir = r() < 0.5 ? 1 : -1;
      for (let i = 0; i < n; i++) this.spawnCritter(t, dist + i * (4.6 + r() * 2.2), -dir * (9 + r() * 3), dir, 44 + i * 2);
      if (r() < 0.5) this.spawnRow(dist + n * 6 + 14, lvl);
    } else if (tag === 'convoy') {
      const a = wpick(r, sp.vehicles.filter((v) => v[2] > 0)) as [string, number, number];
      const b = wpick(r, sp.vehicles.filter((v) => v[2] > 0)) as [string, number, number];
      const l = Math.floor(r() * 3); const l2 = (l + 1 + Math.floor(r() * 2)) % 3;
      this.spawnVehicle(a[0], dist, LANES[l], Math.min(a[2], 7));
      this.spawnVehicle(b[0], dist + 3, LANES[l2], Math.min(b[2], 7));
      this.spawnRow(dist + 28, lvl);
    } else if (tag === 'lagoon') {
      this.clearStaticsInRange(dist, 6.8);
      const col = cfg.id === 'lencois' ? 0x39c6d8 : cfg.id === 'cerrado' ? 0x6a4a2a : 0x4aa0c0;
      this.spawnDecor('lagoon', `lagoon:${cfg.id}`, dist, () => {
        const g = new THREE.Group();
        const m = new THREE.Mesh(new THREE.PlaneGeometry(11.4, 9, 1, 1), new THREE.MeshStandardMaterial({ color: col, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.82 }));
        applyWorldCurvatureToMaterial(m.material as THREE.Material);
        m.rotation.x = -Math.PI / 2; m.position.y = 0.04; g.add(m); return g;
      }).ud.lagoon = true;
      this.hz[this.hz.length - 1].hd = 4.5; this.hz[this.hz.length - 1].ud.splashZone = true;
      this.spawnRow(dist + 22, lvl);
    } else { // bridge
      this.spawnDecor('bridge', `bridge:${cfg.id}`, dist, () => V.buildArch(cfg.id === 'pantanal' || cfg.id === 'floripa' ? cfg.id : 'minas'));
      this.spawnRow(dist + 24, lvl);
    }
  }

  /* ------------------------ LENÇÓIS: FIM DA ESTRADA -> MONTANHAS DE AREIA & ÁGUAS CRISTALINAS ------------------------ */
  private spawnLencoisRoadEndMarker(dist: number, isReturn: boolean) {
    const key = isReturn ? 'lencois:return_road' : 'lencois:end_road';
    this.spawnDecor(key, key, dist, () => {
      const g = new THREE.Group();
      const grad = getBrasilToonGradientMap();
      const woodMat = new THREE.MeshToonMaterial({ color: 0x7c5432, gradientMap: grad });
      const signMat = new THREE.MeshToonMaterial({ color: isReturn ? 0x16a34a : 0xf59e0b, gradientMap: grad });
      const stripeMat = new THREE.MeshToonMaterial({ color: 0x1f2937, gradientMap: grad });
      const sandMat = new THREE.MeshToonMaterial({ color: 0xfaf3df, gradientMap: grad });
      applyWorldCurvatureToMaterial(woodMat);
      applyWorldCurvatureToMaterial(signMat);
      applyWorldCurvatureToMaterial(stripeMat);
      applyWorldCurvatureToMaterial(sandMat);
      // Estacas de madeira e placa lateral marcando o fim/retorno da estrada de areia
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 2.3, 6), woodMat);
        post.position.set(side * 6.3, 1.15, 0);
        attachBrasilCartoonHull(post, true, 'prop');
        g.add(post);
        const board = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 0.14), signMat);
        board.position.set(side * 6.3, 2.05, 0);
        board.rotation.y = side * -0.25;
        attachBrasilCartoonHull(board, true, 'prop');
        g.add(board);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.18), stripeMat);
        bar.position.set(side * 6.3, 2.05, 0);
        bar.rotation.y = side * -0.25;
        g.add(bar);
        // Monte de areia cobrindo a beira da estrada
        const mound = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 8), sandMat);
        mound.scale.set(1.4, 0.34, 1.8);
        mound.position.set(side * 6.8, 0.25, 0.8);
        g.add(mound);
      }
      // Faixa de transição de areia fofa atravessando a pista
      const drift = new THREE.Mesh(new THREE.PlaneGeometry(13.5, 8.5, 6, 4), sandMat);
      drift.rotation.x = -Math.PI / 2;
      drift.position.set(0, 0.035, isReturn ? -1.5 : 1.5);
      g.add(drift);
      return g;
    });
  }

  private spawnLencoisOpenDunesSegment(start: number, len: number) {
    const r = this.rng;
    const grad = getBrasilToonGradientMap();
    // Alterna grandes ladeiras de montanhas de areia deslizáveis com vales de águas cristalinas turquesa!
    let cursor = start + 8;
    let stepIdx = 0;
    while (cursor < start + len - 10) {
      if (stepIdx % 2 === 0) {
        // Montanha/ladeira de areia branca atravessando toda a largura (desliza e levanta poeira!)
        const crestH = 0.82 + r() * 0.48;
        const crestLen = 13.5 + r() * 4.5;
        const built = this.acquire('lencois:dune_crest', () => {
          const g = new THREE.Group();
          const sandTop = new THREE.MeshToonMaterial({ color: 0xfff9ea, gradientMap: grad });
          const sandSide = new THREE.MeshToonMaterial({ color: 0xf0e4c6, gradientMap: grad });
          applyWorldCurvatureToMaterial(sandTop);
          applyWorldCurvatureToMaterial(sandSide);
          // Rampa/crista de areia suave atravessando a pista inteira
          const geo = new THREE.CylinderGeometry(0.95, 1.0, 14.5, 16, 1, false, 0, Math.PI);
          geo.rotateZ(Math.PI / 2);
          geo.scale(1.0, 0.85, 6.2);
          const ridge = new THREE.Mesh(geo, sandTop);
          ridge.position.set(0, -0.05, 0);
          ridge.receiveShadow = true;
          g.add(ridge);
          // Montanhas de areia altas emoldurando a ladeira nas duas laterais!
          for (const side of [-1, 1]) {
            const peak = new THREE.Mesh(new THREE.ConeGeometry(8.5, 5.4, 9), sandSide);
            peak.scale.set(1.25, 1.0, 1.6);
            peak.position.set(side * 12.8, 2.35, -1.2);
            g.add(peak);
          }
          return { group: g, wheels: [], legs: [], parts: {} };
        });
        built.group.scale.set(1, crestH, crestLen / 13.5);
        this.add({
          kind: 'dune_crest',
          key: 'lencois:dune_crest',
          built,
          dist: cursor,
          x: 0,
          hw: 6.2,
          hd: crestLen * 0.42,
          h: 0.65,
          solid: false,
          collide: true,
          ud: { walk: true },
        });
        cursor += crestLen + 9.5;
      } else {
        // Lagoa de águas cristalinas azul-turquesa no vale entre as montanhas de areia (dá pra cair e atravessar!)
        const lagoonLen = 13.0 + r() * 5.0;
        const built = this.acquire('lencois:crystal_lagoon', () => {
          const g = new THREE.Group();
          const waterMat = new THREE.MeshStandardMaterial({
            color: 0x18d4e8,
            emissive: 0x065f73,
            emissiveIntensity: 0.25,
            roughness: 0.06,
            metalness: 0.35,
            transparent: true,
            opacity: 0.84,
          });
          const foamMat = new THREE.MeshBasicMaterial({
            color: 0xdff9ff,
            transparent: true,
            opacity: 0.55,
            depthWrite: false,
          });
          applyWorldCurvatureToMaterial(waterMat);
          applyWorldCurvatureToMaterial(foamMat);
          const pool = new THREE.Mesh(new THREE.PlaneGeometry(18.5, 14.0, 4, 4), waterMat);
          pool.rotation.x = -Math.PI / 2;
          pool.position.set(0, 0.045, 0);
          g.add(pool);
          // Borda clara de areia molhada + espuma cristalina
          const rim = new THREE.Mesh(new THREE.RingGeometry(6.4, 7.6, 20), foamMat);
          rim.rotation.x = -Math.PI / 2;
          rim.scale.set(1.35, 0.92, 1);
          rim.position.set(0, 0.052, 0);
          g.add(rim);
          return { group: g, wheels: [], legs: [], parts: {} };
        });
        built.group.scale.set(1, 1, lagoonLen / 14.0);
        const h = this.add({
          kind: 'crystal_lagoon',
          key: 'lencois:crystal_lagoon',
          built,
          dist: cursor,
          x: 0,
          hw: 7.5,
          hd: lagoonLen * 0.46,
          h: 0.1,
          solid: false,
          collide: true,
          ud: { walk: true, lagoon: true, crystalWater: true },
        });
        void h;
        cursor += lagoonLen + 8.5;
      }
      stepIdx++;
    }
  }

  /* ------------------------ EVENTO: ABUTRE 3D NO SERTÃO ------------------------ */
  private setAnimalMotion(group: THREE.Group, species: 'buzzard' | 'lizard', moving: boolean) {
    group.userData.moving = moving;
    const anim = group.userData.anim3d as AnimatedAnimalInstance | undefined;
    if (!anim) return;
    if (species === 'lizard') {
      if (moving) anim.playClip('walk', { timeScale: 1.75, fade: 0.1 });
      else anim.playClip('idle', { timeScale: 1 });
    } else if (moving) {
      anim.playClip('flyloop', { timeScale: 1.38, fade: 0.14 }) || anim.playClip('slowfly') || anim.playClip('soaring');
    } else {
      anim.playClip('slowloop') || anim.playClip('slowtoland') || anim.playClip('soaring');
    }
  }

  private spawnBuzzardActor(dist: number, x: number, baseY: number, spot: 'road' | 'pole' | 'rock') {
    const key = `buzzard:${spot}`;
    const built = this.acquire(key, () => this.buildBuzzardPlaceholderAndUpgrade(spot));
    this.setAnimalMotion(built.group, 'buzzard', false);
    const sideDir = x >= 0 ? 1 : -1;
    built.group.rotation.set(0, spot === 'road' ? (this.rng() - 0.5) * 1.4 : (sideDir > 0 ? -Math.PI * 0.45 : Math.PI * 0.45), 0);
    return this.add({
      kind: 'buzzard_actor',
      key,
      built,
      dist,
      x,
      hw: 0.7,
      hd: 0.7,
      h: 1.0,
      solid: false,
      collide: false,
      state: 'perched',
      ud: {
        buzzard: true,
        spot,
        baseY,
        curY: baseY,
        flyVx: (spot === 'road' ? (this.rng() < 0.5 ? -1 : 1) : -sideDir) * (4.5 + this.rng() * 3.5),
        flyVy: 5.2 + this.rng() * 2.4,
        flyVz: 6.0 + this.rng() * 3.0,
        triggerZ: spot === 'road' ? -(30 + this.rng() * 10) : -(22 + this.rng() * 10),
        takeoffT: 0,
      },
    });
  }

  private buildBuzzardPlaceholderAndUpgrade(spot: 'road' | 'pole' | 'rock'): V.Built {
    const g = new THREE.Group();
    const fallback = new THREE.Group();
    const grad = getBrasilToonGradientMap();
    const mat = new THREE.MeshToonMaterial({ color: 0x3b2c26, gradientMap: grad });
    applyWorldCurvatureToMaterial(mat);
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), mat);
    body.scale.set(0.85, 0.9, 1.35);
    body.position.y = 0.42;
    attachBrasilCartoonHull(body, true, 'prop');
    fallback.add(body);
    g.add(fallback);

    const holder: V.Built = { group: g, wheels: [], legs: [], parts: { fallback } };
    void createAnimatedAnimal('buzzard', { curved: true, scale: spot === 'road' ? 0.92 : 0.85 }).then((anim) => {
      if (!anim || this.disposed) {
        anim?.dispose();
        return;
      }
      this.activeAnimals3d.push(anim);
      fallback.visible = false;
      g.add(anim.root);
      holder.parts.anim3d = anim.root;
      (g.userData as any).anim3d = anim;
      this.setAnimalMotion(g, 'buzzard', !!g.userData.moving);
    });
    return holder;
  }

  private updateBuzzardActor(h: Hz, dt: number, z: number) {
    const u = h.ud;
    const anim = (h.built.group.userData as any).anim3d as AnimatedAnimalInstance | undefined;
    if (anim) anim.update(dt);

    if (h.state === 'perched') {
      h.built.group.position.set(h.x, u.baseY + Math.sin(h.t * 3.2 + h.id) * 0.025, z);
      // Encara a pista/jogador com naturalidade enquanto pousado
      const lookYaw = u.spot === 'road' ? (h.id % 2 === 0 ? 0.35 : -0.35) : (h.x > 0 ? Math.PI * 0.42 : -Math.PI * 0.42);
      h.built.group.rotation.set(0, lookYaw, 0);
      // Quando o jogador chega perto (sempre na rua, 65% nos postes/pedras), o abutre abre as asas e levanta voo!
      if (z > u.triggerZ && (u.spot === 'road' || (h.id % 3 !== 0))) {
        h.state = 'takeoff';
        u.takeoffT = 0;
        this.setAnimalMotion(h.built.group, 'buzzard', true);
      }
    } else if (h.state === 'takeoff') {
      u.takeoffT += dt;
      h.x += u.flyVx * dt;
      u.curY += u.flyVy * dt;
      h.dist += u.flyVz * dt;
      const newZ = this.D - h.dist;
      h.built.group.position.set(h.x, u.curY, newZ);
      // Velocidade no mundo = (flyVx, flyVy, -flyVz): frente -Z alinha com Math.atan2(-vx, -vz) = Math.atan2(-flyVx, flyVz)
      const horizSpd = Math.max(0.1, Math.hypot(u.flyVx, u.flyVz));
      h.built.group.rotation.y = Math.atan2(-u.flyVx, u.flyVz);
      h.built.group.rotation.x = THREE.MathUtils.clamp(Math.atan2(u.flyVy, horizSpd) * 0.65, -0.35, 0.42);
      h.built.group.rotation.z = THREE.MathUtils.clamp(-u.flyVx * 0.045, -0.38, 0.38);
      if (u.curY > 28 || u.takeoffT > 5.0) h.state = 'gone';
    }
  }

  /* ------------------------ ATORES 3D: LAGARTO NA TRILHA & ARARA POUSADA ------------------------ */
  private spawnLizardActor(dist: number, side: number) {
    const key = 'lizard_actor';
    const built = this.acquire(key, () => this.buildLizardActorMesh());
    this.setAnimalMotion(built.group, 'lizard', false);
    const dir = -side; // sai da lateral e atravessa para o mato oposto
    const sx = side * (6.2 + this.rng() * 1.1);
    built.group.rotation.set(0, dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
    this.add({
      kind: 'lizard_actor',
      key,
      built,
      dist,
      x: sx,
      hw: 0.5,
      hd: 0.5,
      h: 0.4,
      solid: false,
      collide: false,
      state: 'idle',
      ud: {
        dir,
        speed: 4.8 + this.rng() * 2.4,
        triggerZ: -(34 + this.rng() * 12),
        runT: 0,
      },
    });
  }

  private buildLizardActorMesh(): V.Built {
    const g = new THREE.Group();
    const holder: V.Built = { group: g, wheels: [], legs: [], parts: {} };
    void createAnimatedAnimal('lizard', { curved: true, scale: 1.55 }).then((anim) => {
      if (!anim || this.disposed) {
        anim?.dispose();
        return;
      }
      this.activeAnimals3d.push(anim);
      g.add(anim.root);
      (g.userData as any).anim3d = anim;
      this.setAnimalMotion(g, 'lizard', !!g.userData.moving);
    });
    return holder;
  }

  private updateLizardActor(h: Hz, dt: number, z: number) {
    const u = h.ud;
    const anim = (h.built.group.userData as any).anim3d as AnimatedAnimalInstance | undefined;
    if (anim) anim.update(dt);
    if (h.state === 'idle') {
      h.built.group.position.set(h.x, 0.02, z);
      h.built.group.rotation.set(0, u.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
      if (z > u.triggerZ) {
        h.state = 'run';
        u.runT = 0;
        this.setAnimalMotion(h.built.group, 'lizard', true);
      }
    } else if (h.state === 'run') {
      u.runT += dt;
      h.x += u.dir * u.speed * dt;
      h.built.group.position.set(h.x, 0.02 + Math.abs(Math.sin(u.runT * 14)) * 0.04, z);
      h.built.group.rotation.set(0, u.dir > 0 ? -Math.PI / 2 : Math.PI / 2, Math.sin(u.runT * 14) * 0.06);
      if (Math.abs(h.x) > 10.5 || u.runT > 4.2) h.state = 'gone';
    }
  }

  private spawnParrotPerchActor(dist: number, side: number) {
    const key = 'parrot_perch';
    const built = this.acquire(key, () => this.buildParrotPerchMesh());
    const x = side * (6.6 + this.rng() * 1.4);
    const y = 2.4 + this.rng() * 2.2;
    built.group.rotation.set(0, side > 0 ? Math.PI * 0.42 : -Math.PI * 0.42, 0);
    this.add({
      kind: 'parrot_perch',
      key,
      built,
      dist,
      x,
      hw: 0.4,
      hd: 0.4,
      h: 0.6,
      solid: false,
      collide: false,
      state: 'perched',
      ud: { baseY: y, side },
    });
  }

  private buildParrotPerchMesh(): V.Built {
    const g = new THREE.Group();
    const grad = getBrasilToonGradientMap();
    const branchMat = new THREE.MeshToonMaterial({ color: 0x5c3c22, gradientMap: grad });
    applyWorldCurvatureToMaterial(branchMat);
    const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 1.35, 7), branchMat);
    branch.rotation.z = Math.PI / 2;
    branch.position.set(0, -0.08, 0);
    attachBrasilCartoonHull(branch, true, 'prop');
    g.add(branch);
    const holder: V.Built = { group: g, wheels: [], legs: [], parts: { branch } };
    void createAnimatedAnimal('parrot2', { curved: true, scale: 1.08 }).then((anim) => {
      if (!anim || this.disposed) {
        anim?.dispose();
        return;
      }
      this.activeAnimals3d.push(anim);
      anim.playClip('idleclean', { timeScale: 1.05 }) || anim.playClip('idle');
      anim.root.position.set(0, 0.02, 0);
      g.add(anim.root);
      (g.userData as any).anim3d = anim;
    });
    return holder;
  }

  private updateParrotPerchActor(h: Hz, dt: number, z: number) {
    const anim = (h.built.group.userData as any).anim3d as AnimatedAnimalInstance | undefined;
    if (anim) anim.update(dt);
    h.built.group.position.set(h.x, h.ud.baseY + Math.sin(h.t * 2.5 + h.id) * 0.04, z);
  }

  /* ------------------------ EVENTO: JACARÉ ------------------------ */
  private spawnGator(dist: number, side: number) {
    const r = this.rng;
    const sx = side * (6.2 + r() * 0.65);
    const key = 'gator';
    const built = this.acquire(key, () => this.buildGatorWith3DModel());
    built.group.rotation.set(0, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
    built.group.scale.setScalar(1);
    if (built.parts.warnBadge) built.parts.warnBadge.visible = false;
    if (built.parts.attackLine) built.parts.attackLine.visible = false;
    this.add({
      kind: 'gator', key, built, dist, x: sx, hw: 1.05, hd: 1.25, h: 1.15, solid: true, collide: true, state: 'hidden',
      reason: 'Mordida de jacaré!',
      ud: {
        side,
        startX: sx,
        alertZ: -(54 + r() * 8),
        t: 0,
        at: 0,
        tt: 0,
        lt: 0,
        rt: 0,
        ct: 0,
        target: 0,
        startReach: 1.9,
        reach: 0,
        curReach: 0,
        rreach: 0,
        dodgeDone: false,
        snapped: false,
        telegraphHissed: false,
        hitCompanion: false,
        secondLungeDone: false,
        rearmForPlayer: false,
        bounced: false,
        squishTimer: 0,
        hitRecoil: 0,
        lungeRole: 'player' as 'player' | 'companion',
        warnBlink: 0,
      },
    });
  }

  private buildGatorWith3DModel(): V.Built {
    const built = buildGator();
    void createAnimatedAnimal('alligator', { curved: true, scale: 1.14 }).then((anim) => {
      if (!anim || this.disposed) {
        anim?.dispose();
        return;
      }
      this.activeAnimals3d.push(anim);
      // Substitui o corpo procedural pelo jacaré 3D real da pasta com contorno preto cartoon e mandíbula articulada!
      if (built.parts.body) built.parts.body.visible = false;
      if (built.parts.head) built.parts.head.visible = false;
      // Jacaré-açu do Blender: mandíbula com presas própria (sem efeitos de boca extras)
      anim.root.position.set(0, 0.04, 0.55);
      built.group.add(anim.root);
      (built.group.userData as any).gatorAnim3d = anim;
    });
    return built;
  }
  private updateGator(
    h: Hz,
    dt: number,
    z: number,
    ps: BrasilPlayer,
    canHit: boolean,
    travelSpeed: number,
    companion?: BrasilCompanionActor | null,
  ) {
    const u = h.ud, p = h.built.parts, side = u.side as number;
    const grp = h.built.group;
    u.t += dt;
    if (u.squishTimer > 0) u.squishTimer = Math.max(0, u.squishTimer - dt);
    if (u.hitRecoil > 0) u.hitRecoil = Math.max(0, u.hitRecoil - dt * 2.8);

    const jaw = p.jaw, head = p.head, eyeL = p.eyeL, eyeR = p.eyeR, body = p.body;
    const waterY = 0.02;
    let y = waterY, jawOpen = 0.14 + Math.sin(u.t * 3.2) * 0.05, headPitch = 0, reach = u.curReach ?? 0;
    const toward = -side; // direção x em direção à pista
    const spd = Math.max(0, travelSpeed);
    const LUNGE_STRIKE_T = 0.27;
    // Cálculo preditivo: dispara o bote para a bocarra chegar exatamente quando o alvo cruzar a linha de ataque (z ≈ targetZ)!
    const triggerLead = spd * Math.max(0, LUNGE_STRIKE_T - dt * 0.5);
    const telegraphLead = triggerLead + THREE.MathUtils.clamp(spd * 0.44, 5.2, 12.5);

    // Escolhe dinamicamente o alvo prioritário na linha de ataque:
    // - Modo Caramelo: Motoboy IA corre à frente (z < 0), então o jacaré pode atacá-lo primeiro e depois rearmar para o Caramelo!
    // - Modo Motoboy: Motoboy (z = 0) cruza primeiro e o Caramelo IA (z > 0) passa logo atrás — ambos são atacados!
    const compActive = !!(companion && companion.active);
    let focusX = ps.x;
    let focusZ = 0;
    let focusRole: 'player' | 'companion' = 'player';
    if (compActive && companion!.role === 'moto' && !u.hitCompanion && !u.rearmForPlayer && z < companion!.z + 1.4) {
      focusX = companion!.x;
      focusZ = companion!.z;
      focusRole = 'companion';
    } else if (!h.hit && z < 1.8) {
      focusX = ps.x;
      focusZ = 0;
      focusRole = 'player';
    } else if (compActive && companion!.role === 'caramelo' && !u.hitCompanion && z < companion!.z + 1.8) {
      focusX = companion!.x;
      focusZ = companion!.z;
      focusRole = 'companion';
    }
    const relZ = focusZ - z; // distância do alvo até a linha de ataque do jacaré (>0 = aproximando)

    // olhos acompanham o alvo ativo
    const track = Math.atan2((focusX - grp.position.x) * toward, Math.max(2, relZ + 4));
    for (const e of [eyeL, eyeR]) if (e) { e.rotation.y = track * 0.7 + Math.sin(u.t * 3.1) * 0.12; e.rotation.x = Math.sin(u.t * 2.3) * 0.1; }

    if (h.state === 'hidden') {
      reach = 0;
      y = waterY + Math.sin(u.t * 2.2) * 0.02;
      if (relZ <= Math.abs(u.alertZ)) {
        h.state = 'alert';
        u.at = 0;
        this.events.push({ type: 'sfx', name: 'gator_hiss', pan: side, gain: 0.78 });
      }
    }
    if (h.state === 'alert') {
      u.at += dt;
      const k = Math.min(1, u.at / 0.65);
      const easeOut = 1 - Math.pow(1 - k, 2);
      // Avança até a beira da estrada e abre a bocarra como aviso inicial
      reach = THREE.MathUtils.lerp(u.rearmForPlayer ? Math.min(u.curReach, 2.2) : 0, 1.95, easeOut);
      y = THREE.MathUtils.lerp(waterY, 0.16, easeOut);
      jawOpen = 0.28 + Math.min(1, u.at / 0.50) * 0.62 + Math.sin(u.at * 8.5) * 0.05;
      headPitch = -0.10 * easeOut;
      if (relZ <= triggerLead && relZ >= -1.35) {
        h.state = 'lunge';
        u.lt = 0;
        u.startReach = reach;
        u.target = THREE.MathUtils.clamp(focusX, -4.45, 4.45);
        u.lungeRole = focusRole;
        u.snapped = false;
      } else if (relZ <= telegraphLead && relZ > triggerLead) {
        h.state = 'telegraph';
        u.tt = 0;
        if (!u.telegraphHissed) {
          u.telegraphHissed = true;
          this.events.push({ type: 'sfx', name: 'gator_hiss', pan: side, gain: 1.0 });
        }
      }
    }
    if (h.state === 'telegraph') {
      u.tt += dt;
      // Tensiona o corpo recuando levemente (mola armada) + tremor de alerta + bocarra escancarada!
      const tension = Math.min(1, u.tt / 0.25);
      reach = 1.95 - tension * 0.28 + Math.sin(u.tt * 42) * 0.04;
      y = 0.18 + Math.abs(Math.sin(u.tt * 16)) * 0.04;
      jawOpen = 0.96 + Math.sin(u.tt * 18) * 0.08;
      headPitch = -0.14;
      if (relZ <= triggerLead && relZ >= -1.35) {
        h.state = 'lunge';
        u.lt = 0;
        u.startReach = reach;
        u.target = THREE.MathUtils.clamp(focusX, -4.45, 4.45);
        u.lungeRole = focusRole;
        u.snapped = false;
      } else if (relZ < -1.8) {
        h.state = 'retreat';
        u.rt = 0;
        u.rreach = reach;
      }
    }
    if (h.state === 'lunge') {
      u.lt += dt;
      const k = Math.min(1, u.lt / LUNGE_STRIKE_T);
      const e = 1 - Math.pow(1 - k, 3);
      const distToTarget = Math.abs(u.startX - u.target);
      const maxReach = Math.min(10.8, distToTarget + 0.52);
      reach = THREE.MathUtils.lerp(u.startReach, maxReach, e);
      y = THREE.MathUtils.lerp(0.16, 0.34, Math.sin(k * Math.PI));
      jawOpen = u.lt < 0.24 ? 1.08 : Math.max(0.02, 1.08 - (u.lt - 0.24) * 9.5);
      headPitch = 0.07;
      const headX = u.startX + toward * reach;

      // 1) Mordida no JOGADOR (Motoboy no modo moto ou Caramelo no modo caramelo)
      if (
        canHit &&
        ps.invulnerableTimer <= 0 &&
        !h.hit &&
        Math.abs(z) < 1.75 &&
        Math.abs(ps.x - headX) < 1.24 &&
        ps.y < 1.12 &&
        u.lt > 0.04 &&
        u.lt < 0.52
      ) {
        h.hit = true;
        h.state = 'carry';
        u.ct = 0;
        ps.invulnerableTimer = Math.max(ps.invulnerableTimer, 1.5);
        let pushSign = ps.x >= headX ? 1 : -1;
        if (Math.abs(headX + pushSign * 1.9) > 4.65) pushSign = -pushSign;
        const pushX = THREE.MathUtils.clamp(headX + pushSign * 1.9, -4.65, 4.65);
        this.events.push({
          type: 'hit',
          reason: 'Mordida de jacaré!',
          dmg: 2,
          fatal: false,
          kind: 'gator',
          isVehicle: false,
          obstacleX: headX,
          halfWidth: 1.15,
          pushX,
          bounceVy: 5.2,
        });
        this.events.push({ type: 'knock', x: headX, y: 0.72, z, color: 0xef4444 });
        this.events.push({ type: 'trauma', amount: 1.1 });
      }

      // 2) Mordida no COMPANION (Caramelo IA perseguindo no modo moto OU Motoboy IA no modo caramelo!)
      if (
        compActive &&
        !u.hitCompanion &&
        u.lt > 0.04 &&
        u.lt < 0.52 &&
        Math.abs(z - companion!.z) < 1.75 &&
        Math.abs(companion!.x - headX) < 1.38 &&
        companion!.y < 1.18
      ) {
        u.hitCompanion = true;
        u.hitRecoil = 0.6;
        this.events.push({
          type: 'gator_hit_companion',
          role: companion!.role,
          x: companion!.x,
          z: companion!.z,
          gatorX: headX,
          side,
          dmg: 2,
        });
        this.events.push({ type: 'knock', x: companion!.x, y: 0.78, z: companion!.z, color: 0xfde047 });
        if (!u.snapped) {
          u.snapped = true;
          this.events.push({ type: 'sfx', name: 'gator_snap', pan: side, gain: 1.15 });
        }
        if (companion!.role === 'moto' && !h.hit && z < -2.2) {
          // Modo Caramelo: mordeu o Motoboy IA na frente e já rearma rápido para atacar o Caramelo jogador logo atrás!
          h.state = 'alert';
          u.rearmForPlayer = true;
          u.at = 0.22;
          u.telegraphHissed = false;
          u.snapped = false;
          u.curReach = reach;
        } else if (h.state === 'lunge') {
          h.state = 'carry';
          u.ct = 0;
        }
      }

      if (!u.snapped && (h.hit || u.lt >= 0.26)) {
        u.snapped = true;
        this.events.push({ type: 'sfx', name: 'gator_snap', pan: side, gain: h.hit ? 1.2 : 1.0 });
      }

      if (h.state === 'lunge' && u.lt > 0.56) {
        if (!u.dodgeDone && !h.hit && z > -1.4) {
          u.dodgeDone = true;
          this.gatorsDodged++;
          this.events.push({ type: 'bonus', score: 250, label: 'Driblou o jacaré! +250' });
        }
        if (u.lungeRole === 'companion' && companion?.role === 'moto' && !h.hit && z < -2.2) {
          // Errou o Motoboy IA à frente -> rearma para o Caramelo jogador que vem atrás!
          h.state = 'alert';
          u.rearmForPlayer = true;
          u.at = 0.2;
          u.telegraphHissed = false;
          u.snapped = false;
        } else if (
          compActive &&
          companion!.role === 'caramelo' &&
          !u.hitCompanion &&
          !u.secondLungeDone &&
          companion!.z - z > -1.2 &&
          companion!.z - z < 6.8
        ) {
          // Modo Motoboy: o motoboy passou, agora o jacaré dá o bote no Caramelo que vem correndo atrás!
          u.secondLungeDone = true;
          u.lungeRole = 'companion';
          u.lt = 0;
          u.startReach = reach;
          u.target = THREE.MathUtils.clamp(companion!.x, -4.45, 4.45);
          u.snapped = false;
        } else {
          h.state = 'retreat';
          u.rt = 0;
          u.rreach = reach;
        }
      }
      u.curReach = reach;
    }
    if (h.state === 'retreat') {
      u.rt += dt;
      const k = Math.min(1, u.rt / 0.85);
      reach = u.rreach * (1 - k);
      y = THREE.MathUtils.lerp(0.14, waterY, k);
      jawOpen = 0.34 * (1 - k);
      headPitch = 0;
      if (k >= 1) h.state = 'gone';
      u.curReach = reach;
    }
    if (h.state === 'carry') {
      u.ct += dt;
      const k = Math.min(1, u.ct / 1.05);
      reach = u.curReach * (1 - k);
      y = THREE.MathUtils.lerp(0.24, waterY, k);
      jawOpen = 0.08 + Math.sin(u.ct * 22) * 0.04;
      headPitch = 0.05;
      if (body) body.rotation.z = Math.sin(u.ct * 16) * 0.14;
      if (head) head.rotation.z = Math.sin(u.ct * 16) * 0.14;
      if (k >= 1) h.state = 'gone';
    } else {
      const recoilRoll = u.hitRecoil > 0 ? Math.sin(u.t * 36) * 0.24 * u.hitRecoil : 0;
      if (body) body.rotation.z = Math.sin(u.t * 1.6) * 0.02 + recoilRoll;
      if (head) head.rotation.z = recoilRoll * 0.8;
    }

    // 3) FÍSICA DE COLISÃO CORPORAL DO CROCODILO (enquanto o corpo está projetado na pista!)
    if (reach > 1.15 && h.state !== 'hidden' && h.state !== 'gone') {
      const headX = u.startX + toward * reach;
      const tailX = headX - toward * 3.15;
      const bodyMinX = Math.min(headX, tailX) - 0.32;
      const bodyMaxX = Math.max(headX, tailX) + 0.32;

      // Colisão do JOGADOR com o corpo do crocodilo (quique nas costas se pular por cima, ou choque físico se bater de frente!)
      if (!h.hit && Math.abs(z) < 1.15 && ps.x >= bodyMinX && ps.x <= bodyMaxX) {
        if (ps.y >= 0.62 && ps.y <= 1.32 && ps.vy <= 2.5) {
          ps.vy = Math.max(ps.vy, 7.2);
          ps.isJumping = true;
          u.squishTimer = 0.38;
          if (!u.bounced) {
            u.bounced = true;
            this.events.push({ type: 'bounce', vy: 7.2, color: 0x4ade80 });
            this.events.push({ type: 'bonus', score: 180, label: 'Quicou no jacaré! +180' });
            this.events.push({ type: 'sfx', name: 'thud', pan: side, gain: 0.9 });
          }
        } else if (ps.y < 0.62 && canHit && ps.invulnerableTimer <= 0) {
          h.hit = true;
          u.hitRecoil = 1.0;
          ps.invulnerableTimer = Math.max(ps.invulnerableTimer, 1.5);
          const clampedX = THREE.MathUtils.clamp(ps.x, bodyMinX, bodyMaxX);
          const pushX =
            Math.abs(bodyMaxX + 1.15) <= 4.68
              ? bodyMaxX + 1.15
              : Math.abs(bodyMinX - 1.15) <= 4.68
                ? bodyMinX - 1.15
                : THREE.MathUtils.clamp(ps.x + toward * 1.8, -4.65, 4.65);
          this.events.push({
            type: 'hit',
            reason: 'Bateu no jacaré!',
            dmg: 1,
            fatal: false,
            kind: 'gator',
            isVehicle: false,
            obstacleX: clampedX,
            halfWidth: 1.05,
            pushX,
            bounceVy: 4.5,
          });
          this.events.push({ type: 'knock', x: clampedX, y: 0.65, z, color: 0x4ade80 });
          this.events.push({ type: 'trauma', amount: 0.82 });
          this.events.push({ type: 'sfx', name: 'thud', pan: side, gain: 1.0 });
        }
      }

      // Colisão física do COMPANION (Caramelo IA / Motoboy IA) com o corpo do crocodilo!
      if (
        compActive &&
        !u.hitCompanion &&
        Math.abs(z - companion!.z) < 1.15 &&
        companion!.x >= bodyMinX &&
        companion!.x <= bodyMaxX &&
        companion!.y < 0.84
      ) {
        u.hitCompanion = true;
        u.hitRecoil = 0.85;
        this.events.push({
          type: 'gator_hit_companion',
          role: companion!.role,
          x: companion!.x,
          z: companion!.z,
          gatorX: headX,
          side,
          dmg: 1,
        });
        this.events.push({ type: 'knock', x: companion!.x, y: 0.65, z: companion!.z, color: 0x4ade80 });
        this.events.push({ type: 'sfx', name: 'thud', pan: side, gain: 0.9 });
      }
    }

    const recoilShift = u.hitRecoil > 0 ? -toward * Math.sin(u.hitRecoil * Math.PI) * 0.42 : 0;
    // Reach tracks the bite, while both rigs have their origin near the torso.
    const jawOffset = grp.userData.gatorAnim3d ? 2.02 : 1.8;
    const biteX = u.startX + toward * reach;
    grp.position.x = biteX - toward * jawOffset + recoilShift;
    grp.position.y = y;
    grp.position.z = z;
    h.x = biteX;

    // Efeito elástico quando o jogador quica nas costas do jacaré
    if (u.squishTimer > 0) {
      const sq = Math.sin((u.squishTimer / 0.38) * Math.PI);
      grp.scale.set(1 + sq * 0.14, 1 - sq * 0.28, 1 + sq * 0.08);
    } else {
      grp.scale.setScalar(1);
    }

    // Durante alerta/telegraph/bote, gira levemente na diagonal para a câmera ver bem a bocarra aberta!
    const aimYaw = h.state === 'alert' || h.state === 'telegraph' || h.state === 'lunge' ? 0.22 : 0.0;
    grp.rotation.y = side > 0 ? Math.PI / 2 - aimYaw : -Math.PI / 2 + aimYaw;
    grp.rotation.z = 0;

    // Atualiza AVISO 3D ("!") acima do crocodilo + FAIXA DE PERIGO na linha de ataque!
    const warnBadge = p.warnBadge;
    const attackLine = p.attackLine;
    const isWarnActive =
      h.state === 'alert' ||
      h.state === 'telegraph' ||
      (h.state === 'lunge' && u.lt < 0.26);
    if (warnBadge) {
      warnBadge.visible = isWarnActive && z > -65 && z < 10;
      if (warnBadge.visible) {
        const blinkRate = h.state === 'telegraph' ? 28 : h.state === 'lunge' ? 38 : 11;
        u.warnBlink += dt * blinkRate;
        const pulse = 0.5 + 0.5 * Math.sin(u.warnBlink);
        const critical = h.state === 'telegraph' || h.state === 'lunge';
        warnBadge.rotation.y = -grp.rotation.y;
        warnBadge.position.set(0, 1.92 + Math.abs(Math.sin(u.t * (critical ? 16 : 8))) * 0.22, -jawOffset);
        const sc = critical ? 1.18 + pulse * 0.34 : 0.88 + pulse * 0.16;
        warnBadge.scale.setScalar(sc);
        warnBadge.rotation.z = critical ? Math.sin(u.t * 30) * 0.18 : Math.sin(u.t * 9) * 0.06;
        const fillMat = (warnBadge.userData as any).fillMat as THREE.MeshBasicMaterial | undefined;
        const bangMat = (warnBadge.userData as any).bangMat as THREE.MeshBasicMaterial | undefined;
        if (fillMat) fillMat.color.setHex(critical && pulse > 0.45 ? 0xff1e1e : 0xfacc15);
        if (bangMat) bangMat.color.setHex(critical && pulse > 0.45 ? 0xffffff : 0xdc2626);
      }
    }
    if (attackLine) {
      const showLine =
        (h.state === 'alert' && relZ < telegraphLead + 14) ||
        h.state === 'telegraph' ||
        (h.state === 'lunge' && u.lt < 0.36);
      attackLine.visible = showLine && z > -62 && z < 10;
      if (attackLine.visible) {
        // Mantém a faixa 100% fixa na pista (worldX = 0, worldY = 0.05, worldZ = z) compensando posição e rotação do jacaré!
        const dx = 0 - grp.position.x;
        const cy = Math.cos(grp.rotation.y);
        const sy = Math.sin(grp.rotation.y);
        attackLine.position.set(dx * cy, 0.05 - grp.position.y, dx * sy);
        attackLine.rotation.y = -grp.rotation.y;
        const critical = h.state === 'telegraph' || h.state === 'lunge';
        const wave = 0.5 + 0.5 * Math.sin(u.t * (critical ? 28 : 10));
        const fillMat = (attackLine.userData as any).fillMat as THREE.MeshBasicMaterial | undefined;
        const borderMat = (attackLine.userData as any).borderMat as THREE.MeshBasicMaterial | undefined;
        const chevMat = (attackLine.userData as any).chevMat as THREE.MeshBasicMaterial | undefined;
        const chevs = (attackLine.userData as any).chevrons as THREE.Object3D[] | undefined;
        if (fillMat) {
          fillMat.color.setHex(critical ? 0xff2222 : 0xf97316);
          fillMat.opacity = critical ? 0.24 + wave * 0.38 : 0.10 + wave * 0.16;
        }
        if (borderMat) {
          borderMat.color.setHex(critical ? 0xffef4a : 0xff4422);
          borderMat.opacity = critical ? 0.55 + wave * 0.45 : 0.28 + wave * 0.28;
        }
        if (chevMat) {
          chevMat.opacity = critical ? 0.55 + wave * 0.45 : 0.25 + wave * 0.30;
        }
        if (chevs) {
          const speedChev = critical ? 11.0 : 5.0;
          for (let ci = 0; ci < chevs.length; ci++) {
            const phase = ((u.t * speedChev) / 9.2 + ci / chevs.length) % 1;
            // Desliza da margem onde está o jacaré cruzando a pista na direção do bote (toward)
            chevs[ci].position.x = side * 4.4 + toward * phase * 8.8;
            chevs[ci].rotation.z = toward > 0 ? 0 : Math.PI;
          }
        }
      }
    }

    const gatorAnim3d = (grp.userData as any).gatorAnim3d as AnimatedAnimalInstance | undefined;
    if (gatorAnim3d) {
      gatorAnim3d.update(dt);
      const biteVal = THREE.MathUtils.clamp(jawOpen * 1.04, 0, 1.12);
      if (gatorAnim3d.gatorUniforms) {
        gatorAnim3d.gatorUniforms.uSwim.value = h.state === 'lunge' || h.state === 'carry' ? 1.95 : h.state === 'telegraph' ? 1.65 : h.state === 'alert' ? 1.3 : 0.78;
        gatorAnim3d.gatorUniforms.uBite.value = biteVal;
        gatorAnim3d.gatorUniforms.uLunge.value = h.state === 'lunge' ? 1.0 : 0.0;
      }
      gatorAnim3d.root.rotation.x = headPitch * 0.85;
      gatorAnim3d.root.rotation.z =
        h.state === 'carry'
          ? Math.sin(u.ct * 16) * 0.16
          : u.hitRecoil > 0
            ? Math.sin(u.t * 36) * 0.22 * u.hitRecoil
            : h.state === 'telegraph'
              ? Math.sin(u.tt * 34) * 0.06
              : Math.sin(u.t * 2.1) * 0.03;
      if (p.mouthFx) {
        const showMouth = biteVal > 0.14;
        p.mouthFx.visible = showMouth;
        if (showMouth) {
          p.mouthFx.scale.setScalar(1.0);
          p.mouthFx.rotation.x = headPitch * 0.85;
          if (p.upperJawFx) p.upperJawFx.rotation.x = biteVal * 0.54;
          if (p.lowerJawFx) p.lowerJawFx.rotation.x = -biteVal * 0.46;
        }
      }
    }
    if (jaw) jaw.rotation.x = -Math.min(0.82, Math.max(0, jawOpen));
    if (head) head.rotation.x = headPitch;
    // ondulações da lagoa
    const rip = p.ripple; if (rip) { rip.scale.setScalar(1 + (Math.sin(u.t * 2.4) * 0.5 + 0.5) * 0.18); }
    // a lagoa fica fixa no chão enquanto o corpo avança na investida
    const pond = p.pond;
    if (pond) {
      const dx = u.startX - grp.position.x;
      pond.position.set(dx * Math.cos(grp.rotation.y), -grp.position.y, dx * Math.sin(grp.rotation.y));
    }
  }

  private clearStaticsInRange(centerDist: number, radius: number) {
    for (let i = this.hz.length - 1; i >= 0; i--) {
      const h = this.hz[i];
      if (h.key.startsWith('s:') && Math.abs(h.dist - centerDist) < radius) {
        this.release(h);
        this.hz.splice(i, 1);
      }
    }
  }

  /* ------------------------ EVENTO: CRUZAMENTO DE SÃO PAULO ------------------------ */
  private spawnIntersection(X: number) {
    this.clearStaticsInRange(X, 12.5);
    const r = this.rng;
    const cross = this.spawnDecor('cross', 'cross', X, () => V.buildStreetCross());
    cross.ud.intersection = true;
    const zeb1 = this.spawnDecor('zebra', 'zebra', X + 8.2, () => V.buildZebra()); void zeb1;
    this.spawnDecor('zebra', 'zebra', X - 8.2, () => V.buildZebra());
    const lights: THREE.MeshBasicMaterial[][] = [];
    for (const s of [-1, 1]) {
      const tl = this.spawnDecor('tlight', 'tlight' + s, X + 7.6, () => { const t = V.buildTrafficLight(); t.group.userData.lamps = t.lamps; return t.group; }, s * 6.9, 0, s < 0 ? -1 : 1);
      lights.push(tl.built.group.userData.lamps);
    }
    const t0 = -(r() * 3.2) + 1.2; // fase inicial => ~60% chance de pegar o vermelho
    const info = { lamps: lights.flat(), t0: this.time - t0 - 0.0, X, id: cross.id };
    this.lights.push(info);
    cross.ud.light = info; cross.ud.nextCross = 0; cross.ud.X = X;
    // fila de carros esperando no semáforo (antes do cruzamento)
    const nq = 2 + Math.floor(r() * 2);
    const types = ['hatch', 'sedan', 'suv', 'taxi', 'van', 'bus', 'moto'];
    const lanes = [0, 1, 2].sort(() => r() - 0.5);
    for (let i = 0; i < nq; i++) {
      const t = types[Math.floor(r() * types.length)];
      const q = this.spawnVehicle(t, X + 11 + i * 9 + r() * 4, LANES[lanes[i % 3]], 0);
      q.ud.queue = info; q.ud.maxV = 9 + r() * 3; q.ud.delay = r() * 0.9;
    }
  }
  private lightState(info: { t0: number }): 'red' | 'green' | 'yellow' {
    const T = (this.time - info.t0) % 10.4;
    return T < 5.0 ? 'red' : T < 9.2 ? 'green' : 'yellow';
  }
  private updateIntersection(h: Hz, dt: number, z: number) {
    const info = h.ud.light as { lamps: THREE.MeshBasicMaterial[]; t0: number; X: number };
    const st = this.lightState(info);
    // cada cabeça de semáforo tem 3 lâmpadas [vermelho, amarelo, verde]
    const on = [0xff2a2a, 0xffc82a, 0x2aff6a], off = [0x3a0a0a, 0x3a2f0a, 0x0a3a1a];
    info.lamps.forEach((m, i) => { const k = i % 3; const active = (st === 'red' && k === 0) || (st === 'yellow' && k === 1) || (st === 'green' && k === 2); m.color.setHex(active ? on[k] : off[k]); });
    h.ud.state = st;
    // tráfego lateral: só quando o sinal do jogador está vermelho (e termina de atravessar no amarelo)
    if (st === 'red' && z > -105 && z < 6) {
      h.ud.nextCross -= dt;
      if (h.ud.nextCross <= 0) {
        h.ud.nextCross = 0.75 + this.rng() * 0.9;
        const dir = this.rng() < 0.5 ? 1 : -1;
        const lanesZ = [-3.4, 0, 3.4];
        const dz = lanesZ[Math.floor(this.rng() * 3)];
        const types = ['hatch', 'sedan', 'taxi', 'van', 'suv', 'moto', 'bus'];
        const t = types[Math.floor(this.rng() * types.length)];
        const spd = 9 + this.rng() * 4;
        const c = this.spawnVehicle(t, h.ud.X - dz, -dir * 15.5, 0, undefined, dir > 0 ? -Math.PI / 2 : Math.PI / 2);
        c.vx = dir * spd; c.ud.cross = true;
        const sp = VSPEC[t]; c.hw = sp.hd; c.hd = sp.hw + 0.1;
        this.events.push({ type: 'sfx', name: 'car_pass', pan: -dir, gain: 0.5 });
      }
    }
  }

  /* ------------------------ FAUNA AMBIENTE ------------------------ */
  private buildFauna() {
    const f = FAUNA[this.cfg.id as BrasilMapId];
    const devProf = detectDevicePerformanceProfile();
    const isLowMobile = devProf.isMobile && devProf.tier === 'low';
    const birdCount = isLowMobile ? Math.min(f.n, 2) : f.n;
    const grad = getBrasilToonGradientMap();
    const mats = f.colors.map((c) => { const m = new THREE.MeshToonMaterial({ color: c, gradientMap: grad, side: THREE.DoubleSide }); return m; });
    const bodyG = new THREE.SphereGeometry(0.22, 8, 6); bodyG.scale(0.8, 0.8, 1.7);
    const wingG = new THREE.PlaneGeometry(1.0, 0.45); wingG.translate(0.5, 0, 0);
    const headG = new THREE.SphereGeometry(0.12, 8, 6);
    for (let i = 0; i < birdCount; i++) {
      const m = mats[i % mats.length];
      const g = new THREE.Group();
      const bm = new THREE.Mesh(bodyG, m);
      attachBrasilCartoonHull(bm, false, 'backdrop');
      g.add(bm);
      const hd = new THREE.Mesh(headG, mats[(i + 1) % mats.length]); hd.position.set(0, 0.08, -0.38);
      attachBrasilCartoonHull(hd, false, 'backdrop');
      g.add(hd);
      const wl = new THREE.Group(), wr = new THREE.Group();
      const a = new THREE.Mesh(wingG, m); a.rotation.x = -Math.PI / 2; wl.add(a);
      const b = new THREE.Mesh(wingG, m); b.rotation.x = -Math.PI / 2; b.scale.x = -1; wr.add(b);
      g.add(wl, wr);
      g.scale.setScalar(f.size * (this.cfg.id === 'sertao' ? 2 : 1.4));
      g.rotation.order = 'YXZ';
      this.root.add(g);

      // Substitui pássaros planos pelos modelos 3D reais animados em quantidade limpa (sem poluir o céu!)
      let modelKind: AnimalModelKind | null = null;
      if (this.cfg.id === 'amazonia' && i < 2) modelKind = 'parrot1';
      else if (this.cfg.id === 'sertao' && i < 2) modelKind = 'buzzard';
      else if (this.cfg.id === 'pantanal' && i < 1) modelKind = 'parrot1';
      else if (this.cfg.id === 'floripa' && i < 1) modelKind = 'parrot1';
      else if (this.cfg.id === 'cerrado' && i < 1) modelKind = 'parrot1';

      const entry: { g: THREE.Group; wings: THREE.Object3D[]; v: number; vz: number; ph: number; vy: number; anim3d?: AnimatedAnimalInstance | null; baseY?: number; circleAmp?: number; isSwoop?: boolean; isParrot?: boolean; waitTimer: number; turnRate: number; bank: number } = {
        g,
        wings: [wl, wr],
        v: 7 + Math.random() * 6,
        vz: 0,
        ph: Math.random() * 6,
        vy: 0,
        isSwoop: this.cfg.id === 'sertao' && i === 0,
        isParrot: modelKind === 'parrot1',
        waitTimer: modelKind === 'parrot1' ? (i === 0 ? 7 + Math.random() * 7 : 18 + Math.random() * 14) : 0,
        turnRate: 0,
        bank: 0,
      };
      this.fauna.push(entry);
      this.resetBird(entry, true);

      if (modelKind) {
        const chosenKind = modelKind;
        const scaleMult = chosenKind === 'buzzard' ? 0.88 : 0.92;
        const macawTint = chosenKind === 'parrot1' && i % 3 === 1 ? 0xffd6a5 : chosenKind === 'parrot1' && i % 3 === 2 ? 0xc2e9ff : undefined;
        void createAnimatedAnimal(chosenKind, { curved: false, scale: scaleMult, tint: macawTint }).then((anim) => {
          if (!anim || this.disposed) {
            anim?.dispose();
            return;
          }
          this.activeAnimals3d.push(anim);
          // Oculta geometria plana de fallback e anexa o modelo 3D animado com borda preta
          g.children.forEach((ch) => { ch.visible = false; });
          g.scale.setScalar(1);
          if (chosenKind === 'buzzard') {
            anim.playClip(i % 2 === 0 ? 'flyloop' : 'slowfly', { timeScale: 0.95 + (i % 3) * 0.14 }) || anim.playClip('soaring');
          } else {
            anim.playClip('fly', { timeScale: 1.05 + (i % 3) * 0.1 });
          }
          g.add(anim.root);
          entry.anim3d = anim;
        });
      }
    }
    if (['amazonia', 'cerrado', 'minas'].includes(this.cfg.id)) {
      const cols = [0xffd02a, 0xff8ac8, 0x6ad0ff, 0xffffff];
      const count = 12;
      const flyGeo = new THREE.PlaneGeometry(0.34, 0.26);
      const flyMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
      const inst = new THREE.InstancedMesh(flyGeo, flyMat, count);
      inst.name = 'BrasilFliesInstanced';
      inst.frustumCulled = false;
      const c = new THREE.Color();
      this._flyDummy.rotation.set(-Math.PI / 2.5, 0, 0);
      for (let i = 0; i < count; i++) {
        const bx = (Math.random() < 0.5 ? -1 : 1) * (6.5 + Math.random() * 7);
        const by = 0.8 + Math.random() * 2.2;
        const z = -6 - Math.random() * 60;
        this.flies.push({ ph: Math.random() * 6, bx, by, z });
        c.setHex(cols[i % 4]);
        inst.setColorAt(i, c);
        this._flyDummy.position.set(bx, by, z);
        this._flyDummy.scale.set(1, 1, 1);
        this._flyDummy.updateMatrix();
        inst.setMatrixAt(i, this._flyDummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.fliesInst = inst;
      this.root.add(inst);
    }
  }
  private resetBird(b: { g: THREE.Group; v: number; vz: number; vy: number; isSwoop?: boolean; isParrot?: boolean; waitTimer: number; turnRate: number; bank: number }, init = false) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    b.g.rotation.order = 'YXZ';
    b.bank = 0;
    if (!init) {
      b.waitTimer = b.isParrot ? 12 + Math.random() * 16 : 3 + Math.random() * 6;
    }
    b.g.visible = b.waitTimer <= 0;
    if (b.isSwoop) {
      // Urubus rasantes do Sertão: cruzam em diagonal perto da câmera vindo lá da frente!
      const startX = -dir * (init ? 18 + Math.random() * 24 : 32 + Math.random() * 16);
      const startY = 4.2 + Math.random() * 4.8;
      const startZ = -(28 + Math.random() * 22);
      b.g.position.set(startX, startY, startZ);
      b.v = (10.5 + Math.random() * 4.5) * dir;
      b.vz = 7.5 + Math.random() * 4.5; // vem em direção à câmera (+Z)
      b.vy = -(0.5 + Math.random() * 0.6);
      b.turnRate = 0;
      b.g.rotation.set(0, Math.atan2(-b.v, -b.vz), 0);
      return;
    }
    const isAmazon = this.cfg.id === 'amazonia';
    const z = isAmazon ? -(18 + Math.random() * 40) : -(24 + Math.random() * 54);
    const flock = Math.floor(Math.random() * 3);
    const y = isAmazon ? 6.2 + Math.random() * 4.8 + flock * 0.7 : 7.5 + Math.random() * 10 + flock;
    b.g.position.set(-dir * (init && !b.isParrot ? Math.random() * 55 : 46 + Math.random() * 18), y, z + Math.random() * 6);
    b.v = (7.2 + Math.random() * 4.8) * dir;
    b.vz = (Math.random() - 0.45) * 3.2;
    b.vy = (Math.random() - 0.5) * 0.35;
    b.turnRate = (Math.random() - 0.5) * 0.28;
    b.g.rotation.set(0, Math.atan2(-b.v, -b.vz), 0);
  }

  private triggerKnockback(h: Hz, ps: BrasilPlayer) {
    const r = this.rng;
    const side = h.x >= ps.x ? 1 : -1;
    const light = LIGHT_KNOCKABLES.has(h.kind);
    h.kbActive = true;
    h.kbTime = 1.6;
    h.kbY = Math.max(0.05, h.built.group.position.y);
    h.kbVx = side * (light ? 6.5 + r() * 3.0 : 5.0 + r() * 2.5);
    h.kbVy = light ? 9.2 + r() * 1.8 : 7.2 + r() * 1.6;
    h.kbVz = -(light ? 10.5 + r() * 3.5 : 8.2 + r() * 3.2);
    h.kbRx = -(5.5 + r() * 4.5);
    h.kbRy = side * (3.0 + r() * 3.5);
    h.kbRz = -side * (6.5 + r() * 5.0);
    h.vd = 0;
    h.vx = 0;
  }

  /* ------------------------ LOOP PRINCIPAL ------------------------ */
  update(
    dt: number,
    moveZ: number,
    ps: BrasilPlayer,
    elapsed: number,
    canHit: boolean,
    companion?: BrasilCompanionActor | null,
  ): BrasilEvent[] {
    this.events.length = 0;
    this.time += dt;
    this.D += moveZ;
    if (this.lencoisCrystalWaterTimer > 0) this.lencoisCrystalWaterTimer = Math.max(0, this.lencoisCrystalWaterTimer - dt);
    this.lastSpeed = ps.speed || this.lastSpeed;
    while (this.nextSeg < this.D + LOOKAHEAD) this.plan();

    // Física anti-sobreposição de veículos na mesma faixa e mesmo sentido (Zero-GC)
    const hzLen = this.hz.length;
    for (let i = 0; i < hzLen; i++) {
      const a = this.hz[i];
      if (!a.ud.vehicle || a.ud.cross || a.kbActive || a.state === 'gone') continue;
      for (let j = i + 1; j < hzLen; j++) {
        const b = this.hz[j];
        if (!b.ud.vehicle || b.ud.cross || b.kbActive || b.state === 'gone') continue;
        if (Math.abs(a.x - b.x) >= 1.8) continue;
        const aOncoming = a.vd < 0;
        const bOncoming = b.vd < 0;
        if (aOncoming !== bOncoming) continue;
        const minGap = a.hd + b.hd + 2.5;
        if (!aOncoming) {
          const front = a.dist >= b.dist ? a : b;
          const back = a.dist >= b.dist ? b : a;
          const gap = front.dist - back.dist;
          if (gap < minGap + 4.5 && back.vd > front.vd) {
            const blend = gap <= minGap ? 1 : Math.min(1, dt * 6);
            back.vd += (front.vd - back.vd) * blend;
          }
          if (gap < minGap) {
            back.vd = Math.min(back.vd, front.vd);
            back.dist = front.dist - minGap;
          }
        } else {
          // Contramão (vd < 0): dist menor está à frente (mais perto do jogador)
          const front = a.dist <= b.dist ? a : b;
          const back = a.dist <= b.dist ? b : a;
          const gap = back.dist - front.dist;
          if (gap < minGap + 4.5 && back.vd < front.vd) {
            const blend = gap <= minGap ? 1 : Math.min(1, dt * 6);
            back.vd += (front.vd - back.vd) * blend;
          }
          if (gap < minGap) {
            back.vd = Math.max(back.vd, front.vd);
            back.dist = front.dist + minGap;
          }
        }
      }
    }

    let onRoofAny = false;
    let hitThisFrame = false;
    const rollMargin = ps.isRolling ? 0.06 : 0;
    for (let i = this.hz.length - 1; i >= 0; i--) {
      const h = this.hz[i];
      h.t += dt;
      const contact = h.built.parts.contactShadow;
      if (contact) contact.visible = !this.projectedShadows && !h.kbActive;

      if (h.kbActive) {
        // Física balística parabólica 3D com gravidade -26 m/s² e quique elástico no chão
        h.kbTime -= dt;
        h.kbVy -= 26 * dt;
        h.kbY += h.kbVy * dt;
        h.x += h.kbVx * dt;
        h.dist -= h.kbVz * dt; // kbVz < 0 => aumenta dist => voa em -Z (para frente)
        if (h.kbY <= 0) {
          h.kbY = 0;
          if (Math.abs(h.kbVy) > 0.9) h.kbVy = Math.abs(h.kbVy) * 0.42;
          else h.kbVy = 0;
          h.kbVx *= 0.72;
          h.kbVz *= 0.72;
          h.kbRx *= 0.68;
          h.kbRy *= 0.68;
          h.kbRz *= 0.68;
        }
        const z = this.D - h.dist;
        h.built.group.position.set(h.x, h.kbY, z);
        h.built.group.rotation.x += h.kbRx * dt;
        h.built.group.rotation.y += h.kbRy * dt;
        h.built.group.rotation.z += h.kbRz * dt;
        h.built.group.visible = z > -this.cullDistance && z < 11.5 && h.kbTime > 0;
        if (h.kbTime <= 0) { h.kbActive = false; h.state = 'gone'; }
        if (z > 16 || h.state === 'gone' || Math.abs(h.x) > 26) {
          this.release(h); this.hz.splice(i, 1);
        }
        continue;
      }

      // movimento próprio
      if (h.ud.queue) {
        const st = this.lightState(h.ud.queue);
        if (st === 'green' && h.t > h.ud.delay) h.vd = Math.min(h.ud.maxV, h.vd + 4.2 * dt);
      }
      h.dist += h.vd * dt;
      h.x += h.vx * dt;
      const z = this.D - h.dist;
      if (h.ud.critter) {
        if (h.state === 'wait' && z > -(h.trigger ?? 34)) h.state = 'run';
        if (h.state === 'run') { h.x += h.ud.dir * h.ud.speed * dt; if (Math.abs(h.x) > 12.5) h.state = 'done'; }
        const isRunning = h.state === 'run';
        if (h.kind === 'ema') {
          // Corrida realista de avestruz/ema: passadas largas, joelho invertido articulado, pescoço balançando e asas equilibrando!
          const strideFreq = 13.5;
          const phase = h.t * strideFreq;
          h.built.legs.forEach((l, k) => {
            const p = phase + k * Math.PI;
            l.rotation.x = isRunning ? Math.sin(p) * 0.92 : Math.sin(h.t * 2.2 + k) * 0.04;
            const knee = h.built.parts[`knee${k}`];
            if (knee) {
              knee.rotation.x = isRunning ? -0.24 - Math.max(0, Math.sin(p - 0.55)) * 0.82 : -0.10;
            }
          });
          const neck = h.built.parts.neck;
          if (neck) {
            neck.rotation.x = isRunning ? 0.18 + Math.sin(phase * 2) * 0.14 : Math.sin(h.t * 2.6 + h.id) * 0.08;
            neck.rotation.y = isRunning ? Math.sin(phase) * 0.08 : Math.sin(h.t * 1.9 + h.id) * 0.28;
          }
          const wL = h.built.parts.wingL;
          const wR = h.built.parts.wingR;
          if (wL && wR) {
            const flap = isRunning ? 0.42 + Math.sin(phase * 2) * 0.28 : 0.08 + Math.sin(h.t * 2.4) * 0.03;
            wL.rotation.z = -flap;
            wR.rotation.z = flap;
          }
          const critY = isRunning ? Math.abs(Math.sin(phase)) * 0.11 : 0;
          h.built.group.position.set(h.x, critY, z);
          h.built.group.rotation.z = isRunning ? Math.sin(phase) * 0.07 : 0;
        } else {
          const swing = isRunning ? 0.9 : 0;
          // Trote diagonal (dianteira esquerda + traseira direita), com leve balanço do corpo
          h.built.legs.forEach((l, k) => { l.rotation.x = Math.sin(h.t * 11 + (k === 1 || k === 2 ? Math.PI : 0)) * swing; });
          const critY = isRunning ? Math.abs(Math.sin(h.t * 11)) * 0.06 : 0;
          h.built.group.position.set(h.x, critY, z);
          h.built.group.rotation.x = isRunning ? Math.sin(h.t * 22) * 0.035 : 0;
          // Respiração no repouso
          h.built.group.scale.y = isRunning ? 1 : 1 + Math.sin(h.t * 2.6 + h.id) * 0.018;
        }
      } else if (h.ud.vehicle) {
        const spd = Math.abs(h.vx) + Math.abs(h.vd);
        const isCity3d = Boolean(h.built.group.userData.cityModel3d);
        const wheelSign = isCity3d ? 1 : (h.ud.cross ? 1 : -1);
        for (const w of h.built.wheels) w.rotation.x += ((spd * dt) / Math.max(0.2, h.wheelR)) * wheelSign;
        let vehY = spd > 0.1 ? Math.sin(h.t * 9 + h.id) * 0.012 * Math.min(1, spd / 8) : 0;
        let vehPitch = 0;
        let vehRoll = Math.sin(h.t * 5 + h.id) * 0.006 * Math.min(1, spd / 6);
        if (h.suspShake > 0) {
          h.suspShake *= Math.exp(-3.4 * dt);
          if (h.suspShake < 0.006) h.suspShake = 0;
          const osc = Math.sin(h.t * 24) * h.suspShake;
          const rollOsc = Math.sin(h.t * 18) * h.suspShake * h.suspDir;
          vehPitch = osc * 0.09;
          vehRoll += rollOsc * 0.12;
          vehY = Math.max(0, vehY + Math.abs(osc) * 0.07);
        }
        h.built.group.position.set(h.x, vehY, z);
        h.built.group.rotation.x = vehPitch;
        h.built.group.rotation.z = vehRoll;
      } else if (h.kind === 'gator') {
        this.updateGator(h, dt, z, ps, canHit && !hitThisFrame, dt > 0 ? moveZ / dt : 0, companion);
        if (this.events.some((ev) => ev.type === 'hit')) hitThisFrame = true;
      } else if (h.kind === 'buzzard_actor') {
        this.updateBuzzardActor(h, dt, z);
      } else if (h.kind === 'lizard_actor') {
        this.updateLizardActor(h, dt, z);
      } else if (h.kind === 'parrot_perch') {
        this.updateParrotPerchActor(h, dt, z);
      } else {
        if (h.ud.intersection) this.updateIntersection(h, dt, z);
        h.built.group.position.set(h.x, 0, z);
      }
      // Chunk & Distance Culling real: oculta imediatamente tudo que está atrás da câmera (z > 11) ou além do chunk visível!
      const farChunkZ = Math.min(this.cfg.fogFar + 24, this.cullDistance);
      const visibleNow = z > -farChunkZ && z < 11.0 && h.state !== 'done' && h.state !== 'gone';
      h.built.group.visible = visibleNow;
      // LOD de Contornos e Micro-detalhes por Distância (Zero-GC): em mobile tier low, desliga hulls/linhas/pelo
      // em obstáculos distantes (z < -26m; jacaré mantém até -36m), cortando draw calls e tris sem perder contornos próximos!
      if (visibleNow) {
        const isLowMobile = this.cullDistance <= 64;
        const outlineCutoff = h.kind === 'gator' ? -34 : isLowMobile ? -22 : -42;
        const wantOutlines = z > outlineCutoff;
        if (h.built.group.userData._outlineLodActive !== wantOutlines) {
          h.built.group.userData._outlineLodActive = wantOutlines;
          let outlineList = h.built.group.userData._cachedOutlineNodes as THREE.Object3D[] | undefined;
          if (!outlineList) {
            outlineList = [];
            h.built.group.traverse((obj) => {
              if (
                obj.userData.isOutlineMesh ||
                obj instanceof THREE.LineSegments ||
                (isLowMobile && obj.name.startsWith('detail-fur-'))
              ) {
                outlineList!.push(obj);
              }
            });
            h.built.group.userData._cachedOutlineNodes = outlineList;
          }
          for (let oi = 0; oi < outlineList.length; oi++) {
            outlineList[oi].visible = wantOutlines;
          }
        }
      }
      // Shadow-Zone Culling: fora da caixa de sombra próxima (z < -42 ou z > 8), não gasta vértices no shadow pass!
      if (visibleNow && this.projectedShadows) {
        const wantShadow = z > -42 && z < 8;
        if (h.built.group.userData._shadowActive !== wantShadow) {
          h.built.group.userData._shadowActive = wantShadow;
          h.built.group.traverse((obj) => {
            if (obj instanceof THREE.Mesh && !obj.userData.isOutlineMesh && !obj.userData.noShadow) {
              obj.castShadow = wantShadow;
            }
          });
        }
      }

      // colisões
      if (h.collide && !h.hit && z > -18 && z < 8 && h.kind !== 'gator') {
        const padX = h.ud.walk ? 0.25 : Math.max(0.20, 0.32 - rollMargin);
        const padZ = h.ud.walk ? 0.30 : 0.38;
        const ox = Math.abs(ps.x - h.x) < h.hw + padX;
        const oz = Math.abs(z) < h.hd + padZ;
        if (ox && oz) {
          if (h.roof && ps.y >= h.h - 0.45 && ps.vy <= 4.0) {
            ps.y = h.h;
            ps.vy = Math.max(0, ps.vy);
            ps.isJumping = false;
            onRoofAny = true;
            if (!h.onRoof) { h.onRoof = true; this.events.push({ type: 'bonus', score: 120, label: 'Correndo no teto! +120' }); }
          } else if (h.roof && ps.y >= h.h - 0.45 && ps.vy > 4.0) {
            // pulando para cima a partir do teto: passa livre sem dano
          } else if (h.ud.walk) {
            if (h.kind === 'sandbump') {
              if (!h.scored && ps.y < 0.45) {
                h.scored = true;
                ps.vy = Math.max(ps.vy, 7.6);
                ps.isJumping = true;
                this.events.push({ type: 'bounce', vy: 7.6, color: 0xf6eed6 });
                this.events.push({ type: 'bonus', score: 60, label: 'Salto na duna! +60' });
                this.events.push({ type: 'sfx', name: 'jump', gain: 0.7 });
              }
            } else if (h.kind === 'dune_crest') {
              if (!h.scored && ps.y < 0.85) {
                h.scored = true;
                ps.vy = Math.max(ps.vy, 6.4);
                ps.isJumping = true;
                this.events.push({ type: 'bounce', vy: 6.4, color: 0xfff8e2 });
                this.events.push({ type: 'bonus', score: 80, label: 'Deslizando na duna! +80' });
                this.events.push({ type: 'sfx', name: 'jump', gain: 0.6 });
              }
            } else if (h.kind === 'crystal_lagoon') {
              if (ps.y < 0.35) {
                this.lencoisCrystalWaterTimer = Math.max(this.lencoisCrystalWaterTimer, 0.55);
                if (!h.scored) {
                  h.scored = true;
                  this.events.push({ type: 'splash', x: ps.x, z: 0, intensity: 1.35, crystal: true });
                  this.events.push({ type: 'slow', factor: 0.93, duration: 0.25 });
                  this.events.push({ type: 'bonus', score: 100, label: 'Águas cristalinas! +100' });
                  this.events.push({ type: 'sfx', name: 'splash', gain: 0.9 });
                }
              }
            } else if (h.kind === 'hole') {
              if (ps.y < 0.22 && canHit && !hitThisFrame && ps.invulnerableTimer <= 0) {
                h.hit = true;
                hitThisFrame = true;
                ps.invulnerableTimer = Math.max(ps.invulnerableTimer, 1.5);
                this.events.push({ type: 'hit', reason: h.reason, dmg: 1, fatal: false, kind: h.kind, isVehicle: false, obstacleX: h.x, halfWidth: h.hw });
                this.events.push({ type: 'sfx', name: 'thud' });
                this.events.push({ type: 'trauma', amount: 0.55 });
              }
            } else if (h.kind === 'mud') {
              if (!h.scored && ps.y < 0.25) {
                h.scored = true;
                this.events.push({ type: 'splash', x: ps.x, z: 0, intensity: 1.15 });
                this.events.push({ type: 'slow', factor: 0.72, duration: 0.55 });
                this.events.push({ type: 'sfx', name: 'splash' });
              }
            } else if (h.kind === 'puddle') {
              if (!h.scored && ps.y < 0.25) {
                h.scored = true;
                this.events.push({ type: 'splash', x: ps.x, z: 0, intensity: 0.95 });
                this.events.push({ type: 'slow', factor: 0.88, duration: 0.30 });
                this.events.push({ type: 'sfx', name: 'splash' });
              }
            } else if (h.kind === 'bush_trail') {
              if (!h.scored && ps.y < 0.95) {
                h.scored = true;
                this.events.push({ type: 'leaf_ambush', intensity: 1.0 });
                this.events.push({ type: 'knock', x: ps.x, y: 0.65, z: 0, color: 0x22c55e });
                this.events.push({ type: 'sfx', name: 'splash', gain: 0.65 });
                h.built.group.scale.set(1.22, 0.52, 1.22); // amassa o mato ao atravessar!
              }
            }
          } else if (ps.y < h.h - 0.12 && canHit && !hitThisFrame && ps.invulnerableTimer <= 0) {
            h.hit = true;
            hitThisFrame = true;
            ps.invulnerableTimer = Math.max(ps.invulnerableTimer, 1.5);
            if (h.heavy) {
              h.suspShake = 1.0;
              h.suspDir = h.x >= ps.x ? 1 : -1;
              this.events.push({ type: 'hit', reason: h.reason, dmg: 1, fatal: false, kind: h.kind, isVehicle: true, obstacleX: h.x, halfWidth: h.hw });
              this.events.push({ type: 'sfx', name: 'car_hit' });
              this.events.push({ type: 'trauma', amount: 0.85 });
              this.events.push({ type: 'knock', x: ps.x, y: 0.9, z: 0, color: 0xfde047 });
            } else {
              this.triggerKnockback(h, ps);
              this.events.push({ type: 'hit', reason: h.reason, dmg: 1, fatal: false, kind: h.kind, isVehicle: !!h.ud.vehicle, obstacleX: h.x, halfWidth: h.hw });
              this.events.push({ type: 'sfx', name: h.ud.vehicle ? 'car_hit' : 'thud' });
              this.events.push({ type: 'trauma', amount: 0.5 });
              this.events.push({ type: 'knock', x: h.x, y: Math.min(1.2, h.h * 0.6), z, color: KNOCK_COLORS[h.kind] ?? 0xfde047 });
            }
          }
        }
      }
      if (h.ud.splashZone && z > -4.5 && z < 4.5 && ps.y < 0.25 && !h.scored) {
        h.scored = true;
        this.events.push({ type: 'splash', x: ps.x, z: 0, intensity: 1.4 });
        this.events.push({ type: 'slow', factor: 0.88, duration: 0.30 });
        this.events.push({ type: 'sfx', name: 'splash' });
      }
      // reciclagem
      if (z > 16 || h.state === 'done' || h.state === 'gone' || Math.abs(h.x) > 26) {
        if (h.kind === 'cross') this.lights = this.lights.filter((l) => l.id !== h.id);
        this.release(h); this.hz.splice(i, 1);
      }
    }
    if (!onRoofAny && this.wasOnRoof && ps.y > 0.05 && !ps.isJumping) {
      ps.isJumping = true;
    }
    this.wasOnRoof = onRoofAny;
    // fauna (curvas orgânicas, ordem Euler 'YXZ', banking natural e espera fora de cena para não poluir o céu!)
    for (const b of this.fauna) {
      if (b.waitTimer > 0) {
        b.waitTimer -= dt;
        b.g.visible = false;
        continue;
      }
      b.g.visible = true;
      const turn = b.isSwoop ? 0 : Math.sin(elapsed * 0.55 + b.ph) * 0.24 + b.turnRate * 0.35;
      if (turn !== 0) {
        const ang = turn * dt;
        const cosA = Math.cos(ang), sinA = Math.sin(ang);
        const nv = b.v * cosA - b.vz * sinA;
        const nvz = b.v * sinA + b.vz * cosA;
        b.v = nv;
        b.vz = nvz;
      }
      const waveVy = Math.sin(elapsed * 1.45 + b.ph) * 0.55;
      const curVy = b.vy + waveVy;
      b.g.position.x += b.v * dt;
      b.g.position.y = Math.max(3.6, b.g.position.y + curVy * dt);
      b.g.position.z += b.vz * dt;
      if (b.isSwoop && b.g.position.z > -10) {
        // Na aproximação final perto da câmera, arremete suavemente para cima
        b.vy = Math.min(2.8, b.vy + 2.6 * dt);
      }
      const hSpd = Math.max(0.2, Math.hypot(b.v, b.vz));
      const yaw = Math.atan2(-b.v, -b.vz);
      const pitch = THREE.MathUtils.clamp(Math.atan2(curVy, hSpd) * 0.62, -0.34, 0.38);
      const targetBank = b.isSwoop
        ? (b.v > 0 ? -0.26 : 0.26)
        : THREE.MathUtils.clamp(-turn * 1.25, -0.42, 0.42);
      b.bank = THREE.MathUtils.lerp(b.bank, targetBank, Math.min(1, dt * 4.5));
      b.g.rotation.order = 'YXZ';
      if (b.anim3d) {
        // Acelera batida de asas ao subir e plana mais suave ao descer
        const wingRate = curVy > 0.14 ? 1.22 : curVy < -0.18 ? 0.70 : 0.98;
        b.anim3d.update(dt * wingRate);
        b.g.rotation.set(pitch, yaw, b.bank);
      } else {
        const fl = Math.sin(elapsed * 9 + b.ph) * 0.8;
        b.wings[0].rotation.z = fl; b.wings[1].rotation.z = -fl;
        b.g.rotation.set(pitch, yaw, b.bank);
      }
      if (Math.abs(b.g.position.x) > 78 || b.g.position.z > 8 || b.g.position.z < -110) this.resetBird(b);
    }
    if (this.fliesInst && this.flies.length > 0) {
      this._flyDummy.rotation.set(-Math.PI / 2.5, 0, 0);
      for (let fi = 0; fi < this.flies.length; fi++) {
        const f = this.flies[fi];
        f.z += moveZ * 0.85;
        if (f.z > 8) {
          f.z = -50 - Math.random() * 20;
          f.bx = (Math.random() < 0.5 ? -1 : 1) * (6.5 + Math.random() * 7);
        }
        this._flyDummy.position.set(
          f.bx + Math.sin(elapsed * 1.7 + f.ph) * 0.8,
          f.by + Math.sin(elapsed * 2.3 + f.ph) * 0.4,
          f.z,
        );
        this._flyDummy.scale.set(1, 0.4 + Math.abs(Math.sin(elapsed * 16 + f.ph)) * 0.8, 1);
        this._flyDummy.updateMatrix();
        this.fliesInst.setMatrixAt(fi, this._flyDummy.matrix);
      }
      this.fliesInst.instanceMatrix.needsUpdate = true;
    }
    return this.events;
  }

  dispose() {
    this.disposed = true;
    this.activeAnimals3d.forEach((a) => a.dispose());
    this.activeAnimals3d.length = 0;
    if (this.fliesInst) {
      this.fliesInst.geometry.dispose();
      (this.fliesInst.material as THREE.Material).dispose();
      this.fliesInst = null;
    }
    this.root.parent?.remove(this.root);
    this.backdrop?.removeFromParent();
    this.backdrop?.traverse((part) => {
      if (!(part instanceof THREE.Mesh)) return;
      part.geometry.dispose();
      if (part.userData.isFarGround) part.material.dispose();
    });
    this.disposables.forEach((t) => t.dispose());
    this.hz.length = 0; this.pool.clear();
  }
}

/* ------------------------ modelo do jacaré (cabeça, olhos e mandíbula articulados) ------------------------ */
function buildGator(): V.Built {
  const green = 0x4a8a3a, dark = 0x2f6a30, belly = 0xcfd89a;
  const grad = getBrasilToonGradientMap();
  const mk = (c: number) => { const m = new THREE.MeshToonMaterial({ color: c, gradientMap: grad }); applyWorldCurvatureToMaterial(m); return m; };
  const mg = mk(green), md = mk(dark), mb = mk(belly), mw = mk(0xffffff), mbk = mk(0x101010), mt = mk(0xf8f4e0), mm = mk(0xd86a7a);
  const g = new THREE.Group();
  const body = new THREE.Group(); g.add(body);
  const S = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, parent: THREE.Object3D = body, outlined = true) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true;
    if (outlined && mat !== mbk) attachBrasilCartoonHull(m, true, 'prop');
    parent.add(m); return m;
  };
  const sph = new THREE.SphereGeometry(1, 14, 10);
  S(sph, mg, 0, 0.45, 1.0, 0.8, 0.5, 2.0); // tronco (z = -1.0..3.0, topo 0.95)
  S(sph, mb, 0, 0.3, 1.0, 0.7, 0.3, 1.8);
  // escamas dorsais alinhadas exatamente ao perfil do tronco (sem flutuar!)
  const spineCone = new THREE.ConeGeometry(0.11, 0.24, 6);
  for (let i = 0; i < 7; i++) {
    const sz = -0.2 + i * 0.42;
    const t = Math.min(0.95, Math.abs((sz - 1.0) / 2.0));
    const topY = 0.45 + 0.5 * Math.sqrt(Math.max(0.04, 1 - t * t));
    S(spineCone, md, 0, topY + 0.05, sz, 1, 1, 1);
  }
  // cauda segmentada com escamas coladas em cada segmento
  const tailCone = new THREE.ConeGeometry(0.085, 0.18, 6);
  for (let i = 0; i < 5; i++) {
    const cz = 2.65 + i * 0.62;
    const cy = 0.34 - i * 0.035;
    const ry = 0.30 - i * 0.038;
    S(sph, mg, 0, cy, cz, 0.54 - i * 0.085, ry, 0.52);
    S(tailCone, md, 0, cy + ry + 0.04, cz, 1, 1, 1);
  }
  for (const sx of [-1, 1]) for (const z of [0.4, 1.8]) {
    const l = S(new THREE.CylinderGeometry(0.13, 0.1, 0.5, 8), md, sx * 0.74, 0.22, z);
    l.rotation.z = sx * 0.88;
    S(sph, md, sx * 0.94, 0.08, z - 0.08, 0.22, 0.07, 0.3);
  }
  // cabeça articulada com olhos, pálpebras e dentes alinhados sem partes soltas
  const head = new THREE.Group(); head.position.set(0, 0.48, -0.80); g.add(head);
  S(sph, mg, 0, 0.10, -0.50, 0.55, 0.28, 1.15, head);
  S(sph, mg, 0, 0.06, -1.42, 0.42, 0.18, 0.72, head);
  for (const sx of [-1, 1]) {
    S(sph, mw, sx * 0.28, 0.34, -0.35, 0.16, 0.16, 0.16, head);
    S(new THREE.SphereGeometry(1, 8, 6), md, sx * 0.28, 0.45, -0.35, 0.18, 0.09, 0.18, head);
    S(sph, mbk, sx * 0.14, 0.20, -1.92, 0.05, 0.04, 0.05, head); // narinas sobre o focinho
  }
  const eyeL = new THREE.Group(), eyeR = new THREE.Group();
  eyeL.position.set(-0.28, 0.34, -0.35); eyeR.position.set(0.28, 0.34, -0.35); head.add(eyeL, eyeR);
  S(sph, mbk, 0, 0, -0.13, 0.085, 0.095, 0.065, eyeL); S(sph, mbk, 0, 0, -0.13, 0.085, 0.095, 0.065, eyeR);
  // mandíbula inferior
  const jaw = new THREE.Group(); jaw.position.set(0, -0.06, -0.08); head.add(jaw);
  S(sph, mb, 0, -0.05, -0.92, 0.44, 0.14, 1.08, jaw);
  S(sph, mm, 0, 0.04, -0.90, 0.35, 0.06, 0.92, jaw);
  const toothGeo = new THREE.ConeGeometry(0.042, 0.14, 5);
  for (let i = 0; i < 6; i++) {
    const tx = 0.34 - i * 0.022;
    const tz = -0.36 - i * 0.26;
    for (const sx of [-1, 1]) {
      S(toothGeo, mt, sx * tx, 0.07, tz, 1, 1, 1, jaw);
      S(toothGeo, mt, sx * (tx - 0.02), -0.04, tz, 1, -1, 1, head);
    }
  }
  // lagoa/poça rente ao chão (y = 0.035..0.045) + ondulações
  const pond = new THREE.Group();
  const pm = new THREE.Mesh(new THREE.CircleGeometry(3.4, 28), new THREE.MeshStandardMaterial({ color: 0x3a8aa8, roughness: 0.08, metalness: 0.35, transparent: true, opacity: 0.9 }));
  applyWorldCurvatureToMaterial(pm.material as THREE.Material);
  pm.rotation.x = -Math.PI / 2; pm.position.set(0, 0.035, -0.8); pond.add(pm);
  const rip = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.1, 28), new THREE.MeshBasicMaterial({ color: 0xcdf4ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
  rip.rotation.x = -Math.PI / 2; rip.position.set(0, 0.045, -0.8); pond.add(rip);
  g.add(pond);

  // AVISO 3D ("!") acima da cabeça do jacaré quando vai atacar
  const warnBadge = new THREE.Group();
  warnBadge.visible = false;
  warnBadge.position.set(0, 1.92, -0.95);
  const warnFillMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide });
  const warnInkMat = new THREE.MeshBasicMaterial({ color: 0x0b0a10, side: THREE.DoubleSide });
  const warnBangMat = new THREE.MeshBasicMaterial({ color: 0xdc2626, side: THREE.DoubleSide });
  const warnToothMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  applyWorldCurvatureToMaterial(warnFillMat);
  applyWorldCurvatureToMaterial(warnInkMat);
  applyWorldCurvatureToMaterial(warnBangMat);
  applyWorldCurvatureToMaterial(warnToothMat);
  const triGeo = new THREE.CircleGeometry(0.62, 3);
  const triBack = new THREE.Mesh(triGeo, warnInkMat);
  triBack.rotation.z = Math.PI / 2;
  triBack.scale.setScalar(1.18);
  triBack.position.z = -0.02;
  warnBadge.add(triBack);
  const triFront = new THREE.Mesh(triGeo, warnFillMat);
  triFront.rotation.z = Math.PI / 2;
  warnBadge.add(triFront);
  const bangBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.06), warnBangMat);
  bangBar.position.set(0, 0.08, 0.04);
  warnBadge.add(bangBar);
  const bangDot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.06), warnBangMat);
  bangDot.position.set(0, -0.19, 0.04);
  warnBadge.add(bangDot);
  // Presinhas cômicas na base do alerta
  const fangGeo = new THREE.ConeGeometry(0.06, 0.15, 4);
  for (const fs of [-1, 1]) {
    const fg = new THREE.Mesh(fangGeo, warnToothMat);
    fg.rotation.z = Math.PI;
    fg.position.set(fs * 0.22, -0.38, 0.03);
    warnBadge.add(fg);
  }
  warnBadge.userData = { fillMat: warnFillMat, bangMat: warnBangMat };
  g.add(warnBadge);

  // FAIXA DE PERIGO NA LINHA DE ATAQUE (no chão da pista, perpendicular às faixas, com setas animadas!)
  const attackLine = new THREE.Group();
  attackLine.visible = false;
  const attackFillMat = new THREE.MeshBasicMaterial({
    color: 0xff2222,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const attackBorderMat = new THREE.MeshBasicMaterial({
    color: 0xffef4a,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const attackChevMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  applyWorldCurvatureToMaterial(attackFillMat);
  applyWorldCurvatureToMaterial(attackBorderMat);
  applyWorldCurvatureToMaterial(attackChevMat);
  const stripMesh = new THREE.Mesh(new THREE.PlaneGeometry(10.0, 1.95), attackFillMat);
  stripMesh.rotation.x = -Math.PI / 2;
  attackLine.add(stripMesh);
  for (const bz of [-0.96, 0.96]) {
    const border = new THREE.Mesh(new THREE.PlaneGeometry(10.0, 0.14), attackBorderMat);
    border.rotation.x = -Math.PI / 2;
    border.position.z = bz;
    attackLine.add(border);
  }
  const chevrons: THREE.Object3D[] = [];
  const chevArmGeo = new THREE.PlaneGeometry(0.68, 0.18);
  for (let ci = 0; ci < 3; ci++) {
    const chev = new THREE.Group();
    chev.rotation.x = -Math.PI / 2;
    chev.position.y = 0.01;
    const arm1 = new THREE.Mesh(chevArmGeo, attackChevMat);
    arm1.rotation.z = -0.68;
    arm1.position.set(0, 0.21, 0);
    const arm2 = new THREE.Mesh(chevArmGeo, attackChevMat);
    arm2.rotation.z = 0.68;
    arm2.position.set(0, -0.21, 0);
    chev.add(arm1, arm2);
    attackLine.add(chev);
    chevrons.push(chev);
  }
  attackLine.userData = { fillMat: attackFillMat, borderMat: attackBorderMat, chevMat: attackChevMat, chevrons };
  g.add(attackLine);

  // a lagoa fica parada: compensa o deslocamento do corpo pelo grupo (a lagoa é filha do group, mas o group se move) => contrabalança no update via parts
  return { group: g, wheels: [], legs: [], parts: { body, head, jaw, eyeL, eyeR, ripple: rip, pond, warnBadge, attackLine } };
}
void shade;
