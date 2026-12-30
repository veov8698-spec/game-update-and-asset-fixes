import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createCarameloInstance } from '../../services/carameloModelLoader';
import { useI18n } from '../../i18n';

export function SkinPreview({ id, name }: { id: string; name: string }) {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<'loading'|'ready'|'error'>('loading');
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const running = useRef(false);
  useEffect(() => {
    if (!open) return;
    const modal = dialog.current!;
    const surface = canvas.current!;
    modal.showModal();
    setStatus('loading');
    running.current = false;
    let cancelled = false;
    let renderer: THREE.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    let observer: ResizeObserver | undefined;
    let dog: Awaited<ReturnType<typeof createCarameloInstance>> | undefined;
    createCarameloInstance(id, {targetHeight: 0.85, castShadow: false}).then(instance => {
      if (cancelled) return instance.dispose();
      dog = instance;
      const scene = new THREE.Scene();
      const light = new THREE.DirectionalLight(0xfff0d7, 2.1);
      light.position.set(2,4,-3);
      scene.add(instance.root, light, new THREE.HemisphereLight(0xffffff,0xc2baba,2.3));
      const camera = new THREE.PerspectiveCamera(32,1,0.05,30);
      const cape = id === 'caramelo_super';
      camera.position.set(1.85,0.94,-1.55).multiplyScalar(cape ? 1.32 : 1);
      renderer = new THREE.WebGLRenderer({canvas:surface, alpha:true, antialias:true});
      renderer.setPixelRatio(Math.min(devicePixelRatio,2));
      controls = new OrbitControls(camera,surface);
      controls.target.set(0,cape ? 0.63 : 0.43,0);
      controls.enablePan = false;
      controls.minDistance = 1;
      controls.maxDistance = 4;
      controls.maxPolarAngle = Math.PI*0.58;
      controls.update();
      observer = new ResizeObserver(() => {
        const w = surface.clientWidth, h = surface.clientHeight;
        if (!w || !h) return;
        camera.aspect = w/h;
        camera.updateProjectionMatrix();
        renderer?.setSize(w,h,false);
      });
      observer.observe(surface);
      let last = performance.now();
      renderer.setAnimationLoop(now => {
        instance.update(THREE.MathUtils.clamp((now-last)/1000,0,0.05), running.current ? 8 : 0);
        last = now;
        renderer?.render(scene,camera);
      });
      setStatus('ready');
    }).catch(error => {
      if (!cancelled) {
        console.error('Prévia 3D', error);
        setStatus('error');
      }
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      renderer?.setAnimationLoop(null);
      controls?.dispose();
      dog?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
      modal.close();
    };
  }, [open,id]);

  return <>
    <button type="button" onClick={() => setOpen(true)}
      className="absolute bottom-2 right-2 z-20 rounded-full bg-amber-300 px-3 py-1.5 text-xs font-black text-stone-950 hover:bg-amber-200">
      {tr('Ver em 3D')}
    </button>
    {open && createPortal(
      <dialog ref={dialog} aria-label={name} onCancel={() => setOpen(false)}
        className="m-auto w-[min(92vw,600px)] rounded-3xl border border-amber-300/60 bg-emerald-950 p-4 text-white backdrop:bg-black/80">
        <header className="flex items-center justify-between gap-3">
          <h2 className="font-display-rio text-xl text-amber-300">{name}</h2>
          <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 font-bold">{tr('Fechar')} ✕</button>
        </header>
        <div className="relative my-3 overflow-hidden rounded-2xl bg-[radial-gradient(ellipse_at_center,#518781,#082f31)]">
          <canvas ref={canvas} className="block h-[min(78vw,55dvh,440px)] w-full cursor-grab active:cursor-grabbing" />
          {status !== 'ready' && <p role="status" className="absolute inset-0 grid place-items-center text-center">
            {status === 'error' ? tr('Não foi possível abrir a prévia 3D.') : tr('Carregando 3D...')}
          </p>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{tr('Arraste para girar')}</span>
          <label className="flex items-center gap-2 font-bold text-amber-300">
            <input type="checkbox" onChange={e => { running.current = e.target.checked; }} />
            {tr('Corrida')}
          </label>
        </footer>
      </dialog>,document.body)}
  </>;
}
