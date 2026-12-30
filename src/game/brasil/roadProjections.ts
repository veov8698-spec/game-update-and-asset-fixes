import * as THREE from 'three';
import { applyWorldCurvatureToMaterial, worldCurveUniforms } from '../builders';

export type Caster = { x: number; z: number; height: number; type: 'palm' | 'tree' | 'arch' | 'pole' | 'lamp' };
const tiles = { palm: 0, tree: 1, arch: 2, pole: 3, lamp: 4 };
const capacity = 128;

// Silhuetas completas. Cada coluna começa no pé do objeto e inclui a copa ou luminária.
function makeAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256 * 5;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.lineCap = 'round';
  ctx.strokeStyle = ctx.fillStyle = '#fff';
  const line = (x:number, y:number, a:number, b:number, w:number) => {
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(a,b); ctx.stroke();
  };
  const oval = (x:number,y:number,w:number,h:number,angle=0) => {
    ctx.beginPath(); ctx.ellipse(x,y,w,h,angle,0,Math.PI*2); ctx.fill();
  };
  for (let tile=0; tile<5; tile++) {
    ctx.save();
    ctx.translate(tile*256+128,512);
    ctx.scale(1,-1);
    if (tile === 0) {
      ctx.beginPath(); ctx.moveTo(-7,0); ctx.quadraticCurveTo(3,166,0,370);
      ctx.lineTo(7,370); ctx.quadraticCurveTo(10,166,7,0); ctx.fill();
      for (let i=0;i<11;i++) {
        ctx.save(); ctx.translate(3,365); ctx.rotate(i*2.39996);
        const len = 75 + (i*19)%34;
        ctx.scale(len/100,len/100);
        line(0,0,0,98,3);
        for (let j=5;j<98;j+=4) {
          const w=13*Math.sin(Math.PI*j/100);
          for (const side of [-1,1]) line(0,j,side*w,j+11,3.3);
        }
        ctx.restore();
      }
    } else if (tile < 3) {
      const thick = tile===2 ? 23 : 12;
      line(0,0,2,205,thick);
      for (let i=-3;i<=3;i++) {
        const x=i*28, y=371-i*i*8;
        line(2,182,x*.65,y-39,thick*.54);
        line(x*.65,y-39,x,y,thick*.31);
        line(x*.65,y-39,x-17,y-3,thick*.22);
        oval(x,y,34,55,i*.18);
        oval(x+9,y+40,29,35);
      }
      ctx.globalCompositeOperation='destination-out';
      for (let i=1;i<155;i++) {
        const a=i*2.39996, r=Math.sqrt(i/155);
        oval(Math.cos(a)*110*r,357+Math.sin(a)*92*r,2+i%5,1+i%3,a);
      }
    } else {
      line(0,0,0,337,7);
      line(0,0,0,51,11);
      if (tile===3) {
        for (const y of [288,327]) line(-38,y,38,y,5);
        for (const x of [-31,0,31]) line(x,327,x,339,5);
      } else {
        line(0,336,-10,368,5); line(-10,368,-36,421,5);
        oval(-39,425,8,21,.44);
      }
    }
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

// Uma chamada de desenho para todas as sombras, inclusive sem shadow map no celular.
export function createRoadProjections(scene: THREE.Scene, mapId: string) {
  const amazon = mapId === 'amazonia';
  const beach = mapId === 'praia';
  const atlas = makeAtlas();
  const geo = new THREE.InstancedBufferGeometry();
  const verts:number[] = [], indices:number[] = [];
  // A pista e as calçadas têm alturas diferentes. Cortar na guia evita sombras flutuantes.
  for (const band of (beach ? [-1,0,1,2] : [-1,0,1])) {
    const first = verts.length/3;
    for (let i=0;i<=16;i++) for (let j=0;j<=6;j++) {
      verts.push(i/16,j/6,band);
      const n=first+i*7+j;
      if (i<16 && j<6) indices.push(n,n+1,n+7,n+1,n+8,n+7);
    }
  }
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts,3));
  const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('caster',data);
  geo.instanceCount=0;
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1,
    uniforms:{
      atlas:{value:atlas}, daylight:{value:1}, slope:{value:1.27},
      outerEdge:{value:beach ? 9.975 : 16}, forest:{value:amazon ? 1 : 0}, wind:worldCurveUniforms.uPalmWindTime,
    },
    vertexShader:`
      attribute vec4 caster;
      uniform float slope, forest, wind, outerEdge;
      varying vec2 coord;
      varying float fade;
      void main(){
        float tile=caster.w;
        float tree=1.-step(2.5,tile);
        float span=caster.z*slope*1.4;
        float width=tile==2. ? 15. : (tile==1. ? 8.8 : (tile==0. ? 7.4 : 6.));
        float x=caster.x-position.x*span;
        if (position.z<-.5) x=clamp(x,-16.,-5.8);
        else if(position.z>1.5) x=clamp(x,outerEdge,16.);
        else if(position.z>.5) x=clamp(x,5.8,outerEdge);
        else x=clamp(x,-5.8,5.8);
        float t=clamp((caster.x-x)/span,0.,1.);
        float canopy=smoothstep(.36,.78,t)*tree;
        float sway=canopy*(sin(wind*1.8+caster.x*3.1)*.13+sin(caster.z*2.3+caster.x)*.44);
        float z=caster.y+t*caster.z*(1.08+.32*slope)+(position.y-.5)*width+sway;
        float crownWarp=canopy*.017*sin(18.*t+caster.x+wind*.75);
        float h=abs(position.z)>.5 ? .252 : .018;
        if(position.z>1.5) h=.018-(x-9.85)*.03;
        vec3 transformed=vec3(x,h,z);
        coord=vec2((tile+clamp(position.y+crownWarp,.012,.988))*.2,t);
        #include <project_vertex>
        fade=(1.-smoothstep(34.,76.,-mvPosition.z))*(.38+.06*forest-.04*tree);
      }`,
    fragmentShader:`
      uniform sampler2D atlas;
      uniform float daylight;
      varying vec2 coord;
      varying float fade;
      void main(){
        float alpha=texture2D(atlas,coord).a*daylight*fade;
        if(alpha<.004) discard;
        gl_FragColor=vec4(.055,.075,.15,alpha);
      }`,
  });
  mat.forceSinglePass=true;
  mat.userData.skipColorGrade=true;
  applyWorldCurvatureToMaterial(mat);
  const mesh = new THREE.Mesh(geo,mat);
  mesh.name='RoadsideProjections';
  mesh.frustumCulled=false;
  mesh.renderOrder=1;
  scene.add(mesh);
  let count=0;
  function add(x:number,z:number,height:number,type:Caster['type']) {
    if(count>=capacity || z < -100 || z>18 || x < -16 || x>16+height*2.2) return;
    data.setXYZW(count++,x,z,height,tiles[type]);
  }
  return {
    add,
    slot(group:THREE.Group, z:number) {
      const items = group.userData.casters as Caster[] | undefined;
      if(items) for(const item of items) add(item.x,z+item.z,item.height,item.type);
    },
    finish(day:number,gold:number,rain:number,sun:THREE.Vector3) {
      mat.uniforms.daylight.value=THREE.MathUtils.clamp(day*(1-.55*rain),0,1);
      mat.uniforms.slope.value=(amazon ? .92 : 1.29)+.38*gold+.14*(1-day)+.12*THREE.MathUtils.clamp(sun.x/Math.max(1,sun.y),-1,1);
      mesh.visible=count>0 && day>.01;
      geo.instanceCount=count;
      data.needsUpdate=true;
      count=0;
    },
    dispose(){ scene.remove(mesh); geo.dispose(); mat.dispose(); atlas.dispose(); },
  };
}
