#!/usr/bin/env node
'use strict';

// shrimp — tiny LAN file sharing. Zero dependencies, just `node server.js`.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { exec } = require('child_process');
const QR = require('./public/qr.js');

const PUBLIC = path.join(__dirname, 'public');
const START_PORT = parseInt(process.env.PORT, 10) || 7070;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shrimp-'));
const ITEM_TTL = 2 * 60 * 60 * 1000;      // shared files live for 2 hours
const ROOM_IDLE_TTL = 30 * 60 * 1000;     // empty sessions close after 30 minutes
const LEAVE_GRACE = 8000;                 // keep a device listed briefly while it reconnects

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

// code -> { code, devices: Map<id, device>, items: Map<id, item>, emptySince }
const rooms = new Map();

// ---------- helpers ----------

function lanAddresses() {
  const virtual = /(vethernet|virtualbox|vmware|vbox|wsl|docker|hyper-v|loopback|tailscale|zerotier|bluetooth)/i;
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      out.push({ address: a.address, name, virtual: virtual.test(name) });
    }
  }
  const rank = (a) =>
    (a.virtual ? 10 : 0) +
    (a.address.startsWith('192.168.') ? 0 : a.address.startsWith('10.') ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b)).map((a) => a.address);
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      buf += c;
      if (buf.length > limit) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => { try { resolve(JSON.parse(buf || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function clean(str, max) {
  return String(str || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function safeFileName(name) {
  const n = clean(name, 200).replace(/[\\/:*?"<>|]/g, '_');
  return n && n !== '.' && n !== '..' ? n : 'file';
}

function newId() {
  return crypto.randomBytes(9).toString('base64url');
}

function newCode() {
  for (;;) {
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    if (!rooms.has(code)) return code;
  }
}

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function online(room) {
  return [...room.devices.values()].filter((d) => d.res);
}

function broadcastPeers(room) {
  const peers = [...room.devices.values()].map(({ id, name, kind }) => ({ id, name, kind }));
  for (const d of online(room)) sse(d.res, 'peers', peers);
}

function publicItem(item) {
  const { path: _p, ...rest } = item;
  return rest;
}

function forDevice(item, id) {
  return item.from !== id && (item.to === 'all' || item.to === id);
}

function deliver(room, item) {
  for (const d of online(room)) if (forDevice(item, d.id)) sse(d.res, 'item', publicItem(item));
}

function removeItem(room, id) {
  const item = room.items.get(id);
  if (!item) return;
  room.items.delete(id);
  if (item.path) fs.rm(item.path, { force: true }, () => {});
}

function closeRoom(room) {
  for (const id of [...room.items.keys()]) removeItem(room, id);
  for (const d of online(room)) { sse(d.res, 'gone', {}); d.res.end(); }
  rooms.delete(room.code);
}

// ---------- API ----------

function createRoom(req, res) {
  const code = newCode();
  rooms.set(code, { code, devices: new Map(), items: new Map(), emptySince: Date.now() });
  json(res, 200, { code });
}

function events(req, res, q) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  const room = rooms.get(q.get('code'));
  const id = clean(q.get('id'), 40);
  if (!room || !id) { sse(res, 'gone', {}); return res.end(); }

  let dev = room.devices.get(id);
  if (!dev) { dev = { id }; room.devices.set(id, dev); }
  dev.name = clean(q.get('name'), 40) || 'Someone';
  dev.kind = q.get('kind') === 'phone' ? 'phone' : 'desktop';
  clearTimeout(dev.leaveTimer);
  if (dev.res && dev.res !== res) dev.res.end();
  dev.res = res;
  room.emptySince = null;

  // Replay anything this device should have (covers phones that slept or reloaded).
  const backlog = [...room.items.values()].filter((it) => forDevice(it, id)).map(publicItem);
  sse(res, 'hello', { id, backlog });
  broadcastPeers(room);

  req.on('close', () => {
    if (dev.res !== res) return;
    dev.res = null;
    dev.leaveTimer = setTimeout(() => {
      if (dev.res || !rooms.has(room.code)) return;
      room.devices.delete(id);
      if (!online(room).length) room.emptySince = Date.now();
      broadcastPeers(room);
    }, LEAVE_GRACE);
  });
}

function leave(req, res, q) {
  const room = rooms.get(q.get('code'));
  const dev = room && room.devices.get(q.get('id'));
  if (dev) {
    clearTimeout(dev.leaveTimer);
    if (dev.res) dev.res.end();
    room.devices.delete(dev.id);
    if (!online(room).length) room.emptySince = Date.now();
    broadcastPeers(room);
  }
  json(res, 200, { ok: true });
}

function sender(room, q) {
  const from = clean(q.get('from'), 40);
  const to = clean(q.get('to'), 40) || 'all';
  const dev = room.devices.get(from);
  return { from, to, fromName: dev ? dev.name : 'Someone' };
}

function upload(req, res, q) {
  const room = rooms.get(q.get('code'));
  if (!room) return json(res, 404, { error: 'Session not found' });
  const who = sender(room, q);
  if (!who.from) return json(res, 400, { error: 'Missing sender' });

  let name = 'file';
  try { name = safeFileName(decodeURIComponent(req.headers['x-file-name'] || 'file')); } catch {}
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(req.headers['x-file-type'] || '')
    ? req.headers['x-file-type'] : 'application/octet-stream';

  const id = newId();
  const file = path.join(TMP, id);
  const out = fs.createWriteStream(file);
  let size = 0;
  let failed = false;
  const fail = () => {
    if (failed) return;
    failed = true;
    out.destroy();
    fs.rm(file, { force: true }, () => {});
  };

  req.on('data', (c) => { size += c.length; });
  req.on('close', () => { if (!req.complete) fail(); });
  out.on('error', () => { fail(); if (!res.headersSent) json(res, 500, { error: 'Could not save file' }); });
  out.on('finish', () => {
    if (failed) return;
    if (!rooms.has(room.code)) { fail(); return json(res, 410, { error: 'Session ended' }); }
    const item = { id, type: 'file', name, size, mime: type, at: Date.now(), path: file, ...who };
    room.items.set(id, item);
    deliver(room, item);
    json(res, 200, { id });
  });
  req.pipe(out);
}

async function text(req, res, q) {
  const room = rooms.get(q.get('code'));
  if (!room) return json(res, 404, { error: 'Session not found' });
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { error: 'Bad request' }); }
  const msg = String(body.text || '').slice(0, 20000);
  if (!msg.trim()) return json(res, 400, { error: 'Empty note' });
  const item = { id: newId(), type: 'text', text: msg, at: Date.now(), ...sender(room, q) };
  room.items.set(item.id, item);
  deliver(room, item);
  json(res, 200, { id: item.id });
}

function download(req, res, q) {
  const room = rooms.get(q.get('code'));
  const item = room && room.items.get(q.get('id'));
  if (!item || item.type !== 'file') return json(res, 404, { error: 'File not found' });
  fs.stat(item.path, (err, st) => {
    if (err) return json(res, 404, { error: 'File not found' });
    // Only images may render inline; everything else is a download (no HTML execution on our origin).
    const inline = q.get('inline') === '1' && /^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(item.mime);
    const ascii = item.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
    res.writeHead(200, {
      'Content-Type': inline ? item.mime : 'application/octet-stream',
      'Content-Length': st.size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(item.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(item.path).pipe(res);
  });
}

// ---------- static ----------

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

// ---------- router ----------

let port = START_PORT;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const q = url.searchParams;
  try {
    if (req.method === 'GET' && p === '/api/info') return json(res, 200, { ips: lanAddresses(), port });
    if (req.method === 'POST' && p === '/api/room') return createRoom(req, res);
    if (req.method === 'GET' && p.startsWith('/api/room/')) {
      return rooms.has(p.slice(10)) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'Session not found' });
    }
    if (req.method === 'GET' && p === '/api/events') return events(req, res, q);
    if (req.method === 'POST' && p === '/api/leave') return leave(req, res, q);
    if (req.method === 'POST' && p === '/api/upload') return upload(req, res, q);
    if (req.method === 'POST' && p === '/api/text') return text(req, res, q);
    if (req.method === 'GET' && p === '/api/file') return download(req, res, q);
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, p);
    res.writeHead(405); res.end();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: 'Server error' });
  }
});
server.requestTimeout = 0; // big uploads can take a while
server.headersTimeout = 60000;

// Keep event streams alive and sweep old sessions/files.
setInterval(() => {
  for (const room of rooms.values()) for (const d of online(room)) d.res.write(': ping\n\n');
}, 15000).unref();

setInterval(() => {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    for (const item of [...room.items.values()]) if (now - item.at > ITEM_TTL) removeItem(room, item.id);
    if (room.emptySince && now - room.emptySince > ROOM_IDLE_TTL) closeRoom(room);
  }
}, 60000).unref();

function terminalQR(text) {
  const { size, modules } = QR.encode(text);
  const quiet = 2;
  const light = (x, y) => x < 0 || y < 0 || x >= size || y >= size || !modules[y][x];
  const lines = [];
  for (let y = -quiet; y < size + quiet; y += 2) {
    let line = '  ';
    for (let x = -quiet; x < size + quiet; x++) {
      const top = light(x, y);
      const bottom = light(x, y + 1);
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function cleanup() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  process.exit(0);
}
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && port < START_PORT + 20) {
    port++;
    server.listen(port, '0.0.0.0');
  } else {
    console.error(err.message);
    process.exit(1);
  }
});

server.on('listening', () => {
  const ips = lanAddresses();
  const lan = ips.length ? `http://${ips[0]}:${port}` : null;
  console.log('\n  shrimp is swimming.\n');
  console.log(`  This computer   http://localhost:${port}`);
  if (lan) {
    console.log(`  Your network    ${lan}`);
    for (const ip of ips.slice(1)) console.log(`                  http://${ip}:${port}`);
    console.log('\n' + terminalQR(lan));
    console.log('\n  Scan with a phone on the same wifi to open shrimp.');
  } else {
    console.log('\n  No network found. Connect this computer to wifi so other devices can reach it.');
  }
  console.log('  Press Ctrl+C to stop.\n');
  if (!process.argv.includes('--no-open')) openBrowser(`http://localhost:${port}`);
});

server.listen(port, '0.0.0.0');
