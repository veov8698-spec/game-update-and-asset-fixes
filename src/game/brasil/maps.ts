/**
 * BRASIL WORLD — contrato central dos mapas (Agente 1: Brasil World Designer).
 * Cada mapa é apenas CONFIGURAÇÃO sobre a arquitetura procedural compartilhada.
 * "praia" (Copacabana) continua sendo o mapa original do jogo e é o 2º cartão.
 */

export type BrasilMapId =
  | 'amazonia'
  | 'sertao'
  | 'pantanal'
  | 'lencois'
  | 'cerrado'
  | 'minas'
  | 'floripa'
  | 'pampa';

export type RoadKind = 'dirt' | 'asphalt' | 'cobble' | 'sand' | 'redclay' | 'jungle';
export type ShoulderKind = 'grass' | 'dirt' | 'sand' | 'paving' | 'redsoil' | 'mud';
export type AmbienceKind =
  | 'forest'
  | 'sertao'
  | 'city'
  | 'wetland'
  | 'dunes'
  | 'cerrado'
  | 'colonial'
  | 'coast'
  | 'pampa'
  | 'beach';

export interface RidgeLayer {
  z: number;
  height: number;
  color: number;
  amp: number;
  freq: number;
  flat?: number; // 0..1 => mesa/chapada (topo plano)
  y?: number;
}

export interface BrasilMapConfig {
  id: BrasilMapId;
  num: number;
  title: string;
  tag: string;
  coords: string;
  cover: string;
  /** Pontuação máxima histórica (stats.maiorPontuacao) exigida — usa dados já existentes no banco. */
  unlockScore: number;
  unlockHint: string;
  seed: number;
  road: RoadKind;
  roadTint: number;
  shoulder: ShoulderKind;
  curb: number;
  ground: number; // chão lateral
  ground2: number; // variação
  zenith: number;
  mid: number;
  horizon: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  cloudWarm: number; // 0 branco .. 1 alaranjado
  cloudCover: number; // 0..1
  sunDisc: number; // tamanho do sol (0 = sem disco)
  ridges: RidgeLayer[];
  ambience: AmbienceKind;
  /** pesos dos segmentos procedurais: [obstacles, vehicles, environment, event, transition] */
  segWeights: [number, number, number, number, number];
  features: string[];
}

export const BRASIL_MAPS: Record<BrasilMapId, BrasilMapConfig> = {
  amazonia: {
    id: 'amazonia', num: 1, title: 'Amazônia: Floresta Selvagem', tag: 'FLORESTA 3D • JACARÉS & ARARAS',
    coords: '03°06′S • 60°01′O', cover: '/images/loading/amazonia-perseguicao.webp', unlockScore: 0, unlockHint: 'Liberado',
    seed: 1101, road: 'jungle', roadTint: 0x3b8640, shoulder: 'mud', curb: 0x3f8f3c, ground: 0x3a8a3c, ground2: 0x2c7434,
    zenith: 0x175798, mid: 0x69a8d4, horizon: 0xffe5bd, fogColor: 0x82a5b9, fogNear: 13, fogFar: 119,
    sunColor: 0xffcf88, sunIntensity: 2.55, sunPos: [47, 52, -68], hemiSky: 0x9bc6f5, hemiGround: 0x474457, hemiIntensity: 0.84,
    rimColor: 0xffb15c, rimIntensity: 0.54, cloudWarm: 0.08, cloudCover: 0.82, sunDisc: 0.5,
    ridges: [
      { z: -190, height: 64, color: 0x1d5c32, amp: 20, freq: 0.021, y: -6 },
      { z: -260, height: 86, color: 0x2a7048, amp: 26, freq: 0.012, y: -8 },
      { z: -340, height: 112, color: 0x468d6c, amp: 34, freq: 0.008, y: -10 },
    ],
    ambience: 'forest', segWeights: [3.4, 0.25, 2.8, 2.0, 1.1],
    features: ['Árvores gigantes', 'Jacaré emboscada', 'Araras & lagarto', 'Troncos & pedras', 'Mato & lama'],
  },
  sertao: {
    id: 'sertao', num: 3, title: 'Sertão: Estrada do Nordeste', tag: 'CAATINGA 3D • SOL & POEIRA',
    coords: '09°24′S • 40°30′O', cover: '/images/maps/capa_sertao.jpg', unlockScore: 1500, unlockHint: 'Alcance 1.500 pontos em uma corrida',
    seed: 2202, road: 'redclay', roadTint: 0xc58c66, shoulder: 'redsoil', curb: 0xb85c2a, ground: 0xd07a42, ground2: 0xbc6632,
    zenith: 0x3b76c8, mid: 0xf89b52, horizon: 0xffbc6c, fogColor: 0xf5a664, fogNear: 64, fogFar: 275,
    sunColor: 0xffc890, sunIntensity: 1.9, sunPos: [20, 17, -64], hemiSky: 0xffe6c8, hemiGround: 0xa44f22, hemiIntensity: 1.45,
    rimColor: 0xffb070, rimIntensity: 0.88, cloudWarm: 0.95, cloudCover: 0.42, sunDisc: 2.8,
    ridges: [
      { z: -170, height: 26, color: 0xb2542b, amp: 10, freq: 0.03, y: -3 },
      { z: -240, height: 56, color: 0xc76938, amp: 22, freq: 0.015, flat: 0.35, y: -6 },
      { z: -320, height: 86, color: 0xdf874e, amp: 30, freq: 0.009, flat: 0.5, y: -8 },
    ],
    ambience: 'sertao', segWeights: [3, 2.2, 2.4, 1.4, 1],
    features: ['Lajedos & troncos secos', 'Casas de taipa', 'Abutres 3D', 'Carroças & tratores', 'Sol gigante'],
  },
  pantanal: {
    id: 'pantanal', num: 4, title: 'Pantanal: Estrada Alagada', tag: 'ALAGADOS 3D • CAPIVARAS & TUIUIÚS',
    coords: '17°39′S • 57°26′O', cover: '/images/maps/capa_pantanal.jpg', unlockScore: 3500, unlockHint: 'Alcance 3.500 pontos em uma corrida',
    seed: 4404, road: 'dirt', roadTint: 0xcbb08c, shoulder: 'mud', curb: 0x6a9a44, ground: 0x4fb25a, ground2: 0x3d9e4a,
    zenith: 0x2688e6, mid: 0x82cbf5, horizon: 0xe6f8f0, fogColor: 0xcfede2, fogNear: 68, fogFar: 275,
    sunColor: 0xfff2cc, sunIntensity: 1.9, sunPos: [20, 56, -50], hemiSky: 0xe8fcff, hemiGround: 0x7aa070, hemiIntensity: 1.5,
    rimColor: 0xc8f4ff, rimIntensity: 0.58, cloudWarm: 0.1, cloudCover: 0.82, sunDisc: 0.85,
    ridges: [
      { z: -240, height: 30, color: 0x6aa48a, amp: 8, freq: 0.03, y: -4 },
      { z: -330, height: 70, color: 0x7fb3a6, amp: 24, freq: 0.01, flat: 0.25, y: -8 },
    ],
    ambience: 'wetland', segWeights: [2.8, 0.5, 3, 2.2, 1.2],
    features: ['Água nas laterais', 'Capivaras cruzando', 'Tuiuiús & araras', 'Pontes de madeira', 'Jacarés'],
  },
  lencois: {
    id: 'lencois', num: 5, title: 'Lençóis Maranhenses', tag: 'DUNAS 3D • LAGOAS AZUIS',
    coords: '02°29′S • 43°07′O', cover: '/images/maps/capa_lencois.jpg', unlockScore: 6500, unlockHint: 'Alcance 6.500 pontos em uma corrida',
    seed: 5505, road: 'sand', roadTint: 0xf4ead0, shoulder: 'sand', curb: 0xf0e4c4, ground: 0xf8f1dc, ground2: 0xede2c4,
    zenith: 0x1a88ec, mid: 0x70c6f8, horizon: 0xe8f8ff, fogColor: 0xdaf0fa, fogNear: 74, fogFar: 305,
    sunColor: 0xfffcee, sunIntensity: 1.75, sunPos: [-24, 66, -36], hemiSky: 0xf2fcff, hemiGround: 0xdccca2, hemiIntensity: 1.4,
    rimColor: 0xfff4d4, rimIntensity: 0.54, cloudWarm: 0.0, cloudCover: 0.58, sunDisc: 0.75,
    ridges: [
      { z: -170, height: 22, color: 0xf2ead2, amp: 10, freq: 0.03, y: -3 },
      { z: -250, height: 38, color: 0xe9e0c8, amp: 14, freq: 0.02, y: -5 },
      { z: -340, height: 54, color: 0xd9e0dc, amp: 18, freq: 0.012, y: -7 },
    ],
    ambience: 'dunes', segWeights: [2.6, 0.3, 3.2, 1.6, 1.4],
    features: ['Dunas & rampas', 'Lagoas azuis', 'Arenito & maré', 'Reflexos solares', 'Trilha de areia'],
  },
  cerrado: {
    id: 'cerrado', num: 6, title: 'Cerrado: Chapadas e Veredas', tag: 'VEREDAS • BURITIS & IPÊS',
    coords: '14°08′S • 47°31′O', cover: '/images/maps/capa_cerrado.jpg', unlockScore: 10000, unlockHint: 'Alcance 10.000 pontos em uma corrida',
    seed: 6606, road: 'redclay', roadTint: 0xcb9a72, shoulder: 'redsoil', curb: 0xb07a3c, ground: 0xc4ac50, ground2: 0x9cb04a,
    zenith: 0x1a78ec, mid: 0x70c0f8, horizon: 0xe8f4f6, fogColor: 0xe6e6d0, fogNear: 68, fogFar: 285,
    sunColor: 0xffefc4, sunIntensity: 1.9, sunPos: [30, 50, -44], hemiSky: 0xfff6dc, hemiGround: 0x9e8442, hemiIntensity: 1.45,
    rimColor: 0xffdc96, rimIntensity: 0.64, cloudWarm: 0.08, cloudCover: 0.68, sunDisc: 1.05,
    ridges: [
      { z: -180, height: 34, color: 0xb88c50, amp: 8, freq: 0.03, flat: 0.55, y: -4 },
      { z: -260, height: 78, color: 0xc4905a, amp: 12, freq: 0.012, flat: 0.9, y: -8 },
      { z: -350, height: 120, color: 0xd0a070, amp: 14, freq: 0.008, flat: 0.95, y: -12 },
    ],
    ambience: 'cerrado', segWeights: [3, 1, 2.6, 1.4, 1.2],
    features: ['Horizonte aberto', 'Cupinzeiros & ipês', 'Árvores retorcidas', 'Buritis & emas', 'Veredas'],
  },
  minas: {
    id: 'minas', num: 7, title: 'Minas Gerais: Estrada Colonial', tag: 'OURO PRETO 3D • IGREJAS & CASARIOS',
    coords: '20°23′S • 43°30′O', cover: '/images/maps/capa_minas.jpg', unlockScore: 14500, unlockHint: 'Alcance 14.500 pontos em uma corrida',
    seed: 7707, road: 'cobble', roadTint: 0xc0ae94, shoulder: 'paving', curb: 0x8a8070, ground: 0x62a44c, ground2: 0x4c9040,
    zenith: 0x388ae2, mid: 0x90caf0, horizon: 0xf4f2e4, fogColor: 0xdae8de, fogNear: 64, fogFar: 255,
    sunColor: 0xfff2d4, sunIntensity: 1.95, sunPos: [-26, 54, -40], hemiSky: 0xecf6ff, hemiGround: 0x9aa088, hemiIntensity: 1.5,
    rimColor: 0xffe2b4, rimIntensity: 0.58, cloudWarm: 0.12, cloudCover: 0.72, sunDisc: 0.65,
    ridges: [
      { z: -180, height: 44, color: 0x5a9a62, amp: 14, freq: 0.022, y: -5 },
      { z: -250, height: 70, color: 0x6fa57c, amp: 20, freq: 0.014, y: -8 },
      { z: -330, height: 96, color: 0x8ab8a0, amp: 26, freq: 0.009, y: -10 },
    ],
    ambience: 'colonial', segWeights: [2.2, 3.6, 2.0, 1.2, 1.0],
    features: ['Casarões coloridos', 'Igrejas barrocas', 'Barris & paralelepípedos', 'Pontes antigas', 'Ipês floridos'],
  },
  floripa: {
    id: 'floripa', num: 8, title: 'Florianópolis: Estrada Litorânea', tag: 'ILHA DA MAGIA 3D • MAR & MORROS',
    coords: '27°35′S • 48°32′O', cover: '/images/maps/capa_floripa.jpg', unlockScore: 20000, unlockHint: 'Alcance 20.000 pontos em uma corrida',
    seed: 8808, road: 'asphalt', roadTint: 0xc6c8cc, shoulder: 'sand', curb: 0xefe8dc, ground: 0xecdfb2, ground2: 0x6cb25c,
    zenith: 0x1a8aec, mid: 0x6ac6fa, horizon: 0xe4f8ff, fogColor: 0xd0ecf8, fogNear: 68, fogFar: 290,
    sunColor: 0xfff8e0, sunIntensity: 1.9, sunPos: [28, 60, -44], hemiSky: 0xeafaff, hemiGround: 0xd2c28c, hemiIntensity: 1.45,
    rimColor: 0xd8f3ff, rimIntensity: 0.58, cloudWarm: 0.05, cloudCover: 0.68, sunDisc: 0.75,
    ridges: [
      { z: -190, height: 56, color: 0x3c8a5a, amp: 20, freq: 0.02, y: -6 },
      { z: -270, height: 82, color: 0x58a078, amp: 26, freq: 0.012, y: -8 },
      { z: -350, height: 100, color: 0x86bca4, amp: 30, freq: 0.008, y: -10 },
    ],
    ambience: 'coast', segWeights: [2.1, 3.8, 2.2, 1.2, 1.0],
    features: ['Mar e morros', 'Pranchas & surfistas', 'Barcos & kombis', 'Casas de praia', 'Pontes'],
  },
  pampa: {
    id: 'pampa', num: 9, title: 'Pampa Gaúcho: Campos do Sul', tag: 'CAMPOS ABERTOS • PÔR DO SOL DOURADO',
    coords: '30°02′S • 53°48′O', cover: '/images/maps/capa_pampa.jpg', unlockScore: 26000, unlockHint: 'Alcance 26.000 pontos em uma corrida',
    seed: 9909, road: 'redclay', roadTint: 0xc99f7e, shoulder: 'grass', curb: 0x5fac42, ground: 0x72bc4c, ground2: 0x5aa442,
    zenith: 0x3878d4, mid: 0xf2bc92, horizon: 0xffd8a4, fogColor: 0xf4ca9c, fogNear: 64, fogFar: 275,
    sunColor: 0xffdcaa, sunIntensity: 2.0, sunPos: [-34, 24, -56], hemiSky: 0xffe8c4, hemiGround: 0x8aa066, hemiIntensity: 1.45,
    rimColor: 0xffb464, rimIntensity: 0.88, cloudWarm: 0.8, cloudCover: 0.58, sunDisc: 2.0,
    ridges: [
      { z: -190, height: 24, color: 0x5a9a48, amp: 10, freq: 0.02, y: -3 },
      { z: -260, height: 46, color: 0x6e9e6a, amp: 16, freq: 0.012, y: -6 },
      { z: -340, height: 70, color: 0x9a9ab4, amp: 22, freq: 0.008, y: -8 },
    ],
    ambience: 'pampa', segWeights: [2.6, 1.6, 2.6, 1.4, 1.2],
    features: ['Campos abertos', 'Fenos & cercas', 'Tratores & gado', 'Açudes', 'Sol dourado'],
  },
};

/** Ordem dos 9 cartões do menu (2 liberados + 7 em progressão). */
export const MENU_ORDER: Array<BrasilMapId | 'praia'> = [
  'amazonia', 'praia', 'sertao', 'pantanal', 'lencois', 'cerrado', 'minas', 'floripa', 'pampa',
];

export const isBrasilMapId = (id: string | null | undefined): id is BrasilMapId =>
  !!id && Object.prototype.hasOwnProperty.call(BRASIL_MAPS, id);

export const getBrasilMap = (id: string): BrasilMapConfig | null =>
  isBrasilMapId(id) ? BRASIL_MAPS[id] : null;

/** Mapa liberado? Usa apenas stats.maiorPontuacao já existente + liberação do modo infinito. */
export function isBrasilMapUnlocked(id: string, bestScore: number, unlockAll: boolean): boolean {
  if (id === 'praia' || id === 'favela') return true;
  const cfg = getBrasilMap(id);
  if (!cfg) return false;
  if (unlockAll) return true;
  try {
    if (localStorage.getItem('caramelo_unlock_all_maps') === '1') return true;
  } catch {
    /* ignore */
  }
  return bestScore >= cfg.unlockScore;
}
