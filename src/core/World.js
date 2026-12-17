import { CONFIG } from './config.js';

export class World {
  constructor() {
    this.W = CONFIG.MAP_W;
    this.H = CONFIG.MAP_H;
    this.owner = new Uint8Array(this.W * this.H);
    this.trail = new Uint8Array(this.W * this.H);
    this.trailOrder = new Uint16Array(this.W * this.H);
    // 1 = wall / obstacle (players die when they enter it)
    this.blocked = new Uint8Array(this.W * this.H);
    this.playable = this.W * this.H;
    this.shape = 'square';
    // global multipliers set by the world (ice, space) and round events (storm, rush)
    this.mods = { speed: 1, turn: 1 };
    this.players = new Map();
    this.dirty = [];
    // Event hooks (set by the game): onKill(victim, killer, reason), onCapture(player, gained),
    // onShield(player) when a shield saves someone
    this.onKill = null;
    this.onCapture = null;
    this.onShield = null;
  }

  /** Clear the whole map (players are kept). */
  reset() {
    this.owner.fill(0);
    this.trail.fill(0);
    this.trailOrder.fill(0);
    this.dirty.length = 0;
    for (const p of this.players.values()) p.area = 0;
  }

  setOwner(idx, id) {
    const prev = this.owner[idx];
    if (prev === id) return;
    const prevP = prev ? this.players.get(prev) : null;
    const nextP = id ? this.players.get(id) : null;
    if (prevP) prevP.area--;
    if (nextP) nextP.area++;
    this.owner[idx] = id;
    this.dirty.push(idx);
    if (this.netLog) this.netLog.push(idx); // online host: changes to send to the guests
  }

  /**
   * Build the map shape: 'square', 'circle' or 'obstacles'.
   * Blocked cells count as walls and are not part of the playable area.
   */
  setShape(shape) {
    const { W, H } = this;
    this.shape = shape;
    this.blocked.fill(0);
    const cx = W / 2, cy = H / 2;
    if (shape === 'circle') {
      const r = Math.min(W, H) / 2 - 1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) this.blocked[y * W + x] = 1;
      }
    } else if (shape === 'obstacles') {
      const rect = (x0, y0, w, h) => {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
          if (x >= 0 && y >= 0 && x < W && y < H) this.blocked[y * W + x] = 1;
        }
      };
      // a ring of wall pieces around the middle, plus corner blocks
      const m = Math.floor(W / 2);
      rect(m - 22, m - 22, 14, 3); rect(m + 8, m - 22, 14, 3);
      rect(m - 22, m + 19, 14, 3); rect(m + 8, m + 19, 14, 3);
      rect(m - 22, m - 19, 3, 10); rect(m + 19, m - 19, 3, 10);
      rect(m - 22, m + 9, 3, 10); rect(m + 19, m + 9, 3, 10);
      for (const [x, y] of [[28, 28], [W - 36, 28], [28, H - 36], [W - 36, H - 36]]) rect(x, y, 8, 8);
      rect(m - 2, 12, 4, 18); rect(m - 2, H - 30, 4, 18);
      rect(12, m - 2, 18, 4); rect(W - 30, m - 2, 18, 4);
    }
    let n = 0;
    for (let i = 0; i < this.blocked.length; i++) if (!this.blocked[i]) n++;
    this.playable = n;
  }

  isBlocked(idx) {
    return this.blocked[idx] === 1;
  }

  percent(p) {
    return (p.area / this.playable) * 100;
  }
}
