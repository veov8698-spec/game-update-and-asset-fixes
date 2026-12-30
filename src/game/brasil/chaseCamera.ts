const clamp = (x: number, limit = 1) => Math.max(-limit, Math.min(limit, x));
const unit = (x: number) => Math.max(0, Math.min(1, x));

/** Estado exclusivo da câmera de corrida. Unidades em metros e segundos. */
export class ChaseCamera {
  private lastSpeed = -1;
  private phase = 0;
  private stride = 0;
  private turn = 0;
  private cruise = 0;
  private kick = 0;
  private lastTrauma = 0;
  x = 0;
  y = 0;
  pull = 0;
  lead = 0;
  pitch = 0;
  bank = 0;
  blur = 0;
  intensity = 0;
  surge = 0;
  steer = 0;

  reset() {
    this.lastSpeed = -1;
    this.phase = this.stride = this.turn = this.cruise = this.kick = this.lastTrauma = 0;
    this.x = this.y = this.pull = this.lead = this.pitch = this.bank = 0;
    this.blur = this.intensity = this.surge = this.steer = 0;
  }

  step(delta: number, speed: number, lateral: number, trauma: number,
    moto: boolean, airborne: boolean, portrait: boolean) {
    const dt = Math.min(0.065, Math.max(0, delta));
    if (dt === 0) return;
    const fast = 1 - Math.exp(-14 * dt);
    const acceleration = this.lastSpeed < 0 ? 0 : (speed - this.lastSpeed) / dt;
    this.lastSpeed = speed;
    this.intensity = unit(speed / 34);
    this.surge += (clamp(acceleration / 16) - this.surge) * fast;
    this.steer += (clamp(lateral / 10) - this.steer) * fast;
    this.turn += (this.steer - this.turn) * (1 - Math.exp(-7 * dt));
    this.cruise += (unit((speed - 14) / 20) - this.cruise) * (1 - Math.exp(-3 * dt));
    this.kick = Math.min(1, this.kick * Math.exp(-8 * dt) + Math.max(0, trauma - this.lastTrauma));
    this.lastTrauma = trauma;
    this.stride += ((airborne ? 0 : unit(speed / 14)) - this.stride) * fast;
    this.phase = (this.phase + dt * (moto ? 4.4 : 6.5) * (0.7 + this.intensity)) % (2 * Math.PI);
    const wave = Math.sin(this.phase);
    const bounce = Math.sin(2 * this.phase);
    const sway = this.stride * (moto ? 0.013 : 0.024);
    const framing = portrait ? 0.68 : 1;
    this.x = (wave * sway - this.turn * (moto ? 0.16 : 0.11)) * framing;
    this.y = bounce * sway + this.cruise * 0.13 + this.surge * 0.055 - this.kick * 0.12;
    this.pull = this.cruise * (moto ? 0.48 : 0.36) + this.surge * 0.24 + this.kick * 0.28;
    this.lead = this.steer * 0.38 * framing;
    this.pitch = this.surge * (0.11 + wave * 0.045) - this.kick * 0.23;
    this.bank = (-this.turn * (moto ? 0.033 : 0.023) + wave * sway * 0.08) * framing;

    // Um pulso de borda ao manobrar. Mesmo no limite, velocidade constante não desfoca.
    const changing = Math.abs(this.steer - this.turn);
    const pulse = Math.max(changing * 1.4, Math.abs(this.surge), this.kick,
      unit((Math.abs(this.steer) - 0.48) * 1.8) * 0.55);
    const peak = unit(pulse) * this.intensity * (moto ? 0.46 : 0.39);
    this.blur = Math.max(peak, this.blur * Math.exp(-9 * dt));
  }
}
