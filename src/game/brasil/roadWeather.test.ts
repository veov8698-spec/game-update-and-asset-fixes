import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BRASIL_MAPS } from './maps';
import { createContactShadows } from './contactShadows';
import { createRoadWeather, rainAt } from './roadWeather';

test('Chuva regional entra e sai sem salto, com períodos secos em todos os biomas', () => {
  for (const id of [...Object.keys(BRASIL_MAPS), 'praia']) {
    let peak = 0, last = 0;
    for (let t = 0; t < 4600; t++) {
      const value = rainAt(id, t/10);
      assert.ok(value >= 0 && value <= 1 && Math.abs(value-last) < .04);
      peak = Math.max(peak,value);
      last = value;
    }
    assert.ok(peak > .2 && rainAt(id,0) === 0);
  }
  assert.equal(rainAt('favela',10),0);
});

test('A água segue a malha, seca gradualmente e reinicia ao voltar ao menu', () => {
  const mat = new THREE.MeshToonMaterial();
  const weather = createRoadWeather(mat,'amazonia',true);
  const shader = {uniforms: {}, vertexShader:'', fragmentShader:''} as Parameters<typeof mat.onBeforeCompile>[0];
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const {wetAmount,wetOffset,wetAtlas} = shader.uniforms;
  const data = wetAtlas.value.image.data as Uint8Array;
  let wet = 0;
  for (let i=3; i<data.length; i+=4) if (data[i]>150) wet++;
  assert.ok(wet>0 && wet<data.length/12);
  weather.scroll(48);
  assert.equal(wetOffset.value,3);
  assert.ok(weather.update(9,false) > .7);
  assert.equal(weather.update(16,false),0);
  assert.ok(wetAmount.value > 0 && wetAmount.value < 1);
  weather.update(0,true);
  assert.equal(wetAmount.value,0);
  assert.equal(wetOffset.value,0);
  weather.dispose();
  mat.dispose();
});

test('Sombras de contato desaparecem com projeção ativa, salto ou descarte', () => {
  const scene = new THREE.Scene(), a = new THREE.Group(), b = new THREE.Group();
  const contact = createContactShadows(scene);
  contact.update(a,b,false,1);
  assert.deepEqual(scene.children.map(x=>x.visible),[true,true]);
  contact.update(a,b,true,1);
  assert.deepEqual(scene.children.map(x=>x.visible),[false,false]);
  a.position.y = 5;
  contact.update(a,b,false,1);
  assert.deepEqual(scene.children.map(x=>x.visible),[false,true]);
  contact.dispose();
  assert.equal(scene.children.length,0);
});
