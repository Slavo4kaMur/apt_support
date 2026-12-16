(() => {
  'use strict';

  const STATUS = {
    new: { label: 'Новая', badge: 'badge-new' },
    in_progress: { label: 'В работе', badge: 'badge-in_progress' },
    closed: { label: 'Закрыта', badge: 'badge-closed' },
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    clock: $('clock'),
    today: $('today'),
    connection: $('connection'),
    connectionText: $('connectionText'),
    statNew: $('statNew'),
    statProgress: $('statProgress'),
    statActive: $('statActive'),
    statClosed: $('statClosed'),
    board: $('board'),
    empty: $('empty'),
    remainingCount: $('remainingCount'),
    remainingLabel: $('remainingLabel'),
    dots: $('dots'),
    pageLabel: $('pageLabel'),
    rotateLabel: $('rotateLabel'),
    progressBar: $('progressBar'),
    lastUpdate: $('lastUpdate'),
    boardHint: $('boardHint'),
    soundToggle: $('soundToggle'),
    toast: $('toast'),
  };

  const state = {
    tickets: [],
    total: 0,
    page: 0,
    pageSize: 6,
    signature: '',
    meta: { rotateMs: 12000, timezone: 'Europe/Moscow' },
    serverOffset: 0,
    rotateStartedAt: 0,
    soundEnabled: true,
    knownTicketIds: null,
    audioContext: null,
    audioUnlocked: false,
    online: null,
    toastTimer: null,
    toastHideTimer: null,
  };

  const numberFormat = new Intl.NumberFormat('ru-RU');
  const fmtCache = new Map();

  function tz() { return state.meta.timezone || 'Europe/Moscow'; }
  function fmt(kind) {
    const key = kind + '|' + tz();
    const cached = fmtCache.get(key);
    if (cached) return cached;
    let opt;
    if (kind === 'clock') opt = { timeZone: tz(), hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' };
    else if (kind === 'date') opt = { timeZone: tz(), weekday: 'long', day: 'numeric', month: 'long' };
    else opt = { timeZone: tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    let inst;
    try { inst = new Intl.DateTimeFormat('ru-RU', opt); } catch { inst = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
    fmtCache.set(key, inst);
    return inst;
  }
  function formatClock(ms) { return fmt('clock').format(new Date(ms)); }
  function formatDate(ms) { return fmt('date').format(new Date(ms)); }
  function formatShort(ms) { return fmt('short').format(new Date(ms)); }
  function nowServer() { return Date.now() + state.serverOffset; }

  function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    if (totalSeconds < 60) return totalSeconds + ' сек';
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes < 60) return totalMinutes + ' мин';
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours < 24) return minutes > 0 ? hours + ' ч ' + minutes + ' мин' : hours + ' ч';
    const days = Math.floor(hours / 24);
    const rest = hours % 24;
    return rest > 0 ? days + ' д ' + rest + ' ч' : days + ' д';
  }

  function plural(n, one, few, many) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  }

  function create(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function readSoundSetting() {
    try { return window.localStorage.getItem('itdesk.tv.sound') !== '0'; } catch { return true; }
  }
  function writeSoundSetting(enabled) {
    try { window.localStorage.setItem('itdesk.tv.sound', enabled ? '1' : '0'); } catch {}
  }
  function setSound(enabled, persist) {
    state.soundEnabled = enabled;
    if (els.soundToggle) {
      els.soundToggle.textContent = enabled ? 'Звук вкл' : 'Звук выкл';
      els.soundToggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      els.soundToggle.title = enabled ? 'Выключить звук новой заявки' : 'Включить звук новой заявки';
    }
    if (persist) writeSoundSetting(enabled);
  }
  function unlockAudio() {
    if (state.audioUnlocked) return;
    const AudioClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioClass) { state.audioUnlocked = true; return; }
    try {
      if (!state.audioContext) state.audioContext = new AudioClass();
      if (state.audioContext.state === 'suspended') {
        const resumed = state.audioContext.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
      }
      state.audioUnlocked = true;
    } catch { state.audioUnlocked = true; }
  }
  function playNewTicketSound() {
    if (!state.soundEnabled || document.hidden) return;
    unlockAudio();
    const context = state.audioContext;
    if (!context) return;
    if (context.state === 'suspended') {
      const resumed = context.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
    const now = context.currentTime;
    const notes = [
      { freq: 880, at: 0, duration: 0.24, volume: 0.13 },
      { freq: 1174.66, at: 0.14, duration: 0.34, volume: 0.11 },
    ];
    notes.forEach((note) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + note.at;
      const end = start + note.duration;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(note.freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(note.volume, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end);
    });
  }

  function setOnline(ok) {
    const prev = state.online;
    state.online = ok;
    els.connection.classList.remove('is-loading', 'is-online', 'is-offline');
    els.connection.classList.add(ok ? 'is-online' : 'is-offline');
    els.connectionText.textContent = ok ? 'Онлайн' : 'Нет связи';
    if (prev === true && !ok) showToast('Нет связи с сервером. Пробуем ещё раз.', true);
    if (prev === false && ok) showToast('Связь восстановлена');
  }

  function tickClock() {
    const now = Date.now();
    els.clock.textContent = formatClock(now);
    const today = formatDate(now);
    els.today.textContent = today.charAt(0).toUpperCase() + today.slice(1);
  }

  async function loadSummary() {
    try {
      const r = await fetch('/api/summary', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      applySummary(data);
      setOnline(true);
    } catch (e) {
      console.warn('[tv] summary', e);
      setOnline(false);
    }
  }

  function applySummary(data) {
    state.meta.rotateMs = Math.max(3000, Number(data.meta?.rotateMs) || state.meta.rotateMs);
    state.meta.timezone = data.meta?.timezone || state.meta.timezone;
    fmtCache.clear();
    tickClock();
    els.statNew.textContent = numberFormat.format(Number(data.newCount) || 0);
    els.statProgress.textContent = numberFormat.format(Number(data.inProgressCount) || 0);
    els.statActive.textContent = numberFormat.format(Number(data.activeCount) || 0);
    els.statClosed.textContent = numberFormat.format(Number(data.closedToday) || 0);
  }

  function pageCount() {
    return Math.max(1, Math.ceil(state.tickets.length / state.pageSize));
  }
  function visibleTickets() {
    const start = state.page * state.pageSize;
    return state.tickets.slice(start, start + state.pageSize);
  }

  async function loadTickets() {
    try {
      const params = new URLSearchParams({ status: 'active', limit: '500' });
      const r = await fetch('/api/tickets?' + params.toString(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      state.total = Number(data.total) || 0;
      state.serverOffset = Number(data.serverTime) - Date.now();

      const incoming = Array.isArray(data.tickets) ? data.tickets : [];
      const ids = new Set(incoming.map((t) => String(t.id)));
      const first = state.knownTicketIds === null;
      const fresh = first ? [] : Array.from(ids).filter((id) => !state.knownTicketIds.has(id));
      if (first) state.knownTicketIds = new Set(ids);
      else ids.forEach((id) => state.knownTicketIds.add(id));

      const signature = JSON.stringify(incoming.map((t) => [t.id, t.status, t.updatedAt, t.cabinet, t.problem, t.assignee?.name || '']));
      const changed = signature !== state.signature;
      state.tickets = incoming;
      state.signature = signature;

      const pages = pageCount();
      if (state.page > pages - 1) state.page = pages - 1;
      if (state.page < 0) state.page = 0;

      if (changed) renderBoard(); else { renderFooter(); updateTimers(); }
      els.lastUpdate.textContent = 'Обновлено ' + formatShort(Number(data.serverTime) || Date.now());
      setOnline(true);

      if (!first && fresh.length > 0) playNewTicketSound();
    } catch (e) {
      console.warn('[tv] tickets', e);
      setOnline(false);
    }
  }

  function renderBoard() {
    const items = visibleTickets();
    if (items.length === 0) {
      els.board.replaceChildren();
      els.board.hidden = true;
      els.empty.hidden = false;
    } else {
      els.empty.hidden = true;
      els.board.hidden = false;
      els.board.replaceChildren(...items.map(createCard));
    }
    renderFooter();
    updateTimers();
    if (!state.rotateStartedAt) resetRotation();
  }

  function createCard(ticket) {
    const status = STATUS[ticket.status] || STATUS.new;
    const card = create('article', 'card status-' + ticket.status);

    const top = create('div', 'card-top');
    const meta = create('div', 'card-main-meta');
    meta.append(create('span', 'ticket-number', ticket.number || ('#' + ticket.id)));
    meta.append(create('span', 'cabinet', 'Каб. ' + (ticket.cabinet || '—')));
    top.append(meta);
    top.append(create('span', 'badge ' + status.badge, status.label));

    const problem = create('p', 'card-problem', ticket.problem || '');

    const foot = create('div', 'card-foot');
    const elapsed = create('span', 'card-elapsed', '—');
    elapsed.dataset.timer = ticket.status;
    elapsed.dataset.start = String(ticket.status === 'in_progress' ? (ticket.takenAt || ticket.createdAt) : ticket.createdAt);
    if (ticket.status === 'closed') elapsed.dataset.end = String(ticket.closedAt || ticket.updatedAt);

    const person = create('span', 'card-person');
    if (ticket.assignee && ticket.assignee.name) {
      person.textContent = ticket.assignee.name;
    } else {
      person.textContent = 'Не назначен';
      person.classList.add('is-unassigned');
    }

    foot.append(elapsed, person);
    card.append(top, problem, foot);
    return card;
  }

  function updateTimers() {
    const now = nowServer();
    document.querySelectorAll('[data-timer]').forEach((node) => {
      const status = node.dataset.timer;
      const start = Number(node.dataset.start);
      if (!Number.isFinite(start)) return;
      if (status === 'closed') {
        const end = Number(node.dataset.end) || now;
        node.textContent = 'Решено за ' + formatDuration(end - start);
        node.classList.remove('is-old');
      } else if (status === 'in_progress') {
        const elapsed = now - start;
        node.textContent = 'В работе ' + formatDuration(elapsed);
        node.classList.toggle('is-old', elapsed > 24 * 60 * 60 * 1000);
      } else {
        const elapsed = now - start;
        node.textContent = 'Ожидает ' + formatDuration(elapsed);
        node.classList.toggle('is-old', elapsed > 2 * 60 * 60 * 1000);
      }
    });
  }

  function renderFooter() {
    const pages = pageCount();
    const shown = visibleTickets().length;
    const totalLoaded = state.tickets.length;
    const remaining = Math.max(0, totalLoaded - (state.page + 1) * state.pageSize);

    if (remaining > 0) {
      els.remainingCount.textContent = 'Ещё ' + remaining;
      els.remainingLabel.textContent = plural(remaining, 'заявка', 'заявки', 'заявок');
    } else {
      els.remainingCount.textContent = totalLoaded > 0 ? 'Все' : '0';
      els.remainingLabel.textContent = totalLoaded > 0 ? 'заявки показаны' : 'заявок';
    }

    els.pageLabel.textContent = 'Страница ' + (state.page + 1) + ' из ' + pages;

    els.dots.replaceChildren();
    for (let index = 0; index < pages; index += 1) {
      const dot = create('span', 'dot' + (index === state.page ? ' is-active' : ''));
      els.dots.append(dot);
    }
  }

  let progressAnimation = null;
  function restartProgress() {
    if (typeof els.progressBar.animate !== 'function') return;
    if (progressAnimation) { progressAnimation.cancel(); progressAnimation = null; }
    if (pageCount() <= 1) { els.progressBar.style.transform = 'scaleX(0)'; return; }
    progressAnimation = els.progressBar.animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: state.meta.rotateMs, easing: 'linear', fill: 'both' },
    );
  }
  function resetRotation() {
    state.rotateStartedAt = performance.now();
    restartProgress();
    rotationTick();
  }
  function rotationTick() {
    if (!state.rotateStartedAt) return;
    const pages = pageCount();
    if (pages <= 1 || document.visibilityState !== 'visible') {
      els.rotateLabel.textContent = pages <= 1 ? (state.tickets.length ? '1 стр.' : '—') : '—';
      return;
    }
    const elapsed = performance.now() - state.rotateStartedAt;
    const left = Math.max(0, Math.ceil((state.meta.rotateMs - elapsed) / 1000));
    els.rotateLabel.textContent = left + ' с';
    if (elapsed >= state.meta.rotateMs) {
      state.page = (state.page + 1) % pages;
      renderBoard();
      resetRotation();
    }
  }

  function showToast(message, isError) {
    window.clearTimeout(state.toastTimer);
    window.clearTimeout(state.toastHideTimer);
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', Boolean(isError));
    els.toast.hidden = false;
    els.toast.classList.remove('is-visible');
    window.requestAnimationFrame(() => els.toast.classList.add('is-visible'));
    state.toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible');
      state.toastHideTimer = window.setTimeout(() => { els.toast.hidden = true; }, 230);
    }, 3400);
  }

  function bindEvents() {
    document.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
    document.addEventListener('keydown', unlockAudio, { once: true });
    els.soundToggle.addEventListener('click', () => { unlockAudio(); setSound(!state.soundEnabled, true); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { resetRotation(); refreshAll(); }
    });
  }

  async function refreshAll() {
    await Promise.all([loadSummary(), loadTickets()]);
  }

  function startTimers() {
    tickClock();
    window.setInterval(tickClock, 1000);
    window.setInterval(updateTimers, 1000);
    window.setInterval(rotationTick, 250);
    window.setInterval(loadSummary, 15000);
    window.setInterval(loadTickets, 10000);
  }

  function init() {
    setSound(readSoundSetting(), false);
    bindEvents();
    startTimers();
    resetRotation();
    refreshAll();
  }

  init();
})();
