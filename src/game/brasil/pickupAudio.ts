export type PickupSound = 'coin' | 'heart' | 'magnet' | 'delivery';

const duration = { coin: .185, heart: .32, magnet: .29, delivery: .41 };
const tau = Math.PI * 2;

// Síntese de efeitos curtos em PCM. O mesmo buffer serve para todas as moedas.
export function renderPickup(kind: PickupSound, sampleRate: number) {
  const pcm = new Float32Array(Math.ceil(sampleRate * duration[kind]));
  function ping(start: number, pitch: number, sweep: number, decay: number, gain: number) {
    let phase = 0;
    const first = Math.round(start*sampleRate);
    for (let i=first; i<pcm.length; i++) {
      const t = (i-first)/sampleRate;
      phase += tau*(pitch + sweep*Math.exp(-t*35))/sampleRate;
      const attack = Math.min(1,t/.003);
      const release = Math.min(1,(pcm.length-i-1)/(sampleRate*.018));
      pcm[i] += gain*attack*release*Math.exp(-decay*t)*Math.sin(phase);
    }
  }
  switch (kind) {
    case 'coin':
      ping(0,965,-320,28,.132);
      ping(.004,2160,85,63,.045);
      ping(.032,1450,-65,22,.086);
      break;
    case 'heart':
      ping(0,490,-185,15,.115);
      ping(.078,735,-170,15,.115);
      ping(.082,1470,-110,24,.028);
      break;
    case 'magnet':
      ping(0,1070,-870,13,.087);
      ping(.025,1081,-815,14,.06);
      ping(.114,1575,85,21,.046);
      break;
    case 'delivery':
      ping(0,704,-90,15,.12);
      ping(.055,1055,-30,13,.095);
      ping(.136,1408,-45,15,.07);
      ping(.138,2819,15,34,.017);
      break;
  }
  return pcm;
}

export class RegionalPickups {
  private readonly buffers = new Map<PickupSound,AudioBuffer>();
  private lastCoin = -1;
  private streak = 0;

  play(ctx: AudioContext, out: AudioNode, kind: PickupSound, value: number) {
    const now = ctx.currentTime;
    let rate = 1;
    if (kind === 'coin') {
      const gap = now-this.lastCoin;
      if (gap >= 0 && gap < .052) return;
      this.streak = gap >= 0 && gap < .38 ? Math.min(4,this.streak+1) : 0;
      this.lastCoin = now;
      const weight = value >= 200 ? .13 : value >= 100 ? .085 : value >= 50 ? .045 : 0;
      rate += this.streak*.037 + weight;
    }
    let buffer = this.buffers.get(kind);
    if (!buffer) {
      const samples = renderPickup(kind,ctx.sampleRate);
      buffer = ctx.createBuffer(1,samples.length,ctx.sampleRate);
      buffer.getChannelData(0).set(samples);
      this.buffers.set(kind,buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(out);
    source.start(now);
  }
}
