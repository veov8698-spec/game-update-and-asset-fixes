import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { registerProductionServiceWorker } from './services/devicePerformance';

registerProductionServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

if (location.search.includes('viewer')) setTimeout(() => import('./_viewer').then((m) => m.viewer(location.search.includes('cars') ? 'cars' : 'animals')), 500);
