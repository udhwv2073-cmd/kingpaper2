/**
 * @file Sfx.js
 * @description نظام صوتيات Web Audio API - أصوات اصطناعية، صفر ملفات خارجية
 * جميع الأصوات تُولد برمجياً عند الطلب
 */

// ============================================
// إعداد سياق الصوت
// ============================================

/** سياق الصوت الوحيد */
let audioCtx = null;

/** عقدة التحكم في مستوى الصوت الرئيسي */
let masterGain = null;

/** مستوى الموسيقى (0-1) منفصل عن المؤثرات */
let musicVolume = 0.6;

/** حالة الكتم */
let isMuted = false;

/** مستوى الصوت (0-1) */
let masterVolume = 0.7;

/** هل تم تهيئة السياق (يتطلب تفاعل مستخدم) */
let isInitialized = false;

/** مجموعة المصادر النشطة للتنظيف */
const activeSources = new Set();

/**
 * الحصول على سياق الصوت (تهيئة كسولة عند أول تفاعل)
 * @returns {AudioContext}
 */
function getAudioContext() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.connect(audioCtx.destination);
    masterGain.gain.value = masterVolume;
  }
  // استئناف إذا كان معلقاً (سياسة autoplay)
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

/**
 * تهيئة الصوت - يُستدعى عند أول تفاعل مستخدم
 */
export function initAudio() {
  if (isInitialized) return;
  getAudioContext();
  isInitialized = true;
}

/**
 * تعيين مستوى الصوت الرئيسي
 * @param {number} volume - 0 إلى 1
 */
export function setMasterVolume(volume) {
  masterVolume = Math.max(0, Math.min(1, volume));
  if (masterGain) {
    masterGain.gain.value = isMuted ? 0 : masterVolume;
  }
}

/**
 * الحصول على مستوى الصوت
 * @returns {number}
 */
export function getMasterVolume() {
  return masterVolume;
}

/**
 * كتم/إلغاء كتم
 * @param {boolean} muted
 */
export function setMuted(muted) {
  isMuted = muted;
  if (masterGain) {
    masterGain.gain.value = muted ? 0 : masterVolume;
  }
}

/**
 * التحقق من الكتم
 * @returns {boolean}
 */
export function isMutedState() {
  return isMuted;
}

/**
 * تنظيف المصادر المنتهية
 */
function cleanupSources() {
  for (const source of activeSources) {
    if (source.playbackState === source.FINISHED_STATE || 
        (source.buffer && source.playbackState === 3)) {
      activeSources.delete(source);
    }
  }
}

// ============================================
// دوال مساعدة لتوليد الأصوات
// ============================================

/**
 * إنشاء مصدر صوت من دالة توليد
 * @param {Function} generator - دالة تأخذ (ctx, duration) وتعيد AudioBuffer
 * @param {Object} options - خيارات التشغيل
 */
function playGeneratedSound(generator, options = {}) {
  const ctx = getAudioContext();
  const { volume = 1, pitch = 1, loop = false, delay = 0 } = options;
  
  const buffer = generator(ctx, options.duration || 0.5);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = pitch;
  source.loop = loop;
  
  const gain = ctx.createGain();
  gain.gain.value = volume * masterVolume;
  if (isMuted) gain.gain.value = 0;
  
  source.connect(gain);
  gain.connect(masterGain);
  
  const startTime = ctx.currentTime + delay;
  source.start(startTime);
  
  activeSources.add(source);
  source.onended = () => activeSources.delete(source);
  
  return { source, gain, stop: () => source.stop() };
}

/**
 * توليد نغمة بسيطة (موجة جيبية)
 */
function generateTone(ctx, duration, frequency, type = 'sine', envelope = {}) {
  const sampleRate = ctx.sampleRate;
  const length = Math.ceil(sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  
  const attack = envelope.attack || 0.01;
  const decay = envelope.decay || duration * 0.3;
  const sustain = envelope.sustain !== undefined ? envelope.sustain : 0.3;
  const release = envelope.release || 0.1;
  
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const freq = typeof frequency === 'function' ? frequency(t) : frequency;
    
    // موجة
    let wave = 0;
    switch (type) {
      case 'sine':
        wave = Math.sin(2 * Math.PI * freq * t);
        break;
      case 'square':
        wave = Math.sin(2 * Math.PI * freq * t) > 0 ? 1 : -1;
        break;
      case 'sawtooth':
        wave = 2 * (t * freq - Math.floor(0.5 + t * freq));
        break;
      case 'triangle':
        wave = 2 * Math.abs(2 * (t * freq - Math.floor(0.5 + t * freq))) - 1;
        break;
      case 'noise':
        wave = Math.random() * 2 - 1;
        break;
    }
    
    // غلاف ADSR
    let env = 1;
    if (t < attack) {
      env = t / attack;
    } else if (t < attack + decay) {
      env = 1 - (1 - sustain) * ((t - attack) / decay);
    } else if (t < duration - release) {
      env = sustain;
    } else {
      env = sustain * (1 - (t - (duration - release)) / release);
    }
    env = Math.max(0, env);
    
    data[i] = wave * env * 0.3; // تقليل السعة لتجنب التشويه
  }
  
  return buffer;
}

/**
 * توليد ضوضاء ملونة
 */
function generateNoise(ctx, duration, color = 'white', envelope = {}) {
  const sampleRate = ctx.sampleRate;
  const length = Math.ceil(sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  
  // مرشح بسيط للضوضاء الوردية/البنية
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  
  const attack = envelope.attack || 0.005;
  const decay = envelope.decay || duration * 0.5;
  const sustain = envelope.sustain !== undefined ? envelope.sustain : 0.1;
  const release = envelope.release || 0.05;
  
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const white = Math.random() * 2 - 1;
    
    if (color === 'pink') {
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      data[i] *= 0.11;
    } else if (color === 'brown') {
      // براونيان (red noise) - تكامل الضوضاء البيضاء
      b0 = b0 + (white - b0) * 0.1;
      data[i] = b0 * 0.5;
    } else {
      data[i] = white;
    }
    
    // غلاف
    let env = 1;
    if (t < attack) env = t / attack;
    else if (t < attack + decay) env = 1 - (1 - sustain) * ((t - attack) / decay);
    else if (t < duration - release) env = sustain;
    else env = sustain * (1 - (t - (duration - release)) / release);
    
    data[i] *= env * 0.2;
  }
  
  return buffer;
}

// ============================================
// تأثيرات الصوت الخاصة باللعبة
// ============================================

/**
 * صوت الحركة (خطوة خفيفة)
 */
export function playMoveSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.08, 120, 'sine', { 
    attack: 0.005, decay: 0.05, sustain: 0, release: 0.02 
  }), { volume: 0.15, ...options });
}

/**
 * صوت بداية المسار (ترك أثر)
 */
export function playTrailStartSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.15, (t) => 200 + t * 400, 'triangle', { 
    attack: 0.01, decay: 0.1, sustain: 0.2, release: 0.04 
  }), { volume: 0.25, ...options });
}

/**
 * صوت الاستيلاء الناجح (Capture)
 */
export function playCaptureSound(options = {}) {
  // نغمات تصاعدية سريعة
  return playGeneratedSound((ctx) => {
    const buffer = generateTone(ctx, 0.4, (t) => 440 * Math.pow(2, t * 1.5), 'sine', {
      attack: 0.01, decay: 0.15, sustain: 0.3, release: 0.2
    });
    // إضافة هارمونيك ثانية
    const buffer2 = generateTone(ctx, 0.4, (t) => 660 * Math.pow(2, t * 1.5), 'sine', {
      attack: 0.01, decay: 0.15, sustain: 0.2, release: 0.2
    });
    // دمج
    const merged = ctx.createBuffer(1, buffer.length, ctx.sampleRate);
    const data = merged.getChannelData(0);
    const data1 = buffer.getChannelData(0);
    const data2 = buffer2.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (data1[i] + data2[i] * 0.5) * 0.7;
    }
    return merged;
  }, { volume: 0.4, ...options });
}

/**
 * صوت قتل خصم (Kill)
 */
export function playKillSound(options = {}) {
  return playGeneratedSound((ctx) => {
    // صوت انفجار: ضوضاء مع نغمة متناقصة
    const noiseBuf = generateNoise(ctx, 0.5, 'brown', { attack: 0.001, decay: 0.3, sustain: 0, release: 0.2 });
    const toneBuf = generateTone(ctx, 0.5, (t) => 300 * Math.pow(0.3, t * 4), 'sawtooth', { 
      attack: 0.001, decay: 0.4, sustain: 0, release: 0.1 
    });
    
    const merged = ctx.createBuffer(1, noiseBuf.length, ctx.sampleRate);
    const data = merged.getChannelData(0);
    const n = noiseBuf.getChannelData(0);
    const t = toneBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (n[i] * 0.6 + t[i] * 0.4) * 0.8;
    }
    return merged;
  }, { volume: 0.5, ...options });
}

/**
 * صوت موت اللاعب (Death)
 */
export function playDeathSound(options = {}) {
  return playGeneratedSound((ctx) => {
    // نغمة هابطة حزينة مع ضوضاء
    const toneBuf = generateTone(ctx, 0.8, (t) => 220 * Math.pow(0.5, t * 2), 'sine', { 
      attack: 0.02, decay: 0.3, sustain: 0.2, release: 0.3 
    });
    const noiseBuf = generateNoise(ctx, 0.8, 'pink', { attack: 0.01, decay: 0.4, sustain: 0.1, release: 0.3 });
    
    const merged = ctx.createBuffer(1, toneBuf.length, ctx.sampleRate);
    const data = merged.getChannelData(0);
    const t = toneBuf.getChannelData(0);
    const n = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (t[i] * 0.7 + n[i] * 0.3) * 0.6;
    }
    return merged;
  }, { volume: 0.45, ...options });
}

/**
 * صوت إعادة الظهور (Respawn)
 */
export function playRespawnSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.5, (t) => 220 + t * 660, 'sine', { 
    attack: 0.05, decay: 0.2, sustain: 0.4, release: 0.2 
  }), { volume: 0.3, ...options });
}

/**
 * صوت قطع أثر (Trail Cut)
 */
export function playCutSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.12, (t) => 800 - t * 600, 'square', { 
    attack: 0.001, decay: 0.08, sustain: 0, release: 0.03 
  }), { volume: 0.35, ...options });
}

/**
 * صوت تصادم وجهي (Head-on)
 */
export function playHeadOnSound(options = {}) {
  return playGeneratedSound((ctx) => generateNoise(ctx, 0.2, 'pink', { 
    attack: 0.001, decay: 0.15, sustain: 0, release: 0.05 
  }), { volume: 0.4, ...options });
}

/**
 * صوت واجهة: نقر زر
 */
export function playClickSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.06, 800, 'sine', { 
    attack: 0.001, decay: 0.04, sustain: 0, release: 0.01 
  }), { volume: 0.2, ...options });
}

/**
 * صوت واجهة: تحوم (Hover)
 */
export function playHoverSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.04, 1200, 'sine', { 
    attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 
  }), { volume: 0.1, pitch: 1.2, ...options });
}

/**
 * صوت واجهة: شراء/فتح
 */
export function playBuySound(options = {}) {
  return playGeneratedSound((ctx) => {
    // نغمات سعيدة تصاعدية
    const notes = [523, 659, 784, 1047]; // C5, E5, G5, C6
    let combined = null;
    
    notes.forEach((freq, idx) => {
      const buf = generateTone(ctx, 0.35, freq, 'sine', { 
        attack: 0.01, decay: 0.15, sustain: 0.3, release: 0.1 
      });
      if (!combined) combined = buf;
      else {
        const data = combined.getChannelData(0);
        const nd = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          data[i] += nd[i] * 0.5;
        }
      }
    });
    
    // تطبيع
    const data = combined.getChannelData(0);
    let max = 0;
    for (const v of data) max = Math.max(max, Math.abs(v));
    for (let i = 0; i < data.length; i++) data[i] = (data[i] / max) * 0.6;
    
    return combined;
  }, { volume: 0.4, ...options });
}

/**
 * صوت واجهة: خطأ (لا يمكن الشراء)
 */
export function playErrorSound(options = {}) {
  return playGeneratedSound((ctx) => {
    // نغمتين منخفضتين
    const buf1 = generateTone(ctx, 0.15, 200, 'sawtooth', { attack: 0.01, decay: 0.1, sustain: 0, release: 0.04 });
    const buf2 = generateTone(ctx, 0.15, 150, 'sawtooth', { attack: 0.01, decay: 0.1, sustain: 0, release: 0.04 });
    
    const merged = ctx.createBuffer(1, buf1.length + buf2.length, ctx.sampleRate);
    const data = merged.getChannelData(0);
    const d1 = buf1.getChannelData(0);
    const d2 = buf2.getChannelData(0);
    data.set(d1, 0);
    data.set(d2, d1.length);
    return merged;
  }, { volume: 0.3, ...options });
}

/**
 * صوت كسب عملات
 */
export function playCoinSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.2, (t) => 1000 + t * 2000, 'triangle', { 
    attack: 0.005, decay: 0.1, sustain: 0.2, release: 0.08 
  }), { volume: 0.3, ...options });
}

/**
 * موسيقى خلفية بسيطة (حلقة)
 * @returns {Object} كائن تحكم { stop, setVolume }
 */
export function playBackgroundMusic() {
  const ctx = getAudioContext();
  
  // تسلسل نغمات بسيطة متكررة
  const notes = [
    { freq: 220, dur: 0.5 },   // A3
    { freq: 247, dur: 0.5 },   // B3
    { freq: 294, dur: 0.5 },   // D4
    { freq: 330, dur: 0.5 },   // E4
    { freq: 294, dur: 0.5 },   // D4
    { freq: 247, dur: 0.5 },   // B3
    { freq: 220, dur: 0.5 },   // A3
    { freq: 196, dur: 1.0 },   // G3
  ];
  
  let currentSource = null;
  let currentGain = null;
  let noteIndex = 0;
  let isPlaying = true;
  let scheduledTime = ctx.currentTime;
  
  function scheduleNext() {
    if (!isPlaying) return;
    
    const note = notes[noteIndex];
    const buffer = generateTone(ctx, note.dur, note.freq, 'sine', { 
      attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.2 
    });
    
    currentSource = ctx.createBufferSource();
    currentSource.buffer = buffer;
    
    currentGain = ctx.createGain();
    currentGain.gain.value = 0.13 * musicVolume;
    if (isMuted) currentGain.gain.value = 0;
    
    currentSource.connect(currentGain);
    currentGain.connect(masterGain);
    
    currentSource.start(scheduledTime);
    scheduledTime += note.dur * 0.9; // تداخل طفيف
    
    currentSource.onended = () => {
      if (isPlaying) {
        noteIndex = (noteIndex + 1) % notes.length;
        scheduleNext();
      }
    };
  }
  
  scheduleNext();
  
  return {
    stop: () => {
      isPlaying = false;
      if (currentSource) {
        try { currentSource.stop(); } catch (e) {}
      }
    },
    setVolume: (vol) => {
      if (currentGain) {
        currentGain.gain.value = vol * masterVolume * 0.08;
      }
    },
    pause: () => {
      isPlaying = false;
      if (currentSource) {
        try { currentSource.stop(); } catch (e) {}
      }
    },
    resume: () => {
      if (!isPlaying) {
        isPlaying = true;
        scheduledTime = ctx.currentTime;
        scheduleNext();
      }
    }
  };
}

// ============================================
// إدارة الحالة العامة
// ============================================

/**
 * إيقاف جميع الأصوات
 */
export function stopAllSounds() {
  for (const source of activeSources) {
    try { source.stop(); } catch (e) {}
  }
  activeSources.clear();
}

/**
 * تعليق السياق (عند إخفاء التبويب)
 */
export function suspendAudio() {
  if (audioCtx && audioCtx.state === 'running') {
    audioCtx.suspend();
  }
}

/**
 * استئناف السياق (عند إظهار التبويب)
 */
export function resumeAudio() {
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

/**
 * الحصول على حالة السياق
 * @returns {string} 'running' | 'suspended' | 'closed' | 'uninitialized'
 */
export function getAudioState() {
  if (!audioCtx) return 'uninitialized';
  return audioCtx.state;
}

// تهيئة تلقائية عند أول تفاعل
['click', 'keydown', 'touchstart'].forEach(evt => {
  window.addEventListener(evt, initAudio, { once: true, passive: true });
});

// التعامل مع رؤية الصفحة
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendAudio();
  else resumeAudio();
});

// تصدير كل شيء ككائن واحد للاستخدام السهل
/** مزج عدة نغمات متتالية في مخزن واحد */
function sequence(ctx, notes, noteDur, type = 'sine') {
  const len = Math.ceil(ctx.sampleRate * noteDur);
  const out = ctx.createBuffer(1, len * notes.length, ctx.sampleRate);
  const data = out.getChannelData(0);
  notes.forEach((f, i) => {
    const b = generateTone(ctx, noteDur, f, type, { attack: 0.005, decay: noteDur * 0.4, sustain: 0.3, release: noteDur * 0.3 });
    data.set(b.getChannelData(0), i * len);
  });
  return out;
}

/** التقاط قوة خاصة */
export function playPowerUpSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.35, (t) => 300 + t * 2400, 'square', {
    attack: 0.005, decay: 0.2, sustain: 0.25, release: 0.1
  }), { volume: 0.22, ...options });
}

/** نبض قلب عند الخطر */
export function playHeartbeatSound(options = {}) {
  return playGeneratedSound((ctx) => sequence(ctx, [70, 0.0001, 60], 0.09, 'sine'), { volume: 0.9, ...options });
}

/** درع يحمي اللاعب */
export function playShieldSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.5, (t) => 900 - t * 600, 'triangle', {
    attack: 0.005, decay: 0.3, sustain: 0.2, release: 0.15
  }), { volume: 0.35, ...options });
}

/** ارتفاع المستوى */
export function playLevelUpSound(options = {}) {
  return playGeneratedSound((ctx) => sequence(ctx, [523, 659, 784, 1047, 1319], 0.11, 'triangle'), { volume: 0.4, ...options });
}

/** إنجاز جديد */
export function playAchievementSound(options = {}) {
  return playGeneratedSound((ctx) => sequence(ctx, [784, 988, 1175, 1568], 0.12, 'sine'), { volume: 0.4, ...options });
}

/** عدّ تنازلي */
export function playTickSound(options = {}) {
  return playGeneratedSound((ctx) => generateTone(ctx, 0.08, 1200, 'sine', {
    attack: 0.002, decay: 0.05, sustain: 0, release: 0.02
  }), { volume: 0.25, ...options });
}

export function setMusicVolume(v) {
  musicVolume = Math.max(0, Math.min(1, v));
}

export function getMusicVolume() {
  return musicVolume;
}

export const Sfx = {
  init: initAudio,
  setVolume: setMasterVolume,
  setMusicVolume,
  getMusicVolume,
  getVolume: getMasterVolume,
  setMuted,
  isMuted: isMutedState,
  stopAll: stopAllSounds,
  suspend: suspendAudio,
  resume: resumeAudio,
  getState: getAudioState,
  
  // لعبة
  move: playMoveSound,
  trailStart: playTrailStartSound,
  capture: playCaptureSound,
  kill: playKillSound,
  death: playDeathSound,
  respawn: playRespawnSound,
  cut: playCutSound,
  headOn: playHeadOnSound,
  coin: playCoinSound,
  powerUp: playPowerUpSound,
  heartbeat: playHeartbeatSound,
  shield: playShieldSound,
  levelUp: playLevelUpSound,
  achievement: playAchievementSound,
  tick: playTickSound,
  
  // واجهة
  click: playClickSound,
  hover: playHoverSound,
  buy: playBuySound,
  error: playErrorSound,
  
  // موسيقى
  music: playBackgroundMusic,
};

export default Sfx;