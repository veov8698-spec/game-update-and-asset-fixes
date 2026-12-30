import assert from 'node:assert/strict';
import test from 'node:test';
import { BrasilWorld } from './world';
import { BRASIL_MAPS } from './maps';
import { RiderRoute } from './riderRoute';

test('antecipa ônibus em sentido contrário e reserva a largura da moto', () => {
  const route = new RiderRoute(3.15);
  const danger = [0, 0, 0];
  route.begin(0, -10, 26);
  route.observe(0, -83, 1.45, 4, -12);
  route.observe(4.6, -43, 0.9, 1);
  assert.equal(route.choose(1, 0, 1 / 60, true, danger), 0);
  assert.ok(danger[1] > 0 && danger[2] > 0);
  assert.equal(route.shoulderSafe(1), false);
  assert.equal(route.shoulderSafe(-1), true);
});

test('prevê onde o animal estará e ignora obstáculos que já passaram', () => {
  const route = new RiderRoute(3.15);
  const danger = [0, 0, 0];
  route.begin(0, -10, 20);
  route.observe(-3.15, -31, 0.42, 0.4, 0, 3.15);
  route.observe(-3.15, -3, 1.1, 2.4);
  assert.equal(route.choose(1, 3.15, 1 / 60, true, danger), 0);
  assert.equal(danger[0], 0);
  assert.ok(danger[1] > 0);
});

test('freia no bloqueio, protege a trajetória e retoma velocidade com a abertura da faixa', () => {
  const route = new RiderRoute(3.15);
  const danger = [0, 0, 0];
  for (let i = 0; i < 36; i++) {
    route.begin(0, -10, 20);
    route.observe(0, -25, 4.75, 1);
    assert.equal(route.choose(1, 0, 1 / 60, true, danger), 1);
  }
  assert.ok(route.brake > 0.5);
  route.begin(0, -10, 20);
  route.observe(-1.5, -25, 1.8, 1);
  assert.equal(route.choose(1, 0, 1 / 60, true, danger), 2);
  for (let i = 0; i < 60; i++) {
    route.begin(3.15, -10, 20);
    route.choose(2, 0, 1 / 60, true, danger);
  }
  assert.ok(route.brake < 0.02);
});

test('gera um único impulso de suspensão por contato e respeita a trava da cutscene', () => {
  const route = new RiderRoute(3.15);
  for (let i = 0; i < 3; i++) {
    route.begin(0, -10, 20);
    route.observe(0, -10, 0.8, 0.6, 0, 0, 0.38, true);
    assert.equal(route.choose(1, 0, 1 / 60, false, [0, 0, 0]), 1);
    assert.equal(route.bump, i === 0);
  }
  route.reset();
  assert.equal(route.brake, 0);
  assert.equal(route.bump, false);
});

test('volta da faixa lateral ao centro livre sem cruzar um obstáculo', () => {
  const route = new RiderRoute(3.15);
  route.begin(3.15, -10, 20);
  route.observe(0, -30, 0.7, 1);
  assert.equal(route.choose(2, 3.15, 1 / 60, true, []), 2);
  route.begin(3.15, -10, 20);
  assert.equal(route.choose(2, 3.15, 1 / 60, true, []), 1);
});

test('salta sobre o jacaré sem consumir o ataque ao Caramelo', () => {
  const world = new BrasilWorld(BRASIL_MAPS.pantanal, 1);
  const route = new RiderRoute(3.15);
  const gator = { kind: 'gator', collide: false, state: 'alert', dist: 14, hit: false };
  Object.assign(world, { D: 0, hz: [gator] });
  for (const z of [-10, -14, -18, -24]) {
    route.begin(0, z, 20);
    world.scanRiderRoute(route);
    assert.equal(Math.sign(route.jumpPitch), z === -24 ? 0 : Math.sign(14 + z));
    if (z === -14) assert.ok(route.jumpHeight > 1.5);
    if (z === -24) assert.equal(route.jumpHeight, 0);
  }
  assert.equal(gator.hit, false);
});

test('desvia da trajetória de um animal que atravessa mesmo com vx genérico zerado', () => {
  const world = new BrasilWorld(BRASIL_MAPS.pampa, 1);
  const route = new RiderRoute(3.15);
  const cow = { kind: 'cow', collide: true, solid: true, state: 'run', dist: 30,
    x: -4, hw: 0.8, hd: 0.6, vd: 0, vx: 0, ud: { critter: true, dir: 1, speed: 4 } };
  Object.assign(world, { D: 0, hz: [cow] });
  route.begin(0, -10, 20);
  world.scanRiderRoute(route);
  assert.notEqual(route.choose(1, 0, 1 / 60, true, []), 1);
});
