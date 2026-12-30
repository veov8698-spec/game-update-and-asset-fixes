from pathlib import Path
def edit(file, *pairs):
 p=Path(file)
 s=p.read_text('utf8')
 for a,b in pairs:
  assert a in s,a
  s=s.replace(a,b,1)
 p.write_text(s,'utf8')
edit('src/game/brasil/vehicles.ts',("import { attachSurfer } from '../../services/npcModels';",""),("let surferCounter = 0;",""),("""  if (type === 'surfer') {
    const rig = new THREE.Group();
    attachSurfer(rig, surferCounter++, { height: 1.9 });
    g.add(rig);
    return { group: g, wheels: [], legs: [], parts: {} };
  }
""",""))
edit('src/components/shop/SkinPreview.tsx',('import React, {','import {'),('camera.position.set(1.85,0.94,-1.55);',"""const cape = id === 'caramelo_super';
      camera.position.set(1.85,0.94,-1.55).multiplyScalar(cape ? 1.32 : 1);"""),('controls.target.set(0,0.43,0);','controls.target.set(0,cape ? 0.63 : 0.43,0);'))
edit('src/components/shop/SkinStorePage.tsx',('  Award,\n',''),('tr as translateText, ',''))
edit('src/services/carameloWardrobe.ts',('const front=-0.52+0.25*Math.max(0,top)**2;',"""const bib = Math.max(0,-top)**2;
      const front=-0.52+0.25*Math.max(0,top)**2-0.085*bib;"""),('const z=0.185','const z=0.13*bib*(1-THREE.MathUtils.smoothstep(u,0,0.34))+0.185'))
edit('public/sw.js',('caramelo-run-v1.0.5','caramelo-run-v1.0.6'),('if (cacheName !== CACHE_NAME)',"if (cacheName.startsWith('caramelo-run-') && cacheName !== CACHE_NAME)"))
edit('src/i18n/uiDict.ts',('  // Navigation & Global Header/Footer',"""  'Ver em 3D': { en: 'View in 3D', es: 'Ver en 3D', ja: '3Dで見る' },
  'Arraste para girar': { en: 'Drag to rotate', es: 'Arrastra para girar', ja: 'ドラッグして回転' },
  'Corrida': { en: 'Run', es: 'Correr', ja: '走る' },
  'Não foi possível abrir a prévia 3D.': { en: 'Could not load the 3D preview.', es: 'No se pudo abrir la vista 3D.', ja: '3Dプレビューを開けませんでした。' },
  // Navigation & Global Header/Footer"""))
edit('src/i18n/index.ts',('  CHALLENGE_STAGE_LABELS,','  CARAMELO_TRANSLATIONS,\n  CHALLENGE_STAGE_LABELS,'),('  _id: string,','  id: string,'),('  return {\n    nome: translateUiText(nome, lang),',"""  const entry = CARAMELO_TRANSLATIONS[id];
  if (lang !== 'pt' && entry && translateUiText(descricao, lang) === descricao) {
    return { nome: entry.name[lang], descricao: entry.description[lang] };
  }
  return {
    nome: translateUiText(nome, lang),"""))
rows="""rei|King Caramelo|Caramelo Rey|王様カラメロ|Royal cloak|Manto real|王のマント|A golden crown and a red mantle for the king of the streets.|Corona de oro y manto rojo para el rey de la calle.|街の王様にふさわしい金の冠と赤いマント。
cangaceiro|Outlaw Caramelo|Caramelo Cangaceiro|カンガセイロ・カラメロ|Leather and stars|Cuero y estrellas|革と星|A star-studded hat and crossed leather straps from the Brazilian backlands.|Sombrero con estrellas y correas cruzadas del sertón brasileño.|ブラジルの奥地を思わせる星飾りの帽子と交差した革ベルト。
pirata|Pirate Caramelo|Caramelo Pirata|海賊カラメロ|High seas|Alta mar|大海原|A striped shirt and a black hat for a neighborhood buccaneer.|Camiseta a rayas y sombrero negro para el bucanero del barrio.|しま模様のシャツと黒い帽子で街の海賊に変身。
astronauta|Astronaut Caramelo|Caramelo Astronauta|宇宙飛行士カラメロ|Moonbound|Rumbo a la Luna|月へ|Suit up in white and put on your space helmet for liftoff.|Ponte el traje blanco y el casco espacial para despegar.|白い宇宙服とヘルメットで月へ出発。
selecao|Number 10 Caramelo|Caramelo Número 10|背番号10のカラメロ|Brazil fan|Hincha de Brasil|ブラジル代表|Play for Brazil in the yellow number 10 jersey with green trim.|Juega por Brasil con la camiseta amarilla del 10 y los bordes verdes.|緑の縁取りが入った黄色の10番ユニフォームでブラジルを応援。
chef|Pizza Chef Caramelo|Caramelo Pizzero|ピザ職人カラメロ|Local chef|Chef del barrio|街のシェフ|The neighborhood chef wears a tall hat and a white jacket with red trim.|El chef del barrio luce gorro alto y chaqueta blanca con ribetes rojos.|街のシェフは背の高い帽子と赤い縁取りの白いコック服がお似合い。
mago|Wizard Caramelo|Caramelo Mago|魔法使いカラメロ|Stars and spells|Estrellas y hechizos|星と魔法|Cast spells in a pointed hat and a purple cloak covered in stars.|Lanza hechizos con sombrero de punta y capa morada de estrellas.|とんがり帽子と星をちりばめた紫のマントで魔法をかけよう。
carnaval|Carnival Caramelo|Caramelo de Carnaval|カーニバル・カラメロ|Samba parade|Desfile de samba|サンバの行進|Join the samba parade in bright feathers and gold trim.|Únete al desfile de samba con plumas de colores y adornos dorados.|色鮮やかな羽と金の飾りでサンバの行進に参加しよう。
junino|Festival Caramelo|Caramelo de Fiesta|お祭りカラメロ|June festivities|Fiesta de junio|六月祭|A straw hat and a red checked shirt for the June festival.|Sombrero de paja y camisa de cuadros rojos para la fiesta de junio.|麦わら帽子と赤いチェックのシャツで六月祭へ。
ninja|Ninja Caramelo|Caramelo Ninja|忍者カラメロ|Midnight shadow|Sombra nocturna|真夜中の影|Slip through the night in a dark vest and red headband.|Recorre la noche con chaleco oscuro y cinta roja.|黒いベストと赤い鉢巻きで夜の街を駆け抜けよう。"""
entries=''
for row in rows.splitlines():
 key,*values=row.split('|')
 entries+='  caramelo_'+key+': {\n'
 for field in ['name','subtitle','description']:
  entries+="    "+field+": { en: '%s', es: '%s', ja: '%s' },\n"%tuple(values[:3])
  values=values[3:]
 entries+='  },\n'
edit('src/i18n/catalogs.ts',('  caramelo_diabo_abissal: {',entries+'  caramelo_diabo_abissal: {'))
