import fs from 'node:fs'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js'
globalThis.self=globalThis
for(let id of ['default']){
let b=fs.readFileSync('public/models/caramelo/caramelo_'+id+'.glb'),n=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+n))
delete j.images;delete j.textures;j.materials=[{}]
b.fill(32,20,20+n);b.write(JSON.stringify(j),20)
let {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'')
scene.traverse(o=>{if(!o.isMesh)return
const g=o.geometry, arr=k=>{let a=g.getAttribute(k);return Array.from({length:a.count},(_,i)=>Array.from({length:a.itemSize},(_,j)=>a.getComponent(i,j)))}
let data={p:arr('position'),j:arr('skinIndex'),w:arr('skinWeight'),f:Array.from(g.index.array),b:o.skeleton.bones.map(a=>a.name)}
fs.writeFileSync('_tmp/base.json',JSON.stringify(data))
console.log(data.b)
for (let i of [1,2,3,10,12,13,14,data.b.indexOf('Head'),data.b.indexOf('Tail')]){let ps=data.p.filter((p,k)=>data.j[k][0]==i);console.log(i,...[0,1,2].map(a=>{let v=ps.map(p=>p[a]);return [Math.min(...v),Math.max(...v)].map(n=>n.toFixed(2))}))}
})
}
