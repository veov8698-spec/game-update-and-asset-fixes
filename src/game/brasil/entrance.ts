import { MathUtils, type PerspectiveCamera, type Vector3 } from 'three';

const { lerp, smoothstep } = MathUtils;

/** Travelling único em volta do protagonista. Reutiliza os vetores da câmera. */
export function frameEntrance(
  camera: PerspectiveCamera, look: Vector3, end: Vector3, endLook: Vector3,
  dog: Vector3 | undefined, bike: Vector3 | undefined,
  progress: number, moto: boolean, targetFov: number,
) {
  const orbit = smoothstep(progress, .22, .9);
  const lift = smoothstep(progress, .12, .8);
  const settle = smoothstep(progress, .72, 1);
  const pan = smoothstep(progress, .79, 1);
  const portrait = camera.aspect < .82;
  const side = moto ? 1 : -1;
  const hero = moto ? bike : dog;
  const x = hero?.x ?? 0, y = hero?.y ?? 0, z = hero?.z ?? 0;
  // O entregador começa à frente do cão. Abrir pela lateral evita atravessar o baú.
  const startAngle = moto ? .54 : lerp(1.14,.86,smoothstep(progress,.02,.23));
  const yaw = side * lerp(startAngle,Math.PI,orbit);
  const opening = (moto ? 3.95 : 2.72) * (portrait ? 1.18 : 1);
  const radius = lerp(opening, portrait ? 4.9 : 4.28, lift);
  const arc = Math.sin(Math.PI*orbit);
  camera.position.set(
    lerp(x + Math.sin(yaw)*radius, end.x, settle),
    lerp(y + lerp(moto ? .94 : .52, 2.38, lift) + .44*arc, end.y, settle),
    lerp(z - Math.cos(yaw)*radius, end.z, settle),
  );
  // A mira se afasta apenas depois da passagem lateral, evitando inverter o eixo.
  const partner = moto ? dog : bike;
  const share = (portrait ? .17 : .32) * (1 - smoothstep(progress, .3, .64));
  const focusX = lerp(x, partner?.x ?? x, share);
  const focusZ = lerp(z, MathUtils.clamp(partner?.z ?? z, z - 3, z + 3), share);
  look.set(
    lerp(focusX, endLook.x, pan),
    lerp(y + (moto ? 1.1 : .74) + .21*arc, endLook.y, pan),
    lerp(focusZ, endLook.z, pan*pan),
  );
  camera.up.set(-side*.032*arc,1,0).normalize();
  camera.lookAt(look);
  const fov = lerp(portrait ? 62 : 56, targetFov, smoothstep(progress,.2,1)) + 4*arc;
  if (Math.abs(camera.fov-fov) > .025) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}
