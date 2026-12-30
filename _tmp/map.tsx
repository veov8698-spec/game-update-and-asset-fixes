import {createRoot} from 'react-dom/client'
import {RunnerCanvas} from '../src/components/RunnerCanvas'
import '../src/index.css'
const params=new URLSearchParams(location.search)
const mapId=params.get('map') || (params.has('beach')?'praia':'favela')
createRoot(document.getElementById('game')!).render(<RunnerCanvas phase={params.has('run')?'playing':'title'} mapId={mapId} skyPreset="tropical_morning" inspectedHouseId={null} runNonce={1} difficulty="infinite" graphicsPreset="medium" fpsLimit={30} playMode="caramelo" equippedCarameloId="caramelo_ninja" controlTriggerRef={{current:null}} onSceneReady={()=>console.log('Mapa pronto',mapId)} onHudUpdate={()=>{}} onGameOver={()=>{}} />)
