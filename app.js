(() => {
  const KEY = 'summit.v1';
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const MONTHS_S = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const WD = ['S','M','T','W','T','F','S'];
  const WD_L = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3L13 4.5"/></svg>';
  const MARK = '<svg viewBox="0 0 512 512"><path d="M96 352 L224 176 L288 264 L336 208 L416 352" fill="none" stroke="currentColor" stroke-width="34" stroke-linejoin="round" stroke-linecap="round"/><circle cx="224" cy="176" r="24" fill="#e39a3a"/></svg>';
  const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>';

  const $ = (id) => document.getElementById(id);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const pad = (n) => String(n).padStart(2, '0');
  const key = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const dateFromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const keyOf = (d) => key(d.getFullYear(), d.getMonth(), d.getDate());
  const todayKey = () => keyOf(new Date());
  const shift = (k, days) => { const d = dateFromKey(k); d.setDate(d.getDate() + days); return keyOf(d); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = (s) => String(s || '').trim().toLowerCase();
  const initialOf = (name) => ((name || '').trim()[0] || 'S').toUpperCase();

  // ---- state (your profile) ----
  let state = load();
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && Array.isArray(s.habits) && s.checks) return fill(s);
    } catch (_) {}
    return fill({ habits: [{ id: uid(), name: 'Gym' }, { id: uid(), name: 'Sober' }], checks: {} });
  }
  function fill(s) { s.name ||= ''; s.bio ||= ''; s.posts ||= []; if (!Array.isArray(s.sports)) s.sports = []; if (!s.todos || typeof s.todos !== 'object') s.todos = {}; if (!Array.isArray(s.letters)) s.letters = []; if (s.demo === undefined) s.demo = true; if (s.showSports === undefined) s.showSports = false; if (s.showTotals === undefined) s.showTotals = true; if (!['year', 'all'].includes(s.totalsRange)) s.totalsRange = 'all'; if (!s.shareStyles || typeof s.shareStyles !== 'object') s.shareStyles = {}; if (!['card', 'clear'].includes(s.shareMode)) s.shareMode = 'card'; if (s.following !== null && !Array.isArray(s.following)) s.following = null; if (!s.notes || typeof s.notes !== 'object') s.notes = {}; s.id = 'me';
    for (const h of s.habits) {
      if (h.kind === undefined && /^(weight|body ?weight)$/i.test(h.name || '') && !Object.keys(s.checks || {}).some((k) => s.checks[k] && s.checks[k][h.id])) { h.kind = 'num'; h.unit = 'lb'; }
    }
    return s; }

  // ---- photo + backup store (IndexedDB) ----
  const photos = {
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('summit', 2);
        r.onupgradeneeded = () => {
          const d = r.result;
          if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos');
          if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    },
    async tx(store, mode, fn) {
      const d = await this.open();
      return new Promise((res, rej) => {
        const t = d.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => res(req && req.result);
        t.onerror = () => rej(t.error);
      });
    },
    put(k, v) { return this.tx('photos', 'readwrite', (s) => s.put(v, k)); },
    get(k) { return this.tx('photos', 'readonly', (s) => s.get(k)); },
    del(k) { return this.tx('photos', 'readwrite', (s) => s.delete(k)); },
  };

  // Two copies: localStorage (fast, synchronous) and IndexedDB (separate store).
  // Code updates never touch either. If localStorage ever comes back empty, the IndexedDB copy restores it.
  function save() {
    const json = JSON.stringify(state);
    localStorage.setItem(KEY, json);
    photos.tx('meta', 'readwrite', (s) => s.put(json, 'state')).catch(() => {});
    scheduleBackup();
  }

  // ---- auto-backup to a folder on this computer (Chrome / Edge desktop) ----
  // One file per day (summit-YYYY-MM-DD.json), overwritten through the day, last 30 kept.
  // A wiped log can only ever overwrite today's file; earlier days stay intact.
  const canBackup = typeof window.showDirectoryPicker === 'function';
  let backupDir = null, backupT = 0, backupState = 'off';
  const BACKUP_AT = 'summit.backupAt';
  function scheduleBackup() {
    if (!backupDir) return;
    clearTimeout(backupT);
    backupT = setTimeout(writeBackup, 1500);
  }
  async function backupPermission(ask) {
    if (!backupDir) return 'off';
    const opts = { mode: 'readwrite' };
    let p = await backupDir.queryPermission(opts);
    if (p !== 'granted' && ask) p = await backupDir.requestPermission(opts);
    return p;
  }
  async function writeBackup() {
    try {
      if ((await backupPermission(false)) !== 'granted') { backupState = 'paused'; renderBackupRow(); return; }
      const name = `summit-${todayKey()}.json`;
      const fh = await backupDir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(JSON.stringify(state, null, 2));
      await w.close();
      try { localStorage.setItem(BACKUP_AT, String(Date.now())); } catch (_) {}
      backupState = 'on';
      const cutoff = `summit-${shift(todayKey(), -30)}.json`;
      for await (const [n] of backupDir.entries()) {
        if (/^summit-\d{4}-\d{2}-\d{2}\.json$/.test(n) && n < cutoff) await backupDir.removeEntry(n).catch(() => {});
      }
    } catch (err) { console.error(err); backupState = 'error'; }
    renderBackupRow();
  }
  async function loadBackupDir() {
    if (!canBackup) return;
    try {
      backupDir = (await photos.tx('meta', 'readonly', (st) => st.get('backupDir'))) || null;
      if (!backupDir) return;
      backupState = (await backupPermission(false)) === 'granted' ? 'on' : 'paused';
      renderBackupRow();
      if (backupState === 'on') writeBackup();
    } catch (_) {}
  }
  async function chooseBackupDir() {
    try {
      const dir = await window.showDirectoryPicker({ id: 'summit-backup', mode: 'readwrite', startIn: 'documents' });
      backupDir = dir;
      await photos.tx('meta', 'readwrite', (st) => st.put(dir, 'backupDir'));
      await writeBackup();
    } catch (err) { if (err && err.name !== 'AbortError') alert('Could not use that folder.'); }
  }
  async function resumeBackup() {
    if ((await backupPermission(true)) === 'granted') writeBackup();
  }
  function renderBackupRow() {
    const row = $('backupRow');
    if (!row) return;
    row.hidden = !canBackup;
    if (!canBackup) return;
    let at = 0; try { at = +localStorage.getItem(BACKUP_AT) || 0; } catch (_) {}
    const when = at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    const msg = !backupDir ? 'Saves a dated copy of your log to a folder on this computer after every change.'
      : backupState === 'paused' ? 'Paused. Chrome needs your OK again to keep writing to the folder.'
      : backupState === 'error' ? 'The last backup failed. Pick the folder again.'
      : `On · ${backupDir.name}${when ? ' · last saved ' + when : ''}`;
    $('backupMsg').textContent = msg;
    $('backupBtn').textContent = !backupDir || backupState === 'error' ? 'Choose folder' : backupState === 'paused' ? 'Resume' : 'Change';
    row.classList.toggle('on', !!backupDir && backupState === 'on');
  }
  async function restoreIfEmpty() {
    if (localStorage.getItem(KEY)) return;
    try {
      const json = await photos.tx('meta', 'readonly', (s) => s.get('state'));
      if (!json) return;
      const s = JSON.parse(json);
      if (!s || !Array.isArray(s.habits)) return;
      state = fill(s); localStorage.setItem(KEY, json);
      render(); scrollToToday(false);
    } catch (_) {}
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const urlCache = new Map();
  async function photoUrl(id) {
    if (urlCache.has(id)) return urlCache.get(id);
    const blob = await photos.get(id).catch(() => null);
    const url = blob ? URL.createObjectURL(blob) : null;
    urlCache.set(id, url);
    return url;
  }
  function loadImage(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  }
  async function compressPhoto(file, max = 1440) {
    const src = URL.createObjectURL(file);
    try {
      const img = await loadImage(src);
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    } finally { URL.revokeObjectURL(src); }
  }

  // ---- stats (profile-aware) ----
  const isDoneIn = (checks, hid, k) => { const v = checks[k] && checks[k][hid]; return v !== undefined && v !== false && v !== null; };
  const isDone = (hid, k) => isDoneIn(state.checks, hid, k);
  function setDone(hid, k, on) {
    if (on) { (state.checks[k] ||= {})[hid] = true; }
    else if (state.checks[k]) { delete state.checks[k][hid]; if (!Object.keys(state.checks[k]).length) delete state.checks[k]; }
    save();
  }
  const isNum = (h) => !!h && h.kind === 'num';
  const valueOf = (hid, k) => { const v = state.checks[k] && state.checks[k][hid]; return typeof v === 'number' ? v : null; };
  // Fits a number inside the 26px box: 163, 1.5, 12k. The full value shows in the sheet and tooltip.
  function fmtCell(v) {
    const a = Math.abs(v);
    if (a >= 1000) return (Math.round(v / 100) / 10).toString().replace(/\.0$/, '') + 'k';
    if (a >= 100) return String(Math.round(v));
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
  }
  const fmtVal = (v) => (v === null || v === undefined ? '' : Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10));
  function setValue(hid, k, v) {
    if (typeof v === 'number' && isFinite(v)) { (state.checks[k] ||= {})[hid] = v; }
    else if (state.checks[k]) { delete state.checks[k][hid]; if (!Object.keys(state.checks[k]).length) delete state.checks[k]; }
    save();
  }
  function latestValue(hid, upTo = todayKey()) {
    const keys = Object.keys(state.checks).filter((k) => k <= upTo && typeof state.checks[k][hid] === 'number').sort();
    return keys.length ? { k: keys[keys.length - 1], v: state.checks[keys[keys.length - 1]][hid] } : null;
  }
  function firstValueInMonth(hid, y, m) {
    const p = key(y, m, 1), q = key(y, m, 31);
    const keys = Object.keys(state.checks).filter((k) => k >= p && k <= q && typeof state.checks[k][hid] === 'number').sort();
    return keys.length ? state.checks[keys[0]][hid] : null;
  }
  function streakAtIn(checks, hid, endKey) {
    let k = endKey;
    if (!isDoneIn(checks, hid, k)) k = shift(k, -1);   // today still open; count from yesterday
    let n = 0;
    while (isDoneIn(checks, hid, k)) { n++; k = shift(k, -1); }
    return n;
  }
  const streakAt = (hid, endKey) => streakAtIn(state.checks, hid, endKey);
  const currentStreak = (hid) => streakAt(hid, todayKey());
  function bestStreak(hid, checks = state.checks) {
    const days = Object.keys(checks).filter((k) => checks[k][hid]).sort();
    let best = 0, run = 0, prev = null;
    for (const k of days) {
      run = prev && shift(prev, 1) === k ? run + 1 : 1;
      if (run > best) best = run;
      prev = k;
    }
    return best;
  }
  function monthCount(hid, y, m, checks = state.checks) {
    let n = 0;
    const days = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= days; d++) if (isDoneIn(checks, hid, key(y, m, d))) n++;
    return n;
  }
  const totalCount = (hid) => Object.keys(state.checks).filter((k) => state.checks[k][hid]).length;
  const activeDays = () => Object.keys(state.checks).filter((k) => Object.keys(state.checks[k]).length).length;
  function activeDaysSinceIn(checks, days) {
    const from = shift(todayKey(), -days);
    return Object.keys(checks).filter((k) => k >= from && Object.keys(checks[k]).length).length;
  }
  function weekKeys() {
    const t = new Date();
    const dow = (t.getDay() + 6) % 7; // Mon = 0
    const mon = new Date(t); mon.setDate(t.getDate() - dow);
    return Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return keyOf(d); });
  }

  // ---- other people ----
  // Until there are accounts, a few demo athletes with generated logs. They go through the
  // same profile shape { id, name, habits, checks, posts } that real followed users will.
  function seeded(seed) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }
  function makeDemo(id, name, bio, lines, probs, captions, seed, followsYou) {
    const rnd = seeded(seed);
    const habits = lines.map((n, i) => ({ id: `${id}-${i}`, name: n }));
    const checks = {};
    const tk = todayKey();
    for (let i = 1; i <= 45; i++) {
      const k = shift(tk, -i);
      habits.forEach((h, j) => { if (rnd() < probs[j]) (checks[k] ||= {})[h.id] = true; });
    }
    habits.forEach((h, j) => { if (rnd() < probs[j] * 0.6) (checks[tk] ||= {})[h.id] = true; });
    const posts = [];
    for (let i = 0; i < 12 && posts.length < 3; i++) {
      const k = shift(tk, -i);
      const done = habits.filter((h) => isDoneIn(checks, h.id, k));
      if (!done.length || rnd() > 0.55) continue;
      posts.push({ id: `${id}-p${i}`, author: id, ts: Date.now() - i * 864e5 - Math.floor(rnd() * 8 * 36e5), day: k,
        caption: captions[posts.length % captions.length], habits: done.map((h) => h.id), photo: null,
        streaks: Object.fromEntries(done.map((h) => [h.id, streakAtIn(checks, h.id, k)])) });
    }
    return { id, name, bio, demo: true, followsYou: !!followsYou, habits, checks, posts };
  }
  const DEMO = [
    makeDemo('maya', 'Maya', 'Marathon block. Miles before coffee.', ['Run', 'Mobility'], [0.8, 0.5], ['Easy miles, legs felt fresh.', 'Tempo day. Humid.', 'Long run done.'], 11, true),
    makeDemo('dre', 'Dre', 'Lift heavy, eat clean.', ['Lift', 'Protein'], [0.75, 0.65], ['Pull day. Grip gave out first.', 'PR on squat.', 'Deload, still showed up.'], 23, false),
    makeDemo('jules', 'Jules', 'Open water season.', ['Swim', 'Sober'], [0.6, 0.92], ['Early laps.', '2k in the lake.', 'Drills only.'], 37, true),
    makeDemo('kofi', 'Kofi', 'Hoops and sleep.', ['Hoop', 'Sleep by 11'], [0.7, 0.5], ['Pickup run, lost twice.', 'Shooting drills.', 'Full court, finally.'], 41, false),
  ];
  const people = () => (state.demo === false ? [] : DEMO);
  // Following: null means "everyone available" until the first unfollow materializes the list.
  const isFollowing = (id) => (state.following ? state.following.includes(id) : true);
  function toggleFollow(id) {
    if (!state.following) state.following = people().map((p) => p.id);
    state.following = isFollowing(id) ? state.following.filter((x) => x !== id) : [...state.following, id];
    save();
  }
  const following = () => people().filter((p) => isFollowing(p.id));
  const followers = () => people().filter((p) => p.followsYou);
  const profileOf = (id) => (!id || id === 'me' ? state : people().find((p) => p.id === id) || null);
  const habitIn = (profile, id) => profile && profile.habits.find((x) => x.id === id);
  const habitById = (id) => habitIn(state, id);
  const displayName = (p) => (p.id === 'me' ? (state.name || '').trim() || 'You' : p.name);

  // ---- navigation ----
  let screen = 'home';
  function go(name) {
    if (name === 'new') { openPost(); return; }
    screen = name;
    document.body.dataset.screen = name;
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.id === 'screen-' + name);
    const tab = name === 'letter' ? 'profile' : name;
    for (const b of document.querySelectorAll('.tabbar [data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
    if (name === 'feed') renderFeed();
    if (name === 'profile') { renderProfile(); renderTotals(); }
    if (name === 'letter') renderLetter();
    if (name === 'daily') renderDaily();
    window.scrollTo({ top: 0 });
  }
  document.querySelector('.tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) go(b.dataset.tab);
  });

  // ---- home ----
  const now = new Date();
  let view = { y: now.getFullYear(), m: now.getMonth() };

  function renderTop() {
    const n = (state.name || '').trim();
    const initial = initialOf(n);
    $('avatarBtn').textContent = initial;
    $('profileAvatar').textContent = initial;
    const streaks = state.habits.map((h) => currentStreak(h.id));
    const top = Math.max(0, ...streaks);
    const who = n ? `, ${esc(n)}` : '';
    $('hero').innerHTML = heroLine(top, who);
  }

  // One line a day, picked by the date so it holds all day and changes at midnight.
  const HERO = {
    empty: ['Start with one line{who}.<br>Keep it every day.'],
    start: [
      'Progress is power{who}.<br>Let\'s lock in.',
      'Day one or one day{who}.<br>Pick.',
      'Show up{who}.<br>The rest follows.',
      'No perfect day{who}.<br>Just today.',
      'Small reps{who}.<br>Big season.',
      'Start ugly{who}.<br>Finish anyway.',
      'Nobody\'s watching{who}.<br>Do it anyway.',
      'You don\'t need motivation{who}.<br>You need a start.',
      'Make it boring{who}.<br>Boring wins.',
      'One check today{who}.<br>That\'s the whole job.',
      'Energy comes after{who}.<br>Move first.',
      'Earn the shower{who}.<br>Then earn the rest.',
      'Future you is watching{who}.<br>Give them something.',
      'Hard now{who}.<br>Easy later.',
    ],
    run: [
      'Momentum is real{who}.<br>Keep the chain.',
      'You\'re in it now{who}.<br>Stay in it.',
      'Consistency is the flex{who}.<br>Keep flexing.',
      'The chain holds{who}.<br>Don\'t be the weak link.',
      'Rhythm found{who}.<br>Protect it.',
      'Quiet work{who}.<br>Loud results later.',
      'Stack another one{who}.<br>Same as yesterday.',
      'This is the part that counts{who}.<br>Nobody claps yet.',
      'Discipline is a streak{who}.<br>Yours is alive.',
      'Don\'t negotiate{who}.<br>Just check the box.',
      'Good days build{who}.<br>Keep building.',
      'The habit is forming{who}.<br>Feed it.',
      'Tired is fine{who}.<br>Done is better.',
      'Keep the promise{who}.<br>The one you made to yourself.',
    ],
    deep: [
      '{top} days deep{who}.<br>Don\'t blink now.',
      '{top} straight{who}.<br>Most people quit by now.',
      '{top} days{who}.<br>This is who you are now.',
      'The streak is {top}{who}.<br>So is the standard.',
      '{top} and counting{who}.<br>Boring. Beautiful.',
      '{top} in a row{who}.<br>Zero is a long way back.',
      'Still here at {top}{who}.<br>Of course you are.',
      '{top} days{who}.<br>Act like you\'ve been here.',
      '{top} deep{who}.<br>The chain is the trophy.',
      'Day {top}{who}.<br>Same job. Do it again.',
      '{top} days{who}.<br>Nobody gave you this.',
      '{top} straight{who}.<br>Guard it like it\'s fragile.',
    ],
  };
  function heroLine(top, who) {
    const pool = !state.habits.length ? HERO.empty : top >= 14 ? HERO.deep : top >= 5 ? HERO.run : HERO.start;
    const dayNum = Math.round(dateFromKey(todayKey()).getTime() / 864e5);
    const line = pool[dayNum % pool.length];
    return line.replace(/\{who\}/g, who).replace(/\{top\}/g, top);
  }

  function renderCards() {
    const wk = weekKeys();
    const tk = todayKey();
    const t = new Date();
    const daysInMonth = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    let html = '';
    for (const h of state.habits) {
      const done = wk.filter((k) => isDone(h.id, k)).length;
      const mdone = monthCount(h.id, t.getFullYear(), t.getMonth());
      const s = currentStreak(h.id);
      const segs = wk.map((k) => `<i class="${isDone(h.id, k) ? 'on' : k > tk ? 'future' : ''}"></i>`).join('');
      if (isNum(h)) {
        const last = latestValue(h.id);
        const first = firstValueInMonth(h.id, t.getFullYear(), t.getMonth());
        const diff = last && first !== null ? Math.round((last.v - first) * 10) / 10 : 0;
        const unit = esc(h.unit || '');
        const tag = last && diff ? `${diff > 0 ? '&#9650; +' : '&#9660; '}${fmtVal(diff)}${unit ? ' ' + unit : ''} this month` : (last ? 'holding' : 'no entry yet');
        html += `<button class="card" data-card="${h.id}">
        <span class="label">${esc(h.name) || 'Untitled'}</span>
        <div class="segs">${segs}</div>
        <div class="meta"><span><b>${last ? fmtVal(last.v) : '&#8212;'}</b>${last && unit ? `<span class="unit">${unit}</span>` : ''}</span><span class="streak-tag">${tag}</span></div>
        <div class="meta sub"><span><b>${mdone}</b> / ${daysInMonth} logged</span></div>
      </button>`;
        continue;
      }
      html += `<button class="card" data-card="${h.id}">
        <span class="label">${esc(h.name) || 'Untitled'}</span>
        <div class="segs">${segs}</div>
        <div class="meta"><span><b>${done}</b> / 7 this week</span><span class="streak-tag">${s ? '&#9650; ' + s + ' streak' : 'no streak'}</span></div>
        <div class="meta sub"><span><b>${mdone}</b> / ${daysInMonth} this month</span></div>
      </button>`;
    }
    html += '<button class="card add-card" id="addCard">+ New line</button>';
    $('cards').innerHTML = html;
  }

  function renderGrid() {
    $('monthName').textContent = MONTHS[view.m];
    $('yearName').textContent = view.y;
    const wrap = $('gridWrap');
    const days = new Date(view.y, view.m + 1, 0).getDate();
    const tk = todayKey();

    if (!state.habits.length) {
      wrap.innerHTML = '<div class="empty">Nothing here yet. Add a line below.</div>';
      return;
    }
    if (!$('grid')) wrap.innerHTML = '<table class="grid" id="grid" aria-label="Habit grid"></table>';

    let head = '<thead><tr><th class="name">' + MONTHS_S[view.m] + '</th>';
    for (let d = 1; d <= days; d++) {
      const k = key(view.y, view.m, d);
      const dow = new Date(view.y, view.m, d).getDay();
      const cls = ['day', (dow === 0 || dow === 6) && 'weekend', k === tk && 'today'].filter(Boolean).join(' ');
      head += `<th class="${cls}">${d}<small>${WD[dow]}</small></th>`;
    }
    head += '<th class="streak">Streak</th><th class="total">Done</th></tr></thead>';

    let body = '<tbody>';
    for (const h of state.habits) {
      body += `<tr data-row="${h.id}"><th class="name"><button data-edit="${h.id}" title="${esc(h.name || 'Untitled')}${h.desc ? ' — ' + esc(h.desc) : ''}">${esc(h.name) || 'Untitled'}</button></th>`;
      for (let d = 1; d <= days; d++) {
        const k = key(view.y, view.m, d);
        const on = isDone(h.id, k);
        const future = k > tk;
        if (isNum(h)) {
          const raw = state.checks[k] && state.checks[k][h.id];
          const marked = raw !== undefined && raw !== false;
          const isN = typeof raw === 'number';
          const inner = isN ? `<b class="n">${fmtCell(raw)}</b>` : CHECK;
          const nt = noteOf(h.id, k);
          const tip = (isN ? `${esc(h.name)} ${d}: ${fmtVal(raw)}${h.unit ? ' ' + esc(h.unit) : ''}` : `${esc(h.name)} ${d}`) + (nt ? ` \u2014 ${esc(nt)}` : '');
          body += `<td class="${k === tk ? 'today' : ''}"><button class="cell num${future ? ' future' : ''}${isN ? ' has-n' : ''}" data-h="${h.id}" data-k="${k}" aria-pressed="${marked}" aria-label="${tip}" title="${tip}"><span class="dot">${inner}</span></button></td>`;
          continue;
        }
        body += `<td class="${k === tk ? 'today' : ''}"><button class="cell${future ? ' future' : ''}" data-h="${h.id}" data-k="${k}" aria-pressed="${on}" aria-label="${esc(h.name)} ${d}"><span class="dot">${CHECK}</span></button></td>`;
      }
      const s = currentStreak(h.id);
      body += `<td class="streak${s ? '' : ' zero'}">${s ? '<span class="flame">&#9650;</span>' : ''}${s}</td>`;
      body += `<td class="total">${monthCount(h.id, view.y, view.m)}</td></tr>`;
    }
    body += '</tbody>';
    $('grid').innerHTML = head + body;
  }

  // ---- your totals: ranked bars, one per line ----
  function rangeTest() {
    const tk = todayKey();
    if (state.totalsRange === 'year') { const y = tk.slice(0, 4); return (k) => k.startsWith(y) && k <= tk; }
    return (k) => k <= tk;
  }
  const TOTAL_LISTS = ['totals', 'pTotals'];
  function setTotalsHTML(html) { for (const id of TOTAL_LISTS) $(id).innerHTML = html; }
  const onProfile = (h) => !h.hideOnProfile;
  function renderTotals() {
    $('profileTotals').hidden = state.showTotals === false;
    for (const b of document.querySelectorAll('.totals .range [data-range]')) {
      const on = b.dataset.range === state.totalsRange;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    }
    if (!state.habits.length) { setTotalsHTML('<div class="tot-empty">Add a line to start counting.</div>'); return; }
    const inRange = rangeTest();
    const keys = Object.keys(state.checks).filter(inRange);
    const rows = state.habits.map((h, i) => ({ h, i, n: keys.filter((k) => state.checks[k][h.id] !== undefined && state.checks[k][h.id] !== false).length }));
    rows.sort((a, b) => b.n - a.n || a.i - b.i);
    const word = state.totalsRange === 'year' ? 'this year' : 'all time';
    const html = (list) => {
      if (!list.length) return '<div class="tot-empty">No lines are shown here. Turn some on in Account and settings.</div>';
      const max = Math.max(1, ...list.map((r) => r.n));
      return list.map(({ h, n }) => {
      const unit = isNum(h) ? 'logged' : n === 1 ? 'day' : 'days';
      const tip = `${h.name || 'Untitled'}: ${n} ${isNum(h) ? 'days logged' : unit} ${word}` + (isNum(h) ? '' : ` · best streak ${bestStreak(h.id)}`);
      return `<button class="tot-row${n ? '' : ' zero'}" data-tot="${h.id}" title="${esc(tip)}" aria-label="${esc(tip)}">
        <div class="tot-top"><span class="tot-name">${esc(h.name) || 'Untitled'}</span><span class="tot-num"><b>${n}</b>${unit}</span></div>
        <div class="tot-track"><i style="width:${(n / max) * 100}%"></i></div>
      </button>`;
      }).join('');
    };
    $('totals').innerHTML = html(rows);
    $('pTotals').innerHTML = html(rows.filter((r) => onProfile(r.h)));
  }
  for (const sec of document.querySelectorAll('.totals')) {
    sec.addEventListener('click', (e) => {
      const b = e.target.closest('[data-range]');
      if (b) {
        if (b.dataset.range !== state.totalsRange) { state.totalsRange = b.dataset.range; save(); renderTotals(); }
        return;
      }
      const r = e.target.closest('[data-tot]');
      if (r) openSheet(r.dataset.tot);
    });
  }

  // ---- top 3 for today ----
  function todayTodos() {
    const tk = todayKey();
    const list = (state.todos[tk] ||= []);
    while (list.length < 3) list.push({ text: '', done: false });
    return list;
  }
  function renderTop3() {
    const list = todayTodos();
    const done = list.filter((t) => t.text.trim() && t.done).length;
    $('top3Count').textContent = `${done} / 3`;
    $('top3').innerHTML = list.map((t, i) => `<div class="todo${t.done && t.text.trim() ? ' done' : ''}">
      <span class="num">${i + 1}</span>
      <button class="tick" data-todo-toggle="${i}" aria-label="Done">${CHECK}</button>
      <input data-todo="${i}" value="${esc(t.text)}" maxlength="60" autocomplete="off" enterkeyhint="next" placeholder="${['What matters most today?', 'Second', 'Third'][i]}">
    </div>`).join('');
  }
  function pruneTodos() {
    const cutoff = shift(todayKey(), -90);
    for (const k of Object.keys(state.todos)) if (k < cutoff) delete state.todos[k];
  }
  $('top3').addEventListener('click', (e) => {
    const b = e.target.closest('[data-todo-toggle]');
    if (!b) return;
    const list = todayTodos();
    const t = list[+b.dataset.todoToggle];
    if (!t.text.trim()) { const inp = $('top3').querySelector(`[data-todo="${b.dataset.todoToggle}"]`); if (inp) inp.focus(); return; }
    t.done = !t.done;
    if (navigator.vibrate) navigator.vibrate(8);
    pruneTodos(); save(); renderTop3();
  });
  $('top3').addEventListener('input', (e) => {
    const inp = e.target.closest('[data-todo]');
    if (!inp) return;
    const list = todayTodos();
    const t = list[+inp.dataset.todo];
    t.text = inp.value;
    if (!t.text.trim()) t.done = false;
    inp.closest('.todo').classList.toggle('done', t.done && !!t.text.trim());
    pruneTodos(); save();
    const done = list.filter((x) => x.text.trim() && x.done).length;
    $('top3Count').textContent = `${done} / 3`;
  });
  $('top3').addEventListener('keydown', (e) => {
    const inp = e.target.closest('[data-todo]');
    if (!inp || e.key !== 'Enter') return;
    e.preventDefault();
    const next = $('top3').querySelector(`[data-todo="${+inp.dataset.todo + 1}"]`);
    if (next) next.focus(); else inp.blur();
  });

  function render() {
    renderTop(); renderCards(); renderGrid(); renderTop3(); renderTotals();
    if (screen === 'feed') renderFeed();
    if (screen === 'profile') renderProfile();
    if (screen === 'letter') renderLetter();
    if (screen === 'daily') renderDaily();
  }

  // ---- letter to yourself: sealed for one year ----
  const LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>';
  const longDate = (ts) => { const d = new Date(ts); return `${MONTHS_S[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };
  function oneYearFrom(ts) { const d = new Date(ts); d.setFullYear(d.getFullYear() + 1); return d.getTime(); }
  let letterPick = 'new'; // 'new' or a letter id chosen in the dropdown
  function renderLetter() {
    const wrap = $('letterWrap');
    const now = Date.now();
    const letters = state.letters.slice().sort((a, b) => b.ts - a.ts);
    if (letterPick !== 'new' && !letters.some((l) => l.id === letterPick)) letterPick = 'new';

    // Dropdown: every letter, grouped by the year it was written.
    const years = [...new Set(letters.map((l) => new Date(l.ts).getFullYear()))];
    let pick = `<div class="letter-bar"><select id="letterPick" aria-label="Your letters"><option value="new"${letterPick === 'new' ? ' selected' : ''}>New letter</option>`;
    for (const y of years) {
      pick += `<optgroup label="${y}">`;
      for (const l of letters.filter((x) => new Date(x.ts).getFullYear() === y)) {
        const d = new Date(l.ts);
        const unlocked = now >= l.unlockTs;
        const daysLeft = Math.max(0, Math.ceil((l.unlockTs - now) / 864e5));
        pick += `<option value="${l.id}"${letterPick === l.id ? ' selected' : ''}>${MONTHS_S[d.getMonth()]} ${d.getDate()} · ${unlocked ? 'Open' : `Sealed, ${daysLeft}d`}</option>`;
      }
      pick += '</optgroup>';
    }
    pick += `</select><span class="letter-count">${letters.length ? `${letters.length} letter${letters.length === 1 ? '' : 's'}` : ''}</span></div>`;

    let html = pick;
    const chosen = letterPick === 'new' ? null : letters.find((l) => l.id === letterPick);
    if (chosen) {
      const unlocked = now >= chosen.unlockTs;
      if (unlocked) {
        html += `<div class="letter-read">${esc(chosen.text)}<span class="from">Written ${longDate(chosen.ts)}. Opened ${longDate(now)}.</span></div>`;
      } else {
        const daysLeft = Math.max(0, Math.ceil((chosen.unlockTs - now) / 864e5));
        const pct = Math.min(100, Math.round(((now - chosen.ts) / (chosen.unlockTs - chosen.ts)) * 100));
        html += `<div class="seal"><div class="lock">${LOCK}</div><h3>Sealed</h3><p>Written ${longDate(chosen.ts)}. Opens ${longDate(chosen.unlockTs)}.</p><div class="days"><b>${daysLeft}</b><span>days left</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>
          <p class="letter-intro">It opens on its own when the day comes. Until then it stays shut.</p>`;
      }
    } else {
      const ready = letters.filter((l) => now >= l.unlockTs && !l.read);
      if (ready.length) html += `<button class="seal open" data-open-letter="${ready[0].id}"><div class="lock">${OPEN}</div><h3>A letter is ready</h3><p>Written ${longDate(ready[0].ts)}. Tap to read it.</p></button>`;
      html += `<p class="letter-intro">${letters.length ? 'Write another.' : 'Write to the you one year from now.'} Once you seal it, it locks until the same date next year. No peeking, no edits.</p>
        <textarea class="letter-paper" id="letterText" maxlength="4000" placeholder="Dear me, a year from now…"></textarea>
        <div class="letter-foot"><small id="letterOpens">Opens ${longDate(oneYearFrom(now))}</small><button class="primary" id="sealBtn">Seal for one year</button></div>`;
    }
    wrap.innerHTML = html;

    $('letterPick').onchange = (e) => { letterPick = e.target.value; markRead(); renderLetter(); };
    if (!chosen) {
      $('sealBtn').onclick = () => {
        const text = $('letterText').value.trim();
        if (!text) { $('letterText').focus(); return; }
        if (!confirm(`Seal this letter until ${longDate(oneYearFrom(Date.now()))}? You won't be able to read or change it before then.`)) return;
        const ts = Date.now();
        const l = { id: uid(), ts, unlockTs: oneYearFrom(ts), text };
        state.letters.push(l);
        save();
        letterPick = l.id;
        renderLetter();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    }
    function markRead() {
      const l = state.letters.find((x) => x.id === letterPick);
      if (l && Date.now() >= l.unlockTs && !l.read) { l.read = true; save(); }
    }
  }
  $('letterWrap').addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-letter]');
    if (b) { letterPick = b.dataset.openLetter; const l = state.letters.find((x) => x.id === letterPick); if (l) { l.read = true; save(); } renderLetter(); }
  });

  // ---- daily page: the ideas of Atomic Habits, in our own words ----
  const PAGES = [
    { t: 'One percent', lead: 'Getting one percent better today feels like nothing. That is the point.', body: ['Tiny gains compound. A habit you keep for a year does not add up, it multiplies, and the first months look flat because the curve has not bent yet.', 'The mistake is judging a habit by what it does today. Judge it by where it points.'], try: 'Pick one line on your grid and make today\'s version of it slightly harder, or slightly longer, than yesterday\'s.' },
    { t: 'Votes', lead: 'Every rep is a vote for the kind of person you are becoming.', body: ['You do not need a unanimous result. You need a majority. One check on the grid is a vote for "I am someone who trains." Missing one is a vote the other way.', 'Stop asking what you want to achieve. Ask who you want to be, then act like that person would today.'], try: 'Finish this sentence before you train: "I am the kind of person who ___." Then cast the vote.' },
    { t: 'Systems', lead: 'Goals set the direction. Systems make the progress.', body: ['Everyone who wins and everyone who loses had the same goal. The goal did not separate them. The daily system did.', 'A goal is a one-time event. A system is what you do on a Tuesday when nobody is looking.'], try: 'Write down the system behind one of your lines: when, where, and what the minimum version looks like.' },
    { t: 'The plateau', lead: 'Habits feel useless right up until they do not.', body: ['An ice cube sitting at 25 degrees does nothing as the room warms to 26, 27, 31. Then at 32 it melts. All the earlier degrees mattered. They just had no visible result.', 'If your streak feels pointless, you are probably in the warming phase.'], try: 'Look at your longest streak on the grid. Keep it one more day without asking what it is doing for you.' },
    { t: 'Make it obvious', lead: 'You do not decide to do most of what you do. You respond to cues.', body: ['The gym bag by the door is a cue. The running shoes under the desk are a cue. The phone on the pillow is a cue too.', 'Design the cues and the decision is already made.'], try: 'Tonight, put the first thing you need for tomorrow\'s session where you cannot miss it.' },
    { t: 'Stacking', lead: 'Attach the new habit to one you already never miss.', body: ['"After I pour my coffee, I will stretch for two minutes." The old habit becomes the cue for the new one, so you borrow its reliability.', 'The formula is simple: after I [current habit], I will [new habit].'], try: 'Pick your weakest line and stack it on top of something you do every single day without thinking.' },
    { t: 'Environment', lead: 'Willpower is a bad long-term plan. Rooms are better.', body: ['The people who look disciplined mostly just avoid tempting situations. They shaped the space so the good option is the easy one.', 'Change what you see first when you walk in, and you change what you do.'], try: 'Move one thing in your space so the habit you want is one step closer and the one you don\'t is one step farther.' },
    { t: 'Make it attractive', lead: 'Pair the thing you need to do with the thing you want to do.', body: ['Only watch the show on the bike. Only listen to that podcast on the run. The want pulls the need along with it.', 'Habits stick when they feel like a reward, not a tax.'], try: 'Choose one indulgence and make it available only during one of your lines.' },
    { t: 'The tribe', lead: 'You become the average of the rooms you stand in.', body: ['Join a group where your desired behavior is the normal behavior. When everyone around you trains, training stops being a decision.', 'Belonging is a stronger motive than discipline.'], try: 'Message one person who does what you are trying to do and set a time to do it together.' },
    { t: 'Make it easy', lead: 'Reduce the friction between you and the habit to almost nothing.', body: ['Every extra step is a place to quit. Lay out the clothes. Fill the bottle. Pick the route in advance.', 'The habit you can start in thirty seconds is the habit you keep.'], try: 'List the steps between "I should" and "I started" for one line. Remove one of them tonight.' },
    { t: 'Two minutes', lead: 'Scale the habit down until it is impossible to say no.', body: ['"Run three miles" becomes "put on running shoes." "Read a chapter" becomes "open the book." Master showing up first; the rest follows.', 'A habit must be established before it can be improved.'], try: 'Today, let one of your lines count if you do the first two minutes of it.' },
    { t: 'Make it satisfying', lead: 'What gets rewarded gets repeated. What gets punished gets avoided.', body: ['The problem with good habits is the reward comes later. The problem with bad ones is it comes now. Fix the timing: give yourself something immediately after the rep.', 'The check mark on the grid is a reward. Feel it.'], try: 'After you finish a line today, do one small thing you enjoy within five minutes. Make the link.' },
    { t: 'Never miss twice', lead: 'Missing once is an accident. Missing twice is the start of a new habit.', body: ['Nobody is perfect. The streak will break. What matters is the next day, when the easiest thing in the world is to miss again.', 'Breaking the chain is not the failure. Not picking it back up is.'], try: 'If any line has an empty square yesterday, fill today\'s. That is the whole assignment.' },
    { t: 'The chain', lead: 'The grid is not a record of what you did. It is the reason you do it.', body: ['Tracking makes the habit obvious, attractive and satisfying all at once. You see the chain. You do not want to break the chain.', 'Do not track everything. Track the one or two things that define the person you are becoming.'], try: 'Share your month card today. Making the chain visible to someone else makes it harder to break.' },
    { t: 'Reps over perfect', lead: 'Motion feels like progress. Action is progress.', body: ['Planning the perfect program is motion. Doing an imperfect workout is action. One group of students was graded on the number of photos they took, another on the single best photo. The quantity group took the better pictures.', 'Get the reps in. Quality comes from volume, not from waiting.'], try: 'Skip the planning today. Do the sloppy version of the thing and mark it done.' },
    { t: 'Inversion', lead: 'Everything that builds a good habit, flipped, breaks a bad one.', body: ['Make it invisible: hide the cue. Make it unattractive: name what it actually costs you. Make it hard: add steps. Make it unsatisfying: tell someone who will notice.', 'You do not fight a bad habit with willpower. You starve it of cues.'], try: 'Pick one habit you want gone and make its first step harder tonight. Log out. Move it. Delete it.' },
    { t: 'Goldilocks', lead: 'Stay at the edge of your ability. Not too easy, not too hard.', body: ['Boredom kills more habits than failure does. If the work is far below your level, you drift. If it is far above, you quit. Right at the edge is where you stay interested.', 'Aim for sessions that are about four percent beyond what you can comfortably do.'], try: 'Make one line a little harder today, just enough that you have to pay attention.' },
    { t: 'Boredom', lead: 'The difference is not who wants it more. It is who keeps going when it is boring.', body: ['Anyone can train when it is new and exciting. The pros do the same session on the day it feels pointless, and that is most days.', 'Fall in love with boredom. It is the texture of mastery.'], try: 'Do today\'s session with no music, no feed, no novelty. Just the work. Notice you can.' },
    { t: 'Review', lead: 'Habits are the solution to one problem and the cause of the next.', body: ['Once something is automatic you stop noticing it, and you stop improving it. Build a short review into the week: what worked, what did not, what to adjust.', 'The grid tells you what happened. You still have to read it.'], try: 'Scroll back through this month\'s grid. Name one pattern you had not noticed, and one change for next week.' },
    { t: 'Accountability', lead: 'Make the cost of skipping public and immediate.', body: ['A habit contract is simple: this is what I will do, this is who will know if I don\'t, this is what it costs me. Others seeing you is a powerful reason to show up.', 'We care about what the people around us think. Use it.'], try: 'Tell one person exactly what you are doing tomorrow and when. Ask them to check.' },
    { t: 'Time and place', lead: 'Vague intentions fail. Specific ones get done.', body: ['"I will train more" is a wish. "I will lift at 6:30 at the gym on 5th" is a plan. People who state when and where are far more likely to follow through.', 'The formula: I will [behavior] at [time] in [location].'], try: 'For each line on your grid, write the time and place for tomorrow. Put it in the Top 3.' },
    { t: 'The loop', lead: 'Every habit runs the same loop: cue, craving, response, reward.', body: ['Something prompts you. You want the change it promises. You act. You get something from it. Break any link and the habit stalls; strengthen all four and it locks in.', 'When a habit will not stick, find which link is weak.'], try: 'Take your weakest line and name its cue, its craving, its response and its reward. Fix the one that is missing.' },
  ];
  // One line for each page, picked to fit that page's idea. A string is a quote; an object is a notes-style list.
  // Each page has two or three, and the next one comes up each time the page comes back around.
  const PAGE_QUOTES = [
    // One percent
    [{ hard: 'SMALL EVERY DAY. UNSTOPPABLE EVERY YEAR.' }, { head: 'Things that quietly change your life:', list: ['Sleeping before midnight', 'Walking every day', 'Saying no without explaining', 'Reading instead of scrolling', 'Keeping the promises you make to yourself'], end: 'None of them look like much on day one.' },
      'The journey of a thousand miles begins with a single step.'],
    // Votes
    [{ hard: 'BURY WHO YOU WERE. TRAIN WHO YOU ARE.' }, 'We are what we repeatedly do. Excellence, then, is not an act, but a habit.',
      'The person you want to become is built in the hours nobody sees.',
      'Be. Don\'t try to become.'],
    // Systems
    [{ hard: 'GOALS ARE LOUD. SYSTEMS ARE SILENT. SILENT WINS.' }, { head: 'Rules for a good year:', list: ['Move every day', 'Eat like you respect yourself', 'Read more than you post', 'Stay close to people who make you better', 'Go to bed proud'] },
      { head: 'Nobody is coming to wake you up, pack your bag and drive you to the gym.', end: 'That isn\'t bad news. It means the whole thing is yours.' }],
    // The plateau
    [{ hard: 'NOTHING HAPPENING? GOOD. KEEP DIGGING.' }, 'There are no limits. There are only plateaus, and you must not stay there, you must go beyond them.',
      'Rest at the end, not in the middle.'],
    // Make it obvious
    [{ hard: 'LEAVE THE GLOVES OUT. LEAVE NO EXCUSE.' }, { head: 'You don\'t need more motivation.', end: 'You need fewer options.' },
      { head: 'Put the shoes by the door.', end: 'Most discipline is just good setup.' }],
    // Stacking
    [{ hard: 'COFFEE. THEN WAR.' }, { head: 'What a good day looks like:', list: ['Up before the noise', 'Trained', 'Ate clean', 'Learned one thing', 'Called someone you love'], end: 'Repeat until it\'s just who you are.' }],
    // Environment
    [{ hard: 'CHANGE THE ROOM OR THE ROOM CHANGES YOU.' }, { head: 'Signs you\'re outgrowing your old life:', list: ['Old conversations feel loud', 'You\'d rather go home early', 'Your phone matters less', 'You protect your mornings'], end: 'It feels lonely at first. That\'s the space new things grow into.' },
      { head: 'You don\'t need more motivation.', end: 'You need fewer options.' }],
    // Make it attractive
    [{ hard: 'MAKE THE GRIND THE THING YOU CRAVE.' }, { head: 'Signs you\'re on the right track:', list: ['Work energizes you', 'Learning doesn\'t take effort', 'Discipline doesn\'t need to be forced', 'You think in decades, not days', 'You\'re excited to wake up'], end: 'You relate to very few people, but the relationships you do form are irreplaceable.' },
      'Success is no accident. It is hard work, perseverance, learning, studying, sacrifice and most of all, love of what you are doing.'],
    // The tribe
    [{ hard: 'SMALL CIRCLE. NO PASSENGERS.' }, { head: 'Quiet goals:', list: ['Clear skin', 'Strong body', 'Calm mind', 'Money saved', 'A few people who\'d show up at 3 a.m.'], end: 'Tell no one. Let the results talk.' },
      'Talent wins games, but teamwork and intelligence win championships.',
      'The most important thing is to try and inspire people so that they can be great in whatever they want to do.'],
    // Make it easy
    [{ hard: 'NO FRICTION. NO EXCUSES. NO MERCY.' }, 'Empty your mind. Be formless, shapeless, like water. Be water, my friend.',
      'Absorb what is useful, discard what is useless, and add what is specifically your own.'],
    // Two minutes
    [{ hard: 'JUST START. THE BEAST WAKES UP ON THE WAY.' }, { head: 'Stop waiting to feel ready.', end: 'Ready is a feeling you get after you\'ve already started.' },
      'You miss 100% of the shots you don\'t take.',
      'Life begins where fear ends.'],
    // Make it satisfying
    [{ hard: 'PAIN NOW. PRIDE LATER.' }, 'I hated every minute of training, but I said, don\'t quit. Suffer now and live the rest of your life as a champion.'],
    // Never miss twice
    [{ hard: 'KNOCKED DOWN. NOT DONE.' }, 'A champion is defined not by their wins but by how they can recover when they fall.',
      { head: 'Signs you\'re healing:', list: ['You stop checking', 'You\'re fine eating alone', 'Silence feels peaceful, not empty', 'You can talk about it without the weight'], end: 'Slow is still forward.' }],
    // The chain
    [{ hard: 'DON\'T BREAK THE CHAIN. BECOME IT.' }, { head: 'Be so consistent it becomes boring to everyone but you.' },
      { head: 'Look at today\'s grid.', end: 'It isn\'t a record of the day. It\'s a preview of who you\'re becoming.' }],
    // Reps over perfect
    [{ hard: 'REPS DON\'T LIE.' }, 'I fear not the man who has practiced 10,000 kicks once, but I fear the man who has practiced one kick 10,000 times.',
      'I\'ve missed more than 9,000 shots in my career. I\'ve lost almost 300 games. I\'ve failed over and over and over again in my life. And that is why I succeed.',
      'If you\'re afraid to fail, then you\'re probably going to fail.'],
    // Inversion
    [{ hard: 'STARVE THE HABITS THAT FEED ON YOU.' }, { head: 'Things you owe no one:', list: ['An explanation for leaving early', 'A reply within the hour', 'Access to your time', 'The old version of you'] },
      'The impediment to action advances action. What stands in the way becomes the way.'],
    // Goldilocks
    [{ hard: 'IF IT DOESN\'T SCARE YOU, IT\'S A WARM-UP.' }, 'Everything negative, pressure, challenges, is all an opportunity for me to rise.',
      'No human is limited.',
      'Courage is a love affair with the unknown.'],
    // Boredom
    [{ hard: 'BORED? GOOD. THAT\'S WHERE THE OTHERS QUIT.' }, { head: 'Some days you\'ll train with energy. Most days you\'ll train with nothing but the decision.', end: 'Those are the reps that build you.' },
      { head: 'Be the person who shows up on the days it doesn\'t count.', end: 'Those are the days that count.' },
      'To give anything less than your best is to sacrifice the gift.',
      'Do not worry about tomorrow, for tomorrow will worry about itself. Each day has enough trouble of its own.'],
    // Review
    [{ hard: 'STUDY YOUR TAPE. NO EXCUSES. ADJUST.' }, 'You are not the voice of the mind. You are the one who hears it.',
      'The only permanent solution to your problems is to go inside and let go of the part of you that seems to have so many problems.'],
    // Accountability
    [{ hard: 'SAY IT OUT LOUD. NOW YOU HAVE TO.' }, 'Let your light shine before others.',
      'I can accept failure, everyone fails at something. But I can\'t accept not trying.'],
    // Time and place
    [{ hard: '6:30. THE GYM. NO DEBATE.' }, 'Everybody has a plan until they get punched in the mouth.',
      'Ask, and it will be given to you; seek, and you will find; knock, and it will be opened to you.'],
    // The loop
    [{ hard: 'FIND THE WEAK LINK. BREAK IT BEFORE IT BREAKS YOU.' }, 'Obstacles don\'t have to stop you. If you run into a wall, don\'t turn around and give up. Figure out how to climb it, go through it, or work around it.',
      'Everything is possible for one who believes.',
      'I can do all things through Christ who strengthens me.'],
  ];
  function todaysPage() {
    const dayNum = Math.round(dateFromKey(todayKey()).getTime() / 864e5);
    const i = dayNum % PAGES.length;
    const list = PAGE_QUOTES[i] || [];
    const pick = list.length ? list[Math.floor(dayNum / PAGES.length) % list.length] : null;
    const g = typeof pick === 'string' ? { q: pick } : pick;
    return { i, p: PAGES[i], g };
  }
  function renderDaily() {
    const { i, p, g } = todaysPage();
    const t = new Date();
    $('dailyEyebrow').textContent = `${WD_L[t.getDay()]}, ${MONTHS_S[t.getMonth()]} ${t.getDate()}`;
    $('dailyTitle').textContent = p.t;
    $('dailyBody').innerHTML = `<div class="page-no">Page ${i + 1} of ${PAGES.length}</div>
      ${!g ? '' : g.hard ? `<figure class="great hard"><blockquote>${esc(g.hard)}</blockquote></figure>` : g.head
        ? `<figure class="great vibe"><blockquote><p>${esc(g.head)}</p>${g.list ? `<ul>${g.list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${g.end ? `<p>${esc(g.end)}</p>` : ''}</blockquote></figure>`
        : `<figure class="great"><blockquote>${esc(g.q)}</blockquote></figure>`}
      <p class="lead">${esc(p.lead)}</p>${p.body.map((b) => `<p>${esc(b)}</p>`).join('')}
      <div class="try"><span>Try today</span><p>${esc(p.try)}</p></div>
      <button class="ghost daily-share" id="dailyShare"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>Share to story</button>`;
    $('dailyShare').onclick = () => openShare('daily');
  }

  function refreshRow(hid) {
    const row = document.querySelector(`tr[data-row="${hid}"]`);
    if (!row) return;
    const h = habitById(hid);
    const sc = row.querySelector('.streak');
    const s = currentStreak(hid);
    sc.className = 'streak' + (s ? '' : ' zero');
    sc.innerHTML = (s ? '<span class="flame">&#9650;</span>' : '') + s;
    row.querySelector('.total').textContent = monthCount(hid, view.y, view.m);
  }

  function scrollToToday(smooth) {
    const th = document.querySelector('th.day.today');
    const wrap = $('gridWrap');
    if (!th) { wrap.scrollTo({ left: 0, behavior: smooth ? 'smooth' : 'auto' }); return; }
    const nameW = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--name-w'));
    const target = th.offsetLeft - nameW - (wrap.clientWidth - nameW) / 2 + th.offsetWidth / 2;
    wrap.scrollTo({ left: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' });
  }

  $('gridWrap').addEventListener('click', (e) => {
    if (swallowClick && e.target.closest('th.name')) { swallowClick = false; return; }
    const cell = e.target.closest('.cell');
    if (cell && cell.classList.contains('num')) { openVal(cell.dataset.h, cell.dataset.k); return; }
    if (cell) {
      const on = cell.getAttribute('aria-pressed') !== 'true';
      setDone(cell.dataset.h, cell.dataset.k, on);
      cell.setAttribute('aria-pressed', on);
      if (navigator.vibrate) navigator.vibrate(8);
      refreshRow(cell.dataset.h);
      renderCards(); renderTop(); renderTotals();
      return;
    }
    const edit = e.target.closest('[data-edit]');
    if (edit) openSheet(edit.dataset.edit);
  });
  // ---- hold a line's name, then drag it to a new spot ----
  let drag = null, press = null, pressT = 0, swallowClick = false;
  function clearPress() { clearTimeout(pressT); press = null; }
  $('gridWrap').addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('tbody th.name [data-edit]');
    if (!btn || e.button > 0 || state.habits.length < 2) return;
    press = { x: e.clientX, y: e.clientY, row: btn.closest('tr') };
    pressT = setTimeout(() => startDrag(press.y), e.pointerType === 'mouse' ? 220 : 380);
  });
  function startDrag(y) {
    const row = press.row;
    clearPress();
    const rows = [...$('grid').querySelectorAll('tbody tr[data-row]')];
    drag = { row, rows, from: rows.indexOf(row), to: rows.indexOf(row), y0: y, h: row.getBoundingClientRect().height };
    row.classList.add('dragging');
    document.body.classList.add('reordering');
    if (navigator.vibrate) navigator.vibrate(12);
  }
  addEventListener('pointermove', (e) => {
    if (press && !drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) clearPress();
    if (!drag) return;
    const n = drag.rows.length;
    const dy = Math.max(-drag.from * drag.h - 10, Math.min((n - 1 - drag.from) * drag.h + 10, e.clientY - drag.y0));
    const to = Math.max(0, Math.min(n - 1, drag.from + Math.round(dy / drag.h)));
    if (to !== drag.to && navigator.vibrate) navigator.vibrate(4);
    drag.to = to;
    drag.rows.forEach((r, i) => {
      let off = 0;
      if (r === drag.row) off = dy;
      else if (drag.from < to && i > drag.from && i <= to) off = -drag.h;
      else if (drag.from > to && i >= to && i < drag.from) off = drag.h;
      for (const c of r.children) c.style.transform = off ? `translateY(${off}px)` : '';
    });
  });
  function endDrag() {
    clearPress();
    if (!drag) return;
    const { from, to, rows, row } = drag;
    for (const r of rows) for (const c of r.children) c.style.transform = '';
    row.classList.remove('dragging');
    document.body.classList.remove('reordering');
    drag = null;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 450);
    if (from !== to) {
      const [moved] = state.habits.splice(from, 1);
      state.habits.splice(to, 0, moved);
      save(); render();
    }
  }
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  document.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  $('gridWrap').addEventListener('contextmenu', (e) => { if (e.target.closest('th.name')) e.preventDefault(); });

  $('cards').addEventListener('click', (e) => {
    if (e.target.closest('#addCard')) { addHabit(); return; }
    const c = e.target.closest('[data-card]');
    if (c) openSheet(c.dataset.card);
  });

  $('prev').onclick = () => { view.m--; if (view.m < 0) { view.m = 11; view.y--; } renderGrid(); scrollToToday(false); };
  $('next').onclick = () => { view.m++; if (view.m > 11) { view.m = 0; view.y++; } renderGrid(); scrollToToday(false); };
  $('todayBtn').onclick = () => {
    const t = new Date();
    const same = view.y === t.getFullYear() && view.m === t.getMonth();
    view = { y: t.getFullYear(), m: t.getMonth() };
    if (!same) renderGrid();
    $('gridWrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
    scrollToToday(true);
  };

  function addHabit() {
    const h = { id: uid(), name: '' };
    state.habits.push(h);
    save();
    render();
    openSheet(h.id, true);
  }
  $('addHabit').onclick = addHabit;

  // ---- sheets (generic) ----
  const SHEETS = ['sheet', 'menu', 'checkin', 'share', 'post', 'more', 'friends', 'support', 'move', 'val'];
  function showSheet(id) { $('scrim').hidden = false; $(id).hidden = false; }
  function hideSheets() { $('scrim').hidden = true; for (const id of SHEETS) $(id).hidden = true; }

  // ---- habit sheet ----
  let editing = null;
  function openSheet(hid, isNew) {
    editing = hid;
    const h = habitById(hid);
    if (!h) return;
    $('habitName').value = h.name;
    $('habitName').placeholder = isNew ? 'e.g. Run, Lift, Hoop, Swim' : '';
    $('habitNum').checked = isNum(h);
    $('habitUnit').value = h.unit || '';
    $('unitField').hidden = !isNum(h);
    $('statStreak').textContent = currentStreak(hid);
    $('statBest').textContent = bestStreak(hid);
    $('statMonth').textContent = monthCount(hid, view.y, view.m);
    $('statTotal').textContent = totalCount(hid);
    const i = state.habits.indexOf(h);
    $('moveUp').disabled = i === 0;
    $('moveDown').disabled = i === state.habits.length - 1;
    showSheet('sheet');
    setTimeout(() => { $('habitName').focus(); if (!isNew) $('habitName').select(); }, 30);
  }
  function commitName() {
    const h = habitById(editing);
    if (!h) return;
    const name = $('habitName').value.trim();
    if (!name) { if (!h.name) state.habits = state.habits.filter((x) => x.id !== editing); }
    else h.name = name;
    const wantNum = $('habitNum').checked;
    // Switching type only changes how the line is shown. Every mark and every number stays as it is:
    // a filled box on a number line still counts as done, and a number on a check line shows as a filled box.
    if (wantNum !== isNum(h)) { if (wantNum) h.kind = 'num'; else delete h.kind; }
    if (wantNum) h.unit = $('habitUnit').value.trim().slice(0, 8); else delete h.unit;
    save();
  }
  // Hint text for the empty reflection box: how the day went for this line. Fitted to the line's name when it matches.
  const DESC_HINTS = [
    'How did today go? What did you actually do?',
    "What went well today, and what didn't?",
    "One thing you'd do differently tomorrow",
    'How did it feel? Easy, hard, or somewhere in between?',
    'What got in the way today, if anything?',
    'Proud of today? Why or why not?',
    'What did today teach you?',
    'A note to future you about today',
  ];
  const DESC_FIT = [
    [/gym|lift|weights?|workout|train|strength/i, ['What did you hit today? Lifts, sets, how it felt', 'PRs, misses, and how your body felt']],
    [/run|cardio|walk|bike|swim|row|zone/i, ['How far, how long, and how it felt', 'Pace, effort, and what you noticed today']],
    [/weigh|body ?fat|lb|kg/i, ["How you feel about today's number", 'Anything that moved the scale today? Food, sleep, water']],
    [/sober|drink|alcohol|smok|vape|nicotine|porn|weed/i, ['Any urges today? What did you do instead?', 'How it felt to stay clean today']],
    [/diet|eat|calor|protein|food|meal|fast/i, ['What you ate today and how it felt', 'Did you stay on plan? What made it hard or easy?']],
    [/study|read|learn|book|class|school|code/i, ['What did you learn today?', "What you covered, and what's still fuzzy"]],
    [/sleep|bed|wake/i, ['How did you sleep? What helped or hurt?', 'Lights out, up at, and how rested you feel']],
    [/social|phone|screen|scroll|media/i, ['How much time today, and what you did instead', 'Did you stay off it? What pulled you back?']],
    [/meditat|pray|journal|gratitude|breath/i, ['What came up today?', 'What are you grateful for today?']],
    [/hair|skin|supplement|vitamin|med|pill|tamox/i, ['Took it on time? Anything you noticed today?', 'How you felt today, any side effects']],
  ];
  function descHint(name) {
    const fit = DESC_FIT.find(([re]) => re.test(name || ''));
    const pool = fit ? [...fit[1], ...DESC_HINTS.slice(0, 3)] : DESC_HINTS;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  // A note for one line on one day, kept in state.notes[day][line].
  const noteOf = (hid, k) => (state.notes[k] && state.notes[k][hid]) || '';
  function setNote(hid, k, text) {
    const t = String(text || '').trim().slice(0, 280);
    // Never erased: an empty box leaves the last saved reflection in place; only new text replaces it.
    if (!t) return;
    (state.notes[k] ||= {})[hid] = t;
    save();
  }
  function growDesc() { const t = $('valNote'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }
  // Saves on every keystroke to the day the sheet was opened for, so closing it any way never loses it.
  $('valNote').addEventListener('input', () => {
    growDesc();
    if (valTarget) setNote(valTarget.hid, valTarget.k, $('valNote').value);
  });
  $('habitNum').addEventListener('change', () => { $('unitField').hidden = !$('habitNum').checked; if ($('habitNum').checked) setTimeout(() => $('habitUnit').focus(), 30); });

  // ---- value sheet (number lines) ----
  let valTarget = null;
  function openVal(hid, k) {
    const h = habitById(hid);
    if (!h) return;
    valTarget = { hid, k };
    const d = dateFromKey(k);
    $('valDate').textContent = k === todayKey() ? 'Today' : `${WD_L[d.getDay()]}, ${MONTHS_S[d.getMonth()]} ${d.getDate()}`;
    $('valTitle').textContent = h.name || 'Untitled';
    $('valUnit').textContent = h.unit || '';
    const v = valueOf(hid, k);
    const raw = state.checks[k] && state.checks[k][hid];
    const last = latestValue(hid, shift(k, -1));
    $('valInput').value = v !== null ? fmtVal(v) : '';
    $('valInput').placeholder = last ? fmtVal(last.v) : '0';
    $('valClear').hidden = raw === undefined || raw === false;
    $('valNote').value = noteOf(hid, k);
    $('valNote').placeholder = descHint(h.name);
    $('valLineDesc').textContent = h.desc || '';
    $('valLineDesc').hidden = !h.desc;
    showSheet('val');
    requestAnimationFrame(growDesc);
    setTimeout(() => { $('valInput').focus(); $('valInput').select(); }, 30);
  }
  function saveVal(clear) {
    if (!valTarget) return;
    setNote(valTarget.hid, valTarget.k, $('valNote').value);
    const raw = $('valInput').value.trim().replace(',', '.');
    const had = state.checks[valTarget.k] && state.checks[valTarget.k][valTarget.hid];
    if (!clear && raw === '' && had === true) { valTarget = null; hideSheets(); return; } // keep the plain mark
    const n = clear || raw === '' ? null : Number(raw);
    if (n !== null && !isFinite(n)) { $('valInput').focus(); return; }
    setValue(valTarget.hid, valTarget.k, n);
    if (navigator.vibrate) navigator.vibrate(8);
    const hid = valTarget.hid;
    valTarget = null;
    hideSheets();
    renderGrid(); refreshRow(hid); renderCards(); renderTop(); renderTotals();
  }
  $('valSave').onclick = () => saveVal(false);
  $('valClear').onclick = () => saveVal(true);
  $('valInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveVal(false); } });
  function closeSheet() { commitName(); editing = null; hideSheets(); render(); }
  $('doneHabit').onclick = closeSheet;
  for (const id of ['habitName', 'habitUnit']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); closeSheet(); } });
  $('deleteHabit').onclick = () => {
    const h = habitById(editing);
    if (!h) return;
    const n = totalCount(h.id);
    if (h.name && n && !confirm(`Delete "${h.name}" and its ${n} marks?`)) return;
    state.habits = state.habits.filter((x) => x.id !== editing);
    for (const k of Object.keys(state.checks)) { delete state.checks[k][h.id]; if (!Object.keys(state.checks[k]).length) delete state.checks[k]; }
    for (const p of state.posts) p.habits = p.habits.filter((id) => id !== h.id);
    save();
    editing = null;
    hideSheets();
    render();
  };
  function move(dir) {
    const i = state.habits.findIndex((x) => x.id === editing);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= state.habits.length) return;
    [state.habits[i], state.habits[j]] = [state.habits[j], state.habits[i]];
    save();
    $('moveUp').disabled = j === 0;
    $('moveDown').disabled = j === state.habits.length - 1;
    render();
  }
  $('moveUp').onclick = () => move(-1);
  $('moveDown').onclick = () => move(1);

  // ---- check-in sheet ----
  function openCheckin() {
    const t = new Date();
    $('checkinDate').textContent = `${WD_L[t.getDay()]}, ${MONTHS_S[t.getMonth()]} ${t.getDate()}`;
    renderChecklist();
    showSheet('checkin');
  }
  function renderChecklist() {
    const tk = todayKey();
    if (!state.habits.length) { $('checklist').innerHTML = '<div class="empty">Add a line first.</div>'; return; }
    $('checklist').innerHTML = state.habits.map((h) => {
      const s = currentStreak(h.id);
      const on = isDone(h.id, tk);
      if (isNum(h)) {
        const v = valueOf(h.id, tk);
        const rawT = state.checks[tk] && state.checks[tk][h.id];
        const last = latestValue(h.id, shift(tk, -1));
        return `<div class="check-row num" aria-pressed="${rawT !== undefined && rawT !== false}"><span>${esc(h.name) || 'Untitled'}<small>${last ? `Last ${fmtVal(last.v)}${h.unit ? ' ' + esc(h.unit) : ''}` : 'First entry'}</small></span><span class="num-in"><input type="number" inputmode="decimal" step="any" min="0" data-cv="${h.id}" value="${v !== null ? fmtVal(v) : ''}" placeholder="${last ? fmtVal(last.v) : '0'}" enterkeyhint="done"><span class="unit">${esc(h.unit || '')}</span></span></div>`;
      }
      return `<button class="check-row" data-ci="${h.id}" aria-pressed="${on}"><span>${esc(h.name) || 'Untitled'}<small>${s ? `${s} day streak` : 'Start a streak'}</small></span><span class="tick">${CHECK}</span></button>`;
    }).join('');
  }
  function commitNumInput(inp) {
    const raw = inp.value.trim().replace(',', '.');
    const had = state.checks[todayKey()] && state.checks[todayKey()][inp.dataset.cv];
    if (raw === '' && had === true) return had;
    const n = raw === '' ? null : Number(raw);
    if (n === null || isFinite(n)) setValue(inp.dataset.cv, todayKey(), n);
    return n;
  }
  function commitCheckinValues() {
    for (const inp of $('checklist').querySelectorAll('[data-cv]')) commitNumInput(inp);
  }
  $('checklist').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-cv]');
    if (!inp) return;
    const n = commitNumInput(inp);
    inp.closest('.check-row').setAttribute('aria-pressed', n !== null && n !== undefined);
  });
  $('checklist').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('[data-cv]')) { e.preventDefault(); e.target.blur(); } });
  $('checklist').addEventListener('click', (e) => {
    const row = e.target.closest('[data-ci]');
    if (!row) return;
    const on = row.getAttribute('aria-pressed') !== 'true';
    setDone(row.dataset.ci, todayKey(), on);
    if (navigator.vibrate) navigator.vibrate(8);
    renderChecklist();
  });
  $('checkinBtn').onclick = openCheckin;
  $('closeCheckin').onclick = () => { commitCheckinValues(); hideSheets(); render(); scrollToToday(false); };

  // ---- profile edit / settings ----
  function openMenu() {
    $('userName').value = state.name || '';
    $('userBio').value = state.bio || '';
    $('userSports').value = (state.sports || []).join(', ');
    $('demoToggle').checked = state.demo !== false;
    $('sportsToggle').checked = !!state.showSports;
    $('totalsToggle').checked = state.showTotals !== false;
    renderVisList();
    renderBackupRow();
    showSheet('menu');
  }
  function renderVisList() {
    const on = $('totalsToggle').checked;
    $('visList').hidden = !on || !state.habits.length;
    $('visList').innerHTML = '<div class="vis-head">Lines friends can see</div>' + state.habits.map((h) =>
      `<label class="vis-row"><span>${esc(h.name) || 'Untitled'}</span><input type="checkbox" data-vis="${h.id}"${onProfile(h) ? ' checked' : ''}></label>`).join('');
  }
  $('totalsToggle').addEventListener('change', () => { $('visList').hidden = !$('totalsToggle').checked || !state.habits.length; });
  function closeMenu() {
    state.name = $('userName').value.trim();
    state.bio = $('userBio').value.trim();
    state.sports = $('userSports').value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
    state.demo = $('demoToggle').checked;
    state.showSports = $('sportsToggle').checked;
    state.showTotals = $('totalsToggle').checked;
    for (const box of $('visList').querySelectorAll('[data-vis]')) {
      const h = habitById(box.dataset.vis);
      if (!h) continue;
      if (box.checked) delete h.hideOnProfile; else h.hideOnProfile = true;
    }
    save(); hideSheets(); renderTop(); renderTotals();
    if (screen === 'profile') renderProfile();
    if (screen === 'feed') renderFeed();
  }
  $('avatarBtn').onclick = () => go('profile');
  $('editProfile').onclick = openMenu;
  $('profileMenu').onclick = () => showSheet('more');
  $('closeMore').onclick = hideSheets;
  $('mSettings').onclick = () => { hideSheets(); openMenu(); };
  $('mLetter').onclick = () => { hideSheets(); go('letter'); };
  $('mSupport').onclick = () => { hideSheets(); openSupport(); };
  $('mFriends').onclick = () => { hideSheets(); openFriends(); };
  $('letterBack').onclick = () => go('profile');

  // ---- contact support ----
  const SUPPORT_EMAIL = ''; // inbox for support mail; the Email button stays hidden while this is empty
  function openSupport() {
    const m = $('supportMail');
    m.hidden = !SUPPORT_EMAIL;
    if (SUPPORT_EMAIL) m.href = 'mailto:' + SUPPORT_EMAIL + '?subject=' + encodeURIComponent('Summit support');
    showSheet('support');
  }
  $('closeSupport').onclick = hideSheets;

  // ---- connect with friends ----
  const INVITE_URL = 'https://gbaby993.github.io/summit/';
  function renderFriends() {
    const list = people();
    $('friendList').innerHTML = list.length
      ? list.map((p) => `<div class="friend-row"><span class="avatar">${esc((p.name || '?')[0])}</span><div class="who"><b>${esc(p.name)}</b><span>${esc(p.bio || '')}</span></div><button class="ghost follow" data-follow="${p.id}"></button></div>`).join('')
      : '<p class="muted">Nobody here yet. Share the link above and they will show up once accounts land.</p>';
    for (const b of $('friendList').querySelectorAll('[data-follow]')) renderFollowBtn(b, b.dataset.follow);
  }
  function openFriends() { renderFriends(); showSheet('friends'); }
  $('friendList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-follow]');
    if (!b) return;
    onFollowClick(b.dataset.follow);
    renderFollowBtn(b, b.dataset.follow);
  });
  $('inviteBtn').onclick = async () => {
    const data = { title: 'Summit', text: 'Track your lines with me on Summit.', url: INVITE_URL };
    if (navigator.share) { try { await navigator.share(data); } catch (_) {} }
    else { await copyInvite(); }
  };
  async function copyInvite() {
    try { await navigator.clipboard.writeText(INVITE_URL); $('copyInvite').textContent = 'Copied'; }
    catch (_) { $('copyInvite').textContent = INVITE_URL; }
    setTimeout(() => { $('copyInvite').textContent = 'Copy link'; }, 1800);
  }
  $('copyInvite').onclick = copyInvite;
  $('closeFriends').onclick = hideSheets;

  // ---- move this log to another device (link carries the log in the URL fragment; never sent to a server) ----
  const bytesToB64url = (bytes) => { let b = ''; for (const x of bytes) b += String.fromCharCode(x); return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const b64urlToBytes = (str) => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  async function pipeBytes(bytes, stream) {
    const r = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(r).arrayBuffer());
  }
  // "z" prefix = deflated; plain base64url otherwise (older devices)
  async function moveLink() {
    const raw = new TextEncoder().encode(JSON.stringify(state));
    if (typeof CompressionStream === 'function') {
      try { return INVITE_URL + '#import=z' + bytesToB64url(await pipeBytes(raw, new CompressionStream('deflate-raw'))); } catch (_) {}
    }
    return INVITE_URL + '#import=' + bytesToB64url(raw);
  }
  async function decodeImport(token) {
    if (token[0] === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('old');
      return new TextDecoder().decode(await pipeBytes(b64urlToBytes(token.slice(1)), new DecompressionStream('deflate-raw')));
    }
    return new TextDecoder().decode(b64urlToBytes(token));
  }
  let qrLib = null;
  function loadQr() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    if (qrLib) return qrLib;
    qrLib = new Promise((res, rej) => {
      const el = document.createElement('script');
      el.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
      el.onload = () => res(window.qrcode);
      el.onerror = () => { qrLib = null; rej(new Error('qr')); };
      document.head.appendChild(el);
    });
    return qrLib;
  }
  async function openMove() {
    const box = $('qrBox');
    box.textContent = 'Making code…';
    hideSheets(); showSheet('move');
    const link = await moveLink();
    if (link.length > 2900) { box.textContent = 'This log is too big for a code. Copy the link instead and send it to the other device.'; return; }
    try {
      const qrcode = await loadQr();
      const qr = qrcode(0, 'L');
      qr.addData(link);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (_) { box.textContent = 'Could not load the code maker. Copy the link instead.'; }
  }
  $('moveBtn').onclick = openMove;
  $('closeMove').onclick = hideSheets;
  $('copyMove').onclick = async () => {
    try { await navigator.clipboard.writeText(await moveLink()); $('copyMove').textContent = 'Copied'; }
    catch (_) { $('copyMove').textContent = 'Copy failed'; }
    setTimeout(() => { $('copyMove').textContent = 'Copy link'; }, 1800);
  };
  async function takeImportLink() {
    const mm = /^#merge=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (mm) {
      history.replaceState(null, '', location.pathname + location.search);
      try {
        const inc = JSON.parse(await decodeImport(mm[1]));
        if (!Array.isArray(inc.habits) || typeof inc.checks !== 'object') return false;
        const res = mergeStates(state, fill(inc));
        if (!res.added) { alert('Those marks are already in your log.'); return false; }
        const names = inc.habits.map((h) => h.name).filter(Boolean).join(', ');
        if (!confirm(`Add ${res.added} marks to ${names}? Nothing in your log gets removed.`)) return false;
        state = fill(res.state); save(); render(); scrollToToday(false);
        return true;
      } catch (_) { alert('That link could not be read on this device.'); return false; }
    }
    const m = /^#import=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m) return false;
    const dropHash = () => history.replaceState(null, '', location.pathname + location.search);
    let s;
    try { s = JSON.parse(await decodeImport(m[1])); } catch (_) { dropHash(); alert('That link could not be read on this device.'); return false; }
    if (!Array.isArray(s.habits) || typeof s.checks !== 'object') { dropHash(); return false; }
    const names = s.habits.map((h) => h.name).filter(Boolean).join(', ') || 'no lines';
    const ok = confirm('Replace the log on this device with the one from the link? (' + names + ')');
    dropHash();
    if (!ok) return false;
    state = fill(s); save();
    render(); scrollToToday(false);
    return true;
  }
  $('closeMenu').onclick = closeMenu;
  for (const id of ['userName', 'userBio', 'userSports']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); closeMenu(); } });
  $('scrim').onclick = () => {
    if (!$('sheet').hidden) closeSheet();
    else if (!$('menu').hidden) closeMenu();
    else if (!$('post').hidden) closePost();
    else if (!$('checkin').hidden) { commitCheckinValues(); hideSheets(); render(); }
    else { hideSheets(); render(); }
  };

  $('exportBtn').onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `summit-${todayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('importBtn').onclick = () => $('importFile').click();
  // Combine another Summit log into this one. Nothing in this log is removed or overwritten.
  // Lines match by name (case and spacing ignored); a mark on either side counts.
  function mergeStates(base, incoming) {
    const out = JSON.parse(JSON.stringify(base));
    const norm2 = (n) => String(n || '').trim().toLowerCase();
    const idMap = {};
    for (const h of incoming.habits || []) {
      const match = out.habits.find((x) => norm2(x.name) && norm2(x.name) === norm2(h.name));
      if (match) { idMap[h.id] = match.id; if (h.kind === 'num' && !match.kind) { match.kind = 'num'; match.unit = h.unit || match.unit; } if (h.desc && !match.desc) match.desc = h.desc; }
      else {
        const nid = out.habits.some((x) => x.id === h.id) ? uid() : h.id;
        idMap[h.id] = nid;
        out.habits.push({ ...h, id: nid });
      }
    }
    let added = 0;
    for (const [k, day] of Object.entries(incoming.checks || {})) {
      for (const [hid, v] of Object.entries(day || {})) {
        const to = idMap[hid];
        if (!to || v === undefined || v === false) continue;
        const d = (out.checks[k] ||= {});
        if (d[to] === undefined) { d[to] = v; added++; }
      }
    }
    out.notes ||= {};
    for (const [k, day] of Object.entries(incoming.notes || {})) {
      for (const [hid, t] of Object.entries(day || {})) {
        const to = idMap[hid];
        if (!to || !t) continue;
        const d = (out.notes[k] ||= {});
        if (!d[to]) d[to] = t;
      }
    }
    const byId = (arr) => new Set((arr || []).map((x) => x.id));
    const lids = byId(out.letters); for (const l of incoming.letters || []) if (!lids.has(l.id)) out.letters.push(l);
    const pids = byId(out.posts); for (const p of incoming.posts || []) if (!pids.has(p.id)) out.posts.push({ ...p, habits: (p.habits || []).map((id) => idMap[id] || id) });
    for (const [k, list] of Object.entries(incoming.todos || {})) if (!out.todos[k]) out.todos[k] = list;
    if (!out.name && incoming.name) out.name = incoming.name;
    if (!out.bio && incoming.bio) out.bio = incoming.bio;
    return { state: out, added };
  }
  let importMode = 'replace';
  $('mergeBtn').onclick = () => { importMode = 'merge'; $('importFile').click(); };
  $('importFile').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const s = JSON.parse(await f.text());
      if (!Array.isArray(s.habits) || typeof s.checks !== 'object') throw new Error('bad');
      if (importMode === 'merge') {
        const m = mergeStates(state, fill(s));
        if (!confirm(`Merge this backup into your log? It adds ${m.added} marks you don't have yet, and nothing here gets removed.`)) return;
        state = fill(m.state); save(); hideSheets(); render(); scrollToToday(false);
      } else {
        if (!confirm('Replace everything on this device with the imported log?')) return;
        state = fill(s); save(); hideSheets(); render(); scrollToToday(false);
      }
    } catch (_) { alert('That file is not a Summit export.'); }
    finally { importMode = 'replace'; e.target.value = ''; }
  };
  $('importBtn').addEventListener('click', () => { importMode = 'replace'; });
  $('backupBtn').onclick = () => (backupDir && backupState === 'paused' ? resumeBackup() : chooseBackupDir());

  // ---- sessions (posts) ----
  let draft = null; // { blob, url, habits:Set }
  function openPost() {
    const t = new Date();
    draft = { blob: null, url: null, habits: new Set(state.habits.filter((h) => isDone(h.id, todayKey())).map((h) => h.id)) };
    $('postDate').textContent = `${WD_L[t.getDay()]}, ${MONTHS_S[t.getMonth()]} ${t.getDate()}`;
    $('postCaption').value = '';
    $('photoPreview').hidden = true; $('photoPreview').src = '';
    $('photoHint').hidden = false;
    renderChips();
    showSheet('post');
  }
  function renderChips() {
    $('postChips').innerHTML = state.habits.length
      ? state.habits.map((h) => `<button class="chip${draft.habits.has(h.id) ? ' on' : ''}" data-chip="${h.id}">${esc(h.name) || 'Untitled'}</button>`).join('')
      : '<span class="muted">Add a line on Home first.</span>';
  }
  $('postChips').addEventListener('click', (e) => {
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    const id = c.dataset.chip;
    if (draft.habits.has(id)) draft.habits.delete(id); else draft.habits.add(id);
    c.classList.toggle('on', draft.habits.has(id));
  });
  $('photoPick').onclick = () => $('photoFile').click();
  $('photoFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    $('photoHint').textContent = 'Loading…';
    try {
      draft.blob = await compressPhoto(f);
      if (draft.url) URL.revokeObjectURL(draft.url);
      draft.url = URL.createObjectURL(draft.blob);
      $('photoPreview').src = draft.url; $('photoPreview').hidden = false;
      $('photoHint').hidden = true;
    } catch (_) { $('photoHint').textContent = 'Could not read that photo'; }
  };
  function closePost() { if (draft && draft.url) URL.revokeObjectURL(draft.url); draft = null; hideSheets(); }
  $('closePost').onclick = closePost;
  $('savePost').onclick = async () => {
    if (!draft) return;
    if (!draft.blob && !draft.habits.size) { alert('Add a photo or pick what you did.'); return; }
    const id = uid();
    const tk = todayKey();
    const habits = [...draft.habits];
    for (const hid of habits) setDone(hid, tk, true);     // posting a session marks the day
    const post = { id, author: 'me', ts: Date.now(), day: tk, caption: $('postCaption').value.trim(), habits, photo: null,
      streaks: Object.fromEntries(habits.map((hid) => [hid, streakAt(hid, tk)])) };
    if (draft.blob) { try { await photos.put(id, draft.blob); post.photo = id; } catch (_) {} }
    state.posts.unshift(post);
    save();
    closePost();
    go('feed');
    render();
  };

  // ---- feed ranking ----
  // Scores a session for a viewer the way an athlete-first feed should: what you train,
  // how hard the streak was, how consistent the author is, and how fresh it is.
  // No likes, no follower counts. Same scorer for your sessions and everyone else's.
  function rankScore(post, viewer) {
    const author = profileOf(post.author) || state;
    const hours = (Date.now() - post.ts) / 36e5;
    const recency = Math.pow(0.5, hours / 36);                       // half-life 36h
    const viewerSports = new Set(viewer.habits.map((h) => norm(h.name)));
    const postSports = post.habits.map((id) => norm((habitIn(author, id) || {}).name));
    const affinity = postSports.length ? postSports.filter((s) => viewerSports.has(s)).length / postSports.length : 0;
    const topStreak = Math.max(0, ...Object.values(post.streaks || {}));
    const effort = Math.log1p(topStreak) / Math.log1p(30);          // 30-day streak ≈ 1.0
    const consistency = Math.min(1, activeDaysSinceIn(author.checks, 30) / 20); // 20 of last 30 days ≈ 1.0
    const media = post.photo ? 0.15 : 0;
    const score = recency * (1 + 0.6 * affinity + 0.5 * effort + 0.3 * consistency + media);
    const why = affinity ? 'What you train' : topStreak >= 7 ? `${topStreak}-day streak` : consistency >= 0.75 ? 'Consistent' : 'New';
    return { score, why };
  }
  function rankFeed(posts, viewer) {
    return posts.map((p) => ({ p, ...rankScore(p, viewer) })).sort((a, b) => b.score - a.score);
  }
  const allPosts = () => [...state.posts.map((p) => ({ ...p, author: 'me' })), ...people().flatMap((p) => p.posts)];

  let feedMode = 'foryou';
  function timeAgo(ts) {
    const m = Math.round((Date.now() - ts) / 6e4);
    if (m < 1) return 'now'; if (m < 60) return `${m}m`;
    const h = Math.round(m / 60); if (h < 24) return `${h}h`;
    const d = Math.round(h / 24); if (d < 7) return `${d}d`;
    const dt = new Date(ts); return `${MONTHS_S[dt.getMonth()]} ${dt.getDate()}`;
  }

  // ---- stories row: you first, then people ----
  function renderStories() {
    const mine = state.habits.some((h) => currentStreak(h.id) > 0);
    let html = `<button class="story" data-story="me"><span class="ring${mine ? '' : ' dim'}"><span class="av">${initialOf(state.name)}</span><i class="plus" data-story="new">+</i></span><span>Your story</span></button>`;
    for (const p of following()) {
      html += `<button class="story" data-story="${p.id}"><span class="ring${p.demo ? ' demo' : ''}"><span class="av">${initialOf(p.name)}</span></span><span>${esc(p.name)}${p.demo ? ' · demo' : ''}</span></button>`;
    }
    $('stories').innerHTML = html;
  }
  $('stories').addEventListener('click', (e) => {
    if (e.target.closest('.plus')) { openPost(); return; }
    const b = e.target.closest('[data-story]');
    if (!b) return;
    openStory(b.dataset.story);
  });

  // ---- full-screen story viewer ----
  let svProfile = null, svItems = [], svIndex = 0, svTimer = null;
  function openStory(pid) {
    const p = profileOf(pid);
    if (!p) return;
    svProfile = p;
    svItems = [...p.habits.map((h) => h.id), 'all'];
    svIndex = 0;
    $('svAvatar').textContent = initialOf(p.id === 'me' ? state.name : p.name);
    $('svName').textContent = displayName(p);
    $('svShare').hidden = p.id !== 'me';
    $('svFollow').hidden = p.id === 'me';
    renderFollowBtn($('svFollow'), p.id);
    $('storyView').hidden = false;
    showStoryItem();
  }
  function renderFollowBtn(btn, pid) {
    const on = isFollowing(pid);
    btn.textContent = on ? 'Following' : 'Follow';
    btn.classList.toggle('on', on);
    btn.dataset.follow = pid;
  }
  function onFollowClick(pid) {
    toggleFollow(pid);
    if (!$('storyView').hidden) renderFollowBtn($('svFollow'), pid);
    if (screen === 'feed') renderFeed();
    if (screen === 'profile') renderProfile();
  }
  $('svFollow').onclick = () => { clearTimeout(svTimer); onFollowClick(svProfile.id); svTimer = setTimeout(nextStory, 6000); };
  function showStoryItem() {
    clearTimeout(svTimer);
    const id = svItems[svIndex];
    shareTarget = id;
    drawCardFor(svProfile, 'classic');
    $('svImg').src = $('shareCanvas').toDataURL('image/png');
    $('svSub').textContent = (id === 'all' ? MONTHS[new Date().getMonth()] : (habitIn(svProfile, id) || {}).name || '') + (svProfile.demo ? ' · demo' : '');
    $('svBars').innerHTML = svItems.map((_, i) => `<i class="${i < svIndex ? 'done' : i === svIndex ? 'live' : ''}"></i>`).join('');
    svTimer = setTimeout(nextStory, 6000);
  }
  function nextStory() { if (svIndex < svItems.length - 1) { svIndex++; showStoryItem(); } else closeStory(); }
  function prevStory() { if (svIndex > 0) svIndex--; showStoryItem(); }
  function closeStory() { clearTimeout(svTimer); $('storyView').hidden = true; }
  $('svNext').onclick = nextStory;
  $('svPrev').onclick = prevStory;
  $('svClose').onclick = closeStory;
  $('svShare').onclick = () => { clearTimeout(svTimer); $('shareBtn').onclick(); };
  document.addEventListener('keydown', (e) => {
    if ($('storyView').hidden) return;
    if (e.key === 'Escape') closeStory();
    if (e.key === 'ArrowRight') nextStory();
    if (e.key === 'ArrowLeft') prevStory();
  });

  async function renderFeed() {
    renderStories();
    const el = $('feedList');
    const posts = allPosts();
    if (!posts.length) {
      el.innerHTML = `<div class="empty-state">No sessions yet.<br>Post one and it shows up here with your stats stamped on it.<br><button class="primary" id="emptyNew">New session</button></div>`;
      $('emptyNew').onclick = openPost;
      return;
    }
    const ranked = feedMode === 'foryou' ? rankFeed(posts, state) : posts.slice().sort((a, b) => b.ts - a.ts).map((p) => ({ p, why: '' }));
    let html = `<div class="feed-toggle"><button data-mode="foryou" class="${feedMode === 'foryou' ? 'on' : ''}">For you</button><button data-mode="latest" class="${feedMode === 'latest' ? 'on' : ''}">Latest</button></div>`;
    for (const { p, why } of ranked) {
      const author = profileOf(p.author) || state;
      const mine = author.id === 'me';
      const name = displayName(author);
      const lines = p.habits.map((id) => habitIn(author, id)).filter(Boolean);
      const top = Math.max(0, ...Object.values(p.streaks || {}));
      const stamp = lines.length ? `<div class="stamp"><span class="sm">${MARK} Summit</span>${lines.map((h) => `<span class="row">${esc(h.name)}<em>&#9650; ${p.streaks[h.id] || 0}</em></span>`).join('')}</div>` : '';
      const media = p.photo
        ? `<div class="post-media"><img data-photo="${p.photo}" alt="">${stamp}</div>`
        : `<div class="post-media nophoto"><div class="bigstat"><b>${top}</b><span>day streak</span></div>${stamp}</div>`;
      html += `<article class="post" id="post-${p.id}">
        <div class="post-head"><button class="avatar" data-story="${author.id}">${initialOf(mine ? state.name : author.name)}</button><div class="who"><b>${esc(name)}${author.demo ? '<span class="tag">demo</span>' : ''}</b><small>${lines.map((h) => esc(h.name)).join(' · ') || 'Session'}</small></div>${mine ? '' : `<button class="ghost follow${isFollowing(author.id) ? ' on' : ''}" data-follow="${author.id}">${isFollowing(author.id) ? 'Following' : 'Follow'}</button>`}<time>${timeAgo(p.ts)}</time>${mine ? `<button class="more" data-more="${p.id}" aria-label="More">&middot;&middot;&middot;</button>` : ''}</div>
        ${media}
        <div class="post-actions">${mine ? `<button data-sharepost="${p.id}">${SHARE_ICON} Share to story</button>` : `<button data-story="${author.id}">${MARK.replace('<svg', '<svg style="width:18px;height:18px"')} View story</button>`}<span class="spacer"></span>${why ? `<span class="why">${esc(why)}</span>` : ''}</div>
        ${p.caption ? `<p class="caption"><b>${esc(name)}</b>${esc(p.caption)}</p>` : ''}
      </article>`;
    }
    el.innerHTML = html;
    for (const img of el.querySelectorAll('img[data-photo]')) photoUrl(img.dataset.photo).then((u) => { if (u) img.src = u; });
  }
  $('feedList').addEventListener('click', async (e) => {
    const mode = e.target.closest('[data-mode]');
    if (mode) { feedMode = mode.dataset.mode; renderFeed(); return; }
    const more = e.target.closest('[data-more]');
    if (more) {
      if (!confirm('Delete this session? Your day marks stay.')) return;
      const p = state.posts.find((x) => x.id === more.dataset.more);
      if (p && p.photo) photos.del(p.photo).catch(() => {});
      state.posts = state.posts.filter((x) => x.id !== more.dataset.more);
      save(); renderFeed();
      return;
    }
    const fl = e.target.closest('[data-follow]');
    if (fl) { onFollowClick(fl.dataset.follow); return; }
    const st = e.target.closest('[data-story]');
    if (st) { openStory(st.dataset.story); return; }
    const sp = e.target.closest('[data-sharepost]');
    if (sp) sharePost(sp.dataset.sharepost);
  });
  $('feedNew').onclick = openPost;

  // Stamp the stats onto the photo (or a card if there is none) and hand it to the share sheet.
  async function sharePost(id) {
    const p = state.posts.find((x) => x.id === id);
    if (!p) return;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    if (p.photo) {
      const url = await photoUrl(p.photo);
      const img = await loadImage(url);
      c.width = img.width; c.height = img.height;
      ctx.drawImage(img, 0, 0);
    } else {
      c.width = 1080; c.height = 1350;
      const g = ctx.createLinearGradient(0, 0, 0, c.height);
      g.addColorStop(0, '#121212'); g.addColorStop(1, '#2a1708');
      ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
    }
    const u = c.width / 1080; // scale units to the image
    const lines = p.habits.map((hid) => habitById(hid)).filter(Boolean);
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 24 * u; ctx.shadowOffsetY = 4 * u;
    const gap = 56 * u;
    const boxW = 420 * u, boxH = (60 + lines.length * 64 + 24) * u;
    const x = gap, y = c.height - gap - boxH;
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, 24 * u); ctx.fill(); ctx.restore();
    mark(ctx, x + 26 * u, y + 18 * u, 40 * u);
    txt(ctx, 'SUMMIT', x + 76 * u, y + 50 * u, { size: 24 * u, weight: 800, align: 'left', spacing: 6 * u, alpha: 0.85 });
    lines.forEach((h, i) => {
      const ly = y + (108 + i * 64) * u;
      txt(ctx, h.name, x + 26 * u, ly, { size: 36 * u, weight: 700, align: 'left' });
      txt(ctx, `▲ ${p.streaks[h.id] || 0}`, x + boxW - 26 * u, ly, { size: 32 * u, weight: 800, align: 'right', color: '#f3bd6a' });
    });
    if (!lines.length) txt(ctx, 'Session', x + 26 * u, y + 108 * u, { size: 36 * u, weight: 700, align: 'left' });
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    const file = new File([blob], `summit-${p.day}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: 'Summit' }).catch(() => {}); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---- sport glyphs for tiles without a photo ----
  const ICONS = {
    run: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="15" cy="4" r="1.8"/><path d="M13 8l-4 3 2 3-4 6M13 8l3 3 3-1M13 8l-1 5 4 3v5"/></svg>',
    lift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10v4M6 8v8M18 8v8M21 10v4M6 12h12"/></svg>',
    swim: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="16" cy="7" r="1.8"/><path d="M4 12l4-5 4 3-2 3M3 18c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5"/></svg>',
    bike: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9l3 7M14 5h3"/></svg>',
    ball: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c3 2.5 3 13.5 0 16M12 4c-3 2.5-3 13.5 0 16"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>',
  };
  function sportIcon(name) {
    const n = norm(name);
    if (/run|jog|mile|sprint|track/.test(n)) return ICONS.run;
    if (/lift|gym|strength|squat|bench|dead|push|pull/.test(n)) return ICONS.lift;
    if (/swim|lap|pool/.test(n)) return ICONS.swim;
    if (/bike|ride|cycl|spin/.test(n)) return ICONS.bike;
    if (/hoop|ball|basket|soccer|tennis|golf/.test(n)) return ICONS.ball;
    if (/sober|sleep|read|water|protein|fast|no |stretch|mobility|yoga|meditat/.test(n)) return ICONS.check;
    return MARK;
  }
  function tileDate(day) {
    const tk = todayKey();
    if (day === tk) return 'Today';
    if (day === shift(tk, -1)) return 'Yesterday';
    const d = dateFromKey(day);
    if (day > shift(tk, -7)) return WD_L[d.getDay()].slice(0, 3);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  // ---- profile ----
  function renderProfile() {
    const name = (state.name || '').trim();
    $('profileHandle').textContent = name || 'Summit';
    $('profileBio').textContent = state.bio || '';
    $('cFollowers').textContent = followers().length;
    $('cFollowing').textContent = following().length;
    const tags = state.showSports ? ((state.sports && state.sports.length) ? state.sports : state.habits.map((h) => h.name).filter(Boolean)) : [];
    const shown = tags.slice(0, 5);
    $('sports').innerHTML = shown.map((t, i) => `<button class="sport-tag c${i % 5}" data-edit-sports>${esc(t)}</button>`).join('')
      + (tags.length > 5 ? `<button class="sport-tag more" data-edit-sports>+${tags.length - 5} more</button>` : '');
    const g = $('pgrid');
    if (!state.posts.length) {
      g.innerHTML = '<div class="empty-state" style="grid-column:1/-1">No posts yet.<br><button class="primary" id="profileNew">Post a session</button></div>';
      $('profileNew').onclick = openPost;
      return;
    }
    g.innerHTML = state.posts.map((p) => {
      const lines = p.habits.map((id) => habitById(id)).filter(Boolean);
      const first = lines[0];
      const icon = sportIcon(first ? first.name : '');
      const foot = first
        ? `${icon}<span>${esc(first.name)}${lines.length > 1 ? ` +${lines.length - 1}` : ''}</span><em>&#9650; ${p.streaks[first.id] || 0}</em>`
        : `${MARK}<span>Session</span>`;
      return `<button class="tile" data-open="${p.id}">${p.photo ? `<img data-photo="${p.photo}" alt="">` : `<div class="tile-bg">${icon}</div>`}<span class="tile-date">${tileDate(p.day)}</span><span class="tile-foot">${foot}</span></button>`;
    }).join('');
    for (const img of g.querySelectorAll('img[data-photo]')) photoUrl(img.dataset.photo).then((u) => { if (u) img.src = u; });
  }
  $('sports').addEventListener('click', (e) => { if (e.target.closest('[data-edit-sports]')) { openMenu(); setTimeout(() => $('userSports').focus(), 30); } });
  $('pgrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (!b) return;
    feedMode = 'latest';
    go('feed');
    setTimeout(() => { const el = $('post-' + b.dataset.open); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 50);
  });
  $('profileShare').onclick = () => openShare('all');

  // ---- share to story (1080x1920 PNG) ----
  const F = 'system-ui, -apple-system, "Helvetica Neue", "Segoe UI", Arial, sans-serif';
  const W = 1080, H = 1920;
  let shareTarget = null, shareFile = null, shareBlob = null;

  function mark(ctx, x, y, size, color = '#fff') {
    const pts = [[96, 352], [224, 176], [288, 264], [336, 208], [416, 352]].map(([px, py]) => [x + px / 512 * size, y + py / 512 * size]);
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = size * 18 / 512; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke();
    ctx.fillStyle = '#e39a3a'; ctx.beginPath(); ctx.arc(pts[1][0], pts[1][1], size * 16 / 512, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function txt(ctx, s, x, y, o = {}) {
    const { size = 40, weight = 600, color = '#fff', align = 'center', spacing = 0, alpha = 1, font = F, italic = false } = o;
    ctx.save();
    ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${font}`;
    try { ctx.letterSpacing = spacing + 'px'; } catch (_) {}
    ctx.fillText(s, x, y);
    ctx.restore();
  }
  function wrapText(ctx, str, maxW, size, weight, font = F, italic = false) {
    ctx.save();
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${font}`;
    try { ctx.letterSpacing = '0px'; } catch (_) {}
    const lines = [];
    let line = '';
    for (const word of String(str).split(/\s+/)) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; }
      else line = test;
    }
    if (line) lines.push(line);
    ctx.restore();
    return lines;
  }
  // Today's daily page as a story: title, the main line, and the "try today" box.
  function drawDaily(ctx, clear) {
    const { p } = todaysPage();
    const pad = clear ? 150 : 120;
    const maxW = W - pad * 2;
    const leadSize = 74, leadLH = 90, trySize = 42, tryLH = 58;
    const lead = wrapText(ctx, p.lead, maxW, leadSize, 800);
    const tryLines = wrapText(ctx, p.try, maxW - 80, trySize, 500);
    const boxH = 70 + 26 + tryLines.length * tryLH + 30;
    const blockH = 60 + 70 + lead.length * leadLH + 70 + boxH + 90;
    let y = Math.round((H - blockH) / 2) + 40;
    if (clear) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 10;
      ctx.fillStyle = 'rgba(12,10,8,0.86)';
      ctx.beginPath(); ctx.roundRect(pad - 60, y - 150, maxW + 120, blockH + 200, 48); ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = 'rgba(227,154,58,0.35)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(pad - 60, y - 150, maxW + 120, blockH + 200, 48); ctx.stroke();
      ctx.restore();
      mark(ctx, pad - 8, y - 112, 64);
      txt(ctx, 'SUMMIT', pad + 66, y - 66, { size: 30, weight: 800, align: 'left', spacing: 9, alpha: 0.9 });
    } else {
      wordmark(ctx, Math.max(260, y - 170));
    }
    txt(ctx, `TODAY'S PAGE  ·  ${p.t.toUpperCase()}`, pad, y + 20, { size: 30, weight: 700, align: 'left', spacing: 7, color: '#f3bd6a' });
    y += 60 + 70;
    for (const l of lead) { txt(ctx, l, pad, y, { size: leadSize, weight: 800, align: 'left', spacing: -1 }); y += leadLH; }
    y += 40;
    ctx.save();
    ctx.fillStyle = 'rgba(227,154,58,0.10)'; ctx.strokeStyle = 'rgba(227,154,58,0.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(pad, y, maxW, boxH, 32); ctx.fill(); ctx.stroke();
    ctx.restore();
    txt(ctx, 'TRY TODAY', pad + 40, y + 70, { size: 28, weight: 800, align: 'left', spacing: 6, color: '#f3bd6a' });
    let ty = y + 70 + 26 + tryLH - 8;
    for (const l of tryLines) { txt(ctx, l, pad + 40, ty, { size: trySize, weight: 500, align: 'left', alpha: 0.92 }); ty += tryLH; }
    y += boxH + 90;
    txt(ctx, dateLine(), clear ? pad : W / 2, y, { size: 28, weight: 600, spacing: 6, alpha: 0.5, align: clear ? 'left' : 'center' });
  }
  function bar(ctx, x, y, keys, hid, w, gap, h, checks) {
    const tk = todayKey();
    for (const k of keys) {
      const on = isDoneIn(checks, hid, k);
      ctx.save();
      ctx.globalAlpha = on ? 1 : k > tk ? 0.18 : 0.32;
      ctx.fillStyle = on ? '#f3bd6a' : '#fff';
      ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
      ctx.restore();
      x += w + gap;
    }
  }
  function wordmark(ctx, y, color = '#fff') {
    const x0 = W / 2 - 150;
    mark(ctx, x0, y - 54, 76, color);
    txt(ctx, 'SUMMIT', x0 + 98, y, { size: 44, weight: 800, align: 'left', spacing: 12, color });
  }
  function dateLine() {
    const t = new Date();
    return `${MONTHS_S[t.getMonth()].toUpperCase()} ${t.getDate()}, ${t.getFullYear()}`;
  }

  // ---------- share styles ----------
  const SERIF = 'Georgia, "Times New Roman", "Iowan Old Style", serif';
  const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace';
  const INK = '#1c1712', CREAM = '#f2ece2', AMBER = '#f3bd6a', RED = '#f2ece2';

  function bgCard(ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#070707'); g.addColorStop(0.55, '#110b06'); g.addColorStop(1, '#8a4613');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const r = ctx.createRadialGradient(W * 0.2, -80, 40, W * 0.2, -80, 950);
    r.addColorStop(0, 'rgba(222,150,52,0.55)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
  }
  function bgPaper(ctx) {
    ctx.fillStyle = CREAM; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.strokeStyle = 'rgba(28,23,18,0.18)'; ctx.lineWidth = 2;
    ctx.strokeRect(60, 60, W - 120, H - 120);
    ctx.restore();
  }
  function bgBlack(ctx, glow = 0.18) {
    ctx.fillStyle = '#040404'; ctx.fillRect(0, 0, W, H);
    const r = ctx.createRadialGradient(W / 2, H * 0.48, 20, W / 2, H * 0.48, 760);
    r.addColorStop(0, `rgba(227,154,58,${glow})`); r.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
  }
  function bgTerminal(ctx) {
    ctx.fillStyle = '#0a0a09'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
  }
  const softShadow = (ctx) => { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 6; };
  const noShadow = (ctx) => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; };

  // Everything a line style needs, for check lines and number lines alike.
  function lineData(profile, hid) {
    const checks = profile.checks;
    const h = habitIn(profile, hid);
    if (!h) return null;
    const tk = todayKey(), t = new Date(), y = t.getFullYear(), m = t.getMonth();
    const dim = new Date(y, m + 1, 0).getDate();
    const wk = weekKeys();
    const month = Array.from({ length: dim }, (_, i) => {
      const k = key(y, m, i + 1);
      const raw = checks[k] && checks[k][hid];
      return { d: i + 1, k, on: raw !== undefined && raw !== false, v: typeof raw === 'number' ? raw : null, future: k > tk, today: k === tk };
    });
    const mcount = month.filter((x) => x.on).length;
    const total = Object.keys(checks).filter((k) => k <= tk && checks[k][hid] !== undefined && checks[k][hid] !== false).length;
    const weekDone = wk.filter((k) => isDoneIn(checks, hid, k)).length;
    const base = { h, hid, checks, name: h.name || 'Untitled', wk, month, mcount, dim, total, weekDone, monthName: MONTHS[m] };
    if (isNum(h)) {
      const ks = Object.keys(checks).filter((k) => k <= tk && typeof checks[k][hid] === 'number').sort();
      const last = ks.length ? checks[ks[ks.length - 1]][hid] : null;
      const firstM = (month.find((x) => x.v !== null) || {}).v;
      const diff = last !== null && firstM !== undefined ? Math.round((last - firstM) * 10) / 10 : 0;
      const unit = (h.unit || '').toUpperCase();
      return { ...base, num: true, unit,
        hero: last === null ? '—' : fmtVal(last), heroLabel: unit ? `${unit} · LATEST` : 'LATEST',
        stats: [['THIS MONTH', (diff > 0 ? '+' : '') + fmtVal(diff)], ['LOGGED', String(mcount)], ['ALL TIME', String(total)]],
        streak: 0, best: 0 };
    }
    const streak = streakAtIn(checks, hid, tk), best = bestStreak(hid, checks);
    return { ...base, num: false, unit: '',
      hero: String(streak), heroLabel: 'DAY STREAK',
      stats: [['THIS WEEK', `${weekDone}/7`], ['THIS MONTH', String(mcount)], ['BEST', String(best)]],
      streak, best };
  }

  // --- line styles ---
  function lineClassic(ctx, d) {
    const cx = W / 2;
    softShadow(ctx);
    wordmark(ctx, 540);
    txt(ctx, d.name.toUpperCase(), cx, 700, { size: 46, weight: 700, spacing: 10, alpha: 0.8 });
    txt(ctx, d.hero, cx, 980, { size: d.hero.length > 4 ? 230 : 320, weight: 800, spacing: -12 });
    txt(ctx, d.heroLabel, cx, 1050, { size: 40, weight: 700, spacing: 10, alpha: 0.8 });
    bar(ctx, cx - (7 * 96 + 6 * 14) / 2, 1120, d.wk, d.hid, 96, 14, 14, d.checks);
    d.stats.forEach(([label, val], i) => {
      const x = cx + (i - 1) * 300;
      txt(ctx, label, x, 1250, { size: 28, weight: 700, spacing: 6, alpha: 0.6 });
      txt(ctx, val, x, 1335, { size: 78, weight: 800 });
    });
    txt(ctx, dateLine(), cx, 1440, { size: 30, weight: 600, spacing: 6, alpha: 0.5 });
  }
  function lineStack(ctx, d) {
    softShadow(ctx);
    const x = 130;
    mark(ctx, x - 14, 380, 80);
    txt(ctx, 'SUMMIT', x + 80, 430, { size: 36, weight: 800, align: 'left', spacing: 10 });
    txt(ctx, d.name, x, 590, { size: 84, weight: 800, align: 'left', spacing: -1 });
    const items = [[d.heroLabel, d.hero], ...d.stats];
    let y = 720;
    for (const [label, val] of items) {
      txt(ctx, label, x, y, { size: 30, weight: 700, align: 'left', spacing: 6, alpha: 0.75 });
      txt(ctx, val, x, y + 130, { size: 140, weight: 800, align: 'left', spacing: -4 });
      y += 205;
    }
    txt(ctx, dateLine(), x, y + 10, { size: 28, weight: 600, align: 'left', spacing: 6, alpha: 0.55 });
  }
  function lineMonth(ctx, d, clear = false) {
    if (clear) softShadow(ctx); else bgCard(ctx);
    const cx = W / 2;
    wordmark(ctx, 330);
    txt(ctx, d.name.toUpperCase(), cx, 450, { size: 44, weight: 700, spacing: 10, alpha: 0.85 });
    txt(ctx, d.monthName.toUpperCase(), cx, 505, { size: 28, weight: 700, spacing: 8, color: AMBER });
    const cell = 108, gap = 18, x0 = (W - (7 * cell + 6 * gap)) / 2;
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((l, i) => txt(ctx, l, x0 + i * (cell + gap) + cell / 2, 600, { size: 26, weight: 700, alpha: 0.45 }));
    const first = (new Date(dateFromKey(d.month[0].k)).getDay() + 6) % 7;
    let y = 630;
    d.month.forEach((day, i) => {
      const col = (first + i) % 7, row = Math.floor((first + i) / 7);
      const x = x0 + col * (cell + gap), yy = y + row * (cell + gap);
      ctx.save();
      if (day.on) {
        const g = ctx.createLinearGradient(x, yy, x + cell, yy + cell);
        g.addColorStop(0, '#f6c77c'); g.addColorStop(1, '#e39a3a');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.roundRect(x, yy, cell, cell, 26); ctx.fill();
      } else {
        ctx.globalAlpha = day.future ? 0.35 : 1;
        ctx.strokeStyle = day.today ? 'rgba(243,189,106,0.8)' : 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 3;
        if (day.future) ctx.setLineDash([10, 10]);
        ctx.beginPath(); ctx.roundRect(x + 1.5, yy + 1.5, cell - 3, cell - 3, 26); ctx.stroke();
      }
      ctx.restore();
      const label = d.num && day.v !== null ? fmtVal(day.v) : String(day.d);
      txt(ctx, label, x + cell / 2, yy + cell / 2 + 12, { size: d.num && day.v !== null ? 28 : 32, weight: 700, color: day.on ? '#1a1105' : '#fff', alpha: day.on ? 1 : day.future ? 0.3 : 0.55 });
    });
    const rows = Math.ceil((first + d.dim) / 7);
    y += rows * (cell + gap) + 80;
    txt(ctx, `${d.mcount} / ${d.dim}`, cx, y, { size: 110, weight: 800, spacing: -3 });
    txt(ctx, d.num ? 'DAYS LOGGED' : (d.streak ? `DAYS  ·  ▲ ${d.streak} STREAK` : 'DAYS THIS MONTH'), cx, y + 60, { size: 30, weight: 700, spacing: 7, alpha: 0.75 });
  }
  function lineRing(ctx, d, clear = false) {
    if (clear) softShadow(ctx); else bgCard(ctx);
    const cx = W / 2, cy = 900, r = 300;
    wordmark(ctx, 400);
    ctx.save();
    ctx.lineWidth = 46; ctx.lineCap = 'round';
    ctx.strokeStyle = clear ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.10)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    const frac = Math.max(0.001, d.mcount / d.dim);
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    g.addColorStop(0, '#f6c77c'); g.addColorStop(1, '#e39a3a');
    ctx.strokeStyle = g;
    ctx.shadowColor = 'rgba(227,154,58,0.55)'; ctx.shadowBlur = 40;
    ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); ctx.stroke();
    ctx.restore();
    txt(ctx, d.hero, cx, cy + 70, { size: d.hero.length > 4 ? 150 : 210, weight: 800, spacing: -8 });
    txt(ctx, d.heroLabel, cx, cy + 135, { size: 30, weight: 700, spacing: 7, alpha: 0.75 });
    txt(ctx, d.name.toUpperCase(), cx, 1330, { size: 48, weight: 800, spacing: 10 });
    txt(ctx, `${d.mcount} OF ${d.dim} DAYS IN ${d.monthName.toUpperCase()}`, cx, 1395, { size: 30, weight: 700, spacing: 6, color: AMBER });
    txt(ctx, dateLine(), cx, 1470, { size: 28, weight: 600, spacing: 6, alpha: 0.5 });
  }
  function lineNeon(ctx, d) {
    bgBlack(ctx, 0.14);
    const cx = W / 2;
    const glow = (fn, blur = 50) => {
      ctx.save(); ctx.shadowColor = 'rgba(255,170,60,0.95)'; ctx.shadowBlur = blur; fn(); fn(); ctx.restore();
    };
    wordmark(ctx, 420);
    glow(() => txt(ctx, d.name.toUpperCase(), cx, 640, { size: 52, weight: 800, spacing: 14, color: '#ffd9a0' }), 30);
    glow(() => txt(ctx, d.hero, cx, 1050, { size: d.hero.length > 4 ? 260 : 380, weight: 800, spacing: -10, color: '#fff3df' }), 70);
    glow(() => txt(ctx, d.heroLabel, cx, 1135, { size: 40, weight: 800, spacing: 12, color: '#ffc879' }), 26);
    ctx.save(); ctx.shadowColor = 'rgba(255,170,60,0.9)'; ctx.shadowBlur = 24;
    bar(ctx, cx - (7 * 96 + 6 * 14) / 2, 1200, d.wk, d.hid, 96, 14, 14, d.checks);
    ctx.restore();
    txt(ctx, d.stats.map(([l, v]) => `${l} ${v}`).join('   ·   '), cx, 1320, { size: 28, weight: 700, spacing: 4, alpha: 0.6 });
    txt(ctx, dateLine(), cx, 1400, { size: 28, weight: 600, spacing: 6, alpha: 0.45 });
  }
  function linePaper(ctx, d) {
    bgPaper(ctx);
    const x = 130;
    mark(ctx, x - 12, 250, 70, INK);
    txt(ctx, 'SUMMIT', x + 72, 297, { size: 30, weight: 800, align: 'left', spacing: 10, color: INK });
    txt(ctx, dateLine(), W - x, 297, { size: 26, weight: 600, align: 'right', spacing: 5, color: INK, alpha: 0.55 });
    ctx.fillStyle = INK; ctx.fillRect(x, 340, W - x * 2, 3);
    txt(ctx, d.name, x, 520, { size: 120, weight: 400, align: 'left', font: SERIF, italic: true, color: INK });
    txt(ctx, d.hero, x - 10, 1010, { size: d.hero.length > 4 ? 300 : 440, weight: 700, align: 'left', font: SERIF, color: INK, spacing: -10 });
    txt(ctx, d.heroLabel, x, 1175, { size: 34, weight: 700, align: 'left', spacing: 10, color: '#a5561a' });
    ctx.fillStyle = 'rgba(28,23,18,0.25)'; ctx.fillRect(x, 1225, W - x * 2, 2);
    d.stats.forEach(([label, val], i) => {
      const xx = x + i * ((W - x * 2) / 3);
      txt(ctx, label, xx, 1300, { size: 24, weight: 700, align: 'left', spacing: 5, color: INK, alpha: 0.6 });
      txt(ctx, val, xx, 1390, { size: 84, weight: 700, align: 'left', font: SERIF, color: INK });
    });
    txt(ctx, '“Small steps, every day.”', x, 1540, { size: 40, weight: 400, align: 'left', font: SERIF, italic: true, color: INK, alpha: 0.7 });
  }
  function lineTerminal(ctx, d) {
    bgTerminal(ctx);
    const x = 100, size = 42, lh = 66;
    let y = 470;
    const line = (str, o = {}) => { txt(ctx, str, x, y, { size, weight: 500, align: 'left', font: MONO, color: '#e9e4da', ...o }); y += lh; };
    const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'line';
    txt(ctx, '● ● ●', x, 360, { size: 34, weight: 700, align: 'left', font: MONO, color: '#e39a3a', alpha: 0.8 });
    line(`summit ~ % streak --line ${slug}`, { color: AMBER });
    y += 20;
    const pad = (l) => (l.toLowerCase() + ' '.repeat(14)).slice(0, 13);
    line(`${pad('line')}${d.name.toLowerCase()}`);
    line(`${pad(d.num ? 'latest' : 'streak')}${d.hero}${d.num ? (d.unit ? ' ' + d.unit.toLowerCase() : '') : ' days'}`, { color: '#fff', weight: 700 });
    for (const [l, v] of d.stats) line(`${pad(l)}${v}`);
    y += 20;
    const blocks = d.wk.map((k) => (isDoneIn(d.checks, d.hid, k) ? '■' : k > todayKey() ? '·' : '□')).join(' ');
    line(`[ ${blocks} ]`, { color: AMBER });
    line('  this week', { alpha: 0.5 });
    y += 30;
    line('> keep going', { color: '#fff' });
    ctx.fillStyle = AMBER; ctx.fillRect(x + 330, y - lh - 36, 24, 44);
    txt(ctx, dateLine().toLowerCase(), x, 1560, { size: 28, weight: 500, align: 'left', font: MONO, alpha: 0.45 });
  }

  // --- month (all lines) styles ---
  function allData(profile) {
    const t = new Date(), y = t.getFullYear(), m = t.getMonth();
    const prefix = key(y, m, 1).slice(0, 7);
    const active = Object.keys(profile.checks).filter((k) => k.startsWith(prefix) && Object.keys(profile.checks[k]).length).length;
    return { profile, checks: profile.checks, y, m, dim: new Date(y, m + 1, 0).getDate(), active, monthName: MONTHS[m],
      rows: profile.habits.map((h) => ({ h, name: h.name || 'Untitled', streak: isNum(h) ? 0 : streakAtIn(profile.checks, h.id, todayKey()) })) };
  }
  function allClassic(ctx, a) {
    const cx = W / 2, wk = weekKeys();
    softShadow(ctx);
    wordmark(ctx, 360);
    txt(ctx, String(a.active), cx, 640, { size: 230, weight: 800, spacing: -8 });
    txt(ctx, `DAYS ACTIVE IN ${a.monthName.toUpperCase()}`, cx, 712, { size: 34, weight: 700, spacing: 8, alpha: 0.75 });
    let y = 840;
    for (const r of a.rows.slice(0, 5)) {
      txt(ctx, r.name, 180, y, { size: 54, weight: 700, align: 'left' });
      txt(ctx, r.streak ? `▲ ${r.streak}` : '—', 900, y, { size: 54, weight: 800, align: 'right', color: r.streak ? AMBER : '#fff', alpha: r.streak ? 1 : 0.4 });
      bar(ctx, 180, y + 30, wk, r.h.id, 86, 12, 12, a.checks);
      y += 138;
    }
    if (a.rows.length > 5) { txt(ctx, `+${a.rows.length - 5} more`, 180, y + 10, { size: 36, align: 'left', alpha: 0.6 }); y += 60; }
    txt(ctx, dateLine(), cx, y + 40, { size: 30, weight: 600, spacing: 6, alpha: 0.5 });
  }
  function allMatrix(ctx, a, clear = false) {
    if (clear) softShadow(ctx); else bgCard(ctx);
    const cx = W / 2;
    wordmark(ctx, 330);
    txt(ctx, `${a.monthName.toUpperCase()}`, cx, 450, { size: 40, weight: 800, spacing: 12 });
    txt(ctx, `${a.active} DAYS ACTIVE`, cx, 505, { size: 28, weight: 700, spacing: 7, color: AMBER });
    const rows = a.rows.slice(0, 11);
    const nameW = 250, x0 = 90, gridW = W - x0 * 2 - nameW;
    const pitch = gridW / a.dim, dot = Math.min(18, pitch - 4);
    const rowH = Math.min(86, 900 / Math.max(1, rows.length));
    let y = 600;
    const tk = todayKey();
    for (const r of rows) {
      ctx.save(); ctx.font = `700 34px ${F}`; let nm = r.name;
      while (ctx.measureText(nm).width > nameW - 24 && nm.length > 3) nm = nm.slice(0, -2);
      if (nm !== r.name) nm = nm.trimEnd() + '…';
      ctx.restore();
      txt(ctx, nm, x0, y + dot / 2 + 12, { size: 34, weight: 700, align: 'left' });
      for (let i = 0; i < a.dim; i++) {
        const k = key(a.y, a.m, i + 1);
        const on = isDoneIn(a.checks, r.h.id, k);
        ctx.save();
        ctx.globalAlpha = on ? 1 : k > tk ? (clear ? 0.2 : 0.08) : (clear ? 0.45 : 0.2);
        ctx.fillStyle = on ? AMBER : '#fff';
        ctx.beginPath(); ctx.roundRect(x0 + nameW + i * pitch, y, dot, dot, dot / 2); ctx.fill();
        ctx.restore();
      }
      y += rowH;
    }
    if (a.rows.length > rows.length) { txt(ctx, `+${a.rows.length - rows.length} more`, x0, y + 20, { size: 30, align: 'left', alpha: 0.55 }); y += 50; }
    txt(ctx, dateLine(), cx, Math.max(y + 80, 1480), { size: 28, weight: 600, spacing: 6, alpha: 0.5 });
  }
  function allPaper(ctx, a) {
    bgPaper(ctx);
    const x = 130;
    mark(ctx, x - 12, 250, 70, INK);
    txt(ctx, 'SUMMIT', x + 72, 297, { size: 30, weight: 800, align: 'left', spacing: 10, color: INK });
    txt(ctx, dateLine(), W - x, 297, { size: 26, weight: 600, align: 'right', spacing: 5, color: INK, alpha: 0.55 });
    ctx.fillStyle = INK; ctx.fillRect(x, 340, W - x * 2, 3);
    txt(ctx, a.monthName, x, 500, { size: 130, weight: 400, align: 'left', font: SERIF, italic: true, color: INK });
    txt(ctx, `${a.active} days active`, x, 580, { size: 40, weight: 400, align: 'left', font: SERIF, color: '#a5561a' });
    let y = 720;
    for (const r of a.rows.slice(0, 9)) {
      txt(ctx, r.name, x, y, { size: 52, weight: 400, align: 'left', font: SERIF, color: INK });
      txt(ctx, r.streak ? String(r.streak) : '—', W - x, y, { size: 52, weight: 700, align: 'right', font: SERIF, color: INK, alpha: r.streak ? 1 : 0.4 });
      ctx.fillStyle = 'rgba(28,23,18,0.15)'; ctx.fillRect(x, y + 28, W - x * 2, 2);
      y += 92;
    }
    txt(ctx, 'streak, in days', W - x, y + 10, { size: 28, weight: 400, align: 'right', font: SERIF, italic: true, color: INK, alpha: 0.55 });
  }
  function allTerminal(ctx, a) {
    bgTerminal(ctx);
    const x = 100, size = 40, lh = 62;
    let y = 470;
    const line = (str, o = {}) => { txt(ctx, str, x, y, { size, weight: 500, align: 'left', font: MONO, color: '#e9e4da', ...o }); y += lh; };
    txt(ctx, '● ● ●', x, 360, { size: 34, weight: 700, align: 'left', font: MONO, color: '#e39a3a', alpha: 0.8 });
    line(`summit ~ % month --${a.monthName.toLowerCase()}`, { color: AMBER });
    y += 16;
    line(`active days  ${a.active}/${a.dim}`, { color: '#fff', weight: 700 });
    y += 16;
    for (const r of a.rows.slice(0, 10)) {
      const nm = (r.name.toLowerCase() + ' '.repeat(20)).slice(0, 18);
      line(`${nm} ${r.streak ? '▲ ' + r.streak : '-'}`, { alpha: r.streak ? 1 : 0.55 });
    }
    y += 24;
    line('> keep going', { color: '#fff' });
    ctx.fillStyle = AMBER; ctx.fillRect(x + 312, y - lh - 34, 22, 42);
  }

  // --- daily styles ---
  function dailyQuote(ctx, clear = false) {
    const { p, g } = todaysPage();
    if (clear) softShadow(ctx); else bgBlack(ctx, 0.2);
    if (g && g.head) { vibeNote(ctx, g); return; }
    if (g && g.hard) { if (!clear) bgBlack(ctx, 0); hardLine(ctx, g.hard, p.t); return; }
    const cx = W / 2, maxW = 840;
    const quote = g ? g.q : p.lead;
    let size = 86, lines;
    for (; size > 52; size -= 4) { lines = wrapText(ctx, quote, maxW, size, 400, SERIF, true); if (lines.length * size * 1.26 <= 860) break; }
    const lh = Math.round(size * 1.26), blockH = lines.length * lh;
    let y = Math.round(H / 2 - blockH / 2) + 40;
    txt(ctx, '“', cx, y - 70, { size: 220, weight: 700, font: SERIF, color: '#e39a3a' });
    for (const l of lines) { txt(ctx, l, cx, y, { size, weight: 400, font: SERIF, italic: true }); y += lh; }
    txt(ctx, p.t.toUpperCase(), cx, y + 60, { size: 30, weight: 800, spacing: 10, color: AMBER });
    wordmark(ctx, 1600);
  }
  // Paper's layout on black, with the whole page: today's quote, the main line, both paragraphs and Try today.
  function dailyNight(ctx) {
    const { p, g } = todaysPage();
    const BG = '#070707', FG = '#f2ece2', ACC = '#e39a3a';
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.strokeStyle = 'rgba(242,236,226,0.16)'; ctx.lineWidth = 2; ctx.strokeRect(60, 60, W - 120, H - 120); ctx.restore();
    const x = 130, maxW = W - x * 2;
    mark(ctx, x - 12, 250, 70, FG);
    txt(ctx, 'SUMMIT', x + 72, 297, { size: 30, weight: 800, align: 'left', spacing: 10, color: FG });
    txt(ctx, dateLine(), W - x, 297, { size: 26, weight: 600, align: 'right', spacing: 5, color: FG, alpha: 0.5 });
    ctx.fillStyle = FG; ctx.fillRect(x, 340, maxW, 3);
    txt(ctx, `TODAY'S PAGE · ${p.t.toUpperCase()}`, x, 450, { size: 28, weight: 700, align: 'left', spacing: 7, color: ACC });
    const quoteText = g ? (g.hard ? [g.hard] : g.head ? [g.head, ...(g.list || []), g.end].filter(Boolean) : [g.q]) : [];
    const qHard = !!(g && g.hard);
    // shrink everything together until the page fits above the bottom border
    let s = 1, L;
    for (; s >= 0.7; s -= 0.04) {
      const z = (n) => Math.round(n * s);
      L = { s, z,
        quote: quoteText.map((t) => qHard ? wrapText(ctx, t, maxW - 40, z(50), 900) : wrapText(ctx, t, maxW - 40, z(42), 400, SERIF, !g.head)),
        lead: wrapText(ctx, p.lead, maxW, z(76), 400, SERIF),
        body: p.body.map((b) => wrapText(ctx, b, maxW, z(36), 400, SERIF)),
        tl: wrapText(ctx, p.try, maxW - 50, z(38), 400, SERIF, true) };
      const qH = L.quote.length ? L.quote.reduce((a, b) => a + b.length, 0) * z(58) + z(70) : 0;
      const h = qH + L.lead.length * z(92) + z(30) + L.body.reduce((a, b) => a + b.length * z(52) + z(22), 0) + z(20) + z(96) + L.tl.length * z(54);
      L.qH = qH;
      if (530 + z(30) + h <= H - 140) break;
    }
    const z = L.z;
    let y = 530;
    if (L.quote.length) {
      const top = y - z(42);
      let qy = y;
      for (const block of L.quote) for (const l of block) {
        if (qHard) txt(ctx, l, x + 40, qy, { size: z(50), weight: 900, align: 'left', color: RED });
        else txt(ctx, l, x + 40, qy, { size: z(42), weight: 400, align: 'left', font: SERIF, italic: !g.head, color: FG, alpha: 0.92 });
        qy += z(58);
      }
      ctx.fillStyle = ACC; ctx.fillRect(x, top, 6, qy - top - z(30));
      y += L.qH;
    }
    y += z(30);
    for (const l of L.lead) { txt(ctx, l, x, y, { size: z(76), weight: 400, align: 'left', font: SERIF, color: FG }); y += z(92); }
    y += z(30);
    for (const para of L.body) {
      for (const l of para) { txt(ctx, l, x, y, { size: z(36), weight: 400, align: 'left', font: SERIF, color: FG, alpha: 0.72 }); y += z(52); }
      y += z(22);
    }
    y += z(20);
    ctx.fillStyle = 'rgba(227,154,58,0.08)';
    ctx.fillRect(x, y, maxW, z(94) + L.tl.length * z(54));
    ctx.fillStyle = ACC; ctx.fillRect(x, y, 6, z(94) + L.tl.length * z(54));
    txt(ctx, 'TRY TODAY', x + 40, y + z(40), { size: z(24), weight: 800, align: 'left', spacing: 6, color: ACC });
    let ty = y + z(96);
    for (const l of L.tl) { txt(ctx, l, x + 40, ty, { size: z(38), weight: 400, align: 'left', font: SERIF, italic: true, color: FG }); ty += z(54); }
  }
  // A hard line: heavy red capitals on black, nothing else in the way.
  function hardLine(ctx, text, title) {
    const cx = W / 2, maxW = 860;
    let size = 132, lines;
    const widest = (ls, sz) => { ctx.save(); ctx.font = `900 ${sz}px ${F}`; const w = Math.max(...ls.map((l) => ctx.measureText(l).width)); ctx.restore(); return w; };
    for (; size > 64; size -= 6) { lines = wrapText(ctx, text, maxW, size, 900); if (lines.length * size * 1.02 <= 700 && widest(lines, size) <= maxW - 40) break; }
    const lh = Math.round(size * 1.02), blockH = lines.length * lh;
    let y = Math.round(H / 2 - blockH / 2) - 40 + size * 0.8;
    for (const l of lines) { txt(ctx, l, cx, y, { size, weight: 900, color: RED, spacing: -2 }); y += lh; }
    txt(ctx, title.toUpperCase(), cx, y + 70, { size: 28, weight: 800, spacing: 10, alpha: 0.7 });
    wordmark(ctx, 1600);
  }
  // A notes-app page: plain serif, left aligned, the list one line per item.
  function vibeNote(ctx, g) {
    const x = 120, maxW = W - x * 2;
    const blocks = [[g.head], g.list || [], g.end ? [g.end] : []].filter((b) => b.length);
    let size = 66, layout;
    for (; size >= 40; size -= 2) {
      const lh = Math.round(size * 1.32), gap = Math.round(size * 0.62);
      layout = blocks.map((b) => b.map((t) => wrapText(ctx, t, maxW, size, 400, SERIF)));
      const h = layout.reduce((a, b) => a + b.reduce((c, l) => c + l.length * lh, 0), 0) + gap * (layout.length - 1);
      layout.h = h; layout.lh = lh; layout.gap = gap;
      if (h <= 1060) break;
    }
    let y = Math.round(H / 2 - layout.h / 2) - 20 + size;
    for (const b of layout) {
      for (const item of b) for (const l of item) { txt(ctx, l, x, y, { size, weight: 400, align: 'left', font: SERIF }); y += layout.lh; }
      y += layout.gap;
    }
    wordmark(ctx, 1600);
  }
  function dailyPaper(ctx) {
    const { p } = todaysPage();
    bgPaper(ctx);
    const x = 130, maxW = W - x * 2;
    mark(ctx, x - 12, 250, 70, INK);
    txt(ctx, 'SUMMIT', x + 72, 297, { size: 30, weight: 800, align: 'left', spacing: 10, color: INK });
    txt(ctx, dateLine(), W - x, 297, { size: 26, weight: 600, align: 'right', spacing: 5, color: INK, alpha: 0.55 });
    ctx.fillStyle = INK; ctx.fillRect(x, 340, maxW, 3);
    txt(ctx, `TODAY'S PAGE · ${p.t.toUpperCase()}`, x, 450, { size: 28, weight: 700, align: 'left', spacing: 7, color: '#a5561a' });
    let y = 560;
    for (const l of wrapText(ctx, p.lead, maxW, 76, 400, SERIF)) { txt(ctx, l, x, y, { size: 76, weight: 400, align: 'left', font: SERIF, color: INK }); y += 92; }
    y += 30;
    for (const para of p.body.slice(0, 2)) {
      for (const l of wrapText(ctx, para, maxW, 36, 400, SERIF)) { txt(ctx, l, x, y, { size: 36, weight: 400, align: 'left', font: SERIF, color: INK, alpha: 0.8 }); y += 52; }
      y += 22;
    }
    y += 20;
    ctx.fillStyle = INK; ctx.fillRect(x, y, 6, 1);
    const tl = wrapText(ctx, p.try, maxW - 50, 38, 400, SERIF, true);
    ctx.fillStyle = '#a5561a'; ctx.fillRect(x, y, 6, 70 + tl.length * 54);
    txt(ctx, 'TRY TODAY', x + 40, y + 40, { size: 24, weight: 800, align: 'left', spacing: 6, color: '#a5561a' });
    let ty = y + 96;
    for (const l of tl) { txt(ctx, l, x + 40, ty, { size: 38, weight: 400, align: 'left', font: SERIF, italic: true, color: INK }); ty += 54; }
  }

  const STYLES = {
    line: [
      { id: 'classic', name: 'Classic', draw: (ctx, pr) => { bgCard(ctx); lineClassic(ctx, lineData(pr, shareTarget)); } },
      { id: 'clear', name: 'Classic', clear: true, draw: (ctx, pr) => lineClassic(ctx, lineData(pr, shareTarget)) },
      { id: 'stack', name: 'Stack', clear: true, draw: (ctx, pr) => lineStack(ctx, lineData(pr, shareTarget)) },
      { id: 'month', name: 'Month', draw: (ctx, pr) => lineMonth(ctx, lineData(pr, shareTarget)) },
      { id: 'month-clear', name: 'Month', clear: true, draw: (ctx, pr) => lineMonth(ctx, lineData(pr, shareTarget), true) },
      { id: 'ring', name: 'Ring', draw: (ctx, pr) => lineRing(ctx, lineData(pr, shareTarget)) },
      { id: 'ring-clear', name: 'Ring', clear: true, draw: (ctx, pr) => lineRing(ctx, lineData(pr, shareTarget), true) },
      { id: 'neon', name: 'Neon', draw: (ctx, pr) => lineNeon(ctx, lineData(pr, shareTarget)) },
      { id: 'paper', name: 'Paper', draw: (ctx, pr) => linePaper(ctx, lineData(pr, shareTarget)) },
      { id: 'terminal', name: 'Terminal', draw: (ctx, pr) => lineTerminal(ctx, lineData(pr, shareTarget)) },
    ],
    all: [
      { id: 'classic', name: 'Classic', draw: (ctx, pr) => { bgCard(ctx); allClassic(ctx, allData(pr)); } },
      { id: 'clear', name: 'Classic', clear: true, draw: (ctx, pr) => allClassic(ctx, allData(pr)) },
      { id: 'matrix', name: 'Matrix', draw: (ctx, pr) => allMatrix(ctx, allData(pr)) },
      { id: 'matrix-clear', name: 'Matrix', clear: true, draw: (ctx, pr) => allMatrix(ctx, allData(pr), true) },
      { id: 'paper', name: 'Paper', draw: (ctx, pr) => allPaper(ctx, allData(pr)) },
      { id: 'terminal', name: 'Terminal', draw: (ctx, pr) => allTerminal(ctx, allData(pr)) },
    ],
    daily: [
      { id: 'card', name: 'Card', draw: (ctx) => { bgCard(ctx); drawDaily(ctx, false); } },
      { id: 'clear', name: 'Card', clear: true, draw: (ctx) => drawDaily(ctx, true) },
      { id: 'quote', name: 'Quote', draw: (ctx) => dailyQuote(ctx) },
      { id: 'quote-clear', name: 'Quote', clear: true, draw: (ctx) => dailyQuote(ctx, true) },
      { id: 'paper', name: 'Paper', draw: (ctx) => dailyPaper(ctx) },
      { id: 'night', name: 'Paper Black', draw: (ctx) => dailyNight(ctx) },
    ],
  };
  const kindOf = (t) => (t === 'daily' ? 'daily' : t === 'all' ? 'all' : 'line');
  function styleList() { return STYLES[kindOf(shareTarget)]; }
  const modeList = () => styleList().filter((x) => !!x.clear === (state.shareMode === 'clear'));
  const modeKey = () => kindOf(shareTarget) + ':' + state.shareMode;
  function curStyle() {
    const list = modeList();
    return list.find((x) => x.id === state.shareStyles[modeKey()]) || list[0];
  }

  // Draws the current shareTarget in a style for a given profile (yours by default) into the share canvas.
  function drawCardFor(profile, styleId) {
    const c = $('shareCanvas');
    const ctx = c.getContext('2d');
    const list = styleList();
    const st = list.find((x) => x.id === styleId) || list[0];
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    noShadow(ctx);
    try { st.draw(ctx, profile); } catch (err) { console.error(err); }
    ctx.restore();
    shareFile = null; shareBlob = null;
    $('shareBtn').disabled = true;
    c.toBlob((b) => {
      shareBlob = b;
      shareFile = new File([b], `summit-${todayKey()}-${st.id}.png`, { type: 'image/png' });
      $('shareBtn').disabled = false;
    }, 'image/png');
  }
  const drawCard = () => drawCardFor(state, curStyle().id);

  function openShare(target) {
    shareTarget = target;
    const h = habitById(target);
    $('shareTitle').textContent = target === 'daily' ? todaysPage().p.t : target === 'all' ? MONTHS[new Date().getMonth()] : (h && h.name) || 'Summit';
    renderStyleNav();
    drawCard();
    showSheet('share');
  }
  function renderStyleNav() {
    const list = modeList(), st = curStyle();
    const i = list.indexOf(st);
    for (const b of $('shareMode').querySelectorAll('[data-mode]')) {
      const on = b.dataset.mode === state.shareMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on);
    }
    const many = list.length > 1;
    $('stylePrev').hidden = !many; $('styleNext').hidden = !many; $('styleDots').hidden = !many;
    $('styleName').textContent = st.name;
    $('styleCount').textContent = `${i + 1} / ${list.length}`;
    $('styleDots').innerHTML = list.map((x, j) => `<button class="${j === i ? 'on' : ''}" data-style="${j}" aria-label="${esc(x.name)}"></button>`).join('');
    $('storyPreview').classList.toggle('clear', !!st.clear);
    $('shareHint').textContent = st.clear
      ? 'Save it, then drop it on any photo in your Instagram story.'
      : 'Share it straight to your Instagram story.';
  }
  function stepStyle(dir, to) {
    const list = modeList();
    if (list.length < 2) return;
    const i = list.indexOf(curStyle());
    const j = to !== undefined ? to : (i + dir + list.length) % list.length;
    if (j === i) return;
    state.shareStyles[modeKey()] = list[j].id;
    save();
    renderStyleNav();
    const c = $('shareCanvas');
    c.classList.remove('swap-l', 'swap-r'); void c.offsetWidth;
    c.classList.add((to !== undefined ? j > i : dir > 0) ? 'swap-l' : 'swap-r');
    drawCard();
  }
  $('shareMode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === state.shareMode) return;
    state.shareMode = b.dataset.mode;
    save(); renderStyleNav(); drawCard();
  });
  $('stylePrev').onclick = () => stepStyle(-1);
  $('styleNext').onclick = () => stepStyle(1);
  $('styleDots').addEventListener('click', (e) => { const b = e.target.closest('[data-style]'); if (b) stepStyle(0, +b.dataset.style); });
  let swipeX = null, swipeY = null;
  $('storyPreview').addEventListener('pointerdown', (e) => {
    if (e.target.closest('.sp-nav')) return;
    swipeX = e.clientX; swipeY = e.clientY;
  });
  addEventListener('pointerup', (e) => {
    if (swipeX === null) return;
    const dx = e.clientX - swipeX, dy = e.clientY - swipeY;
    swipeX = null;
    if ($('share').hidden) return;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { stepStyle(dx < 0 ? 1 : -1); return; }
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const r = $('storyPreview').getBoundingClientRect();
      stepStyle(e.clientX < r.left + r.width / 3 ? -1 : 1);
    }
  });
  addEventListener('keydown', (e) => {
    if ($('share').hidden) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stepStyle(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepStyle(-1); }
  });
  $('shareHabit').onclick = () => { commitName(); const id = editing; editing = null; hideSheets(); render(); openShare(id); };
  $('closeShare').onclick = () => hideSheets();
  $('shareBtn').onclick = () => {
    if (!shareFile) return;
    if (navigator.canShare && navigator.canShare({ files: [shareFile] })) {
      navigator.share({ files: [shareFile], title: 'Summit' }).catch(() => {});
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(shareBlob);
    a.download = shareFile.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // keep "today" honest if the app is left open past midnight
  let lastDay = todayKey();
  const tick = () => { if (todayKey() !== lastDay) { lastDay = todayKey(); render(); } };
  setInterval(tick, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  render();
  scrollToToday(false);
  takeImportLink().then((took) => { if (!took) restoreIfEmpty(); });
  loadBackupDir();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // pull new versions whenever the app is reopened; reload once the new worker takes over
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) location.reload();
      hadController = true;
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      setInterval(check, 30 * 60 * 1000);
    }).catch(() => {});
  }
})();
