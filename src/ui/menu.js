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

export const MODES = {
  classic:  { icon: '👑', name: 'كلاسيكي', desc: 'امتلك 50% من الخريطة' },
  timed:    { icon: '⏱️', name: 'سباق 3 دقائق', desc: 'أكبر مساحة عند نهاية الوقت' },
  survival: { icon: '💀', name: 'البقاء', desc: 'لا عودة بعد الموت — كن الأخير' },
};
export const MAPS = {
  square:    { icon: '⬛', name: 'مربعة' },
  circle:    { icon: '⚪', name: 'دائرية' },
  obstacles: { icon: '🧱', name: 'عوائق' },
};
export const DIFFS = {
  easy:   { icon: '🙂', name: 'سهل' },
  normal: { icon: '😐', name: 'متوسط' },
  hard:   { icon: '😈', name: 'صعب' },
};

const CAT_NAMES = { body: '🎨 اللون', pattern: '🔷 النقش', eyes: '👀 العيون', trail: '〰️ الخط', death: '💥 الموت', bundles: '🎁 الحزم' };
const DEATH_ICONS = { fade: '🌫️', explode: '💥', shatter: '💎', ghost: '👻' };
const COND_TEXT = {
  area: (v) => `احتل ${v} خلية (إجمالي)`,
  kills: (v) => `${v} قتلة (إجمالي)`,
  games: (v) => `العب ${v} جولة`,
  win: (v) => `فز ${v} مرات`,
  wins: (v) => `فز ${v} مرات`,
  time: (v) => `العب ${Math.round(v / 60)} دقيقة`,
  deaths: (v) => `${v} موتة`,
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SETTING_CHOICES = {
  joySide: { left: { icon: '⬅️', name: 'يسار' }, right: { icon: '➡️', name: 'يمين' } },
  joySize: { small: { icon: '🔹', name: 'صغير' }, normal: { icon: '🔷', name: 'عادي' }, large: { icon: '🔵', name: 'كبير' } },
  quality: { high: { icon: '✨', name: 'عالية' }, low: { icon: '🔋', name: 'موفّرة' } },
  tips: { on: { icon: '💡', name: 'تشغيل' }, off: { icon: '🚫', name: 'إيقاف' } },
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
        <div class="level-box" title="الخبرة">
          <span class="lvl">⭐ ${pr.level}</span>
          <div class="xpbar"><i style="width:${pct}%"></i></div>
          <small>${pr.xp}/${need} XP</small>
        </div>
        <div class="coins-box">💰 <b>${SkinManager.getCoins()}</b></div>
      </div>
      <nav class="menu-tabs">
        ${[['play', '🎮 العب'], ['online', '🌐 أونلاين'], ['shop', '🛒 المتجر'], ['achievements', '🏅 الإنجازات'], ['stats', '📊 الإحصائيات'], ['settings', '⚙️ الإعدادات']]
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
        ${locked ? `data-locked="${w.unlock}"` : ''} title="${esc(w.desc)}">${locked ? '🔒' : w.icon} ${w.name}${locked ? `<small>مستوى ${w.unlock}</small>` : ''}</button>`;
    }).join('')}</div>`;
  }

  let rooms = null;      // null = not loaded, [] = none
  let roomsLoading = false;
  let busy = '';

  function onlineTab() {
    if (!online) return '<p class="center">اللعب الجماعي غير متاح</p>';
    const list = rooms === null ? '<p class="hint center">اضغط «تحديث» لرؤية الغرف المفتوحة</p>'
      : rooms.length === 0 ? '<p class="hint center">لا توجد غرف مفتوحة الآن — أنشئ واحدة أو العب سريعاً</p>'
      : rooms.map(r => `<div class="room">
          <span>${(WORLDS[r.world] || WORLDS.classic).icon} <b>${esc(r.hostName || 'غرفة')}</b> <small class="muted">غرفة #${r.slot}</small></span>
          <span class="muted">👥 ${r.players}/${r.max}</span>
          <button class="btn-small ${r.players < r.max ? 'buy' : 'cant'}" data-slot="${r.slot}" ${r.players >= r.max ? 'disabled' : ''}>دخول</button>
        </div>`).join('');
    return `<div class="online-grid">
      <div class="card">
        <h4>⚡ لعب سريع</h4>
        <p class="hint">يدخلك أول غرفة مفتوحة فيها مكان، وإن لم توجد ينشئ لك غرفة عامة يدخلها الآخرون</p>
        <button id="quick-play" class="btn-primary btn-play" ${busy ? 'disabled' : ''}>${busy === 'quick' ? '⏳ أبحث عن غرفة...' : '⚡ العب الآن'}</button>
      </div>
      <div class="card">
        <h4>🔒 غرفة خاصة مع أصدقائك</h4>
        <button id="create-room" class="btn-ghost" ${busy ? 'disabled' : ''}>${busy === 'create' ? '⏳ جاري الإنشاء...' : '➕ أنشئ غرفة واحصل على كود'}</button>
        <div class="join-row">
          <input id="room-code" maxlength="5" placeholder="الكود" autocomplete="off" dir="ltr">
          <button id="join-code" class="btn-ghost" ${busy ? 'disabled' : ''}>${busy === 'join' ? '⏳' : 'دخول'}</button>
        </div>
      </div>
      <div class="card rooms-card">
        <h4>🌍 الغرف المفتوحة <button id="refresh-rooms" class="btn-small">${roomsLoading ? '⏳' : '🔄 تحديث'}</button></h4>
        ${list}
      </div>
    </div>
    <p class="hint center">العالم والخريطة يختارهما من ينشئ الغرفة (من تبويب «العب») · حتى 6 لاعبين + بوتات</p>`;
  }

  async function refreshRooms() {
    if (!online || roomsLoading) return;
    roomsLoading = true;
    render();
    try { rooms = await online.listRooms(); } catch { rooms = []; toast('⚠️ تعذّر الاتصال بخادم الغرف', 'bad'); }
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
          <label class="name-label">اسمك
            <input id="player-name" maxlength="14" placeholder="أنت" value="${esc(pr.name)}" autocomplete="off">
          </label>
          <div class="best">🏆 أفضل نتيجة: <b>${pr.best.percent.toFixed(1)}%</b> · ⚔️ أكثر قتلات: <b>${pr.best.kills}</b></div>
        </div>
        <div class="card options">
          <h4>الوضع</h4>${choiceRow('mode', MODES, s.mode)}
          <p class="hint">${MODES[s.mode].desc}</p>
          <h4>العالم</h4>${worldRow(s.world || 'classic')}
          <p class="hint">${(WORLDS[s.world] || WORLDS.classic).desc}</p>
          <h4>الخريطة</h4>${choiceRow('map', MAPS, s.map)}
          <h4>صعوبة البوتات</h4>${choiceRow('difficulty', DIFFS, s.difficulty)}
          <button id="play-btn" class="btn-primary btn-play">▶ العب</button>
        </div>
        <div class="card side">
          <div class="daily ${daily ? 'ready' : ''}">
            <h4>🎁 المكافأة اليومية</h4>
            ${daily
              ? `<p>اليوم ${daily.day} من 7</p><button id="claim-daily" class="btn-gold">استلم ${daily.amount} 💰</button>`
              : '<p>استلمتها اليوم ✓ — عد غداً!</p>'}
          </div>
          <div class="challenge ${ch.done ? 'done' : ''}">
            <h4>🎯 تحدي اليوم</h4>
            <p>${ch.text}</p>
            <small>${ch.done ? '✅ أُنجز!' : `المكافأة: ${CHALLENGE_REWARD.coins} 💰 + ${CHALLENGE_REWARD.xp} XP`}</small>
          </div>
          <div class="tools">${extraButtons.map(b => `<button data-tool="${b.id}">${b.label()}</button>`).join('')}</div>
        </div>
      </div>`;
  }

  function skinStatus(skin) {
    const owned = SkinManager.isUnlocked(skin.id);
    const equipped = SkinManager.getEquipped(skin.category).id === skin.id;
    if (equipped) return '<span class="tag on">✓ مجهّز</span>';
    if (owned) return `<button class="btn-small" data-equip="${skin.id}">تجهيز</button>`;
    const cond = skinsData.unlockConditions[skin.id];
    const condTxt = cond && COND_TEXT[cond.type] ? `<small class="cond">🔓 أو: ${COND_TEXT[cond.type](cond.value)}</small>` : '';
    const afford = SkinManager.getCoins() >= skin.price;
    return `<button class="btn-small ${afford ? 'buy' : 'cant'}" data-buy="${skin.id}">${skin.price} 💰</button>${condTxt}`;
  }

  function shopTab() {
    const cats = [...skinsData.categories, 'bundles'];
    let body;
    if (shopCat === 'bundles') {
      body = SkinManager.getBundles().map(b => {
        const price = SkinManager.getBundlePrice(b.id);
        const names = b.skins.map(id => SkinManager.getSkin(id)?.name).filter(Boolean).join('، ');
        return `<div class="skin-card bundle">
          <div class="bundle-icon">🎁</div>
          <b>${esc(b.name)}</b><small>${esc(b.description || '')}</small>
          <small class="muted">${esc(names)}</small>
          <small class="tag">خصم ${Math.round(b.discount * 100)}%</small>
          ${price > 0
            ? `<button class="btn-small ${SkinManager.getCoins() >= price ? 'buy' : 'cant'}" data-bundle="${b.id}">${price} 💰</button>`
            : '<span class="tag on">✓ تملكها كلها</span>'}
        </div>`;
      }).join('');
    } else {
      body = SkinManager.getSkinsByCategory(shopCat).map(skin => `
        <div class="skin-card">
          ${shopCat === 'death'
            ? `<div class="death-icon">${DEATH_ICONS[skin.data.type] || '💫'}</div>`
            : `<canvas class="preview" data-preview="${skin.id}" width="84" height="84"></canvas>`}
          <b>${esc(skin.name)}</b>
          <small class="muted">${esc(skin.description || '')}</small>
          ${skinStatus(skin)}
        </div>`).join('');
    }
    return `
      <div class="shop-cats">${cats.map(c => `<button data-cat="${c}" class="${shopCat === c ? 'active' : ''}">${CAT_NAMES[c] || c}</button>`).join('')}</div>
      <div class="skin-grid">${body}</div>`;
  }

  function achievementsTab() {
    const done = ACHIEVEMENTS.filter(a => isAchieved(a.id)).length;
    return `<p class="center">أنجزت <b>${done}</b> من ${ACHIEVEMENTS.length}</p>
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
      ['🎮 الجولات', s.totalGames], ['🏆 الانتصارات', s.totalWins], ['⚔️ القتلات', s.totalKills],
      ['💀 الموت', s.totalDeaths], ['🗺️ مساحة محتلة', `${s.totalArea} خلية`],
      ['⏱️ وقت اللعب', `${Math.round(s.totalTime / 60)} دقيقة`], ['✨ قوى ملتقطة', pr.totals.powerups],
      ['🏁 عمليات استيلاء', pr.totals.captures], ['📈 أفضل نسبة', `${pr.best.percent.toFixed(1)}%`],
      ['⭐ المستوى', pr.level],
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
    return `<div class="settings">
      <div class="card">
        <h4>🔊 الصوت</h4>
        ${slider('sfx', 'المؤثرات')}
        ${slider('music', 'الموسيقى')}
      </div>
      <div class="card">
        <h4>🕹️ أدوات التحكم (للجوال)</h4>
        <p class="hint">مكان عصا التحكم — اختر «يمين» إذا كنت تلعب بيدك اليسرى</p>
        ${choiceRow('joySide', SETTING_CHOICES.joySide, s.joySide || 'left')}
        <p class="hint">الحجم</p>
        ${choiceRow('joySize', SETTING_CHOICES.joySize, s.joySize || 'normal')}
      </div>
      <div class="card">
        <h4>🎨 جودة الرسوم</h4>
        <p class="hint">«موفّرة» أسرع على الجوالات الضعيفة وتوفّر البطارية</p>
        ${choiceRow('quality', SETTING_CHOICES.quality, s.quality || 'high')}
        <h4>💡 نصائح قبل كل جولة</h4>
        ${choiceRow('tips', SETTING_CHOICES.tips, tips)}
      </div>
      <div class="card">
        <h4>🎓 الدرس التعليمي</h4>
        <p class="hint">تعلّم أساسيات اللعب خطوة بخطوة</p>
        <button id="replay-tutorial" class="btn-ghost">🎓 ابدأ الدرس</button>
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
    const t = e.target.closest('button');
    if (!t) return;
    Sfx.init();
    if (t.dataset.tab) {
      tab = t.dataset.tab; Sfx.click(); render();
      if (tab === 'online' && rooms === null) refreshRooms();
      return;
    }
    if (t.dataset.locked) { Sfx.error(); toast(`🔒 يُفتح هذا العالم في المستوى ${t.dataset.locked}`, 'bad'); return; }
    if (t.id === 'refresh-rooms') { refreshRooms(); return; }
    if (t.id === 'quick-play') { run('quick', () => online.quickPlay()); return; }
    if (t.id === 'create-room') { run('create', () => online.createRoom(false)); return; }
    if (t.id === 'join-code') {
      const code = root.querySelector('#room-code')?.value || '';
      if (code.trim().length < 5) { toast('اكتب كود الغرفة (5 أحرف)', 'bad'); return; }
      run('join', () => online.joinCode(code));
      return;
    }
    if (t.dataset.slot) { run('join', () => online.joinSlot(Number(t.dataset.slot))); return; }
    if (t.dataset.cat) { shopCat = t.dataset.cat; Sfx.click(); render(); return; }
    if (t.parentElement && t.parentElement.dataset.setting) {
      setSetting(t.parentElement.dataset.setting, t.dataset.value);
      onSettingsChange(getProgress().settings);
      Sfx.click();
      render();
      return;
    }
    if (t.dataset.equip) { SkinManager.equipSkin(t.dataset.equip); Sfx.click(); render(); return; }
    if (t.dataset.buy) {
      if (SkinManager.buySkin(t.dataset.buy)) {
        SkinManager.equipSkin(t.dataset.buy);
        Sfx.buy();
        toast(`🛍️ اشتريت <b>${esc(SkinManager.getSkin(t.dataset.buy).name)}</b>`, 'good');
      } else { Sfx.error(); toast('💰 عملاتك لا تكفي', 'bad'); }
      render();
      return;
    }
    if (t.dataset.bundle) {
      if (SkinManager.buyBundle(t.dataset.bundle)) { Sfx.buy(); toast('🎁 اشتريت الحزمة!', 'good'); }
      else { Sfx.error(); toast('💰 عملاتك لا تكفي', 'bad'); }
      render();
      return;
    }
    if (t.dataset.tool) {
      const b = extraButtons.find(x => x.id === t.dataset.tool);
      if (b) { b.action(); render(); }
      return;
    }
    if (t.id === 'claim-daily') {
      const r = claimDaily();
      if (r) { Sfx.coin(); toast(`🎁 +${r.amount} 💰 — اليوم ${r.day}`, 'good'); }
      render();
      return;
    }
    if (t.id === 'replay-tutorial') {
      Sfx.click();
      hide();
      onTutorial();
      return;
    }
    if (t.id === 'play-btn') {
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
