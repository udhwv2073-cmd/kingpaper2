/**
 * @file Input.js
 * @description نظام الإدخال الموحد: لوحة مفاتيح + عصا تحكم باللمس (Touch Joystick)
 * يدعم RTL، مناطق آمنة، ومنع التمرير غير المرغوب
 */

import { t } from '../i18n/index.js';
import { CONFIG } from '../core/config.js';

/** @type {HTMLCanvasElement|null} */
let canvas = null;

/** @type {HTMLElement|null} */
let joystickContainer = null;

/** @type {HTMLElement|null} */
let joystickBase = null;

/** @type {HTMLElement|null} */
let joystickStick = null;

/** @type {HTMLElement|null} */
let captureBtn = null;

/** حالة المفاتيح المضبوطة */
const keys = new Set();

/** متجه الاتجاه من عصا التحكم (-1 إلى 1) */
let joyDir = { x: 0, y: 0 };

/** هل اللمس نشط على العصا؟ */
let joyActive = false;

/** معرف اللمس الحالي للعصا */
let joyTouchId = null;

/** نصف قطر العصا بالبكسل */
const JOY_RADIUS = 64;

/** نصف قطر القاعدة بالبكسل */
const BASE_RADIUS = 96;

/** معرف المثيل الوحيد (Singleton) */
let instance = null;

/**
 * فئة إدارة الإدخال
 * @class
 */
export class InputManager {
  constructor() {
    if (instance) return instance;
    instance = this;
    this.init();
  }

  /**
   * تهيئة نظام الإدخال
   */
  init() {
    canvas = document.getElementById('gameCanvas');
    this.setupKeyboard();
    this.setupTouchJoystick();
    this.setupCaptureButton();
    this.preventContextMenu();
  }

  /**
   * إعداد لوحة المفاتيح
   */
  setupKeyboard() {
    window.addEventListener('keydown', (e) => {
      // لا نتدخل أثناء الكتابة في حقول النص (مثل اسم اللاعب)
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
      // منع التمرير للأسهم والمسافة
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
        e.preventDefault();
      }
      keys.add(e.code);
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      keys.delete(e.code);
    });
  }

  /**
   * إنشاء عصا التحكم باللمس
   */
  setupTouchJoystick() {
    // إنشاء العناصر
    joystickContainer = document.createElement('div');
    joystickContainer.id = 'joystick-container';
    joystickContainer.style.cssText = `
      position: fixed;
      left: 20px;
      bottom: 20px;
      width: ${BASE_RADIUS * 2}px;
      height: ${BASE_RADIUS * 2}px;
      pointer-events: none;
      z-index: 100;
      touch-action: none;
    `;

    // القاعدة (الدائرة الخارجية)
    joystickBase = document.createElement('div');
    joystickBase.id = 'joystick-base';
    joystickBase.style.cssText = `
      position: absolute;
      left: 0;
      top: 0;
      width: 100%;
      height: 100%;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.15);
      border: 2px solid rgba(255, 255, 255, 0.3);
      box-shadow: 0 0 20px rgba(0, 0, 0, 0.3), inset 0 0 20px rgba(255, 255, 255, 0.05);
      pointer-events: none;
    `;

    // العصا (الدائرة الداخلية المتحركة)
    joystickStick = document.createElement('div');
    joystickStick.id = 'joystick-stick';
    joystickStick.style.cssText = `
      position: absolute;
      left: 50%;
      top: 50%;
      width: ${JOY_RADIUS * 2}px;
      height: ${JOY_RADIUS * 2}px;
      margin-left: -${JOY_RADIUS}px;
      margin-top: -${JOY_RADIUS}px;
      border-radius: 50%;
      background: radial-gradient(circle at 30% 30%, rgba(255,255,255,0.4), rgba(255,255,255,0.15));
      border: 2px solid rgba(255, 255, 255, 0.4);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4), inset 0 0 20px rgba(255, 255, 255, 0.1);
      pointer-events: none;
      transition: transform 0.08s ease-out;
      transform-origin: center center;
    `;

    // إضافة مؤشر اتجاه داخل العصا
    const directionIndicator = document.createElement('div');
    directionIndicator.id = 'joystick-direction';
    directionIndicator.style.cssText = `
      position: absolute;
      left: 50%;
      top: 50%;
      width: 8px;
      height: 8px;
      margin-left: -4px;
      margin-top: -4px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.8);
      box-shadow: 0 0 8px rgba(255, 255, 255, 0.8);
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.15s ease-out;
    `;
    joystickStick.appendChild(directionIndicator);

    joystickContainer.appendChild(joystickBase);
    joystickContainer.appendChild(joystickStick);
    document.body.appendChild(joystickContainer);

    // أحداث اللمس
    this.bindTouchEvents();

    // أحداث الماوس (للاختبار على سطح المكتب)
    this.bindMouseEvents();
  }

  /**
   * ربط أحداث اللمس
   */
  bindTouchEvents() {
    // بدء اللمس
    joystickContainer.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const touch = e.changedTouches[0];
      const rect = joystickContainer.getBoundingClientRect();
      const centerX = rect.left + BASE_RADIUS;
      const centerY = rect.top + BASE_RADIUS;

      // التحقق من أن اللمس داخل منطقة القاعدة
      const dx = touch.clientX - centerX;
      const dy = touch.clientY - centerY;
      const dist = Math.hypot(dx, dy);

      if (dist <= BASE_RADIUS) {
        joyActive = true;
        joyTouchId = touch.identifier;
        this.updateStickPosition(dx, dy);
        joystickStick.querySelector('#joystick-direction').style.opacity = '1';
      }
    }, { passive: false });

    // تحرك اللمس
    joystickContainer.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (!joyActive) return;

      // البحث عن اللمس الصحيح
      let touch = null;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === joyTouchId) {
          touch = e.changedTouches[i];
          break;
        }
      }
      if (!touch) return;

      const rect = joystickContainer.getBoundingClientRect();
      const centerX = rect.left + BASE_RADIUS;
      const centerY = rect.top + BASE_RADIUS;

      const dx = touch.clientX - centerX;
      const dy = touch.clientY - centerY;
      this.updateStickPosition(dx, dy);
    }, { passive: false });

    // إنهاء اللمس
    const endTouch = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === joyTouchId) {
          joyActive = false;
          joyTouchId = null;
          this.resetStick();
          break;
        }
      }
    };

    joystickContainer.addEventListener('touchend', endTouch, { passive: false });
    joystickContainer.addEventListener('touchcancel', endTouch, { passive: false });
  }

  /**
   * ربط أحداث الماوس (للاختبار على سطح المكتب)
   */
  bindMouseEvents() {
    let mouseActive = false;

    joystickContainer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      mouseActive = true;
      const rect = joystickContainer.getBoundingClientRect();
      const centerX = rect.left + BASE_RADIUS;
      const centerY = rect.top + BASE_RADIUS;
      const dx = e.clientX - centerX;
      const dy = e.clientY - centerY;
      const dist = Math.hypot(dx, dy);
      if (dist <= BASE_RADIUS) {
        joyActive = true;
        this.updateStickPosition(dx, dy);
        joystickStick.querySelector('#joystick-direction').style.opacity = '1';
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!mouseActive || !joyActive) return;
      const rect = joystickContainer.getBoundingClientRect();
      const centerX = rect.left + BASE_RADIUS;
      const centerY = rect.top + BASE_RADIUS;
      const dx = e.clientX - centerX;
      const dy = e.clientY - centerY;
      this.updateStickPosition(dx, dy);
    });

    window.addEventListener('mouseup', () => {
      if (mouseActive) {
        mouseActive = false;
        joyActive = false;
        this.resetStick();
      }
    });

    window.addEventListener('mouseleave', () => {
      if (mouseActive) {
        mouseActive = false;
        joyActive = false;
        this.resetStick();
      }
    });
  }

  /**
   * تحديث موضع العصا
   * @param {number} dx - الإزاحة الأفقية من المركز
   * @param {number} dy - الإزاحة العمودية من المركز
   */
  updateStickPosition(dx, dy) {
    const dist = Math.hypot(dx, dy);
    const maxDist = BASE_RADIUS - JOY_RADIUS;

    let nx = 0, ny = 0;

    if (dist > maxDist) {
      // خارج النطاق - تثبيت على الحافة
      const angle = Math.atan2(dy, dx);
      nx = Math.cos(angle) * maxDist;
      ny = Math.sin(angle) * maxDist;
      joyDir.x = Math.cos(angle);
      joyDir.y = Math.sin(angle);
    } else {
      // داخل النطاق
      nx = dx;
      ny = dy;
      joyDir.x = dist > 0 ? dx / maxDist : 0;
      joyDir.y = dist > 0 ? dy / maxDist : 0;
    }

    // تطبيق التحريك
    joystickStick.style.transform = `translate(${nx}px, ${ny}px)`;

    // تحديث مؤشر الاتجاه (دوران حول المركز)
    const indicator = joystickStick.querySelector('#joystick-direction');
    if (dist > 10) {
      const angle = Math.atan2(dy, dx);
      const indicatorDist = JOY_RADIUS * 0.6;
      indicator.style.transform = `translate(${Math.cos(angle) * indicatorDist}px, ${Math.sin(angle) * indicatorDist}px)`;
    }
  }

  /**
   * إعادة العصا للمركز
   */
  resetStick() {
    joyDir = { x: 0, y: 0 };
    joystickStick.style.transform = 'translate(0, 0)';
    joystickStick.style.transition = 'transform 0.15s ease-out';
    joystickStick.querySelector('#joystick-direction').style.opacity = '0';

    // إزالة الانتقال بعد الانتهاء
    setTimeout(() => {
      joystickStick.style.transition = 'transform 0.08s ease-out';
    }, 150);
  }

  /**
   * زر الاستيلاء (Capture) - جهة اليمين
   */
  setupCaptureButton() {
    captureBtn = document.createElement('button');
    captureBtn.id = 'capture-btn';
    captureBtn.textContent = t('capture');
    captureBtn.style.cssText = `
      position: fixed;
      right: 20px;
      bottom: 20px;
      width: 120px;
      height: 120px;
      border-radius: 50%;
      background: linear-gradient(135deg, #EF4444, #DC2626);
      border: 3px solid rgba(255, 255, 255, 0.3);
      color: white;
      font-family: 'Cairo', sans-serif;
      font-size: 18px;
      font-weight: 700;
      z-index: 100;
      box-shadow: 0 6px 20px rgba(239, 68, 68, 0.4), inset 0 0 30px rgba(255, 255, 255, 0.1);
      touch-action: manipulation;
      user-select: none;
      -webkit-tap-highlight-color: transparent;
      display: flex;
      align-items: center;
      justify-content: center;
      text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
    `;

    // تأثير الضغط
    captureBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      captureBtn.style.transform = 'scale(0.92)';
      captureBtn.style.boxShadow = '0 3px 12px rgba(239, 68, 68, 0.5), inset 0 0 30px rgba(255, 255, 255, 0.15)';
      keys.add('Space');
    }, { passive: false });

    captureBtn.addEventListener('touchend', (e) => {
      e.preventDefault();
      captureBtn.style.transform = 'scale(1)';
      captureBtn.style.boxShadow = '0 6px 20px rgba(239, 68, 68, 0.4), inset 0 0 30px rgba(255, 255, 255, 0.1)';
      keys.delete('Space');
    }, { passive: false });

    captureBtn.addEventListener('touchcancel', (e) => {
      e.preventDefault();
      captureBtn.style.transform = 'scale(1)';
      captureBtn.style.boxShadow = '0 6px 20px rgba(239, 68, 68, 0.4), inset 0 0 30px rgba(255, 255, 255, 0.1)';
      keys.delete('Space');
    }, { passive: false });

    // للماوس
    captureBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      captureBtn.style.transform = 'scale(0.92)';
      keys.add('Space');
    });

    window.addEventListener('mouseup', () => {
      captureBtn.style.transform = 'scale(1)';
      keys.delete('Space');
    });

    document.body.appendChild(captureBtn);
  }

  /**
   * منع قائمة السياق بالضغط المطول
   */
  preventContextMenu() {
    document.addEventListener('contextmenu', (e) => {
      if (e.target === canvas || e.target === joystickContainer || e.target === captureBtn ||
          joystickContainer?.contains(e.target) || captureBtn?.contains(e.target)) {
        e.preventDefault();
      }
    });
  }

  /**
   * الحصول على اتجاه الحركة الحالي
   * يدمج لوحة المفاتيح + عصا التحكم
   * @returns {{x: number, y: number}} متجه الاتجاه المعياري
   */
  getDirection() {
    let x = 0, y = 0;

    // لوحة المفاتيح (أولوية أعلى عند استخدامها)
    if (keys.has('ArrowUp') || keys.has('KeyW')) y -= 1;
    if (keys.has('ArrowDown') || keys.has('KeyS')) y += 1;
    if (keys.has('ArrowLeft') || keys.has('KeyA')) x -= 1;
    if (keys.has('ArrowRight') || keys.has('KeyD')) x += 1;

    // عصا التحكم (إذا لم تضغط مفاتيح)
    if (x === 0 && y === 0 && joyActive) {
      x = joyDir.x;
      y = joyDir.y;
    }

    // تطبيع المتجه
    const len = Math.hypot(x, y);
    if (len > 0) {
      x /= len;
      y /= len;
    }

    return { x, y };
  }

  /**
   * التحقق من ضغط مفتاح الاستيلاء
   * @returns {boolean}
   */
  isCapturePressed() {
    return keys.has('Space');
  }

  /**
   * التحقق من ضغط مفتاح معين
   * @param {string} code - كود المفتاح (مثل 'KeyW', 'ArrowUp')
   * @returns {boolean}
   */
  isKeyPressed(code) {
    return keys.has(code);
  }

  /**
   * تغيير مكان وحجم أدوات التحكم باللمس
   * @param {{side?: 'left'|'right', size?: 'small'|'normal'|'large'}} opts
   */
  setLayout({ side = 'left', size = 'normal' } = {}) {
    const scale = { small: 0.8, normal: 1, large: 1.25 }[size] || 1;
    const joyLeft = side !== 'right';
    if (joystickContainer) {
      joystickContainer.style.left = joyLeft ? '20px' : 'auto';
      joystickContainer.style.right = joyLeft ? 'auto' : '20px';
      joystickContainer.style.transformOrigin = joyLeft ? 'left bottom' : 'right bottom';
      joystickContainer.style.transform = `scale(${scale})`;
    }
    if (captureBtn) {
      captureBtn.style.right = joyLeft ? '20px' : 'auto';
      captureBtn.style.left = joyLeft ? 'auto' : '20px';
      captureBtn.style.transformOrigin = joyLeft ? 'right bottom' : 'left bottom';
      captureBtn.style.scale = String(scale);
    }
  }

  /**
   * إظهار/إخفاء عناصر التحكم باللمس
   * @param {boolean} show
   */
  /** re-label after a language change */
  relabel() {
    if (captureBtn) captureBtn.textContent = t('capture');
  }

  setTouchControlsVisible(show) {
    if (joystickContainer) joystickContainer.style.display = show ? 'block' : 'none';
    if (captureBtn) captureBtn.style.display = show ? 'flex' : 'none';
  }

  /**
   * تنظيف الموارد
   */
  destroy() {
    if (joystickContainer) joystickContainer.remove();
    if (captureBtn) captureBtn.remove();
    keys.clear();
    joyDir = { x: 0, y: 0 };
    joyActive = false;
    instance = null;
  }
}

/**
 * الحصول على مثيل مدير الإدخال (Singleton)
 * @returns {InputManager}
 */
export function getInputManager() {
  if (!instance) {
    instance = new InputManager();
  }
  return instance;
}

/**
 * دالة مساعدة للاستخدام المباشر في main.js
 * @returns {{x: number, y: number}}
 */
export function getInputDirection() {
  return getInputManager().getDirection();
}

/**
 * دالة مساعدة للتحقق من زر الاستيلاء
 * @returns {boolean}
 */
export function isCapturePressed() {
  return getInputManager().isCapturePressed();
}