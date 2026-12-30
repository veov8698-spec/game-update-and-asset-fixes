import {createRoot} from 'react-dom/client'
import {RunnerCanvas} from './previewRunner'
import '../src/index.css'
const params=new URLSearchParams(location.search)
const mapId=params.get('map') || (params.has('beach')?'praia':'favela')
import { SteeringPad } from '../src/components/game/SteeringPad'
import '../src/components/game/race.css'
const controls={current:null}
createRoot(document.getElementById('game')!).render(<><RunnerCanvas phase={params.has('run')?'playing':'title'} mapId={mapId} skyPreset="tropical_morning" inspectedHouseId={null} runNonce={1} difficulty="infinite" graphicsPreset="low" renderDistance="medium" fpsLimit={30} playMode="moto" controlScheme={params.has('pad')?'buttons':'drag'} equippedCarameloId="caramelo_ninja" controlTriggerRef={controls} onSceneReady={()=>console.log('Mapa pronto',mapId)} onHudUpdate={()=>{}} onGameOver={()=>{}} /><div style={{position:'fixed',bottom:26,left:18,zIndex:55}}><SteeringPad controls={controls} inverted={false}/></div></>)
