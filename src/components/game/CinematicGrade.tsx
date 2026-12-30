import React from 'react';

/** [luz do céu (topo), tom do horizonte/chão (base), posição horizontal do sol %] por mapa e horário. */
const GRADE: Record<string, [string, string, number]> = {
  amazonia: ['rgba(214,255,190,0.20)', 'rgba(6,40,24,0.34)', 34],
  sertao: ['rgba(255,190,110,0.24)', 'rgba(90,30,6,0.30)', 62],
  pantanal: ['rgba(255,240,200,0.18)', 'rgba(8,46,52,0.22)', 62],
  lencois: ['rgba(235,248,255,0.16)', 'rgba(20,60,96,0.18)', 34],
  cerrado: ['rgba(255,218,140,0.20)', 'rgba(82,42,8,0.26)', 68],
  minas: ['rgba(255,226,180,0.18)', 'rgba(36,30,40,0.28)', 34],
  floripa: ['rgba(220,244,255,0.16)', 'rgba(6,44,80,0.20)', 68],
  pampa: ['rgba(255,170,110,0.26)', 'rgba(64,26,56,0.30)', 24],
  praia: ['rgba(255,214,150,0.18)', 'rgba(20,40,80,0.22)', 60],
  favela: ['rgba(255,196,130,0.18)', 'rgba(48,20,36,0.28)', 40],
  inferno: ['rgba(255,90,40,0.16)', 'rgba(30,0,0,0.42)', 50],
};

/**
 * Gradação de cor cinematográfica leve: só gradientes CSS (sem blend-mode, blur ou passe de GPU extra).
 * Fica acima do canvas 3D e abaixo do HUD.
 */
export const CinematicGrade = React.memo(function CinematicGrade({ mapId }: { mapId: string }) {
  const [sky, ground, sunX] = GRADE[mapId] ?? GRADE.praia;
  return (
    <div
      aria-hidden="true"
      data-testid="cinematic-grade"
      className="absolute inset-0 pointer-events-none"
      style={{
        backgroundImage: [
          `radial-gradient(ellipse 65% 34% at ${sunX}% 14%, ${sky}, transparent 72%)`,
          `linear-gradient(180deg, ${sky} 0%, transparent 24%, transparent 74%, ${ground} 100%)`,
          'radial-gradient(ellipse 118% 96% at 50% 48%, transparent 58%, rgba(8,4,2,0.34) 100%)',
        ].join(','),
      }}
    />
  );
});
