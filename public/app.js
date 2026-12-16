(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const store = {
    get(k, area = localStorage) { try { return area.getItem(k); } catch { return null; } },
    set(k, v, area = localStorage) { try { area.setItem(k, v); } catch {} },
  };

  // ---------- theme ----------

  const root = document.documentElement;
  function setTheme(t) {
    root.dataset.theme = t;
    store.set('shrimp:theme', t);
    document.querySelector('meta[name="theme-color"]').content = t === 'dark' ? '#0b0b0c' : '#ffffff';
    if (window.ShrimpArt) ShrimpArt.repaint();
    if (state.code) drawQR();
  }
  $('#theme').addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));

  // ---------- identity ----------

  const ua = navigator.userAgent;
  const kind = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua))
    ? 'phone' : 'desktop';
  const platform = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (kind === 'phone' && /Macintosh/.test(ua)) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac'
    : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : '';

  function randomName() {
    const adj = ['Coral', 'Salty', 'Tiny', 'Swift', 'Pearl', 'Lunar', 'Misty', 'Brave', 'Sunny', 'Velvet', 'Pink', 'Quiet'];
    const animal = ['Shrimp', 'Prawn', 'Krill', 'Lobster', 'Crab', 'Squid', 'Urchin', 'Oyster', 'Clam', 'Seahorse', 'Otter', 'Eel'];
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    return `${pick(adj)} ${pick(animal)}`;
  }

  // The id is per tab (two tabs on one PC are two devices); the name sticks around.
  const me = {
    id: store.get('shrimp:id', sessionStorage) || Math.random().toString(36).slice(2, 12),
    name: store.get('shrimp:name') || randomName() + (platform ? ` · ${platform}` : ''),
    kind,
  };
  store.set('shrimp:id', me.id, sessionStorage);
  store.set('shrimp:name', me.name);

  // ---------- state ----------

  const state = {
    code: null,
    peers: [],
    target: 'all',
    info: null,
    ip: null,
    es: null,
    seen: new Set(),
  };

  // ---------- helpers ----------

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('on'), 2400);
  }

  function bytes(n) {
    if (n < 1024) return `${n} B`;
    const u = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
  }

  function ext(name) {
    const m = /\.([a-z0-9]{1,5})$/i.exec(name);
    return m ? m[1] : 'file';
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API needs https or localhost; fall back for LAN addresses.
      const ta = el('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('Copied');
  }

  const isLocalHost = (h) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  const api = (p, params) => `/api/${p}?` + new URLSearchParams({ code: state.code, ...params });

  // ---------- views ----------

  function show(view) {
    $('#home').hidden = view !== 'home';
    $('#room').hidden = view !== 'room';
  }

  // ---------- code input ----------

  const codeInput = $('#code');
  const codebox = $('#codebox');
  const cells = [...codebox.querySelectorAll('.cells span')];

  function renderCells() {
    const v = codeInput.value;
    cells.forEach((c, i) => {
      c.textContent = v[i] || '';
      c.classList.toggle('active', i === Math.min(v.length, 5));
    });
  }
  codeInput.addEventListener('focus', () => codebox.classList.add('focus'));
  codeInput.addEventListener('blur', () => codebox.classList.remove('focus'));
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
    $('#join-err').hidden = true;
    renderCells();
    if (codeInput.value.length === 6) join(codeInput.value);
  });
  renderCells();

  function joinError(msg) {
    const e = $('#join-err');
    e.textContent = msg;
    e.hidden = false;
    codebox.classList.remove('bad');
    void codebox.offsetWidth;
    codebox.classList.add('bad');
  }

  // ---------- session ----------

  $('#start').addEventListener('click', async () => {
    const btn = $('#start');
    btn.disabled = true;
    try {
      const r = await fetch('/api/room', { method: 'POST' });
      const { code } = await r.json();
      await join(code);
    } catch {
      toast("Couldn't reach the shrimp server");
    } finally {
      btn.disabled = false;
    }
  });

  async function join(code) {
    try {
      const r = await fetch('/api/room/' + encodeURIComponent(code));
      if (!r.ok) {
        joinError('No session with that code. Check the number on the other device.');
        history.replaceState(null, '', '/');
        return;
      }
    } catch {
      return joinError("Couldn't reach the shrimp server.");
    }
    state.code = code;
    codeInput.value = '';
    renderCells();
    codeInput.blur();
    history.replaceState(null, '', '/?c=' + code);
    $('#room-code').textContent = code.slice(0, 3) + ' ' + code.slice(3);
    $('#rename').textContent = me.name;
    show('room');
    connect();
    await loadInfo();
    drawQR();
  }

  function connect() {
    if (state.es) state.es.close();
    const es = new EventSource(api('events', { id: me.id, name: me.name, kind: me.kind }));
    state.es = es;
    es.addEventListener('hello', (e) => {
      const { backlog } = JSON.parse(e.data);
      backlog.sort((a, b) => a.at - b.at).forEach(incoming);
    });
    es.addEventListener('peers', (e) => {
      state.peers = JSON.parse(e.data).filter((p) => p.id !== me.id);
      if (state.target !== 'all' && !state.peers.some((p) => p.id === state.target)) state.target = 'all';
      renderTargets();
    });
    es.addEventListener('item', (e) => incoming(JSON.parse(e.data)));
    es.addEventListener('gone', () => {
      es.close();
      toast('That session has ended');
      reset();
    });
  }

  function reset() {
    if (state.es) state.es.close();
    state.es = null;
    state.code = null;
    state.peers = [];
    state.target = 'all';
    state.seen.clear();
    $('#feed').textContent = '';
    updateFeedEmpty();
    $('.pair').classList.remove('show-qr');
    $('#toggle-qr').textContent = 'Show QR code';
    history.replaceState(null, '', '/');
    show('home');
  }

  $('#leave').addEventListener('click', () => {
    fetch(api('leave', { id: me.id }), { method: 'POST', keepalive: true }).catch(() => {});
    reset();
  });

  $('#rename').addEventListener('click', () => {
    const name = (prompt('Name this device', me.name) || '').trim().slice(0, 40);
    if (!name || name === me.name) return;
    me.name = name;
    store.set('shrimp:name', name);
    $('#rename').textContent = name;
    connect(); // reconnect so everyone sees the new name
  });

  // ---------- pairing: QR + link ----------

  async function loadInfo() {
    if (state.info) return;
    try { state.info = await (await fetch('/api/info')).json(); } catch { state.info = { ips: [], port: location.port }; }
    const sel = $('#ip');
    const local = isLocalHost(location.hostname);
    state.ip = local ? state.info.ips[0] || null : location.hostname;
    $('#ip-warn').hidden = !(local && !state.info.ips.length);
    if (local && state.info.ips.length > 1) {
      sel.textContent = '';
      for (const ip of state.info.ips) sel.appendChild(new Option(`${ip}:${state.info.port}`, ip));
      sel.hidden = false;
      sel.onchange = () => { state.ip = sel.value; drawQR(); };
    }
  }

  function joinUrl() {
    const origin = isLocalHost(location.hostname) && state.ip
      ? `${location.protocol}//${state.ip}:${state.info.port}` : location.origin;
    return `${origin}/?c=${state.code}`;
  }

  function drawQR() {
    const canvas = $('#qr');
    const { size, modules } = ShrimpQR.encode(joinUrl());
    const css = 200;
    const dpr = Math.max(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = css * dpr;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, css, css);
    const q = 2;
    const m = css / (size + q * 2);
    g.fillStyle = '#0a0a0a';

    const inFinder = (x, y) => (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
    g.beginPath();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!modules[y][x] || inFinder(x, y)) continue;
        const cx = (x + q + 0.5) * m, cy = (y + q + 0.5) * m;
        g.moveTo(cx + m * 0.46, cy);
        g.arc(cx, cy, m * 0.46, 0, Math.PI * 2);
      }
    }
    g.fill();

    const rr = (x, y, w, r) => {
      g.beginPath();
      g.roundRect ? g.roundRect(x, y, w, w, r) : g.rect(x, y, w, w);
      g.fill();
    };
    for (const [fx, fy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      const x = (fx + q) * m, y = (fy + q) * m;
      g.fillStyle = '#0a0a0a'; rr(x, y, 7 * m, 2 * m);
      g.fillStyle = '#fff'; rr(x + m, y + m, 5 * m, 1.4 * m);
      g.fillStyle = '#0a0a0a'; rr(x + 2 * m, y + 2 * m, 3 * m, 0.9 * m);
    }
  }

  $('#copy-link').addEventListener('click', () => copy(joinUrl()));
  $('#room-code').addEventListener('click', () => copy(state.code));
  $('#toggle-qr').addEventListener('click', () => {
    const on = $('.pair').classList.toggle('show-qr');
    $('#toggle-qr').textContent = on ? 'Hide QR code' : 'Show QR code';
  });

  // ---------- targets ----------

  const ICON = {
    phone: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 18h2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    desktop: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 20h6M12 16.5V20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    all: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="8" cy="9" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="16.5" cy="10" r="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 19c.6-3 2.6-4.6 5-4.6s4.4 1.6 5 4.6M14 15c2.6-.6 5.4.6 6.3 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };

  function renderTargets() {
    const box = $('#targets');
    box.textContent = '';
    const has = state.peers.length > 0;
    $('#drop').classList.toggle('disabled', !has);
    $('#note').querySelector('button').disabled = !has;
    if (!has) {
      const w = el('div', 'waiting');
      w.append(el('span', 'pulse'), el('span', null, 'Waiting for another device to join…'));
      box.appendChild(w);
      return;
    }
    const chip = (id, label, icon) => {
      const b = el('button', 'chip');
      b.type = 'button';
      b.innerHTML = ICON[icon];
      b.appendChild(el('span', null, label));
      b.setAttribute('aria-pressed', String(state.target === id));
      b.addEventListener('click', () => { state.target = id; renderTargets(); });
      box.appendChild(b);
    };
    if (state.peers.length > 1) chip('all', 'Everyone', 'all');
    for (const p of state.peers) chip(p.id, p.name, p.kind);
    if (state.peers.length === 1) {
      // With a single peer, that peer is the target.
      box.querySelector('.chip').setAttribute('aria-pressed', 'true');
    }
  }

  function targetName(to) {
    if (to === 'all') return state.peers.length === 1 ? state.peers[0].name : 'everyone';
    const p = state.peers.find((x) => x.id === to);
    return p ? p.name : 'a device';
  }

  // ---------- feed ----------

  function updateFeedEmpty() {
    const any = $('#feed').children.length > 0;
    $('#feed-empty').hidden = any;
    $('#clear').hidden = !any;
  }
  $('#clear').addEventListener('click', () => { $('#feed').textContent = ''; updateFeedEmpty(); });

  function feedItem(cls) {
    const li = el('li', 'item ' + cls);
    $('#feed').prepend(li);
    updateFeedEmpty();
    return li;
  }

  function fileRow(li, name, size, thumbSrc) {
    const thumb = el('div', 'thumb');
    if (thumbSrc) {
      const img = el('img');
      img.alt = '';
      img.src = thumbSrc;
      img.onerror = () => { thumb.textContent = ext(name); };
      thumb.appendChild(img);
    } else {
      thumb.textContent = ext(name);
    }
    const meta = el('div', 'meta');
    const sub = el('div', 'sub');
    const bar = el('div', 'bar');
    const fill = el('i');
    bar.appendChild(fill);
    meta.append(el('div', 'name', name), sub, bar);
    li.append(thumb, meta);
    return { sub, fill };
  }

  function linkify(container, text) {
    const re = /(https?:\/\/[^\s<>"']+)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      container.appendChild(document.createTextNode(text.slice(last, m.index)));
      const a = el('a', null, m[1]);
      a.href = m[1];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      container.appendChild(a);
      last = m.index + m[1].length;
    }
    container.appendChild(document.createTextNode(text.slice(last)));
  }

  function textRow(li, text, subText) {
    const thumb = el('div', 'thumb', 'note');
    const meta = el('div', 'meta');
    const body = el('div', 'note-text');
    linkify(body, text);
    meta.append(el('div', 'sub', subText), body);
    const btn = el('button', 'btn ghost small', 'Copy');
    btn.type = 'button';
    btn.addEventListener('click', () => copy(text));
    li.append(thumb, meta, btn);
  }

  function incoming(item) {
    if (state.seen.has(item.id)) return;
    state.seen.add(item.id);
    if (item.type === 'text') {
      textRow(feedItem('in text'), item.text, `from ${item.fromName}`);
      if (document.hidden) notify(`${item.fromName} sent a note`);
      return;
    }
    const href = api('file', { id: item.id });
    const isImg = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(item.mime) && item.size < 20 * 1024 * 1024;
    const li = feedItem('in done');
    const { sub } = fileRow(li, item.name, item.size, isImg ? href + '&inline=1' : null);
    sub.innerHTML = '';
    sub.append(el('span', 'dir', '↓ '), document.createTextNode(`${bytes(item.size)} · from ${item.fromName}`));
    const a = el('a', 'btn small primary', 'Save');
    a.href = href;
    a.download = item.name;
    li.appendChild(a);
    if (document.hidden) notify(`${item.fromName} sent ${item.name}`);
    else toast(`${item.fromName} sent ${item.name}`);
  }

  function notify(msg) {
    document.title = '• shrimp';
    toast(msg);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = 'shrimp'; });

  // ---------- sending ----------

  const queue = [];
  let active = 0;
  const MAX_PARALLEL = 2;

  function sendFiles(files) {
    if (!state.code) return;
    if (!state.peers.length) return toast('No one else is here yet');
    const to = state.peers.length === 1 ? state.peers[0].id : state.target;
    for (const file of files) {
      const li = feedItem('out');
      const isImg = /^image\//.test(file.type) && file.size < 20 * 1024 * 1024;
      const ui = fileRow(li, file.name, file.size, isImg ? URL.createObjectURL(file) : null);
      ui.sub.textContent = `Waiting… · to ${targetName(to)}`;
      const cancel = el('button', 'btn ghost small', 'Cancel');
      cancel.type = 'button';
      li.appendChild(cancel);
      const job = { file, to, li, ui, cancel, xhr: null, cancelled: false };
      cancel.addEventListener('click', () => {
        job.cancelled = true;
        if (job.xhr) job.xhr.abort();
        finish(job, 'Cancelled');
      });
      queue.push(job);
    }
    pump();
  }

  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      const job = queue.shift();
      if (job.cancelled) continue;
      active++;
      upload(job).finally(() => { active--; pump(); });
    }
  }

  function finish(job, msg, ok) {
    job.li.classList.add(ok ? 'done' : 'failed');
    job.cancel.remove();
    job.ui.sub.innerHTML = '';
    job.ui.sub.append(el('span', 'dir', ok ? '↑ ' : '× '), document.createTextNode(msg));
  }

  function upload(job) {
    return new Promise((resolve) => {
      const { file, ui } = job;
      const xhr = new XMLHttpRequest();
      job.xhr = xhr;
      const started = performance.now();
      xhr.open('POST', api('upload', { from: me.id, to: job.to }));
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.setRequestHeader('X-File-Type', file.type || 'application/octet-stream');
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const pct = e.loaded / e.total;
        const secs = (performance.now() - started) / 1000;
        const speed = secs > 0.3 ? ` · ${bytes(e.loaded / secs)}/s` : '';
        ui.fill.style.width = (pct * 100).toFixed(1) + '%';
        ui.sub.textContent = `${bytes(e.loaded)} of ${bytes(e.total)}${speed}`;
      };
      xhr.onload = () => {
        if (xhr.status === 200) finish(job, `${bytes(file.size)} · sent to ${targetName(job.to)}`, true);
        else {
          let msg = 'Failed';
          try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
          finish(job, msg);
        }
        resolve();
      };
      xhr.onerror = () => { if (!job.cancelled) finish(job, 'Connection lost'); resolve(); };
      xhr.onabort = () => resolve();
      xhr.send(file);
    });
  }

  const fileInput = $('#file');
  fileInput.addEventListener('change', () => {
    sendFiles([...fileInput.files]);
    fileInput.value = '';
  });

  // Drag and drop anywhere on the page.
  const veil = $('#dropveil');
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragenter', (e) => {
    if (!state.code || !hasFiles(e)) return;
    e.preventDefault();
    if (++dragDepth === 1) veil.classList.add('on');
  });
  addEventListener('dragover', (e) => { if (state.code && hasFiles(e)) e.preventDefault(); });
  addEventListener('dragleave', () => { if (dragDepth && --dragDepth === 0) veil.classList.remove('on'); });
  addEventListener('drop', (e) => {
    if (!state.code || !hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    veil.classList.remove('on');
    sendFiles([...e.dataTransfer.files]);
  });

  // Paste files (e.g. screenshots) straight in.
  addEventListener('paste', (e) => {
    if (!state.code || !e.clipboardData) return;
    const files = [...e.clipboardData.files];
    if (files.length) { e.preventDefault(); sendFiles(files); }
  });

  $('#note').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#note-text');
    const text = input.value.trim();
    if (!text || !state.peers.length) return;
    const to = state.peers.length === 1 ? state.peers[0].id : state.target;
    input.value = '';
    try {
      const r = await fetch(api('text', { from: me.id, to }), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!r.ok) throw new Error();
      textRow(feedItem('out text done'), text, `to ${targetName(to)}`);
    } catch {
      input.value = text;
      toast("Couldn't send that note");
    }
  });

  // ---------- boot ----------

  const fromUrl = new URLSearchParams(location.search).get('c');
  if (fromUrl && /^\d{6}$/.test(fromUrl)) join(fromUrl);
  else show('home');
})();
