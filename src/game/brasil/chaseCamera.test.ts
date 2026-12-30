import assert from 'node:assert/strict';
import test from 'node:test';
import { ChaseCamera } from './chaseCamera';
import { paintRain, paintWaterBead } from './lensWater';

test('Câmera acompanha os dois modos sem borrar a corrida constante, mesmo a 30 fps', () => {
  const cam = new ChaseCamera();
  for (const fps of [30, 60, 120]) {
    for (const moto of [true, false]) {
      cam.reset();
      for (let i = 0; i < fps * 2; i++) cam.step(1 / fps, 34, 0, 0, moto, false, false);
      assert.equal(cam.blur, 0);
      assert.ok(cam.pull > 0.35 && cam.pull < 0.49);
      for (let i = 0; i < fps / 4; i++) cam.step(1 / fps, 34, 12, 0, moto, false, true);
      assert.ok(cam.bank < 0 && cam.bank > -0.033);
      assert.ok(cam.x < 0 && cam.lead > 0);
      assert.ok(cam.blur > 0.1 && cam.blur < 0.47);
      cam.step(1 / fps, 40, -18, 1, moto, true, true);
      assert.ok(cam.pitch < 0 && cam.pull < 1.1);
      for (let i = 0; i < fps; i++) cam.step(1 / fps, 40, 0, 0, moto, false, false);
      assert.ok(cam.blur < 0.03 && Math.abs(cam.bank) < 0.005);
      cam.reset();
      assert.equal(cam.blur + cam.pull + cam.x + cam.bank, 0);
    }
  }
});

test('Chuva em dois planos e gotas com transparência restauram o estado do canvas', () => {
  let strokes = 0, lines = 0, alpha = 0;
  const fake = {
    globalAlpha: 1, save() {}, restore() {}, beginPath() {}, moveTo() {},
    stroke() { strokes++; },
    lineTo(x: number, y: number) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y));
      lines++;
    },
    drawImage() { alpha = this.globalAlpha; },
  };
  const ctx = fake as unknown as CanvasRenderingContext2D;
  paintRain(ctx, 375, 812, 32, 0.8, -8, 1, true);
  assert.equal(strokes, 2);
  assert.ok(lines > 20 && lines <= 64);
  paintWaterBead(ctx, {} as HTMLCanvasElement, 12, 14, 1.15, 1.2, 0.5);
  assert.equal(alpha, 0.5);
  assert.equal(fake.globalAlpha, 1);
});
