import fs from 'node:fs'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js'
globalThis.self=globalThis
for(let id of ['default','diabo']){
let b=fs.readFileSync('public/models/caramelo/caramelo_'+id+'.glb'),n=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+n))
delete j.images;delete j.textures;j.materials=[{}]
b.fill(32,20,20+n);b.write(JSON.stringify(j),20)
let {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'')
scene.updateMatrixWorld();scene.traverse(o=>{if(!o.isMesh)return;console.log(o.matrixWorld.elements,o.bindMatrix.elements,o.skeleton.boneInverses[0].elements,o.skeleton.bones[0].matrixWorld.elements,o.geometry.attributes.position.array.constructor.name);let g=o.geometry,p=g.attributes.position;g.computeBoundingBox(); console.log(id,g.boundingBox,p.count,o.skeleton.bones.map(b=>b.name).slice(0,16));for(let i=-9;i<9;i++){let pts=[];for(let k=0;k<p.count;k++)if(Math.round(p.getY(k)*10)==i)pts.push([p.getX(k),p.getZ(k)]);console.log(i, ...[Math.max(...pts.map(v=>v[0])),Math.max(...pts.map(v=>v[1])),Math.min(...pts.map(v=>v[1]))].map(v=>v.toFixed(2)))}})
}

