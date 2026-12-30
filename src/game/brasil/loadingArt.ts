/** Ilustração exclusiva de carregamento por mapa (WebP 1280px, carregada só quando exibida). */
const ART_IDS = new Set([
  'amazonia', 'sertao', 'pantanal', 'lencois', 'cerrado',
  'minas', 'floripa', 'pampa', 'praia', 'favela',
]);

export function getLoadingArt(mapId: string | null | undefined): string {
  if (mapId === 'amazonia') return '/images/loading/amazonia-perseguicao.webp';
  if (mapId && ART_IDS.has(mapId)) return `/images/loading/${mapId}.webp`;
  if (mapId === 'inferno') return '/images/maps/capa_inferno.jpg';
  return '/images/ui/loading_bg_brazil.jpg';
}
