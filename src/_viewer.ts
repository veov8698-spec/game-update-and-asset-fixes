import * as THREE from 'three';
import * as V from './game/brasil/vehicles';
import { setVehicleRegion } from './game/brasil/vehicleDetail';
import { createAnimatedAnimal } from './services/animalModelLoader';

export async function viewer(mode: string) {
  document.body.innerHTML = '';
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setSize(1200, 700); document.body.appendChild(r.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xbfd8ea);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x88775a, 1.8));
  const sun = new THREE.DirectionalLight(0xfff0d0, 1.6); sun.position.set(-4, 8, 5); scene.add(sun);
  const cam = new THREE.PerspectiveCamera(30, 1200 / 700, 0.1, 100);
  const put = (o: THREE.Object3D, x: number, z: number, ry: number) => { o.position.set(x, o.position.y, z); o.rotation.y = ry; scene.add(o); };
  if (mode === 'cars') {
    const maps = ['floripa', 'minas', 'sertao', 'amazonia', 'lencois', 'pampa'];
    maps.forEach((m, i) => {
      setVehicleRegion(m);
      const built = i === 5 ? V.buildPickup(true, 0xe8442e) : i === 1 ? V.buildCar('beetle', 0x2a8ae8) : i === 4 ? V.buildCar('suv', 0x4ac86a) : V.buildCar(i === 2 ? 'sedan' : 'hatch', [0xffc82a, 0, 0xf06aa8, 0xd8782a][i] ?? 0x2a8ae8);
      if (i < 2) V.buildCar('hatch', 1);
      put(built.group, ((i % 3) - 1) * 5.4, i < 3 ? -4 : 3, i < 3 ? 0.75 : 2.4);
    });
    cam.position.set(0, 9, 20); cam.lookAt(0, 0.5, 0);
  } else {
    const list = ['capybara', 'tatu', 'ema', 'ox'];
    list.forEach((k, i) => put(V.buildCritter(k).group, (i - 1.5) * 2.2, 1.2, 0.95));
    const a = await createAnimatedAnimal('alligator', { curved: false });
    const l = await createAnimatedAnimal('lizard', { curved: false });
    for (const [inst, x] of [[a, -2.5], [l, 2.5]] as const) {
      if (!inst) continue;
      put(inst.root, x > 0 ? 4.6 : -2.5, x > 0 ? 3.2 : -2.6, 1.2);
    }
    cam.position.set(0, 4.2, 12.5); cam.lookAt(0, 0.6, 0);
  }
  r.render(scene, cam);
  setTimeout(() => r.render(scene, cam), 1500);
}
