# CARAMELO RUN 3D — BRASIL WORLD EXPANSION

Branch de trabalho: `feature/brasil-world-expansion` · Backup: branch `backup/pre-brasil-world-expansion` + tag `backup-pre-brasil-world` (+ `caramelo-backup-src.tgz`).

## Inventário dos mapas antigos
| Mapa | Estado | Destino |
|---|---|---|
| `favela` (Rio · Cristo & Favela) | jogável | preservado intacto; atalho "Rio Clássico" no menu |
| `praia` (Copacabana 3D) | jogável | preservado = **Mapa 02** do Brasil World (+ céu realista com cúmulos) |
| `inferno` (Hardcore) | jogável (modo extremo / infinito) | preservado intacto |
| 8 cartões bloqueados (placeholders sem cena) | só imagem borrada | substituídos por mapas reais |

## Arquitetura dos 4 agentes (contratos em `src/game/brasil/`)
| Agente | Arquivos próprios | Entrega |
|---|---|---|
| 1 · Brasil World Designer | `maps.ts` | identidade, paletas, céu/luz/névoa, horizonte, pesos de segmentos, desbloqueio |
| 2 · Procedural Map Engineer | `gfx.ts`, `scenery.ts`, parte de `world.ts` | Batch/merge de geometria, texturas de estrada, domo de céu + cúmulos, horizonte em camadas, streaming por segmentos com seed, pooling |
| 3 · Regional Assets & Animation | `props.ts`, `vehicles.ts` | vegetação regional, construções, veículos com rodas, animais com patas animadas, obstáculos, jacaré articulado |
| 4 · Gameplay, Integração & QA | `world.ts` (hazards/eventos), `ambience.ts`, patches em `RunnerCanvas.tsx` / `TropicalVilaRunner.tsx` | colisões, eventos, dano/progressão preservados, menu, som, testes |

Contrato: cada slot lateral = `Group` de 15,6 m (mesmo contrato do mapa Inferno); hazards = `{dist, x, hw, hd, h, solid, roof}`; eventos = `hit | splash | bonus | sfx | trauma`.

## Sistema procedural (todos os mapas, pista SEMPRE reta)
- Segmentos de 78–114 m: **obstáculos · veículos · ambiental · evento especial · transição**, escolhidos por pesos do mapa + dificuldade crescente (espaçamento por velocidade).
- Seed determinística por mapa (`?brasilSeed=123` na URL para reproduzir testes).
- Nada é criado de uma vez: hazards nascem a ~118 m à frente e voltam ao pool; slots laterais reciclados pelo loop do jogo (13 variantes/lado → sem repetição visível).
- Garantia de jogabilidade: no máximo 2 de 3 pistas bloqueadas por linha; obstáculos largos são baixos (saltáveis).

## Os 9 mapas
1. **Amazônia** — árvores gigantes com sapopemas orgânicas, cipós, palmeiras, samambaias curvas, macacos/araras, dossel sobre a pista, troncos musgosos com cogumelos, pedras musgosas no meio da rua, matos densos (disparam folhas + lagarto na câmera), poças de lama; evento **Jacaré** 3D.
2. **Copacabana** (original) — calçadão de ondas, mar, condomínios, aviões; com nuvens cúmulos.
3. **Sertão** — lajedos avermelhados, troncos secos, caixotes, mandacarus espaçados, casas de taipa, abutres 3D, carroças e tratores; sol gigante alaranjado.
4. **Pantanal** — água nas laterais, troncos encharcados com limo, vitórias-régias, ilhotas, tuiuiús, pontes de madeira, manadas de capivaras, jacarés 3D.
5. **Lençóis Maranhenses** — dunas brancas com rampas (`sandbump`), arenito e troncos de maré, lagoas azul-turquesa, restinga, trilha de areia.
6. **Cerrado** — chapadas gigantes, ipês amarelos, cupinzeiros detalhados, galhos floridos, buritis, cachoeira, emas e tatus.
7. **Minas Gerais** — casarões coloridos, igreja barroca, barris coloniais com café, paralelepípedos, arco/ponte de pedra, fuscas, carro de boi.
8. **Florianópolis** — mar + areia à direita, casas de praia à esquerda, pranchas de surf, boias, barcos, quiosques, kombis, ciclistas, surfistas.
9. **Pampa Gaúcho** — coxilhas, fardos de feno, cercas caídas, galpões, açudes, tratores, gado/cavalo/ema, pôr do sol dourado.

(Ordem no menu: 01 Amazônia · 02 Copacabana · 03 Sertão · 04 Pantanal · 05 Lençóis · 06 Cerrado · 07 Minas · 08 Floripa · 09 Pampa.)

## Desbloqueio (compatível com o banco atual)
Sem campo novo no MySQL/Prisma: usa `stats.maiorPontuacao` já existente. Liberados: Amazônia e Copacabana. Demais: 1.500 / 3.500 / 6.500 / 10.000 / 14.500 / 20.000 / 26.000 pontos. Modo ♾️ infinito libera todos. Atalho de teste: `localStorage.caramelo_unlock_all_maps = '1'`.

## Céu realista
Domo gradiente por mapa (zênite/meio/horizonte + halo e disco solar) + 18–40 nuvens cúmulos volumétricas (sprites com base sombreada, corpo e topo iluminado) com deriva; também aplicado a Rio Clássico e Copacabana. Névoa de distância, 3 camadas de relevo/horizonte com perspectiva atmosférica e chão distante (sem "fundo vazio").

## Desempenho
Geometria fundida por material (~4–5 draw calls por slot), materiais compartilhados, pooling de veículos/animais/obstáculos (`acquire/release`), streaming por distância, culling/LOD/fade herdados do loop de slots, curvatura de horizonte do jogo, fauna limitada (6–10 aves), sem `new` por frame nos caminhos quentes.

## Testes executados
- Node (esbuild): 9 mapas × 24 slots construídos; 49 builders de props/veículos/animais; 27 simulações de 120 s (3 seeds × 9 mapas, jogador ruim e saltador): sem exceções, hits/eventos/bônus gerados, pool estável.
- `vite build` OK (single-file) e checagem `tsc` filtrada: sem erros de nomes não declarados nos arquivos alterados.
- **Não foi possível** rodar navegador headless (bibliotecas do sistema ausentes no ambiente) → validação visual/FPS in-browser pendente.
