import React from 'react';
import { Award, ChevronDown, Clock3, Coins, Download, Expand, Home, RotateCcw, Route, Share2, Star, Trophy } from 'lucide-react';
import { useI18n } from '../../i18n';
import './race.css';

type Action = () => void;
interface ResultProps {
  photo: string | null;
  title: string;
  mode: string;
  reason: string;
  score: number;
  best: number;
  stars?: number;
  distance: number;
  duration: string;
  reward: number;
  details: [string,string | number][];
  expanded: boolean;
  toggleDetails: Action;
  zoom: Action;
  restart: Action;
  menu: Action;
  garage: Action;
  ranking: Action;
  share: Action;
  download: Action;
  whatsapp: Action;
  stories: Action;
  toast: string | null;
}

export function RunResult(p: ResultProps) {
  const { tr, intlLocale } = useI18n();
  const number = (n:number) => Math.floor(n).toLocaleString(intlLocale);
  const stars = p.stars;
  const record = Math.floor(p.score) > p.best;
  return (
    <section className="run-result" aria-label={p.title}>
      {p.photo && <button className="run-shot" onClick={p.zoom} aria-label={tr('Foto da Partida')}>
        <img src={p.photo} alt={tr('Foto da Partida')} />
        <Expand size={17}/>
      </button>}
      <div className="run-body">
        <header>
          <small>{p.mode}</small>
          <h2>{p.title}</h2>
          {p.reason && <p>{p.reason}</p>}
        </header>
        <div className="run-score">
          <strong>{number(p.score)}</strong>
          <span>{tr('PONTOS')}</span>
        </div>
        <div className="run-best">
          <Trophy size={16} />
          {record ? tr('⭐ NOVO RECORDE!').replace('⭐','').trim() : tr('MELHOR RECORDE') + ' · ' + number(p.best)}
        </div>
        {stars !== undefined && <div className="run-stars" role="img" aria-label={tr('⭐ ESTRELAS CONQUISTADAS')+' '+p.stars+'/10'}>
          {Array.from({length:10},(_,i)=><Star key={i} size={18} strokeWidth={2} fill={i<stars?'currentColor':'none'} color={i<stars?'#ffdb70':'#71968a'}/>)}
        </div>}
        <dl className="run-stats">
          <div><dt><Route/>{tr('DISTÂNCIA')}</dt><dd>{number(p.distance)} m</dd></div>
          <div><dt><Clock3/>{tr('Tempo')}</dt><dd>{p.duration}</dd></div>
          <div><dt><Coins/>OssoCoins</dt><dd>+{number(p.reward)}</dd></div>
        </dl>
        <button className="run-details" aria-expanded={p.expanded} onClick={p.toggleDetails}>
          {tr('DESEMPENHO DA PARTIDA')}<ChevronDown size={15}/>
        </button>
        {p.expanded && <dl className="run-more">{p.details.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        <div className="run-actions">
          <button onClick={p.restart}><RotateCcw size={18}/>{tr('JOGAR NOVAMENTE')}</button>
          <details>
            <summary aria-label={tr('Compartilhar')} title={tr('Compartilhar')}><Share2 size={19}/></summary>
            <div className="run-share">
              <button onClick={p.whatsapp}>WhatsApp</button>
              <button onClick={p.stories}>Stories</button>
              <button onClick={p.download}><Download size={14}/>{tr('Baixar')}</button>
              <button onClick={p.share}><Share2 size={14}/>{tr('Compartilhar')}</button>
            </div>
          </details>
        </div>
        <nav>
          <button onClick={p.ranking}><Trophy/>{tr('RANKING')}</button>
          <button onClick={p.garage}><Award/>{tr('GARAGEM')}</button>
          <button onClick={p.menu}><Home/>{tr('MENU')}</button>
        </nav>
        {p.toast && <p role="status">{p.toast}</p>}
      </div>
    </section>
  );
}
