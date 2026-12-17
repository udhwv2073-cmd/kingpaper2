/**
 * @file progress.js
 * @description تقدّم اللاعب: الخبرة والمستويات، الإنجازات، المكافأة اليومية والتحدي اليومي.
 * كل البيانات محفوظة في localStorage.
 */

import { SkinManager } from '../ui/skins.js';
import { t } from '../i18n/index.js';

const KEY = 'king_territory_progress';

const defaults = () => ({
  xp: 0,
  level: 1,
  name: '',
  best: { percent: 0, kills: 0 },
  achievements: {},            // id -> ISO date
  daily: { last: '', streak: 0 },
  challenge: { date: '', done: false },
  totals: { powerups: 0, captures: 0 },
  settings: {
    mode: 'classic', map: 'square', difficulty: 'normal', world: 'classic',
    sfx: 70, music: 60, joySide: 'left', joySize: 'normal', quality: 'high', tips: true,
  },
  tutorialDone: false,
});

let state = load();

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw) return defaults();
    const d = defaults();
    return {
      ...d, ...raw,
      best: { ...d.best, ...raw.best },
      daily: { ...d.daily, ...raw.daily },
      challenge: { ...d.challenge, ...raw.challenge },
      totals: { ...d.totals, ...raw.totals },
      settings: { ...d.settings, ...raw.settings },
    };
  } catch {
    return defaults();
  }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ }
}

export function getProgress() { return state; }

export function setName(name) {
  state.name = String(name || '').trim().slice(0, 14);
  save();
}

export function setSetting(key, value) {
  state.settings[key] = value;
  save();
}

export function setTutorialDone(done = true) {
  state.tutorialDone = done;
  save();
}

// ───────────── XP & levels ─────────────
export function xpForLevel(level) {
  return 100 + (level - 1) * 60;
}

/** Skins given as level rewards */
const LEVEL_SKINS = {
  2: 'body_red', 3: 'eyes_happy', 4: 'pattern_dots', 5: 'body_green',
  6: 'trail_dashed', 8: 'eyes_angry', 10: 'pattern_stripes', 12: 'body_orange',
  15: 'death_explode', 20: 'trail_glow',
};

/**
 * Add XP. Returns the list of level-ups: [{ level, coins, skin }]
 */
export function addXP(amount) {
  const ups = [];
  state.xp += Math.max(0, Math.round(amount));
  while (state.xp >= xpForLevel(state.level)) {
    state.xp -= xpForLevel(state.level);
    state.level++;
    const coins = 50 * state.level;
    SkinManager.addCoins(coins);
    let skin = LEVEL_SKINS[state.level] || null;
    if (skin && SkinManager.isUnlocked(skin)) skin = null;
    if (skin) SkinManager.unlockSkin(skin);
    ups.push({ level: state.level, coins, skin: skin ? SkinManager.getSkin(skin) : null });
  }
  save();
  return ups;
}

/** XP earned from one game */
export function xpForGame(g) {
  return Math.round(g.areaGained / 4 + g.kills * 25 + (g.won ? 100 : 0) + g.powerups * 5 + Math.min(g.time, 300) / 6);
}

// ───────────── Achievements ─────────────
export const ACHIEVEMENTS = [
  { id: 'first_capture', icon: '🏁', reward: 50,  test: (g) => g.captures >= 1 },
  { id: 'first_kill',    icon: '⚔️', reward: 75,  test: (g) => g.kills >= 1 },
  { id: 'kills_5',       icon: '💀', reward: 200, test: (g) => g.kills >= 5 },
  { id: 'streak_3',      icon: '🔥', reward: 200, test: (g) => g.bestStreak >= 3 },
  { id: 'area_10',       icon: '🗺️', reward: 100, test: (g) => g.bestPercent >= 10 },
  { id: 'area_25',       icon: '🏰', reward: 250, test: (g) => g.bestPercent >= 25 },
  { id: 'first_win',     icon: '🏆', reward: 300, test: (g) => g.won },
  { id: 'fast_win',      icon: '⚡', reward: 400, test: (g) => g.won && g.time < 120 },
  { id: 'timed_win',     icon: '⏱️', reward: 250, test: (g) => g.won && g.mode === 'timed' },
  { id: 'survival_win',  icon: '🛡️', reward: 300, test: (g) => g.won && g.mode === 'survival' },
  { id: 'hard_win',      icon: '🧠', reward: 500, test: (g) => g.won && g.difficulty === 'hard' },
  { id: 'powerups_20',   icon: '✨', reward: 150, test: (g, t) => t.powerups >= 20 },
  { id: 'games_10',      icon: '🎮', reward: 150, test: (g, t, s) => s.totalGames >= 10 },
  { id: 'kills_50',      icon: '☠️', reward: 400, test: (g, t, s) => s.totalKills >= 50 },
  { id: 'level_5',       icon: '⭐', reward: 200, test: (g, t, s, lvl) => lvl >= 5 },
  { id: 'level_10',      icon: '🌟', reward: 500, test: (g, t, s, lvl) => lvl >= 10 },
];

// names come from the translations: ach.<id> and ach.<id>.desc
for (const a of ACHIEVEMENTS) {
  Object.defineProperty(a, 'name', { get: () => t(`ach.${a.id}`) });
  Object.defineProperty(a, 'desc', { get: () => t(`ach.${a.id}.desc`) });
}

export function isAchieved(id) { return !!state.achievements[id]; }

/** Check achievements; returns those unlocked now (coins already granted). */
export function checkAchievements(game) {
  const stats = SkinManager.getStats();
  const fresh = [];
  for (const a of ACHIEVEMENTS) {
    if (state.achievements[a.id]) continue;
    if (a.test(game, state.totals, stats, state.level)) {
      state.achievements[a.id] = new Date().toISOString();
      SkinManager.addCoins(a.reward);
      fresh.push(a);
    }
  }
  if (fresh.length) save();
  return fresh;
}

export function addTotals({ powerups = 0, captures = 0 }) {
  state.totals.powerups += powerups;
  state.totals.captures += captures;
  save();
}

export function recordBest(percent, kills) {
  let improved = false;
  if (percent > state.best.percent) { state.best.percent = percent; improved = true; }
  if (kills > state.best.kills) { state.best.kills = kills; improved = true; }
  if (improved) save();
  return improved;
}

// ───────────── Daily reward ─────────────
function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function yesterdayKey() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return dayKey(d);
}

const DAILY_AMOUNTS = [50, 75, 100, 150, 200, 250, 400];

export function canClaimDaily() {
  return state.daily.last !== dayKey();
}

/** Next reward amount and the day number in the streak (1..7) */
export function nextDailyReward() {
  const streak = state.daily.last === yesterdayKey() ? state.daily.streak : 0;
  const day = (streak % DAILY_AMOUNTS.length) + 1;
  return { day, amount: DAILY_AMOUNTS[day - 1] };
}

export function claimDaily() {
  if (!canClaimDaily()) return null;
  const { day, amount } = nextDailyReward();
  state.daily = { last: dayKey(), streak: day };
  SkinManager.addCoins(amount);
  save();
  return { day, amount };
}

// ───────────── Daily challenge ─────────────
const CHALLENGES = [
  { id: 'kills3',    test: (g) => g.kills >= 3 },
  { id: 'area15',    test: (g) => g.bestPercent >= 15 },
  { id: 'power5',    test: (g) => g.powerups >= 5 },
  { id: 'survive90', test: (g) => g.time >= 90 },
  { id: 'capture8',  test: (g) => g.captures >= 8 },
  { id: 'timed10',   test: (g) => g.mode === 'timed' && g.bestPercent >= 10 },
  { id: 'circle12',  test: (g) => g.map === 'circle' && g.bestPercent >= 12 },
  { id: 'streak2',   test: (g) => g.bestStreak >= 2 },
];

for (const c of CHALLENGES) Object.defineProperty(c, 'text', { get: () => t(`ch.${c.id}`), enumerable: true });

export const CHALLENGE_REWARD = { coins: 150, xp: 120 };

export function getDailyChallenge() {
  const key = dayKey();
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const ch = CHALLENGES[h % CHALLENGES.length];
  const done = state.challenge.date === key && state.challenge.done;
  return { id: ch.id, text: ch.text, test: ch.test, done };
}

/** Returns true if the challenge got completed by this game */
export function checkChallenge(game) {
  const ch = getDailyChallenge();
  if (ch.done || !ch.test(game)) return false;
  state.challenge = { date: dayKey(), done: true };
  SkinManager.addCoins(CHALLENGE_REWARD.coins);
  save();
  return true;
}
