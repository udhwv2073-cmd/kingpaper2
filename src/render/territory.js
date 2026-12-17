/**
 * @file territory.js
 * @description طبقة الأراضي: صورة مسبقة الرسم (4 بكسل لكل خلية) تُحدَّث فقط للخلايا التي تغيّرت.
 * لكل أرض حدود فاتحة وزوايا مستديرة، والجدران لها حافة علوية مضيئة.
 */

import { world } from '../core/rules.js';

const S = 4; // pixels per cell

export class TerritoryLayer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = world.W * S;
    this.canvas.height = world.H * S;
    this.ctx = this.canvas.getContext('2d');
    this.image = this.ctx.createImageData(world.W * S, world.H * S);
    this.colors = new Map();
    this.needFull = true;
    this.wall = [52, 52, 79];
    this.wallTop = [70, 70, 100];
    this.wasFlashing = false;
  }

  setTheme(def) {
    this.wall = def.wall;
    this.wallTop = def.wallTop;
    this.invalidate();
  }

  /** call after the map was reset or reshaped, or a player's colour changed */
  invalidate() {
    this.needFull = true;
    this.colors.clear();
  }

  rgb(color) {
    let c = this.colors.get(color);
    if (!c) {
      const m = /^#([0-9a-f]{6})$/i.exec(color || '');
      const n = m ? parseInt(m[1], 16) : 0x3b82f6;
      c = [n >> 16, (n >> 8) & 255, n & 255];
      this.colors.set(color, c);
    }
    return c;
  }

  /** what a cell shows: -1 wall, 0 empty, else the owner's id */
  kind(x, y) {
    if (x < 0 || y < 0 || x >= world.W || y >= world.H) return -2;
    const i = y * world.W + x;
    return world.blocked[i] ? -1 : world.owner[i];
  }

  paint(i, human, fx) {
    const W = world.W;
    const x = i % W, y = (i / W) | 0;
    const d = this.image.data;
    const rowLen = W * S * 4;
    const base = (y * S) * rowLen + x * S * 4;
    const k = this.kind(x, y);

    const put = (px, py, r, g, b, a) => {
      const o = base + py * rowLen + px * 4;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a;
    };

    if (k === -1) {
      const top = this.kind(x, y - 1) !== -1;
      const bottom = this.kind(x, y + 1) !== -1 && this.kind(x, y + 1) !== -2;
      for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
        const c = top && py === 0 ? this.wallTop : this.wall;
        const shade = bottom && py === S - 1 ? 0.7 : 1;
        put(px, py, c[0] * shade, c[1] * shade, c[2] * shade, 255);
      }
      return;
    }
    const p = k > 0 ? world.players.get(k) : null;
    if (!p) {
      for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) put(px, py, 0, 0, 0, 0);
      return;
    }

    const [r, g, b] = this.rgb(p.color);
    const flash = fx ? fx.flashAlpha(k) * 0.35 : 0;
    const fill = Math.round(Math.min(0.9, (p === human ? 0.5 : 0.36) + flash) * 255);
    const edge = Math.round(Math.min(1, (p === human ? 0.95 : 0.8) + flash) * 255);
    // lighter border colour
    const er = Math.min(255, r + 60), eg = Math.min(255, g + 60), eb = Math.min(255, b + 60);

    const n = this.kind(x, y - 1) !== k, s = this.kind(x, y + 1) !== k;
    const w = this.kind(x - 1, y) !== k, e = this.kind(x + 1, y) !== k;

    for (let py = 0; py < S; py++) {
      for (let px = 0; px < S; px++) {
        const atN = n && py === 0, atS = s && py === S - 1;
        const atW = w && px === 0, atE = e && px === S - 1;
        // rounded outer corners
        if ((atN || atS) && (atW || atE)) { put(px, py, 0, 0, 0, 0); continue; }
        if (atN || atS || atW || atE) put(px, py, er, eg, eb, edge);
        else put(px, py, r, g, b, fill);
      }
    }
  }

  /** bring the image up to date with the world */
  update(human, fx) {
    const W = world.W, H = world.H;
    fx = null; // flashes are shown with rings/particles instead (a full repaint is too costly)
    if (this.needFull) {
      for (let i = 0; i < world.owner.length; i++) this.paint(i, human, fx);
      this.ctx.putImageData(this.image, 0, 0);
      this.needFull = false;
    } else if (world.dirty.length) {
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      const done = new Set();
      for (const i of world.dirty) {
        const x = i % W, y = (i / W) | 0;
        // a cell's borders depend on its neighbours, so repaint them too
        for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (done.has(j)) continue;
          done.add(j);
          this.paint(j, human, fx);
          if (nx < x0) x0 = nx; if (ny < y0) y0 = ny;
          if (nx > x1) x1 = nx; if (ny > y1) y1 = ny;
        }
      }
      if (x1 >= 0) {
        this.ctx.putImageData(this.image, 0, 0, x0 * S, y0 * S, (x1 - x0 + 1) * S, (y1 - y0 + 1) * S);
      }
    }
    world.dirty.length = 0;
  }

  /** draw in cell units (1 unit = 1 cell) */
  draw(ctx) {
    const prev = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.canvas, 0, 0, world.W, world.H);
    ctx.imageSmoothingEnabled = prev;
  }
}
