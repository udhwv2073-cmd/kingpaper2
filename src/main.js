import './style.css';
import { CONFIG } from './core/config.js';
import { world, updatePlayer, checkHeadOn, capture, spawnPlayer, findSpawnPoint, effects, kill } from './core/rules.js';
import { WORLDS, addWorldFeatures, Ambient } from './core/worlds.js';
import { RoundEvents, ROUND_EVENTS } from './core/events.js';
import { Player } from './core/Player.js';
import { PowerUpManager, POWERUPS } from './core/powerups.js';
import { getInputManager, getInputDirection, isCapturePressed } from './input/Input.js';
import { BotAIManager, BotAI, PERSONALITY } from './ai/BotAI.js';
import { createRoom, joinByCode, joinSlot, listRooms, quickPlay, MAX_HUMANS } from './net/online.js';
import { SkinManager } from './ui/skins.js';
import { createMenu, MODES, MAPS, DIFFS } from './ui/menu.js';
import { drawPlayerBody, drawPlayerEyes, drawTrail, drawDeathEffect, updateSkinTime } from './render/skins.js';
import { Minimap } from './render/minimap.js';
import { TerritoryLayer } from './render/territory.js';
import { Effects, toast, vibrate } from './fx/effects.js';
import { Sfx } from './audio/Sfx.js';
import { t, applyDocument, onLangChange, botNames, skinName } from './i18n/index.js';
import {
  getProgress, xpForGame, addXP, checkAchievements, checkChallenge, addTotals, recordBest,
  CHALLENGE_REWARD, xpForLevel, setTutorialDone,
} from './meta/progress.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gameCanvas');
const ctx = canvas.getContext('2d');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ───────────── Canvas & camera ─────────────
let dpr = 1, viewW = 0, viewH = 0;
const camera = { x: CONFIG.MAP_W / 2, y: CONFIG.MAP_H / 2, scale: CONFIG.CELL_PX };

let lowQuality = false;

function resizeCanvas() {
  dpr = lowQuality ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  canvas.style.width = viewW + 'px';
  canvas.style.height = viewH + 'px';
  // ~42 cells across on big screens, but never smaller than 13px per cell (phones)
  camera.scale = Math.max(13, Math.min(viewW, viewH) / CONFIG.VIEW_CELLS);
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

const input = getInputManager();
input.setTouchControlsVisible(false);

['click', 'keydown', 'touchstart'].forEach(evt => {
  window.addEventListener(evt, () => Sfx.init(), { once: true, passive: true });
});

let backgroundMusic = null;
function startMusic() { if (!backgroundMusic && !Sfx.isMuted()) backgroundMusic = Sfx.music(); }
function stopMusic() { if (backgroundMusic) { backgroundMusic.stop(); backgroundMusic = null; } }

// ───────────── Players ─────────────
const players = world.players;
players.clear();

applyDocument();
const human = new Player(1, t('you'), SkinManager.getEquippedSkinData().body.color || CONFIG.COLORS[0]);
human.alive = false;
players.set(1, human);

const PERSONALITIES = ['balanced', 'aggressive', 'greedy', 'coward', 'balanced', 'aggressive', 'greedy'];
const botCount = CONFIG.BOT_COUNT;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Bots wear random patterns, eyes and death effects from the shop. */
function randomBotSkin() {
  const of = (cat) => pick(SkinManager.getSkinsByCategory(cat)).data;
  return { body: { color: '#888888' }, pattern: Math.random() < 0.6 ? of('pattern') : { type: 'none' }, eyes: of('eyes'), trail: { type: 'line', width: 3 }, death: of('death') };
}

function makeBot(id, i) {
  const names = botNames();
  const bot = new Player(id, names[i % names.length], CONFIG.COLORS[(i + 1) % CONFIG.COLORS.length]);
  bot.isBot = true;
  bot.personality = PERSONALITIES[i % PERSONALITIES.length];
  bot.skin = randomBotSkin();
  return bot;
}

for (let i = 0; i < botCount; i++) players.set(i + 2, makeBot(i + 2, i));

let botAI = new BotAIManager(players);
botAI.init();

const powerups = new PowerUpManager();
const fx = new Effects();
const minimap = new Minimap($('minimap'));
const territory = new TerritoryLayer();
const deaths = []; // death animations {x, y, color, skin, t, dur}
const ambient = new Ambient();
const roundEvents = new RoundEvents();
let theme = WORLDS.classic;
let combo = { n: 0, last: -99 };

// ───────────── Game state ─────────────
let state = 'menu';            // menu | countdown | playing | paused | gameover
let settings = { ...getProgress().settings };
let g = null;                  // stats of the current game
let timeLeft = 0;
let countdown = 0;
let lastTime = 0;
let wasHome = true;
let danger = false, heartTimer = 0;
let showAIDebug = false;
let lastCoinSound = 0;
let deferredInstall = null;

function newGameStats() {
  return {
    kills: 0, captures: 0, powerups: 0, bestPercent: 0, peakArea: 0, startArea: 0,
    bestStreak: 0, killTimes: [], time: 0, coins: 0, bestCombo: 0, world: settings.world,
    mode: settings.mode, map: settings.map, difficulty: settings.difficulty, won: false, areaGained: 0,
  };
}

/** Spawn a player at (x, y) if the spot is clear, otherwise at a free point. */
function spawnSafe(p, x, y) {
  const R = CONFIG.SPAWN_RADIUS + 1;
  let ok = true;
  for (let dy = -R; dy <= R && ok; dy++) for (let dx = -R; dx <= R; dx++) {
    const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy;
    if (cx < 1 || cy < 1 || cx >= world.W - 1 || cy >= world.H - 1 || world.blocked[cy * world.W + cx]) { ok = false; break; }
  }
  if (!ok) ({ x, y } = findSpawnPoint());
  spawnPlayer(p, x, y);
}

/** Build the map and put every bot (and optionally the human) on it. */
/** Pick bot colours that differ from every human's colour. */
function recolorBots() {
  const taken = new Set([...players.values()].filter(p => !p.isBot).map(p => p.color.toLowerCase()));
  const palette = [...CONFIG.COLORS, '#14B8A6', '#A3E635', '#E879F9', '#FB7185', '#38BDF8', '#FBBF24'];
  let k = 0;
  for (const bot of players.values()) {
    if (!bot.isBot) continue;
    while (k < palette.length && taken.has(palette[k].toLowerCase())) k++;
    bot.color = palette[k % palette.length];
    taken.add(bot.color.toLowerCase());
    bot.skin.body = { color: bot.color };
    k++;
  }
}

function setupWorld(withHuman, seed = Math.floor(Math.random() * 1e9)) {
  world.setShape(settings.map);
  theme = WORLDS[settings.world] || WORLDS.classic;
  addWorldFeatures(world, settings.world, seed);
  world.seed = seed;
  world.reset();
  world.mods.speed = theme.twist.speedMul || 1;
  world.mods.turn = theme.twist.turnMul || 1;
  powerups.rate = theme.twist.powerupRate || 1;
  roundEvents.reset(theme.twist.eventEvery || 45, theme.twist.eventBias || null);
  ambient.set(theme, viewW, viewH);
  territory.setTheme(theme);
  combo = { n: 0, last: -99 };
  $('event-banner').classList.remove('show');
  recolorBots();
  CONFIG.RESPAWN_BOTS = !withHuman || settings.mode !== 'survival';
  powerups.reset();
  fx.reset();
  deaths.length = 0;
  territory.invalidate();

  for (const p of players.values()) {
    p.alive = false; p.kills = 0; p.trailCells.length = 0; p.trailPoints.length = 0;
  }
  if (withHuman) {
    spawnSafe(human, CONFIG.MAP_W / 2, CONFIG.MAP_H / 2);
    human.angle = human.targetAngle = -Math.PI / 2;
  }
  for (const p of players.values()) {
    if (!p.isRemote) continue;
    const pt = findSpawnPoint();
    spawnSafe(p, pt.x, pt.y);
    p.angle = p.targetAngle = Math.random() * Math.PI * 2;
  }
  const ring = Math.min(CONFIG.MAP_W, CONFIG.MAP_H) * 0.33;
  let i = 0;
  for (const bot of players.values()) {
    if (!bot.isBot) continue;
    const a = (i / botCount) * Math.PI * 2 + 0.3;
    spawnSafe(bot, CONFIG.MAP_W / 2 + Math.cos(a) * ring, CONFIG.MAP_H / 2 + Math.sin(a) * ring);
    bot.angle = bot.targetAngle = a + Math.PI;
    const ai = botAI.getBotAI(bot.id);
    if (ai) { ai.cancelRespawn(); ai.configure(settings.difficulty, bot.personality); ai.resetState(); }
    i++;
  }
}

// ───────────── Menu ─────────────
const menu = createMenu({
  onPlay: (s) => (getProgress().tutorialDone ? startGame(s) : startTutorial()),
  onSettingsChange: (s) => applySettings(s),
  onTutorial: () => startTutorial(),
  online: {
    explain: explainNetError,
    listRooms: () => listRooms(),
    quickPlay: async () => {
      const r = await quickPlay(myHello(), clientHooks, hostHooks);
      if (r.client) enterAsClient(r.client); else enterAsHost(r.host);
    },
    createRoom: async (isPublic) => enterAsHost(await createRoom(isPublic, hostHooks)),
    joinCode: async (code) => enterAsClient(await joinByCode(code, myHello(), clientHooks)),
    joinSlot: async (n) => enterAsClient(await joinSlot(n, myHello(), clientHooks)),
  },
  extraButtons: [
    { id: 'sound', label: () => (Sfx.isMuted() ? t('tool.soundOff') : t('tool.sound')), action: () => { Sfx.setMuted(!Sfx.isMuted()); if (Sfx.isMuted()) stopMusic(); } },
    { id: 'vibrate', label: () => (localStorage.getItem('king_vibrate') === 'off' ? t('tool.vibrateOff') : t('tool.vibrate')),
      action: () => localStorage.setItem('king_vibrate', localStorage.getItem('king_vibrate') === 'off' ? 'on' : 'off') },
    { id: 'fullscreen', label: () => (document.fullscreenElement ? t('tool.exitFullscreen') : t('tool.fullscreen')), action: toggleFullscreen },
    { id: 'install', label: () => t('tool.install'), action: installApp },
  ],
});

// ───────────── Language ─────────────
function applyLanguageTexts() {
  const hint = document.querySelector('.controls-hint');
  if (hint) hint.textContent = t('controlsHint');
  input.relabel();
  // bots get names in the new language (online, the host's names are kept)
  if (!net) {
    const names = botNames();
    for (const p of players.values()) if (p.isBot) p.name = names[(p.id - 2) % names.length];
  }
  if (!getProgress().name && !isClient()) human.name = t('you');
  if (state !== 'menu') updateHud();
  if (tutorial) renderTutorial();
  roomBadge();
}
onLangChange(applyLanguageTexts);

// ───────────── Settings ─────────────
function applySettings(s) {
  Sfx.setVolume((s.sfx ?? 70) / 100);
  Sfx.setMusicVolume((s.music ?? 60) / 100);
  input.setLayout({ side: s.joySide || 'left', size: s.joySize || 'normal' });
  const low = s.quality === 'low';
  if (low !== lowQuality) {
    lowQuality = low;
    fx.particleScale = low ? 0.4 : 1;
    powerups.fancy = !low;
    resizeCanvas();
  }
}
applySettings(getProgress().settings);

// ───────────── Tips ─────────────
const TIPS = Array.from({ length: 10 }, (_, i) => `tip.${i + 1}`);

function showTip() {
  const s = getProgress().settings;
  const el = $('tip');
  if (s.tips === 'off' || s.tips === false || tutorial) { el.classList.remove('show'); return; }
  el.textContent = t(TIPS[Math.floor(Math.random() * TIPS.length)]);
  el.classList.add('show');
}

// ───────────── Tutorial ─────────────
const isTouch = window.matchMedia('(pointer: coarse)').matches;
let tutorial = null; // { step, t, x, y }

const TUTORIAL_STEPS = [
  {
    text: isTouch ? 'tut.move.touch' : 'tut.move.keys',
    sub: 'tut.move.sub',
    done: (tu) => Math.hypot(human.x - tu.x, human.y - tu.y) > 4,
  },
  {
    text: 'tut.out',
    sub: 'tut.out.sub',
    done: () => human.trailCells.length > 8,
  },
  {
    text: 'tut.back',
    sub: 'tut.back.sub',
    done: () => g.captures >= 1,
  },
  {
    text: 'tut.power',
    sub: 'tut.power.sub',
    done: () => g.powerups >= 1 && human.trailCells.length === 0,
    duration: 20,
    enter: () => {
      // the basics are learned: never force the tutorial again, even if the player dies later
      setTutorialDone(true);
      // place it to the side of the player, so they have to steer to it
      const a = human.angle + Math.PI / 2;
      const x = Math.min(world.W - 6, Math.max(6, human.x + Math.cos(a) * 6));
      const y = Math.min(world.H - 6, Math.max(6, human.y + Math.sin(a) * 6));
      powerups.items.push({ id: 99999, type: 'speed', x, y });
      fx.ring(x, y, POWERUPS.speed.color, 3, 1);
    },
  },
  {
    text: 'tut.warn',
    sub: 'tut.warn.sub',
    duration: 5,
    enter: () => toast(t('botsMoving'), 'info', 2500),
  },
  {
    text: 'tut.goal',
    sub: 'tut.goal.sub',
    duration: 4,
  },
];

function startTutorial() {
  menu.hide();
  startGame({ mode: 'classic', map: 'square', difficulty: 'easy' }, true);
}

function renderTutorial() {
  const el = $('tutorial');
  if (!tutorial) { el.classList.remove('show'); return; }
  const st = TUTORIAL_STEPS[tutorial.step];
  el.innerHTML = `
    <div class="step">${t('tut.step', { n: tutorial.step + 1, t: TUTORIAL_STEPS.length })}</div>
    <div class="text">${t(st.text)}</div>
    <div class="sub">${t(st.sub)}</div>
    <div class="dots">${TUTORIAL_STEPS.map((_, i) => `<i class="${i <= tutorial.step ? 'on' : ''}"></i>`).join('')}</div>
    <button data-act="skip-tutorial">${t('tut.skip')}</button>`;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
}

function finishTutorial(skipped) {
  if (!tutorial) return;
  tutorial = null;
  renderTutorial();
  const pr = getProgress();
  const reward = !skipped && !pr.tutorialRewarded;
  if (reward) pr.tutorialRewarded = true;
  setTutorialDone(true); // also saves tutorialRewarded
  if (reward) {
    SkinManager.addCoins(100);
    if (g) g.coins += 100;
    Sfx.achievement();
    toast(t('tutorialDone'), 'gold', 3000);
  }
}

function updateTutorial(dt) {
  if (!tutorial) return;
  const st = TUTORIAL_STEPS[tutorial.step];
  tutorial.t += dt;
  const passed = (st.done && st.done(tutorial)) || (st.duration && tutorial.t >= st.duration);
  if (!passed) return;
  Sfx.coin();
  tutorial.step++;
  tutorial.t = 0;
  tutorial.x = human.x; tutorial.y = human.y;
  if (tutorial.step >= TUTORIAL_STEPS.length) { finishTutorial(false); return; }
  const next = TUTORIAL_STEPS[tutorial.step];
  if (next.enter) next.enter();
  renderTutorial();
}

$('tutorial').addEventListener('click', (e) => {
  if (e.target.closest('button')?.dataset.act === 'skip-tutorial') { Sfx.click(); finishTutorial(true); }
});

function showMenu() {
  if (net) leaveOnline(true);
  state = 'menu';
  stopMusic();
  $('hud').classList.add('hidden');
  $('side-hud').classList.add('hidden');
  $('danger').classList.remove('on');
  danger = false;
  $('gameover').style.display = 'none';
  $('pause').style.display = 'none';
  input.setTouchControlsVisible(false);
  settings = { ...getProgress().settings };
  setupWorld(false); // bots play in the background
  tutorial = null;
  renderTutorial();
  $('tip').classList.remove('show');
  $('event-banner').classList.remove('show');
  menu.show('play');
}

// ───────────── Start / countdown ─────────────
function startGame(s, withTutorial = false) {
  menu.hide();
  settings = { ...getProgress().settings, ...s };
  tutorial = withTutorial ? { step: 0, t: 0, x: 0, y: 0 } : null;
  const pr = getProgress();
  human.name = pr.name || t('you');
  human.color = SkinManager.getEquippedSkinData().body.color || CONFIG.COLORS[0];
  setupWorld(true);
  g = newGameStats();
  g.startArea = g.peakArea = human.area;
  timeLeft = settings.mode === 'timed' ? 180 : 0;
  wasHome = true;
  danger = false;
  $('danger').classList.remove('on');
  camera.x = human.x; camera.y = human.y;

  $('gameover').style.display = 'none';
  $('pause').style.display = 'none';
  $('hud').classList.remove('hidden');
  $('side-hud').classList.remove('hidden');
  $('hud-timer-box').hidden = settings.mode !== 'timed';
  input.setTouchControlsVisible(true);
  updateHud();

  state = 'countdown';
  countdown = 3;
  lastCountShown = '';
  showCountdown('3');
  showTip();
  renderTutorial();
  if (tutorial) { tutorial.x = human.x; tutorial.y = human.y; }
  Sfx.tick();
  startMusic();
}

let lastCountShown = '';
function showCountdown(text) {
  if (text === lastCountShown) return;
  lastCountShown = text;
  const el = $('countdown');
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth; // restart the animation
  if (text) el.classList.add('show');
}

// ───────────── Pause ─────────────
function pause() {
  if (state !== 'playing' && state !== 'countdown') return;
  if (net) { showOnlinePause(); return; }
  state = 'paused';
  input.setTouchControlsVisible(false);
  $('danger').classList.remove('on');
  $('pause').innerHTML = `<div class="box">
    <h2>${t('pause.title')}</h2>
    <p class="rank">${MODES[settings.mode].icon} ${MODES[settings.mode].name} · ${MAPS[settings.map].icon} ${MAPS[settings.map].name} · ${DIFFS[settings.difficulty].icon} ${DIFFS[settings.difficulty].name}</p>
    <div class="btns">
      <button class="btn-primary" data-act="resume">${t('pause.resume')}</button>
      <button class="btn-ghost" data-act="restart">${t('pause.restart')}</button>
      <button class="btn-ghost" data-act="menu">${t('pause.menu')}</button>
    </div></div>`;
  $('pause').style.display = 'flex';
}

function resume() {
  if (state !== 'paused') return;
  $('pause').style.display = 'none';
  input.setTouchControlsVisible(true);
  state = 'playing';
  danger = false;
  lastTime = 0;
}

$('pause').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  Sfx.click();
  if (act === 'resume') resume();
  else if (act === 'online-resume') $('pause').style.display = 'none';
  else if (act === 'restart') startGame(settings);
  else if (act === 'menu') showMenu();
});
$('pause-btn').addEventListener('click', () => { Sfx.click(); pause(); });

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (state === 'paused') resume();
    else if (net && $('pause').style.display === 'flex') $('pause').style.display = 'none';
    else pause();
  }
  if (e.code === 'KeyI') showAIDebug = !showAIDebug;
  if (e.code === 'KeyM') {
    Sfx.setMuted(!Sfx.isMuted());
    if (Sfx.isMuted()) stopMusic(); else if (state === 'playing') startMusic();
    toast(Sfx.isMuted() ? t('muted') : t('unmuted'));
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && !net) pause(); });

// ───────────── Rule events ─────────────
const KILL_KEY = { cut: 'kill.cut', head: 'kill.head', land: 'kill.land', spawn: 'kill.cut' };

world.onKill = (victim, killer, reason) => {
  if (isHost()) netEvents.push(['k', victim.id, killer ? killer.id : 0, reason]);
  const live = state === 'playing';
  const death = victim === human ? SkinManager.getEquippedSkinData() : { death: { type: 'explode', particles: 12, duration: 0.8 } };
  deaths.push({ x: victim.x, y: victim.y, color: victim.color, t: 0, skin: death, dur: death.death.duration || 0.8 });
  fx.burst(victim.x, victim.y, victim.color, victim === human ? 50 : 26, victim === human ? 12 : 9);
  if (!live) return;

  const near = Math.hypot(victim.x - human.x, victim.y - human.y) < 20;
  if (near) fx.shake(victim === human ? 16 : 6);

  if (victim === human) {
    Sfx.death();
    vibrate([80, 60, 200]);
    const by = killer && killer !== human ? t('msg.by', { name: `<b>${esc(killer.name)}</b>` })
      : reason === 'wall' ? t('msg.wall') : reason === 'self' ? t('msg.self') : '';
    toast(t('msg.lost') + by, 'bad', 2500);
    return;
  }
  if (killer === human) {
    g.kills++;
    const now = g.time;
    g.killTimes.push(now);
    g.killTimes = g.killTimes.filter(t => now - t <= 10);
    g.bestStreak = Math.max(g.bestStreak, g.killTimes.length);
    SkinManager.addCoins(50);
    g.coins += 50;
    Sfx.kill();
    vibrate(40);
    fx.text(victim.x, victim.y - 1, '+50 💰', '#FACC15', 1.4);
    const streak = g.killTimes.length >= 2 ? ` 🔥 x${g.killTimes.length}` : '';
    toast(t(KILL_KEY[reason] || 'kill.other', { name: `<b>${esc(victim.name)}</b>`, streak }), 'kill');
  } else if (near && reason === 'cut') {
    Sfx.cut();
  }
};

world.onCapture = (p, gained) => {
  if (gained <= 0) return;
  if (isHost()) netEvents.push(['c', p.id, gained]);
  fx.flashTerritory(p.id);
  if (p !== human || state !== 'playing') return;
  g.captures++;
  Sfx.capture();
  fx.ring(human.x, human.y, human.color, 5, 0.5);
  fx.burst(human.x, human.y, human.color, 14, 6, 0.6);
  fx.text(human.x, human.y - 1.2, `+${gained}`, '#86EFAC', 1.2);
  // combo: captures less than 5 seconds apart multiply the coins
  combo.n = g.time - combo.last <= 5 ? Math.min(5, combo.n + 1) : 1;
  combo.last = g.time;
  const mul = combo.n * roundEvents.coinMul;
  const coins = Math.floor(gained / 10) * mul;
  if (coins > 0) { SkinManager.addCoins(coins); g.coins += coins; }
  g.bestCombo = Math.max(g.bestCombo || 0, combo.n);
  if (combo.n >= 2) {
    fx.text(human.x, human.y - 2.4, t('combo', { n: combo.n }), '#FB923C', 1.1);
    if (combo.n === 3 || combo.n === 5) toast(t('combo.toast', { n: combo.n }), 'gold', 1500);
  }
  if (gained >= 150) { toast(t('bigCapture', { n: gained }), 'gold'); vibrate(30); }
};

// ───────────── Round events ─────────────
function showEventBanner() {
  const el = $('event-banner');
  if (!roundEvents.active) { el.classList.remove('show'); return; }
  const def = ROUND_EVENTS[roundEvents.active.id];
  el.innerHTML = `${def.icon} ${def.name} <b>${Math.ceil(roundEvents.active.left)}</b><small>${def.desc}</small>`;
  el.classList.add('show');
}

function onRoundEvent(change) {
  if (!change) return;
  if (isHost() && change.started) netEvents.push(['e', change.started]);
  if (change.started) {
    const def = ROUND_EVENTS[change.started];
    toast(`${def.icon} ${def.name} — ${def.desc}`, 'gold', 2500);
    Sfx.powerUp();
    if (change.started === 'coins') for (let i = 0; i < 25; i++) powerups.spawn('coin');
  }
}

world.onShield = (p) => {
  if (isHost()) netEvents.push(['s', p.id]);
  fx.ring(p.x, p.y, '#38BDF8', 4, 0.6);
  if (p === human && state === 'playing') {
    Sfx.shield();
    vibrate(60);
    toast(t('shieldSaved'), 'good');
  }
};

function onPowerUp(p, item) {
  if (isHost()) netEvents.push(['p', p.id, item.type, r2(item.x), r2(item.y)]);
  if (state !== 'playing') return;
  const def = POWERUPS[item.type];
  if (item.type === 'coin') {
    if (p !== human) return;
    SkinManager.addCoins(5);
    g.coins += 5;
    fx.text(item.x, item.y - 0.6, '+5', '#FACC15', 0.9);
    const now = performance.now();
    if (now - lastCoinSound > 90) { Sfx.coin(); lastCoinSound = now; }
    return;
  }
  fx.ring(item.x, item.y, def.color, 3, 0.4);
  if (p === human) {
    g.powerups++;
    Sfx.powerUp();
    vibrate(20);
    toast(`${def.icon} ${def.name}!`, 'good', 1400);
  }
}

// ───────────── Input ─────────────
function handleInput() {
  const dir = getInputDirection();
  if (dir.x !== 0 || dir.y !== 0) human.targetAngle = Math.atan2(dir.y, dir.x);
  if (isClient()) {
    if (isCapturePressed()) net.send({ t: 'cap' });
    return;
  }
  if (isCapturePressed()) {
    const idx = Math.floor(human.y) * CONFIG.MAP_W + Math.floor(human.x);
    if (world.owner[idx] === human.id) capture(human);
  }
}

// ───────────── Danger ─────────────
function checkDanger(dt) {
  let d = false;
  if (human.alive && human.trailPoints.length > 0 && effects(human).ghost <= 0) {
    if (human.trailPoints.length > 40) d = true;
    else {
      const pts = human.trailPoints;
      for (const p of players.values()) {
        if (p === human || !p.alive) continue;
        if (Math.hypot(p.x - human.x, p.y - human.y) < 7) { d = true; break; }
        for (let i = pts.length - 1; i >= 0; i -= 3) {
          if (Math.abs(pts[i].x - p.x) < 4 && Math.abs(pts[i].y - p.y) < 4) { d = true; break; }
        }
        if (d) break;
      }
    }
  }
  if (d !== danger) { danger = d; $('danger').classList.toggle('on', d); }
  if (danger) {
    heartTimer -= dt;
    if (heartTimer <= 0) { Sfx.heartbeat(); heartTimer = 0.65; }
  } else heartTimer = 0;
}

// ───────────── Game over ─────────────
function endGame(won, reason) {
  if (state === 'gameover') return;
  state = 'gameover';
  stopMusic();
  input.setTouchControlsVisible(false);
  $('danger').classList.remove('on');
  danger = false;

  if (tutorial) { tutorial = null; renderTutorial(); }
  $('tip').classList.remove('show');
  g.won = won;
  g.areaGained = Math.max(0, g.peakArea - g.startArea);

  const unlockedByStats = SkinManager.updateStats({
    area: g.areaGained, kills: g.kills, games: 1, wins: won ? 1 : 0, time: g.time, deaths: won ? 0 : 1,
  }) || [];
  addTotals({ powerups: g.powerups, captures: g.captures });
  const newBest = recordBest(g.bestPercent, g.kills);
  const xp = xpForGame(g);
  const challengeDone = checkChallenge(g);
  const ups = addXP(xp + (challengeDone ? CHALLENGE_REWARD.xp : 0));
  const achievements = checkAchievements(g);

  if (won) { Sfx.levelUp(); vibrate([50, 50, 50, 50, 150]); }
  else if (ups.length) setTimeout(() => Sfx.levelUp(), 500);
  if (achievements.length) setTimeout(() => Sfx.achievement(), 900);

  const ranking = [...players.values()]
    .map(p => ({ p, area: p === human ? g.peakArea : p.area }))
    .sort((a, b) => b.area - a.area);
  const rank = ranking.findIndex(r => r.p === human) + 1;
  const pr = getProgress();
  const need = xpForLevel(pr.level);

  const rewards = [
    ...ups.map(u => t('go.levelUp', { n: u.level, c: u.coins }) + (u.skin ? t('go.plusSkin', { name: `<b>${esc(skinName(u.skin))}</b>` }) : '')),
    ...achievements.map(a => t('go.achievement', { icon: a.icon, name: `<b>${a.name}</b>`, r: a.reward })),
    ...(challengeDone ? [t('go.challenge', { c: CHALLENGE_REWARD.coins, x: CHALLENGE_REWARD.xp })] : []),
    ...unlockedByStats.map(sk => t('go.unlocked', { name: `<b>${esc(skinName(sk))}</b>` })),
    ...(newBest ? [t('go.newBest')] : []),
  ];

  $('gameover').innerHTML = `<div class="box">
    <h2>${won ? t('go.won') : t('go.over')}</h2>
    <p class="rank">${reason ? esc(reason) + ' · ' : ''}${t('go.rank', { r: rank, n: players.size })} · ${MODES[settings.mode].icon} ${MODES[settings.mode].name}</p>
    <div class="stats">
      <div class="stat"><span>${t('go.biggest')}</span><b>${g.bestPercent.toFixed(1)}%</b></div>
      <div class="stat"><span>${t('go.kills')}</span><b>${g.kills}${g.bestStreak >= 2 ? ` (🔥 x${g.bestStreak})` : ''}</b></div>
      <div class="stat"><span>${t('go.powerups')}</span><b>${g.powerups}</b></div>
      ${g.bestCombo >= 2 ? `<div class="stat"><span>${t('go.bestCombo')}</span><b>x${g.bestCombo}</b></div>` : ''}
      <div class="stat"><span>${t('go.time')}</span><b>${Math.floor(g.time / 60)}:${String(Math.floor(g.time % 60)).padStart(2, '0')}</b></div>
      <div class="stat coins"><span>${t('go.coins')}</span><b>+${g.coins}</b></div>
      <div class="stat"><span>${t('go.xp')}</span><b>+${xp} XP</b></div>
    </div>
    <div class="xp-line">${t('go.level', { n: pr.level })} <div class="xpbar"><i style="width:${Math.min(100, (pr.xp / need) * 100)}%"></i></div></div>
    ${rewards.length ? `<div class="rewards">${rewards.map(r => `<div class="reward">${r}</div>`).join('')}</div>` : ''}
    <div class="btns">
      ${net
        ? (roundOver ? `<p class="hint">${t('go.newRoundSoon')}</p>` : `<button class="btn-primary" data-act="again">${t('go.backToPlay')}</button>`)
        : `<button class="btn-primary" data-act="again">${t('go.again')}</button>`}
      <button class="btn-ghost" data-act="share">${t('go.share')}</button>
      <button class="btn-ghost" data-act="menu">${net ? t('on.leave') : t('go.menu')}</button>
    </div></div>`;
  setTimeout(() => { if (state === 'gameover') $('gameover').style.display = 'flex'; }, won ? 300 : 1100);
}

$('gameover').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  Sfx.click();
  if (act === 'again') { if (net) respawnOnline(); else startGame(settings); }
  else if (act === 'menu') showMenu();
  else if (act === 'share') shareResult();
});

async function shareResult() {
  const url = location.href.split(/[?#]/)[0];
  const text = t(g.won ? 'share.won' : 'share.lost', { p: g.bestPercent.toFixed(1), k: g.kills });
  try {
    if (navigator.share) { await navigator.share({ title: 'King Territory', text, url }); return; }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast(t('copied'), 'good');
  } catch {
    // the share sheet was closed
  }
}

// ───────────── Fullscreen / install / service worker ─────────────
function toggleFullscreen() {
  const el = document.documentElement;
  try {
    if (!document.fullscreenElement) {
      const r = (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
      if (r && r.catch) r.catch(() => toast(t('fsUnsupported')));
    } else document.exitFullscreen?.();
  } catch { toast(t('fsUnsupported')); }
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
async function installApp() {
  if (deferredInstall) {
    deferredInstall.prompt();
    try { await deferredInstall.userChoice; } catch { /* dismissed */ }
    deferredInstall = null;
  } else {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    toast(ios ? t('installIos') : t('installOther'), 'info', 4000);
  }
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register('./sw.js');
      // cache the files this first visit already loaded, so the game works offline right away
      const files = performance.getEntriesByType('resource').map(e => e.name)
        .filter(u => u.startsWith(location.origin));
      const cache = await caches.open('king-territory-v4');
      await cache.addAll([...new Set(files)]);
    } catch { /* offline support is optional */ }
  });
}

// ───────────── Online play ─────────────
let net = null;             // HostSession | ClientSession
let netTimer = 0, inputTimer = 0;
let roundOver = false;
const netEvents = [];
const sentTrail = new Map(); // playerId -> trail points already sent
const isHost = () => !!net && net.role === 'host';
const isClient = () => !!net && net.role === 'client';
const r2 = (v) => Math.round(v * 100) / 100;
const PALETTE = [...CONFIG.COLORS, '#14B8A6', '#A3E635', '#E879F9', '#FB7185', '#38BDF8', '#FBBF24'];

function explainNetError(e) {
  const code = (e && (e.code || e.type)) || '';
  const key = { 'server-error': 'net.server', 'socket-error': 'net.server' }[code] || `net.${code}`;
  const msg = t(key);
  return msg === key ? t('net.other') : msg;
}

function myHello() {
  return { name: getProgress().name || t('player'), color: human.color, skin: SkinManager.getEquippedSkinData().ids };
}

function skinFromIds(ids, color) {
  const get = (id, cat) => {
    const sk = SkinManager.getSkin(id);
    return sk && sk.category === cat ? sk.data : SkinManager.getSkinsByCategory(cat)[0].data;
  };
  ids = ids || {};
  const body = get(ids.body, 'body');
  return {
    body: body.rainbow ? body : { ...body, color },
    pattern: get(ids.pattern, 'pattern'), eyes: get(ids.eyes, 'eyes'),
    trail: get(ids.trail, 'trail'), death: get(ids.death, 'death'),
  };
}

function freeId() {
  for (let id = 2; id < 250; id++) if (!players.has(id)) return id;
  return 0;
}

function freeColor(wanted) {
  const used = new Set([...players.values()].map(p => p.color.toLowerCase()));
  if (wanted && /^#[0-9a-f]{6}$/i.test(wanted) && !used.has(wanted.toLowerCase())) return wanted;
  return PALETTE.find(c => !used.has(c.toLowerCase())) || PALETTE[Math.floor(Math.random() * PALETTE.length)];
}

/** Run-length encode the owner grid (much smaller than 25 600 numbers) */
function rle(arr) {
  const out = [];
  let v = arr[0], n = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] === v) n++;
    else { out.push(v, n); v = arr[i]; n = 1; }
  }
  out.push(v, n);
  return out;
}

function unrle(list, target) {
  let k = 0;
  for (let i = 0; i < list.length; i += 2) {
    target.fill(list[i], k, k + list[i + 1]);
    k += list[i + 1];
  }
}

function rosterList() {
  return [...players.values()].map(p => ({
    id: p.id, name: p.name, color: p.color, bot: p.isBot ? 1 : 0,
    skin: p === human ? SkinManager.getEquippedSkinData() : p.skin,
  }));
}

function roomBadge() {
  const el = $('room-badge');
  if (!net) { el.classList.remove('show'); return; }
  const humans = [...players.values()].filter(p => !p.isBot).length;
  const label = net.role === 'host' ? net.code : net.roomLabel;
  const isPrivate = label && !String(label).startsWith('#');
  el.innerHTML = `🌐 ${isPrivate ? t('on.badgeCode', { code: `<b>${esc(label)}</b>` }) : t('on.badgePublic', { room: esc(label || '') })} · 👥 ${humans}/${MAX_HUMANS}`;
  el.classList.add('show');
}

// ── Host ──
const hostHooks = {
  info: () => ({
    players: net ? net.humanCount : 1, max: MAX_HUMANS,
    map: settings.map, world: settings.world, hostName: human.name,
  }),
  join: (conn, hello) => {
    if (!net) return { error: 'not-ready' };
    if (net.humanCount >= MAX_HUMANS) return { error: 'full' };
    if (state === 'menu') return { error: 'not-ready' };
    const id = freeId();
    if (!id) return { error: 'full' };
    const color = freeColor(hello.color);
    const p = new Player(id, String(hello.name || t('player')).slice(0, 14), color);
    p.isRemote = true;
    p.skin = skinFromIds(hello.skin, color);
    players.set(id, p);
    balanceBots();
    const pt = findSpawnPoint();
    spawnSafe(p, pt.x, pt.y);
    p.angle = p.targetAngle = Math.random() * Math.PI * 2;
    conn.send({
      t: 'welcome', id,
      setup: { map: settings.map, world: settings.world, seed: world.seed },
      owner: rle(world.owner), roster: rosterList(),
    });
    sentTrail.clear(); // everyone gets full trails again
    net.broadcast({ t: 'roster', roster: rosterList() });
    netEvents.push(['j', p.name]);
    toast(t('on.joined', { name: `<b>${esc(p.name)}</b>` }), 'good');
    Sfx.respawn();
    roomBadge();
    return { id };
  },
  leave: (id) => {
    if (!isHost()) return; // the room is already closed
    const p = players.get(id);
    if (!p) return;
    kill(p, null, 'leave');
    players.delete(id);
    sentTrail.delete(id);
    balanceBots();
    net && net.broadcast({ t: 'roster', roster: rosterList() });
    netEvents.push(['l', p.name]);
    toast(t('on.left', { name: `<b>${esc(p.name)}</b>` }));
    roomBadge();
  },
  input: (id, msg) => {
    if (!isHost()) return;
    const p = players.get(id);
    if (!p) return;
    if (msg.t === 'in' && Number.isFinite(msg.a)) p.targetAngle = msg.a;
    else if (msg.t === 'cap' && p.alive) {
      const idx = Math.floor(p.y) * world.W + Math.floor(p.x);
      if (world.owner[idx] === p.id) capture(p);
    } else if (msg.t === 'respawn' && !p.alive && !roundOver) {
      const pt = findSpawnPoint();
      spawnSafe(p, pt.x, pt.y);
      p.angle = p.targetAngle = Math.random() * Math.PI * 2;
    }
  },
};

/** Keep 8 players in total: remove a bot when a person joins, add one back when they leave. */
function balanceBots() {
  const humans = [...players.values()].filter(p => !p.isBot).length;
  const want = Math.max(2, 8 - humans);
  let bots = [...players.values()].filter(p => p.isBot);
  while (bots.length > want) {
    const bot = bots.sort((a, b) => (a.alive - b.alive) || (a.area - b.area))[0];
    kill(bot, null, 'leave');
    botAI.getBotAI(bot.id)?.cancelRespawn();
    botAI.bots.delete(bot.id);
    players.delete(bot.id);
    bots = bots.filter(b => b !== bot);
  }
  while (bots.length < want) {
    const id = freeId();
    const bot = makeBot(id, id);
    const used = new Set([...players.values()].map(p => p.name));
    bot.name = botNames().find(n => !used.has(n)) || bot.name;
    bot.color = freeColor(null);
    bot.skin.body = { color: bot.color };
    players.set(id, bot);
    const ai = new BotAI(bot, players);
    ai.configure(settings.difficulty, bot.personality);
    botAI.bots.set(id, ai);
    const pt = findSpawnPoint();
    spawnSafe(bot, pt.x, pt.y);
    bots.push(bot);
  }
}

function enterAsHost(session) {
  net = session;
  menu.hide();
  startGame({ ...getProgress().settings, mode: 'classic' });
  world.netLog = [];
  sentTrail.clear();
  roundOver = false;
  roomBadge();
  if (!session.isPublic) toast(t('on.roomReady', { code: `<b>${session.code}</b>` }), 'gold', 6000);
  else toast(t('on.publicCreated'), 'gold', 4000);
}

function hostCheckWin() {
  if (!human.alive) endGame(false, '');
  if (roundOver) return;
  const winner = [...players.values()].find(p => !p.isBot && p.alive && world.percent(p) >= CONFIG.WIN_PERCENT);
  if (!winner) return;
  roundOver = true;
  netEvents.push(['w', winner.id]);
  if (winner === human) endGame(true, t('reason.goal', { p: CONFIG.WIN_PERCENT }));
  else {
    toast(t('on.winner', { name: `<b>${esc(winner.name)}</b>` }), 'gold', 4000);
    if (state === 'playing') endGame(false, t('reason.won', { name: winner.name }));
  }
  setTimeout(hostNewRound, 6000);
}

function hostNewRound() {
  if (!isHost()) return;
  roundOver = false;
  setupWorld(true);
  world.netLog = [];
  sentTrail.clear();
  g = newGameStats();
  g.startArea = g.peakArea = human.area;
  $('gameover').style.display = 'none';
  input.setTouchControlsVisible(true);
  state = 'playing';
  net.broadcast({
    t: 'reset', setup: { map: settings.map, world: settings.world, seed: world.seed },
    owner: rle(world.owner), roster: rosterList(),
  });
  toast(t('on.newRound'), 'gold');
  Sfx.respawn();
}

/** Send the state of the world to every guest ~15 times a second. */
function hostTick(dt) {
  netTimer -= dt;
  if (netTimer > 0 || !net.clients.size) {
    if (!net.clients.size) { world.netLog.length = 0; netEvents.length = 0; }
    return;
  }
  netTimer = 1 / 15;
  const ps = [], tr = [];
  for (const p of players.values()) {
    const fxs = effects(p);
    ps.push([p.id, r2(p.x), r2(p.y), r2(p.angle), p.alive ? 1 : 0, p.area,
      (fxs.speed > 0 ? 1 : 0) | (fxs.ghost > 0 ? 2 : 0) | (fxs.magnet > 0 ? 4 : 0), fxs.shield, p.kills]);
    const len = p.trailPoints.length;
    let from = sentTrail.get(p.id) || 0;
    if (len < from) from = 0;
    if (len !== from || (len === 0 && sentTrail.get(p.id))) {
      const row = [p.id, from];
      for (let i = from; i < len; i++) row.push(r2(p.trailPoints[i].x), r2(p.trailPoints[i].y));
      tr.push(row);
    }
    sentTrail.set(p.id, len);
  }
  const o = [];
  const seen = new Set();
  for (const idx of world.netLog) {
    if (seen.has(idx)) continue;
    seen.add(idx);
    o.push(idx, world.owner[idx]);
  }
  world.netLog.length = 0;
  net.broadcast({
    t: 's', ps, tr, o,
    it: powerups.items.map(i => [i.id, i.type, r2(i.x), r2(i.y)]),
    re: roundEvents.active ? [roundEvents.active.id, r2(roundEvents.active.left)] : 0,
    ev: netEvents.splice(0),
  });
}

// ── Guest ──
const clientHooks = {
  message: (msg) => {
    if (msg.t === 's') applySnapshot(msg);
    else if (msg.t === 'roster') { applyRoster(msg.roster); roomBadge(); }
    else if (msg.t === 'reset') {
      applySetup(msg);
      roundOver = false;
      g = newGameStats();
      $('gameover').style.display = 'none';
      input.setTouchControlsVisible(true);
      state = 'playing';
      toast(t('on.newRound'), 'gold');
      Sfx.respawn();
    } else if (msg.t === 'bye') {
      toast(t('on.hostClosed'), 'bad', 3500);
      showMenu();
    }
  },
  closed: () => {
    if (!net) return;
    toast(t('on.lost'), 'bad', 3500);
    showMenu();
  },
};

function applyRoster(list) {
  const ids = new Set(list.map(r => r.id));
  for (const id of [...players.keys()]) if (!ids.has(id) && id !== human.id) players.delete(id);
  for (const r of list) {
    if (r.id === human.id) continue;
    let p = players.get(r.id);
    if (!p) { p = new Player(r.id, r.name, r.color); p.alive = false; players.set(r.id, p); }
    p.name = r.name; p.color = r.color; p.isBot = !!r.bot; p.isRemote = !r.bot;
    p.skin = r.skin;
  }
  territory.invalidate();
}

function applySetup(msg) {
  settings = { ...getProgress().settings, mode: 'classic', map: msg.setup.map, world: msg.setup.world };
  world.setShape(settings.map);
  theme = WORLDS[settings.world] || WORLDS.classic;
  addWorldFeatures(world, settings.world, msg.setup.seed);
  world.reset();
  world.mods.speed = theme.twist.speedMul || 1;
  world.mods.turn = theme.twist.turnMul || 1;
  ambient.set(theme, viewW, viewH);
  territory.setTheme(theme);
  unrle(msg.owner, world.owner);
  applyRoster(msg.roster);
  for (const p of players.values()) { p.trailPoints.length = 0; p.trailCells.length = 0; }
  powerups.items.length = 0;
  fx.reset();
  deaths.length = 0;
}

function enterAsClient({ session, welcome }) {
  net = session;
  menu.hide();
  // my own player gets the id the host gave me
  players.clear();
  human.id = welcome.id;
  human.alive = false;
  players.set(human.id, human);
  botAI = new BotAIManager(new Map()); // the host runs the bots
  applySetup(welcome);
  human.name = getProgress().name || t('player');
  const me = welcome.roster.find(r => r.id === human.id);
  if (me) human.color = me.color;
  g = newGameStats();
  roundOver = false;
  danger = false;
  $('gameover').style.display = 'none';
  $('pause').style.display = 'none';
  $('hud').classList.remove('hidden');
  $('side-hud').classList.remove('hidden');
  $('hud-timer-box').hidden = true;
  input.setTouchControlsVisible(true);
  state = 'playing';
  startMusic();
  roomBadge();
  toast(t('on.entered', { room: esc(session.roomLabel) }), 'good');
}

function applySnapshot(m) {
  for (const [id, x, y, a, alive, area, bits, shield, kills] of m.ps) {
    const p = players.get(id);
    if (!p) continue;
    const wasAlive = p.alive;
    p.tx = x; p.ty = y; p.ta = a;
    p.alive = !!alive;
    p.area = area;
    p.kills = kills;
    p.effects = { speed: bits & 1 ? 1 : 0, ghost: bits & 2 ? 1 : 0, magnet: bits & 4 ? 1 : 0, shield };
    if (p.alive && (!wasAlive || p.x === 0)) { p.x = x; p.y = y; p.angle = a; }
    if (p === human && p.alive && !wasAlive && state === 'gameover' && !roundOver) {
      // the host respawned me
      $('gameover').style.display = 'none';
      input.setTouchControlsVisible(true);
      g = newGameStats();
      state = 'playing';
    }
  }
  for (const row of m.tr) {
    const p = players.get(row[0]);
    if (!p) continue;
    p.trailPoints.length = Math.min(p.trailPoints.length, row[1]);
    for (let i = 2; i < row.length; i += 2) p.trailPoints.push({ x: row[i], y: row[i + 1] });
  }
  for (let i = 0; i < m.o.length; i += 2) {
    world.owner[m.o[i]] = m.o[i + 1];
    world.dirty.push(m.o[i]);
  }
  powerups.items = m.it.map(([id, type, x, y]) => ({ id, type, x, y }));
  roundEvents.active = m.re ? { id: m.re[0], left: m.re[1] } : null;
  for (const ev of m.ev) applyNetEvent(ev);
}

function applyNetEvent(ev) {
  const P = (id) => players.get(id);
  switch (ev[0]) {
    case 'k': { const v = P(ev[1]); if (v) world.onKill(v, P(ev[2]) || null, ev[3]); break; }
    case 'c': { const p = P(ev[1]); if (p) world.onCapture(p, ev[2]); break; }
    case 's': { const p = P(ev[1]); if (p) world.onShield(p); break; }
    case 'p': { const p = P(ev[1]); if (p) onPowerUp(p, { type: ev[2], x: ev[3], y: ev[4] }); break; }
    case 'e': onRoundEvent({ started: ev[1] }); break;
    case 'j': if (ev[1] !== human.name) toast(t('on.joined', { name: `<b>${esc(ev[1])}</b>` }), 'good'); break;
    case 'l': toast(t('on.left', { name: `<b>${esc(ev[1])}</b>` })); break;
    case 'w': {
      roundOver = true;
      const w = P(ev[1]);
      if (w === human) endGame(true, t('reason.goal', { p: CONFIG.WIN_PERCENT }));
      else {
        toast(t('on.winner', { name: `<b>${esc(w ? w.name : '?')}</b>` }), 'gold', 4000);
        if (state === 'playing') endGame(false, t('reason.won', { name: w ? w.name : '' }));
      }
      break;
    }
    default: break;
  }
}

function clientSendInput(dt) {
  inputTimer -= dt;
  if (inputTimer > 0) return;
  inputTimer = 1 / 20;
  net.send({ t: 'in', a: r2(human.targetAngle) });
}

/** Move everyone smoothly toward the last position the host sent */
function clientInterpolate(dt) {
  const k = Math.min(1, dt * 14);
  for (const p of players.values()) {
    if (p.tx === undefined || !p.alive) continue;
    p.x += (p.tx - p.x) * k;
    p.y += (p.ty - p.y) * k;
    let d = p.ta - p.angle;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    p.angle += d * k;
  }
}

function respawnOnline() {
  if (roundOver) return;
  if (isClient()) { net.send({ t: 'respawn' }); return; }
  // host: respawn myself
  const pt = findSpawnPoint();
  spawnSafe(human, pt.x, pt.y);
  human.angle = human.targetAngle = Math.random() * Math.PI * 2;
  g = newGameStats();
  g.startArea = g.peakArea = human.area;
  $('gameover').style.display = 'none';
  input.setTouchControlsVisible(true);
  state = 'playing';
}

function showOnlinePause() {
  $('pause').innerHTML = `<div class="box">
    <h2>🌐 ${isHost() ? t('on.host') : t('on.online')}</h2>
    <p class="rank">${t('on.running')}${isHost() ? `<br>${t('on.hostWarn')}` : ''}</p>
    <div class="btns">
      <button class="btn-primary" data-act="online-resume">${t('pause.resume')}</button>
      <button class="btn-ghost" data-act="menu">${t('on.leave')}</button>
    </div></div>`;
  $('pause').style.display = 'flex';
}

/** Close the connection and go back to the single-player setup */
function leaveOnline(silent) {
  const old = net;
  net = null;
  world.netLog = null;
  roundOver = false;
  try { old.close(); } catch { /* ignore */ }
  // rebuild the local players: me (id 1) and 7 bots
  for (const ai of botAI.bots.values()) ai.cancelRespawn();
  players.clear();
  human.id = 1;
  human.color = SkinManager.getEquippedSkinData().body.color || CONFIG.COLORS[0];
  players.set(1, human);
  for (let i = 0; i < botCount; i++) players.set(i + 2, makeBot(i + 2, i));
  botAI = new BotAIManager(players);
  botAI.init();
  for (const p of players.values()) { p.tx = undefined; p.effects = null; }
  roomBadge();
  if (!silent) toast(t('on.youLeft'));
}
window.addEventListener('beforeunload', () => { if (net) net.close(); });

// ───────────── Drawing ─────────────
const rgbaCache = new Map();
function withAlpha(color, alpha) {
  const key = color + alpha;
  let v = rgbaCache.get(key);
  if (v) return v;
  const m = /^#([0-9a-f]{6})$/i.exec(color || '');
  const n = m ? parseInt(m[1], 16) : 0x3b82f6;
  v = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
  rgbaCache.set(key, v);
  return v;
}

function strokePath(pts, px) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x * px, pts[0].y * px);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * px, pts[i].y * px);
  ctx.stroke();
}

let viewRect = { x0: 0, y0: 0, x1: 0, y1: 0 };

function draw(time) {
  const s = camera.scale;
  const W = CONFIG.MAP_W, H = CONFIG.MAP_H;
  const px = CONFIG.CELL_PX;
  let skinData = SkinManager.getEquippedSkinData();
  // online the host may give me another colour: draw my body in my territory colour
  if (!skinData.body.rainbow && skinData.body.color !== human.color) {
    skinData = { ...skinData, body: { ...skinData.body, color: human.color } };
  }
  const shake = fx.shakeOffset();

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, viewW, viewH);

  const ox = viewW / 2 - camera.x * s + shake.x;
  const oy = viewH / 2 - camera.y * s + shake.y;
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);

  ctx.fillStyle = theme.floor;
  ctx.fillRect(0, 0, W, H);

  const cx0 = Math.max(0, Math.floor(-ox / s));
  const cy0 = Math.max(0, Math.floor(-oy / s));
  const cx1 = Math.min(W - 1, Math.ceil((viewW - ox) / s));
  const cy1 = Math.min(H - 1, Math.ceil((viewH - oy) / s));
  viewRect = { x0: -ox / s, y0: -oy / s, x1: (viewW - ox) / s, y1: (viewH - oy) / s };

  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1 / s;
  ctx.beginPath();
  for (let x = cx0 - (cx0 % 4); x <= cx1 + 1; x += 4) { ctx.moveTo(x, cy0); ctx.lineTo(x, cy1 + 1); }
  for (let y = cy0 - (cy0 % 4); y <= cy1 + 1; y += 4) { ctx.moveTo(cx0, y); ctx.lineTo(cx1 + 1, y); }
  ctx.stroke();

  // territory and walls (pre-rendered layer, only changed cells are repainted)
  territory.update(human, fx);
  territory.draw(ctx);

  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 3 / s;
  ctx.strokeRect(0, 0, W, H);

  powerups.draw(ctx, time, viewRect);

  // trails and players are drawn in CELL_PX pixel space
  const k = s / px;
  ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const p of players.values()) {
    if (!p.alive || p.trailPoints.length < 1) continue;
    const pts = [...p.trailPoints, { x: p.x, y: p.y }];
    if (effects(p).ghost > 0) ctx.globalAlpha = 0.45;
    if (p === human) {
      drawTrail(ctx, pts.map(q => ({ x: q.x * px, y: q.y * px })), p.color, skinData);
      if (danger) {
        ctx.strokeStyle = `rgba(239,68,68,${0.45 + 0.4 * Math.sin(time * 14)})`;
        ctx.lineWidth = px * 0.45;
        strokePath(pts, px);
      }
    } else {
      ctx.strokeStyle = withAlpha(p.color, 0.9);
      ctx.lineWidth = px * 0.35;
      strokePath(pts, px);
    }
    ctx.globalAlpha = 1;
  }

  for (const p of players.values()) {
    if (!p.alive) continue;
    const x = p.x * px, y = p.y * px;
    const radius = px * 0.55;
    const fxs = effects(p);
    if (fxs.ghost > 0) ctx.globalAlpha = 0.55;

    if (fxs.speed > 0) {
      ctx.fillStyle = 'rgba(250,204,21,0.35)';
      for (let i = 1; i <= 3; i++) {
        ctx.beginPath();
        ctx.arc(x - Math.cos(p.angle) * i * radius * 0.7, y - Math.sin(p.angle) * i * radius * 0.7, radius * (1 - i * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (fxs.magnet > 0 && p === human) {
      ctx.strokeStyle = `rgba(248,113,113,${0.3 * (1 - ((time * 1.5) % 1))})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, px * 9 * ((time * 1.5) % 1), 0, Math.PI * 2); ctx.stroke();
    }

    if (p === human) {
      drawPlayerBody(ctx, x, y, radius, p.angle, skinData);
      drawPlayerEyes(ctx, x, y, radius, p.angle, skinData);
    } else {
      const skin = p.skin || randomBotSkin();
      drawPlayerBody(ctx, x, y, radius, p.angle, skin);
      drawPlayerEyes(ctx, x, y, radius, p.angle, skin);
    }
    if (fxs.shield > 0) {
      ctx.strokeStyle = `rgba(56,189,248,${0.6 + 0.3 * Math.sin(time * 5)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, radius * 1.45, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 ${Math.round(px * 0.75)}px Cairo, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(p.name, x, y - radius - 4);

    if (showAIDebug && p.isBot) {
      const ai = botAI.getBotAI(p.id);
      if (ai) {
        ctx.fillStyle = '#ff0';
        ctx.font = '10px monospace';
        ctx.fillText(`${ai.state} · ${PERSONALITY[p.personality]?.label || ''}`, x, y + radius + 12);
      }
    }
  }

  for (const d of deaths) {
    drawDeathEffect(ctx, d.x * px, d.y * px, px * 0.55, d.color, d.skin, Math.min(1, d.t / d.dur));
  }

  // particles and floating texts in cell units
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
  fx.draw(ctx);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ambient.draw(ctx);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ───────────── HUD ─────────────
let hudTimer = 0;
function updateHud() {
  const pct = world.percent(human);
  $('hud-percent').textContent = `${pct.toFixed(1)}%`;
  let goal, bar;
  if (settings.mode === 'timed') {
    const top = [...players.values()].filter(p => p !== human).reduce((m, p) => Math.max(m, world.percent(p)), 0);
    goal = pct >= top ? t('hud.leading') : t('hud.first', { p: top.toFixed(1) });
    bar = top > 0 ? Math.min(100, (pct / Math.max(top, pct)) * 100) : 100;
  } else if (settings.mode === 'survival') {
    const left = [...players.values()].filter(p => p.isBot && p.alive).length;
    goal = t('hud.left', { n: left });
    bar = ((botCount - left) / botCount) * 100;
  } else {
    goal = t('hud.goal', { p: CONFIG.WIN_PERCENT });
    bar = Math.min(100, (pct / CONFIG.WIN_PERCENT) * 100);
  }
  $('hud-goal').textContent = goal;
  $('hud-goalbar').style.width = `${bar}%`;
  $('hud-kills').textContent = g ? g.kills : 0;
  $('hud-coins').textContent = SkinManager.getCoins();
  if (settings.mode === 'timed') {
    const t = Math.max(0, Math.ceil(timeLeft));
    $('hud-timer').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    $('hud-timer-box').classList.toggle('low', t <= 10);
  }
  const fxs = effects(human);
  $('hud-effects').innerHTML = ['speed', 'ghost', 'magnet'].filter(k => fxs[k] > 0)
    .map(k => `<span class="fx-chip" style="--c:${POWERUPS[k].color}">${POWERUPS[k].icon} ${Math.ceil(fxs[k])}</span>`).join('')
    + (fxs.shield > 0 ? `<span class="fx-chip" style="--c:${POWERUPS.shield.color}">🛡️ x${fxs.shield}</span>` : '');

  const list = [...players.values()].filter(p => p.alive || p === human).sort((a, b) => b.area - a.area);
  const rows = list.slice(0, 5);
  if (!rows.includes(human)) rows.push(human);
  $('leaderboard').innerHTML = rows.map(p => `<li class="${p === human ? 'me' : ''}">
    <span><i class="dot" style="background:${p.color}"></i>${list.indexOf(p) + 1}. ${esc(p.name)}</span>
    <span>${world.percent(p).toFixed(1)}%</span></li>`).join('');
}

// ───────────── Main loop ─────────────
function simulate(dt, withHuman) {
  // in the first tutorial steps the bots wait, so the new player can learn safely
  const freezeBots = tutorial && tutorial.step < 4;
  if (!tutorial) {
    const change = roundEvents.update(dt);
    if (state === 'playing') onRoundEvent(change);
  }
  world.mods.speed = (theme.twist.speedMul || 1) * roundEvents.speed;
  if (!freezeBots) botAI.update(dt);
  powerups.update(dt, players.values(), withHuman ? human : null, onPowerUp);
  for (const p of players.values()) {
    if (freezeBots && p.isBot) continue;
    updatePlayer(p, dt);
  }
  checkHeadOn();
}

function gameLoop(now) {
  const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 1 / 60;
  lastTime = now;
  const time = now / 1000;
  updateSkinTime(dt);

  if (state === 'menu') {
    simulate(dt, false);
    camera.x = CONFIG.MAP_W / 2 + Math.cos(time * 0.08) * 30;
    camera.y = CONFIG.MAP_H / 2 + Math.sin(time * 0.08) * 30;
  } else if (state === 'countdown') {
    const before = Math.ceil(countdown);
    countdown -= dt;
    const after = Math.ceil(countdown);
    if (countdown <= 0) {
      showCountdown(t('go'));
      $('tip').classList.remove('show');
      setTimeout(() => { if (lastCountShown === t('go')) showCountdown(''); }, 700);
      state = 'playing';
    } else if (after !== before) {
      showCountdown(String(after));
      Sfx.tick();
    }
  } else if (state === 'playing' && isClient()) {
    g.time += dt;
    handleInput();
    clientSendInput(dt);
    if (human.alive) {
      if (human.area > g.peakArea) g.peakArea = human.area;
      g.bestPercent = Math.max(g.bestPercent, world.percent(human));
      checkDanger(dt);
    } else if (!roundOver) endGame(false, '');
  } else if (state === 'playing') {
    g.time += dt;
    handleInput();
    simulate(dt, true);

    const idx = Math.floor(human.y) * CONFIG.MAP_W + Math.floor(human.x);
    const home = world.owner[idx] === human.id;
    if (wasHome && !home && human.alive) Sfx.trailStart();
    wasHome = home;

    updateTutorial(dt);
    if (human.area > g.peakArea) g.peakArea = human.area;
    g.bestPercent = Math.max(g.bestPercent, world.percent(human));
    checkDanger(dt);

    if (isHost()) hostCheckWin();
    else if (!human.alive) endGame(false, '');
    else if (world.percent(human) >= CONFIG.WIN_PERCENT) endGame(true, t('reason.goal', { p: CONFIG.WIN_PERCENT }));
    else if (settings.mode === 'timed') {
      const before = Math.ceil(timeLeft);
      timeLeft -= dt;
      if (Math.ceil(timeLeft) !== before && timeLeft <= 10 && timeLeft > 0) Sfx.tick();
      if (timeLeft <= 0) {
        const leader = [...players.values()].sort((a, b) => b.area - a.area)[0];
        endGame(leader === human, t('reason.timeUp'));
      }
    } else if (settings.mode === 'survival') {
      if (![...players.values()].some(p => p.isBot && p.alive)) endGame(true, t('reason.lastSurvivor'));
    }
  } else if (state === 'gameover' && !isClient()) {
    simulate(dt, false);
    if (isHost()) hostCheckWin();
  }
  if (isClient()) clientInterpolate(dt);
  if (isHost()) hostTick(dt);

  ambient.update(dt, viewW, viewH);
  if (state !== 'paused') {
    fx.update(dt);
    for (let i = deaths.length - 1; i >= 0; i--) {
      deaths[i].t += dt;
      if (deaths[i].t >= deaths[i].dur) deaths.splice(i, 1);
    }
  }

  if (human.alive && state !== 'menu') {
    const f = 1 - Math.pow(0.001, dt);
    camera.x += (human.x - camera.x) * f;
    camera.y += (human.y - camera.y) * f;
  }

  draw(time);
  if (state !== 'menu') {
    minimap.draw(dt, players, human, viewRect);
    hudTimer -= dt;
    if (hudTimer <= 0) { updateHud(); showEventBanner(); hudTimer = 0.2; }
  }

  requestAnimationFrame(gameLoop);
}

applyLanguageTexts();
showMenu();
requestAnimationFrame(gameLoop);

// handy for debugging in the browser console
window.__game = {
  world, human, players, camera, powerups, fx,
  get state() { return state; },
  get stats() { return g; },
  config: CONFIG,
  get net() { return net; },
  start: (s) => startGame({ ...settings, ...s }),
  menu: showMenu,
  end: endGame,
};
