// Campo de normais pré-calculado uma única vez. Sem ler o framebuffer do jogo
// ou criar um gradiente por partícula a cada quadro.
const SIZE = 64;
const VARIANTS = 6;
let cached: HTMLCanvasElement | undefined;

export function getWaterNormals() {
  if (cached) return cached;
  const sheet = document.createElement('canvas');
  sheet.width = SIZE * (VARIANTS + 1);
  sheet.height = SIZE;
  const ctx = sheet.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(sheet.width, SIZE);
  const px = image.data;
  for (let row = 0; row < SIZE; row++) {
    const y = (row + 0.5) / SIZE * 2.4 - 1.2;
    for (let col = 0; col < SIZE; col++) {
      const x = (col + 0.5) / SIZE * 2.4 - 1.2;
      const a = Math.atan2(y, x);
      const radius = Math.sqrt(x * x + y * y);
      for (let v = 0; v <= VARIANTS; v++) {
        const r = radius / (1 + 0.065 * Math.sin(3 * a + v) +
          0.031 * Math.sin(5 * a - v * 2) + 0.016 * Math.cos(8 * a + v));
        if (r > 1.03) continue;
        const i = 4 * (row * sheet.width + v * SIZE + col);
        const edge = Math.min(1, (1.03 - r) * 16);
        if (v === VARIANTS) {
          px[i] = 204; px[i + 1] = 236; px[i + 2] = 255;
          px[i + 3] = edge * (25 + 170 * Math.exp(-100 * (r - 0.88) ** 2));
          continue;
        }
        // Luz superior esquerda refletida na calota e cáustica oposta.
        const z = Math.sqrt(Math.max(0, 1 - r * r));
        const light = Math.cos(a + 2.24) * r;
        const specular = Math.pow(Math.max(0, 0.74 * light + 0.67 * z), 42);
        const caustic = Math.exp(-58 * (r - 0.78) ** 2) * Math.max(0, -light);
        const glint = Math.min(1, 1.3 * specular + 0.84 * caustic);
        const rim = Math.exp(-165 * (r - 0.93) ** 2);
        const tint = 1 - rim * 0.9;
        px[i] = 155 * tint + glint * 140;
        px[i + 1] = 30 + 185 * tint + glint * 90;
        px[i + 2] = 52 + 200 * tint + glint * 70;
        px[i + 3] = edge * (10 + 90 * rim + 245 * glint);
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  cached = sheet;
  return sheet;
}

export function paintWaterBead(
  ctx: CanvasRenderingContext2D, sheet: HTMLCanvasElement, id: number,
  radius: number, aspect: number, stretch: number, alpha: number, mark = false,
) {
  const w = 2.4 * radius / Math.sqrt(stretch);
  const h = 2.4 * radius * aspect * stretch;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sheet, (mark ? VARIANTS : id % VARIANTS) * SIZE, 0, SIZE, SIZE,
    -w * 0.5, -h * 0.5, w, h);
  ctx.globalAlpha = 1;
}

// Duas camadas de chuva em perspectiva. Um caminho por plano, sem alocação por gota.
export function paintRain(
  ctx: CanvasRenderingContext2D, width: number, height: number, seconds: number,
  intensity: number, lateral: number, speed: number, compact: boolean,
) {
  const count = compact ? 32 : 62;
  ctx.save();
  ctx.strokeStyle = '#dcf4ff';
  for (let layer = 0; layer < 2; layer++) {
    ctx.lineWidth = 0.75 + layer * 0.5;
    ctx.globalAlpha = (0.24 - layer * 0.055) * intensity;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const time = seconds * (1.24 + layer * 0.6 + (i % 5) * 0.12) + i * 0.618;
      const t = time % 1;
      const seed = (i * 0.75487766 + Math.floor(time) * 0.372 + layer * 0.232) % 1 - 0.5;
      if (Math.abs(seed) < 0.12) continue;
      const x = width * (0.5 + seed * (0.94 + t * speed * 0.38) - t * 0.043);
      const y = height * (t * 1.08 - 0.04);
      const len = (6 + layer * 4 + speed * 5) * (0.6 + t);
      ctx.moveTo(x, y);
      ctx.lineTo(x + len * (seed * speed - 0.12 - lateral * 0.034), y + len);
    }
    ctx.stroke();
  }
  ctx.restore();
}
