import type { Caster } from './roadProjections';
import * as THREE from 'three';
import { applyWorldCurvatureToMaterial } from '../builders';

// Quatro anéis dão uma base de contato nítida e uma penumbra curta, inclusive
// quando o perfil do aparelho desliga o mapa de profundidade da luz.
export function createContactShadows(scene: THREE.Scene) {
  const geometry = new THREE.RingGeometry(0,1,24,4);
  const vertices = geometry.getAttribute('position');
  // Concentra os dois últimos anéis na borda, mesmo sem PCF no celular.
  const radii = [0, .52, .8, .91, 1];
  const rgba = new Float32Array(vertices.count*4);
  for (let i=0; i<vertices.count; i++) {
    const radius = radii[Math.floor(i/25)];
    const scale = radius / Math.max(.001, Math.hypot(vertices.getX(i),vertices.getY(i)));
    vertices.setXY(i, vertices.getX(i)*scale, vertices.getY(i)*scale);
    rgba.set([.008,.012,.04,1-THREE.MathUtils.smoothstep(radius,.78,1)],i*4);
  }
  geometry.setAttribute('color',new THREE.BufferAttribute(rgba,4));
  geometry.rotateX(-Math.PI/2);
  function createPatch() {
    const material = new THREE.MeshBasicMaterial({
      vertexColors:true, transparent:true, depthWrite:false, polygonOffset:true,
      polygonOffsetFactor:-1, polygonOffsetUnits:-1,
    });
    applyWorldCurvatureToMaterial(material);
    const patch = new THREE.Mesh(geometry,material);
    patch.visible = false;
    patch.renderOrder = 1;
    scene.add(patch);
    return patch;
  }
  const bike = createPatch();
  const dog = createPatch();
  function place(patch: typeof bike, root: THREE.Object3D | undefined, width: number,
    length: number, strength: number, lightX: number) {
    patch.visible = false;
    if (!root?.visible || root.position.z < -26 || root.position.z > 10) return;
    const height = Math.max(0,root.position.y);
    if (height >= 4) return;
    const fade = 1-THREE.MathUtils.smoothstep(height,0,4);
    patch.material.opacity = strength*fade;
    patch.position.set(root.position.x - lightX*.005,.036,root.position.z+.09);
    patch.scale.set(width*(1+.12*height),1,length);
    patch.rotation.y = -lightX*.004;
    patch.visible = true;
  }
  return {
    update(moto: THREE.Object3D | undefined, caramelo: THREE.Object3D | undefined,
      projected: boolean, lightX: number) {
      // CORREÇÃO DE SOMBRAS DUPLICADAS: quando o DirectionalLight (sunLight.castShadow) já projeta
      // sombra real no chão, desligamos 100% o patch oval auxiliar para manter SOMENTE UMA sombra
      // coerente por personagem/veículo (o patch só entra como fallback em aparelhos sem shadowMap).
      if (projected) {
        bike.visible = false;
        dog.visible = false;
        return;
      }
      const opacity = .54;
      place(bike,moto,.48,1.29,opacity,lightX);
      place(dog,caramelo,.42,.82,opacity,lightX);
    },
    dispose() {
      scene.remove(bike,dog);
      geometry.dispose();
      bike.material.dispose();
      dog.material.dispose();
    },
  };
}

let sharedVergeShadowMat: THREE.MeshBasicMaterial | null = null;
function getSharedVergeShadowMat(): THREE.MeshBasicMaterial {
  if (!sharedVergeShadowMat) {
    sharedVergeShadowMat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false,
    });
    applyWorldCurvatureToMaterial(sharedVergeShadowMat);
  }
  return sharedVergeShadowMat;
}

/** Sombras de contato na faixa plana do acostamento, todas no mesmo lote. */
export class VergeShadows {
  private casters: Caster[] = [];

  project(x:number,z:number,height:number,type:Caster['type']) {
    if (x >= -16 && x <= 16 + height * 2.2) this.casters.push({x,z,height,type});
  }

  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  add(x: number, z: number, radius: number, depth = radius*.68) {
    if (Math.abs(x) < 8 || Math.abs(x) > 16) return;
    const center = this.positions.length/3;
    const sides = 12;
    this.positions.push(x,.255,z);
    this.colors.push(.012,.014,.043,.46);
    for (let i=0; i<sides; i++) {
      const a = i*Math.PI*2/sides;
      const dx = radius*Math.cos(a), dz = depth*Math.sin(a);
      this.positions.push(x+dx*.69,.255,z+dz*.69,x+dx,.255,z+dz);
      this.colors.push(.012,.014,.043,.26,.012,.014,.043,0);
      const p = center+1+i*2, next = center+1+((i+1)%sides)*2;
      this.indices.push(center,next,p,p,next,next+1,p,next+1,p+1);
    }
  }

  attach(group: THREE.Group) {
    group.userData.casters = this.casters;
    if (!this.indices.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,4));
    geo.setIndex(this.indices);
    const mesh = new THREE.Mesh(geo, getSharedVergeShadowMat());
    mesh.userData.mergedLodBucket = 'lod1';
    mesh.userData.isVergeShadow = true;
    group.add(mesh);
  }
}
