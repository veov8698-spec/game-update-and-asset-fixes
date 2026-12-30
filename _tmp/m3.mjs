import fs from 'node:fs'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js'
globalThis.self=globalThis
for(let id of ['default','diabo']){
let b=fs.readFileSync('public/models/caramelo/caramelo_'+id+'.glb'),n=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+n))
delete j.images;delete j.textures;j.materials=[{}]
b.fill(32,20,20+n);b.write(JSON.stringify(j),20)
let {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'')
scene.traverse(o=>{if(!o.isMesh)return;let g=o.geometry,p=g.attributes.position;g.computeBoundingBox(); console.log(id,g.boundingBox,p.count,o.skeleton.bones.map(b=>b.name).slice(0,16));for(let i=-9;i<9;i++){let pts=[];for(let k=0;k<p.count;k++)if(Math.round(p.getY(k)*10)==i)pts.push([p.getX(k),p.getZ(k)]);console.log(i, ...[0,9,10,11,12].map(a=>{let s=0,c=0;for(let k=0;k<p.count;k++)if(Math.round(p.getY(k)*10)==i&&p.getZ(k)>0){c++;for(let t=0;t<4;t++)if(g.attributes.skinIndex.getComponent(k,t)==a)s+=g.attributes.skinWeight.getComponent(k,t)}return (s/c).toFixed(2)}), ...[Math.max(...pts.map(v=>v[0])),Math.max(...pts.map(v=>v[1])),Math.min(...pts.map(v=>v[1]))].map(v=>v.toFixed(2)))}})
}

