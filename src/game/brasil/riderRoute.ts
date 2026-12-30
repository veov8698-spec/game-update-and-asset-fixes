// Faixas 0, 1, 2 e duas amostras adicionais nas bordas do acostamento.
// O referencial é o da pista, antes da curva visual aplicada pelo renderer.
const MAX_TRACKED = 48;
const HORIZON = 2.1;
const STEP = 1 / 24;

export function gatorJumpPhase(riderZ: number, gatorZ: number, speed: number) {
  return (riderZ - gatorZ) / Math.max(5.5, speed * 0.46);
}

export function gatorJumpHeight(phase: number) {
  return 2.12 * Math.max(0, 1 - phase * phase);
}

export class RiderRoute {
  /** obstáculos do quadro: x, hw, delta(z), hd, velocidade de aproximação, vx (pool fixo, sem alocação) */
  private readonly seen = new Float32Array(MAX_TRACKED * 6);
  private count = 0;
  private readonly impact = new Float32Array(3);
  private lateralVelocity = 0;
  private lastX = 0;
  private readonly risk = new Float32Array(5);
  private readonly arrival = new Float32Array(5);
  private readonly targets = new Float32Array(5);
  private x = 0;
  private z = 0;
  private speed = 0;
  private hold = 0;
  private blocked = 0;
  private currentArrival = Infinity;
  brake = 0;
  urgency = 0;
  bump = false;
  jumpHeight = 0;
  jumpPitch = 0;
  private touching = false;
  private wasTouching = false;

  constructor(laneWidth: number) {
    this.targets.set([-laneWidth, 0, laneWidth, -4.55, 4.55]);
  }

  reset() {
    this.lateralVelocity = 0;
    this.lastX = this.x;
    this.hold = this.blocked = this.brake = this.urgency = 0;
    this.wasTouching = this.bump = false;
    this.jumpHeight = this.jumpPitch = 0;
  }

  begin(x: number, z: number, speed: number) {
    this.x = x;
    this.z = z;
    this.speed = speed;
    this.currentArrival = Infinity;
    this.risk.fill(0);
    this.arrival.fill(Infinity);
    this.touching = false;
    this.count = 0;
    this.jumpHeight = this.jumpPitch = 0;
  }

  beginJump(z: number, speed: number) {
    this.z = z;
    this.speed = speed;
    this.jumpHeight = this.jumpPitch = 0;
  }

  // O ápice acompanha a posição real do jacaré mesmo se a corrida desacelerar.
  observeGator(z: number) {
    const phase = gatorJumpPhase(this.z, z, this.speed);
    if (Math.abs(phase) >= 1) return;
    const height = gatorJumpHeight(phase);
    if (height <= this.jumpHeight) return;
    this.jumpHeight = height;
    this.jumpPitch = 0.22 * Math.sin(Math.PI * phase);
  }

  observe(x: number, z: number, hw: number, hd: number, speed = 0, vx = 0, weight = 1, rough = false) {
    const delta = this.z - z;
    const length = hd + 0.72;
    const closing = this.speed - speed;
    if (delta < -length || delta > 94 || (closing <= 0 && delta > length)) return;
    const t = Math.max(0, (delta - length) / Math.max(0.1, closing));
    if (t > 2.65) return;
    // Limites varridos pelo obstáculo entre a entrada da roda dianteira e a saída da traseira.
    const front = x + vx * t;
    const rear = x + vx * Math.min(t + 0.55, (delta + length) / Math.max(0.1, closing));
    const left = Math.min(front, rear) - hw - 0.72;
    const right = Math.max(front, rear) + hw + 0.72;
    if (this.x >= left && this.x <= right) {
      this.currentArrival = Math.min(this.currentArrival, t);
      if (rough && delta <= length && Math.abs(x - this.x) < hw + 0.42) this.touching = true;
    }
    if (!rough && this.count < MAX_TRACKED) {
      const o = this.count++ * 6;
      this.seen[o] = x;
      this.seen[o + 1] = hw + 0.54; // largura da moto + folga
      this.seen[o + 2] = delta;
      this.seen[o + 3] = length + 0.25;
      this.seen[o + 4] = closing;
      this.seen[o + 5] = vx;
    }
    const cost = weight * (24 + 45 / (t + 0.12));
    for (let i = 0; i < 5; i++) {
      const target = this.targets[i];
      // Uma faixa distante pode estar livre, mas exigir passar dentro de outro veículo.
      const travel = Math.abs(target - this.x);
      const progress = Math.min(1, t / (0.18 + travel * 0.13));
      const path = this.x + (target - this.x) * progress * progress * (3 - 2 * progress);
      const direct = target >= left && target <= right;
      const crosses = left > this.x && left < target || right < this.x && right > target;
      const blocked = crosses && path >= left && path <= right;
      if (direct || blocked) {
        this.risk[i] += cost;
        this.arrival[i] = Math.min(this.arrival[i], t);
      }
    }
  }

  /**
   * Instante (s) em que a moto bateria se escolhesse esta faixa, simulando a mesma mola
   * amortecida do jogo contra a posição futura de cada obstáculo. Infinity = caminho livre.
   */
  private rollout(target: number): number {
    let x = this.x;
    let v = this.lateralVelocity;
    const k = 62;
    const damping = 1.88 * Math.sqrt(k);
    for (let t = STEP; t <= HORIZON; t += STEP) {
      v += ((target - x) * k - v * damping) * STEP;
      v = Math.max(-9.4, Math.min(9.4, v));
      x += v * STEP;
      for (let i = 0; i < this.count; i++) {
        const o = i * 6;
        if (Math.abs(this.seen[o + 2] - this.seen[o + 4] * t) >= this.seen[o + 3]) continue;
        if (Math.abs(x - (this.seen[o] + this.seen[o + 5] * t)) < this.seen[o + 1]) return t;
      }
    }
    return Infinity;
  }

  choose(current: number, dogX: number, dt: number, canChange: boolean, danger: number[]) {
    this.bump = this.touching && !this.wasTouching;
    this.wasTouching = this.touching;
    this.hold = Math.max(0, this.hold - dt);
    const trapped = Math.max(this.arrival[0], this.arrival[1], this.arrival[2]) < 1.25;
    this.blocked = trapped ? this.blocked + dt : 0;
    const recover = this.blocked > 0.45;
    // Velocidade lateral estimada a partir do quadro anterior
    if (dt > 0) {
      const measured = (this.x - this.lastX) / dt;
      this.lateralVelocity = Math.abs(measured) <= 10 ? measured : 0;
    }
    this.lastX = this.x;
    for (let i = 0; i < 3; i++) {
      const hit = this.rollout(this.targets[i]);
      // Colisão prevista pesa muito mais que o risco estático; quanto mais cedo, pior.
      this.impact[i] = hit === Infinity ? 0 : 150 + 260 * (1 - hit / HORIZON);
    }
    let best = current;
    let score = this.risk[current] * 0.45 + this.impact[current];
    for (let i = 0; i < 3; i++) {
      danger[i] = this.risk[i];
      if (i === current || !canChange || (this.hold > 0 && this.impact[current] === 0 && this.arrival[current] > 1.1)) continue;
      const dogCost = !recover && Math.abs(this.targets[i] - dogX) < 1.65 ? 10 : 0;
      const distance = Math.abs(i - current);
      const candidate = this.risk[i] * 0.45 + this.impact[i] + dogCost + (recover ? 2 : 9) * distance * distance;
      if (candidate + 4 < score) {
        score = candidate;
        best = i;
      }
    }
    // Volta ao centro somente se a travessia e a faixa estiverem livres.
    if (canChange && this.hold === 0 && current !== 1 && best === current &&
        this.risk[1] === 0 && this.impact[1] === 0 && Math.abs(dogX) > 1.65) best = 1;
    if (best !== current) this.hold = 0.34;
    this.urgency = Math.max(0, 1 - this.currentArrival / 1.3);
    const effort = Math.max(0, 1 - this.arrival[best] / 1.65, this.urgency * 0.64);
    this.brake += (effort - this.brake) * (1 - Math.exp(-(effort > this.brake ? 9 : 4) * dt));
    return best;
  }

  shoulderSafe(side: number) {
    return this.arrival[side < 0 ? 3 : 4] > 1.45;
  }
}
