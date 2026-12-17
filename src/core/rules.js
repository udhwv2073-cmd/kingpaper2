import { World } from './World.js';
import { CONFIG } from './config.js';

export const world = new World();

function cellOf(p) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= world.W || y >= world.H) return -1;
  const idx = y * world.W + x;
  return world.blocked[idx] ? -1 : idx;
}

/** Active power-up effects on a player (seconds left; shield is a count). */
export function effects(p) {
  if (!p.effects) p.effects = { speed: 0, ghost: 0, magnet: 0, shield: 0 };
  return p.effects;
}

function isHome(p) {
  const idx = cellOf(p);
  return idx >= 0 && world.owner[idx] === p.id;
}

function emptyBBox() {
  return { x0: 0, y0: 0, x1: -1, y1: -1 };
}

function growBBox(p, idx) {
  const x = idx % world.W;
  const y = (idx / world.W) | 0;
  const b = p.bbox;
  if (b.x1 < b.x0) {
    p.bbox = { x0: x, y0: y, x1: x, y1: y };
  } else {
    if (x < b.x0) b.x0 = x;
    if (y < b.y0) b.y0 = y;
    if (x > b.x1) b.x1 = x;
    if (y > b.y1) b.y1 = y;
  }
}

/** Remove a player's trail from the map. */
function clearTrail(p) {
  for (const idx of p.trailCells) {
    if (world.trail[idx] === p.id) world.trail[idx] = 0;
  }
  p.trailCells.length = 0;
  p.trailPoints.length = 0;
}

/** Remove all territory of a player (keeps `area` consistent). */
function clearTerritory(p) {
  const { owner } = world;
  for (let i = 0; i < owner.length; i++) {
    if (owner[i] === p.id) world.setOwner(i, 0);
  }
  p.area = 0;
  p.bbox = emptyBBox();
}

export function kill(victim, killer, reason) {
  if (!victim || !victim.alive) return;
  // a shield absorbs one hit from another player (cut / head-on)
  const fx = effects(victim);
  if (fx.shield > 0 && (reason === 'cut' || reason === 'head' || reason === 'spawn')) {
    fx.shield--;
    clearTrail(victim);
    if (world.onShield) world.onShield(victim, killer || null);
    return;
  }
  victim.alive = false;
  // تنظيف trailOrder عند الموت
  for (const idx of victim.trailCells) {
    world.trail[idx] = 0;
    world.trailOrder[idx] = 0;
  }
  clearTrail(victim);
  clearTerritory(victim);
  if (killer && killer !== victim) killer.kills++;
  if (world.onKill) world.onKill(victim, killer || null, reason);
}

export function onEnterCell(p, idx) {
  if (!p.alive) return;
  const { owner, trail, trailOrder } = world;

  if (world.blocked[idx]) return kill(p, null, 'wall');

  // a) touching a trail? (ghosts pass through trails)
  const t = effects(p).ghost > 0 ? 0 : trail[idx];
  if (t) {
    if (t === p.id) {
      const order = trailOrder[idx];
      const isRecent = p.trailCells.length - order <= CONFIG.SAFE_TRAIL_TAIL;
      if (!isRecent) return kill(p, p, 'self');
      return; // still on the fresh tail of our own trail
    }
    kill(world.players.get(t), p, 'cut');
  }

  // b) inside own territory?
  if (owner[idx] === p.id) {
    if (p.trailCells.length) capture(p);
    return;
  }

  // c) outside own territory -> extend trail
  if (trail[idx] === p.id) return; // ghost crossing its own trail
  if (trail[idx]) return;          // ghost crossing someone else's trail: leave it
  trail[idx] = p.id;
  trailOrder[idx] = p.trailCells.length;
  p.trailCells.push(idx);
  p.trailPoints.push({ x: p.x, y: p.y });
  growBBox(p, idx);
}

export function capture(p) {
  const { W, H, owner, trail } = world;
  if (!p.trailCells.length) return 0;

  const before = p.area;

  // 1) trail -> territory
  for (const idx of p.trailCells) {
    if (trail[idx] === p.id) trail[idx] = 0;
    world.setOwner(idx, p.id);
  }
  p.trailCells.length = 0;
  p.trailPoints.length = 0;

  // 2) search box = player bbox + 1 cell margin
  const x0 = Math.max(0, p.bbox.x0 - 1);
  const y0 = Math.max(0, p.bbox.y0 - 1);
  const x1 = Math.min(W - 1, p.bbox.x1 + 1);
  const y1 = Math.min(H - 1, p.bbox.y1 + 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const seen = new Uint8Array(bw * bh);
  const stack = [];

  const push = (x, y) => {
    const l = (y - y0) * bw + (x - x0);
    if (seen[l] || owner[y * W + x] === p.id) return;
    seen[l] = 1;
    stack.push(x, y);
  };

  // 3) flood the outside from the whole border of the box
  for (let x = x0; x <= x1; x++) { push(x, y0); push(x, y1); }
  for (let y = y0; y <= y1; y++) { push(x0, y); push(x1, y); }

  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    if (x > x0) push(x - 1, y);
    if (x < x1) push(x + 1, y);
    if (y > y0) push(x, y - 1);
    if (y < y1) push(x, y + 1);
  }

  // 4) everything not reached and not ours is enclosed
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!seen[(y - y0) * bw + (x - x0)]) {
        const idx = y * W + x;
        if (owner[idx] !== p.id && !world.blocked[idx]) world.setOwner(idx, p.id);
      }
    }
  }

  recomputeBBoxes();

  // A player whose whole territory was taken is eliminated
  for (const other of world.players.values()) {
    if (other !== p && other.alive && other.area <= 0) kill(other, p, 'land');
  }

  const gained = p.area - before;
  if (world.onCapture) world.onCapture(p, gained);
  return gained;
}

/** Rebuild every player's bounding box (territory + trail) in one pass. */
export function recomputeBBoxes() {
  for (const p of world.players.values()) p.bbox = emptyBBox();
  const { owner } = world;
  for (let i = 0; i < owner.length; i++) {
    const id = owner[i];
    if (id) {
      const p = world.players.get(id);
      if (p) growBBox(p, i);
    }
  }
  for (const p of world.players.values()) {
    for (const idx of p.trailCells) growBBox(p, idx);
  }
}

// Kept for backwards compatibility with older code
export const recomputeBBoxOfLosers = recomputeBBoxes;

/** Give a player a fresh round territory at (cx, cy) and bring them to life. */
export function spawnPlayer(p, cx, cy) {
  clearTrail(p);
  const R = CONFIG.SPAWN_RADIUS;
  cx = Math.floor(cx); cy = Math.floor(cy);
  p.x = cx + 0.5;
  p.y = cy + 0.5;
  p.alive = true;
  p.effects = { speed: 0, ghost: 0, magnet: 0, shield: 0 };
  p.bbox = emptyBBox();
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R * R) continue;
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= world.W || y >= world.H) continue;
      const idx = y * world.W + x;
      if (world.blocked[idx]) continue;
      if (world.trail[idx]) {
        // spawning on someone's trail cuts it
        const t = world.players.get(world.trail[idx]);
        if (t && t !== p) kill(t, null, 'spawn');
      }
      world.setOwner(idx, p.id);
    }
  }
  recomputeBBoxes();
  p.lastCell = cellOf(p);
}

/** Find a free place on the map, away from other players' land and heads. */
export function findSpawnPoint(minDist = 18) {
  const R = CONFIG.SPAWN_RADIUS;
  const margin = R + 6;
  let best = null, bestScore = -Infinity;
  for (let tries = 0; tries < 60; tries++) {
    const x = margin + Math.floor(Math.random() * (world.W - margin * 2));
    const y = margin + Math.floor(Math.random() * (world.H - margin * 2));
    if (world.blocked[y * world.W + x]) continue;
    let free = 0;
    for (let dy = -R - 2; dy <= R + 2; dy++) {
      for (let dx = -R - 2; dx <= R + 2; dx++) {
        const i = (y + dy) * world.W + (x + dx);
        if (!world.owner[i] && !world.blocked[i]) free++;
      }
    }
    let nearest = Infinity;
    for (const o of world.players.values()) {
      if (o.alive) nearest = Math.min(nearest, Math.hypot(o.x - x, o.y - y));
    }
    const score = free + Math.min(nearest, minDist * 2);
    if (score > bestScore) { bestScore = score; best = { x, y }; }
    if (nearest >= minDist && free === (2 * R + 5) ** 2) break;
  }
  return best;
}

export function checkHeadOn() {
  const list = [...world.players.values()].filter(p => p.alive);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!a.alive || !b.alive) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) > CONFIG.HEAD_HIT_DIST) continue;
      const aHome = isHome(a), bHome = isHome(b);
      if (aHome && !bHome) kill(b, a, 'head');
      else if (bHome && !aHome) kill(a, b, 'head');
      else if (!aHome && !bHome) {
        // both outside: the one with less land loses (both on a tie)
        if (a.area > b.area) kill(b, a, 'head');
        else if (b.area > a.area) kill(a, b, 'head');
        else { kill(a, b, 'head'); kill(b, a, 'head'); }
      }
    }
  }
}

export function updatePlayer(p, dt) {
  if (!p.alive) return;
  let diff = Math.atan2(Math.sin(p.targetAngle - p.angle), Math.cos(p.targetAngle - p.angle));
  const maxTurn = CONFIG.TURN_RATE * world.mods.turn * dt;
  diff = Math.max(-maxTurn, Math.min(maxTurn, diff));
  p.angle += diff;

  const fx = effects(p);
  const step = CONFIG.PLAYER_SPEED * world.mods.speed * (p.speedMul || 1) * (fx.speed > 0 ? 1.5 : 1) * dt;
  p.x += Math.cos(p.angle) * step;
  p.y += Math.sin(p.angle) * step;

  const idx = cellOf(p);
  if (idx < 0) return kill(p, null, 'wall');
  if (idx !== p.lastCell) {
    const path = p.lastCell >= 0 ? cellsBetween(p.lastCell, idx) : [idx];
    for (const c of path) {
      if (c === p.lastCell) continue;
      onEnterCell(p, c);
      if (!p.alive) return;
    }
    p.lastCell = idx;
  }
}

function cellsBetween(a, b) {
  const points = [];
  let x0 = a % world.W;
  let y0 = (a / world.W) | 0;
  const x1 = b % world.W;
  const y1 = (b / world.W) | 0;
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;

  while (true) {
    points.push(y0 * world.W + x0);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return points;
}

export { cellsBetween };
