import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { CARAMELO_CATALOG } from './carameloModelLoader';

test('cada Caramelo tem modelo local e cada FBX tem sua textura', () => {
  for (const spec of CARAMELO_CATALOG) {
    const path = 'public' + spec.glbPath.split('?')[0];
    assert.ok(existsSync(path), spec.id + ' sem modelo em ' + path);
    if (path.endsWith('.fbx')) {
      assert.ok(existsSync(path.replace('.fbx', '_tex.jpg')), spec.id + ' sem textura');
    }
  }
});

test('as 12 roupas do Blender têm malha, textura e pesos do esqueleto', () => {
  for (const key of ['ninja','rei','junino','mago','carnaval','chef','pirata','cangaceiro','selecao','astronauta','novo1','novo2']) {
    const id = 'caramelo_' + key;
    const spec = CARAMELO_CATALOG.find(item => item.id === id);
    assert.equal(spec?.glbPath, '/models/caramelo/' + id + '.glb');
    const buffer = readFileSync('public' + spec.glbPath);
    const gltf = JSON.parse(buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12)));
    const costume = gltf.meshes[0].primitives.find((p: { material: number }) => gltf.materials[p.material].name === 'costume');
    assert.ok(costume, id);
    const { POSITION, JOINTS_0, WEIGHTS_0, TEXCOORD_0 } = costume.attributes;
    for (const attr of [JOINTS_0, WEIGHTS_0, TEXCOORD_0]) {
      assert.equal(gltf.accessors[attr].count, gltf.accessors[POSITION].count, id);
    }
    const tex = gltf.materials[costume.material].pbrMetallicRoughness.baseColorTexture.index;
    assert.ok(gltf.images[gltf.textures[tex].source].bufferView != null, id);
  }
});
