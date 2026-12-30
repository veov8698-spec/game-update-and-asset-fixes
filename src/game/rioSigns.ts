import * as THREE from 'three';

/** Atlas único (1024²) de placas, murais e outdoors cartoon do Rio: 1 textura, 1 material, 1 upload. */
export type RioSignKey =
  | 'mercadinho' | 'padaria' | 'acaiShop' | 'barDoZe' | 'pastel' | 'lanchonete'
  | 'barbearia' | 'pizzaria' | 'sucos' | 'farmacia' | 'muralBrasil' | 'muralRio';

const SIZE = 1024;
const SIGN_H = 80;
const MURAL_Y = SIGN_H * 5;
const MURAL_H = 204;

interface SignCell { x: number; y: number; w: number; h: number }
const SIGNS: Array<{ key: RioSignKey; text: string; bg: string; fg: string; accent: string }> = [
  { key: 'mercadinho', text: 'MERCADINHO', bg: '#E2352C', fg: '#FFFFFF', accent: '#FFD23F' },
  { key: 'padaria', text: 'PADARIA', bg: '#7A3F22', fg: '#FFE3A3', accent: '#F9B916' },
  { key: 'acaiShop', text: 'AÇAÍ DA VILA', bg: '#6A1FA8', fg: '#FFFFFF', accent: '#5ECB4F' },
  { key: 'barDoZe', text: 'BAR DO ZÉ', bg: '#F9B916', fg: '#24212C', accent: '#E2352C' },
  { key: 'pastel', text: 'PASTEL & CALDO', bg: '#1F9A53', fg: '#FFFFFF', accent: '#FFD23F' },
  { key: 'lanchonete', text: 'LANCHONETE', bg: '#1E6FD0', fg: '#FFFFFF', accent: '#FFD23F' },
  { key: 'barbearia', text: 'BARBEARIA', bg: '#24212C', fg: '#FFFFFF', accent: '#E2352C' },
  { key: 'pizzaria', text: 'PIZZARIA', bg: '#C62828', fg: '#FFF3D6', accent: '#1F9A53' },
  { key: 'sucos', text: 'CASA DO SUCO', bg: '#F57F2C', fg: '#FFFFFF', accent: '#5ECB4F' },
  { key: 'farmacia', text: 'FARMÁCIA', bg: '#12908F', fg: '#FFFFFF', accent: '#FFFFFF' },
];

function cellOf(key: RioSignKey): SignCell {
  if (key === 'muralBrasil') return { x: 0, y: MURAL_Y, w: 512, h: MURAL_H };
  if (key === 'muralRio') return { x: 512, y: MURAL_Y, w: 512, h: MURAL_H };
  const i = Math.max(0, SIGNS.findIndex((s) => s.key === key));
  return { x: (i % 2) * 512, y: Math.floor(i / 2) * SIGN_H, w: 512, h: SIGN_H };
}

export function getRioSignUv(key: RioSignKey): { u0: number; u1: number; v0: number; v1: number } {
  const c = cellOf(key);
  const pad = 1.5;
  return {
    u0: (c.x + pad) / SIZE,
    u1: (c.x + c.w - pad) / SIZE,
    v0: 1 - (c.y + c.h - pad) / SIZE,
    v1: 1 - (c.y + pad) / SIZE,
  };
}

const FONT = '"Lilita One", "Rubik Mono One", "Arial Black", Impact, sans-serif';

function fitText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, size: number, fill: string, stroke: string, lw: number) {
  let s = size;
  ctx.font = `900 ${s}px ${FONT}`;
  while (ctx.measureText(text).width > maxW && s > 12) {
    s -= 2;
    ctx.font = `900 ${s}px ${FONT}`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (lw > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.strokeText(text, cx, cy);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, cx, cy);
}

function crown(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.55);
  ctx.lineTo(x - s * 1.1, y - s * 0.4);
  ctx.lineTo(x - s * 0.5, y + s * 0.02);
  ctx.lineTo(x, y - s * 0.75);
  ctx.lineTo(x + s * 0.5, y + s * 0.02);
  ctx.lineTo(x + s * 1.1, y - s * 0.4);
  ctx.lineTo(x + s, y + s * 0.55);
  ctx.closePath();
  ctx.fillStyle = '#FFC61A';
  ctx.strokeStyle = '#24212C';
  ctx.lineWidth = Math.max(3, s * 0.17);
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
}

function brazilFlag(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = '#12A04A';
  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y + h * 0.1);
  ctx.lineTo(x + w * 0.92, y + h / 2);
  ctx.lineTo(x + w / 2, y + h * 0.9);
  ctx.lineTo(x + w * 0.08, y + h / 2);
  ctx.closePath();
  ctx.fillStyle = '#FFD91A';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + w / 2, y + h / 2, h * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#1D3F9E';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  ctx.arc(x + w * 0.44, y + h * 0.98, h * 0.52, 0, Math.PI * 2);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = h * 0.055;
  ctx.stroke();
  ctx.restore();
}

function graffiti(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, size: number, fill: string, light: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.transform(1, -0.1, -0.12, 1, 0, 0);
  fitText(ctx, text, 6, 7, maxW, size, '#24212C', '#24212C', 24);
  fitText(ctx, text, 0, 0, maxW, size, fill, '#24212C', 13);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.restore();
  ctx.save();
  ctx.translate(cx, cy - size * 0.1);
  ctx.transform(1, -0.1, -0.12, 1, 0, 0);
  ctx.beginPath();
  ctx.rect(-maxW / 2, -size, maxW, size * 0.92);
  ctx.clip();
  fitText(ctx, text, 0, size * 0.1, maxW, size, light, light, 0);
  ctx.restore();
}

function drawAtlas(ctx: CanvasRenderingContext2D) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  for (const s of SIGNS) {
    const c = cellOf(s.key);
    ctx.fillStyle = s.bg;
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.fillStyle = s.accent;
    ctx.fillRect(c.x, c.y + c.h - 9, c.w, 9);
    ctx.fillRect(c.x, c.y, c.w, 5);
    for (const side of [0, 1]) {
      ctx.beginPath();
      ctx.arc(c.x + (side ? c.w - 38 : 38), c.y + c.h / 2, 19, 0, Math.PI * 2);
      ctx.fillStyle = s.accent;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#24212C';
      ctx.stroke();
    }
    fitText(ctx, s.text, c.x + c.w / 2, c.y + c.h / 2 + 1, c.w - 136, 56, s.fg, '#24212C', s.fg === '#24212C' ? 0 : 9);
  }

  // Muro "BRASIL"
  const mb = cellOf('muralBrasil');
  ctx.save();
  ctx.beginPath();
  ctx.rect(mb.x, mb.y, mb.w, mb.h);
  ctx.clip();
  ctx.fillStyle = '#F1E4CD';
  ctx.fillRect(mb.x, mb.y, mb.w, mb.h);
  ctx.save();
  ctx.translate(mb.x + 396, mb.y + 38);
  ctx.transform(1, -0.12, 0.1, 1, 0, 0);
  brazilFlag(ctx, 0, 0, 190, 132);
  ctx.restore();
  for (const [x, y, w, h] of [[20, 26, 46, 14], [70, 40, 40, 14], [300, 168, 48, 14], [252, 184, 44, 14], [14, 170, 40, 14]]) {
    ctx.fillStyle = '#C4583A';
    ctx.fillRect(mb.x + x, mb.y + y, w, h);
  }
  graffiti(ctx, 'BRASIL', mb.x + 206, mb.y + 126, 330, 118, '#2EB24A', '#6BE05A');
  crown(ctx, mb.x + 170, mb.y + 38, 32);
  ctx.restore();

  // Muro "RIO 40°"
  const mr = cellOf('muralRio');
  ctx.save();
  ctx.beginPath();
  ctx.rect(mr.x, mr.y, mr.w, mr.h);
  ctx.clip();
  ctx.fillStyle = '#25B5C9';
  ctx.fillRect(mr.x, mr.y, mr.w, mr.h);
  ctx.fillStyle = '#FFC61A';
  ctx.beginPath();
  ctx.arc(mr.x + 408, mr.y + 92, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#F0702A';
  ctx.beginPath();
  ctx.moveTo(mr.x, mr.y + mr.h);
  ctx.quadraticCurveTo(mr.x + 120, mr.y + 70, mr.x + 250, mr.y + 150);
  ctx.quadraticCurveTo(mr.x + 350, mr.y + 60, mr.x + mr.w, mr.y + 160);
  ctx.lineTo(mr.x + mr.w, mr.y + mr.h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#1F9A53';
  ctx.beginPath();
  ctx.moveTo(mr.x, mr.y + mr.h);
  ctx.quadraticCurveTo(mr.x + 200, mr.y + 120, mr.x + mr.w, mr.y + mr.h - 6);
  ctx.closePath();
  ctx.fill();
  graffiti(ctx, 'RIO 40°', mr.x + 218, mr.y + 104, 350, 124, '#F0287A', '#FF7DB0');
  ctx.restore();
}

function withFonts(redraw: () => void) {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  fonts.load('60px "Lilita One"').then((loaded) => {
    if (loaded.length) redraw();
  }).catch(() => undefined);
}

let atlasTex: THREE.Texture | null = null;
export function getRioSignAtlasTexture(): THREE.Texture {
  if (atlasTex) return atlasTex;
  if (typeof document === 'undefined') {
    atlasTex = new THREE.Texture();
    return atlasTex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  drawAtlas(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  withFonts(() => {
    drawAtlas(ctx);
    tex.needsUpdate = true;
  });
  atlasTex = tex;
  return tex;
}

/* ------------------------------------ Outdoors grandes ------------------------------------ */

export type RioOutdoorKind = 'rio' | 'acai';
const outdoorCache = new Map<RioOutdoorKind, THREE.CanvasTexture>();

function drawOutdoor(ctx: CanvasRenderingContext2D, kind: RioOutdoorKind) {
  const W = 512, H = 264;
  if (kind === 'rio') {
    ctx.fillStyle = '#1B1F5E';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#F0287A';
    ctx.beginPath();
    ctx.moveTo(0, 150); ctx.lineTo(120, 96); ctx.lineTo(210, 190); ctx.lineTo(330, 214); ctx.lineTo(W, 168); ctx.lineTo(W, H); ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FF6FA8';
    ctx.beginPath();
    ctx.moveTo(0, 214); ctx.lineTo(150, 178); ctx.lineTo(300, 244); ctx.lineTo(W, 222); ctx.lineTo(W, H); ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();
    // monumento estilizado de braços abertos
    ctx.fillStyle = '#F7F8FC';
    ctx.beginPath();
    ctx.arc(108, 48, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(18, 74); ctx.lineTo(92, 64); ctx.lineTo(124, 64); ctx.lineTo(198, 74); ctx.lineTo(196, 90); ctx.lineTo(136, 96);
    ctx.lineTo(142, 210); ctx.lineTo(76, 210); ctx.lineTo(82, 96); ctx.lineTo(20, 90);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(62, 208, 94, 30);
    ctx.save();
    ctx.translate(346, 122);
    ctx.rotate(-0.07);
    fitText(ctx, 'RIO', 0, -8, 240, 122, '#FFFFFF', '#14143A', 16);
    fitText(ctx, 'É VIDA!', 4, 78, 250, 78, '#FFD23F', '#14143A', 14);
    ctx.restore();
    crown(ctx, 340, 34, 30);
  } else {
    ctx.fillStyle = '#7A22B8';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#9B3FDB';
    ctx.beginPath();
    ctx.arc(130, 140, 178, 0, Math.PI * 2);
    ctx.fill();
    // tigela
    const berry = (x: number, y: number, r: number, c: string) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#24103A';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.35, r * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fill();
    };
    berry(82, 108, 26, '#4A1470'); berry(180, 106, 26, '#4A1470'); berry(130, 92, 32, '#5E1C8C');
    berry(106, 78, 18, '#E2352C'); berry(160, 76, 18, '#FFC61A');
    ctx.fillStyle = '#4CC04A';
    ctx.strokeStyle = '#24103A';
    ctx.lineWidth = 5;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(130, 66);
      ctx.quadraticCurveTo(130 + s * 34, 22, 130 + s * 64, 38);
      ctx.quadraticCurveTo(130 + s * 40, 68, 130, 66);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(30, 122); ctx.lineTo(230, 122);
    ctx.quadraticCurveTo(222, 214, 164, 226); ctx.lineTo(96, 226);
    ctx.quadraticCurveTo(38, 214, 30, 122);
    ctx.closePath();
    ctx.fillStyle = '#1E6FD0';
    ctx.lineWidth = 7;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(56, 138, 60, 12);
    ctx.save();
    ctx.translate(372, 124);
    ctx.rotate(-0.06);
    fitText(ctx, 'AÇAÍ', 0, 0, 250, 122, '#FFFFFF', '#24103A', 16);
    fitText(ctx, 'GELADINHO!', 0, 80, 230, 46, '#FFD23F', '#24103A', 10);
    ctx.restore();
  }
}

export function getRioOutdoorTexture(kind: RioOutdoorKind, maxAnisotropy = 4): THREE.CanvasTexture {
  const cached = outdoorCache.get(kind);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 264;
  const ctx = canvas.getContext('2d')!;
  drawOutdoor(ctx, kind);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  withFonts(() => {
    drawOutdoor(ctx, kind);
    tex.needsUpdate = true;
  });
  outdoorCache.set(kind, tex);
  return tex;
}
