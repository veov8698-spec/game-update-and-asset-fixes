import * as THREE from 'three';
import { applyGroupLodState } from './builders';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { createInitialPlayerState, stepPlayerPhysicsInPlace, triggerSingleTapJump } from './rules';
import { getResultArt } from './resultArt';
import { BrasilWorld } from './brasil/world';
import { BRASIL_MAPS } from './brasil/maps';
import { RiderRoute } from './brasil/riderRoute';

test('every mode and outcome has a distinct result asset', () => {
  const urls = new Set<string>();
  for (const mode of ['caramelo', 'moto'] as const) for (const won of [true, false]) {
    const url = getResultArt(mode, won);
    assert.ok(url.endsWith(mode + '-' + (won ? 'vitoria' : 'derrota') + '.webp'));
    assert.ok(existsSync('public' + url));
    urls.add(url);
  }
  assert.equal(urls.size, 4);
});

test('mobile swipe and hold are bounded at 20 to 120 FPS in both modes', () => {
  for (const dog of [false, true]) for (const held of [false, true]) for (const fps of [20, 30, 60, 120]) {
    const state = triggerSingleTapJump(createInitialPlayerState(), true).state;
    let peak = 0;
    for (let frame = 0; frame < fps * 2; frame++) {
      stepPlayerPhysicsInPlace(state, 1 / fps, 'medium', dog, held, true);
      peak = Math.max(state.y, peak);
      if (state.y > 0.1) assert.equal(triggerSingleTapJump(state, true).jumped, false);
    }
    assert.ok(peak > 1.6 && peak < 2, 'peak ' + peak);
    assert.equal(state.y, 0);
    assert.equal(state.isJumping, false);
  }
});

test('rider clears the jaws on the same frame as the bite and the snap is emitted', () => {
  const world = new BrasilWorld(BRASIL_MAPS.amazonia, 777);
  world.debugSpawnGator(180, 1);
  const rider = new RiderRoute(3.15);
  const ps = createInitialPlayerState();
  let snapped = false;
  for (let frame = 0; frame < 180; frame++) {
    const y = world.riderJumpHeight(-12, 30, 1);
    const events = world.update(1/30, 1, ps, frame/30, false, {x:0,y,z:-12,role:'moto',active:true});
    if (Math.abs(world.distance - 168) > 2) continue;
    rider.beginJump(-12, 30);
    world.scanGatorJumps(rider);
    assert.equal(y, rider.jumpHeight);
    assert.ok(y > 1.5);
    assert.ok(!events.some(e => e.type === 'gator_hit_companion'));
    if (events.some(e => e.type === 'sfx' && e.name === 'gator_snap')) snapped = true;
  }
  world.dispose();
  assert.ok(snapped);
});

test('Amazon canopy shares positions with near trees and switches without duplicate meshes', () => {
  const world = new BrasilWorld(BRASIL_MAPS.amazonia, 777);
  for (const compact of [true, false]) {
    const slot = world.buildSlot(0, 'left', undefined, compact);
    const distant = slot.children.filter(o => o.userData.mergedLodBucket === 'farFacade');
    assert.ok(distant.length >= 2);
    for (const tree of distant) {
      assert.ok(tree instanceof THREE.Mesh);
      const near = slot.children.find(o => o !== tree && o instanceof THREE.Mesh &&
        o.geometry.attributes.position === tree.geometry.attributes.position);
      assert.ok(near);
      assert.ok(tree.geometry.index.count < tree.geometry.attributes.position.count);
      for (const lod of [0, 1, 2, 1, 0] as const) {
        applyGroupLodState(slot, lod);
        assert.equal(tree.visible, lod === 2);
        assert.equal(near.visible, !tree.visible);
      }
    }
  }
  world.dispose();
});
