import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(1200, 600); document.body.appendChild(r.domElement); r.setScissorTest(true);
const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder);
l.loadAsync('/models/caramelo/caramelo_diabo.glb').then(g=>{
 let m:any; g.scene.traverse((o:any)=>{if(o.isSkinnedMesh)m=o});
 const src=m.geometry.attributes, n=src.position.count, p=new Float32Array(n*3);
 for(let i=0;i<n;i++){p[i*3]=src.position.getX(i);p[i*3+1]=src.position.getY(i);p[i*3+2]=src.position.getZ(i);}
 const img=m.material.map.image; const cv=document.createElement('canvas'); cv.width=img.width; cv.height=img.height; const cx=cv.getContext('2d')!; cx.drawImage(img,0,0); const d=cx.getImageData(0,0,cv.width,cv.height).data;
 const idx=m.geometry.index; const red:number[]=[], fur:number[]=[];
 for(let t=0;t<idx.count;t+=3){const t3=[idx.getX(t),idx.getX(t+1),idx.getX(t+2)];
  let cnt=0; for(const w of [[.33,.33,.34],[.7,.15,.15],[.15,.7,.15],[.15,.15,.7]]){let u=0,v=0; t3.forEach((i,k)=>{u+=src.uv.getX(i)*w[k];v+=src.uv.getY(i)*w[k]}); const o=(Math.floor(v*(cv.height-1))*cv.width+Math.floor(u*(cv.width-1)))*4; if(d[o]>50&&d[o+1]/d[o]<0.22&&d[o+2]/d[o]<0.3)cnt++;}
  const y=Math.min(...t3.map(i=>p[i*3+1])), z=Math.max(...t3.map(i=>p[i*3+2]));
  const x3=t3.map(i=>Math.abs(p[i*3])); const vy=t3.map(i=>p[i*3+1]), vz=t3.map(i=>p[i*3+2]); const geom=t3.some((_,k)=>vy[k]>-0.45&&((x3[k]>0.27&&vz[k]>0.14)||(vy[k]>-0.3&&vz[k]>0.42))); const col=cnt>=2&&vy.every(v=>v>-0.45)&&vz.every(v=>v>0.235); (geom||col?red:fur).push(...t3);}
 console.log(red.length/3, fur.length/3);
 const s=new THREE.Scene(); s.background=new THREE.Color(0x99ddff);
 const mk=(ix:number[],mat:any)=>{const ge=new THREE.BufferGeometry(); ge.setAttribute('position',new THREE.BufferAttribute(p,3)); ge.setAttribute('uv',src.uv); ge.setIndex(ix); s.add(new THREE.Mesh(ge,mat));};
 mk(fur,new THREE.MeshBasicMaterial({map:m.material.map,side:2})); 
 const c=new THREE.OrthographicCamera(-.5,.5,.5,-.5,0.1,20);
 ([[5,0,0,0,0,1],[0,0,5,0,1,0]] as number[][]).forEach((v,i)=>{c.position.set(v[0],v[1],v[2]);c.up.set(v[3],v[4],v[5]);c.position.add(new THREE.Vector3(0,-0.2,0.25));c.lookAt(0,-0.2,0.25);r.setViewport(i*600,0,600,600);r.setScissor(i*600,0,600,600);r.render(s,c);});
});
