/**
 * @file skins.js
 * @description نظام الجلود (Skins) - شراء، تجهيز، معاينة، عملة
 */

// Load skins data via fetch (served from public/data/skins.json)
let skinsData = null;

/** Promise for data loading */
let skinsDataPromise = null;

/** Fallback skins data for file:// protocol or fetch failures */
const FALLBACK_SKINS_DATA = {
  version: 1,
  currency: "coins",
  startingCoins: 500,
  categories: ["body", "pattern", "eyes", "trail", "death"],
  skins: [
    { id: "body_default", category: "body", name: "افتراضي", nameEn: "Default", description: "المظهر الأساسي", price: 0, unlocked: true, data: { color: "#3B82F6", glow: false } },
    { id: "body_red", category: "body", name: "أحمر ناري", nameEn: "Fire Red", description: "لون أحمر قوي", price: 100, unlocked: false, data: { color: "#EF4444", glow: false } },
    { id: "body_green", category: "body", name: "أخضر طبيعي", nameEn: "Nature Green", description: "أخضر هادئ", price: 100, unlocked: false, data: { color: "#22C55E", glow: false } },
    { id: "body_gold", category: "body", name: "ذهبي ملكي", nameEn: "Royal Gold", description: "ذهبي لامع مع توهج", price: 500, unlocked: false, data: { color: "#F59E0B", glow: true, glowColor: "#FBBF24" } },
    { id: "body_purple", category: "body", name: "بنفسجي غامض", nameEn: "Mystic Purple", description: "بنفسجي مع توهج سحري", price: 500, unlocked: false, data: { color: "#8B5CF6", glow: true, glowColor: "#A78BFA" } },
    { id: "body_pink", category: "body", name: "وردي وردي", nameEn: "Hot Pink", description: "وردي زاهي مع توهج", price: 500, unlocked: false, data: { color: "#EC4899", glow: true, glowColor: "#F472B6" } },
    { id: "body_cyan", category: "body", name: "سيان تقني", nameEn: "Tech Cyan", description: "سيان مستقبلي", price: 500, unlocked: false, data: { color: "#06B6D4", glow: true, glowColor: "#22D3EE" } },
    { id: "body_orange", category: "body", name: "برتقالي شروق", nameEn: "Sunrise Orange", description: "برتقالي دافئ", price: 300, unlocked: false, data: { color: "#F97316", glow: false } },
    { id: "body_rainbow", category: "body", name: "قوس قزح", nameEn: "Rainbow", description: "يتغير لونه باستمرار - أسطوري", price: 2000, unlocked: false, legendary: true, data: { color: "#3B82F6", rainbow: true, glow: true } },
    { id: "pattern_none", category: "pattern", name: "بدون نمط", nameEn: "No Pattern", description: "لون صافي", price: 0, unlocked: true, data: { type: "none" } },
    { id: "pattern_stripes", category: "pattern", name: "خطوط", nameEn: "Stripes", description: "خطوط مائلة على الجسم", price: 150, unlocked: false, data: { type: "stripes", color: "#ffffff33", angle: 0.7853981633974483, spacing: 6, width: 2 } },
    { id: "pattern_dots", category: "pattern", name: "نقاط", nameEn: "Polka Dots", description: "نقاط منتظمة", price: 150, unlocked: false, data: { type: "dots", color: "#ffffff44", spacing: 8, radius: 2 } },
    { id: "pattern_hex", category: "pattern", name: "سداسي", nameEn: "Hexagon", description: "نمط خلايا نحل", price: 250, unlocked: false, data: { type: "hex", color: "#ffffff33", size: 6 } },
    { id: "pattern_pulse", category: "pattern", name: "نبض", nameEn: "Pulse", description: "تأثير نبض متحرك", price: 400, unlocked: false, data: { type: "pulse", color: "#ffffff55", speed: 3 } },
    { id: "eyes_default", category: "eyes", name: "عادية", nameEn: "Normal", description: "عينين بسيطتين", price: 0, unlocked: true, data: { type: "default", color: "#fff", size: 0.25 } },
    { id: "eyes_angry", category: "eyes", name: "غاضبة", nameEn: "Angry", description: "عينين غاضبتين", price: 100, unlocked: false, data: { type: "angry", color: "#fff", browColor: "#000", size: 0.25 } },
    { id: "eyes_happy", category: "eyes", name: "سعيدة", nameEn: "Happy", description: "عينين مغلقتين بفرح", price: 100, unlocked: false, data: { type: "happy", color: "#fff", size: 0.25 } },
    { id: "eyes_cool", category: "eyes", name: "نظارة شمس", nameEn: "Cool Shades", description: "نظارة سوداء أنيقة", price: 300, unlocked: false, data: { type: "shades", frameColor: "#111", lensColor: "#0008", size: 0.35 } },
    { id: "eyes_heart", category: "eyes", name: "قلوب", nameEn: "Heart Eyes", description: "عينين على شكل قلب", price: 200, unlocked: false, data: { type: "heart", color: "#EC4899", size: 0.25 } },
    { id: "eyes_star", category: "eyes", name: "نجوم", nameEn: "Star Eyes", description: "عينين على شكل نجمة", price: 200, unlocked: false, data: { type: "star", color: "#F59E0B", size: 0.25 } },
    { id: "eyes_glow", category: "eyes", name: "متوهجة", nameEn: "Glowing", description: "عينين تتوهجان في الظلام", price: 400, unlocked: false, data: { type: "glow", color: "#00FFFF", glowColor: "#00FFFF", size: 0.3, pulse: true } },
    { id: "trail_default", category: "trail", name: "افتراضي", nameEn: "Default Trail", description: "مسار عادي", price: 0, unlocked: true, data: { type: "line", width: 3, style: "solid" } },
    { id: "trail_dashed", category: "trail", name: "متقطع", nameEn: "Dashed", description: "خط متقطع", price: 100, unlocked: false, data: { type: "line", width: 3, style: "dashed", dash: [8, 4] } },
    { id: "trail_glow", category: "trail", name: "متوهج", nameEn: "Glow Trail", description: "مسار مع توهج", price: 300, unlocked: false, data: { type: "glow", width: 4, blur: 8, style: "solid" } },
    { id: "trail_particles", category: "trail", name: "جسيمات", nameEn: "Particles", description: "مسار من الجسيمات", price: 500, unlocked: false, data: { type: "particles", count: 3, size: 2, life: 0.5 } },
    { id: "trail_rainbow", category: "trail", name: "مسار قزحي", nameEn: "Rainbow Trail", description: "مسار يتغير لونه - أسطوري", price: 2000, unlocked: false, legendary: true, data: { type: "rainbow", width: 4, style: "solid" } },
    { id: "death_default", category: "death", name: "اختفاء", nameEn: "Fade", description: "يتلاشى ببساطة", price: 0, unlocked: true, data: { type: "fade", duration: 0.5 } },
    { id: "death_explode", category: "death", name: "انفجار", nameEn: "Explode", description: "ينفجر إلى جسيمات", price: 200, unlocked: false, data: { type: "explode", particles: 12, duration: 0.8 } },
    { id: "death_shatter", category: "death", name: "تحطم", nameEn: "Shatter", description: "يتحطم لقطع زجاجية", price: 300, unlocked: false, data: { type: "shatter", shards: 8, duration: 1.0 } },
    { id: "death_ghost", category: "death", name: "شبح", nameEn: "Ghost", description: "يخرج شبح صغير", price: 400, unlocked: false, data: { type: "ghost", duration: 1.2 } }
  ],
  bundles: [
    { id: "bundle_starter", name: "حزمة المبتدئ", nameEn: "Starter Pack", description: "3 أشكال أساسية بسعر مخفض", price: 250, skins: ["body_red", "body_green", "body_orange"], discount: 0.3 },
    { id: "bundle_royal", name: "حزمة ملكية", nameEn: "Royal Pack", description: "جميع الأشكال المتوهجة", price: 1200, skins: ["body_gold", "body_purple", "body_pink", "body_cyan", "eyes_glow", "trail_glow"], discount: 0.4 },
    { id: "bundle_legendary", name: "حزمة أسطورية", nameEn: "Legendary Pack", description: "قوس قزح للجسم والمسار", price: 3000, skins: ["body_rainbow", "trail_rainbow"], discount: 0.25 }
  ],
  unlockConditions: {
    "body_gold": { type: "area", value: 5000 },
    "body_purple": { type: "kills", value: 50 },
    "body_pink": { type: "games", value: 20 },
    "body_cyan": { type: "time", value: 3600 },
    "body_rainbow": { type: "win", value: 10 },
    "eyes_cool": { type: "kills", value: 30 },
    "eyes_glow": { type: "area", value: 10000 },
    "trail_glow": { type: "games", value: 50 },
    "trail_particles": { type: "kills", value: 100 },
    "trail_rainbow": { type: "win", value: 25 },
    "death_ghost": { type: "deaths", value: 50 }
  }
};

async function loadSkinsData() {
  if (skinsData) return skinsData;
  if (!skinsDataPromise) {
    skinsDataPromise = fetch('/data/skins.json')
      .then(res => res.json())
      .catch(() => {
        console.warn('Failed to load skins.json, using fallback data');
        return FALLBACK_SKINS_DATA;
      });
  }
  skinsData = await skinsDataPromise;
  return skinsData;
}

/** مخزن البيانات المحلي */
const STORAGE_KEY = 'king_territory_skins';

/** العملة الافتراضية */
let coins = 500; // default, will be overridden by loaded data

/** الجلود المجهزة حالياً */
const equipped = {
  body: 'body_default',
  pattern: 'pattern_none',
  eyes: 'eyes_default',
  trail: 'trail_default',
  death: 'death_default'
};

/** حالة فتح الجلود */
const unlocked = new Set();

/** إحصائيات اللاعب لفتح الجلود */
const stats = {
  totalArea: 0,
  totalKills: 0,
  totalGames: 0,
  totalWins: 0,
  totalTime: 0,
  totalDeaths: 0
};

/** مستمعو التغيير */
const listeners = new Set();

/** هل تم التهيئة */
let initialized = false;

/**
 * تهيئة النظام - يجب استدعاؤها قبل الاستخدام
 */
export async function initSkins() {
  if (initialized) return;
  
  await loadSkinsData();
  
  // تعيين العملة الافتراضية من البيانات
  if (skinsData.startingCoins !== undefined) {
    coins = skinsData.startingCoins;
  }
  
  loadFromStorage();
  initialized = true;
}

/**
 * تهيئة من التخزين المحلي
 */
function loadFromStorage() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const data = JSON.parse(stored);
      if (data.coins !== undefined) coins = data.coins;
      if (data.equipped) Object.assign(equipped, data.equipped);
      if (data.unlocked) {
        unlocked.clear();
        data.unlocked.forEach(id => unlocked.add(id));
      }
      if (data.stats) Object.assign(stats, data.stats);
    }
  } catch (e) {
    console.warn('Failed to load skins data:', e);
  }
  
  // ضمان فتح الجلود الافتراضية
  if (skinsData?.skins) {
    skinsData.skins.filter(s => s.unlocked).forEach(s => unlocked.add(s.id));
  }
}

/**
 * حفظ في التخزين المحلي
 */
function saveToStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      coins,
      equipped: { ...equipped },
      unlocked: [...unlocked],
      stats
    }));
  } catch (e) {
    console.warn('Failed to save skins data:', e);
  }
}

/**
 * إعلام المستمعين بالتغيير
 */
function notify() {
  listeners.forEach(cb => cb());
}

/**
 * الحصول على جلد بالمعرف
 * @param {string} id
 * @returns {Object|null}
 */
function getSkin(id) {
  if (!skinsData?.skins) return null;
  return skinsData.skins.find(s => s.id === id) || null;
}

/**
 * الحصول على جميع جلود فئة معينة
 * @param {string} category
 * @returns {Array}
 */
function getSkinsByCategory(category) {
  if (!skinsData?.skins) return [];
  return skinsData.skins.filter(s => s.category === category);
}

/**
 * التحقق من فتح جلد
 * @param {string} id
 * @returns {boolean}
 */
function isUnlocked(id) {
  return unlocked.has(id);
}

/**
 * فتح جلد
 * @param {string} id
 * @returns {boolean} نجاح
 */
function unlockSkin(id) {
  const skin = getSkin(id);
  if (!skin) return false;
  
  unlocked.add(id);
  saveToStorage();
  notify();
  return true;
}

/**
 * شراء جلد
 * @param {string} id
 * @returns {boolean} نجاح
 */
function buySkin(id) {
  const skin = getSkin(id);
  if (!skin) return false;
  if (unlocked.has(id)) return false;
  if (coins < skin.price) return false;
  
  coins -= skin.price;
  unlocked.add(id);
  
  // تجهيز تلقائي إذا كان أول جلد في الفئة
  const currentEquipped = equipped[skin.category];
  const currentSkin = getSkin(currentEquipped);
  if (!currentSkin || currentSkin.price === 0) {
    equipSkin(id);
  }
  
  saveToStorage();
  notify();
  return true;
}

/**
 * شراء حزمة
 * @param {string} bundleId
 * @returns {boolean} نجاح
 */
function buyBundle(bundleId) {
  if (!skinsData?.bundles) return false;
  
  const bundle = skinsData.bundles.find(b => b.id === bundleId);
  if (!bundle) return false;
  
  // حساب السعر بعد الخصم
  const totalPrice = bundle.skins.reduce((sum, skinId) => {
    const skin = getSkin(skinId);
    return sum + (skin ? skin.price : 0);
  }, 0);
  const discountedPrice = Math.floor(totalPrice * (1 - bundle.discount));
  
  if (coins < discountedPrice) return false;
  
  coins -= discountedPrice;
  bundle.skins.forEach(id => unlocked.add(id));
  
  saveToStorage();
  notify();
  return true;
}

/**
 * تجهيز جلد
 * @param {string} id
 * @returns {boolean} نجاح
 */
function equipSkin(id) {
  const skin = getSkin(id);
  if (!skin) return false;
  if (!unlocked.has(id)) return false;
  
  equipped[skin.category] = id;
  saveToStorage();
  notify();
  return true;
}

/**
 * الحصول على الجلد المجهز لفئة
 * @param {string} category
 * @returns {Object}
 */
function getEquipped(category) {
  const id = equipped[category];
  return getSkin(id) || getSkin(`${category}_default`);
}

/**
 * الحصول على بيانات الجلد المجهز مدمجة
 * @returns {Object} بيانات للرسم
 */
function getEquippedSkinData() {
  // Default fallback data
  const fallbackBody = { color: '#3B82F6', glow: false };
  const fallbackPattern = { type: 'none' };
  const fallbackEyes = { type: 'default', color: '#fff', size: 0.25 };
  const fallbackTrail = { type: 'line', width: 3, style: 'solid' };
  const fallbackDeath = { type: 'fade', duration: 0.5 };
  
  if (!skinsData?.skins) {
    return {
      body: fallbackBody,
      pattern: fallbackPattern,
      eyes: fallbackEyes,
      trail: fallbackTrail,
      death: fallbackDeath,
      ids: { body: 'body_default', pattern: 'pattern_none', eyes: 'eyes_default', trail: 'trail_default', death: 'death_default' }
    };
  }
  
  const body = getEquipped('body');
  const pattern = getEquipped('pattern');
  const eyes = getEquipped('eyes');
  const trail = getEquipped('trail');
  const death = getEquipped('death');
  
  return {
    body: body?.data || fallbackBody,
    pattern: pattern?.data || fallbackPattern,
    eyes: eyes?.data || fallbackEyes,
    trail: trail?.data || fallbackTrail,
    death: death?.data || fallbackDeath,
    // معرفات للمراجع
    ids: { 
      body: body?.id || 'body_default', 
      pattern: pattern?.id || 'pattern_none', 
      eyes: eyes?.id || 'eyes_default', 
      trail: trail?.id || 'trail_default', 
      death: death?.id || 'death_default' 
    }
  };
}

/**
 * إضافة عملات
 * @param {number} amount
 */
function addCoins(amount) {
  coins += Math.floor(amount);
  saveToStorage();
  notify();
}

/**
 * إنفاق عملات
 * @param {number} amount
 * @returns {boolean} نجاح
 */
function spendCoins(amount) {
  if (coins < amount) return false;
  coins -= amount;
  saveToStorage();
  notify();
  return true;
}

/**
 * الحصول على رصيد العملات
 * @returns {number}
 */
function getCoins() {
  return coins;
}

/**
 * تحديث الإحصائيات (يُستدعى عند نهاية اللعبة)
 * @param {Object} gameStats
 */
function updateStats(gameStats) {
  if (gameStats.area) stats.totalArea += gameStats.area;
  if (gameStats.kills) stats.totalKills += gameStats.kills;
  if (gameStats.games) stats.totalGames += gameStats.games;
  if (gameStats.wins) stats.totalWins += gameStats.wins;
  if (gameStats.time) stats.totalTime += gameStats.time;
  if (gameStats.deaths) stats.totalDeaths += gameStats.deaths;
  
  // فحص شروط الفتح
  checkUnlockConditions();
  
  saveToStorage();
  notify();
}

/**
 * فحص شروط الفتح التلقائي
 */
function checkUnlockConditions() {
  if (!skinsData?.unlockConditions) return;
  
  for (const [skinId, condition] of Object.entries(skinsData.unlockConditions)) {
    if (unlocked.has(skinId)) continue;
    
    let met = false;
    switch (condition.type) {
      case 'area':
        met = stats.totalArea >= condition.value;
        break;
      case 'kills':
        met = stats.totalKills >= condition.value;
        break;
      case 'games':
        met = stats.totalGames >= condition.value;
        break;
      case 'wins':
        met = stats.totalWins >= condition.value;
        break;
      case 'time':
        met = stats.totalTime >= condition.value;
        break;
      case 'deaths':
        met = stats.totalDeaths >= condition.value;
        break;
    }
    
    if (met) {
      unlockSkin(skinId);
      // إشعار بصري يمكن إضافته هنا
    }
  }
}

/**
 * الحصول على الإحصائيات
 * @returns {Object}
 */
function getStats() {
  return { ...stats };
}

/**
 * الاشتراك في تغييرات الجلود
 * @param {Function} callback
 * @returns {Function} دالة إلغاء الاشتراك
 */
function subscribe(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/**
 * الحصول على بيانات الحزم
 * @returns {Array}
 */
function getBundles() {
  if (!skinsData?.bundles) return [];
  
  return skinsData.bundles.map(bundle => {
    const skins = bundle.skins.map(id => getSkin(id)).filter(Boolean);
    const totalOriginal = skins.reduce((sum, s) => sum + s.price, 0);
    return {
      ...bundle,
      skins,
      totalOriginal,
      discountedPrice: Math.floor(totalOriginal * (1 - bundle.discount)),
      ownedCount: bundle.skins.filter(id => unlocked.has(id)).length
    };
  });
}

/**
 * إعادة تعيين كل شيء (للاختبار)
 */
function resetAll() {
  if (!skinsData?.startingCoins) {
    coins = 500;
  } else {
    coins = skinsData.startingCoins;
  }
  Object.assign(equipped, {
    body: 'body_default',
    pattern: 'pattern_none',
    eyes: 'eyes_default',
    trail: 'trail_default',
    death: 'death_default'
  });
  unlocked.clear();
  if (skinsData?.skins) {
    skinsData.skins.filter(s => s.unlocked).forEach(s => unlocked.add(s.id));
  }
  Object.assign(stats, {
    totalArea: 0,
    totalKills: 0,
    totalGames: 0,
    totalWins: 0,
    totalTime: 0,
    totalDeaths: 0
  });
  saveToStorage();
  notify();
}

/**
 * فئة مدير الجلود (للاستخدام كـ ES Module)
 */
export class SkinManager {
  static async init() { await initSkins(); }
  static getSkin(id) { return getSkin(id); }
  static getSkinsByCategory(category) { return getSkinsByCategory(category); }
  static isUnlocked(id) { return isUnlocked(id); }
  static unlockSkin(id) { return unlockSkin(id); }
  static buySkin(id) { return buySkin(id); }
  static buyBundle(id) { return buyBundle(id); }
  static equipSkin(id) { return equipSkin(id); }
  static getEquipped(category) { return getEquipped(category); }
  static getEquippedSkinData() { return getEquippedSkinData(); }
  static addCoins(amount) { addCoins(amount); }
  static spendCoins(amount) { return spendCoins(amount); }
  static getCoins() { return getCoins(); }
  static updateStats(gameStats) { updateStats(gameStats); }
  static getStats() { return getStats(); }
  static subscribe(callback) { return subscribe(callback); }
  static getBundles() { return getBundles(); }
  static resetAll() { resetAll(); }
}

// دوال مساعدة للتصدير المباشر (initSkins مفصولة أعلاه)
export {
  getSkin,
  getSkinsByCategory,
  isUnlocked,
  unlockSkin,
  buySkin,
  buyBundle,
  equipSkin,
  getEquipped,
  getEquippedSkinData,
  addCoins,
  spendCoins,
  getCoins,
  updateStats,
  getStats,
  subscribe,
  getBundles,
  resetAll
};