(() => {
  'use strict';

  const STATUS = {
    new: { label: 'Новая', badge: 'badge-new' },
    in_progress: { label: 'В работе', badge: 'badge-in_progress' },
    closed: { label: 'Закрыта', badge: 'badge-closed' },
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    board: $('board'),
    empty: $('empty'),
    pageLabel: $('pageLabel'),
    rotateLabel: $('rotateLabel'),
    progressBar: $('progressBar'),
    pager: document.querySelector('.pager'),
  };

  const state = {
    tickets: [],
    page: 0,
    pageSize: 9,
    signature: '',
    rotateMs: 12000,
    serverOffset: 0,
    rotateStartedAt: 0,
    knownTicketIds: null,
    lastEventId: null,
    audioContext: null,
    audioUnlocked: false,
    soundEnabled: true,
  };

  function readSoundSetting() {
    try { return window.localStorage.getItem('itdesk.tv.sound') !== '0'; } catch { return true; }
  }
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

  function create(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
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

  function playDefaultNotes(context, kind = 'new') {
    const now = context.currentTime;
    const notes = kind === 'close'
      ? [
          { freq: 659.25, at: 0, duration: 0.22, volume: 0.12 },
          { freq: 523.25, at: 0.16, duration: 0.36, volume: 0.1 },
        ]
      : [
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

  async function playSelectedSound(context, kind = 'new') {
    try {
      const r = await fetch('/api/sounds', { cache: 'no-store', credentials: 'same-origin' });
      const info = await r.json().catch(() => ({}));
      const name = String((kind === 'close' ? info.closeCurrent : info.current) || 'default');
      if (!r.ok || name === 'default' || name === '') {
        playDefaultNotes(context, kind);
        return;
      }
      const params = kind === 'close' ? '?kind=close&t=' : '?t=';
      const audio = new Audio('/api/sounds/audio' + params + Date.now());
      audio.volume = 0.9;
      await audio.play();
    } catch {
      playDefaultNotes(context, kind);
    }
  }

  function playAlertSound(kind) {
    if (!state.soundEnabled || document.hidden) return;
    unlockAudio();
    const context = state.audioContext;
    if (!context) return;
    if (context.state === 'suspended') {
      const resumed = context.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
    playSelectedSound(context, kind);
  }

  function playNewTicketSound() { playAlertSound('new'); }
  function playCloseTicketSound() { playAlertSound('close'); }

  async function loadSummary() {
    try {
      const r = await fetch('/api/summary', { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      state.rotateMs = Math.max(3000, Number(data.meta?.rotateMs) || state.rotateMs);
    } catch {}
  }

  let activityLoading = false;

  async function loadActivity() {
    if (activityLoading) return;
    activityLoading = true;
    try {
      const after = state.lastEventId === null ? 0 : state.lastEventId;
      const r = await fetch('/api/activity?after=' + after, { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      const first = state.lastEventId === null;
      state.lastEventId = Number(data.lastId) || 0;
      if (!first && Array.isArray(data.events) && data.events.some((event) => event.type === 'closed')) {
        playCloseTicketSound();
      }
    } catch {} finally {
      activityLoading = false;
    }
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
      if (!r.ok) return;
      const data = await r.json();
      state.serverOffset = Number(data.serverTime) - Date.now();

      const incoming = Array.isArray(data.tickets) ? data.tickets : [];
      const ids = new Set(incoming.map((t) => String(t.id)));
      const first = state.knownTicketIds === null;
      const fresh = first ? [] : Array.from(ids).filter((id) => !state.knownTicketIds.has(id));
      if (first) state.knownTicketIds = new Set(ids);
      else ids.forEach((id) => state.knownTicketIds.add(id));

      const signature = JSON.stringify(incoming.map((t) => [t.id, t.status, t.updatedAt, t.cabinet, t.problem, t.assignee?.name || '', t.takenAt, t.closedAt, t.createdAt]));
      const changed = signature !== state.signature;
      state.tickets = incoming;
      state.signature = signature;

      const pages = pageCount();
      if (state.page > pages - 1) state.page = pages - 1;
      if (state.page < 0) state.page = 0;

      if (changed) renderBoard(); else updateTimers();
      renderPager();
      if (!state.rotateStartedAt) resetRotation();
      if (!first && fresh.length > 0) playNewTicketSound();
    } catch {}
  }

  function renderBoard() {
    const items = visibleTickets();
    if (items.length === 0) {
      els.board.replaceChildren();
      els.board.hidden = true;
      els.empty.hidden = false;
      return;
    }
    els.empty.hidden = true;
    els.board.hidden = false;
    els.board.replaceChildren(...items.map(createCard));
    updateTimers();
  }

  function displayCabinet(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^\[(.+?)\]\s*(.*)$/);
    if (!m) return s || '—';
    const building = m[1].toLowerCase();
    const cab = (m[2] || '').trim() || '—';
    if (building.includes('лаборатор') || building.includes('новый')) return cab + ' ЛК';
    return cab;
  }

  function createCard(ticket) {
    const status = STATUS[ticket.status] || STATUS.new;
    const card = create('article', 'card status-' + ticket.status);

    const top = create('div', 'card-top');
    top.append(create('span', 'ticket-number', ticket.number || ('#' + ticket.id)));
    top.append(create('span', 'badge ' + status.badge, status.label));

    const body = create('div', 'card-body');
    const cabinet = create('div', 'card-cabinet', displayCabinet(ticket.cabinet));
    cabinet.title = ticket.cabinet || '';
    const problem = create('p', 'card-problem', ticket.problem || '');
    body.append(cabinet, problem);

    const foot = create('div', 'card-foot');
    const elapsed = create('span', 'card-elapsed', '—');
    elapsed.dataset.timer = ticket.status;
    elapsed.dataset.start = String(ticket.status === 'in_progress' ? (ticket.takenAt || ticket.createdAt) : ticket.createdAt);
    if (ticket.status === 'closed') elapsed.dataset.end = String(ticket.closedAt || ticket.updatedAt);

    const person = create('span', 'card-person');
    person.textContent = (ticket.assignee && ticket.assignee.name) ? ticket.assignee.name : '';

    foot.append(elapsed, person);
    card.append(top, body, foot);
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

  let progressAnimation = null;
  function restartProgress() {
    if (!els.progressBar || typeof els.progressBar.animate !== 'function') return;
    if (progressAnimation) { progressAnimation.cancel(); progressAnimation = null; }
    if (pageCount() <= 1) { els.progressBar.style.transform = 'scaleX(0)'; return; }
    progressAnimation = els.progressBar.animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: state.rotateMs, easing: 'linear', fill: 'both' },
    );
  }

  function renderPager() {
    const pages = pageCount();
    if (els.pageLabel) els.pageLabel.textContent = (state.page + 1) + ' / ' + pages;
    if (els.pager) els.pager.classList.toggle('is-single', pages <= 1);
  }

  function resetRotation() {
    state.rotateStartedAt = performance.now();
    renderPager();
    restartProgress();
    rotationTick();
  }
  function rotationTick() {
    if (!state.rotateStartedAt) return;
    const pages = pageCount();
    if (pages <= 1 || document.visibilityState !== 'visible') {
      if (els.rotateLabel) els.rotateLabel.textContent = pages <= 1 ? '' : '—';
      return;
    }
    const elapsed = performance.now() - state.rotateStartedAt;
    const left = Math.max(0, Math.ceil((state.rotateMs - elapsed) / 1000));
    if (els.rotateLabel) els.rotateLabel.textContent = left + ' с';
    if (elapsed >= state.rotateMs) {
      state.page = (state.page + 1) % pages;
      renderBoard();
      resetRotation();
    }
  }

  function bindEvents() {
    document.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
    document.addEventListener('keydown', unlockAudio, { once: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { resetRotation(); refreshAll(); }
    });
  }

  async function refreshAll() {
    await Promise.all([loadSummary(), loadTickets(), loadActivity()]);
  }

  function startTimers() {
    window.setInterval(updateTimers, 1000);
    window.setInterval(rotationTick, 250);
    window.setInterval(loadSummary, 15000);
    window.setInterval(loadTickets, 10000);
    window.setInterval(loadActivity, 10000);
  }

  function init() {
    state.soundEnabled = readSoundSetting();
    bindEvents();
    startTimers();
    resetRotation();
    refreshAll();
  }

  init();
})();
