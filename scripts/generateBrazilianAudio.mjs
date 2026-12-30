/**
 * Compõe e grava em MP3 as trilhas brasileiras (originais) e efeitos sonoros do jogo.
 * Uso: node scripts/generateBrazilianAudio.mjs
 * Arquivos já existentes NÃO são sobrescritos (use --force para regravar).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Mp3Encoder } from '@breezystack/lamejs';

const SR = 32000;
const TAU = Math.PI * 2;
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Mistura circular: caudas do fim voltam ao começo (loop sem emenda). */
function add(buf, at, dur, gain, fn) {
  const start = Math.floor(at * SR);
  const n = Math.floor(dur * SR);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    buf[(start + i) % buf.length] += fn(t, i) * gain * Math.min(1, i / 60, (n - i) / 200);
  }
}

/* ---------- Instrumentos ---------- */
function pluck(buf, at, midi, dur, gain, bright = 0.5) {
  const period = Math.max(2, Math.round(SR / hz(midi)));
  const ring = Float32Array.from({ length: period }, () => rnd());
  let prev = 0;
  add(buf, at, dur, gain, (t, i) => {
    const k = i % period;
    const v = ring[k];
    ring[k] = (v * bright + prev * (1 - bright)) * 0.996;
    prev = v;
    return v * Math.exp(-t * 2.2);
  });
}
const bass = (b, at, m, d, g) => add(b, at, d, g, (t) => (Math.sin(TAU * hz(m) * t) + 0.3 * Math.sin(TAU * hz(m) * 2 * t)) * Math.exp(-t * 2.5));
const flute = (b, at, m, d, g) =>
  add(b, at, d, g, (t) => {
    const f = TAU * hz(m) * t + Math.sin(TAU * 5.5 * t) * 0.25 * Math.min(1, t * 4);
    return (Math.sin(f) + 0.25 * Math.sin(2 * f) + 0.08 * Math.sin(3 * f) + rnd() * 0.03) * Math.min(1, t * 30) * Math.exp(-t * 0.8);
  });
const sanfona = (b, at, m, d, g) =>
  add(b, at, d, g, (t) => {
    let v = 0;
    for (let h = 1; h <= 7; h++) v += (Math.sin(TAU * hz(m) * h * t) + Math.sin(TAU * hz(m) * 1.006 * h * t)) / (h * 2);
    return v * Math.min(1, t * 25) * (0.85 + 0.15 * Math.sin(TAU * 6 * t));
  });

/* ---------- Percussão ---------- */
const drum = (b, at, f0, f1, d, g, decay = 9) =>
  add(b, at, d, g, (t) => Math.sin(TAU * (f1 * t + ((f0 - f1) / 30) * (1 - Math.exp(-30 * t)))) * Math.exp(-t * decay));
function noise(b, at, d, g, decay, hp = true) {
  let last = 0;
  add(b, at, d, g, (t) => {
    const n = rnd();
    const v = hp ? n - last : (n + last) / 2;
    last = n;
    return v * Math.exp(-t * decay);
  });
}
const metal = (b, at, f, d, g) => add(b, at, d, g, (t) => (Math.sin(TAU * f * t) + 0.6 * Math.sin(TAU * f * 2.76 * t) + 0.3 * Math.sin(TAU * f * 5.4 * t)) * Math.exp(-t * 14));

/* ---------- Harmonia ---------- */
const CHORDS = {
  C: [48, 52, 55], Dm: [50, 53, 57], Em: [52, 55, 59], F: [53, 57, 60], G: [55, 59, 62], Am: [57, 60, 64],
  A7: [57, 61, 64, 67], D7: [50, 54, 57, 60], E7: [52, 56, 59, 62], G7: [55, 59, 62, 65], C7: [48, 52, 55, 58],
  D: [50, 54, 57], A: [57, 61, 64], E: [52, 56, 59], Bm: [59, 62, 66], Bb: [58, 62, 65],
};

/** Melodia: motivos rítmicos repetidos sobre notas do acorde (forma A A B A). */
function melody(chords, bar, step, motifs, play, octave = 24) {
  chords.forEach((name, i) => {
    const notes = CHORDS[name];
    const section = Math.floor(i / 4) % 4 === 2 ? 1 : 0;
    const motif = motifs[section][i % motifs[section].length];
    motif.forEach(([pos, degree, len]) => {
      const n = notes[((degree % notes.length) + notes.length) % notes.length] + Math.floor(degree / notes.length) * 12;
      play(i * bar + pos * step, n + octave, len * step);
    });
  });
}

const MOTIFS = [
  [
    [[0, 2, 3], [3, 1, 3], [6, 0, 2], [10, 1, 2], [12, 2, 4]],
    [[1, 3, 2], [3, 2, 3], [6, 1, 4], [11, 2, 2], [14, 1, 2]],
    [[0, 0, 2], [2, 1, 2], [4, 2, 3], [7, 3, 3], [10, 4, 5]],
    [[0, 4, 3], [3, 3, 3], [6, 2, 2], [8, 0, 6]],
  ],
  [
    [[0, 4, 6], [6, 5, 2], [8, 4, 3], [11, 3, 5]],
    [[2, 2, 2], [4, 3, 2], [6, 4, 4], [10, 2, 6]],
  ],
];

function render(bpm, chords, groove) {
  const step = 60 / bpm / 4;
  const bar = step * 16;
  const buf = new Float32Array(Math.round(bar * chords.length * SR));
  chords.forEach((name, i) => groove(buf, i * bar, step, CHORDS[name], i));
  return { buf, bar, step };
}
const PROG = (a, b) => [...a, ...a, ...b, ...a];
const hits = (pattern, fn) => [...pattern].forEach((c, i) => c !== '.' && fn(i, c));

/* ---------- Ritmos ---------- */
function samba(buf, t, s, ch, i, { lead = true } = {}) {
  hits('o...X...o...X...', (k, c) => drum(buf, t + k * s, c === 'X' ? 120 : 90, c === 'X' ? 62 : 55, 0.42, c === 'X' ? 0.62 : 0.3, c === 'X' ? 7 : 16));
  for (let k = 0; k < 16; k++) noise(buf, t + k * s, 0.07, [0.13, 0.05, 0.08, 0.16][k % 4], 55);
  hits('x.xx.x.xx.x.xx.x', (k) => { noise(buf, t + k * s, 0.05, 0.09, 90); metal(buf, t + k * s, 720, 0.05, 0.025); });
  hits('h..h.l.l..h.l...', (k, c) => metal(buf, t + k * s, c === 'h' ? 1100 : 830, 0.18, lead ? 0.07 : 0.04));
  hits('x.x..x.x.x..x.x.', (k) => ch.forEach((n, j) => pluck(buf, t + k * s + j * 0.008, n + 12, 0.28, 0.13, 0.7)));
  bass(buf, t, ch[0] - 12, s * 6, 0.34);
  bass(buf, t + 8 * s, ch[2] - 24, s * 7, 0.34);
  if (i % 4 === 3) hits('............xxxx', (k) => noise(buf, t + k * s, 0.12, 0.2, 30));
}
function bossaSamba(buf, t, s, ch) {
  drum(buf, t, 90, 55, 0.3, 0.3, 14);
  drum(buf, t + 8 * s, 110, 58, 0.4, 0.45, 8);
  for (let k = 0; k < 16; k++) noise(buf, t + k * s, 0.06, k % 2 ? 0.05 : 0.09, 60);
  hits('x..x..x...x..x..', (k) => metal(buf, t + k * s, 1900, 0.03, 0.05));
  hits('x..x..x.x..x..x.', (k) => ch.forEach((n, j) => pluck(buf, t + k * s + j * 0.012, n + 12, 0.6, 0.14, 0.45)));
  bass(buf, t, ch[0] - 12, s * 6, 0.32);
  bass(buf, t + 8 * s, ch[2] - 24, s * 6, 0.32);
}
function funk(buf, t, s, ch, i) {
  hits('k..k..k...k.k...', (k) => drum(buf, t + k * s, 170, 48, 0.4, 0.75, 8));
  hits('....c.......c..c', (k) => { noise(buf, t + k * s, 0.14, 0.24, 28); drum(buf, t + k * s, 320, 190, 0.1, 0.2, 30); });
  hits('..t...t.t.....t.', (k) => drum(buf, t + k * s, 260, 130, 0.18, 0.3, 18));
  for (let k = 0; k < 16; k += 2) noise(buf, t + k * s, 0.04, 0.07, 90);
  hits('b.....b...b..b..', (k) => bass(buf, t + k * s, ch[0] - 12, s * 3, 0.36));
  if (i % 2) hits('......s.s.......', (k) => ch.forEach((n) => sanfona(buf, t + k * s, n + 12, s * 1.4, 0.05)));
}
function forro(buf, t, s, ch) {
  hits('z..z...Zz..z...Z', (k, c) => drum(buf, t + k * s, c === 'z' ? 110 : 200, c === 'z' ? 60 : 140, 0.3, c === 'z' ? 0.6 : 0.25, c === 'z' ? 9 : 22));
  for (let k = 0; k < 16; k++) add(buf, t + k * s, k % 4 === 2 ? 0.25 : 0.05, k % 4 === 2 ? 0.055 : 0.035, (x) => (Math.sin(TAU * 4300 * x) + Math.sin(TAU * 6100 * x)) * Math.exp(-x * (k % 4 === 2 ? 12 : 60)));
  hits('..x...x...x...x.', (k) => ch.forEach((n) => sanfona(buf, t + k * s, n + 12, s * 1.6, 0.05)));
  bass(buf, t, ch[0] - 12, s * 6, 0.36);
  bass(buf, t + 7 * s, ch[2] - 24, s * 2, 0.26);
  bass(buf, t + 8 * s, ch[0] - 12, s * 6, 0.32);
}
function sertanejo(buf, t, s, ch) {
  drum(buf, t, 100, 55, 0.3, 0.45, 12);
  drum(buf, t + 8 * s, 100, 55, 0.3, 0.45, 12);
  hits('....x.......x...', (k) => noise(buf, t + k * s, 0.1, 0.14, 35));
  for (let k = 0; k < 16; k += 2) noise(buf, t + k * s, 0.05, 0.05, 80);
  // viola caipira: cordas dobradas em oitava
  hits('x.xxx.x.x.xxx.x.', (k) => {
    const n = ch[k % ch.length] + 12;
    pluck(buf, t + k * s, n, 0.7, 0.16, 0.8);
    pluck(buf, t + k * s + 0.006, n + 12, 0.5, 0.07, 0.8);
  });
  bass(buf, t, ch[0] - 12, s * 7, 0.34);
  bass(buf, t + 8 * s, ch[2] - 24, s * 7, 0.34);
}
function carimbo(buf, t, s, ch) {
  hits('D..d..D.D..d.dd.', (k, c) => drum(buf, t + k * s, c === 'D' ? 150 : 260, c === 'D' ? 80 : 170, 0.3, c === 'D' ? 0.55 : 0.25, 13));
  for (let k = 0; k < 16; k++) noise(buf, t + k * s, 0.08, k % 4 === 2 ? 0.16 : 0.07, 45);
  hits('x..x..x.x..x..x.', (k) => metal(buf, t + k * s, 1500, 0.04, 0.06));
  hits('..x...x...x...x.', (k) => ch.forEach((n) => pluck(buf, t + k * s, n + 12, 0.25, 0.13, 0.6)));
  hits('b..b..b.b..b..b.', (k) => bass(buf, t + k * s, ch[0] - 12, s * 2.6, 0.3));
}

function track(bpm, chords, groove, lead, leadGain, octave) {
  const out = render(bpm, chords, groove);
  if (lead) melody(chords, out.bar, out.step, MOTIFS, (at, m, d) => lead(out.buf, at, m, d, leadGain), octave);
  return out.buf;
}
const viola = (b, at, m, d, g) => { pluck(b, at, m, d + 0.35, g, 0.85); pluck(b, at + 0.008, m - 8, d + 0.3, g * 0.45, 0.8); };

const TRACKS = {
  'public/sounds/menu/aventura_no_samba.mp3': () => track(100, PROG(['C', 'A7', 'Dm', 'G7'], ['F', 'E7', 'Am', 'G7']), samba, flute, 0.17),
  'public/sounds/menu/samba_de_aventura.mp3': () => track(88, PROG(['Am', 'Dm', 'G7', 'C'], ['F', 'Dm', 'E7', 'E7']), bossaSamba, flute, 0.19),
  'public/sounds/vila_bgm_1.mp3': () => track(130, PROG(['Am', 'Am', 'F', 'E7'], ['Dm', 'Am', 'E7', 'E7']), funk, flute, 0.12),
  'public/sounds/regional/forro.mp3': () => track(112, PROG(['A', 'D', 'E7', 'A'], ['D', 'A', 'E7', 'A']), forro, sanfona, 0.1, 12),
  'public/sounds/regional/sertanejo.mp3': () => track(96, PROG(['E', 'A', 'E', 'D'], ['A', 'E', 'D', 'E']), sertanejo, viola, 0.24, 12),
  'public/sounds/regional/carimbo.mp3': () => track(118, PROG(['Dm', 'G', 'Dm', 'A7'], ['F', 'C', 'A7', 'A7']), carimbo, flute, 0.16),
  'public/sounds/inferno_bgm_1.mp3': () => track(138, PROG(['Am', 'Am', 'Dm', 'E7'], ['F', 'G', 'E7', 'E7']), (b, t, s, c, i) => samba(b, t, s, c, i, { lead: false }), sanfona, 0.09, 12),
  'public/sounds/inferno_bgm_2.mp3': () => track(144, PROG(['Dm', 'A7', 'Dm', 'D7'], ['G7', 'C', 'Bb', 'A7']), (b, t, s, c, i) => samba(b, t, s, c, i), sanfona, 0.09, 12),
  'public/sounds/inferno_bgm_3.mp3': () => track(132, PROG(['Em', 'Em', 'D', 'C'], ['Am', 'Em', 'D7', 'Em']), forro, sanfona, 0.11, 12),
};

/* ---------- Efeitos ---------- */
function fx(sec, fn) {
  const buf = new Float32Array(Math.round(sec * SR));
  fn(buf);
  return buf;
}
const horn = (b, at, d, freqs, g) =>
  add(b, at, d, g, (t) => freqs.reduce((v, f) => v + Math.tanh(3 * Math.sin(TAU * f * t)), 0) / freqs.length);
const bark = (b, at) => {
  let phase = 0;
  add(b, at, 0.19, 0.8, (t) => {
    const f = 520 - 1400 * Math.abs(t - 0.05);
    phase += (TAU * f) / SR;
    return Math.tanh(2.5 * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + rnd() * 0.5)) * Math.exp(-t * 13);
  });
};

const EFFECTS = {
  'public/sounds/CACHOROR.mp3': () => fx(0.55, (b) => { bark(b, 0.02); bark(b, 0.27); }),
  'public/sounds/car_honk.mp3': () => fx(0.7, (b) => { horn(b, 0.02, 0.18, [420, 525], 0.5); horn(b, 0.27, 0.36, [420, 525], 0.5); }),
  'public/sounds/truck_horn.mp3': () => fx(1.1, (b) => horn(b, 0.02, 1.0, [155, 196, 233], 0.65)),
  'public/sounds/chuva.mp3': () =>
    fx(6, (b) => {
      noise(b, 0, 0.01, 0, 0);
      let low = 0;
      for (let i = 0; i < b.length; i++) { low += (rnd() - low) * 0.35; b[i] = low * 0.55; }
      for (let i = 0; i < 700; i++) noise(b, Math.abs(rnd()) * 6, 0.02, 0.1 * Math.abs(rnd()), 200);
    }),
  'public/sounds/favela_traffic_ambience.mp3': () =>
    fx(12, (b) => {
      let low = 0;
      for (let i = 0; i < b.length; i++) { low += (rnd() - low) * 0.03; b[i] = low * 0.9; }
      horn(b, 2.1, 0.15, [440, 554], 0.08);
      horn(b, 2.35, 0.25, [440, 554], 0.08);
      horn(b, 8.3, 0.4, [350, 440], 0.06);
      bark(b, 5.2);
      // motoboy passando
      add(b, 6, 3, 0.09, (t) => Math.tanh(4 * Math.sin(TAU * (95 * t + 12 * t * t))) * Math.sin((Math.PI * t) / 3));
    }),
};

const force = process.argv.includes('--force');
for (const [path, make] of Object.entries({ ...TRACKS, ...EFFECTS })) {
  if (!force && existsSync(path)) continue;
  const buf = make();
  let peak = 0;
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const pcm = Int16Array.from(buf, (v) => (v / (peak || 1)) * 29000);
  const encoder = new Mp3Encoder(1, SR, 80);
  const chunks = [];
  for (let i = 0; i < pcm.length; i += 1152) chunks.push(Buffer.from(encoder.encodeBuffer(pcm.subarray(i, i + 1152))));
  chunks.push(Buffer.from(encoder.flush()));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.concat(chunks));
  console.log(path, `${(buf.length / SR).toFixed(1)}s`);
}
