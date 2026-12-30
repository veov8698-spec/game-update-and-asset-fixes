import * as THREE from 'three';

/** Arte única da OssoCoin (pista 3D + HUD): moeda cartoon com patinha em relevo, aro duplo e brilho. */
export type OssoCoinDenom = 10 | 50 | 100 | 200;

interface CoinPalette { rim: string; rimDark: string; face: string; faceLight: string; emboss: string; embossLight: string; rimHex: number; glowHex: number }

export const OSSO_COIN_PALETTES: Record<OssoCoinDenom, CoinPalette> = {
  10: { rim: '#FFC21C', rimDark: '#C97908', face: '#F7A90C', faceLight: '#FFD655', emboss: '#B4620A', embossLight: '#FFE68A', rimHex: 0xf2a30f, glowHex: 0xffd23f },
  50: { rim: '#FF9A2E', rimDark: '#B8480F', face: '#F47A1C', faceLight: '#FFB65C', emboss: '#9A330B', embossLight: '#FFD9A0', rimHex: 0xe8701a, glowHex: 0xff9a2e },
  100: { rim: '#DDE8F7', rimDark: '#6F86A8', face: '#A9C0DE', faceLight: '#EDF5FF', emboss: '#4E6A93', embossLight: '#FFFFFF', rimHex: 0xa9c0de, glowHex: 0x9fe0ff },
  200: { rim: '#C77BFF', rimDark: '#5E1C9A', face: '#9A45E0', faceLight: '#DDAEFF', emboss: '#45107A', embossLight: '#F0D6FF', rimHex: 0x9a45e0, glowHex: 0xd08bff },
};

function pawPath(ctx: CanvasRenderingContext2D, s: number, dx: number, dy: number) {
  const toe = (x: number, y: number, rx: number, ry: number, rot: number) => {
    ctx.moveTo(s * x + dx + Math.cos(rot) * rx * s, s * y + dy + Math.sin(rot) * rx * s);
    ctx.ellipse(s * x + dx, s * y + dy, rx * s, ry * s, rot, 0, Math.PI * 2);
  };
  ctx.beginPath();
  toe(-0.215, -0.085, 0.066, 0.092, -0.45);
  toe(-0.08, -0.2, 0.07, 0.1, -0.12);
  toe(0.08, -0.2, 0.07, 0.1, 0.12);
  toe(0.215, -0.085, 0.066, 0.092, 0.45);
  ctx.moveTo(dx, s * 0.0 + dy);
  ctx.bezierCurveTo(s * 0.12 + dx, dy, s * 0.21 + dx, s * 0.12 + dy, s * 0.17 + dx, s * 0.2 + dy);
  ctx.bezierCurveTo(s * 0.13 + dx, s * 0.26 + dy, s * 0.06 + dx, s * 0.2 + dy, dx, s * 0.2 + dy);
  ctx.bezierCurveTo(-s * 0.06 + dx, s * 0.2 + dy, -s * 0.13 + dx, s * 0.26 + dy, -s * 0.17 + dx, s * 0.2 + dy);
  ctx.bezierCurveTo(-s * 0.21 + dx, s * 0.12 + dy, -s * 0.12 + dx, dy, dx, dy);
  ctx.closePath();
}

export function drawOssoCoin(ctx: CanvasRenderingContext2D, size: number, denom: OssoCoinDenom, withOutline: boolean) {
  const p = OSSO_COIN_PALETTES[denom];
  const c = size / 2;
  const R = withOutline ? size * 0.47 : size * 0.5;
  ctx.clearRect(0, 0, size, size);
  const disc = (r: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  if (withOutline) disc(size * 0.5, '#1B1520');
  disc(R, p.rim);
  // serrilha do aro
  ctx.strokeStyle = p.rimDark;
  ctx.lineWidth = size * 0.014;
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * R * 0.93, c + Math.sin(a) * R * 0.93);
    ctx.lineTo(c + Math.cos(a) * R, c + Math.sin(a) * R);
    ctx.stroke();
  }
  disc(R * 0.83, p.rimDark);
  disc(R * 0.785, p.face);
  // meia-lua clara (4 tons chapados, sem gradiente realista)
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, R * 0.785, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = p.faceLight;
  ctx.beginPath();
  ctx.arc(c - R * 0.24, c - R * 0.3, R * 0.8, 0, Math.PI * 2);
  ctx.arc(c + R * 0.02, c + R * 0.02, R * 0.78, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
  ctx.restore();

  const hasNumber = denom >= 50;
  const s = hasNumber ? size * 0.86 : size * 1.06;
  const oy = hasNumber ? c - size * 0.055 : c + size * 0.012;
  pawPath(ctx, s, c + size * 0.012, oy + size * 0.016);
  ctx.fillStyle = p.embossLight;
  ctx.fill();
  pawPath(ctx, s, c, oy);
  ctx.fillStyle = p.emboss;
  ctx.fill();

  if (hasNumber) {
    ctx.font = `900 ${Math.round(size * (denom >= 100 ? 0.185 : 0.2))}px "Lilita One", "Arial Black", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.055;
    ctx.strokeStyle = '#1B1520';
    ctx.strokeText(String(denom), c, c + size * 0.262);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(denom), c, c + size * 0.262);
  }
  // brilho em barra
  ctx.save();
  ctx.translate(c - R * 0.5, c - R * 0.52);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.roundRect(-R * 0.2, -R * 0.045, R * 0.4, R * 0.09, R * 0.045);
  ctx.fill();
  ctx.restore();
}

const texCache = new Map<OssoCoinDenom, THREE.Texture>();
export function getOssoCoinFaceTexture(denom: OssoCoinDenom): THREE.Texture {
  const cached = texCache.get(denom);
  if (cached) return cached;
  if (typeof document === 'undefined') return new THREE.Texture();
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (typeof ctx?.ellipse !== 'function') return new THREE.Texture(); // DOM simulado (testes headless)
  drawOssoCoin(ctx, 256, denom, false);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  texCache.set(denom, tex);
  return tex;
}

const iconCache = new Map<OssoCoinDenom, string>();
/** Mesma arte em data-URL para HUD, loja e game over. */
export function getOssoCoinIconUrl(denom: OssoCoinDenom = 10): string {
  const cached = iconCache.get(denom);
  if (cached) return cached;
  if (typeof document === 'undefined') return `/images/coins/coin_${denom}.png`;
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 160;
  drawOssoCoin(canvas.getContext('2d')!, 160, denom, true);
  const url = canvas.toDataURL('image/png');
  iconCache.set(denom, url);
  return url;
}
