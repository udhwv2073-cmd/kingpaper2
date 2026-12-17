import { World } from './World.js';
import { Player } from './Player.js';
import { CONFIG } from './config.js';

export const world = new World();

function isHome(p) {
  const idx = Math.floor(p.y) * world.W + Math.floor(p.x);
  return world.owner[idx] === p.id;
}

function growBBox(p, idx) {
  const x = idx % world.W;
  const y = Math.floor(idx / world.W);
  if (p.bbox.x0 === 0 && p.bbox.y0 === 0 && p.bbox.x1 === 0 && p.bbox.y1 === 0) {
    p.bbox = { x0: x, y0: y, x1: x, y1: y };
  } else {
    p.bbox.x0 = Math.min(p.bbox.x0, x);
    p.bbox.y0 = Math.min(p.bbox.y0, y);
    p.bbox.x1 = Math.max(p.bbox.x1, x);
    p.bbox.y1 = Math.max(p.bbox.y1, y);
  }
}

function clearOwnedCells(p) {
  for (let i = 0; i < world.owner.length; i++) {
    if (world.owner[i] === p.id) {
      world.owner[i] = 0;
    }
  }
  for (const idx of p.trailCells) {
    world.trail[idx] = 0;
  }
  p.trailCells.length = 0;
  p.trailPoints.length = 0;
  p.bbox = { x0: 0, y0: 0, x1: 0, y1: 0 };
}

function kill(victim, killer, reason) {
  if (!victim.alive) return;
  victim.alive = false;
  for (const idx of victim.trailCells) {
    world.trail[idx] = 0;
    world.trailOrder[idx] = 0;
  }
  clearOwnedCells(victim);
  if (killer && killer !== victim) killer.kills++;
}

export function onEnterCell(p, idx) {
  const { owner, trail, trailOrder } = world;
  
  // a) touching a trail?
  const t = trail[idx];
  if (t) {
    if (t === p.id) {
      const order = trailOrder[idx];
      const isRecent = p.trailCells.length - order <= CONFIG.SAFE_TRAIL_TAIL;
      if (!isRecent) return kill(p, p, 'self');
    } else {
      kill(world.players.get(t), p, 'cut');
    }
  }
  
  // b) inside own territory?
  if (owner[idx] === p.id) {
    if (p.trailCells.length) capture(p);
    return;
  }
  
  // c) outside own territory -> extend trail
  trail[idx] = p.id;
  trailOrder[idx] = p.trailCells.length;
  p.trailCells.push(idx);
  p.trailPoints.push({ x: p.x, y: p.y });
}

export function capture(p) {
  const { W, H, owner, trail } = world;
  
  // 1) trail -> territory
  for (const idx of p.trailCells) {
    trail[idx] = 0;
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
  
  // 3) seed from the whole border of the box
  for (let x = x0; x <= x1; x++) {
    push(x, y0);
    push(x, y1);
  }
  for (let y = y0; y <= y1; y++) {
    push(x0, y);
    push(x1, y);
  }
  
  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    if (x > x0) push(x - 1, y);
    if (x < x1) push(x + 1, y);
    if (y > y0) push(x, y - 1);
    if (y < y1) push(x, y + 1);
  }
  
  // 4) everything not reached and not ours is enclosed
  let gained = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = y * W + x;
      if (!seen[(y - y0) * bw + (x - x0)] && owner[idx] !== p.id) {
        world.setOwner(idx, p.id);
        gained++;
      }
    }
  }
  
  recomputeBBoxOfLosers();
}

export function recomputeBBoxOfLosers() {
  for (const p of world.players.values()) {
    clearOwnedCells(p);
    for (let i = 0; i < world.owner.length; i++) {
      if (world.owner[i] === p.id) {
        growBBox(p, i);
      }
    }
  }
}

export function checkHeadOn() {
  const list = [...world.players.values()].filter(p => p.alive);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) > CONFIG.HEAD_HIT_DIST) continue;
      const aHome = isHome(a), bHome = isHome(b);
      if (aHome && !bHome) kill(b, a, 'head');
      else if (bHome && !aHome) kill(a, b, 'head');
      else if (!aHome && !bHome) {
        kill(a, b, 'head');
        kill(b, a, 'head');
      }
    }
  }
}

export function updatePlayer(p, dt) {
  let diff = Math.atan2(Math.sin(p.targetAngle - p.angle), Math.cos(p.targetAngle - p.angle));
  const maxTurn = CONFIG.TURN_RATE * dt;
  diff = Math.max(-maxTurn, Math.min(maxTurn, diff));
  p.angle += diff;
  
  const step = CONFIG.PLAYER_SPEED * dt;
  p.x += Math.cos(p.angle) * step;
  p.y += Math.sin(p.angle) * step;
  
  const cx = Math.floor(p.x), cy = Math.floor(p.y);
  if (cx < 0 || cy < 0 || cx >= world.W || cy >= world.H) return kill(p, null, 'wall');
  const idx = cy * world.W + cx;
  if (idx !== p.lastCell) {
    for (const c of cellsBetween(p.lastCell, idx)) {
      onEnterCell(p, c);
    }
    p.lastCell = idx;
  }
}

function cellsBetween(a, b) {
  const points = [];
  let x0 = a % world.W;
  let y0 = Math.floor(a / world.W);
  const x1 = b % world.W;
  const y1 = Math.floor(b / world.W);
  let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  let dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1; 
  let err = dx + dy, e2;
  
  while (true) {
    points.push(y0 * world.W + x0);
    if (x0 === x1 && y0 === y1) break;
    e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return points;
}
