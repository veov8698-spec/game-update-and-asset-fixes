import * as THREE from 'three';
import { worldCurveUniforms as curve } from '../builders';
import type { BrasilMapConfig } from './maps';


const smooth = THREE.MathUtils.smoothstep;
const TAU = Math.PI * 2;

export class SkyClock {
  readonly sun = new THREE.Vector3();
  readonly moon = new THREE.Vector3();
  night = 0;
  gold = 0;
  dawn = 0;
  daylight = 1;

  sample(phase: number, coastal = false) {
    const angle = phase * TAU;
    const elevation = Math.cos(angle);
    const drift = Math.sin(angle);
    // Arcos defasados. Os astros passam fisicamente por trás do relevo.
    this.sun.set((coastal ? .095 : 0) + .174 * drift, .41 * elevation + .018, -1).normalize();
    this.moon.set(-.19 * drift - .055, -.35 * elevation - .038, -1).normalize();
    this.night = 1 - smooth(elevation, -.47, .09);
    this.dawn = smooth(-drift, .4, .85);
    this.gold = (1 - smooth(Math.abs(elevation - .22), .155, .58)) * (1 - this.night);
    this.daylight = smooth(this.sun.y, -.035, .082);
    return this;
  }
}

const fragmentShader = `
varying vec3 vDir;
varying float repeats;
uniform sampler2D cloudMap;
uniform float starSeed;
uniform vec3 topColor, midColor, horizon, sun, moon;
uniform float dusk, time, night, gold, size, cover, daylight, cloudMix;

vec3 clouds(vec3 sky, vec4 paint, float light, float density) {
  float luma = dot(paint.rgb, vec3(.24,.63,.13));
  vec3 color = mix(paint.rgb, vec3(.65,.87,1.) * luma, .12);
  vec3 sunset = mix(vec3(.16,.09,.26),vec3(1.,.69,.35),luma);
  // Bases em sombra e bordas incandescentes no ocaso.
  vec3 copper = mix(vec3(.073,.009,.012),vec3(.74,.089,.012),smoothstep(.05,.73,luma));
  copper += vec3(.58,.22,.024)*smoothstep(.58,.99,luma)*(.48+light);
  sunset = mix(sunset,copper,dusk);
  vec3 moonlit = mix(vec3(.016,.032,.089),vec3(.18,.26,.52),luma);
  color = mix(mix(color,sunset,gold*(.91+.09*dusk)),moonlit,night);
  color += luma * light * mix(vec3(.27,.21,.13),vec3(.13,.23,.38),night);
  return mix(sky,color,paint.a*density*cloudMix);
}
void main(){
  vec3 d = normalize(vDir);
  float h = max(0., d.y);
  float u = atan(d.x, -d.z) * .15915494 + .5;
  vec3 col = mix(horizon, midColor, smoothstep(.0,.32,h));
  col = mix(col, topColor, smoothstep(.18,.78,h));
  col = mix(col,mix(vec3(1.,.16,.009),vec3(.14,.014,.033),smoothstep(.04,.66,h)),dusk*.58);
  // Repetição espelhada em pares, sem emenda ao girar a câmera.
  float drift = sin(time*.043)*.078;
  vec2 uv = vec2(.5+(u-.5)*repeats, h*1.44+.015);
  float fade = smoothstep(.0,.065,h) * (1. - smoothstep(.55,.685,h));
  if (night > .01) {
    // Campo periódico na longitude. O ponto e seu halo mantêm bordas redondas em telas estreitas.
    vec2 field = vec2(u*148., h*23.56);
    vec2 cell = floor(field);
    cell.x = mod(cell.x,148.);
    vec3 hash = fract(vec3(cell.xyx + starSeed)*vec3(.1031,.1030,.0973));
    hash += dot(hash,hash.yzx+33.33);
    vec3 rnd = fract((hash.xxy+hash.yzz)*hash.zyx);
    vec2 delta = fract(field)-.18-.64*rnd.xy;
    float dist = length(delta);
    float width = clamp(fwidth(field.y)*.52,.014,.084);
    float star = (1.-smoothstep(.0,.046+width,dist))*(.4+.55*rnd.z);
    star += .19*(1.-smoothstep(.0,.162,dist));
    star *= smoothstep(.65,.8,rnd.z)*(.87+.13*sin(time*1.4+cell.y+cell.x));
    col += vec3(.85,.95,1.)*star*night*smoothstep(.06,.24,h)*(1.-smoothstep(.92,1.,h));
  }
  vec3 sd = d - sun;
  float sr = length(sd);
  float mr = length(d-moon);
  float radius = size * (1.+.24*gold);
  float halo = max(0., 1.-sr*2.3);
  float moonGlow = max(0., 1.-mr*3.2);
  float light = halo*halo*daylight + moonGlow*moonGlow*night;
  vec3 amber = mix(vec3(1.,.97,.82), vec3(1.,.29,.032), gold);
  if (sr < .63 && daylight > .0) {
    // Leques assimétricos de luz, sem pós-processamento de tela.
    vec2 a = sd.xy / max(length(sd.xy),.0001);
    vec2 b = vec2(2.*a.x*a.y, a.y*a.y-a.x*a.x);
    vec2 c = vec2(2.*b.x*b.y,b.y*b.y-b.x*b.x);
    float fan = abs(c.x*c.y) * 2.;
    float fine = max(0., 1.-abs(c.x*c.x - c.y*c.y)*12.);
    float beams = (fan*fan*.064 + .024*abs(b.x) + fine*fine*.105) * (1.-smoothstep(.05,.57,sr));
    // Fachos largos e suaves nas frestas das nuvens, com brilho concentrado no disco.
    float rays = .5+.5*sin(9.*atan(a.y,a.x+.00001)+.45*sin(time*.21)+3.*c.x);
    float veil = smoothstep(.04,.22,h)*(1.-smoothstep(.09,.56,sr));
    col += daylight*vec3(1.,.71,.32)*veil*(.025+.16*rays*rays);
    col += dusk*vec3(.85,.15,.017)*exp(-sr*5.);
    col += daylight*amber*(halo*halo*.38 + beams + .63*(1.-smoothstep(radius,radius+.068,sr)));
  }
  col += night*(vec3(.072,.16,.36)*moonGlow*moonGlow
    + vec3(.32,.53,.74)*exp(-max(0.,mr-.046)*38.));
  vec4 farMask = texture2D(cloudMap, vec2(.51+(u-.5)*8.-.37*drift, uv.y*1.68));
  float distant = 1.-smoothstep(.28,.39,h);
  col = clouds(col,farMask,light,.47*distant*fade*cover);
  col = mix(col, amber, .66*(1.-smoothstep(radius,radius+.006,sr))*daylight);
  float sunDisc = (1.-smoothstep(radius-.0016,radius+.0016,sr))*daylight;
  col = mix(col, mix(mix(vec3(1.,.995,.92),vec3(1.,.34,.018),gold),mix(vec3(1.,.998,.94),vec3(1.,.94,.35),dusk),smoothstep(-radius,radius*.74,sd.y)),sunDisc);
  float corona = exp(-max(0.,sr-radius)*39.);
  col += daylight*vec3(.42,.34,.19)*corona;
  if (mr < .052 && night > .0) {
    vec2 p = (d.xy-moon.xy)/.047;
    float disc = 1.-smoothstep(.0455,.048,mr);
    float nz = sqrt(max(0.,1.-dot(p,p)));
    float lit = smoothstep(-.09,.11,dot(vec3(p,nz),vec3(-.64,.31,.66)));
    float rock = sin(14.*p.y+4.*sin(p.x*8.))*cos(p.x*16.+p.y*5.);
    float grain = sin(52.*p.x+sin(p.y*28.))*cos(49.*p.y);
    float maria = 1.-smoothstep(.15,.20,length(p+vec2(.56,.14)));
    maria += 1.-smoothstep(.085,.123,length(p+vec2(.22,.60)));
    maria += .63*(1.-smoothstep(.14,.26,length(p-vec2(-.37,-.32))));
    vec3 stone = vec3(.86,.93,1.)*(.76+.29*nz-.16*maria+.051*rock+.035*grain);
    vec3 lunar = mix(vec3(.11,.21,.36)*(.9-.14*maria),stone,lit);
    lunar += vec3(.18,.29,.4)*(1.-smoothstep(.0,.35,nz));
    col = mix(col,lunar,disc*night);
  }
  vec4 nearMask = texture2D(cloudMap, uv + vec2(drift,0.));
  col = clouds(col,nearMask,light,fade*cover*(1.-.67*light)*(1.-.68*sunDisc));
  // Brilho difuso nas bordas iluminadas, mesmo com o disco parcialmente encoberto.
  col += daylight*vec3(1.,.69,.26)*(.31*corona+.1*exp(-sr*8.));
  gl_FragColor = vec4(col,1.);
  #include <colorspace_fragment>
}`;

export function createRegionalSky(cfg: BrasilMapConfig | null, compact = false, urban = false) {
  let firstCloud = -1;
  const clock = new SkyClock();

  const cloudMap = new THREE.TextureLoader().load(compact
    ? '/images/skies/cumulus_eco.webp' : '/images/skies/cumulus.webp');
  cloudMap.colorSpace = THREE.SRGBColorSpace;
  cloudMap.wrapS = THREE.MirroredRepeatWrapping;
  cloudMap.generateMipmaps = false;
  cloudMap.minFilter = THREE.LinearFilter;
  const top = new THREE.Color(cfg?.zenith ?? 0x006cd6).lerp(new THREE.Color(0x0761cb),.57);
  const mid = new THREE.Color(cfg?.mid ?? 0x00c1fc).lerp(new THREE.Color(0x00bcff),.87);
  const horizon = new THREE.Color(cfg?.horizon ?? 0xfff1d3);
  const fog = new THREE.Color(cfg?.fogColor ?? 0xb6e3f7);
  const dawnTop = new THREE.Color(0x5769bb), dawnMid = new THREE.Color(0xf8abb3), dawnBase = new THREE.Color(0xffe0a5);
  const twilightTop = new THREE.Color(), twilightMid = new THREE.Color(), twilightBase = new THREE.Color();
  const goldTop = new THREE.Color(0x501733), goldMid = new THREE.Color(0xe7470e), goldBase = new THREE.Color(0xff982d);
  const nightTop = new THREE.Color(0x090e33), nightMid = new THREE.Color(0x253774), nightBase = new THREE.Color(0x796eae);
  const nightFog = new THREE.Color(0x444c81);
  const sunDay = new THREE.Color(cfg?.sunColor ?? 0xfff3d9);
  const hemiDay = new THREE.Color(cfg?.hemiSky ?? 0xd6edff);
  const groundDay = new THREE.Color(cfg?.hemiGround ?? 0xe2b690);
  const rimDay = new THREE.Color(cfg?.rimColor ?? 0xfff0c3);
  const moonLight = new THREE.Color(0xb6d9ff), bounce = new THREE.Color(0x66568c);
  const coolFill = new THREE.Color(0x9dbde9);
  const sunsetKey = new THREE.Color(0xffac60);
  const sunsetRim = new THREE.Color(0xffc16f);
  const uniforms = {
    dusk: {value: 0},
    sun: { value: clock.sun.clone() }, moon: { value: clock.moon }, starSeed: { value: (cfg?.seed ?? 2202) % 79 },
    cloudMap: { value: cloudMap }, cloudMix: { value: 0 },
    topColor: { value: top.clone() }, midColor: { value: mid.clone() }, horizon: { value: horizon.clone() },
    size: { value: .036 + .007*(cfg?.sunDisc ?? 1.1) }, cover: { value: .49+.52*(cfg?.cloudCover ?? .68) },
    time: { value: 0 }, gold: { value: 0 }, night: { value: 0 }, daylight: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 vDir; varying float repeats;
      void main(){
        vDir = position;
        repeats = projectionMatrix[0][0] > projectionMatrix[1][1] ? 6. : 4.;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix)*position, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1,32,16), material);
  mesh.name = 'Ceu_Regional';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000; // profundidade máxima, só sombreia o céu ainda visível
  function update(phase: number, elapsed: number, fogColor: THREE.Color, sun: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight, rim: THREE.DirectionalLight) {
    const { night, gold, daylight } = clock.sample(phase, !cfg || cfg.id === 'floripa');
    uniforms.sun.value.copy(clock.sun);
    if (urban) {
      // Mantém o disco solar na abertura entre as fachadas durante o ocaso.
      uniforms.sun.value.x *= .18;
      uniforms.sun.value.normalize();
    }
    if (cfg?.id === 'amazonia') {
      uniforms.sun.value.x += .52;
      uniforms.sun.value.normalize();
    }
    uniforms.time.value = elapsed;
    if (cloudMap.image && firstCloud === -1) firstCloud = elapsed < .1 ? -.5 : elapsed;
    uniforms.cloudMix.value = cloudMap.image ? smooth(elapsed-firstCloud,0,.42) : 0;
    const dusk = gold * (1-clock.dawn);
    uniforms.dusk.value = dusk;
    uniforms.gold.value = gold;
    uniforms.night.value = night;
    uniforms.daylight.value = daylight;
    twilightTop.copy(goldTop).lerp(dawnTop,clock.dawn);
    twilightMid.copy(goldMid).lerp(dawnMid,clock.dawn);
    twilightBase.copy(goldBase).lerp(dawnBase,clock.dawn);
    uniforms.topColor.value.copy(top).lerp(twilightTop,gold).lerp(nightTop,night);
    uniforms.midColor.value.copy(mid).lerp(twilightMid,gold).lerp(nightMid,night);
    uniforms.horizon.value.copy(horizon).lerp(twilightBase,gold).lerp(nightBase,night);
    fogColor.copy(fog).lerp(twilightBase,gold*.78).lerp(nightFog,night);
    curve.uHorizonFogColor.value.copy(fogColor);
    curve.uHorizonFogSkyTint.value.copy(uniforms.horizon.value);
    curve.uSunWorldPos.value.copy(uniforms.sun.value).multiplyScalar(245);
    curve.uSunActiveOpacity.value = daylight;
    curve.uSunsetOrangeMix.value = gold*.76;
    curve.uNightDarknessMix.value = night;
    curve.uWindowEmissiveIntensity.value = .12 + dusk*.62 + night*1.15;
    sun.color.copy(sunDay).lerp(twilightBase,gold).lerp(sunsetKey,dusk).lerp(moonLight,night);
    sun.intensity = (cfg?.sunIntensity ?? 1.92) * (1 - night*.52 + daylight*.12 - dusk*.09);
    sun.position.copy(clock.sun).lerp(clock.moon, night);
    if (cfg?.id === 'amazonia') {
      sun.position.set(57+sun.position.x*32, 32+36*Math.max(0,sun.position.y), -82);
      curve.uSunWorldPos.value.copy(sun.position).normalize().multiplyScalar(245);
    } else sun.position.set(sun.position.x*112, 24 + 95*Math.max(0,sun.position.y), -51);
    hemi.color.copy(hemiDay).lerp(coolFill,.43+.36*dusk).lerp(twilightBase,gold*.09).lerp(moonLight,night);
    hemi.groundColor.copy(groundDay).lerp(bounce,.32 + .68*night);
    hemi.intensity = (cfg?.hemiIntensity ?? 1.45) * (.82 - .09*dusk);
    rim.color.copy(rimDay).lerp(sunsetRim,.32+.68*dusk).lerp(moonLight,night);
    rim.intensity = (cfg?.rimIntensity ?? .68) * (.88 + .45*gold + .32*night);
    return clock;
  }
  return { mesh, update, sunDirection: uniforms.sun.value, dispose() { cloudMap.dispose(); mesh.geometry.dispose(); material.dispose(); } };
}
