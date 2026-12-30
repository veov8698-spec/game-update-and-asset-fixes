import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getBrasilInkHullMat, getBrasilMats, getSmoothBrasilHullGeo } from './gfx';
import type { BrasilMapId } from './maps';

export function hasLandmark(variant: number, side: number) {
  return side < 0 ? variant === 2 || variant === 10 : variant === 5;
}

// Uma requisição por sessão. As cópias feitas pelo pool antes da chegada do GLB
// também apontam para os mesmos dois buffers. Nada é anexado durante a corrida.
export class RegionalLandmark {
  private readonly body = new THREE.BufferGeometry();
  private readonly ink = new THREE.BufferGeometry();
  private disposed = false;
  readonly ready: Promise<boolean>;

  constructor(readonly id: BrasilMapId | 'praia') {
    for (const geo of [this.body,this.ink]) {
      geo.setAttribute('position', new THREE.Float32BufferAttribute([],3));
      geo.setDrawRange(0,0);
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0,5,0),8);
    }
    this.ready = new GLTFLoader().loadAsync('/models/marco_' + id + '.glb').then(({ scene }) => {
      const mesh = scene.children[0] as THREE.Mesh<THREE.BufferGeometry,THREE.Material>;
      if (!mesh?.isMesh || !mesh.geometry.hasAttribute('color')) throw new Error('Malha sem cores');
      if (!this.disposed) {
        mesh.updateMatrixWorld();
        mesh.geometry.applyMatrix4(mesh.matrixWorld);
        this.body.dispose();
        this.ink.dispose();
        this.body.copy(mesh.geometry);
        this.ink.copy(getSmoothBrasilHullGeo(mesh.geometry));
      }
      mesh.material.dispose();
      mesh.geometry.dispose();
      return !this.disposed;
    }).catch((error) => {
      if (!this.disposed) console.warn('Marco indisponível', id, error);
      return false;
    });
  }

  place(parent: THREE.Group, side: number) {
    const beach = this.id === 'praia';
    const body = new THREE.Mesh(this.body, getBrasilMats().solid);
    const hull = new THREE.Mesh(this.ink, getBrasilInkHullMat());
    body.name = 'Marco_' + this.id;
    body.receiveShadow = true;
    hull.userData.isOutlineMesh = true;
    hull.userData.mergedLodBucket = 'lod1';
    for (const mesh of [body,hull]) {
      mesh.position.set(side*(beach ? 18.4 : 13.65), beach ? -.29 : .185, 0);
      mesh.rotation.y = -side*1.27;
      mesh.scale.setScalar(beach ? .84 : 1);
      parent.add(mesh);
    }
  }

  dispose() {
    this.disposed = true;
    this.body.dispose();
    this.ink.dispose();
  }
}
