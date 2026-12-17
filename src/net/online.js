/**
 * @file online.js
 * @description اللعب الجماعي أونلاين بدون خادم خاص: اتصال مباشر بين الأجهزة (WebRTC عبر PeerJS).
 *
 *  • المضيف (host) يشغّل المحاكاة كاملة ويرسل لقطات الحالة للجميع ~15 مرة في الثانية.
 *  • الضيف (client) يرسل اتجاهه فقط ويرسم ما يصله.
 *  • الغرف العامة لها أرقام ثابتة (مقاعد)، فـ«اللعب السريع» يجرّبها بالترتيب: يدخل أول غرفة مفتوحة،
 *    وإن لم يجد يصبح هو مضيف غرفة عامة جديدة. الغرف الخاصة لها كود من 5 أحرف.
 */

import Peer from 'peerjs';

export const PROTOCOL = 1;
const PREFIX = 'kingterritory-v1-';
export const PUBLIC_SLOTS = 10;
export const MAX_HUMANS = 6;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Connection options. ?peerhost=localhost&peerport=9000 points to a local PeerServer (for testing). */
function peerOptions() {
  const q = new URLSearchParams(location.search);
  const opts = { debug: 0 };
  if (q.get('peerhost')) {
    opts.host = q.get('peerhost');
    opts.port = Number(q.get('peerport') || 9000);
    opts.path = q.get('peerpath') || '/';
    opts.secure = q.get('peersecure') === '1';
    opts.config = { iceServers: [] };
  }
  return opts;
}

export const roomPeerId = (code) => `${PREFIX}room-${code}`;
export const slotPeerId = (n) => `${PREFIX}pub-${n}`;

export function randomCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

/** Create a peer with a given id (or a random one). Rejects with err.type, e.g. 'unavailable-id'. */
function openPeer(id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, peerOptions()) : new Peer(peerOptions());
    let settled = false;
    const onErr = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { peer.destroy(); } catch { /* ignore */ }
      reject(err);
    };
    const onOpen = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(peer);
    };
    const cleanup = () => { peer.off('open', onOpen); peer.off('error', onErr); };
    peer.on('open', onOpen);
    peer.on('error', onErr);
    // give up if the room server does not answer (never fires after a successful open)
    setTimeout(() => onErr(Object.assign(new Error('timeout'), { type: 'timeout' })), 10000);
  });
}

/** Connect to a host; resolves the open connection, or null if nobody is there. */
function connectTo(peer, targetId, timeout = 6000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      peer.off('error', onErr);
      resolve(v);
    };
    const conn = peer.connect(targetId, { reliable: true, serialization: 'json' });
    const onErr = (err) => {
      if (err.type === 'peer-unavailable' && String(err.message).includes(targetId)) finish(null);
    };
    peer.on('error', onErr);
    conn.on('open', () => finish(conn));
    conn.on('error', () => finish(null));
    setTimeout(() => { if (!done) { try { conn.close(); } catch { /* ignore */ } finish(null); } }, timeout);
  });
}

/** Ask a connection one question and wait for the answer of the given type. */
function request(conn, msg, type, timeout = 4000) {
  return new Promise((resolve) => {
    const onData = (data) => { if (data && data.t === type) { conn.off('data', onData); resolve(data); } };
    conn.on('data', onData);
    conn.send(msg);
    setTimeout(() => { conn.off('data', onData); resolve(null); }, timeout);
  });
}

// ─────────────────────────────── Host ───────────────────────────────
export class HostSession {
  /**
   * @param {object} hooks
   *  - info(): { players, max, map, world, hostName } for room browsers
   *  - join(conn, hello): returns { id } or { error } — add a remote player
   *  - leave(id): remove the remote player
   *  - input(id, msg): input from a remote player
   */
  constructor(peer, { isPublic, code, slot }, hooks) {
    this.peer = peer;
    this.isPublic = isPublic;
    this.code = code;
    this.slot = slot;
    this.hooks = hooks;
    this.clients = new Map(); // conn -> playerId
    this.role = 'host';
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* ignore */ } });
  }

  accept(conn) {
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'info') { conn.send({ t: 'info', ...this.hooks.info() }); return; }
      if (msg.t === 'hello') {
        if (msg.v !== PROTOCOL) { conn.send({ t: 'deny', reason: 'version' }); return; }
        const res = this.hooks.join(conn, msg);
        if (res.error) { conn.send({ t: 'deny', reason: res.error }); return; }
        this.clients.set(conn, res.id);
        return;
      }
      const id = this.clients.get(conn);
      if (id) this.hooks.input(id, msg);
    });
    const gone = () => {
      const id = this.clients.get(conn);
      if (id) { this.clients.delete(conn); this.hooks.leave(id); }
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  broadcast(msg) {
    for (const conn of this.clients.keys()) if (conn.open) conn.send(msg);
  }

  sendTo(id, msg) {
    for (const [conn, pid] of this.clients) if (pid === id && conn.open) conn.send(msg);
  }

  get humanCount() { return this.clients.size + 1; }

  close() {
    this.broadcast({ t: 'bye', reason: 'host-left' });
    setTimeout(() => { try { this.peer.destroy(); } catch { /* ignore */ } }, 300);
  }
}

// ─────────────────────────────── Client ───────────────────────────────
export class ClientSession {
  constructor(peer, conn, roomLabel, hooks) {
    this.peer = peer;
    this.conn = conn;
    this.roomLabel = roomLabel;
    this.hooks = hooks;
    this.role = 'client';
    this.closed = false;
    conn.on('data', (msg) => msg && hooks.message(msg));
    const end = () => { if (!this.closed) { this.closed = true; hooks.closed('lost'); } };
    conn.on('close', end);
    conn.on('error', end);
  }

  send(msg) { if (this.conn.open) this.conn.send(msg); }

  close() {
    this.closed = true;
    try { this.conn.close(); } catch { /* ignore */ }
    setTimeout(() => { try { this.peer.destroy(); } catch { /* ignore */ } }, 200);
  }
}

/** Join a host by its peer id. Resolves { session, welcome } or throws a readable error. */
async function joinPeerId(targetId, label, hello, hooks) {
  const peer = await openPeer();
  const conn = await connectTo(peer, targetId);
  if (!conn) { peer.destroy(); throw Object.assign(new Error('not-found'), { code: 'not-found' }); }
  const answer = await new Promise((resolve) => {
    const onData = (m) => {
      if (m && (m.t === 'welcome' || m.t === 'deny')) { conn.off('data', onData); resolve(m); }
    };
    conn.on('data', onData);
    conn.send({ t: 'hello', v: PROTOCOL, ...hello });
    setTimeout(() => { conn.off('data', onData); resolve(null); }, 6000);
  });
  if (!answer || answer.t === 'deny') {
    try { conn.close(); peer.destroy(); } catch { /* ignore */ }
    const code = answer ? answer.reason : 'no-answer';
    throw Object.assign(new Error(code), { code });
  }
  const session = new ClientSession(peer, conn, label, hooks);
  return { session, welcome: answer };
}

export function joinByCode(code, hello, hooks) {
  code = String(code || '').trim().toUpperCase();
  return joinPeerId(roomPeerId(code), code, hello, hooks);
}

export async function createRoom(isPublic, hooks) {
  if (isPublic) {
    for (let n = 1; n <= PUBLIC_SLOTS; n++) {
      try {
        const peer = await openPeer(slotPeerId(n));
        return new HostSession(peer, { isPublic: true, slot: n, code: `#${n}` }, hooks);
      } catch (e) {
        if (e.type !== 'unavailable-id') throw e;
      }
    }
    throw Object.assign(new Error('no-slot'), { code: 'no-slot' });
  }
  for (let tries = 0; tries < 5; tries++) {
    const code = randomCode();
    try {
      const peer = await openPeer(roomPeerId(code));
      return new HostSession(peer, { isPublic: false, code }, hooks);
    } catch (e) {
      if (e.type !== 'unavailable-id') throw e;
    }
  }
  throw Object.assign(new Error('no-code'), { code: 'no-code' });
}

/** Look at every public slot and report the open rooms. */
export async function listRooms() {
  const peer = await openPeer();
  const found = await Promise.all(Array.from({ length: PUBLIC_SLOTS }, async (_, i) => {
    const n = i + 1;
    const conn = await connectTo(peer, slotPeerId(n), 4000);
    if (!conn) return null;
    const info = await request(conn, { t: 'info' }, 'info', 3000);
    try { conn.close(); } catch { /* ignore */ }
    return info ? { slot: n, ...info } : null;
  }));
  setTimeout(() => { try { peer.destroy(); } catch { /* ignore */ } }, 500);
  return found.filter(Boolean);
}

export function joinSlot(n, hello, hooks) {
  return joinPeerId(slotPeerId(n), `#${n}`, hello, hooks);
}

/**
 * Quick play: join the fullest open public room that has space; if there is none, host a new one.
 * Resolves { client: {session, welcome} } or { host: HostSession }.
 */
export async function quickPlay(hello, clientHooks, hostHooks) {
  let rooms = [];
  try { rooms = await listRooms(); } catch { rooms = []; }
  rooms = rooms.filter((r) => r.players < r.max).sort((a, b) => b.players - a.players);
  for (const r of rooms) {
    try { return { client: await joinSlot(r.slot, hello, clientHooks) }; } catch { /* full or gone: try the next */ }
  }
  return { host: await createRoom(true, hostHooks) };
}
