/**
 * @file BotAI.js
 * @description ذكاء اصطناعي محسن للبوتات مع آلة حالات (State Machine)
 * الحالات: HOME (حماية)، EXPAND (توسع)، ATTACK (هجوم)، RETURN (عودة)
 */

import { CONFIG } from '../core/config.js';
import { world, spawnPlayer, findSpawnPoint } from '../core/rules.js';

/** حالات البوت */
export const BotState = {
  HOME: 'HOME',       // حماية المنطقة، الدوران حول الحدود
  EXPAND: 'EXPAND',   // التوسع نحو المناطق غير مملوكة
  ATTACK: 'ATTACK',   // قطع مسارات الخصوم
  RETURN: 'RETURN'    // العودة للمنطقة عند الخطر
};

/** إعدادات الذكاء الاصطناعي */
const AI_CONFIG = {
  // تردد تحديث القرار (كل كم تيك)
  DECISION_INTERVAL: 30,
  
  // مسافات التحفيز
  DANGER_DISTANCE: 8,      // مسافة الخطر من الخصوم
  HOME_BORDER_RANGE: 4,    // نطاق حدود المنطقة للمنزل
  EXPAND_RANGE: 25,        // مدى البحث عن مناطق للتوسع
  ATTACK_RANGE: 15,        // مدى البحث عن أهداف للهجوم
  
  // أوزان القرارات
  WEIGHTS: {
    HOME: 1.0,
    EXPAND: 1.2,
    ATTACK: 1.5,
    RETURN: 3.0  // أولوية قصوى للسلامة
  },
  
  // سلوك الحركة
  WANDER_JITTER: 0.15,     // عشوائية الحركة
  TURN_SMOOTHNESS: 0.3,    // نعومة التوجيه
  
  // إعادة ظهور
  RESPAWN_DELAY: 3000,     // 3 ثواني
};

/** مستويات الصعوبة */
export const DIFFICULTY = {
  easy:   { DECISION_INTERVAL: 45, WANDER_JITTER: 0.35, TURN_SMOOTHNESS: 0.22, speedMul: 0.82, TRAIL_LONG: 14, LOOKAHEAD: 2.0 },
  normal: { DECISION_INTERVAL: 30, WANDER_JITTER: 0.15, TURN_SMOOTHNESS: 0.3,  speedMul: 0.95, TRAIL_LONG: 20, LOOKAHEAD: 3.0 },
  hard:   { DECISION_INTERVAL: 15, WANDER_JITTER: 0.08, TURN_SMOOTHNESS: 0.45, speedMul: 1.0,  TRAIL_LONG: 28, LOOKAHEAD: 4.0 },
};

/** شخصيات البوتات: أوزان مختلفة للقرارات */
export const PERSONALITY = {
  balanced:   { label: 'متوازن', WEIGHTS: { HOME: 1.0, EXPAND: 1.2, ATTACK: 1.5, RETURN: 3.0 }, trailMul: 1.0, rangeMul: 1.0 },
  coward:     { label: 'جبان',   WEIGHTS: { HOME: 1.6, EXPAND: 1.0, ATTACK: 0.4, RETURN: 4.0 }, trailMul: 0.5, rangeMul: 0.6 },
  aggressive: { label: 'هجومي',  WEIGHTS: { HOME: 0.7, EXPAND: 1.0, ATTACK: 2.6, RETURN: 2.4 }, trailMul: 1.1, rangeMul: 1.4 },
  greedy:     { label: 'طمّاع',  WEIGHTS: { HOME: 0.6, EXPAND: 2.0, ATTACK: 0.9, RETURN: 2.2 }, trailMul: 2.0, rangeMul: 1.5 },
};

export function makeAIConfig(difficulty = 'normal', personality = 'balanced') {
  const d = DIFFICULTY[difficulty] || DIFFICULTY.normal;
  const p = PERSONALITY[personality] || PERSONALITY.balanced;
  return {
    ...AI_CONFIG,
    ...d,
    WEIGHTS: { ...p.WEIGHTS },
    TRAIL_LONG: Math.round(d.TRAIL_LONG * p.trailMul),
    EXPAND_RANGE: Math.round(AI_CONFIG.EXPAND_RANGE * p.rangeMul),
    ATTACK_RANGE: Math.round(AI_CONFIG.ATTACK_RANGE * p.rangeMul),
    personality,
    difficulty,
  };
}

/** هل الخلية خطرة (جدار، عائق، أو خط البوت القديم)؟ */
function isDangerCell(bot, x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  if (xi < 1 || yi < 1 || xi >= CONFIG.MAP_W - 1 || yi >= CONFIG.MAP_H - 1) return true;
  const idx = yi * CONFIG.MAP_W + xi;
  if (world.blocked && world.blocked[idx]) return true;
  if (world.trail[idx] === bot.id) {
    const age = bot.trailCells.length - world.trailOrder[idx];
    if (age > CONFIG.SAFE_TRAIL_TAIL + 1) return true;
  }
  return false;
}

/**
 * فئة ذكاء البوت
 */
export class BotAI {
  /**
   * @param {Player} bot - كائن البوت
   * @param {Map<number, Player>} players - جميع اللاعبين
   */
  constructor(bot, players) {
    this.bot = bot;
    this.players = players;
    this.cfg = makeAIConfig();
    
    // الحالة الحالية
    this.state = BotState.HOME;
    this.previousState = BotState.HOME;
    
    // عدادات
    this.decisionTimer = 0;
    this.stateTimer = 0;
    this.stuckTimer = 0;
    this.lastPosition = { x: bot.x, y: bot.y };
    
    // أهداف
    this.targetCell = null;     // خلية مستهدفة (للتوسع/الهجوم)
    this.targetAngle = bot.angle;
    this.patrolDirection = 1;   // اتجاه الدوران للمنزل (1 أو -1)
    
    // إحصائيات
    this.kills = 0;
    this.deaths = 0;
    this.areaCaptured = 0;
  }

  /**
   * التحديث الرئيسي - يُستدعى كل إطار
   * @param {number} dt - الزمن المنقضي بالثواني
   */
  update(dt) {
    if (!this.bot.alive) {
      this.handleRespawn();
      return;
    }

    this.decisionTimer += dt * CONFIG.TICK_HZ;
    this.stateTimer += dt;
    
    // التحقق من العلق
    this.checkStuck(dt);
    
    // اتخاذ قرار دوري
    if (this.decisionTimer >= this.cfg.DECISION_INTERVAL) {
      this.makeDecision();
      this.decisionTimer = 0;
    }
    
    // خط طويل جداً: عودة فورية
    if (this.state !== BotState.RETURN && this.bot.trailCells.length > this.cfg.TRAIL_LONG * 1.6) {
      this.transitionTo(BotState.RETURN);
    }

    // تنفيذ سلوك الحالة الحالية
    this.executeState(dt);
    
    // تطبيق التوجيه المحسوب
    this.applySteering(dt);
    
    // تحديث آخر موضع
    this.lastPosition.x = this.bot.x;
    this.lastPosition.y = this.bot.y;
  }

  /**
   * التحقق من أن البوت عالق
   * @param {number} dt 
   */
  checkStuck(dt) {
    const dist = Math.hypot(
      this.bot.x - this.lastPosition.x,
      this.bot.y - this.lastPosition.y
    );
    
    if (dist < 0.1 * dt * CONFIG.TICK_HZ) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.0) {
        // عالق - اختيار اتجاه عشوائي جديد
        this.targetAngle = Math.random() * Math.PI * 2;
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }
  }

  /**
   * آلة اتخاذ القرار - اختيار أفضل حالة
   */
  makeDecision() {
    // جمع معلومات البيئة
    const info = this.gatherIntel();
    
    // حساب درجات كل حالة
    const scores = {
      [BotState.HOME]: this.scoreHome(info),
      [BotState.EXPAND]: this.scoreExpand(info),
      [BotState.ATTACK]: this.scoreAttack(info),
      [BotState.RETURN]: this.scoreReturn(info)
    };
    
    // اختيار أعلى درجة
    let bestState = BotState.HOME;
    let bestScore = -Infinity;
    
    for (const [state, score] of Object.entries(scores)) {
      // إضافة وزن الحالة الحالية (للاستقرار)
      const currentBonus = (state === this.state) ? 0.3 : 0;
      const weightedScore = score * this.cfg.WEIGHTS[state] + currentBonus;
      
      if (weightedScore > bestScore) {
        bestScore = weightedScore;
        bestState = state;
      }
    }
    
    // تغيير الحالة إذا لزم
    if (bestState !== this.state) {
      this.transitionTo(bestState);
    }
  }

  /**
   * جمع معلومات البيئة المحيطة
   * @returns {Object} معلومات الاستخبارات
   */
  gatherIntel() {
    const bx = Math.floor(this.bot.x);
    const by = Math.floor(this.bot.y);
    const myId = this.bot.id;
    const myArea = this.bot.area;
    
    let nearestEnemyDist = Infinity;
    let nearestEnemy = null;
    let enemyTrailNearby = false;
    let unownedNearby = 0;
    let myBorderCells = 0;
    let myTrailCells = 0;
    let enemyCount = 0;
    let totalEnemyArea = 0;
    
    const playersArray = [...this.players.values()].filter(p => p.alive && p.id !== myId);
    enemyCount = playersArray.length;
    
    for (const enemy of playersArray) {
      totalEnemyArea += enemy.area;
      
      const dist = Math.hypot(enemy.x - this.bot.x, enemy.y - this.bot.y);
      if (dist < nearestEnemyDist) {
        nearestEnemyDist = dist;
        nearestEnemy = enemy;
      }
      
      // التحقق من مسار العدو قريباً
      if (dist < this.cfg.ATTACK_RANGE && enemy.trailCells.length > 0) {
        enemyTrailNearby = true;
      }
    }
    
    // فحص المنطقة المحيطة (مربع 2*EXPAND_RANGE)
    const range = this.cfg.EXPAND_RANGE;
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const x = bx + dx;
        const y = by + dy;
        if (x < 0 || x >= CONFIG.MAP_W || y < 0 || y >= CONFIG.MAP_H) continue;
        
        const idx = y * CONFIG.MAP_W + x;
        const owner = world.owner[idx];
        const trail = world.trail[idx];
        
        if (owner === 0) {
          unownedNearby++;
        } else if (owner === myId) {
          // التحقق من حدود منطقتي
          const hasUnownedNeighbor = this.hasUnownedNeighbor(x, y);
          if (hasUnownedNeighbor) myBorderCells++;
        }
        
        if (trail === myId) myTrailCells++;
      }
    }
    
    // نسبة منطقتي من الخريطة
    const myAreaPercent = (myArea / (CONFIG.MAP_W * CONFIG.MAP_H)) * 100;
    
    // هل أنا في منطقتي؟
    const myCellIdx = by * CONFIG.MAP_W + bx;
    const inOwnTerritory = world.owner[myCellIdx] === myId;
    
    // هل أنا على مساري؟
    const onOwnTrail = world.trail[myCellIdx] === myId;
    
    return {
      bx, by, myId, myArea, myAreaPercent,
      nearestEnemyDist, nearestEnemy,
      enemyTrailNearby,
      unownedNearby,
      myBorderCells,
      myTrailCells,
      enemyCount,
      totalEnemyArea,
      inOwnTerritory,
      onOwnTrail,
      playersArray
    };
  }

  /**
   * التحقق من وجود جار غير مملوك
   */
  hasUnownedNeighbor(x, y) {
    const dirs = [[1,0], [-1,0], [0,1], [0,-1]];
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < CONFIG.MAP_W && ny >= 0 && ny < CONFIG.MAP_H) {
        if (world.owner[ny * CONFIG.MAP_W + nx] === 0) return true;
      }
    }
    return false;
  }

  /**
   * تقييم حالة HOME - حماية المنطقة
   */
  scoreHome(info) {
    let score = 0;
    
    // إذا عندي منطقة كبيرة، أحميها
    score += Math.min(info.myAreaPercent * 0.1, 2.0);
    
    // إذا أنا على حدود منطقتي
    if (info.myBorderCells > 0) {
      score += Math.min(info.myBorderCells * 0.05, 1.5);
    }
    
    // إذا لا يوجد أعداء قريبين
    if (info.nearestEnemyDist > this.cfg.DANGER_DISTANCE * 2) {
      score += 1.0;
    }
    
    // إذا أنا داخل منطقتي
    if (info.inOwnTerritory) score += 0.5;
    
    return score;
  }

  /**
   * تقييم حالة EXPAND - التوسع
   */
  scoreExpand(info) {
    let score = 0;
    
    // وجود مناطق غير مملوكة قريبة
    if (info.unownedNearby > 0) {
      score += Math.min(info.unownedNearby * 0.01, 2.0);
    }
    
    // إذا منطقتي صغيرة، أولوية للتوسع
    if (info.myAreaPercent < 5) score += 2.0;
    else if (info.myAreaPercent < 15) score += 1.0;
    
    // لا أعداء قريبين جداً
    if (info.nearestEnemyDist > this.cfg.DANGER_DISTANCE) {
      score += 1.0;
    }
    
    // ليس لدي مسار نشط (حر للتوسع)
    if (info.myTrailCells === 0) score += 0.5;
    
    return score;
  }

  /**
   * تقييم حالة ATTACK - الهجوم
   */
  scoreAttack(info) {
    let score = 0;
    
    // وجود مسار عدو قريب
    if (info.enemyTrailNearby) {
      score += 2.5;
    }
    
    // عدو قريب وفي وضع ضعيف (له مسار طويل)
    if (info.nearestEnemy && info.nearestEnemyDist < this.cfg.ATTACK_RANGE) {
      const enemyTrailLength = info.nearestEnemy.trailCells.length;
      if (enemyTrailLength > 10) {
        score += 1.5; // هدف جيد
      }
      if (!info.nearestEnemy.inOwnTerritory && info.nearestEnemyDist < 8) {
        score += 1.0; // عدو خارج منطقته
      }
    }
    
    // أنا قوي (لدي منطقة جيدة)
    if (info.myAreaPercent > 10) score += 0.5;
    
    return score;
  }

  /**
   * تقييم حالة RETURN - العودة للسلامة
   */
  scoreReturn(info) {
    let score = 0;
    
    // لدي مسار نشط وأنا خارج منطقتي = خطر
    if (info.myTrailCells > 0 && !info.inOwnTerritory) {
      score += 3.0;
      
      // المسار طويل = خطر أكبر
      if (info.myTrailCells > this.cfg.TRAIL_LONG) score += 2.0;
    }
    
    // عدو قريب جداً وأنا أملك مسار
    if (info.nearestEnemyDist < this.cfg.DANGER_DISTANCE && info.myTrailCells > 0) {
      score += 4.0;
    }
    
    // أنا على مسار عدو = خطر فوري
    const myIdx = info.by * CONFIG.MAP_W + info.bx;
    if (world.trail[myIdx] !== 0 && world.trail[myIdx] !== info.myId) {
      score += 5.0;
    }
    
    // منطقتي صغيرة = لا أستطيع المخاطرة
    if (info.myAreaPercent < 3 && info.myTrailCells > 0) {
      score += 2.0;
    }
    
    return score;
  }

  /**
   * الانتقال لحالة جديدة
   */
  transitionTo(newState) {
    this.previousState = this.state;
    this.state = newState;
    this.stateTimer = 0;
    
    // إجراءات دخول الحالة
    switch (newState) {
      case BotState.HOME:
        this.initHome();
        break;
      case BotState.EXPAND:
        this.initExpand();
        break;
      case BotState.ATTACK:
        this.initAttack();
        break;
      case BotState.RETURN:
        this.initReturn();
        break;
    }
  }

  /**
   * تهيئة حالة HOME - اختيار اتجاه دورية
   */
  initHome() {
    // اختيار اتجاه عشوائي للدورية (عقارب الساعة أو عكسها)
    this.patrolDirection = Math.random() < 0.5 ? 1 : -1;
    this.targetCell = null;
  }

  /**
   * تهيئة حالة EXPAND - البحث عن خلية مستهدفة
   */
  initExpand() {
    this.findExpandTarget();
  }

  /**
   * البحث عن أفضل خلية للتوسع
   */
  findExpandTarget() {
    const bx = Math.floor(this.bot.x);
    const by = Math.floor(this.bot.y);
    const range = this.cfg.EXPAND_RANGE;
    
    let bestCell = null;
    let bestScore = -1;
    
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const x = bx + dx;
        const y = by + dy;
        if (x < 0 || x >= CONFIG.MAP_W || y < 0 || y >= CONFIG.MAP_H) continue;
        
        const idx = y * CONFIG.MAP_W + x;
        if (world.owner[idx] !== 0) continue; // فقط غير مملوك
        
        // تقييم الخلية
        let score = 0;
        
        // أقرب لحدود منطقتي = أفضل
        const distToMyTerritory = this.distanceToMyTerritory(x, y);
        if (distToMyTerritory > 0) {
          score += 10 / distToMyTerritory;
        }
        
        // بعيد عن الأعداء
        const distToEnemies = this.distanceToNearestEnemy(x, y);
        score += Math.min(distToEnemies * 0.1, 2.0);
        
        // تفضيل الخلايا التي توسع المنطقة (لها جار مملوك لي)
        if (this.hasMyNeighbor(x, y)) score += 3.0;
        
        if (score > bestScore) {
          bestScore = score;
          bestCell = { x, y };
        }
      }
    }
    
    this.targetCell = bestCell;
  }

  /**
   * المسافة لأقرب خلية من منطقتي
   */
  distanceToMyTerritory(x, y) {
    let minDist = Infinity;
    const myId = this.bot.id;
    
    // بحث محدود
    const searchRange = 15;
    for (let dy = -searchRange; dy <= searchRange; dy++) {
      for (let dx = -searchRange; dx <= searchRange; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= CONFIG.MAP_W || ny < 0 || ny >= CONFIG.MAP_H) continue;
        if (world.owner[ny * CONFIG.MAP_W + nx] === myId) {
          const dist = Math.hypot(dx, dy);
          if (dist < minDist) minDist = dist;
        }
      }
    }
    return minDist === Infinity ? 0 : minDist;
  }

  /**
   * المسافة لأقرب عدو
   */
  distanceToNearestEnemy(x, y) {
    let minDist = Infinity;
    for (const p of this.players.values()) {
      if (p.alive && p.id !== this.bot.id) {
        const dist = Math.hypot(p.x - x, p.y - y);
        if (dist < minDist) minDist = dist;
      }
    }
    return minDist === Infinity ? 100 : minDist;
  }

  /**
   * هل لدي جار مملوك لي؟
   */
  hasMyNeighbor(x, y) {
    const dirs = [[1,0], [-1,0], [0,1], [0,-1]];
    const myId = this.bot.id;
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < CONFIG.MAP_W && ny >= 0 && ny < CONFIG.MAP_H) {
        if (world.owner[ny * CONFIG.MAP_W + nx] === myId) return true;
      }
    }
    return false;
  }

  /**
   * تهيئة حالة ATTACK - استهداف عدو
   */
  initAttack() {
    // العثور على أفضل هدف (عدو له مسار طويل وقريب)
    let bestTarget = null;
    let bestScore = -1;
    
    for (const enemy of this.players.values()) {
      if (!enemy.alive || enemy.id === this.bot.id) continue;
      
      const dist = Math.hypot(enemy.x - this.bot.x, enemy.y - this.bot.y);
      if (dist > this.cfg.ATTACK_RANGE) continue;
      
      let score = enemy.trailCells.length * 0.1; // مسار أطول = هدف أفضل
      score += (this.cfg.ATTACK_RANGE - dist) * 0.2; // أقرب = أفضل
      
      // إذا العدو خارج منطقته
      const enemyIdx = Math.floor(enemy.y) * CONFIG.MAP_W + Math.floor(enemy.x);
      if (world.owner[enemyIdx] !== enemy.id) score += 2.0;
      
      if (score > bestScore) {
        bestScore = score;
        bestTarget = enemy;
      }
    }
    
    this.targetCell = bestTarget ? { x: bestTarget.x, y: bestTarget.y, targetId: bestTarget.id } : null;
  }

  /**
   * تهيئة حالة RETURN - حساب مسار العودة
   */
  initReturn() {
    // العثور على أقرب خلية من منطقتي
    const bx = Math.floor(this.bot.x);
    const by = Math.floor(this.bot.y);
    const myId = this.bot.id;
    
    let bestCell = null;
    let bestDist = Infinity;
    
    // بحث في نطاق واسع
    const range = 30;
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const x = bx + dx;
        const y = by + dy;
        if (x < 0 || x >= CONFIG.MAP_W || y < 0 || y >= CONFIG.MAP_H) continue;
        
        if (world.owner[y * CONFIG.MAP_W + x] === myId) {
          const dist = Math.hypot(dx, dy);
          if (dist < bestDist) {
            bestDist = dist;
            bestCell = { x, y };
          }
        }
      }
    }
    
    // إذا لا توجد منطقة (مستحيل عادة)، اتجه للمركز
    this.targetCell = bestCell || { x: CONFIG.MAP_W / 2, y: CONFIG.MAP_H / 2 };
  }

  /**
   * تنفيذ سلوك الحالة الحالية
   * @param {number} dt 
   */
  executeState(dt) {
    switch (this.state) {
      case BotState.HOME:
        this.executeHome(dt);
        break;
      case BotState.EXPAND:
        this.executeExpand(dt);
        break;
      case BotState.ATTACK:
        this.executeAttack(dt);
        break;
      case BotState.RETURN:
        this.executeReturn(dt);
        break;
    }
  }

  /**
   * سلوك HOME - الدوران حول حدود المنطقة
   */
  executeHome(dt) {
    const bx = Math.floor(this.bot.x);
    const by = Math.floor(this.bot.y);
    const myId = this.bot.id;
    
    // البحث عن خلية حدود قريبة
    let borderCell = null;
    const range = this.cfg.HOME_BORDER_RANGE;
    
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const x = bx + dx;
        const y = by + dy;
        if (x < 0 || x >= CONFIG.MAP_W || y < 0 || y >= CONFIG.MAP_H) continue;
        
        if (world.owner[y * CONFIG.MAP_W + x] === myId) {
          // التحقق أنها حدود (لها جار غير مملوك)
          if (this.hasUnownedNeighbor(x, y)) {
            borderCell = { x, y };
            break;
          }
        }
      }
      if (borderCell) break;
    }
    
    if (borderCell) {
      // التحرك نحو خلية الحدود
      const angle = Math.atan2(borderCell.y - this.bot.y, borderCell.x - this.bot.x);
      this.targetAngle = angle;
      
      // عند الوصول، ابدأ الدوران على الحدود
      const dist = Math.hypot(borderCell.x - this.bot.x, borderCell.y - this.bot.y);
      if (dist < 2) {
        this.patrolAlongBorder();
      }
    } else {
      // لا توجد حدود قريبة، توجه للمنطقة الأقرب
      this.targetAngle = Math.atan2(CONFIG.MAP_H / 2 - this.bot.y, CONFIG.MAP_W / 2 - this.bot.x);
    }
    
    // إضافة عشوائية بسيطة
    this.targetAngle += (Math.random() - 0.5) * this.cfg.WANDER_JITTER;
  }

  /**
   * الدوران على الحدود
   */
  patrolAlongBorder() {
    const bx = Math.floor(this.bot.x);
    const by = Math.floor(this.bot.y);
    const myId = this.bot.id;
    
    // البحث عن خلية حدود مجاورة للاستمرار في الدوران
    const dirs = this.patrolDirection === 1 
      ? [[0,-1], [1,0], [0,1], [-1,0]]  // عقارب الساعة
      : [[0,-1], [-1,0], [0,1], [1,0]]; // عكس عقارب الساعة
    
    for (const [dx, dy] of dirs) {
      const x = bx + dx, y = by + dy;
      if (x >= 0 && x < CONFIG.MAP_W && y >= 0 && y < CONFIG.MAP_H) {
        if (world.owner[y * CONFIG.MAP_W + x] === myId && this.hasUnownedNeighbor(x, y)) {
          this.targetAngle = Math.atan2(y - this.bot.y, x - this.bot.x);
          break;
        }
      }
    }
  }

  /**
   * سلوك EXPAND - التوجه للخلية المستهدفة
   */
  executeExpand(dt) {
    if (this.targetCell) {
      const angle = Math.atan2(this.targetCell.y - this.bot.y, this.targetCell.x - this.bot.x);
      this.targetAngle = angle;
      
      // التحقق من الوصول
      const dist = Math.hypot(this.targetCell.x - this.bot.x, this.targetCell.y - this.bot.y);
      if (dist < 1.5) {
        // وصل - ابحث عن هدف جديد
        this.findExpandTarget();
      }
    } else {
      // لا يوجد هدف، ابحث عن واحد
      this.findExpandTarget();
    }
    
    // عشوائية
    this.targetAngle += (Math.random() - 0.5) * this.cfg.WANDER_JITTER;
  }

  /**
   * سلوك ATTACK - ملاحقة الهدف
   */
  executeAttack(dt) {
    if (this.targetCell && this.targetCell.targetId) {
      // تحديث موضع الهدف (هو يتحرك)
      const target = this.players.get(this.targetCell.targetId);
      if (target && target.alive) {
        this.targetCell.x = target.x;
        this.targetCell.y = target.y;
        
        const angle = Math.atan2(target.y - this.bot.y, target.x - this.bot.x);
        this.targetAngle = angle;
        
        // محاولة قطع المسار - التوجه لخلايا مسار العدو
        if (target.trailCells.length > 0) {
          // اختيار خلية مسار قريبة
          const trailIdx = target.trailCells[Math.floor(target.trailCells.length * 0.3)];
          const tx = trailIdx % CONFIG.MAP_W;
          const ty = Math.floor(trailIdx / CONFIG.MAP_W);
          
          const trailAngle = Math.atan2(ty - this.bot.y, tx - this.bot.x);
          const distToTrail = Math.hypot(tx - this.bot.x, ty - this.bot.y);
          
          // إذا قريب من المسار، استهدف قطعة منه
          if (distToTrail < 8) {
            this.targetAngle = trailAngle;
          }
        }
      } else {
        // الهدف مات أو اختفى
        this.targetCell = null;
      }
    } else {
      // لا يوجد هدف، ابحث عن واحد جديد
      this.initAttack();
    }
  }

  /**
   * سلوك RETURN - العودة للمنطقة بأسرع وقت
   */
  executeReturn(dt) {
    if (this.targetCell) {
      const angle = Math.atan2(this.targetCell.y - this.bot.y, this.targetCell.x - this.bot.x);
      this.targetAngle = angle;
      
      // التحقق من الوصول للمنطقة الآمنة
      const myIdx = Math.floor(this.bot.y) * CONFIG.MAP_W + Math.floor(this.bot.x);
      if (world.owner[myIdx] === this.bot.id) {
        // وصلت للمنطقة - تحقق من المسار
        if (this.bot.trailCells.length === 0) {
          // المسار انتهى، آمن الآن
          this.transitionTo(BotState.HOME);
        }
      }
    }
    
    // لا عشوائية في حالة العودة - حركة مباشرة
  }

  /**
   * تطبيق التوجيه المحسوب على البوت
   * @param {number} dt 
   */
  configure(difficulty, personality) {
    this.cfg = makeAIConfig(difficulty, personality);
    this.bot.speedMul = this.cfg.speedMul;
  }

  /** اختيار زاوية آمنة قريبة من المطلوبة (تجنب الجدران والعوائق وخطه القديم) */
  safeAngle(desired) {
    const bot = this.bot;
    const look = this.cfg.LOOKAHEAD || 3;
    const offsets = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2.0, -2.0, 2.7, -2.7, Math.PI];
    for (const off of offsets) {
      const a = desired + off;
      let ok = true;
      for (let d = 1; d <= look; d += 0.75) {
        if (isDangerCell(bot, bot.x + Math.cos(a) * d, bot.y + Math.sin(a) * d)) { ok = false; break; }
      }
      if (ok) return { angle: a, avoided: off !== 0 };
    }
    return { angle: desired, avoided: false };
  }

  applySteering(dt) {
    const safe = this.safeAngle(this.targetAngle);
    if (safe.avoided) {
      // تفادي عاجل: دوران كامل بدون نعومة
      this.targetAngle = safe.angle;
      this.bot.targetAngle = safe.angle;
      return;
    }
    // حساب الفرق في الزاوية
    let diff = this.targetAngle - this.bot.angle;
    
    // تطبيع للحدود [-PI, PI]
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    
    // حد معدل الدوران
    const maxTurn = CONFIG.TURN_RATE * dt;
    const clampedDiff = Math.max(-maxTurn, Math.min(maxTurn, diff));
    
    // نعومة إضافية
    this.bot.targetAngle = this.bot.angle + clampedDiff * this.cfg.TURN_SMOOTHNESS;
  }

  /**
   * التعامل مع إعادة الظهور
   */
  handleRespawn() {
    if (!CONFIG.RESPAWN_BOTS) return;
    
    // منع جدولة متعددة - إذا يوجد timeout نشط، لا تفعل شيئاً
    if (this.respawnTimeout) return;
    
    this.deaths++;
    this.respawnTimeout = setTimeout(() => {
      this.respawn();
      this.respawnTimeout = null;
    }, this.cfg.RESPAWN_DELAY);
  }

  /**
   * إعادة ظهور البوت
   */
  respawn() {
    // موقع حر على الخريطة مع منطقة بداية حقيقية
    const pt = findSpawnPoint();
    spawnPlayer(this.bot, pt.x, pt.y);
    this.bot.angle = Math.random() * Math.PI * 2;
    this.bot.targetAngle = this.bot.angle;
    if (this.onRespawn) this.onRespawn(this.bot);
    this.resetState();
  }

  /** إعادة تعيين حالة الذكاء الاصطناعي فقط (بدون نقل البوت) */
  resetState() {
    this.state = BotState.HOME;
    this.previousState = BotState.HOME;
    this.stateTimer = 0;
    this.decisionTimer = 0;
    this.targetCell = null;
    this.patrolDirection = Math.random() < 0.5 ? 1 : -1;
    this.stuckTimer = 0;
    this.lastPosition = { x: this.bot.x, y: this.bot.y };
  }

  /** إلغاء إعادة الظهور المعلقة (عند إعادة تشغيل اللعبة) */
  cancelRespawn() {
    if (this.respawnTimeout) {
      clearTimeout(this.respawnTimeout);
      this.respawnTimeout = null;
    }
  }

  /**
   * تسجيل قتل
   */
  recordKill() {
    this.kills++;
  }

  /**
   * تسجيل موت
   */
  recordDeath() {
    this.deaths++;
  }

  /**
   * الحصول على معلومات التصحيح
   */
  getDebugInfo() {
    return {
      id: this.bot.id,
      name: this.bot.name,
      state: this.state,
      stateTime: this.stateTimer.toFixed(1),
      position: { x: this.bot.x.toFixed(1), y: this.bot.y.toFixed(1) },
      target: this.targetCell ? { x: this.targetCell.x.toFixed(1), y: this.targetCell.y.toFixed(1) } : null,
      area: this.bot.area,
      kills: this.kills,
      deaths: this.deaths,
      trailLength: this.bot.trailCells.length
    };
  }
}

/**
 * مدير ذكاء اصطناعي لجميع البوتات
 */
export class BotAIManager {
  constructor(players) {
    this.players = players;
    this.bots = new Map(); // botId -> BotAI
  }

  /**
   * تهيئة البوتات
   */
  init() {
    for (const [id, player] of this.players) {
      if (player.isBot) {
        this.bots.set(id, new BotAI(player, this.players));
      }
    }
  }

  /**
   * تحديث جميع البوتات
   * @param {number} dt 
   */
  update(dt) {
    for (const [id, ai] of this.bots) {
      const bot = this.players.get(id);
      if (bot) {
        ai.update(dt);
      }
    }
  }

  /**
   * الحصول على ذكاء بوت محدد
   * @param {number} botId 
   * @returns {BotAI|null}
   */
  getBotAI(botId) {
    return this.bots.get(botId) || null;
  }

  /**
   * الحصول على معلومات تصحيح لجميع البوتات
   */
  getAllDebugInfo() {
    const info = [];
    for (const [id, ai] of this.bots) {
      info.push(ai.getDebugInfo());
    }
    return info;
  }
}