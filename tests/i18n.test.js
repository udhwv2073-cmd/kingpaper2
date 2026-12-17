import { STRINGS } from '../src/i18n/strings.js';
import { LANGS, t, setLang, getLang } from '../src/i18n/index.js';

const N = Object.keys(LANGS).length;
const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');

describe('Translations', () => {
  test('every text exists in every language', () => {
    const missing = Object.entries(STRINGS).filter(([, row]) => row.length !== N || row.some(v => !v)).map(([k]) => k);
    expect(missing).toEqual([]);
  });

  test('placeholders are the same in every language', () => {
    const bad = [];
    for (const [k, row] of Object.entries(STRINGS)) {
      const ref = vars(row[1]);
      row.forEach((v, i) => { if (vars(v) !== ref) bad.push(`${k} [${Object.keys(LANGS)[i]}]`); });
    }
    expect(bad).toEqual([]);
  });

  test('bot name lists have the same length', () => {
    const lens = STRINGS.botNames.map(s => s.split(',').length);
    expect(new Set(lens).size).toBe(1);
  });

  test('t() fills placeholders and switches language', () => {
    setLang('en');
    expect(getLang()).toBe('en');
    expect(t('play.levelN', { n: 5 })).toBe('Level 5');
    setLang('ar');
    expect(t('play.levelN', { n: 5 })).toBe('مستوى 5');
    setLang('de');
    expect(t('hud.goal', { p: 50 })).toBe('Ziel 50%');
    expect(t('no.such.key')).toBe('no.such.key');
  });
});
