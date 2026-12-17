/**
 * @file effects.js
 * @description مؤثرات بصرية: جزيئات، نصوص طائرة، اهتزاز الشاشة، وميض الاستيلاء، ورسائل منبثقة.
 * الإحداثيات بوحدة الخلايا (1 = خلية).
 */

const MAX_PARTICLES = 600;

export class Effects {
  constructor() {
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.shakeAmount = 0;
    this.flash = new Map(); // playerId -> seconds left
    this.particleScale = 1; // lower on the battery-saving quality setting
  }

  reset() {
    this.particles.length = 0;
    this.texts.length = 0;
    this.rings.length = 0;
    this.shakeAmount = 0;
    this.flash.clear();
  }

  /** explosion of particles */
  burst(x, y, color, count = 24, speed = 9, life = 0.8) {
    count = Math.max(4, Math.round(count * this.particleScale));
    for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: life * (0.6 + Math.random() * 0.4),
        max: life,
        size: 0.15 + Math.random() * 0.3,
        color,
      });
    }
  }

  /** expanding ring (capture / shield / power-up) */
  ring(x, y, color, maxR = 4, life = 0.5) {
    this.rings.push({ x, y, color, r: 0, maxR, life, max: life });
  }

  /** floating text in the world */
  text(x, y, str, color = '#fff', size = 1) {
    this.texts.push({ x, y, str, color, size, life: 1.2, max: 1.2 });
  }

  shake(amount) {
    this.shakeAmount = Math.max(this.shakeAmount, amount);
  }

  flashTerritory(id) {
    this.flash.set(id, 0.45);
  }

  flashAlpha(id) {
    const t = this.flash.get(id);
    return t ? t / 0.45 : 0;
  }

  /** current screen offset in pixels */
  shakeOffset() {
    if (this.shakeAmount <= 0.01) return { x: 0, y: 0 };
    return {
      x: (Math.random() * 2 - 1) * this.shakeAmount,
      y: (Math.random() * 2 - 1) * this.shakeAmount,
    };
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 3 * dt;
      p.vy *= 1 - 3 * dt;
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life -= dt;
      t.y -= 1.6 * dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      r.r = r.maxR * (1 - r.life / r.max);
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (const [id, t] of this.flash) {
      if (t - dt <= 0) this.flash.delete(id);
      else this.flash.set(id, t - dt);
    }
    this.shakeAmount *= Math.pow(0.0005, dt);
  }

  /** draw in cell units */
  draw(ctx) {
    for (const r of this.rings) {
      ctx.globalAlpha = Math.max(0, r.life / r.max);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 0.25;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      const k = t.life / t.max;
      ctx.globalAlpha = Math.min(1, k * 2);
      ctx.font = `700 ${t.size}px Cairo, sans-serif`;
      ctx.lineWidth = 0.15;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.strokeText(t.str, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.str, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }
}

// ───────────── Toast messages (DOM) ─────────────
let toastBox = null;

export function toast(html, kind = 'info', ms = 2200) {
  if (!toastBox) {
    toastBox = document.getElementById('toasts');
    if (!toastBox) return;
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.innerHTML = html;
  toastBox.appendChild(el);
  while (toastBox.children.length > 4) toastBox.firstChild.remove();
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, ms);
}

/** short vibration on phones (ignored where unsupported) */
export function vibrate(pattern) {
  try {
    if (localStorage.getItem('king_vibrate') === 'off') return;
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch { /* not allowed */ }
}
