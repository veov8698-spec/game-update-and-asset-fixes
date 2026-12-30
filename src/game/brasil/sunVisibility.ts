import * as THREE from 'three';

// Sonda de profundidade assíncrona. Mede se parte do sol passa entre os
// objetos opacos, sem copiar o framebuffer nem bloquear a CPU.
export function createSunVisibility(scene: THREE.Scene, renderer: THREE.WebGLRenderer, direction: THREE.Vector3) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const query = gl.createQuery();
  if (!query) return null;
  const material = new THREE.ShaderMaterial({
    uniforms: { direction: {value: direction} },
    transparent: true, colorWrite: false, depthWrite: false,
    vertexShader: `
      uniform vec3 direction;
      void main() {
        vec3 pos = mat3(viewMatrix)*direction + vec3(position.xy*.023,0.);
        vec4 clip = projectionMatrix * vec4(pos,1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: 'void main(){gl_FragColor=vec4(0.);}',
  });
  const probe = new THREE.Mesh(new THREE.CircleGeometry(1,12),material);
  probe.frustumCulled = false;
  probe.renderOrder = -9999;
  probe.name = 'SolarVisibility';
  let pending = false, active = false, visible = false;
  probe.onBeforeRender = () => {
    if (pending && gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)) {
      visible = Boolean(gl.getQueryParameter(query,gl.QUERY_RESULT));
      pending = false;
    }
    if (!pending) {
      gl.beginQuery(gl.ANY_SAMPLES_PASSED,query);
      active = true;
    }
  };
  probe.onAfterRender = () => {
    if (active) {
      gl.endQuery(gl.ANY_SAMPLES_PASSED);
      pending = true;
      active = false;
    }
  };
  scene.add(probe);
  return {
    get visible() {return visible;},
    dispose() {
      scene.remove(probe);
      probe.geometry.dispose();
      material.dispose();
      gl.deleteQuery(query);
    }
  };
}
