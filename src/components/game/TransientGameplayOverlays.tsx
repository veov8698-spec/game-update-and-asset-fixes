import React, { useEffect, useRef } from 'react';
import { CoinCounterHud } from './CoinCounterHud';
import type { GameDifficulty, MapId } from '../RunnerCanvas';
import { useI18n } from '../../i18n';
import { isBrasilMapId } from '../../game/brasil/maps';
import { getWaterNormals, paintRain, paintWaterBead } from '../../game/brasil/lensWater';
import {
  getCameraLensMotionState,
  registerLensWaterCanvasWake,
  registerMotionBlurDomElement,
  useRunCashState,
  useTransientFxState,
  type LensWaterBurstPreset,
} from '../../services/gameplayFxStore';

export const ConnectedCoinCounterHud = React.memo(function ConnectedCoinCounterHud({
  showBillBreakdown,
  isInfiniteDifficulty,
}: {
  showBillBreakdown: boolean;
  isInfiniteDifficulty: boolean;
}) {
  const { amount, cashPopActive, lastCashDenom, runBills } = useRunCashState();
  return (
    <CoinCounterHud
      amount={amount}
      cashPopActive={cashPopActive}
      lastCashDenom={lastCashDenom}
      runBills={runBills}
      showBillBreakdown={showBillBreakdown}
      isInfiniteDifficulty={isInfiniteDifficulty}
    />
  );
});

const INFERNO_EMBERS = [
  { l: '12%', t: '72%', s: 12, d: '0ms' },
  { l: '22%', t: '85%', s: 9, d: '60ms' },
  { l: '34%', t: '78%', s: 14, d: '25ms' },
  { l: '48%', t: '88%', s: 10, d: '90ms' },
  { l: '63%', t: '80%', s: 13, d: '15ms' },
  { l: '75%', t: '86%', s: 11, d: '75ms' },
  { l: '86%', t: '74%', s: 14, d: '40ms' },
  { l: '91%', t: '88%', s: 8, d: '110ms' },
] as const;

// Folhinhas discretas apenas nas bordas externas (~1.1s), já que o lagarto pula das costas no 3D
const DISCRETE_BORDER_LEAVES = [
  { l: '4%', t: '11%', s: 0.72, rot: -26, d: '0ms', c: '#22c55e', vein: '#14532d' },
  { l: '86%', t: '9%', s: 0.76, rot: 34, d: '35ms', c: '#16a34a', vein: '#052e16' },
  { l: '6%', t: '76%', s: 0.68, rot: -48, d: '65ms', c: '#4ade80', vein: '#166534' },
  { l: '87%', t: '73%', s: 0.74, rot: 44, d: '50ms', c: '#15803d', vein: '#052e16' },
  { l: '13%', t: '38%', s: 0.58, rot: 56, d: '80ms', c: '#22c55e', vein: '#14532d' },
] as const;

const PERIPHERAL_BLUR_MASK =
  'radial-gradient(ellipse 48% 46% at 50% 49%, transparent 0%, transparent 61%, rgba(0,0,0,0.46) 79%, #000000 100%)';

const DESKTOP_EDGE_SOFTEN_MASK =
  'radial-gradient(ellipse 56% 54% at 50% 49%, transparent 0%, transparent 72%, rgba(0,0,0,0.55) 88%, #000000 100%)';

// ============================================================================
// Atlas & Extração Alpha Híbrida para `/images/fx/lens_water_droplets.webp`
// ============================================================================
interface DropletSpriteRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  isDrip: boolean;
}

interface ProcessedDropletAtlas {
  source: HTMLCanvasElement;
  roundSprites: DropletSpriteRect[];
  dripSprites: DropletSpriteRect[];
}

let cachedDropletAtlas: ProcessedDropletAtlas | null = null;
let dropletAtlasLoading = false;

function ensureDropletAtlasLoaded(): void {
  if (cachedDropletAtlas || dropletAtlasLoading || typeof document === 'undefined') {
    return;
  }
  dropletAtlasLoading = true;
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    try {
      const w = img.naturalWidth || 256;
      const h = img.naturalHeight || 256;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const data = imgData.data;

      // Detecta se o fundo já é transparente, preto (screen extraction) ou branco
      const c0Alpha = data[3];
      const c1Alpha = data[(w - 1) * 4 + 3];
      const avgCornerAlpha = (c0Alpha + c1Alpha) * 0.5;
      const avgCornerLum =
        (data[0] + data[1] + data[2] + data[(w - 1) * 4] + data[(w - 1) * 4 + 1] + data[(w - 1) * 4 + 2]) / 6;

      if (avgCornerAlpha > 20 && avgCornerLum < 52) {
        // Extração screen/alpha a partir de fundo preto
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const peak = r > g ? (r > b ? r : b) : g > b ? g : b;
          if (peak < 10) {
            data[i + 3] = 0;
          } else {
            const alpha = Math.min(255, Math.round(peak * 1.28));
            const inv = 255 / Math.max(peak, 32);
            data[i] = Math.min(255, Math.round(r * inv * 0.94 + 15));
            data[i + 1] = Math.min(255, Math.round(g * inv * 0.97 + 12));
            data[i + 2] = Math.min(255, Math.round(b * inv + 15));
            data[i + 3] = alpha;
          }
        }
        ctx.putImageData(imgData, 0, 0);
      } else if (avgCornerAlpha > 20 && avgCornerLum > 225) {
        // Fundo branco sólido: preserva bordas refrativas e realces internos
        for (let i = 0; i < data.length; i += 4) {
          const minCh = Math.min(data[i], data[i + 1], data[i + 2]);
          const contrast = 255 - minCh;
          data[i + 3] = contrast < 8 ? 0 : Math.min(255, contrast * 2);
        }
        ctx.putImageData(imgData, 0, 0);
      }

      // Extrai automaticamente bounding boxes das melhores gotas individuais (uma única vez)
      const visited = new Uint8Array(w * h);
      const roundSprites: DropletSpriteRect[] = [];
      const dripSprites: DropletSpriteRect[] = [];
      const queue = new Int32Array(w * h);

      for (let y = 2; y < h - 2; y += 2) {
        for (let x = 2; x < w - 2; x += 2) {
          const idx = y * w + x;
          if (visited[idx]) continue;
          if (data[idx * 4 + 3] < 36) continue;

          let qHead = 0;
          let qTail = 0;
          queue[qTail++] = idx;
          visited[idx] = 1;

          let minX = x;
          let maxX = x;
          let minY = y;
          let maxY = y;

          while (qHead < qTail) {
            const cur = queue[qHead++];
            const cy = (cur / w) | 0;
            const cx = cur - cy * w;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            // Vizinhos 4-conectados
            if (cx > 0) {
              const n = cur - 1;
              if (!visited[n] && data[n * 4 + 3] >= 22) {
                visited[n] = 1;
                queue[qTail++] = n;
              }
            }
            if (cx < w - 1) {
              const n = cur + 1;
              if (!visited[n] && data[n * 4 + 3] >= 22) {
                visited[n] = 1;
                queue[qTail++] = n;
              }
            }
            if (cy > 0) {
              const n = cur - w;
              if (!visited[n] && data[n * 4 + 3] >= 22) {
                visited[n] = 1;
                queue[qTail++] = n;
              }
            }
            if (cy < h - 1) {
              const n = cur + w;
              if (!visited[n] && data[n * 4 + 3] >= 22) {
                visited[n] = 1;
                queue[qTail++] = n;
              }
            }
          }

          const bw = maxX - minX + 1;
          const bh = maxY - minY + 1;
          if (bw >= 9 && bh >= 9 && bw <= 76 && bh <= 110) {
            const pad = 2;
            const sx = Math.max(0, minX - pad);
            const sy = Math.max(0, minY - pad);
            const sw = Math.min(w - sx, bw + pad * 2);
            const sh = Math.min(h - sy, bh + pad * 2);
            const isDrip = sh > sw * 1.48 && sh >= 22;
            const rect: DropletSpriteRect = { sx, sy, sw, sh, isDrip };
            if (isDrip) {
              if (dripSprites.length < 8) dripSprites.push(rect);
            } else if (roundSprites.length < 14) {
              roundSprites.push(rect);
            }
          }
        }
      }

      cachedDropletAtlas = {
        source: off,
        roundSprites,
        dripSprites,
      };
    } catch {
      // Permanece no modo óptico procedural puro caso falhe
    }
  };
  img.onerror = () => {
    dropletAtlasLoading = false;
  };
  img.src = '/images/fx/lens_water_droplets.webp';
}

// ============================================================================
// Pool Zero-GC de Gotículas Ópticas na Lente
// ============================================================================
type DropletKind = 'micro' | 'refractive' | 'watermark' | 'rivulet';

interface LensDropletParticle {
  active: boolean;
  kind: DropletKind;
  /** Coordenadas normalizadas na tela (0..1) */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Âncora traseira para esticar rastro fino de água escorrendo */
  tailX: number;
  tailY: number;
  radiusPx: number;
  aspectY: number;
  shapeSeed: number;
  spriteIdx: number;
  age: number;
  maxLife: number;
  baseAlpha: number;
  mobility: number;
  gravity: number;
}

const POOL_CAPACITY = 44;

function createDropletPool(): LensDropletParticle[] {
  const pool: LensDropletParticle[] = [];
  for (let i = 0; i < POOL_CAPACITY; i++) {
    pool.push({
      active: false,
      kind: 'micro',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      tailX: 0,
      tailY: 0,
      radiusPx: 6,
      aspectY: 1.1,
      shapeSeed: 0,
      spriteIdx: 0,
      age: 0,
      maxLife: 2,
      baseAlpha: 0.7,
      mobility: 1,
      gravity: 0.04,
    });
  }
  return pool;
}

function pickSafeLensPosition(lateralBias: number, out: { x: number; y: number }): void {
  // Nunca bloqueia o centro crítico de leitura da pista (elipse central limpa)
  for (let attempt = 0; attempt < 6; attempt++) {
    let rx = Math.random();
    if (lateralBias !== 0 && Math.random() < 0.55) {
      rx = lateralBias > 0 ? 0.58 + Math.random() * 0.39 : 0.03 + Math.random() * 0.39;
    } else {
      rx = 0.03 + Math.random() * 0.94;
    }
    const ry = 0.05 + Math.random() * 0.88;
    const dx = (rx - 0.5) / 0.27;
    const dy = (ry - 0.49) / 0.25;
    if (dx * dx + dy * dy >= 1.0) {
      out.x = rx;
      out.y = ry;
      return;
    }
  }
  // Fallback garantido na borda periférica
  const angle = Math.random() * Math.PI * 2;
  out.x = Math.min(0.96, Math.max(0.04, 0.5 + Math.cos(angle) * (0.31 + Math.random() * 0.16)));
  out.y = Math.min(0.94, Math.max(0.05, 0.49 + Math.sin(angle) * (0.29 + Math.random() * 0.17)));
}

function computeCenterSafeAlpha(x: number, y: number): number {
  const dx = (x - 0.5) / 0.25;
  const dy = (y - 0.49) / 0.23;
  const distSq = dx * dx + dy * dy;
  if (distSq >= 1.32) return 1;
  if (distSq <= 0.52) return 0;
  const t = (distSq - 0.52) / (1.32 - 0.52);
  return t * t * (3 - 2 * t);
}

const PeripheralMotionBlurOverlay = React.memo(function PeripheralMotionBlurOverlay({
  isMobile,
}: {
  isMobile: boolean;
}) {
  return (
    <div
      ref={registerMotionBlurDomElement}
      className="fixed inset-0 pointer-events-none z-[15] overflow-hidden"
      aria-hidden="true"
      style={{
        opacity: 0,
        visibility: 'hidden',
        contain: 'layout style paint',
        willChange: 'opacity',
        WebkitMaskImage: PERIPHERAL_BLUR_MASK,
        maskImage: PERIPHERAL_BLUR_MASK,
      }}
    >
      {/* Desfoque óptico periférico real apenas no desktop (preserva 100% da banda de GPU mobile) */}
      {!isMobile && (
        <div
          className="absolute inset-0"
          style={{
            backdropFilter: 'blur(2.2px)',
            WebkitBackdropFilter: 'blur(2.2px)',
            WebkitMaskImage: DESKTOP_EDGE_SOFTEN_MASK,
            maskImage: DESKTOP_EDGE_SOFTEN_MASK,
          }}
        />
      )}

      {/* Véu direcional periférico que acompanha inclinação/curvas, arrancada e sprint */}
      <div
        className="absolute -inset-4"
        style={{
          willChange: 'transform',
          transform:
            'skewX(var(--cm-mblur-skew, 0deg)) scale(var(--cm-mblur-zoom, 1)) translateZ(0)',
          background:
            'radial-gradient(ellipse 56% 52% at 50% 48%, transparent 56%, rgba(224,242,254,0.12) 82%, rgba(255,255,255,0.24) 100%)',
        }}
      />

      {/* Estrias sutis periféricas de velocidade (centro totalmente livre) */}
      <svg
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        className="absolute -inset-3 w-[calc(100%+24px)] h-[calc(100%+24px)]"
        style={{
          opacity: isMobile ? 0.34 : 0.42,
          transform:
            'skewX(var(--cm-mblur-skew, 0deg)) scale(var(--cm-mblur-zoom, 1)) translateZ(0)',
        }}
      >
        <defs>
          <linearGradient id="cmSpeedStreakL" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="65%" stopColor="#bae6fd" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#bae6fd" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="cmSpeedStreakR" x1="100%" y1="50%" x2="0%" y2="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="65%" stopColor="#bae6fd" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#bae6fd" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* Feixes periféricos esquerdos */}
        <line x1="0" y1="140" x2="250" y2="330" stroke="url(#cmSpeedStreakL)" strokeWidth="2.4" strokeLinecap="round" />
        <line x1="0" y1="310" x2="220" y2="410" stroke="url(#cmSpeedStreakL)" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="0" y1="520" x2="215" y2="505" stroke="url(#cmSpeedStreakL)" strokeWidth="2.0" strokeLinecap="round" />
        <line x1="0" y1="720" x2="245" y2="590" stroke="url(#cmSpeedStreakL)" strokeWidth="2.8" strokeLinecap="round" />
        <line x1="0" y1="900" x2="290" y2="665" stroke="url(#cmSpeedStreakL)" strokeWidth="3.2" strokeLinecap="round" />
        <line x1="150" y1="1000" x2="355" y2="735" stroke="url(#cmSpeedStreakL)" strokeWidth="2.6" strokeLinecap="round" />
        {/* Feixes periféricos direitos */}
        <line x1="1000" y1="140" x2="750" y2="330" stroke="url(#cmSpeedStreakR)" strokeWidth="2.4" strokeLinecap="round" />
        <line x1="1000" y1="310" x2="780" y2="410" stroke="url(#cmSpeedStreakR)" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="1000" y1="520" x2="785" y2="505" stroke="url(#cmSpeedStreakR)" strokeWidth="2.0" strokeLinecap="round" />
        <line x1="1000" y1="720" x2="755" y2="590" stroke="url(#cmSpeedStreakR)" strokeWidth="2.8" strokeLinecap="round" />
        <line x1="1000" y1="900" x2="710" y2="665" stroke="url(#cmSpeedStreakR)" strokeWidth="3.2" strokeLinecap="round" />
        <line x1="850" y1="1000" x2="645" y2="735" stroke="url(#cmSpeedStreakR)" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    </div>
  );
});

const OpticalWaterLensCanvas = React.memo(function OpticalWaterLensCanvas({
  regional,
  isMobile,
  lensSplashId,
  lensSplashIntensity,
  isInfernoMode,
}: {
  isMobile: boolean;
  lensSplashId: number | null;
  lensSplashIntensity: number;
  isInfernoMode: boolean;
  regional: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wakeFnRef = useRef<
    ((burstIntensity?: number, preset?: LensWaterBurstPreset, lateralBias?: number) => void) | null
  >(null);
  const lastHandledSplashIdRef = useRef<number | null>(null);

  useEffect(() => {
    ensureDropletAtlasLoaded();

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const pool = createDropletPool();
    const beads = regional ? getWaterNormals() : undefined;
    const maxParticles = isMobile ? 28 : 42;
    const spawnCoord = { x: 0.15, y: 0.2 };

    let rafId = 0;
    let lastTs = 0;
    let lastPaintTs = 0;
    let drizzleAccum = 0;
    let mistFlashAlpha = 0;
    let logicalW = 0;
    let logicalH = 0;
    let currentDpr = 1;

    const syncCanvasSize = () => {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      // Em mobile, 0.72x DPR em gotas/chuva 2D corta >2x rasterização/compositing mantendo nitidez óptica
      const targetDpr = Math.min(window.devicePixelRatio || 1, isMobile ? 0.72 : 1.35);
      if (vw === logicalW && vh === logicalH && Math.abs(targetDpr - currentDpr) < 0.05) {
        return;
      }
      logicalW = vw;
      logicalH = vh;
      currentDpr = targetDpr;
      canvas.width = Math.round(vw * targetDpr);
      canvas.height = Math.round(vh * targetDpr);
    };
    syncCanvasSize();
    window.addEventListener('resize', syncCanvasSize, { passive: true });

    const allocParticle = (): LensDropletParticle => {
      let oldest = pool[0];
      let bestScore = -1;
      for (let i = 0; i < maxParticles; i++) {
        const p = pool[i];
        if (!p.active) return p;
        const progress = p.age / Math.max(0.1, p.maxLife);
        if (progress > bestScore) {
          bestScore = progress;
          oldest = p;
        }
      }
      return oldest;
    };

    const spawnSingleDroplet = (
      kind: DropletKind,
      intensity: number,
      lateralBias: number
    ) => {
      const p = allocParticle();
      pickSafeLensPosition(lateralBias, spawnCoord);
      p.active = true;
      p.kind = kind;
      p.x = spawnCoord.x;
      p.y = spawnCoord.y;
      p.tailX = spawnCoord.x;
      p.tailY = spawnCoord.y;
      p.vx = (spawnCoord.x - 0.5) * 0.025 + (Math.random() - 0.5) * 0.015;
      p.vy = 0.008 + Math.random() * 0.018;
      p.age = 0;
      p.shapeSeed = Math.random() * Math.PI * 2;
      p.spriteIdx = (Math.random() * 32) | 0;

      const scaleBoost = 0.86 + intensity * 0.28;
      if (kind === 'micro') {
        p.radiusPx = (2.2 + Math.random() * 3.3) * scaleBoost;
        p.aspectY = 1.02 + Math.random() * 0.14;
        p.maxLife = 1.35 + Math.random() * 0.95;
        p.baseAlpha = 0.72 + Math.random() * 0.22;
        p.mobility = 0.45 + Math.random() * 0.35;
        p.gravity = 0.012 + Math.random() * 0.018;
      } else if (kind === 'refractive') {
        p.radiusPx = (8.5 + Math.random() * (isMobile ? 7.5 : 10.0)) * scaleBoost;
        p.aspectY = 1.06 + Math.random() * 0.24;
        p.maxLife = 1.85 + Math.random() * 1.05;
        p.baseAlpha = 0.82 + Math.random() * 0.16;
        p.mobility = 0.85 + Math.random() * 0.45;
        p.gravity = 0.036 + Math.random() * 0.032;
      } else if (kind === 'rivulet') {
        p.radiusPx = (3.4 + Math.random() * 2.5) * scaleBoost;
        p.aspectY = 1.35 + Math.random() * 0.35;
        p.maxLife = 1.55 + Math.random() * 0.85;
        p.baseAlpha = 0.78 + Math.random() * 0.18;
        p.mobility = 1.25 + Math.random() * 0.45;
        p.gravity = 0.082 + Math.random() * 0.048;
        p.tailY = Math.max(0.01, p.y - 0.018);
      } else {
        // Marcas translúcidas suaves de água na lente (nunca opacas)
        p.radiusPx = (14 + Math.random() * 14) * scaleBoost;
        p.aspectY = 0.94 + Math.random() * 0.18;
        p.maxLife = 2.0 + Math.random() * 0.9;
        p.baseAlpha = 0.075 + Math.random() * 0.055;
        p.mobility = 0.18;
        p.gravity = 0.005;
      }
    };

    const spawnBurst = (
      intensity: number,
      preset: LensWaterBurstPreset,
      lateralBias: number
    ) => {
      const clamped = Math.min(1.25, Math.max(0.2, intensity));
      if (preset === 'drizzle') {
        spawnSingleDroplet(Math.random() < 0.72 ? 'micro' : 'refractive', clamped * 0.75, lateralBias);
        return;
      }

      const scaleCount = preset === 'spray' ? 0.65 : 1.0;
      const microCount = Math.round((isMobile ? 9 : 14) * clamped * scaleCount);
      const refractiveCount = Math.round((isMobile ? 5 : 8) * clamped * scaleCount);
      const rivuletCount = Math.round((isMobile ? 3 : 5) * clamped * scaleCount);
      const watermarkCount = Math.round((isMobile ? 2 : 4) * clamped * scaleCount);

      for (let i = 0; i < watermarkCount; i++) {
        spawnSingleDroplet('watermark', clamped, lateralBias);
      }
      for (let i = 0; i < refractiveCount; i++) {
        spawnSingleDroplet('refractive', clamped, lateralBias);
      }
      for (let i = 0; i < rivuletCount; i++) {
        spawnSingleDroplet('rivulet', clamped, lateralBias);
      }
      for (let i = 0; i < microCount; i++) {
        spawnSingleDroplet('micro', clamped, lateralBias);
      }
      mistFlashAlpha = Math.min(0.22, Math.max(mistFlashAlpha, 0.13 * clamped));
    };

    const drawIrregularDropPath = (
      r: number,
      aspectY: number,
      seed: number,
      stretch: number
    ) => {
      ctx.beginPath();
      const steps = 14;
      for (let s = 0; s <= steps; s++) {
        const a = (s / steps) * Math.PI * 2;
        const deform =
          1 +
          Math.sin(a * 2 + seed) * 0.085 +
          Math.cos(a * 3 - seed * 1.3) * 0.055;
        const rx = r * deform * (1 / Math.sqrt(stretch));
        const ry = r * aspectY * deform * stretch;
        const px = Math.cos(a) * rx;
        const py = Math.sin(a) * ry;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    const tick = (now: number) => {
      // Em mobile, limita o overlay 2D de chuva/gotas a ~30Hz para não competir com o WebGL 3D a 60 FPS
      if (isMobile && lastPaintTs > 0 && now - lastPaintTs < 32) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastPaintTs = now;
      const dt = lastTs > 0 ? Math.min(0.05, Math.max(0.001, (now - lastTs) * 0.001)) : 0.016;
      lastTs = now;

      ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
      ctx.clearRect(0, 0, logicalW, logicalH);

      const camMotion = getCameraLensMotionState();

      // Garoa / respingos contínuos quando ativo
      if (camMotion.drizzleIntensity > 0) {
        if (regional) {
          paintRain(ctx, logicalW, logicalH, now * 0.001, camMotion.drizzleIntensity,
            camMotion.lateralVel, camMotion.speedRatio, isMobile);
        }
        const rate = (isMobile ? 5.5 : 8.5) * camMotion.drizzleIntensity;
        drizzleAccum += rate * dt;
        while (drizzleAccum >= 1) {
          drizzleAccum -= 1;
          const rnd = Math.random();
          const kind: DropletKind =
            rnd < 0.58 ? 'micro' : rnd < 0.82 ? 'refractive' : rnd < 0.93 ? 'rivulet' : 'watermark';
          spawnSingleDroplet(kind, 0.55 + camMotion.drizzleIntensity * 0.45, 0);
        }
      }

      // Bruma periférica ultra-sutil de impacto de água na lente (centro 100% limpo)
      if (mistFlashAlpha > 0.003) {
        mistFlashAlpha *= Math.exp(-2.6 * dt);
        const mistGrad = ctx.createRadialGradient(
          logicalW * 0.5,
          logicalH * 0.48,
          Math.min(logicalW, logicalH) * 0.28,
          logicalW * 0.5,
          logicalH * 0.5,
          Math.max(logicalW, logicalH) * 0.72
        );
        mistGrad.addColorStop(0, 'rgba(186, 230, 253, 0)');
        mistGrad.addColorStop(0.55, `rgba(186, 230, 253, ${(mistFlashAlpha * 0.35).toFixed(4)})`);
        mistGrad.addColorStop(1, `rgba(125, 211, 252, ${mistFlashAlpha.toFixed(4)})`);
        ctx.fillStyle = mistGrad;
        ctx.fillRect(0, 0, logicalW, logicalH);
      } else {
        mistFlashAlpha = 0;
      }

      const atlas = cachedDropletAtlas;
      const inertiaAx = -camMotion.lateralVel * 0.0095;
      const airflowRadial =
        camMotion.speedRatio * 0.042 + Math.max(0, camMotion.accelSurge) * 0.032;

      let aliveCount = 0;

      for (let i = 0; i < maxParticles; i++) {
        const p = pool[i];
        if (!p.active) continue;

        p.age += dt;
        if (p.age >= p.maxLife) {
          p.active = false;
          continue;
        }

        // Física na superfície da lente: gravidade + inércia oposta à curva da câmera + cisalhamento radial do vento
        const radialDx = p.x - 0.5;
        const radialDy = p.y - 0.46;
        const radialLen = Math.hypot(radialDx, radialDy) || 0.001;
        const windAx = (radialDx / radialLen) * airflowRadial;
        const windAy = (radialDy / radialLen) * airflowRadial * 0.82;

        const targetVx = (inertiaAx + windAx) * p.mobility;
        const targetVy = p.gravity + windAy * p.mobility;
        const velFollow = 1 - Math.exp(-5.5 * dt);
        p.vx += (targetVx - p.vx) * velFollow;
        p.vy += (targetVy - p.vy) * velFollow;

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        // Desvio suave para fora do centro crítico de visão caso escorregue perto do meio
        const cdx = (p.x - 0.5) / 0.23;
        const cdy = (p.y - 0.49) / 0.21;
        const cDistSq = cdx * cdx + cdy * cdy;
        if (cDistSq < 1.0 && cDistSq > 0.0001) {
          const push = (1.0 - Math.sqrt(cDistSq)) * 0.45 * dt;
          p.x += cdx * push;
          p.y += cdy * push;
        }

        // Âncora de cauda desliza com atraso viscoso para esticar rastro fino de água
        const tailFollow = 1 - Math.exp(-(p.kind === 'rivulet' ? 2.6 : 4.2) * dt);
        p.tailX += (p.x - p.tailX) * tailFollow;
        p.tailY += (p.y - p.tailY) * tailFollow;

        if (p.x < -0.06 || p.x > 1.06 || p.y < -0.06 || p.y > 1.08) {
          p.active = false;
          continue;
        }

        aliveCount++;

        const lifeRatio = p.age / p.maxLife;
        const fadeIn = lifeRatio < 0.08 ? lifeRatio / 0.08 : 1;
        const fadeOut = lifeRatio > 0.52 ? 1 - (lifeRatio - 0.52) / 0.48 : 1;
        const evapShrink = lifeRatio > 0.65 ? 1 - (lifeRatio - 0.65) * 0.42 : 1;
        const safeAlpha = computeCenterSafeAlpha(p.x, p.y);
        const alpha = p.baseAlpha * fadeIn * (fadeOut * fadeOut) * safeAlpha;
        if (alpha <= 0.006) continue;

        const px = p.x * logicalW;
        const py = p.y * logicalH;
        const tx = p.tailX * logicalW;
        const ty = p.tailY * logicalH;
        const r = p.radiusPx * evapShrink;
        if (beads && (p.kind === 'micro' || p.kind === 'watermark')) {
          ctx.save();
          ctx.translate(px, py);
          paintWaterBead(ctx, beads, p.spriteIdx, r, p.aspectY, 1, alpha, p.kind === 'watermark');
          ctx.restore();
          continue;
        }

        // 1) Marca translúcida suave de água na lente (sem manchas opacas)
        if (p.kind === 'watermark') {
          ctx.save();
          ctx.translate(px, py);
          ctx.scale(1, p.aspectY);
          const wg = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, r);
          wg.addColorStop(0, `rgba(224, 242, 254, ${(alpha * 0.25).toFixed(4)})`);
          wg.addColorStop(0.72, `rgba(186, 230, 253, ${(alpha * 0.85).toFixed(4)})`);
          wg.addColorStop(0.92, `rgba(255, 255, 255, ${alpha.toFixed(4)})`);
          wg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = wg;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        // 2) Rastro fino de água escorrendo (rivulets + gotas maiores deslizando em curvas)
        const trailDx = px - tx;
        const trailDy = py - ty;
        const trailLen = Math.hypot(trailDx, trailDy);
        if ((p.kind === 'rivulet' || p.kind === 'refractive') && trailLen > r * 0.55) {
          const cappedLen = Math.min(trailLen, p.kind === 'rivulet' ? 68 : 42);
          const ux = trailDx / trailLen;
          const uy = trailDy / trailLen;
          const startX = px - ux * cappedLen;
          const startY = py - uy * cappedLen;

          ctx.save();
          if (beads) {
            ctx.strokeStyle = '#d6efff';
            ctx.globalAlpha = alpha * 0.21;
          } else {
            const tg = ctx.createLinearGradient(startX, startY, px, py);
            tg.addColorStop(0, 'rgba(224, 242, 254, 0)');
            tg.addColorStop(0.55, `rgba(205, 238, 255, ${(alpha * 0.26).toFixed(4)})`);
            tg.addColorStop(1, `rgba(255, 255, 255, ${(alpha * 0.44).toFixed(4)})`);
            ctx.strokeStyle = tg;
          }
          ctx.lineWidth = Math.max(1.1, r * (p.kind === 'rivulet' ? 0.42 : 0.22));
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(startX, startY);
          ctx.quadraticCurveTo(
            (startX + px) * 0.5 + uy * 1.6,
            (startY + py) * 0.5 - ux * 1.6,
            px - ux * r * 0.35,
            py - uy * r * 0.35
          );
          ctx.stroke();
          ctx.restore();
        }

        const speedMag = Math.hypot(p.vx, p.vy);
        const stretch = Math.min(1.36, 1 + speedMag * 1.9);
        const flowAngle =
          speedMag > 0.012 ? Math.atan2(p.vy, p.vx) - Math.PI * 0.5 : 0;

        // 3) Pequenas gotas transparentes cristalinas
        if (p.kind === 'micro') {
          ctx.save();
          ctx.translate(px, py);
          if (flowAngle !== 0) ctx.rotate(flowAngle * 0.45);
          ctx.scale(1, p.aspectY * stretch);

          const mg = ctx.createRadialGradient(r * 0.26, r * 0.28, r * 0.05, 0, 0, r);
          mg.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.62).toFixed(4)})`);
          mg.addColorStop(0.55, `rgba(186, 230, 253, ${(alpha * 0.24).toFixed(4)})`);
          mg.addColorStop(0.86, `rgba(15, 38, 58, ${(alpha * 0.34).toFixed(4)})`);
          mg.addColorStop(1, 'rgba(15, 38, 58, 0)');
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fill();

          // Ponto especular cristalino superior-esquerdo
          ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, alpha * 1.05).toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(-r * 0.32, -r * 0.32, Math.max(0.75, r * 0.28), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }

        // 4) Gotas maiores irregulares & rivulets com refração óptica simulada + sprite Nano Banana híbrido
        ctx.save();
        ctx.translate(px, py);
        if (flowAngle !== 0) ctx.rotate(flowAngle * 0.55);

        if (beads) {
          paintWaterBead(ctx, beads, p.spriteIdx, r, p.aspectY, stretch, alpha);
          const sprites = p.kind === 'rivulet' && atlas?.dripSprites.length
            ? atlas.dripSprites : atlas?.roundSprites;
          if (atlas && sprites?.length) {
            const sp = sprites[p.spriteIdx % sprites.length];
            const height = 2 * r * p.aspectY * stretch;
            ctx.globalAlpha = alpha * 0.44;
            ctx.drawImage(atlas.source, sp.sx, sp.sy, sp.sw, sp.sh, -r, -height / 2, 2 * r, height);
          }
          ctx.restore();
          continue;
        }

        drawIrregularDropPath(r, p.aspectY, p.shapeSeed, stretch);

        // Gradiente interno luminoso simulando refração óptica da lente convexa de água
        const rg = ctx.createRadialGradient(
          r * 0.28,
          r * 0.32 * p.aspectY,
          r * 0.08,
          0,
          0,
          r * Math.max(1, p.aspectY)
        );
        rg.addColorStop(0, `rgba(240, 252, 255, ${(alpha * 0.52).toFixed(4)})`);
        rg.addColorStop(0.42, `rgba(186, 235, 255, ${(alpha * 0.22).toFixed(4)})`);
        rg.addColorStop(0.78, `rgba(56, 152, 208, ${(alpha * 0.14).toFixed(4)})`);
        rg.addColorStop(1, `rgba(12, 32, 52, ${(alpha * 0.34).toFixed(4)})`);
        ctx.fillStyle = rg;
        ctx.fill();

        // Borda escura fresca de refração (menisco)
        ctx.strokeStyle = `rgba(10, 28, 46, ${(alpha * 0.32).toFixed(4)})`;
        ctx.lineWidth = Math.max(0.85, r * 0.09);
        ctx.stroke();

        // Camada híbrida da textura `/images/fx/lens_water_droplets.webp` quando carregada
        if (atlas) {
          const list =
            p.kind === 'rivulet' && atlas.dripSprites.length > 0
              ? atlas.dripSprites
              : atlas.roundSprites;
          if (list.length > 0) {
            const sp = list[p.spriteIdx % list.length];
            const drawW = r * 2.15;
            const drawH =
              p.kind === 'rivulet' && sp.isDrip
                ? drawW * Math.min(2.3, sp.sh / Math.max(1, sp.sw))
                : r * 2.15 * p.aspectY * stretch;
            ctx.globalAlpha = Math.min(0.85, alpha * 0.78);
            ctx.drawImage(
              atlas.source,
              sp.sx,
              sp.sy,
              sp.sw,
              sp.sh,
              -drawW * 0.5,
              sp.isDrip ? -r * 0.95 : -drawH * 0.5,
              drawW,
              drawH
            );
            ctx.globalAlpha = 1;
          }
        }

        // Brilho especular branco nítido em meia-lua (canto superior-esquerdo)
        ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.96, alpha * 0.98).toFixed(4)})`;
        ctx.lineWidth = Math.max(1.0, r * 0.14);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          -r * 0.06,
          -r * 0.06 * p.aspectY,
          r * 0.68,
          Math.PI * 1.06,
          Math.PI * 1.54
        );
        ctx.stroke();

        // Cáustica secundária suave na borda inferior-direita oposta
        ctx.strokeStyle = `rgba(224, 248, 255, ${(alpha * 0.46).toFixed(4)})`;
        ctx.lineWidth = Math.max(0.8, r * 0.09);
        ctx.beginPath();
        ctx.arc(
          r * 0.04,
          r * 0.06 * p.aspectY,
          r * 0.66,
          Math.PI * 0.12,
          Math.PI * 0.44
        );
        ctx.stroke();

        ctx.restore();
      }

      // Desliga automaticamente o requestAnimationFrame quando a lente seca = Zero custo!
      if (aliveCount === 0 && camMotion.drizzleIntensity <= 0 && mistFlashAlpha <= 0.003) {
        ctx.clearRect(0, 0, logicalW, logicalH);
        canvas.style.opacity = '0';
        canvas.style.visibility = 'hidden';
        rafId = 0;
        lastTs = 0;
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const wakeCanvas = (
      burstIntensity = 0,
      preset: LensWaterBurstPreset = 'splash',
      lateralBias = 0
    ) => {
      if (burstIntensity > 0) {
        spawnBurst(burstIntensity, preset, lateralBias);
      }
      if (!rafId) {
        canvas.style.visibility = 'visible';
        canvas.style.opacity = '1';
        lastTs = 0;
        lastPaintTs = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    wakeFnRef.current = wakeCanvas;
    registerLensWaterCanvasWake(wakeCanvas);
    if (regional && getCameraLensMotionState().drizzleIntensity > 0) wakeCanvas();

    return () => {
      window.removeEventListener('resize', syncCanvasSize);
      registerLensWaterCanvasWake(null);
      wakeFnRef.current = null;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isMobile, regional]);

  // Conecta retrocompativelmente `patchTransientFxState({ lensSplash })` ao canvas óptico
  useEffect(() => {
    if (isInfernoMode || lensSplashId === null) return;
    if (lastHandledSplashIdRef.current === lensSplashId) return;
    lastHandledSplashIdRef.current = lensSplashId;
    wakeFnRef.current?.(Math.max(0.35, lensSplashIntensity), 'splash', 0);
  }, [isInfernoMode, lensSplashId, lensSplashIntensity]);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 w-full h-full pointer-events-none z-[16]"
      aria-hidden="true"
      style={{
        opacity: 0,
        visibility: 'hidden',
        contain: 'strict',
      }}
    />
  );
});

export const TransientGameplayOverlays = React.memo(function TransientGameplayOverlays({
  active3DMapId,
  difficulty,
  isMobile,
}: {
  active3DMapId: MapId;
  difficulty: GameDifficulty;
  isMobile: boolean;
}) {
  const {
    vehiclePassBlur,
    lensSplash,
    leafSplash,
    redDamageFlash,
    soulLiberatedBadge,
    blueHitFlash,
  } = useTransientFxState();
  const isInfernoMode = active3DMapId === 'inferno' || difficulty === 'extreme';

  return (
    <>
      <PeripheralMotionBlurOverlay isMobile={isMobile} />

      <OpticalWaterLensCanvas
        regional={active3DMapId === 'praia' || isBrasilMapId(active3DMapId)}
        isMobile={isMobile}
        lensSplashId={lensSplash ? lensSplash.id : null}
        lensSplashIntensity={lensSplash ? lensSplash.intensity : 1}
        isInfernoMode={isInfernoMode}
      />

      {redDamageFlash !== null && (
        <div
          key={`red-dmg-${redDamageFlash}`}
          className="fixed inset-0 pointer-events-none z-[19] overflow-hidden"
          aria-hidden="true"
          style={{
            contain: 'layout style paint',
            willChange: 'opacity',
            background:
              'radial-gradient(circle at 50% 50%, rgba(239,68,68,0.06) 0%, rgba(220,38,38,0.36) 60%, rgba(153,27,27,0.74) 100%)',
            animation: 'redDamageScreenFlashAnim 340ms ease-out forwards',
          }}
        />
      )}

      {soulLiberatedBadge !== null && (
        <div
          key={`soul-border-${soulLiberatedBadge}`}
          className="fixed inset-0 pointer-events-none z-[25] overflow-hidden"
          aria-hidden="true"
          style={{
            contain: 'layout style paint',
            willChange: 'opacity',
            animation: 'soulWhiteBorderPulse 2.2s ease-in-out forwards',
          }}
        >
          <div
            className="absolute inset-0 border-[3px] border-white/55 rounded-none"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, transparent 64%, rgba(224,242,254,0.22) 86%, rgba(255,255,255,0.40) 100%)',
            }}
          />
        </div>
      )}

      {blueHitFlash !== null && (
        <div
          key={`blue-hit-${blueHitFlash.id}`}
          className="fixed inset-0 pointer-events-none z-[18] overflow-hidden"
          aria-hidden="true"
          style={{
            contain: 'layout style paint',
            willChange: 'opacity',
            background:
              blueHitFlash.quality === 'perfect'
                ? 'radial-gradient(circle at 50% 48%, rgba(125,211,252,0.28) 0%, rgba(56,189,248,0.46) 55%, rgba(2,132,199,0.58) 100%)'
                : 'radial-gradient(circle at 50% 48%, rgba(125,211,252,0.18) 0%, rgba(56,189,248,0.34) 60%, rgba(14,165,233,0.44) 100%)',
            animation: 'blueBiteFlashAnim 300ms ease-out forwards',
          }}
        />
      )}

      {vehiclePassBlur && (
        <div
          key={vehiclePassBlur.id}
          className="fixed inset-0 pointer-events-none z-[17] overflow-hidden"
          aria-hidden="true"
          style={{
            contain: 'layout style paint',
            willChange: 'transform, opacity',
            animation: 'vehiclePassMotionBlurAnim 380ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
          }}
        >
          <div
            className={`absolute inset-y-0 w-[42%] sm:w-[36%] ${
              vehiclePassBlur.side === 'left' ? 'left-0' : 'right-0'
            }`}
            style={{
              background: isInfernoMode
                ? vehiclePassBlur.side === 'left'
                  ? 'linear-gradient(to right, rgba(239,68,68,0.22), rgba(251,146,60,0.08) 55%, transparent)'
                  : 'linear-gradient(to left, rgba(239,68,68,0.22), rgba(251,146,60,0.08) 55%, transparent)'
                : vehiclePassBlur.side === 'left'
                ? 'linear-gradient(to right, rgba(255,255,255,0.20), rgba(186,230,253,0.08) 55%, transparent)'
                : 'linear-gradient(to left, rgba(255,255,255,0.20), rgba(186,230,253,0.08) 55%, transparent)',
            }}
          />

          {[0, 1, 2, 3, 4].map((lineIdx) => {
            const offsetPct = 3 + lineIdx * 5.5;
            return (
              <div
                key={lineIdx}
                className="absolute top-0 h-[55%] w-[3px] sm:w-[4px] rounded-full"
                style={{
                  [vehiclePassBlur.side === 'left' ? 'left' : 'right']: `${offsetPct}%`,
                  willChange: 'transform, opacity',
                  background: isInfernoMode
                    ? 'linear-gradient(to bottom, transparent, rgba(254,240,138,0.85), rgba(239,68,68,0.75), transparent)'
                    : 'linear-gradient(to bottom, transparent, rgba(255,255,255,0.88), rgba(125,211,252,0.65), transparent)',
                  ...(isMobile ? {} : { opacity: 0.92 }),
                  animation: `vehicleSpeedLineRush ${280 + lineIdx * 24}ms ease-out forwards`,
                }}
              />
            );
          })}
        </div>
      )}

      {lensSplash && isInfernoMode && (
        <div
          key={lensSplash.id}
          className="fixed inset-0 pointer-events-none z-[16] overflow-hidden"
          aria-hidden="true"
          style={{
            contain: 'layout style paint',
          }}
        >
          <div
            className="absolute inset-0"
            style={{
              willChange: 'transform, opacity',
              background:
                'radial-gradient(circle at 50% 62%, rgba(251,146,60,0.22) 0%, rgba(239,68,68,0.42) 60%, rgba(127,29,29,0.72) 100%)',
              animation: 'lensFireScreenFlash 1.5s ease-out forwards',
            }}
          />
          <div
            className="absolute inset-x-0 bottom-0 h-48 sm:h-64 flex items-end justify-center pointer-events-none"
            style={{
              willChange: 'transform, opacity',
              animation: 'lensFireFlamesLick 1.45s ease-out forwards',
            }}
          >
            <svg
              viewBox="0 0 1200 400"
              preserveAspectRatio="none"
              className="w-full h-full overflow-visible"
            >
              <path
                d="M0,400 L0,180 Q100,60 180,240 Q260,30 380,220 Q480,80 580,250 Q670,40 790,230 Q890,70 1010,240 Q1120,50 1200,190 L1200,400 Z"
                fill="#b91c1c"
                stroke="#450a0a"
                strokeWidth="8"
              />
              <path
                d="M0,400 L0,220 Q110,120 200,280 Q280,100 400,260 Q500,130 600,290 Q690,100 810,270 Q910,120 1020,280 Q1130,110 1200,240 L1200,400 Z"
                fill="#f97316"
                stroke="#991b1b"
                strokeWidth="5"
              />
              <path
                d="M0,400 L0,270 Q120,190 220,320 Q300,170 420,300 Q520,200 620,330 Q710,180 830,310 Q930,190 1040,320 Q1140,180 1200,290 L1200,400 Z"
                fill="#fef08a"
              />
              <path
                d="M0,400 L0,330 Q140,270 240,360 Q320,260 440,350 Q540,280 640,370 Q730,260 850,350 Q950,270 1060,360 Q1150,270 1200,340 L1200,400 Z"
                fill="#ffffff"
                opacity="0.92"
              />
            </svg>
          </div>
          {INFERNO_EMBERS.map((em, idx) => {
            const scaleFactor = em.s / 12;
            return (
              <div
                key={idx}
                className="absolute"
                style={{
                  left: em.l,
                  top: em.t,
                  transform: `scale3d(${scaleFactor}, ${scaleFactor}, 1)`,
                }}
              >
                <div
                  className="w-3 h-3 rounded-full bg-amber-300"
                  style={{
                    willChange: 'transform, opacity',
                    animation: `lensEmberFloatRise 1.6s ease-out ${em.d} forwards`,
                  }}
                />
              </div>
            );
          })}
        </div>
      )}

      {leafSplash && (
        <div
          key={`leaf-${leafSplash.id}`}
          className="fixed inset-0 pointer-events-none z-[17] overflow-hidden"
          aria-hidden="true"
          style={{ contain: 'layout style paint' }}
        >
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, transparent 56%, rgba(20,83,45,0.12) 86%, rgba(5,46,22,0.22) 100%)',
              animation: 'lensWaterScreenTint 1.05s ease-out forwards',
            }}
          />
          {DISCRETE_BORDER_LEAVES.map((lf, idx) => (
            <div
              key={`lf-${idx}`}
              className="absolute"
              style={{
                left: lf.l,
                top: lf.t,
                transform: `rotate(${lf.rot}deg) scale(${(lf.s * (0.88 + leafSplash.intensity * 0.16)).toFixed(2)})`,
              }}
            >
              <svg
                width="68"
                height="46"
                viewBox="0 0 82 56"
                style={{
                  filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.35))',
                  animation: `lensDropletSlideFade 1.1s ease-out ${lf.d} forwards`,
                }}
              >
                <path
                  d="M6,28 C18,6 54,4 76,28 C54,52 18,50 6,28 Z"
                  fill={lf.c}
                  stroke="#0b0a0e"
                  strokeWidth="3.2"
                  strokeLinejoin="round"
                />
                <path
                  d="M8,28 Q42,26 73,28 M26,27 L34,15 M38,27 L48,14 M50,27 L59,18 M28,28 L37,41 M42,28 L52,42"
                  fill="none"
                  stroke={lf.vein}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          ))}
        </div>
      )}
    </>
  );
});

export const TransientFeedbackBadges = React.memo(function TransientFeedbackBadges({
  playMode,
}: {
  playMode: 'caramelo' | 'moto';
}) {
  const { tr } = useI18n();
  const {
    soulLiberatedBadge,
    dodgeFeedbackBadge,
    biteFeedbackBadge,
    powerHudNotice,
  } = useTransientFxState();

  return (
    <>
      {soulLiberatedBadge !== null && (
        <div
          key={`msg-soul-${soulLiberatedBadge}`}
          className="px-4 py-1 rounded-full bg-gradient-to-r from-[#38bdf8] via-[#2563eb] to-[#0284c7] border-[2.5px] border-[#fef08a] outline outline-[2.5px] outline-[#1f0901] shadow-[0_4px_0_#1f0901,0_0_20px_rgba(56,189,248,0.65)] flex items-center gap-1.5 animate-fade-in"
        >
          <span className="text-xs sm:text-sm">🕊️</span>
          <span
            className="font-fun font-black text-[10.5px] sm:text-xs text-[#fef08a] uppercase tracking-wider whitespace-nowrap"
            style={{
              paintOrder: 'stroke fill',
              WebkitTextStroke: '2.2px #1f0901',
            }}
          >
            {tr('ALMA LIBERTADA • SUBIU AO CÉU!')}
          </span>
        </div>
      )}

      {playMode === 'moto' && dodgeFeedbackBadge !== null && (
        <div
          key={`msg-dodge-${dodgeFeedbackBadge}`}
          className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#38bdf8] via-[#0284c7] to-[#2563eb] text-[#fef08a] px-3.5 py-1 rounded-full border-[2.5px] border-[#1f0901] font-fun font-black text-[11px] sm:text-xs uppercase tracking-wider shadow-[0_3.5px_0_#1e3a8a] animate-fade-in"
        >
          <span>{tr('⚡ ESQUIVA PERFEITA! +120 PTS!')}</span>
        </div>
      )}

      {playMode === 'caramelo' && biteFeedbackBadge && (
        <div
          key={`msg-bite-${biteFeedbackBadge.id}`}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border-[2.5px] border-[#1f0901] font-fun font-black text-[11px] sm:text-xs uppercase tracking-wider animate-fade-in ${
            biteFeedbackBadge.tone === 'perfect'
              ? 'bg-gradient-to-r from-[#38bdf8] via-[#2563eb] to-[#1d4ed8] text-[#fef08a] shadow-[0_3.5px_0_#1e3a8a]'
              : biteFeedbackBadge.tone === 'good'
              ? 'bg-gradient-to-r from-[#fde047] via-[#f59e0b] to-[#f97316] text-[#1f0901] shadow-[0_3.5px_0_#78350f]'
              : biteFeedbackBadge.tone === 'weak'
              ? 'bg-gradient-to-r from-[#fb923c] to-[#ea580c] text-white shadow-[0_3.5px_0_#7c2d12]'
              : 'bg-gradient-to-r from-[#ef4444] to-[#b91c1c] text-[#fef08a] shadow-[0_3.5px_0_#450a0a]'
          }`}
        >
          <span>{tr(biteFeedbackBadge.text)}</span>
        </div>
      )}

      {powerHudNotice && (
        <div
          key={`msg-pwr-${powerHudNotice.id}`}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border-[2.5px] border-[#1f0901] font-fun font-black text-[11px] sm:text-xs uppercase tracking-wider animate-fade-in ${
            powerHudNotice.tone === 'warn'
              ? 'bg-gradient-to-r from-[#fef08a] to-[#f97316] text-[#1f0901] shadow-[0_3.5px_0_#7c2d12]'
              : 'bg-gradient-to-r from-[#38bdf8] via-[#2563eb] to-[#16a34a] text-[#fef08a] shadow-[0_3.5px_0_#1f0901]'
          }`}
        >
          <span
            style={
              powerHudNotice.tone === 'info'
                ? {
                    paintOrder: 'stroke fill',
                    WebkitTextStroke: '2.2px #1f0901',
                  }
                : undefined
            }
          >
            {powerHudNotice.tone === 'info' ? '⚡ ' : '⚠️ '}{tr(powerHudNotice.text)}
          </span>
        </div>
      )}
    </>
  );
});
