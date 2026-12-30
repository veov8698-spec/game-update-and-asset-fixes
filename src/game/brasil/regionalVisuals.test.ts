import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { computeObjectLodAndCulling } from '../rules';
import { frameEntrance } from './entrance';
import { buildRegionalVista } from './relief';
import { buildCanopyRoadLighting } from './gfx';
import { worldCurveUniforms } from '../builders';
import { RegionalPickups, renderPickup } from './pickupAudio';
import { hasLandmark } from './landmarks';
import { BRASIL_MAPS, MENU_ORDER } from './maps';
import { SkyClock } from './regionalSky';
import { buildSceneSlot, sampleRegionalLod } from './scenery';

test('Sol e lua atravessam o horizonte continuamente, com aurora e ocaso distintos', () => {
  const sky = new SkyClock();
  for (const coastal of [true,false]) {
    const start = sky.sample(0,coastal).sun.clone();
    assert.equal(sky.daylight,1);
    assert.equal(sky.night,0);
    const prev = start.clone();
    for (let frame=1; frame<=720; frame++) {
      sky.sample(frame/720,coastal);
      assert.ok(prev.distanceTo(sky.sun)<.005);
      assert.ok(sky.moon.y < 0 || sky.sun.y < 0);
      for (const k of [sky.gold,sky.daylight,sky.night]) assert.ok(k>=0 && k<=1);
      prev.copy(sky.sun);
    }
    assert.ok(start.distanceTo(prev)<1e-6);
    assert.equal(sky.sample(.5).night,1);
    assert.equal(sky.daylight,0);
    assert.equal(sky.sample(.2).dawn,0);
    assert.equal(sky.sample(.8).dawn,1);
  }
});

test('A câmera de ambos os modos evita o baú e termina na pose de jogo sem saltos', () => {
  for (const moto of [true,false]) for (const aspect of [.56,1.78]) {
    const camera = new THREE.PerspectiveCamera(64,aspect,.35,620);
    const look = new THREE.Vector3(), end = new THREE.Vector3(0,2,4), aim = new THREE.Vector3(0,1,-32);
    const dog = new THREE.Vector3(0,0,3.39), bike = new THREE.Vector3(0,0,1.35);
    const prev = new THREE.Vector3(), facing = new THREE.Quaternion();
    for (let i=0; i<=240; i++) {
      const p = i/240;
      dog.z = 3.39 * (1-p)**2.35;
      bike.z = moto ? 2.65*(1-p)**2.35 : -12.6 + 13.95*(1-p)**2.35;
      frameEntrance(camera,look,end,aim,dog,bike,p,moto,68);
      if (i) {
        assert.ok(camera.position.distanceTo(prev)<.22);
        assert.ok(camera.quaternion.angleTo(facing)<.075);
      } else if (!moto) assert.ok(Math.abs(camera.position.x-bike.x)>1.85);
      prev.copy(camera.position);
      facing.copy(camera.quaternion);
    }
    assert.ok(end.distanceTo(camera.position)<1e-6);
    assert.ok(aim.distanceTo(look)<1e-6);
    assert.ok(Math.abs(camera.fov-68)<.03);
  }
});

test('Nove GLBs com base zero, cor por vértice e uma primitiva cada', () => {
  assert.equal(MENU_ORDER.length,9);
  for (const id of MENU_ORDER) {
    const data = readFileSync('public/models/marco_'+id+'.glb');
    assert.equal(data.toString('utf8',0,4),'glTF');
    assert.ok(data.length<64000);
    const glb = JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
    assert.equal(glb.meshes.length,1);
    assert.equal(glb.meshes[0].primitives.length,1);
    const primitive = glb.meshes[0].primitives[0];
    assert.ok('COLOR_0' in primitive.attributes);
    assert.ok(Math.abs(glb.accessors[primitive.attributes.POSITION].min[1])<.001);
    assert.ok(glb.accessors[primitive.indices].count<=2400);
    const vista = buildRegionalVista(id === 'praia' ? null : BRASIL_MAPS[id]);
    const { material, geometry } = vista.mesh;
    assert.ok(material instanceof THREE.MeshToonMaterial);
    assert.equal(material.map,null);
    assert.ok(geometry.index!.count/3<=4608);
    const pos = geometry.getAttribute('position');
    assert.ok(Number.isFinite(pos.getY(0)));
    assert.ok(geometry.hasAttribute('reliefDepth'));
    const eco = buildRegionalVista(id === 'praia' ? null : BRASIL_MAPS[id], true);
    assert.ok(eco.mesh.geometry.index!.count < geometry.index!.count * 0.55);
    assert.equal(new Set(eco.mesh.geometry.getAttribute('reliefDepth').array).size, 4);
    eco.dispose();
    const initial = vista.mesh.rotation.y;
    vista.update(360, 2);
    assert.notEqual(vista.mesh.rotation.y, initial);
    assert.equal(vista.mesh.geometry, geometry);
    vista.update(0, 0);
    assert.equal(vista.mesh.rotation.y, initial);
    vista.dispose();
  }
  assert.ok(hasLandmark(2,-1) && !hasLandmark(2,1) && hasLandmark(5,1));
});

test('Sombras e raios de cada bioma são reciclados por grupo com o relógio de iluminação da corrida', () => {
  for (const id of MENU_ORDER) {
    const canopy = buildCanopyRoadLighting(id, true);
    assert.equal(canopy.children.length, id === 'amazonia' ? 3 : 2);
    assert.equal(Boolean(canopy.getObjectByName('CanopyRoadShadows')), id === 'amazonia');
    canopy.update(180 * 1000 + 9);
    for (const obj of canopy.children) {
      assert.ok(obj instanceof THREE.Mesh || obj instanceof THREE.Points);
      const mat = obj.material as THREE.ShaderMaterial;
      assert.equal(mat.uniforms.uTime, worldCurveUniforms.uPalmWindTime);
      assert.equal(mat.uniforms.uDay, worldCurveUniforms.uSunActiveOpacity);
      assert.equal(mat.uniforms.uLoopScrollZ.value, 9);
      assert.equal(mat.depthWrite, false);
      if (obj instanceof THREE.Points) continue;
      const centers = obj.geometry.getAttribute('aPatchZ');
      assert.equal(centers.count, obj.geometry.getAttribute('position').count);
      for (let i = 0; i < centers.count; i++) {
        assert.equal(centers.getX(i), centers.getX(i - i % 4));
      }
    }
    canopy.dispose();
  }
});

test('Efeitos de coleta têm ataque e saída suaves, com margem para sobreposição', () => {
  for (const rate of [44100,48000]) {
    for (const kind of ['coin','magnet','heart','delivery'] as const) {
      const pcm = renderPickup(kind,rate);
      let peak = 0;
      for (const sample of pcm) peak = Math.max(peak,Math.abs(sample));
      assert.ok(peak > .04 && peak < .3);
      assert.ok(Math.abs(pcm[0]) < 1e-6 && Math.abs(pcm[pcm.length-1]) < 1e-6);
    }
  }
});

test('Moedas simultâneas compartilham buffer e a sequência reinicia após a pausa', () => {
  const rates: number[] = [];
  let buffers = 0;
  const ctx = {
    currentTime: 0, sampleRate: 48000,
    createBuffer(_channels: number, n: number) {
      buffers++;
      return { getChannelData: () => new Float32Array(n) };
    },
    createBufferSource() {
      const playbackRate = { value: 1 };
      return { playbackRate, connect() {}, start() { rates.push(playbackRate.value); } };
    },
  };
  const pickups = new RegionalPickups();
  for (const time of [1,1.025,1.14,1.61]) {
    ctx.currentTime = time;
    pickups.play(ctx as unknown as AudioContext, {} as AudioNode, 'coin', 10);
  }
  assert.equal(buffers,1);
  assert.equal(rates.length,3);
  assert.ok(rates[1] > rates[0]);
  assert.equal(rates[2],rates[0]);
});

test('LOD reutiliza o mesmo objeto e preserva os limites da corrida', () => {
  const scratch = computeObjectLodAndCulling(0);
  for (let z=-190; z<=80; z+=.25) {
    assert.equal(sampleRegionalLod(scratch,z,152,14.5), scratch);
    assert.deepEqual(scratch, computeObjectLodAndCulling(z,0,152,14.5));
  }
});

test('Trechos móveis têm margens contínuas, terreno sem contorno e casco BackSide', () => {
  for (const cfg of Object.values(BRASIL_MAPS)) {
    let prev: number[] | undefined;
    for (const v of [0,1]) {
      const slot = buildSceneSlot(cfg,v,'left',undefined,true);
      assert.ok(!slot.children.some(c=>c instanceof THREE.LineSegments));
      assert.ok(slot.children.some(c=>c instanceof THREE.Mesh && c.userData.isOutlineMesh && c.material.side===THREE.BackSide));
      const terrain = slot.children.find(c=>c instanceof THREE.Mesh && c.geometry.type==='PlaneGeometry' && !c.userData.isOutlineMesh) as THREE.Mesh;
      const { position:p, color:c } = terrain.geometry.attributes;
      const edge:number[] = [];
      for (let i=0; i<p.count; i++) {
        if (Math.abs(p.getZ(i))>7.79) edge.push(p.getY(i),c.getX(i),c.getY(i),c.getZ(i));
      }
      assert.ok(edge.length>0);
      if (prev) assert.deepEqual(edge,prev,cfg.id);
      prev = edge;
      slot.traverse(o=>{ if(o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
  }
});

test('Os trechos regionais registram as bases e alturas das sombras no cenário', () => {
  for (const cfg of Object.values(BRASIL_MAPS)) {
    const types = new Set<string>();
    for (let i=0; i<4; i++) {
      const slot = buildSceneSlot(cfg,i,'right',undefined,true);
      for (const item of slot.userData.casters) {
        assert.ok(item.height > 0 && Number.isFinite(item.x + item.z));
        types.add(item.type);
      }
      slot.traverse(o=>{ if(o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
    assert.ok(types.size>0,cfg.id);
    if (cfg.id==='amazonia') assert.ok(types.has('arch'));
    if (cfg.id==='pampa') assert.ok(types.has('pole'));
  }
});

test('O preset de pôr do sol começa com luz direta e o disco acima do horizonte', () => {
  const clock = new SkyClock();
  for (const coast of [true,false]) {
    clock.sample(.198,coast);
    assert.equal(clock.gold,1);
    assert.equal(clock.dawn,0);
    assert.equal(clock.daylight,1);
    assert.ok(clock.sun.y > .08 && clock.sun.y < .2);
    clock.sample(.5,coast);
    assert.equal(clock.gold,0);
    assert.equal(clock.daylight,0);
  }
});
