# Caramelo Run 3D

Jogue como Caramelo para perseguir o motoboy ou pilote a moto para escapar e entregar pizzas. O jogo roda no navegador com React, TypeScript e Three.js.

## Jogar no computador

Use o Node.js 22.12 ou superior com npm. Esta versão foi testada com o Node.js 24.16. Abra um terminal na pasta que contém `package.json`. Na primeira instalação, execute `npm ci`. Se as dependências já estiverem instaladas, inicie diretamente com o comando abaixo.

```powershell
npm run dev -- --host 127.0.0.1 --port 5186 --strictPort
```

Abra [Caramelo Run no navegador](http://127.0.0.1:5186/). Mantenha o terminal aberto enquanto joga. Para encerrar o servidor, pressione **Ctrl+C**. Se a porta estiver ocupada, confira se o jogo já está aberto nesse endereço.

O modo local permite jogar sem configurar o MySQL. Os dados locais ficam no navegador e podem variar conforme o perfil, o endereço e a porta usados. Contas e recursos online dependem da API.

## Controles

| Ação | Caramelo | Motoboy |
| --- | --- | --- |
| Mover para os lados | ← e → ou A e D | ← e → ou A e D |
| Pular durante a corrida | ↑ ou W | ↑ ou Espaço |
| Morder e confirmar a precisão | Q ou E | — |
| Jogar pizza | — | Q, F ou Enter |
| Empinar a moto | — | Segure W ou E |

No modo Caramelo, **Espaço** aciona a mordida quando ela está disponível e pula nos demais momentos da corrida. Na abertura, o salto fica desativado. Em telas sensíveis ao toque, use os controles na tela.

## Modos e cenários

- **Infinito** não tem linha de chegada nem meta de distância. Cada captura pelo Caramelo rende 2.500 pontos e 15 moedas e inicia outra perseguição na mesma corrida. Colisões ainda podem encerrar a partida.
- **Pilotos** incluem os sete modelos 3D clássicos e cinco personagens novos, entre eles Rosa do Pijama, Uni das Estrelas e Nuvem Delivery.
- **Derrota do motoboy** combina a queda com uma nuvem de poeira, peças da moto, balões de quadrinhos, grito e latidos.
- **Céu** tem reflexos coloridos que acompanham o sol visível, raios de luz e uma lua com relevo simulado e halo azulado.
- **Perseguição** mantém o motoboy dentro das faixas. Ele prevê a travessia dos animais, desvia quando há espaço e salta sobre jacarés. O Caramelo termina a captura com uma arrancada pelo chão.
- **Amazônia e Pantanal** têm um aviso sonoro, uma exclamação sobre o jacaré e uma faixa na pista antes do bote. A mordida acompanha a velocidade da pista e o contato com o corpo pode empurrar o personagem. O salto do motoboy deixa o perigo ativo para o Caramelo.
- **Rotas brasileiras** incluem Favela, Orla de Copacabana, Amazônia, Sertão, Pantanal, Lençóis Maranhenses, Cerrado, Minas Gerais, Florianópolis e Pampa Gaúcho. O Inferno aparece no desafio Hardcore. Algumas rotas exigem desbloqueio.
- **Favela** tem uma descida suave em direção ao Corcovado, com mata nas encostas e o Cristo no topo. Ao longe, as casas mantêm as cores e as formas das fachadas originais. O jogo reduz detalhes pequenos e usa neblina para suavizar a transição.
- **Salto no celular** responde ao deslize para cima e ao botão de pulo. Segurar o botão prolonga um pouco o salto. Na Amazônia, as árvores distantes mantêm a posição das copas e dos troncos ao se aproximar.
- **Gráficos no celular** ajustam a resolução conforme o limite de quadros escolhido. Os mapas regionais usam vegetação e construções simplificadas à distância para poupar processamento.
- **Durante a corrida**, a barra central reúne vidas, distância, pontos, moedas, pausa e ajustes. A vida do motoboy aparece em um contador sobre ele.
- **Resultado** usa uma das quatro artes de vitória ou derrota do Caramelo e do motoboy. A mesma ilustração aparece na transição, no painel e no compartilhamento. O painel mostra os pontos, o tempo, a distância e as OssoCoins recebidas. Abra **Desempenho da partida** para consultar os detalhes. O botão de compartilhar reúne as opções de envio e download.
- **Pôr do sol** pode ser escolhido nos ajustes ou visto durante o ciclo natural da corrida. Nos mapas ao ar livre, as nuvens projetam sombras móveis, a luz fica alaranjada ao entardecer e o brilho das moedas acompanha a rotação e a luz disponível. O Inferno mantém a iluminação própria.
- **Sombras na pista** acompanham a posição e a altura das árvores, palmeiras e postes na Favela, em Copacabana e nos mapas regionais. As silhuetas simplificadas variam com o vento e a iluminação. A Amazônia também tem sombras frias sob as copas, névoa azulada, feixes dourados simulados e reflexos na terra úmida.
- **Horizonte aberto** em Copacabana, Cerrado, Minas Gerais, Pantanal, Sertão, Lençóis Maranhenses e Pampa Gaúcho. O céu acompanha a iluminação e a pista fica visível à distância.

## Arquivos do projeto

| Local | Conteúdo |
| --- | --- |
| [RunnerCanvas.tsx](src/components/RunnerCanvas.tsx) | Corrida, câmera, personagens e cenas de abertura e captura |
| [Regras](src/game/rules.ts) | Metas, movimento e dificuldade |
| [Mapas brasileiros](src/game/brasil/) | Cenários, animais, comportamento do motoboy e áudio ambiente |
| [Modelos](public/models/) | Caramelo, veículos, animais e pontos turísticos |
| [Figurinos no Blender](Caramelo-Figurinos.blend) | Arquivo de edição das roupas do Caramelo |
| [Sons](public/sounds/) | Músicas e efeitos, incluindo [alerta](public/sounds/regional/jacare-alerta.mp3) e [mordida](public/sounds/regional/jacare-mordida.mp3) |
| [Servidor](server/) e [esquema do banco](prisma/schema.prisma) | API Express e modelos Prisma para MySQL |

## Testar e gerar a versão para distribuição

Execute os comandos na raiz do projeto.

```powershell
node --import tsx --test "src/**/*.test.ts"
npm run build
npm run preview -- --host 127.0.0.1 --port 4186
```

Abra [a prévia da compilação](http://127.0.0.1:4186/). O Vite gera o site em `dist/`. Distribua a pasta completa, incluindo modelos, imagens e sons. Sirva os arquivos por HTTP na raiz do site. Abrir o HTML por duplo clique pode impedir o carregamento dos recursos.

## API opcional com MySQL

Para testar o servidor completo, prepare um banco MySQL de desenvolvimento vazio. Crie um arquivo `.env` a partir de [.env.example](.env.example) caso ainda não exista. Defina `DATABASE_URL`, `AUTH_SECRET` e, se necessário, `PORT` (padrão 3001). Mantenha credenciais fora de `public/` e de `dist/`.

Com o banco de desenvolvimento selecionado, execute os comandos abaixo. O comando `prisma db push` altera o esquema do banco indicado em `DATABASE_URL`.

```powershell
npx prisma generate
npx prisma db push
npm run build
npx tsx server/index.ts
```

Abra [o site servido pelo Express](http://127.0.0.1:3001/) para usar o site compilado e a API na mesma origem. Em localhost e 127.0.0.1, o cliente usa `/api` no endereço atual. O servidor de desenvolvimento do Vite não redireciona essas chamadas para a porta 3001.
