/**
 * @file menu.js
 * @description القائمة الرئيسية: اللعب (الاسم، الوضع، الخريطة، الصعوبة)، المتجر، الإنجازات، الإحصائيات،
 * المكافأة اليومية والتحدي اليومي.
 */

import { SkinManager, skinsData } from './skins.js';
import { drawPlayerBody, drawPlayerEyes, drawTrail, updateSkinTime } from '../render/skins.js';
import { Sfx } from '../audio/Sfx.js';
import {
  getProgress, setName, setSetting, xpForLevel, ACHIEVEMENTS, isAchieved,
  canClaimDaily, nextDailyReward, claimDaily, getDailyChallenge, CHALLENGE_REWARD,
} from '../meta/progress.js';
import { toast } from '../fx/effects.js';
import { WORLDS } from '../core/worlds.js';
import { t, LANGS, getLang, setLang, skinName, skinDesc } from '../i18n/index.js';

const named = (obj, prefix, withDesc) => {
  for (const [id, o] of Object.entries(obj)) {
    Object.defineProperty(o, 'name', { get: () => t(`${prefix}.${id}`) });
    if (withDesc) Object.defineProperty(o, 'desc', { get: () => t(`${prefix}.${id}.desc`) });
  }
  return obj;
};
export const MODES = named({ classic: { icon: '👑' }, timed: { icon: '⏱️' }, survival: { icon: '💀' } }, 'mode', true);
export const MAPS = named({ square: { icon: '⬛' }, circle: { icon: '⚪' }, obstacles: { icon: '🧱' } }, 'map');
export const DIFFS = named({ easy: { icon: '🙂' }, normal: { icon: '😐' }, hard: { icon: '😈' } }, 'diff');

const catName = (c) => t(`cat.${c}`);
const DEATH_ICONS = { fade: '🌫️', explode: '💥', shatter: '💎', ghost: '👻' };
const COND_TEXT = {
  area: (v) => t('cond.area', { v }),
  kills: (v) => t('cond.kills', { v }),
  games: (v) => t('cond.games', { v }),
  win: (v) => t('cond.wins', { v }),
  wins: (v) => t('cond.wins', { v }),
  time: (v) => t('cond.time', { v: Math.round(v / 60) }),
  deaths: (v) => t('cond.deaths', { v }),
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const opts = (values) => Object.fromEntries(values.map(([id, icon]) => {
  const o = { icon };
  Object.defineProperty(o, 'name', { get: () => t(`opt.${id}`) });
  return [id, o];
}));
const SETTING_CHOICES = {
  joySide: opts([['left', '⬅️'], ['right', '➡️']]),
  joySize: opts([['small', '🔹'], ['normal', '🔷'], ['large', '🔵']]),
  quality: opts([['high', '✨'], ['low', '🔋']]),
  tips: opts([['on', '💡'], ['off', '🚫']]),
};

export function createMenu({
  onPlay, onSettingsChange = () => {}, onTutorial = () => {}, extraButtons = [],
  online = null, // { quickPlay(), createRoom(isPublic), joinCode(code), joinSlot(n), listRooms() }
}) {
  const root = document.getElementById('menu');
  let tab = 'play';
  let shopCat = 'body';
  let previewRAF = 0;

  function header() {
    const pr = getProgress();
    const need = xpForLevel(pr.level);
    const pct = Math.min(100, (pr.xp / need) * 100);
    return `
      <div class="menu-header">
        <div class="logo">🏰 <b>King Territory</b></div>
        <div class="level-box" title="${t('xpTitle')}">
          <span class="lvl">⭐ ${pr.level}</span>
          <div class="xpbar"><i style="width:${pct}%"></i></div>
          <small>${pr.xp}/${need} XP</small>
        </div>
        <div class="coins-box">💰 <b>${SkinManager.getCoins()}</b></div>
      </div>
      <nav class="menu-tabs">
        ${['play', 'online', 'shop', 'achievements', 'stats', 'settings'].map(id => [id, t(`tab.${id}`)])
          .map(([id, label]) => `<button data-tab="${id}" class="${tab === id ? 'active' : ''}">${label}</button>`).join('')}
      </nav>`;
  }

  function choiceRow(key, options, current) {
    return `<div class="choices" data-setting="${key}">${Object.entries(options).map(([id, o]) =>
      `<button data-value="${id}" class="${current === id ? 'active' : ''}" title="${esc(o.desc || '')}">${o.icon} ${o.name}</button>`).join('')}</div>`;
  }

  function worldRow(current) {
    const lvl = getProgress().level;
    return `<div class="choices worlds" data-setting="world">${Object.entries(WORLDS).map(([id, w]) => {
      const locked = lvl < w.unlock;
      return `<button data-value="${id}" class="${current === id ? 'active' : ''} ${locked ? 'locked' : ''}"
        ${locked ? `data-locked="${w.unlock}"` : ''} title="${esc(w.desc)}">${locked ? '🔒' : w.icon} ${w.name}${locked ? `<small>${t('play.levelN', { n: w.unlock })}</small>` : ''}</button>`;
    }).join('')}</div>`;
  }

  let rooms = null;      // null = not loaded, [] = none
  let roomsLoading = false;
  let busy = '';

  function onlineTab() {
    if (!online) return `<p class="center">${t('on.unavailable')}</p>`;
    const list = rooms === null ? `<p class="hint center">${t('on.roomsHint')}</p>`
      : rooms.length === 0 ? `<p class="hint center">${t('on.noRooms')}</p>`
      : rooms.map(r => `<div class="room">
          <span>${(WORLDS[r.world] || WORLDS.classic).icon} <b>${esc(r.hostName || t('on.room'))}</b> <small class="muted">${t('on.roomN', { n: r.slot })}</small></span>
          <span class="muted">👥 ${r.players}/${r.max}</span>
          <button class="btn-small ${r.players < r.max ? 'buy' : 'cant'}" data-slot="${r.slot}" ${r.players >= r.max ? 'disabled' : ''}>${t('on.join')}</button>
        </div>`).join('');
    return `<div class="online-grid">
      <div class="card">
        <h4>${t('on.quick')}</h4>
        <p class="hint">${t('on.quickHint')}</p>
        <button id="quick-play" class="btn-primary btn-play" ${busy ? 'disabled' : ''}>${busy === 'quick' ? t('on.searching') : t('on.playNow')}</button>
      </div>
      <div class="card">
        <h4>${t('on.private')}</h4>
        <button id="create-room" class="btn-ghost" ${busy ? 'disabled' : ''}>${busy === 'create' ? t('on.creating') : t('on.create')}</button>
        <div class="join-row">
          <input id="room-code" maxlength="5" placeholder="${t('on.code')}" autocomplete="off" dir="ltr">
          <button id="join-code" class="btn-ghost" ${busy ? 'disabled' : ''}>${busy === 'join' ? '⏳' : t('on.join')}</button>
        </div>
      </div>
      <div class="card rooms-card">
        <h4>${t('on.rooms')} <button id="refresh-rooms" class="btn-small">${roomsLoading ? '⏳' : t('on.refresh')}</button></h4>
        ${list}
      </div>
    </div>
    <p class="hint center">${t('on.footer')}</p>`;
  }

  async function refreshRooms() {
    if (!online || roomsLoading) return;
    roomsLoading = true;
    render();
    try { rooms = await online.listRooms(); } catch { rooms = []; toast(t('on.listError'), 'bad'); }
    roomsLoading = false;
    if (tab === 'online') render();
  }

  async function run(kind, fn) {
    if (busy) return;
    busy = kind;
    render();
    try { await fn(); } catch (e) { toast(`⚠️ ${online.explain(e)}`, 'bad', 3500); }
    busy = '';
    if (root.style.display !== 'none') render();
  }

  function playTab() {
    const pr = getProgress();
    const s = pr.settings;
    const ch = getDailyChallenge();
    const daily = canClaimDaily() ? nextDailyReward() : null;
    return `
      <div class="play-grid">
        <div class="card hero">
          <canvas class="preview big" data-preview="hero" width="140" height="140"></canvas>
          <label class="name-label">${t('play.yourName')}
            <input id="player-name" maxlength="14" placeholder="${t('you')}" value="${esc(pr.name)}" autocomplete="off">
          </label>
          <div class="best">${t('play.best', { p: `<b>${pr.best.percent.toFixed(1)}</b>`, k: `<b>${pr.best.kills}</b>` })}</div>
        </div>
        <div class="card options">
          <h4>${t('play.mode')}</h4>${choiceRow('mode', MODES, s.mode)}
          <p class="hint">${MODES[s.mode].desc}</p>
          <h4>${t('play.world')}</h4>${worldRow(s.world || 'classic')}
          <p class="hint">${(WORLDS[s.world] || WORLDS.classic).desc}</p>
          <h4>${t('play.map')}</h4>${choiceRow('map', MAPS, s.map)}
          <h4>${t('play.difficulty')}</h4>${choiceRow('difficulty', DIFFS, s.difficulty)}
          <button id="play-btn" class="btn-primary btn-play">${t('play.play')}</button>
        </div>
        <div class="card side">
          <div class="daily ${daily ? 'ready' : ''}">
            <h4>${t('daily.title')}</h4>
            ${daily
              ? `<p>${t('daily.day', { d: daily.day })}</p><button id="claim-daily" class="btn-gold">${t('daily.claim', { n: daily.amount })}</button>`
              : `<p>${t('daily.claimed')}</p>`}
          </div>
          <div class="challenge ${ch.done ? 'done' : ''}">
            <h4>${t('challenge.title')}</h4>
            <p>${ch.text}</p>
            <small>${ch.done ? t('challenge.done') : t('challenge.reward', { c: CHALLENGE_REWARD.coins, x: CHALLENGE_REWARD.xp })}</small>
          </div>
          <div class="tools">${extraButtons.map(b => `<button data-tool="${b.id}">${b.label()}</button>`).join('')}</div>
        </div>
      </div>`;
  }

  function skinStatus(skin) {
    const owned = SkinManager.isUnlocked(skin.id);
    const equipped = SkinManager.getEquipped(skin.category).id === skin.id;
    if (equipped) return `<span class="tag on">${t('shop.equipped')}</span>`;
    if (owned) return `<button class="btn-small" data-equip="${skin.id}">${t('shop.equip')}</button>`;
    const cond = skinsData.unlockConditions[skin.id];
    const condTxt = cond && COND_TEXT[cond.type] ? `<small class="cond">${t('shop.or', { c: COND_TEXT[cond.type](cond.value) })}</small>` : '';
    const afford = SkinManager.getCoins() >= skin.price;
    return `<button class="btn-small ${afford ? 'buy' : 'cant'}" data-buy="${skin.id}">${skin.price} 💰</button>${condTxt}`;
  }

  function shopTab() {
    const cats = [...skinsData.categories, 'bundles'];
    let body;
    if (shopCat === 'bundles') {
      body = SkinManager.getBundles().map(b => {
        const price = SkinManager.getBundlePrice(b.id);
        const names = b.skins.map(id => skinName(SkinManager.getSkin(id))).filter(Boolean).join(getLang() === 'ar' ? '، ' : ', ');
        return `<div class="skin-card bundle">
          <div class="bundle-icon">🎁</div>
          <b>${esc(skinName(b))}</b><small>${esc(skinDesc(b))}</small>
          <small class="muted">${esc(names)}</small>
          <small class="tag">${t('shop.discount', { n: Math.round(b.discount * 100) })}</small>
          ${price > 0
            ? `<button class="btn-small ${SkinManager.getCoins() >= price ? 'buy' : 'cant'}" data-bundle="${b.id}">${price} 💰</button>`
            : `<span class="tag on">${t('shop.ownAll')}</span>`}
        </div>`;
      }).join('');
    } else {
      body = SkinManager.getSkinsByCategory(shopCat).map(skin => `
        <div class="skin-card">
          ${shopCat === 'death'
            ? `<div class="death-icon">${DEATH_ICONS[skin.data.type] || '💫'}</div>`
            : `<canvas class="preview" data-preview="${skin.id}" width="84" height="84"></canvas>`}
          <b>${esc(skinName(skin))}</b>
          <small class="muted">${esc(skinDesc(skin))}</small>
          ${skinStatus(skin)}
        </div>`).join('');
    }
    return `
      <div class="shop-cats">${cats.map(c => `<button data-cat="${c}" class="${shopCat === c ? 'active' : ''}">${catName(c)}</button>`).join('')}</div>
      <div class="skin-grid">${body}</div>`;
  }

  function achievementsTab() {
    const done = ACHIEVEMENTS.filter(a => isAchieved(a.id)).length;
    return `<p class="center">${t('ach.count', { n: `<b>${done}</b>`, t: ACHIEVEMENTS.length })}</p>
      <div class="ach-grid">${ACHIEVEMENTS.map(a => `
        <div class="ach ${isAchieved(a.id) ? 'got' : ''}">
          <div class="ach-icon">${a.icon}</div>
          <div><b>${a.name}</b><small>${a.desc}</small></div>
          <span class="ach-reward">${isAchieved(a.id) ? '✓' : `${a.reward} 💰`}</span>
        </div>`).join('')}</div>`;
  }

  function statsTab() {
    const s = SkinManager.getStats();
    const pr = getProgress();
    const rows = [
      [t('stats.games'), s.totalGames], [t('stats.wins'), s.totalWins], [t('stats.kills'), s.totalKills],
      [t('stats.deaths'), s.totalDeaths], [t('stats.area'), t('stats.cells', { n: s.totalArea })],
      [t('stats.time'), t('stats.minutes', { n: Math.round(s.totalTime / 60) })], [t('stats.powerups'), pr.totals.powerups],
      [t('stats.captures'), pr.totals.captures], [t('stats.best'), `${pr.best.percent.toFixed(1)}%`],
      [t('stats.level'), pr.level],
    ];
    return `<div class="stats-grid">${rows.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
  }

  function settingsTab() {
    const s = getProgress().settings;
    const tips = s.tips === 'off' || s.tips === false ? 'off' : 'on';
    const slider = (key, label) => `
      <label class="slider"><span>${label}</span>
        <input type="range" min="0" max="100" step="5" data-range="${key}" value="${s[key] ?? 60}">
        <b data-range-value="${key}">${s[key] ?? 60}%</b>
      </label>`;
    const langRow = `<div class="choices langs">${Object.entries(LANGS).map(([code, l]) =>
      `<button data-lang="${code}" class="${getLang() === code ? 'active' : ''}">${l.name}</button>`).join('')}</div>`;
    return `<div class="settings">
      <div class="card">
        <h4>${t('language')}</h4>
        ${langRow}
      </div>
      <div class="card">
        <h4>${t('set.sound')}</h4>
        ${slider('sfx', t('set.sfx'))}
        ${slider('music', t('set.music'))}
      </div>
      <div class="card">
        <h4>${t('set.controls')}</h4>
        <p class="hint">${t('set.joyHint')}</p>
        ${choiceRow('joySide', SETTING_CHOICES.joySide, s.joySide || 'left')}
        <p class="hint">${t('set.size')}</p>
        ${choiceRow('joySize', SETTING_CHOICES.joySize, s.joySize || 'normal')}
      </div>
      <div class="card">
        <h4>${t('set.quality')}</h4>
        <p class="hint">${t('set.qualityHint')}</p>
        ${choiceRow('quality', SETTING_CHOICES.quality, s.quality || 'high')}
        <h4>${t('set.tips')}</h4>
        ${choiceRow('tips', SETTING_CHOICES.tips, tips)}
      </div>
      <div class="card">
        <h4>${t('set.tutorial')}</h4>
        <p class="hint">${t('set.tutorialHint')}</p>
        <button id="replay-tutorial" class="btn-ghost">${t('set.tutorialStart')}</button>
      </div>
    </div>`;
  }

  function render() {
    cancelAnimationFrame(previewRAF);
    const content = { play: playTab, online: onlineTab, shop: shopTab, achievements: achievementsTab, stats: statsTab, settings: settingsTab }[tab]();
    root.innerHTML = `<div class="menu-panel">${header()}<div class="menu-body">${content}</div></div>`;
    startPreviews();
  }

  // ───────────── live skin previews ─────────────
  function previewData(id) {
    const data = SkinManager.getEquippedSkinData();
    if (id === 'hero') return data;
    const skin = SkinManager.getSkin(id);
    return skin ? { ...data, [skin.category]: skin.data } : data;
  }

  function startPreviews() {
    const canvases = [...root.querySelectorAll('canvas.preview')];
    if (!canvases.length) return;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      updateSkinTime(dt);
      const t = now / 1000;
      for (const c of canvases) {
        const ctx = c.getContext('2d');
        const data = previewData(c.dataset.preview);
        const W = c.width, H = c.height;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, W, H);
        const skin = SkinManager.getSkin(c.dataset.preview);
        const r = W * 0.24;
        if (skin && skin.category === 'trail') {
          const pts = [];
          for (let i = 0; i <= 20; i++) {
            const x = W * 0.12 + (W * 0.76 * i) / 20;
            pts.push({ x, y: H / 2 + Math.sin(i / 3 + t * 3) * H * 0.18 });
          }
          drawTrail(ctx, pts, data.body.color, data);
          continue;
        }
        const angle = Math.sin(t * 1.5) * 0.6;
        drawPlayerBody(ctx, W / 2, H / 2, r * (c.dataset.preview === 'hero' ? 1.5 : 1), angle, data);
        drawPlayerEyes(ctx, W / 2, H / 2, r * (c.dataset.preview === 'hero' ? 1.5 : 1), angle, data);
      }
      previewRAF = requestAnimationFrame(loop);
    };
    previewRAF = requestAnimationFrame(loop);
  }

  // ───────────── events ─────────────
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    Sfx.init();
    if (btn.dataset.lang) { setLang(btn.dataset.lang); Sfx.click(); render(); return; }
    if (btn.dataset.tab) {
      tab = btn.dataset.tab; Sfx.click(); render();
      if (tab === 'online' && rooms === null) refreshRooms();
      return;
    }
    if (btn.dataset.locked) { Sfx.error(); toast(t('play.worldLocked', { n: btn.dataset.locked }), 'bad'); return; }
    if (btn.id === 'refresh-rooms') { refreshRooms(); return; }
    if (btn.id === 'quick-play') { run('quick', () => online.quickPlay()); return; }
    if (btn.id === 'create-room') { run('create', () => online.createRoom(false)); return; }
    if (btn.id === 'join-code') {
      const code = root.querySelector('#room-code')?.value || '';
      if (code.trim().length < 5) { toast(t('on.enterCode'), 'bad'); return; }
      run('join', () => online.joinCode(code));
      return;
    }
    if (btn.dataset.slot) { run('join', () => online.joinSlot(Number(btn.dataset.slot))); return; }
    if (btn.dataset.cat) { shopCat = btn.dataset.cat; Sfx.click(); render(); return; }
    if (btn.parentElement && btn.parentElement.dataset.setting) {
      setSetting(btn.parentElement.dataset.setting, btn.dataset.value);
      onSettingsChange(getProgress().settings);
      Sfx.click();
      render();
      return;
    }
    if (btn.dataset.equip) { SkinManager.equipSkin(btn.dataset.equip); Sfx.click(); render(); return; }
    if (btn.dataset.buy) {
      if (SkinManager.buySkin(btn.dataset.buy)) {
        SkinManager.equipSkin(btn.dataset.buy);
        Sfx.buy();
        toast(t('shop.bought', { name: `<b>${esc(skinName(SkinManager.getSkin(btn.dataset.buy)))}</b>` }), 'good');
      } else { Sfx.error(); toast(t('shop.noCoins'), 'bad'); }
      render();
      return;
    }
    if (btn.dataset.bundle) {
      if (SkinManager.buyBundle(btn.dataset.bundle)) { Sfx.buy(); toast(t('shop.bundleBought'), 'good'); }
      else { Sfx.error(); toast(t('shop.noCoins'), 'bad'); }
      render();
      return;
    }
    if (btn.dataset.tool) {
      const b = extraButtons.find(x => x.id === btn.dataset.tool);
      if (b) { b.action(); render(); }
      return;
    }
    if (btn.id === 'claim-daily') {
      const r = claimDaily();
      if (r) { Sfx.coin(); toast(t('daily.toast', { n: r.amount, d: r.day }), 'good'); }
      render();
      return;
    }
    if (btn.id === 'replay-tutorial') {
      Sfx.click();
      hide();
      onTutorial();
      return;
    }
    if (btn.id === 'play-btn') {
      const input = root.querySelector('#player-name');
      if (input) setName(input.value);
      Sfx.click();
      hide();
      onPlay(getProgress().settings);
    }
  });

  root.addEventListener('input', (e) => {
    if (e.target.id === 'player-name') setName(e.target.value);
    const key = e.target.dataset.range;
    if (key) {
      const v = Number(e.target.value);
      setSetting(key, v);
      const label = root.querySelector(`[data-range-value="${key}"]`);
      if (label) label.textContent = `${v}%`;
      onSettingsChange(getProgress().settings);
    }
  });
  root.addEventListener('change', (e) => {
    if (e.target.dataset.range === 'sfx') Sfx.click(); // preview the new volume
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id === 'player-name' && e.key === 'Enter') root.querySelector('#play-btn')?.click();
  });

  function show(startTab) {
    if (startTab) tab = startTab;
    root.style.display = 'flex';
    render();
  }

  function hide() {
    cancelAnimationFrame(previewRAF);
    root.style.display = 'none';
  }

  return { show, hide, render, isOpen: () => root.style.display !== 'none' };
}
