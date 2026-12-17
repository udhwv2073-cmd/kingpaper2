import { CONFIG } from './core/config.js';
import { world } from './core/rules.js';
import { updatePlayer, checkHeadOn, capture, onEnterCell } from './core/rules.js';
import { Player } from './core/Player.js';
import { getInputManager, getInputDirection, isCapturePressed } from './input/Input.js';
import { BotAIManager } from './ai/BotAI.js';
import { SkinManager } from './ui/skins.js';
import { drawPlayerBody, drawPlayerEyes, drawTrail, drawDeathEffect, drawCoinGain, updateSkinTime } from './render/skins.js';
import { Sfx } from './audio/Sfx.js';

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const gameover = document.getElementById('gameover');

// Initialize skin system first
SkinManager.init().then(startGame);

let dpr = window.devicePixelRatio || 1;

function resizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  const w = CONFIG.MAP_W * CONFIG.CELL_PX;
  const h = CONFIG.MAP_H * CONFIG.CELL_PX;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// Handle window resize
window.addEventListener('resize', resizeCanvas);

// Handle visibility change to pause/resume game loop
let isVisible = true;
document.addEventListener('visibilitychange', () => {
  isVisible = !document.hidden;
  if (isVisible && state === 'playing' && backgroundMusic) {
    backgroundMusic.resume?.();
  } else if (!isVisible && backgroundMusic) {
    backgroundMusic.pause?.();
  }
});

// Will be initialized in startGame()
let inputManager = null;
let backgroundMusic = null;
let players = null;
let human = null;
let botAIManager = null;
let state = 'loading';
let lastTime = 0;
let gameStartTime = 0;
let coinsEarnedThisGame = 0;
let killsThisGame = 0;
let areaGainedThisGame = 0;
let initialArea = 0;
let wasOnTrail = false;
let humanTrailStartPlayed = false;
let showAIDebug = false;

function startGame() {
  state = 'playing';
  lastTime = 0;
  gameStartTime = performance.now();
  coinsEarnedThisGame = 0;
  killsThisGame = 0;
  areaGainedThisGame = 0;
  initialArea = 0;
  wasOnTrail = false;
  humanTrailStartPlayed = false;
  
  // Initialize Input Manager (creates touch joystick + capture button)
  inputManager = getInputManager();

  // Initialize audio on first user interaction
  ['click', 'keydown', 'touchstart'].forEach(evt => {
    window.addEventListener(evt, () => Sfx.init(), { once: true, passive: true });
  });

  // Players
  players = new Map();

  // Human player - apply skin
  let humanSkin;
  try {
    humanSkin = SkinManager.getEquippedSkinData();
  } catch (e) {
    console.warn('SkinManager error, using defaults:', e);
    humanSkin = { body: { color: '#3B82F6' } };
  }
  human = new Player(1, 'Player', humanSkin.body?.color || '#3B82F6');
  human.x = CONFIG.MAP_W / 2;
  human.y = CONFIG.MAP_H / 2;
  human.targetAngle = Math.PI / 2;
  human.skinId = 'human'; // marker for skin
  players.set(1, human);

  // Bots
  const botCount = CONFIG.BOT_COUNT;
  for (let i = 0; i < botCount; i++) {
    const angle = (i / botCount) * Math.PI * 2;
    const p = new Player(i + 2, `Bot ${String.fromCharCode(65 + i)}`, CONFIG.COLORS[i], true);
    p.x = CONFIG.MAP_W / 2 + Math.cos(angle) * CONFIG.SPAWN_RADIUS;
    p.y = CONFIG.MAP_H / 2 + Math.sin(angle) * CONFIG.SPAWN_RADIUS;
    p.targetAngle = Math.PI / 2;
    players.set(i + 2, p);
  }

  // Register players in world (needed for setOwner to work)
  for (const p of players.values()) {
    world.players.set(p.id, p);
  }

  // Initialize Bot AI Manager
  botAIManager = new BotAIManager(players);
  botAIManager.init();

  // Initialize territory
  initTerritory();

  // Debug: toggle AI info display
  showAIDebug = false;
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyI') {
      showAIDebug = !showAIDebug;
    }
    if (e.code === 'KeyM') {
      Sfx.setMuted(!Sfx.isMuted());
    }
  });

  // Update HUD to show 'King Territory' instead of loading
  hud.innerText = 'King Territory | ';
}

/**
 * معالجة الإدخال للاعب البشري
 */
function handleInput() {
  const dir = getInputDirection();
  
  if (dir.x !== 0 || dir.y !== 0) {
    human.targetAngle = Math.atan2(dir.y, dir.x);
  }
  
  if (isCapturePressed()) {
    const idx = Math.floor(human.y) * CONFIG.MAP_W + Math.floor(human.x);
    if (world.owner[idx] === human.id) {
      capture(human);
    }
  }
}

// Initialize territory for all players
function initTerritory() {
  for (const p of players.values()) {
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y);
    for (let dy = -CONFIG.SPAWN_RADIUS; dy <= CONFIG.SPAWN_RADIUS; dy++) {
      for (let dx = -CONFIG.SPAWN_RADIUS; dx <= CONFIG.SPAWN_RADIUS; dx++) {
        if (dx*dx + dy*dy <= CONFIG.SPAWN_RADIUS*CONFIG.SPAWN_RADIUS) {
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < CONFIG.MAP_W && y >= 0 && y < CONFIG.MAP_H) {
            const idx = y * CONFIG.MAP_W + x;
            world.setOwner(idx, p.id);
            world.trail[idx] = p.id;
            p.trailCells.push(idx);
          }
        }
      }
    }
    const x0 = cx - CONFIG.SPAWN_RADIUS;
    const y0 = cy - CONFIG.SPAWN_RADIUS;
    const x1 = cx + CONFIG.SPAWN_RADIUS;
    const y1 = cy + CONFIG.SPAWN_RADIUS;
    p.bbox = {
      x0: Math.max(0, x0),
      y0: Math.max(0, y0),
      x1: Math.min(CONFIG.MAP_W - 1, x1),
      y1: Math.min(CONFIG.MAP_H - 1, y1)
    };
  }
  
  // Record initial area for stats
  initialArea = human.area;
}
initTerritory();

// Track captured cells for coin rewards
let lastCapturedCount = 0;

/**
 * منح عملات عند الاستيلاء
 */
function checkCaptureRewards() {
  const capturedThisFrame = human.area - lastCapturedCount;
  if (capturedThisFrame > 0) {
    // 1 عملة لكل 10 خلايا مستولى عليها
    const coins = Math.floor(capturedThisFrame / 10);
    if (coins > 0) {
      try { SkinManager.addCoins(coins); } catch (e) { console.warn('SkinManager addCoins error:', e); }
      coinsEarnedThisGame += coins;
      Sfx.coin();
    }
  }
  lastCapturedCount = human.area;
}

/**
 * التعامل مع قتل لاعب
 */
function handleKill(killer, victim) {
  if (killer.id === human.id) {
    killsThisGame++;
    try { SkinManager.addCoins(50); } catch (e) { console.warn('SkinManager addCoins error:', e); }
    coinsEarnedThisGame += 50;
    Sfx.kill();
  }
}

/**
 * شاشة نهاية اللعبة
 */
function showGameOver(won) {
  state = 'gameover';
  
  if (backgroundMusic) {
    backgroundMusic.stop();
    backgroundMusic = null;
  }
  
  const gameTime = (performance.now() - gameStartTime) / 1000;
  const finalArea = human.area;
  const areaGained = finalArea - initialArea;
  
  // تحديث الإحصائيات
  try {
    SkinManager.updateStats({
      area: areaGained,
      kills: killsThisGame,
      games: 1,
      wins: won ? 1 : 0,
      time: gameTime,
      deaths: won ? 0 : 1
    });
  } catch (e) { console.warn('SkinManager updateStats error:', e); }
  
  // بناء HTML للشاشة
  const rank = [...players.values()]
    .filter(p => p.alive)
    .sort((a, b) => b.area - a.area)
    .findIndex(p => p.id === human.id) + 1;
  
  const totalPlayers = [...players.values()].filter(p => p.alive).length + 1; // +1 for dead human
  
  gameover.innerHTML = `
    <div class="gameover-content">
      <h2>${won ? '🏆 انتصار!' : '💀 لعبة منتهية'}</h2>
      <p class="rank">المركز: ${rank} من ${totalPlayers}</p>
      <div class="stats">
        <div class="stat"><span class="label">المنطقة</span><span class="value">${finalArea} خلية (${world.percent(human).toFixed(1)}%)</span></div>
        <div class="stat"><span class="label">مكتسب</span><span class="value">+${areaGained}</span></div>
        <div class="stat"><span class="label">قتل</span><span class="value">${killsThisGame}</span></div>
        <div class="stat"><span class="label">الوقت</span><span class="value">${gameTime.toFixed(1)}ث</span></div>
        <div class="stat coins"><span class="label">عملات</span><span class="value">+${coinsEarnedThisGame} 💰</span></div>
      </div>
      <button id="restart-btn" class="btn-primary">🔄 لعب مرة أخرى</button>
      <button id="menu-btn" class="btn-secondary">🏠 القائمة الرئيسية</button>
    </div>
  `;
  gameover.style.display = 'flex';
  
  // Event listeners
  document.getElementById('restart-btn').addEventListener('click', () => {
    Sfx.click();
    restartGame();
  });
  document.getElementById('menu-btn').addEventListener('click', () => {
    Sfx.click();
    gameover.style.display = 'none';
    restartGame();
  });
}

/**
 * إعادة تشغيل اللعبة
 */
function restartGame() {
  gameover.style.display = 'none';
  state = 'playing';
  lastTime = 0;
  gameStartTime = performance.now();
  coinsEarnedThisGame = 0;
  killsThisGame = 0;
  lastCapturedCount = 0;
  wasOnTrail = false;
  humanTrailStartPlayed = false;
  
  // Clear territory cache for redraw
  draw.territoryCache = null;
  
  // Reset world
  world.owner.fill(0);
  world.trail.fill(0);
  world.trailOrder.fill(0);
  world.dirty.length = 0;
  world.players.clear();
  for (const p of players.values()) {
    p.area = 0;
    p.kills = 0;
    p.trailCells = [];
    p.trailPoints = [];
    p.bbox = { x0: 0, y0: 0, x1: 0, y1: 0 };
    p.lastCell = -1;
    p.alive = true;
    world.players.set(p.id, p);
  }
  
  // Reset human position
  human.x = CONFIG.MAP_W / 2;
  human.y = CONFIG.MAP_H / 2;
  human.angle = Math.PI / 2;
  human.targetAngle = Math.PI / 2;
  
  // Reset bots
  for (let i = 0; i < botCount; i++) {
    const bot = players.get(i + 2);
    const angle = (i / botCount) * Math.PI * 2;
    bot.x = CONFIG.MAP_W / 2 + Math.cos(angle) * CONFIG.SPAWN_RADIUS;
    bot.y = CONFIG.MAP_H / 2 + Math.sin(angle) * CONFIG.SPAWN_RADIUS;
    bot.angle = Math.PI / 2;
    bot.targetAngle = Math.PI / 2;
    
    // Reset bot AI
    const ai = botAIManager.getBotAI(bot.id);
    if (ai) {
      ai.respawn();
    }
  }
  
  // Re-initialize territory
  initTerritory();
  
  // Re-apply skin (in case it changed)
  let newSkin;
  try {
    newSkin = SkinManager.getEquippedSkinData();
  } catch (e) {
    console.warn('SkinManager error in restart:', e);
    newSkin = { body: { color: '#3B82F6' } };
  }
  human.color = newSkin.body?.color || '#3B82F6';
  
  // Restart music
  startBackgroundMusic();
}

function draw() {
  const w = CONFIG.MAP_W;
  const h = CONFIG.MAP_H;
  const cellSize = CONFIG.CELL_PX;
  let skinData;
  try {
    skinData = SkinManager.getEquippedSkinData();
  } catch (e) {
    console.warn('SkinManager error in draw:', e);
    skinData = { body: { color: '#3B82F6' }, pattern: { type: 'none' }, eyes: { type: 'default' }, trail: { type: 'line' }, death: { type: 'fade' } };
  }
  
  // Clear
  ctx.fillStyle = '#1a1a2e';
  ctx.fillRect(0, 0, w * cellSize, h * cellSize);
  
  // Draw owned cells - optimized: only draw dirty cells + cache
  if (!draw.territoryCache) {
    // First frame: draw all and build cache
    draw.territoryCache = new Map();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const pid = world.owner[idx];
        if (pid && pid !== 0 && players.has(pid)) {
          const player = players.get(pid);
          const opacity = player.id === human.id ? '80' : '60';
          ctx.fillStyle = player.color + opacity;
          ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
          draw.territoryCache.set(idx, pid);
        }
      }
    }
  } else {
    // Subsequent frames: only update dirty cells
    for (const idx of world.dirty) {
      const pid = world.owner[idx];
      const x = idx % w;
      const y = (idx / w) | 0;
      const cachedPid = draw.territoryCache.get(idx);
      
      if (pid && pid !== 0 && players.has(pid)) {
        const player = players.get(pid);
        const opacity = player.id === human.id ? '80' : '60';
        ctx.fillStyle = player.color + opacity;
        ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        draw.territoryCache.set(idx, pid);
      } else if (cachedPid !== undefined) {
        // Cell was owned, now unowned - clear it
        ctx.fillStyle = '#1a1a2e';
        ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        draw.territoryCache.delete(idx);
      }
    }
    world.dirty.length = 0;
  }
  
  // Draw trails
  for (const p of players.values()) {
    if (!p.alive || p.trailPoints.length < 2) continue;
    
    if (p.id === human.id) {
      // Human trail with skin
      drawTrail(ctx, p.trailPoints, p.color, skinData);
    } else {
      // Bot trails - simple
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.trailPoints[0].x * cellSize, p.trailPoints[0].y * cellSize);
      for (let i = 1; i < p.trailPoints.length; i++) {
        ctx.lineTo(p.trailPoints[i].x * cellSize, p.trailPoints[i].y * cellSize);
      }
      ctx.stroke();
    }
  }
  
  // Draw players
  for (const p of players.values()) {
    if (!p.alive) continue;
    
    const x = p.x * cellSize;
    const y = p.y * cellSize;
    const radius = cellSize * 0.4;
    
    if (p.id === human.id) {
      // Human with full skin rendering
      drawPlayerBody(ctx, x, y, radius, p.angle, skinData);
      drawPlayerEyes(ctx, x, y, radius, p.angle, skinData);
    } else {
      // Bots - simple rendering
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      
      // Simple eyes for bots
      ctx.fillStyle = '#fff';
      const eyeOffset = radius * 0.3;
      const eyeSize = radius * 0.15;
      ctx.beginPath();
      ctx.arc(x - eyeOffset, y - radius * 0.1, eyeSize, 0, Math.PI * 2);
      ctx.arc(x + eyeOffset, y - radius * 0.1, eyeSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.arc(x - eyeOffset + Math.cos(p.angle) * eyeSize * 0.5, y - radius * 0.1 + Math.sin(p.angle) * eyeSize * 0.5, eyeSize * 0.5, 0, Math.PI * 2);
      ctx.arc(x + eyeOffset + Math.cos(p.angle) * eyeSize * 0.5, y - radius * 0.1 + Math.sin(p.angle) * eyeSize * 0.5, eyeSize * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    
    // Direction indicator
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(p.angle) * cellSize * 0.6, y + Math.sin(p.angle) * cellSize * 0.6);
    ctx.stroke();
    
    // Debug: show bot state
    if (showAIDebug && p.isBot) {
      const ai = botAIManager.getBotAI(p.id);
      if (ai) {
        ctx.fillStyle = '#fff';
        ctx.font = '10px monospace';
        ctx.fillText(ai.state, x + 10, y - 10);
        
        if (ai.targetCell) {
          ctx.strokeStyle = '#ffff00';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(ai.targetCell.x * cellSize, ai.targetCell.y * cellSize);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }
  
  // Draw HUD with coins
  let hudText = 'King Territory | ';
  for (const p of players.values()) {
    if (p.alive) {
      hudText += `${p.name}: ${world.percent(p).toFixed(1)}%  `;
    }
  }
  let coins = 0;
  try { coins = SkinManager.getCoins(); } catch (e) { coins = 0; }
  hudText += `| 💰 ${coins}`;
  hud.innerText = hudText;
}

function gameLoop(now) {
  const dt = Math.min(0.25, (now - lastTime) / 1000);
  lastTime = now;
  
  // Update skin animation time
  updateSkinTime(dt);
  
  // Pause game when tab is hidden (performance & audio)
  if (!isVisible && state === 'playing') {
    requestAnimationFrame(gameLoop);
    return;
  }
  
  if (state === 'playing') {
    handleInput();
    
    // Start background music on first frame of playing
    if (!backgroundMusic) {
      startBackgroundMusic();
    }
    
    // Update Bot AI
    botAIManager.update(dt);
    
    // Track human trail state for audio
    const humanIdx = Math.floor(human.y) * CONFIG.MAP_W + Math.floor(human.x);
    const isOnOwnTerritory = world.owner[humanIdx] === human.id;
    const hasTrail = human.trailCells.length > 0;
    
    // Play trail start sound when leaving territory
    if (!isOnOwnTerritory && !wasOnTrail && hasTrail && !humanTrailStartPlayed) {
      Sfx.trailStart();
      humanTrailStartPlayed = true;
    }
    if (isOnOwnTerritory) {
      wasOnTrail = true;
      humanTrailStartPlayed = false;
    } else {
      wasOnTrail = false;
    }
    
    // Track previous alive states for death/respawn detection
    const prevAlive = new Map();
    for (const p of players.values()) {
      prevAlive.set(p.id, p.alive);
    }
    
    // Track previous trail lengths for kill detection
    const prevTrailLengths = new Map();
    for (const p of players.values()) {
      prevTrailLengths.set(p.id, p.trailCells.length);
    }
    
    // Update all alive players
    for (const p of players.values()) {
      if (!p.alive) continue;
      
      updatePlayer(p, dt);
      
      // Check for captures (human only)
      if (p.id === human.id) {
        checkCaptureRewards();
      }
    }
    
    // Check head-on collisions (before checking deaths)
    checkHeadOn();
    
    // Detect events after update
    for (const p of players.values()) {
      // Human death
      if (p.id === human.id && prevAlive.get(p.id) && !p.alive) {
        Sfx.death();
      }
      
      // Bot death/respawn
      if (p.isBot && prevAlive.get(p.id) && !p.alive) {
        Sfx.death(); // Same sound for bot death
      }
      if (p.isBot && !prevAlive.get(p.id) && p.alive) {
        Sfx.respawn();
      }
      
      // Trail cutting detection (trail length decreased = cut)
      const prevLen = prevTrailLengths.get(p.id) || 0;
      const currLen = p.trailCells.length;
      if (prevLen > currLen && currLen === 0 && prevLen > 3) {
        // Trail was cut and captured
        if (p.id !== human.id) {
          // Human cut bot's trail
          handleKill(human, p);
          Sfx.cut();
        } else {
          // Bot cut human's trail
          Sfx.cut();
        }
      }
    }
    
    // Check win/lose conditions
    const alivePlayers = [...players.values()].filter(p => p.alive);
    if (!human.alive) {
      showGameOver(false);
    } else if (alivePlayers.length === 1 && alivePlayers[0].id === human.id) {
      showGameOver(true);
    }
    
    draw();
  }
  
  requestAnimationFrame(gameLoop);
}

requestAnimationFrame(gameLoop);