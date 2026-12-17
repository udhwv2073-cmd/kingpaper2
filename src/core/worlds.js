/**
 * @file worlds.js
 * @description العوالم: لكل عالم مظهر خاص وميزة تغيّر طريقة اللعب.
 */

export const WORLDS = {
  classic: {
    icon: '🏰', name: 'المملكة', unlock: 1,
    desc: 'العالم الأصلي — بدون مفاجآت',
    bg: '#0f0f1e', floor: '#1a1a2e', grid: 'rgba(255,255,255,0.04)', border: 'rgba(255,80,80,0.8)',
    wall: [52, 52, 79], wallTop: [70, 70, 100],
    ambient: null,
    twist: {},
  },
  forest: {
    icon: '🌳', name: 'الغابة', unlock: 1,
    desc: 'أشجار متناثرة تسدّ الطريق — خطّط مسارك',
    bg: '#0b1a10', floor: '#12261a', grid: 'rgba(160,255,160,0.05)', border: 'rgba(120,200,90,0.8)',
    wall: [34, 78, 40], wallTop: [58, 120, 60],
    ambient: { kind: 'leaf', color: 'rgba(132,204,22,0.55)', count: 26 },
    twist: { trees: true },
  },
  ice: {
    icon: '❄️', name: 'الجليد', unlock: 2,
    desc: 'الأرض زلقة: الدوران أبطأ',
    bg: '#0b1626', floor: '#16263d', grid: 'rgba(186,230,253,0.07)', border: 'rgba(125,211,252,0.9)',
    wall: [96, 140, 170], wallTop: [170, 210, 235],
    ambient: { kind: 'snow', color: 'rgba(255,255,255,0.7)', count: 60 },
    twist: { turnMul: 0.55 },
  },
  desert: {
    icon: '🏜️', name: 'الصحراء', unlock: 3,
    desc: 'العواصف الرملية تأتي كثيراً وتبطّئ الجميع',
    bg: '#1f160b', floor: '#2e2212', grid: 'rgba(253,224,171,0.06)', border: 'rgba(245,158,11,0.85)',
    wall: [120, 90, 50], wallTop: [170, 130, 70],
    ambient: { kind: 'dust', color: 'rgba(253,230,138,0.35)', count: 45 },
    twist: { eventBias: 'storm', eventEvery: 30 },
  },
  space: {
    icon: '🌌', name: 'الفضاء', unlock: 5,
    desc: 'جاذبية منخفضة: الجميع أسرع والقوى الخاصة أكثر',
    bg: '#05030f', floor: '#0d0a22', grid: 'rgba(167,139,250,0.07)', border: 'rgba(167,139,250,0.9)',
    wall: [60, 40, 110], wallTop: [95, 70, 160],
    ambient: { kind: 'star', color: 'rgba(255,255,255,0.8)', count: 90 },
    twist: { speedMul: 1.15, powerupRate: 1.8 },
  },
  volcano: {
    icon: '🌋', name: 'البركان', unlock: 8,
    desc: 'برك حمم في كل مكان — لمسة واحدة تحرقك',
    bg: '#160606', floor: '#240c0a', grid: 'rgba(252,165,165,0.05)', border: 'rgba(239,68,68,0.95)',
    wall: [180, 50, 20], wallTop: [251, 146, 60],
    ambient: { kind: 'ember', color: 'rgba(251,146,60,0.8)', count: 50 },
    twist: { lava: true },
  },
};

/** Deterministic random so every player of an online room gets the same map. */
export function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Add the world's own obstacles (trees, lava) on top of the map shape.
 * Keeps the middle and the bot spawn ring clear.
 */
export function addWorldFeatures(world, worldId, seed = 12345) {
  const def = WORLDS[worldId] || WORLDS.classic;
  const { W, H, blocked } = world;
  const rand = seeded(seed);
  const cx = W / 2, cy = H / 2;
  const ring = Math.min(W, H) * 0.33;
  const safe = (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    if (d < 14) return false;                    // the player's spawn
    if (Math.abs(d - ring) < 9) return false;    // the bots' spawn ring
    return x > 4 && y > 4 && x < W - 5 && y < H - 5;
  };
  const blob = (x0, y0, r) => {
    for (let y = Math.floor(y0 - r); y <= y0 + r; y++) {
      for (let x = Math.floor(x0 - r); x <= x0 + r; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const wobble = r * (0.75 + 0.25 * Math.sin(x * 1.7 + y * 2.3));
        if (Math.hypot(x - x0, y - y0) <= wobble) blocked[y * W + x] = 1;
      }
    }
  };
  if (def.twist.trees) {
    let placed = 0;
    for (let i = 0; i < 400 && placed < 38; i++) {
      const x = 6 + rand() * (W - 12), y = 6 + rand() * (H - 12);
      if (!safe(x, y)) continue;
      blob(x, y, 1 + rand() * 1.3);
      placed++;
    }
  }
  if (def.twist.lava) {
    let placed = 0;
    for (let i = 0; i < 400 && placed < 11; i++) {
      const x = 10 + rand() * (W - 20), y = 10 + rand() * (H - 20);
      if (!safe(x, y)) continue;
      blob(x, y, 2.5 + rand() * 3);
      placed++;
    }
  }
  let n = 0;
  for (let i = 0; i < blocked.length; i++) if (!blocked[i]) n++;
  world.playable = n;
}

/** Background particles drawn in screen space (snow, stars, embers ...) */
export class Ambient {
  constructor() {
    this.items = [];
    this.kind = null;
  }

  set(def, w, h) {
    this.items.length = 0;
    this.def = def && def.ambient;
    if (!this.def) return;
    for (let i = 0; i < this.def.count; i++) this.items.push(this.spawn(w, h, true));
  }

  spawn(w, h, anywhere) {
    const k = this.def.kind;
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : (k === 'ember' ? h + 5 : -5),
      r: k === 'star' ? Math.random() * 1.4 + 0.3 : Math.random() * 2 + 1,
      vx: k === 'dust' ? 40 + Math.random() * 60 : (Math.random() - 0.5) * 20,
      vy: k === 'snow' ? 20 + Math.random() * 30 : k === 'leaf' ? 15 + Math.random() * 20 : k === 'ember' ? -(20 + Math.random() * 40) : k === 'dust' ? 5 : 0,
      tw: Math.random() * Math.PI * 2,
    };
  }

  update(dt, w, h) {
    if (!this.def) return;
    for (let i = 0; i < this.items.length; i++) {
      const p = this.items[i];
      p.x += p.vx * dt + (this.def.kind === 'leaf' ? Math.sin(p.tw) * 15 * dt : 0);
      p.y += p.vy * dt;
      p.tw += dt * 2;
      if (p.y > h + 10 || p.y < -10 || p.x > w + 10 || p.x < -10) this.items[i] = this.spawn(w, h, false);
      if (this.def.kind === 'dust' && p.x > w + 5) { p.x = -5; }
    }
  }

  draw(ctx) {
    if (!this.def) return;
    ctx.fillStyle = this.def.color;
    for (const p of this.items) {
      if (this.def.kind === 'star') ctx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(p.tw));
      ctx.beginPath();
      if (this.def.kind === 'leaf') ctx.ellipse(p.x, p.y, p.r * 1.8, p.r, p.tw, 0, Math.PI * 2);
      else ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
