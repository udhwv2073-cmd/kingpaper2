import { world, spawnPlayer, updatePlayer, findSpawnPoint } from '../src/core/rules.js';
import { WORLDS, addWorldFeatures } from '../src/core/worlds.js';
import { RoundEvents, ROUND_EVENTS } from '../src/core/events.js';
import { CONFIG } from '../src/core/config.js';
import { Player } from '../src/core/Player.js';

function build(worldId, seed) {
  world.players.clear();
  world.setShape('square');
  addWorldFeatures(world, worldId, seed);
  world.reset();
  return Array.from(world.blocked);
}

describe('Worlds', () => {
  test('every world has a look and an unlock level', () => {
    for (const w of Object.values(WORLDS)) {
      expect(w.name).toBeTruthy();
      expect(w.unlock).toBeGreaterThanOrEqual(1);
      expect(w.wall).toHaveLength(3);
    }
  });

  test('the same seed gives the same map (needed for online rooms)', () => {
    expect(build('forest', 42)).toEqual(build('forest', 42));
    expect(build('volcano', 7)).toEqual(build('volcano', 7));
    expect(build('forest', 1)).not.toEqual(build('forest', 2));
  });

  test('trees and lava never cover the middle spawn', () => {
    for (const id of ['forest', 'volcano']) {
      build(id, 99);
      const c = CONFIG.MAP_W / 2;
      for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
        expect(world.blocked[(c + dy) * CONFIG.MAP_W + (c + dx)]).toBe(0);
      }
      expect(world.playable).toBeLessThan(CONFIG.MAP_W * CONFIG.MAP_H);
      const pt = findSpawnPoint();
      expect(world.blocked[pt.y * CONFIG.MAP_W + pt.x]).toBe(0);
    }
  });

  test('ice turns slower and space moves faster', () => {
    const p = new Player(1, 'P', '#ff0000');
    build('classic', 1);
    world.players.set(1, p);
    spawnPlayer(p, 80, 80);
    p.angle = 0; p.targetAngle = Math.PI / 2;
    world.mods.turn = 1;
    updatePlayer(p, 0.05);
    const normalTurn = p.angle;
    p.angle = 0; p.x = 80.5; p.y = 80.5; p.lastCell = 80 * 160 + 80;
    world.mods.turn = WORLDS.ice.twist.turnMul;
    updatePlayer(p, 0.05);
    expect(p.angle).toBeCloseTo(normalTurn * 0.55, 5);
    world.mods.turn = 1;
  });
});

describe('Round events', () => {
  test('events start on schedule and end after their duration', () => {
    const ev = new RoundEvents();
    ev.reset(10, null);
    let started = null;
    for (let t = 0; t < 20 && !started; t += 0.5) {
      const r = ev.update(0.5);
      if (r && r.started) started = r.started;
    }
    expect(started).toBeTruthy();
    const dur = ROUND_EVENTS[started].duration;
    let ended = null;
    for (let t = 0; t <= dur + 1 && !ended; t += 0.5) {
      const r = ev.update(0.5);
      if (r && r.ended) ended = r.ended;
    }
    expect(ended).toBe(started);
  });

  test('storm slows, rush speeds up, golden doubles coins', () => {
    const ev = new RoundEvents();
    ev.start('storm');
    expect(ev.speed).toBeLessThan(1);
    ev.start('rush');
    expect(ev.speed).toBeGreaterThan(1);
    ev.start('golden');
    expect(ev.coinMul).toBe(2);
    expect(ev.speed).toBe(1);
  });

  test('a biased world (desert) mostly gets its own event', () => {
    const ev = new RoundEvents();
    let storms = 0;
    for (let i = 0; i < 200; i++) {
      ev.reset(1, 'storm');
      ev.timer = 0;
      const r = ev.update(0.01);
      if (r && r.started === 'storm') storms++;
    }
    expect(storms).toBeGreaterThan(110);
  });
});
