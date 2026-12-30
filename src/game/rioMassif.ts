import * as THREE from 'three';
import { GLSL_TROPICAL_CINEMATIC_GRADE, worldCurveUniforms } from './builders';

/**
 * MACIÇO DO CORCOVADO CARTOON (Vila/Quebrada `favela` + Orla Copacabana `praia`).
 * Mata Atlântica densa em copas arredondadas + paredões de granito com sulcos verticais.
 * Tudo em 1 única malha estática (1 draw call, zero alocação no loop): os 4 tons toon e o
 * contorno de tinta de cada copa/paredão são resolvidos no fragment shader (sem casco extra).
 */

const FOREST_TINTS: ReadonlyArray<readonly [number, number, number]> = [
  [1.0, 1.0, 1.0],
  [0.86, 0.98, 0.94],
  [1.1, 1.06, 0.86],
  [0.92, 1.06, 0.9],
  [1.04, 0.96, 0.92],
];

const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const bump = (x: number, c: number, w: number) => Math.exp(-((x - c) * (x - c)) / (2 * w * w));

/** Silhueta da serra (altura local da copa em função de X). */
function forestRidgeY(x: number): number {
  return (
    9.5 +
    18.5 * bump(x, -3, 17) +
    9.5 * bump(x, -30, 15) +
    8.0 * bump(x, 27, 17) +
    7.5 * bump(x, -66, 20) +
    5.5 * bump(x, 62, 22) +
    1.3 * Math.sin(x * 0.31) +
    0.9 * Math.sin(x * 0.73 + 1.3)
  );
}

class MassifWriter {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly tint: number[] = [];
  readonly kind: number[] = [];

  tri(p: readonly number[], n: readonly number[], tint: readonly [number, number, number], kind: number) {
    for (let i = 0; i < 9; i++) {
      this.pos.push(p[i]);
      this.nor.push(n[i]);
    }
    for (let i = 0; i < 3; i++) {
      this.tint.push(tint[0], tint[1], tint[2]);
      this.kind.push(kind);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(this.tint), 3));
    g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(this.kind), 1));
    g.computeBoundingSphere();
    return g;
  }
}

function addCanopyBlob(
  w: MassifWriter,
  template: Float32Array,
  x: number,
  y: number,
  z: number,
  r: number,
  sy: number,
  yaw: number,
  tint: readonly [number, number, number],
) {
  const cs = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const p = new Array<number>(9);
  const n = new Array<number>(9);
  for (let i = 0; i < template.length; i += 9) {
    let cz = 0;
    let cy = 0;
    for (let k = 0; k < 3; k++) {
      const tx = template[i + k * 3];
      const ty = template[i + k * 3 + 1];
      const tz = template[i + k * 3 + 2];
      const rx = tx * cs + tz * sn;
      const rz = -tx * sn + tz * cs;
      p[k * 3] = x + rx * r;
      p[k * 3 + 1] = y + ty * r * sy;
      p[k * 3 + 2] = z + rz * r;
      const ny = ty / sy;
      const len = Math.hypot(rx, ny, rz) || 1;
      n[k * 3] = rx / len;
      n[k * 3 + 1] = ny / len;
      n[k * 3 + 2] = rz / len;
      cz += n[k * 3 + 2];
      cy += n[k * 3 + 1];
    }
    // A serra só é vista de frente: descarta a casca traseira/inferior (metade dos triângulos)
    if (cz < -0.75 || cy < -1.9) continue;
    w.tri(p, n, tint, 0);
  }
}

/** Paredão de granito em colunas verticais facetadas (kind = 1). */
function addGraniteDome(
  w: MassifWriter,
  o: { x: number; z: number; y0: number; y1: number; r0: number; r1: number; seed: number; tint: readonly [number, number, number] },
) {
  const seg = 30;
  const rings = 9;
  const rnd = seeded(o.seed);
  const column = Array.from({ length: seg }, () => 0.9 + rnd() * 0.2);
  const pt = (ring: number, s: number): [number, number, number] => {
    const t = ring / rings;
    const a = (s / seg) * Math.PI * 2;
    const dome = Math.sqrt(Math.max(0, 1 - Math.pow(t, 3.4)));
    const radius = (o.r1 + (o.r0 - o.r1) * (1 - t)) * (0.34 + 0.66 * dome);
    const col = column[((s % seg) + seg) % seg];
    const wob = 1 + Math.sin(t * 9 + s * 1.7 + o.seed) * 0.022;
    const rr = radius * col * wob;
    return [o.x + Math.cos(a) * rr, o.y0 + (o.y1 - o.y0) * t, o.z + Math.sin(a) * rr * 0.92];
  };
  const pushTri = (a: number[], b: number[], c: number[]) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    if (nz < -0.3 && ny < 0.6) return;
    w.tri([...a, ...b, ...c], [nx, ny, nz, nx, ny, nz, nx, ny, nz], o.tint, 1);
  };
  for (let ring = 0; ring < rings; ring++) {
    for (let s = 0; s < seg; s++) {
      const a = pt(ring, s), b = pt(ring, s + 1), c = pt(ring + 1, s + 1), d = pt(ring + 1, s);
      pushTri(a, d, b);
      pushTri(b, d, c);
    }
  }
  const top: number[] = [o.x, o.y1 + 0.2, o.z];
  for (let s = 0; s < seg; s++) pushTri(top, pt(rings, s + 1), pt(rings, s));
}

function createMassifMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uWorldCurveY: worldCurveUniforms.uWorldCurveY,
      uWorldCurveX: worldCurveUniforms.uWorldCurveX,
      uCurveStartZ: worldCurveUniforms.uCurveStartZ,
      uLadeiraSlope: worldCurveUniforms.uLadeiraSlope,
      uRoadWindPhase: worldCurveUniforms.uRoadWindPhase,
      uSunsetOrangeMix: worldCurveUniforms.uSunsetOrangeMix,
      uNightDarknessMix: worldCurveUniforms.uNightDarknessMix,
      uInfernoMapMix: worldCurveUniforms.uInfernoMapMix,
      uSunDir: { value: new THREE.Vector3(0.46, 0.74, 0.5).normalize() },
    },
    fog: false,
    vertexShader: `
      uniform float uWorldCurveY;
      uniform float uWorldCurveX;
      uniform float uCurveStartZ;
      uniform float uLadeiraSlope;
      uniform float uRoadWindPhase;
      attribute vec3 aTint;
      attribute float aKind;
      varying vec3 vN;
      varying vec3 vP;
      varying vec3 vW;
      varying vec3 vTint;
      varying float vKind;
      void main() {
        vP = position;
        vTint = aTint;
        vKind = aKind;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        float curveDist = max(0.0, -(wp.z - uCurveStartZ));
        float curveSq = curveDist * curveDist;
        float ladeiraBowl = 4.2 * smoothstep(14.0, 108.0, curveDist) * (1.0 - 0.14 * smoothstep(108.0, 175.0, curveDist));
        float sNear = sin(curveDist * 0.032 + uRoadWindPhase) * 1.95 * smoothstep(16.0, 78.0, curveDist) * uLadeiraSlope;
        float sFar = cos(curveDist * 0.016 - uRoadWindPhase * 0.65) * 1.45 * smoothstep(48.0, 165.0, curveDist) * uLadeiraSlope;
        wp.y -= uWorldCurveY * curveSq * 0.16 + ladeiraBowl * uLadeiraSlope;
        wp.x += uWorldCurveX * curveSq + sNear + sFar;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vN;
      varying vec3 vP;
      varying vec3 vW;
      varying vec3 vTint;
      varying float vKind;
      ${GLSL_TROPICAL_CINEMATIC_GRADE}

      void main() {
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float facing = abs(dot(N, V));
        float ndl = dot(N, uSunDir);
        vec3 col;
        if (vKind > 0.5) {
          // Granito: 4 tons + sulcos verticais pintados + veios claros
          float sway = sin(vP.y * 0.42 + vP.x * 0.35) * 0.55 + sin(vP.y * 1.1) * 0.16;
          float groove = abs(fract((vP.x + sway) * 0.43) - 0.5) * 2.0;
          float fine = abs(fract((vP.x - sway * 0.7) * 1.05 + 0.31) - 0.5) * 2.0;
          float lit = ndl * 0.5 + 0.5 + (groove - 0.5) * 0.16;
          col = vec3(0.330, 0.275, 0.440);
          col = mix(col, vec3(0.475, 0.415, 0.520), step(0.42, lit));
          col = mix(col, vec3(0.600, 0.535, 0.520), step(0.60, lit));
          col = mix(col, vec3(0.735, 0.660, 0.610), step(0.80, lit));
          col = mix(col, vec3(0.225, 0.190, 0.250), (1.0 - smoothstep(0.035, 0.11, groove)) * 0.85);
          col = mix(col, vec3(0.315, 0.270, 0.320), (1.0 - smoothstep(0.03, 0.12, fine)) * 0.45);
          // musgo escorrendo do topo
          float moss = smoothstep(0.55, 0.95, N.y + sin(vP.x * 2.2) * 0.12);
          col = mix(col, vec3(0.255, 0.500, 0.215), moss);
          col *= vTint;
          col = mix(col, vec3(0.110, 0.095, 0.150), (1.0 - smoothstep(0.10, 0.24, facing)) * 0.8);
        } else {
          // Copa: 4 tons com borda de folhagem recortada
          float leaf = sin(vP.x * 2.9 + sin(vP.y * 2.3) * 1.4) * sin(vP.y * 3.3 + vP.z * 1.3 + vP.x * 0.6);
          float leafFine = sin(vP.x * 6.1 - vP.y * 3.7) * sin(vP.y * 6.7 + vP.x * 2.3);
          float lit = ndl * 0.5 + 0.5 + leaf * 0.085 + leafFine * 0.045;
          col = vec3(0.105, 0.190, 0.300);
          col = mix(col, vec3(0.075, 0.370, 0.235), step(0.40, lit));
          col = mix(col, vec3(0.170, 0.545, 0.215), step(0.62, lit));
          col = mix(col, vec3(0.395, 0.715, 0.245), step(0.86, lit));
          col *= vTint;
          col = mix(col, vec3(0.075, 0.075, 0.190), (1.0 - smoothstep(0.16, 0.36, facing + leafFine * 0.05)) * 0.82);
        }
        // Perspectiva aérea suave só na base/laterais distantes (sem lavar o contraste)
        float haze = (1.0 - smoothstep(2.0, 20.0, vP.y)) * 0.16 + smoothstep(38.0, 100.0, abs(vP.x)) * 0.16;
        col = mix(col, vec3(0.36, 0.66, 0.86), haze);
        gl_FragColor = vec4(applyTropicalCinematicGrade(clamp(col, 0.0, 1.0)), 1.0);
      }
    `,
  });
  mat.userData.hasWorldCurvature = true;
  mat.userData.skipColorGrade = true;
  return mat;
}

/**
 * @param coastal `true` em Copacabana: a serra termina antes do mar (lado direito livre para a orla).
 */
export function buildRioJungleMassif(coastal = false, compact = false): THREE.Mesh {
  const w = new MassifWriter();
  const r = seeded(20261224);

  const ico = new THREE.IcosahedronGeometry(1, 1);
  const src = ico.attributes.position.array as Float32Array;
  const template = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    const k = 1 + 0.1 * Math.sin(x * 4.1 + y * 2.7) * Math.cos(z * 3.9 - y * 1.9);
    template[i] = x * k;
    template[i + 1] = y * k;
    template[i + 2] = z * k;
  }
  ico.dispose();

  const xMin = -104;
  const xMax = coastal ? 34 : 104;
  const yBase = -26;

  // 1. Encosta-base escura sob as copas (fecha qualquer fresta entre as árvores)
  const cols = 40;
  const slopeTint: readonly [number, number, number] = [0.7, 0.78, 0.8];
  for (let c = 0; c < cols; c++) {
    const xa = xMin + ((xMax - xMin) * c) / cols;
    const xb = xMin + ((xMax - xMin) * (c + 1)) / cols;
    const ya = forestRidgeY(xa) - 1.6;
    const yb = forestRidgeY(xb) - 1.6;
    const n = [0, 0.35, 0.94, 0, 0.35, 0.94, 0, 0.35, 0.94];
    w.tri([xa, yBase, 20, xb, yBase, 20, xb, yb, -2], n, slopeTint, 0);
    w.tri([xa, yBase, 20, xb, yb, -2, xa, ya, -2], n, slopeTint, 0);
  }

  // 2. Paredões de granito: domo central do Corcovado + ombro esquerdo + laje direita
  addGraniteDome(w, { x: -2.2, z: 1, y0: 12, y1: 42.4, r0: 16.8, r1: 10.4, seed: 5, tint: [1, 1, 1] });
  addGraniteDome(w, { x: -21.5, z: 4, y0: 9, y1: 31.5, r0: 11.4, r1: 7.0, seed: 9, tint: [0.95, 0.94, 0.98] });
  addGraniteDome(w, { x: 15.2, z: 3, y0: 8, y1: 28.5, r0: 9.4, r1: 5.4, seed: 14, tint: [1.02, 0.98, 0.95] });
  if (!coastal) addGraniteDome(w, { x: 47, z: 0, y0: 2, y1: 21.5, r0: 9.5, r1: 5.2, seed: 21, tint: [0.94, 0.95, 1.0] });

  // Keep the rounded crowns on the silhouette. Smaller overlapping lobes are
  // only a few pixels across on entry-level phones.
  const smallIco = compact ? new THREE.IcosahedronGeometry(1, 0) : null;
  const small = smallIco ? smallIco.attributes.position.array as Float32Array : template;
  smallIco?.dispose();
  const tree = (x: number, y: number, z: number, size: number) => {
    const t = FOREST_TINTS[Math.floor(r() * FOREST_TINTS.length)];
    addCanopyBlob(w, template, x, y, z, size, 0.84, r() * 6.28, t);
    addCanopyBlob(w, small, x + size * (0.55 + r() * 0.2), y - size * 0.22, z + size * 0.35, size * 0.66, 0.86, r() * 6.28, t);
    addCanopyBlob(w, small, x - size * (0.5 + r() * 0.25), y - size * 0.16, z + size * 0.4, size * 0.6, 0.86, r() * 6.28, t);
  };

  // 3. Copas em degraus da crista até a base (só a faixa visível acima do casario fica densa)
  const rows = 9;
  for (let row = 0; row < rows; row++) {
    const t = row / (rows - 1);
    const stepX = 4.6 + t * 2.6;
    for (let x = xMin + (row % 2) * stepX * 0.5; x <= xMax; x += stepX) {
      const jx = x + (r() - 0.5) * 1.8;
      const ridge = forestRidgeY(jx);
      const y = ridge - t * 24 + (r() - 0.5) * 1.6;
      const z = -1 + t * 21 + (r() - 0.5) * 1.6;
      // Janela do granito: não cobre a face frontal dos paredões
      const inDome = Math.abs(jx + 2.2) < 13.4 && y > 21.5;
      const inShoulder = Math.abs(jx + 21.5) < 8.2 && y > 18.5;
      const inRight = Math.abs(jx - 15.2) < 6.2 && y > 16.5;
      if (inDome || inShoulder || inRight) continue;
      tree(jx, y, z, 2.7 + r() * 0.9 + t * 0.9);
    }
  }

  // 4. Coroas de mata sobre os paredões (o centro do cume fica livre para o Cristo)
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + r() * 0.2;
    const rad = 6.0 + (i % 3) * 1.5;
    tree(-2.2 + Math.cos(a) * rad, 41.0 - (rad - 6) * 0.62 + r() * 0.5, 1 + Math.sin(a) * rad * 0.8, 1.5 + r() * 0.55);
  }
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2;
    const rad = 2.4 + (i % 2) * 2.6;
    tree(-21.5 + Math.cos(a) * rad, 31.2 - rad * 0.28, 4 + Math.sin(a) * rad * 0.8, 1.7 + r() * 0.5);
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const rad = 1.8 + (i % 2) * 1.8;
    tree(15.2 + Math.cos(a) * rad, 28.4 - rad * 0.3, 3 + Math.sin(a) * rad * 0.8, 1.5 + r() * 0.4);
  }

  const mesh = new THREE.Mesh(w.build(), createMassifMaterial());
  mesh.name = 'Rio_Jungle_Granite_Massif_SingleDraw';
  mesh.userData.hasCartoonOutline = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}
