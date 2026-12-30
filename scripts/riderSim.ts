// Simulação headless da IA do Motoboy: mesmo planejador e mesma mola do jogo, tráfego aleatório com semente fixa.
// Uso: npx tsx scripts/riderSim.ts
import { RiderRoute } from '../src/game/brasil/riderRoute';

function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
interface O { x: number; z: number; hw: number; hd: number; v: number; vx: number; hit: boolean }

export function simulate(seed: number, seconds = 120, density = 1) {
  const r = rng(seed);
  const route = new RiderRoute(3.15);
  const danger = [0, 0, 0];
  const obs: O[] = [];
  const lanes = [-3.15, 0, 3.15];
  let x = 0, vx = 0, lane = 1, target = 0, spawn = 0, crashes = 0, switches = 0;
  const z = -10, dt = 1 / 60;
  for (let f = 0; f < seconds * 60; f++) {
    const speed = 18 + (f / (seconds * 60)) * 14;
    spawn -= dt;
    if (spawn <= 0) {
      spawn = (0.35 + r() * 0.65) / density;
      const kind = r();
      const L = lanes[Math.floor(r() * 3)];
      if (kind < 0.45) obs.push({ x: L, z: -100, hw: 0.92, hd: 2.2, v: -4 - r() * 8, vx: 0, hit: false });      // carro contramão
      else if (kind < 0.55) obs.push({ x: L, z: -110, hw: 1.3, hd: 5.1, v: -5, vx: 0, hit: false });            // ônibus
      else if (kind < 0.85) obs.push({ x: L, z: -80, hw: 0.8, hd: 0.7, v: 0, vx: 0, hit: false });              // pedra/tronco
      else { const s = r() < 0.5 ? -1 : 1; obs.push({ x: s * 9, z: -60, hw: 0.56, hd: 0.68, v: 0, vx: -s * 3, hit: false }); } // bicho cruzando
    }
    route.begin(x, z, speed);
    for (const o of obs) route.observe(o.x, o.z, o.hw, o.hd, o.v, o.vx);
    const next = route.choose(lane, 0.4, dt, true, danger);
    if (next !== lane) switches++;
    lane = next;
    let tx = lanes[lane] + (lane !== 1 && danger[1] > 18 ? Math.sign(lanes[lane]) * 1.18 : 0);
    if (lane !== 1 && !route.shoulderSafe(lane - 1)) tx = lanes[lane];
    target += (tx - target) * (1 - Math.exp(-(7 + route.urgency * 6) * dt));
    const k = 49 + route.urgency * 46;
    vx += ((target - x) * k - vx * 1.88 * Math.sqrt(k)) * dt;
    vx = Math.max(-9.4, Math.min(9.4, vx));
    x = Math.max(-4.9, Math.min(4.9, x + vx * dt));
    for (let i = obs.length - 1; i >= 0; i--) {
      const o = obs[i];
      o.z += (speed - o.v) * dt - route.brake * 0; // referencial da moto
      o.x += o.vx * dt;
      if (!o.hit && Math.abs(x - o.x) < o.hw + 0.42 && Math.abs(z - o.z) < o.hd + 0.72) { o.hit = true; crashes++; }
      if (o.z > 10) obs.splice(i, 1);
    }
  }
  return { crashes, switches };
}

export function benchmark() {
let c = 0, s = 0;
const N = 60;
for (let i = 1; i <= N; i++) { const res = simulate(i * 97); c += res.crashes; s += res.switches; }
console.log(`corridas=${N} x 120s | batidas/min=${(c / N / 2).toFixed(3)} | trocas de faixa/min=${(s / N / 2).toFixed(1)}`);
return c / N / 2;
}
if (process.argv[1]?.endsWith('riderSim.ts')) benchmark();
