import * as THREE from 'three';
import { applyWorldCurvatureToMaterial, worldCurveUniforms } from '../builders';
import { getBrasilToonGradientMap } from './gfx';

// A garoa entra em horários diferentes por bioma. Nada aqui muda a física do pneu.
const storms: Record<string, readonly [number, number, number, number]> = {
  amazonia: [3, 21, 78, .86], pantanal: [7, 19, 86, .74], floripa: [14, 18, 89, .68],
  praia: [31, 13, 110, .48], minas: [24, 16, 98, .56], pampa: [36, 17, 99, .64],
  cerrado: [51, 13, 138, .47], lencois: [62, 12, 156, .38], sertao: [95, 10, 212, .28],
};
const ease = (x: number) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
export function rainAt(id: string, seconds: number) {
  const storm = storms[id];
  if (!storm) return 0;
  const t = (seconds % storm[2]) - storm[0];
  return storm[3] * ease(t / 4) * ease((storm[1] - t) / 5);
}

// Mesmo espaço da pista (11,6 × 45 m). RG = normal tangente, B = rugosidade, A = depressão.
// Sintetizado uma vez por cena. A mesma amostra dá o limite da água e o brilho do solo úmido.
function wetAtlas(compact: boolean) {
  const w = compact ? 64 : 128, h = w * 4;
  const data = new Uint8Array(w * h * 4);
  let seed = 36731;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = 98 + random() * 60;
      data[i+1] = 98 + random() * 60;
      data[i+2] = 170 + random() * 80;
    }
  }
  for (let p = 0; p < 34; p++) {
    const cx = w * (.09 + random() * .82), cy = random() * h;
    const rx = w * (.028 + random() * .117), ry = rx * (.46 + random() * 1.28);
    const skew = random() - .5;
    for (let y = Math.floor(cy-ry); y <= cy+ry; y++) {
      const v = (y-cy)/ry;
      for (let x = Math.max(0, Math.floor(cx-1.6*rx)); x < Math.min(w, cx+1.6*rx); x++) {
        const u = (x-cx)/rx + skew*v;
        const i = (((y+h)%h)*w+x)*4;
        const depth = 1 - u*u - v*v + .13*Math.sin(7*u+3*v) + .11*Math.cos(9*v-u) + .09*random();
        const track = Math.abs(Math.abs((x/w-.5)*11.6) - 1.04);
        const tread = track < .118 && (y*512/h)%5 < 4 ? .36 : 0;
        const water = ease((depth+.14)*1.6) * (1-tread);
        if (water*255 > data[i+3]) {
          data[i+3] = 255*water;
          data[i+2] = 184 - 150*water + random()*24;
        }
      }
    }
  }
  const atlas = new THREE.DataTexture(data,w,h);
  atlas.wrapT = THREE.RepeatWrapping;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  return atlas;
}

// Camada especular sobre o toon. Reflexão aproximada do céu e da linha das copas, sem câmera extra.
function coat(mat: THREE.Material, atlas: THREE.Texture | null, compact: boolean, forest = false) {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey.bind(mat);
  const wet = { value: atlas ? 0 : 1 }, offset = { value: 0 };
  mat.customProgramCacheKey = () => key() + '|rain-' + Number(!!atlas) + Number(compact) + Number(forest);
  mat.onBeforeCompile = function(shader, renderer) {
    prev.call(this, shader, renderer);
    Object.assign(shader.uniforms, {
      wetAmount: wet, wetOffset: offset, wetTime: worldCurveUniforms.uPalmWindTime,
      wetSun: worldCurveUniforms.uSunWorldPos, wetDay: worldCurveUniforms.uSunActiveOpacity,
    });
    if (atlas) shader.uniforms.wetAtlas = { value: atlas };
    shader.vertexShader = 'varying vec2 wetLocal;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nwetLocal = position.xy;');
    shader.fragmentShader = `
      varying vec2 wetLocal;
      uniform float wetAmount, wetOffset, wetTime, wetDay;
      uniform vec3 wetSun;
      ${atlas ? 'uniform sampler2D wetAtlas;' : ''}
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      ${forest ? 'outgoingLight *= vec3(.49,.41,.46);' : ''}
      float moisture = ${forest ? 'max(.72,wetAmount)' : 'wetAmount'};
      if (moisture > 0.001 && vCameraDepth < 53.0) {
        vec2 wp = wetLocal + vec2(0.,wetOffset);
        ${atlas ? 'vec4 packWet = texture2D(wetAtlas,vec2(wp.x/11.6+.5, wp.y/45.));'
          : 'vec4 packWet = vec4(.5,.5,.18,1.);'}
        float amount = moisture * (1.-smoothstep(28.,53., vCameraDepth));
        float pool = smoothstep(.09,.62,packWet.a * amount);
        float rough = mix(.71, packWet.b, amount);
        vec2 ripple = (packWet.rg-.5)*.16;
        ${compact ? '' : `
          vec2 cell = fract(wp*1.35)-.5;
          float d = length(cell);
          float pulse = fract(wetTime*1.6 + dot(floor(wp*1.35),vec2(.23,.57)));
          ripple += cell * .24 * (1.-pulse) * (1.-smoothstep(.0,.055,abs(d-pulse*.44)));
        `}
        vec3 n = normalize(vec3(ripple.x,1.,ripple.y));
        vec3 viewDir = normalize(cameraPosition-vCurvedWorldPos);
        vec3 reflected = reflect(-viewDir,n);
        float edge = abs(reflected.x);
        float canopy = smoothstep(.17,.52,edge + .11*sin(wp.y*1.9) + .07*cos(wp.x*8.) - reflected.y*.32);
        vec3 waterSky = mix(uHorizonFogSkyTint,vec3(.23,.62,.92)*(.16+.84*wetDay),.42);
        vec3 env = mix(waterSky,vec3(.026,.085,.066)*(.3+.7*wetDay),canopy*.84);
        float fr = 1.-clamp(dot(viewDir,n),0.,1.);
        float fr2 = fr*fr;
        float fresnel = .02 + .98*(fr2*fr2*fr);
        float specDot = max(dot(reflected,${forest ? 'normalize(vec3(.32,.31,-1.))' : 'normalize(wetSun)'}),0.);
        float shine = ${compact ? 'specDot*specDot*specDot*specDot*specDot*specDot*specDot*specDot' : 'pow(specDot,mix(115.,8.,rough))'};
        outgoingLight *= 1.-amount*(.1+.16*packWet.a);
        outgoingLight = mix(outgoingLight,env,pool*(.32+.52*fresnel)*(1.-rough*.6));
        outgoingLight += vec3(1.,.86,.62)*wetDay*shine*pool*(1.-rough)*${forest ? "2.35" : ".52"};
      }
      #include <opaque_fragment>`);
  };
  return {wet,offset};
}

export function createRoadWeather(mat: THREE.Material, mapId: string, compact: boolean) {
  const atlas = wetAtlas(compact);
  const {wet,offset} = coat(mat, atlas, compact, mapId === 'amazonia');
  let elapsed = 0;
  return {
    update(dt: number, reset: boolean) {
      if (reset) { elapsed = 0; wet.value = offset.value = 0; }
      elapsed += dt;
      const rain = rainAt(mapId,elapsed);
      wet.value = Math.max(Math.min(1,rain*1.45),wet.value - dt*.036);
      return rain;
    },
    scroll(meters: number) { offset.value = (offset.value+meters)%45; },
    dispose() { atlas.dispose(); },
  };
}

let waterMaterial: THREE.MeshToonMaterial | undefined;
export function buildPuddleSurface() {
  if (!waterMaterial) {
    waterMaterial = new THREE.MeshToonMaterial({ color: 0x4286a0, gradientMap: getBrasilToonGradientMap() });
    applyWorldCurvatureToMaterial(waterMaterial);
    coat(waterMaterial,null,false);
  }
  const geo = new THREE.CircleGeometry(1,36);
  const pos = geo.attributes.position;
  for (let i = 1; i < pos.count; i++) {
    const angle = (i-1)*Math.PI/18;
    const r = 1 + .09*Math.sin(5*angle) + .054*Math.cos(9*angle);
    pos.setXY(i,1.6*r*Math.cos(angle),1.16*r*Math.sin(angle));
  }
  const mesh = new THREE.Mesh(geo,waterMaterial);
  mesh.rotation.x = -Math.PI/2;
  mesh.position.y = .014;
  mesh.receiveShadow = true;
  return mesh;
}
