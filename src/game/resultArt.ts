import type { PlayMode } from '../services/carameloModelLoader';

export function getResultArt(mode: PlayMode, won: boolean) {
  return `/images/gameover/${mode === 'caramelo' ? 'caramelo' : 'moto'}-${won ? 'vitoria' : 'derrota'}.webp`;
}

