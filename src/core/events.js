/**
 * @file events.js
 * @description أحداث أثناء الجولة: عاصفة، جنون السرعة، مطر عملات، الساعة الذهبية.
 */

export const ROUND_EVENTS = {
  storm:  { icon: '🌪️', name: 'عاصفة!',        desc: 'الجميع أبطأ',              duration: 12, speed: 0.7 },
  rush:   { icon: '⚡',  name: 'جنون السرعة!',  desc: 'الجميع أسرع',              duration: 10, speed: 1.3 },
  coins:  { icon: '💰', name: 'مطر العملات!',   desc: 'عملات في كل مكان',         duration: 8 },
  golden: { icon: '🌟', name: 'الساعة الذهبية!', desc: 'عملات مضاعفة من الاستيلاء', duration: 15, coinMul: 2 },
};

export class RoundEvents {
  constructor() {
    this.reset();
  }

  reset(every = 45, bias = null) {
    this.active = null;    // { id, left }
    this.every = every;
    this.bias = bias;
    this.timer = every * 0.6;
  }

  get speed() {
    return this.active ? ROUND_EVENTS[this.active.id].speed || 1 : 1;
  }

  get coinMul() {
    return this.active ? ROUND_EVENTS[this.active.id].coinMul || 1 : 1;
  }

  /** returns { started } or { ended } when something changes */
  update(dt) {
    if (this.active) {
      this.active.left -= dt;
      if (this.active.left <= 0) {
        const id = this.active.id;
        this.active = null;
        this.timer = this.every * (0.8 + Math.random() * 0.4);
        return { ended: id };
      }
      return null;
    }
    this.timer -= dt;
    if (this.timer > 0) return null;
    const ids = Object.keys(ROUND_EVENTS);
    const id = this.bias && Math.random() < 0.6 ? this.bias : ids[Math.floor(Math.random() * ids.length)];
    this.start(id);
    return { started: id };
  }

  start(id) {
    this.active = { id, left: ROUND_EVENTS[id].duration };
  }
}
