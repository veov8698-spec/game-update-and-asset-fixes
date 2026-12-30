import * as THREE from 'three';

export interface MotionBlurFrameState {
  /** 0..1 — permanece estritamente 0 em movimentação/cruzeiro normal */
  intensity: number;
  /** -1..1 — viés direcional lateral durante curvas rápidas */
  steerBiasX: number;
  /** 0..1 — componente longitudinal/radial de velocidade, arrancada ou sprint */
  radialZoom: number;
}

export interface CinematicCameraUpdateInput {
  dt: number;
  isMotoMode: boolean;
  speed: number;
  playerX: number;
  playerY: number;
  lateralVelocityX: number;
  isJumping: boolean;
  isRolling?: boolean;
  isSprintingOrBoosted?: boolean;
  wheelieBlend?: number;
  /** 0..1: reduz suavemente os offsets físicos durante cutscenes, helicóptero ou câmeras especiais */
  cinematicOverrideBlend?: number;
}

export interface CinematicCameraFrameOutput {
  smoothedPlayerX: number;
  posOffsetX: number;
  posOffsetY: number;
  posOffsetZ: number;
  lookOffsetX: number;
  lookOffsetY: number;
  lookOffsetZ: number;
  /** Inclinação discreta em curvas (rad, máx ~0.042 rad / ~2.4°) */
  rollZ: number;
  /** Oscilação angular longitudinal sutil (rad) */
  pitchX: number;
  /** Oscilação longitudinal física em metros */
  surgeZ: number;
  /** Velocidade normalizada (0..1) para reações ópticas da lente */
  speedRatio: number;
  motionBlur: MotionBlurFrameState;
}

const MAX_BANK_ROLL_RAD = 0.042; // ~2.4 graus: elegante e sem causar desconforto

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(x: number, edge0: number, edge1: number): number {
  if (x <= edge0) return 0;
  if (x >= edge1) return 1;
  const t = (x - edge0) / (edge1 - edge0);
  return t * t * (3 - 2 * t);
}

/**
 * Controlador físico Zero-GC de câmera em 3ª pessoa para Modo Motoboy e Modo Caramelo.
 * Nenhuma alocação por frame: todos os estados e estruturas de saída são pré-alocados.
 */
export class CinematicThirdPersonCamera {
  // Mola criticamente amortecida para X base do jogador
  private xPos = 0;
  private xVel = 0;

  // Lag elástico lateral da câmera e antecipação do lookAt
  private lagXPos = 0;
  private lagXVel = 0;
  private lookLeadXPos = 0;
  private lookLeadXVel = 0;

  // Inclinação lateral (rollZ) criticamente amortecida + impulso de entrada de curva
  private rollPos = 0;
  private rollVel = 0;
  private rollImpulse = 0;
  private prevLateralVelX = 0;

  // Derivada filtrada de velocidade longitudinal + mola de surge/pitch (aceleração e frenagem)
  private prevSpeed = 14;
  private initialized = false;
  private filteredAccel = 0;
  private surgePos = 0;
  private surgeVel = 0;
  private pitchPos = 0;
  private pitchVel = 0;

  // Cadência natural de corrida / suspensão
  private gaitPhase = 0;
  private airBlend = 0;
  private wasJumping = false;
  private prevPlayerY = 0;
  private landingNotifiedThisFrame = false;

  // Mola física amortecida para saltos, aterrissagens e impactos
  private verticalSpringPos = 0;
  private verticalSpringVel = 0;
  private impactSurgeImpulse = 0;
  private impactPitchImpulse = 0;
  private impactBlurImpulse = 0;

  // Enquadramento progressivo de alta velocidade
  private highSpeedBlend = 0;

  // Envelope suavizado de Motion Blur
  private blurIntensity = 0;
  private blurSteerBias = 0;
  private blurRadialZoom = 0;

  // Vetor temporário Zero-GC para acompanhamento criticamente amortecido opcional
  private posVelX = 0;
  private posVelY = 0;
  private posVelZ = 0;
  private lookVelX = 0;
  private lookVelY = 0;
  private lookVelZ = 0;

  private readonly motionBlurOut: MotionBlurFrameState = {
    intensity: 0,
    steerBiasX: 0,
    radialZoom: 0,
  };

  private readonly output: CinematicCameraFrameOutput = {
    smoothedPlayerX: 0,
    posOffsetX: 0,
    posOffsetY: 0,
    posOffsetZ: 0,
    lookOffsetX: 0,
    lookOffsetY: 0,
    lookOffsetZ: 0,
    rollZ: 0,
    pitchX: 0,
    surgeZ: 0,
    speedRatio: 0,
    motionBlur: this.motionBlurOut,
  };

  public reset(initialX = 0, initialSpeed = 14): void {
    this.xPos = initialX;
    this.xVel = 0;
    this.lagXPos = 0;
    this.lagXVel = 0;
    this.lookLeadXPos = 0;
    this.lookLeadXVel = 0;
    this.rollPos = 0;
    this.rollVel = 0;
    this.rollImpulse = 0;
    this.prevLateralVelX = 0;
    this.prevSpeed = initialSpeed;
    this.initialized = false;
    this.filteredAccel = 0;
    this.surgePos = 0;
    this.surgeVel = 0;
    this.pitchPos = 0;
    this.pitchVel = 0;
    this.gaitPhase = 0;
    this.airBlend = 0;
    this.wasJumping = false;
    this.prevPlayerY = 0;
    this.landingNotifiedThisFrame = false;
    this.verticalSpringPos = 0;
    this.verticalSpringVel = 0;
    this.impactSurgeImpulse = 0;
    this.impactPitchImpulse = 0;
    this.impactBlurImpulse = 0;
    this.highSpeedBlend = 0;
    this.blurIntensity = 0;
    this.blurSteerBias = 0;
    this.blurRadialZoom = 0;
    this.posVelX = 0;
    this.posVelY = 0;
    this.posVelZ = 0;
    this.lookVelX = 0;
    this.lookVelY = 0;
    this.lookVelZ = 0;

    this.motionBlurOut.intensity = 0;
    this.motionBlurOut.steerBiasX = 0;
    this.motionBlurOut.radialZoom = 0;

    this.output.smoothedPlayerX = initialX;
    this.output.posOffsetX = 0;
    this.output.posOffsetY = 0;
    this.output.posOffsetZ = 0;
    this.output.lookOffsetX = 0;
    this.output.lookOffsetY = 0;
    this.output.lookOffsetZ = 0;
    this.output.rollZ = 0;
    this.output.pitchX = 0;
    this.output.surgeZ = 0;
    this.output.speedRatio = 0;
  }

  /** Impulso elástico sutil ao iniciar um salto */
  public notifyJump(takeoffStrength = 1): void {
    const s = clamp(takeoffStrength, 0.2, 2.0);
    this.verticalSpringVel += 0.72 * s;
    this.impactPitchImpulse = clamp(this.impactPitchImpulse + 0.008 * s, -0.025, 0.025);
  }

  /** Compressão física amortecida ao tocar o solo após um salto */
  public notifyLanding(impactVy: number): void {
    const mag = clamp(Math.abs(impactVy) / 11.5, 0.18, 1.35);
    this.verticalSpringVel -= 1.85 * mag;
    this.impactPitchImpulse = clamp(this.impactPitchImpulse - 0.014 * mag, -0.028, 0.028);
    this.landingNotifiedThisFrame = true;
  }

  /** Resposta física curta em colisões, raspões, mordidas ou jatos de pressão */
  public notifyImpact(strength: number, lateralDir = 0): void {
    const s = clamp(strength, 0.05, 1.5);
    this.impactSurgeImpulse = clamp(this.impactSurgeImpulse + 0.19 * s, -0.22, 0.32);
    this.verticalSpringVel -= 0.95 * s;
    this.impactPitchImpulse = clamp(this.impactPitchImpulse - 0.016 * s, -0.03, 0.03);
    if (lateralDir !== 0) {
      const dirSign = lateralDir > 0 ? 1 : -1;
      this.rollImpulse = clamp(this.rollImpulse + dirSign * 0.018 * s, -0.032, 0.032);
    }
    if (s >= 0.28) {
      this.impactBlurImpulse = Math.max(this.impactBlurImpulse, clamp((s - 0.2) * 0.62, 0, 0.72));
    }
  }

  public getOutput(): CinematicCameraFrameOutput {
    return this.output;
  }

  public update(input: CinematicCameraUpdateInput): CinematicCameraFrameOutput {
    const dt = clamp(input.dt, 0.0001, 0.05);
    const {
      isMotoMode,
      speed,
      playerX,
      playerY,
      lateralVelocityX,
      isJumping,
    } = input;
    const isRolling = Boolean(input.isRolling);
    const isSprinting = Boolean(input.isSprintingOrBoosted);
    const wheelieBlend = clamp(input.wheelieBlend ?? 0, 0, 1);
    const rigWeight = 1 - clamp(input.cinematicOverrideBlend ?? 0, 0, 1);

    if (!this.initialized) {
      this.initialized = true;
      this.xPos = playerX;
      this.prevSpeed = speed;
      this.prevPlayerY = playerY;
      this.prevLateralVelX = lateralVelocityX;
      this.wasJumping = isJumping;
    }

    // Auto-detecção leve de pouso caso o chamador não tenha disparado notifyLanding no frame
    if (this.wasJumping && !isJumping && !this.landingNotifiedThisFrame) {
      const approxVy = (playerY - this.prevPlayerY) / dt;
      this.notifyLanding(Math.min(-4.2, approxVy));
    }
    if (!this.wasJumping && isJumping) {
      this.notifyJump(0.75);
    }
    this.wasJumping = isJumping;
    this.prevPlayerY = playerY;
    this.landingNotifiedThisFrame = false;

    // 1) Mola criticamente amortecida na posição lateral base (zero overshoot)
    const omegaX = isMotoMode ? 15.5 : 14.5;
    {
      const exp = Math.exp(-omegaX * dt);
      const delta = this.xPos - playerX;
      const temp = (this.xVel + omegaX * delta) * dt;
      this.xVel = (this.xVel - omegaX * temp) * exp;
      this.xPos = playerX + (delta + temp) * exp;
    }

    // Lag elástico sutil na câmera durante curvas + antecipação suave no ponto de olhar (leitura limpa)
    const speedNorm = clamp((speed - 8.0) / 22.0, 0, 1.25);
    const targetLagX = clamp(
      -lateralVelocityX * (isMotoMode ? 0.021 : 0.017) * (0.75 + speedNorm * 0.28),
      -0.17,
      0.17
    );
    {
      const omegaLag = 10.8;
      const exp = Math.exp(-omegaLag * dt);
      const delta = this.lagXPos - targetLagX;
      const temp = (this.lagXVel + omegaLag * delta) * dt;
      this.lagXVel = (this.lagXVel - omegaLag * temp) * exp;
      this.lagXPos = targetLagX + (delta + temp) * exp;
    }

    const targetLookLeadX = clamp(
      lateralVelocityX * (isMotoMode ? 0.046 : 0.036) * (0.8 + speedNorm * 0.25),
      -0.42,
      0.42
    );
    {
      const omegaLead = 13.5;
      const exp = Math.exp(-omegaLead * dt);
      const delta = this.lookLeadXPos - targetLookLeadX;
      const temp = (this.lookLeadXVel + omegaLead * delta) * dt;
      this.lookLeadXVel = (this.lookLeadXVel - omegaLead * temp) * exp;
      this.lookLeadXPos = targetLookLeadX + (delta + temp) * exp;
    }

    // 2) Inclinação lateral discreta e elegante (rollZ, máx ~0.042 rad / ~2.4°)
    const lateralAccelImpulse = clamp((lateralVelocityX - this.prevLateralVelX) / dt, -45, 45);
    this.prevLateralVelX = lateralVelocityX;
    this.rollImpulse = clamp(
      this.rollImpulse * Math.exp(-9.5 * dt) - lateralAccelImpulse * 0.00018,
      -0.022,
      0.022
    );

    const rollSpeedFactor = clamp((speed - 6.0) / 18.0, 0.35, 1.12);
    const baseRollGain = isMotoMode ? 0.037 : 0.029;
    const targetRoll = clamp(
      (-lateralVelocityX / 8.0) * baseRollGain * rollSpeedFactor + this.rollImpulse,
      -MAX_BANK_ROLL_RAD,
      MAX_BANK_ROLL_RAD
    );
    {
      const omegaRoll = 11.2;
      const exp = Math.exp(-omegaRoll * dt);
      const delta = this.rollPos - targetRoll;
      const temp = (this.rollVel + omegaRoll * delta) * dt;
      this.rollVel = (this.rollVel - omegaRoll * temp) * exp;
      this.rollPos = targetRoll + (delta + temp) * exp;
    }

    // 3) Oscilações físicas de aceleração/arrancada e frenagem (surgeZ + pitchX)
    const rawLongAccel = clamp((speed - this.prevSpeed) / dt, -26.0, 26.0);
    this.prevSpeed = speed;
    const accelFilterAlpha = 1 - Math.exp(-7.5 * dt);
    this.filteredAccel += (rawLongAccel - this.filteredAccel) * accelFilterAlpha;

    this.impactSurgeImpulse *= Math.exp(-8.0 * dt);
    this.impactPitchImpulse *= Math.exp(-9.0 * dt);

    const sprintSurge = isSprinting ? (isMotoMode ? 0.14 : 0.18) : 0;
    const targetSurgeZ = clamp(
      this.filteredAccel * (isMotoMode ? 0.025 : 0.020) + sprintSurge + this.impactSurgeImpulse,
      -0.16,
      0.28
    );
    {
      const omegaSurge = 8.4;
      const exp = Math.exp(-omegaSurge * dt);
      const delta = this.surgePos - targetSurgeZ;
      const temp = (this.surgeVel + omegaSurge * delta) * dt;
      this.surgeVel = (this.surgeVel - omegaSurge * temp) * exp;
      this.surgePos = targetSurgeZ + (delta + temp) * exp;
    }

    // 4) Mola vertical amortecida para saltos, pousos e impactos
    {
      const stiffness = 56.0;
      const damping = 13.4; // levemente subamortecido (~0.89) para absorção orgânica sem quicar
      const springForce = -stiffness * this.verticalSpringPos - damping * this.verticalSpringVel;
      this.verticalSpringVel += springForce * dt;
      this.verticalSpringPos += this.verticalSpringVel * dt;
      this.verticalSpringPos = clamp(this.verticalSpringPos, -0.24, 0.18);
    }

    const targetPitchX = clamp(
      this.surgePos * 0.052 + this.verticalSpringPos * 0.058 + this.impactPitchImpulse,
      -0.030,
      0.034
    );
    {
      const omegaPitch = 10.5;
      const exp = Math.exp(-omegaPitch * dt);
      const delta = this.pitchPos - targetPitchX;
      const temp = (this.pitchVel + omegaPitch * delta) * dt;
      this.pitchVel = (this.pitchVel - omegaPitch * temp) * exp;
      this.pitchPos = targetPitchX + (delta + temp) * exp;
    }

    // 5) Balanço natural sutil durante corrida/pilotagem (sem enjoo)
    const targetAirBlend = isJumping ? 1 : 0;
    this.airBlend += (targetAirBlend - this.airBlend) * (1 - Math.exp(-12.0 * dt));
    const groundCadenceWeight =
      (1 - this.airBlend) *
      (isRolling ? 0.35 : 1.0) *
      (1 - wheelieBlend * 0.45) *
      smoothstep(speed, 2.5, 11.0);

    let bobX = 0;
    let bobY = 0;
    if (groundCadenceWeight > 0.005) {
      if (isMotoMode) {
        // Vibração/ondulação suave de suspensão de chassi sobre o asfalto
        const motoFreq = clamp(speed * 0.34, 4.2, 9.4);
        this.gaitPhase = (this.gaitPhase + dt * motoFreq) % (Math.PI * 4);
        const ampY = (0.006 + clamp(speedNorm, 0, 1) * 0.0055) * groundCadenceWeight;
        bobY =
          (Math.sin(this.gaitPhase * 1.6) * 0.7 + Math.sin(this.gaitPhase * 3.1) * 0.3) * ampY;
        bobX = Math.cos(this.gaitPhase * 0.8) * ampY * 0.52;
      } else {
        // Cadência orgânica de passada do Caramelo
        const dogFreq = clamp(speed * 0.45, 5.4, 11.6);
        this.gaitPhase = (this.gaitPhase + dt * dogFreq) % (Math.PI * 4);
        const ampY = (0.011 + clamp(speedNorm, 0, 1) * 0.009) * groundCadenceWeight;
        bobY = Math.sin(this.gaitPhase * 2.0) * ampY;
        bobX = Math.cos(this.gaitPhase) * ampY * 0.55;
      }
    }

    // 6) Enquadramento progressivo em velocidades elevadas (recuo controlado + look-ahead profundo)
    const rawHighSpeed = clamp(
      smoothstep(speed, 15.5, 31.0) + (isSprinting ? 0.22 : 0),
      0,
      1
    );
    this.highSpeedBlend += (rawHighSpeed - this.highSpeedBlend) * (1 - Math.exp(-4.8 * dt));

    const highSpeedPullbackZ = this.highSpeedBlend * (isMotoMode ? 0.54 : 0.40);
    const highSpeedLiftY = this.highSpeedBlend * (isMotoMode ? 0.12 : 0.085);
    const highSpeedLookAheadZ = -this.highSpeedBlend * (isMotoMode ? 6.0 : 4.6);

    // 7) Cálculo integrado de Motion Blur (Zero-GC, intensity = 0 em cruzeiro normal!)
    this.impactBlurImpulse *= Math.exp(-6.8 * dt);
    if (this.impactBlurImpulse < 0.008) this.impactBlurImpulse = 0;

    // Deadzone generosa: em velocidade normal de cruzeiro (<= 20.5) e curvas normais, tudo vale 0!
    const speedBlur = smoothstep(speed, 20.5, 32.5) * 0.70;
    const cornerSpeedGate = smoothstep(speed, isMotoMode ? 16.2 : 17.2, 25.5);
    const cornerBlur =
      smoothstep(Math.abs(lateralVelocityX), isMotoMode ? 4.5 : 5.3, 8.8) *
      cornerSpeedGate *
      (isMotoMode ? 0.46 : 0.34);
    const accelBlur = smoothstep(this.filteredAccel, 5.2, 14.5) * 0.38;
    const sprintBlur = isSprinting ? (isMotoMode ? 0.56 : 0.62) : 0;
    const wheelieBlur =
      wheelieBlend > 0.35
        ? (wheelieBlend - 0.35) * 0.35 * smoothstep(speed, 16.0, 24.0)
        : 0;

    const rawBlurTarget =
      clamp(
        Math.max(speedBlur, sprintBlur) +
          cornerBlur +
          accelBlur +
          wheelieBlur +
          this.impactBlurImpulse,
        0,
        1
      ) * rigWeight;

    const blurRate = rawBlurTarget > this.blurIntensity ? 10.5 : 7.5;
    this.blurIntensity += (rawBlurTarget - this.blurIntensity) * (1 - Math.exp(-blurRate * dt));
    if (this.blurIntensity < 0.03 && rawBlurTarget < 0.02) {
      this.blurIntensity = 0;
    }

    const rawSteerBias = clamp(-lateralVelocityX / 7.5, -1, 1);
    this.blurSteerBias += (rawSteerBias - this.blurSteerBias) * (1 - Math.exp(-11.0 * dt));
    if (this.blurIntensity === 0 && Math.abs(this.blurSteerBias) < 0.02) {
      this.blurSteerBias = 0;
    }

    const rawRadial = clamp(
      Math.max(speedBlur * 1.15, sprintBlur, accelBlur * 1.25, this.impactBlurImpulse * 0.8),
      0,
      1
    );
    this.blurRadialZoom += (rawRadial - this.blurRadialZoom) * (1 - Math.exp(-9.0 * dt));
    if (this.blurIntensity === 0) {
      this.blurRadialZoom = 0;
    }

    this.motionBlurOut.intensity = this.blurIntensity;
    this.motionBlurOut.steerBiasX = this.blurSteerBias;
    this.motionBlurOut.radialZoom = this.blurRadialZoom;

    // Preenche saída pré-alocada (Zero-GC)
    this.output.smoothedPlayerX = this.xPos;
    this.output.posOffsetX = (this.lagXPos + bobX) * rigWeight;
    this.output.posOffsetY = (bobY + this.verticalSpringPos + highSpeedLiftY) * rigWeight;
    this.output.posOffsetZ = (this.surgePos + highSpeedPullbackZ) * rigWeight;
    this.output.lookOffsetX = this.lookLeadXPos * rigWeight;
    this.output.lookOffsetY = (this.pitchPos * 15.5 + bobY * 0.28) * rigWeight;
    this.output.lookOffsetZ = highSpeedLookAheadZ * rigWeight;
    this.output.rollZ = this.rollPos * rigWeight;
    this.output.pitchX = this.pitchPos * rigWeight;
    this.output.surgeZ = this.surgePos * rigWeight;
    this.output.speedRatio = clamp((speed - 10.0) / 22.0, 0, 1);

    return this.output;
  }

  /**
   * Aplica in-place os offsets físicos calculados em `_camTargetPos` e `_camLookAt` (Zero-GC).
   */
  public applyToTargets(
    targetPos: THREE.Vector3,
    targetLookAt: THREE.Vector3,
    weight = 1
  ): void {
    if (weight <= 0.0001) return;
    targetPos.x += this.output.posOffsetX * weight;
    targetPos.y += this.output.posOffsetY * weight;
    targetPos.z += this.output.posOffsetZ * weight;
    targetLookAt.x += this.output.lookOffsetX * weight;
    targetLookAt.y += this.output.lookOffsetY * weight;
    targetLookAt.z += this.output.lookOffsetZ * weight;
  }

  /**
   * Passo completo opcional Zero-GC: move `camera.position` e `currentLookAt` com amortecimento
   * crítico em direção aos alvos e aplica `rollZ` discreto em `camera.up`.
   */
  public stepCameraTransform(
    camera: THREE.PerspectiveCamera,
    currentLookAt: THREE.Vector3,
    targetPos: THREE.Vector3,
    targetLookAt: THREE.Vector3,
    dt: number,
    extraRollZ = 0
  ): void {
    const safeDt = clamp(dt, 0.0001, 0.05);

    // Mola criticamente amortecida para posição 3D da câmera
    const omegaPos = 11.5;
    const expPos = Math.exp(-omegaPos * safeDt);

    const dx = camera.position.x - targetPos.x;
    const tx = (this.posVelX + omegaPos * dx) * safeDt;
    this.posVelX = (this.posVelX - omegaPos * tx) * expPos;
    camera.position.x = targetPos.x + (dx + tx) * expPos;

    const dy = camera.position.y - targetPos.y;
    const ty = (this.posVelY + omegaPos * dy) * safeDt;
    this.posVelY = (this.posVelY - omegaPos * ty) * expPos;
    camera.position.y = targetPos.y + (dy + ty) * expPos;

    const dz = camera.position.z - targetPos.z;
    const tz = (this.posVelZ + omegaPos * dz) * safeDt;
    this.posVelZ = (this.posVelZ - omegaPos * tz) * expPos;
    camera.position.z = targetPos.z + (dz + tz) * expPos;

    // Mola criticamente amortecida mais rápida para o ponto de foco (mantém horizonte firme)
    const omegaLook = 14.0;
    const expLook = Math.exp(-omegaLook * safeDt);

    const ldx = currentLookAt.x - targetLookAt.x;
    const ltx = (this.lookVelX + omegaLook * ldx) * safeDt;
    this.lookVelX = (this.lookVelX - omegaLook * ltx) * expLook;
    currentLookAt.x = targetLookAt.x + (ldx + ltx) * expLook;

    const ldy = currentLookAt.y - targetLookAt.y;
    const lty = (this.lookVelY + omegaLook * ldy) * safeDt;
    this.lookVelY = (this.lookVelY - omegaLook * lty) * expLook;
    currentLookAt.y = targetLookAt.y + (ldy + lty) * expLook;

    const ldz = currentLookAt.z - targetLookAt.z;
    const ltz = (this.lookVelZ + omegaLook * ldz) * safeDt;
    this.lookVelZ = (this.lookVelZ - omegaLook * ltz) * expLook;
    currentLookAt.z = targetLookAt.z + (ldz + ltz) * expLook;

    camera.up.set(this.output.rollZ + extraRollZ, 1, 0).normalize();
    camera.lookAt(currentLookAt);
  }
}
