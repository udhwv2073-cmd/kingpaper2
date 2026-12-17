/**
 * @file powerups.js
 * @description القوى الخاصة والعملات على الخريطة.
 *  ⚡ سرعة  🛡️ درع  👻 شبح  🧲 مغناطيس  💰 عملة
 */

import { world, effects } from './rules.js';
import { t } from '../i18n/index.js';

export const POWERUPS = {
  speed:  { icon: '⚡', color: '#FACC15', duration: 5 },
  shield: { icon: '🛡️', color: '#38BDF8', duration: 0 },
  ghost:  { icon: '👻', color: '#C4B5FD', duration: 5 },
  magnet: { icon: '🧲', color: '#F87171', duration: 8 },
  coin:   { icon: '💰', color: '#F59E0B', duration: 0 },
};

for (const [id, d] of Object.entries(POWERUPS)) Object.defineProperty(d, 'name', { get: () => t(`pu.${id}`) });

const MAX_POWERUPS = 6;
const MAX_COINS = 14;
const PICK_DIST = 1.1;
const MAGNET_RANGE = 9;

export class PowerUpManager {
  constructor() {
    this.items = [];
    this.timer = 2;
    this.coinTimer = 0.5;
    this.nextId = 1;
    this.enabled = true;
    this.fancy = true; // glow effects (off on battery-saving quality)
    this.rate = 1;     // spawn speed (the space world has more power-ups)
  }

  reset() {
    this.items.length = 0;
    this.timer = 2;
    this.coinTimer = 0.5;
  }

  randomFreeCell() {
    for (let i = 0; i < 40; i++) {
      const x = 4 + Math.floor(Math.random() * (world.W - 8));
      const y = 4 + Math.floor(Math.random() * (world.H - 8));
      const idx = y * world.W + x;
      if (world.blocked[idx] || world.trail[idx]) continue;
      if (this.items.some(it => Math.abs(it.x - x) < 3 && Math.abs(it.y - y) < 3)) continue;
      return { x: x + 0.5, y: y + 0.5 };
    }
    return null;
  }

  spawn(type) {
    const c = this.randomFreeCell();
    if (!c) return;
    this.items.push({ id: this.nextId++, type, x: c.x, y: c.y, born: performance.now() });
  }

  /**
   * @param {number} dt
   * @param {Iterable} players
   * @param {object} human
   * @param {(player, item) => void} onPick
   */
  update(dt, playerList, human, onPick) {
    const players = [...playerList]; // may be an iterator: make it reusable
    // count down active effects
    for (const p of players) {
      if (!p.alive) continue;
      const fx = effects(p);
      for (const k of ['speed', 'ghost', 'magnet']) if (fx[k] > 0) fx[k] = Math.max(0, fx[k] - dt);
    }
    if (!this.enabled) return;

    const powerCount = this.items.filter(i => i.type !== 'coin').length;
    const coinCount = this.items.length - powerCount;

    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = (5 + Math.random() * 4) / this.rate;
      if (powerCount < MAX_POWERUPS) {
        const types = ['speed', 'speed', 'shield', 'ghost', 'magnet'];
        this.spawn(types[Math.floor(Math.random() * types.length)]);
      }
    }
    this.coinTimer -= dt;
    if (this.coinTimer <= 0) {
      this.coinTimer = 1.5 + Math.random() * 1.5;
      if (coinCount < MAX_COINS) this.spawn('coin');
    }

    // magnet pulls coins toward the human
    if (human && human.alive && effects(human).magnet > 0) {
      for (const it of this.items) {
        if (it.type !== 'coin') continue;
        const dx = human.x - it.x, dy = human.y - it.y;
        const d = Math.hypot(dx, dy);
        if (d < MAGNET_RANGE && d > 0.01) {
          const pull = Math.min(d, 14 * dt);
          it.x += (dx / d) * pull;
          it.y += (dy / d) * pull;
        }
      }
    }

    // pick-ups (coins only for the human)
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      for (const p of players) {
        if (!p.alive) continue;
        if (it.type === 'coin' && p !== human) continue;
        if (Math.hypot(p.x - it.x, p.y - it.y) > PICK_DIST) continue;
        this.items.splice(i, 1);
        apply(p, it.type);
        if (onPick) onPick(p, it);
        break;
      }
    }
  }

  /** draw in cell units (1 unit = 1 cell) */
  draw(ctx, time, view) {
    for (const it of this.items) {
      if (it.x < view.x0 - 2 || it.x > view.x1 + 2 || it.y < view.y0 - 2 || it.y > view.y1 + 2) continue;
      const def = POWERUPS[it.type];
      const bob = Math.sin(time * 4 + it.id) * 0.12;
      const r = it.type === 'coin' ? 0.5 : 0.75;
      ctx.save();
      ctx.translate(it.x, it.y + bob);
      if (this.fancy) {
        ctx.shadowColor = def.color;
        ctx.shadowBlur = 10;
      }
      ctx.fillStyle = it.type === 'coin' ? 'rgba(245,158,11,0.25)' : 'rgba(15,15,30,0.85)';
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 0.12;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.font = `${r * 1.25}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(def.icon, 0, 0.05);
      ctx.restore();
    }
  }
}

export function apply(p, type) {
  const fx = effects(p);
  const def = POWERUPS[type];
  if (type === 'shield') fx.shield = Math.min(2, fx.shield + 1);
  else if (def.duration) fx[type] = def.duration;
}
