/**
 * @file i18n/index.js
 * @description نظام اللغات: اكتشاف لغة المتصفح، حفظ اختيار اللاعب، اتجاه الصفحة، وترجمة النصوص.
 */

import { STRINGS } from './strings.js';

export const LANGS = {
  ar: { name: 'العربية', dir: 'rtl' },
  en: { name: 'English', dir: 'ltr' },
  de: { name: 'Deutsch', dir: 'ltr' },
  fr: { name: 'Français', dir: 'ltr' },
  es: { name: 'Español', dir: 'ltr' },
  tr: { name: 'Türkçe', dir: 'ltr' },
};
const ORDER = Object.keys(LANGS); // column order in strings.js
const KEY = 'king_lang';
const listeners = new Set();

function detect() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && LANGS[saved]) return saved;
  } catch { /* storage blocked */ }
  const wanted = (typeof navigator !== 'undefined' && (navigator.languages || [navigator.language])) || [];
  for (const l of wanted) {
    const code = String(l || '').slice(0, 2).toLowerCase();
    if (LANGS[code]) return code;
  }
  return 'en';
}

let lang = detect();

export function getLang() { return lang; }
export function isRTL() { return LANGS[lang].dir === 'rtl'; }

/** Translate a key; {name}-style placeholders are filled from vars. Missing columns fall back to English. */
export function t(key, vars) {
  const row = STRINGS[key];
  if (!row) return key;
  let s = row[ORDER.indexOf(lang)] ?? row[1] ?? row[0];
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
  return s;
}

export function applyDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = LANGS[lang].dir;
  document.title = t('game.title');
}

export function setLang(code) {
  if (!LANGS[code] || code === lang) return;
  lang = code;
  try { localStorage.setItem(KEY, code); } catch { /* storage blocked */ }
  applyDocument();
  for (const cb of listeners) cb(lang);
}

export function onLangChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Skin and bundle names: Arabic from the data file, English names for every other language */
export function skinName(item) {
  if (!item) return '';
  return lang === 'ar' ? item.name : item.nameEn || item.name;
}

export function skinDesc(item) {
  return item && lang === 'ar' ? item.description || '' : '';
}

export function botNames() {
  return t('botNames').split(',');
}
