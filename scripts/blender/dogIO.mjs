// Ponte glTF do Caramelo (requer @gltf-transform e meshoptimizer — ver CONTINUACAO.md)
//   node dogIO.mjs dump  base.glb  dog.json  base_dequant.glb
//   node dogIO.mjs merge base_dequant.glb costume.json texture.png out.glb
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const [mode, input, a, b, c] = process.argv.slice(2);
const doc = await io.read(input);
const root = doc.getRoot();
const node = root.listNodes().find((n) => n.getSkin() && n.getMesh());
const skin = node.getSkin();
const prim = node.getMesh().listPrimitives()[0];

const all = (acc) => {
  const out = [];
  const el = [];
  for (let i = 0; i < acc.getCount(); i++) out.push(acc.getElement(i, el).slice());
  return out;
};

if (mode === 'dump') {
  await doc.transform(dequantize());
  for (const e of root.listExtensionsUsed()) {
    if (['EXT_meshopt_compression', 'KHR_mesh_quantization'].includes(e.extensionName)) e.dispose();
  }
  const ibm = all(skin.getInverseBindMatrices());
  fs.writeFileSync(a, JSON.stringify({
    position: all(prim.getAttribute('POSITION')),
    normal: all(prim.getAttribute('NORMAL')),
    joints: all(prim.getAttribute('JOINTS_0')),
    weights: all(prim.getAttribute('WEIGHTS_0')),
    indices: all(prim.getIndices()).map((x) => x[0]),
    jointNames: skin.listJoints().map((j) => j.getName()),
    ibm,
  }));
  await io.write(b, doc);
} else {
  const data = JSON.parse(fs.readFileSync(a));
  const buffer = root.listBuffers()[0];
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
  const texture = doc.createTexture('costume').setMimeType('image/jpeg').setImage(new Uint8Array(fs.readFileSync(b)));
  const material = doc.createMaterial('costume').setBaseColorTexture(texture).setRoughnessFactor(0.9)
    .setMetallicFactor(0).setDoubleSided(true);
  const p = doc.createPrimitive()
    .setMaterial(material)
    .setIndices(acc('SCALAR', new Uint16Array(data.indices)))
    .setAttribute('POSITION', acc('VEC3', new Float32Array(data.position.flat())))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(data.normal.flat())))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(data.uv.flat())))
    .setAttribute('JOINTS_0', acc('VEC4', new Uint8Array(data.joints.flat())))
    .setAttribute('WEIGHTS_0', acc('VEC4', new Float32Array(data.weights.flat())));
  node.getMesh().addPrimitive(p);
  await io.write(c, doc);
}
