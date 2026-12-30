import assert from 'node:assert/strict';
import test from 'node:test';
import { simulate } from '../../../scripts/riderSim';

// Regressão da IA do Motoboy: antes da previsão de trajetória eram ~4,6 batidas/min neste cenário denso.
test('motoboy desvia de tráfego denso com menos de 1 batida por minuto', () => {
  let crashes = 0;
  for (let i = 1; i <= 12; i++) crashes += simulate(i * 97).crashes;
  assert.ok(crashes / 24 < 1, `batidas/min = ${(crashes / 24).toFixed(2)}`);
});
