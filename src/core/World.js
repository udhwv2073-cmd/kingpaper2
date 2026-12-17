import { CONFIG } from './config.js';

export class World {
  constructor() {
    this.W = CONFIG.MAP_W;
    this.H = CONFIG.MAP_H;
    this.owner = new Uint8Array(this.W * this.H);
    this.trail = new Uint8Array(this.W * this.H);
    this.trailOrder = new Uint16Array(this.W * this.H);
    this.players = new Map();
    this.dirty = [];
  }

  setOwner(idx, id) {
    const prev = this.owner[idx];
    if (prev === id) return;
    const prevPlayer = this.players.get(prev);
    if (prevPlayer) prevPlayer.area--;
    const newPlayer = this.players.get(id);
    if (newPlayer) newPlayer.area++;
    this.owner[idx] = id;
    this.dirty.push(idx);
  }

  percent(p) {
    return (p.area / (this.W * this.H)) * 100;
  }
}
